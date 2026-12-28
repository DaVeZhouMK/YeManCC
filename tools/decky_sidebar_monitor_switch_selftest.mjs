// Exact Decky host/relay/action with inert monitor IO. No installed settings/hardware.
import path from 'node:path';import assert from 'node:assert/strict';
import {createMirrorHostFixture} from './fixtures/decky_mirror_host_fixture.mjs';
import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
const requestedOutput=process.env.YMCC_DECKY_ARTIFACT_ROOT;
assert(requestedOutput===undefined||requestedOutput.trim(),'Decky fixture output must not be blank');
const validation=requestedOutput===undefined?null:displayOwnerDirectory(path.join(displayOwnerDirectory(requestedOutput),'validation'));
const runId='a'.repeat(32),peer={connection:'1',runId},cases=[];let sequence=0;
const flush=async()=>{for(let i=0;i<180;i++)await Promise.resolve();};
async function fixture(options={}){const f=await createMirrorHostFixture({scopedAudioPower:true,...options});f.ready();
 f.read=async()=>{f.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId}});await flush();return f.replies.at(-1).message.snapshot;};
 f.packet=async(args,expected)=>{const s=expected??await f.read(),n=++sequence;return {...peer,request:{command:'monitor.setEnabled',runId,clientId:'monitor',id:'monitor:'+n,sequence:n,generation:s.generation,revision:s.revision,args}};};
 f.send=async packet=>{f.emit('deckySidebar.mirrorRequest',packet);await flush();return f.replies.findLast(r=>r.message.id===packet.request.id)?.message;};
 f.edit=async(args,expected)=>f.send(await f.packet(args,expected));return f;
}
const controls=f=>structuredClone({game:f.memory.raw(),schedule:f.state.schedule,frames:f.state.globalFrames,fan:f.state.fan,input:f.state.input,touchpads:f.state.touchpads,speed:f.state.speed,lossless:f.state.lossless});
async function check(name,fn){await fn();cases.push(name);}
await check('state mirrors original page and private source admission never enters the wire',async()=>{const f=await fixture();try{const s=await f.read();assert.deepEqual(s.monitor,{enabled:true});assert.equal(s.actions.monitor,true);assert.equal(Object.hasOwn(s,'controlAdmission'),false);assert.equal(Object.hasOwn(s.monitor,'output'),false);assert.equal(f.counts.monitorSaves,0);assert.equal(f.counts.monitorApplies,0);}finally{f.stop();}});
await check('off/on edits only enabled and leaves every other business control unchanged',async()=>{const f=await fixture();try{const before=controls(f),prefs=structuredClone(f.state.monitor);for(const enabled of [false,true]){const r=await f.edit({enabled});assert.equal(r.ok,true);assert.equal(r.result.saved,true);assert.equal(r.result.applied,true);assert.deepEqual(f.state.monitor,{...prefs,enabled});assert.deepEqual(controls(f),before);assert.equal((await f.read()).monitor.enabled,enabled);}assert.equal(f.counts.monitorSaves,2);assert.equal(f.counts.monitorApplies,2);assert.equal(f.counts.saves,0);assert.equal(f.counts.fanSaves,0);assert.equal(f.counts.frameApplies,0);assert.equal(f.counts.inputSaves,0);}finally{f.stop();}});
await check('global monitor works without a game and never takes the dedicated-input/quick-action lock',async()=>{for(const hasGame of [true,false]){const f=await fixture(),release=f.memory.lock.tryAcquireQuickAction('inert-dedicated-input');try{if(!hasGame){f.state.game=null;f.gameChanged();}f.state.inputOverrideLocked=true;assert.equal((await f.edit({enabled:false})).ok,true);assert.equal(f.memory.lock.isQuickActionBusy(),true);assert.equal(f.counts.saves,0);assert.equal(f.counts.inputSaves,0);}finally{release();f.stop();}}});
await check('selected output and appearance persist across toggles',async()=>{for(const output of ['ymcc','steam','rtss']){const f=await fixture();try{f.state.monitor.output=output;f.state.monitor.ymcc.scale=1.2;const before=structuredClone(f.state.monitor);assert.equal((await f.edit({enabled:false})).ok,true);assert.deepEqual(f.state.monitor,{...before,enabled:false});}finally{f.stop();}}});
await check('unchanged intent neither saves nor applies',async()=>{const f=await fixture();try{const r=await f.edit({enabled:true});assert.equal(r.ok,true);assert.equal(r.result.saved,false);assert.equal(f.counts.monitorSaves,0);assert.equal(f.counts.monitorApplies,0);}finally{f.stop();}});
await check('silent original preference change rejects stale intent',async()=>{const f=await fixture();try{const s=await f.read();f.state.monitor.ymcc.opacity=.31;assert.equal((await f.edit({enabled:false},s)).ok,false);assert.equal(f.state.monitor.ymcc.opacity,.31);assert.equal(f.state.monitor.enabled,true);assert.equal(f.counts.monitorSaves,0);assert.equal(f.counts.monitorApplies,0);}finally{f.stop();}});
await check('original page events update Decky without polling or writes',async()=>{const f=await fixture();try{await f.read();f.state.monitor.enabled=false;f.monitorChanged();await flush();assert.equal(f.replies.findLast(r=>r.message.type==='snapshot').message.snapshot.monitor.enabled,false);assert.equal(f.counts.monitorSaves,0);}finally{f.stop();}});
await check('malformed packets never reach the save/apply owner',async()=>{const f=await fixture();try{for(const args of [{enabled:'false'},{enabled:0},{},{enabled:false,output:'rtss'},{enabled:false,field:'tdp'}])assert.equal((await f.edit(args)).ok,false);assert.equal(f.counts.monitorSaves,0);assert.equal(f.counts.monitorApplies,0);}finally{f.stop();}});
await check('missing source state or pending power prevents writes',async()=>{for(const mode of ['read','power']){const f=await fixture();try{if(mode==='read')f.state.monitorReadError=true;else f.state.power.phase='pending';const s=await f.read();if(mode==='read'){assert.equal(s.monitor,undefined);assert.equal(s.actions.monitor,false);}assert.equal((await f.edit({enabled:false},s)).ok,false);assert.equal(f.counts.monitorSaves,0);assert.equal(f.counts.monitorApplies,0);}finally{f.stop();}}});
await check('save failure never applies display or overwrites existing controls',async()=>{const f=await fixture();try{const before=controls(f);f.state.monitorSaveError=true;assert.equal((await f.edit({enabled:false})).ok,false);assert.equal(f.state.monitor.enabled,true);assert.equal(f.counts.monitorApplies,0);assert.deepEqual(controls(f),before);}finally{f.stop();}});
await check('a publication change during preference read retires the old click without saving',async()=>{
 let f,armed=false;
 f=await fixture({readHooks:{monitor:()=>{if(armed){armed=false;f.state.power.publicationRevision++;}}}});
 try{const s=await f.read();armed=true;assert.equal((await f.edit({enabled:false},s)).ok,false);assert.equal(f.counts.monitorSaves,0);assert.equal(f.counts.monitorApplies,0);
  assert.equal((await f.edit({enabled:false})).result.applied,true);assert.equal(f.counts.monitorSaves,1);
 }finally{f.stop();}
});
await check('missing display ACK reports saved/pending and never claims applied',async()=>{const f=await fixture();try{f.state.monitorApplyResult={ok:false,applied:'unknown',phase:'hide-ymcc',reason:'inert missing close ACK'};const r=await f.edit({enabled:false});assert.equal(r.ok,true);assert.equal(r.result.saved,true);assert.equal(r.result.applied,false);assert.equal(r.result.pending,true);assert.match(r.result.notice,/inert missing close ACK/);assert.equal(f.state.monitor.enabled,false);assert.equal(f.counts.monitorApplies,1);}finally{f.stop();}});
for(const mode of ['publication','sleep','newer-preference'])await check('saved OFF recovery after display request retirement: '+mode,async()=>{
 const f=await fixture();let release;
 try{
  f.state.monitorApplyHook=()=>f.counts.monitorApplies===1
   ?new Promise((_resolve,reject)=>{release=()=>reject(Error('MONITOR_OUTPUT_REQUEST_EXPIRED'));})
   :{ok:true,applied:'off',phase:'done',reason:'current display ACK'};
  const packet=await f.packet({enabled:false});
  f.emit('deckySidebar.mirrorRequest',packet);await flush();
  assert.equal(f.counts.monitorSaves,1);assert.equal(f.counts.monitorApplies,1);
  const publish=async patch=>{
   Object.assign(f.state.power,patch,{publicationRevision:f.state.power.publicationRevision+1});
   f.emit('power.lifecycleChanged',structuredClone(f.state.power));await flush();
  };
  if(mode==='sleep')await publish({phase:'suspended',suspendSerial:1,observedNotificationSequence:1,hardwareWritesAllowed:false});
  else await publish({});
  assert.equal(f.counts.monitorApplies,1);
  if(mode==='newer-preference'){
   f.state.monitor.enabled=true;
   f.monitorChanged();
  }
  release();await flush();
  if(mode==='sleep'){
   assert.equal(f.counts.monitorApplies,1,'shared hold cannot apply the saved choice');
   await publish({phase:'ready',observedNotificationSequence:2,hardwareWritesAllowed:true});
  }
  assert.equal(f.counts.monitorApplies,mode==='newer-preference'?1:2);
  assert.equal(f.counts.monitorSaves,1);
  assert.equal(f.state.monitor.enabled,mode==='newer-preference');
 }finally{release?.();f.stop();}
});
for(const superseded of [false,true])await check('first read after saving OFF interrupted by sleep, superseded='+superseded,async()=>{
 let f,failRead;
 f=await fixture({readHooks:{monitor:()=>{
  if(f?.counts.monitorSaves===1 && !failRead)return new Promise((_resolve,reject)=>{failRead=()=>reject(Error('inert read interrupted by sleep'));});
 }}});
 try{
  const packet=await f.packet({enabled:false});
  f.emit('deckySidebar.mirrorRequest',packet);await flush();
  assert(failRead);assert.equal(f.counts.monitorApplies,0);
  const publish=async patch=>{
   Object.assign(f.state.power,patch,{publicationRevision:f.state.power.publicationRevision+1});
   f.emit('power.lifecycleChanged',structuredClone(f.state.power));await flush();
  };
  await publish({phase:'suspended',suspendSerial:1,observedNotificationSequence:1,hardwareWritesAllowed:false});
  failRead();await flush();
  assert.equal(f.counts.monitorApplies,0);
  if(superseded){f.state.monitor.ymcc.opacity=.31;f.monitorChanged();}
  await publish({phase:'ready',observedNotificationSequence:2,hardwareWritesAllowed:true});
  assert.equal(f.counts.monitorApplies,superseded?0:1);
  assert.equal(f.counts.monitorSaves,1);
  assert.equal(f.state.monitor.enabled,false);
 }finally{failRead?.();f.stop();}
});
await check('sleep between monitor commit and receipt preserves the saved OFF',async()=>{
 const f=await fixture();let release;
 try{
  f.state.monitorSaveReceiptHook=()=>new Promise(resolve=>{release=resolve;});
  const packet=await f.packet({enabled:false});
  f.emit('deckySidebar.mirrorRequest',packet);await flush();
  assert(release);assert.equal(f.counts.monitorSaves,1);assert.equal(f.state.monitor.enabled,false);
  const publish=async patch=>{
   Object.assign(f.state.power,patch,{publicationRevision:f.state.power.publicationRevision+1});
   f.emit('power.lifecycleChanged',structuredClone(f.state.power));await flush();
  };
  await publish({phase:'suspended',suspendSerial:1,observedNotificationSequence:1,hardwareWritesAllowed:false});
  release();await flush();
  assert.equal(f.counts.monitorApplies,0);
  await publish({phase:'ready',observedNotificationSequence:2,hardwareWritesAllowed:true});
  assert.equal(f.counts.monitorApplies,1);
  assert.equal(f.counts.monitorSaves,1);
 }finally{release?.();f.stop();}
});
await check('pending ACK prevents overlapping intent and duplicate receipt never writes twice',async()=>{const f=await fixture();let finish;try{f.state.monitorApplyHook=()=>new Promise(resolve=>finish=resolve);const packet=await f.packet({enabled:false});f.emit('deckySidebar.mirrorRequest',packet);await flush();assert.equal(f.counts.monitorSaves,1);assert.equal((await f.edit({enabled:true})).ok,false);finish({ok:true,applied:'off',phase:'done',reason:'inert ACK'});await flush();f.state.monitorApplyHook=null;assert.equal((await f.send(packet)).ok,true);assert.equal(f.counts.monitorSaves,1);assert.equal(f.counts.monitorApplies,1);}finally{finish?.({ok:true,applied:'off',phase:'done',reason:'cleanup'});f.stop();}});
for(const superseded of [false,true])await check('delayed OFF save receipt during second suspension, superseded='+superseded,async()=>{
 const f=await fixture();let release;
 const applied=[];
 try{
  f.state.monitorSaveReceiptHook=()=>new Promise(resolve=>{release=resolve;});
  f.state.monitorApplyHook=prefs=>{
   applied.push([prefs.enabled,f.state.power.phase,f.state.power.suspendSerial]);
   return {ok:true,applied:'off',phase:'done',reason:'inert current ACK'};
  };
  const packet=await f.packet({enabled:false});
  f.emit('deckySidebar.mirrorRequest',packet);await flush();
  assert(release);assert.equal(f.state.monitor.enabled,false);
  const publish=async(serial,ready)=>{
   const p=f.state.power;
   Object.assign(p,{phase:ready?'ready':'suspended',suspendSerial:serial,hardwareWritesAllowed:ready,
    observedNotificationSequence:p.observedNotificationSequence+1,publicationRevision:p.publicationRevision+1});
   f.emit('power.lifecycleChanged',structuredClone(p));await flush();
  };
  await publish(1,false);await publish(1,true);await publish(2,false);
  if(superseded){f.state.monitor.enabled=true;f.monitorChanged();await flush();}
  release();await flush();
  assert.deepEqual(applied,[]);
  await publish(2,true);
  f.emit('power.lifecycleChanged',structuredClone(f.state.power));await flush();
  assert.deepEqual(applied,superseded?[]:[[false,'ready',2]]);
  assert.equal(f.counts.monitorSaves,1);
  assert.equal(f.state.monitor.enabled,superseded);
 }finally{release?.();f.stop();}
});
const result={cases:cases.length,results:cases,exactProductionHostRelayAction:true,originalDisplayIO:'inert',realConfigWrites:0,hardwareWrites:0};
if(validation){
 const {writeValidation}=await import('./fixtures/decky_task_paths.mjs');
 displayOwnerDirectory(validation);
 writeValidation(path.join(validation,'MONITOR-SWITCH-SELFTEST.json'),JSON.stringify(result,null,2),{flag:'wx'});
}
console.log(JSON.stringify(result,null,2));
console.log('Decky monitor switch PASS '+cases.length);
