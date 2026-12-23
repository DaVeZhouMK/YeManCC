import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build, transformSync } from 'esbuild';

const repoRoot = new URL('../', import.meta.url);

const [bundle] = (await build({ absWorkingDir: fileURLToPath(repoRoot), stdin: {
  contents: `export * as power from './src/bridge/powerLifecycleState'; export * as output from './src/bridge/monitorOutput'; export * as model from './src/bridge/monitorHudModel'; export { getSettingsRecoveryState, updateMonitorEditorWithReceipt, readPersistedMonitorOutput } from './src/bridge/settingsRepository'; export { createRadialUtilityActions } from './src/radial/utilityActions'; export { createDesktopHudOwner } from './src/bridge/desktopHudOwner'; export { createSavedMonitorOutputRecovery } from './src/bridge/deckyMonitorActions';`,
  resolveDir: fileURLToPath(repoRoot), loader: 'ts',
}, bundle: true, write: false, platform: 'browser', format: 'cjs', alias: { '@': './src' },
define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' } })).outputFiles;
const defaults = JSON.parse(readFileSync(new URL('PowerControl/settings-defaults-v1.json', repoRoot), 'utf8'));
const baseline = JSON.parse(readFileSync(new URL('PowerControl/settings-baseline.json', repoRoot), 'utf8'));
const path = 'Q:\\fixture\\yeman-settings.json';
const originalImage = 'data:image/webp;base64,AAA=';
const newImage = 'data:image/webp;base64,BBB=';

function open(desktop = false, scoped = false) {
  let state = structuredClone(defaults), receiver, writes = 0, reply = 'accept', didWrite, lastWrite;
  if (scoped) state[baseline.stampKey] = { id: baseline.id, revision: baseline.revision, legacyImported: true };
  const initial = { output: 'ymcc', ...(desktop ? { enabled: true } : {}), ymccCarrier: 'desktop', ymccTemplate: 'B', ymccTemplateRevision: 20,
    ymcc: { underlayPreset: 'custom', underlay: 'custom', underlayImage: originalImage, radius: 7 },
    ymccTemplates: { A: { radius: 13 } } };
  state.rtss.monitorOutput = structuredClone(initial);
  const module = { exports: {} };
  let powerFact = { phase: 'ready', known: true, generation: 8, suspendSerial: 3,
    observedNotificationSequence: 4, publicationRevision: 12, hardwareWritesAllowed: true, notificationPending: false };
  const webview = {
    addEventListener(type, handler) { if (type === 'message') receiver = handler; },
    postMessage({ id, cmd, args }) {
      if (id == null) return;
      queueMicrotask(() => {
        try {
          let result;
          if (cmd === 'settings.location') result = { directory: 'Q:\\fixture', file: path, backup: path + '.bak' };
          else if (cmd === 'power.lifecycle') result = structuredClone(powerFact);
          else if (cmd === 'settings.read') result = { stamp: '1:1:123', unchanged: false, content: JSON.stringify(state) };
          else if (scoped && cmd === 'fs.exists' && args.path === path) result = true;
          else if (scoped && cmd === 'fs.readTextFile' && args.path === path) result = JSON.stringify(state);
          else if (cmd === 'settings.monitorUnderlay.write') {
            assert.equal(args.path, path);
            assert.equal(args.baseline.rtss.monitorOutput.ymcc.underlayImage, originalImage);
            lastWrite = args;
            ++writes;
            if (reply === 'power-retired') result = { ok: false, reason: 'settings-power-superseded', content: '' };
            else if (reply === 'image-conflict') {
              state.rtss.monitorOutput.ymcc.underlayImage = 'data:image/webp;base64,CCC=';
              result = { ok: false, reason: 'monitor-underlay-conflict', content: JSON.stringify(state) };
              didWrite?.();
            } else {
              state = JSON.parse(args.content);
              result = { ok: true, stamp: '1:1:999', content: JSON.stringify(state) };
              didWrite?.();
            }
          } else if (scoped && cmd === 'settings.write') {
            assert.equal(args.path, path);
            lastWrite = args;
            ++writes;
            if (reply === 'power-retired') result = { ok: false, reason: 'settings-power-superseded', content: '' };
            else {
              state = JSON.parse(args.content);
              result = { ok: true, stamp: '1:1:999', content: JSON.stringify(state) };
              didWrite?.();
            }
          } else if (cmd === 'settings.monitorEditor.write') {
            assert.equal(args.path, path);
            assert.equal(args.guardBootMode, true, 'first-boot context must retain its original guard');
            assert.equal(args.expectedInputRevision, 0);
            lastWrite = args;
            ++writes;
            if (reply === 'legacy') throw Error('unknown command');
            if (reply === 'power-retired') {
              result = { ok: false, reason: 'settings-power-superseded', content: '' };
            } else if (reply === 'conflict') {
              state.rtss.monitorOutput.ymccTemplateRevision++;
              result = { ok: false, reason: 'monitor-editor-conflict', content: JSON.stringify(state) };
              didWrite?.();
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
  return { ...module.exports, initial, current: () => state.rtss.monitorOutput, settings: () => state,
    setPowerFact: patch => { powerFact = { ...powerFact, ...patch }; }, writes: () => writes, lastWrite: () => lastWrite, reply: value => { reply = value; }, afterWrite: fn => { didWrite = fn; } };
}

const results = [];
{
  const f = open(false,true);
  for (const bank of ['A','B']) for (const locked of [false,true]) for (const timing of ['always','game-running','game-focused']) {
    const raw = { ymccTemplate:bank, ymccVisibility:timing, ymcc:{ dragLocked:locked,visibility:'always' },
      ymccTemplates:{ [bank]:{ font:'mono',scale:1.25,dragLocked:!locked } } };
    const before = structuredClone(raw);
    for (const normalize of [f.model.normalizeMonitorOutput,f.model.normalizeHudDisplayPreferences]) {
      const y = normalize(raw).ymcc;
      assert.deepEqual([y.dragLocked,y.visibility,y.font,y.scale],[locked,timing,'mono',1.25]);
      const explicit = normalize({...raw,ymcc:{...raw.ymcc,scale:.85}}).ymcc;
      assert.equal(explicit.scale,.85);
      assert.notEqual(explicit.font,'mono','a real flat appearance remains authoritative');
    }
    assert.deepEqual(raw,before);
  }
  results.push('shared timing and explicit drag lock preserve active bank styling without mutating either template');
}
for (const edge of ['current', 'native-suspended', 'new-ready', 'same-scope-new-publication']) {
  const f = open(true, true);
  f.current().gamepadStatusEnabled = true;
  const stop = f.power.onSharedPowerLifecycle(() => {});
  let publications = 0;
  const unsubscribe = f.output.onMonitorOutputPreferencesChanged(() => { ++publications; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const permit = f.power.captureSharedPowerPublicationPermit();
    assert(permit?.current());
    const position = { x: 0.25, y: 0.75, revision: 1 };
    f.afterWrite(() => {
      if (edge === 'native-suspended') f.setPowerFact({ phase: 'suspended', hardwareWritesAllowed: false,
        observedNotificationSequence: 5, publicationRevision: 13 });
      if (edge === 'same-scope-new-publication') f.setPowerFact({ publicationRevision: 13 });
      if (edge === 'new-ready') f.setPowerFact({ generation: 9, suspendSerial: 4,
        observedNotificationSequence: 6, publicationRevision: 14 });
      assert(permit.current(), 'the frontend has received no power notification');
    });
    const saving = f.output.saveMonitorGamepadStatusPlacement(position, 0, permit.current, permit.wire);
    if (edge === 'current') await saving;
    else await assert.rejects(saving, /MONITOR_GAMEPAD_PLACEMENT_CONTEXT_CHANGED/);
    assert.equal(f.writes(), 1);
    assert.deepEqual(f.lastWrite().powerScope, permit.wire.powerScope);
    assert.equal(f.lastWrite().powerPublicationRevision, permit.wire.powerPublicationRevision);
    assert.deepEqual(f.current().gamepadStatusPosition, position);
    assert.equal(publications, edge === 'current' ? 1 : 0);
    results.push(`gamepad position ${edge}: preserve the committed drag and fence its publication`);
  } finally { unsubscribe(); stop(); }
}
for (const edge of ['current', 'native-suspended', 'new-ready']) {
  const f = open(true, true);
  const stop = f.power.onSharedPowerLifecycle(() => {});
  let finish, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const detach = f.output.registerYmccHudOutputAdapter({
    available: async () => true,
    visible: async () => true,
    async setVisible(show) {
      if (!show) return { confirmed: true };
      await new Promise(resolve => { finish = resolve; entered(); });
      return { confirmed: true };
    },
  });
  let publications = 0;
  const unsubscribe = f.output.onMonitorOutputApplied(() => { ++publications; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const permit = f.power.captureSharedPowerPublicationPermit();
    assert(permit?.current());
    const prefs = f.model.normalizeMonitorOutput(f.initial);
    const applying = f.output.monitorOutputCoordinator.applyScoped(prefs, permit, () => true);
    await Promise.race([started, applying.then(() => assert.fail('carrier was never entered'))]);
    if (edge === 'native-suspended') f.setPowerFact({ phase: 'suspended', hardwareWritesAllowed: false,
      observedNotificationSequence: 5, publicationRevision: 13 });
    if (edge === 'new-ready') f.setPowerFact({ generation: 9, suspendSerial: 4,
      observedNotificationSequence: 6, publicationRevision: 14 });
    assert(permit.current(), 'the frontend has received no notification');
    finish();
    if (edge === 'current') assert.equal((await applying).ok, true);
    else await assert.rejects(applying, /MONITOR_OUTPUT_REQUEST_EXPIRED/);
    assert.equal(publications, edge === 'current' ? 1 : 0);
    results.push(`output ${edge}: final carrier receipt requires the original Native Ready`);
  } finally { unsubscribe(); detach(); stop(); }
}
for (const timing of ['game-running','game-focused','always']) {
  const f=open(false,true);
  delete f.settings().rtss.monitorOutput;
  const prefs={output:'ymcc',enabled:false,ymccVisibility:timing,ymccTemplate:'A',ymcc:{visibility:timing,scale:1.3},
    ymccTemplates:{A:{scale:1.3},B:{scale:.7}}};
  const saved={schema:1,revision:4,current:'steam',boot:'steam',global:{monitor:{preferences:prefs}},
    scenes:{steam:{overrides:{monitor:{preferences:{ymccTemplate:'B',ymcc:{visibility:'always'}}}}}}};
  f.settings().extensions.bootModes=structuredClone(saved);
  const before=await f.output.readMonitorOutputPreferences();
  assert.equal(before.ymcc.visibility,timing,'first render used the wrong timing');
  assert.equal(f.writes(),0);
  const result=await f.output.updateMonitorOutputEnabled('show',{
    powerScope:[8,3,4],powerPublicationRevision:12,check(){},confirm:async()=>{}
  });
  assert.equal(result.ymcc.visibility,timing,'shortcut applied the wrong shared timing');
  assert.equal(f.model.normalizeMonitorOutput(f.current()).ymcc.visibility,timing);
  assert.equal(f.writes(),1);
  saved.global.monitor.preferences.enabled=true;
  saved.revision++;
  assert.deepEqual(f.settings().extensions.bootModes,saved);
  results.push('monitor shortcut recovers shared timing from a saved global '+timing);
}
for (const boundary of ['none', 'before-submit', 'native-reject', 'after-commit']) {
  const f = open(false, true);
  let publications = 0, confirms = 0, current = true;
  f.output.onMonitorOutputPreferencesChanged(() => ++publications);
  const check = () => { if (!current) throw Error('SHORTCUT_POWER_CHANGED'); };
  const scoped = { powerScope: [8, 3, 4], powerPublicationRevision: 12, check,
    confirm: async () => { if (++confirms === 1 && boundary === 'before-submit') current = false; check(); } };
  if (boundary === 'native-reject') f.reply('power-retired');
  if (boundary === 'after-commit') f.afterWrite(() => { current = false; });
  const receipts = [];
  const result = f.output.updateMonitorOutputEnabled('show', scoped, value => receipts.push(value));
  if (boundary === 'none') assert.equal((await result).enabled, true);
  else await assert.rejects(result, boundary === 'native-reject' ? /电源状态已变化/ : /SHORTCUT_POWER_CHANGED/);
  const committed = boundary === 'none' || boundary === 'after-commit';
  assert.equal(f.current().enabled === true, committed);
  assert.deepEqual(receipts.map(value => value.enabled), committed ? [true] : []);
  assert.equal(f.current().ymccTemplate, 'B');
  assert.equal(f.current().ymcc.radius, 7);
  assert.equal(publications, boundary === 'none' ? 1 : 0);
  assert.equal(f.writes(), boundary === 'before-submit' ? 0 : 1);
  if (f.writes()) {
    assert.deepEqual(Array.from(f.lastWrite().powerScope), [8, 3, 4]);
    assert.equal(f.lastWrite().powerPublicationRevision, 12);
  }
  results.push(`monitor toggle publication boundary: ${boundary}`);
}
{
  const source = readFileSync(new URL('src/bridge/controllerShortcutRuntime.ts', repoRoot), 'utf8');
  const readStart = source.indexOf('read: permit => {', source.indexOf('const monitorRecovery ='));
  const readEnd = source.indexOf('capturePower:', readStart);
  assert(readStart >= 0 && readEnd > readStart);
  const readCode = transformSync(`({${source.slice(readStart,readEnd)}}).read;`, {loader:'ts'}).code;
  const shortcutReader = f => vm.runInNewContext(readCode, {
    readPersistedMonitorOutput:f.readPersistedMonitorOutput,selectableMonitorOutput:f.model.selectableMonitorOutput,
  });
  for (const timing of ['game-running','game-focused','always']) {
    const f=open(false,true), read=shortcutReader(f);
    const permit={wire:{powerScope:[8,3,4],powerPublicationRevision:12},current:()=>true};
    const old={ymccTemplate:'B',ymccTemplateRevision:19,ymcc:{visibility:'always'},
      ymccTemplates:{A:{visibility:'always'},B:{visibility:'always'}}};
    const switched={ymccTemplate:'A',ymccTemplateRevision:20,ymcc:{visibility:'always'},
      ymccTemplates:{A:{visibility:'always'},B:{visibility:'game-running'}}};
    f.settings().rtss.monitorOutput=structuredClone(switched);
    const modes=f.settings().extensions.bootModes={schema:1,global:{monitor:{preferences:structuredClone(switched)}},
      activeSnapshot:{monitor:{preferences:old}}};
    if(timing==='game-focused'){
      delete f.current().ymcc.visibility;
      modes.global.monitor.preferences.ymccVisibility=timing;
    }
    if(timing==='always')f.current().ymccVisibility=timing;
    const before=structuredClone(f.settings());
    const prefs=await read(permit);
    assert.equal(prefs.ymccVisibility,timing);assert.equal(prefs.ymcc.visibility,timing);
    await assert.rejects(read({...permit,current:()=>false}),/SHORTCUT_POWER_CHANGED/);
    assert.equal(f.writes(),0);assert.deepEqual(f.settings(),before);
    results.push('shortcut scoped recovery reads shared HUD timing: '+timing);
  }
  const start = source.indexOf("'monitor.toggle':");
  const end = source.indexOf("'display.frameRateControl':", start);
  assert(start >= 0 && end > start);
  const actionCode = transformSync(`({${source.slice(start,end)}})['monitor.toggle'];`, {loader:'ts'}).code;
  for (const superseded of [false,true]) {
    const f = open(false,true);
    let current = true, wake = false, watcher, applications = 0;
    const oldPermit = {wire:{powerScope:[8,3,4],powerPublicationRevision:12},current:()=>current};
    const nextPermit = {wire:{powerScope:[8,4,6],powerPublicationRevision:14},current:()=>wake};
    const check = () => { if (!current) throw Error('SHORTCUT_POWER_CHANGED'); };
    const recovery = f.createSavedMonitorOutputRecovery({
      allowed:()=>true, scope:()=>wake?'ready':null, capturePower:()=>wake?nextPermit:null,
      observePower:listener=>{watcher=listener;return ()=>{watcher=undefined;};},
      observePreferences:()=>()=>{}, read:shortcutReader(f),
      apply:async(value,permit,admit)=>{
        assert.equal(permit,nextPermit);assert(admit());assert.equal(value.enabled,true);++applications;
      },
    });
    const action = vm.runInNewContext(actionCode, {
      ended:false, monitorRecovery:recovery,
      exactPublication:()=>({permit:oldPermit,check,confirm:async()=>check()}),
      locked:(_context,run)=>run({}), updateMonitorOutputEnabled:f.output.updateMonitorOutputEnabled,
      monitorOutputCoordinator:{applyScoped(){assert.fail('retired shortcut must leave application to Ready');}},
    });
    f.afterWrite(()=>{current=false;});
    await assert.rejects(action({operation:'show'},{}),/SHORTCUT_POWER_CHANGED/);
    assert.equal(f.writes(),1);assert.equal(f.current().enabled,true);assert(watcher);
    assert.equal(applications,0);
    if(superseded)f.current().ymcc.radius=22;
    wake=true;watcher({});
    for(let i=0;i<20;i++)await Promise.resolve();
    assert.equal(applications,superseded?0:1);
    assert.equal(f.writes(),1);
    assert.equal(watcher,undefined);
    results.push(`shortcut action resumes verified monitor commit, superseded=${superseded}`);
  }
}
{
  const f = open(false, true);
  const selected = f.model.selectableMonitorOutput(f.current());
  let ready = false;
  const listeners = new Set(), applied = [];
  const permit = {current:()=>ready};
  const owner = label => f.createSavedMonitorOutputRecovery({
    allowed:()=>true, scope:()=>ready?'ready':null, capturePower:()=>ready?permit:null,
    observePower:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},
    observePreferences:()=>()=>{}, read:async()=>selected,
    apply:async(_value,_permit,current)=>{if(current())applied.push(label);},
  });
  const older = owner('older'), newer = owner('newer');
  const oldCommit = older.acceptCommit();
  oldCommit.continueSaved(selected);
  const newCommit = newer.acceptCommit();
  newCommit.continueSaved(selected);
  oldCommit.continueSaved(selected); // Late settlement of the older entry.
  older.stop(); // Stopping the older entry must leave the newer owner live.
  ready=true;
  for(const notify of [...listeners])notify({});
  for(let i=0;i<20;i++)await Promise.resolve();
  assert.deepEqual(applied,['newer'],'only the newest acknowledged commit can apply');
  assert.equal(listeners.size,0);
  results.push('Decky and shortcut recovery share one newest acknowledged monitor commit');
}
const contextOf = (f, value = f.initial) => f.model.monitorEditorContext(f.model.selectableMonitorOutput(value));
for (const edge of ['accept', 'power-retired', 'image-conflict', 'late-receipt']) {
  const f = open(false, true);
  let current = true, publications = 0;
  f.output.onMonitorOutputPreferencesChanged(() => { ++publications; });
  f.reply(edge);
  if (edge === 'late-receipt') f.afterWrite(() => { current = false; });
  const context = f.model.monitorHudChoiceContext(f.model.selectableMonitorOutput(f.initial));
  const saving = f.output.saveMonitorHudChoice(context, { key: 'underlayImage', from: originalImage, value: newImage },
    () => current, { powerScope: [8, 3, 4], powerPublicationRevision: 12, check() { if (!current) throw Error('POWER_RETIRED'); } });
  if (edge === 'accept') assert.equal((await saving).ymcc.underlayImage, newImage);
  else if (edge === 'image-conflict') await assert.rejects(saving, f.model.MonitorUnderlayChanged);
  else await assert.rejects(saving);
  assert.equal(f.writes(), 1);
  assert.deepEqual([...f.lastWrite().powerScope], [8, 3, 4]);
  assert.equal(f.lastWrite().powerPublicationRevision, 12);
  assert.equal(publications, edge === 'accept' ? 1 : 0);
  assert.equal(f.current().ymcc.underlayImage, edge === 'power-retired' ? originalImage :
    edge === 'image-conflict' ? 'data:image/webp;base64,CCC=' : newImage);
  results.push(`underlay ${edge} honors original scope, image CAS and receipt ownership`);
}
for (const reply of ['accept', 'conflict']) {
  const f = open(false, true);
  let current = true, confirmed = 0;
  f.reply(reply);
  f.afterWrite(() => { current = false; });
  const saving = f.updateMonitorEditorWithReceipt(settings => { settings.rtss.monitorOutput.ymcc.radius = 12; },
    settings => settings.rtss.monitorOutput.ymcc.radius,
    value => { ++confirmed; return value === 12; },
    { powerScope: [8, 3, 4], powerPublicationRevision: 12, check() { if (!current) throw Error('POWER_RETIRED'); } });
  await assert.rejects(saving, /POWER_RETIRED/);
  assert.equal(confirmed, 0);
  assert.equal(f.writes(), 1);
  assert.equal(f.current().ymcc.radius, reply === 'accept' ? 12 : 7);
  results.push(`settings repository rejects retired monitor editor ${reply} receipt`);
}
const edit = (context, key, value) => ({ context, update: p => { p.ymcc[key] = value; }, matches: p => p.ymcc[key] === value });
for (const kind of ['editor', 'choice', 'image', 'image-conflict', 'unchanged']) {
  const f = open(false, true);
  let publications = 0;
  const stop = f.power.onSharedPowerLifecycle(() => {});
  const unsubscribe = f.output.onMonitorOutputPreferencesChanged(() => { ++publications; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const permit = f.power.captureSharedPowerPublicationPermit();
    assert(permit?.current());
    const power = { ...permit.wire, check() { if (!permit.current()) throw Error('POWER_RETIRED'); } };
    const retireNative = () => {
      f.setPowerFact({ generation: 9, suspendSerial: 4, observedNotificationSequence: 6, publicationRevision: 14 });
      assert(permit.current(), 'the frontend has not received the power notice');
    };
    if (kind === 'image-conflict') f.reply('image-conflict');
    if (kind === 'unchanged') retireNative();
    else f.afterWrite(retireNative);
    const context = f.model.monitorHudChoiceContext(f.model.selectableMonitorOutput(f.initial));
    const saving = kind === 'editor' || kind === 'unchanged'
      ? f.output.saveMonitorEditorChanges(new Map([['radius', edit(contextOf(f), 'radius', kind === 'unchanged' ? 7 : 12)]]), power)
      : f.output.saveMonitorHudChoice(context, kind === 'choice' ? { key: 'layout', value: 'verticalLedger' }
        : { key: 'underlayImage', from: originalImage, value: newImage }, permit.current, power);
    await assert.rejects(saving, /POWER_RETIRED|电源状态已变化/);
    assert.equal(f.writes(), kind === 'unchanged' ? 0 : 1);
    if (kind === 'editor') assert.equal(f.current().ymcc.radius, 12);
    if (kind === 'choice') assert.equal(f.current().ymcc.layout, 'verticalLedger');
    if (kind === 'image') assert.equal(f.current().ymcc.underlayImage, newImage);
    if (kind === 'image-conflict') assert.equal(f.current().ymcc.underlayImage, 'data:image/webp;base64,CCC=');
    assert.equal(publications, 0);
    results.push(`monitor ${kind}: missing notice retires the original settings result`);
  } finally { unsubscribe(); stop(); }
}
for (const edge of ['current', 'native-reject', 'late-receipt']) {
  const f = open(false, true);
  let current = true, publications = 0;
  f.output.onMonitorOutputPreferencesChanged(() => { ++publications; });
  if (edge === 'native-reject') f.reply('power-retired');
  if (edge === 'late-receipt') f.afterWrite(() => { current = false; });
  const saving = f.output.saveMonitorEditorChanges(new Map([['radius', edit(contextOf(f), 'radius', 12)]]), {
    powerScope: [8, 3, 4], powerPublicationRevision: 12, check() { if (!current) throw Error('POWER_RETIRED'); },
  });
  if (edge === 'current') assert.equal((await saving).saved.ymcc.radius, 12);
  else await assert.rejects(saving, edge === 'late-receipt' ? /POWER_RETIRED/ : /电源状态已变化/);
  assert.equal(f.writes(), 1);
  assert.deepEqual(Array.from(f.lastWrite().powerScope), [8, 3, 4]);
  assert.equal(f.lastWrite().powerPublicationRevision, 12);
  assert.equal(f.current().ymcc.radius, edge === 'native-reject' ? 7 : 12);
  assert.equal(publications, edge === 'current' ? 1 : 0);
  results.push(`queued monitor editor power: ${edge}`);
}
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
function radial(scoped = false) {
  const f = open(false, scoped);
  let revision = 0, admitted = true, publications = 0;
  f.output.onMonitorOutputPreferencesChanged(() => { ++publications; });
  const actions = f.createRadialUtilityActions({ alive: () => true, now: () => 21, nextRevision: () => String(++revision),
    power: async () => ({ generation: 8, phase: 'ready', inputReady: true }),
    monitor: { read: f.output.readMonitorOutputPreferences, save: f.output.saveMonitorHudTemplate, busy: () => false } });
  const checkAdmission = () => { if (!admitted) throw Error('POWER_RETIRED'); };
  const choose = async choice => actions.apply('monitor.templates', {
    choice, sourceRevision: (await actions.read('monitor.templates')).sourceRevision,
  }, { generation: 8, checkpoint() {}, checkAdmission,
    monitorPower: scoped ? { powerScope: [8, 3, 4], powerPublicationRevision: 12, check: checkAdmission } : undefined });
  return { ...f, choose, publications: () => publications, retire: () => { admitted = false; } };
}
{
  const f = radial(true);
  f.afterWrite(() => f.setPowerFact({ phase: 'suspended', hardwareWritesAllowed: false,
    observedNotificationSequence: 5, publicationRevision: 13 }));
  await assert.rejects(f.choose('A'), /电源状态已变化/);
  assert.equal(f.writes(), 1);
  assert.equal(f.current().ymccTemplate, 'A');
  assert.equal(f.publications(), 0);
  results.push('wheel suppresses the committed template receipt when the Native suspend notice is missing');
}
for (const retired of [false, true]) {
  const f = radial(true);
  if (retired) {
    f.reply('power-retired');
    await assert.rejects(f.choose('A'), /电源状态已变化/);
  } else assert.equal((await f.choose('A')).feedbackProof, 'monitor-template-saved');
  assert.equal(f.writes(), 1);
  assert.deepEqual(Array.from(f.lastWrite().powerScope), [8, 3, 4]);
  assert.equal(f.lastWrite().powerPublicationRevision, 12);
  assert.equal(f.current().ymccTemplate, retired ? 'B' : 'A');
  assert.equal(f.publications(), retired ? 0 : 1);
  results.push(retired ? 'wheel does not publish or fall back when Native refuses the original scope' : 'wheel forwards its original scope through the real settings repository to the editor IPC');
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
async function desktop(scoped = false) {
  const f = open(true, scoped), frames = [];
  let now = 10000, listener, allowed = true;
  let sequence = 4;
  const stopPower = scoped ? f.power.onSharedPowerLifecycle(() => {}) : () => {};
  if (scoped) await new Promise(resolve => setImmediate(resolve));
  const permit = scoped ? f.power.captureSharedPowerPublicationPermit() : null;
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
    interactionPower: scoped ? event => {
      if (event.powerPublicationRevision !== 12 || JSON.stringify(event.powerScope) !== JSON.stringify([8, 3, sequence])) return null;
      const original = sequence;
      return { powerScope: event.powerScope, powerPublicationRevision: 12, check() { if (sequence !== original || !permit?.current()) throw Error('POWER_RETIRED'); } };
    } : undefined,
    templateChanged: f.output.saveMonitorHudTemplate,
    placementChanged: f.output.saveMonitorHudPlacement,
  });
  let published = 0;
  f.output.onMonitorOutputPreferencesChanged(value => { ++published; owner.updateAppearance(value); });
  assert.equal(await owner.available(), true);
  const preferences = f.model.selectableMonitorOutput(f.initial);
  assert.equal((await owner.setVisible(true, preferences)).confirmed, true);
  await flush();
  return { ...f, owner, stopPower, frames, preferences, published: () => published, allow(value) { allowed = value; }, retireScope() { sequence++; },
    gesture(patch = {}) { emit('desktopHud.template', { seq: frames.at(-1).seq, sourceTemplate: 'B', sourceRevision: 20, template: 'A', revision: 21, ...patch }); },
    drag(patch = {}) { emit('desktopHud.placement', { seq: frames.at(-1).seq, sourceTemplate: 'B', sourceRevision: 20, sourcePosition: 1,
      sourcePlacement: { dragLocked: false, dragRevision: 0 }, placement: { dragLocked: false, dragRevision: 11000, dragX: .1, dragY: .2 }, ...patch }); },
    async pulse() { now += 1000; owner.advance(); await flush(); return frames.at(-1); },
  };
}
for (const kind of ['drag', 'gesture']) {
  for (const edge of ['native-suspended', 'new-ready', 'same-scope-new-publication']) {
    const h = await desktop(true);
    try {
      h.afterWrite(() => {
        if (edge === 'native-suspended') h.setPowerFact({ phase: 'suspended', hardwareWritesAllowed: false,
          observedNotificationSequence: 5, publicationRevision: 13 });
        else if (edge === 'new-ready') h.setPowerFact({ generation: 9, suspendSerial: 4, observedNotificationSequence: 6, publicationRevision: 14 });
        else h.setPowerFact({ publicationRevision: 13 });
        assert.equal(h.power.getSharedPowerLifecycle().generation, 8);
        assert.equal(h.power.getSharedPowerLifecycle().phase, 'ready');
      });
      h[kind]({ powerScope: [8, 3, 4], powerPublicationRevision: 12 });
      await flush();
      assert.equal(h.writes(), 1);
      assert.equal(h.current().ymccTemplate, kind === 'gesture' ? 'A' : 'B');
      assert.equal(h.current().ymcc.dragX, kind === 'drag' ? .1 : undefined);
      assert.equal(h.published(), 0, 'a retired receipt cannot publish preferences');
      const frame = await h.pulse();
      assert.equal(frame.preferences.ymcc.dragX, undefined);
      assert.equal(frame.templateReceipt, undefined);
      assert.equal(frame.templateRejected, undefined);
      results.push(`desktop ${kind} ${edge}: committed data does not publish or cue from the retired permit`);
    } finally { await h.owner.dispose(); h.stopPower(); }
  }
}
for (const boundary of ['old-event', 'current', 'late-receipt']) {
  const h = await desktop(true);
  if (boundary === 'late-receipt') h.afterWrite(h.retireScope);
  h.gesture({ powerScope: [8, 3, boundary === 'old-event' ? 3 : 4], powerPublicationRevision: 12 });
  await flush();
  const frame = await h.pulse();
  assert.equal(h.writes(), boundary === 'old-event' ? 0 : 1);
  if (boundary !== 'old-event') {
    assert.deepEqual(Array.from(h.lastWrite().powerScope), [8, 3, 4]);
    assert.equal(h.lastWrite().powerPublicationRevision, 12);
    assert.equal(h.current().ymccTemplate, 'A');
  }
  assert.equal(frame.templateReceipt, boundary === 'current' ? 21 : undefined);
  assert.equal(frame.templateRejected, undefined);
  await h.owner.dispose();
  h.stopPower();
  results.push(`desktop template scope: ${boundary} preserves commit and cue ownership`);
}
for (const boundary of ['missing-event-scope', 'old-event-scope', 'old-publication', 'current', 'native-rejected', 'late-receipt']) {
  const h = await desktop(true);
  if (boundary === 'native-rejected') h.reply('power-retired');
  if (boundary === 'late-receipt') h.afterWrite(h.retireScope);
  h.drag(boundary === 'missing-event-scope' ? {} : {
    powerScope: [8, 3, boundary === 'old-event-scope' ? 3 : 4],
    powerPublicationRevision: boundary === 'old-publication' ? 11 : 12,
  });
  await flush();
  const submitted = ['current', 'native-rejected', 'late-receipt'].includes(boundary);
  assert.equal(h.writes(), submitted ? 1 : 0);
  if (submitted) {
    assert.deepEqual(Array.from(h.lastWrite().powerScope), [8, 3, 4]);
    assert.equal(h.lastWrite().powerPublicationRevision, 12);
  }
  assert.equal(h.current().ymcc.dragX, boundary === 'current' || boundary === 'late-receipt' ? .1 : undefined);
  assert.equal(h.published(), boundary === 'current' ? 1 : 0);
  const frame = await h.pulse();
  assert.equal(frame.preferences.ymcc.dragX, boundary === 'current' ? .1 : undefined);
  assert.equal(frame.templateReceipt, undefined);
  await h.owner.dispose();
  h.stopPower();
  results.push(`desktop placement scope: ${boundary} separates settings commit from presentation`);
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
for(const [dragX,dragY] of [[0,0],[0,1],[1,0],[1,1]]){
  const h=await desktop();
  h.drag({placement:{dragLocked:false,dragRevision:11000,dragX,dragY}});
  await flush();
  assert.equal(h.writes(),1);
  for(const prefs of [(await h.pulse()).preferences.ymcc,h.current().ymccTemplates.B]){
    assert.equal(prefs.dragX,dragX);
    assert.equal(prefs.dragY,dragY);
  }
  await h.owner.dispose();
  results.push(`native drag corner ${dragX},${dragY} survives settings receipt and next display frame`);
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
