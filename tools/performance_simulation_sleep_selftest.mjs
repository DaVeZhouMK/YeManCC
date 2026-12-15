import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
import path from 'node:path';
import {build} from 'esbuild';
import {createPerformanceMemoryFixture} from './fixtures/performance_memory_fixture.mjs';

const root=path.resolve(import.meta.dirname,'..');
const windowSource=readFileSync(path.join(root,'src/components/PerformanceSimulationWindow.vue'),'utf8').split('</script>')[0].replace(/^<script[^>]*>/,'');
const windowTree=ts.createSourceFile('window.ts',windowSource,ts.ScriptTarget.Latest,true);
const statements=windowTree.statements.map(statement=>statement.getText(windowTree));
const windowLifecycle=statements.filter(text=>/^(let initialReadCurrent:|async function (loadInitialSource|restore)\(|onMounted\(|let observedPowerKey=|if\(isNativeRuntime\)contextStops\.push)/.test(text));
assert.equal(windowLifecycle.filter(text=>/^(onMounted|let observedPowerKey|if\(isNativeRuntime\)contextStops)/.test(text)).length,3);
const bundle=await build({stdin:{contents:`
 import {createPerformanceSimulationSession} from './src/bridge/performanceSimulation';
 import {isNativeRuntime} from './src/bridge/ipc';
 import {captureSharedPowerPublicationPermit,onSharedPowerLifecycle,getSharedPowerLifecycle} from './src/bridge/powerLifecycleState';
 import {defaultContinuousBank} from './src/bridge/performanceControls';
 globalThis.bank=defaultContinuousBank;
 globalThis.session=createPerformanceSimulationSession;
 globalThis.shared=getSharedPowerLifecycle;
 globalThis.windowLifecycle=(session)=>{
  let alive=true,mounted=false,sourceTicket=0;
  const source={value:null},error={value:''},saved={value:false},confirmation={value:null},busy={value:false};
  const root={value:null},props={},contextStops=[];
  const noop=()=>{},ownsDialog=()=>true,captureKeyFeedbackControlChange=()=>noop;
  const window={addEventListener:noop},document={addEventListener:noop},scaleObserver={observe:noop},workbenchFeedback={show:noop};
  const resize=noop,pageCommand=noop,key=noop,visibility=noop,reconcileWidth=noop,stopSweep=noop,nextTick=async()=>{},focusFirstEditor=noop;
  const acceptSource=value=>{source.value=value;};
  let mount;
  const onMounted=callback=>{mount=callback;};
  ${windowLifecycle.join('\n')}
  return {mount,source,error,restore:typeof restore==='function'?restore:undefined,dispose(){alive=false;mounted=false;++sourceTicket;for(const stop of contextStops)stop();}};
 };`,resolveDir:root,loader:"ts"},bundle:true,write:false,format:'iife',plugins:[{name:'isolated-performance-boundaries',setup(b){
 const ports={
  ipc:'export const isNativeRuntime=globalThis.host.native, invoke=(...args)=>globalThis.host.invoke(...args), on=(...args)=>globalThis.host.on(...args);',
  api:'export const powerLifecycle={get:()=>globalThis.host.invoke("power.lifecycle")};',
  performanceSchedule:'export const getContinuousPerformanceSnapshot=(...args)=>globalThis.host.read(...args), updateContinuousPerformanceControls=(...args)=>globalThis.host.write(...args);',
  yeman:'export const detectPerformanceTemplate=()=>globalThis.host.template();',
 };
 b.onResolve({filter:/^\.\/(?:src\/bridge\/)?(ipc|api|performanceSchedule|yeman)$/},a=>({path:path.basename(a.path),namespace:'memory-port'}));
 b.onLoad({filter:/.*/,namespace:'memory-port'},a=>({contents:ports[a.path]}));
}}]});

const ready={phase:'ready',known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:19,
 hardwareWritesAllowed:true,inputReady:true,resumeReady:true,notificationPending:false};
const closed={...ready,hardwareWritesAllowed:false};
const next={...ready,generation:5,suspendSerial:8,observedNotificationSequence:12,publicationRevision:20};
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
const clone=x=>structuredClone(x);
const flush=()=>new Promise(resolve=>setImmediate(resolve));

async function fixture(native=true,initialPower=ready,load=true){
 const handlers=new Map(),initial={mode:'manual',tdp:20,tdpCeiling:30};
 const f={native,fact:initialPower,reads:[],writes:0,applied:0,
  persisted:{side:'ac',identity:{revision:'disk',generation:1,side:'ac',scope:'global'},bank:initial,controls:{ac:initial,dc:initial},
   powerScheme:'balance',hyperThreadMode:'default',frameRates:{ac:{fps:60},dc:{fps:40}},hardwareMinimum:2,hardwareMaximum:100},
  invoke(cmd){assert.equal(cmd,'power.lifecycle');return Promise.resolve(clone(this.fact));},
  on(event,cb){handlers.set(event,cb);return()=>handlers.delete(event);},
  publish(fact){this.fact=fact;handlers.get('power.lifecycleChanged')?.(clone(fact));},
  async read(scope,side,signal,access){this.reads.push(access);const value=clone(this.persisted);if(side){value.side=side;value.identity.side=side;value.bank=value.controls[side];}const hold=this.holdRead;this.holdRead=undefined;this.readEntered?.resolve();await hold?.promise;return value;},
  async write(identity,patch,admit,edit,submitted){
   this.writes++;
   const submittedRevision=this.fact.publicationRevision;
   this.queued?.resolve();await this.holdBefore?.promise;
   if(edit){assert.deepEqual(Array.from(edit.powerScope),[this.fact.generation,this.fact.suspendSerial,this.fact.observedNotificationSequence]);await edit.confirm();}
   if(submitted){assert.equal(submitted.publication,submittedRevision);assert.ok(submitted.current());}
   if(!admit())throw Error('retired before commit');
   this.applied++;
   this.persisted.bank.tdp=patch.tdp;
   this.committed?.resolve();await this.holdAfter?.promise;
   return clone(this.persisted);
  },
  async template(){this.templateEntered?.resolve();await this.holdTemplate?.promise;return 'portable';},
 };
 const context={host:f,AbortController,setTimeout,clearTimeout,queueMicrotask,console};
 context.window=context;
 vm.runInNewContext(bundle.outputFiles[0].text,context);
 Object.assign(initial,{...context.bank('ac'),...initial});
 f.session=context.session();f.shared=context.shared;
 await flush();
 f.mountWindow=()=>context.windowLifecycle(f.session);
 if(load)await f.session.read();
 return f;
}
async function edit(f,tdp=22){const source=f.session.current();await f.session.commit(source.identity,{tdp});}

const cases=[
 ['same scope saves; reads are read-only',async f=>{await edit(f);assert.equal((await f.session.save()).bank.tdp,22);assert.equal(f.applied,1);assert.ok(f.reads.every(x=>x==='read-only'));assert.equal(f.session.dirty(),false);}],
 ['late new-side read cannot replace or poison draft cache',async f=>{await edit(f);const hold=f.holdRead=deferred();f.readEntered=deferred();const read=f.session.read('dc');await f.readEntered.promise;f.publish(next);hold.resolve();await assert.rejects(read);assert.equal(f.session.current().side,'ac');assert.equal(f.session.current().bank.tdp,22);f.persisted.controls.dc={...f.persisted.controls.dc,tdp:27};assert.equal((await f.session.read('dc')).bank.tdp,27);assert.equal(f.writes,0);}],
 ['metadata-only publication preserves an in-flight read',async f=>{const hold=f.holdRead=deferred();f.readEntered=deferred();const read=f.session.read('dc');await f.readEntered.promise;f.publish({...ready,publicationRevision:20});hold.resolve();assert.equal((await read).side,'dc');}],
 ['denied power cannot reset a draft',async f=>{await edit(f);f.publish(closed);await assert.rejects(f.session.reset());assert.equal(f.session.current().bank.tdp,22);assert.equal(f.writes,0);}],
 ['new Ready cannot renew old draft',async f=>{await edit(f);f.publish(next);await assert.rejects(f.session.save());assert.equal(f.writes,0);assert.equal(f.session.dirty(),true);await f.session.restore();await edit(f,23);assert.equal((await f.session.save()).bank.tdp,23);}],
 ['Native denial before UI notification closes the old draft',async f=>{await edit(f);f.fact=closed;await assert.rejects(f.session.save());assert.equal(f.writes,0);assert.equal(f.shared().hardwareWritesAllowed,false);}],
 ['same Native stamp does not regrant the local draft',async f=>{await edit(f);const old=f.shared().admissionRevision;f.fact=closed;await assert.rejects(f.session.save());f.fact=ready;f.publish(ready);await flush();assert.equal(f.shared().hardwareWritesAllowed,true);assert.notEqual(f.shared().admissionRevision,old);await assert.rejects(f.session.save());assert.equal(f.writes,0);}],
 ['new publication with the same scope cannot renew a queued Save',async f=>{
  await edit(f);f.queued=deferred();f.holdBefore=deferred();const save=f.session.save();await f.queued.promise;
  f.fact={...ready,publicationRevision:20};f.holdBefore.resolve();
  await assert.rejects(save);assert.equal(f.applied,0);assert.equal(f.session.dirty(),true);
 }],
 ['late Save receipt under a newer publication leaves the draft pending',async f=>{
  await edit(f);f.committed=deferred();f.holdAfter=deferred();const save=f.session.save();await f.committed.promise;
  f.publish({...ready,publicationRevision:20});f.holdAfter.resolve();
  await assert.rejects(save);assert.equal(f.applied,1);assert.equal(f.writes,1);assert.equal(f.session.dirty(),true);
 }],
 ['withdrawal while queued prevents commit',async f=>{await edit(f);f.queued=deferred();f.holdBefore=deferred();const save=f.session.save();await f.queued.promise;f.fact=closed;f.holdBefore.resolve();await assert.rejects(save);assert.equal(f.applied,0);}],
 ['withdrawal after commit does not confirm or replay',async f=>{await edit(f);f.committed=deferred();f.holdAfter=deferred();const save=f.session.save();await f.committed.promise;f.publish(next);f.holdAfter.resolve();await assert.rejects(save);assert.equal(f.applied,1);assert.equal(f.session.dirty(),true);await assert.rejects(f.session.save());assert.equal(f.applied,1);}],
 ['closing the session drops an in-flight receipt',async f=>{await edit(f);f.committed=deferred();f.holdAfter=deferred();const save=f.session.save();await f.committed.promise;f.session.dispose();f.holdAfter.resolve();await assert.rejects(save);assert.equal(f.session.current(),null);assert.equal(f.applied,1);}],
 ['Ready publication turnover retires a pending Restore',async f=>{
  await edit(f);
  const hold=f.holdRead=deferred();f.readEntered=deferred();
  const restore=f.session.restore();await f.readEntered.promise;
  f.publish({...ready,publicationRevision:20});await flush();
  hold.resolve();await assert.rejects(restore);
  assert.equal(f.session.current().bank.tdp,22);assert.equal(f.writes,0);
  assert.equal((await f.session.restore()).bank.tdp,20);
 }],
 ['Ready publication turnover retires a pending Reset',async f=>{
  await edit(f);
  f.templateEntered=deferred();f.holdTemplate=deferred();
  const reset=f.session.reset();await f.templateEntered.promise;
  f.publish({...ready,publicationRevision:20});await flush();
  f.holdTemplate.resolve();await assert.rejects(reset);
  assert.equal(f.session.current().bank.tdp,22);assert.equal(f.writes,0);
 }],
 ['late reset template cannot mutate a retired draft',async f=>{await edit(f);f.templateEntered=deferred();f.holdTemplate=deferred();const reset=f.session.reset();await f.templateEntered.promise;f.publish(next);f.holdTemplate.resolve();await assert.rejects(reset);assert.equal(f.session.current().bank.tdp,22);}],
 ['browser draft is independent of Native power',async f=>{await edit(f);assert.equal((await f.session.save()).bank.tdp,22);assert.equal(f.applied,1);},false],
];
const failures=[];
let passed=0;
async function check(name,run){
 try{await run();++passed;console.log(`PASS ${name}`);}catch(error){failures.push(name);console.error(`FAIL ${name}`,error);}
}
for(const [name,run,native] of cases)await check(name,async()=>{
 const f=await fixture(native);try{await run(f);}finally{f.session.dispose();}
});
for(const initiallyClosed of [true,false])await check('simulation window loads after '+(initiallyClosed?'cold denial':'superseded first read'),async()=>{
 const f=await fixture(true,initiallyClosed?closed:ready,false);
 const view=f.mountWindow();
 const old=initiallyClosed?null:(f.holdRead=deferred());
 try{
  void view.mount();await flush();
  assert.equal(view.source.value,null);
  assert.equal(f.reads.length,initiallyClosed?0:1);
  f.persisted.bank.tdp=24;
  f.publish(next);await flush();
  assert.equal(view.source.value?.bank.tdp,24,JSON.stringify({power:f.shared(),error:view.error.value,reads:f.reads}));
  old?.resolve();await flush();
  assert.equal(view.source.value?.bank.tdp,24,JSON.stringify({power:f.shared(),error:view.error.value,reads:f.reads}));
  f.publish({...next,publicationRevision:21});await flush();
  assert.equal(f.reads.length,initiallyClosed?1:2);
 }finally{old?.resolve();view.dispose();f.session.dispose();}
});
await check('first read follows a same-scope Ready republication without reloading the draft',async()=>{
 const f=await fixture(true,ready,false),view=f.mountWindow(),old=f.holdRead=deferred();
 try{
  view.mount();await flush();assert.equal(f.reads.length,1);
  f.publish(ready);await flush();assert.equal(f.reads.length,1);
  f.persisted.bank.tdp=26;
  f.publish({...ready,publicationRevision:20});await flush();
  assert.equal(view.source.value?.bank.tdp,26);
  old.resolve();await flush();
  assert.equal(f.session.current()?.bank.tdp,26);
  assert.equal(view.error.value,'');
  f.publish({...ready,publicationRevision:21});await flush();assert.equal(f.reads.length,2);
 }finally{old.resolve();view.dispose();f.session.dispose();}
});
await check('unmount drops the first receipt and ignores later Ready',async()=>{
 const f=await fixture(true,ready,false),view=f.mountWindow(),old=f.holdRead=deferred();
 try{
  view.mount();await flush();assert.equal(f.reads.length,1);
  view.dispose();f.session.dispose();
  old.resolve();await flush();f.publish(next);await flush();
  assert.equal(view.source.value,null);assert.equal(f.session.current(),null);assert.equal(f.reads.length,1);
 }finally{old.resolve();view.dispose();f.session.dispose();}
});
await check('explicit Restore owns the source while an older first read is pending',async()=>{
 const f=await fixture(true,ready,false),view=f.mountWindow(),old=f.holdRead=deferred();
 try{
  view.mount();await flush();assert.equal(f.reads.length,1);
  f.persisted.bank.tdp=28;
  const replacement=f.holdRead=deferred();f.readEntered=deferred();
  const restored=view.restore({});await f.readEntered.promise;
  old.resolve();await flush();
  assert.equal(view.source.value,null);assert.equal(f.session.current(),null);
  replacement.resolve();await restored;
  assert.equal(view.source.value?.bank.tdp,28);assert.equal(f.session.current()?.bank.tdp,28);
  assert.equal(f.reads.length,2);assert.equal(f.writes,0);
 }finally{old.resolve();f.holdRead?.resolve();view.dispose();f.session.dispose();}
});
await check('new Ready resumes initial loading after explicit Restore loses its permit',async()=>{
 const f=await fixture(true,ready,false),view=f.mountWindow(),old=f.holdRead=deferred();
 const pendingRestore=deferred();
 try{
  view.mount();await flush();
  f.holdRead=pendingRestore;f.readEntered=deferred();
  const restored=view.restore({});await f.readEntered.promise;
  f.persisted.bank.tdp=29;
  f.publish(next);await flush();assert.equal(f.reads.length,2);
  pendingRestore.resolve();await restored;await flush();
  assert.equal(view.source.value?.bank.tdp,29);assert.equal(f.reads.length,3);
  old.resolve();await flush();assert.equal(f.session.current()?.bank.tdp,29);
 }finally{old.resolve();pendingRestore.resolve();view.dispose();f.session.dispose();}
});
await check('first read resumes after Restore loses its Ready publication',async()=>{
 const f=await fixture(true,ready,false),view=f.mountWindow(),firstRead=f.holdRead=deferred();
 const restoreRead=deferred();
 try{
  view.mount();await flush();assert.equal(f.reads.length,1);
  f.holdRead=restoreRead;f.readEntered=deferred();
  const restored=view.restore({});await f.readEntered.promise;
  assert.equal(f.reads.length,2);
  f.persisted.bank.tdp=29;
  f.publish({...ready,publicationRevision:20});await flush();
  assert.equal(f.reads.length,2);assert.equal(view.source.value,null);
  firstRead.resolve();await flush();
  assert.equal(view.source.value,null);assert.equal(f.session.current(),null);
  restoreRead.resolve();await restored;await flush();
  assert.equal(f.reads.length,3);
  assert.equal(view.source.value?.bank.tdp,29);
  assert.equal(f.session.current()?.bank.tdp,29);
  assert.equal(view.error.value,'');assert.equal(f.writes,0);
 }finally{firstRead.resolve();restoreRead.resolve();view.dispose();f.session.dispose();}
});
for(const edge of ['current publication','publication advances before backup commit','publication advances before profile commit','publication advances after profile commit']){
 await check(`dedicated profile: ${edge}`,async()=>{
  const advanced={...ready,publicationRevision:20};
  const f=createPerformanceMemoryFixture({dedicated:true,gameActive:true,ports:{lifecycle:ready,
   beforeCustomWriteCommit:path=>{
    if((edge.includes('before backup')&&path.endsWith('.bak'))||
       (edge.includes('before profile')&&path.endsWith('game-custom.json')))f.publishRuntimePower(advanced);
   },
   afterCustomWrite:path=>{if(edge.includes('after')&&path.endsWith('game-custom.json'))f.publishRuntimePower(advanced);},
  }});
  const stop=f.observePower();
  try{
   await flush();
   const power=f.readRuntimePower();
   const owner={scope:f.powerWriteScope(power),publication:power.publicationRevision,key:f.sharedPowerOperationKey(power),
    current:()=>f.readRuntimePower()?.publicationRevision===power.publicationRevision};
   const previous=await f.schedule.getContinuousPerformanceSnapshot('dedicated','ac',undefined,'read-only');
   const write=f.schedule.updateContinuousPerformanceControls(previous.identity,{frameRate:{fps:77}},()=>true,undefined,owner);
   if(edge==='current publication')await write;else await assert.rejects(write);
   const expectedWrites=edge.includes('before backup')?0:edge.includes('before profile')?1:2;
   assert.equal(f.effects.filter(effect=>effect==='file-save').length,expectedWrites);
   const stored=await f.schedule.getContinuousPerformanceSnapshot('dedicated','ac',undefined,'read-only');
   assert.equal(stored.frameRates.ac.fps,expectedWrites===2?77:previous.frameRates.ac.fps);
   if(edge!=='current publication')assert.deepEqual(f.hardwareWrites,[]);
  }finally{stop();}
 });
}
assert.deepEqual(failures,[]);
console.log(`${passed} cases passed (real TS session and shared power source; settings/Native I/O mocked)`);
