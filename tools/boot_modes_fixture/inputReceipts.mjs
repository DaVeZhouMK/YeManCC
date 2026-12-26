import assert from 'node:assert/strict';
import {compileSettingsConsumer,createSettingsFixture} from '../fixtures/settings_baseline.mjs';

const idle=()=>new Promise(resolve=>setImmediate(resolve));
const settle=async()=>{for(let n=0;n<12;n++)await idle();};
const writes=q=>q.calls.filter(row=>row.op==='settings.update').length;
const result=q=>q.settings.extensions.bootModesStartupResult;
export const evidence=(a,states={})=>{
 const input=a.ports.settings.input,request=a.inputReceipts.inputApplicationRequest(input);
 const proof={protocol:'ymcc.input-application.v1',boot:input.startupObservedBoot,inputRevision:request.revision,
  inputConfigHash:request.hash,persona:request.persona,inputState:request.target?'active':'disabled',
  gyroState:request.gyro?'active':'disabled',runId:request.target?'run-1':'',hostInstanceId:request.target?'host-1':'',
  hostEpoch:request.target?'3':'0',powerGeneration:request.target?'2':'0',outputSequence:request.target?'21':'0',
  sourceSequence:request.target?'20':'0',sourceIdentity:1,sourceTopology:2,
  meaning:'current-config-local-host-frame;not-game-consumption',...states};
 return {inputReceiptPowerScope:[2,0,0],inputReceiptPowerPublicationRevision:a.ports.getSharedPowerLifecycle().publicationRevision,virtualOutput:{requestedPersona:request.persona,boundPersona:request.persona,hostEpoch:3,hostAlive:true,
  prepared:request.target,neutralized:true,frameAccepted:true,sourceLive:true,sourceCurrent:true,
  physicalReturnPending:false,physicalReturnFailed:false,inputApplication:proof}};
};
const start=async(a,id,{target=true,gyro=true,delay=0}={})=>{
 const q=a.ports,doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
 for(const scene of Object.values(doc.scenes)){delete scene.overrides.input;delete scene.overrides.gyro;}
 doc.global.input={...doc.global.input,persona:target?'elite':'disabled',mouse:'off',
  outputTarget:{...doc.global.input.outputTarget,persona:target?'elite':'disabled',buttonMappingEnabled:target,gyroEnabled:gyro}};
 doc.global.gyro={motion:{...doc.global.gyro.motion,enabled:gyro,outputMode:gyro?'right-stick':'disabled'}};
 if(delay)doc.global.softwareLaunch={paths:['C:/fixture/app.exe'],timing:'scene',delay};
 doc.boot=id;doc.bootEnabled=true;q.settings.extensions.bootModes=structuredClone(doc);
 await a.boot.restoreSelectedBootMode();return result(q);
};
const emit=async(a,value=evidence(a))=>{await a.ports.emitMemoryIpc('gamepad.state',value);await settle();};
export async function confirmInputReceipt(a){
 const stop=a.boot.observeBootModeRuntimeReceipts();
 try{await emit(a);}finally{stop();}
}

export async function runInputReceiptCases({test,out,runtimeBundle}){
 await test('four modes keep current gyro device calibration and sensor when applying a saved motion preset',async()=>{
  for(const id of ['global','xbox','steam','xbox-steam'])for(const reset of [false,true]){
   const a=await runtimeBundle(out),q=a.ports;
   try{
    const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
    doc.boot=id;doc.bootEnabled=true;
    doc.global.input.persona='elite';
    doc.global.input.outputTarget.persona='elite';
    const outputShape=reset?'circle':'default';
    const curve=[[0,0.75],[0.2,reset?0.1:0.3],[0.8,0.9],[1,0.4]];
    doc.global.gyro.motion.motionSensitivityArray=structuredClone(curve);
    Object.assign(doc.global.gyro.motion,{enabled:true,outputStick:'left',outputShape,provider:'old-device',
     calibrationId:'old-id',calibration:{offset:9},controllerSensorIndex:0});
    q.settings.extensions.bootModes=structuredClone(doc);
    const device=reset?{provider:null,calibrationId:null,calibration:null}:
     {provider:'controller',calibrationId:'new-id',calibration:{offset:1},controllerSensorIndex:1};
    Object.assign(q.settings.input.gyroMotion,structuredClone(device),{enabled:false,outputStick:'right',outputShape:reset?'default':'circle'});
    if(reset)delete q.settings.input.gyroMotion.controllerSensorIndex;
    await a.boot.restoreSelectedBootMode();
    const motion=q.settings.input.gyroMotion;
    assert.equal(motion.enabled,true);assert.equal(motion.outputStick,'left');
    assert.equal(motion.outputShape,outputShape,id);
    const reopened=(await a.boot.loadBootModes({overviewOnly:true})).document;
    assert.equal(reopened.activeSnapshot.gyro.motion.outputShape,outputShape,id);
    assert.equal(reopened.global.gyro.motion.outputShape,outputShape,id);
    for(const bank of [motion,reopened.activeSnapshot.gyro.motion,reopened.global.gyro.motion])
     assert.deepEqual(bank.motionSensitivityArray,curve,id+' custom sensitivity');
    for(const key of ['provider','calibrationId','calibration','controllerSensorIndex']){
     assert.deepEqual(motion[key],device[key],key);
     assert.deepEqual(q.settings.extensions.bootModes.activeSnapshot.gyro.motion[key],device[key],key);
    }
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
  }
 });
 await test('input receipt repository migration keeps live rear assignments and discards stale mode copies',async()=>{
  const code=await compileSettingsConsumer(process.cwd()),f=createSettingsFixture(code,{});
  const initial=await f.repo.loadSettings();
  const rear={l4:'left',r4:'right',l5:'both',r5:'off'};
  const saved=await f.repo.compareAndSwapInputSettings(initial.input.revision,{outputTarget:{oemRearMap:rear}});
  assert(saved.ok);
  const stale=()=>({input:{outputTarget:{persona:'elite',oemRearMap:{l4:'right'}}}});
  await f.repo.updateSettings(s=>{
   s.extensions.bootModes={schema:1,global:stale(),activeSnapshot:stale(),
    scenes:{steam:{overrides:stale(),rememberedOverrides:stale()}},
    presets:{steam:{custom:{overrides:stale()}}}};
  });
  const disk=f.document(),m=disk.extensions.bootModes;
  for(const snapshot of [m.global,m.activeSnapshot,m.scenes.steam.overrides,m.scenes.steam.rememberedOverrides,m.presets.steam.custom.overrides]){
   assert.equal(snapshot.input.outputTarget.oemRearMap,undefined);
   assert.equal(snapshot.input.outputTarget.persona,'elite');
  }
  assert.deepEqual({...disk.input.outputTarget.oemRearMap},rear);
  assert.equal(disk.input.revision,saved.value.revision);
  assert.equal(disk.input.pendingConfigHash,saved.value.pendingConfigHash);
 });
 await test('input receipt keeps current global OEM rear assignments across stale four-mode snapshots',async()=>{
  for(const id of ['global','xbox','steam','xbox-steam'])for(const cleared of [false,true]){
   const a=await runtimeBundle(out),q=a.ports;
   try{
    q.settings.input.outputTarget.oemRearMap={l4:'right',r4:'left'};
    const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
    doc.boot=id;doc.bootEnabled=true;
    doc.global.input.persona='elite';
    doc.global.input.outputTarget.persona='elite';
    doc.global.input.outputTarget.oemRearMap={l4:'right',r4:'left'};
    q.settings.extensions.bootModes=structuredClone(doc);
    const current={l4:'left',r4:'right',l5:'both',r5:'off'};
    if(cleared)delete q.settings.input.outputTarget.oemRearMap;
    else q.settings.input.outputTarget.oemRearMap=structuredClone(current);
    await a.boot.restoreSelectedBootMode();
    assert.equal(q.settings.input.outputTarget.persona,'elite');
    assert.deepEqual(q.settings.input.outputTarget.oemRearMap,cleared?undefined:current);
    assert.equal(q.settings.extensions.bootModes.global.input.outputTarget.oemRearMap,undefined);
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
  }
 });
 await test('physical Deck never publishes a skipped mouse preset as applied on reopen',async()=>{
  const rows=[];
  for(const id of ['global','xbox','steam','xbox-steam'])for(const path of ['immediate','deferred','direct','blocked','available','reconnected','restart']){
   const a=await runtimeBundle(out),q=a.ports;
   try{
    Object.assign(q.settings.gamepad,{mouseBackend:'ymcc',mouseMode:'auto'});
    Object.assign(q.state.mouse,{backend:'ymcc',mode:'auto',on:false,controlAllowed:false,ymccAvailable:false});
    const supported=path==='available'||path==='reconnected';
    if(supported)Object.assign(q.state.mouse,{controlAllowed:true,ymccAvailable:true});
    q.state.bootPadSnapshot={virtualTargetPolicy:{steamDeckSelfOutputBlocked:!supported}};
    if(path==='deferred'||path==='reconnected')q.state.boundPersona='steamdeck';
    q.settings.input.outputTarget.persona='disabled';
    const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
    const persona=path==='direct'?'disabled':path==='blocked'?'steamdeck':'elite';
    const choice={persona,mouse:'auto',mouseBackend:'ymcc'};
    // Global follows gamepad settings; only scene overrides own a desktop preset.
    const preset=id==='global'?undefined:2;
    if(id==='global')doc.global.input={...doc.global.input,...choice};
    else doc.scenes[id].overrides.input={...choice,desktopMousePreset:preset};
    if(path==='direct'){
     const gyro={motion:{...doc.global.gyro.motion,enabled:true,activePreset:'steam',preset:'steam'}};
     if(id==='global')doc.global.gyro=gyro;
     else doc.scenes[id].overrides.gyro=gyro;
    }
    if(path==='restart'){
     Object.assign(q.settings.input,{startupObservedBoot:'fixture-windows-boot-1',startupRuntimeOff:true});
     q.state.mouse.desktopMousePreset=3;
     doc.activeSnapshot.input.desktopMousePreset=3;
    }
    doc.boot=id;doc.bootEnabled=true;q.settings.extensions.bootModes=structuredClone(doc);
    await a.boot.restoreSelectedBootMode();await settle();
    if(path==='deferred'||path==='reconnected'){
     assert(result(q).pending.some(s=>s.includes('等待提供程序连接')));
     q.state.boundPersona=null;
     await q.emitMemoryIpc('mouseMode.changed',{});await settle();
    }
    const saved=q.settings.extensions.bootModes;
    if(path==='restart')assert(!q.calls.some(c=>c.op==='input.cas'));
    assert.equal(saved.activeSnapshot.input.persona,persona==='elite'&&path!=='restart'?'elite':'disabled');
    if(persona==='elite'&&path!=='restart')assert.equal(result(q).skipped.some(s=>s.includes('Steam Deck 真机')),!supported);
    assert.equal(result(q).applied.includes('模拟鼠标'),supported);
    assert.equal(q.calls.some(c=>c.op.startsWith('mouse.')),supported);
    if(supported)assert.equal(q.state.mouse.desktopMousePreset,preset);
    assert.equal(q.ipcListenerCount('mouseMode.changed'),0);
    const reopened=(await a.boot.loadBootModes({overviewOnly:true})).document;
    for(const value of [saved,reopened]){
     const requested=id==='global'?value.global.input:value.scenes[id].overrides.input;
     if(path==='direct'){
      const gyro=id==='global'?value.global.gyro:value.scenes[id].overrides.gyro;
      assert.equal(gyro.motion.enabled,true);
      assert.equal(gyro.motion.activePreset,'steam');
      assert.equal(value.activeSnapshot.gyro.motion.enabled,false);
     }
     assert.equal(requested.desktopMousePreset,preset);
     assert.equal(requested.persona,persona);
     assert.equal(requested.mouse,id!=='global'&&persona==='steamdeck'?'steamdeck':'auto',id+' '+path+' requested mouse');
     assert.equal(requested.mouseBackend,'ymcc');
     assert.equal(value.activeSnapshot.input.mouse,supported?'auto':null,id+' '+path+' mouse');
     assert.equal(value.activeSnapshot.input.desktopMousePreset,supported?preset:undefined,id+' '+path+' preset');
    }
    rows.push({id,path});
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
  }
  return rows;
 });
 await test('physical Deck retires deferred mouse after Steam releases a masked backend',async()=>{
  for(const id of ['global','xbox','steam','xbox-steam']){
   const a=await runtimeBundle(out),q=a.ports;
   try{
    Object.assign(q.settings.gamepad,{mouseBackend:'ymcc',mouseMode:'auto'});
    Object.assign(q.state.mouse,{backend:'ymcc',mode:'auto',on:false,controlAllowed:false,ymccAvailable:false});
    q.state.boundPersona='steamdeck';
    q.settings.input.outputTarget.persona='disabled';
    await start(a,id,{target:true,gyro:false});
    await settle();
    assert(result(q).pending.some(s=>s.includes('等待提供程序连接')));
    q.state.boundPersona=null;
    await q.emitMemoryIpc('mouseMode.changed',{});await settle();
    assert(result(q).skipped.some(s=>s.includes('Steam Deck 真机')));
    assert(!result(q).pending.some(s=>s.includes('模拟鼠标')));
    assert(!result(q).applied.includes('模拟鼠标'));
    assert.equal(q.settings.gamepad.mouseMode,'auto');
    assert(!q.calls.some(c=>c.op.startsWith('mouse.')));
    assert.equal(q.ipcListenerCount('mouseMode.changed'),0);
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
  }
 });
 await test('physical Deck skips unavailable YMCC mouse only with confirmed capability across four modes',async()=>{
  for(const id of ['global','xbox','steam','xbox-steam'])for(const deck of [true,false]){
   const a=await runtimeBundle(out),q=a.ports;
   try{
    Object.assign(q.settings.gamepad,{mouseBackend:'ymcc',mouseMode:'auto'});
    Object.assign(q.state.mouse,{backend:'ymcc',mode:'auto',on:false,controlAllowed:false,
     ymccAvailable:!deck,reason:'backend_stopped'});
    q.settings.input.outputTarget.persona='disabled';
    const r=await start(a,id,{target:true,gyro:false});
    assert.equal(q.settings.input.outputTarget.persona,'elite');
    assert.equal(r.skipped.some(s=>s.includes('Steam Deck 真机')),deck);
    assert.equal(r.pending.some(s=>s.includes('等待提供程序连接')),!deck);
    assert.equal(q.settings.gamepad.mouseMode,'auto');
    assert.equal(q.settings.gamepad.mouseBackend,'ymcc');
    assert(!q.calls.some(c=>c.op.startsWith('mouse.')));
   }finally{a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
  }
 });
 await test('input receipt validates native schema, exact counters, enclosing Host and immutable request',async()=>{
  const a=await runtimeBundle(out),p=a.inputReceipts,raw=evidence(a);
  assert(p.inputApplicationFromGamepad(raw));
  for(const patch of [{protocol:'old'},{inputRevision:1.1},{inputConfigHash:'sha256:no'},{boot:''},{hostEpoch:'03'},
   {hostEpoch:'18446744073709551616'},{powerGeneration:'0'},{sourceSequence:1},{sourceIdentity:-1},
   {sourceTopology:4294967296},{runId:''},{hostInstanceId:''},{persona:'disabled'},
   {inputState:'waiting',gyroState:'active'},{meaning:'game-consumed'}])
   assert.equal(p.inputApplicationFromGamepad({virtualOutput:{...raw.virtualOutput,inputApplication:{...raw.virtualOutput.inputApplication,...patch}}}),undefined,JSON.stringify(patch));
  for(const patch of [{boundPersona:'steamdeck'},{requestedPersona:'steamdeck'},{hostEpoch:4},{prepared:false},
   {hostAlive:false},{neutralized:false},{sourceLive:false},{sourceCurrent:false},{frameAccepted:false},
   {physicalReturnPending:true},{physicalReturnFailed:true},{physicalReturnPending:undefined},
   {physicalReturnFailed:undefined},{physicalReturnPending:0},{physicalReturnFailed:'false'}])
   assert.equal(p.inputApplicationFromGamepad({virtualOutput:{...raw.virtualOutput,...patch}}),undefined,JSON.stringify(patch));
  const sample=raw.virtualOutput.inputApplication;
  for(const field of ['hostEpoch','powerGeneration','outputSequence','sourceSequence']){
   for(const value of ['1','9999999999999999999','18446744073709551615']){
    assert.equal(p.readInputApplicationProof({...sample,[field]:value})?.[field],value);
   }
   for(const value of ['0','01','+1',' 1','1.0','1e1','18446744073709551616','100000000000000000000',1]){
    assert.equal(p.readInputApplicationProof({...sample,[field]:value}),undefined);
   }
   for(const inputState of ['waiting','disabled']){
    assert.equal(p.readInputApplicationProof({...sample,inputState,gyroState:'disabled',[field]:'0'})?.[field],'0');
   }
  }
  const proof=p.inputApplicationFromGamepad(raw);raw.virtualOutput.inputApplication.hostEpoch='99';assert.equal(proof.hostEpoch,'3');
  const request=p.inputApplicationRequest(a.ports.settings.input);assert.equal(p.readInputApplicationRequest(request).hash,request.hash);
  assert.equal(p.readInputApplicationRequest({...request,revision:-1}),undefined);
  // A contradictory durable gyro request is still pending; never invent active output.
  a.ports.settings.input.outputTarget={persona:'disabled',gyroEnabled:true};a.ports.settings.input.gyroMotion.enabled=true;
  const contradictory=p.inputApplicationRequest(a.ports.settings.input);assert.equal(contradictory.target,false);assert.equal(contradictory.gyro,true);
  assert(p.readInputApplicationRequest(contradictory));
  return {malformedProofs:15,staleHostEnvelopes:15,primitiveCopy:true,contradictoryIntentNotActivated:true};
 });
 await test('input receipt confirms input and gyro separately in all four modes without replay or duplicate writes',async()=>{
  const rows=[];
  for(const id of ['global','xbox','steam','xbox-steam']){
   const a=await runtimeBundle(out),q=a.ports;await start(a,id);const stop=a.boot.observeBootModeRuntimeReceipts();
   try{
    await settle();assert.equal(result(q).modules.input.state,'saved');assert.equal(result(q).modules.gyro.state,'saved');
    const legacy=structuredClone(result(q));
    for(const module of ['input','gyro']){legacy.modules[module].state='active';delete legacy.modules[module].proof;}
    legacy.status='applied';legacy.pending=[];legacy.applied=['虚拟手柄','陀螺仪'];
    const visible=a.model.normalizeBootStartupResult(legacy,legacy.boot);assert.equal(visible.status,'partial');
    assert.equal(visible.modules.input.state,'saved');assert.equal(visible.modules.gyro.state,'saved');
    q.settings.extensions.bootModesStartupResult=visible;
    const actions=q.calls.filter(row=>!['settings.update','ipc.power.lifecycle','ipc.input.shortcutRuntime.get','ipc.input.gameOverride.session'].includes(row.op)).length;
    await emit(a,evidence(a,{gyroState:'waiting'}));
    assert.equal(result(q).modules.input.state,'active');assert.equal(result(q).modules.gyro.state,'saved');
    assert.equal(q.settings.input.applyStatus,'host-acknowledged');assert.notEqual(q.settings.input.appliedRevision,q.settings.input.revision);
    assert.equal(result(q).pending.filter(row=>row.includes('本次配置的原生')).length,1);
    await emit(a);assert.equal(result(q).modules.gyro.state,'active');
    assert.equal(q.settings.input.applyStatus,'active');assert.equal(q.settings.input.appliedRevision,q.settings.input.revision);
    assert.equal(q.settings.input.appliedConfigHash,result(q).modules.input.requested.inputApplication.hash);
    assert(!result(q).pending.some(row=>row.includes('本次配置的原生')));
    const count=writes(q);for(let n=0;n<5;n++)await emit(a);assert.equal(writes(q),count);
    assert.equal(q.calls.filter(row=>!['settings.update','ipc.power.lifecycle','ipc.input.shortcutRuntime.get','ipc.input.gameOverride.session'].includes(row.op)).length,actions);
    rows.push({mode:id,separateInputGyro:true,duplicateWrites:0,businessReplays:0});
   }finally{stop();a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();}
   assert.equal(q.ipcListenerCount('gamepad.state'),0);assert.equal(q.ipcListenerCount('input.shortcutRuntime'),0);
  }
  return rows;
 });
 await test('input receipt retires a write on same-scope Ready republication',async()=>{
  const rows=[];
  for(const mode of ['native-rejects','late-commit']){
   const a=await runtimeBundle(out),q=a.ports;await start(a,'steam');
   const stop=a.boot.observeBootModeRuntimeReceipts(),events=[];
   const listener=event=>events.push(event.detail);
   window.addEventListener('boot-mode:changed',listener);
   let commits=0;
   try{
    await settle();
    const base=writes(q),revision=q.defaultReceiptPower.publicationRevision;
    const republish=()=>q.emitMemoryIpc('power.lifecycleChanged',{...q.defaultReceiptPower,publicationRevision:revision+1});
    q.hooks.inputReceiptCommit=()=>{if(mode==='native-rejects')throw new q.SettingsPowerSuperseded();};
    q.hooks.scopedInputReceiptAfterCommit=async(_draft,permit)=>{
     assert.equal(permit.wire.powerPublicationRevision,revision);commits++;
     await republish();assert.equal(permit.current(),false);
    };
    const raw=evidence(a);await emit(a,raw);
    if(mode==='native-rejects')await republish();
    await settle();
    assert.equal(writes(q),base+1);assert.equal(events.length,0);
    assert.equal(commits,Number(mode==='late-commit'));
    assert.equal(result(q).modules.input.state,commits?'active':'saved');
    rows.push({mode,writes:1,commits,events:0});
   }finally{window.removeEventListener('boot-mode:changed',listener);stop();}
  }
  return rows;
 });
 await test('input receipt joins only its matching Ready publication',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');
  const stop=a.boot.observeBootModeRuntimeReceipts();
  const publish=async publicationRevision=>{
   const value={...q.defaultReceiptPower,publicationRevision};
   q.state.powerLifecycle=value;
   await q.emitMemoryIpc('power.lifecycleChanged',value);await settle();
  };
  try{
   await settle();
   const baseline=writes(q),proof=outputSequence=>evidence(a,{outputSequence});
   await publish(2);
   await emit(a,{...proof('21'),inputReceiptPowerPublicationRevision:1});
   await emit(a,{...proof('21'),inputReceiptPowerPublicationRevision:undefined});
   assert.equal(writes(q),baseline,'old or unversioned receipts cannot write');
   await emit(a,{...proof('23'),inputReceiptPowerPublicationRevision:4});
   await emit(a,{...proof('22'),inputReceiptPowerPublicationRevision:3});
   await publish(3);
   assert.equal(writes(q),baseline,'an older future frame cannot replace the buffered publication');
   await publish(4);
   assert.equal(result(q).modules.input.proof?.outputSequence,'23');
   assert.equal(writes(q),baseline+1);
  }finally{stop();}
  const missed=await runtimeBundle(out),m=missed.ports;await start(missed,'global');
  const stopMissed=missed.boot.observeBootModeRuntimeReceipts();
  try{
   await settle();
   const baseline=writes(m),reads=m.calls.filter(row=>row.op==='ipc.power.lifecycle').length;
   const next={...m.defaultReceiptPower,publicationRevision:2};
   const frame={...evidence(missed,{outputSequence:'24'}),inputReceiptPowerPublicationRevision:2};
   m.state.powerLifecycle=next;
   await emit(missed,frame);
   assert(m.calls.filter(row=>row.op==='ipc.power.lifecycle').length>reads,'a newer frame requests owner readback');
   assert.equal(result(m).modules.input.proof?.outputSequence,'24');
   assert.equal(writes(m),baseline+1,'the owner readback admits the frame once without a broadcast');
  }finally{stopMissed();}
  return {oldRejected:true,unversionedRejected:true,newestJoined:true,missedBroadcastReadback:true};
 });
 await test('input receipt OFF waits for real stop and never invents Host acknowledgement in four modes',async()=>{
  const rows=[];
  for(const id of ['global','xbox','steam','xbox-steam']){
   const a=await runtimeBundle(out),q=a.ports;await start(a,id,{target:false,gyro:false});const stop=a.boot.observeBootModeRuntimeReceipts();
   try{
    await settle();await emit(a,evidence(a,{inputState:'waiting'}));
    assert.equal(result(q).modules.input.state,'saved');assert.equal(result(q).modules.gyro.state,'disabled');
    // A stale OFF proof must not outrun a failed or quarantined return.
    for(const field of ['physicalReturnPending','physicalReturnFailed']){
     const premature=evidence(a);
     premature.virtualOutput[field]=true;
     const count=writes(q);
     await emit(a,premature);
     assert.equal(writes(q),count);
     assert.equal(result(q).modules.input.state,'saved');
     assert.notEqual(q.settings.input.applyStatus,'safe-stop');
    }
    await emit(a);assert.equal(result(q).modules.input.state,'disabled');assert.equal(q.settings.input.applyStatus,'safe-stop');
    assert.equal(q.settings.input.hostAcknowledgedRevision,null);assert.equal(q.settings.input.hostAcknowledgedConfigHash,null);
    assert.notEqual(q.settings.input.appliedRevision,q.settings.input.revision);rows.push({mode:id,offConfirmed:true,hostAckInvented:false});
   }finally{stop();}
  }
  return rows;
 });
 await test('input receipt rejects stale boot revision hash persona and accepts next-boot draft without adopting it',async()=>{
  if(process.argv.includes('--future-schema-boundary')){
   const rows=[];
   for(const id of ['global','xbox','steam','xbox-steam']){
    const a=await runtimeBundle(out),q=a.ports;await start(a,id);const stop=a.boot.observeBootModeRuntimeReceipts();
    try{
     await settle();q.settings.extensions.bootModes.schema=99;const before=structuredClone(q.settings),count=writes(q);
     await emit(a);assert.deepEqual(q.settings,before,'input owner must preserve future mode schema');assert.equal(writes(q),count);
     q.settings.extensions.bootModes.schema=1;await emit(a,evidence(a,{outputSequence:'22'}));
     assert.equal(result(q).modules.input.state,'active');assert.equal(result(q).modules.gyro.state,'active');
     rows.push({mode:id,futureSchemaUnchanged:true,currentSchemaRecovery:true});
    }finally{stop();stop();}
   }
   return rows;
  }
  const a=await runtimeBundle(out),q=a.ports;await start(a,'steam');const stop=a.boot.observeBootModeRuntimeReceipts();
  try{
   await settle();const count=writes(q);
   for(const patch of [{boot:'old'},{inputRevision:q.settings.input.revision-1},{inputConfigHash:'sha256:'+'a'.repeat(64)},{persona:'steamdeck'}])await emit(a,evidence(a,patch));
   assert.equal(writes(q),count);const mode=q.settings.extensions.bootModes;mode.current='xbox';await emit(a);assert.equal(writes(q),count);
   mode.current='steam';await emit(a,evidence(a,{outputSequence:'22'}));
   assert.equal(result(q).modules.input.state,'active');
   const before=structuredClone(result(q));before.modules.input={...before.modules.input,state:'saved'};delete before.modules.input.proof;
   q.settings.extensions.bootModesStartupResult=before;
   mode.revision++;mode.boot='xbox';await emit(a,evidence(a,{outputSequence:'23'}));
   assert.equal(result(q).modules.input.state,'active');assert.equal(result(q).mode,'steam');assert.equal(mode.boot,'xbox');
   return {staleProofsRejected:4,currentModeFence:true,nextBootDraftIndependent:true};
  }finally{stop();}
 });
 await test('input receipt suppresses unknown temporary owners while ignoring retired game overlays',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');
  let release;const held=new Promise(resolve=>release=resolve);let reads=0;q.hooks.shortcutRead=()=>++reads===1?held:undefined;
  const stop=a.boot.observeBootModeRuntimeReceipts();
  try{
   await emit(a);assert.equal(result(q).modules.input.state,'saved');
   const normal={active:false,persona:'elite',virtualEnabled:true,gyroEnabled:true};
   q.state.shortcutRuntime={...normal,active:true};
   await q.emitMemoryIpc('input.shortcutRuntime',q.state.shortcutRuntime);release();await settle();
   await emit(a,evidence(a,{outputSequence:'22'}));assert.equal(result(q).modules.input.state,'saved');
   q.state.shortcutRuntime=normal;
   await q.emitMemoryIpc('input.shortcutRuntime',normal);await settle();assert.equal(result(q).modules.input.state,'saved');
   q.settings.input.gameOverride={sessionId:'fixture-native-session-1',identity:'game-1',outputTarget:{persona:'elite'},gyroMotion:{enabled:true}};
   const request=a.inputReceipts.inputApplicationRequest(q.settings.input);
   for(const row of ['input','gyro'])result(q).modules[row].requested.inputApplication=structuredClone(request);
   await emit(a);assert.equal(result(q).modules.input.state,'active');
   q.settings.input.gameOverride.sessionId='old-session';const changed=a.inputReceipts.inputApplicationRequest(q.settings.input);
   for(const row of ['input','gyro'])result(q).modules[row].requested.inputApplication=structuredClone(changed);
   await emit(a);assert.equal(result(q).modules.input.state,'active');
   assert.equal(q.calls.filter(row=>row.op==='ipc.input.gameOverride.session').length,0);
   return {unknownOwnerRejected:true,lateInitialReadRejected:true,temporaryRejected:true,matchingSessionOverlayIgnored:true,staleGameNotOwner:true};
  }finally{release();stop();}
 });
 await test('input receipt retires a queued commit and rejoins an out-of-order Ready',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');
  const stop=a.boot.observeBootModeRuntimeReceipts();
  let release;
  try{
   await settle();
   let entered;
   const atCommit=new Promise(resolve=>entered=resolve);
   const hold=new Promise(resolve=>release=resolve);
   q.hooks.inputReceiptCommit=async()=>{entered();await hold;};
   const old=evidence(a);
   await emit(a,old);await atCommit;
   const resumed={...q.defaultReceiptPower,generation:3,suspendSerial:1,observedNotificationSequence:2,publicationRevision:3};
   const suspending={...resumed,phase:'suspending',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2};
   const power=async value=>{q.state.powerLifecycle=value;await q.emitMemoryIpc('power.lifecycleChanged',value);await settle();};
   await power(suspending);release();await settle();delete q.hooks.inputReceiptCommit;
   assert.equal(result(q).modules.input.state,'saved','suspend retires a receipt waiting to commit');
   await emit(a,old);assert.equal(result(q).modules.input.state,'saved');
   const fresh={...evidence(a,{powerGeneration:'3'}),inputReceiptPowerScope:[3,1,2],inputReceiptPowerPublicationRevision:resumed.publicationRevision};
   await emit(a,fresh);assert.equal(result(q).modules.input.state,'saved','early current proof cannot open admission');
   await emit(a,old);
   await power(resumed);
   assert.equal(result(q).modules.input.state,'active','matching public Ready can consume the early current proof');
   const count=writes(q);await emit(a,old);await emit(a,fresh);assert.equal(writes(q),count);
   return {retiredCommit:true,oldScopeRejected:true,earlyCurrentScopeRecovered:true,duplicateWrites:0};
  }finally{release?.();stop();}
 });
 await test('input receipt does not cross a confirmed suspend at the same scope',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');
  const stop=a.boot.observeBootModeRuntimeReceipts();
  const publish=async value=>{q.state.powerLifecycle=value;await q.emitMemoryIpc('power.lifecycleChanged',value);await settle();};
  try{
   await settle();
   const ready={...q.defaultReceiptPower,generation:3,suspendSerial:1,observedNotificationSequence:2,publicationRevision:5};
   await publish({...ready,phase:'resuming',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:3});
   const old={...evidence(a,{powerGeneration:'3',outputSequence:'22'}),inputReceiptPowerScope:[3,1,2],inputReceiptPowerPublicationRevision:ready.publicationRevision};
   await emit(a,old);
   assert.equal(result(q).modules.input.state,'saved');
   await publish({...ready,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:4});
   await emit(a,old);
   const count=writes(q);
   await publish(ready);
   assert.equal(result(q).modules.input.state,'saved','Ready may not use a proof invalidated by confirmed suspend');
   assert.equal(writes(q),count);
   await emit(a,{...evidence(a,{powerGeneration:'3',outputSequence:'23'}),inputReceiptPowerScope:[3,1,2]});
   assert.equal(result(q).modules.input.proof.outputSequence,'23');
   return {retiredProofDidNotCommit:true,freshProofCommitted:true};
  }finally{stop();}
 });
 await test('input receipt survives a rejected old commit after public Ready',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');
  const stop=a.boot.observeBootModeRuntimeReceipts();
  let release;
  try{
   await settle();
   let entered;
   const atCommit=new Promise(resolve=>entered=resolve);
   const hold=new Promise(resolve=>release=resolve);
   let attempts=0;
   q.hooks.inputReceiptCommit=async()=>{
    if(++attempts!==1)return;
    entered();await hold;throw Error('old commit response lost');
   };
   await emit(a,evidence(a));await atCommit;
   const ready={...q.defaultReceiptPower,generation:3,suspendSerial:1,observedNotificationSequence:2,publicationRevision:3};
   for(const value of [{...ready,phase:'suspending',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2},ready]){
    q.state.powerLifecycle=value;await q.emitMemoryIpc('power.lifecycleChanged',value);await settle();
   }
   const fresh={...evidence(a,{powerGeneration:'3',outputSequence:'22'}),inputReceiptPowerScope:[3,1,2]};
   await emit(a,fresh);
   assert.equal(result(q).modules.input.state,'saved');
   release();await settle();
   assert.equal(result(q).modules.input.state,'active','new Ready proof must survive the rejected old commit');
   assert.equal(result(q).modules.input.proof.outputSequence,'22');
   await emit(a,fresh);assert.equal(attempts,2);
   return {oldCommitRejected:true,currentProofSaved:true,duplicateWrites:0};
  }finally{release?.();stop();}
 });
 await test('performance receipt rejects a reused PID and accepts the current game only',async()=>{
  const a=await runtimeBundle(out),q=a.ports;q.state.performanceOwnership='none';
  const startup=await start(a,'global');
  assert.equal(startup.modules.performance.state,'waiting');
  const stop=a.boot.observeBootModeRuntimeReceipts();
  try{
   await settle();
   q.state.policyGame={pid:42,processCreated:'200',path:'Q:/Fixture.exe',identityGeneration:2};
   const schedule=q.settings.performanceSchedule;
   const send=async(birth,generation,owner=['global',true,true],withContext=true,older=false,previousClaim=false)=>{
    const identity=JSON.stringify([42,birth,'q:/fixture.exe',generation]);
    const signature=q.performanceConsumptionSignature(owner,identity,'ac',q.settings.rtss.frameRates.ac.fps,schedule.controls.ac,schedule.powerSchemes.ac);
    const context={generation:q.getSettingsGeneration(),boot:startup.boot,mode:startup.mode,sourceRevision:startup.sourceRevision,revision:startup.revision,writeId:q.settings.extensions.bootModesClaimWriteId??null};
    if(older){
     context.revision--;assert(context.revision>=0);
     if(older==='steam')context.mode='steam';
    }
    if(previousClaim)context.writeId='retired-claim';
    await q.emitMemoryIpc('performance.applied',{signature,context:withContext?context:undefined});await settle();
   };
   await send('100',2);assert.equal(result(q).modules.performance.state,'waiting');
   await send('200',1);assert.equal(result(q).modules.performance.state,'waiting');
   // The active game can change before any replacement performance event arrives.
   const game=q.state.policyGame;
   for(const replacement of [null,{...game,processCreated:'201'},{...game,identityGeneration:3}]){
    let reached=false;
    q.hooks.inputReceiptCommit=()=>{reached=true;q.state.policyGame=replacement;};
    try{
     await send('200',2);
     assert(reached,'old game must reach commit before handoff');
     assert.equal(result(q).modules.performance.state,'waiting','retired game confirmed the global boot receipt');
    }finally{delete q.hooks.inputReceiptCommit;q.state.policyGame=game;}
   }
   for(const withContext of [true,false]){
    let releaseGlobal;
    const pauseGlobal=new Promise(resolve=>releaseGlobal=resolve);
    let saving=false;
    q.hooks.settingsWrite=async()=>{saving=true;await pauseGlobal;};
    try{
     await send('200',2);assert(saving);
     await send('200',2,['dedicated','fixture.exe'],withContext);
    }finally{releaseGlobal();}
    await settle();assert.equal(result(q).modules.performance.state,'waiting','dedicated ownership supersedes the global receipt, context='+withContext);
   }
   let release;
   const hold=new Promise(resolve=>release=resolve);
   let entered=false;
   q.hooks.settingsWrite=async()=>{entered=true;await hold;};
   try{
    await send('200',2);assert(entered,'current receipt did not reach the write');
    await send('100',2);
    await send('100',2,['dedicated','fixture.exe'],false);
    await send('200',2,['global',true,true],true,true);
    await send('200',2,['global',true,true],true,false,true);
    await send('200',2,['global',true,true],true,'steam');
   }finally{release();}
   await settle();assert.equal(result(q).modules.performance.state,'active');
   assert(!result(q).pending.some(item=>item.startsWith('性能调度：')));
   // Start a new pending write, then replace its persisted claim before it commits.
   result(q).modules.performance.state='waiting';
   let releasePrior,attempts=0;
   const heldPrior=new Promise(resolve=>releasePrior=resolve);
   q.hooks.settingsWrite=async()=>{if(++attempts===1)await heldPrior;};
   const committed=[];
   q.hooks.scopedInputReceiptAfterCommit=draft=>committed.push(draft.extensions.bootModesClaimWriteId);
   try{
    await send('200',2);assert.equal(attempts,1);
    q.settings.extensions.bootModesClaimWriteId='successor-claim';
    await Promise.all([send('200',2),send('200',2,['dedicated','fixture.exe'])]);
   }finally{releasePrior();}
   await settle();
   assert.equal(result(q).modules.performance.state,'waiting','successor dedicated receipt must supersede concurrent global receipt');
   assert.deepEqual(committed,[]);
   await Promise.all([send('200',2,['dedicated','fixture.exe']),send('200',2)]);
   await settle();
   assert.equal(result(q).modules.performance.state,'active');
   assert.deepEqual(committed,['successor-claim']);
   result(q).modules.performance.state='waiting';
   let releaseSecond;
   const heldSecond=new Promise(resolve=>releaseSecond=resolve);
   let secondStarted=false;
   q.hooks.settingsWrite=async()=>{secondStarted=true;await heldSecond;};
   try{
    await send('200',2);assert(secondStarted);
    q.settings.extensions.bootModesClaimWriteId='third-claim';
    await Promise.all([send('200',2),send('200',2,['dedicated','fixture.exe'],true,true)]);
   }finally{releaseSecond();}
   await settle();
   assert.equal(result(q).modules.performance.state,'active','older revision cannot retire the new claim during its read');
   assert.deepEqual(committed,['successor-claim','third-claim']);
   // Native already committed: do not undo disk or broadcast the retired receipt.
   result(q).modules.performance.state='waiting';
   let publications=0,afterCommit=0;
   const published=()=>publications++;
   window.addEventListener('boot-mode:changed',published);
   q.hooks.scopedInputReceiptAfterCommit=()=>{afterCommit++;q.state.policyGame=null;};
   try{
    await send('200',2);
    assert.equal(afterCommit,1);
    assert.equal(result(q).modules.performance.state,'active');
    assert.equal(publications,0,'a retired game must not publish a stale success');
   }finally{window.removeEventListener('boot-mode:changed',published);}
  }finally{stop();}
 });
 await test('performance receipt survives a rejected old commit after public Ready',async()=>{
  const {createPerformanceMemoryFixture}=await import('../fixtures/performance_memory_fixture.mjs');
  for(const side of ['ac','dc'])for(const mode of ['manual','auto']){
   const ports={},f=createPerformanceMemoryFixture({side,mode,ports}),proofs=[];
   ports.afterTdpWrite=()=>{f.sourceMode.value=side==='ac'?'dc':'ac';f.sourceMode.value=side;};
   const stop=f.schedule.onContinuousPerformanceApplied(signature=>proofs.push(signature));
   try{
    await assert.rejects(f.schedule.restorePerformanceScheduleIfConfigured(side,{withReceipt:true,restoreRemembered:true}),
      err=>err instanceof f.schedule.SkipApplyError,side+' '+mode+' must retire the initial restore');
    assert.equal(f.hardwareWrites.filter(r=>r.kind==='tdp').length,1);
    assert.equal(proofs.length,0);
    delete ports.afterTdpWrite;
    const fresh=await f.schedule.restorePerformanceScheduleIfConfigured(side,{withReceipt:true,restoreRemembered:true});
    assert.equal(fresh.applied,true);
    assert.equal(proofs.length,1);
   }finally{stop();}
  }
  for(const side of ['ac','dc'])for(const edge of ['same','before','during','unknown']){
   const ports={beforeTdpWrite:()=>{throw Error('fixture: TDP readback mismatch')}};
   const f=createPerformanceMemoryFixture({side,ports});
   const proofs=[];
   const stop=f.schedule.onContinuousPerformanceApplied(signature=>proofs.push(signature));
   const change=()=>{
    f.sourceMode.value=edge==='unknown'?null:side==='ac'?'dc':'ac';
    f.sourceMode.value=side;
   };
   try{
    const partial=await f.schedule.restorePerformanceScheduleIfConfigured(side,{withReceipt:true,restoreRemembered:true});
    assert.equal(partial.application.cpu,'applied');
    assert.equal(partial.application.tdp.ok,false);
    assert.equal(proofs.length,0);
    delete ports.beforeTdpWrite;
    if(edge==='before')change();
    if(edge==='during'||edge==='unknown')ports.afterTdpWrite=change;
    const start=f.hardwareWrites.length;
    const confirmed=await f.reconcileResidentTdp();
    assert.equal(proofs.length,Number(edge==='same'),side+' '+edge+' mixed CPU and TDP from different power intervals');
    assert.equal(confirmed,edge==='same'||edge==='before',side+' '+edge+' stale TDP ACK');
    assert.deepEqual(f.hardwareWrites.slice(start).map(row=>row.kind),['tdp']);
   }finally{stop();}
  }
  for(const side of ['ac','dc']){
   const f=createPerformanceMemoryFixture({side});
   const proofs=[];
   const unwatch=f.schedule.onContinuousPerformanceApplied((signature,_context,permit)=>proofs.push({signature,permit}));
   try{
    await f.schedule.restorePerformanceScheduleIfConfigured(side,{withReceipt:true,restoreRemembered:true});
    assert.equal(proofs.length,1,side+' missing original performance receipt');
    const {signature,permit}=proofs[0];
    assert.equal(JSON.parse(signature)[2],side);
    assert.equal(permit.current(),true);
    const writes=f.hardwareWrites.length;
    const same=await f.schedule.restorePerformanceScheduleIfConfigured(side,{withReceipt:true,restoreRemembered:true});
    assert.equal(same.reusedCompletedIntent,true,'same supply should reuse a completed intent');
    assert.equal(proofs.length,1);
    f.sourceMode.value=side==='ac'?'dc':'ac';
    assert.equal(permit.current(),false,side+' receipt survived a source change');
    f.sourceMode.value=side;
    assert.equal(f.hardwareWrites.length,writes);
    assert.equal(permit.current(),false,side+' old receipt revived after a round trip');
    await f.schedule.restorePerformanceScheduleIfConfigured(side,{withReceipt:true,restoreRemembered:true});
    assert.equal(proofs.length,2);
    const fresh=proofs[1].permit;
    f.sourceMode.value=side;
    assert.equal(fresh.current(),true,'unchanged source retires a fresh receipt');
    f.sourceMode.value=null;
    assert.equal(fresh.current(),false);
    f.sourceMode.value=side;
    assert.equal(fresh.current(),false,'unknown interval revived an old receipt');
   }finally{unwatch();}
  }
  const a=await runtimeBundle(out),q=a.ports;q.state.performanceOwnership='none';
  const startup=await start(a,'global');
  assert.equal(startup.modules.performance.state,'waiting');
  const stop=a.boot.observeBootModeRuntimeReceipts();
  let release;
  try{
   await settle();
   let entered,attempts=0;
   const revisions=[];
   q.hooks.scopedInputReceiptAfterCommit=(_draft,permit)=>revisions.push(permit.wire.powerPublicationRevision);
   const atCommit=new Promise(resolve=>entered=resolve),hold=new Promise(resolve=>release=resolve);
   q.hooks.settingsWrite=async()=>{if(++attempts===1){entered();await hold;throw Error('old performance commit response lost');}};
   const schedule=q.settings.performanceSchedule;
   const receipt=side=>({signature:q.performanceConsumptionSignature(['global',true,true],'',side,q.settings.rtss.frameRates[side].fps,schedule.controls[side],schedule.powerSchemes[side]),
    context:{generation:q.getSettingsGeneration(),boot:startup.boot,mode:startup.mode,sourceRevision:startup.sourceRevision,revision:startup.revision,writeId:q.settings.extensions.bootModesClaimWriteId??null}});
   const event=q.emitMemoryIpc('performance.applied',receipt('ac'));
   await event;await settle();assert.equal(attempts,1,'old completion must enter the save port');await atCommit;
   const ready={...q.defaultReceiptPower,generation:3,suspendSerial:1,observedNotificationSequence:2,publicationRevision:3};
   for(const value of [{...ready,phase:'suspending',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:2},ready]){
    q.state.powerLifecycle=value;await q.emitMemoryIpc('power.lifecycleChanged',value);
    if(value.phase==='suspending')await q.emitMemoryIpc('performance.invalidated',{});
    await settle();
   }
   await q.emitMemoryIpc('performance.applied',receipt('dc'));await settle();
   assert.equal(result(q).modules.performance.state,'waiting');
   release();await settle();
   assert.equal(result(q).modules.performance.state,'active','new performance completion must survive the rejected old commit');
   await q.emitMemoryIpc('performance.applied',receipt('dc'));await settle();assert.equal(attempts,2);
   assert.deepEqual(revisions,[3]);
   return {oldCommitRejected:true,currentProofSaved:true,duplicateWrites:0};
  }finally{release?.();stop();}
 });
 for(const oldRead of [false,true]) await test(oldRead?'input receipt recovers after an older public Ready readback':'input receipt recovers when the new public Ready publication is lost',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');
  const stop=a.boot.observeBootModeRuntimeReceipts();
  let release;
  try{
   await settle();
   let entered;
   const atCommit=new Promise(resolve=>entered=resolve);
   const hold=new Promise(resolve=>release=resolve);
   q.hooks.inputReceiptCommit=async()=>{entered();await hold;};
   await emit(a,evidence(a));await atCommit;
   const ready={...q.defaultReceiptPower,generation:3,suspendSerial:1,observedNotificationSequence:2,publicationRevision:3};
   q.state.powerLifecycle=oldRead?q.defaultReceiptPower:{...ready,phase:'resuming',hardwareWritesAllowed:false};
   const fresh={...evidence(a,{powerGeneration:'3',outputSequence:'22'}),inputReceiptPowerScope:[3,1,2],inputReceiptPowerPublicationRevision:ready.publicationRevision};
   const reads=()=>q.calls.filter(row=>row.op==='ipc.power.lifecycle').length;
   const initialReads=reads();await emit(a,fresh);
   release();await settle();delete q.hooks.inputReceiptCommit;
   assert.equal(result(q).modules.input.state,'saved','a newer controller scope prevents the queued old receipt from committing');
   assert(reads()>initialReads,'the controller scope requests an authoritative read');
   q.state.powerLifecycle=ready;
   for(let n=0;n<100&&result(q).modules.input.state==='saved';n++) await new Promise(resolve=>setTimeout(resolve,20));
   assert.equal(result(q).modules.input.state,'active','a readback of matching Ready releases the held receipt');
   assert.equal(result(q).modules.input.proof.outputSequence,'22');
   const count=writes(q),confirmedReads=reads();
   await emit(a,evidence(a));await emit(a,fresh);
   assert.equal(writes(q),count);assert.equal(reads(),confirmedReads);
   return {oldReceiptRetired:true,unpublishedReadyReadBack:true,duplicateWrites:0};
  }finally{release?.();stop();}
 });
 await test('input receipt caches early proof until startup result exists and renderer restart never replays actions',async()=>{
  const a=await runtimeBundle(out),q=a.ports,stop=a.boot.observeBootModeRuntimeReceipts();let early=0;
  q.hooks.inputReceiptCommit=async()=>{
   // Claiming startup is also a receipt CAS, but still precedes input apply.
   if(early||!q.calls.some(call=>call.op==='input.cas'))return;
   assert.equal(result(q)?.modules?.input,undefined);
   early++;await q.emitMemoryIpc('gamepad.state',evidence(a));
  };
  try{
   await start(a,'global');await settle();assert.equal(early,1);assert.equal(result(q).modules.input.state,'active');
   const durable=structuredClone(q.settings);for(const module of ['input','gyro']){durable.extensions.bootModesStartupResult.modules[module].state='saved';delete durable.extensions.bootModesStartupResult.modules[module].proof;}
   const fresh=await runtimeBundle(out);Object.assign(fresh.ports.settings,durable);
   await fresh.ports.emitMemoryIpc('gamepad.state',evidence(fresh));
   const stopFresh=fresh.boot.observeBootModeRuntimeReceipts();
   try{await fresh.boot.restoreSelectedBootMode();await settle();assert.equal(result(fresh.ports).modules.gyro.state,'active');
    assert.equal(fresh.ports.calls.filter(row=>['input.cas','app.launch','monitor.apply'].includes(row.op)).length,0);
   }finally{stopFresh();}
   return {earlyProofRetained:true,rendererRestartReplays:0};
  }finally{stop();}
 });
 await test('input receipt proof survives another renderer and later startup app publication',async ready=>{
  const a=await runtimeBundle(out),q=a.ports;await ready(a);await start(a,'steam',{delay:1});const other=await runtimeBundle(out);
  Object.assign(other.ports.settings,structuredClone(q.settings));const stop=other.boot.observeBootModeRuntimeReceipts();
  try{
   await emit(other);assert.equal(result(other.ports).modules.gyro.state,'active');
   q.settings.extensions.bootModesStartupResult=structuredClone(result(other.ports));q.settings.input=structuredClone(other.ports.settings.input);
   await new Promise(resolve=>setTimeout(resolve,1100));
   assert.equal(result(q).modules.input.state,'active');assert.equal(result(q).modules.gyro.state,'active');
   assert(!result(q).pending.some(row=>row.includes('本次配置的原生')));assert.equal(q.calls.filter(row=>row.op==='app.launch').length,1);
   return {otherRendererProofPreserved:true,delayedLaunchRequests:1,inputReplays:0};
  }finally{stop();a.boot.cancelBootModeLaunches();}
 });
 await test('input receipt commit race and disposal cannot acknowledge a newer input revision',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');const stop=a.boot.observeBootModeRuntimeReceipts();
  try{
   await settle();q.hooks.inputReceiptCommit=()=>{q.settings.input.revision++;};await emit(a);
   assert.equal(result(q).modules.input.state,'saved');assert.notEqual(q.settings.input.applyStatus,'active');
   const before=structuredClone(q.settings);stop();await emit(a);assert.deepEqual(q.settings,before);
   return {revisionRaceRejected:true,disposedCallbacksIgnored:true};
  }finally{stop();}
 });
 await test('input receipt late initial reads and old settings generations stay disposed',async()=>{
  const rows=[];
  for(const kind of ['dispose','generation']){
   const a=await runtimeBundle(out),q=a.ports;await start(a,'global');
   let release;const held=new Promise(resolve=>release=resolve);q.hooks.shortcutRead=()=>held;
   const stop=a.boot.observeBootModeRuntimeReceipts();
   try{
    await emit(a);const before=writes(q);
    if(kind==='dispose')stop();else q.invalidate();
    release();await settle();await emit(a,evidence(a,{outputSequence:'42'}));
    assert.equal(writes(q),before);assert.equal(result(q).modules.input.state,'saved');
    rows.push({kind,lateWrites:0});
   }finally{release();stop();}
  }
  return rows;
 });
 await test('input receipt persisted proof belongs to the same boot request and confirmed module state',async()=>{
  const a=await runtimeBundle(out),q=a.ports;await start(a,'global');await confirmInputReceipt(a);
  const valid=structuredClone(result(q));assert(a.model.normalizeBootStartupResult(valid,valid.boot));
  for(const module of ['input','gyro'])for(const fault of ['boot','hash','state','witness']){
   const broken=structuredClone(valid),row=broken.modules[module];
   if(fault==='boot')row.proof.boot='old-boot';
   if(fault==='hash')row.requested.inputApplication.hash='sha256:'+'a'.repeat(64);
   if(fault==='state')row.state='saved';
   if(fault==='witness')row.proof[module==='input'?'inputState':'gyroState']='waiting';
   assert.equal(a.model.normalizeBootStartupResult(broken,valid.boot),undefined,module+' '+fault);
  }
  return {invalidPersistedProofsRejected:8};
 });
 await test('input receipt actual repository atomically checks native revision and committed receipt delta',async()=>{
  const nativeFiles=process.argv.includes('--input-receipt-native-files');
  assert(!nativeFiles||!process.argv.some(arg=>arg==='--optional-preference-ui'||arg==='--optional-preference-owner'),'Native receipt files and optional preference scopes are mutually exclusive');
  const fixtureFactory=nativeFiles?globalThis.__bootInputReceiptFixtureFactory:createSettingsFixture;
  assert.equal(typeof fixtureFactory,'function','Explicit native receipt files require the owned native storage provider');
  if(process.argv.includes('--optional-preference-ui')){
   const {runPreferenceUiOwner}=await import('./preferenceOwner.mjs');return await runPreferenceUiOwner(out,process.argv.slice(2));
  }
  if(process.argv.includes('--optional-preference-owner')){
   const {runPreferenceOwnerCases}=await import('./preferenceOwner.mjs');return await runPreferenceOwnerCases(out,process.argv.slice(2));
  }
  const code=await compileSettingsConsumer(process.cwd()),a=await runtimeBundle(out),rows=[];
  const make=async()=>{const f=fixtureFactory(code,{});await f.repo.loadSettings();await f.repo.updateSettings(s=>{s.extensions.seeded=true;});const value=await f.repo.loadSettings();return {f,identity:a.inputReceipts.inputApplicationRequest(value.input)};};
  {
   const {f,identity}=await make(),before=f.state.writes.length;
   const saved=await f.repo.compareAndSwapInputSettings(identity.revision,{gyroMotion:{aimingSightsTrigger:''}});
   assert.equal(saved.ok,true,'A trigger normalized during readback cannot invent a conflict after the native commit');
   assert.equal(saved.value.gyroMotion.aimingSightsTrigger,null);
   assert.equal(f.document().input.gyroMotion.aimingSightsTrigger,null,'Canonical input is written before the native receipt is compared');
   const current=a.inputReceipts.inputApplicationRequest(saved.value);
   assert.equal(saved.value.pendingConfigHash,current.hash);
   assert.equal(f.document().input.pendingConfigHash,current.hash);
   assert.equal(f.state.writes.length,before+1,'Normalization must not retry an already committed CAS');
   rows.push({commit:'canonical-empty-trigger',atomicWrites:1,revision:saved.revision,readbackConflict:false});
  }
  {
   const {f,identity}=await make(),writes=f.state.writes.length;
   assert.equal(await f.repo.updateSettingsForInputReceipt(identity,s=>{s.extensions.receipt='accepted';s.input.hostAcknowledgedRevision=identity.revision;return true;}),true);
   assert.equal(f.document().extensions.receipt,'accepted');assert.equal(f.document().input.hostAcknowledgedRevision,identity.revision);
   assert.equal(f.state.writes.length,writes+1);assert.equal(f.state.writes.at(-1).expectedInputRevision,identity.revision);
   assert.equal(f.state.writes.at(-1).guardBootMode,undefined,'ordinary receipt must not acquire boot ownership');
   rows.push({commit:'same-version',atomicWrites:1});
  }
  {
   const {f,identity}=await make(),before=f.state.writes.length;
   f.state.beforeWrite=()=>{const next=f.document();next.input.revision++;f.seed(f.state.file,next);};
   assert.equal(await f.repo.updateSettingsForInputReceipt(identity,s=>{s.extensions.receipt='stale';return true;}),false);
   assert.equal(f.document().extensions.receipt,undefined);assert.equal(f.document().input.revision,identity.revision+1);
   assert.equal(f.state.writes.length,before);rows.push({commit:'native-revision-race',rejectedBeforeWrite:true});
  }
  for(const field of ['extensions','input']){
   const {f,identity}=await make();
   f.state.beforeWrite=args=>{const draft=JSON.parse(args.content);if(field==='extensions')delete draft.extensions.receipt;else draft.input.hostAcknowledgedRevision=null;args.content=JSON.stringify(draft);};
   await assert.rejects(f.repo.updateSettingsForInputReceipt(identity,s=>{s.extensions.receipt='expected';s.input.hostAcknowledgedRevision=identity.revision;return true;}),/未确认/);
   rows.push({commit:'missing-'+field+'-delta',notAccepted:true});
  }
  for(const kind of ['hash','mode','ack']){
   const {f,identity}=await make(),before=f.state.writes.length;let observed;
   f.state.beforeWrite=()=>{const next=f.document();if(kind==='hash')next.input.diagnostics.inputLoggingEnabled=!next.input.diagnostics.inputLoggingEnabled;if(kind==='mode')next.extensions.bootModes={schema:1,revision:99,current:'xbox'};if(kind==='ack')next.input.hostAcknowledgedRevision=identity.revision;f.seed(f.state.file,next);};
   const accepted=await f.repo.updateSettingsForInputReceipt(identity,s=>{s.extensions.receipt='boot-owned';return true;},current=>{if(current)observed=structuredClone(current);return true;},{origin:'boot-mode'});
   assert.equal(accepted,kind==='ack');assert.equal(f.state.writes.length,before+(kind==='ack'?1:0));
   if(kind==='ack')assert.equal(f.state.writes.at(-1).guardBootMode,true);else{assert(observed,'native conflict document must reach current owner callback');assert.equal(f.document().extensions.receipt,undefined);if(kind==='mode')assert.equal(observed.extensions.bootModes.revision,99);else assert.equal(observed.input.diagnostics.inputLoggingEnabled,true);}
   rows.push({commit:'boot-receipt-'+kind,bootGuardForwarded:kind==='ack',accepted});
  }
  {
   const {f,identity}=await make();await assert.rejects(f.repo.updateSettingsForInputReceipt(identity,s=>{s.input.outputTarget.persona='elite';return true;}),/不得修改配置/);
   const before=f.state.writes.length;assert.equal(await f.repo.updateSettingsForInputReceipt(identity,()=>false),false);assert.equal(f.state.writes.length,before);
  }
  return rows;
 });
}
