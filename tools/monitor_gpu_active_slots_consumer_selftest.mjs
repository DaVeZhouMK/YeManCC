// Real unified facade/model and existing protocols; no IPC, files or timers.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {resolveHwinfoInput,withMonitorModelOutput,importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),task=path.resolve(process.env.YMCC_GPU_ACTIVE_INPUT||process.env.YMCC_GPU_ACTIVE_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/gpu-active-slots-20261016'),{build}=createRequire(root+'/package.json')('esbuild');
export async function checkSlotConsumer(current,reference){
const copy=r=>r&&({...r,cases:{...r.cases}});
const before=copy(reference),after=copy(current);
const mocks={'./ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("no IO")};export const on=()=>()=>{};','./api':'export const fs={};export const windowApi={};','./monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'};
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:['monitorData','monitorHudModel','monitorHudFreshness','desktopHudProtocol','monitorHudProtocol'].map(n=>'export * from '+JSON.stringify('./src/bridge/'+n+'.ts')+';').join('\n')},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-io',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});
const m=await importMonitorBundle(bundle,'gpu-active-slots'),now=1700000000000,checks=[];
const noIO=()=>{throw Error('unexpected IO or timer')};const view=(top,at=now)=>{const hub=m.createMonitorDataHub({now:()=>at,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer(){}}),v=hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,collectedAt:at,topActive:true,fpsActive:false,hwDown:top.hwDown,top:JSON.stringify(top),fps:null});assert(v);return v;};
const prefs=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}}),data=(top,at=now)=>m.hudFromUniformSnapshot(view(top,at),at);function check(name,fn){fn();checks.push(name);}
for(const [name,top]of Object.entries(after.cases))check(name+' is checked through the unified model and both output protocols',()=>{const d=data(top);if(before)assert.deepEqual(d,data(before.cases[name]));const desktop=m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'active-slots-token',seq:1,expiresAt:now+6000,show:true,preferences:prefs,data:d},1,'active-slots-token',now,0),other=m.admitHudFrame({type:'hud',protocol:1,runId:'b'.repeat(32),session:'active-slots-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences:prefs,data:d},'b'.repeat(32),now,0);assert(desktop&&other);assert.deepEqual(desktop.data,m.boundedHudData(d));assert.deepEqual(other.data,m.boundedHudData(d));});
check('cached GPU values still expire at their original source deadline',()=>{const d=data(after.cases['cache-hit']),end=d.freshUntil.hardware;assert(end>now);const expired=m.ageHudData(d,end);for(const k of ['gpuPower','gpuClock','gpuTemp','gpuUsage','vramUsed','vramTotal','vramUsage'])assert.equal(expired.values[k],null);});
if(!before)check('fresh integrated fallback publishes its own power',()=>assert.equal(data(after.cases['fresh-integrated']).values.gpuPower,7));
check('missing GPU without qualified fallback clears measurements',()=>{const d=data(after.cases.unplugged);for(const k of ['gpuPower','gpuClock','gpuTemp','gpuUsage','vramUsed','vramTotal','vramUsage'])assert.equal(d.values[k],null);});
return {ok:true,checks:checks.length,cases:checks,historicalComparison:!!before,hardwareReads:false,newTimers:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const current=process.argv[2]==='--current-only';
 assert(process.argv.length===(current?3:2),'Use [--current-only]');
 const load=side=>JSON.parse(fs.readFileSync(resolveHwinfoInput(path.join(task,'native',side+'.json'))));
 const after=load('after'),before=current?null:load('before');
 await withMonitorModelOutput(process.env.YMCC_GPU_ACTIVE_CONSUMER_OUT,'gpu-active-slots',async out=>{
  const result=await checkSlotConsumer(after,before);
  if(out)fs.writeFileSync(path.join(out,'CONSUMER-RESULT.json'),monitorReportJson(result),{flag:'wx'});
  console.log(JSON.stringify({ok:true,checks:result.checks,historicalComparison:!!before}));
 });
}
