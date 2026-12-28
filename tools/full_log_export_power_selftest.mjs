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

for (const name of ['no-admission', 'retired', 'committed-late', 'pending-ready','pending-stale','pending-expired','pending-timeout','pending-mismatch','pending-hidden']) {
  const pending = name.startsWith('pending-');
  let confirms = 0, refreshes = 0;
  let sent = 0, consumed = 0, remembered = 0, live = true;
  const status = { value: '' }, busy = { value: false };
  const run = runInNewContext(code, {
    detailLogStatus: status, detailLogBusy: busy, detailMaintenanceBusy: { value: false },
    settingsFeedbackEpoch: 1, settingsActive: { value: false },
    captureKeyFeedbackPopupActivation: () => ({}),
    captureSharedPowerPublicationPermit: () => pending || name === 'no-admission' ? null : { wire, current: () => live },
    getSharedPowerLifecycle: () => ({scopeReadbackPending:pending}),
    sharedPowerOperationKey: () => pending ? 'original' : undefined,
    detailLoggingVisible: () => name !== 'pending-hidden' || !confirms,
    requestSharedPowerLifecycleReconcile: () => ++refreshes,
    confirmDetailLogPublication: async () => {
      ++confirms;
      return name === 'pending-timeout' ? 'deadline' : name === 'pending-mismatch' ? null : {
        wire, operationKey:name === 'pending-stale' ? 'new' : 'original', current:()=>name !== 'pending-expired',
      };
    },
    tdpDiagnosticDeliveryFailures: () => 0, tdpDiagnosticDeliveryEvidence: () => null,
    frontendDiagnosticDeliveryFailures: () => 0, frontendDiagnosticDeliveryEvidence: () => null,
    rendererGateRecheckV1:undefined, detailGateReadEvidence:()=>({lastRead:'not-observed',display:'unconfirmed',needsPair:false}), getRendererFanWritesEvidence:()=>null,getRendererFanGateReadEvidence:()=> 'not-observed', getRendererFanGateEvidence: () => ({enabled:false,observed:false}), getBootModeStartupEvidence: () => null,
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
  assert.equal(sent, name === 'no-admission' || (pending && name !== 'pending-ready') ? 0 : 1);
  assert.equal(confirms, Number(pending));
  assert.equal(refreshes, Number(name === 'retired' || (!sent && name !== 'pending-hidden')));
  assert.equal(consumed, sent);
  assert.equal(remembered, sent);
  assert.equal(busy.value, false);
  if (name === 'pending-hidden') assert.match(status.value,/未开始导出/);
  else if (name === 'committed-late' || name === 'pending-ready') assert(status.value.includes(path));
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
  let retired=0;
  const run = runInNewContext(clearCode, {
    retireFanDiagnosticBaseline:()=>{++retired;},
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
  assert.equal(retired,sent*2);
  if (name === 'committed-late') assert.equal(status.value, '风扇日志已清空');
  else if (name === 'partial') assert.match(status.value, /已清空 1 个日志文件/);
  else assert.match(status.value, /唤醒后重新清空/);
  console.log('PASS fan clear', name);
}

const api = readFileSync(new URL('../src/bridge/api.ts', import.meta.url), 'utf8');
const domain = api.slice(api.indexOf('export const domainLogs ='), api.indexOf('export const os =')).replace('export const', 'const');
{
  const getter=transformSync(domain+'\ndomainLogs.getEnabled;', {loader:'ts'}).code;
  for(const reply of [{ok:false,reason:'gate-busy'}, {gyro:false,virtual:true}, null,
                      {ok:false,reason:'gate-busy',gyro:false,virtual:false}, {gyro:true,virtual:true},
                      ...['enabled','path','gateRetirementV1','settingsLockTimeoutV1','appliedOrdinalV1','gateAdmissionV1','gateRefusalV1','runtimeApplied','hostFlagIssueV1'].map(key=>
                        ({gyro:false,virtual:false,[key]:null}))]) {
    let calls=0;
    const get=runInNewContext(getter,{invoke:async cmd=>{
      assert.equal(cmd,'logs.domainGetEnabled');++calls;return reply;
    }});
    if(reply?.gyro===true) assert.deepEqual({...await get()},reply);
    else await assert.rejects(get(),/暂未确认/);
    assert.equal(calls,1);
  }
}
{
  const setter=transformSync(domain+'\ndomainLogs.setEnabled;', {loader:'ts'}).code;
  for(const enabled of [true,false]){
    const good={ok:true,gyro:enabled,virtual:enabled};
    for(const [label,patch] of Object.entries({split:{gyro:!enabled},opposite:{gyro:!enabled,virtual:!enabled},
      retired:{gateRetirementV1:'revoked'},lock:{settingsLockTimeoutV1:true},fan:{enabled:!enabled},fanPath:{path:'private'},denial:{gateRefusalV1:'admission-rejected'},cause:{gateAdmissionV1:'publication'},
      rejected:{runtimeApplied:false},reason:{reason:'private'},ordinal:{appliedOrdinalV1:true},
      zero:{appliedOrdinalV1:0},unsafe:{appliedOrdinalV1:2**53},flag:{hostFlagIssueV1:'private'},
      null:null,legacy:{},current:{appliedOrdinalV1:2,hostFlagIssueV1:'fan'}})){
      let calls=0;
      const set=runInNewContext(setter,{captureSharedPowerPublicationPermit:()=>({wire,current:()=>true}),
        invoke:async(cmd,args)=>{
          assert.equal(cmd,'logs.domainSetEnabled');assert.equal(args.enabled,enabled);
          ++calls;return patch===null?null:{...good,...patch};
        }});
      if(label==='legacy'||label==='current')assert.deepEqual({...await set('gyro',enabled)},{gyro:enabled,virtual:enabled});
      else await assert.rejects(set('gyro',enabled),e=>!String(e).includes('private')&&/未能确认/.test(String(e)),label);
      assert.equal(calls,1);
    }
    for(const typed of [true,false]){
      const set=runInNewContext(setter,{captureSharedPowerPublicationPermit:()=>({wire,current:()=>true}),
        invoke:async()=>({ok:false,reason:'power-transition',gateRefusalV1:'retired-before-write',
          gateRetirementV1:typed?'revoked':'private'})});
      await assert.rejects(set('virtual',enabled),e=>!String(e).includes('private')&&
        (typed?/未更改/:/未能确认保存/).test(String(e)));
    }
    console.log('PASS strict domain gate setter',enabled);
  }
}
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
      captureSharedPowerPublicationPermit: () => live ? { operationKey:'1:2:3:0', wire, current: () => live } : null,
      observeDetailGateStage() {}, observeDetailGatePower(){return ()=>{};}, adoptUnifiedDiagnosticGate() {}, detailLoggingEnabled: enabled, detailLogBusy: busy, detailMaintenanceBusy: { value: false }, errMsg: error,
      detailLogWriteHistory:{value:''},settingsFeedbackEpoch: 0, detailLogReadRevision:1, detailLogAdoptedReadRevision:0, retireDetailLogRead() {return 1;}, detailLogNeedsReadback:{value:false}, loadDetailLogging() {},
      detailLogSnapshotPending:{value:false},detailLogPermitLost:'电源状态尚未确认，点击仅刷新状态。',detailLogUnconfirmed:()=>true,
      requestSharedPowerLifecycleReconcile() {},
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
      else await assert.rejects(toggle('virtual', true), e=>/电源/.test(e.message)&&!/唤醒/.test(e.message));
    } else {
      await toggle(true, () => ++accepted);
      assert.equal(enabled.value, false);
      assert.equal(accepted, 0);
      assert.equal(busy.value, false);
      if (scenario === 'confirmed-late') assert.equal(error.value, '');
      else { assert.match(error.value, /仅刷新/); assert.doesNotMatch(error.value,/唤醒/); }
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
  const context = { ref, adoptUnifiedDiagnosticGate() {}, settingsActive: ref(true), settingsSection: ref('diagnostics'), settingsFeedbackEpoch: 0,
    isUiVisible: () => true, errMsg: ref(''),
    requestSharedPowerLifecycleReconcile() {},
    watch(target, callback) { if (Array.isArray(target)) activate = callback; else maintenanceChanged = callback; },
    onSharedPowerLifecycle(callback) { notify = callback; return () => {}; },
    captureSharedPowerPublicationPermit: () => {
      const revision = publication;
      return revision && { operationKey: String(revision), wire: { ...wire, powerPublicationRevision: revision }, current: () => revision === publication };
    },
    invoke: (command) => new Promise(resolve => calls.push({ command, resolve })),
  };
  let clicks=0;
  context.feedbackOnSwitch=()=>{++clicks;};
  const panel = runInNewContext(program + '\n({loadDetailLogging, detailLoggingEnabled, detailMaintenanceBusy, onDetailLoggingClick, detailGateReadEvidence, detailLogRefreshing, detailLogPendingRead, detailLogCardStatus});', context);
  activate([true, 'diagnostics'], undefined, () => {});
  assert.equal(calls.length, 1);
  panel.onDetailLoggingClick({});
  assert.equal(clicks,0,'the unobserved initial false must not authorize a write');
  assert.equal(calls.length,1,'do not duplicate the pending first read');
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
  assert.deepEqual({...panel.detailGateReadEvidence()},{lastRead:'on',display:'on',needsPair:false,rendererGateDisplayV1:'read-single'});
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
  panel.onDetailLoggingClick({});
  assert.equal(clicks,1,'confirmed off can be toggled');
  publication=6;
  notify();
  calls[4].resolve({virtual:true,gyro:false});
  await new Promise(resolve=>setImmediate(resolve));
  panel.onDetailLoggingClick({});
  panel.onDetailLoggingClick({});
  assert.equal(panel.detailGateReadEvidence().lastRead,'pending');
  assert.equal(clicks,1,'a conflicting successor cannot authorize inversion of the previous value');
  assert.equal(calls.length,6);
  assert(calls.every(c=>c.command==='logs.domainGetEnabled'));
  calls[5].resolve({virtual:true,gyro:true});
  await new Promise(resolve=>setImmediate(resolve));
  panel.onDetailLoggingClick({});
  assert.equal(clicks,2);
  publication=0;
  notify();
  panel.onDetailLoggingClick({});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(clicks,2,'retired publication must not authorize a toggle');
  assert.equal(calls.length,6);
  console.log('PASS first read and publication changes cannot invert an unconfirmed switch');
  context.errMsg.value='';
  publication=7;notify();
  calls[6].resolve({virtual:false,gyro:true});
  await new Promise(resolve=>setImmediate(resolve));
  panel.onDetailLoggingClick({});
  assert.equal(panel.detailLogRefreshing.value,true);
  publication=8;notify();
  calls[8].resolve({virtual:false,gyro:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.detailLogRefreshing.value,false,'retired manual read cannot block current refresh');
  panel.onDetailLoggingClick({});
  assert.equal(calls.length,10);
  calls[7].resolve({virtual:false,gyro:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.detailLogRefreshing.value,true,'old finally must not clear new spinner');
  assert.equal(context.errMsg.value,'','retired read must not report a failure');
  assert.equal(panel.detailGateReadEvidence().lastRead,'pending');
  calls[9].resolve({virtual:true,gyro:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.detailLogRefreshing.value,false);
  assert.equal(panel.detailGateReadEvidence().display,'on');
  assert.equal(panel.detailGateReadEvidence().rendererGateDisplayV1,'read-pair');
  console.log('PASS stale manual read releases retry and leaves newer feedback alone');
  publication=9;notify();
  publication=0;notify();
  assert.equal(panel.detailLogPendingRead.value,0);
  assert.equal(panel.detailGateReadEvidence().lastRead,'no-permit');
  calls[10].resolve({virtual:true,gyro:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.detailGateReadEvidence().lastRead,'no-permit');
  activate([true,'diagnostics'],undefined,()=>{});
  assert.equal(panel.detailGateReadEvidence().lastRead,'no-permit');
  assert.equal(calls.length,11);
  assert(calls.every(c=>c.command==='logs.domainGetEnabled'));
  console.log('PASS no-permit observation replaces obsolete pending read without IPC');
  publication=10;notify();
  calls[11].resolve({virtual:false,gyro:true});
  await new Promise(resolve=>setImmediate(resolve));
  const originalInvoke=context.invoke;
  context.invoke=command=>{
    const pending=originalInvoke(command);
    if(calls.length===13){publication=11;notify();}
    return pending;
  };
  panel.onDetailLoggingClick({});
  assert.equal(calls.length,14);
  assert.equal(panel.detailLogRefreshing.value,false,'synchronous successor owns the read');
  calls[12].resolve({virtual:true,gyro:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.detailGateReadEvidence().lastRead,'pending');
  calls[13].resolve({virtual:false,gyro:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.detailGateReadEvidence().display,'off');
  assert(calls.every(c=>c.command==='logs.domainGetEnabled'));
  console.log('PASS synchronous read replacement cannot reclaim manual refresh');
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  for (const next of [true,false]) {
    const oldClicks=clicks;
    ++publication;notify();
    calls.at(-1).resolve({virtual:next,gyro:!next});await settle();
    assert.equal(panel.detailGateReadEvidence().lastRead,'conflict');
    panel.onDetailLoggingClick({});
    calls.at(-1).resolve({virtual:next});await settle();
    assert.equal(panel.detailGateReadEvidence().display,'unconfirmed','one bit cannot resolve a known split');
    assert.equal(panel.detailGateReadEvidence().lastRead,'pair-incomplete');
    assert.match(panel.detailLogCardStatus(),/缺少陀螺仪/);
    assert.equal(panel.detailGateReadEvidence().needsPair,true);
    ++publication;notify();
    calls.at(-1).resolve({virtual:!next});await settle();
    assert.equal(panel.detailGateReadEvidence().display,'unconfirmed','passive single read cannot clear split');
    panel.onDetailLoggingClick({});
    assert.equal(clicks,oldClicks,'click is still read-only');
    calls.at(-1).resolve({virtual:next,gyro:next});await settle();
    assert.equal(panel.detailGateReadEvidence().needsPair,false);
    assert.equal(panel.detailGateReadEvidence().display,next?'on':'off');
    panel.onDetailLoggingClick({});
    assert.equal(clicks,oldClicks+1);
  }
  ++publication;notify();
  const retired=calls.at(-1);
  ++publication;notify();
  retired.resolve({virtual:false,gyro:true});await settle();
  calls.at(-1).resolve({virtual:true});await settle();
  assert.equal(panel.detailGateReadEvidence().rendererGateDisplayV1,'read-single');
  assert.equal(panel.detailGateReadEvidence().needsPair,false);
  assert(calls.every(c=>c.command==='logs.domainGetEnabled'));
  console.log('PASS confirmed split requires paired readback; retired split cannot poison a successor');
}

// Real IPC retirement with an inert WebView and controlled deadlines.
{
  const diagJS=transformSync(readFileSync(new URL('../src/robust/frontendDiagnostics.ts',import.meta.url),'utf8'),
    {loader:'ts',format:'cjs'}).code;
  const ipcJS=transformSync(readFileSync(new URL('../src/bridge/ipc.ts',import.meta.url),'utf8'),
    {loader:'ts',format:'cjs'}).code;
  const panelJS=transformSync(source.slice(source.indexOf('const detailLoggingEnabled = ref(false);'),end),
    {loader:'ts'}).code;
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const lateModes=['late-success','late-runtime','late-hidden','late-maintenance','late-epoch'];
  for(const mode of ['stale-live-timeout','stale-live-error','stale-hidden-timeout','stale-epoch-error','stale-maintenance-timeout','stale-successor-error','stale-current-error','stale-current-timeout','invalid-split-on','invalid-split-off','invalid-split-existing','export-ready','export-read-busy','export-ready-timeout','export-ready-retired','export-ready-maintenance','export-ready-successor','recheck-retired-timeout','recheck-retired-error','recheck-timeout','recheck-busy','recheck-retired','recheck-conflict','recheck-on','parallel-runtime','parallel-host','parallel-opposite','parallel-argument','notice-on','notice-off','notice-host','notice-other','notice-runtime-host','reentry-pending','reentry-disable','reentry-revoked','reentry-hidden-after','reentry-settled','reentry-single','reentry-timeout','reentry-hidden','reentry-maintenance','prewrite-pair','paired-pending','paired-busy','paired-opposite','paired-runtime','paired-split','paired-agree','interleaved-disable-opposite','interleaved-success','interleaved-runtime','interleaved-legacy','interleaved-warning','recovery-next-pending','recovery-next-busy','recovery-warning','recovery-warning-timeout',
                     'denial-late-on','denial-late-off','denial-new-read','denial-pending-read','denial-new-message','denial-warn-admission','denial-warn-legacy','denial-warn-proof','denial-warn-exit','permit-lost-on','permit-lost-off','permit-sync','initial-timeout',...lateModes,'lost','lost-both','late-off','retired','hidden','maintenance','read-retired',
                     'read-busy','read-conflict','invalid-ack','ambiguous-refusal','flag-denial','flag-invalid','admission-on-success','admission-no-stage','cause-null','cause-array','cause-bool','cause-proto','cause-other','bad-stage','stage-on-success','partial-save','split-save','opposite-save','mixed-denial','missing-reason','unknown-denial-on','unknown-denial-off','applied-refusal','applied-bad','applied-split','foreign-fan','foreign-save','lock-success','lock-invalid','post-failed','native-error','opposite','normal']){
    const timers=new Map(),calls=[],stages=[],adopted=[];
    let receive,live=true,visible=true,accepted=0;
    const module={exports:{}};
    const webview={addEventListener:(_,fn)=>{receive=fn;},postMessage:msg=>{
      calls.push(msg);
      if(mode==='post-failed'&&calls.length===1)throw Error('private-test-message');
    }};
    runInNewContext(ipcJS,{module,exports:module.exports,window:{chrome:{webview}},
      setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}});
    const diag={exports:{}};
    runInNewContext(diagJS,{module:diag,exports:diag.exports,require:()=>({...module.exports,PersistentFrontendErrorLog:class {}})});
    const context={...module.exports,...diag.exports,ref:value=>({value}),settingsActive:{value:true},
      settingsSection:{value:'diagnostics'},isUiVisible:()=>visible,settingsFeedbackEpoch:1,errMsg:{value:''},
      watch(){},observeDetailGateStage:(enabled,stage,runtimeOnly)=>{
        stages.push(stage);return diag.exports.observeDetailGateStage(enabled,stage,runtimeOnly);
      },adoptUnifiedDiagnosticGate:b=>adopted.push(b),
      captureSharedPowerPublicationPermit:()=>live?{wire,current:()=>live,operationKey:'initial'}:null};
    Object.assign(context,{performance,captureKeyFeedbackPopupActivation:()=>null,sendKeyFeedback(){},
      tdpDiagnosticDeliveryFailures:()=>0,tdpDiagnosticDeliveryEvidence:()=>null,
      frontendDiagnosticDeliveryFailures:()=>0,
      getSharedPowerLifecycleDiagnostics:()=>null,takeOrdinaryExportReplyEvidence:()=>null,
      getRendererFanWritesEvidence:()=>null,getRendererFanGateReadEvidence:()=> 'not-observed',getRendererFanGateEvidence:()=>null,getBootModeStartupEvidence:()=>null,rememberOrdinaryExportReply(){}});
    const panel=runInNewContext(panelJS+'\n({toggleDetailLogging,detailLogBusy,detailLoggingEnabled,detailMaintenanceBusy,exportAllLogs,detailLogStatus,onDetailLoggingClick,detailLogNeedsReadback,detailLogRefreshing,loadDetailLogging,detailLogUnconfirmed,detailLogPendingRead,detailLogManualNotice,detailLogCardStatus,detailGateReadEvidence})',context);
    const requested=!['foreign-save','invalid-split-off','unknown-denial-off','notice-off','late-off','opposite-save','late-runtime','reentry-disable'].includes(mode);
    panel.detailLoggingEnabled.value=!requested;
    const reply=(n,result)=>receive({data:{id:calls[n].id,result}});
    const expire=async ms=>{
      assert.deepEqual([...timers.values()],[ms],mode);
      const fn=timers.keys().next().value;timers.delete(fn);fn();await flush();
    };
    function verifyRecheckWire(args){
      const source=args.frontendDiagnosticDeliveryEvidence;
      const event=args.rendererGateRecheckV1;
      if(event){
        const counts=source.rendererGateStagesV1[event.direction];
        assert.equal(counts.invoked,1);
        if(event.reply==='runtime-only'){
          assert.equal(counts.otherRejected,1);
          assert.equal(source.rendererGateRuntimeOnlyV1?.[event.direction],1,mode);
        }else assert.equal(counts[event.reply],1);
      }
      if(process.argv.includes('--recheck-wire'))
        console.log('RECHECK_WIRE '+JSON.stringify({mode,args}));
    }
    if(mode.startsWith('stale-')){
      const [,cause,failure]=mode.split('-');
      panel.onDetailLoggingClick({});await flush();
      assert.equal(calls[0].cmd,'logs.domainGetEnabled');
      if(cause==='live')live=false;
      if(cause==='hidden')visible=false;
      if(cause==='epoch')++context.settingsFeedbackEpoch;
      if(cause==='maintenance')panel.detailMaintenanceBusy.value=true;
      if(cause==='successor'){
        const next=panel.loadDetailLogging();
        reply(1,{virtual:true,gyro:true});await next;
      }
      if(failure==='timeout')await expire(2000);
      else receive({data:{id:calls[0].id,error:'private-read-failure'}});
      await flush();
      const report=panel.detailGateReadEvidence();
      assert.equal(report.lastRead,cause==='successor'?'on':cause==='current'?failure:'retired-'+failure,mode);
      assert.equal(report.display,cause==='successor'?'on':'unconfirmed');
      assert.equal(report.manualRefreshV1,cause==='successor'?undefined:true);
      assert.equal(panel.detailLogRefreshing.value,false);
      assert(!JSON.stringify(report).includes('private'));
      if(cause==='live')assert.match(panel.detailLogManualNotice.value,/读取已失效/);
      assert.equal(timers.size,0);
      assert.equal(calls.length,1+Number(cause==='successor'));
      assert(calls.every(c=>c.cmd==='logs.domainGetEnabled'));
      console.log('PASS read failure ownership',mode);
      continue;
    }
    if(mode.startsWith('reentry-')){
      const work=panel.toggleDetailLogging(requested,()=>++accepted);
      ++context.settingsFeedbackEpoch;
      context.errMsg.value='new view notice';
      const passive=panel.loadDetailLogging();
      const pending=mode==='reentry-pending';
      if(!pending){
        reply(1,{virtual:!requested,gyro:!requested});await passive;
        assert.equal(panel.detailLogUnconfirmed(),false);
      }
      if(mode==='reentry-revoked')live=false;
      if(mode==='reentry-hidden')visible=false;
      if(mode==='reentry-maintenance')panel.detailMaintenanceBusy.value=true;
      if(mode==='reentry-timeout')await expire(8000);
      else reply(0,{ok:true,virtual:true,gyro:false});
      await flush();
      const canRead=live&&visible&&!panel.detailMaintenanceBusy.value;
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainSetEnabled','logs.domainGetEnabled',
        ...(canRead?['logs.domainGetEnabled']:[])],mode);
      if(pending){
        reply(1,{virtual:false,gyro:false});await passive;
        assert.equal(panel.detailGateReadEvidence().lastRead,'pending');
        assert.deepEqual(adopted,[]);
      }
      assert(panel.detailLogNeedsReadback.value);
      if(mode==='reentry-hidden-after')visible=false;
      if(canRead)reply(2,mode==='reentry-single'?{virtual:true}:{virtual:requested,gyro:requested});
      await work;await flush();
      const confirmed=canRead && visible && mode!=='reentry-single';
      assert.equal(panel.detailLogUnconfirmed(),!confirmed);
      assert.equal(panel.detailLoggingEnabled.value,confirmed?requested:!requested);
      assert.equal(panel.detailGateReadEvidence().rendererGateDisplayV1,confirmed?'read-pair':'unconfirmed');
      assert.equal(panel.detailGateReadEvidence().rendererGateDisplayWriteV1,undefined);
      assert.equal(context.errMsg.value,'new view notice');
      assert.equal(accepted,0);
      assert.equal(panel.detailLogBusy.value,false);
      assert.equal(timers.size,0);
      assert.deepEqual(stages,['invoked','replyUnknown']);
      assert.equal(diag.exports.frontendDiagnosticDeliveryEvidence().rendererGateRecoveryV1.readback,'skipped');
      console.log('PASS lost gate reply after reentry',mode);
      continue;
    }
    if(mode.startsWith('invalid-split-')){
      const existing=mode==='invalid-split-existing';
      const work=existing?null:panel.toggleDetailLogging(requested,()=>++accepted);
      if(existing){
        const first=panel.loadDetailLogging();
        reply(0,{ok:true,virtual:true,gyro:false});await first;
        assert.equal(panel.detailGateReadEvidence().lastRead,'conflict');
      }
      for(const extra of [{ok:false,reason:'gate-busy'},{ok:false},{ok:1},{ok:true,reason:'private'}, {reason:null}]){
        const read=panel.loadDetailLogging();
        reply(calls.length-1,{virtual:requested,gyro:!requested,...extra});await read;
        assert.equal(panel.detailGateReadEvidence().lastRead,'invalid',mode);
        assert.equal(panel.detailLogNeedsReadback.value,existing);
        assert(panel.detailLogUnconfirmed());
        assert.deepEqual(adopted,[]);
      }
      if(existing){
        panel.onDetailLoggingClick({});
        reply(calls.length-1,{virtual:true});await flush();
        assert.equal(panel.detailGateReadEvidence().lastRead,'pair-incomplete');
        assert(panel.detailLogNeedsReadback.value);
        panel.onDetailLoggingClick({});
        reply(calls.length-1,{virtual:true,gyro:true});await flush();
      }else{
        reply(0,{ok:true,virtual:requested,gyro:requested});await work;
        assert.equal(calls.length,6,'an error is not a split recheck trigger');
      }
      assert.deepEqual(adopted,[requested]);
      assert.equal(accepted,Number(!existing));
      const task=panel.exportAllLogs({currentTarget:null});await flush();
      const args=calls.at(-1).args;
      assert.equal(args.rendererGateRecheckV1,undefined);
      assert.equal(args.rendererGateReadV1.lastRead,existing?'on':'invalid');
      assert.equal(args.rendererGateReadV1.display,requested?'on':'off');
      assert(!JSON.stringify(args).includes('private'));
      reply(calls.length-1,{ok:true,path:'fixture.zip',count:1});await task;
      assert.equal(calls.filter(c=>c.cmd==='logs.domainSetEnabled').length,Number(!existing));
      assert.equal(timers.size,0);
      console.log('PASS rejected read cannot create a split',mode);
      continue;
    }
    if(mode.startsWith('export-')){
      let confirm,cancelled=0;
      const current={generation:3,publicationRevision:11};
      Object.assign(context,{getSharedPowerLifecycle:()=>current,sharedPowerPublicationKey:r=>r.publicationRevision,
        setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},
        requestSharedPowerLifecycleReadyConfirmation:fn=>{confirm=fn;return ()=>++cancelled;}});
      const blocked=mode!=='export-read-busy';
      if(blocked){
        const write=panel.toggleDetailLogging(true,()=>++accepted);
        reply(0,{ok:false,reason:'power-transition',gateRefusalV1:'retired-before-write'});
        await flush();confirm(current);await write;
        assert(panel.detailLogUnconfirmed());
      }
      panel.onDetailLoggingClick({});await flush();
      assert(panel.detailLogRefreshing.value);
      const task=panel.exportAllLogs({currentTarget:null});await flush();
      assert.equal(calls[1].cmd,'logs.exportAll');
      const snapshot=calls[1].args.rendererGateReadV1;
      assert.equal(snapshot.lastRead,blocked?'manual-ready-pending':'pending');
      assert.equal(snapshot.display,'unconfirmed');
      assert.equal(snapshot.manualRefreshV1,true);
      panel.onDetailLoggingClick({});
      assert.equal(calls.length,2);
      if(!blocked){
        reply(0,{ok:false,reason:'gate-busy'});await flush();
        assert.match(panel.detailLogCardStatus(),/开关正忙/);
      }else{
        if(mode==='export-ready-retired')++context.settingsFeedbackEpoch;
        if(mode==='export-ready-maintenance')panel.detailMaintenanceBusy.value=true;
        if(mode==='export-ready-successor'){
          current.publicationRevision++;
          const passive=panel.loadDetailLogging();
          reply(2,{virtual:false,gyro:false});await passive;
        }
        if(mode==='export-ready-timeout'){
          const deadline=[...timers].find(([,ms])=>ms===1500)[0];deadline();
        }else confirm(current);
        await flush();
        assert.equal(cancelled,2);
        if(mode==='export-ready'){
          assert.equal(calls[2]?.cmd,'logs.domainGetEnabled');
          reply(2,{virtual:true,gyro:true});await flush();
          assert.deepEqual(adopted,[true]);
          assert.equal(panel.detailGateReadEvidence().display,'on');
        }else if(mode==='export-ready-successor'){
          assert.equal(calls.length,3);assert.deepEqual(adopted,[false]);
        }else{
          assert.equal(calls.length,2);assert(panel.detailLogUnconfirmed());
          if(mode==='export-ready-timeout')assert.match(panel.detailLogCardStatus(),/电源就绪超时/);
          else assert.equal(panel.detailGateReadEvidence().lastRead,'manual-ready-retired');
        }
      }
      assert.equal(snapshot.lastRead,blocked?'manual-ready-pending':'pending');
      assert.equal(snapshot.manualRefreshV1,true);
      assert.equal(panel.detailGateReadEvidence().manualRefreshV1,
        mode==='export-ready-successor'?undefined:true);
      assert.equal(panel.detailLogRefreshing.value,false);
      assert(panel.detailLogBusy.value);
      reply(1,{ok:true,path:'fixture.zip',count:1});await task;
      assert.match(panel.detailLogCardStatus(),/fixture.zip/);
      assert.equal(calls.filter(c=>c.cmd==='logs.domainSetEnabled').length,Number(blocked));
      assert.equal(timers.size+accepted,0);
      console.log('PASS pending gate refresh survives export',mode);
      continue;
    }
    if(mode.startsWith('recheck-')){
      const work=panel.toggleDetailLogging(true,()=>++accepted);
      const read=panel.loadDetailLogging();
      reply(1,{virtual:true,gyro:false});await read;
      reply(0,{ok:true,virtual:true,gyro:true});await work;
      const exported=async()=>{
        const action=panel.exportAllLogs({currentTarget:null});await flush();
        const args=calls.at(-1).args;
        reply(calls.length-1,{ok:true,count:1,path:'fixture.zip'});await action;
        verifyRecheckWire(args);
        return args.rendererGateRecheckV1;
      };
      const pending=await exported();
      assert.equal(pending.readback,'pending');
      if(mode==='recheck-retired-timeout'){live=false;await expire(2000);live=true;}
      else if(mode==='recheck-retired-error'){live=false;receive({data:{id:calls[2].id,error:'private'}});await flush();live=true;}
      else if(mode==='recheck-timeout')await expire(2000);
      else if(mode==='recheck-retired'){
        const later=panel.loadDetailLogging();
        reply(calls.length-1,{virtual:false,gyro:false});await later;
        assert.equal((await exported()).readback,'retired');
        reply(2,{virtual:true,gyro:true});
      }else reply(2,mode==='recheck-busy'?{ok:false,reason:'gate-busy'}:
        {virtual:true,gyro:mode!=='recheck-conflict'});
      await flush();
      const expected=mode==='recheck-busy'?'gate-busy':mode.slice(8);
      assert.equal((await exported()).readback,expected);
      assert.equal(pending.readback,'pending');
      assert.equal(calls.filter(c=>c.cmd==='logs.domainSetEnabled').length,1);
      assert.equal(accepted,0);
      assert.equal(timers.size,0);
      console.log('PASS direct gate recheck readback',mode);
      continue;
    }
    if(mode.startsWith('parallel-')){
      panel.detailLogStatus.value='prior export';
      const work=panel.toggleDetailLogging(true,()=>++accepted);
      context.errMsg.value='other settings warning';
      reply(0,mode==='parallel-runtime'?{ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,
        virtual:true,gyro:true,hostFlagIssueV1:'both'}:mode==='parallel-host'?
        {ok:true,virtual:true,gyro:true,hostFlagIssueV1:'fan'}:mode==='parallel-opposite'?
        {ok:true,virtual:false,gyro:false}:{ok:false,reason:'unknown-domain'});
      await work;
      assert.equal(context.errMsg.value,'other settings warning',mode);
      const expected=mode==='parallel-runtime'?/未能确认保存.*风扇宿主和输入宿主/:
        mode==='parallel-host'?/风扇宿主/:mode==='parallel-opposite'?/不一致/:/参数无效/;
      assert.match(panel.detailLogCardStatus(),expected);
      assert.match(panel.detailLogCardStatus(),/prior export/);
      assert.equal(accepted,0);
      assert.equal(calls.length,1);
      const read=panel.loadDetailLogging();
      reply(1,{virtual:false,gyro:false});await read;
      assert.equal(context.errMsg.value,'other settings warning');
      assert.match(panel.detailLogCardStatus(),expected);
      assert.doesNotMatch(panel.detailLogCardStatus(),/本次运行已开启|当前开关状态与请求不一致/);
      assert.equal(panel.detailLoggingEnabled.value,false);
      const next=panel.toggleDetailLogging(true,()=>++accepted);
      reply(2,{ok:true,virtual:true,gyro:true});await next;
      assert.equal(accepted,1);
      assert.equal(panel.detailLogCardStatus(),'prior export');
      assert.equal(timers.size,0);
      console.log('PASS concurrent setting feedback',mode);
      continue;
    }
    if(mode.startsWith('notice-')){
      const work=panel.toggleDetailLogging(requested,()=>++accepted);
      const runtime=mode!=='notice-host';
      const host=mode==='notice-host'||mode==='notice-runtime-host';
      reply(0,{ok:!runtime,virtual:requested,gyro:requested,
        ...(runtime?{reason:'settings-save-unconfirmed',runtimeApplied:true}:{}),
        ...(host?{hostFlagIssueV1:'fan'}:{})});
      await work;
      assert.equal(accepted,0);
      if(runtime)assert.match(context.errMsg.value,/本次运行已(开启|关闭)/);
      if(host)assert.match(context.errMsg.value,/风扇宿主/);
      const busy=panel.loadDetailLogging();
      assert.doesNotMatch(context.errMsg.value,/本次运行已(开启|关闭)|高频日志开关已保存/);
      assert.match(context.errMsg.value,/待确认/);
      reply(1,{ok:false,reason:'gate-busy'});await busy;
      assert(panel.detailLogUnconfirmed());
      const fresh=panel.loadDetailLogging();
      if(mode==='notice-other')context.errMsg.value='other setting';
      reply(2,{virtual:!requested,gyro:!requested});await fresh;
      assert.equal(panel.detailLoggingEnabled.value,!requested);
      assert.equal(panel.detailGateReadEvidence().rendererGateDisplayV1,'read-pair');
      if(mode==='notice-other')assert.equal(context.errMsg.value,'other setting');
      else {
        assert.doesNotMatch(context.errMsg.value,/待确认|本次运行已(开启|关闭)|高频日志开关已保存/);
        assert.match(context.errMsg.value,/已刷新/);
        if(runtime)assert.match(context.errMsg.value,/未能确认保存.*重启/);
        if(host)assert.match(context.errMsg.value,/风扇宿主/);
      }
      assert.deepEqual(adopted,[requested,!requested]);
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainSetEnabled','logs.domainGetEnabled','logs.domainGetEnabled']);
      assert.equal(timers.size,0);
      console.log('PASS gate warning follows fresh read',mode);
      continue;
    }
    if(mode==='prewrite-pair'){
      const first=panel.loadDetailLogging();
      reply(0,{virtual:true,gyro:true});await first;
      const disable=panel.toggleDetailLogging(false,()=>++accepted);
      reply(1,{ok:true,virtual:false,gyro:false,appliedOrdinalV1:1});await disable;
      assert.equal(accepted,1);
      assert.deepEqual(adopted,[true,false]);
      assert.equal(panel.detailGateReadEvidence().rendererGateDisplayV1,'write-confirmed');
      assert.equal(calls.length,2);
      assert.equal(timers.size,0);
      console.log('PASS pre-write pair does not block disable');
      continue;
    }
    if(mode.startsWith('paired-')){
      const write=panel.toggleDetailLogging(true,()=>++accepted);
      const agree=mode==='paired-agree';
      if(mode==='paired-split'){
        const split=panel.loadDetailLogging();
        reply(1,{virtual:true,gyro:false});await split;
        assert(panel.detailLogNeedsReadback.value);
      }
      const passive=panel.loadDetailLogging();
      reply(calls.length-1,{virtual:agree,gyro:agree});await passive;
      assert.deepEqual(adopted,[agree]);
      const successor=['paired-pending','paired-busy'].includes(mode) ? panel.loadDetailLogging() : null;
      if(mode==='paired-busy'){
        reply(calls.length-1,{ok:false,reason:'gate-busy'});
        await successor;
      }
      const before=calls.length;
      reply(0,mode==='paired-runtime'
        ? {ok:false,virtual:true,gyro:true,runtimeApplied:true,reason:'settings-save-unconfirmed',hostFlagIssueV1:'fan'}
        : {ok:true,virtual:true,gyro:true,appliedOrdinalV1:1});
      await flush();
      assert.equal(accepted,Number(agree),mode);
      assert.equal(calls.length,before+Number(!agree));
      if(!agree){
        assert.deepEqual(adopted,[false]);
        assert(panel.detailLogNeedsReadback.value);
        assert.equal(calls.at(-1).cmd,'logs.domainGetEnabled');
        if(mode==='paired-pending'){
          reply(before-1,{virtual:true,gyro:true});await successor;
          assert.deepEqual(adopted,[false]);
          assert(panel.detailLogNeedsReadback.value);
          assert.equal(panel.detailGateReadEvidence().lastRead,'pending');
        }
        reply(before,{virtual:true});await flush();
        assert(panel.detailLogUnconfirmed());
        panel.onDetailLoggingClick({});
        assert.equal(calls.at(-1).cmd,'logs.domainGetEnabled');
        reply(before+1,{virtual:false,gyro:false});await flush();
        assert.deepEqual(adopted,[false,false]);
        assert.equal(panel.detailGateReadEvidence().rendererGateDisplayWriteV1,undefined);
        assert.match(context.errMsg.value,/已刷新.*不一致/);
        assert.doesNotMatch(context.errMsg.value,/已请求重新读取|待确认/);
        if(mode==='paired-runtime')assert.match(context.errMsg.value,/保存.*风扇/);
      }
      await write;
      assert.equal(panel.detailLogUnconfirmed(),false);
      assert.equal(panel.detailLoggingEnabled.value,agree);
      assert.equal(calls.filter(c=>c.cmd==='logs.domainSetEnabled').length,1);
      assert.equal(timers.size,0);
      const task=panel.exportAllLogs({currentTarget:null});await flush();
      verifyRecheckWire(calls.at(-1).args);
      const event=calls.at(-1).args.rendererGateRecheckV1;
      if(agree)assert.equal(event,undefined);
      else assert.deepEqual({...event},{direction:'enable',reason:'read-opposes-reply',
        reply:mode==='paired-runtime'?'runtime-only':'confirmed',readback:'pair-incomplete'});
      reply(calls.length-1,{ok:true,path:'fixture.zip',count:1});await task;
      console.log('PASS paired read before write reply',mode);
      continue;
    }
    if(mode.startsWith('interleaved-')){
      const disable=mode==='interleaved-disable-opposite';
      panel.detailLoggingEnabled.value=disable;
      const write=panel.toggleDetailLogging(!disable,()=>++accepted);
      const passive=panel.loadDetailLogging();
      reply(1,{virtual:true,gyro:false});await passive;
      assert(panel.detailLogNeedsReadback.value);
      if(mode==='interleaved-warning')context.errMsg.value='other setting';
      reply(0,mode==='interleaved-runtime'
        ? {ok:false,virtual:true,gyro:true,runtimeApplied:true,reason:'settings-save-unconfirmed',hostFlagIssueV1:'fan'}
        : disable?{ok:true,virtual:true,gyro:true}
        : mode==='interleaved-legacy'?{ok:true,virtual:true}:{ok:true,virtual:true,gyro:true,appliedOrdinalV1:1});
      await flush();
      assert.equal(accepted,0,'a split cannot acknowledge a write');
      assert.deepEqual(adopted,[],'a split cannot update the fan cache');
      assert.equal(panel.detailLoggingEnabled.value,disable);
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainSetEnabled','logs.domainGetEnabled','logs.domainGetEnabled']);
      async function verifyExport(pending){
        const task=panel.exportAllLogs({currentTarget:null});await flush();
        const last=calls.at(-1);
        assert.equal(last.cmd,'logs.exportAll');
        verifyRecheckWire(last.args);
        assert.deepEqual({...last.args.rendererGateRecheckV1},{direction:disable?'disable':'enable',reason:'split',
          reply:disable?'opposite':mode==='interleaved-runtime'?'runtime-only':'confirmed',
          readback:pending?'pending':mode==='interleaved-legacy'?'pair-incomplete':'off'});
        assert.equal(last.args.rendererGateDisplayV1,pending?'unconfirmed':'read-pair');
        assert.equal(last.args.rendererGateReadV1.needsPair,pending);
        assert.equal(last.args.rendererGateReadV1.lastRead,pending?'pending':mode==='interleaved-legacy'?'on':'off');
        assert.equal(last.args.rendererGateDisplayWriteV1,undefined);
        assert.equal(last.args.rendererGateAppliedOrdinalV1,undefined);
        reply(calls.length-1,{ok:true,path:'fixture.zip',count:1});await task;
      }
      if(mode!=='interleaved-legacy')await verifyExport(true);
      if(mode==='interleaved-legacy'){
        reply(2,{virtual:true});await flush();
        assert(panel.detailLogUnconfirmed());
        panel.onDetailLoggingClick({});
        assert.equal(calls[3].cmd,'logs.domainGetEnabled');
        reply(3,{virtual:true,gyro:true});
      }else reply(2,{virtual:false,gyro:false});
      await write;await flush();
      assert.deepEqual(adopted,[mode==='interleaved-legacy']);
      assert.equal(panel.detailLogUnconfirmed(),false);
      assert.equal(calls.filter(c=>c.cmd==='logs.domainSetEnabled').length,1);
      assert.equal(accepted,0);
      assert.equal(timers.size,0);
      if(mode==='interleaved-runtime'){
        assert.match(context.errMsg.value,/保存/);
        assert.match(context.errMsg.value,/风扇宿主/);
      }
      if(mode==='interleaved-warning'){
        assert.equal(context.errMsg.value,'other setting');
        assert.match(panel.detailLogCardStatus(),/不一致/);
      }
      else assert.match(context.errMsg.value,/已刷新.*不一致/);
      await verifyExport(false);
      assert.equal(timers.size,0);
      console.log('PASS split before write reply',mode);
      continue;
    }
    if(mode.startsWith('recovery-')){
      const work=panel.toggleDetailLogging(true,()=>++accepted);
      await expire(8000);
      const recovery=()=>diag.exports.frontendDiagnosticDeliveryEvidence().rendererGateRecoveryV1;
      assert.equal(recovery().readback,'pending');
      if(mode.startsWith('recovery-warning')){
        context.errMsg.value='later unrelated warning';
        if(mode==='recovery-warning-timeout')await expire(2000);
        else reply(1,{virtual:true,gyro:true});
        await work;
        assert.equal(context.errMsg.value,'later unrelated warning',mode);
        assert.match(panel.detailLogCardStatus(),/未能确认保存/);
        assert.equal(recovery().readback,mode==='recovery-warning'?'on':'timeout');
        assert.equal(panel.detailLogUnconfirmed(),mode!=='recovery-warning');
      }else{
        const newer=panel.loadDetailLogging();
        reply(2,{virtual:true,gyro:true});await newer;
        assert(!panel.detailLogUnconfirmed());
        const newest=panel.loadDetailLogging();
        if(mode==='recovery-next-busy'){
          reply(3,{ok:false,reason:'gate-busy'});await newest;
        }
        reply(1,{virtual:false,gyro:false});await work;
        assert.equal(recovery().readback,'unconfirmed');
        assert(panel.detailLogUnconfirmed());
        assert.doesNotMatch(context.errMsg.value,/已读回/,mode);
        assert.match(context.errMsg.value,/当前状态未知/);
        if(mode==='recovery-next-busy')panel.onDetailLoggingClick({});
        reply(calls.length-1,{virtual:false,gyro:false});
        await newest;await flush();
        assert(!panel.detailLogUnconfirmed());
        assert(!panel.detailLoggingEnabled.value);
        assert.match(context.errMsg.value,/已读回/);
        assert.equal(recovery().readback,'unconfirmed');
        const recheck=panel.loadDetailLogging();
        assert(panel.detailLogUnconfirmed());
        assert.doesNotMatch(context.errMsg.value,/已读回/,'new read must retire the previous runtime message');
        reply(calls.length-1,{ok:false,reason:'gate-busy'});await recheck;
        assert.match(context.errMsg.value,/当前状态未知/);
        assert.equal(recovery().readback,'unconfirmed');
      }
      assert.equal(accepted+timers.size,0);
      assert.equal(calls[0].cmd,'logs.domainSetEnabled');
      assert(calls.slice(1).every(call=>call.cmd==='logs.domainGetEnabled'));
      assert.deepEqual(stages,['invoked','replyUnknown']);
      console.log('PASS recovery display ownership',mode);
      continue;
    }
    if(mode.startsWith('denial-')){
      const prior=mode==='denial-late-on';
      let changes=0;
      context.feedbackOnSwitch=()=>{++changes;};
      const grant=context.captureSharedPowerPublicationPermit();
      let generation=1;
      context.captureSharedPowerPublicationPermit=()=>{
        const owner=generation;
        return live?{...grant,operationKey:String(owner),current:()=>live&&generation===owner}:null;
      };
      const initial=panel.loadDetailLogging();
      reply(0,{virtual:prior,gyro:prior});await initial;
      assert(!panel.detailLogUnconfirmed());
      const action=panel.toggleDetailLogging(!prior,()=>++accepted);
      ++generation;
      let successor;
      if(mode==='denial-new-read'||mode==='denial-pending-read'){
        successor=panel.loadDetailLogging();
        if(mode==='denial-new-read'){
          reply(2,{virtual:true,gyro:true});await successor;
        }
      }else live=false;
      const parallel={
        'denial-new-message':[{gateRefusalV1:'retired-before-write',gateRetirementV1:'revoked'},/写入前.*许可已撤销/],
        'denial-warn-admission':[{gateRefusalV1:'admission-rejected',gateAdmissionV1:'generation'},/校验未通过.*电源代际已变化/],
        'denial-warn-legacy':[{},/未说明阶段/],
        'denial-warn-proof':[{gateRefusalV1:'missing-proof'},/缺少电源状态凭据/],
        'denial-warn-exit':[{gateRefusalV1:'exiting'},/正在退出/],
      }[mode];
      if(parallel)context.errMsg.value='later unrelated warning';
      reply(1,{ok:false,reason:'power-transition',
        ...(parallel?.[0]??(mode==='denial-late-off'?{}:{gateRefusalV1:'retired-before-write'}))});
      await action;
      assert.equal(panel.detailLogUnconfirmed(),mode!=='denial-new-read',mode);
      if(parallel){
        assert.equal(context.errMsg.value,'later unrelated warning');
        assert.match(panel.detailLogCardStatus(),parallel[1]);
        assert.match(panel.detailLogCardStatus(),/未重试.*未更改/);
      }
      if(mode==='denial-pending-read'){
        assert(panel.detailLogPendingRead.value);
        reply(2,{virtual:true,gyro:true});await successor;
      }else if(!successor){
        live=true;panel.onDetailLoggingClick({});
        assert.equal(calls[2].cmd,'logs.domainGetEnabled');
        reply(2,{virtual:!prior,gyro:!prior});await flush();
      }
      assert(!panel.detailLogUnconfirmed());
      assert.equal(panel.detailLoggingEnabled.value,!prior);
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainGetEnabled','logs.domainSetEnabled','logs.domainGetEnabled']);
      assert.deepEqual(stages,['invoked','powerRejected']);
      if(parallel){
        assert.equal(context.errMsg.value,'later unrelated warning');
        assert.match(panel.detailLogCardStatus(),parallel[1]);
        assert.doesNotMatch(panel.detailLogCardStatus(),/仅刷新|待确认/);
      }
      assert.equal(diag.exports.frontendDiagnosticDeliveryEvidence().rendererGatePowerV1.decision,
        mode==='denial-warn-proof'?'missing-proof':mode==='denial-warn-exit'?'exiting':'scope-unavailable');
      assert.equal(accepted+changes+timers.size,0);
      console.log('PASS delayed refusal ownership',mode);
      continue;
    }
    if(mode==='permit-sync'){
      const initial=panel.loadDetailLogging();
      reply(0,{virtual:true,gyro:true});await initial;
      let sync;
      context.requestSharedPowerLifecycleReconcile=()=>{
        assert(panel.detailLogUnconfirmed());
        live=true;
        sync=panel.loadDetailLogging();
      };
      live=false;
      await panel.toggleDetailLogging(false,()=>++accepted);
      assert(panel.detailLogPendingRead.value);
      context.errMsg.value='newer unrelated warning';
      reply(1,{virtual:false,gyro:false});
      assert.equal(await sync,'off');
      assert.equal(context.errMsg.value,'newer unrelated warning');
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainGetEnabled','logs.domainGetEnabled']);
      assert(!panel.detailLogUnconfirmed());
      assert.equal(accepted+timers.size,0);
      console.log('PASS synchronous reconcile owns fresh read and preserves later warning');
      continue;
    }
    if(mode.startsWith('permit-lost-')){
      const prior=mode==='permit-lost-on';
      let reconciles=0,changes=0;
      context.requestSharedPowerLifecycleReconcile=key=>{
        assert.equal(key,'diagnostic-log-no-permit');++reconciles;
      };
      context.feedbackOnSwitch=()=>{++changes;};
      const initial=panel.loadDetailLogging();
      reply(0,{virtual:prior,gyro:prior});await initial;
      assert(!panel.detailLogUnconfirmed());
      live=false;
      await panel.toggleDetailLogging(!prior,()=>++accepted);
      assert.equal(reconciles,1);
      assert(panel.detailLogUnconfirmed(),mode);
      assert.equal(panel.detailLogNeedsReadback.value,false);
      assert.match(context.errMsg.value,/电源状态尚未确认/);
      assert.deepEqual(stages,['noPermit']);
      live=true;
      panel.onDetailLoggingClick({});
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainGetEnabled','logs.domainGetEnabled']);
      reply(1,{virtual:!prior,gyro:!prior});await flush();
      assert(!panel.detailLogUnconfirmed());
      assert.equal(panel.detailLoggingEnabled.value,!prior);
      assert(!context.errMsg.value.includes('电源状态尚未确认'));
      assert.match(context.errMsg.value,/已刷新/);
      const check=panel.loadDetailLogging();
      assert.doesNotMatch(context.errMsg.value,/已刷新/,'a pending read cannot claim a confirmed display');
      reply(2,{ok:false,reason:'gate-busy'});await check;
      assert(panel.detailLogUnconfirmed());
      assert.doesNotMatch(context.errMsg.value,/已刷新/);
      context.errMsg.value='other settings warning';
      panel.onDetailLoggingClick({});
      reply(3,{ok:false,reason:'gate-busy'});await flush();
      assert.equal(context.errMsg.value,'other settings warning');
      assert.match(panel.detailLogManualNotice.value,/开关正忙/);
      panel.onDetailLoggingClick({});
      reply(4,{virtual:true,gyro:false});await flush();
      assert.match(panel.detailLogManualNotice.value,/不一致/);
      assert.equal(context.errMsg.value,'other settings warning');
      assert(calls.every(c=>c.cmd==='logs.domainGetEnabled'));
      assert.equal(changes+accepted+timers.size,0);
      console.log('PASS lost permit does not invert stale switch',mode);
      continue;
    }
    if(mode==='initial-timeout'){
      let changes=0;
      context.feedbackOnSwitch=()=>{++changes;};
      const initial=panel.loadDetailLogging();
      assert(panel.detailLogPendingRead.value);
      panel.onDetailLoggingClick({});
      assert.equal(calls.length,1);
      await expire(2000);
      assert.equal(await initial,'timeout');
      assert.equal(panel.detailLogPendingRead.value,0);
      assert(panel.detailLogUnconfirmed());
      panel.onDetailLoggingClick({});
      assert.equal(changes,0);
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainGetEnabled','logs.domainGetEnabled']);
      reply(1,{virtual:true,gyro:true});
      await flush();
      assert(!panel.detailLogUnconfirmed());
      assert.equal(panel.detailLoggingEnabled.value,true);
      assert.equal(context.errMsg.value,'');
      assert.deepEqual(stages,[]);
      assert.equal(timers.size,0);
      console.log('PASS initial IPC timeout and read-only refresh');
      continue;
    }
    const work=panel.toggleDetailLogging(requested,()=>++accepted);
    assert.equal(calls.length,1);assert.equal(panel.detailLogBusy.value,true);
    assert.deepEqual([...timers.values()],mode==='post-failed'?[]:[8000],mode);
    if(lateModes.includes(mode)){
      if(mode==='late-hidden')visible=false;
      else if(mode==='late-maintenance')panel.detailMaintenanceBusy.value=true;
      else if(mode==='late-epoch')++context.settingsFeedbackEpoch;
      else live=false;
      const runtime=mode==='late-runtime';
      reply(0,{ok:!runtime,virtual:requested,gyro:requested,
        ...(runtime?{reason:'settings-save-unconfirmed',runtimeApplied:true}:{})});
      await work;
      assert.equal(accepted,0);
      assert.equal(panel.detailLoggingEnabled.value,!requested);
      assert.equal(panel.detailLogNeedsReadback.value,true,mode);
      assert.equal(calls.length,mode==='late-epoch'?2:1);
      assert.deepEqual(stages,['invoked',runtime?'otherRejected':'confirmed']);
      live=visible=true;
      panel.detailMaintenanceBusy.value=false;
      if(mode!=='late-epoch')panel.onDetailLoggingClick({});
      assert.equal(calls[1].cmd,'logs.domainGetEnabled');
      reply(1,{virtual:requested});
      await flush();
      assert.equal(panel.detailLogNeedsReadback.value,true);
      panel.onDetailLoggingClick({});
      reply(2,{virtual:requested,gyro:requested});
      await flush();
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainSetEnabled','logs.domainGetEnabled','logs.domainGetEnabled']);
      assert.equal(panel.detailLogNeedsReadback.value,false);
      assert.equal(panel.detailLoggingEnabled.value,requested);
      assert.equal(accepted,0);
      assert.equal(timers.size,0);
      console.log('PASS stale gate receipt',mode);
      continue;
    }
    if(mode==='post-failed')await flush();
    else if(mode==='native-error')receive({data:{id:calls[0].id,error:'private-test-message'}});
    else if(mode==='normal')reply(0,{ok:true,virtual:true,gyro:true});
    else if(mode==='opposite')reply(0,{ok:true,virtual:false,gyro:false});
    else if(mode==='lock-success')reply(0,{ok:true,virtual:true,gyro:true,settingsLockTimeoutV1:true});
    else if(mode==='lock-invalid')reply(0,{ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:true,gyro:true,settingsLockTimeoutV1:1});
    else if(mode==='foreign-fan')reply(0,{ok:true,virtual:true,gyro:true,enabled:false});
    else if(mode==='foreign-save')reply(0,{ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:false,gyro:false,path:'private-test-message'});
    else if(mode==='invalid-ack')reply(0,{ok:true,virtual:true,gyro:false});
    else if(mode==='ambiguous-refusal')reply(0,{ok:false,reason:'power-transition',runtimeApplied:true});
    else if(mode==='flag-denial')reply(0,{ok:false,reason:'power-transition',hostFlagIssueV1:'input'});
    else if(mode==='flag-invalid')reply(0,{ok:true,virtual:true,gyro:true,hostFlagIssueV1:'private-test-message'});
    else if(mode==='bad-stage')reply(0,{ok:false,reason:'power-transition',gateRefusalV1:'private-test-message'});
    else if(mode==='admission-on-success')reply(0,{ok:true,virtual:true,gyro:true,gateAdmissionV1:'publication'});
    else if(mode==='admission-no-stage')reply(0,{ok:false,reason:'power-transition',gateAdmissionV1:'publication'});
    else if(mode.startsWith('cause-'))reply(0,{ok:false,reason:'power-transition',gateRefusalV1:'admission-rejected',
      gateAdmissionV1:({'cause-null':null,'cause-array':['publication'],'cause-bool':true,'cause-proto':'constructor','cause-other':'private-test-message'})[mode]});
    else if(mode==='stage-on-success')reply(0,{ok:true,virtual:true,gyro:true,gateRefusalV1:'exiting'});
    else if(mode==='applied-refusal')reply(0,{ok:false,reason:'power-transition',appliedOrdinalV1:1});
    else if(mode==='applied-bad')reply(0,{ok:true,virtual:true,gyro:true,appliedOrdinalV1:true});
    else if(mode==='applied-split')reply(0,{ok:true,virtual:true,gyro:false,appliedOrdinalV1:2});
    else if(mode==='partial-save')reply(0,{ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:true});
    else if(mode==='split-save')reply(0,{ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:true,gyro:false});
    else if(mode==='opposite-save')reply(0,{ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:true,gyro:true});
    else if(mode==='mixed-denial')reply(0,{ok:false,reason:'test',virtual:true});
    else if(mode==='missing-reason')reply(0,{ok:false});
    else if(mode.startsWith('unknown-denial-'))reply(0,{ok:false,reason:'private-test-message'});
    else {
      if(mode==='retired')++context.settingsFeedbackEpoch;
      if(mode==='hidden')visible=false;
      if(mode==='maintenance')panel.detailMaintenanceBusy.value=true;
      await expire(8000);
    }
    await flush();
    const reread=!['normal','opposite','retired','hidden','maintenance'].includes(mode);
    assert.deepEqual(calls.map(c=>c.cmd),reread?['logs.domainSetEnabled','logs.domainGetEnabled']:['logs.domainSetEnabled'],mode);
    if(reread){
      assert.deepEqual([...timers.values()],[2000]);
      assert.equal(diag.exports.frontendDiagnosticDeliveryEvidence().rendererGateRecoveryV1.readback,'pending');
      if(mode==='read-retired')live=false;
      if(mode==='lost-both')await expire(2000);
      else if(mode==='read-busy')reply(1,{ok:false,reason:'gate-busy'});
      else reply(1,{virtual:requested,gyro:mode==='read-conflict'?!requested:requested});
    }
    await work;
    const applied=mode==='normal'||(reread&&!['read-busy','read-conflict','read-retired','lost-both'].includes(mode));
    assert.equal(panel.detailLoggingEnabled.value,applied?requested:!requested,mode);
    assert.equal(panel.detailLogNeedsReadback.value,!applied && mode!=='opposite',mode);
    assert.equal(panel.detailLogUnconfirmed(),!applied && mode!=='opposite',mode);
    assert.equal(accepted,Number(mode==='normal'));
    assert.equal(panel.detailLogBusy.value,false);
    assert.equal(context.errMsg.value==='',mode==='normal'||mode==='retired',mode);
    assert.equal(timers.size,0);
    if(reread) assert.match(context.errMsg.value,/日志设置未能确认保存/);
    if(mode.startsWith('unknown-denial-'))assert.doesNotMatch(context.errMsg.value,/private-test-message/);
    assert.deepEqual(stages,['invoked',mode==='normal'?'confirmed':mode==='opposite'?'opposite':'replyUnknown']);
    const evidence=()=>diag.exports.frontendDiagnosticDeliveryEvidence().rendererGateRecoveryV1;
    if(mode==='normal'||mode==='opposite')assert.equal(evidence(),undefined);
    else {
      const cause=['post-failed','native-error'].includes(mode)?mode:
        ['invalid-ack','ambiguous-refusal','flag-denial','flag-invalid','admission-on-success','admission-no-stage','cause-null','cause-array','cause-bool','cause-proto','cause-other','bad-stage','stage-on-success','partial-save','split-save','opposite-save','mixed-denial','missing-reason','unknown-denial-on','unknown-denial-off','applied-refusal','applied-bad','applied-split','foreign-fan','foreign-save','lock-success','lock-invalid'].includes(mode)?'invalid-reply':'timeout';
      const readback=!reread?'skipped':mode==='lost-both'?'timeout':
        ['read-busy','read-conflict','read-retired'].includes(mode)?'unconfirmed':requested?'on':'off';
      assert.deepEqual({...evidence()},{direction:requested?'enable':'disable',invocation:1,initialInvocation:1,cause,readback});
      evidence().cause='private-test-message';
      assert(!JSON.stringify(diag.exports.frontendDiagnosticDeliveryEvidence()).includes('private-test-message'));
    }
    const before=adopted.length;
    reply(0,{ok:true,virtual:!requested,gyro:!requested});
    if(reread)reply(1,{virtual:!requested,gyro:!requested});
    await flush();
    assert.equal(adopted.length,before);
    assert.equal(panel.detailLoggingEnabled.value,applied?requested:!requested);
    if(mode==='lost-both'||mode==='read-busy'){
      const busy=mode==='read-busy';
      const again=panel.exportAllLogs({currentTarget:null});
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainSetEnabled','logs.domainGetEnabled','logs.exportAll']);
      assert.deepEqual([...timers.values()],[900000]);
      assert.equal(calls[2].args.rendererGateDisplayV1,'unconfirmed');
      assert.equal(calls[2].args.rendererGateDisplayWriteV1,undefined);
      assert.deepEqual({...calls[2].args.rendererGateReadV1},{lastRead:busy?'gate-busy':'timeout',display:'unconfirmed',needsPair:true});
      assert.deepEqual({...calls[2].args.frontendDiagnosticDeliveryEvidence.rendererGateRecoveryV1},{...evidence()});
      reply(2,{ok:true,path,count:1});
      await again;
      assert(panel.detailLogStatus.value.includes(path));
      assert.equal(panel.detailLogBusy.value,false);
      // A delayed reply and an export cannot authorize inversion of the old UI value.
      assert(panel.detailLogNeedsReadback.value);
      panel.onDetailLoggingClick({});
      panel.onDetailLoggingClick({});
      assert.equal(panel.detailLogRefreshing.value,true);
      assert.equal(panel.detailLogBusy.value,false);
      assert.equal(calls.length,4);
      assert.equal(calls[3].cmd,'logs.domainGetEnabled');
      await expire(2000);
      assert.equal(panel.detailLogRefreshing.value,false);
      assert(panel.detailLogNeedsReadback.value);
      assert.match(panel.detailLogManualNotice.value,/读取高频日志开关超时/);
      assert.doesNotMatch(panel.detailLogManualNotice.value,/电源/);
      assert(panel.detailLogStatus.value.includes(path));
      const automatic=panel.loadDetailLogging();
      assert.equal(panel.detailLogManualNotice.value,'');
      reply(4,{virtual:true});
      await automatic;
      assert(panel.detailLogNeedsReadback.value,'one domain cannot resolve an ambiguous write');
      panel.onDetailLoggingClick({});
      reply(5,{virtual:true,gyro:true,reason:'power-transition'});
      await flush();
      assert(panel.detailLogNeedsReadback.value,'an error must not resolve unknown state');
      panel.onDetailLoggingClick({});
      for(const extra of [{gateRefusalV1:'retired-before-write'},{gateAdmissionV1:'publication'},
                          {runtimeApplied:true},{hostFlagIssueV1:'fan'},{runtimeApplied:null}]){
        reply(calls.length-1,{virtual:true,gyro:true,...extra});
        await flush();
        assert(panel.detailLogNeedsReadback.value,'a write-only field cannot confirm a read');
        assert.equal(adopted.length,before);
        panel.onDetailLoggingClick({});
      }
      reply(calls.length-1,{virtual:true,gyro:true});
      await flush();
      assert.equal(panel.detailLogNeedsReadback.value,false);
      assert.equal(panel.detailLoggingEnabled.value,true);
      assert.equal(panel.detailLogRefreshing.value,false);
      assert.match(context.errMsg.value,/\u91cd\u542f/);
      assert.equal(calls.filter(c=>c.cmd==='logs.domainSetEnabled').length,1);
      assert(calls.slice(3).every(c=>c.cmd==='logs.domainGetEnabled'));
      assert.equal(accepted,0);
      assert.equal(evidence().readback,busy?'unconfirmed':'timeout','later manual reads cannot rewrite the original recovery');
      assert.equal(timers.size,0);
    }
    console.log('PASS actual gate IPC deadline',mode);
  }
}

// Use the real shared renderer authority, not an always-current permit.
// Only the Native ports are inert; no actual log settings are changed.
{
  const diagnosticsSource=readFileSync(new URL('../src/robust/frontendDiagnostics.ts',import.meta.url),'utf8');
  const diagnosticsJS=transformSync(diagnosticsSource,{loader:'ts',format:'cjs'}).code;
  const powerSource = readFileSync(new URL('../src/bridge/powerLifecycleState.ts', import.meta.url), 'utf8');
  const powerJS = transformSync(powerSource, { loader:'ts', format:'cjs' }).code;
  const fragment = source.slice(source.indexOf('const detailLoggingEnabled = ref(false);'), start);
  const panelJS = transformSync(fragment, {loader:'ts'}).code;
  const flush = () => new Promise(resolve => setImmediate(resolve));
  for (const scenario of ['late-proof-hidden','late-proof-return','late-proof-pending','late-proof-read','late-proof-newer','late-proof-same-view',
                          'exiting','missing-proof','admission-rejected','retired-before-write','exit-after-retry','repeat-admission','repeat-retired',
                          'missed-publication','switch-off','new-wake','notification','same-revision',
                          'hidden','transport','second-denial','no-admission','page-entry',
                          'read-timeout','mismatch-confirmation','stale-mismatch','mismatch-other-warning','mismatch-after-refresh','retired-during-read','suspend-serial','denied-read','other-denial','opposite','malformed','runtime-only','runtime-after-retry','partial-after-retry','mixed-enable','mixed-disable','mixed-extra','mixed-retirement','mixed-stage','mixed-prototype']) {
    let fact = {known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,
      generation:3,suspendSerial:2,observedNotificationSequence:7,publicationRevision:11};
    if (scenario==='no-admission') fact.hardwareWritesAllowed=false;
    let writes=[],reads=0,gateReads=0,accepted=0,visible=true,activate,cleanup,retry,releasePower,holdPower=false;
    let releaseWrite,releaseRead,holdRead=false;
    const ipc = {on:()=>()=>{},async invoke(cmd,args) {
      if (cmd==='power.lifecycle') {
        ++reads;
        if(holdPower)return new Promise(resolve=>{releasePower=()=>resolve({...fact});});
        if(reads>1&&scenario==='retired-during-read')++context.settingsFeedbackEpoch;
        if(reads>1&&scenario==='read-timeout')return new Promise(()=>{});
        return {...fact};
      }
      if (cmd==='logs.domainGetEnabled') {
        ++gateReads;
        if(holdRead)return new Promise(resolve=>{releaseRead=()=>resolve({virtual:false,gyro:false});});
        return {virtual:false};
      }
      assert.equal(cmd,'logs.domainSetEnabled');
      writes.push(args);
      if (['exiting','missing-proof'].includes(scenario) || scenario==='exit-after-retry' && writes.length===2)
        return {ok:false,reason:'power-transition',gateRefusalV1:scenario==='missing-proof'?'missing-proof':'exiting'};
      if ((scenario==='repeat-admission' || scenario==='repeat-retired') && writes.length===2)
        fact.publicationRevision=13; // another missed notification during the retry
      if (scenario.startsWith('late-proof-'))
        return new Promise(resolve=>{releaseWrite=()=>resolve({ok:false,reason:'power-transition',gateRefusalV1:'retired-before-write'});});
      if (scenario==='stale-mismatch')
        return {ok:false,reason:'power-transition',gateRefusalV1:'retired-before-write'};
      if (scenario==='repeat-admission' || scenario==='repeat-retired')
        return {ok:false,reason:'power-transition',gateRefusalV1:scenario==='repeat-admission'?'admission-rejected':'retired-before-write',
          ...(scenario==='repeat-admission'?{gateAdmissionV1:writes.length===1?'publication':'recheck-scope'}:
            {gateRetirementV1:writes.length===1?'snapshot-unavailable':'revoked'})};
      if (['admission-rejected','retired-before-write'].includes(scenario) && writes.length===1)
        return {ok:false,reason:'power-transition',gateRefusalV1:scenario};
      if (scenario==='partial-after-retry' && writes.length===2)
        return {ok:false,reason:'settings-save-unconfirmed',virtual:true,gyro:true};
      if (scenario==='runtime-only' || (scenario==='runtime-after-retry' && writes.length===2))
        return {appliedOrdinalV1:73,ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:args.enabled,gyro:args.enabled};
      if (['mixed-retirement','mixed-stage','mixed-prototype'].includes(scenario) && writes.length===1)
        return {ok:false,reason:'power-transition',
          gateRefusalV1:scenario==='mixed-stage'?'admission-rejected':'retired-before-write',
          gateRetirementV1:scenario==='mixed-stage'?'revoked':scenario==='mixed-prototype'?'constructor':'private-value'};
      if (scenario.startsWith('mixed-') && writes.length===1)
        return {ok:false,reason:'power-transition',gateRefusalV1:'retired-before-write',
          ...(scenario==='mixed-extra'?{futureOutcome:'private-value'}:{enabled:args.enabled,path:null})};
      if (scenario==='transport') throw Error('no reply');
      if (scenario==='other-denial') return {ok:false,reason:'unknown-domain'};
      if (scenario==='opposite') return {ok:true,virtual:!args.enabled};
      if (scenario==='malformed') return {ok:true,virtual:1};
      if (scenario==='hidden') visible=false;
      if (scenario==='same-revision' || scenario==='second-denial' || args.powerPublicationRevision!==fact.publicationRevision)
        return {ok:false,reason:'power-transition'};
      return {appliedOrdinalV1:81,ok:true,virtual:args.enabled,gyro:args.enabled};
    }};
    const module={exports:{}};
    runInNewContext(powerJS,{module,exports:module.exports,require:()=>ipc,queueMicrotask,AbortController,
      setTimeout(fn){retry=fn;return fn;},clearTimeout(fn){if(fn===retry)retry=undefined;},performance});
    const power=module.exports;
    const stop=power.onSharedPowerLifecycle(()=>{});
    const diagnostics={exports:{}};
    runInNewContext(diagnosticsJS,{module:diagnostics,exports:diagnostics.exports,
      require:()=>({PersistentFrontendErrorLog:class {}})});
    const context={...power,...diagnostics.exports,IpcTimeoutError:class {},IpcRemoteError:class {},IpcPostError:class {},
      adoptUnifiedDiagnosticGate(){},observeDetailGateStage:diagnostics.exports.observeDetailGateStage,invoke:ipc.invoke,ref:value=>({value}),settingsActive:{value:true},
      settingsSection:{value:'diagnostics'},settingsFeedbackEpoch:0,isUiVisible:()=>visible,
      watch(target,cb){if(Array.isArray(target))activate=cb;},errMsg:{value:''},setTimeout,clearTimeout};
    try {
      await flush();
      const panel=runInNewContext(panelJS+'\n({toggleDetailLogging,detailLoggingEnabled,detailLogBusy,loadDetailLogging,detailLogUnconfirmed,detailGateReadEvidence,onDetailLoggingClick,refreshUnconfirmedDetailLog,manualNotice:()=>detailLogManualNotice.value,detailLogCardStatus,detailLogStatus});',context);
      panel.detailLoggingEnabled.value=scenario==='switch-off';
      if(scenario==='repeat-admission'){
        activate([true,'diagnostics'],undefined,release=>{cleanup=release;});
        await flush();
      }
      const before=reads;
      if(scenario!=='same-revision')fact.publicationRevision=12;
      if(scenario==='new-wake'){++fact.generation;++fact.suspendSerial;}
      if(scenario==='notification')++fact.observedNotificationSequence;
      if(scenario==='suspend-serial')++fact.suspendSerial;
      if(scenario==='denied-read')fact.hardwareWritesAllowed=false;
      if(scenario==='no-admission')fact.hardwareWritesAllowed=true;
      if(scenario==='page-entry'){
        activate([true,'diagnostics'],undefined,release=>{cleanup=release;});
        await flush();
        assert.equal(power.getSharedPowerLifecycle().publicationRevision,12);
      }
      if(scenario==='mismatch-after-refresh'){
        context.requestSharedPowerLifecycleReadyConfirmation=listener=>{
          void panel.loadDetailLogging().then(()=>listener({...fact,publicationRevision:13}));
          return ()=>{};
        };
      }
      if(scenario==='mismatch-other-warning'){
        context.requestSharedPowerLifecycleReadyConfirmation=listener=>{
          context.errMsg.value='unrelated settings warning';
          listener({...fact,publicationRevision:13});
          return ()=>{};
        };
      }
      if(scenario==='mismatch-confirmation'||scenario==='stale-mismatch'){
        // Simulate a callback no longer describing the live publication.
        context.requestSharedPowerLifecycleReadyConfirmation=listener=>{
          listener({...fact,publicationRevision:13});
          return ()=>{};
        };
      }
      if(['read-timeout','denied-read','mismatch-confirmation','stale-mismatch'].includes(scenario)){
        await panel.loadDetailLogging();
        assert(!panel.detailLogUnconfirmed());
      }
      if(['repeat-retired','repeat-admission','same-revision','second-denial'].includes(scenario)){
        await panel.loadDetailLogging();
        assert(!panel.detailLogUnconfirmed());
      }
      if(scenario.startsWith('late-proof-')){
        await panel.loadDetailLogging();
        assert(!panel.detailLogUnconfirmed());
        const action=panel.toggleDetailLogging(true,()=>++accepted);
        if(scenario==='late-proof-same-view'){
          context.requestSharedPowerLifecycleReadyConfirmation=listener=>{
            listener({...fact,publicationRevision:13});
            return ()=>{};
          };
        }else ++context.settingsFeedbackEpoch;
        visible=scenario!=='late-proof-hidden';
        context.errMsg.value='other page warning';
        holdRead=scenario==='late-proof-pending';
        let successor;
        if(scenario==='late-proof-newer'){
          await new Promise(resolve=>power.requestSharedPowerLifecycleReadyConfirmation(resolve));
          assert.equal(power.getSharedPowerLifecycle().publicationRevision,12);
        }
        if(['late-proof-read','late-proof-newer','late-proof-same-view'].includes(scenario)||holdRead){
          successor=panel.loadDetailLogging();
          if(!holdRead)await successor;
        }
        releaseWrite();await action;
        if(holdRead){holdRead=false;releaseRead();await successor;}
        if(scenario==='late-proof-newer'){
          assert(!panel.detailLogUnconfirmed(),'do not retire a read on the newer stamp');
          assert.equal(gateReads,2);
          assert.equal(writes.length,1);
          assert.equal(accepted,0);
          assert.equal(context.errMsg.value,'other page warning');
          console.log('PASS',scenario);
          continue;
        }
        assert(panel.detailLogUnconfirmed(),'late read cannot restore this stamp');
        context.requestSharedPowerLifecycleReadyConfirmation=power.requestSharedPowerLifecycleReadyConfirmation;
        visible=true;
        const prior=gateReads;
        assert.equal(await panel.loadDetailLogging(),'unconfirmed',scenario);
        assert.equal(gateReads,prior,'passive read cannot reuse a rejected stamp');
        assert.equal(panel.detailGateReadEvidence().lastRead,'blocked-rejected-proof');
        assert(panel.detailLogUnconfirmed());
        assert.equal(context.errMsg.value,'other page warning');
        assert.equal(reads,before);
        await panel.refreshUnconfirmedDetailLog();
        assert.equal(reads,before+1);
        assert.equal(gateReads,prior+1);
        assert(!panel.detailLogUnconfirmed());
        assert.equal(writes.length,1);
        assert.equal(accepted,0);
        console.log('PASS',scenario);
        continue;
      }
      if(scenario.startsWith('mixed-')){
        const next=scenario!=='mixed-disable';
        await panel.toggleDetailLogging(next,()=>++accepted);
        await flush();
        assert.equal(writes.length,1,'mixed power refusal must not replay the write');
        assert.equal(accepted,0);
        assert.equal(reads,before);
        assert.equal(gateReads,1);
        assert(panel.detailLogUnconfirmed(),'single-bit recovery is insufficient');
        const ev=diagnostics.exports.frontendDiagnosticDeliveryEvidence();
        assert.equal(ev.rendererGatePowerV1,undefined);
        assert.equal(ev.rendererGateRecoveryV1.cause,'invalid-reply');
        assert.equal(ev.rendererGateStagesV1[next?'enable':'disable'].replyUnknown,1);
        assert(!JSON.stringify(ev).includes('private-value'));
        console.log('PASS',scenario);
        continue;
      }
      await panel.toggleDetailLogging(scenario!=='switch-off',()=>++accepted);
      await flush();
      const success=['missed-publication','switch-off','page-entry','admission-rejected','retired-before-write'].includes(scenario);
      if(['exiting','missing-proof'].includes(scenario)){
        assert.equal(reads,before,scenario);
        assert.equal(writes.length,1,scenario);
      }
      if(scenario==='repeat-admission' || scenario==='repeat-retired'){
        assert.equal(writes.length,2,scenario);
        assert(panel.detailLogUnconfirmed(),'Native rejected stale proof despite a locally current permit');
        assert.equal(reads,before+1,'the failed action must not spend another read');
        assert.equal(power.getSharedPowerLifecycle().publicationRevision,12);
        assert.match(context.errMsg.value,/点击仅刷新状态/);
        assert.doesNotMatch(context.errMsg.value,/已刷新|请稍后重试/);
        const priorGateReads=gateReads;
        if(scenario==='repeat-retired'){
          assert.match(context.errMsg.value,/许可已撤销/);
          const diag=()=>diagnostics.exports.frontendDiagnosticDeliveryEvidence();
          const row=diag().rendererGateRetirementV1;
          assert.deepEqual({...row},{direction:'enable',invocation:1,initial:'snapshot-unavailable',
            retryInvocation:2,retry:'revoked'});
          row.retry='private';
          assert.equal(diag().rendererGateRetirementV1.retry,'revoked');
          assert.doesNotMatch(context.errMsg.value,/未取得电源快照/);
          let deadline,cancelled=0;
          context.setTimeout=(fn,ms)=>{assert.equal(ms,1500);deadline=fn;return fn;};
          context.clearTimeout=()=>{};
          context.requestSharedPowerLifecycleReadyConfirmation=()=>()=>{++cancelled;};
          const originalError=context.errMsg.value;
          panel.detailLogStatus.value='existing ZIP result';
          const expiredRefresh=panel.refreshUnconfirmedDetailLog();
          assert.equal(panel.detailGateReadEvidence().lastRead,'manual-ready-pending');
          deadline();
          await expiredRefresh;
          assert.equal(cancelled,1);
          assert.equal(panel.detailGateReadEvidence().lastRead,'manual-ready-deadline');
          assert.match(panel.manualNotice(),/等待电源就绪超时/);
          assert.match(panel.manualNotice(),/未更改开关/);
          assert.equal(context.errMsg.value,originalError);
          assert.equal(panel.detailLogStatus.value,'existing ZIP result');
          context.requestSharedPowerLifecycleReadyConfirmation=listener=>{
            listener({...fact,publicationRevision:14});
            return ()=>{++cancelled;};
          };
          await panel.refreshUnconfirmedDetailLog();
          assert.equal(panel.detailGateReadEvidence().lastRead,'manual-ready-mismatch');
          assert.match(panel.manualNotice(),/电源许可未确认/);
          assert.doesNotMatch(panel.manualNotice(),/超时/);
          assert.equal(context.errMsg.value,originalError);
          assert.equal(cancelled,2);
          assert.equal(await panel.loadDetailLogging(),'unconfirmed','old proof still rejected after manual deadline');
          assert.equal(panel.manualNotice(),'','successor retires manual feedback');
          assert.equal(gateReads,priorGateReads);
          assert(panel.detailLogUnconfirmed());
          Object.assign(context,{setTimeout,clearTimeout,
            requestSharedPowerLifecycleReadyConfirmation:power.requestSharedPowerLifecycleReadyConfirmation});
        }
        holdPower=true;
        const manualRefresh=panel.refreshUnconfirmedDetailLog();
        await flush();
        assert.equal(typeof releasePower,'function');
        assert.equal(panel.detailGateReadEvidence().lastRead,'manual-ready-pending');
        await panel.refreshUnconfirmedDetailLog();
        assert.equal(gateReads,priorGateReads,'no speculative gate read or duplicate request');
        assert.equal(reads,before+2);
        assert(panel.detailLogUnconfirmed(),'a fast gate read must not re-enable the rejected publication');
        assert.equal(panel.detailGateReadEvidence().display,'unconfirmed');
        assert.equal(writes.length,2);
        holdPower=false;
        releasePower();
        await manualRefresh;
        await flush();
        assert.equal(power.getSharedPowerLifecycle().publicationRevision,13,'manual refresh also reconciles rejected proof');
        assert.equal(reads,before+2,'one Ready confirmation and one separate manual reconcile');
        assert.equal(gateReads,priorGateReads+1,'one fresh read even when Ready also notifies the subscription');
        assert.equal(panel.manualNotice(),'');
        assert.equal(panel.detailGateReadEvidence().lastRead,'off');
        assert.equal(panel.detailGateReadEvidence().display,'off');
        assert.equal(accepted,0);
        assert(!panel.detailLogUnconfirmed());
        assert.equal(writes.length,2);
        assert(context.errMsg.value.includes(scenario==='repeat-admission'?'校验未通过':'写入前'));
        assert.match(context.errMsg.value,/^已刷新.*上次操作.*重试/);
        assert.doesNotMatch(context.errMsg.value,/日志设置失败|未说明阶段/);
        assert.match(context.errMsg.value,/已刷新/);
        assert.doesNotMatch(context.errMsg.value,/待确认|仅刷新|请稍后重试/);
        const reread=panel.loadDetailLogging();
        assert.match(context.errMsg.value,/点击仅刷新状态/);
        assert.doesNotMatch(context.errMsg.value,/已刷新/);
        await reread;
        assert.match(context.errMsg.value,/已刷新/);
        if(scenario==='repeat-retired'){
          const superseded=panel.loadDetailLogging();
          context.errMsg.value='later unrelated warning';
          await superseded;
          assert.equal(context.errMsg.value,'later unrelated warning');
        }
        assert.equal(writes.length,2);
      }
      if(['exiting','missing-proof','exit-after-retry'].includes(scenario)){
        assert(!context.errMsg.value.includes('唤醒'));
        assert(context.errMsg.value.includes(scenario==='missing-proof'?'缺少':'退出'));
        assert.match(context.errMsg.value,scenario==='exit-after-retry'?/重试后仍被拒绝/:/未重试/);
      }
      assert.equal(accepted,success?1:0,scenario);
      const runtime=scenario.startsWith('runtime-');
      assert.equal(panel.detailLoggingEnabled.value,runtime||(success&&scenario!=='switch-off'),scenario);
      if(runtime || success || scenario==='opposite'){
        assert.equal(panel.detailGateReadEvidence().rendererGateDisplayV1,
          runtime?'runtime-only':success?'write-confirmed':'write-opposite',scenario);
        const count=writes.length;
        const binding=panel.detailGateReadEvidence().rendererGateDisplayWriteV1;
        assert.equal(panel.detailGateReadEvidence().rendererGateAppliedOrdinalV1,
          runtime?73:success?81:undefined,scenario);
        assert.deepEqual({...binding},{direction:scenario==='switch-off'?'disable':'enable',invocation:count,initialInvocation:1},scenario);
        binding.invocation=999;
        assert.equal(panel.detailGateReadEvidence().rendererGateDisplayWriteV1.invocation,count);
        await panel.loadDetailLogging();
        assert.equal(panel.detailGateReadEvidence().rendererGateDisplayWriteV1,undefined);
        assert.equal(panel.detailGateReadEvidence().rendererGateAppliedOrdinalV1,undefined);
        assert.equal(panel.detailGateReadEvidence().rendererGateDisplayV1,'read-single');
        assert.equal(writes.length,count);
      }
      if(runtime) assert.match(context.errMsg.value,/\u91cd\u542f/);
      assert.equal(panel.detailLogBusy.value,false);
      const snapshot=()=>diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateStagesV1;
      const direction=scenario==='switch-off'?'disable':'enable';
      const counts=snapshot()[direction];
      const unknown=Number(['malformed','transport','partial-after-retry'].includes(scenario));
      if(scenario==='partial-after-retry'){
        const recovery=diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateRecoveryV1;
        assert.deepEqual({...recovery},{direction:'enable',invocation:2,initialInvocation:1,cause:'invalid-reply',readback:'unconfirmed'});
      }
      const other=Number(runtime||scenario==='other-denial'),opposite=Number(scenario==='opposite');
      const applied=diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateRuntimeOnlyV1;
      if(other) assert.deepEqual({...applied},{enable:Number(runtime),disable:0},scenario);
      else assert.equal(applied,undefined,scenario);
      assert.deepEqual({...counts},{noPermit:Number(scenario==='no-admission'),invoked:writes.length,
        retried:Number(writes.length===2),powerRejected:writes.length-unknown-other-opposite-Number(success),
        otherRejected:other,opposite,replyUnknown:unknown,confirmed:Number(success)},scenario);
      const refusal=diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGatePowerV1;
      const pair=diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateRefusalV1;
      const admission=diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateAdmissionV1;
      if(scenario==='repeat-admission'){
        assert.deepEqual({...admission},{direction:'enable',invocation:1,initial:'publication',retryInvocation:2,retry:'recheck-scope'});
        assert.match(context.errMsg.value,/复核时电源范围变化/);
        admission.initial='private';
        assert.equal(diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateAdmissionV1.initial,'publication');
      }else assert.equal(admission,undefined,scenario);
      const labels={'repeat-admission':'admission-rejected','repeat-retired':'retired-before-write'};
      if (scenario==='exit-after-retry' || labels[scenario]) {
        assert.deepEqual({...pair},{direction,invocation:1,initial:labels[scenario]??'unspecified',
          retryInvocation:2,retry:labels[scenario]??'exiting'},scenario);
      } else if (['exiting','missing-proof','admission-rejected','retired-before-write'].includes(scenario)) {
        assert.deepEqual({...pair},{direction,invocation:1,initial:scenario},scenario);
      } else if (scenario==='stale-mismatch') {
        assert.deepEqual({...pair},{direction,invocation:1,initial:'retired-before-write'});
      } else assert.equal(pair,undefined,scenario);
      if (pair) {
        pair.initial='private-message';
        assert.notEqual(diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateRefusalV1.initial,pair.initial);
      }
      if(!counts.powerRejected) assert.equal(refusal,undefined,scenario);
      else {
        const expected={exiting:'exiting','missing-proof':'missing-proof','exit-after-retry':'rejected-again',
          'repeat-admission':'rejected-again','repeat-retired':'rejected-again',
          'same-revision':'revision-not-newer',hidden:'inactive','second-denial':'rejected-again',
          'read-timeout':'confirmation-deadline','retired-during-read':'inactive','denied-read':'confirmation-deadline',
          'mismatch-confirmation':'confirmation-mismatch','stale-mismatch':'confirmation-mismatch','mismatch-after-refresh':'confirmation-mismatch','mismatch-other-warning':'confirmation-mismatch',
          'new-wake':'scope-changed',notification:'scope-changed','suspend-serial':'scope-changed'};
        assert.deepEqual({...refusal},{direction,invocation:1,decision:expected[scenario]||'retried'},scenario);
      }
      if(['read-timeout','denied-read','mismatch-confirmation'].includes(scenario)){
        assert(panel.detailLogUnconfirmed(),scenario);
        assert.equal(writes.length,1);
        assert.match(context.errMsg.value,/\u672a\u91cd\u8bd5/);
        assert.doesNotMatch(context.errMsg.value,/IPC/);
        if(scenario==='read-timeout'){
          assert.equal(await panel.loadDetailLogging(),'off');
          assert.match(context.errMsg.value,/^已刷新.*上次操作.*等待.*电源就绪.*未重试/);
          assert.doesNotMatch(context.errMsg.value,/仅刷新|待确认|IPC/);
          assert.equal(writes.length,1);
          assert.equal(accepted,0);
        }
        if(scenario==='mismatch-confirmation'){
          assert.equal(await panel.loadDetailLogging(),'off');
          assert(!panel.detailLogUnconfirmed());
          assert.match(context.errMsg.value,/^已刷新.*上次操作.*电源许可.*不一致.*未重试/);
          const nextRead=panel.loadDetailLogging();
          assert.match(context.errMsg.value,/未重试.*仅刷新/);
          assert.doesNotMatch(context.errMsg.value,/已刷新/);
          await nextRead;
          assert.doesNotMatch(context.errMsg.value,/请刷新|仅刷新|待确认/,'next click is a write, not a refresh');
          assert.match(context.errMsg.value,/已刷新/);
          assert.equal(accepted,0);
          assert.equal(writes.length,1);
        }
      }
      if(scenario==='stale-mismatch'){
        assert.equal(reads,before);
        assert(panel.detailLogUnconfirmed());
        context.requestSharedPowerLifecycleReadyConfirmation=power.requestSharedPowerLifecycleReadyConfirmation;
        await panel.refreshUnconfirmedDetailLog();
        await flush();
        assert.equal(power.getSharedPowerLifecycle().publicationRevision,12,'first refusal also invalidated cached proof');
        assert.match(context.errMsg.value,/写入前电源许可已失效/);
        assert.match(context.errMsg.value,/^已刷新.*上次操作.*电源许可.*不一致.*未重试/);
        assert.equal(reads,before+1);
        assert.equal(writes.length,1);
        assert.equal(accepted,0);
      }
      if(scenario==='mismatch-other-warning'){
        assert.match(panel.detailLogCardStatus(),/上次操作.*电源许可.*不一致.*未重试/);
        assert.equal(await panel.loadDetailLogging(),'off');
        assert.equal(context.errMsg.value,'unrelated settings warning');
        assert.match(panel.detailLogCardStatus(),/上次操作.*电源许可.*不一致.*未重试/);
        assert.doesNotMatch(panel.detailLogCardStatus(),/仅刷新|待确认/);
        assert.equal(writes.length,1);
        assert.equal(accepted,0);
      }
      if(scenario==='mismatch-after-refresh'){
        assert(!panel.detailLogUnconfirmed());
        assert.match(context.errMsg.value,/^已刷新.*上次操作.*电源许可.*不一致.*未重试/);
        assert.match(context.errMsg.value,/已刷新/);
        assert.doesNotMatch(context.errMsg.value,/仅刷新|待确认/);
        assert.equal(writes.length,1);
        assert.equal(accepted,0);
      }
      counts.invoked=999;
      assert.equal(snapshot()[direction].invoked,writes.length);
      assert(Object.values(snapshot()[direction==='enable'?'disable':'enable']).every(n=>n===0));
      assert.equal(context.errMsg.value==='',success||scenario==='retired-during-read',scenario);
      if(scenario==='opposite')assert.match(context.errMsg.value,/不一致/);
      assert.deepEqual(writes.map(w=>w.powerPublicationRevision),scenario==='no-admission'?[]:
        scenario==='page-entry'?[12]:success||scenario==='second-denial'||['exit-after-retry','repeat-admission','repeat-retired','runtime-after-retry','partial-after-retry'].includes(scenario)?[11,12]:[11],scenario);
      assert(writes.every(w=>w.enabled===(scenario!=='switch-off')&&w.powerScope.join(':')==='3:2:7'));
      if(scenario==='no-admission'){
        // Do not bypass backoff or remember an action while admission is closed.
        assert.equal(typeof retry,'function');
        retry();
        await flush();
        assert.equal(power.getSharedPowerLifecycle().hardwareWritesAllowed,true);
        assert.equal(writes.length,0);
        await panel.toggleDetailLogging(true,()=>++accepted);
        assert.equal(accepted,1);
        assert.deepEqual(writes.map(w=>w.powerPublicationRevision),[12]);
      }
      if(scenario==='page-entry'){
        // A later independent action can also be ordinal two. It did not retry.
        await panel.toggleDetailLogging(true,()=>++accepted);
        assert.equal(accepted,2);
        assert.deepEqual({...panel.detailGateReadEvidence().rendererGateDisplayWriteV1},
          {direction:'enable',invocation:2,initialInvocation:2});
        assert.equal(snapshot().enable.retried,0);
      }
      if(['same-revision','second-denial'].includes(scenario)){
        const written=writes.length,prior=gateReads;
        assert(panel.detailLogUnconfirmed(),'rejected publication must not leave the old control writable');
        assert.match(context.errMsg.value,/仅刷新/);
        assert.doesNotMatch(context.errMsg.value,/唤醒|睡眠|校验未通过|写入前/);
        assert.match(context.errMsg.value,/未说明阶段/);
        assert.match(context.errMsg.value,scenario==='second-denial'?/重试后仍被拒绝/:/未重试/);
        assert.equal(await panel.loadDetailLogging(),'unconfirmed');
        assert.equal(panel.detailGateReadEvidence().lastRead,'blocked-rejected-proof');
        assert.equal(gateReads,prior);
        panel.onDetailLoggingClick({});
        panel.onDetailLoggingClick({});
        await flush();
        assert.equal(panel.detailGateReadEvidence().manualRefreshV1,true);
        assert.equal(reads-before,2);
        assert.equal(gateReads,prior+1);
        assert.equal(writes.length,written);
        assert.equal(accepted,0);
        assert(!panel.detailLogUnconfirmed());
        assert.match(context.errMsg.value,/已刷新/);
        assert.doesNotMatch(context.errMsg.value,/仅刷新|唤醒|睡眠|日志设置失败|校验未通过|写入前/);
        assert.match(context.errMsg.value,/^已刷新.*上次操作.*未说明阶段/);
        assert.match(context.errMsg.value,scenario==='second-denial'?/重试后仍被拒绝/:/未重试/);
      } else if (scenario==='repeat-admission'||scenario==='repeat-retired')
        assert.equal(reads-before,2,scenario); // includes a separate manual action checked above
      else assert(reads-before<=1,scenario);
      assert.equal(power.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,0);
      if(scenario==='repeat-admission'){
        const observe=diagnostics.exports.observeDetailGatePower;
        const late=observe(false,3,'retired-before-write',undefined,'scope-changed');
        const pending=observe(true,3,'admission-rejected','publication');
        late('rejected-again',4,'retired-before-write',undefined,'revoked');
        assert.equal(diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateRetirementV1,undefined);
        const latest=observe(false,1,'admission-rejected','private-message');
        pending('rejected-again',4,'admission-rejected','registration');
        const sample=()=>diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateAdmissionV1;
        assert.equal(sample(),undefined);
        latest('rejected-again',2,'admission-rejected','generation');
        assert.deepEqual({...sample()},{direction:'disable',invocation:1,retryInvocation:2,retry:'generation'});
        observe(true,5,'exiting','publication');
        assert.equal(sample(),undefined);
      }
      console.log('PASS high-frequency power recovery',scenario);
    } finally {cleanup?.();stop();}
  }
}
