import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const { transformSync } = createRequire(import.meta.url)('esbuild');
const source = readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8');
const start = source.indexOf('function requireRtssReadCurrent(');
const end = source.indexOf('export function throttleForFrequency(', start);
assert(start >= 0 && end > start);
const code = transformSync(source.slice(start, end) + '\nresolveRtssDir;', { loader: 'ts' }).code;
const wire = { powerScope: [1, 2, 3], powerPublicationRevision: 7 };
let ready = true, revision = 7, processCalls = 0, registryCalls = 0, registry;
const resolve = runInNewContext(code, {
  rtssDirCache: undefined,
  rtssValidatedProcessIdentities: () => [],
  proc: { identities: async () => { ++processCalls; return []; } },
  fs: { exists: async () => true, stat: async () => ({ isFile: false }) },
  RtssNotInstalledError: class RtssNotInstalledError extends Error {},
  captureSharedPowerPublicationPermit: () => {
    const captured = revision;
    return ready ? { wire: { ...wire, powerPublicationRevision: captured }, current: () => ready && revision === captured } : null;
  },
  invoke: async (command, args) => {
    if (command === 'env.get') return null;
    assert.equal(command, 'rtss.findRegisteredInstall');
    ++registryCalls;
    return registry(args);
  },
});
ready = false;
await assert.rejects(resolve(), /RTSS_LIMIT_READ_RETIRED/);
assert.equal(processCalls, 0);
ready = true;
registry = args => {
  assert.deepEqual(args, wire);
  ++revision;
  return { known: true, directory: 'G:\\Retired' };
};
await assert.rejects(resolve(), /RTSS_LIMIT_READ_RETIRED/);
registry = () => ({ known: false, directory: '' });
await assert.rejects(resolve(), /待确认/);
registry = () => ({ known: true, directory: '' });
await assert.rejects(resolve(), error => error.constructor.name === 'RtssNotInstalledError');
registry = () => ({ known: true, directory: 'G:\\Current' });
assert.equal(await resolve(), 'G:\\Current');
assert.equal(await resolve(), 'G:\\Current');
assert.equal(registryCalls, 4);
console.log('PASS: no Ready, stale reply, incomplete registry, confirmed absence, valid discovery, cache reuse');

const limitStart = source.indexOf('export async function readRtssLimit(');
const limitEnd = source.indexOf('let rtssConfigWriteQueue', limitStart);
assert(limitStart >= 0 && limitEnd > limitStart);
const limitCode = transformSync(source.slice(start, source.indexOf('async function resolveRtssFromFiles(', start)) +
  source.slice(limitStart, limitEnd).replace('export async', 'async') + '\nreadRtssLimit;', { loader: 'ts' }).code;

for (const [name, revokeAt, present, expected, calls] of [
  ['current missing profile is unlimited', '', false, 0, ['directory', 'exists']],
  ['current profile is parsed', '', true, 60, ['directory', 'exists', 'read']],
  ['retired after directory resolution', 'directory', true, null, ['directory']],
  ['retired while checking a missing profile', 'exists', false, null, ['directory', 'exists']],
  ['retired while checking an existing profile', 'exists', true, null, ['directory', 'exists']],
  ['retired while reading profile', 'read', true, null, ['directory', 'exists', 'read']],
  ['caller retires while checking a missing profile', 'caller', false, null, ['directory', 'exists']],
]) {
  let publication = 10, callerCurrent = true;
  const trace = [];
  const checkpoint = name => {
    trace.push(name);
    if (revokeAt === name) ++publication;
    if (revokeAt === 'caller' && name === 'exists') callerCurrent = false;
  };
  const readLimit = runInNewContext(limitCode, {
    captureSharedPowerPublicationPermit: () => {
      const captured = publication;
      return { current: () => captured === publication };
    },
    resolveRtssDir: async () => { checkpoint('directory'); return 'G:\\Current'; },
    fs: {
      exists: async file => { assert.equal(file, 'G:\\Current\\Profiles\\Global'); checkpoint('exists'); return present; },
      readTextFile: async () => { checkpoint('read'); return '[Framerate]\nLimit=60\n'; },
    },
    rtssIniValue: (_, section, key) => section === 'Framerate' && key === 'Limit' ? '60' : '',
  });
  if (expected === null) await assert.rejects(() => readLimit(() => callerCurrent), /RTSS_LIMIT_READ_RETIRED/, name);
  else assert.equal(await readLimit(() => callerCurrent), expected, name);
  assert.deepEqual(trace, calls, name);
  console.log('PASS: ' + name);
}

const zoomStart = source.indexOf('export async function readRtssZoom(');
const zoomEnd = source.indexOf('async function writeRtssOsdProfile(', zoomStart);
assert(zoomStart >= 0 && zoomEnd > zoomStart);
const zoomCode = transformSync(source.slice(start, source.indexOf('async function resolveRtssFromFiles(', start)) +
  source.slice(zoomStart, zoomEnd).replace('export async', 'async') + '\nreadRtssZoom;', { loader: 'ts' }).code;

for (const [name, retireAt, directory, exists, result, expected] of [
  ['installed configuration', '', true, true, 7, ['directory', 'exists', 'read']],
  ['missing profile uses default', '', true, false, 5, ['directory', 'exists']],
  ['confirmed absent uses default', '', false, false, 5, ['directory']],
  ['retired after discovery', 'directory', true, true, null, ['directory']],
  ['retired during absent discovery', 'directory', false, false, null, ['directory']],
  ['retired while checking missing profile', 'exists', true, false, null, ['directory', 'exists']],
  ['retired while checking existing profile', 'exists', true, true, null, ['directory', 'exists']],
  ['retired during config read', 'read', true, true, null, ['directory', 'exists', 'read']],
  ['no Ready skips discovery', 'initial', true, true, null, []],
]) {
  let publication = 10;
  const trace = [];
  const step = stage => { trace.push(stage); if (stage === retireAt) ++publication; };
  const RtssNotInstalledError = class extends Error {};
  const readZoom = runInNewContext(zoomCode, {
    RtssNotInstalledError,
    captureSharedPowerPublicationPermit: () => {
      const captured = publication;
      return retireAt === 'initial' ? null : { current: () => publication === captured };
    },
    resolveRtssDir: async () => {
      step('directory');
      if (!directory) throw new RtssNotInstalledError();
      return 'G:\\Current';
    },
    fs: {
      exists: async file => { assert.equal(file, 'G:\\Current\\Profiles\\Global'); step('exists'); return exists; },
      readTextFile: async () => { step('read'); return '[OSD]\nZoomRatio=7\n'; },
    },
    rtssIniValue: (text, section, key) => {
      assert.equal(text, '[OSD]\nZoomRatio=7\n');
      assert.equal(section, 'OSD');
      assert.equal(key, 'ZoomRatio');
      return '7';
    },
  });
  if (result === null) await assert.rejects(readZoom(), /RTSS_LIMIT_READ_RETIRED/, name);
  else assert.equal(await readZoom(), result, name);
  assert.deepEqual(trace, expected, name);
  console.log('PASS zoom: ' + name);
}

const layoutStart = source.indexOf('export async function readOverlayLayout(');
const layoutEnd = source.indexOf('async function setRtssOsdVisibility(', layoutStart);
const monitorStart = source.indexOf('export async function monitorOn(');
const monitorEnd = source.indexOf('/* ===', monitorStart);
assert(layoutStart >= 0 && layoutEnd > layoutStart && monitorStart >= 0 && monitorEnd > monitorStart);
const layoutCode = transformSync(source.slice(start, source.indexOf('async function resolveRtssFromFiles(', start)) +
  source.slice(layoutStart, layoutEnd).replace('export async', 'async') +
  source.slice(monitorStart, monitorEnd).replace('export async', 'async') +
  '\n({readOverlayLayout, monitorOn});', { loader: 'ts' }).code;

const layout = 'Current.ovl';
for (const [name, call, retire, missing, value, trace] of [
  ['current layout', 'layout', '', '', layout, ['dir', 'layout exists', 'layout read']],
  ['missing layout', 'layout', '', 'layout exists', '', ['dir', 'layout exists']],
  ['revoked layout existence', 'layout', 'layout exists', 'layout exists', undefined, ['dir', 'layout exists']],
  ['revoked layout read', 'layout', 'layout read', '', undefined, ['dir', 'layout exists', 'layout read']],
  ['current visibility', 'monitor', '', '', true, ['dir', 'global', 'config exists', 'config read']],
  ['current missing Config is unknown', 'monitor', '', 'config exists', null, ['dir', 'global', 'config exists']],
  ['revoked Global read', 'monitor', 'global', '', undefined, ['dir', 'global']],
  ['revoked Config existence', 'monitor', 'config exists', 'config exists', undefined, ['dir', 'global', 'config exists']],
  ['revoked Config read', 'monitor', 'config read', '', undefined, ['dir', 'global', 'config exists', 'config read']],
  ['implicit layout revocation stops visibility read', 'implicit', 'layout read', '', undefined, ['dir', 'layout exists', 'layout read']],
  ['empty layout needs no Ready', 'empty', 'initial', '', false, []],
]) {
  let revision = 1;
  const calls = [];
  const step = stage => { calls.push(stage); if (stage === retire) ++revision; };
  const ports = runInNewContext(layoutCode, {
    OVL_EMPTY: 'Empty.ovl', RTSS_OSD_VISIBLE: 1,
    RtssNotInstalledError: class extends Error {},
    captureSharedPowerPublicationPermit: () => {
      const old = revision;
      return retire === 'initial' ? null : {current: () => old === revision};
    },
    resolveRtssDir: async () => { step('dir'); return 'G:\\Current'; },
    fs: {
      exists: async file => {
        const stage = file.endsWith('OverlayEditor.cfg') ? 'layout exists' : 'config exists';
        step(stage); return missing !== stage;
      },
      readTextFile: async file => {
        const stage = file.endsWith('OverlayEditor.cfg') ? 'layout read' : file.endsWith('Global') ? 'global' : 'config read';
        step(stage); return stage === 'layout read' ? layout : '1';
      },
    },
    rtssIniValue: text => text,
    readRtssSharedFlags: Number,
  });
  const pending = call === 'layout' ? ports.readOverlayLayout() : call === 'implicit' ? ports.monitorOn() :
    ports.monitorOn(call === 'empty' ? 'Empty.ovl' : layout, true);
  if (value === undefined) await assert.rejects(pending, /RTSS_LIMIT_READ_RETIRED/, name);
  else assert.equal(await pending, value, name);
  assert.deepEqual(calls, trace, name);
  console.log('PASS layout/visibility: ' + name);
}
