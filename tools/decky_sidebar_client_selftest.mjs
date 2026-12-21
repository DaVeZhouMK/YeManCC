// Actual shipped client, browser IO/clock replaced with fakes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
const originalMissingBootstrapCase='missing bootstrap uses one capped local retry and recovers after a missed native event';
const tdpReceiptCase='TDP terminal diagnostic only follows the sent current operation';
const connectingPauseCase='hiding before OPEN does not restart the shared transport';
const restoredPauseFailureCase='hidden restored snapshot pause failure creates one recovery despite repeated stale packets';
const actionTimeoutCase='timeout never resends a possibly applied action';
const remoteCloseCase='close rejects inflight mutation and reconnect does not replay it';
const outageBackoffCase='visible sidebar recovers beyond three failures with capped outage backoff';
const lateBootstrapCase='late native bootstrap event replaces the cold retry immediately without duplicate work';
const manualConnectionCase='connection test reconnects existing binding without replaying writes';
const selectionArgs=process.argv.slice(2);
let exactCase=null,commandLifetimeOnly=false,legacyArtifactArgument=null,restartVariant=null,stdoutOnly=false;
for(let i=0;i<selectionArgs.length;i++){
 const argument=selectionArgs[i];
 if(argument==='--stdout'){assert(!stdoutOnly,'CLIENT_STDOUT_DUPLICATE');stdoutOnly=true;continue;}
 if(argument.startsWith('--restart-variant=')){assert(restartVariant===null,'CLIENT_VARIANT_DUPLICATE');restartVariant=argument.slice('--restart-variant='.length);assert(['visible-after-opening-timeout','hidden-proof-lifetimes','native-reply-proof','disconnect-diagnostics','open-before-first-reply','plugin-disposal-sources','entry-factory-activation','official-import-lifetime','official-import-no-replay','client-diagnostic','snapshot-delivery-refusal','snapshot-ingress-loss'].includes(restartVariant),'CLIENT_VARIANT_UNKNOWN');continue;}
 if(argument==='--command-lifetime'){
  assert(!commandLifetimeOnly,'CLIENT_CASE_SELECTION_DUPLICATE');commandLifetimeOnly=true;continue;
 }
 if(argument==='--case'||argument.startsWith('--case=')){
  assert(exactCase===null,'CLIENT_CASE_SELECTION_DUPLICATE');
  const value=argument==='--case'?selectionArgs[++i]:argument.slice('--case='.length);
  assert(typeof value==='string'&&value.length>0&&!value.startsWith('--'),'CLIENT_CASE_SELECTION_EMPTY');
  assert([originalMissingBootstrapCase,tdpReceiptCase,connectingPauseCase,restoredPauseFailureCase,actionTimeoutCase,remoteCloseCase,outageBackoffCase,lateBootstrapCase,manualConnectionCase,'late tagged connection reply cannot report retired readiness','non-loopback bootstrap rejected','restart run ID disconnects and no mutation replay','port zero and out-of-range bootstrap are rejected',"24 mixed restart cycles fence silent connections old replies deadlines and duplicate edges","OPEN wallpaper context without response times out and recovers without replay","wallpaper timeout never replays an uncertain business write",'malformed snapshot rejects instead of crashing React','request freezes identity/generation/revision and args','slider rendered revision change rejects before sending any mutation'].includes(value),'CLIENT_CASE_SELECTION_UNKNOWN');
  exactCase=value;continue;
 }
 // Original parent callers also pass a redundant absolute directory.
 assert(typeof argument==='string'&&argument.length>0&&!argument.startsWith('-')&&path.isAbsolute(argument)&&legacyArtifactArgument===null,'CLIENT_ARGUMENT_UNKNOWN:'+argument);
 legacyArtifactArgument=argument;
}
assert(!(exactCase!==null&&commandLifetimeOnly),'CLIENT_CASE_SELECTION_CONFLICT');
assert(restartVariant===null||exactCase==='restart run ID disconnects and no mutation replay','CLIENT_VARIANT_CASE_CONFLICT');
assert(!stdoutOnly||legacyArtifactArgument===null,'CLIENT_STDOUT_ARTIFACT_CONFLICT');
const artifactRoot=process.env.YMCC_DECKY_ARTIFACT_ROOT;
stdoutOnly ||= artifactRoot===undefined;
let rawPath=null;
if(!stdoutOnly){
 assert(artifactRoot.trim(),'CLIENT_ARTIFACT_ROOT_EMPTY');
 rawPath=path.resolve(artifactRoot,'validation/MIRROR-CLIENT-SELFTEST.json');
 if(fs.lstatSync(rawPath,{throwIfNoEntry:false}))throw new Error('Refusing to overwrite existing mirror client selftest raw: '+rawPath);
}
const skipped=[];
const {performanceModelModule}=await import('./fixtures/decky_game_memory_store.mjs');
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root,'package.json'));
const { transformSync } = require('esbuild');
const contextModule={exports:{}};
vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'decky-plugin/src/steamRunningContext.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:contextModule,exports:contextModule.exports});
// Execute the same shared display DTO validator that the shipped client imports.
const gameContextModule={exports:{}};
let steamDisplayIdReads=0;
vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'src/bridge/gameSteamContextModel.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,
 {module:gameContextModule,exports:gameContextModule.exports,BigInt:value=>{steamDisplayIdReads++;return BigInt(value);}});
const openingDeadlineObservations=[],optionalContextObservations=[];
const module = { exports: {} };
vm.runInNewContext(transformSync(fs.readFileSync(process.env.YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE||path.join(root,'decky-plugin/src/mirrorClient.ts'),'utf8'), { loader:'ts',format:'cjs' }).code,
  { module,exports:module.exports,structuredClone,require: name => { if(name==='./performanceModel')return performanceModelModule;if(name==='./steamRunningContext')return contextModule.exports;if(name==='../../src/bridge/gameSteamContextModel')return gameContextModule.exports; throw new Error('Unexpected external dependency'); } });
const { MirrorClient } = module.exports;
// Consume the actual entry-point provider expression. It must reread the
// current native window property, including a binding supplied after startup.
const ts=require('typescript'),entryText=fs.readFileSync(process.env.YMCC_FAN_UI_SOURCE_OVERRIDE||path.join(root,'decky-plugin/src/index.tsx'),'utf8');
const entryTree=ts.createSourceFile('index.tsx',entryText,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const entryFactory=entryTree.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='createYmccPlugin'&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword));
const entryStatements=entryFactory?.body?.statements??entryTree.statements;
const clientDeclaration=entryStatements.filter(ts.isVariableStatement).flatMap(node=>[...node.declarationList.declarations]).find(node=>node.name.getText(entryTree)==='client');
assert(clientDeclaration&&ts.isNewExpression(clientDeclaration.initializer)&&clientDeclaration.initializer.expression.getText(entryTree)==='MirrorClient','Actual entry-point MirrorClient owner missing');
const provider=clientDeclaration.initializer.arguments[0].properties.find(node=>ts.isPropertyAssignment(node)&&node.name.getText(entryTree)==='bootstrap');
assert(provider&&ts.isArrowFunction(provider.initializer),'Actual entry-point bootstrap provider missing');
const readBootstrap=host=>vm.runInNewContext('('+provider.initializer.getText(entryTree)+')',{window:host});
// Scoped execution reuses the original consumers; inherited full-suite failures
// remain failures, and skipped names are never counted as executed.
const lifetimeCases=new Set([
 'hidden/unloaded releases socket and timers','old view packets ignored after hide',
 'request freezes identity/generation/revision and args','second mutation cannot overlap first',
 actionTimeoutCase,remoteCloseCase,
 'power not ready rejects changes without send','fan requests do not include game identity',
 'new native run cancels old mutation, never replays into new host',
 'slider accepts only the exact rendered snapshot','slider rendered revision change rejects before sending any mutation',
 'slider game identity cannot migrate to a different foreground game',
 'monitor accepts one boolean intent without requiring a game or fan permission',
 'hiding during busy admission preserves one accepted write until its reply',
 'a timeout observer hiding the last page cannot restart paused passive snapshot demand',
 ...['hud','wallpaper','updater'].map(c=>'failed hidden pause recovers '+c+' transport without replaying an uncertain action')
]);
const cases=[],visibleReconnectRows=[],openingReadMeasurements=[],startupDeadlineRows=[],disconnectObservations=[];
const tdpReceiptObservations=[];
const lateProbeNotifications=[];
async function writeRaw(failure=null) {
 const results=failure?[...cases,{name:failure.name,status:'failed',error:failure.error?.stack||String(failure.error)}]:cases;
 const raw={disconnectObservations,optionalContextObservations,openingDeadlineObservations,restartVariant,visibleReconnectRows,openingReadMeasurements,startupDeadlineRows,project:'YMCC Decky 侧边栏',cases:results.length,selection:exactCase!==null?'exact-case':commandLifetimeOnly?'command-lifetime':'all',...(exactCase!==null?{selectedCases:[exactCase]}:{}),skipped,results,realSockets:false,hardware:false,productionClientSource:true};
 if(failure)Object.assign(raw,{status:'failed',executed:results.length,passed:cases.length,failed:1,stoppedEarly:true,remaining:{status:'NOT_RUN',afterCase:failure.name,scope:'All subsequent check calls were not reached; their selection was not evaluated and they are excluded from passed and skipped.'}});
 if(tdpReceiptObservations.length)raw.tdpReceiptObservations=tdpReceiptObservations;
 if(lateProbeNotifications.length)raw.lateProbeNotifications=lateProbeNotifications;
 if(stdoutOnly){await new Promise((resolve,reject)=>process.stdout.write(JSON.stringify(raw)+'\n',error=>error?reject(error):resolve()));return;}
 fs.mkdirSync(path.dirname(rawPath),{recursive:true});
 const fd=fs.openSync(rawPath,'wx');
 try{fs.writeFileSync(fd,JSON.stringify(raw,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
async function check(name,action) { if((exactCase!==null&&name!==exactCase)||(commandLifetimeOnly&&!lifetimeCases.has(name))){skipped.push(name);return;}try{await action();cases.push({name,status:'passed'});}catch(error){try{await writeRaw({name,error});}catch(rawError){console.error('Failed to emit mirror client selftest failure receipt to '+(rawPath??'stdout')+':',rawError);}throw new Error(name+': '+error.message,{cause:error});} }
function fixture({boot=true,steam,now}={}) {
  const timers=new Map(); const sockets=[];let next=0;
  const bootstrap={endpoint:'ws://127.0.0.1:12345/mirror',token:'TEST-ONLY',runId:'run-1'};
  class Socket {
    listeners=new Map();sent=[];closed=false;
    constructor(url){this.url=url;sockets.push(this);}
    addEventListener(e,f){this.listeners.set(e,f);}
    send(value){this.sent.push(JSON.parse(value));}
    close(code){this.closeCode=code;this.closed=true;this.listeners.get('close')?.();}
    emit(e,value){this.listeners.get(e)?.({data:typeof value==='string'?value:JSON.stringify(value)});}
  }
  const nativeWindow={__YMCC_DECKY_MIRROR__:boot?bootstrap:undefined};
  const deps={bootstrap:readBootstrap(nativeWindow),socket:url=>new Socket(url),schedule:(action,delay)=>{const id=++next;timers.set(id,{action,delay});return id;},cancel:id=>timers.delete(id),clientId:'test-client',steam,now};
  const client=new MirrorClient(deps);
  const fireDelay=delay=>{const pair=[...timers].find(([,t])=>t.delay===delay);assert.ok(pair,`No timer ${delay}`);timers.delete(pair[0]);pair[1].action();};
  const snapshot=(revision=1)=>({runId:'run-1',generation:1,revision,ready:true,game:{label:'A',identity:'app:480:pid101:birthA',fields:{acMode:{value:'balanced',supported:true,choices:[{data:'balanced',label:'平衡'}]}}},fan:{supported:true,enabled:true,preset:'soft',choices:[{data:'soft',label:'轻柔'}]}});
  const connect=()=>{client.setVisible(true);const socket=sockets.at(-1);socket.emit('open');socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snapshot()});return socket;};
  return {nativeWindow,client,sockets,timers,bootstrap,fireDelay,snapshot,connect,makeBootstrapAvailable:()=>{nativeWindow.__YMCC_DECKY_MIRROR__=bootstrap;}};
}
// These lease assertions extend the one original missing-native-binding case.
// They have no standalone producer, case IDs or additional parent/release gate.
async function verifyBootstrapWaitOwnership(){
 const flush=async()=>{for(let n=0;n<80;n++)await Promise.resolve();};
 const verify=async(_detail,action)=>{await action();};
await verify('binding withdrawn before queued availability callback keeps the original observation lease and spent backoff',async()=>{
 const f=fixture({boot:false});try{let called=0;f.client.waitForBootstrap({},()=>called++);f.makeBootstrapAvailable();f.fireDelay(250);f.nativeWindow.__YMCC_DECKY_MIRROR__=undefined;await flush();assert.equal(called,0,'withdrawn native binding cannot consume one-shot notification');assert.equal(f.timers.size,1,'withdrawn binding keeps one original observation retry');assert.equal([...f.timers.values()][0].delay,1000,'withdrawn binding cannot refill spent backoff');assert.equal(f.sockets.length,0);f.makeBootstrapAvailable();f.fireDelay(1000);await flush();assert.equal(called,1);assert.equal(f.timers.size,0);assert.equal(f.sockets.length,0);}finally{f.client.dispose();}
});
await verify('local-only long wait observes actual provider but grants no socket until explicit feature demand',async()=>{
 const f=fixture({boot:false});try{
  f.bootstrap.wallpaperProtocol=1;let notices=0;const owner={};
  const stop=f.client.waitForBootstrap(owner,()=>{notices++;f.client.bootstrapChanged();f.client.setPassiveDemand('wallpaper',true);});
  assert.equal(f.timers.size,1);assert.equal(f.sockets.length,0);assert.equal(f.client.waitForBootstrap(owner,()=>assert.fail('duplicate callback')),stop);
  for(const delay of [250,1000,3000,10000,30000,30000]){assert.equal([...f.timers.values()][0].delay,delay);f.fireDelay(delay);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,1);}
  f.makeBootstrapAvailable();f.fireDelay(30000);assert.equal(f.sockets.length,0);await flush();assert.equal(notices,1);assert.equal(f.sockets.length,1);
  f.sockets[0].emit('open');assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);assert.equal(f.sockets[0].sent.length,0);stop();
 }finally{f.client.dispose();}assert.equal(f.timers.size,0);
});
await verify('available binding only notifies asynchronously and never activates transport by itself',async()=>{
 const f=fixture();try{let called=0;f.client.waitForBootstrap({},()=>called++);assert.equal(called,0);assert.equal(f.sockets.length,0);await flush();assert.equal(called,1);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
await verify('two waiting feature owners share one timer and releasing one keeps the original deadline',async()=>{
 const f=fixture({boot:false});try{const seen=[];const a=f.client.waitForBootstrap({},()=>seen.push('a'));f.client.waitForBootstrap({},()=>seen.push('b'));const id=[...f.timers.keys()][0];a();assert.equal(f.timers.size,1);assert(f.timers.has(id));f.makeBootstrapAvailable();f.fireDelay(250);await flush();assert.deepEqual(seen,['b']);assert.equal(f.timers.size,0);assert.equal(f.sockets.length,0);}finally{f.client.dispose();}
});
await verify('cancelled local retry delivered in the same socket epoch cannot erase a later waiter retry',async()=>{
 const f=fixture({boot:false});try{let notices=0;const stop=f.client.waitForBootstrap({},()=>notices++),late=[...f.timers.values()][0].action;stop();assert.equal(f.timers.size,0);f.client.waitForBootstrap({},()=>notices++);const id=[...f.timers.keys()][0];assert.equal([...f.timers.values()][0].delay,1000);late();assert(f.timers.has(id));assert.equal(f.timers.size,1);f.makeBootstrapAvailable();f.fireDelay(1000);await flush();assert.equal(notices,1);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
await verify('local binding wait beside a healthy HUD does not close or duplicate its socket',async()=>{
 const f=fixture();try{f.bootstrap.hudProtocol=1;const socket=f.connect();f.client.setPassiveDemand('hud',true);f.client.setVisible(false);f.nativeWindow.__YMCC_DECKY_MIRROR__=undefined;let called=0;f.client.waitForBootstrap({},()=>called++);assert.equal(socket.closed,false);assert.equal(f.sockets.length,1);assert.equal(f.timers.size,1);f.makeBootstrapAvailable();f.fireDelay(250);await flush();assert.equal(called,1);assert.equal(socket.closed,false);assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
await verify('last network owner hiding cannot revoke a separate feature binding wait',async()=>{
 const f=fixture({boot:false});try{let called=0;f.client.setVisible(true);const late=[...f.timers.values()][0].action;f.client.waitForBootstrap({},()=>called++);f.client.setVisible(false);assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,1000);late();assert.equal(f.timers.size,1);f.makeBootstrapAvailable();f.fireDelay(1000);await flush();assert.equal(called,1);assert.equal(f.timers.size,0);assert.equal(f.sockets.length,0);}finally{f.client.dispose();}
});
for(const raw of [{runId:'native-revoked',revoked:true},{endpoint:'ws://example.com:12345/mirror',token:'fake',runId:'wrong',wallpaperProtocol:1},{endpoint:'ws://127.0.0.1:0/mirror',token:'fake',runId:'wrong',wallpaperProtocol:1},{endpoint:'ws://127.0.0.1:12345/mirror',runId:'missing-token',wallpaperProtocol:1}])await verify('available OFF or invalid binding ends observation without bypassing protocol/address identity '+raw.runId+String(raw.endpoint??''),async()=>{
  const f=fixture({boot:false});try{
   let called=0;f.client.waitForBootstrap({},()=>{called++;if(f.nativeWindow.__YMCC_DECKY_MIRROR__?.wallpaperProtocol===1)f.client.setPassiveDemand('wallpaper',true);});
   f.nativeWindow.__YMCC_DECKY_MIRROR__=raw;f.fireDelay(250);await flush();assert.equal(called,1);assert.equal(f.sockets.length,0);
   // The one-shot observation has ended. An explicit passive owner still owns
   // the original capped retry while this malformed binding remains unusable.
   const passiveRequested=raw.wallpaperProtocol===1;
   assert.equal(f.timers.size,passiveRequested?1:0,'Only explicit passive demand may retain its original retry');
   const late=[...f.timers.values()].map(timer=>timer.action);
   if(passiveRequested)assert.equal([...f.timers.values()][0].delay,250,'The explicit owner uses the original first backoff');
   f.client.setPassiveDemand('wallpaper',false);assert.equal(f.timers.size,0,'Released demand leaves no observation or transport timer');
   for(const action of late)action();await flush();assert.equal(called,1);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,0,'A cancelled retry cannot revive released demand');
  }finally{f.client.dispose();}
});
await verify('invalid native-binding storms preserve spent retry deadlines and a valid correction connects immediately',async()=>{
 const invalidBindings=[
  {endpoint:'ws://example.com:12345/mirror',token:'fake',runId:'wrong'},
  {endpoint:'ws://127.0.0.1:0/mirror',token:'fake',runId:'wrong'},
  {endpoint:'ws://127.0.0.1:70000/mirror',token:'fake',runId:'wrong'},
  {endpoint:'ws://127.0.0.1:12345/mirror',runId:'missing-token'},
  {endpoint:'ws://127.0.0.1:12345/mirror',token:'fake'},
  {endpoint:'ws://127.0.0.1:12345/mirror',token:'x'.repeat(129),runId:'wrong'}
 ];
 for(const demand of ['visible','hud','wallpaper','updater'])for(const phase of ['cold','withdrawn'])for(const raw of invalidBindings){
  const f=fixture();try{
   Object.assign(f.bootstrap,{hudProtocol:1,wallpaperProtocol:1,updaterProtocol:1});
   if(phase==='cold')f.nativeWindow.__YMCC_DECKY_MIRROR__=raw;
   if(demand==='visible')f.client.setVisible(true);else f.client.setPassiveDemand(demand,true);
   if(phase==='withdrawn'){
    const old=f.sockets[0];old.emit('open');
    if(demand==='visible')old.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot()});
    f.nativeWindow.__YMCC_DECKY_MIRROR__=raw;f.client.bootstrapChanged();assert.equal(old.closed,true);
   }
   const socketCount=f.sockets.length;
   for(const delay of [250,1000,3000,10000,30000,30000]){
    const id=[...f.timers.keys()][0];assert.equal(f.timers.size,1);assert.equal(f.timers.get(id).delay,delay);
    for(let n=0;n<128;n++)f.client.bootstrapChanged();
    assert(f.timers.has(id),'Invalid binding notifications must preserve the existing retry handle and deadline');
    assert.equal(f.timers.size,1);assert.equal(f.sockets.length,socketCount);
    f.fireDelay(delay);assert.equal(f.sockets.length,socketCount);assert.equal(f.timers.size,1);
   }
   const late=[...f.timers.values()][0].action;
   f.makeBootstrapAvailable();f.client.bootstrapChanged();assert.equal(f.sockets.length,socketCount+1);
   const fresh=f.sockets.at(-1);fresh.emit('open');
   if(demand==='visible')fresh.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot()});
   assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
   late();assert.equal(f.sockets.length,socketCount+1);assert.equal(f.timers.size,0);
   assert(f.sockets.flatMap(socket=>socket.sent).every(message=>message.command==='snapshot'));
  }finally{f.client.dispose();}
  assert.equal(f.timers.size,0);assert(f.sockets.every(socket=>socket.closed));
 }
});
await verify('one observer throwing cannot block another one-shot observer or retain timers',async()=>{
 const f=fixture({boot:false});try{let called=0;f.client.waitForBootstrap({},()=>{throw Error('inert observer failure')});f.client.waitForBootstrap({},()=>called++);f.makeBootstrapAvailable();f.fireDelay(250);await flush();assert.equal(called,1);assert.equal(f.timers.size,0);assert.equal(f.sockets.length,0);}finally{f.client.dispose();}
});
await verify('queued availability and retry callbacks cannot revive a released or disposed owner',async()=>{
 for(const boundary of ['release','dispose']){const f=fixture({boot:false});let called=0;const stop=f.client.waitForBootstrap({},()=>called++),late=[...f.timers.values()][0].action;f.makeBootstrapAvailable();f.fireDelay(250);if(boundary==='release')stop();else f.client.dispose();await flush();late();assert.equal(called,0);assert.equal(f.timers.size,0);assert.equal(f.sockets.length,0);f.client.dispose();f.client.waitForBootstrap({},()=>called++);await flush();assert.equal(called,0);}
});
await verify('reentrant next waiting lease survives the old availability unsubscribe',async()=>{
 const f=fixture({boot:false});try{const owner={};let called=0,second=0;const old=f.client.waitForBootstrap(owner,()=>{called++;f.nativeWindow.__YMCC_DECKY_MIRROR__=undefined;f.client.waitForBootstrap(owner,()=>second++);});f.makeBootstrapAvailable();f.fireDelay(250);await flush();old();assert.equal(called,1);assert.equal(second,0);assert.equal(f.timers.size,1);f.makeBootstrapAvailable();f.fireDelay(1000);await flush();assert.equal(second,1);assert.equal(f.timers.size,0);assert.equal(f.sockets.length,0);}finally{f.client.dispose();}
});

 // The native health marker revokes authority even if a mixed/stale producer
 // accidentally leaves otherwise complete credentials on the same object.
 for(const boundary of ['initial','connected','observational-wait']){
  const f=fixture({boot:boundary!=='observational-wait'});
  try{
   f.bootstrap.wallpaperProtocol=1;
   let notified=0,old=null;
   if(boundary==='connected')old=f.connect();
   if(boundary==='observational-wait')f.client.waitForBootstrap({},()=>{notified++;f.client.setPassiveDemand('wallpaper',true);});
   f.bootstrap.revoked=true;
   if(boundary==='initial')f.client.setVisible(true);
   else if(boundary==='connected')f.client.bootstrapChanged();
   else{f.makeBootstrapAvailable();f.fireDelay(250);await flush();assert.equal(notified,1);}
   assert.equal(f.client.snapshot().connected,false);assert.equal(f.client.snapshot().snapshot,null);
   assert.equal(f.timers.size,0);assert.equal(f.sockets.length,boundary==='connected'?1:0);
   if(old){assert.equal(old.closed,true);old.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(9999)});assert.equal(f.client.snapshot().connected,false);}
   // A later explicit native grant may start a fresh transport, never the old
   // revoked one. There is no automatic retry while revocation remains true.
   f.bootstrap.revoked=false;f.client.bootstrapChanged();
   const current=f.sockets.at(-1);assert(current);if(old)assert.notEqual(current,old);
   current.emit('open');if(boundary!=='observational-wait')current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot()});
   assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
  assert.equal(f.timers.size,0);
 }
}
await check('missing bootstrap uses one capped local retry and recovers after a missed native event',async()=>{
 // Attribute first transport time without adding any socket, retry or write.
 let clock=100;const timed=fixture({boot:false,now:()=>clock});
 try{
  timed.client.setVisible(true);
  for(const delay of [250,1000,3000]){clock+=delay;timed.fireDelay(delay);}
  timed.makeBootstrapAvailable();timed.client.bootstrapChanged();
  assert.equal(timed.sockets.length,1);const peer=timed.sockets[0];clock+=274;peer.emit('open');
  const report=peer.sent.find(p=>p.clientStartup)?.clientStartup;
  assert(report,'First snapshot must carry the one bounded client timing record');
  assert.deepEqual(JSON.parse(JSON.stringify(report)),{schema:1,elapsedMs:4524,bootstrapReadyMs:4250,socketOpenMs:274,bootstrapMisses:4,socketAttempts:1,retryCount:4,scheduledRetryMs:14250});
  peer.emit('message',{type:'snapshot',runId:timed.bootstrap.runId,snapshot:timed.snapshot()});
  for(let n=0;n<1000;n++)timed.client.bootstrapChanged();
  const proof=timed.client.testConnection(),read=peer.sent.at(-1);
  peer.emit('message',{type:'snapshot',runId:timed.bootstrap.runId,probeId:read.probeId,snapshot:{...timed.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  await proof;
  assert.equal(peer.sent.filter(p=>p.clientStartup).length,1,'Healthy demand changes cannot repeat the first-client report');
  peer.close();clock+=250;timed.fireDelay(250);const next=timed.sockets.at(-1);next.emit('open');
  next.emit('message',{type:'snapshot',runId:timed.bootstrap.runId,snapshot:timed.snapshot(2)});
  assert.equal(next.sent.filter(p=>p.clientStartup).length,0,'Later reconnects retain the original single diagnostic budget');
  assert.equal(timed.timers.size,0);assert(timed.sockets.flatMap(s=>s.sent).every(p=>p.command==='snapshot'));
 }finally{timed.client.dispose();}

 // The original missing-bootstrap case also owns delayed first availability:
 // waiting must not require a second page open or a notification to arrive.
 for(const demand of ['visible','hud','wallpaper','updater']){
  const f=fixture({boot:false});
  try{
   if(demand==='visible')f.client.setVisible(true);else f.client.setPassiveDemand(demand,true);
   assert.equal(f.sockets.length,0);assert.equal(f.timers.size,1);
   for(const delay of [250,1000,3000,10000,30000,30000]){
    const before=[...f.timers.keys()][0];assert.equal([...f.timers.values()][0].delay,delay);
    // A notification storm while the native owner is still absent must not
    // refill or postpone the original retry or open a connection.
    for(let n=0;n<128;n++)f.client.bootstrapChanged();
    assert.equal(f.timers.size,1);assert(f.timers.has(before));assert.equal(f.sockets.length,0);
    f.fireDelay(delay);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,1);
   }
   const late=[...f.timers.values()][0].action;
   f.makeBootstrapAvailable();f.bootstrap.hudProtocol=1;f.bootstrap.wallpaperProtocol=1;f.bootstrap.updaterProtocol=1;
   f.fireDelay(30000);assert.equal(f.sockets.length,1);
   const socket=f.sockets[0];assert.ok(socket.url.startsWith(f.bootstrap.endpoint+'?'));
   socket.emit('open');
   if(demand==='visible')socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot()});
   assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
   late();assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);
   assert(socket.sent.every(message=>message.command==='snapshot'));
   if(demand==='visible'){
    const pending=f.client.mutate('fan.setEnabled',{enabled:false}),request=socket.sent.at(-1);
    assert.equal(request.command,'fan.setEnabled');assert.equal(request.runId,f.bootstrap.runId);
    socket.emit('message',{type:'reply',runId:f.bootstrap.runId,id:request.id,ok:true,result:{saved:true,applied:true}});
    assert.equal((await pending).applied,true);assert.equal(socket.sent.filter(message=>message.command==='fan.setEnabled').length,1);assert.equal(f.timers.size,0);
   }
  }finally{f.client.dispose();}
  assert.equal(f.timers.size,0);assert(f.sockets.every(socket=>socket.closed));
 }
 for(const boundary of ['hide','passive-off','dispose']){
  const f=fixture({boot:false});
  if(boundary==='passive-off')f.client.setPassiveDemand('wallpaper',true);else f.client.setVisible(true);
  assert.equal(f.timers.size,1);const late=[...f.timers.values()][0].action;
  if(boundary==='hide')f.client.setVisible(false);else if(boundary==='passive-off')f.client.setPassiveDemand('wallpaper',false);else f.client.dispose();
  assert.equal(f.timers.size,0);f.makeBootstrapAvailable();late();f.client.bootstrapChanged();
  assert.equal(f.sockets.length,0);assert.equal(f.timers.size,0);f.client.dispose();
 }
 await verifyBootstrapWaitOwnership();
});
function verifyRejectedVisibleBinding(endpoint){
 const f=fixture();try{
  f.bootstrap.endpoint=endpoint;f.client.setVisible(true);
  assert.equal(f.sockets.length,0,'A visible owner never bypasses the loopback endpoint restriction');
  assert.equal(f.timers.size,1,'Visible demand retains only the original binding-validation retry');
  assert.equal([...f.timers.values()][0].delay,250,'Malformed binding uses the original first backoff');
  f.fireDelay(250);assert.equal(f.sockets.length,0,'Revalidation cannot create a socket for a rejected endpoint');
  assert.equal(f.timers.size,1,'Revalidation retains one retry rather than adding a second owner');
  assert.equal([...f.timers.values()][0].delay,1000,'Rejected binding spends the original backoff without resetting it');
  const late=[...f.timers.values()].map(timer=>timer.action);
  f.client.setVisible(false);assert.equal(f.timers.size,0,'Releasing visible demand cancels the binding-validation retry');
  for(const action of late)action();assert.equal(f.sockets.length,0);assert.equal(f.timers.size,0,'A stale retry cannot revive released demand');
 }finally{f.client.dispose();}
}
await check('non-loopback bootstrap rejected',()=>verifyRejectedVisibleBinding('ws://example.com:12345/mirror'));
await check('one visible socket requests one snapshot, no idle polling',()=>{const f=fixture();const s=f.connect();assert.equal(s.sent.length,1);assert.equal(s.sent[0].command,'snapshot');assert.equal(f.timers.size,0);f.client.setVisible(true);assert.equal(f.sockets.length,1);f.client.dispose();});
await check('hidden/unloaded releases socket and timers',()=>{const f=fixture();f.connect();f.client.setVisible(false);assert.equal(f.timers.size,0);assert.equal(f.sockets[0].closed,true);assert.equal(f.client.snapshot().snapshot,null);});
await check('old view packets ignored after hide',()=>{const f=fixture();const s=f.connect();f.client.setVisible(false);s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(100)});assert.equal(f.client.snapshot().connected,false);});
await check('older revisions do not overwrite fresh state',()=>{const f=fixture();const s=f.connect();s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(10)});s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(5)});assert.equal(f.client.snapshot().snapshot.revision,10);f.client.dispose();});
// Parameterize the original malformed-snapshot case; no new canonical test ID.
async function verifyOptionalDisplayIsolation() {
 const target={pid:101,processCreated:'134000000000000001',path:'C:\\fixture\\selected.exe',identityGeneration:1};
 const identity=JSON.stringify(['selected',target.path,target.pid,target.processCreated,target.identityGeneration]);
 const metadata=()=>({schemaVersion:1,game:{...target,processValidated:false,rulesEpoch:'1',powerGeneration:'1'},steam:{status:'unknown',processValidated:false,currentSource:false,reason:'not-observed'}});
 const cached=()=>({...metadata(),steam:{status:'cached-association',appid:480,gameId:'480',gamePid:target.pid,gameCreated:target.processCreated,gamePath:target.path,gameIdentityGeneration:1,steamPid:202,steamCreated:'134000000000000002',processEpoch:'1',accountEpoch:'1',processValidated:false,currentSource:false}});
 const core=(f,revision=2)=>{const snap=f.snapshot(revision);snap.game.identity=identity;snap.actions={fan:true,game:true,performance:true};snap.performance={version:1,side:'dc',scope:'game',mode:'auto',sourceRevision:'fixture-power-1',enabled:true,controls:[{key:'tdp',kind:'slider',label:'TDP',enabled:true,value:20,min:5,max:30,step:1}]};return snap;};
 const copy=structuredClone;
 {
  const f=fixture();let checking;
  try{
   f.client.setVisible(true);
   const socket=f.sockets.at(-1);socket.readyState=1;socket.emit('open');
   const original={...core(f),provenance:{kind:'ymcc-native',pid:123}};
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:original});
   assert.equal(f.client.snapshot().snapshot,null,'A display cannot supply the first snapshot');
   assert.equal(f.client.connectionVerified('run-1'),false,'A display cannot supply the first native proof');
   socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:original});
   checking=f.client.testConnection().catch(error=>error);
   const nonce=socket.sent.at(-1).probeId,deadline=f.client.snapshotDeadline?.timer;
   assert(nonce&&f.timers.has(deadline));
   const display=copy(original);display.gameSteam=metadata();display.losslessProgram={known:true,running:true};
   display.performance.controls[0].value=29;
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,probeId:nonce,snapshot:display});
   assert(f.timers.has(deadline),'Optional display must not acknowledge a pending read');
   assert.equal(f.client.snapshot().connectionTest.pending,true,'Display cannot complete a current connection probe');
   assert.deepEqual(copy(f.client.snapshot().snapshot.performance),original.performance);
   assert.deepEqual(copy(f.client.snapshot().snapshot.gameSteam),display.gameSteam);
   assert.deepEqual(copy(f.client.snapshot().snapshot.losslessProgram),display.losslessProgram);
   let redraws=0;const stopDisplay=f.client.subscribe(()=>{redraws++;});
   try{
    const initial=redraws;
    for(let i=0;i<24;i++)socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:display});
    socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...display,gameSteam:{schemaVersion:0},losslessProgram:{known:false,running:true}}});
    assert.equal(redraws,initial,'Repeated or invalid display fields must not notify');
    const clear={...display,gameSteam:undefined};
    socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:clear});
    socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:clear});
    assert.equal(redraws,initial+1,'Actual removal still redraws, once');
    assert.equal(f.client.snapshot().snapshot.gameSteam,undefined);
    socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:display});
    assert.equal(redraws,initial+2,'Real metadata restoration still redraws');
    assert(f.timers.has(deadline),'None of these repaints can settle the probe');
   }finally{stopDisplay();}
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...display,generation:2,losslessProgram:{known:true,running:false}}});
   assert.equal(f.client.snapshot().snapshot.losslessProgram.running,true);
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...display,revision:3}});
   assert.equal(f.client.snapshot().snapshot.revision,2);
   const empty={...original,revision:3};
   socket.emit('message',{type:'snapshot',runId:'run-1',probeId:nonce,snapshot:empty});
   assert.equal((await checking).revision,3);assert.equal(f.timers.size,0);
   f.client.setPassiveVisible(true);f.client.setVisible(false);const before=socket.sent.length;
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:display});
   assert.equal(socket.sent.length,before,'A late optional display cannot restart hidden demand or send another pause');
   assert.equal(f.client.snapshot().snapshot,null);
   optionalContextObservations.push({kind:'display-only',readDeadlinePreserved:true,probeSettledByFullRevision:3,hiddenLateSends:0});
  }finally{f.client.dispose();await checking;}assert.equal(f.timers.size,0);
 }
 const badGroup=cached();badGroup.steam.processGroup={status:'incomplete',scope:'process-lifetime',processValidated:false,currentSource:false,roleValidated:false,reason:'future-schema',futureField:1};
 const variants=[
  ['null',null],['array',[]],['primitive','future-version'],
  ['future-schema',{...metadata(),schemaVersion:2}],
  ['unknown-field',{...metadata(),steam:{...metadata().steam,futureField:1}}],
  ['claimed-process-authority',{...metadata(),steam:{...metadata().steam,processValidated:true}}],
  ['claimed-current-authority',{...metadata(),steam:{...metadata().steam,currentSource:true}}],
  ['foreign-game-pid',{...metadata(),game:{...metadata().game,pid:303}}],
  ['reused-game-pid',{...metadata(),game:{...metadata().game,processCreated:'134000000000000009'}}],
  ['foreign-game-path',{...metadata(),game:{...metadata().game,path:'C:\\fixture\\other.exe'}}],
  ['retired-game-generation',{...metadata(),game:{...metadata().game,identityGeneration:2}}],
  ['retired-power-generation',{...metadata(),game:{...metadata().game,powerGeneration:'2'}}],
  ['bad-rules-epoch',{...metadata(),game:{...metadata().game,rulesEpoch:'unknown'}}],
  ['future-process-group',badGroup]
 ];
 for(const [name,value] of variants){
  const f=fixture();try{
   const socket=f.connect();socket.readyState=1;const snap=core(f);snap.gameSteam=copy(value);
   socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});
   const shown=f.client.snapshot();
   optionalContextObservations.push({kind:'invalid-display',variant:name,connected:shown.connected,socketClosed:socket.closed,sockets:f.sockets.length,timers:f.timers.size});
   assert.equal(shown.connected,true,'optional display metadata must not disconnect a valid core snapshot');
   assert.equal(socket.closed,false);assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);
   assert.equal(shown.snapshot.gameSteam,undefined,'invalid display metadata is omitted, never promoted');
   assert.equal(shown.snapshot.game.identity,identity);assert.equal(f.client.connectionReady('run-1'),true);
   const pending=f.client.mutate('performance.setControls',{patch:{tdp:21}},shown.snapshot),request=socket.sent.at(-1);
   assert.equal(request.command,'performance.setControls');assert.equal(request.runId,'run-1');
   assert.equal(request.identity,identity);assert.equal(request.generation,1);assert.equal(request.revision,2);
   assert.deepEqual(request.args,{patch:{tdp:21}});assert.equal(Object.hasOwn(request,'gameSteam'),false);
   socket.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:true,applied:true}});await pending;
   assert.equal(socket.sent.filter(row=>row.command==='performance.setControls').length,1,'one intent has no replay');
  }finally{f.client.dispose();}assert.equal(f.timers.size,0);
 }
 const group=cached();group.steam.processGroup={status:'observed',scope:'process-lifetime',processValidated:false,currentSource:false,roleValidated:false,reason:'cached-only',sourceRevision:'7',selectedPid:target.pid,selectedSourceLine:11,appid:480,gameId:'480',gameIdRaw:'480',gameIdKind:'native-app',members:[{pid:target.pid,path:target.path,observedAt:'2026-11-13 10:00:00',sourceLine:11,gameIdRaw:'480'}]};
 for(let i=1;i<32;i++)group.steam.processGroup.members.push({...group.steam.processGroup.members[0],pid:target.pid+i,sourceLine:11+i});
 {
  const f=fixture();try{
   const socket=f.connect(),base=core(f);socket.readyState=1;
   const start=steamDisplayIdReads;
   socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...base,gameSteam:group}});
   const full=steamDisplayIdReads-start;
   assert.deepEqual(f.client.snapshot().snapshot.gameSteam,group);
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:base});
   const startDisplay=steamDisplayIdReads;
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...base,gameSteam:group}});
   const display=steamDisplayIdReads-startDisplay;
   assert.deepEqual(f.client.snapshot().snapshot.gameSteam,group);
   for(const edit of [v=>{delete v.game.rulesEpoch;},v=>{delete v.game.powerGeneration;},
      v=>{v.steam.processGroup.members[31].pid=v.game.pid;},v=>{v.steam.processGroup.members[0].sourceLine++;},
      v=>{v.steam.processGroup.members.push({...v.steam.processGroup.members[31],pid:999});},
      ...['+480',' 480','480\n','0481','0'.repeat(18)+'480',480].map(raw=>v=>{v.steam.processGroup.members[31].gameIdRaw=raw;})]){
    const bad=copy(group);edit(bad);
    socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...base,gameSteam:bad}});
    assert.deepEqual(f.client.snapshot().snapshot.gameSteam,group,'Malformed display packet must preserve the last valid view');
   }
   const padded=copy(group);padded.steam.processGroup.gameIdRaw='000480';padded.steam.processGroup.members[0].gameIdRaw='000480';
   padded.steam.processGroup.members[31].gameIdRaw='0'.repeat(17)+'480';
   const beforePadded=steamDisplayIdReads;
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...base,gameSteam:padded}});
   const paddedReads=steamDisplayIdReads-beforePadded;
   assert.deepEqual(f.client.snapshot().snapshot.gameSteam,padded,'Leading zeros and original display strings must be preserved');
   const shortcut=copy(group),appid=0xffffffff,id=String((BigInt(appid)<<32n)|0x02000000n);
   Object.assign(shortcut.steam,{appid,gameId:id});
   Object.assign(shortcut.steam.processGroup,{appid,gameId:id,gameIdRaw:id,gameIdKind:'shortcut-type2'});
   for(const row of shortcut.steam.processGroup.members)row.gameIdRaw=id;
   const beforeShortcut=steamDisplayIdReads;
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...base,gameSteam:shortcut}});
   const shortcutReads=steamDisplayIdReads-beforeShortcut;
   assert.deepEqual(f.client.snapshot().snapshot.gameSteam,shortcut,'A 20-digit shortcut must retain its exact identity');
   const wrongKind=copy(shortcut);wrongKind.steam.processGroup.gameIdKind='native-app';
   socket.emit('message',{type:'snapshot',runId:'run-1',displayOnly:true,snapshot:{...base,gameSteam:wrongKind}});
   assert.deepEqual(f.client.snapshot().snapshot.gameSteam,shortcut,'The group cannot relabel a shortcut as a native app');
   optionalContextObservations.push({kind:'process-group-validation',members:32,bigIntConversionsFull:full,bigIntConversionsDisplay:display,bigIntConversionsPadded:paddedReads,bigIntConversionsShortcut:shortcutReads});
   assert(full<=72&&display<=72,`One complete group validation per packet, full=${full}, display=${display}`);
   assert.deepEqual([full,display,paddedReads,shortcutReads],[0,0,0,2],'Only the shortcut association needs BigInt conversions');
  }finally{f.client.dispose();}assert.equal(f.timers.size,0);
 }
 for(const [name,value] of [['unknown',metadata()],['pending',{...metadata(),steam:{...metadata().steam,status:'pending'}}],['cached-association',cached()],['cached-process-group',group],['no-display',undefined]]){
  const f=fixture();try{const socket=f.connect();socket.readyState=1;const snap=core(f);if(value!==undefined)snap.gameSteam=value;socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});
   assert.equal(f.client.snapshot().connected,true);assert.deepEqual(f.client.snapshot().snapshot.gameSteam,value);
   optionalContextObservations.push({kind:'valid-display',variant:name,connected:true,retained:true});
  }finally{f.client.dispose();}assert.equal(f.timers.size,0);
 }
 {
  const f=fixture();try{const socket=f.connect();socket.readyState=1;socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:core(f)});
   const pending=f.client.mutate('performance.setControls',{patch:{tdp:22}},f.client.snapshot().snapshot),request=socket.sent.at(-1);
   for(let i=0;i<16;i++){const snap=core(f,3+i);snap.gameSteam=copy(variants[i%variants.length][1]);socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});assert.equal(f.client.snapshot().connected,true);assert.equal(f.client.snapshot().busy,true);}
   assert.equal(socket.sent.filter(row=>row.command==='performance.setControls').length,1);
   socket.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:true,applied:true}});await pending;
   assert.equal(f.client.snapshot().busy,false);assert.equal(socket.closed,false);assert.equal(f.sockets.length,1);
   optionalContextObservations.push({kind:'pending-intent',metadataUpdates:16,writes:1,replayed:false,replyAccepted:true});
  }finally{f.client.dispose();}assert.equal(f.timers.size,0);
 }
 for(const kind of ['run','generation','revision','game-identity','performance']){
  const f=fixture();try{const socket=f.connect(),snap=core(f);snap.gameSteam=metadata();
   if(kind==='run')snap.runId='foreign-run';else if(kind==='generation')snap.generation='1';else if(kind==='revision')snap.revision=-1;else if(kind==='game-identity')snap.game.identity={not:'identity'};else snap.performance.controls[0].step=0;
   socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});assert.equal(f.client.snapshot().connected,false);assert.equal(socket.closed,true);
   assert.equal(socket.sent.filter(row=>row.command==='performance.setControls').length,0);
   optionalContextObservations.push({kind:'core-rejected',variant:kind,connected:false,writes:0});
  }finally{f.client.dispose();}assert.equal(f.timers.size,0);
 }
 for(const kind of ['ready','permission','capability','stale-rendered-revision']){
  const f=fixture();try{const socket=f.connect();socket.readyState=1;const snap=core(f);snap.gameSteam={...metadata(),schemaVersion:2};
   if(kind==='ready')snap.ready=false;else if(kind==='permission')snap.actions.performance=false;else if(kind==='capability')snap.performance.enabled=false;
   socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const rendered=f.client.snapshot().snapshot;
   if(kind==='stale-rendered-revision'){const next=core(f,3);next.gameSteam=metadata();socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:next});}
   await assert.rejects(f.client.mutate('performance.setControls',{patch:{tdp:21}},rendered));
   assert.equal(f.client.snapshot().connected,true);assert.equal(socket.sent.filter(row=>row.command==='performance.setControls').length,0);
   optionalContextObservations.push({kind:'intent-rejected',variant:kind,connected:true,writes:0});
  }finally{f.client.dispose();}assert.equal(f.timers.size,0);
 }
}

await check('malformed snapshot rejects instead of crashing React',async()=>{const f=fixture();try{const s=f.connect();s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{runId:'run-1',revision:2,generation:1}});assert.equal(f.client.snapshot().connected,false);assert.equal(s.closed,true);}finally{f.client.dispose();}await verifyOptionalDisplayIsolation();});
async function verifyVisibleReconnectAfterOpeningTimeout(){
 for(const passiveConnection of [false,true]){
  const f=fixture();try{
   const old=f.connect();old.readyState=1;
   if(passiveConnection)f.client.setPassiveDemand('connection',true);
   const opening=f.client.checkConnectionOnOpen();
   const late=[...f.timers.values()].find(t=>t.delay===15000).action;
   f.fireDelay(15000);assert.equal(await opening,true);
   old.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
   assert.equal(f.client.snapshot().connected,true);
   assert.equal(f.client.connectionReady('run-1'),false,'A timed-out opening remains unconfirmed before fresh recovery');
   old.close();f.fireDelay(250);
   const next=f.sockets.at(-1);assert.notEqual(next,old);next.readyState=1;next.emit('open');
   const request=next.sent.find(p=>p.command==='snapshot'&&p.subscribe!==false);assert(request);
   for(let n=0;n<1000;n++)next.emit('open');
   next.emit('message',{type:'snapshot',runId:'run-1',...(request.probeId?{probeId:request.probeId}:{}),snapshot:{...f.snapshot(3),provenance:{kind:'ymcc-native',pid:123}}});
   await new Promise(resolve=>setImmediate(resolve));
   const row={passiveConnection,ordinaryConnected:f.client.snapshot().connected,connectionReady:f.client.connectionReady('run-1'),freshNonce:typeof request.probeId==='string',snapshotRequests:next.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false).length,timers:f.timers.size};
   visibleReconnectRows.push(row);
   assert.equal(row.connectionReady,true,'Visible same-run reconnect must clear the failed opening proof using a fresh native receipt');
   assert.equal(row.freshNonce,true,'A reconnect proof must correlate its own native snapshot');
   assert.equal(row.snapshotRequests,1,'A socket opening owns one native proof despite duplicate open events');
   assert.equal(row.timers,0,'A confirmed visible recovery leaves no idle polling timer');
   late();assert.equal(f.client.connectionReady('run-1'),true,'A late timed-out callback cannot revoke a recovered connection');
   assert(f.sockets.flatMap(s=>s.sent).every(p=>p.command==='snapshot'),'Connection recovery never replays a business command');
  }finally{f.client.dispose();}
  assert.equal(f.timers.size,0);assert(f.sockets.every(s=>s.closed));
 }
}

// Join the actual client and relay through the existing inert Socket. The
// server still forces a fresh read for every correlated probe; only redundant
// client demand from the very same opening can disappear.
async function verifyOpeningProbeReadCoalescing(showDuringProbe=false){
 const {load}=await import('./fixtures/decky_game_memory_store.mjs');
 const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports});
 const f=fixture(),run='a'.repeat(32);f.bootstrap.runId=run;f.client.setPassiveDemand('connection',true);
 const socket=f.sockets.at(-1);socket.readyState=1;socket.emit('open');
 const initial=socket.sent.filter(packet=>packet.command==='snapshot'&&packet.probeId).at(-1);assert(initial);
 socket.emit('message',{type:'snapshot',runId:run,probeId:initial.probeId,snapshot:{...f.snapshot(),runId:run,provenance:{kind:'ymcc-native',pid:123}}});
 for(let n=0;n<80;n++)await Promise.resolve();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.client.connectionChecking(run),false);assert.equal(f.timers.size,0);
 let releaseFirst,reads=0;const held=new Promise(resolve=>releaseFirst=resolve),pending=[],wire=[];
 const peer={connection:'1',runId:run,connected:true};
 const relay=new ReadOnlyMirrorRelay({read:async()=>{reads++;if(reads===1)await held;const {runId,revision,...view}=f.snapshot(reads);return {...view,provenance:{kind:'ymcc-native',pid:123}};},
  observe:()=>()=>{},reply:async(_connection,message)=>{socket.emit('message',message);return true;},
  schedule:()=>{throw Error('Healthy opening cannot schedule a server recovery timer');},cancel:()=>{}});
 relay.connected(peer);const originalSend=socket.send.bind(socket);
 socket.send=raw=>{originalSend(raw);const packet=JSON.parse(raw);wire.push(packet);pending.push(relay.request({...peer,request:packet}));};
 let opening;const panelOwner={},successorOwner={};
 try{
  opening=f.client.checkConnectionOnOpen();for(let n=0;n<80;n++)await Promise.resolve();
  if(showDuringProbe){
   assert.equal(reads,1,'The correlated Relay read must already be in flight');
   f.client.setVisible(true,panelOwner);
   f.client.setVisible(true,successorOwner);
   f.client.setVisible(false,panelOwner);
   assert.deepEqual(wire.map(p=>p.requestSource),['connection-probe'],'Panel handoff must preserve the in-flight read');
  }
  const requests=wire.filter(packet=>packet.command==='snapshot'&&packet.subscribe!==false);
  releaseFirst();await opening;for(let n=0;n<80;n++)await Promise.resolve();await Promise.all(pending);
  const row={mode:showDuringProbe?'panel-visible-during-opening':'hidden-retained-opening',snapshotRequests:requests.length,probeRequests:requests.filter(packet=>typeof packet.probeId==='string').length,actualRelayReads:reads,ready:f.client.connectionReady(run),remainingTimers:f.timers.size,businessWrites:wire.filter(packet=>packet.command!=='snapshot').length};openingReadMeasurements.push(row);
  assert.equal(row.snapshotRequests,1,'One opening must send only its correlated fresh request');assert.equal(row.probeRequests,1);
  assert.equal(row.actualRelayReads,1,'One opening must not invalidate and repeat its own full owner read');assert.equal(row.ready,true);assert.equal(row.remainingTimers,0);assert.equal(row.businessWrites,0);
  if(showDuringProbe){
   assert.deepEqual(wire.map(p=>p.requestSource),['connection-probe'],'Settling the probe must not stop a visible panel');
   assert.equal(f.client.snapshot().snapshot?.ready,true);
   assert.equal(f.client.connectionVerified(run),true);
   f.client.setVisible(false,panelOwner);
   assert.deepEqual(wire.map(p=>p.requestSource),['connection-probe'],'Late cleanup must not pause the successor');
   assert.equal(f.client.snapshot().snapshot?.ready,true);
   f.client.setVisible(false,successorOwner);await Promise.all(pending);
   assert.deepEqual(wire.map(p=>[p.requestSource,p.subscribe]),[['connection-probe',undefined],['demand-stop',false]]);
   assert.equal(f.client.snapshot().snapshot,null);
   assert.equal(f.client.connectionVerified(run),true);
   assert.equal(reads,1);
  }
 }finally{releaseFirst();f.client.dispose();relay.dispose();if(opening)await opening;await Promise.all(pending);assert.equal(f.timers.size,0);}
}


async function verifySnapshotObserverReentry(){
 for(const opening of [true,false])for(const ready of [true,false]){
  const f=fixture(),notifications=[],receipts=[];
  let once=false,completion=null,settled='pending';
  f.client.deps.connectionCheckCompleted=()=>notifications.push(f.client.connectionVerified('run-1'));
  f.client.deps.nativeSnapshotObserved=receipt=>receipts.push(receipt.ready);
  try{
   const s=f.connect();s.readyState=1;
   const send=(revision,probeId)=>s.emit('message',{type:'snapshot',runId:'run-1',probeId,
    snapshot:{...f.snapshot(revision),ready,provenance:{kind:'ymcc-native',pid:222}}});
   const off=f.client.subscribe(state=>{
    if(once||state.snapshot?.revision!==2)return;
    once=true;
    send(1);send(3,'probe:retired:1');send(4);
   });
   completion=(opening?f.client.checkConnectionOnOpen():f.client.testConnection()).then(
    result=>{settled='resolved';return result;},error=>{settled='rejected';return error;});
   const probe=f.client.probe,late=f.timers.get(probe.timer).action,requests=s.sent.length;
   s.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.id,
    snapshot:{...f.snapshot(2),provenance:{kind:'unconfirmed'}}});
   await Promise.resolve();await Promise.resolve();
   const row={mode:'native-during-deferred-publication',opening,ready,settled,once,timers:f.timers.size,
    revision:f.client.snapshot().snapshot?.revision,notifications:[...notifications],receipts:[...receipts]};
   openingReadMeasurements.push(row);
   assert(once&&row.revision===4&&settled!=='pending','current native follow-up was lost during publication: '+JSON.stringify(row));
   const result=await completion;
   if(opening)assert.equal(result,true);
   else if(ready){assert.equal(result.pid,222);assert.equal(result.revision,4);}
   else assert.match(result.message,/尚未就绪/);
   assert.equal(f.client.probe,null);assert.equal(f.timers.size,0);
   assert.equal(f.client.connectionVerified('run-1'),true);
   assert.equal(f.client.snapshot().snapshot.ready,ready);
   late();send(5,probe.id);
   assert.deepEqual(notifications,[true]);assert.deepEqual(receipts,[ready]);
   assert.equal(s.sent.length,requests);assert(s.sent.every(packet=>packet.command==='snapshot'));
   off();
  }finally{f.client.dispose();if(completion)await completion;assert.equal(f.timers.size,0);}
 }
 for(const boundary of ['same-socket','new-run','dispose']){
  const f=fixture();let active=false,once=false,pending=null,newProbe=null,current=null,settled='pending',notifications=0;
  f.client.deps.connectionCheckCompleted=()=>notifications++;
  try{
   const old=f.connect();old.readyState=1;
   const off=f.client.subscribe(state=>{
    if(!active||once||state.snapshot?.revision!==2)return;once=true;
    if(boundary==='dispose'){f.client.dispose();return;}
    if(boundary==='new-run'){
     Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12346/mirror',token:'REENTRY-TEST',runId:'run-after-observer'});
     f.client.bootstrapChanged();current=f.sockets.at(-1);current.readyState=1;current.emit('open');
    }else current=old;
    pending=f.client.testConnection().then(value=>{settled='resolved';return value;},error=>{settled='rejected';return error;});
    newProbe=f.client.probe;assert(newProbe);
    current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId:newProbe.id,snapshot:{...f.snapshot(3),runId:f.bootstrap.runId,generation:0,ready:false}});
    assert.equal(newProbe.awaitingNative,true);
   });
   active=true;
   old.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:111}}});
   for(let n=0;n<40;n++)await Promise.resolve();
   assert.equal(once,true);
   if(boundary==='dispose'){
    assert.equal(f.timers.size,0);assert.equal(old.closed,true);assert.equal(notifications,0);
   }else{
    assert.equal(f.client.probe,newProbe,'retired snapshot must not settle observer-created native proof');
    assert.equal(settled,'pending','new observer read must wait for its own native reply');
    assert.equal(f.timers.has(newProbe.timer),true);assert.equal(notifications,0,'retired proof cannot publish completion for new demand');
    current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:{...f.snapshot(4),runId:f.bootstrap.runId,provenance:{kind:'ymcc-native',pid:222}}});
    const result=await pending;assert.equal(result.pid,222);assert.equal(result.revision,4);assert.equal(settled,'resolved');
    assert.equal(f.timers.size,0);assert.equal(f.client.connectionVerified(f.bootstrap.runId),true);
    assert(f.sockets.flatMap(s=>s.sent).every(packet=>packet.command==='snapshot'),'observation cannot replay settings');
   }
   startupDeadlineRows.push({mode:'snapshot-observer-reentry',boundary,oldSnapshotPid:111,resolvedPid:boundary==='dispose'?null:222,oldMessageDidNotSettleNewProbe:true,timers:f.timers.size});
   off();
  }finally{f.client.dispose();if(pending)await pending;assert.equal(f.timers.size,0);assert(f.sockets.every(s=>s.closed));}
 }
}

async function verifyOpeningTeardownReentry(){
 for(const replacement of ['same-run','new-run']){
  const f=fixture();let active=false,once=false,current=null,opening=null;
  try{
   const old=f.connect();old.readyState=1;
   opening=f.client.checkConnectionOnOpen();
   const late=[...f.timers.values()].map(timer=>timer.action);
   const off=f.client.subscribe(state=>{
    if(!active||once||state.connectionTest?.pending!==false)return;once=true;
    if(replacement==='new-run')Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12346/mirror',token:'OPENING-RETIRE-TEST',runId:'run-after-opening-retire'});
    f.client.bootstrapChanged();current=f.sockets.at(-1);current.readyState=1;current.emit('open');
    current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:{...f.snapshot(3),runId:f.bootstrap.runId,provenance:{kind:'ymcc-native',pid:222}}});
   });
   active=true;old.emit('message','invalid-json');await opening;
   for(let n=0;n<40;n++)await Promise.resolve();
   assert.equal(once,true);assert(current);assert.notEqual(current,old);assert.equal(current.closed,false);
   assert.equal(f.client.snapshot().connected,true);
   assert.equal(f.client.connectionVerified(f.bootstrap.runId),true,'cancelled opening must not poison a newly verified current transport');
   for(const callback of late)callback();
   assert.equal(f.client.connectionVerified(f.bootstrap.runId),true);assert.equal(f.timers.size,0);
   assert(f.sockets.flatMap(s=>s.sent).every(packet=>packet.command==='snapshot'));
   startupDeadlineRows.push({mode:'opening-teardown-reentry',replacement,currentVerified:true,oldCompletionIgnored:true,timers:f.timers.size});
   off();
  }finally{f.client.dispose();if(opening)await opening;assert.equal(f.timers.size,0);assert(f.sockets.every(s=>s.closed));}
 }
}

async function verifyHiddenOpeningTeardownReentry(){
 for(const replacement of ['same-run','new-run','async-open']){
  const f=fixture();let current=null,notifications=0,stop;
  try{
   f.client.deps.connectionCheckCompleted=()=>{notifications++;};
   f.client.setPassiveDemand('connection',true);
   const old=f.sockets.at(-1);old.readyState=1;old.emit('open');
   const original=old.sent.at(-1)?.probeId;assert(original);
   const late=[...f.timers.values()].map(timer=>timer.action);
   stop=f.client.subscribe(state=>{
    if(current||state.connected||state.connectionTest?.pending!==false)return;
    // Bootstrap notification can run within disconnect; its reply is later.
    if(replacement==='new-run')Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12346/mirror',token:'HIDDEN-OPENING-RETIRE',runId:'run-after-hidden-retire'});
    f.client.bootstrapChanged();current=f.sockets.at(-1);
    if(replacement!=='async-open'){current.readyState=1;current.emit('open');}
   });
   old.emit('message','invalid-json');assert(current);assert.notEqual(current,old);
   await new Promise(resolve=>setImmediate(resolve));
   if(replacement==='async-open'){current.readyState=1;current.emit('open');}
   const wire=current.sent.filter(packet=>packet.command==='snapshot'&&packet.subscribe!==false);
   const nonce=wire[0]?.probeId;
   const row={mode:'hidden-opening-teardown-reentry',replacement,reads:wire.length,correlated:typeof nonce==='string',
    pausedBeforeReply:current.sent.some(packet=>packet.subscribe===false)};
   startupDeadlineRows.push(row);
   assert.equal(wire.length,1);
   assert.equal(row.correlated,true,'Hidden replacement needs its own correlated proof before the retired owner finishes');
   assert.notEqual(nonce,original);assert.equal(row.pausedBeforeReply,false);
   const run=f.bootstrap.runId;
   for(const callback of late)callback();
   assert.equal(f.client.connectionChecking(run),true);assert.equal(notifications,0);
   current.emit('message',{type:'snapshot',runId:run,probeId:nonce,snapshot:{...f.snapshot(3),runId:run,provenance:{kind:'ymcc-native',pid:321}}});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(f.client.connectionVerified(run),true);assert.equal(notifications,1);
   assert.equal(current.sent.filter(packet=>packet.subscribe===false).length,1);
   assert.equal(f.client.snapshot().snapshot,null);assert.equal(f.sockets.length,2);assert.equal(f.timers.size,0);
   assert(f.sockets.flatMap(socket=>socket.sent).every(packet=>packet.command==='snapshot'));
   Object.assign(row,{verified:true,notifications,timers:f.timers.size});
  }finally{stop?.();f.client.dispose();assert.equal(f.timers.size,0);assert(f.sockets.every(socket=>socket.closed));}
 }
}

async function verifySnapshotIngressLoss(){
 const {load}=await import('./fixtures/decky_game_memory_store.mjs');
 const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 for(const loss of ['queue-refused','webview-missed','host-rejected','sustained-webview-missed']){
  const f=fixture(),run='c'.repeat(32),stages=[],work=[];
  const sustained=loss==='sustained-webview-missed';
  let reads=0,replies=0,drop=false,socket,probe,write;
  f.bootstrap.runId=run;
  const relay=new ReadOnlyMirrorRelay({read:async()=>{
   ++reads;const {runId,revision,...view}=f.snapshot();return {...view,provenance:{kind:'ymcc-native',pid:123}};
  },observe:()=>()=>{},reply:async(_connection,message)=>{++replies;socket.emit('message',message);return true;},
   schedule:()=>assert.fail('No relay retry is needed for a request it did not consume'),cancel:()=>{}});
  function open(next,serial){
   socket=next;socket.readyState=1;
   const peer={connection:String(serial),runId:run,connected:true,connectionRevision:serial};
   assert(relay.connected(peer));
   const rawSend=socket.send.bind(socket);
   socket.send=raw=>{
    rawSend(raw);const request=JSON.parse(raw);
    if(sustained&&request.command!=='snapshot')return; // Outcome of the user's write is unknown.
    if(drop&&(request.probeId||sustained)){
     stages.push('broker-received');
     if(loss==='queue-refused')return;
     stages.push('native-queued');
     if(loss==='webview-missed'||sustained)return;
     stages.push('host-received');
     const retired={...peer,connection:'999',connectionRevision:0,request};
     assert.equal(relay.observeAuthenticatedRequestPeer(retired),false);
     stages.push('host-rejected');return;
    }
    const envelope={...peer,request};
    assert(relay.observeAuthenticatedRequestPeer(envelope));work.push(relay.request(envelope));
   };
   socket.emit('open');
  }
  try{
   f.client.setVisible(true);const first=f.sockets.at(-1);open(first,1);await flush();
   assert(f.client.snapshot().snapshot?.ready);assert.equal(f.timers.size,0);
   const before={reads,replies};drop=true;probe=f.client.testConnection().catch(error=>error);
   await flush();assert.deepEqual({reads,replies},before);
   assert.deepEqual(stages,loss==='queue-refused'?['broker-received']:(loss==='webview-missed'||sustained)?['broker-received','native-queued']:['broker-received','native-queued','host-received','host-rejected']);
   const id=f.client.snapshotDeadline?.timer,deadline=f.timers.get(id);
   if(sustained){
    write=f.client.mutate('fan.setEnabled',{enabled:false}).catch(error=>error);
    f.fireDelay(4000);assert.match((await write)?.message??'',/未确认/);
    assert.equal(f.client.snapshotDeadline?.timer,id,'Operation timeout must not extend the existing snapshot deadline');
   }
   assert.equal(deadline?.delay,15000);f.timers.delete(id);deadline.action();
   assert.match((await probe)?.message??'',/重新连接/);
   assert.equal(first.closeCode,4001);assert.equal(f.client.connectionVerified(run),false);
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
   const retryDelays=sustained?[250,1000,3000,10000,30000,30000]:[250];
   const retired=[[first,deadline.action]];
   for(const delay of retryDelays.slice(0,-1)){
    assert.deepEqual([...f.timers.values()].map(t=>t.delay),[delay]);
    f.fireDelay(delay);const current=f.sockets.at(-1);open(current,f.sockets.length);await flush();
    for(const [old,callback] of retired){
     callback();old.emit('message',{type:'snapshot',runId:run,snapshot:{...f.snapshot(99999),runId:run,provenance:{kind:'ymcc-native',pid:123}}});
    }
    assert.equal(current.closed,false);assert.equal(f.client.connectionVerified(run),false);
    assert.deepEqual({reads,replies},before);
    // A replacement is still waiting for its first state, so its opening
    // deadline owns the wait even after the transport emits OPEN.
    assert.deepEqual([...f.timers.values()].map(t=>t.delay),[10000]);
    const lossTimer=f.timers.get(f.client.connectDeadline?.timer);
    assert(lossTimer);retired.push([current,lossTimer.action]);f.fireDelay(10000);assert.equal(current.closed,true);
   }
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[retryDelays.at(-1)]);
   drop=false;f.fireDelay(retryDelays.at(-1));const second=f.sockets.at(-1);assert.notEqual(second,first);open(second,f.sockets.length);await flush();
   assert(f.client.snapshot().snapshot?.ready);assert.equal(f.client.connectionVerified(run),true);
   assert.deepEqual({reads,replies},{reads:before.reads+1,replies:before.replies+1});
   for(const [,callback] of retired)callback();
   assert.equal(f.timers.size,0);assert.equal(second.closed,false);
   const writes=f.sockets.flatMap(s=>s.sent).filter(p=>p.command!=='snapshot').length;
   assert.equal(writes,sustained?1:0);
   openingReadMeasurements.push({mode:'snapshot-ingress-'+loss,stages,readDeltaWhileLost:0,replyDeltaWhileLost:0,closeCode:first.closeCode,openingTimeouts:retired.length-1,sockets:f.sockets.length,verified:true,writes,replayedWrites:0,retryDelays,timers:f.timers.size});
  }finally{f.client.dispose();relay.dispose();await probe;await write;await Promise.all(work);assert.equal(f.timers.size,0);assert(f.sockets.every(s=>s.closed));}
 }
}

async function verifySnapshotDeliveryRefusal(){
 await verifyQamProbeRenderCost();
 const {load}=await import('./fixtures/decky_game_memory_store.mjs');
 const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 for(const mode of ['not-ready','unconfirmed','read-error','late','during','source','hidden','peer','unknown','refused-twice',
   'two-faults','before-deadline','deadline','delivery-deadline','new-probe']){
  const f=fixture(),runId='d'.repeat(32),peer={connection:'1',runId,connected:true};f.bootstrap.runId=runId;
  const timers=new Map(),sent=[];
  const refusal=Promise.withResolvers(),recovery=Promise.withResolvers();
  let scheduled=0,reads=0,opening,outcome='pending',now=100;
  f.client.setVisible(true);const socket=f.sockets.at(-1);socket.readyState=1;
  const relay=new ReadOnlyMirrorRelay({now:()=>now,
   read:async()=>{
    const attempt=++reads;
    if(attempt===2&&mode==='read-error')throw Error('injected read failure');
    if(attempt===3&&mode==='during')await recovery.promise;
    const {runId:_,revision,...view}=f.snapshot();
    return {...view,ready:attempt!==2&&!(attempt===3&&mode==='two-faults'),
     provenance:attempt===2&&mode==='unconfirmed'?{kind:'unconfirmed'}:{kind:'ymcc-native',pid:123}};
   },observe:()=>()=>{},schedule:(action,delay)=>{timers.set(++scheduled,{action,delay});return scheduled;},cancel:id=>timers.delete(id),
   reply:async(_connection,message)=>{
    sent.push(structuredClone(message));
    if(message.probeId&&!message.snapshot.ready){
     if(mode==='late'||mode==='during'||mode==='new-probe'&&message.snapshot.revision===2)await refusal.promise;
     if(mode==='unknown')throw Error('delivery outcome unavailable');
     return false;
    }
    if(message.probeId&&mode==='refused-twice')return false;
    if(mode==='delivery-deadline'&&!message.probeId&&message.snapshot.ready&&reads===3)now=15100;
    socket.emit('message',message);return true;
   }});
  const raw=socket.send.bind(socket);socket.send=value=>{raw(value);void relay.request({...peer,request:JSON.parse(value)});};
  try{
   relay.connected(peer);socket.emit('open');await flush();
   if(mode==='new-probe'){
    f.client.setIntentPending({},true);
    const old=f.client.testConnection().catch(error=>error),retired=f.client.probe.id;
    await flush();f.client.setVisible(false);assert.match((await old).message,/隐藏/);
    f.client.setVisible(true);
    opening=f.client.checkConnectionOnOpen().then(()=>{outcome='finished';});
    assert.notEqual(f.client.probe.id,retired);await flush();refusal.resolve();await flush();
   }else opening=f.client.checkConnectionOnOpen().then(()=>{outcome='finished';});
   const probe=f.client.probe;await flush();
   assert.equal(reads,2);assert.equal(timers.size,1);assert.equal(sent.at(-1).probeId,probe.id);
   const [id,retry]=timers.entries().next().value;
   if(mode==='source')relay.invalidate('game');
   if(mode==='hidden')await relay.request({...peer,request:{command:'snapshot',runId,subscribe:false}});
   if(mode==='peer')relay.connected({...peer,connection:'2',connectionRevision:2});
   if(mode==='deadline')now=15100;
   if(mode==='before-deadline'||mode==='delivery-deadline')now=15099;
   assert.equal(retry.delay,250);timers.delete(id);retry.action();await flush();
   refusal.resolve();await flush();recovery.resolve();await flush();
   if(mode==='two-faults'){
    assert.equal(timers.size,1);assert.equal(outcome,'pending');
    const [nextId,next]=timers.entries().next().value;
    assert.equal(next.delay,1000);timers.delete(nextId);next.action();await flush();
   }
   const row={mode:'refused-recovery-'+mode,reads,scheduled,outcome,ready:f.client.snapshot().snapshot?.ready,
    verified:f.client.connectionVerified(runId),clientTimers:f.timers.size,requests:socket.sent.length,
    replies:sent.map(m=>({revision:m.snapshot.revision,tagged:!!m.probeId,ready:m.snapshot.ready}))};
   openingReadMeasurements.push(row);
   if(['source','hidden','peer','unknown','refused-twice','deadline','delivery-deadline'].includes(mode)){
    assert.equal(row.outcome,'pending');assert.equal(row.verified,false);
    assert.equal(sent.filter(m=>m.probeId).length,mode==='refused-twice'?2:1,mode);
    assert.equal(timers.size,0);assert.equal(scheduled,1);assert.equal(socket.sent.length,2);
    if(mode==='hidden'||mode==='peer')assert.equal(reads,2);
    continue;
   }
   assert.equal(outcome,'finished','refused probe stranded behind healthy recovery: '+JSON.stringify(row));
   assert(row.ready&&row.verified);assert.equal(timers.size,0);assert.equal(f.timers.size,0);
   const expectedReads=mode==='two-faults'?4:3;
   assert.equal(reads,expectedReads);assert.equal(scheduled,expectedReads-2);assert.equal(socket.sent.length,mode==='new-probe'?3:2);
   assert(socket.sent.every(m=>m.command==='snapshot'));assert.equal(f.sockets.length,1);
   const recovered=sent.filter(m=>m.snapshot.ready&&m.snapshot.revision!==1);
   assert.equal(recovered.length,2);assert(recovered.some(m=>!m.probeId));assert(recovered.some(m=>m.probeId===probe.id));
  }finally{refusal.resolve();recovery.resolve();f.client.dispose();relay.dispose();await opening;await flush();assert.equal(timers.size,0);assert.equal(f.timers.size,0);}
 }
 for(const mode of ['subscription-live','subscription-expired']){
  let now=100,reads=0,opening;
  const f=fixture({now:()=>now}),runId='e'.repeat(32),peer={connection:'1',runId,connected:true};
  f.bootstrap.runId=runId;f.client.setVisible(true);
  const observed=[];
  const unsubscribe=f.client.subscribe(state=>observed.push(state.snapshot?.revision));
  const socket=f.sockets.at(-1),timers=new Map(),sent=[];
  socket.readyState=1;
  const relay=new ReadOnlyMirrorRelay({now:()=>now,observe:()=>()=>{},
   read:async()=>{reads++;return {...f.snapshot(),provenance:{kind:'ymcc-native',pid:123}};},
   schedule:(fn,delay)=>{timers.set(fn,delay);return fn;},cancel:fn=>timers.delete(fn),
   reply:async(_connection,message)=>{
    sent.push(message);
    if(message.probeId){
     await flush();now=15100;
     socket.emit('message',message);return true;
    }
    if(sent.length===2)return true; // Hold a real ordinary reply in transit.
    if(sent.length===3||sent.length===4)return false;
    socket.emit('message',message);return true;
   }
  });
  const request=()=>relay.request({...peer,request:{command:'snapshot',runId}});
  const raw=socket.send.bind(socket);
  socket.send=value=>{raw(value);void relay.request({...peer,request:JSON.parse(value)});};
  try{
   relay.connected(peer);socket.emit('open');await flush();
   await request();
   assert.equal(sent.length,2);
   opening=f.client.checkConnectionOnOpen();
   const ordinary=request();
   if(mode==='subscription-live')socket.emit('message',sent[1]);
   await ordinary;await flush();await opening;
   assert.equal(sent.length,4);assert.equal(reads,2);
   assert.equal(f.client.snapshot().snapshot.revision,1);
   assert.equal(f.client.connectionVerified(runId),false);
   assert.equal(timers.size,1);
   const [[retry,delay]]=timers;timers.delete(retry);assert.equal(delay,250);
   now+=delay;retry();await flush();
   assert.equal(sent.length,5);assert.equal(sent[4].probeId,undefined);
   const state=f.client.snapshot(),live=mode==='subscription-live';
   assert.equal(state.connected,live);
   assert.equal(state.snapshot?.revision,live?2:undefined);
   assert.equal(observed.at(-1),live?2:undefined);
   assert.equal(observed.filter(revision=>revision===2).length,live?1:0);
   assert.equal(f.client.connectionVerified(runId),false,'ordinary delivery cannot certify a failed opening');
   assert.equal(timers.size,0);assert.equal(reads,2);
   assert(socket.sent.every(packet=>packet.command==='snapshot'));
   console.log(JSON.stringify({mode,reads,connected:state.connected,revision:state.snapshot?.revision}));
  }finally{unsubscribe();relay.dispose();f.client.dispose();await opening;assert.equal(f.timers.size,0);}
 }
 for(const mode of ['within','expired','queued','ordinary-first','ordinary-delivered','paused',
   'probe-on-time','late-probe-first','late-probe-last']){
  const f=fixture(),runId='c'.repeat(32),peer={connection:'1',runId,connected:true};
  const probeId='probe:shared:1',sent=[],timers=new Map();
  let now=100,reads=0;
  const relay=new ReadOnlyMirrorRelay({now:()=>now,observe:()=>()=>{},
   read:async()=>{reads++;return {...f.snapshot(),provenance:{kind:'ymcc-native',pid:123}};},
   schedule:(fn,delay)=>{timers.set(fn,delay);return fn;},cancel:fn=>timers.delete(fn),
   reply:async(_connection,message)=>{
    sent.push(message);
    if(message.probeId&&(mode==='probe-on-time'||mode.startsWith('late-probe-'))){
     if(mode==='late-probe-last')await flush();
     now=mode==='probe-on-time'?15099:15100;
     return true;
    }
    if(message.probeId&&mode==='ordinary-first')await flush();
    return mode==='ordinary-delivered'&&!message.probeId;
   }
  });
  const request=extra=>relay.request({...peer,request:{command:'snapshot',runId,...extra}});
  try{
   relay.connected(peer);
   await Promise.all([request({probeId}),request({})]);await flush();
   assert.equal(reads,1);assert.equal(sent.length,2);
   assert.equal(sent[0].snapshot.revision,sent[1].snapshot.revision);
   if(mode==='probe-on-time'){assert.equal(timers.size,0);continue;}
   assert.equal(timers.size,1,mode);
   const [[run,delay]]=timers;
   assert.equal(delay,250);timers.delete(run);
   now=mode==='within'||mode==='queued'?15099:15100;
   run();
   if(mode==='queued')now=15100;
   if(mode==='paused')await request({subscribe:false});
   await flush();
   const expected=mode==='within'?[probeId]:['ordinary-delivered','paused'].includes(mode)?[]:[undefined];
   assert.deepEqual(sent.slice(2).map(packet=>packet.probeId),expected,'shared resend: '+mode);
   assert.equal(reads,1);assert.equal(timers.size,0);
  }finally{relay.dispose();f.client.dispose();}
 }
 for(const mode of ['within','expired','queued']){
  const f=fixture(),runId='c'.repeat(32),peer={connection:'1',runId,connected:true};
  let now=100,reads=0;
  const sent=[],timers=new Map();
  const relay=new ReadOnlyMirrorRelay({now:()=>now,observe:()=>()=>{},
   read:async()=>{reads++;return {...f.snapshot(),provenance:{kind:'ymcc-native',pid:123}};},
   schedule:(fn,delay)=>{timers.set(fn,delay);return fn;},cancel:fn=>timers.delete(fn),
   reply:async(_connection,message)=>{sent.push(message.probeId);return !message.probeId;}
  });
  try{
   relay.connected(peer);
   await relay.request({...peer,request:{command:'snapshot',runId,probeId:'probe:expiry:1'}});
   await flush();
   assert.equal(timers.size,1);
   const [[run,delay]]=timers;
   assert.equal(delay,250);timers.delete(run);
   const before=reads;
   now=mode==='expired'?15100:15099;run();
   if(mode==='queued')now=15100;
   await flush();
   assert.equal(sent.filter(Boolean).length,mode==='within'?2:1,'stable probe resend: '+mode);
   assert.equal(reads,before);assert.equal(timers.size,0);
  }finally{relay.dispose();f.client.dispose();}
 }
 for(const order of ['old-last','old-first','old-after-retry','current-delivered','current-unknown','automatic']){
  const f=fixture(),runId='b'.repeat(32),peer={connection:'1',runId,connected:true};f.bootstrap.runId=runId;
  const held=Promise.withResolvers(),retired=Promise.withResolvers(),timers=new Map(),sent=[],owner={};
  let reads=0,scheduled=0,oldId,currentId,old,current,outcome='pending';
  f.client.setVisible(true);const socket=f.sockets.at(-1);socket.readyState=1;
  const relay=new ReadOnlyMirrorRelay({
   read:async()=>{
    if(++reads===2)await held.promise;
    const {runId:_,revision,...view}=f.snapshot();return {...view,provenance:{kind:'ymcc-native',pid:123}};
   },observe:()=>()=>{},schedule:(action,delay)=>{timers.set(++scheduled,{action,delay});return scheduled;},cancel:id=>timers.delete(id),
   reply:async(_connection,message)=>{
    if(message.probeId){
     sent.push(structuredClone(message));
     if(message.probeId===oldId){if(order!=='old-first')await retired.promise;return false;}
     if(message.probeId===currentId&&sent.filter(m=>m.probeId===currentId).length===1){
      if(order==='current-unknown')throw Error('send outcome unavailable');
      if(order!=='current-delivered')return false;
     }
    }
    socket.emit('message',message);return true;
   }});
  const raw=socket.send.bind(socket);socket.send=value=>{raw(value);void relay.request({...peer,request:JSON.parse(value)});};
  try{
   relay.connected(peer);socket.emit('open');await flush();
   // An existing delayed user intent retains the subscription across a fast close/open.
   f.client.setIntentPending(owner,true);
   old=f.client.testConnection().catch(error=>error);oldId=f.client.probe.id;await flush();
   assert.equal(reads,2);f.client.setVisible(false);assert.match((await old).message,/隐藏/);
   f.client.setVisible(true);
   current=(order==='automatic'?f.client.checkConnectionOnOpen():f.client.testConnection()).then(
    result=>{outcome='resolved';return result;},error=>{outcome='rejected';return error;});
   currentId=f.client.probe.id;assert.notEqual(currentId,oldId);
   held.resolve();await flush();
   assert.equal(sent.length,2);assert.equal(sent[0].snapshot.revision,sent[1].snapshot.revision);
   const readsBefore=reads,requestsBefore=socket.sent.length;
   if(order!=='old-after-retry'){retired.resolve();await flush();}
   const retryNeeded=!['current-delivered','current-unknown'].includes(order);
   assert.equal(timers.size,Number(retryNeeded),order+': retired refusal cannot create retry debt');
   if(retryNeeded){
    const [id,retry]=timers.entries().next().value;
    assert.equal(retry.delay,250);timers.delete(id);retry.action();await flush();
    const row={order,oldId,currentId,resent:sent.at(-1).probeId,reads,outcome};
    console.log(JSON.stringify({reopenDelivery:row}));
    assert.equal(row.resent,currentId,order+': only the live opening owns the resend');
    assert.deepEqual(sent.at(-1),sent.find(m=>m.probeId===currentId));
   }
   retired.resolve();await flush();
   assert.equal(outcome,order==='current-unknown'?'pending':'resolved');
   assert.equal(timers.size,0);assert.equal(scheduled,Number(retryNeeded));
   assert.equal(f.sockets.length,1);assert.equal(socket.closed,false);
   assert.equal(reads,readsBefore);assert.equal(socket.sent.length,requestsBefore);
   assert(socket.sent.every(message=>message.command==='snapshot'));
  }finally{held.resolve();retired.resolve();f.client.dispose();relay.dispose();await current;await old;await flush();assert.equal(timers.size,0);assert.equal(f.timers.size,0);}
 }
 for(const mode of ['ordinary','probe','persistent','hidden','source','peer','ambiguous']){
  const f=fixture(),run='b'.repeat(32),peer={connection:'1',runId:run,connected:true};f.bootstrap.runId=run;
  const timers=new Map(),sent=[];let timerId=0,reads=0,generation=1,refusals=mode==='probe'?0:mode==='persistent'?2:1,probe;
  f.client.setVisible(true);const socket=f.sockets.at(-1);socket.readyState=1;
  const relay=new ReadOnlyMirrorRelay({read:async()=>{
   ++reads;const {runId,revision,...view}=f.snapshot();return {...view,generation,provenance:{kind:'ymcc-native',pid:123}};
  },observe:()=>()=>{},schedule:(action,delay)=>{const id=++timerId;timers.set(id,{action,delay});return id;},cancel:id=>timers.delete(id),
   reply:async(connection,message)=>{
    sent.push({connection,...structuredClone(message)});
    if(refusals>0){--refusals;if(mode==='ambiguous')throw new Error('Unknown IPC result');return false;}
    if(connection===peer.connection)socket.emit('message',message);return true;
   }});
  const rawSend=socket.send.bind(socket);socket.send=raw=>{rawSend(raw);void relay.request({...peer,request:JSON.parse(raw)});};
  try{
   relay.connected(peer);socket.emit('open');await flush();
   if(mode==='probe'){assert(f.client.snapshot().snapshot?.ready);refusals=1;probe=f.client.testConnection();void probe.catch(()=>{});await flush();}
   const initialSent=sent.length,initialReads=reads,initialRequests=socket.sent.length;
   const row={mode:'delivery-refusal-'+mode,attemptsBefore:initialSent,readsBefore:initialReads,retryTimers:timers.size,originalDeadlines:f.timers.size};
   openingReadMeasurements.push(row);
   if(mode==='ambiguous'){assert.equal(timers.size,0,'Unknown IPC outcome is not a definite refusal');continue;}
   assert.equal(timers.size,1,'A definite refusal of the current snapshot must arm one local retry');
   const [id,retry]=timers.entries().next().value;assert.equal(retry.delay,250);
   const initial=sent.at(-1);
   if(mode==='hidden'){
    f.client.setPassiveDemand('hud',true);f.client.setVisible(false);await flush();
    assert.equal(socket.closed,false);assert.equal(socket.sent.at(-1).subscribe,false,'HUD retains the peer while the sidebar pauses');
   }
   if(mode==='source'){++generation;relay.invalidate('power');await flush();}
   if(mode==='peer')relay.connected({...peer,connection:'2',connectionRevision:2});
   const retired=['hidden','source','peer'].includes(mode);
   if(retired)assert.equal(timers.size,0,'The old delivery lease must be canceled at the ownership edge');
   const beforeCallback=sent.length;timers.delete(id);retry.action();await flush();
   assert.equal(timers.size,0,'One rejection may not grow into a polling loop');
   assert.equal(sent.length-beforeCallback,retired?0:1,'Dispatched old callback must not send');
   if(mode==='source')assert.equal(f.client.snapshot().snapshot.generation,2);
   if(!retired){
    assert.equal(reads,initialReads,'Reuse the resolved current snapshot');
    assert.equal(socket.sent.length,initialRequests,'Do not request another client snapshot');
    assert.deepEqual(sent.at(-1),initial,'Original revision, peer and probe nonce stay intact');
    if(mode==='persistent')assert.equal(f.timers.size,row.originalDeadlines,'Repeated refusal leaves the original client deadline intact');
    else{assert(f.client.snapshot().snapshot?.ready);assert.equal(f.timers.size,0);}
    if(probe)assert.equal((await probe).pid,123);
    assert.equal(f.sockets.length,1);assert.equal(socket.closed,false);
   }
   assert(socket.sent.every(message=>message.command==='snapshot'));
   Object.assign(row,{resends:sent.length-beforeCallback,readsAfter:reads,commands:socket.sent.length,settingsCommands:0,sockets:f.sockets.length});
  }finally{f.client.dispose();relay.dispose();if(probe)await probe.catch(()=>{});await flush();assert.equal(timers.size,0);assert.equal(f.timers.size,0);}
 }
}

async function verifyQamProbeRenderCost(){
 const rows=[];
 for(const mode of ['opening','retry-copy','timeout','close','same-revision-change','fan-disabled','action-revoked','lamp-change','push-burst']){
  const f=fixture(),socket=f.connect();socket.readyState=1;
  const client=f.client,panels=[[],[]],full=[],fans=[],tdp=[],stops=[];
  let clones=0,started=false;
  const snapshot=client.snapshot.bind(client);
  client.snapshot=(...args)=>{if(started)++clones;return snapshot(...args);};
  try{
   for(const panel of panels)stops.push(client.subscribe(state=>{if(started)panel.push(state);},{skipProbeStatus:true}));
   stops.push(client.subscribe(state=>{if(started)full.push(state.connectionTest?.pending);}));
   stops.push(client.subscribeFanIntent(state=>{if(started)fans.push(state);},()=>true));
   stops.push(client.subscribePerformanceIntent(view=>{if(started)tdp.push(view);},()=>true));
   started=true;
   const result=mode==='opening'?client.checkConnectionOnOpen():client.testConnection().catch(error=>error);
   const {id}=client.probe;
   const send=(view,probeId)=>socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:view});
   const view={...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123},
    actions:{fan:true,game:true},losslessProgram:{known:true,running:false}};
   view.fan.choices[0].disabled=false;
   if(mode==='timeout')f.fireDelay(15000);
   else if(mode==='close'){client.setPassiveDemand('hud',true);client.setVisible(false);}
   else{
    if(mode!=='opening')send(view);
    if(mode==='push-burst'){
     const sent=socket.sent.length,timer=client.probe.timer;
     for(let n=0;n<20;n++)send(view);
     assert.equal(client.probe.id,id);assert.equal(client.probe.timer,timer);
     assert.equal(socket.sent.length,sent);
     assert.deepEqual([...panels.map(p=>p.length),fans.length,tdp.length],[1,1,1,1]);
     view.actions.fan=false;send(view);
     assert.equal(fans.at(-1).snapshot.actions.fan,false);
     assert.equal(client.probe.id,id);
    }
    if(mode==='same-revision-change'){
     view.game.identity='app:481:pid202:birthC';view.fan.canToggle=false;view.ready=false;
    }
    if(mode==='fan-disabled')view.fan.choices[0].disabled=true;
    if(mode==='action-revoked')view.actions.fan=false;
    if(mode==='lamp-change')view.losslessProgram.running=true;
    send(view,id);
   }
   await result;
   const row={mode:'qam-probe-render-'+mode,clones,panels:panels.map(p=>p.length),fan:fans.length,tdp:tdp.length,full};
   rows.push(row);openingReadMeasurements.push(row);
   assert.equal(full[0],true);assert.equal(full.at(-1),false);
   assert.equal(clones,full.length+panels[0].length+panels[1].length);
   if(mode==='same-revision-change'){
    assert.equal(panels[0].at(-1).snapshot.game.identity,view.game.identity);
    assert.equal(panels[0].at(-1).snapshot.ready,false);assert.equal(tdp.at(-1),null);
    assert.equal(fans.at(-1).snapshot.game.identity,view.game.identity);
   }
   if(mode==='close')assert.equal(panels[0].at(-1).snapshot,null);
   if(mode==='opening')assert.equal(client.connectionVerified('run-1'),true);
   if(mode==='retry-copy')assert.equal(client.snapshot().connectionTest.pending,false);
   if(mode==='fan-disabled')assert.equal(fans.at(-1).snapshot.fan.choices[0].disabled,true);
   if(mode==='action-revoked')assert.equal(fans.at(-1).snapshot.actions.fan,false);
   if(mode==='lamp-change')assert.equal(panels[0].at(-1).snapshot.losslessProgram.running,true);
  }finally{for(const stop of stops)stop();client.dispose();assert.equal(f.timers.size,0);}
 }
 for(const [i,changes] of [1,1,0,1,2,2,2,2,2].entries()){
  const row=rows[i];
  assert.deepEqual([...row.panels,row.fan,row.tdp],Array(4).fill(changes),'unnecessary probe publication: '+JSON.stringify(rows));
 }
}
async function verifyClientDiagnostic(){
 // A source notification can run after the read settles but before its reply
 // is sent. The active nonce must wait for the replacement owner's state.
 {
  const {load}=await import('./fixtures/decky_game_memory_store.mjs');
  const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports});
  const f=fixture(),run='b'.repeat(32),peer={connection:'1',runId:run,connected:true};f.bootstrap.runId=run;
  f.client.setVisible(true);const socket=f.sockets.at(-1);socket.readyState=1;
  let reads=0,hold=false,inject=false,outcome='pending',result,release;
  const blocked=new Promise(resolve=>{release=resolve;}),outbound=[],pending=[];
  const relay=new ReadOnlyMirrorRelay({read:async()=>{
   const number=++reads;if(hold&&number===3)await blocked;
   const {runId,revision,...view}=f.snapshot();return {...view,generation:number===3?2:1,provenance:{kind:'ymcc-native',pid:123}};
  },observe:()=>()=>{},schedule:f.client.deps.schedule,cancel:f.client.deps.cancel,
   reply:async(_key,message)=>{outbound.push(structuredClone(message));socket.emit('message',message);return true;}});
  relay.connected(peer);
  const send=socket.send.bind(socket);socket.send=raw=>{send(raw);pending.push(relay.request({...peer,request:JSON.parse(raw)}));};
  const snapshot=relay.snapshot.bind(relay);
  relay.snapshot=()=>{const read=snapshot();if(inject){inject=false;void read.then(()=>relay.invalidate('power'));}return read;};
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  try{
   socket.emit('open');await Promise.all(pending);assert.equal(reads,1);
   hold=inject=true;
   result=f.client.testConnection().then(value=>{outcome='resolved';return value;},error=>{outcome='rejected';return error;});
   const timer=f.client.probe.timer,nonce=f.client.probe.id;await flush();assert.equal(reads,3);
   const reply=outbound.find(message=>message.probeId===nonce);
   const row={mode:'read-invalidated-before-reply',outcomeAtBoundary:outcome,readyAtBoundary:reply?.snapshot.ready,
    proofAtBoundary:reply?.snapshot.provenance?.kind,timerRetained:f.timers.has(timer)};openingReadMeasurements.push(row);
   assert.equal(row.outcomeAtBoundary,'pending','A settled read from the retired source must not authenticate the current probe');
   assert.equal(row.readyAtBoundary,false);assert.equal(row.proofAtBoundary,'unconfirmed');assert.equal(row.timerRetained,true);
   release();await Promise.all(pending);await flush();
   assert.equal((await result).pid,123);assert.equal(f.client.snapshot().snapshot.generation,2);
   assert.equal(reads,3,'Use the already triggered replacement read');assert.equal(f.sockets.length,1);
   assert.equal(f.timers.size,0);assert.equal(socket.sent.length,2);assert(socket.sent.every(p=>p.command==='snapshot'));
   Object.assign(row,{reads,remainingTimers:f.timers.size,settingsCommands:0,settledGeneration:f.client.snapshot().snapshot.generation});
  }finally{release();f.client.dispose();relay.dispose();if(result)await result;await Promise.all(pending);await flush();assert.equal(f.timers.size,0);}
 }
 // A temporary view derived from a previous healthy cache is not a fresh
 // native reply. Join the actual relay and client to check the wire contract.
 for(const nativeFirst of [false,true]){
  const {load}=await import('./fixtures/decky_game_memory_store.mjs');
  const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports});
  const f=fixture(),run='a'.repeat(32),peer={connection:'1',runId:run,connected:true};f.bootstrap.runId=run;
  f.client.setVisible(true);const socket=f.sockets.at(-1);socket.readyState=1;
  let churn=0,reads=0,outcome='pending',probeResult,held;
  const pending=[],delivered=[];
  const relay=new ReadOnlyMirrorRelay({read:async()=>{
   reads++;if(churn>0){churn--;relay.invalidate('power');}
   const {runId,revision,...view}=f.snapshot(reads);return {...view,provenance:{kind:'ymcc-native',pid:123}};
  },observe:()=>()=>{},schedule:f.client.deps.schedule,cancel:f.client.deps.cancel,
   reply:async(_connection,message)=>{
    delivered.push(structuredClone(message));
    if(nativeFirst&&message.probeId&&message.snapshot.provenance?.kind==='unconfirmed')held=structuredClone(message);
    else socket.emit('message',message);
    return true;
   }});
  relay.connected(peer);const originalSend=socket.send.bind(socket);
  socket.send=raw=>{originalSend(raw);pending.push(relay.request({...peer,request:JSON.parse(raw)}));};
  const flush=async()=>{await Promise.all(pending);await new Promise(resolve=>setImmediate(resolve));};
  try{
   socket.emit('open');await flush();assert.equal(reads,1);
   assert.equal(f.client.snapshot().snapshot.provenance.kind,'ymcc-native');
   churn=3;probeResult=f.client.testConnection().then(result=>{outcome='success';return result;},()=>{outcome='rejected';return null;});
   const probe=f.client.probe;assert(probe);const timer=probe.timer;
   await flush();
   const temporary=delivered.find(message=>message.probeId===probe.id)?.snapshot;
   const row={mode:'cached-deferred-connection-proof',nativeFirst,readsBeforeRecovery:reads,temporaryReady:temporary?.ready,
    temporaryProvenance:temporary?.provenance?.kind??'absent',outcomeBeforeRecovery:outcome,
    sameProbe:f.client.probe===probe&&f.client.probe.timer===timer,wireRequests:socket.sent.length};
   openingReadMeasurements.push(row);
   assert(temporary);assert.equal(temporary.ready,false);assert.equal(reads,4);
   assert.notEqual(temporary.provenance?.kind,'ymcc-native','Deferred view must not borrow proof from the previous healthy cache');
   assert.equal(outcome,'pending');assert.equal(row.sameProbe,true);assert.equal(row.wireRequests,2);
   row.beforeRecovery=delivered.map(m=>({revision:m.snapshot.revision,tagged:!!m.probeId,kind:m.snapshot.provenance?.kind}));
   if(nativeFirst)assert(delivered.some(m=>!m.probeId&&m.snapshot.revision===temporary.revision&&
     m.snapshot.provenance?.kind==='unconfirmed'),'ordinary deferred twin missing: '+JSON.stringify(row));
   assert.deepEqual([...f.timers.values()].map(value=>value.delay).sort((a,b)=>a-b),[250,15000]);
   f.fireDelay(250);await flush();
   if(nativeFirst){
    const current=f.client.snapshot().snapshot;
    assert.equal(current.provenance.kind,'ymcc-native');assert(current.revision>temporary.revision);
    assert(held&&held.probeId===probe.id);assert.equal(outcome,'pending','native push alone cannot finish the probe');
    socket.emit('message',held);await flush();
    Object.assign(row,{current:current.revision,deferred:temporary.revision,afterHeld:outcome,remainingTimers:f.timers.size});
    assert.equal(outcome,'success','fresh native state preceded the deferred receipt: '+JSON.stringify(row));
    assert.equal(f.client.snapshot().snapshot.revision,current.revision);
   }
   assert.equal((await probeResult).pid,123);assert.equal(reads,5);assert.equal(f.timers.size,0);
   assert.equal(f.client.snapshot().snapshot.ready,true);assert.equal(socket.sent.length,2);
   assert.equal(f.sockets.length,1);assert.equal(socket.closed,false);
   assert(socket.sent.every(packet=>packet.command==='snapshot'));
   Object.assign(row,{readsAfterRecovery:reads,outcomeAfterRecovery:outcome,remainingTimers:f.timers.size});
  }finally{f.client.dispose();relay.dispose();if(probeResult)await probeResult;await flush();assert.equal(f.timers.size,0);}
 }
 {
  const f=fixture(),completed=[];
  f.bootstrap.wallpaperProtocol=1;
  f.client.deps.connectionCheckCompleted=()=>completed.push(f.client.connectionVerified('run-1'));
  let opening;
  try{
   const s=f.connect();s.readyState=1;f.client.setPassiveDemand('wallpaper',true);
   assert(f.client.sendWallpaper('wallpaper.context',{contextSeq:12,appId:'480',visible:true}));
   const wallpaper=f.client.wallpaperDeadline;
   opening=f.client.checkConnectionOnOpen();
   const probe=f.client.probe,readCount=s.sent.length;
   const reply={type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(2),ready:false,provenance:{kind:'unconfirmed'}}};
   s.emit('message',reply);
   s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(3),provenance:{kind:'ymcc-native',pid:222}}});
   assert.equal(f.client.connectionVerified('run-1'),false);
   s.emit('message',{...reply,probeId:probe.id});
   assert.equal(f.client.probe,null);assert.equal(await opening,true);assert.deepEqual(completed,[true]);
   assert.equal(f.client.wallpaperDeadline,wallpaper);assert.equal(wallpaper.proven,false);
   assert.equal(f.timers.size,1);assert(f.timers.has(wallpaper.timer));
   s.emit('message',{type:'wallpaper-context-accepted',runId:'run-1',contextSeq:12,appId:'480'});
   assert.equal(f.timers.size,0);assert.equal(s.sent.length,readCount);
   openingReadMeasurements.push({mode:'reordered-opening-preserves-wallpaper-lease',completed,proven:wallpaper.proven,remainingTimers:f.timers.size});
  }finally{f.client.dispose();if(opening)await opening;assert.equal(f.timers.size,0);}
 }
 for(const boundary of ['missing','cached','before-send','other-copy','copy-generation','copy-game','current-generation','current-game','deadline']){
  let now=0,settled='pending',done;
  const f=fixture({now:()=>now}),s=f.connect();s.readyState=1;
  const emit=(snapshot,probeId)=>s.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot});
  const deferred={...f.snapshot(2),ready:false,provenance:{kind:'unconfirmed'}};
  const other={...deferred.game,identity:'app:481:pid201:birthB'};
  try{
   if(boundary==='cached')emit(deferred);
   if(boundary==='before-send')f.client.deps.steam=()=>{emit(deferred);return{availability:'unavailable'};};
   done=f.client.testConnection().then(value=>{settled='success';return value;},error=>{settled='rejected';return error;});
   const probe=f.client.probe,requests=s.sent.length;
   if(!['missing','cached','before-send'].includes(boundary)){
    emit({...deferred,...(boundary==='other-copy'?{revision:3}:{}),
      ...(boundary==='copy-generation'?{generation:2}:{}),...(boundary==='copy-game'?{game:other}:{})});
   }
   const native={...f.snapshot(4),provenance:{kind:'ymcc-native',pid:222},
    ...(boundary==='current-generation'?{generation:2}:{}),...(boundary==='current-game'?{game:other}:{})};
   emit(native);
   if(boundary==='deadline')now=15000;
   emit(deferred,probe.id);await Promise.resolve();
   openingReadMeasurements.push({mode:'deferred-proof-boundary',boundary,settled,timers:f.timers.size});
   assert.equal(f.client.snapshot().snapshot.revision,4);
   if(boundary==='deadline'){
    assert.equal(settled,'rejected');assert.match((await done).message,/15 秒/);
   }else{
    assert.equal(settled,'pending','unrelated deferred copy completed the probe: '+boundary);
    assert.equal(f.client.probe,probe);assert(f.timers.has(probe.timer));
    emit({...native,revision:5});assert.equal((await done).revision,5);
   }
   assert.equal(f.timers.size,0);assert.equal(s.sent.length,requests);
  }finally{f.client.dispose();if(done)await done;assert.equal(f.timers.size,0);}
 }
 for(const noise of ['previous-tag','unconfirmed-push']){
  const f=fixture(),s=f.connect();s.readyState=1;
  let pending;
  try{
   const expired=f.client.testConnection().catch(error=>error);
   const previousId=s.sent.at(-1).probeId;
   f.fireDelay(15000);assert.match((await expired).message,/15 秒/);
   let outcome='pending';
   pending=f.client.testConnection().then(result=>{outcome='success';return result;},()=>{outcome='rejected';return null;});
   const probe=f.client.probe,requests=s.sent.length;assert(probe&&probe.id!==previousId);
   s.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.id,snapshot:{...f.snapshot(2),ready:false,provenance:{kind:'unconfirmed'}}});
   assert.equal(probe.awaitingNative,true);
   const stale=noise==='previous-tag';
   s.emit('message',{type:'snapshot',runId:'run-1',...(stale?{probeId:previousId}:{}),snapshot:{...f.snapshot(3),provenance:stale?{kind:'ymcc-native',pid:111}:{kind:'unconfirmed'}}});
   await Promise.resolve();
   const row={mode:'deferred-probe-reply-correlation',noise,outcomeAfterNoise:outcome,sameTimer:f.client.probe===probe&&f.timers.has(probe.timer)};
   openingReadMeasurements.push(row);
   assert.equal(outcome,'pending','Unrelated snapshot must not finish a deferred probe: '+noise);
   assert.equal(row.sameTimer,true);
   s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(4),provenance:{kind:'ymcc-native',pid:222}}});
   const result=await pending;assert.equal(result.pid,222);assert.equal(result.revision,4);
   assert.equal(f.timers.size,0);assert.equal(s.sent.length,requests);assert.equal(f.sockets.length,1);
   assert(s.sent.every(packet=>packet.command==='snapshot'));
   Object.assign(row,{resolvedPid:result.pid,requests,remainingTimers:f.timers.size});
  }finally{f.client.dispose();if(pending)await pending;assert.equal(f.timers.size,0);}
 }
 await verifyOpeningTeardownReentry();
 await verifySnapshotObserverReentry();
 for(const mode of ['legacy-unready','ready-unconfirmed'])for(const variant of ['native-arrives','silent','disposed']){
  const deferred=fixture();let tick=100;deferred.client.deps.now=()=>tick;
  const ready=mode==='ready-unconfirmed';
  const unconfirmed=revision=>({...deferred.snapshot(revision),ready,...(ready?{provenance:{kind:'unconfirmed'}}:{generation:0})});
  let opening;
  try{
   const s=deferred.connect();s.readyState=1;deferred.client.setPassiveDemand('connection',true);deferred.client.setVisible(false);
   opening=deferred.client.checkConnectionOnOpen();const probe=deferred.client.probe;assert(probe);const timer=probe.timer,scheduled=deferred.timers.get(timer),beforeRequests=s.sent.length;
   s.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.id,snapshot:unconfirmed(2)});
   for(let n=0;n<40;n++)await Promise.resolve();
   const row={mode:'opening-owner-proof',variant,ready,checking:deferred.client.connectionChecking('run-1'),afterUnconfirmedPackets:s.sent.length-beforeRequests};
   openingReadMeasurements.push(row);
   assert.equal(row.checking,true,'A correlated '+mode+' reply must keep the existing probe pending');
   assert.equal(deferred.client.connectionVerified('run-1'),false,'Deferred view cannot fabricate native connection proof');
   assert.equal(deferred.client.probe,probe);assert.equal(deferred.client.probe.timer,timer);assert.equal(s.sent.length,beforeRequests,'Deferred response does not trigger another snapshot or hidden unsubscribe');
   assert.equal(scheduled.delay,15000);
   if(variant==='native-arrives'){
    for(const [revision,probeId] of [[1,undefined],[3,'probe:older:1']]){
     s.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:{...deferred.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}}});
     assert.equal(deferred.client.probe,probe,'Stale revisions and different nonces cannot finish the opening');
     assert.equal(deferred.client.connectionVerified('run-1'),false);
    }
    tick=2600;s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...deferred.snapshot(4),provenance:{kind:'ymcc-native',pid:123}}});await opening;
    assert.equal(deferred.client.connectionVerified('run-1'),true);assert.equal(deferred.client.connectionChecking('run-1'),false);assert.equal(deferred.timers.size,0);
    assert.deepEqual(s.sent.slice(beforeRequests).map(p=>[p.command,p.subscribe]),[['snapshot',false]],'Recovery only releases its own hidden read lease');
   }else if(variant==='silent'){
    tick=15099;assert.equal(deferred.client.connectionChecking('run-1'),true);
    s.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.id,snapshot:unconfirmed(3)});
    assert.equal(deferred.client.probe.timer,timer,'Repeated deferred replies never renew the original deadline');
    tick=15100;assert.equal(deferred.client.connectionChecking('run-1'),false);assert.equal(deferred.client.connectionReady('run-1'),false);
    deferred.timers.delete(timer);scheduled.action();await opening;assert.equal(deferred.client.connectionVerified('run-1'),false);
   }else{
    deferred.client.dispose();await opening;scheduled.action();assert.equal(deferred.timers.size,0);assert.equal(deferred.client.connectionVerified('run-1'),false);
   }
   assert.equal(deferred.sockets.length,1);assert(s.sent.every(p=>p.command==='snapshot'));
   Object.assign(row,{verified:deferred.client.connectionVerified('run-1'),timers:deferred.timers.size,sockets:deferred.sockets.length,settingsCommands:0});
  }finally{deferred.client.dispose();if(opening)await opening;assert.equal(deferred.timers.size,0);}
 }

 for(const owner of ['opening','direct-probe']){
  const f=fixture(),receipts=[],notifications=[];
  f.client.deps.nativeSnapshotObserved=facts=>receipts.push(facts.ready);
  f.client.deps.connectionCheckCompleted=()=>notifications.push(f.client.connectionVerified('run-1'));
  try{
   const s=f.connect();s.readyState=1;
   const expired=f.client.checkConnectionOnOpen(),oldNonce=f.client.probe.id;
   const lateDeadline=f.timers.get(f.client.probe.timer).action;
   f.fireDelay(15000);await expired;
   assert.deepEqual(notifications,[false]);
   const send=(revision,ready,probeId)=>s.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:{...f.snapshot(revision),ready,provenance:{kind:'ymcc-native',pid:123}}});
   send(2,false);send(3,false,oldNonce);
   assert.equal(f.client.connectionVerified('run-1'),false,'Late snapshots cannot certify an expired opening');
   const lateNotifications=notifications.slice(1);
   const next=owner==='opening'?f.client.checkConnectionOnOpen():f.client.testConnection().catch(error=>error);
   const probe=f.client.probe;assert(probe&&probe.id!==oldNonce);
   send(4,false,oldNonce);
   assert.equal(f.client.probe,probe,'Previous nonce cannot finish the current probe');
   assert.equal(f.client.connectionVerified('run-1'),false);
   const requests=s.sent.length;
   send(5,false,probe.id);
   const outcome=await next;
   if(owner==='opening')assert.equal(outcome,true);else assert.match(outcome.message,/尚未就绪/);
   const row={mode:'not-ready-proof-after-opening-timeout',owner,verified:f.client.connectionVerified('run-1'),businessReady:f.client.snapshot().snapshot?.ready,receipts:[...receipts],notifications:[...notifications],lateNotifications,timers:f.timers.size};
   openingReadMeasurements.push(row);
   assert.equal(row.verified,true,'A new correlated native reply retires the old failure even when controls still wait');
   assert.deepEqual(row.receipts,[false],'Take the browser receipt at the actual native reply, not at a later push');
   assert.deepEqual(lateNotifications,[],'Uncorrelated pushes cannot announce recovery');
   assert.deepEqual(notifications,[false,true],'Only one verified recovery notification');
   assert.equal(row.businessReady,false);
   await assert.rejects(f.client.mutate('game.setField',{field:'acMode',value:'balanced'}),/当前不可操作/);
   lateDeadline();send(6,false,probe.id);send(7,true);
   assert.equal(f.client.connectionVerified('run-1'),true);
   assert.deepEqual(receipts,[false,true]);assert.deepEqual(notifications,[false,true]);
   assert.equal(f.timers.size,0);assert.equal(f.sockets.length,1);assert.equal(s.closed,false);
   assert.equal(s.sent.length,requests);assert(s.sent.every(p=>p.command==='snapshot'));
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 const f=fixture();
 try{
  assert.equal(typeof f.client.connectionDiagnostic,'function','finite client explanation is available');
  assert.equal(f.client.connectionDiagnostic('run-1'),'binding-run-missing');
  const socket=f.connect();socket.readyState=1;
  assert.equal(f.client.connectionDiagnostic(undefined),'native-run-missing');
  assert.equal(f.client.connectionDiagnostic('run-2'),'run-mismatch');
  for(const [state,reason] of [[0,'socket-connecting'],[1,'connected'],[2,'socket-closing'],[3,'socket-closed'],[99,'socket-unavailable']]){socket.readyState=state;assert.equal(f.client.connectionDiagnostic('run-1'),reason);}
  socket.readyState=1;
  const ts=require('typescript'),entry=fs.readFileSync(path.join(root,'decky-plugin/src/index.tsx'),'utf8'),tree=ts.createSourceFile('index.tsx',entry,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const factory=tree.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='createYmccPlugin'&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword));
  const declarations=(factory?.body?.statements??tree.statements).filter(ts.isVariableStatement).flatMap(n=>n.declarationList.declarations);
  const receipt=declarations.find(n=>n.name.getText(tree)==='frontendReceipt');assert(receipt);
  const content=(factory?.body?.statements??tree.statements).find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='Content');
  const panelReady=content.body.statements.filter(ts.isVariableStatement).flatMap(n=>n.declarationList.declarations).find(n=>n.name.getText(tree)==='panelNativeReady');
  assert(panelReady?.initializer,'Use the actual Content readiness expression');
  const panelEffect=content.body.statements.filter(ts.isExpressionStatement).map(n=>n.expression).find(n=>ts.isCallExpression(n)&&n.expression.getText(tree)==='React.useLayoutEffect'&&n.arguments[0]?.getText(tree).includes('committedQamPanels.set'));
  assert(panelEffect,'The actual Content layout effect must publish observed commits');
  const committedQamPanels=new Map(),panelScope={qamCommitSerial:0,client:f.client,window:f.nativeWindow,dismounted:false,directConsoleInstalled:false,placement:{active:true},committedQamPanels,__YMCC_DECKY_BUILD_ID__:'a'.repeat(64)};
  const receiptSource=transformSync('globalThis.receipt='+receipt.initializer.getText(tree),{loader:'ts'}).code;
  const exposure=vm.runInNewContext(receiptSource+';({receipt:globalThis.receipt,retire:()=>{dismounted=true}})',panelScope);
  const compiled=transformSync(panelEffect.arguments[0].getText(tree),{loader:'ts'}).code;
  const mount=(visible,isConnected,runId,nativeReady,rootNode={isConnected})=>vm.runInNewContext(compiled,{
    ...panelScope,get qamCommitSerial(){return panelScope.qamCommitSerial},set qamCommitSerial(v){panelScope.qamCommitSerial=v},visible,sidebarRoot:{current:rootNode},panelRun:runId,panelReadyReceipt:nativeReady?f.client.snapshot().qamReadyReceipt:undefined,visibilityOwner:{current:{}}
  })();
  assert.equal(exposure.receipt.connectionReady,true);assert.equal(exposure.receipt.connectionState,'connected');
  assert.equal(f.client.connectionVerified('run-1'),false,'Bare TCP and an uncorrelated snapshot cannot suppress UI recovery');
  let proofNotifications=0;f.client.deps.connectionCheckCompleted=()=>{proofNotifications++;};
  const proof=f.client.checkConnectionOnOpen(),nonce=f.client.probe.id;
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId:'wrong',snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(f.client.connectionVerified('run-1'),false,'An uncorrelated native packet is not current opening proof');
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId:nonce,snapshot:{...f.snapshot(3),provenance:{kind:'ymcc-native',pid:123}}});await proof;
  assert.equal(proofNotifications,1,'A completed opening retires cached failure facts exactly once');
  assert.equal(f.client.connectionVerified('run-1'),true);assert.equal(exposure.receipt.connectionVerified,true);
  assert.equal(f.client.connectionVerified('run-2'),false);
  // Read before the bootstrap event for a same-run replacement is delivered.
  const beforeBindingRead=socket.sent.length,beforeBindingTimers=f.timers.size;
  const currentBinding=f.nativeWindow.__YMCC_DECKY_MIRROR__;
  for(const nextBinding of [{...currentBinding,token:'TEST-NEXT'}, {...currentBinding,revoked:true}]){
    f.nativeWindow.__YMCC_DECKY_MIRROR__=nextBinding;
    assert.equal(exposure.receipt.connectionVerified,false,'A current run ID alone cannot retain old transport proof');
    assert.equal(exposure.receipt.connectionReady,false);
    assert.equal(exposure.receipt.connectionChecking,false);
    assert.equal(exposure.receipt.connectionState,'transport-unconfirmed');
  }
  f.nativeWindow.__YMCC_DECKY_MIRROR__={...currentBinding};
  assert.equal(exposure.receipt.connectionVerified,true,'Equivalent binding publications retain current proof');
  assert.equal(socket.sent.length,beforeBindingRead);assert.equal(f.timers.size,beforeBindingTimers);
  assert.equal(exposure.receipt.qamPanelState,'unobserved');
  assert.equal(mount(false,true,'run-1',true),undefined);
  assert.equal(mount(true,false,'run-1',true),undefined);
  const priorPress=exposure.receipt.qamCommitSerial;
  const waiting=mount(true,true,'run-1',false);assert.equal(exposure.receipt.qamPanelState,'committed');
  assert.equal(exposure.receipt.qamCommitAfter(priorPress),'committed');
  assert.equal(exposure.receipt.qamCommitAfter(exposure.receipt.qamCommitSerial),'unobserved');
  const oldReady=mount(true,true,'run-2',true);assert.equal(exposure.receipt.qamPanelState,'committed');
  const ready=mount(true,true,'run-1',true);assert.equal(exposure.receipt.qamPanelState,'native-ready-commit');
  assert.equal(exposure.receipt.qamCommitAfter(priorPress),'unobserved','ambiguous surface');
  ready();assert.equal(exposure.receipt.qamPanelState,'committed','Removing one popup cannot erase another commit');
  const detachedNode={isConnected:true};
  const detachedCleanup=mount(true,true,'run-1',true,detachedNode);
  assert.equal(exposure.receipt.qamPanelState,'native-ready-commit');
  detachedNode.isConnected=false;
  assert.equal(exposure.receipt.qamPanelState,'committed','A detached ready panel cannot mask a connected waiting panel');
  waiting();oldReady();assert.equal(exposure.receipt.qamPanelState,'unobserved');
  assert.equal(committedQamPanels.size,1,'The detached panel has not run layout cleanup yet');
  detachedCleanup();assert.equal(committedQamPanels.size,0);
  const state=f.client.snapshot(),panelRun=f.bootstrap.runId;
  assert.equal(state.snapshot?.revision,3);
  const acceptedReady=vm.runInNewContext(panelReady.initializer.getText(tree),{state,snapshot:state.snapshot,panelRun});
  assert.equal(acceptedReady,true);
  assert.equal(exposure.receipt.qamPanelState,'unobserved','A verified business reply cannot stand in for a panel commit');
  const committed=mount(true,true,panelRun,acceptedReady);
  assert.equal(exposure.receipt.qamPanelState,'native-ready-commit');
  committed();
  assert.equal(exposure.receipt.qamPanelState,'unobserved','Unmount retires the commit without losing current client proof');
  assert.equal(exposure.receipt.connectionVerified,true);
  const clientDeclaration=declarations.find(n=>n.name.getText(tree)==='client'),options=clientDeclaration.initializer.arguments[0];
  const completion=options.properties.find(n=>n.name?.getText(tree)==='connectionCheckCompleted');assert(completion,'Actual plugin constructor wires the existing result event');
  const delivered=[],eventWindow={__YMCC_DECKY_FRONTEND__:exposure.receipt,dispatchEvent:e=>{delivered.push(e.type);}};
  const eventScope={window:eventWindow,frontendReceipt:exposure.receipt,dismounted:false,Event:class{constructor(type){this.type=type;}}};
  const completed=vm.runInNewContext('('+completion.initializer.getText(tree)+')',eventScope);
  const qamDeclaration=declarations.find(n=>n.name.getText(tree)==='qamConnectionListener');
  let observedOpens=0;
  const qam=vm.runInNewContext(ts.transpile('('+qamDeclaration.initializer.getText(tree)+')',{target:ts.ScriptTarget.ES2020}),{...eventScope,placement:{opened(){observedOpens++;}},client:{checkConnectionOnOpen:async()=>{completed();return true;}}});
  qam();for(let n=0;n<20;n++)await Promise.resolve();assert.deepEqual(delivered,['ymcc-decky-connection-result'],'One actual QAM completion emits one existing result event');
  assert.equal(observedOpens,1,'The existing opening signal arms one panel check');
  qam({ymccMainMenu:false});assert.equal(observedOpens,1,'Overlay probes cannot arm main panel checks');
  assert.equal(delivered.length,2,'Overlay keeps the regular transport check');
  f.client.setPassiveDemand('connection',true);f.client.setVisible(false);
  assert.equal(f.client.connectionVerified('run-1'),true,'Hiding a healthy sidebar does not discard same-transport native proof');
  f.client.setVisible(true);
  socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(4),ready:false,provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(f.client.connectionVerified('run-1'),true,'Business not ready does not sever a confirmed native connection');
  assert.equal(f.client.snapshot().snapshot.ready,false,'Business controls remain unavailable until their own native ready receipt');
  socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(5),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(f.client.connectionVerified('run-1'),true,'Same-run native readiness resumes without another open/probe');
  socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(6),ready:false,provenance:{kind:'ymcc-native',pid:123}}});
  const sent=structuredClone(socket.sent),timers=f.timers.size;let clones=0;const snapshot=f.client.snapshot.bind(f.client);f.client.snapshot=()=>{clones++;return snapshot();};
  for(let i=0;i<1000;i++){assert.equal(f.client.connectionDiagnostic('run-1'),'connected');assert.equal(exposure.receipt.connectionState,'connected');assert.equal(exposure.receipt.connectionVerified,true);}
  assert.equal(clones,0);assert.deepEqual(socket.sent,sent);assert.equal(f.timers.size,timers);f.client.snapshot=snapshot;
  f.client.setPassiveDemand('connection',true);f.client.setVisible(false);
  const hiddenStart=socket.sent.length;
  const hiddenProof=f.client.checkConnectionOnOpen(),hiddenNonce=f.client.probe.id;
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId:hiddenNonce,snapshot:{...f.snapshot(7),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(await hiddenProof,true);
  assert.deepEqual(socket.sent.slice(hiddenStart).map(p=>[p.requestSource,p.subscribe]),[['connection-probe',undefined],['demand-stop',false]]);
  assert.equal(exposure.receipt.connectionVerified,true);
  assert.equal(f.client.snapshot().snapshot,null,'The hidden opening lease does not retain business data');
  assert.equal(exposure.receipt.qamPanelState,'unobserved');
  socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(8),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(f.client.snapshot().snapshot,null,'A late hidden push cannot restore panel data');
  const reopened={},beforeVisible=socket.sent.length;
  f.client.setVisible(true,reopened);
  assert.deepEqual(socket.sent.slice(beforeVisible).map(p=>[p.requestSource,p.subscribe]),[['demand-start',undefined]]);
  assert.equal(f.sockets.length,1);
  const reopenedDeadline=f.client.snapshotDeadline;
  assert(reopenedDeadline,'Reopening arms a fresh snapshot deadline');
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId:hiddenNonce,snapshot:{...f.snapshot(8),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(f.client.snapshot().snapshot,null,'A retired probe reply cannot populate a reopened panel');
  assert.equal(f.client.snapshotDeadline,reopenedDeadline,'A retired probe reply cannot settle the fresh read');
  socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(9),provenance:{kind:'ymcc-native',pid:123}}});
  const reopenedState=f.client.snapshot();assert.equal(reopenedState.snapshot?.revision,9);
  assert.equal(f.client.snapshotDeadline,null,'The fresh snapshot settles its own deadline');
  const reopenedReady=vm.runInNewContext(panelReady.initializer.getText(tree),{state:reopenedState,snapshot:reopenedState.snapshot,panelRun});
  assert.equal(exposure.receipt.qamPanelState,'unobserved');
  const reopenedCommit=mount(true,true,panelRun,reopenedReady);
  assert.equal(exposure.receipt.qamPanelState,'native-ready-commit');
  reopenedCommit();f.client.setVisible(false,reopened);
  assert(socket.sent.slice(hiddenStart).every(p=>p.command==='snapshot'),'No setting writes on hidden probe or panel reopening');
  const check=f.client.checkConnectionOnOpen(),timer=f.client.probe.timer,deadline=f.timers.get(timer);assert(deadline);f.timers.delete(timer);deadline.action();await check;
  assert.equal(f.client.connectionDiagnostic('run-1'),'opening-reply-missing');
  const beforeReceiptReads=socket.sent.length;
  const outgoingPanel=mount(true,true,panelRun,reopenedReady);
  assert.equal(exposure.receipt.qamPanelState,'committed','A retired snapshot cannot prove a new layout commit');
  // Read before the old React layout cleanup or any client change notification.
  f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,runId:'run-2'};
  assert.equal(committedQamPanels.size,1);
  assert.equal(exposure.receipt.qamPanelState,'unobserved','A new binding cannot inherit the old layout commit');
  const successorPanel=mount(true,true,'run-2',false);
  assert.equal(exposure.receipt.qamPanelState,'committed','The new layout can commit without claiming native readiness');
  outgoingPanel();assert.equal(exposure.receipt.qamPanelState,'committed','Old layout cleanup cannot erase the successor');
  f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.nativeWindow.__YMCC_DECKY_MIRROR__,revoked:true};
  assert.equal(committedQamPanels.size,1);
  assert.equal(exposure.receipt.qamPanelState,'unobserved','Revoking the current run masks its layout before cleanup');
  successorPanel();assert.equal(committedQamPanels.size,0);
  assert.equal(socket.sent.length,beforeReceiptReads,'Layout receipt reads do not send requests');
  f.client.dispose();assert.equal(f.client.connectionDiagnostic('run-1'),'disposed');assert.equal(f.timers.size,0);
  exposure.retire();assert.equal(exposure.receipt.connectionState,'module-dismounted');assert.equal(exposure.receipt.connectionReady,false);
 }finally{f.client.dispose();}
 const lifetime=fixture();let passiveNotices=0;lifetime.client.deps.connectionCheckCompleted=()=>{passiveNotices++;};try{
  const s=lifetime.connect();s.readyState=1;lifetime.client.setPassiveDemand('connection',true);
  s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...lifetime.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(lifetime.client.connectionVerified('run-1'),true,'Current authenticated native push proves usable controls without an extra read');
  assert.equal(passiveNotices,1,'The first hidden/ordinary native reply updates the existing mode observer');
  s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...lifetime.snapshot(3),ready:false,provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(lifetime.client.connectionVerified('run-1'),true);assert.equal(lifetime.client.snapshot().snapshot.ready,false);assert.equal(passiveNotices,1);
  s.close();assert.equal(lifetime.client.connectionVerified('run-1'),false,'A socket close revokes the old native proof');
  lifetime.fireDelay(250);const next=lifetime.sockets.at(-1);next.readyState=1;next.emit('open');
  assert.equal(lifetime.client.connectionVerified('run-1'),false,'A new TCP socket cannot inherit old usable-sidebar proof');
  next.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...lifetime.snapshot(3),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(lifetime.client.connectionVerified('run-1'),true,'Fresh same-run native state restores only the new transport');
  assert.equal(passiveNotices,2);lifetime.client.deps.connectionCheckCompleted=()=>{throw Error('display observer');};
 }finally{lifetime.client.dispose();assert.equal(lifetime.timers.size,0);}
 const waiting=fixture();try{waiting.client.setVisible(true);const s=waiting.sockets.at(-1);s.readyState=1;s.emit('open');assert.equal(waiting.client.connectionDiagnostic('run-1'),'transport-unconfirmed');waiting.client.setVisible(false);assert.equal(waiting.client.connectionDiagnostic('run-1'),'socket-missing');}finally{waiting.client.dispose();}
 const receipts=[];let now=100;
 const observed=fixture({now:()=>now});
 observed.client.deps.nativeSnapshotObserved=facts=>{receipts.push(structuredClone(facts));if(facts.ready)throw Error('diagnostic sink failure');};
 try{
  const s=observed.connect();s.readyState=1;
  observed.client.setPassiveDemand('connection',true);
  const opening=observed.client.checkConnectionOnOpen(),nonce=observed.client.probe.id;
  const send=(socket,revision,ready,probeId)=>socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:{...observed.snapshot(revision),ready,provenance:{kind:'ymcc-native',pid:123}}});
  now=150;send(s,2,true,'wrong-probe');
  assert.deepEqual(receipts,[],'unrelated receipt while checking cannot certify the first native snapshot');
  now=200;send(s,3,false,nonce);await opening;
  assert.equal(observed.client.connectionVerified('run-1'),true);
  assert.deepEqual(receipts,[{generation:1,ready:false,connectedAgeMs:100}],'log current verified native receipt even before controls are ready');
  const sentBefore=s.sent.length,timersBefore=observed.timers.size;
  now=320;send(s,4,true);
  for(let n=5;n<=68;n++)send(s,n,n%2===0);
  assert.deepEqual(receipts,[{generation:1,ready:false,connectedAgeMs:100},{generation:1,ready:true,connectedAgeMs:220}],'at most one log per level on a live transport');
  assert.equal(s.sent.length,sentBefore,'diagnostics send no requests');assert.equal(observed.timers.size,timersBefore,'diagnostics arm no timer');
  s.close();observed.fireDelay(250);const next=observed.sockets.at(-1);next.readyState=1;next.emit('open');
  send(s,69,true);assert.equal(receipts.length,2,'old socket cannot write a receipt');
  now=420;send(next,2,true);
  assert.equal(receipts.length,3,'first ready proof on the replacement socket logs once');
  assert.deepEqual(receipts.at(-1),{generation:1,ready:true,connectedAgeMs:100});
  assert.equal(observed.client.connectionVerified('run-1'),true,'a broken diagnostic sink cannot change verification');
 }finally{observed.client.dispose();assert.equal(observed.timers.size,0);}
 const nativeReceipt=clientDeclaration.initializer.arguments[0].properties.find(node=>node.name?.getText(entryTree)==='nativeSnapshotObserved');
 assert(nativeReceipt&&ts.isPropertyAssignment(nativeReceipt),'actual plugin entry wires native receipt logging');
 const info=[];const wire=vm.runInNewContext('('+nativeReceipt.initializer.getText(entryTree)+')',{window:{console:{info:text=>info.push(text)}}});
 wire({generation:2,ready:true,connectedAgeMs:345});
 assert.deepEqual(info,['[YMCC:DeckyClient] {"schema":1,"stage":"mirror-native-snapshot","generation":2,"ready":true,"connectedAgeMs":345}']);
}

async function verifyOpeningDeadlineObservation(){
 for(const pushed of [false,true]){
 const f=fixture();let now=100;f.client.deps.now=()=>now;
 try{
  const socket=f.connect();socket.readyState=1;f.client.setPassiveDemand('connection',true);f.client.setVisible(false);
  const opening=f.client.checkConnectionOnOpen();assert(f.client.probe);const timer=f.client.probe.timer;
  const deadline=f.timers.get(timer);assert.equal(deadline.delay,15000);
  if(pushed)socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(1)});
  const sent=structuredClone(socket.sent),timers=f.timers.size;
  now=15099;assert.equal(f.client.connectionChecking('run-1'),true);assert.equal(f.client.connectionReady('run-1'),true);
  now=15100;
  const observed={elapsedMs:now-100,checking:f.client.connectionChecking('run-1'),ready:f.client.connectionReady('run-1'),diagnostic:f.client.connectionDiagnostic('run-1'),timeoutCallbackExecuted:false};openingDeadlineObservations.push(observed);
  assert.equal(observed.checking,false,'Existing 15-second opening deadline must end pending observation even when its timeout callback has not run');
  assert.equal(observed.ready,false,'Expired unacknowledged opening cannot report a healthy current browser client');
  assert.equal(observed.diagnostic,'opening-reply-missing');
  now+=1800000;
  for(let i=0;i<1000;i++){assert.equal(f.client.connectionChecking('run-1'),false);assert.equal(f.client.connectionReady('run-1'),false);assert.equal(f.client.connectionDiagnostic('run-1'),'opening-reply-missing');}
  assert.deepEqual(socket.sent,sent);assert.equal(f.timers.size,timers);assert(f.timers.has(timer));
  // A late reply to this expired request is not a fresh connection proof.
  const probeId=f.client.probe.id;const snapshot={...f.snapshot(2),provenance:{kind:'ymcc-native',pid:1234}};
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot});assert.equal(await opening,true);
  assert.equal(f.client.connectionReady('run-1'),false);assert.equal(f.client.connectionChecking('run-1'),!pushed);
  assert.equal(f.client.connectionVerified('run-1'),false);
  const freshOpening=f.client.checkConnectionOnOpen(),freshProbe=f.client.probe.id;
  assert.notEqual(freshProbe,probeId);
  assert.equal(f.sockets.length,1);assert(!socket.closed);
  assert.equal(socket.sent.filter(x=>x.probeId===freshProbe).length,1);
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId:freshProbe,snapshot});assert.equal(await freshOpening,pushed);
  assert.equal(f.client.connectionReady('run-1'),true);assert.equal(f.client.connectionChecking('run-1'),false);
  assert.equal(socket.sent.filter(x=>x.command!=='snapshot').length,0);
  f.client.setPassiveDemand('connection',false);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
 }
 const slow=fixture();let tick=100;slow.client.deps.now=()=>tick;
 try{
  const socket=slow.connect();socket.readyState=1;const setVisible=slow.client.setVisible.bind(slow.client);
  slow.client.setVisible=(value,owner)=>{setVisible(value,owner);if(value)tick+=10000;};
  const result=slow.client.checkConnectionOnOpen();const started=slow.client.probe.started,timer=slow.client.probe.timer;assert.equal(started,10100);
  tick=started+14999;assert.equal(slow.client.connectionChecking('run-1'),true);assert.equal(slow.client.connectionReady('run-1'),true);
  tick=started+15000;assert.equal(slow.client.connectionChecking('run-1'),false);assert.equal(slow.client.connectionReady('run-1'),false);
  openingDeadlineObservations.push({kind:'slow-visibility-setup',setupMs:10000,actualProbeStarted:started,fullOriginalReplyBoundMs:15000,checkingAt14999:true,checkingAt15000:false});
  const deadline=slow.timers.get(timer);slow.timers.delete(timer);deadline.action();await result;
 }finally{slow.client.dispose();}
 const ack=fixture();let time=100;ack.client.deps.now=()=>time;
 try{const socket=ack.connect();socket.readyState=1;const checking=ack.client.checkConnectionOnOpen();const probeId=ack.client.probe.id;socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:{...ack.snapshot(2),ready:false,provenance:{kind:'ymcc-native',pid:1234}}});time=20000;assert.equal(ack.client.connectionReady('run-1'),true,'An already correlated native reply retains original transport proof even before the promise finally runs');await checking;assert.equal(ack.client.connectionChecking('run-1'),false);}finally{ack.client.dispose();}
}
async function verifyCancelledProbeSetupOwnership(){
 for(const edge of ['reopen','new-probe','retained-intent','another-panel']){
  let now=0,reopened=false,newProbe;
  const f=fixture({now:()=>now}),other={};f.bootstrap.hudProtocol=1;
  const socket=f.connect();socket.readyState=1;f.client.setPassiveDemand('hud',true);
  const send=(revision,probeId)=>socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId,
   snapshot:{...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}}});
  send(2);
  if(edge==='retained-intent')f.client.setIntentPending(other,true);
  if(edge==='another-panel')f.client.setVisible(true,other);
  const previous=f.client.testConnection().catch(error=>error),oldId=f.client.probe.id;
  const deadline=f.client.snapshotDeadline,oldTimer=f.timers.get(deadline.timer);
  const off=f.client.subscribe(state=>{
   if(reopened||state.connectionTest?.pending!==false||edge==='another-panel')return;
   reopened=true;f.client.setVisible(true);
   if(edge==='new-probe')newProbe=f.client.testConnection().catch(error=>error);
  });
  try{
   now=14999;f.client.setVisible(false);
   const next=f.client.snapshotDeadline;
   const row={edge,reopened,remaining:next?.expiresAt-now,view:f.client.snapshot().snapshot?.revision??null};
   console.log(JSON.stringify({probeCloseReopen:row}));
   if(edge==='another-panel'||edge==='retained-intent'){
    assert.equal(next,deadline,'continuous demand cannot renew an outstanding read');
    assert.equal(row.view,2);send(3,edge==='another-panel'?oldId:undefined);
    await previous;assert.equal(f.timers.size,0);continue;
   }
   assert.match((await previous).message,/隐藏/);
   assert.equal(row.remaining,15000,'reentered demand cannot inherit the retired probe deadline');
   assert.equal(row.view,null,'reopened panel cannot reuse retired control data');
   assert.equal(f.timers.has(deadline.timer),false);
   now=15000;oldTimer.action();send(3,oldId);
   assert.equal(socket.closed,false);assert.equal(f.client.snapshotDeadline,next);
   assert.equal(f.client.snapshot().snapshot,null);
   send(4,f.client.probe?.id);
   if(newProbe)assert.equal((await newProbe).revision,4);
   assert.equal(f.client.snapshot().snapshot.revision,4);
   assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);
   assert(socket.sent.every(packet=>packet.command==='snapshot'));
  }finally{off();f.client.dispose();await previous;await newProbe;assert.equal(f.timers.size,0);}
 }
 {
  const f=fixture(),socket=f.connect();socket.readyState=1;f.client.setPassiveDemand('connection',true);
  const send=socket.send.bind(socket);
  socket.send=raw=>{
   send(raw);
   if(JSON.parse(raw).subscribe===false){
    f.client.setVisible(true);
    socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(3)});
   }
  };
  try{
   f.client.setVisible(false);
   assert.equal(f.client.snapshot().snapshot?.revision,3,'old pause cannot erase the synchronous successor reply');
   assert.equal(f.timers.size,0);assert.equal(f.sockets.length,1);
  }finally{f.client.dispose();}
 }
 for(const replacement of ['same-run','new-run']){
  const f=fixture();let once=false,current=null,currentOpening=null,currentRequest=null,active=false;
  try{
   const old=f.connect();old.readyState=1;f.client.setPassiveDemand('connection',true);
   f.client.setVisible(false);const before=old.sent.length;
   const off=f.client.subscribe(state=>{
    if(!active||once||state.connectionTest?.pending!==true)return;
    once=true;
    Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12346/mirror',token:'PROBE-OWNER-REENTRY-TEST',...(replacement==='new-run'?{runId:'run-after-probe-start'}:{})});
    f.client.bootstrapChanged();current=f.sockets.at(-1);current.readyState=1;current.emit('open');
    currentOpening=f.client.checkConnectionOnOpen();
    currentRequest=current.sent.filter(packet=>typeof packet.probeId==='string').at(-1);assert(currentRequest);
   });
   active=true;const retiredOpening=f.client.checkConnectionOnOpen();
   await retiredOpening;
   assert.equal(once,true);assert(current);assert.notEqual(current,old);
   const probeRequests=current.sent.filter(packet=>typeof packet.probeId==='string');
   assert.equal(probeRequests.length,1,'cancelled probe setup must not issue a replacement read');
   assert.equal(f.client.probe.id,currentRequest.probeId);assert.equal(f.client.connectionChecking(f.bootstrap.runId),true);
   assert.equal(old.sent.length,before,'Retired opening never submits a probe on its old socket');
   current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId:currentRequest.probeId,snapshot:{...f.snapshot(3),runId:f.bootstrap.runId,provenance:{kind:'ymcc-native',pid:222}}});
   await currentOpening;
   assert.equal(f.client.connectionChecking(f.bootstrap.runId),false);assert.equal(f.client.connectionVerified(f.bootstrap.runId),true);
   assert.equal(f.timers.size,0);assert.equal(current.closed,false);
   assert(f.sockets.flatMap(socket=>socket.sent).every(packet=>packet.command==='snapshot'));
   startupDeadlineRows.push({mode:'cancelled-probe-setup',replacement,currentProbeRequests:probeRequests.length,oldProbeRequests:0,currentVerified:true,timers:f.timers.size});off();
  }finally{f.client.dispose();if(currentOpening)await currentOpening;assert.equal(f.timers.size,0);assert(f.sockets.every(socket=>socket.closed));}
 }
 {
  const f=fixture();let active=false,once=false;
  try{
   f.bootstrap.hudProtocol=1;f.client.setPassiveVisible(true);const socket=f.connect();socket.readyState=1;const before=socket.sent.length;
   const off=f.client.subscribe(state=>{if(active&&!once&&state.connectionTest?.pending){once=true;f.client.setVisible(false);}});
   active=true;const cancelled=f.client.testConnection().then(value=>value,error=>error);
   assert.equal(typeof (await cancelled).message,'string');
   const messages=socket.sent.slice(before);assert.equal(messages.filter(packet=>packet.command==='snapshot'&&packet.subscribe!==false).length,0,'Hidden cancelled probe cannot resume the business snapshot stream');
   assert.equal(messages.filter(packet=>packet.subscribe===false).length,1);assert.equal(socket.closed,false);assert.equal(f.timers.size,0);
   startupDeadlineRows.push({mode:'cancelled-probe-setup',replacement:'hidden-passive',currentProbeRequests:0,oldProbeRequests:0,passiveConnected:true,timers:f.timers.size});off();
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
}

async function verifySnapshotSendFailureReentry(){
 for(const replacement of ['same-run','new-run']){
  const f=fixture();let active=false,once=false,current=null,newIntent=null,secondWrite=null,oldProbe=null;
  try{
   const old=f.connect();old.readyState=1;
   const late=[...f.timers.values()].map(timer=>timer.action);
   const off=f.client.subscribe(state=>{
    if(!active||once||state.connectionTest?.pending!==false)return;
    once=true;
    Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12346/mirror',token:'SNAPSHOT-SEND-REENTRY-TEST',...(replacement==='new-run'?{runId:'run-after-send-failure'}:{})});
    f.client.bootstrapChanged();current=f.sockets.at(-1);current.readyState=1;current.emit('open');
    current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:{...f.snapshot(3),runId:f.bootstrap.runId,provenance:{kind:'ymcc-native',pid:222}}});
    newIntent=f.client.mutate('fan.setEnabled',{enabled:true}).then(value=>value,error=>error);
    secondWrite=current.sent.findLast(packet=>packet.command==='fan.setEnabled');assert(secondWrite);
   });
   old.send=()=>{throw Error('Inert failed snapshot send');};active=true;
   oldProbe=f.client.testConnection().then(value=>value,error=>error);
   for(let n=0;n<40;n++)await Promise.resolve();
   assert.equal(once,true);assert(current);assert.notEqual(current,old);
   assert.equal(current.closed,false,'failed snapshot send must not close observer replacement');
   assert.equal(f.client.snapshot().connected,true);assert.equal(f.client.snapshot().busy,true);
   assert.equal(f.client.pending.id,secondWrite.id);assert.equal(old.closed,true);
   assert.equal(typeof (await oldProbe).message,'string');
   for(const callback of late)callback();
   old.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(99999)});
   assert.equal(f.client.pending.id,secondWrite.id);assert.equal(current.closed,false);
   current.emit('message',{type:'reply',runId:f.bootstrap.runId,id:secondWrite.id,ok:true,result:{applied:true}});
   assert.equal((await newIntent).applied,true);assert.equal(f.timers.size,0);
   assert.equal(f.sockets.flatMap(socket=>socket.sent).filter(packet=>packet.command==='fan.setEnabled').length,1,'only the new explicit intent is sent');
   startupDeadlineRows.push({mode:'snapshot-send-observer-reentry',replacement,newExplicitIntentApplied:true,oldIntentReplayed:false,timers:f.timers.size});off();
  }finally{f.client.dispose();if(oldProbe)await oldProbe;if(newIntent)await newIntent;assert.equal(f.timers.size,0);assert(f.sockets.every(socket=>socket.closed));}
 }
}

async function verifyDisconnectDiagnostics(){
 const plain=value=>JSON.parse(JSON.stringify(value));
 const make=()=>{const f=fixture(),facts=[];f.client.deps.transportDisconnected=row=>facts.push(plain(row));return {f,facts};};
 const row=(name,value)=>disconnectObservations.push({name,...plain(value)});
 const source=(facts,wanted,bootstrapChange)=>{assert.equal(facts.length,1,'local disconnect cause missing or duplicated');assert.equal(facts[0].source,wanted);
  assert.equal(facts[0].bootstrapChange,bootstrapChange,'bootstrap teardown must distinguish the changed field without logging its value');
  if(wanted==='wallpaper-deadline')assert.deepEqual(facts[0].wallpaperDeadline,{firstContextSeq:1,contextSeq:1});
  assert.deepEqual(Object.keys(facts[0]).sort(),['connected','operationPending','probePending','readyState','readyStateKnown','snapshotPending','source',
    ...(bootstrapChange?['bootstrapChange']:[]),...(wanted==='wallpaper-deadline'?['wallpaperDeadline']:[])].sort());};
 {
  const {f,facts}=make();try{const socket=f.connect();socket.readyState=1;const sent=plain(socket.sent),timers=f.timers.size;
   for(let n=0;n<1000;n++){assert.equal(f.client.connectionDiagnostic('run-1'),'connected');f.client.bootstrapChanged();}
   assert.equal(facts.length,0,'healthy reads cannot log or acquire demand');assert.deepEqual(socket.sent,sent);assert.equal(f.timers.size,timers);
   f.client.setVisible(false);source(facts,'demand-ended');assert.equal(socket.closed,true);assert.equal(f.timers.size,0);row('healthy-quiet-and-hide',{facts,healthyReads:1000});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 for(const kind of ['bootstrap-revoked','bootstrap-changed','plugin-disposed','socket-closed','socket-error','run-changed']){
  const {f,facts}=make();try{const socket=f.connect();socket.readyState=kind==='socket-closed'?3:1;
   if(kind==='bootstrap-revoked'){f.nativeWindow.__YMCC_DECKY_MIRROR__={revoked:true};f.client.bootstrapChanged();}
   if(kind==='bootstrap-changed'){f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,runId:'run-2',token:'new-test-token'};f.client.bootstrapChanged();}
   if(kind==='plugin-disposed')f.client.dispose();
   if(kind==='socket-closed')socket.emit('close');
   if(kind==='socket-error')socket.emit('error');
   if(kind==='run-changed')socket.emit('message',{type:'snapshot',runId:'other-native',snapshot:f.snapshot()});
   source(facts,kind,kind==='bootstrap-changed'?'run-id-changed':undefined);assert.equal(facts[0].connected,true);assert.equal(facts[0].readyStateKnown,true);
   const before=facts.length,timers=f.timers.size,peers=f.sockets.length;for(let n=0;n<1000;n++){socket.emit('close');socket.emit('error');}
   assert.equal(facts.length,before,'late old socket events cannot log into replacement');assert.equal(f.timers.size,timers);assert.equal(f.sockets.length,peers);
   row(kind,{facts,timersAfterOriginalAction:timers,lateEdges:2000});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 for(const [kind,change] of [
  ['binding-unavailable',()=>undefined],
  ['binding-invalid',value=>({...value,endpoint:'invalid-endpoint'})],
  ['endpoint-changed',value=>({...value,endpoint:'ws://127.0.0.1:12346/mirror'})],
  ['credential-changed',value=>({...value,token:'never-log-this-token'})],
  ['protocol-changed',value=>({...value,wallpaperProtocol:1})],
 ]){
  const {f,facts}=make();try{const socket=f.connect();socket.readyState=1;
   f.nativeWindow.__YMCC_DECKY_MIRROR__=change(f.bootstrap);f.client.bootstrapChanged();
   source(facts,'bootstrap-changed',kind);assert.equal(socket.closed,true);assert.equal(f.timers.size,1);
   assert.equal(f.sockets.length,kind==='binding-unavailable'||kind==='binding-invalid'?1:2);
   row('bootstrap-'+kind,{facts,peers:f.sockets.length,timers:f.timers.size});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();try{
   let socket=f.connect();
   for(const change of [{token:'never-log-a'},{token:'never-log-b'},{endpoint:'ws://127.0.0.1:12346/mirror'}]){
    socket.readyState=1;
    f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.nativeWindow.__YMCC_DECKY_MIRROR__,...change};f.client.bootstrapChanged();
    socket=f.sockets.at(-1);socket.readyState=1;socket.emit('open');socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot()});
   }
   assert.deepEqual(facts.map(value=>value.bootstrapChange),['credential-changed','endpoint-changed'],'same cause deduplicates, different causes retain separate bounded evidence');
   row('bootstrap-change-cause-dedup',{facts,teardowns:3});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();try{f.client.setVisible(true);const socket=f.sockets.at(-1);socket.readyState=0;f.fireDelay(10000);
   source(facts,'connect-deadline');assert.equal(facts[0].connected,false);assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,250);row('connect-deadline',{facts});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();
  try{
   Object.assign(f.bootstrap,{hudProtocol:0,wallpaperProtocol:2,updaterProtocol:2});
   f.client.setVisible(true);
   const old=f.sockets[0];old.readyState=1;old.emit('open');
   assert.equal(f.sockets.length,1,'Unsupported optional versions must not invalidate their own connection');
   old.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
   assert.equal(f.client.snapshot().snapshot?.revision,2);
   f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,wallpaperProtocol:3};
   f.client.bootstrapChanged();assert.equal(f.sockets.length,1);assert.equal(facts.length,0);
   f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,wallpaperProtocol:1};
   f.client.bootstrapChanged();source(facts,'bootstrap-changed','protocol-changed');
   const next=f.sockets[1];next.readyState=1;next.emit('open');
   next.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(3)});
   f.client.setPassiveDemand('wallpaper',true);
   assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:1,appId:'480',visible:true}),true);
   f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,wallpaperProtocol:2};
   assert.equal(f.client.connectionReady(f.bootstrap.runId),false,'Removing supported capability must retire current proof');
   f.client.bootstrapChanged();assert.equal(f.sockets.length,3);assert.equal(next.closed,true);
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 for(const event of ['deadline','open','close','error'])for(const revoked of [false,true]){
  const {f,facts}=make();
  try{
   f.client.setPassiveVisible(true);const old=f.sockets[0];old.readyState=0;
   f.nativeWindow.__YMCC_DECKY_MIRROR__=revoked?{...f.bootstrap,revoked:true}:{...f.bootstrap,token:'TEST-NEXT'};
   if(event==='deadline')f.fireDelay(10000);
   else if(event==='close')old.close();
   else{old.readyState=1;old.emit(event);}
   source(facts,revoked?'bootstrap-revoked':'bootstrap-changed',revoked?undefined:'credential-changed');
   assert.equal(facts[0].connected,false);assert.equal(f.client.snapshot().connected,false);
   assert.equal(old.closed,true);assert.equal(old.sent.length,0);
   assert.equal(f.sockets.length,revoked?1:2);assert.equal(f.timers.size,revoked?0:1);
   old.emit('error');old.emit('close');
   assert.equal(facts.length,1,'Late callbacks on the retired socket must be inert');
   f.client.bootstrapChanged();assert.equal(f.sockets.length,revoked?1:2);
   if(!revoked){const next=f.sockets[1];next.readyState=1;next.emit('open');assert.equal(f.client.snapshot().connected,true);}
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();try{const socket=f.connect();socket.readyState=1;const checking=f.client.checkConnectionOnOpen();
   const timer=f.client.snapshotDeadline?.timer,pending=f.timers.get(timer);assert(pending);f.timers.delete(timer);pending.action();await checking;
   source(facts,'snapshot-deadline');assert.equal(socket.closeCode,4001,'only snapshot deadline keeps original close4001');assert.equal(facts[0].probePending,true);assert.equal(facts[0].snapshotPending,false,'original deadline already consumed before teardown');
   assert.equal(f.timers.size,1);row('snapshot-deadline',{facts,closeCode:socket.closeCode});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 for(const kind of ['wallpaper-deadline','passive-send-failed','operation-send-failed','snapshot-send-failed']){
  const {f,facts}=make();try{f.bootstrap.wallpaperProtocol=1;const socket=f.connect();socket.readyState=1;f.client.setPassiveDemand('wallpaper',true);
   if(kind==='wallpaper-deadline'){assert.equal(f.client.sendWallpaper('wallpaper.context',{visible:true,contextSeq:1,appId:'480'}),true);f.fireDelay(10000);}
   else{
    socket.send=()=>{throw Error('credential-sentinel-must-never-be-logged');};
    if(kind==='passive-send-failed')assert.equal(f.client.sendWallpaper('wallpaper.status',{}),false);
    if(kind==='operation-send-failed')await assert.rejects(f.client.mutate('fan.setPreset',{preset:'soft'}),/连接已结束，操作结果需重新确认/);
    if(kind==='snapshot-send-failed')await f.client.checkConnectionOnOpen();
   }
   source(facts,kind==='wallpaper-deadline'?kind:'send-failed');assert.equal(socket.closeCode,kind==='wallpaper-deadline'?4002:undefined);row(kind,{facts,closeCode:socket.closeCode});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
  // WebSocket send() can discard data once closing begins, before close delivery.
 // Record every entry point on the same baseline instead of stopping at the first drop.
 const closedSendRows=[];
  for(const readyState of [3,2])for(const mode of ['snapshot','snapshot-during-observation','wallpaper','pause','mutation','mutation-during-busy']){
  const {f,facts}=make();let stop,write,writeSettled;
  try{
   f.bootstrap.wallpaperProtocol=1;
   const socket=f.connect();socket.readyState=1;f.client.setPassiveDemand('wallpaper',true);
   if(mode.startsWith('snapshot'))f.client.setVisible(false);
   let closedSendCalls=0,delayedCloseCalls=0;
   const send=socket.send.bind(socket);
    socket.send=value=>{if(socket.readyState===readyState){closedSendCalls++;return;}send(value);};
   socket.close=()=>{delayedCloseCalls++;};
    if(mode==='mutation-during-busy')stop=f.client.subscribe(state=>{if(state.busy)socket.readyState=readyState;});
    else if(mode==='snapshot-during-observation')f.client.deps.steam=()=>{socket.readyState=readyState;return {availability:'unavailable'};};
    else socket.readyState=readyState;
   let passiveAccepted;
   if(mode.startsWith('snapshot'))f.client.setVisible(true);
   else if(mode==='wallpaper')passiveAccepted=f.client.sendWallpaper('wallpaper.context',{visible:true,contextSeq:1,appId:'480'});
   else if(mode==='pause')f.client.setVisible(false);
   else write=f.client.mutate('fan.setPreset',{preset:'soft'}).then(()=>{writeSettled='resolved';},error=>{writeSettled=error.message;});
   await Promise.resolve();
   const timers=[...f.timers.values()].map(t=>t.delay),connected=f.client.snapshot().connected,busy=f.client.snapshot().busy;
   const retry=timers.length===1&&timers[0]===250;
    const observation={mode,readyState,closedSendCalls,delayedCloseCalls,timers,connected,busy,passiveAccepted,writeSettled,facts:plain(facts)};
    const label=readyState===2?'closing':'closed';
    closedSendRows.push(observation);row(label+'-send-'+mode,observation);
   if(!retry)continue;
    source(facts,'socket-'+label);assert.equal(facts[0].readyState,readyState);
   for(let n=0;n<24;n++)assert.equal(f.client.sendWallpaper('wallpaper.context',{visible:true,contextSeq:n+2,appId:'480'}),false);
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
   f.fireDelay(250);const next=f.sockets.at(-1);assert.equal(f.sockets.length,2);
   next.readyState=1;next.emit('open');
   socket.emit('close');socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(99)});
   assert.equal(f.client.snapshot().snapshot,null);
   next.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(2)});
   assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
   assert(next.sent.every(value=>value.command==='snapshot'),'neither wallpaper messages nor settings are replayed');
   if(mode.startsWith('mutation')){
    const explicit=f.client.mutate('fan.setPreset',{preset:'soft'}),request=next.sent.at(-1);
    assert.equal(request.command,'fan.setPreset');next.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true});await explicit;
   }
    row(label+'-send-recovered-'+mode,{newSocketReads:next.sent.filter(value=>value.command==='snapshot').length,newExplicitWrites:next.sent.filter(value=>value.command==='fan.setPreset').length,remainingTimers:f.timers.size});
  }finally{stop?.();f.client.dispose();if(write)await write;assert.equal(f.timers.size,0);}
 }
 for(const result of closedSendRows){
   assert.equal(result.closedSendCalls,0,`${result.mode}: must not send to a socket with readyState=${result.readyState}`);
  assert.equal(result.delayedCloseCalls,1);assert.equal(result.connected,false);assert.equal(result.busy,false);assert.deepEqual(result.timers,[250]);
  if(result.mode==='wallpaper')assert.equal(result.passiveAccepted,false);
  if(result.mode.startsWith('mutation'))assert.match(result.writeSettled??'',/本次操作未发送/);
 }
 for(const invalid of ['{','[]','x'.repeat(65537),{type:'snapshot',runId:'run-1',snapshot:{}}]){
  const {f,facts}=make();try{const socket=f.connect();socket.readyState=1;socket.emit('message',invalid);source(facts,'message-invalid');row('message-invalid-'+disconnectObservations.length,{facts});}
  finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();try{const socket=f.connect();socket.readyState=1;const pending=f.client.mutate('fan.setPreset',{preset:'soft'});const rejected=assert.rejects(pending,/连接中断/);
   socket.emit('close');await rejected;source(facts,'socket-closed');assert.equal(facts[0].operationPending,true);
   const commands=socket.sent.filter(value=>value.command==='fan.setPreset');assert.equal(commands.length,1);f.fireDelay(250);const next=f.sockets.at(-1);next.readyState=1;next.emit('open');next.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(2)});
   assert.equal(next.sent.filter(value=>value.command==='fan.setPreset').length,0,'diagnostics cannot replay uncertain business');
   const explicit=f.client.mutate('fan.setPreset',{preset:'soft'}),request=next.sent.at(-1);next.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true});await explicit;
   row('uncertain-operation-and-explicit-next-intent',{facts:plain(facts),oldCommands:commands.length,newExplicitCommands:1});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 for(const mode of ['missing','throwing','working']){
  const f=fixture(),facts=[];if(mode!=='missing')f.client.deps.transportDisconnected=value=>{facts.push(plain(value));if(mode==='throwing')throw Error('diagnostic-only');};
  try{const socket=f.connect();socket.readyState=1;socket.emit('error');assert.equal(socket.closed,true);assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,250);
   row('optional-sink-'+mode,{facts,originalRetryMs:250});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();let secretReads=0;try{const socket=f.connect();
   Object.defineProperty(socket,'url',{get(){secretReads++;throw Error('secret URL');}});Object.defineProperty(socket,'readyState',{get(){throw Error('broken optional read');}});
   socket.emit('close');source(facts,'socket-closed');assert.equal(facts[0].readyStateKnown,false);assert.equal(secretReads,0);assert.equal(JSON.stringify(facts).includes('secret'),false);row('broken-scalar-and-private-url',{facts,secretReads});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();try{
   for(let n=0;n<128;n++){
    if(n===0)f.connect();else{f.client.bootstrapChanged();const socket=f.sockets.at(-1);socket.emit('open');socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(n+1)});}
    const socket=f.sockets.at(-1);socket.readyState=1;f.client.disconnect('fixture-private-text',undefined,undefined,'socket-closed');
   }
   assert.equal(facts.length,1,'same fixed signature cannot spam log after reconnect');row('repeated-disconnect-dedup',{records:facts.length,disconnects:128});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const {f,facts}=make();try{
   const sources=['socket-closed','socket-error','connect-deadline','snapshot-deadline','wallpaper-deadline','bootstrap-revoked','bootstrap-changed','demand-ended','plugin-disposed','send-failed','run-changed','message-invalid'];
   for(let n=0;n<48;n++){
    if(n===0)f.connect();else{f.client.bootstrapChanged();const socket=f.sockets.at(-1);socket.emit('open');socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(n+1)});}
    f.sockets.at(-1).readyState=Math.floor(n/sources.length);f.client.disconnect('fixture-private-text',undefined,undefined,sources[n%sources.length]);
   }
   assert.equal(facts.length,16,'one client owns at most16 distinct scalar signatures');assert.equal(f.client.disconnectFacts.size,16);row('client-signature-cap',{records:facts.length,attempts:48});
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 {
  const options=clientDeclaration.initializer.arguments[0],callback=options.properties.find(node=>node.name?.getText(entryTree)==='transportDisconnected');assert(callback,'Actual plugin entry must wire bounded disconnect facts');
  const delivered=[],scope={window:{console:{info:value=>delivered.push(value)}}};const log=vm.runInNewContext('('+callback.initializer.getText(entryTree)+')',scope);
  const facts={source:'bootstrap-changed',readyStateKnown:true,readyState:1,connected:true,operationPending:false,probePending:false,snapshotPending:false,bootstrapChange:'credential-changed'};log(facts);
  assert.deepEqual(delivered,['[YMCC:DeckyClient] '+JSON.stringify({schema:1,stage:'mirror-disconnect',...facts})]);scope.window.console.info=()=>{throw Error('console unavailable');};assert.doesNotThrow(()=>log(facts));row('actual-entry-console',{records:1,consoleThrowIsolated:true});
 }
}


// Original restart-case variant: the opening can land between socket OPEN and
// its first ordinary snapshot. Correlation, readiness and ownership stay real.

// Opt-in parameter of the original restart case. Real entry and MirrorClient;
// browser sockets, feature installers, React and host events are memory ports.
// Extra parameter of the existing restart consumer. Whole official class is
// evaluated unchanged; browser import/OS endpoints are explicit VM ports.
async function verifyOfficialImportLifetime(noReplay=false){
 const plain=value=>JSON.parse(JSON.stringify(value));
 const flush=async()=>{for(let n=0;n<120;n++)await Promise.resolve();await new Promise(r=>setImmediate(r));for(let n=0;n<30;n++)await Promise.resolve();};
 const officialFile=process.env.YMCC_DECKY_OFFICIAL_LOADER_SOURCE,nativeFile=process.env.YMCC_DECKY_NATIVE_UPDATE_SOURCE;
 assert(officialFile&&path.isAbsolute(officialFile)&&nativeFile&&path.isAbsolute(nativeFile),'explicit pinned official and native source required');
 const upstream=fs.readFileSync(officialFile,'utf8'),nativeSource=fs.readFileSync(nativeFile,'utf8');
 const sockets=[],timers=new Map(),events=new Map(),clients=[],features=new Set(),backendListeners=new Map(),imports=[],trace=[];let now=0,nextTimer=0,nextModule=0;
 const schedule=(fn,delay)=>{timers.set(++nextTimer,{fn,delay,due:now+delay});return nextTimer;},cancel=id=>timers.delete(id);
 const advance=async ms=>{const target=now+ms;for(;;){const item=[...timers].filter(([,t])=>t.due<=target).sort((a,b)=>a[1].due-b[1].due)[0];if(!item)break;now=item[1].due;timers.delete(item[0]);item[1].fn();await flush();}now=target;await flush();};
 class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
 class Socket{listeners=new Map();readyState=0;closed=false;sent=[];constructor(url){this.url=url;sockets.push(this);}addEventListener(k,v){const s=this.listeners.get(k)||new Set();s.add(v);this.listeners.set(k,s);}emit(k,v){for(const fn of [...(this.listeners.get(k)||[])])fn(k==='message'?{data:JSON.stringify(v)}:{});}send(v){this.sent.push(JSON.parse(v));}close(){if(this.closed)return;this.closed=true;this.readyState=3;this.emit('close');}}
 class OwnedClient extends MirrorClient{constructor(deps){super(deps);clients.push(this);}}
 const host={__YMCC_DECKY_MIRROR__:{endpoint:'ws://127.0.0.1:12345/mirror',token:'TEST-OFFICIAL-IMPORT',runId:'run-1'},console:{info(){},warn(){}},setTimeout:schedule,clearTimeout:cancel,
  addEventListener(k,v){const s=events.get(k)||new Set();s.add(v);events.set(k,s);},removeEventListener(k,v){events.get(k)?.delete(v);},dispatchEvent(event){for(const fn of [...(events.get(event.type)||[])])fn(event);return true;}};
 const ownFeature=stage=>{const owner={stage,module:nextModule};features.add(owner);return()=>features.delete(owner);};
 const pendingNever=()=>new Promise(()=>{}),react={createElement:(type,props,...children)=>({type,props:props??{},children}),lazy:()=>()=>null};
 const controls={PanelSection:'section',PanelSectionRow:'row',SliderField:'slider',DropdownItem:'dropdown',ToggleField:'toggle',ButtonItem:'button',Router:{}};
 const entryImports=new Set(['../../src/bridge/deckyInputOptions','../../src/bridge/losslessProgramState','../../src/bridge/frameRateModel','./AnchoredDropdown','./fanChoiceDebounce','./performanceIntentQueue','./performanceModel','./PerformanceControls','./GameProfileControls','./steamRunningContext']);
 function evaluateEntry(build){
  const ordinal=++nextModule,runId=host.__YMCC_DECKY_MIRROR__.runId,module={exports:{}},scope={module,exports:module.exports,SP_REACT:react,DFL:controls,Event,structuredClone,WebSocket:Socket,__YMCC_DECKY_BUILD_ID__:build,crypto:{randomUUID:()=> 'official-entry-'+ordinal},window:host,Date:Clock,setTimeout:schedule,clearTimeout:cancel,require:name=>{
   if(name==='./mirrorClient')return{MirrorClient:OwnedClient};if(name==='@decky/api')return{useQuickAccessVisible:()=>false,routerHook:{}};
   if(name==='./steamHudProbe')return{installSteamHudProbe:()=>{throw Error('default must not install probe');}};
   if(name==='./steamMonitorHud')return{installSteamMonitorHud:()=>{const s=sockets.at(-1);assert(s);s.readyState=1;s.emit('open');const p=s.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false).at(-1);s.emit('message',{type:'snapshot',runId,...(p?.probeId?{probeId:p.probeId}:{}),snapshot:{runId,generation:1,revision:ordinal,ready:true,game:null,provenance:{kind:'ymcc-native',pid:123},fan:{supported:false,enabled:false,preset:'off',choices:[]}}});return ownFeature('monitor');}};
   if(name==='./steamWallpaper')return{installSteamWallpaper:()=>ownFeature('wallpaper')};if(name==='./deckyLoaderUpdate')return{installLoaderUpdateRow:()=>ownFeature('updater')};if(name==='./qamPlacement')return{installConsoleTab:()=>({active:true,dispose:ownFeature('placement')})};if(entryImports.has(name))return{};throw Error('unmocked entry '+name);
  }};
  vm.runInNewContext(transformSync(entryText,{loader:'tsx',format:'cjs',jsxFactory:'SP_REACT.createElement'}).code,scope);
  const result={ordinal,factoryCalls:0,exports:{default:()=>{result.factoryCalls++;return module.exports.default();}},rescue:()=>module.exports.default().onDismount()};return result;
 }
 const lifecycleCalls=[];
 class Logger{log(...x){lifecycleCalls.push(['log',...x.map(String)]);}warn(){}error(...x){lifecycleCalls.push(['error',...x.map(String)]);}debug(){}}
 class Boundary{deinit(){lifecycleCalls.push(['boundary-deinit']);}}
 class Tabs{tabs=[];init(){lifecycleCalls.push(['tabs-init']);}add(x){this.tabs.push(x);}deinit(){this.tabs=[];lifecycleCalls.push(['tabs-deinit']);}}
 class Router{routes=new Map();addRoute(k,v){this.routes.set(k,v);}removeRoute(k){this.routes.delete(k);}deinit(){lifecycleCalls.push(['router-deinit']);}waitForUnlock(){return Promise.resolve();}}
 class Toaster{toast(){return{dismiss(){}};}deinit(){lifecycleCalls.push(['toaster-deinit']);}}
 class State{value={plugins:[],disabledPlugins:[],versionInfo:null,activePlugin:null};publicState(){return this.value;}setPlugins(v){this.value.plugins=v;}setDisabledPlugins(v){this.value.disabledPlugins=v;}setVersionInfo(v){this.value.versionInfo=v;}}
 class Service{init(){}shouldNotify(){return false;}}
 const backend={ws:{readyState:1},addEventListener(k,v){const s=backendListeners.get(k)||new Set();s.add(v);backendListeners.set(k,s);},callable:name=>(...args)=>backend.call(name,...args),async call(name){if(name==='utilities/get_user_info')return{username:'fixture',path:'fixture'};if(name==='loader/get_plugins')return[{name:'ymcc-sidebar',version:'0.0.1',load_type:1,disabled:false}];throw Error('unexpected backend '+name);}};
 const ui={EUIMode:{GamePad:4},QuickAccessTab:{Decky:999},findSP:()=>({}),sleep:pendingNever,PanelSection:'section',PanelSectionRow:'row',Navigation:{},quickAccessMenuClasses:{},ModalRoot:'modal',showModal(){}};
 const defaultClass=c=>c;
 const requireOfficial=name=>{
  if(name==='@decky/api')return{};if(name==='@decky/ui')return ui;if(name==='react')return react;if(name==='react-icons/fa')return{FaPlug:'plug',FaExclamationCircle:'error'};
  if(name==='./logger')return defaultClass(Logger);if(name==='./errorboundary-hook')return defaultClass(Boundary);if(name==='./tabs-hook')return defaultClass(Tabs);if(name==='./router-hook')return defaultClass(Router);if(name==='./toaster')return defaultClass(Toaster);
  if(name==='./components/DeckyState')return{DeckyState:State,DeckyStateContextProvider:'provider',useDeckyState:()=>({})};
  if(name==='./frozen-plugins-service')return{FrozenPluginService:Service};if(name==='./hidden-plugins-service')return{HiddenPluginsService:Service};if(name==='./notification-service')return{NotificationService:Service};
  if(name==='./plugin')return{PluginLoadType:{ESMODULE_V1:1,LEGACY_EVAL_IIFE:0}};if(name==='./utils/pluginHelpers')return{getPluginDisplayName:(n,v)=>n+'@'+v};
  if(name==='./utils/settings')return{getSetting:async(k,d)=>d,setSetting(){}};if(name==='./updater')return{getVersionInfo:async()=>({current:'v3.3.1',supported:true})};
  if(name==='./steamfixes')return{initSteamFixes(){},deinitSteamFixes(){lifecycleCalls.push(['steamfixes-deinit']);}};
  if(name==='./components/modals/filepicker/patches')return{initFilepickerPatches(){},deinitFilepickerPatches(){lifecycleCalls.push(['filepicker-deinit']);}};
  if(name==='./components/QuickAccessVisibleState')return{useQuickAccessVisible:()=>false};
  if(name==='./utils/TranslationHelper')return{__esModule:true,default:'translation',TranslationClass:{PLUGIN_LOADER:'loader'}};
  if(name.startsWith('./components/'))return()=>null;if(name==='./store')return{checkForPluginUpdates:async()=>new Map()};throw Error('unmocked official '+name);
 };
 let uiModeRegistrations=0;const officialModule={exports:{}},ctx=vm.createContext({module:officialModule,exports:officialModule.exports,require:requireOfficial,SP_REACT:react,window:host,DeckyBackend:backend,SteamClient:{UI:{RegisterForUIModeChanged(){uiModeRegistrations++;return{unregister(){}};}}},performance:{now:()=>now},Date:Clock,setTimeout:schedule,clearTimeout:cancel,console:{warn(){}},AbortController,Promise});
 const dynamicImport=async spec=>{
  assert(String(spec).startsWith('http://127.0.0.1:1337/plugins/ymcc-sidebar/dist/index.js?t='),'only actual original plugin import path');
  let release;const done=new Promise(resolve=>release=resolve),gate={at:now,spec,release,settled:false,module:null};imports.push(gate);await done;
  gate.module=evaluateEntry(imports.indexOf(gate)===0?'1'.repeat(64):'2'.repeat(64));gate.settled=true;
  const namespace=new vm.SyntheticModule(['default'],function(){this.setExport('default',gate.module.exports.default);},{context:ctx});await namespace.link(()=>{});await namespace.evaluate();return namespace;
 };
 const sourceCode=transformSync(upstream,{loader:'tsx',format:'cjs',target:'es2022',jsxFactory:'SP_REACT.createElement',jsxFragment:'SP_REACT.Fragment'}).code;
 vm.runInContext(sourceCode,ctx,{importModuleDynamically:dynamicImport});
 const Loader=officialModule.exports.default,loader=new Loader();host.DeckyPluginLoader=loader;host.DeckyBackend=backend;await flush();
 assert.equal(uiModeRegistrations,1,'original constructor remains waiting its real UI event port, not force-completed');
 const snapshot=()=>({now,clients:clients.length,liveSockets:sockets.filter(s=>!s.closed).length,timers:timers.size,events:[...events.values()].reduce((n,s)=>n+s.size,0),features:features.size,officialPlugins:loader.plugins.length,officialQueue:loader.pluginReloadQueue.length,reloadLock:loader.reloadLock,receiptBuild:host.__YMCC_DECKY_FRONTEND__?.buildId??null});
 try{
  const seed=loader.importPlugin('ymcc-sidebar','0.0.1',1,true,10000);await flush();assert.equal(imports.length,1);imports[0].release();await seed;await flush();assert.equal(imports[0].module.factoryCalls,1);assert.equal(snapshot().liveSockets,1);trace.push({phase:'original-load',...snapshot()});
  // Distinct real URLs are required: browser module caches coalesce one specifier.
  await advance(1);
  const expected='2'.repeat(64),value={frontendBuildId:expected,runId:'run-1'};host.__YMCC_DECKY_MIRROR__={...host.__YMCC_DECKY_MIRROR__,...value};
  const update=vm.runInNewContext(nativeSource,{window:host,Error,Promise});update(value);await flush();assert.equal(imports.length,2);assert.equal(snapshot().liveSockets,0,'official unload must retire the seed before replacement import');
  await advance(10000);assert.equal(host.__YMCC_DECKY_FRONTEND_UPDATE__.phase,'failed');assert.equal(loader.reloadLock,false);assert.equal(loader.plugins.length,0);trace.push({phase:'original-import-and-ready-deadlines',...snapshot()});
  if(noReplay){
   for(let n=0;n<32;n++)update({...value,recoverFrontend:true,loaderVersion:'v3.3.1'});
   await advance(60000);
   const exhausted=host.__YMCC_DECKY_FRONTEND_UPDATE__;
   const terminal={imports:imports.length,attempts:exhausted.attempts,phase:exhausted.phase,pending:exhausted.pending,firstLoad:!!host.__YMCC_DECKY_FRONTEND_BOOT__,...snapshot()};
   trace.push({stage:'retained-grant-exhausted',...terminal});
   // Preserve the state before the assertion also on the old retrying source.
   disconnectObservations.push({name:'retained-grant-after-deadline',...terminal});
   assert.deepEqual({imports:terminal.imports,attempts:terminal.attempts,phase:terminal.phase,pending:terminal.pending,firstLoad:terminal.firstLoad,liveSockets:terminal.liveSockets,timers:terminal.timers,events:terminal.events,features:terminal.features},
    {imports:2,attempts:1,phase:'failed',pending:false,firstLoad:false,liveSockets:0,timers:0,events:0,features:0},'Same grant must not replay a dispatched import or start a fallback');
   const grant={...value,runId:'run-2',recoverFrontend:true,loaderVersion:'v3.3.1'};
   host.__YMCC_DECKY_MIRROR__={...host.__YMCC_DECKY_MIRROR__,...grant};host.dispatchEvent(new Event('ymcc-decky-bootstrap'));
   update(grant);await advance(11999);assert.equal(imports.length,2,'a new grant uses the original first-load grace');await advance(1);
   assert.equal(imports.length,3);assert.equal(host.__YMCC_DECKY_FRONTEND_BOOT__.dispatched,true);
  }else{
   await advance(5000);assert.equal(imports.length,3);assert.equal(host.__YMCC_DECKY_FRONTEND_UPDATE__.attempts,2);
  }
  assert.equal(new Set(imports.map(g=>g.spec)).size,3,'seed and replacement must use distinct original Date.now URL identities');imports[2].release();await flush();assert.equal(imports[2].module.factoryCalls,1);assert.equal(loader.plugins.length,1);assert.equal((noReplay?host.__YMCC_DECKY_FRONTEND_BOOT__:host.__YMCC_DECKY_FRONTEND_UPDATE__).phase,'current');assert.equal(snapshot().liveSockets,1);assert.equal(snapshot().timers,0);const acceptedReceipt=host.__YMCC_DECKY_FRONTEND__,acceptedClient=clients.at(-1);trace.push({phase:noReplay?'new-grant-first-load-accepted':'bounded-second-import-accepted',...snapshot()});
  imports[1].release();await flush();assert.equal(imports[1].module.factoryCalls,0,'expired original import must not call its factory');
  const late={phase:'first-import-evaluates-late',...snapshot(),lateFactoryCalls:imports[1].module.factoryCalls,receiptRetained:host.__YMCC_DECKY_FRONTEND__===acceptedReceipt,acceptedClientConnected:acceptedClient.snapshot().connected};trace.push(late);
  loader.unloadPlugin('ymcc-sidebar');await flush();trace.push({phase:'actual-official-unload',...snapshot()});loader.deinit();await flush();trace.push({phase:'actual-official-deinit',...snapshot(),remainingRoutes:loader.routerHook.routes.size});
  const terminal=snapshot(),passed=late.liveSockets===1&&late.receiptRetained&&late.timers===0&&terminal.liveSockets===0&&terminal.timers===0&&terminal.events===0&&terminal.features===0&&terminal.receiptBuild===null&&terminal.officialPlugins===0;
  disconnectObservations.push({name:'whole-official-class-late-import',passed,policy:noReplay?'no-replay-after-dispatch':'historical-bounded-retry',trace:plain(trace),officialConstructor:true,officialImportReactImportUnloadDeinit:true,rawOfficialSourceUnmodified:true,dynamicImportIsControlledVmPort:true,actualEntryAndMirrorClient:true,rootUiModePromiseStillPending:true,officialBackendCallbacksNotClaimedRetired:true,officialFactoryCounts:imports.map(g=>g.module?.factoryCalls??null),distinctImportSpecifiers:imports.map(g=>g.spec),realSteam:false});
  assert(passed,'whole official/native retry + late original evaluation must retain only accepted owner and return it on unload');
 }finally{
  // Preserve any failure observation before fixture-only rescue. Never count
  // rescuing an unadmitted import as official or product cleanup.
  for(const gate of imports)if(gate.settled&&gate.module?.factoryCalls===0&&snapshot().liveSockets)gate.module.rescue();
  loader.unloadPlugin('ymcc-sidebar');loader.deinit();await flush();
  assert.equal(sockets.filter(s=>!s.closed).length,0);assert.equal(timers.size,0);assert.equal(features.size,0);
 }
}

async function verifyPluginDisposalSources(activationOnly=false){
 const plain=value=>JSON.parse(JSON.stringify(value));
 const flush=async()=>{for(let n=0;n<80;n++)await Promise.resolve();};
 for(const source of (activationOnly?[]:['plugin-disposed','plugin-pagehide','plugin-initialization-failed']))for(const sink of ['working','throwing','missing']){
  const f=fixture(),facts=[];if(sink!=='missing')f.client.deps.transportDisconnected=value=>{facts.push(plain(value));if(sink==='throwing')throw Error('optional-dispose-log');};
  let pending,probe;let unsubscribe;
  try{
   const socket=f.connect();socket.readyState=1;f.client.setPassiveDemand('connection',true);
   unsubscribe=f.client.subscribe(()=>{});f.client.setIntentPending({},true);
   if(sink==='working'){pending=f.client.mutate('fan.setPreset',{preset:'soft'});pending=assert.rejects(pending,/连接已结束/);}
   if(sink==='throwing')probe=f.client.checkConnectionOnOpen();
   f.client.dispose(source);if(pending)await pending;if(probe)await probe;await flush();
   if(sink!=='missing'){assert.equal(facts.length,1,'one diagnostic per original transport');assert.equal(facts[0].source,source,'plugin disposal must retain its explicit entry source');}
   assert(socket.closed);assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,0);
   for(const owner of ['listeners','connectionListeners','extraListeners','visibleOwners','intentOwners','passiveConsumers','bootstrapWaiters'])assert.equal(f.client[owner].size,0,'dispose owner returned: '+owner);
   const count=f.sockets.length;for(let n=0;n<100;n++){socket.emit('close');socket.emit('error');}f.client.dispose();
   assert.equal(f.sockets.length,count);assert.equal(f.timers.size,0);if(sink!=='missing')assert.equal(facts.length,1);
   disconnectObservations.push({name:'dispose-source-'+source+'-'+sink,source,sink,facts,transportClosed:true,timers:0,lateEdges:200,settingsWrites:sink==='working'?1:0,uncertainWriteNotReplayed:true});
  }finally{unsubscribe?.();f.client.dispose();if(pending)await pending;if(probe)await probe;assert.equal(f.timers.size,0);}
 }
 for(const route of ['placement-rejected','receipt-rejected','loader','pagehide','initialization-rejected'])for(const sinkThrow of [false,true])for(const cleanupThrow of route==='initialization-rejected'?[false]:[false,true]){
  const sockets=[],timers=new Map(),events=new Map(),clients=[],logs=[],released=[];let timerId=0,placementRejected=route==='placement-rejected';
  const native={endpoint:'ws://127.0.0.1:12345/mirror',token:'TEST-ENTRY-ONLY',runId:'run-1'};
  class Socket {listeners=new Map();sent=[];closed=false;readyState=0;constructor(url){this.url=url;sockets.push(this);}addEventListener(k,v){this.listeners.set(k,v);}send(v){this.sent.push(JSON.parse(v));}close(){this.closed=true;this.readyState=3;this.listeners.get('close')?.();}emit(k,v){this.listeners.get(k)?.({data:JSON.stringify(v)});}}
  class OwnedClient extends MirrorClient {constructor(deps){super(deps);clients.push(this);}}
  const host={__YMCC_DECKY_MIRROR__:native,console:{info:value=>{logs.push(value);if(sinkThrow)throw Error('optional-console-unavailable');},warn:()=>{}},
   addEventListener:(k,v)=>events.set(k,v),removeEventListener:(k,v)=>{if(events.get(k)===v)events.delete(k);},dispatchEvent:event=>{events.get(event.type)?.(event);return true;}};
  const previousReceipt=route==='receipt-rejected'?{buildId:'other-owner'}:undefined;
  if(previousReceipt)Object.defineProperty(host,'__YMCC_DECKY_FRONTEND__',{value:previousReceipt});
  const module={exports:{}},react={createElement:(type,props,...children)=>({type,props:props??{},children})};
  const release=stage=>()=>{released.push(stage);if(cleanupThrow&&stage==='wallpaper')throw Error('old-surface-cleanup-unavailable');};
  const imports=new Set(['../../src/bridge/deckyInputOptions','../../src/bridge/losslessProgramState','../../src/bridge/frameRateModel','./AnchoredDropdown','./fanChoiceDebounce','./performanceIntentQueue','./performanceModel','./PerformanceControls','./GameProfileControls','./steamRunningContext']);
  const scope={module,exports:module.exports,SP_REACT:react,DFL:{PanelSection:'section',PanelSectionRow:'row',SliderField:'slider',DropdownItem:'dropdown',ToggleField:'toggle',ButtonItem:'button',Router:{}},Event,structuredClone,WebSocket:Socket,__YMCC_DECKY_BUILD_ID__:'entry-disposal-fixture',crypto:{randomUUID:()=> 'entry-fixture'},window:host,
   setTimeout:(action,delay)=>{timers.set(++timerId,{action,delay});return timerId;},clearTimeout:id=>timers.delete(id),require:name=>{
    if(name==='./mirrorClient')return {MirrorClient:OwnedClient};
    if(name==='@decky/api')return {useQuickAccessVisible:()=>false,routerHook:{}};
    if(name==='./steamHudProbe')return {installSteamHudProbe:()=>{throw Error('default entry cannot install probe');}};
    if(name==='./steamMonitorHud')return {installSteamMonitorHud:()=>{const s=sockets.at(-1);assert(s);s.readyState=1;s.emit('open');s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{runId:'run-1',generation:1,revision:1,ready:true,game:null,fan:{supported:false,enabled:false,preset:'off',choices:[]}}});return release('monitor-hud');}};
    if(name==='./steamWallpaper')return {installSteamWallpaper:()=>{if(route==='initialization-rejected')throw Error('fixture-initialization-rejected');return release('wallpaper');}};
    if(name==='./deckyLoaderUpdate')return {installLoaderUpdateRow:()=>release('loader-update')};
    if(name==='./qamPlacement')return {installConsoleTab:()=>{if(placementRejected)throw Error('fixture-placement-rejected');return {active:true,dispose:release('placement')};}};
    if(imports.has(name))return {};throw Error('unexpected entry dependency '+name);
   }};
  const run=()=>{
   vm.runInNewContext(transformSync(entryText,{loader:'tsx',format:'cjs',jsxFactory:'SP_REACT.createElement'}).code,scope);
   if(activationOnly){
     const before={clients:clients.length,sockets:sockets.length,timers:timers.size,listeners:events.size,frontendReceipt:host.__YMCC_DECKY_FRONTEND__!==previousReceipt,features:released.length};
    const quiet=before.clients===0&&before.sockets===0&&before.timers===0&&before.listeners===0&&!before.frontendReceipt;
    if(!quiet){
     // The caller abandoned import and never constructed this plugin. Rescue
     // only after recording its leaked ownership, never as product recovery.
     module.exports.default().onDismount();
     disconnectObservations.push({name:'actual-entry-before-factory',route,sinkThrow,cleanupThrow,before,manualFixtureRescueAfterObservation:true,after:{timers:timers.size,eventListeners:events.size,liveSockets:sockets.filter(s=>!s.closed).length},realSteam:false});
    }else disconnectObservations.push({name:'actual-entry-before-factory',route,sinkThrow,cleanupThrow,before,manualFixtureRescueAfterObservation:false,realSteam:false});
    assert.deepEqual(before,{clients:0,sockets:0,timers:0,listeners:0,frontendReceipt:false,features:0},'abandoned module evaluation must acquire no runtime owners before official factory');
   }
   return module.exports.default();
  };
   if(route==='initialization-rejected')assert.throws(run,/fixture-initialization-rejected/);
   else if(route==='placement-rejected')assert.throws(run,/fixture-placement-rejected/);
   else if(route==='receipt-rejected')assert.throws(run,{name:'TypeError',message:/__YMCC_DECKY_FRONTEND__/});
  else{
   const plugin=run(),oldPagehide=events.get('pagehide');assert(oldPagehide);
   if(route==='pagehide')oldPagehide(new Event('pagehide'));else plugin.onDismount();
   plugin.onDismount();oldPagehide(new Event('pagehide'));
  }
   await flush();
   const observed={clients:clients.length,connected:clients[0]?.snapshot().connected,peers:sockets.length,liveSockets:sockets.filter(s=>!s.closed).length,timers:timers.size,eventListeners:events.size,previousReceiptUnchanged:host.__YMCC_DECKY_FRONTEND__===previousReceipt};
   disconnectObservations.push({name:'actual-entry-terminal-resources',route,sinkThrow,cleanupThrow,...observed});
   assert.deepEqual(observed,{clients:1,connected:false,peers:1,liveSockets:0,timers:0,eventListeners:0,previousReceiptUnchanged:true},'Factory exit must return acquired runtime resources');
  const records=logs.filter(value=>value.startsWith('[YMCC:DeckyClient] ')).map(value=>JSON.parse(value.slice('[YMCC:DeckyClient] '.length)));
  const wanted=route==='loader'?'plugin-disposed':route==='pagehide'?'plugin-pagehide':'plugin-initialization-failed';
  assert.equal(records.length,1);assert.equal(records[0].source,wanted,'actual module exit must identify original caller');assert.equal(records[0].connected,true);
   assert.deepEqual(released,route==='initialization-rejected'?['monitor-hud']:route==='placement-rejected'?['loader-update','wallpaper','monitor-hud']:['loader-update','wallpaper','monitor-hud','placement']);
  disconnectObservations.push({name:'actual-entry-'+route,route,sinkThrow,cleanupThrow,source:wanted,records:records.length,released,peers:sockets.length,timers:timers.size,eventListeners:events.size,actualProductionEntry:true,realSteam:false});
   if(route==='placement-rejected'){
    placementRejected=false;
    const next=module.exports.default();await flush();
    assert.equal(clients.length,2);assert.equal(clients[1].snapshot().connected,true);assert.equal(sockets.length,2);
    assert.equal(sockets.filter(s=>!s.closed).length,1);assert.equal(host.__YMCC_DECKY_FRONTEND__.active,true);
    assert.equal(sockets.flatMap(s=>s.sent).filter(p=>p.command!=='snapshot').length,0,'Initialization and retry must not replay writes');
    next.onDismount();await flush();
    assert.equal(timers.size,0);assert.equal(events.size,0);assert(sockets.every(s=>s.closed));assert.equal(host.__YMCC_DECKY_FRONTEND__,undefined);
    disconnectObservations.push({name:'actual-entry-retry-after-placement-rejection',sinkThrow,cleanupThrow,singleReplacement:true,noWrites:true,liveSockets:0,timers:0,eventListeners:0});
   }
 }
}

async function verifyPassiveOpenSnapshotHandoff(){
 const run='a'.repeat(32),flush=async()=>{for(let n=0;n<30;n++)await Promise.resolve();};
 const {load}=await import('./fixtures/decky_game_memory_store.mjs');
 const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports});
 for(const mode of ['visible','visible-and-opening-probe','probe-only','retire']){
  const f=fixture({steam:()=>({availability:'unavailable'})}),owner={};f.bootstrap.runId=run;
  f.client.setPassiveDemand('wallpaper',true);const socket=f.sockets[0];socket.readyState=1;
  const tasks=[];let readCount=0,observations=0,observationDone=false,probe;
  const peer={connection:'1',runId:run,connected:true};
  const relay=new ReadOnlyMirrorRelay({read:async()=>{readCount++;const {runId,revision,...view}=f.snapshot(readCount);return {...view,provenance:{kind:'ymcc-native',pid:123}};},
   observe:()=>()=>{},observeSteam:()=>{observations++;return false;},reply:async(_id,message)=>{socket.emit('message',message);return true;},
   schedule:()=>{throw Error('Healthy open cannot schedule a relay recovery timer');},cancel:()=>{}});
  relay.connected(peer);const send=socket.send.bind(socket);
  socket.send=raw=>{send(raw);tasks.push(relay.request({...peer,request:JSON.parse(raw)}));};
  const off=f.client.subscribe(state=>{
   if(!state.connected||observationDone)return;observationDone=true;
   if(mode==='retire'){f.client.dispose();return;}
   if(mode!=='probe-only')f.client.setVisible(true,owner);
   if(mode==='visible-and-opening-probe')probe=f.client.checkConnectionOnOpen();
   if(mode==='probe-only')probe=f.client.checkConnectionOnOpen();
  },{connectionOnly:true});
  try{
   socket.emit('open');const sent=socket.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false);
   await Promise.all(tasks);await flush();
   const row={mode:'passive-open-publication-'+mode,requests:sent.length,correlated:sent.filter(p=>p.probeId).length,relayReads:readCount,steamObservations:observations,requestSources:sent.map(p=>p.requestSource)};
   openingReadMeasurements.push(row);
   assert.equal(row.requests,mode==='retire'?0:1,'Only one opening read leaves this socket after publication');
   assert.equal(row.correlated,mode.includes('probe')?1:0,'The first open request preserves an explicit pending probe nonce');
   assert.deepEqual(row.requestSources,mode==='retire'?[]:[mode.includes('probe')?'socket-open-probe':'socket-open']);
   assert.equal(row.relayReads,mode==='retire'?0:1);assert.equal(row.steamObservations,mode==='retire'?0:1);
   if(probe)assert(await probe);
   assert.equal(f.timers.size,0);assert(socket.sent.every(p=>p.command==='snapshot'));
   if(mode==='visible'){
    f.client.setVisible(false,owner);const before=socket.sent.length;
    assert.equal(socket.sent.at(-1).requestSource,'demand-stop');assert.equal(socket.sent.at(-1).subscribe,false);
    f.client.setVisible(true,owner);assert.equal(socket.sent.length,before+1,'A later fresh demand is not coalesced with the opening');
    assert.equal(socket.sent.at(-1).requestSource,'demand-start');
    row.demandSources=socket.sent.slice(-2).map(p=>p.requestSource);
    await Promise.all(tasks);await flush();assert.equal(readCount,2);assert.equal(f.timers.size,0);
   }
  }finally{off();f.client.dispose();relay.dispose();if(probe)await probe.catch(()=>{});await Promise.allSettled(tasks);assert.equal(f.timers.size,0);}
 }
}

async function verifyHudPreferencesReady(){
 const {load}=await import('./fixtures/decky_game_memory_store.mjs');
 const source=file=>fs.readFileSync(path.join(root,'src/bridge',file),'utf8');
 const model={normalizeMonitorOutput:()=>({})}; // HUD data and output owners are unused by the hello path.
 const protocol=load(source('monitorHudProtocol.ts'),{'./monitorHudModel':model});
 const {createSteamHudRelay}=load(source('steamHudRelay.ts'),{'./monitorHudProtocol':protocol,'./monitorHudModel':model,'./monitorHudWire':load(source('monitorHudWire.ts'))});
 const {ReadOnlyMirrorRelay}=load(source('deckyMirrorRelay.ts'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports});
 const run='a'.repeat(32),peer={connection:'1',runId:run,connected:true};
 for(const mode of ['visible','pending','hidden','opening-probe']){
  const probing=mode==='opening-probe',pending=probing||mode==='pending';
  const f=fixture(),tasks=[],extras=[];let reads=0,release;
  const held=new Promise(resolve=>release=resolve);
  f.bootstrap.runId=run;f.bootstrap.hudProtocol=1;f.client.setPassiveDemand('hud',true);
  if(probing)f.client.setPassiveDemand('connection',true);
  const socket=f.sockets[0];socket.readyState=1;
  const mirror=new ReadOnlyMirrorRelay({read:async()=>{
    if(++reads===1&&pending)await held;
    const {runId,revision,...snapshot}=f.snapshot(reads);return {...snapshot,provenance:{kind:'ymcc-native',pid:123}};
   },observe:()=>()=>{},snapshotDemand:()=>{},reply:async(_id,message)=>{socket.emit('message',message);return true;},schedule:()=>assert.fail('No recovery timer while healthy')});
  const unexpected=()=>assert.fail('HUD hello cannot acquire a sample or timer');
  const hud=createSteamHudRelay({now:()=>0,session:()=>'',reply:async(_id,message)=>{if(message.type==='hud-ready')socket.emit('message',message);return true;},sample:unexpected,acquire:unexpected,setTimer:unexpected,clearTimer:unexpected});
  const off=f.client.subscribeExtra(message=>extras.push(structuredClone(message)));
  const send=socket.send.bind(socket);
  socket.send=raw=>{send(raw);const request=JSON.parse(raw);assert.equal(request.command,'snapshot');tasks.push(mirror.request({...peer,request}));};
  try{
   mirror.connected(peer);if(mode!=='hidden'&&!probing)f.client.setVisible(true);socket.emit('open');
   if(!pending)await Promise.all(tasks);
   const initial=socket.sent.length;hud.connected(peer);
   assert.equal(socket.sent.length,initial+1,'An unmarked peer hello must still restore or explicitly pause demand');
   assert.equal(socket.sent.at(-1).requestSource,'hud-peer-ready');
   assert.deepEqual(extras.at(-1),{type:'hud-ready',protocol:1,runId:run});
   if(mode==='hidden')assert.equal(socket.sent.at(-1).subscribe,false);
   if(!pending)await Promise.all(tasks);
   const requests=socket.sent.length,readsBefore=reads,timers=[...f.timers.keys()];
   hud.preferencesReady();
   assert.deepEqual(extras.at(-1),{type:'hud-ready',protocol:1,runId:run,snapshotRefresh:false},'The original HUD subscriber gets the actual preferences hello');
   openingReadMeasurements.push({mode:'hud-preferences-'+mode,addedRequests:socket.sent.length-requests,addedReads:reads-readsBefore,hudNotices:extras.length,peerRequestSource:socket.sent.at(-1).requestSource});
   assert.equal(socket.sent.length,requests,'A preferences-only hello cannot resend a sidebar snapshot or pause');
   assert.equal(reads,readsBefore);assert.deepEqual([...f.timers.keys()],timers);
   release();await Promise.all(tasks);
   if(pending){
    assert.deepEqual(socket.sent.slice(0,2).map(m=>m.requestSource),[probing?'socket-open-probe':'socket-open','hud-peer-ready']);
    assert.equal(typeof socket.sent[0].probeId==='string',probing);
    assert.equal(socket.sent[0].probeId,socket.sent[1].probeId);
    assert.equal(reads,1,'HUD hello joins the pending opening read');
   }
   if(probing){
    assert.deepEqual(socket.sent.map(m=>m.requestSource),['socket-open-probe','hud-peer-ready','demand-stop']);
    assert.equal(socket.sent.at(-1).subscribe,false);
   }
   openingReadMeasurements.push({mode:'hud-opening-'+(probing?'probe':mode),reads,requests:socket.sent.length,
    sources:socket.sent.map(m=>m.requestSource)});
   assert.equal(f.client.connectionVerified(run),mode!=='hidden');assert.equal(f.timers.size,0);
  }finally{release();off();f.client.dispose();hud.dispose();mirror.dispose();await Promise.allSettled(tasks);assert.equal(f.timers.size,0);}
 }
}

async function verifyOpenBeforeFirstReply(){
 await verifyHudPreferencesReady();
 await verifyPassiveOpenSnapshotHandoff();
 const flush=async()=>{for(let n=0;n<80;n++)await Promise.resolve();};
 for(const ready of [true,false]){
  const f=fixture();let opening;
  try{
   f.client.setVisible(true);const socket=f.sockets.at(-1);socket.readyState=1;socket.emit('open');
   assert.equal(f.client.snapshot().connected,false);assert.equal(socket.sent.length,1);
   opening=f.client.checkConnectionOnOpen();const probe=f.client.probe;assert(probe);
   const requests=socket.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false),correlated=requests.filter(p=>p.probeId===probe.id);
   assert.equal(correlated.length,1,'An OPEN socket awaiting its first reply must issue this existing probe nonce');
   assert.deepEqual(requests.map(p=>p.requestSource),['socket-open','connection-probe']);
   const originalTimer=probe.timer,deadline=f.timers.get(originalTimer);assert.equal(deadline.delay,15000);
   assert.equal(await f.client.checkConnectionOnOpen(),false);assert.equal(socket.sent.length,2);assert.equal(f.client.probe.timer,originalTimer);
   socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
   assert.equal(f.client.connectionVerified('run-1'),false,'An earlier uncorrelated reply cannot certify the new opening');
   socket.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.id,snapshot:{...f.snapshot(3),ready,provenance:{kind:'ymcc-native',pid:123}}});
   await opening;await flush();assert.equal(f.client.connectionVerified('run-1'),true);assert.equal(f.client.snapshot().snapshot.ready,ready);
   if(!ready)await assert.rejects(f.client.mutate('performance.setControls',{patch:{tdp:25}}));
   deadline.action();for(let n=0;n<100;n++)socket.emit('open');assert.equal(socket.sent.length,2);assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);
   assert(socket.sent.every(p=>p.command==='snapshot'));openingReadMeasurements.push({mode:'open-before-first-reply',ready,ordinaryRequests:1,correlatedRequests:1,settingsCommands:0,sockets:f.sockets.length,timers:f.timers.size,verified:true,requestSources:requests.map(p=>p.requestSource)});
  }finally{f.client.dispose();if(opening)await opening;assert.equal(f.timers.size,0);assert(f.sockets.every(s=>s.closed));}
 }
 const connecting=fixture();let opening;
 try{
  connecting.client.setVisible(true);const s=connecting.sockets.at(-1);s.readyState=0;opening=connecting.client.checkConnectionOnOpen();const p=connecting.client.probe;assert(p);assert.equal(s.sent.length,0);
  s.readyState=1;s.emit('open');assert.equal(s.sent.length,1);assert.equal(s.sent[0].probeId,p.id);assert.equal(s.sent[0].requestSource,'socket-open-probe');
  s.emit('message',{type:'snapshot',runId:'run-1',probeId:p.id,snapshot:{...connecting.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});await opening;
  assert.equal(connecting.client.connectionVerified('run-1'),true);assert.equal(connecting.timers.size,0);openingReadMeasurements.push({mode:'connecting-before-first-reply',correlatedRequests:1,settingsCommands:0,verified:true});
 }finally{connecting.client.dispose();if(opening)await opening;assert.equal(connecting.timers.size,0);}
 for(const state of [2,3]){
  const f=fixture();let stopped;
  try{f.client.setVisible(true);const s=f.sockets.at(-1);s.readyState=1;s.emit('open');s.readyState=state;const before=s.sent.length;stopped=f.client.checkConnectionOnOpen();assert.equal(s.sent.length,before,'Closing or closed unconfirmed sockets do not receive the new probe');f.client.dispose();await stopped;assert.equal(f.client.connectionVerified('run-1'),false);assert(s.sent.every(p=>p.command==='snapshot'));openingReadMeasurements.push({mode:'unconfirmed-socket-not-open',readyState:state,additionalRequests:0,settingsCommands:0,verified:false});}
  finally{f.client.dispose();if(stopped)await stopped;assert.equal(f.timers.size,0);}
 }
 // The platform can expose CLOSED before its queued close dispatch runs.
 // A hidden QAM check must not send on that socket or wait for its reply.
 const stale=fixture();let staleOpening;
 try{
  const old=stale.connect(),runId='run-1';old.readyState=1;
  const send=(socket,revision,probeId)=>socket.emit('message',{type:'snapshot',runId,probeId,
    snapshot:{...stale.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}}});
  send(old,2);assert.equal(stale.client.connectionVerified(runId),true);
  stale.client.setPassiveDemand('connection',true);stale.client.setVisible(false);
  old.readyState=3;
  const sent=old.sent.length;staleOpening=stale.client.checkConnectionOnOpen();
  const row={mode:'closed-before-platform-callback',additionalRequests:old.sent.length-sent,
    connected:stale.client.snapshot().connected,checking:stale.client.connectionChecking(runId),
    retryDelays:[...stale.timers.values()].map(t=>t.delay),sockets:stale.sockets.length};
  openingReadMeasurements.push(row);
  assert.equal(row.additionalRequests,0,'Opened QAM does not ask a CLOSED transport for state');
  assert.equal(row.connected,false);assert.equal(row.checking,false);
  assert.deepEqual(row.retryDelays,[250],'Only the existing shared rebind lease remains');
  await staleOpening;
  for(let n=0;n<24;n++)assert.equal(await stale.client.checkConnectionOnOpen(),false);
  assert.equal(stale.sockets.length,1);assert.deepEqual([...stale.timers.values()].map(t=>t.delay),[250]);
  stale.fireDelay(250);const next=stale.sockets.at(-1);assert.notEqual(next,old);next.readyState=1;next.emit('open');
  const requests=next.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false);assert.equal(requests.length,1);assert.match(requests[0].probeId,/^probe:/);
  const probeId=requests[0].probeId;
  send(old,100,probeId);old.emit('close');assert.equal(stale.client.connectionVerified(runId),false);
  send(next,3,probeId);await flush();
  assert.equal(stale.client.connectionVerified(runId),true);assert.equal(stale.timers.size,0);
  assert(stale.sockets.flatMap(s=>s.sent).every(p=>p.command==='snapshot'));
  Object.assign(row,{recovered:true,newSnapshotRequests:requests.length,remainingTimers:stale.timers.size,settingsCommands:0});
 }finally{stale.client.dispose();if(staleOpening)await staleOpening;assert.equal(stale.timers.size,0);}
 const retired=fixture();let unsubscribe,aborted;
 try{retired.client.setVisible(true);const s=retired.sockets.at(-1);s.readyState=1;s.emit('open');const before=s.sent.length;unsubscribe=retired.client.subscribe(state=>{if(state.connectionTest?.pending)retired.client.dispose();});aborted=retired.client.checkConnectionOnOpen();await aborted;assert.equal(s.sent.length,before,'A synchronous observer dispose still retires the original probe before send');assert.equal(retired.client.connectionVerified('run-1'),false);assert.equal(retired.timers.size,0);openingReadMeasurements.push({mode:'observer-dispose-before-probe-send',additionalRequests:0,settingsCommands:0,verified:false});}
 finally{unsubscribe?.();retired.client.dispose();if(aborted)await aborted;assert.equal(retired.timers.size,0);}
}

await check('restart run ID disconnects and no mutation replay',async()=>{
 if(restartVariant==='snapshot-ingress-loss'){await verifySnapshotIngressLoss();return;}
 if(restartVariant==='snapshot-delivery-refusal'){await verifySnapshotDeliveryRefusal();return;}
 if(restartVariant==='client-diagnostic'){await verifyClientDiagnostic();await verifyOpeningProbeReadCoalescing(true);return;}
 if(restartVariant==='official-import-lifetime'){await verifyOfficialImportLifetime();return;}
 if(restartVariant==='official-import-no-replay'){await verifyOfficialImportLifetime(true);return;}
 if(restartVariant==='entry-factory-activation'){await verifyPluginDisposalSources(true);return;}
 if(restartVariant==='plugin-disposal-sources'){await verifyPluginDisposalSources();return;}
 if(restartVariant==='open-before-first-reply'){await verifyOpenBeforeFirstReply();return;}
 if(restartVariant==='disconnect-diagnostics'){await verifyDisconnectDiagnostics();return;}
 if(restartVariant===null)await verifyDisconnectDiagnostics();
 if(restartVariant==='native-reply-proof'){await verifyCancelledProbeSetupOwnership();await verifySnapshotSendFailureReentry();await verifyClientDiagnostic();await verifyHiddenOpeningTeardownReentry();return;}
 if(restartVariant===null)await verifyHiddenOpeningTeardownReentry();
 await verifyOpeningDeadlineObservation();
 await verifyClientDiagnostic();
 if(restartVariant!=='hidden-proof-lifetimes'){await verifyVisibleReconnectAfterOpeningTimeout();if(restartVariant!==null)return;await verifyOpeningProbeReadCoalescing();await verifyOpeningProbeReadCoalescing(true);}

 // Field 2026-11-11: a hidden reconnect can restore transport without ever
 // asking for the native reply needed to complete reserved recovery history.
 for(const ending of (restartVariant==='hidden-proof-lifetimes'?['timeout','snapshot-timeout','dispose']:['reply','timeout','snapshot-timeout','dispose'])){
  const startup=fixture();startup.client.setPassiveDemand('connection',true);
  const peer=startup.sockets.at(-1);peer.readyState=1;peer.emit('open');
  const requests=peer.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false);
  assert(requests.some(p=>typeof p.probeId==='string'),'hidden connection must request its current native proof');
  const count=peer.sent.length;for(let n=0;n<1000;n++)peer.emit('open');
  assert.equal(peer.sent.length,count,'one socket opening owns one bounded native proof');
  assert.equal(startup.client.connectionChecking('run-1'),true);
  if(ending==='reply'){
   const request=requests.at(-1);
   peer.emit('message',{type:'snapshot',runId:'run-1',probeId:request.probeId,snapshot:{...startup.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  }else if(ending==='timeout'||ending==='snapshot-timeout'){
   // Equal-duration leases belong to different owners; insertion order is not identity.
   const probeTimer=startup.client.probe?.timer,snapshotTimer=startup.client.snapshotDeadline?.timer;
   assert.notEqual(probeTimer,snapshotTimer);assert.equal(startup.timers.get(probeTimer)?.delay,15000);assert.equal(startup.timers.get(snapshotTimer)?.delay,15000);
   const chosen=ending==='timeout'?probeTimer:snapshotTimer,deadline=startup.timers.get(chosen);assert(deadline);
   startup.timers.delete(chosen);deadline.action();
  }
  else startup.client.dispose();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(startup.client.connectionChecking('run-1'),false);
  if(ending==='snapshot-timeout'){
   assert.equal(startup.timers.size,1,'failed transport keeps only its existing reconnect timer');
   assert.equal([...startup.timers.values()][0].delay,250);assert.equal(peer.closed,true);assert.equal(peer.closeCode,4001,'Snapshot deadline must reach the existing WS close facts as code4001');
  }else{assert.equal(startup.timers.size,0,'hidden native proof must return its finite read lease');assert.equal(peer.closeCode,undefined,'Other lifecycle endings must not claim snapshot deadline');}
  if(ending==='reply'){
   assert.equal(startup.client.connectionReady('run-1'),true);
   assert.equal(peer.sent.at(-1).subscribe,false,'hidden proof must stop business snapshot demand');
   const settled=peer.sent.length;for(let n=0;n<1000;n++)peer.emit('open');
   assert.equal(peer.sent.length,settled,'settled hidden native proof cannot restart from duplicate opens');
  }else if(ending==='timeout')assert.equal(startup.client.connectionReady('run-1'),false);
  assert(peer.sent.every(p=>p.command==='snapshot'),'recovery proof must never replay a business command');
  startupDeadlineRows.push({ending,timerRole:ending==='timeout'?'probe':ending==='snapshot-timeout'?'snapshot':'dispose',connectionChecking:startup.client.connectionChecking('run-1'),remainingTimers:startup.timers.size,retryDelay:[...startup.timers.values()][0]?.delay??null,socketClosed:peer.closed,...(peer.closeCode===undefined?{}:{closeCode:peer.closeCode})});
  startup.client.dispose();assert.equal(startup.timers.size,0);
 }

 // The actual client checks one fresh response even when its real QAM provider
 // remains hidden, then returns that temporary read lease and its deadlines.
 const hidden=fixture();hidden.client.setPassiveDemand('connection',true);const hiddenSocket=hidden.connect();hiddenSocket.readyState=1;
 hidden.client.setVisible(false);const beforeProbe=hiddenSocket.sent.length;
 const probe=hidden.client.checkConnectionOnOpen();const during=hiddenSocket.sent.slice(beforeProbe);
 assert(during.some(p=>p.command==='snapshot'&&p.subscribe!==false));assert(during.every(p=>p.command==='snapshot'));
 assert.equal(await hidden.client.checkConnectionOnOpen(),false,'overlapping opens reuse the existing check');
 assert.match(hiddenSocket.sent.at(-1).probeId,/^probe:test-client:/,'fresh response must echo the exact newly issued probe nonce');
 hiddenSocket.emit('message',{type:'snapshot',runId:'run-1',probeId:hiddenSocket.sent.at(-1).probeId,snapshot:{...hidden.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});assert.equal(await probe,true);
 assert.equal(hidden.timers.size,0);assert.equal(hiddenSocket.sent.at(-1).subscribe,false,'completed hidden check returns its borrowed snapshot demand');
 const timedOut=hidden.client.checkConnectionOnOpen();const ownedProbe=hidden.client.probe?.timer,probeDeadline=[ownedProbe,hidden.timers.get(ownedProbe)];assert(probeDeadline[1]);assert.equal(probeDeadline[1].delay,15000);hidden.timers.delete(probeDeadline[0]);probeDeadline[1].action();assert.equal(await timedOut,true);
 assert.equal(hidden.client.connectionReady('run-1'),false,'a still-OPEN peer cannot override an expired actual QAM response');assert.equal(hidden.timers.size,0);
 const restored=hidden.client.checkConnectionOnOpen();hiddenSocket.emit('message',{type:'snapshot',runId:'run-1',probeId:hiddenSocket.sent.at(-1).probeId,snapshot:{...hidden.snapshot(3),provenance:{kind:'ymcc-native',pid:123}}});await restored;
 assert.equal(hidden.client.connectionReady('run-1'),true);assert.equal(hidden.timers.size,0);
 // A current native reply can still be ready:false during YMCC startup.
 // It proves transport; it must neither enable controls nor trigger a restart.
 const notReady=hidden.client.checkConnectionOnOpen();
 hiddenSocket.emit('message',{type:'snapshot',runId:'run-1',probeId:hiddenSocket.sent.at(-1).probeId,snapshot:{...hidden.snapshot(4),ready:false,provenance:{kind:'ymcc-native',pid:123}}});await notReady;
 assert.equal(hidden.client.connectionReady('run-1'),true,'valid initializing native reply is a connected link');assert.equal(hidden.timers.size,0);
 const pendingCheck=hidden.client.checkConnectionOnOpen();
 assert.equal(hidden.client.connectionReady('run-1'),true,'legacy native reader must retain the established link during a pending opening');
 assert.equal(hidden.client.connectionChecking('run-1'),true);assert.equal(hidden.client.connectionChecking('old-run'),false);
 assert.equal(await hidden.client.checkConnectionOnOpen(),false);
 hiddenSocket.emit('message',{type:'snapshot',runId:'run-1',probeId:hiddenSocket.sent.at(-1).probeId,snapshot:{...hidden.snapshot(5),provenance:{kind:'ymcc-native',pid:123}}});await pendingCheck;
 assert.equal(hidden.client.connectionChecking('run-1'),false);assert.equal(hidden.client.connectionReady('run-1'),true);assert.equal(hidden.timers.size,0);
 const disposeCheck=hidden.client.checkConnectionOnOpen();hidden.client.dispose();await disposeCheck;
 assert.equal(hidden.client.connectionChecking('run-1'),false);assert.equal(hidden.client.connectionReady('run-1'),false);assert.equal(hidden.timers.size,0);

 const f=fixture();try{
  const socket=f.connect(),sentBefore=socket.sent.map(packet=>structuredClone(packet));
  socket.readyState=1;const timersBefore=f.timers.size;
  assert.equal(f.client.connectionReady('run-1'),true);assert.equal(f.client.connectionReady('run-2'),false);
  socket.readyState=3;assert.equal(f.client.connectionReady('run-1'),false);socket.readyState=1;
  for(let i=0;i<1000;i++)assert.equal(f.client.connectionReady('run-1'),true);
  assert.equal(f.timers.size,timersBefore);assert.deepEqual(socket.sent,sentBefore,'Native client health is read only');
  socket.emit('message',{type:'snapshot',runId:'run-2',snapshot:f.snapshot()});
  assert.equal(f.client.snapshot().connected,false);assert.equal(f.client.snapshot().snapshot,null);assert.equal(socket.closed,true);
  assert.equal(f.client.connectionReady('run-1'),false);
  assert.deepEqual(socket.sent,sentBefore,'A different run cannot replay an earlier packet or user operation');
  assert.equal(f.timers.size,1,'The still-visible owner retains one original reconnection retry');
  assert.equal([...f.timers.values()][0].delay,250,'Session rejection uses the original first backoff');
  const late=[...f.timers.values()].map(timer=>timer.action);
  f.client.setVisible(false);assert.equal(f.timers.size,0,'Releasing the visible owner cancels recovery');
  for(const action of late)action();assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);assert.deepEqual(socket.sent,sentBefore);
 }finally{f.client.dispose();}
});
await check('request freezes identity/generation/revision and args',async()=>{const f=fixture();const s=f.connect();const args={field:'acMode',value:'eco'};const p=f.client.mutate('game.setField',args);args.value='extreme';const req=s.sent.at(-1);assert.equal(req.args.value,'eco');assert.equal(req.identity,'app:480:pid101:birthA');assert.equal(req.generation,1);s.emit('message',{type:'reply',runId:'run-1',id:req.id,ok:true,result:{saved:true,applied:true}});await p;assert.equal(f.timers.size,0);f.client.dispose();});
await check('same-run replacement fences unsent settings before the bootstrap event',async()=>{
 for(const when of ['before-admission','during-busy-publication']){
  const f=fixture(),socket=f.connect();
  const replace=()=>{f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};};
  try{
   if(when==='before-admission')replace();
   else f.client.subscribe(state=>{if(state.busy)replace();});
   const result=f.client.mutate('fan.setPreset',{preset:'soft'}).then(()=>null,error=>error);
   assert.equal(socket.sent.filter(m=>m.command==='fan.setPreset').length,0,when);
   assert.match((await result)?.message,/未发送/);
   assert.equal(f.client.snapshot().busy,false);assert.equal(f.timers.size,0);
   assert.equal(f.sockets.length,1);assert.equal(socket.closed,false);
  }finally{f.client.dispose();}
 }
});
await check('same-run binding replacement drops old snapshots without discarding a sent write receipt',async()=>{
 const f=fixture(),old=f.connect();
 try{
  const pending=f.client.mutate('fan.setPreset',{preset:'soft'});
  const request=old.sent.at(-1),runId=f.bootstrap.runId;
  const snapshot=(socket,revision)=>socket.emit('message',{type:'snapshot',runId,snapshot:{...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}}});
  f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};
  snapshot(old,99);
  assert.equal(f.client.snapshot().snapshot.revision,1,'Old snapshot cannot replace the panel state');
  for(const payload of ['{','[]','x'.repeat(65537),{type:'reply',runId,id:request.id,ok:'true'}]){
   old.emit('message',payload);
   assert.equal(old.closed,false,'Malformed stale traffic must not tear down the pending write');
   assert.equal(f.client.snapshot().busy,true);
   assert.equal(f.timers.size,1);
  }
  old.emit('message',{type:'reply',runId,id:request.id,ok:true,result:{saved:true}});
  assert.equal((await pending).saved,true);
  f.client.bootstrapChanged();
  const successor=f.sockets.at(-1);assert.notEqual(successor,old);
  successor.emit('open');snapshot(successor,2);snapshot(old,100);
  assert.equal(f.client.snapshot().snapshot.revision,2);
  assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setPreset').length,1);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('a binding changed by a snapshot subscriber cannot complete the old probe',async()=>{
 const f=fixture(),old=f.connect(),runId=f.bootstrap.runId;
 try{
  const result=f.client.testConnection().then(value=>({value}),error=>({error}));
  const probe=old.sent.at(-1);assert.match(probe.probeId,/^probe:/);
  const stop=f.client.subscribe(state=>{
   if(state.snapshot?.revision===2)f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};
  });
  old.emit('message',{type:'snapshot',runId,probeId:probe.probeId,
   snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  stop();
  assert.equal(f.client.snapshot().connectionTest.pending,true,'A retired binding cannot settle the probe');
  f.client.bootstrapChanged();
  assert((await result).error);
  const successor=f.sockets.at(-1);assert.notEqual(successor,old);
  successor.emit('open');
  successor.emit('message',{type:'snapshot',runId,snapshot:{...f.snapshot(3),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(f.client.snapshot().snapshot.revision,3);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('a binding changed before probe dispatch retires the unsent probe',async()=>{
 const f=fixture(),old=f.connect(),sent=old.sent.length;
 try{
  const stop=f.client.subscribe(state=>{
   if(state.connectionTest?.pending)f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};
  });
  const result=f.client.testConnection().then(()=>null,error=>error);
  stop();
  assert.equal(old.sent.length,sent,'Do not send the probe to the old binding');
  assert.equal(f.client.snapshot().connectionTest.pending,false);
  assert.match((await result)?.message,/连接已变化/);
  assert.equal(f.timers.size,0);
  assert.equal(f.sockets.length,1);assert.equal(old.closed,false);
 }finally{f.client.dispose();}
});
await check('Steam observation cannot send a snapshot on a replaced binding',async()=>{
 let replace=false;
 const f=fixture({steam:()=>{
  if(replace)f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};
  return {availability:'unavailable'};
 }});
 try{
  f.client.setPassiveVisible(true);const old=f.sockets[0];old.emit('open');
  replace=true;f.client.setVisible(true);
  assert.equal(old.sent.length,0,'An obsolete snapshot request must not reach the old socket');
  assert.equal(f.timers.size,0,'An unsent request must not leave a response deadline');
  f.nativeWindow.__YMCC_DECKY_MIRROR__=f.bootstrap;
  const probe=f.client.testConnection().then(()=>null,error=>error);
  assert.equal(f.client.snapshot().connectionTest.pending,false,'The unsent probe must settle synchronously');
  assert.match((await probe)?.message,/连接已变化/);
  assert.equal(old.sent.length,0);assert.equal(f.timers.size,0);
  replace=false;f.client.bootstrapChanged();const current=f.sockets.at(-1);
  assert.notEqual(current,old);current.emit('open');
  assert.equal(current.sent.at(-1).command,'snapshot');
  current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
  assert.equal(f.client.snapshot().snapshot.revision,2);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('a new QAM opening does not wait for a probe on a retired binding',async()=>{
 for(const revoked of [false,true]){
  const f=fixture();
  try{
   const old=f.connect();old.readyState=1;
   const first=f.client.checkConnectionOnOpen(),oldRequest=old.sent.at(-1);
   assert(oldRequest.probeId);assert.equal(await f.client.checkConnectionOnOpen(),false);
   const before=old.sent.length,runId=f.bootstrap.runId;
   f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'NEW-BINDING',...(revoked?{revoked:true}:{})};
   const second=f.client.checkConnectionOnOpen();
   assert.equal(old.closed,true,'A new opening must retire the old probe without waiting for its timeout');
   assert.equal(old.sent.length,before);assert.equal(f.sockets.length,revoked?1:2);
   assert.equal(await first,true);
   if(revoked){assert.equal(await second,false);assert.equal(f.client.connectionVerified(runId),false);}
   else{
    const active=f.sockets[1];active.readyState=1;active.emit('open');
    assert.equal(active.sent.length,1);const request=active.sent[0];
    assert(request.probeId);assert.notEqual(request.probeId,oldRequest.probeId);
    const response=(peer,probeId)=>peer.emit('message',{type:'snapshot',runId,probeId,
     snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
    response(old,oldRequest.probeId);assert.equal(f.client.connectionVerified(runId),false);
    response(active,request.probeId);assert.equal(await second,true);
    assert.equal(f.client.connectionVerified(runId),true);
    f.client.bootstrapChanged();assert.equal(f.sockets.length,2);
   }
   assert.equal(f.timers.size,0);
   assert(f.sockets.flatMap(s=>s.sent).every(m=>m.command==='snapshot'));
  }finally{f.client.dispose();}
 }
});
await check('opening a hidden sidebar reconciles a silently replaced binding or OFF',()=>{
 for(const revoked of [false,true]){
  const f=fixture();
  try{
   f.client.setPassiveVisible(true);
   const old=f.sockets[0];old.emit('open');
   const before=old.sent.length;
   assert.equal(f.timers.size,0,'A healthy hidden transport does not poll');
   f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'NEW-BINDING',...(revoked?{revoked:true}:{})};
   f.client.setVisible(true);
   assert.equal(old.sent.length,before,'Do not send demand to the old peer');
   assert.equal(old.closed,true,'Reopening must retire the old peer without a bootstrap event');
   assert.equal(f.sockets.length,revoked?1:2);
   if(!revoked){
    const current=f.sockets[1];current.emit('open');
    assert.deepEqual(current.sent.map(m=>[m.command,m.requestSource]),[['snapshot','socket-open']]);
    current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
    assert.equal(f.client.snapshot().snapshot.revision,2);
    f.client.bootstrapChanged();assert.equal(f.sockets.length,2,'Late notification must not duplicate transport');
   }
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check('an old snapshot deadline follows a published binding instead of reporting an outage',()=>{
 const f=fixture();
 try{
  const disconnects=[];f.client.deps.transportDisconnected=facts=>disconnects.push(facts.source);
  f.client.setPassiveVisible(true);const old=f.sockets[0];old.emit('open');
  f.client.setVisible(true);assert.equal(old.sent.at(-1).command,'snapshot');
  assert.equal(f.timers.size,1);
  f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};
  f.fireDelay(15000);
  assert.deepEqual(disconnects,['bootstrap-changed'],'A known successor is not a snapshot outage');
  assert.equal(old.closed,true);assert.equal(old.closeCode,undefined);assert.equal(f.sockets.length,2);
  f.client.bootstrapChanged();assert.equal(f.sockets.length,2,'A late event must not replace the successor');
  const current=f.sockets.at(-1);current.emit('open');
  current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
  assert.equal(f.client.snapshot().snapshot.revision,2);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('second mutation cannot overlap first',async()=>{const f=fixture();const s=f.connect();const p=f.client.mutate('fan.setPreset',{preset:'soft'});await assert.rejects(f.client.mutate('fan.setPreset',{preset:'aggressive'}),/当前不可操作/);const req=s.sent.at(-1);s.emit('message',{type:'reply',runId:'run-1',id:req.id,ok:true});await p;f.client.dispose();});
await check(actionTimeoutCase,async()=>{const f=fixture();const s=f.connect();const p=f.client.mutate('fan.setEnabled',{enabled:false});f.fireDelay(4000);await assert.rejects(p,/未确认/);assert.equal(s.sent.filter(m=>m.command==='fan.setEnabled').length,1);assert.equal(s.sent.at(-1).command,'snapshot');assert.equal(s.sent.at(-1).requestSource,'operation-timeout');assert.equal(f.client.snapshot().snapshot,null);assert.equal(f.client.snapshot().busy,false);f.client.dispose();});
await check('write receipts respect command deadlines before delayed timer delivery',async()=>{
 for(const [command,limit] of [['fan.setEnabled',4000],['monitor.setEnabled',30000]])for(const offset of [-1,0]){
  let now=100;
  const f=fixture({now:()=>now}),s=f.connect();
  try{
   if(command==='monitor.setEnabled')s.emit('message',{type:'snapshot',runId:f.bootstrap.runId,
    snapshot:{...f.snapshot(2),monitor:{enabled:true},actions:{monitor:true,game:false,fan:false}}});
   const result=f.client.mutate(command,{enabled:false});
   const {id}=s.sent.at(-1);assert.equal(s.sent.at(-1).command,command);
   const [timer]=f.timers.values();assert.equal(timer.delay,limit);
   const reply={type:'reply',runId:f.bootstrap.runId,id,ok:true,result:{saved:true,applied:true}};
   now+=limit+offset;s.emit('message',reply);
   if(offset===0){
    await assert.rejects(result,/未确认/);
    assert.equal(f.client.snapshot().snapshot,null);
    s.emit('message',reply);timer.action();
    assert.equal(s.sent.filter(m=>m.requestSource==='operation-timeout').length,1);
    s.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(3)});
    assert.equal(f.client.snapshot().snapshot.revision,3);
   }else{
    assert.deepEqual({...await result},reply.result);
    timer.action();assert.equal(s.sent.some(m=>m.requestSource==='operation-timeout'),false);
   }
   assert.equal(s.sent.filter(m=>m.command===command).length,1);
   assert.equal(f.client.snapshot().busy,false);
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check(remoteCloseCase,async()=>{
 const f=fixture();
 try{
  const old=f.connect();
  const pending=f.client.mutate('fan.setEnabled',{enabled:false});
  const write=old.sent.at(-1);assert.equal(write.command,'fan.setEnabled');
  old.readyState=3;old.closed=true;old.emit('close');
  await assert.rejects(pending,/中断/);
  assert.equal(f.client.snapshot().connected,false);
  assert.equal(f.client.snapshot().snapshot,null);
  assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
  old.emit('error');old.emit('close');
  assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
  f.fireDelay(250);
  assert.equal(f.sockets.length,2);
  const next=f.sockets.at(-1);next.readyState=1;next.emit('open');
  assert.deepEqual(next.sent.map(packet=>packet.command),['snapshot']);
  next.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
  assert.equal(f.client.connectionReady(f.bootstrap.runId),true);
  old.emit('message',{type:'reply',runId:f.bootstrap.runId,id:write.id,ok:true});
  old.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(999)});
  old.emit('close');old.emit('error');
  assert.equal(f.client.snapshot().snapshot.revision,2);
  assert.equal(f.client.snapshot().busy,false);
  assert.equal(next.closed,false);
  assert.equal(f.sockets.length,2);
  assert.equal(f.timers.size,0);
  assert.equal(f.sockets.flatMap(s=>s.sent).filter(p=>p.command==='fan.setEnabled').length,1);
 }finally{f.client.dispose();}
 assert.equal(f.timers.size,0);
});
await check('a retired snapshot deadline cannot close a reopened sidebar transport',()=>{
 const f=fixture();
 try{
  f.bootstrap.hudProtocol=1;
  const socket=f.connect();socket.readyState=1;
  f.client.setPassiveDemand('hud',true);
  f.client.setVisible(false);
  f.client.setVisible(true);
  const oldDeadline=f.client.snapshotDeadline;
  const late=f.timers.get(oldDeadline?.timer);
  assert.equal(late?.delay,15000);
  f.client.setVisible(false);
  assert.equal(f.timers.has(oldDeadline.timer),false);
  f.client.setVisible(true);
  const current=f.client.snapshotDeadline;
  assert.ok(current);
  assert.notEqual(current,oldDeadline);
  const sent=socket.sent.length;
  late.action();
  assert.equal(socket.closed,false);
  assert.equal(f.sockets.length,1);
  assert.equal(socket.sent.length,sent);
  assert.deepEqual([...f.timers.keys()],[current.timer]);
  socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
  assert.equal(f.client.snapshot().snapshot.revision,2);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('snapshot expiry is enforced when its timer callback is delayed',()=>{
 for(const elapsed of [14999,15000]){
  let now=0;
  const f=fixture({now:()=>now});
  try{
   f.bootstrap.hudProtocol=1;
   const socket=f.connect();socket.readyState=1;
   f.client.setPassiveDemand('hud',true);
   f.client.setVisible(false);f.client.setVisible(true);
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[15000]);
   now=elapsed;
   socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
   if(elapsed<15000){
    assert.equal(f.client.snapshot().snapshot.revision,2);
    assert.equal(socket.closed,false);
   }else{
    assert.equal(f.client.snapshot().snapshot,null);
    assert.equal(socket.closeCode,4001);
    assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
    f.fireDelay(250);
    const next=f.sockets.at(-1);assert.notEqual(next,socket);
    next.readyState=1;next.emit('open');
    assert.deepEqual(next.sent.map(p=>p.command),['snapshot']);
    next.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(3)});
    assert.equal(f.client.snapshot().snapshot.revision,3);
   }
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check('silent first connection has finite deadline and reconnect',()=>{const f=fixture();f.client.setVisible(true);f.fireDelay(10000);assert.equal(f.sockets[0].closed,true);f.fireDelay(250);assert.equal(f.sockets.length,2);f.client.dispose();});
await check('first connection enforces its deadline before delayed timer delivery',()=>{
 for(const boundary of ['passive-open','first-snapshot'])for(const elapsed of [9999,10000]){
  let now=0;
  const f=fixture({now:()=>now});
  try{
   f.bootstrap.hudProtocol=1;
   if(boundary==='passive-open')f.client.setPassiveDemand('hud',true);else f.client.setVisible(true);
   const socket=f.sockets[0], timer=[...f.timers.values()][0];
   assert.equal(timer.delay,10000);
   socket.readyState=1;
   if(boundary==='first-snapshot')socket.emit('open');
   now=elapsed;
   if(boundary==='passive-open')socket.emit('open');
   else socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
   assert.equal(f.client.snapshot().connected,elapsed<10000);
   assert.equal(socket.closed,elapsed===10000);
   timer.action();
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),elapsed<10000?[]:[250]);
   if(elapsed===10000){
    f.fireDelay(250);
    const next=f.sockets.at(-1);assert.notEqual(next,socket);
    next.readyState=1;next.emit('open');
    if(boundary==='first-snapshot')next.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(3)});
    assert.equal(f.client.connectionReady(f.bootstrap.runId),true);
    assert.equal(f.timers.size,0);
   }
  }finally{f.client.dispose();}
 }
});
await check(outageBackoffCase,async()=>{const f=fixture();f.client.setVisible(true);for(const delay of [250,1000,3000,10000,30000,30000]){f.sockets.at(-1).close();f.fireDelay(delay);}assert.equal(f.sockets.length,7);const s=f.sockets.at(-1);s.emit('open');s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot()});assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);f.client.dispose();
 const rows=[];
 for(const entry of ['sidebar','qam','visible-qam']){
  const shared=fixture(),{client,sockets,timers,fireDelay}=shared;
  try{
   shared.bootstrap.hudProtocol=shared.bootstrap.wallpaperProtocol=1;
   const old=shared.connect();
   for(const consumer of ['connection','hud','wallpaper'])client.setPassiveDemand(consumer,true);
   const write=client.mutate('fan.setEnabled',{enabled:false}).then(()=>null,error=>error);
   old.close();assert.match((await write)?.message??'',/中断/);
   client.setVisible(false);
   for(const delay of [250,1000,3000,10000]){fireDelay(delay);sockets.at(-1).close();}
   const [retry]=timers.keys(),start=sockets.length;assert.equal(timers.get(retry)?.delay,30000);
   for(let n=0;n<8;n++){
    const previous=sockets.length;
    if(entry!=='qam')client.setVisible(true);
    const check=entry!=='sidebar'?client.checkConnectionOnOpen():null;
    if(sockets.length>previous)sockets.at(-1).close();
    if(check)await check;
    if(entry==='sidebar')client.setVisible(false);
   }
   const row={entry,extraSockets:sockets.length-start,retainedRetry:timers.has(retry),retryDelays:[...timers.values()].map(t=>t.delay)};
   rows.push(row);visibleReconnectRows.push(row);
   if(row.extraSockets!==0||!row.retainedRetry)continue; // Capture both old paths before asserting.
   if(entry==='sidebar')client.setVisible(true);
   fireDelay(30000);
   const next=sockets.at(-1);next.readyState=1;next.emit('open');
   const reads=next.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false);assert.equal(reads.length,1);
   if(entry!=='sidebar')assert.equal(typeof reads[0].probeId,'string','Reconnect obtains a native proof regardless of sidebar visibility');
   next.emit('message',{type:'snapshot',runId:'run-1',probeId:reads[0].probeId,snapshot:{...shared.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(client.connectionVerified('run-1'),true);assert.equal(sockets.length,start+1);assert.equal(timers.size,0);
   assert.equal(sockets.flatMap(peer=>peer.sent).filter(p=>p.command==='fan.setEnabled').length,1);
   row.recovered=true;row.recoverySnapshotReads=reads.length;
  }finally{client.dispose();assert.equal(timers.size,0);assert.ok(sockets.every(peer=>peer.closed));}
 }
 for(const row of rows){assert.equal(row.extraSockets,0,row.entry);assert.equal(row.retainedRetry,true,row.entry);assert.deepEqual(row.retryDelays,[30000],row.entry);assert.equal(row.recovered,true,row.entry);}
});
await check('a queued opening cannot follow a silently replaced or revoked retry binding',async()=>{
 for(const revoked of [false,true]){
  const f=fixture(),s=f.connect();
  try{
   f.client.setPassiveDemand('connection',true);s.close();
   assert.equal(await f.client.checkConnectionOnOpen(),false);
   f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,...(revoked?{revoked:true}:{token:'ROTATED-TEST-TOKEN'})};
   f.fireDelay(250);
   assert.equal(f.sockets.length,revoked?1:2);
   if(!revoked){
    const next=f.sockets.at(-1);next.readyState=1;next.emit('open');
    assert.equal(next.sent.length,1);assert.equal(next.sent[0].probeId,undefined);
    next.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
    assert.equal(f.client.connectionVerified('run-1'),true);
   }
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check('hide cancels queued reconnect',()=>{const f=fixture();const s=f.connect();s.close();f.client.setVisible(false);assert.equal(f.timers.size,0);assert.equal(f.sockets.length,1);});
await check('power not ready rejects changes without send',async()=>{const f=fixture();const s=f.connect();const snap=f.snapshot(2);snap.ready=false;s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});await assert.rejects(f.client.mutate('fan.setEnabled',{enabled:true}),/当前不可操作/);assert.equal(s.sent.length,1);f.client.dispose();});
await check('fan requests do not include game identity',async()=>{
 const f=fixture(),s=f.connect();
 const p=f.client.mutate('fan.setPreset',{preset:'soft'});const req=s.sent.at(-1);
 assert.equal(req.identity,undefined);s.emit('message',{type:'reply',runId:'run-1',id:req.id,ok:true});await p;
 const initial=f.snapshot(2),seen=[];
 initial.ready=false;initial.actions={fan:true,game:false};initial.fan.canToggle=true;
 const send=()=>s.emit('message',{type:'snapshot',runId:'run-1',snapshot:initial});
 const stopFirst=f.client.subscribeFanIntent(({snapshot})=>{
  if(snapshot?.actions){snapshot.actions.fan=false;snapshot.fan.choices[0].disabled=true;snapshot.game.identity='other';}
 },()=>true);
 const stopSecond=f.client.subscribeFanIntent(state=>seen.push(state),()=>true);
 try{
  send();
  const current=seen.at(-1).snapshot;
  assert.equal(current.actions.fan,true);
  assert.equal(current.fan.choices[0].disabled,undefined);
  assert.equal(current.game.identity,initial.game.identity);
  assert.deepEqual(Object.keys(current.game),['identity']);
  assert.deepEqual(Object.keys(current).sort(),['actions','fan','game','generation','revision','runId']);
  const direct=f.client.fanIntentState();direct.snapshot.fan.preset='changed';
  assert.equal(f.client.snapshot().snapshot.fan.preset,'soft');
  const write=f.client.mutate('fan.setChoice',{choice:'soft'},current),request=s.sent.at(-1);
  assert.equal(request.command,'fan.setChoice');assert.equal(request.identity,undefined);
  assert.equal(seen.at(-1).busy,true);
  s.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true});await write;
  assert.equal(seen.at(-1).busy,false);
  stopSecond();const count=seen.length;
  initial.revision++;send();assert.equal(seen.length,count);
 }finally{stopFirst();stopSecond();f.client.dispose();assert.equal(f.timers.size,0);}
});
await check(lateBootstrapCase,async()=>{const f=fixture({boot:false});f.client.setVisible(true);assert.equal(f.sockets.length,0);assert.equal(f.timers.size,1);const late=[...f.timers.values()][0].action;f.makeBootstrapAvailable();f.client.bootstrapChanged();assert.equal(f.sockets.length,1);assert.equal(f.timers.size,1);late();assert.equal(f.sockets.length,1);const socket=f.sockets[0];socket.emit('open');socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot()});assert.equal(f.timers.size,0);f.client.dispose();
 for(const entry of ['sidebar','qam'])for(const edge of ['new-run','revoked']){
  const shared=fixture(),{client,sockets,timers,nativeWindow,bootstrap}=shared;
  try{
   const old=shared.connect();client.setPassiveDemand('connection',true);client.setVisible(false);old.close();
   assert.equal(timers.size,1);const [[retry,queued]]=timers;
   const current={...bootstrap,...(edge==='new-run'?{runId:'run-2',token:'REPLACEMENT-TEST',endpoint:'ws://127.0.0.1:12346/mirror'}:{revoked:true})};
   nativeWindow.__YMCC_DECKY_MIRROR__=current; // Deliberately omit the native change event.
   if(entry==='sidebar')client.setVisible(true);else await client.checkConnectionOnOpen();
   assert.equal(timers.has(retry),false,`${entry}: ${edge} must retire the old retry`);
   queued.action();
   if(edge==='new-run'){
    assert.equal(sockets.length,2);const next=sockets.at(-1);assert.ok(next.url.startsWith(current.endpoint+'?'));
    next.readyState=1;next.emit('open');const read=next.sent.at(-1);
    assert.equal(read.runId,current.runId);
    if(entry==='qam')assert.equal(typeof read.probeId,'string');
    next.emit('message',{type:'snapshot',runId:current.runId,probeId:read.probeId,snapshot:{...shared.snapshot(2),runId:current.runId,provenance:{kind:'ymcc-native',pid:123}}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(client.connectionVerified(current.runId),true);
   }else{assert.equal(sockets.length,1);assert.equal(client.snapshot().connected,false);}
   assert.equal(timers.size,0);
   visibleReconnectRows.push({entry,bindingEdge:edge,oldRetryRetired:true,verified:client.connectionVerified(current.runId),socketCount:sockets.length});
  }finally{client.dispose();assert.equal(timers.size,0);assert.ok(sockets.every(peer=>peer.closed));}
 }
});
await check('same native binding event cannot duplicate live connection',()=>{const f=fixture();f.connect();f.client.bootstrapChanged();assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);f.client.dispose();});
await check('new native run cancels old mutation, never replays into new host',async()=>{const f=fixture();const old=f.connect();const mutation=f.client.mutate('fan.setEnabled',{enabled:true});f.bootstrap.runId='run-2';f.bootstrap.token='NEW-TEST-TOKEN';f.client.bootstrapChanged();await assert.rejects(mutation,/连接已结束/);assert.equal(old.closed,true);assert.equal(f.sockets.length,2);f.sockets[1].emit('open');assert.equal(f.sockets[1].sent.length,1);assert.equal(f.sockets[1].sent[0].command,'snapshot');assert.equal(f.sockets[1].sent[0].runId,'run-2');f.client.dispose();});
await check('hidden bootstrap event starts zero sockets',()=>{const f=fixture();f.client.bootstrapChanged();assert.equal(f.sockets.length,0);assert.equal(f.timers.size,0);f.client.dispose();});
await check('late message from closed socket cannot restore connected state',()=>{const f=fixture();const old=f.connect();old.close();old.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(50)});assert.equal(f.client.snapshot().connected,false);assert.equal(f.client.snapshot().snapshot,null);f.client.dispose();});
await check('connection owns immutable bootstrap identity, not mutable global object',()=>{const f=fixture();const old=f.connect();f.bootstrap.runId='changed-without-event';old.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(2)});assert.equal(f.client.snapshot().snapshot.runId,'run-1');f.client.dispose();});
await check('port zero and out-of-range bootstrap are rejected',()=>{for(const port of [0,65536,99999])verifyRejectedVisibleBinding(`ws://127.0.0.1:${port}/mirror`);});
await check('Steam runtime ID getter runs once per demand, not per render or timer',()=>{let calls=0;const f=fixture({steam:()=>{calls++;return {availability:'observed',appId:'480',runningCount:1};}});const socket=f.connect();assert.equal(calls,1);assert.equal(socket.sent[0].steam.appId,'480');assert.equal(f.timers.size,0);f.client.setVisible(true);assert.equal(calls,1);f.client.dispose();});
await check('Steam runtime getter failure cannot prevent Fan snapshot connection',()=>{const f=fixture({steam:()=>{throw new Error('Steam API changed');}});const socket=f.connect();assert.equal(socket.sent[0].steam.availability,'unavailable');assert.equal(f.client.snapshot().connected,true);f.client.dispose();});
await check('an outer snapshot cannot borrow a new QAM nonce from the Steam getter',async()=>{
 let reenter=false,opening;
 const f=fixture({steam:()=>{
  if(!reenter)return {availability:'observed',appId:'480',runningCount:1};
  reenter=false;opening=f.client.checkConnectionOnOpen();
  return {availability:'observed',appId:'481',runningCount:1};
 }});
 try{
  f.client.setPassiveDemand('hud',true);
  const s=f.connect();s.readyState=1;f.client.setVisible(false);
  const start=s.sent.length;
  reenter=true;f.client.setVisible(true);
  const requests=s.sent.slice(start);assert.equal(requests.length,1);
  const [request]=requests;assert(request.probeId);assert.equal(request.steam.appId,'480');
  assert.equal(request.requestSource,'connection-probe');
  s.emit('message',{type:'snapshot',runId:'run-1',probeId:request.probeId,
   snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(await opening,true);assert.equal(f.client.connectionVerified('run-1'),true);
  assert.equal(f.timers.size,0);assert.equal(s.sent.length,start+1);
 }finally{f.client.dispose();if(opening)await opening;}
});
await check('hiding from the Steam getter cannot restart paused snapshot demand',()=>{for(const reopen of [false,true]){
 let hide=false;
 const f=fixture({steam:()=>{
  if(!hide)return {availability:'observed',appId:'480',runningCount:1};
  hide=false;f.client.setVisible(false);
  if(reopen)f.client.setVisible(true);
  return {availability:'observed',appId:'481',runningCount:1};
 }});
 try{
  f.client.setPassiveDemand('hud',true);
  const socket=f.connect();socket.readyState=1;
  f.client.setVisible(false);
  const start=socket.sent.length;
  hide=true;f.client.setVisible(true);
  assert.equal(f.client.snapshot().snapshot,null);
  if(!reopen){
   assert.deepEqual(socket.sent.slice(start).map(m=>[m.command,m.subscribe!==false]),[['snapshot',false]]);
   assert.equal(f.timers.size,0);
   f.client.setVisible(true);
  }
  assert.equal(f.sockets.length,1);
  assert.deepEqual(socket.sent.slice(start).map(m=>[m.command,m.subscribe!==false,m.steam?.appId]),[['snapshot',false,undefined],['snapshot',true,'480']]);
  assert.equal(f.timers.size,1);
  socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(2)});
  assert.equal(f.client.snapshot().snapshot.revision,2);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
}});
await check('slider accepts only the exact rendered snapshot',async()=>{const f=fixture(),s=f.connect(),expected=f.client.snapshot().snapshot;const p=f.client.mutate('fan.setPreset',{preset:'soft'},expected);const req=s.sent.at(-1);s.emit('message',{type:'reply',runId:'run-1',id:req.id,ok:true});await p;f.client.dispose();});
await check('slider rendered revision change rejects before sending any mutation',async()=>{const f=fixture(),s=f.connect(),expected=f.client.snapshot().snapshot;s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(2)});await assert.rejects(f.client.mutate('fan.setPreset',{preset:'soft'},expected),/快照已变化/);assert.equal(s.sent.length,1);f.client.dispose();});
await check(tdpReceiptCase,async()=>{
 const record=[];
 for(const mode of ['write-ack','saved-unconfirmed','owner-unconfirmed','unknown-receipt','reply-timeout','transport-ended','non-tdp','before-send','sink-throws','regressed-clock']){
  let clock=100;const f=fixture({now:()=>clock}),s=f.connect(),snap=f.snapshot(2),rows=[];
  try{
   snap.actions={fan:true,game:true,performance:true};
   snap.performance={version:1,side:'ac',scope:'global',mode:'auto',sourceRevision:'source',enabled:true,controls:[
    {key:'tdp',label:'TDP',kind:'slider',enabled:true,value:20,min:5,max:30,step:1},
    {key:'bias',label:'Bias',kind:'slider',enabled:true,value:50,min:0,max:100,step:5}]};
   s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});
   if(mode==='write-ack'){
    const isolated=[];
    const subscribe=()=>f.client.subscribePerformanceIntent(view=>isolated.push(view),()=>true);
    const first=subscribe(),second=subscribe();
    try{
     const direct=f.client.performanceIntentSnapshot();
     const readA=f.client.createPerformanceQueueReader(),readB=f.client.createPerformanceQueueReader();
     const viewA=readA(),viewB=readB();
     assert.equal(viewA,readA(),'one queue can reuse its own input for the same publication');
     assert.notEqual(viewA.performance,viewB.performance,'a second queue has independent controls');
     viewA.performance.controls[0].max=0;
     assert.equal(readB().performance.controls[0].max,30);
     assert.equal(f.client.detachedPerformanceViews,true);
     assert.equal(isolated.length,2);
     for(const view of [direct,...isolated]){
      assert.equal(view.game.identity,snap.game.identity);
      assert.equal(view.actions.performance,true);
      assert.equal(view.performance.controls[0].max,30);
      view.game.identity='retired';
      view.actions.performance=false;
      view.performance.controls[0].max=1;
     }
     const live=f.client.snapshot().snapshot;
     assert.equal(live.game.identity,snap.game.identity);
     assert.equal(live.actions.performance,true);
     assert.equal(live.performance.controls[0].max,30);
     assert.equal(f.client.performanceIntentSnapshot().performance.controls[0].max,30);
     const replacement=structuredClone(snap);
     replacement.actions.performance=false;
     replacement.performance.controls[0].max=27;
     s.emit('message',{type:'snapshot',runId:'run-1',snapshot:replacement});
     for(const read of [readA,readB]){
      assert.equal(read().actions.performance,false,'same revision publication withdraws permission');
      assert.equal(read().performance.controls[0].max,27);
     }
     s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});
     assert.equal(readA().performance.controls[0].max,30);
    }finally{first();second();}
   }
   f.client.deps.tdpActionSettled=value=>{rows.push(JSON.parse(JSON.stringify(value)));if(mode==='sink-throws')throw Error('diagnostic failure');};
   const expected=f.client.snapshot().snapshot;
   if(mode==='before-send')expected.revision--;
   const sendAt=mode==='regressed-clock'?90:450;
   clock=sendAt;
   const pending=f.client.mutate('performance.setControls',{patch:mode==='non-tdp'?{bias:55}:{tdp:25}},expected);
   const request=s.sent.at(-1),sentBefore=s.sent.filter(x=>x.command==='performance.setControls').length;
   const reply=(id=request.id)=>s.emit('message',{type:'reply',runId:'run-1',id,ok:mode!=='owner-unconfirmed',error:mode==='owner-unconfirmed'?'owner state uncertain':undefined,
     result:mode==='saved-unconfirmed'?{saved:true,applied:false,pending:true}:mode==='unknown-receipt'?{saved:true,applied:'yes',pending:false}:{saved:true,applied:true,pending:false}});
   if(mode==='before-send'){await assert.rejects(pending);assert.equal(sentBefore,0);}
   else{
    assert.equal(sentBefore,1);reply('foreign-reply');assert.deepEqual(rows,[]);assert.equal(f.client.snapshot().busy,true);
    clock=sendAt+(mode==='reply-timeout'?15000:25);
    if(mode==='reply-timeout')f.fireDelay(15000);
    else if(mode==='transport-ended')s.close();else reply();
    if(['reply-timeout','owner-unconfirmed','transport-ended'].includes(mode))await assert.rejects(pending);else await pending;
    reply(); // Delayed or duplicate reply cannot create another terminal record.
   }
   const outcome=['sink-throws','regressed-clock'].includes(mode)?'write-ack':mode,expectedRows=['non-tdp','before-send'].includes(mode)?[]:[{generation:1,elapsedMs:clock-sendAt,outcome,connectedAgeAtSendMs:mode==='regressed-clock'?null:350}];
   tdpReceiptObservations.push({mode,sentBefore,rows});
   assert.deepEqual(rows,expectedRows,'one scoped TDP outcome for '+mode);
   assert.equal(s.sent.filter(x=>x.command==='performance.setControls').length,sentBefore);
   assert.equal(f.client.snapshot().busy,false);
  }finally{f.client.dispose();}
  assert.equal(f.timers.size,0);
 }
 for(const [revision,ok] of [[11,true],[11,false],[10,true]]){
  const f=fixture(),socket=f.connect(),snapshot=f.snapshot(2),settlements=[];
  try{
   snapshot.actions={fan:true,game:true,performance:true};
   snapshot.performance={version:1,side:'ac',scope:'global',mode:'auto',sourceRevision:'source',enabled:true,controls:[
    {key:'tdp',label:'TDP',kind:'slider',enabled:true,value:20,min:5,max:30,step:1}]};
   snapshot.performancePowerRevision=10;
   socket.emit('message',{type:'snapshot',runId:snapshot.runId,snapshot});
   f.client.deps.tdpActionSettled=row=>settlements.push(row.outcome);
   const pending=f.client.mutate('performance.setControls',{patch:{tdp:25}});
   const rejected=ok?null:assert.rejects(pending,/old failure/);
   const id=socket.sent.at(-1).id;
   socket.emit('message',{type:'snapshot',runId:snapshot.runId,snapshot:{...snapshot,revision:3,performancePowerRevision:revision,notice:'current view'}});
   socket.emit('message',{type:'reply',runId:snapshot.runId,id,ok,...(ok?{notice:'old success',result:{saved:true,applied:true,pending:false}}:{error:'old failure'})});
   if(ok)await pending;else await rejected;
   assert.equal(f.client.snapshot().notice,revision===10?'old success':'current view');
   assert.deepEqual(settlements,[ok?'write-ack':'owner-unconfirmed']);
   assert.equal(socket.sent.filter(row=>row.command==='performance.setControls').length,1);
  }finally{f.client.dispose();}
 }
 // A snapshot received on the same transport can already settle the new
 // generation's view even though the original write result is still unknown.
 for(const [mode,generation,ready,kind] of [
   ['new-native-ready',2,true,'ymcc-native'],['same-generation',1,true,'ymcc-native'],['new-same-generation-publication',1,true,'ymcc-native'],
   ['new-unconfirmed',2,true,'unconfirmed'],['new-native-not-ready',2,false,'ymcc-native']
 ]){
  const f=fixture(),s=f.connect(),snap=f.snapshot(2),rows=[];
  try{
   if(mode==='new-same-generation-publication')snap.performancePowerRevision=10;
   snap.actions={fan:true,game:true,performance:true};
   snap.performance={version:1,side:'ac',scope:'global',mode:'auto',sourceRevision:'source',enabled:true,controls:[
    {key:'tdp',label:'TDP',kind:'slider',enabled:true,value:20,min:5,max:30,step:1}]};
   s.emit('message',{type:'snapshot',runId:snap.runId,snapshot:snap});
   f.client.deps.tdpActionSettled=value=>rows.push(JSON.parse(JSON.stringify(value)));
   const pending=f.client.mutate('performance.setControls',{patch:{tdp:25}}),id=s.sent.at(-1).id;
   const next={...snap,revision:3,generation,ready,...(mode==='new-same-generation-publication'?{performancePowerRevision:11}:{}),provenance:kind==='ymcc-native'?{kind,pid:123}:{kind},notice:'current generation'};
   s.emit('message',{type:'snapshot',runId:snap.runId,snapshot:next});
   assert.equal(f.client.snapshot().snapshot?.revision,3);
   const reads=()=>s.sent.filter(x=>x.command==='snapshot').length;
   const before=reads();
   f.fireDelay(15000);
   await assert.rejects(pending,/未确认/);
   s.emit('message',{type:'reply',runId:snap.runId,id,ok:true,result:{saved:true,applied:true,pending:false}});
   const state=f.client.snapshot(),readDelta=reads()-before,sentBefore=s.sent.filter(x=>x.command==='performance.setControls').length;
   tdpReceiptObservations.push({mode,sentBefore,rows,readDelta,retainedRevision:state.snapshot?.revision??null,notice:state.notice,deadlines:f.timers.size});
   assert.equal(sentBefore,1,'timed out action is never replayed');
   assert.deepEqual(rows.map(({generation,outcome})=>({generation,outcome})),[{generation:1,outcome:'reply-timeout'}]);
   assert.equal(state.busy,false);assert.equal(s.closed,false);
   if(mode==='new-native-ready'||mode==='new-same-generation-publication'){
    assert.equal(state.snapshot?.revision,3,'old timeout must keep the verified newer Ready snapshot');
    assert.equal(state.notice,next.notice);assert.equal(readDelta,0);assert.equal(f.timers.size,0);
   }else{
    assert.equal(state.snapshot,null);assert.equal(readDelta,1);assert.equal(s.sent.at(-1).requestSource,'operation-timeout');assert.equal(f.timers.size,1);
   }
  }finally{f.client.dispose();}
  assert.equal(f.timers.size,0);
 }
 const wire=clientDeclaration.initializer.arguments[0].properties.find(node=>node.name?.getText(entryTree)==='tdpActionSettled');
 assert(wire&&ts.isPropertyAssignment(wire)&&ts.isArrowFunction(wire.initializer),'actual plugin entry must wire TDP diagnostic');
 const consoleRows=[],log=vm.runInNewContext('('+wire.initializer.getText(entryTree)+')',{window:{console:{info:line=>consoleRows.push(line)}}});
 log({generation:1,elapsedMs:25,outcome:'write-ack',connectedAgeAtSendMs:350});
 record.push('[YMCC:DeckyClient] '+JSON.stringify({schema:1,stage:'tdp-action-settled',generation:1,elapsedMs:25,outcome:'write-ack',connectedAgeAtSendMs:350}));
 assert.deepEqual(consoleRows,record);
});
await check('slider game identity cannot migrate to a different foreground game',async()=>{const f=fixture(),s=f.connect(),expected=f.client.snapshot().snapshot;expected.game.identity='old-foreground';await assert.rejects(f.client.mutate('game.setField',{field:'corePolicyMode',value:'only-small'},expected),/快照已变化/);assert.equal(s.sent.length,1);f.client.dispose();});
await check('failed action notice survives confirmed unchanged-state snapshot without retrying',async()=>{const f=fixture(),socket=f.connect();const pending=f.client.mutate('fan.setEnabled',{enabled:true}),id=socket.sent.at(-1).id;socket.emit('message',{type:'reply',runId:'run-1',id,ok:false,error:'owner launch denied'});await assert.rejects(pending,/denied/);socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(2)});assert.equal(f.client.snapshot().notice,'owner launch denied');assert.equal(socket.sent.filter(v=>v.command==='fan.setEnabled').length,1);const next=f.client.mutate('fan.setEnabled',{enabled:true}),nextId=socket.sent.at(-1).id;socket.emit('message',{type:'reply',runId:'run-1',id:nextId,ok:true});await next;socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(3)});assert.equal(f.client.snapshot().notice,'');f.client.dispose();});
await check('failed action notice cannot leak into another game or hidden/reopened session',async()=>{const f=fixture(),socket=f.connect();const pending=f.client.mutate('fan.setEnabled',{enabled:true}),id=socket.sent.at(-1).id;socket.emit('message',{type:'reply',runId:'run-1',id,ok:false,error:'old game error'});await assert.rejects(pending);const snap=f.snapshot(2);snap.game.identity='new-game';socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});assert.equal(f.client.snapshot().notice,'');f.client.setVisible(false);f.client.dispose();});
await check('monitor accepts one boolean intent without requiring a game or fan permission',async()=>{const f=fixture(),s=f.connect(),snap=f.snapshot(2);snap.game=null;snap.monitor={enabled:true};snap.actions={monitor:true,game:false,fan:false};s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const p=f.client.mutate('monitor.setEnabled',{enabled:false});const request=s.sent.at(-1);assert.equal(request.command,'monitor.setEnabled');assert.deepEqual(request.args,{enabled:false});assert.equal(request.identity,undefined);assert.ok([...f.timers.values()].some(timer=>timer.delay===30000));s.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:true,applied:true}});await p;assert.equal(f.timers.size,0);f.client.dispose();});
await check('monitor never sends without state/permission or with invented parameters',async()=>{for(const mode of ['state','permission','denied','args']){const f=fixture(),s=f.connect(),snap=f.snapshot(2);snap.monitor={enabled:true};snap.actions={monitor:true,fan:true,game:true};if(mode==='state')delete snap.monitor;if(mode==='permission')delete snap.actions;if(mode==='denied')snap.actions.monitor=false;s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const before=s.sent.length;await assert.rejects(f.client.mutate('monitor.setEnabled',mode==='args'?{enabled:false,output:'rtss'}:{enabled:false}));assert.equal(s.sent.length,before);assert.equal(f.timers.size,0);f.client.dispose();}});
await check('malformed monitor state/permission terminates the session safely',()=>{for(const mode of ['state','permission']){const f=fixture(),s=f.connect(),snap=f.snapshot(2);if(mode==='state')snap.monitor={enabled:'on'};else snap.actions={fan:true,game:true,monitor:'yes'};s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});assert.equal(s.closed,true);f.client.dispose();}});
await check('monitor timeout requests fresh state and never replays the intent',async()=>{const f=fixture(),s=f.connect(),snap=f.snapshot(2);snap.monitor={enabled:true};snap.actions={monitor:true,fan:false,game:false};s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const p=f.client.mutate('monitor.setEnabled',{enabled:false});f.fireDelay(30000);await assert.rejects(p,/未确认/);assert.equal(s.sent.filter(packet=>packet.command==='monitor.setEnabled').length,1);assert.equal(s.sent.at(-1).command,'snapshot');assert.equal(f.client.snapshot().snapshot,null);f.client.dispose();});
await check('a former game cannot replace current QAM notices or discard a fresh native card on settlement',async()=>{
 const results=[];
 for(const [command,args,timeout] of [
  ['game.setField',{field:'speedFactor',value:'2'},2000],
  ['game.setField',{field:'losslessScaling',value:'on'},18000],
  ['frame.setField',{field:'acCeiling',value:'60'},18000],
  ['performance.setControls',{patch:{tdp:25}},15000]
 ])for(const outcome of ['success','failure','timeout']){
  const f=fixture(),s=f.connect(),snap=f.snapshot(2);
  try{
   snap.provenance={kind:'ymcc-native',pid:123};
   snap.actions={fan:true,game:true,frames:true,performance:true};
   snap.performance={version:1,side:'ac',scope:'game',mode:'auto',sourceRevision:'src',enabled:true,controls:[
    {key:'tdp',label:'TDP',kind:'slider',enabled:true,value:20,min:5,max:30,step:1}]};
   const push=snapshot=>s.emit('message',{type:'snapshot',runId:snap.runId,snapshot});
   push(snap);
   const pending=f.client.mutate(command,args),id=s.sent.at(-1).id;
   const next={...snap,revision:3,notice:'second game',game:{...snap.game,identity:'app:481:pid102:birthB'}};
   push(next);
   const busy=f.client.snapshot(),before=s.sent.length;
   assert.equal(busy.busy,true);
   const settled=outcome==='success'?pending:assert.rejects(pending,outcome==='failure'?/first game failed/:/未确认/);
   if(outcome==='timeout')f.fireDelay(timeout);
   s.emit('message',{type:'reply',runId:snap.runId,id,ok:outcome!=='failure',error:'first game failed',notice:'first game applied',result:{saved:true,applied:true,pending:false}});
   await settled;
   const state=f.client.snapshot();
   assert.equal(state.busy,false);
   assert.equal(s.sent.filter(packet=>packet.command===command).length,1);
   results.push({action:args.field??'tdp',outcome,busyNotice:busy.notice,notice:state.notice,revision:state.snapshot?.revision,reads:s.sent.length-before,timers:f.timers.size});
  }finally{f.client.dispose();}
 }
 assert.deepEqual(results.filter(row=>row.busyNotice!=='second game'||row.notice!=='second game'||row.revision!==3||row.reads||row.timers),[]);
 for(const mode of ['unconfirmed','not-ready','same-revision','older-generation','same-game']){
  const f=fixture(),s=f.connect(),snap=f.snapshot(2);
  try{
   snap.generation=2;
   snap.provenance={kind:'ymcc-native',pid:123};
   const push=snapshot=>s.emit('message',{type:'snapshot',runId:snap.runId,snapshot});
   push(snap);
   const pending=f.client.mutate('game.setField',{field:'speedFactor',value:'2'});
   const next={...snap,revision:3,game:{...snap.game,identity:'other-game'}};
   if(mode==='unconfirmed')next.provenance={kind:'unconfirmed'};
   if(mode==='not-ready')next.ready=false;
   if(mode==='same-revision')next.revision=snap.revision;
   if(mode==='older-generation')next.generation=1;
   if(mode==='same-game')next.game=snap.game;
   push(next);
   f.fireDelay(2000);await assert.rejects(pending,/未确认/);
   assert.equal(f.client.snapshot().snapshot,null,mode);
   assert.equal(s.sent.filter(packet=>packet.requestSource==='operation-timeout').length,1,mode);
   assert.equal(s.sent.filter(packet=>packet.command==='game.setField').length,1,mode);
   assert.equal(f.timers.size,1,mode);
  }finally{f.client.dispose();}
 }
});
await check('QAM opening during a write is coalesced until settlement and never follows a retired connection',async()=>{
 for(const outcome of ['reply','timeout','close']){
  const f=fixture(),s=f.connect();s.readyState=1;
  const pending=f.client.mutate('fan.setEnabled',{enabled:false}).catch(error=>error),id=s.sent.at(-1).id;
  for(let i=0;i<30;i++)await f.client.checkConnectionOnOpen();
  assert.equal(s.sent.filter(m=>m.probeId).length,0);
  assert.equal(f.timers.size,1,'deferred opening has no timer');
  if(outcome==='reply')s.emit('message',{type:'reply',runId:'run-1',id,ok:true});
  if(outcome==='timeout')f.fireDelay(4000);
  if(outcome==='close')s.close();
  await pending;
  // A QAM opening already owns the refresh. Its correlated read also has
  // to be the only business read after a write timeout.
  const afterWrite=s.sent.slice(s.sent.findIndex(m=>m.id===id)+1);
  assert.deepEqual(afterWrite.map(m=>m.requestSource),outcome==='close'?[]:['connection-probe'],outcome);
  const probes=s.sent.filter(m=>m.probeId);
  assert.equal(probes.length,outcome==='close'?0:1);
  assert.equal(s.sent.filter(m=>m.command==='fan.setEnabled').length,1);
  if(probes.length)s.emit('message',{type:'snapshot',runId:'run-1',probeId:probes[0].probeId,snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  await Promise.resolve();f.client.dispose();assert.equal(f.timers.size,0);
 }
});
await check('a deferred opening stalled before send retains the expired write readback',async()=>{
 let now=0;
 const f=fixture({now:()=>now}),s=f.connect();s.readyState=1;
 try{
  const write=f.client.mutate('fan.setEnabled',{enabled:false}).catch(error=>error);
  const start=s.sent.length;
  let observations=0;
  f.client.deps.steam=()=>{if(++observations===1)now+=15000;return {availability:'unavailable'};};
  now=4000;
  await f.client.checkConnectionOnOpen();
  assert.match((await write).message,/未确认/);
  assert.deepEqual(s.sent.slice(start).map(m=>m.requestSource),['operation-timeout']);
  assert.equal(f.timers.size,1);
  s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
  assert.equal(f.client.snapshot().snapshot?.revision,2);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('a closing QAM stream can settle its dispatched write without publishing stale controls',async()=>{
 const f=fixture(),s=f.connect();s.readyState=1;
 try{
  const pending=f.client.mutate('fan.setEnabled',{enabled:false}).then(value=>value,error=>error);
  const write=s.sent.find(m=>m.command==='fan.setEnabled');assert(write);
  const view=f.client.snapshot().snapshot;
  s.readyState=2;
  s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(99)});
  assert.deepEqual(f.client.snapshot().snapshot,view);assert.equal(f.client.snapshot().busy,true);
  s.emit('message',{type:'reply',runId:'run-1',id:write.id,ok:true,result:{applied:true}});
  assert.equal((await pending).applied,true);assert.equal(f.client.snapshot().busy,false);
  s.emit('close');f.fireDelay(250);
  const next=f.sockets.at(-1);assert.notEqual(next,s);next.readyState=1;next.emit('open');
  assert.equal(f.sockets.flatMap(socket=>socket.sent).filter(m=>m.command==='fan.setEnabled').length,1);
 }finally{f.client.dispose();}
});
await check('QAM matches reordered unconfirmed copies only with the same readiness',async()=>{
 for(const copyReady of [true,false])for(const replyReady of [true,false]){
  const f=fixture(),s=f.connect();s.readyState=1;
  const emit=(revision,ready,native,probeId)=>s.emit('message',{type:'snapshot',runId:'run-1',probeId,
   snapshot:{...f.snapshot(revision),ready,provenance:native?{kind:'ymcc-native',pid:123}:{kind:'unconfirmed'}}});
  f.client.setPassiveDemand('connection',true);
  emit(1,false,false);f.client.setVisible(false);f.client.setVisible(true);
  const opening=f.client.checkConnectionOnOpen();
  try{
   const probe=f.client.probe,requests=s.sent.length;
   emit(2,copyReady,false);
   assert.equal(f.client.connectionVerified('run-1'),false);
   emit(3,true,true);
   assert.equal(f.client.probe,probe);
   emit(2,replyReady,false,probe.id);
   assert.equal(f.client.probe===null,copyReady===replyReady,'unconfirmed copy and tagged reply readiness');
   assert.equal(f.client.snapshot().snapshot.revision,3);
   if(copyReady!==replyReady){
    assert(f.timers.has(probe.timer));emit(4,true,true);
   }
   await opening;
   assert.equal(f.client.connectionVerified('run-1'),true);
   assert.equal(s.sent.length,requests);assert.equal(f.timers.size,0);
  }finally{f.client.dispose();await opening;}
 }
});
await check('a cached deferred copy cannot verify a reopened panel',async()=>{
 for(const revision of [8,9]){
  const f=fixture(),s=f.connect();s.readyState=1;
  const send=(n,ready,probeId)=>s.emit('message',{type:'snapshot',runId:'run-1',probeId,
   snapshot:{...f.snapshot(n),ready,provenance:ready?{kind:'ymcc-native',pid:123}:{kind:'unconfirmed'}}});
  f.client.setPassiveDemand('connection',true);
  send(8,false);f.client.setVisible(false);f.client.setVisible(true);
  const opening=f.client.checkConnectionOnOpen();
  try{
   const probe=f.client.probe,sent=s.sent.length;
   send(revision,false);
   assert.equal(f.client.snapshot().snapshot.revision,revision);
   send(10,true);send(revision,false,probe.id);
   assert.equal(f.client.probe===null,revision===9,'only a newly observed deferred revision can bridge reordered replies');
   if(revision===8){
    assert.equal(f.client.connectionVerified('run-1'),false);
    assert(f.timers.has(probe.timer));
    send(11,true);
   }
   await opening;
   assert.equal(f.client.connectionVerified('run-1'),true);
   assert.equal(s.sent.length,sent);assert.equal(f.timers.size,0);
  }finally{f.client.dispose();await opening;}
 }
});
await check('reopened QAM retains deferred probe correlation without restoring obsolete controls',async()=>{
 for(const nonce of ['current','foreign','absent']){
  const f=fixture(),s=f.connect();s.readyState=1;
  const send=(revision,provenance,probeId)=>s.emit('message',{type:'snapshot',runId:'run-1',probeId,
   snapshot:{...f.snapshot(revision),ready:provenance.kind==='ymcc-native',provenance}});
  const native={kind:'ymcc-native',pid:123};
  f.client.setPassiveDemand('connection',true);
  send(8,native);f.client.setVisible(false);f.client.setVisible(true);
  const opening=f.client.checkConnectionOnOpen();
  try{
   const probe=f.client.probe,deadline=f.client.snapshotDeadline,sent=s.sent.length;
   send(7,{kind:'unconfirmed'},nonce==='current'?probe.id:nonce==='foreign'?'probe:other:1':undefined);
   assert.equal(f.client.snapshot().snapshot,null);assert.equal(f.client.snapshotDeadline,deadline);
   assert.equal(f.client.probe,probe);
   send(7,native);assert.equal(f.client.snapshot().snapshot,null);
   send(9,native);
   assert.equal(f.client.probe===null,nonce==='current',nonce);
   if(nonce!=='current')send(9,native,probe.id);
   await opening;
   assert.equal(f.client.connectionVerified('run-1'),true);
   assert.equal(f.client.snapshot().snapshot.revision,9);
   assert.equal(s.sent.length,sent);assert.equal(f.timers.size,0);
  }finally{f.client.dispose();await opening;}
 }
});
await check('hidden QAM releases controls without forgetting the current socket revision',()=>{
 const f=fixture(),s=f.connect();s.readyState=1;
 const send=(socket,revision,identity)=>{
  const snapshot={...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}};
  snapshot.game.identity=identity;
  socket.emit('message',{type:'snapshot',runId:'run-1',snapshot});
 };
 try{
  f.client.setPassiveDemand('connection',true);
  send(s,8,'new');
  f.client.setVisible(false);assert.equal(f.client.snapshot().snapshot,null);
  f.client.setVisible(true);
  const deadline=f.client.snapshotDeadline;assert(deadline);
  send(s,7,'old');
  assert.equal(f.client.snapshot().snapshot,null,'late older controls stay retired after a reopen');
  assert.equal(f.client.snapshotDeadline,deadline);
  send(s,8,'new');
  assert.equal(f.client.snapshot().snapshot.game.identity,'new');
  assert.equal(f.client.snapshotDeadline,null);
  s.close();f.fireDelay(250);
  const next=f.sockets.at(-1);assert.notEqual(next,s);next.readyState=1;next.emit('open');
  send(next,1,'restart');
  assert.equal(f.client.snapshot().snapshot.game.identity,'restart');
 }finally{f.client.dispose();}
});
await check('QAM probe respects the existing panel read deadline before dispatch',async()=>{
 for(const edge of ['live','expired','during']){
  let now=100,observed=0;
  const f=fixture({now:()=>now}),socket=f.connect();socket.readyState=1;
  f.client.setPassiveDemand('connection',true);
  f.client.setVisible(false);f.client.setVisible(true);
  const view=f.client.snapshotDeadline;assert(view);
  const late=f.timers.get(view.timer),sent=socket.sent.length;
  now=view.expiresAt-(edge==='expired'?0:1);
  f.client.deps.steam=()=>{observed++;if(edge==='during')now++;return {availability:'unavailable'};};
  const opening=f.client.checkConnectionOnOpen();
  try{
   assert.equal(socket.sent.length-sent,Number(edge==='live'),edge);
   assert.equal(observed,Number(edge!=='expired'));
   if(edge==='live'){
    const {probeId}=socket.sent.at(-1);assert(probeId);
    socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
   }else assert.equal(socket.closeCode,4001);
   await opening;late.action();
   assert.equal(f.client.connectionVerified('run-1'),edge==='live');
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),edge==='live'?[]:[250]);
  }finally{f.client.dispose();await opening;}
 }
});
await check('Steam observation cannot dispatch an expired QAM probe',async()=>{
 for(const opening of [false,true])for(const stage of ['panel','steam'])for(const elapsed of [14999,15000,20000]){
  let now=100;
  const f=fixture({now:()=>now}),socket=f.connect();socket.readyState=1;
  const before=socket.sent.length;
  let observed=0;
  const off=f.client.subscribe(state=>{if(stage==='panel'&&state.connectionTest?.pending&&now===100)now+=elapsed;});
  f.client.deps.steam=()=>{observed++;if(stage==='steam')now+=elapsed;return {availability:'unavailable'};};
  const result=opening?f.client.checkConnectionOnOpen():f.client.testConnection().catch(e=>e);
  try{
   assert.equal(socket.sent.length-before,Number(elapsed<15000),'a delayed probe must not extend its own deadline');
   assert.equal(observed,Number(stage==='steam'||elapsed<15000),'expired setup skips Steam observation');
   if(elapsed<15000){
    const {probeId}=socket.sent.at(-1);assert(probeId);
    socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
   }
   assert.equal(f.client.probe,null);
   await result;
   assert.equal(f.client.connectionVerified('run-1'),elapsed<15000);
   assert.equal(f.timers.size,0);
   assert.equal(socket.closed,false);
   if(elapsed>=15000)assert.match(f.client.snapshot().connectionTest.notice,/15 秒/);
  }finally{off();f.client.dispose();await result;}
 }
});
await check('closing sockets cannot confirm a pending QAM opening',async()=>{
 for(const readyState of [2,3])for(const deferred of [false,true]){
  const f=fixture(),s=f.connect();s.readyState=1;
  const opening=f.client.checkConnectionOnOpen(),{probeId}=s.sent.at(-1);
  try{
   assert(probeId);
   if(deferred)s.emit('message',{type:'snapshot',runId:'run-1',probeId,
    snapshot:{...f.snapshot(2),ready:false,provenance:{kind:'unconfirmed'}}});
   s.readyState=readyState;
   const late={type:'snapshot',runId:'run-1',probeId:deferred?undefined:probeId,
    snapshot:{...f.snapshot(3),provenance:{kind:'ymcc-native',pid:123}}};
   s.emit('message',late);
   assert.equal(f.client.snapshot().connected,false,'dead transport cannot publish a connected view');
   assert.equal(f.client.snapshot().snapshot,null);
   assert.equal(await opening,true,'the opening was attempted');
   assert.equal(f.client.connectionVerified('run-1'),false);
   assert.equal(f.client.connectionChecking('run-1'),false);
   s.emit('message',late);s.emit('close');
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
   assert(s.sent.every(p=>p.command==='snapshot'));
  }finally{f.client.dispose();await opening;}
 }
});
await check('an older correlated deferred QAM reply still allows a fresh native follow-up',async()=>{
 for(const provenance of [undefined,{kind:'unconfirmed'}]){
  let now=100;
  const f=fixture({now:()=>now}),s=f.connect();s.readyState=1;
  let opening;
  try{
   opening=f.client.checkConnectionOnOpen();const {probeId}=s.sent.at(-1),probe=f.client.probe;
   const native={kind:'ymcc-native',pid:123};
   const send=(revision,proof,nonce,ready=true)=>s.emit('message',{type:'snapshot',runId:'run-1',probeId:nonce,
    snapshot:{...f.snapshot(revision),ready,provenance:proof}});
   const sent=s.sent.length;
   send(5,{kind:'unconfirmed'},undefined);
   send(4,provenance,probeId,!!provenance);
   assert.equal(f.client.snapshot().snapshot.revision,5);
   assert.equal(f.client.probe,probe);assert.equal(probe.awaitingNative,true);
   assert.equal(f.client.connectionVerified('run-1'),false);
   send(4,native,undefined);send(6,native,'probe:old:1');
   assert.equal(f.client.probe,probe,'Old untagged rows and foreign nonces are not proof');
   assert.equal(f.client.connectionVerified('run-1'),false);
   now+=14999;send(6,native,undefined);
   assert.equal(await opening,true);assert.equal(f.client.connectionVerified('run-1'),true);
   assert.equal(f.client.snapshot().snapshot.revision,6);
   assert.equal(s.sent.length,sent);assert.equal(f.timers.size,0);
  }finally{f.client.dispose();if(opening)await opening;}
 }
});
await check('correlated native health reply can trail a newer push without rolling back controls',async()=>{
 const f=fixture(),s=f.connect();s.readyState=1;
 const opening=f.client.checkConnectionOnOpen(),probe=s.sent.at(-1);assert(probe.probeId);
 s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(5)});
 const snapshot={...f.snapshot(4),provenance:{kind:'ymcc-native',pid:123}};
 s.emit('message',{type:'snapshot',runId:'run-1',probeId:'different-probe',snapshot});
 assert.equal(f.client.connectionChecking('run-1'),true);
 s.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.probeId,snapshot});
 assert.equal(f.client.snapshot().connectionTest.pending,false);
 await opening;
 assert.equal(f.client.snapshot().snapshot.revision,5);
 assert.equal(f.client.connectionVerified('run-1'),true);
 assert.equal(f.timers.size,0);f.client.dispose();
});
await check('probe replies obey the same deadline even with a delayed timer callback',async()=>{
 for(const reordered of [false,true])for(const delay of [14999,15000]){
  let now=100;
  const f=fixture({now:()=>now}),s=f.connect();s.readyState=1;
  try{
   const opening=f.client.checkConnectionOnOpen(),probe=s.sent.at(-1);assert(probe.probeId);
   const deadline=f.timers.get(f.client.probe.timer);
   if(reordered)s.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(5)});
   const previousRevision=f.client.snapshot().snapshot?.revision;
   const viewDeadline=f.client.snapshotDeadline;
   now+=delay;
   s.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.probeId,snapshot:{...f.snapshot(4),provenance:{kind:'ymcc-native',pid:123}}});
   assert.equal(f.client.snapshot().connectionTest.pending,false,'a matching reply settles without waiting for the queued timer');
   assert.equal(f.client.snapshot().snapshot?.revision,delay>=15000?previousRevision:reordered?5:4,
     'An expired correlated reply cannot publish controls before declaring timeout');
   if(delay>=15000)assert.equal(f.client.snapshotDeadline,viewDeadline,'An expired probe cannot settle the panel read');
   await opening;
   assert.equal(f.client.connectionVerified('run-1'),delay<15000);
   assert.equal(f.client.connectionDiagnostic('run-1'),delay<15000?'connected':'opening-reply-missing');
   const settled=f.client.snapshot().connectionTest;
   deadline.action();
   assert.deepEqual(f.client.snapshot().connectionTest,settled);
   if(delay>=15000&&viewDeadline){
    assert.deepEqual([...f.timers.keys()],[viewDeadline.timer],'Only the independent panel deadline should remain');
    s.emit('message',{type:'snapshot',runId:'run-1',snapshot:{...f.snapshot(6),provenance:{kind:'ymcc-native',pid:123}}});
    assert.equal(f.client.snapshot().snapshot,null,'An independent panel reply at its deadline cannot publish controls');
    assert.equal(s.closeCode,4001);
    assert.equal(f.client.snapshotDeadline,null);
    assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
    f.client.setVisible(false);
   }
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check('connection test needs its own fresh native reply and never emits a mutation',async()=>{const f=fixture(),s=f.connect();const pending=f.client.testConnection();const request=s.sent.at(-1);assert.match(request.probeId,/^probe:test-client:/);assert.equal(request.command,'snapshot');const snap=f.snapshot(2);snap.provenance={kind:'ymcc-native',pid:123};s.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});assert.equal(f.client.snapshot().connectionTest.pending,true);s.emit('message',{type:'snapshot',runId:'run-1',probeId:'probe:other-client:1',snapshot:f.snapshot(3)});assert.equal(f.client.snapshot().connectionTest.pending,true);snap.revision=4;s.emit('message',{type:'snapshot',runId:'run-1',probeId:request.probeId,snapshot:snap});assert.equal((await pending).pid,123);assert.equal(f.timers.size,0);assert.ok(s.sent.every(p=>p.command==='snapshot'));f.client.dispose();});
await check('connection test cannot mistake unconfirmed or not-ready replies for success',async()=>{for(const mode of ['unknown','not-ready']){const f=fixture(),s=f.connect(),pending=f.client.testConnection(),probeId=s.sent.at(-1).probeId,snap=f.snapshot(2);if(mode==='not-ready'){snap.ready=false;snap.provenance={kind:'ymcc-native',pid:123};}s.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:snap});await assert.rejects(pending,/尚未就绪/);assert.equal(f.client.snapshot().connectionTest.pending,false);f.client.dispose();}});
await check('a game handoff inside a probe subscriber cannot confirm the retired controls',async()=>{
 const f=fixture(),socket=f.connect();socket.readyState=1;
 try{
  const pending=f.client.testConnection(),probeId=socket.sent.at(-1).probeId;
  const old={...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}};
  const current={...old,revision:3,game:{...old.game,identity:'other-game'}};
  let replaced=false;
  const off=f.client.subscribe(state=>{
   if(!replaced&&state.snapshot?.revision===2){
    replaced=true;
    socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:current});
   }
  });
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:old});
  off();
  await assert.rejects(pending,/尚未就绪/);
  assert.equal(f.client.snapshot().snapshot.game.identity,'other-game');
  assert.equal(f.client.connectionVerified('run-1'),true);
  assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('late tagged connection reply cannot report retired readiness',async()=>{
 const measurements=[];
 for(const prior of ['timeout','initial','healthy'])for(const order of ['push-first','reply-first','new-game','not-ready']){
  const f=fixture(),s=f.connect(),notices=[],receipts=[];s.readyState=1;
  const runId=f.bootstrap.runId;
  const send=(revision,probeId,patch={})=>s.emit('message',{type:'snapshot',runId,probeId,
   snapshot:{...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123},...patch}});
  f.client.deps.connectionCheckCompleted=()=>notices.push(f.client.connectionVerified(runId));
  f.client.deps.nativeSnapshotObserved=facts=>receipts.push(facts.ready);
  try{
   if(prior==='timeout'){
    const opening=f.client.checkConnectionOnOpen();f.fireDelay(15000);await opening;
    assert.deepEqual(notices,[false]);
   }else if(prior==='healthy'){send(2);assert.deepEqual(notices,[true]);}
   notices.length=0;
   const pending=f.client.testConnection().catch(error=>error),id=f.client.probe.id;
   const count=s.sent.length;
   const newer=()=>send(4,undefined,order==='new-game'?{game:null}:order==='not-ready'?{ready:false}:{});
   if(order!=='reply-first')newer();
   send(3,'probe:retired');
   assert.deepEqual(notices,[],'only the matching receipt may finish the pending check');
   assert.equal(f.client.probe.id,id);
   send(3,id);
   const result=await pending;
   if(order==='reply-first')newer();
   const view=f.client.snapshot().snapshot;
   assert.equal(view.revision,4);
   if(order==='new-game'||order==='not-ready')assert.match(result.message,/尚未就绪/);
   else assert.equal(result.revision,3);
   assert.equal(f.client.connectionVerified(runId),true);
   const completedReceipts=[...receipts];
   send(3,id);send(5,undefined,{game:view.game,ready:view.ready});
   assert.equal(s.sent.length,count);assert.equal(f.timers.size,0);
   measurements.push({prior,order,notices:[...notices],receipts:completedReceipts});
  }finally{f.client.dispose();}
 }
 lateProbeNotifications.push(...measurements);
 if(!stdoutOnly)console.log(JSON.stringify({lateProbeNotifications:measurements}));
 for(const {prior,order,notices,receipts} of measurements){
  assert.deepEqual(notices,prior==='healthy'?[]:[true],prior+'/'+order+': first or recovered verification must notify once');
  if(prior!=='healthy')assert.deepEqual(receipts,[order!=='not-ready'],'diagnostics must describe only the current view');
 }
 for(const boundary of ['nested','replacement','expired','dispose','automatic','later-exact']){
  let clock=0,triggered=false;
  const f=fixture({now:()=>clock}),s=f.connect(),notices=[];
  s.readyState=1;
  const runId=f.bootstrap.runId;
  const send=(revision,probeId)=>s.emit('message',{type:'snapshot',runId,probeId,
   snapshot:{...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}}});
  f.client.deps.connectionCheckCompleted=()=>notices.push(f.client.connectionVerified(runId));
  const automatic=boundary==='automatic';
  const pending=automatic?f.client.checkConnectionOnOpen():f.client.testConnection().catch(error=>error);
  const id=f.client.probe.id;
  const off=f.client.subscribe(state=>{
   if(triggered||state.snapshot?.revision!==4)return;
   triggered=true;
   if(boundary==='nested')send(3,id);
   if(boundary==='dispose')f.client.dispose();
   if(boundary==='replacement'){
    f.bootstrap.runId='successor';f.client.bootstrapChanged();
   }
  });
  try{
   send(4);
   if(boundary==='expired')clock=15000;
   send(boundary==='later-exact'?5:3,id);
   const result=await pending;
   assert.equal(triggered,true);
   const valid=['nested','automatic','later-exact'].includes(boundary);
   assert.deepEqual(notices,valid?[true]:[],boundary+': only one live proof owns the completion');
   if(valid&&!automatic)assert.equal(result.pid,123);
   assert(s.sent.every(packet=>packet.command==='snapshot'));
  }finally{off();f.client.dispose();assert.equal(f.timers.size,0);}
 }
 for(const mode of ['not-ready','unconfirmed','new-producer','new-generation','new-game','game-exit','game-launch','same-ready']){
  const f=fixture(),socket=f.connect();
  socket.readyState=1;
  const pending=f.client.testConnection();
  try{
   const probeId=socket.sent.at(-1).probeId;
   const old={...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}};
   const current={...old,revision:3};
   if(mode==='not-ready')current.ready=false;
   if(mode==='unconfirmed')current.provenance={kind:'unconfirmed'};
   if(mode==='new-producer')current.provenance={kind:'ymcc-native',pid:456};
   if(mode==='new-generation')current.generation++;
   if(mode==='new-game')current.game={...old.game,identity:'different-game'};
   if(mode==='game-exit')current.game=null;
   if(mode==='game-launch')old.game=null;
   socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:current});
   const result=mode==='same-ready'?pending:assert.rejects(pending,/尚未就绪/,mode);
   socket.emit('message',{type:'snapshot',runId:'run-1',probeId,snapshot:old});
   const receipt=await result;
   if(mode==='same-ready')assert.equal(receipt.revision,old.revision);
   assert.equal(f.client.snapshot().snapshot.revision,current.revision);
   assert.equal(f.client.snapshot().connectionTest.pending,false);
   assert.equal(f.client.connectionVerified('run-1'),true);
   assert.equal(f.timers.size,0);
   assert.equal(socket.sent.length,2);
   assert(socket.sent.every(packet=>packet.command==='snapshot'));
  }finally{f.client.dispose();}
 }
});
await check('connection test timeout does not replay or block business controls',async()=>{const f=fixture(),s=f.connect(),pending=f.client.testConnection();f.fireDelay(15000);await assert.rejects(pending,/15 秒/);assert.equal(f.client.snapshot().busy,false);assert.equal(s.sent.length,2);assert.equal(f.client.snapshot().connected,true);f.client.dispose();});
await check('hiding disposes the connection test and consumes late responses',async()=>{const f=fixture(),s=f.connect(),pending=f.client.testConnection();f.client.setVisible(false);await assert.rejects(pending,/隐藏/);assert.equal(f.timers.size,0);f.client.dispose();});
await check(manualConnectionCase,async()=>{const f=fixture(),s=f.connect();s.close();const pending=f.client.testConnection(),next=f.sockets.at(-1);assert.notEqual(next,s);next.emit('open');const req=next.sent.at(-1),snap=f.snapshot(2);snap.provenance={kind:'ymcc-native',pid:321};next.emit('message',{type:'snapshot',runId:'run-1',probeId:req.probeId,snapshot:snap});assert.equal((await pending).pid,321);assert.equal(f.timers.size,0);f.client.dispose();});
await check('trainer open requires a confirmed ready entry, not a missing or pending snapshot',async()=>{
 for(const trainer of [undefined,{available:false,pending:false,notice:''},{available:true,pending:true,notice:''}]){const f=fixture(),socket=f.connect(),snap=f.snapshot(2);snap.trainer=trainer;socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const before=socket.sent.length;await assert.rejects(f.client.mutate('game.setField',{field:'trainer',value:'open'}),/未找到/);assert.equal(socket.sent.length,before);assert.equal(f.timers.size,0);f.client.dispose();}
});
await check('trainer request sends only open intent and exact current-game admission identity',async()=>{
 const f=fixture(),socket=f.connect(),snap=f.snapshot(2);snap.trainer={available:true,pending:false,notice:''};snap.actions={game:true,fan:false};socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const pending=f.client.mutate('game.setField',{field:'trainer',value:'open'},snap),request=socket.sent.at(-1);assert.deepEqual(request.args,{field:'trainer',value:'open'});assert.equal(request.identity,snap.game.identity);assert.equal(request.revision,snap.revision);assert.equal(JSON.stringify(request).includes('sha256'),false);socket.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:false,applied:false,pending:true}});await pending;assert.equal(f.client.snapshot().busy,false);f.client.dispose();
});
await check('trainer-only pending state keeps existing game controls available and refuses a second launch',async()=>{
 const f=fixture(),socket=f.connect(),snap=f.snapshot(2);snap.trainer={available:true,pending:true,notice:''};snap.actions={game:true,fan:false};socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});await assert.rejects(f.client.mutate('game.setField',{field:'trainer',value:'open'}));const edit=f.client.mutate('game.setField',{field:'acMode',value:'eco'}),request=socket.sent.at(-1);assert.equal(request.args.field,'acMode');socket.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:true,applied:true}});await edit;assert.equal(f.timers.size,0);f.client.dispose();
});
await check('malformed trainer states and private paths are rejected before UI sees them',()=>{
 for(const trainer of [{available:'yes',pending:false,notice:''},{available:true,pending:'yes',notice:''},{available:true,pending:false,notice:1},{available:true,pending:false,notice:'x'.repeat(301)},{available:true,pending:false,notice:'',path:'C:/private/file.exe'}]){const f=fixture(),socket=f.connect(),snap=f.snapshot(2);snap.trainer=trainer;socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});assert.equal(socket.closed,true);f.client.dispose();}
});
await check('available trainer without a current game is an invalid snapshot',()=>{const f=fixture(),socket=f.connect(),snap=f.snapshot(2);snap.game=null;snap.trainer={available:true,pending:false,notice:''};socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});assert.equal(socket.closed,true);f.client.dispose();});
await check('trainer open rejects alternate actions and supplied file paths without sending',async()=>{const f=fixture(),socket=f.connect(),snap=f.snapshot(2);snap.trainer={available:true,pending:false,notice:''};socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const count=socket.sent.length;for(const args of [{field:'trainer',value:'download'},{field:'trainer',value:'open',path:'C:/anything.exe'}])await assert.rejects(f.client.mutate('game.setField',args));assert.equal(socket.sent.length,count);f.client.dispose();});
await check('trainer intent timeout refreshes state and never repeats the launch',async()=>{const f=fixture(),socket=f.connect(),snap=f.snapshot(2);snap.trainer={available:true,pending:false,notice:''};socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:snap});const pending=f.client.mutate('game.setField',{field:'trainer',value:'open'});f.fireDelay(4000);await assert.rejects(pending,/未确认/);assert.equal(socket.sent.filter(p=>p.args?.field==='trainer').length,1);assert.equal(socket.sent.at(-1).command,'snapshot');assert.equal(f.client.snapshot().busy,false);f.client.dispose();});
await check('wallpaper passive demand does not own HUD traffic or business snapshots',()=>{const f=fixture();f.bootstrap.wallpaperProtocol=1;f.bootstrap.hudProtocol=1;f.client.setPassiveDemand('wallpaper',true);const socket=f.sockets.at(-1);socket.emit('open');assert.equal(socket.sent.length,0);assert.equal(f.client.sendHud('hud.status',{}),false);assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:1,appId:'570',visible:true}),true);assert.equal(socket.sent.length,1);assert.equal(f.timers.size,1);socket.emit('message',{type:'wallpaper-ready',runId:f.bootstrap.runId,contextSeq:1,enabled:true});assert.equal(f.timers.size,0);f.client.dispose();});
await check('passive senders reject a replaced same-run binding without arming a deadline',()=>{
 const f=fixture();Object.assign(f.bootstrap,{hudProtocol:1,wallpaperProtocol:1,updaterProtocol:1});
 for(const feature of ['hud','wallpaper','updater'])f.client.setPassiveDemand(feature,true);
 const socket=f.sockets[0];socket.emit('open');
 try{
  const replace=()=>{f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};};
  const sent=socket.sent.length;
  assert.equal(f.client.sendHud('hud.status',{toJSON(){replace();return {};}}),false);
  assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:1,appId:'570',visible:true}),false);
  assert.equal(f.client.sendUpdater('updater.status',{}),false);
  assert.equal(socket.sent.length,sent);assert.equal(f.timers.size,0);
  assert.equal(f.sockets.length,1);assert.equal(socket.closed,false);
  f.client.bootstrapChanged();const successor=f.sockets.at(-1);successor.emit('open');
  assert.notEqual(successor,socket);assert.equal(successor.sent.length,0,'No queued passive message is replayed');
  assert.equal(f.client.sendHud('hud.status',{}),true);
 }finally{f.client.dispose();assert.equal(f.timers.size,0);}
});
await check('Decky settings controls retire stale replies and never replay writes',()=>{
 const f=fixture();f.bootstrap.controlsProtocol=1;
 const seen=[];f.client.subscribeExtra(message=>seen.push(message.seq));
 f.client.setPassiveDemand('controls',true);
 const old=f.sockets[0];old.emit('open');
 const reply=(socket,seq)=>socket.emit('message',{type:'ymcc-controls',runId:f.bootstrap.runId,seq});
 try{
  assert.equal(f.client.sendControls({op:'level',seq:1}),true);
  reply(old,1);assert.deepEqual(seen,[1]);
  f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};
  assert.equal(f.client.sendControls({op:'power',seq:2}),false);
  f.client.bootstrapChanged();const next=f.sockets.at(-1);assert.notEqual(next,old);
  next.emit('open');assert.equal(next.sent.length,0);
  reply(old,2);reply(next,3);assert.deepEqual(seen,[1,3]);
  f.client.setPassiveDemand('controls',false);
  assert.equal(f.client.sendControls({op:'level',seq:4}),false);
 }finally{f.client.dispose();}
});
await check('display-only link recovers once without replay or retiring the gear',()=>{
 const f=fixture();f.bootstrap.controlsProtocol=1;
 const seen=[];f.client.subscribeExtra(m=>seen.push(m.seq));
 const reply=(socket,seq,kind)=>socket.emit('message',{type:'ymcc-controls',runId:f.bootstrap.runId,seq,kind});
 try{
  f.client.setPassiveDemand('display',true);
  const first=f.sockets[0];first.emit('open');
  assert.equal(f.client.sendControls({kind:'display',op:'choose',seq:1}),true);
  assert.equal(f.client.sendControls({kind:'volume',op:'level',seq:2}),false);
  first.close();assert.equal(f.timers.size,1);f.fireDelay(250);
  const next=f.sockets.at(-1);assert.notEqual(next,first);next.emit('open');
  assert.equal(next.sent.length,0);
  reply(first,1,'display');reply(next,2);reply(next,3,'display');assert.deepEqual(seen,[3]);
  f.client.setPassiveDemand('controls',true);f.client.setPassiveDemand('display',false);
  assert.equal(f.client.sendControls({kind:'display',op:'choose',seq:4}),false);
  reply(next,4,'display');reply(next,5);assert.deepEqual(seen,[3,5]);
  f.client.setPassiveDemand('controls',false);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('passive notifications belong to the currently published binding',()=>{
 const f=fixture();Object.assign(f.bootstrap,{hudProtocol:1,wallpaperProtocol:1,updaterProtocol:1});
 const seen=[];f.client.subscribeExtra(message=>seen.push(message.type));
 for(const feature of ['hud','wallpaper','updater'])f.client.setPassiveDemand(feature,true);
 const old=f.sockets[0];old.emit('open');
 const types=['hud','wallpaper-foreground-hint','ymcc-updater-ready'];
 const deliver=socket=>{for(const type of types)socket.emit('message',{type,runId:f.bootstrap.runId});};
 try{
  deliver(old);assert.deepEqual(seen,types);seen.length=0;
  f.nativeWindow.__YMCC_DECKY_MIRROR__={...f.bootstrap,token:'TEST-NEXT'};
  deliver(old);assert.deepEqual(seen,[],'Retired binding must not update passive features');
  f.client.bootstrapChanged();const successor=f.sockets.at(-1);assert.notEqual(successor,old);
  successor.emit('open');deliver(old);deliver(successor);
  assert.deepEqual(seen,types);assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
});
await check('HUD and wallpaper independently release one shared connection',()=>{const f=fixture();f.bootstrap.wallpaperProtocol=1;f.bootstrap.hudProtocol=1;f.client.setPassiveDemand('wallpaper',true);const socket=f.sockets.at(-1);socket.emit('open');f.client.setPassiveDemand('hud',true);f.client.setPassiveDemand('wallpaper',false);assert.equal(socket.closed,false);assert.equal(f.client.sendWallpaper('wallpaper.context',{}),false);assert.equal(f.client.sendHud('hud.status',{}),true);assert.equal(f.sockets.length,1);f.client.setPassiveDemand('hud',false);assert.equal(socket.closed,true);assert.equal(f.timers.size,0);f.client.dispose();});

function rebind(f){f.bootstrap.runId='run-2';f.bootstrap.token='NEW-TEST-TOKEN';f.bootstrap.endpoint='ws://127.0.0.1:23456/mirror';f.client.bootstrapChanged();const next=f.sockets.at(-1);next.emit('open');next.emit('message',{type:'snapshot',runId:'run-2',snapshot:{...f.snapshot(2),runId:'run-2'}});return next;}
await check('a busy observer rebind cannot forward an old write into the replacement broker',async()=>{
 const f=fixture(),old=f.connect();let once=false,next;f.client.subscribe(state=>{if(state.busy&&!once){once=true;next=rebind(f);}});const pending=f.client.mutate('fan.setPreset',{preset:'soft'}).then(()=>null,e=>e);assert.equal(next.sent.filter(m=>m.command!=='snapshot').length,0);assert.equal(old.sent.filter(m=>m.command!=='snapshot').length,0);assert.equal(typeof (await pending)?.message,'string');assert.equal(f.client.snapshot().connected,true);f.client.dispose();assert.equal(f.timers.size,0);
});
await check('an old send throwing after rebind cannot close the new healthy broker',async()=>{
 const f=fixture(),old=f.connect(),send=old.send.bind(old);let next;old.send=raw=>{const m=JSON.parse(raw);if(m.command==='snapshot')return send(raw);next=rebind(f);throw Error('old transport send failed after replacement');};const pending=f.client.mutate('fan.setPreset',{preset:'soft'}).then(()=>null,e=>e);assert.equal(typeof (await pending)?.message,'string');assert.equal(next.closed,false);assert.equal(f.client.snapshot().connected,true);assert.equal(next.sent.filter(m=>m.command!=='snapshot').length,0);f.client.dispose();assert.equal(f.timers.size,0);
});
await check('a timeout observer rebind cannot send the old run snapshot request through a new broker',async()=>{
 const f=fixture();f.connect();let once=false,next;f.client.subscribe(state=>{if(!once&&state.notice.startsWith('结果未确认')){once=true;next=rebind(f);}});const pending=f.client.mutate('fan.setPreset',{preset:'soft'}).then(()=>null,e=>e);f.fireDelay(4000);assert.equal(typeof (await pending)?.message,'string');assert(next.sent.every(m=>m.runId==='run-2'));assert.equal(next.sent.length,1);assert.equal(f.client.snapshot().connected,true);f.client.dispose();assert.equal(f.timers.size,0);
});
await check('a timeout observer hiding the last page cannot restart paused passive snapshot demand',async()=>{
 const f=fixture();f.bootstrap.hudProtocol=1;f.client.setPassiveVisible(true);const socket=f.connect();let once=false;f.client.subscribe(state=>{if(!once&&state.notice.startsWith('结果未确认')){once=true;f.client.setVisible(false);}});const pending=f.client.mutate('fan.setPreset',{preset:'soft'}).then(()=>null,e=>e);f.fireDelay(4000);assert.equal(typeof (await pending)?.message,'string');assert.equal(socket.sent.at(-1).command,'snapshot');assert.equal(socket.sent.at(-1).subscribe,false);assert.equal(f.client.snapshot().connected,true);f.client.dispose();assert.equal(f.timers.size,0);
});
await check('target replacement inside a busy subscriber stops a not-yet-sent game write',async()=>{
 for(const mode of ['switch','stable','switch-with-opening']){
  const change=mode!=='stable';
  const f=fixture(),socket=f.connect();
  socket.readyState=1;
  const next=f.snapshot(2);
  next.notice='fresh view';
  if(change)next.game.identity='other-game';
  let once=false;
  try{
   const off=f.client.subscribe(state=>{
    if(!once&&state.busy){
     once=true;
     if(mode==='switch-with-opening')for(let i=0;i<30;i++)void f.client.checkConnectionOnOpen();
     socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:next});
    }
   });
   const pending=f.client.mutate('game.setField',{field:'speedFactor',value:'2'}).then(()=>null,error=>error);
   off();
   const writes=socket.sent.filter(packet=>packet.command!=='snapshot');
   if(writes.length)socket.emit('message',{type:'reply',runId:'run-1',id:writes[0].id,ok:true,result:{applied:true}});
   const error=await pending;
   assert.equal(writes.length,change?0:1);
   if(change){
    assert.match(error.message,/未发送/);
    assert.equal(f.client.snapshot().notice,'fresh view');
   }else assert.equal(error,null);
   assert.equal(f.client.snapshot().busy,false);
   const probes=socket.sent.filter(packet=>packet.probeId);
   assert.equal(probes.length,mode==='switch-with-opening'?1:0);
   if(probes.length){
    socket.emit('message',{type:'snapshot',runId:'run-1',probeId:probes[0].probeId,
      snapshot:{...next,revision:3,provenance:{kind:'ymcc-native',pid:123}}});
    await Promise.resolve();
    assert.equal(f.client.connectionVerified('run-1'),true);
   }
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check('hiding during busy admission preserves one accepted write until its reply',async()=>{
 for(const mode of ['hidden','wallpaper','replacement','revoked']){
  const f=fixture(),old=f.connect();
  try{
   if(mode!=='hidden')f.client.setPassiveDemand('wallpaper',true);
   let changed=false;
   f.client.subscribe(state=>{
    if(!state.busy||changed)return;
    changed=true;f.client.setVisible(false);
    f.nativeWindow.__YMCC_DECKY_MIRROR__=mode==='replacement'?{...f.bootstrap,runId:'run-2'}:
     mode==='revoked'?{...f.bootstrap,revoked:true}:undefined;
   });
   await assert.rejects(f.client.mutate('fan.setPreset',{preset:'soft'}),/未发送/);
   assert(changed&&old.closed,mode+' must release stale subscription');
   assert(!f.client.snapshot().busy&&!f.client.snapshot().snapshot);
   assert.equal(f.sockets.length,mode==='replacement'?2:1);
   assert.equal(f.timers.size,mode==='wallpaper'||mode==='replacement'?1:0);
   assert(f.sockets.every(s=>s.sent.every(p=>p.command==='snapshot')));
  }finally{f.client.dispose();}
 }
 const f=fixture(),socket=f.connect();let once=false;f.client.subscribe(state=>{if(state.busy&&!once){once=true;f.client.setVisible(false);}});const pending=f.client.mutate('fan.setPreset',{preset:'soft'});const writes=socket.sent.filter(m=>m.command!=='snapshot');assert.equal(writes.length,1);assert.equal(f.client.snapshot().busy,true);assert.equal(socket.closed,false);socket.emit('message',{type:'reply',runId:f.bootstrap.runId,id:writes[0].id,ok:true,result:{applied:true}});assert.equal((await pending).applied,true);assert.equal(socket.closed,true);assert.equal(f.timers.size,0);f.client.dispose();
 const {load}=await import('./fixtures/decky_game_memory_store.mjs');
 const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':contextModule.exports},{AbortController});
 const live=fixture(),runId='d'.repeat(32),peer={connection:'1',runId,connected:true};
 live.bootstrap.runId=runId;
 live.client.setPassiveDemand('connection',true);
 live.client.setVisible(true);
 const transport=live.sockets.at(-1),work=[],trace=[];
 let activeObservers=0,relayReads=0;
 const send=transport.send.bind(transport);
 let release,entered;
 const gate=new Promise(resolve=>{release=resolve;}),entry=new Promise(resolve=>{entered=resolve;});
 const relay=new ReadOnlyMirrorRelay({
  read:async()=>{
   ++relayReads;
   const {runId,revision,...view}=live.snapshot();
   return {...view,actions:{fan:true,game:false},provenance:{kind:'ymcc-native',pid:123}};
  },
  observe:()=>{++activeObservers;return()=>{--activeObservers;};},
  reply:async(_connection,message)=>{
   if(message.type==='reply')trace.push('reply');
   transport.emit('message',message);return true;
  },
  execute:async(command,args,context)=>{
   assert.equal(command,'fan.setPreset');assert.equal(args.preset,'soft');
   trace.push('execute');entered();await gate;context.checkpoint();
   return {saved:true,applied:true,notice:'Fixture action settled'};
  }
 });
 transport.send=raw=>{
  send(raw);const request=JSON.parse(raw);
  if(request.subscribe===false)trace.push('pause');
  if(request.command==='fan.setPreset')trace.push('send');
  work.push(relay.request({...peer,request}));
 };
 const flush=async()=>{while(work.length)await Promise.all(work.splice(0));};
 try{
  transport.readyState=1;relay.connected(peer);transport.emit('open');await flush();
  assert.equal(live.client.snapshot().snapshot?.ready,true);
  let hidden=false;
  const unsubscribe=live.client.subscribe(state=>{
   if(state.busy&&!hidden){hidden=true;live.client.setVisible(false);}
  });
  const outcome=live.client.mutate('fan.setPreset',{preset:'soft'});
  await Promise.race([entry,outcome.then(()=>assert.fail('Action settled before entering owner'))]);
  assert.equal(hidden,true);
  assert.deepEqual(trace,['send','execute'],'No pause while the actual Relay owns the pending action');
  release();
  assert.equal((await outcome).applied,true);
  unsubscribe();await flush();
  assert.deepEqual(trace,['send','execute','reply','pause']);
  assert.equal(transport.closed,false);assert.equal(live.client.snapshot().snapshot,null);
  live.client.setVisible(true);await flush();
  assert.equal(live.sockets.length,1);assert.equal(live.client.snapshot().snapshot?.ready,true);
  assert.equal(transport.sent.filter(packet=>packet.command==='fan.setPreset').length,1);
  assert.equal(live.timers.size,0);
  const readBinding=live.client.deps.bootstrap;
  for(let i=0;i<16;i++){
   live.client.deps.bootstrap=()=>{
    live.client.deps.bootstrap=readBinding;
    live.client.setVisible(true);
    return readBinding();
   };
   live.client.setVisible(false);await flush();
   assert.equal(activeObservers,1,'reopened panel still observes actual Relay');
   assert(live.client.snapshot().snapshot?.ready);
   live.client.setVisible(false);await flush();
   const beforeReads=relayReads;
   live.client.deps.steam=()=>{
    live.client.deps.bootstrap=()=>{
     live.client.deps.bootstrap=readBinding;
     live.client.setVisible(false);
     return readBinding();
    };
    return {availability:'unavailable'};
   };
   live.client.setVisible(true);await flush();
   live.client.deps.steam=undefined;
   await relay.refreshSnapshotAfterAttach(peer);await flush();
   assert.equal(activeObservers,0,'hidden panel releases actual Relay observation');
   assert.equal(relayReads,beforeReads,'renderer attach cannot resume explicitly paused demand');
   assert.equal(live.timers.size,0);
   live.client.setVisible(true);await flush();
  }
  assert.equal(live.sockets.length,1);
  assert.equal(transport.sent.filter(packet=>packet.command!=='snapshot').length,1);
 }finally{release();live.client.dispose();relay.dispose();await flush();}
});

// The hidden-sidebar pause is also a write to the shared transport. A send
// exception must use the same recovery owner as HUD/wallpaper/updater messages.
for(const consumer of ['hud','wallpaper','updater'])await check('failed hidden pause recovers '+consumer+' transport without replaying an uncertain action',async()=>{
 for(const boundary of [1,2])for(const reopen of [false,true]){
  const f=fixture();f.bootstrap[consumer+'Protocol']=1;
  try{
   const socket=f.connect();f.client.setPassiveDemand(consumer,true);f.client.setVisible(false);
   const start=socket.sent.length,read=f.client.deps.bootstrap;
   let calls=0,observations=0;
   f.client.deps.steam=()=>{++observations;return {availability:'unavailable'};};
   f.client.deps.bootstrap=()=>{
    if(++calls===boundary){
     f.client.deps.bootstrap=read;f.client.setVisible(false);
     if(reopen)f.client.setVisible(true);
    }
    return read();
   };
   f.client.setVisible(true);
   assert.equal(observations,Number(reopen),'only current demand reads Steam at binding check '+boundary);
   assert.deepEqual(socket.sent.slice(start).map(p=>p.requestSource),reopen?['demand-stop','demand-start']:['demand-stop']);
   assert.equal(f.timers.size,Number(reopen));
  }finally{f.client.dispose();}
 }
 {
  const f=fixture();f.bootstrap[consumer+'Protocol']=1;
  try{
   const socket=f.connect();f.client.setPassiveDemand(consumer,true);
   f.client.setVisible(false);
   const before=socket.sent.length,read=f.client.deps.bootstrap;
   f.client.deps.steam=()=>{
    f.client.deps.bootstrap=()=>{
     f.client.deps.bootstrap=read;
     f.client.setVisible(false);
     return read();
    };
    return {availability:'unavailable'};
   };
   f.client.setVisible(true);
   assert.deepEqual(socket.sent.slice(before).map(packet=>packet.requestSource),['demand-stop'],
    'a retired opening must not resume snapshot demand behind the closing pause');
   assert.equal(f.timers.size,0);assert.equal(f.client.snapshot().snapshot,null);
   assert(!socket.closed);
  }finally{f.client.dispose();}
 }
 for(const endHidden of [false,true]){
  const f=fixture();f.bootstrap[consumer+'Protocol']=1;
  try{
   const socket=f.connect();f.client.setPassiveDemand(consumer,true);
   const read=f.client.deps.bootstrap;
   f.client.deps.bootstrap=()=>{
    f.client.deps.bootstrap=read;
    f.client.setVisible(true);
    if(endHidden)f.client.setVisible(false);
    return read();
   };
   f.client.setVisible(false);
   assert.deepEqual(socket.sent.slice(1).map(packet=>packet.requestSource),
    endHidden?['demand-start','demand-stop']:['demand-start'],'a stale pause cannot follow a fresh demand or duplicate a newer pause');
   assert.equal(f.sockets.length,1);assert(!socket.closed);
   if(!endHidden){
    socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});
    assert.equal(f.client.snapshot().snapshot?.revision,2);
   }else assert.equal(f.client.snapshot().snapshot,null);
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
 for(const mode of ['missing','revoked','replacement']){
  const f=fixture();f.bootstrap[consumer+'Protocol']=1;
  try{
   const old=f.connect();f.client.setPassiveDemand(consumer,true);
   f.nativeWindow.__YMCC_DECKY_MIRROR__=mode==='replacement'?{...f.bootstrap,runId:'run-2'}:
    mode==='revoked'?{...f.bootstrap,revoked:true}:undefined;
   f.client.setVisible(false);
   assert(old.closed,mode+' stale subscription must close when the last page hides');
   assert.equal(f.client.snapshot().snapshot,null);
   assert.equal(old.sent.length,1,'no pause sent on a retired binding');
   if(mode==='missing'){f.makeBootstrapAvailable();f.fireDelay(250);}
   if(mode!=='revoked'){
    assert.equal(f.sockets.length,2);
    const fresh=f.sockets.at(-1);fresh.emit('open');
    assert.equal(fresh.sent.length,0,'passive reconnect cannot restore hidden snapshot demand');
   }else assert.equal(f.sockets.length,1);
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
 const f=fixture();f.bootstrap[consumer+'Protocol']=1;f.client.setPassiveDemand(consumer,true);
 try{
  const socket=f.connect(),send=socket.send.bind(socket);
  const pending=f.client.mutate('fan.setEnabled',{enabled:true}).then(()=>null,error=>error);
  assert.equal(socket.sent.filter(x=>x.command==='fan.setEnabled').length,1);
  socket.send=value=>{const message=JSON.parse(value);if(message.command==='snapshot'&&message.subscribe===false)throw Error('Inert hidden pause send failed');send(value);};
  f.client.setVisible(false);assert.equal(f.client.snapshot().busy,true);assert.equal(socket.closed,false);const write=socket.sent.find(x=>x.command==='fan.setEnabled');socket.emit('message',{type:'reply',runId:f.bootstrap.runId,id:write.id,ok:true,result:{applied:true}});assert.equal(await pending,null);
  assert.equal(f.client.snapshot().connected,false);assert.equal(socket.closed,true);
  assert.equal(f.timers.size,1);f.fireDelay(250);
  const next=f.sockets.at(-1);assert.notEqual(next,socket);next.emit('open');
  assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
  assert.equal(next.sent.some(x=>x.command==='snapshot'||x.command==='fan.setEnabled'),false,'Hidden reconnect must not replay business intent or poll state');
  f.client.setVisible(true);assert.equal(next.sent.at(-1).command,'snapshot');assert.notEqual(next.sent.at(-1).subscribe,false);
  next.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});assert.equal(f.timers.size,0);
 }finally{f.client.dispose();}
 assert.equal(f.timers.size,0);
});
await check(connectingPauseCase,async()=>{
 const modes=['native-proof','passive-only','reopen-before-open','handshake-timeout'];
 for(const boundary of modes){
  const f=fixture(),runId=f.bootstrap.runId;
  try{
   f.bootstrap.hudProtocol=1;f.client.setPassiveDemand(boundary==='native-proof'?'connection':'hud',true);
   const socket=f.sockets.at(-1);socket.readyState=0;
   const realSend=socket.send.bind(socket),[deadline]=f.timers.keys();let earlySends=0;
   socket.send=value=>{
    if(socket.readyState===0){earlySends++;throw new DOMException('WebSocket is still connecting','InvalidStateError');}
    realSend(value);
   };
   f.client.setVisible(true);f.client.setVisible(false);
   const row={mode:'connecting-pause',boundary,earlySends,closed:socket.closed,originalDeadline:f.timers.has(deadline),delays:[...f.timers.values()].map(t=>t.delay)};
   startupDeadlineRows.push(row);
   if(socket.closed)continue; // Preserve all before-state measurements for the same required assertion.
   assert.equal(f.sockets.length,1);
   if(boundary==='handshake-timeout'){
    f.fireDelay(10000);assert.equal(socket.closed,true);assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);f.fireDelay(250);
    assert.equal(f.sockets.length,2);assert.equal(socket.sent.length,0);row.oneRetry=true;continue;
   }
   if(boundary==='reopen-before-open')f.client.setVisible(true);
   socket.readyState=1;socket.emit('open');
   assert.equal(f.client.snapshot().connected,true);
   const requests=socket.sent.filter(p=>p.command==='snapshot'&&p.subscribe!==false);
   assert.equal(requests.length,boundary==='passive-only'?0:1);
   if(boundary==='native-proof')assert.equal(typeof requests[0].probeId,'string');
   if(boundary!=='passive-only')socket.emit('message',{type:'snapshot',runId,probeId:requests[0].probeId,snapshot:{...f.snapshot(),provenance:{kind:'ymcc-native',pid:123}}});
   for(let i=0;i<8;i++)await Promise.resolve();
   if(boundary==='native-proof')assert.equal(f.client.connectionVerified(runId),true);
   assert.equal(f.timers.size,0);
   if(boundary!=='reopen-before-open'){
    const before=socket.sent.length;
    socket.emit('message',{type:'snapshot',runId,snapshot:f.snapshot(2)});
    assert.equal(socket.sent.length,before+1,'An OPEN hidden socket still corrects restored demand');
    assert.equal(socket.sent.at(-1).subscribe,false);
   }
   assert.equal(f.sockets.length,1);assert.equal(socket.closed,false);
   row.currentReads=requests.length;row.openedOriginal=true;
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 assert.deepEqual(startupDeadlineRows.filter(row=>row.mode==='connecting-pause').map(({earlySends,closed,originalDeadline,delays})=>({earlySends,closed,originalDeadline,delays})),modes.map(()=>({earlySends:0,closed:false,originalDeadline:true,delays:[10000]})));
});
await check(restoredPauseFailureCase,()=>{
 const f=fixture();f.bootstrap.hudProtocol=1;f.client.setPassiveVisible(true);
 const attempted=[];
 try{
  const socket=f.sockets.at(-1);socket.emit('open');socket.send=raw=>{attempted.push(JSON.parse(raw));throw Error('Inert restored pause send failed');};
  for(let i=0;i<1024;i++)socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(i+1)});
  assert.deepEqual(attempted,[{command:'snapshot',runId:f.bootstrap.runId,subscribe:false,requestSource:'hidden-snapshot'}]);
  assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,1);assert.equal(f.sockets.length,1);
  f.fireDelay(250);f.sockets.at(-1).emit('open');assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
  assert.equal(f.sockets.at(-1).sent.length,0,'Background recovery must not request a business snapshot');
 }finally{f.client.dispose();}
 assert.equal(f.timers.size,0);
});

// Context liveness belongs to this wallpaper request, independently of sidebar
// snapshot/HUD messages and of whether a valid response contains a playable asset.
function contextFixture(options){const f=fixture(options);f.bootstrap.wallpaperProtocol=1;f.bootstrap.hudProtocol=1;f.client.setPassiveDemand('wallpaper',true);const socket=f.sockets.at(-1);socket.emit('open');return {...f,socket,context:(seq=1,extra={})=>f.client.sendWallpaper('wallpaper.context',{contextSeq:seq,appId:'480',visible:true,...extra}),ack:(seq=1,type='wallpaper-ready',extra={})=>socket.emit('message',{type,runId:f.bootstrap.runId,contextSeq:seq,enabled:true,...extra})};}
await check('invalid wallpaper ordering cannot consume a pending context or replace its owner',()=>{
 for(const type of ['wallpaper-ready','wallpaper']){
  const f=contextFixture(),seen=[];
  try{
   f.client.subscribeExtra(message=>seen.push(message.stateOwner));
   assert.equal(f.context(),true);
   const deadline=f.client.wallpaperDeadline;
   assert(deadline);
   for(const value of [0,-1,1.5,null,true,'2',Number.MAX_SAFE_INTEGER+1]){
    f.ack(1,type,{stateOwner:'invalid',stateRevision:value});
    if(type==='wallpaper-ready')f.ack(1,type,{stateOwner:'invalid',stateRevision:1,resumeGeneration:value});
    assert.equal(f.client.wallpaperDeadline,deadline);
    assert.deepEqual(seen,[]);
   }
   f.ack(1,type,{stateOwner:'current',stateRevision:1});
   assert.deepEqual(seen,['current']);assert.equal(f.timers.size,0);
   assert.equal(f.context(2),true);f.ack(2,type);
   assert.deepEqual(seen,['current',undefined]);assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check('closing wallpaper transport cannot renew foreground or confirm a context',()=>{
 for(const readyState of [2,3])for(const type of ['wallpaper-context-accepted','wallpaper-ready','wallpaper','wallpaper-foreground-hint']){
  const f=contextFixture(),seen=[];
  try{
   f.client.subscribeExtra(message=>seen.push(message.type));
   assert.equal(f.context(),true);
   const stale=[...f.timers.values()][0];
   f.socket.readyState=readyState;
   f.ack(1,type,{appId:'480',foreground:true});
   assert.deepEqual(seen,[],type);
   assert.equal(f.client.snapshot().connected,false,type);
   stale.action();f.socket.emit('close');
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
   f.fireDelay(250);
   const next=f.sockets.at(-1);assert.notEqual(next,f.socket);next.emit('open');
   f.ack(1,type,{appId:'480',foreground:true});
   assert.deepEqual(seen,[]);assert.deepEqual(next.sent,[]);
  }finally{f.client.dispose();}
 }
});
await check('a wallpaper stop remains effective during shutdown',()=>{
 const f=contextFixture(),seen=[];
 try{
  f.client.subscribeExtra(message=>seen.push(message.enabled));
  f.socket.readyState=2;
  f.ack(1,'wallpaper-ready',{enabled:false,foreground:false,stateRevision:2});
  assert.deepEqual(seen,[false]);
 }finally{f.client.dispose();}
});
await check('closing wallpaper messages cannot cancel a context deadline or discard a sidebar write',async()=>{
 const f=fixture(),seen=[];
 f.bootstrap.wallpaperProtocol=1;
 const s=f.connect();s.readyState=1;
 try{
  f.client.setPassiveDemand('wallpaper',true);
  f.client.subscribeExtra(message=>seen.push(message.enabled));
  assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:7,appId:'480',visible:true}),true);
  const deadline=f.client.wallpaperDeadline;assert(deadline);
  const pending=f.client.mutate('fan.setEnabled',{enabled:false}).then(value=>value,error=>error);
  const write=s.sent.find(m=>m.command==='fan.setEnabled');assert(write);
  s.readyState=2;
  for(const type of ['wallpaper-context-accepted','wallpaper-ready','wallpaper','wallpaper-foreground-hint'])
   s.emit('message',{type,runId:'run-1',contextSeq:7,appId:'480',enabled:true,foreground:true});
  assert.deepEqual(seen,[]);
  s.emit('message',{type:'wallpaper-ready',runId:'run-1',contextSeq:7,enabled:false,foreground:false,stateRevision:2});
  assert.deepEqual(seen,[false]);
  assert.equal(f.client.wallpaperDeadline,deadline);assert.equal(f.client.snapshot().busy,true);
  s.emit('message',{type:'reply',runId:'run-1',id:write.id,ok:true,result:{applied:true}});
  assert.equal((await pending).applied,true);
  s.emit('close');deadline.expire();
  assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
  assert.equal(s.sent.filter(m=>m.command==='fan.setEnabled').length,1);
 }finally{f.client.dispose();}
});
await check('wallpaper selection cannot send against an expired context while its timer is queued',()=>{
 for(const edge of ['live','expired','hidden']){
  let now=0;
  const f=contextFixture({now:()=>now});
  try{
   assert(f.context(1));
   const deadline=f.client.wallpaperDeadline,sent=f.socket.sent.length;
   now=edge==='live'?9999:10000;
   assert.equal(f.context(2,{appId:'481',visible:edge!=='hidden'}),edge!=='expired',edge);
   assert.equal(f.socket.sent.length-sent,Number(edge!=='expired'));
   if(edge==='live'){
    assert.equal(f.client.wallpaperDeadline,deadline);
    f.ack(2,'wallpaper-context-accepted',{appId:'481'});
   }
   deadline.expire();
   assert.equal(f.socket.closed,edge==='expired');
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),edge==='expired'?[250]:[]);
   if(edge==='expired'){
    assert.equal(f.socket.closeCode,4002);
    f.fireDelay(250);const next=f.sockets.at(-1);next.emit('open');
    deadline.expire();assert.deepEqual(next.sent,[]);assert.equal(next.closed,false);
   }
  }finally{f.client.dispose();}
 }
});
await check('wallpaper receipts respect the original deadline before delayed timer delivery',()=>{
 for(const type of ['wallpaper-context-accepted','wallpaper','wallpaper-ready'])for(const elapsed of [9999,10000]){
  let now=0;
  const f=contextFixture({now:()=>now}),facts=[],forwarded=[];
  f.client.deps.transportDisconnected=value=>facts.push(JSON.parse(JSON.stringify(value)));
  f.client.subscribeExtra(message=>forwarded.push(message.type));
  try{
   assert.equal(f.context(1),true);
   const [[id,timer]]=[...f.timers];assert.equal(timer.delay,10000);
   now=5000;assert.equal(f.context(2),true);assert.deepEqual([...f.timers.keys()],[id]);
   now=elapsed;f.ack(2,type,{appId:'480'});
   if(elapsed===10000){
    assert.equal(f.socket.closeCode,4002,`${type} cannot cancel an expired context`);
    assert.deepEqual(forwarded,[]);
    assert.deepEqual(facts.map(fact=>fact.wallpaperDeadline),[{firstContextSeq:1,contextSeq:2}]);
    timer.action();
    assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
    now+=250;f.fireDelay(250);
    assert.equal(f.sockets.length,2);
    f.sockets[1].emit('open');
    assert.deepEqual(f.sockets[1].sent,[],'reconnect cannot replay the expired context');
   }else{
    assert.equal(f.socket.closed,false);
    assert.deepEqual(forwarded,type==='wallpaper-context-accepted'?[]:[type]);
    timer.action();
    assert.equal(f.sockets.length,1);
    assert.deepEqual(facts,[]);
   }
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
});
await check('later native changes retire stale wallpaper retry proof without disturbing a hidden panel',async()=>{
 for(const mode of ['timer','handoff'])for(const reopen of [false,true])for(const edge of ['same','hidden','game','generation','producer','denied','unconfirmed','return']){
  let now=0;
  const f=contextFixture({now:()=>now}),s=f.socket,retries=[];
  try{
   s.readyState=1;f.client.setVisible(true);
   const native=revision=>({...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}});
   const push=(snapshot,probeId)=>s.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId,snapshot});
   push(native(1));assert(f.context(1));
   f.client.subscribeWallpaperRetry(seq=>{retries.push(seq);f.context(seq+1);});
   now=5000;
   const proof=f.client.testConnection();push(native(2),s.sent.at(-1).probeId);await proof;
   assert.deepEqual({...f.client.wallpaperDeadline.proven},{generation:native(2).generation,pid:123,identity:native(2).game.identity});
   const next=native(3);
   if(edge==='game'||edge==='return')next.game.identity='another';
   if(edge==='generation')next.generation++;
   if(edge==='producer')next.provenance.pid++;
   if(edge==='denied')next.ready=false;
   if(edge==='unconfirmed')next.provenance={kind:'unconfirmed'};
   if(reopen){
    f.client.setVisible(false);
    assert.equal(f.client.snapshot().snapshot,null,'hidden panel releases the business view');
    f.client.setVisible(true);
   }
   if(edge==='hidden')f.client.setVisible(false);else push(next);
   if(edge==='return')push(native(4));
   const allowed=edge==='hidden'||edge==='same';
   now=10000;
   if(mode==='timer')f.fireDelay(10000);
   else assert.equal(f.context(2,{appId:'481'}),allowed,edge);
   assert.equal(s.closed,!allowed,mode+':'+edge+':reopen='+reopen);
   assert.deepEqual(retries,allowed&&mode==='timer'?[1]:[]);
   assert.equal(s.sent.filter(m=>m.command==='wallpaper.context').length,allowed?2:1);
   if(allowed)assert.equal(f.client.wallpaperDeadline.retried,true);
   else assert.equal(s.closeCode,4002);
  }finally{f.client.dispose();}
 }
});
await check('a newer visible card can consume the single proven wallpaper retry at expiry',async()=>{
 for(const reply of [true,false]){
  let now=0;
  const f=contextFixture({now:()=>now}),s=f.socket,retries=[];
  try{
   s.readyState=1;f.client.setVisible(true);
   const push=(revision,probeId)=>s.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId,
    snapshot:{...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}}});
   push(1);assert(f.context(1));
   const retired=f.client.wallpaperDeadline;
   f.client.subscribeWallpaperRetry(seq=>retries.push(seq));
   now=5000;const proof=f.client.testConnection();push(2,s.sent.at(-1).probeId);await proof;
   assert.deepEqual({...retired.proven},{generation:f.snapshot(2).generation,pid:123,identity:f.snapshot(2).game.identity});
   now=10000;assert.equal(f.context(2,{appId:'481'}),true,'new card replaces obsolete retry');
   retired.expire();f.ack(1,'wallpaper-context-accepted',{appId:'480'});
   assert.equal(s.closed,false);assert.equal(f.client.wallpaperDeadline.seq,2);
   assert.equal(f.client.wallpaperDeadline.retried,true);assert.equal(f.client.wallpaperDeadline.proven,false);
   assert.deepEqual(retries,[]);
   if(reply){
    f.ack(2,'wallpaper-context-accepted',{appId:'481'});
    assert.equal(f.timers.size,0);assert(f.client.connectionVerified('run-1'));
   }else{
    now=15000;const again=f.client.testConnection();push(3,s.sent.at(-1).probeId);await again;
    now=20000;assert.equal(f.context(3,{appId:'482'}),false);
    assert.equal(s.closeCode,4002);assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
   }
   assert.deepEqual(s.sent.filter(m=>m.command==='wallpaper.context').map(m=>m.appId),['480','481']);
  }finally{f.client.dispose();}
 }
});
await check('wallpaper timeout permits one local retry only with timely native proof',async()=>{
 const observations=[];
 for(const edge of ['newer-push','other-game','new-generation','new-process','not-ready','unconfirmed','expired',
  'reentrant-replacement','immediate-accepted','immediate-ready','immediate-frame','wrong-ack','no-send']){
  let now=0;
  const f=contextFixture({now:()=>now}),retries=[];
  try{
   const s=f.socket;s.readyState=1;
   f.client.setVisible(true);
   const native=revision=>({...f.snapshot(revision),provenance:{kind:'ymcc-native',pid:123}});
   const push=(snapshot,probeId)=>s.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId,snapshot});
   push(native(1));
   f.context(1);
   const deadline=[...f.timers.values()].find(timer=>timer.delay===10000);
   const immediate={'immediate-accepted':'wallpaper-context-accepted','immediate-ready':'wallpaper-ready','immediate-frame':'wallpaper'}[edge];
   f.client.subscribeWallpaperRetry(seq=>{
    retries.push(seq);
    if(edge==='no-send')return;
    f.context(seq+1);
    if(immediate)f.ack(seq+1,immediate,{appId:'480',entry:null});
    if(edge==='wrong-ack')f.ack(seq+1,'wallpaper-context-accepted',{appId:'481'});
   });
   now=5000;
   const proof=f.client.testConnection().then(()=>true,()=>false),probeId=s.sent.at(-1).probeId;
   assert.equal(typeof probeId,'string');
   const next=native(3);
   if(edge==='other-game'||edge==='reentrant-replacement')next.game.identity='other';
   if(edge==='new-generation')next.generation=2;
   if(edge==='new-process')next.provenance.pid=456;
   if(edge==='not-ready')next.ready=false;
   if(edge==='unconfirmed')next.provenance={kind:'unconfirmed'};
   const reordered=['newer-push','other-game','new-generation','new-process','not-ready','unconfirmed','expired'].includes(edge);
   if(reordered)push(next);
   const stop=f.client.subscribe(state=>{
    if(edge==='reentrant-replacement'&&state.snapshot?.revision===2)push(next);
   });
   now=edge==='expired'?10000:9999;
   push(native(2),probeId);
   stop();
   const same=['other-game','new-generation','new-process','not-ready','unconfirmed','reentrant-replacement'].includes(edge)===false;
   assert.equal(await proof,same,edge);
   assert.equal(f.client.snapshot().snapshot?.revision,reordered||edge==='reentrant-replacement'?3:2,edge);
   assert.equal(f.client.connectionVerified(f.bootstrap.runId),true,edge);
   assert.deepEqual(retries,[]);
   now=10000;f.fireDelay(10000);deadline.action();
   const allowed=same&&edge!=='expired';
   const keep=allowed&&edge!=='no-send';
   observations.push({edge,retries:retries.length,closed:s.closed,code:s.closeCode??null,timers:f.timers.size,
    contexts:s.sent.filter(p=>p.command==='wallpaper.context').length});
   assert.equal(s.sent.filter(p=>p.probeId).length,1);
   assert(s.sent.every(p=>p.command==='wallpaper.context'||p.command==='snapshot'));
   if(keep&&!immediate&&!s.closed){assert.equal(f.timers.size,1);f.ack(2);assert.equal(f.timers.size,0);}
  }finally{f.client.dispose();assert.equal(f.timers.size,0);}
 }
 const invalid=observations.filter(({edge,retries,closed,code,timers,contexts})=>{
  const retry=['newer-push','immediate-accepted','immediate-ready','immediate-frame','wrong-ack','no-send'].includes(edge);
  const keep=retry&&edge!=='no-send';
  return retries!==Number(retry)||closed===keep||code!==(keep?null:4002)||
   timers!==(edge.startsWith('immediate-')?0:1)||contexts!==(keep?2:1);
 });
 assert.deepEqual(invalid,[],'shared socket proof and retry lifetime: '+JSON.stringify(invalid));
 for(const proofAt of [9999,10000]){
  let now=0;
  const f=contextFixture({now:()=>now}),retries=[];
  f.client.subscribeWallpaperRetry(seq=>{retries.push(seq);f.context(seq+1);});
  try{
   assert.equal(f.context(1),true);
   const [original]=f.timers.values();
   f.client.setVisible(true);
   now=5000;
   const proof=f.client.testConnection(),{probeId}=f.socket.sent.at(-1);
   assert.equal(typeof probeId,'string');
   now=proofAt;
   f.socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId,
    snapshot:{...f.snapshot(),provenance:{kind:'ymcc-native',pid:123}}});
   assert.equal((await proof).pid,123);
   now=10000;f.ack(1,'wallpaper-context-accepted',{appId:'480'});
   if(proofAt<10000){
    assert.deepEqual(retries,[1]);assert.equal(f.socket.closed,false);
    original.action();
    assert.deepEqual([...f.timers.values()].map(t=>t.delay),[10000]);
    now=12000;
    const retryProof=f.client.testConnection(),{probeId}=f.socket.sent.at(-1);
    f.socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,probeId,
     snapshot:{...f.snapshot(2),provenance:{kind:'ymcc-native',pid:123}}});
    assert.equal((await retryProof).pid,123);
    now=20000;f.ack(2,'wallpaper-context-accepted',{appId:'480'});
    assert.deepEqual(retries,[1],'a second timely proof must not buy another retry');
   }else assert.deepEqual(retries,[],'a probe delivered at expiry cannot qualify a local retry');
   assert.equal(f.socket.closeCode,4002);
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[250]);
   assert.deepEqual(f.socket.sent.filter(p=>p.command!=='snapshot').map(p=>[p.command,p.contextSeq]),
    proofAt<10000?[['wallpaper.context',1],['wallpaper.context',2]]:[['wallpaper.context',1]]);
  }finally{f.client.dispose();}
  assert.equal(f.timers.size,0);
 }
});
await check('OPEN wallpaper context without response times out and recovers without replay',()=>{
 for(const revoked of [false,true]){
  const f=fixture();f.bootstrap.wallpaperProtocol=1;
  try{
   const sources=[];f.client.deps.transportDisconnected=facts=>sources.push(facts.source);
   f.client.setPassiveDemand('wallpaper',true);
   const old=f.sockets[0];old.emit('open');
   assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:1,appId:'480',visible:true}),true);
   assert.equal(f.timers.size,1);
   f.nativeWindow.__YMCC_DECKY_MIRROR__=revoked?{...f.bootstrap,revoked:true}:{...f.bootstrap,token:'TEST-NEXT'};
   f.fireDelay(10000);
   assert.deepEqual(sources,[revoked?'bootstrap-revoked':'bootstrap-changed']);
   assert.equal(old.closed,true);assert.equal(old.closeCode,undefined);
   assert.equal(f.sockets.length,revoked?1:2);
   f.client.bootstrapChanged();assert.equal(f.sockets.length,revoked?1:2);
   if(!revoked){
    const next=f.sockets[1];next.emit('open');assert.equal(next.sent.length,0);
    assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:2,appId:'481',visible:true}),true);
    next.emit('message',{type:'wallpaper-context-accepted',runId:f.bootstrap.runId,contextSeq:2,appId:'481'});
   }
   assert.equal(f.timers.size,0);
  }finally{f.client.dispose();}
 }
 // A locally invalid selection has no possible correlated host receipt. It
 // cannot create or extend the live lease, or cancel one as a hidden context.
 const admitted=contextFixture();try{
  assert.equal(admitted.context(1,{appId:'0'}),false,'zero app ID cannot start shared recovery');
  assert.equal(admitted.timers.size,0);assert.equal(admitted.socket.sent.length,0);
  assert.equal(admitted.context(2),true);const timer=[...admitted.timers.keys()][0];
  for(const [seq,appId] of [[3,'00000000000000000000'],[3,'18446744073709551616'],[3,'12-3'],[3,480],[3,undefined],[-1,'480'],[1.5,'480'],[Number.MAX_SAFE_INTEGER+1,'480']])
   for(const visible of [true,false])assert.equal(admitted.context(seq,{appId,visible}),false);
  const cycle={};cycle.self=cycle;
  assert.equal(admitted.context(3,{visible:false,cycle}),false,'unsent hide must not cancel a valid lease');
  assert.equal(admitted.socket.sent.length,1);assert.deepEqual([...admitted.timers.keys()],[timer]);
  const unavailable={foreground:false,entry:null,status:'foreground-transport-unavailable'};
  admitted.ack(1,'wallpaper',{...unavailable,appId:'480'});assert.deepEqual([...admitted.timers.keys()],[timer]);
  admitted.ack(2,'wallpaper',{...unavailable,appId:'481'});assert.deepEqual([...admitted.timers.keys()],[timer]);
  admitted.ack(2,'wallpaper',{...unavailable,appId:'480'});assert.equal(admitted.timers.size,0);
  assert.equal(admitted.context(3,{appId:'18446744073709551615'}),true,'full unsigned shortcut ID');
  admitted.ack(3,'wallpaper',{appId:'18446744073709551615'});assert.equal(admitted.timers.size,0);
  assert.equal(admitted.context(4,{appId:'000001'}),true,'preserve host-admitted decimal text');
  assert.equal(admitted.context(5,{appId:'000001',visible:false}),true);
  assert.equal(admitted.timers.size,0);assert.equal(admitted.socket.closed,false);assert.equal(admitted.client.snapshot().connected,true);
 }finally{admitted.client.dispose();}
  const f=contextFixture(),facts=[];
  f.client.deps.transportDisconnected=value=>facts.push(JSON.parse(JSON.stringify(value)));
  let unexpectedRetries=0;const stop=f.client.subscribeWallpaperRetry(()=>{unexpectedRetries++;});
  try{
   assert.equal(f.context(),true);assert.equal(f.timers.size,1);const lease=[...f.timers.keys()][0];
   assert.equal(f.context(2),true);f.ack(1);assert.deepEqual([...f.timers.keys()],[lease]);
   f.fireDelay(10000);assert.equal(f.client.snapshot().connected,false);assert.equal(f.socket.closed,true);
   assert.equal(unexpectedRetries,0,'without a fresh native probe the local retry owner is never invoked');
   assert.equal(f.socket.closeCode,4002,'wallpaper timeout must be visible as a distinct numeric cause to the native broker');
   assert.equal(facts.length,1);assert.equal(facts[0].source,'wallpaper-deadline');
   assert.deepEqual(facts[0].wallpaperDeadline,{firstContextSeq:1,contextSeq:2},'expiry logs the original and last unanswered context without app or session identity');
   assert.equal(f.timers.size,1);f.fireDelay(250);const next=f.sockets.at(-1);next.emit('open');
   assert.equal(f.client.snapshot().connected,true);assert.equal(next.sent.length,0);assert.equal(f.timers.size,0);
   f.context(3);next.emit('message',{type:'wallpaper',runId:f.bootstrap.runId,contextSeq:3,appId:'480',enabled:true,entry:null});assert.equal(f.timers.size,0);
   f.context(4);f.fireDelay(10000);assert.equal(next.closeCode,4002);assert.equal(facts.length,1,'new sequence numbers do not defeat diagnostic deduplication');
   disconnectObservations.push({name:'wallpaper-expired-context',facts});
  }finally{stop();f.client.dispose();assert.equal(f.timers.size,0);}
});
for(const type of ['wallpaper','wallpaper-ready'])await check('correlated '+type+' response settles context transport even when disabled or empty',()=>{
 const f=contextFixture();try{f.context();assert.equal(f.timers.size,1);f.ack(1,type,{enabled:false,entry:null});assert.equal(f.timers.size,0);for(let i=0;i<1000;i++)f.client.sendWallpaper('wallpaper.status',{contextSeq:1,status:'observed'});assert.equal(f.timers.size,0);assert.equal(f.client.snapshot().connected,true);}finally{f.client.dispose();}
});
await check('context deadline is armed before synchronous socket response',()=>{
 const f=contextFixture();try{const send=f.socket.send.bind(f.socket);f.socket.send=value=>{send(value);f.ack(JSON.parse(value).contextSeq);};assert.equal(f.context(),true);assert.equal(f.timers.size,0);assert.equal(f.client.snapshot().connected,true);}finally{f.client.dispose();}
});
await check('HUD snapshot uncorrelated ready wrong seq app and malformed status cannot cancel context deadline',()=>{
 const f=contextFixture();try{f.client.setPassiveDemand('hud',true);f.context();const timer=[...f.timers.keys()][0];for(const message of [{type:'hud-ready'},{type:'hud',contextSeq:1},{type:'snapshot',snapshot:f.snapshot()},{type:'wallpaper-ready',enabled:true},{type:'wallpaper-ready',contextSeq:0,enabled:true},{type:'wallpaper-ready',contextSeq:2,enabled:true},{type:'wallpaper',contextSeq:'1',enabled:true},{type:'wallpaper',contextSeq:1,enabled:'true'},{type:'wallpaper',contextSeq:1,enabled:true,appId:'481'}]){f.socket.emit('message',{...message,runId:f.bootstrap.runId});assert.equal(f.timers.size,1);assert(f.timers.has(timer));}f.ack();assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
await check('newest context owns reply while repeated demand never postpones unanswered deadline',()=>{
 const f=contextFixture();try{f.context();const timer=[...f.timers.keys()][0];for(let seq=2;seq<=1024;seq++)f.context(seq);assert.equal(f.timers.size,1);assert(f.timers.has(timer));f.ack(1);assert.equal(f.timers.size,1);f.ack(1023);assert.equal(f.timers.size,1);f.ack(1024);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
await check('already queued expired context callback cannot revoke a later acknowledged generation',()=>{
 const f=contextFixture();try{f.context();const old=[...f.timers.values()][0].action;f.ack();f.context(2);old();assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,1);f.ack(1);assert.equal(f.timers.size,1);f.ack(2);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
for(const boundary of ['hide','wallpaper-off','close','bootstrap','dispose'])await check('context deadline cleanup at '+boundary+' ignores a late callback',()=>{
 const f=contextFixture();try{f.context();const old=[...f.timers.values()][0].action;let next;
  if(boundary==='hide')f.context(2,{visible:false});
  if(boundary==='wallpaper-off'){f.client.setPassiveDemand('hud',true);f.client.setPassiveDemand('wallpaper',false);}
  if(boundary==='close'){f.socket.close();f.fireDelay(250);next=f.sockets.at(-1);next.emit('open');}
  if(boundary==='bootstrap'){f.bootstrap.runId='run-2';f.bootstrap.token='NEW-TEST';f.client.bootstrapChanged();next=f.sockets.at(-1);next.emit('open');}
  if(boundary==='dispose')f.client.dispose();
  assert.equal(f.timers.size,0);const count=f.sockets.length;old();assert.equal(f.timers.size,0);assert.equal(f.sockets.length,count);assert.equal(f.client.snapshot().connected,boundary!=='dispose');
  if(boundary==='bootstrap'){f.context(2);f.socket.emit('message',{type:'wallpaper-ready',runId:'run-1',contextSeq:2,enabled:true});assert.equal(f.timers.size,1);next.emit('message',{type:'wallpaper-ready',runId:'run-2',contextSeq:2,enabled:true});assert.equal(f.timers.size,0);}
 }finally{f.client.dispose();}
});
await check('a stale hidden context cannot cancel a newer visible context deadline',()=>{
 const f=contextFixture();try{f.context(2);f.context(1,{visible:false});assert.equal(f.timers.size,1);f.ack(1);assert.equal(f.timers.size,1);f.ack(2);assert.equal(f.timers.size,0);}finally{f.client.dispose();}
});
await check('local context serialization failure does not arm a transport deadline',()=>{
 const f=contextFixture();try{const cyclic={};cyclic.self=cyclic;assert.equal(f.context(1,{cyclic}),false);assert.equal(f.timers.size,0);assert.equal(f.client.snapshot().connected,true);}finally{f.client.dispose();}
});
await check('context send exception clears its deadline and keeps only original recovery',()=>{
 const f=contextFixture();try{f.socket.send=()=>{throw Error('Inert context send failure');};assert.equal(f.context(),false);assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,250);}finally{f.client.dispose();}
});
async function verifySharedWallpaperOutage(){
 let now=0;
 const f=fixture({now:()=>now}),facts=[],retired=[],delays=[250,1000,3000,10000,30000,30000];
 const runId=f.bootstrap.runId,context=seq=>f.client.sendWallpaper('wallpaper.context',{contextSeq:seq,appId:'480',visible:true});
 const emit=(socket,type,body={})=>socket.emit('message',{type,runId,...body});
 const proof=revision=>({...f.snapshot(revision),runId,provenance:{kind:'ymcc-native',pid:123}});
 const fire=delay=>{now+=delay;f.fireDelay(delay);};
 f.client.deps.transportDisconnected=value=>facts.push(JSON.parse(JSON.stringify(value)));
 f.bootstrap.wallpaperProtocol=1;f.bootstrap.hudProtocol=1;
 try{
  f.client.setPassiveDemand('wallpaper',true);f.client.setVisible(true);
  let socket=f.sockets.at(-1);socket.readyState=1;socket.emit('open');emit(socket,'snapshot',{snapshot:proof(1)});
  assert(f.client.connectionVerified(runId));
  for(let seq=1;seq<=delays.length;seq++){
   assert(context(seq));
   let remaining=10000,writeId;
   if(seq===1){
    const write=f.client.mutate('fan.setEnabled',{enabled:true}).catch(error=>error);
    writeId=socket.sent.findLast(message=>message.command==='fan.setEnabled')?.id;assert(writeId);
    fire(4000);remaining-=4000;assert.match((await write)?.message??'',/未确认/);
   }
   const probe=f.client.testConnection().catch(error=>error);
   const probeId=socket.sent.findLast(message=>message.probeId)?.probeId;assert(probeId);
   assert.deepEqual([...f.timers.values()].map(t=>t.delay).sort(),[10000,15000,15000]);
   retired.push({socket,seq,probeId,writeId,callbacks:[...f.timers.values()].map(t=>t.action)});
   now+=remaining;f.fireDelay(10000);
   assert.match((await probe)?.message??'',/壁纸状态响应超时/);
   assert.equal(socket.closeCode,4002);assert.equal(f.client.connectionVerified(runId),false);
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[delays[seq-1]]);
   fire(delays[seq-1]);socket=f.sockets.at(-1);socket.readyState=1;socket.emit('open');
   for(const old of retired){
    for(const callback of old.callbacks)callback();
    emit(old.socket,'snapshot',{snapshot:proof(99999),probeId:old.probeId});
    emit(old.socket,'wallpaper-context-accepted',{contextSeq:old.seq,appId:'480'});
    if(old.writeId)emit(old.socket,'reply',{id:old.writeId,ok:true});
   }
   assert.equal(socket.closed,false);assert.equal(f.client.connectionVerified(runId),false);
   assert.equal(socket.sent.filter(message=>message.command!=='snapshot').length,0,'New peers do not replay wallpaper requests or settings writes');
   assert.deepEqual([...f.timers.values()].map(t=>t.delay),[15000]);
  }
  const nextSeq=delays.length+1;
  assert(context(nextSeq));
  emit(socket,'wallpaper-context-accepted',{contextSeq:nextSeq,appId:'480'});
  assert.deepEqual([...f.timers.values()].map(t=>t.delay),[15000],'Transport receipt is not snapshot proof');
  assert.equal(f.client.connectionVerified(runId),false);
  emit(socket,'snapshot',{snapshot:proof(2)});
  assert.equal(f.client.connectionVerified(runId),true);assert.equal(f.client.snapshot().snapshot.revision,2);
  assert.equal(f.timers.size,0);
  assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setEnabled').length,1);
  assert.equal(facts.length,1,'Repeated correlated deadlines do not repeat the same diagnosis');
  assert(facts[0].probePending&&facts[0].snapshotPending);
  disconnectObservations.push({name:'wallpaper-and-snapshot-sustained-outage',facts,closeCodes:retired.map(r=>r.socket.closeCode),retryDelays:delays,
   replayedWrites:0,verified:true,timers:f.timers.size,simulatedMs:now});
 }finally{f.client.dispose();assert.equal(f.timers.size,0);assert(f.sockets.every(s=>s.closed));}
}
await check('wallpaper timeout never replays an uncertain business write',async()=>{
 const f=contextFixture();try{f.client.setVisible(true);f.socket.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot()});f.context();const pending=f.client.mutate('fan.setEnabled',{enabled:true}).then(()=>null,error=>error);f.fireDelay(4000);assert.equal(typeof (await pending)?.message,'string');f.fireDelay(10000);f.fireDelay(250);const next=f.sockets.at(-1);next.emit('open');assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setEnabled').length,1);assert.equal(next.sent.some(m=>m.command==='wallpaper.context'||m.command==='fan.setEnabled'),false);next.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot(2)});assert.equal(f.timers.size,0);}finally{f.client.dispose();}
 await verifySharedWallpaperOutage();
});

// Field 2026-10-31: Steam's document survives a deliberate YMCC exit. Recovery
// must reacquire a fresh native binding even if its notification was missed.
await check('YMCC restart while both views are hidden reacquires current state without an old write',async()=>{
 const f=fixture();f.bootstrap.wallpaperProtocol=1;
 try{
  const old=f.connect();f.client.setPassiveDemand('wallpaper',true);
  assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:1,appId:'480',visible:true}),true);
  const pending=f.client.mutate('fan.setEnabled',{enabled:false}).then(()=>null,error=>error);
  const write=old.sent.find(m=>m.command==='fan.setEnabled');
  const oldDeadlines=[...f.timers.values()].map(t=>t.action);
  old.close();assert.equal(typeof (await pending)?.message,'string');
  const retiredRetry=[...f.timers.values()][0].action;
  f.client.setVisible(false);f.client.setPassiveDemand('wallpaper',false);
  Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12346/mirror',token:'NEW-TEST-ONLY',runId:'run-restarted'});
  // No bootstrapChanged edge: both consumers were hidden while YMCC restarted.
  for(const callback of [...oldDeadlines,retiredRetry])callback();
  old.emit('message',{type:'reply',runId:'run-1',id:write.id,ok:true});
  old.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(9999)});
  assert.equal(f.sockets.length,1);assert.equal(f.timers.size,0);
  assert.equal(f.client.snapshot().snapshot,null);
  f.client.setPassiveDemand('wallpaper',true);
  const current=f.sockets.at(-1);assert.equal(f.sockets.length,2);
  assert.ok(current.url.startsWith(f.bootstrap.endpoint+'?'));current.emit('open');
  assert.equal(f.client.snapshot().connected,true);assert.equal(current.sent.length,0);
  assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:2,appId:'480',visible:true}),true);
  current.emit('message',{type:'wallpaper-ready',runId:f.bootstrap.runId,contextSeq:2,enabled:true});
  f.client.setVisible(true);
  const snapshot={...f.snapshot(),runId:f.bootstrap.runId,generation:2};
  current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot});
  assert.equal(f.client.snapshot().snapshot.runId,'run-restarted');
  assert.equal(f.client.snapshot().snapshot.generation,2);assert.equal(f.timers.size,0);
  assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setEnabled').length,1);
 }finally{f.client.dispose();}
 assert.equal(f.timers.size,0);
});
await check('background outage survives capped failures and missed native restart notification',()=>{
 const f=contextFixture();
 try{
  assert.equal(f.context(),true);f.socket.close();
  for(const delay of [250,1000,3000,10000,30000,30000]){f.fireDelay(delay);f.sockets.at(-1).close();}
  assert.equal(f.sockets.length,7);assert.equal(f.timers.size,1);
  Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12347/mirror',token:'REPLACED-TEST-ONLY',runId:'run-after-outage'});
  f.fireDelay(30000);const current=f.sockets.at(-1);current.emit('open');
  assert.ok(current.url.startsWith(f.bootstrap.endpoint+'?'));
  assert.equal(f.client.snapshot().connected,true);assert.equal(current.sent.length,0);
  for(const old of f.sockets.slice(0,-1)){
   old.emit('open');old.emit('message',{type:'wallpaper-ready',runId:'run-1',contextSeq:1,enabled:true});old.close();
  }
  assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:2,appId:'480',visible:true}),true);
  current.emit('message',{type:'wallpaper',runId:f.bootstrap.runId,contextSeq:2,appId:'480',enabled:true,entry:null});
  assert.equal(f.client.snapshot().connected,true);assert.equal(f.timers.size,0);
  assert.ok(f.sockets.flatMap(s=>s.sent).every(m=>m.command.startsWith('wallpaper.')));
 }finally{f.client.dispose();}
});
async function verifyTeardownObserverReentry(){
 for(const edge of ['close','error','protocol','probe-protocol']){
  for(const replacement of ['same-run','new-run']){
   const f=fixture();let active=false,once=false,current=null,newIntent=null,secondWrite=null;
   let oldIntent=null,oldProbe=null;
   try{
    const old=f.connect();old.readyState=1;
    if(edge==='probe-protocol')oldProbe=f.client.testConnection().then(value=>value,error=>error);
    else oldIntent=f.client.mutate('fan.setEnabled',{enabled:false}).then(value=>value,error=>error);
    const oldWrite=old.sent.find(packet=>packet.command==='fan.setEnabled');
    const late=[...f.timers.values()].map(timer=>timer.action);
    const off=f.client.subscribe(state=>{
     if(!active||once)return;
     if(oldProbe?state.connectionTest?.pending!==false:state.busy!==false)return;
     once=true;
     if(replacement==='new-run')Object.assign(f.bootstrap,{endpoint:'ws://127.0.0.1:12346/mirror',token:'CLOSE-REENTRY-TEST',runId:'run-after-close'});
     f.client.bootstrapChanged();current=f.sockets.at(-1);current.readyState=1;current.emit('open');
     current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:{...f.snapshot(3),runId:f.bootstrap.runId,provenance:{kind:'ymcc-native',pid:222}}});
     newIntent=f.client.mutate('fan.setEnabled',{enabled:true}).then(value=>value,error=>error);
     secondWrite=current.sent.findLast(packet=>packet.command==='fan.setEnabled');assert(secondWrite);
    });
    active=true;
    if(edge==='close')old.close();else if(edge==='error')old.emit('error');else old.emit('message','invalid-json');
    for(let n=0;n<40;n++)await Promise.resolve();
    assert.equal(once,true);assert(current);assert.notEqual(current,old);
    assert.equal(current.closed,false,'retired teardown must not close observer replacement');
    assert.equal(f.client.snapshot().connected,true,'retired close must not overwrite replacement connection');
    assert.equal(f.client.snapshot().busy,true,'retired close must not clear a new explicit intent');
    assert.equal(f.client.snapshot().snapshot.runId,f.bootstrap.runId);
    assert.equal(f.client.pending.id,secondWrite.id);assert.equal(old.closed,true);
    if(oldIntent)assert.equal(typeof (await oldIntent).message,'string');
    if(oldProbe)assert.equal(typeof (await oldProbe).message,'string');
    for(const callback of late)callback();
    if(oldWrite)old.emit('message',{type:'reply',runId:'run-1',id:oldWrite.id,ok:true,result:{stale:true}});
    old.emit('message',{type:'snapshot',runId:'run-1',snapshot:f.snapshot(99999)});
    assert.equal(f.client.pending.id,secondWrite.id);assert.equal(current.closed,false);
    current.emit('message',{type:'reply',runId:f.bootstrap.runId,id:secondWrite.id,ok:true,result:{applied:true}});
    assert.equal((await newIntent).applied,true);assert.equal(f.client.snapshot().busy,false);assert.equal(f.timers.size,0);
    assert.equal(f.sockets.flatMap(socket=>socket.sent).filter(packet=>packet.command==='fan.setEnabled').length,oldProbe?1:2,'only distinct explicit intents; never replay old write');
    startupDeadlineRows.push({mode:'teardown-observer-reentry',edge,replacement,newExplicitIntentApplied:true,oldIntentReplayed:false,timers:f.timers.size});
    off();
   }finally{f.client.dispose();if(oldIntent)await oldIntent;if(oldProbe)await oldProbe;if(newIntent)await newIntent;assert.equal(f.timers.size,0);assert(f.sockets.every(socket=>socket.closed));}
  }
 }
}

await check('24 mixed restart cycles fence silent connections old replies deadlines and duplicate edges',async()=>{
 await verifyTeardownObserverReentry();
 const f=fixture();f.bootstrap.wallpaperProtocol=1;f.bootstrap.hudProtocol=1;f.client.setPassiveDemand('wallpaper',true);
 const first=f.sockets.at(-1);first.emit('open');f.client.setVisible(true);
 first.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:f.snapshot()});
 try{
  for(let cycle=0;cycle<24;cycle++){
   const old=f.sockets.at(-1),oldRun=f.bootstrap.runId;
   assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:cycle+1,appId:'480',visible:true}),true);
   const pending=f.client.mutate('fan.setEnabled',{enabled:cycle%2===0}).then(()=>null,error=>error);
   const write=old.sent.findLast(m=>m.command==='fan.setEnabled');
   const late=[...f.timers.values()].map(t=>t.action);
   old.close();assert.equal(typeof (await pending)?.message,'string');assert.equal(f.timers.size,1);
   if(cycle%3===0){
    f.fireDelay([...f.timers.values()][0].delay);
    // A connecting Steam-side WebSocket never reaches OPEN.
    assert.equal(f.timers.size,1);f.fireDelay(10000);
    assert.equal(f.client.snapshot().connected,false);assert.equal(f.timers.size,1);
   }
   late.push(...[...f.timers.values()].map(t=>t.action));
   Object.assign(f.bootstrap,{endpoint:`ws://127.0.0.1:${12400+cycle}/mirror`,token:`TEST-${cycle}`,runId:`run-cycle-${cycle}`});
   if(cycle%2){f.client.bootstrapChanged();f.client.bootstrapChanged();}
   else f.fireDelay([...f.timers.values()][0].delay); // Lost native event.
   const current=f.sockets.at(-1);assert.ok(current.url.startsWith(f.bootstrap.endpoint+'?'));current.emit('open');
   const fresh={...f.snapshot(),runId:f.bootstrap.runId,generation:cycle+2};
   current.emit('message',{type:'snapshot',runId:f.bootstrap.runId,snapshot:fresh});
   assert.equal(f.client.sendWallpaper('wallpaper.context',{contextSeq:cycle+2,appId:'480',visible:true}),true);
   current.emit('message',{type:'wallpaper-ready',runId:f.bootstrap.runId,contextSeq:cycle+2,enabled:true});
   for(const callback of late)callback();
   old.emit('message',{type:'reply',runId:oldRun,id:write.id,ok:true});
   old.emit('message',{type:'snapshot',runId:oldRun,snapshot:{...f.snapshot(999999),runId:oldRun}});old.close();
   assert.equal(current.closed,false);assert.equal(f.client.snapshot().connected,true);
   assert.equal(f.client.snapshot().snapshot.runId,f.bootstrap.runId);
   assert.equal(f.client.snapshot().snapshot.generation,cycle+2);assert.equal(f.timers.size,0);
   assert.equal(f.sockets.flatMap(s=>s.sent).filter(m=>m.command==='fan.setEnabled').length,cycle+1);
  }
 }finally{f.client.dispose();}
 assert.equal(f.timers.size,0);assert.ok(f.sockets.every(s=>s.closed));
});

await writeRaw();if(!stdoutOnly)console.log(`Mirror client tests passed: ${cases.length}`);
