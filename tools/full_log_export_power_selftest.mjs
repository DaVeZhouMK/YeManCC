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
      assert.equal(enabled.value, scenario === 'confirmed-late');
      assert.equal(accepted, Number(enabled.value));
      assert.equal(busy.value, false);
      if (!enabled.value) assert.match(error.value, /唤醒后重试/);
    }
    assert.equal(sent, scenario === 'not-ready' ? 0 : 1);
    console.log('PASS log toggle', label, scenario);
  }
}
