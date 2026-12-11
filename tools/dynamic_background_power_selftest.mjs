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
const dynamic = process.env.YMCC_DYNAMIC_BACKGROUND_TEST_BEFORE
  ? fs.readFileSync(process.env.YMCC_DYNAMIC_BACKGROUND_TEST_BEFORE, 'utf8') : read('src/bridge/dynamicBackground.ts');
const { code } = transformSync([
  pick(ui, 'type DynamicBackgroundWritePower', 'export function setUiWallpaperPosition'),
  pick(view, 'const dynamicToggleBusy', 'async function onVideoBatteryPauseChange'),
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
const impl = transformSync(pick(dynamic, 'async function refreshDynamicBackgroundImpl', 'export async function readDynamicBackgroundOriginal'), { loader: 'ts' }).code;
for (const [reason, shouldIdentify] of [['media-power-transition', false], ['media-lookup-power-revoked', false], ['cache-unavailable', true]]) {
  const f = fixture(true), game = { pid: 9, processCreated: 'p', path: 'game.exe' };
  let identifications = 0;
  Object.assign(f.c, {
    gameMediaRevisions: { capture: () => 1 }, fallbackWire: () => ({}),
    sharedGameMedia: {}, resolveSteamWallpaperIdentity: undefined,
  });
  // Use a single realm for the production Error checks and the Native-port substitutes.
  f.c.reason = reason;
  f.c.recordIdentity = () => { ++identifications; };
  vm.runInNewContext(impl + '\nsharedGameMedia.lookup = async () => {throw Error(reason);};\nresolveSteamWallpaperIdentity = async () => {recordIdentity(); throw Error("media-power-transition");};', f.c);
  assert.equal(await f.c.refreshDynamicBackground(game), null);
  assert.equal(identifications, Number(shouldIdentify));
}
for (const mode of ['retired-receipt','native-denied','active-preview','preview-deferred']) {
  const f = fixture(true), game = {pid:9, processCreated:'p', path:'game.exe'};
  const actions=[];
  const video={ready:true,key:'steam-555',appId:555,bindingRevision:2,localUrl:'fixture-preview',staticReady:true,dynamicReady:true,asset:{kind:'video'}};
  Object.assign(f.c, {
    mode,video,record:cmd=>actions.push(cmd),gameMediaRevisions:{capture:()=>1},fallbackWire:()=>({}),
    hasWallpaperBinding:entry=>entry?.ready===true,usableBackgroundEntry:entry=>!!entry?.localUrl,
    backgroundEntryUrl:entry=>entry.localUrl,backgroundReadAdmitted:()=>true,validateGameTarget:async()=>game,
    sharedPowerWriteScope:()=>[4,2,12],resolveSteamWallpaperIdentity:async()=>({appId:555,verified:true,executable:'game.exe'}),
    sharedGameMedia:{lookup:async()=>{actions.push('lookup');return null;},ensure:async()=>actions.push('ensure')},
  });
  vm.runInNewContext(impl+`
    async function invoke(command,args){
      record(command);
      if(mode==='native-denied')throw Error('media-power-superseded');
      if(mode==='retired-receipt')return {...video,preparationRetired:true};
      if(mode==='preview-deferred')return {...video,localUrl:undefined,mediaPlaybackDeferred:true};
      return video;
    }
  `, f.c);
  const result=await f.c.refreshDynamicBackground(game);
  if(mode==='active-preview')assert.equal(result.state.url,'fixture-preview');
  else assert.equal(result,null,mode);
  assert.deepEqual(actions.slice(0,2),['lookup','gameMedia.legacy']);
  if(mode==='retired-receipt'||mode==='native-denied')assert.deepEqual(actions.slice(2),[],mode);
  if(mode==='preview-deferred')assert(actions.includes('ensure'));
  assert.equal(f.eventsOf('dynamic-background:loaded').length,Number(mode==='active-preview'));
}
const followups = transformSync([
  pick(dynamic, 'function sameBackgroundSleep', 'async function withBackgroundPower'),
  pick(app, 'function onGameRulesChanged', 'function startDynamicBackgroundWatch'),
].join('\n'), { loader: 'ts' }).code;
function followupFixture(active = true) {
  const state = { generation: 4, suspendSerial: 2, observedNotificationSequence: 12, admissionRevision: 0 };
  const pending = deferred(), media = deferred(), rulesRead = deferred(), writes = [];
  let timer, reads = 0, gameReads = 0, currentGame = null;
  const c = {
    power: state, admitted: true, enabled: true, confirmed: true, backgroundPresentationDisposed: false,
    dynamicBackgroundGeneration: 0, dynamicBackgroundFollowup: null, dynamicBackgroundNoGameTimer: null,
    dynamicBackgroundActive: { value: active }, lastDynamicGameIdentity: 'original', lastFixedBackgroundState: { url: 'fixed' },
    dynamicOriginalFallback: null, sharedMediaDirty: false, DYNAMIC_BACKGROUND_NO_GAME_GRACE_MS: 4000,
    dynamicBackgroundAllowed: () => c.enabled, getSharedPowerLifecycle: () => c.power,
    isSharedPowerLifecycleAdmitted: p => !!p && c.admitted, isGameStatusCurrent: () => c.confirmed,
    isCurrentGameTarget: game => c.confirmed && game === currentGame, getCurrentGame: () => currentGame,
    window: { setTimeout: cb => { timer = cb; return 1; }, clearTimeout: () => { timer = null; }, dispatchEvent: () => {} },
    detectGame: () => { ++gameReads; return pending.promise; }, readDynamicGameBackground: () => media.promise,
    backgroundGet: () => { ++reads; return rulesRead.promise; }, applyBackgroundState: (v, source) => writes.push([v?.url, source]),
    requestSharedBackgroundRefresh: () => { c.sharedMediaDirty = true; }, console,
  };
  vm.runInNewContext(followups, c);
  return { c, pending, media, rulesRead, writes, counts: () => ({ reads, gameReads }),
    fire: () => { const cb = timer; timer = null; assert(cb); cb(); },
    change: patch => { c.power = { ...c.power, ...patch }; }, game: value => { currentGame = value; } };
}
{
  const f = followupFixture(); f.c.lastFixedBackgroundState = null; f.c.onGameRulesChanged();
  assert.equal(f.counts().reads, 1); f.change({ admissionRevision: 1 }); f.rulesRead.resolve({ url: 'old-rule-read' }); await tick();
  assert.equal(f.c.lastFixedBackgroundState, null, 'old rule fallback must not borrow coalesced Ready');
  assert.deepEqual(f.writes, [[undefined, 'fixed']]);
  assert(f.c.sharedMediaDirty, 'retirement before fanout leaves a fresh read owed');
}
{
  const f = followupFixture(); f.c.lastFixedBackgroundState = null; f.c.onGameRulesChanged();
  f.change({ publicationRevision: 7 }); f.rulesRead.resolve({ url: 'new-fixed' }); await tick();
  assert.equal(f.c.lastFixedBackgroundState.url, 'new-fixed'); assert.deepEqual(f.writes.at(-1), ['new-fixed', 'fixed']);
}
{
  const f = followupFixture(); f.c.lastFixedBackgroundState = null; f.change({ scopeReadbackPending: true });
  f.c.onGameRulesChanged(); assert.equal(f.counts().reads, 0); assert(f.c.sharedMediaDirty);
  assert.equal(f.c.dynamicBackgroundActive.value, false, 'rule invalidation itself is always immediate');
}
{
  const f = followupFixture(); f.c.onDynamicGameStatus(null); f.change({ observedNotificationSequence: 13 }); f.fire();
  assert.equal(f.counts().gameReads, 0, 'old grace timer cannot start a fresh read after same-generation Ready');
  assert.equal(f.c.dynamicBackgroundActive.value, true);
}
for (const next of ['power', 'rules', 'unconfirmed', 'unchanged']) {
  const f = followupFixture(); f.c.onDynamicGameStatus(null); f.fire();
  assert.equal(f.counts().gameReads, 1);
  if (next === 'power') f.change({ suspendSerial: 3 });
  if (next === 'rules') f.c.onGameRulesChanged();
  if (next === 'unconfirmed') f.c.confirmed = false;
  const before = f.writes.length;
  f.pending.resolve(null); await tick();
  assert.equal(f.writes.length - before, Number(next === 'unchanged'), next);
  if (next === 'unchanged') assert.equal(f.c.dynamicBackgroundActive.value, false);
}
{
  const f = followupFixture(false); f.c.onDynamicGameStatus(null); assert.equal(f.counts().reads, 1);
  f.change({ admissionRevision: 1 }); f.rulesRead.resolve({ url: 'old-no-game-read' }); await tick();
  assert.equal(f.writes.length, 0);
}
{
  const f = followupFixture(false); const game = { pid: 9, processCreated: 'p', path: 'game.exe' };
  f.game(game); f.c.onDynamicGameStatus(game); f.change({ observedNotificationSequence: 13 });
  f.media.resolve({ state: { url: 'old-media' } }); await tick();
  assert.equal(f.c.dynamicBackgroundActive.value, false);
  assert.deepEqual(f.writes, [['fixed', 'fixed']]);
}
{
  const f = followupFixture(); f.c.lastFixedBackgroundState = null; f.c.onGameRulesChanged();
  f.c.backgroundPresentationDisposed = true; f.rulesRead.resolve({ url: 'disposed' }); await tick();
  assert.equal(f.c.lastFixedBackgroundState, null); assert.equal(f.c.sharedMediaDirty, false);
}
console.log('DYNAMIC_BACKGROUND_POWER_OK scenarios=25 ports=memory');
