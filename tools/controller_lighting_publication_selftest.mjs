import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildSync, transformSync } from 'esbuild';
import { fileURLToPath } from 'node:url';

const card = fs.readFileSync(new URL('../src/components/ControllerFeedbackCapabilitiesCard.vue', import.meta.url), 'utf8');
const slice = (first, last) => {
  const start = card.indexOf(first), end = card.indexOf(last, start + first.length);
  assert(start >= 0 && end > start);
  return card.slice(start, end);
};
const source = [slice('let applyTimer:', 'async function copyDiagnostics'),
  slice('let ledApplyRequest', 'async function onOwnership'),
  slice('async function commitLighting<', 'function chooseLighting'),
  slice('function activateFeedback()', 'function deactivateFeedback()')].join('\n');
const powerModule = {exports:{}};
const powerSource = buildSync({
  entryPoints:[fileURLToPath(new URL('../src/bridge/powerLifecycleState.ts', import.meta.url))],
  bundle:true, platform:'node', format:'cjs', write:false,
}).outputFiles[0].text;
vm.runInNewContext(powerSource, {module:powerModule});
const {sharedPowerWriteScope, sharedPowerOperationKey} = powerModule.exports;
const ready = {known:true, phase:'ready', hardwareWritesAllowed:true, generation:3, suspendSerial:2,
  observedNotificationSequence:10, publicationRevision:7, admissionRevision:1};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
function setup() {
  const ref = value => ({value}), timers = new Set(), applied = [], saved = [];
  const c = {power:{...ready}, feedbackActive:true, feedbackEpoch:1, ownershipBusy:ref(false), ledAvailable:ref(true),
    oemLightingSelected:ref(false), ayaLightingLoading:ref(false), ayaFeedback:ref(false),
    feedbackLoaded:ref(true), capsLoading:ref(false), caps:ref({oemRestoreAvailable:true}), status:ref('unchanged'),
    settings:ref({lighting:{enabled:true, mode:'solid'}}), cancelLightingDraft(){},
    sharedPowerWriteScope, sharedPowerOperationKey,
    window:{setTimeout(fn){timers.add(fn);return fn;},clearTimeout(fn){timers.delete(fn);}},
    saveFeedback(patch,permit){const d=deferred();saved.push({patch,permit,...d});return d.promise;},
    gamepadFeedback:{setLed(args,wire){const d=deferred();applied.push({args,wire,...d});return d.promise;}},
  };
  c.currentFeedbackSession = epoch => c.feedbackActive && epoch === c.feedbackEpoch;
  c.getSharedPowerLifecycle = () => c.power;
  vm.runInNewContext(transformSync(source,{loader:'ts'}).code,c);
  return {c,timers,applied,saved};
}
{
  const {c,timers,applied,saved}=setup();
  let accepted=0;
  const pending=c.commitLighting('mode','breathing',()=>{accepted++;});
  c.power.publicationRevision++;
  saved[0].resolve(true);await pending;
  assert.deepEqual([timers.size,applied.length,accepted],[0,0,0]);
  assert.equal(c.settings.value.lighting.mode,'solid');
}
{
  const {c,timers,applied,saved}=setup();
  const pending=c.commitLighting('mode','breathing',()=>{});
  saved[0].resolve(true);await pending;
  assert.equal(timers.size,1);
  c.power.publicationRevision++;
  [...timers][0]();assert.equal(applied.length,0);
}
{
  const {c,applied}=setup();
  const pending=c.applyLed(c.captureLightingPermit());
  assert.equal(JSON.stringify(applied[0].wire),'{"powerScope":[3,2,10],"powerPublicationRevision":7}');
  c.power.publicationRevision++;
  applied[0].resolve({ok:true});await pending;
  assert.equal(c.status.value,'unchanged');
}
for (const blocked of [{phase:'suspended',hardwareWritesAllowed:false},{scopeReadbackPending:true}]) {
  const {c,timers,applied,saved}=setup();
  Object.assign(c.power,blocked);
  await c.commitLighting('mode','breathing',()=>assert.fail('blocked commit acknowledged'));
  assert.deepEqual([timers.size,applied.length,saved.length],[0,0,0]);
}
{
  const {c,timers,applied,saved}=setup();
  const pending=c.commitLighting('mode','breathing',()=>assert.fail('retired commit acknowledged'));
  c.power.admissionRevision++;
  assert.equal(saved[0].permit.current(),false);
  saved[0].resolve(true);await pending;
  assert.deepEqual([timers.size,applied.length],[0,0]);
  assert.equal(c.settings.value.lighting.mode,'solid');
}
{
  const {c,timers,applied,saved}=setup();
  let accepted=0;
  const pending=c.commitLighting('mode','breathing',()=>{accepted++;});
  saved[0].resolve(true);await pending;
  assert.deepEqual([timers.size,accepted],[1,1]);
  [...timers][0]();
  assert.equal(applied.length,1);
  assert.equal(applied[0].wire,saved[0].permit.wire);
  assert.equal(applied[0].args.mode,'breathing');
  applied[0].resolve({ok:true});await new Promise(resolve=>setImmediate(resolve));
  assert.notEqual(c.status.value,'unchanged');
}
for (const startup of ['current','changed','unknown']) {
  const {c,applied}=setup();
  c.feedbackActive=false;
  c.feedbackLoaded.value=false;
  if(startup==='unknown')c.power=null;
  const refresh=deferred();let loads=0;
  c.refreshCapabilities=()=>refresh.promise;
  c.loadFeedback=async()=>{loads++;c.feedbackLoaded.value=true;};
  c.activateFeedback();
  if(startup==='unknown')c.power={...ready};
  if(startup==='changed')c.power.publicationRevision++;
  refresh.resolve();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(loads,1);
  assert.equal(applied.length,startup==='current'?1:0);
}
{
  const {c}=setup();
  c.feedbackSaveRequest=0;
  c.feedbackSavePending=false;
  c.feedbackSaveIssue={value:'unchanged'};
  let reject;
  c.saveSettingsSection=()=>new Promise((_,fail)=>{reject=fail;});
  vm.runInNewContext(transformSync(slice('async function saveFeedback(', 'let applyTimer:'),{loader:'ts'}).code,c);
  const pending=c.saveFeedback({lighting:{mode:'breathing'}},c.captureLightingPermit());
  c.power.publicationRevision++;
  reject(Error('late settings failure'));
  assert.equal(await pending,false);
  assert.equal(c.feedbackSaveIssue.value,'unchanged');
}
console.log('CONTROLLER_LIGHTING_PUBLICATION_OK cases=11 ports=memory');
