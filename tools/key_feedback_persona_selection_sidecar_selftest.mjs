// Run with node --test. Execute the real A dispatch, view handlers and cue bridge
// with a minimal DOM and deferred IPC; never start an app or call native.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const parse = (name, text) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
const vue = read('../src/views/ButtonMappingView.vue');
const view = parse('view.ts', vue.split('<script setup lang="ts">')[1].split('</script>')[0]);
const engine = parse('engine.ts', read('../src/gamepad/engine.ts'));
const bridge = parse('bridge.ts', read('../src/bridge/keyFeedback.ts'));
const power = parse('power.ts', read('../src/bridge/powerLifecycleState.ts'));
const find = (file, predicate) => {
  const node = file.statements.find(predicate);
  assert.ok(node, `expected statement in ${file.fileName}`);
  return node.getText(file).replace(/^export /, '');
};
const fn = (file, ...names) => names.map(name => find(file, s => ts.isFunctionDeclaration(s) && s.name?.text === name));
const variable = (file, name) => find(file, s => ts.isVariableStatement(s) &&
  s.declarationList.declarations.some(d => d.name.getText(file) === name));
const personaButton = vue.match(/<button\s+v-for="o in visiblePersonaOptions"[\s\S]*?\n\s*>/)[0];
assert.match(personaButton, /@click="onPersona\(o\.value, \$event\)"/);
const ownsCue = /\bdata-key-feedback-own-cue\b/.test(personaButton);
assert.ok(ownsCue, 'persona buttons must suppress the generic A cue');

const fragment = ts.transpileModule([
  variable(view, 'personaPresentation'), variable(engine, 'CONFIRMABLE'),
  variable(view, 'deckMotionCurrent'), ...fn(view, 'clearDeckMotion'),
  ...fn(view, 'selectControllerPage', 'targetRequestCurrent', 'applyInputSnapshot', 'loadTarget', 'publishInputEditor', 'saveControllerOwnership', 'saveTarget', 'onPersona'),
  find(view, s => ts.isExpressionStatement(s) && s.getText(view).startsWith('onDeactivated(') &&
    s.getText(view).includes('controllerActive=false')),
  ...fn(engine, 'activate'),
  ...fn(power, 'isSharedPowerLifecycleAdmitted', 'sharedPowerWriteScope', 'formatPowerOperationKey',
    'sharedPowerOperationKey', 'captureSharedPowerPublicationPermit', 'confirmSharedPowerPublication'),
  variable(bridge, 'silentFeedbackTarget'), variable(bridge, 'silentNavigationTarget'),
  ...fn(bridge, 'feedbackPower'),
  ...fn(bridge, 'sameKeyFeedbackScope', 'captureKeyFeedbackPower', 'captureKeyFeedbackGamepadPower',
    'captureKeyFeedbackActivationPower', 'sendKeyFeedback', 'visibleFeedbackTarget', 'captureKeyFeedbackPopupActivation'),
].join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
assert.deepEqual(fragment.diagnostics, []);

const setup = new Function('f', 'assert', `
  const ref = value => ({value});
  const editor = input => ({input, ownerEpoch: 1, target: {generation: 1}});
  const start = f.snapshot(f.initial);
  const inputEditor = ref(editor(start)), snapshot = ref(start), persona = ref(f.initial);
  const targetEnabled = ref(f.initial !== 'disabled'), gyroEnabled = ref(false);
  const displayPersona = {get value() { return shortcutRuntime.value?.persona ?? persona.value; }};
  const displayTargetEnabled = {get value() { return shortcutRuntime.value?.virtualEnabled ?? targetEnabled.value; }};
  const shortcutRuntime = ref(f.override ? {persona: f.override, virtualEnabled: true} : null);
  const gameLocked = ref(false), externalPriorityBusy = ref(false), frontendIsolationBusy = ref(false);
  const profileRemovalBusy = ref(false), targetBusy = ref(false), startProtectionLocked = ref(false);
  const externalControllerPriority = ref(false), frontendIsolationEnabled = ref(true);
  const controllerPage = ref('controller'), controllerRoot = ref({contains: () => f.attached, querySelector: () => button});
  const editorOpen = ref(false), profileRemoval = ref(null), targetProtectionNotice = ref('');
  const observedOemKeys = ref([]), physicalGyroSupported = ref(null);
  let controllerActive = true, profileRemovalEpoch = 0, channelWasInactive = false, loadGeneration = 0;
  let targetSaveEpoch = 0, targetOperationEpoch, targetOperationInitialRequestId, targetOperationPersona, targetOperationDeadline;
  let deactivate;
  const onDeactivated = callback => { deactivate = callback; };
  const VIRTUAL_START_MAX_WAIT_MS = 30000, performance = {now: () => 0};
  const startProtectionView = {read: () => ({requestId: 0})};
  const noop = () => {};
  const nextTick = noop, refreshTargetWait = noop, setGyroTelemetryInterest = noop, retireChannelRead = noop, releaseShortcutRuntime = noop;
  const controllerTargetSelectionError = () => null;
  const isControllerPersona = value => ['disabled', 'steamdeck', 'dualsense-edge', 'elite'].includes(value);
  const migrateControllerPersona = value => value;
  class VirtualStartProtectionActive extends Error {}
  const acceptStartProtection = () => { f.calls.push('protection'); };
  const readGameInputEditor = async () => { f.calls.push('read'); f.reading?.resolve(); if (f.heldRead) await f.heldRead.promise; return editor(f.readback ?? f.committed); };
  const frontendIsolationError = ref(''), externalPriorityError = ref('');
  const isUiVisible = () => f.visible;
  const onUiVisibilityChange = () => noop;
  const compareAndSwapInputSettings = async (revision, patch, current, {powerPublication}) => {
    assert.equal(current(), true);
    f.ownershipSubmissions.push({revision, patch, permit: powerPublication});
    f.calls.push('cas');
    return f.ownershipWrite(revision, patch);
  };
  const saveGameInputEditor = (owner, patch, current, permit) => {
    assert.deepEqual(permit?.wire, {powerScope: [4, 2, 9], powerPublicationRevision: 12});
    assert.equal(owner.input.revision, start.revision);
    assert.equal(current(), true);
    f.calls.push('save'); f.patch = patch; return f.save.promise;
  };
  const invoke = (method, args) => {
    if (method === 'power.lifecycle') {
      const fact = f.nativePower ?? f.power;
      f.powerChecks.push([f.calls.at(-1), f.power.publicationRevision, fact.publicationRevision]);
      const held = f.heldPowerCheck;
      if (held) { f.heldPowerCheck = undefined; f.confirming.resolve(); return held.promise; }
      return Promise.resolve(fact);
    }
    assert.equal(method, 'input.shortcutRuntime.clear');
    assert.deepEqual(args, {observeProtection: true, powerScope: [4, 2, 9], powerPublicationRevision: 12});
    f.calls.push('clear'); f.clearing.resolve(); return f.clear.promise;
  };
  const closeJoyxoffIfRunning = async () => { f.calls.push('joyxoff'); };
  const finishTargetWait = () => { targetBusy.value = false; f.settled.resolve(); };
  let inputPower;
  const feedbackDocument = 'persona-fixture';
  const overlaySession = '', presentation = 1, windowEpoch = 'ordinary';
  const isNativeRuntime = true;
  const getSharedPowerLifecycle = () => f.power;
  const beginSharedPowerLifecycleReadback = () => noop;
  const isControlAvailable = () => true;
  const gamepadTargetInCurrentLayer = () => !f.covered;
  const topGamepadModal = () => null, openGamepadDropdown = () => null;
  const keepFanNodeEditorIn = noop, keepSliderEditIn = noop;
  const GAMEPAD_DROPDOWN_MENU = '[data-gp-dropdown-menu]';
  const emitNativeEvent = (event, value) => { assert.equal(event, 'keyFeedback.sound'); f.cues.push(value.cue); };
  let soundAllowed = f.sound;
  const offerPageCommand = () => false, isRangeInput = () => false;
  const focusables = () => [button], isGamepadActivation = event => event.gamepad;
  let gamepad = false;
  const withGamepadActivation = (_button, click) => { gamepad = true; try { click(); } finally { gamepad = false; } };
  class HTMLElement {
    get isConnected() { return f.attached; }
    getClientRects() { return {length: f.visible ? 1 : 0}; }
    matches(selector) { return selector.includes('button'); }
    closest(selector) { return f.ownsCue && selector.includes('[data-key-feedback-own-cue]') ? this : null; }
    click(trusted = false) { onPersona(f.requested, {type: 'click', currentTarget: this, gamepad, isTrusted: trusted}); }
  }
  const HTMLButtonElement = HTMLElement;
  const button = new HTMLButtonElement();
  const layer = {contains: () => false, getClientRects: () => ({length: 1})};
  const getComputedStyle = () => ({visibility: 'visible'});
  const document = {activeElement: button, visibilityState: 'visible', querySelectorAll: () => f.covered ? [layer] : []};
  ${fragment.outputText}
  return {
    confirm() { inputPower = captureKeyFeedbackPower(); try { activate({}); } finally { inputPower = undefined; } },
    click(trusted = false) { button.click(trusted); },
    selectControllerPage, loadTarget,
    saveOwnership(field, value) { return saveControllerOwnership(field, value, () => f.cues.push(field)); },
    ownership: () => snapshot.value.ownership,
    deactivateAndReturn() { deactivate(); controllerActive = true; },
    refresh: applyInputSnapshot, mute() { soundAllowed = false; },
    persona: () => displayPersona.value, override: () => shortcutRuntime.value,
  };
`);

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const snapshot = (persona, revision = 4) => ({ revision, outputTarget: { persona, buttonMappingEnabled: persona !== 'disabled' } });
function fixture(options = {}) {
  const f = { ownsCue, snapshot, initial: 'steamdeck', requested: 'elite', attached: true, visible: true, sound: true,
    power: { known: true, phase: 'ready', hardwareWritesAllowed: true, generation: 4,
      suspendSerial: 2, observedNotificationSequence: 9, publicationRevision: 12, admissionRevision: 1 },
    calls: [], cues: [], powerChecks: [], ownershipSubmissions: [],
    save: deferred(), clear: deferred(), clearing: deferred(), settled: deferred(), ...options };
  f.committed = snapshot(f.initial);
  f.ui = setup(f, assert);
  return f;
}

async function commit(f, value = snapshot(f.requested, 5)) {
  f.committed = value;
  f.save.resolve({ok: true, value});
  await Promise.race([f.clearing.promise, f.settled.promise.then(() => assert.fail('settled before runtime clear'))]);
  assert.deepEqual(f.cues, [], 'a save without clear acknowledgement stays silent');
}

test('A acknowledges exactly once after matching save, readback and clear', async () => {
  const f = fixture();
  f.ui.confirm();
  assert.deepEqual(f.calls, ['save']);
  assert.deepEqual(f.cues, [], 'no generic A cue while save is pending');
  assert.deepEqual(f.patch.outputTarget, {buttonMappingEnabled: true, persona: 'elite'});
  assert.deepEqual(f.powerChecks, [], 'confirmation starts after the save receipt');
  await commit(f);
  f.clear.resolve({ok: true});
  await f.settled.promise;
  assert.deepEqual(f.calls, ['save', 'read', 'clear']);
  assert.deepEqual(f.cues, ['DefaultOk']);
  assert.equal(f.ui.persona(), 'elite');
});

test('return to physical retains the existing pre-write read and acknowledges once', async () => {
  const f = fixture({requested: 'disabled'});
  f.ui.click(true);
  assert.deepEqual(f.calls, ['read']);
  await commit(f);
  f.clear.resolve({ok: true});
  await f.settled.promise;
  assert.deepEqual(f.calls, ['read', 'save', 'read', 'clear']);
  assert.deepEqual(f.cues, ['DefaultOk']);
  assert.equal(f.patch.outputTarget.buttonMappingEnabled, false);
});

for (const reason of ['revision-conflict', 'virtual-start-protection-active', 'write-failed']) {
  test(`rejected save stays silent: ${reason}`, async () => {
    const f = fixture();
    f.ui.confirm();
    if (reason === 'revision-conflict') f.readback = snapshot('dualsense-edge', 5);
    f.save.resolve({ok: false, reason});
    await f.settled.promise;
    assert.deepEqual(f.calls, ['save', reason === 'virtual-start-protection-active' ? 'protection' : 'read']);
    assert.deepEqual(f.cues, []);
    assert.equal(f.ui.persona(), f.readback?.outputTarget.persona ?? f.initial);
  });
}

for (const [name, options, beforeClear, reply, mode] of [
  ['refused clear', {}, null, {ok: false}, 'confirm'],
  ['missing clear acknowledgement', {}, null, {}, 'confirm'],
  ['write result does not match', {}, f => { f.readback = snapshot(f.requested, 6); }, {ok: true}, 'mismatchedCommit'],
  ['readback does not match', {readback: snapshot('dualsense-edge', 6)}, null, {ok: true}, 'confirm'],
  ['later snapshot supersedes the choice', {}, f => f.ui.refresh(snapshot('dualsense-edge', 6)), {ok: true}, 'confirm'],
  ['same shown value from shortcut override', {override: 'elite'}, null, {ok: true}, 'confirm'],
  ['leave panel', {}, f => f.ui.selectControllerPage('feedback'), {ok: true}, 'confirm'],
  ['leave and return to panel', {}, f => { f.ui.selectControllerPage('feedback'); f.ui.selectControllerPage('controller'); }, {ok: true}, 'confirm'],
  ['deactivate and return', {}, f => f.ui.deactivateAndReturn(), {ok: true}, 'confirm'],
  ['hidden button', {}, f => { f.visible = false; }, {ok: true}, 'confirm'],
  ['detached button', {}, f => { f.attached = false; }, {ok: true}, 'confirm'],
  ['covered button', {}, f => { f.covered = true; }, {ok: true}, 'confirm'],
  ['same Native scope with newer admission', {override: 'dualsense-edge'}, f => { f.power.admissionRevision += 1; }, {ok: true}, 'confirm'],
  ['stale feedback scope', {}, f => { f.power.observedNotificationSequence += 1; }, {ok: true}, 'confirm'],
  ['initially muted', {sound: false, requested: 'steamdeck', initial: 'disabled'}, null, {ok: true}, 'confirm'],
  ['muted while pending', {}, f => f.ui.mute(), {ok: true}, 'confirm'],
  ['programmatic click', {}, null, {ok: true}, 'click'],
]) {
  test(`no cue for ${name}`, async () => {
    const f = fixture(options);
    if (mode === 'click') f.ui.click(); else f.ui.confirm();
    if (mode === 'mismatchedCommit') beforeClear(f);
    if (mode === 'mismatchedCommit' || name === 'readback does not match') {
      f.committed = snapshot(mode === 'mismatchedCommit' ? f.initial : f.requested, 5);
      f.save.resolve({ok: true, value: f.committed});
      await f.settled.promise;
      assert.deepEqual(f.calls, ['save', 'read'], 'a mismatch does not clear the shortcut runtime');
      assert.deepEqual(f.cues, []);
      assert.equal(f.ui.persona(), f.readback.outputTarget.persona);
      return;
    }
    await commit(f);
    if (mode !== 'mismatchedCommit') beforeClear?.(f);
    f.clear.resolve(reply);
    await f.settled.promise;
    assert.deepEqual(f.cues, []);
    assert.deepEqual(f.calls, name === 'initially muted' ? ['joyxoff', 'save', 'read', 'clear'] : ['save', 'read', 'clear']);
    if (name === 'refused clear') assert.equal(f.ui.persona(), 'elite', 'clear refusal does not roll back the committed selection');
    if (name === 'same shown value from shortcut override') assert.equal(f.ui.override(), null);
    if (name === 'same Native scope with newer admission') assert.equal(f.ui.override().persona, 'dualsense-edge');
  });
}

test('reselecting the saved value acknowledges the visible change after clearing a different override', async () => {
  const f = fixture({initial: 'elite', override: 'dualsense-edge'});
  assert.equal(f.ui.persona(), 'dualsense-edge');
  f.ui.confirm();
  await commit(f);
  f.clear.resolve({ok: true});
  await f.settled.promise;
  assert.deepEqual(f.calls, ['save', 'read', 'clear']);
  assert.equal(f.ui.override(), null);
  assert.equal(f.ui.persona(), 'elite');
  assert.deepEqual(f.cues, ['DefaultOk']);
});

test('refresh alone is silent and does not submit anything', () => {
  const f = fixture();
  f.ui.refresh(snapshot('elite', 5));
  assert.equal(f.ui.persona(), 'elite');
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.cues, []);
});

for (const boundary of ['save', 'readback', 'clear']) {
  test(`old persona ${boundary} cannot continue before the power notification arrives`, async () => {
    const f = fixture({override: 'dualsense-edge', ...(boundary === 'readback' ? {reading: deferred(), heldRead: deferred()} : {})});
    f.ui.confirm();
    const advance = () => { f.nativePower = {...f.power, publicationRevision: f.power.publicationRevision + 1}; };
    if (boundary === 'save') advance();
    if (boundary === 'clear') {
      await commit(f);
      advance();
      f.clear.resolve({ok: true, startProtection: {requestId: 7}});
    } else {
      f.committed = snapshot(f.requested, 5);
      f.save.resolve({ok: true, value: f.committed});
      if (boundary === 'readback') {
        await f.reading.promise;
        advance();
        f.heldRead.resolve();
      }
      await Promise.race([f.settled.promise, f.clearing.promise.then(() => assert.fail('retired persona triggered runtime clear'))]);
    }
    await f.settled.promise;
    assert.deepEqual(f.cues, []);
    assert.equal(f.ui.override()?.persona, 'dualsense-edge');
    const expectedCalls = boundary === 'save' ? ['save'] : boundary === 'readback' ? ['save', 'read'] : ['save', 'read', 'clear'];
    assert.deepEqual(f.calls, expectedCalls);
    assert.deepEqual(f.powerChecks, expectedCalls.map((call, index) =>
      [call, 12, index === expectedCalls.length - 1 ? 13 : 12]));
  });
}

for (const [field, desired] of [['frontendIsolationEnabled', false], ['externalControllerPriority', true]]) {
  test(`old ${field} save reply cannot publish or acknowledge`, async () => {
    const f = fixture();
    const committed = {...snapshot(f.initial, 5), ownership: {[field]: desired}};
    f.ownershipWrite = async () => {
      f.committed = committed;
      f.nativePower = {...f.power, publicationRevision: 13};
      return {ok: true, value: committed};
    };
    await f.ui.saveOwnership(field, desired);
    assert.deepEqual(f.calls, ['cas']);
    assert.deepEqual(f.powerChecks, [['cas', 12, 13]]);
    const [{revision, patch, permit}] = f.ownershipSubmissions;
    assert.equal(revision, 4);
    assert.deepEqual(patch, {ownership: {[field]: desired}});
    assert.deepEqual(permit?.wire, {powerScope: [4, 2, 9], powerPublicationRevision: 12});
    assert.equal(f.ui.ownership(), undefined);
    assert.deepEqual(f.cues, []);
  });

  for (const currentPower of [true, false]) {
    test(`${field} ${currentPower ? 'rebases a current conflict once' : 'stops when power changes during conflict read'}`, async () => {
      const f = fixture({reading: deferred(), heldRead: deferred()});
      const unchanged = snapshot(f.initial, 5);
      f.committed = unchanged;
      f.ownershipWrite = async revision => {
        if (revision === 4) return {ok: false, reason: 'revision-conflict', value: unchanged};
        f.committed = {...snapshot(f.initial, 6), ownership: {[field]: desired}};
        return {ok: true, value: f.committed};
      };
      const work = f.ui.saveOwnership(field, desired);
      await Promise.race([f.reading.promise, work.then(() => assert.fail('conflict read was not reached'))]);
      if (!currentPower) f.nativePower = {...f.power, publicationRevision: 13};
      f.heldRead.resolve();
      await work;
      assert.deepEqual(f.calls, currentPower ? ['cas', 'read', 'cas', 'read'] : ['cas', 'read']);
      assert.deepEqual(f.powerChecks, currentPower
        ? [['cas', 12, 12], ['read', 12, 12], ['cas', 12, 12], ['read', 12, 12]]
        : [['cas', 12, 12], ['read', 12, 13]]);
      assert.deepEqual(f.ownershipSubmissions.map(({revision}) => revision), currentPower ? [4, 5] : [4]);
      const [{permit}] = f.ownershipSubmissions;
      assert.deepEqual(permit?.wire, {powerScope: [4, 2, 9], powerPublicationRevision: 12});
      for (const submission of f.ownershipSubmissions) {
        assert.equal(submission.permit, permit);
        assert.deepEqual(submission.patch, {ownership: {[field]: desired}});
      }
      assert.deepEqual(f.cues, currentPower ? [field] : []);
      assert.equal(f.ui.ownership()?.[field], currentPower ? desired : undefined);
    });
  }
}

test('configuration read cannot publish after an unseen Native power advance', async () => {
  const f = fixture({heldRead: deferred(), reading: deferred()});
  f.readback = snapshot('elite', 5);
  const work = f.ui.loadTarget();
  await Promise.race([f.reading.promise, work.then(() => assert.fail('configuration read was not reached'))]);
  assert.deepEqual(f.powerChecks, []);
  f.nativePower = {...f.power, publicationRevision: 13};
  f.heldRead.resolve();
  await work;
  assert.equal(f.ui.persona(), f.initial);
  assert.deepEqual(f.powerChecks, [['read', 12, 13]]);
  f.power = f.nativePower;
  f.readback = snapshot('dualsense-edge', 6);
  await f.ui.loadTarget();
  assert.equal(f.ui.persona(), 'dualsense-edge');
  assert.deepEqual(f.calls, ['read', 'read']);
  assert.deepEqual(f.powerChecks, [['read', 12, 13], ['read', 13, 13]]);
  assert.deepEqual(f.cues, []);
});

test('leaving the page retires a pending configuration confirmation', async () => {
  const heldPowerCheck = deferred();
  const f = fixture({heldPowerCheck, confirming: deferred()});
  f.readback = snapshot('elite', 7);
  const work = f.ui.loadTarget();
  await Promise.race([f.confirming.promise, work.then(() => assert.fail('missing power confirmation'))]);
  f.ui.deactivateAndReturn();
  heldPowerCheck.resolve(f.power);
  await work;
  assert.equal(f.ui.persona(), f.initial, 'leaving retires the read before any successor refresh');
  f.readback = snapshot('dualsense-edge', 6);
  await f.ui.loadTarget();
  assert.equal(f.ui.persona(), 'dualsense-edge');
});

test('a newer configuration refresh supersedes a pending confirmation on the same page', async () => {
  const heldPowerCheck = deferred();
  const f = fixture({heldPowerCheck, confirming: deferred()});
  f.readback = snapshot('elite', 7);
  const work = f.ui.loadTarget();
  await Promise.race([f.confirming.promise, work.then(() => assert.fail('missing power confirmation'))]);
  f.readback = snapshot('dualsense-edge', 6);
  await f.ui.loadTarget();
  assert.equal(f.ui.persona(), 'dualsense-edge');
  heldPowerCheck.resolve(f.power);
  await work;
  assert.equal(f.ui.persona(), 'dualsense-edge', 'the superseded read cannot publish its higher revision');
  assert.deepEqual(f.calls, ['read', 'read']);
  assert.deepEqual(f.powerChecks, [['read', 12, 12], ['read', 12, 12]]);
  assert.deepEqual(f.cues, []);
});
