// Real native parser, freshness entry points, publisher and sole cache.
// All SM2 input is synthetic; no process, mapping or hardware IO is called.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {monitorPrefix,runMonitorBuild} from './fixtures/monitor_linked_build.mjs';
const root=process.cwd().replaceAll('\\','/');
const side=process.env.YMCC_PRODUCER_TIME_SIDE||'both';
assert(['before','after','both'].includes(side));
const requested=process.env.YMCC_PRODUCER_TIME_OUT;
const historical=process.env.YMCC_PRODUCER_TIME_BASELINE||requested;
assert(side==='after'||historical,'Specify historical producer input or select YMCC_PRODUCER_TIME_SIDE=after');
const versions=side==='both'?['before','after']:[side];
withHwinfoFixtureOutput(requested,'producer-time',out=>{
const original=version=>version==='before';
const input=(version,name)=>resolveHwinfoInput(path.join(original(version)?path.join(historical,'before'):root,'native',name));
const paths=version=>[input(version,'main.cpp'),input(version,'monitor_freshness.h')];
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const frozen=versions.includes('before')?resolveHwinfoInput(path.join(historical,'before-generator','memory-publication.cpp')):null;
const inputs=[...versions.flatMap(paths),...(frozen?[frozen]:[]),'tools/monitor_producer_time_bound_selftest.mjs',
 'tools/monitor_memory_publication_selftest.mjs','tools/fixtures/monitor_linked_build.mjs','tools/fixtures/monitor_workspace_msvc.mjs',
 'tools/fixtures/baseline_build_storage.mjs','tools/fixtures/hwinfo_fixture_output.mjs','tools/boot_modes_fixture/harness.mjs'];
const pins=()=>Object.fromEntries(inputs.map(file=>[file,sha(file)]));
const beforePins=pins();
const builds=[];
for(const version of versions){
 const folder=path.join(out,version);
 const existing=fs.lstatSync(folder,{throwIfNoEntry:false});
 if(existing){
  assert(version==='before'&&!path.relative(out,historical)&&existing.isDirectory()&&!existing.isSymbolicLink()&&
   fs.readdirSync(folder).every(name=>name==='native'),'Producer time requires a fresh output side');
 }
}
for(const version of versions){
 const [mainFile,headerFile]=paths(version);
 const source=fs.readFileSync(mainFile,'utf8');
 let prefix;
 if(version==='before'){
  const parts=fs.readFileSync(frozen,'utf8').split('struct Row{');
  assert(parts.length===2&&parts[0]);
  prefix=parts[0].replace(root+'/native/monitor_freshness.h',headerFile.replaceAll('\\','/'));
  assert(prefix.includes(headerFile.replaceAll('\\','/')),'Historical generator is not bound to the selected header');
 }else prefix=monitorPrefix(out);
 const begin=source.indexOf('        const unsigned long long producerMs =',source.indexOf('static void nativeMonitorLoop()'));
 const finish=source.indexOf('        const bool hwFresh =',source.indexOf('static void nativeMonitorLoop()'));
 const newer=source.indexOf('        const unsigned long long producerAgeMs =',source.indexOf('static void nativeMonitorLoop()'));
 const age=begin>=0?source.slice(begin,finish):source.slice(newer,finish);assert(age.includes('producerAgeMs'));
 const parserStart=prefix.indexOf('static bool monitorParseHWiNFOView('),parserEnd=prefix.indexOf('static std::string nativeMonitorTopPayloadText(',parserStart);assert(parserStart>0&&parserEnd>parserStart);
 const tracked=`static const void* trackedRows=nullptr;static size_t producerRowsCopied=0;static void* observedMemcpy(void*d,const void*s,size_t n){if(s==trackedRows)producerRowsCopied+=n;return std::memcpy(d,s,n);}\n`;
 prefix=prefix.slice(0,parserStart)+tracked+prefix.slice(parserStart,parserEnd).replaceAll('memcpy(','observedMemcpy(')+prefix.slice(parserEnd);
 const harness=String.raw`
#include <map>
#include <cstdlib>
template<class T>void put(std::vector<BYTE>&b,size_t at,T v){memcpy(b.data()+at,&v,sizeof(v));}
std::vector<BYTE> bytes(uint64_t poll){const uint32_t so=48,ss=268,sc=2,rs=316,ro=so+ss*sc,rc=2048;std::vector<BYTE>b(ro+rs*rc);put(b,0,uint32_t{0x53695748});put(b,4,uint32_t{2});put(b,8,uint32_t{1});put(b,12,poll);put(b,20,so);put(b,24,ss);put(b,28,sc);put(b,32,ro);put(b,36,rs);put(b,40,rc);put(b,44,uint32_t{3000});const char*names[]={"CPU [#0]: AMD Ryzen","PresentMon: fixture"};for(uint32_t i=0;i<sc;i++)memcpy(b.data()+so+i*ss+8,names[i],strlen(names[i]));
 for(uint32_t i=0;i<rc;i++){const auto at=ro+i*rs;const char*name=i==0?"CPU Package Power":i==1?"CPU (Tctl/Tdie)":i==2?"Framerate Presented (avg)":"Core Utility";const char*unit=i==0?"W":i==1?"C":i==2?"FPS":"%";put(b,at+4,uint32_t{i==2?1u:0u});memcpy(b.data()+at+12,name,strlen(name));memcpy(b.data()+at+268,unit,strlen(unit));put(b,at+284,i==0?30.0:i==1?65.0:i==2?180.0:25.0);}
 return b;}
json top(const NativeMonitorHw&h,bool healthy,long long ts){return json::parse(nativeMonitorTopPayloadText(h,true,false,-1,-1,25,ts,healthy,json::array({20,30}),1700000000000LL,{},0,0,{},{},{},{},true,1700000000000LL));}
int main(int argc,char**argv){assert(argc==2);json checks=json::array(),results=json::object();
 auto check=[&](const std::string&n,bool ok){
   if(!ok){std::cerr<<"FAIL: "<<n<<std::endl;std::exit(1);}
   checks.push_back(n);
 };
 constexpr bool before=__BEFORE__;static constexpr uint64_t now=1700000000000ULL;constexpr long long last=1699999999000LL;
 auto probe=[&](const std::string&name,uint64_t poll,uint64_t nowMs=now,uint32_t period=3000){
 auto b=bytes(poll);put(b,44,period);trackedRows=b.data()+48+268*2;producerRowsCopied=0;NativeMonitorHw hw;bool unstable=false;ymcc::monitorparse::Reuse<NativeMonitorHw>cache;cache.begin(1);const bool readable=monitorParseHWiNFOView(b.data(),b.size(),hw,unstable,false,&cache);
 __AGE__
 MonitorFreshnessState state;const bool fresh=!monitorFreshnessTick(state,hw.producerPollTime,hw.producerPeriodMs,1000,producerAgeMs);const bool healthy=monitorHwHealthyVerdict(readable,hw.sharedOk,hw.producerPollTime,fresh);const auto display=monitorDisplayTimestampMs(readable,hw.sharedOk,hw.producerPollTime,fresh,nowMs,last);
 results[name]={{"poll",std::to_string(poll)},{"readable",readable},{"fresh",fresh},{"healthy",healthy},{"displayTimestamp",display},{"rowBytesCopiedFromProducer",producerRowsCopied},{"cacheRetained",cache.hasPacket()},{"top",top(hw,healthy,display)}};return results[name];};
 const uint64_t wrap=18446745773709552ULL; // poll*1000 wraps to now+384 in U64.
 auto bad=probe("overflow-wraps-near-now",wrap);check("frozen bug reproduces or current gate rejects wrapped time",before?(bad["healthy"]==true):(bad["healthy"]==false));check("wrapped time cannot refresh the display timestamp after fix",before?bad["displayTimestamp"]==now:bad["displayTimestamp"]==last);check("unusable producer time avoids row copy and cache staging after fix",before?bad["rowBytesCopiedFromProducer"].get<size_t>()>0:bad["rowBytesCopiedFromProducer"]==0&&bad["cacheRetained"]==false);
 for(uint64_t poll:std::vector<uint64_t>{UINT64_MAX,UINT64_MAX/1000+1,uint64_t{9223372036854776ULL}}){auto r=probe("invalid-"+std::to_string(poll),poll);check("invalid time rejects early: "+std::to_string(poll),before?r["readable"]==true:r["readable"]==false&&r["rowBytesCopiedFromProducer"]==0&&r["displayTimestamp"]==last);}
 auto valid=probe("current",now/1000);check("ordinary genuine input remains visible",valid["healthy"]==true&&valid["top"]["tdpW"]==30&&valid["top"]["tempC"]==65);
 auto stale=probe("old",now/1000-10);check("old valid producer input remains expired",stale["healthy"]==false&&stale["displayTimestamp"]==last);
 auto zero=probe("zero",0);check("zero header remains readable but never healthy",zero["readable"]==true&&zero["healthy"]==false&&zero["displayTimestamp"]==last);
 auto rollback=probe("clock-rollback",now/1000+3600);
 if(before){
   check("representable source clock rollback behavior is preserved",rollback["healthy"]==true);
 }else{
   check("one hour ahead cannot refresh the display",rollback["healthy"]==false&&rollback["displayTimestamp"]==last);
   auto edge=probe("ahead-1000ms",now/1000+1);
   check("one second of skew is bounded by collection time",edge["healthy"]==true&&edge["displayTimestamp"]==now);
   auto future=probe("ahead-1001ms",now/1000+1,now-1);
   check("one millisecond over tolerance rejects a readable source",future["readable"]==true&&future["healthy"]==false&&future["displayTimestamp"]==last);
   auto recent=probe("recent",now/1000-2);
   check("a fresh reading retains its producer time",recent["healthy"]==true&&recent["displayTimestamp"]==now-2000);
   for(uint32_t period:{500u,1000u,3000u}){
     const auto label="period-"+std::to_string(period);
     const auto deadline=now+(period==3000?6000:5000);
     auto sample=probe(label,now/1000,deadline-1,period);
     auto down=probe(label+"-down",now/1000,deadline,period);
     check(label+" expires at producer threshold",sample["healthy"]==true&&down["healthy"]==false);
   }
 }
 MonitorFreshnessState state;check("stable values remain fresh inside the producer period",!monitorFreshnessTick(state,now/1000,3000,1000,0)&&!monitorFreshnessTick(state,now/1000,3000,6999,0));check("frozen producer expires at original monotonic deadline",monitorFreshnessTick(state,now/1000,3000,7000,0));check("genuine producer update recovers freshness",!monitorFreshnessTick(state,now/1000+3,3000,7001,0));
 check("health entry rejects an unusable time even when caller supplies fresh=true",before?monitorHwHealthyVerdict(true,true,wrap,true):!monitorHwHealthyVerdict(true,true,wrap,true));
 check("FPS control entry independently rejects unusable source time",before?monitorFpsPayloadAllowed(true,true,wrap,true,true,180):!monitorFpsPayloadAllowed(true,true,wrap,true,true,180));
 MonitorFreshnessState direct;check("freshness entry independently marks unrepresentable time stale",before?!monitorFreshnessTick(direct,wrap,3000,2000,0):monitorFreshnessTick(direct,wrap,3000,2000,0));
 check("a genuine time update recovers after independently rejected time",!monitorFreshnessTick(direct,now/1000,3000,2001,0));
 auto wide=probe("beyond-32-bit-seconds",4294967296ULL);check("valid U64 seconds retain more than 32 bits",wide["readable"]==true&&wide["poll"]=="4294967296");
 auto limit=probe("signed-millisecond-boundary",9223372036854775ULL);check("largest whole second representable as signed milliseconds is admitted",limit["readable"]==true);
 if(!before)check("representable future times are readable but unhealthy",wide["healthy"]==false&&limit["healthy"]==false);
 NativeMonitorHw h;bool unstable=false;ymcc::monitorparse::Reuse<NativeMonitorHw>reuse;reuse.begin(1);auto a=bytes(now/1000),b=bytes(wrap);monitorParseHWiNFOView(a.data(),a.size(),h,unstable,false,&reuse);check("valid source stages the bounded existing cache",reuse.hasPacket());h={};const bool accepted=monitorParseHWiNFOView(b.data(),b.size(),h,unstable,false,&reuse);check("bad source cannot retain a prior packet after fix",before?accepted:!accepted&&!reuse.hasPacket());h={};check("normal sampling resumes after rejected source",monitorParseHWiNFOView(a.data(),a.size(),h,unstable,false,&reuse)&&h.packagePower==30);
 std::ofstream(argv[1])<<json({{"ok",true},{"checks",checks.size()},{"cases",checks},{"results",results},{"before",before},{"hardwareReads",false}}).dump(2);std::cout<<"PRODUCER_TIME "<<checks.size()<<" checks\n";
}
`;
 const dir=path.join(out,version);
 if(!fs.existsSync(dir))fs.mkdirSync(dir);
 const cpp=prefix+harness.replace('__BEFORE__',String(version==='before')).replace('__AGE__',age);
 const {run,finish:finishBuild}=runMonitorBuild(dir,'producer-time',cpp);
 console.log(version+': '+((run.stdout||'')+(run.stderr||'')).slice(-2500));
 assert.equal(run.status,0);
 const resultPath=resolveHwinfoInput(path.join(dir,'RESULT.json'));
 const result=JSON.parse(fs.readFileSync(resultPath,'utf8'));
 assert(result.ok===true&&result.hardwareReads===false&&result.before===(version==='before')&&
  Array.isArray(result.cases)&&result.checks>0&&result.cases.length===result.checks);
 assert.deepEqual(pins(),beforePins,'Producer time inputs changed');
 result.sourcePins={source:beforePins[mainFile],header:beforePins[headerFile]};
 builds.push({result,resultPath,finish:finishBuild});
}
for(const {result,resultPath,finish} of builds){
 result.executable=finish();
 fs.writeFileSync(resultPath,JSON.stringify(result,null,2)+'\n');
}
});
