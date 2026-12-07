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
const save = section(read('src/components/GpuDedicatedMemorySettings.vue'), 'async function save(', 'function activate()');
const program = transformSync((power + bridge + save).replace(/^export /gm, ''), { loader: 'ts' }).code;
const ready = { phase:'ready', known:true, hardwareWritesAllowed:true, generation:5, suspendSerial:3,
  observedNotificationSequence:21, publicationRevision:8, admissionRevision:1 };

function fixture() {
  let reply, reject, accepted = 0, feedback = 0, reads = 0;
  const calls = [], selected = { fence:'adapter-fence', pnpId:'pci', luid:'luid', provider:'rog-vram' };
  const c = { power:{...ready}, snapshot:{value:selected}, visible:{value:true}, dirty:{value:true},
    draft:{value:'mib:4096'}, busy:{value:false}, error:{value:''}, active:true, generation:0, receivedAt:Date.now(),
    ownsDeviceAction:()=>true, captureKeyFeedbackAction:()=>()=>{feedback++;},
    sameAdapter:(before,after)=>before.pnpId===after.pnpId&&before.luid===after.luid,
    accept:raw=>{accepted++;return raw;}, refresh:()=>{reads++;}, clearTimer(){},
    invoke:(command, args)=>{calls.push({command,args});return new Promise((r,j)=>{reply=r;reject=j;});} };
  c.getSharedPowerLifecycle = () => c.power;
  vm.runInNewContext(program, c);
  return { c, calls, reply:raw=>reply(raw), reject:()=>reject(Error('late IPC error')),
    counts:()=>[accepted,feedback,reads] };
}
const receipt = { ok:true, pnpId:'pci', luid:'luid', selected:'mib:4096', pendingOption:'mib:4096',
  writeDiagnostics:{configurationReadback:true} };
for (const denied of [{known:false},{notificationPending:true},{scopeReadbackPending:true},{hardwareWritesAllowed:false}]) {
  const f=fixture();Object.assign(f.c.power,denied);await f.c.save({});assert.equal(f.calls.length,0);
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
console.log('GPU_DEDICATED_MEMORY_POWER_OK cases=11 ports=memory');
