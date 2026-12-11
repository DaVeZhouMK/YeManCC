// Replay historical native packets through the real hub, HUD model and both
// display protocols. No hardware acquisition or generated JS file is needed.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {resolveHwinfoInput, withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';

const root = process.cwd();
const workspace = 'G:\\YeManCC-Work';
const explicit = process.env.YMCC_HWINFO_ACQUISITION_OUT;
const {values} = parseArgs({options: {frames: {type: 'string'}, 'field-log': {type: 'string'}}});
assert(values.frames !== '', '--frames requires a nonempty path');
assert(values['field-log'] !== '', '--field-log requires a nonempty path');
assert(!process.env.ESBUILD_BINARY_PATH, 'Unset ESBUILD_BINARY_PATH for this fixture');
const historic = path.join(workspace, 'Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-producer-budget-20261016/FRAMES-RESULT.json');
const input = resolveHwinfoInput(values.frames ?? (explicit ? path.join(explicit, 'FRAMES-RESULT.json') : historic));
function readFixture(file) {
  const fd = fs.openSync(resolveHwinfoInput(file), 'r');
  try {
    const size = fs.fstatSync(fd).size;
    assert(size <= 1024 * 1024, 'Frame receipt exceeds the fixture input budget');
    const bytes = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) break;
      offset += count;
    }
    assert.equal(offset, size, 'Frame receipt size changed during read');
    return bytes.subarray(0, size);
  } finally {
    fs.closeSync(fd);
  }
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const inputBytes = readFixture(input);
const fieldLog = values['field-log'];
const fieldLogBytes = fieldLog ? readFixture(fieldLog) : null;
const framesSha256 = digest(inputBytes);
if (!values.frames && !explicit) {
  assert.equal(framesSha256, 'a06c20e4cb960faa9d1f0bb1e8d7ee4273a7a663bd539c605026032f42b50bb3', 'Historical frame receipt SHA-256 mismatch');
}
const source = JSON.parse(inputBytes.toString('utf8'));
const expected = {
  'dual-source': {fps: 180, fpsSource: 'hwinfo-presented', fps1: 101, frametime: 11.2},
  'hardware-missing': {fps: 120, fpsSource: 'rtss', fps1: null, frametime: 8.3},
  'rtss-only': {fps: 119, fpsSource: 'rtss', fps1: null, frametime: 8.4},
};
assert(source.ok === true && source.after?.ok === true && source.after.packets, 'Expected a successful native frame receipt');
const packets = source.after.packets;
assert.deepEqual(Object.keys(packets).sort(), Object.keys(expected).sort(), 'Missing or unexpected frame replay scenarios');

function workspaceTool(file) {
  const physical = fs.realpathSync.native(file);
  const relative = path.relative(workspace, physical);
  assert(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`) && fs.statSync(physical).isFile(),
    'Compiler files must resolve inside the workspace');
  return physical;
}

async function run(evidence) {
  const receipt = evidence && path.join(evidence, 'CONSUMER-RESULT.json');
  if (receipt) assert(!fs.lstatSync(receipt, {throwIfNoEntry: false}), 'Refusing to overwrite existing consumer receipt');
  const cases = await withHwinfoFixtureOutput(null, 'acquisition-consumer', async out => {
    const requireFromRoot = createRequire(path.join(root, 'package.json'));
    const esbuild = workspaceTool(requireFromRoot.resolve('esbuild'));
    const scoped = {TEMP: out, TMP: out, TMPDIR: out, ESBUILD_TEMP_DIR: out,
      ESBUILD_BINARY_PATH: workspaceTool(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
    const previous = Object.fromEntries(Object.keys(scoped).map(key => [key, process.env[key]]));
    Object.assign(process.env, scoped);
    let stop;
    try {
      const compiler = requireFromRoot(esbuild);
      stop = compiler.stop;
      const result = await compiler.build({
        stdin: {contents: ['monitorData', 'monitorHudModel', 'monitorHudFreshness', 'monitorHudFpsVisibility', 'desktopHudProtocol', 'monitorHudProtocol']
          .map(name => `export * from './src/bridge/${name}';`).join('\n'), resolveDir: root, loader: 'ts'},
        bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{name: 'no-io', setup(b) {
          b.onResolve({filter: /^\.\/(ipc|api|monitorAppliedTdp)$/}, a => ({path: a.path, namespace: 'inert'}));
          b.onLoad({filter: /.*/, namespace: 'inert'}, a => ({loader: 'ts', contents: a.path.endsWith('ipc') ?
            `export const isNativeRuntime=false;export function on(){return()=>{}}export async function invoke(){throw Error('Unexpected acquisition')}` :
            a.path.endsWith('monitorAppliedTdp') ? `export function advanceMonitorTdpDisplay(){}export function subscribeMonitorTdpState(){return()=>{}}` :
            `export const fs={async readTextFile(){throw Error('Unexpected file IO')}};export const windowApi={};`}));
        }}],
      });
      const url = 'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64');
      try {
        return await replay(await import(url));
      } catch (error) {
        if (error instanceof Error && typeof error.stack === 'string') error.stack = error.stack.replaceAll(url, 'ymcc-monitor-acquisition-bundle');
        throw error;
      }
    } finally {
      try { await stop?.(); }
      finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    }
  });
  assert.equal(digest(readFixture(input)), framesSha256, 'Frame receipt changed during replay');
  const fieldLogSha256 = fieldLogBytes && digest(fieldLogBytes);
  if (fieldLog) assert.equal(digest(readFixture(fieldLog)), fieldLogSha256, 'Field log changed during replay');
  const summary = {ok: true, checks: cases.length, cases, framesSha256, ...(fieldLogSha256 ? {fieldLogSha256} : {}), realNativeOrFilesystemIO: false, actualUniformHubAndModels: true};
  if (receipt) fs.writeFileSync(receipt, JSON.stringify(summary, null, 2) + '\n', {flag: 'wx'});
  return summary;
}

async function replay(m) {
  const checks = [];
  const prefs = m.normalizeMonitorOutput();
  const nonce = 'acquisition-fps-test-nonce', runId = 'a'.repeat(32);
  const top = at => ({ts:at,tempC:63,tdpW:31,fpsLimitValid:true,fpsLimitSource:'rtss-global',fpsLimitTs:at,fpsLimit:144});
  function admit(raw, at) {
    const hub = m.createMonitorDataHub({now: () => at, invoke: async () => {throw Error('No native IO');},
      readTextFile: async () => {throw Error('No file IO');}, setTimer: () => 1, clearTimer() {}});
    const view = hub.admitDisplayPublication({schema: 1, available: true, session: 1, generation: 1, seq: 1,
      collectedAt: at, heartbeatAt: at, hwinfoOkAt: at, hwDown: false, topActive: true, fpsActive: true, top: JSON.stringify(top(at)), fps: JSON.stringify(raw)});
    assert(view, 'Expected a uniform publication');
    return view;
  }
  function render(data, at) {
    const desktop = m.admitDesktopHudFrame({type: 'desktop-hud', protocol: 1, hudId: 1, nonce, seq: 1,
      expiresAt: at + 6000, show: true, preferences: prefs, data}, 1, nonce, at, 0);
    const steam = m.admitHudFrame({type: 'hud', protocol: 1, runId, session: nonce, seq: 1, operation: 1,
      expiresAt: at + 6000, show: false, game: null, preferences: prefs, data}, runId, at, 0);
    assert(desktop && steam, 'Both protocols must admit the model frame');
    return [desktop.data, steam.data];
  }
  function outputs(view, at) {
    const data = m.hudFromUniformSnapshot(view, at, null, false);
    return [data, ...render(data, at)];
  }
  function noFrames(data) {
    for (const field of ['fps','fps1','frametime']) assert.equal(data.values[field] ?? null, null, field);
    assert.deepEqual(data.frameTimes, []);
  }
  function otherFields(data) {
    assert.equal(data.values.cpuTemp, 63);
    assert.equal(data.values.cpuPower, 31);
    assert.equal(data.values.fpsLimit, 144);
    assert.equal(m.hudVisibleFields({...prefs.ymcc.fields,fpsLimit:true}, data, true, false).fpsLimit, true);
  }
  for (const [name, want] of Object.entries(expected)) {
    const raw = packets[name];
    const at = Math.max(raw.fpsObservedAt, raw.frameTimeTs) + 1;
    const view = admit(raw, at);
    assert.equal(raw.fps, want.fps, name);
    assert.equal(raw.fpsSource, want.fpsSource, name);
    assert.equal(raw.frameTimeSource, 'rtss-current-frame', name);
    assert.equal(raw.frametime, want.frametime, name);
    assert(raw.frameTimes.length > 0, name);
    if (want.fpsSource === 'rtss') assert.equal(view.fps, null, name);
    else {
      assert.equal(view.fps?.fps, want.fps, name);
      assert.equal(view.fps.fpsSource, want.fpsSource, name);
      assert.equal(view.fps.frameTimeSource, undefined, name);
      assert.equal(view.fps.frameTimes, undefined, name);
    }
    checks.push(`${name}: hub drops legacy RTSS FPS and strips mixed RTSS frame-time evidence`);
    for (const data of outputs(view, at)) {
      otherFields(data);
      assert.equal(data.values.fps ?? null, want.fpsSource === 'rtss' ? null : want.fps, name);
      assert.equal(data.values.fps1 ?? null, want.fps1, name);
      assert.equal(data.values.frametime ?? null, null, name);
      assert.deepEqual(data.frameTimes, [], name);
    }
    checks.push(`${name}: custom HUD and both protocols do not substitute RTSS measurements`);
  }
  const raw = {...packets['dual-source'], frameTimeSource: 'hwinfo-presented-avg', frametime: 7.5,
    frameTimes: [7, 7.5], frameTimeTs: packets['dual-source'].ts,
    frameTimeValidUntil: packets['dual-source'].fpsValidUntil, frameTimePollPeriodMs: packets['dual-source'].fpsPollPeriodMs};
  const at = raw.ts + 1;
  for (const data of outputs(admit(raw, at), at)) {
    assert.equal(data.values.fps, 180);
    assert.equal(data.values.fps1, 101);
    assert.equal(data.values.frametime, 7.5);
    assert.deepEqual(data.frameTimes, [7, 7.5]);
  }
  checks.push('synthetic positive control: HWiNFO FPS, Low and genuine frame-time curve traverse both protocols');
  const displayed = {...raw, fpsSource:'hwinfo-displayed', fps1Source:'hwinfo-displayed-1percent-low',
    fps:121, fps1:91, frameTimeSource:undefined};
  for (const data of outputs(admit(displayed, at), at)) {
    assert.equal(data.values.fps, 121);
    assert.equal(data.values.fps1, 91);
    assert.equal(data.values.frametime, null);
    assert.deepEqual(data.frameTimes, []);
    otherFields(data);
  }
  checks.push('HWiNFO Displayed is an independent positive source and does not invent frame time');
  const untagged = {ts:at,fps:119,fps1:89,pid:77};
  for (const sample of [untagged, {fpsSource:'rtss',fps:'broken'}]) {
    for (const data of outputs(admit(sample, at), at)) { noFrames(data); otherFields(data); }
  }
  checks.push('untagged legacy and malformed RTSS snapshots cannot suppress temperature, power or actual cap');
  const unsupported = [{...raw, fpsSource:'future-collector'}, {fpsSource:'overlay-proxy', fps:'broken'}];
  for (const sample of unsupported) {
    const view=admit(sample, at);
    assert.equal(view.fps, null);
    for (const data of outputs(view, at)) { noFrames(data); otherFields(data); }
  }
  checks.push('unsupported FPS producers cannot veto independent temperature, power or limit data');
  const oldFpsOnly = {...admit(untagged, at),top:null};
  assert.equal(m.monitorSnapshotHasFreshData(oldFpsOnly, at),false);
  assert.equal(m.monitorSnapshotHasFreshData({...admit(raw, at),top:null}, at),true);
  checks.push('only HWiNFO FPS can keep an otherwise empty custom HUD sample fresh');
  for (const sample of [untagged, packets['rtss-only'], ...unsupported, raw]) {
    const hub = m.createMonitorDataHub({now: () => at,
      invoke: async cmd => {assert.equal(cmd, 'monitor.snapshot');throw Error('unknown: '+cmd);},
      readTextFile: async file => file.endsWith('fps-status.json') ? JSON.stringify(sample) :
        file.endsWith('topmon.json') ? JSON.stringify(top(at)) : null,
      setTimer: () => 1, clearTimer() {}});
    const view = await hub.read();
    assert.equal(view?.source, 'files');
    for (const data of outputs(view, at)) {
      otherFields(data);
      if (sample === raw) assert.equal(data.values.fps, 180); else noFrames(data);
    }
  }
  checks.push('four-file compatibility rejects RTSS and untagged FPS but preserves HWiNFO and other metrics');
  const good = outputs(admit(raw, at), at)[0];
  for (const fpsSource of ['rtss','unknown',null,undefined]) {
    const wire = {...good,fpsSource};
    for (const data of render(wire, at)) {
      noFrames(data); otherFields(data);
      for (const field of ['fpsSource','fpsTarget','fpsObservedAt']) assert.equal(data[field], undefined);
      for (const field of ['fps','fps1','frametime']) assert.equal(data.freshUntil[field], undefined);
    }
    const gate = m.createHudFpsVisibilityGate({now:()=>at,setTimer(){throw Error('unproved FPS entered timer gate');},clearTimer(){},emit(){}});
    gate.accept(wire);assert(!gate.ready());gate.dispose();
  }
  checks.push('desktop and Steam HUD wire inputs cannot bypass source gate, even with otherwise valid proofs');
  const capOnly=Object.fromEntries(m.HUD_METRICS.map(({id})=>[id,id==='fpsLimit']));
  assert.deepEqual(m.hudNativeDemand(capOnly),{top:true,fps:false,fileSystem:false});
  checks.push('showing only the actual FPS limit does not acquire FPS measurements');
  const expiredAt = raw.fpsValidUntil;
  for (const data of outputs(admit({...raw, ts: expiredAt}, expiredAt), expiredAt)) {
    assert.equal(data.values.fps ?? null, null);
    assert.equal(data.values.fps1 ?? null, null);
    assert.equal(data.values.frametime ?? null, null);
    assert.deepEqual(data.frameTimes, []);
  }
  checks.push('fresh envelope cannot renew expired HWiNFO readings');
  if (fieldLogBytes) {
    let count = 0;
    for (const line of fieldLogBytes.toString('utf8').trim().split(/\r?\n/)) {
      const {event, snapshot} = JSON.parse(line);
      if (event !== 'monitor-data-snapshot' || !snapshot?.fps || JSON.parse(snapshot.fps).fpsSource !== 'rtss') continue;
      const at = snapshot.collectedAt;
      const hub = m.createMonitorDataHub({now:()=>at, invoke:async()=>{throw Error('No native IO');},
        readTextFile:async()=>{throw Error('No file IO');}, setTimer:()=>1, clearTimer(){}});
      const view = hub.admitDisplayPublication(snapshot);
      assert(view?.top && view.fps === null, `Invalid field replay at seq ${snapshot.seq}`);
      const top = JSON.parse(snapshot.top);
      for (const data of outputs(view, at)) {
        noFrames(data);
        assert.equal(data.values.cpuTemp, top.tempC);
        assert.equal(data.values.cpuPower, top.tdpW);
      }
      ++count;
    }
    assert(count > 0, 'Field log must include a genuine legacy RTSS snapshot');
    checks.push(`field replay: ${count} captured RTSS snapshots retain CPU temperature/power without FPS or frame time`);
  }
  return checks;
}

const summary = explicit ? await withHwinfoFixtureOutput(explicit, 'acquisition-consumer-receipt', run) : await run(null);
console.log(JSON.stringify(summary));
