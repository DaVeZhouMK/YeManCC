// Actual unified hub, model and both HUD protocols. No sensor IO or timers.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {withMonitorModelOutput,importMonitorBundle,readPinnedMonitorJson,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';

const root=process.cwd();
const inputDir=process.env.YMCC_NV_UNUSED_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-unused-clock-20261016';
const payload=readPinnedMonitorJson(path.join(inputDir,'DATA-EQUIVALENCE-RESULT.json'),48870,'271754e6c365e67026a03c2b3f5ae868d1632d67eca3ea5d009a00f34c6b1633');
await withMonitorModelOutput(process.env.YMCC_NV_UNUSED_OUT,'unused-clock-consumer',async out=>{
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const sources=['monitorData','monitorHudModel','monitorHudFreshness','desktopHudProtocol','monitorHudProtocol'];
const mocks={'./powerLifecycleState':'export const getSharedPowerLifecycle=()=>null,onSharedPowerLifecycle=()=>()=>{},sharedPowerOperationKey=()=>undefined,sharedPowerWriteScope=()=>null;',
  './ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("Unexpected IPC")};export const on=()=>()=>{};',
  './api':'export const fs={};export const windowApi={};',
  './monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'
};
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:sources.map(n=>'export * from '+JSON.stringify('./src/bridge/'+n+'.ts')+';').join('\n')},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-io',setup(b){
  b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
  b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));
}}]});
const m=await importMonitorBundle(bundle,'unused-clock-consumer');
const raw=payload;
const checks=[],now=1700000000000;
const noIO=()=>{throw Error('Unexpected sensor IO or timer')};
function model(top,at=now){
  const hub=m.createMonitorDataHub({now:()=>at,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer(){}});
  const view=hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,collectedAt:at,topActive:true,fpsActive:false,hwDown:top.hwDown,top:JSON.stringify(top),fps:null});
  assert(view);return m.hudFromUniformSnapshot(view,at,null,false);
}
function check(name,fn){fn();checks.push(name)}
const preferences=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}});
for(const [name,packet]of Object.entries(raw.packets)){
  check(name+' preserves every model value through the sole unified hub',()=>assert.deepEqual(model(packet.before),model(packet.after)));
  check(name+' preserves both output protocols',()=>{
    const data=model(packet.after);
    const desktop=m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'unused-clock-protocol-token',seq:1,expiresAt:now+6000,show:true,preferences,data},1,'unused-clock-protocol-token',now,0);
    const other=m.admitHudFrame({type:'hud',protocol:1,runId:'b'.repeat(32),session:'unused-clock-protocol-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences,data},'b'.repeat(32),now,0);
    assert(desktop&&other);assert.deepEqual(desktop.data,m.boundedHudData(data));assert.deepEqual(other.data,m.boundedHudData(data));
  });
}
check('NVIDIA ordinary readings remain visible at their actual values',()=>{
  const d=model(raw.packets['NVIDIA-5080-standard-data'].after);
  for(const [key,value]of Object.entries({gpuClock:2.475,gpuPower:82,gpuTemp:65,gpuUsage:95,gpuVoltage:1.05,ramUsed:8,ramUsage:25,netDown:12,cpuPower:30}))assert.equal(d.values[key],value,key);
});
check('optional-clock removal cannot refresh expired ordinary readings',()=>{
  const d=model(raw.packets['NVIDIA-5080-standard-data'].after),end=d.freshUntil.hardware;
  assert(end>now);const aged=m.ageHudData(d,end);
  for(const key of ['gpuPower','gpuClock','gpuTemp','gpuUsage','gpuVoltage','ramUsed','ramUsage'])assert.equal(aged.values[key],null,key);
});
check('missing ordinary clock stays unknown through the output model',()=>assert.equal(model(raw.packets['ordinary-clock-missing-not-replaced-by-measured'].after).values.gpuClock,null));
const result={ok:true,checks:checks.length,cases:checks,hardwareReads:false,newTimers:false,actualUnifiedHubAndProtocols:true,sourceSha256:Object.fromEntries(sources.map(n=>[n,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'src/bridge',n+'.ts'))).digest('hex')]))};
if(out)fs.writeFileSync(path.join(out,'CONSUMER-RESULT.json'),monitorReportJson(result,{trailingNewline:true}),{flag:'wx'});
console.log(JSON.stringify({ok:true,checks:checks.length},null,2));
});
