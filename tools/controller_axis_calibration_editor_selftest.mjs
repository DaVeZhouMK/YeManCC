// Executes the real CalibrationEditor and contract against controlled event/Apply ports.
import fs from'node:fs';import path from'node:path';import vm from'node:vm';import assert from'node:assert/strict';import{fileURLToPath}from'node:url';import{createRequire}from'node:module';import{webcrypto}from'node:crypto';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),require=createRequire(path.join(repo,'package.json')),ts=require('typescript');
const args = process.argv.slice(2);
const noArtifacts = args.length === 1 && args[0] === '--no-artifacts';
assert(noArtifacts || (args.length === 2 && args[0] === '--out' && args[1]),
  'Use --no-artifacts or --out <evidence directory>');
const out = noArtifacts ? null : path.resolve(args[1]);
const traces=[],commits=[];
const modules=new Map(),events=new Map();let transport=()=>{throw Error('Unexpected Native IPC');};
const ipc={invoke:(...args)=>transport(...args),on:(name,fn)=>{if(!events.has(name))events.set(name,new Set());events.get(name).add(fn);return()=>events.get(name).delete(fn);}};
const emit=(name,data)=>{for(const fn of events.get(name)??[])fn(data);};
function load(file){file=path.resolve(file);if(modules.has(file))return modules.get(file);const exp={};modules.set(file,exp);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;const wrapper=vm.runInNewContext('(function(require,exports,module){'+code+'\n})',{structuredClone,crypto:webcrypto,TextEncoder,Date,console,window:{},setTimeout,clearTimeout,queueMicrotask,AbortController});wrapper(name=>{if(name==='@/robust/frontendDiagnostics')return{reportFrontendTrace:(...value)=>traces.push(value)};if(name==='./ipc')return ipc;if(name==='./settingsRepository')return{acceptNativeInputSettingsCommit:(...value)=>{commits.push(value);return true;}};return load(path.resolve(path.dirname(file),name+'.ts'));},exp,{exports:exp});return exp;}
const {CalibrationEditor}=load(path.join(repo,'src/bridge/controllerCalibration.ts')),{defaultAxisCalibration,evaluateAxisCalibration,AXIS_CALIBRATION_PROTOCOL}=load(path.join(repo,'src/bridge/controllerCalibrationContract.ts'));const copy=v=>structuredClone(v),results=[];
function source(id='A'){return{deviceKey:id,connectionEpoch:'1',ownershipEpoch:'1',powerGeneration:'1',identityGeneration:'1',topologyGeneration:'1',route:'xinput'};}
async function fixture(){let current={protocol:AXIS_CALIBRATION_PROTOCOL,inputRevision:10,inputConfigHash:'hash10',source:source(),config:{...defaultAxisCalibration(),enabled:true},capabilities:{sticks:'standard-independent',lt:'independent-analog',rt:'independent-analog',virtualWrite:'available',localWrite:'unsupported'},routes:{virtual:{state:'bypass',reason:'master-disabled',appliedInputRevision:null,appliedConfigHash:null,source:null},local:{state:'unsupported',reason:'no-verified-local-axis-writer',appliedInputRevision:null,appliedConfigHash:null,source:null}}};const calls=[];let listener,center,behavior='success';const port={read:async()=>copy(current),subscribe:fn=>{listener=fn;return()=>{listener=null;};},apply:async request=>{calls.push(copy(request));if(behavior==='changed'){current.source=source('B');current.config=defaultAxisCalibration();current.config.enabled=true;current.config.sticks.left.innerDeadzonePct=3;return{ok:false,saved:false,requestId:request.requestId,reason:'source-changed',snapshot:copy(current)};}if(behavior==='conflict'){current.inputRevision++;current.inputConfigHash='hash'+current.inputRevision;return{ok:false,saved:false,requestId:request.requestId,reason:'revision-conflict',snapshot:copy(current)};}if(behavior==='failure')return{ok:false,saved:false,requestId:request.requestId,reason:'write-failed',snapshot:copy(current)};current.config=copy(request.config);current.inputRevision++;current.inputConfigHash='hash'+current.inputRevision;return{ok:true,saved:true,requestId:request.requestId,snapshot:copy(current)};},startCenter:async request=>{center=copy(request);return{sessionId:request.sessionId};},cancelCenter:async()=>{}};const editor=new CalibrationEditor(port,()=>{});await editor.mount();return{editor,calls,get current(){return current;},behavior(value){behavior=value;},emit(value=current){listener?.(copy(value));},complete({x=0,y=0,count=64,noise=.001,wrongSide=false}={}){listener({ok:true,sessionId:center.sessionId,source:copy(center.source),expectedInputRevision:center.expectedInputRevision,side:wrongSide?(center.side==='left'?'right':'left'):center.side,sampleCount:count,centerX:x,centerY:y,noiseP99:noise});}};}
async function check(name,fn){await fn();results.push({name,pass:true});console.log('PASS '+name);}
await check('Failed Apply source-change discards other-device draft before next event',async()=>{const f=await fixture();f.editor.update(c=>{c.sticks.left.innerDeadzonePct=20;c.sticks.left.centerX=.1;});f.behavior('changed');await f.editor.apply();assert.equal(f.editor.value.draft.sticks.left.innerDeadzonePct,3);assert.equal(f.editor.value.draft.sticks.left.centerX,0);assert.equal(f.editor.value.dirty,false);assert.match(f.editor.value.feedback,/来源已变化/);f.emit();assert.equal(f.editor.value.draft.sticks.left.innerDeadzonePct,3);assert.equal(f.calls.length,1);await f.editor.apply();assert.equal(f.calls.length,1);f.editor.dispose();});
await check('Same-source write failure retains exact unsaved parameters',async()=>{const f=await fixture();f.editor.update(c=>c.sticks.right.innerDeadzonePct=17);f.behavior('failure');await f.editor.apply();assert.equal(f.editor.value.draft.sticks.right.innerDeadzonePct,17);assert(f.editor.value.dirty);assert.match(f.editor.value.feedback,/草稿已保留/);f.editor.dispose();});
await check('Revision conflict retains draft and leaves saved document unchanged',async()=>{const f=await fixture();f.editor.update(c=>c.triggers.rt.fullScalePct=70);f.behavior('conflict');await f.editor.apply();assert.equal(f.editor.value.draft.triggers.rt.fullScalePct,70);assert.equal(f.current.config.triggers.rt.fullScalePct,100);assert(f.editor.value.dirty);f.editor.dispose();});
await check('Zero-offset sampling is a valid measurement without a redundant save',async()=>{const f=await fixture();await f.editor.startCenter('left');f.complete();assert.equal(f.editor.value.centerReceipt?.sampleCount,64);assert.equal(f.editor.value.centerReceipt?.centerX,0);assert.equal(f.editor.value.centerReceipt?.centerY,0);assert.equal(f.editor.value.sampling,false);assert.equal(f.editor.value.dirty,false);assert.match(f.editor.value.feedback,/无需修改/);assert.equal(f.calls.length,0);f.editor.dispose();});
await check('Measured nonzero centers remain draft-only until Apply, including right side',async()=>{const f=await fixture();await f.editor.startCenter('right');f.complete({x:.025,y:-.015});assert.equal(f.editor.value.centerReceipt?.side,'right');assert.equal(f.current.config.sticks.right.centerX,0);assert(f.editor.value.dirty);await f.editor.apply();assert.equal(f.current.config.sticks.right.centerX,.025);assert.equal(f.current.config.sticks.right.centerY,-.015);assert.equal(f.current.config.sticks.left.centerX,0);assert.equal(f.calls.length,1);f.editor.dispose();});
await check('Rejected/insufficient/wrong-side results never set successful measurement',async()=>{for(const options of[{count:29},{noise:.021},{wrongSide:true}]){const f=await fixture();await f.editor.startCenter('left');f.complete(options);assert.equal(f.editor.value.centerReceipt,null);assert.equal(f.editor.value.dirty,false);f.editor.dispose();}});
await check('Device change, reset and disposal retire previous measurement',async()=>{const f=await fixture();await f.editor.startCenter('left');f.complete({x:.02});assert(f.editor.value.centerReceipt);f.current.source=source('B');f.emit();assert.equal(f.editor.value.centerReceipt,null);await f.editor.startCenter('left');f.complete();assert(f.editor.value.centerReceipt);f.editor.reset();assert.equal(f.editor.value.centerReceipt,null);f.editor.dispose();assert.equal(f.editor.value.centerReceipt,null);});
await check('Zero center survives live frames without writes, and expires on revision change',async()=>{
  const f=await fixture();await f.editor.startCenter('left');f.complete();
  const detail=traces.at(-1)[1];assert.equal(detail.phase,'draft-only');
  assert.equal(detail.centerChanged,false);assert.equal(detail.requiresExplicitApply,false);
  for(let i=0;i<20;i++)f.emit();
  assert.match(f.editor.value.feedback,/轴心已居中/);assert.equal(f.calls.length,0);
  f.current.inputRevision++;f.current.inputConfigHash='hash11';f.emit();
  assert.equal(f.editor.value.centerReceipt,null);assert.doesNotMatch(f.editor.value.feedback,/已居中/);
  f.editor.dispose();
});
await check('Unchanged center is independent of other edits and clearing a saved offset still requires Apply',async()=>{
  const f=await fixture();f.editor.update(c=>c.triggers.rt.fullScalePct=70);
  await f.editor.startCenter('right');f.complete();f.emit();
  assert.match(f.editor.value.feedback,/已居中/);assert(f.editor.value.dirty);assert.equal(f.calls.length,0);
  await f.editor.startCenter('right');f.complete({x:.03});f.emit();
  assert.match(f.editor.value.feedback,/点击应用后保存/);assert.equal(f.calls.length,0);
  assert(await f.editor.apply());f.emit();assert.match(f.editor.value.feedback,/参数已保存/);
  assert.equal(f.editor.value.centerReceipt,null);assert.equal(f.current.config.triggers.rt.fullScalePct,70);
  await f.editor.startCenter('right');f.complete({x:.03});f.emit();
  assert.match(f.editor.value.feedback,/偏移一致/);assert.equal(f.editor.value.dirty,false);
  await f.editor.startCenter('right');f.complete();f.emit();assert.match(f.editor.value.feedback,/点击应用后保存/);
  assert.equal(traces.at(-1)[1].centerChanged,true);assert.equal(traces.at(-1)[1].requiresExplicitApply,true);
  assert.equal(f.calls.length,1);assert.equal(f.current.config.sticks.right.centerX,.03);
  assert(await f.editor.apply());assert.equal(f.current.config.sticks.right.centerX,0);f.editor.dispose();
});
await check('Retry feedback survives a frame, cancel and power changes never claim a measurement',async()=>{
  const f=await fixture();await f.editor.startCenter('left');f.complete({noise:.04});f.emit();
  assert.match(f.editor.value.feedback,/不适用/);await f.editor.startCenter('left');f.editor.cancelCenter();f.complete();f.emit();
  assert.doesNotMatch(f.editor.value.feedback,/正在采样|已居中/);assert.equal(f.editor.value.centerReceipt,null);
  await f.editor.startCenter('right');f.complete();f.editor.setObservationPower(undefined);
  assert.equal(f.editor.value.centerReceipt,null);assert.equal(f.calls.length,0);f.editor.dispose();
});
await check('Every editable config field survives Apply and readback without loss',async()=>{const f=await fixture();f.editor.update(c=>{c.sticks.left={enabled:false,centerX:.07,centerY:-.03,innerDeadzonePct:13,outerDeadzonePct:21,antiDeadzonePct:17,outputShape:'circle-to-square'};c.sticks.right={enabled:true,centerX:-.09,centerY:.11,innerDeadzonePct:7,outerDeadzonePct:8,antiDeadzonePct:9,outputShape:'square-to-circle'};c.triggers.lt={startDeadzonePct:5,fullScalePct:67};c.triggers.rt={startDeadzonePct:9,fullScalePct:91};c.sticksEnabled=false;c.triggersEnabled=true;});const expected=copy(f.editor.value.draft);assert.equal(f.calls.length,0);await f.editor.apply();assert.deepEqual(f.current.config,expected);f.emit();assert.deepEqual(f.editor.value.draft,expected);assert.equal(f.editor.value.dirty,false);f.editor.dispose();});
await check('Failed observation retires its pending read and can be retried on Ready',async()=>{
  const baseline=await fixture();const snapshot=copy(baseline.current);baseline.editor.dispose();
  let resolveRead,listener,starts=0,stops=0;
  const editor=new CalibrationEditor({
    subscribe(fn){starts++;listener=fn;return()=>{stops++;};},
    read:()=>new Promise(resolve=>{resolveRead=resolve;}),
    cancelCenter:async()=>{},
  },()=>{});
  const mounting=editor.mount(),old=listener;
  old({observationUnavailable:true});
  resolveRead(snapshot);await mounting;
  assert.equal(editor.value.available,false,'a read from the failed observation cannot restore availability');
  assert.equal(stops,1);
  editor.recheckObservation();editor.recheckObservation();
  assert.equal(starts,2);
  old(snapshot);assert.equal(editor.value.available,false);
  listener(snapshot);assert.equal(editor.value.available,true);
  resolveRead(snapshot);await Promise.resolve();
  editor.dispose();editor.recheckObservation();
  assert.equal(starts,2);assert.equal(stops,2);
});
await check('Early Ready only rebuilds a failed observation if the confirmed power scope is still current',async()=>{
  for(const invalidate of [null,'suspend','hide','dispose']){
    let listener,starts=0,stops=0,current=true;
    const editor=new CalibrationEditor({
      subscribe(fn){starts++;listener=fn;return()=>{stops++;};},
      read:()=>new Promise(()=>{}),
      cancelCenter:async()=>{},
    },()=>{});
    void editor.mount();const first=listener;
    editor.recheckObservation(()=>current);editor.recheckObservation(()=>current);
    assert.equal(starts,1,'Ready must not replace an observation before it fails');
    if(invalidate==='suspend')current=false;
    if(invalidate==='hide')editor.setObservationVisible(false);
    if(invalidate==='dispose')editor.dispose();
    first({observationUnavailable:true});
    assert.equal(starts,invalidate?1:2,'the early Ready should be consumed once only in its current scope');
    listener({observationUnavailable:true});
    assert.equal(starts,invalidate?1:2,'failure must not start a retry loop');
    assert.equal(stops,starts,'each retired observation must release its exact registration');
    editor.dispose();
  }
});
const {createControllerCalibrationPort}=load(path.join(repo,'src/bridge/controllerCalibration.ts'));
const {getSharedPowerLifecycle,onSharedPowerLifecycle}=load(path.join(repo,'src/bridge/powerLifecycleState.ts'));
const turn=()=>new Promise(resolve=>setImmediate(resolve));
async function bridgeFixture(run){
  const base=await fixture(),snapshot=copy(base.current);base.editor.dispose();
  const ready={phase:'ready',generation:9,suspendSerial:2,observedNotificationSequence:5,publicationRevision:7,known:true,inputReady:true,hardwareWritesAllowed:true,notificationPending:false};
  let native=ready,intercept;
  const args=[],received=[];
  transport=async (command,body)=>{
    args.push([command,body]);
    const ticket=intercept?.(command,body);if(ticket!==undefined)return await ticket;
    if(command==='power.lifecycle')return copy(native);
    if(command==='controller.axisCalibration.get')return copy(snapshot);
    if(command==='controller.axisCalibration.apply')return {ok:true,saved:true,requestId:body.requestId,snapshot};
    if(command==='controller.axisCalibration.observe')return body.active?{watchId:body.watchId,observerInstance:'1'}:{ok:true};
    if(command==='controller.axisCalibration.center.start')return {sessionId:body.sessionId};
    if(command==='controller.axisCalibration.center.cancel')return {ok:true};
    throw Error(command);
  };
  const release=onSharedPowerLifecycle(()=>{});await turn();
  const port=createControllerCalibrationPort(),unsubscribe=port.subscribe(v=>received.push(v));
  try{
    assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,true);
    const request={protocol:AXIS_CALIBRATION_PROTOCOL,source:source(),expectedInputRevision:10,config:snapshot.config,requestId:'scoped-apply'};
    const start=()=>port.startCenter({...request,side:'left',sessionId:'early-center'});
    const center=()=>emit('controller.axisCalibration.changed',{ok:true,sessionId:'early-center',source:source(),expectedInputRevision:10,side:'left',sampleCount:32,centerX:0,centerY:0,noiseP99:0});
    await run({port,request,start,center,received,args,ready,snapshot,unsubscribe,setNative:value=>{native=value;},intercept:fn=>{intercept=fn;}});
  }finally{unsubscribe();release();await turn();}
}
await check('Production calibration read sends the original power publication',()=>bridgeFixture(async f=>{
  const result=await f.port.read();assert.equal(result.inputRevision,10);
  const args=f.args.find(([cmd])=>cmd==='controller.axisCalibration.get')[1];
  assert.deepEqual(copy(args.powerScope),[9,2,5]);assert.equal(args.powerPublicationRevision,7);
}));
await check('Calibration read rejects a late reply when Native has revoked power without a push',()=>bridgeFixture(async f=>{
  f.setNative({...f.ready,hardwareWritesAllowed:false});
  await assert.rejects(f.port.read(),/旧校对操作未确认/);
  assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,false);
}));
await check('Production bridge sends original Apply scope and confirms admitted readback',()=>bridgeFixture(async f=>{
  const result=await f.port.apply(f.request);assert.equal(result.ok,true);
  const args=f.args.find(([cmd])=>cmd==='controller.axisCalibration.apply')[1];
  assert.deepEqual(copy(args.powerScope),[9,2,5]);assert.equal(args.powerPublicationRevision,7);
}));
await check('Native-first same-stamp revocation demotes Apply to saved-only before broadcast',()=>bridgeFixture(async f=>{
  f.setNative({...f.ready,hardwareWritesAllowed:false});
  const result=await f.port.apply(f.request);assert.equal(result.ok,false);assert.equal(result.saved,true);assert.equal(result.snapshot,null);
  assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,false);
}));
await check('Failed Apply only returns a conflict snapshot after confirming Ready',()=>bridgeFixture(async f=>{
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.apply'
    ? {ok:false,saved:false,requestId:body.requestId,reason:'revision-conflict',snapshot:f.snapshot}
    : undefined);
  const current=await f.port.apply(f.request);
  assert.equal(current.reason,'revision-conflict');
  assert.equal(current.snapshot.inputRevision,10);
  f.setNative({...f.ready,hardwareWritesAllowed:false});
  await assert.rejects(f.port.apply(f.request),/旧校对操作未确认/);
  assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,false);
}));
await check('Apply failure without a snapshot also confirms the original power scope',()=>bridgeFixture(async f=>{
  let saved=false;
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.apply'
    ? {ok:false,saved,requestId:body.requestId,reason:'write-failed',snapshot:null}
    : undefined);
  assert.equal((await f.port.apply(f.request)).reason,'write-failed');
  f.setNative({...f.ready,hardwareWritesAllowed:false});
  saved=true;
  const committed=await f.port.apply(f.request);
  assert.deepEqual(copy(committed),{ok:false,saved:true,requestId:f.request.requestId,reason:'calibration-power-expired',snapshot:null});
  assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,false);
}));
await check('Unsaved Apply failure without a snapshot expires before the Native broadcast',()=>bridgeFixture(async f=>{
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.apply'
    ? {ok:false,saved:false,requestId:body.requestId,reason:'write-failed',snapshot:null}
    : undefined);
  f.setNative({...f.ready,hardwareWritesAllowed:false});
  await assert.rejects(f.port.apply(f.request),/旧校对操作未确认/);
  assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,false);
}));
await check('Same-scope publication advance cannot confirm an old Apply',()=>bridgeFixture(async f=>{
  let reply;
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.apply'?new Promise(resolve=>{reply=()=>resolve({ok:true,saved:true,requestId:body.requestId});}):undefined);
  const applying=f.port.apply(f.request);
  const latest={...f.ready,publicationRevision:8};
  f.setNative(latest);emit('power.lifecycleChanged',latest);
  reply();const result=await applying;
  assert.equal(result.ok,false);assert.equal(result.saved,true);assert.equal(result.snapshot,null);
}));
await check('Broadcast re-admission of the same scope does not renew an old Apply',()=>bridgeFixture(async f=>{
  let reply;
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.apply'?new Promise(resolve=>{reply=()=>resolve({ok:true,saved:true,requestId:body.requestId});}):undefined);
  const applying=f.port.apply(f.request);
  emit('power.lifecycleChanged',{...f.ready,publicationRevision:8,hardwareWritesAllowed:false});
  emit('power.lifecycleChanged',{...f.ready,publicationRevision:9});
  assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,true);reply();
  assert.equal((await applying).ok,false);
}));
await check('Early Center event waits for proof and preserves exact session on later ACK',()=>bridgeFixture(async f=>{
  let ack;
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.center.start'?new Promise(resolve=>{ack=()=>resolve({sessionId:body.sessionId});}):undefined);
  const starting=f.start();f.center();await turn();
  const args=f.args.find(([cmd])=>cmd==='controller.axisCalibration.center.start')[1];
  assert.deepEqual(copy(args.powerScope),[9,2,5]);assert.equal(args.powerPublicationRevision,7);
  assert.equal(f.received.length,1);assert.equal(f.received[0].ok,true);
  ack();assert.equal((await starting).sessionId,'early-center');
}));
await check('Native-first revocation rejects a late Center start ACK',()=>bridgeFixture(async f=>{
  let ack;
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.center.start'?new Promise(resolve=>{ack=()=>resolve({sessionId:body.sessionId});}):undefined);
  const starting=f.start();
  f.setNative({...f.ready,publicationRevision:8,hardwareWritesAllowed:false});
  ack();
  await assert.rejects(starting);
  assert.equal(getSharedPowerLifecycle()?.hardwareWritesAllowed,false);
}));
await check('Same-scope metadata preserves a late Center start ACK',()=>bridgeFixture(async f=>{
  let ack;
  f.intercept((cmd,body)=>cmd==='controller.axisCalibration.center.start'?new Promise(resolve=>{ack=()=>resolve({sessionId:body.sessionId});}):undefined);
  const starting=f.start();
  f.setNative({...f.ready,publicationRevision:8});
  ack();
  assert.equal((await starting).sessionId,'early-center');
  await turn();
  assert.equal(getSharedPowerLifecycle()?.publicationRevision,8);
}));
await check('Native-first revocation rejects a successful queued Center result',()=>bridgeFixture(async f=>{
  await f.start();f.setNative({...f.ready,hardwareWritesAllowed:false});f.center();await turn();
  assert.equal(f.received.length,1);assert.equal(f.received[0].ok,false);assert.equal(f.received[0].reason,'center-power-expired');
}));
await check('Queued Center failure uses the original power scope before reporting the cause',async()=>{
  for(const revoke of [false,true])await bridgeFixture(async f=>{
    await f.start();
    if(revoke)f.setNative({...f.ready,publicationRevision:8,hardwareWritesAllowed:false});
    emit('controller.axisCalibration.changed',{ok:false,sessionId:'early-center',reason:'insufficient-samples'});
    assert.equal(f.received.length,0);
    await turn();
    assert.deepEqual(copy(f.received),[{ok:false,sessionId:'early-center',reason:revoke?'center-power-expired':'insufficient-samples'}]);
  });
});
await check('Matching inactive frame waits behind Center terminal power confirmation',()=>bridgeFixture(async f=>{
  await f.start();let reply;
  f.intercept(cmd=>cmd==='power.lifecycle'?new Promise(resolve=>{reply=()=>resolve(f.ready);}):undefined);
  f.center();
  const watch=f.args.find(([cmd,body])=>cmd==='controller.axisCalibration.observe'&&body.active)[1];
  const frame={...f.snapshot,observerId:watch.watchId,observerInstance:'1',centerSession:{active:false,sessionId:'early-center'}};
  emit('controller.axisCalibration.changed',frame);
  assert.equal(f.received.length,0);
  reply();await turn();
  assert.equal(f.received.length,2);
  assert.equal(f.received[0].ok,true);
  assert.equal(f.received[1],frame);
}));
await check('Same-scope metadata does not retire an admitted Center sample',()=>bridgeFixture(async f=>{
  await f.start();const latest={...f.ready,publicationRevision:8};
  f.setNative(latest);emit('power.lifecycleChanged',latest);f.center();await turn();
  assert.equal(f.received.length,1);assert.equal(f.received[0].ok,true);
}));
await check('Cancel or unsubscribe retires the Center while confirmation is pending',async()=>{
  for(const cancel of [true,false])await bridgeFixture(async f=>{
    await f.start();let reply;
    f.intercept(cmd=>cmd==='power.lifecycle'?new Promise(resolve=>{reply=()=>resolve(f.ready);}):undefined);
    f.center();assert.equal(f.received.length,0);
    if(cancel)await f.port.cancelCenter('early-center');else f.unsubscribe();
    reply();await turn();assert.equal(f.received.length,0);
  });
});
const observeCommand='controller.axisCalibration.observe',changedEvent='controller.axisCalibration.changed';
const starts=f=>f.args.filter(([cmd,body])=>cmd===observeCommand&&body.active).map(([,body])=>body);
function publishPower(f,state){f.setNative(state);emit('power.lifecycleChanged',state);}
await check('Observation sends original power and matches early frame with Native instance on ACK',()=>bridgeFixture(async f=>{
  f.unsubscribe();let ack;
  f.intercept((cmd,body)=>cmd===observeCommand&&body.active?new Promise(resolve=>{ack=()=>resolve({watchId:body.watchId,observerInstance:'2'});}):undefined);
  const stop=f.port.subscribe(v=>f.received.push(v));
  try{
    const body=starts(f).at(-1);assert.deepEqual(copy(body.powerScope),[9,2,5]);assert.equal(body.powerPublicationRevision,7);
    const frame={...f.snapshot,observerId:body.watchId,observerInstance:'2'};
    emit(changedEvent,frame);emit(changedEvent,{...frame,observerId:'foreign'});assert.equal(f.received.length,0);
    publishPower(f,{...f.ready,publicationRevision:8});ack();await turn();assert.equal(f.received.length,1);
    emit(changedEvent,{...frame,observerInstance:'1'});assert.equal(f.received.length,1);
    emit(changedEvent,frame);assert.equal(f.received.length,2);
  }finally{stop();}
}));
await check('Observation rechecks Native power before adopting a late ACK and its early frame',()=>bridgeFixture(async f=>{
  f.unsubscribe();
  let acknowledge;
  f.intercept((cmd,body)=>cmd===observeCommand&&body.active?new Promise(resolve=>{
    acknowledge=()=>resolve({watchId:body.watchId,observerInstance:'2'});
  }):undefined);
  const stop=f.port.subscribe(value=>f.received.push(value));
  try{
    const {watchId}=starts(f).at(-1);
    const frame={...f.snapshot,observerId:watchId,observerInstance:'2'};
    emit(changedEvent,frame);
    f.setNative({...f.ready,observedNotificationSequence:6,publicationRevision:8,hardwareWritesAllowed:false});
    acknowledge();await turn();
    emit(changedEvent,frame);
    assert.deepEqual(f.received.map(value=>value.observationUnavailable),[true]);
    assert.equal(f.args.filter(([cmd,body])=>cmd===observeCommand&&!body.active&&body.watchId===watchId).length,1);
  }finally{stop();}
}));
await check('Notification ingress retires early frame and late ACK, and stop still uses original token',()=>bridgeFixture(async f=>{
  f.unsubscribe();let ack;
  f.intercept((cmd,body)=>cmd===observeCommand&&body.active?new Promise(resolve=>{ack=()=>resolve({watchId:body.watchId,observerInstance:'2'});}):undefined);
  const stop=f.port.subscribe(v=>f.received.push(v));
  try{
    const {watchId}=starts(f).at(-1),frame={...f.snapshot,observerId:watchId,observerInstance:'2'};
    emit(changedEvent,frame);
    publishPower(f,{...f.ready,observedNotificationSequence:6,publicationRevision:8,hardwareWritesAllowed:false});
    ack();await turn();emit(changedEvent,frame);
    assert.equal(f.received.length,1);assert.equal(f.received[0].observationUnavailable,true);
    const cancel=f.args.filter(([cmd,body])=>cmd===observeCommand&&!body.active&&body.watchId===watchId);
    assert.equal(cancel.length,1);assert.equal('powerScope' in cancel[0][1],false);
  }finally{stop();}
}));
await check('No Ready permit reports asynchronously and never starts Native observation',()=>bridgeFixture(async f=>{
  f.unsubscribe();publishPower(f,{...f.ready,publicationRevision:8,hardwareWritesAllowed:false});
  const count=starts(f).length;
  const retired=f.port.subscribe(()=>assert.fail('Disposed unavailable callback'));
  retired();const stop=f.port.subscribe(v=>f.received.push(v));
  try{assert.equal(f.received.length,0);await turn();assert.equal(f.received[0].observationUnavailable,true);assert.equal(starts(f).length,count);}
  finally{stop();}
}));
await check('Editor retires old observation on power change, preserves draft and resumes only a visible page',()=>bridgeFixture(async f=>{
  f.unsubscribe();const editor=new CalibrationEditor(f.port,()=>{});
  const startCount=starts(f).length;
  editor.setObservationPower('initial');await editor.mount();
  try{
    const old=starts(f).at(-1);assert.equal(starts(f).length,startCount+1);
    editor.update(c=>{c.sticks.left.innerDeadzonePct=13;});assert.equal(editor.value.dirty,true);
    publishPower(f,{...f.ready,observedNotificationSequence:6,publicationRevision:8,hardwareWritesAllowed:false});
    editor.setObservationPower(undefined);assert.equal(editor.value.available,false);
    editor.setObservationVisible(false);
    publishPower(f,{...f.ready,observedNotificationSequence:6,publicationRevision:9});
    editor.setObservationPower('current');assert.equal(starts(f).length,startCount+1);
    editor.setObservationVisible(true);await turn();
    const current=starts(f).at(-1);assert.equal(starts(f).length,startCount+2);assert.notEqual(old.watchId,current.watchId);
    assert.deepEqual(copy(current.powerScope),[9,2,6]);
    emit(changedEvent,{...f.snapshot,observerId:old.watchId,observerInstance:'1',inputRevision:99});
    assert.equal(editor.value.snapshot.inputRevision,10);assert.equal(editor.value.dirty,true);
    assert.equal(editor.value.draft.sticks.left.innerDeadzonePct,13);
  }finally{editor.dispose();}
}));
const receipt = JSON.stringify({
  pass: true, checks: results, actualEditor: true, actualContract: true,
  actualProductionPort: true, actualFrontendPowerSource: true,
  actualIpc: false, actualHardware: false, traces: traces.length,
}, null, 2);
if (out === null) {
  console.log(receipt);
} else {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'editor-data-checks.json'), receipt, { flag: 'wx' });
}
