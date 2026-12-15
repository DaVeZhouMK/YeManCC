import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {importMonitorBundle,monitorMemoryTemp,monitorReportJson,resolveHwinfoOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(), workspace=path.resolve('G:/YeManCC-Work');
assert(process.argv.length<=3,'Usage: node monitor_demand_power_selftest.mjs [existing evidence directory]');
function plainDirectory(dir){
 const relative=path.relative(workspace,dir);
 assert(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep),'Directory must stay inside G:/YeManCC-Work');
 for(let current=dir;;current=path.dirname(current)){
  const stat=fs.lstatSync(current);
  assert(stat.isDirectory()&&!stat.isSymbolicLink()&&!path.relative(current,fs.realpathSync.native(current)),'Redirected directory is not allowed');
  if(!path.relative(workspace,current))break;
 }
}
plainDirectory(root);
monitorMemoryTemp();
const out=process.argv[2]===undefined?null:resolveHwinfoOutput(process.argv[2]);
if(out)assert.notEqual(path.relative(workspace,out),'','Use an evidence subdirectory');
const target=out?path.join(out,'FRONTEND.json'):null;
function verifyOutput(){
 if(!target)return;
 plainDirectory(out);
 assert(!fs.lstatSync(target,{throwIfNoEntry:false}),'Output receipt already exists');
}
verifyOutput();
const { build }=createRequire(path.join(root,'package.json'))('esbuild');
const mocks={
 './ipc':'export const isNativeRuntime=false;export function on(){return()=>{}}export async function invoke(...args){return globalThis.monitorDemandPowerFixture.invoke(...args)}',
 './api':'export const fs={};export const windowApi={};',
 './powerLifecycleState': `export { sharedPowerWriteScope, sharedPowerOperationKey } from ${JSON.stringify(path.join(root,'src/bridge/powerLifecycleState.ts'))};
   export const getSharedPowerLifecycle=()=>globalThis.monitorDemandPowerFixture?.power??null;
   export const onSharedPowerLifecycle=()=>()=>{};`,
 './monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export function subscribeMonitorTdpState(){return()=>{}}',
};
const result=await build({stdin:{resolveDir:root,loader:'ts',contents:"export {createMonitorDataHub,readMonitorSnapshot,subscribeMonitorSnapshot} from './src/bridge/monitorData.ts'"},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'monitor-power-local',setup(b){
 b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'inert'}:undefined);
 b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));
}}]});
const {createMonitorDataHub,readMonitorSnapshot,subscribeMonitorSnapshot}=await importMonitorBundle(result,'monitor-demand-power');
const flush=async()=>{for(let i=0;i<30;++i)await Promise.resolve();};
const ready=(generation,seq)=>({known:true,phase:'ready',hardwareWritesAllowed:true,generation,suspendSerial:generation-1,
 observedNotificationSequence:seq,publicationRevision:seq,notificationPending:false});
let state=null,notify,resolveStart,resolveTake,blockStart=false,blockTake=false,seq=0;
const calls=[],timers=new Map(),now=20000,tests=[];
const setPower=value=>{state=value;notify();};
const check=(name,fn)=>{fn();tests.push(name);};
const hub=createMonitorDataHub({now:()=>now,readTextFile:async()=>{throw Error('Unexpected fallback file');},
 setTimer:fn=>{const token=Symbol();timers.set(token,fn);return token;},clearTimer:token=>timers.delete(token),
 mutationPower:{current:()=>state,watch:fn=>{notify=fn;fn();return()=>{notify=undefined;};}},invoke:async(cmd,args)=>{
  calls.push([cmd,args]);
  if(cmd==='monitor.start'&&blockStart)return new Promise(resolve=>resolveStart=resolve);
  if(cmd==='monitor.takeover'&&blockTake)return new Promise(resolve=>resolveTake=resolve);
  if(cmd==='monitor.snapshot')return {schema:1,available:true,session:8,relayEpoch:2,generation:6,seq:++seq,collectedAt:now,
      heartbeatAt:now,hwinfoOkAt:now,topActive:!state?.scopeReadbackPending,fpsActive:false,top:JSON.stringify({ts:now,tdpW:30})};
  return {ok:true,cleaned:true};
 }});
const of=cmd=>calls.filter(row=>row[0]===cmd);
const off=hub.acquire('test',{top:true});await flush();
check('Unknown does not start or arm retries',()=>{assert.equal(of('monitor.start').length,0);assert.equal(timers.size,0);});
setPower({...ready(1,1),publicationRevision:undefined});await flush();
check('Ready tuple without a publication cannot start',()=>{assert.equal(of('monitor.start').length,0);assert.equal(timers.size,0);});
setPower({...ready(1,1),scopeReadbackPending:true});await hub.read();await flush();
check('Scoped readback pending holds snapshot, takeover and start',()=>{assert.equal(of('monitor.snapshot').length,0);assert.equal(of('monitor.start').length,0);assert.equal(of('monitor.takeover').length,0);});
blockStart=true;setPower(ready(1,1));await flush();
check('First Ready sends parked demand bound to original publication',()=>{assert.deepEqual(of('monitor.start').at(-1)[1].powerScope,[1,0,1]);assert.equal(of('monitor.start').at(-1)[1].powerPublicationRevision,1);});
setPower(null);blockStart=false;resolveStart({ok:false,reason:'monitor-power-transition'});await flush();
check('Explicit native retirement cannot retry while held',()=>{assert.equal(of('monitor.start').length,1);assert.equal(timers.size,0);});
setPower(ready(2,5));await flush();
check('New Ready reconciles retained demand once',()=>{assert.equal(of('monitor.start').length,2);assert.deepEqual(of('monitor.start').at(-1)[1].powerScope,[2,1,5]);assert(hub.applied().top);});
blockTake=true;await hub.read();await flush();
check('Snapshot read carries its original power scope',()=>assert.deepEqual(of('monitor.snapshot').at(-1)[1],{powerScope:[2,1,5]}));
check('Takeover uses its original scope and relay epoch',()=>assert.deepEqual(of('monitor.takeover').at(-1)[1],{powerScope:[2,1,5],powerPublicationRevision:5,epoch:2}));
setPower(null);resolveTake({ok:true,cleaned:true});await flush();
check('Late receipt cannot certify cleanup in retired scope',()=>assert.equal(hub.takeover(),'pending'));
await hub.read();await flush();
check('Held passive snapshot does not take over again',()=>assert.equal(of('monitor.takeover').length,1));
setPower(ready(3,7));blockTake=false;await hub.read();await flush();
check('Fresh read can complete takeover with new scope',()=>{assert.equal(hub.takeover(),'done');assert.deepEqual(of('monitor.takeover').at(-1)[1].powerScope,[3,2,7]);assert.equal(of('monitor.start').length,2);});
setPower(null);off();await flush();
check('Stop still runs during hold without borrowing power',()=>{assert.deepEqual(of('monitor.stop').at(-1)[1],{top:true,fps:false});assert.equal(timers.size,0);assert.equal(notify,undefined);});
{
 let power=ready(1,1), fileReads=0;
 const replies=[];
 const reader=createMonitorDataHub({now:()=>now,readTextFile:async()=>{fileReads++;return null;},
  mutationPower:{current:()=>power,watch:()=>()=>{}},invoke:(cmd)=>{
   assert.equal(cmd,'monitor.snapshot');return new Promise((resolve,reject)=>replies.push({resolve,reject}));
  }});
 const view=(session,seq)=>({schema:1,available:true,session,relayEpoch:0,generation:1,seq,collectedAt:now,
  topActive:false,fpsActive:false,top:JSON.stringify({ts:now,tdpW:30})});
 const unsupported=reader.read();power=null;replies.shift().reject(Error('unknown: monitor.snapshot'));
 assert.equal(await unsupported,null);
 check('retired snapshot rejection cannot launch fallback reads',()=>assert.equal(fileReads,0));
 power=ready(1,1);
 const old=reader.read(),oldJoin=reader.read();
 power=ready(2,2); // Getter advances before any consumer notification.
 const fresh=reader.read(),newJoin=reader.read();
 assert.equal(replies.length,2,'the old read must not block a current Ready read');
 power={...power,publicationRevision:3};replies[1].resolve(view(72,1));
 assert.equal((await newJoin)?.session,72);
 replies[0].resolve(view(71,1));
 check('late replies cannot replace the session confirmed under the successor Ready',()=>{
  assert.equal(reader.session(),72);
 });
 const retired=await Promise.all([old,oldJoin]);
 assert.deepEqual(retired,[null,null]);
 const freshValue=await fresh;
 check('same-scope publication changes do not retire a fresh shared snapshot',()=>{
  assert.equal(freshValue?.session,72);assert.equal(reader.session(),72);
 });
}
{
 let power=ready(1,1);
 const replies=[];
 const reader=createMonitorDataHub({now:()=>now,readTextFile:async()=>{throw Error('Unexpected fallback');},
  mutationPower:{current:()=>power,watch:()=>()=>{}},invoke:(cmd,args,options)=>{
   assert.equal(cmd,'monitor.snapshot');
   return new Promise(resolve=>replies.push({resolve,signal:options.signal}));
  }});
 const first=reader.read();
 power=ready(2,2);
 const second=reader.read();
 power=ready(3,3);
 assert.equal(await reader.read(),null);
 check('repeated Ready changes cap unresolved monitor requests',()=>{
  assert.equal(replies.length,2);
  assert(replies.every(reply=>reply.signal.aborted));
 });
 replies[0].resolve(null);await first;
 const third=reader.read();assert.equal(replies.length,3);
 replies[2].resolve(null);await third;
 replies[1].resolve(null);await second;
 assert.equal(reader.pendingReads(),0);
}
{
 const calls=[];
 const now=Date.now();
 const packet=(session,tdpW)=>({schema:1,available:true,session,relayEpoch:2,generation:6,seq:1,collectedAt:now,
   heartbeatAt:now,hwinfoOkAt:now,topActive:false,fpsActive:false,top:JSON.stringify({ts:now,tdpW})});
 const fixture=globalThis.monitorDemandPowerFixture={power:ready(1,1),invoke(cmd,args,options){
   assert.equal(cmd,'monitor.snapshot');
   return new Promise(resolve=>calls.push({resolve,signal:options.signal}));
 }};
 const views=[];
 const unsubscribe=subscribeMonitorSnapshot(view=>views.push(view?.top?.tdpW??null));
 const oldCaller=new AbortController();
 const old=readMonitorSnapshot(oldCaller.signal);
 fixture.power=ready(2,2);
 const current=readMonitorSnapshot();
 assert.equal(calls.length,2);
 assert(calls[0].signal.aborted);
 oldCaller.abort();
 check('late abort from the old monitor caller cannot retire a fresh Ready read',()=>assert(!calls[1].signal.aborted));
 calls[1].resolve(packet(72,30));
 assert.equal((await current)?.session,72);
 calls[0].resolve(packet(71,10));
 assert.equal(await old,null);
 check('only the fresh monitor read reaches the production display feed',()=>assert.deepEqual(views,[null,30]));
 unsubscribe();
 delete globalThis.monitorDemandPowerFixture;
}
// The production hub must not issue a second demand write while one is pending.
{
 let current=ready(1,1),watch,active=false,inFlight=0,maximum=0;
 const pending=[],requests=[],queueTimers=new Map();
 const serial=createMonitorDataHub({now:()=>now,readTextFile:async()=>{throw Error('Unexpected fallback file');},
  setTimer:fn=>{const id=Symbol();queueTimers.set(id,fn);return id;},clearTimer:id=>queueTimers.delete(id),
  mutationPower:{current:()=>current,watch:fn=>{watch=fn;fn();return()=>{watch=undefined;};}},
  invoke:(cmd,args,options)=>{
   assert(['monitor.start','monitor.stop'].includes(cmd));assert.equal(options,undefined);
   requests.push([cmd,args]);maximum=Math.max(maximum,++inFlight);
   return new Promise(resolve=>pending.push(()=>{active=cmd==='monitor.start';--inFlight;resolve({ok:true});}));
  }});
 const commands=()=>requests.map(([cmd])=>cmd);
 const reply=async()=>{assert.equal(pending.length,1);pending.shift()();await flush();};
 let release=serial.acquire('serial',{top:true});await flush();
 release();await flush();
 check('Release waits for the outstanding start receipt',()=>{
  assert.deepEqual(commands(),['monitor.start']);assert.equal(requests[0][1].powerPublicationRevision,1);
 });
 await reply();release=serial.acquire('serial',{top:true});await flush();
 check('Reacquire waits for the outstanding stop receipt',()=>{
  assert.deepEqual(commands(),['monitor.start','monitor.stop']);assert.equal(active,true);
 });
 await reply();release();current=null;watch?.();await flush();
 assert.deepEqual(commands(),['monitor.start','monitor.stop','monitor.start']);
 await reply();assert.deepEqual(requests.at(-1),['monitor.stop',{top:true,fps:false}]);await reply();
 check('Power hold clears pending demand without overlapping IPC or residual timers',()=>{
  assert.equal(active,false);assert.equal(serial.applied().top,false);
  assert.equal(maximum,1);assert.equal(inFlight,0);assert.equal(pending.length,0);
  assert.equal(queueTimers.size,0);assert.equal(watch,undefined);
 });
}
const report={allPassed:true,checks:tests.length,tests};
const receipt=monitorReportJson(report);
verifyOutput();
if(target)await withHwinfoFixtureOutput(out,'monitor-demand-power',()=>{
 verifyOutput();
 fs.writeFileSync(target,receipt,{flag:'wx'});
});
console.log(JSON.stringify(report));
