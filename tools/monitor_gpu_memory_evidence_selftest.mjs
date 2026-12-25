// Offline native parser and actual high-frequency recorder; no hardware reads.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {fileURLToPath} from 'node:url';
import {bootFixtureChildEnvironment} from './boot_modes_fixture/harness.mjs';
import {createHash} from 'node:crypto';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {compileMonitorObject} from './ymcc_sim/global/monitor-input/compile-output.mjs';

export function runGpuMemoryEvidence(requested){const child=trackChild();
return withHwinfoFixtureOutput(requested,'gpu-memory-evidence',(task,env)=>{
assert.equal(fs.readdirSync(task).length,0,'GPU evidence directory must be empty');
env=bootFixtureChildEnvironment(task,env);
const root=process.cwd(),out=path.join(task,'evidence');
fs.mkdirSync(out);
const digest=data=>createHash('sha256').update(data).digest('hex');
const inputs=['native/main.cpp','native/monitor_detail_log.h','native/monitor_gpu_memory_evidence.h','native/monitor_presented_target.h','native/monitor_game_rates.h','native/monitor_gpu_selection.h',
 'tools/monitor_memory_publication_selftest.mjs','tools/monitor_gpu_memory_evidence_selftest.mjs',
 'tools/fixtures/hwinfo_fixture_output.mjs','tools/fixtures/monitor_native_publication.mjs','tools/fixtures/monitor_workspace_msvc.mjs',
 'tools/ymcc_sim/global/monitor-input/compile-output.mjs','tools/boot_modes_fixture/harness.mjs'];
const snapshot=()=>Object.fromEntries(inputs.map(file=>[file,digest(fs.readFileSync(file))]));
const pins=snapshot();
const generation=child.run(process.execPath,['tools/monitor_memory_publication_selftest.mjs','--emit-source'],
 {cwd:root,env,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:3e6});
assert.ifError(generation.error);
assert.equal(generation.status,0,generation.stderr);
const main=fs.readFileSync('native/main.cpp','utf8'),generated=generation.stdout;
assert.equal(digest(main),pins['native/main.cpp']);
const marker='int main(int argc,char**argv)';
assert.equal(generated.split(marker).length,2,'Expected exactly one parser test entry');
const prefix=generated.slice(0,generated.indexOf(marker));
const start=main.indexOf('static void monitorRecordDetailedSnapshot(',main.indexOf('struct MonitorDetailSnapshotCapture {')),end=main.indexOf('\n// Fan lifecycle evidence',start);assert(start>=0&&end>start);const hook=main.slice(start,end);
const stateStart=main.indexOf('struct MonitorSnapshotState {'),stateEnd=main.indexOf('\n};',stateStart);assert(stateStart>=0&&stateEnd>stateStart);
const state=main.slice(stateStart,stateEnd+3);
const captureStart=main.indexOf('struct MonitorDetailSnapshotCapture {');assert(captureStart>0&&captureStart<start);
const capture=main.slice(captureStart,start).replace('monitorSnapshotRecordForDetail(', 'actualMonitorSnapshotRecordForDetail(');
const harness=String.raw`
#include <atomic>
#include <functional>
#include "${root}/native/monitor_detail_log.h"
#include "${root}/native/monitor_snapshot_contract.h"
#include <mutex>
#include "${root}/native/monitor_gpu_memory_evidence.h"
#include "${root}/native/sleep_power_state.h"
#include "${root}/native/sleep_fact_log_record.h"
static ymcc::sleeppower::SharedPowerV1 currentPower=[]{
 ymcc::sleeppower::SharedPowerV1 p;p.generation=1;p.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;return p;
}();
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p){
 return ymcc::sleeppower::samePowerRevocation(p,currentPower);
}
static bool failEvidenceAllocation=false;static bool countEvidenceAllocations=false;static std::size_t evidenceAllocations=0;
void* operator new(std::size_t n){if(failEvidenceAllocation){failEvidenceAllocation=false;throw std::bad_alloc();}if(countEvidenceAllocations)++evidenceAllocations;if(auto* p=std::malloc(n?n:1))return p;throw std::bad_alloc();}
void operator delete(void* p)noexcept{std::free(p);}void operator delete(void* p,std::size_t)noexcept{std::free(p);}
static bool detailOn=false;static uint64_t detailTick=1000;static unsigned cacheReads=0;
static json detailCache;static std::vector<std::string> saved;static std::vector<std::function<void()>>jobs;
static bool domainLogEnabled(const char*){return detailOn;}
static std::string nativeLifecycleTimestamp(){return "2026-10-16T10:00:00.000";}
struct EvidenceState {
 ymcc::monitordetail::Queue queue;
 EvidenceState():queue({[]{return detailOn;},[](auto f){jobs.push_back(std::move(f));return true;},[](auto line){saved.emplace_back(line);return true;},[]{return true;},[]{}}){}
 json stats(bool includeLimits=true)const{return queue.stats(includeLimits);}
};
static EvidenceState& monitorDetailState(){static EvidenceState s;return s;}
#define GetTickCount64() detailTick
#define GetCurrentProcessId() 7
` .replaceAll('${root}',root.replaceAll('\\','/'));
const directCapture=String.raw`
// Install fixture state, then execute the exact production direct-cache reader.
// Only the cache producer and clock are inert; the recorder/limits/queue remain
// the production functions below.
__STATE__
static MonitorSnapshotState g_monitorSnapshot;
static std::mutex g_nativeMonitorMx,g_monitorSnapshotMx;
static bool g_nativeMonitorTop=true,g_nativeMonitorFps=false;
static std::atomic<unsigned long long> g_monitorRelayEpoch{0},g_monitorSnapshotServes{0};
static unsigned long long nativeMonitorSessionId(){return 1;}
__CAPTURE__
static MonitorDetailSnapshotCapture monitorSnapshotRecordForDetail(long long now,unsigned pid,json counters){
 ++cacheReads;
 g_monitorSnapshot.collectionPower=currentPower;
 g_monitorSnapshot.valid=detailCache.value("available",false);
 g_monitorSnapshot.generation=detailCache.value("generation",0ULL);g_monitorSnapshot.seq=detailCache.value("seq",0ULL);
 g_monitorSnapshot.collectedAt=detailCache.value("collectedAt",0LL);g_monitorSnapshot.heartbeatAt=detailCache.value("heartbeatAt",0LL);
 g_monitorSnapshot.hwinfoOkAt=detailCache.value("hwinfoOkAt",0LL);g_monitorSnapshot.hwDown=detailCache.value("hwDown",false);
 g_monitorSnapshot.topText=detailCache.value("top",std::string{});
 g_monitorSnapshot.fpsText=detailCache.contains("fps")&&detailCache["fps"].is_string()?detailCache["fps"].get<std::string>():std::string{};
 return actualMonitorSnapshotRecordForDetail(now,pid,std::move(counters));
}
`.replace('__STATE__',state).replace('__CAPTURE__',capture);
const tests=String.raw`
int main(int argc,char**argv){assert(argc==2);json checks=json::array(),examples=json::object();unsigned failures=0;
 auto check=[&](const char*name,bool ok){checks.push_back({{"name",name},{"ok",ok}});if(!ok){++failures;std::cout<<"FAIL "<<name<<"\n";}};
 auto capture=[&](const std::vector<Row>& rows,bool diagnostic=true,uint32_t rowSize=316){auto data=buffer(rows,rowSize);NativeMonitorHw hw;bool unstable=false;check("actual unified parser accepts stable synthetic rows",monitorParseHWiNFOView(data.data(),data.size(),hw,unstable,diagnostic)&&!unstable);return hw;};
 auto rawTop=[&](const NativeMonitorHw& hw){return json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,1700000000000LL,true,json::array(),0,{},0,0,{},{},{},{}));};
 std::vector<Row> amd={{"GPU D3D Memory Dedicated","MB",14.734375,1},{"GPU D3D Memory Dynamic","MB",34.13671875,1},{"GPU Memory Usage","MB",100,1},{"GPU Core Load","%",20,1}};
 auto hw=capture(amd);auto e=ymcc::monitordetail::gpuMemoryEvidence(hw.gpuReadings.best(),true,hw.gpuReadings);examples["local-AMD-original-label-pattern"]=e;
 const std::vector<Row> temperatureRows={{"CPU Package","C",42,0},{"CPU Tdie","X",43,0},
   {"CPU Tctl","C",151,0},{"CPU Tctl Power","C",44,0},{"GPU Temperature","C",45,1}};
 {
  const std::vector<Row> clocks={{"Core 0 Clock","MHz",4000,0,6},{"P-core 0 T0 Effective Clock","GHz",1.5,1,6},
   {"E-core 1 Effective Clock","MHz",0,2,6},{"Core 4 T1 Effective Clock","kHz",2400000,0,0},
   {"Core 0 Effective Clock","mHz",700,0,6},{"Core 0 Effective Clock","MHz",11000,0,6},
   {"GPU Effective Clock","MHz",600,1,6},{"Core 0 Effective Clock (avg)","MHz",300,0,6},{"Core 1 Effective Clock","MHz",200,0,5}};
  const auto on=capture(clocks),off=capture(clocks,false);
  const auto detail=on.effectiveClockEvidence(true,true,true);
  check("effective clocks retain label, sensor, thread, zero and units, not GPU/power/aliases",
    detail["rows"]==json::array({{1,"p",0,0,1500},{2,"e",1,nullptr,0},{0,"core",4,1,2400}})&&detail["invalid"]==2);
  check("effective detail never changes nominal clock or off-gate HUD",on.freqMhz==4000&&rawTop(on)==rawTop(off)&&!off.effectiveClocks);
  check("replaced, stale and unreadable clocks suppressed",!on.effectiveClockEvidence(false,true,true).contains("rows")&&
    !on.effectiveClockEvidence(true,false,true).contains("rows")&&!on.effectiveClockEvidence(true,true,false).contains("rows"));
  const auto many=capture(std::vector<Row>(35,clocks[1])).effectiveClockEvidence(true,true,true);
  check("effective clocks bounded and overflow explicit",many["rows"].size()==32&&many["excess"]==3);
 }
 const auto tempOn=capture(temperatureRows),tempOff=capture(temperatureRows,false);
 const auto tempProof=tempOn.cpuTemperatureCandidates.record(true,true,tempOn.cpuTempValid);
 check("temperature counters explain candidate rejection without changing selection",tempProof["eligible"]==1&&tempProof["wrongUnit"]==1&&tempProof["outOfRange"]==1&&tempProof["excludedLabel"]==1&&tempOn.cpuTempValid&&tempOn.tempC==42&&rawTop(tempOn)==rawTop(tempOff));
 check("temperature counters stay absent when detail is off",tempOff.cpuTemperatureCandidates.record(true,true,tempOff.cpuTempValid)["reason"]=="not-collected");
 auto unreadable=tempOn.cpuTemperatureCandidates;unreadable.observe(std::string_view("cpu package"),std::string_view("c"),0,false);
 check("unreadable value is not a numeric zero",unreadable.record(true,true,false)["unreadable"]==1);
 auto temperatureTop=[&](const std::vector<Row>& rows,uint32_t rowSize=460){auto sample=capture(rows,true,rowSize);sample.useGpu(sample.gpuReadings.best());return rawTop(sample);};
 for(const auto rowSize:{316U,460U}){
   for(const auto unit:{"\xa2\x58" "C","\xa2\x4a","\xa1\xe3" "C","\xa1\xe6","\xc2\xb0" "C","\xe2\x84\x83"}){
     const auto p=temperatureTop({{"CPU (Tctl/Tdie)",unit,62},{"GPU Temperature",unit,52,1}},rowSize);
     check("legacy rows accept Celsius in CP950, CP936 and UTF-8",p["cpuTempValid"]==true&&p["tempC"]==62&&p["gpuTempC"]==52);
   }
   for(const auto unit:{"","\xff\xfe","?","\xa2\x58" "C"}){
     const std::vector<Row> localized={{"CPU (Tctl/Tdie)",unit,62,0,1},{"GPU Temperature",unit,52,1,1}};
     const auto p=temperatureTop(localized,rowSize);const auto sample=capture(localized,true,rowSize);
     check("typed CPU and GPU temperature do not depend on readable unit bytes",p["cpuTempValid"]==true&&p["tempC"]==62&&p["gpuTempC"]==52);
     check("temperature diagnostics and publication use the same admission rule",sample.cpuTemperatureCandidates.record(true,true,sample.cpuTempValid)["eligible"]==1);
   }
 }
 for(const auto unit:{"F","\xa2\x58" "F","\xa2\x4b","\xe2\x84\x89"}){
   const auto p=temperatureTop({{"CPU Package",unit,194,0,1},{"GPU Temperature",unit,122,1,1}});
   check("explicit Fahrenheit normalizes before range validation",p["cpuTempValid"]==true&&p["tempC"]==90&&std::abs(p["gpuTempC"].get<double>()-50.0)<1e-9);
 }
 const auto wrongKind=temperatureTop({{"CPU (Tctl/Tdie)","C",77,0,5},{"GPU Temperature","C",66,1,3},{"GPU Clock","MHz",1200,1}});
 check("temperature-like names and units cannot admit a non-temperature reading kind",wrongKind["cpuTempValid"]==false&&wrongKind["gpuTempC"].is_null()&&wrongKind["gpuClockMhz"]==1200);
 for(const char* gpuLabel:{"GPU \xae\xd6\xa4\xdf\xb7\xc5\xab\xd7","GPU \xba\xcb\xd0\xc4\xce\xc2\xb6\xc8",
                          " GPU \xe6\xa0\xb8\xe5\xbf\x83\xe6\xba\xab\xe5\xba\xa6 ","GPU \xe6\xa0\xb8\xe5\xbf\x83\xe6\xb8\xa9\xe5\xba\xa6"}){
   const auto p=temperatureTop({{" CPU \xab\xca\xb8\xcb\xb7\xc5\xab\xd7 ","\xa2\x4a",56,0,1},
     {gpuLabel,"\xa2\x4a",51,1,1},{"GPU Hot Spot Temperature","C",96,1,1},{"GPU Clock","MHz",1200,1}});
   check("exact localized package and GPU core labels work without admitting hotspots",p["cpuTempValid"]==true&&p["tempC"]==56&&p["gpuTempC"]==51&&p["gpuClockMhz"]==1200);
   examples["localized-temperature-top"]=p;
 }
 check("AMD die average is a real fallback, not a CCD reading",temperatureTop({{"CPU CCD1 (Tdie)","C",98,0,1},{"CPU Die (average)","C",60,0,1}})["tempC"]==60);
 check("package takes priority over die average",temperatureTop({{"CPU Die (average)","C",82,0,1},{"CPU Package","C",55,0,1}})["tempC"]==55);
 check("control takes priority over package and die average",temperatureTop({{"CPU Die (average)","C",82,0,1},{"CPU Package","C",55,0,1},{"CPU (Tctl/Tdie)","C",63,0,1}})["tempC"]==63);
 const auto onlyOtherTemps=temperatureTop({{"CPU CCD1 (Tdie)","C",98,0,1},{"CPU Core 1 (Tdie)","C",97,0,1},
   {"CPU Die (average)","W",60,0,5},{"GPU \xae\xd6\xa4\xdf\xb7\xc5\xab\xd7 (hotspot)","C",91,1,1},
   {"GPU Memory Junction Temperature","C",90,1,1},{"GPU Clock","MHz",1200,1}});
 check("unrelated temperatures stay unavailable",onlyOtherTemps["cpuTempValid"]==false&&onlyOtherTemps["gpuTempC"].is_null());
 examples["missing-temperature-top"]=onlyOtherTemps;
 {
  const std::string longLabel="CPU "+std::string(60,'x');
  const std::vector<Row> unknown={{"CPU \xab\xca","C",63,0,1},{"CPU \xab\xca","C",63,0,1},
   {longLabel.c_str(),"C",63,0,1},{"CPU other A","C",63,0,1},{"CPU other B","C",63,0,1},{"CPU other C","C",63,0,1},
   {"GPU Hot Spot Temperature","C",96,1,1},{"GPU other","C",70,99,1},{"PresentMon [private.exe]","C",60,0,1}};
  auto sample=capture(unknown);
  const auto d=sample.cpuTemperatureCandidates.record(true,true,false,true).at("missingTemperatureOriginalLabels");
  check("missing temperature evidence preserves original bytes and deduplicates",d["cpu"]["rows"].size()==4&&d["cpu"]["capped"]==true&&
    d["cpu"]["rows"][0]["originalLabelHex"]=="43505520abca"&&d["cpu"]["rows"][1]["truncated"]==true&&
    d["cpu"]["rows"][1]["originalLabelHex"].get<std::string>().size()==96);
  check("samples record only bounded original CPU/GPU temperature labels in valid slots",d["gpu"]["rows"].size()==1&&d["gpu"]["rows"][0]["sensorIndex"]==1&&d.dump().size()<1350);
  check("healthy selected values do not serialize labels",!sample.cpuTemperatureCandidates.record(true,true,true,false).contains("missingTemperatureOriginalLabels"));
  check("disabled detail never captures label samples",capture(unknown,false).cpuTemperatureCandidates.cpuLabels.count==0&&capture(unknown,false).cpuTemperatureCandidates.gpuLabels.count==0);
 }
 const auto unrelatedBig5=temperatureTop({{"CPU (Tctl/Tdie)","\xa2\x6a",77},{"GPU Temperature","\xa2\x6b",66,1}});
 check("legacy Big5 bytes matching only after ASCII folding are not units",unrelatedBig5["cpuTempValid"]==false&&unrelatedBig5["gpuTempC"].is_null());
 const auto invalidTemp=temperatureTop({{"CPU (Tctl/Tdie)","",151,0,1},{"GPU Temperature","?",std::numeric_limits<double>::quiet_NaN(),1,1},{"CPU Package Power","W",35,0,5},{"CPU Tdie RPM","",78,0,1},{"GPU Memory Junction Temperature","",97,1,1}});
 check("typed temperature retains label, finite value and plausibility fences",invalidTemp["cpuTempValid"]==false&&invalidTemp["gpuTempC"].is_null()&&invalidTemp["tdpW"]==35);
 check("AMD actual used reading remains 100 MiB with missing capacity",e["rawUsedMb"]==100&&e["rawTotalMb"].is_null()&&e["normalizedLoadPct"].is_null()&&e["status"]=="used-without-capacity");
 check("D3D allocation rows are captured from the same existing group",e["d3dDedicatedUsedMb"]==14.734375&&e["d3dDynamicUsedMb"]==34.13671875&&e["d3dEvidenceCaptured"]==true&&e["sensorIndex"]==1);
 check("D3D does not stand in for physical memory capacity",rawTop(hw)["gpuMemoryTotalMb"].is_null()&&rawTop(hw)["gpuMemoryLoadPct"].is_null()&&rawTop(hw)["gpuMemoryUsedMb"]==100);
 auto off=capture(amd,false);auto offEvidence=ymcc::monitordetail::gpuMemoryEvidence(off.gpuReadings.best(),true,off.gpuReadings);
 check("detail off never collects extra D3D rows",offEvidence["d3dEvidenceCaptured"]==false&&offEvidence["d3dDedicatedUsedMb"].is_null());
 check("diagnostic gate does not change any published monitoring values",rawTop(off)==rawTop(hw));
 auto only=capture({{"GPU D3D Memory Dedicated","MB",4096,2},{"GPU D3D Memory Dynamic","MB",12288,2}});
 check("D3D-only rows never create or select a GPU",only.gpuReadings.size()==0&&ymcc::monitordetail::gpuMemoryEvidence(only.gpuReadings.best(),true,only.gpuReadings)["selected"]==false);
 // AMD effective D3D tuples must also drive the diagnostic classification.
 // Original raw/generic counters remain visible without claiming their capacity.
 {
  auto probe=[&](std::vector<Row> rows){auto data=buffer(rows);constexpr size_t at=48+268+8;
   const char* name="iGPU [#0]: AMD Radeon 8060S";memset(data.data()+at,0,128);memcpy(data.data()+at,name,strlen(name));
   NativeMonitorHw value;bool unstable=false;check("actual AMD diagnostic parser",monitorParseHWiNFOView(data.data(),data.size(),value,unstable,true)&&!unstable);return value;};
  auto value=probe({{"GPU Clock","MHz",900,1},{"GPU D3D Memory Dedicated","MB",906,1},{"GPU D3D Memory Dynamic","MB",253,1}});
  auto evidence=ymcc::monitordetail::gpuMemoryEvidence(value.gpuReadings.best(),true,value.gpuReadings);
  check("D3D-only diagnostics follow effective used data",evidence["rawUsedMb"].is_null()&&evidence["effectiveUsedMb"]==906&&evidence["status"]=="used-without-capacity");
  value=probe({{"GPU Clock","MHz",900,1},{"GPU D3D Memory Dedicated","MB",0,1},{"GPU Memory Allocated","MB",1024,1},{"GPU Memory Available","MB",3072,1}});
  evidence=ymcc::monitordetail::gpuMemoryEvidence(value.gpuReadings.best(),true,value.gpuReadings);
  check("D3D zero cannot claim generic physical capacity",evidence["effectiveUsedMb"]==0&&evidence["normalizedTotalMb"]==4096&&evidence["effectiveTotalMb"].is_null()&&evidence["status"]=="used-without-capacity");
  value=probe({{"GPU Clock","MHz",900,1},{"GPU D3D Memory Dynamic","MB",253,1}});
  evidence=ymcc::monitordetail::gpuMemoryEvidence(value.gpuReadings.best(),true,value.gpuReadings);
  check("shared-only diagnostics follow published fallback",evidence["effectiveSource"]=="hwinfo-d3d-shared"&&evidence["status"]=="used-without-capacity");
  value=probe({{"GPU Clock","MHz",900,1},{"GPU Memory Usage","MB",3282,1}});
  evidence=ymcc::monitordetail::gpuMemoryEvidence(value.gpuReadings.best(),true,value.gpuReadings);
  check("unusable generic AMD amount does not claim effective data",evidence["rawUsedMb"]==3282&&evidence["effectiveUsedMb"].is_null()&&evidence["status"]=="no-coherent-memory-tuple");
 }
 auto both=amd;both.insert(both.end(),{{"GPU Memory Allocated","MB",4096,2},{"GPU Memory Available","MB",12288,2},{"GPU D3D Memory Dedicated","MB",3500,2},{"GPU D3D Memory Dynamic","MB",50,2},{"GPU Power","W",50,2},{"GPU Memory Usage","%",25,2}});auto two=capture(both);
 auto n=ymcc::monitordetail::gpuMemoryEvidence(two.gpuReadings.best(),true,two.gpuReadings);examples["NVIDIA-coherent-pattern"]=n;
 check("selected dedicated GPU keeps its own complete memory tuple",n["sensorIndex"]==2&&n["rawUsedMb"]==4096&&n["normalizedTotalMb"]==16384&&n["normalizedLoadPct"]==25&&n["usedReading"]=="GPU Memory Allocated");
 check("evidence never borrows adjacent AMD allocation counters",n["d3dDedicatedUsedMb"]==3500&&n["d3dDynamicUsedMb"]==50);
 check("freshness flag is truthful even when raw old counters are retained",ymcc::monitordetail::gpuMemoryEvidence(two.gpuReadings.best(),false,two.gpuReadings)["fresh"]==false);
 {
  auto copy=two.gpuReadings;const auto before=ymcc::monitordetail::gpuMemoryEvidence(copy.best(),true,copy);
  two.gpuReadings.retainMemoryEvidence([](uint32_t){return ymcc::monitormemory::D3DMemory{1,2};});
  check("copied native packets keep their own immutable diagnostic payload",ymcc::monitordetail::gpuMemoryEvidence(copy.best(),true,copy)==before);
  two.gpuReadings=copy;
  auto worst=*copy.best();worst.key.name.fill('\x01');worst.key.name.back()=0;
  check("a foreign device cannot claim another packet's D3D evidence",ymcc::monitordetail::gpuMemoryEvidence(&worst,true,copy)["d3dEvidenceCaptured"]==false);
  const auto bounded=ymcc::monitordetail::gpuMemoryEvidence(&worst,true,copy).dump(-1,' ',false,json::error_handler_t::replace);
  check("escaped maximum sensor name stays inside the diagnostic byte budget",bounded.size()<2048);
 }
 auto bad=capture({{"GPU Memory Usage","MB",0,1},{"GPU D3D Memory Dedicated","%",80,1},{"GPU D3D Memory Dynamic","MB",-1,1}});auto b=ymcc::monitordetail::gpuMemoryEvidence(bad.gpuReadings.best(),true,bad.gpuReadings);
 check("real zero survives while invalid D3D units/negative values stay unknown",b["rawUsedMb"]==0&&b["d3dDedicatedUsedMb"].is_null()&&b["d3dDynamicUsedMb"].is_null());
 {ymcc::monitormemory::Readings r(true);check("out-of-bound diagnostic group is handled without storage growth",r.add(4096,MonitorFoldedText(std::string_view("GPU D3D Memory Dedicated")),MonitorFoldedText(std::string_view("MB")),10,true)&&r.diagnosticD3D(4096).dedicated<0);}
 {ymcc::monitormemory::Readings r;check("disabled diagnostic labels keep the previous unhandled return",!r.add(1,MonitorFoldedText(std::string_view("GPU D3D Memory Dedicated")),MonitorFoldedText(std::string_view("MB")),10,true));}
 {ymcc::monitorgpu::StickySelection selected;const auto* device=selected.select(two.gpuReadings,true);check("diagnostic fields do not change sticky power-based selection",device&&device->sensorIndex==2);}
 {
  const auto data=buffer(both);bool unstable=false;NativeMonitorHw warm;
  monitorParseHWiNFOView(data.data(),data.size(),warm,unstable,false);
  NativeMonitorHw measured;evidenceAllocations=0;countEvidenceAllocations=true;
  const bool accepted=monitorParseHWiNFOView(data.data(),data.size(),measured,unstable,false);countEvidenceAllocations=false;
  check("warmed detail-off parser adds no heap allocation",accepted&&evidenceAllocations==0);
  NativeMonitorHw observed;evidenceAllocations=0;countEvidenceAllocations=true;
  const bool captured=monitorParseHWiNFOView(data.data(),data.size(),observed,unstable,true);countEvidenceAllocations=false;
  check("enabled evidence uses one bounded packet-owned block",captured&&evidenceAllocations==1);
  // Force a new numeric payload: an identical cache hit does not allocate.
  auto failureRows=both;failureRows[0].value+=.25;const auto failureData=buffer(failureRows);
  NativeMonitorHw allocationFailure;failEvidenceAllocation=true;
  const bool survived=monitorParseHWiNFOView(failureData.data(),failureData.size(),allocationFailure,unstable,true);
  check("diagnostic allocation failure cannot break unified collection",survived&&!allocationFailure.gpuReadings.hasMemoryEvidence()&&rawTop(allocationFailure)==rawTop(measured));
  auto exceptionHw=capture(amd,false);exceptionHw.gpuReadings.retainMemoryEvidence([](uint32_t)->ymcc::monitormemory::D3DMemory{throw std::runtime_error("diagnostic-only");});
  check("diagnostic callback failure cannot alter primary readings",!exceptionHw.gpuReadings.hasMemoryEvidence()&&rawTop(exceptionHw)==rawTop(off));

 }
 detailCache={{"schema",1},{"available",true},{"collectedAt",1700000000000LL},{"session",1},{"generation",1},{"seq",1},{"top",rawTop(hw).dump()},{"fps",nullptr}};
 const auto power=currentPower;
 hw.fpsSensorIndex=1;hw.fps=120;hw.displayedSensorIndex=2;hw.displayedFps=0;
 strcpy_s(hw.fpsTargetCaption.data(),hw.fpsTargetCaption.size(),"PresentMon [private_title.BIN]");
 strcpy_s(hw.displayedTargetCaption.data(),hw.displayedTargetCaption.size(),"PresentMon [private_launcher.exe]");
 const auto record=[&]{monitorRecordDetailedSnapshot(1700000000000LL,1700000000ULL,1000,true,true,true,hw.gpuReadings.best(),hw,true,L"private_title.bin","not-requested",power);};
 record();
 check("detail gate off returns before copying cache or scheduling work",cacheReads==0&&jobs.empty()&&saved.empty());
 detailOn=true;++currentPower.generation;record();
 check("revoked collection does not copy or queue diagnostic data",cacheReads==0&&jobs.empty()&&saved.empty());
 currentPower=power;record();
 check("enabled evidence uses the existing asynchronous queue",cacheReads==1&&jobs.size()==1&&saved.empty());
 for(unsigned i=0;i<100;++i)record();
 check("same-second retries do not copy or serialize diagnostic evidence",cacheReads==1&&jobs.size()==1);
 auto job=std::move(jobs.front());jobs.clear();job();const auto row=json::parse(saved.back());
 check("actual recorder routes memory proof to the high-frequency record",row["event"]=="monitor-data-snapshot"&&row["lane"]=="high-frequency"&&row["gpuMemoryEvidence"]==e);
 const auto& fpsEvidence=row.at("hwinfoFpsEvidence");
 const auto& selected=fpsEvidence.at("selectedRowsV1");
 check("FPS evidence separates matching bin from foreign exe and distinguishes zero",
    selected["gameIsBin"]==true&&fpsEvidence["presented"]=="usable-row"&&fpsEvidence["displayed"]=="foreign-target"&&
    selected["presented"]["captionKind"]=="bin"&&selected["presented"]["atLeastOneFps"]==true&&
    selected["displayed"]["captionKind"]=="exe"&&selected["displayed"]["atLeastOneFps"]==false);
 check("FPS evidence omits captions and stays outside the uniform cache",
    saved.back().find("private_")==std::string::npos&&!row.at("snapshot").contains("hwinfoFpsEvidence"));
 check("actual recorder exposes clock absence only in detail",row.contains("cpuEffectiveClocks")&&!json::parse(row["snapshot"]["top"].get<std::string>()).contains("cpuEffectiveClocks"));
 check("actual recorder attaches zero eligible temperature candidates only to detail",row["cpuTemperatureCandidateEvidence"]["eligible"]==0&&row["cpuTemperatureCandidateEvidence"]["selectedTemperatureValid"]==false&&!json::parse(row["snapshot"]["top"].get<std::string>()).contains("cpuTemperatureCandidateEvidence"));
 check("detail reports selected GPU temperature separately from other admitted groups",row["gpuTemperatureEvidence"]["selectedGpuPresent"]==true&&row["gpuTemperatureEvidence"]["selectedGpuTemperatureValid"]==false&&row["gpuTemperatureEvidence"]["otherGpuGroupsWithTemperature"]==0);
 // The shared buffer labels group 1 iGPU and group 2 dGPU. Keep both
 // orientations: discrete selection outranks integrated power.
 const auto discreteTemp=capture({{"GPU Power","W",60,1},{"GPU Temperature","C",53,2,1}});
 const auto discreteEvidence=ymcc::monitordetail::gpuTemperatureEvidence(discreteTemp.gpuReadings.best(),discreteTemp.gpuReadings);
 check("selected dGPU temperature survives higher iGPU power",discreteEvidence["admittedGpuGroups"]==2&&discreteEvidence["selectedGpuTemperatureValid"]==true&&discreteEvidence["otherGpuGroupsWithTemperature"]==0&&rawTop(discreteTemp)["gpuTempC"]==53);
 const auto splitGpu=capture({{"GPU Power","W",60,2},{"GPU Temperature","C",53,1,1}});
 const auto split=ymcc::monitordetail::gpuTemperatureEvidence(splitGpu.gpuReadings.best(),splitGpu.gpuReadings);
 check("temperature from a different GPU remains diagnostic, not a replacement reading",split["admittedGpuGroups"]==2&&split["selectedGpuTemperatureValid"]==false&&split["otherGpuGroupsWithTemperature"]==1&&rawTop(splitGpu)["gpuTempC"].is_null());
 check("record uses compact counter schema; availability can still read limits",row["schemaVersion"]==2&&row["diagnosticCounters"].contains("accepted")&&!row["diagnosticCounters"].contains("queueMaxBytes")&&monitorDetailState().stats()["queueMaxBytes"]==256*1024);
 check("diagnostic evidence never enters the HUD/cache payload",row["snapshot"]["top"]==detailCache["top"]&&!json::parse(row["snapshot"]["top"].get<std::string>()).contains("d3dDedicatedUsedMb"));
 check("evidence and full record remain well inside existing byte caps",e.dump().size()<2048&&saved.back().size()+1<=32768);
 check("logging never calls another capacity reader",row["gpuMemoryEvidence"]["capacityQueried"]==false&&row["gpuMemoryEvidence"]["source"]=="existing-hwinfo-row-pass");
 detailTick=2000;detailCache["collectedAt"]=1700000001000LL;
 record();
 auto replacedJob=std::move(jobs.front());jobs.clear();replacedJob();
 check("a replaced unified cache cannot receive another iteration's memory evidence",json::parse(saved.back())["gpuMemoryEvidence"]["omitted"]==true);
 check("a replaced cache never inherits another game's FPS evidence",!json::parse(saved.back()).contains("hwinfoFpsEvidence"));
 check("a replaced cache cannot receive another iteration's temperature evidence",json::parse(saved.back())["cpuTemperatureCandidateEvidence"]["reason"]=="snapshot-replaced-before-diagnostic"&&json::parse(saved.back())["gpuTemperatureEvidence"]["reason"]=="snapshot-replaced-before-diagnostic");
 auto defaultHw=capture(amd,false);defaultHw.gpuReadings.retainMemoryEvidence([](uint32_t){return ymcc::monitormemory::D3DMemory{};});
 check("missing same-group D3D evidence stays unknown",ymcc::monitordetail::gpuMemoryEvidence(defaultHw.gpuReadings.best(),true,defaultHw.gpuReadings)["d3dDedicatedUsedMb"].is_null());
 json result={{"ok",failures==0},{"checks",checks},{"examples",examples},{"recordBytes",saved.back().size()+1},{"evidenceBytes",e.dump().size()},{"hardwareReads",false},{"newThreads",false},{"newPollingTimers",false}};std::ofstream(argv[1])<<result.dump(2);std::cout<<"GPU memory diagnostic: "<<checks.size()<<" checks, "<<failures<<" failed\n";return failures?2:0;
}
`;
const cpp=path.join(out,'evidence.cpp'),resultFile=path.join(task,'EVIDENCE-RESULT.json');
const body=prefix+harness+'\n'+directCapture+'\n'+hook+'\n'+tests;
fs.writeFileSync(cpp,body,{flag:'wx'});
const started=performance.now();
let log='';
try{
 const linkObject=compileMonitorObject(out,'evidence',(objectFile,scratchEnv)=>{
  const {vc,env:compilerEnv}=monitorWorkspaceMsvc(scratchEnv.TEMP);
  const built=child.run(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/W4','/I'+root+'/native','/I'+root+'/deps/json',
   cpp,'/Fo'+objectFile,'/Fe'+path.join(out,'evidence.exe')],
   {cwd:out,env:compilerEnv,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:3e6});
  log=(built.stdout??'')+(built.stderr??'');
  assert.ifError(built.error);
  assert.equal(built.status,0,log.slice(-4500));
  return built;
 });
 const remaining=Math.floor(45000-(performance.now()-started));
 assert(remaining>0,'GPU evidence compile exhausted the run budget');
 const run=child.run(path.join(out,'evidence.exe'),[resultFile],{cwd:out,env,windowsHide:true,timeout:remaining,encoding:'utf8',maxBuffer:3e6});
 log+=(run.stdout??'')+(run.stderr??'');
 assert.ifError(run.error);
 assert.equal(run.status,0,log.slice(-4500));
 const raw=fs.readFileSync(resultFile);
 const result=JSON.parse(raw);
 assert(result.ok===true&&Array.isArray(result.checks)&&result.checks.length&&result.checks.every(c=>c.ok===true));
 assert(result.hardwareReads===false&&result.newThreads===false&&result.newPollingTimers===false);
 assert.deepEqual(snapshot(),pins,'GPU fixture inputs changed during execution');
 assert.equal(digest(fs.readFileSync(cpp)),digest(body));
 if(requested)fs.writeFileSync(path.join(out,'binding.json'),JSON.stringify({
  pins,generatedSha256:digest(body),resultSha256:digest(raw),linkObject
 })+'\n',{flag:'wx'});
 console.log('GPU memory diagnostic:',result.checks.length,'checks; reclaimed object bytes:',linkObject.bytes);
 return result;
}finally{
 fs.writeFileSync(path.join(out,'BUILD.log'),log,{flag:'wx'});
}
},{retainScratch:child.pending});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2,'Use YMCC_GPU_MEMORY_EVIDENCE_OUT for a fresh explicit output');
 runGpuMemoryEvidence(process.env.YMCC_GPU_MEMORY_EVIDENCE_OUT);
}
