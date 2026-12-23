// Actual native parser and JSON constructor, extracted without substitutions.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {publicationParts, publishFixture} from './fixtures/monitor_native_publication.mjs';

const r = process.cwd().replaceAll('\\','/');
const {structure, parser, publisher} = publicationParts(fs.readFileSync('native/main.cpp', 'utf8'));
const header=`#include <windows.h>\n#include <cassert>\n#include <cstring>\n#include <fstream>\n#include <iostream>\n#include <limits>\n#include <vector>\n#include "${r}/deps/json/json.hpp"\n#include "${r}/native/monitor_freshness.h"\n#include "${r}/native/monitor_frame_time.h"\n#include "${r}/native/monitor_game_rates.h"\n#include "${r}/native/monitor_parse_reuse.h"\n#include "${r}/native/monitor_low_slots.h"\n#include "${r}/native/monitor_text_fold.h"\n#include "${r}/native/monitor_voltage.h"\n#include "${r}/native/monitor_fan_receipt.h"\n#include "${r}/native/monitor_memory_network.h"\n#include "${r}/native/monitor_gpu_selection.h"\n#include "${r}/native/monitor_filesystem_rates.h"\n#include "${r}/native/monitor_battery_energy.h"\n#include "${r}/native/monitor_rtss_global.h"\n#include "${r}/native/monitor_hw_text.h"\n#include "${r}/native/monitor_presented_target.h"\nusing json=nlohmann::json;\nstatic void monitorTestBarrierPause(int) {}\n`;
const tests=String.raw`
struct Row {const char* label;const char* unit;double value;double maximum=2.5,average=1.5;};
template<class T> void put(std::vector<BYTE>& b,size_t off,T v){std::memcpy(b.data()+off,&v,sizeof(v));}
std::vector<BYTE> buffer(const std::vector<Row>& rows){std::vector<BYTE> b(64+316*rows.size());put(b,0,uint32_t{0x53695748});put(b,4,uint32_t{2});put(b,8,uint32_t{1});put(b,12,1700000000ULL);put(b,20,uint32_t{48});put(b,24,uint32_t{268});put(b,28,uint32_t{0});put(b,32,uint32_t{64});put(b,36,uint32_t{316});put(b,40,uint32_t(rows.size()));put(b,44,uint32_t{1000});for(size_t i=0;i<rows.size();i++){const auto& r=rows[i];size_t off=64+i*316;std::memcpy(b.data()+off+12,r.label,std::strlen(r.label));std::memcpy(b.data()+off+268,r.unit,std::strlen(r.unit));put(b,off+284,r.value);put(b,off+300,r.maximum);put(b,off+308,r.average);}return b;}
int main(int argc,char** argv){assert(argc==2);json cases=json::array();
 auto check=[&](const char* name,std::vector<Row> rows,double cpu,double gpu,bool healthy=true){auto b=buffer(rows);NativeMonitorHw hw;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),hw,unstable));assert(!unstable);assert(hw.cpuVoltageV==cpu&&hw.gpuVoltageV==gpu);auto top=json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,1700000000000LL,healthy));assert(top["cpuVoltageV"]==(healthy&&cpu>=.05?json(cpu):json(nullptr)));assert(top["gpuVoltageV"]==(healthy&&gpu>=.05?json(gpu):json(nullptr)));cases.push_back({{"name",name},{"top",top},{"cpu",healthy?cpu:-1},{"gpu",healthy?gpu:-1}});};
 check("measured-not-VID",{{"Core VIDs","V",1.5},{"CPU Core Voltage (SVI2 TFN)","V",1.155},{"GPU Core Voltage","V",.875}},1.155,.875);
 check("priority-not-largest-VID",{{"Vcore","V",1.6},{"CPU Core Voltage","V",1.2},{"CPU VDDCR_VDD Voltage (SVI3 TFN)","V",.95},{"Core VID","V",1.8}},.95,-1);
 check("millivolts",{{"CPU Core Voltage","mV",1155},{"GPU Core Voltage","mV",875}},1.155,.875);
 check("case-insensitive",{{"cPu CoRe VoLtAgE (sVi3 tFn)","v",1.1},{"GPU ASIC Voltage","V",.8}},1.1,.8);
 check("exclude-SoC-memory-12V-battery-VID",{{"CPU VDDCR_SOC Voltage (SVI3 TFN)","V",1.1},{"GPU Memory Voltage","V",1.2},{"Battery Voltage","V",12},{"CPU VID","V",1.3},{"GPU VID","V",1.4}},-1,-1);
 check("invalid-reading-no-average-fallback",{{"CPU Core Voltage","V",std::numeric_limits<double>::quiet_NaN()},{"GPU Core Voltage","V",std::numeric_limits<double>::infinity()}},-1,-1);
 check("invalid-unit-or-zero-or-rail-range",{{"CPU Core Voltage","W",1.1},{"GPU Core Voltage","V",0},{"Vcore","V",12}},-1,-1);
 check("same-priority-highest-measured-rail",{{"CPU Core Voltage","V",1.1},{"CPU Core Voltage","V",1.2},{"GPU Core Voltage","V",.8},{"GPU Core Voltage","V",.9}},1.2,.9);
 check("stale-HWiNFO-cannot-publish-voltage",{{"CPU Core Voltage","V",1.155},{"GPU Core Voltage","V",.875}},1.155,.875,false);
 std::ofstream(argv[1])<<cases.dump();std::cout<<"Native voltage parser/publication PASS: "<<cases.size()<<" scenarios\n";
}
`;
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
publishFixture({
  variable: 'YMCC_MONITOR_CPU_ROBUST_OUT', name: 'voltage', stem: 'native-voltage',
  executable: 'native-voltage-test', receipt: 'NATIVE-VOLTAGE-PAYLOADS.json',
  consumer: 'monitor_cpu_robustness_selftest.mjs',
  cpp: [header, structure, parser, publisher, tests].join('\n'),
  pin: {file:'VOLTAGE-SOURCE-PIN.json', data:{
    parser:hash(parser), publisher:hash(publisher), source:path.resolve('native/main.cpp'),
    scope:'Unmodified production parser and serializer; synthetic mapped HWiNFO rows, no live mapping',
  }},
});
