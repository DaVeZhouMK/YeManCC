// Execute extracted production publish/serve/file-commit functions with only
// in-memory file sinks. No real app, devices, file relays, games or CPU timing.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {runSmallMonitor} from './fixtures/monitor_small_native.mjs';
import {resolveHwinfoBaseline} from './fixtures/hwinfo_fixture_output.mjs';
const current=process.argv[2]==='--current-only';
assert.equal(process.argv.length,current?3:2);
const task=path.resolve(process.env.YMCC_MONITOR_PUBLICATION_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/snapshot-boundary-repair-20261016');
const before=current?null:fs.readFileSync(resolveHwinfoBaseline(path.join(task,'before/native/main.cpp'),
 '5c4b1a5e45078d30d446db9e71f75261cd79b1c6f3a1e70becd1b15fc9d005c4'),'utf8');
const after=fs.readFileSync('native/main.cpp','utf8');
function extract(source,signature){const start=source.indexOf(signature);assert(start>=0,signature);const tail=source.slice(start),masked=tail.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,m=>' '.repeat(m.length));const opening=/\)\s*\{/.exec(masked);assert(opening,signature);let depth=0;for(let i=opening.index+opening[0].length-1;i<masked.length;i++){if(masked[i]==='{')depth++;if(masked[i]==='}'&&!--depth)return tail.slice(0,i+1);}throw Error('missing end '+signature);}
const signatures=['static void monitorWriteSnapshotGuarded(','static void monitorSnapshotPublish(','static void monitorSnapshotPublishFrames(','static json monitorSnapshotServeFn('];
const stateStart=after.indexOf('struct MonitorSnapshotState {'),stateEnd=after.indexOf('\n};',stateStart);assert(stateStart>=0&&stateEnd>stateStart);const state=after.slice(stateStart,stateEnd+3);
const prelude=String.raw`
#include <functional>
#include <string>
#include <string_view>
#include <atomic>
#include <mutex>
#include <map>
#include <vector>
#include <iostream>
#include <fstream>
#include "monitor_snapshot_contract.h"
#include "json.hpp"
using json=nlohmann::json;
`;
const stubs=String.raw`
static std::mutex g_monitorSnapshotMx,g_nativeMonitorMx,g_monitorRelayMx;
static MonitorSnapshotState g_monitorSnapshot;
static std::atomic<unsigned long long> g_monitorRelayEpoch{0},g_monitorSnapshotServes{0},g_monitorSnapshotOversizeDrops{0},g_monitorRelayCommits{0};
static std::atomic<bool> g_monitorFileRelayOff{false};
static bool g_nativeMonitorTop=false,g_nativeMonitorFps=false,invalidateAtBarrier=false;
static const std::wstring MONITOR_TOP_JSON=L"topmon.json",MONITOR_FPS_JSON=L"fps-status.json";
static std::map<std::wstring,std::string> files;static unsigned writes=0;
static void monitorTestBarrierPause(int point){if(point==1&&invalidateAtBarrier){++g_monitorSnapshot.generation;invalidateAtBarrier=false;}}
static unsigned long long nativeMonitorSessionId(){return 77;}
static bool DeleteFileW(const wchar_t* name){files.erase(name);return true;}
static bool sgWriteMonitorSnapshotDurable(const std::wstring& p,const std::string& s){files[p]=s;++writes;return true;}
static bool sgWriteMonitorSnapshotTransient(const std::wstring& p,const std::string& s){files[p]=s;++writes;return true;}
static std::string doc(std::size_t n){return "{\"p\":\""+std::string(n-8,'x')+"\"}";}
static void reset(){g_monitorSnapshot={};g_monitorSnapshot.generation=7;g_monitorSnapshotOversizeDrops=0;g_monitorSnapshotServes=0;g_monitorRelayCommits=0;g_monitorFileRelayOff=false;g_nativeMonitorTop=g_nativeMonitorFps=true;files.clear();writes=0;invalidateAtBarrier=false;}
`;
const tests=String.raw`
static json run(){json cases=json::array();auto check=[&](const char* name,bool ok){cases.push_back({{"name",name},{"ok",ok}});};
using namespace ymcc::monitorsnapshot;
reset();files[MONITOR_TOP_JSON]="old";monitorWriteSnapshotGuarded(MONITOR_TOP_JSON,false,doc(topMaxBytes+1));check("completed oversized top document is neither written nor left stale",writes==0&&!files.count(MONITOR_TOP_JSON));
reset();files[MONITOR_FPS_JSON]="old";monitorWriteSnapshotGuarded(MONITOR_FPS_JSON,true,doc(fpsMaxBytes+1));check("oversized FPS file is neither written nor left stale",writes==0&&!files.count(MONITOR_FPS_JSON));
reset();for(const auto& file:{MONITOR_TOP_JSON,MONITOR_FPS_JSON})monitorWriteSnapshotGuarded(file,true,doc(topMaxBytes));check("exact 16KiB documents remain whole valid JSON",writes==2&&files.size()==2&&json::parse(files[MONITOR_TOP_JSON]).is_object());
reset();g_monitorFileRelayOff=true;files[MONITOR_TOP_JSON]="sentinel";monitorWriteSnapshotGuarded(MONITOR_TOP_JSON,false,doc(topMaxBytes+1));check("takeover blocks all file edits and drop counting",writes==0&&files[MONITOR_TOP_JSON]=="sentinel"&&g_monitorSnapshotOversizeDrops==0&&g_monitorRelayCommits==0);
reset();monitorWriteSnapshotGuarded(L"heartbeat",true,"123");check("non-payload relay files retain the original commit semantics",writes==1&&files[L"heartbeat"]=="123");
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(topMaxBytes),doc(combinedMaxBytes-topMaxBytes));check("exact combined limit retains both complete JSON families",g_monitorSnapshot.topText.size()==topMaxBytes&&g_monitorSnapshot.fpsText.size()==combinedMaxBytes-topMaxBytes);
#ifndef CURRENT_SNAPSHOT
const auto topPtr=g_monitorSnapshot.topText.data();monitorSnapshotPublishFrames(7,1100,doc(combinedMaxBytes-topMaxBytes));check("ordinary frame publication retains hardware text without a copy",g_monitorSnapshot.topText.data()==topPtr&&g_monitorSnapshot.hwinfoOkAt==1000&&!g_monitorSnapshot.hwDown);
monitorSnapshotPublishFrames(7,1200,doc(combinedMaxBytes-topMaxBytes+1));check("fast-frame combined limit bounds retained cache before any serve",g_monitorSnapshot.topText.empty()&&g_monitorSnapshot.fpsText.size()==combinedMaxBytes-topMaxBytes+1&&g_monitorSnapshotOversizeDrops==1);
check("frame combined overflow never renews hardware health time",g_monitorSnapshot.hwinfoOkAt==1000&&!g_monitorSnapshot.hwDown&&g_monitorSnapshot.heartbeatAt==1200);
#endif
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(topMaxBytes),doc(fpsMaxBytes));check("full publication enforces combined limit and retains FPS",g_monitorSnapshot.topText.empty()&&g_monitorSnapshot.fpsText.size()==fpsMaxBytes&&g_monitorSnapshotOversizeDrops==1);
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(topMaxBytes+1),doc(32));check("oversized top cannot erase an independent FPS family",g_monitorSnapshot.topText.empty()&&g_monitorSnapshot.fpsText==doc(32));
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(32),doc(fpsMaxBytes+1));check("oversized FPS cannot erase an independent hardware family",g_monitorSnapshot.topText==doc(32)&&g_monitorSnapshot.fpsText.empty());
check("rejected document capacity is actually released",g_monitorSnapshot.fpsText.capacity()<1024);
reset();std::string top="{}",fps="{}";top.reserve(1024*1024);fps.reserve(1024*1024);monitorSnapshotPublish(7,true,true,true,1000,std::move(top),std::move(fps));check("small text cannot retain megabytes through reserved capacity",g_monitorSnapshot.topText=="{}"&&g_monitorSnapshot.fpsText=="{}"&&g_monitorSnapshot.topText.capacity()<1024&&g_monitorSnapshot.fpsText.capacity()<1024);
#ifndef CURRENT_SNAPSHOT
std::string reserve="{}";reserve.reserve(1024*1024);monitorSnapshotPublishFrames(7,1100,std::move(reserve));check("fast FPS publication compacts oversized reserve",g_monitorSnapshot.fpsText=="{}"&&g_monitorSnapshot.fpsText.capacity()<1024);
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(32),doc(32));const auto saved=g_monitorSnapshot;const auto drops=g_monitorSnapshotOversizeDrops.load();invalidateAtBarrier=true;monitorSnapshotPublishFrames(7,1100,doc(fpsMaxBytes+1));check("invalidated frame publication cannot advance cache or drop counts",g_monitorSnapshot.topText==saved.topText&&g_monitorSnapshot.fpsText==saved.fpsText&&g_monitorSnapshot.seq==saved.seq&&g_monitorSnapshot.collectedAt==saved.collectedAt&&g_monitorSnapshotOversizeDrops==drops);
reset();monitorSnapshotPublishFrames(7,1000,doc(32));check("frame cannot revive an unavailable cache",!g_monitorSnapshot.valid&&g_monitorSnapshot.seq==0);
#endif
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(topMaxBytes+1),doc(fpsMaxBytes+1));monitorSnapshotPublish(7,true,true,true,2000,doc(24),doc(24));auto reply=monitorSnapshotServeFn();check("a valid next publication recovers complete independent documents",reply["top"]==doc(24)&&reply["fps"]==doc(24)&&g_monitorSnapshot.collectedAt==2000);
const auto count=g_monitorSnapshotOversizeDrops.load();for(int i=0;i<50;++i)monitorSnapshotServeFn();check("reads cannot multiply producer drop counts or modify source",g_monitorSnapshotOversizeDrops==count&&g_monitorSnapshot.topText==doc(24)&&g_monitorSnapshot.fpsText==doc(24));
reset();monitorSnapshotPublish(7,false,false,true,1000,doc(topMaxBytes+1),doc(fpsMaxBytes+1));check("inactive families retain no text and do not count drops",g_monitorSnapshot.topText.empty()&&g_monitorSnapshot.fpsText.empty()&&g_monitorSnapshotOversizeDrops==0&&g_monitorSnapshot.heartbeatAt==0);
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(32),doc(32));g_monitorSnapshot.topText=doc(topMaxBytes);g_monitorSnapshot.fpsText=doc(fpsMaxBytes);reply=monitorSnapshotServeFn();check("defensive IPC boundary bounds a corrupted combined cache",!reply.contains("top")&&reply["fps"]==doc(fpsMaxBytes)&&reply["snapshotOversize"]==true&&g_monitorSnapshotOversizeDrops==0);
return cases;}
`;
const modernPorts=String.raw`
namespace ymcc::sleeppower { struct SharedPowerV1 { unsigned epoch=1; }; }
static unsigned epoch=1, reads=0, revokeAt=0;
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p){
 if(++reads==revokeAt)++epoch;
 return p.epoch==epoch;
}
static bool g_nativeMonitorFileSystem=true,g_nativeMonitorFileSystemExplicit=false;
`;
const currentCases=String.raw`
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(topMaxBytes),doc(combinedMaxBytes-topMaxBytes+1));
check("one byte over combined cap drops only top",g_monitorSnapshot.topText.empty()&&g_monitorSnapshot.fpsText.size()==combinedMaxBytes-topMaxBytes+1&&g_monitorSnapshotOversizeDrops==1);
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(32),doc(32));
invalidateAtBarrier=true;monitorSnapshotPublish(7,true,true,true,2000,doc(topMaxBytes+1),doc(24));
check("late generation change cannot advance sequence or drops",g_monitorSnapshot.seq==1&&g_monitorSnapshot.collectedAt==1000&&g_monitorSnapshotOversizeDrops==0&&g_monitorSnapshot.fpsText==doc(32));
reset();monitorSnapshotPublish(7,true,true,true,1000,doc(24),doc(24));
for(unsigned gate:{1u,2u}){
 epoch=1;reads=0;revokeAt=gate;auto retired=monitorSnapshotServeFn();
 check("revoked power excludes payloads and times at read gate "+std::to_string(gate),!retired.at("available").get<bool>()&&retired.at("hwDown").get<bool>()&&!retired.contains("fps")&&!retired.contains("top")&&!retired.contains("heartbeatAt")&&!retired.contains("hwinfoOkAt")&&!retired.contains("collectedAt")&&!retired.contains("snapshotOversize"));
}
revokeAt=0;monitorSnapshotPublish(7,true,true,true,3000,doc(16),doc(fpsMaxBytes+1));
check("stale producer may not replace previous snapshot",g_monitorSnapshot.seq==1&&g_monitorSnapshot.fpsText==doc(24)&&g_monitorSnapshotOversizeDrops==0);
epoch=1;g_nativeMonitorFileSystemExplicit=true;g_nativeMonitorFileSystem=false;
auto live=monitorSnapshotServeFn();
check("explicit disk state is live",live.at("fileSystemActive")==false&&live.at("topActive")==true&&live.at("seq")==1);
reset();g_nativeMonitorTop=g_nativeMonitorFps=false;
auto idle=monitorSnapshotServeFn(true);
check("compact idle retains lifecycle only",idle.size()==6&&idle.at("available")==false&&idle.at("generation")==7&&idle.at("seq")==0&&idle.at("session")==77&&idle.at("schema")==1&&idle.contains("relayEpoch"));
reset();files[MONITOR_TOP_JSON]="prior";
monitorWriteSnapshotGuarded(MONITOR_TOP_JSON,true,doc(topMaxBytes+1),[]{return false;});
check("withdrawn commit preserves prior file",files[MONITOR_TOP_JSON]=="prior"&&writes==0&&g_monitorRelayCommits==0);
`;
const parts=current?{after:{}}:{before:{},after:{}};
for(const [side,source] of Object.entries(current?{after}:{before,after}))for(const sig of signatures){
 if(current&&sig.includes('PublishFrames')){assert(!source.includes(sig));continue;}
 if(side==='after'&&sig==='static void monitorSnapshotPublishFrames('&&source.includes('static void monitorSnapshotPublishFramesBorrowed('))parts[side]['static void monitorSnapshotPublishFramesBorrowed(']=extract(source,'static void monitorSnapshotPublishFramesBorrowed(');parts[side][sig]=extract(source,sig);}
const legacyCode=prelude+'\n'+state+'\n'+Object.entries(parts).map(([name,functions])=>'namespace '+name+'{\n'+stubs+'\n'+Object.values(functions).join('\n')+'\n'+tests+'\n}').join('\n')+String.raw`
int main(int argc,char**argv){if(argc!=2)return 2;const auto a=before::run(),b=after::run();unsigned failed=0;for(const auto& c:b)if(!c["ok"].get<bool>()){++failed;std::cerr<<"FAIL "<<c["name"]<<"\n";}json result={{"ok",failed==0},{"before",a},{"after",b}};std::ofstream(argv[1])<<result.dump(2);std::cout<<"Publication scenarios: "<<b.size()<<", "<<failed<<" failed\n";return failed?2:0;}
`;
const modernStubs=stubs.replaceAll('const std::string& s){files','const std::string& s,const std::function<bool()>&){files');
const shared=tests
 .replaceAll('monitorSnapshotPublish(', 'publish(')
 .replace('const char* name','const std::string& name')
 .replace('return cases;',currentCases.replaceAll('monitorSnapshotPublish(', 'publish(')+'\nreturn cases;');
const modernCode=['#define CURRENT_SNAPSHOT 1',prelude,modernPorts,state,modernStubs,...Object.values(parts.after),String.raw`
static void publish(unsigned long long generation,bool top,bool fps,bool healthy,long long at,std::string a,std::string b){
 monitorSnapshotPublish(generation,top,fps,healthy,at,a,b,{1});
}
`,shared,String.raw`
int main(int argc,char**argv){
 if(argc!=2)return 2;
 const auto result=run();
 for(const auto& item:result)if(!item["ok"].get<bool>()){std::cerr<<item["name"]<<"\n";return 2;}
 std::ofstream(argv[1])<<json{{"ok",true},{"after",result}}.dump();
}
`].join('\n');
const result=runSmallMonitor({source:current?modernCode:legacyCode,flags:['/W4','/I'+path.resolve('deps/json')],
 output:process.env.YMCC_MONITOR_PUBLICATION_OUT,report:'PUBLICATION-RESULT.json',
 verify(r){
  if(!current){
   const reproduced=r.before.filter(c=>!c.ok).map(c=>c.name);
   assert(reproduced.includes('completed oversized top document is neither written nor left stale'));
   assert(reproduced.includes('fast-frame combined limit bounds retained cache before any serve'));
   assert(reproduced.includes('small text cannot retain megabytes through reserved capacity'));
  }
  if(current)assert.equal(r.after.length,23);
  assert(r.after.length>=19&&r.after.every(c=>c.ok));
  const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
  r.sourcePins={functions:Object.fromEntries(Object.entries(parts).map(([side,fns])=>[side,Object.fromEntries(Object.entries(fns).map(([sig,text])=>[sig,sha(text)]))])),header:sha(fs.readFileSync('native/monitor_snapshot_contract.h'))};
 }});
console.log(JSON.stringify({ok:true,current,scenarios:result.after.length,checks:result.after.map(x=>x.name)}));
