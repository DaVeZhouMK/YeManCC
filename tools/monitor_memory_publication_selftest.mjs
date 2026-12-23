// Actual HWiNFO parser + sole native publisher + exact Windows FileSystem PDH reader.
import fs from 'node:fs';import path from 'node:path';
import {displayOwnerDirectory,fixtureScratchParent} from './boot_modes_fixture/harness.mjs';
const emitSource=process.argv.length===3&&process.argv[2]==='--emit-source';
const requested=process.env.YMCC_MONITOR_MEMORY_OUT;
const replay=process.argv.length===3&&process.argv[2]==='--replay';
if(!emitSource&&!requested&&!replay)throw Error('Use --replay, --emit-source or provide YMCC_MONITOR_MEMORY_OUT');
const root=process.cwd();
const source=fs.readFileSync('native/main.cpp','utf8');const cut=(a,b)=>{let i=source.indexOf(a),j=source.indexOf(b,i);if(i<0||j<i)throw Error(a);return source.slice(i,j)};const r=root.replaceAll('\\','/');const structure=cut('struct NativeMonitorHw {','\n};')+'\n};',parser=cut('static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO('),publisher=cut('static std::string nativeMonitorTopPayloadText(','\n}')+'\n}';
const header=`#include <windows.h>\n#include <cassert>\n#include <fstream>\n#include <iostream>\n#include <cstring>\n#include <limits>\n#include <vector>\n#include "${r}/native/monitor_frame_time.h"\n#include "${r}/native/monitor_game_rates.h"\n#include "${r}/native/monitor_memory_network.h"\n#include "${r}/native/monitor_gpu_selection.h"\n#include "${r}/native/monitor_filesystem_rates.h"\n#include "${r}/native/monitor_voltage.h"\n#include "${r}/native/monitor_text_fold.h"\n#include "${r}/native/monitor_freshness.h"\n#include "${r}/native/monitor_low_slots.h"\n#include "${r}/native/monitor_parse_reuse.h"\n#include "${r}/native/monitor_presented_target.h"\n#include "${r}/native/monitor_battery_energy.h"\n#include "${r}/native/monitor_rtss_global.h"\n#include "${r}/native/monitor_fan_receipt.h"\nusing json=nlohmann::json;static void monitorTestBarrierPause(int){}\n`;
const tests=String.raw`
struct Row{const char* name;const char* unit;double value;uint32_t group=0,type=0;};
template<class T>void put(std::vector<BYTE>&b,size_t i,T v){memcpy(b.data()+i,&v,sizeof(v));}
std::vector<BYTE> buffer(const std::vector<Row>&rows,uint32_t rs=316){const uint32_t sc=32,ss=268,so=48,ro=so+sc*ss;std::vector<BYTE>b(ro+rows.size()*rs);put(b,0,uint32_t{0x53695748});put(b,4,uint32_t{2});put(b,8,uint32_t{1});put(b,12,1700000000ULL);put(b,20,so);put(b,24,ss);put(b,28,sc);put(b,32,ro);put(b,36,rs);put(b,40,uint32_t(rows.size()));put(b,44,uint32_t{1000});const char*names[]={"System","iGPU [#1]","dGPU [#0]","Network A","Network B"};for(uint32_t i=0;i<5;i++)memcpy(b.data()+so+i*ss+8,names[i],strlen(names[i]));for(size_t i=0;i<rows.size();++i){const auto&r=rows[i];size_t base=ro+i*rs;put(b,base,r.type);put(b,base+4,r.group);memcpy(b.data()+base+12,r.name,strlen(r.name));memcpy(b.data()+base+268,r.unit,strlen(r.unit));put(b,base+284,r.value);put(b,base+300,99999.0);put(b,base+308,88888.0);}return b;}
json parse(const std::vector<Row>&rows,bool healthy=true,const ymcc::monitorfs::Rates&fs={}){auto b=buffer(rows);NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable));assert(!unstable);return json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,1700000000000LL,healthy,json::array(),0,{},0,0,{},{},{},fs));}
int main(int argc,char**argv){assert(argc>=2);json cases=json::array();auto save=[&](const char*name,const json&v){cases.push_back({{"name",name},{"top",v}});};
 // Hybrid labels use the same nominal clock, unit and exclusion rules as Core N.
 for(const char* prefix:{"Core ","Zen5 Core ","zEn5C cOrE "}){
  const auto name=std::string(prefix)+"2 Clock (perf #1)";
  const auto effective=std::string(prefix)+"2 T0 Effective Clock";
  const auto fallback=std::string(prefix)+"2 Clock (perf #1/2)";
  const auto excluded=std::string(prefix)+"2 Clock GPU";
  const auto sample=parse({{name.c_str(),"MHz",4100},{effective.c_str(),"MHz",5100},{excluded.c_str(),"MHz",6000},
                           {"Core 0 Clock","MHz",3500},{name.c_str(),"MHz",10001},{name.c_str(),"bad",9000}});
  assert(sample["cpuClockValid"]==true&&sample["freqMhz"]==4100);
  const auto other=parse({{fallback.c_str(),"MHz",3900}});
  assert(other["cpuClockValid"]==true&&other["freqMhz"]==3900);
 }
 auto p=parse({{"Physical Memory Used","MB",8192},{"Physical Memory Available","MB",24576},{"Physical Memory Load","%",25}});assert(p["physicalMemoryUsedMb"]==8192&&p["physicalMemoryAvailableMb"]==24576&&p["physicalMemoryTotalMb"]==32768&&p["physicalMemoryLoadPct"]==25);save("ram-triplet",p);
 p=parse({{"Physical Memory Used","GB",8},{"Physical Memory Available","GB",24}});assert(p["physicalMemoryTotalMb"]==32768&&p["physicalMemoryLoadPct"]==25);save("ram-derived-load-with-unit-conversion",p);
 p=parse({{"Physical Memory Used","MB",8192},{"Physical Memory Available","MB",24576},{"Physical Memory Load","%",24.9}});assert(p["physicalMemoryLoadPct"]==24.9);save("prefer-actual-load-over-derived-rounding",p);
 p=parse({{"Virtual Memory Committed","MB",65536},{"Virtual Memory Available","MB",32768},{"Virtual Memory Load","%",66}});assert(p["physicalMemoryUsedMb"].is_null()&&p["physicalMemoryLoadPct"].is_null());save("virtual-never-physical",p);
 p=parse({{"Physical Memory Used","MB",33000},{"Physical Memory Total","MB",32768},{"Physical Memory Load","%",100}});assert(p["physicalMemoryUsedMb"].is_null()&&p["physicalMemoryLoadPct"].is_null());save("invalid-pair-not-clamped",p);
 p=parse({{"Physical Memory Used","MB",std::numeric_limits<double>::quiet_NaN()},{"Physical Memory Available","rpm",5000},{"Physical Memory Load","%",101}});assert(p["physicalMemoryUsedMb"].is_null()&&p["physicalMemoryAvailableMb"].is_null()&&p["physicalMemoryLoadPct"].is_null());save("invalid-no-maximum-average-fallback",p);
 p=parse({{"Physical Memory Used","MB",8192},{"Physical Memory Available","MB",24576},{"Physical Memory Load","%",99}});assert(p["physicalMemoryLoadPct"]==25);save("conflicting-physical-load-derived-from-coherent-capacity",p);
 p=parse({{"Physical Memory Used","MB",8192},{"Physical Memory Available","MB",24576},{"Physical Memory Total","MB",16384},{"Physical Memory Load","%",50}});assert(p["physicalMemoryUsedMb"].is_null()&&p["physicalMemoryAvailableMb"].is_null()&&p["physicalMemoryLoadPct"].is_null());save("conflicting-capacity-tuple-stays-unknown",p);
 p=parse({{"GPU Memory Allocated","MB",8192,2},{"GPU Memory Available","MB",24576,2},{"GPU Memory Usage","%",99,2}});assert(p["gpuMemoryUsedMb"]==8192&&p["gpuMemoryLoadPct"]==25);save("conflicting-selected-GPU-load-derived-from-coherent-capacity",p);
 p=parse({{"GPU Memory Usage","MB",100,1},{"GPU Memory Usage","%",35,2},{"GPU Memory Allocated","MB",5734,2},{"GPU Memory Available","MB",10650,2},{"GPU D3D Memory Dedicated","MB",5300,2},{"GPU D3D Memory Dynamic","MB",150,2},{"GPU Memory Controller Load","%",2,2}});assert(p["gpuMemoryUsedMb"]==5734&&p["gpuMemoryAvailableMb"]==10650&&p["gpuMemoryTotalMb"]==16384&&p["gpuMemoryLoadPct"]==35);save("gpu-MB-vs-percent-no-iGPU-dGPU-fusion",p);
 p=parse({{"GPU Memory Usage","MB",1024,1},{"GPU Memory Available","MB",1024,1},{"GPU Memory Usage","MB",4096,2},{"GPU Memory Available","MB",12288,2}});assert(p["gpuMemoryUsedMb"]==4096&&p["gpuMemoryLoadPct"]==25);save("dGPU-0-preferred-coherent-group",p);
 p=parse({{"GPU D3D Memory Dedicated","MB",4096,2},{"GPU D3D Memory Dynamic","MB",12288,2}});assert(p["gpuMemoryUsedMb"].is_null()&&p["gpuMemoryTotalMb"].is_null());save("D3D-allocation-not-invented-physical-VRAM",p);
 p=parse({{"Current DL rate","KB/s",4200,3},{"Current UP rate","KB/s",300,3}});assert(p["networkDownMBps"]==4.2&&p["networkUpMBps"]==.3);save("network-current-KB-to-MB",p);
 p=parse({{"Current DL rate","MB/s",10,3},{"Current UP rate","MB/s",1,3},{"Current DL rate","MB/s",2,4},{"Current UP rate","MB/s",20,4}});assert(p["networkDownMBps"]==2&&p["networkUpMBps"]==20);save("single-coherent-active-adapter-not-summed",p);
 p=parse({{"Current DL rate","Mb/s",100,3},{"Current UP rate","mb/s ",8,3}});assert(p["networkDownMBps"]==12.5&&p["networkUpMBps"]==1);save("bit-rates-converted-not-treated-as-bytes",p);
 p=parse({{"Current DL rate","bad",100,3},{"Current UP rate","MB/s",-1,3}});assert(p["networkDownMBps"].is_null()&&p["networkUpMBps"].is_null());save("invalid-unit-rate-unavailable",p);
 p=parse({{"Virtual Memory Committed"," GB ",8}});assert(p["virtualMemoryCommittedFound"]==true&&p["virtualMemoryCommittedMb"]==8192&&p["physicalMemoryUsedMb"].is_null());save("virtual-committed-GB-conversion",p);
 p=parse({{"Physical Memory Used","MB",0},{"Physical Memory Available","MB",8192},{"Current DL rate","KB/s",0,3},{"Current UP rate","KB/s",0,3}});assert(p["physicalMemoryUsedMb"]==0&&p["physicalMemoryLoadPct"]==0&&p["networkDownMBps"]==0);save("actual-zero-is-valid",p);
 p=parse({{"Physical Memory Used","MB",8192},{"Physical Memory Available","MB",24576},{"Current DL rate","KB/s",4200,3}},false,{5,2,1700000000000LL});assert(p["physicalMemoryUsedMb"].is_null()&&p["networkDownMBps"].is_null()&&p["fileReadMBps"]==5);save("HW-down-keeps-independent-filesystem",p);
 PDH_RAW_COUNTER a{},b{};a.CStatus=b.CStatus=PDH_CSTATUS_VALID_DATA;a.FirstValue=100000000;a.SecondValue=10000000;b.FirstValue=108000000;b.SecondValue=30000000;assert(ymcc::monitorfs::bulkRate(a,b,PERF_COUNTER_BULK_COUNT,10000000)==4);b.FirstValue=a.FirstValue;assert(ymcc::monitorfs::bulkRate(a,b,PERF_COUNTER_BULK_COUNT,10000000)==0);b.FirstValue=a.FirstValue-1;assert(ymcc::monitorfs::bulkRate(a,b,PERF_COUNTER_BULK_COUNT,10000000)<0);b.FirstValue=108000000;b.SecondValue=100000000;assert(ymcc::monitorfs::bulkRate(a,b,PERF_COUNTER_BULK_COUNT,10000000)<0);b.SecondValue=a.SecondValue;assert(ymcc::monitorfs::bulkRate(a,b,PERF_COUNTER_BULK_COUNT,10000000)<0);b.SecondValue=30000000;b.CStatus=PDH_CSTATUS_INVALID_DATA;assert(ymcc::monitorfs::bulkRate(a,b,PERF_COUNTER_BULK_COUNT,10000000)<0);
 save("filesystem-cumulative-deltas-to-MBps",parse({{"Physical Memory Used","MB",8192}},false,{4,0,1700000000000LL}));
 if(argc>2){std::ifstream in(argv[2]);json live;in>>live;std::vector<Row>rows;std::vector<std::string>names,units;for(const auto&r:live["rows"]){names.push_back(r["name"].get<std::string>());units.push_back(r["unit"].get<std::string>());}size_t i=0;for(const auto&r:live["rows"]){rows.push_back({names[i].c_str(),units[i].c_str(),r["value"].is_number()?r["value"].get<double>():-1,r["sensorIndex"].get<uint32_t>()});++i;}save("readonly-local-rows-reencoded-through-production-parser",parse(rows));}
 std::ofstream(argv[1])<<cases.dump(2);std::cout<<"Memory/network/parser/publisher + filesystem delta PASS: "<<cases.size()<<" scenarios\n";
}
`;
const generated=header+structure+'\n'+parser+'\n'+publisher+'\n'+tests;
if(emitSource)process.stdout.write(generated);
else if(replay){
 const {publishFixture}=await import('./fixtures/monitor_native_publication.mjs');
 await publishFixture({variable:'YMCC_MONITOR_MEMORY_OUT',name:'memory',stem:'memory-publication',
   executable:'memory-publication',receipt:'NATIVE-MEMORY-PAYLOADS.json',
   consumer:'monitor_memory_data_selftest.mjs',cpp:generated});
}
else{
 const out=displayOwnerDirectory(requested);
 if(process.env.YMCC_SIM_MANAGED_RUN){
  const run=fixtureScratchParent();
  if(path.relative(run,out)&&!out.toLowerCase().startsWith(run.toLowerCase()+path.sep))throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE');
 }
 const cpp=path.join(out,'memory-publication.cpp'),script=path.join(out,'build-memory-test.cmd');
 if([cpp,script].some(f=>fs.lstatSync(f,{throwIfNoEntry:false})))throw Error('Monitor generation requires fresh files');
 fs.writeFileSync(cpp,generated,{flag:'wx'});
 fs.writeFileSync(script,`@echo off\r\ncall "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 "${out}/memory-publication.cpp" /Fo"${out}/memory-publication.obj" /Fe"${out}/memory-publication.exe"\r\nif errorlevel 1 exit /b 1\r\n"${out}/memory-publication.exe" "${out}/NATIVE-MEMORY-PAYLOADS.json" "${out}/LIVE-HWINFO-LABELS.json"\r\nexit /b %errorlevel%\r\n`,{flag:'wx'});
}
