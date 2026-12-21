// Real Vue controller UI + real settings repository; storage and IPC stay in memory.
// Run: node tools/external_controller_priority_ui_browser_selftest.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

const root = process.env.YMCC_CONTROLLER_SOURCE_ROOT;
assert(root && path.isAbsolute(root), 'Explicit current source root required');
const require = createRequire(path.join(root, 'package.json'));
const { build } = require('esbuild');
const { parse, compileScript, compileStyle } = require('vue/compiler-sfc');
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime && path.isAbsolute(runtime),'Browser module directory required');
const { chromium } = createRequire(path.join(runtime, '_external-priority-test.cjs'))('playwright');
const styles = [];
const shortcutPowerOnly = process.argv.includes('--shortcut-power-only');
const priorityPowerOnly = process.argv.includes('--priority-power-only');
const mocks = {
  '@/bridge/api': `
    const clone = v => structuredClone(v);
    export const shell = { open: async () => { throw new Error('External launch forbidden'); } };
    export const fs = {
      exists: async file => file.endsWith('yeman-settings.json'),
      readTextFile: async () => {
        const f = window.__fixture;
        if (f.throwRead) throw new Error('Read failed');
        return JSON.stringify(f.settings);
      },
    };
    export const settingsStore = {
      read: async () => {
        const f = window.__fixture;
        if (f.throwRead) throw new Error('Read failed');
        const content = JSON.stringify(f.settings);
        if (f.delayRead) {
          f.delayRead = false;
          await new Promise(resolve => f.releaseRead = resolve);
        }
        return { content, stamp: String(JSON.parse(content).input.revision), unchanged: false };
      },
      write: async (_path, content, options) => {
        const f = window.__fixture;
        f.writes.push({ next: JSON.parse(content), expected: options.expectedInputRevision });
        if (f.delayWrite) await new Promise(resolve => f.releaseWrite = resolve);
        if (f.failWrite) return { ok: false };
        if (f.conflicts > 0) {
          f.conflicts--;
          f.settings.input.revision++;
          f.settings.input.outputTarget.persona = 'elite';
          f.settings.input.ownership.concurrentField = { preserved: true };
          return { ok: false, reason: 'revision-conflict', content: JSON.stringify(f.settings) };
        }
        if (f.settings.input.revision !== options.expectedInputRevision) {
          return { ok: false, reason: 'revision-conflict', content: JSON.stringify(f.settings) };
        }
        f.settings = JSON.parse(content);
        const committedContent = JSON.stringify(f.settings);
        if (f.afterCommit) {
          f.settings.input.revision++;
          f.settings.input.ownership.externalControllerPriority = false;
          f.settings.input.outputTarget.persona = 'elite';
        }
        return { ok: true, content: committedContent };
      },
    };`,
  '@/bridge/ipc': `export function setGyroTelemetryInterest(){};
    export function isNativeRuntime() { return false; }
    export class IpcTimeoutError extends Error {}
    export function on(name, cb) {
      const callbacks = window.__fixture.events[name] ??= new Set();
      callbacks.add(cb); return () => callbacks.delete(cb);
    }
    export async function invoke(method, _payload, options) {
      window.__fixture.requests.push(method);
      if (method === 'oem.keys.status') {
        const f = window.__fixture;
        if (f.dropOemStatus) {
          f.dropOemStatus = false;
          f.expireOemStatus = () => {};
          await new Promise((_, reject) => {
            if (options?.timeoutMs > 0) f.expireOemStatus = () => reject(new IpcTimeoutError('Lost OEM status response'));
          });
        }
        return structuredClone(f.oemCatalog ?? { schemaVersion: 1, deviceClass: 'unsupported', supported: false, keys: [] });
      }
      if (method === 'power.lifecycle') {
        const f = window.__fixture;
        if (f.powerReadUnavailable && options?.signal !== f.shortcutReadSignal) throw new Error('Lost shared reconcile read');
        return structuredClone(window.__fixture.power);
      }
      if (method === 'input.shortcutRuntime.get') {
        const f = window.__fixture;
        f.shortcutReadSignal = options?.signal;
        const reply = { active: false, persona: 'disabled', virtualEnabled: false, gyroEnabled: false, ...f.shortcut };
        if (f.dropShortcut) {
          f.dropShortcut = false;
          f.expireShortcut = () => {};
          await new Promise((_, reject) => {
            if (options?.timeoutMs > 0) f.expireShortcut = () => reject(new IpcTimeoutError('Lost shortcut response'));
          });
        }
        if (f.holdShortcut) { f.holdShortcut = false; await new Promise(resolve => { f.releaseShortcut = resolve; }); f.heldShortcutReturned = true; }
        if (f.failShortcut) { f.failShortcut = false; throw new Error('Lost shortcut read'); }
        if (f.incompleteShortcut) { f.incompleteShortcut = false; return { active: false }; }
        return reply;
      }
      if (method === 'input.shortcutRuntime.clear') { window.__fixture.shortcut = null; return { ok: true }; }
      throw new Error('Unexpected Native request: ' + method);
    }`,
  '@/bridge/gameInputOverride': `
    const callbacks = new Set();
    export function getGameInputOverrideState() { return { locked: !!window.__fixture.settings.input.gameOverride }; }
    export function subscribeGameInputOverrideState(cb) { callbacks.add(cb); return () => callbacks.delete(cb); }
    export function notifyOverride() { for (const cb of callbacks) cb(getGameInputOverrideState()); }`,
  '@/bridge/gameproc': `export async function closeJoyxoffIfRunning() { throw new Error('Process control forbidden'); }`,
};
for (const component of ['SteamDeckMouseSensitivity', 'ScreenTouchpadsSettings', 'ControllerShortcutsCard', 'ControllerFeedbackCapabilitiesCard', 'UsbipUpgradeStatus']) {
  mocks[`@/components/${component}.vue`] = 'export default { render() { return null; } };';
}
mocks['@/views/ControllerShortcutEditorView.vue'] = 'export default { render() { return null; } };';

mocks['@/bridge/performanceSchedule'] = `
 export function allowsGameCustomAutoMemory(config){
  if(config.autoMemory===true)throw Error('Per-game automatic writes outside this suite');
  return false;
 }
 export async function loadGameCustomConfig(){return {schemaVersion:1,entries:{}};}
 export function onGameCustomConfigChanged(){return ()=>{};}
 export function gameProfileInputRevision(){return 0;}
 export async function patchGameCustomProfile(){throw Error('Per-game profile writes outside this suite');}
 export async function removeGameCustomProfile(){throw Error('Per-game profile removal outside this suite');}
 export async function restorePerformanceScheduleIfConfigured(){throw Error('Hardware schedule outside this suite');}
`;
mocks['@/bridge/gamePolicyTarget'] = `
 export async function detectPolicyGame(){return null;}
 export function getPolicyGame(){return null;}
 export function gamePolicyKey(){return '';}
 export function subscribePolicyGameStatus(cb){(window.__fixture.ownerListeners ??= new Set()).add(cb);return()=>window.__fixture.ownerListeners.delete(cb);}
`;
mocks['@/bridge/gamedetect'] = 'export function detectedGameName(){return null;}';
mocks['@/bridge/gameInputOverride'] += '\nexport function buildGameInputOverlay(){throw Error("Per-game overlay outside this suite");}';
mocks['@/bridge/gameInputOverride'] = mocks['@/bridge/gameInputOverride'].replace('for (const cb of callbacks) cb(getGameInputOverrideState());','for (const cb of callbacks) cb(getGameInputOverrideState()); for (const cb of window.__fixture.ownerListeners ?? []) cb();');

// Execute the production entry-focus selection against this same real page.
const controllerEngine = fs.readFileSync(path.join(root, 'src/gamepad/engine.ts'), 'utf8').replace(/\r\n/g, '\n');
const focusDeclaration = signature => {
  const start = controllerEngine.indexOf(signature), end = controllerEngine.indexOf('\n}\n', start);
  assert(start >= 0 && end > start, 'Production focus declaration required: ' + signature);
  return controllerEngine.slice(start, end + 2);
};
const focusSelector = controllerEngine.match(/const FOCUSABLE =\s*('[^']+');/);
assert(focusSelector, 'Production focus selector required');
const initialFocusSource = [
  "import { GAMEPAD_DROPDOWN_MENU, isGamepadFocusCandidate, openGamepadDropdown, topGamepadModal } from './src/gamepad/controlScope';",
  "import { focusGamepadElement } from './src/gamepad/focus';",
  "import type { SpatialMeasurements } from './src/gamepad/spatial';",
  'let sliderEditMode = null; const FOCUSABLE = ' + focusSelector[1] + ';',
  focusDeclaration('function focusables('),
  focusDeclaration('function cancelPerformanceSliderEdit(): boolean {'),
  focusDeclaration('function focusFirst(): boolean {'),
  'window.__controllerInitialFocus = focusFirst;',
].join('\n');

const entry = `
  import { createApp } from 'vue';
  import Page from './src/views/ButtonMappingView.vue';
  import { normalizeSettings, evaluateInputCas, evaluateInputCasWrite, compareAndSwapInputSettings,
    setSettingsDirectory, loadSettings, onInputSettingsChanged, clearSettingsCache, acceptNativeInputSettingsCommit } from './src/bridge/settingsRepository';
  import { computeInputConfigHash } from './src/bridge/inputConfigHash';
  import { externalControllerPriorityPresentation, virtualOutputPresentation } from './src/bridge/virtualOutputStatus';
  import { notifyOverride } from '@/bridge/gameInputOverride';
  ${shortcutPowerOnly || priorityPowerOnly ? `import { onInputShortcutRuntime } from './src/bridge/inputShortcutRuntimeState';
  import { getSharedPowerLifecycleDiagnostics, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile } from './src/bridge/powerLifecycleState';
  import { setNativeWindowVisible } from './src/bridge/uiLifecycle';
  window.__setWindowVisible = setNativeWindowVisible;
  window.__observeShortcut = listener => onInputShortcutRuntime(value => { window.__fixture.observedShortcut = value; listener?.(value); });
  window.__sharedPowerReads = () => getSharedPowerLifecycleDiagnostics().counters.readStarted ?? 0;
  window.__confirmPower = () => requestSharedPowerLifecycleReconcile('shortcut-foreground');` : ''}
  const settings = normalizeSettings({ input: {
    revision: 7,
    outputTarget: { persona: 'steamdeck', buttonMappingEnabled: true, futureTarget: { keep: true } },
    ownership: { mode: 'ymcc-semantic', frontendSummonVirtualControl: true, futureOwnership: { keep: 'yes' }${priorityPowerOnly ? ', externalControllerPriority: true' : ''} },
    gameOverride: { identity: 'fixture-game', outputTarget: { persona: 'dualsense-edge' }, futureGame: 42 },
  } });
  window.__fixture = { settings, writes: [], requests: [], events: {}, conflicts: 0,
    power: { phase: 'ready', known: true, hardwareWritesAllowed: true, notificationPending: false,
      generation: 3, suspendSerial: 2, observedNotificationSequence: 10, publicationRevision: 10 } };
  setSettingsDirectory('C:/fixture-no-device');
  window.__emit = (name, payload) => { if (name === 'input.shortcutRuntime') window.__fixture.shortcut = payload; for (const cb of window.__fixture.events[name] ?? []) cb(payload); };
  window.__audit = { normalizeSettings, evaluateInputCas, evaluateInputCasWrite, compareAndSwapInputSettings,
    externalControllerPriorityPresentation, virtualOutputPresentation, notifyOverride, loadSettings,
    acceptInputReceipt(input) { return acceptNativeInputSettingsCommit(input,input.revision,computeInputConfigHash(input)); } };
  ${shortcutPowerOnly ? 'window.__offQueuedPowerProbe = onSharedPowerLifecycle(() => {}, {onReadyRecheck: () => { const f=window.__fixture; if (!f.queueShortcutOnConfirmation) return; f.queueShortcutOnConfirmation=false; f.powerReadUnavailable=true; f.failShortcut=true; window.__emit("input.shortcutRuntime", {active:true,persona:"elite",virtualEnabled:true,gyroEnabled:false}); }});' : ''}
  let app = createApp(Page); app.mount('#app');
  window.__unmount = () => app.unmount();
  window.__reload = () => { app.unmount(); clearSettingsCache(); app = createApp(Page); app.mount('#app'); };
`;
const built = await build({
  stdin: { contents: entry + initialFocusSource, loader: 'ts', resolveDir: root },
  bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  alias: { '@': path.join(root, 'src') }, define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'external-priority-memory-fixture', setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => {
      if (args.path in mocks) return { path: args.path, namespace: 'fixture' };
      if (args.path === './ipc' && /(?:inputShortcutRuntimeState|powerLifecycleState)\.ts$/.test(args.importer)) return { path: '@/bridge/ipc', namespace: 'fixture' };
      const provider = {'./performanceSchedule':'@/bridge/performanceSchedule','./gamePolicyTarget':'@/bridge/gamePolicyTarget','./gamedetect':'@/bridge/gamedetect','./gameInputOverride':'@/bridge/gameInputOverride'}[args.path];
      if(provider) return {path:provider,namespace:'fixture'};
      if (args.path === './api' && args.importer.endsWith('settingsRepository.ts')) return { path: '@/bridge/api', namespace: 'fixture' };
    });
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'ts', resolveDir: root }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      const { descriptor, errors } = parse(fs.readFileSync(args.path, 'utf8'), { filename: args.path });
      assert.deepEqual(errors, []);
      const id = 'data-v-' + createHash('sha256').update(args.path).digest('hex').slice(0, 8);
      const compiled = compileScript(descriptor, { id, inlineTemplate: true });
      for (const style of descriptor.styles) {
        const result = compileStyle({ source: style.content, filename: args.path, id, scoped: style.scoped });
        assert.deepEqual(result.errors, []); styles.push(result.code);
      }
      return { contents: compiled.content.replace('export default', 'const _component =') + '\n_component.__scopeId=' + JSON.stringify(id) + ';export default _component;', loader: 'ts', resolveDir: path.dirname(args.path) };
    });
  } }],
});
const js = built.outputFiles[0].text;
const css = fs.readFileSync(path.join(root, 'src/styles/tokens.css'), 'utf8') + '\n' + styles.join('\n');
const html = '<!doctype html><meta charset="utf-8"><style>' + css + '\nbody{margin:0;background:var(--bg-solid);color:var(--text);font-family:system-ui}#app{padding:16px;max-width:800px;margin:auto}</style><main id="app"></main><script src="/fixture.js"></script>';
const server = createServer((request, response) => {
  response.setHeader('Content-Type', request.url === '/fixture.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
  response.end(request.url === '/fixture.js' ? js : html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const cases = [], errors = [];
const frontendIsolationOnly = process.argv.includes('--frontend-isolation-only');
const prioritySettingsOnly = process.argv.includes('--priority-settings-only');
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  page.on('pageerror',error=>errors.push(error.message));
  const toggle=page.getByRole('switch',{name:'外置优先',exact:true});
  const idle=()=>page.waitForFunction(()=>{const t=document.querySelector('[role=switch][aria-describedby=external-priority-status]');return t&&!t.disabled;});
  const ready=async()=>{await page.goto('http://127.0.0.1:'+server.address().port);await idle();};
  const saved=()=>page.evaluate(()=>structuredClone(window.__fixture.settings.input));
  const checked=async value=>{try{await page.waitForFunction(value=>document.querySelector('[role=switch][aria-describedby=external-priority-status]')?.getAttribute('aria-checked')===String(value),value,{timeout:3000});}catch(error){console.error('CURRENT_UI_STATE '+JSON.stringify(await page.evaluate(()=>({input:window.__fixture.settings.input,writes:window.__fixture.writes,title:document.querySelector('[role=switch][aria-describedby=external-priority-status]')?.title,checked:document.querySelector('[role=switch][aria-describedby=external-priority-status]')?.getAttribute('aria-checked')}))));assert.equal(await toggle.getAttribute('aria-checked'),String(value));throw error;}assert.equal(await toggle.getAttribute('aria-checked'),String(value));};
  const emit=async value=>{await page.evaluate(value=>{
    const p=window.__fixture.power;
    window.__emit('gamepad.state',{
      inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],
      ...value,
      ...(value.virtualOutput?{virtualOutput:{startProtection:{requestId:0,locked:false,phase:'idle'},...value.virtualOutput}}:{})
    });
  },value);await page.waitForTimeout(20);};
  const status=page.locator('.controller-output-status strong');
  await ready();const baseline=await saved();
  if (priorityPowerOnly) {
    const priority={enabled:true,state:'active',externalPresent:true,builtinHidden:true,virtualSuspended:true};
    const paused={state:'external-priority',requestedPersona:'steamdeck'};
    const notice=(scope,externalPriority=priority,virtualOutput=paused)=>emit({inputReceiptPowerScope:scope,externalPriority,virtualOutput});
    const publish=patch=>page.evaluate(patch=>{
      const f=window.__fixture;Object.assign(f.power,patch);
      window.__emit('power.lifecycleChanged',structuredClone(f.power));
    },patch);
    await page.waitForFunction(()=>window.__fixture.requests.includes('input.shortcutRuntime.get'));
    await notice(undefined);assert.match(await toggle.getAttribute('title'),/^已开启，状态待确认/,'an unscoped observation cannot confirm passthrough');
    assert.equal(await status.textContent(),'待确认','unscoped virtual output cannot confirm pause');
    await notice([3,2,10]);assert.match(await toggle.getAttribute('title'),/^外接手柄直通/);
    assert.equal(await status.textContent(),'外接优先暂停');
    await publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11});
    assert.match(await toggle.getAttribute('title'),/^已开启，状态待确认/,'suspend must withdraw the old passthrough status');
    assert.equal(await status.textContent(),'待确认','suspend must withdraw the old virtual output');
    await notice([3,2,10]);assert.match(await toggle.getAttribute('title'),/^已开启，状态待确认/,'old receipt delivered after suspend is rejected');
    await publish({phase:'resuming',observedNotificationSequence:12,publicationRevision:12});
    await notice([3,3,12]);assert.match(await toggle.getAttribute('title'),/^已开启，状态待确认/,'a future receipt cannot authorize its own scope');
    await publish({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:12,publicationRevision:13});
    assert.match(await toggle.getAttribute('title'),/^外接手柄直通/,'matching Ready applies the retained receipt without another device event');
    assert.equal(await status.textContent(),'外接优先暂停','matching Ready applies virtual output from the same receipt');
    await publish({publicationRevision:14});
    assert.match(await toggle.getAttribute('title'),/^外接手柄直通/,'metadata-only publication preserves the current report');
    await notice([3,2,10],{...priority,state:'degraded'}, {state:'recovering',requestedPersona:'steamdeck',startProtection:{requestId:7,phase:'pending',locked:true,elapsedMs:0,remainingMs:30000}});
    assert.match(await toggle.getAttribute('title'),/^外接手柄直通/,'late old receipt cannot replace the current report');
    assert.equal(await status.textContent(),'外接优先暂停','late prior-round lock cannot replace the current virtual output');
    assert.equal(await page.getByRole('button',{name:'PS5',exact:true}).isDisabled(),false);
    await publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:4,observedNotificationSequence:13,publicationRevision:15});
    await notice([3,3,12]);
    await page.evaluate(() => { window.__fixture.dropOemStatus = true; window.__fixture.oemCatalog = { schemaVersion: 1, supported: true,
      familyId: 'onexplayer', deviceClass: 'HandheldCompanion.Devices.OneXPlayerApex',
      keys: [{keyId:'turbo',label:'Turbo',backIndex:null,captureImplemented:true,triggerCapability:'full'}] }; });
    await publish({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:14,publicationRevision:16});
    const dedicated = page.locator('[data-feature="dedicated"]');
    const keyCount = dedicated.locator('.channel-count');
    await page.waitForFunction(() => typeof window.__fixture.expireOemStatus === 'function');
    const readCount = method => page.evaluate(method => window.__fixture.requests.filter(value => value === method).length, method);
    const heldOemReads = await readCount('oem.keys.status'), beforeConfirmation = await readCount('power.lifecycle');
    await page.evaluate(() => window.__confirmPower());
    await page.waitForFunction(count => window.__fixture.requests.filter(value => value === 'power.lifecycle').length > count, beforeConfirmation);
    assert.equal(await readCount('oem.keys.status'), heldOemReads, 'Ready confirmation must not overlap the held OEM read');
    await page.evaluate(() => window.__fixture.expireOemStatus());
    await page.waitForFunction(() => document.querySelector('[data-feature="dedicated"] .channel-count')?.textContent === '0/1', null, {timeout:2000})
      .catch(() => assert.fail('Lost OEM status must expire and use the retained same-scope Ready confirmation'));
    assert.equal(await readCount('oem.keys.status'), heldOemReads + 1, 'the expired OEM read resumes once');
    await page.waitForFunction(() => document.querySelector('[data-feature="dedicated"] .channel-count')?.textContent === '0/1', null, {timeout:3000});
    await emit({inputReceiptPowerScope:[3,3,12],oemPressedKeys:['turbo']});
    assert.equal(await keyCount.textContent(),'0/1','prior-round sampled OEM press cannot confirm a key in the new round');
    assert((await dedicated.getAttribute('title')).startsWith('待按键确认'));
    await emit({inputReceiptPowerScope:undefined,oemPressedKeys:['turbo']});
    assert.equal(await keyCount.textContent(),'0/1','unscoped sampled OEM press cannot confirm a key');
    assert((await dedicated.getAttribute('title')).startsWith('待按键确认'));
    await emit({inputReceiptPowerScope:[3,4,14],oemPressedKeys:['turbo']});
    assert.equal(await keyCount.textContent(),'1/1','current sampled OEM press still confirms the key');
    assert((await dedicated.getAttribute('title')).startsWith('已收到 1/1'));
    assert.match(await toggle.getAttribute('title'),/^已开启，状态待确认/,'new Ready cannot reuse the previous receipt');
    await notice([3,4,14]);assert.match(await toggle.getAttribute('title'),/^外接手柄直通/);
    const switchTarget=page.getByRole('button',{name:'PS5',exact:true});
    await notice([3,4,14],priority,{...paused,startProtection:{requestId:8,phase:'pending',locked:true,elapsedMs:0,remainingMs:30000}});
    assert.equal(await switchTarget.isDisabled(),true,'current protection still locks the target selector');
    await notice([3,4,14],priority,{...paused,startProtection:{requestId:8,phase:'success',locked:false}});
    assert.equal(await switchTarget.isDisabled(),false,'current terminal receipt releases the target selector');
    await publish({phase:'resuming',hardwareWritesAllowed:false,publicationRevision:17});
    assert.equal(await status.textContent(),'待确认','withdrawn Ready clears the current report');
    await notice([3,4,14]);
    await publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:18});
    assert.equal(await status.textContent(),'待确认','late receipt from a withdrawn Ready scope is not replayed');
    await publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:5,observedNotificationSequence:15,publicationRevision:19});
    await notice([3,5,16],priority,{...paused,startProtection:{requestId:9,phase:'success',locked:false}});
    assert.equal(await status.textContent(),'待确认','strictly newer receipt still waits for the shared owner');
    await publish({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:16,publicationRevision:20});
    assert.equal(await status.textContent(),'外接优先暂停','receipt ahead of the phase publication also survives');
    await publish({phase:'ready',hardwareWritesAllowed:false,notificationPending:true,suspendSerial:6,observedNotificationSequence:17,publicationRevision:21});
    await notice([3,6,17],priority,{...paused,startProtection:{requestId:10,phase:'success',locked:false}});
    assert.equal(await status.textContent(),'待确认','pending Ready cannot authorize a device observation');
    await publish({hardwareWritesAllowed:true,notificationPending:false,publicationRevision:22});
    assert.equal(await status.textContent(),'外接优先暂停','confirmed Ready must consume the held receipt from its exact scope');
    await publish({hardwareWritesAllowed:false,notificationPending:true,suspendSerial:7,observedNotificationSequence:18,publicationRevision:23});
    await notice([3,7,18],priority,{...paused,startProtection:{requestId:11,phase:'success',locked:false}});
    await publish({phase:'suspended',notificationPending:false,suspendSerial:8,observedNotificationSequence:19,publicationRevision:24});
    await publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:25});
    assert.equal(await status.textContent(),'待确认','a new suspend retires the receipt held for an unconfirmed Ready');
    await notice([3,8,19],priority,{...paused,startProtection:{requestId:12,phase:'success',locked:false}});
    assert.equal(await status.textContent(),'外接优先暂停','current receipt can still confirm after the next suspend');
    // Inspecting status requests a fresh object. It must not erase the same
    // device's physical receipts or mix them with another catalog or mode.
    const identity={familyId:'asus-rog-ally-x',deviceClass:'HandheldCompanion.Devices.XboxROGAllyX'};
    await page.evaluate(identity => {
      window.__fixture.oemCatalog={...identity,schemaVersion:1,supported:true,
        keys:['cc','ac','lib','rog-xbox-guide'].map(keyId=>({keyId,label:keyId,backIndex:0,captureImplemented:true,triggerCapability:'click-only'}))};
    },identity);
    const inspect=async()=>{
      const before=await readCount('oem.keys.status');
      if(await dedicated.getAttribute('aria-expanded')==='true')await dedicated.click();
      await dedicated.click();
      await page.waitForFunction(before=>window.__fixture.requests.filter(m=>m==='oem.keys.status').length>before,before);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    };
    const click=async(key,revision=25)=>page.evaluate(receipt=>window.__emit('oem.keys.observed',receipt),
      {...identity,schemaVersion:1,route:key==='rog-xbox-guide'?'rog-embedded-guide':'rog-hid-click',
       observedKeys:[key],inputReceiptPowerScope:[3,8,19],inputReceiptPowerPublicationRevision:revision});
    await inspect();
    assert.equal(await keyCount.textContent(),'0/3','catalog replacement resets keys');
    await click('cc',24);await click('ac');
    assert.equal(await keyCount.textContent(),'0/3','stale receipts and legacy actions do not count');
    await click('rog-xbox-guide');await click('rog-xbox-guide');
    assert.equal(await keyCount.textContent(),'1/3','Guide is one physical key');
    await inspect();
    assert.equal(await keyCount.textContent(),'1/3','opening details preserves the Guide receipt');
    const beforeShow=await readCount('oem.keys.status');
    await page.evaluate(()=>{window.__setWindowVisible(false);window.__setWindowVisible(true);});
    await page.waitForFunction(before=>window.__fixture.requests.filter(m=>m==='oem.keys.status').length>before,beforeShow);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert.equal(await keyCount.textContent(),'1/3','showing the same window preserves the Guide receipt');
    await emit({inputReceiptPowerScope:[3,8,19],inputReceiptPowerPublicationRevision:25,oemPressedKeys:['cc']});
    assert.equal(await keyCount.textContent(),'2/3','the held key joins the Guide receipt');
    await click('cc');
    assert.equal(await keyCount.textContent(),'2/3','held and click reports for one key count once');
    await click('lib');await inspect();
    assert.equal(await keyCount.textContent(),'3/3','same-channel refreshed catalog preserves all distinct physical keys');
    await publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:9,observedNotificationSequence:20,publicationRevision:26});
    await publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:27});
    await page.waitForFunction(()=>document.querySelector('[data-feature="dedicated"] .channel-count')?.textContent==='0/3',null,{timeout:2000});
    await click('rog-xbox-guide');
    assert.equal(await keyCount.textContent(),'0/3','a retired Guide edge cannot confirm input after resume');
    assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({status:'PASS',cases:['unscoped-receipt-cannot-confirm-priority-or-output','suspend-retires-priority-and-output','late-receipt-cannot-replace-status-or-lock-switch','same-scope-resuming-receipt-replayed-after-matching-ready','metadata-preserves-current-priority','next-ready-requires-its-own-receipt','current-protection-locks-and-releases-switch','withdrawn-ready-receipt-not-replayed','receipt-before-matching-phase-retained','pending-ready-retains-exact-scope-receipt','new-suspend-retires-pending-ready-receipt',
      'rog-same-device-inspection-keeps-distinct-keys','rog-window-show-keeps-guide','rog-held-and-click-count-once','rog-suspend-retires-guide-receipt'],hardwareCalls:0}));
  } else if (shortcutPowerOnly) {
    const reads=()=>page.evaluate(()=>window.__fixture.requests.filter(method=>method==='input.shortcutRuntime.get').length);
    const activePersona=()=>page.locator('.persona-btn.active').textContent();
    const powerReads=()=>page.evaluate(()=>window.__sharedPowerReads());
    const power=patch=>page.evaluate(patch=>{
      const f=window.__fixture;Object.assign(f.power,patch);
      window.__emit('power.lifecycleChanged',structuredClone(f.power));
    },patch);
    await page.waitForFunction(()=>window.__fixture.requests.includes('input.shortcutRuntime.get'));
    await page.evaluate(()=>{window.__offShortcut=window.__observeShortcut();});
    if (process.argv.includes('--shortcut-late-notice')) {
      await page.evaluate(()=>{
        const f=window.__fixture;
        f.powerReadUnavailable=false;
        f.heldShortcutReturned=false;
        f.releaseShortcut=null;
        f.holdShortcut=true;
        f.shortcut={active:true,persona:'elite',virtualEnabled:true,gyroEnabled:false};
        window.__offLateShortcut=window.__observeShortcut(value=>{
          if(value?.persona==='elite')f.sawRetiredShortcut=true;
        });
        delete f.sawRetiredShortcut;
        window.__emit('input.shortcutRuntime',f.shortcut);
      });
      await page.waitForFunction(()=>typeof window.__fixture.releaseShortcut==='function');
      await page.evaluate(()=>{
        const f=window.__fixture;
        Object.assign(f.power,{phase:'suspended',hardwareWritesAllowed:false,suspendSerial:8,observedNotificationSequence:21,publicationRevision:21});
        f.releaseShortcut();
      });
      await page.waitForFunction(()=>window.__fixture.heldShortcutReturned===true);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(()=>window.__fixture.sawRetiredShortcut),undefined,'late Native runtime must stay hidden while sleep broadcast is pending');
      assert.equal(await activePersona(),'SteamDeck');
      await page.evaluate(()=>{window.__fixture.shortcut={active:true,persona:'dualsense-edge',virtualEnabled:true,gyroEnabled:false};});
      await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:22,publicationRevision:22});
      await page.waitForFunction(()=>window.__fixture.observedShortcut?.persona==='dualsense-edge');
      await page.evaluate(()=>window.__offLateShortcut());
      assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);
      await page.evaluate(()=>{window.__unmount();window.__offShortcut();window.__offQueuedPowerProbe();});
      assert.equal(await page.evaluate(()=>window.__fixture.events['input.shortcutRuntime'].size),0);
      assert.deepEqual(errors,[]);
      console.log(JSON.stringify({status:'PASS',cases:['late-sleep-notice-rejects-retired-shortcut-and-wake-recovers'],hardwareCalls:0}));
    } else {
    const initial=await reads();
    await page.evaluate(()=>{
      const f=window.__fixture;f.holdShortcut=true;
      window.__emit('input.shortcutRuntime',{active:true,persona:'elite',virtualEnabled:true,gyroEnabled:false});
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseShortcut==='function');
    assert.equal(await reads(),initial+1,'page and second observer must share one runtime read');
    await power({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11});
    assert.equal(await reads(),initial+1);
    await page.evaluate(()=>{const f=window.__fixture;f.failShortcut=true;f.shortcut={active:true,persona:'dualsense-edge',virtualEnabled:true,gyroEnabled:false};});
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:12,publicationRevision:12});
    await page.waitForFunction(()=>document.querySelector('.persona-btn.active')?.textContent==='PS5',null,{timeout:3000});
    assert.equal(await reads(),initial+3,'the failed read recovers with one shared recheck without a foreground hint');
    await page.evaluate(()=>window.__fixture.releaseShortcut());
    await page.waitForFunction(()=>window.__fixture.heldShortcutReturned===true);
    assert.equal(await activePersona(),'PS5','old reply cannot replace the recovered runtime');
    assert.equal(await page.evaluate(()=>window.__fixture.observedShortcut?.persona),'dualsense-edge');
    await power({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:4,observedNotificationSequence:13,publicationRevision:13});
    await page.evaluate(()=>{window.__fixture.incompleteShortcut=true;});
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:14,publicationRevision:14});
    await page.waitForFunction(()=>document.querySelector('.persona-btn.active')?.textContent==='PS5',null,{timeout:3000});
    assert.equal(await reads(),initial+5,'the incomplete read recovers with one shared recheck without a foreground hint');
    await power({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:5,observedNotificationSequence:15,publicationRevision:15});
    await page.evaluate(()=>{const f=window.__fixture;f.failShortcut=true;f.incompleteShortcut=true;});
    const beforeRepair=await powerReads();
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:16,publicationRevision:16});
    await page.waitForFunction(()=>!window.__fixture.failShortcut&&!window.__fixture.incompleteShortcut);
    assert.equal(await reads(),initial+7,'a second failure must not loop');
    assert.equal(await powerReads(),beforeRepair+1,'failed retry must not request another shared read');
    assert.equal(await activePersona(),'SteamDeck','an incomplete response cannot publish runtime');
    await page.evaluate(()=>window.__confirmPower());
    await page.waitForFunction(()=>document.querySelector('.persona-btn.active')?.textContent==='PS5');
    assert.equal(await reads(),initial+8,'a later external confirmation still repairs the current read');
    const beforeRuntimeNotice=await powerReads();
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.failShortcut=true;
      f.shortcut={active:true,persona:'elite',virtualEnabled:true,gyroEnabled:false};
      for(let i=0;i<5;i++)window.__emit('input.shortcutRuntime',f.shortcut);
    });
    await page.waitForFunction(()=>window.__fixture.observedShortcut?.persona==='elite',null,{timeout:3000});
    assert.equal(await reads(),initial+10,'a new Native runtime notice permits one repair after its first failure');
    assert.equal(await powerReads(),beforeRuntimeNotice+1,'a burst of runtime notices shares one public confirmation');
    await power({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:6,observedNotificationSequence:17,publicationRevision:17});
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.dropShortcut=true;
      f.shortcut={active:true,persona:'dualsense-edge',virtualEnabled:true,gyroEnabled:false};
    });
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:18,publicationRevision:18});
    await page.waitForFunction(()=>typeof window.__fixture.expireShortcut==='function');
    const beforeHeldConfirmation=await powerReads();
    await page.evaluate(()=>window.__confirmPower());
    await page.waitForFunction(count=>window.__fixture.requests.filter(method=>method==='power.lifecycle').length>count,beforeHeldConfirmation);
    assert.equal(await reads(),initial+11,'a Ready confirmation cannot overlap the held read');
    await page.evaluate(()=>window.__fixture.expireShortcut());
    await page.waitForFunction(()=>window.__fixture.observedShortcut?.persona==='dualsense-edge',null,{timeout:2000})
      .catch(()=>assert.fail('A lost post-wake runtime reply must expire and use the retained Ready confirmation'));
    assert.equal(await reads(),initial+12,'the expired read resumes exactly once');
    await power({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:7,observedNotificationSequence:19,publicationRevision:19});
    await page.evaluate(()=>{window.__fixture.expireShortcut=null;window.__fixture.dropShortcut=true;});
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:20,publicationRevision:20});
    await page.waitForFunction(()=>typeof window.__fixture.expireShortcut==='function');
    const confirmDuringRead=async()=>{
      const before=await powerReads();
      await page.evaluate(()=>window.__confirmPower());
      await page.waitForFunction(count=>window.__sharedPowerReads()>count,before);
    };
    await confirmDuringRead();
    await page.evaluate(()=>{const f=window.__fixture;f.dropShortcut=true;const expire=f.expireShortcut;f.expireShortcut=null;expire();});
    await page.waitForFunction(()=>typeof window.__fixture.expireShortcut==='function');
    assert.equal(await reads(),initial+14);
    await confirmDuringRead();
    await page.evaluate(async()=>{window.__fixture.expireShortcut();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
    assert.equal(await reads(),initial+14,'confirmations during one pending recovery cannot chain a second retry');
    await page.evaluate(()=>window.__confirmPower());
    await page.waitForFunction(()=>window.__fixture.observedShortcut?.persona==='dualsense-edge');
    assert.equal(await reads(),initial+15,'an independent confirmation after the failed retry remains eligible');
    await page.evaluate(()=>{window.__fixture.queueShortcutOnConfirmation=true;window.__confirmPower();});
    await page.waitForFunction(()=>window.__fixture.observedShortcut?.persona==='elite',null,{timeout:2000})
      .catch(()=>assert.fail('same-fanout confirmation must repair the queued shortcut read even when subsequent shared reconciliation reads fail'));
    assert.equal(await reads(),initial+17,'queued shortcut confirmation permits exactly one repair');
    assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.requests.filter(method=>method==='input.shortcutRuntime.clear')),[]);
    await page.evaluate(()=>{window.__unmount();window.__offShortcut();window.__offQueuedPowerProbe();});
    assert.equal(await page.evaluate(()=>window.__fixture.events['input.shortcutRuntime'].size),0);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({status:'PASS',cases:['single-read-for-page-and-shared-observer','same-scope-ready-repairs-failed-read','old-reply-cannot-replace-current-runtime','same-scope-ready-repairs-incomplete-read','failed-retry-does-not-loop','later-confirmation-still-recovers','new-native-notice-rearms-one-confirmation','lost-runtime-reply-expires-and-uses-retained-confirmation','pending-retry-does-not-chain-another-retry','independent-confirmation-recovers-after-retry','same-fanout-confirmation-survives-queued-read','last-observer-releases-listener'],initialReads:initial,totalReads:await reads(),hardwareCalls:0}));
    }
  } else {
  if (!frontendIsolationOnly) {
  await checked(false);assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);
  assert.match(await toggle.getAttribute('title'),/状态待确认/);
  cases.push('current header Toggle and real gameInputEditor hydrate without writes; missing native receipt remains pending');
  for(const [width,height]of [[1280,720],[1280,800],[420,700],[900,700]]){
    await page.setViewportSize({width,height});const box=await toggle.boundingBox();assert(box&&box.width>=40&&box.height>=30&&box.x>=0&&box.x+box.width<=width);
  }
  cases.push('actual current Toggle remains fully visible at both handheld sizes and narrow/wide widths');
  await toggle.focus();await page.keyboard.press('Space');await idle();await checked(true);
  const committed=await saved();assert.deepEqual(committed.outputTarget,baseline.outputTarget);assert.deepEqual(committed.gyroMotion,baseline.gyroMotion);assert.deepEqual(committed.gameOverride,baseline.gameOverride);
  const beforeOwnership=structuredClone(baseline.ownership);delete beforeOwnership.externalControllerPriority;
  const afterOwnership=structuredClone(committed.ownership);delete afterOwnership.externalControllerPriority;assert.deepEqual(afterOwnership,beforeOwnership);assert.equal(committed.revision,baseline.revision+1);
  cases.push('keyboard activation persists only narrow priority intent through actual repository CAS and preserves all other domains');
  const effective={enabled:true,state:'active',reason:'fixture',externalPresent:true,builtinHidden:true,virtualSuspended:true};
  const suppressed={state:'external-priority',requestedPersona:'steamdeck',steamRunning:false};
  await emit({externalPriority:effective,virtualOutput:suppressed});assert.match(await toggle.getAttribute('title'),/外接手柄直通/);assert.equal(await status.textContent(),'外接优先暂停');assert.equal((await saved()).outputTarget.persona,'steamdeck');
  cases.push('verified native policy is shown by actual header and ControllerChannelStatus before Steam warnings; persona intent is preserved');
  await emit({externalPriority:{...effective,state:'degraded',builtinHidden:false},virtualOutput:suppressed});assert.match(await toggle.getAttribute('title'),/尚未确认/);assert(!String(await toggle.getAttribute('title')).startsWith('外接手柄直通'));
  await emit({externalPriority:{...effective,externalPresent:false,state:'recovering'},virtualOutput:{...suppressed,state:'recovering',steamRunning:true}});assert.match(await toggle.getAttribute('title'),/正在恢复本机输出/);assert.equal(await status.textContent(),'正在恢复');
  await emit({});assert.match(await toggle.getAttribute('title'),/状态待确认/);
  cases.push('degraded, disconnect recovery and absent policy observations never claim confirmed passthrough');
  await ready();await page.evaluate(()=>window.__fixture.delayWrite=true);await toggle.click();await page.waitForFunction(()=>typeof window.__fixture.releaseWrite==='function');assert.equal(await toggle.isDisabled(),true);await checked(false);assert.match(await toggle.getAttribute('title'),/正在保存/);
  await page.evaluate(()=>document.querySelector('[role=switch][aria-describedby=external-priority-status]').click());assert.equal(await page.evaluate(()=>window.__fixture.writes.length),1);
  await page.evaluate(()=>{window.__fixture.delayWrite=false;window.__fixture.releaseWrite();});await idle();await checked(true);
  cases.push('pending persistence retains old checked value, blocks duplicate writes and shows saving through actual Toggle title');
  await ready();await page.evaluate(()=>window.__fixture.failWrite=true);await toggle.click();await idle();await checked(false);assert.match(await toggle.getAttribute('title'),/保存失败/);assert.equal((await saved()).revision,baseline.revision);
  await page.evaluate(()=>window.__fixture.failWrite=false);await toggle.click();await idle();await checked(true);
  cases.push('durable write failure keeps prior value/revision, announces failure and permits explicit retry');
  await ready();await page.evaluate(()=>window.__fixture.throwRead=true);await toggle.click();await idle();await checked(false);assert.match(await toggle.getAttribute('title'),/保存失败/);await page.evaluate(()=>window.__fixture.throwRead=false);await toggle.click();await idle();await checked(true);
  cases.push('actual repository read exception stays visible and does not leave policy busy');
  await ready();await page.evaluate(()=>{const input=window.__fixture.settings.input;input.revision++;input.outputTarget.persona='elite';input.ownership.foreignUpdate={keep:'external'};});await toggle.click();await idle();await checked(true);
  const rebased=await saved();assert.equal(rebased.outputTarget.persona,'elite');assert.deepEqual(rebased.ownership.foreignUpdate,{keep:'external'});assert.equal(rebased.revision,baseline.revision+2);
  cases.push('stale CAS rebases only priority intent and preserves concurrent persona and ownership');
  await ready();await page.evaluate(()=>window.__fixture.conflicts=1);await toggle.click();await idle();await checked(true);const conflict=await saved();assert.equal(conflict.outputTarget.persona,'elite');assert.deepEqual(conflict.ownership.concurrentField,{preserved:true});assert.equal(await page.evaluate(()=>window.__fixture.writes.length),2);
  cases.push('one commit conflict retries against actual persisted document without replacing unrelated fields');
  await ready();await page.evaluate(()=>window.__fixture.conflicts=2);await toggle.click();await idle();await checked(false);assert.equal(await page.evaluate(()=>window.__fixture.writes.length),2);assert.match(await toggle.getAttribute('title'),/其他操作更新/);await toggle.click();await idle();await checked(true);
  cases.push('repeated commit conflicts stop after one retry and leave the switch usable');
  await ready();await page.evaluate(()=>{const input=window.__fixture.settings.input;input.revision++;input.ownership.externalControllerPriority=true;});await toggle.click();await idle();await checked(true);assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);
  cases.push('a concurrent write already satisfying priority does not generate a redundant write');
  await ready();assert.equal(await page.evaluate(()=>{
    const f=window.__fixture;f.delayRead=true;return window.__audit.acceptInputReceipt(f.settings.input);
  }),true);
  await page.waitForFunction(()=>typeof window.__fixture.releaseRead==='function',null,{timeout:3000});
  await toggle.click();
  await page.waitForFunction(()=>window.__fixture.settings.input.ownership.externalControllerPriority,null,{timeout:3000});
  await page.evaluate(()=>window.__fixture.releaseRead());await idle();await checked(true);
  cases.push('late real gameInputEditor hydration cannot roll back a newer saved priority');
  await ready();await page.evaluate(()=>window.__fixture.afterCommit=true);await toggle.click();await idle();await checked(false);assert.equal((await saved()).revision,baseline.revision+2);assert.equal((await saved()).outputTarget.persona,'elite');
  await page.evaluate(()=>window.__fixture.afterCommit=false);await toggle.click();await idle();await checked(true);assert.equal((await saved()).outputTarget.persona,'elite');
  cases.push('post-commit concurrent update wins over older successful reply and the next save preserves persona');
  await ready();await page.evaluate(async()=>{await window.__audit.compareAndSwapInputSettings(window.__fixture.settings.input.revision,{ownership:{externalControllerPriority:true}});});await checked(true);
  cases.push('independent repository CAS refreshes actual cached controller page through the existing notification path');
  const observations=await page.evaluate(()=>{const policy=window.__audit.externalControllerPriorityPresentation,base={enabled:true,state:'active',externalPresent:true,builtinHidden:true,virtualSuspended:true};return{valid:policy(base,true),missing:policy(null,true),mismatch:policy({...base,enabled:false},true),unknown:policy({...base,state:'unknown'},true),notHidden:policy({...base,builtinHidden:false},true),notSuspended:policy({...base,virtualSuspended:false},true),holding:policy({...base,state:'holding'},true),suspended:policy({...base,state:'suspended'},true),offPending:policy({...base,enabled:false},false)};});
  assert.equal(observations.valid.tone,'on');for(const name of ['missing','mismatch','unknown','holding','suspended','offPending'])assert.equal(observations[name].tone,'pending');assert.equal(observations.notHidden.tone,'warning');assert.equal(observations.notSuspended.tone,'warning');
  cases.push('actual status consumer requires complete hidden and suspended receipts; lifecycle and unknown states remain pending');
  const normalization=await page.evaluate(()=>[undefined,null,'true',1,false,true].map(value=>{const row=window.__audit.normalizeSettings({input:{ownership:{externalControllerPriority:value,future:{retained:true}}}});return{value:row.input.ownership.externalControllerPriority,retained:row.input.ownership.future.retained};}).concat([null,'invalid',[]].map(ownership=>({value:window.__audit.normalizeSettings({input:{ownership}}).input.ownership.externalControllerPriority,retained:true}))));
  assert.deepEqual(normalization.map(row=>row.value),[false,false,false,false,false,true,false,false,false]);assert(normalization.every(row=>row.retained));
  cases.push('strict original boolean ownership normalization rejects malformed flags and preserves extensions');
  await ready();await page.evaluate(()=>window.__emit('input.shortcutRuntime',{active:true,persona:'dualsense-edge',virtualEnabled:true}));await toggle.click();await idle();await checked(true);assert.equal((await saved()).outputTarget.persona,'steamdeck');assert.equal(await page.locator('.persona-btn.active').textContent(),'PS5');assert.equal(await page.evaluate(()=>window.__fixture.requests.filter(name=>name==='input.shortcutRuntime.clear').length),0);
  cases.push('priority CAS preserves runtime shortcut persona without copying it to persisted target or clearing the runtime');
  await ready();await page.evaluate(()=>{delete window.__fixture.settings.input.gameOverride;window.__fixture.delayWrite=true;});await toggle.click();await page.waitForFunction(()=>typeof window.__fixture.releaseWrite==='function');const ps5=page.getByRole('button',{name:'PS5',exact:true});assert.equal(await ps5.isDisabled(),true);await page.evaluate(()=>{window.__fixture.delayWrite=false;window.__fixture.releaseWrite();});await idle();await checked(true);await ps5.click();await page.waitForFunction(()=>window.__fixture.settings.input.outputTarget.persona==='dualsense-edge');await idle();assert.equal((await saved()).ownership.externalControllerPriority,true);assert.equal(await page.locator('.persona-btn.active').textContent(),'PS5');
  cases.push('manual target selection serializes behind priority persistence through actual gameInputEditor and preserves ownership');
  const presentation=await page.evaluate(()=>{const f=window.__audit.virtualOutputPresentation,paused={state:'external-priority',requestedPersona:'steamdeck',steamRunning:false};return{paused:f(paused,true,'steamdeck'),busy:f(paused,true,'steamdeck',true),mismatch:f(paused,true,'elite')};});assert.equal(presentation.paused.text,'虚拟手柄-外接优先暂停');assert.equal(presentation.busy.tone,'pending');assert.equal(presentation.mismatch.tone,'pending');
  cases.push('real virtual output status retains busy and mismatched-target precedence before paused-source or Steam observations');
  }
  if (!prioritySettingsOnly) {
  const isolation = page.getByRole('switch', { name: '呼出隔离', exact: true });
  const isolationIdle = () => page.waitForFunction(() => {
    const control = document.querySelector('[role="switch"][aria-label="呼出隔离"]');
    return control && !control.disabled;
  });
  await ready(); await isolationIdle();
  assert.equal(await isolation.getAttribute('aria-checked'), 'true');
  assert.equal(await page.evaluate(() => window.__fixture.writes.length), 0);
  assert.match(await isolation.getAttribute('title'), /呼出或最大化.*隔离后台手柄输入.*界面导航仍可用.*关闭时允许/);
  for (const [width, height] of [[1280, 720], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    const control = await isolation.boundingBox(), row = await page.locator('.persona-actions').boundingBox();
    const buttons = await page.locator('.persona-btn').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
    const heading = page.locator('.controller-unified-header .controller-heading-actions');
    const switches = heading.locator('[role="switch"]');
    assert.deepEqual(await switches.evaluateAll(items=>items.map(item=>item.getAttribute('aria-label'))),
      ['\u547c\u51fa\u9694\u79bb','\u5916\u7f6e\u4f18\u5148']);
    const priority = await switches.nth(1).boundingBox();
    assert(control && row && priority && control.x >= 0 && control.x+control.width <= priority.x+1 &&
      priority.x+priority.width <= width && [control,priority].every(box=>
       box.y>=0 && box.height>0 && box.width>0 && box.y+box.height<=row.y+1 && box.y+box.height<=height),
      JSON.stringify({width,height,control,row,priority}));
    assert(await switches.evaluateAll(nodes=>nodes.every(node=>{
      const box=node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    })));
    assert.equal(buttons.length, 4); assert(Math.max(...buttons) - Math.min(...buttons) <= 1);
    assert.equal(await page.evaluate(() => window.__controllerInitialFocus()), true);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), '关闭虚拟手柄');
  }
  cases.push('isolation hydrates enabled without writes; both header switches precede four equal-width persona buttons at both handheld sizes; production initial focus remains close virtual controller');
  const beforeIsolation = await saved();
  await isolation.click(); await isolationIdle();
  assert.equal(await isolation.getAttribute('aria-checked'), 'false');
  const isolationOff = await saved();
  assert.equal(isolationOff.ownership.frontendIsolationEnabled, false);
  assert.deepEqual(isolationOff.ownership, { ...beforeIsolation.ownership, frontendIsolationEnabled: false });
  for (const key of ['outputTarget', 'gyroMotion', 'gameOverride', 'buttonMapping']) assert.deepEqual(isolationOff[key], beforeIsolation[key]);
  assert.equal(isolationOff.revision, beforeIsolation.revision + 1);
  assert.deepEqual(await page.evaluate(() => window.__fixture.writes.map(write => write.expected)), [beforeIsolation.revision]);
  await page.evaluate(() => window.__reload()); await isolationIdle();
  assert.equal(await isolation.getAttribute('aria-checked'), 'false');
  assert.equal(await page.evaluate(() => window.__fixture.writes.length), 1);
  cases.push('isolation OFF commits a narrow global ownership CAS, retains priority/extensions/active game target, and reloads false from storage without another write');
  await ready(); await isolationIdle(); await page.evaluate(() => window.__fixture.failWrite = true);
  await isolation.click(); await isolationIdle();
  assert.equal(await isolation.getAttribute('aria-checked'), 'true');
  assert.equal((await saved()).revision, baseline.revision);
  assert.match(await page.locator('#frontend-isolation-status').textContent(), /保存失败/);
  await page.evaluate(() => window.__fixture.failWrite = false); await isolation.click(); await isolationIdle();
  assert.equal(await isolation.getAttribute('aria-checked'), 'false');
  assert.equal(await page.locator('#frontend-isolation-status').count(), 0);
  cases.push('isolation write failure reads back the confirmed enabled value, reports failure, releases busy state and permits explicit retry');
  await ready(); await isolationIdle(); await page.evaluate(() => window.__fixture.conflicts = 1);
  await isolation.click(); await isolationIdle();
  const isolationRebased = await saved();
  assert.equal(isolationRebased.ownership.frontendIsolationEnabled, false);
  assert.equal(isolationRebased.outputTarget.persona, 'elite');
  assert.deepEqual(isolationRebased.ownership.concurrentField, { preserved: true });
  assert.equal(await page.evaluate(() => window.__fixture.writes.length), 2);
  await ready(); await isolationIdle(); await page.evaluate(() => window.__fixture.conflicts = 2);
  await isolation.click(); await isolationIdle();
  assert.equal(await isolation.getAttribute('aria-checked'), 'true');
  assert.equal(await page.evaluate(() => window.__fixture.writes.length), 2);
  assert.match(await page.locator('#frontend-isolation-status').textContent(), /其他操作更新/);
  cases.push('isolation retries one real repository commit conflict with the same narrow intent, retains concurrent fields, and stops after a second conflict');
  await ready(); await isolationIdle(); await page.evaluate(() => window.__fixture.delayWrite = true);
  await isolation.click(); await page.waitForFunction(() => typeof window.__fixture.releaseWrite === 'function');
  assert.equal(await isolation.isDisabled(), true); assert.equal(await toggle.isDisabled(), true);
  assert.equal(await page.locator('.persona-btn:disabled').count(), 4);
  await page.getByRole('button', { name: '校对', exact: true }).click();
  assert.equal(await page.locator('[data-controller-section="calibration"]').getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '控制器', exact: true }).click();
  await page.evaluate(() => { window.__fixture.delayWrite = false; window.__fixture.releaseWrite(); }); await isolationIdle();
  assert.equal(await isolation.getAttribute('aria-checked'), 'false');
  assert.equal(await page.evaluate(() => window.__fixture.writes.length), 1);
  cases.push('pending isolation persistence locks priority and all persona buttons while controller section navigation remains usable');
  }
  assert.deepEqual(errors,[]);assert((await page.evaluate(()=>window.__fixture.requests)).every(method=>['power.lifecycle','input.shortcutRuntime.get','input.shortcutRuntime.clear','oem.keys.status'].includes(method)), 'Unexpected actual IPC: '+JSON.stringify(await page.evaluate(()=>window.__fixture.requests)));
  await page.evaluate(()=>window.__unmount());assert.equal(await page.evaluate(()=>Array.from(window.__fixture.events['gamepad.state']).length),0);
  cases.push('unmount removes actual native state listener and all observed IPC remains inside reviewed memory routes');
  const engine=fs.readFileSync(path.join(root,'src/gamepad/engine.ts'),'utf8');const focusFunction=engine.slice(engine.indexOf('function focusFirst(): boolean {'),engine.indexOf('// A custom dropdown menu'));const focusHookIntegrated=focusFunction.includes('gpInitialFocus')||focusFunction.includes('data-gp-initial-focus');
  console.log(JSON.stringify({suite:'External controller priority and frontend isolation UI',fixtureSchemaVersion:2,subset:prioritySettingsOnly?'priority-settings':frontendIsolationOnly?'frontend-isolation':'all',legacyLayoutCompatibility:'INCOMPATIBLE_UI_STRUCTURE_RETAINED_FAILURE',passed:cases.length,cases,focusHookIntegrated,scope:'Actual current ButtonMappingView, Toggle, ControllerChannelStatus, settingsRepository and gameInputEditor. Native transport, storage and external game provider are inert; full gamepad engine is not executed.'},null,2));
  }
} finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
