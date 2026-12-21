// Real unified facade/model and existing protocols; no IPC, files or timers.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {resolveHwinfoInput,withMonitorModelOutput,importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),task=path.resolve(process.env.YMCC_CPU_GATES_INPUT||process.env.YMCC_CPU_GATES_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/cpu-unit-gates-20261016'),{build}=createRequire(root+'/package.json')('esbuild');
import {createHash} from 'node:crypto';
// Only byte-identical archived reports share this layout. The consumer uses
// cases and precedenceCases, never the large native classification corpus.
const archived=new Set([
 '4fec5730fd367dc1217af53626f0022bfd634264e0ec579e8fca36c271e99577',
 'a1cb2bd1d32bc8ed3f20296b61b6325ed35ba169c1002549216c18a47fc8c79c',
 'd718cd89d02b6d1a4b47e91c6b5be9bcf605a8762feadd975e7755099cfa4994',
 '27fcf2bc1ecb953f7be4e2b85f9c1fa0d00462ff9955dc72ed76ec8abbbf11ba'
]);
export function readGateCases(input){
 const file=resolveHwinfoInput(input);
 const fd=fs.openSync(file,'r');
 try{
  const {size}=fs.fstatSync(fd);
  if(size<=1024*1024)return JSON.parse(fs.readFileSync(fd));
  const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(128*1024);
  const edge=64*1024,head=Buffer.alloc(edge),tail=Buffer.alloc(edge);
  let pos=0;
  while(pos<size){
   const n=fs.readSync(fd,buffer,0,Math.min(buffer.length,size-pos),pos);
   assert(n>0,'Truncated gate report');
   hash.update(buffer.subarray(0,n));
   if(pos<edge)buffer.copy(head,pos,0,Math.min(n,edge-pos));
   const start=Math.max(size-edge,pos);
   if(start<pos+n)buffer.copy(tail,start-(size-edge),start-pos,n);
   pos+=n;
  }
  assert.equal(fs.fstatSync(fd).size,size);
  if(!archived.has(hash.digest('hex')))return JSON.parse(fs.readFileSync(fd));
  const end=head.indexOf('\r\n  "checks":');
  const begin=tail.indexOf('\r\n  "precedenceCases":');
  assert(end>0&&begin>0);
  const {cases,precedenceCases}=JSON.parse(head.toString('utf8',0,end)+tail.toString('utf8',begin));
  return {cases,precedenceCases};
 }finally{fs.closeSync(fd)}
}

export async function checkGateConsumer(current,reference){
const copy=r=>r&&({...r,cases:{...r.cases}});
const before=copy(reference),after=copy(current);
const mocks={'./ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("no IO")};export const on=()=>()=>{};','./api':'export const fs={};export const windowApi={};','./monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'};
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:['monitorData','monitorHudModel','monitorHudFreshness','desktopHudProtocol','monitorHudProtocol'].map(n=>'export * from '+JSON.stringify('./src/bridge/'+n+'.ts')+';').join('\n')},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-io',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});
const m=await importMonitorBundle(bundle,'cpu-gates'),now=1700000000000,checks=[];
const noIO=()=>{throw Error('unexpected IO or timer')};const view=(top,at=now)=>{const hub=m.createMonitorDataHub({now:()=>at,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer(){}}),v=hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,collectedAt:at,topActive:true,fpsActive:false,hwDown:top.hwDown,top:JSON.stringify(top),fps:null});assert(v);return v;};
for(const result of [before,after].filter(Boolean))for(const [name,packet]of Object.entries(result.precedenceCases))result.cases["cpu-"+name]=packet.top;
const prefs=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}}),data=(top,at=now)=>m.hudFromUniformSnapshot(view(top,at),at);function check(name,fn){fn();checks.push(name);}
for(const [name,top]of Object.entries(after.cases))check(name+' is checked through the unified model and both output protocols',()=>{const d=data(top);if(before)assert.deepEqual(d,data(before.cases[name]));const desktop=m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'active-slots-token',seq:1,expiresAt:now+6000,show:true,preferences:prefs,data:d},1,'active-slots-token',now,0),other=m.admitHudFrame({type:'hud',protocol:1,runId:'b'.repeat(32),session:'active-slots-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences:prefs,data:d},'b'.repeat(32),now,0);assert(desktop&&other);assert.deepEqual(desktop.data,m.boundedHudData(d));assert.deepEqual(other.data,m.boundedHudData(d));});
check('cached GPU values still expire at their original source deadline',()=>{const d=data(after.cases['cache-hit']),end=d.freshUntil.hardware;assert(end>now);const expired=m.ageHudData(d,end);for(const k of ['gpuPower','gpuClock','gpuTemp','gpuUsage','vramUsed','vramTotal','vramUsage'])assert.equal(expired.values[k],null);});
if(!before)check('fresh integrated fallback publishes its own power',()=>assert.equal(data(after.cases['fresh-integrated']).values.gpuPower,7));
check('missing GPU without qualified fallback clears measurements',()=>{const d=data(after.cases.unplugged);for(const k of ['gpuPower','gpuClock','gpuTemp','gpuUsage','vramUsed','vramTotal','vramUsage'])assert.equal(d.values[k],null);});
check("Tctl remains the effective displayed CPU temperature",()=>{assert.equal(data(after.cases["cpu-temperature-priority"]).values.cpuTemp,70);});
check("out-of-range CPU clock remains unavailable in the consumer",()=>{assert.equal(data(after.cases["cpu-invalid-clock-falls-through"]).values.cpuClock??null,null);});
return {ok:true,checks:checks.length,cases:checks,historicalComparison:!!before,hardwareReads:false,newTimers:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const current=process.argv[2]==='--current-only';
 assert(process.argv.length===(current?3:2),'Use [--current-only]');
 const load=side=>readGateCases(path.join(task,'native',side+'.json'));
 const after=load('after'),before=current?null:load('before');
 await withMonitorModelOutput(process.env.YMCC_CPU_CONSUMER_OUT,'cpu-gates',async out=>{
  const result=await checkGateConsumer(after,before);
  if(out)fs.writeFileSync(path.join(out,'CONSUMER-RESULT.json'),monitorReportJson(result),{flag:'wx'});
  console.log(JSON.stringify({ok:true,checks:result.checks,historicalComparison:!!before}));
 });
}
