import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await withMonitorModelOutput(null,'cpu-alerts',()=>build({stdin:{resolveDir:process.cwd(),contents:`
export {normalizeMonitorOutput,setCpuAlert} from './src/bridge/monitorHudModel';
export {createCpuAlerts} from './src/bridge/monitorCpuAlerts';`},bundle:true,platform:'node',format:'cjs',write:false}));
const mod={exports:{}};
new Function('module',outputFiles[0].text)(mod);
const {normalizeMonitorOutput,setCpuAlert,createCpuAlerts}=mod.exports;
for(const limit of [80,85,90,95,100]){
 const p=normalizeMonitorOutput({popupEnabled:false});
 const events=[], gate=createCpuAlerts(event=>!!events.push(event));
 assert.equal(gate.configure(p),false);
 setCpuAlert(p,'cpuTemperatureAlert',true,limit);
 assert.equal(p.popupEnabled,true);
 assert.equal(gate.configure(normalizeMonitorOutput(JSON.parse(JSON.stringify(p)))),true);
 let now=100000;
 const sample=(tempC,flag=0,options={})=>gate.sample({top:{tempC,thermalThrottleMax:1,ts:now,thermalThrottleNow:flag,...options}},now);
 sample(limit-1,1);sample(limit,0,{ts:1});sample(limit,0,{hwDown:true});sample(limit,0,{cpuTempValid:false});
 assert.equal(events.length,0);
 sample(limit);sample(limit+2);now+=31000;
 sample(0);sample(limit-2);sample(limit);
 assert.equal(events.length,1);
 sample(limit-3);sample(limit);
 assert.equal(events.length,2);
 p.popupEnabled=false;
 assert.equal(gate.configure(p),false);
 sample(limit,1);assert.equal(events.length,2);
 setCpuAlert(p,'cpuThrottleAlert',true);
 assert.equal(p.popupEnabled,true);
 gate.configure(p);sample(limit,3);
 assert.equal(events.length,3);
 assert.match(events[2].message,/降频/);
 sample(limit-4,0);sample(limit,1);
 assert.equal(events.length,3);
}
for(const flag of [1,2,3]){
 const events=[], gate=createCpuAlerts(event=>!!events.push(event));
 gate.configure(normalizeMonitorOutput({cpuThrottleAlert:true}));
 for(const thermalThrottleNow of [0,-1,undefined,4,flag,flag,-1,flag])
  gate.sample({top:{ts:10000,tempC:96,thermalThrottleMax:1,thermalThrottleNow}},10000);
 assert.equal(events.length,1);
 assert.equal(events[0].title.includes('外部'),flag===2);
}
console.log('CPU alert limits, persistence, popup linkage, stale/invalid data, hysteresis, history and flags passed');
