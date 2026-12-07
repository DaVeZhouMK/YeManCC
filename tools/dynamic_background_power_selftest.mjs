import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function pick(source, from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert(start >= 0 && end > start, from);
  return source.slice(start, end).replace(/^export /gm, '');
}
const ui = read('src/bridge/uiSettings.ts'), view = read('src/views/SettingsView.vue'), app = read('src/App.vue');
const dynamic = read('src/bridge/dynamicBackground.ts');
const { code } = transformSync([
  pick(ui, 'type DynamicBackgroundWritePower', 'export function setUiWallpaperPosition'),
  pick(view, 'const dynamicToggleBusy', 'const videoBatteryPauseBusy'),
  pick(app, 'function onDynamicBackgroundSettingChanged', 'function onGameRulesChanged'),
  pick(dynamic, 'function sameBackgroundSleep', 'async function refreshDynamicBackgroundImpl'),
].join('\n'), { loader: 'ts' });
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function fixture(enabled = false) {
  let writes = 0, reads = 0, recognizes = 0, watches = 0, stops = 0, media = 0, cues = 0;
  const events = [], wire = { powerScope: [4, 2, 12], powerPublicationRevision: 10 };
  const game = deferred(), commit = deferred(), result = deferred();
  const c = {
    admitted: true, rev: 10, persisted: enabled, generation: 1, settingsFeedbackEpoch: 1,
    ref: value => ({ value }), dynamicEnabled: { value: enabled }, dynamicStatus: { value: '' }, errMsg: { value: '' },
    settings: { dynamicBackgroundEnabled: enabled }, writeQueue: Promise.resolve(), dynamicBackgroundGeneration: 0,
    dynamicBackgroundNoGameTimer: null, dynamicBackgroundActive: { value: enabled }, dynamicOriginalFallback: null,
    lastDynamicGameIdentity: null, lastFixedBackgroundState: null, CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    AbortController, getSettingsGeneration: () => c.generation,
    assertSettingsGeneration: gen => assert.equal(gen, c.generation), captureBootPreferenceWrite: () => ({}),
    getUiSettings: () => ({ ...c.settings }), getDynamicBackgroundConfig: () => ({ enabled: c.settings.dynamicBackgroundEnabled }),
    capturePositionPower: () => { const rev = c.rev; return c.admitted ? { wire: { ...wire, powerPublicationRevision: rev }, current: () => c.admitted && c.rev === rev } : null; },
    saveSettingsSection: async (section, patch, _generation, _origin, check, power) => {
      check(); ++writes; assert.equal(section, 'ui'); assert.equal(power.powerPublicationRevision, 10);
      assert.deepEqual(power.powerScope, wire.powerScope);
      await commit.promise; c.persisted = patch.dynamicBackgroundEnabled; check();
    },
    readPersistedDynamicBackgroundEnabled: async () => { ++reads; return c.persisted; },
    window: { dispatchEvent: event => { events.push(event); if (event.type === 'dynamic-background:settings-changed') c.onDynamicBackgroundSettingChanged(event); } },
    dynamicBackgroundAllowed: () => c.settings.dynamicBackgroundEnabled,
    stopDynamicBackgroundWatch: () => { ++stops; }, startDynamicBackgroundWatch: () => { ++watches; },
    applyBackgroundState: () => {}, backgroundGet: async () => null, isUiVisible: () => true,
    detectGame: () => { ++recognizes; return game.promise; }, cleanGameTitle: x => x,
    readDynamicGameBackground: (_game, current) => { assert(current()); ++media; return result.promise; },
    onSharedPowerLifecycle: callback => { c.powerListener = callback; return () => {}; },
    getSharedPowerLifecycle: () => ({ generation: 4, suspendSerial: 2, observedNotificationSequence: 12, publicationRevision: c.rev }),
    isSharedPowerLifecycleAdmitted: () => c.admitted, wallpaperPowerBlocked: () => false,
    wallpaperPowerCurrent: () => true, captureWallpaperPower: () => 0, backgroundInFlight: new Map(),
    refreshDynamicBackgroundImpl: async (_game, _sleep, _acdc, current, signal) => {
      ++media; const value = await result.promise; return !signal.aborted && current() ? value : null;
    },
  };
  vm.runInNewContext(code, c);
  return { c, game, commit, result, events, counts: () => ({ writes, reads, recognizes, watches, stops, media, cues }),
    toggle: value => c.onDynamicToggle(value, () => { ++cues; }), eventsOf: type => events.filter(e => e.type === type) };
}

{
  const f = fixture(); f.c.admitted = false; await f.toggle(true);
  assert.equal(f.counts().writes, 0);
}
{
  const f = fixture(), pending = f.toggle(true); ++f.c.rev; await pending; await tick();
  assert.equal(f.counts().writes, 0); assert.equal(f.counts().cues, 0); assert.equal(f.counts().recognizes, 0);
}
{
  const f = fixture(true), pending = f.toggle(false); await tick(); f.c.admitted = false; ++f.c.rev;
  f.commit.resolve(); await pending; await tick();
  assert.equal(f.counts().writes, 1); assert.equal(f.counts().reads, 0); assert.equal(f.c.settings.dynamicBackgroundEnabled, true);
  assert.equal(f.counts().cues, 0); assert.equal(f.counts().stops, 0);
  f.c.admitted = true; await f.c.reconcileDynamicSetting();
  assert.equal(f.counts().reads, 1); assert.equal(f.counts().writes, 1); assert.equal(f.counts().stops, 1);
  assert.equal(f.c.settings.dynamicBackgroundEnabled, false);
  assert.equal(f.eventsOf('dynamic-background:settings-changed')[0].detail.reconciled, true);
}
{
  const f = fixture(), pending = f.toggle(true); await tick(); f.commit.resolve(); await pending;
  assert.equal(f.counts().recognizes, 1); assert.equal(f.counts().cues, 1);
  ++f.c.rev; f.game.resolve({ title: 'late' }); await tick();
  assert.equal(f.counts().media, 0); assert.equal(f.eventsOf('dynamic-background:progress').length, 0);
}
{
  const f = fixture(), pending = f.toggle(true); await tick(); f.commit.resolve(); await pending;
  f.game.resolve({ title: 'current', pid: 9, processCreated: 'p', path: 'game.exe' }); await tick();
  assert.equal(f.counts().media, 1); ++f.c.rev;
  f.result.resolve({ state: { url: 'fixture' } }); await tick();
  assert.equal(f.c.dynamicBackgroundActive.value, false);
}
{
  const f = fixture(true), game = { pid: 9, processCreated: 'p', path: 'game.exe' };
  const pending = f.c.refreshDynamicBackground(game, undefined, () => f.c.rev === 10);
  ++f.c.rev; f.c.powerListener(f.c.getSharedPowerLifecycle());
  assert.equal(await pending, null);
  f.result.resolve({ state: { url: 'fixture' } });
}
{
  const f = fixture(true), game = { pid: 9, processCreated: 'p', path: 'game.exe' };
  const pending = f.c.refreshDynamicBackground(game);
  ++f.c.rev; f.c.powerListener(f.c.getSharedPowerLifecycle());
  f.result.resolve({ state: { url: 'fixture' } });
  assert.equal((await pending).state.url, 'fixture');
}
console.log('DYNAMIC_BACKGROUND_POWER_OK scenarios=7 ports=memory');
