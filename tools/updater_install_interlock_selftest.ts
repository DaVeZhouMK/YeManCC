import assert from 'node:assert/strict';
import {installUpdaterFixtureEnvironment} from './lib/updater_fixture_environment';
import { APP_VERSION } from '../src/version';
const parts=APP_VERSION.split('.').map(Number),version=`${parts[0]}.${parts[1]}.${parts[2]+1}`,sha='C'.repeat(64);
let receive:(event:{data:any})=>void=()=>{};
let moduleBusy=true,holdInstall=false,holdDownload=false;
let savedInstallState:any=null;
const calls:any[]=[],pending:any[]=[],pendingDownload:any[]=[];
class FixtureEvent extends Event {detail:unknown;constructor(name:string,init:any){super(name);this.detail=init.detail;}}
(globalThis as any).CustomEvent=FixtureEvent;
const win=new EventTarget() as any;
win.chrome={webview:{addEventListener(_name:string,listener:typeof receive){receive=listener;},postMessage(request:any){
 if(typeof request.id!=='number')return;calls.push(request);
 queueMicrotask(()=>{
  const result=(value:any)=>receive({data:{id:request.id,result:value}});
  if(request.cmd==='app.updateState')result(savedInstallState ?? {phase:'available',operationId:'saved',version,sha256:sha,downloadActive:false});
  else if(request.cmd==='app.downloadUpdate'){
   if(holdDownload)pendingDownload.push(request);else result('verified-cache-only-fixture');
  }
  else if(request.cmd==='app.installUpdate'){
   if(moduleBusy)receive({data:{id:request.id,error:'模块正在安装或升级，请等待完成后重试更新'}});
   else if(holdInstall)pending.push(request);
   else result(true);
  }else throw Error('FORBIDDEN '+request.cmd);
 });
}}};installUpdaterFixtureEnvironment(win, event => receive(event));
(globalThis as any).window=win;
const manager=await import('../src/bridge/updateManager');let checks=0;
function check(name:string,test:()=>void){test();checks++;console.log('PASS '+name);}
await manager.ensureUpdateManager();
await manager.prepareUpdate({background:true});
check('automatic package preparation never asks the running YMCC to exit or install',()=>{
 assert.equal(manager.updateSnapshot.phase,'downloaded');assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,0);
});
await manager.downloadAndInstall();
check('module installer busy returns actionable failure while YMCC stays usable',()=>{
 assert.equal(manager.updateSnapshot.phase,'failed');assert.match(manager.updateSnapshot.error,/模块正在/);
 assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,1);
});
await Promise.resolve();await Promise.resolve();
check('busy module does not create an automatic install retry loop',()=>assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,1));
moduleBusy=false;holdInstall=true;
const one=manager.downloadAndInstall(),two=manager.downloadAndInstall();
await Promise.resolve();await Promise.resolve();await Promise.resolve();
check('manual retry after module completion has one install owner',()=>{assert.equal(pending.length,1);assert.equal(manager.updateSnapshot.phase,'installing');});
const clear=await manager.clearUpdateCache();
check('cache cleanup cannot delete an install that is waiting for shutdown handoff',()=>{assert.equal(clear,false);assert.match(manager.updateCacheState.error,/安装/);assert.equal(calls.filter(x=>x.cmd==='app.clearUpdateCache').length,0);});
receive({data:{id:pending[0].id,result:true}});await Promise.all([one,two]);
check('duplicate confirmation issues exactly one successor handoff after recovery',()=>assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,2));
const operationId=pending[0].args.operationId;
savedInstallState={phase:'interrupted',stage:'install',operationId:'foreign-install',version,sha256:sha,repairAuthorized:true,installerActive:false};
await manager.refreshAdoptedUpdate();
check('an accepted live-window handoff ignores a foreign install receipt',()=>{
 assert.equal(manager.updateSnapshot.operationId,operationId);assert.equal(manager.updateSnapshot.phase,'installing');
});
savedInstallState={...savedInstallState,operationId,sha256:'B'.repeat(64)};
await manager.refreshAdoptedUpdate();
check('an accepted handoff ignores a matching operation with the wrong archive',()=>assert.equal(manager.updateSnapshot.phase,'installing'));
savedInstallState={...savedInstallState,sha256:sha};
await manager.refreshAdoptedUpdate();
check('an accepted handoff recovers from a stopped helper without restarting YMCC',()=>{
 assert.equal(manager.updateSnapshot.phase,'interrupted');assert.equal(manager.updateSnapshot.repairAuthorized,true);
 assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,2);
});
holdInstall=false;
await manager.downloadAndInstall();
check('only a fresh user confirmation retries the interrupted installation',()=>assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,3));
const retryId=manager.updateSnapshot.operationId;
savedInstallState={...savedInstallState,operationId:retryId,installerActive:undefined};
await manager.refreshAdoptedUpdate();
check('an inconclusive state read cannot release a handoff',()=>assert.equal(manager.updateSnapshot.phase,'installing'));
savedInstallState={...savedInstallState,operationId:'prior-repair',version:APP_VERSION,sha256:'D'.repeat(64),
 installerActive:false,restoredFromOperationId:retryId};
await manager.refreshAdoptedUpdate();
check('a protected rollback can restore the previous repair before the new helper is observed',()=>{
 assert.equal(manager.updateSnapshot.operationId,'prior-repair');assert.equal(manager.updateSnapshot.phase,'interrupted');
 assert.equal(manager.updateInfo.value?.version,APP_VERSION);assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,3);
});
const lifecycle=await import('../src/bridge/powerLifecycleState');
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const publish=(publicationRevision:number)=>receive({data:{event:'power.lifecycleChanged',data:{
 phase:'ready',known:true,generation:1,suspendSerial:0,publicationRevision,
 observedNotificationSequence:0,notificationPending:false,hardwareWritesAllowed:true,inputReady:true,
}}});
manager.updateInfo.value={version,sha256:sha};
Object.assign(manager.updateSnapshot,{phase:'available',stage:'download',repairAuthorized:false});
holdDownload=true;
const staleClick=manager.downloadAndInstall();await flush();
assert.equal(pendingDownload.length,1);
publish(2);assert.equal(lifecycle.getSharedPowerLifecycle()?.publicationRevision,2);
receive({data:{id:pendingDownload[0].id,result:'verified'}});await staleClick;
check('same-scope newer publication does not renew a click waiting for a transfer',()=>{
 assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,3);assert.equal(manager.updateSnapshot.phase,'downloaded');
});
holdDownload=false;holdInstall=true;
let accepted=0;
const handoff=manager.downloadAndInstall(()=>{accepted++;});await flush();
const submitted=pending.at(-1);
check('fresh click sends its own scope and publication to install',()=>{
 assert.deepEqual(submitted.args.powerScope,[1,0,0]);assert.equal(submitted.args.powerPublicationRevision,2);
});
publish(3);receive({data:{id:submitted.id,result:true}});await handoff;
check('late success does not fire feedback or release the submitted install',()=>{
 assert.equal(accepted,0);assert.equal(manager.updateSnapshot.phase,'installing');
});
savedInstallState={phase:'installing',stage:'install',operationId:submitted.args.operationId,version,sha256:sha,installerActive:true,repairAuthorized:true};
await manager.downloadAndInstall();
check('fresh read adopts the live helper without replaying it',()=>{
 assert.equal(manager.updateSnapshot.installerActive,true);assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,4);
});
savedInstallState={...savedInstallState,phase:'interrupted',installerActive:false};
await manager.refreshAdoptedUpdate();
const realSet=globalThis.setTimeout,realClear=globalThis.clearTimeout;
const timers=new Map<number,()=>void>();let timerId=0;
globalThis.setTimeout=((run:()=>void,delay:number)=>{
 if(delay!==150000)return realSet(run,delay);
 timers.set(++timerId,run);return timerId;
}) as typeof setTimeout;
globalThis.clearTimeout=((id:ReturnType<typeof setTimeout>)=>{
 if(typeof id!=='number'||!timers.delete(id))realClear(id);
}) as typeof clearTimeout;
try {
 const lost=manager.downloadAndInstall(()=>{accepted++;});await flush();
 const missing=pending.at(-1);
 assert.equal(timers.size,1);[...timers.values()][0]();await lost;
 savedInstallState={phase:'interrupted',stage:'install',operationId:'foreign',version,sha256:sha,installerActive:false,repairAuthorized:false};
 await manager.downloadAndInstall();
 check('transport timeout and unrelated readback cannot release or retry the submitted install',()=>{
  assert.equal(manager.updateSnapshot.phase,'installing');assert.equal(manager.updateSnapshot.operationId,missing.args.operationId);
  assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,5);assert.equal(accepted,0);
 });
 savedInstallState={...savedInstallState,operationId:missing.args.operationId,phase:'installing',installerActive:true,repairAuthorized:true};
 await manager.refreshAdoptedUpdate();
 check('matching protected read can adopt the helper after response loss',()=>assert.equal(manager.updateSnapshot.installerActive,true));
} finally {globalThis.setTimeout=realSet;globalThis.clearTimeout=realClear;}
console.log(JSON.stringify({status:'PASS',checks,consumer:'production updateManager + IPC',actualInstallation:false}));
