import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const { transformSync } = createRequire(import.meta.url)('esbuild');
const source = readFileSync(new URL('../src/views/SettingsView.vue', import.meta.url), 'utf8');
const start = source.indexOf('async function exportAllLogs(');
const end = source.indexOf('function describeUnverifiedLogArchive(', start);
assert(start >= 0 && end > start);
const code = transformSync(source.slice(start, end) + '\nexportAllLogs;', { loader: 'ts' }).code;
const wire = { powerScope: [1, 2, 3], powerPublicationRevision: 4 };
const path = 'G:/synthetic.zip';
const diagnostics = readFileSync(new URL('../src/bridge/fanDiagnostics.ts', import.meta.url), 'utf8');
const fanBridge = diagnostics.slice(diagnostics.indexOf('export async function exportFanDiagnosticLogs('), diagnostics.indexOf('\n/**', diagnostics.indexOf('export async function exportFanDiagnosticLogs('))).replace('export async', 'async');
const fanAction = source.slice(source.indexOf('async function exportFanLogs('), source.indexOf('async function toggleInputDiagnosticLogging('));
const formatFailure = source.slice(source.indexOf('function describeLogExportFailure('), source.indexOf('function describeUnverifiedLogArchive('));
assert(fanBridge && fanAction && formatFailure);
const fanCode = transformSync([fanBridge, fanAction, formatFailure, 'exportFanLogs;'].join('\n'), { loader: 'ts' }).code;

for (const name of ['no-admission', 'retired', 'committed-late']) {
  let sent = 0, consumed = 0, remembered = 0, live = true;
  const status = { value: '' }, busy = { value: false };
  const run = runInNewContext(code, {
    detailLogStatus: status, detailLogBusy: busy, detailMaintenanceBusy: { value: false },
    settingsFeedbackEpoch: 1, settingsActive: { value: false },
    captureKeyFeedbackPopupActivation: () => ({}),
    captureSharedPowerPublicationPermit: () => name === 'no-admission' ? null : { wire, current: () => live },
    tdpDiagnosticDeliveryFailures: () => 0, tdpDiagnosticDeliveryEvidence: () => null,
    frontendDiagnosticDeliveryFailures: () => 0, frontendDiagnosticDeliveryEvidence: () => null,
    getBootModeStartupEvidence: () => null,
    getSharedPowerLifecycleDiagnostics: () => ({}), performance: { now: () => 100 },
    takeOrdinaryExportReplyEvidence: () => ++consumed,
    rememberOrdinaryExportReply: () => { ++remembered; },
    invoke: async (command, args) => {
      ++sent;
      assert.equal(command, 'logs.exportAll');
      assert.equal(args.powerScope, wire.powerScope);
      assert.equal(args.powerPublicationRevision, wire.powerPublicationRevision);
      live = false;
      return name === 'retired' ? { ok: false, reason: 'power-transition' } : { ok: true, path };
    },
  });
  await run({ currentTarget: {} });
  assert.equal(sent, name === 'no-admission' ? 0 : 1);
  assert.equal(consumed, sent);
  assert.equal(remembered, sent);
  assert.equal(busy.value, false);
  if (name === 'committed-late') assert(status.value.includes(path));
  else assert.match(status.value, /唤醒后重新导出/);
  console.log('PASS', name);
}

for (const name of ['no-admission', 'stale-before-send', 'retired', 'committed-late']) {
  let sent = 0, live = name !== 'stale-before-send';
  const status = { value: '' }, busy = { value: false };
  const run = runInNewContext(fanCode, {
    isNativeRuntime: true, fanLogStatus: status, fanLogBusy: busy,
    captureSharedPowerPublicationPermit: () => name === 'no-admission' ? null : { wire, current: () => live },
    invoke: async (command, args) => {
      ++sent;
      assert.equal(command, 'fanLog.export');
      assert.equal(args, wire);
      live = false;
      return name === 'retired' ? { ok: false, reason: 'power-transition' } : { ok: true, path };
    },
  });
  await run();
  assert.equal(sent, name === 'retired' || name === 'committed-late' ? 1 : 0);
  assert.equal(busy.value, false);
  if (name === 'committed-late') assert(status.value.includes(path));
  else assert.match(status.value, /唤醒后重新导出/);
  console.log('PASS fan', name);
}

const clearBridge = diagnostics.slice(diagnostics.indexOf('export async function clearFanDiagnosticLogs('), diagnostics.indexOf('export interface FanDiagnosticExportResult')).replace('export async', 'async');
const clearAction = source.slice(source.indexOf('async function clearFanLogs('), source.indexOf('async function exportFanLogs('));
assert(clearBridge && clearAction);
const clearCode = transformSync([clearBridge, clearAction, 'clearFanLogs;'].join('\n'), { loader: 'ts' }).code;
for (const name of ['no-admission', 'stale-before-send', 'retired-before-write', 'partial', 'committed-late']) {
  let sent = 0, live = name !== 'stale-before-send';
  const status = { value: '' }, busy = { value: false };
  const run = runInNewContext(clearCode, {
    isNativeRuntime: true, fanLogStatus: status, fanLogBusy: busy,
    captureSharedPowerPublicationPermit: () => name === 'no-admission' ? null : { wire, current: () => live },
    invoke: async (command, args) => {
      ++sent;
      assert.equal(command, 'fanLog.clear');
      assert.equal(args, wire);
      live = false;
      return name === 'committed-late' ? { ok: true, cleared: 4 }
        : { ok: false, reason: 'power-transition', cleared: name === 'partial' ? 1 : 0 };
    },
  });
  await run();
  assert.equal(sent, name === 'no-admission' || name === 'stale-before-send' ? 0 : 1);
  assert.equal(busy.value, false);
  if (name === 'committed-late') assert.equal(status.value, '风扇日志已清空');
  else if (name === 'partial') assert.match(status.value, /已清空 1 个日志文件/);
  else assert.match(status.value, /唤醒后重新清空/);
  console.log('PASS fan clear', name);
}

const api = readFileSync(new URL('../src/bridge/api.ts', import.meta.url), 'utf8');
const domain = api.slice(api.indexOf('export const domainLogs ='), api.indexOf('export const os =')).replace('export const', 'const');
const detailToggle = source.slice(source.indexOf('async function toggleDetailLogging('), start);
for (const [label, snippet, expression] of [
  ['domain', domain, 'domainLogs.setEnabled'], ['detail', detailToggle, 'toggleDetailLogging'],
]) {
  assert(snippet);
  const toggleCode = transformSync(`${snippet}\n${expression};`, { loader: 'ts' }).code;
  for (const scenario of ['not-ready', 'retired', 'confirmed-late']) {
    let live = scenario !== 'not-ready', sent = 0, accepted = 0;
    const enabled = { value: false }, busy = { value: false }, error = { value: '' };
    const toggle = runInNewContext(toggleCode, {
      captureSharedPowerPublicationPermit: () => live ? { wire, current: () => live } : null,
      detailLoggingEnabled: enabled, detailLogBusy: busy, detailMaintenanceBusy: { value: false }, errMsg: error,
      settingsFeedbackEpoch: 0, detailLogReadRevision: 0, loadDetailLogging() {},
      invoke: async (command, args) => {
        ++sent;
        assert.equal(command, 'logs.domainSetEnabled');
        assert.equal(args.domain, 'virtual');
        assert.equal(args.enabled, true);
        assert.equal(args.powerScope, wire.powerScope);
        assert.equal(args.powerPublicationRevision, wire.powerPublicationRevision);
        live = false;
        return scenario === 'retired' ? { ok: false, reason: 'power-transition' } : { ok: true, gyro: true, virtual: true };
      },
    });
    if (label === 'domain') {
      if (scenario === 'confirmed-late') assert.equal((await toggle('virtual', true)).virtual, true);
      else await assert.rejects(toggle('virtual', true), /唤醒后重试/);
    } else {
      await toggle(true, () => ++accepted);
      assert.equal(enabled.value, false);
      assert.equal(accepted, 0);
      assert.equal(busy.value, false);
      if (scenario === 'confirmed-late') assert.equal(error.value, '');
      else assert.match(error.value, /唤醒后重试/);
    }
    assert.equal(sent, scenario === 'not-ready' ? 0 : 1);
    console.log('PASS log toggle', label, scenario);
  }
}

{
  const fragment = source.slice(source.indexOf('const detailLoggingEnabled = ref(false);'), start);
  const program = transformSync(fragment, { loader: 'ts' }).code;
  const ref = value => ({ value });
  let publication = 4, activate, notify, maintenanceChanged;
  const calls = [];
  const context = { ref, settingsActive: ref(true), settingsSection: ref('diagnostics'), settingsFeedbackEpoch: 0,
    isUiVisible: () => true, errMsg: ref(''),
    watch(target, callback) { if (Array.isArray(target)) activate = callback; else maintenanceChanged = callback; },
    onSharedPowerLifecycle(callback) { notify = callback; return () => {}; },
    captureSharedPowerPublicationPermit: () => {
      const revision = publication;
      return revision && { operationKey: String(revision), wire: { ...wire, powerPublicationRevision: revision }, current: () => revision === publication };
    },
    invoke: (command) => new Promise(resolve => calls.push({ command, resolve })),
  };
  const panel = runInNewContext(program + '\n({loadDetailLogging, detailLoggingEnabled, detailMaintenanceBusy});', context);
  activate([true, 'diagnostics'], undefined, () => {});
  assert.equal(calls.length, 1);
  publication = 0;
  notify();
  assert.equal(calls.length, 1);
  publication = 5;
  notify();
  notify();
  assert.equal(calls.length, 2);
  calls[1].resolve({ virtual: true });
  await new Promise(resolve => setImmediate(resolve));
  calls[0].resolve({ virtual: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.detailLoggingEnabled.value, true, 'retired diagnostic read must not replace successor Ready');
  console.log('PASS diagnostic log read ordering after Ready');

  // An old read can settle after maintenance completes under the same permit.
  const preMaintenance = panel.loadDetailLogging();
  assert.equal(calls.length, 3);
  panel.detailMaintenanceBusy.value = true;
  maintenanceChanged(true);
  await panel.loadDetailLogging();
  assert.equal(calls.length, 3, 'maintenance must defer diagnostic reads');
  panel.detailMaintenanceBusy.value = false;
  maintenanceChanged(false);
  assert.equal(calls.length, 4, 'maintenance completion must read the confirmed state');
  calls[3].resolve({ virtual: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.detailLoggingEnabled.value, false);
  calls[2].resolve({ virtual: true });
  await preMaintenance;
  assert.equal(panel.detailLoggingEnabled.value, false, 'late pre-maintenance read must not replace the confirmed state');
  console.log('PASS diagnostic log read ordering after maintenance');
}
