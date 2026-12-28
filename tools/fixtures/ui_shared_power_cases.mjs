// Additional cases of lifecycle.ui-power-recovery, never a second test entry.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';

export async function runSharedPowerCases({root,build,test,selection='default',powerSource=null}) {
 if(!['default','hardening','ready-admission','diagnostics','lifecycle','notification-scope'].includes(selection))throw Error('Unknown shared power selection');
 const input='src/bridge/powerLifecycleState.ts';
 const bytes=fs.readFileSync(path.join(root,input));
 const before=createHash('sha256').update(bytes).digest('hex');
 const bundle=await build({entryPoints:[path.join(root,input)],bundle:true,write:false,platform:'node',format:'cjs',
  plugins:[{name:'inert-unsubscribed-ipc-leaf',setup(b){
   if(powerSource!==null)b.onLoad({filter:/[\\/]powerLifecycleState\.ts$/},()=>({loader:'ts',contents:powerSource}));
   b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]ipc\.ts$/},()=>({loader:'ts',contents:
    'export function invoke(){throw Error("The inactive singleton must not invoke IPC");} export function on(){throw Error("The inactive singleton must not subscribe");}'}));
  }}]});
 const module={exports:{}};
 vm.runInNewContext(bundle.outputFiles[0].text,{module,exports:module.exports,queueMicrotask,console,Promise,AbortController,setTimeout(){throw Error('Use the injected clock');},clearTimeout(){throw Error('Use the injected clock');}});
 const create=module.exports.createSharedPowerLifecycleSource;
 const flush=async()=>{for(let i=0;i<35;++i)await Promise.resolve();};
 const fact=(generation=2,phase='ready',revision=1,extra={})=>({known:true,generation,phase,publicationRevision:revision,inputReady:phase==='ready',hardwareWritesAllowed:phase==='ready',...extra});
 const wireState=({admissionRevision:_,...state})=>state;
 function fixture(){
  const handlers=new Map(),timers=new Map(),pending=[],seen=[],commands=[];let calls=0,serial=0;
  const source=create({read(signal){++calls;commands.push('power.lifecycle');return new Promise((resolve,reject)=>pending.push({resolve,reject,signal}));},
   listen(name,fn){let rows=handlers.get(name);if(!rows)handlers.set(name,rows=new Set());rows.add(fn);return()=>rows.delete(fn);},
   clock:{setTimeout(fn,ms){const id=++serial;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}}});
  const off=source.onSharedPowerLifecycle(value=>seen.push(structuredClone(value)));
  const emit=(name,value={})=>{for(const fn of [...(handlers.get(name)??[])])fn(value);};
  return {source,handlers,timers,pending,seen,commands,off,emit,get calls(){return calls;},
   async reply(value){assert(pending.length,'A real source read must be pending');pending.shift().resolve(value);await flush();},
   async fail(){assert(pending.length);pending.shift().reject(Error('inert read failure'));await flush();},
   async fire(){assert.equal(timers.size,1);const [id,timer]=[...timers][0];timers.delete(id);timer.fn();await flush();return timer.ms;},
   state:()=>structuredClone(source.getSharedPowerLifecycle()),
   stop(){off();assert.equal(timers.size,0);assert.equal([...handlers.values()].reduce((n,s)=>n+s.size,0),0);}};
 }
 async function boot(value=fact()) {const f=fixture();await flush();await f.reply(value);return f;}
 if(selection==='notification-scope'){
  let cases=0;
  const notificationCase=async(name,fn)=>{await test(name,fn);++cases;};
  await notificationCase('notification scope: a cold Fan-only retry must carry its own suspend serial',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const wake={...ready,fanWakeOnly:true,fanWakeGeneration:9};
   const f=fixture(),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>{
    if(value.fanWakeGeneration)seen.push(value.suspendSerial);
   },{observeFanWakeGeneration:true});
   try{
    const {suspendSerial:_,...incomplete}=wake;
    f.emit('power.lifecycleChanged',incomplete);
    assert.deepEqual(seen,[],'a cold source cannot deliver a Fan retry without the original suspend scope');
    f.emit('power.lifecycleChanged',wake);
    assert.deepEqual(seen,[3],'a complete retry can dispatch before public readback');
    await flush();await f.reply(ready);
    f.emit('power.lifecycleChanged',incomplete);
    assert.deepEqual(seen,[3],'cached scope cannot validate a partial retry');
    assert.equal(f.state().fanWakeGeneration,undefined,'a Fan-only retry does not become cached authority');
    assert.equal(f.calls,1);assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: partial Resuming cannot publish scoped recovery evidence',async()=>{
   const asleep=fact(8,'suspended',11,{observedNotificationSequence:22,suspendSerial:4});
   const recovery=fact(8,'resuming',12,{observedNotificationSequence:22,suspendSerial:4,resumeReady:true,
    fanWakeGeneration:7,fanStartupWakeGeneration:8,fanStartupWakeBoundary:'current-boundary'});
   for(const via of ['event','read'])for(const field of ['suspendSerial','publicationRevision']){
    const f=await boot(asleep),partial={...recovery};delete partial[field];
    try{
     if(via==='event')f.emit('power.lifecycleChanged',partial);
     else {await f.fire();await f.reply(partial);}
     assert.equal(f.state().hardwareWritesAllowed,false);
     assert.notEqual(f.state().resumeReady,true,`${via}/${field}: partial F5 must not be published`);
     assert.equal(f.state().fanWakeGeneration,undefined);
     assert.equal(f.state().fanStartupWakeGeneration,undefined);
     assert.equal(f.state().fanStartupWakeBoundary,undefined);
     f.emit('power.lifecycleChanged',recovery);
     assert.equal(f.state().hardwareWritesAllowed,false);
     assert.equal(f.state().resumeReady,true);
     assert.equal(f.state().fanWakeGeneration,7);
     assert.equal(f.state().fanStartupWakeBoundary,'current-boundary');
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: incomplete Ready cannot reopen an ordered suspend',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const asleep=fact(8,'suspended',11,{observedNotificationSequence:22,suspendSerial:4});
   const resumed=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:4});
   for(const via of ['event','read'])for(const field of ['suspendSerial','publicationRevision']){
    const f=await boot(ready),label=`${via}/${field}`;
    let confirmed=0;
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>++confirmed);
    try{
     f.emit('power.lifecycleChanged',asleep);await flush();
     const partial={...resumed};delete partial[field];
     if(via==='event')f.emit('power.lifecycleChanged',partial);
     else {
      if(f.pending[0]?.signal.aborted)await f.reply(ready);
      if(!f.pending.length)await f.fire();
      await f.reply(partial);
     }
     assert.equal(module.exports.sharedPowerWriteScope(f.state()),null,`${label}: incomplete Ready cannot reopen writes`);
     assert.equal(confirmed,0,`${label}: incomplete Ready cannot confirm recovery`);
     f.emit('power.lifecycleChanged',resumed);await flush();
     assert.deepEqual(Array.from(module.exports.sharedPowerWriteScope(f.state())),[8,4,22]);
     while(f.pending[0]?.signal.aborted)await f.reply(ready);
     if(!f.pending.length)await f.fire();
     await f.reply(resumed);
     assert.equal(confirmed,1);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: AC/DC read during Ready fanout cannot return the previous cycle',async()=>{
   const prior=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const current=fact(8,'ready',11,{observedNotificationSequence:22,suspendSerial:4});
   const f=await boot(prior),sourceModule={exports:{}},requests=[];
   let readDuringFanout,holdSourceRead;
   const early=f.source.onSharedPowerLifecycle(state=>{
    if(state.suspendSerial===4&&state.phase==='ready'||state.suspendSerial===5&&state.phase==='suspended')
     readDuringFanout=sourceModule.exports.readPowerSourceMode();
   },{observeSuspendSerial:true,observeNotificationSequence:true});
   const compiled=await build({entryPoints:[path.join(root,'src/bridge/powerSource.ts')],write:false,platform:'node',format:'cjs'});
   const modes={mode:null,status:'unknown'};
   vm.runInNewContext(compiled.outputFiles[0].text,{module:sourceModule,exports:sourceModule.exports,
    window:{addEventListener(){},removeEventListener(){}},queueMicrotask,AbortController,
    require(name){
     if(name==='vue')return {ref:value=>({value}),readonly:value=>value};
     if(name==='./tdpRuntimeState')return {tdpRuntimeStore:{get:()=>modes,powerMode:mode=>{modes.mode=mode;},invalidatePower:()=>{modes.mode=null;}}};
     if(name==='./uiLifecycle')return {isUiPowerReady:state=>state?.phase==='ready'&&!state.scopeReadbackPending&&!state.notificationPending,
      isUiVisible:()=>false,onUiVisibilityChange:()=>()=>{}};
     if(name==='./powerLifecycleState')return f.source;
     if(name==='./ipc')return {on:(name,fn)=>{let rows=f.handlers.get(name);if(!rows)f.handlers.set(name,rows=new Set());rows.add(fn);return()=>rows.delete(fn);},invoke:async command=>{
      assert.equal(command,'power.sourceSnapshot');requests.push(command);
      if(holdSourceRead)return holdSourceRead;
      return {known:true,generation:8,revision:requests.length,acLine:requests.length===1?1:0};
     }};
     throw Error('Unexpected AC/DC dependency '+name);
    }});
   const power=sourceModule.exports,stop=power.startForegroundPowerSourceRefresh(()=>assert.fail('hidden reader must not invoke foreground repair'));
   try{
    assert.equal(await power.readPowerSourceMode(),'ac');assert.equal(requests.length,1);
    f.emit('power.lifecycleChanged',current);
    for(const name of ['power.sourceChanged','power.acChanged','power.sourceHeartbeat']){
     f.emit(name,{known:true,ac:true,generation:8,revision:90,suspendSerial:3,observedNotificationSequence:21});
     assert.equal(power.powerSourceMode.value,null,'late source event cannot repopulate the new Ready: '+name);
    }
    assert.equal(await readDuringFanout,'dc','consumer registered before AC/DC must not reuse the previous cycle side');
    assert.equal(await power.readPowerSourceMode(),'dc');assert.equal(requests.length,2);
    const advanced={...current,publicationRevision:12,observedNotificationSequence:23};
    const delivered=[];
    const first=power.onPowerSourceNotification('observed',mode=>{delivered.push('first:'+mode);f.emit('power.lifecycleChanged',advanced);});
    const second=power.onPowerSourceNotification('observed',mode=>{delivered.push('second:'+mode);});
    f.emit('power.sourceChanged',{known:true,ac:true,generation:8,revision:3,suspendSerial:4,observedNotificationSequence:22});
    assert.equal(power.powerSourceMode.value,'ac','the current source change is still accepted');
    assert.deepEqual(delivered,['first:ac'],'scope advance must stop the remaining old fanout');
    f.emit('power.sourceChanged',{known:true,ac:true,generation:8,revision:3,suspendSerial:4,observedNotificationSequence:23});
    f.emit('power.sourceChanged',{known:true,ac:true,generation:8,revision:3,suspendSerial:4,observedNotificationSequence:23});
    assert.deepEqual(delivered,['first:ac','second:ac'],'current receipt continues only the subscriber skipped by the old fanout');
    first();second();
    f.emit('power.lifecycleChanged',fact(8,'suspended',13,{observedNotificationSequence:24,suspendSerial:5}));
    assert.equal(await readDuringFanout,null,'suspend must not release the previous AC/DC value');
    assert.equal(requests.length,2,'no AC/DC read while suspended');
    let release;
    holdSourceRead=new Promise(resolve=>{release=resolve;});
    const resumed=fact(8,'ready',14,{observedNotificationSequence:25,suspendSerial:5});
    f.emit('power.lifecycleChanged',resumed);
    const oldRead=power.readPowerSourceMode();await flush();assert.equal(requests.length,3);
    f.emit('power.lifecycleChanged',{...resumed,publicationRevision:15,observedNotificationSequence:26,suspendSerial:6});
    f.emit('power.sourceChanged',{known:true,ac:false,generation:8,revision:4,suspendSerial:6,observedNotificationSequence:26});
    assert.equal(await power.readPowerSourceMode(),'dc','the current cycle can observe its own cached receipt');
    release({known:true,ac:true,generation:8,revision:99,suspendSerial:5,observedNotificationSequence:25});
    assert.equal(await oldRead,null,'the old waiter must not return the newer suspend cycle\'s cached source');
    assert.equal(power.powerSourceMode.value,'dc','the old reply cannot overwrite the newer cycle');
    holdSourceRead=new Promise(resolve=>{release=resolve;});
    const next={...resumed,publicationRevision:16,observedNotificationSequence:27,suspendSerial:7};
    f.emit('power.lifecycleChanged',next);
    const sameCycle=power.readPowerSourceMode();await flush();assert.equal(requests.length,4);
    f.emit('power.lifecycleChanged',{...next,publicationRevision:17,observedNotificationSequence:28});
    holdSourceRead=undefined;
    release({known:true,ac:true,generation:8,revision:99,suspendSerial:7,observedNotificationSequence:27});
    assert.equal(await sameCycle,'dc','same-cycle notice advance may continue on a fresh source read');
    assert.equal(requests.length,5);
   }finally{stop();early();f.stop();}
  });
  await notificationCase('notification scope: Fan Close fanout retires when a newer Close or wake arrives',async()=>{
   for(const change of ['close','wake','published-wake']){
    const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
    const f=await boot(ready),seen=[];
    const close=(generation,resumeCatchup=false)=>f.emit('fan.suspending',{generation,scope:'fan-only',resumeCatchup});
    const first=f.source.onSharedPowerLifecycle(()=>{},{onFanSuspending:value=>{
     seen.push(['first',value.generation]);
     if(value.generation!==9)return;
     if(change==='close')close(10,true);
     else if(change==='wake')f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true,fanWakeGeneration:10});
     else f.emit('power.lifecycleChanged',{...ready,publicationRevision:11,fanWakeGeneration:10});
    },observeFanWakeGeneration:true});
    const second=f.source.onSharedPowerLifecycle(()=>{},{onFanSuspending:value=>seen.push(['second',value.generation,value.resumeCatchup])});
    try{
     f.emit('fan.suspending',{generation:9,scope:'global'});
     close(0);close(9);
     assert.deepEqual(seen,change==='close'?[['first',9],['first',10],['second',10,true]]:[['first',9]]);
     if(change==='published-wake'){
      const before=seen.length;
      close(9,true);
      assert.equal(seen.length,before,'independently delayed catchup Close cannot outvote the newer published wake');
     }
     close(9);
     close(11);close(11);
     assert.deepEqual(seen.slice(change==='close'?3:1),[['first',11],['second',11,false]],'old and duplicate Close cannot retire the current request');
     assert.deepEqual(wireState(f.state()),change==='published-wake'?{...ready,publicationRevision:11}:ready,
      'a Fan Close does not synthesize a system suspend');
     assert.equal(f.calls,1);assert.equal(f.timers.size,0);
     second();close(12);assert.deepEqual(seen.at(-1),['first',12],'released page receives no later Close');
    }finally{second();first();f.stop();}
   }
  });
  await notificationCase('notification scope: a newer Fan Close retires cached Fan authority before replay',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,
    fanWakeGeneration:9,fanStartupWakeGeneration:9,fanStartupWakeBoundary:'900'});
   const f=await boot(ready),seen=[];
   const close=generation=>f.emit('fan.suspending',{generation,scope:'fan-only',resumeCatchup:false});
   let stop=()=>{};
   try{
    close(8);assert.equal(f.state().fanWakeGeneration,9,'older Close keeps the current Fan grant');
    close(10);
    stop=f.source.onSharedPowerLifecycle(value=>seen.push(value));
    for(const value of [f.state(),seen[0]]){
     assert.deepEqual(Array.from(f.source.sharedPowerWriteScope(value)),[8,3,21]);
     assert.equal(value.fanWakeGeneration,undefined,'newer Fan Close retires the old Fan grant');
     assert.equal(value.fanStartupWakeGeneration,undefined);
     assert.equal(value.fanStartupWakeBoundary,undefined);
    }
    f.emit('power.lifecycleChanged',{...ready,publicationRevision:11});
    assert.equal(f.state().fanWakeGeneration,undefined,'late cached projection must not restore the prior Fan generation');
    f.emit('power.lifecycleChanged',fact(8,'ready',12,{notificationPending:false,observedNotificationSequence:21,
     suspendSerial:3,fanWakeGeneration:10}));
    assert.equal(f.state().fanWakeGeneration,10,'the current Fan grant may still arrive');
    assert.equal(f.calls,1);assert.equal(f.timers.size,0);
   }finally{stop();f.stop();}
  });
  await notificationCase('notification scope: current Fan-only retry drops a retired startup offer',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),seen=[];
   const stop=f.source.onSharedPowerLifecycle(value=>{
    if(value.fanWakeGeneration)seen.push(value);
   },{observeFanWakeGeneration:true});
   const wake=(offer,boundary)=>f.emit('power.lifecycleChanged',{
    ...ready,fanWakeOnly:true,fanWakeGeneration:10,fanStartupWakeGeneration:offer,fanStartupWakeBoundary:boundary});
   try{
    f.emit('fan.suspending',{generation:10,scope:'fan-only',resumeCatchup:false});
    wake(9,'900');
    assert.equal(seen.length,1);
    assert.equal(seen[0].fanWakeGeneration,10);
    assert.equal(seen[0].fanStartupWakeGeneration,undefined,'a Fan-only retry cannot replay an older startup offer');
    assert.equal(seen[0].fanStartupWakeBoundary,undefined);
    assert.equal(f.source.sharedPowerWriteScope(seen[0]),null);
    wake(10,'1000');
    assert.equal(seen[1].fanStartupWakeGeneration,10);
    assert.equal(seen[1].fanStartupWakeBoundary,'1000');
    assert.deepEqual(wireState(f.state()),ready);
   }finally{stop();f.stop();}
  });
  await notificationCase('notification scope: reentrant Fan Close retires a scoped hint before it is retained',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),seen=[];
   const next={...ready,observedNotificationSequence:22};
   const stop=f.source.onSharedPowerLifecycle(value=>{
    if(value.scopeReadbackPending)f.emit('fan.suspending',{generation:10,scope:'fan-only',resumeCatchup:false});
    if(value.fanWakeGeneration)seen.push(value.fanWakeGeneration);
   },{observeFanWakeGeneration:true});
   try{
    f.emit('power.lifecycleChanged',{...next,publicationRevision:12,fanWakeOnly:true,fanWakeGeneration:9});
    assert.deepEqual(seen,[]);
    f.emit('power.lifecycleChanged',{...next,publicationRevision:11,fanWakeOnly:true,fanWakeGeneration:10});
    assert.deepEqual(seen,[10],'the retired hint must not advance Fan retry ordering');
    await flush();assert.equal(f.calls,2);
    await f.reply({...next,publicationRevision:12});
    assert.deepEqual(Array.from(f.source.sharedPowerWriteScope(f.state())),[8,3,22]);
   }finally{stop();f.stop();}
  });
  await notificationCase('notification scope: a newer Fan Close retires the previously delivered retry watermark',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),seen=[];
   const stop=f.source.onSharedPowerLifecycle(value=>{
    if(value.fanWakeGeneration)seen.push(value.fanWakeGeneration);
   },{observeFanWakeGeneration:true});
   const wake=(generation,revision)=>f.emit('power.lifecycleChanged',{
    ...ready,publicationRevision:revision,fanWakeOnly:true,fanWakeGeneration:generation});
   try{
    wake(9,12);
    assert.deepEqual(seen,[9]);
    f.emit('fan.suspending',{generation:10,scope:'fan-only',resumeCatchup:false});
    assert.equal(f.source.isSharedFanSuspendSuperseded(9),false);
    wake(9,13);
    wake(10,9);
    assert.deepEqual(seen,[9],'old Fan generation and stale public revision remain fenced');
    wake(10,11);
    assert.deepEqual(seen,[9,10],'the retired Fan retry must not obstruct the current generation');
    assert.deepEqual(wireState(f.state()),ready);
    assert.equal(f.calls,1);
   }finally{stop();f.stop();}
  });
  await notificationCase('notification scope: legacy Fan wake only requests the public fact',async()=>{
   const base=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(base),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>{if(value.fanWakeGeneration)seen.push(value.fanWakeGeneration);},{observeFanWakeGeneration:true});
   const legacy=generation=>f.emit('fan.resume-ready',{generation,scope:'fan-only'});
   try{
    legacy(7);await flush();assert.equal(f.calls,1,'an older hint cannot start a read');
    legacy(9);legacy(9);await flush();
    assert.equal(f.calls,2,'a missing public Fan projection needs one shared read');
    assert.deepEqual(seen,[],'a legacy hint cannot publish a Fan fact');
    await f.reply({...base,fanWakeGeneration:9});
    assert.deepEqual(seen,[9]);assert.equal(f.state().generation,8);
    legacy(9);await flush();assert.equal(f.calls,2,'a confirmed wake needs no extra read');
    const next={...base,publicationRevision:11,observedNotificationSequence:22,suspendSerial:4};
    f.emit('power.lifecycleChanged',{...next,fanWakeOnly:true,fanWakeGeneration:10});
    await flush();assert.equal(f.calls,3,'a newer public scope needs one shared read');
    legacy(10);await flush();assert.equal(f.calls,3,'the compatibility hint must join the pending scope read');
    assert.deepEqual(seen,[9,10]);
    await f.reply(next);
    legacy(11);await flush();assert.equal(f.calls,4);
    await f.reply(next);
    assert.deepEqual(seen,[9,10],'a current read without the Fan fact never forwards the hint');
    assert.equal(f.state().fanWakeGeneration,undefined);assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: legacy Fan wake preserves public Ready confirmation',async()=>{
   const base=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(base),seen=[],confirmed=[];
   const off=f.source.onSharedPowerLifecycle(value=>{if(value.fanWakeGeneration)seen.push(value.fanWakeGeneration);},{observeFanWakeGeneration:true});
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
   try{
    await flush();assert.equal(f.calls,2);
    for(let i=0;i<20;i++)f.emit('fan.resume-ready',{generation:9,scope:'fan-only'});
    assert.deepEqual(seen,[]);
    await f.reply(base);
    assert.deepEqual(confirmed,[8],'Fan-only compatibility cannot discard a public Ready reply');
    assert.equal(f.calls,3,'Fan-only demand coalesces into one follow-up');
    await f.reply({...base,fanWakeGeneration:9});
    assert.deepEqual(seen,[9]);assert.equal(f.calls,3);assert.equal(f.timers.size,0);
   }finally{cancel();off();f.stop();}
  });
  const nativeReplay=process.env.YMCC_NATIVE_RECOVERY_REPLAY;
  if(nativeReplay)await notificationCase('notification scope: replay actual same-stamp Native F5 publications',async()=>{
   const native=JSON.parse(fs.readFileSync(nativeReplay,'utf8'));
   assert.equal(native.passed,true);
   const rows=native.behavior.snapshotIngressObservations.filter(row=>row.route==='f5-wire-interruption');
   assert.deepEqual(rows.map(row=>row.priorRefusals),[0,2]);
   for(const {before,denied,renewed} of rows){
    assert.equal(before.source,'shared-power-owner-current');assert.equal(denied.source,before.source);
    for(const key of ['generation','suspendSerial','observedNotificationSequence','publicationRevision','phase','hardwareWritesAllowed']){
     assert.equal(denied[key],before[key]);assert.equal(renewed[key],before[key]);
    }
    const f=await boot(before);
    try{
     assert.equal(f.state().resumeReady,true);
     f.source.requestSharedPowerLifecycleReconcile('hold-pre-revocation-read');
     if(f.timers.size)await f.fire();else await flush();
     const old=f.pending.shift();assert(old);
     f.emit('power.lifecycleChanged',denied);
     assert.equal(f.state().resumeReady,false);
     f.emit('power.lifecycleChanged',before);
     assert.equal(f.state().resumeReady,false,'a delayed copy of the actual Native F5 publication stays retired');
     const replay=[];f.source.onSharedPowerLifecycle(value=>replay.push(value.resumeReady))();
     assert.deepEqual(replay,[false]);
     old.resolve(before);await flush();
     assert.equal(f.state().resumeReady,false,'an in-flight old Native read cannot undo the delivered denial');
     if(!f.pending.length){f.source.requestSharedPowerLifecycleReconcile('read-new-original-wake');await flush();}
     if(!f.pending.length&&f.timers.size)await f.fire();
     await f.reply(renewed);
     assert.equal(f.state().resumeReady,true);
     assert.equal(f.state().hardwareWritesAllowed,false,'re-established F5 still grants no shared writes');
    }finally{f.stop();}
   }
  });
  if(nativeReplay)await notificationCase('notification scope: replay actual cold Fan offer withdrawal',async()=>{
   const native=JSON.parse(fs.readFileSync(nativeReplay,'utf8'));
   const rows=native.behavior.snapshotIngressObservations.filter(row=>row.route==='fan-cold-wire-interruption');
   assert.deepEqual(rows.map(row=>row.priorRefusals),[0,2]);
   for(const {before,denied,claim} of rows)for(const origin of ['event','shared-read','direct-readback']){
    assert.equal(claim.ok,false);
    assert(before.fanStartupWakeGeneration>0);
    for(const key of ['generation','suspendSerial','observedNotificationSequence','publicationRevision','phase','hardwareWritesAllowed'])
     assert.equal(denied[key],before[key]);
    const f=await boot(before);
    try{
     assert.equal(f.state().fanStartupWakeGeneration,before.fanStartupWakeGeneration);
     f.source.requestSharedPowerLifecycleReconcile('hold-old-offer-read');
     if(f.timers.size)await f.fire();else await flush();
     const old=f.pending.shift();assert(old);
     if(origin==='event')f.emit('power.lifecycleChanged',denied);
     else if(origin==='shared-read'){old.resolve(denied);await flush();}
     else {
      f.source.beginSharedPowerLifecycleReadback()(denied);
      assert.equal(f.state().fanStartupWakeGeneration,undefined,'direct readback must withdraw the same-stamp offer');
      assert.equal(old.signal.aborted,true,'detach the public read started before the withdrawal');
     }
     f.emit('power.lifecycleChanged',before);
     assert.equal(f.state().fanStartupWakeGeneration,undefined,origin+': a late same-stamp broadcast cannot revive the offer');
     if(origin==='event')assert.equal(old.signal.aborted,true,'the withdrawal supersedes any older public read');
     if(origin!=='shared-read')old.resolve(before);
     await flush();
     const snapshots=[];f.source.onSharedPowerLifecycle(value=>snapshots.push(value))();
     for(const current of [f.state(),...snapshots]){
      assert(!current.fanStartupWakeGeneration,'old offer must stay withdrawn');
      assert(!current.fanWakeGeneration,'offer withdrawal cannot grant Fan recovery');
      assert.equal(current.hardwareWritesAllowed,false);
     }
     if(before===rows[0].before){
      f.emit('power.lifecycleChanged',rows[1].before);
      assert.equal(f.state().fanStartupWakeGeneration,rows[1].before.fanStartupWakeGeneration,'the next Native offer is admissible');
     }
    }finally{f.stop();}
   }
  });
  const fencedReady=state=>({...state,inputReady:false,hardwareWritesAllowed:false,scopeReadbackPending:true});
  await notificationCase('notification scope: same-stamp pending cannot be erased by a delayed Ready',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,notificationPending:false});
   const pending={...ready,notificationPending:true};
   const f=await boot(ready);
   try{
    f.emit('power.lifecycleChanged',pending);
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null,'pending closes public writes');
    f.emit('power.lifecycleChanged',ready);
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null,'an old Ready cannot erase same-stamp pending');
    await flush();assert.equal(f.calls,2,'one fresh public read resolves the ambiguity');
    await f.reply(ready);
    assert.deepEqual(Array.from(f.source.sharedPowerWriteScope(f.state())??[]),[8,3,21],'current read can re-admit the same stamp');
    assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: same-stamp Native denial retires admitted cache and stale Ready replies',async()=>{
   for(const confirmReady of [false,true])for(const recovery of ['read','new-publication']){
    const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true,fanWakeGeneration:9});
    const denied={...ready,hardwareWritesAllowed:false,resumeReady:false,fanWakeGeneration:0};
    const f=await boot(ready), confirmed=[];
    const evidence=value=>[value.hardwareWritesAllowed,value.resumeReady,value.fanWakeGeneration];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    try{
     await flush();const old=f.pending.shift();assert(old);
     const direct=f.source.beginSharedPowerLifecycleReadback({confirmReady});
     direct(denied);
     assert.equal(f.state().hardwareWritesAllowed,false,'same-stamp Native denial must revoke old public Ready');
     assert.equal(f.seen.at(-1).hardwareWritesAllowed,false,'the existing consumer must see the closed gate');
     assert.equal(old.signal.aborted,true,'the read started before denial cannot confirm');
     const replay=[];const off=f.source.onSharedPowerLifecycle(value=>replay.push(evidence(value)));off();
     assert.deepEqual(replay,[[false,false,undefined]],'new subscribers must not replay the old permission or recovery evidence');
     await flush();const replacement=f.pending[0];assert(replacement);
     const started=f.calls;
     f.source.beginSharedPowerLifecycleReadback({confirmReady})(denied);
     f.source.beginSharedPowerLifecycleReadback()(ready);
     old.resolve(ready);await flush();
     assert.equal(f.state().hardwareWritesAllowed,false,'same-stamp late Ready cannot erase a current denial');
     assert.deepEqual(evidence(f.state()),[false,false,undefined]);
     assert.equal(f.calls,started,'repeat denial must not replace the current read');
     assert.equal(replacement.signal.aborted,false);assert.deepEqual(confirmed,[]);
     f.emit('power.lifecycleChanged',ready);await flush();
     assert.equal(replacement.signal.aborted,true,'first renewal hint must replace a pre-hint read');
     assert.equal(f.calls,started+1);
     await f.reply(ready);
     assert.deepEqual(evidence(f.state()),[false,false,undefined]);assert.deepEqual(confirmed,[]);
     const renewal=f.pending[0];assert(renewal);
     const next=recovery==='read'?ready:{...ready,publicationRevision:12};
     if(recovery==='new-publication'){
      f.emit('power.lifecycleChanged',next);await flush();
      assert.equal(f.state().hardwareWritesAllowed,true,'a strictly newer publication may deliver actual Ready');
      assert.equal(renewal.signal.aborted,true);
      f.pending.shift().resolve(ready);await flush();
      assert.deepEqual(confirmed,[],'publication cannot confirm a one-shot read');
     }
     await f.reply(next);
     assert.deepEqual(evidence(f.state()),[true,true,9]);
     assert.deepEqual(confirmed,[next.publicationRevision]);
     assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: a pre-revocation direct read cannot deny a renewed same-stamp grant',async()=>{
   for(const confirmReady of [false,true])for(const gate of ['hardwareWritesAllowed','resumeReady']){
    const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true});
    const denied={...ready,[gate]:false};
    const f=await boot(ready);
    try{
     const old=f.source.beginSharedPowerLifecycleReadback({confirmReady});
     f.source.requestSharedPowerLifecycleReconcile('shared-denial');await flush();await f.reply(denied);
     assert.equal(f.state()[gate],false);
     f.source.requestSharedPowerLifecycleReconcile('shared-renewal');
     if(f.timers.size)await f.fire();else await flush();
     await f.reply(ready);
     assert.equal(f.state()[gate],true);
     const calls=f.calls;
     old(denied);await flush();
     assert.equal(f.state()[gate],true,gate+': pre-revocation direct read cannot deny the renewed grant');
     assert.equal(f.calls,calls,'the retired denial must not issue another read');
     f.source.beginSharedPowerLifecycleReadback({confirmReady})(denied);
     assert.equal(f.state()[gate],false,'a fresh same-stamp denial must still work');
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: a pre-revocation direct read cannot advance game recovery after readmission',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,gameWakeRecoveryRevision:1});
   const f=await boot(ready),revisions=[];
   const off=f.source.onSharedPowerLifecycle(value=>revisions.push(value.gameWakeRecoveryRevision),{observeGameWakeRecovery:true});
   try{
    const oldRead=f.source.beginSharedPowerLifecycleReadback();
    f.source.beginSharedPowerLifecycleReadback()({...ready,hardwareWritesAllowed:false});
    assert.equal(f.state().hardwareWritesAllowed,false);
    await flush();await f.reply(ready);
    assert.equal(f.state().hardwareWritesAllowed,true);
    revisions.length=0;
    oldRead({...ready,gameWakeRecoveryRevision:3});
    assert.equal(f.state().gameWakeRecoveryRevision,1,'the old read advanced the new admission');
    assert.deepEqual(revisions,[]);
    f.source.beginSharedPowerLifecycleReadback()({...ready,gameWakeRecoveryRevision:2});
    assert.equal(f.state().gameWakeRecoveryRevision,2);
    assert.deepEqual(revisions,[2]);
    assert.equal(f.calls,2);
    assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: game recovery waits for public admission',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,gameWakeRecoveryRevision:1});
   for(const via of ['event','read']){
    const f=await boot(ready),seen=[];
    const off=f.source.onSharedPowerLifecycle(value=>seen.push([value.hardwareWritesAllowed,value.gameWakeRecoveryRevision]),{observeGameWakeRecovery:true});
    try{
     const closed=fact(9,'resuming',12,{observedNotificationSequence:22,suspendSerial:4,gameWakeRecoveryRevision:2});
     if(via==='event')f.emit('power.lifecycleChanged',closed);
     else{f.source.requestSharedPowerLifecycleReconcile('game-recovery');await flush();await f.reply(closed);}
     assert.equal(f.state().hardwareWritesAllowed,false);
     assert.deepEqual(seen.at(-1),[false,undefined],via+': closed admission cannot expose a completion');
     const reopened={...closed,phase:'ready',inputReady:true,hardwareWritesAllowed:true,publicationRevision:13};
     f.emit('power.lifecycleChanged',reopened);
     f.emit('power.lifecycleChanged',reopened);
     f.emit('power.lifecycleChanged',{...closed,gameWakeRecoveryRevision:3});
     assert.deepEqual(seen.filter(value=>value[1]===2),[[true,2]],via+': only current Ready delivers completion once');
     assert.equal(f.state().gameWakeRecoveryRevision,2);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: game completion remains visible when wake Ready and projection are coalesced',async()=>{
   for(const delivery of ['separate','coalesced','readback']){
    const ready=fact(10908,'ready',12,{observedNotificationSequence:3,suspendSerial:1});
    const f=await boot(ready),ordinary=[],recovery=[];
    const offOrdinary=f.source.onSharedPowerLifecycle(value=>ordinary.push(value.hardwareWritesAllowed));
    const offRecovery=f.source.onSharedPowerLifecycle(value=>recovery.push({
      generation:value.generation,serial:value.suspendSerial,sequence:value.observedNotificationSequence,
      publication:value.publicationRevision,admitted:value.hardwareWritesAllowed,revision:value.gameWakeRecoveryRevision,
    }),{observeGameWakeRecovery:true});
    try{
     const held=fact(10909,'suspended',12,{observedNotificationSequence:4,suspendSerial:2});
     const wake=fact(10909,'ready',13,{observedNotificationSequence:6,suspendSerial:2});
     const completed={...wake,gameWakeRecoveryRevision:1};
     f.emit('power.lifecycleChanged',held);
     if(delivery==='coalesced')f.emit('power.lifecycleChanged',completed);
     else{
      f.emit('power.lifecycleChanged',wake);
      if(delivery==='readback')f.source.beginSharedPowerLifecycleReadback()(completed);
      else f.emit('power.lifecycleChanged',completed);
     }
     f.emit('power.lifecycleChanged',completed);
     f.emit('power.lifecycleChanged',wake);
     assert.deepEqual(ordinary,[true,false,true],delivery);
     assert.deepEqual(recovery.filter(value=>value.revision!==undefined),[
      {generation:10909,serial:2,sequence:6,publication:13,admitted:true,revision:1},
     ],delivery);
    }finally{offRecovery();offOrdinary();f.stop();}
   }
  });
  await notificationCase('notification scope: recovery replay cannot inherit another sleep boundary',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,gameWakeRecoveryRevision:7});
   for(const coalesced of [true,false]){
    const f=await boot(ready),seen=[];
    const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.gameWakeRecoveryRevision),{
      observeGameWakeRecovery:true,observeSuspendSerial:true,
    });
    try{
     const next=fact(8,'ready',13,{observedNotificationSequence:23,suspendSerial:4});
     if(!coalesced)f.emit('power.lifecycleChanged',fact(8,'suspended',12,{observedNotificationSequence:22,suspendSerial:4}));
     f.emit('power.lifecycleChanged',next);
     assert.equal(f.state().gameWakeRecoveryRevision,undefined,'the new Ready has no completion yet');
     assert.equal(seen.at(-1),undefined);
     const replay=[];
     const offReplay=f.source.onSharedPowerLifecycle(value=>replay.push(value.gameWakeRecoveryRevision),{observeGameWakeRecovery:true});
     try{
      f.emit('power.lifecycleChanged',{...ready,gameWakeRecoveryRevision:9});
      f.emit('power.lifecycleChanged',{...next,gameWakeRecoveryRevision:7});
      assert.deepEqual(replay,[undefined],'the old boundary or a reused revision cannot deliver completion');
      f.emit('power.lifecycleChanged',{...next,gameWakeRecoveryRevision:8});
      f.emit('power.lifecycleChanged',{...next,publicationRevision:14});
      assert.deepEqual(replay,[undefined,8]);
      assert.equal(f.state().gameWakeRecoveryRevision,8,'same-scope metadata can retain the completion');
     }finally{offReplay();}
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: explicit Native zero withdraws the cached game completion',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,gameWakeRecoveryRevision:7});
   for(const via of ['event','read','direct']){
    const f=await boot(ready),seen=[];
    const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.gameWakeRecoveryRevision),{observeGameWakeRecovery:true});
    try{
     const zero={...ready,gameWakeRecoveryRevision:0};
     if(via==='event')f.emit('power.lifecycleChanged',zero);
     if(via==='read'){
      f.source.requestSharedPowerLifecycleReconcile('game-recovery');await flush();await f.reply(zero);
     }
     if(via==='direct')f.source.beginSharedPowerLifecycleReadback()(zero);
     assert.equal(f.state().gameWakeRecoveryRevision,undefined,via);
     f.emit('power.lifecycleChanged',ready);
     assert.deepEqual(seen,[7,undefined],via);
     assert.equal(f.state().gameWakeRecoveryRevision,undefined,via);
     const staleZero=f.source.beginSharedPowerLifecycleReadback();
     f.source.requestSharedPowerLifecycleReconcile('game-recovery');await flush();
     f.emit('power.lifecycleChanged',{...ready,gameWakeRecoveryRevision:8});
     staleZero(zero);
     await f.reply(zero);
     assert.deepEqual(seen,[7,undefined,8],via);
     assert.equal(f.state().gameWakeRecoveryRevision,8,via);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: a withdrawal can precede the first game completion the renderer sees',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3});
   const zero={...ready,gameWakeRecoveryRevision:0,gameWakeRecoveryRevokedThrough:7};
   for(const via of ['startup','event','direct']){
    const f=await boot(via==='startup'?zero:ready),seen=[];
    const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.gameWakeRecoveryRevision),{observeGameWakeRecovery:true});
    try{
     if(via==='event')f.emit('power.lifecycleChanged',zero);
     if(via==='direct')f.source.beginSharedPowerLifecycleReadback()(zero);
     f.emit('power.lifecycleChanged',{...ready,gameWakeRecoveryRevision:7});
     assert.deepEqual(seen,[undefined],via);
     f.emit('power.lifecycleChanged',{...ready,gameWakeRecoveryRevision:8});
     f.emit('power.lifecycleChanged',zero);
     assert.equal(f.state().gameWakeRecoveryRevision,8,via);
     assert.deepEqual(seen,[undefined,8],via);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: unstamped game recovery cannot borrow a cached suspend serial',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,gameWakeRecoveryRevision:1});
   for(const via of ['event','read']){
    const f=await boot(ready),revisions=[];
    const off=f.source.onSharedPowerLifecycle(value=>revisions.push(value.gameWakeRecoveryRevision),{observeGameWakeRecovery:true});
    try{
     const {suspendSerial:_,...unbound}={...ready,gameWakeRecoveryRevision:9};
     const send=async value=>{
      if(via==='event')f.emit('power.lifecycleChanged',value);
      else{
       f.source.requestSharedPowerLifecycleReconcile('game-recovery');await flush();
       if(!f.pending.length)await f.fire();
       await f.reply(value);
      }
     };
     await send(unbound);
     assert.equal(f.state().suspendSerial,3,'compatibility may retain the visible serial');
     assert.equal(f.state().gameWakeRecoveryRevision,1,via+': unbound recovery cannot advance');
     assert.deepEqual(revisions,[1]);
     await send({...ready,gameWakeRecoveryRevision:2});
     assert.deepEqual(revisions,[1,2],via+': the complete current receipt still advances once');
     assert.equal(f.timers.size,0);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: compatibility and Fan hints cannot publish game recovery',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,gameWakeRecoveryRevision:1});
   const f=await boot(ready),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>seen.push([value.fanWakeGeneration,value.gameWakeRecoveryRevision]),{
    observeGameWakeRecovery:true,observeFanWakeGeneration:true,
   });
   try{
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true,fanWakeGeneration:9,notificationPending:false,gameWakeRecoveryRevision:9});
    assert.equal(seen.at(-1)[0],9,'the current Fan hint still reaches its consumer');
    assert.equal(seen.at(-1)[1],undefined,'Fan-only delivery must not carry game recovery');
    f.emit('power.resuming',{...ready,generation:9,gameWakeRecoveryRevision:9});
    assert.equal(f.state().known,false,'compatibility still marks the newer phase unconfirmed');
    assert.equal(f.state().gameWakeRecoveryRevision,undefined,'a provisional phase cannot expose game recovery');
    const next={...ready,generation:9,suspendSerial:4,observedNotificationSequence:22,publicationRevision:12,gameWakeRecoveryRevision:2};
    await flush();await f.reply(next);
    assert.equal(f.state().gameWakeRecoveryRevision,2);
    assert.deepEqual(seen.at(-1),[undefined,2]);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: a denial read started before Ready recovery cannot close the restored gate',async()=>{
   for(const confirmReady of [false,true]){
    const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3});
    const denied={...ready,hardwareWritesAllowed:false};
    const f=await boot(ready);
    try{
     const direct=()=>f.source.beginSharedPowerLifecycleReadback({confirmReady});
     direct()(denied);
     const oldDenial=direct();
     await flush();await f.reply(ready);
     const reads=f.calls,publications=f.seen.length;
     oldDenial(denied);
     assert.equal(f.state().hardwareWritesAllowed,true,'late denial cannot revoke a Ready re-established after its read started');
     await flush();
     assert.equal(f.seen.length,publications);
     assert.equal(f.calls,reads);
     assert.equal(f.timers.size,0);
     direct()(denied);
     assert.equal(f.state().hardwareWritesAllowed,false,'a new read can still revoke this same native stamp');
     await flush();await f.reply(ready);
     assert.equal(f.state().hardwareWritesAllowed,true);
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: Native revokes F5 without changing Ready admission or the stamp',async()=>{
   for(const confirmReady of [false,true])for(const phase of ['resuming','ready']){
    const ready=fact(8,phase,11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true,notificationPending:false});
    const denied={...ready,resumeReady:false};
    const f=await boot(ready),confirmed=[];
    let cancel=()=>{};
    try{
     const direct=()=>f.source.beginSharedPowerLifecycleReadback({confirmReady});
     cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value));
     if(f.timers.size)await f.fire();else await flush();
     const oldRead=f.pending.shift();assert(oldRead);
     direct()(denied);
     const lateDenial=direct();
     assert.equal(f.state().resumeReady,false,'same-stamp Native denial must revoke F5 independently');
     assert.equal(f.state().hardwareWritesAllowed,ready.hardwareWritesAllowed);
     assert.equal(oldRead.signal.aborted,true);
     const replay=[];f.source.onSharedPowerLifecycle(value=>replay.push(value.resumeReady))();
     assert.deepEqual(replay,[false]);
     f.emit('power.lifecycleChanged',ready);oldRead.resolve(ready);
     await flush();
     assert.equal(f.state().resumeReady,false,'queued F5 cannot replace the denial');
     assert.equal(confirmed.length,0);
     await f.reply(ready);
     assert.equal(f.state().resumeReady,true,'fresh shared read can restore F5');
     assert.equal(f.state().hardwareWritesAllowed,ready.hardwareWritesAllowed);
     assert.equal(confirmed.length,phase==='ready'?1:0,'F5 without a public commit is not Ready confirmation');
     lateDenial(denied);
     assert.equal(f.state().resumeReady,true,'an old denial must not revoke restored F5');
     direct()(denied);
     assert.equal(f.state().resumeReady,false,'a new read can still revoke F5');
    }finally{cancel();f.stop();}
   }
  });
  for(const partial of [false,true])await notificationCase(`notification scope: an F5 withdrawal fences an older same-stamp broadcast (${partial?'missing serial':'complete scope'})`,async()=>{
   for(const delivery of ['event','shared-read']){
   const before=fact(8,'resuming',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true,notificationPending:false});
   const denied={...before,resumeReady:false};
   if(partial)delete denied.suspendSerial;
   const f=await boot(before);
   try{
    await f.fire();
    const old=delivery==='event'?f.pending.shift():null;
    if(old)f.emit('power.lifecycleChanged',denied);
    else await f.reply(denied);
    f.emit('power.lifecycleChanged',before);
    assert.equal(f.state().resumeReady,false,'a delayed broadcast must not reopen withdrawn F5');
    await flush();
    if(old){assert.equal(old.signal.aborted,true);assert.equal(f.calls,3);}
    else {assert.equal(f.calls,2,'a read which discovered withdrawal keeps the original backoff');await f.fire();}
    f.emit('power.lifecycleChanged',denied);old?.resolve(before);await flush();
    assert.equal(f.calls,3);assert.equal(f.state().resumeReady,false);
    await f.reply(before);
    assert.equal(f.state().resumeReady,true,'a post-withdrawal shared read can confirm renewed F5');
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false);
   }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: same-stamp recovery push wakes an idle authority read',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true});
   const denied={...ready,resumeReady:false};
   const f=await boot(ready);
   try{
    f.emit('power.lifecycleChanged',denied);await flush();await f.reply(denied);
    assert.equal(f.calls,2);assert.equal(f.timers.size,0);
    f.emit('power.lifecycleChanged',ready);f.emit('power.lifecycleChanged',ready);await flush();
    assert.equal(f.state().resumeReady,false,'the push itself is not confirmation');
    assert.equal(f.calls,3,'a late recovery push asks once for authority after the prior read settled');
    f.emit('power.lifecycleChanged',ready);await f.reply(denied);
    assert.equal(f.state().resumeReady,false);assert.equal(f.calls,3);assert.equal(f.timers.size,0);
    f.source.requestSharedPowerLifecycleReconcile('held-before-renewal');await flush();
    f.emit('power.lifecycleChanged',ready);f.emit('power.lifecycleChanged',ready);
    await f.reply(denied);
    assert.equal(f.state().resumeReady,false);
    assert.equal(f.calls,5,'a read started before the recovery push cannot settle its confirmation');
    f.emit('power.lifecycleChanged',ready);await f.reply(ready);
    assert.equal(f.state().resumeReady,true);assert.equal(f.calls,5);assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: first same-stamp renewal leaves saturated denial backoff once',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true});
   const denied={...ready,hardwareWritesAllowed:false,resumeReady:false};
   const f=await boot(ready),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
   try{
    f.emit('power.lifecycleChanged',denied);await flush();
    for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
    await f.fail();
    const oldTimer=[...f.timers.values()][0],calls=f.calls;
    assert.equal(oldTimer?.ms,30000);
    f.emit('power.lifecycleChanged',ready);await flush();
    assert.equal(f.calls,calls+1,'first renewal must not wait for the saturated denial retry');
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null);assert.deepEqual(confirmed,[]);
    oldTimer.fn();f.emit('power.lifecycleChanged',ready);await flush();
    assert.equal(f.calls,calls+1);
    await f.reply(denied);
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
    f.emit('power.lifecycleChanged',ready);await flush();
    assert.equal(f.calls,calls+5,'repeating a renewal after another denied read must not refund the same denial backoff');
    assert.equal(await f.fire(),30000);await f.reply(ready);
    assert.deepEqual(confirmed,[21]);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  for(const transportFailure of [false,true])
  await notificationCase(`notification scope: a scoped F5 renewal can release a saturated denial once (${transportFailure?'transport failure':'denied read'})`,async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true});
   const denied={...ready,hardwareWritesAllowed:false,resumeReady:false};
   const f=await boot(ready);
   const scope={generation:8,readbackScope:{suspendSerial:3,notificationSequence:21}};
   const hint=()=>f.emit('power.resume-ready',scope);
   const miss=()=>transportFailure?f.fail():f.reply(denied);
   try{
    f.emit('power.lifecycleChanged',denied);await flush();hint();await flush();
    await f.reply(denied); // The pre-hint read was retired.
    await miss();
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await miss();}
    const timer=[...f.timers.values()][0],before=f.calls;
    assert.equal(timer?.ms,30000);hint();await flush();
    assert.equal(f.calls,before+1,'a scoped F5 hint must share the same-stamp renewal budget');
    const renewal=f.pending[0];
    f.emit('power.ready',scope);f.emit('power.resumed',scope);await flush();
    assert.equal(renewal.signal.aborted,false,'ordinary Ready copies must not abort the active renewal read');
    timer.fn();hint();await flush();assert.equal(f.calls,before+1);
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null);
    await miss();
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await miss();}
    hint();await flush();assert.equal(f.calls,before+5);
    assert.equal(await f.fire(),30000);await f.reply(ready);
    assert.deepEqual(wireState(f.state()),{...ready,publicationAdmissionReused:true});assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: pre-renewal read cannot restore same-stamp permission',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true});
   const denied={...ready,hardwareWritesAllowed:false,resumeReady:false};
   const f=await boot(ready);
   try{
    f.emit('power.lifecycleChanged',denied);await flush();await f.reply(denied);
    await f.fire();
    const old=f.pending[0];
    f.emit('power.lifecycleChanged',ready);f.emit('power.lifecycleChanged',ready);await flush();
    await f.reply(ready);
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null,'pre-hint reply cannot reopen the withdrawn write gate');
    assert.equal(f.state().resumeReady,false,'pre-hint reply cannot restore F5 permission');
    assert.equal(old.signal.aborted,true);
    assert.equal(f.calls,4,'one fresh read replaces the earlier attempt');
    await f.reply(ready);
    assert.deepEqual(Array.from(f.source.sharedPowerWriteScope(f.state())??[]),[8,3,21]);
    assert.equal(f.state().resumeReady,true);
    assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: withdrawn Fan wake cannot be replayed at the same stamp',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,notificationPending:false,fanWakeGeneration:9});
   const denied={...ready,fanWakeGeneration:0};
   for(const origin of ['event','direct-read'])for(const scopedOnly of [true,false]){
    const {fanWakeGeneration:_,...ordinary}=ready;
    const f=await boot(scopedOnly?ordinary:ready),seen=[];
    const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.fanWakeGeneration),{observeFanWakeGeneration:true});
    try{
     if(scopedOnly){
      f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true});
      assert.equal(f.state().fanWakeGeneration,undefined);
      assert.equal(f.source.isSharedFanSuspendSuperseded(9),true,'scoped wake initially supersedes the old Close');
     }
     if(origin==='event')f.emit('power.lifecycleChanged',denied);
     else f.source.beginSharedPowerLifecycleReadback({confirmReady:true})(denied);
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),false,'withdrawal must retire scoped-only proof immediately');
     assert.equal(f.state().fanWakeGeneration,undefined,'explicit withdrawal revokes cached Fan evidence');
     assert.equal(f.state().hardwareWritesAllowed,true,'Fan withdrawal does not close ordinary writes');
     f.source.requestSharedPowerLifecycleReconcile('fan-withdrawal-observation');
     await flush();await f.reply(denied);
     const count=seen.length;
     f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true});
     f.emit('power.lifecycleChanged',ready);await flush();
     assert.equal(f.state().fanWakeGeneration,undefined,'ordinary replay cannot restore withdrawn Fan evidence');
     assert.equal(seen.length,count,'scoped replay cannot notify Fan before confirmation');
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),false,'scoped replay cannot suppress Close');
     await f.reply(ready);
     assert.equal(f.state().fanWakeGeneration,9,'fresh authority can restore Fan wake');
     assert.deepEqual(seen.slice(count),[9]);
    }finally{off();f.stop();}
   }
   const {fanWakeGeneration:_,...ordinary}=ready;
   const f=await boot(ordinary),tail=[];
   const first=f.source.onSharedPowerLifecycle(value=>{
    if(value.fanWakeGeneration===9)f.emit('power.lifecycleChanged',denied);
   },{observeFanWakeGeneration:true});
   const second=f.source.onSharedPowerLifecycle(value=>tail.push(value.fanWakeGeneration),{observeFanWakeGeneration:true});
   try{
    tail.length=0;
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true});
    assert.deepEqual(tail,[],'a synchronous withdrawal stops the remaining stale Fan-only fanout');
    assert.equal(f.source.isSharedFanSuspendSuperseded(9),false);
   }finally{first();second();f.stop();}
  });
  await notificationCase('notification scope: partial Fan withdrawals fence cached wake and startup offers',async()=>{
   for(const scopedOnly of [false,true]){
    const startup={fanStartupWakeGeneration:9,fanStartupWakeBoundary:'test-startup-boundary'};
    const current=fact(8,'resuming',11,{observedNotificationSequence:21,suspendSerial:3,
     notificationPending:false,hardwareWritesAllowed:false,...startup});
    const ready={...current,fanWakeGeneration:9};
    const f=await boot(scopedOnly?current:ready);
    try{
     if(scopedOnly)f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true});
     assert(f.source.isSharedFanSuspendSuperseded(9));
     const denied={...current,fanWakeGeneration:0,fanStartupWakeGeneration:0};delete denied.suspendSerial;
     f.emit('power.lifecycleChanged',denied);
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),false,'the explicit partial withdrawal retires scoped proof');
     f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true});
     f.emit('power.lifecycleChanged',ready);
     assert.equal(f.state().fanWakeGeneration,undefined,'old notification cannot restore Fan wake');
     assert.equal(f.state().fanStartupWakeGeneration,undefined,'old notification cannot restore a startup offer');
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),false);
     await flush();await f.reply(ready);
     assert.equal(f.state().fanWakeGeneration,9);
     assert.equal(f.state().fanStartupWakeBoundary,startup.fanStartupWakeBoundary);
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: same-stamp F5 denial does not grant an independently closed write gate',async()=>{
   const preparing=fact(8,'resuming',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true,notificationPending:false});
   const denied={...preparing,phase:'ready',hardwareWritesAllowed:true,resumeReady:false};
   for(const confirmReady of [false,true]){
    const f=await boot(preparing);
    try{
     f.source.beginSharedPowerLifecycleReadback({confirmReady})(denied);
     assert.equal(f.state().resumeReady,false);
     assert.equal(f.state().hardwareWritesAllowed,false,'a direct denial cannot open the other gate');
     assert.equal(f.state().phase,'resuming');
     await flush();await f.reply(denied);
     assert.equal(f.state().hardwareWritesAllowed,true,'the original shared read can admit Ready');
     assert.equal(f.state().resumeReady,false,'public Ready cannot replace an explicitly denied F5');
     f.emit('power.lifecycleChanged',{...denied,resumeReady:true});
     assert.equal(f.state().resumeReady,false,'a shared read confirming only writes cannot retire the F5 denial');
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: newer scoped hints revoke old write admission before matching readback',async()=>{
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3});
   const next={...ready,publicationRevision:12,observedNotificationSequence:22,suspendSerial:4};
   const hint={generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}};
   for(const reentrant of [false,true]){
    const initial=reentrant?fact(8,'resuming',10,{observedNotificationSequence:21,suspendSerial:3}):ready;
    const f=await boot(initial),delivered=[],late=[];
    let inject=reentrant;
    const observe=value=>[value.phase,value.inputReady,module.exports.sharedPowerWriteScope(value)?.join(':')??null];
    const first=f.source.onSharedPowerLifecycle(value=>{
     if(!inject||value.hardwareWritesAllowed!==true)return;
     inject=false;f.emit('power.resumed',hint);
    });
    const second=f.source.onSharedPowerLifecycle(value=>delivered.push(observe(value)));
    let offLate=()=>{};
    try{
     delivered.length=0;
     if(reentrant)f.emit('power.lifecycleChanged',ready);else f.emit('power.resumed',hint);
     assert.equal(f.state().admissionRevision,1,'the held scope must retire the initial admission');
     assert.deepEqual(observe(f.state()),['ready',false,null],'a known newer scope must revoke old cached write admission');
     assert.deepEqual(delivered,[['ready',false,null]],'existing subscribers must see one revocation without any stale new admission');
     offLate=f.source.onSharedPowerLifecycle(value=>late.push(observe(value)));
     assert.deepEqual(late,[['ready',false,null]],'a new subscriber must not inherit retired write admission');
     for(let i=0;i<30;i++)f.emit('power.resumed',hint);
     await flush();assert.equal(f.calls,2);
     await f.reply(ready);
     assert.equal(module.exports.sharedPowerWriteScope(f.state()),null);
     assert.equal(await f.fire(),1000);await f.reply(next);
     assert.equal(f.state().admissionRevision,1,'readmission keeps the new local identity');
     assert.deepEqual(delivered,[['ready',false,null],['ready',true,'8:4:22']]);
     assert.deepEqual(late,delivered);assert.deepEqual(wireState(f.state()),next);assert.equal(f.timers.size,0);
    }finally{offLate();first();second();f.stop();}
   }
  });
  await notificationCase('notification scope: a scoped F5 hint cannot borrow the cached same-generation receipt',async()=>{
   const prior=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:true});
   const current={...prior,publicationRevision:12,observedNotificationSequence:22,suspendSerial:4};
   const f=await boot(prior);
   const hint=value=>f.emit('power.resume-ready',{generation:value.generation,
    readbackScope:{suspendSerial:value.suspendSerial,notificationSequence:value.observedNotificationSequence}});
   try{
    hint(prior);await flush();assert.equal(f.calls,1,'a matching confirmed F5 hint needs no read');
    hint(current);hint(prior);hint(current);
    assert.equal(f.state().scopeReadbackPending,true,'new F5 hint must fence the old same-generation receipt');
    assert.equal(f.state().resumeReady,false);assert.equal(f.state().hardwareWritesAllowed,false);
    assert.equal(f.state().suspendSerial,3,'the hint cannot advance public authority');
    await flush();assert.equal(f.calls,2);await f.reply(prior);
    assert.equal(f.state().resumeReady,false,'an old read cannot restore F5');
    assert.equal(await f.fire(),1000);await f.reply(current);
    assert.deepEqual(wireState(f.state()),current);
    hint(prior);hint(current);await flush();assert.equal(f.calls,3);assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: same-scope F5 hint replaces a held pre-F5 read',async()=>{
   const prior=fact(8,'resuming',11,{observedNotificationSequence:22,suspendSerial:4,resumeReady:false});
   const ready=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:4,resumeReady:true});
   const f=await boot(prior),confirmed=[];
   const hint=()=>f.emit('power.resume-ready',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
   try{
    await flush();assert.equal(await f.fire(),1000);
    const old=f.pending.shift();assert(old);
    const calls=f.calls;
    hint();await flush();
    assert.equal(f.calls,calls+1,'current F5 hint must start a read before the obsolete reply settles');
    assert.equal(old.signal.aborted,true);
    assert.equal(f.state().resumeReady,false,'the hint itself is not a receipt');
    const current=f.pending[0];assert(current);
    hint();old.resolve({...ready,publicationRevision:99});await flush();
    assert.equal(f.calls,calls+1);assert.equal(current.signal.aborted,false);
    assert.deepEqual(confirmed,[]);assert.equal(f.state().publicationRevision,11);
    await f.reply(ready);assert.deepEqual(confirmed,[12]);
    assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: same-scope Ready aliases replace a held pre-Ready read once',async()=>{
   for(const first of ['power.ready','power.resumed']){
    const prior=fact(8,'resuming',11,{observedNotificationSequence:22,suspendSerial:4,resumeReady:false});
    const ready=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:4,resumeReady:true});
    const f=await boot(prior), confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    const hint={generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}};
    try{
     await flush();assert.equal(await f.fire(),1000);
     const old=f.pending.shift();assert(old);
     const calls=f.calls;
     f.emit(first,{...hint,readbackScope:{...hint.readbackScope,notificationSequence:21}});await flush();
     assert.equal(f.calls,calls);assert.equal(old.signal.aborted,false);
     f.source.requestSharedPowerLifecycleScopedReadback([8,4,22]);await flush();
     assert.equal(f.calls,calls,'a consumer scope observation cannot spend the Ready alias replacement');
     assert.equal(old.signal.aborted,false);
     f.emit(first,hint);await flush();
     assert.equal(f.calls,calls+1,first+' must replace the held pre-Ready read');
     assert.equal(old.signal.aborted,true);
     assert.equal(f.state().hardwareWritesAllowed,false);
     const current=f.pending[0];assert(current);
     for(const alias of ['power.ready','power.resumed'])f.emit(alias,hint);
     old.resolve({...ready,publicationRevision:99});await flush();
     assert.equal(f.calls,calls+1);assert.equal(current.signal.aborted,false);
     assert.deepEqual(confirmed,[]);assert.equal(f.state().publicationRevision,11);
     await f.reply(ready);assert.deepEqual(confirmed,[12]);
     assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  for(const event of ['power.resume-ready','power.ready','power.resumed'])await notificationCase(`notification scope: current ${event} leaves saturated backoff once`,async()=>{
   const scope={observedNotificationSequence:22,suspendSerial:4};
   const prior=fact(8,'resuming',11,{...scope,resumeReady:false});
   const ready=fact(8,'ready',12,{...scope,resumeReady:true});
   const f=await boot(prior);
   const hint=(sequence=22)=>f.emit(event,{generation:8,readbackScope:{suspendSerial:4,notificationSequence:sequence}});
   try{
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
    const oldTimer=[...f.timers.values()][0];assert.equal(oldTimer.ms,30000);
    const calls=f.calls;
    hint(21);await flush();assert.equal(f.calls,calls,'old hint must preserve the delay');
    hint();await flush();assert.equal(f.calls,calls+1,'current hint must leave saturated backoff');
    assert.equal(f.state().resumeReady,false);
    oldTimer.fn();hint();await flush();assert.equal(f.calls,calls+1);
    await f.fail();hint();await flush();assert.equal(f.calls,calls+1);
    assert.equal(await f.fire(),1000,'only the first hint leaves backoff; failure retains bounded cadence');
    await f.reply(ready);assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: ordinary Ready copies do not displace a scoped F5 read',async()=>{
   const receipt={generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}};
   const current=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:4,resumeReady:true});
   for(const alias of ['power.ready','power.resumed'])for(const f5First of [true,false]){
    const f=fixture();
    try{
     f.emit(f5First?'power.resume-ready':alias,receipt);await flush();
     assert.equal(f.calls,1);const first=f.pending[0];
     f.emit(f5First?alias:'power.resume-ready',receipt);await flush();
     assert.equal(first.signal.aborted,!f5First,alias+' must not abort a covering F5 read');
     assert.equal(f.calls,f5First?1:2);assert.equal(f.state(),null);
     if(!f5First){await f.reply({...current,resumeReady:false});assert.equal(f.state(),null);}
     await f.reply(current);
     assert.deepEqual(wireState(f.state()),current);assert.equal(f.timers.size,0);
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: a first scoped F5 hint cannot publish Ready',async()=>{
   const f=fixture();
   const current=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:4,resumeReady:true});
   try{
    f.emit('power.resume-ready',{...current,readbackScope:{suspendSerial:4,notificationSequence:22}});
    assert.equal(f.state(),null);assert.deepEqual(f.seen,[]);
    await flush();assert.equal(f.calls,1);await f.reply(current);
    assert.deepEqual(wireState(f.state()),current);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: a cold scoped hint requires a complete authority receipt',async()=>{
   const ready=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:4,resumeReady:true,fanWakeGeneration:9});
   const {publicationRevision:_,...partial}=ready;
   for(const via of ['read','event']){
    const f=fixture(),confirmed=[];
    const off=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    try{
     f.emit('power.ready',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
     await flush();
     if(via==='event')f.emit('power.lifecycleChanged',partial);else await f.reply(partial);
     assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false,via+' cannot open a scoped gate without a publication revision');
     assert.notEqual(f.state()?.resumeReady,true);
     assert.equal(f.state()?.fanWakeGeneration,undefined);
     assert.deepEqual(confirmed,[]);
     if(via==='read')assert.equal(await f.fire(),1000);
     await f.reply(ready);
     assert.deepEqual(confirmed,[12]);assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: cached input and F5 are revoked independently of write admission',async()=>{
   const scope={notificationPending:false,observedNotificationSequence:21,suspendSerial:3};
   const input=fact(8,'ready',10,{...scope,hardwareWritesAllowed:false,gamepadUiRestart:true});
   const waking=fact(8,'resuming',10,{...scope,resumeReady:true,fanWakeGeneration:9});
   for(const [old,denied] of [[input,{...input,inputReady:false,gamepadUiRestart:false}],
    [waking,{...waking,resumeReady:false,fanWakeGeneration:undefined}]]){
    const f=await boot(old),seen=[],replayed=[];
    const evidence=state=>[state.phase,state.inputReady,state.gamepadUiRestart,state.resumeReady,state.fanWakeGeneration];
    const off=f.source.onSharedPowerLifecycle(state=>seen.push(evidence(state)),{observeFanWakeGeneration:true});
    let offReplay=()=>{};
    try{
     f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial:3,notificationSequence:22}});
     offReplay=f.source.onSharedPowerLifecycle(state=>replayed.push(evidence(state)),{observeFanWakeGeneration:true});
     assert.deepEqual(evidence(f.state()),evidence(denied));
     assert.deepEqual(seen,[evidence(old),evidence(denied)],'already subscribed consumers must revoke independent readiness too');
     assert.deepEqual(replayed,[evidence(denied)]);
     await flush();assert.equal(f.calls,1,'a sequence-only scoped hint must keep the existing non-Ready retry');
     assert.equal(await f.fire(),1000);
     await flush();assert.equal(f.calls,2);
     const current={...old,publicationRevision:11,observedNotificationSequence:22};
     await f.reply(current);
     assert.deepEqual(replayed,[evidence(denied),evidence(current)]);
     assert.deepEqual(seen,[evidence(old),evidence(denied),evidence(current)]);
     assert.equal(module.exports.sharedPowerWriteScope(f.state()),null,'partial readiness cannot create write admission');
     f.emit('power.lifecycleChanged',fact(8,'ready',12,{suspendSerial:4,observedNotificationSequence:22}));
     assert.equal(f.timers.size,0);
    }finally{offReplay();off();f.stop();}
   }
  });
  await notificationCase('notification scope: coalesced same-generation suspend retires compatibility hint deduplication',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.suspendSerial),{observeSuspendSerial:true});
   const ordinary=f.seen.length;
   try{
    for(const serial of [4,5]){
     const calls=f.calls;
     // The legacy wire carries the same generation for both real boundaries.
     // The full publication is deliberately dropped; only the read can advance it.
     for(let i=0;i<100;++i)f.emit('power.suspending',{generation:8});
     await flush();
     assert.equal(f.calls,calls+1,'a verified newer suspend scope must allow the next compatibility hint');
     assert.equal(f.state().suspendSerial,serial-1,'a hint cannot create authority');
     await f.reply({...ready,publicationRevision:10+serial,observedNotificationSequence:21+serial,suspendSerial:serial});
     assert.equal(f.calls,calls+1,'duplicate hints in one round must not create another read');
     assert.equal(f.timers.size,0);
    }
    assert.deepEqual(seen,[3,4,5]);assert.equal(f.seen.length,ordinary);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: scoped hint survives a delayed legacy hint without granting authority',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.suspendSerial),{observeSuspendSerial:true});
   const emit=(generation,suspendSerial,notificationSequence)=>f.emit('power.suspending',{
    generation,readbackScope:{suspendSerial,notificationSequence},known:true,hardwareWritesAllowed:true,
   });
   try{
    f.emit('power.suspending',{generation:8});await flush();await f.reply(ready);
    assert.equal(f.calls,2,'a delayed legacy hint may read the same scope');
    emit(8,4,22);await flush();
    assert.equal(f.calls,3,'a newer scoped hint must not be swallowed by the legacy hint');
    assert.deepEqual(wireState(f.state()),fencedReady(ready),'a hint revokes old permits without advancing the observed snapshot');
    for(let i=0;i<100;i++){
     emit(8,4,22); // identical in-flight hint
     emit(8,2,21); // old suspend scope
     emit(8,3,20); // old notification within the accepted suspend scope
     emit(7,3,21); // retired generation
    }
    const current={...ready,suspendSerial:4,observedNotificationSequence:22,publicationRevision:11};
    await f.reply(current);
    assert.deepEqual(seen,[3,3,4]);assert.deepEqual(wireState(f.state()),current);
    emit(8,3,21);await flush();
    assert.equal(f.calls,3,'retired scoped hints cannot discard the new read or restart polling');
    assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: native compatibility twins can recover a dropped primary hint',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const route of ['twin-only','primary-first','twin-first'])for(const generation of [8,9]){
    const suspended=fact(generation,'suspended',11,{observedNotificationSequence:22,suspendSerial:4});
    const current=fact(generation,'ready',12,{observedNotificationSequence:23,suspendSerial:4});
    const f=await boot(ready);
    const emit=async(primary,twin,receipt,eventType)=>{
     const hint={generation:receipt.generation,readbackScope:{suspendSerial:receipt.suspendSerial,notificationSequence:receipt.observedNotificationSequence}};
     if(route==='primary-first'){f.emit(primary,hint);await flush();}
     f.emit(twin,{...hint,eventType});
     if(route==='twin-first'){await flush();f.emit(primary,hint);}
    };
    try{
     await emit('power.suspending','power.pending',suspended,'PowerPending');
     assert.equal(f.state().hardwareWritesAllowed===true,false,route+': pending hint must fence the old Ready');
     await flush();assert.equal(f.calls,2,route);await f.reply(suspended);
     assert.deepEqual(wireState(f.state()),suspended,route+': the original read must accept Suspend');
     await emit('power.resumed','power.ready',current,'PowerReady');
     assert.equal(f.state().hardwareWritesAllowed,false,route+': the compatibility hint cannot grant writes');
     assert.equal(f.timers.size,1,route+': same suspend keeps the existing retry');
     await f.fire();
     await flush();assert.equal(f.calls,3,route+': one successor read');await f.reply(current);
     assert.deepEqual(wireState(f.state()),current);assert.equal(f.calls,3);assert.equal(f.timers.size,0);
     await emit('power.suspending','power.pending',suspended,'PowerPending');await flush();
     assert.deepEqual(wireState(f.state()),current);assert.equal(f.calls,3,route+': old twin must not re-arm reads');
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: an old Ready cannot settle a newer scoped read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const current={...ready,suspendSerial:4,observedNotificationSequence:22,publicationRevision:11};
   const f=await boot(ready),confirmed=[],rechecks=[];
   const off=f.source.onSharedPowerLifecycle(()=>{},{onReadyRecheck:value=>rechecks.push(value.suspendSerial)});
   const hint=()=>f.emit('power.suspending',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
   try{
    hint();await flush();await f.reply(ready);
    assert.deepEqual({confirmed,rechecks,timers:f.timers.size},{confirmed:[],rechecks:[],timers:1},
      'old Ready must leave the new boundary outstanding and cannot confirm or recheck recovery');
    assert.deepEqual(wireState(f.state()),fencedReady(ready),'the compatibility hint cannot advance cached authority');
    for(let i=0;i<100;i++)hint();
    await flush();assert.equal(f.calls,2,'duplicate hints must preserve the scheduled retry');
    assert.equal(await f.fire(),1000);await f.reply(current);
    assert.deepEqual(confirmed,[4]);assert.deepEqual(wireState(f.state()),current);assert.equal(f.timers.size,0);
   }finally{cancel();off();f.stop();}
  });
  await notificationCase('notification scope: a Ready alias advancing ingress leaves saturated backoff',async()=>{
   const waiting=fact(8,'resuming',10,{observedNotificationSequence:21,suspendSerial:3});
   const ready=fact(8,'ready',11,{observedNotificationSequence:22,suspendSerial:3});
   for(const alias of ['power.ready','power.resumed']){
    const f=await boot(waiting),confirmed=[];
    const off=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
    const hint={generation:8,readbackScope:{suspendSerial:3,notificationSequence:22}};
    try{
     for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
     const oldTimer=[...f.timers.values()][0],before=f.calls;
     assert.equal(oldTimer?.ms,30000);
     f.emit(alias,hint);await flush();
     assert.equal(f.calls,before+1,'new Ready ingress must not wait behind the previous ingress retry');
     assert.equal(f.state().hardwareWritesAllowed,false);
     oldTimer.fn();
     await f.reply({...ready,publicationRevision:10,observedNotificationSequence:21});
     assert.equal(f.state().hardwareWritesAllowed,false,'a read that still predates the hint cannot admit work');
     assert.deepEqual(confirmed,[]);
     for(const name of ['power.ready','power.resumed'])f.emit(name,hint);
     await flush();assert.equal(f.calls,before+1);
     assert.equal(await f.fire(),1000);await f.reply(ready);
     assert.deepEqual(confirmed,[22]);assert.equal(f.calls,before+2);assert.equal(f.timers.size,0);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: Ready aliases replace a held consumer floor read once',async()=>{
   const prior=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const ready=fact(8,'ready',11,{observedNotificationSequence:22,suspendSerial:4});
   const hint={generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}};
   for(const first of ['power.ready','power.resumed'])for(const floor of ['consumer','pending']){
    const f=await boot(prior),confirmed=[];
    if(floor==='consumer')f.source.requestSharedPowerLifecycleScopedReadback([8,4,22]);
    else f.emit('power.pending',hint);
    const off=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
    try{
     await flush();assert.equal(f.calls,2);
     const held=f.pending.shift();assert(held);
     assert.equal(f.state().hardwareWritesAllowed,false);
     f.emit(first,{...hint,readbackScope:{suspendSerial:3,notificationSequence:21}});
     await flush();assert.equal(held.signal.aborted,false);assert.equal(f.calls,2);
     f.emit(first,hint);await flush();
     assert.equal(f.calls,3,first+' must replace the held '+floor+' floor read');
     assert.equal(held.signal.aborted,true);
     for(const alias of ['power.ready','power.resumed'])f.emit(alias,hint);
     held.resolve(ready);await flush();
     assert.equal(f.calls,3);assert.equal(f.pending[0]?.signal.aborted,false);
     assert.equal(f.state().hardwareWritesAllowed,false);assert.deepEqual(confirmed,[]);
     await f.reply(ready);assert.deepEqual(confirmed,[4]);assert.equal(f.timers.size,0);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: a superseded read does not spend the newer floor retry delay',async()=>{
   const start=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const older={...start,publicationRevision:11,observedNotificationSequence:22,suspendSerial:4};
   const current={...start,publicationRevision:12,observedNotificationSequence:23,suspendSerial:5};
   for(const failOld of [false,true]){
    const f=await boot(start),confirmed=[];
    const hint=value=>f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial:value.suspendSerial,notificationSequence:value.observedNotificationSequence}});
    let cancel=()=>{};
    try{
     hint(older);await flush();assert.equal(f.calls,2);
     const old=f.pending.shift();
     hint(current);cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
     for(let i=0;i<100;i++){hint(older);hint(current);}
     await flush();assert.equal(f.calls,3,'a strictly newer floor must read before the old transport settles');
     assert.equal(old.signal.aborted,true,'the superseded IPC wait must be retired');
     assert.equal(f.pending[0].signal.aborted,false);
     assert.equal(f.timers.size,0);assert.deepEqual(confirmed,[]);assert.deepEqual(wireState(f.state()),fencedReady(start));
     if(failOld){
      old.reject(Error('late old read failure'));await flush();
      assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.inFlight,true,'old finally must not clear the new read');
      assert.equal(f.source.getSharedPowerLifecycleDiagnostics().counters.readFailed,0,'old failure must not count against the new scope');
     }
     await f.fail();
     for(let i=0;i<100;i++)hint(current);
     await flush();assert.equal(f.calls,3,'the newest floor must preserve its own failure backoff');
     assert.equal(await f.fire(),1000);await f.reply(current);
     if(!failOld){old.resolve(older);await flush();}
     assert.deepEqual(confirmed,[5]);assert.deepEqual(wireState(f.state()),current);assert.equal(f.timers.size,0);
     assert.equal(f.calls,4);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: a newer receipt leaves the preceding scoped readback delay',async()=>{
   const stamp={observedNotificationSequence:21,suspendSerial:3};
   for(const phase of ['ready','resuming']){
    const base=fact(8,phase,10,stamp);
    const current=fact(8,'ready',12,{...stamp,observedNotificationSequence:23});
    const f=await boot(base);
    const hint=sequence=>f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial:3,notificationSequence:sequence}});
    try{
     if(phase==='resuming')assert.equal(await f.fire(),1000);
     hint(22);await flush();
     if(phase==='resuming'){
      const retired=f.pending.shift();assert(retired?.signal.aborted);
      retired.resolve(base);await flush();
     }
     for(const delay of (phase==='ready'?[1000,2000,5000,15000]:[2000,5000,15000])){await f.fail();assert.equal(await f.fire(),delay);}
     await f.fail();
     const oldTimer=[...f.timers.values()][0],calls=f.calls;
     assert.equal(oldTimer.ms,30000);
     hint(22);hint(21);await flush();assert.equal(f.calls,calls);
     hint(23);await flush();
     assert.equal(f.calls,calls+1,phase+': new scoped receipt must not wait behind the obsolete retry');
     assert.equal(f.state().hardwareWritesAllowed,false,'the hint does not grant writes');
     oldTimer.fn();await flush();assert.equal(f.calls,calls+1);
     await f.fail();hint(23);hint(22);await flush();assert.equal(f.calls,calls+1);
     assert.equal(await f.fire(),1000);await f.reply(current);
     assert.deepEqual(wireState(f.state()),current);
     assert.equal(f.timers.size,0);
    }finally{f.stop();}
   }
  });
  for(const route of ['consumer scope','direct Ready receipt','Fan-only receipt','pending alias'])await notificationCase(`notification scope: ${route} with newer native scope leaves stale blocked backoff once`,async()=>{
   const stamp={observedNotificationSequence:21,suspendSerial:3};
   const waiting=fact(8,'resuming',10,stamp);
   const ready=fact(8,'ready',12,{...stamp,observedNotificationSequence:23});
   const f=await boot(waiting),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
   const hint=sequence=>{
    if(route==='consumer scope')f.source.requestSharedPowerLifecycleScopedReadback([8,3,sequence]);
    else if(route==='direct Ready receipt')f.source.beginSharedPowerLifecycleReadback({confirmReady:true})({...ready,observedNotificationSequence:sequence});
    else if(route==='Fan-only receipt')f.emit('power.lifecycleChanged',{...ready,observedNotificationSequence:sequence,notificationPending:false,fanWakeOnly:true,fanWakeGeneration:9});
    else f.emit('power.pending',{generation:8,eventType:'PowerPending',readbackScope:{suspendSerial:3,notificationSequence:sequence}});
   };
   try{
    hint(22);
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
    const oldTimer=[...f.timers.values()][0],before=f.calls;
    assert.equal(oldTimer?.ms,30000);
    hint(22);hint(21);await flush();assert.equal(f.calls,before);
    hint(23);await flush();
    assert.equal(f.calls,before+1,`${route}: newer native scope must release the stale saturated retry`);
    assert.equal(f.state().hardwareWritesAllowed,false);assert.deepEqual(confirmed,[]);
    oldTimer.fn();hint(23);await flush();
    assert.equal(f.calls,before+1);assert.equal(f.pending[0]?.signal.aborted,false);
    await f.fail();hint(23);await flush();assert.equal(f.calls,before+1);
    assert.equal(await f.fire(),1000);await f.reply(ready);
    assert.deepEqual(confirmed,[23]);assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: a same-scope Fan hint releases blocked readback once',async()=>{
   const scope={observedNotificationSequence:22,suspendSerial:4};
   const waiting=fact(8,'resuming',11,{...scope,resumeReady:false});
   const ready=fact(8,'ready',12,{...scope,resumeReady:true});
   const f=await boot(waiting),seen=[],confirmed=[];
   const stop=f.source.onSharedPowerLifecycle(value=>{if(value.fanWakeGeneration)seen.push(value);},{observeFanWakeGeneration:true});
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
   const hint=(sequence=22)=>f.emit('power.lifecycleChanged',{...ready,observedNotificationSequence:sequence,notificationPending:false,fanWakeOnly:true,fanWakeGeneration:9});
   try{
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
    const oldTimer=[...f.timers.values()][0],before=f.calls;
    assert.equal(oldTimer?.ms,30000);
    hint(21);await flush();assert.equal(f.calls,before);assert.deepEqual(seen,[]);
    hint();await flush();
    assert.equal(f.calls,before+1,'the sole current Fan hint must resume the saturated public read');
    assert.equal(seen.length,1);assert.equal(f.source.sharedPowerWriteScope(seen[0]),null);
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null);assert.deepEqual(confirmed,[]);
    oldTimer.fn();hint();await flush();assert.equal(f.calls,before+1);assert.equal(f.pending[0]?.signal.aborted,false);
    await f.fail();hint();await flush();assert.equal(f.calls,before+1);
    assert.equal(await f.fire(),1000);await f.reply(ready);
    assert.deepEqual(confirmed,[12]);assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
   }finally{cancel();stop();f.stop();}
  });
  for(const event of ['power.lifecycleChanged','power.ready','power.resumed','power.resume-ready','power.pending'])
  await notificationCase(`notification scope: the first ${event} scope releases saturated startup readback`,async()=>{
   const f=fixture(),confirmed=[];
   const ready=fact(8,'ready',12,{suspendSerial:4,observedNotificationSequence:22,resumeReady:true});
   const hint=()=>f.emit(event,event==='power.lifecycleChanged'?
    {...ready,notificationPending:false,fanWakeOnly:true,fanWakeGeneration:9}:
    {generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
   try{
    await flush();await f.fail();
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
    const oldTimer=[...f.timers.values()][0],before=f.calls;
    assert.equal(oldTimer?.ms,30000);assert.equal(f.state(),null);
    hint();await flush();
    assert.equal(f.calls,before+1,'the first trusted scope must release the saturated startup retry');
    assert.equal(f.state(),null);assert.deepEqual(confirmed,[]);
    oldTimer.fn();hint();await flush();assert.equal(f.calls,before+1);
    await f.reply(ready);
    assert.deepEqual(confirmed,[12]);assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: late old suspend cannot invalidate read for the newer floor',async()=>{
   for(const name of ['power.lifecycleChanged','power.suspending','power.resuming','power.pending']){
   const base=fact(8,'ready',10,{suspendSerial:3,observedNotificationSequence:21});
   const old=fact(8,'suspended',11,{suspendSerial:4,observedNotificationSequence:22});
   const current=fact(8,'ready',12,{suspendSerial:5,observedNotificationSequence:23});
   const f=await boot(base),confirmed=[];
   f.source.requestSharedPowerLifecycleScopedReadback([8,5,23]);
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
   try{
    await flush();assert.equal(f.calls,2);
    f.emit(name,name==='power.lifecycleChanged'?old:{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null);
    assert.deepEqual(confirmed,[]);
    await f.reply(current);
    assert.deepEqual(confirmed,[5],`${name}: the current authoritative read must survive a delayed suspend below its floor`);
    assert.deepEqual(wireState(f.state()),current);assert.equal(f.calls,2);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: a newer authoritative suspend replaces unresolved readback',async()=>{
   for(const wait of ['in-flight','backoff','hint-owns-current','reentrant-suspend','direct-in-flight','direct-backoff','shared-read']){
    const base=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3});
    const older=fact(8,'suspended',12,{observedNotificationSequence:22,suspendSerial:4});
    const newer=fact(8,'suspended',13,{observedNotificationSequence:23,suspendSerial:5});
    const latest=wait==='reentrant-suspend'?fact(9,'suspended',14,{observedNotificationSequence:24,suspendSerial:6}):newer;
    const f=await boot(base),confirmed=[];
    let cancel=()=>{},offNested=()=>{};
    try{
     f.emit('power.lifecycleChanged',older);
     cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
     assert.equal(await f.fire(),1000);
     let old=f.pending[0],oldTimer;
     if(wait.endsWith('backoff')){
      for(const delay of [2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
      await f.fail();oldTimer=[...f.timers.values()][0];assert.equal(oldTimer.ms,30000);old=null;
     }
     if(wait==='hint-owns-current'){
      f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial:5,notificationSequence:23}});await flush();
      assert.equal(old.signal.aborted,true);
      await f.reply(older); // Retired previous-suspend response.
      old=null;
      await f.fail();assert.equal(await f.fire(),1000);
     }
     if(wait==='reentrant-suspend')offNested=f.source.onSharedPowerLifecycle(value=>{
      if(value.suspendSerial===newer.suspendSerial)f.emit('power.lifecycleChanged',latest);
     },{observeSuspendSerial:true});
     const count=f.calls;
     const readback=f.source.beginSharedPowerLifecycleReadback();
     if(wait.startsWith('direct-'))readback(newer);
     else if(wait==='shared-read'){
      await f.reply(newer);
      assert.equal(old.signal.aborted,false,'the public read must not retire itself after learning a new scope');
      assert.equal(f.calls,count,'the public read stays on its existing retry path');
      assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false);
      assert.deepEqual(confirmed,[]);
      assert.equal(await f.fire(),2000);
      await f.reply({...newer,phase:'ready',hardwareWritesAllowed:true,inputReady:true,publicationRevision:14});
      assert.deepEqual(confirmed,[5]);assert.equal(f.timers.size,0);continue;
     }else f.emit('power.lifecycleChanged',newer);
     await flush();
     const alreadyCurrent=wait==='hint-owns-current';
     assert.equal(f.calls,count+Number(!alreadyCurrent),'current authoritative suspend must not inherit old transport or backoff: '+wait);
     assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false);
     assert.deepEqual(confirmed,[]);
     if(old){
      assert.equal(old.signal.aborted,true);
      await f.reply({...older,phase:'ready',hardwareWritesAllowed:true});
      assert.deepEqual(confirmed,[],'an old Ready must not confirm the new request');
     }
     if(oldTimer){oldTimer.fn();await flush();assert.equal(f.calls,count+1,'late old timer must not consume the new retry');}
     const currentCount=f.calls;
     f.emit('power.lifecycleChanged',older);
     f.emit('power.lifecycleChanged',newer);
     if(wait.startsWith('direct-')){
      readback(older);
      readback(newer);
     }
     await flush();assert.equal(f.calls,currentCount);
     if(alreadyCurrent){
      // A read sent for the already-current hint must not be aborted again.
      // It still started before authoritative suspension was observed.
      assert.equal(f.pending[0].signal.aborted,false);
      await f.reply({...latest,phase:'ready',hardwareWritesAllowed:true,inputReady:true,publicationRevision:latest.publicationRevision+1});
      assert.deepEqual(confirmed,[]);
      assert.equal(await f.fire(),2000,'the same scope does not reset the retry delay already spent');
     }else{
      await f.fail();assert.equal(await f.fire(),1000,'only a fresh scope restarts the existing retry delay');
     }
     await f.reply({...latest,phase:'ready',hardwareWritesAllowed:true,inputReady:true,publicationRevision:latest.publicationRevision+1});
     assert.deepEqual(confirmed,[latest.suspendSerial],wait);assert.equal(f.timers.size,0);
     assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true);
    }finally{offNested();cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: first suspend retires the previous Ready observation',async()=>{
   for(const route of ['event','direct-readback'])for(const wait of ['in-flight','backoff']){
    const base=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3});
    const suspended=fact(8,'suspended',12,{observedNotificationSequence:22,suspendSerial:4});
    const ready=fact(8,'ready',13,{observedNotificationSequence:23,suspendSerial:4});
    const f=await boot(base),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
    try{
     await flush();
     let retired;
     if(wait==='in-flight')retired=f.pending.shift();
     else await f.fail();
     const calls=f.calls;
     if(route==='event')f.emit('power.lifecycleChanged',suspended);
     else f.source.beginSharedPowerLifecycleReadback()(suspended);
     await flush();
     assert.equal(f.calls,calls+1,route+': first suspend must immediately read its own scope, even if Ready push is lost ('+wait+')');
     assert.equal(f.timers.size,0);
     assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false);
     if(retired){
      assert.equal(retired.signal.aborted,true);
      retired.resolve({...base,publicationRevision:99});await flush();
      assert.deepEqual(confirmed,[]);
      assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.inFlight,true);
     }
     await f.reply(ready);
     assert.deepEqual(confirmed,[4]);assert.deepEqual(wireState(f.state()),ready);
     assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: same-stamp write denial releases a held Ready read',async()=>{
   for(const order of ['writes-only','together','writes-first','f5-first']){
   const f5=order!=='writes-only';
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,resumeReady:f5});
   const denied={...ready,hardwareWritesAllowed:false,resumeReady:false};
   const f=await boot(ready),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.admissionRevision));
   try{
    await flush();
    const old=f.pending.shift();assert(old);
    if(order==='writes-first'||order==='f5-first'){
     f.emit('power.lifecycleChanged',order==='writes-first'?{...ready,hardwareWritesAllowed:false}:{...ready,resumeReady:false});
     f.emit('power.lifecycleChanged',order==='writes-first'?{...ready,resumeReady:false}:{...ready,hardwareWritesAllowed:false});
     assert.deepEqual([f.state().hardwareWritesAllowed,f.state().resumeReady],[false,false],order+': accept the new denial without restoring the other grant');
    }else f.emit('power.lifecycleChanged',denied);
    await flush();
    assert.equal(old.signal.aborted,true,'same-stamp write denial must retire the pre-denial read');
    assert.equal(f.calls,3,'one replacement observation starts before the old reply');
    const preHint=f.pending[0];assert(preHint);
    f.emit('power.lifecycleChanged',{...ready,resumeReady:false});
    assert.equal(f.state().hardwareWritesAllowed,false,'a same-stamp broadcast with no F5 still cannot reopen writes');
    f.emit('power.lifecycleChanged',ready);
    assert.equal(f.state().resumeReady,false,'the paired F5 withdrawal also remains effective');
    f.emit('power.lifecycleChanged',denied);await flush();
    assert.equal(preHint.signal.aborted,true,'the first renewal hint retires the read started before it');
    assert.equal(f.calls,4,'duplicate hints and denials cannot replace the renewal read');
    old.resolve(ready);await flush();
    await f.reply(ready);
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false);
    assert.deepEqual(confirmed,[]);
    await f.reply(ready);
    assert.deepEqual(confirmed,[1],'only the post-hint read can confirm Ready');
    assert.equal(f.state().resumeReady,f5);
    assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: coalesced Ready retires the previous suspend backoff',async()=>{
   for(const route of ['event','direct-readback']){
    const base=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3});
    const f=await boot(base),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
    try{
     await flush();
     for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
     await f.fail();
     const timer=[...f.timers.values()][0],calls=f.calls;
     assert.equal(timer.ms,30000);
     const deliver=state=>route==='event'?f.emit('power.lifecycleChanged',state):f.source.beginSharedPowerLifecycleReadback()(state);
     f.emit('power.lifecycleChanged',{...base,publicationRevision:12,observedNotificationSequence:22});await flush();
     assert.equal(f.calls,calls,'updates within the current suspend do not cancel its backoff');
     assert.equal([...f.timers.values()][0],timer);
     const ready=fact(8,'ready',13,{observedNotificationSequence:23,suspendSerial:4});
     deliver(ready);await flush();
     assert.equal(f.calls,calls+1,route+': coalesced Ready must release the previous suspend retry timer');
     assert.deepEqual(confirmed,[],'the projection cannot confirm the waiting reader');
     timer.fn();await flush();assert.equal(f.calls,calls+1,'retired timer cannot issue another read');
     await f.fail();assert.equal(await f.fire(),1000,'the current suspend owns its retry budget');
     await f.reply(ready);assert.deepEqual(confirmed,[4]);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: the first newer suspend hint retires the cached scope backoff',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const [generation,suspendSerial,replaces] of [[8,4,true],[9,3,true],[8,3,false]]){
    const f=await boot(ready);
    try{
     f.source.requestSharedPowerLifecycleReconcile('old-scope');await flush();
     for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
     await f.fail();
     const [oldTimer]=f.timers.values(),calls=f.calls;
     assert.equal(oldTimer.ms,30000);
     const hint={generation,readbackScope:{suspendSerial,notificationSequence:22}};
     f.emit('power.resumed',hint);await flush();
     assert.deepEqual(wireState(f.state()),fencedReady(ready),'a hint still cannot grant admission');
     if(replaces){
      assert.equal(f.calls,calls+1,'first hint for a newer suspend must not inherit the old 30-second backoff');
      assert.equal(f.timers.size,0);
      oldTimer.fn();f.emit('power.resumed',hint);await flush();assert.equal(f.calls,calls+1);
      await f.fail();assert.equal(await f.fire(),1000);
     }else{
      assert.equal(f.calls,calls,'same-suspend sequence advance must retain the old backoff');
      assert.equal([...f.timers.values()][0],oldTimer);
      assert.equal(await f.fire(),30000);
     }
     const current={...ready,generation,suspendSerial,observedNotificationSequence:22,publicationRevision:11};
     await f.reply(current);assert.deepEqual(wireState(f.state()),current);assert.equal(f.timers.size,0);
    }finally{f.stop();}
   }
  });
  await notificationCase('notification scope: a newer floor does not wait for the retired floor backoff',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3}),f=await boot(ready);
   const hint=(suspendSerial,notificationSequence,event='power.resumed')=>
    f.emit(event,{generation:8,readbackScope:{suspendSerial,notificationSequence}});
   const confirmed=[];
   let cancel=()=>{};
   try{
    hint(4,22);await flush();
    for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
    await f.fail();
    const [oldTimer]=f.timers.values();assert.equal(oldTimer.ms,30000);
    const calls=f.calls;
    hint(4,22,'power.resuming');hint(3,21);await flush();
    assert.equal(f.calls,calls,'duplicate and stale scopes must preserve backoff');
    assert.equal([...f.timers.values()][0],oldTimer);
    hint(5,23);cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
    await flush();
    assert.equal(f.calls,calls+1,'the new floor must read without waiting for the old 30-second backoff');
    assert.equal(f.timers.size,0);assert.deepEqual(wireState(f.state()),fencedReady(ready));
    await f.fail();
    const [currentTimer]=f.timers.values();assert.equal(currentTimer.ms,1000);
    oldTimer.fn();hint(4,22);hint(5,23,'power.suspending');await flush();
    assert.equal(f.calls,calls+1,'a retired timer and same-scope hints cannot spend the new retry');
    assert.equal([...f.timers.values()][0],currentTimer);
    assert.equal(await f.fire(),1000);
    const current={...ready,publicationRevision:12,observedNotificationSequence:23,suspendSerial:5};
    await f.reply(current);
    assert.deepEqual(wireState(f.state()),current);assert.deepEqual(confirmed,[5]);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: old non-Ready snapshots can deny writes but cannot deliver recovery receipts',async()=>{
   const start=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const route of ['read','publication']){
    for(const fan of [{fanWakeGeneration:9},{fanStartupWakeGeneration:9,fanStartupWakeBoundary:'1234'}]){
     const f=await boot(start),seen=[];
     const off=f.source.onSharedPowerLifecycle(value=>seen.push(structuredClone(value)),{observeFanWakeGeneration:true,observeSuspendSerial:true});
     const hint={generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}};
     const old=fact(8,'resuming',11,{observedNotificationSequence:21,suspendSerial:3,
      notificationPending:false,resumeReady:true,...fan});
     try{
      f.emit('power.resumed',hint);await flush();assert.equal(f.calls,2);
      if(route==='read')await f.reply(old);
      else f.emit('power.lifecycleChanged',old);
      const denied=f.state();
      assert.deepEqual([denied.phase,denied.hardwareWritesAllowed,denied.resumeReady,denied.fanWakeGeneration,
       denied.fanStartupWakeGeneration,denied.fanStartupWakeBoundary],['resuming',false,false,undefined,undefined,undefined],
       'an old non-Ready snapshot can retain the denial but cannot carry F5 or Fan recovery evidence');
       assert.deepEqual(seen.map(wireState),[start,fencedReady(start),wireState(denied)]);
      if(route==='publication')await f.reply(old); // An old reply still cannot satisfy the newer floor.
      assert.equal(await f.fire(),1000);
      const current={...old,publicationRevision:12,observedNotificationSequence:22,suspendSerial:4};
      await f.reply(current);
      assert.deepEqual(wireState(f.state()),current,'matching non-Ready recovery evidence must still be delivered');
       assert.deepEqual(seen.map(wireState),[start,fencedReady(start),wireState(denied),current]);
      assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false);
      const committed=fact(8,'ready',13,{observedNotificationSequence:22,suspendSerial:4});
      f.emit('power.lifecycleChanged',committed);
      assert.deepEqual(wireState(f.state()),committed);assert.equal(f.timers.size,0);
     }finally{off();f.stop();}
    }
   }
  });
  await notificationCase('notification scope: incomplete phase receipts cannot strand a fenced Ready',async()=>{
   const prior=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const ready=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:4});
   const incomplete=fact(8,'resuming',99,{observedNotificationSequence:22,resumeReady:true});
   for(const via of ['read','event']){
    const f=await boot(prior),confirmed=[];
    const off=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    try{
     f.emit('power.ready',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
     await flush();
     if(via==='read'){await f.reply(incomplete);assert.equal(await f.fire(),1000);}
     else f.emit('power.lifecycleChanged',incomplete);
     assert.equal(f.state().hardwareWritesAllowed,false);
     assert.notEqual(f.state().resumeReady,true);
     await f.reply(ready);
     assert.deepEqual(confirmed,[12],via+' must not make a complete current receipt look stale');
     assert.deepEqual(wireState(f.state()),ready);assert.equal(f.timers.size,0);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: only explicit authority covering the pending boundary can retire it',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),scope=[];
   const off=f.source.onSharedPowerLifecycle(value=>scope.push([value.suspendSerial,value.observedNotificationSequence]),{observeNotificationSequence:true,observeSuspendSerial:true});
   const hint=(suspendSerial,notificationSequence)=>f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial,notificationSequence}});
   try{
    hint(3,22);await flush();
    const {suspendSerial:omitted,...noSerial}=ready;
    await f.reply({...noSerial,publicationRevision:99,observedNotificationSequence:22});
    assert.deepEqual(wireState(f.state()),fencedReady(ready),'an inherited serial cannot satisfy an explicit boundary');
    assert.equal(f.timers.size,1);
    hint(3,23);hint(3,22);await flush();assert.equal(f.calls,2,'new and delayed hints share the original retry');
    f.emit('power.lifecycleChanged',{...ready,publicationRevision:98,observedNotificationSequence:22});
    assert.deepEqual(wireState(f.state()),fencedReady(ready),'a delayed Ready event cannot supersede the outstanding boundary');
    const current={...ready,publicationRevision:11,observedNotificationSequence:24,suspendSerial:4};
    f.emit('power.lifecycleChanged',current);await flush();
    assert.deepEqual(scope,[[3,21],[3,21],[4,24]]);assert.deepEqual(wireState(f.state()),current);
    assert.equal(f.timers.size,0,'a newer covering publication can settle the scoped demand');
    hint(3,23);await flush();assert.equal(f.calls,2);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: a hint arriving during delivery still owns its next read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const middle={...ready,publicationRevision:11,observedNotificationSequence:22,suspendSerial:4};
   const current={...middle,publicationRevision:12,observedNotificationSequence:23,suspendSerial:5};
   const f=await boot(ready),confirmed=[],seen=[];
   const hint=(suspendSerial,notificationSequence)=>f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial,notificationSequence}});
   const off=f.source.onSharedPowerLifecycle(value=>{
    seen.push(value.suspendSerial);
    if(value.suspendSerial===4)hint(5,23);
   },{observeSuspendSerial:true});
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
   try{
    hint(4,22);await flush();await f.reply(middle);
    assert.deepEqual(confirmed,[],'a newer reentrant hint retires the earlier confirmation');
    assert.equal(f.calls,3,'the new boundary owns exactly one successor read');
    await f.reply(middle);assert.deepEqual(confirmed,[]);assert.equal(f.timers.size,1);
    assert.equal(await f.fire(),1000);await f.reply(current);
    assert.deepEqual(seen,[3,3,4,4,5]);assert.deepEqual(confirmed,[5]);assert.equal(f.timers.size,0);
   }finally{cancel();off();f.stop();}
  });
  await notificationCase('notification scope: a covering Ready settles compatibility demand during suspend fanout',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const current=fact(9,'ready',11,{observedNotificationSequence:23,suspendSerial:4});
   const f=await boot(ready),confirmed=[];
   let cancel=()=>{};
   const off=f.source.onSharedPowerLifecycle(value=>{
    if(value.phase!=='suspending')return;
    cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(state=>confirmed.push(state.generation));
    f.emit('power.lifecycleChanged',current);
    cancel();
   });
   try{
    f.emit('power.suspending',{generation:9,readbackScope:{suspendSerial:4,notificationSequence:22}});
    await flush();
    assert.deepEqual(wireState(f.state()),current);
    assert.deepEqual(confirmed,[],'an event cannot confirm a cancelled read');
    assert.equal(f.calls,1,'the outer suspend must not reopen the settled read demand');
    assert.equal(f.timers.size,0);
   }finally{cancel();off();f.stop();}
  });
  await notificationCase('notification scope: cancelling confirmation during the fence preserves the scope read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const current=fact(8,'ready',11,{observedNotificationSequence:22,suspendSerial:4});
   const f=await boot(ready),confirmed=[];
   const off=f.source.onSharedPowerLifecycle(value=>{
    if(value.scopeReadbackPending!==true)return;
    f.source.requestSharedPowerLifecycleReadyConfirmation(state=>confirmed.push(state.generation))();
   });
   try{
    f.emit('power.ready',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
    await flush();
    assert.equal(f.calls,2,'the current scope owns exactly one read after confirmation cancellation');
    assert.equal(f.pending[0]?.signal.aborted,false);
    await f.reply(current);
    assert.deepEqual(wireState(f.state()),current);
    assert.deepEqual(confirmed,[]);
    assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: cancelling an old read cannot overwrite a newer suspend',async()=>{
   for(const route of ['compatibility-hint','direct-preflight']){
    const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
    const middle=fact(9,'ready',11,{observedNotificationSequence:22,suspendSerial:4});
    const suspended=fact(10,'suspended',12,{observedNotificationSequence:23,suspendSerial:5});
    const current=fact(10,'ready',13,{observedNotificationSequence:24,suspendSerial:5});
    const f=await boot(ready),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
    try{
     await flush();const old=f.pending.shift();assert(old);
     old.signal.addEventListener('abort',()=>f.emit('power.lifecycleChanged',suspended),{once:true});
     if(route==='compatibility-hint')
      f.emit('power.resumed',{generation:9,readbackScope:{suspendSerial:4,notificationSequence:22}});
     else f.source.beginSharedPowerLifecycleReadback({confirmReady:true})(middle);
     assert(old.signal.aborted,route);
     assert.deepEqual(wireState(f.state()),suspended,`${route}: cancellation must leave the newer suspend authoritative`);
     const latest=f.seen.findIndex(value=>value.generation===10);
     assert(latest>=0);assert(f.seen.slice(latest).every(value=>value.generation===10));
     old.resolve(middle);f.emit('power.lifecycleChanged',middle);await flush();
     assert.deepEqual(wireState(f.state()),suspended);assert.deepEqual(confirmed,[]);
     const superseded=f.pending.shift();assert(superseded);
     f.emit('power.lifecycleChanged',current);await flush();
     assert(superseded.signal.aborted);
     superseded.resolve(suspended);await flush();
     assert.deepEqual(confirmed,[],'only a successfully read current Ready confirms the request');
     assert.equal(f.pending.length,1,route);
     await f.reply(current);
     assert.deepEqual(wireState(f.state()),current);assert.deepEqual(confirmed,[10]);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: unsubscribe retires the scoped read before a new lifetime',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const wait of ['backoff','read']){
    const f=await boot(ready);
    f.emit('power.resuming',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
    await flush();
    let old;
    if(wait==='backoff'){await f.reply(ready);assert.equal(f.timers.size,1);}
    else {assert.equal(f.pending.length,1);old=f.pending.shift();}
    f.stop();
    if(old)assert.equal(old.signal.aborted,true,'last unsubscribe must retire the transport wait');
    const seen=[];
    const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.generation));
    try{
     await flush();
     if(old){old.resolve(fact(9,'ready',11,{observedNotificationSequence:22,suspendSerial:4}));await flush();assert.deepEqual(seen,[]);}
     await f.reply(fact(2,'ready',1));
     assert.deepEqual(seen,[2]);assert.equal(f.timers.size,0,'a retired scope cannot reject a later lifetime');
    }finally{off();}
   }
  });
  await notificationCase('notification scope: duplicate non-Ready receipts do not start backoff during an owned read',async()=>{
   const asleep=fact(8,'suspended',10,{observedNotificationSequence:21,suspendSerial:3,notificationPending:false});
   const f=await boot(asleep);
   try{
    assert.equal(await f.fire(),1000);
    assert.equal(f.pending.length,1);
    for(let i=0;i<4;++i)f.emit('power.lifecycleChanged',asleep);
    assert.equal(f.calls,2,'duplicate facts cannot start another read');
    assert.equal(f.timers.size,0,'a pending read must finish before retry backoff starts');
    await f.fail();
    assert.equal(await f.fire(),2000,'backoff starts once, after the failed read');
    await f.reply(fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3,notificationPending:false}));
    assert.equal(f.state().hardwareWritesAllowed,true);
    assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: a non-Ready phase alone revokes a same-stamp queued Ready',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3,notificationPending:false});
   const f=await boot(ready);
   const admitted=()=>module.exports.isSharedPowerLifecycleAdmitted(f.state());
   try{
    assert(admitted());
    f.emit('power.lifecycleChanged',{...ready,phase:'resuming'});
    assert.equal(admitted(),false);
    f.emit('power.lifecycleChanged',ready);
    assert.equal(admitted(),false,'a queued Ready must not undo a same-stamp phase revocation');
    await flush();await f.reply(ready);
    assert(admitted(),'a fresh shared read can confirm the same scope');
   }finally{f.stop();}
  });
  await notificationCase('notification scope: omitted write permission cannot be restored by a same-stamp push',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3,notificationPending:false});
   const f=await boot(ready);
   const admitted=()=>module.exports.isSharedPowerLifecycleAdmitted(f.state());
   try{
    assert(admitted());
    const partial={...ready};delete partial.hardwareWritesAllowed;
    f.emit('power.lifecycleChanged',partial);
    assert.equal(admitted(),false);
    f.emit('power.lifecycleChanged',ready);
    assert.equal(admitted(),false,'a stale push cannot supply the missing grant');
    await flush();await f.reply(ready);
    assert(admitted(),'a fresh shared read can confirm the grant');
   }finally{f.stop();}
  });
  await notificationCase('notification scope: an unscoped write denial cannot be undone by the cached Ready stamp',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3,notificationPending:false});
   const f=await boot(ready);
   const admitted=()=>module.exports.isSharedPowerLifecycleAdmitted(f.state());
   try{
    assert(admitted());
    const partial={...ready,hardwareWritesAllowed:false};delete partial.suspendSerial;
    f.emit('power.lifecycleChanged',partial);
    assert.equal(admitted(),false);
    f.emit('power.lifecycleChanged',ready);
    assert.equal(admitted(),false,'the old Ready stamp must stay fenced');
    await flush();await f.reply(ready);
    assert(admitted());
   }finally{f.stop();}
  });
  await notificationCase('notification scope: identical Native Ready cannot revive a retired renderer operation',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const {sharedPowerOperationKey:key,sharedPowerWriteScope:wireScope}=module.exports;
   const f=await boot(ready),oldKey=key(f.state()),oldScope=wireScope(f.state());
   assert(oldKey);assert(oldScope);
   f.stop();assert.equal(key(f.state()),undefined);
   const off=f.source.onSharedPowerLifecycle(()=>{});
   try{
    await flush();await f.reply(ready);
    const newKey=key(f.state());
    assert(newKey);assert.deepEqual(wireScope(f.state()),oldScope,'Native write scope must not change');
    assert.notEqual(newKey,oldKey,'only the current renderer lifetime can retain operation admission');
    f.emit('power.lifecycleChanged',{...ready,publicationRevision:11});
    assert.equal(key(f.state()),newKey,'metadata must not retire a healthy operation');
    assert.equal(f.calls,2,'one read per lifetime');
   }finally{off();}
  });
  await notificationCase('notification scope: last unsubscribe cannot tear down a subscription started by abort',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),seen=[],confirmed=[];
   const listenerCount=()=>[...f.handlers.values()].reduce((count,set)=>count+set.size,0);
   const expectedListeners=listenerCount();assert(expectedListeners>0);
   f.source.requestSharedPowerLifecycleReconcile('before-last-unsubscribe');await flush();
   const old=f.pending.shift();assert(old);
   let off=()=>{},cancel=()=>{};
   old.signal.addEventListener('abort',()=>{
    off=f.source.onSharedPowerLifecycle(value=>seen.push([value.generation,value.phase]));
    cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
   },{once:true});
   try{
    f.off();
    const replayed=seen.slice();
    f.emit('power.lifecycleChanged',fact(2,'suspended',1,{observedNotificationSequence:1,suspendSerial:1}));
    await flush();
    assert(old.signal.aborted,'the last unsubscribe still releases the old transport');
    assert.deepEqual({replayed,seen,listeners:listenerCount(),pending:f.pending.length},
     {replayed:[],seen:[[2,'suspended']],listeners:expectedListeners,pending:1},
     'the new lifetime must start clean, retain its IPC listeners and initiate its own read');
    old.resolve({...ready,publicationRevision:99});await flush();
    assert.equal(f.state().generation,2,'a late old Ready cannot replace the new lifetime');
    assert.equal(f.state().hardwareWritesAllowed,false);
    assert.deepEqual(confirmed,[]);
    await f.reply(fact(2,'ready',2,{observedNotificationSequence:2,suspendSerial:1}));
    assert.deepEqual(seen,[[2,'suspended'],[2,'ready']]);
    assert.deepEqual(confirmed,[2],'only the new lifetime can confirm Ready');
    assert.equal(f.calls,3,'only one read is needed in the replacement lifetime');
   }finally{cancel();off();f.stop();}
  });
  await notificationCase('notification scope: opt-in observes current sequence without replaying ordinary business',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21})),seen=[],options={observeNotificationSequence:true};const ordinary=f.seen.length;
   const off=f.source.onSharedPowerLifecycle(value=>seen.push(value),options);options.observeNotificationSequence=false;seen.length=0;
   try{
    f.emit('power.lifecycleChanged',fact(8,'ready',11,{observedNotificationSequence:21}));assert.equal(seen.length,0);
    f.emit('power.lifecycleChanged',fact(8,'ready',12,{observedNotificationSequence:22}));assert.equal(seen.length,1,'optional public notification scope was not delivered');assert.equal(seen[0].observedNotificationSequence,22);assert.equal(f.seen.length,ordinary);
    for(let n=0;n<100;n++)f.emit('power.lifecycleChanged',fact(8,'ready',13,{observedNotificationSequence:22}));assert.equal(seen.length,1);assert.equal(f.seen.length,ordinary);
    f.emit('power.lifecycleChanged',fact(8,'ready',999,{observedNotificationSequence:21}));assert.equal(seen.length,1);assert.equal(f.state().publicationRevision,13);assert.equal(f.calls,1);assert.equal(f.timers.size,0);
    off();f.emit('power.lifecycleChanged',fact(8,'ready',14,{observedNotificationSequence:23}));assert.equal(seen.length,1);assert.equal(f.seen.length,ordinary);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: reentrant observation leaves every remaining consumer on the current scope',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21})),seen=[],later=[],suspendOnly=[];let armed=false;
   const first=f.source.onSharedPowerLifecycle(value=>{if(armed&&value.observedNotificationSequence===22){armed=false;f.emit('power.lifecycleChanged',fact(9,'ready',12,{observedNotificationSequence:23}));}},{observeNotificationSequence:true});
   const second=f.source.onSharedPowerLifecycle(value=>seen.push(value),{observeNotificationSequence:true});
   const offLater=f.source.onSharedPowerLifecycle(value=>later.push([value.generation,value.observedNotificationSequence,value.publicationRevision]));
   const offSuspend=f.source.onSharedPowerLifecycle(value=>suspendOnly.push([value.generation,value.observedNotificationSequence]),{observeSuspendSerial:true});
   const ordinary=f.seen.length;
   try{
    seen.length=later.length=suspendOnly.length=0;armed=true;f.emit('power.lifecycleChanged',fact(9,'ready',11,{observedNotificationSequence:22}));
    assert(seen.length>0);assert(seen.every(value=>value.observedNotificationSequence===23),'retired notification scope was delivered after reentrant advancement');
    assert.deepEqual(seen.map(value=>value.observedNotificationSequence),[23],'same replacement Ready started the remaining opted consumer twice');
    assert.deepEqual(later,[[9,23,12]],'an ordinary subscriber receives the wake once with the current scope');
    assert.deepEqual(suspendOnly,[[9,23]],'an observer excluded from the nested dispatch still receives the current wake');
    assert.equal(f.seen.length,ordinary+1,'ordinary consumers still get the business wake once');
    assert.equal(f.state().observedNotificationSequence,23);assert.equal(f.timers.size,0);
   }
   finally{first();second();offLater();offSuspend();f.stop();}
  });
  await notificationCase('notification scope: same-round Fan publication preserves remaining Ready confirmations',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),confirmed=[];
   const offFirst=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>{
    confirmed.push(['first',value.publicationRevision]);
    f.emit('power.lifecycleChanged',{...ready,publicationRevision:11,fanWakeGeneration:9});
   });
   const offSecond=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(['second',value.publicationRevision]));
   try{
    await flush();await f.reply(ready);
    assert.equal(f.state().fanWakeGeneration,9,'the nested Fan-only change must reach the public cache');
    assert.deepEqual(confirmed,[['first',10],['second',11]],'a Fan field update does not retire the same Ready confirmation');
    assert.equal(f.calls,2);assert.equal(f.timers.size,0);
    assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,0);
   }finally{offFirst();offSecond();f.stop();}
  });
  await notificationCase('notification scope: reentrant confirmation needs a new read and stops with its owner',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const end of ['reply','unsubscribe']){
    const f=await boot(ready),confirmed=[];
    let cancelNew=()=>{},cancelRemaining=()=>{};
    const cancelFirst=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>{
     confirmed.push(['first',value.observedNotificationSequence]);
     cancelRemaining();
     cancelNew=f.source.requestSharedPowerLifecycleReadyConfirmation(next=>confirmed.push(['new',next.observedNotificationSequence]));
    });
    cancelRemaining=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>confirmed.push(['cancelled']));
    try{
     await flush();await f.reply(ready);
     assert.deepEqual(confirmed,[['first',21]],'cancelled and newly registered waiters cannot inherit the completed reply');
     assert.equal(f.calls,3);assert.equal(f.timers.size,0);
     assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,1);
     if(end==='reply'){
      await f.reply(ready);
      assert.deepEqual(confirmed,[['first',21],['new',21]]);
     }else{
      const held=f.pending.shift();
      f.stop();assert.equal(held.signal.aborted,true);
      held.resolve(ready);await flush();
      assert.deepEqual(confirmed,[['first',21]]);
     }
     const read=f.source.getSharedPowerLifecycleDiagnostics().read;
     assert.equal(read.inFlight,false);assert.equal(read.demand,false);
     assert.equal(read.pendingReadyConfirmations,0);assert.equal(f.timers.size,0);assert.equal(f.calls,3);
    }finally{cancelFirst();cancelRemaining();cancelNew();f.stop();}
   }
  });
  await notificationCase('notification scope: a newer Ready notification cannot inherit the previous read confirmation',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21})),confirmed=[];
   const offFirst=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>{
    confirmed.push(['first',value.observedNotificationSequence]);
    f.emit('power.lifecycleChanged',fact(8,'ready',11,{observedNotificationSequence:22}));
   });
   const offSecond=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(['second',value.observedNotificationSequence]));
   try{
    await flush();assert.equal(f.calls,2);
    await f.reply(fact(8,'ready',10,{observedNotificationSequence:21}));
    assert.deepEqual(confirmed,[['first',21]],'a newer notification requires a fresh read before confirming remaining consumers');
    assert.equal(f.state().observedNotificationSequence,22);assert.equal(f.calls,3);
    await f.reply(fact(8,'ready',11,{observedNotificationSequence:22}));
    assert.deepEqual(confirmed,[['first',21],['second',22]]);
    assert.equal(f.timers.size,0);
    assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,0);
   }finally{offFirst();offSecond();f.stop();}
  });
  await notificationCase('notification scope: reentrant suspend preserves unconfirmed consumers until the new Ready read',async()=>{
   const prior=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const suspended=fact(9,'suspended',11,{observedNotificationSequence:22,suspendSerial:4});
   const resumed=fact(9,'ready',12,{observedNotificationSequence:23,suspendSerial:4});
   const f=await boot(prior),confirmed=[];
   const receipt=value=>[value.generation,value.suspendSerial,value.observedNotificationSequence];
   const first=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>{
    confirmed.push(['first',...receipt(value)]);
    f.emit('power.lifecycleChanged',suspended);
   });
   const second=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(['second',...receipt(value)]));
   try{
    await flush();await f.reply(prior);
    assert.deepEqual(confirmed,[['first',8,3,21]],'the remaining consumer must not inherit the interrupted Ready');
    assert.equal(f.state().hardwareWritesAllowed,false);
    assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,1);
    const retired=f.pending.shift();
    assert(retired&&!retired.signal.aborted,'the new suspend must retain an active read');
    f.emit('power.lifecycleChanged',resumed);
    assert.equal(retired.signal.aborted,true,'the new Ready retires the suspended read');
    retired.resolve(prior);await flush();
    assert.deepEqual(confirmed,[['first',8,3,21]],'neither the event nor the abandoned IPC reply can confirm Ready');
    await f.reply(resumed);
    assert.deepEqual(confirmed,[['first',8,3,21],['second',9,4,23]]);
    assert.equal(f.calls,4);assert.equal(f.timers.size,0);
    assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,0);
   }finally{first();second();f.stop();}
  });
  await notificationCase('notification scope: a same-scope admission withdrawal retires a settled confirmation fanout',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const withdrawn={...ready,publicationRevision:11,hardwareWritesAllowed:false};
   const renewed={...ready,publicationRevision:12};
   const f=await boot(ready),confirmed=[];
   let writesAfterWithdrawal;
   const first=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>{
    confirmed.push(['first',value.publicationRevision]);
    f.emit('power.lifecycleChanged',withdrawn);
    writesAfterWithdrawal=f.state().hardwareWritesAllowed;
    f.emit('power.lifecycleChanged',renewed);
   });
   const second=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(['second',value.publicationRevision]));
   try{
    await flush();await f.reply(ready);
    assert.equal(writesAfterWithdrawal,false);
    assert.equal(f.state().hardwareWritesAllowed,true);
    assert.deepEqual(confirmed,[['first',10]],'a new grant in the same scope cannot reuse the pre-withdrawal confirmation');
    assert.equal(f.pending.length,1);
    await f.reply(renewed);
    assert.deepEqual(confirmed,[['first',10],['second',12]]);
    assert.equal(f.calls,3);assert.equal(f.timers.size,0);
   }finally{first();second();f.stop();}
  });
  await notificationCase('notification scope: reentrant Fan metadata does not retire ordinary Ready confirmations',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:9});
   const fanUpdate={...ready,publicationRevision:11,fanWakeGeneration:10};
   const f=await boot(ready),confirmed=[];
   const first=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>{
    confirmed.push(['first',value.publicationRevision,value.fanWakeGeneration]);
    f.emit('power.lifecycleChanged',fanUpdate);
   });
   const second=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(['second',value.publicationRevision,value.fanWakeGeneration]));
   try{
    await flush();await f.reply(ready);
    assert.deepEqual(confirmed,[['first',10,9],['second',11,10]]);
    assert.equal(f.calls,2);assert.equal(f.timers.size,0);
   }finally{first();second();f.stop();}
  });
  await notificationCase('notification scope: authoritative Ready releases a held obsolete read',async()=>{
   for(const route of ['merged-event','admission-event','sequence-event','direct-readback','initial-event']){
    const before=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
    const prior=route==='admission-event'?{...before,phase:'resuming',inputReady:false,hardwareWritesAllowed:false}:before;
    const ready={...before,publicationRevision:11,
     suspendSerial:route==='merged-event'||route==='direct-readback'?4:3,
     observedNotificationSequence:route==='admission-event'?21:22};
    const f=route==='initial-event'?fixture():await boot(prior),confirmed=[];
    let cancelNested=()=>{};
    const off=f.source.onSharedPowerLifecycle(value=>{
     if(value.publicationRevision!==11)return;
     cancelNested=f.source.requestSharedPowerLifecycleReadyConfirmation(state=>confirmed.push(['nested',state.suspendSerial,state.observedNotificationSequence]));
    },{observeNotificationSequence:true,observeSuspendSerial:true});
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(state=>confirmed.push(['waiting',state.suspendSerial,state.observedNotificationSequence]));
    try{
     if(route==='admission-event')assert.equal(await f.fire(),1000);
     await flush();
     const old=f.pending.shift(),count=f.calls;
     assert(old,'previous scope read must still be in flight');
     if(route==='direct-readback')f.source.beginSharedPowerLifecycleReadback()(ready);
     else f.emit('power.lifecycleChanged',ready);
     await flush();
     assert.equal(f.calls,count+1,'Ready must start a current confirmation read before old IPC returns: '+route);
     assert.equal(old.signal.aborted,true,route);
     assert.deepEqual(confirmed,[],'publication or direct IPC does not itself confirm');
     for(let i=0;i<20;i++)f.emit('power.lifecycleChanged',{...ready,publicationRevision:12});
     await flush();
     assert.equal(f.calls,count+1,'duplicate and revision-only Ready cannot restart the new read');
     if(route==='direct-readback')old.reject(Error('obsolete read failed'));
     else old.resolve({...prior,publicationRevision:99});
     await flush();
     assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.inFlight,true);
     assert.deepEqual(confirmed,[],'obsolete completion cannot confirm either waiter');
     await f.reply({...ready,publicationRevision:12});
     assert.deepEqual(confirmed,[['waiting',ready.suspendSerial,ready.observedNotificationSequence],['nested',ready.suspendSerial,ready.observedNotificationSequence]]);
     assert.equal(f.calls,count+1);assert.equal(f.timers.size,0);
    }finally{cancelNested();cancel();off();f.stop();}
   }
   const before=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(before);
   let cancelledCalls=0;
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{++cancelledCalls;});
   try{
    await flush();
    const old=f.pending.shift();
    f.emit('power.lifecycleChanged',{...before,publicationRevision:11});await flush();
    assert.equal(old.signal.aborted,false,'same-scope metadata cannot invalidate a read with live demand');
    cancel();
    assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.demand,false);
    assert.equal(old.signal.aborted,true,'the final confirmation releases its read without waiting for a boundary');
    f.emit('power.lifecycleChanged',{...before,suspendSerial:4,observedNotificationSequence:22,publicationRevision:12});await flush();
    assert.equal(old.signal.aborted,true);
    assert.equal(f.calls,2,'Ready without remaining demand creates no replacement IPC');
    old.resolve(before);await flush();assert.equal(f.timers.size,0);assert.equal(cancelledCalls,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: two superseded reads cannot consume the current retry',async()=>{
   const start=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const middle={...start,publicationRevision:11,observedNotificationSequence:22,suspendSerial:4};
   const latest={...middle,publicationRevision:12,observedNotificationSequence:24,suspendSerial:5};
   const f=await boot(start),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.suspendSerial));
   try{
    await flush();const first=f.pending.shift();assert(first);
    f.emit('power.lifecycleChanged',middle);await flush();const second=f.pending.shift();assert(second);
    f.emit('power.lifecycleChanged',latest);await flush();
    assert(first.signal.aborted&&second.signal.aborted);
    assert.equal(f.calls,4);assert.equal(f.pending.length,1);
    await f.fail();
    const [retry]=f.timers.values();assert.equal(retry?.ms,1000);
    second.resolve({...middle,publicationRevision:100});
    first.reject(Error('retired read failed after the current failure'));
    await flush();
    assert.equal(f.calls,4);assert.equal([...f.timers.values()][0],retry);
    assert.deepEqual(wireState(f.state()),latest);assert.deepEqual(confirmed,[]);
    assert.equal(await f.fire(),1000);await f.reply(latest);
    assert.deepEqual(confirmed,[5]);assert.equal(f.calls,5);assert.equal(f.timers.size,0);
    const read=f.source.getSharedPowerLifecycleDiagnostics().read;
    assert.equal(read.inFlight,false);assert.equal(read.demand,false);assert.equal(read.pendingReadyConfirmations,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: newer pending ingress releases a read without a new suspend serial',async()=>{
   const before=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const held=fact(8,'ready',11,{observedNotificationSequence:22,suspendSerial:3,notificationPending:true,hardwareWritesAllowed:false});
   const ready=fact(8,'ready',12,{observedNotificationSequence:22,suspendSerial:3});
   const f=await boot(before),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
   try{
    await flush();const old=f.pending.shift();assert(old);
    f.emit('power.lifecycleChanged',held);await flush();
    assert.equal(f.state().hardwareWritesAllowed,false);
    assert.equal(old.signal.aborted,true,'a newer pending receipt must release the pre-ingress read');
    assert.equal(f.calls,3,'the current read starts without the old IPC reply');
    const next=f.pending[0];assert(next);
    for(let i=0;i<20;i++)f.emit('power.lifecycleChanged',{...held,publicationRevision:12});
    await flush();assert.equal(f.calls,3);assert.equal(next.signal.aborted,false);
    old.resolve({...before,publicationRevision:99});await flush();
    assert.deepEqual(confirmed,[]);assert.equal(f.state().hardwareWritesAllowed,false);
    await f.reply(ready);
    assert.deepEqual(confirmed,[22]);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: new pending ingress retires the preceding ingress backoff',async()=>{
   const before=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const held=fact(8,'ready',11,{observedNotificationSequence:22,suspendSerial:3,notificationPending:true,hardwareWritesAllowed:false});
   const ready=fact(8,'ready',13,{observedNotificationSequence:22,suspendSerial:3});
   const f=await boot(before),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
   try{
    await flush();
    for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
    await f.fail();
    const retired=[...f.timers.values()][0],calls=f.calls;
    assert.equal(retired.ms,30000);
    f.emit('power.lifecycleChanged',held);await flush();
    assert.equal(f.state().hardwareWritesAllowed,false);
    assert.equal(f.calls,calls+1,'new pending ingress must not wait for the preceding ingress backoff');
    assert.deepEqual(confirmed,[]);
    retired.fn();await flush();assert.equal(f.calls,calls+1);
    await f.fail();
    const retry=[...f.timers.values()][0];
    f.emit('power.lifecycleChanged',{...held,publicationRevision:12});await flush();
    assert.equal(f.calls,calls+1);assert.equal([...f.timers.values()][0],retry);
    assert.equal(await f.fire(),1000);
    await f.reply(ready);
    assert.deepEqual(confirmed,[22]);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: a fresh confirmation can leave the preceding sequence backoff',async()=>{
   const before=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const ready={...before,publicationRevision:12,observedNotificationSequence:22};
   const f=await boot(before),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
   let cancelSame=()=>{},cancelNext=()=>{};
   try{
    await flush();
    for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
    await flush();await f.fail();
    const retired=[...f.timers.values()][0],calls=f.calls;
    assert.equal(retired.ms,30000);
    f.emit('power.lifecycleChanged',{...before,publicationRevision:11});await flush();
    assert.equal(f.calls,calls);assert.equal([...f.timers.values()][0],retired);
    cancelSame=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>assert.fail('canceled confirmation ran'));
    await flush();assert.equal(f.calls,calls,'same-sequence confirmation must retain the backoff');
    assert.equal([...f.timers.values()][0],retired);cancelSame();
    f.emit('power.lifecycleChanged',ready);await flush();
    assert.equal(f.calls,calls,'an event alone preserves the current suspend backoff');
    cancelNext=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
    await flush();
    assert.equal(f.calls,calls+1,'a new confirmation must not inherit an earlier Ready sequence backoff');
    assert.deepEqual(confirmed,[],'new Ready event cannot itself confirm the request');
    retired.fn();await flush();assert.equal(f.calls,calls+1);
    await f.reply(ready);
    assert.deepEqual(confirmed,[22,22]);assert.equal(f.timers.size,0);
   }finally{cancelNext();cancelSame();cancel();f.stop();}
  });
  await notificationCase('notification scope: a directly observed pending ingress retires the old wait',async()=>{
   const before=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const pending={...before,publicationRevision:11,observedNotificationSequence:22,notificationPending:true,hardwareWritesAllowed:false};
   const ready={...before,publicationRevision:12,observedNotificationSequence:22};
   for(const mode of ['held','backoff']){
    const f=await boot(before),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
    const readback=(value)=>f.source.beginSharedPowerLifecycleReadback({confirmReady:true})(value);
    try{
     await flush();
     let old,retiredTimer;
     if(mode==='held')old=f.pending.shift();
     else{
      for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
      await f.fail();retiredTimer=[...f.timers.values()][0];assert.equal(retiredTimer.ms,30000);
     }
     const calls=f.calls;
     readback(pending);await flush();
     assert.equal(f.state().hardwareWritesAllowed,false,'the direct pending fact closes the old write gate');
     assert.equal(f.calls,calls+1,mode+': accepted ingress must start a current shared confirmation');
     if(old){assert.equal(old.signal.aborted,true);old.resolve({...before,publicationRevision:99});}
     retiredTimer?.fn();
     readback(pending);await flush();
     assert.equal(f.calls,calls+1,'obsolete completion, timer, and duplicate direct read cannot start another request');
     assert.equal(f.pending[0].signal.aborted,false);
     assert.deepEqual(confirmed,[],'neither the pending receipt nor the retired wait confirms Ready');
     await f.reply(ready);
     assert.deepEqual(confirmed,[22]);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: WebView recovery replaces the prior read without waiting for its reply',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),confirmed=[];
   f.source.requestSharedPowerLifecycleReconcile('before-renderer-recovery');await flush();
   const old=f.pending.shift();assert(old);let cancel=()=>{};
   try{
    f.emit('window.focus');await flush();
    assert.equal(f.calls,2,'ordinary visibility hints keep the existing read');
    assert.equal(old.signal.aborted,false);
    f.emit('webview.recovering',{generation:14});
    cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
    await flush();
    assert.equal(f.calls,3,'the recovered renderer must start one shared confirmation read before the old IPC settles');
    assert.equal(old.signal.aborted,true);
    const current=f.pending[0];assert(current);
    f.emit('webview.recovering',{generation:14});
    f.emit('webview.recovering',{generation:13});
    f.emit('webview.recovering',{reason:'legacy recovery'});
    f.emit('webview.recovering',{generation:0});
    old.resolve({...ready,publicationRevision:99});await flush();
    assert.equal(f.calls,3,'a duplicate, older or untagged renderer recovery cannot retire current work');
    assert.equal(current.signal.aborted,false);
    assert.equal(f.state().publicationRevision,10,'a retired reply cannot update the shared fact');
    assert.deepEqual(confirmed,[]);
    const held=fact(9,'suspended',11,{observedNotificationSequence:22,suspendSerial:4});
    await f.reply(held);
    assert.deepEqual(confirmed,[],'a new renderer does not authorize resume');
    assert.equal(f.timers.size,1,'a real non-Ready receipt uses the original retry');
    assert.equal(await f.fire(),1000);
    await f.reply(fact(9,'ready',12,{observedNotificationSequence:23,suspendSerial:4}));
    assert.deepEqual(confirmed,[23]);
    assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: a new WebView recovery retires the old renderer retry delay',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready);
   try{
    const scope={generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}};
    f.emit('power.resumed',scope);await flush();
    await f.fail();
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
    assert.equal([...f.timers.values()][0]?.ms,30000);
    assert.equal(f.state().scopeReadbackPending,true);
    const calls=f.calls;
    f.emit('window.focus');await flush();assert.equal(f.calls,calls);
    f.emit('webview.recovering',{generation:14});await flush();
    assert.equal(f.calls,calls+1,'a new renderer must not inherit the old 30 second backoff');
    assert.equal(f.timers.size,0);
    assert.equal(f.state().scopeReadbackPending,true,'the recovery notice alone cannot open the gate');
    await f.fail();
    f.emit('webview.recovering',{generation:14});f.emit('webview.recovering',{generation:13});await flush();
    assert.equal(f.calls,calls+1,'duplicate or older recoveries must not expedite the new retry');
    assert.equal(await f.fire(),1000,'the new renderer retries with the original first delay');
    await f.reply(fact(8,'ready',11,{observedNotificationSequence:22,suspendSerial:4}));
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true);
    assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: old media resume hint cannot retire a newer Ready read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const newer=fact(9,'ready',11,{observedNotificationSequence:22,suspendSerial:4});
   const sameGeneration={...newer,generation:8};
   for(const mode of ['committed','readback-floor','old-suspend','old-sequence','legacy','current','new-scope']){
    const advanced=['old-suspend','old-sequence','legacy'].includes(mode);
    const f=await boot(advanced?sameGeneration:ready),confirmed=[];
    if(mode==='readback-floor')f.emit('power.resumed',{generation:9,readbackScope:{suspendSerial:4,notificationSequence:22}});
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
    try{
     await flush();assert.equal(f.calls,2);
     const generation=mode==='committed'?7:8,answer=mode==='readback-floor'?newer:advanced||mode==='new-scope'?sameGeneration:ready;
     const hint={generation,source:'sleep-intent-canceled',...(mode==='legacy'?{}:{readbackScope:{
      suspendSerial:mode==='old-sequence'||mode==='new-scope'?4:3,notificationSequence:mode==='new-scope'?22:21,
     }})};
     f.emit('gameMedia.resume-ready',hint);
     assert.equal(f.state().generation,8,'a media hint cannot publish Ready');
     const replaces=mode==='current'||mode==='new-scope';
     if(mode==='new-scope')assert.equal(f.state().scopeReadbackPending,true,'a new media scope must fence the old Ready');
     if(replaces){
      const retired=f.pending.shift();
      assert(retired?.signal.aborted,'the current hint must release the read it invalidated');
      await flush();assert.equal(f.calls,3,'the new read must start before the old reply');
      retired.resolve(ready);await flush();
      assert.deepEqual(confirmed,[],'the old reply cannot confirm this cancellation');
      f.emit('gameMedia.resume-ready',hint);
      assert(!f.pending[0]?.signal.aborted,'duplicate hint must leave the replacement intact');
     }else{
      assert(!f.pending[0]?.signal.aborted,mode+': a hint without current scope must leave the current read intact');
     }
     await f.reply(answer);
     assert.deepEqual(confirmed,[answer.generation],mode+': a valid current response must confirm once');
     assert.equal(f.calls,replaces?3:2);
     assert.equal(f.timers.size,0,'obsolete hints do not arm another read');
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: current media cancellation leaves saturated backoff once',async()=>{
   const waiting=fact(8,'resuming',10,{observedNotificationSequence:21,suspendSerial:3});
   const ready=fact(8,'ready',11,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(waiting),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
   const hint={generation:8,source:'sleep-intent-canceled',readbackScope:{suspendSerial:3,notificationSequence:21}};
   try{
    for(const delay of [1000,2000,5000,15000]){assert.equal(await f.fire(),delay);await f.fail();}
    const before=f.calls;
    const oldTimer=[...f.timers.values()][0];
    assert.equal(oldTimer?.ms,30000);
    for(const old of [{...hint,generation:7},{...hint,readbackScope:{suspendSerial:2,notificationSequence:21}},
     {...hint,readbackScope:{suspendSerial:3,notificationSequence:20}}])f.emit('gameMedia.resume-ready',old);
    await flush();assert.equal(f.calls,before);assert.equal(f.timers.size,1);
    f.emit('gameMedia.resume-ready',hint);await flush();
    assert.equal(f.calls,before+1,'the cancellation receipt must not wait for the saturated pre-cancellation retry');
    assert.equal(f.state().hardwareWritesAllowed,false);assert.deepEqual(confirmed,[]);
    oldTimer.fn();f.emit('gameMedia.resume-ready',hint);await flush();
    assert.equal(f.calls,before+1);assert.equal(f.pending[0]?.signal.aborted,false);
    await f.reply(ready);
    assert.deepEqual(confirmed,[8]);assert.equal(f.calls,before+1);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: obsolete compatibility hints cannot retire a current Ready read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const newer=fact(9,'ready',11,{observedNotificationSequence:22,suspendSerial:4});
   for(const [name, hint, advance] of [
    ['power.resumed',{generation:7},false],
    ['power.suspending',{generation:7},false],
    ['power.resuming',{generation:8,publicationRevision:9},false],
    ['power.resumed',{generation:8},true],
   ]){
    const f=await boot(ready),confirmed=[];
    if(advance)f.emit('power.resumed',{generation:9,readbackScope:{suspendSerial:4,notificationSequence:22}});
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
    try{
     await flush();assert.equal(f.calls,2);
     const before=wireState(f.state());
     f.emit(name,hint);
     assert.deepEqual(wireState(f.state()),before,'obsolete hint cannot change admission');
     const answer=advance?newer:ready;
     await f.reply(answer);
     assert.deepEqual(confirmed,[answer.generation],name+': obsolete hint must leave the current reply usable');
     assert.deepEqual(wireState(f.state()),answer);
     assert.equal(f.calls,2);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: a delayed stamped Ready alias preserves the covering confirmation read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),confirmed=[];
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
   try{
    await flush();assert.equal(f.calls,2);
    const hint={generation:8,readbackScope:{suspendSerial:3,notificationSequence:21}};
    f.emit('power.resumed',hint);f.emit('power.ready',hint);
    await f.reply(ready);
    assert.deepEqual(confirmed,[21],'same-scope Ready alias must not obsolete the covering read');
    assert.equal(f.calls,2);assert.equal(f.timers.size,0);
   }finally{cancel();f.stop();}
  });
  await notificationCase('notification scope: delayed unstamped Ready preserves confirmation and coalesces one follow-up',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const hint of [{generation:8},{}]){
    const f=await boot(ready),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    try{
     await flush();assert.equal(f.calls,2);
     for(let i=0;i<20;i++)f.emit('power.resumed',hint);
     assert.equal(f.pending[0].signal.aborted,false);
     await f.reply(ready);
     assert.deepEqual(confirmed,[10],'an unstamped Ready must not invalidate the covering reply');
     assert.equal(f.calls,3,'retain one read after the compatibility hint');
     await f.reply(ready);
     assert.equal(f.calls,3);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: unstamped resume does not delay the first confirmed Ready',async()=>{
   const stamp={observedNotificationSequence:21,suspendSerial:3};
   const ready=fact(8,'ready',11,stamp);
   for(const hint of [{generation:8},{}]){
    const f=await boot(fact(8,'resuming',10,stamp)),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    try{
     assert.equal(await f.fire(),1000);assert.equal(f.calls,2);
     for(let i=0;i<20;i++)f.emit('power.resumed',hint);
     assert.equal(f.state().hardwareWritesAllowed,false,'the hint cannot open the gate');
     await f.reply(ready);
     assert.deepEqual(confirmed,[11],'the first scoped Ready must reach waiting consumers');
     assert.equal(f.state().hardwareWritesAllowed,true);
     assert.equal(f.calls,3,'duplicate hints coalesce into one follow-up');
     await f.reply(ready);
     assert.equal(f.calls,3);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: a newer generation hint releases a held older read',async()=>{
   const blocked=fact(8,'resuming',10,{observedNotificationSequence:21,suspendSerial:3,resumeReady:false});
   const ready=fact(9,'ready',11,{observedNotificationSequence:23,suspendSerial:4,resumeReady:true});
   for(const name of ['power.resumed','power.resume-ready']){
    const f=await boot(blocked),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
    try{
     assert.equal(await f.fire(),1000);
     assert.equal(f.calls,2);
     const old=f.pending.shift();
     const hint=generation=>name==='power.resume-ready'?{generation,readbackScope:generation===7?
       {suspendSerial:3,notificationSequence:21}:{suspendSerial:4,notificationSequence:23}}:{generation};
     f.emit(name,hint(7));await flush();
     assert(!old.signal.aborted,'an older hint must leave the read intact');
     f.emit(name,hint(9));await flush();
     assert.equal(f.state().hardwareWritesAllowed,false,'a generation hint cannot grant writes');
     assert(old.signal.aborted,`${name}: the newer hint must release the old transport`);
     assert.equal(f.calls,3,'the replacement read must start before the old reply');
     for(const duplicate of ['power.resumed','power.ready','power.resume-ready'])f.emit(duplicate,hint(9));
     await flush();
     assert(!f.pending[0].signal.aborted,'a duplicate must preserve the replacement');
     old.resolve(blocked);await flush();
     f.emit('power.lifecycleChanged',{...blocked,phase:'ready',hardwareWritesAllowed:true,publicationRevision:11});
     assert.equal(f.state().hardwareWritesAllowed,false,'an authoritative Ready below the new generation is still too old');
     assert.deepEqual(confirmed,[]);
     await f.reply(ready);
     assert.deepEqual(confirmed,[9]);
     assert.equal(f.calls,3);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: unstamped pending replaces a generation-only Ready read once',async()=>{
   const blocked=fact(8,'resuming',10,{observedNotificationSequence:21,suspendSerial:3});
   const ready=fact(9,'ready',11,{observedNotificationSequence:23,suspendSerial:4});
   const aliases=['power.suspending','power.resuming','power.pending'];
   for(const first of aliases){
    const f=await boot(blocked),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.generation));
    try{
     f.emit('power.resumed',{generation:9});await flush();
     assert.equal(f.calls,2);
     const held=f.pending.shift();
     f.emit(first,{generation:9,publicationRevision:9});await flush();
     assert.equal(held.signal.aborted,false,'a known older revision must not consume the replacement');
     f.emit(first,{generation:9});await flush();
     assert(held.signal.aborted,`${first}: pending must release a read started before the denial hint`);
     assert.equal(f.calls,3,'the replacement must not wait for the old transport');
     for(const alias of aliases)f.emit(alias,{generation:9});
     held.resolve(ready);await flush();
     assert.deepEqual(confirmed,[]);
     assert.equal(f.state().hardwareWritesAllowed,false);
     assert.equal(f.pending[0].signal.aborted,false,'duplicate pending cannot retire the replacement');
     await f.reply(ready);
     assert.deepEqual(confirmed,[9]);assert.equal(f.calls,3);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: unstamped F5 cannot invalidate current Ready confirmation',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3,resumeReady:false});
   for(const hint of [{generation:8},{generation:200},{}]){
    const f=await boot(ready),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    try{
     await flush();assert.equal(f.calls,2);
     f.emit('power.resume-ready',{generation:7});
     for(let i=0;i<20;i++)f.emit('power.resume-ready',hint);
     assert.notEqual(f.state().resumeReady,true);
     await f.reply(ready);
     assert.deepEqual(confirmed,[10],'an unstamped F5 hint must preserve the covering Ready read');
     assert.equal(f.calls,3,'retain one follow-up for F5');
     await f.reply({...ready,resumeReady:true,publicationRevision:11});
     assert.equal(f.state().resumeReady,true);
     assert.equal(f.calls,3);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: delayed stamped pending aliases preserve a covering Ready read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const name of ['power.suspending','power.resuming']){
    const f=await boot(ready),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
    try{
     await flush();assert.equal(f.calls,2);
     const hint={generation:8,readbackScope:{suspendSerial:3,notificationSequence:21}};
     f.emit(name,hint);f.emit('power.pending',hint);
     await f.reply(ready);
     assert.deepEqual(confirmed,[21],name+' must not obsolete a covering admitted read');
     assert.equal(f.calls,2);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: metadata-only direct Ready preserves current confirmation and backoff',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const newer={...ready,publicationRevision:11};
   for(const mode of ['held','backoff']){
    const f=await boot(ready),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.publicationRevision));
    try{
     await flush();
     let timer;
     if(mode==='backoff'){
      for(const delay of [1000,2000,5000,15000]){await f.fail();assert.equal(await f.fire(),delay);}
      await f.fail();timer=[...f.timers.values()][0];assert.equal(timer.ms,30000);
     }
     const calls=f.calls;
     f.source.beginSharedPowerLifecycleReadback()(newer);await flush();
     assert.deepEqual(wireState(f.state()),newer,'the current ordered metadata is retained');
     assert.deepEqual(confirmed,[],'a direct read cannot confirm a waiter');
     assert.equal(f.calls,calls,'metadata cannot reset the current attempt or retry');
     if(timer){assert.equal([...f.timers.values()][0],timer);assert.equal(await f.fire(),30000);}
     await f.reply(newer);
     assert.deepEqual(confirmed,[11],mode+': the actual shared read must confirm exactly once');
     assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: newer direct confirmation requests one shared revision read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const newer={...ready,publicationRevision:11};
   for(const held of [false,true]){
    const f=await boot(ready),rechecks=[];
    const off=f.source.onSharedPowerLifecycle(()=>{}, {onReadyRecheck:value=>rechecks.push(value.publicationRevision)});
    try{
     if(held)f.source.requestSharedPowerLifecycleReconcile('before-direct-confirmation');
     await flush();
     const pending=f.pending[0];
     for(let i=0;i<10;i++)f.source.beginSharedPowerLifecycleReadback({confirmReady:true})(newer);
     await flush();
     assert.equal(f.state().publicationRevision,10,'direct confirmation does not publish the new revision');
     assert.equal(f.calls,2,'new direct revision needs one shared read');
     if(held){
      assert.equal(pending.signal.aborted,false,'metadata-only demand cannot cancel an existing read');
      await f.reply(ready);
      assert.equal(f.calls,3,'an older in-flight reply does not consume the newer demand');
     }
     await f.reply(newer);
     assert.equal(f.state().publicationRevision,11);
     assert.equal(rechecks.filter(revision=>revision===11).length,1);
     assert.equal(f.calls,held?3:2);
     assert.equal(f.timers.size,0);
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: an older shared reply retains one bounded revision retry',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const newer={...ready,publicationRevision:11};
   const f=await boot(ready);
   const hint=()=>f.source.beginSharedPowerLifecycleReadback({confirmReady:true})(newer);
   try{
    hint();await flush();await f.reply(ready);
    assert.equal(f.state().publicationRevision,10);
    assert.equal(f.calls,2);
    for(let i=0;i<10;i++)hint();
    await flush();
    assert.equal(f.calls,2,'duplicate hints cannot bypass the shared revision retry');
    assert.equal(await f.fire(),1000,'the old reply must leave one retry on the existing clock');
    await f.reply(ready);
    assert.equal(f.calls,3);
    assert.equal(f.timers.size,0,'an unchanged Ready cannot keep a revision-only retry alive');
    hint();await flush();
    await f.reply(newer);
    assert.equal(f.state().publicationRevision,11);
    hint();await flush();
    assert.equal(f.calls,4,'a covered hint cannot request another read');
    assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await notificationCase('notification scope: a revision retry recovers a missed publication or yields to suspend',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const newer={...ready,publicationRevision:11};
   for(const suspend of [false,true]){
    const f=await boot(ready),confirmed=[];
    const off=f.source.onSharedPowerLifecycle(()=>{}, {onReadyRecheck:value=>confirmed.push(value.publicationRevision)});
    try{
     f.source.beginSharedPowerLifecycleReadback({confirmReady:true})(newer);
     await flush();await f.reply(ready);
     if(suspend){
      const oldTimer=[...f.timers.values()][0];
      const next=fact(9,'suspended',12,{observedNotificationSequence:22,suspendSerial:4});
      f.emit('power.lifecycleChanged',next);await flush();
      assert.equal(f.state().hardwareWritesAllowed,false);
      const calls=f.calls;
      oldTimer.fn();await flush();
      assert.equal(f.calls,calls,'a retired retry cannot run under the next suspend');
      assert.equal(confirmed.includes(11),false);
     }else{
      await f.fire();await f.reply(newer);
      assert.equal(f.state().publicationRevision,11);
      assert.equal(confirmed.filter(revision=>revision===11).length,1);
      assert.equal(f.timers.size,0);
     }
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: Ready recheck requires an accepted read and returns with its subscription',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21})),ordinary=[],rechecks=[];
   const off=f.source.onSharedPowerLifecycle(value=>ordinary.push(value),{observeNotificationSequence:true,onReadyRecheck:value=>rechecks.push(value)});
   try{
    f.emit('power.lifecycleChanged',fact(8,'ready',11,{observedNotificationSequence:21}));
    assert.equal(ordinary.length,1);assert.equal(rechecks.length,0);
    f.source.requestSharedPowerLifecycleReconcile('same-scope');await flush();
    assert.equal(rechecks.length,0,'cached Ready cannot trigger recheck');
    await f.reply(fact(8,'ready',11,{observedNotificationSequence:21}));
    assert.equal(rechecks.length,1);assert.equal(ordinary.length,1);
    f.source.requestSharedPowerLifecycleReconcile('new-scope');await flush();
    await f.reply(fact(8,'ready',12,{observedNotificationSequence:22}));
    assert.equal(rechecks.length,1);assert.equal(ordinary.at(-1).observedNotificationSequence,22);
    f.source.requestSharedPowerLifecycleReconcile('unsubscribe-in-flight');await flush();off();
    await f.reply(fact(8,'ready',12,{observedNotificationSequence:22}));
    assert.equal(rechecks.length,1);assert.equal(f.calls,4);assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: Ready recheck never relabels a new suspend as the same scope',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const current={...ready,publicationRevision:11,suspendSerial:4};
   const f=await boot(ready),rechecks=[],scopes=[];
   const basic=f.source.onSharedPowerLifecycle(()=>{},{onReadyRecheck:value=>rechecks.push(['basic',value.suspendSerial])});
   const scoped=f.source.onSharedPowerLifecycle(value=>scopes.push(value.suspendSerial),{
    observeSuspendSerial:true,onReadyRecheck:value=>rechecks.push(['scoped',value.suspendSerial]),
   });
   try{
    f.source.requestSharedPowerLifecycleReconcile('new-suspend');await flush();await f.reply(current);
    assert.deepEqual(scopes,[3,4]);
    assert.deepEqual(rechecks,[],'the new suspend is a publication, not a same-scope recheck');
    f.source.requestSharedPowerLifecycleReconcile('current-suspend');await flush();await f.reply(current);
    assert.deepEqual(rechecks,[['basic',4],['scoped',4]]);
    assert.equal(f.timers.size,0);
   }finally{basic();scoped();f.stop();}
  });
  await notificationCase('notification scope: reentrant Ready recheck survives same-scope publication but not a new boundary',async()=>{
   for(const change of ['revision','cancel-demand','notification','suspend']){
    const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3}),f=await boot(ready);
    const rechecks=[],ordinary=[];let inject=true,cancelledCallbacks=0;
    const first=f.source.onSharedPowerLifecycle(()=>{},{observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck:value=>{
     rechecks.push(['first',value.publicationRevision,value.observedNotificationSequence,value.suspendSerial]);
     if(!inject)return;
     inject=false;
     if(change==='cancel-demand'){
      f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{++cancelledCallbacks;})();
      return;
     }
     const next=change==='suspend'?fact(9,'suspended',11,{observedNotificationSequence:22,suspendSerial:4}):
      {...ready,publicationRevision:11,observedNotificationSequence:change==='notification'?22:21};
     f.emit('power.lifecycleChanged',next);
    }});
    const second=f.source.onSharedPowerLifecycle(value=>ordinary.push(value),{observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck:value=>{
     rechecks.push(['second',value.publicationRevision,value.observedNotificationSequence,value.suspendSerial]);
    }});
    try{
     ordinary.length=0;
     f.source.requestSharedPowerLifecycleReconcile('original-read');await flush();await f.reply(ready);
     if(change==='revision'||change==='cancel-demand'){
      assert.deepEqual(rechecks,[['first',10,21,3],['second',change==='revision'?11:10,21,3]],'same-scope metadata or cancellation must not consume the remaining Ready recheck');
      assert.equal(cancelledCallbacks,0);assert.equal(ordinary.length,0);assert.equal(f.calls,2);assert.equal(f.timers.size,0);
     }else{
      assert.deepEqual(rechecks,[['first',10,21,3]],'a newer boundary must stop the retired Ready recheck');
      assert.equal(ordinary.length,1);assert.equal(ordinary[0].observedNotificationSequence,22);
      const current=change==='suspend'?fact(9,'ready',12,{observedNotificationSequence:22,suspendSerial:4}):f.state();
      if(change==='suspend'){
       const old=f.pending.shift();
       assert(old&&!old.signal.aborted,'the reentrant suspend started its own observation');
       f.emit('power.lifecycleChanged',current);
       assert.equal(old.signal.aborted,true,'Ready retires the earlier suspend observation');
       old.resolve(current);await flush();
       assert.equal(rechecks.length,1,'even a Ready reply cannot revive an aborted read');
      }
      f.source.requestSharedPowerLifecycleReconcile('current-read');await flush();await f.reply(current);
      assert.deepEqual(rechecks.slice(1),['first','second'].map(name=>[name,current.publicationRevision,22,current.suspendSerial]));
      assert.equal(f.timers.size,0);
     }
    }finally{first();second();f.stop();}
   }
  });
  await notificationCase('notification scope: Fan-only delivery stops at a newer public notification boundary',async()=>{
   const recent=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   for(const boundary of ['notification','revision-only','suspend-serial']){
    const advancesScope=boundary!=='revision-only';
    const next={...recent,publicationRevision:boundary==='suspend-serial'?10:11,
     observedNotificationSequence:boundary==='notification'?22:21,suspendSerial:boundary==='suspend-serial'?4:3};
    const f=await boot(recent),seen=[];
    const wake={...recent,fanWakeOnly:true,fanWakeGeneration:9};
    let inject=true,proofBeforeAdvance;
    const first=f.source.onSharedPowerLifecycle(value=>{
     if(!value.fanWakeGeneration)return;
     seen.push(['first',value.observedNotificationSequence]);
     if(!inject)return;
     inject=false;
     proofBeforeAdvance=f.source.isSharedFanSuspendSuperseded(9);
     f.emit('power.lifecycleChanged',next);
    },{observeFanWakeGeneration:true});
    const second=f.source.onSharedPowerLifecycle(value=>{
     if(value.fanWakeGeneration)seen.push(['second',value.observedNotificationSequence]);
    },{observeFanWakeGeneration:true});
    try{
     f.emit('power.lifecycleChanged',wake);
     assert.equal(proofBeforeAdvance,true,'current scoped proof can retire its old Close notice');
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),false,'a newer public revision or scope retires the cached Close proof');
     assert.equal(f.source.isSharedFanSuspendSuperseded(10),false,'a newer Fan Close is never retired by an older receipt');
     assert.deepEqual(seen,advancesScope?[['first',21]]:[['first',21],['second',21]],
      'a nested public ingress must retire old scoped Fan delivery; revision-only metadata must not');
     if(advancesScope){
      f.emit('power.lifecycleChanged',wake);
      assert.deepEqual(seen,[['first',21]],'an independently delayed replay must also be ignored');
      f.emit('power.lifecycleChanged',{...next,fanWakeOnly:true,fanWakeGeneration:9});
      const sequence=next.observedNotificationSequence;
      assert.deepEqual(seen,[['first',21],['first',sequence],['second',sequence]],'the current Fan fact must still reach both listeners');
      assert.equal(f.state().observedNotificationSequence,sequence);
      assert.equal(f.state().suspendSerial,next.suspendSerial);
     }else{
      f.emit('power.lifecycleChanged',wake);
      assert.deepEqual(seen,[['first',21],['second',21]],'an independently delayed old revision is not a new retry');
      f.emit('power.lifecycleChanged',{...next,fanWakeOnly:true,fanWakeGeneration:9});
      assert.deepEqual(seen,[['first',21],['second',21],['first',21],['second',21]],'an explicit current retry still reaches both listeners');
     }
     assert.equal(f.state().fanWakeGeneration,undefined,'Fan-only delivery must not update public authority');
     assert.equal(f.calls,1);assert.equal(f.timers.size,0);
    }finally{first();second();f.stop();}
   }
  });
  await notificationCase('notification scope: an authoritative Fan change retires an in-flight Fan-only hint',async()=>{
   for(const change of ['withdraw','replace','confirm']){
    const recent=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
    const hint={...recent,fanWakeOnly:true,fanWakeGeneration:9};
    const expected=change==='withdraw'?undefined:(change==='replace'?10:9);
    const updated={...recent,publicationRevision:11,...(expected===undefined?{}:{fanWakeGeneration:expected})};
    const f=await boot(change==='confirm'?recent:{...recent,fanWakeGeneration:9}),seen=[],ordinary=f.seen.length;
    let inject=false,firstHint;
    const first=f.source.onSharedPowerLifecycle(value=>{
     if(!inject)return;
     inject=false;firstHint=value.fanWakeGeneration;
     f.emit('power.lifecycleChanged',updated);
    },{observeFanWakeGeneration:true});
    const second=f.source.onSharedPowerLifecycle(value=>seen.push([value.publicationRevision,value.fanWakeGeneration]),{observeFanWakeGeneration:true});
    try{
     seen.length=0;inject=true;f.emit('power.lifecycleChanged',hint);
     assert.equal(firstHint,9,'first listener must see the hint before the nested public fact');
     assert.deepEqual(seen,[[11,expected]],`${change}: after a nested Fan fact, a later listener must not get the retired hint`);
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),change==='confirm','withdrawn or replaced Fan evidence must not dismiss a Close notice');
     assert.equal(f.state().fanWakeGeneration,expected);
     const next={...recent,publicationRevision:12,fanWakeGeneration:11};
     f.emit('power.lifecycleChanged',next);
     f.emit('power.lifecycleChanged',{...next,fanWakeOnly:true});
     assert.deepEqual(seen,[[11,expected],[12,11],[12,11]],'a subsequent current Fan fact and its retry both arrive');
     assert.equal(f.seen.length,ordinary);assert.equal(f.calls,1);assert.equal(f.timers.size,0);
    }finally{first();second();f.stop();}
   }
  });
  await notificationCase('notification scope: explicit public zero retires an uncached scoped Fan wake',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:0});
   const hint={...ready,fanWakeOnly:true,fanWakeGeneration:9};
   const denial={...ready,publicationRevision:11};
   const f=await boot(ready),seen=[];
   let inject=true;
   const first=f.source.onSharedPowerLifecycle(value=>{
    if(!value.fanWakeGeneration)return;
    seen.push(['first',value.fanWakeGeneration]);
    if(inject){inject=false;f.emit('power.lifecycleChanged',denial);}
   },{observeFanWakeGeneration:true});
   const second=f.source.onSharedPowerLifecycle(value=>{
    if(value.fanWakeGeneration)seen.push(['second',value.fanWakeGeneration]);
   },{observeFanWakeGeneration:true});
   try{
    f.emit('power.lifecycleChanged',hint);
    assert.deepEqual(seen,[['first',9]],'a newer explicit zero must retire the in-flight scoped hint');
    assert.equal(f.source.isSharedFanSuspendSuperseded(9),false);
    f.emit('power.lifecycleChanged',hint);
    f.emit('power.lifecycleChanged',{...hint,publicationRevision:11});
    assert.deepEqual(seen,[['first',9]],'a queued hint cannot retire the Close notice again');
    f.emit('power.lifecycleChanged',{...hint,publicationRevision:12,fanWakeGeneration:10});
    assert.deepEqual(seen,[['first',9],['first',10],['second',10]]);
    assert.equal(f.source.isSharedFanSuspendSuperseded(10),true);
    assert.equal(f.state().fanWakeGeneration,undefined,'a Fan-only hint never changes cached public admission');
   }finally{first();second();f.stop();}
  });
  await notificationCase('notification scope: a newer Fan-only hint retires earlier hints without changing public authority',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   for(const order of ['late','reentrant']){
    const f=await boot(ready),firstSeen=[],secondSeen=[];
    const hint={...ready,fanWakeOnly:true,fanWakeGeneration:9};
    const newer={...hint,fanWakeGeneration:10};
    let inject=order==='reentrant';
    const first=f.source.onSharedPowerLifecycle(value=>{
     if(!value.fanWakeGeneration)return;
     firstSeen.push(value.fanWakeGeneration);
     if(inject){inject=false;f.emit('power.lifecycleChanged',newer);}
    },{observeFanWakeGeneration:true});
    const second=f.source.onSharedPowerLifecycle(value=>{
     if(value.fanWakeGeneration)secondSeen.push(value.fanWakeGeneration);
    },{observeFanWakeGeneration:true});
    try{
     if(order==='late')f.emit('power.lifecycleChanged',newer);
     f.emit('power.lifecycleChanged',hint);
     assert.deepEqual(firstSeen,order==='late'?[10]:[9,10],`${order}: a delayed older hint must not reach the first observer`);
     assert.deepEqual(secondSeen,[10],`${order}: the observer must not receive old Fan evidence after the newer hint`);
     // Same-generation redelivery is intentional; a higher revision can replace it.
     const retry={...newer,publicationRevision:11};
     f.emit('power.lifecycleChanged',retry);
     f.emit('power.lifecycleChanged',newer);
     f.emit('power.lifecycleChanged',retry);
     assert.deepEqual(secondSeen,[10,10,10],'only the current stamped retry can be replayed');
     assert.deepEqual(wireState(f.state()),ready,'Fan-only hints must not change the shared snapshot or its revision');
     assert.equal(f.seen.length,1);assert.equal(f.calls,1);assert.equal(f.timers.size,0);
    }finally{first();second();f.stop();}
   }
  });
  await notificationCase('notification scope: an older published Fan field cannot follow a newer scoped wake',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const f=await boot(ready),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>{if(value.fanWakeGeneration)seen.push(value.fanWakeGeneration);},{observeFanWakeGeneration:true});
   try{
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true,fanWakeGeneration:10});
    f.emit('power.lifecycleChanged',{...ready,fanWakeGeneration:9});
    assert.deepEqual(seen,[10],'a delayed full snapshot must not dispatch its older Fan grant');
    assert.equal(f.state().fanWakeGeneration,undefined,'the getter must not replay the obsolete Fan grant');
    assert.equal(f.source.isSharedFanSuspendSuperseded(10),true);
    f.emit('power.lifecycleChanged',{...ready,fanWakeGeneration:10});
    assert.deepEqual(seen,[10,10],'a matching authoritative publication still arrives');
    f.emit('power.lifecycleChanged',{...ready,publicationRevision:11,fanWakeGeneration:11});
    assert.deepEqual(seen,[10,10,11]);
    assert.equal(f.calls,1);assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: a newer scoped wake hides an older cached Fan grant during readback',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:9});
   const f=await boot(ready),seen=[],replayed=[];
   const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.fanWakeGeneration),{observeFanWakeGeneration:true});
   let offReplay=()=>{};
   try{
    f.source.requestSharedPowerLifecycleReconcile('held-old-fan-read');await flush();
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true,fanWakeGeneration:10});
    assert.equal(f.state().fanWakeGeneration,undefined,'the getter must hide the older cached Fan grant');
    assert.equal(f.state().hardwareWritesAllowed,true,'the independent public gate is unchanged');
    offReplay=f.source.onSharedPowerLifecycle(value=>replayed.push(value.fanWakeGeneration),{observeFanWakeGeneration:true});
    assert.deepEqual(replayed,[undefined],'a new subscriber must not replay the older Fan grant');
    await f.reply(ready);
    f.emit('power.lifecycleChanged',ready);
    assert.equal(f.state().fanWakeGeneration,undefined,'late readback and publication must not revive Fan 9');
    assert.equal(f.source.isSharedFanSuspendSuperseded(10),true,'discarding an older grant must retain the newer Close proof');
    assert.deepEqual(seen,[9,10]);
    f.emit('power.lifecycleChanged',{...ready,fanWakeGeneration:10});
    assert.deepEqual(seen,[9,10,10]);
    assert.deepEqual(replayed,[undefined,10]);
    assert.equal(f.calls,2);assert.equal(f.timers.size,0);
   }finally{offReplay();off();f.stop();}
  });
  await notificationCase('notification scope: a newer scoped Fan wake retires an older startup candidate',async()=>{
   for(const hintRevision of [10,11]){
   const old=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,
    fanStartupWakeGeneration:9,fanStartupWakeBoundary:'900'});
   const f=await boot(old),replayed=[];
   let off=()=>{};
   const candidate=value=>[value.fanStartupWakeGeneration,value.fanStartupWakeBoundary];
   try{
    f.source.requestSharedPowerLifecycleReconcile('held-old-startup-read');await flush();
    const {fanStartupWakeGeneration,fanStartupWakeBoundary,...wake}=old;
    f.emit('power.lifecycleChanged',{...wake,publicationRevision:hintRevision,fanWakeOnly:true,fanWakeGeneration:10});
    assert.deepEqual(candidate(f.state()),[undefined,undefined],`hint revision ${hintRevision}: getter must drop the old candidate and its boundary together`);
    off=f.source.onSharedPowerLifecycle(value=>replayed.push(candidate(value)),{observeFanWakeGeneration:true});
    assert.deepEqual(replayed,[[undefined,undefined]]);
    await f.reply(old);
    f.emit('power.lifecycleChanged',old);
    assert.deepEqual(candidate(f.state()),[undefined,undefined],'late readback and broadcast must not restore the old offer');
    assert.equal(f.state().hardwareWritesAllowed,true);
    assert.equal(f.source.isSharedFanSuspendSuperseded(10),true);
    f.emit('power.lifecycleChanged',{...old,publicationRevision:12,observedNotificationSequence:22,
     suspendSerial:4,fanStartupWakeGeneration:11,fanStartupWakeBoundary:'1100'});
    assert.deepEqual(replayed,[[undefined,undefined],[11,'1100']]);
    assert.equal(f.calls,2);assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: a published Fan wake rejects a delayed older scoped retry',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:10});
   const f=await boot(ready),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>seen.push(value.fanWakeGeneration),{observeFanWakeGeneration:true});
   try{
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true,fanWakeGeneration:9});
    assert.deepEqual(seen,[10],'an old Fan retry must not follow the newer committed wake');
    assert.equal(f.source.isSharedFanSuspendSuperseded(9),false,'the stale retry cannot create a Close veto');
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true});
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true,fanWakeGeneration:11});
    assert.deepEqual(seen,[10,10,11],'same and newer scoped retries still arrive');
    const {fanWakeGeneration:_,...publicReady}=ready;
    assert.deepEqual(wireState(f.state()),publicReady,'only the superseded Fan field is removed from the cache');
    assert.equal(f.calls,1);assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: a newer scoped hint retires Fan-only delivery before readback',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const past={...ready,fanWakeOnly:true,fanWakeGeneration:9};
   const next={...ready,publicationRevision:11,observedNotificationSequence:22,suspendSerial:4};
   const hint={generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}};
   for(const reentrant of [false,true]){
    const f=await boot(ready),seen=[];
    let inject=reentrant;
    const first=f.source.onSharedPowerLifecycle(value=>{
     if(!value.fanWakeGeneration)return;
     seen.push(['first',value.fanWakeGeneration]);
     if(inject){inject=false;f.emit('power.resumed',hint);}
    },{observeFanWakeGeneration:true});
    const second=f.source.onSharedPowerLifecycle(value=>{
     if(value.fanWakeGeneration)seen.push(['second',value.fanWakeGeneration]);
    },{observeFanWakeGeneration:true});
    try{
     if(!reentrant)f.emit('power.resumed',hint);
     f.emit('power.lifecycleChanged',past);
     const before=reentrant?[['first',9]]:[];
     assert.deepEqual(seen,before,'an older Fan-only wake must stop at a newer scoped readback demand');
     await flush();assert.equal(f.calls,2,'the scoped hint still requests one read');
     f.emit('power.lifecycleChanged',{...past,publicationRevision:11,suspendSerial:4});
     f.emit('power.lifecycleChanged',{...past,publicationRevision:11,observedNotificationSequence:22});
     assert.deepEqual(seen,before,'each scope component must cover the newer hint');
     f.emit('power.lifecycleChanged',{...next,fanWakeOnly:true,fanWakeGeneration:10});
     assert.deepEqual(seen,[...before,['first',10],['second',10]],'current Fan-only delivery may precede matching public readback');
     assert.deepEqual(wireState(f.state()),fencedReady(ready),'Fan-only delivery must not settle public readback');
     await f.reply(next);
     assert.deepEqual(wireState(f.state()),next);assert.equal(f.calls,2);assert.equal(f.timers.size,0);
    }finally{first();second();f.stop();}
   }
  });
  await notificationCase('notification scope: a Fan-only hint from a newer suspend fences the previous Ready',async()=>{
   const old=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const next={...old,publicationRevision:11,observedNotificationSequence:22,suspendSerial:4};
   const f=await boot(old),seen=[];
   const off=f.source.onSharedPowerLifecycle(value=>{if(value.fanWakeGeneration)seen.push(value);},{observeFanWakeGeneration:true});
   try{
    f.source.requestSharedPowerLifecycleReconcile('held-old-ready');await flush();
    const held=f.pending.shift();assert(held);
    f.emit('power.lifecycleChanged',{...next,fanWakeOnly:true,fanWakeGeneration:10});
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null,'a newer Native scope must retire the old Ready before Fan delivery');
    assert.equal(held.signal.aborted,true);
    assert.equal(seen.length,1);assert.equal(f.source.sharedPowerWriteScope(seen[0]),null);
    held.resolve(old);f.emit('power.lifecycleChanged',old);await flush();
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null);
    assert.equal(f.calls,3,'one replacement public read owns the new scope');
    await f.reply(next);
    assert.deepEqual(Array.from(f.source.sharedPowerWriteScope(f.state())??[]),[8,4,22]);
    assert.equal(f.state().fanWakeGeneration,undefined);
    assert.equal(f.timers.size,0);
   }finally{off();f.stop();}
  });
  await notificationCase('notification scope: reentrant scoped hints withdraw old F5 and Fan fields from delivery and replay',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const old=fact(8,'resuming',11,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,
    resumeReady:true,fanWakeGeneration:9});
   // Change only the ingress sequence: even ordinary subscribers which do not
   // opt in to metadata must see a newly valid F5 after its old receipt was withheld.
   const current={...old,publicationRevision:12,observedNotificationSequence:22};
   const f=await boot(ready),ordinary=[],late=[];
   let injected=false,offLate=()=>{};
   const evidence=value=>[value.phase,value.resumeReady,value.fanWakeGeneration];
   const first=f.source.onSharedPowerLifecycle(value=>{
    if(injected||value.resumeReady!==true)return;
    injected=true;
    f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial:3,notificationSequence:22}});
    offLate=f.source.onSharedPowerLifecycle(value=>late.push(evidence(value)));
   });
   const second=f.source.onSharedPowerLifecycle(value=>ordinary.push(evidence(value)));
   try{
    f.emit('power.lifecycleChanged',old);await flush();
    const denied=['resuming',false,undefined];
    assert.deepEqual(ordinary.at(-1),denied,'remaining ordinary subscribers cannot receive old F5 or Fan evidence');
    assert.deepEqual(late,[denied],'a new subscriber cannot replay old evidence from the accepted snapshot');
    assert.deepEqual(evidence(f.state()),denied,'the synchronous getter follows the same recovery fence');
    assert.equal(f.calls,2);
    await f.reply(current);
    assert.deepEqual(ordinary.at(-1),evidence(current));assert.deepEqual(late,[denied,evidence(current)]);
    const committed={...ready,publicationRevision:13,observedNotificationSequence:22};
    f.emit('power.lifecycleChanged',committed);
    assert.deepEqual(wireState(f.state()),committed);assert.equal(f.timers.size,0);
   }finally{offLate();first();second();f.stop();}
  });
  await notificationCase('notification scope: old UNKNOWN cannot retire a newer scoped read',async()=>{
   const before=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   const current=fact(8,'ready',13,{observedNotificationSequence:23,suspendSerial:4});
   for(const shape of ['metadata','snapshot']){
    const f=await boot(before),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
    try{
     f.emit('power.suspending',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:23}});
     await flush();const read=f.pending[0];assert(read);
     const old=shape==='metadata'?{known:false,publicationRevision:12,observedNotificationSequence:22}:
      {...before,known:false,publicationRevision:12,observedNotificationSequence:22};
     f.emit('power.lifecycleChanged',old);await flush();
     assert.equal(read.signal.aborted,false,`${shape}: UNKNOWN predating the floor must not replace its read`);
     assert.equal(f.calls,2);assert.deepEqual(confirmed,[]);
     assert.equal(f.state().hardwareWritesAllowed,false);
     await f.reply(current);
     assert.deepEqual(wireState(f.state()),current);
     assert.deepEqual(confirmed,[23]);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: ordered Native UNKNOWN releases a held older read',async()=>{
   const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3});
   for(const shape of ['metadata','snapshot','new-suspend']){
    const current=fact(8,'ready',11,{observedNotificationSequence:shape==='new-suspend'?21:22,suspendSerial:shape==='new-suspend'?4:3});
    const f=await boot(ready),confirmed=[];
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(value=>confirmed.push(value.observedNotificationSequence));
    try{
     await flush();const old=f.pending.shift();assert(old);
     const unknown=shape==='metadata'?{known:false,publicationRevision:11,observedNotificationSequence:22}:{...current,known:false};
     f.emit('power.lifecycleChanged',unknown);await flush();
     assert.equal(f.state().known,false);
     assert(old.signal.aborted,`${shape}: a newer ordered UNKNOWN retires the held older read`);
     assert.equal(f.pending.length,1);
     const successor=f.pending[0];
     f.emit('power.lifecycleChanged',unknown);old.resolve(ready);await flush();
     assert(!successor.signal.aborted,'a duplicate UNKNOWN cannot retire its own read');
     assert.equal(f.calls,3);assert.deepEqual(confirmed,[]);
     await f.reply(current);
     assert.deepEqual(wireState(f.state()),current);
     assert.deepEqual(confirmed,[current.observedNotificationSequence]);assert.equal(f.timers.size,0);
    }finally{cancel();f.stop();}
   }
  });
  await notificationCase('notification scope: Native UNKNOWN withdraws cached wake evidence from subscribers and replay',async()=>{
   const wake=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,
    resumeReady:true,gamepadUiRestart:true,fanWakeGeneration:9,fanStartupWakeGeneration:9,fanStartupWakeBoundary:'test-boundary'});
   const f=await boot(wake),seen=[],late=[];let offLate=()=>{};
   const off=f.source.onSharedPowerLifecycle(value=>seen.push(value),{observeFanWakeGeneration:true});
   try{
    f.emit('power.lifecycleChanged',{known:false,reason:'power-context-changing'});
    offLate=f.source.onSharedPowerLifecycle(value=>late.push(value));
    for(const value of [seen.at(-1),late.at(-1),f.state()]){
     assert.equal(value.known,false);assert.equal(value.suspendSerial,3);
     assert.equal(value.hardwareWritesAllowed,false);assert.equal(value.inputReady,false);
     assert.equal(value.resumeReady,false,'UNKNOWN must withdraw cached F5');
     assert.equal(value.gamepadUiRestart,false);assert.equal(value.fanWakeGeneration,undefined);
     assert.equal(value.fanStartupWakeGeneration,undefined);assert.equal(value.fanStartupWakeBoundary,undefined);
    }
    f.emit('power.lifecycleChanged',wake);
    assert.equal(f.state().known,false,'a queued same-stamp Ready must not override Native UNKNOWN');
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null);
    assert.equal(f.state().resumeReady,false);
    assert.equal(f.state().fanStartupWakeGeneration,undefined);
    await flush();assert.equal(f.calls,2);
    await f.reply(wake);
    const restored={...wake,publicationAdmissionReused:true};
    assert.deepEqual(wireState(f.state()),restored,'the current shared read can restore the same stamped evidence');
    assert.deepEqual({...seen.at(-1)}, {...restored,admissionRevision:1});
    assert.deepEqual({...late.at(-1)}, {...restored,admissionRevision:1});
   }finally{offLate();off();f.stop();}
  });
  await notificationCase('notification scope: Fan-only delivery cannot admit public work',async()=>{
   const denied=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,
    hardwareWritesAllowed:false,inputReady:false,resumeReady:false});
   const ready={...denied,publicationRevision:11,hardwareWritesAllowed:true,inputReady:true,resumeReady:true,gamepadUiRestart:true};
   const f=await boot(denied),scoped=[],ordinary=[];
   const off=f.source.onSharedPowerLifecycle(value=>{if(value.fanWakeGeneration)scoped.push(value);},{observeFanWakeGeneration:true});
   const stopOrdinary=f.source.onSharedPowerLifecycle(value=>ordinary.push(value));
   try{
    f.emit('power.lifecycleChanged',{...ready,fanWakeOnly:true,fanWakeGeneration:9});
    assert.equal(scoped.length,1,'Fan still receives the current scoped hint');
    assert.equal(f.source.sharedPowerWriteScope(scoped[0]),null,'Fan-only delivery cannot carry a public write scope');
    for(const field of ['inputReady','resumeReady','gamepadUiRestart'])assert.notEqual(scoped[0][field],true,field);
    assert.equal(ordinary.length,1,'Fan-only delivery does not replay ordinary observers');
    assert.equal(f.source.sharedPowerWriteScope(f.state()),null,'Fan-only delivery leaves cached admission closed');
    f.emit('power.lifecycleChanged',{...ready,fanWakeGeneration:9});
    assert.deepEqual(Array.from(f.source.sharedPowerWriteScope(ordinary.at(-1))??[]),[8,3,21]);
    assert.equal(scoped.at(-1).resumeReady,true,'ordinary publication retains its original recovery receipt');
   }finally{off();stopOrdinary();f.stop();}
  });
  await notificationCase('notification scope: same-stamp Fan-only wake cannot bypass a public denial',async()=>{
   const ready=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3});
   const hint={...ready,fanWakeOnly:true,fanWakeGeneration:9};
   for(const denial of [{known:false,reason:'power-context-changing'},{...ready,notificationPending:true}]){
    const f=await boot(ready),seen=[];
    const off=f.source.onSharedPowerLifecycle(value=>{if(value.fanWakeGeneration)seen.push(value.fanWakeGeneration);},{observeFanWakeGeneration:true});
    try{
     f.emit('power.lifecycleChanged',hint);assert.deepEqual(seen,[9]);
     f.emit('power.lifecycleChanged',denial);
     f.emit('power.lifecycleChanged',hint);
     assert.deepEqual(seen,[9],'stale Fan-only delivery cannot replace the public denial');
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),false);
     await flush();await f.reply(ready);
     assert.equal(f.source.isSharedFanSuspendSuperseded(9),false,'recovering public Ready does not renew the retired Fan-only proof');
     f.emit('power.lifecycleChanged',hint);assert.deepEqual(seen,[9,9],'the scoped hint can be delivered after public readback');
     assert.equal(f.state().fanWakeGeneration,undefined,'the scoped hint never becomes cached public permission');
    }finally{off();f.stop();}
   }
  });
  await notificationCase('notification scope: a reentrant scoped hint retires an in-flight Fan republish',async()=>{
   const wake=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:9});
   const f=await boot(wake),seen=[];let inject=true;
   const first=f.source.onSharedPowerLifecycle(()=>{},{onFanWakeRepublished:value=>{
    seen.push(['first',value.publicationRevision]);
    if(!inject)return;
    inject=false;
    f.emit('power.resumed',{generation:8,readbackScope:{suspendSerial:4,notificationSequence:22}});
   }});
   const second=f.source.onSharedPowerLifecycle(()=>{},{onFanWakeRepublished:value=>seen.push(['second',value.publicationRevision])});
   try{
    f.emit('power.lifecycleChanged',{...wake,publicationRevision:11});
    assert.deepEqual(seen,[['first',11]],'remaining Fan republish callbacks must stop at the new readback scope');
    await flush();assert.equal(f.calls,2);
    const current={...wake,publicationRevision:12,suspendSerial:4,observedNotificationSequence:22};
    await f.reply(current);
    f.emit('power.lifecycleChanged',{...current,publicationRevision:13});
    assert.deepEqual(seen,[['first',11],['first',13],['second',13]],'matching Fan republish remains available after readback');
    assert.equal(f.timers.size,0);
   }finally{first();second();f.stop();}
  });
  await notificationCase('notification scope: Fan republish cannot cross a same-revision boundary',async()=>{
   for(const change of ['notification','suspend','revision']){
    const wake=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:9});
    const f=await boot(wake),rechecks=[],ordinary=[];
    let inject=true;
    const first=f.source.onSharedPowerLifecycle(()=>{},{onFanWakeRepublished:value=>{
     rechecks.push(['first',value.publicationRevision,value.observedNotificationSequence,value.suspendSerial]);
     if(!inject)return;
     inject=false;
     f.emit('power.lifecycleChanged',{...value,publicationRevision:change==='revision'?12:11,
      observedNotificationSequence:change==='notification'?22:21,suspendSerial:change==='suspend'?4:3});
    }});
    const second=f.source.onSharedPowerLifecycle(value=>ordinary.push(value),{observeNotificationSequence:true,observeSuspendSerial:true,
     onFanWakeRepublished:value=>rechecks.push(['second',value.publicationRevision,value.observedNotificationSequence,value.suspendSerial])});
    try{
     ordinary.length=0;
     f.emit('power.lifecycleChanged',{...wake,publicationRevision:11});
     if(change==='revision'){
      assert.deepEqual(rechecks,[['first',11,21,3],['first',12,21,3],['second',12,21,3]],
       'the newer same-scope republish replaces the in-flight republish without duplicate delivery');
      assert.equal(ordinary.length,0);
     }else{
      const seq=change==='notification'?22:21,serial=change==='suspend'?4:3;
      assert.deepEqual(ordinary.map(value=>[value.observedNotificationSequence,value.suspendSerial]),[[seq,serial]]);
      assert.deepEqual(rechecks,[['first',11,21,3]],'retired Fan republish must not run after the boundary advances');
      f.emit('power.lifecycleChanged',{...wake,publicationRevision:12});
      assert.equal(rechecks.length,1,'old-scope authority must remain retired');
      f.emit('power.lifecycleChanged',{...f.state(),publicationRevision:13});
      assert.deepEqual(rechecks,[['first',11,21,3],['first',13,seq,serial],['second',13,seq,serial]]);
     }
     assert.equal(f.calls,1);assert.equal(f.timers.size,0);
    }finally{first();second();f.stop();}
   }
  });
  await notificationCase('notification scope: same-scope game metadata preserves remaining Fan republish delivery',async()=>{
   const wake=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:9,gameWakeRecoveryRevision:1});
   const f=await boot(wake),seen=[],game=[];
   const first=f.source.onSharedPowerLifecycle(()=>{},{onFanWakeRepublished:value=>{
    seen.push(['first',value.publicationRevision]);
    if(value.publicationRevision===11)f.emit('power.lifecycleChanged',{...wake,publicationRevision:12,gameWakeRecoveryRevision:2});
   }});
   const second=f.source.onSharedPowerLifecycle(()=>{},{onFanWakeRepublished:value=>seen.push(['second',value.publicationRevision])});
   const offGame=f.source.onSharedPowerLifecycle(value=>game.push(value.gameWakeRecoveryRevision),{observeGameWakeRecovery:true});
   try{
    f.emit('power.lifecycleChanged',{...wake,publicationRevision:11});
    assert.deepEqual(game,[1,2]);
    assert.deepEqual(seen,[['first',11],['second',12]],'same-scope metadata must not strand the remaining Fan subscriber');
    f.emit('power.lifecycleChanged',{...wake,publicationRevision:12,gameWakeRecoveryRevision:2});
    assert.equal(seen.length,2,'duplicate authority cannot refund the delivery');
    assert.equal(f.calls,1);assert.equal(f.timers.size,0);
   }finally{first();second();offGame();f.stop();}
  });
  await notificationCase('notification scope: coalesced game progress cannot swallow a later Fan publication',async()=>{
   const wake=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:9,gameWakeRecoveryRevision:1});
   const f=await boot(wake),fan=[],game=[],ordinary=[];
   const offFan=f.source.onSharedPowerLifecycle(value=>ordinary.push(value.publicationRevision),{
    onFanWakeRepublished:value=>fan.push(value.publicationRevision)});
   const offGame=f.source.onSharedPowerLifecycle(value=>game.push(value.gameWakeRecoveryRevision),{observeGameWakeRecovery:true});
   try{
    f.emit('power.lifecycleChanged',{...wake,gameWakeRecoveryRevision:2});
    assert.deepEqual(fan,[],'game progress at the same publication is not a Fan retry');
    const combined={...wake,publicationRevision:11,gameWakeRecoveryRevision:3};
    f.emit('power.lifecycleChanged',combined);
    f.emit('power.lifecycleChanged',combined);
    assert.deepEqual(game,[1,2,3]);
    assert.deepEqual(fan,[11],'the newer publication owes one Fan retry even when it carries game progress');
    assert.deepEqual(ordinary,[10]);
    assert.equal(f.calls,1);assert.equal(f.timers.size,0);
   }finally{offFan();offGame();f.stop();}
  });
  await notificationCase('notification scope: a newer suspend during game delivery retires its coalesced Fan retry',async()=>{
   const wake=fact(8,'ready',10,{notificationPending:false,observedNotificationSequence:21,suspendSerial:3,fanWakeGeneration:9,gameWakeRecoveryRevision:1});
   const f=await boot(wake),fan=[];
   const offFan=f.source.onSharedPowerLifecycle(()=>{},{onFanWakeRepublished:value=>fan.push(value.publicationRevision)});
   const offGame=f.source.onSharedPowerLifecycle(value=>{
    if(value.publicationRevision===11)f.emit('power.lifecycleChanged',fact(9,'suspended',12,{
     observedNotificationSequence:22,suspendSerial:4,gameWakeRecoveryRevision:2}));
   },{observeGameWakeRecovery:true});
   try{
    f.emit('power.lifecycleChanged',{...wake,publicationRevision:11,gameWakeRecoveryRevision:2});
    assert.equal(f.state().phase,'suspended');
    assert.deepEqual(fan,[],'the replaced Fan retry cannot survive the nested suspend');
    const current=fact(9,'ready',13,{notificationPending:false,observedNotificationSequence:23,suspendSerial:4,fanWakeGeneration:10,gameWakeRecoveryRevision:2});
    f.emit('power.lifecycleChanged',current);
    f.emit('power.lifecycleChanged',{...current,publicationRevision:14,gameWakeRecoveryRevision:3});
    assert.deepEqual(fan,[14]);
   }finally{offFan();offGame();f.stop();}
  });
  await notificationCase('notification scope: cancelling the last confirmation retires only its read demand',async()=>{
   for(const when of ['queued','in-flight','replacement','backoff','shared-suspend','another-confirmation','explicit-reconcile','ordinary-read-in-flight']){
    const ready=fact(8,'ready',10,{observedNotificationSequence:21,suspendSerial:3}),f=await boot(ready);
    let confirmed=0,other=0;
    if(when==='ordinary-read-in-flight'){
     f.source.requestSharedPowerLifecycleReconcile('ordinary-owner');
     await flush();
    }
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{++confirmed;});
    let stopOther=()=>{};
    try{
     if(when!=='queued')await flush();
     if(when==='backoff')await f.fail();
     if(when==='shared-suspend'){
      const retired=f.pending.shift();
      f.emit('power.lifecycleChanged',fact(9,'suspended',11,{observedNotificationSequence:22,suspendSerial:4}));
      await flush();
      assert.equal(retired.signal.aborted,true,'suspend retires the older Ready read');
      retired.resolve(ready);await flush();
     }
     if(when==='another-confirmation')stopOther=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{++other;});
     if(when==='explicit-reconcile')f.source.requestSharedPowerLifecycleReconcile('ordinary-owner');
     const old=f.pending[0];
     cancel();
     if(when==='in-flight'||when==='replacement')assert.equal(old.signal.aborted,true,'a confirmation with no other owner must retire its transport immediately');
     if(['shared-suspend','another-confirmation','explicit-reconcile','ordinary-read-in-flight'].includes(when))
      assert.equal(old.signal.aborted,false,'cancelling a confirmation must preserve a read owned by another demand');
     if(when==='replacement'){
      assert.equal(f.pending.shift(),old);
      stopOther=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{++other;});
      await flush();assert.equal(f.calls,3,'the successor must start without the cancelled reply or a retry timer');
      old.resolve(fact(99,'ready',99,{observedNotificationSequence:99,suspendSerial:99}));await flush();
      assert.equal(f.state().generation,8,'the old reply cannot advance the shared power state');
      assert.equal(other,0);assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.inFlight,true);
      await f.reply(ready);assert.equal(other,1);
     }
     if(when==='in-flight'||when==='shared-suspend'||when==='explicit-reconcile')await f.fail();
     if(when==='another-confirmation'||when==='ordinary-read-in-flight')await f.reply(ready);
     await flush();
     if(when==='shared-suspend'||when==='explicit-reconcile'){
      assert.equal(f.timers.size,1,when+' must keep its independent read demand');
      await f.fire();
      await f.reply(when==='shared-suspend'?fact(9,'ready',12,{observedNotificationSequence:23,suspendSerial:4}):ready);
     }else if(when==='another-confirmation'){
      assert.equal(other,0,'the older read cannot confirm the remaining newer request');
      await f.reply(ready);
      assert.equal(other,1);
     }else{
      assert.equal(f.calls,when==='queued'?1:when==='replacement'?3:2,when+' must not start another cancelled read');
      assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.demand,false,when+' cancelled confirmation no longer owns read demand');
     }
     assert.equal(confirmed,0);
     assert.equal(f.timers.size,0,when+' must return the timer');
     assert.equal(f.source.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,0);
    }finally{stopOther();cancel();f.stop();}
   }
  });
  return {source:input,sha256:before,actualFactory:true,selection,cases,legacyCasesExecuted:0};
 }
 if(selection==='default'||selection==='lifecycle'){
  if(selection==='lifecycle'){
  await test('lifecycle: ordered-protocol missing sequence cannot reopen ingress admission',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21,notificationPending:true,hardwareWritesAllowed:false}));
   const seen=[];const offBad=f.source.onSharedPowerLifecycle(state=>{if(state.known===false)throw Error('consumer-fault');});
   const offOther=f.source.onSharedPowerLifecycle(state=>seen.push(structuredClone(state)));
   try{
    f.emit('power.lifecycleChanged',fact(8,'ready',10));
    assert.equal(f.state().known,false,'missing ordered sequence cannot grant Ready');
    assert.equal(f.state().observedNotificationSequence,21);assert.equal(f.state().publicationRevision,10);
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),false);
    assert.equal(seen.at(-1).known,false,'one throwing consumer cannot block denied-state broadcast');
    f.emit('power.lifecycleChanged',fact(8,'ready',11,{observedNotificationSequence:22}));
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true);assert.equal(f.timers.size,0);
   }finally{offOther();offBad();f.stop();}
  });
  await test('lifecycle: ordered-protocol malformed fields cannot poison recovery watermarks',async()=>{
   for(const extra of [
    {observedNotificationSequence:'21'},{observedNotificationSequence:-1},{observedNotificationSequence:NaN},
    {observedNotificationSequence:Number.MAX_SAFE_INTEGER+1},{observedNotificationSequence:21,notificationPending:'false'},
    {observedNotificationSequence:21,inputReady:'true'},{observedNotificationSequence:21,hardwareWritesAllowed:'true'},
    {observedNotificationSequence:21,known:'true'},
   ]){
    const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21,notificationPending:true,hardwareWritesAllowed:false}));
    try{
     f.emit('power.lifecycleChanged',fact(8,'ready',999,extra));
     assert.equal(f.state().known,false,'malformed authority is UNKNOWN');
     assert.equal(f.state().publicationRevision,10,'malformed authority cannot poison publication watermark');
     assert.equal(f.state().observedNotificationSequence,21,'malformed authority cannot poison notification watermark');
     f.emit('power.lifecycleChanged',fact(8,'ready',11,{observedNotificationSequence:22}));
     assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true,'valid same-owner recovery remains reachable');
    }finally{f.stop();}
   }
  });
  await test('lifecycle: ordered-protocol downgraded read cannot confirm or renew retry',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21,notificationPending:true,hardwareWritesAllowed:false}));let confirmed=0;
   const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{++confirmed;});
   try{
    assert.equal(await f.fire(),1000);await f.reply(fact(8,'ready',999));
    assert.equal(confirmed,0,'missing ordered read cannot confirm Ready');
    assert.equal(f.state().publicationRevision,10);assert.equal(f.state().observedNotificationSequence,21);
    assert.equal(await f.fire(),2000,'bad reply preserves original read backoff');
    await f.reply(fact(8,'ready',11,{observedNotificationSequence:22}));
    assert.equal(confirmed,1);assert.equal(f.timers.size,0);assert.equal(f.calls,3);
   }finally{cancel();f.stop();}
  });
  await test('lifecycle: ordered-protocol legacy upgrade and fresh subscriber lifetime stay compatible',async()=>{
   const f=await boot(fact(8,'ready',1));
   try{
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true,'initial legacy source keeps existing compatibility');
    f.emit('power.lifecycleChanged',fact(8,'ready',2,{observedNotificationSequence:0}));
    f.emit('power.lifecycleChanged',fact(8,'ready',3));
    assert.equal(f.state().known,false);assert.equal(f.state().observedNotificationSequence,0);assert.equal(f.state().publicationRevision,2);
    f.emit('power.lifecycleChanged',fact(8,'ready',3,{observedNotificationSequence:1}));
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true);
   }finally{f.stop();}
   const off=f.source.onSharedPowerLifecycle(()=>{});
   try{await flush();await f.reply(fact(1,'ready',1));assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true,'new source lifetime owns fresh protocol watermarks');}
   finally{off();f.stop();}
  });

  await test('lifecycle: ordered-protocol explicit UNKNOWN advances only valid metadata',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21}));
   try{
    f.emit('power.lifecycleChanged',{known:false,publicationRevision:11,observedNotificationSequence:22});
    assert.equal(f.state().known,false);assert.equal(f.state().publicationRevision,11);assert.equal(f.state().observedNotificationSequence,22);
    f.emit('power.lifecycleChanged',fact(8,'ready',10,{observedNotificationSequence:21}));
    assert.equal(f.state().known,false,'explicit UNKNOWN fences older Ready');
    f.emit('power.lifecycleChanged',{known:false,publicationRevision:999,observedNotificationSequence:23,hardwareWritesAllowed:'true'});
    assert.equal(f.state().publicationRevision,11);assert.equal(f.state().observedNotificationSequence,22);
    f.emit('power.lifecycleChanged',{known:false,publicationRevision:999});
    assert.equal(f.state().publicationRevision,11);assert.equal(f.state().observedNotificationSequence,22);
    f.emit('power.lifecycleChanged',fact(8,'ready',12,{observedNotificationSequence:23}));
    assert.equal(module.exports.isSharedPowerLifecycleAdmitted(f.state()),true);
   }finally{f.stop();}
  });
  }
  await test('lifecycle: older receipt cannot reopen the same-publication ingress fence',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:20}));
   try{
    f.source.requestSharedPowerLifecycleReconcile('ingress');await flush();
    await f.reply(fact(8,'ready',10,{observedNotificationSequence:21,notificationPending:true,hardwareWritesAllowed:false}));
    for(const publicationRevision of [10,999])f.emit('power.lifecycleChanged',fact(8,'ready',publicationRevision,{observedNotificationSequence:20}));
    assert.equal(f.state().notificationPending,true,'older receipt must retain ingress fence');
    assert.equal(f.state().publicationRevision,10,'stale receipt cannot poison publication watermark');
    f.emit('power.lifecycleChanged',fact(8,'ready',11,{observedNotificationSequence:21}));
    assert.equal(f.state().hardwareWritesAllowed,true);assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await test('lifecycle: stale read cannot deliver Ready confirmation after a newer ingress observation',async()=>{
   const f=await boot(fact(8,'ready',10,{observedNotificationSequence:21,notificationPending:true,hardwareWritesAllowed:false}));let confirmed=0;
   try{
    f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});
    await f.fire();await f.reply(fact(8,'ready',10,{observedNotificationSequence:20}));
    assert.equal(confirmed,0,'stale receipt read cannot confirm Ready');assert.equal(f.state().notificationPending,true);
    assert.equal(await f.fire(),2000);await f.reply(fact(8,'ready',11,{observedNotificationSequence:21}));
    assert.equal(confirmed,1);assert.equal(f.timers.size,0);
   }finally{f.stop();}
  });
  await test('lifecycle: reentrant suspend retires the remaining older Ready fanout',async()=>{
   const f=await boot(fact(2,'ready',1,{observedNotificationSequence:1})),values=[];let armed=false;
   const first=f.source.onSharedPowerLifecycle(value=>{if(armed&&value.generation===3&&value.phase==='ready')f.emit('power.lifecycleChanged',fact(4,'suspended',3,{observedNotificationSequence:3}));});
   const second=f.source.onSharedPowerLifecycle(value=>values.push(value));
   try{
    values.length=0;armed=true;f.emit('power.lifecycleChanged',fact(3,'ready',2,{observedNotificationSequence:2}));
    assert.equal(values.at(-1).phase,'suspended','older Ready fanout must stop after reentrant suspend');
    assert.equal(values.length,1);assert.equal(f.state().generation,4);assert.equal(f.timers.size,1);
    f.emit('power.lifecycleChanged',fact(4,'ready',4,{observedNotificationSequence:3}));
    assert.equal(values.at(-1).phase,'ready');assert.equal(f.timers.size,0);
   }finally{first();second();f.stop();}
  });
  await test('lifecycle: metadata-only reentrancy still reaches every current subscriber',async()=>{
   const f=await boot(),values=[];let armed=false;
   const first=f.source.onSharedPowerLifecycle(value=>{if(armed&&value.generation===3){armed=false;f.emit('power.lifecycleChanged',{...value,publicationRevision:3});}});
   const second=f.source.onSharedPowerLifecycle(value=>values.push(value));
   try{
    values.length=0;armed=true;f.emit('power.lifecycleChanged',fact(3,'ready',2));
    assert.equal(values.length,1);assert.equal(values[0].generation,3);assert.equal(f.state().publicationRevision,3);assert.equal(f.timers.size,0);
   }finally{first();second();f.stop();}
  });
  await test('lifecycle: repeated complete and canceled cycles heal lost Ready without new power intent',async()=>{
   const f=await boot(fact(2,'ready',1,{observedNotificationSequence:0}));let revision=1,sequence=0;
   try{
    for(let cycle=0;cycle<20;cycle++){
     const generation=3+cycle;
     f.emit('power.lifecycleChanged',fact(generation,'suspending',++revision,{observedNotificationSequence:++sequence}));
     if(cycle%2===0)f.emit('power.lifecycleChanged',fact(generation,'suspended',++revision,{observedNotificationSequence:sequence}));
     f.emit('power.lifecycleChanged',fact(generation,'resuming',++revision,{observedNotificationSequence:++sequence}));
     f.emit('power.resumed',{});f.emit('power.suspending',{generation:generation-1});
     for(let i=0;i<50;i++)f.emit('window.focus');
     assert.equal(f.timers.size,1);await f.fire();
     await f.reply(fact(generation,'ready',++revision,{observedNotificationSequence:sequence,inputReady:false}));
     assert.equal(f.state().generation,generation);assert.equal(f.state().phase,'ready');assert.equal(f.timers.size,0);
    }
    assert.equal(f.calls,21);assert(f.commands.every(command=>command==='power.lifecycle'));
   }finally{f.stop();}
  });
  await test('lifecycle: truncation disposes pending read, retry, confirmation and receipt watermark',async()=>{
   const f=await boot(fact(10,'suspended',20,{observedNotificationSequence:100}));let confirmed=0;
   f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});await f.fire();
   const retired=f.pending.shift();f.stop();
   const values=[],off=f.source.onSharedPowerLifecycle(value=>values.push(value));await flush();
   try{
    retired.resolve(fact(99,'ready',999,{observedNotificationSequence:999}));await flush();assert.equal(values.length,0);assert.equal(confirmed,0);
    await f.reply(fact(2,'ready',1,{observedNotificationSequence:0}));
    assert.equal(values.at(-1).generation,2);assert.equal(f.timers.size,0);assert.equal(confirmed,0);
   }finally{off();f.stop();}
  });
  if(selection==='lifecycle')return {source:input,sha256:before,actualFactory:true,selection,cases:11,legacyCasesExecuted:0};
 }
 if(selection==='diagnostics'){
  await test('diagnostics: revision-only publication reaches only exact revision subscribers',async()=>{
   const f=await boot(fact(3,'ready',4));
   const ordinary=[],exact=[];
   const stopOrdinary=f.source.onSharedPowerLifecycle(value=>ordinary.push(value.publicationRevision));
   const stopExact=f.source.onSharedPowerLifecycle(value=>exact.push(value.publicationRevision),{observePublicationRevision:true});
   try{
    f.emit('power.lifecycleChanged',fact(3,'ready',5));
    f.emit('power.lifecycleChanged',fact(3,'ready',5));
    assert.deepEqual(ordinary,[4]);assert.deepEqual(exact,[4,5]);
    stopExact();f.emit('power.lifecycleChanged',fact(3,'ready',6));
    assert.deepEqual(ordinary,[4]);assert.deepEqual(exact,[4,5]);
    assert.equal(f.source.getSharedPowerLifecycle().publicationRevision,6);
   }finally{stopExact();stopOrdinary();f.stop();}
  });
  await test('diagnostics: inactive singleton and source stay inert; cached outcomes and stop remain honest',async()=>{
   const idle=module.exports.getSharedPowerLifecycleDiagnostics();assert.equal(idle.active,false);assert.equal(idle.counters.readStarted,0);
   let reads=0,listens=0,timers=0;
   const unused=create({read(){reads++;return Promise.resolve(null);},listen(){listens++;return()=>{};},clock:{setTimeout(){timers++;return 1;},clearTimeout(){timers--;}}});
   for(let i=0;i<100;i++)unused.getSharedPowerLifecycleDiagnostics();await flush();
   assert.equal(reads+listens+timers,0,'inactive getter must not acquire resources');
   const f=fixture();await flush();
   const inspect=()=>{const calls=f.calls,subscriptions=[...f.handlers.values()].reduce((n,s)=>n+s.size,0),scheduled=f.timers.size;
    const d=f.source.getSharedPowerLifecycleDiagnostics();
    assert.equal(f.calls,calls,'diagnostics getter must not trigger read');assert.equal(f.timers.size,scheduled,'diagnostics getter must not schedule timer');
    assert.equal([...f.handlers.values()].reduce((n,s)=>n+s.size,0),subscriptions,'diagnostics getter must not subscribe');return d;};
   try{
    let d=inspect();assert.equal(d.read.inFlight,true);assert.equal(d.counters.readStarted,1);assert.equal(d.lastObservation.source,'read');
    const stable=JSON.stringify(d);for(let i=0;i<100;i++)assert.equal(JSON.stringify(inspect()),stable);await flush();assert.equal(f.calls,1);
    assert.deepEqual(Object.keys(d).sort(),['schemaVersion','source','active','lifetimeEpoch','subscriberCount','snapshot','read','counters','lastObservation'].sort());
    assert.equal(d.schemaVersion,1);assert.equal(d.subscriberCount,1);assert.equal(d.snapshot,null);
    await f.reply({known:false,publicationRevision:2});d=inspect();assert.equal(d.counters.readUnknown,1);assert.equal(d.lastObservation.outcome,'unknown');assert.equal(d.read.retryTimerActive,true);
    await f.fire();await f.reply(fact(2,'ready',1));d=inspect();assert.equal(d.counters.readStale,1);assert.equal(d.lastObservation.outcome,'stale');assert.equal(d.snapshot,null);
    await f.fire();await f.fail();d=inspect();assert.equal(d.counters.readFailed,1);assert.equal(d.lastObservation.outcome,'failed');
    f.emit('power.lifecycleChanged',fact(3,'resuming',3));d=inspect();assert.equal(d.counters.authorityEvents,1);assert.equal(d.lastObservation.source,'authority-event');assert.equal(d.snapshot.phase,'resuming');
    let confirmed=0;f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});assert.equal(inspect().read.pendingReadyConfirmations,1);
    await f.fire();await f.reply(fact(3,'ready',4,{game:'PRIVATE_GAME',account:'PRIVATE_ACCOUNT'}));d=inspect();
    assert.equal(confirmed,1);assert.equal(d.counters.confirmationDelivered,1);assert.equal(d.counters.readKnown,1);assert.equal(d.read.demand,false);assert.equal(d.read.retryTimerActive,false);assert.equal(d.read.pendingReadyConfirmations,0);
    assert.equal(d.lastObservation.source,'confirmation');assert.equal(d.lastObservation.outcome,'confirmed');assert.equal(d.lastObservation.generation,3);assert.equal(d.lastObservation.publicationRevision,4);
    assert(JSON.stringify(d).length<4096);assert(!JSON.stringify(d).includes('PRIVATE_'));
    d.snapshot.phase='suspended';d.counters.readKnown=999;d.read.demand=true;d.lastObservation.outcome='forged';d=inspect();assert.equal(d.snapshot.phase,'ready');assert.equal(d.counters.readKnown,1);assert.equal(d.read.demand,false);assert.equal(d.lastObservation.outcome,'confirmed');
    f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});await flush();const held=f.pending.shift(),counts=JSON.stringify(inspect().counters),epoch=d.lifetimeEpoch;
    f.stop();d=inspect();assert.equal(d.active,false);assert.equal(d.lifetimeEpoch,epoch+1);assert.equal(d.snapshot,null);assert.equal(d.read.inFlight,false);assert.equal(d.read.demand,false);assert.equal(d.read.pendingReadyConfirmations,0);assert.equal(d.lastObservation.outcome,'stopped');
    held.resolve(fact(99,'ready',99));await flush();assert.equal(JSON.stringify(inspect().counters),counts);assert.equal(confirmed,1);
   }finally{f.stop();}
  });
  await test('diagnostics: actual Settings export passes cached schema through its one existing invoke',async()=>{
   const settings=fs.readFileSync(path.join(root,'src/views/SettingsView.vue'),'utf8');
   assert.match(settings,/import \{ captureSharedPowerPublicationPermit, getSharedPowerLifecycleDiagnostics, requestSharedPowerLifecycleReconcile \} from '@\/bridge\/powerLifecycleState'/);
   const body=settings.match(/^async function exportAllLogs\(event: MouseEvent\): Promise<void> \{[\s\S]*?^\}/m)?.[0];assert(body,'actual Settings export function');
   const compiled=await build({stdin:{contents:body+'\nexport {exportAllLogs};',loader:'ts'},write:false,platform:'node',format:'cjs'});
   const calls=[],replies=[],feedback=[],m={exports:{}},reply={ok:true,path:'R:/inert.zip',count:1};
   const target={},event={currentTarget:target},origin={};
   const context={module:m,exports:m.exports,detailLogBusy:{value:false},detailMaintenanceBusy:{value:false},detailLogStatus:{value:''},performance:{now:()=>100},
    settingsActive:{value:true},settingsSection:{value:'diagnostics'},settingsFeedbackEpoch:1,
    captureKeyFeedbackPopupActivation:actual=>{assert.equal(actual,event);return origin;},sendKeyFeedback:(...args)=>feedback.push(args),
    tdpDiagnosticDeliveryFailures:()=>0,frontendDiagnosticDeliveryFailures:()=>0,
    tdpDiagnosticDeliveryEvidence:()=>null,frontendDiagnosticDeliveryEvidence:()=>null,takeOrdinaryExportReplyEvidence:()=>null,
    detailGateReadEvidence:()=>({lastRead:'not-observed',display:'unconfirmed',needsPair:false}),getRendererFanWritesEvidence:()=>null,getRendererFanGateReadEvidence:()=> 'not-observed',getRendererFanGateEvidence:()=>({enabled:false,observed:false}),getBootModeStartupEvidence:()=>null,
    rememberOrdinaryExportReply:(...args)=>replies.push(args),
    captureSharedPowerPublicationPermit:()=>({wire:{powerScope:[1,2,3],powerPublicationRevision:4}}),
    getSharedPowerLifecycleDiagnostics:module.exports.getSharedPowerLifecycleDiagnostics,invoke:async(...args)=>{calls.push(args);assert.equal(args[0],'logs.exportAll');return reply;}};
   vm.runInNewContext(compiled.outputFiles[0].text,context);await m.exports.exportAllLogs(event);
   assert.equal(calls.length,1,context.detailLogStatus.value);
   assert.deepEqual(calls[0][1].powerScope,[1,2,3]);assert.equal(calls[0][1].powerPublicationRevision,4);
   assert.equal(calls[0][1].rendererFanGateReadV1,'not-observed');
   assert.equal(calls[0][1].sharedPowerLifecycleDiagnostics.schemaVersion,1);assert.equal(calls[0][1].sharedPowerLifecycleDiagnostics.active,false);assert.equal(calls[0][1].sharedPowerLifecycleDiagnostics.counters.readStarted,0);
   assert.deepEqual(replies,[[reply,0]]);assert.deepEqual(feedback,[['DefaultOk',target,origin]]);
   assert(context.detailLogStatus.value.includes(reply.path));assert.equal(context.detailLogBusy.value,false);
  });
  return {source:input,sha256:before,actualFactory:true,selection,cases:3,oldCasesExecuted:0};
 }
 if(selection==='ready-admission'){
  await test('ready admission: diagnostic Ready waits for both public gates and accepts inputReady=false',async()=>{
   for(const flags of [{hardwareWritesAllowed:false,notificationPending:false},{hardwareWritesAllowed:true,notificationPending:true},{hardwareWritesAllowed:false,notificationPending:true}]){
    const blocked=fact(8,'ready',10,{inputReady:false,...flags}),f=await boot(blocked);let confirmed=0;
    try{
     f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});
     for(const delay of [1000,2000,5000,15000,30000,30000]){
      assert.equal(f.timers.size,1,'non-admitted Ready must retain exactly one retry');
      const calls=f.calls;for(let i=0;i<100;i++)f.emit('window.focus');await flush();assert.equal(f.calls,calls);
      assert.equal(await f.fire(),delay);const reading=f.calls;
      for(let i=0;i<100;i++)f.emit('window.focus');await flush();await f.reply(blocked);
      assert.equal(f.calls,reading);assert.equal(confirmed,0,'non-admitted Ready must not confirm');
     }
     await f.fire();await f.reply({...blocked,publicationRevision:11,hardwareWritesAllowed:true,notificationPending:false});
     assert.equal(confirmed,1);assert.equal(f.timers.size,0,'admitted Ready stops retry without a controller');
     assert.equal(f.state().inputReady,false);assert(f.commands.every(command=>command==='power.lifecycle'));
    }finally{f.stop();}
   }
  });
  return {source:input,sha256:before,actualFactory:true,selection,cases:1,oldSixExecuted:0,oldTwoNegativesExecuted:0};
 }
 if(selection==='hardening'){
  await test('hardening: known nonReady retains one capped read-only retry until lost final Ready is read',async()=>{
   for(const phase of ['suspending','suspended','resuming']){
    const f=await boot(fact(3,phase,1));
    try{
     for(const delay of [1000,2000,5000,15000,30000,30000]){
      assert.equal(f.timers.size,1,'known nonReady must retain exactly one retry');
      const calls=f.calls;for(let i=0;i<100;i++)f.emit('window.focus');await flush();
      assert.equal(f.calls,calls,'focus cannot bypass the owned delay');
      assert.equal(await f.fire(),delay);const started=f.calls;
      for(let i=0;i<100;i++)f.emit('window.focus');await flush();
      await f.reply(fact(3,phase,1));assert.equal(f.calls,started,'accepted nonReady cannot spend in-flight hints as immediate reads');
     }
     await f.fire();await f.reply(fact(3,'ready',2));
     assert.equal(f.state().phase,'ready');assert.equal(f.timers.size,0,'healthy Ready stops polling');
     assert(f.commands.every(command=>command==='power.lifecycle'));
    }finally{f.stop();}
   }
  });
  await test('hardening: confirmation excludes cache and a read started before its request',async()=>{
   const f=await boot();let confirmed=0;const seen=f.seen.length;
   try{
    f.source.requestSharedPowerLifecycleReconcile('old-read');await flush();
    f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});
    assert.equal(confirmed,0);await f.reply(fact());assert.equal(confirmed,0,'old read cannot confirm a newer request');
    await f.reply(fact());assert.equal(confirmed,1);assert.equal(f.timers.size,0);
    assert.equal(f.seen.length,seen,'confirmation is not business replay');
   }finally{f.stop();}
  });
  await test('hardening: unknown, stale and superseded replies cannot confirm; cancellation owns lifetime',async()=>{
   const f=await boot();let confirmed=0;
   try{
    const cancel=f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});await flush();
    await f.fail();assert.equal(confirmed,0);await f.fire();
    await f.reply({known:false,publicationRevision:2});assert.equal(confirmed,0);
    await f.fire();await f.reply(fact(2,'ready',1));assert.equal(confirmed,0);
    await f.fire();f.emit('power.lifecycleChanged',fact(3,'resuming',3));await f.reply(fact(2,'ready',2));assert.equal(confirmed,0);
    cancel();await f.fire();await f.reply(fact(3,'ready',4));assert.equal(confirmed,0);assert.equal(f.timers.size,0);
    f.source.requestSharedPowerLifecycleReadyConfirmation(()=>{confirmed++;});await flush();
    const held=f.pending.shift();f.stop();const off=f.source.onSharedPowerLifecycle(()=>{});await flush();
    held.resolve(fact(99,'ready',99));await flush();assert.equal(confirmed,0);
    await f.reply(fact(4,'ready',5));assert.equal(confirmed,0);off();
   }finally{f.stop();}
  });
  return {source:input,sha256:before,actualFactory:true,selection,cases:3,legacyCasesExecuted:0};
 }
 await test('shared power: twenty subscribers own one reader and one set of listeners',async()=>{
  const f=fixture(),extra=[];for(let i=0;i<19;++i)extra.push(f.source.onSharedPowerLifecycle(()=>{}));
  await flush();assert.equal(f.calls,1);assert([...f.handlers.values()].every(s=>s.size===1));
  await f.reply(fact(2,'ready',1,{inputReady:false}));assert.equal(f.state().phase,'ready');assert.equal(f.state().inputReady,false);
  extra.forEach(off=>off());f.stop();assert(f.commands.every(c=>c==='power.lifecycle'));
 });
 await test('shared power: late same-generation suspend cannot relock committed Ready',async()=>{
  const f=await boot();f.emit('power.suspending',{generation:2});await flush();
  assert.equal(f.state().phase,'ready');await f.reply(fact());assert.equal(f.state().phase,'ready');f.stop();
 });
 await test('shared power: publication metadata changes do not replay business observers',async()=>{
  const f=await boot(),count=f.seen.length;
  for(let revision=2;revision<202;++revision)f.emit('power.lifecycleChanged',fact(2,'ready',revision,{observedNotificationSequence:revision}));
  await flush();assert.equal(f.seen.length,count);assert.equal(f.state().publicationRevision,201);assert.equal(f.calls,1);assert.equal(f.timers.size,0);f.stop();
 });
 await test('shared power: current common Ready repairs a lost resume in the SAME generation',async()=>{
  const f=await boot(fact(3,'suspended',1));f.emit('window.focus');await flush();await f.fire();await f.reply(fact(3,'ready',2));
  assert.equal(f.state().generation,3);assert.equal(f.state().phase,'ready');f.stop();
 });
 await test('shared power: fresh native facts may correct same-generation terminal bookkeeping',async()=>{
  const f=await boot(fact(4));f.emit('window.focus');await flush();await f.reply(fact(4,'suspended',2));
  assert.equal(f.state().phase,'suspended');f.emit('power.lifecycleChanged',fact(4,'ready',3));assert.equal(f.state().phase,'ready');f.stop();
 });
 await test('shared power: a held old reply cannot release a newer accepted sleep',async()=>{
  const f=await boot();f.emit('window.focus');await flush();
  f.emit('power.lifecycleChanged',fact(3,'suspending',2));await f.reply(fact(2,'ready',1));
  assert.equal(f.state().generation,3);assert.equal(f.state().phase,'suspending');f.stop();
 });
 await test('shared power: older publication and older generation cannot poison the watermark',async()=>{
  const f=await boot(fact(4,'ready',10));f.emit('power.lifecycleChanged',fact(4,'suspended',9));
  f.emit('power.lifecycleChanged',fact(3,'ready',999));assert.equal(f.state().phase,'ready');assert.equal(f.state().publicationRevision,10);
  f.emit('power.lifecycleChanged',fact(5,'suspending',11));assert.equal(f.state().generation,5);f.stop();
 });
 await test('shared power: explicit unknown is not Ready and one retry survives focus storms',async()=>{
  const f=await boot();f.emit('window.focus');await flush();await f.reply({known:false,reason:'power-context-changing',publicationRevision:2});
  assert.equal(f.state().known,false);assert.equal(f.state().inputReady,false);assert.equal(f.timers.size,1);
  const calls=f.calls;for(let i=0;i<1000;++i)f.emit('window.focus');await flush();assert.equal(f.calls,calls);assert.equal(f.timers.size,1);
  assert.equal(await f.fire(),1000);await f.reply(fact(2,'ready',3));assert.equal(f.state().known,true);assert.equal(f.timers.size,0);f.stop();
 });
 await test('shared power: read-only failure observation continues at capped backoff, then heals',async()=>{
  const f=fixture();await flush();const delays=[];
  for(let i=0;i<7;++i){await f.fail();assert.equal(f.timers.size,1);delays.push(await f.fire());}
  assert.deepEqual(delays,[1000,2000,5000,15000,30000,30000,30000]);
  await f.reply(fact(7));assert.equal(f.state().phase,'ready');assert.equal(f.timers.size,0);f.stop();
 });
 await test('shared power: failed in-flight read cannot spend a storm as immediate retries',async()=>{
  const f=fixture();await flush();for(let i=0;i<1000;++i)f.source.requestSharedPowerLifecycleReconcile('repeat-demand');
  await f.fail();assert.equal(f.calls,1);assert.equal(f.timers.size,1);await flush();assert.equal(f.calls,1);f.stop();
 });
 await test('shared power: successful demand storms have only one coalesced successor',async()=>{
  const f=fixture();await flush();for(let i=0;i<1000;++i)f.source.requestSharedPowerLifecycleReconcile('same-read');
  await f.reply(fact());assert.equal(f.calls,2);await f.reply(fact());assert.equal(f.calls,2);assert.equal(f.timers.size,0);f.stop();
 });
 await test('shared power: untagged compatibility notifications cannot invent current Ready',async()=>{
  const f=await boot(fact(2,'suspended',1));f.emit('power.resumed',{});await flush();
  assert.equal(f.state().phase,'suspended');await f.fire();await f.reply(fact(2,'suspended',1));assert.equal(f.state().phase,'suspended');f.stop();
 });
 await test('shared power: disposal retires old reads and the next subscription has a new epoch',async()=>{
  const f=fixture();await flush();const old=f.pending.shift();f.stop();const next=[];
  const off=f.source.onSharedPowerLifecycle(s=>next.push(structuredClone(s)));await flush();old.resolve(fact(99));await flush();assert.equal(next.length,0);
  await f.reply(fact(2));assert.equal(next.at(-1).generation,2);off();assert.equal(f.timers.size,0);assert([...f.handlers.values()].every(s=>s.size===0));
 });
 await test('shared power: a throwing subscriber cannot block other clients or mutate cached facts',async()=>{
  const f=await boot();const values=[];const a=f.source.onSharedPowerLifecycle(s=>{s.phase='suspended';throw Error('inert consumer');});
  const b=f.source.onSharedPowerLifecycle(s=>values.push(s));assert.equal(f.state().phase,'ready');assert.equal(values.at(-1).phase,'ready');
  a();b();f.stop();
 });
 assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,input))).digest('hex'),before,'Shared power source changed during tests');
 return {source:input,sha256:before,actualFactory:true,osPowerOrDevices:false,injectedPorts:'read-only Native facts, event delivery, logical clock; singleton IPC inactive'};
}
