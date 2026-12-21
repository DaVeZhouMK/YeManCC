// Both existing output protocols consume the real cold/repeated source packets.
import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import{createRequire}from'node:module';import {resolveHwinfoOutput,withMonitorModelOutput,importMonitorBundle,readPinnedMonitorJson,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd();
import {pathToFileURL} from 'node:url';
export async function checkParseReuse(native,baseline,requested){
 return await withMonitorModelOutput(requested,'parse-reuse-consumer',async out=>{
const {build}=createRequire(root+'/package.json')('esbuild');const mocks={'./powerLifecycleState':'export const getSharedPowerLifecycle=()=>null,onSharedPowerLifecycle=()=>()=>{},sharedPowerOperationKey=()=>undefined,sharedPowerWriteScope=()=>null;','./ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("no IO")};export const on=()=>()=>{};','./api':'export const fs={};export const windowApi={};','./monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'};
const b=await build({stdin:{resolveDir:root,loader:'ts',contents:['monitorData','monitorHudModel','monitorHudFreshness','desktopHudProtocol','monitorHudProtocol'].map(n=>'export * from '+JSON.stringify('./src/bridge/'+n+'.ts')+';').join('\n')},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-io',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});const m=await importMonitorBundle(b,'parse-reuse-consumer'),now=1700000000000,cases=[];
const noIO=()=>{throw Error('unexpected IO or timer')};const view=(top,at=now)=>{const h=m.createMonitorDataHub({now:()=>at,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer(){}});const v=h.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,collectedAt:at,topActive:true,fpsActive:false,hwDown:top.hwDown,top:JSON.stringify(top),fps:null});assert(v);return v;};const prefs=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}});function check(name,fn){fn();cases.push(name);}
for(const[name,top]of Object.entries(native.cases))check(name+(baseline?' remains equivalent through the sole facade and both HUD protocols':' current packet reaches both HUD protocols'),()=>{const v=view(top),d=m.hudFromUniformSnapshot(v,now);if(baseline)assert.deepEqual(d,m.hudFromUniformSnapshot(view(baseline.cases[name]),now));const desktop=m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'parse-reuse-token',seq:1,expiresAt:now+6000,show:true,preferences:prefs,data:d},1,'parse-reuse-token',now,0),steam=m.admitHudFrame({type:'hud',protocol:1,runId:'a'.repeat(32),session:'parse-reuse-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences:prefs,data:d},'a'.repeat(32),now,0);assert(desktop&&steam);const bounded=m.boundedHudData(d);assert.deepEqual(desktop.data,bounded);assert.deepEqual(steam.data,bounded);});
check('repeated raw values cannot survive producer expiry in the display chain',()=>{const top=native.cases.unchanged,d=m.hudFromUniformSnapshot(view(top),now),end=d.freshUntil.hardware;assert(end>now);const expired=m.ageHudData(d,end);for(const k of['cpuPower','cpuTemp','cpuClock','ramUsed','ramTotal','ramUsage','netDown','netUp'])assert.equal(expired.values[k],null);const repeated=m.hudFromUniformSnapshot(view(top,end),end);assert.equal(repeated.values.cpuPower,undefined);assert.equal(repeated.values.ramUsed,undefined);});
if(!baseline)check('integrated fallback uses its own values and expiry',()=>{
 const d=m.hudFromUniformSnapshot(view(native.cases['unplugged-after-cache']),now);
 assert.equal(d.values.gpuPower,15);
 assert.equal(d.values.vramUsed,14/1024);
 assert.equal(m.ageHudData(d,d.freshUntil.hardware).values.vramUsed,null);
 const noGpu=m.hudFromUniformSnapshot(view({...native.cases['unplugged-after-cache'],gpuSelectionPresent:false}),now);
 assert.equal(noGpu.values.vramUsed,null);
});
else check('removed selected GPU cannot borrow cached AMD memory or create zero',()=>{const d=m.hudFromUniformSnapshot(view(native.cases['unplugged-after-cache']),now);for(const k of['gpuPower','gpuClock','gpuTemp','gpuUsage','vramUsed','vramTotal','vramUsage'])assert.equal(d.values[k],null);});
const result={ok:true,historicalComparison:!!baseline,checks:cases.length,cases,hardwareReads:false,newTimers:false};if(out)fs.writeFileSync(path.join(out,'CONSUMER-RESULT.json'),monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify({ok:true,checks:cases.length}));
return result;
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
const requested=process.env.YMCC_PARSE_REUSE_OUT;
if(requested){
 const file=path.join(resolveHwinfoOutput(requested),'CONSUMER-RESULT.json');
 if(fs.lstatSync(file,{throwIfNoEntry:false}))throw Error('Report already exists: '+file);
}
const input=path.resolve(process.env.YMCC_PARSE_REUSE_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-source-reuse-20261016');
const native=readPinnedMonitorJson(path.join(input,'native/after.json'),50414,'6f1050c976ef454f504ca3b4f6e4c1821406b9abc19522619034f2668eeb99f4');
const baseline=readPinnedMonitorJson(path.join(input,'native/before.json'),50421,'a4577c8cc405e10bbfaffb88f77edc363103b814db546fb22d89217de1ba25fa');
await checkParseReuse(native,baseline,requested);
}
