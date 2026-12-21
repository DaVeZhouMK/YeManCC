import {performanceModelModule} from './fixtures/decky_game_memory_store.mjs';
// Production mirror client; inert sockets, virtual clocks and no real processes.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const noArtifacts=process.argv.includes('--no-artifacts');
const requestedOutput=noArtifacts?undefined:process.env.YMCC_DECKY_ARTIFACT_ROOT;
const reportName='MIRROR-HANG-RECOVERY.json';
let validation,displayOwnerDirectory;
if(requestedOutput!==undefined){
 assert(requestedOutput.trim(),'Decky fixture output must not be blank');
 ({displayOwnerDirectory}=await import('./boot_modes_fixture/harness.mjs'));
 validation=displayOwnerDirectory(path.join(displayOwnerDirectory(requestedOutput),'validation'));
 assert(!fs.lstatSync(path.join(validation,reportName),{throwIfNoEntry:false}),'Decky hang recovery receipt already exists');
}
const {transformSync}=createRequire(path.join(root,'package.json'))('esbuild');
const contextModule={exports:{}};
vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'decky-plugin/src/steamRunningContext.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:contextModule,exports:contextModule.exports});
const gameContextModule={exports:{}};
vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'src/bridge/gameSteamContextModel.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:gameContextModule,exports:gameContextModule.exports});
function loadClientImport(name){
 if(name==='./performanceModel')return performanceModelModule;
 if(name==='../../src/bridge/gameSteamContextModel')return gameContextModule.exports;
 assert.equal(name,'./steamRunningContext');return contextModule.exports;
}
const clientCode=transformSync(fs.readFileSync(process.env.YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE||path.join(root,'decky-plugin/src/mirrorClient.ts'),'utf8'),{loader:'ts',format:'cjs'}).code;
const module={exports:{}};
vm.runInNewContext(clientCode,{module,exports:module.exports,structuredClone,require:loadClientImport});
const {MirrorClient}=module.exports;const cases=[];
function fixture(options={}){
 const timers=new Map(),sockets=[];let now=0,next=0;
 let bootstrap={endpoint:'ws://127.0.0.1:23456/mirror',token:'inert-token',runId:'session1',hudProtocol:1};
 class Socket{
  listeners=new Map();sent=[];closed=false;sendAttempts=0;readyState=0;
  constructor(){sockets.push(this);}
  addEventListener(event,fn){const list=this.listeners.get(event)||[];list.push(fn);this.listeners.set(event,list);}
  emit(event,value){if(event==='open')this.readyState=1;if(event==='close')this.readyState=3;for(const fn of this.listeners.get(event)||[])fn({data:typeof value==='string'?value:JSON.stringify(value)});}
  send(value){this.sendAttempts++;if(this.throwSend)throw Error('inert send failure');if(this.closed)throw Error('closed inert socket');this.sent.push(JSON.parse(value));}
  close(){if(this.throwClose)throw Error('inert close failure');this.closed=true;this.emit('close');}
 }
 const client=new (options.Client??MirrorClient)({bootstrap:()=>bootstrap,socket:()=>new Socket(),schedule:(action,delay)=>{const id=++next;timers.set(id,{action,delay,due:now+delay});return id;},cancel:id=>timers.delete(id),clientId:'fault-fixture',...(options.platformClock?{}:{now:()=>now})});
 const snap=(revision=1)=>({runId:bootstrap.runId,generation:1,revision,ready:true,provenance:{kind:'ymcc-native',pid:123},game:{label:'inert-game',identity:'inert:pid1',fields:{acMode:{value:'balanced',supported:true,choices:[{data:'balanced',label:'Balanced'}]}}},fan:{supported:true,enabled:true,preset:'soft',choices:[{data:'soft',label:'Soft'}]}});
 const publish=(socket=sockets.at(-1),revision=1)=>socket.emit('message',{type:'snapshot',runId:bootstrap.runId,snapshot:snap(revision)});
 const connect=()=>{client.setVisible(true);sockets.at(-1).emit('open');publish();assert.equal(client.snapshot().connected,true);};
 const advance=ms=>{const end=now+ms;let steps=0;for(;;){let found=null;for(const item of timers)if(item[1].due<=end&&(!found||item[1].due<found[1].due))found=item;if(!found)break;if(++steps>500)throw Error('retry storm');now=found[1].due;timers.delete(found[0]);found[1].action();}now=end;};
 const late=ms=>{now+=ms;const ready=[...timers].filter(([,t])=>t.due<=now);for(const[id,t]of ready){if(!timers.has(id))continue;timers.delete(id);t.action();}};
 return{client,sockets,timers,snap,publish,connect,advance,late,setBootstrap:value=>{bootstrap=value;},bootstrap:()=>bootstrap};
}
async function check(name,fn){await fn();cases.push(name);}
await check('Decky 4 hidden opening cannot cancel the only silent socket recovery on probe expiry',async()=>{
 for(const mode of ['silent','timely-push','retired','revoked']){
  const f=fixture();
  try{
   f.client.setPassiveDemand('connection',true);
   const old=f.sockets[0];old.emit('open');
   const id=old.sent[0].probeId;assert(id);
   const timeout=f.timers.get(f.client.probe.timer);
   f.advance(14999);
   if(mode==='timely-push')f.publish(old);
   if(mode==='revoked')f.setBootstrap({...f.bootstrap(),revoked:true});
   if(mode==='retired')f.client.dispose();
   // Browsers drain the opening's promise continuations before the next
   // timeout, even when both deadlines expire at the same clock tick.
   const other=[...f.timers].filter(([k])=>k!==f.client.probe?.timer);
   for(const [k] of other)f.timers.delete(k);
   f.advance(1);await Promise.resolve();await Promise.resolve();
   for(const [,t] of other)t.action();
   if(mode==='timely-push'){
    assert(!old.closed);assert(!f.client.connectionVerified('session1'));continue;
   }
   assert(old.closed,mode);
   if(mode!=='silent'){f.advance(30000);assert.equal(f.sockets.length,1);continue;}
   f.advance(249);assert.equal(f.sockets.length,1);f.advance(1);
   assert.equal(f.sockets.length,2);
   const next=f.sockets[1];next.emit('open');
   const probeId=next.sent[0].probeId;assert(probeId&&id!==probeId);
   timeout.action();
   old.emit('message',{type:'snapshot',runId:'session1',probeId,snapshot:f.snap()});
   assert(!f.client.connectionVerified('session1'));
   next.emit('message',{type:'snapshot',runId:'session1',probeId,snapshot:f.snap(2)});
   await Promise.resolve();await Promise.resolve();
   assert(f.client.connectionVerified('session1'));assert.equal(f.timers.size,0);
   assert([...old.sent,...next.sent].every(m=>m.command==='snapshot'));
  }finally{f.client.dispose();}
 }
});
await check('an OPEN HUD socket with a silent business backend times out its requested snapshot and reconnects',()=>{
 const f=fixture();f.client.setPassiveVisible(true);f.client.setVisible(true);const old=f.sockets[0];old.emit('open');assert.equal(f.client.snapshot().connected,true);
 f.advance(15000);assert.equal(old.closed,true);assert.equal(f.client.snapshot().connected,false);f.advance(250);assert.equal(f.sockets.length,2);f.sockets[1].emit('open');f.publish();assert.equal(f.client.snapshot().snapshot.ready,true);assert.equal(f.timers.size,0);f.client.dispose();
});
await check('a native not-ready opening snapshot is refreshed when the HUD peer becomes ready',async()=>{
 const f=fixture();f.client.setPassiveVisible(true);const pageOwner={};f.client.setVisible(true,pageOwner);
 try{
  const opening=f.client.checkConnectionOnOpen(),socket=f.sockets[0];assert(socket);
  socket.emit('open');
  const first=socket.sent.filter(message=>message.command==='snapshot').at(-1);
  assert.equal(first.requestSource,'socket-open-probe');assert.match(first.probeId,/^probe:/);
  socket.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:first.probeId,snapshot:{...f.snap(1),ready:false}});
  assert.equal(await opening,true);
  assert.equal(f.client.snapshot().connected,true);assert.equal(f.client.snapshot().snapshot.ready,false);
  assert.equal(f.client.connectionVerified(f.bootstrap().runId),true);
  assert.equal(f.client.snapshot().qamReadyReceipt,undefined,'verified connection is not a ready panel');
  const recheck=f.client.checkConnectionOnOpen();
  const second=socket.sent.at(-1);
  assert.match(second.probeId,/^probe:/);assert.notEqual(second.probeId,first.probeId);
  socket.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:second.probeId,snapshot:{...f.snap(2),ready:false}});
  assert.equal(await recheck,true);
  assert.equal(f.client.connectionVerified(f.bootstrap().runId),true);
  assert.equal(f.client.snapshot().qamReadyReceipt,undefined,'repeated checks must not authorize panel controls');
  socket.emit('message',{type:'hud-ready',runId:f.bootstrap().runId,protocol:1});
  const refreshed=socket.sent.filter(message=>message.command==='snapshot').at(-1);
  assert.equal(refreshed.requestSource,'hud-peer-ready');
  socket.emit('message',{type:'snapshot',runId:f.bootstrap().runId,snapshot:f.snap(3)});
  const ready=f.client.snapshot();
  assert.equal(ready.snapshot.revision,3);assert.equal(ready.snapshot.ready,true);
  assert.equal(f.client.isCurrentQamReadyReceipt(f.bootstrap(),ready.qamReadyReceipt),true);
  assert.equal(f.client.snapshot().connected,true);assert.equal(socket.closed,false);assert.equal(f.sockets.length,1);
  assert.equal(f.timers.size,0);assert(socket.sent.every(message=>message.command==='snapshot'));
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});
await check('a delayed opening probe cannot replace the newer HUD refresh snapshot',async()=>{
 const f=fixture();f.client.setPassiveVisible(true);f.client.setVisible(true);
 try{
  const probe=f.client.testConnection(),socket=f.sockets[0];
  const notReady=assert.rejects(probe,/实际状态尚未就绪/);
  socket.emit('open');
  const first=socket.sent.at(-1);
  assert.equal(first.requestSource,'socket-open-probe');assert.match(first.probeId,/^probe:/);
  socket.emit('message',{type:'hud-ready',runId:f.bootstrap().runId,protocol:1});
  assert.equal(socket.sent.at(-1).requestSource,'hud-peer-ready');
  f.publish(socket,2);
  const ready=f.client.snapshot();
  assert.equal(ready.snapshot.revision,2);assert.equal(ready.snapshot.ready,true);
  assert.equal(f.timers.size,1,'the refresh must not consume the tagged connection probe');
  socket.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:first.probeId,snapshot:{...f.snap(1),ready:false}});
  await notReady;
  const current=f.client.snapshot();
  assert.deepEqual(current.snapshot,ready.snapshot);
  assert.equal(current.qamReadyReceipt,ready.qamReadyReceipt);
  assert.equal(current.connected,true);assert.equal(socket.closed,false);
  assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);
  assert(socket.sent.every(message=>message.command==='snapshot'));
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});
await check('an unconfirmed mutation is never replayed when a silent backend later recovers',async()=>{
 const f=fixture();f.connect();const pending=f.client.mutate('fan.setPreset',{preset:'soft'});const rejected=assert.rejects(pending);f.advance(4000);await rejected;f.advance(15000);assert.equal(f.sockets[0].closed,true);
 f.advance(250);f.sockets[1].emit('open');f.publish();assert.equal(f.client.snapshot().busy,false);assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setPreset').length,1);assert.equal(f.timers.size,0);f.client.dispose();
});
await check('a frozen renderer which later delivers a valid snapshot clears the deadline without replay',async()=>{
 const f=fixture();f.connect();f.client.setVisible(false);f.client.setVisible(true);f.publish();f.late(120000);assert.equal(f.sockets.length,2);assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);f.client.dispose();
 // A cancelled callback may already have been dispatched by the scheduling
 // boundary. Keep the same authenticated socket and protect a NEW probe too.
 const measurements=[];
 for(const boundary of ['connect','snapshot','probe']){
  const x=fixture();let pending;
  try{
   x.client.setPassiveVisible(true);x.client.setVisible(true);const socket=x.sockets[0];
   const connectDeadline=[...x.timers.values()].find(t=>t.delay===10000).action;
   socket.emit('open');const snapshotDeadline=[...x.timers.values()].find(t=>t.delay===15000).action;x.publish();
   const answerProbe=revision=>socket.emit('message',{type:'snapshot',runId:x.bootstrap().runId,probeId:socket.sent.at(-1).probeId,snapshot:x.snap(revision)});
   let stale=boundary==='connect'?connectDeadline:snapshotDeadline;
   if(boundary==='probe'){
    const first=x.client.testConnection();stale=[...x.timers.values()][0].action;
    answerProbe(2);await first;
   }
   pending=x.client.testConnection().then(value=>({value}),error=>({error:String(error)}));
   const before=x.timers.size;assert.equal(before,2);stale();
   const state=x.client.snapshot(),preserved=state.connected&&state.connectionTest.pending&&x.timers.size===before&&!socket.closed;
   measurements.push({boundary,preserved,connected:state.connected,probePending:state.connectionTest.pending,timersBefore:before,timersAfter:x.timers.size});
   if(preserved){answerProbe(3);const result=await pending;assert(result.value);assert.equal(x.timers.size,0);}
   assert(socket.sent.every(message=>message.command==='snapshot'),'deadline recovery tests never send business writes');
  }finally{x.client.dispose();if(pending)await pending;measurements.at(-1).remainingAfterDispose=x.timers.size;}
 }
 console.log(JSON.stringify({sameSessionDeadlineMeasurements:measurements}));
 assert(measurements.every(x=>x.preserved&&x.remainingAfterDispose===0),'retired same-session deadline cannot close a healthy socket or settle a new probe');

});
await check('healthy visible and passive states add no periodic liveness traffic',()=>{
 const f=fixture();f.connect();f.client.setPassiveVisible(true);const sent=f.sockets[0].sent.length;f.advance(3600000);assert.equal(f.sockets[0].sent.length,sent);assert.equal(f.timers.size,0);f.client.setVisible(false);const hidden=f.sockets[0].sent.length;f.advance(3600000);assert.equal(f.sockets[0].sent.length,hidden);assert.equal(f.timers.size,0);f.client.dispose();
});
await check('hide and dispose cancel outstanding state deadlines without closing healthy HUD on hidden demand',()=>{
 const f=fixture();f.client.setPassiveVisible(true);f.client.setVisible(true);f.sockets[0].emit('open');f.client.setVisible(false);assert.equal(f.timers.size,0);f.advance(60000);assert.equal(f.sockets.length,1);assert.equal(f.sockets[0].closed,false);f.client.dispose();assert.equal(f.timers.size,0);
});
const compoundOrderingMeasurements=[];
await check('stale packets and timeout callbacks cannot damage a renewed mirror session',async()=>{
 const f=fixture();f.connect();const old=f.sockets[0];f.setBootstrap({...f.bootstrap(),token:'new-inert-token',runId:'session2'});f.client.bootstrapChanged();f.sockets[1].emit('open');f.publish();old.emit('message',{type:'snapshot',runId:'session1',snapshot:{...f.snap(),runId:'session1'}});f.advance(60000);assert.equal(f.client.snapshot().snapshot.runId,'session2');assert.equal(f.sockets.length,2);assert.equal(f.timers.size,0);f.client.dispose();
 // Parameterize this original case with event order, rather than treating sleep,
 // reconnect and bootstrap/account replacement as independent successful checks.
 // These are production-client boundary signals, not physical S3/S0 or Steam updates.
 const permutations=items=>items.length?items.flatMap((item,index)=>permutations(items.filter((_,i)=>i!==index)).map(rest=>[item,...rest])):[[]];
 for(const order of permutations(['transport-drop','clock-resume','bootstrap-absent','bootstrap-renewed']))for(const hidden of [false,true])for(const gapMs of [3600000,86400000]){
  const x=fixture(),late=new Set();let result,prior,retired,first;
  try{
   x.setBootstrap({...x.bootstrap(),wallpaperProtocol:1,updaterProtocol:1});
   for(const consumer of ['hud','wallpaper','updater'])x.client.setPassiveDemand(consumer,true);
   x.connect();first=x.sockets[0];retired=x.snap();prior=x.bootstrap();
   const uncertain=x.client.mutate('fan.setPreset',{preset:'soft'}).then(value=>({ok:true,value}),error=>({ok:false,error}));
   if(hidden)x.client.setVisible(false);
   const renewed={...prior,runId:'session2',token:'renewed-inert-token',endpoint:'ws://127.0.0.1:23457/mirror'};
   const capture=()=>{for(const t of x.timers.values())late.add(t.action);};
   capture();
   for(const event of order){
    capture();
    if(event==='transport-drop')x.sockets.at(-1)?.close();
    if(event==='clock-resume')x.late(gapMs);
    if(event==='bootstrap-absent'){x.setBootstrap(undefined);x.client.bootstrapChanged();}
    if(event==='bootstrap-renewed'){x.setBootstrap(renewed);x.client.bootstrapChanged();}
    capture();assert(x.timers.size<=3,'Compound recovery must keep bounded owned deadlines');
   }
   x.setBootstrap(renewed);x.client.bootstrapChanged();
   // Honor the existing queued backoff when the same bootstrap returns.
   // A bootstrap event must not bypass or reset that capped retry.
   if(x.sockets.at(-1)?.closed){assert.equal(x.timers.size,1);x.advance([...x.timers.values()][0].delay);}
   const current=x.sockets.at(-1);assert.notEqual(current,first);assert.equal(current.closed,false,JSON.stringify({order,hidden,gapMs}));current.emit('open');
   if(hidden)x.client.setVisible(true);
   x.publish(current,9);
   assert.equal(x.client.snapshot().snapshot.runId,renewed.runId);assert.equal(x.client.snapshot().snapshot.ready,true);
   assert.equal(x.timers.size,0);
   for(const callback of late)callback();
   first.emit('open');first.emit('message',{type:'snapshot',runId:prior.runId,snapshot:retired});first.close();
   assert.equal(x.client.snapshot().snapshot.runId,renewed.runId);assert.equal(x.client.snapshot().connected,true);assert.equal(x.timers.size,0);
   const rejected=await uncertain;assert.equal(rejected.ok,false,'A lost mutation cannot become an acknowledged success');
   assert.equal(x.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setPreset').length,1,'No unconfirmed write may be replayed');
   const operation=x.client.mutate('fan.setPreset',{preset:'soft'}),request=current.sent.at(-1);
   const socketCount=x.sockets.length,timerCount=x.timers.size;
   first.emit('error');first.emit('close');
   assert.equal(x.client.snapshot().connected,true,'Retired transport errors must not disconnect the current session');
   assert.equal(x.client.snapshot().busy,true,'Retired transport events must not settle the fresh operation');
   assert.equal(x.sockets.length,socketCount);assert.equal(x.timers.size,timerCount);
   current.emit('message',{type:'reply',runId:renewed.runId,id:request.id,ok:true,result:{applied:true}});
   assert.equal((await operation).applied,true,'Fresh explicit intent must work after recovery');
   const sent=current.sent.length;x.advance(3600000);assert.equal(current.sent.length,sent,'Healthy recovery adds no polling');assert.equal(x.timers.size,0);
   result={order,hidden,gapMs,recoveredRunId:renewed.runId,lateCallbacks:late.size,unconfirmedReplayed:0,freshOperationAcknowledged:true,idleRequests:0};
   x.client.dispose();const sockets=x.sockets.length;
   for(const callback of late)callback();first.emit('open');current.emit('open');current.emit('close');x.client.bootstrapChanged();x.client.setVisible(true);x.client.setPassiveDemand('wallpaper',true);x.advance(86400000);
   assert.equal(x.sockets.length,sockets,'Disposed client cannot revive');assert.equal(x.timers.size,0);result.resourcesAfterDispose=0;
   compoundOrderingMeasurements.push(result);
  }finally{x.client.dispose();}
 }
 assert.equal(compoundOrderingMeasurements.length,96);
});
await check('repeated HUD-ready signals cannot postpone an existing missing-snapshot deadline',()=>{
 const f=fixture();f.client.setPassiveVisible(true);f.client.setVisible(true);f.sockets[0].emit('open');f.advance(14000);for(let i=0;i<100;i++)f.sockets[0].emit('message',{type:'hud-ready',runId:'session1'});assert.equal(f.timers.size,1);f.advance(1000);assert.equal(f.sockets[0].closed,true);assert.equal(f.timers.size,1);f.client.dispose();
});
await check('a stale dispatched deadline cannot clear the next session deadline handle',()=>{
 const f=fixture();f.client.setPassiveVisible(true);f.client.setVisible(true);f.sockets[0].emit('open');const stale=[...f.timers.values()][0].action;f.setBootstrap({...f.bootstrap(),token:'next-token',runId:'session2'});f.client.bootstrapChanged();f.sockets[1].emit('open');stale();f.publish();assert.equal(f.timers.size,0);f.client.dispose();
});
await check('throwing close does not block deadline cleanup or recovery scheduling',()=>{
 const f=fixture();f.client.setPassiveVisible(true);f.client.setVisible(true);f.sockets[0].emit('open');f.sockets[0].throwClose=true;assert.doesNotThrow(()=>f.advance(15000));assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,1);f.advance(250);f.sockets[1].emit('open');f.publish();assert.equal(f.timers.size,0);f.client.dispose();
});
await check('mutation send exceptions reconnect without replaying the unconfirmed write',async()=>{
 const f=fixture();f.connect();f.sockets[0].throwSend=true;await assert.rejects(f.client.mutate('fan.setPreset',{preset:'soft'}));assert.equal(f.client.snapshot().connected,false);assert.equal(f.client.snapshot().busy,false);f.advance(250);f.sockets[1].emit('open');f.publish();assert.equal(f.sockets[1].sent.filter(r=>r.command==='fan.setPreset').length,0);assert.equal(f.timers.size,0);f.client.dispose();
});
// Passive consumers share the same authenticated transport and original backoff.
for(const [consumer,command,send] of [
 ['wallpaper','wallpaper.context',(c,d)=>c.sendWallpaper('wallpaper.context',{...d,appId:'480',visible:true})],
 ['wallpaper','wallpaper.status',(c,d)=>c.sendWallpaper('wallpaper.status',d)],
 ['hud','hud.status',(c,d)=>c.sendHud('hud.status',d)],
 ['hud','hud.ack',(c,d)=>c.sendHud('hud.ack',d,true)],
 ['updater','updater.status',(c,d)=>c.sendUpdater('updater.status',d)],
 ['updater','updater.request',(c,d)=>c.sendUpdater('updater.request',d)],
])await check(command+' send failure renews one transport without replay under1000 repeated demands',()=>{
 const f=fixture();f.setBootstrap({...f.bootstrap(),wallpaperProtocol:1,updaterProtocol:1});f.client.setPassiveDemand(consumer,true);const old=f.sockets[0];old.emit('open');assert.equal(f.client.snapshot().connected,true);old.throwSend=true;
 try{
  const originalAttempts=old.sendAttempts;
  assert.equal(send(f.client,{contextSeq:1}),false);
  assert.equal(old.sendAttempts,originalAttempts+1,'valid passive request must reach the injected send failure');
  assert.equal(f.client.snapshot().connected,false,'broken passive transport cannot remain reported connected');
  assert.equal(old.closed,true);assert.equal(f.timers.size,1);
  for(let n=0;n<1000;n++)assert.equal(send(f.client,{contextSeq:n+2}),false);
  assert.equal(old.sendAttempts,originalAttempts+1,'obsolete socket must not receive repeated send attempts');
  assert.equal(f.timers.size,1);assert.equal(f.sockets.length,1);
  f.advance(249);assert.equal(f.sockets.length,1);f.advance(1);assert.equal(f.sockets.length,2);
  f.sockets[1].emit('open');assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
  assert.equal(f.sockets[1].sent.length,0,'uncertain passive request must not replay on the new transport');
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});
await check('a local passive serialization failure retains a healthy socket without a recovery storm',()=>{
 const f=fixture();f.setBootstrap({...f.bootstrap(),wallpaperProtocol:1});f.client.setPassiveDemand('wallpaper',true);const socket=f.sockets[0];socket.emit('open');const cyclic={};cyclic.self=cyclic;
 try{assert.equal(f.client.sendWallpaper('wallpaper.status',cyclic),false);assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:1,visible:true}),false,'missing appId must be rejected locally');assert.equal(f.client.snapshot().connected,true);assert.equal(socket.closed,false);assert.equal(f.timers.size,0);assert.equal(f.client.sendWallpaper('wallpaper.neighbors',{}),false,'unadvertised prefetch stays disabled');assert.equal(socket.sent.length,0);assert.equal(socket.sendAttempts,0);}finally{f.client.dispose();}
});
await check('passive send failure rejects an in-flight business mutation without replay or false acknowledgement',async()=>{
 const f=fixture();f.setBootstrap({...f.bootstrap(),wallpaperProtocol:1});f.client.setPassiveDemand('wallpaper',true);f.connect();const pending=f.client.mutate('fan.setPreset',{preset:'soft'});const rejected=assert.rejects(pending);f.sockets[0].throwSend=true;
 try{assert.equal(f.client.sendWallpaper('wallpaper.status',{}),false);await rejected;assert.equal(f.client.snapshot().busy,false);f.advance(250);f.sockets[1].emit('open');f.publish();assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setPreset').length,1);assert.equal(f.client.snapshot().snapshot.ready,true);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
// A recovered connection must age out OLD outage debt through every existing
// transport failure route, while brief connections retain capped backoff.
const healthyRecoveryMeasurements=[];
for(const route of ['close','hud-send','wallpaper-send','updater-send','pause-send','snapshot-send','snapshot-deadline','wallpaper-deadline','mutation-send'])for(const stableMs of [0,30000])await check(route+' uses original stable-health threshold after '+stableMs+'ms',async()=>{
 const f=fixture();let pending;
 try{
  f.setBootstrap({...f.bootstrap(),wallpaperProtocol:1,updaterProtocol:1});
  f.client.setPassiveDemand('wallpaper',true);f.client.setPassiveDemand('hud',true);f.client.setPassiveDemand('updater',true);
  const sidebar=['pause-send','snapshot-send','snapshot-deadline','mutation-send'].includes(route);
  if(sidebar)f.client.setVisible(true);
  for(const delay of [250,1000,3000,10000]){
   f.sockets.at(-1).close();assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,delay);f.advance(delay);
  }
  const socket=f.sockets.at(-1);socket.emit('open');if(sidebar)f.publish();
  assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
  const idleSent=socket.sent.length;f.advance(stableMs);assert.equal(socket.sent.length,idleSent);assert.equal(f.timers.size,0);
  if(route.endsWith('-send'))socket.throwSend=true;
  if(route==='close')socket.close();
  if(route==='hud-send')assert.equal(f.client.sendHud('hud.status',{}),false);
  if(route==='wallpaper-send')assert.equal(f.client.sendWallpaper('wallpaper.status',{contextSeq:1}),false);
  if(route==='updater-send')assert.equal(f.client.sendUpdater('updater.status',{}),false);
  if(route==='pause-send')f.client.setVisible(false);
  if(route==='snapshot-send'||route==='snapshot-deadline')socket.emit('message',{type:'hud-ready',runId:f.bootstrap().runId,protocol:1});
  if(route==='snapshot-deadline')f.advance(15000);
  if(route==='wallpaper-deadline'){assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:1,appId:'480',visible:true}),true);f.advance(10000);}
  if(route==='mutation-send')pending=f.client.mutate('fan.setPreset',{preset:'soft'}).then(()=>null,error=>error);
  if(pending)assert.equal(typeof (await pending)?.message,'string');
  assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,1);
  const actual=[...f.timers.values()][0].delay,expected=stableMs>=30000?250:30000;
  healthyRecoveryMeasurements.push({route,stableMs,retryMs:actual,expectedRetryMs:expected});
  assert.equal(actual,expected,JSON.stringify(healthyRecoveryMeasurements.at(-1)));
  const writes=socket.sent.filter(m=>m.command!=='snapshot'&&!m.command.startsWith('wallpaper.')).length;
  f.advance(actual);const next=f.sockets.at(-1);next.emit('open');if(sidebar&&route!=='pause-send')f.publish();
  assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
  assert.equal(next.sent.some(m=>m.command!=='snapshot'),false,'Recovery must not replay uncertain passive/business payloads');
  assert.equal(socket.sent.filter(m=>m.command!=='snapshot'&&!m.command.startsWith('wallpaper.')).length,writes);
 }finally{f.client.dispose();}
 assert.equal(f.timers.size,0);
});
await check('a passive connection below thirty seconds cannot reset earlier outage backoff',()=>{
 const f=fixture();try{f.setBootstrap({...f.bootstrap(),wallpaperProtocol:1});f.client.setPassiveDemand('wallpaper',true);for(const delay of [250,1000,3000,10000]){f.sockets.at(-1).close();f.advance(delay);}f.sockets.at(-1).emit('open');f.advance(29999);f.sockets.at(-1).throwSend=true;assert.equal(f.client.sendWallpaper('wallpaper.status',{}),false);assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,30000);}finally{f.client.dispose();}
});

async function completeHiddenOpen(f,socket){
   socket.emit('open');assert.equal(f.client.snapshot().connected,true);
   assert.equal(f.client.snapshot().snapshot,null);assert.equal(socket.sent.length,1);
   const probe=socket.sent[0];assert.equal(probe.command,'snapshot');assert.notEqual(probe.subscribe,false);assert.match(probe.probeId,/^probe:fault-fixture:/);
   socket.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:probe.probeId,snapshot:f.snap()});
   await Promise.resolve();await Promise.resolve();
   assert.equal(f.client.snapshot().connected,true);assert.equal(f.client.snapshot().snapshot,null);
   assert.equal(socket.sent.length,2);assert.equal(socket.sent[1].command,'snapshot');assert.equal(socket.sent[1].subscribe,false);assert.equal(f.timers.size,0);
}
await check('the base Decky connection survives hidden QAM with zero business polling and reconnects offline',async()=>{
 const f=fixture();try{
  f.client.setPassiveDemand('connection',true);let socket=f.sockets.at(-1);await completeHiddenOpen(f,socket);
  f.advance(7200000);assert.equal(socket.sent.length,2);assert.equal(f.sockets.length,1);
  f.client.setVisible(true);f.publish();f.client.setVisible(false);assert.equal(f.client.snapshot().connected,true);assert.equal(f.client.snapshot().snapshot,null);
  const reads=socket.sent.filter(m=>m.command==='snapshot'&&m.subscribe!==false).length;
  socket.close();f.advance(250);socket=f.sockets.at(-1);await completeHiddenOpen(f,socket);
  f.advance(7200000);assert.equal(socket.sent.length,2);assert.equal(f.sockets.length,2);assert.equal(f.sockets[0].sent.filter(m=>m.command==='snapshot'&&m.subscribe!==false).length,reads);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}assert.equal(f.timers.size,0);
});
await check('a native QAM check follows a silently replaced binding before the sidebar mounts',async()=>{
 const f=fixture(),completions=[];
 f.client.deps.connectionCheckCompleted=()=>completions.push(f.client.connectionVerified(f.bootstrap().runId));
 try{
  f.client.setPassiveDemand('connection',true);
  const old=f.sockets[0];old.emit('open');
  const first=old.sent[0];
  old.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:first.probeId,snapshot:f.snap()});
  await Promise.resolve();await Promise.resolve();
  assert.deepEqual(completions,[true]);assert.equal(f.timers.size,0);
  const sent=old.sent.length,run=f.bootstrap().runId;
  f.setBootstrap({...f.bootstrap(),token:'inert-replacement'});
  let settled=false;
  const opening=f.client.checkConnectionOnOpen().then(value=>{settled=true;return value;});
  assert.equal(old.closed,true);assert.equal(old.sent.length,sent);assert.equal(f.sockets.length,2);
  const current=f.sockets[1];current.emit('open');
  const [probe]=current.sent;assert.equal(current.sent.length,1);assert.match(probe.probeId,/^probe:/);
  assert.equal(f.client.connectionChecking(run),true);
  old.emit('message',{type:'snapshot',runId:run,probeId:probe.probeId,snapshot:f.snap(2)});
  for(let i=0;i<8;i++)await Promise.resolve();
  assert.equal(settled,false,'The original opening must await its successor probe, not a separate check');
  assert.equal(f.client.connectionVerified(run),false);
  current.emit('message',{type:'snapshot',runId:run,probeId:probe.probeId,snapshot:{...f.snap(2),ready:false}});
  assert.equal(await opening,true);
  assert.deepEqual(completions,[true,true]);assert.equal(f.client.connectionVerified(run),true);
  assert.equal(f.client.snapshot().snapshot,null);assert.equal(f.client.snapshot().qamReadyReceipt,undefined);
  assert.deepEqual(current.sent.map(m=>[m.command,m.subscribe!==false]),[['snapshot',true],['snapshot',false]]);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('v4 repeated openings notice a closing transport before its delayed close event',async()=>{
 for(const state of [2,3])for(const visible of [false,true])for(const response of ['none','deferred']){
  const f=fixture();
  try{
   f.client.setPassiveDemand('connection',true);
   const runId=f.bootstrap().runId,old=f.sockets[0];old.emit('open');
   const retired=old.sent[0].probeId;assert(retired);
   if(visible)f.client.setVisible(true);
   if(response==='deferred')old.emit('message',{type:'snapshot',runId,probeId:retired,
     snapshot:{...f.snap(),ready:false,provenance:{kind:'unconfirmed'}}});
   const requests=old.sent.length,callbacks=[...f.timers.values()];
   // Neither the delayed close nor an old reply can be relied on for progress.
   old.readyState=state;
   await f.client.checkConnectionOnOpen();
   assert(old.closed,'closing probe still owns the next opening');
   assert.equal(old.sent.length,requests);
   const [retry]=f.timers.keys();
   for(let j=0;j<100;j++)await f.client.checkConnectionOnOpen();
   assert.equal(f.timers.size,1);assert.equal(f.timers.get(retry)?.due,250);
   f.advance(249);assert.equal(f.sockets.length,1);
   f.advance(1);assert.equal(f.sockets.length,2);
   const next=f.sockets[1];next.emit('open');
   assert.equal(next.sent.length,1);
   const probeId=next.sent[0].probeId;
   assert(probeId&&probeId!==retired);
   for(const cb of callbacks)cb.action();
   old.emit('close');old.emit('error');
   old.emit('message',{type:'snapshot',runId,probeId,snapshot:f.snap(99)});
   assert(!f.client.connectionVerified(runId));
   next.emit('message',{type:'snapshot',runId,probeId,snapshot:f.snap(2)});
   await Promise.resolve();await Promise.resolve();
   assert.equal(f.timers.size,0);
   assert(f.client.connectionVerified(runId));
   assert.equal(f.client.snapshot().snapshot?.revision,visible?2:undefined);
   assert([...old.sent,...next.sent].every(m=>m.command==='snapshot'));
  }finally{f.client.dispose();}
 }
});
await check('v4 repeated closing probes keep capped backoff and stop immediately on native OFF',async()=>{
 const f=fixture();
 try{
  f.client.setPassiveDemand('connection',true);
  for(const delay of [250,1000,3000,10000,30000,30000]){
   const old=f.sockets.at(-1),count=f.sockets.length;
   old.emit('open');assert.equal(old.sent.length,1);assert(old.sent[0].probeId);
   old.readyState=2;
   for(let i=0;i<100;i++)await f.client.checkConnectionOnOpen();
   assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,delay);
   f.advance(delay-1);assert.equal(f.sockets.length,count);
   f.advance(1);assert.equal(f.sockets.length,count+1);
   old.emit('close');old.emit('error');
  }
  const last=f.sockets.at(-1);last.emit('open');last.readyState=3;
  await f.client.checkConnectionOnOpen();
  const queued=[...f.timers.values()][0];assert.equal(queued.delay,30000);
  f.setBootstrap({...f.bootstrap(),revoked:true});
  await f.client.checkConnectionOnOpen();
  queued.action();f.advance(60000);
  assert.equal(f.sockets.length,7);assert.equal(f.timers.size,0);
  assert(f.sockets.every(s=>s.closed&&s.sent.length===1&&s.sent[0].command==='snapshot'));
 }finally{f.client.dispose();}
});
await check('closing during a probe and a sent setting keeps the original acknowledgement window',async()=>{
 for(const reply of [false,true]){
  const f=fixture();
  try{
   f.connect();f.client.setPassiveDemand('connection',true);
   const old=f.sockets[0],opening=f.client.checkConnectionOnOpen();
   const write=f.client.mutate('fan.setPreset',{preset:'soft'}).then(result=>result,()=>null);
   const sent=old.sent.find(m=>m.command==='fan.setPreset');assert(sent);
   old.readyState=2;
   for(let i=0;i<100;i++)await f.client.checkConnectionOnOpen();
   assert(!old.closed);assert(f.client.snapshot().busy);
   if(reply)old.emit('message',{type:'reply',id:sent.id,runId:'session1',ok:true,result:{applied:true}});
   old.emit('close');await opening;
   assert.equal((await write)?.applied,reply?true:undefined);
   f.advance(250);assert.equal(f.sockets.length,2);
   const next=f.sockets[1];next.emit('open');
   old.emit('message',{type:'reply',id:sent.id,runId:'session1',ok:true,result:{applied:true}});
   assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setPreset').length,1);
   assert(next.sent.every(m=>m.command==='snapshot'));
  }finally{f.client.dispose();}
 }
});
await check('QAM checks during remote-close backoff share the successor probe, not the retired reply',async()=>{
 const f=fixture();try{
  f.client.setPassiveDemand('connection',true);
  const old=f.sockets[0];old.emit('open');
  const retired=old.sent.find(m=>m.probeId);assert(retired);
  const run=f.bootstrap().runId;
  assert.equal(f.client.connectionReady(run),true);
  assert.equal(f.client.connectionVerified(run),false);
  old.readyState=2;
  assert.equal(f.client.connectionDiagnostic(run),'socket-closing');
  assert.equal(f.client.connectionReady(run),false);
  old.close();
  assert.equal(f.client.snapshot().connected,false);
  assert.equal(f.timers.size,1);
  const [retry]=f.timers.keys();
  const due=f.timers.get(retry).due;
  f.advance(100);
  assert.equal(await f.client.checkConnectionOnOpen(),false);
  assert.equal(await f.client.checkConnectionOnOpen(),false);
  assert.equal(f.timers.size,1);assert.equal(f.timers.get(retry).due,due);
  old.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:retired.probeId,snapshot:f.snap()});
  assert.equal(f.client.snapshot().snapshot,null);
  f.advance(149);assert.equal(f.sockets.length,1);
  f.advance(1);assert.equal(f.sockets.length,2);
  const current=f.sockets[1];
  assert.equal(f.client.connectionDiagnostic(run),'socket-connecting');
  assert.equal(f.client.connectionReady(run),false);
  current.emit('open');
  const [probe]=current.sent;assert.equal(current.sent.length,1);
  assert(probe.probeId);assert.notEqual(probe.probeId,retired.probeId);
  old.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:retired.probeId,snapshot:f.snap(2)});
  assert.equal(f.client.snapshot().connectionTest.pending,true);
  assert.equal(f.client.connectionVerified(run),false);
  assert.equal(f.client.snapshot().qamReadyReceipt,undefined);
  current.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:probe.probeId,snapshot:{...f.snap(),ready:false}});
  await Promise.resolve();await Promise.resolve();
  assert.equal(f.client.snapshot().connected,true);
  assert.equal(f.client.snapshot().connectionTest.pending,false);
  assert.equal(f.client.connectionDiagnostic(run),'connected');
  assert.equal(f.client.connectionVerified(run),true);
  assert.equal(f.client.snapshot().qamReadyReceipt,undefined);
  assert.equal(f.client.snapshot().snapshot,null);
  assert.deepEqual(current.sent.map(m=>[m.command,m.subscribe!==false]),[['snapshot',true],['snapshot',false]]);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}assert.equal(f.timers.size,0);
});
await check('malformed bootstrap is safely retried until a corrected local binding arrives even if its event was missed',async()=>{
 const f=fixture();try{const boot=f.bootstrap();f.setBootstrap({...boot,endpoint:'ws://remote.invalid/mirror'});f.client.setPassiveDemand('connection',true);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,1);
  f.setBootstrap(boot);f.advance(250);assert.equal(f.sockets.length,1);await completeHiddenOpen(f,f.sockets[0]);assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('an error without a close callback still rejoins the single recovery path',async()=>{
 const f=fixture();try{f.client.setPassiveDemand('connection',true);const old=f.sockets[0];await completeHiddenOpen(f,old);old.close=()=>{old.closed=true;};old.emit('error');assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,1);f.advance(250);await completeHiddenOpen(f,f.sockets[1]);assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
await check('unknown protocol failure recovers transport without replaying an unconfirmed operation',async()=>{
 const f=fixture();try{f.client.setPassiveDemand('connection',true);f.connect();const pending=f.client.mutate('fan.setPreset',{preset:'soft'});const rejected=assert.rejects(pending);
  f.sockets[0].emit('message','{invalid');await rejected;assert.equal(f.timers.size,1);f.advance(250);f.sockets[1].emit('open');f.publish();assert.equal(f.client.snapshot().snapshot.ready,true);
  assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setPreset').length,1);
 }finally{f.client.dispose();}
});
await check('native OFF revocation stops the base connection and every queued retry',()=>{
 const f=fixture();try{f.client.setPassiveDemand('connection',true);f.sockets[0].emit('open');f.sockets[0].close();assert.equal(f.timers.size,1);f.setBootstrap({revoked:true});f.client.bootstrapChanged();f.advance(86400000);assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);assert.equal(f.client.snapshot().connected,false);}finally{f.client.dispose();}
});


const platformClockMeasurements=[];
function platformClient(clock){
 const isolated={exports:{}};
 vm.runInNewContext(clientCode,{module:isolated,exports:isolated.exports,structuredClone,
  Date:{now:()=>clock.wall},performance:{now:()=>clock.elapsed},
  require:loadClientImport});
 return isolated.exports.MirrorClient;
}
await check('wake before queued deadlines renews only stale reads and ignores retired callbacks',async()=>{
 for(const mode of ['late-tag','silent','connecting','push','deferred','withdrawn','rebound','wall-only']){
  const clock={elapsed:0,wall:1700000000000},f=fixture({Client:platformClient(clock),platformClock:true});
  const {client,sockets,timers}=f,runId=f.bootstrap().runId;
  try{
   client.setPassiveDemand('connection',true);
   const old=sockets[0];
   if(mode==='connecting')void client.checkConnectionOnOpen();else old.emit('open');
   const id=client.probe.id,oldCallbacks=[...timers.values()];
   const reply=(socket,probeId,generation)=>socket.emit('message',{type:'snapshot',runId,probeId,
     snapshot:{...f.snap(generation),generation}});
   if(mode==='push')f.publish(old);
   if(mode==='deferred')old.emit('message',{type:'snapshot',runId,probeId:id,
     snapshot:{...f.snap(),ready:false,provenance:{kind:'unconfirmed'}}});
   // Neither the browser's task queue nor its monotonic clock needs to
   // progress with the wall clock. Exercise both orders without firing timers.
   clock.wall+=12*3600000;
   clock.elapsed=mode==='wall-only'?14999:mode==='connecting'?10000:mode==='silent'?15000:12*3600000;
   if(mode==='withdrawn')f.setBootstrap({...f.bootstrap(),revoked:true});
   if(mode==='rebound')f.setBootstrap({...f.bootstrap(),token:'new-fixture-binding'});
   if(mode==='late-tag')reply(old,id,1);
   else for(let i=0;i<100;i++)void client.checkConnectionOnOpen();
   await Promise.resolve();await Promise.resolve();
   if(mode==='withdrawn'){
    for(const cb of oldCallbacks)cb.action();
    assert(old.closed);assert.equal(timers.size,0);assert.equal(sockets.length,1);continue;
   }
   const retain=['wall-only','push','deferred','late-tag'].includes(mode);
   assert.equal(old.closed,!retain,mode);
   if(!retain){
    if(mode!=='rebound'){
     assert.deepEqual([...timers.values()].map(t=>t.delay),[250],mode);
     f.advance(250);
    }
    assert.equal(sockets.length,2);sockets[1].emit('open');
   }
   const next=sockets.at(-1),nonce=next.sent.at(-1).probeId;
   assert(nonce);assert.equal(nonce===id,mode==='wall-only');
   if(mode!=='wall-only'){
    for(const cb of oldCallbacks)cb.action();
    reply(old,id,99);
    assert(!client.connectionVerified(runId));assert.equal(client.probe.id,nonce);
   }
   assert.equal(sockets.flatMap(s=>s.sent).filter(m=>m.probeId).length,
     mode==='wall-only'||mode==='connecting'?1:2,mode);
   reply(next,nonce,2);await Promise.resolve();await Promise.resolve();
   assert(client.connectionVerified(runId));assert.equal(timers.size,0);
   assert(sockets.every(s=>s.sent.every(m=>m.command==='snapshot')));
  }finally{client.dispose();assert.equal(timers.size,0);}
 }
});
await check('a second overdue echo cannot start an endless chain of hidden reads',async()=>{
 const clock={elapsed:0,wall:0},f=fixture({Client:platformClient(clock),platformClock:true});
 try{
  f.client.setPassiveDemand('connection',true);
  const old=f.sockets[0];old.emit('open');
  for(let i=0;i<2;i++){
   const probeId=f.client.probe.id;
   clock.elapsed+=15000;
   old.emit('message',{type:'snapshot',runId:'session1',probeId,snapshot:f.snap()});
   await Promise.resolve();await Promise.resolve();
   assert.equal(f.client.connectionVerified('session1'),false);
   assert.equal(old.closed,i===1);assert.equal(old.sent.length,2);
  }
  assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
  f.client.dispose();f.advance(30000);assert.equal(f.sockets.length,1);
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});
await check('wake opening claims one overdue transport retry without bypassing capped backoff',async()=>{
 const clock={elapsed:0,wall:0},f=fixture({Client:platformClient(clock),platformClock:true});
 try{
  f.client.setPassiveDemand('connection',true);
  for(const delay of [250,1000,3000,10000,30000,30000]){
   const size=f.sockets.length,old=f.sockets.at(-1);
   old.emit('close');
   const [timer]=f.timers.values();assert.equal(timer.delay,delay);
   clock.wall+=12*3600000;clock.elapsed+=delay-1;
   for(let i=0;i<100;i++)void f.client.checkConnectionOnOpen();
   assert.equal(f.sockets.length,size);assert.equal(f.timers.size,1);
   clock.elapsed++;
   void f.client.checkConnectionOnOpen();
   assert.equal(f.sockets.length,size+1,'an overdue retry still waits for the browser task queue');
   timer.action();assert.equal(f.sockets.length,size+1);assert.equal(f.timers.size,1);
  }
  await completeHiddenOpen(f,f.sockets.at(-1));
  assert(f.client.connectionVerified('session1'));
  const count=f.sockets.length;
  f.sockets.at(-1).close();
  const [cb]=f.timers.values();clock.elapsed+=3600000;
  f.setBootstrap({...f.bootstrap(),revoked:true});
  void f.client.checkConnectionOnOpen();cb.action();
  assert.equal(f.sockets.length,count);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});
await check('wake drains a queued write timeout once without shortening or replaying the setting',async()=>{
 for(const elapsed of [3999,4000,12*3600000]){
  const clock={elapsed:0,wall:1700000000000},f=fixture({Client:platformClient(clock),platformClock:true});
  const {client,sockets,timers}=f,runId=f.bootstrap().runId;
  try{
   client.setPassiveDemand('connection',true);
   const socket=sockets[0];socket.emit('open');client.setVisible(true);f.publish(socket);
   const write=client.mutate('fan.setPreset',{preset:'soft'}).then(result=>result,()=>null);
   const sent=socket.sent.at(-1);assert.equal(sent.command,'fan.setPreset');
   const timeout=timers.get(client.pending.timer);
   clock.wall+=12*3600000;clock.elapsed=elapsed;
   for(let i=0;i<100;i++)void client.checkConnectionOnOpen();
   await Promise.resolve();
   assert.equal(client.snapshot().busy,elapsed<4000);
   socket.emit('message',{type:'reply',id:sent.id,runId,ok:true,result:{applied:true}});
   assert.equal((await write)?.applied,elapsed<4000?true:undefined);
   timeout.action();
   const probeId=client.probe?.id;assert(probeId);
   socket.emit('message',{type:'snapshot',runId,probeId,snapshot:{...f.snap(2),generation:2}});
   await Promise.resolve();await Promise.resolve();
   assert(client.connectionVerified(runId));assert.equal(client.snapshot().snapshot.generation,2);
   assert.equal(socket.sent.filter(m=>m.command!=='snapshot').length,1);
   assert.equal(sockets.length,1);assert.equal(timers.size,0);
  }finally{client.dispose();assert.equal(timers.size,0);}
 }
});
for(const stableMs of [1000,30000])for(const wallJumpMs of [3600000,-3600000])await check('platform monotonic connection health survives '+wallJumpMs+'ms wall jump after '+stableMs+'ms',()=>{
 const clock={elapsed:0,wall:1700000000000},f=fixture({Client:platformClient(clock),platformClock:true});
 try{
  f.client.setVisible(true);
  for(const delay of [250,1000,3000,10000]){f.sockets.at(-1).close();f.advance(delay);}
  const socket=f.sockets.at(-1);socket.emit('open');f.publish();assert.equal(f.timers.size,0);
  const sent=socket.sent.length;f.advance(stableMs);clock.elapsed=stableMs;clock.wall+=stableMs+wallJumpMs;
  assert.equal(socket.sent.length,sent);assert.equal(f.timers.size,0);
  socket.close();const retry=[...f.timers.values()];assert.equal(retry.length,1);
  const expected=stableMs>=30000?250:30000;
  const measured={stableMs,wallJumpMs,actualRetryMs:retry[0].delay,expectedRetryMs:expected,extraHealthyTraffic:socket.sent.length-sent};
  platformClockMeasurements.push(measured);console.log(JSON.stringify({platformClockMeasurement:measured}));
  assert.equal(retry[0].delay,expected,'wall-clock changes cannot refund or retain the monotonic stable-health backoff');
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});
await check('platform monotonic connection probe measures elapsed work through a wall-clock jump',async()=>{
 const clock={elapsed:0,wall:1700000000000},f=fixture({Client:platformClient(clock),platformClock:true});
 try{
  f.connect();const socket=f.sockets.at(-1),pending=f.client.testConnection();
  const request=socket.sent.at(-1);clock.elapsed=1000;clock.wall+=3601000;f.advance(1000);
  socket.emit('message',{type:'snapshot',runId:f.bootstrap().runId,probeId:request.probeId,snapshot:f.snap(2)});
  const result=await pending;assert.equal(result.elapsedMs,1000,'probe elapsed time must use the same monotonic clock');
  assert.equal(f.timers.size,0);assert(socket.sent.every(message=>message.command==='snapshot'));
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});

if(validation!==undefined){
 displayOwnerDirectory(validation);
 fs.mkdirSync(validation,{recursive:true});
 displayOwnerDirectory(validation);
 const report={status:'passed',cases:cases.length,results:cases,platformClockMeasurements,healthyRecoveryMeasurements,compoundOrderingMeasurements,realProcesses:false,realSettings:false,clock:'virtual'};
 fs.writeFileSync(path.join(validation,reportName),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}
console.log(JSON.stringify({status:'passed',mirrorHangCases:cases.length}));
