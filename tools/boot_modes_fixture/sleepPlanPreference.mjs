// Scoped fixture: real Vue declarations and memory-only settings/coordinator ports.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import path from 'node:path';
const {transformSync}=createRequire(path.resolve('package.json'))('esbuild');
const file=process.argv[2]??'src/views/SleepGuardView.vue';
const raw=readFileSync(file), source=raw.toString();
const names=['refreshSleepPlanPreference','onSleepPowerPlanOptimization','reconcileSleepPowerReceipts'];
const selected=names.map((name)=>{
 const match=source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
 assert(match, name); return match[0];
}).join('\n');
const code=transformSync(`${selected}\napi={${names.join(',')}}`,{loader:'ts'}).code;
const R=(value)=>({value});
const ready=(key='a',publicationRevision=1)=>({key,publicationRevision});
const deferred=()=>{let resolve,reject; const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=async()=>{for(let i=0;i<6;i++)await Promise.resolve();};
function rig(initial=false, power=ready()){
 const reads=[], writes=[], readQueue=[], write=deferred(); let cues=0;
 const noop=()=>{};
 const state={busy:R(false),sleepPowerPlanOptimizationEnabled:R(initial),staticWakeViewActive:true,sleepPlanRevision:0,
  sleepPlanWriting:false,sleepPlanLastReadKey:undefined,sleepPlanReadInFlight:R(null),wakePasswordMixed:R(null),staticWakePendingRequest:R(null),
  msg:R(''),staticWakeFeedbackEpoch:0,timeoutReadPowerKey:R('a'),sleepGuardReady:R(false),
  getSharedPowerLifecycle:()=>power,staticWakeReadbackKey:p=>p?.key,ownsSleepProtectionFeedback:()=>true,
  getSleepPowerPlanOptimizationEnabled:(strict)=>{reads.push([power?.key,strict]);return readQueue.shift()?.promise??Promise.resolve(false);},
  setSleepPowerPlanOptimizationEnabled:(value,options)=>{writes.push([value,options.requireReadyPublication]);return write.promise;},
  reconcileStaticWakeReadScope:noop,observeSleepTimeoutScope:noop,reconcileSleepTimeouts:noop,observePowerButtonScope:noop,
  reconcilePowerButtons:noop,observeHibernateScope:noop,reconcileHibernateState:noop,reconcileHibernateSize:noop,reconcileSleepGuardConfig:noop};
 runInNewContext(code,state);
 return {state,reads,writes,write,cues:()=>cues,read:()=>{const d=deferred();readQueue.push(d);return d;},
  refresh:()=>state.api.refreshSleepPlanPreference(),change:p=>{power=p;state.api.reconcileSleepPowerReceipts(p);},
  toggle:()=>state.api.onSleepPowerPlanOptimization(true,()=>{cues++;}),shown:()=>state.sleepPowerPlanOptimizationEnabled.value};
}
const cases=[];
async function test(name,run){try{await run();cases.push({name,pass:true});}catch(error){cases.push({name,pass:false,error:String(error)});}}
await test('Same-click success changes setting and cues once without readback',async()=>{
 const v=rig();const pending=v.toggle();v.write.resolve();await pending;
 assert.deepEqual(v.writes,[[true,true]]);assert.deepEqual(v.reads,[]);assert.equal(v.shown(),true);assert.equal(v.cues(),1);
});
await test('Late success during suspend cannot paint or cue; next Ready reads only',async()=>{
 const v=rig();const pending=v.toggle();v.change(null);v.write.resolve();await pending;
 assert.equal(v.shown(),null);assert.deepEqual(v.reads,[]);assert.equal(v.cues(),0);
 const read=v.read();v.change(ready('b',2));read.resolve(true);await tick();assert.equal(v.shown(),true);
 assert.deepEqual(v.writes,[[true,true]]);assert.deepEqual(v.reads,[['b',true]]);assert.equal(v.cues(),0);
});
await test('Lost save acknowledgement does not read during suspend; next Ready reads persisted OFF',async()=>{
 const v=rig();const pending=v.toggle();v.change(null);v.write.reject(new Error('lost'));await pending;
 assert.equal(v.shown(),null);assert.deepEqual(v.reads,[]);
 v.change(ready('b',2));await tick();assert.equal(v.shown(),false);assert.deepEqual(v.reads,[['b',true]]);
 assert.equal(v.writes.length,1);assert.equal(v.cues(),0);
});
await test('Old-scope read completion cannot publish after Ready changes',async()=>{
 const v=rig(null);const old=v.read();const pending=v.refresh();v.change(null);const fresh=v.read();v.change(ready('b',2));
 old.resolve(true);await pending;await tick();assert.equal(v.shown(),null);fresh.resolve(false);await tick();
 assert.equal(v.shown(),false);assert.deepEqual(v.reads,[['a',true],['b',true]]);
});
await test('Initial unconfirmed scope waits for Ready without guessing a preference',async()=>{
 const v=rig(null,null);await v.refresh();assert.deepEqual(v.reads,[]);assert.equal(v.shown(),null);
 v.change(ready());await tick();assert.deepEqual(v.reads,[['a',true]]);assert.equal(v.shown(),false);
});
await test('Same-scope read failure does not poll; explicit read can recover',async()=>{
 const v=rig(null);const read=v.read();const pending=v.refresh();read.reject(new Error('unreadable'));await pending;await tick();
 v.change(ready());v.change(ready());await tick();
 assert.equal(v.shown(),null);assert.equal(v.reads.length,1);await v.refresh();assert.equal(v.shown(),false);assert.equal(v.reads.length,2);
});
await test('Pre-click read cannot overwrite the confirmed save',async()=>{
 const v=rig();const older=v.read();const read=v.refresh();const pending=v.toggle();v.write.resolve();await pending;
 older.resolve(false);await read;assert.equal(v.shown(),true);assert.equal(v.cues(),1);assert.equal(v.reads.length,1);
});
await test('Same Ready key but a newer publication cannot borrow the old click',async()=>{
 const v=rig();const pending=v.toggle();v.change(ready('a',2));const read=v.read();v.write.resolve();await pending;
 assert.equal(v.shown(),null);assert.equal(v.cues(),0);read.resolve(true);await tick();assert.equal(v.shown(),true);assert.equal(v.writes.length,1);
});
const result={pass:cases.every(c=>c.pass),sourceSha256:createHash('sha256').update(raw).digest('hex'),realWindowsWrites:0,cases};
console.log(JSON.stringify(result,null,2));process.exitCode=result.pass?0:1;
