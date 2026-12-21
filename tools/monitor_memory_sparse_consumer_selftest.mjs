// Real production hub/model/protocols consuming the native sparse-row fixtures.
// Virtual clock and inert IO; no additional acquisition or application execution.
import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import{createRequire}from'node:module';import {resolveHwinfoOutput,withMonitorModelOutput,importMonitorBundle,readPinnedMonitorJson,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd();
const requested=process.env.YMCC_MEMORY_SPARSE_OUT;
if(requested){
 const file=path.join(resolveHwinfoOutput(requested),'CONSUMER-RESULT.json');
 if(fs.lstatSync(file,{throwIfNoEntry:false}))throw Error('Report already exists: '+file);
}
const input=path.resolve(process.env.YMCC_MEMORY_SPARSE_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/memory-network-sparse-20261016');
const native=readPinnedMonitorJson(path.join(input,'native/after.json'),724599,'e2fe3d4b080af4be83460589e99165e58c7fafc88bf6b1f104510a6643d59ff7');
await withMonitorModelOutput(requested,'memory-sparse-consumer',async out=>{
const {build}=createRequire(root+'/package.json')('esbuild');
const mocks={'./powerLifecycleState':'export const getSharedPowerLifecycle=()=>null,onSharedPowerLifecycle=()=>()=>{},sharedPowerOperationKey=()=>undefined,sharedPowerWriteScope=()=>null;','./ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("no IO")};export const on=()=>()=>{};','./api':'export const fs={};export const windowApi={};','./monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'};
const b=await build({stdin:{resolveDir:root,loader:'ts',contents:['monitorData','monitorHudModel','monitorHudFreshness','desktopHudProtocol','monitorHudProtocol'].map(n=>'export * from '+JSON.stringify('./src/bridge/'+n+'.ts')+';').join('\n')},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-io',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});const m=await importMonitorBundle(b,'memory-sparse-consumer'),now=1700000000000,cases=[];
const noIO=()=>{throw Error('unexpected IO or timer')};const view=(top,at=now)=>{const h=m.createMonitorDataHub({now:()=>at,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer(){}});const v=h.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,collectedAt:at,topActive:true,fpsActive:false,hwDown:top.hwDown,top:JSON.stringify(top),fps:null});assert(v);return v;};
const prefs=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}}),keys=['ramUsed','ramAvailable','ramTotal','ramUsage','netDown','netUp'];
const expected=(p,key)=>{const map={ramUsed:'physicalMemoryUsedMb',ramAvailable:'physicalMemoryAvailableMb',ramTotal:'physicalMemoryTotalMb',ramUsage:'physicalMemoryLoadPct',netDown:'networkDownMBps',netUp:'networkUpMBps'};const v=p[map[key]];return typeof v==='number'?(key.startsWith('ram')&&key!=='ramUsage'?v/1024:v):null;};
function check(name,fn){fn();cases.push(name);}
for(const[name,top]of Object.entries(native.examples))check(name+' reaches both HUD protocols with unchanged values',()=>{
 const d=m.hudFromUniformSnapshot(view(top),now);const desktop=m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'sparse-memory-token',seq:1,expiresAt:now+6000,show:true,preferences:prefs,data:d},1,'sparse-memory-token',now,0),steam=m.admitHudFrame({type:'hud',protocol:1,runId:'a'.repeat(32),session:'sparse-memory-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences:prefs,data:d},'a'.repeat(32),now,0);assert(desktop&&steam);
 for(const data of[d,desktop.data,steam.data])for(const key of keys)assert.equal(data.values[key]??null,expected(top,key));
});
check('high-index zero RAM remains measured, not a missing value',()=>{const d=m.hudFromUniformSnapshot(view(native.examples['high-real-zero']),now);assert.equal(d.values.ramUsed,0);assert.equal(d.values.ramUsage,0);assert.equal(d.values.netDown,0);assert.equal(m.hudMetricAvailable(d,'ramUsageBar'),true);});
check('sparse and recovered values expire at the producer deadline',()=>{for(const name of['high-300','overflow','all-4096-groups']){const top=native.examples[name],d=m.hudFromUniformSnapshot(view(top),now),end=d.freshUntil.hardware;assert(end>now);const before=m.ageHudData(d,end-1),after=m.ageHudData(d,end);for(const key of keys){assert.equal(before.values[key]??null,expected(top,key));assert.equal(after.values[key],null);}const stale=m.hudFromUniformSnapshot(view(top,end),end);for(const key of keys)assert.equal(stale.values[key],undefined);}});
check('HW failure removes sparse readings while independent FileSystem remains usable',()=>{const d=m.hudFromUniformSnapshot(view({...native.examples['overflow'],hwDown:true,fileReadMBps:4,fileWriteMBps:0,fileSystemTs:now,fileSystemSource:'windows-filesystem-disk-activity'}),now);for(const key of keys)assert.equal(d.values[key],undefined);assert.equal(d.values.diskRead,4);assert.equal(d.values.diskWrite,0);});
const result={ok:true,checks:cases.length,cases,noIO:true,hardwareReads:false,newTimers:false};if(out)fs.writeFileSync(path.join(out,'CONSUMER-RESULT.json'),monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify({ok:true,checks:cases.length}));
});
