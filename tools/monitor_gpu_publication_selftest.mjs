// Extract the production parser/sole publisher without substitutions; synthetic
// groups test the worker's exact selector call. Optional one-shot live read uses
// the existing production reader only; never resident acquisition or GPU stress.
import fs from 'node:fs';
import {publicationParts, publishFixture} from './fixtures/monitor_native_publication.mjs';

const root = process.cwd();
const source = fs.readFileSync('native/main.cpp', 'utf8');
const {structure, parser, publisher, clock} = publicationParts(source, {includeReader:true});
if(!source.includes('const auto* selectedGpu=g_monitorGpuSelection.select(hw.gpuReadings,hwHealthy);')||!source.includes('hw.useGpu(selectedGpu);'))throw Error('worker call not matched');
const r=root.replaceAll('\\','/');const header=`#include <windows.h>\n#include <cassert>\n#include <fstream>\n#include <iostream>\n#include <vector>\n#include <limits>\n#include "${r}/deps/json/json.hpp"\n#include "${r}/native/monitor_gpu_selection.h"\n#include "${r}/native/monitor_hw_text.h"\n#include "${r}/native/monitor_presented_target.h"\n#include "${r}/native/monitor_filesystem_rates.h"\n#include "${r}/native/monitor_freshness.h"\n#include "${r}/native/monitor_low_slots.h"\n#include "${r}/native/monitor_frame_time.h"\n#include "${r}/native/monitor_game_rates.h"\n#include "${r}/native/monitor_memory_network.h"\n#include "${r}/native/monitor_parse_reuse.h"\n#include "${r}/native/monitor_voltage.h"\n#include "${r}/native/monitor_battery_energy.h"\n#include "${r}/native/monitor_rtss_global.h"\n#include "${r}/native/monitor_fan_receipt.h"\nusing json=nlohmann::json;\nstatic bool domainLogEnabled(const char*){return false;}\nstatic BYTE* barrierView=nullptr;static void monitorTestBarrierPause(int p){if(p==3&&barrierView){uint64_t v=1700000001ULL;memcpy(barrierView+12,&v,8);}}\n`;
const tests=String.raw`
struct Group{uint32_t index,id,instance;std::string name;};
struct Row{uint32_t group;std::string name,unit;double value;};
template<class T>void put(std::vector<BYTE>&b,size_t at,T v){memcpy(b.data()+at,&v,sizeof(v));}
std::vector<BYTE> buffer(const std::vector<Group>&groups,const std::vector<Row>&rows){uint32_t sc=1;for(const auto&g:groups)sc=(std::max)(sc,g.index+1);const uint32_t ss=268,so=48,ro=so+sc*ss,rs=316;std::vector<BYTE>b(ro+rows.size()*rs);put(b,0,uint32_t{0x53695748});put(b,4,uint32_t{2});put(b,8,uint32_t{1});put(b,12,1700000000ULL);put(b,20,so);put(b,24,ss);put(b,28,sc);put(b,32,ro);put(b,36,rs);put(b,40,uint32_t(rows.size()));put(b,44,uint32_t{1000});for(const auto&g:groups){size_t at=so+g.index*ss;put(b,at,g.id);put(b,at+4,g.instance);memcpy(b.data()+at+8,g.name.data(),(std::min)(g.name.size(),size_t{127}));}for(size_t i=0;i<rows.size();++i){const auto&r=rows[i];size_t at=ro+i*rs;put(b,at+4,r.group);memcpy(b.data()+at+12,r.name.data(),(std::min)(r.name.size(),size_t{127}));memcpy(b.data()+at+268,r.unit.data(),(std::min)(r.unit.size(),size_t{15}));put(b,at+284,r.value);put(b,at+300,1900.0);put(b,at+308,1800.0);}return b;}
NativeMonitorHw parse(const std::vector<Group>&groups,const std::vector<Row>&rows){auto b=buffer(groups,rows);NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable));assert(!unstable);return hw;}
json top(const NativeMonitorHw&hw,bool healthy=true,long long ts=1700000000000LL){return json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,ts,healthy));}
std::vector<Row> fields(uint32_t index,double power,double clock,double load,double temp,double used,double available,double volts){return {{index,"GPU Power","W",power},{index,"GPU Clock","MHz",clock},{index,"GPU Core Load","%",load},{index,"GPU Temperature","\xc2\xb0" "C",temp},{index,"GPU Memory Allocated","MB",used},{index,"GPU Memory Available","MB",available},{index,"GPU Core Voltage","V",volts}};}
void append(std::vector<Row>&a,const std::vector<Row>&b){a.insert(a.end(),b.begin(),b.end());}
int main(int argc,char**argv){assert(argc>=2);json results=json::array(),frames=json::array();auto pass=[&](const char*n){results.push_back(n);};
 using ymcc::monitorgpu::StickySelection;
 const Group amd{1,101,17,"iGPU [#1]: AMD Radeon"},nvidia{2,202,42,"dGPU [#0]: NVIDIA GeForce RTX 5080"},egpu{3,303,75,"dGPU [#2]: External NVIDIA GeForce RTX 5090"};
 {
  StickySelection priority;
  auto integrated=parse({amd},fields(1,80,3200,99,91,512,512,1.2));
  auto dualRows=fields(1,80,3200,99,91,512,512,1.2);append(dualRows,fields(2,0,300,0,30,200,16184,.6));
  auto dual=parse({amd,nvidia},dualRows);
  assert(priority.select(integrated.gpuReadings,true)->sensorIndex==1);
  assert(dual.gpuReadings.best()->sensorIndex==2);
  assert(priority.select(dual.gpuReadings,true)->sensorIndex==2&&priority.peak()==0);
  assert(!priority.select(integrated.gpuReadings,false));
  assert(priority.select(integrated.gpuReadings,true)->sensorIndex==1&&priority.peak()==0);
  assert(priority.select(dual.gpuReadings,true)->sensorIndex==2);
  pass("idle discrete wins over busy integrated, fresh integrated fallback and discrete return");
 }
 StickySelection latch;
 auto select=[&](NativeMonitorHw hw,bool fresh=true){hw.useGpu(latch.select(hw.gpuReadings,fresh));hw.gpuPinned=latch.pinned();return hw;};
 std::vector<Row>rows=fields(1,25,3000,99,89,256,256,.9);append(rows,fields(2,180,1500,50,61,6000,10384,.8));
 auto hw=select(parse({amd,nvidia},rows));auto p=top(hw);assert(p["gpuName"]==nvidia.name);assert(p["gpuPowerW"]==180&&p["gpuClockMhz"]==1500&&p["gpuTempC"]==61&&p["gpuUsagePct"]==50&&p["gpuVoltageV"]==.8&&p["gpuMemoryUsedMb"]==6000&&p["gpuMemoryTotalMb"]==16384);frames.push_back({{"name","5080-beats-AMD-coherent"},{"top",p}});pass("5080 power selects one group; faster/hotter/busier AMD cannot donate fields");
 rows=fields(1,80,3200,100,91,512,512,1.2);append(rows,fields(2,5,300,0,30,200,16184,.6));hw=select(parse({amd,nvidia},rows));p=top(hw);assert(p["gpuName"]==nvidia.name&&p["gpuPowerW"]==5&&p["gpuClockMhz"]==300&&p["gpuUsagePct"]==0&&latch.peak()==180);frames.push_back({{"name","idle-5080-does-not-demote"},{"top",p}});pass("lower idle/zero utilization stays on 5080; no stale frozen high numbers");
 append(rows,fields(3,240,1900,75,70,10000,14576,.95));hw=select(parse({amd,nvidia,egpu},rows));p=top(hw);assert(p["gpuName"]==egpu.name&&latch.peak()==240);frames.push_back({{"name","higher-power-eGPU-promotes"},{"top",p}});pass("later higher-power eGPU promotes and binds all scalars/memory to that group");
 rows=fields(1,60,3200,100,91,512,512,1.2);append(rows,fields(2,230,2000,90,78,7000,9384,.92));append(rows,fields(3,0,0,0,28,1000,23576,.55));hw=select(parse({amd,nvidia,egpu},rows));assert(hw.gpuPowerW==0&&hw.gpuClockMhz==0&&hw.gpuLoad==0&&std::string(hw.gpuName.data())==egpu.name);pass("eGPU idle at real zero stays chosen even while internal NVIDIA draws 230W");
 hw=select(parse({amd,nvidia},fields(2,230,2000,90,78,7000,9384,.92)));p=top(hw);for(const char*k:{"gpuPowerW","gpuClockMhz","gpuTempC","gpuUsagePct","gpuVoltageV","gpuMemoryUsedMb","gpuMemoryTotalMb"})assert(p[k].is_null());assert(p["gpuSelectionPinned"]==true&&p["gpuSelectionPresent"]==false);frames.push_back({{"name","unplugged-eGPU-unknown-not-AMD"},{"top",p}});pass("unplugged winner yields nulls, not lower-card data or last eGPU values");
 Group replug{20,303,75,"dGPU [#7]: External NVIDIA GeForce RTX 5090"};hw=select(parse({amd,nvidia,replug},fields(20,10,600,2,32,2000,22576,.65)));assert(hw.gpuPowerW==10&&hw.gpuMemory.used==2000&&latch.peak()==240);pass("same sensor identity replug/reordered slot and index recovers without repinning to #0");
 auto stale=parse({amd},fields(1,500,3200,100,91,512,512,1.2));hw=select(stale,false);assert(!hw.gpuSelectedPresent&&latch.peak()==240);pass("stale readable high power cannot promote the process latch");
 auto unstableBytes=buffer({amd},fields(1,900,3200,100,91,512,512,1.2));barrierView=unstableBytes.data();NativeMonitorHw rejected;bool unstable=false;assert(!monitorParseHWiNFOView(unstableBytes.data(),unstableBytes.size(),rejected,unstable)&&unstable);barrierView=nullptr;assert(latch.peak()==240);pass("within-read header mutation is rejected before any latch commit");
 Group other{3,404,76,"dGPU [#7]: DIFFERENT eGPU"};hw=select(parse({other},fields(3,200,1700,50,40,9000,15000,.7)));assert(!hw.gpuSelectedPresent);pass("sensor index/slot reused by another device cannot inherit selected identity");
 StickySelection restarted;hw=parse({amd,nvidia},rows=fields(1,80,3200,100,91,512,512,1.2));append(rows,fields(2,5,300,0,30,200,16184,.6));hw=parse({amd,nvidia},rows);hw.useGpu(restarted.select(hw.gpuReadings,true));assert(hw.gpuPowerW==5&&hw.gpuClockMhz==300&&hw.gpuLoad==0&&hw.gpuMemory.used==200&&std::string(hw.gpuName.data())==nvidia.name&&restarted.peak()==5);pass("new YMCC process selects the idle discrete card with coherent fields before a busy iGPU");
 StickySelection tie;rows=fields(1,50,3200,100,91,512,512,1.2);append(rows,fields(2,50,300,0,30,200,16184,.6));hw=parse({amd,nvidia},rows);hw.useGpu(tie.select(hw.gpuReadings,true));assert(std::string(hw.gpuName.data())==nvidia.name);hw=parse({amd},fields(1,50,3200,100,91,512,512,1.2));hw.useGpu(tie.select(hw.gpuReadings,true));assert(hw.gpuSelectedPresent&&std::string(hw.gpuName.data())==amd.name&&hw.gpuClockMhz==3200&&hw.gpuLoad==100&&hw.gpuMemory.used==512);pass("equal power prefers discrete, then uses fresh integrated values when alone");
 rows={{2,"GPU Power Limit","W",1800},{2,"GPU Power","%",99},{2,"GPU Power","W",std::numeric_limits<double>::quiet_NaN()},{2,"GPU Power","W",-1},{2,"GPU Core Clock","MHz",900},{2,"GPU ASIC Power","W",80},{2,"GPU Chip Power","W",300},{2,"GPU Memory Clock","MHz",8000},{2,"GPU Memory Junction Temperature","C",105},{2,"GPU Temperature","C",60},{2,"GPU Power","W",90},{2,"GPU Core Load","%",101},{2,"GPU D3D Usage","%",25},{2,"GPU Core Voltage","mV",850}};
 hw=parse({nvidia},rows);assert(hw.gpuPowerW==90&&hw.gpuClockMhz==900&&hw.gpuTempC==60&&hw.gpuLoad==25&&hw.gpuVoltageV==.85);pass("current only; rated/limit/percent/NaN/negative excluded, board before ASIC/chip, temperature is core not memory");
 hw=parse({amd,nvidia},{{1,"GPU Memory Allocated","MB",1000},{1,"GPU Memory Available","MB",1000},{2,"GPU Memory Allocated","MB",6000},{2,"GPU Memory Available","MB",10384}});assert(hw.gpuMemory.total==16384&&std::string(hw.gpuName.data())==nvidia.name);pass("no valid power yet: coherent explicit dGPU fallback, not cross-card capacity fusion");
 hw=select(parse({replug},{{20,"GPU Power","W",3},{20,"GPU Core Load","%",15},{20,"GPU Memory Usage","%",50},{20,"GPU Memory Allocated","MB",8192},{20,"GPU Memory Available","MB",8192}}));assert(hw.gpuLoad==15&&hw.gpuMemory.load==50&&hw.gpuMemory.used==8192&&hw.gpuMemory.total==16384);pass("GPU core utilization and VRAM percentage are distinct same-device fields");
 std::vector<Group>many;rows.clear();for(uint32_t i=0;i<70;++i){many.push_back({i,100+i,1,"GPU [#"+std::to_string(i)+"]: bounded-device"});rows.push_back({i,"GPU Power","W",double(i+1)});}hw=parse(many,rows);assert(hw.gpuReadings.size()==64&&hw.gpuPowerW==64);pass("candidate storage bounded at 64, no growth or row-label allocations");
 for(const std::string& unit:{std::string("C"),std::string("\xc2\xb0" "C"),std::string("\xb0" "C"),std::string("\xe2\x84\x83"),std::string("\xa1\xe6")}){auto temperature=parse({nvidia},{{2,"GPU Temperature",unit,63}});assert(temperature.gpuTempC==63);}assert(parse({nvidia},{{2,"GPU Temperature","rpm",63},{2,"GPU Power","W",5}}).gpuTempC<0);pass("C/UTF8 degree-C/ANSI degree-C/UTF8 Celsius/GBK Celsius units accepted; invalid unit rejected");
 // A trailing 0x81 is incomplete in each supported legacy code page.
 const Group malformedLabel{2,202,42,"dGPU [#0]: NVIDIA \x81"};
 for (UINT page : {932u, 936u, 949u, 950u}) {
     wchar_t wide[128];
     assert(ymcc::monitorhwtext::decode(malformedLabel.name, wide, page) == 0);
 }
 const auto labelRows = fields(2,5,300,0,30,200,16184,.6);
 hw = parse({malformedLabel}, labelRows);
 assert(std::string(hw.gpuName.data()) == malformedLabel.name);
 p = top(hw);
 assert(p["gpuPowerW"] == 5 && p["gpuName"].is_null());
 pass("undecodable device label publishes null and preserves GPU power");

 const Group utf8Label{2,202,42,"dGPU [#0]: NVIDIA \xe9\xa1\xaf\xe7\xa4\xba"};
 p = top(parse({utf8Label}, labelRows));
 assert(p["gpuPowerW"] == 5 && p["gpuName"] == utf8Label.name);
 pass("valid UTF-8 device label and GPU power survive publication");
 json live={{"attempted",argc>2&&std::string(argv[2])=="--live"},{"available",false}};
 if(live["attempted"]==true){NativeMonitorHw now;if(monitorReadHWiNFO(now)){live["available"]=true;live["producerPollTime"]=now.producerPollTime;live["cards"]=json::array();for(size_t i=0;i<now.gpuReadings.size();++i){const auto&d=now.gpuReadings.at(i);live["cards"].push_back({{"sensorIndex",d.sensorIndex},{"sensorId",d.key.id},{"instance",d.key.instance},{"name",d.key.name.data()},{"powerW",d.power},{"clockMhz",d.clock},{"usagePct",d.load},{"tempC",d.temperature},{"usedMb",d.memory.used},{"voltageV",d.voltage.volts}});}StickySelection oneShot;now.useGpu(oneShot.select(now.gpuReadings,true));now.gpuPinned=oneShot.pinned();FILETIME ft{};GetSystemTimeAsFileTime(&ft);ULARGE_INTEGER u{};u.LowPart=ft.dwLowDateTime;u.HighPart=ft.dwHighDateTime;const auto currentMs=static_cast<long long>((u.QuadPart-116444736000000000ULL)/10000ULL);const auto producerMs=now.producerPollTime*1000ULL;const auto age=static_cast<unsigned long long>(currentMs)>producerMs?static_cast<unsigned long long>(currentMs)-producerMs:0;MonitorFreshnessState proof;const bool healthy=monitorHwHealthyVerdict(true,now.sharedOk,now.producerPollTime,!monitorFreshnessTick(proof,now.producerPollTime,now.producerPeriodMs,GetTickCount64(),age));live["fresh"]=healthy;live["producerAgeMs"]=age;live["top"]=top(now,healthy,currentMs);}}
 json report={{"ok",true},{"cases",results},{"frames",frames},{"live",live},{"scope","Production native parser/publisher and process selector with synthetic sequences. Optional one-shot production-reader diagnostic only, no install/game/stress or permanent new reader."}};std::ofstream(argv[1])<<report.dump(2);std::cout<<json({{"ok",true},{"cases",results.size()},{"liveAvailable",live["available"]},{"live",live}}).dump(2)<<"\n";
}
`;
publishFixture({
  variable: 'YMCC_MONITOR_GPU_OUT', name: 'gpu', stem: 'gpu-publication', executable: 'gpu-publication',
  receipt: 'NATIVE-GPU-RESULT.json', consumer: 'monitor_gpu_consumer_selftest.mjs',
  cpp: [header, clock, structure, parser, publisher, tests].join('\n'),
  live: process.env.YMCC_MONITOR_GPU_LIVE === '1',
});
