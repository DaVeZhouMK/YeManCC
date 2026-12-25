// Extract the actual sole publisher constructor, never hand-copy a payload fixture.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {fileURLToPath} from 'node:url';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {withHwinfoFixtureOutput,withFreshFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
const root=path.resolve(import.meta.dirname,'..');
import {fixtureOutputDirectory} from './boot_modes_fixture/harness.mjs';
export function publishBatteryFixtures(directory,tracker=trackChild()){
const out=fixtureOutputDirectory(directory);
assert.equal(path.relative(root,process.cwd()),'');
assert.deepEqual(fs.readdirSync(out),[]);
const source = fs.readFileSync('native/main.cpp', 'utf8');
const structure = source.match(/^struct NativeMonitorHw \{\r?\n[\s\S]*?^\};(?=\r?$)/m)?.[0];
const constructor = source.match(/^static std::string nativeMonitorTopPayloadText\([\s\S]*?^\}(?=\r?$)/m)?.[0];
if (!structure || !constructor || !constructor.includes('return topTextBuffer.encode(topJson, publishText);')) {
  throw new Error('Native monitor publisher definition could not be extracted');
}
const header=`#define NOMINMAX\n#include <windows.h>\n#include <string>\n#include <fstream>\n#include <iostream>\n#include <cmath>\n#include <cassert>\n#include "${root.replaceAll('\\','/')}/deps/json/json.hpp"\n#include "${root.replaceAll('\\','/')}/native/monitor_battery_energy.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_rtss_global.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_voltage.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_gpu_selection.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_fan_receipt.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_memory_network.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_filesystem_rates.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_freshness.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_presented_target.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_game_rates.h"\n#include "${root.replaceAll('\\','/')}/native/monitor_hw_text.h"\nusing json=nlohmann::json;\n`;
const tests=`
int main(int argc,char** argv){
 assert(argc==4); NativeMonitorHw hw; hw.packagePower=15.5; hw.tempC=61; hw.chargeW=-8;
 const auto frozen=nativeMonitorTopPayloadText(hw,false,true,75,-1,12,1758350000000LL,false);
 std::ofstream(argv[1])<<frozen;const auto old=json::parse(frozen);
 assert(old["ts"]==1758350000000LL&&old["hwDown"]==true&&old["batteryPowerValid"]==false);
 const auto power=ymcc::monitorbattery::Power{true,true,-24,30000,"energy-delta"};
 const auto fresh=json::parse(nativeMonitorTopPayloadText(hw,false,true,75,-1,12,1758350000000LL,false,json::array(),0,power,1700000000000LL,1700000000000LL));
 assert(fresh["chargeW"]==-24&&fresh["batteryPowerValid"]==true&&fresh["batteryPowerEstimated"]==true);
 assert(fresh["batteryPowerWindowMs"]==30000&&fresh["batteryStatusTs"]==1700000000000LL&&fresh["batteryPowerTs"]==1700000000000LL);
 const auto desktop=json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,12,1700000000000LL,true));assert(desktop["batteryStatusTs"]==0&&desktop["batteryPowerValid"]==false);
 json bad=json::array();
 for(int i=0;i<3;++i){const auto ts=monitorDisplayTimestampMs(i!=0,i!=0,i==2?501:0,i!=2,1758350010000LL,1758350000000LL);bad.push_back({{"ts",ts},{"text",nativeMonitorTopPayloadText(hw,false,true,75,-1,12,ts,false)}});}
 std::ofstream(argv[2])<<bad.dump();
 json chain=json::array();
 auto chainCase=[&](const char* name,const ymcc::monitorbattery::Power& p,const ymcc::monitorbattery::EnergyReading& energy,bool ac,bool hasBattery,int percent,bool charging){
   const auto time=ymcc::monitorbattery::remainingTime(p,energy,hasBattery&&percent>=0&&percent<=100,true,ac,charging);
   chain.push_back({{"name",name},{"top",json::parse(nativeMonitorTopPayloadText(hw,ac,hasBattery,percent,time.minutes,12,1700000000000LL,false,json::array(),0,p,1700000000000LL,1700000000000LL,time))}});
 };
 ymcc::monitorbattery::PackagePowerModel model;
 const auto modeled=model.update({1000,true,true,false,false,true,30});
 chainCase("model",modeled,{true,false,60000},false,true,75,false);
 chainCase("real",ymcc::monitorbattery::measured(-24,"windows-rate"),{true,false,60000},false,true,75,false);
 chainCase("no-capacity",modeled,{},false,true,75,false);
 chainCase("percentage-with-reported-full-capacity",modeled,ymcc::monitorbattery::remainingEnergy(-1,80000,75),false,true,75,false);
 chainCase("no-battery-stale-power",modeled,{true,false,50000},false,false,-1,false);
 chainCase("unknown-percent",modeled,{true,false,50000},false,true,-1,false);
 chainCase("charging",ymcc::monitorbattery::measured(24,"windows-rate"),{true,false,50000},true,true,75,true);
 chainCase("empty",modeled,{true,false,0},false,true,0,false);
 assert(chain[0]["top"]["chargeW"]==-57&&chain[0]["top"]["remainMin"]==63&&chain[0]["top"]["batteryTimeEstimated"]==true);
 assert(chain[1]["top"]["chargeW"]==-24&&chain[1]["top"]["remainMin"]==150&&chain[1]["top"]["batteryPowerEstimated"]==false);
 assert(chain[2]["top"]["remainMin"]==-1&&chain[2]["top"]["batteryTimeValid"]==false);
 assert(chain[3]["top"]["remainMin"]==63&&chain[3]["top"]["batteryTimeValid"]==true);
 assert(chain[4]["top"]["chargeW"]==0&&chain[4]["top"]["batteryPowerValid"]==false&&chain[4]["top"]["batteryTimeValid"]==false);
 assert(chain[5]["top"]["batteryPowerValid"]==false);
 assert(chain[6]["top"]["remainMin"]==-1&&chain[6]["top"]["batteryTimeValid"]==false);
 assert(chain[7]["top"]["remainMin"]==0&&chain[7]["top"]["batteryTimeValid"]==true);
 std::ofstream(argv[3])<<chain.dump();
 std::cout<<"Actual sole publisher payload assertions PASS; frozen regression fixture generated\\n";
}
`;
fs.writeFileSync(path.join(out,'publisher-selftest.cpp'),header+structure+'\n'+constructor+tests, { flag: 'wx' });
fs.writeFileSync(path.join(out,'publisher-source-pin.json'),JSON.stringify({file:path.resolve('native/main.cpp'),constructorSha256:crypto.createHash('sha256').update(constructor).digest('hex'),structureSha256:crypto.createHash('sha256').update(structure).digest('hex'),scope:'extracted unchanged production constructor, synthetic arguments, no live battery'},null,2), { flag: 'wx' });
const {vc,env}=monitorWorkspaceMsvc(out);
function run(exe,args){
 const r=tracker.run(exe,args,{cwd:out,env,windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:2*1024*1024});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error((r.stdout+r.stderr).slice(-1800)||'Battery publisher failed: '+r.status);
}
run(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/W4','/DUNICODE','/D_UNICODE','publisher-selftest.cpp','/Fopublisher.obj','/Fepublisher.exe']);
const build=pinMonitorBuild(out,'publisher');
build.releaseObject();
const outputs=['frozen-top-payload.json','bad-states-top-payloads.json','runtime-chain.json'].map(name=>path.join(out,name));
run(path.join(out,'publisher.exe'),outputs);
const [snapshot,bad,chain]=outputs.map(file=>JSON.parse(fs.readFileSync(file,'utf8')));
assert.equal(snapshot.batteryPowerValid,false);
assert.equal(bad.length,3);
assert.equal(chain.length,8);
assert.equal(new Set(chain.map(row=>row.name)).size,8);
assert.equal(fs.readFileSync('native/main.cpp','utf8'),source,'Monitor publisher changed during replay');
build.retire(false);
return chain;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2,'Use YMCC_BATTERY_TEST_OUT for a fresh Sim directory');
 const out=process.env.YMCC_BATTERY_TEST_OUT;
 const tracker=trackChild();
 const run=dir=>console.log('Battery publisher PASS: '+publishBatteryFixtures(dir,tracker).length+' runtime cases');
 if(out)await withFreshFixtureOutput(path.resolve(out),run,{boundedOutput:true});
 else await withHwinfoFixtureOutput(null,'battery-publisher',run,{retainScratch:tracker.pending});
}
