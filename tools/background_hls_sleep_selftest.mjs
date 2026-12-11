// Execute the actual App HLS owner with a fake decoder and controllable SharedPower readback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function select(text, start, end) {
  const from = text.indexOf(start), to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, start);
  return text.slice(from, to).replace(/^export /gm, '');
}
const app = read('src/App.vue'), power = read('src/bridge/powerLifecycleState.ts');
const { code } = transformSync([
  select(power, 'function isUiPowerReady', '// The write scope follows'),
  select(app, 'let hlsInstance:', 'function invalidateBackgroundMedia'),
  select(app, 'function shouldSuspendBackgroundVideo', 'function reconcileBackgroundLifecycle'),
  select(app, 'async function setupBackgroundVideo', 'const backgroundStyle'),
  'globalThis.setup = setupBackgroundVideo; globalThis.retire = destroyHls;',
].join('\n'), { loader: 'ts' });
const ready = { phase: 'ready', known: true, hardwareWritesAllowed: true, generation: 12,
  suspendSerial: 7, observedNotificationSequence: 39, admissionRevision: 2, publicationRevision: 56 };
const url = 'fixture.m3u8';
function fixture(source = 'dynamic', initial = ready) {
  const calls = [], decoders = [];
  let state = initial;
  const ref = value => ({ value });
  const video = { canPlayType: () => '', get src() { return ''; }, set src(value) { calls.push(`native:${value}`); } };
  class Hls {
    static Events = { MEDIA_ATTACHED: 'attached', ERROR: 'error' };
    static isSupported() { return true; }
    constructor() { this.events = {}; decoders.push(this); }
    on(event, cb) { this.events[event] = cb; }
    attachMedia(target) { assert.equal(target, video); calls.push('attach'); }
    loadSource(source) { calls.push(`load:${source}`); }
    destroy() { calls.push('destroy'); }
  }
  const c = { getSharedPowerLifecycle: () => state, nextTick: () => Promise.resolve(),
    currentBackgroundHls: () => Hls, loadBackgroundHls: async () => Hls,
    backgroundVideo: ref(video), backgroundKind: ref('video'), backgroundSource: ref(source),
    backgroundUrl: ref(url), backgroundVideoGeneration: ref(0), backgroundVideoSuspended: ref(false),
    backgroundPresentationDisposed: false, wallpaperPowerPaused: ref(false), backgroundVideoAutoPause: ref(false),
    documentVisible: ref(true), nativeWindowVisible: ref(true), lowBatteryStatic: ref(false),
    onBackgroundVideoError: () => calls.push('error') };
  vm.runInNewContext(code, c);
  return { c, Hls, calls, decoders, power: next => { state = next; } };
}
const cases = [];
async function run(name, fn) {
  try { await fn(); cases.push({ name, ok: true }); }
  catch (e) { cases.push({ name, ok: false, error: e.message }); }
}
await run('late scoped hint before MEDIA_ATTACHED does not start a request or retry', async () => {
  const f = fixture(); await f.c.setup(); f.power({ ...ready, scopeReadbackPending: true });
  f.decoders[0].events.attached(); f.decoders[0].events.error(null, { fatal: true });
  assert.deepEqual(f.calls, ['attach', 'destroy']);
});
await run('coalesced new suspend serial before delayed HLS load resolves retires the old setup', async () => {
  const f = fixture('fixed'); let finish;
  f.c.currentBackgroundHls = () => undefined;
  f.c.loadBackgroundHls = () => new Promise(resolve => { finish = resolve; });
  const task = f.c.setup(); await new Promise(resolve => setImmediate(resolve)); assert.ok(finish);
  f.power({ ...ready, suspendSerial: 8 }); finish(f.Hls); await task;
  assert.deepEqual(f.calls, []);
});
await run('same Ready generation with newer notification stops dynamic ERROR and MEDIA_ATTACHED', async () => {
  const f = fixture(); await f.c.setup(); f.power({ ...ready, observedNotificationSequence: 40 });
  f.decoders[0].events.error(null, { fatal: true }); f.decoders[0].events.attached();
  assert.deepEqual(f.calls, ['attach', 'destroy']);
});
await run('diagnostic revision preserves active dynamic playback and ordinary errors', async () => {
  const f = fixture(); await f.c.setup(); f.power({ ...ready, publicationRevision: 57 });
  f.decoders[0].events.attached(); f.decoders[0].events.error(null, { fatal: false }); f.decoders[0].events.error(null, { fatal: true });
  assert.deepEqual(f.calls, ['attach', `load:${url}`, 'error']);
});
await run('fixed media does not depend on hardware permission or dynamic notification scope', async () => {
  const f = fixture('fixed', { ...ready, hardwareWritesAllowed: false }); await f.c.setup();
  f.power({ ...ready, hardwareWritesAllowed: false, observedNotificationSequence: 40 }); f.decoders[0].events.attached();
  assert.deepEqual(f.calls, ['attach', `load:${url}`]);
});
await run('superseded callback does not destroy the replacement or double-destroy old decoder', async () => {
  const f = fixture(); await f.c.setup(); await f.c.setup(); f.decoders[0].events.attached(); f.decoders[1].events.attached();
  assert.deepEqual(f.calls, ['attach', 'destroy', 'attach', `load:${url}`]);
});
await run('cold fixed startup still allows the first Ready snapshot', async () => {
  const f = fixture('fixed', null); await f.c.setup(); f.power(ready); f.decoders[0].events.attached();
  assert.deepEqual(f.calls, ['attach', `load:${url}`]);
});
await run('new Ready can attach a fresh decoder without reviving retired callbacks', async () => {
  const f = fixture(); await f.c.setup();
  f.power({ ...ready, notificationPending: true }); f.decoders[0].events.attached();
  f.power({ ...ready, generation: 13, suspendSerial: 8, observedNotificationSequence: 40 });
  await f.c.setup(); f.decoders[0].events.error(null, { fatal: true }); f.decoders[1].events.attached();
  assert.deepEqual(f.calls, ['attach', 'destroy', 'attach', `load:${url}`]);
});
await run('decoder retirement detaches ownership before reentrant error and attach', async () => {
  const f = fixture(); await f.c.setup(); const hls = f.decoders[0];
  hls.destroy = () => { f.calls.push('destroy'); hls.events.error(null, { fatal: true }); hls.events.attached(); };
  f.power({ ...ready, notificationPending: true }); hls.events.attached();
  assert.deepEqual(f.calls, ['attach', 'destroy']);
});
const ok = cases.every(row => row.ok); console.log(JSON.stringify({ ok, cases }, null, 2)); process.exitCode = ok ? 0 : 1;
