import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import {build, transformSync} from 'esbuild';
import {readFileSync} from 'node:fs';

const bundle=await build({stdin:{contents:`import * as uv from './src/bridge/undervoltRuntime';import {getSharedPowerLifecycle} from './src/bridge/powerLifecycleState';globalThis.uv=uv;globalThis.getPower=getSharedPowerLifecycle;`,resolveDir:path.resolve(import.meta.dirname,'..')},bundle:true,write:false,format:'iife',plugins:[{name:'isolated-startup-ports',setup(b){
 const ports={
  vue:'export const shallowReactive=x=>x,readonly=x=>x,computed=f=>({get value(){return f()}}),inject=()=>null,onActivated=()=>{},onDeactivated=()=>{},onMounted=()=>{},ref=x=>({value:x}),watch=()=>()=>{};',
  ipc:'export const invoke=(...a)=>host.invoke(...a),on=(...a)=>host.on(...a);',
  cpuctl:'export const probeUndervolt=()=>host.probe(),setUndervolt=(...a)=>host.write(...a);',
 };
 b.onResolve({filter:/^vue$|^\.\/(ipc|cpuctl)$/},a=>({path:a.path.split('/').at(-1),namespace:'ports'}));
 b.onLoad({filter:/.*/,namespace:'ports'},a=>({contents:ports[a.path]}));
}}]});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const ready={phase:'ready',known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:19,hardwareWritesAllowed:true,notificationPending:false};
const newer={...ready,suspendSerial:8,observedNotificationSequence:13,publicationRevision:21};
const identity={vendor:'amd',family:'fixture'};
const capability={supported:true,available:true,offset:{min:-60,max:0,step:1},vendor:'amd',unit:'co_step',scope:{kind:'amd_all_core',planes:[]},identity};
const preference={schema:1,enabled:true,value:-4,vendor:'amd',unit:'co_step',identity};
function fixture(options={}){
 const listeners=new Map(),projectionEntered=deferred(),probeEntered=deferred(),writeEntered=deferred();
 const h={fact:ready,writes:[],trialReads:0,projectionEntered,probeEntered,writeEntered,
  on(name,fn){listeners.set(name,fn);return()=>listeners.delete(name);},
  trialEvent(snapshot){listeners.get('cpu.undervolt.state')?.(snapshot);},
  publish(fact){this.fact=fact;listeners.get('power.lifecycleChanged')?.(structuredClone(fact));},
  async invoke(cmd,_payload,request){
   if(cmd==='power.lifecycle'){projectionEntered.resolve();await options.power?.promise;return structuredClone(this.fact);}
   if(cmd==='cpu.undervolt.begin'&&this.begin)return this.begin(_payload,request);
   if(cmd==='cpu.undervolt.arm'&&this.arm)return this.arm(_payload);
   if(cmd==='cpu.undervolt.cancel'&&this.cancel)return this.cancel(_payload);
   assert.equal(cmd,'cpu.undervolt.state');
   this.trialReads++;
   if(this.holdTrialRead){
    const held=this.holdTrialRead;
    this.holdTrialRead=undefined;
    this.heldTrialSignal=request.signal;
    return await held.promise;
   }
   if(this.trialOverride)return structuredClone(this.trialOverride);
   if(options.initial)return structuredClone(options.initial);
   return {ok:true,pending:!!options.pending,remaining:options.pending?22:0,stage:options.pending?'pending':'idle',token:1,excluded:false,saved:preference,candidate:preference};
  },
  async probe(){probeEntered.resolve();await options.probe?.promise;return capability;},
  async write(value,probe,scope,permit){assert.equal(permit?.wire.powerPublicationRevision,19);assert(permit.current());this.writes.push({value,scope:Array.from(scope)});writeEntered.resolve();await options.reply?.promise;return {receipt:{fixture:true},accepted:true,applicationState:'unknown'};},
 };
 const context={host:h,AbortController,setTimeout,clearTimeout,queueMicrotask,console};context.window=context;
 vm.runInNewContext(bundle.outputFiles[0].text,context);h.uv=context.uv;h.getPower=context.getPower;
 h.start=context.uv.startUndervoltRuntime();return h;
}
async function run(name,options,test){const h=fixture(options);try{await test(h);console.log('PASS '+name);}finally{h.uv.stopUndervoltRuntime();}}
await run('saved startup uses the original Ready scope',{},async h=>{
 await h.start;assert.deepEqual(h.writes,[{value:-4,scope:[4,7,11]}]);assert.equal(h.uv.undervoltState.enabled,true);
});
const power=deferred();
await run('no startup hardware write before the first projection',{power},async h=>{
 await h.projectionEntered.promise;await flush();assert.deepEqual(h.writes,[]);
 power.resolve();await h.start;assert.deepEqual(h.writes,[{value:-4,scope:[4,7,11]}]);
});
const probe=deferred();
await run('new Ready during probe cannot renew startup intent',{probe},async h=>{
 await h.probeEntered.promise;h.publish(newer);probe.resolve();await h.start;await flush();assert.deepEqual(h.writes,[]);
});
const sameScopeProbe=deferred();
await run('same-scope Ready during probe cannot authorize the saved voltage',{probe:sameScopeProbe},async h=>{
 await h.probeEntered.promise;
 const before=h.getPower();
 h.publish({...ready,publicationRevision:20});
 assert.equal(h.getPower()?.admissionRevision,before?.admissionRevision);
 assert.equal(h.getPower()?.publicationRevision,20);
 sameScopeProbe.resolve();
 await h.start;
 assert.deepEqual(h.writes,[]);
});
const sameScopeReply=deferred();
await run('same-scope Ready retires the saved voltage write receipt',{reply:sameScopeReply},async h=>{
 await h.writeEntered.promise;
 h.publish({...ready,publicationRevision:20});
 sameScopeReply.resolve();
 await h.start;
 assert.equal(h.writes.length,1);
 assert.equal(h.uv.undervoltState.receipt,null);
});
const reply=deferred();
await run('late hardware receipt cannot publish old startup success',{reply},async h=>{
 await h.writeEntered.promise;h.publish(newer);reply.resolve();await h.start;await flush();
 assert.deepEqual(h.writes,[{value:-4,scope:[4,7,11]}]);assert.equal(h.uv.undervoltState.receipt,null);assert.equal(h.uv.undervoltState.enabled,false);
});
await run('existing pending trial rejoins without replay',{pending:true},async h=>{
 await h.start;assert.equal(h.uv.undervoltState.pending,true);assert.deepEqual(h.writes,[]);
});

for(const patch of [{stage:'unrecognized'},{stage:'exit'},{stage:'saved',remaining:4}]){
 const initial={ok:true,pending:false,remaining:0,token:1,excluded:false,saved:preference,...patch};
 await run('no restoration from invalid or retired stage '+patch.stage,{initial},async h=>{
  await h.start;await flush();
  assert.deepEqual(h.writes,[]);
 });
}
for(const bad of [{enabled:'false'},{enabled:1},{schema:2},{value:1},{value:-1.5},{identity:{vendor:'amd',family:'other'}}]){
 const initial={ok:true,pending:false,remaining:0,stage:'idle',token:1,excluded:false,saved:{...preference,...bad}};
 await run('invalid saved trial rejected '+JSON.stringify(bad),{initial},async h=>{
  await h.start;
  assert.deepEqual(h.writes,[],'malformed saved preference reached the device port');
  if(!bad.identity)assert.equal(h.uv.undervoltState.saved,null,'invalid preference displayed as saved');
  assert.equal(h.uv.undervoltState.enabled,false);
 });
}
for(const enabled of [true,false]){
 const probe=deferred();
 const candidate={...preference,enabled,value:-7};
 const initial={ok:true,pending:true,remaining:1,stage:'pending',token:3,excluded:false,saved:preference,candidate};
 await run('native trial saves during startup capability read '+enabled,{probe,initial},async h=>{
  await h.probeEntered.promise;
  h.trialEvent({...initial,stage:'saved',remaining:0,pending:false,candidate:null,saved:candidate,powerScope:[4,7,11]});
  probe.resolve();await h.start;
  const state=h.uv.undervoltState;
  assert.equal(state.stage,'saved');
  assert.equal(state.pending,false);
  assert.deepEqual(h.writes,[],'a completed trial does not need replay');
  assert.equal(state.value,-7,'saved trial disappeared during probe');
  assert.equal(state.enabled,enabled);
  assert.equal(h.trialReads,1);
 });
}
for(const edge of ['failed','new-token','different-value','different-switch','foreign-device','bad-time','missing-candidate']){
 const probe=deferred();
 const candidate={...preference,value:-7};
 const initial={ok:true,pending:true,remaining:1,stage:'pending',token:3,excluded:false,saved:preference,
  candidate:edge==='missing-candidate'?null:candidate};
 await run('startup trial completion rejects '+edge,{probe,initial},async h=>{
  await h.probeEntered.promise;
  const saved={...candidate};
  if(edge==='different-value')saved.value=-8;
  if(edge==='different-switch')saved.enabled=false;
  if(edge==='foreign-device')saved.identity={...identity,family:'other'};
  h.trialEvent({...initial,token:edge==='new-token'?4:3,stage:edge==='failed'?'failed':'saved',
   remaining:edge==='bad-time'?4:0,pending:false,candidate:null,saved,powerScope:[4,7,11]});
  if(edge==='bad-time'){
   assert.equal(h.uv.undervoltState.stage,'pending','invalid terminal must not replace the trial');
   assert.equal(h.uv.undervoltState.remaining,1);
   h.trialEvent({...initial,stage:'failed',remaining:0,pending:false,candidate:null,powerScope:[4,7,11]});
   assert.equal(h.uv.undervoltState.stage,'failed','a later valid terminal can still settle');
  }
  probe.resolve();await h.start;
  assert.equal(h.uv.undervoltState.value,0);
  assert.equal(h.uv.undervoltState.enabled,false);
  assert.deepEqual(h.writes,[]);
 });
}
await run('trial event retains its originating power scope',{},async h=>{
 await h.start;h.publish(newer);await flush();
 const pending={ok:true,pending:true,remaining:22,stage:'pending',token:2,excluded:false,saved:preference,candidate:preference};
 h.trialEvent({...pending,powerScope:[4,7,11]});
 assert.equal(h.uv.undervoltState.pending,false,'retired trial must not appear under successor Ready');
 h.trialEvent(pending);
 assert.equal(h.uv.undervoltState.pending,false,'unscoped event has no trial authority');
 h.trialEvent({...pending,powerScope:[4,8,13]});
 assert.equal(h.uv.undervoltState.pending,true,'current trial may publish normally');
 h.publish({...newer,publicationRevision:22});
 h.trialEvent({...pending,remaining:20,powerScope:[4,8,13]});
 assert.equal(h.uv.undervoltState.remaining,20,'metadata-only publication preserves countdown');
});
await run('a reused Native stamp requires an owned trial status read',{},async h=>{
 await h.start;
 h.publish({...ready,notificationPending:true});
 h.fact=ready;await flush();
 assert.equal(h.getPower()?.publicationAdmissionReused,true);
 const reads=h.trialReads,writes=h.writes.length;
 const pending={ok:true,pending:true,remaining:22,stage:'pending',token:2,excluded:false,saved:preference,candidate:preference};
 h.trialOverride={...pending,pending:false,remaining:0,stage:'failed'};
 for(let i=0;i<8;i++)h.trialEvent({...pending,powerScope:[4,7,11]});
 assert.equal(h.uv.undervoltState.pending,false,'old event must not publish a pending trial');
 await flush();
 assert.equal(h.trialReads,reads+1,'one owned read for duplicate events');
 assert.equal(h.uv.undervoltState.stage,'failed','Native terminal state wins');
 h.trialEvent({...pending,powerScope:[4,7,11]});await flush();
 assert.equal(h.trialReads,reads+1,'settled duplicate does not need another read');
 assert.equal(h.writes.length,writes,'trial read cannot replay a hardware write');
});

await run('same-scope Ready replaces an in-flight trial status read',{},async h=>{
 await h.start;
 h.publish({...ready,notificationPending:true});
 h.fact=ready;await flush();
 const original=h.getPower();
 assert.equal(original?.publicationAdmissionReused,true);
 const old=deferred(),reads=h.trialReads,writes=h.writes.length;
 const pending={ok:true,pending:true,remaining:22,stage:'pending',token:2,excluded:false,saved:preference,candidate:preference};
 h.holdTrialRead=old;
 h.trialEvent({...pending,powerScope:[4,7,11]});await flush();
 assert.equal(h.trialReads,reads+1);
 const terminal={...pending,pending:false,remaining:0,stage:'failed'};
 h.trialOverride=terminal;
 try{
  h.publish({...ready,publicationRevision:20});await flush();
  assert.equal(h.getPower()?.admissionRevision,original.admissionRevision);
  assert.equal(h.getPower()?.publicationRevision,20);
  assert.equal(h.trialReads,reads+2,'current Ready must read before the retired reply arrives');
  assert.equal(h.heldTrialSignal.aborted,true);
  assert.equal(h.uv.undervoltState.stage,'failed');
 }finally{old.resolve({...pending,token:3});await flush();}
 assert.equal(h.uv.undervoltState.stage,'failed','a late status must not replace the current result');
 assert.equal(h.writes.length,writes);
});

await run('same-scope Ready replaces the settings page status read',{},async h=>{
 await h.start;
 const old=deferred(),reads=h.trialReads,writes=h.writes.length;
 const original=h.getPower();
 h.holdTrialRead=old;
 const opened=h.uv.refreshUndervoltRuntime();
 const terminal={ok:true,pending:false,remaining:0,stage:'failed',token:2,excluded:false,saved:preference};
 try{
  await flush();
  assert.equal(h.trialReads,reads+1);
  h.trialOverride=terminal;
  h.publish({...ready,publicationRevision:20});
  await flush();
  assert.equal(h.getPower()?.admissionRevision,original.admissionRevision);
  assert.equal(h.getPower()?.publicationRevision,20);
  assert.equal(h.trialReads,reads+2,'settings page must receive a current read before the old reply');
  assert.equal(h.heldTrialSignal.aborted,true);
  assert.equal(h.uv.undervoltState.stage,'failed');
 }finally{
  old.resolve({...terminal,token:3,stage:'applying'});
  await opened;
 }
 assert.equal(h.uv.undervoltState.stage,'failed');
 assert.equal(h.writes.length,writes);
});

for(const outcome of ['successor','already-saved','wrong-reply','current']){
 await run('cancel restore binds pending trial '+outcome,{pending:true},async h=>{
  await h.start;
  const snapshot={ok:true,token:2,stage:'applying',pending:false,remaining:0,excluded:false,error:'',saved:preference};
  let sent,armed=0,cancelled=0;
  h.begin=payload=>{
   sent=payload;
   if(outcome==='successor'||outcome==='already-saved')return {ok:false,error:'trial_superseded'};
   return {...snapshot,token:outcome==='wrong-reply'?3:2};
  };
  h.arm=payload=>{armed++;return {...snapshot,token:payload.token,stage:'pending',pending:true,remaining:30,candidate:payload.preference}};
  h.cancel=payload=>{cancelled++;return {...snapshot,token:payload.token+1,stage:'cancelled'}};
  const ok=await h.uv.cancelUndervoltTrial();
  assert.equal(sent.restoreTrialToken,1,'the first cancellation step must carry the observed token');
  assert.equal(sent.powerPublicationRevision,19);
  assert.equal(ok,outcome==='current');
  assert.equal(armed,Number(ok));
  assert.equal(cancelled,Number(ok));
  assert.deepEqual(h.writes,ok?[{value:-4,scope:[4,7,11]}]:[]);
 });
}
await run('manual trial retires a held begin on same-scope Ready',{},async h=>{
 await h.start;
 const held=deferred(),entered=deferred();
 const writes=h.writes.length;
 h.begin=(payload,request)=>{entered.resolve({payload,signal:request.signal});return held.promise;};
 const operation=h.uv.setUndervoltEnabled(true);
 const {payload,signal}=await Promise.race([entered.promise,operation.then(()=>{throw Error('Trial begin was not reached');})]);
 try{
  const reads=h.trialReads;
  assert.equal(payload.powerPublicationRevision,19);
  h.trialOverride={ok:true,stage:'suspended',token:3,pending:false,remaining:0,excluded:false,saved:preference};
  h.publish({...ready,publicationRevision:20});
  await flush();
  assert.equal(signal.aborted,true);
  assert.equal(h.uv.undervoltState.busy,false);
  assert.equal(h.trialReads,reads+1);
 }finally{
  held.resolve({ok:true,stage:'applying',token:2,pending:false,saved:preference});
  await operation;
 }
 assert.equal(h.writes.length,writes);
});

const source=readFileSync(new URL('../src/bridge/cpuctl.ts',import.meta.url),'utf8');
const start=source.indexOf('export async function setUndervolt(');
const end=source.indexOf('export const UV_PRESETS',start);
assert(start>=0&&end>start);
const command=transformSync(source.slice(start,end).replace('export async function','async function')+'\nsetUndervolt;', {loader:'ts'}).code;
for(const revoke of [false,true]){
 const directory=deferred(),calls=[];
 let current=true;
 const scope=[4,7,11],permit={wire:{powerScope:scope,powerPublicationRevision:19},current:()=>current};
 const setUndervolt=vm.runInNewContext(command,{
  CPU_VOLTAGE_OFFSET_ACTIVE:true,uvRequestSequence:0,tdpCtlExe:()=>directory.promise,uvFailureText:()=>"fixture failure",logUvResult:()=>{},
  shell:{async run(...args){calls.push(args);throw Error('fixture terminal');}},
 });
 const pending=setUndervolt(-4,undefined,scope,permit);
 current=!revoke;
 directory.resolve('fixture');
 await pending;
 assert.equal(calls.length,Number(!revoke));
 if(!revoke)assert.equal(calls[0][4].expectedPowerPublicationRevision,19);
 console.log('PASS undervolt path resolution '+(revoke?'retired':'current'));
}

const legacySource=readFileSync(new URL('../src/bridge/autostart.ts',import.meta.url),'utf8');
const legacyCommand=transformSync(legacySource.replace(/^import .*$/gm,'').replace(/^export /gm,'')+'\napplyCpuAutostart;', {loader:'ts'}).code;
for(const mode of ['inactive','current','retired-before-ccd','retired-during-ccd']){
 const writes=[],admissions=[],read=deferred(),ccd=deferred();
 let current=true,reads=0;
 const scope=[4,7,11],permit={wire:{powerScope:scope,powerPublicationRevision:19},current:()=>current};
 const apply=vm.runInNewContext(legacyCommand,{
  LEGACY_CCD_UNDERVOLT_ACTIVE:mode!=='inactive',
  captureSharedPowerPublicationPermit:()=>permit,
  getSharedPowerLifecycle:()=>({}),sharedPowerOperationKey:()=> 'same-scope',sharedPowerWriteScope:()=>scope,
  readSettingsSection:()=>{reads++;return read.promise;},uvPresetValue:()=>-4,
  async setCcdMode(_mode,admission){admissions.push(admission);writes.push('ccd');await ccd.promise;},
  async setUndervolt(_value,_probe,_scope,admission){admissions.push(admission);writes.push('uv');},
 });
 const pending=apply();
 if(mode==='retired-before-ccd')current=false;
 read.resolve({autostart:{ccd:{enabled:true,mode:1},uv:{enabled:true,preset:'safe',vendor:'amd'}}});
 await flush();
 if(mode==='retired-during-ccd')current=false;
 ccd.resolve();await pending;
 assert.equal(reads,Number(mode!=='inactive'));
 assert(admissions.every(admission=>admission===permit));
 assert.deepEqual(writes,mode==='current'?['ccd','uv']:mode==='retired-during-ccd'?['ccd']:[],mode);
 console.log('PASS legacy autostart '+mode);
}
