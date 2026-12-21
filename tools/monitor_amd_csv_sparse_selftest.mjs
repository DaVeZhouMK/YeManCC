// Real CSV values plus frozen/current production parser; no hardware or app IO.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {checkAmdCsv} from './monitor_amd_csv_consumer_selftest.mjs';
import {publicationParts,runPublicationParser} from './fixtures/monitor_native_publication.mjs';
import {withFreshFixtureOutput,monitorReportJson,resolveHwinfoBaseline,readPinnedMonitorJson} from './fixtures/hwinfo_fixture_output.mjs';
const current=process.argv[2]==='--current-only';
assert.equal(process.argv.length,current?3:2);
const root=process.cwd().replaceAll('\\','/');
const task=path.resolve(process.env.YMCC_AMD_CSV_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/d3d-sparse-groups-20261016');
const csv=readPinnedMonitorJson(path.join(task,'CSV-SAMPLES.json'),56291,'69086423a1a05995468030eea11d38d3c3407e70d495a43c049c05fb5dc358fd');
const analysis=readPinnedMonitorJson(path.join(task,'CSV-ANALYSIS.json'),7401,'d0cd629bfdf117fa5fda796985903ede2829aeb7c27c5f382f62130cc29641a3');
resolveHwinfoBaseline(analysis.source,analysis.sha256);
const old={};
if(!current){
 const pins=readPinnedMonitorJson(path.join(task,'BASELINE-PINS.json'),942,'c1b5c21f859ae86782792f2632a97e302e60e73104ced2253bb29a483228e3d4');
 for(const file of ['main.cpp','monitor_memory_network.h','monitor_gpu_selection.h']){
  const key='native/'+file;
  const bytes=fs.readFileSync(resolveHwinfoBaseline(path.join(task,'before',key),pins[key]));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),pins[key]);
  old[file]=bytes.toString('utf8');
 }
}
const mapping=[['GPU D3D 专用显存 [MB]','GPU D3D Memory Dedicated','MB'],['GPU D3D 共享显存 [MB]','GPU D3D Memory Dynamic','MB'],['显存使用 [MB]','GPU Memory Usage','MB'],['GPU 频率 [MHz]','GPU Clock','MHz']],group='iGPU [#0]: AMD Radeon 8060S';
const samples=csv.samples.map((r,index)=>({sample:index+1,time:r[1],rows:mapping.map(([label,name,unit])=>{const i=csv.header.indexOf(label);assert(i>=0&&!label.includes('\ufffd'));assert.equal(csv.metadata.at(-1)[i],group);const v=r[i];assert(v!==''&&Number.isFinite(Number(v)));return{name,unit,value:Number(v)};})}));
assert.equal(samples.length,11);
const harness=String.raw`
#include <new>
#include <cstdlib>
static bool counting=false;static unsigned allocations=0;
void* operator new(std::size_t n){if(counting)++allocations;if(auto p=std::malloc(n?n:1))return p;throw std::bad_alloc();}void operator delete(void*p)noexcept{std::free(p);}void operator delete(void*p,std::size_t)noexcept{std::free(p);}
static unsigned failures=0;static json checks=json::array(),examples=json::object();
static void check(const char*name,bool ok){checks.push_back({{"name",name},{"ok",ok}});if(!ok){++failures;std::cout<<"FAIL "<<name<<"\n";}}
struct Row{std::string name,unit;double value;uint32_t group=1;};
template<class T>void put(std::vector<BYTE>&b,size_t i,T v){memcpy(b.data()+i,&v,sizeof(v));}
static std::vector<BYTE> buffer(const std::vector<Row>&rows,uint32_t count=32,const std::string&gpu="iGPU [#0]: AMD Radeon 8060S",uint32_t gpuGroup=1){const uint32_t ss=268,so=48,ro=so+count*ss,rs=316;std::vector<BYTE>b(ro+rows.size()*rs);put(b,0,uint32_t{0x53695748});put(b,4,uint32_t{2});put(b,8,uint32_t{1});put(b,12,1700000000ULL);put(b,20,so);put(b,24,ss);put(b,28,count);put(b,32,ro);put(b,36,rs);put(b,40,uint32_t(rows.size()));put(b,44,uint32_t{1000});if(gpuGroup<count)memcpy(b.data()+so+gpuGroup*ss+8,gpu.c_str(),gpu.size()+1);for(size_t i=0;i<rows.size();++i){const auto&r=rows[i];size_t p=ro+i*rs;put(b,p+4,r.group);memcpy(b.data()+p+12,r.name.c_str(),r.name.size()+1);memcpy(b.data()+p+268,r.unit.c_str(),r.unit.size()+1);put(b,p+284,r.value);put(b,p+300,99999.0);}return b;}
static json publish(const NativeMonitorHw&hw){return json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,1700000000000LL,true,json::array(),0,{},0,0,{},{},{},{}));}
static NativeMonitorHw parse(const std::vector<Row>&rows,uint32_t count=32,const std::string&gpu="iGPU [#0]: AMD Radeon 8060S",uint32_t gpuGroup=1,bool detail=false){auto b=buffer(rows,count,gpu,gpuGroup);NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable,detail)&&!unstable);return hw;}
static bool used(const json&p,double n){return p["gpuMemoryUsedMb"].is_number()&&p["gpuMemoryUsedMb"].get<double>()==n;}
int main(int argc,char**argv){assert(argc==3);const bool modern=MODERN;json input;std::ifstream(argv[2])>>input;
 for(const auto&s:input["samples"]){std::vector<Row>rows;double dedicated=-1,shared=-1;for(const auto&r:s["rows"]){rows.push_back({r["name"].get<std::string>(),r["unit"].get<std::string>(),r["value"].get<double>(),1});if(rows.back().name=="GPU D3D Memory Dedicated")dedicated=rows.back().value;if(rows.back().name=="GPU D3D Memory Dynamic")shared=rows.back().value;}
 auto p=publish(parse(rows));examples["csv-"+std::to_string(s["sample"].get<int>())]=p;check("CSV dedicated wins over shared and generic usage",used(p,dedicated)&&p["gpuMemorySource"]=="hwinfo-d3d-dedicated");
 rows.erase(rows.begin());p=publish(parse(rows));examples["missing-dedicated-"+std::to_string(s["sample"].get<int>())]=p;check("shared is a fallback only after dedicated becomes unavailable",modern?(used(p,shared)&&p["gpuMemorySource"]=="hwinfo-d3d-shared"):p["gpuMemoryUsedMb"].is_null());}
 auto sample=[](double d,double s=253.0){return std::vector<Row>{{"GPU Memory Usage","MB",3282,1},{"GPU Clock","MHz",958,1},{"GPU D3D Memory Dedicated","MB",d,1},{"GPU D3D Memory Dynamic","MB",s,1}};};
 auto p=publish(parse(sample(0)));examples["dedicated-zero"]=p;check("dedicated zero cannot fall back to positive shared usage",used(p,0)&&p["gpuMemorySource"]=="hwinfo-d3d-dedicated");
 for(double bad:{-1.,std::numeric_limits<double>::quiet_NaN(),std::numeric_limits<double>::infinity()}){p=publish(parse(sample(bad)));check("invalid dedicated can use valid same-group shared",modern?used(p,253):p["gpuMemoryUsedMb"].is_null());}
 p=publish(parse(sample(-1,0)));check("a real shared zero remains valid",modern?used(p,0):p["gpuMemoryUsedMb"].is_null());p=publish(parse(sample(-1,-1)));check("missing both cannot revive incomplete generic usage",p["gpuMemoryUsedMb"].is_null());
 auto rows=sample(99);rows[2].unit="%";p=publish(parse(rows));check("wrong dedicated unit is not an amount",modern?used(p,253):p["gpuMemoryUsedMb"].is_null());
 rows=sample(906);rows[0].value=1024;rows.push_back({"GPU Memory Available","MB",3072,1});p=publish(parse(rows));examples["full-driver-tuple"]=p;check("AMD dedicated priority also applies with a generic capacity tuple",modern?(used(p,906)&&p["gpuMemoryTotalMb"].is_null()):used(p,1024));
 rows[2].value=-1;rows[3].value=-1;p=publish(parse(rows));check("no D3D data preserves a coherent existing tuple",used(p,1024)&&p["gpuMemoryTotalMb"]==4096);
 for(auto vendor:{"dGPU [#0]: NVIDIA GeForce RTX 5080","iGPU [#0]: Intel Arc","iGPU [#0]","iGPU [#0]: AMD NVIDIA alias"}){p=publish(parse(sample(906),32,vendor));check("other vendors keep original memory policy",used(p,3282)&&p["gpuMemorySource"]=="hwinfo");}
 for(uint32_t slot:{255u,256u,300u,4095u}){rows=sample(906);for(auto&r:rows)r.group=slot;p=publish(parse(rows,4096,"iGPU [#0]: AMD Radeon 8060S",slot));examples["slot-"+std::to_string(slot)]=p;check("legal sensor index is not a dense storage ordinal",modern||slot<256?used(p,906):p["gpuMemoryUsedMb"].is_null());}
 std::vector<Row> many;for(uint32_t g=0;g<257;++g)many.push_back({"GPU D3D Memory Dedicated","MB",double(g),g});rows=sample(906);for(auto&r:rows)r.group=300;many.insert(many.end(),rows.begin(),rows.end());many.push_back({"GPU D3D Memory Dedicated","MB",957,300});auto hw=parse(many,512,"iGPU [#0]: AMD Radeon 8060S",300);p=publish(hw);examples["overflow"]=p;check("overflow recovers the actual candidate's last valid value",modern?used(p,957):p["gpuMemoryUsedMb"].is_null());check("D3D-only groups do not become GPU candidates",hw.gpuReadings.size()==1);check("diagnostic gate cannot change overflow values",publish(parse(many,512,"iGPU [#0]: AMD Radeon 8060S",300,true))==p);

 auto sharedOnly=many;sharedOnly.erase(std::remove_if(sharedOnly.begin(),sharedOnly.end(),[](const Row&r){return r.group==300&&r.name=="GPU D3D Memory Dedicated";}),sharedOnly.end());p=publish(parse(sharedOnly,512,"iGPU [#0]: AMD Radeon 8060S",300));examples["overflow-shared"]=p;check("overflow preserves the shared fallback of the current GPU",modern?(used(p,253)&&p["gpuMemorySource"]=="hwinfo-d3d-shared"):p["gpuMemoryUsedMb"].is_null());
 auto foreign=sample(906);foreign[2].group=2;foreign[3].group=2;p=publish(parse(foreign));check("same-name counters on a foreign sensor group cannot supply selected GPU memory",p["gpuMemoryUsedMb"].is_null());
 rows=sample(906);rows[0].name="GPU Memory Allocated";rows[0].value=1024;rows.push_back({"GPU Memory Available","MB",3072,1});auto data=buffer(rows,32,"dGPU [#0]: NVIDIA GeForce RTX 5080");NativeMonitorHw warm;bool unstable=false;assert(monitorParseHWiNFOView(data.data(),data.size(),warm,unstable,false));
 allocations=0;d3dValueInitializations=0;d3dEntryInitializations=0;counting=true;for(unsigned i=0;i<200;++i){NativeMonitorHw h;assert(monitorParseHWiNFOView(data.data(),data.size(),h,unstable,false));}counting=false;const auto init=d3dValueInitializations,entries=d3dEntryInitializations;check("complete NVIDIA path has no added heap allocation",allocations==0);check("D3D values initialize only for encountered groups",init==(modern?0u:200u*256u)&&entries==(modern?200u:0u));
#if MODERN
 {ymcc::monitormemory::D3DRows r;r.add(4096,true,1);r.add(UINT32_MAX,true,2);check("invalid source indices cannot enter storage",r.get(4096).dedicated<0&&r.get(UINT32_MAX).dedicated<0&&!r.overflow());}
#endif
 json r={{"ok",failures==0},{"checks",checks},{"examples",examples},{"work",{{"parserReads",200},{"heapAllocations",allocations},{"defaultD3DValues",init},{"touchedD3DEntries",entries}}},{"hardwareReads",false},{"newTimers",false}};std::ofstream(argv[1])<<r.dump(2);std::cout<<"CSV/sparse: "<<checks.size()<<" checks, "<<failures<<" failed; initialized="<<init<<", touched="<<entries<<"\n";return failures?2:0;}
`;

// Compile only the retained or current production regions. The original
// before and after checks share one harness and differ only in their inputs.
async function run(out){
const reports={};
let currentReport;
for(const side of current?['after']:['before','after']){
 const modern=side==='after';
 const load=file=>modern?fs.readFileSync('native/'+file,'utf8'):old[file];
 const memory=load('monitor_memory_network.h'), gpu=load('monitor_gpu_selection.h');
 const replace=(text,key,value)=>{
  assert.equal(text.split(key).length,2,key);
  return text.replace(key,()=>value);
 };
 runPublicationParser({
  variable:null,name:'amd-csv-'+side,receipt:'amd-csv-'+side+'.json',
  buildSource({generated,main}){
   const {structure,parser,publisher}=publicationParts(modern?main:old['main.cpp']);
   const header=generated.slice(0,generated.indexOf('struct NativeMonitorHw {'));
   let mem=replace(memory,'double dedicated=-1,dynamic=-1;','double dedicated=(++d3dValueInitializations,-1.0),dynamic=-1;');
   if(modern)mem=replace(mem,'entries_[count_++]={group,-1,-1};','++d3dEntryInitializations;entries_[count_++]={group,-1,-1};');
   const embed=h=>h.replace('#pragma once','');
   let prefix=replace(header,'#include "'+root+'/native/monitor_memory_network.h"',embed(mem));
   prefix=replace(prefix,'#include "'+root+'/native/monitor_gpu_selection.h"',replace(embed(gpu),'#include "monitor_memory_network.h"',''));
   const data=JSON.stringify({samples:samples.map(({sample,rows})=>({sample,rows}))});
   assert(!data.includes(')CSV"'));
   const body=replace(harness,'assert(argc==3);const bool modern=MODERN;json input;std::ifstream(argv[2])>>input;',
    'assert(argc==2);const bool modern=MODERN;json input=json::parse(R"CSV('+data+')CSV");');
   return ['#include <cstddef>','static std::size_t d3dValueInitializations=0,d3dEntryInitializations=0;',
    prefix,structure,parser,publisher,'#define MODERN '+Number(modern),body].join('\n');
  },
  verify(r){
   assert.equal(r.ok,true);
   assert.equal(r.checks.length,modern?47:46);
   assert(r.checks.every(c=>c.ok===true));
   assert.equal(r.work.parserReads,200);
   assert.equal(r.hardwareReads,false);
   assert.equal(r.newTimers,false);
   if(modern){
    currentReport=r;
    assert.equal(memory,load('monitor_memory_network.h'));
    assert.equal(gpu,load('monitor_gpu_selection.h'));
   }
   reports[side]={...r,sourceSha256:Object.fromEntries([['memory',memory],['gpu',gpu]].map(([key,data])=>[key,crypto.createHash('sha256').update(data).digest('hex')]))};
   return {ok:true,side,csvSha256:analysis.sha256,csvSamples:samples.length,checks:r.checks.length,work:r.work};
  }
 });
}
const consumer=current?await checkAmdCsv(currentReport,{current:true,origin:'current-native'}):undefined;
if(out){
 const report={ok:true,current,csvSha256:analysis.sha256,csvSamples:samples.length,reports,consumer};
 fs.writeFileSync(path.join(out,'AMD-CSV-RESULT.json'),monitorReportJson(report),{flag:'wx'});
}
}
const requested=process.env.YMCC_AMD_CSV_OUT;
if(requested)await withFreshFixtureOutput(requested,run,{boundedOutput:true});
else await run(null);
