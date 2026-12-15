// Execute actual native ordinary/fast serialization and snapshot publication.
// Output receives inert receipts; no RTSS mapping, process, HWiNFO or game APIs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const omitCurrent=process.argv[2]==='--negative-omit-current';
assert.equal(process.argv.length,omitCurrent?3:2,'Expected --negative-omit-current or no arguments');
const workspace='G:/YeManCC-Work';
function admittedInput(input){
 const real=fs.realpathSync.native(input), rel=path.relative(workspace,real);
 assert(rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith(`..${path.sep}`),`Input outside fixture workspace: ${input}`);
 return real.split(path.sep).join('/');
}
const source=admittedInput(process.env.YMCC_FRAME_BUFFER_SOURCE||root);
const fixture=admittedInput(process.env.YMCC_FRAME_BUFFER_BEFORE||root+'/tools/fixtures/monitor_frame_buffer_before_20261017.inc');
const explicit=process.env.YMCC_FRAME_BUFFER_OUT;
assert(!omitCurrent||!explicit,'Negative control cannot retain a positive receipt');
const receiptNames=['RESULT.json','SOURCE-PINS.json'];
function runFixture(evidence){
 if(evidence)for(const name of receiptNames)assert(!fs.existsSync(path.join(evidence,name)),`Refusing to overwrite existing frame buffer receipt: ${name}`);
 return withHwinfoFixtureOutput(undefined,'frame-buffer-integration',(out,env)=>{
 for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
 const inputs=[source+'/native/main.cpp',source+'/native/monitor_frame_output.h',source+'/native/monitor_snapshot_contract.h',fixture];
 const bytes=inputs.map(file=>fs.readFileSync(admittedInput(file)));
 const main=bytes[0].toString('utf8').replaceAll('\r\n','\n'),old=bytes[3].toString('utf8').replaceAll('\r\n','\n');
function cut(text,a,b){const i=text.indexOf(a),j=text.indexOf(b,i);assert(i>=0&&j>i,a);return text.slice(i,j);}
function fn(sig){const start=main.indexOf(sig);assert(start>=0,sig);const tail=main.slice(start),masked=tail.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,m=>' '.repeat(m.length));let params=0,body=-1;
for(let i=masked.indexOf('(');i<masked.length;i++){
 if(masked[i]==='(')++params;
 if(masked[i]===')'&&!--params){body=masked.indexOf('{',i+1);break;}
}
assert(body>=0,`Missing body: ${sig}`);
let depth=0;for(let i=body;i<masked.length;i++){if(masked[i]==='{')++depth;else if(masked[i]==='}'&&!--depth)return tail.slice(0,i+1);}throw Error(sig);}
const oldPart=name=>cut(old,'// '+name+'_BEGIN','// '+name+'_END').slice(('// '+name+'_BEGIN').length);
const state=cut(main,'struct MonitorSnapshotState {','\n};')+'\n};';
const ordinary=cut(main,'            if (game.pid && game.processCreated)\n','            if (!monitorFpsText.empty())');
const currentUnguarded='            monitorFpsText = frameOutput.packetTextView(nowMs);\n';
if (!main.includes('static void monitorSnapshotPublishFramesBorrowed(')) {
 throw new Error(source === root
  ? 'Historical frame-buffer replay requires a frozen source with the borrowed fast publisher. Set YMCC_FRAME_BUFFER_SOURCE to that workspace source. For current FPS freshness, run node tools/monitor_frame_hardware_freshness_selftest.mjs --current-only.'
  : 'YMCC_FRAME_BUFFER_SOURCE lacks the borrowed fast publisher required by the historical frame-buffer replay.');
}
const fastInput=cut(main,'                monitorSnapshotPublishFramesBorrowed(iterGeneration,static_cast<long long>(frameNow),','\n            }\n            continue;');
assert(!ordinary.includes('packet(nowMs)')&&!fastInput.includes('framePacket'));
const forwarded='frameOutput.packetTextView(frameNow),publishCurrent';
assert.equal(fastInput.split(forwarded).length,2,'Expected exact current fast publisher permit forwarding');
const fast=omitCurrent?fastInput.replace(forwarded,'frameOutput.packetTextView(frameNow)'):fastInput;
const publisher=fn('static void monitorSnapshotPublishFramesBorrowed(')+'\n'+fn('static void monitorSnapshotPublishFrames(');
const side=(name,ordinary,fast,publisher)=>`namespace ${name} {
static std::mutex g_monitorSnapshotMx;
static MonitorSnapshotState g_monitorSnapshot;
static std::atomic<unsigned long long> g_monitorSnapshotOversizeDrops{0};
static std::function<void()> barrier;
static void monitorTestBarrierPause(int) { if(barrier)barrier(); }
${publisher}
static std::size_t ordinaryTextCalls=0;
static std::string& observedPacketTextView(Output& output,std::uint64_t now){++ordinaryTextCalls;return output.packetTextView(now);}
static std::string unguardedOrdinary(Output& frameOutput,std::uint64_t nowMs){std::string monitorFpsText;${currentUnguarded.replace('frameOutput.packetTextView(nowMs)','observedPacketTextView(frameOutput,nowMs)')}return monitorFpsText;}
static std::string ordinary(Output& frameOutput,std::uint64_t nowMs,TargetIdentity game={2077,99}){std::string monitorFpsText;${ordinary.replace('frameOutput.packetTextView(nowMs)','observedPacketTextView(frameOutput,nowMs)')}\nreturn monitorFpsText;}
static void fast(Output& frameOutput,std::uint64_t frameNow,unsigned long long iterGeneration,const std::function<bool()>& publishCurrent={}){${fast}\n}
}`;
const cpp=String.raw`
#define NOMINMAX
#include <atomic>
#include <array>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <iostream>
#include <limits>
#include <mutex>
#include <new>
#include <random>
#include <string>
#include "${root}/deps/json/json.hpp"
using json=nlohmann::json;
#include "${source}/native/monitor_frame_output.h"
#include "${source}/native/monitor_snapshot_contract.h"
using ymcc::monitorframe::Output;
using ymcc::monitorframe::RtssFrame;
static bool tracking=false;
static std::size_t allocations=0,allocationBytes=0,checks=0,comparisons=0;
void* operator new(std::size_t n){if(tracking){++allocations;allocationBytes+=n;}if(auto p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete(void* p)noexcept{std::free(p);}void operator delete[](void* p)noexcept{std::free(p);}
void operator delete(void* p,std::size_t)noexcept{std::free(p);}void operator delete[](void* p,std::size_t)noexcept{std::free(p);}
static void check(bool ok,const char* why){++checks;if(!ok){std::cerr<<"FAIL "<<why<<'\n';std::exit(1);}}
struct TargetIdentity{std::uint64_t pid=2077,processCreated=99;};
static TargetIdentity ordinaryTarget;
${state}
${side('before',oldPart('ORDINARY'),oldPart('FAST'),oldPart('PUBLISH'))}
${side('after',ordinary,fast,publisher)}
static constexpr std::uint64_t epoch=1700000000000ULL;
static MonitorSnapshotState cache(){MonitorSnapshotState s;s.valid=true;s.generation=7;s.seq=31;s.collectedAt=epoch;s.heartbeatAt=epoch;s.hwinfoOkAt=epoch;s.hwDown=false;s.topText="{\"temperature\":67}";s.fpsText="{\"fps\":120}";return s;}
static json meta(const MonitorSnapshotState&s){return {{"valid",s.valid},{"generation",s.generation},{"seq",s.seq},{"collectedAt",s.collectedAt},{"heartbeatAt",s.heartbeatAt},{"hwinfoOkAt",s.hwinfoOkAt},{"hwDown",s.hwDown},{"top",s.topText},{"fps",s.fpsText}};}
static void resetCache(){before::g_monitorSnapshot=after::g_monitorSnapshot=cache();before::g_monitorSnapshotOversizeDrops=after::g_monitorSnapshotOversizeDrops=0;before::barrier=after::barrier={};}
static bool sameTypes(const json&a,const json&b){if(a.type()!=b.type())return false;if(a.is_object()){if(a.size()!=b.size())return false;for(auto i=a.begin();i!=a.end();++i){auto j=b.find(i.key());if(j==b.end()||!sameTypes(i.value(),*j))return false;}return true;}if(a.is_array()){if(a.size()!=b.size())return false;for(std::size_t i=0;i<a.size();++i)if(!sameTypes(a[i],b[i]))return false;return true;}return a==b;}
static void compare(Output&a,Output&b,std::uint64_t now,unsigned long long gen=7){
 std::string x,y;bool threwA=false,threwB=false;
 try{x=before::ordinary(a,now,ordinaryTarget);}catch(const json::exception&){threwA=true;}
 try{y=after::ordinary(b,now,ordinaryTarget);}catch(const json::exception&){threwB=true;}
 check(threwA==threwB&&x==y,"ordinary lane retains bytes and strict UTF-8 error behavior");
 if(!threwA&&!x.empty())check(sameTypes(json::parse(x),json::parse(y)),"ordinary packet preserves recursive JSON types");
 const auto priorA=meta(before::g_monitorSnapshot),priorB=meta(after::g_monitorSnapshot);
 threwA=threwB=false;
 try{before::fast(a,now,gen);}catch(const json::exception&){threwA=true;}
 try{after::fast(b,now,gen);}catch(const json::exception&){threwB=true;}
 check(threwA==threwB,"fast lane retains strict UTF-8 exception behavior");
 check(meta(before::g_monitorSnapshot)==meta(after::g_monitorSnapshot)&&before::g_monitorSnapshotOversizeDrops==after::g_monitorSnapshotOversizeDrops,"complete cache bytes, health, timestamps, generation, sequence and drop counts match");
 check(before::g_monitorSnapshot.hwinfoOkAt==priorA["hwinfoOkAt"]&&after::g_monitorSnapshot.hwinfoOkAt==priorB["hwinfoOkAt"],"frame publication cannot renew HWiNFO proof");
 if(threwA)check(meta(before::g_monitorSnapshot)==priorA&&meta(after::g_monitorSnapshot)==priorB,"failed serialization cannot publish a partial packet");
 ++comparisons;
}
static void bind(Output&a,Output&b,std::uint64_t pid=2077,std::uint64_t birth=99,std::uint64_t at=epoch-10000){ordinaryTarget={pid,birth};a.bind(pid,birth,at);b.bind(pid,birth,at);}
static void hardware(Output&a,Output&b,std::uint64_t poll,double fps,double low,double gpu,double power,const std::string&game,std::uint64_t now,double ms,std::uint64_t period=3000){a.hardware(poll,fps,low,gpu,power,game,now,ms,period);b.hardware(poll,fps,low,gpu,power,game,now,ms,period);}
static void rtss(Output&a,Output&b,std::uint64_t at,double fps=120,double ms=8.3){a.observeRtss({true,ms,fps,at});b.observeRtss({true,ms,fps,at});}
int main(int argc,char**argv){check(argc==2,"report path required");json cases=json::array(),work=json::array(),guardAllocationObservations=json::array();
 resetCache();Output a,b;compare(a,b,epoch);bind(a,b);
 const std::string title="Cyberpunk 2077 / \xe4\xb8\xad\xe6\x96\x87 / \xf0\x9f\x90\x88 / \"\\\n";
 hardware(a,b,epoch/1000,180,101,75,30,title,epoch,5.5);compare(a,b,epoch);
 for(std::uint64_t age:{1ULL,4999ULL,5000ULL,5001ULL,6000ULL})compare(a,b,epoch+age);
 cases.push_back("missing, genuine primary, LOW, exact proof expiry and no synthetic renewal");
 resetCache();a.reset();b.reset();bind(a,b);rtss(a,b,epoch);compare(a,b,epoch);
 hardware(a,b,epoch/1000,180,90,80,31,title,epoch,5.5);rtss(a,b,epoch+100);compare(a,b,epoch+100);
 rtss(a,b,epoch+200,117,8.6);compare(a,b,epoch+200);
 compare(a,b,epoch+5100); // Hardware expires; genuine RTSS rescue is still valid.
 a.hardwareMetrics(0,-1,-1,title,epoch+5200,3000);b.hardwareMetrics(0,-1,-1,title,epoch+5200,3000);compare(a,b,epoch+5200);
 rtss(a,b,epoch+5300);compare(a,b,epoch+5300);compare(a,b,epoch+10400);
 cases.push_back("Presented priority, independent RTSS curve, rescue, hardware loss and family expiry");
 hardware(a,b,(epoch+11000)/1000,200,0,0,0,title,epoch+11000,5);compare(a,b,epoch+11000);
 compare(a,b,epoch+10999);bind(a,b,2077,100,epoch+12000);compare(a,b,epoch+12000);
 hardware(a,b,(epoch+11000)/1000,999,999,99,99,"old-generation",epoch+12500,1);compare(a,b,epoch+12500);
 hardware(a,b,(epoch+13000)/1000,60,10,55,22,title,epoch+13000,16.7);compare(a,b,epoch+13000);
 cases.push_back("clock rollback, zero LOW, PID reuse and old generation rejection");
 for(const auto& bad:{std::string(1,char(0xff)),std::string("valid-prefix")+char(0xc3),std::string("a\0b",3)+char(0x80)}){
  resetCache();a.reset();b.reset();bind(a,b);hardware(a,b,epoch/1000,100,80,70,29,bad,epoch,10);compare(a,b,epoch);
  hardware(a,b,(epoch+1000)/1000,101,81,71,30,title,epoch+1000,9.9);compare(a,b,epoch+1000);
 }
 cases.push_back("invalid UTF-8 throws identically, cannot partially publish, and retained serializer recovers");
 for(std::size_t length:{0U,8000U,12000U,16000U,16384U,17000U,40000U}){
  resetCache();a.reset();b.reset();bind(a,b);hardware(a,b,epoch/1000,60,30,50,25,std::string(length,'G'),epoch,16.7);compare(a,b,epoch);
  check(after::g_monitorSnapshot.fpsText.size()<=16384,"retained FPS document remains bounded as a whole");
 }
 cases.push_back("large titles exercise serializer growth, combined cache cap and full document rejection");
 // Caller-provided text is exercised directly, including stopped-generation barriers.
 for(std::size_t topSize:{0U,8192U,16384U})for(std::size_t size:{0U,8192U,16384U,16385U})for(bool valid:{false,true})for(bool currentGen:{false,true}){
  resetCache();before::g_monitorSnapshot.topText=after::g_monitorSnapshot.topText=std::string(topSize,'T');before::g_monitorSnapshot.valid=after::g_monitorSnapshot.valid=valid;
  std::string left(size,'F'),right=left;auto gen=currentGen?7:6;
  before::monitorSnapshotPublishFrames(gen,epoch+100,left);after::monitorSnapshotPublishFramesBorrowed(gen,epoch+100,right);
  check(meta(before::g_monitorSnapshot)==meta(after::g_monitorSnapshot)&&before::g_monitorSnapshotOversizeDrops==after::g_monitorSnapshotOversizeDrops,"borrowed publisher preserves all generation/validity and cap cases");
  check(after::g_monitorSnapshot.fpsText.size()<=16384,"retained raw FPS text is bounded");
  ++comparisons;
 }
 resetCache();before::barrier=[] {++before::g_monitorSnapshot.generation;};after::barrier=[] {++after::g_monitorSnapshot.generation;};
 {std::string x="late",y=x;before::monitorSnapshotPublishFrames(7,epoch+100,x);after::monitorSnapshotPublishFramesBorrowed(7,epoch+100,y);check(meta(before::g_monitorSnapshot)==meta(after::g_monitorSnapshot)&&after::g_monitorSnapshot.seq==31,"mode change at existing barrier rejects late borrowed publication");}
 resetCache();after::g_monitorSnapshot.fpsText.reserve(1024*1024);{std::string text="{}";after::monitorSnapshotPublishFramesBorrowed(7,epoch+100,text);check(after::g_monitorSnapshot.fpsText=="{}"&&text.capacity()<=16384,"old corrupt cache reserve cannot escape into recycled serializer buffer");}
 cases.push_back("publisher generation, invalid cache, stop barrier, document caps and recycled capacity are bounded");
 // Late revocation may occur without a generation change. Test the extracted
 // fast call and production borrowed commit, not a direct fake publisher.
 {
  resetCache();Output revoked;
  revoked.bind(2077,99,epoch-10000);
  revoked.hardware(epoch/1000,144,90,70,30,"fixture",epoch,6.9,3000);
  const auto unchanged=meta(after::g_monitorSnapshot);
  bool current=true;unsigned calls=0;
  after::barrier=[&]{current=false;};
  const auto permit=[&]{++calls;return current;};
  after::fast(revoked,epoch+100,7,permit);
  check(meta(after::g_monitorSnapshot)==unchanged&&after::g_monitorSnapshotOversizeDrops==0,"revoked same-generation fast publication mutated the retained snapshot");
  check(calls==1,"fast publisher rechecks the current permit after the barrier once");
  after::barrier={};current=true;
  after::fast(revoked,epoch+200,7,permit);
  const auto& recorded=after::g_monitorSnapshot;
  check(calls==2&&recorded.seq==32&&recorded.generation==7&&recorded.collectedAt==epoch+200&&recorded.heartbeatAt==epoch+200&&recorded.hwinfoOkAt==epoch,"live fast publication advances exactly one receipt without renewing health");
  check(json::parse(recorded.fpsText)["fps"]==144&&recorded.topText==unchanged["top"].get_ref<const std::string&>(),"live current receipt publishes only the accepted FPS family");
 }
 cases.push_back("late same-generation permit revocation at fast publication; one fresh affirmative control");
 // Repeated source transitions: real receipt timestamps, no actual collection.
 resetCache();a.reset();b.reset();bind(a,b);
 std::mt19937 rng(0x594d4343U);
 for(unsigned i=0;i<2000;++i){const auto now=epoch+i*100ULL;
  if(i%200==0)bind(a,b,2077,i/200+100,now-1000);
  if(i%10==0){const auto poll=(now/3000)*3;double fps=i%70==0?0:double(60+rng()%200);hardware(a,b,poll,fps,i%30?-1:double(rng()%120),rng()%101,20+rng()%30,title,now,5+double(rng()%100)/10);}
  if(i%17!=0)rtss(a,b,now,70+rng()%140,5+double(rng()%100)/10);
  if(i%91==0){a.hardwareMetrics(0,-1,-1,title,now);b.hardwareMetrics(0,-1,-1,title,now);}
  compare(a,b,now);
 }
 cases.push_back("2000 mixed true receipts and missing/zero samples preserve complete packet bytes");

 // PRIVATE GUARD BOUNDARIES: same original main, actual Output and actual bind identities.
 // Allocation counters are observations only; no new benchmark, timing or performance threshold.
 {
  Output guardBefore,guardAfter;
  auto bindGuard=[&](TargetIdentity game,std::uint64_t at){guardBefore.bind(game.pid,game.processCreated,at);guardAfter.bind(game.pid,game.processCreated,at);};
  auto observeGuard=[&](TargetIdentity game,std::uint64_t now,const char* label,bool expectTextCall){
   const auto callsBefore=after::ordinaryTextCalls;
   allocations=allocationBytes=0;tracking=true;
   const auto prior=after::unguardedOrdinary(guardBefore,now);
   tracking=false;const auto priorAlloc=allocations,priorBytes=allocationBytes;
   const auto callsBetween=after::ordinaryTextCalls;
   allocations=allocationBytes=0;tracking=true;
   const auto candidate=after::ordinary(guardAfter,now,game);
   tracking=false;const auto candidateAlloc=allocations,candidateBytes=allocationBytes;
   check(prior==candidate,"identity guard preserves complete ordinary output bytes");
   check(callsBetween==callsBefore+1,"unguarded current ordinary invokes actual packetTextView");
   check(after::ordinaryTextCalls==callsBetween+(expectTextCall?1U:0U),"guard routes by both actual pid and birth, independent of available FPS");
   guardAllocationObservations.push_back({{"scene",label},{"pid",game.pid},{"processCreated",game.processCreated},{"packetTextViewCalls",after::ordinaryTextCalls-callsBetween},{"before",{{"allocations",priorAlloc},{"bytes",priorBytes}}},{"after",{{"allocations",candidateAlloc},{"bytes",candidateBytes}}}});
   return candidate;
  };
  const TargetIdentity targetA{2077,99},targetB{88,100};
  bindGuard(targetA,epoch-10000);
  guardBefore.hardware(epoch/1000,180,101,75,30,"A",epoch,5.5,1000);
  guardAfter.hardware(epoch/1000,180,101,75,30,"A",epoch,5.5,1000);
  check(!observeGuard(targetA,epoch,"A-active",true).empty(),"A starts with a genuine FPS packet");
  const std::array<TargetIdentity,3> invalidTargets{{{0,0},{77,0},{0,99}}};
  std::uint64_t now=epoch;
  for(const auto game:invalidTargets)for(unsigned repetition=0;repetition<4;++repetition){
   now+=1000;bindGuard(game,now);
   check(observeGuard(game,now,"repeated-invalid-identity",false).empty(),"all repeated incomplete identities emit empty text");
   check(guardBefore.packet(now).is_null()&&guardAfter.packet(now).is_null(),"Output.bind resets even when only birth or only pid is missing");
  }
  now=epoch+20000;bindGuard(targetB,now);
  check(observeGuard(targetB,now,"active-target-no-FPS",true).empty(),"complete active identity with no FPS still executes original packetTextView");
  guardBefore.hardware(epoch/1000,999,999,99,99,"old-A",now,1,1000);
  guardAfter.hardware(epoch/1000,999,999,99,99,"old-A",now,1,1000);
  check(observeGuard(targetB,now,"B-rejects-pre-bind-poll",true).empty(),"B cannot reuse a poll from before binding");
  now+=1000;
  guardBefore.hardware(now/1000,90,60,55,22,"B",now,11.1,1000);
  guardAfter.hardware(now/1000,90,60,55,22,"B",now,11.1,1000);
  const auto newText=observeGuard(targetB,now,"B-new-genuine-poll",true);
  check(!newText.empty(),"B recovers on its own genuine producer poll");
  const auto newPacket=json::parse(newText);
  check(newPacket["pid"]==targetB.pid&&newPacket["processCreated"]==std::to_string(targetB.processCreated)&&newPacket["game"]=="B"&&newPacket["fps"]==90,"B packet retains its own identity and FPS");
  check(observeGuard(targetB,now+6000,"active-target-expired-FPS",true).empty(),"active identity with expired FPS still takes original serialization path");
 }
 cases.push_back("private ordinary identity guard: A -> repeated (0,0)/(pid,0)/(0,birth) -> B, absent/expired active FPS; allocation observations only");

 // Warm realistic ordinary + 100 ms output paths before counting just actual output/publication work.
 resetCache();a.reset();b.reset();bind(a,b);std::size_t ordinaryA=0,ordinaryB=0,ordinaryBytesA=0,ordinaryBytesB=0,fastA=0,fastB=0,fastBytesA=0,fastBytesB=0;unsigned ordinaryCalls=0,fastCalls=0;
 for(unsigned i=0;i<5200;++i){const auto now=epoch+i*100ULL;
  if(i%10==0){const auto poll=(now/3000)*3;hardware(a,b,poll,180,101,75,30,title,now,5.5);}
  rtss(a,b,now,120,8.3+double(i%13)/10);
  const bool count=i>=200;
  if(i%10==0){
   allocations=allocationBytes=0;tracking=count;auto x=before::ordinary(a,now,ordinaryTarget);tracking=false;ordinaryA+=allocations;ordinaryBytesA+=allocationBytes;
   allocations=allocationBytes=0;tracking=count;auto y=after::ordinary(b,now,ordinaryTarget);tracking=false;ordinaryB+=allocations;ordinaryBytesB+=allocationBytes;
   check(x==y,"measured ordinary lane bytes match");if(count)++ordinaryCalls;
  }
  allocations=allocationBytes=0;tracking=count;before::fast(a,now,7);tracking=false;fastA+=allocations;fastBytesA+=allocationBytes;
  allocations=allocationBytes=0;tracking=count;after::fast(b,now,7);tracking=false;fastB+=allocations;fastBytesB+=allocationBytes;
  check(meta(before::g_monitorSnapshot)==meta(after::g_monitorSnapshot),"measured fast lane complete cache matches");if(count)++fastCalls;
 }
 check(ordinaryA>ordinaryB&&ordinaryBytesA>ordinaryBytesB,"ordinary production call removes JSON tree and serializer allocations");
 check(fastA>fastB&&fastBytesA>fastBytesB,"fast production call removes packet tree copy and reuses transferred string buffers");
 work.push_back({{"lane","ordinary"},{"calls",ordinaryCalls},{"before",{{"allocations",ordinaryA},{"bytes",ordinaryBytesA}}},{"after",{{"allocations",ordinaryB},{"bytes",ordinaryBytesB}}}});
 work.push_back({{"lane","fast"},{"calls",fastCalls},{"before",{{"allocations",fastA},{"bytes",fastBytesA}}},{"after",{{"allocations",fastB},{"bytes",fastBytesB}}}});
 json result={{"ok",true},{"checks",checks},{"comparisons",comparisons},{"cases",cases},{"operations",work},{"privateGuardAllocationObservations",guardAllocationObservations},{"scope","Exact ordinary/fast callsites and publishers, actual current Output with inert deterministic receipts, complete output bytes/types/proofs/ownership/caps. Allocation work only for output paths after warmup; no hardware/RTSS mapping reads, IPC/CPU percentage/timing benchmark or deployed runtime."}};
 std::ofstream(argv[1])<<result.dump(2);std::cout<<result.dump(2)<<'\n';
}
`;

fs.writeFileSync(out+'/frame-buffer.cpp',cpp);
const batch=out+'/compile-run.bat';fs.writeFileSync(batch,['@echo off','call "C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat" >nul','if errorlevel 1 exit /b %ERRORLEVEL%',`cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE "${out}/frame-buffer.cpp" /I"${root}/native" /Fo"${out}/frame-buffer.obj" /Fe"${out}/frame-buffer.exe"`,'if errorlevel 1 exit /b %ERRORLEVEL%',`"${out}/frame-buffer.exe" "${out}/RESULT.json"`,'exit /b %ERRORLEVEL%',''].join('\r\n'));
const run=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c','""'+batch+'""'],{windowsHide:true,windowsVerbatimArguments:true,encoding:'utf8',timeout:60000,maxBuffer:3e6,cwd:out,env});
if(run.error)throw run.error;
const diagnostic=(run.stdout||'')+(run.stderr||'');
if(omitCurrent){
 assert.equal(run.status,1,diagnostic);
 assert.deepEqual(diagnostic.split(/\r?\n/).filter(line=>line.startsWith('FAIL ')),
  ['FAIL revoked same-generation fast publication mutated the retained snapshot']);
 assert(!fs.existsSync(out+'/RESULT.json'),'Negative control wrote a positive receipt');
 console.log('NEGATIVE_CONTROL_CAUGHT: omitted late/current predicate');
 return;
}
assert.equal(run.status,0,diagnostic);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const pins={source,before:{ordinary:sha(oldPart('ORDINARY')),fast:sha(oldPart('FAST')),publisher:sha(oldPart('PUBLISH'))},after:{ordinary:sha(ordinary),fast:sha(fast),publisher:sha(publisher)},main:sha(bytes[0]),frameOutput:sha(bytes[1]),contract:sha(bytes[2]),baselineFixture:sha(bytes[3]),test:sha(fs.readFileSync(new URL(import.meta.url)))};
const result=JSON.parse(fs.readFileSync(out+'/RESULT.json','utf8'));assert(result.ok===true);
for(const [i,file] of inputs.entries())assert(fs.readFileSync(admittedInput(file)).equals(bytes[i]),'Frame buffer input changed: '+file);
if(evidence){
 fs.writeFileSync(evidence+'/RESULT.json',JSON.stringify(result,null,2),{flag:'wx'});
 fs.writeFileSync(evidence+'/SOURCE-PINS.json',JSON.stringify(pins,null,2),{flag:'wx'});
}
console.log(JSON.stringify({ok:result.ok,checks:result.checks,comparisons:result.comparisons,cases:result.cases,operations:result.operations},null,2));
 });
}
if(explicit)withHwinfoFixtureOutput(explicit,'frame-buffer-receipt',runFixture);
else runFixture(null);
