import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import {build} from 'esbuild';

const root=path.resolve(import.meta.dirname,'..');
const bundle=await build({stdin:{contents:`
 import {createPerformanceSimulationSession} from './src/bridge/performanceSimulation';
 import {getSharedPowerLifecycle} from './src/bridge/powerLifecycleState';
 import {defaultContinuousBank} from './src/bridge/performanceControls';
 globalThis.bank=defaultContinuousBank;
 globalThis.session=createPerformanceSimulationSession;
 globalThis.shared=getSharedPowerLifecycle;`,resolveDir:root},bundle:true,write:false,format:'iife',plugins:[{name:'isolated-performance-boundaries',setup(b){
 const ports={
  ipc:'export const isNativeRuntime=globalThis.host.native, invoke=(...args)=>globalThis.host.invoke(...args), on=(...args)=>globalThis.host.on(...args);',
  api:'export const powerLifecycle={get:()=>globalThis.host.invoke("power.lifecycle")};',
  performanceSchedule:'export const getContinuousPerformanceSnapshot=(...args)=>globalThis.host.read(...args), updateContinuousPerformanceControls=(...args)=>globalThis.host.write(...args);',
  yeman:'export const detectPerformanceTemplate=()=>globalThis.host.template();',
 };
 b.onResolve({filter:/^\.\/(ipc|api|performanceSchedule|yeman)$/},a=>({path:a.path.slice(2),namespace:'memory-port'}));
 b.onLoad({filter:/.*/,namespace:'memory-port'},a=>({contents:ports[a.path]}));
}}]});

const ready={phase:'ready',known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:19,
 hardwareWritesAllowed:true,inputReady:true,resumeReady:true,notificationPending:false};
const closed={...ready,hardwareWritesAllowed:false};
const next={...ready,generation:5,suspendSerial:8,observedNotificationSequence:12,publicationRevision:20};
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
const clone=x=>structuredClone(x);
const flush=()=>new Promise(resolve=>setImmediate(resolve));

async function fixture(native=true){
 const handlers=new Map(),initial={mode:'manual',tdp:20,tdpCeiling:30};
 const f={native,fact:ready,reads:[],writes:0,applied:0,
  persisted:{side:'ac',identity:{revision:'disk',generation:1,side:'ac',scope:'global'},bank:initial,controls:{ac:initial,dc:initial},
   powerScheme:'balance',hyperThreadMode:'default',frameRates:{ac:{fps:60},dc:{fps:40}},hardwareMinimum:2,hardwareMaximum:100},
  invoke(cmd){assert.equal(cmd,'power.lifecycle');return Promise.resolve(clone(this.fact));},
  on(event,cb){handlers.set(event,cb);return()=>handlers.delete(event);},
  publish(fact){this.fact=fact;handlers.get('power.lifecycleChanged')?.(clone(fact));},
  async read(scope,side,signal,access){this.reads.push(access);const value=clone(this.persisted);if(side){value.side=side;value.identity.side=side;value.bank=value.controls[side];}const hold=this.holdRead;this.holdRead=undefined;this.readEntered?.resolve();await hold?.promise;return value;},
  async write(identity,patch,admit,edit){
   this.writes++;
   this.queued?.resolve();await this.holdBefore?.promise;
   if(edit){assert.deepEqual(Array.from(edit.powerScope),[this.fact.generation,this.fact.suspendSerial,this.fact.observedNotificationSequence]);await edit.confirm();}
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
 if(native)assert.equal(f.shared().hardwareWritesAllowed,true);
 await f.session.read();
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
 ['withdrawal while queued prevents commit',async f=>{await edit(f);f.queued=deferred();f.holdBefore=deferred();const save=f.session.save();await f.queued.promise;f.fact=closed;f.holdBefore.resolve();await assert.rejects(save);assert.equal(f.applied,0);}],
 ['withdrawal after commit does not confirm or replay',async f=>{await edit(f);f.committed=deferred();f.holdAfter=deferred();const save=f.session.save();await f.committed.promise;f.publish(next);f.holdAfter.resolve();await assert.rejects(save);assert.equal(f.applied,1);assert.equal(f.session.dirty(),true);await assert.rejects(f.session.save());assert.equal(f.applied,1);}],
 ['closing the session drops an in-flight receipt',async f=>{await edit(f);f.committed=deferred();f.holdAfter=deferred();const save=f.session.save();await f.committed.promise;f.session.dispose();f.holdAfter.resolve();await assert.rejects(save);assert.equal(f.session.current(),null);assert.equal(f.applied,1);}],
 ['late reset template cannot mutate a retired draft',async f=>{await edit(f);f.templateEntered=deferred();f.holdTemplate=deferred();const reset=f.session.reset();await f.templateEntered.promise;f.publish(next);f.holdTemplate.resolve();await assert.rejects(reset);assert.equal(f.session.current().bank.tdp,22);}],
 ['browser draft is independent of Native power',async f=>{await edit(f);assert.equal((await f.session.save()).bank.tdp,22);assert.equal(f.applied,1);},false],
];
for(const [name,run,native] of cases){const f=await fixture(native);try{await run(f);console.log(`PASS ${name}`);}finally{f.session.dispose();}}
console.log(`${cases.length} cases passed (real TS session and shared power source; settings/Native I/O mocked)`);
