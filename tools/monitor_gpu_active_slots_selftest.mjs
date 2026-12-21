// Existing unified GPU parser: occupied slots only. Frozen/current production
// parser and publisher, original archived rows + deterministic synthetic cases.
// No live mappings, hardware APIs, application changes or CPU timing benchmark.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
import {runFoldedCorpus,adaptCurrentGpuCases} from './fixtures/monitor_folded_corpus.mjs';
const root=process.cwd().replaceAll('\\','/');
const currentOnly=process.argv[2]==='--current-only';
assert(process.argv.length===(currentOnly?3:2),'Use [--current-only]');
const history=path.resolve(process.env.YMCC_GPU_ACTIVE_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/gpu-active-slots-20261016');
const sides=currentOnly?['after']:['before','after'];
const input=(side,name)=>resolveHwinfoInput(side==='before'?path.join(history,'before/native',name):'native/'+name);
const pins=()=>sides.map(side=>['main.cpp','monitor_gpu_selection.h'].map(name=>crypto.createHash('sha256').update(fs.readFileSync(input(side,name))).digest('hex')));
const start=pins();
await runFoldedCorpus(process.env.YMCC_GPU_ACTIVE_OUT,'gpu-active-slots',async({out,generated,run,save})=>{
const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j);};
const harness=String.raw`
#include <new>
#include <cstdlib>
#include <utility>
static bool trackAllocations=false;static std::size_t allocations=0;
void* operator new(std::size_t n){if(trackAllocations)++allocations;if(void* p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void operator delete(void* p)noexcept{std::free(p);}void operator delete(void* p,std::size_t)noexcept{std::free(p);}
struct Row{std::string name,unit;double value;uint32_t group=0;};
template<class T>void put(std::vector<BYTE>&b,size_t i,T v){memcpy(b.data()+i,&v,sizeof(v));}
static std::vector<BYTE> buffer(const std::vector<Row>&rows,uint32_t period=1000,uint32_t count=128){const uint32_t so=48,ss=268,rs=316,ro=so+ss*count;std::vector<BYTE>b(ro+rows.size()*rs);put(b,0,uint32_t{0x53695748});put(b,4,uint32_t{2});put(b,8,uint32_t{1});put(b,12,1700000000ULL);put(b,20,so);put(b,24,ss);put(b,28,count);put(b,32,ro);put(b,36,rs);put(b,40,uint32_t(rows.size()));put(b,44,period);for(uint32_t i=0;i<count;++i){std::string name=i==1?"iGPU [#1]: AMD Radeon 8060S":i==2?"dGPU [#0]: NVIDIA GeForce RTX 5080":"GPU [#"+std::to_string(i)+"]";put(b,so+i*ss,uint32_t(100+i));put(b,so+i*ss+4,uint32_t(1));memcpy(b.data()+so+i*ss+8,name.c_str(),name.size()+1);}for(size_t i=0;i<rows.size();++i){const auto&r=rows[i];const auto p=ro+i*rs;put(b,p+4,r.group);assert(r.name.size()<128&&r.unit.size()<16);memcpy(b.data()+p+12,r.name.c_str(),r.name.size()+1);memcpy(b.data()+p+268,r.unit.c_str(),r.unit.size()+1);put(b,p+284,r.value);put(b,p+300,0.0);}return b;}
static bool parse(std::vector<BYTE>&b,NativeMonitorHw&h,ymcc::monitorparse::Reuse<NativeMonitorHw>*r=nullptr){bool unstable=false;return monitorParseHWiNFOView(b.data(),b.size(),h,unstable,false,r);}
static json top(const NativeMonitorHw&h,bool healthy=true){return json::parse(nativeMonitorTopPayloadText(h,true,false,-1,-1,0,1700000000000LL,healthy,json::array(),0,{},0,0,{},{},{},{}));}
static json gpu(const ymcc::monitorgpu::Device&d){return {{"key",{d.key.id,d.key.instance,d.key.anonymousIndex}},{"name",std::string(d.key.name.data())},{"sensor",d.sensorIndex},{"power",d.power},{"clock",d.clock},{"load",d.load},{"temp",d.temperature},{"powerRank",d.powerRank},{"loadRank",d.loadRank},{"memoryRank",d.memoryUsedRank},{"voltage",{d.voltage.volts,d.voltage.rank}},{"memory",{d.memory.used,d.memory.available,d.memory.total,d.memory.load}}};}
static json all(const ymcc::monitorgpu::Readings&r){json a=json::array();for(size_t i=0;i<r.size();++i)a.push_back(gpu(r.at(i)));return a;}
static ymcc::monitorgpu::Identity identity(uint32_t i){ymcc::monitorgpu::Identity k;k.id=100+i;k.instance=1;k.anonymousIndex=i;const std::string n=i==1?"iGPU [#1]: AMD Radeon":"dGPU [#0]: NVIDIA";memcpy(k.name.data(),n.c_str(),n.size()+1);return k;}
static bool add(ymcc::monitorgpu::Readings&r,uint32_t i,const char*n,const char*u,double v,bool readable=true){const MonitorFoldedText name{std::string_view(n)},unit{std::string_view(u)};return r.add(i,name,unit,v,readable,identity);}
static std::vector<std::string> checks;static int failures=0;
static void check(const char*n,bool ok){checks.push_back(n);if(!ok){++failures;std::cerr<<"FAIL "<<n<<"\n";}}
int main(int argc,char**argv){assert(argc==3);constexpr bool modern=MODERN;json cases=json::object(),nativeCases=json::object();
 static_assert(std::is_nothrow_copy_constructible_v<ymcc::monitorgpu::Readings>);
 static_assert(std::is_nothrow_copy_assignable_v<ymcc::monitorgpu::Readings>);
 static_assert(std::is_nothrow_copy_constructible_v<NativeMonitorHw>);
 {deviceInitializations=0;ymcc::monitorgpu::Readings r;const auto a=deviceInitializations;deviceInitializations=0;ymcc::monitorgpu::Readings v{};check("default and value construction leave no occupied slots",!r.size()&&!v.size()&&a==(modern?0u:64u)&&deviceInitializations==(modern?0u:64u));}
 {deviceInitializations=0;NativeMonitorHw h{};check("value initialized native packet has only demanded GPU initialization",!h.gpuReadings.size()&&deviceInitializations==(modern?0u:64u));}
 {alignas(ymcc::monitorgpu::Readings) unsigned char storage[sizeof(ymcc::monitorgpu::Readings)];memset(storage,0xA5,sizeof(storage));auto*r=::new(static_cast<void*>(storage))ymcc::monitorgpu::Readings;check("poisoned unused storage is never exposed",!r->size()&&!r->best()&&!r->find(identity(2))&&!r->hasMemoryEvidence());add(*r,2,"GPU Power","W",45);check("new slot restores every default from poisoned storage",r->size()==1&&r->at(0).power==45&&r->at(0).clock==-1&&r->at(0).memory.used==-1&&r->at(0).voltage.volts==-1&&r->at(0).loadRank==0);r->~Readings();}
 {ymcc::monitorgpu::Readings r;deviceInitializations=0;check("unrelated row stays unconsumed",!add(r,2,"CPU Package Power","W",35));check("invalid known GPU rows remain consumed without creating devices",add(r,2,"GPU Power","W",-1)&&add(r,2,"GPU Power","W",1,false)&&add(r,2,"GPU Temperature","C",151)&&add(r,2,"GPU Power Limit","W",80)==false&&r.size()==0&&deviceInitializations==0);add(r,2,"GPU Power","W",0);check("valid zero creates exactly one occupied value",r.size()==1&&r.at(0).power==0&&deviceInitializations==(modern?1u:0u));for(unsigned i=0;i<20;++i)add(r,2,"GPU Core Load","%",i);check("updates reuse the initialized last slot",r.size()==1&&r.at(0).load==19&&deviceInitializations==(modern?1u:0u));}
 {ymcc::monitorgpu::Readings r;add(r,1,"GPU Power","W",5);add(r,2,"GPU Power","W",50);add(r,1,"GPU Clock","MHz",700);check("nonadjacent groups retain separate values",r.size()==2&&r.at(0).clock==700&&r.at(1).clock==-1&&r.best()->sensorIndex==2);r.retainMemoryEvidence([](uint32_t i){return ymcc::monitormemory::D3DMemory{double(i*10),double(i*20)};});const auto expected=all(r);deviceInitializations=0;auto copy=r;ymcc::monitorgpu::Readings assigned;const auto initialized=deviceInitializations;assigned=r;auto moved=std::move(copy);ymcc::monitorgpu::Readings moveAssigned;const auto initialized2=deviceInitializations;moveAssigned=std::move(assigned);check("copy and move preserve only occupied values without new Device construction",all(moved)==expected&&all(moveAssigned)==expected&&initialized==(modern?0u:64u)&&initialized2==(modern?0u:128u)&&deviceInitializations==initialized2);check("copied D3D evidence remains associated with destination slots",moved.diagnosticD3D(&moved.at(0)).dedicated==10&&moved.diagnosticD3D(&r.at(0)).dedicated==-1);add(r,1,"GPU Power","W",99);check("source mutation cannot alter copied GPU values",all(moved)==expected&&r.best()->power==99);r={};add(r,2,"GPU Core Load","%",23);check("reset then reuse cannot retain old metrics or evidence",r.size()==1&&r.at(0).power==-1&&r.at(0).clock==-1&&r.at(0).load==23&&!r.hasMemoryEvidence());}
 {ymcc::monitorgpu::Readings r;deviceInitializations=0;for(uint32_t i=0;i<65;++i)add(r,i,"GPU Power","W",i);check("capacity stays at 64 and rejected 65th slot is not initialized",r.size()==64&&r.best()->sensorIndex==63&&deviceInitializations==(modern?64u:0u));auto c=r;check("full capacity copies preserve the last slot",all(c)==all(r)&&c.at(63).power==63);}
 {std::vector<ymcc::monitorgpu::Readings> values;for(unsigned i=0;i<70;++i){ymcc::monitorgpu::Readings r;add(r,i,"GPU Power","W",i);values.push_back(r);}bool ok=true;for(unsigned i=0;i<values.size();++i)ok=ok&&values[i].size()==1&&values[i].at(0).sensorIndex==i&&values[i].at(0).power==i;check("vector relocation preserves active union lifetimes",ok);}
 auto save=[&](const std::string&name,std::vector<Row> rows){auto b=buffer(rows);NativeMonitorHw h;check((name+" parses").c_str(),parse(b,h));cases[name]=top(h);nativeCases[name]=all(h.gpuReadings);};
 save("cpu-only",{{"CPU Package Power","W",30},{"Physical Memory Used","MB",2048},{"Physical Memory Available","MB",6144}});
 save("two-GPU",{{"GPU Power","W",7,1},{"GPU D3D Memory Dedicated","MB",900,1},{"GPU Power","W",80,2},{"GPU Clock","MHz",2000,2},{"GPU Core Load","%",98,2},{"GPU Temperature","C",72,2},{"GPU Memory Allocated","MB",8192,2},{"GPU Memory Available","MB",8192,2}});
 save("AMD-dedicated-zero",{{"GPU Power","W",25,1},{"GPU D3D Memory Dedicated","MB",0,1},{"GPU D3D Memory Dynamic","MB",250,1},{"GPU Memory Usage","MB",30000,1}});
 save("AMD-shared-fallback",{{"GPU Power","W",25,1},{"GPU D3D Memory Dedicated","MB",-1,1},{"GPU D3D Memory Dynamic","MB",250,1}});
 save("invalid-GPU",{{"GPU Power","W",-1,2},{"GPU Clock","MHz",10001,2},{"GPU Core Load","%",101,2},{"GPU Temperature","C",151,2},{"GPU Voltage","V",5,2}});
 save("voltage-and-priorities",{{"GPU Chip Power","W",100,2},{"GPU Power","W",20,2},{"GPU D3D Usage","%",99,2},{"GPU Core Load","%",5,2},{"GPU Voltage","V",1.1,2},{"GPU Core Voltage","mV",900,2}});
 std::ifstream in(argv[2]);json original;in>>original;std::vector<Row> archived;for(const auto&r:original["rows"])if(r["value"].is_number())archived.push_back({r["name"],r["unit"],r["value"],r["sensorIndex"]});save("archived-original-values",archived);
 for(unsigned n:std::vector<unsigned>{1,2,7,63,64,65}){std::vector<Row> rows;for(unsigned i=0;i<n;++i){rows.push_back({"GPU Power","W",double(i),i});rows.push_back({"GPU Clock","MHz",double(1000+i),i});}save("devices-"+std::to_string(n),std::move(rows));}
 {auto b=buffer({{"GPU Power","W",5,1},{"GPU Power","W",50,2}});NativeMonitorHw h;assert(parse(b,h));ymcc::monitorgpu::StickySelection s;h.useGpu(s.select(h.gpuReadings,true));const auto id=h.gpuReadings.at(1).key;auto missing=buffer({{"GPU Power","W",7,1}});NativeMonitorHw h2;assert(parse(missing,h2));h2.useGpu(s.select(h2.gpuReadings,true));check("unplugged selected GPU does not borrow a remaining GPU",s.pinned()&&!h2.gpuSelectedPresent&&h2.gpuMemory.used==-1);cases["unplugged"]=top(h2);}
 {auto b=buffer({{"GPU Power","W",5,1},{"GPU Power","W",50,2}},2000);auto cache=std::make_unique<ymcc::monitorparse::Reuse<NativeMonitorHw>>();cache->begin(1);NativeMonitorHw h;assert(parse(b,h,cache.get()));deviceInitializations=0;NativeMonitorHw reused;assert(parse(b,reused,cache.get()));check("source cache copy preserves active values without extra Device construction",all(h.gpuReadings)==all(reused.gpuReadings)&&deviceInitializations==(modern?0u:64u));cases["cache-hit"]=top(reused);cache->reset();check("source cache releases the old packet",!cache->hasPacket()&&cache->retainedBytes()==0);}
 json work=json::object();for(unsigned count:std::vector<unsigned>{0,1,2,64}){std::vector<Row> rows{{"CPU Package Power","W",30}};for(unsigned i=0;i<count;++i)rows.push_back({"GPU Power","W",double(i),i});auto b=buffer(rows,1000);NativeMonitorHw warm;assert(parse(b,warm));allocations=0;deviceInitializations=0;trackAllocations=true;double valueChecksum=0;for(unsigned i=0;i<200;++i){put(b,12,1700000000ULL+i);const auto reading=48+268*128+284;put(b,reading,20.0+double(i%30));if(count)put(b,reading+316,5.0+double(i%50));NativeMonitorHw h;assert(parse(b,h));assert(h.gpuReadings.size()==count);valueChecksum+=h.packagePower+(count?h.gpuReadings.at(0).power:0);}trackAllocations=false;work[std::to_string(count)]={{"calls",200},{"initializedDevices",deviceInitializations},{"heapAllocations",allocations},{"valueChecksum",valueChecksum}};check(("updated 1s source initializes only occupied slots for "+std::to_string(count)+" GPUs").c_str(),deviceInitializations==200*(modern?count:64)&&allocations==0);}
 json result={{"ok",failures==0},{"checks",checks},{"cases",cases},{"nativeCases",nativeCases},{"work",work},{"packetBytes",sizeof(NativeMonitorHw)},{"gpuBytes",sizeof(ymcc::monitorgpu::Readings)},{"hardwareReads",false},{"newTimers",false}};std::ofstream(argv[1])<<result.dump(2);std::cout<<"GPU active slots: "<<checks.size()<<" checks, "<<failures<<" failures\n";return failures?2:0;
}
`;
const results={};
const actual=currentOnly?adaptCurrentGpuCases(harness):harness;
for(const side of sides){
 const source=fs.readFileSync(input(side,'main.cpp'),'utf8');let header=generated.slice(0,generated.indexOf('struct NativeMonitorHw {'));
 let gpu=fs.readFileSync(input(side,'monitor_gpu_selection.h'),'utf8');assert(gpu.includes('double power=-1,clock=-1,load=-1,temperature=-1;'));gpu=gpu.replace('double power=-1,clock=-1,load=-1,temperature=-1;','double power=(++deviceInitializations,-1.0),clock=-1,load=-1,temperature=-1;').replace('#include "monitor_memory_network.h"','#include "'+root+'/native/monitor_memory_network.h"').replace('#include "monitor_voltage.h"','#include "'+root+'/native/monitor_voltage.h"');fs.writeFileSync(out+'/'+side+'-gpu.h',gpu);header=header.replace(root+'/native/monitor_gpu_selection.h',out+'/'+side+'-gpu.h');
 const prefix='#include <cstddef>\nstatic std::size_t deviceInitializations=0;\n'+header+cut(source,'struct NativeMonitorHw {','\n};')+'\n};\n'+cut(source,'static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO(')+'\n'+cut(source,'static std::string nativeMonitorTopPayloadText(','\n}')+'\n}';const file=out+'/'+side;results[side]=run(file,prefix+'\n#define MODERN '+(side==='after'?1:0)+'\n'+actual,null,{corpusMode:false,optimize:false});
}
assert.deepEqual(pins(),start);
if(!currentOnly){
assert.deepEqual(results.after.cases,results.before.cases,'complete published values must be unchanged');assert.deepEqual(results.after.nativeCases,results.before.nativeCases,'all occupied native GPU fields must be unchanged');assert.equal(results.after.packetBytes,results.before.packetBytes);assert.equal(results.after.gpuBytes,results.before.gpuBytes);for(const n of Object.keys(results.before.work))assert.equal(results.after.work[n].valueChecksum,results.before.work[n].valueChecksum);
}
const summary={ok:true,historicalComparison:!currentOnly,checks:Object.fromEntries(Object.entries(results).map(([s,r])=>[s,r.checks.length])),equalPublishedCases:Object.keys(results.after.cases).length,equalNativeCases:Object.keys(results.after.nativeCases).length,work:Object.fromEntries(Object.entries(results).map(([s,r])=>[s,r.work])),packetBytes:results.after.packetBytes,gpuBytes:results.after.gpuBytes,sourceSha256:Object.fromEntries(['native/main.cpp','native/monitor_gpu_selection.h','native/monitor_memory_network.h','native/monitor_parse_reuse.h'].map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')])),hardwareSampled:false,scope:'Actual frozen/current GPU values, parser and publisher; original archived values, active-lifetime copy/move/reset/capacity and changing-source operation counts. No measured CPU percentages.'};
if(currentOnly){
 summary.scope='Current active-slot checks only';
 summary.publishedCases=summary.equalPublishedCases;
 summary.nativeCases=summary.equalNativeCases;
 delete summary.equalPublishedCases;
 delete summary.equalNativeCases;
}
const {checkSlotConsumer}=await import('./monitor_gpu_active_slots_consumer_selftest.mjs');
const {withMonitorModelOutput}=await import('./fixtures/hwinfo_fixture_output.mjs');
const hud=await withMonitorModelOutput(undefined,'gpu-active-slots',()=>checkSlotConsumer(results.after,results.before));
summary.hudChecks=hud.checks;
save('CONSUMER-RESULT.json',hud);
for(const side of sides)save('native/'+side+'.json',results[side]);
save('NATIVE-RESULT.json',summary);
console.log(JSON.stringify({checks:summary.checks,hudChecks:hud.checks,historicalComparison:!currentOnly,packetBytes:summary.packetBytes}));
});
