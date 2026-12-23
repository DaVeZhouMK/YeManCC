import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = filename => fs.readFileSync(new URL('../' + filename, import.meta.url), 'utf8');
function select(text, ...names) {
  const ast = ts.createSourceFile('fixture.ts', text, ts.ScriptTarget.Latest, true);
  return names.map(name => {
    const n = ast.statements.find(n => n.name?.text === name || n.declarationList?.declarations.some(d => d.name.getText(ast) === name));
    assert.ok(n, name);
    return n.getText(ast).replace(/^export /, '');
  }).join('\n');
}
const power = select(source('src/views/PowerView.vue').split('<script setup lang="ts">')[1].split('</script>')[0], 'onBootToggle', 'retryBootToggle');
const bridge = select(source('src/bridge/yeman.ts'), 'bootMirrorWriteTail', 'bootMirrorPreferenceUnconfirmed', 'queueBootMirrorWrite', 'bindScheduledTaskPower', 'guardBootMirrorPower', 'commitBootMirrorPreference', 'setBootMirrorPreference', 'healBootMirror') + '\n' +
  select(source('src/bridge/startupTaskPower.ts'), 'withStartupTaskPower');
function fixture({ desired = false, turnOffDuringProbe = false, task = false, known = true, taskFailure = false, lateTaskFailure = false, saveFailure = false, rotateAfterSave = false } = {}) {
  const calls = [];
  let refresh = Promise.resolve(), publication = 7, displayed = 7;
  const context = vm.createContext({
    busy: { value: false }, bootOn: { value: task }, bootMirrorKnown: { value: known }, errMsg: { value: '' }, bootRetry: { value: null },
    canRefresh: () => true, captureKeyFeedbackControlChange: () => cue => calls.push(['cue', cue]),
    startupFeedbackEpoch: 1, ownsStartupFeedback: epoch => epoch === 1,
    BOOT_CONTROL_CENTER_TASK: 'control-center',
    getSharedPowerLifecycle: () => ({ publicationRevision: publication }),
    captureTaskBatchPower() { return { powerScope: [1, 0, 0], publicationRevision: publication, check() {}, async confirm() {} }; },
    bootRetryCurrent: undefined,
    beginTaskSwitch(key) {
      assert.equal(key,'boot');
      const original=displayed;
      if(original!==publication)return;
      return {origin:{current:()=>original===publication},permit:context.captureTaskBatchPower()};
    },
    taskSwitchState(key,known) { assert.equal(key,'boot');context.bootMirrorKnown.value=known; },
    AbortController,
    withFirstTaskPower(signal, run) { return run(context.captureTaskBatchPower()); },
    getSettingsGeneration() { return 1; }, assertSettingsGeneration(generation) { assert.equal(generation, 1); },
    async toggleTask(name, on) {
      assert.equal(name, 'control-center');
      calls.push(['task', on]);
      if (taskFailure) throw Error('scheduler denied');
      task = on;
      if (lateTaskFailure) { lateTaskFailure = false; throw Error('confirmation lost after scheduler write'); }
      return on;
    },
    async readBootMirrorState() { calls.push(['readback']); if (turnOffDuringProbe) desired = false; return task; },
    refresh() {
      assert.equal(context.bootMirrorKnown.value, false);
      refresh = Promise.resolve().then(async () => {
        context.bootOn.value = await context.readBootMirrorState();
        context.bootMirrorKnown.value = true;
      });
      return refresh;
    },
    async readSettingsSection() { calls.push(['read']); return { bootControlCenter: desired }; },
    async updateSettings(mutator, _options, admission) {
      assert.equal(admission.powerPublicationRevision, publication);
      admission.check();
      const settings = { startupDesired: { bootControlCenter: desired } };
      mutator(settings);
      calls.push(['save', settings.startupDesired.bootControlCenter]);
      if (saveFailure) throw Error('storage denied');
      desired = settings.startupDesired.bootControlCenter;
      if (rotateAfterSave) ++publication;
    },
  });
  vm.runInContext(ts.transpileModule(power + '\n' + bridge + '\n' +
    'globalThis.press = onBootToggle; globalThis.retry = typeof retryBootToggle === "function" ? retryBootToggle : null; globalThis.heal = typeof healBootMirror === "function" ? healBootMirror : null;',
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { context, calls, rotate({reread=false}={}) {++publication;if(reread)displayed=publication;}, state: () => [desired, task], async press(on) { await context.press(on, () => calls.push(['accept'])); await refresh; } };
}

const unknown = fixture({ known: false });
await unknown.press(true);
unknown.context.bootRetry.value = true;
await unknown.context.retry({});
assert.deepEqual(unknown.calls, [], 'unknown task state must block both switch and retry');

for (const initial of [false, true]) {
  const failed = fixture({ desired: initial, task: initial, taskFailure: true });
  await failed.press(!initial);
  assert.deepEqual(failed.state(), [initial, initial], 'scheduler rejection persisted an unfulfilled request');
  assert(!failed.calls.some(([call]) => call === 'save' || call === 'accept'));
  assert.match(failed.context.errMsg.value, /scheduler denied/);
  const ok = fixture({ desired: initial, task: initial });
  await ok.press(!initial);
  assert.deepEqual(ok.state(), [!initial, !initial]);
  assert.deepEqual(ok.calls, [['task', !initial], ['save', !initial], ['accept']]);
}
const saveFailure = fixture({ saveFailure: true });
await saveFailure.press(true);
assert.deepEqual(saveFailure.state(), [false, true]);
assert.equal(saveFailure.context.bootOn.value, true, 'UI hid the actual task after a storage failure');
assert.match(saveFailure.context.errMsg.value, /storage denied/);
assert(!saveFailure.calls.some(([call]) => call === 'accept'));

const queued = fixture({ desired: true, task: true });
await Promise.all([queued.press(false), queued.context.heal()]);
assert.deepEqual(queued.state(), [false, false]);
assert.deepEqual(queued.calls.filter(([call]) => call !== 'accept'), [['task', false], ['save', false], ['read']]);
const changed = fixture({ desired: true, turnOffDuringProbe: true });
await changed.context.heal();
assert.deepEqual(changed.state(), [false, false], 'repair recreated the task after a newer OFF');
assert(!changed.calls.some(([op])=>op==='task'));
const repair = fixture({ desired: true });
await Promise.all([repair.context.heal(), repair.press(false)]);
assert.deepEqual(repair.state(), [false, false]);
assert.deepEqual(repair.calls, [['read'], ['readback'], ['read'], ['task', true], ['task', false], ['save', false], ['accept']]);
const failedDisable = fixture({ desired: true, task: true, saveFailure: true });
await Promise.all([failedDisable.press(false), failedDisable.context.heal()]);
assert.deepEqual(failedDisable.state(), [true, false]);
assert(!failedDisable.calls.some(([call, on]) => call === 'task' && on));
const lostConfirmation = fixture({ desired: true, task: true, lateTaskFailure: true });
await Promise.all([lostConfirmation.press(false), lostConfirmation.context.heal()]);
assert.deepEqual(lostConfirmation.state(), [true, false], 'queued healing must not restore a task removed before confirmation failed');
assert.equal(lostConfirmation.context.bootOn.value, false);
assert.match(lostConfirmation.context.errMsg.value, /confirmation lost/);
assert.deepEqual(lostConfirmation.calls, [['task', false], ['readback']]);
assert.equal(lostConfirmation.context.bootRetry.value, false, 'UI should retain the requested OFF direction');
await lostConfirmation.context.retry({});
assert.deepEqual(lostConfirmation.state(), [false, false], 'retry should save OFF without turning the task back on');
assert.deepEqual(lostConfirmation.calls.slice(2), [['task', false], ['save', false], ['cue', 'DefaultOk']]);
assert.equal(lostConfirmation.context.bootRetry.value, null);
assert.equal(lostConfirmation.context.errMsg.value, '');
await lostConfirmation.context.retry({});
assert.equal(lostConfirmation.calls.length, 5, 'no retry should remain after success');
const stale=fixture();stale.rotate();await stale.press(true);
assert(!stale.calls.some(([call])=>['task','save','accept'].includes(call)), 'stale presentation submitted a control-center task write');
const staleRetry=fixture({desired:true,task:true,lateTaskFailure:true});
await staleRetry.press(false);assert.equal(staleRetry.context.bootRetry.value,false);
const beforeRetry=staleRetry.calls.length;staleRetry.rotate({reread:true});await staleRetry.context.retry({});
assert.equal(staleRetry.calls.length,beforeRetry,'old retry borrowed a successor Ready');
const committed=fixture({rotateAfterSave:true});
await committed.press(true);
assert.deepEqual(committed.state(),[true,true], 'already committed task or preference must not be reverted');
assert.equal(committed.context.bootOn.value,true,'independent read should reflect the committed scheduler state');
assert.equal(committed.context.bootRetry.value,null,'revoked receipt must not grant a retry');
assert(!committed.calls.some(([call])=>call==='accept'),'late success was credited to a retired gesture');
console.log('PASS: control-center task persistence, serialization and same-direction retry; stale switch/retry denied');

// Use the production refresh and permit, with all scheduler I/O held in memory.
const refreshSource = select(source('src/views/PowerView.vue').split('<script setup lang="ts">')[1].split('</script>')[0], 'scheduledTaskPresentationPower', 'readRefresh');
const permitSource = select(source('src/bridge/powerLifecycleState.ts'), 'isSharedPowerLifecycleAdmitted', 'sharedPowerWriteScope', 'formatPowerOperationKey', 'sharedPowerOperationKey', 'captureSharedPowerPublicationPermit');
for (const mode of ['pending-at-start', 'late-failure', 'republished', 'current-failure', 'settings-failure', 'settings-fallback']) {
  const settingsFailure = mode === 'settings-failure' || mode === 'settings-fallback';
  const ready = { phase: 'ready', known: true, hardwareWritesAllowed: true, generation: 3,
    suspendSerial: 1, observedNotificationSequence: 7, publicationRevision: 9 };
  let live = mode === 'pending-at-start' ? { ...ready, notificationPending: true } : ready;
  const taskCalls = [], settingsReads = [];
  let rejectDesktop;
  const desktop = mode === 'late-failure' || mode === 'republished' ? new Promise((_, reject) => { rejectDesktop = reject; }) : null;
  const taskRead = name => async () => { taskCalls.push(name); return false; };
  const ctx = vm.createContext({
    getSharedPowerLifecycle: () => live,
    refreshRevision: 0, fanBootSettingRevision: 0, desktopBootSettingRevision: 0, networkBootSettingRevision: 0,
    steamOverlayBootRevision: 0, gameBarControllerRevision: 0, steamOverlayReadbackPending: false,
    canRefresh: () => true, taskSwitchState() {}, tasks: {}, searchPresentationCurrent: undefined,
    gameBarPresentationCurrent: undefined, DESKTOP_MODE_BOOT_TASK: 'desktop',
    taskExists: async name => {
      taskCalls.push(name);
      if (name === 'desktop' && desktop) return desktop;
      if (name === 'desktop' && mode === 'current-failure') throw Error('scheduler failure');
      return false;
    },
    readNetworkAccelerationStartup: taskRead('network'), readBootMirrorState: taskRead('control-center'),
    readBootRtssState: taskRead('rtss'), readHardwareGpuSchedule: taskRead('gpu'), readGameBarControllerEnabled: taskRead('game-bar'),
    readSettingsSection: async (section, options) => {
      settingsReads.push(section);
      if (mode === 'settings-failure' || (mode === 'settings-fallback' && options?.requireReady)) throw Error('settings read failed');
      return { fanControl: true, steamOverlayOnBoot: true };
    },
    ...Object.fromEntries(['busy', 'refreshReadFailed', 'steamCommunityBoot', 'searchSt', 'bootOn', 'rtssBootOn',
      'fanControlOnBoot', 'steamOverlayOnBoot', 'gpuScheduleReadFailed', 'hardwareGpuSchedule', 'desktopBootOn',
      'gameBarControllerKnown', 'gameBarControllerOn'].map(key => [key, { value: false }])),
  });
  vm.runInContext(ts.transpile(`${permitSource}\n${refreshSource}`), ctx);
  const pending = ctx.readRefresh();
  if (desktop) {
    live = mode === 'republished' ? { ...ready, publicationRevision: 10 } :
      { ...ready, phase: 'suspended', hardwareWritesAllowed: false, observedNotificationSequence: 8 };
    rejectDesktop(Error('retired scheduler failure'));
  }
  await pending;
  assert.deepEqual(taskCalls, mode === 'pending-at-start' ? [] : [
    '节能-能源之星','内存-开机自动内存清理并关闭','network','control-center','rtss','gpu','desktop','game-bar',
  ], mode);
  assert.deepEqual(settingsReads,['startupDesired'],mode);
  assert.equal(ctx.refreshReadFailed.value, mode === 'current-failure' || settingsFailure, mode);
  assert.equal(ctx.fanControlOnBoot.value, !settingsFailure, mode);
  assert.equal(ctx.gameBarControllerKnown.value, mode === 'current-failure' || settingsFailure, mode);
  if (settingsFailure) assert.equal(ctx.steamOverlayOnBoot.value,false,mode);
}
console.log('PASS: startup read status follows current power admission and preserves independent settings failures');

// The same startupDesired field must not flip on the fan page just because
// a failed read returned a temporary view of the document.
const fanScript = source('src/views/FanView.vue').split('<script setup lang="ts">')[1].split('</script>')[0];
const fanRefresh = select(fanScript,'refreshFanBootAutoStart');
for (const initial of [false,true]) {
  let fail = true;
  const fan = vm.createContext({
    fanBootSettingRevision:0, fanBootSettingBusy:false, fanBootAutoStart:{value:initial},
    readSettingsSection: async (key, options) => {
      assert.equal(key,'startupDesired');
      if (fail && options?.requireReady) throw Error('fixture backup not committed');
      return {fanControl:!initial};
    },
  });
  vm.runInContext(ts.transpile(fanRefresh),fan);
  await fan.refreshFanBootAutoStart();
  assert.equal(fan.fanBootAutoStart.value,initial,'fan page adopted a fallback switch');
  fail=false;
  await fan.refreshFanBootAutoStart();
  assert.equal(fan.fanBootAutoStart.value,!initial);
}
console.log('PASS: fan page keeps the last confirmed boot/wake switch until a healthy read');
