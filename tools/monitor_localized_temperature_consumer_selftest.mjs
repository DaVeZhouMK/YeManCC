import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {resolveHwinfoInput,withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
import { build } from 'esbuild';

assert.equal(process.argv.length,3,'Use --consumer-only, --replay or supply a native evidence directory');
const root=process.cwd(),selection=process.argv[2];
const synthetic=selection==='--consumer-only';
const sample={ts:200000,hwDown:false,gpuSelectionPresent:true,gpuClockMhz:1200,hasBattery:false};
const {ok,examples}=synthetic?{ok:true,examples:{
 'localized-temperature-top':{...sample,cpuTempValid:true,tempC:56,gpuTempC:51},
 'missing-temperature-top':{...sample,cpuTempValid:false,tempC:0,gpuTempC:null}
}}:selection==='--replay'
 ? (await import('./monitor_gpu_memory_evidence_selftest.mjs')).runGpuMemoryEvidence()
 : JSON.parse(fs.readFileSync(resolveHwinfoInput(path.join(selection,'EVIDENCE-RESULT.json')),'utf8'));
assert.equal(ok,true);
const localized=examples['localized-temperature-top'], missing=examples['missing-temperature-top'];
assert(localized&&missing);
const stubs={
 './ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("unexpected IPC")};export const on=()=>()=>{};',
 './api':'export const fs={};export const windowApi={};',
 './monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};',
};
const bundle=await withMonitorModelOutput(null,'localized-temperature',()=>build({stdin:{resolveDir:root,loader:'ts',contents:['monitorData','monitorHudModel','monitorTopProjection','monitorSnapshotSignals'].map(n=>`export * from './src/bridge/${n}.ts';`).join('\n')},
 bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'offline-monitor',setup(b){
  b.onResolve({filter:/^\./},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:'inert'}:undefined);
  b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:stubs[a.path],loader:'ts'}));
 }}]}));
const m=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
let now=localized.ts, seq=0;
const noIO=()=>{throw Error('unexpected IO or timer');};
const hub=m.createMonitorDataHub({now:()=>now,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer:noIO});
function admit(top){
 const view=hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:++seq,collectedAt:now,
  heartbeatAt:now,hwinfoOkAt:now,topActive:true,fpsActive:false,hwDown:false,top:JSON.stringify({...top,ts:now}),fps:null});
 assert(view);
 const hud=m.hudFromUniformSnapshot(view,now);
 const visible=m.hudVisibleFields({cpuTemp:true,gpuTemp:true,gpuClock:true},hud,true);
 return {hud,visible,top:m.monitorCpuTemperature(m.projectTopMonitorView(view,now))};
}
function expect(top,cpu,gpu){
 const {hud,visible,top:bar}=admit(top);
 assert.equal(bar,cpu);
 assert.equal(hud.values.cpuTemp,cpu);
 assert.equal(hud.values.gpuTemp,gpu);
 assert.equal(visible.cpuTemp,cpu!==null);
 assert.equal(visible.gpuTemp,gpu!==null);
 assert.equal(visible.gpuClock,true);
 assert.equal(top.gpuClockMhz,1200);
 assert.equal(hud.values.gpuClock,1.2);
 if(cpu===null)assert.equal(m.hudValue(hud,'cpuTemp'),'\u2014');
 if(gpu===null)assert.equal(m.hudValue(hud,'gpuTemp'),'\u2014');
}
expect(localized,56,51);
now+=1000;
expect(missing,null,null);
now+=1000;
expect(localized,56,51);
if(synthetic)console.log('Synthetic temperature consumer only: presence, absence and recovery passed; native evidence not tested');
else console.log('Localized native snapshots: HUD and top-bar presence, absence, and recovery passed');
