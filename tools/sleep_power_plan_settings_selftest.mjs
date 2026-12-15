// Production settings, sleep admission and power-plan code; only native replies use memory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

const { build } = createRequire(resolve('package.json'))('esbuild');
const withoutGuard = process.argv.includes('--without-preference-guard');
const withoutPublication = process.argv.includes('--without-sleep-preference-publication');
const compiled = await build({
  stdin: { contents: `export * as repo from './src/bridge/settingsRepository';
    export { stampSettingsBaseline } from './src/bridge/settingsBaseline';
    export { onSharedPowerLifecycle, getSharedPowerLifecycle } from './src/bridge/powerLifecycleState';
    export { captureStaticWakeAdmission, optimizeSleepPowerPlans, getSleepPowerPlanOptimizationEnabled, setSleepPowerPlanOptimizationEnabled,
      getStaticWakeAutoScanEnabled, setStaticWakeAutoScanEnabled } from './src/bridge/yeman';`,
    resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, metafile: true, format: 'cjs', platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: (withoutGuard || withoutPublication) ? [{ name: 'sleep-preference-negative-control', setup(builder) {
    builder.onLoad({ filter: /[\\/]src[\\/]bridge[\\/]yeman\.ts$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8');
      const guard = 'if (!cachedSleepPowerPlanOptimizationEnabled())';
      assert.equal(source.split(guard).length, 3);
      const publication = 'if (options.requireReadyPublication === true) return saveInteractiveSleepPreference(';
      if(withoutPublication) assert.equal(source.split(publication).length,3);
      return { contents: withoutGuard ? source.replaceAll(guard, 'if (false)') : source.replaceAll(publication, 'if (false) return saveInteractiveSleepPreference('), loader: 'ts' };
    });
  } }] : [],
});

const scheme = '381b4222-f694-41f0-9685-ff5bb260df2e';
const directory = 'G:\\fixture-only\\PowerControl';
const file = `${directory}\\yeman-settings.json`;
const ready = { phase: 'ready', generation: 71, known: true, hardwareWritesAllowed: true,
  inputReady: true, publicationRevision: 15, observedNotificationSequence: 9, suspendSerial: 7, notificationPending: false };
function holdOnce() {
  const entered = Promise.withResolvers(), gate = Promise.withResolvers();
  return { entered: entered.promise, release: gate.resolve, async hold() { entered.resolve(); await gate.promise; } };
}

async function fixture() {
  const fx = { calls: [], writes: [], plan: new Map(), errors: [], encoded: '', commit: 'success', power: ready, durableCommits: 0, activeSchemeReads: 0 };
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  let receive;
  async function dispatch({ cmd, args }) {
    switch (cmd) {
      case 'power.lifecycle': return fx.power;
      case 'settings.location': return { directory, file, backup: `${file}.bak` };
      case 'fs.exists': assert.equal(args.path,file);return true;
      case 'fs.readTextFile': assert.equal(args.path,file);await fx.readGate?.hold();return fx.encoded;
      case 'settings.read':
        assert.equal(args.path, file);
        await fx.readGate?.hold();
        if (fx.readUnavailable) return { stamp: 'fixture-read-fail', readFault: 'unavailable', content: '' };
        return { stamp: fx.encoded, unchanged: args.stamp === fx.encoded, content: fx.encoded };
      case 'settings.write':
        assert.equal(args.path, file);
        assert.equal(args.baseline.sleep[fx.setting ?? 'sleepPowerPlanOptimizationEnabled'], true);
        assert.equal(JSON.parse(args.content).sleep[fx.setting ?? 'sleepPowerPlanOptimizationEnabled'], false);
        await fx.ackGate?.hold();
        if (args.powerScope && (fx.power.publicationRevision !== args.powerPublicationRevision ||
            fx.power.suspendSerial !== args.powerScope[1] || fx.power.hardwareWritesAllowed !== true))
          return { ok: false, reason: 'settings-power-superseded', content: '' };
        if (fx.commit === 'success') { fx.encoded = args.content; fx.durableCommits++; }
        await fx.afterCommitGate?.hold();
        return { ok: fx.commit !== 'reject', content: fx.encoded };
      case 'power.activeScheme':
        if (++fx.activeSchemeReads === 2) await fx.beforeFirstWriteGate?.hold();
        return fx.activeScheme === undefined ? scheme : fx.activeScheme;
      case 'power.listSchemes':
        await fx.listGate?.hold();
        return fx.schemeListReply ?? { ok: true, code: 0, schemes: [scheme.toUpperCase()] };
      case 'registry.read': return fx.plan.get(`${args.path}|${args.name}`) ?? null;
      case 'shell.run': {
        assert.equal(args.program, 'powercfg');
        if (args.args[0] === '/list') {
          await fx.listGate?.hold();
          return { exitCode: 0, stdout: scheme, stderr: '' };
        }
        if (args.args[0] === '/getactivescheme') return { exitCode: 1, stdout: '', stderr: '' };
        const [verb, target, sub, setting, value] = args.args;
        assert.ok(['/setacvalueindex', '/setdcvalueindex'].includes(verb));
        assert.equal(target, scheme);
        assert.equal(args.expectedPowerGeneration, ready.generation);
        assert.equal(args.expectedPowerNotificationSequence, ready.observedNotificationSequence);
        assert.equal(args.expectedPowerSuspendSerial, ready.suspendSerial);
        assert.equal(args.requireSleepPowerPlanEnabled, true);
        assert.equal(args.expectedSleepPowerPlanActiveScheme, scheme);
        fx.writes.push(args);
        const name = verb === '/setacvalueindex' ? 'ACSettingIndex' : 'DCSettingIndex';
        if (!fx.ignoreFirstWrite || fx.writes.length !== 1)
          fx.plan.set(`SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\${scheme}\\${sub}\\${setting}|${name}`, Number(value));
        if (fx.writes.length === 1) await fx.firstWriteGate?.hold();
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      default: throw new Error(`Unexpected native request: ${cmd}`);
    }
  }
  window.chrome = { webview: {
    addEventListener(type, listener) { assert.equal(type, 'message'); receive = listener; },
    postMessage(message) {
      fx.calls.push(message);
      queueMicrotask(async () => {
        const { id } = message;
        if (message.cmd === 'power.listSchemes' && fx.schemeListUnavailable) {
          receive({ data: { id, error: 'unknown: power.listSchemes' } });
          return;
        }
        try { receive({ data: { id, result: await dispatch(message) } }); }
        catch (error) { fx.errors.push(error.message); receive({ data: { id, error: error.message } }); }
      });
    },
  } };
  const module = { exports: {} };
  const timers=new Set();
  const schedule=(fn,delay,...args)=>{const id=setTimeout(()=>{timers.delete(id);fn(...args);},delay);timers.add(id);return id;};
  const cancel=id=>{timers.delete(id);clearTimeout(id);};
  runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, window, document, console,
    setTimeout:schedule, clearTimeout:cancel, queueMicrotask, structuredClone, TextEncoder, TextDecoder, CustomEvent, AbortController });
  const api = module.exports;
  const initial = api.repo.normalizeSettings({ sleep: { sleepPowerPlanOptimizationEnabled: true } });
  api.stampSettingsBaseline(initial);
  fx.encoded = JSON.stringify(initial);
  const admitted = Promise.withResolvers();
  const stop = api.onSharedPowerLifecycle(state => { if (state.known && state.phase === 'ready') admitted.resolve(); });
  await admitted.promise;
  assert.equal((await api.repo.readSettingsSection('sleep')).sleepPowerPlanOptimizationEnabled, true);
  const admission = api.captureStaticWakeAdmission();
  assert.ok(admission);
  return { api, fx, stop:()=>{stop();for(const timer of timers)cancel(timer);}, publishPower: power => { fx.power = power; receive({ data:{event:'power.lifecycleChanged',data:power} }); }, optimize: () => api.optimizeSleepPowerPlans({ ...admission, expectedPowerSuspendSerial: ready.suspendSerial,
    isCurrent: () => true, read: work => work(), write: work => work() }) };
}

const cases = [];
async function check(name, fn) {
  const f = await fixture();
  try {
    await fn(f);
    assert.deepEqual(f.fx.errors, []);
    cases.push({ name, passed: true, nativePowerWrites: f.fx.writes.length });
  } catch (error) {
    cases.push({ name, passed: false, nativePowerWrites: f.fx.writes.length, error: error.message });
  } finally {
    f.stop();
  }
}
const settingsCount = fx => fx.calls.filter(({ cmd }) => cmd.startsWith('settings.')).length;
const committedOff = fx => JSON.parse(fx.encoded).sleep.sleepPowerPlanOptimizationEnabled === false;

await check('OFF confirmed before the first dispatch', async ({ api, fx, optimize }) => {
  fx.listGate = holdOnce();
  const batch = optimize();
  await fx.listGate.entered;
  try { await api.setSleepPowerPlanOptimizationEnabled(false); }
  finally { fx.listGate.release(); }
  const settledSettings = settingsCount(fx);
  const result = await batch;
  assert.equal(committedOff(fx), true);
  assert.equal(fx.writes.length, 0);
  assert.equal(result.stopped, 'preference-disabled-or-unknown');
  assert.equal(settingsCount(fx), settledSettings);
});

await check('pending OFF admits one dispatch; confirmed OFF stops the rest', async ({ api, fx, optimize }) => {
  fx.ackGate = holdOnce();
  fx.firstWriteGate = holdOnce();
  const setOff = api.setSleepPowerPlanOptimizationEnabled(false);
  await fx.ackGate.entered;
  const batch = optimize();
  await fx.firstWriteGate.entered;
  const beforeAck = committedOff(fx);
  fx.ackGate.release();
  try { await setOff; }
  finally { fx.firstWriteGate.release(); }
  const settledSettings = settingsCount(fx);
  const result = await batch;
  assert.equal(beforeAck, false);
  assert.equal(committedOff(fx), true);
  assert.equal(fx.writes.length, 1);
  assert.equal(result.stopped, 'preference-disabled-or-unknown');
  assert.equal(settingsCount(fx), settledSettings);
});

for (const [commit, error] of [['reject', /统一配置写入失败/], ['stale-document', /回执未确认请求的更改/]]) {
  await check(`${commit} keeps the confirmed ON; no per-write settings IPC`, async ({ api, fx, optimize }) => {
    fx.commit = commit;
    await assert.rejects(api.setSleepPowerPlanOptimizationEnabled(false), error);
    const settledSettings = settingsCount(fx);
    const result = await optimize();
    assert.equal(committedOff(fx), false);
    assert.equal(result.ok, true);
    assert.equal(fx.writes.length, 12);
    assert.equal(settingsCount(fx), settledSettings);
  });
}

await check('Separate persisted preferences do not overwrite or read back a sibling on success', async ({api,fx}) => {
  assert.equal(await api.getStaticWakeAutoScanEnabled(), true);
  const writes=()=>fx.calls.filter(({cmd})=>cmd==='settings.write').length;
  await api.setSleepPowerPlanOptimizationEnabled(false);
  assert.equal(JSON.parse(fx.encoded).sleep.staticWakeAutoScanEnabled,true);
  fx.setting='staticWakeAutoScanEnabled';
  await api.setStaticWakeAutoScanEnabled(false);
  assert.equal(committedOff(fx),true);
  assert.equal(await api.getStaticWakeAutoScanEnabled(),false);
  assert.equal(await api.getSleepPowerPlanOptimizationEnabled(true),false);
  assert.equal(writes(),2);
});

for (const [key, setter] of [
  ['sleepPowerPlanOptimizationEnabled', 'setSleepPowerPlanOptimizationEnabled'],
  ['staticWakeAutoScanEnabled', 'setStaticWakeAutoScanEnabled'],
]) {
  const options={requireReadyPublication:true};
  const writes=fx=>fx.calls.filter(({cmd})=>cmd==='settings.write');
  await check(`${key}: interactive write carries the original Ready tuple and publication`, async ({api,fx})=>{
    fx.setting=key;
    await api[setter](false,options);
    assert.equal(writes(fx).length,1);
    assert.deepEqual(Array.from(writes(fx)[0].args.powerScope??[]),[71,7,9]);
    assert.equal(writes(fx)[0].args.powerPublicationRevision,15);
    assert.equal(fx.durableCommits,1);
  });
  await check(`${key}: no Ready or a nonordinary origin never submits a write`, async ({api,fx,publishPower})=>{
    fx.setting=key;
    await assert.rejects(api[setter](false,{...options,origin:'runtime'}),/启动或运行时/);
    publishPower({...ready,phase:'suspending',publicationRevision:16,hardwareWritesAllowed:false});
    await assert.rejects(api[setter](false,options),/电源状态未确认/);
    assert.equal(writes(fx).length,0);
    assert.equal(fx.durableCommits,0);
  });
  for (const [stage, gate, expectedWrites, expectedCommits] of [
    ['repository-read','readGate',0,0], ['native-wait','ackGate',1,0], ['after-commit','afterCommitGate',1,1],
  ]) await check(`${key}: retired during ${stage} does not replay or claim success`, async ({api,fx,publishPower})=>{
    fx.setting=key;fx[gate]=holdOnce();
    const terminal=api[setter](false,options).then(()=>null,error=>error);
    await Promise.race([fx[gate].entered,terminal.then(error=>{throw Error(`Terminated before ${stage}: ${error?.message??'success'}`);})]);
    // Same tuple, newer publication: matching generation alone is insufficient.
    try {
      publishPower({...ready,publicationRevision:16});
      assert.equal(api.getSharedPowerLifecycle().publicationRevision,16);
    } finally {fx[gate].release();}
    assert.match((await terminal)?.message??'',/电源|结果未确认/);
    assert.equal(writes(fx).length,expectedWrites);
    assert.equal(fx.durableCommits,expectedCommits);
    assert.equal(JSON.parse(fx.encoded).sleep[key],expectedCommits===0);
  });
}

for (const [name, activeAfter, writes] of [
  ['before first write', '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', 0],
  ['during batch', '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', 1],
  ['unknown before first write', '', 0],
]) await check(`Activity change stops the old repair batch: ${name}`, async ({fx,optimize}) => {
  const gate = holdOnce();
  if (writes) fx.firstWriteGate = gate;
  else fx.listGate = gate;
  const batch = optimize();
  await gate.entered;
  fx.activeScheme = activeAfter;
  gate.release();
  const result = await batch;
  assert.equal(result.stopped, 'active-scheme-changed-or-unknown');
  assert.equal(result.activePreserved, false);
  assert.equal(result.ok, false);
  assert.equal(fx.writes.length, writes);
  assert.equal(fx.calls.some(({cmd,args}) => cmd === 'shell.run' && args.args[0] === '/setactive'), false);
});

await check('A fallback value cannot enable either preference editor', async ({api,fx}) => {
  fx.readUnavailable=true;
  const writes=()=>fx.calls.filter(({cmd})=>cmd==='settings.write').length;
  await assert.rejects(api.getStaticWakeAutoScanEnabled(), /自动扫描设置未确认/);
  await assert.rejects(api.getSleepPowerPlanOptimizationEnabled(true), /睡眠电源修复设置未确认/);
  assert.equal(await api.getSleepPowerPlanOptimizationEnabled(), true, 'The existing background reader still returns the trusted cached preference');
  assert.equal(writes(),0);
});

const wakeTimer = 'bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d';
const wakeTimerAcPolicy = `SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings\\${wakeTimer}|ACSettingIndex`;
const wakeTimerAcIndex = `SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\${scheme}\\238c9fa8-0aad-41ed-83f4-97be242c8f20\\${wakeTimer}|ACSettingIndex`;
const wroteWakeTimerAc = fx => fx.writes.some(({args}) => args[0] === '/setacvalueindex' && args[3] === wakeTimer);

for (const policy of [0, 1]) await check(`Policy ${policy} arriving during active-plan confirmation prevents dispatch`, async ({fx,optimize}) => {
  fx.plan.set(wakeTimerAcIndex, 1);
  fx.beforeFirstWriteGate = holdOnce();
  const batch = optimize();
  await Promise.race([fx.beforeFirstWriteGate.entered, batch.then(() => { throw Error('Batch finished before confirming the active plan'); })]);
  fx.plan.set(wakeTimerAcPolicy, policy);
  fx.beforeFirstWriteGate.release();
  const result = await batch;
  assert.equal(wroteWakeTimerAc(fx), false);
  assert.equal(fx.plan.get(wakeTimerAcIndex), 1);
  assert.equal(fx.writes.length, 11);
  assert.equal(result.ok, policy === 0);
  if (policy === 0) assert.match(result.skipped[0].reason, /系统策略/);
  else assert.match(result.failed[0].detail, /系统策略设为 1/);
});

await check('Conflicting AC policy is not hidden by a matching stored index', async ({fx,optimize}) => {
  fx.plan.set(wakeTimerAcPolicy, 1);
  fx.plan.set(wakeTimerAcIndex, 0);
  const result = await optimize();
  assert.equal(result.ok, false);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0].detail, /系统策略设为 1/);
  assert.equal(wroteWakeTimerAc(fx), false);
  assert.equal(fx.writes.length, 11);
});

await check('Matching AC policy leaves a different stored index untouched', async ({fx,optimize}) => {
  fx.plan.set(wakeTimerAcPolicy, 0);
  fx.plan.set(wakeTimerAcIndex, 1);
  const result = await optimize();
  assert.equal(result.ok, true);
  assert.match(result.skipped[0].reason, /系统策略/);
  assert.equal(wroteWakeTimerAc(fx), false);
  assert.equal(fx.plan.get(wakeTimerAcIndex), 1);
});

for (const [policy, ignoreFirstWrite, error] of [
  [1, false, /系统策略设为 1/],
  [0, true, /计划回读 无法读取/],
]) await check(`Policy ${policy} arriving during dispatch does not mask an unverified write`, async ({fx,optimize}) => {
  fx.ignoreFirstWrite = ignoreFirstWrite;
  fx.firstWriteGate = holdOnce();
  const batch = optimize();
  await fx.firstWriteGate.entered;
  fx.plan.set(wakeTimerAcPolicy, policy);
  fx.firstWriteGate.release();
  const result = await batch;
  assert.equal(wroteWakeTimerAc(fx), true);
  assert.equal(result.ok, false);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0].detail, error);
});

const countSchemeLists = fx => fx.calls.filter(({cmd}) => cmd === 'power.listSchemes').length;
const countLegacyLists = fx => fx.calls.filter(({cmd,args}) => cmd === 'shell.run' && args.args[0] === '/list').length;
await check('Native plan list avoids the CLI', async ({fx,optimize}) => {
  assert.equal((await optimize()).ok, true);
  assert.equal(countSchemeLists(fx), 1);
  assert.equal(countLegacyLists(fx), 0);
});
await check('Old Native uses the legacy plan list', async ({fx,optimize}) => {
  fx.schemeListUnavailable = true;
  assert.equal((await optimize()).ok, true);
  assert.equal(countSchemeLists(fx), 1);
  assert.equal(countLegacyLists(fx), 1);
});
for (const receipt of [{ ok: false, code: 5 }, { ok: true, code: 0, schemes: ['invalid'] }]) {
  await check(`Failed plan enumeration stops before writes: ${JSON.stringify(receipt)}`, async ({fx,optimize}) => {
    fx.schemeListReply = receipt;
    await assert.rejects(optimize(), /电源计划列表/);
    assert.equal(countLegacyLists(fx), 0);
    assert.equal(fx.writes.length, 0);
  });
}

const report = { passed: cases.every(c => c.passed), withoutGuard, withoutPublication, cases,
  bundleSha256: createHash('sha256').update(compiled.outputFiles[0].text).digest('hex'),
  compilerInputs: Object.keys(compiled.metafile.inputs), nativeServicesMemoryOnly: true, realPowerWrites: false };
console.log(JSON.stringify(report, null, 2));
if (process.env.YMCC_SLEEP_POWER_SETTINGS_REPORT) {
  writeFileSync(process.env.YMCC_SLEEP_POWER_SETTINGS_REPORT, `${JSON.stringify(report, null, 2)}\n`);
}
if (!report.passed) process.exitCode = 1;
