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
const actions = tree.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'addProfile');
assert.equal(actions.length, 1);
const props = { open: true, game }, busy = { value: false }, existing = { value: undefined }, config = { value: undefined };
const button = { isConnected: true, closest: () => null, getClientRects: () => [{}] };
const panelCalls = [], loaded = { entries: { [key]: entry }, rtss: { [key]: frames } };
const { addProfile } = load(`${actions[0].getText(tree)}\nmodule.exports={addProfile};`, {}, {
  props, busy, entry: existing, key: { value: key }, config, gameName: { value: 'Game' }, alive: true, presentationRevision: 1,
  topGamepadModal: () => null, document: { activeElement: null }, getComputedStyle: () => ({visibility:'visible'}),
  captureKeyFeedbackPopupActivation: () => null, getSettingsGeneration: () => settingsGeneration,
  tryAcquireQuickAction: () => { panelCalls.push('acquire'); return () => panelCalls.push('release'); },
  ...target, createGameCustomProfile: async (...args) => { panelCalls.push(copy(args)); return true; },
  loadGameCustomConfig: async () => loaded, restorePerformanceScheduleIfConfigured: async () => { panelCalls.push('restore'); return 'game'; },
  announce: () => {}, emit: event => panelCalls.push(event),
});
await addProfile({ currentTarget: button });
assert.deepEqual(panelCalls, ['acquire', [expectedTarget, 'Game'], 'restore', 'changed', 'release']);
assert.equal(config.value, loaded); assert.equal(busy.value, false);
existing.value = entry;
await addProfile({ currentTarget: button });
assert.equal(panelCalls.length, 5, 'existing profile must not be rebuilt by the panel');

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
console.log(JSON.stringify({ pass: true, count: 5, cases: [
  'legacy constructor preserves independent SMT, AC/DC and extensions while stripping obsolete input',
  'panel hands the full target to the creation owner and does not recreate an existing profile',
  'Decky snapshots both performance banks, SMT and FPS without importing obsolete input',
  'Decky rejects a changed FPS snapshot before import and releases the mutex',
  'effective performance editor remains in the performance view, not the management popup',
], hardwareWrites: 0 }));
