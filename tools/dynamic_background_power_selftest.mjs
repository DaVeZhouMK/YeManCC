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
  pick(app, 'function onDynamicGameStatus', 'function startDynamicBackgroundWatch'),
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
    dynamicBackgroundNoGameTimer: null, dynamicBackgroundFollowup: null, dynamicBackgroundActive: { value: enabled }, dynamicOriginalFallback: null,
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
    backgroundPresentationDisposed: false, sharedMediaPending: null, isCurrentGameTarget: game => game === c.target,
    sharedMediaRevisions: {outdated:()=>false},
    stopDynamicBackgroundWatch: () => { ++stops; }, startDynamicBackgroundWatch: (_, accept = () => true) => {
      ++watches; c.notify = game => { c.target = game; if (accept()) c.onDynamicGameStatus(game); };
    },
    applyBackgroundState: () => {}, backgroundGet: async () => null, isUiVisible: () => true,
    detectGame: () => { ++recognizes; return game.promise.then(value => c.target = value); }, cleanGameTitle: x => x,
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
{
  const f = fixture(), reads = [], writes = [];
  const first = { pid: 9, processCreated: 'a', path: 'game.exe' }, next = { ...first, processCreated: 'b' };
  f.c.readDynamicGameBackground = async game => {
    reads.push(game.processCreated);
    return game === first ? f.result.promise : { state: { url: 'video-b' } };
  };
  f.c.applyBackgroundState = (state, source) => { if (source === 'dynamic') writes.push(state.url); };
  const pending = f.toggle(true); await tick(); f.commit.resolve(); await pending;
  f.game.resolve(first); await tick(); f.c.notify(next); await tick();
  f.result.resolve({ state: { url: 'image-a' } }); await tick();
  assert.deepEqual(reads, ['a', 'b'], 'a switch during settings lookup must reach the shared consumer');
  assert.deepEqual(writes, ['video-b']);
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
    power: state, admitted: true, enabled: true, confirmed: true, backgroundPresentationDisposed: false, sharedMediaPending: null, CustomEvent,
    sharedMediaRevisions: {outdated:()=>false},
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
{
  const f = followupFixture(), game = { pid: 9, processCreated: 'p', path: 'D:/game.exe' };
  f.game(game);
  Object.assign(f.c, { activeDynamicMediaKey: 'exe-old', activeDynamicMediaAsset: { kind: 'image' },
    sharedMediaRevisions: { observe() {},outdated:()=>false }, lastDynamicGameIdentity: '9:p:D:/game.exe' });
  vm.runInNewContext(transformSync(pick(app, 'function onSharedMediaChanged', 'function onBackgroundVideoTimeUpdate'), {loader:'ts'}).code, f.c);
  const notify = executable => f.c.onSharedMediaChanged({ detail: { key: 'steam-new', ready: true, executable } });
  notify('elsewhere.exe'); assert(!f.c.sharedMediaDirty);
  notify('d:\\GAME.exe'); assert(f.c.sharedMediaDirty, 'a matching video publication must wake a static binding');
  f.c.sharedMediaDirty = false;
  f.c.activeDynamicMediaAsset.kind = 'video';
  notify(game.path); assert(!f.c.sharedMediaDirty);
  f.c.onDynamicGameStatus(game, { refresh: true });
  assert.deepEqual(f.writes, [], 'no intermediate fixed background on same-game refresh');
  f.media.resolve({ state: { url: 'game-video' } }); await tick();
  assert.deepEqual(f.writes, [['game-video', 'dynamic']]);
}
for (const edge of ['title', 'birth', 'identity', 'suspend', 'intent']) {
  const f = followupFixture(false), reads = [], first = deferred(), second = deferred();
  const game = { pid: 9, processCreated: 'p', identityGeneration: 5, path: 'foo.exe', title: 'start' };
  let selected = game, valid = true;
  Object.assign(f.c, {
    isUiVisible: () => true, isFailedDynamicVariant: () => false,
    isCurrentGameTarget: g => g.processCreated === selected.processCreated && g.identityGeneration === selected.identityGeneration,
    waitingDynamicPlayback: null, queueSharedBackgroundRefresh() {},
    refreshDynamicBackground(g) { reads.push(g.title); return reads.length === 1 ? first.promise : second.promise; },
  });
  vm.runInNewContext(transformSync(pick(app, 'async function readDynamicGameBackground', 'function onDynamicBackgroundWaiting'), {loader:'ts'}).code, f.c);
  f.c.onDynamicGameStatus(game, { intent: () => valid });
  if (edge === 'suspend') f.change({ suspendSerial: 3 });
  if (edge === 'intent') valid = false;
  selected = { ...game, title: 'playing', ...(edge === 'birth' ? {processCreated:'q'} : edge === 'identity' ? {identityGeneration:6} : {}) };
  f.c.onDynamicGameStatus(selected);
  assert.equal(reads.length, edge === 'title' ? 1 : 2, edge);
  first.resolve({state:{url:'first'}}); await tick();
  second.resolve({state:{url:'second'}}); await tick();
  assert.deepEqual(f.writes.filter(([,source]) => source === 'dynamic'), [[edge === 'title' ? 'first' : 'second','dynamic']], edge);
}
const queuedLoads = transformSync([
  pick(app, 'function scheduleBackgroundRetry', 'async function setupBackgroundVideo'),
  pick(app, 'function applyBackgroundState', 'function onBackgroundChanged'),
  pick(app, 'function onBackgroundVideoError', 'function onBackgroundVideoPlaying'),
].join('\n'), {loader:'ts'}).code;
const rows = [];
for (const path of ['apply','retry','fallback']) for (const edge of ['normal','replace','retire']) {
  const ref = value => ({value}), queued = [];
  let timer, loads = 0, setups = 0;
  const c = {
    backgroundMediaEpoch: 0, backgroundVideoGeneration: ref(0), backgroundPresentationDisposed: false,
    backgroundKind: ref('video'), backgroundSource: ref('fixed'), backgroundUrl: ref('old'),
    backgroundFallbackUrls: ref(['old','alternate']), backgroundFallbackIndex: ref(0),
    backgroundVideoSuspended: ref(false), backgroundPlayback: ref(null), videoDesired: ref(false),
    backgroundVideo: ref({load(){++loads;},pause(){}}), factoryBackgroundPoster: ref(''),
    activeDynamicMediaAsset: null, activeDynamicFailurePermit: null, activeDynamicMediaKey: '', appliedBackgroundIdentity: '',
    documentVisible: ref(true), nativeWindowVisible: ref(true), lowBatteryStatic: ref(false),
    isVideoPlaybackBlockedByPower: () => false, isHlsUrl: () => false,
    backgroundRetryUntil: 0, backgroundRetryTimer: null, BACKGROUND_RETRY_WINDOW_MS: 2000, BACKGROUND_RETRY_INTERVAL_MS: 500,
    clearBackgroundRetry(){}, formatRetryRemaining: String, CustomEvent, window:{dispatchEvent(){},setTimeout(cb){timer=cb;return 1;}},
    nextTick: cb => queued.push(cb), invalidateBackgroundMedia: () => ++c.backgroundMediaEpoch,
    setupBackgroundVideo(){++setups; ++c.backgroundMediaEpoch;}, reconcileBackgroundVideo(){},
  };
  vm.runInNewContext(queuedLoads,c);
  c.wallMode=ref('video');
  c.fixedMedia=ref(null);
  const apply = url => {
    c.fixedMedia.value={enabled:true,kind:'video',url};
    c.applyBackgroundState(c.fixedMedia.value);
  };
  if (path === 'apply') apply('first');
  else if (path === 'fallback') c.onBackgroundVideoError();
  else { c.scheduleBackgroundRetry('retry'); timer(); }
  if (edge === 'replace') apply('replacement');
  if (edge === 'retire') c.invalidateBackgroundMedia();
  for (const cb of queued) await cb();
  rows.push([path,edge,loads,setups]);
}
console.log(JSON.stringify(rows));
for (const [path,edge,loads,setups] of rows) {
  const n = Number(edge !== 'retire');
  assert.deepEqual([loads,setups],[n,n],path + ':' + edge);
}
const refreshQueue = transformSync(pick(app, 'function requestSharedBackgroundRefresh', 'function onDynamicBackgroundWaiting'), {loader:'ts'}).code;
for (const edge of ['status','publication','hidden','empty','error']) {
  const f = followupFixture(false), game = {pid:9, processCreated:'p', path:'game.exe'};
  f.game(game);
  let visible = true, detects = 0, reads = 0;
  const notices = [];
  const warnings = [];
  if (edge === 'error') f.c.console = { ...console, warn: (...args) => warnings.push(args) };
  f.c.window.dispatchEvent = event => notices.push(event.detail);
  Object.assign(f.c, {
    CustomEvent, queueMicrotask, resumeLifecycleActive:true, sharedMediaRefreshOwner:null, waitingDynamicPlayback:null,
    isUiVisible:()=>visible, isFailedDynamicVariant:()=>false,
    async detectGame(){
      if (++detects === 1) {
        f.c.onDynamicGameStatus(game);
        if (edge === 'publication') f.c.requestSharedBackgroundRefresh();
        if (edge === 'hidden') visible = false;
      }
      return game;
    },
    refreshDynamicBackground:()=>++reads === 1 ? f.media.promise : Promise.resolve({state:{url:'new'}}),
  });
  vm.runInNewContext(refreshQueue,f.c);
  f.c.requestSharedBackgroundRefresh();await tick();
  assert.equal(reads,1);
  if (edge === 'error') f.media.resolve(Promise.reject(Error('fixture media read failed')));
  else f.media.resolve(edge === 'empty' ? null : {state:{url:'first'}});
  await tick();
  if (edge === 'hidden') {
    assert.equal(reads,1);assert(f.c.sharedMediaDirty);
    visible=true;f.c.queueSharedBackgroundRefresh();await tick();
  }
  const expected = edge === 'status' ? 1 : 2;
  assert.deepEqual([detects,reads],[expected,expected],edge);
  if (edge === 'error') {
    assert.equal(notices[0], null);
    assert.match(notices[1], /fixture media read failed/);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][0], '[dynamic background]');
    assert.equal(warnings[0][1].message, 'fixture media read failed');
  }
  assert.deepEqual(f.writes.at(-1),[expected===1?'first':'new','dynamic']);
  assert.equal(f.c.sharedMediaDirty,false);assert.equal(f.c.sharedMediaPending,null);
}
for (const edge of ['waiting','checking','new-game','new-sleep']) {
  const f = followupFixture(), callbacks = [];
  f.c.window.setTimeout = (cb, ms) => {assert.equal(ms,4000);return callbacks.push(cb);};
  f.c.onDynamicGameStatus(null);
  if (edge === 'waiting') {
    for (let i=0;i<20;i++) f.c.onDynamicGameStatus(null,{refresh:true});
    assert.equal(callbacks.length,1,'repeated empty observations must not extend exit grace');
  }
  if (edge === 'new-sleep') {
    f.change({suspendSerial:3});f.c.onDynamicGameStatus(null);
    assert.equal(callbacks.length,2);
    callbacks[0]();assert.equal(f.c.dynamicBackgroundNoGameTimer,2,'old callback leaves new timer intact');
    assert.equal(f.counts().gameReads,0);
  }
  callbacks.at(-1)();
  if (edge === 'checking') {
    for (let i=0;i<20;i++) f.c.onDynamicGameStatus(null);
    assert.equal(callbacks.length,1,'confirmation cannot be postponed by another empty observation');
  }
  if (edge === 'new-game') {
    const game={pid:10,processCreated:'next',path:'next.exe'};
    f.game(game);f.c.onDynamicGameStatus(game);
    f.media.resolve({state:{url:'next-video'}});await tick();
  }
  f.pending.resolve(null);await tick();
  assert.equal(f.counts().gameReads,1);
  assert.deepEqual(f.writes.at(-1),edge==='new-game'?['next-video','dynamic']:['fixed','fixed']);
}
const gameReadiness = transformSync(pick(app, 'function onResumeGameTargetReadiness', 'function onDynamicBackgroundSettingChanged'), {loader:'ts'}).code;
for (const edge of ['empty','new-game','sleep','disabled','unconfirmed','render-error']) {
  const f = followupFixture();
  Object.assign(f.c,{resumeGameReady:true,resumeGameReadinessRevision:0,resumeFollowup:null});
  const resumes=[],warnings=[];
  if(edge==='render-error')Object.assign(f.c,{
    resumeFollowup:{waitingForGame:true,generation:4},scheduleResumeTransaction:n=>resumes.push(n),
    applyBackgroundState:()=>{throw Error('fixture render failure');},console:{warn:message=>warnings.push(message)}
  });
  vm.runInNewContext(gameReadiness,f.c);
  f.c.onDynamicGameStatus(null);f.fire();
  f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);
  f.pending.resolve(edge==='unconfirmed'?null:Promise.reject(Error('temporary detection failure')));await tick();
  assert.equal(f.writes.length,0,'a transport failure does not prove exit');
  if(edge==='new-game')f.game({pid:10,processCreated:'new',path:'next.exe'});
  if(edge==='sleep')f.change({suspendSerial:3});
  if(edge==='disabled')f.c.enabled=false;
  f.c.confirmed=true;f.c.onResumeGameTargetReadiness(true);await tick();
  assert.equal(f.c.dynamicBackgroundFollowup,null,'one ready event retires the exit callback');
  if(edge==='render-error'){
    assert.deepEqual(resumes,[4]);assert.equal(warnings.length,1);
  }
  f.c.onResumeGameTargetReadiness(false);f.c.onResumeGameTargetReadiness(true);await tick();
  assert.deepEqual(f.writes,['empty','unconfirmed'].includes(edge)?[['fixed','fixed']]:[],edge);
  assert.equal(f.counts().gameReads,1);
}
for (const cachedReplay of [false,true]) for (const edge of ['same','late','changed','disabled','hidden','sleep','twice','intent']) {
  const f=followupFixture(false),game={pid:9,processCreated:'p',path:'game.exe'};
  let reads=0,valid=true;
  f.game(game);
  Object.assign(f.c,{resumeGameReady:true,resumeGameReadinessRevision:0,resumeFollowup:null,
    isUiVisible:()=>edge!=='hidden'||reads===0,readDynamicGameBackground:async()=>{
      if(++reads===1)return f.media.promise;
      if(edge==='twice'){
        f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);throw Error('second denial');
      }
      return {state:{url:'fresh'}};
    }});
  vm.runInNewContext(gameReadiness,f.c);
  if(cachedReplay){
    f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);
  }
  f.c.onDynamicGameStatus(game,edge==='intent'?{intent:()=>valid}:{});
  if(cachedReplay){
    assert.equal(reads,0);
    f.c.confirmed=true;f.c.onResumeGameTargetReadiness(true);
  }
  assert.equal(reads,1);
  f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);
  f.media.resolve(edge==='late'?{state:{url:'stale'}}:Promise.reject(Error('validation interrupted')));
  await tick();assert.equal(reads,1);
  if(edge==='changed')f.game({...game,processCreated:'other'});
  if(edge==='disabled')f.c.enabled=false;
  if(edge==='intent')valid=false;
  if(edge==='sleep')f.change({suspendSerial:3});
  for(let n=0;n<3;n++){
    f.c.confirmed=true;f.c.onResumeGameTargetReadiness(true);await tick();
    f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);
  }
  assert.equal(f.counts().gameReads,0);
  assert.equal(reads,['same','late','twice'].includes(edge)?2:1,edge+' cachedReplay='+cachedReplay);
  assert.deepEqual(f.writes.filter(([,source])=>source==='dynamic'),['same','late'].includes(edge)?[['fresh','dynamic']]:[],edge);
}
{
  const f=followupFixture(false),game={pid:9,processCreated:'p',path:'game.exe'};
  f.game(game);f.c.sharedMediaRevisions.outdated=state=>state.mediaBindingRevision<4;
  f.c.onDynamicGameStatus(game);
  f.media.resolve({state:{url:'stale',mediaBindingRevision:3}});await tick();
  assert.equal(f.c.dynamicBackgroundActive.value,false,'a stale read cannot claim the game');
  assert.equal(f.c.lastDynamicGameIdentity,null);assert(f.c.sharedMediaDirty);
  assert.deepEqual(f.writes,[['fixed','fixed']]);
}
const originalRecovery=transformSync(pick(app,'function recoverDynamicBackgroundOriginal','function onBackgroundVideoError'),{loader:'ts'}).code;
for(const edge of ['title','refresh','switch']){
  const f=followupFixture(),game={pid:9,processCreated:'p',path:'game.exe',title:'opening'};
  const original=deferred(),video={pause(){}};
  let reads=0;
  f.game(game);
  Object.assign(f.c,{
    activeDynamicMediaAsset:{...game,key:'steam-9',assetId:'reduced',bindingRevision:3,reducedPlayback:true},
    lastDynamicGameIdentity:'9:p:game.exe',backgroundVideo:{value:video},backgroundEditorPauseRevision:0,
    backgroundMediaEpoch:1,invalidateBackgroundMedia:()=>++f.c.backgroundMediaEpoch,
    backgroundVideoShouldPlay:()=>true,clearBackgroundRetry(){},readDynamicBackgroundOriginal:()=>original.promise,
    isCurrentGameTarget:g=>g.processCreated===f.c.getCurrentGame()?.processCreated,
    readDynamicGameBackground:()=>{++reads;return f.media.promise;},
  });
  vm.runInNewContext(originalRecovery,f.c);
  assert(f.c.recoverDynamicBackgroundOriginal(video,'failed'));
  const next={...game,title:'playing',processCreated:edge==='switch'?'q':'p'};
  f.game(next);
  for(let n=0;n<(edge==='title'?20:1);n++)f.c.onDynamicGameStatus(next,{refresh:edge==='refresh'});
  original.resolve({url:'original'});await tick();
  assert.equal(reads,edge==='title'?0:1);
  assert.deepEqual(f.writes.filter(([,source])=>source==='dynamic'),edge==='title'?[['original','dynamic']]:[],edge);
  f.media.resolve({state:{url:'replacement'}});await tick();
  if(edge!=='title')assert.deepEqual(f.writes.at(-1),['replacement','dynamic']);
}
for(const edge of ['early','late','healthy','sleep']){
  const f=followupFixture(),game={pid:9,processCreated:'p',path:'game.exe'};
  const old=deferred(),fresh=deferred(),video={pause(){},error:edge==='healthy'?null:{code:4}};
  let reads=0;
  f.game(game);
  Object.assign(f.c,{
    activeDynamicMediaAsset:{...game,key:'steam-9',assetId:'reduced',bindingRevision:3,reducedPlayback:true},
    lastDynamicGameIdentity:'9:p:game.exe',backgroundVideo:{value:video},backgroundEditorPauseRevision:0,
    backgroundMediaEpoch:1,invalidateBackgroundMedia:()=>++f.c.backgroundMediaEpoch,
    backgroundVideoShouldPlay:()=>true,clearBackgroundRetry(){},
    readDynamicBackgroundOriginal:()=>++reads===1?old.promise:fresh.promise,
  });
  vm.runInNewContext(originalRecovery,f.c);
  if(video.error)assert(f.c.recoverDynamicBackgroundOriginal(video,'failed'));
  f.game(null);f.c.onDynamicGameStatus(null);
  if(edge==='early'){old.resolve({url:'old'});await tick();}
  if(edge==='sleep')f.change({suspendSerial:3});
  f.game(game);
  for(let i=0;i<20;i++)f.c.onDynamicGameStatus(game);
  old.resolve({url:'old'});await tick();
  assert.deepEqual(f.writes,[],'no stale original or intermediate fixed frame');
  assert.equal(reads,edge==='healthy'?0:edge==='sleep'?1:2,edge);
  fresh.resolve({url:'fresh'});await tick();
  assert.deepEqual(f.writes,reads===2?[['fresh','dynamic']]:[],edge);
}
for(const edge of ['same','switch','hidden','disabled','sleep','disposed','active']){
  const f=followupFixture(edge==='active'), game={pid:9,processCreated:'p',path:'game.exe'};
  f.game(game);
  let reads=0;
  Object.assign(f.c,{confirmed:false,resumeGameReady:false,resumeGameReadinessRevision:0,resumeFollowup:null,
    lastDynamicGameIdentity:'9:p:game.exe',isUiVisible:()=>true,
    readDynamicGameBackground:async()=>{++reads;return {state:{url:'fresh'}};}});
  vm.runInNewContext(gameReadiness,f.c);
  f.c.onDynamicGameStatus(game);
  assert.equal(reads,0);
  if(edge==='switch')f.game({...game,processCreated:'new'});
  if(edge==='hidden')f.c.isUiVisible=()=>false;
  if(edge==='disabled')f.c.enabled=false;
  if(edge==='sleep')f.change({suspendSerial:3});
  if(edge==='disposed')f.c.backgroundPresentationDisposed=true;
  for(let i=0;i<3;i++){
    f.c.confirmed=true;f.c.onResumeGameTargetReadiness(true);await tick();
    f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);
  }
  assert.equal(reads,Number(edge==='same'),'initial replay: '+edge);
  assert.equal(f.counts().gameReads,0);
  assert.deepEqual(f.writes.filter(([,src])=>src==='dynamic'),edge==='same'?[['fresh','dynamic']]:[]);
}
{
  const f=followupFixture(),game={pid:9,processCreated:'p',path:'game.exe',name:'ACE8'};
  const video={paused:false,ended:false,error:null,readyState:4};
  Object.assign(f.c,{cleanGameTitle:s=>s,wallpaperPowerPaused:{value:false},backgroundSource:{value:'dynamic'},
    backgroundKind:{value:'video'},backgroundVideo:{value:video},backgroundVideoShouldPlay:()=>true});
  vm.runInNewContext(transformSync(pick(app,'function samePausePosition',"provide('dynamicBackgroundSnapshot'"),{loader:'ts'}).code,f.c);
  const status=f.c.dynamicBackgroundSnapshot;
  assert.match(status(),/等待识别/);
  f.game(game);f.c.confirmed=false;assert.match(status(),/核验.*ACE8/);
  f.c.confirmed=true;assert.match(status(),/等待可用背景/);
  f.c.lastDynamicGameIdentity='9:p:game.exe';assert.match(status(),/正在播放.*ACE8/);
  Object.assign(f.c,{backgroundMediaEpoch:5,backgroundPauseRepair:null,videoDesired:{value:false}});
  video.paused=true;video.currentTime=8;assert.match(status(),/已暂停/);
  f.c.backgroundPauseRepair={epoch:5,position:8,attempts:2};
  assert.match(status(),/重试.*ACE8/);
  video.currentTime=8.012;assert.match(status(),/重试.*ACE8/);
  video.currentTime=8.04;assert.match(status(),/已暂停/);
  video.currentTime=8;
  f.c.videoDesired.value=true;assert.match(status(),/已暂停/);
  f.c.videoDesired.value=false;
  f.c.backgroundVideoShouldPlay=()=>false;assert.match(status(),/已暂停/);
  f.c.backgroundVideoShouldPlay=()=>true;
  video.currentTime=9;assert.match(status(),/已暂停/);
  video.currentTime=8;f.c.backgroundMediaEpoch=6;assert.match(status(),/已暂停/);
  video.paused=false;video.readyState=2;assert.match(status(),/准备/);
  video.error={code:3};assert.match(status(),/失败/);
  assert.equal(f.counts().gameReads,0);
}
for(const edge of ['exit','empty','obsolete']){
  const f=followupFixture(), game={pid:9,processCreated:'p',path:'game.exe',name:'ACE8'};
  Object.assign(f.c,{cleanGameTitle:s=>s,wallpaperPowerPaused:{value:false},dynamicStatus:{value:'正在播放旧游戏'},
    backgroundSource:{value:'fixed'},getDynamicBackgroundConfig:()=>({enabled:true})});
  vm.runInNewContext(transformSync([
    pick(app,'function samePausePosition',"provide('dynamicBackgroundSnapshot'"),
    'const readDynamicStatus=dynamicBackgroundSnapshot;',
    pick(view,'const onDynamicProgress =','function createBackgroundTuning'),
    'window.dispatchEvent = event => { if(event.type==="dynamic-background:progress") onDynamicProgress(event); };',
  ].join('\n'),{loader:'ts'}).code,f.c);
  if(edge==='exit'){
    f.c.onDynamicGameStatus(null);
    assert.equal(f.c.dynamicStatus.value,'正在播放旧游戏');
    f.fire();f.pending.resolve(null);await tick();
    assert.equal(f.c.dynamicStatus.value,'等待识别当前游戏');
  }else{
    let reads=0;
    Object.assign(f.c,{waitingDynamicPlayback:null,sharedMediaDirty:false,isUiVisible:()=>true,
      refreshDynamicBackground:()=>{++reads;return f.media.promise;}});
    vm.runInNewContext(refreshQueue,f.c);
    f.game(game);
    for(let n=0;n<10;n++)f.c.onDynamicGameStatus(game);
    assert.equal(reads,1);
    assert.equal(f.c.dynamicStatus.value,'正在读取游戏背景：ACE8');
    if(edge==='obsolete'){
      f.c.dynamicBackgroundGeneration++;
      f.c.dynamicStatus.value='正在播放新游戏';
    }
    f.media.resolve(null);await tick();
    assert.equal(f.c.dynamicStatus.value,edge==='empty'?'已识别游戏：ACE8，等待可用背景':'正在播放新游戏');
    if(edge==='empty'){
      f.game(null);f.c.onDynamicGameStatus(null);f.rulesRead.resolve({url:'fixed'});await tick();
      assert.equal(f.c.dynamicStatus.value,'等待识别当前游戏');
    }
    assert.equal(f.counts().gameReads,0);
  }
}
// Exercise publish ordering: readiness runs before a changed title's status callback.
const detector = transformSync(read('src/bridge/gamedetect.ts'),{loader:'ts',format:'cjs'}).code;
const watchSource = transformSync(pick(app,'function startDynamicBackgroundWatch','let backgroundValidationSequence'),{loader:'ts'}).code;
for(const edge of ['same','title','reused']){
  const f=followupFixture(false), module={exports:{}}, reads=[];
  let detects=0, schedules=0;
  const first={pid:9,processCreated:'123',name:'game',title:'opening',path:'game.exe',generation:1,identityGeneration:1};
  const next={...first,generation:2};
  if(edge==='title')next.title='final';
  if(edge==='reused')Object.assign(next,{processCreated:'456',identityGeneration:2});
  const ports={
    './ipc':{IpcRemoteError:class extends Error{},invoke:async cmd=>{
      assert.equal(cmd,'game.detect');return ++detects===1?first:next;
    }},
    './powerLifecycleState':{getSharedPowerLifecycle:f.c.getSharedPowerLifecycle,
      isSharedPowerLifecycleAdmitted:f.c.isSharedPowerLifecycleAdmitted,
      onSharedPowerLifecycle:cb=>{cb(f.c.power);return ()=>{};}},
    '../../PowerControl/GameTitlePolicy.json':JSON.parse(read('PowerControl/GameTitlePolicy.json')),
    '@/scheduler':{registerScheduledTask:key=>{assert.equal(key,'game-status');++schedules;return ()=>{--schedules;};}},
  };
  vm.runInNewContext(detector,{module,require:id=>ports[id],performance,setTimeout,clearTimeout,AbortController,queueMicrotask,console});
  const api=module.exports;
  Object.assign(f.c,api,{resumeGameReady:false,resumeGameReadinessRevision:0,resumeFollowup:null,
    stopDynamicBackground:null,isUiVisible:()=>true,waitingDynamicPlayback:null,isFailedDynamicVariant:()=>false,
    refreshDynamicBackground:g=>{reads.push(g);return f.media.promise;}});
  vm.runInNewContext([gameReadiness,refreshQueue,watchSource].join('\n'),f.c);
  const stopReady=api.subscribeGameTargetReadiness(f.c.onResumeGameTargetReadiness);
  await api.refreshGameStatusStrict();
  api.clearGameCache();
  assert.equal(api.getCurrentGame().processCreated,'123');
  assert.equal(api.isGameStatusCurrent(),false);
  f.c.startDynamicBackgroundWatch();
  assert.equal(reads.length,0);
  await api.refreshGameStatusStrict();
  assert.equal(reads.length,1,edge);
  assert.equal(reads[0].processCreated,next.processCreated);
  assert.equal(reads[0].title,next.title,edge);
  assert.equal(reads[0].generation,next.generation,edge);
  f.media.resolve({state:{url:'fresh'}});await tick();
  assert.deepEqual(f.writes.filter(([,src])=>src==='dynamic'),[['fresh','dynamic']],edge);
  assert.equal(detects,2);assert.equal(schedules,1);
  f.c.stopDynamicBackgroundWatch();stopReady();assert.equal(schedules,0);
  console.log('BRIDGE_REPLAY',edge,detects,reads.length,reads[0].title);
}
for(const edge of ['same','switch','sleep','hidden','replaced','twice','earlySleep','earlyNotice','publication']){
  const f=followupFixture(),game={pid:9,processCreated:'p',path:'game.exe'};
  const video={pause(){},error:{code:4}},old=deferred(),fresh=deferred();
  let reads=0,visible=true;
  f.game(game);
  Object.assign(f.c,{
    activeDynamicMediaAsset:{...game,key:'steam-9',assetId:'reduced',bindingRevision:3,reducedPlayback:true},
    lastDynamicGameIdentity:'9:p:game.exe',backgroundVideo:{value:video},backgroundEditorPauseRevision:0,
    backgroundMediaEpoch:1,invalidateBackgroundMedia:()=>++f.c.backgroundMediaEpoch,
    backgroundVideoShouldPlay:()=>visible,isUiVisible:()=>visible,clearBackgroundRetry(){},
    resumeGameReady:true,resumeGameReadinessRevision:0,resumeFollowup:null,
    readDynamicBackgroundOriginal:()=>++reads===1?old.promise:fresh.promise,
  });
  vm.runInNewContext(originalRecovery+gameReadiness,f.c);
  assert(f.c.recoverDynamicBackgroundOriginal(video,'failed'));
  f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);
  if(edge==='earlySleep')f.change({suspendSerial:3});
  if(edge==='earlyNotice')f.change({observedNotificationSequence:13});
  if(edge==='publication')f.change({publicationRevision:15});
  old.resolve({url:'obsolete'});await tick();
  assert.equal(reads,1);assert.deepEqual(f.writes,[]);
  if(edge==='switch')f.game({...game,processCreated:'q'});
  if(edge==='sleep')f.change({suspendSerial:3});
  if(edge==='hidden')visible=false;
  if(edge==='replaced')f.c.backgroundVideo.value={...video};
  f.c.confirmed=true;f.c.onResumeGameTargetReadiness(true);
  if(edge==='twice'){f.c.confirmed=false;f.c.onResumeGameTargetReadiness(false);}
  fresh.resolve({url:'fresh'});await tick();
  f.c.confirmed=true;f.c.onResumeGameTargetReadiness(true);await tick();
  assert.equal(reads,['same','twice','publication'].includes(edge)?2:1,edge);
  assert.deepEqual(f.writes,['same','publication'].includes(edge)?[['fresh','dynamic']]:[],edge);
}
console.log('DYNAMIC_BACKGROUND_POWER_OK scenarios=109 ports=memory');
