import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { build } from 'esbuild';

const [bundle] = (await build({ stdin: {
  contents: `export * as output from './src/bridge/monitorOutput'; export * as model from './src/bridge/monitorHudModel'; export { getSettingsRecoveryState } from './src/bridge/settingsRepository'; export { createRadialUtilityActions } from './src/radial/utilityActions';`,
  resolveDir: process.cwd(), loader: 'ts',
}, bundle: true, write: false, platform: 'browser', format: 'cjs', alias: { '@': './src' },
define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' } })).outputFiles;
const defaults = JSON.parse(readFileSync('PowerControl/settings-defaults-v1.json', 'utf8'));
const path = 'Q:\\fixture\\yeman-settings.json';
const originalImage = 'data:image/webp;base64,AAA=';
const newImage = 'data:image/webp;base64,BBB=';

function open() {
  let state = structuredClone(defaults), receiver, writes = 0, reply = 'accept', didWrite;
  const initial = { output: 'ymcc', ymccCarrier: 'desktop', ymccTemplate: 'B', ymccTemplateRevision: 20,
    ymcc: { underlayPreset: 'custom', underlay: 'custom', underlayImage: originalImage, radius: 7 },
    ymccTemplates: { A: { radius: 13 } } };
  state.rtss.monitorOutput = structuredClone(initial);
  const module = { exports: {} };
  const webview = {
    addEventListener(type, handler) { if (type === 'message') receiver = handler; },
    postMessage({ id, cmd, args }) {
      if (id == null) return;
      queueMicrotask(() => {
        try {
          let result;
          if (cmd === 'settings.location') result = { directory: 'Q:\\fixture', file: path, backup: path + '.bak' };
          else if (cmd === 'settings.read') result = { stamp: '1:1:123', unchanged: false, content: JSON.stringify(state) };
          else if (cmd === 'settings.monitorEditor.write') {
            assert.equal(args.path, path);
            assert.equal(args.guardBootMode, true, 'first-boot context must retain its original guard');
            assert.equal(args.expectedInputRevision, 0);
            ++writes;
            if (reply === 'legacy') throw Error('unknown command');
            if (reply === 'conflict') {
              state.rtss.monitorOutput.ymccTemplateRevision++;
              result = { ok: false, reason: 'monitor-editor-conflict', content: JSON.stringify(state) };
            } else {
              if (reply !== 'missing-edit') state = JSON.parse(args.content);
              if (reply === 'wrong-context') state.rtss.monitorOutput.ymccTemplateRevision++;
              if (reply === 'wrong-bank') state.rtss.monitorOutput.ymccTemplates.B.radius = 22;
              result = { ok: true, stamp: '1:1:999', content: JSON.stringify(state) };
              didWrite?.();
            }
          } else throw Error('unexpected command: ' + cmd);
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
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  });
  return { ...module.exports, initial, current: () => state.rtss.monitorOutput,
    writes: () => writes, reply: value => { reply = value; }, afterWrite: fn => { didWrite = fn; } };
}

const results = [];
const contextOf = (f, value = f.initial) => f.model.monitorEditorContext(f.model.selectableMonitorOutput(value));
const edit = (context, key, value) => ({ context, update: p => { p.ymcc[key] = value; }, matches: p => p.ymcc[key] === value });
{
  const f = open(), context = contextOf(f);
  f.current().ymcc.underlayImage = newImage;
  f.current().ymcc.layout = 'verticalLedger';
  f.current().ymcc.dataPreset = 'simple';
  const receipt = await f.output.saveMonitorEditorChanges(new Map([
    ['radius', edit(context, 'radius', 11)], ['gap', edit(context, 'gap', 5)],
  ]));
  assert.equal(f.writes(), 1);
  assert.equal(receipt.saved.ymcc.radius, 11);
  assert.equal(receipt.saved.ymcc.gap, 5);
  assert.equal(receipt.saved.ymcc.underlayImage, newImage, 'stale radius edit overwrote the newer import');
  assert.equal(receipt.saved.ymcc.underlayPreset, 'custom');
  assert.equal(receipt.saved.ymcc.layout, 'verticalLedger');
  assert.equal(receipt.saved.ymcc.dataPreset, 'simple');
  assert.equal(f.current().ymccTemplates.B.underlayImage, newImage);
  assert.equal(f.current().ymccTemplates.A.radius, 13);
  results.push('batched fields preserve newer image, mode, layout, data preset and the inactive template');
}
for (const kind of ['template', 'reset', 'output', 'field-preset']) {
  const f = open(), context = contextOf(f);
  const change = edit(context, 'radius', 12);
  if (kind === 'template') f.current().ymccTemplateRevision++;
  if (kind === 'reset') f.current().ymccTemplateResets = { B: 21 };
  if (kind === 'output') f.current().output = 'rtss';
  if (kind === 'field-preset') change.admit = p => p.ymcc.dataPreset === 'complete';
  await assert.rejects(f.output.saveMonitorEditorChanges(new Map([['radius', change]])), /已更改/);
  assert.equal(f.writes(), 0);
  results.push(`${kind} conflict rejects before write`);
}
{
  const f = open(), context = contextOf(f);
  f.current().ymcc.underlayImage = newImage;
  f.current().ymccTemplates.A.radius = 16;
  const receipt = await f.output.saveMonitorEditorChanges(new Map([['template', {
    context, matches: p => p.ymccTemplate === 'A', update: p => Object.assign(p, f.model.switchMonitorHudTemplate(p, 'A')),
  }]]));
  assert.equal(receipt.saved.ymcc.radius, 16);
  assert.equal(receipt.saved.ymccTemplates.B.underlayImage, newImage);
  let revision;
  const reset = await f.output.saveMonitorEditorChanges(new Map([['reset', {
    context: contextOf(f, receipt.saved), matches: p => revision !== undefined && p.ymccTemplateResets?.A === revision,
    update: p => { Object.assign(p, f.model.resetMonitorHudTemplate(p)); revision = p.ymccTemplateResets.A; },
  }]]));
  assert.equal(reset.saved.ymcc.radius, 10);
  assert.equal(reset.saved.ymccTemplates.B.underlayImage, newImage);
  assert.equal(f.writes(), 2);
  results.push('template switch and reset use the latest bank and preserve the other bank');
}
{
  const f = open(), context = contextOf(f);
  let published = 0;
  f.output.onMonitorOutputPreferencesChanged(() => { ++published; });
  const receipt = await f.output.saveMonitorEditorChanges(new Map([['radius', edit(context, 'radius', 7)]]));
  assert.equal(receipt.changed.size, 0);
  assert.equal(f.writes(), 0);
  f.reply('missing-edit');
  await assert.rejects(f.output.saveMonitorEditorChanges(new Map([['radius', edit(context, 'radius', 12)]])));
  assert.equal(f.writes(), 1);
  assert.equal(published, 0);
  results.push('unchanged and bad receipts do not publish');
}
for (const mode of ['conflict', 'legacy', 'wrong-context']) {
  const f = open(), context = contextOf(f);
  let published = 0;
  f.output.onMonitorOutputPreferencesChanged(() => { ++published; });
  f.reply(mode);
  await assert.rejects(f.output.saveMonitorEditorChanges(new Map([['radius', edit(context, 'radius', 12)]])),
    mode === 'conflict' ? /已在别处更改/ : mode === 'legacy' ? /unknown command/ : /回读不一致/);
  assert.equal(f.writes(), 1);
  assert.equal(published, 0);
  if (mode === 'conflict') assert.equal(f.getSettingsRecoveryState().status, 'ready');
  results.push(`${mode} reply cannot publish editor intent or fall back`);
}
{
  const f = open(), context = f.model.monitorHudChoiceContext(f.model.selectableMonitorOutput(f.initial));
  f.reply('conflict');
  let published = false;
  f.output.onMonitorOutputPreferencesChanged(() => { published = true; });
  await assert.rejects(f.output.saveMonitorHudChoice(context, { key: 'layout', value: 'verticalLedger' }), /已在别处更改/);
  assert.equal(f.writes(), 1);
  assert.equal(published, false);
  results.push('discrete dropdown rejects the same late lock conflict');
}
function radial() {
  const f = open();
  let revision = 0, admitted = true, publications = 0;
  f.output.onMonitorOutputPreferencesChanged(() => { ++publications; });
  const actions = f.createRadialUtilityActions({ alive: () => true, now: () => 21, nextRevision: () => String(++revision),
    power: async () => ({ generation: 8, phase: 'ready', inputReady: true }),
    monitor: { read: f.output.readMonitorOutputPreferences, save: f.output.saveMonitorHudTemplate, busy: () => false } });
  const choose = async choice => actions.apply('monitor.templates', {
    choice, sourceRevision: (await actions.read('monitor.templates')).sourceRevision,
  }, { generation: 8, checkpoint() {}, checkAdmission() { if (!admitted) throw Error('POWER_RETIRED'); } });
  return { ...f, choose, publications: () => publications, retire: () => { admitted = false; } };
}
{
  const f = radial();
  assert.equal((await f.choose('B')).feedbackProof, undefined);
  assert.equal(f.writes(), 0);
  const result = await f.choose('A');
  assert.equal(result.saved, true);
  assert.equal(result.applied, false);
  assert.equal(result.feedbackProof, 'monitor-template-saved');
  assert.equal(f.current().ymcc.radius, 13);
  assert.equal(f.current().ymccTemplates.B.radius, 7);
  assert.equal(f.writes(), 1);
  assert.equal(f.publications(), 1);
  assert.equal((await f.choose('A')).feedbackProof, undefined);
  assert.equal(f.writes(), 1);
  results.push('wheel confirms once only after a real template change and matching IPC receipt');
}
for (const reply of ['conflict', 'legacy', 'wrong-bank', 'missing-edit']) {
  const f = radial();
  f.reply(reply);
  await assert.rejects(f.choose('A'), reply === 'conflict' ? /已在别处更改/ : reply === 'legacy' ? /unknown command/ : /回读不一致/);
  assert.equal(f.writes(), 1);
  assert.equal(f.publications(), 0);
  results.push(`wheel ${reply} produces no preference publication, confirmation or fallback write`);
}
{
  const f = radial();
  f.afterWrite(f.retire);
  await assert.rejects(f.choose('A'), /POWER_RETIRED/);
  assert.equal(f.writes(), 1);
  assert.equal(f.current().ymccTemplate, 'A');
  results.push('wheel suppresses the confirmation after an actual commit if the original input is retired');
}
{
  const f = radial();
  assert.equal(await f.output.saveMonitorHudTemplate('B', 21, () => true), undefined);
  assert.equal(await f.output.saveMonitorHudTemplate('A', 20, () => true), undefined);
  assert.equal(f.writes(), 0);
  assert.equal(f.publications(), 0);
  results.push('write queue itself refuses unchanged and obsolete wheel template intents without IPC');
}
console.log(JSON.stringify({ cases: results, storage: 'simulated settings IPC' }, null, 2));
