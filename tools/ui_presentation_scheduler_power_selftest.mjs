// Actual shared power source + UI lifecycle + scheduler, one VM/clock.
// Only DOM/time and native IPC are inert; no App, devices or installed files.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {createRequire} from 'node:module';
const root=process.cwd(),req=createRequire(path.join(root,'package.json')),{build}=req('esbuild');
const args=process.argv.slice(2);if(args[0]==='--media-ipc-case'){await mediaIpcSource(args);}else if(args[0]==='--media-power-case'){await mediaPowerSource(args);}else{
assert(args.length===2&&args[0]==='--out'&&path.isAbsolute(args[1]));const out=args[1];assert(!fs.existsSync(out));fs.mkdirSync(out,{recursive:true});
const compiled=await build({stdin:{contents:"export * as life from './src/bridge/uiLifecycle';export * as scheduler from './src/scheduler';export * as power from './src/bridge/powerLifecycleState';",resolveDir:root,loader:'ts'},bundle:true,write:false,metafile:true,format:'cjs',platform:'browser',plugins:[{name:'only-inert-native-power-port',setup(b){b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]ipc\.ts$/},()=>({loader:'ts',contents:"export function invoke(name,args){return globalThis.__native.read(name,args)}export function on(name,callback){const listener=e=>callback(e.detail);window.addEventListener('ipc:'+name,listener);return()=>window.removeEventListener('ipc:'+name,listener)}"}));}}]});
fs.writeFileSync(path.join(out,'compiled.cjs'),compiled.outputFiles[0].text);fs.writeFileSync(path.join(out,'metafile.json'),JSON.stringify(compiled.metafile,null,2));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),inputs=['src/scheduler.ts','src/bridge/uiLifecycle.ts','src/bridge/powerLifecycleState.ts'].map(p=>({path:path.join(root,p),sha256:sha(fs.readFileSync(path.join(root,p)))}));
const ready=(generation=1,revision=1,extra={})=>({known:true,phase:'ready',generation,publicationRevision:revision,observedNotificationSequence:revision,notificationPending:false,inputReady:true,hardwareWritesAllowed:true,...extra});
const flush=async()=>{for(let i=0;i<100;++i)await Promise.resolve();};
async function fixture(holdInitial=false){
 let now=0,serial=0;const timers=new Map(),handlers=new Map(),calls=[],taskCalls=[],timerOps=[];let heldResolve=null,hold=holdInitial;const native={state:ready(),read(name){assert.equal(name,'power.lifecycle','no native write or unrelated query allowed');calls.push({name,at:now});const captured=structuredClone(native.state);return hold?new Promise(r=>{heldResolve=()=>r(captured);}):Promise.resolve(captured);}};
 class Target{failEvent=null;addEventListener(name,fn){if(this.failEvent===name){this.failEvent=null;throw Error('injected subscription failure');}if(!handlers.has(name))handlers.set(name,new Set());handlers.get(name).add(fn);}removeEventListener(name,fn){handlers.get(name)?.delete(fn);}dispatchEvent(e){for(const fn of [...(handlers.get(e.type)??[])])fn(e);return true;}}
 const window=new Target(),document=new Target();document.visibilityState='visible';
 const timer=(lane)=>(fn,ms)=>{const id=++serial;timers.set(id,{fn,at:now+Math.max(0,ms),lane});timerOps.push(['set',lane,now,ms]);if(lane==='scheduler')assert([...timers.values()].filter(t=>t.lane===lane).length<=1,'one periodic scheduler timer');return id;};
 const clear=id=>{timers.delete(id);};window.setTimeout=timer('scheduler');window.clearTimeout=clear;
 const module={exports:{}},sandbox={module,exports:module.exports,window,document,console,queueMicrotask,Promise,AbortController,structuredClone,performance:{now:()=>now},setTimeout:timer('shared-source'),clearTimeout:clear,__native:native,CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}}};
 vm.runInNewContext(compiled.outputFiles[0].text,sandbox,{filename:'actual-ui-scheduler-power.cjs'});const {life,scheduler,power}=module.exports;
 const reconciliation=life.startUiPowerReconciliation();await flush();
 const f={life,scheduler,power,timers,calls,taskCalls,timerOps,window,document,native,
  register(name,period=100,options={},run){return scheduler.registerScheduledTask(name,period,run||(()=>taskCalls.push([name,now])),options);},
  async publish(value){native.state=structuredClone(value);window.dispatchEvent({type:'ipc:power.lifecycleChanged',detail:value});await flush();},
  async event(name){window.dispatchEvent({type:name,detail:{}});await flush();},
  async releaseRead(){hold=false;heldResolve?.();heldResolve=null;await flush();},
  jump(to){assert(to>=now);now=to;},get now(){return now;},
  async advance(to){assert(to>=now);let steps=0;for(;;){await flush();const entry=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0]).find(([,t])=>t.at<=to);if(!entry)break;assert(++steps<10000,'timer/pump loop');now=Math.max(now,entry[1].at);timers.delete(entry[0]);entry[1].fn();}now=to;await flush();},
  async stop(){for(const name of scheduler.getScheduledTaskNames())scheduler.unregisterScheduledTask(name);reconciliation.stop();await flush();assert.equal(timers.size,0,'all owned timers returned');assert.equal(power.getSharedPowerLifecycleDiagnostics().subscriberCount,0,'all shared subscriptions returned');assert.equal([...handlers].filter(([n])=>['ipc:power.lifecycleChanged','ipc:power.suspending','ipc:power.resuming','ipc:power.resumed'].includes(n)).reduce((n,[,s])=>n+s.size,0),0,'shared-source IPC listeners returned');}
 };return f;
}
const results=[];async function test(name,run,hold=false){const f=await fixture(hold),facts={};try{await run(f,facts);results.push({name,pass:true,facts});}catch(e){results.push({name,pass:false,error:e.stack??String(e),facts});}finally{await f.stop();}}
await test('initial-unknown-does-not-start-periodic-work',async(f,facts)=>{f.register('cold',100,{pauseWhenHidden:false,runImmediately:true});await flush();assert.equal(f.taskCalls.length,0);assert.equal([...f.timers.values()].filter(t=>t.lane==='scheduler').length,0);await f.releaseRead();assert.equal(f.taskCalls.length,1);facts.initialReads=f.calls.length;assert.equal(f.calls.length,1,'UI and scheduler share the same original source read');},true);
await test('late retired timer cannot replace the current wake timer',async f=>{
  const scheduled=()=>[...f.timers.entries()].filter(([,t])=>t.lane==='scheduler');
  const stop=f.register('periodic-read',100,{releaseReadOnPowerChange:true});
  const [[oldId,old]]=scheduled();
  await f.publish(ready(1,2,{phase:'suspended',hardwareWritesAllowed:false,inputReady:false,suspendSerial:1}));
  assert.equal(scheduled().length,0);
  await f.publish(ready(1,3,{suspendSerial:1}));
  const [[currentId]]=scheduled();
  assert.notEqual(currentId,oldId);
  const timerOps=f.timerOps.length;
  old.fn();await flush();
  assert.deepEqual(scheduled().map(([id])=>id),[currentId],'retired delivery must leave the current timer armed');
  assert.equal(f.timerOps.length,timerOps,'retired delivery does not arm another timer');
  await f.advance(100);
  assert.deepEqual(f.taskCalls,[['periodic-read',100]]);
  stop();
});
await test('hidden-ready-background-continues-but-suspend-stops-it',async(f,facts)=>{f.register('background',100,{pauseWhenHidden:false});await f.event('ipc:window.hidden');await f.advance(500);assert.equal(f.taskCalls.length,5);await f.publish(ready(2,2,{phase:'suspending',inputReady:false,hardwareWritesAllowed:false}));const before=f.taskCalls.length;await f.advance(10000);assert.equal(f.taskCalls.length,before,'held power cannot keep background periodic work active');assert.equal([...f.timers.values()].filter(t=>t.lane==='scheduler').length,0);await f.publish(ready(2,3));assert.equal(f.taskCalls.length,before+1,'one current run instead of catch-up');await f.advance(10100);assert.equal(f.taskCalls.length,before+2);facts.heldPeriodicCalls=0;facts.commonPowerReads=f.calls.length;});
await test('same-generation-pending-pauses-ui-and-all-periodic-display-work',async f=>{f.register('display',100,{pauseWhenHidden:true});await f.advance(100);await f.publish(ready(1,2,{notificationPending:true,hardwareWritesAllowed:false}));assert.equal(f.life.isUiVisible(),false);const before=f.taskCalls.length;await f.advance(1000);assert.equal(f.taskCalls.length,before);await f.publish(ready(1,3));assert.equal(f.life.isUiVisible(),true);assert.equal(f.taskCalls.length,before+1);});
await test('reentrant-power-visibility-delivers-only-the-current-edge',async(f,facts)=>{
 const held=(generation,revision)=>ready(generation,revision,{phase:'suspending',hardwareWritesAllowed:false,inputReady:false,suspendSerial:generation});
 await f.publish(held(2,2));
 let successor=held(3,4);const delivered=[];
 const first=f.life.onUiVisibilityChange((_value,source)=>{
  if(source!=='power'||!successor)return;
  const next=successor;successor=null;void f.publish(next);
 });
 const second=f.life.onUiVisibilityChange((value,source)=>{
  if(source==='power')delivered.push([value.powerGeneration,value.visible]);
 });
 try{
  await f.publish(ready(2,3,{suspendSerial:2}));
  facts.holdWins=[...delivered];
  assert.deepEqual(delivered,[[3,false]],'a later subscriber must not restart on the superseded Ready');
  assert.equal(f.life.isUiVisible(),false);
  await f.publish(ready(3,5,{suspendSerial:3}));
  assert.deepEqual(delivered,[[3,false],[3,true]],'current Ready resumes presentation once');
  successor=ready(4,7,{suspendSerial:4});
  await f.publish(held(4,6));
  facts.readyWins=delivered.slice(2);
  assert.deepEqual(facts.readyWins,[[4,true]],'a superseded Suspend must not stop the current presentation');
  assert.equal(f.life.isUiVisible(),true);
 }finally{second();first();}
});
for(const mode of ['suspend','coalesced-ready','readback-pending'])await test(`scheduler-start-follows-current-power-during-dispatch:${mode}`,async(f,facts)=>{
 const old=ready(2,2,{suspendSerial:3});await f.publish(old);
 const next=ready(2,3,{suspendSerial:4});
 let registered=false;
 // Registered before the scheduler: dispatch can reach this observer while
 // the scheduler still holds the preceding notification's admission.
 const off=f.power.onSharedPowerLifecycle(state=>{
  if(registered||!(mode==='readback-pending'?state.scopeReadbackPending:state.observedNotificationSequence===3))return;
  registered=true;
  f.register('during-dispatch',100,{runImmediately:true,pauseWhenHidden:false});
  facts.callsInsideEarlierSubscriber=f.taskCalls.length;
 },{observeSuspendSerial:true,observeNotificationSequence:true});
 f.register('anchor',100);
 try{
  if(mode==='readback-pending'){
   f.window.dispatchEvent({type:'ipc:power.resumed',detail:{generation:2,readbackScope:{suspendSerial:4,notificationSequence:3}}});
   await flush();assert.equal(f.power.getSharedPowerLifecycle()?.scopeReadbackPending,true);
  }else await f.publish(mode==='suspend'?{...next,phase:'suspending',inputReady:false,hardwareWritesAllowed:false}:next);
  assert.equal(registered,true);
  assert.equal(facts.callsInsideEarlierSubscriber,0,'public source has advanced; immediate registration cannot use the old scheduler gate');
  if(mode!=='coalesced-ready'){
   assert.deepEqual(f.taskCalls,[],'no task starts while the current scope is held or needs a readback');
   assert.equal([...f.timers.values()].filter(t=>t.lane==='scheduler').length,0);
   await f.publish(mode==='suspend'?ready(2,4,{suspendSerial:4}):next);
  }
  assert.deepEqual(f.taskCalls,[['during-dispatch',0]],'the same registered task runs once at current Ready without another hint');
  await f.advance(100);assert.deepEqual(f.taskCalls,[['during-dispatch',0],['anchor',100],['during-dispatch',100]],'periodic work keeps its original cadence');
 }finally{off();}
});
await test('presentation-ready-without-device-admission-remains-operable',async f=>{await f.publish(ready(2,2,{inputReady:false,hardwareWritesAllowed:false}));f.register('settings',100,{pauseWhenHidden:true,runImmediately:true});await flush();assert.equal(f.life.isUiVisible(),true);assert.equal(f.taskCalls.length,1);assert.equal(f.power.getSharedPowerLifecycle().hardwareWritesAllowed,false);});
await test('same-scope reentrant readmission releases the serial periodic pump',async(f,facts)=>{
 const snapshot=ready(2,2,{suspendSerial:3});
 await f.publish(snapshot);
 let release,signal,nested=0;
 const held=new Promise(resolve=>{release=resolve;});
 const off=f.power.onSharedPowerLifecycle(state=>{
  if(state.publicationRevision!==4||state.hardwareWritesAllowed!==false)return;
  nested++;
  void f.publish({...snapshot,publicationRevision:5});
 });
 try{
  f.register('held',100,{runImmediately:true,releaseReadOnPowerChange:true},async s=>{
   if(signal){f.taskCalls.push(['fresh',f.now]);return;}
   signal=s;await held;if(!s.aborted)f.taskCalls.push(['old-result']);
  });
  f.register('queued',100,{runImmediately:true});await flush();
  assert(signal);assert.deepEqual(f.taskCalls,[]);
  const before=f.power.getSharedPowerLifecycle();
  await f.publish({...snapshot,publicationRevision:3});
  assert.equal(signal.aborted,false);assert.deepEqual(f.taskCalls,[]);
  await f.publish({...snapshot,publicationRevision:4,hardwareWritesAllowed:false});
  const after=f.power.getSharedPowerLifecycle();
  assert.equal(nested,1);assert.equal(after.hardwareWritesAllowed,true);
  assert.equal(after.admissionRevision,before.admissionRevision+1);
  assert.deepEqual([after.generation,after.suspendSerial,after.observedNotificationSequence],[before.generation,before.suspendSerial,before.observedNotificationSequence]);
  facts.beforeLateReply={aborted:signal.aborted,calls:[...f.taskCalls]};
  assert.deepEqual(facts.beforeLateReply,{aborted:true,calls:[['queued',0]]});
  release();await flush();assert.deepEqual(f.taskCalls,[['queued',0]]);
  await f.advance(100);
  assert.deepEqual(f.taskCalls,[['queued',0],['fresh',100],['queued',100]]);
 }finally{release();off();}
});
await test('same-scope fan metadata does not interrupt confirmed Ready rechecks',async(f,facts)=>{
 const base=ready(2,2,{suspendSerial:3});
 await f.publish(base);
 let update='fan';const delivered=[];
 const offFirst=f.power.onSharedPowerLifecycle(()=>{}, {onReadyRecheck:()=>{
  if(update==='fan')void f.publish({...base,publicationRevision:3,fanStartupWakeGeneration:9,fanStartupWakeBoundary:'current'});
  else if(update==='readmit'){
   update='idle';
   const current=f.power.getSharedPowerLifecycle();
   void f.publish({...current,publicationRevision:4,hardwareWritesAllowed:false});
   void f.publish({...current,publicationRevision:5});
  }else if(update==='suspend')void f.publish(ready(3,6,{phase:'suspended',suspendSerial:4,inputReady:false,hardwareWritesAllowed:false}));
 }});
 const offSecond=f.power.onSharedPowerLifecycle(()=>{}, {onReadyRecheck:state=>delivered.push([state.generation,state.publicationRevision,state.fanStartupWakeGeneration])});
 try{
  const before=f.calls.length;
  f.power.requestSharedPowerLifecycleReconcile('same-scope-fan-metadata');await flush();
  facts.afterFan=[...delivered];
  assert.deepEqual(delivered,[[2,3,9]],'the later recheck receives the latest same-scope snapshot');
  assert.equal(f.calls.length,before+1,'same-scope fan metadata does not require a second read');
  update='readmit';f.power.requestSharedPowerLifecycleReconcile('same-scope-readmission');await flush();
  assert.equal(f.power.getSharedPowerLifecycle()?.hardwareWritesAllowed,true);
  assert.equal(f.power.getSharedPowerLifecycle()?.publicationRevision,5);
  assert.deepEqual(delivered,[[2,3,9]],'same-scope readmission does not continue an invalidated Ready recheck');
  update='suspend';f.power.requestSharedPowerLifecycleReconcile('new-suspend');await flush();
  assert.equal(f.power.getSharedPowerLifecycle()?.phase,'suspended');
  assert.deepEqual(delivered,[[2,3,9]],'a new suspend must interrupt the old Ready recheck');
 }finally{offSecond();offFirst();}
});
await test('new-scope-hint-holds-periodic-work-until-current-readback',async f=>{
 const old=ready(2,2,{suspendSerial:3,inputReady:false,hardwareWritesAllowed:false});
 const current={...old,publicationRevision:3,observedNotificationSequence:3,suspendSerial:4};
 await f.publish(old);
 let release,signal;const held=new Promise(resolve=>{release=resolve;});
 try{
  f.register('old-read',100,{runImmediately:true,releaseReadOnPowerChange:true},async s=>{
   if(signal){f.taskCalls.push(['fresh-read',f.now]);return;}
   signal=s;await held;if(!s.aborted)f.taskCalls.push(['old-publication']);
  });
  f.register('next',100,{runImmediately:true});await flush();
  f.window.dispatchEvent({type:'ipc:power.resumed',detail:{generation:2,readbackScope:{suspendSerial:4,notificationSequence:3}}});
  await flush();
  assert.equal(signal?.aborted,true,'the old read must be released even if no device permission was cached');
  assert.equal(f.life.isUiVisible(),false,'a pending scope holds presentation until current Ready');
  assert.equal(f.power.getSharedPowerLifecycle()?.suspendSerial,3,'a hint cannot synthesize a current Ready');
  await f.advance(500);
  assert.deepEqual(f.taskCalls,[],'no periodic work while the only snapshot belongs to the old scope');
  await f.publish(current);
  assert.equal(f.life.isUiVisible(),true,'current Ready restores presentation without device permission');
  assert.deepEqual(f.taskCalls,[['next',500],['fresh-read',500]],'matching Ready resumes overdue tasks once without device permission');
  release();await flush();
  assert.equal(f.taskCalls.length,2,'the retired read cannot publish after recovery');
 }finally{release();await flush();}
});
await test('lost-ready-publication-recovers-periodic-work-from-native-readback',async f=>{
 const old=ready(2,2,{suspendSerial:3});
 const current=ready(2,3,{suspendSerial:4});
 await f.publish(old);
 f.register('background',250,{pauseWhenHidden:false});
 f.window.dispatchEvent({type:'ipc:power.resumed',detail:{generation:2,readbackScope:{suspendSerial:4,notificationSequence:3}}});
 await flush();
 assert.equal(f.power.getSharedPowerLifecycle()?.scopeReadbackPending,true);
 assert.equal(f.power.getSharedPowerLifecycle()?.hardwareWritesAllowed,false);
 await f.advance(999);
 assert.deepEqual(f.taskCalls,[],'an older Ready read may not settle the newer scope');
 f.native.state=current; // The final event is lost; the original retry must recover it.
 await f.advance(1000);
 assert.equal(f.power.getSharedPowerLifecycle()?.scopeReadbackPending,undefined);
 assert.deepEqual(f.taskCalls,[['background',1000]],'a current read releases the original task once');
 await f.advance(1250);
 assert.deepEqual(f.taskCalls,[['background',1000],['background',1250]],'the normal scheduler cadence resumes');
});
await test('suspend-during-await-does-not-start-the-next-due-task',async f=>{let release;const held=new Promise(r=>{release=r;});f.register('held',100,{runImmediately:true},()=>{f.taskCalls.push(['held']);return held;});f.register('after',100,{runImmediately:true});await flush();await f.publish(ready(2,2,{phase:'suspended',hardwareWritesAllowed:false,inputReady:false}));release();await flush();assert.deepEqual(f.taskCalls.map(r=>r[0]),['held']);await f.publish(ready(2,3));assert.deepEqual(f.taskCalls.map(r=>r[0]),['held','after']);});
await test('merged-suspend-releases-an-opted-in-read-but-keeps-a-transaction-serialized',async f=>{
 await f.publish(ready(2,2,{suspendSerial:1}));let releaseRead,releaseWrite;
 const read=new Promise(resolve=>{releaseRead=resolve;});const write=new Promise(resolve=>{releaseWrite=resolve;});
 try{
  f.register('read',100,{runImmediately:true,releaseReadOnPowerChange:true},async signal=>{f.taskCalls.push(['read']);await read;if(!signal?.aborted)f.taskCalls.push(['published']);});
  f.register('write',100,{runImmediately:true},async()=>{f.taskCalls.push(['write']);await write;f.taskCalls.push(['write-receipt']);});
  f.register('after',100,{runImmediately:true});await flush();
  await f.publish(ready(2,3,{suspendSerial:1,observedNotificationSequence:2}));assert.deepEqual(f.taskCalls.map(r=>r[0]),['read']);
  await f.publish(ready(2,4,{suspendSerial:2}));assert.deepEqual(f.taskCalls.map(r=>r[0]),['read','write']);
  await f.publish(ready(2,5,{suspendSerial:3}));assert.deepEqual(f.taskCalls.map(r=>r[0]),['read','write']);
  releaseRead();await flush();assert.deepEqual(f.taskCalls.map(r=>r[0]),['read','write']);
  releaseWrite();await flush();assert.deepEqual(f.taskCalls.map(r=>r[0]),['read','write','write-receipt','after']);
 }finally{releaseRead();releaseWrite();await flush();}
});
await test('same-scope readmission releases reads without releasing a submitted write',async(f,facts)=>{
 const snapshot=ready(2,2,{suspendSerial:3});await f.publish(snapshot);
 const before=f.power.getSharedPowerLifecycle();
 let finish;const held=new Promise(resolve=>{finish=resolve;});
 const off=f.power.onSharedPowerLifecycle(state=>{
  if(state.publicationRevision===4&&state.hardwareWritesAllowed===false)void f.publish({...snapshot,publicationRevision:5});
 });
 try{
  f.register('original-write',1000,{runImmediately:true},async()=>{
   f.taskCalls.push(['original-write']);await held;f.taskCalls.push(['receipt']);
  });
  f.register('next-write',1000,{runImmediately:true});
  f.register('monitor-read',100,{runImmediately:true,releaseReadOnPowerChange:true});
  await f.publish({...snapshot,publicationRevision:3});
  assert.deepEqual(f.taskCalls,[['original-write']],'an ordinary publication keeps the pump serial');
  await f.publish({...snapshot,publicationRevision:4,hardwareWritesAllowed:false});
  const after=f.power.getSharedPowerLifecycle();
  assert.equal(after.hardwareWritesAllowed,true);
  assert.equal(after.admissionRevision,before.admissionRevision+1);
  assert.deepEqual([after.generation,after.suspendSerial,after.observedNotificationSequence],[before.generation,before.suspendSerial,before.observedNotificationSequence]);
  facts.beforeReceipt=[...f.taskCalls];
  assert.deepEqual(facts.beforeReceipt,[['original-write'],['monitor-read',0]],'current reads must not wait for a retired power admission to settle');
  finish();await flush();
  assert.deepEqual(f.taskCalls,[['original-write'],['monitor-read',0],['receipt'],['next-write',0]],'the next write still waits for the original receipt');
 }finally{finish();off();await flush();}
});
await test('pending ingress releases the read pump even when write admission was already closed',async f=>{
 const snapshot=ready(2,2,{suspendSerial:3,hardwareWritesAllowed:false});
 await f.publish(snapshot);
 const before=f.power.getSharedPowerLifecycle();
 let finish;const held=new Promise(resolve=>{finish=resolve;});
 try{
  f.register('held-transaction',1000,{runImmediately:true},async signal=>{
   assert.equal(signal,undefined);f.taskCalls.push(['transaction']);await held;f.taskCalls.push(['receipt']);
  });
  f.register('next-transaction',1000,{runImmediately:true});
  f.register('monitor-read',100,{runImmediately:true,releaseReadOnPowerChange:true});
  await f.publish({...snapshot,publicationRevision:3});
  assert.deepEqual(f.taskCalls,[['transaction']],'Ready metadata cannot release the pump');
  await f.publish({...snapshot,publicationRevision:4,observedNotificationSequence:3,notificationPending:true});
  assert.equal(f.power.getSharedPowerLifecycle()?.notificationPending,true);
  assert.equal(f.power.getSharedPowerLifecycle()?.admissionRevision,before.admissionRevision);
  await f.advance(100);
  assert.deepEqual(f.taskCalls,[['transaction']],'no reads or writes before current Ready');
  await f.publish({...snapshot,publicationRevision:5,observedNotificationSequence:3});
  assert.equal(f.power.getSharedPowerLifecycle()?.admissionRevision,before.admissionRevision);
  assert.deepEqual(f.taskCalls,[['transaction'],['monitor-read',100]],'current reads must not wait for the old transaction');
  finish();await flush();
  assert.deepEqual(f.taskCalls,[['transaction'],['monitor-read',100],['receipt'],['next-transaction',100]]);
 }finally{finish();await flush();}
});
await test('notification-only Ready unblocks reads without releasing the write slot',async f=>{
 const snapshot=ready(2,2,{suspendSerial:3});await f.publish(snapshot);
 const admission=f.power.getSharedPowerLifecycle().admissionRevision;
 let finish;const held=new Promise(resolve=>{finish=resolve;});
 try{
  f.register('held-write',1000,{runImmediately:true},async()=>{f.taskCalls.push(['write']);await held;f.taskCalls.push(['receipt']);});
  f.register('next-write',1000,{runImmediately:true});
  f.register('monitor-read',100,{runImmediately:true,releaseReadOnPowerChange:true});
  await f.publish({...snapshot,publicationRevision:3});
  assert.deepEqual(f.taskCalls,[['write']],'metadata keeps the original serialization');
  const successor={...snapshot,publicationRevision:4,observedNotificationSequence:3};
  await f.publish(successor);
  assert.equal(f.power.getSharedPowerLifecycle()?.admissionRevision,admission,'only the notification scope advanced');
  assert.deepEqual(f.taskCalls,[['write'],['monitor-read',0]],'current read proceeds before the old transaction settles');
  await f.publish({...successor,publicationRevision:5});
  assert.deepEqual(f.taskCalls,[['write'],['monitor-read',0]],'repeat Ready does not rerun the read or release a write');
  finish();await flush();
  assert.deepEqual(f.taskCalls,[['write'],['monitor-read',0],['receipt'],['next-write',0]]);
 }finally{finish();await flush();}
});
await test('metadata-publications-do-not-rearm-periodic-timer',async(f,facts)=>{f.register('stable',100,{pauseWhenHidden:false});const before=f.timerOps.length,reads=f.calls.length;for(let i=0;i<1000;++i)await f.publish(ready(1,10+i,{observedNotificationSequence:1}));assert.equal(f.timerOps.length,before);assert.equal(f.calls.length,reads);facts.metadataPublications=1000;facts.extraPeriodicTimers=0;});
await test('a pre-sleep transaction keeps its write slot without blocking current reads',async f=>{
 let finish;const pending=new Promise(resolve=>{finish=resolve;});
 const readOptions={runImmediately:true,releaseReadOnPowerChange:true};
 try{
  const stop=f.register('original-write',1000,{runImmediately:true},async signal=>{
   assert.equal(signal,undefined,'the scheduler does not cancel submitted transactions');
   f.taskCalls.push(['original-write']);await pending;f.taskCalls.push(['receipt']);
  });
  f.register('next-write',1000,{runImmediately:true});
  f.register('monitor-read',100,readOptions);
  await f.publish(ready(1,2,{observedNotificationSequence:1}));
  assert.deepEqual(f.taskCalls,[['original-write']],'same-cycle metadata does not split the pump');
  await f.publish(ready(2,3,{phase:'suspended',suspendSerial:1,hardwareWritesAllowed:false,inputReady:false}));
  assert.deepEqual(f.taskCalls,[['original-write']]);
  await f.publish(ready(2,4,{suspendSerial:1}));
  assert.deepEqual(f.taskCalls,[['original-write'],['monitor-read',0]],'new Ready releases only read work before settlement');
  stop();
  f.register('original-write',1000,readOptions);
  await f.advance(100);
  assert.deepEqual(f.taskCalls,[['original-write'],['monitor-read',0],['monitor-read',100]],'unregister does not free the transaction or its name');
  finish();await flush();await f.advance(100);
  assert.deepEqual(f.taskCalls.slice(3),[['receipt'],['next-write',100],['original-write',100]],'the real receipt releases the transaction slot exactly once');
 }finally{finish();await flush();}
});
for(const retire of ['unregister','replace'])await test(`retired registration releases unrelated reads without releasing its write slot:${retire}`,async f=>{
 let finish;
 const held=new Promise(resolve=>{finish=resolve;});
 const stop=f.register('write',1000,{runImmediately:true},async()=>{
  f.taskCalls.push(['old-write']);await held;f.taskCalls.push(['receipt']);
 });
 try{
  f.register('next-write',1000,{runImmediately:true});
  const read={runImmediately:true,releaseReadOnPowerChange:true};
  f.register('monitor-read',100,read);
  await flush();assert.deepEqual(f.taskCalls,[['old-write']]);
  if(retire==='unregister')stop();
  f.register('write',1000,read);
  await flush();
  assert.deepEqual(f.taskCalls,[['old-write'],['monitor-read',0]],'retiring a registration must release unrelated reads even without a delivered power edge');
  finish();await flush();
  const resumed=retire==='replace'?[['write',0],['next-write',0]]:[['next-write',0],['write',0]];
  assert.deepEqual(f.taskCalls,[['old-write'],['monitor-read',0],['receipt'],...resumed],'the original receipt alone releases the write and same-name slots');
 }finally{finish();await flush();}
});
await test('old-disposer-cannot-delete-a-replacement-across-power-cycle',async f=>{const old=f.register('same',100);await f.publish(ready(2,2,{phase:'suspended',hardwareWritesAllowed:false,inputReady:false}));f.register('same',200,{},()=>f.taskCalls.push(['new']));old();await f.publish(ready(2,3));await f.advance(200);assert.deepEqual(f.taskCalls.map(r=>r[0]),['new']);});
await test('synchronous-first-task-unregister-does-not-leak-shared-owner',async f=>{f.register('single',100,{runImmediately:true},()=>f.scheduler.unregisterScheduledTask('single'));await flush();assert.equal(f.scheduler.getScheduledTaskNames().length,0);assert.equal([...f.timers.values()].filter(t=>t.lane==='scheduler').length,0);assert.equal(f.power.getSharedPowerLifecycleDiagnostics().subscriberCount,1,'only original UI power consumer remains');});
await test('failed-binding-does-not-retain-a-ghost-task-or-power-subscriber',async f=>{f.window.failEvent='ui:visibility';assert.throws(()=>f.register('failed',100),/subscription failure/);assert.equal(f.scheduler.getScheduledTaskNames().length,0);assert.equal(f.power.getSharedPowerLifecycleDiagnostics().subscriberCount,1);f.register('recovered',100);await f.advance(100);assert.deepEqual(f.taskCalls.map(r=>r[0]),['recovered']);});
await test('declared-periods-and-single-timer-remain-exact-under-ready',async f=>{for(const [name,period]of [['a',100],['b',250],['c',1000]])f.register(name,period);await f.advance(10000);for(const [name,count]of [['a',100],['b',40],['c',10]])assert.equal(f.taskCalls.filter(r=>r[0]===name).length,count);});
await test('equal-deadlines-preserve-registration-order-and-reentrant-work-joins-once',async f=>{f.register('a',100,{},()=>{f.taskCalls.push(['a']);f.register('c',100,{runImmediately:true});});f.register('b',100);await f.advance(100);assert.deepEqual(f.taskCalls.map(r=>r[0]),['a','b','c']);});
await test('slow-async-completion-skips-missed-slots',async f=>{let release;const held=new Promise(r=>{release=r;});f.register('slow',500,{},()=>{f.taskCalls.push(['slow',f.now]);return held;});await f.advance(500);await f.advance(1300);release();await flush();assert.deepEqual(f.taskCalls,[['slow',500]]);await f.advance(1499);assert.equal(f.taskCalls.length,1);await f.advance(1500);assert.deepEqual(f.taskCalls,[['slow',500],['slow',1500]]);});
await test('long-stall-runs-once-without-catch-up',async f=>{f.register('late',100);f.jump(10000);await f.advance(10000);assert.deepEqual(f.taskCalls,[['late',10000]]);await f.advance(10100);assert.deepEqual(f.taskCalls,[['late',10000],['late',10100]]);});
await test('throw-and-rejection-do-not-starve-other-tasks',async f=>{f.register('throw',100,{},()=>{throw Error('expected');});f.register('reject',100,{},()=>Promise.reject(Error('expected')));f.register('good',100);await f.advance(1000);assert.equal(f.taskCalls.length,10);});
await test('hide-and-final-unregister-do-not-cancel-an-already-started-transaction',async f=>{let release;const held=new Promise(r=>{release=r;});const stop=f.register('transaction',100,{runImmediately:true},async()=>{f.taskCalls.push(['start']);await held;f.taskCalls.push(['finish']);});await f.event('ipc:window.hidden');stop();release();await flush();assert.deepEqual(f.taskCalls.map(r=>r[0]),['start','finish']);assert.equal(f.scheduler.getScheduledTaskNames().length,0);});
await test('same-name-replacement-during-await-keeps-new-instance',async f=>{let release;const held=new Promise(r=>{release=r;});const stop=f.register('same',100,{runImmediately:true},()=>{f.taskCalls.push(['old']);return held;});f.register('same',100,{runImmediately:true},()=>f.taskCalls.push(['new']));stop();release();await flush();assert.deepEqual(f.taskCalls.map(r=>r[0]),['old','new']);});
await test('notification-only-ready-releases-an-opted-in-read-before-its-reply',async f=>{
 const scope={suspendSerial:17};await f.publish(ready(1,2,scope));
 let resolve,signal;const held=new Promise(r=>{resolve=r;});
 f.register('read',100,{runImmediately:true,releaseReadOnPowerChange:true},async s=>{signal=s;await held;if(!s?.aborted)f.taskCalls.push(['old-publication']);});
 f.register('next',100,{runImmediately:true});await flush();
 assert.equal(signal?.aborted,false);assert.deepEqual(f.taskCalls,[]);
 await f.publish(ready(1,3,{...scope,observedNotificationSequence:2}));
 assert.equal(signal.aborted,false,'publication-only metadata must not retire the current read');
 await f.publish(ready(1,4,{...scope,observedNotificationSequence:3}));
 assert.equal(signal.aborted,true,'notification-only Ready must retire the old read');
 assert.deepEqual(f.taskCalls,[['next',0]],'current work can run before the old read settles');
 resolve();await flush();assert.deepEqual(f.taskCalls,[['next',0]],'retired read must not publish');
});
await test('coalesced wake runs one due read after retiring the old wait',async f=>{
 let release,signal,reads=0;const held=new Promise(resolve=>{release=resolve;});
 try{
  f.register('read',100,{runImmediately:true,releaseReadOnPowerChange:true},async s=>{
   if(++reads===1){signal=s;await held;if(s.aborted)return;}
   f.taskCalls.push(['published',f.now]);
  });
  await flush();assert.equal(reads,1);
  f.jump(550);
  await f.publish(ready(2,2,{suspendSerial:2,observedNotificationSequence:2}));
  assert.equal(signal.aborted,true);
  assert.deepEqual(f.taskCalls,[['published',550]],'current Ready runs one already-due slot before the old reply');
  release();await flush();assert.equal(f.taskCalls.length,1);
  await f.advance(599);assert.equal(reads,2);
  await f.advance(600);assert.deepEqual(f.taskCalls,[['published',550],['published',600]]);
 }finally{release();await flush();}
});
await test('cancelled read keeps its due slot when Ready returns before the next period',async f=>{
 let release,oldSignal,reads=0;const held=new Promise(resolve=>{release=resolve;});
 try{
  f.register('read',100,{runImmediately:true,releaseReadOnPowerChange:true,retryRetiredRead:true},async signal=>{
   if(++reads===1){oldSignal=signal;await held;if(signal.aborted)return;}
   f.taskCalls.push(['published',f.now]);
  });
  await flush();assert.equal(reads,1);
  f.jump(10);
  await f.publish(ready(2,2,{phase:'suspending',hardwareWritesAllowed:false,suspendSerial:1}));
  assert.equal(oldSignal.aborted,true);assert.deepEqual(f.taskCalls,[]);
  f.jump(20);
  await f.publish(ready(2,3,{suspendSerial:1}));
  assert.deepEqual(f.taskCalls,[['published',20]],'a retired read must not consume its due slot');
  release();await flush();
  await f.advance(99);assert.deepEqual(f.taskCalls,[['published',20]]);
  await f.advance(100);assert.deepEqual(f.taskCalls,[['published',20],['published',100]]);
 }finally{release();await flush();}
});
await test('the same read slot cannot retry again after a second sleep edge',async f=>{
 let release;const held=new Promise(resolve=>{release=resolve;});const signals=[];
 try{
  f.register('read',100,{runImmediately:true,releaseReadOnPowerChange:true,retryRetiredRead:true},async signal=>{
   signals.push(signal);
   if(signals.length<3)await held;
   if(!signal.aborted)f.taskCalls.push(['published',f.now]);
  });
  await flush();assert.equal(signals.length,1);
  for(const [time,generation,revision,suspendSerial] of [[10,2,2,1],[30,3,4,2]]){
   f.jump(time);
   await f.publish(ready(generation,revision,{phase:'suspending',hardwareWritesAllowed:false,suspendSerial}));
   f.jump(time+10);
   await f.publish(ready(generation,revision+1,{suspendSerial}));
  }
  assert.equal(signals.length,2);assert(signals.every(signal=>signal.aborted));
  release();await flush();assert.deepEqual(f.taskCalls,[]);
  await f.advance(99);assert.equal(signals.length,2);
  await f.advance(100);assert.deepEqual(f.taskCalls,[['published',100]]);
 }finally{release();await flush();}
});
await test('ready-delivered-from-abort-wins-over-the-older-hold',async f=>{
 const successor=ready(2,3,{suspendSerial:1,observedNotificationSequence:3});
 let release,signal;const held=new Promise(resolve=>{release=resolve;});
 try{
  f.register('old-read',100,{runImmediately:true,releaseReadOnPowerChange:true},async s=>{
   signal=s;s.addEventListener('abort',()=>{void f.publish(successor);},{once:true});
   await held;if(!s.aborted)f.taskCalls.push(['old-publication']);
  });
  f.register('next',100,{runImmediately:true});await flush();
  await f.publish(ready(2,2,{phase:'suspending',inputReady:false,hardwareWritesAllowed:false,suspendSerial:1,observedNotificationSequence:2}));
  assert.equal(signal.aborted,true);
  assert.equal(f.power.getSharedPowerLifecycle()?.phase,'ready');
  assert.deepEqual(f.taskCalls,[['next',0]],'the successor Ready must release the pump without another broadcast');
 }finally{release();await flush();}
});
await test('hold-delivered-from-abort-wins-over-the-older-ready',async f=>{
 const suspend=ready(2,3,{phase:'suspending',inputReady:false,hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:3});
 let release,signal;const held=new Promise(resolve=>{release=resolve;});
 try{
  f.register('old-read',100,{runImmediately:true,releaseReadOnPowerChange:true},async s=>{
   signal=s;s.addEventListener('abort',()=>{void f.publish(suspend);},{once:true});
   await held;if(!s.aborted)f.taskCalls.push(['old-publication']);
  });
  f.register('next',100,{runImmediately:true});await flush();
  await f.publish(ready(1,2,{suspendSerial:1,observedNotificationSequence:2}));
  assert.equal(signal.aborted,true);
  assert.equal(f.power.getSharedPowerLifecycle()?.phase,'suspending');
  assert.deepEqual(f.taskCalls,[],'the successor suspend must prevent another scheduled task');
  await f.publish(ready(2,4,{suspendSerial:2,observedNotificationSequence:4}));
  assert.deepEqual(f.taskCalls,[['next',0]],'the next valid Ready must resume the pump');
 }finally{release();await flush();}
});
await test('unregister-and-replacement-return-opted-in-read-ownership',async f=>{
 let resolve,signal;const held=new Promise(r=>{resolve=r;});
 const opts={runImmediately:true,releaseReadOnPowerChange:true};
 const stale=f.register('read',100,opts,async s=>{signal=s;await held;if(!s?.aborted)f.taskCalls.push(['stale']);});
 let currentSignal;
 const current=f.register('read',100,opts,async s=>{currentSignal=s;await held;if(!s?.aborted)f.taskCalls.push(['current']);});
 stale();await flush();
 assert.equal(signal?.aborted,true,'replacement retires only the old read');
 assert.equal(currentSignal?.aborted,false,'stale disposer must leave the replacement in flight');
 current();await flush();
 assert.equal(currentSignal.aborted,true,'removing the last task must release the read without another power broadcast');
 assert.equal(f.power.getSharedPowerLifecycleDiagnostics().subscriberCount,1,'scheduler power subscriber returned');
 f.register('next',100,{runImmediately:true});await flush();assert.deepEqual(f.taskCalls,[['next',0]]);
 resolve();await flush();assert.deepEqual(f.taskCalls,[['next',0]]);
});
const report={status:results.every(r=>r.pass)?'PASS':'FAIL',scope:'actual shared-source, UI lifecycle and scheduler; only IPC/DOM/logical time inert; no App or device execution',inputs,results,sourceDrift:inputs.filter(p=>sha(fs.readFileSync(p.path))!==p.sha256)};fs.writeFileSync(path.join(out,'REPORT.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({status:report.status,results,sourceDrift:report.sourceDrift}));process.exitCode=report.status==='PASS'&&!report.sourceDrift.length?0:1;

}

async function mediaPowerSource(args) {
 const receiptOnly = args.length === 3 && args[2] === '--receipt-only';
 assert(receiptOnly || ((args.length === 4 || (args.length === 5 && args[4] === '--prepare-only')) &&
   args[2] === '--out' && path.isAbsolute(args[3])), 'Expected --out <absolute path> [--prepare-only] or --receipt-only');
 const names = ['sequence-held-read','denial-ready','generation-change','metadata-only','startup-sequence','held-recheck',
   'late-failure','stop','coalesced-ready','same-scope-readmission','reused-stamp-progress','recheck-observer-suspend'];
 const which = args[1];
 assert(which === 'all' || names.includes(which), 'Unknown public media power case');
 const out = args[3];
 if (!receiptOnly) {
  assert(!fs.existsSync(out));
  fs.mkdirSync(out,{recursive:true});
 }
const loaded=[];const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const mocks={ipc:"export class IpcRemoteError extends Error{};export function invoke(name,args){if(name!=='power.lifecycle')throw Error('unexpected native '+name);return globalThis.__mediaPowerRead()}export function on(name,callback){const fn=e=>callback(e.detail);window.addEventListener('ipc:'+name,fn);return()=>window.removeEventListener('ipc:'+name,fn)}",uiSettings:"export const getUiSetting=name=>name==='steamWallpaperDownloadCpuThreshold'?15:true;export const setUiSettings=async()=>{throw Error('settings write forbidden')};export const uiSettingsLoaded=()=>true;",wallpaperPowerPolicy:"export const wallpaperPowerBlocked=()=>false;export const wallpaperPowerReason=()=>'';export const subscribeWallpaperPowerChanged=()=>()=>{};"};
const result=await build({entryPoints:[path.join(root,'tools/shared_game_media_downloads_selftest.ts')],bundle:true,write:false,metafile:true,format:'esm',platform:'node',tsconfig:path.join(root,'tsconfig.json'),plugins:[{name:'memory-only-lower-ports-and-readback',setup(b){b.onLoad({filter:/[\\/]src[\\/]bridge[\\/](ipc|uiSettings|wallpaperPowerPolicy)\.ts$/},args=>{const name=path.basename(args.path,'.ts');return{contents:mocks[name],loader:'ts'};});b.onLoad({filter:/\.(?:ts|js|mjs)$/},args=>{const bytes=fs.readFileSync(args.path);loaded.push({path:args.path,bytes:bytes.length,sha256:sha(bytes)});return{contents:bytes.toString('utf8'),loader:args.path.endsWith('.ts')?'ts':'js',resolveDir:path.dirname(args.path)};});}}]});
 const bundle = result.outputFiles[0].contents;
 const verifyInputs = () => {
  for (const item of loaded) assert.equal(sha(fs.readFileSync(item.path)), item.sha256, 'source drift ' + item.path);
 };
 if (!receiptOnly) {
  fs.writeFileSync(path.join(out,'MEDIA-POWER.mjs'),bundle,{flag:'wx'});
  fs.writeFileSync(path.join(out,'MEDIA-POWER-GRAPH.json'),JSON.stringify({root,which,loaded,metafile:result.metafile,inertPorts:mocks,bundle:{bytes:bundle.length,sha256:sha(bundle)}},null,2)+'\n',{flag:'wx'});
 }
 verifyInputs();
 if (args[4] === '--prepare-only') return;
 const savedArgv = process.argv;
 try {
  const options = receiptOnly ? ['--receipt-only'] : ['--out',out];
  process.argv = [process.execPath, 'MEDIA-POWER.mjs', '--public-power-case', which, ...options];
  const { pathToFileURL } = await import('node:url');
  await import(receiptOnly
    ? 'data:text/javascript;base64,' + Buffer.from(bundle).toString('base64')
    : pathToFileURL(path.join(out,'MEDIA-POWER.mjs')).href);
 } finally {
  process.argv = savedArgv;
 }
 verifyInputs();
}

async function mediaIpcSource(args){
 assert(args.length===4||args.length===5);assert.equal(args[0],'--media-ipc-case');assert.equal(args[2],'--out');assert(path.isAbsolute(args[3]));
 const mode=args[4];
 assert(mode===undefined||mode==='--prepare-only'||mode==='--receipt-only','Unknown media IPC output mode');
 const names=['policy-reply-older-than-progress','policy-lost-return','policy-remote-failure','policy-retry-deadline','policy-retry-revoked-by-sleep','policy-failure-observer-suspend','policy-denied-terminal','policy-read-confirms-same-intent','policy-latest-setting','policy-confirmed-then-queued-notice','policy-confirmed-then-queued-sleep','manual-start-across-suspend','manual-timeout','manual-reply-crosses-notification','stop-bridge-loss','wake-status-read-lost','checkpoint-scope-retirement','wake-status-ready-recheck','wake-status-duplicate-push','wake-status-checkpoint-unreadable','policy-read-crosses-notice','policy-read-timeout-new-notice','pending-ingress-replaces-lost-power-read','settings-during-suspend','read-abort-reentrant-ready','wake-status-ac-after-ready'],which=args[1];assert(which==='all'||names.includes(which),'Unknown actual media IPC case');const out=args[3];assert(!fs.existsSync(out));fs.mkdirSync(out,{recursive:true});
 const ts=req('typescript'),testPath=path.join(root,'tools/shared_game_media_downloads_selftest.ts'),test=fs.readFileSync(testPath,'utf8'),tree=ts.createSourceFile(testPath,test,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),functions=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='publicMediaIpcCase');assert.equal(functions.length,1);const body=functions[0].getText(tree);const loaded=[],sha=b=>crypto.createHash('sha256').update(b).digest('hex');
 const mocks={uiSettings:"export const getUiSetting=name=>name==='steamWallpaperDownloadCpuThreshold'?15:true;export const setUiSettings=async()=>{throw Error('settings write forbidden')};export const uiSettingsLoaded=()=>true;",wallpaperPowerPolicy:"export const wallpaperPowerBlocked=()=>globalThis.__wallpaperBlocked===true;export const wallpaperPowerReason=()=>wallpaperPowerBlocked()?'wallpaper-power-unknown':'';export const subscribeWallpaperPowerChanged=listener=>{const changed=()=>listener(wallpaperPowerBlocked());window.addEventListener('fixture:wallpaper-power',changed);return()=>window.removeEventListener('fixture:wallpaper-power',changed);};"};
 const code="import{strict as assert}from'node:assert';import{MediaDownloads}from'./src/bridge/gameMediaDownloads';import{getSharedPowerLifecycleDiagnostics,onSharedPowerLifecycle}from'./src/bridge/powerLifecycleState';import{rejectAllPending}from'./src/bridge/ipc';\n"+body+"\nexport{MediaDownloads,getSharedPowerLifecycleDiagnostics,onSharedPowerLifecycle,rejectAllPending,publicMediaIpcCase};";
 const result=await build({stdin:{contents:code,resolveDir:root,loader:'ts'},bundle:true,write:false,metafile:true,format:'cjs',platform:'node',plugins:[{name:'actual-ipc-and-memory-preferences-only',setup(b){b.onLoad({filter:/[\\/]src[\\/]bridge[\\/](uiSettings|wallpaperPowerPolicy)\.ts$/},a=>({contents:mocks[path.basename(a.path,'.ts')],loader:'ts'}));b.onLoad({filter:/\.ts$/},a=>{const bytes=fs.readFileSync(a.path);loaded.push({path:a.path,bytes:bytes.length,sha256:sha(bytes)});return{contents:bytes.toString('utf8'),loader:'ts',resolveDir:path.dirname(a.path)};});}}]});
 if(mode!=='--receipt-only') {
  fs.writeFileSync(path.join(out,'IPC-BUNDLE.cjs'),result.outputFiles[0].contents,{flag:'wx'});
 }
 fs.writeFileSync(path.join(out,'IPC-GRAPH.json'),JSON.stringify({loaded,fixture:{path:testPath,sha256:sha(Buffer.from(test)),functionSha256:sha(Buffer.from(body)),functionText:body},metafile:result.metafile,inertPorts:mocks,bundleSha256:sha(result.outputFiles[0].contents)},null,2)+'\n',{flag:'wx'});
 if(mode==='--prepare-only')return;const results=[];const flush=async()=>{for(let i=0;i<120;i++)await Promise.resolve();};
 for(const name of which==='all'?names:[which]){
  let now=0,serial=0;const timers=new Map(),consumerTimers=new Set(),messages=[],handlers=[];
  class Target extends EventTarget{live=new Map();addEventListener(n,f,o){super.addEventListener(n,f,o);if(!this.live.has(n))this.live.set(n,new Set());this.live.get(n).add(f);}removeEventListener(n,f,o){super.removeEventListener(n,f,o);this.live.get(n)?.delete(f);}}
  class Detail extends Event{constructor(type,init){super(type);this.detail=init?.detail;}}
  const bus=new Target(),document=new Target();document.visibilityState='visible';const native={statusRevision:1,enabled:false,pauseReason:'capacity-unavailable',cpuThreshold:15};const power={known:true,phase:'ready',generation:100,hardwareWritesAllowed:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,suspendSerial:0};
  const reply=(m,data)=>{for(const h of handlers)h({data:{id:m.id,...data}});};const event=(name,data)=>{for(const h of handlers)h({data:{event:name,data}});};let heldPolicy=null,statusDrops=0,powerDrops=0;const statusResponses=[];
  const post=m=>{messages.push(m);if(m.cmd==='power.lifecycle'){if(powerDrops>0){--powerDrops;return;}queueMicrotask(()=>reply(m,{result:{...power}}));}else if(m.cmd==='gameMedia.downloads'){if(statusDrops>0){--statusDrops;return;}const queued=statusResponses.shift();queueMicrotask(()=>reply(m,{result:queued??{...native}}));}else if(m.cmd==='gameMedia.background'){
   if(Object.hasOwn(m.args,'enabled')){if(f.holdPolicyOnStatusLoss&&statusDrops>0||!heldPolicy&&(name.startsWith('policy-')||name==='stop-bridge-loss')){heldPolicy=m;return;}Object.assign(native,m.args);delete native.catalog;native.statusRevision++;queueMicrotask(()=>reply(m,{result:{...native}}));}
   else if(m.args.manual!==true&&m.args.cancelManual!==true)throw Error('unexpected background action');
  }else throw Error('unexpected Native command '+m.cmd);};
  bus.chrome={webview:{postMessage:post,addEventListener(n,h){assert.equal(n,'message');handlers.push(h);}}};
  const ClockDate=class extends Date{static now(){return 1794933000000+now;}};const module={exports:{}};const sandbox={module,exports:module.exports,window:bus,document,Event,EventTarget,CustomEvent:Detail,Date:ClockDate,console,Promise,queueMicrotask,structuredClone,AbortController,AbortSignal,performance:{now:()=>now},setTimeout:(fn,ms)=>{const id=++serial;timers.set(id,{fn,at:now+ms});return id;},clearTimeout:id=>timers.delete(id),require:n=>{assert.equal(n,'node:assert');return req(n);}};
  let readAbortHook;
  sandbox.AbortController=class extends AbortController{constructor(){super();if(readAbortHook){this.signal.addEventListener('abort',readAbortHook,{once:true});readAbortHook=undefined;}}};
  vm.runInNewContext(result.outputFiles[0].text,sandbox,{filename:'actual-media-ipc.cjs'});const api=module.exports;
  const f={bus,native,messages,reply,flush,enabled:true,holdPolicyOnStatusLoss:false,get heldPolicy(){return heldPolicy;},dropStatus(count){statusDrops=count;},queueStatus(...responses){statusResponses.push(...responses);},rejectAllPending:api.rejectAllPending,
   pushDownloadStatus(state){event('gameMedia.downloadsChanged',state);},async wallpaperBlocked(blocked){sandbox.__wallpaperBlocked=blocked;bus.dispatchEvent(new Event('fixture:wallpaper-power'));await flush();},
   onReadAbort(hook){readAbortHook=hook;},async publish(patch){Object.assign(power,patch);event('power.lifecycleChanged',{...power});await flush();},
   dropPowerRead(){++powerDrops;},async requestPowerRead(){event('window.focus',{});await flush();},setPower(patch){Object.assign(power,patch);},hasConsumerTimerAt(at){return [...consumerTimers].some(id=>timers.get(id)?.at===at);},
   async advance(to){assert(to>=now);let count=0;for(;;){await flush();const due=[...timers].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0]).find(x=>x[1].at<=to);if(!due)break;assert(++count<1000);now=due[1].at;timers.delete(due[0]);due[1].fn();}now=to;await flush();},
   async start(){const stopPower=api.onSharedPowerLifecycle(()=>{});await flush();f.service=new api.MediaDownloads({workAllowed:()=>sandbox.__wallpaperBlocked!==true,ready:()=>true,enabled:()=>f.enabled,threshold:()=>15,schedule(fn,ms){const id=sandbox.setTimeout(()=>{consumerTimers.delete(id);fn();},ms);consumerTimers.add(id);return id;},cancel(id){consumerTimers.delete(id);sandbox.clearTimeout(id);}});const stopOwner=f.service.start();f.stop=()=>{stopOwner();stopPower();};await flush();}
  };
  let error,record;try{record=await api.publicMediaIpcCase(name,f);f.stop();await flush();assert.equal(timers.size,0,'actual IPC/public/consumer timers must return before fixture cleanup');assert.equal(api.getSharedPowerLifecycleDiagnostics().subscriberCount,0);assert.equal([...bus.live.values()].reduce((n,s)=>n+s.size,0),0,'all actual window subscriptions returned');}
  catch(e){error=e;record={name,passed:false,error:e.stack??String(e),messages};}
  finally{f.stop?.();api.rejectAllPending('fixture final cleanup');await flush();assert.equal(timers.size,0);assert.equal(api.getSharedPowerLifecycleDiagnostics().subscriberCount,0);}
  results.push(record);if(error)break;
 }
 const report={ok:results.length>0&&results.every(r=>r.passed),cases:results,scope:'actual MediaDownloads+actual IPC timers/response dispatch+actual public power source;Native handler/storage and DOM/time explicitly memory-only;no Native/network/OS actions'};fs.writeFileSync(path.join(out,'IPC-RESULT.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report));if(!report.ok)process.exitCode=1;
}
