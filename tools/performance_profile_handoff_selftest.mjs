// Check the current dedicated-profile entry points without running WebView or hardware.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(path.resolve('package.json'));
const { transformSync } = require('esbuild'), ts = require('typescript');
const read = file => fs.readFileSync(file, 'utf8');
const copy = value => structuredClone(value);
function load(source, imports = {}, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code, {
    module, exports: module.exports, structuredClone, require: key => {
      if (key in imports) return imports[key];
      throw Error(`Unexpected import ${key}`);
    }, ...globals,
  });
  return module.exports;
}
const policy = load(read('src/bridge/gamePolicyHysteresis.ts'));
const target = load(read('src/bridge/gameCustomProfileTarget.ts'), { './gamePolicyHysteresis': policy });
const mirror = load(read('src/bridge/deckyGameActions.ts'), { './gamePolicyHysteresis': policy });
const profiles = load(read('src/bridge/deckyProfileActions.ts'), {
  './gamePolicyHysteresis': policy, './gameCustomProfileTarget': target, './deckyGameActions': mirror,
});
const models = load(read('src/bridge/performanceControls.ts'));
const game = { name: 'Game', path: 'C:/Games/Fixture.exe', pid: 21, processCreated: 'birth21', identityGeneration: 7 };
const settingsGeneration = 3, key = policy.gamePolicyKey(game);
const expectedTarget = { exe: key, pid: 21, path: game.path, processCreated: 'birth21', identityGeneration: 7, generation: 3 };
const schedule = { profiles: { ac: { performance: { tdpMax: 41 } }, dc: { performance: { tdpMax: 22 } } },
  active: { ac: 'performance', dc: 'performance' } };
const controls = { version: 1, ac: copy(models.defaultContinuousBank('ac')), dc: copy(models.defaultContinuousBank('dc')) };
const frames = { ac: { fps: 90, ceiling: 120, lastFps: 90 }, dc: { fps: 45, ceiling: 60, lastFps: 45 } };
const entry = { controls, displayName: 'Game', enabled: true, ac: { tdpMax: 30 }, dc: { tdpMax: 15 },
  smtIndependent: true, hyperThreadPolicyEnabled: true, hyperThreadPolicy: 'off', future: { marker: 'preserve' } };
const obsolete = { padPersona: 'elite', gyroOverride: 'fps', gyroPreset: 'fps', inputOverrides: { custom: {} } };
const legacy = { ...copy(entry), ...obsolete };
const restored = mirror.makeGameMirrorEntry(legacy, schedule, 'Fallback');
assert.deepEqual(copy(restored), entry);
restored.controls.ac.tdp = 29; restored.future.marker = 'changed';
assert.deepEqual(legacy, { ...entry, ...obsolete });

const panel = read('src/components/GameCustomProfilePanel.vue');
const script = panel.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1];
assert(script);
const tree = ts.createSourceFile('panel.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
{
  const methods = tree.statements.filter(node => ts.isFunctionDeclaration(node) &&
    ['reload', 'retireProfileRead', 'reconcileProfilePower'].includes(node.name?.text));
  let publication = 4;
  const calls = [], config = { value: null }, removal = { value: null }, props = { open: true };
  const currentPermit = () => {
    const revision = publication;
    return revision ? { operationKey: `${revision}:0:0:0`, wire: { powerPublicationRevision: revision }, current: () => revision === publication } : null;
  };
  const view = load(`${methods.map(node => node.getText(tree)).join('\n')}
module.exports={reload, reconcile:typeof reconcileProfilePower === 'function' ? reconcileProfilePower : undefined};`, {}, {
    config, removal, props, AbortController, alive: true, loadRevision: 0, profileRead: undefined, observedProfilePublication: undefined,
    loadedGeneration:{value:undefined},getSettingsGeneration:()=>settingsGeneration,entryPress:undefined,spacePress:undefined,
    isNativeRuntime: true, captureSharedPowerPublicationPermit: currentPermit, announce: () => {},
    loadGameCustomConfig: (access, options) => new Promise(resolve => calls.push({ access, options, resolve })),
  });
  const oldRead = view.reload();
  publication = 0;
  view.reconcile?.();
  assert.equal(calls.length, 1);
  calls[0].resolve({ marker: 'retired' });
  await oldRead;
  assert.equal(config.value, null, 'read returned during sleep must not update the open profile panel');
  publication = 5;
  view.reconcile();
  view.reconcile();
  assert.equal(calls.length, 2, 'successor Ready should trigger one new read');
  assert.equal(calls[1].access, 'read-only');
  assert.equal(calls[0].options.signal.aborted, true);
  calls[1].resolve({ marker: 'current' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(config.value.marker, 'current');
  publication = 6;
  view.reconcile();
  publication = 7;
  view.reconcile();
  assert.equal(calls.length, 4);
  assert.equal(calls[2].options.displayCurrent(), false);
  assert.equal(calls[2].options.signal.aborted, true);
  calls[3].resolve({ marker: 'latest' });
  await new Promise(resolve => setImmediate(resolve));
  calls[2].resolve({ marker: 'late' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(config.value.marker, 'latest');
}
const actions = tree.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'addProfile');
assert.equal(actions.length, 1);
const props = { open: true, game }, busy = { value: false }, existing = { value: undefined }, config = { value: undefined };
const button = { isConnected: true, closest: () => null, getClientRects: () => [{}] };
const panelCalls = [], loaded = { entries: { [key]: entry }, rtss: { [key]: frames } };
let ready = true, nativeReady = true, retireAfterSave = false, sleepDuringRead = false, sleepDuringRestore = false, createAdmission;
const permit = { current: () => ready };
const profileReads=tree.statements.filter(node=>ts.isFunctionDeclaration(node)&&['retireProfileRead','readProfileAfterWrite'].includes(node.name?.text)).map(node=>node.getText(tree)).join('\n');
const { addProfile } = load(`${profileReads}\n${actions[0].getText(tree)}\nmodule.exports={addProfile};`, {}, {
  loadRevision:0,profileRead:undefined,loadedGeneration:{value:settingsGeneration},removalRevision:{value:undefined},
  dedicated:{get value(){return !!existing.value||!!config.value?.entries?.[key]}},
  props, busy, entry: existing, key: { value: key }, config, gameName: { value: 'Game' }, alive: true, presentationRevision: 1,
  isNativeRuntime: true, captureSharedPowerPublicationPermit: () => ready ? permit : null,
  topGamepadModal: () => null, document: { activeElement: null }, getComputedStyle: () => ({visibility:'visible'}),
  captureKeyFeedbackPopupActivation: () => ({}), sendKeyFeedback: () => panelCalls.push('cue'), getSettingsGeneration: () => settingsGeneration,
  tryAcquireQuickAction: () => { panelCalls.push('acquire'); return () => panelCalls.push('release'); },
  ...target, createGameCustomProfile: async (identity, name, options) => {
    assert.equal(options.power, permit); assert.equal(options.admit(), true);
    createAdmission = options.admit; panelCalls.push(copy([identity, name]));
    if (retireAfterSave) ready = false;
    return true;
  },
  confirmSharedPowerPublication: async original => { assert.equal(original, permit); return nativeReady && original.current(); },
  loadGameCustomConfig: async access => { assert.equal(access, 'read-only'); if (sleepDuringRead) nativeReady = false; return loaded; },
  restorePerformanceScheduleIfConfigured: async (_reason, options) => {
    assert.equal(options.ownsPowerRequest(), true);
    ready=false;assert.equal(options.ownsPowerRequest(),false);ready=true;
    panelCalls.push('restore'); if (sleepDuringRestore) nativeReady = false; return 'game';
  },
  reload: async access => { assert.equal(access, 'read-only'); panelCalls.push('reload'); },
  announce: (_message,error) => { if (error) panelCalls.push(error); }, emit: event => panelCalls.push(event),
});
await addProfile({ currentTarget: button });
assert.deepEqual(panelCalls, ['acquire', [expectedTarget, 'Game'], 'cue', 'restore', 'changed', 'release']);
assert.equal(config.value, loaded); assert.equal(busy.value, false);
existing.value = entry;
await addProfile({ currentTarget: button });
assert.equal(panelCalls.length, 6, 'existing profile must not be rebuilt by the panel');
props.open = false;
assert.equal(createAdmission(), false, 'closed panel revokes the creation admission');
props.open = true;
existing.value = undefined; config.value=undefined; panelCalls.length = 0; ready = false;
await addProfile({ currentTarget: button });
assert.deepEqual(panelCalls, [], 'missing permit must not acquire the mutex or call the writer');
ready = true; retireAfterSave = true; config.value = undefined;
await addProfile({ currentTarget: button });
assert.deepEqual(panelCalls.slice(0,2), ['acquire', [expectedTarget, 'Game']]);
assert.match(panelCalls[2], /专属配置已保存，应用尚未完成/);
assert.deepEqual(panelCalls.slice(3), ['release'], 'retired permit cannot restore the runtime owner or emit success');
assert.equal(config.value, undefined); assert.equal(busy.value, false);

ready = true; retireAfterSave = false; sleepDuringRead = true; nativeReady = true;
panelCalls.length = 0; config.value = undefined;
await addProfile({ currentTarget: button });
assert.deepEqual(panelCalls.slice(0, 2), ['acquire', [expectedTarget, 'Game']]);
assert.match(panelCalls[2], /专属配置已保存，应用尚未完成/, 'a late configuration receipt cannot confirm the gesture');
assert.deepEqual(panelCalls.slice(3), ['release']);
assert.equal(config.value, undefined, 'a late configuration receipt cannot update the panel');
sleepDuringRead = false; sleepDuringRestore = true; nativeReady = true; panelCalls.length = 0;
await addProfile({ currentTarget: button });
assert.deepEqual(panelCalls.slice(0, 4), ['acquire', [expectedTarget, 'Game'], 'cue', 'restore']);
assert.match(panelCalls[4], /专属配置已保存，应用尚未完成/, 'a late restoration receipt cannot announce success');
assert.deepEqual(panelCalls.slice(5), ['release']);

const autoMethod = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'setAutoMemory');
assert.ok(autoMethod);
async function runAutoMemory({sleepDuringRead = false, retireDuringConfirmation} = {}) {
  const original = { autoMemory: false }, persisted = { autoMemory: true };
  const config = { value: original }, calls = [], busy = { value: false };
  let nativeReady = true;
  let activeRevision = 1, activeSettingsGeneration = settingsGeneration;
  const autoPermit = { wire: { powerScope: [3, 2, 8], powerPublicationRevision: 12 }, current: () => true };
  const confirmations = [];
  const { setAutoMemory } = load(profileReads+'\n'+autoMethod.getText(tree) + '\nmodule.exports={setAutoMemory};', {}, {
    panel:{value:null},loadRevision:0,profileRead:undefined,loadedGeneration:{value:settingsGeneration},
    config, busy, presentationRevision: 1, activePresentation: revision => revision === activeRevision,
    getSettingsGeneration: () => activeSettingsGeneration,
    setGameCustomAutoMemory: async (enabled, generation, originalPermit) => {
      assert.equal(originalPermit, autoPermit); assert.equal(enabled, true); assert.equal(generation, settingsGeneration);
      calls.push('write');
    },
    loadGameCustomConfig: async access => {
      assert.equal(access, 'read-only');
      if (sleepDuringRead) nativeReady = false;
      return persisted;
    },
    confirmSharedPowerPublication: async scope => {
      confirmations.push({ wire: scope.wire, current: scope.current(), nativeReady, calls: [...calls] });
      if (retireDuringConfirmation) {
        await Promise.resolve();
        if (retireDuringConfirmation === 'presentation') activeRevision++;
        else activeSettingsGeneration++;
        assert.equal(scope.current(), false, 'the confirmation must use the original page and settings generation');
        return true;
      }
      return nativeReady && scope.current();
    },
    autoMemory: { get value() { return config.value.autoMemory; } }, autoMemoryNotice: { value: '' },
    reload: async () => { calls.push('reload'); }, announce: (message, error) => calls.push(error ? 'partial' : 'success'),
    emit: name => calls.push(name),
  });
  await setAutoMemory(true, () => calls.push('cue'), autoPermit);
  assert.equal(confirmations.length, 1);
  assert.equal(confirmations[0].wire, autoPermit.wire);
  assert.equal(confirmations[0].current, true);
  assert.equal(confirmations[0].nativeReady, !sleepDuringRead);
  assert.deepEqual(confirmations[0].calls, ['write']);
  assert.equal(busy.value, false);
  return {calls, config: config.value, original, persisted};
}
const staleAuto = await runAutoMemory({sleepDuringRead:true});
assert.deepEqual(staleAuto.calls, ['write', 'partial'], 'a late auto-memory read cannot confirm a gesture');
assert.equal(staleAuto.config, staleAuto.original);
const freshAuto = await runAutoMemory();
assert.deepEqual(freshAuto.calls, ['write','cue','success','changed']);
assert.equal(freshAuto.config, freshAuto.persisted);

for (const boundary of ['presentation', 'settings']) {
  const retired = await runAutoMemory({ retireDuringConfirmation: boundary });
  assert.deepEqual(retired.calls, ['write'], `a retired ${boundary} cannot consume a Ready confirmation`);
  assert.equal(retired.config, retired.original);
}

const file = { entries: { [key]: { ...legacy, enabled: false } }, rtss: { [key]: frames } };
const source = { identity: { scope: 'global' }, controls, frameRates: frames, hyperThreadMode: 'off' };
const context = { generation: 4, gameIdentity: mirror.gameMirrorIdentity(game), checkpoint() {}, gameAdmission: {
  profile: profiles.gameProfileRevision(file, key), profileSource: profiles.gameProfileImportSource(source), schedule: JSON.stringify(schedule),
} };
let captures = 0, releases = 0, imports = 0, successor = source, imported;
const decky = profiles.createProfileMirrorActions({
  allowed: () => true, game: () => game, label: () => 'Game', settingsGeneration: () => settingsGeneration,
  power: async () => ({ phase: 'ready', hardwareWritesAllowed: true, generation: 4 }), acquire: () => () => { releases++; },
  load: async () => file, schedule: async () => schedule, currentSchedule: () => schedule,
  snapshot: async () => ++captures % 2 ? source : successor,
  import: async (identity, revision, profile, pair, checkpoint) => {
    checkpoint(); imports++; imported = { identity, revision, profile, pair };
  }, restore: async current => { assert.equal(current(), true); return 'game'; },
});
const request = { field: 'profile', value: 'dedicated' };
assert.equal((await decky.execute(request, context)).applied, true);
assert.deepEqual(copy(imported.identity), expectedTarget);
assert.equal(imported.revision, context.gameAdmission.profile);
assert.deepEqual(copy(imported.profile.controls), controls);
assert.deepEqual(copy(imported.pair), frames);
assert.notEqual(imported.profile.controls, controls); assert.notEqual(imported.pair, frames);
assert.equal(imported.profile.hyperThreadPolicy, 'off'); assert.equal(imported.profile.hyperThreadPolicyEnabled, true);
for (const field of Object.keys(obsolete)) assert.equal(Object.hasOwn(imported.profile, field), false);
successor = copy(source); successor.frameRates.dc.fps = 30;
await assert.rejects(decky.execute(request, context), /GAME_PROFILE_SOURCE_CHANGED/);
assert.equal(imports, 1); assert.equal(releases, 2);

assert.match(read('src/views/PerformanceScheduleView.vue'), /ContinuousPerformancePanel scope="effective"/);
assert.doesNotMatch(panel, /<ContinuousPerformancePanel\b/);
console.log(JSON.stringify({ pass: true, count: 14, cases: [
  'profile panel retires sleep-time reads and reads once on successor Ready',
  'legacy constructor preserves independent SMT, AC/DC and extensions while stripping obsolete input',
  'panel hands the full target to the creation owner and does not recreate an existing profile',
  'panel does not acquire or write without the native power permit',
  'panel drops the stale readback and cannot restore or confirm on a retired permit',
  'panel cannot publish a configuration receipt after a hidden Native power advance',
  'panel cannot announce restoration on a late scheduler receipt',
  'late auto-memory read cannot update the toggle or confirm a gesture',
  'current auto-memory read updates the toggle and confirms once',
  'auto-memory confirmation cannot publish into a successor presentation',
  'auto-memory confirmation cannot publish into a successor settings generation',
  'Decky snapshots both performance banks, SMT and FPS without importing obsolete input',
  'Decky rejects a changed FPS snapshot before import and releases the mutex',
  'effective performance editor remains in the performance view, not the management popup',
], hardwareWrites: 0 }));
