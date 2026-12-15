import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const { transformSync } = createRequire(import.meta.url)('esbuild');
const source = readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8');
const start = source.indexOf('function rtssValidatedProcessIdentities(');
const end = source.indexOf('export function throttleForFrequency(', start);
assert(start >= 0 && end > start);
const code = transformSync(source.slice(start, end) + '\nresolveRtssDir;', { loader: 'ts' }).code;
const wire = { powerScope: [1, 2, 3], powerPublicationRevision: 7 };
let ready = true, revision = 7, processCalls = 0, registryCalls = 0, registry, envFault = false;
let cachedExists = true, conventionalRoot = null, statFault = false, installFiles = true, cacheFault = false;
let cachedDll = 'present';
let onCachedProbe, onLateHostProbe;
let processReply = { known: true, processes: [] }, lateHostFiles = false, lateHookMissing = false;
const lateDir = 'G:\\LatePortable';
const resolve = runInNewContext(code, {
  rtssDirCache: undefined,
  proc: { identities: async () => { ++processCalls; return processReply; } },
  fs: {
    stat: async (file, options) => {
      assert.equal(options?.allowMissing, true);
      if (file.startsWith(lateDir + '\\')) {
        onLateHostProbe?.(file);
        return lateHostFiles && !(lateHookMissing && file.endsWith('RTSSHooks64.dll')) ? { isFile: true } : null;
      }
      if (file.split(String.fromCharCode(92)).at(-2) === 'Current') {
        onCachedProbe?.();
        if (cacheFault) throw Error('fixture cached path inaccessible');
        if (file.endsWith('RTSSHooks64.dll')) {
          if (cachedDll === 'unknown') throw Error('fixture cached hook inaccessible');
          if (cachedDll === 'missing') return null;
        }
        return cachedExists ? { isFile: true } : null;
      }
      if (statFault && file.endsWith('RTSSHooks64.dll')) throw Error('fixture attributes unavailable');
      if (!installFiles) return null;
      return { isFile: conventionalRoot !== null && file.replaceAll(String.fromCharCode(92), '/').startsWith(conventionalRoot + '/') };
    },
  },
  RtssNotInstalledError: class RtssNotInstalledError extends Error {},
  captureSharedPowerPublicationPermit: () => {
    const captured = revision;
    return ready ? { wire: { ...wire, powerPublicationRevision: captured }, current: () => ready && revision === captured } : null;
  },
  invoke: async (command, args) => {
    if (command === 'env.get') {
      if (envFault && args.name === 'ProgramFiles') throw Error('fixture environment read failed');
      return args.name === 'LOCALAPPDATA' ? conventionalRoot : null;
    }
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
envFault = true;
await assert.rejects(resolve(), /待确认/);
registry = () => ({ known: true, directory: 'G:\\Current' });
assert.equal(await resolve(), 'G:\\Current');
assert.equal(await resolve(), 'G:\\Current');
assert.equal(registryCalls, 5);
envFault = false;
registry = () => ({ known: true, directory: '' });
cachedDll = 'missing';
await assert.rejects(resolve(), error => error.constructor.name === 'RtssNotInstalledError',
  'a cached executable does not establish an install without its hook DLL');
cachedDll = 'unknown';
await assert.rejects(resolve(), /待确认/);
const beforeRecovery = registryCalls;
registry = () => ({ known: true, directory: 'G:\\Recovered' });
assert.equal(await resolve(), 'G:\\Recovered');
assert.equal(registryCalls, beforeRecovery + 1, 'an unreadable cached hook must permit fresh discovery');
registry = () => ({ known: true, directory: 'G:\\Current' });
cachedDll = 'present';
assert.equal(await resolve(), 'G:\\Current');
console.log('PASS RTSS cached discovery: missing or unreadable hook DLL does not reuse an executable-only install');
cacheFault = true;
envFault = false;
registry = () => ({ known: true, directory: '' });
await assert.rejects(resolve(), /待确认/);
registry = () => ({ known: true, directory: ['G:', 'Current'].join(String.fromCharCode(92)) });
assert.equal(await resolve(), registry().directory, 'registry can confirm an unreadable cached path');
registry = () => ({ known: true, directory: '' });
cacheFault = false;
cachedExists = false;
conventionalRoot = 'G:/FixtureApps';
statFault = true;
await assert.rejects(resolve(), /待确认/);
statFault = false;
installFiles = false;
await assert.rejects(resolve(), error => error.constructor.name === 'RtssNotInstalledError');
installFiles = true;
envFault = true;
const beforeConventional = registryCalls;
assert.equal(await resolve(), conventionalRoot.replaceAll('/', String.fromCharCode(92)) + String.fromCharCode(92) + 'RivaTuner Statistics Server');
assert.equal(registryCalls, beforeConventional, 'a known conventional install does not need registry fallback');
console.log('PASS: no Ready, stale reply, incomplete registry, confirmed absence, valid discovery, cache reuse');

envFault = false;
conventionalRoot = null;
registry = () => {
  // The stopped installation appears after the initial file search.
  conventionalRoot = 'G:/NewFixtureApps';
  return { known: true, directory: '' };
};
const beforeLateInstall = registryCalls;
assert.equal(await resolve(), 'G:\\NewFixtureApps\\RivaTuner Statistics Server',
  'an empty registry reply must not hide a stopped installation that arrived during discovery');
assert.equal(registryCalls, beforeLateInstall + 1, 'the final file check does not repeat registry discovery');
console.log('PASS: cold absence rechecks conventional files after the registry reply');

for (const recovered of ['conventional', 'portable']) {
  conventionalRoot = null;
  registry = () => ({ known: true, directory: 'G:\\Current' });
  assert.equal(await resolve(), 'G:\\Current');
  cachedExists = false;
  conventionalRoot = 'G:/FixtureApps';
  statFault = true;
  registry = () => {
    statFault = recovered === 'portable';
    cachedExists = recovered === 'portable';
    return { known: true, directory: '' };
  };
  const before = registryCalls;
  try {
    const expected = recovered === 'portable' ? 'G:\\Current' : 'G:\\FixtureApps\\RivaTuner Statistics Server';
    assert.equal(await resolve(), expected, 'an uncertain conventional candidate must not hide a later verified install');
    assert.equal(registryCalls, before + 1);
  } finally { statFault = false; }
  console.log('PASS: incomplete conventional probe recovers ' + recovered);
}

conventionalRoot = null;
registry = () => ({ known: true, directory: 'G:\\Current' });
assert.equal(await resolve(), 'G:\\Current');
for (const result of ['returns', 'unreadable', 'revoked', 'readable-again', 'unreadable-throughout']) {
  const initiallyUnreadable = result === 'readable-again' || result === 'unreadable-throughout';
  cachedExists = initiallyUnreadable;
  cacheFault = initiallyUnreadable;
  registry = () => {
    cachedExists = true;
    cacheFault = result.startsWith('unreadable');
    if (result === 'revoked') onCachedProbe = () => { ++revision; };
    return { known: true, directory: '' };
  };
  try {
    if (result === 'returns' || result === 'readable-again') assert.equal(await resolve(), 'G:\\Current', 'a known portable path can return while registry is in flight');
    else await assert.rejects(resolve(), result === 'revoked' ? /RTSS_LIMIT_READ_RETIRED/ : /待确认/);
  } finally { onCachedProbe = undefined; cacheFault = false; }
  console.log('PASS: late portable file check ' + result);
}

cachedExists = false;
for (const kind of ['unique', 'multiple', 'bad-identity', 'missing-dll', 'revoked-during-file-probe']) {
  registry = () => ({ known: true, directory: 'G:\\Current' });
  assert.equal(await resolve(), 'G:\\Current');
  const host = { pid: 42, name: 'RTSS.exe', path: lateDir + '\\RTSS.exe', processCreated: '101' };
  registry = () => {
    lateHostFiles = true;
    lateHookMissing = kind === 'missing-dll';
    processReply = { known: true, processes: kind === 'multiple' ? [host, { ...host, pid: 43 }] :
      [kind === 'bad-identity' ? { ...host, processCreated: '0' } : host] };
    return { known: true, directory: '' };
  };
  const before = [processCalls, registryCalls];
  try {
    if (kind === 'revoked-during-file-probe') {
      let revoked = false;
      onLateHostProbe = file => {
        if (file.endsWith('RTSSHooks64.dll')) { ++revision; revoked = true; }
      };
      await assert.rejects(resolve(), /RTSS_LIMIT_READ_RETIRED/);
      assert(revoked, 'revocation must occur during the late host file probe');
    } else if (kind === 'unique') assert.equal(await resolve(), lateDir);
    else await assert.rejects(resolve(), /待确认/);
    assert.deepEqual([processCalls - before[0], registryCalls - before[1]], [2, 1]);
    if (kind === 'revoked-during-file-probe') {
      onLateHostProbe = undefined;
      processReply = { known: true, processes: [] };
      registry = () => ({ known: true, directory: '' });
      await assert.rejects(resolve(), error => error.constructor.name === 'RtssNotInstalledError',
        'the retired discovery must not cache the still-readable portable directory');
      assert.equal(registryCalls - before[1], 2, 'fresh discovery must not use a cache from the retired request');
    }
  } finally { onLateHostProbe = undefined; processReply = { known: true, processes: [] }; lateHostFiles = false; }
  console.log('PASS: RTSS host appears during discovery: ' + kind);
}

const limitStart = source.indexOf('export async function readRtssLimit(');
const limitEnd = source.indexOf('let rtssConfigWriteQueue', limitStart);
assert(limitStart >= 0 && limitEnd > limitStart);
const overlay = readFileSync(new URL('../src/bridge/rtssOverlay.ts', import.meta.url), 'utf8');
const iniEnd = overlay.indexOf('export function setRtssIniValue(');
assert(iniEnd > 0);
const limitCode = transformSync(overlay.slice(0, iniEnd).replace('export function', 'function') +
  source.slice(start, source.indexOf('async function resolveRtssFromFiles(', start)) +
  source.slice(limitStart, limitEnd).replace('export async', 'async') + '\nreadRtssLimit;', { loader: 'ts' }).code;

for (const [name, revokeAt, present, expected, calls, profile = '[Framerate]\nLimit=60\n'] of [
  ['current missing profile is unknown', '', false, -1, ['directory', 'exists']],
  ['largest representable cap remains readable', '', true, 2147483647, ['directory', 'exists', 'read'], '[Framerate]\nLimit=2147483647\n'],
  ['cap outside the writer range is unknown', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit=2147483648\n'],
  ['an overflowing digit string is unknown', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit='+ '9'.repeat(320)+'\n'],
  ['leading zeros remain a valid cap', '', true, 80, ['directory', 'exists', 'read'], '[Framerate]\nLimit='+ '0'.repeat(100000)+'80\n'],
  ['all-zero padded cap remains explicitly uncapped', '', true, 0, ['directory', 'exists', 'read'], '[Framerate]\nLimit='+ '0'.repeat(100000)+'\n'],
  ['current profile is parsed', '', true, 60, ['directory', 'exists', 'read']],
  ['explicit integral denominator is valid', '', true, 60, ['directory', 'exists', 'read'], '[Framerate]\nLimit=60\nLimitDenominator=1\n'],
  ['blank denominator is not an equal disk cap', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit=60\nLimitDenominator= \n'],
  ['blank denominator does not confirm uncapped', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit=0\nLimitDenominator=\n'],
  ['explicit uncapped remains zero', '', true, 0, ['directory', 'exists', 'read'], '[Framerate]\nLimit=0\nLimitDenominator=1\n'],
  ['duplicate cap is not an equal disk cap', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit=60\nlimit=80\n'],
  ['duplicate denominator is unknown even when first matches', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit=60\nLimitDenominator=1\nlimitdenominator=2\n'],
  ['same keys in another section do not invalidate the cap', '', true, 60, ['directory', 'exists', 'read'], '[Framerate]\nLimit=60\nLimitDenominator=1\n[Other]\nLimit=80\nLimitDenominator=2\n'],
  ['broken next section does not lend its cap to Framerate', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\n[Other\nLimit=80\n'],
  ['blank next section makes the saved cap unknown', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit=60\n[ ]\nLimit=80\n'],
  ['Unicode-blank next section makes the saved cap unknown', '', true, -1, ['directory', 'exists', 'read'], '[Framerate]\nLimit=60\n[\u00a0]\nLimit=80\n'],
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
      stat: async (file, options) => { assert.equal(file, 'G:\\Current\\Profiles\\Global'); assert.equal(options.allowMissing, true); checkpoint('exists'); return present ? {isFile:true} : null; },
      readTextFile: async () => { checkpoint('read'); return profile; },
    },
  });
  if (expected === null) await assert.rejects(() => readLimit(() => callerCurrent), /RTSS_LIMIT_READ_RETIRED/, name);
  else assert.equal(await readLimit(() => callerCurrent), expected, name);
  assert.deepEqual(trace, calls, name);
  console.log('PASS: ' + name);
}

const zoomStart = source.indexOf('export async function readRtssZoom(');
const zoomEnd = source.indexOf('async function writeRtssOsdProfile(', zoomStart);
assert(zoomStart >= 0 && zoomEnd > zoomStart);
const sectionStart = source.indexOf('function hasAmbiguousRtssSections(', limitStart);
const sectionEnd = source.indexOf('function parseRtssLimit(', sectionStart);
assert(sectionStart > limitStart && sectionEnd > sectionStart && sectionEnd < limitEnd);
const sectionCheck = source.slice(sectionStart, sectionEnd);
const zoomCode = transformSync(sectionCheck + source.slice(start, source.indexOf('async function resolveRtssFromFiles(', start)) +
  source.slice(zoomStart, zoomEnd).replace('export async', 'async') + '\nreadRtssZoom;', { loader: 'ts' }).code;

for (const [name, retireAt, directory, exists, result, expected] of [
  ['installed configuration', '', true, true, 7, ['directory', 'exists', 'read']],
  ['missing profile uses default', '', true, false, 5, ['directory', 'exists']],
  ['failed profile probe must not use default', '', true, 'fault', 'unknown', ['directory', 'exists']],
  ['directory at profile path must not use default', '', true, 'directory', 'unknown', ['directory', 'exists']],
  ['retired probe error keeps cancellation', 'exists', true, 'fault', null, ['directory', 'exists']],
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
      stat: async (file, options) => {
        assert(file.endsWith('Global'));
        assert.equal(options.allowMissing, true);
        step('exists');
        if (exists === 'fault') throw Error('fixture attributes unavailable');
        return exists === false ? null : {isFile:exists === true};
      },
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
  else if (result === 'unknown') await assert.rejects(readZoom(), /RTSS Global.*待确认/, name);
  else assert.equal(await readZoom(), result, name);
  assert.deepEqual(trace, expected, name);
  console.log('PASS zoom: ' + name);
}

const layoutStart = source.indexOf('export async function readOverlayLayout(');
const layoutEnd = source.indexOf('async function setRtssOsdVisibility(', layoutStart);
const monitorStart = source.indexOf('export async function monitorOn(');
const monitorEnd = source.indexOf('/* ===', monitorStart);
assert(layoutStart >= 0 && layoutEnd > layoutStart && monitorStart >= 0 && monitorEnd > monitorStart);
const layoutCode = transformSync(sectionCheck + source.slice(start, source.indexOf('async function resolveRtssFromFiles(', start)) +
  source.slice(layoutStart, layoutEnd).replace('export async', 'async') +
  source.slice(monitorStart, monitorEnd).replaceAll('export async', 'async') +
  '\n({readOverlayLayout, monitorOn, readRtssMonitorState});', { loader: 'ts' }).code;

const layout = 'Current.ovl';
for (const [name, call, retire, missing, value, trace, directory = 'G:\\Current'] of [
  ['current layout', 'layout', '', '', layout, ['dir', 'layout exists', 'layout read']],
  ['missing layout', 'layout', '', 'layout exists', '', ['dir', 'layout exists']],
  ['layout attribute failure is not an empty layout', 'implicit', '', 'layout fault', 'unknown', ['dir', 'layout exists']],
  ['directory is not an empty layout', 'layout', '', 'layout directory', 'unknown', ['dir', 'layout exists']],
  ['retired layout probe failure remains cancellation', 'implicit', 'layout exists', 'layout fault', undefined, ['dir', 'layout exists']],
  ['revoked layout existence', 'layout', 'layout exists', 'layout exists', undefined, ['dir', 'layout exists']],
  ['revoked layout read', 'layout', 'layout read', '', undefined, ['dir', 'layout exists', 'layout read']],
  ['current visibility', 'monitor', '', '', true, ['dir', 'global', 'config exists', 'config read']],
  ['drive-root visibility uses canonical paths', 'monitor', '', '', true, ['dir', 'global', 'config exists', 'config read'], 'G:\\'],
  ['current missing Config is unknown', 'monitor', '', 'config exists', null, ['dir', 'global', 'config exists']],
  ['legacy missing Config stays off', 'legacy', '', 'config exists', false, ['dir', 'global', 'config exists']],
  ['legacy Config attribute failure is not off', 'legacy', '', 'config fault', 'unknown', ['dir', 'global', 'config exists']],
  ['Config directory is not a valid state', 'monitor', '', 'config directory', 'unknown', ['dir', 'global', 'config exists']],
  ['retired Config fault keeps cancellation', 'monitor', 'config exists', 'config fault', undefined, ['dir', 'global', 'config exists']],
  ['revoked Global read', 'monitor', 'global', '', undefined, ['dir', 'global']],
  ['revoked Config existence', 'monitor', 'config exists', 'config exists', undefined, ['dir', 'global', 'config exists']],
  ['revoked Config read', 'monitor', 'config read', '', undefined, ['dir', 'global', 'config exists', 'config read']],
  ['implicit layout revocation stops visibility read', 'implicit', 'layout read', '', undefined, ['dir', 'layout exists', 'layout read']],
  ['implicit visibility stays on the layout directory', 'implicit', '', '', true, ['dir', 'layout exists', 'layout read', 'global', 'config exists', 'config read']],
  ['paired read keeps layout and visibility on one directory', 'paired', '', '', true, ['dir', 'layout exists', 'layout read', 'global', 'config exists', 'config read']],
  ['paired layout-only read skips Global and Config', 'paired-layout', '', '', null, ['dir', 'layout exists', 'layout read']],
  ['paired read keeps layout when Config is unavailable', 'paired', '', 'config fault', null, ['dir', 'layout exists', 'layout read', 'global', 'config exists']],
  ['paired read retires both results when Global read loses power admission', 'paired', 'global', '', undefined, ['dir', 'layout exists', 'layout read', 'global']],
  ['paired read retires both results when Config read loses power admission', 'paired', 'config read', '', undefined, ['dir', 'layout exists', 'layout read', 'global', 'config exists', 'config read']],
  ['empty layout needs no Ready', 'empty', 'initial', '', false, []],
]) {
  let revision = 1;
  let discoveries = 0;
  const calls = [];
  const profiles = directory === 'G:\\' ? 'G:\\Profiles' : 'G:\\Current\\Profiles';
  const step = stage => { calls.push(stage); if (stage === retire) ++revision; };
  const ports = runInNewContext(layoutCode, {
    OVL_EMPTY: 'Empty.ovl', RTSS_OSD_VISIBLE: 1,
    RtssNotInstalledError: class extends Error {},
    captureSharedPowerPublicationPermit: () => {
      const old = revision;
      return retire === 'initial' ? null : {current: () => old === revision};
    },
    resolveRtssDir: async () => { step('dir'); return ++discoveries === 1 ? directory : 'G:\\Replacement'; },
    fs: {
      stat: async (file, options) => {
        if (file.endsWith('Config')) {
          assert.equal(file, profiles + '\\Config');
          assert.equal(options.allowMissing, true);
          step('config exists');
          if (missing === 'config fault') throw Error('fixture Config attributes unavailable');
          return missing === 'config exists' ? null : {isFile:missing !== 'config directory'};
        }
        assert(file.endsWith('OverlayEditor.cfg'));
        assert.equal(options.allowMissing, true);
        step('layout exists');
        if (missing === 'layout fault') throw Error('fixture layout attributes unavailable');
        if (missing === 'layout exists') return null;
        return {isFile:missing !== 'layout directory'};
      },
      readTextFile: async file => {
        const stage = file.endsWith('OverlayEditor.cfg') ? 'layout read' : file.endsWith('Global') ? 'global' : 'config read';
        if (stage !== 'layout read') assert.equal(file, profiles + (stage === 'global' ? '\\Global' : '\\Config'));
        step(stage); return stage === 'layout read' ? layout : '1';
      },
    },
    rtssIniValue: text => text,
    readRtssSharedFlags: Number,
  });
  const pending = call === 'layout' ? ports.readOverlayLayout() : call === 'implicit' ? ports.monitorOn() :
    call.startsWith('paired') ? ports.readRtssMonitorState(call === 'paired-layout' ? currentLayout => {
      assert.equal(currentLayout, layout);
      return false;
    } : undefined).then(result => { assert.equal(result.layout, layout); return result.visible; }) :
    ports.monitorOn(call === 'empty' ? 'Empty.ovl' : layout, call !== 'legacy');
  if (value === undefined) await assert.rejects(pending, /RTSS_LIMIT_READ_RETIRED/, name);
  else if (value === 'unknown') await assert.rejects(pending, missing.startsWith('config') ? /RTSS Config.*待确认/ : /RTSS.*布局.*待确认/, name);
  else assert.equal(await pending, value, name);
  assert.deepEqual(calls, trace, name);
  console.log('PASS layout/visibility: ' + name);
}

const view = readFileSync(new URL('../src/views/RtssView.vue', import.meta.url), 'utf8');
const rtssReadyPorts = {
  getSharedPowerLifecycle: () => ({known:true, key:'1:0:0:0'}),
  sharedPowerOperationKey: power => power?.key,
};
{
  const start = view.indexOf('function captureRtssPageOperation(');
  const end = view.indexOf('// RTSS OSD', start);
  assert(start >= 0 && end > start);
  const code = transformSync(view.slice(start, end) + '\n({onOverlay,toggleMonitor});', {loader:'ts'}).code;
  for (const action of ['toggleMonitor','onOverlay']) {
    for (const outcome of ['stale-success','stale-failure','page-retired','current','held']) {
      let current = outcome !== 'held', pageActive = true, calls = 0, accepted = 0, finish, reject, checkOwner;
      const permit = {wire:{},current:()=>current};
      const power = {check:()=>{if(!current)throw Error('RTSS_OVERLAY_POWER_EXPIRED');}};
      const state = {
        rtssPageCurrent:()=>pageActive, rtssRequestEpoch:1, overlayRevision:0,
        busy:{value:false}, confirmingReset:{value:false}, overlay:{value:'W'}, monOn:{value:false},
        errMsg:{value:''}, monitorHint:{value:''}, setTimeout(){},
        captureKeyFeedbackAction:()=>()=>{++accepted;},
        captureSharedPowerPublicationPermit:()=>current?permit:null,
        captureRtssOverlayPower:(_signal, original)=>{assert.equal(original,permit);return power;},
        setOverlayLayout:(layout, _zoom, owner, submittedPower)=>{assert.equal(layout,action==='toggleMonitor'?'W':'J');assert.equal(submittedPower,power);checkOwner=owner;++calls;return new Promise((resolve, fail)=>{finish=resolve;reject=fail;});},
      };
      const api = runInNewContext(code,state);
      const pending = action === 'toggleMonitor' ? api.toggleMonitor(true,()=>{++accepted;}) : api.onOverlay('J',{});
      if (outcome === 'held') {
        finish?.({mode:'live'});
        await pending;
        assert.equal(calls,0,`${action} must deny dispatch during shared hold`);
        continue;
      }
      assert.equal(calls,1);
      assert.equal(await checkOwner(),true);
      pageActive = outcome !== 'page-retired';
      current = outcome === 'current' || outcome === 'page-retired';
      const canCommit = outcome === 'current';
      assert.equal(await checkOwner(),canCommit);
      if (outcome === 'stale-failure') reject(Error('synthetic stale IPC failure'));
      else finish({mode:'live'});
      await pending;
      assert.equal(state.monOn.value,canCommit,`${action} must only commit a current receipt`);
      assert.equal(accepted,Number(canCommit));
      assert.equal(state.errMsg.value,'');
      assert.equal(state.busy.value,false);
    }
  }
  console.log('PASS RTSS page OSD controls discard retired receipts and deny shared hold');
}
const refreshStart = view.indexOf('async function refresh()');
const refreshEnd = view.indexOf('async function toggleRtssOn(', refreshStart);
assert(refreshStart >= 0 && refreshEnd > refreshStart);
const refreshCode = transformSync(view.slice(refreshStart, refreshEnd) + '\nrefresh;', { loader: 'ts' }).code;
for (const test of [
  {name:'confirmed off', visible:false, monitored:false},
  {name:'unknown visibility', visible:null, monitored:true, warning:true},
  {name:'unreadable visibility', visibilityFault:true, monitored:true, warning:true},
  {name:'unreadable layout', layoutFault:true, monitored:true, warning:true},
  {name:'superseded refresh', visible:false, retired:true, monitored:true},
]) {
  let layoutReads = 0;
  const state = {
    ...rtssReadyPorts, rtssPageActive:true, rtssPageDisposed:false, getUiVisibilityState:()=>({visible:true}), overlayRevision: 1, refreshRevision: 0, backendRevision: 0, zoomRevision: 0, zoomSaving: false, bootTaskRevision: 0, bootTaskWriting: false, busy: {value:false}, errMsg: {value:''}, monOn: {value:true},
    overlay: {value:'W'}, rtssOn: {value:false}, tasks: {bootRtss:false}, zoomPct: {value:100},
    rtssRunning: async () => true, readBootRtssState: async () => true, readRtssZoom: async () => 3,
    readRtssMonitorState: async () => {
      ++layoutReads;
      if (test.layoutFault) throw Error('fixture layout unavailable');
      if (test.retired) ++state.overlayRevision;
      return {layout:'YeManOBS-JJ-1.ovl', visible:test.visibilityFault ? null : test.visible};
    },
  };
  await runInNewContext(refreshCode, state)();
  assert.equal(layoutReads, 1, test.name);
  assert.equal(state.monOn.value, test.monitored, test.name);
  assert.equal(state.overlay.value, test.layoutFault || test.retired ? 'W' : 'J', test.name);
  assert.equal(Boolean(state.errMsg.value), Boolean(test.warning), test.name);
  assert.equal(state.rtssOn.value, true);
  assert.equal(state.tasks.bootRtss, true);
  assert.equal(state.zoomPct.value, 60);
  console.log('PASS RTSS page refresh: ' + test.name);
}

{
  let releaseOldLayout;
  const oldLayout = new Promise(resolve => { releaseOldLayout = resolve; });
  let reads = 0;
  const state = {
    ...rtssReadyPorts, rtssPageActive:true, rtssPageDisposed:false, getUiVisibilityState:()=>({visible:true}), overlayRevision: 1, refreshRevision: 0, backendRevision: 0, zoomRevision: 0, zoomSaving: false, bootTaskRevision: 0, bootTaskWriting: false, busy: {value:false}, errMsg: {value:''}, monOn: {value:true},
    overlay: {value:'W'}, rtssOn: {value:false}, tasks: {bootRtss:false}, zoomPct: {value:100},
    rtssRunning: async () => reads > 0,
    readBootRtssState: async () => reads > 1, readRtssZoom: async () => reads > 1 ? 3 : 5,
    readRtssMonitorState: async () => ++reads === 1 ? {layout:await oldLayout, visible:null} : {layout:'YeManOBS-JJ-1.ovl', visible:false},
  };
  const refresh = runInNewContext(refreshCode, state);
  const older = refresh();
  try {
    await refresh();
    assert.equal(state.overlay.value,'J');
    assert.equal(state.monOn.value,false);
  } finally { releaseOldLayout('YeManOBS-L-1.ovl'); await older; }
  assert.equal(state.overlay.value,'J','late layout cannot overwrite the newer selection');
  assert.equal(state.monOn.value,false);
  assert.equal(state.errMsg.value,'');
  assert.equal(state.rtssOn.value,true);
  assert.equal(state.tasks.bootRtss,true);
  assert.equal(state.zoomPct.value,60);
  console.log('PASS RTSS page refresh: older reply cannot overwrite a newer refresh');
}

for (const boundary of ['deactivation','hidden-window','busy-on-return','hidden-again-before-idle','shared-ready','republished-ready']) {
  const hooksStart = view.indexOf('onMounted(() => {\n  rtssPageActive = true;');
  const hooksEnd = view.indexOf('</script>', hooksStart);
  assert(hooksStart >= 0 && hooksEnd > hooksStart);
  const code = transformSync(view.slice(refreshStart, refreshEnd) + view.slice(hooksStart, hooksEnd) + '\nrefresh;', {loader:'ts'}).code;
  let deactivate, activate, mount, visibilityChanged, busyChanged, release, observePower, reads=0, visible=true;
  let power = {...rtssReadyPorts.getSharedPowerLifecycle(),publicationRevision:1};
  const pending = new Promise(resolve => { release=resolve; });
  const state = {
    ...rtssReadyPorts, rtssPageActive:true, rtssPageDisposed:false, overlayRevision:0, refreshRevision:0, backendRevision:0,
    zoomRevision:0, zoomSaving:false, bootTaskRevision:0, bootTaskWriting:false,
    busy:{value:false}, errMsg:{value:''}, monOn:{value:false}, rtssOn:{value:false}, overlay:{value:'W'}, zoomPct:{value:100}, tasks:{bootRtss:false},
    rtssRunning:async()=>{++reads;return true;}, readRtssMonitorState:async()=>({layout:'YeManOBS-JJ-1.ovl',visible:true}),
    readBootRtssState:()=>reads===1?pending:Promise.resolve(true), readRtssZoom:async()=>reads>1?3:5,
    onDeactivated(fn){deactivate=fn;}, onActivated(fn){activate=fn;}, onUnmounted(){}, cancelGameWatch(){}, cancelZoomRequest(){},
    onMounted(fn){mount=fn;}, window:{addEventListener(){}}, onRtssBack(){}, stopUiVisibility:null,
    watch(source, fn){assert.equal(source,state.busy);busyChanged=fn;},
    getUiVisibilityState:()=>({visible}), onUiVisibilityChange(fn){visibilityChanged=fn;fn({visible},'initial');return ()=>{};},
    getSharedPowerLifecycle:()=>power, onSharedPowerLifecycle(fn){observePower=fn;return ()=>{};},
  };
  const refresh = runInNewContext(code, state);
  mount();
  const old = refresh();
  if (boundary==='shared-ready'||boundary==='republished-ready') {
    try {
      if (boundary==='shared-ready') power = {known:true, scopeReadbackPending:true};
      observePower?.(power);
      if (boundary==='shared-ready') void refresh();
      assert.equal(reads,1,'neither blocked power nor a duplicate Ready starts another read');
      power = boundary==='shared-ready' ? {known:true, key:'1:0:0:1', publicationRevision:2} : {...power,publicationRevision:2};
      observePower?.(power);
      assert.equal(reads,2,'successor Ready must refresh even with no window visibility event');
      observePower?.(power);
      assert.equal(reads,2,'duplicate Ready must not reread RTSS');
      for (let i=0;i<10;i++) await Promise.resolve();
      assert.equal(state.overlay.value,'J');
      assert.equal(state.zoomPct.value,60);
    } finally { release(false); await old; }
    assert.equal(state.overlay.value,'J');
    assert.equal(state.zoomPct.value,60);
    console.log('PASS RTSS page refresh: '+boundary+' replaces a held read');
    continue;
  }
  if (boundary==='deactivation') deactivate();
  else {visible=false;visibilityChanged({visible},'window');}
  release(true);
  await old;
  assert.equal(state.rtssOn.value,false,boundary+' must retire the pending process sample');
  assert.equal(state.overlay.value,'W');
  assert.equal(state.tasks.bootRtss,false);
  await refresh();
  assert.equal(reads,1,'inactive refresh must not call the process reader');
  const busyOnReturn=boundary==='busy-on-return'||boundary==='hidden-again-before-idle';
  state.busy.value=busyOnReturn;
  if (boundary==='deactivation') activate();
  else {visible=true;visibilityChanged({visible},'window');}
  if (busyOnReturn) {
    assert.equal(reads,1,'return must not start a read while busy');
    activate(); // Both return signals may arrive before the old action settles.
    if (boundary==='hidden-again-before-idle') {visible=false;visibilityChanged({visible},'window');}
    state.busy.value=false;
    busyChanged?.(false);
    if (boundary==='hidden-again-before-idle') {
      assert.equal(reads,1,'a second hide must cancel the deferred refresh');
      visible=true;
      visibilityChanged({visible},'window');
    }
  }
  for (let i=0;i<10;i++) await Promise.resolve();
  assert.equal(reads,2);
  assert.equal(state.rtssOn.value,true);
  assert.equal(state.overlay.value,'J');
  assert.equal(state.tasks.bootRtss,true);
  console.log('PASS RTSS page refresh: '+boundary+' retires reads and return refreshes');
}

{
  const end = view.indexOf('async function onOverlay(', refreshEnd);
  const code = transformSync(view.slice(refreshEnd, end) + '\ntoggleRtssOn;', {loader:'ts'}).code;
  for (const outcome of ['late-success','late-error','current','held']) {
    let admitted = outcome !== 'held', accepted = 0, calls = 0, resolve, reject, ownerCheck, submittedPower;
    const permit = {current:()=>admitted};
    const power = {check:()=>{if(!admitted)throw Error('RTSS_OVERLAY_POWER_EXPIRED');}};
    const state = {
      busy:{value:false}, errMsg:{value:''}, rtssOn:{value:false}, backendRevision:0,
      rtssPageCurrent:()=>true, rtssRequestEpoch:1, cancelGameWatch(){},
      captureSharedPowerPublicationPermit:()=>admitted?permit:null,
      captureRtssOverlayPower:(_signal, original)=>{assert.equal(original,permit);return power;},
      toggleRtss:(enable, owner, requireNoGame, scope)=>{
        assert.equal(enable,true);++calls;ownerCheck=owner;submittedPower=scope;
        return new Promise((ok,fail)=>{resolve=ok;reject=fail;});
      },
    };
    const toggle = runInNewContext(code,state);
    const work = toggle(true,()=>{++accepted;});
    if (outcome === 'held') {
      resolve?.();await work;
      assert.equal(calls,0,'shared hold denies RTSS backend start');
    } else {
      assert.equal(calls,1);
      admitted = outcome === 'current';
      if(outcome==='late-error')reject(Error('synthetic start failure'));else resolve();
      await work;
      assert.equal(state.rtssOn.value,admitted,'only current RTSS start updates backend state');
      assert.equal(state.backendRevision,Number(admitted));
      assert.equal(accepted,Number(admitted));
      assert.equal(state.errMsg.value,'');
      assert.equal(await ownerCheck(),admitted);
      assert.equal(submittedPower,power);
    }
    assert.equal(state.busy.value,false);
  }
  console.log('PASS RTSS backend ON carries shared power through its final UI receipt');
}

for (const enable of [true,false]) {
  const backendActionsEnd = view.indexOf('async function onOverlay(', refreshEnd);
  assert(backendActionsEnd > refreshEnd);
  const code = transformSync(view.slice(refreshStart, backendActionsEnd) + '\n({refresh,toggleRtssOn});', { loader: 'ts' }).code;
  let releaseBoot;
  const bootRead = new Promise(resolve => { releaseBoot = resolve; });
  const request = {effectsStarted:false, power:{}};
  const state = {
    ...rtssReadyPorts, rtssPageActive:true, rtssPageDisposed:false, getUiVisibilityState:()=>({visible:true}), overlayRevision:1, refreshRevision:0, backendRevision:0, zoomRevision:0, zoomSaving:false, bootTaskRevision:0, bootTaskWriting:false,
    busy:{value:false}, errMsg:{value:''}, monOn:{value:false}, overlay:{value:'W'}, rtssOn:{value:!enable}, tasks:{bootRtss:false}, zoomPct:{value:100},
    rtssRunning:async () => !enable, readRtssMonitorState:async () => ({layout:'Empty.ovl',visible:false}), readBootRtssState:() => bootRead, readRtssZoom:async () => 3,
    rtssRequestEpoch:1, rtssPageCurrent:() => true, cancelGameWatch(){},
    captureSharedPowerPublicationPermit:()=>({current:()=>true}), captureRtssOverlayPower:()=>({}),
    beginRtssRequest(action,accepted){assert.equal(action,'stopRtss');return Object.assign(request,{accepted});},
    rtssRequestCurrent:() => true, guardGameRunning:async () => false, requireRtssNoGame(){}, rtssNoGameCurrent:() => true, finishRtssRequest(){},
    async toggleRtss(value){assert.equal(value,enable);},
  };
  const ports = runInNewContext(code, state);
  const pending = ports.refresh();
  let accepted = 0;
  try {
    await ports.toggleRtssOn(enable, () => ++accepted);
    assert.equal(accepted,1);
    assert.equal(state.rtssOn.value,enable);
  } finally { releaseBoot(true); await pending; }
  assert.equal(state.rtssOn.value,enable,'old process sample must not undo a confirmed backend action');
  assert.equal(state.tasks.bootRtss,true,'independent boot read may still publish');
  assert.equal(state.zoomPct.value,60,'independent zoom read may still publish');
  console.log('PASS RTSS page refresh: old process sample cannot undo confirmed '+(enable?'start':'stop'));
}

for (const duringSave of [false,true]) {
  const mode = duringSave ? 'saved' : 'live';
  const zoomStart = view.indexOf('let zoomTimer:');
  const zoomEnd = view.indexOf('async function toggleTaskSafe(', zoomStart);
  assert(zoomStart >= 0 && zoomEnd > zoomStart);
  const code = transformSync(view.slice(refreshStart, refreshEnd) + view.slice(zoomStart, zoomEnd) + '\n({refresh,onZoomCommit});', { loader: 'ts' }).code;
  let releaseRead, runWrite, writeDone;
  const oldZoom = new Promise(resolve => { releaseRead = resolve; });
  const written = new Promise(resolve => { writeDone = resolve; });
  const ratios = [];
  const state = {
    ...rtssReadyPorts, rtssPageActive:true, rtssPageDisposed:false, getUiVisibilityState:()=>({visible:true}), overlayRevision: 1, refreshRevision: 0, backendRevision: 0, zoomRevision: 0, zoomSaving: false, bootTaskRevision: 0, bootTaskWriting: false, busy: {value:false}, errMsg: {value:''}, monOn: {value:true},
    overlay: {value:'W'}, rtssOn: {value:false}, tasks: {bootRtss:false}, zoomPct: {value:100}, zoomHint: {value:''},
    rtssRunning: async () => true, readBootRtssState: async () => false, readRtssZoom: () => oldZoom,
    readRtssMonitorState: async () => ({layout:'YeManOBS-JJ-1.ovl', visible:true}),
    AbortController, captureRtssOverlayPower: () => ({check(){}}),
    window: {setTimeout(fn){runWrite=fn;return 1;}, clearTimeout(){}}, setTimeout(){},
    setRtssZoom: async ratio => { ratios.push(ratio); writeDone(); return {mode}; },
  };
  const ports = runInNewContext(code, state);
  let refresh = duringSave ? undefined : ports.refresh();
  ports.onZoomCommit(140);
  refresh ??= ports.refresh();
  runWrite();
  await written;
  releaseRead(5);
  await refresh;
  assert.deepEqual(ratios,[7]);
  assert.equal(state.zoomPct.value,140,'a read started before the commit must not undo the saved slider value');
  assert.equal(state.overlay.value,'J','unrelated monitor fields still refresh');
  if (mode === 'saved') assert.match(state.zoomHint.value,/已保存.*RTSS 启动后生效/);
  else assert.match(state.zoomHint.value,/已实时应用/);
  console.log('PASS RTSS page refresh: zoom read '+(duringSave?'during':'before')+' a commit cannot overwrite it');
}

{
  const mirrorStart = view.indexOf('async function onBootMirrorChanged(');
  const mirrorEnd = view.indexOf('onMounted(', mirrorStart);
  const toggleStart = view.indexOf('async function toggleTaskSafe(');
  const toggleEnd = view.indexOf('function resetAll(', toggleStart);
  const resetStart = view.indexOf('async function doReset(');
  const resetEnd = view.indexOf('const globalRefreshKey', resetStart);
  assert(mirrorStart >= 0 && mirrorEnd > mirrorStart && toggleStart >= 0 && toggleEnd > toggleStart &&
    resetStart >= 0 && resetEnd > resetStart);
  const code = transformSync(view.slice(refreshStart, refreshEnd) + view.slice(mirrorStart, mirrorEnd) +
    view.slice(toggleStart, toggleEnd) + view.slice(resetStart, resetEnd) +
    '\n({refresh,onBootMirrorChanged,toggleTaskSafe,doReset});', {loader:'ts'}).code;
  const makeState = () => ({
    ...rtssReadyPorts, rtssPageActive:true, rtssPageDisposed:false, getUiVisibilityState:()=>({visible:true}), overlayRevision: 0, refreshRevision: 0, backendRevision: 0, zoomRevision: 0, zoomSaving: false, bootTaskRevision: 0, bootTaskWriting: false,
    busy: {value:false}, errMsg: {value:''}, rtssOn: {value:false}, monOn: {value:false},
    overlay: {value:'W'}, tasks: {bootRtss:false}, zoomPct: {value:100},
    rtssRunning: async () => true, readRtssMonitorState: async () => ({layout:'', visible:false}),
    readRtssZoom: async () => 5, BOOT_RTSS_TASK:'rtss', toggleBootRtss: async () => true,
  });
  for (const [older, newer] of [['refresh','onBootMirrorChanged'], ['onBootMirrorChanged','refresh'],
    ['onBootMirrorChanged','onBootMirrorChanged'], ['refresh','toggleTaskSafe']]) {
    let release, reads=0;
    const pending = new Promise(resolve => { release=resolve; });
    const state = {...makeState(), readBootRtssState: () => ++reads === 1 ? pending : Promise.resolve(true)};
    const ports = runInNewContext(code, state);
    const first = ports[older]();
    try {
      await ports[newer]('rtss',true,'bootRtss');
      assert.equal(state.tasks.bootRtss,true);
    } finally { release(false); await first; }
    assert.equal(state.tasks.bootRtss,true,`${older} cannot overwrite ${newer}`);
    console.log(`PASS RTSS boot-task state: ${older} cannot overwrite ${newer}`);
  }
  for (const fails of [false, true]) {
    let settle, reads=0;
    const pending = new Promise((resolve, reject) => {
      settle = () => fails ? reject(Error('write failed')) : resolve(true);
    });
    const state = {...makeState(), toggleBootRtss: () => pending,
      readBootRtssState: async () => { ++reads; return fails; }};
    const ports = runInNewContext(code, state);
    const write = ports.toggleTaskSafe('rtss', true, 'bootRtss');
    try {
      await ports.onBootMirrorChanged();
      assert.equal(reads, 0);
    } finally { settle(); await write; }
    assert.equal(state.busy.value, false);
    assert.equal(state.tasks.bootRtss, !fails);
    if (fails) assert.match(state.errMsg.value, /write failed/);
    await ports.onBootMirrorChanged();
    assert.equal(reads, 1);
    assert.equal(state.tasks.bootRtss, fails);
    console.log(`PASS RTSS boot-task state: mirror reads resume after a ${fails?'failed':'successful'} write`);
  }
  {
    let release, finished=0;
    const pending = new Promise(resolve => { release=resolve; });
    const state = {...makeState(), rtssOn:{value:true}, tasks:{bootRtss:true}, readBootRtssState:()=>pending,
      guardGameRunning:async()=>false, requireRtssNoGame:()=>{}, rtssRequestCurrent:()=>true,
      toggleRtss:async()=>{}, setRtssLimit:async()=>true, saveFps:async()=>{},
      toggleBootRtss:async on=>{ assert.equal(on,false); return false; }, setOverlayLayout:async()=>{},
      confirmingReset:{value:false}, finishRtssRequest:()=>{ ++finished; }, nextTick:()=>{},
    };
    const ports = runInNewContext(code, state);
    const oldRefresh = ports.refresh();
    const oldRead = ports.onBootMirrorChanged();
    try {
      await ports.doReset({ action:'reset', reset:{approval:{}}, power:{} });
      assert.equal(state.errMsg.value, '');
      assert.equal(finished, 1);
      assert.equal(state.tasks.bootRtss, false);
      assert.equal(state.rtssOn.value, false);
    } finally { release(true); await Promise.all([oldRead,oldRefresh]); }
    assert.equal(state.tasks.bootRtss, false);
    assert.equal(state.rtssOn.value, false);
    console.log('PASS RTSS reset: delayed boot mirror and process reads cannot undo the confirmed reset');
  }
}

{
  const component = readFileSync(new URL('../src/components/RtssFrameLimit.vue', import.meta.url), 'utf8');
  const setup = component.slice(component.indexOf('\n') + 1, component.indexOf('</script>'));
  const code = transformSync(setup.replace(/^import .*\r?\n/gm, '') + '\n({pair,busy,error,commit});', {loader:'ts'}).code;
  const mount=[], unmount=[], readers=[], writes=[], applies=[];
  let power={known:true,key:'1:0:0:0',publicationRevision:1}, observePower, releaseSave;
  const initial={ac:{fps:0},dc:{fps:0}};
  const ports={
    ref:value=>({value}), frameRatePair:()=>initial, AbortController,
    onMounted:fn=>mount.push(fn), onActivated(){}, onDeactivated(){}, onUnmounted:fn=>unmount.push(fn),
    onFrameRatesChanged:()=>()=>{},
    getSharedPowerLifecycle:()=>power, sharedPowerOperationKey:state=>state?.key,
    onSharedPowerLifecycle(fn){observePower=fn;fn(power);return()=>{observePower=null;};},
    captureSharedPowerPublicationPermit(){
      const start=power;
      return start.key?{wire:{powerScope:[1,0,0],powerPublicationRevision:start.publicationRevision},current:()=>power===start}:null;
    },
    confirmSharedPowerPublication:async()=>true,
    loadGlobalFrameRates:(_read,current)=>new Promise(resolve=>readers.push({resolve,current})),
    saveGlobalFrameRate:(...args)=>{writes.push(args);return new Promise(resolve=>releaseSave=resolve);},
    applyIndependentFrameRates:async(...args)=>{applies.push(args);return true;},
  };
  const panel=runInNewContext(code,ports);
  const publish=value=>{power=value;observePower?.(value);};
  const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
  for(const fn of mount)fn();
  assert.equal(readers.length,1);
  publish({known:true,scopeReadbackPending:true});
  readers[0].resolve({ac:{fps:90},dc:{fps:60}});
  await flush();
  assert.equal(panel.pair.value.ac.fps,0,'a read retired by sleep cannot update the FPS panel');
  await panel.commit('ac',{fps:45});
  assert.equal(writes.length,0,'a denied edit must not reach settings');
  publish({known:true,key:'1:0:0:1',publicationRevision:2});
  assert.equal(readers.length,2);
  readers[1].resolve({ac:{fps:120},dc:{fps:60}});
  await flush();
  const oldEdit=panel.commit('ac',{fps:45});
  await flush();
  assert.equal(writes[0][2].powerPublicationRevision,2);
  publish({known:true,scopeReadbackPending:true});
  publish({known:true,key:'1:0:0:2',publicationRevision:3});
  assert.equal(panel.busy.value,false,'a new Ready is not held by the retired edit');
  assert.equal(readers.length,3);
  readers[2].resolve({ac:{fps:144},dc:{fps:60}});
  await flush();
  releaseSave({ac:{fps:45},dc:{fps:60}});
  await oldEdit;
  assert.equal(applies.length,0,'a late save cannot apply against successor Ready');
  assert.equal(panel.pair.value.ac.fps,144);
  assert.equal(readers.length,4,'a retired save can require a current disk readback');
  const currentEdit=panel.commit('ac',{fps:75});
  await flush();
  assert.equal(writes[1][2].powerPublicationRevision,3);
  await writes[1][2].confirm();
  readers[3].resolve({ac:{fps:45},dc:{fps:60}});
  releaseSave({ac:{fps:75},dc:{fps:60}});
  await currentEdit;
  assert.equal(applies.length,1,'a current save still reaches the existing RTSS owner');
  assert.equal(panel.pair.value.ac.fps,75);
  assert.equal(panel.busy.value,false);
  for(const fn of unmount)fn();
  console.log('PASS FPS panel: shared Ready retires old reads and edits');
}
