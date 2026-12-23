// Production top publisher equivalence/allocation checks. No OS sampling,
// application interaction, CPU timing or process-CPU benchmark.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
const root=process.cwd().replaceAll('\\','/'),archiveRoot=path.resolve(process.env.YMCC_TOP_CONSTRUCTION_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/top-payload-construction-20261016').replaceAll('\\','/');
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const archivePath=path.join(archiveRoot,'ARCHIVE-TOP-PUBLICATIONS.json');
// The historic four exports contain 454+204+58+276 reconstructed rows.
const archiveHash='d478a3a56231059215faf30ff8e1cf0ec6c9e4a6235cac8b87782e92baf4b21a';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const verifyRebuild=process.argv[2]==='--verify-rebuild';
assert.equal(process.argv.length,verifyRebuild?3:2,'expected --verify-rebuild or no arguments');
assert.equal(path.relative('G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC',root),'','run from mainline');
if(verifyRebuild)assert(!process.env.YMCC_TOP_CONSTRUCTION_OUT,'verify the default archive only');
function loadArchive(rebuild){
 if(rebuild){
  // Reconstruct the exact frozen corpus after manual Build cleanup, never extract.
  const script=String.raw`
import hashlib,io,json,sys,zipfile
from pathlib import Path
root=Path('G:/YeManCC-Work')/'\u65e5\u5fd7'
rows=[]
for name,digest,expected in [
 ('\u5fae\u661fG3E/YeManCC-logs-20261016-094240.zip','cca8e37adb2a34f595edc86deb903e63d7117c1be52dcc3475500006f6708a8f',454),
 ('\u5fae\u661fG3E/YeManCC-logs-20261016-184736-G3E-\u624b\u67c4+\u7761\u7720\u6b63\u5e38.zip','9aadb4f2aedfbd259c3fb5e9e6870e5c4e1bc4abc68cab85b5932afa54003071',204),
 ('Win5/YeManCC-logs-20261016-101717-Win5.zip','1e53b26f088b70b4d17bd882a4b6597a8c58dadf83d93782a6075534f21a4e3e',58),
 ('ROG-Xbox-2025/YeManCC-logs-20261016-101103-ROGXbox2025.zip','9c21f3f042ae64b7bea0587dd48d39bbbcff37b9b720ab243e7fbc97b7c3f2d5',276)]:
 path=root/name
 if path.resolve(strict=True)!=path: raise ValueError('redirected archive')
 with path.open('rb') as stream: data=stream.read(10*1024**2+1)
 if hashlib.sha256(data).hexdigest()!=digest: raise ValueError('archive identity')
 start=len(rows)
 with zipfile.ZipFile(io.BytesIO(data)) as z:
  for i,line in enumerate(z.open('monitor-detail.log'),1):
   try: top=json.loads(json.loads(line)['snapshot']['top'])
   except ValueError:
    if expected==204 and i==205: continue
    raise
   rows.append(dict(name=name+'#'+str(i),top=top))
 if len(rows)-start!=expected: raise ValueError('publication count')
sys.stdout.buffer.write(json.dumps(rows,ensure_ascii=False).encode('utf8'))
`;
  const py=path.resolve(root,'../../../Environment/Toolchains/python-embed/3.13.17/python.exe');
  const result=spawnSync(py,['-I','-B','-c',script],{windowsHide:true,timeout:15000,maxBuffer:2*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr.toString());
  return result.stdout;
 }
 const input=Buffer.alloc(1943248);
const fd=fs.openSync(resolveHwinfoInput(archivePath),'r');
try {
 assert.equal(fs.fstatSync(fd).size,input.length,'top publication archive size');
 assert.equal(fs.readSync(fd,input,0,input.length,0),input.length,'short top publication archive');
 return input;
} finally {fs.closeSync(fd);}
}
const cached=fs.existsSync(archivePath);
const input=loadArchive(verifyRebuild || (!process.env.YMCC_TOP_CONSTRUCTION_OUT && !cached));
assert.equal(sha(input),archiveHash,'top publication archive changed');
if(verifyRebuild){
 const records=JSON.parse(input);
 assert.equal(records.length,992);
 const sources={};
 for(const {name} of records){
  const file=name.split('#')[0];
  sources[file]=(sources[file]??0)+1;
 }
 if(cached)assert(input.equals(loadArchive(false)),'archive differs from rebuilt evidence; preserve both');
 console.log(JSON.stringify({verified:true,scope:'top publication archive only',archiveHash,
   bytes:input.length,records:records.length,sources,cache:cached?'identical':'absent',nativeTestRun:false}));
}else runNative();

function runNative(){
const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j)};
const source=fs.readFileSync('native/main.cpp','utf8'),before=fs.readFileSync('tools/fixtures/monitor_top_payload_before_20261016.inc','utf8');
const publisher=s=>cut(s,'static std::string nativeMonitorTopPayloadText(','\n}')+'\n}';
const current=publisher(source),original=before.slice(before.indexOf('static std::string nativeMonitorTopPayloadText('));const structure=cut(source,'struct NativeMonitorHw {','\n};')+'\n};';
const code=String.raw`
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <limits>
#include <new>
#include <string>
#include <vector>
#include "__ROOT__/deps/json/json.hpp"
#include "__ROOT__/native/monitor_gpu_selection.h"
#include "__ROOT__/native/monitor_game_rates.h"
#include "__ROOT__/native/monitor_voltage.h"
#include "__ROOT__/native/monitor_memory_network.h"
#include "__ROOT__/native/monitor_freshness.h"
#include "__ROOT__/native/monitor_presented_target.h"
#include "__ROOT__/native/monitor_filesystem_rates.h"
#include "__ROOT__/native/monitor_battery_energy.h"
#include "__ROOT__/native/monitor_rtss_global.h"
#include "__ROOT__/native/monitor_fan_receipt.h"
using json=nlohmann::json;
static bool tracking=false;static std::size_t allocations=0,allocatedBytes=0;
void* operator new(std::size_t n){if(tracking){++allocations;allocatedBytes+=n;}auto p=std::malloc(n?n:1);if(!p)throw std::bad_alloc();return p;}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete(void*p) noexcept{std::free(p);}void operator delete[](void*p) noexcept{std::free(p);}void operator delete(void*p,std::size_t) noexcept{std::free(p);}void operator delete[](void*p,std::size_t) noexcept{std::free(p);}
__STRUCTURE__
namespace baseline{__BEFORE__}
namespace candidate{__AFTER__}
struct Case{
 NativeMonitorHw hw;bool ac=true,hasBattery=false,healthy=true,cpuValid=true;int percent=-1;double remain=-1,cpu=27;long long ts=1700000000000LL,coreTs=0,batteryTs=0,statusTs=0,cpuTs=0;json cores=json::array();
 ymcc::monitorbattery::Power battery;ymcc::monitorbattery::RemainingTime batteryTime;ymcc::monitorrtss::Limit cap;ymcc::monitorfan::Receipt fan;ymcc::monitorfs::Rates files;
};
static std::string publish(const Case&c,bool optimized){
 if(optimized)return candidate::nativeMonitorTopPayloadText(c.hw,c.ac,c.hasBattery,c.percent,c.remain,c.cpu,c.ts,c.healthy,c.cores,c.coreTs,c.battery,c.batteryTs,c.statusTs,c.batteryTime,c.cap,c.fan,c.files,c.cpuValid,c.cpuTs);
 return baseline::nativeMonitorTopPayloadText(c.hw,c.ac,c.hasBattery,c.percent,c.remain,c.cpu,c.ts,c.healthy,c.cores,c.coreTs,c.battery,c.batteryTs,c.statusTs,c.batteryTime,c.cap,c.fan,c.files,c.cpuValid,c.cpuTs);
}
static unsigned checks=0,packets=0;static void check(bool v,const char*n){++checks;if(!v)throw std::runtime_error(n);}
static unsigned byteFailures=0,jsonFailures=0,schemaFailures=0;
static json changes=json::object();
static json compare(const Case&c,bool invalidNameProbe=false){
 const auto a=publish(c,false),b=publish(c,true);
 const auto left=json::parse(a),right=json::parse(b);
 ++packets;
 byteFailures+=a!=b;
 jsonFailures+=left!=right;
 // No game identity is passed by this fixture. Check the exact additions
 // separately, without authorizing cost measurements on a changed schema.
 auto expected=left;
 expected["displayedFramerate"]=nullptr;
 const auto period=c.hw.periodKnown?c.hw.producerPeriodMs:0;
 expected["hwLifetimeMs"]=period<=2000?5000:period>=3000?6000:period+3000;
 expected["thermalThrottleNow"]=c.hw.thermalThrottleNow;
 if(invalidNameProbe){
  char utf8[512];
  const auto decoded=ymcc::monitorhwtext::display(std::string_view(c.hw.gpuName.data(),2),utf8);
  expected["gpuName"]=decoded.empty()?json(nullptr):json(std::string(decoded));
 }
 if(expected.dump()!=b){
  ++schemaFailures;
  auto note=[](const std::string& key){
   if(changes.contains(key)||changes.size()<16)changes[key]=changes.value(key,0u)+1;
  };
  for(const auto&[key,val]:expected.items())if(!right.contains(key)||right.at(key).dump()!=val.dump())note(key);
  for(const auto&[key,val]:right.items())if(!expected.contains(key))note(key);
 }
 return right;
}
static double num(const json&t,const char*k,double fallback=-1){const auto i=t.find(k);return i!=t.end()&&i->is_number()?i->get<double>():fallback;}
static Case historical(const json&t){
 Case c;c.ac=t.value("ac",1)!=0;c.hasBattery=t.value("hasBattery",false);c.percent=t.value("batteryPercent",-1);c.remain=num(t,"remainMin");c.cpu=num(t,"cpuUsage",0);c.ts=t.value("ts",0LL);c.healthy=!t.value("hwDown",true);c.cpuValid=t.value("cpuUsageValid",true);c.cpuTs=t.value("cpuUsageTs",0LL);c.coreTs=t.value("coreUsageTs",0LL);c.cores=t.value("coreUsage",json::array());
 c.hw.packagePower=num(t,"tdpW",0);c.hw.freqMhz=num(t,"freqMhz",0);c.hw.tempC=num(t,"tempC",0);c.hw.cpuPowerValid=t.value("cpuPowerValid",false);c.hw.cpuClockValid=t.value("cpuClockValid",false);c.hw.cpuTempValid=t.value("cpuTempValid",false);c.hw.chargeW=num(t,"chargeW",0);c.hw.gpuPowerW=num(t,"gpuPowerW");c.hw.gpuClockMhz=num(t,"gpuClockMhz");c.hw.gpuTempC=num(t,"gpuTempC");c.hw.gpuLoad=num(t,"gpuUsagePct");c.hw.cpuVoltageV=num(t,"cpuVoltageV");c.hw.gpuVoltageV=num(t,"gpuVoltageV");
 c.hw.physicalMemory={num(t,"physicalMemoryUsedMb"),num(t,"physicalMemoryAvailableMb"),num(t,"physicalMemoryTotalMb"),num(t,"physicalMemoryLoadPct")};c.hw.gpuMemory={num(t,"gpuMemoryUsedMb"),num(t,"gpuMemoryAvailableMb"),num(t,"gpuMemoryTotalMb"),num(t,"gpuMemoryLoadPct")};c.hw.networkDownMBps=num(t,"networkDownMBps");c.hw.networkUpMBps=num(t,"networkUpMBps");c.hw.thermalThrottleFound=t.value("thermalThrottleFound",false);c.hw.thermalThrottleMax=num(t,"thermalThrottleMax",0);c.hw.virtualMemoryCommittedFound=t.value("virtualMemoryCommittedFound",false);c.hw.virtualMemoryCommittedMb=num(t,"virtualMemoryCommittedMb",0);c.hw.virtualMemoryLoadFound=t.value("virtualMemoryLoadFound",false);c.hw.virtualMemoryLoadPct=num(t,"virtualMemoryLoadPct",0);c.hw.gpuPinned=t.value("gpuSelectionPinned",false);c.hw.gpuSelectedPresent=t.value("gpuSelectionPresent",false);
 if(t.contains("gpuName")&&t["gpuName"].is_string()){const auto s=t["gpuName"].get<std::string>();std::memcpy(c.hw.gpuName.data(),s.data(),(std::min)(s.size(),c.hw.gpuName.size()-1));}
 if(t.value("gpuMemorySource",std::string{})=="hwinfo-d3d-dedicated")c.hw.gpuMemorySource="hwinfo-d3d-dedicated";else if(t.value("gpuMemorySource",std::string{})=="hwinfo-d3d-shared")c.hw.gpuMemorySource="hwinfo-d3d-shared";else if(t.value("gpuMemorySource",std::string{})=="hwinfo")c.hw.gpuMemorySource="hwinfo";
 c.files={num(t,"fileReadMBps"),num(t,"fileWriteMBps"),t.value("fileSystemTs",0LL)};c.cap={t.value("fpsLimitValid",false),num(t,"fpsLimit",0),t.value("fpsLimitTs",0LL)};c.fan={t.value("fanEnabled",false),t.value("fanSpeedValid",false),num(t,"fanSpeedPercent",0),t.value("fanSpeedTs",0LL)};
 c.battery={t.value("batteryPowerValid",false),t.value("batteryPowerEstimated",false),num(t,"chargeW",0),t.value("batteryPowerWindowMs",0ULL),"hwinfo"};c.batteryTs=t.value("batteryPowerTs",0LL);c.statusTs=t.value("batteryStatusTs",0LL);c.batteryTime={t.value("batteryTimeValid",false),t.value("batteryTimeEstimated",false),num(t,"remainMin"),"windows-estimated"};return c;
}
int main(){try{
 json archives;std::cin>>archives;
 check(archives.is_array()&&archives.size()==992,"incomplete top publication archive");Case c;compare(c);
 c.hw.packagePower=30.12345;c.hw.freqMhz=2999.6;c.hw.tempC=91.4;c.hw.cpuPowerValid=c.hw.cpuClockValid=c.hw.cpuTempValid=true;c.hw.gpuPowerW=201.23456;c.hw.gpuClockMhz=2234.567;c.hw.gpuTempC=65.25;c.hw.gpuLoad=88.8;c.hw.cpuVoltageV=1.25;c.hw.gpuVoltageV=.95;c.hw.physicalMemory={8192,24576,32768,25};c.hw.gpuMemory={12288,4096,16384,75};c.hw.networkDownMBps=3.125;c.hw.networkUpMBps=0;c.hw.gpuSelectedPresent=c.hw.gpuPinned=true;std::strcpy(c.hw.gpuName.data(),"NVIDIA RTX 5080 / AMD Radeon / Intel Arc");c.hw.gpuMemorySource="hwinfo";c.cpuTs=c.ts;
 auto full=compare(c);check(full["tdpW"]==30.1&&full["freqMhz"]==3000,"legacy CPU rounding preserved");check(full["gpuPowerW"]==201.23456&&full["gpuClockMhz"]==2234.567,"GPU final precision preserved instead of dead initial rounding");
 const std::vector<double> vals={-1,0,.05,10.123,100,1000000,std::numeric_limits<double>::infinity(),std::numeric_limits<double>::quiet_NaN()};
 for(bool healthy:{false,true})for(auto v:vals){Case x=c;x.healthy=healthy;x.hw.physicalMemory.used=v;x.hw.gpuMemory.load=v;x.hw.gpuVoltageV=v;x.hw.cpuVoltageV=v;x.hw.networkDownMBps=v;x.hw.gpuTempC=v;x.hw.gpuLoad=v;compare(x);}
 for(unsigned count:{0,1,16,32,64,128})for(bool stamp:{false,true}){Case x=c;x.coreTs=stamp?c.ts:0;for(unsigned i=0;i<count;++i)x.cores.push_back(i%7==0?json(nullptr):json((i*13)%101));auto p=compare(x);check(p.contains("coreUsage")==bool(count&&stamp),"core array availability gate unchanged");}
 for(const auto&cores:{json(nullptr),json::object(),json("invalid"),json(32)}){Case x=c;x.cores=cores;x.coreTs=c.ts;check(!compare(x).contains("coreUsage"),"non-array input does not invent cores");}
 for(bool valid:{false,true})for(long long stamp:{0LL,c.ts}){Case x=c;x.cpuValid=valid;x.cpuTs=stamp;auto p=compare(x);check(p.contains("cpuUsageValid")==bool(stamp>0||!valid),"legacy CPU proof omission unchanged");}
 for(bool present:{false,true})for(bool ac:{false,true})for(int pct:{-1,0,10,50,100,101})for(bool valid:{false,true})for(bool estimated:{false,true})for(double watts:{-42.123,0.,15.789}){
  Case x=c;x.hasBattery=present;x.ac=ac;x.percent=pct;x.remain=777;x.hw.chargeW=222;x.battery={valid,estimated,watts,60000,estimated?"ymcc-package-model":"windows-rate"};x.batteryTs=x.statusTs=c.ts;x.batteryTime={valid,estimated,123.45,estimated?"capacity-power-estimated":"hwinfo"};auto p=compare(x);const bool power=present&&pct>=0&&pct<=100&&valid,time=power&&!ac&&watts<-.05&&valid;check(p["batteryPowerValid"]==power&&p["batteryTimeValid"]==time,"battery power/time admission remains coherent");check(p["chargeW"]==(power?std::round(watts*10)/10:0)&&p["remainMin"]==(time?123:-1),"dead legacy battery arguments never overwrite effective receipts");
 }
 for(double value:vals)for(bool valid:{false,true}){Case x=c;x.cap={valid,value,c.ts};x.fan={true,valid,value,c.ts};x.files={value,value,c.ts};compare(x);}
 Case invalidName=c;invalidName.hw.gpuName[0]=char(0xff);invalidName.hw.gpuName[1]=char(0xc0);invalidName.hw.gpuName[2]=0;const bool legacyName=compare(invalidName,true).at("gpuName").is_string();
 for(int state=-1;state<=3;++state)for(unsigned period:{500u,2000u,2001u,2999u,3000u,60000u}){
  Case sample=c;sample.hw.thermalThrottleNow=state;sample.hw.producerPeriodMs=period;sample.hw.periodKnown=true;
  compare(sample);
 }
 unsigned archivePackets=0;for(const auto&row:archives){const auto reconstructed=historical(row["top"]);compare(reconstructed);++archivePackets;}
 if(byteFailures||jsonFailures||schemaFailures||!legacyName){
  std::cerr<<"TOP_PARITY_FAIL packets="<<packets<<" archive="<<archivePackets<<" bytesMismatch="<<byteFailures
           <<" jsonMismatch="<<jsonFailures<<" unexplained="<<schemaFailures<<" acp="<<GetACP()<<" legacyName="<<legacyName<<" fields="<<changes.dump()<<" cost=not-run\n";
  return 2;
 }
 json workloads=json::array();
 for(const auto mode:{0,1,2,3}){Case x=c;if(mode==1)x.healthy=false;if(mode==2){x.hasBattery=true;x.ac=false;x.percent=50;x.battery={true,true,-42.5,60000,"ymcc-package-model"};x.batteryTime={true,true,60,"capacity-power-estimated"};x.batteryTs=x.statusTs=c.ts;}if(mode==3){x.hw.gpuMemory={8192,-1,-1,-1};x.hw.gpuMemorySource="hwinfo-d3d-dedicated";}
  for(unsigned i=0;i<(mode==3?128u:32u);++i)x.cores.push_back(i%101);x.coreTs=c.ts;compare(x);check(!byteFailures&&!jsonFailures&&!schemaFailures,"workload publication mismatch");std::size_t beforeAlloc=0,afterAlloc=0,beforeBytes=0,afterBytes=0;
  for(unsigned i=0;i<300;++i){x.ts+=1000;x.cpuTs=x.coreTs=x.ts;tracking=true;allocations=allocatedBytes=0;const auto a=publish(x,false);tracking=false;beforeAlloc+=allocations;beforeBytes+=allocatedBytes;tracking=true;allocations=allocatedBytes=0;const auto b=publish(x,true);tracking=false;afterAlloc+=allocations;afterBytes+=allocatedBytes;check(a==b,"allocation workload canonical bytes changed");++packets;}
  check(afterAlloc<beforeAlloc&&afterBytes<beforeBytes,"direct final-object construction did not reduce measured work");workloads.push_back({{"mode",mode},{"publications",300},{"beforeAllocations",beforeAlloc},{"afterAllocations",afterAlloc},{"beforeAllocatedBytes",beforeBytes},{"afterAllocatedBytes",afterBytes}});
 }
 json result={{"ok",true},{"checks",checks},{"canonicalPacketComparisons",packets},{"historicalReconstructedSourcePackets",archivePackets},{"workloads",workloads},{"wholeNativePublisherUsed",true},{"newSamplingOrUiIo",false},{"cpuPercentageOrTimingMeasured",false}};std::cout<<result.dump();
}catch(const std::exception&e){tracking=false;std::cerr<<e.what()<<"\n";return 1;}}
`.replaceAll('__ROOT__',root).replace('__STRUCTURE__',structure).replace('__BEFORE__',original).replace('__AFTER__',current);
withHwinfoFixtureOutput(null,'monitor-native',out=>{
fs.writeFileSync(out+'/top-final-object.cpp',code,{flag:'wx'});
const {vc,env}=monitorWorkspaceMsvc(out);
const build=spawnSync(vc,['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','top-final-object.cpp','/Fotop-final-object.obj','/Fetop-final-object.exe'],{cwd:out,env,windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:4e6});
if(build.error)throw build.error;
assert.equal(build.status,0,build.stdout+build.stderr);
const run=spawnSync(out+'/top-final-object.exe',[],{cwd:out,env,input,windowsHide:true,encoding:'utf8',timeout:30000});
if(run.error)throw run.error;
const latest=fs.readFileSync('native/main.cpp','utf8');
assert(publisher(latest)===current && cut(latest,'struct NativeMonitorHw {','\n};')+'\n};'===structure,'native monitor source changed');
assert.equal(run.status,0,run.stdout+run.stderr);
const r=JSON.parse(run.stdout);
assert.equal(r.historicalReconstructedSourcePackets,992);
r.sourcePins={archiveHash,beforePublisher:sha(original),afterPublisher:sha(current),structure:sha(structure)};console.log(JSON.stringify(r));
});
}
