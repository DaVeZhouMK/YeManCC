import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const section = (text, start, end) => {
  const a = text.indexOf(start), b = text.indexOf(end, a + start.length);
  assert(a >= 0 && b > a);
  return text.slice(a, b);
};
const power = section(read('src/bridge/powerLifecycleState.ts'), 'export interface SharedPowerLifecycleSnapshot', 'type Listener=');
const bridge = read('src/bridge/gpuDedicatedMemory.ts').replace(/^import .*\r?\n/gm, '');
const component = read('src/components/GpuDedicatedMemorySettings.vue');
const save = section(component, 'async function save(', 'function activate()');
const drain = section(component, 'function drainRefresh()', 'async function refresh(');
const program = transformSync((power + bridge + drain + save).replace(/^export /gm, ''), { loader: 'ts' }).code;
const readProgram = transformSync((power + bridge + save + section(component, 'function drainRefresh()', 'function ownsDeviceAction(') +
  section(component, 'function activate()', 'function visibilityChanged(')).replace(/^export /gm, ''), { loader: 'ts' }).code;
const presentationProgram = transformSync((power + bridge + section(component, 'function clearTimer()', 'function sameAdapter(') +
  section(component, 'function clearSnapshot()', 'function accept(') + section(component, 'function drainRefresh()', 'function ownsDeviceAction(') +
  save + section(component, 'function activate()', '</script>')).replace(/^export /gm, ''), { loader: 'ts' }).code;
const ready = { phase:'ready', known:true, hardwareWritesAllowed:true, generation:5, suspendSerial:3,
  observedNotificationSequence:21, publicationRevision:8, admissionRevision:1 };

function fixture(powerOverrides = {}) {
  let reply, reject, accepted = 0, feedback = 0, reads = 0;
  const calls = [], selected = { fence:'adapter-fence', pnpId:'pci', luid:'luid', provider:'rog-vram' };
  const c = { power:{...ready,...powerOverrides}, snapshot:{value:selected}, visible:{value:true}, dirty:{value:true},
    AbortController, pendingRead:null, pendingSave:null, refreshRequested:false,
    draft:{value:'mib:4096'}, busy:{value:false}, error:{value:''}, active:true, generation:0, receivedAt:Date.now(),
    ownsDeviceAction:()=>true, captureKeyFeedbackAction:()=>()=>{feedback++;},
    sameAdapter:(before,after)=>before.pnpId===after.pnpId&&before.luid===after.luid,
    accept:raw=>{accepted++;return raw;}, refresh:()=>{reads++;}, clearSnapshot:()=>{c.snapshot.value=null;c.snapshotPermit=null;},
    invoke:(command, args)=>{calls.push({command,args});return new Promise((r,j)=>{reply=r;reject=j;});} };
  c.getSharedPowerLifecycle = () => c.power;
  c.confirmSharedPowerPublication = async permit => permit.current() &&
    permit.wire.powerPublicationRevision === (c.nativePublication ?? c.power.publicationRevision);
  vm.runInNewContext(program, c);
  c.snapshotPermit = c.captureDedicatedMemoryPower();
  return { c, calls, reply:raw=>reply(raw), reject:()=>reject(Error('late IPC error')),
    counts:()=>[accepted,feedback,reads] };
}
const receipt = { ok:true, pnpId:'pci', luid:'luid', selected:'mib:4096', pendingOption:'mib:4096',
  writeDiagnostics:{configurationReadback:true} };
for (const denied of [{known:false},{notificationPending:true},{scopeReadbackPending:true},{hardwareWritesAllowed:false}]) {
  const f=fixture(denied);await f.c.save({});assert.equal(f.calls.length,0);
}
{
  const f=fixture();f.c.power.admissionRevision++;await f.c.save({});
  assert.equal(f.calls.length,0);assert.equal(f.c.snapshot.value,null);assert.deepEqual(f.counts(),[0,0,1]);
}
for (const replacement of ['publication','local-revocation','error','current']) {
  const f=fixture(), pending=f.c.save({});
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)),[{command:'gpu.dedicatedMemory.set',args:{fence:'adapter-fence',
    option:'mib:4096',confirmed:true,powerScope:[5,3,21],powerPublicationRevision:8}}]);
  if(replacement==='publication'||replacement==='error')f.c.power.publicationRevision++;
  if(replacement==='local-revocation')f.c.power.admissionRevision++;
  if(replacement==='error')f.reject();else f.reply(receipt);
  await pending;
  assert.deepEqual(f.counts(),replacement==='current'?[1,1,1]:[0,0,1]);
  assert.equal(f.calls.length,1);
  assert.equal(f.c.error.value,'');
}
{
  const f=fixture(), pending=f.c.save({});
  f.c.nativePublication=9;
  f.reply(receipt);await pending;
  assert.deepEqual(f.counts(),[0,0,0], 'a late write cannot confirm or reread under the retired publication');
  assert.equal(f.c.snapshot.value,null);
  assert.equal(f.c.busy.value,false);
}
for (const failureScope of ['current', 'native-pending-before-broadcast', 'readback-unavailable']) {
  const f=fixture(), pending=f.c.save({});
  if (failureScope === 'native-pending-before-broadcast') f.c.nativePublication=9;
  if (failureScope === 'readback-unavailable') f.c.confirmSharedPowerPublication=async()=>{throw Error('power readback failed');};
  f.reject();await pending;
  assert.equal(f.calls.length,1,'the original write must settle without replay');
  assert.equal(f.c.busy.value,false);
  assert.equal(f.c.error.value,failureScope==='current'?'保存未确认':'',failureScope);
  assert.deepEqual(f.counts(),failureScope==='current'?[0,0,1]:[0,0,0],failureScope);
}
for (const unconfirmed of [
  {...receipt,writeDiagnostics:{configurationReadback:false}},
  {...receipt,luid:'different-adapter'},
]) {
  const f=fixture(), pending=f.c.save({});
  f.reply(unconfirmed);await pending;
  assert.deepEqual(f.counts(),[1,0,1]);
  assert.equal(f.calls.length,1);
  assert.equal(f.c.busy.value,false);
}
{
  const f=fixture(), pending=f.c.save({});
  f.c.active=false;
  f.c.generation++;
  f.reply(receipt);await pending;
  assert.deepEqual(f.counts(),[0,0,0]);
  assert.equal(f.calls.length,1);
  assert.equal(f.c.busy.value,false);
}
{
  let listen, accepted = [], clears = 0;
  const calls = [];
  const c = { AbortController, power:{...ready}, active:false, inPage:true, document:{hidden:false}, generation:0,
    isUiVisible:()=>true,
    powerKey:undefined, powerPublication:undefined, stopPower:undefined,
    pendingRead:null, pendingSave:null, refreshRequested:false, busy:{value:false}, snapshot:{value:null},
    onSharedPowerLifecycle:fn=>{listen=fn;fn(c.power);return()=>{listen=undefined;};},
    accept:raw=>accepted.push(raw), clearSnapshot:()=>{clears++;},
    invoke:(command,args,options)=>new Promise(resolve=>calls.push({command,args,options,resolve})),
  };
  c.getSharedPowerLifecycle=()=>c.power;
  c.confirmSharedPowerPublication=async permit=>permit.current() &&
    permit.wire.powerPublicationRevision===(c.nativePublication ?? c.power.publicationRevision);
  const publish = patch => {c.power={...c.power,...patch};listen(c.power);};
  const flush = () => new Promise(resolve=>setImmediate(resolve));
  vm.runInNewContext(readProgram,c);
  c.activate();
  assert.equal(calls.length,1);
  publish({phase:'suspending',publicationRevision:9});
  assert.equal(calls[0].options.signal.aborted,true);
  assert.equal(calls.length,1);
  publish({phase:'ready',generation:6,publicationRevision:10});
  assert.equal(calls.length,2,'fresh Ready must not wait for the unresolved retired read');
  publish({publicationRevision:10});
  assert.equal(calls.length,2,'duplicate publication');
  calls[0].resolve('retired');await flush();
  assert.equal(c.pendingRead.signal,calls[1].options.signal,'retired read finally must not release current read');
  const before=clears;
  publish({publicationRevision:11});
  assert.equal(calls[1].options.signal.aborted,true);
  assert.equal(calls.length,3);
  assert.equal(clears,before,'same scope should preserve confirmed state/draft until re-read');
  assert.equal(calls[2].args.powerPublicationRevision,11);
  calls[2].resolve('current');await flush();
  calls[1].resolve('superseded');await flush();
  assert.deepEqual(accepted,['current']);
  publish({publicationRevision:12});
  c.nativePublication=13;
  calls[3].resolve('late without notification');await flush();
  assert.deepEqual(accepted,['current']);
  assert.equal(calls.length,4,'the old publication cannot trigger another read');
  publish({publicationRevision:13});
  calls[4].resolve('current successor');await flush();
  assert.deepEqual(accepted,['current','current successor']);
  publish({publicationRevision:14});
  c.suspend();
  assert.equal(listen,undefined);
  assert.equal(calls[5].options.signal.aborted,true);
  calls[5].resolve('closed');await flush();
  assert.deepEqual(accepted,['current','current successor']);
}
{
  let mount, activate, deactivate, unmount, onVisibility, focus, listen, shown = true, confirmRead;
  const calls = [], accepted = [], cancelledTimers = [];
  const c = { AbortController, power:{...ready}, active:false, inPage:true, generation:0, stopVisibility:undefined,
    document:{hidden:false,addEventListener(){},removeEventListener(){}},
    window:{addEventListener:(name,fn)=>{if(name==='focus')focus=fn;},removeEventListener:()=>{focus=undefined;}},
    isUiVisible:()=>shown,
    onUiVisibilityChange:fn=>{onVisibility=fn;fn({visible:shown});return()=>{onVisibility=undefined;};},
    onMounted:fn=>{mount=fn;}, onActivated:fn=>{activate=fn;}, onDeactivated:fn=>{deactivate=fn;}, onBeforeUnmount:fn=>{unmount=fn;},
    powerKey:undefined, powerPublication:undefined, stopPower:undefined,
    pendingRead:null, pendingSave:null, refreshRequested:false, busy:{value:false}, snapshot:{value:null}, snapshotPermit:null, draft:{value:''},
    timer:undefined, clearInterval:id=>cancelledTimers.push(id),
    onSharedPowerLifecycle:fn=>{listen=fn;fn(c.power);return()=>{listen=undefined;};},
    accept:raw=>accepted.push(raw),
    invoke:(command,args,options)=>new Promise(resolve=>calls.push({command,args,options,resolve})),
  };
  c.getSharedPowerLifecycle=()=>c.power;
  c.confirmSharedPowerPublication=async (permit, signal)=> (!confirmRead || await confirmRead(signal)) &&
    permit.wire.powerPublicationRevision===(c.nativePublication ?? c.power.publicationRevision);
  const show = visible => {shown=visible;onVisibility?.({visible});};
  const flush = () => new Promise(resolve=>setImmediate(resolve));
  vm.runInNewContext(presentationProgram,c);
  mount();activate();assert.equal(calls.length,1);
  c.timer=42;c.snapshot.value={ selected:'mib:4096' };c.snapshotPermit=c.captureDedicatedMemoryPower();c.draft.value='mib:8192';
  show(false);
  assert.equal(c.document.hidden,false);
  assert.equal(calls[0].options.signal.aborted,true,'Native hide must retire the read even when the document remains visible');
  assert.equal(listen,undefined);
  assert.deepEqual(cancelledTimers,[42]);assert.equal(c.timer,undefined);
  assert.equal(c.snapshot.value,null);assert.equal(c.snapshotPermit,null);assert.equal(c.draft.value,'');
  focus();assert.equal(calls.length,1);
  show(true);show(true);assert.equal(calls.length,2);
  calls[0].resolve('hidden');calls[1].resolve('shown');await flush();
  assert.deepEqual(accepted,['shown']);
  deactivate();show(false);show(true);focus();assert.equal(calls.length,2);
  show(false);activate();assert.equal(calls.length,2);
  show(true);assert.equal(calls.length,3);
  let finishConfirmation, confirmationSignal;
  confirmRead = signal => new Promise(resolve => {
    finishConfirmation = resolve;
    confirmationSignal = signal;
  });
  calls[2].resolve('closed during power confirmation');await flush();
  assert.equal(confirmationSignal,calls[2].options.signal);
  assert.equal(confirmationSignal.aborted,false);
  unmount();assert.equal(onVisibility,undefined);assert.equal(focus,undefined);
  assert.equal(calls[2].options.signal.aborted,true);
  finishConfirmation(true);await flush();
  assert.deepEqual(accepted,['shown']);
  assert.equal(calls.length,3);
}
for (const retireDuring of ['write', 'confirmation']) {
  let listen, finishConfirmation, confirmationSignal, feedback = 0;
  const calls = [], accepted = [];
  const c = { AbortController, power:{...ready}, active:false, inPage:true, generation:0,
    isUiVisible:()=>true, powerKey:undefined, powerPublication:undefined, stopPower:undefined,
    pendingRead:null, pendingSave:null, refreshRequested:false, busy:{value:false}, snapshot:{value:null},
    visible:{value:true}, dirty:{value:true}, draft:{value:'mib:4096'}, error:{value:''}, receivedAt:Date.now(),
    ownsDeviceAction:()=>true, sameAdapter:()=>true, captureKeyFeedbackAction:()=>()=>{feedback++;},
    onSharedPowerLifecycle:fn=>{listen=fn;fn(c.power);return()=>{listen=undefined;};},
    accept:raw=>{accepted.push(raw);return raw;}, clearSnapshot:()=>{c.snapshot.value=null;c.snapshotPermit=null;},
    invoke:(command,args,options)=>new Promise(resolve=>calls.push({command,args,options,resolve})),
  };
  c.getSharedPowerLifecycle=()=>c.power;
  c.confirmSharedPowerPublication=async (permit, signal)=>{
    if (retireDuring === 'confirmation' && permit.wire.powerPublicationRevision === 8) {
      confirmationSignal=signal;
      return new Promise(resolve=>{finishConfirmation=resolve;});
    }
    return permit.current();
  };
  const publish = patch => {c.power={...c.power,...patch};listen(c.power);};
  const flush = () => new Promise(resolve=>setImmediate(resolve));
  vm.runInNewContext(readProgram, c);
  c.activate();
  c.snapshot.value={fence:'adapter-fence'};
  c.snapshotPermit=c.captureDedicatedMemoryPower();
  const saving=c.save({});
  assert.equal(calls[1].command,'gpu.dedicatedMemory.set');
  if (retireDuring === 'confirmation') { calls[1].resolve(receipt);await flush(); }
  publish({phase:'suspending',publicationRevision:9});
  publish({phase:'ready',generation:6,publicationRevision:10});
  assert.equal(calls.length,3,'successor Ready must issue a read while retired save remains unresolved');
  assert.equal(calls[2].command,'gpu.dedicatedMemory.get');
  assert.equal(calls[2].args.powerPublicationRevision,10);
  assert.equal(calls[1].options.signal.aborted,true);
  if (retireDuring === 'confirmation') assert.equal(confirmationSignal.aborted,true);
  calls[2].resolve('successor');await flush();
  if (retireDuring === 'confirmation') finishConfirmation(true);else calls[1].resolve(receipt);
  await saving;
  assert.deepEqual(accepted,['successor']);
  assert.equal(feedback,0);
  assert.equal(c.busy.value,false);
  assert.equal(calls.length,3,'old save must not cause a second read or replay the write');
}
console.log('GPU_DEDICATED_MEMORY_POWER_OK cases=18 ports=memory');
