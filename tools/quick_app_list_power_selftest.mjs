import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { build } from 'esbuild';

const [bundle] = (await build({ stdin: {
  contents: `export { captureQuickAppListPower, saveQuickAppList, loadSettings, QuickAppListChanged } from './src/bridge/settingsRepository';`,
  resolveDir: process.cwd(), loader: 'ts',
}, bundle: true, write: false, platform: 'browser', format: 'cjs', alias: { '@': './src' },
define: { 'import.meta.env.DEV': 'false' }, plugins: [{ name: 'native-power-port', setup(b) {
  b.onResolve({ filter: /powerLifecycleState$/ }, a => a.importer.endsWith('settingsRepository.ts') ? { path: 'power', namespace: 'fixture' } : null);
  b.onLoad({ filter: /^power$/, namespace: 'fixture' }, () => ({ contents: `
    export const getSharedPowerLifecycle = () => globalThis.fixturePower();
    export const sharedPowerWriteScope = p => p.scope;
    export const sharedPowerOperationKey = p => p.scope.join(':');
  ` }));
} }] })).outputFiles;
const defaults = JSON.parse(readFileSync('PowerControl/settings-defaults-v1.json', 'utf8'));
const baseline = JSON.parse(readFileSync('PowerControl/settings-baseline.json', 'utf8'));
const path = 'G:\\fixture\\yeman-settings.json';
const original = [{ name: 'Original', path: 'G:\\fixture\\original.exe' }];
const next = [{ ...original[0], name: 'Renamed' }];

function fixture(outcome, onWrite) {
  const state = structuredClone(defaults);
  state[baseline.stampKey] = { id: baseline.id, revision: baseline.revision, legacyImported: true };
  state.quickApps.apps = structuredClone(original);
  let receiver, sequence = 9, publicationRevision = 10;
  const writes = [], reads = [];
  const republish = () => { ++publicationRevision; };
  const retire = () => { ++sequence; republish(); };
  const module = { exports: {} };
  const webview = {
    addEventListener(type, handler) { if (type === 'message') receiver = handler; },
    postMessage({ id, cmd, args }) {
      if (id == null) return;
      queueMicrotask(() => {
        try {
          let result;
          if (cmd === 'settings.location') result = { directory: 'G:\\fixture', file: path, backup: path + '.bak' };
          else if (cmd === 'settings.read') result = { stamp: '1:1:123', unchanged: false, content: JSON.stringify(state) };
          else if (cmd === 'fs.exists' && args.path === path) {
            result = true;
            if (outcome === 'retired-during-metadata') republish();
          } else if (cmd === 'fs.readTextFile' && args.path === path) {
            reads.push(JSON.parse(JSON.stringify(args)));
            result = JSON.stringify(state);
          }
          else if (cmd === 'settings.quickApps.write') {
            writes.push(JSON.parse(JSON.stringify(args)));
            if (outcome === 'rejected' || outcome === 'conflict') result = { ok: false, content: '', reason: outcome === 'conflict' ? 'quick-app-list-conflict' : 'settings-power-superseded' };
            else {
              state.quickApps.apps = JSON.parse(args.content).quickApps.apps;
              if (outcome === 'late-receipt') retire();
              if (outcome === 'same-tuple-late-receipt') republish();
              result = { ok: true, content: JSON.stringify(state), stamp: '1:1:124' };
            }
            onWrite?.();
          } else throw Error(`Unexpected IPC: ${cmd}`);
          receiver({ data: { id, result } });
        } catch (error) { receiver({ data: { id, error: error.message } }); }
      });
    },
  };
  vm.runInNewContext(bundle.text, { module, exports: module.exports, console, clearTimeout, queueMicrotask,
    setTimeout: (...args) => setTimeout(...args).unref(), setInterval: (...args) => setInterval(...args).unref(), clearInterval,
    structuredClone, TextEncoder, TextDecoder, AbortController, DOMException,
    navigator: { userAgent: 'fixture' }, document: { visibilityState: 'hidden', addEventListener() {} },
    localStorage: { getItem: () => null, removeItem() {} },
    window: { chrome: { webview }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
    fixturePower: () => ({ known: true, publicationRevision, scope: [4, 6, sequence] }),
  });
  return { ...module.exports, writes, reads, retire, republish, state };
}

for (const outcome of ['retired-before-queue', 'same-tuple-before-queue', 'retired-during-metadata', 'rejected', 'conflict', 'late-receipt', 'same-tuple-late-receipt', 'closed-page', 'current']) {
  let page = true;
  const f = fixture(outcome, () => { if (outcome === 'closed-page') page = false; });
  const power = f.captureQuickAppListPower();
  const saving = f.saveQuickAppList(original, next, power, () => page);
  if (outcome === 'retired-before-queue') f.retire();
  if (outcome === 'same-tuple-before-queue') f.republish();
  if (outcome === 'conflict') await assert.rejects(saving, f.QuickAppListChanged);
  else assert.equal(await saving, outcome === 'current');
  const retiredBeforeRead = outcome.endsWith('-before-queue') || outcome === 'retired-during-metadata';
  assert.equal(f.writes.length, retiredBeforeRead ? 0 : 1);
  assert.equal(f.reads.length, retiredBeforeRead ? 0 : 1);
  if (f.reads.length) {
    assert.deepEqual(f.reads[0].powerScope, [4, 6, 9]);
    assert.equal(f.reads[0].powerPublicationRevision, 10);
  }
  if (f.writes.length) {
    assert.deepEqual(f.writes[0].powerScope, [4, 6, 9]);
    assert.equal(f.writes[0].powerPublicationRevision, 10);
    assert.deepEqual(f.writes[0].baseline.quickApps.apps, original);
  }
  const committed = ['current', 'late-receipt', 'same-tuple-late-receipt', 'closed-page'].includes(outcome);
  assert.deepEqual(f.state.quickApps.apps, committed ? next : original);
  if (outcome === 'late-receipt') assert.equal((await f.loadSettings()).quickApps.apps[0].name, 'Renamed');
  console.log(`PASS ${outcome}`);
}
