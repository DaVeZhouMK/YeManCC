import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import ts from 'typescript';

const read = name => readFileSync(new URL(`../src/bridge/${name}.ts`, import.meta.url), 'utf8')
  .replace(/^import .*;\r?$/gm, '').replace(/^export /gm, '');
const code = transformSync(`${read('inputDiagnostics')}\n${read('inputDiagnosticsUi')}\n` +
  '({initializeInputDiagnosticsUi,setInputDiagnosticsLoggingEnabled,inputDiagnosticsLoggingEnabled,inputDiagnosticsLogCount,observeInputDiagnosticsUi,inputDiagnosticsLogFiles});', {loader:'ts'}).code;
const settings = enabled => ({input:{revision:7, diagnostics:{inputLoggingEnabled:enabled}}});
const deferred = () => {
  let resolve;
  const promise = new Promise(done => {resolve = done;});
  return {promise,resolve};
};
function fixture({ native = true, initialPower = 1 } = {}) {
  let power = initialPower, confirmed = true;
  const reads = [], writes = [];
  const api = runInNewContext(code, {
    isNativeRuntime:native, structuredClone, ref:value=>({value}), gyroVirtualCaptureEnabled:async()=>true,
    captureSharedPowerPublicationPermit:()=>{
      const origin = power;
      return origin === null ? null : {wire:{powerScope:[origin,0,0],powerPublicationRevision:origin},current:()=>power === origin};
    },
    loadSettings:()=>{const pending = deferred(); reads.push(pending); return pending.promise;},
    loadScopedSettings:scope=>{scope.check();const pending = deferred();reads.push({...pending,scope});return pending.promise;},
    confirmSharedPowerPublication:async permit=>permit.current() && confirmed,
    compareAndSwapInputSettings:(revision, patch, current, options)=>{
      const pending = deferred(); writes.push({...pending,revision,patch,current,options}); return pending.promise;
    },
  });
  return {...api, reads, writes, power(value){power = value;}, confirm(value){confirmed = value;}};
}
const drain = () => new Promise(resolve => setImmediate(resolve));
async function save(f, enabled, committed = true) {
  const pending = f.setInputDiagnosticsLoggingEnabled(enabled);
  f.reads.at(-1).resolve(settings(!enabled));
  await drain();
  const write = f.writes.at(-1);
  assert.equal(write.revision,7);
  assert.equal(write.patch.diagnostics.inputLoggingEnabled,enabled);
  if (committed) write.resolve({ok:true});
  return {pending,write};
}
{
  const f = fixture();
  const pending = f.setInputDiagnosticsLoggingEnabled(true);
  const rejected = assert.rejects(pending, /电源状态/);
  f.power(2);
  f.reads[0].resolve(settings(false));
  await drain();
  assert.equal(f.writes.length,0,'retired preference reached settings CAS');
  await rejected;
  console.log('PASS retirement during the baseline read prevents CAS');
}
{
  const f = fixture();
  await (await save(f,true)).pending;
  assert.equal(f.inputDiagnosticsLoggingEnabled.value,true);
  assert.equal(f.inputDiagnosticsLogCount.value,1);
  f.power(null);
  await assert.rejects(f.setInputDiagnosticsLoggingEnabled(false),/电源状态/);
  assert.equal(f.writes.length,1);
  assert.equal(f.inputDiagnosticsLoggingEnabled.value,true);
  assert.equal(f.inputDiagnosticsLogCount.value,1);
  console.log('PASS Ready records enable; a new toggle without Ready does no work');
}
{
  const f = fixture();
  const change = await save(f,true,false);
  assert.deepEqual(Array.from(f.reads[0].scope.powerScope), [1,0,0]);
  assert.equal(f.reads[0].scope.powerPublicationRevision,1);
  assert.equal(change.write.options.powerPublication.wire.powerPublicationRevision,1);
  assert.equal(change.write.current(),true);
  const rejected = assert.rejects(change.pending,/电源状态/);
  f.power(null);
  f.power(2);
  assert.equal(change.write.current(),false);
  assert.equal(change.write.options.powerPublication.current(),false);
  change.write.resolve({ok:true});
  await rejected;
  assert.equal(f.inputDiagnosticsLoggingEnabled.value,false);
  assert.equal(f.inputDiagnosticsLogCount.value,0);
  await (await save(f,true)).pending;
  assert.equal(f.inputDiagnosticsLogCount.value,1);
  console.log('PASS old completion cannot publish preference; fresh Ready operation can append');
}
{
  const f = fixture();
  const change = await save(f,true,false);
  const rejected = assert.rejects(change.pending,/电源状态/);
  f.confirm(false);
  change.write.resolve({ok:true});
  await rejected;
  assert.equal(f.inputDiagnosticsLoggingEnabled.value,false);
  assert.equal(f.inputDiagnosticsLogCount.value,0);
  console.log('PASS missed suspend is confirmed before preference or diagnostic publication');
}
{
  const f = fixture();
  const change = await save(f,true,false);
  const rejected = assert.rejects(change.pending,/电源状态/);
  f.power(2);
  change.write.resolve({ok:false,reason:'revision-conflict'});
  await rejected;
  assert.equal(f.reads.length,1);
  assert.equal(f.writes.length,1);
  assert.equal(f.inputDiagnosticsLoggingEnabled.value,false);
  assert.equal(f.inputDiagnosticsLogCount.value,0);
  console.log('PASS an old CAS conflict never retries against new Ready');
}
{
  const f = fixture();
  const change = await save(f,true,false);
  change.write.resolve({ok:false,reason:'revision-conflict'});
  await drain();
  f.reads[1].resolve(settings(false));
  await drain();
  assert.equal(f.writes.length,2);
  assert.equal(f.writes[1].options.powerPublication,change.write.options.powerPublication);
  f.writes[1].resolve({ok:true});
  await change.pending;
  console.log('PASS current CAS conflict retries once with the same permit');
}
{
  const f = fixture();
  const change = await save(f,true,false);
  const rejected = assert.rejects(change.pending,/电源状态/);
  change.write.resolve({ok:false,reason:'cancelled'});
  await rejected;
  assert.equal(f.writes.length,1);
  assert.equal(f.inputDiagnosticsLoggingEnabled.value,false);
  console.log('PASS commit cancellation cannot report a saved preference');
}
{
  const f = fixture();
  const initial = f.initializeInputDiagnosticsUi(() => true);
  await drain();
  await (await save(f,true)).pending;
  f.reads[0].resolve(settings(false));
  await initial;
  assert.equal(f.inputDiagnosticsLoggingEnabled.value,true);
  assert.equal(f.inputDiagnosticsLogCount.value,1);
  console.log('PASS delayed initialization cannot overwrite confirmed preference');
}
{
  const f = fixture({native:false,initialPower:null});
  await (await save(f,true)).pending;
  assert.equal(f.inputDiagnosticsLogCount.value,1);
  console.log('PASS browser preview does not require a Native permit');
}

const repository = ts.createSourceFile('settingsRepository.ts', read('settingsRepository'), ts.ScriptTarget.Latest, true);
const functions = ['writeSettings', 'compareAndSwapInputSettings'].map(name => {
  const declaration = repository.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration, name);
  return declaration.getText(repository);
});
const repositoryCode = transformSync(`${functions.join('\n')}
  compareAndSwapInputSettings;`, {loader:'ts'}).code;
function repositoryFixture() {
  let active = true;
  let reads = 0;
  const transactions = [], disk = deferred(), reply = deferred();
  class Conflict extends Error {}
  const cas = runInNewContext(repositoryCode, {
    writeQueue:Promise.resolve(), settingsGeneration:1, settingsLocationResolved:true, SETTINGS_FILE:'inert.json',
    recoveryState:{status:'ready'}, cache:null, verifiedVersion:null, assertSettingsGeneration:()=>{},
    loadSettings:()=>{throw Error('unexpected fallback');}, readJson:()=>{++reads;return disk.promise;},
    assertCompatibleSchema:()=>{}, hasCompletedSettingsBaseline:()=>true, isObject:value=>!!value && typeof value==='object',
    normalize:structuredClone, snapshotSettingsData:structuredClone, structuredClone, prepareGlobalShortcutEdit:value=>value,
    evaluateInputCasWrite:(input, revision, patch, write)=>{
      assert.equal(write,true);
      return {ok:true,revision:revision+1,value:{...input,...patch,revision:revision+1}};
    },
    computeInputConfigHash:input=>JSON.stringify(input.diagnostics), rememberOrdinaryBootPreferences:()=>{},
    guardFirstBootPreferenceWrite:()=>false, notifyInputSettingsChanged:()=>{},
    boundedSettingsIO:request=>request, settingsStore:{write:(path,content,options)=>{
      transactions.push({path,content,options});return reply.promise;
    }},
    SettingsPowerSuperseded:class extends Error {}, InputRuntimePowerSuperseded:Conflict, InputSettingsCommitConflict:Conflict,
    VirtualStartProtectionActive:Conflict, MonitorEditorWriteConflict:Conflict, MonitorUnderlayWriteConflict:Conflict,
    ControllerLightingChanged:Conflict, FanPresetChanged:Conflict, QuickAppListChanged:Conflict,
  });
  const powerPublication = {wire:{powerScope:[8,13,21],powerPublicationRevision:34}, current:()=>active};
  return {start:()=>cas(7,{diagnostics:{inputLoggingEnabled:true}},undefined,{powerPublication}),
    retire:()=>{active=false;}, reads:()=>reads, transactions, disk, reply};
}
{
  const f = repositoryFixture(), pending = f.start();
  f.retire();
  await assert.rejects(pending,/电源状态/);
  assert.equal(f.reads(),0);
  console.log('PASS retired queued CAS stops before repository I/O');
}
{
  const f = repositoryFixture(), pending = f.start();
  await drain();
  f.retire();
  f.disk.resolve(settings(false));
  await assert.rejects(pending, /电源许可已失效/);
  assert.equal(f.transactions.length,0);
  console.log('PASS repository retirement during disk read prevents dispatch');
}
for (const outcome of ['native-denied', 'committed-late', 'committed-current']) {
  const f = repositoryFixture(), pending = f.start();
  f.disk.resolve(settings(false));
  await drain();
  assert.equal(f.transactions.length,1);
  const [{content, options}] = f.transactions;
  assert.deepEqual(options.powerScope,[8,13,21]);
  assert.equal(options.powerPublicationRevision,34);
  assert.equal(options.expectedInputRevision,7);
  if (outcome === 'committed-late') f.retire();
  f.reply.resolve(outcome === 'native-denied' ? {ok:false, reason:'settings-power-superseded'} : {ok:true, content});
  const result = await pending;
  assert.equal(result.ok,outcome === 'committed-current');
  if (result.ok) assert.equal(result.value.diagnostics.inputLoggingEnabled,true);
  else assert.equal(result.reason,'cancelled');
  console.log(`PASS repository exact wire and ${outcome}`);
}

{
  const probes = [];
  let listener;
  const ui = runInNewContext(code, {
    isNativeRuntime:true, ref:value=>({value}), AbortController,
    app:{dataDir:async()=>'G:\\inert'},
    fs:{exists:(file,_timeout,signal)=>{
      const probe=deferred(); probes.push({...probe,file,signal}); return probe.promise;
    }},
    captureSharedPowerPublicationPermit:()=>null,
    isUiPowerReady:power=>power.phase==='ready' && !power.notificationPending,
    onSharedPowerLifecycle:callback=>{listener=callback;return()=>{listener=undefined;};},
  });
  const owner=ui.observeInputDiagnosticsUi();
  const ready={phase:'ready',generation:3,suspendSerial:2,observedNotificationSequence:5};
  await drain();
  assert.equal(probes.length,0);
  listener(ready);
  await drain();
  listener({...ready,notificationPending:true});
  assert.equal(probes[0].signal.aborted,true);
  listener({...ready,generation:4});
  await drain();
  probes[1].resolve(true);
  await drain();
  probes[0].resolve(false);
  await drain();
  assert.equal(ui.inputDiagnosticsLogFiles.value,true);
  assert.equal(probes.length,2,'a retired primary probe cannot reach the rotated file');
  listener({...ready,generation:4,publicationRevision:99});
  await drain();
  assert.equal(probes.length,2,'metadata-only publication must not start another probe');
  const transient=owner.refresh();
  await drain();
  probes[2].resolve(undefined);
  await drain();
  assert.match(probes[3].file,/\.prev$/);
  probes[3].resolve(false);
  await transient;
  assert.equal(ui.inputDiagnosticsLogFiles.value,true,'unknown cannot erase confirmed presence');
  const missing=owner.refresh();
  await drain();
  probes[4].resolve(false);
  await drain();
  probes[5].resolve(false);
  await missing;
  assert.equal(ui.inputDiagnosticsLogFiles.value,false);
  const closing=owner.refresh();
  await drain();
  owner.stop();
  assert.equal(listener,undefined);
  assert.equal(probes[6].signal.aborted,true);
  probes[6].resolve(true);
  await closing;
  assert.equal(ui.inputDiagnosticsLogFiles.value,false);
  console.log('PASS file presence Ready read, stale results, unknown, confirmed absence and disposal');
}

{
  const codeWithFeature = transformSync(read('gyroVirtualFeature').replace('import.meta', '({})'), {loader:'ts'}).code + '\n' + code;
  const features = [], reads = [], visibility = [];
  let power;
  let listener;
  const ui = runInNewContext(codeWithFeature, {
    isNativeRuntime:true, ref:value=>({value}), computed:fn=>({get value(){return fn();}}), AbortController,
    app:{dataDir:async()=>'G:\\inert'},
    fs:{exists:(file,_timeout,signal)=>{
      if (file.endsWith('.jsonl') || file.endsWith('.prev')) return Promise.resolve(false);
      const probe=deferred(); features.push({...probe,signal}); return probe.promise;
    }},
    window:{dispatchEvent:event=>visibility.push(event.detail)},
    CustomEvent:class { constructor(type,{detail}) { this.detail=detail; } },
    captureSharedPowerPublicationPermit:()=>{
      const origin=power;
      return {wire:{powerScope:[origin.generation,origin.suspendSerial,origin.observedNotificationSequence],
        powerPublicationRevision:origin.publicationRevision},current:()=>power===origin};
    },
    loadScopedSettings:scope=>{
      scope.check();const probe=deferred();reads.push({...probe,scope});return probe.promise;
    },
    isUiPowerReady:power=>power.phase==='ready' && !power.notificationPending,
    onSharedPowerLifecycle:(callback,options)=>{
      assert.equal(options.observePublicationRevision,true);
      listener=next=>{power=next;callback(next);};return()=>{listener=undefined;};
    },
  });
  const owner=ui.observeInputDiagnosticsUi();
  const ready=generation=>({phase:'ready',generation,suspendSerial:generation,observedNotificationSequence:generation,publicationRevision:generation});
  const resolveFeatures=(start,value)=>features.slice(start,start+2).forEach(probe=>probe.resolve(value));
  assert.equal(features.length,0);
  listener(ready(1));
  listener({phase:'suspending'});
  assert.ok(features.slice(0,2).every(probe=>probe.signal.aborted));
  listener(ready(2));
  resolveFeatures(2,true);
  await drain();
  resolveFeatures(0,false);
  await drain();
  assert.equal(visibility.length,1,'retired feature result cannot republish shared visibility');
  assert.equal(reads.length,1);
  listener({...ready(2),publicationRevision:3});
  resolveFeatures(4,true);
  await drain();
  assert.equal(reads.length,2,'new Ready publication must start a preference read before the old reply');
  assert.equal(reads[0].scope.signal.aborted,true);
  assert.throws(reads[0].scope.check,/已失效/);
  assert.deepEqual(Array.from(reads[1].scope.powerScope),[2,2,2]);
  assert.equal(reads[1].scope.powerPublicationRevision,3);
  reads[1].resolve(settings(true));
  await drain();
  reads[0].resolve(settings(false));
  await drain();
  assert.equal(ui.inputDiagnosticsLoggingEnabled.value,true,'old settings read cannot override current Ready');
  listener(ready(4));
  resolveFeatures(6,undefined);
  await drain();
  assert.equal(reads.length,2);
  assert.equal(visibility.length,2,'unknown directory result cannot republish feature visibility');
  assert.equal(ui.inputDiagnosticsLoggingEnabled.value,true);
  listener(ready(5));
  owner.stop();
  resolveFeatures(8,false);
  await drain();
  assert.equal(visibility.length,2);
  assert.equal(ui.inputDiagnosticsLoggingEnabled.value,true);
  console.log('PASS actual feature probe and preference read retire with Ready scope and page owner');
}
