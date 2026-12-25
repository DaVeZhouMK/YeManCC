// Extract production serializer + exercise actual passive receipt cache. No device/Host process I/O.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
const root = process.cwd();
const requested = process.env.YMCC_MONITOR_FAN_OUT;
if (!requested) throw Error('Set YMCC_MONITOR_FAN_OUT to a private fan fixture directory');
const out = path.resolve(requested);
const workspace = 'G:/YeManCC-Work';
const relative = path.relative(workspace, out);
if (!relative || path.isAbsolute(relative) || relative.split(path.sep).includes('..') || /[%!"]/.test(out))
  throw Error('Fan fixture requires a plain workspace directory');
if (path.relative(fs.realpathSync.native(out), out) || fs.readdirSync(out).length)
  throw Error('Fan fixture requires an empty, non-redirected directory');
const s = fs.readFileSync('native/main.cpp','utf8');
const extract = (start, end) => {
  const i = s.indexOf(start), j = s.indexOf(end, i);
  if (i < 0 || j <= i) throw Error('Missing native fan boundary: ' + start);
  return s.slice(i, j + end.length);
};
const structure = extract('struct NativeMonitorHw {', '\n};');
const publisher = extract('static std::string nativeMonitorTopPayloadText(', '\n}');
const r = root.replaceAll('\\', '/');
const header=`#include <windows.h>\n#include <cassert>\n#include <fstream>\n#include <iostream>\n#include <thread>\n#include <vector>\n#include "${r}/native/monitor_fan_receipt.h"\n#include "${r}/native/monitor_memory_network.h"\n#include "${r}/native/monitor_gpu_selection.h"\n#include "${r}/native/monitor_filesystem_rates.h"\n#include "${r}/native/monitor_battery_energy.h"\n#include "${r}/native/monitor_rtss_global.h"\n#include "${r}/native/monitor_freshness.h"\n#include "${r}/native/monitor_voltage.h"\n#include "${r}/native/monitor_hw_text.h"\n#include "${r}/native/monitor_low_slots.h"\n#include "${r}/native/monitor_frame_time.h"\n#include "${r}/native/monitor_presented_target.h"\n#include "${r}/native/monitor_game_rates.h"\nusing json=nlohmann::json;\n`;
const tests=String.raw`
int main(int argc,char** argv){assert(argc==2);json cases=json::array();const long long now=1700000000000LL;NativeMonitorHw hw;
 auto reply=[&](double percent,long long ts){return json{{"ok",true},{"monitorFan",{{"enabled",true},{"percent",percent},{"sampledAt",ts},{"source","ymcc-fan-target"}}}};};
 auto check=[&](const char* name,const ymcc::monitorfan::Receipt& fan,int expected){auto top=json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,0,false,json::array(),0,{},0,0,{},{},fan));assert(top["fanSpeedValid"]==(expected>=0));assert(top["fanEnabled"]==(expected>=0));assert(top["fanSpeedPercent"]==(expected>=0?json(expected):json(nullptr)));assert(top["fanSpeedTs"]==(expected>=0?json(fan.ts):json(0)));cases.push_back({{"name",name},{"top",top},{"expected",expected}});};
 ymcc::monitorfan::Cache c;
 check("disabled-not-zero",c.sample(now),-1);
 for(const int p:{0,85,100}){c.observe(c.epoch(),200,reply(p,now-1000),now);check(p==0?"enabled-zero":p==85?"enabled-85":"enabled-100",c.sample(now),p);}
 c.observe(c.epoch(),200,reply(85,now-1000),now);check("repeat-does-not-refresh-producer-time",c.sample(now+5000),-1);
 c.observe(c.epoch(),200,reply(85,now),now);auto old=c.epoch();c.invalidate();c.observe(old,200,reply(99,now+1),now+1);check("delayed-pre-close-response-cannot-resurrect",c.sample(now+1),-1);
 for(const char* mutation:{"/api/disable","/api/preset","/api/suspend","/api/close","/api/restore","/api/cancel-control-intent"})assert(ymcc::monitorfan::isMutation(mutation));
 for(int i=0;i<11;++i){auto v=reply(85,now);switch(i){case 0:v["monitorFan"]["enabled"]=false;break;case 1:v["monitorFan"]["percent"]=nullptr;break;case 2:v["monitorFan"]["percent"]=4500;break;case 3:v["monitorFan"]["percent"]=-1;break;case 4:v["monitorFan"]["percent"]="85";break;case 5:v["monitorFan"]["source"]="hwinfo-rpm";break;case 6:v["monitorFan"]["sampledAt"]=now+1;break;case 7:v["monitorFan"]["sampledAt"]=now-6000;break;case 8:v["monitorFan"]["sampledAt"]=double(now)+.5;break;case 9:v["ok"]=false;break;case 10:v["monitorFan"]["enabled"]="true";break;}c.observe(c.epoch(),200,reply(85,now),now);c.observe(c.epoch(),200,v,now);check(("invalid-"+std::to_string(i)).c_str(),c.sample(now),-1);}
 c.observe(c.epoch(),200,reply(85,now),now);c.observe(c.epoch(),503,json{{"ok",false}},now);check("unreachable-invalidates-existing-target",c.sample(now),-1);
 c.observe(c.epoch(),200,reply(85,now),now);c.observe(c.epoch(),200,json{{"ok",true},{"state",{{"state","Ready"},{"currentDutyPercent",42}}}},now);assert(c.sample(now).percent==85); // Legacy raw fields never substitute for explicit target receipt.
 c.invalidate();c.observe(c.epoch(),200,json{{"ok",true},{"state",{{"state","Ready"},{"currentDutyPercent",42}}}},now);check("legacy-host-no-fake-curve-or-rpm-fallback",c.sample(now),-1);
 const auto generation=c.epoch();c.observe(generation,200,reply(85,now),now);c.observe(generation,200,reply(20,now-1000),now);check("out-of-order-target-receipt-does-not-regress",c.sample(now),85);
 std::atomic<bool> stop{false};std::thread writer([&]{while(!stop.load()){c.observe(c.epoch(),200,reply(85,now),now);}});for(int i=0;i<100000;++i){const auto v=c.sample(now);assert(!v.valid||(v.percent==85&&v.ts==now));}stop=true;writer.join();
 auto nested=reply(85,now);nested["state"]={{"monitorFan",nested["monitorFan"]}};nested.erase("monitorFan");c.observe(c.epoch(),200,nested,now);check("existing-state-response-same-contract",c.sample(now),85);
 std::ofstream(argv[1])<<cases.dump();std::cout<<"Fan passive cache + actual top publisher PASS: "<<cases.size()<<" scenarios; 100000 concurrent bounded memory reads\n";
}
`;
fs.writeFileSync(path.join(out,'fan-publication.cpp'),header+structure+'\n'+publisher+'\n'+tests);fs.writeFileSync(path.join(out,'FAN-SOURCE-PIN.json'),JSON.stringify({publisher:crypto.createHash('sha256').update(publisher).digest('hex'),cache:crypto.createHash('sha256').update(fs.readFileSync('native/monitor_fan_receipt.h')).digest('hex'),syntheticDataOnly:true},null,2));fs.writeFileSync(path.join(out,'build-fan-test.cmd'),`@echo off\r\ncall "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 "${out}/fan-publication.cpp" /Fo"${out}/fan-publication.obj" /Fe"${out}/fan-publication.exe"\r\nif errorlevel 1 exit /b 1\r\n"${out}/fan-publication.exe" "${out}/NATIVE-FAN-PAYLOADS.json"\r\nexit /b %errorlevel%\r\n`);
