import assert from 'node:assert/strict';
import {installUpdaterFixtureEnvironment} from './lib/updater_fixture_environment';
import { APP_VERSION } from '../src/version';
const p=APP_VERSION.split('.').map(Number),v=(n:number)=>p[0]+'.'+p[1]+'.'+(p[2]+n),sha=(c:string)=>c.repeat(64);
const A={version:v(1),sha256:sha('A')},B={version:v(2),sha256:sha('B')},C={version:v(3),sha256:sha('C')};
let receive:(event:{data:any})=>void=()=>{},manifest:any=B,failProbe=false,holdHint=false;
const calls:{id:number;cmd:string;args:any}[]=[],downloads:{id:number;cmd:string;args:any}[]=[],hints:any[]=[];
let native:any={phase:'available',stage:'download',...A,operationId:'saved',downloadActive:false};
const response=(id:number,result:any)=>receive({data:{id,result}});
class FixtureEvent extends Event{detail:unknown;constructor(type:string,init:{detail?:unknown}){super(type);this.detail=init.detail;}}
(globalThis as any).CustomEvent=FixtureEvent;
const win=new EventTarget() as any;win.chrome={webview:{addEventListener(_name:string,fn:typeof receive){receive=fn;},postMessage(req:any){if(typeof req.id!=='number')return;calls.push(req);queueMicrotask(()=>{
 if(req.cmd==='app.updateState')response(req.id,native);
 else if(req.cmd==='app.downloadUpdate'){downloads.push(req);native={...req.args,phase:'downloading',stage:'download',activeDownloadOperation:req.args.operationId,downloadActive:true};}
 else if(req.cmd==='app.checkUpdate'){assert.equal(req.args.background,true);failProbe?receive({data:{id:req.id,error:'probe offline'}}):response(req.id,manifest);}
 else if(req.cmd==='app.updatePredownloadTarget'){hints.push(req);if(!holdHint)response(req.id,true);}
 else if(req.cmd==='app.cancelUpdateDownload')response(req.id,true);
 else throw Error('FORBIDDEN '+req.cmd);
});}}};installUpdaterFixtureEnvironment(win, event => receive(event));
(globalThis as any).window=win;
const m=await import('../src/bridge/updateManager');let checks=0;
const power={wire:{powerScope:[61,2,13] as const,powerPublicationRevision:19},current:()=>true};
function check(label:string,fn:()=>void){fn();checks++;console.log('PASS '+label);}
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
await m.ensureUpdateManager();const task=m.prepareUpdate({background:true});await flush();
await m.probeBackgroundSuccessor(power);
check('successor manifest carries the same original scope and publication as the target write',()=>{
 const request=calls.find(call=>call.cmd==='app.checkUpdate');
 assert.deepEqual(request?.args.powerScope,power.wire.powerScope);
 assert.equal(request?.args.powerPublicationRevision,power.wire.powerPublicationRevision);
});
check('successor hint is durable before cancelling an incomplete old version',()=>{assert.equal(hints[0].args.version,B.version);assert.deepEqual(hints[0].args.powerScope,power.wire.powerScope);assert.equal(hints[0].args.powerPublicationRevision,19);assert.ok(calls.indexOf(hints[0])<calls.findIndex(x=>x.cmd==='app.cancelUpdateDownload'));assert.equal(downloads.length,1);});
manifest=C;await m.probeBackgroundSuccessor(power);
check('several releases arriving during cancellation collapse to the newest target',()=>{assert.equal(hints[1].args.version,C.version);assert.equal(downloads.length,1);});
const old=downloads[0];receive({data:{id:old.id,error:'Background download paused'}});await flush();
check('new target starts only after the old native task acknowledges termination',()=>{assert.equal(downloads.length,2);assert.equal(downloads[1].args.version,C.version);assert.equal(downloads.some(x=>x.args.version===B.version),false);assert.equal(m.updateSnapshot.version,C.version);});
receive({data:{event:'update.progress',data:{operationId:old.args.operationId,phase:'downloaded',version:A.version,percent:100}}});
check('late old completion cannot mark the new target ready',()=>{assert.equal(m.updateSnapshot.phase,'downloading');assert.equal(m.updateSnapshot.version,C.version);});
manifest=A;const hintCount=hints.length;await m.probeBackgroundSuccessor(power);
check('an older manifest cannot downgrade the active background target',()=>assert.equal(hints.length,hintCount));
failProbe=true;await assert.rejects(m.probeBackgroundSuccessor(power),/offline/);failProbe=false;
check('failed manifest probe keeps a healthy current transfer running',()=>{assert.equal(downloads.length,2);assert.equal(m.updateSnapshot.phase,'downloading');});
receive({data:{id:downloads[1].id,result:'inert verified C'}});await task;
check('shared prepare resolves only for the actual final version with no installation',()=>{assert.equal(m.updateSnapshot.phase,'downloaded');assert.equal(m.updateInfo.value?.version,C.version);assert.equal(calls.some(x=>x.cmd==='app.installUpdate'),false);});
// A same-scope publication change while the target write settles cannot adopt
// its old receipt or cancel the currently owned download.
m.updateInfo.value=A;Object.assign(m.updateSnapshot,{phase:'available',stage:'download'});manifest=B;holdHint=true;
const publicationTask=m.prepareUpdate({background:true});await flush();
let currentPublication=true;const publicationProbe=m.probeBackgroundSuccessor({...power,current:()=>currentPublication});await flush();
const cancelsBefore=calls.filter(x=>x.cmd==='app.cancelUpdateDownload').length;
currentPublication=false;response(hints.at(-1)!.id,true);await publicationProbe;
check('same-scope newer publication cannot adopt a late successor receipt',()=>{
 assert.equal(calls.filter(x=>x.cmd==='app.cancelUpdateDownload').length,cancelsBefore);
 assert.equal(m.updateInfo.value?.version,A.version);
});
response(downloads.at(-1)!.id,'inert A');await publicationTask;
// A game starts while successor persistence is in flight. No late response may
// turn the paused download into a new request.
m.updateInfo.value=A;Object.assign(m.updateSnapshot,{phase:'available',stage:'download'});manifest=B;holdHint=true;
const gameTask=m.prepareUpdate({background:true});await flush();const probe=m.probeBackgroundSuccessor(power);await flush();
m.setBackgroundGamePaused(true);response(hints.at(-1)!.id,true);await probe;receive({data:{id:downloads.at(-1)!.id,error:'game pause'}});await gameTask;await flush();
const afterGame=downloads.length;
check('game entry cancels auto work and ignores a late successor-save receipt',()=>{assert.equal(downloads.length,afterGame);assert.equal(m.updateSnapshot.phase,'interrupted');});
assert.equal(await m.prepareUpdate({background:true}),false);
check('paused game blocks any new background download before IPC',()=>assert.equal(downloads.length,afterGame));
// Reloading the durable hint at confirmed game exit selects the latest version.
m.setBackgroundGamePaused(false);await m.restoreBackgroundTarget(B);
check('resume or restart can restore a saved successor before touching the old cache',()=>{assert.equal(m.updateInfo.value?.version,B.version);assert.equal(m.updateSnapshot.phase,'available');});
holdHint=false;const resumed=m.prepareUpdate({background:true});await flush();assert.equal(downloads.at(-1)!.args.version,B.version);response(downloads.at(-1)!.id,'inert B');await resumed;
check('game exit prepares the saved newer version rather than reviving old A',()=>assert.equal(m.updateSnapshot.version,B.version));
// The next target was already persisted when the game pause won the race.
// A stale transfer can still report success before its cancellation takes effect.
m.updateInfo.value=A;Object.assign(m.updateSnapshot,{phase:'available',stage:'download'});manifest=B;
const pausedOwner=m.prepareUpdate({background:true});await flush();await m.probeBackgroundSuccessor(power);
const beforePause=downloads.at(-1)!;
m.setBackgroundGamePaused(true);
const staleCompletion={data:{event:'update.progress',data:{operationId:beforePause.args.operationId,phase:'downloaded',stage:'install',version:A.version,sha256:A.sha256,background:true,percent:100}}};
receive(staleCompletion);
check('the old native progress event cannot publish a superseded ready state',()=>assert.equal(m.updateSnapshot.phase,'downloading'));
receive({data:{id:beforePause.id,result:'old verified ZIP from before cancellation'}});
const pausedResult=await pausedOwner;
receive(staleCompletion);
check('a superseded package completing during a game is not presented as ready',()=>{assert.equal(pausedResult,false);assert.equal(m.updateSnapshot.phase,'interrupted');assert.equal(downloads.at(-1),beforePause);});
m.setBackgroundGamePaused(false);
check('game exit switches to the pending target even without another policy read',()=>{assert.equal(m.updateInfo.value?.version,B.version);assert.equal(m.updateSnapshot.phase,'available');});
// Reverse ordering: the game ends before the canceled old owner responds.
m.updateInfo.value=A;Object.assign(m.updateSnapshot,{phase:'available',stage:'download'});manifest=B;
const lateOwner=m.prepareUpdate({background:true});await flush();await m.probeBackgroundSuccessor(power);
const retiring=downloads.at(-1)!;
m.setBackgroundGamePaused(true);m.setBackgroundGamePaused(false);
receive({data:{id:retiring.id,error:'Background download paused'}});
assert.equal(await lateOwner,false);
check('a late cancellation after game exit still selects the known newer version',()=>{assert.equal(m.updateInfo.value?.version,B.version);assert.equal(m.updateSnapshot.phase,'available');assert.equal(downloads.at(-1),retiring);});
const lifecycle=await import('../src/bridge/powerLifecycleState');
const stopPower=lifecycle.onSharedPowerLifecycle(()=>{});await flush();
const publish=(generation:number,suspendSerial:number,publicationRevision:number,ready=true)=>receive({data:{event:'power.lifecycleChanged',data:{
 phase:ready?'ready':'suspended',known:true,generation,suspendSerial,publicationRevision,
 observedNotificationSequence:suspendSerial,notificationPending:false,hardwareWritesAllowed:ready,inputReady:ready,
}}});
m.updateInfo.value=A;Object.assign(m.updateSnapshot,{phase:'available',stage:'download'});manifest=B;
const beforeWake=m.prepareUpdate({background:true});await flush();await m.probeBackgroundSuccessor(power);
const previous=downloads.at(-1)!;
publish(2,1,2,false);publish(2,1,3);await flush();
assert.equal(lifecycle.getSharedPowerLifecycle()?.publicationRevision,3);
response(previous.id,'verified A before suspend');await flush();
const reused=downloads.at(-1)!;
if(reused!==previous)response(reused.id,'unexpected B');
check('late pre-sleep completion cannot dispatch a successor under the new Ready',()=>assert.equal(downloads.at(-1),previous));
assert.equal(await beforeWake,false);
check('durable successor remains available for a fresh download',()=>{assert.equal(m.updateInfo.value?.version,B.version);assert.equal(m.updateSnapshot.phase,'available');});
const fresh=m.prepareUpdate({background:true});await flush();const next=downloads.at(-1)!;
check('fresh download sends the original Native scope and publication',()=>{assert.deepEqual(next.args.powerScope,[2,1,1]);assert.equal(next.args.powerPublicationRevision,3);});
publish(2,1,4);await flush();response(next.id,'verified B');
check('same-scope metadata change does not invalidate the already started download',()=>assert.equal(m.updateSnapshot.phase,'downloading'));
assert.equal(await fresh,true);
m.updateInfo.value=A;Object.assign(m.updateSnapshot,{phase:'available',stage:'download'});
const staleOnly=m.prepareUpdate({background:true});await flush();const stale=downloads.at(-1)!;
const progress=(patch:Record<string,unknown>)=>receive({data:{event:'update.progress',data:{operationId:stale.args.operationId,...patch}}});
progress({phase:'downloading',downloadedBytes:1024,percent:25});
check('current owned download can publish progress',()=>assert.equal(m.updateSnapshot.downloadedBytes,1024));
publish(3,2,5,false);publish(3,2,6);await flush();
progress({phase:'failed',downloadedBytes:2048,error:'old scope terminal frame',downloadActive:false});
check('retired unsolicited progress cannot overwrite bytes or report failure during successor Ready',()=>{
 assert.equal(m.updateSnapshot.phase,'downloading');assert.equal(m.updateSnapshot.downloadedBytes,1024);assert.equal(m.updateSnapshot.error,'');
 assert.equal(m.prepareUpdate({background:true}),staleOnly,'retired event does not release the native owner');
});
receive({data:{event:'update.progress',data:{operationId:stale.args.operationId,phase:'downloaded',stage:'install',version:A.version,sha256:A.sha256,background:true,percent:100}}});
check('an old transfer cannot publish Ready even without a successor',()=>assert.equal(m.updateSnapshot.phase,'downloading'));
response(stale.id,'verified A before suspend');assert.equal(await staleOnly,false);
assert.equal(m.updateSnapshot.phase,'interrupted');
const downloadCount=downloads.length;
publish(4,3,7,false);await flush();
const denied=await Promise.all([m.prepareUpdate(),m.prepareUpdate({background:true}),m.prepareUpdate({background:true,cacheOnly:true})]);
check('suspended power denies manual, background and cache-only download IPC',()=>{
 assert.deepEqual(denied,[false,false,false]);
 assert.equal(downloads.length,downloadCount);
});
publish(4,3,8);await flush();
check('Ready alone does not replay denied download requests',()=>assert.equal(downloads.length,downloadCount));
stopPower();
console.log('UPDATER_SUCCESSOR_SELFTEST_OK checks='+checks+' (mock IPC only; no product IO)');
