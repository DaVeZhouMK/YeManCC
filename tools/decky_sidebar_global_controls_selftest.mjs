// Complete production host/relay/global adapter with memory-only IO owners.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createMirrorHostFixture} from './fixtures/decky_mirror_host_fixture.mjs';import {task,writeValidation} from './fixtures/decky_task_paths.mjs';
const runId='a'.repeat(32),peer={connection:'1',runId},cases=[];let sequence=0;const flush=async()=>{for(let i=0;i<120;i++)await Promise.resolve();};
const selected=new Set();
for(let i=2;i<process.argv.length;i+=2){const name=process.argv[i+1];assert(process.argv[i]==='--case'&&name&&!selected.has(name),'Use --case with a unique exact name');selected.add(name);}
async function fixture(options={}){const f=await createMirrorHostFixture({scopedAudioPower:true,...options});f.state.game=null;f.ready();f.read=async()=>{f.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId}});await flush();return f.replies.at(-1).message.snapshot;};f.edit=async(field,value,expected)=>{const s=expected??await f.read(),n=++sequence;f.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'global.setField',runId,clientId:'global',id:'global:'+n,sequence:n,generation:s.generation,revision:s.revision,identity:'',args:{field,value}}});await flush();return f.replies.findLast(r=>r.message.id==='global:'+n)?.message;};return f;}
async function check(name,fn){if(selected.size&&!selected.has(name))return;await fn();cases.push(name);}
await check('no-game real global schedule and persona publish without fake EXE or admission leak',async()=>{const f=await fixture(),s=await f.read();assert.equal(s.game,null);assert.equal(s.actions.global,true);assert.equal(s.global.fields.padPersona.value,'steamdeck');assert.deepEqual(Object.keys(s.global.fields).sort(),['gyroEnabled','gyroPreset','padPersona']);assert.ok(s.performance&&s.performance.scope==='global');assert.ok(!s.performance.controls.some(o=>o.key==='tdpCeiling'));assert.ok(!JSON.stringify(s).includes('controlAdmission'));assert.equal(f.counts.saves,0);f.stop();});
await check('legacy global AC mode is rejected; continuous performance uses its own owner',async()=>{const f=await fixture();const r=await f.edit('acMode','performance');assert.equal(r.ok,false);assert.equal(f.counts.globalPowerApplies,0);assert.equal(f.counts.saves,0);f.stop();});
await check('global input remains independent across AC/DC source changes',async()=>{const f=await fixture();f.state.powerSource='dc';const r=await f.edit('padPersona','elite');assert.equal(r.ok,true);assert.equal(f.counts.inputSaves,1);f.stop();});
await check('global persona uses original revision CAS and does not create an EXE profile',async()=>{const f=await fixture();const r=await f.edit('padPersona','elite');assert.equal(r.ok,true);assert.equal(f.state.input.outputTarget.persona,'elite');assert.equal(f.state.input.outputTarget.buttonMappingEnabled,true);assert.equal(f.counts.inputSaves,1);assert.equal(f.counts.saves,0);assert.equal(r.result.applied,false);assert.equal(r.result.pending,true);f.stop();});
await check('native persona stops mapping and gyro through original coupled settings patch',async()=>{const f=await fixture();f.state.input.outputTarget.gyroEnabled=true;f.state.input.gyroMotion.enabled=true;assert.equal((await f.edit('padPersona','disabled')).ok,true);assert.equal(f.state.input.outputTarget.buttonMappingEnabled,false);assert.equal(f.state.input.outputTarget.gyroEnabled,false);assert.equal(f.state.input.gyroMotion.enabled,false);f.stop();});
await check('global on transition respects the original opt-out gyro link',async()=>{const f=await fixture();f.state.input.outputTarget={persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false};f.state.input.gyroMotion={enabled:false,virtualPadLink:false};assert.equal((await f.edit('padPersona','elite')).ok,true);assert.equal(f.state.input.gyroMotion.enabled,false);assert.equal(f.state.input.outputTarget.gyroEnabled,false);f.stop();});
await check('foreign input edit after snapshot is rejected at private source validation',async()=>{const f=await fixture(),s=await f.read();f.state.input.revision++;assert.equal((await f.edit('padPersona','elite',s)).ok,false);assert.equal(f.counts.inputSaves,0);f.stop();});
await check('global packet cannot be used with a current confirmed game',async()=>{const f=await fixture(),s=await f.read();f.state.game={name:'Other',path:'C:/Other.exe',pid:123,processCreated:'other'};f.gameChanged();assert.equal((await f.edit('padPersona','elite',s)).ok,false);assert.equal(f.counts.inputSaves,0);assert.equal(f.counts.saves,0);f.stop();});
await check('unknown game context cannot authorize a fresh global persona write',async()=>{
 const f=await fixture();
 try{
  f.state.gameCurrent=false;
  f.gameChanged();
  const s=await f.read();
  assert.equal(s.actions.global,false);
  assert.equal((await f.edit('padPersona','elite',s)).ok,false);
  assert.equal(f.counts.inputSaves,0);
  assert.equal(f.counts.saves,0);
 }finally{f.stop();}
});
await check('power transition refuses all global input entry points',async()=>{for(const [field,value] of [['padPersona','elite'],['gyroEnabled','on'],['gyroPreset','racing']]){const f=await fixture();f.state.power.phase='pending';f.state.power.hardwareWritesAllowed=false;assert.equal((await f.edit(field,value)).ok,false);assert.equal(f.counts.inputSaves,0);f.stop();}});
await check('a new Ready publication during settings read retires the old persona click',async()=>{
 let f,armed=false;
 f=await fixture({scopedAudioPower:true,readHooks:{input:()=>{if(armed){armed=false;f.state.power.publicationRevision++;}}}});
 try{const s=await f.read();armed=true;const r=await f.edit('padPersona','elite',s);assert.equal(r.ok,false);assert.equal(f.counts.inputSaves,0);assert.equal(f.counts.shortcutClears??0,0);}
 finally{f.stop();}
});
await check('a new Ready publication after input commit preserves the save but does not clear runtime',async()=>{
 let f;
 f=await fixture({scopedAudioPower:true,readHooks:{inputCommit:()=>{f.state.power.publicationRevision++;}}});
 try{const r=await f.edit('padPersona','elite');assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.result.saved,true);assert.equal(r.result.pending,true);assert.equal(f.counts.inputSaves,1);assert.equal(f.counts.shortcutClears??0,0);}
 finally{f.stop();}
});
await check('malformed and legacy values never reach original owners',async()=>{for(const [field,value] of [['padPersona','follow'],['tdpHack','999'],['acMode','follow'],['gyroPreset','invented']]){const f=await fixture();assert.equal((await f.edit(field,value)).ok,false);assert.equal(f.counts.inputSaves,0);assert.equal(f.counts.globalPowerApplies,0);f.stop();}});

await check('global virtual-controller dropdown matches exactly the four reachable primary YMCC choices',async()=>{const f=await fixture(),s=await f.read();assert.deepEqual(s.global.fields.padPersona.choices.map(o=>o.data),['disabled','steamdeck','dualsense-edge','elite']);assert.deepEqual(s.global.fields.padPersona.choices.map(o=>o.label),['关闭虚拟手柄','SteamDeck','PS5','Xbox']);for(const value of ['dualsense','dualshock4','xbox360'])assert.equal((await f.edit('padPersona',value)).ok,false);assert.equal(f.counts.inputSaves,0);f.stop();});
await check('no-game global gyro exposes ON switch and exactly the four original preset IDs',async()=>{const f=await fixture(),s=await f.read();assert.equal(s.global.fields.gyroEnabled.supported,true);assert.deepEqual(s.global.fields.gyroPreset.choices.map(o=>o.data),['fps','racing','custom','steam']);assert.equal((await f.edit('gyroEnabled','on')).ok,true);assert.equal(f.state.input.outputTarget.gyroEnabled,true);assert.equal(f.state.input.gyroMotion.enabled,true);assert.equal(f.state.input.gyroMotion.outputMode,'virtual-stick');assert.equal(f.counts.saves,0);f.stop();});
await check('global gyro preset expands the existing selected preset memory rather than inventing params or changing persona',async()=>{const f=await fixture();Object.assign(f.state.input.outputTarget,{gyroEnabled:true});Object.assign(f.state.input.gyroMotion,{enabled:true,preset:'fps',presets:{racing:{motionMode:'suppress',motionTrigger:'LT',gyroMultiplier:77,outputStick:'left',outputAxis:'x'}}});const target=structuredClone(f.state.input.outputTarget),memories=structuredClone(f.state.input.gyroMotion.presets);assert.equal((await f.edit('gyroPreset','racing')).ok,true);assert.equal(f.state.input.gyroMotion.preset,'racing');assert.equal(f.state.input.gyroMotion.activePreset,'racing');assert.equal(f.state.input.gyroMotion.motionMode,'on');assert.equal(f.state.input.gyroMotion.motionTrigger,'LT');assert.equal(f.state.input.gyroMotion.gyroMultiplier,77);// Explicit switches hydrate the target bank; only the five stored overrides
// are carried forward. The outgoing empty FPS bank contains no device fields.
assert.deepEqual(f.state.input.gyroMotion.presets,{fps:{},racing:{
 motionInput:'joystick-steering',steeringAxis:'roll',accelerometerMultiplier:1,
 motionSensitivityX:1.5,motionSensitivityY:1.5,velocityMode:'default',velocityScale:1,
 innerDeadzone:1,outerDeadzone:0,antiDeadzone:20,gyroWeight:1.8,outputShape:'circle',
 invertHorizontal:false,invertVertical:false,steeringMaxAngle:30,steeringPower:1,steeringDeadzone:0.5,
 aimingSightsMultiplier:0.3,aimingSightsTrigger:'',autoCalibrate:true,responseCurvePoints:null,
 motionSensitivityArray:Array.from({length:49},(_,i)=>[i/48,i/48]),...memories.racing
}});assert.deepEqual(f.state.input.outputTarget,target);assert.equal(f.counts.saves,0);f.stop();});
await check('global gyro OFF keeps selected preset and its memories; ON restores original virtual-stick mode',async()=>{const f=await fixture();f.state.input.outputTarget.gyroEnabled=true;f.state.input.gyroMotion={enabled:true,preset:'steam',activePreset:'steam',virtualPadLink:false,presets:{steam:{motionSensitivityX:42}}};const keep=structuredClone(f.state.input.gyroMotion);assert.equal((await f.edit('gyroEnabled','off')).ok,true);assert.deepEqual({...f.state.input.gyroMotion,enabled:false}, {...keep,enabled:false});assert.equal((await f.edit('gyroEnabled','on')).ok,true);assert.equal(f.state.input.gyroMotion.preset,'steam');assert.equal(f.state.input.gyroMotion.virtualPadLink,false);f.stop();});
await check('disabled virtual target and stale global gyro source are not bypassed',async()=>{for(const disabled of [true,false]){const f=await fixture();if(disabled)f.state.input.outputTarget.persona='disabled';const s=await f.read();if(!disabled)f.state.input.revision++;assert.equal((await f.edit('gyroEnabled','on',s)).ok,false);assert.equal(f.counts.inputSaves,0);f.stop();}});


const activeController=()=>({startProtection:{locked:false,requestId:0,phase:'idle',persona:'steamdeck',remainingMs:0,elapsedMs:0,maxMs:30000,settleMs:10000},state:'active',requestedPersona:'steamdeck',boundPersona:'steamdeck',hostAlive:true,hostEpoch:1,prepared:true,neutralized:true,frameAccepted:true,sourceLive:true,sourceCurrent:true,steamRunning:true});
const protection=(requestId,phase='pending',remainingMs=30000)=>({locked:true,requestId,phase,persona:'steamdeck',remainingMs,elapsedMs:0,maxMs:30000,settleMs:10000,expiresAtUnixMs:Date.now()+remainingMs});
await check('controller cache and live receipts follow the Ready publication',async()=>{
 const f=await fixture();
 const stamp=(publication,output=activeController())=>({virtualOutput:output,
  inputReceiptPowerScope:[f.state.power.generation,f.state.power.suspendSerial,f.state.power.observedNotificationSequence],
  inputReceiptPowerPublicationRevision:publication});
 const push=raw=>{f.state.gamepadState=raw;f.emit('gamepad.state',raw);};
 const publish=async revision=>{f.state.power.publicationRevision=revision;f.emit('power.lifecycleChanged',structuredClone(f.state.power));await flush();};
 try{
  await f.read();
  const initial=f.state.power.publicationRevision;
  push(stamp(initial,{...activeController(),state:'starting',startProtection:protection(3)}));await flush();
  assert.equal((await f.read()).virtualController.locked,true);
  await publish(initial+1);
  assert.equal((await f.read()).virtualController.locked,false,'old cached frame must not lock the sidebar after publication changes');
  assert.equal(f.controllerTimerCount(),0);
  push(stamp(initial,{...activeController(),state:'starting',startProtection:protection(99)}));await flush();
  assert.equal((await f.read()).virtualController.locked,false,'late live frame cannot acquire a new lock');
  push(stamp(initial+2,{...activeController(),startProtection:protection(4,'success')}));await flush();
  assert.equal((await f.read()).virtualController.tone,'pending','future frame waits for the owner');
  f.state.power.publicationRevision=initial+2;
  f.emit('power.lifecycleChanged',structuredClone(f.state.power));await flush();
  assert.equal((await f.read()).virtualController.tone,'on');
  const retired=stamp(initial+2,{...activeController(),state:'starting',startProtection:protection(100)});
  f.state.power.suspendSerial++;
  await publish(initial+3);
  push(retired);await flush();
  assert.equal((await f.read()).virtualController.locked,false,'prior suspend serial cannot lock the sidebar');
  assert.equal((await f.read()).virtualController.tone,'pending');
  f.state.power.publicationRevision=initial+4;
  const reads=f.counts.sharedPowerReads;
  push(stamp(initial+4));await flush();
  assert(f.counts.sharedPowerReads>reads,'a newer frame requests owner readback when the notification is missed');
  assert.equal((await f.read()).virtualController.tone,'on');
 }finally{f.stop();}
});
await check('saved controller intent alone stays unconfirmed; real native ready evidence produces the same success status as YMCC',async()=>{
 const f=await fixture(),pending=await f.read();assert.equal(pending.virtualController.tone,'pending');assert.equal(pending.virtualController.locked,false);
 f.setControllerFrame({virtualOutput:activeController()});f.emit('gamepad.state',f.state.gamepadState);await flush();
 const ready=await f.read();assert.equal(ready.virtualController.text,'虚拟手柄-成功开启');assert.equal(ready.virtualController.tone,'on');assert.equal(f.counts.inputSaves,0);f.stop();
});
await check('native startup protection disables controller selection and denies a forged input command with zero saves',async()=>{
 const f=await fixture();f.setControllerFrame({virtualOutput:{...activeController(),state:'starting',startProtection:protection(4)}});
 const s=await f.read();assert.equal(s.virtualController.locked,true);assert.equal(s.global.fields.padPersona.supported,false);assert.equal(s.virtualController.tone,'pending');
 assert.equal((await f.edit('padPersona','elite',s)).ok,false);assert.equal(f.counts.inputSaves,0);assert.equal(f.controllerTimerCount(),1);f.stop();assert.equal(f.controllerTimerCount(),0);
});
await check('startup view expires at its bounded deadline, does not revive on duplicate telemetry and never reports a saved intent as success',async()=>{
 const f=await fixture();f.setControllerFrame({virtualOutput:{state:'starting',requestedPersona:'steamdeck',startProtection:protection(7)}});
 assert.equal((await f.read()).virtualController.locked,true);f.advanceController(29000);assert.equal((await f.read()).virtualController.locked,true);
 f.advanceController(1000);await flush();const expired=await f.read();assert.equal(expired.virtualController.locked,false);assert.notEqual(expired.virtualController.tone,'on');assert.equal(expired.global.fields.padPersona.supported,true);
 f.emit('gamepad.state',f.state.gamepadState);assert.equal((await f.read()).virtualController.locked,false);assert.equal(f.controllerTimerCount(),0);assert.equal(f.counts.inputSaves,0);f.stop();
});
await check('terminal native success retains the same ten-second settling protection then releases without any automatic input write',async()=>{
 const f=await fixture();f.setControllerFrame({virtualOutput:{...activeController(),startProtection:protection(8,'success')}});
 const s=await f.read();assert.equal(s.virtualController.text,'虚拟手柄-成功开启');assert.equal(s.virtualController.locked,true);
 f.advanceController(10000);assert.equal((await f.read()).virtualController.locked,false);assert.equal(f.counts.inputSaves,0);f.stop();
});
await check('older native request cannot replace a newer startup generation or release its UI lock',async()=>{
 const f=await fixture();f.setControllerFrame({virtualOutput:{state:'starting',requestedPersona:'steamdeck',startProtection:protection(10)}});await f.read();
 f.setControllerFrame({virtualOutput:{...activeController(),startProtection:{...protection(9,'success'),locked:false}}});f.emit('gamepad.state',f.state.gamepadState);
 const s=await f.read();assert.equal(s.virtualController.locked,true);assert.notEqual(s.virtualController.tone,'on');f.stop();assert.equal(f.controllerTimerCount(),0);
});
await check('identical controller telemetry does not invalidate snapshots at input sample rate',async()=>{
 let measuring=false,hostStringifies=0,clockReads=0;
 const clock={get now(){if(measuring)clockReads++;return 0;}};
 const f=await fixture({clock,readHooks:{hostStringify:(...args)=>{if(measuring)hostStringifies++;return JSON.stringify(...args);}}});
 const views=()=>f.replies.filter(r=>r.message.type==='snapshot');
 const push=()=>f.emit('gamepad.state',f.state.gamepadState);
 try{
  f.setControllerFrame({virtualOutput:activeController()});await f.read();push();await flush();
  const before=views().length;
  async function observe(mode){
   const baseline=views().length,initialSaves=f.counts.inputSaves;
   let samples=0;
   hostStringifies=clockReads=0;measuring=true;
   try{
    for(let i=0;i<120;i++){
     if(mode!=='burst')f.setControllerFrame({virtualOutput:activeController()});
     f.state.gamepadState.virtualOutput.sampledAt=i;push();samples++;
     if(mode!=='burst')await flush();
    }
    await flush();
   }finally{measuring=false;}
   const result={samples,hostStringifies,clockReads,extraSnapshots:views().length-baseline,
                 inputSaves:f.counts.inputSaves-initialSaves,timers:f.controllerTimerCount()};
   assert.equal(result.extraSnapshots,0,mode);
   assert.equal(result.inputSaves,0,mode);assert.equal(result.timers,0,mode);
   assert.equal(hostStringifies,0,'Unchanged input samples must not serialize the Decky presentation');
   assert.equal(clockReads,samples,'Each unchanged sample reuses its startup-lock observation');
   return result;
  }
  const burst=await observe('burst'),fresh=await observe('fresh');
  const policy={steamDeckSelfOutputBlocked:true,reason:'physical-steamdeck-self-output-blocked'};
  f.state.virtualPolicy=policy;push();await flush();assert.equal(views().length,before+1);assert.equal(views().at(-1).message.snapshot.virtualController.tone,'warning');
  const blocked=await observe('blocked');
  push();await flush();assert.equal(views().length,before+1);
  policy.steamDeckSelfOutputBlocked=false;policy.reason='';push();await flush();assert.equal(views().length,before+2);assert.equal(views().at(-1).message.snapshot.virtualController.tone,'on');
  f.state.gamepadState.virtualOutput.sourceLive=false;push();await flush();assert.equal(views().length,before+3);assert.equal(views().at(-1).message.snapshot.virtualController.tone,'pending');
  assert.equal(f.counts.inputSaves,0);assert.equal(f.controllerTimerCount(),0);
  const realEdges=views().length-before;
  console.log(JSON.stringify({controllerPresentationMeasurements:{...burst,realEdges,
    inputSaves:f.counts.inputSaves,fresh,blocked}}));
 }finally{f.stop();assert.equal(f.controllerTimerCount(),0);}
});
await check('duplicate controller telemetry never extends or reallocates the active startup and settling timers',async()=>{
 const f=await fixture();
 const push=async phase=>{
  const lease=protection(71,phase);
  // Keep wall time out of the exact monotonic boundary assertions.
  delete lease.expiresAtUnixMs;
  f.setControllerFrame({virtualOutput:{...activeController(),state:phase==='pending'?'starting':'active',startProtection:lease}});
  f.emit('gamepad.state',f.state.gamepadState);await flush();
 };
 try{
  await f.read();await push('pending');
  const initial=f.controllerTimerAudit();
  assert.deepEqual(initial.deadlines,[30000]);
  for(let n=0;n<120;n++){f.advanceController(100);await push('pending');}
  assert.deepEqual(f.controllerTimerAudit(),initial);
  await push('success');
  const settling=f.controllerTimerAudit();
  assert.deepEqual(settling,{created:initial.created+1,deadlines:[22000]});
  for(let n=0;n<120;n++){f.advanceController(80);await push(n%2?'pending':'success');}
  assert.deepEqual(f.controllerTimerAudit(),settling);
  f.advanceController(399);assert.equal((await f.read()).virtualController.locked,true);
  f.advanceController(1);await flush();await push('success');
  assert.equal((await f.read()).virtualController.locked,false);
  assert.deepEqual(f.controllerTimerAudit(),{created:settling.created,deadlines:[]});
  assert.equal(f.counts.inputSaves,0);
 }finally{f.stop();}
});
await check('closing sidebar releases its request-scoped controller deadline timer and never issues a retry',async()=>{
 const f=await fixture();f.setControllerFrame({virtualOutput:{state:'starting',requestedPersona:'steamdeck',startProtection:protection(11)}});await f.read();assert.equal(f.controllerTimerCount(),1);
 f.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId,subscribe:false}});await flush();assert.equal(f.controllerTimerCount(),0);assert.equal(f.counts.inputSaves,0);f.stop();
});

await check('own native startup lease acquired by a successful input commit cannot turn the saved intent into a failed command',async()=>{
 let owner;const f=await fixture({readHooks:{inputCommit:async()=>{owner.setControllerFrame({virtualOutput:{state:'starting',requestedPersona:'elite',startProtection:{...protection(51),persona:'elite'}}});owner.emit('gamepad.state',owner.state.gamepadState);}}});owner=f;
 const r=await f.edit('padPersona','elite');assert.equal(f.counts.inputSaves,1);assert.equal(f.state.input.outputTarget.persona,'elite');assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.result.saved,true);assert.equal(r.result.applied,false);assert.equal(r.result.pending,true);assert.equal((await f.read()).virtualController.locked,true);f.stop();assert.equal(f.controllerTimerCount(),0);
});
for(const mode of ['refused','throws'])await check('a '+mode+' original shortcut-clear keeps durable input truth but never reports active output or automatically retries',async()=>{
 const f=await fixture();f.state.input.applyStatus='active';if(mode==='refused')f.state.shortcutClearResult={ok:false,reason:'virtual-start-protection-active'};else f.state.shortcutClearError=true;
 const r=await f.edit('padPersona','elite');assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.result.saved,true);assert.equal(r.result.applied,false);assert.equal(r.result.pending,true);assert.equal(f.counts.inputSaves,1);assert.equal(f.counts.shortcutClears,1);f.stop();
});


await check('native clear ACK alone arms the same bounded startup timer when the gamepad event feed is delayed',async()=>{
 const observed=[];
 const f=await fixture({readHooks:{controllerProtectionObserved:id=>observed.push(id)}});
 f.state.shortcutClearResult={ok:true,startProtection:{...protection(61),persona:'elite'}};
 const r=await f.edit('padPersona','elite');assert.equal(r.ok,true);assert.equal(r.result.saved,true);assert.equal(f.controllerTimerCount(),1);assert.equal((await f.read()).virtualController.locked,true);
 assert.deepEqual(observed.filter(id=>id===61),[61]);
 f.advanceController(30000);await flush();assert.equal((await f.read()).virtualController.locked,false);assert.equal(f.counts.shortcutClears,1);assert.equal(f.counts.inputSaves,1);f.stop();assert.equal(f.controllerTimerCount(),0);
});

await check('late shortcut clear across unseen sleep preserves the save and drops the runtime receipt',async()=>{
 let f;
 const observed=[];
 f=await fixture({readHooks:{controllerProtectionObserved:id=>observed.push(id),shortcutClear:()=>Object.assign(f.state.power,{
  phase:'suspending',hardwareWritesAllowed:false,notificationPending:true,suspendSerial:4,
  observedNotificationSequence:22,publicationRevision:11,
 })}});
 try{
  Object.assign(f.state.power,{known:true,suspendSerial:3,observedNotificationSequence:21,publicationRevision:10});
  f.state.shortcutClearResult={ok:true,startProtection:{...protection(61),persona:'elite'}};
  const r=await f.edit('padPersona','elite');
  assert.equal(r?.ok,true);
  assert.equal(r.result.saved,true);
  assert.equal(r.result.applied,false);
  assert.equal(r.result.pending,true);
  assert.match(r.result.notice,/运行确认未完成/);
  assert.equal(f.counts.inputSaves,1);
  assert.equal(f.counts.shortcutClears,1);
  assert.equal(f.sharedPowerDiagnostics().snapshot?.observedNotificationSequence,22);
  assert.equal(observed.includes(61),false,'A retired shortcut receipt must not reach controller protection');
 }finally{f.stop();}
});

function activeGyro(f){
 f.state.input.outputTarget.gyroEnabled=true;
 f.state.input.gyroMotion={preset:'fps',activePreset:'fps',enabled:true,virtualPadLink:false,provider:'inert',
  motionMode:'on',motionTrigger:'RB',gyroWeight:1.3,outputStick:'right',motionSensitivityX:1.7,steeringDeadzone:0.25,
  presets:{racing:{gyroWeight:2.1,motionMode:'on',motionTrigger:'',motionInput:'joystick-steering'}}};
}
await check('gyro tuning projects native suppress, persists UI mode, preserves hidden fields and sibling presets',async()=>{
 const f=await fixture();try{
  activeGyro(f);
  const view=(await f.read()).global.tuning;
  assert.equal(view.values.motionMode,'suppress');assert.equal(view.values.motionTrigger,'RB');
  assert.equal(view.values.aimingSightsMultiplier,'0.3');assert.equal(view.values.gyroWeight,'1.3');
  const change=async(key,value)=>{
   const n=f.counts.inputSaves;
   const r=await f.edit('gyro.'+key,value);
   assert.equal(r.ok,true,JSON.stringify(r));assert.equal(f.counts.inputSaves,n+1);
   assert.equal((await f.read()).global.tuning.values[key],value);
  };
  await change('motionMode','on');assert.equal(f.state.input.gyroMotion.motionTrigger,null);
  assert.equal(f.state.input.gyroMotion.steeringDeadzone,0.25);
  assert.equal(f.state.input.gyroMotion.presets.fps.steeringDeadzone,0.25);
  await change('motionMode','off');assert.equal(f.state.input.gyroMotion.motionTrigger,'RB');
  await change('motionTrigger','RT');await change('motionMode','suppress');
  assert.equal(f.state.input.gyroMotion.motionMode,'on');assert.equal(f.state.input.gyroMotion.motionTrigger,'RT');
  await change('aimingSightsTrigger','LB');await change('aimingSightsMultiplier','0');await change('aimingSightsTrigger','');
  assert.equal(f.state.input.gyroMotion.aimingSightsTrigger,null);
  await change('motionInput','joystick-steering');await change('steeringDeadzone','0.8');
  await change('steeringMaxAngle','80');await change('steeringPower','0.2');
  await change('velocityMode','velocity');await change('velocityScale','4.5');
  await change('outputStick','left');await change('gyroWeight','2.8');
  const live=f.state.input.gyroMotion;
  assert.equal(live.presets.fps.motionMode,'suppress');assert.equal(live.presets.fps.gyroWeight,2.8);
  assert.equal(live.presets.fps.motionSensitivityX,1.7);assert.equal(live.presets.fps.provider,undefined);
  assert.equal(live.provider,'inert');assert.equal(live.virtualPadLink,false);
  assert.equal(live.presets.racing.gyroWeight,2.1);
  for(const kind of ['racing','fps'])assert.equal((await f.edit('gyroPreset',kind)).ok,true);
  assert.equal(f.state.input.gyroMotion.gyroWeight,2.8);assert.equal(f.state.input.gyroMotion.motionTrigger,'RT');
  assert.equal(f.counts.saves,0);
 }finally{f.stop();}
});
await check('gyro controls reject conditional fields, invalid steps, stale input, Steam and disabled endpoints',async()=>{
 const f=await fixture();try{
  activeGyro(f);
  for(const [key,value] of [['gyroWeight','3.1'],['gyroWeight','1.05'],['gyroWeight','nan'],['gyroWeight',''],['motionTrigger',''],
    ['motionMode','invalid'],['aimingSightsMultiplier','1.2'],['velocityScale','3'],['steeringPower','2'],['provider','x'],['__proto__','x']]){
    assert.equal((await f.edit('gyro.'+key,value)).ok,false,key);
  }
  const old=await f.read();f.state.input.revision++;
  assert.equal((await f.edit('gyro.gyroWeight','2',old)).ok,false);
  f.state.input.gyroMotion.activePreset='steam';
  assert.equal((await f.read()).global.tuning,undefined);assert.equal((await f.edit('gyro.outputStick','left')).ok,false);
  activeGyro(f);f.state.input.outputTarget.gyroEnabled=false;
  assert.equal((await f.edit('gyro.motionInput','player-space')).ok,false);assert.equal(f.counts.inputSaves,0);
 }finally{f.stop();}
});
await check('two suspensions retire previous virtual controller locks despite late high request ids',async()=>{
 const f=await fixture();
 const p=f.state.power;
 const frame=id=>({virtualOutput:{...activeController(),state:'starting',startProtection:protection(id)},
  inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],
  inputReceiptPowerPublicationRevision:p.publicationRevision});
 const push=async raw=>{f.state.gamepadState=raw;f.emit('gamepad.state',raw);await flush();};
 const publish=async ready=>{
  if(!ready)++p.suspendSerial;
  ++p.publicationRevision;++p.observedNotificationSequence;
  p.phase=ready?'ready':'suspended';p.hardwareWritesAllowed=ready;
  f.emit('power.lifecycleChanged',structuredClone(p));await flush();
 };
 try{
  await f.read();
  const old=[];
  for(let cycle=0;cycle<2;cycle++){
   old.push(frame(900+cycle));
   await push(frame(10+cycle));
   assert.equal((await f.read()).virtualController.locked,true);
   assert.equal(f.controllerTimerCount(),1);
   await publish(false);await publish(true);
   for(const stale of [...old].reverse())await push(stale);
   assert.equal((await f.read()).virtualController.locked,false);
   assert.equal(f.controllerTimerCount(),0);
  }
  await push(frame(12));
  for(const stale of old)await push(stale);
  assert.equal((await f.read()).virtualController.locked,true);
  assert.equal(f.controllerTimerCount(),1);
  assert.equal(f.counts.inputSaves,0);
 }finally{f.stop();}
 assert.equal(f.controllerTimerCount(),0);
});
await check('controller delivery latency and wall rollback cannot renew expired protection',async()=>{
 const start=1800000000000;let wall=start;
 const f=await fixture({readHooks:{controllerWallNow:()=>wall}});
 const push=async(id,phase,expires)=>{
  const lease={...protection(id,phase),expiresAtUnixMs:expires};
  f.setControllerFrame({virtualOutput:{...activeController(),state:phase==='pending'?'starting':'active',startProtection:lease}});
  f.emit('gamepad.state',f.state.gamepadState);await flush();
 };
 try{
  await f.read();
  await push(80,'pending',start-1);
  assert.equal((await f.read()).virtualController.locked,false);
  assert.equal(f.controllerTimerCount(),0);
  let elapsed=0,id=80;
  for(const phase of ['pending','success','failure','cancelled']){
   ++id;wall=start+elapsed;
   const expiry=wall+375;
   await push(id,phase,expiry);
   const armed=f.controllerTimerAudit();
   assert.deepEqual(armed.deadlines,[elapsed+375]);
   f.advanceController(374);wall-=60000;
   await push(id,phase,expiry);
   assert.equal((await f.read()).virtualController.locked,true);
   assert.deepEqual(f.controllerTimerAudit(),armed);
   f.advanceController(1);await flush();elapsed+=375;
   await push(id,phase,expiry+90000);
   assert.equal((await f.read()).virtualController.locked,false);
   assert.deepEqual(f.controllerTimerAudit(),{created:armed.created,deadlines:[]});
  }
  assert.equal(f.counts.inputSaves,0);
 }finally{f.stop();assert.equal(f.controllerTimerCount(),0);}
});
assert(cases.length>0&&[...selected].every(name=>cases.includes(name)),'Unknown global controls case');
writeValidation(path.join(task,'validation/GLOBAL-CONTROLS.json'),JSON.stringify({pass:true,cases:cases.length,results:cases,...(selected.size?{selection:'exact-case',selectedCases:[...selected]}:{}),actualProductionHostRelayAdapter:true,memoryIoBoundaries:true,physicalHardwareWrites:0,realConfigWrites:0},null,2));console.log('Global controls PASS '+cases.length);
