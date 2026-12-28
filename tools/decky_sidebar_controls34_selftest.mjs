import vm from 'node:vm';import {createRequire} from 'node:module';
// Exact client -> relay -> host -> fan/global adapters. External IO is memory only.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {root,task,writeValidation} from './fixtures/decky_task_paths.mjs';import {load,seed} from './fixtures/decky_game_memory_store.mjs';import {createMirrorHostFixture} from './fixtures/decky_mirror_host_fixture.mjs';
const {MirrorClient}=load(fs.readFileSync(path.join(root,'decky-plugin/src/mirrorClient.ts'),'utf8'),{'./steamRunningContext':load(fs.readFileSync(path.join(root,'decky-plugin/src/steamRunningContext.ts'),'utf8')),'../../src/bridge/gameSteamContextModel':load(fs.readFileSync(path.join(root,'src/bridge/gameSteamContextModel.ts'),'utf8'))});
const flush=async()=>{for(let i=0;i<300;i++)await Promise.resolve();};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const frameOnly=process.argv.includes('--frame-only'),audioOnly=process.argv.includes('--audio-only');
const selectedCaseIndex=process.argv.indexOf('--case');
const selectedCase=selectedCaseIndex<0?null:process.argv[selectedCaseIndex+1];
if(selectedCaseIndex>=0)assert(selectedCase&&!frameOnly&&!audioOnly,'Pass one exact Controls34 case');
const results=[];async function check(name,run){if(selectedCase&&selectedCase!==name)return;if(frameOnly && !/^(frame\.setField|96 FPS|Stale frame)/.test(name) || audioOnly && !/FxSound/i.test(name))return;await run();results.push(name);}
async function fixture(options={}){
 const start=deferred(),apply=deferred(),calls=[],fan={active:false,preset:'balanced'},timers=new Map();let counter=0,now=0,host;
 const runId='f'.repeat(32),peer={connection:'1',runId};
 const listeners=new Map(),socket={sent:[],addEventListener:(name,fn)=>listeners.set(name,fn),emit:(name,value)=>listeners.get(name)?.({data:typeof value==='string'?value:JSON.stringify(value)}),send:text=>{const request=JSON.parse(text);socket.sent.push(request);host.emit('deckySidebar.mirrorRequest',{...peer,request});},close:()=>{listeners.get('close')?.();host?.emit('deckySidebar.mirrorPeer',{...peer,connected:false});}};
 const life={controlReady:false,state:'starting',hasControlIntent:false,recoveryActive:false,start:async()=>{calls.push('start');return start.promise;},apply:async()=>{calls.push('apply');life.hasControlIntent=true;await apply.promise;life.state='ready';life.controlReady=true;return {state:'Ready'};},applyPreset:async()=>{calls.push('preset');life.hasControlIntent=true;life.state='ready';life.controlReady=true;return {state:'Ready'};},disable:async()=>{calls.push('disable');await options.disableWait;life.hasControlIntent=false;life.controlReady=false;life.state='awaiting-control';return {state:'AwaitingControl'};}};
 const feature={FAN_IMPORT_ENABLED:true,FAN_FORCE_PREVIEW:false,fanFeatureEnabled:{value:true},fanControlActive:{get value(){return fan.active;}},getFanFeatureSettings:()=>({preset:fan.preset}),getFanPresetCurve:()=>[{tempC:0,dutyPercent:0},{tempC:100,dutyPercent:90}],saveFanCurve:async(_,preset)=>{fan.preset=preset;},setFanControlActive:value=>{fan.active=value;},setFanNavigationDuty:()=>{},recordFanHandshake:async()=>{}};
 host=await createMirrorHostFixture({scopedAudioPower:options.scopedAudioPower,initial:options.initial??{version:1,entries:{},rtss:{}},readHooks:options.readHooks??{},fanOwner:{lifecycle:life,featureBindings:feature,close:async()=>{}},invoke:async(command,args)=>{if(command==='deckySidebar.mirrorAttach')return {connected:false};if(command==='deckySidebar.mirrorReply'){socket.emit('message',args.message);return true;}if(command==='input.shortcutRuntime.clear'){host.counts.shortcutClears=(host.counts.shortcutClears||0)+1;return options.clearReply??true;}throw Error('Unmocked IO '+command);}});
 if(!options.withGame)host.state.game=null;host.state.input.gyroMotion={enabled:false,preset:'fps'};options.setup?.(host);host.ready();
 const client=new MirrorClient({bootstrap:()=>({runId,endpoint:'ws://127.0.0.1:12345/mirror',token:'INERT-TEST-ONLY'}),socket:()=>socket,clientId:'controls34',schedule:(action,delay)=>{timers.set(++counter,{action,due:now+delay});return counter;},cancel:id=>timers.delete(id)});
 client.setVisible(true);socket.emit('open');await flush();
 const advance=async ms=>{now+=ms;for(const[id,t]of[...timers])if(t.due<=now){timers.delete(id);t.action();}await flush();};
 return {host,client,socket,start,apply,life,fan,calls,timers,advance,stop:()=>{client.dispose();host.stop();}};
}
await check('slow fan ON returns real accepted intent, cancels 4s client deadline and publishes pending snapshot without blocking other controls',async()=>{const f=await fixture();const on=f.client.mutate('fan.setEnabled',{enabled:true},f.client.snapshot().snapshot);await flush();const r=await on;assert.equal(r.pending,true);assert.equal(r.applied,false);assert.equal(f.client.snapshot().busy,false);assert.equal(f.client.snapshot().snapshot.fan.enabled,true);assert.equal(f.client.snapshot().snapshot.fan.pending,true);assert.equal(f.client.snapshot().snapshot.fan.supported,false);assert.equal(f.timers.size,0);await f.advance(60000);assert.equal(f.client.snapshot().snapshot.fan.enabled,true);assert.equal(f.calls.filter(c=>c==='start').length,1);assert.equal(f.client.snapshot().connected,true);
 const gyro=f.client.mutate('global.setField',{field:'gyroEnabled',value:'on'},f.client.snapshot().snapshot);await flush();await gyro;assert.equal(f.host.state.input.gyroMotion.enabled,true);assert.equal(f.client.snapshot().snapshot.fan.enabled,true);assert.equal(f.client.snapshot().busy,false);
 f.start.resolve({allowed:true,writeReady:false});await flush();assert.equal(f.client.snapshot().snapshot.fan.pending,true);f.apply.resolve({});await flush();assert.equal(f.client.snapshot().snapshot.fan.pending,false);assert.equal(f.client.snapshot().snapshot.fan.supported,true);assert.equal(f.client.snapshot().snapshot.fan.enabled,true);assert.deepEqual(f.calls,['start','apply']);f.stop();});
await check('pending fan preset remains an interactive save, not a second startup',async()=>{const f=await fixture();const on=f.client.mutate('fan.setEnabled',{enabled:true});await flush();await on;const save=f.client.mutate('fan.setPreset',{preset:'soft'},f.client.snapshot().snapshot);await flush();await save;assert.equal(f.fan.preset,'soft');assert.equal(f.host.counts.fanSaves,1);f.start.resolve({allowed:true,writeReady:false});await flush();assert.deepEqual(f.calls,['start','preset']);assert.equal(f.client.snapshot().snapshot.fan.pending,false);f.stop();});
await check('client explicit OFF cancels pending original startup and ignores its late confirmation',async()=>{const f=await fixture();const on=f.client.mutate('fan.setEnabled',{enabled:true});await flush();await on;const off=f.client.mutate('fan.setEnabled',{enabled:false},f.client.snapshot().snapshot);await flush();await off;f.start.resolve({allowed:true,writeReady:true});await flush();assert.equal(f.fan.active,false);assert.equal(f.client.snapshot().snapshot.fan.enabled,false);assert.deepEqual(f.calls,['start','disable']);f.stop();});

await check('slow OEM release also frees the client and keeps explicit OFF without claiming hardware release',async()=>{const release=deferred(),f=await fixture({disableWait:release.promise});const on=f.client.mutate('fan.setEnabled',{enabled:true});await flush();await on;f.start.resolve({allowed:true,writeReady:true});f.apply.resolve({});await flush();const off=f.client.mutate('fan.setEnabled',{enabled:false},f.client.snapshot().snapshot);await flush();const r=await off;assert.equal(r.pending,true);assert.equal(r.applied,false);assert.equal(f.client.snapshot().busy,false);assert.equal(f.client.snapshot().snapshot.fan.enabled,false);assert.equal(f.life.hasControlIntent,true);await f.advance(60000);assert.equal(f.client.snapshot().snapshot.fan.enabled,false);assert.equal(f.timers.size,0);release.resolve();await flush();assert.equal(f.life.hasControlIntent,false);assert.equal(f.client.snapshot().snapshot.fan.enabled,false);f.stop();});
await check('all four global preset IDs use the original CAS and keep game entries untouched',async()=>{const f=await fixture();const on=f.client.mutate('global.setField',{field:'gyroEnabled',value:'on'});await flush();await on;for(const preset of ['racing','custom','steam','fps']){const p=f.client.mutate('global.setField',{field:'gyroPreset',value:preset},f.client.snapshot().snapshot);await flush();await p;assert.equal(f.host.state.input.gyroMotion.preset,preset);}assert.equal(f.host.counts.saves,0);assert.equal(f.host.counts.inputSaves,5);assert.deepEqual(f.host.memory.raw().entries,{});assert.equal(f.host.state.input.outputTarget.persona,'steamdeck');f.stop();});
await check('four-position cold choice saves the selected preset before one original startup',async()=>{const f=await fixture();const p=f.client.mutate('fan.setChoice',{choice:'soft'},f.client.snapshot().snapshot);await flush();const r=await p;assert.equal(r.saved,true);assert.equal(r.pending,true);assert.equal(f.fan.preset,'soft');assert.equal(f.host.counts.fanSaves,1);assert.equal(f.client.snapshot().busy,false);assert.deepEqual(f.calls,['start']);f.start.resolve({allowed:true,writeReady:false});f.apply.resolve({});await flush();assert.equal(f.client.snapshot().snapshot.fan.preset,'soft');assert.equal(f.client.snapshot().snapshot.fan.pending,false);f.stop();});
await check('four-position pending choice changes preset without a second startup',async()=>{const f=await fixture();let p=f.client.mutate('fan.setChoice',{choice:'soft'});await flush();await p;p=f.client.mutate('fan.setChoice',{choice:'aggressive'},f.client.snapshot().snapshot);await flush();const r=await p;assert.equal(r.pending,true);assert.equal(f.fan.preset,'aggressive');assert.equal(f.host.counts.fanSaves,2);assert.deepEqual(f.calls,['start']);f.start.resolve({allowed:true,writeReady:false});await flush();assert.deepEqual(f.calls,['start','preset']);assert.equal(f.client.snapshot().snapshot.fan.preset,'aggressive');f.stop();});
await check('four-position OFF cancels a slow startup and its late confirmation',async()=>{const f=await fixture();let p=f.client.mutate('fan.setChoice',{choice:'soft'});await flush();await p;p=f.client.mutate('fan.setChoice',{choice:'off'},f.client.snapshot().snapshot);await flush();await p;f.start.resolve({allowed:true,writeReady:true});await flush();assert.equal(f.fan.active,false);assert.deepEqual(f.calls,['start','disable']);assert.equal(f.client.snapshot().snapshot.fan.enabled,false);f.stop();});
await check('malformed combined fan choices are rejected before saving or starting an owner',async()=>{const f=await fixture();for(const args of [{choice:'unknown'},{choice:'soft',enabled:true},{}]){const p=f.client.mutate('fan.setChoice',args,f.client.snapshot().snapshot);await flush();await assert.rejects(p);}assert.equal(f.host.counts.fanSaves,0);assert.deepEqual(f.calls,[]);f.stop();});
for(const command of ['performance.setControls','frame.setField','fan.setChoice'])await check(command+' crosses real client/relay/owner when unrelated monitor refresh races slider release',async()=>{
 const f=await fixture();try{
  const expected=f.client.snapshot().snapshot;f.host.state.monitor.enabled=!f.host.state.monitor.enabled;f.host.monitorChanged();
  const args=command==='performance.setControls'?{patch:{tdp:25}}:command==='frame.setField'?{field:'acFps',value:'90'}:{choice:'soft'};
  const sent=f.client.mutate(command,args,expected);await flush();await sent;await flush();
  assert.equal(f.client.snapshot().busy,false);assert.equal(f.socket.sent.filter(r=>r.command===command).length,1);
  if(command==='performance.setControls'){assert.equal(f.host.counts.performanceUpdates,1);assert.equal(f.client.snapshot().snapshot.performance.controls.find(c=>c.key==='tdp').value,25);}
  else if(command==='frame.setField'){assert.equal(f.host.counts.frameApplies,1);assert.equal(f.client.snapshot().snapshot.frames.pair.ac.fps,90);}
  else{assert.deepEqual(f.calls,['start']);assert.equal(f.fan.preset,'soft');assert.equal(f.client.snapshot().snapshot.fan.enabled,true);}
 }finally{f.stop();assert.equal(f.timers.size,0);}
});

for(const dedicated of [false,true])await check(`96 FPS in custom monitoring: ${dedicated?'dedicated':'global'} Decky edits dispatch through YMCC even if the file already matches`,async()=>{
 const initial=dedicated?seed():{version:1,entries:{},rtss:{}};
 if(dedicated)initial.rtss['game.exe']={enabled:true,acFps:96,acCeiling:120,acLastFps:96};
 let liveFps=144,fail=true;const entered=deferred(),finish=deferred(),dispatches=[];
 const f=await fixture({initial,withGame:true,readHooks:{frameApply:async request=>{
  dispatches.push({reloadAfterWake:request.reloadAfterWake,edit:request.edit&&{...request.edit}});
  if(fail){entered.resolve();await finish.promise;return false;}if(!request.current())return false;
  if(request.edit)liveFps=request.edit.fps;
  return true;
 }}});
 try{
  // Matching saved/disk value does not prove a live cap. The host receipt only
  // describes dispatch; the simulated live cap is separate fixture state.
  f.host.state.globalFrames.ac={fps:96,ceiling:120,lastFps:96};f.host.emit('test.frameRates',f.host.state.globalFrames);await flush();
  const before=f.client.snapshot().snapshot;assert.equal(before.frames.pair.ac.fps,96);
  assert.equal(before.frames.dedicated,dedicated);assert.equal(f.host.state.monitor.output,'ymcc');
  const args={field:'acFps',value:'96'},first=f.client.mutate('frame.setField',args,before);
  const observed=first.then(result=>({result}),error=>({error}));await flush();
  assert.equal(f.host.counts.frameApplies,1,'same saved value still requests one explicit dispatch');
  await entered.promise;await f.advance(5000);assert.equal(f.client.snapshot().busy,true,'do not abandon the receipt before bounded host work can finish');
  finish.resolve();await flush();const {result,error}=await observed;assert.ifError(error);
  assert.equal(result.saved,false);assert.equal(result.applied,false);assert.equal(result.pending,true);assert.match(f.client.snapshot().notice,/尚未确认/);
  assert.equal(liveFps,144);
  fail=false;const retry=f.client.mutate('frame.setField',args,f.client.snapshot().snapshot);await flush();
  const recovered=await retry;assert.equal(recovered.saved,false);assert.equal(recovered.applied,true);assert.equal(recovered.pending,false);
  assert.equal(liveFps,96);assert.deepEqual(dispatches,[1,2].map(()=>({reloadAfterWake:false,edit:{side:'ac',dedicated,fps:96}})));
  assert.equal(f.host.counts.globalFrameSaves,0);assert.equal(f.host.counts.saves,0);
  assert.equal(f.socket.sent.filter(r=>r.command==='frame.setField').length,2,'explicit retry only; no replay');
 }finally{finish.resolve();f.stop();assert.equal(f.timers.size,0);}
});

await check('Stale frame target cannot dispatch a saved edit to a new game',async()=>{
 let f;const hooks={frameCommit:async()=>{f.host.state.game={pid:999,path:'C:/Other.exe',name:'other.exe',processCreated:'new-birth'};f.host.gameChanged();}};
 f=await fixture({withGame:true,readHooks:hooks});try{
  const edit=f.client.mutate('frame.setField',{field:'acFps',value:'96'},f.client.snapshot().snapshot);await flush();const result=await edit;
  assert.equal(result.saved,true);assert.equal(result.applied,false);assert.equal(result.pending,true);
  assert.equal(f.host.counts.globalFrameSaves,1);assert.equal(f.host.counts.frameApplies,0);
 }finally{f.stop();assert.equal(f.timers.size,0);}
});

await check('held TDP slider sends once after release across unrelated owner refresh and reads its saved value back',async()=>{
 const f=await fixture(),{PerformanceIntentQueue}=load(fs.readFileSync(path.join(root,'decky-plugin/src/performanceIntentQueue.ts'),'utf8'));
 const current=()=>{const s=f.client.snapshot();return s.connected&&!s.busy&&s.snapshot?.ready?s.snapshot:null;};
 const queue=new PerformanceIntentQueue({current,confirmOnSnapshot:true,
  sameSource:(a,b)=>a.runId===b.runId&&a.generation===b.generation&&a.performance?.sourceRevision===b.performance?.sourceRevision,
  allowed:(patch,s)=>s.actions.performance===true,value:(key,s)=>s.performance.controls.find(c=>c.key===key)?.value,
  send:intent=>f.client.mutate('performance.setControls',{patch:intent.patch},intent.view),
  schedule:(action,delay)=>{const id=Symbol('slider');f.timers.set(id,{action,due:3000});return id;},cancel:id=>f.timers.delete(id)});
 const stop=f.client.subscribe(state=>queue.observe(state.connected&&state.snapshot?.ready?state.snapshot:null));
 try{
  queue.begin();queue.choose('tdp',25,current());
  assert.equal(f.socket.sent.filter(r=>r.command==='performance.setControls').length,0,'held slider never writes');
  queue.end();f.host.state.monitor.enabled=!f.host.state.monitor.enabled;f.host.monitorChanged();
  await f.advance(3000);await flush();
  assert.equal(f.socket.sent.filter(r=>r.command==='performance.setControls').length,1);
  assert.equal(f.host.counts.performanceUpdates,1);assert.equal(f.client.snapshot().snapshot.performance.controls.find(c=>c.key==='tdp').value,25);
  assert.equal(queue.snapshot(),null,'saved value readback clears the optimistic draft');
 }finally{stop();queue.dispose();f.stop();assert.equal(f.timers.size,0);}
});


await check('recognized-game global input travels through the actual client/host and input CAS without creating an EXE profile',async()=>{
 const f=await fixture({withGame:true});try{
  const snap=f.client.snapshot().snapshot;assert.equal(snap.game.fields.profile.value,'global');
  const result=f.client.mutate('game.setField',{field:'padPersona',value:'elite'},snap);await flush();assert.equal((await result).saved,true);await flush();
  assert.equal(f.host.counts.inputSaves,1);assert.equal(f.host.counts.saves,0);assert.equal(f.host.state.input.outputTarget.persona,'elite');
  assert.equal(f.client.snapshot().snapshot.game.fields.profile.value,'global');assert.equal(f.client.snapshot().snapshot.game.fields.padPersona.value,'elite');assert.equal(f.host.memory.view().entries['game.exe'],undefined);
 }finally{f.stop();assert.equal(f.timers.size,0);}
});
for(const [command,args,count]of [
 ['performance.setControls',{patch:{tdp:25}},'performanceUpdates'],
 ['frame.setField',{field:'acFps',value:'95'},'globalFrameSaves'],
])await check(command+' reaches the global owner once in a recognized game during an unrelated refresh',async()=>{
 const f=await fixture({withGame:true});try{
  const snap=f.client.snapshot().snapshot;f.host.state.monitor.enabled=!f.host.state.monitor.enabled;f.host.monitorChanged();
  const result=f.client.mutate(command,args,snap);await flush();assert.equal((await result).saved,true);await flush();
  assert.equal(f.host.counts[count],1);assert.equal(f.host.counts.saves,0);assert.equal(f.host.memory.view().entries['game.exe'],undefined);
  assert.equal(f.client.snapshot().snapshot.game.fields.profile.value,'global');
  if(command==='frame.setField')assert.equal(f.client.snapshot().snapshot.frames.pair.ac.fps,95);
  else assert.equal(f.client.snapshot().snapshot.performance.controls.find(c=>c.key==='tdp').value,25);
 }finally{f.stop();assert.equal(f.timers.size,0);}
});


for (const dedicated of [false, true]) await check(`reverse controller result uses one global input CAS and one native dispatch (dedicated profile: ${dedicated})`, async () => {
 const initial = seed();
 if (!dedicated) delete initial.entries['game.exe'];
 const f = await fixture({withGame:true, initial});
 try {
  const before = structuredClone(f.host.memory.view());
  const operation = f.client.mutate('game.setField', {field:'padPersona', value:'elite'}, f.client.snapshot().snapshot);
  await flush();
  const result = await operation;
  await flush();
  assert.equal(result.saved, true);
  assert.equal(result.applied, false);
  assert.equal(result.pending, true);
  assert.equal(f.host.counts.shortcutClears, 1);
  assert.equal(f.host.counts.saves, 0);
  assert.equal(f.host.counts.inputSaves, 1);
  assert.equal(f.host.state.input.outputTarget.persona, 'elite');
  assert.deepEqual(structuredClone(f.host.memory.view()), before);
  assert.equal(f.client.snapshot().snapshot.game.fields.padPersona.value, 'elite');
  const packet = f.socket.sent.findLast(r => r.command === 'game.setField');
  f.host.emit('deckySidebar.mirrorRequest', {connection:'1', runId:packet.runId, request:packet});
  await flush();
  assert.equal(f.host.counts.shortcutClears, 1);
  assert.equal(f.host.counts.saves, 0);
  assert.equal(f.host.counts.inputSaves, 1);
 } finally {
  f.stop();
  assert.equal(f.timers.size, 0);
 }
});
await check('dedicated game input remains saved without dispatch when its Ready publication is replaced after commit', async () => {
 let f;
 const initial = seed();
 Object.assign(initial.entries['game.exe'], {padPersona:'elite', gyroOverride:'off', gyroPreset:'fps'});
 f = await fixture({withGame:true, initial, scopedAudioPower:true, readHooks:{inputCommit:() => {
  f.host.state.power.publicationRevision++;
 }}});
 try {
  const before = structuredClone(f.host.memory.view());
  const operation = f.client.mutate('game.setField', {field:'padPersona', value:'elite'}, f.client.snapshot().snapshot);
  await flush();
  const result = await operation;
  await flush();
  assert.equal(result.saved, true);
  assert.equal(result.pending, true);
  assert.equal(result.applied, false);
  assert.equal(f.host.counts.shortcutClears ?? 0, 0);
  assert.equal(f.host.counts.saves, 0);
  assert.equal(f.host.counts.inputSaves, 1);
  assert.equal(f.host.state.input.outputTarget.persona, 'elite');
  assert.deepEqual(structuredClone(f.host.memory.view()), before);
  assert.equal(f.socket.sent.filter(r => r.command === 'game.setField').length, 1);
 } finally {
  f.stop();
  assert.equal(f.timers.size, 0);
 }
});
await check('actual client receives saved-pending when its own committed input starts native protection, without a resend',async()=>{
 let f;const hooks={inputCommit:async()=>{f.host.setControllerFrame({virtualOutput:{state:'starting',requestedPersona:'elite',startProtection:{locked:true,requestId:81,phase:'pending',persona:'elite',remainingMs:30000,elapsedMs:0,maxMs:30000,settleMs:10000}}});f.host.emit('gamepad.state',f.host.state.gamepadState);}};
 f=await fixture({readHooks:hooks});try{
  const p=f.client.mutate('global.setField',{field:'padPersona',value:'elite'},f.client.snapshot().snapshot);await flush();const result=await p;await flush();
  assert.equal(result.saved,true);assert.equal(result.applied,false);assert.equal(result.pending,true);assert.equal(f.client.snapshot().busy,false);assert.equal(f.client.snapshot().snapshot.virtualController.locked,true);assert.equal(f.host.counts.inputSaves,1);assert.equal(f.socket.sent.filter(r=>r.command==='global.setField').length,1);
 }finally{f.stop();assert.equal(f.timers.size,0);assert.equal(f.host.controllerTimerCount(),0);}
});
await check('target change after a completed save preserves saved truth and cannot dispatch a runtime command into the new game',async()=>{
 let f;const hooks={inputCommit:async()=>{f.host.state.game={pid:999,path:'C:/Other.exe',name:'other.exe',processCreated:'new-birth'};f.host.gameChanged();}};
 f=await fixture({readHooks:hooks});try{
  const p=f.client.mutate('global.setField',{field:'padPersona',value:'elite'},f.client.snapshot().snapshot);await flush();const result=await p;
  assert.equal(result.saved,true);assert.equal(result.applied,false);assert.equal(result.pending,true);assert.equal(f.host.counts.inputSaves,1);assert.equal(f.host.counts.shortcutClears??0,0);assert.equal(f.host.memory.view().entries['other.exe'],undefined);
 }finally{f.stop();assert.equal(f.timers.size,0);}
});

await check('FxSound toggle reaches production client relay host owner and preserves game profile',async()=>{
 // Display subscribers cannot turn a successful original native receipt into
 // an operation failure, or stop the next subscriber from seeing new facts.
 const {FxSoundOwner}=load(fs.readFileSync(path.join(root,'src/bridge/fxSound.ts'),'utf8'),{'./powerLifecycleState':{captureSharedPowerPublicationPermit:()=>null},'./ipc':{invoke:()=>{throw Error('Use only the explicit original audio port');}}});
 const timers=new Map();let timerId=0,reads=0,writes=0,badCalls=0,goodCalls=0,failRead=false;
 let current={known:true,installed:true,running:false,enabled:false,selected:true,preset:'inert',output:'inert',reason:''},lastReceipt;
 const owner=new FxSoundOwner({read:async()=>{reads++;if(failRead)throw Error('inert audio read unavailable');return structuredClone(current);},set:async enabled=>{writes++;current={...current,running:enabled,enabled};return lastReceipt={ok:true,copied:false,reused:false,repaired:false,reason:'inert original native receipt',state:structuredClone(current)};}},(fn,delay)=>{const id=++timerId;timers.set(id,{fn,delay});return id;},id=>timers.delete(id));
 await owner.read();const bad=owner.retain(()=>{badCalls++;throw Error('inert display listener failed');}),good=owner.retain(()=>{goodCalls++;});
 try{
  await flush();let result,error=null;try{result=await owner.setEnabled(true);}catch(e){error=String(e);}
  console.log(JSON.stringify({audioObserverReceipt:{error,writes,badCalls,goodCalls}}));
  assert.equal(error,null,'A successful audio native receipt must survive a display observer failure');assert.equal(result,lastReceipt);assert.equal(result.ok,true);assert.equal(writes,1);assert.equal(badCalls,1);assert.equal(goodCalls,1);
  assert.equal((await owner.read()).enabled,true);assert.equal(writes,1);
  failRead=true;assert.equal((await owner.read()).known,false);assert.equal(goodCalls,2);assert.equal(badCalls,2);
  failRead=false;assert.equal((await owner.read()).enabled,true);assert.equal(goodCalls,3);assert.equal(badCalls,3);
  assert.equal(timers.size,1);assert.equal([...timers.values()][0].delay,1500);
  const first=[...timers.entries()][0];timers.delete(first[0]);first[1].fn();await flush();
  assert.equal(timers.size,1);assert.equal([...timers.values()][0].delay,1500);assert.equal(writes,1);
  console.log(JSON.stringify({audioObserverRead:{badCalls,goodCalls,writes,timers:timers.size,delay:[...timers.values()][0].delay}}));
 }finally{bad();good();assert.equal(timers.size,0);}
 // A real native failure still rejects. The next explicit intent can proceed.
 let rejectWrite=true,rejectedWrites=0;
 const nativeFailure=new FxSoundOwner({read:async()=>structuredClone(current),set:async enabled=>{rejectedWrites++;if(rejectWrite)throw Error('inert native set failed');return {ok:true,copied:false,reused:false,repaired:false,reason:'',state:{...current,enabled}};}});
 await assert.rejects(nativeFailure.setEnabled(false),/inert native set failed/);rejectWrite=false;
 assert.equal((await nativeFailure.setEnabled(false)).ok,true);assert.equal(rejectedWrites,2);
 // Retiring observation before a pending read settles cannot revive its timer.
 const pendingRead=deferred(),lateTimers=new Map();let lateCalls=0,lateTimerId=0;
 const late=new FxSoundOwner({read:()=>pendingRead.promise,set:async()=>{throw Error('No late mutation');}},(fn,delay)=>{const id=++lateTimerId;lateTimers.set(id,{fn,delay});return id;},id=>lateTimers.delete(id));
 const end=late.retain(()=>{lateCalls++;throw Error('Retired observer must never execute');});end();pendingRead.resolve(structuredClone(current));await flush();
 assert.equal(lateCalls,0);assert.equal(lateTimers.size,0);
 console.log(JSON.stringify({audioObserverBoundaries:{nativeFailurePreserved:true,nextExplicitWriteSucceeded:true,rejectedWrites,lateCalls,lateTimers:lateTimers.size}}));

 const f=await fixture({scopedAudioPower:true});try{
  assert.equal(f.client.snapshot().snapshot.audioOptimization.enabled,false);
  const before=JSON.stringify(f.host.memory.view());
  const on=await f.client.mutate('audioOptimization.setEnabled',{enabled:true});await flush();
  assert.equal(on.applied,true);assert.equal(f.host.counts.fxSoundWrites,1);assert.equal(f.client.snapshot().snapshot.audioOptimization.enabled,true);
  const off=await f.client.mutate('audioOptimization.setEnabled',{enabled:false});await flush();
  assert.equal(off.applied,true);assert.equal(f.host.counts.fxSoundWrites,2);assert.equal(f.client.snapshot().snapshot.audioOptimization.enabled,false);
  assert.equal(JSON.stringify(f.host.memory.view()),before);
 }finally{f.stop();assert.equal(f.host.fxTimerCount(),0);assert.equal(f.timers.size,0);}
});
await check('FxSound manual/startup state refreshes only while visible and never replays writes',async()=>{
 const verifyAudioObservationReuse=async(selected=['changed','unchanged','read-failure','explicit-demand','hidden-reopen','power-change','action-freshness'])=>{
  const measurements=[];
  for(const boundary of selected){
   const runId='c'.repeat(32),peer={connection:'1',runId,connected:true};let failRead=false,powerGate=null;
   let audio={known:true,installed:true,running:false,enabled:false,selected:true,preset:'inert observation',output:'inert output',reason:''};
   const h=await createMirrorHostFixture({scopedAudioPower:true,readHooks:{power:async()=>{if(powerGate)await powerGate.promise;}},fxSoundNative:{read:async()=>{if(failRead)throw Error('inert original audio read failed');return structuredClone(audio);},set:async enabled=>{audio={...audio,running:enabled,enabled};return {ok:true,copied:false,reused:false,repaired:false,reason:'inert native set',state:structuredClone(audio)};}}});h.state.game=null;
   const request=(subscribe=true)=>h.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId,subscribe}}),latest=()=>h.replies.filter(row=>row.message.type==='snapshot').at(-1)?.message.snapshot;
   try{
    h.ready();h.emit('deckySidebar.mirrorPeer',peer);request();await flush();assert.equal(latest().ready,true);assert.equal(h.counts.fxSoundReads,1);
    const before=h.counts.fxSoundReads;audio={...audio,running:true,enabled:true};h.advanceFx();await flush();
    console.log(JSON.stringify({audioNotificationRead:{boundary,before,after:h.counts.fxSoundReads,enabled:latest().audioOptimization.enabled,known:latest().audioOptimization.known}}));
    assert.equal(h.counts.fxSoundReads,before+1,'Audio state notification and its next snapshot must share the original native read');
    assert.equal(latest().audioOptimization.enabled,true);assert.equal(latest().audioOptimization.known,true);assert.equal(h.counts.fxSoundWrites,0);assert.equal(h.fxTimerCount(),1);

    if(boundary==='unchanged'){
     const reads=h.counts.fxSoundReads,views=h.replies.filter(row=>row.message.type==='snapshot').length;h.advanceFx();await flush();
     assert.equal(h.counts.fxSoundReads,reads+1);assert.equal(h.replies.filter(row=>row.message.type==='snapshot').length,views);
    }else if(boundary==='read-failure'){
     let reads=h.counts.fxSoundReads;failRead=true;h.advanceFx();await flush();
     assert.equal(h.counts.fxSoundReads,reads+1);assert.equal(latest().audioOptimization.known,false);assert.equal(latest().actions.audioOptimization,false);
     reads=h.counts.fxSoundReads;failRead=false;h.advanceFx();await flush();assert.equal(h.counts.fxSoundReads,reads+1);assert.equal(latest().audioOptimization.known,true);assert.equal(latest().actions.audioOptimization,true);
    }else if(boundary==='explicit-demand'){
     const reads=h.counts.fxSoundReads;audio={...audio,running:false,enabled:false};request();await flush();
     assert.equal(h.counts.fxSoundReads,reads+1);assert.equal(latest().audioOptimization.enabled,false);
    }else if(boundary==='hidden-reopen'||boundary==='power-change'){
     powerGate=deferred();const reads=h.counts.fxSoundReads;audio={...audio,running:false,enabled:false};h.advanceFx();await flush();assert.equal(h.counts.fxSoundReads,reads+1);
     audio={...audio,running:true,enabled:true};
     if(boundary==='hidden-reopen'){request(false);await flush();assert.equal(h.fxTimerCount(),0);}
     else{h.state.power={...h.state.power,generation:2,publicationRevision:2};h.emit('power.lifecycleChanged',h.state.power);}
     const gate=powerGate;powerGate=null;gate.resolve();await flush();
     if(boundary==='hidden-reopen'){const settledReads=h.counts.fxSoundReads;request();await flush();assert.equal(h.counts.fxSoundReads,settledReads+1);}
     assert.equal(latest().audioOptimization.enabled,true);assert.equal(latest().generation,boundary==='power-change'?2:1);assert.equal(h.fxTimerCount(),1);
    }else if(boundary==='action-freshness'){
     const admitted=latest(),reads=h.counts.fxSoundReads;audio={...audio,running:false,enabled:false};
     h.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'audioOptimization.setEnabled',runId,id:'audio-observation:1',clientId:'audio-observation',sequence:1,revision:admitted.revision,generation:admitted.generation,args:{enabled:false}}});await flush();
     const reply=h.replies.find(row=>row.message.type==='reply'&&row.message.id==='audio-observation:1')?.message;
     assert(reply&&reply.ok===false);assert.equal(reply.error,'镜像操作未确认；请查看 YMCC 当前状态，不自动重放');assert(h.counts.fxSoundReads>reads);assert.equal(h.counts.fxSoundWrites,0);
    }
    measurements.push({boundary,before,after:h.counts.fxSoundReads,enabled:latest().audioOptimization.enabled,known:latest().audioOptimization.known,audioWrites:h.counts.fxSoundWrites});
   }finally{h.stop();await flush();assert.equal(h.fxTimerCount(),0);assert.equal(h.controllerTimerCount(),0);assert.equal(h.sharedPowerTimerCount(),0);}
  }
  console.log(JSON.stringify({audioNotificationMeasurements:measurements}));
 };
 await verifyAudioObservationReuse();

 const verifyFirstAudioRead=async(selected=['ready','pending-then-ready','disposed-before-power-return'])=>{
  const rows=[];
  for(const boundary of selected){
   const power=deferred(),runId='b'.repeat(32),peer={connection:'1',runId,connected:true};
   const h=await createMirrorHostFixture({scopedAudioPower:true,readHooks:{power:()=>power.promise}});h.state.game=null;
   try{
    h.ready();h.emit('deckySidebar.mirrorPeer',peer);h.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId,subscribe:true}});await flush();
    assert.equal(h.counts.fxSoundReads,0,'Audio observer must wait for the first admitted snapshot read');assert.equal(h.fxTimerCount(),0);
    if(boundary==='disposed-before-power-return'){h.stop();power.resolve();await flush();assert.equal(h.counts.fxSoundReads,0);assert.equal(h.fxTimerCount(),0);}
    else{
     if(boundary==='pending-then-ready'){h.state.power={...h.state.power,generation:2,phase:'resuming',hardwareWritesAllowed:false,publicationRevision:2};h.emit('power.lifecycleChanged',h.state.power);}
     power.resolve();await flush();
     if(boundary==='pending-then-ready'){
      assert.equal(h.counts.fxSoundReads,0);assert.equal(h.fxTimerCount(),0);
      assert.equal(h.replies.filter(row=>row.message.type==='snapshot').at(-1)?.message.snapshot.ready,false);
      h.state.power={...h.state.power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:3};h.emit('power.lifecycleChanged',h.state.power);await flush();
     }
     assert.equal(h.replies.filter(row=>row.message.type==='snapshot').at(-1)?.message.snapshot.ready,true);
     assert.equal(h.counts.fxSoundReads,1,'The first snapshot and retained observation share the same native read');assert.equal(h.fxTimerCount(),1);
     h.state.fxSound={...h.state.fxSound,running:true,enabled:true};h.advanceFx();await flush();
     assert.equal(h.replies.filter(row=>row.message.type==='snapshot').at(-1)?.message.snapshot.audioOptimization.enabled,true);assert.equal(h.fxTimerCount(),1);
    }
    assert.equal(h.counts.fxSoundWrites,0);assert.equal(h.counts.saves,0);
    rows.push({boundary,audioReads:h.counts.fxSoundReads,audioWrites:h.counts.fxSoundWrites,timers:h.fxTimerCount()});
   }finally{power.resolve();h.stop();await flush();assert.equal(h.fxTimerCount(),0);assert.equal(h.controllerTimerCount(),0);assert.equal(h.sharedPowerTimerCount(),0);}
  }
  console.log(JSON.stringify({firstAudioReadBoundaries:rows}));
 };
 await verifyFirstAudioRead();

 // Reopening must not borrow the retired observation's stale result, or wait
 // for the ordinary1500ms poll before it can observe the current native facts.
 const {FxSoundOwner}=load(fs.readFileSync(path.join(root,'src/bridge/fxSound.ts'),'utf8'),{'./powerLifecycleState':{captureSharedPowerPublicationPermit:()=>null},'./ipc':{invoke:()=>{throw Error('Use only the original explicit audio port');}}});
 const firstAudio=deferred(),nextAudio=deferred(),audioTimers=new Map();let audioReads=0,audioWrites=0,audioTimerId=0;
 const baseAudio={known:true,installed:true,running:false,enabled:false,selected:true,preset:'inert',output:'inert',reason:''};
 const audioOwner=new FxSoundOwner({read:()=>{audioReads++;return audioReads===1?firstAudio.promise:nextAudio.promise;},set:async()=>{audioWrites++;throw Error('No audio writes in reopen observation');}},(fn,delay)=>{const id=++audioTimerId;audioTimers.set(id,{fn,delay});return id;},id=>audioTimers.delete(id));
 const oldEnd=audioOwner.retain(()=>{});oldEnd();const newEnd=audioOwner.retain(()=>{}),visibleAudio=audioOwner.read();
 try{
  firstAudio.resolve(baseAudio);await flush();
  console.log(JSON.stringify({audioReopenBeforeFresh:{audioReads,audioWrites,timers:audioTimers.size}}));
  assert.equal(audioReads,2,'A reopened audio observation must refresh its retired read immediately');
  assert.equal(audioTimers.size,0,'A retired observer cannot schedule the new observation timer');
  nextAudio.resolve({...baseAudio,running:true,enabled:true});const latestAudio=await visibleAudio;await flush();
  assert.equal(latestAudio.known,true);assert.equal(latestAudio.enabled,true);assert.equal(audioReads,2);assert.equal(audioWrites,0);
  assert.equal(audioTimers.size,1);assert.equal([...audioTimers.values()][0].delay,1500);
  console.log(JSON.stringify({audioReopenAfterFresh:{audioReads,audioWrites,known:latestAudio.known,enabled:latestAudio.enabled,timers:audioTimers.size,delay:[...audioTimers.values()][0].delay}}));
 }finally{newEnd();nextAudio.resolve(baseAudio);await flush();assert.equal(audioTimers.size,0);}
 const reopenBoundaries=[];
 for(const boundary of ['same-epoch','retired-before-settle','rapid-reopen','failed-retired-read','write-in-flight']){
  const prior=deferred(),fresh=deferred(),write=deferred(),timers=new Map();let reads=0,writes=0,id=0,activeReads=0,maximumActive=0;
  const owner=new FxSoundOwner({read:()=>{reads++;activeReads++;maximumActive=Math.max(maximumActive,activeReads);return (reads===1?prior.promise:fresh.promise).finally(()=>{activeReads--;});},set:async()=>{writes++;await write.promise;return {ok:true,copied:false,reused:false,repaired:false,reason:'',state:{...baseAudio,running:true,enabled:true}};}},(fn,delay)=>{const key=++id;timers.set(key,{fn,delay});return key;},key=>timers.delete(key));
  let end=owner.retain(()=>{}),pending=owner.read();let second;
  try{
   if(boundary==='same-epoch'){
    second=owner.read();assert.equal(reads,1);prior.resolve(baseAudio);assert.equal((await pending).known,true);await second;await flush();assert.equal(reads,1);assert.equal(timers.size,1);
   }else if(boundary==='write-in-flight'){
    const mutation=owner.setEnabled(true);second=owner.read();prior.resolve(baseAudio);await pending;await second;await flush();assert.equal(reads,1);assert.equal(timers.size,1);
    write.resolve();assert.equal((await mutation).ok,true);assert.equal(writes,1);
    const timer=[...timers.entries()][0];timers.delete(timer[0]);timer[1].fn();await flush();assert.equal(reads,2);const observed=owner.read();fresh.resolve({...baseAudio,running:true,enabled:true});assert.equal((await observed).enabled,true);await flush();assert.equal(timers.size,1);assert.equal(reads,2);
   }else{
    end();end=owner.retain(()=>{});pending=owner.read();
    if(boundary==='rapid-reopen'){end();end=owner.retain(()=>{});pending=owner.read();second=owner.read();}
    if(boundary==='retired-before-settle')end();
    if(boundary==='failed-retired-read')prior.reject(Error('inert retired audio read failed'));else prior.resolve(baseAudio);
    await flush();
    if(boundary==='retired-before-settle'){await pending;assert.equal(reads,1);assert.equal(timers.size,0);}
    else{assert.equal(reads,2);assert.equal(timers.size,0);fresh.resolve({...baseAudio,running:true,enabled:true});assert.equal((await pending).enabled,true);if(second)assert.equal((await second).enabled,true);await flush();assert.equal(reads,2);assert.equal(timers.size,1);}
   }
   assert.equal(maximumActive,1);assert.equal(writes,boundary==='write-in-flight'?1:0);
   if(timers.size)assert.equal([...timers.values()][0].delay,1500);
   reopenBoundaries.push({boundary,reads,writes,maximumActive,timers:timers.size});
  }finally{end();prior.resolve(baseAudio);fresh.resolve(baseAudio);write.resolve();await flush();assert.equal(timers.size,0);}
 }
 console.log(JSON.stringify({audioReopenBoundaries:reopenBoundaries}));

 const f=await fixture({scopedAudioPower:true});try{
  f.host.state.fxSound={...f.host.state.fxSound,running:true,enabled:true};f.host.advanceFx();await flush();
  assert.equal(f.client.snapshot().snapshot.audioOptimization.enabled,true);assert.equal(f.host.counts.fxSoundWrites,0);
  f.host.state.fxSound={...f.host.state.fxSound,running:false,enabled:false};f.host.advanceFx();await flush();
  assert.equal(f.client.snapshot().snapshot.audioOptimization.enabled,false);assert.equal(f.host.counts.fxSoundWrites,0);
 }finally{f.stop();assert.equal(f.host.fxTimerCount(),0);}
});
await check('FxSound rejects malformed commands and does not claim failed application',async()=>{
 const f=await fixture({scopedAudioPower:true});try{
  await assert.rejects(f.client.mutate('audioOptimization.setEnabled',{enabled:'true'}));assert.equal(f.host.counts.fxSoundWrites,0);
  f.host.state.fxSoundSetHook=async()=>({ok:false,copied:false,reused:false,repaired:false,reason:'系统输出待确认',state:f.host.state.fxSound});
  const result=await f.client.mutate('audioOptimization.setEnabled',{enabled:true});await flush();assert.equal(result.applied,false);assert.equal(result.pending,true);assert.equal(f.client.snapshot().snapshot.audioOptimization.enabled,false);
 }finally{f.stop();assert.equal(f.host.fxTimerCount(),0);}
});
await check('FxSound accepted action outlives sidebar close without starting observation again',async()=>{
 for(const boundary of ['hidden','disconnected']){
  const f=await fixture({scopedAudioPower:true}),pending=deferred();
  try{
   f.host.state.fxSoundSetHook=async()=>pending.promise;
   const operation=f.client.mutate('audioOptimization.setEnabled',{enabled:true}).catch(()=>null);await flush();assert.equal(f.host.counts.fxSoundWrites,1);
   f.client.setVisible(false);
   // Hiding retains the accepted command and its existing observation lease.
   // A real lost socket must notify BOTH ends; host-only fake OFF formerly
   // stranded the client promise outside its virtual timeout clock.
   if(boundary==='disconnected'){f.socket.emit('close');f.host.emit('deckySidebar.mirrorPeer',{connection:'1',runId:'f'.repeat(32),connected:false});}
   await flush();assert.equal(f.host.fxTimerCount(),boundary==='hidden'?1:0);
   pending.resolve({ok:true,copied:false,reused:false,repaired:false,reason:'已开启',state:{...f.host.state.fxSound,running:true,enabled:true}});await operation;await flush();
   assert.equal(f.host.fxTimerCount(),0);assert.equal(f.host.counts.fxSoundWrites,1);
   assert.equal(f.socket.sent.filter(r=>r.command==='audioOptimization.setEnabled').length,1);
  }finally{f.stop();}
 }
});

for(const dedicated of [false,true])await check('the original input action lock remains owned until native completion settles '+dedicated,async()=>{
 const held=deferred(),initial=seed();if(!dedicated)delete initial.entries['game.exe'];const f=await fixture({withGame:true,initial,clearReply:held.promise});try{
  const p=f.client.mutate('game.setField',{field:'padPersona',value:'elite'},f.client.snapshot().snapshot);await flush();assert.equal(f.host.counts.shortcutClears,1);assert.equal(f.host.memory.lock.isQuickActionBusy(),true);assert.equal(f.host.memory.lock.tryAcquireQuickAction('other-YMCC-view'),null);
  held.resolve(true);await flush();assert.equal((await p).saved,true);assert.equal(f.host.memory.lock.isQuickActionBusy(),false);assert.equal(f.host.counts.shortcutClears,1);
 }finally{held.resolve(true);await flush();f.stop();assert.equal(f.timers.size,0);}
});

let languageBundle;
function renderControls({language="zh-CN",controller=false,nativeOrder,enabled=false,known=true,connected=true,busy=false,pad,locked=false}={}) {
 const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild');
 const source=fs.readFileSync(path.join(root,'decky-plugin/src/index.tsx'),'utf8');
 const start=source.indexOf('const fieldLabels:'),end=source.indexOf('// Steam can reload its shared page before Loader calls onDismount.');
 assert(start>0&&end>start);
 const state={connected,busy,snapshot:{runId:'f'.repeat(32),generation:1,revision:1,ready:true,game:null,fan:{enabled:false,preset:'off',choices:[]},audioOptimization:{known,installed:true,running:enabled,enabled,selected:true,preset:'移动端通用音频优化',output:'fixture',reason:''},actions:{audioOptimization:true,fan:false,game:false}}};
 if(pad){
  state.snapshot.global={fields:{padPersona:{value:pad,supported:true,choices:[]}}};
  state.snapshot.virtualController={locked,text:'',detail:''};
 }
 const sends=[],module={exports:{}},intents={performance:{snapshot:()=>null,hasWork:()=>false,cancel(){}},fan:{snapshot:()=>null,hasWork:()=>false,cancel(){}}};
 const React={createElement:(type,props,...children)=>({type,props:props??{},children:children.flat(Infinity)}),useRef:value=>({current:value}),useState:value=>[typeof value==='function'?value():value,()=>{}],useEffect(){}};
 React.useLayoutEffect=React.useEffect;
 const globals={placement:{controllerActive:true},module,exports:module.exports,window:{__YMCC_DECKY_MIRROR__:{runId:state.snapshot.runId}},React,SP_REACT:React,client:{snapshot:()=>state,mutate:async(command,args)=>{sends.push({command,args});return {};}},createContentIntents:()=>intents,useQuickAccessVisible:()=>true,fallbackFocus:'focusable',PanelSection:'section',PanelSectionRow:'row',ToggleField:'toggle',ButtonItem:'button',SliderField:'slider',DropdownItem:'dropdown',AnchoredDropdown:'anchored',PerformanceControls:'performance',GameProfileControls:'profile',panelStyle:'grouped',FRAME_RATE_CEILINGS:[],FAN_CHOICES:[{data:'off',label:'关闭'}],DECKY_GYRO_CHOICES:[],...load(fs.readFileSync(path.join(root,'src/bridge/losslessProgramState.ts'),'utf8')),activeContentIntents:new Set()};
 // Run the same scoped JSX factory and translation tables as the sidebar.
 // Bundle once in memory; each render owns independent language state.
 languageBundle??=require('esbuild').buildSync({entryPoints:[path.join(root,'decky-plugin/src/language.ts')],
  bundle:true,write:false,platform:'node',format:'cjs',external:['vue']}).outputFiles[0].text;
 const locale={exports:{}};
 vm.runInNewContext(languageBundle,{module:locale,exports:locale.exports,SP_REACT:React,
  DFL:{DropdownItem:globals.DropdownItem},require:name=>{assert.equal(name,'vue');return require('vue');}});
 Object.assign(globals,locale.exports);
 globals.setDeckyLanguage(language);
 vm.runInNewContext(transformSync(source.slice(start,end)+'\nmodule.exports={Content};',{loader:'tsx',format:'cjs',jsxFactory:'localizedElement'}).code,globals);
 const tree=module.exports.Content({controller,nativeOrder}),nodes=[];function visit(node){if(!node||typeof node!=='object')return;nodes.push(node);for(const child of node.children??[])visit(child);}visit(tree);
 const label=node=>node.props?.label?.children?.join('')??'';
 return {nodes,sends,label};
}
await check('Y has no duplicate monitor, audio or controller controls; touchpads stay in Y',()=>{
 const f=renderControls();
 const headings=f.nodes.filter(n=>n.props?.className==='ymcc-section-heading').map(n=>n.children[0]);
 assert(headings.includes('屏幕触控')&&headings.includes('性能调度'));
 assert(!headings.includes('手柄与陀螺仪')&&!headings.includes('监控/软件'));
 assert(!f.nodes.some(n=>['掌机专用低音强化','监控总开关','虚拟手柄','陀螺仪','陀螺仪预设'].includes(f.label(n))));
 assert.equal(f.sends.length,0);
});
await check('native reorder goes above every pad field and never depends on virtual pad mode or a mirror write',()=>{
 const nativeOrder={type:'native-order'}
 for(const connected of [false,true]){
  const f=renderControls({controller:true,nativeOrder,pad:'disabled',connected})
  assert.equal(f.nodes.find(n=>n.type==='section').children[0],nativeOrder)
  assert.equal(f.nodes.filter(n=>n===nativeOrder).length,1);assert.equal(f.sends.length,0)
 }
 assert(!renderControls({nativeOrder}).nodes.includes(nativeOrder))
})
await check('controller hint requires a confirmed disabled virtual pad; never auto enables it',()=>{
 for(const [pad,locked,connected,shown] of [['disabled',false,true,true],['disabled',true,true,false],['elite',false,true,false],['disabled',false,false,false],[undefined,false,true,false]]){
  const f=renderControls({controller:true,pad,locked,connected});
  assert.equal(f.nodes.some(n=>n.children?.includes('请先开启虚拟手柄')),shown);assert.equal(f.sends.length,0);
 }
});
await check('controller panel on a legacy snapshot retains the three base controls and cannot claim TDP',()=>{
 const f=renderControls({controller:true});
 assert.deepEqual(f.nodes.map(f.label).filter(Boolean),['虚拟手柄','陀螺仪','陀螺仪预设']);
 assert(!f.nodes.some(n=>n.type==='performance'||n.type==='slider'||n.props?.className==='ymcc-decky-sidebar'));
 assert.equal(f.sends.length,0);
});
for(const withGame of [false,true])await check('gyro parameter edits through the real mirror keep a single saved owner; game='+withGame,async()=>{
 const f=await fixture({withGame});
 try{
  const command=withGame?'game.setField':'global.setField';
  const edit=async(field,value)=>{
   const op=f.client.mutate(command,{field,value},f.client.snapshot().snapshot);
   await flush();const result=await op;assert.equal(result.saved,true);await flush();
  };
  await edit('gyroEnabled','on');
  const before=f.client.snapshot().snapshot;
  assert.equal(before.global.tuning.values.motionTrigger,'LT');
  await edit('gyro.gyroWeight','1.7');
  assert.equal(f.host.state.input.gyroMotion.gyroWeight,1.7);
  assert.equal(f.client.snapshot().snapshot.global.tuning.values.gyroWeight,'1.7');
  await edit('gyro.aimingSightsTrigger','RB');
  await edit('gyro.aimingSightsTrigger','');
  assert.equal(f.host.state.input.gyroMotion.aimingSightsTrigger,null);
  assert.equal(f.host.counts.inputSaves,4);assert.equal(f.host.counts.shortcutClears,4);
  assert.equal(f.host.memory.stats().fakeWrites,0);
 }finally{f.stop()}
});
// Use the real client, relay, host and global input owner; Steam's game card
// is display metadata, not a controller target or proof of input readiness.
for(const withGame of [false,true])await check('Decky Steam input ownership and Xbox fallback; game='+withGame,async()=>{
 const f=await fixture({withGame,setup:host=>{
  host.state.input.gyroMotion={enabled:true,activePreset:'steam',preset:'steam',virtualPadLink:false,
    presets:{fps:{motionMode:'suppress',motionTrigger:'RT',gyroWeight:1.8},custom:{sensitivity:4.2},steam:{motionMode:'toggle',motionTrigger:'LB'}}};
  host.state.input.outputTarget.gyroEnabled=true;
 }});
 try{
  const snap=()=>f.client.snapshot().snapshot;
  const send=async(field,value)=>{const op=f.client.mutate(withGame?'game.setField':'global.setField',{field,value},snap());await flush();return op;};
  assert.equal(f.host.counts.inputSaves,0);
  assert.equal((await send('padPersona','elite')).saved,true);
  const input=f.host.state.input;
  assert.equal(input.gyroMotion.activePreset,'fps');
  assert.equal(input.gyroMotion.preset,'fps');
  assert.equal(input.gyroMotion.motionMode,'on');assert.equal(input.gyroMotion.motionTrigger,'RT');
  assert.equal(input.outputTarget.gyroEnabled,true);assert.equal(input.gyroMotion.virtualPadLink,false);
  assert.equal(snap().global.tuning.preset,'fps');
  assert(!snap().global.fields.gyroPreset.choices.some(c=>c.data==='steam'));
  await assert.rejects(send('gyroPreset','steam'));assert.equal(f.host.counts.inputSaves,1);
  await send('gyroPreset','custom');
  assert.equal(f.host.state.input.gyroMotion.sensitivity,4.2);
  await send('padPersona','dualsense-edge');await send('gyroPreset','steam');
  assert.equal(f.host.state.input.gyroMotion.motionTrigger,null);
  assert.equal(f.host.state.input.gyroMotion.aimingSightsTrigger,null);
  assert.equal(snap().global.tuning,undefined);
  assert.equal(f.host.counts.inputSaves,4);assert.equal(f.host.counts.shortcutClears,4);
  assert.equal(f.host.memory.stats().fakeWrites,0);
 }finally{f.stop()}
});
await check('Decky physical Steam Deck direct route never creates a virtual Deck',async()=>{
 const f=await fixture({setup:host=>{
  host.state.virtualPolicy={steamDeckSelfOutputBlocked:true,reason:'physical-steamdeck-self-output-blocked'};
  host.state.input.outputTarget={persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false};
 }});
 try{
  const snap=()=>f.client.snapshot().snapshot;
  const send=async(field,value)=>{const op=f.client.mutate('global.setField',{field,value},snap());await flush();return op;};
  assert(snap().global.fields.padPersona.choices.some(c=>c.data==='steamdeck-direct'&&!c.disabled));
  await assert.rejects(send('padPersona','steamdeck'));assert.equal(f.host.counts.inputSaves,0);
  await send('padPersona','steamdeck-direct');
  assert.equal(f.host.state.input.outputTarget.persona,'disabled');assert.equal(f.host.state.input.outputTarget.buttonMappingEnabled,false);
  assert.equal(f.host.state.input.gyroMotion.activePreset,'steam');assert.equal(f.host.state.input.gyroMotion.motionTrigger,null);
  assert.equal(snap().global.fields.padPersona.value,'steamdeck-direct');
  assert.equal(snap().virtualController.text,'内置直连');
  assert.equal(snap().global.fields.gyroEnabled.value,'on');
  assert.equal(snap().global.fields.gyroPreset.supported,false);
  await assert.rejects(send('gyroPreset','custom'));
  await send('gyroEnabled','off');assert.equal(f.host.state.input.gyroMotion.enabled,false);
  await send('gyroEnabled','on');assert.equal(f.host.state.input.outputTarget.gyroEnabled,true);
  await send('padPersona','disabled');assert.equal(f.host.state.input.gyroMotion.activePreset,'fps');
  assert.equal(snap().global.fields.padPersona.value,'disabled');assert.equal(f.host.state.input.outputTarget.gyroEnabled,false);
  await send('padPersona','steamdeck-direct');await send('padPersona','dualsense-edge');
  assert.equal(f.host.state.input.gyroMotion.activePreset,'fps');assert.equal(f.host.state.input.outputTarget.buttonMappingEnabled,true);
  assert.equal(f.host.counts.joyxoff,0);
  assert.equal(f.host.counts.inputSaves,6);assert.equal(f.host.counts.shortcutClears,6);
 }finally{f.stop()}
});
await check('Decky direct selection is rejected after machine policy changes',async()=>{
 const f=await fixture({setup:host=>{host.state.virtualPolicy={steamDeckSelfOutputBlocked:true,reason:'physical-steamdeck-self-output-blocked'};}});
 try{
  const snap=f.client.snapshot().snapshot;
  assert(snap.global.fields.padPersona.choices.some(o=>o.data==='steamdeck'&&o.disabled));
  f.host.state.virtualPolicy=null;
  const p=f.client.mutate('global.setField',{field:'padPersona',value:'steamdeck-direct'},snap);
  await flush();await assert.rejects(p);assert.equal(f.host.counts.inputSaves,0);
 }finally{f.stop()}
});
await check('Decky direct selection needs current machine policy, not a Steam card',async()=>{
 const f=await fixture();
 try{
  const request=f.client.mutate('global.setField',{field:'padPersona',value:'steamdeck-direct'},f.client.snapshot().snapshot);
  await flush();await assert.rejects(request);assert.equal(f.host.counts.inputSaves,0);
 }finally{f.stop()}
});
await check('Decky old Xbox Steam preset projects FPS without hydration writes and repairs on explicit edit',async()=>{
 const f=await fixture({setup:host=>{
  host.state.input.outputTarget={persona:'elite',buttonMappingEnabled:true,gyroEnabled:true};
  host.state.input.gyroMotion={enabled:true,activePreset:'steam',preset:'steam',motionTrigger:null,motionMode:'off',virtualPadLink:false};
 }});
 try{
  const snap=f.client.snapshot().snapshot;
  assert.equal(snap.global.fields.gyroPreset.value,'fps');assert.equal(f.host.counts.inputSaves,0);
  assert.equal(f.host.state.input.gyroMotion.activePreset,'steam');
  const p=f.client.mutate('global.setField',{field:'gyro.gyroWeight',value:'1.7'},snap);await flush();await p;
  assert.equal(f.host.state.input.gyroMotion.activePreset,'fps');
  assert.equal(f.host.state.input.gyroMotion.motionTrigger,'LT');
  assert.equal(f.host.state.input.gyroMotion.gyroWeight,1.7);
  assert.equal(f.host.state.input.gyroMotion.presets.fps.motionTrigger,'LT');
  assert.equal(f.host.state.input.gyroMotion.presets.fps.gyroWeight,1.7);
  assert.equal(f.host.state.input.gyroMotion.presets.steam.motionTrigger,null);
  assert.equal(f.host.counts.inputSaves,1);assert.equal(f.host.counts.shortcutClears,1);
 }finally{f.stop()}
});
await check('Decky Steam presence disagreement is not proof of offline or working input',async()=>{
 const f=await fixture({setup:host=>host.setControllerFrame({virtualOutput:{requestedPersona:'steamdeck',state:'active',steamRunning:false,startProtection:{requestId:1,phase:'success',locked:false,persona:'steamdeck'}}})});
 try{
  const view=f.client.snapshot().snapshot.virtualController;
  assert.equal(view.tone,'pending');assert.match(view.text,/Steam.*待确认/);
  assert.equal(f.host.counts.inputSaves,0);
 }finally{f.stop()}
});

for(const [language,hint,labels] of [
 ['en','Enable a virtual controller first.',['Virtual pad','Gyro','Gyro preset']],
 ['ja','先に仮想手柄を有効にしてください',['仮想手柄','体感操作','体感設定例']],
 ['zh-CN','请先开启虚拟手柄',['虚拟手柄','陀螺仪','陀螺仪预设']]
])await check('localized controller panel preserves disabled hint admission and native order: '+language,()=>{
 const legacy=renderControls({controller:true,language});
 assert.deepEqual(legacy.nodes.map(legacy.label).filter(Boolean),labels);
 for(const [pad,locked,connected,shown] of [['disabled',false,true,true],['disabled',true,true,false],
     ['elite',false,true,false],['disabled',false,false,false],[undefined,false,true,false]]){
  const nativeOrder={type:'native-order'};
  const f=renderControls({language,controller:true,nativeOrder,pad,locked,connected});
  assert.equal(f.nodes.find(n=>n.type==='section').children[0],nativeOrder);
  assert.equal(f.nodes.filter(n=>n.children?.includes(hint)).length,Number(shown));
  assert.equal(f.sends.length,0);
 }
});

if(selectedCase)assert.deepEqual(results,[selectedCase],'Unknown Controls34 case');
if(!audioOnly)writeValidation(path.join(task,frameOnly?'validation/CONTROLS34-FRAME-ONLY.json':'validation/CONTROLS34-CLIENT-HOST.json'),JSON.stringify({status:'passed',cases:results.length,results,actualProductionClientHostRelay:true,memoryIOOnly:true,realFanOrGyroWrites:0,realConfigurationWrites:0},null,2));console.log('Controls34 client/host PASS '+results.length);
