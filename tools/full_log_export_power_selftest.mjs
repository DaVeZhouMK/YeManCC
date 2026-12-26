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

for (const name of ['no-admission', 'retired', 'committed-late', 'pending-ready','pending-stale','pending-expired','pending-timeout','pending-hidden']) {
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
      return name === 'pending-timeout' ? null : {
        wire, operationKey:name === 'pending-stale' ? 'new' : 'original', current:()=>name !== 'pending-expired',
      };
    },
    tdpDiagnosticDeliveryFailures: () => 0, tdpDiagnosticDeliveryEvidence: () => null,
    frontendDiagnosticDeliveryFailures: () => 0, frontendDiagnosticDeliveryEvidence: () => null,
    getRendererFanGateEvidence: () => ({enabled:false,observed:false}), getBootModeStartupEvidence: () => null,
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
      captureSharedPowerPublicationPermit: () => live ? { operationKey:'1:2:3:0', wire, current: () => live } : null,
      observeDetailGateStage() {}, observeDetailGatePower(){return ()=>{};}, adoptUnifiedDiagnosticGate() {}, detailLoggingEnabled: enabled, detailLogBusy: busy, detailMaintenanceBusy: { value: false }, errMsg: error,
      settingsFeedbackEpoch: 0, detailLogReadRevision: 0, loadDetailLogging() {},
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

// Real IPC retirement with an inert WebView and controlled deadlines.
{
  const diagJS=transformSync(readFileSync(new URL('../src/robust/frontendDiagnostics.ts',import.meta.url),'utf8'),
    {loader:'ts',format:'cjs'}).code;
  const ipcJS=transformSync(readFileSync(new URL('../src/bridge/ipc.ts',import.meta.url),'utf8'),
    {loader:'ts',format:'cjs'}).code;
  const panelJS=transformSync(source.slice(source.indexOf('const detailLoggingEnabled = ref(false);'),end),
    {loader:'ts'}).code;
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  for(const mode of ['lost','lost-both','late-off','retired','hidden','maintenance','read-retired',
                     'read-conflict','invalid-ack','ambiguous-refusal','post-failed','native-error','opposite','normal']){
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
      watch(){},observeDetailGateStage:(enabled,stage)=>{
        stages.push(stage);return diag.exports.observeDetailGateStage(enabled,stage);
      },adoptUnifiedDiagnosticGate:b=>adopted.push(b),
      captureSharedPowerPublicationPermit:()=>live?{wire,current:()=>live,operationKey:'initial'}:null};
    Object.assign(context,{performance,captureKeyFeedbackPopupActivation:()=>null,sendKeyFeedback(){},
      tdpDiagnosticDeliveryFailures:()=>0,tdpDiagnosticDeliveryEvidence:()=>null,
      frontendDiagnosticDeliveryFailures:()=>0,
      getSharedPowerLifecycleDiagnostics:()=>null,takeOrdinaryExportReplyEvidence:()=>null,
      getRendererFanGateEvidence:()=>null,getBootModeStartupEvidence:()=>null,rememberOrdinaryExportReply(){}});
    const panel=runInNewContext(panelJS+'\n({toggleDetailLogging,detailLogBusy,detailLoggingEnabled,detailMaintenanceBusy,exportAllLogs,detailLogStatus,onDetailLoggingClick,detailLogNeedsReadback,detailLogRefreshing,loadDetailLogging})',context);
    const requested=mode!=='late-off';
    panel.detailLoggingEnabled.value=!requested;
    const reply=(n,result)=>receive({data:{id:calls[n].id,result}});
    const expire=async ms=>{
      assert.deepEqual([...timers.values()],[ms],mode);
      const fn=timers.keys().next().value;timers.delete(fn);fn();await flush();
    };
    const work=panel.toggleDetailLogging(requested,()=>++accepted);
    assert.equal(calls.length,1);assert.equal(panel.detailLogBusy.value,true);
    assert.deepEqual([...timers.values()],mode==='post-failed'?[]:[8000],mode);
    if(mode==='post-failed')await flush();
    else if(mode==='native-error')receive({data:{id:calls[0].id,error:'private-test-message'}});
    else if(mode==='normal')reply(0,{ok:true,virtual:true,gyro:true});
    else if(mode==='opposite')reply(0,{ok:true,virtual:false,gyro:false});
    else if(mode==='invalid-ack')reply(0,{ok:true,virtual:true,gyro:false});
    else if(mode==='ambiguous-refusal')reply(0,{ok:false,reason:'power-transition',runtimeApplied:true});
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
      else reply(1,{virtual:requested,gyro:mode==='read-conflict'?!requested:requested});
    }
    await work;
    const applied=mode==='normal'||(reread&&!['read-conflict','read-retired','lost-both'].includes(mode));
    assert.equal(panel.detailLoggingEnabled.value,applied?requested:!requested,mode);
    assert.equal(panel.detailLogNeedsReadback.value,!applied && mode!=='opposite',mode);
    assert.equal(accepted,Number(mode==='normal'));
    assert.equal(panel.detailLogBusy.value,false);
    assert.equal(context.errMsg.value==='',mode==='normal'||mode==='retired',mode);
    assert.equal(timers.size,0);
    if(reread) assert.match(context.errMsg.value,/日志设置未能确认保存/);
    assert.deepEqual(stages,['invoked',mode==='normal'?'confirmed':mode==='opposite'?'opposite':'replyUnknown']);
    const evidence=()=>diag.exports.frontendDiagnosticDeliveryEvidence().rendererGateRecoveryV1;
    if(mode==='normal'||mode==='opposite')assert.equal(evidence(),undefined);
    else {
      const cause=['post-failed','native-error'].includes(mode)?mode:
        ['invalid-ack','ambiguous-refusal'].includes(mode)?'invalid-reply':'timeout';
      const readback=!reread?'skipped':mode==='lost-both'?'timeout':
        ['read-conflict','read-retired'].includes(mode)?'unconfirmed':requested?'on':'off';
      assert.deepEqual({...evidence()},{direction:requested?'enable':'disable',invocation:1,cause,readback});
      evidence().cause='private-test-message';
      assert(!JSON.stringify(diag.exports.frontendDiagnosticDeliveryEvidence()).includes('private-test-message'));
    }
    const before=adopted.length;
    reply(0,{ok:true,virtual:!requested,gyro:!requested});
    if(reread)reply(1,{virtual:!requested,gyro:!requested});
    await flush();
    assert.equal(adopted.length,before);
    assert.equal(panel.detailLoggingEnabled.value,applied?requested:!requested);
    if(mode==='lost-both'){
      const again=panel.exportAllLogs({currentTarget:null});
      assert.deepEqual(calls.map(c=>c.cmd),['logs.domainSetEnabled','logs.domainGetEnabled','logs.exportAll']);
      assert.deepEqual([...timers.values()],[900000]);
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
      const automatic=panel.loadDetailLogging();
      reply(4,{virtual:true});
      await automatic;
      assert(panel.detailLogNeedsReadback.value,'one domain cannot resolve an ambiguous write');
      panel.onDetailLoggingClick({});
      reply(5,{virtual:true,gyro:true,reason:'power-transition'});
      await flush();
      assert(panel.detailLogNeedsReadback.value,'an error must not resolve unknown state');
      panel.onDetailLoggingClick({});
      reply(6,{virtual:true,gyro:true});
      await flush();
      assert.equal(panel.detailLogNeedsReadback.value,false);
      assert.equal(panel.detailLoggingEnabled.value,true);
      assert.equal(panel.detailLogRefreshing.value,false);
      assert.match(context.errMsg.value,/\u91cd\u542f/);
      assert.equal(calls.filter(c=>c.cmd==='logs.domainSetEnabled').length,1);
      assert(calls.slice(3).every(c=>c.cmd==='logs.domainGetEnabled'));
      assert.equal(accepted,0);
      assert.equal(evidence().readback,'timeout','later manual reads cannot rewrite the original recovery');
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
  for (const scenario of ['missed-publication','switch-off','new-wake','notification','same-revision',
                          'hidden','transport','second-denial','no-admission','page-entry',
                          'read-timeout','retired-during-read','suspend-serial','denied-read','other-denial','opposite','malformed','runtime-only','runtime-after-retry']) {
    let fact = {known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,
      generation:3,suspendSerial:2,observedNotificationSequence:7,publicationRevision:11};
    if (scenario==='no-admission') fact.hardwareWritesAllowed=false;
    let writes=[],reads=0,accepted=0,visible=true,activate,cleanup,retry;
    const ipc = {on:()=>()=>{},async invoke(cmd,args) {
      if (cmd==='power.lifecycle') {
        ++reads;
        if(reads>1&&scenario==='retired-during-read')++context.settingsFeedbackEpoch;
        if(reads>1&&scenario==='read-timeout')return new Promise(()=>{});
        return {...fact};
      }
      if (cmd==='logs.domainGetEnabled') return {virtual:false};
      assert.equal(cmd,'logs.domainSetEnabled');
      writes.push(args);
      if (scenario==='runtime-only' || (scenario==='runtime-after-retry' && writes.length===2))
        return {ok:false,reason:'settings-save-unconfirmed',runtimeApplied:true,virtual:args.enabled,gyro:args.enabled};
      if (scenario==='transport') throw Error('no reply');
      if (scenario==='other-denial') return {ok:false,reason:'test'};
      if (scenario==='opposite') return {ok:true,virtual:!args.enabled};
      if (scenario==='malformed') return {ok:true,virtual:1};
      if (scenario==='hidden') visible=false;
      if (scenario==='same-revision' || scenario==='second-denial' || args.powerPublicationRevision!==fact.publicationRevision)
        return {ok:false,reason:'power-transition'};
      return {ok:true,virtual:args.enabled,gyro:args.enabled};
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
      const panel=runInNewContext(panelJS+'\n({toggleDetailLogging,detailLoggingEnabled,detailLogBusy});',context);
      panel.detailLoggingEnabled.value=scenario==='switch-off';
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
      await panel.toggleDetailLogging(scenario!=='switch-off',()=>++accepted);
      await flush();
      const success=['missed-publication','switch-off','page-entry'].includes(scenario);
      assert.equal(accepted,success?1:0,scenario);
      const runtime=scenario.startsWith('runtime-');
      assert.equal(panel.detailLoggingEnabled.value,runtime||(success&&scenario!=='switch-off'),scenario);
      if(runtime) assert.match(context.errMsg.value,/\u91cd\u542f/);
      assert.equal(panel.detailLogBusy.value,false);
      const snapshot=()=>diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGateStagesV1;
      const direction=scenario==='switch-off'?'disable':'enable';
      const counts=snapshot()[direction];
      const unknown=Number(['malformed','transport'].includes(scenario));
      const other=Number(runtime||scenario==='other-denial'),opposite=Number(scenario==='opposite');
      assert.deepEqual({...counts},{noPermit:Number(scenario==='no-admission'),invoked:writes.length,
        retried:Number(writes.length===2),powerRejected:writes.length-unknown-other-opposite-Number(success),
        otherRejected:other,opposite,replyUnknown:unknown,confirmed:Number(success)},scenario);
      const refusal=diagnostics.exports.frontendDiagnosticDeliveryEvidence().rendererGatePowerV1;
      if(!counts.powerRejected) assert.equal(refusal,undefined,scenario);
      else {
        const expected={'same-revision':'revision-not-newer',hidden:'inactive','second-denial':'rejected-again',
          'read-timeout':'unconfirmed','retired-during-read':'inactive','denied-read':'unconfirmed',
          'new-wake':'scope-changed',notification:'scope-changed','suspend-serial':'scope-changed'};
        assert.deepEqual({...refusal},{direction,invocation:1,decision:expected[scenario]||'retried'},scenario);
      }
      counts.invoked=999;
      assert.equal(snapshot()[direction].invoked,writes.length);
      assert(Object.values(snapshot()[direction==='enable'?'disable':'enable']).every(n=>n===0));
      assert.equal(context.errMsg.value==='',success||scenario==='retired-during-read',scenario);
      if(scenario==='opposite')assert.match(context.errMsg.value,/不一致/);
      assert.deepEqual(writes.map(w=>w.powerPublicationRevision),scenario==='no-admission'?[]:
        scenario==='page-entry'?[12]:success||scenario==='second-denial'||scenario==='runtime-after-retry'?[11,12]:[11],scenario);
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
      assert(reads-before<=1,scenario);
      assert.equal(power.getSharedPowerLifecycleDiagnostics().read.pendingReadyConfirmations,0);
      console.log('PASS high-frequency power recovery',scenario);
    } finally {cleanup?.();stop();}
  }
}
