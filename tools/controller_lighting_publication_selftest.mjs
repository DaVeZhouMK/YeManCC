import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { build, transform } from 'esbuild';
import { fileURLToPath } from 'node:url';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
await withMonitorModelOutput(null,'controller-lighting-publication',async()=>{

const card = fs.readFileSync(new URL('../src/components/ControllerFeedbackCapabilitiesCard.vue', import.meta.url), 'utf8');
const slice = (first, last) => {
  const start = card.indexOf(first), end = card.indexOf(last, start + first.length);
  assert(start >= 0 && end > start);
  return card.slice(start, end);
};
const source = [slice('let applyTimer:', 'async function copyDiagnostics'),
  slice('let ledApplyRequest', 'async function onOwnership'),
  slice('async function commitLighting<', 'function chooseLighting'),
  'let capabilityPermit = null, stopCapabilityPower;',
  slice('async function refreshCapabilities(', 'async function saveFeedback('),
  slice('function activateFeedback()', 'onMounted(activateFeedback)')].join('\n');
const compiled0 = (await transform(source,{loader:'ts'})).code;
const compiled1 = (await transform(slice('async function saveFeedback(', 'let applyTimer:'),{loader:'ts'})).code;
const compiled2 = (await transform(slice('async function loadFeedback(', 'async function refreshCapabilities('),{loader:'ts'})).code;
const powerModule = {exports:{}};
const powerSource = (await build({
  entryPoints:[fileURLToPath(new URL('../src/bridge/powerLifecycleState.ts', import.meta.url))],
  bundle:true, platform:'node', format:'cjs', write:false,
})).outputFiles[0].text;
vm.runInNewContext(powerSource, {module:powerModule});
const {captureSharedPowerPublicationPermit, sharedPowerWriteScope, sharedPowerOperationKey} = powerModule.exports;
const ready = {known:true, phase:'ready', hardwareWritesAllowed:true, generation:3, suspendSerial:2,
  observedNotificationSequence:10, publicationRevision:7, admissionRevision:1};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
function setup() {
  const ref = value => ({value}), timers = new Set(), applied = [], saved = [];
  const c = {ref, isUiVisible:()=>true, confirmSharedPowerPublication:async p=>p.current(), power:{...ready}, feedbackActive:true, feedbackEpoch:1, ownershipBusy:ref(false), ledAvailable:ref(true),
    oemLightingSelected:ref(false), ayaLightingLoading:ref(false), ayaFeedback:ref(false),
    feedbackLoaded:ref(true), capsLoading:ref(false), capsAdmitted:ref(false), caps:ref({oemRestoreAvailable:true}), status:ref('unchanged'),
    settings:ref({lighting:{enabled:true, mode:'solid'}}), cancelLightingDraft(){},
    sharedPowerWriteScope, sharedPowerOperationKey, clampLedModeToCaps(){}, clampPresetToCaps(){},
    window:{setTimeout(fn){timers.add(fn);return fn;},clearTimeout(fn){timers.delete(fn);}},
    saveFeedback(patch,permit){const d=deferred();saved.push({patch,permit,...d});return d.promise;},
    gamepadFeedback:{setLed(args,wire){const d=deferred();applied.push({args,wire,...d});return d.promise;}},
  };
  c.currentFeedbackSession = epoch => c.feedbackActive && epoch === c.feedbackEpoch;
  c.getSharedPowerLifecycle = () => c.power;
  c.captureSharedPowerPublicationPermit = () => captureSharedPowerPublicationPermit(c.getSharedPowerLifecycle);
  vm.runInNewContext(compiled0,c);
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
  await new Promise(resolve=>setImmediate(resolve));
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
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(applied.length,1);
  assert.equal(applied[0].wire,saved[0].permit.wire);
  assert.equal(applied[0].args.mode,'breathing');
  applied[0].resolve({ok:true});await new Promise(resolve=>setImmediate(resolve));
  assert.notEqual(c.status.value,'unchanged');
}
for (const startup of ['current','changed','unknown','deactivated']) {
  const {c,applied}=setup();
  c.feedbackActive=false;
  c.feedbackLoaded.value=false;
  if(startup==='unknown')c.power=null;
  const reads=[];let loads=0, changed, releases=0;
  c.onSharedPowerLifecycle=fn=>{changed=fn;fn();return()=>{releases++;};};
  c.gamepadFeedback.capabilities=permit=>{const d=deferred();reads.push({permit,...d});return d.promise;};
  c.loadFeedback=async()=>{loads++;c.feedbackLoaded.value=true;};
  c.activateFeedback();
  assert.equal(reads.length,startup==='unknown'?0:1);
  if(startup==='unknown'){c.power={...ready};changed();}
  if(startup==='changed'){
    c.power={...ready,phase:'suspended',hardwareWritesAllowed:false};changed();
    assert.equal(c.capsAdmitted.value,false);assert.equal(reads.length,1);
    c.power={...ready,publicationRevision:8};changed();changed();
    assert.equal(reads.length,2);
    assert.equal(reads[1].permit.wire.powerPublicationRevision,8);
  }
  if(startup==='deactivated'){
    Object.assign(c,{strengthRow:{value:null},stopLightingObservers(){},cancelStrengthEdit(){},
      feedbackSavePending:false,feedbackSaveRequest:0,retireVibrationTest:undefined,
      vibrationTestBusy:{value:false},vibrationTestMessage:{value:''},vibrationTestFailed:{value:false}});
    c.deactivateFeedback();assert.equal(releases,1);
  }
  reads.at(-1).resolve({machineFamily:'current'});await new Promise(resolve=>setImmediate(resolve));
  if(startup==='deactivated'){
    assert.equal(loads,0);assert.equal(c.capsAdmitted.value,false);assert.equal(applied.length,0);continue;
  }
  if(startup==='changed'){
    reads[0].resolve({machineFamily:'stale'});await new Promise(resolve=>setImmediate(resolve));
    assert.equal(c.caps.value.machineFamily,'current');
  }
  assert.equal(loads,1);
  assert.equal(c.capsAdmitted.value,true);
  assert.equal(applied.length,startup==='current'?1:0);
}
{
  const {c}=setup();
  c.feedbackSaveRequest=0;
  c.feedbackSavePending=false;
  c.feedbackSaveIssue={value:'unchanged'};
  let reject;
  c.saveSettingsSection=()=>new Promise((_,fail)=>{reject=fail;});
  vm.runInNewContext(compiled1,c);
  const pending=c.saveFeedback({lighting:{mode:'breathing'}},c.captureLightingPermit());
  c.power.publicationRevision++;
  reject(Error('late settings failure'));
  assert.equal(await pending,undefined); // Unconfirmed power cannot authorize follow-up writes.
  assert.equal(c.feedbackSaveIssue.value,'unchanged');
}
{
  const {c}=setup();
  c.feedbackLoaded.value=false;
  c.feedbackLoadFailed={value:false};
  c.DEFAULT_FEEDBACK={vibrationStrength:70};
  c.clampInt=value=>value;
  c.readLighting=value=>value;
  const reads=[];
  c.loadScopedSettings=scope=>{const reply=deferred();reads.push({scope,...reply});return reply.promise;};
  vm.runInNewContext(compiled2,c);
  const old=c.captureSharedPowerPublicationPermit();
  const first=c.loadFeedback(old,old.current);
  c.power.publicationRevision++;
  assert.throws(reads[0].scope.check,/SUPERSEDED/);
  const fresh=c.captureSharedPowerPublicationPermit();
  const second=c.loadFeedback(fresh,fresh.current);
  assert.deepEqual(reads.map(read=>read.scope.powerPublicationRevision),[7,8]);
  reads[1].resolve({gamepad:{feedback:{vibrationStrength:55,lighting:{mode:'breathing'}}}});
  await second;
  reads[0].resolve({gamepad:{feedback:{vibrationStrength:99,lighting:{mode:'solid'}}}});
  await first;
  assert.equal(c.settings.value.vibrationStrength,55);
  assert.equal(c.settings.value.lighting.mode,'breathing');
  assert.equal(c.feedbackLoaded.value,true);
}
for (const mode of ['automatic','manual','power','leave','hidden','foreign','manual-first','non-deck']) {
  const {c,timers,applied,saved}=setup();
  const pending={vibrationAvailable:false,vibrationReason:'neptune-source-pending',vibrationBackend:mode==='non-deck'?'none':'neptune-hid',ledAvailable:false};
  const response=deferred();
  let queries=0;
  c.gamepadFeedback.capabilities=async()=>++queries===1?pending:response.promise;
  await c.refreshCapabilities(1,null);
  if(mode==='non-deck'){assert.equal(timers.size,0);continue;}
  assert.equal(timers.size,1);
  if(mode!=='manual-first') [...timers][0]();
  else void c.recheckDeckInput();
  assert.equal(timers.size,0);
  await c.recheckDeckInput();
  assert.equal(queries,2);
  if(mode==='power') c.power.publicationRevision++;
  if(mode==='leave') c.feedbackEpoch++;
  if(mode==='hidden') c.isUiVisible=()=>false;
  const ok={...pending,ledAvailable:true,vibrationAvailable:true,vibrationReason:'ok'};
  response.resolve(mode==='manual'?pending:mode==='foreign'?{...ok,vibrationBackend:'xinput'}:ok);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(c.caps.value.vibrationAvailable,mode==='automatic'||mode==='manual-first');
  if(mode==='manual'){
    c.gamepadFeedback.capabilities=async()=>ok;
    await c.recheckDeckInput();
    assert.equal(c.caps.value.vibrationAvailable,true);
  }
  assert.deepEqual([timers.size,applied.length,saved.length,c.caps.value.ledAvailable],[0,0,0,false]);
}
console.log('CONTROLLER_LIGHTING_PUBLICATION_OK cases=13 deck=8 ports=memory');
});
