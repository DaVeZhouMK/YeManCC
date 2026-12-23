import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { importMonitorBundle, resolveHwinfoInput } from './fixtures/hwinfo_fixture_output.mjs';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
await withMonitorModelOutput(null,'read-shell-share',async()=>{

const root = process.cwd();
const task = path.resolve('../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-read-shell-share-20261017');
const currentOnly = process.argv[2] === '--current-only';
assert.equal(process.argv.length, currentOnly ? 3 : 2);
const inputs = new Map();
function read(file) {
  if (!inputs.has(file)) inputs.set(file, fs.readFileSync(file, 'utf8'));
  return inputs.get(file);
}
const { build } = createRequire(path.join(root, 'package.json'))('esbuild');
const beforePath = path.join(task, 'before-monitorData.ts');
const beforeSource = currentOnly ? null : read(resolveHwinfoInput(beforePath));
const ipcMock = `export async function invoke(command){return globalThis.__monitorReadInvoke(command)} export function on(){return ()=>{}}`;
const apiMock = `export const fs={readTextFile:async()=>''};`;

async function bundle(side) {
  const before = side === 'before';
  const result = await build({
    stdin: { resolveDir: root, loader: 'ts', contents: before ? `export * from 'monitorData-before';` : `export * from './src/bridge/monitorData.ts';` },
    bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{ name: 'monitor-read-fixture', setup(api) {
      api.onResolve({ filter: /^monitorData-before$/ }, () => ({ path: beforePath, namespace: 'monitor-before' }));
      api.onLoad({ filter: /.*/, namespace: 'monitor-before' }, () => ({ contents: beforeSource, loader: 'ts', resolveDir: path.join(root, 'src/bridge') }));
      api.onResolve({ filter: /^\.\/(ipc|api)$/ }, args => ({ path: args.path, namespace: 'monitor-mock' }));
      api.onLoad({ filter: /.*/, namespace: 'monitor-mock' }, args => ({ contents: args.path === './ipc' ? ipcMock : apiMock, loader: 'ts' }));
      api.onLoad({filter:/\.ts$/, namespace:'file'}, a=>({contents:read(a.path), loader:'ts', resolveDir:path.dirname(a.path)}));
    } }],
  });
  return importMonitorBundle(result, 'read-shell-' + side);
}

function fixture() {
  let seq = 0;
  const now = 200000;
  const top = JSON.stringify({
    ts: now, hwDown: false, cpuUsage: 20, cpuUsageValid: true, cpuUsageTs: now,
    coreUsage: Array.from({ length: 128 }, (_, i) => i % 101),
    coreLabels: Array.from({ length: 128 }, (_, i) => `CPU ${i}`), coreUsageTs: now,
    hasBattery: false, gpuSelectionPresent: false,
  });
  const fps = JSON.stringify({ ts: now, fps: 120, fps1: 90, pid: 2077, processCreated: '123456789', game: 'fixture', gpu: 80, packagePower: 30,
    fpsSource: 'hwinfo-presented', fpsObservedAt: now, fpsValidUntil: now + 5000, fpsPollPeriodMs: 0,
    frametime: 11, frameTimeSource: 'hwinfo-presented-avg', frameTimeTs: now,
    frameTimeValidUntil: now + 5000, frameTimePollPeriodMs: 0, frameTimes: Array.from({ length: 120 }, (_, i) => 8 + i % 4) });
  const retired = JSON.stringify({...JSON.parse(fps),fpsSource:'rtss',frameTimeSource:'rtss-current-frame'});
  return { now, next(command) {
    if (command === 'power.lifecycle') return { phase:'ready', known:true, generation:8, suspendSerial:3,
      observedNotificationSequence:4, publicationRevision:12, hardwareWritesAllowed:true, notificationPending:false };
    if (command === 'monitor.snapshot') return { schema: 1, available: true, session: 1, relayEpoch: 1,
      generation: 1, seq: ++seq, collectedAt: now + seq, heartbeatAt: now + seq, hwinfoOkAt: now + seq,
      topActive: true, fpsActive: true, hwDown: false, top, fps:seq===3?retired:fps };
    if (command === 'monitor.start' || command === 'monitor.stop' || command === 'monitor.takeover') return { ok: true, cleaned: true };
    return {};
  } };
}

async function exercise(module, current=false) {
  const source = fixture();
  globalThis.__monitorReadInvoke = async command => source.next(command);
  const release = module.acquireMonitorDemand('read-test', { top: true, fps: true });
  const originalClone = globalThis.structuredClone;
  let cloneCalls = 0;
  globalThis.structuredClone = value => { ++cloneCalls; return originalClone(value); };
  try {
    await new Promise(resolve=>setImmediate(resolve));
    cloneCalls=0;
    const first = await module.readMonitorSnapshot();
    const second = await module.readMonitorSnapshot();
    assert(first && second && first.top && second.top && first.fps && second.fps);
    const measuredClones=cloneCalls;
    if(current){
      assert.equal(first.top.coreUsage.length,128);
      assert.equal(first.top.coreLabels.length,128);
      assert.equal(first.fps.frameTimes.length,120);
      for(const array of [first.top.coreUsage,first.top.coreLabels,first.fps.frameTimes]){
        assert(Object.isFrozen(array));
        assert.throws(()=>{array[0]=null;},TypeError);
      }
      const legacy=await module.readMonitorSnapshot();
      assert(legacy?.top && legacy.seq===3 && legacy.fps==null,'retired RTSS must not reuse cached FPS');
      assert.equal(measuredClones,0);
    }
    const beforeMutation = second.top.cpuUsage;
    first.top.cpuUsage = 99;
    return {
      cloneCalls:measuredClones, outerFresh: first !== second, topFresh: first.top !== second.top, fpsFresh: first.fps !== second.fps,
      coreUsageShared: first.top.coreUsage === second.top.coreUsage, coreLabelsShared: first.top.coreLabels === second.top.coreLabels,
      coreUsageFrozen: Object.isFrozen(first.top.coreUsage), frameTimesShared: first.fps.frameTimes === second.fps.frameTimes,
      frameTimesFrozen: Object.isFrozen(first.fps.frameTimes), scalarIsolation: second.top.cpuUsage === beforeMutation,
      values: { first: first.top.cpuUsage, second: second.top.cpuUsage, seq: second.seq },
    };
  } finally { globalThis.structuredClone = originalClone; release(); delete globalThis.__monitorReadInvoke; }
}

const before = currentOnly ? null : await exercise(await bundle('before'));
const after = await exercise(await bundle('after'),true);
if (before) { assert.equal(before.outerFresh, true); assert.equal(before.topFresh, true); assert.equal(before.fpsFresh, true); assert.equal(before.scalarIsolation, true); }
assert.equal(after.outerFresh, true); assert.equal(after.topFresh, true); assert.equal(after.fpsFresh, true);
assert.equal(after.coreUsageShared, true); assert.equal(after.coreLabelsShared, true); assert.equal(after.coreUsageFrozen, true);
assert.equal(after.frameTimesShared, true); assert.equal(after.frameTimesFrozen, true); assert.equal(after.scalarIsolation, true); assert.equal(after.values.second, 20);
if (before) assert(after.cloneCalls < before.cloneCalls, `clone calls ${before.cloneCalls} -> ${after.cloneCalls}`);
const result = { ok: true, before, after, scope: 'Actual production monitorData singleton read path with pre-change/current clone shells. Native, IPC, hardware and elapsed CPU measurements are not used.' };
if (currentOnly) result.scope='Current singleton only; historical clone comparison not run';
for (const [file,text] of inputs) assert(fs.readFileSync(file,'utf8')===text,'changed input: '+file);
console.log(JSON.stringify(result, null, 2));
});
