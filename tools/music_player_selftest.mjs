// Exercise the production singleton with mocked Audio/native I/O. Never plays
// sound, opens dialogs, or writes the user's music settings.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const vue = require('vue');
const { transformSync } = require('esbuild');
const source = fs.readFileSync(path.join(root, 'src/bridge/music.ts'), 'utf8');
const code = transformSync(source, { loader: 'ts', format: 'cjs' }).code;
const lifecycle = fs.readFileSync(path.join(root, 'src/bridge/powerLifecycleState.ts'), 'utf8');
const readyStart = lifecycle.indexOf('export function isUiPowerReady');
const readyEnd = lifecycle.indexOf('// Public admission', readyStart);
assert(readyStart >= 0 && readyEnd > readyStart);
const readyModule = { exports: {} };
vm.runInNewContext(transformSync(lifecycle.slice(readyStart, readyEnd), { loader: 'ts', format: 'cjs' }).code, { module: readyModule });
const { isUiPowerReady } = readyModule.exports;
const cases = [];
async function check(name, test) {
  await test();
  cases.push(name);
}

function fixture({ mode = 'random', names = ['Song 3.mp3', 'Song 1.mp3', 'Song 2.mp3'], enabled = true, openFolder, setFolder, getState, readDir, setMode, setVolume, native = true } = {}) {
  const calls = { random: 0, get: 0, folder: 0, reload: 0, modes: [], writes: [], permits: [], reads: [], directories: [], directoryPublications: [] };
  let sequence = 0;
  const snapshot = key => ({ key, known: true, phase: key ? 'ready' : 'suspending', generation: 1,
    suspendSerial: 0, observedNotificationSequence: sequence, publicationRevision: sequence + 10, scope: [1, 0, sequence] });
  let power = native ? snapshot('ready-1') : null;
  const powerListeners = new Map();
  let randomValue = 0.8;
  let audio;
  let rejectPlay = false, pendingPlay = false, resolvePlay;
  class FakeAudio {
    preload = '';
    volume = 1;
    muted = false;
    paused = true;
    currentTime = 0;
    playCalls = 0;
    ended = false;
    error = null;
    source = null;
    listeners = new Map();
    constructor() { audio = this; }
    get src() { return this.source ?? ''; }
    set src(value) { this.source = value; this.currentTime = 0; this.ended = false; this.error = null; }
    getAttribute(name) { return name === 'src' ? this.source : null; }
    removeAttribute(name) { if (name === 'src') this.source = null; }
    addEventListener(event, listener) { this.listeners.set(event, listener); }
    emit(event) { this.listeners.get(event)?.(); }
    play() {
      this.playCalls++;
      if (rejectPlay) return Promise.reject(new Error('simulated media failure'));
      this.ended = false;
      this.error = null;
      const begin = () => { this.paused = false; this.emit('play'); };
      if (pendingPlay) return new Promise(resolve => { resolvePlay = () => { begin(); resolve(); }; });
      begin();
      return Promise.resolve();
    }
    pause() {
      const changed = !this.paused;
      this.paused = true;
      if (changed) this.emit('pause');
    }
    load() { this.currentTime = 0; }
  }
  const state = { enabled, folder: 'C:/fixture/music', baseUrl: 'https://music-assets.invalid/', mode, volume: 0.35 };
  const api = {
    music: {
      get: async (permit, signal) => { calls.get++; calls.reads.push(permit); return getState ? getState(signal, state) : state; },
      setFolder: async (picked, permit, signal) => { calls.writes.push(picked); calls.permits.push(permit); return setFolder ? setFolder(picked, signal) : state; },
      setMode: async (value, permit) => { calls.modes.push(value); calls.permits.push(permit); return setMode ? setMode(value) : { mode: value }; },
      setVolume: async (value, permit) => { calls.permits.push(permit); return setVolume ? setVolume(value) : { volume: value }; },
    },
    fs: { readDir: async (_path, options) => {
      calls.directories.push(options?.powerScope);calls.directoryPublications.push(options?.powerPublicationRevision);
      return readDir ? readDir(options?.signal) : names.map(name => ({ isFile: true, name }));
    } },
    dialog: { openFolder: async (signal, permit) => { calls.folder++; return openFolder ? openFolder(signal, permit) : enabled ? state.folder : null; } },
  };
  const math = Object.create(Math);
  math.random = () => { calls.random++; return randomValue; };
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, exports: module.exports, Audio: FakeAudio, Math: math, AbortController,
    window: { location: { reload() { calls.reload++; } } },
    require(name) {
      if (name === 'vue') return vue;
      if (name === './api') return api;
      if (name === './ipc') return { isNativeRuntime: native };
      if (name === './powerLifecycleState') return {
        getSharedPowerLifecycle: () => power,
        isUiPowerReady,
        sharedPowerOperationKey: state => state?.key,
        sharedPowerWriteScope: state => state?.key ? state.scope : null,
        onSharedPowerLifecycle(listener, options) { powerListeners.set(listener, options); return () => powerListeners.delete(listener); },
      };
      throw new Error('Unexpected import ' + name);
    },
  });
  return {
    music: module.exports, get audio() { return audio; }, calls,
    power(key) { if (power.key !== key) ++sequence; power = snapshot(key); for (const listener of [...powerListeners.keys()]) listener(power); },
    revise(fields, deliver = true) { power = { ...power, ...fields }; if (deliver) for (const listener of [...powerListeners.keys()]) listener(power); },
    get subscribers() { return powerListeners.size; },
    get observesPublication() { return [...powerListeners.values()].some(options => options?.observePublicationRevision); },
    holdPlay() { pendingPlay = true; },
    allowNewPlay() { pendingPlay = false; },
    finishPlay() { pendingPlay = false; assert.ok(resolvePlay); resolvePlay(); resolvePlay = undefined; },
    recheck() { for (const options of [...powerListeners.values()]) options?.onReadyRecheck?.(power); },
    random(value) { randomValue = value; },
    rejectPlay(value) { rejectPlay = value; },
  };
}

await check('A delayed mode receipt cannot apply after a new sleep notification', async () => {
  let resolve;
  const f = fixture({ setMode: value => new Promise(yes => { resolve = () => yes({ mode: value }); }) });
  await f.music.initMusic();
  const saved = f.music.setMode('sequential');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.permits)), [{ powerScope: [1, 0, 0], powerPublicationRevision: 10 }]);
  f.power('new-notification');
  resolve();
  assert.equal(await saved, false);
  assert.equal(f.music.mode.value, 'random');
  assert.equal(f.music.error.value, null);
});

await check('Volume cannot submit a retired gesture or report success from its late write', async () => {
  let finish;
  const f = fixture({ setVolume: value => new Promise(resolve => { finish = () => resolve({ volume: value }); }) });
  const old = f.music.captureMusicWritePower();
  f.power('new-notification');
  assert.equal(await f.music.persistVolume(.25, old), false);
  assert.equal(f.calls.permits.length, 0);
  const saved = f.music.persistVolume(.25, f.music.captureMusicWritePower());
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.permits)), [{ powerScope: [1, 0, 1], powerPublicationRevision: 11 }]);
  f.power(undefined);
  finish();
  assert.equal(await saved, false);
  assert.equal(f.music.error.value, null);
  assert.equal(f.music.captureMusicWritePower(), null);
  f.power('new-ready');
  const next = f.music.persistVolume(.3, f.music.captureMusicWritePower());
  finish();
  assert.equal(await next, true);
});

await check('A revision-only Ready blocks an old volume gesture before IPC', async () => {
  const f = fixture();
  const permit = f.music.captureMusicWritePower();
  f.revise({ publicationRevision: 11 });
  assert.equal(await f.music.persistVolume(.25, permit), false);
  assert.equal(f.calls.permits.length, 0);
});

await check('A committed mode with a late receipt is read under the new publication, not replayed', async () => {
  let finish;
  const f = fixture({
    getState: (_signal, state) => ({ ...state, mode: finish ? 'sequential' : state.mode }),
    setMode: value => new Promise(resolve => { finish = () => resolve({ mode: value }); }),
  });
  await f.music.initMusic();
  const saving = f.music.setMode('sequential');
  f.revise({ publicationRevision: 11 });
  finish();
  assert.equal(await saving, false);
  await Promise.resolve();
  assert.equal(f.music.mode.value, 'sequential');
  assert.equal(f.calls.reads.at(-1).powerPublicationRevision, 11);
  assert.deepEqual(f.calls.modes, ['sequential']);
});

for (const newerPreview of [false, true]) {
  await check(`Volume readback waits for Ready and ${newerPreview ? 'preserves a newer preview' : 'does not unmute'}`, async () => {
    let finishWrite, finishRead, committed;
    const f = fixture({
      getState: (_signal, state) => committed === undefined ? state :
        new Promise(resolve => { finishRead = () => resolve({ ...state, volume: committed }); }),
      setVolume: value => new Promise(resolve => { committed = value; finishWrite = () => resolve({ volume: value }); }),
    });
    await f.music.initMusic();
    f.music.toggleMute();
    const saving = f.music.persistVolume(.25, f.music.captureMusicWritePower());
    f.power(undefined);
    finishWrite();
    assert.equal(await saving, false);
    assert.equal(f.calls.get, 1);
    f.power('new-ready');
    assert.equal(f.calls.get, 2);
    assert.equal(f.calls.reads.at(-1).powerPublicationRevision, 12);
    if (newerPreview) f.music.setVolume(.6, false);
    finishRead();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.music.volume.value, newerPreview ? .6 : .25);
    assert.equal(f.music.muted.value, true);
    assert.equal(f.calls.permits.length, 1);
    assert.equal(f.subscribers, 0);
  });
}

for (const sameScope of [false, true]) {
  await check(sameScope
    ? 'A revision-only Ready replaces an in-flight volume read once'
    : 'A new Ready reads saved volume while the retired read is still in flight', async () => {
    let finishWrite;
    const reads = [];
    const f = fixture({
      getState: (signal, state) => !finishWrite ? state : new Promise(resolve => {
        reads.push({ signal, resolve: volume => resolve({ ...state, volume }) });
      }),
      setVolume: volume => new Promise(resolve => { finishWrite = () => resolve({ volume }); }),
    });
    await f.music.initMusic();
    const saving = f.music.persistVolume(.25, f.music.captureMusicWritePower());
    f.revise({ publicationRevision: 11 });
    finishWrite();
    assert.equal(await saving, false);
    assert.equal(reads.length, 1);

    if (!sameScope) {
      f.power(undefined);
      f.power('new-ready');
    }
    f.revise({ publicationRevision: 12 });
    f.revise({ publicationRevision: 12 });
    assert.equal(reads.length, 2, 'Ready must not wait for a retired read');
    assert.equal(reads[0].signal.aborted, true);
    assert.equal(reads[1].signal.aborted, false);
    assert.equal(f.calls.reads.at(-1).powerPublicationRevision, 12);
    reads[1].resolve(.25);
    await new Promise(resolve => setImmediate(resolve));
    reads[0].resolve(.8);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.music.volume.value, .25);
    assert.equal(reads.length, 2);
    assert.equal(f.calls.permits.length, 1);
    assert.equal(f.subscribers, 0);
  });
}

await check('A retired same-scope rescan cannot replace the playlist or stop current audio', async () => {
  let reads = 0, finish;
  const f = fixture({ readDir: () => {
    if (++reads === 1) return [{ isFile: true, name: 'Original.mp3' }];
    if (reads === 2) return new Promise(resolve => { finish = resolve; });
    return [{ isFile: true, name: 'Fresh.mp3' }];
  } });
  await f.music.initMusic();
  f.music.togglePlay();
  const scan = f.music.scanFolder();
  f.revise({ publicationRevision: 11 });
  finish([{ isFile: true, name: 'Stale.mp3' }]);
  assert.equal(await scan, false);
  assert.equal(f.audio.paused, false);
  assert.deepEqual(Array.from(f.music.tracks.value), ['Original.mp3']);
  assert.equal(await f.music.scanFolder(), true);
  assert.deepEqual(Array.from(f.music.tracks.value), ['Fresh.mp3']);
  assert.deepEqual(f.calls.directoryPublications, [10, 10, 11]);
});

await check('A directory listing that returns after sleep cannot replace the current playlist', async () => {
  let reads = 0, resolve;
  const f = fixture({ readDir: () => ++reads === 1 ? [{ isFile: true, name: 'Original.mp3' }] :
    new Promise(yes => { resolve = yes; }) });
  await f.music.initMusic();
  const scan = f.music.scanFolder();
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.directories)), [[1, 0, 0], [1, 0, 0]]);
  f.power('new-notification');
  resolve([{ isFile: true, name: 'Stale.mp3' }]);
  assert.equal(await scan, false);
  assert.deepEqual(Array.from(f.music.tracks.value), ['Original.mp3']);
});

for (const stage of ['settings', 'directory']) {
  await check(`Music initialization releases held ${stage} and resumes from current Ready`, async () => {
    const reads = [];
    const hold = (signal, result) => {
      if (reads.length) return result;
      return new Promise(resolve => reads.push({signal, resolve}));
    };
    const f = fixture({
      getState: (signal, state) => stage === 'settings' ? hold(signal, state) : state,
      readDir: signal => stage === 'directory' ? hold(signal, [{isFile: true, name: 'Current.mp3'}]) : [{isFile: true, name: 'Current.mp3'}],
    });
    let retired = false;
    const initial = f.music.initMusic().then(() => { retired = true; });
    await new Promise(setImmediate);
    assert.equal(reads.length, 1);
    if (stage === 'directory') {
      f.power(undefined);
      await new Promise(setImmediate);
      assert.equal(f.calls.get, 1, 'suspended work does not read');
    }
    f.power('ready-2');
    await new Promise(setImmediate);
    assert.equal(reads[0].signal?.aborted, true, 'old IPC is canceled without its reply');
    assert.equal(retired, true, 'old initialization waiters are released');
    assert.equal(f.calls.get, 2, 'new Ready resumes initialization without a click');
    const next = stage === 'directory' ? 2 : 1;
    assert.deepEqual(JSON.parse(JSON.stringify(f.calls.reads)), [
      { powerScope: [1, 0, 0], powerPublicationRevision: 10 },
      { powerScope: [1, 0, next], powerPublicationRevision: 10 + next },
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(f.calls.directories)), stage === 'directory' ? [[1, 0, 0], [1, 0, next]] : [[1, 0, next]]);
    assert.deepEqual(Array.from(f.music.tracks.value), ['Current.mp3']);
    reads[0].resolve(stage === 'settings' ? {enabled: false, mode: 'sequential'} : [{isFile: true, name: 'Stale.mp3'}]);
    await initial;
    await new Promise(setImmediate);
    assert.deepEqual(Array.from(f.music.tracks.value), ['Current.mp3']);
    assert.equal(f.music.mode.value, 'random');
    f.power('ready-2');
    assert.equal(f.calls.get, 2, 'duplicate Ready does not reload music');
    assert.deepEqual(f.calls.writes, []);
  });
}

for (const stage of ['settings', 'directory']) {
  await check(`A revision-only Ready retires pending music initialization (${stage})`, async () => {
    let pending;
    const hold = (signal, value) => new Promise(resolve => { pending = { signal, resolve, value }; });
    const f = fixture({
      getState: (signal, state) => stage === 'settings' && f.calls.get === 1 ? hold(signal, state) : state,
      readDir: signal => stage === 'directory' && f.calls.directories.length === 1
        ? hold(signal, [{isFile: true, name: 'Stale.mp3'}]) : [{isFile: true, name: 'Current.mp3'}],
    });
    const old = f.music.initMusic();
    await new Promise(setImmediate);
    assert.ok(pending);
    assert.equal(f.observesPublication, true);
    f.revise({publicationRevision: 11});
    assert.equal(pending.signal.aborted, true);
    await old;
    await new Promise(setImmediate);
    assert.deepEqual(f.calls.directoryPublications, stage === 'directory' ? [10, 11] : [11]);
    assert.deepEqual(Array.from(f.music.tracks.value), ['Current.mp3']);
    pending.resolve(pending.value);
    await new Promise(setImmediate);
    assert.deepEqual(Array.from(f.music.tracks.value), ['Current.mp3']);
    f.revise({publicationRevision: 11});
    assert.equal(f.calls.get, 2);
  });
}

for (const nestedReady of [true, false]) {
  await check(`Music initialization keeps the newer power receipt during abort (${nestedReady ? 'Ready' : 'Suspend'})`, async () => {
    let resolveFirst;
    const f = fixture({getState: (signal, state) => {
      if (f.calls.get !== 1) return state;
      signal.addEventListener('abort', () => f.power(nestedReady ? 'ready-3' : undefined), {once:true});
      return new Promise(resolve => { resolveFirst = resolve; });
    }});
    const old = f.music.initMusic();
    f.power('ready-2');
    await old;
    await new Promise(setImmediate);
    assert.equal(f.calls.get, nestedReady ? 2 : 1, 'the outer Ready cannot start a superseded read');
    assert.equal(f.music.hasFolder.value, nestedReady, 'only the latest Ready can initialize music');
    resolveFirst({enabled:false,mode:'sequential'});
    if (!nestedReady) f.power('ready-3');
    await new Promise(setImmediate);
    assert.equal(f.calls.get, 2);
    assert.equal(f.music.hasFolder.value, true);
    assert.equal(f.music.mode.value, 'random');
    assert.deepEqual(f.calls.writes, []);
  });
}

for (const recovery of ['in-flight', 'settled', 'persistent']) {
  await check(`Same-scope Ready confirmation recovers music initialization (${recovery})`, async () => {
    let rejectFirst;
    let reads = 0;
    const f = fixture({
      getState: (_signal, state) => {
        if (++reads === 1) return new Promise((_resolve, reject) => { rejectFirst = reject; });
        if (reads === 2 && recovery === 'persistent') throw new Error('still unavailable');
        return state;
      },
    });
    f.power(undefined);
    await f.music.initMusic();
    f.power('ready-2');
    if (recovery === 'in-flight') {
      f.recheck();
      f.recheck();
      assert.equal(f.calls.get, 1, 'confirmation does not start a concurrent read');
    }
    rejectFirst(new Error('temporarily unavailable'));
    await new Promise(setImmediate);
    if (recovery !== 'in-flight') {
      assert.equal(f.calls.get, 1, 'no retry without a public confirmation');
      f.recheck();
    }
    await new Promise(setImmediate);
    assert.equal(f.calls.get, 2, 'same-scope confirmation retries the failed read');
    f.recheck();
    await new Promise(setImmediate);
    assert.equal(f.calls.get, 2, 'same-scope retry budget is not renewed');
    if (recovery === 'persistent') {
      f.power('ready-3');
      await new Promise(setImmediate);
      assert.equal(f.calls.get, 3, 'new Ready still starts initialization');
    }
    assert.equal(f.music.hasFolder.value, true);
    assert.deepEqual(f.calls.writes, []);
    assert.equal(f.audio, undefined);
  });
}

for (const explicitSuspend of [true, false]) {
  await check(`An old music picker cannot lock or write after ${explicitSuspend ? 'Suspend and Ready' : 'coalesced Ready'}`, async () => {
    const pending = [];
    const f = fixture({openFolder: signal => new Promise(resolve => pending.push({signal, resolve}))});
    const old = f.music.chooseFolder();
    if (explicitSuspend) {
      f.power(undefined);
      await f.music.chooseFolder();
      assert.equal(pending.length, 1);
    }
    f.power('ready-2');
    const next = f.music.chooseFolder();
    assert.equal(pending.length, 2);
    assert.equal(pending[0].signal.aborted, true);
    pending[0].resolve('C:/old');
    await old;
    await f.music.chooseFolder();
    assert.equal(pending.length, 2, 'old finally must not release the next picker');
    assert.deepEqual(f.calls.writes, []);
    pending[1].resolve('C:/fixture/music');
    await next;
    assert.deepEqual(f.calls.writes, ['C:/fixture/music']);
  });
}

await check('A revision-only Ready supersedes the original music picker without replay', async () => {
  const pending = [];
  const f = fixture({openFolder: (signal, permit) => new Promise(resolve => pending.push({signal, permit, resolve}))});
  const old = f.music.chooseFolder();
  assert.deepEqual(JSON.parse(JSON.stringify(pending[0].permit)), {powerScope:[1,0,0], powerPublicationRevision:10});
  f.revise({publicationRevision:11});
  assert.equal(pending[0].signal.aborted,true);
  const fresh = f.music.chooseFolder();
  assert.deepEqual(JSON.parse(JSON.stringify(pending[1].permit)), {powerScope:[1,0,0], powerPublicationRevision:11});
  pending[0].resolve('C:/old');
  await old;
  assert.deepEqual(f.calls.writes,[]);
  pending[1].resolve('C:/fixture/music');
  await fresh;
  assert.deepEqual(f.calls.writes,['C:/fixture/music']);
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.permits[0])), JSON.parse(JSON.stringify(pending[1].permit)));
});

await check('An old save acknowledgement cannot reload or replace the new music choice', async () => {
  const pending = [];
  let picked = 'C:/old';
  const f = fixture({openFolder: async () => picked, setFolder: (path, signal) =>
    new Promise(resolve => pending.push({path, signal, resolve}))});
  const old = f.music.chooseFolder();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 1);
  f.power('ready-2');
  assert.equal(pending[0].signal.aborted, true);
  picked = 'C:/new';
  const next = f.music.chooseFolder();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 2);
  const receipt = (folder, reloadRecommended) => ({enabled: true, folder, baseUrl: 'https://music-assets.invalid/', reloadRecommended});
  pending[1].resolve(receipt(picked, false));
  await next;
  pending[0].resolve(receipt('C:/old', true));
  await old;
  assert.equal(f.music.folder.value, picked);
  assert.equal(f.calls.reload, 0);
  assert.deepEqual(f.calls.writes, ['C:/old', 'C:/new']);
});

await check('Restore saved random mode without auto-playing; first start chooses a random song', async () => {
  const f = fixture();
  await f.music.initMusic();
  assert.equal(f.music.mode.value, 'random');
  assert.equal(f.music.index.value, 0);
  assert.equal(f.music.playing.value, false);
  assert.equal(f.audio, undefined);
  f.music.togglePlay();
  assert.equal(f.music.index.value, 2);
  assert.equal(f.music.currentName.value, 'Song 3.mp3');
  assert.equal(f.audio.src, 'https://music-assets.invalid/Song%203.mp3');
  assert.equal(f.music.playing.value, true);
  assert.equal(f.calls.random, 1);
});

await check('Pause/resume retains both the random song and its playback position', async () => {
  const f = fixture();
  await f.music.initMusic();
  f.music.togglePlay();
  f.audio.currentTime = 42;
  const name = f.music.currentName.value;
  f.music.togglePlay();
  assert.equal(f.music.playing.value, false);
  f.random(0.1);
  f.music.togglePlay();
  assert.equal(f.music.playing.value, true);
  assert.equal(f.music.currentName.value, name);
  assert.equal(f.audio.currentTime, 42);
  assert.equal(f.calls.random, 1);
});

await check('Random start includes every track, including the first and last', async () => {
  const f = fixture();
  await f.music.initMusic();
  for (const [draw, expected] of [[0, 0], [0.5, 1], [0.999999, 2]]) {
    f.music.stop();
    f.random(draw);
    f.music.togglePlay();
    assert.equal(f.music.index.value, expected);
  }
});

await check('Stop, rescan and folder changes all allow a fresh random start', async () => {
  const f = fixture();
  await f.music.initMusic();
  f.music.togglePlay();
  f.music.stop();
  f.random(0.1);
  f.music.togglePlay();
  assert.equal(f.music.index.value, 0);
  await f.music.scanFolder();
  assert.equal(f.music.playing.value, false);
  f.random(0.5);
  f.music.togglePlay();
  assert.equal(f.music.index.value, 1);
  await f.music.chooseFolder();
  assert.equal(f.audio.src, '');
  f.random(0.8);
  f.music.togglePlay();
  assert.equal(f.music.index.value, 2);
  assert.equal(f.calls.folder, 1);
});

await check('Sequential start and pause/resume behavior remain unchanged', async () => {
  const f = fixture({ mode: 'sequential' });
  await f.music.initMusic();
  f.music.togglePlay();
  assert.equal(f.music.index.value, 0);
  f.music.playNext();
  assert.equal(f.music.index.value, 1);
  f.audio.currentTime = 17;
  f.music.togglePlay();
  f.music.togglePlay();
  assert.equal(f.music.index.value, 1);
  assert.equal(f.audio.currentTime, 17);
  assert.equal(f.calls.random, 0);
});

await check('Switching to random before start takes effect; switching while paused does not skip', async () => {
  const f = fixture({ mode: 'sequential' });
  await f.music.initMusic();
  await f.music.setMode('random');
  f.music.togglePlay();
  assert.equal(f.music.index.value, 2);
  f.music.pause();
  await f.music.setMode('sequential');
  await f.music.setMode('random');
  f.random(0.1);
  f.music.togglePlay();
  assert.equal(f.music.index.value, 2);
  assert.equal(f.calls.random, 1);
  assert.deepEqual(f.calls.modes, ['random', 'sequential', 'random']);
});

await check('Random previous/next and automatic song end still choose a different song', async () => {
  const f = fixture();
  await f.music.initMusic();
  f.music.togglePlay();
  f.random(0.5);
  f.music.playNext();
  assert.equal(f.music.index.value, 1);
  f.random(0.1);
  f.music.playPrev();
  assert.equal(f.music.index.value, 0);
  f.random(0.8);
  f.audio.ended = true; f.audio.emit('ended');
  assert.equal(f.music.index.value, 2);
});

await check('A single track starts safely; an empty folder never assigns a bogus random index', async () => {
  const one = fixture({ names: ['Only.mp3'] });
  await one.music.initMusic();
  one.music.togglePlay();
  assert.equal(one.music.index.value, 0);
  one.music.playNext();
  one.music.playPrev();
  assert.equal(one.music.index.value, 0);
  const empty = fixture({ names: ['unsupported.txt'] });
  await empty.music.initMusic();
  empty.music.togglePlay();
  assert.equal(empty.music.index.value, -1);
  assert.equal(empty.audio, undefined);
  assert.equal(empty.calls.random, 0);
  assert.equal(empty.music.error.value, '没有可播放的曲目');
});

await check('Without a configured folder, start opens folder selection rather than playing', async () => {
  const f = fixture({ enabled: false });
  await f.music.initMusic();
  f.music.togglePlay();
  await Promise.resolve();
  assert.equal(f.calls.folder, 1);
  assert.equal(f.audio, undefined);
  assert.equal(f.calls.random, 0);
});

await check('Idle controls do not allocate audio; first playback inherits state and reuses the element', async () => {
  const f = fixture();
  await f.music.initMusic();
  assert.equal(f.music.volume.value, 0.35);
  f.music.pause();
  f.music.stop();
  f.music.setVolume(0.42);
  f.music.toggleMute();
  assert.equal(f.audio, undefined);
  f.music.togglePlay();
  const first = f.audio;
  assert.equal(first.volume, 0.42);
  assert.equal(first.muted, true);
  f.music.setVolume(0.5);
  assert.equal(first.muted, false);
  assert.equal(f.music.muted.value, false);
  f.music.stop();
  f.music.togglePlay();
  assert.equal(f.audio, first);
});

await check('A rejected play can be retried without unexpectedly selecting another random song', async () => {
  const f = fixture();
  await f.music.initMusic();
  f.rejectPlay(true);
  f.music.togglePlay();
  await Promise.resolve();
  assert.equal(f.music.playing.value, false);
  assert.equal(f.music.index.value, 2);
  f.rejectPlay(false);
  f.random(0.1);
  f.music.togglePlay();
  assert.equal(f.music.index.value, 2);
  assert.equal(f.music.playing.value, true);
  assert.equal(f.calls.random, 1);
});

await check('Every player icon has SVG markup and agrees with the canonical generator and SVG exports', () => {
  const icons = JSON.parse(fs.readFileSync(path.join(root, 'src/icons.json'), 'utf8'));
  const generator = fs.readFileSync(path.join(root, 'tools/gen-icons.mjs'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'src/views/QuickAppView.vue'), 'utf8');
  const begin = view.indexOf('<h3 class="card-title"><InlineIcon name="music"');
  assert(begin >= 0, 'Music card not found');
  const card = view.slice(begin, view.indexOf('</section>', begin));
  const names = new Set();
  for (const [, tag] of card.matchAll(/<InlineIcon\b([^>]+)>/g)) {
    const attribute = tag.match(/:?name="([^"]+)"/);
    assert(attribute, 'Player icon must declare a name');
    if (tag.includes(':name=')) {
      for (const [, name] of attribute[1].matchAll(/'([^']+)'/g)) names.add(name);
    } else {
      names.add(attribute[1]);
    }
  }
  assert.equal(names.size, 9, 'Check both dynamic play/pause and volume/mute icons');
  for (const name of names) {
    assert(icons[name]?.startsWith('<'), `Blank player icon: ${name}`);
    const definition = generator.match(new RegExp('\\b' + name + ': `([^`]+)`'));
    assert(definition, `Icon missing in generator: ${name}`);
    assert.equal(definition[1], icons[name], `Generator differs from registry: ${name}`);
    const svg = fs.readFileSync(path.join(root, 'public/icons', name + '.svg'), 'utf8');
    assert(svg.includes('viewBox="0 0 24 24"') && svg.includes(icons[name]), `SVG export differs: ${name}`);
  }
});

const playbackScopeCases = [
  ['Denied playback cannot allocate audio or change track', async () => {
    const f = fixture(); await f.music.initMusic(); f.power(undefined);
    f.music.togglePlay(); f.music.playNext();
    assert.equal(f.audio, undefined); assert.equal(f.music.index.value, 0);
  }],
  ['Suspend pauses actual playback; new Ready needs a new gesture and retains position', async () => {
    const f = fixture(); await f.music.initMusic(); f.music.togglePlay();
    const old = f.audio.src; f.audio.currentTime = 17;
    f.power(undefined); assert.equal(f.audio.paused, true); assert.equal(f.music.playing.value, false);
    f.power('ready-2'); assert.equal(f.audio.playCalls, 1);
    f.music.togglePlay(); assert.equal(f.audio.src, old); assert.equal(f.audio.currentTime, 17);
    assert.equal(f.audio.playCalls, 2); assert.equal(f.subscribers, 1);
    f.music.pause(); assert.equal(f.subscribers, 0);
  }],
  ['Play resolving after revocation cannot play or acknowledge the retired gesture', async () => {
    const f = fixture(); await f.music.initMusic(); f.holdPlay(); let accepted = 0;
    f.music.togglePlay(() => ++accepted); f.revise({ scopeReadbackPending: true }, false);
    f.finishPlay(); await Promise.resolve();
    assert.equal(accepted, 0); assert.equal(f.audio.paused, true); assert.equal(f.music.playing.value, false);
  }],
  ['Late ended and error cannot advance in a newer scope even before fanout', async () => {
    const f = fixture(); await f.music.initMusic(); f.music.togglePlay();
    const picked = f.music.index.value;
    f.revise({ observedNotificationSequence: 1, suspendSerial: 1 }, false);
    f.audio.ended = true; f.audio.emit('ended');
    f.audio.error = new Error('old decode error'); f.audio.emit('error');
    assert.equal(f.music.index.value, picked); assert.equal(f.audio.playCalls, 1); assert.equal(f.audio.paused, true);
  }],
  ['Same-scope diagnostic revision preserves playback and true media end advances once', async () => {
    const f = fixture({ mode: 'sequential' }); await f.music.initMusic(); f.music.togglePlay();
    f.revise({ publicationRevision: 24, hardwareWritesAllowed: false });
    assert.equal(f.audio.paused, false);
    f.audio.emit('ended'); assert.equal(f.audio.playCalls, 1);
    f.audio.ended = true; f.audio.emit('ended'); assert.equal(f.audio.playCalls, 2); assert.equal(f.subscribers, 1);
  }],
  ['Old play acknowledgment after a newer Ready cannot pause or confirm the newer act', async () => {
    const f = fixture({ mode: 'sequential' }); await f.music.initMusic(); f.holdPlay(); let old = 0, current = 0;
    f.music.togglePlay(() => ++old);
    f.revise({ admissionRevision: 1 });
    f.allowNewPlay(); f.music.playNext(() => ++current); await Promise.resolve();
    const next = f.audio.src;
    f.finishPlay(); await Promise.resolve();
    assert.equal(old, 0); assert.equal(current, 1); assert.equal(f.audio.src, next);
    assert.equal(f.audio.paused, false); assert.equal(f.subscribers, 1);
  }],
  ['Current decoder errors still skip a broken track but a stale event alone does not', async () => {
    const f = fixture({ mode: 'sequential' }); await f.music.initMusic(); f.music.togglePlay();
    f.audio.emit('error'); assert.equal(f.audio.playCalls, 1);
    f.audio.error = new Error('current decode failure'); f.audio.emit('error');
    assert.equal(f.audio.playCalls, 2); assert.equal(f.music.index.value, 1);
  }],
  ['Browser playback without Native does not create a power subscription', async () => {
    const f = fixture({native:false});
    f.music.baseUrl.value = 'https://music-assets.invalid/'; f.music.tracks.value = ['Only.mp3']; f.music.index.value = 0;
    f.music.playCurrent(); assert.equal(f.music.playing.value, true); assert.equal(f.subscribers, 0);
  }],
];
const playbackResults = [];
for (const [name, run] of playbackScopeCases) {
  try { await check(name, run); playbackResults.push({ name, ok: true }); }
  catch (e) { playbackResults.push({ name, ok: false, error: e.message }); }
}
const ok = playbackResults.every(row => row.ok);
console.log(JSON.stringify({ ok, count: cases.length, playbackResults, cases }, null, 2));
process.exitCode = ok ? 0 : 1;
