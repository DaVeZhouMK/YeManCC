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
const readProgram = transformSync((power + bridge + section(component, 'function drainRefresh()', 'function ownsDeviceAction(') +
  section(component, 'function activate()', 'function visibilityChanged(')).replace(/^export /gm, ''), { loader: 'ts' }).code;
const ready = { phase:'ready', known:true, hardwareWritesAllowed:true, generation:5, suspendSerial:3,
  observedNotificationSequence:21, publicationRevision:8, admissionRevision:1 };

function fixture(powerOverrides = {}) {
  let reply, reject, accepted = 0, feedback = 0, reads = 0;
  const calls = [], selected = { fence:'adapter-fence', pnpId:'pci', luid:'luid', provider:'rog-vram' };
  const c = { power:{...ready,...powerOverrides}, snapshot:{value:selected}, visible:{value:true}, dirty:{value:true},
    pendingRead:null, refreshRequested:false,
    draft:{value:'mib:4096'}, busy:{value:false}, error:{value:''}, active:true, generation:0, receivedAt:Date.now(),
    ownsDeviceAction:()=>true, captureKeyFeedbackAction:()=>()=>{feedback++;},
    sameAdapter:(before,after)=>before.pnpId===after.pnpId&&before.luid===after.luid,
    accept:raw=>{accepted++;return raw;}, refresh:()=>{reads++;}, clearSnapshot:()=>{c.snapshot.value=null;c.snapshotPermit=null;},
    invoke:(command, args)=>{calls.push({command,args});return new Promise((r,j)=>{reply=r;reject=j;});} };
  c.getSharedPowerLifecycle = () => c.power;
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
    powerKey:undefined, powerPublication:undefined, stopPower:undefined,
    pendingRead:null, refreshRequested:false, busy:{value:false}, snapshot:{value:null},
    onSharedPowerLifecycle:fn=>{listen=fn;fn(c.power);return()=>{listen=undefined;};},
    accept:raw=>accepted.push(raw), clearSnapshot:()=>{clears++;},
    invoke:(command,args,options)=>new Promise(resolve=>calls.push({command,args,options,resolve})),
  };
  c.getSharedPowerLifecycle=()=>c.power;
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
  c.suspend();
  assert.equal(listen,undefined);
  assert.equal(calls[3].options.signal.aborted,true);
  calls[3].resolve('closed');await flush();
  assert.deepEqual(accepted,['current']);
}
console.log('GPU_DEDICATED_MEMORY_POWER_OK cases=13 ports=memory');
