import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { transformSync } = require('esbuild');
const vue = require('vue');
const { parse, compileScript } = require('vue/compiler-sfc');
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const baseline = process.argv.includes('--baseline');
const root = fileURLToPath(new URL('../', import.meta.url));
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const prefix = baseline ? git(['rev-parse', '--show-prefix']).trim() : '';
const readSource = baseline ? path => git(['show', `fae972d6:${prefix}${path}`]) : read;
const transform = source => transformSync(source, { loader: 'ts', format: 'cjs' }).code;
const makeModule = source => new Function('require', 'module', 'exports', 'window', 'document', transform(source));
function verifyFeedbackAdmissionRevision() {
  const listeners = new Map();
  const sounds = [];
  const document = { visibilityState: 'visible', addEventListener() {} };
  const window = { addEventListener() {} };
  const ipc = {
    invoke: () => new Promise(() => {}),
    on(name, listener) { listeners.set(name, listener); return () => listeners.delete(name); },
    emitNativeEvent(event, payload) { assert.equal(event, 'keyFeedback.sound'); sounds.push(payload); },
  };
  function loadSource(path, imports) {
    const module = { exports: {} };
    makeModule(read(path))(name => {
      assert.ok(Object.hasOwn(imports, name), name);
      return imports[name];
    }, module, module.exports, window, document);
    return module.exports;
  }
  const power = loadSource('src/bridge/powerLifecycleState.ts', { './ipc': ipc });
  const feedback = loadSource('src/bridge/keyFeedback.ts', { vue, './ipc': ipc, './powerLifecycleState': power,
    '@/gamepad/activationEvidence': {}, '@/gamepad/controlScope': {} });
  const stop = power.onSharedPowerLifecycle(() => {});
  const state = { phase: 'ready', generation: 3, suspendSerial: 2, observedNotificationSequence: 10,
    known: true, hardwareWritesAllowed: true, notificationPending: false };
  const publish = (publicationRevision, hardwareWritesAllowed = true) =>
    listeners.get('power.lifecycleChanged')({ ...state, publicationRevision, hardwareWritesAllowed });
  const wire = { document: 'feedback-fixture', windowEpoch: '7', power: [3, 2, 10], cue: 'DefaultOk' };
  try {
    feedback.bindKeyFeedbackDocument(wire.document, { sound: true, volume: 40 }, wire.windowEpoch);
    publish(1);
    const before = power.getSharedPowerLifecycle();
    const origin = feedback.captureKeyFeedbackPower();
    assert.ok(origin);
    publish(2);
    assert.equal(power.getSharedPowerLifecycle().admissionRevision, before.admissionRevision);
    feedback.sendKeyFeedback('DefaultOk', null, origin);
    assert.deepEqual(sounds.splice(0), [wire], 'metadata alone keeps a pending cue eligible');

    publish(3, false);
    assert.equal(feedback.captureKeyFeedbackPower(), null);
    publish(4);
    const after = power.getSharedPowerLifecycle();
    assert.deepEqual(power.sharedPowerWriteScope(after), power.sharedPowerWriteScope(before));
    assert.equal(after.admissionRevision, before.admissionRevision + 1);
    const fresh = feedback.captureKeyFeedbackPower();
    assert.ok(fresh);
    feedback.sendKeyFeedback('DefaultOk', null, fresh);
    assert.deepEqual(sounds.splice(0), [wire], 'a fresh cue retains the Native wire scope');
    feedback.sendKeyFeedback('DefaultOk', null, origin);
    assert.equal(sounds.length, 0, 'old cue cannot regain admission with the same Native tuple');
    console.log('PASS key feedback shared-power revocation, fresh cue, and metadata-only control');
  } finally {
    stop();
  }
}

if (process.argv.includes('--admission-revision-only')) {
  assert.equal(baseline, false);
  verifyFeedbackAdmissionRevision();
  process.exit(0);
}

const filename = 'src/components/KeyFeedbackSettings.vue';
const { descriptor, errors } = parse(readSource(filename), { filename });
assert.deepEqual(errors, []);
const { content } = compileScript(descriptor, { id: 'feedback-recovery', inlineTemplate: true });
const componentModule = makeModule(content);
const feedbackModule = makeModule(readSource('src/bridge/keyFeedback.ts'));
const ipcModule = makeModule(read('src/bridge/ipc.ts'));
const controlScopeModule = makeModule(read('src/gamepad/controlScope.ts'));
const main = readSource('src/main.ts');
const startupSource = main.slice(main.indexOf('async function signalInitialRenderReady()'), main.indexOf('void signalInitialRenderReady();'));
const startup = new Function('deps', `with(deps) { ${transform(startupSource)}; return signalInitialRenderReady; }`);

// The Native receiver below models just the ordering contract, not output.
const native = read('native/main.cpp');
const asyncRouting = native.slice(native.indexOf('static bool ipc_cmd_async('), native.indexOf('\n}', native.indexOf('static bool ipc_cmd_async(')));
assert.ok(asyncRouting.includes('lvl2.count(cmd)') && !asyncRouting.includes('window.renderReady'));
assert.match(native, /if \(identifier == g_keyFeedbackDocument \|\| identifier != std::to_string\(g_gyroTelemetryDocument\)\) return;/);
assert.match(native, /currentPayload\(req, bound \? g_keyFeedbackDocument : std::to_string\(g_gyroTelemetryDocument\)\)/);
assert.match(native, /g_keyFeedbackSettingsOrder\.offer\(\*policy, bound,/);
assert.match(native, /g_keyFeedbackSettingsOrder\.bind\(policy != receipt\.end\(\) \? &\*policy : nullptr,/);
assert.match(native, /g_keyFeedbackDocument\.clear\(\);\s+g_keyFeedbackSettingsOrder\.retire\(\);/);
const commit = native.slice(native.indexOf('static bool ymSettingsWriteDocument('), native.indexOf('// Explicit-read metadata validation;'));
assert.match(commit, /SettingsFileGuard guard;\s+const bool ok = ymSettingsWriteDocumentUnlocked\([\s\S]*?\);[\s\S]*?\*feedbackCommitOrder = ok \? \+\+commitOrder : 0;/);
const consumer = native.slice(native.indexOf('const auto settingsWrite ='), native.indexOf('ipc_on("settings.write",'));
assert.match(consumer, /ymSettingsWriteDocument\([\s\S]*?&feedbackCommitOrder(?:,[\s\S]*?)?\);[\s\S]*?keyFeedbackUpdateBase\(\*strength, feedbackCommitOrder\);/);
assert.match(native, /g_keyFeedbackVibration\.committedBase\(value, commitOrder\)/);

const documentId = '9007199254741001';
const policy = { sound: true, volume: 40, soundIntensity: 1, vibration: true, intensity: 1 };
const deferred = () => Promise.withResolvers();
const tick = () => new Promise(resolve => setImmediate(resolve));

const element = (type, text) => ({ type, text, props: {}, children: [], parent: null });
const renderer = vue.createRenderer({
  createElement: type => element(type), createText: text => element('#text', text), createComment: text => element('#comment', text),
  setText: (node, text) => { node.text = text; }, setElementText: (node, text) => { node.text = text; },
  patchProp: (node, key, _old, value) => { node.props[key] = value; },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  insert(node, parent, before) {
    node.parent = parent;
    parent.children.splice(before ? parent.children.indexOf(before) : parent.children.length, 0, node);
  },
  remove(node) { if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1); },
});
const find = (node, label) => node.props['aria-label'] === label ? node : node.children.map(child => find(child, label)).find(Boolean);

function fixture({ boot = 'fallback', degraded = false, dropReady = false, holdSettings = false, priorCommit, diskBase = 43 } = {}) {
  const posted = [], errors = [];
  const firstRead = deferred(), panelReads = [];
  const readyPost = deferred();
  let disk = { ...policy }, status = 'ready', writes = 0, failWrite = false;
  let admission = 'initial', publication = 1, saveReply;
  const powerListeners = new Set();
  const power = {
    captureSharedPowerPublicationPermit() {
      const operationKey = admission;
      const revision = publication;
      return operationKey === null ? null : { operationKey, wire:{powerScope:[1,1,1],powerPublicationRevision:revision},
        current: () => admission === operationKey && revision === publication };
    },
    onSharedPowerLifecycle(listener) {
      powerListeners.add(listener);
      return () => powerListeners.delete(listener);
    },
  };
  const modeConfig = (status, value) => status === 'ready' ? { policy: { ...value }, baseVibration: diskBase } : null;
  let receive, receiptId, boundDocument, nativePolicy, nativeBase = priorCommit;
  let pendingPolicy, revision = 0;
  let bootReads = 0;
  const document = { addEventListener() {}, querySelector: () => ({ firstElementChild: {} }), getElementById: () => null };
  const applyPolicy = ({ baseVibration, revision: _, ...value }) => {
    if (!baseline && nativeBase === undefined) nativeBase = baseVibration;
    nativePolicy = value;
  };
  const acceptReceipt = receipt => {
    if (receipt?.documentNavigationId !== documentId || boundDocument === documentId) return;
    if (receipt.keyFeedbackBaseVibration !== undefined) nativeBase = receipt.keyFeedbackBaseVibration;
    const selected = pendingPolicy && revision > (receipt.keyFeedback.revision ?? 0) ? pendingPolicy : receipt.keyFeedback;
    revision = selected.revision ?? 0;
    applyPolicy(selected);
    pendingPolicy = undefined;
    boundDocument = documentId;
  };
  const reply = (id, result) => receive({ data: { id, result } });
  const window = { addEventListener() {}, chrome: { webview: {
    addEventListener: (_event, callback) => { receive = callback; },
    postMessage: message => {
      const wire = structuredClone(message);
      posted.push(wire);
      if (wire.cmd === 'window.renderContext') reply(wire.id, { generation: '7', navigationId: '8', documentNavigationId: documentId });
      if (wire.cmd === 'window.renderReady') {
        receiptId = wire.id;
        if (!dropReady) acceptReceipt(wire.args);
        readyPost.resolve();
      }
      if (wire.event === 'keyFeedback.settings' && !holdSettings) receiveSettings(wire.data);
    },
  } } };
  function receiveSettings({ document, ...value }) {
    if (baseline) {
      if (document === boundDocument) applyPolicy(value);
      return;
    }
    if (document !== documentId || !Number.isSafeInteger(value.revision) || value.revision <= revision ||
      typeof value.sound !== 'boolean' || !Number.isInteger(value.volume) || value.volume < 0 || value.volume > 130) return;
    revision = value.revision;
    if (boundDocument) applyPolicy(value);
    else pendingPolicy = value;
  }
  const load = (factory, imports = {}) => {
    const module = { exports: {} };
    factory(name => { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; }, module, module.exports, window, document);
    return module.exports;
  };
  const ipc = load(ipcModule);
  const feedback = load(feedbackModule, { vue, './ipc': ipc, './powerLifecycleState': {}, '@/gamepad/activationEvidence': {},
    '@/gamepad/controlScope': load(controlScopeModule) });
  const repo = {
    getSettingsRecoveryState: () => ({ status }),
    [baseline ? 'readSettingsSection' : 'readKeyFeedbackConfig']: () => {
      const readback = deferred();
      panelReads.push(readback);
      return readback.promise;
    },
    updateSettingsWithReceipt: async (mutate, select) => {
      writes++;
      if (failWrite) throw new Error('write refused');
      const settings = { ui: { keyFeedback: { ...disk } } };
      mutate(settings);
      disk = settings.ui.keyFeedback;
      return select(settings);
    },
    saveKeyFeedbackLevel: async (channel, expected, level) => {
      writes++;
      if (failWrite) throw new Error('write refused');
      const live = feedback.readKeyFeedback(disk);
      const fields = channel === 'sound' ? ['sound', 'volume', 'soundIntensity'] : ['vibration', 'intensity'];
      if (fields.some(key => expected[key] !== live[key])) return { conflict: true, policy: live };
      disk = { ...disk, [channel]: level >= 0 };
      if (level >= 0) {
        disk[channel === 'sound' ? 'soundIntensity' : 'intensity'] = level;
        if (channel === 'sound' && live.volume === 0) disk.volume = 100;
      }
      const receipt = { conflict: false, policy: feedback.readKeyFeedback(disk) };
      if (saveReply) await saveReply.promise;
      return receipt;
    },
  };
  const Component = load(componentModule, { vue, './Dropdown.vue': 'feedback-dropdown', '@/bridge/keyFeedback': feedback,
    '@/bridge/settingsRepository': repo,
    '@/bridge/powerLifecycleState': power }).default;
  const run = startup({ ...ipc, ...feedback, window, document,
    initialRouteReady: Promise.resolve(!degraded), appStartupReady: Promise.resolve(true), initialPageWork: { settle: () => true },
    router: { currentRoute: { value: { fullPath: '/settings' } } }, lastSettingsStartupError: '',
    nextTick: vue.nextTick, settleStartup: work => work, showRouteFallback: () => {}, waitForRenderFrame: () => {},
    reportError: where => errors.push(where), BUG_REPORTING_AVAILABLE: false, routeEpoch: 1,
    readSettingsSection: async section => section === 'ui' ? firstRead.promise : { feedback: { vibrationStrength: 43 } },
    readKeyFeedbackConfig: () => { bootReads++; return firstRead.promise; },
    getSettingsRecoveryState: repo.getSettingsRecoveryState, console: { warn: () => {} },
  })();

  let root, app;
  return {
    run, errors, readyPost: Promise.race([readyPost.promise, run.then(() => { throw new Error('No renderReady post'); })]), posted,
    get events() { return posted.filter(item => item.event === 'keyFeedback.settings'); },
    get current() { return nativePolicy; },
    get base() { return nativeBase ?? 70; },
    get bootReads() { return bootReads; },
    get writes() { return writes; },
    get disk() { return disk; },
    peer(patch) { disk = { ...disk, ...patch }; },
    setFailWrite: value => { failWrite = value; },
    setAdmission(value) { if (admission !== value) ++publication; admission = value; for (const listener of powerListeners) listener(); },
    republish() { ++publication; for (const listener of powerListeners) listener(); },
    holdSaveReply() { saveReply = deferred(); },
    async releaseSaveReply() { saveReply.resolve(); saveReply = undefined; await tick(); },
    get pendingReads() { return panelReads.length; },
    get powerSubscriberCount() { return powerListeners.size; },
    boot() {
      if (boot === 'rejected') firstRead.reject(new Error('startup read failed'));
      else {
        status = boot === 'fallback' ? 'runtime-fallback' : 'ready';
        firstRead.resolve(baseline ? { keyFeedback: { ...disk } } : modeConfig(status, disk));
      }
    },
    mount() { root = element('root'); app = renderer.createApp(Component); app.mount(root); },
    unmount() { app.unmount(); },
    async readPanel(value = disk, readStatus = 'ready') {
      status = readStatus;
      assert.ok(panelReads.length);
      panelReads.shift().resolve(baseline ? { keyFeedback: { ...value } } : modeConfig(readStatus, value));
      await tick();
    },
    async choose(label, value) {
      const control = find(root, label);
      assert.equal(control.props.disabled, false);
      control.props['onUpdate:modelValue'](value);
      await tick();
    },
    ack() { reply(receiptId, { ok: true }); },
    dropAck() { ipc.rejectAllPending('lost render-ready reply'); },
    sample() { return structuredClone(window.__YMCC_STARTUP_READY__); },
    receiveSettings,
    probe(receipt = structuredClone(window.__YMCC_STARTUP_READY__)) { acceptReceipt(receipt); },
  };
}

if (!baseline) verifyFeedbackAdmissionRevision();

const sound = '\u58f0\u97f3\u5f3a\u5ea6', vibration = '\u9707\u52a8\u5f3a\u5ea6';
for (const mode of ['fallback', 'rejected']) {
  const f = fixture({ boot: mode });
  f.boot(); await f.readyPost;
  assert.equal(f.current.sound, false);
  if (!baseline) {
    assert.equal(f.bootReads, 1);
    assert.equal(f.posted.find(item => item.cmd === 'window.renderReady').args.keyFeedback.baseVibration, undefined);
  }
  f.mount(); await f.readPanel();
  f.receiveSettings({ ...f.events[0].data, document: '123', revision: 100, volume: 88 });
  assert.deepEqual(f.posted.map(item => item.cmd ?? item.event), ['window.renderContext', 'window.renderReady', 'keyFeedback.settings'],
    'a verified Settings mount must publish once after the initial muted receipt, even with its reply pending');
  assert.deepEqual(f.current, { sound: true, volume: 40, vibration: true, intensity: 1 });
  assert.equal(f.base, 43, 'A verified recovery carries the real baseline even when the startup read threw');
  assert.equal(f.events[0].data.document, documentId);
  f.probe(f.posted[1].args); // A stale probe cannot overwrite an already bound document.
  assert.equal(f.current.sound, true);
  await f.choose(sound, 1); // Selecting the displayed tier is still a durable no-op.
  assert.equal(f.writes, 0);
  assert.equal(f.events.length, 1);
  if (mode === 'rejected') f.dropAck(); else f.ack();
  await f.run;
  assert.deepEqual(f.errors, mode === 'rejected' ? ['startup.handshake'] : []);
}

{
  const f = fixture();
  f.mount(); await f.readPanel(); // Verified panel read arrives before the first startup receipt.
  f.boot(); await f.readyPost;
  assert.equal(f.current.sound, true);
  assert.equal(f.base, 43);
  assert.equal(f.events.length, 0);
  f.ack(); await f.run;
}

{
  const f = fixture({ dropReady: true });
  f.boot(); await f.readyPost;
  f.mount(); await f.readPanel();
  assert.equal(f.current, undefined); // Event is not accepted until Native binds a document.
  f.probe();
  assert.equal(f.current.sound, true); // A probe sampled after readback sees the recovered policy.
  assert.equal(f.base, 43);
  f.dropAck(); await f.run;
}

{
  const f = fixture({ dropReady: true, holdSettings: true });
  f.boot(); await f.readyPost;
  f.mount(); await f.readPanel();
  f.setFailWrite(true); await f.choose(sound, -1);
  assert.equal(f.events.length, 2);
  f.receiveSettings(f.events[0].data);
  f.probe(); // This time the probe sampled the newer Off before its message was delivered.
  assert.equal(f.current.sound, false);
  f.receiveSettings(f.events[0].data);
  f.receiveSettings(f.events[1].data);
  assert.equal(f.current.sound, false, 'old and duplicate events cannot undo the policy from a newer probe');
  assert.equal(f.base, 43);
  f.dropAck(); await f.run;
}

for (const turnOff of [false, true]) {
  const f = fixture({ dropReady: true });
  f.boot(); await f.readyPost;
  const staleSample = f.sample(); // ExecuteScript reads the muted receipt before panel recovery.
  f.mount(); await f.readPanel();
  if (turnOff) {
    f.setFailWrite(true);
    await f.choose(sound, -1);
    assert.equal(f.disk.sound, true);
  }
  assert.equal(f.current, undefined, 'settings must not enable output before document binding');
  f.probe(staleSample);
  assert.deepEqual(f.current, { sound: !turnOff, volume: 40, vibration: true, intensity: 1 },
    'a delayed probe must bind the latest valid settings, including a newer fail-closed Off');
  assert.equal(f.base, 43, 'later settings without a baseline keep the recovered baseline');
  f.dropAck(); await f.run;
}

{
  const f = fixture({ boot: 'ready' });
  f.mount(); await f.readPanel();
  f.setFailWrite(true); await f.choose(sound, -1); // Immediate Off before Native binds; persistence fails.
  f.unmount(); f.mount(); await f.readPanel();
  f.boot(); await f.readyPost;
  assert.equal(f.disk.sound, true);
  assert.equal(f.current.sound, false);
  assert.equal(f.events.length, 0);
  f.setFailWrite(false); await f.choose(vibration, 2);
  assert.equal(f.current.sound, false);
  await f.choose(sound, 1);
  assert.equal(f.current.sound, true);
  f.ack(); await f.run;
}

{
  const f = fixture();
  f.boot(); await f.readyPost;
  f.mount(); await f.readPanel(policy, 'runtime-fallback');
  assert.equal(f.events.length, 0);
  f.unmount(); f.mount(); await f.readPanel({ ...policy, volume: 52 });
  f.unmount(); f.mount(); await f.readPanel({ ...policy, volume: 12 }); // Later mount must not replay the recovery.
  assert.equal(f.current.volume, 52);
  assert.equal(f.events.length, 1);
  f.ack(); await f.run;
}

for (const degraded of [false, true]) {
  const f = fixture({ boot: 'ready', degraded });
  if (!degraded) f.boot();
  await f.readyPost;
  f.mount(); await f.readPanel({ ...policy, sound: degraded });
  assert.equal(f.events.length, 0);
  assert.equal(f.current.sound, !degraded);
  f.ack(); await f.run;
}

for (const controls of [{ priorCommit: 19 }, { diskBase: 0 }]) {
  const f = fixture({ ...controls, boot: 'rejected' });
  f.boot(); await f.readyPost;
  f.mount(); await f.readPanel();
  assert.equal(f.current.sound, true);
  assert.equal(f.base, controls.priorCommit ?? controls.diskBase);
  assert.equal(f.writes, 0);
  f.ack(); await f.run;
}

{
  const f = fixture({ boot: 'ready' });
  f.boot(); await f.readyPost; f.mount(); await f.readPanel();
  f.peer({ soundIntensity: 0, volume: 55 });
  await f.choose(sound, 2);
  assert.equal(f.disk.soundIntensity, 0, 'A stale sound tier must not overwrite a peer edit');
  assert.equal(f.current.volume, 39, 'The current native policy follows the conflict receipt, without confirming the old request');
  assert.equal(f.writes, 1, 'No retry on conflict');
  await f.choose(sound, 2);
  assert.equal(f.disk.soundIntensity, 2, 'An explicit new choice uses the conflict readback as its baseline');
  assert.equal(f.current.volume, 72);
  f.ack(); await f.run;
}

{
  const f = fixture({ boot: 'ready' });
  f.boot(); await f.readyPost; f.mount(); await f.readPanel();
  f.peer({ soundIntensity: 2 });
  await f.choose(sound, -1);
  assert.equal(f.disk.sound, true, 'A stale off request must not overwrite storage');
  assert.equal(f.current.sound, false, 'A conflicted off request is immediately and durably muted for this renderer');
  f.unmount(); f.mount(); await f.readPanel();
  await f.choose(vibration, 2);
  assert.equal(f.disk.intensity, 2);
  assert.equal(f.current.sound, false, 'A sibling save or remount must not unmute the failed off request');
  await f.choose(sound, 2);
  assert.equal(f.current.sound, true, 'An explicit choice can unmute after verifying an already-matching durable value');
  assert.equal(f.writes, 3);
  f.ack(); await f.run;
}

if (!baseline) for (const remount of [false, true]) {
  const f = fixture({ boot: 'ready' });
  f.boot(); await f.readyPost; f.ack(); await f.run;
  f.mount(); await f.readPanel();
  f.holdSaveReply();
  await f.choose(vibration, 2);
  assert.equal(f.writes, 1);
  assert.equal(f.disk.intensity, 2, 'the original write may already have committed');
  f.setAdmission(null);
  await f.releaseSaveReply();
  assert.equal(f.events.length, 0, 'a retired settings reply cannot publish a feedback policy');
  assert.equal(f.pendingReads, 0, 'do not read back before admission is restored');
  if (remount) {
    f.unmount();
    assert.equal(f.powerSubscriberCount, 0);
    f.mount();
    assert.equal(f.pendingReads, 0);
  }
  f.peer({ intensity: 0 });
  f.setAdmission('wake');
  assert.equal(f.pendingReads, 1);
  f.setAdmission('wake');
  assert.equal(f.pendingReads, 1, 'duplicate Ready does not schedule another read');
  if (remount) {
    f.republish();
    await f.readPanel({ ...f.disk, intensity: 2 });
    assert.equal(f.events.length, 0, 'a recovery read from a retired scope cannot publish');
    assert.equal(f.pendingReads, 1, 'one fresh read serves the next admitted scope');
  }
  await f.readPanel();
  assert.equal(f.events.length, 1);
  assert.equal(f.current.intensity, 0, 'publish the verified current policy, not the retired receipt');
  assert.equal(f.writes, 1, 'recovery does not repeat the write');
  assert.equal(f.powerSubscriberCount, 0, 'the temporary subscription ends after recovery');
  f.unmount();
}

if (!baseline) {
  const f = fixture({ boot: 'ready' });
  f.boot(); await f.readyPost; f.ack(); await f.run;
  f.mount(); await f.readPanel();
  f.holdSaveReply();
  await f.choose(vibration, 2);
  f.republish();
  f.peer({ intensity: 0 });
  await f.releaseSaveReply();
  assert.equal(f.events.length, 0, 'a superseded save reply cannot publish on the same operation scope');
  assert.equal(f.pendingReads, 1);
  await f.readPanel();
  assert.equal(f.events.length, 1);
  assert.equal(f.current.intensity, 0);
  assert.equal(f.writes, 1);
  f.unmount();
}

console.log('KEY_FEEDBACK_SETTINGS_RECOVERY_PASS (original 15 cases plus shared-sleep boundaries; real Vue, startup and IPC; in-memory settings and Native guard model)');
