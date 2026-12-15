import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { compileFunction } from 'node:vm';
import { bootFixtureChildEnvironment, displayOwnerDirectory, fixtureOutputDirectory, fixtureScratchParent, launchBootBrowser, reserveBootFixtureReport, writeBootFixtureFile } from './boot_modes_fixture/harness.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(repo, 'package.json'));
const args = process.argv.slice(2), options = Object.create(null);
let positional;
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) {
    const key = args[i].slice(2);
    if (Object.hasOwn(options, key)) throw Error('Duplicate option: --' + key);
    if (['browser', 'node-only', 'historical-replay'].includes(key)) options[key] = true;
    else if (['out', 'output', 'status-source', 'logs', 'playwright-root'].includes(key) && args[i + 1] && !args[i + 1].startsWith('--')) options[key] = args[++i];
    else throw Error('Unknown option or missing value: --' + key);
  } else {
    if (positional) throw Error('Only one output directory may be provided');
    positional = args[i];
  }
}
const nodeOnly = options['node-only'];
if (options['historical-replay'] && !options.logs) throw Error('--historical-replay requires --logs');
const destinations = [options.out, options.output, positional].filter(Boolean);
if (destinations.length > 1 || (nodeOnly && (destinations.length || options.browser || options['playwright-root']))) throw Error('Use --node-only without browser/output arguments');
const destination = destinations[0] || process.env.YMCC_UI_BROWSER_OUT;
if (!nodeOnly && !destination) throw Error('Provide a fresh directory under Sim/Runs or Sim/Temp, or use --node-only');
const out = nodeOnly ? null : fixtureOutputDirectory(destination);
const childEnv = bootFixtureChildEnvironment(fixtureScratchParent());
// esbuild launches its service using the current environment, not spawnSync's env.
for (const name of Object.keys(process.env)) if (!Object.hasOwn(childEnv, name)) delete process.env[name];
Object.assign(process.env, childEnv);
const esbuild = require('esbuild');
const sourceFile = options['status-source'] ? path.resolve(options['status-source']) : path.join(repo, 'src/bridge/virtualOutputStatus.ts');
const rows = [], replay = { status: 'SKIPPED', reason: 'Pass --logs for field-log replay.', rows: [] };
const ui = nodeOnly ? { status: 'NOT_RUN', reason: 'Browser not run in --node-only mode.' } : { status: 'PENDING' };
const report = { schemaVersion: 1, testName: 'controller.virtual-output-status', status: 'RUNNING', rows, replay, ui, deviceIo: false, productAppExecuted: false };
const reportName = 'virtual-output-status-report.json';
const viewports = [720, 800];
const screenshotName = height => 'status-' + height + '.png';
if (out) {
  fs.mkdirSync(out, { recursive: true });
  reserveBootFixtureReport(out, reportName, report.testName, report, [reportName, 'status-consumer.cjs', 'legacy-status.cjs', 'legacy-status.log', 'status-ui-bundle.js', 'virtual-output-status-log-replay.json', 'virtual-output-status-ui.json', ...viewports.map(screenshotName)]);
}
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const inputs = ['src/bridge/controllerFeatureStatus.ts', 'src/bridge/virtualOutputStatus.ts', 'src/components/ControllerChannelStatus.vue', 'src/views/ButtonMappingView.vue', 'tools/virtual_output_status_selftest.ts', 'tools/virtual_output_status_selftest.mjs', 'tools/boot_modes_fixture/harness.mjs'];
report.inputs = inputs.map(file => ({ file, sha256: hash(path.join(repo, file)) }));
function test(name, fn) { try { fn(); rows.push({ name, status: 'PASS' }); } catch (error) { rows.push({ name, status: 'FAIL', error: String(error) }); } }
// Use the same esbuild service for the Node fixtures and the browser bundle.
const nodeBuild = { bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' };
const statusBundle = await esbuild.build({ ...nodeBuild, stdin: { contents: fs.readFileSync(sourceFile, 'utf8'), resolveDir: path.join(repo, 'src/bridge'), loader: 'ts' } });
const statusModule = { exports: {} };
compileFunction(statusBundle.outputFiles[0].text, ['require', 'module', 'exports'], { filename: sourceFile })(require, statusModule, statusModule.exports);
const { virtualOutputPresentation: present, acceptVirtualOutputRuntime: accept } = statusModule.exports;
if (out) writeBootFixtureFile(out, 'status-consumer.cjs', statusBundle.outputFiles[0].contents);
const active = { state: 'active', requestedPersona: 'steamdeck', boundPersona: 'steamdeck', hostEpoch: 2, hostAlive: true, prepared: true, neutralized: true, frameAccepted: true, sourceLive: true, sourceCurrent: true, suppressionState: 'verified' };
const protection = { requestId: 4, persona: 'steamdeck', locked: true, phase: 'verifying', elapsedMs: 1500, remainingMs: 28500, maxMs: 30000, settleMs: 10000, verificationPending: true, candidateOutcome: 'success' };
const view = (patch, p = protection) => present({ ...active, ...patch, startProtection: p }, true, 'steamdeck');
test('saved-intent-is-not-success', () => assert.equal(present(null, true, 'steamdeck').tone, 'pending'));
test('host-creation-stage', () => assert.equal(view({ state: 'starting', hostAlive: false, prepared: false, frameAccepted: false }).text, '虚拟手柄-设备创建中'));
for (const patch of [{ sourceLive: false }, { sourceCurrent: false }, { frameAccepted: false }, { state: 'suspected-failed', reason: 'physical-source-unavailable' }, { state: 'unknown', reason: 'physical-source-unconfirmed' }]) {
  test('incomplete-current-source:' + JSON.stringify(patch), () => { const result = view(patch); assert.equal(result.text, '虚拟手柄-等待输入'); assert.equal(result.tone, 'pending'); });
}
test('inspection-is-not-final', () => assert.equal(view({}).text, '虚拟手柄-检查中'));
test('candidate-failure-is-not-final', () => assert.equal(view({}, { ...protection, candidateOutcome: 'failure' }).tone, 'pending'));
test('native-final-success-with-current-receipt', () => assert.equal(view({}, { ...protection, locked: false, phase: 'success', verificationPending: false }).tone, 'on'));
for (const key of ['sourceLive', 'sourceCurrent', 'frameAccepted', 'hostAlive', 'prepared', 'neutralized']) test('old-success-cannot-supply-current:' + key, () => assert.notEqual(view({ [key]: false }, { ...protection, locked: false, phase: 'success' }).tone, 'on'));
for (const phase of ['expired', 'cancelled', 'failure']) test('non-success-final:' + phase, () => assert.notEqual(view({}, { ...protection, locked: false, phase }).tone, 'on'));
for (const reason of ['backend-fault-hold', 'physical-fallback', 'transport-fault', 'host-not-alive', 'persona-mismatch', 'target-not-admitted']) test('real-fault:' + reason, () => { const result = view({ state: 'suspected-failed', reason }); assert.equal(result.tone, 'warning'); assert.ok(result.detail.length); });
for (const switchPending of [false, true]) test('hold-outranks-pending:' + switchPending, () => assert.equal(view({ state: 'suspected-failed', reason: 'backend-fault-hold', switchPending }).text, '虚拟手柄-失败'));
test('Steam-stopped-retains-actionable-warning', () => assert.match(view({ steamRunning: false }).detail, /Steam.*运行/));
test('native-final-failure-cannot-be-green', () => assert.equal(view({}, { ...protection, phase: 'failure', locked: false }).tone, 'warning'));
test('isolation-warning-preserves-local-output', () => { const result = view({ state: 'suspected-failed', reason: 'suppression-degraded', suppressionState: 'degraded' }, { ...protection, phase: 'success', locked: false }); assert.equal(result.text, '虚拟手柄-已开启，隔离异常'); assert.equal(result.tone, 'warning'); });
test('isolation-warning-during-inspection', () => assert.equal(view({ suppressionState: 'degraded' }).text, '虚拟手柄-检查中，隔离异常'));
test('isolation-warning-does-not-invent-output', () => { const result = view({ suppressionState: 'degraded', sourceLive: false }); assert.equal(result.text, '虚拟手柄-隔离异常'); assert.equal(result.tone, 'warning'); });
test('mismatched-protection-cannot-complete-current-mode', () => assert.equal(view({}, { ...protection, persona: 'elite', phase: 'success', locked: false }).tone, 'pending'));
test('same-persona-old-success-cannot-replace-new-request', () => { const next = { ...active, state: 'starting', startProtection: { ...protection, requestId: 5, phase: 'pending' } }; const old = { ...active, startProtection: { ...protection, locked: false, phase: 'success' } }; assert.equal(accept(next, old), next); assert.equal(accept(old, old, 5), null); });
test('new-request-with-missing-identity-cannot-use-old-success', () => assert.equal(accept(active, { ...active }, 5), null));
test('native-off-return-failure-persists', () => assert.equal(present({ state: 'suspected-failed', physicalReturnFailed: true }, false, 'disabled').tone, 'warning'));
test('native-off-return-work-is-pending', () => assert.equal(present({ physicalReturnPending: true, physicalReturnFailed: true }, false, 'disabled').tone, 'pending'));
const legacyBundle = await esbuild.build({ ...nodeBuild, entryPoints: [path.join(repo, 'tools/virtual_output_status_selftest.ts')] });
const legacy = spawnSync(process.execPath, ['-'], { input: legacyBundle.outputFiles[0].text, encoding: 'utf8', env: childEnv, windowsHide: true, timeout: 15000 });
report.legacy = { stdout: legacy.stdout || '', stderr: legacy.stderr || '' };
if (out) {
  writeBootFixtureFile(out, 'legacy-status.cjs', legacyBundle.outputFiles[0].contents);
  writeBootFixtureFile(out, 'legacy-status.log', report.legacy.stdout + report.legacy.stderr);
}
test('existing-TS-presentation-regression', () => {
  assert.ifError(legacy.error);
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.match(report.legacy.stdout, /^VIRTUAL_OUTPUT_PRESENTATION_PASS\b/m);
});

if (options.logs) {
  replay.profile = options['historical-replay'] ? 'historical' : 'field';
  delete replay.reason;
  try {
    const logRoot = displayOwnerDirectory(options.logs), records = [];
    replay.inputs = [];
    for (const name of ['virtual-gamepad.log.1', 'virtual-gamepad.log']) {
      const file = path.join(logRoot, name), entry = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!entry) continue;
      assert(entry.isFile() && !entry.isSymbolicLink(), 'Replay input must be an ordinary log: ' + name);
      assert(entry.size <= 16 * 1024 * 1024, 'Replay log exceeds the 16 MiB input limit: ' + name);
      const bytes = fs.readFileSync(file);
      replay.inputs.push({ file, sha256: createHash('sha256').update(bytes).digest('hex') });
      for (const [i, line] of bytes.toString('utf8').split('\n').entries()) {
        if (!line.trim()) continue;
        let value;
        try { value = JSON.parse(line); }
        catch (error) { throw new Error(`${name}:${i + 1}: invalid JSON`, { cause: error }); }
        assert(value && typeof value === 'object' && !Array.isArray(value), `${name}:${i + 1}: expected a log object`);
        records.push({ file: name, line: i + 1, value });
      }
    }
    assert(replay.inputs.length, 'Replay requires virtual-gamepad.log or virtual-gamepad.log.1');
    if (options['historical-replay']) assert.equal(replay.inputs.length, 2, 'Historical replay requires both original log segments');
    const select = (event, predicate = () => true) => records.filter(r => r.value.event === event && predicate(r.value));
    const sourceOf = ({ file, line, value }) => ({ file, line, time: value.time, pid: value.pid, writerProcessCreation100ns: value.writerProcessCreation100ns });
    const assertPersona = ({ file, line, value }) => assert(typeof value.persona === 'string' && value.persona.trim(), `${file}:${line}: missing persona`);
    replay.unprojected = [];
    // A host epoch can repeat across writers. Neither event is a full gamepad.state snapshot;
    // project each separately rather than filling gaps from earlier receipts.
    for (const row of select('virtual-ui-output')) {
      const r = row.value;
      if (r.persona === '' && r.phase === 'passthrough-requested' && r.frameAccepted === false) {
        replay.unprojected.push({ source: sourceOf(row), native: r, reason: 'Passthrough request without a reported persona or accepted frame.' });
        continue;
      }
      assertPersona(row);
      const receipt = { hostEpoch: r.hostEpoch, frameAccepted: r.frameAccepted, sourceLive: r.sourceLive };
      const result = present(receipt, true, r.persona);
      assert.notEqual(result.tone, 'on', 'A partial log receipt must not invent native runtime success.');
      replay.rows.push({ source: sourceOf(row), native: r, suppliedReceipt: receipt, result });
    }
    for (const row of select('virtual-start-protection-state')) {
      const r = row.value;
      assertPersona(row);
      const receipt = { requestedPersona: r.persona, startProtection: r };
      const result = present(receipt, r.persona !== 'disabled', r.persona);
      if (r.locked === true && r.candidateOutcome === 'failure') assert.notEqual(result.tone, 'warning', 'Candidate failure cannot be mistaken for a terminal failure.');
      assert.notEqual(result.tone, 'on', 'Protection final success alone is not a current output receipt.');
      replay.rows.push({ source: sourceOf(row), native: r, suppliedReceipt: receipt, result });
    }
    replay.finals = select('input-host-switch-verification', r => r.stage === 'final');
    replay.inspectionChanges = select('input-host-switch-verification', r => r.stage === 'inspection');
    replay.suppression = select('hidhide.visibility-snapshot').map(row => ({ source: sourceOf(row), time: row.value.time, suppressionDegraded: row.value.suppressionDegraded, configurationVerified: row.value.configurationVerified, filterAttached: row.value.filterAttached, externalVisibility: row.value.externalVisibility }));
    replay.observationLimit = 'Only partial log receipts were replayed. This does not establish the UI at screenshot time, a complete gamepad.state, current output, or Steam/game consumption.';
    if (options['historical-replay']) {
      const first = (rows, predicate = () => true) => rows.find(row => predicate(row.value));
      const coverage = {
        epoch2Open: first(select('input-host-open-result', r => r.epoch === 2)),
        epoch2Started: first(select('input-host-started', r => r.epoch === 2)),
        request4Success: first(replay.finals, r => r.requestId === 4 && r.outcome === 'success' && r.knownFaultChecks === 0),
        disabledCandidateFailureFinalSuccess: first(replay.finals, r => r.persona === 'disabled' && r.candidateOutcome === 'failure' && r.outcome === 'success'),
      };
      // Coverage records presence in the input, not that the receipts share one lifetime.
      replay.historicalCoverage = Object.fromEntries(Object.entries(coverage).map(([name, row]) => [name, row ? sourceOf(row) : null]));
      const missing = Object.keys(coverage).filter(name => !coverage[name]);
      assert.equal(missing.length, 0, 'Missing historical coverage: ' + missing.join(', '));
    }
    replay.status = replay.rows.length ? 'PASS' : 'INSUFFICIENT_EVIDENCE';
    if (!replay.rows.length) replay.reason = 'No virtual-ui-output or virtual-start-protection-state records to replay.';
  } catch (error) { replay.status = 'FAIL'; replay.error = String(error); }
}

if (out) {
  let session;
  try {
    const { parse, compileScript, compileStyle } = require('vue/compiler-sfc');
    let playwright;
    try { playwright = require('playwright'); } catch {
      const root = options['playwright-root'] || process.env.YMCC_TEST_PLAYWRIGHT_ROOT || path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node');
      playwright = createRequire(path.join(path.resolve(root), 'status-runtime.cjs'))('playwright');
    }
    const channelFile = path.join(repo, 'src/components/ControllerChannelStatus.vue'), pageFile = path.join(repo, 'src/views/ButtonMappingView.vue');
    const imports = new Map();
    const ipcStub = `export const calls=[];const handlers=new Map();export const getLastGamepadState=()=>null;export function on(name,fn){if(!handlers.has(name))handlers.set(name,new Set());handlers.get(name).add(fn);return()=>handlers.get(name).delete(fn)}export function emit(name,value){for(const fn of handlers.get(name)||[])fn(value)}export async function invoke(name,args){calls.push({name,args});if(name==='gyro.windowsSensors.get')return {contextStableAtCheck:true,selectedAtQuery:{gyro:{present:true}}};if(name==='oem.keys.status')return {schemaVersion:1,familyId:'msi-claw',deviceClass:'HandheldCompanion.Devices.ClawCG3EM',supported:true,keys:[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:true},{keyId:'m2',label:'M2',backIndex:2,captureImplemented:true},{keyId:'claw',label:'CLAW',backIndex:0,captureImplemented:true,triggerCapability:'click-only'},{keyId:'qs',label:'QS',backIndex:0,captureImplemented:true,triggerCapability:'click-only'}],runtime:{msiWmiState:2,msiWmiCurrent:true,keyboardActive:true,nativeRearAutomaticMapping:'held'}};if(name==='oem.keys.get')return {familyId:'msi-claw',supported:true,keys:[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:true},{keyId:'m2',label:'M2',backIndex:2,captureImplemented:true}]};if(name==='input.shortcutRuntime.get')return {active:false};return {}}`;
    const actual = new Set(['virtualOutputStatus', 'virtualStartProtectionView', 'virtualTargetPolicy', 'virtualTargetPolicyState', 'controllerPersona', 'controllerShortcutRules', 'controllerFeatureStatus', 'inputContracts']);
    const sfcPlugin = { name: 'actual-status-sfc', setup(build) {
      build.onResolve({ filter: /^fixture-ipc$/ }, () => ({ path: 'ipc', namespace: 'fixture' }));
      build.onResolve({ filter: /^@\// }, args => {
        const base = path.basename(args.path);
        if (args.path.endsWith('/ipc')) return { path: 'ipc', namespace: 'fixture' };
        if (args.path.endsWith('.vue')) return { path: args.path, namespace: 'stub-component' };
        if (actual.has(base)) return { path: path.join(repo, 'src', args.path.slice(2) + '.ts') };
        return { path: args.path, namespace: 'stub-import' };
      });
      build.onResolve({ filter: /^(\.\/|\.\.\/).*ipc$/ }, () => ({ path: 'ipc', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: ipcStub, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'stub-component' }, () => ({ contents: `export default {render(){return null}}`, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'stub-import' }, args => {
        const names = imports.get(args.path) || [];
        const defaults = {
          mouseModeState: `{value:{enabled:false}}`,
          readGameInputEditor: `async()=>({input:{revision:1,outputTarget:{buttonMappingEnabled:false,persona:'disabled'}},target:{exe:'',pid:0,processCreated:''},profile:null})`,
          VirtualStartProtectionActive: `class extends Error {}`,
          onInputSettingsChanged: `()=>()=>{}`, onGameInputEditorChanged: `()=>()=>{}`,
        };
        return { contents: [...names].map(name => `export const ${name}=${defaults[name] || '()=>undefined'};`).join('\n'), loader: 'js' };
      });
      build.onLoad({ filter: /\.vue$/ }, async args => {
        let source = fs.readFileSync(args.path, 'utf8');
        if (args.path === pageFile) {
          const channelTag = source.match(/<ControllerChannelStatus\s[^>]+\/>/)?.[0];
          assert(channelTag, 'Actual template must wire ControllerChannelStatus.');
          source = source.replace('</script>', 'defineExpose({physicalGyroSupported,physicalBackButtons,physicalBackButtonsCaptured,oemUsage,observedOemKeys,virtualOutputStatus,virtualOutputRuntime,applyInputSnapshot,acceptStartProtection});\n</script>');
          source = source.replace(/<template>[\s\S]*?<\/template>(?=\s*<style)/, '<template>' + channelTag + '</template>');
        }
        const { descriptor } = parse(source, { filename: args.path });
        const script = compileScript(descriptor, { id: 'status-test', inlineTemplate: true, genDefaultAs: '__component' });
        const { code: js } = await esbuild.transform(script.content, { loader: 'ts', format: 'esm' });
        for (const match of js.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)) {
          const names = match[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
          imports.set(match[2], new Set([...(imports.get(match[2]) || []), ...names]));
        }
        return { contents: js + '\nexport default __component;', loader: 'js', resolveDir: path.dirname(args.path) };
      });
    }};
    // Keep the actual status component; other page children are irrelevant to the wiring test.
    sfcPlugin.setup = ((setup) => build => { setup(build); build.onResolve({ filter: /^actual-channel$/ }, () => ({ path: channelFile })); })(sfcPlugin.setup);
    const entry = `import {createApp,ref,KeepAlive,h,nextTick} from 'vue';import Channel from 'actual-channel';import Page from ${JSON.stringify(pageFile.replaceAll('\\','/'))};import {emit,calls} from 'fixture-ipc';const visible=ref(true),instance=ref();const Wrapped={setup(){return()=>h(Page,{ref:instance})}};createApp({setup(){return()=>h(KeepAlive,null,{default:()=>visible.value?h(Wrapped):null})}}).mount('#page');const channel=ref({status:{text:'虚拟手柄-未开启',detail:'未请求',tone:'off'},gyroSupported:false,gyroEnabled:false,backButtons:0,physicalGyroSupported:true,physicalBackButtons:2,physicalBackButtonsCaptured:2});createApp({setup(){return()=>h(Channel,channel.value)}}).mount('#channel');window.test={emit,calls,visible,instance,channel,nextTick};`;
    // Redirect this one real child import while leaving the page's other children stubbed.
    const oldSetup = sfcPlugin.setup;
    sfcPlugin.setup = build => { build.onResolve({ filter: /^@\/components\/ControllerChannelStatus.vue$/ }, () => ({ path: channelFile })); oldSetup(build); };
    const built = await esbuild.build({ stdin: { contents: entry, loader: 'js', resolveDir: repo }, bundle: true, platform: 'browser', format: 'iife', write: false, plugins: [sfcPlugin], define: { __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' }, logLevel: 'silent' });
    writeBootFixtureFile(out, 'status-ui-bundle.js', built.outputFiles[0].contents);
    const css = compileStyle({ source: parse(fs.readFileSync(channelFile, 'utf8')).descriptor.styles[0].content, id: 'status-test', scoped: false }).code;
    session = await launchBootBrowser(() => playwright.chromium);
    const { browser } = session;
    ui.rows = []; ui.errors = [];
    for (const height of viewports) {
      const page = await browser.newPage({ viewport: { width: 1280, height } });
      page.on('pageerror', e => ui.errors.push(String(e)));
      await page.setContent('<html><meta charset="utf-8"><style>body{background:#111b28;color:#ddd;font-family:Arial;--text-dim:#aeb9c8;--accent:#63d7ad}#page,#channel{width:620px;margin:40px}</style><style>' + css + '</style><div id="page"></div><div id="channel"></div></html>');
      await page.addScriptTag({ content: built.outputFiles[0].text });
      await page.waitForFunction(() => window.test?.instance.value?.physicalBackButtons === 2);
      const initial = await page.locator('#page').innerText();
      assert.match(initial, /未开启/); assert.match(initial, /需虚拟手柄/); assert.match(initial, /待按键确认/); assert.match(initial, /专用按键/);
      await page.evaluate(async()=>{window.test.emit('gamepad.state',{oemPressedKeys:['m1','claw','unknown']});await window.test.nextTick()});
      assert.equal(await page.locator('#page [data-feature=back] strong').innerText(),'已收到 1/2');
      assert.equal(await page.locator('#page [data-feature=dedicated] strong').innerText(),'已收到 1/2');
      const checks = await page.evaluate(async ({ active, protection }) => {
        const t=window.test;const p=t.instance.value;
        p.applyInputSnapshot({revision:2,outputTarget:{persona:'steamdeck',buttonMappingEnabled:true}});
        t.emit('gamepad.state',{virtualOutput:{...active,startProtection:protection}});await t.nextTick();
        const inspection=document.querySelector('#page').innerText;
        const newer={...active,state:'starting',frameAccepted:false,startProtection:{...protection,requestId:5,phase:'pending'}};
        t.emit('gamepad.state',{virtualOutput:newer});t.emit('gamepad.state',{virtualOutput:{...active,startProtection:{...protection,phase:'success',locked:false}}});await t.nextTick();
        const requestId=p.virtualOutputRuntime?.startProtection?.requestId;
        p.physicalGyroSupported=null;t.visible.value=false;await t.nextTick();
        t.emit('gyro.telemetry',{sensorPresent:true});const hiddenIgnored=p.physicalGyroSupported===null;
        t.visible.value=true;await t.nextTick();t.emit('gyro.telemetry',{sensorPresent:true});await t.nextTick();
        const visibleApplied=p.physicalGyroSupported===true;
        return {inspection,requestId,hiddenIgnored,visibleApplied,calls:t.calls};
      }, { active, protection });
      assert.match(checks.inspection,/检查中/);assert.equal(checks.requestId,5);assert(checks.hiddenIgnored);assert(checks.visibleApplied);
      assert.equal(checks.calls.filter(c=>c.name==='gyro.windowsSensors.get').length,0);
      assert.equal(checks.calls.filter(c=>c.name==='oem.keys.status').length,2);
      assert.equal(checks.calls.filter(c=>/set|write|calibrat/i.test(c.name)).length,0);
      await page.evaluate(async()=>{const t=window.test;t.channel.value={...t.channel.value,physicalGyroSupported:null,physicalBackButtons:null};await t.nextTick()});
      const unknown=await page.locator('#channel').innerText();assert(!unknown.includes('不支持'));assert.match(unknown,/待确认/);
      const bounds=await page.locator('#channel .controller-channel').evaluateAll(els=>els.map(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth})));
      assert(bounds.length===3&&bounds.every(b=>b.scrollWidth<=b.width+1));
      assert(Math.max(...bounds.map(b=>b.width))-Math.min(...bounds.map(b=>b.width))<=1);
      await page.locator('#page [data-feature=back]').click();
      assert(await page.locator('#page .controller-channel-detail').isVisible());
      await page.locator('#page [data-feature=back]').press('Enter');
      assert.equal(await page.locator('#page .controller-channel-detail').count(),0);
      writeBootFixtureFile(out, screenshotName(height), await page.screenshot());
      ui.rows.push({viewport:{width:1280,height},initial,unknown,checks,bounds});await page.close();
    }
    assert.deepEqual(ui.errors,[]);ui.status='PASS';
    ui.scope='Actual ControllerChannelStatus SFC and actual ButtonMapping setup, lifecycle/event callbacks and original status tag; unrelated page children/API calls stubbed. No full-page navigation or hardware acceptance claim.';
  } catch (error) { ui.status='FAIL';ui.error=String(error); } finally {
    try { await session?.close(); }
    catch (error) { ui.status = 'FAIL'; ui.cleanupError = String(error); }
  }
}
report.status = rows.some(row => row.status === 'FAIL') || replay.status === 'FAIL' || replay.status === 'INSUFFICIENT_EVIDENCE' || ui.status === 'FAIL' ? 'FAIL' : 'PASS';
report.summary = { tests: rows.length, passed: rows.filter(r => r.status === 'PASS').length, failed: rows.filter(r => r.status === 'FAIL').length, replay: replay.status, browser: ui.status };
if (out) {
  for (const [name, value] of [['virtual-output-status-log-replay.json', replay], ['virtual-output-status-ui.json', ui], [reportName, report]]) writeBootFixtureFile(out, name, JSON.stringify(value, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.status, ...report.summary, report: path.join(out, reportName) }));
} else console.log(JSON.stringify(report));
process.exitCode = report.status === 'PASS' ? 0 : 1;
