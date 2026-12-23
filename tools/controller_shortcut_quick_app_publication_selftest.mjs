import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
import ts from 'typescript';

const files = ['src/bridge/controllerShortcutRuntime.ts', 'src/bridge/yeman.ts', 'src/bridge/powerLifecycleState.ts'];
const texts = files.map(file => readFileSync(file, 'utf8'));
const [runtime, bridge, lifecycle] = texts.map((text, i) => ts.createSourceFile(files[i], text, ts.ScriptTarget.Latest, true));
function find(root, predicate) {
  if (predicate(root)) return root;
  return ts.forEachChild(root, node => find(node, predicate));
}
function declaration(source, name) {
  const node = find(source, n => (ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name?.getText(source) === name);
  assert(node, name);
  return (ts.isVariableDeclaration(node) ? node.parent.parent : node).getText(source).replace(/^export /, '');
}
const action = find(runtime, n => ts.isPropertyAssignment(n) && ts.isStringLiteral(n.name) && n.name.text === 'app.launchQuickApp');
assert(action);
const source = `
${['isSharedPowerLifecycleAdmitted', 'sharedPowerWriteScope', 'formatPowerOperationKey', 'sharedPowerOperationKey', 'captureSharedPowerPublicationPermit'].map(name => declaration(lifecycle, name)).join('\n')}
${['steamLaunchInFlight', 'launchSteam', 'launchSteamAddon', 'executePowerScoped'].map(name => declaration(bridge, name)).join('\n')}
${['matchesScope', 'exactPublication', 'locked'].map(name => declaration(runtime, name)).join('\n')}
return { action: ${action.initializer.getText(runtime)}, launchSteamAddon };`;
const make = new Function('getSharedPowerLifecycle', 'ready', 'tryAcquireQuickAction', 'readSettingsSection', 'invoke', 'captureTaskBatchPower', 'onSharedPowerLifecycle', 'loadScopedSettings',
  (await withMonitorModelOutput(null,'shortcut-publication',()=>transform(source, { loader: 'ts' }))).code);

function fixture(appPath, fault) {
  let publicationRevision = 10, reads = 0, releases = 0, held = false;
  let notices = 0;
  const submissions = [], launches = [], listeners = new Set();
  let releaseSettings;
  const settingsGate = new Promise(resolve => { releaseSettings = resolve; });
  const scope = [4, 6, 9];
  const fact = () => ({ generation: scope[0], suspendSerial: scope[1], observedNotificationSequence: scope[2],
    publicationRevision, phase: 'ready', known: true, inputReady: true, hardwareWritesAllowed: true });
  const ready = async () => {
    if (++reads === 2 && fault === 'pre-dispatch-readback') ++publicationRevision;
    return fact();
  };
  const acquire = () => {
    assert(!held); held = true;
    return () => { assert(held); held = false; ++releases; };
  };
  const settings = async section => {
    assert.equal(section, 'quickApps');
    if (fault === 'settings-list') ++publicationRevision;
    if (fault === 'held-settings') await settingsGate;
    return { apps: [{ path: appPath, name: 'Test App' }] };
  };
  const invoke = async (cmd, args) => {
    const steam = /steam\.exe$/i.test(appPath);
    assert.equal(cmd, steam ? 'steam.ui.launch' : 'shell.executeScoped');
    assert.equal(steam ? args.selectedExecutable : args.program, appPath);
    submissions.push(args);
    if (fault === 'before-native-admission') ++publicationRevision;
    if (args.powerPublicationRevision !== undefined && args.powerPublicationRevision !== publicationRevision) {
      return steam ? { ok: false, reason: 'power-not-current' } : false;
    }
    if (fault === 'already-running') return { ok: true, dispatched: false, alreadyRunning: true };
    launches.push(appPath);
    if (fault === 'late-receipt') ++publicationRevision;
    return steam ? { ok: true, dispatched: true, alreadyRunning: false } : true;
  };
  const observe = cb => { listeners.add(cb); cb(fact()); return () => listeners.delete(cb); };
  const loadSettings = async scope => { scope.check(); return { quickApps: await settings('quickApps') }; };
  const {action, launchSteamAddon} = make(fact, ready, acquire, settings, invoke, () => { throw Error('unexpected permit recapture'); }, observe, loadSettings);
  const context = { request: { actionId: 'app.launchQuickApp', powerGeneration: scope[0], powerScope: scope },
    checkpoint() {}, read: work => work(new AbortController().signal) };
  return { run: () => action({ appPath }, context), launches, submissions, scope,
    useNextGesture() { fault = null; }, releaseSettings,
    republish() { ++publicationRevision; for (const notify of [...listeners]) notify(fact()); }, revision: () => publicationRevision, releases: () => releases,
    manual: () => launchSteamAddon(appPath, { userInitiated: true, onDispatched: () => ++notices }), notices: () => notices };
}

const cases = [];
for (const program of ['editor.exe', 'steam.exe']) {
  for (const [fault, submitted, launched] of [
    ['settings-list', 0, 0], ['pre-dispatch-readback', 0, 0],
    ['before-native-admission', 1, 0], ['late-receipt', 1, 1],
  ]) {
    const test = fixture(`G:\\fixture\\${program}`, fault);
    await assert.rejects(test.run(), /SHORTCUT_POWER_CHANGED|SHORTCUT_APP_START_FAILED|power-not-current/);
    assert.equal(test.submissions.length, submitted);
    assert.equal(test.launches.length, launched);
    assert.equal(test.releases(), 1);
    if (submitted) assert.equal(test.submissions[0].powerPublicationRevision, 10);
    test.useNextGesture();
    assert.equal((await test.run()).state, 'applied');
    assert.deepEqual(test.submissions.at(-1).powerScope, test.scope);
    assert.equal(test.submissions.at(-1).powerPublicationRevision, test.revision());
    assert.equal(test.launches.length, launched + 1);
    assert.equal(test.releases(), 2);
    cases.push(`${program}/${fault}/new-gesture`);
  }
}
{
  const test = fixture('G:/fixture/editor.exe', 'held-settings');
  const drain = () => new Promise(setImmediate);
  let rejected;
  const old = test.run().catch(error => { rejected = error; });
  try {
    await drain();
    test.republish();
    await drain();
    assert.match(rejected?.message ?? '', /SHORTCUT_POWER_CHANGED/, 'new Ready retires the old readonly wait');
    assert.equal(test.releases(), 1);
    assert.equal(test.submissions.length, 0);
    test.useNextGesture();
    assert.equal((await test.run()).state, 'applied');
    assert.equal(test.submissions.length, 1);
    test.releaseSettings();
    await old;
    assert.equal(test.submissions.length, 1);
    cases.push('editor.exe/held-settings/next-publication');
  } finally { test.releaseSettings(); }
}
const manual = fixture('G:\\fixture\\steam.exe', 'already-running');
assert.equal(await manual.manual(), true);
assert.equal(manual.notices(), 0);
assert.equal(manual.launches.length, 0);
assert.equal(Object.hasOwn(manual.submissions[0], 'powerPublicationRevision'), false);
cases.push('manual-steam/already-running-feedback-unchanged');
console.log(JSON.stringify({ ok: true, cases, scope: 'Production renderer definitions with controlled lifecycle, settings and IPC; no process started',
  sourceHashes: Object.fromEntries(texts.map((text, i) => [files[i], createHash('sha256').update(text).digest('hex')])) }, null, 2));
