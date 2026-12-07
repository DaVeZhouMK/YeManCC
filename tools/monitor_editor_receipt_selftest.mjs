import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { build } from 'esbuild';

const [bundle] = (await build({ stdin: {
  contents: `export * as output from './src/bridge/monitorOutput'; export * as model from './src/bridge/monitorHudModel'; export { getSettingsRecoveryState } from './src/bridge/settingsRepository'; export { createRadialUtilityActions } from './src/radial/utilityActions'; export { createDesktopHudOwner } from './src/bridge/desktopHudOwner';`,
  resolveDir: process.cwd(), loader: 'ts',
}, bundle: true, write: false, platform: 'browser', format: 'cjs', alias: { '@': './src' },
define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' } })).outputFiles;
const defaults = JSON.parse(readFileSync('PowerControl/settings-defaults-v1.json', 'utf8'));
const path = 'Q:\\fixture\\yeman-settings.json';
const originalImage = 'data:image/webp;base64,AAA=';
const newImage = 'data:image/webp;base64,BBB=';

function open(desktop = false) {
  let state = structuredClone(defaults), receiver, writes = 0, reply = 'accept', didWrite;
  const initial = { output: 'ymcc', ...(desktop ? { enabled: true } : {}), ymccCarrier: 'desktop', ymccTemplate: 'B', ymccTemplateRevision: 20,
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
const flush = async () => { for (let i = 0; i < 100; ++i) await Promise.resolve(); };
async function desktop() {
  const f = open(true), frames = [];
  let now = 10000, listener, allowed = true;
  const identity = { id: 7, nonce: 'desktop-template-fixture' };
  const emit = (name, value) => listener(name, { ...identity, ...value });
  const owner = f.createDesktopHudOwner({
    externalClock: true, scope: 'global', target: () => null, nonce: () => identity.nonce, now: () => now,
    sample: () => ({ source: 'ymcc-uniform' }), acquire: () => () => {}, visibilityAllowed: () => allowed,
    setTimer: () => 1, clearTimer() {}, observe(cb) { listener = cb; return () => {}; },
    async invoke(cmd, args) {
      if (cmd === 'desktopHud.status') return { available: true, id: 0 };
      if (cmd === 'desktopHud.create') { emit('desktopHud.ready'); return identity; }
      if (cmd === 'desktopHud.frame') { frames.push(structuredClone(args.frame)); emit('desktopHud.painted', { seq: args.frame.seq }); return true; }
      if (cmd === 'desktopHud.close') return true;
      throw Error('Unexpected command ' + cmd);
    },
    templateChanged: f.output.saveMonitorHudTemplate,
    placementChanged: f.output.saveMonitorHudPlacement,
  });
  f.output.onMonitorOutputPreferencesChanged(value => owner.updateAppearance(value));
  assert.equal(await owner.available(), true);
  const preferences = f.model.selectableMonitorOutput(f.initial);
  assert.equal((await owner.setVisible(true, preferences)).confirmed, true);
  await flush();
  return { ...f, owner, frames, preferences, allow(value) { allowed = value; },
    gesture(patch = {}) { emit('desktopHud.template', { seq: frames.at(-1).seq, sourceTemplate: 'B', sourceRevision: 20, template: 'A', revision: 21, ...patch }); },
    drag(patch = {}) { emit('desktopHud.placement', { seq: frames.at(-1).seq, sourceTemplate: 'B', sourceRevision: 20, sourcePosition: 1,
      sourcePlacement: { dragLocked: false, dragRevision: 0 }, placement: { dragLocked: false, dragRevision: 11000, dragX: .1, dragY: .2 }, ...patch }); },
    async pulse() { now += 1000; owner.advance(); await flush(); return frames.at(-1); },
  };
}
{
  const h = await desktop();
  h.gesture(); h.gesture();
  h.owner.updateAppearance(structuredClone(h.preferences));
  assert.equal(h.frames[0].preferences.ymccTemplate, 'B');
  await flush();
  assert.equal(h.writes(), 1);
  assert.equal(h.frames.length, 1, 'saving must not add an IPC frame');
  const frame = await h.pulse();
  assert.equal(frame.templateReceipt, 21);
  assert.equal(frame.preferences.ymccTemplate, 'A');
  assert.equal(frame.preferences.ymcc.radius, 13);
  h.gesture({ seq: 1 });
  assert.equal((await h.pulse()).templateReceipt, undefined);
  assert.equal(h.writes(), 1);
  await h.owner.dispose();
  results.push('desktop switch waits for one guarded write, tolerates identical publication, and emits one receipt on the existing frame');
}
for (const patch of [{ id: 8 }, { nonce: 'another-window-nonce' }, { sourceRevision: 19 }, { seq: 0 }, { template: 'B' }]) {
  const h = await desktop();
  h.gesture(patch);
  assert.equal((await h.pulse()).templateReceipt, undefined);
  assert.equal(h.writes(), 0);
  await h.owner.dispose();
}
results.push('desktop rejects foreign window, old frame, stale revision and same-target switch');
{
  const h = await desktop();
  h.current().ymccTemplates.A.radius = 16;
  h.gesture(); await flush();
  const frame = await h.pulse();
  assert.equal(h.writes(), 0);
  assert.equal(frame.templateRejected, 21);
  assert.equal(frame.templateReceipt, undefined);
  assert.equal(frame.preferences.ymccTemplate, 'B');
  h.owner.updateAppearance(h.model.selectableMonitorOutput(h.current())); await h.pulse();
  h.gesture({ revision: 22 }); await flush();
  const next = await h.pulse();
  assert.equal(h.writes(), 1);
  assert.equal(next.templateReceipt, 22);
  assert.equal(next.preferences.ymcc.radius, 16);
  await h.owner.dispose();
  results.push('desktop same-revision inactive-bank conflict never switches; a fresh gesture uses the new bank');
}
for (const reply of ['conflict', 'wrong-bank', 'missing-edit']) {
  const h = await desktop();
  h.reply(reply); h.gesture(); await flush();
  const frame = await h.pulse();
  assert.equal(h.writes(), 1);
  assert.equal(frame.templateRejected, 21);
  assert.equal(frame.templateReceipt, undefined);
  assert.equal(frame.preferences.ymccTemplate, 'B');
  await h.owner.dispose();
  results.push(`desktop ${reply} never yields a feedback receipt`);
}
for (const retire of ['power', 'close', 'visibility']) {
  const h = await desktop();
  h.afterWrite(() => {
    if (retire === 'power') h.owner.reconcileVisibilityAfterPowerChange(false, true);
    else if (retire === 'visibility') h.allow(false);
    else void h.owner.dispose();
  });
  h.gesture(); await flush();
  assert.equal(h.writes(), 1);
  if (retire === 'power') h.owner.reconcileVisibilityAfterPowerChange(true, false);
  if (retire === 'visibility') h.allow(true);
  assert.equal((await h.pulse()).templateReceipt, undefined);
  await h.owner.dispose();
  results.push(`desktop ${retire} withdrawal after the write never replays feedback`);
}
{
  const h = await desktop();
  h.current().ymcc.opacity = .35; // Independent, not part of the positional preimage.
  h.drag();h.drag();
  assert.equal(h.frames[0].preferences.ymcc.dragX, undefined);
  await flush();
  assert.equal(h.writes(), 1);
  assert.equal(h.frames.length, 1);
  const placed = await h.pulse();
  assert.equal(placed.preferences.ymcc.dragX, .1);
  assert.equal(placed.preferences.ymcc.opacity, .35);
  assert.equal(placed.templateReceipt, undefined);
  h.gesture();await flush();
  const switched = await h.pulse();
  assert.equal(switched.templateReceipt, 21);
  assert.equal(switched.preferences.ymccTemplate, 'A');
  assert.equal(switched.preferences.ymcc.dragX, undefined);
  assert.equal(h.current().ymccTemplates.B.dragX, .1);
  assert.equal(h.writes(), 2);
  await h.owner.dispose();
  results.push('one placed receipt preserves unrelated edits, without a cue; later double tap still confirms and uses its own bank');
}
for(const field of ['dragX', 'dragLocked', 'position', 'output', 'reset', 'bank']) {
  const h = await desktop();
  if(field==='dragX') Object.assign(h.current().ymcc, {dragX:.6,dragY:.2});
  if(field==='dragLocked') h.current().ymcc.dragLocked=true;
  if(field==='position') h.current().ymcc.position=2;
  if(field==='output') h.current().enabled=false;
  if(field==='reset') h.current().ymccTemplateResets={B:23};
  if(field==='bank') Object.assign(h.current(), {ymccTemplate:'A',ymccTemplateRevision:23});
  h.drag();await flush();
  assert.equal(h.writes(), 0);
  assert.equal((await h.pulse()).preferences.ymcc.dragX, undefined);
  await h.owner.dispose();
  results.push(`desktop placement rejects competing ${field} without advancing the presented revision`);
}
for(const scenario of ['conflict', 'missing-edit', 'foreign', 'power']) {
  const h = await desktop();
  if(scenario==='power'){
    h.drag();h.owner.reconcileVisibilityAfterPowerChange(false,true);h.owner.reconcileVisibilityAfterPowerChange(true,false);
  }else if(scenario==='foreign') h.drag({id:8});
  else {h.reply(scenario);h.drag();}
  await flush();
  assert.equal(h.writes(), scenario==='power'||scenario==='foreign'?0:1);
  const packet=await h.pulse();
  assert.equal(packet.preferences.ymcc.dragX, undefined);
  assert.equal(packet.templateReceipt, undefined);
  await h.owner.dispose();
  results.push(`desktop placement ${scenario} never installs an optimistic frame or cue`);
}
console.log(JSON.stringify({ cases: results, storage: 'simulated settings IPC' }, null, 2));
