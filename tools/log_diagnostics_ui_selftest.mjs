/** Diagnostic log UI: no popup/extra toggle feedback; export result below card buttons.
 * Compiles real Vue SFC and production handlers with fixture IPC/dialog only.
 * No YMCC, hardware, user configuration, native dialogs, or release builds run.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const { ref } = require('vue');
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');
const { transformSync } = require('esbuild');
const sourcePath = path.join(root, 'src/views/SettingsView.vue');
const bound = fs.readFileSync(sourcePath);
const source = bound.toString('utf8').replace(/^\uFEFF/, '');
const { descriptor, errors } = parse(source, { filename: sourcePath });
const sectionStart = descriptor.scriptSetup.content.indexOf('const detailLoggingEnabled = ref(false);');
const sectionEnd = descriptor.scriptSetup.content.indexOf('// 版本号：', sectionStart);
assert(sectionStart >= 0 && sectionEnd > sectionStart, 'Missing production diagnostic log UI section');
const section = descriptor.scriptSetup.content.slice(sectionStart, sectionEnd);
const compiled = transformSync(`${section}\nexport { detailLogCardStatus, detailLogManualNotice, detailLoggingEnabled, detailLogBusy, detailLogStatus, loadDetailLogging, refreshUnconfirmedDetailLog, toggleDetailLogging, exportAllLogs };`, { loader: 'ts', format: 'cjs' }).code;
const passed = [];

async function check(name, fn) { await fn(); passed.push(name); }
function fixture(handler, getBootModeStartupEvidence = () => ({schema:1,stage:'steam-startup',outcome:'power-retired'})) {
  const calls = [], messages = [], errMsg = ref('');
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports, ref, errMsg, Error, String, tdpDiagnosticDeliveryFailures: () => 0, tdpDiagnosticDeliveryEvidence: () => ({schema:1,inFlightRequests:0}),
    frontendDiagnosticDeliveryFailures: () => 0, frontendDiagnosticDeliveryEvidence: () => ({schema:1,failureCount:0,channels:[]}),
    getSharedPowerLifecycleDiagnostics: () => ({}),
    getRendererFanWritesEvidence:()=>({detail:{invoked:2}}),getRendererFanGateReadEvidence: () => 'timeout',getRendererFanGateEvidence: () => ({enabled:true,observed:true}), getBootModeStartupEvidence,
    captureKeyFeedbackPopupActivation: () => null, settingsFeedbackEpoch: 0,
    takeOrdinaryExportReplyEvidence: () => null, rememberOrdinaryExportReply: () => {},
    performance, settingsActive: ref(true), settingsSection: ref('diagnostics'), isUiVisible: () => true, watch() {},
    captureSharedPowerPublicationPermit: () => ({ wire: { powerScope: [1, 2, 3], powerPublicationRevision: 4 }, current: () => true }),
    observeDetailGateStage() {}, observeDetailGateRecovery() { return () => {}; }, IpcTimeoutError: class {}, adoptUnifiedDiagnosticGate() {}, sendKeyFeedback() {},
    invoke: async (...args) => { calls.push(args); return handler(...args); },
    dialog: { message: async (...args) => { messages.push(args); throw new Error('Unexpected popup'); } },
  }, { filename: sourcePath });
  return { ...module.exports, calls, messages, errMsg };
}
const successfulArchive = { ok: true, path: 'X:\\fixture\\YeManCC-logs.zip', count: 7 };
const exportText = `日志 ZIP 已导出到桌面（本次收集 7 个日志文件）：${successfulArchive.path}`;
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

// Use the same production export handler as the UI tests, with a live fixture
// getter. Forward the actual request handed to the inert archive IPC port.
export async function captureBootExport(getEvidence) {
  assert.equal(typeof getEvidence,'function');
  let observation;
  const f=fixture(async()=>successfulArchive,()=> {
    assert.equal(observation,undefined);
    observation=getEvidence();
    return observation;
  });
  await f.exportAllLogs({currentTarget:null});
  assert.equal(f.calls.length,1);
  const [command,args]=f.calls[0];
  assert.equal(command,'logs.exportAll');
  assert(observation && args.bootModeStartup===observation);
  assert.equal(f.detailLogStatus.value,exportText);
  assert.equal(f.messages.length,0);
  return JSON.parse(JSON.stringify(args));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
try {
  await check('real-vue-script-and-template-compile', () => {
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id: 'diagnostic-log-ui-selftest' });
    transformSync(script.content, { loader: 'ts', format: 'esm' });
    const template = compileTemplate({ source: descriptor.template.content, filename: sourcePath, id: 'diagnostic-log-ui-selftest', compilerOptions: { bindingMetadata: script.bindings } });
    assert.deepEqual(template.errors, []);
  });
  const exportFeedbackOnly = process.argv.includes('--export-feedback-only');
  if (exportFeedbackOnly) {
    for (const [name, extra, required, excluded] of [
      ['legacy-reply', {}, [], ['日志快照异常', '刷新失败']],
      ['zero-warnings', { snapshotWriterFlushFailures: 0 }, [], ['刷新失败']],
      ['flush-failed-with-retained-bytes', { snapshotWriterFlushFailures: 1 },
        ['1 个日志刷新失败，已保留可读取的内容', 'log-export-snapshot.json'], ['日志快照异常']],
      ['independent-warnings', { snapshotBoundaryWarnings: 2, snapshotInspectionFailures: 3, snapshotWriterFlushFailures: 1 },
        ['2 项日志快照异常', '3 项快照检查未完成', '1 个日志刷新失败'], []],
    ]) await check(name, async () => {
      const f = fixture(async () => ({ ...successfulArchive, ...extra }));
      await f.exportAllLogs({ currentTarget: null });
      assert(f.detailLogStatus.value.startsWith(exportText));
      for (const text of required) assert(f.detailLogStatus.value.includes(text), text);
      for (const text of excluded) assert(!f.detailLogStatus.value.includes(text), text);
      assert.equal(f.calls[0][0], 'logs.exportAll');
      assert.equal(f.detailLogBusy.value, false);
      assert.equal(f.messages.length, 0);
    });
  } else {
  await check('no-explanation-and-export-status-below-buttons-with-fixed-export-label', () => {
    const card = descriptor.template.content.match(/<section\b[^>]*aria-label="诊断日志"[^>]*>([\s\S]*?)<\/section>/)?.[1];
    assert(card);
    assert.equal((card.match(/<button\b/g) || []).length, 2);
    assert.equal((card.match(/<p\b/g) || []).length, 1);
    assert(card.includes('<p v-if="detailLogCardStatus()" class="muted body fan-log-status" role="status">{{ detailLogCardStatus() }}</p>'));
    assert(card.lastIndexOf('</button>') < card.indexOf('<p '));
    assert(card.includes('@click="exportAllLogs">导出日志</button>'));
    assert(card.includes('title="包含 Windows 电源报告查询"'));
    assert(!source.includes('默认只记录错误与关键事件（开关/连接/睡眠/故障）'));
    assert(!source.includes('detailLogExporting'));
    assert(!section.includes('dialog.message') && !section.includes('showDetailLogMessage'));
    assert(!section.includes('保存成功'));
  });
  await check('refresh-status-preserves-zip-result-without-extra-paragraph', async () => {
    const f = fixture(async () => ({virtual:false,gyro:false}));
    assert.equal(f.detailLogCardStatus(), '');
    f.detailLogManualNotice.value='refresh failed';
    assert.equal(f.detailLogCardStatus(), 'refresh failed');
    f.detailLogStatus.value=exportText;
    assert.equal(f.detailLogCardStatus(), 'refresh failed ' + exportText);
    await f.loadDetailLogging();
    assert.equal(f.detailLogCardStatus(), exportText);
    assert.equal(f.messages.length,0);
  });
  await check('default-off-no-export-status-and-load-is-read-only', async () => {
    const f = fixture(async () => ({ gyro: false, virtual: false }));
    assert.equal(f.detailLoggingEnabled.value, false);
    assert.equal(f.detailLogStatus.value, '');
    await f.loadDetailLogging();
    assert.equal(f.calls[0][0], 'logs.domainGetEnabled');
    assert.equal(f.detailLoggingEnabled.value, false);
    assert.equal(f.detailLogStatus.value, '');
    assert.equal(f.messages.length, 0);
  });
  await check('saved-on-state-loads-without-saving-or-extra-feedback', async () => {
    const f = fixture(async () => ({ virtual: true }));
    await f.loadDetailLogging();
    assert.equal(f.detailLoggingEnabled.value, true);
    assert.equal(f.calls.length, 1);
    assert.equal(f.detailLogStatus.value, '');
    assert.equal(f.messages.length, 0);
  });
  await check('toggle-on-only-updates-button-state', async () => {
    const f = fixture(async () => ({ ok: true, virtual: true }));
    await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    assert.equal(f.calls[0][0], 'logs.domainSetEnabled');
    assert.equal(JSON.stringify(f.calls[0][1]), '{"domain":"virtual","enabled":true,"powerScope":[1,2,3],"powerPublicationRevision":4}');
    assert.equal(f.detailLoggingEnabled.value, true);
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.detailLogStatus.value, '');
    assert.equal(f.errMsg.value, '');
    assert.equal(f.messages.length, 0);
  });
  await check('toggle-off-only-updates-button-state', async () => {
    const f = fixture(async () => ({ ok: true, virtual: false }));
    f.detailLoggingEnabled.value = true;
    await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    assert.equal(f.calls[0][1].enabled, false);
    assert.equal(f.detailLoggingEnabled.value, false);
    assert.equal(f.detailLogStatus.value, '');
    assert.equal(f.errMsg.value, '');
    assert.equal(f.messages.length, 0);
  });
  await check('settings-lock-timeout-keeps-runtime-and-no-success-cue',async()=>{
    for(const enabled of [true,false]) for(const locked of [true,false]){
      const f=fixture(async cmd=>cmd==='logs.domainGetEnabled'?{virtual:enabled,gyro:enabled}:
        {ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:enabled,gyro:enabled,
         hostFlagIssueV1:'input',...(locked?{settingsLockTimeoutV1:true}:{})});
      f.detailLoggingEnabled.value=!enabled;
      f.detailLogStatus.value=exportText;
      await f.toggleDetailLogging(enabled,()=>assert.fail('unexpected acknowledgement'));
      assert.equal(f.detailLoggingEnabled.value,enabled);
      assert.equal(f.calls.length,1);
      assert(f.errMsg.value.includes(enabled?'本次运行已开启':'本次运行已关闭'));
      assert(f.errMsg.value.includes('输入宿主'));
      assert.equal(f.errMsg.value.includes('等待配置锁超时'),locked);
      await f.loadDetailLogging();
      assert.equal(f.errMsg.value.includes('等待配置锁超时'),locked);
      assert.equal(f.detailLogStatus.value,exportText);
      assert.deepEqual(f.calls.map(c=>c[0]),['logs.domainSetEnabled','logs.domainGetEnabled']);
    }
  });
  await check('partial-host-sync-keeps-switch-and-save-result-without-replay', async () => {
    for (const enabled of [true,false]) for (const saved of [true,false]) {
      for (const issue of ['fan','input','both']) {
        let accepted=0;
        const f=fixture(async()=>({ok:saved,virtual:enabled,gyro:enabled,hostFlagIssueV1:issue,
          ...(!saved?{runtimeApplied:true,reason:'settings-save-unconfirmed'}:{})}));
        f.detailLogStatus.value=exportText;
        f.detailLoggingEnabled.value=!enabled;
        await f.toggleDetailLogging(enabled,()=>++accepted);
        assert.equal(f.detailLoggingEnabled.value,enabled);
        assert.equal(f.errMsg.value.includes('输入宿主'),issue!=='fan');
        assert.equal(f.errMsg.value.includes('风扇宿主'),issue!=='input');
        assert(f.errMsg.value.includes(saved?'开关已保存':'未能确认保存'));
        assert(f.errMsg.value.includes(enabled?'可能缺少':'可能继续'));
        assert.equal(f.detailLogStatus.value,exportText);
        assert.equal(f.calls.length,1);
        assert.equal(f.messages.length,0);
        assert.equal(accepted,0);
      }
    }
  });
  await check('toggle-preserves-previous-export-information', async () => {
    const f = fixture(async () => ({ ok: true, virtual: true }));
    f.detailLogStatus.value = exportText;
    await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    assert.equal(f.detailLogStatus.value, exportText);
    assert.equal(f.messages.length, 0);
  });
  await check('known-argument-rejections-do-not-replay-or-read', async () => {
    for (const reason of ['unknown-domain','enabled-boolean-required']) {
      const f = fixture(async () => ({ok:false,reason}));
      await f.toggleDetailLogging(true, () => assert.fail('unexpected acknowledgement'));
      assert.deepEqual(f.calls.map(c=>c[0]),['logs.domainSetEnabled']);
      assert.match(f.errMsg.value,/参数无效.*未更改/);
      assert.equal(f.detailLoggingEnabled.value,false);
    }
  });
  await check('unknown-failure-and-failed-read-show-only-in-page-uncertainty', async () => {
    const f = fixture(async () => ({ ok: false, reason: 'fixture-write-failed' }));
    await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    assert.deepEqual(f.calls.map(c=>c[0]),['logs.domainSetEnabled','logs.domainGetEnabled']);
    assert.match(f.errMsg.value,/未能确认保存.*待确认/);
    assert.doesNotMatch(f.errMsg.value,/fixture-write-failed/);
    assert.equal(f.detailLoggingEnabled.value, false);
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.detailLogStatus.value, '');
    assert.equal(f.messages.length, 0);
  });
  await check('runtime-applied-but-save-unconfirmed-shows-current-gate-without-success-or-retry', async () => {
    for (const enabled of [true,false]) {
      let accepted=0;
      const f=fixture(async () => ({ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,
        virtual:enabled,gyro:enabled}));
      f.detailLoggingEnabled.value=!enabled;
      await f.toggleDetailLogging(enabled,()=>++accepted);
      assert.equal(f.detailLoggingEnabled.value,enabled);
      assert(f.errMsg.value.includes(enabled?'本次运行已开启':'本次运行已关闭'));
      assert(f.errMsg.value.includes('重启'));
      assert.equal(accepted,0);
      assert.equal(f.calls.length,1);
      assert.equal(f.detailLogBusy.value,false);
    }
  });
  await check('inconsistent-runtime-applied-reply-cannot-change-switch', async () => {
    for (const patch of [{virtual:'true'},{gyro:false},{runtimeApplied:false},{reason:'other'}]) {
      const f=fixture(async () => ({ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,
        virtual:true,gyro:true,...patch}));
      await f.toggleDetailLogging(true,()=>assert.fail('false success'));
      assert.equal(f.detailLoggingEnabled.value,false);
      assert.deepEqual(f.calls.map(c=>c[0]),['logs.domainSetEnabled','logs.domainGetEnabled']);
      assert.equal(f.calls[1][2].timeoutMs,2000);
      assert(f.errMsg.value.includes('\u5f53\u524d\u72b6\u6001\u672a\u77e5'));
      assert.equal(f.messages.length,0);
    }
  });
  await check('unconfirmed-save-or-invalid-state-does-not-update-button', async () => {
    for (const response of [{ virtual: true }, { ok: true, virtual: 'true' }]) {
      const f = fixture(async () => response);
      await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
      assert(f.errMsg.value.startsWith('日志设置未能确认保存：'));
      assert.deepEqual(f.calls.map(c=>c[0]),['logs.domainSetEnabled','logs.domainGetEnabled']);
      assert.equal(f.detailLoggingEnabled.value, false);
      assert.equal(f.detailLogStatus.value, '');
      assert.equal(f.messages.length, 0);
    }
  });
  await check('gate-read-export-separates-display-and-never-copies-reply-text', async () => {
    for(const [value,lastRead,display] of [[{virtual:true,gyro:false},'conflict','unconfirmed'],
        [{ok:false,reason:'gate-busy'},'gate-busy','unconfirmed'],
        [{virtual:true,gyro:true,gateRetirementV1:'revoked'},'invalid','unconfirmed'],
        [{virtual:true,gyro:true,settingsLockTimeoutV1:true},'invalid','unconfirmed'],
        [{virtual:true,gyro:true,enabled:false},'invalid','unconfirmed'],
        [{virtual:false,path:'private'},'invalid','unconfirmed'],
        [{ok:false,reason:'gate-busy',enabled:false},'invalid','unconfirmed'],
        [{ok:false,reason:'gate-busy',extra:'private'},'invalid','unconfirmed'],
        [{ok:false,reason:'gate-busy',virtual:false,gyro:false},'invalid','unconfirmed'],
        [{ok:false,reason:'gate-busy',virtual:true,gyro:false},'invalid','unconfirmed'],
        [{ok:true,reason:'private',virtual:false,gyro:true},'invalid','unconfirmed'],
        [{ok:0,virtual:true,gyro:false},'invalid','unconfirmed'],
        [{virtual:1,reason:'private'},'invalid','unconfirmed'],[{virtual:false,gyro:false},'off','off']]){
      const f=fixture(async cmd=>cmd==='logs.domainGetEnabled'?value:successfulArchive);
      await f.loadDetailLogging();
      await f.exportAllLogs({currentTarget:null});
      assert.deepEqual(f.calls.map(c=>c[0]),['logs.domainGetEnabled','logs.exportAll']);
      assert.deepEqual({...f.calls[1][1].rendererGateReadV1},{lastRead,display,needsPair:lastRead==='conflict'});
      assert(!JSON.stringify(f.calls[1][1]).includes('private'));
    }
  });
  await check('manual-refresh-snapshot-is-read-only-and-replaced-by-passive-read', async () => {
    for (const value of [{virtual:true,gyro:true},{virtual:false,gyro:false},{ok:false,reason:'gate-busy'},
                         {virtual:true,gyro:false},{ok:false,reason:'private'}]) {
      const f=fixture(async cmd=>cmd==='logs.domainGetEnabled'?value:successfulArchive);
      await f.refreshUnconfirmedDetailLog();
      await f.exportAllLogs({currentTarget:null});
      const original=f.calls[1][1].rendererGateReadV1;
      assert.equal(original.manualRefreshV1,true);
      await f.loadDetailLogging();
      await f.exportAllLogs({currentTarget:null});
      assert.equal(original.manualRefreshV1,true);
      assert(!('manualRefreshV1' in f.calls[3][1].rendererGateReadV1));
      assert.deepEqual(f.calls.map(c=>c[0]),['logs.domainGetEnabled','logs.exportAll','logs.domainGetEnabled','logs.exportAll']);
    }
  });
  await check('split-gate-export-requires-pair-across-subsequent-single-bit-read', async () => {
    const replies=[{virtual:true,gyro:false},{virtual:true},{virtual:true,gyro:true}];
    const f=fixture(async cmd=>cmd==='logs.domainGetEnabled'?replies.shift():successfulArchive);
    for(const [lastRead,display,needsPair] of [['conflict','unconfirmed',true],
        ['pair-incomplete','unconfirmed',true],['on','on',false]]){
      await f.loadDetailLogging();
      await f.exportAllLogs({currentTarget:null});
      const args=f.calls.at(-1)[1];
      assert.deepEqual({...args.rendererGateReadV1},{lastRead,display,needsPair});
      assert.equal(args.rendererGateDisplayV1,needsPair?'unconfirmed':'read-pair');
      assert.equal(f.detailLoggingEnabled.value,!needsPair);
    }
    assert.equal(f.calls.filter(c=>c[0]==='logs.domainSetEnabled').length,0);
  });
  await check('ordinary-export-reports-one-zip-destination-and-input-log-count', async () => {
    const f = fixture(async () => successfulArchive);
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.calls[0][0], 'logs.exportAll');
    assert.deepEqual(Object.keys(f.calls[0][1]).sort(), [
      'bootModeStartup', 'frontendDiagnosticDeliveryEvidence', 'frontendDiagnosticDeliveryFailures', 'powerPublicationRevision', 'powerScope', 'priorOrdinaryExportReply', 'rendererFanGateReadV1', 'rendererFanGateV1', 'rendererFanWritesV1', 'rendererGateAppliedOrdinalV1', 'rendererGateDisplayV1', 'rendererGateDisplayWriteV1', 'rendererGateReadV1', 'sharedPowerLifecycleDiagnostics',
      'tdpDiagnosticDeliveryEvidence', 'tdpDiagnosticDeliveryFailures',
    ]);
    assert.deepEqual(f.calls[0][1].tdpDiagnosticDeliveryEvidence,{schema:1,inFlightRequests:0});
    assert.deepEqual(f.calls[0][1].frontendDiagnosticDeliveryEvidence,{schema:1,failureCount:0,channels:[]});
    assert.equal(f.calls[0][1].rendererGateDisplayV1,'unconfirmed');
    assert.equal(f.calls[0][1].rendererGateDisplayWriteV1,undefined);
    assert.equal(f.calls[0][1].rendererGateAppliedOrdinalV1,undefined);
    assert(!('rendererGateAppliedOrdinalV1' in JSON.parse(JSON.stringify(f.calls[0][1]))));
    assert.deepEqual({...f.calls[0][1].rendererGateReadV1},{lastRead:'not-observed',display:'unconfirmed',needsPair:false});
    assert.equal(f.calls[0][1].rendererFanWritesV1.detail.invoked,2);
    assert.equal(f.calls[0][1].rendererFanGateReadV1,'timeout');
    assert.deepEqual(f.calls[0][1].rendererFanGateV1,{enabled:true,observed:true});
    assert.deepEqual(f.calls[0][1].bootModeStartup,{schema:1,stage:'steam-startup',outcome:'power-retired'});
    assert.equal(f.calls[0][2].timeoutMs, 900000, '15-minute UI wait covers two five-minute attempts and snapshot work');
    assert.equal(f.detailLogStatus.value, exportText);
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.messages.length, 0);
  });
  await check('steam-complete-export-reports-copied-count-inline', async () => {
    const f = fixture(async () => ({ ...successfulArchive, steamLogs: { status: 'collected', copied: 45, skipped: 0, discoveryIssues: 0 } }));
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.detailLogStatus.value, exportText + '；Steam 日志已复制 45 个');
    assert.equal(f.messages.length, 0);
  });
  await check('steam-partial-export-cannot-look-complete', async () => {
    const f = fixture(async () => ({ ...successfulArchive, steamLogs: { status: 'snapshot-partial', copied: 44, skipped: 1, discoveryIssues: 0 } }));
    await f.exportAllLogs({ currentTarget: null });
    assert(f.detailLogStatus.value.includes('收集不完整（1 项）'));
    assert(f.detailLogStatus.value.includes('steam/steam-log-export.json'));
    assert.equal(f.detailLogBusy.value, false);
  });
  await check('steam-missing-installation-is-explicit-not-an-export-failure', async () => {
    const f = fixture(async () => ({ ...successfulArchive, steamLogs: { status: 'not-installed-or-unavailable', copied: 0, skipped: 0 } }));
    await f.exportAllLogs({ currentTarget: null });
    assert(f.detailLogStatus.value.includes('Steam 日志已复制 0 个（not-installed-or-unavailable）'));
    assert(!f.detailLogStatus.value.startsWith('导出失败'));
  });
  await check('export-failure-is-inline-and-clears-busy-state', async () => {
    const f = fixture(async () => ({ ok: false, reason: 'archive-failed-after-2-attempts' }));
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.detailLogStatus.value, '导出未完成：日志打包失败');
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.messages.length, 0);
  });
  await check('export-failure-preserves-native-stage-code-attempts-and-cleanup-warning', async () => {
    for (const [reason, lastError, win32Error, attempts] of [
      ['archive-failed', 'promote-failed', 183, 1],
      ['archive-failed-after-2-attempts', 'tar-exit-nonzero', 5, 2],
    ]) {
      const f = fixture(async () => ({ ok: false, reason, lastError, win32Error, attempts, cleanupOk: false }));
      await f.exportAllLogs({ currentTarget: null });
      assert.equal(f.detailLogStatus.value, `导出未完成：日志打包失败；失败阶段：${lastError}；Win32 代码：${win32Error}；尝试次数：${attempts}；临时文件清理未完成`);
      assert.equal(f.detailLogBusy.value, false);
      assert.equal(f.calls.length, 1, 'Showing native retry count must not retry the export');
      assert.equal(f.calls[0][0], 'logs.exportAll');
      assert.equal(f.messages.length, 0);
    }
  });
  await check('export-failure-fields-are-independent-and-zero-code-is-not-dropped', async () => {
    for (const [fields, detail] of [
      [{ lastError: 'setup-create-process' }, '失败阶段：setup-create-process'],
      [{ win32Error: 0 }, 'Win32 代码：0'],
      [{ attempts: 1 }, '尝试次数：1'],
      [{ cleanupOk: false }, '临时文件清理未完成'],
    ]) {
      const f = fixture(async () => ({ ok: false, ...fields }));
      await f.exportAllLogs({ currentTarget: null });
      assert(f.detailLogStatus.value.startsWith('导出未完成：'));
      assert(f.detailLogStatus.value.includes(detail), detail);
      assert(!f.detailLogStatus.value.includes('undefined'));
      assert.equal(f.detailLogBusy.value, false);
      assert.equal(f.calls.length, 1);
      assert.equal(f.messages.length, 0);
    }
  });
  await check('export-success-with-cleanup-and-attempt-metadata-keeps-original-feedback', async () => {
    const f = fixture(async () => ({ ...successfulArchive, attempts: 2, cleanupOk: true }));
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.detailLogStatus.value, exportText);
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.messages.length, 0);
  });
  await check('export-success-with-cleanup-failure-stays-success-with-inline-warning', async () => {
    const f = fixture(async () => ({ ...successfulArchive, cleanupOk: false }));
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.detailLogStatus.value, exportText + '；临时文件清理未完成');
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.calls.length, 1);
    assert.equal(f.messages.length, 0);
  });
  await check('successful-export-after-detailed-failure-clears-stale-diagnostics', async () => {
    let calls = 0;
    const f = fixture(async () => ++calls === 1 ? { ok: false, reason: 'archive-failed-after-2-attempts', lastError: 'publish-zip-failed', win32Error: 32, attempts: 2, cleanupOk: false } : successfulArchive);
    await f.exportAllLogs({ currentTarget: null });
    assert(f.detailLogStatus.value.includes('publish-zip-failed'));
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.detailLogStatus.value, exportText);
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.calls.length, 2);
    assert.equal(f.messages.length, 0);
  });
  await check('unconfirmed-export-or-missing-path-cannot-show-success', async () => {
    for (const response of [{ ok: true }, { path: successfulArchive.path }]) {
      const f = fixture(async () => response);
      await f.exportAllLogs({ currentTarget: null });
      assert(f.detailLogStatus.value.startsWith('导出结果未确认：'));
      assert.equal(f.messages.length, 0);
    }
  });
  await check('pending-export-uses-inline-progress-and-rejects-duplicate-actions', async () => {
    const pending = deferred();
    const f = fixture(() => pending.promise);
    f.detailLogStatus.value = 'old-export';
    const work = f.exportAllLogs({ currentTarget: null });
    assert.equal(f.detailLogBusy.value, true);
    assert.equal(f.detailLogStatus.value, '正在打包全部日志…');
    await f.exportAllLogs({ currentTarget: null });
    await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    assert.equal(f.calls.length, 1);
    pending.resolve(successfulArchive);
    await work;
    assert.equal(f.detailLogStatus.value, exportText);
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.messages.length, 0);
  });
  await check('pending-save-has-no-extra-feedback-and-rejects-duplicate-actions', async () => {
    const pending = deferred();
    const f = fixture(() => pending.promise);
    const work = f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    assert.equal(f.detailLogBusy.value, true);
    assert.equal(f.detailLogStatus.value, '');
    await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.calls.length, 1);
    pending.resolve({ ok: true, virtual: true });
    await work;
    assert.equal(f.detailLogStatus.value, '');
    assert.equal(f.messages.length, 0);
  });
  await check('snapshot-half-tail-warning-preserves-success-and-no-popup', async () => {
    const f = fixture(async () => ({ ok: true, path: 'C:\\fixture\\export.zip', count: 4, snapshotBoundaryWarnings: 1 }));
    await f.exportAllLogs({ currentTarget: null });
    assert(f.detailLogStatus.value.includes('已导出'));
    assert(f.detailLogStatus.value.includes('日志快照异常'));
    assert(f.detailLogStatus.value.includes('log-export-snapshot.json'));
    assert.equal(f.messages.length, 0);
  });
  await check('snapshot-inspection-failure-is-not-silently-complete', async () => {
    const f = fixture(async () => ({ ok: true, path: 'C:\\fixture\\export.zip', count: 4, snapshotInspectionFailures: 1 }));
    await f.exportAllLogs({ currentTarget: null });
    assert(f.detailLogStatus.value.includes('快照检查未完成'));
    assert.equal(f.messages.length, 0);
  });
  await check('export-transport-error-is-inline-without-popup', async () => {
    const f = fixture(async () => { throw 'fixture-transport-failed'; });
    await f.exportAllLogs({ currentTarget: null });
    assert.equal(f.detailLogStatus.value, '导出结果未确认：fixture-transport-failed');
    assert.equal(f.detailLogBusy.value, false);
    assert.equal(f.messages.length, 0);
  });
  await check('successful-toggle-clears-previous-save-error-without-success-message', async () => {
    const f = fixture(async () => ({ ok: true, virtual: true }));
    f.errMsg.value = '日志设置失败：fixture';
    await f.toggleDetailLogging(!f.detailLoggingEnabled.value, () => {});
    assert.equal(f.errMsg.value, '');
    assert.equal(f.detailLogStatus.value, '');
    assert.equal(f.messages.length, 0);
  });
  }
  await check('bound-view-unchanged-during-test', () => assert(bound.equals(fs.readFileSync(sourcePath))));
  const arg = process.argv.indexOf('--output-dir');
  const requestedOutput = arg < 0 ? null : process.argv[arg + 1];
  assert(arg < 0 || (requestedOutput && !requestedOutput.startsWith('--')), '--output-dir requires a directory');
  const report = {
    suite: 'Diagnostic log UI no-popup inline export feedback', selection: exportFeedbackOnly ? 'export-feedback-only' : 'all',
    passed: passed.length, failures: 0, cases: passed,
    sourcePath, sourceSha256: createHash('sha256').update(bound).digest('hex').toUpperCase(),
    scope: 'Compiled real Vue SFC and extracted production log handlers with fixture IPC/dialog',
    realProductOrHardwareExecuted: false, realUserSettingsRead: false, releasePackageRebuilt: false,
  };
  if (requestedOutput) {
    withHwinfoFixtureOutput(requestedOutput, 'diagnostic-log-ui', output => {
      fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    });
  }
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error('FAILED after', passed.length, 'checks:', error);
  process.exitCode = 1;
}
}
