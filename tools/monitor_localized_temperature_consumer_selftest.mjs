import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root=process.cwd(), out=path.resolve(process.argv[2]);
const {ok,examples}=JSON.parse(fs.readFileSync(path.join(out,'EVIDENCE-RESULT.json'),'utf8'));
assert.equal(ok,true);
const localized=examples['localized-temperature-top'], missing=examples['missing-temperature-top'];
assert(localized&&missing);
const stubs={
 './ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("unexpected IPC")};export const on=()=>()=>{};',
 './api':'export const fs={};export const windowApi={};',
 './monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};',
};
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:['monitorData','monitorHudModel','monitorTopProjection','monitorSnapshotSignals'].map(n=>`export * from './src/bridge/${n}.ts';`).join('\n')},
 bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'offline-monitor',setup(b){
  b.onResolve({filter:/^\./},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:'inert'}:undefined);
  b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:stubs[a.path],loader:'ts'}));
 }}]});
const file=path.join(out,'localized-temperature-consumer.mjs');
fs.writeFileSync(file,bundle.outputFiles[0].text);
const m=await import(pathToFileURL(file));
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
console.log('Localized native snapshots: HUD and top-bar presence, absence, and recovery passed');
