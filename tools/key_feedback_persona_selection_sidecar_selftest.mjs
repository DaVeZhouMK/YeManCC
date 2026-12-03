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
  ...fn(view, 'selectControllerPage', 'targetRequestCurrent', 'applyInputSnapshot', 'saveTarget', 'onPersona'),
  find(view, s => ts.isExpressionStatement(s) && s.getText(view).startsWith('onDeactivated(') &&
    s.getText(view).includes('controllerActive=false')),
  ...fn(engine, 'activate'),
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
  const controllerPage = ref('controller'), controllerRoot = ref({contains: () => f.attached});
  const editorOpen = ref(false), profileRemoval = ref(null), targetProtectionNotice = ref('');
  const observedOemKeys = ref([]), physicalGyroSupported = ref(null);
  let controllerActive = true, profileRemovalEpoch = 0, channelWasInactive = false;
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
  const readGameInputEditor = async () => { f.calls.push('read'); return editor(f.readback ?? f.committed); };
  const loadTarget = async () => { f.calls.push('reload'); applyInputSnapshot(f.readback ?? f.committed); };
  const saveGameInputEditor = (owner, patch, current) => {
    assert.equal(owner.input.revision, start.revision);
    assert.equal(current(), true);
    f.calls.push('save'); f.patch = patch; return f.save.promise;
  };
  const invoke = (method, args) => {
    assert.equal(method, 'input.shortcutRuntime.clear');
    assert.deepEqual(args, {observeProtection: true});
    f.calls.push('clear'); f.clearing.resolve(); return f.clear.promise;
  };
  const closeJoyxoffIfRunning = async () => { f.calls.push('joyxoff'); };
  const finishTargetWait = () => { targetBusy.value = false; f.settled.resolve(); };
  let inputPower;
  const feedbackDocument = 'persona-fixture';
  const feedbackPower = () => f.scope;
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
  const button = new HTMLElement();
  const layer = {contains: () => false, getClientRects: () => ({length: 1})};
  const getComputedStyle = () => ({visibility: 'visible'});
  const document = {activeElement: button, visibilityState: 'visible', querySelectorAll: () => f.covered ? [layer] : []};
  ${fragment.outputText}
  return {
    confirm() { inputPower = soundAllowed ? f.scope : null; try { activate({}); } finally { inputPower = undefined; } },
    click(trusted = false) { button.click(trusted); },
    selectControllerPage,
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
    scope: [4, 2, 9, '', 1, 'ordinary'], calls: [], cues: [],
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
    assert.deepEqual(f.calls, ['save', reason === 'virtual-start-protection-active' ? 'protection' : 'reload']);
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
  ['same saved value with active shortcut override', {initial: 'elite', override: 'dualsense-edge'}, null, {ok: true}, 'confirm'],
  ['same shown value from shortcut override', {override: 'elite'}, null, {ok: true}, 'confirm'],
  ['leave panel', {}, f => f.ui.selectControllerPage('feedback'), {ok: true}, 'confirm'],
  ['leave and return to panel', {}, f => { f.ui.selectControllerPage('feedback'); f.ui.selectControllerPage('controller'); }, {ok: true}, 'confirm'],
  ['deactivate and return', {}, f => f.ui.deactivateAndReturn(), {ok: true}, 'confirm'],
  ['hidden button', {}, f => { f.visible = false; }, {ok: true}, 'confirm'],
  ['detached button', {}, f => { f.attached = false; }, {ok: true}, 'confirm'],
  ['covered button', {}, f => { f.covered = true; }, {ok: true}, 'confirm'],
  ['stale feedback scope', {}, f => { f.scope = [4, 2, 10, '', 1, 'ordinary']; }, {ok: true}, 'confirm'],
  ['initially muted', {sound: false, requested: 'steamdeck', initial: 'disabled'}, null, {ok: true}, 'confirm'],
  ['muted while pending', {}, f => f.ui.mute(), {ok: true}, 'confirm'],
  ['programmatic click', {}, null, {ok: true}, 'click'],
]) {
  test(`no cue for ${name}`, async () => {
    const f = fixture(options);
    if (mode === 'click') f.ui.click(); else f.ui.confirm();
    if (mode === 'mismatchedCommit') beforeClear(f);
    await commit(f, mode === 'mismatchedCommit' ? snapshot(f.initial, 5) : undefined);
    if (mode !== 'mismatchedCommit') beforeClear?.(f);
    f.clear.resolve(reply);
    await f.settled.promise;
    assert.deepEqual(f.cues, []);
    assert.deepEqual(f.calls, name === 'initially muted' ? ['joyxoff', 'save', 'read', 'clear'] : ['save', 'read', 'clear']);
    if (name === 'refused clear') assert.equal(f.ui.persona(), 'elite', 'clear refusal does not roll back the committed selection');
    if (name.includes('shortcut override')) assert.equal(f.ui.override(), null, 'silent reselection still clears the override');
  });
}

test('refresh alone is silent and does not submit anything', () => {
  const f = fixture();
  f.ui.refresh(snapshot('elite', 5));
  assert.equal(f.ui.persona(), 'elite');
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.cues, []);
});
