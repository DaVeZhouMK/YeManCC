// Actual feedback/Slider and GamepadVisualizer consumers. All IPC/settings stay in memory.
// Usage: node tools/controller_feedback_preview_responsiveness_browser_selftest.mjs [fresh-evidence-dir] [--baseline] [--case preview-power|feedback-persistence|settings-key-feedback --receipt-only]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {fixtureBrowserExecutable} from './fixtures/hwinfo_fixture_output.mjs';
import {displayOwnerDirectory,launchBootBrowser,captureBootFixturePng,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
const requested=process.argv[2]?.startsWith('--')?null:process.argv[2]??null;
assert(requested===null||requested.trim());
const baseline = process.argv.includes('--baseline');
const selectedIndex=process.argv.indexOf('--case'),persistenceSelected=selectedIndex>=0&&process.argv[selectedIndex+1]==='feedback-persistence',previewPowerSelected=selectedIndex>=0&&process.argv[selectedIndex+1]==='preview-power',keyFeedbackSelected=process.argv[selectedIndex+1]==='settings-key-feedback'&&selectedIndex>=0,ayaVibrationSelected=selectedIndex>=0&&!persistenceSelected&&!previewPowerSelected&&!keyFeedbackSelected;
const manualVibrationSelected=ayaVibrationSelected&&process.argv[selectedIndex+1]==='manual-vibration';
if(selectedIndex>=0)assert(['aya-vibration','manual-vibration','feedback-persistence','preview-power','settings-key-feedback'].includes(process.argv[selectedIndex+1])&&!baseline,'Unknown or baseline-only selected feedback case');
const receiptOnly = process.argv.includes('--receipt-only');
assert(!receiptOnly || previewPowerSelected || persistenceSelected || keyFeedbackSelected, '--receipt-only requires preview-power, feedback-persistence or settings-key-feedback');
const sourceOverrides = new Map();
for (const [option, relative] of [['--card-source', 'src/components/ControllerFeedbackCapabilitiesCard.vue'], ['--artwork-source', 'src/components/ControllerVectorArtwork.ts'], ['--visualizer-source', 'src/components/GamepadVisualizer.vue']]) {
  const index = process.argv.indexOf(option);
  if (index >= 0) { assert(process.argv[index + 1], option + ' needs a path'); sourceOverrides.set(path.join(repo, relative), path.resolve(process.argv[index + 1])); }
}
const keep=requested!==null&&!receiptOnly;
if(requested)assert(!fs.existsSync(requested),'Fresh output required');
await withBrowserFixtureOutput(keep?requested:null,async out=>{
const req = createRequire(path.join(repo, 'package.json'));
const { build, stop } = req('esbuild');
const { parse, compileScript, compileStyle } = req('vue/compiler-sfc');
const runtime=displayOwnerDirectory(process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(repo,'../../../Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
const { chromium } = createRequire(path.join(runtime, '_feedback-preview.cjs'))('playwright');
const styles = [], errors = [], checks = [], measurements = [], sources = new Map();
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function source(file) {
  file = sourceOverrides.get(file) || file;
  const bytes = fs.readFileSync(file);
  sources.set(file, sha(bytes));
  return bytes.toString('utf8');
}
source(fileURLToPath(import.meta.url));
const ipc = `const listeners=new Map();export const isNativeRuntime=true;
export function on(name,fn){let set=listeners.get(name);if(!set)listeners.set(name,set=new Set());set.add(fn);return()=>set.delete(fn)};
window.__power={known:true,phase:'ready',generation:3,suspendSerial:2,observedNotificationSequence:10,publicationRevision:10,hardwareWritesAllowed:true};
window.__emit=(name,state)=>{if(name==='gamepad.state'&&!Object.hasOwn(state,'inputReceiptPowerScope')){const p=window.__power;state={...state,inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence]}}for(const fn of listeners.get(name)||[])fn(state)};
window.__listenerCount=()=>[...listeners.values()].reduce((n,set)=>n+set.size,0);
export async function invoke(cmd,args={},options={}){window.f.calls.push({cmd,args:structuredClone(args)});
if(cmd==='power.lifecycle'){window.f.calls.pop();return structuredClone(window.__power)};
if(cmd==='gamepad.feedbackCapabilities')return structuredClone(window.f.caps);
if(cmd==='gamepad.vibrate'){window.f.vibrations.push(args.strength);const reply=window.f.vibrationReplies?.shift();if(reply?.deferred)return await new Promise((resolve,reject)=>window.f.pendingVibrations.push({resolve,reject,signal:options.signal}));if(reply?.reject)throw Error('MEMORY_IPC_TIMEOUT');return structuredClone(reply?.result??reply??{ok:true})};
if(cmd==='gamepad.setLed'){if(!window.f.persistenceTest)throw Error('Unexpected hardware lighting request');window.f.applies.push(structuredClone(args));if(window.f.deferLed)return await new Promise(resolve=>{window.f.pendingLed=resolve});return {ok:true,ownershipRequestCompleted:args.ownership==='oem',physicalEffectVerified:false}};
if(cmd==='clipboard.writeText')return {};throw Error('Unexpected IPC: '+cmd)};
export function emitNativeEvent(name,args){window.f.calls.push({cmd:name,args})};`;
const mocks = {
  '@/bridge/ipc': ipc,
  '@/router': `export const ROUTES=[{path:'/button-mapping',title:'Controller'}];`,
  '@/bridge/performanceSchedule': `export async function loadPerformanceSchedule(){return {enabled:false}};`,
  '@/bridge/yeman': `export async function summonGet(){return {enabled:true}};`,
  '@/robust/frontendDiagnostics': `export function reportFrontendTrace(){};export function observeGamepadOverlaySessionEntry(){};`,
  '@/bridge/settingsRepository': `export function getSettingsRecoveryState(){return {persisted:true}};export async function loadSettings(){return structuredClone(window.f.settings)};export async function loadScopedSettings(scope){scope?.check();const result=await loadSettings();scope?.check();return result};
export async function saveControllerLightingTuning(){throw Error('Lighting tuning uses the full-navigation fixture and the real settings repository');}
export async function saveSettingsSection(section,value){const state=window.f,snapshot=JSON.parse(JSON.stringify(value));state.saved.push({section,value:snapshot});const reply=state.saveReplies?.shift();if(reply?.deferred)await new Promise((resolve,reject)=>state.pendingSaves.push({resolve,reject}));if(reply?.reject)throw Error('MEMORY_SETTINGS_WRITE_UNCONFIRMED');
const old=state.settings[section].feedback;state.settings[section].feedback={...old,...snapshot.feedback,lighting:{...old.lighting,...snapshot.feedback.lighting}};
state.committed.push({section,value:structuredClone(state.settings[section])})};`,
};
const feedbackReportArg=process.argv.indexOf('--native-feedback-report');
const nativeFeedback=feedbackReportArg>=0?JSON.parse(source(path.resolve(process.argv[feedbackReportArg+1]))):null;
if(ayaVibrationSelected)assert(nativeFeedback?.schemaVersion===1&&nativeFeedback.hardwareIo===false&&Object.keys(nativeFeedback.models).length>=6,'Actual native receipt producer report required');
const nativeReportArg=process.argv.indexOf('--native-oem-report');
const nativeCatalogs=nativeReportArg>=0?JSON.parse(source(path.resolve(process.argv[nativeReportArg+1]))).modelCatalogs:null;
const entry = `import {createApp,h,ref,nextTick,KeepAlive} from 'vue';
import Card from './src/components/ControllerFeedbackCapabilitiesCard.vue';
import Visualizer from './src/components/GamepadVisualizer.vue';
import Slider from './src/components/Slider.vue';
import {OEM_EMPTY_SNAPSHOT,normalizeOemKeysSnapshot} from './src/bridge/controllerShortcutRules';
import {CONTROLLER_DIAGRAMS} from './src/bridge/controllerDeviceDiagram';
import {EDIT_REPEAT_BASE_MS} from './src/gamepad/sliderRepeat';
import {responsivenessAudit} from './src/gamepad/engine';window.__engine=responsivenessAudit;
import {bindKeyFeedbackDocument,readKeyFeedback,publishKeyFeedbackSettings,withKeyFeedbackInputPower} from './src/bridge/keyFeedback';
import {getSharedPowerLifecycle,onSharedPowerLifecycle,sharedPowerWriteScope} from './src/bridge/powerLifecycleState';
import BugReport from './src/components/BugReportSettings.vue';
import {startBugReports} from './src/bug-report/client';
window.startSounds=()=>{window.__stopSounds=onSharedPowerLifecycle(()=>{});bindKeyFeedbackDocument('settings-fixture',readKeyFeedback({sound:true}));};
window.soundScope=()=>sharedPowerWriteScope(getSharedPowerLifecycle());
window.setSound=sound=>publishKeyFeedbackSettings(readKeyFeedback({sound}));
window.sendInput=async action=>{withKeyFeedbackInputPower([3,2,10],undefined,()=>responsivenessAudit.command(action));await nextTick()};
window.__nodeReads=0;
// Instrument the actual declarative model in memory; count renderer reads without editing product sources.
function count(nodes){for(const node of nodes){const attrs=node.attrs;Object.defineProperty(node,'attrs',{get(){window.__nodeReads++;return attrs}});count(node.children||[])}}
for(const model of Object.values(CONTROLLER_DIAGRAMS))count(model.nodes);
let app,stopCardPower;window.__tick=nextTick;window.__tdpRepeat=EDIT_REPEAT_BASE_MS;
window.unmount=async()=>{app?.unmount();app=null;stopCardPower?.();stopCardPower=undefined;await nextTick()};
window.mount=async(mode,persona='steamdeck',keepAlive=false,feedback={})=>{await window.unmount();
window.f={calls:[],vibrations:[],vibrationReplies:[],pendingVibrations:[],saved:[],committed:[],saveReplies:[],pendingSaves:[],applies:[],persistenceTest:feedback.persistenceTest===true,caps:{machineFamily:feedback.family,deviceClass:feedback.deviceClass,ledAvailable:feedback.led===true,brightnessAvailable:feedback.led===true,ledEffects:feedback.led?['solid']:[],oemRestoreAvailable:feedback.oemRestore===true,vibrationAvailable:true,physicalPrimarySlot:0},settings:{gamepad:{feedback:{vibrationStrength:feedback.strength??30,lighting:{enabled:false,off:false,mode:'solid',presetId:'',color:'#2ea6ff',color2:'#9d7cff',speed:55,brightness:65}}}}};
if(feedback.presets){window.f.caps.ledEffects.push('preset');window.f.caps.ledPresets=[{id:'first',label:'预设一'},{id:'second',label:'预设二'}];window.f.caps.presetSupportsSecondColor=true;}
if(mode==='bug'){localStorage.clear();startBugReports(()=>null,{async read(){return {enabled:true,hours:24}},async write(value){const f=window.f;f.saved.push(value);if(f.saveReplies.shift()?.deferred)await new Promise((resolve,reject)=>f.pendingSaves.push({resolve,reject}));f.committed.push(value)}})}
const shown=ref(true),active=ref(true),reference=ref(30),highlight=ref([]),oem=ref(OEM_EMPTY_SNAPSHOT);window.highlight=async v=>{highlight.value=v;await nextTick()};window.catalog=async v=>{oem.value=normalizeOemKeysSnapshot(v);await nextTick()};window.show=async value=>{shown.value=value;await nextTick()};window.present=async value=>{active.value=value;await nextTick()};
app=createApp({setup(){return()=>{const card=()=>h(mode==='bug'?BugReport:Card);return mode==='card'||mode==='bug'?(keepAlive?h(KeepAlive,null,()=>shown.value?card():null):card()):mode==='preview'?h(Visualizer,{settings:{},persona,presentationActive:active.value,showTestMode:false,minimumPressFeedback:true,matchSteamDeckHeight:true,highlightButtons:highlight.value,oemKeys:oem.value}):h(Slider,{modelValue:reference.value,'onUpdate:modelValue':v=>reference.value=v,min:0,max:100,step:1,label:'TDP reference',accelerate:true,repeatIntervalMs:EDIT_REPEAT_BASE_MS})}}});
if(mode==='card')stopCardPower=onSharedPowerLifecycle(()=>{});
app.mount('#app');await nextTick();await nextTick()};
window.previewPowerSnapshot=getSharedPowerLifecycle;
${previewPowerSelected ? '' : "window.mount('card');"}`;
const plugin = { name: 'feedback-preview-fixture', setup(b) {
  b.onResolve({ filter: /.*/ }, a => {
    if (a.path === './ipc' && /(?:api|keyFeedback|powerLifecycleState)\.ts$/.test(a.importer)) return { path: '@/bridge/ipc', namespace: 'memory' };
    if (a.path in mocks) return { path: a.path, namespace: 'memory' };
  });
  b.onLoad({ filter: /.*/, namespace: 'memory' }, a => ({ contents: mocks[a.path], loader: 'ts', resolveDir: repo }));
  b.onLoad({ filter: /\.vue$/ }, a => {
    const { descriptor, errors } = parse(source(a.path), { filename: a.path });
    assert.deepEqual(errors, []);
    const id = 'data-v-' + sha(a.path).slice(0, 8);
    const script = compileScript(descriptor, { id, inlineTemplate: true });
    for (const style of descriptor.styles) {
      const css = compileStyle({ source: style.content, filename: a.path, id, scoped: style.scoped });
      assert.deepEqual(css.errors, []); styles.push(css.code);
    }
    return { contents: script.content.replace('export default', 'const Component =') + '\nComponent.__scopeId=' + JSON.stringify(id) + ';export default Component;', loader: 'ts', resolveDir: path.dirname(a.path) };
  });
  b.onLoad({ filter: /\.(ts|json)$/ }, a => {
    let contents=source(a.path);
    if(keyFeedbackSelected&&a.path.replaceAll('\\','/').endsWith('/src/bug-report/availability.ts'))contents='export const BUG_REPORTING_AVAILABLE=true;';
    if(a.path.replaceAll('\\','/').endsWith('/src/gamepad/engine.ts')) contents+=`\nconst auditOptions={router:{currentRoute:{value:{path:'/button-mapping'}},push:async()=>{}}} as any;
export const responsivenessAudit={command:(action:NativeUiAction)=>dispatchNativeUiAction(auditOptions,action),editing:()=>Boolean(sliderEditMode),reset:()=>{sliderEditMode=null;resetSliderCadence()},repeat:(now:number,right:boolean)=>microAdjustSlider(now,!right,right,false,false)};`;
    return {contents,loader:a.path.endsWith('.json')?'json':'ts',resolveDir:path.dirname(a.path)};
  });
} };
let session, server, failure;
function check(value, name, detail) { checks.push({ name, pass: Boolean(value), detail }); }
try {
  const bundle = await build({ stdin: { contents: entry, resolveDir: repo, loader: 'ts' }, bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.png': 'dataurl', '.svg': 'dataurl' }, alias: { '@': path.join(repo, 'src') }, define: { 'process.env.NODE_ENV': '"production"' }, plugins: [plugin] });
  const tokenCss = source(path.join(repo, 'src/styles/tokens.css'));
  const html = '<!doctype html><meta charset="utf-8"><style>' + tokenCss + styles.join('\n') + 'body{background:#101823;color:#e8edf3;font:14px system-ui;margin:24px}#app{max-width:900px;margin:auto}.card{background:#172333;border:1px solid #435163;padding:20px;border-radius:12px}</style><main id="app"></main><script src="/fixture.js"></script>';
  if (keep) {
    if(keep)writeBootFixtureFile(out, 'fixture.js', bundle.outputFiles[0].contents);
    if(keep)writeBootFixtureFile(out, 'index.html', html);
  }
  server = createServer((request, response) => {
    response.setHeader('Content-Type', request.url === '/fixture.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
    response.end(request.url === '/fixture.js' ? bundle.outputFiles[0].contents : html);
  });
  for (let attempt = 0; ; attempt++) {
    try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(crypto.randomInt(49152, 65536), '127.0.0.1', resolve); }); break; }
    catch (error) { if (attempt >= 31 || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error; }
  }
  session=await launchBootBrowser(()=>chromium,{executablePath:fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE)});
  const page = await session.browser.newPage({serviceWorkers:"block", viewport: { width: 1280, height: 720 }, hasTouch: keyFeedbackSelected });
  page.on('pageerror', error => errors.push(error.message));
  const origin='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  async function mount(mode, persona, keepAlive) {
    await page.evaluate(async args => window.mount(...args), [mode, persona, keepAlive]);
    if (mode === 'card') await page.getByRole('slider', { name: '震动强度', exact: true }).waitFor({ state: 'visible' });
  }
  if(keyFeedbackSelected){
    const trace=()=>page.evaluate(()=>window.f.calls.filter(item=>item.cmd==='keyFeedback.sound').map(item=>item.args));
    const clear=()=>page.evaluate(()=>{window.f.calls=window.f.calls.filter(item=>item.cmd!=='keyFeedback.sound')});
    const expected=cue=>[{cue,document:'settings-fixture',power:[3,2,10]}];
    const input=async action=>{await clear();await page.evaluate(action=>window.sendInput(action),action);return trace()};
    const hold=()=>page.evaluate(()=>window.f.saveReplies.push({deferred:true}));
    const pending=()=>page.waitForFunction(()=>window.f.pendingSaves.length===1);
    const release=reject=>page.evaluate(reject=>{
      const write=window.f.pendingSaves.shift();if(reject)write.reject(Error('REJECTED'));else write.resolve();
    },reject);
    const ready=async control=>{
      await control.and(page.locator(':enabled')).waitFor({timeout:5000});
      await page.evaluate(()=>new Promise(requestAnimationFrame));
    };
    const menu=page.locator('[role=listbox]:not([inert])');
    const open=async control=>{await control.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));await menu.waitFor()};
    const sounds=async cue=>{
      await page.waitForFunction(()=>window.f.calls.some(item=>item.cmd==='keyFeedback.sound'));
      assert.deepEqual(await trace(),expected(cue));
    };
    const focus=control=>control.evaluate(el=>el===document.activeElement);
    const cover=()=>page.evaluate(()=>{
      const panel=document.createElement('div');panel.dataset.gpModal='receipt-cover';
      panel.style.cssText='position:fixed;inset:0;z-index:9999';document.body.append(panel);
    });
    const uncover=()=>page.locator('[data-gp-modal="receipt-cover"]').evaluate(el=>el.remove());
    for(const height of [720,800]){
      await page.setViewportSize({width:1280,height});await page.reload();
      await page.waitForFunction(()=>window.f&&window.startSounds);
      await page.evaluate(async()=>{await window.mount('bug','steamdeck',true);window.startSounds()});
      await page.waitForFunction(()=>window.soundScope()?.join(',')==='3,2,10');
      const auto=page.getByRole('switch',{name:'自动上传',exact:true});
      const interval=page.getByRole('button',{name:'自动上传间隔',exact:true});
      await ready(auto);await auto.focus();
      assert.deepEqual(await input('nav-right'),expected('BasicNav'));assert.equal(await focus(interval),true);
      await open(interval);assert.deepEqual(await input('confirm'),[]);
      assert.equal(await page.evaluate(()=>window.f.saved.length),0);
      await open(interval);assert.deepEqual(await input('back'),expected('DefaultOk'));assert.equal(await focus(interval),true);
      await open(interval);await hold();
      assert.deepEqual(await input('nav-up'),expected('BasicNav'));
      const chosen=(await menu.locator('[data-hl=true]').textContent()).trim();
      assert.deepEqual(await input('confirm'),[]);await pending();assert.match(await interval.innerText(),/24 小时/);
      await release(false);await ready(interval);assert.equal((await interval.innerText()).trim(),chosen);await sounds('DefaultOk');
      await open(interval);await hold();await clear();
      await menu.locator('[role=option][aria-selected=false]').first().tap();await pending();await release(true);await ready(interval);
      assert.deepEqual(await trace(),[]);assert.equal((await interval.innerText()).trim(),chosen);
      await auto.focus();await hold();assert.deepEqual(await input('confirm'),[]);await pending();
      assert.equal(await auto.getAttribute('aria-checked'),'false','Opt-out is immediate even before its durable receipt');
      await release(true);await ready(auto);assert.deepEqual(await trace(),[]);
      assert.equal(await auto.getAttribute('aria-checked'),'false','A failed save must not resume sending');
      await auto.focus();await hold();assert.deepEqual(await input('confirm'),[]);await pending();await release(false);await ready(auto);await sounds('ToggleOn');
      await auto.focus();await hold();assert.deepEqual(await input('confirm'),[]);await pending();await cover();
      await release(false);await ready(auto);assert.deepEqual(await trace(),[]);await uncover();
      await auto.focus();assert.deepEqual(await input('confirm'),expected('ToggleOn'));
      await auto.focus();assert.deepEqual(await input('confirm'),expected('ToggleOff'));
      check(true,'Upload direction, original/B, held and rejected interval, fail-closed opt-out and modal suppression @'+height);

      await page.evaluate(()=>window.mount('card','steamdeck',true,{family:'ayanero',led:true,oemRestore:true,presets:true,persistenceTest:true}));
      const enable=page.getByRole('switch',{name:'启用控制',exact:true});
      const lamp=page.getByRole('switch',{name:'灯光亮度',exact:true});
      const source=page.getByRole('button',{name:'灯光来源',exact:true});
      const mode=page.getByRole('button',{name:'灯光效果',exact:true});
      const preset=page.getByRole('button',{name:'灯光预设',exact:true});
      await ready(enable);await enable.focus();await hold();assert.deepEqual(await input('confirm'),[]);await pending();
      assert.equal(await enable.getAttribute('aria-checked'),'false');
      await release(false);await ready(enable);await sounds('ToggleOn');
      const chooseColor=async (label,field)=>{
        const control=page.getByRole('button',{name:label,exact:true});
        await open(control);await hold();await clear();await menu.getByRole('option',{name:'暖白',exact:true}).tap();
        await pending();assert.deepEqual(await trace(),[]);await release(false);await ready(control);await sounds('DefaultOk');
        assert.deepEqual(await page.evaluate(()=>window.f.saved.at(-1).value.feedback),{lighting:{[field]:'#f4d89d'}});
      };
      await chooseColor('主颜色','color');
      await open(mode);await hold();await clear();await menu.getByRole('option',{name:'预设',exact:true}).tap();
      await pending();assert.deepEqual(await trace(),[]);assert.match(await mode.innerText(),/常亮/);
      await release(false);await preset.waitFor();await sounds('DefaultOk');
      assert.deepEqual(await page.evaluate(()=>window.f.saved.at(-1).value.feedback),{lighting:{mode:'preset',presetId:'first'}});
      await chooseColor('标志与功能键颜色','color2');
      await mode.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));assert.equal(await focus(preset),true);
      await open(preset);assert.deepEqual(await input('confirm'),[]);
      await open(preset);await hold();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.deepEqual(await input('confirm'),[]);await pending();assert.match(await preset.innerText(),/预设一/);
      // Model a write by another settings owner while this patch is waiting.
      await page.evaluate(()=>{window.f.settings.gamepad.feedback.vibrationStrength=91;window.f.settings.gamepad.feedback.lighting.color='#808080'});
      await release(false);await ready(preset);await sounds('DefaultOk');
      const saved=await page.evaluate(()=>({patch:window.f.saved.at(-1).value.feedback,feedback:window.f.settings.gamepad.feedback}));
      assert.deepEqual(saved.patch,{lighting:{presetId:'second'}});assert.equal(saved.feedback.vibrationStrength,91);assert.equal(saved.feedback.lighting.color,'#808080');
      await open(preset);await hold();assert.deepEqual(await input('nav-up'),expected('BasicNav'));
      assert.deepEqual(await input('confirm'),[]);await pending();await release(true);await ready(preset);
      assert.match(await preset.innerText(),/预设二/);assert.deepEqual(await trace(),[]);
      await lamp.focus();await hold();assert.deepEqual(await input('confirm'),[]);await pending();await release(false);await ready(lamp);await sounds('ToggleOff');
      await open(source);await hold();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.deepEqual(await input('confirm'),[]);await pending();await release(false);await ready(source);await sounds('DefaultOk');
      assert.match(await source.innerText(),/原厂显示/);
      assert.equal(await page.evaluate(()=>window.f.applies.at(-1).ownership),'oem');
      await open(source);await hold();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.deepEqual(await input('back'),expected('DefaultOk'));
      await open(source);await hold();assert.deepEqual(await input('nav-up'),expected('BasicNav'));
      assert.deepEqual(await input('confirm'),[]);await pending();
      await page.evaluate(async()=>{await window.show(false);await window.show(true)});
      const appliesBeforeRetiredSave=await page.evaluate(()=>window.f.applies.length);
      await release(false);await ready(source);
      assert.equal(await page.evaluate(()=>window.f.settings.gamepad.feedback.lighting.ownership),'ymcc');
      assert.match(await source.innerText(),/原厂显示/,'the remounted card keeps the value it read before the retired save settled');
      assert.equal(await page.evaluate(()=>window.f.applies.length),appliesBeforeRetiredSave,'the retired save cannot trigger a lighting request');
      assert.deepEqual(await trace(),[]);
      check(true,'Lighting applies accepted fields only, preserves adjacent settings, and suppresses rejected or retired confirmations @'+height);
      await page.evaluate(async()=>{await window.unmount();window.__stopSounds()});
    }
  }else if(previewPowerSelected){
    await mount('preview','steamdeck');
    await page.clock.install();
    const old=[3,2,10],current=[3,3,12];
    const key=page.locator('[data-oem-key="turbo"].live');
    const power=patch=>page.evaluate(async patch=>{Object.assign(window.__power,patch);window.__emit('power.lifecycleChanged',structuredClone(window.__power));await window.__tick()},patch);
    const frame=(scope,pressed=true,revision)=>page.evaluate(async ({scope,pressed,revision})=>{const buttons=Array(18).fill(false);buttons[1]=pressed;window.__emit('gamepad.state',{connected:true,buttons,axes:[0,0,0,0],oemPressedKeys:pressed?['turbo']:[],inputReceiptPowerScope:scope,inputReceiptPowerPublicationRevision:revision});await window.__tick()},{scope,pressed,revision});
    await page.evaluate(()=>window.catalog({supported:true,familyId:'onexplayer',deviceClass:'HandheldCompanion.Devices.OneXPlayerApex',keys:[{keyId:'turbo',label:'Turbo',backIndex:null,captureImplemented:true}]}));
    const initialPower = await page.evaluate(() => window.previewPowerSnapshot());
    check(initialPower?.phase === 'ready' && initialPower.hardwareWritesAllowed === true &&
      initialPower.generation === old[0] && initialPower.suspendSerial === old[1] &&
      initialPower.observedNotificationSequence === old[2] && initialPower.publicationRevision === 10 &&
      !initialPower.publicationAdmissionReused, 'preview mounts with a fresh Ready publication', initialPower);
    await frame(old,true,10);await page.clock.runFor(32);check(await key.count()===1,'initial scoped held key is visible');
    await power({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11});
    check(await key.count()===0,'suspend clears sampled held key and pulse');
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:12,publicationRevision:12});
    await page.evaluate(()=>{
      window.__testExits=0;
      window.addEventListener('ipc:gamepad.testmode',e=>{if(e.detail===false)window.__testExits++});
      window.dispatchEvent(new CustomEvent('ipc:gamepad.testmode',{detail:true}));
    });
    await frame(old);check(await key.count()===0,'late old frame does not light current preview');
    await page.clock.fastForward(3100);
    check(await page.evaluate(()=>window.__testExits)===0,'late old B cannot arm the test-mode hold');
    await frame(undefined);check(await key.count()===0,'unscoped frame does not light current preview');
    await frame(current,true,11);check(await key.count()===0,'same-scope old publication cannot light preview');
    await frame(current,true,13);check(await key.count()===0,'future publication cannot light preview early');
    await frame(current,true,12);check(await key.count()===1,'current held key resumes normally');
    await page.clock.fastForward(3100);
    check(await page.evaluate(()=>window.__testExits)===1,'current B still exits test mode after the original hold');
    await frame(current,false,12);await page.clock.runFor(200);
    check(await key.count()===0,'current neutral frame clears held input');
    await power({publicationRevision:13});await page.clock.runFor(32);
    check(await key.count()===1,'matching publication presents the retained future frame');
    await power({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:4,observedNotificationSequence:13,publicationRevision:13});
    await frame([3,4,14]);check(await key.count()===0,'early frame cannot grant its own admission');
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:14,publicationRevision:14});
    check(await key.count()===1,'matching Ready can present the retained current frame');
    await page.evaluate(()=>window.catalog({supported:true,familyId:'msi-claw',deviceClass:'HandheldCompanion.Devices.ClawCG3EM',keys:[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:true}]}));
    const msiKey=page.locator('[data-oem-key="m1"].live');
    const msiEdge=scope=>page.evaluate(async scope=>{window.__emit('oem.keys.observed',{schemaVersion:1,familyId:'msi-claw',deviceClass:'HandheldCompanion.Devices.ClawCG3EM',route:'msi-dinput',observedKeys:['m1'],inputReceiptPowerScope:scope});await window.__tick()},scope);
    await msiEdge(current);
    check(await msiKey.count()===0,'late MSI observation cannot pulse in the next public Ready');
    await msiEdge(undefined);
    check(await msiKey.count()===0,'unscoped MSI observation cannot pulse');
    await msiEdge([3,4,14]);
    check(await msiKey.count()===1,'current MSI observation pulses without held input');
    await page.clock.fastForward(3100);
    check(await msiKey.count()===0,'MSI pulse expires without held input');
    await page.evaluate(()=>window.catalog({supported:true,familyId:'onexplayer',deviceClass:'HandheldCompanion.Devices.OneXPlayerApex',keys:[{keyId:'turbo',label:'Turbo',backIndex:null,captureImplemented:true}]}));
    await frame([3,4,14],false);
    const keyboardEdge=scope=>page.evaluate(async scope=>{window.__emit('oem.keys.observed',{schemaVersion:1,familyId:'onexplayer',deviceClass:'HandheldCompanion.Devices.OneXPlayerApex',route:'keyboard-chord',observedKeys:['turbo'],inputReceiptPowerScope:scope});await window.__tick()},scope);
    await keyboardEdge(current);
    check(await key.count()===0,'late keyboard chord cannot pulse in the next public Ready');
    await keyboardEdge(undefined);
    check(await key.count()===0,'unscoped keyboard chord cannot pulse');
    await keyboardEdge([3,4,14]);
    check(await key.count()===1,'current keyboard chord still pulses');
    await page.clock.fastForward(3100);
    check(await key.count()===0,'keyboard chord does not become held input');
    for(const [route,familyId,deviceClass,keyId] of [
      ['onex-hid','onexplayer','HandheldCompanion.Devices.OneXPlayerApex','turbo'],
      ['gpd-hid','gpd','HandheldCompanion.Devices.GPDWin5','l4'],
    ]){
      await page.evaluate(args=>window.catalog({supported:true,...args,keys:[{keyId:args.keyId,label:args.keyId,backIndex:null,captureImplemented:true}]}),{familyId,deviceClass,keyId});
      const live=page.locator('[data-oem-key="'+keyId+'"].live');
      const edge=scope=>page.evaluate(async receipt=>{window.__emit('oem.keys.observed',receipt);await window.__tick()},
        {schemaVersion:1,familyId,deviceClass,route,observedKeys:[keyId],inputReceiptPowerScope:scope});
      await edge(current);check(await live.count()===0,route+' old read cannot pulse');
      await edge(undefined);check(await live.count()===0,route+' missing scope cannot pulse');
      await edge([3,4,14]);check(await live.count()===1,route+' accepts a new read on current Ready');
      await page.clock.fastForward(3100);
      check(await live.count()===0,route+' pulse expires without inventing a hold');
    }
    await page.evaluate(()=>window.catalog({supported:true,familyId:'onexplayer',deviceClass:'HandheldCompanion.Devices.OneXPlayer3',keys:[{keyId:'home',label:'Home',backIndex:null,captureImplemented:true},{keyId:'l4',label:'L4',backIndex:1,captureImplemented:true}]}));
    for(const [route,keyId] of [['onex-x2-home-click','home'],['onex-x2-rear','l4']]){
      const live=page.locator('[data-oem-key="'+keyId+'"].live');
      const edge=scope=>page.evaluate(async ({route,keyId,scope})=>{window.__emit('oem.keys.observed',{schemaVersion:1,familyId:'onexplayer',deviceClass:'HandheldCompanion.Devices.OneXPlayer3',route,observedKeys:[keyId],inputReceiptPowerScope:scope});await window.__tick()},{route,keyId,scope});
      await edge(current);check(await live.count()===0,route+' old read cannot pulse');
      await edge(undefined);check(await live.count()===0,route+' missing read scope cannot pulse');
      await edge([3,4,14]);check(await live.count()===1,route+' current read pulses');
      await page.clock.fastForward(3100);check(await live.count()===0,route+' pulse does not invent a hold');
    }
    await page.evaluate(()=>window.catalog({supported:true,familyId:'onexplayer',deviceClass:'HandheldCompanion.Devices.OneXPlayerApex',keys:[{keyId:'turbo',label:'Turbo',backIndex:null,captureImplemented:true}]}));
    await power({phase:'resuming',hardwareWritesAllowed:false,suspendSerial:5,observedNotificationSequence:15,publicationRevision:15});
    await frame([3,5,15]);check(await key.count()===0,'same-scope Resuming frame does not light the preview');
    await power({phase:'ready',hardwareWritesAllowed:true,publicationRevision:16});
    check(await key.count()===1,'same-scope Resuming frame is visible after the matching Ready');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:gamepad.testmode',{detail:true})));
    await page.clock.fastForward(3100);
    check(await page.evaluate(()=>window.__testExits)===1,'a buffered frame cannot arm the test-mode hold');
    await frame([3,5,15],true,16);
    await page.clock.runFor(1000);
    check(await key.count()===1,'a live frame starts a new B hold under the current publication');
    await power({publicationRevision:17});
    await page.clock.fastForward(3100);
    check(await key.count()===0,'same-scope publication advance clears the old held frame');
    check(await page.evaluate(()=>window.__testExits)===1,'same-scope publication advance cancels the old B timer');
    await mount('card');
    const vibration=page.locator('.vibrate-button');
    await power({});
    await page.evaluate(()=>{window.f.vibrationReplies=[{deferred:true},{deferred:true},{ok:true}];});
    await vibration.evaluate(button=>button.click());
    check(await page.evaluate(()=>window.f.pendingVibrations.length)===1,'old manual test has one command in flight');
    await power({suspendSerial:6,observedNotificationSequence:16,publicationRevision:18});
    check(!(await vibration.isDisabled()),'merged Ready unlocks manual vibration before the old reply');
    await vibration.evaluate(button=>button.click());
    check(await page.evaluate(()=>window.f.pendingVibrations.length)===2,'new explicit test starts with the old transport still held');
    await page.evaluate(()=>window.f.pendingVibrations.shift().resolve({ok:true}));
    await page.clock.fastForward(200);
    check(await vibration.isDisabled()&&await page.evaluate(()=>window.f.vibrations.length)===2,'late old success cannot clear the active test or dispatch its second pulse');
    await page.evaluate(()=>window.f.pendingVibrations.shift().resolve({ok:true}));
    await page.clock.fastForward(200);
    check(!(await vibration.isDisabled())&&await page.evaluate(()=>window.f.vibrations.length)===3,'new manual test alone completes both pulses');
    await page.evaluate(()=>{window.f.vibrationReplies=[{deferred:true}];});
    await vibration.evaluate(button=>button.click());
    await power({phase:'suspending',hardwareWritesAllowed:false,suspendSerial:7,observedNotificationSequence:17,publicationRevision:19});
    check(await page.evaluate(()=>window.f.pendingVibrations[0]?.signal?.aborted===true),'Suspend aborts the renderer IPC wait');
    await power({phase:'ready',hardwareWritesAllowed:true,observedNotificationSequence:18,publicationRevision:20});
    await page.evaluate(()=>window.f.pendingVibrations.shift().resolve({ok:true}));
    await page.clock.fastForward(200);
    check(!(await vibration.isDisabled())&&await page.evaluate(()=>window.f.vibrations.length)===4,'ordinary Ready leaves the control usable and never replays the retired test');
    await mount('preview','steamdeck');
    await page.evaluate(()=>window.catalog({supported:true,familyId:'onexplayer',deviceClass:'HandheldCompanion.Devices.OneXPlayerApex',keys:[{keyId:'turbo',label:'Turbo',backIndex:null,captureImplemented:true}]}));
    await power({});
    const remountedPower = await page.evaluate(()=>window.previewPowerSnapshot());
    check(remountedPower?.publicationAdmissionReused===true && remountedPower.publicationRevision===20,
      'preview remount recognizes a Ready stamp from a retired subscription',remountedPower);
    await frame([3,7,18],true,20);
    await page.clock.runFor(32);
    check(await key.count()===0,'a reused publication cannot admit old held input after remount');
    await page.evaluate(()=>{window.__power.publicationRevision=21;});
    await frame([3,7,18],true,21);
    await page.clock.runFor(32);
    check(await page.evaluate(()=>window.previewPowerSnapshot()?.publicationRevision)===21,
      'a future frame requests owner readback when the same-scope publication was missed');
    check(await key.count()===1,'confirmed readback restores held input after remount');
    for (const boundary of ['first reply', 'between pulses', 'second reply']) {
      await mount('card');
      await power({});
      const held = boundary === 'first reply' ? 0 : boundary === 'second reply' ? 1 : -1;
      await page.evaluate(index => {
        window.f.vibrationReplies = [0, 1].map(i => i === index ? {deferred:true} : {ok:true});
      }, held);
      await vibration.evaluate(button => button.click());
      if (held === 1) await page.clock.runFor(160);
      else await page.clock.runFor(25);
      const before = await page.evaluate(() => ({
        pulses: window.f.vibrations.length,
        held: window.f.pendingVibrations.length,
      }));
      check(before.pulses === (held === 1 ? 2 : 1) && before.held === (held < 0 ? 0 : 1),
        'Manual missed power notice fixture reaches ' + boundary, before);
      await page.evaluate(() => {
        window.__power.publicationRevision++;
        window.f.pendingVibrations.shift()?.resolve({ok:true});
      });
      await page.clock.runFor(250);
      const testReceipt = await page.locator('.vibration-test-receipt').textContent();
      check(await page.evaluate(() => window.f.vibrations.length) === before.pulses &&
        /电源或输入状态已变化/.test(testReceipt) && !(await vibration.isDisabled()),
        'Manual missed power notice retires ' + boundary, testReceipt);
    }
    await mount('card');
    await power({});
    await page.evaluate(() => { window.f.vibrationReplies = [{deferred:true}]; });
    await vibration.evaluate(button => button.click());
    await page.waitForFunction(() => window.f.pendingVibrations.length === 1);
    const nextRevision = await page.evaluate(() => window.__power.publicationRevision + 1);
    await power({publicationRevision:nextRevision});
    check(await page.evaluate(() => window.f.pendingVibrations[0]?.signal?.aborted === true) &&
      !(await vibration.isDisabled()), 'Manual Ready publication alone aborts the wait and unlocks the button');
    await page.evaluate(() => window.f.pendingVibrations.shift().resolve({ok:true}));
    await page.clock.runFor(250);
    check(await page.evaluate(() => window.f.vibrations.length) === 1 &&
      /电源或输入状态已变化/.test(await page.locator('.vibration-test-receipt').textContent()),
      'Manual late success after Ready publication cannot issue a second pulse or replace the receipt');
  }else if(!ayaVibrationSelected&&!persistenceSelected){
  for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    await mount('reference');
    const reference = page.getByRole('slider');
    await reference.focus(); await page.keyboard.down('ArrowRight'); await page.waitForTimeout(1000); await page.keyboard.up('ArrowRight');
    const referenceDelta = Number(await reference.inputValue()) - 30;
    await mount('card');
    const slider = page.getByRole('slider', { name: '震动强度', exact: true });
    await page.waitForFunction(() => !document.querySelector('.rumble-row input').disabled && document.querySelector('.rumble-row input').value === '30');
    check(await page.evaluate(() => window.f.vibrations.length) === 0, 'mount and capability discovery never request test vibration @' + height);
    check(await slider.getAttribute('data-gp-repeat-interval-ms') === String(await page.evaluate(() => window.__tdpRepeat)), 'rumble uses the TDP repeat interval @' + height);
    await slider.evaluate(input => {
      window.__strengthKeyup = null;
      // This listener is registered after the production Slider's keyup handler.
      // Read the preview and the actual repository commit from this same keyup turn.
      input.addEventListener('keyup', async event => {
        const valueDuringKeyup = Number(input.value), at = performance.now();
        await window.__tick();
        window.__strengthKeyup = { key: event.key, at, valueDuringKeyup, previewValue: Number(input.value), commitStrength: window.f.saved.at(-1)?.value.feedback.vibrationStrength, commitCount: window.f.saved.length };
      }, { once: true });
    });
    await slider.focus(); await page.keyboard.down('ArrowRight'); await page.waitForTimeout(1000);
    const heldValue = Number(await slider.inputValue());
    const writesDuringHold = await page.evaluate(() => window.f.saved.length);
    await page.keyboard.up('ArrowRight');
    await page.waitForFunction(() => window.__strengthKeyup !== null);
    const release = await page.evaluate(() => ({ value: Number(document.querySelector('.rumble-row input').value), saved: structuredClone(window.f.saved), keyup: structuredClone(window.__strengthKeyup) }));
    const releasedValue = release.value, saved = release.saved;
    check(Math.abs(heldValue - 30 - referenceDelta) <= 3, 'one-second rumble hold follows TDP cadence @' + height, { referenceDelta, rumbleDelta: heldValue - 30 });
    check(writesDuringHold === 0 && saved.length === 1 && saved[0].value.feedback.vibrationStrength === releasedValue && release.keyup.previewValue === releasedValue && release.keyup.commitStrength === releasedValue && release.keyup.commitCount === 1, 'hold previews immediately and persists once on release @' + height, { writesDuringHold, writesAfterRelease: saved.length, heldValue, releasedValue, keyup: release.keyup });
    await page.waitForTimeout(150);
    const stableRelease = await page.evaluate(() => ({ value: Number(document.querySelector('.rumble-row input').value), commitStrength: window.f.saved.at(-1)?.value.feedback.vibrationStrength, commitCount: window.f.saved.length }));
    check(stableRelease.value === releasedValue && stableRelease.commitStrength === release.keyup.commitStrength && stableRelease.commitCount === release.keyup.commitCount, 'release stops the repeat timer @' + height, { releasedValue, keyup: release.keyup, stableRelease });
    await slider.evaluate(el => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7 })); for (let n = 31; n <= 90; n++) { el.value = String(n); el.dispatchEvent(new Event('input', { bubbles: true })); } });
    check(await page.evaluate(() => window.f.saved.length) === saved.length, '60 pointer samples do not queue settings writes @' + height);
    await slider.evaluate(el => { el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    const pointerSaved = await page.evaluate(() => window.f.saved);
    check(pointerSaved.length === saved.length + 1 && pointerSaved.at(-1).value.feedback.vibrationStrength === 90, 'pointer release commits final value once @' + height, { writes: pointerSaved.length });
    await slider.evaluate(async el => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 8 })); el.value = '15'; el.dispatchEvent(new Event('input', { bubbles: true })); await window.__tick(); el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 8 })); await window.__tick(); });
    check(await slider.inputValue() === '90' && await page.evaluate(() => window.f.saved.length) === pointerSaved.length, 'pointer cancellation restores the committed strength @' + height);
    check(await page.evaluate(() => window.f.vibrations.length) === 0, 'keyboard, pointer strength edits and cancellation never request test vibration @' + height);
    await page.getByRole('button', { name: '立即震动', exact: true }).click(); await page.waitForTimeout(180);
    check(JSON.stringify(await page.evaluate(() => window.f.vibrations)) === '[90,90]', 'explicit test retains both pulses at final strength @' + height);
    if(keep)await captureBootFixturePng(page,out,'rumble-' + height + '.png');
    await mount('card');
    const gamepadSlider = page.getByRole('slider', { name: '震动强度', exact: true });
    await gamepadSlider.focus();
    await page.evaluate(async () => {
      window.__engine.reset(); window.__engine.command('nav-right'); await window.__tick();
    });
    check(await gamepadSlider.inputValue() === '30', 'gamepad focus alone does not edit @' + height);
    await gamepadSlider.focus();
    await page.evaluate(async () => {
      window.__engine.command('confirm'); window.__engine.command('slider-increase'); await window.__tick();
    });
    check(await gamepadSlider.inputValue() === '31' && await page.evaluate(() => window.f.saved.length) === 0, 'production engine A arms one precise unsaved step @' + height);
    await page.evaluate(async () => { window.__engine.command('back'); await window.__tick(); });
    check(await gamepadSlider.inputValue() === '30' && await page.evaluate(() => window.f.saved.length) === 0, 'production engine B cancels the strength draft @' + height);
    await gamepadSlider.focus();
    await page.evaluate(async () => {
      window.__engine.command('confirm'); window.__engine.command('slider-increase'); await window.__tick();
      window.__engine.command('confirm'); await window.__tick();
    });
    check(await gamepadSlider.inputValue() === '31' && await page.evaluate(() => window.f.saved.length === 1 && window.f.saved[0].value.feedback.vibrationStrength === 31), 'production engine A commits the final strength once @' + height);
    check(await page.evaluate(() => window.f.vibrations.length) === 0, 'gamepad focus, edit, cancel and commit never request test vibration @' + height);
    await mount('card', 'steamdeck', true);
    const cached = page.getByRole('slider', { name: '震动强度', exact: true });
    await cached.focus(); await page.keyboard.down('ArrowRight'); await page.waitForTimeout(120); await page.evaluate(() => window.show(false));
    const before = await page.evaluate(() => window.f.saved.length); await page.waitForTimeout(150); await page.keyboard.up('ArrowRight');
    check(await page.evaluate(() => window.f.saved.length) === before, 'deactivation cancels repeat without late writes @' + height);
    check(await page.evaluate(() => window.f.calls.filter(c => c.cmd === 'gamepad.slider-edit').at(-1)?.args.active === false), 'deactivation releases the native slider cadence hint @' + height);
    await page.evaluate(() => window.show(true)); await cached.focus();
    check(await page.evaluate(() => window.f.vibrations.length) === 0, 'cached page reactivation and capability refresh never request test vibration @' + height);
    await page.evaluate(async () => { window.__engine.reset(); window.__engine.command('confirm'); window.__engine.command('slider-increase'); await window.__tick(); await window.show(false); });
    check(await page.evaluate(() => !window.__engine.editing() && window.f.saved.length === 0 && window.f.calls.filter(c => c.cmd === 'gamepad.slider-edit').at(-1)?.args.active === false), 'cached page cancels engine ownership and draft @' + height);
    await mount('card'); await gamepadSlider.focus();
    await page.evaluate(async () => { window.__engine.reset(); window.__engine.command('confirm'); window.__engine.command('slider-increase'); await window.__tick(); await window.unmount(); });
    check(await page.evaluate(() => !window.__engine.editing() && window.f.saved.length === 0 && window.f.calls.filter(c => c.cmd === 'gamepad.slider-edit').at(-1)?.args.active === false), 'unmount releases engine ownership without committing @' + height);
  }
  // A detached listener cannot reuse an old publication. Model a new owner
  // publication for each independent live-input run, not for stale-frame tests.
  async function mountLivePreview(persona){
    const revision=await page.evaluate(()=>++window.__power.publicationRevision);
    await mount('preview',persona);
    const power=await page.evaluate(()=>window.previewPowerSnapshot());
    assert.equal(power?.publicationRevision,revision);
    assert(!power.publicationAdmissionReused);
  }
  for (const persona of ['steamdeck', 'dualsense-edge', 'elite']) {
    await mountLivePreview(persona);
    const result = await page.evaluate(async persona => {
      const inputs = [], frames = 120;
      const packet = axes => ({ connected: true, name: 'memory physical source', buttons: Array(18).fill(false), axes });
      window.__emit('gamepad.state', packet([0, 0, 0, 0])); await window.__tick(); window.__nodeReads = 0;
      const start = performance.now();
      for (let i = 0; i < frames; i++) {
        const axes = [Math.sin(i * .13), Math.cos(i * .13), -Math.sin(i * .13), -Math.cos(i * .13)];
        const at = performance.now(); window.__emit('gamepad.state', packet(axes)); await window.__tick();
        inputs.push(performance.now() - at);
      }
      const elapsed = performance.now() - start, nodeReads = window.__nodeReads;
      const axes = [.123456789, -.234567891, -.345678912, .456789123];
      window.__emit('gamepad.state', packet(axes)); await window.__tick();
      const coords = () => [...document.querySelectorAll('[data-stick]')].map(n => { const m = n.transform.baseVal.consolidate()?.matrix; return { stick: +n.dataset.stick, x: m?.e, y: m?.f }; }).sort((a, b) => a.stick - b.stick);
      const drawn = coords();
      window.dispatchEvent(new CustomEvent('ipc:window.hidden'));
      window.__emit('gamepad.state', packet([1, 1, -1, -1])); await window.__tick(); const hidden = coords();
      window.dispatchEvent(new CustomEvent('ipc:window.shown')); await window.__tick(); const resumed = coords();
      inputs.sort((a, b) => a - b);
      return { persona, frames, elapsedMs: elapsed, nodeReads, p95ConsumerMs: inputs[Math.floor(inputs.length * .95)], axes, drawn, hidden, resumed, listeners: window.__listenerCount() };
    }, persona);
    measurements.push(result);
    check(result.nodeReads <= result.frames * 2, persona + ' axis-only updates rebuild at most two vector nodes', {nodeReads:result.nodeReads,frames:result.frames});
    const models = JSON.parse(source(path.join(repo, 'src/bridge/controllerDiagramData.json')));
    const model = models[persona === 'dualsense-edge' ? 'ps5' : persona === 'elite' ? 'xbox' : 'steamdeck'];
    const nodes = model.nodes.flatMap(function walk(n) { return [n, ...n.children.flatMap(walk)]; });
    const fillState = async code => page.locator('.device-vector [data-fill-for~="' + code + '"]').evaluateAll(nodes => nodes.map(n => ({ active: n.getAttribute('data-fill-active'), live: n.getAttribute('data-fill-live') })));
    await page.evaluate(async () => { await window.highlight([0]); });
    check((await fillState('a')).some(n => n.active === 'true' && n.live === 'false'), persona + ' mapping still paints cached nodes');
    await page.evaluate(async () => { const buttons = Array(18).fill(false); buttons[0] = true; buttons[10] = true; window.__emit('gamepad.state', { connected: true, buttons, axes: [.5, .25, 0, 0] }); await window.__tick(); });
    check((await fillState('a')).some(n => n.live === 'true') && (await fillState('leftThumb')).some(n => n.live === 'true'), persona + ' live fill reaches buttons and nested stick children');
    await page.evaluate(async () => { window.__emit('gamepad.state', { connected: true, buttons: Array(18).fill(false), axes: [0, 0, 0, 0] }); await window.__tick(); });
    await page.waitForTimeout(210);
    check((await fillState('a')).some(n => n.active === 'true' && n.live === 'false') && (await fillState('leftThumb')).every(n => n.active === null), persona + ' pulse expiry restores mapping and clears live stick fill');
    await page.evaluate(() => window.highlight([]));
    check((await fillState('a')).every(n => n.active === null), persona + ' clearing mapping removes cached fill');
    if(persona==='steamdeck')assert(nodes.some(n=>n.availabilityFor==='L5'),'Deck primary rear artwork missing');
    const primaryRear=persona==='steamdeck'?'L5':'L4';
    if (nodes.some(n => n.availabilityFor === primaryRear)) {
      await page.evaluate(() => window.catalog({ supported: true, keys: [{ keyId: 'rearLeft', label: 'Rear left', backIndex: 1, captureImplemented: true }] }));
      check(await page.locator('[data-rear-control="'+primaryRear+'"][data-available="true"]').count() > 0, persona + ' rear availability updates cached artwork');
      if(persona==='steamdeck')assert(await page.locator('[data-rear-control="L4"][data-available="false"]').count()>0,'Primary rear must not activate secondary L4');
      await page.evaluate(() => window.catalog({ supported: false, keys: [] }));
      check(await page.locator('[data-rear-control="'+primaryRear+'"][data-available="false"]').count() > 0, persona + ' removing rear availability restores dimming');
    }
    const paused = await page.evaluate(async () => {
      const packet = axes => ({ connected: true, buttons: Array(18).fill(false), axes });
      const svg = document.querySelector('.device-vector');
      const coords = () => [...svg.querySelectorAll('[data-stick]')].map(n => n.getAttribute('transform'));
      const subscriptions = window.__listenerCount();
      await window.highlight([0]);
      await window.present(false); await window.__tick();
      const pausedAnimations = svg.closest('.device-diagram').getAnimations({subtree:true}).map(animation=>animation.playState);
      const before = coords(); let mutations = 0;
      const observer = new MutationObserver(entries => mutations += entries.length);
      observer.observe(svg, { attributes: true, childList: true, subtree: true });
      for (let i = 0; i < 32; i++) {
        const frame = packet([Math.sin(i), Math.cos(i), -Math.sin(i), -Math.cos(i)]); frame.buttons[0] = true;
        window.__emit('gamepad.state', frame); await window.__tick();
      }
      const latest = [.812345678, -.423456789, -.934567891, .645678912];
      window.__emit('gamepad.state', packet(latest)); await window.__tick();
      const frozen = coords(); observer.disconnect();
      await window.present(true); await window.__tick();
      const resumed = [...svg.querySelectorAll('[data-stick]')].map(n => {
        const m = n.transform.baseVal.consolidate()?.matrix;
        return { stick: +n.dataset.stick, x: m?.e, y: m?.f };
      });
      const resumedAnimations = svg.closest('.device-diagram').getAnimations({subtree:true}).map(animation=>animation.playState);
      const live = [...svg.querySelectorAll('[data-fill-for~="a"]')].some(n => n.getAttribute('data-fill-live') === 'true');
      return { before, frozen, mutations, latest, resumed, live, pausedAnimations, resumedAnimations, sameSvg: svg === document.querySelector('.device-vector'), subscriptions, resumedSubscriptions: window.__listenerCount() };
    });
    check(JSON.stringify(paused.before) === JSON.stringify(paused.frozen) && paused.mutations === 0, persona + ' covered presentation consumes input without repainting');
    check(paused.sameSvg && paused.subscriptions === paused.resumedSubscriptions, persona + ' uncover reuses artwork and subscriptions');
    check(paused.pausedAnimations.length > 0 && paused.pausedAnimations.every(state => state === 'paused') && paused.resumedAnimations.length === paused.pausedAnimations.length && paused.resumedAnimations.every(state => state === 'running'), persona + ' covered mapping blink pauses and uncover resumes', paused);
    check(!paused.live, persona + ' uncover does not replay hidden press pulses');
    for (const point of paused.resumed) {
      const node = nodes.find(n => n.stick === point.stick);
      check(Math.abs(point.x - paused.latest[point.stick * 2] * node.travel[0]) < 1e-6 && Math.abs(point.y + paused.latest[point.stick * 2 + 1] * node.travel[1]) < 1e-6, persona + ' uncover presents latest precise stick ' + point.stick);
    }
    result.coveredPresentation = paused;
    const cdp = await page.context().newCDPSession(page), trace = [];
    let paintEvents=0,paintDurationMs=0,traceEvents=0,overflow=false;
    const prefix='{"traceEvents":[',suffix=']}';
    let traceBytes=Buffer.byteLength(prefix+suffix);
    const maxTraceBytes=16*1024*1024;
    cdp.on('Tracing.dataCollected',({value})=>{
      for(const e of value){
        traceEvents++;
        if(keep&&!overflow){
          const json=JSON.stringify(e);
          traceBytes+=Buffer.byteLength(json)+(trace.length?1:0);
          if(traceBytes>maxTraceBytes){overflow=true;trace.length=0;}
          else trace.push(json);
        }
        if(e.ph==='X'&&e.name==='Paint'){paintEvents++;paintDurationMs+=(e.dur||0)/1000;}
      }
    });
    await cdp.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
    const paced = await page.evaluate(async () => {
      const intervals = []; let previous;
      for (let i = 0; i < 90; i++) {
        const at = await new Promise(requestAnimationFrame); if (previous !== undefined) intervals.push(at - previous); previous = at;
        window.__emit('gamepad.state', { connected: true, buttons: Array(18).fill(false), axes: [Math.sin(i * .1), Math.cos(i * .1), -Math.sin(i * .1), -Math.cos(i * .1)] });
        await window.__tick();
      }
      intervals.sort((a, b) => a - b); return { frames: 90, p95FrameIntervalMs: intervals[Math.floor(intervals.length * .95)], maxFrameIntervalMs: Math.max(...intervals) };
    });
    const completed = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end'); await completed;
    await cdp.detach();
    // Composited transforms need not yield Paint events. Verify SVG state
    // outside the timed loop; neither signal proves physical scan-out.
    const endpoints=await page.evaluate(()=>[...document.querySelectorAll('[data-stick]')].map(n=>{
      const matrix=n.transform.baseVal.consolidate()?.matrix;
      return {stick:Number(n.dataset.stick),x:matrix?.e,y:matrix?.f};
    }));
    const last=(paced.frames-1)*.1;
    check([0,1].every(stick=>{
      const travel=nodes.find(n=>n.stick===stick)?.travel;
      const point=endpoints.find(p=>p.stick===stick),sign=stick===0?1:-1;
      return travel&&point&&Math.abs(point.x-sign*Math.sin(last)*travel[0])<1e-6&&
        Math.abs(point.y+sign*Math.cos(last)*travel[1])<1e-6;
    }),persona+' paced sequence reaches both final stick positions');
    result.pacedRendering={...paced,traceEvents,paintEvents,paintDurationMs:paintEvents?paintDurationMs:null,
      paintObserved:paintEvents>0,physicalPresentationProven:false};
    if(keep){
      assert(!overflow,'FIXTURE_STORAGE_FILE_BYTES: '+persona+' trace exceeded 16 MiB; no partial trace published');
      writeBootFixtureFile(out,persona+'-render-trace.json',prefix+trace.join(',')+suffix);
    }
    for (const point of result.drawn) {
      const node = nodes.find(n => n.stick === point.stick);
      check(Math.abs(point.x - result.axes[point.stick * 2] * node.travel[0]) < 1e-6 && Math.abs(point.y + result.axes[point.stick * 2 + 1] * node.travel[1]) < 1e-6, persona + ' preserves precise axis endpoints, travel and Y inversion for stick ' + point.stick);
    }
    check(JSON.stringify(result.drawn) === JSON.stringify(result.hidden), persona + ' hidden view freezes display');
    check(result.resumed.every(p => Math.sign(p.x) === (p.stick === 0 ? 1 : -1) && Math.sign(p.y) === (p.stick === 0 ? -1 : 1)), persona + ' resumes the latest snapshot');
    check(await page.evaluate(() => window.f.saved.length === 0 && window.f.calls.length === 0), persona + ' preview does not issue settings or hardware writes');
    if(keep)await captureBootFixturePng(page,out,persona + '-preview.png');
    await page.evaluate(() => window.unmount());
    check(await page.evaluate(() => window.__listenerCount()) === 0, persona + ' releases IPC subscriptions on unmount');
  }
  // Real field sequence: all OneX key edges finish between neutral snapshots.
  // The same Vue component must show three physical special keys plus two rears.
  await mountLivePreview('steamdeck');
  const oneXCatalog = nativeCatalogs?.['HandheldCompanion.Devices.OneXPlayerApex'] || {
    supported: true, familyId: 'onexplayer', deviceClass: 'HandheldCompanion.Devices.OneXPlayerApex',
    keys: [
      ['turbo','Turbo',null,['turbo']],['keyboard','Keyboard',null,['keyboard']],['orange','Orange',null,['orange']],
      ['orangekb','Keyboard + Orange',null,['keyboard','orange']],['orangetb','Turbo + Orange',null,['turbo','orange']],
      ['orangelp','Orange, Long-press',null,['orange']],['l4','L4',1,undefined],['r4','R4',2,undefined],
    ].map(([keyId,label,backIndex,physicalKeyIds])=>({keyId,label,backIndex,physicalKeyIds,captureImplemented:true,triggerCapability:'full'})),
  };
  await page.evaluate(catalog => window.catalog(catalog), oneXCatalog);
  check(JSON.stringify(await page.locator('.oem-special-exterior [data-oem-key]').evaluateAll(nodes=>nodes.map(n=>n.dataset.oemKey)))===JSON.stringify(['orange','keyboard','turbo']), 'OneX gestures do not create extra physical special-key capsules');
  check(await page.locator('[data-rear-control="L5"][data-available="true"]').count()>0&&await page.locator('[data-rear-control="R5"][data-available="true"]').count()>0,'OneX two rear keys remain separate from three special keys');
  const receipt=keys=>({schemaVersion:1,familyId:oneXCatalog.familyId,deviceClass:oneXCatalog.deviceClass,observedKeys:keys});
  const sendOneX=async value=>page.evaluate(async value=>{
    window.__emit('gamepad.state',{connected:true,buttons:Array(18).fill(false),axes:[0,0,0,0],oemPressedKeys:[]});
    window.__emit('oem.keys.observed',value);
    window.__emit('gamepad.state',{connected:true,buttons:Array(18).fill(false),axes:[0,0,0,0],oemPressedKeys:[]});
    await window.__tick();
  },value);
  for(const key of ['turbo','keyboard','orange']){
    await sendOneX(receipt([key]));
    check(await page.locator('[data-oem-key="'+key+'"].live').count()===1,'OneX '+key+' edge lights actual capsule despite neutral sampled frames');
  }
  if(keep)await captureBootFixturePng(page,out,'onex-three-physical-keys.png');
  await page.waitForTimeout(210);
  check(await page.locator('.oem-capsule.live').count()===0,'OneX short-edge feedback expires without inventing held input');
  for(const invalid of [{...receipt(['turbo']),deviceClass:'HandheldCompanion.Devices.OneXPlayer3'},{...receipt(['keyboard']),familyId:'asus-rog-ally'},{...receipt(['orange']),schemaVersion:2},receipt(['unknown'])]){
    await sendOneX(invalid);check(await page.locator('.oem-capsule.live').count()===0,'OneX wrong identity/schema/key cannot light current physical keys '+JSON.stringify(invalid));
  }
  await sendOneX(receipt(['orangekb']));
  check(await page.locator('[data-oem-key="orange"].live').count()===1&&await page.locator('[data-oem-key="keyboard"].live').count()===1&&await page.locator('[data-oem-key="turbo"].live').count()===0,'OneX compound operation lights its two real physical keys');
  await page.evaluate(()=>window.present(false));
  await sendOneX(receipt(['turbo']));await page.evaluate(()=>window.present(true));
  check(await page.locator('.oem-capsule.live').count()===0,'OneX hidden receipt is not replayed on uncover');
  await sendOneX(receipt(['orange']));
  await page.evaluate(catalog=>window.catalog({...catalog,deviceClass:'HandheldCompanion.Devices.OneXPlayer3'}),oneXCatalog);
  check(await page.locator('.oem-capsule.live').count()===0,'OneX changed catalog identity clears old receipt feedback');
  check(await page.evaluate(()=>window.f.saved.length===0&&window.f.calls.length===0),'OneX display receipt performs no actions/settings/hardware writes');
  await page.evaluate(()=>window.unmount());
  check(await page.evaluate(()=>window.__listenerCount())===0,'OneX feedback releases all subscriptions and timers on unmount');
  // Same observational consumer for existing family catalogs, not an APEX alias.
  const fallbackOneXCases=[
    ['OneXPlayerX1',['special','turbo','keyboard']],['OneXPlayerX1AMD',['special','turbo','keyboard']],
    ['OneXPlayerX1Mini',['special','turbo','keyboard']],['OneXPlayerMini',['orange','keyboard','function']],
    ['OneXPlayerMiniPro',['orange','keyboard','function']],['OneXPlayerOneXFly',['turbo','keyboard','home']],
    ['OneXPlayer2',['turbo']],['OneXPlayerX2',['turbo','keyboard','home']],['OneXPlayer3',['turbo','keyboard','home','gkey']],
  ];
  const familyCases=nativeCatalogs?Object.entries(nativeCatalogs).filter(([,v])=>v.familyId==='onexplayer').map(([cls,v])=>[cls.replace('HandheldCompanion.Devices.',''),v.keys.filter(key=>!key.backIndex).map(key=>key.keyId)]):fallbackOneXCases;
  for(const [model,keys] of familyCases){
    await mountLivePreview('steamdeck');
    const deviceClass='HandheldCompanion.Devices.'+model;
    const catalog=nativeCatalogs?.[deviceClass]||{supported:true,familyId:'onexplayer',deviceClass,keys:keys.map(keyId=>({keyId,label:keyId,backIndex:null,captureImplemented:true,triggerCapability:'full'}))};
    await page.evaluate(catalog=>window.catalog(catalog),catalog);
    for(const key of keys.filter(id=>!catalog.keys.find(row=>row.keyId===id)?.physicalKeyIds||catalog.keys.find(row=>row.keyId===id).physicalKeyIds.includes(id))){
      await sendOneX({schemaVersion:1,familyId:'onexplayer',deviceClass,observedKeys:[key]});
      check(await page.locator('[data-oem-key="'+key+'"].live').count()===1,model+' family receipt lights '+key+' without APEX identity');
    }
    await page.evaluate(()=>window.unmount());
    check(await page.evaluate(()=>window.__listenerCount())===0,model+' family receipt unsubscribes');
  }

  }else if(persistenceSelected){
    const models=[['onexplayer','OneXPlayerApex',true],['onexplayer','OneXPlayerX1',true],['asus-rog-ally-x','XboxROGAllyX',true],['msi-claw','ClawCG3EM',true],['ayanero','AYANEOAIRPlusAMD',true],['gpd','GPDWin5',false]];
    const mountSave=async([family,model,led],height=720,keepAlive=false)=>{
      await page.setViewportSize({width:1280,height});
      await page.evaluate(async args=>window.mount('card','steamdeck',args.keepAlive,{family:args.family,deviceClass:'HandheldCompanion.Devices.'+args.model,led:args.led,persistenceTest:true,oemRestore:args.family==='ayanero'}),{family,model,led,keepAlive});
      await page.waitForFunction(()=>document.querySelector('.rumble-row input')?.value==='30'&&!document.querySelector('.vibrate-button')?.disabled);
    };
    const commitStrength=async value=>{
      const count=await page.evaluate(()=>window.f.saved.length);
      await page.locator('.rumble-row input').evaluate((input,value)=>{input.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:71}));input.value=String(value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:71}));input.dispatchEvent(new Event('change',{bubbles:true}))},value);
      await page.waitForFunction(count=>window.f.saved.length>count,count);await page.evaluate(async()=>{await window.__tick();await window.__tick()});
    };
    const saveText=async()=>(await page.locator('.feedback-save-receipt').allTextContents()).join(' ');
    for(const model of models)for(const height of [720,800]){
      const label=model[1]+' @'+height;await mountSave(model,height);
      await page.evaluate(()=>window.f.saveReplies=[{reject:true}]);await commitStrength(70);
      check(await page.evaluate(()=>window.f.committed.length)===0&&/保存失败/.test(await saveText())&&/未确认/.test(await saveText()),'strength persistence failure stays visible and unconfirmed '+label);
      await page.locator('.vibrate-button').click();await page.waitForTimeout(260);
      check(await page.evaluate(()=>window.f.vibrations.length)===2&&/保存失败/.test(await saveText())&&/实际震感仍需手动确认/.test((await page.locator('.vibration-test-receipt').allTextContents()).join(' ')),'motor request acceptance cannot erase failed settings save '+label);
      await commitStrength(80);
      check(await page.evaluate(()=>window.f.committed.at(-1)?.value.feedback.vibrationStrength)===80&&await saveText()==='','a confirmed later save clears its own persistence warning '+label);
      if(model[2]){
        await page.evaluate(()=>window.f.saveReplies=[{reject:true}]);
        await page.getByRole('switch',{name:'启用控制',exact:true}).click();
        if(model[0]==='ayanero'){
          await page.locator('.feedback-status').filter({hasText:'灯光开关未保存'}).waitFor();
          check(await page.evaluate(()=>window.f.applies.length===0&&window.f.committed.at(-1).value.feedback.lighting.enabled===false),'AYA does not apply a failed settings write '+label);
        }else{
          await page.waitForFunction(()=>window.f.applies.length===1);
          check(/保存失败/.test(await saveText())&&/实体效果仍需手动确认/.test((await page.locator('.feedback-status').allTextContents()).join(' ')),'best-effort LED apply reports request and save outcomes separately '+label);
          check(await page.evaluate(()=>window.f.applies[0].enabled===true&&window.f.committed.at(-1).value.feedback.lighting.enabled===false),'failed save cannot be presented as a committed lighting policy '+label);
        }
      }
      check(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'persistence feedback fits the handheld width '+label);
      if(!receiptOnly && model[0]==='onexplayer')if(keep)await captureBootFixturePng(page,out,model[1]+'-save-unconfirmed-'+height+'.png');
    }
    await mountSave(models[0]);await page.evaluate(()=>window.f.saveReplies=[{deferred:true}]);await commitStrength(40);
    await commitStrength(60);await page.evaluate(()=>window.f.pendingSaves.shift().reject(Error('RETIRED_SAVE_FAILURE')));await page.waitForTimeout(30);
    check(await saveText()===''&&await page.evaluate(()=>window.f.committed.at(-1).value.feedback.vibrationStrength)===60,'older save rejection cannot override a newer confirmed save');
    await mountSave(models[0],720,true);await page.evaluate(()=>window.f.saveReplies=[{deferred:true}]);await commitStrength(40);
    await page.evaluate(async()=>{await window.show(false);await window.show(true)});
    check(/保存结果.*未确认/.test(await saveText()),'leaving with a pending save retains an honest unknown receipt on return');
    await commitStrength(60);await page.evaluate(()=>window.f.pendingSaves.shift().reject(Error('RETIRED_PAGE_SAVE_FAILURE')));await page.waitForTimeout(30);
    check(await saveText()==='','old activation save result cannot pollute a newly saved page');
    await mountSave(models[4]);await page.evaluate(()=>window.f.saveReplies=[{reject:true}]);
    await page.locator('.ownership-field .dd-trigger').click();await page.getByRole('option',{name:'原厂显示',exact:true}).click();
    await page.waitForFunction(()=>window.f.saved.length===1);await page.waitForTimeout(40);
    check(await page.evaluate(()=>window.f.applies.length)===0&&(await page.locator('.ownership-field .dd-trigger').innerText()).includes('YMCC 灯效'),'failed OEM ownership save still blocks the hardware request and restores selection');
    check(/保存失败/.test((await page.locator('.feedback-status').allTextContents()).join(' ')),'strict ownership save rejection stays explicit');
    await page.locator('.ownership-field .dd-trigger').click();await page.getByRole('option',{name:'原厂显示',exact:true}).click();await page.waitForFunction(()=>window.f.applies.length===1);
    check(await page.evaluate(()=>window.f.applies[0].ownership==='oem')&&await saveText()==='','confirmed ownership save clears prior persistence failure and uses original OEM request');
    await page.getByRole('listbox').waitFor({state:'detached'});
    const selectOem = async () => {
      await page.locator('.ownership-field .dd-trigger').click();
      await page.getByRole('option',{name:'原厂显示',exact:true}).click();
    };
    const advanceNativePublication = () => page.evaluate(() => { window.__power.publicationRevision++; });
    await mountSave(models[4]);
    await page.evaluate(() => { window.f.saveReplies = [{deferred:true}]; });
    await selectOem();
    await page.waitForFunction(() => window.f.pendingSaves.length === 1);
    await advanceNativePublication();
    await page.evaluate(() => window.f.pendingSaves.shift().resolve());
    await page.waitForTimeout(70);
    check(await page.evaluate(() => window.f.applies.length === 0) &&
      (await page.locator('.ownership-field .dd-trigger').innerText()).includes('YMCC 灯效'),
      'late power notice retires the old OEM save continuation and its hardware request');

    await mountSave(models[0]);
    await page.getByRole('switch',{name:'启用控制',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('.light-switch [aria-checked=true]'));
    await advanceNativePublication();
    await page.waitForTimeout(320);
    check(await page.evaluate(() => window.f.applies.length === 0),
      'late power notice retires a queued lighting apply before hardware IPC');

    await mountSave(models[4]);
    await page.evaluate(() => { window.f.deferLed = true; });
    await selectOem();
    await page.waitForFunction(() => typeof window.f.pendingLed === 'function');
    await advanceNativePublication();
    await page.evaluate(() => window.f.pendingLed({ok:true,ownershipRequestCompleted:true,physicalEffectVerified:false}));
    await page.waitForTimeout(70);
    check(await page.evaluate(() => window.f.applies.length === 1) &&
      !/归还请求已完成/.test((await page.locator('.feedback-status').allTextContents()).join(' ')),
      'late power notice discards a retired OEM reply without replaying the hardware request');
    await page.evaluate(()=>window.unmount());check(await page.evaluate(()=>window.__listenerCount())===0,'persistence feedback releases existing subscriptions');
  }else{
    const models=Object.entries(nativeFeedback.models).filter(([,row])=>manualVibrationSelected||row.family==='ayanero');
    check(models.length===(manualVibrationSelected?7:3),'selected native manual receipt model set present');
    const receiptText=async()=> (await page.locator('.vibration-test-receipt').allTextContents()).join(' ');
    const click=async()=>page.locator('.vibrate-button').evaluate(button=>button.click());
    const configure=async replies=>page.evaluate(value=>{window.f.vibrationReplies=structuredClone(value)},replies);
    const mountAya=async(model,height=720,keepAlive=false,strength=30)=>{
      await page.setViewportSize({width:1280,height});
      await page.evaluate(async args=>window.mount('card','steamdeck',args.keepAlive,{family:args.family,deviceClass:args.model,strength:args.strength}),{model,keepAlive,strength,family:nativeFeedback.models[model].family});
      await page.waitForFunction(expected=>document.querySelector('.rumble-row input')?.value===String(expected)&&!document.querySelector('.vibrate-button')?.disabled,strength);
    };
    for(const [model,row]of models)for(const height of [720,800]){
      const pending=row.receipts.find(r=>r.ok===false&&r.reason==='no-xinput-physical-source'),ok=row.receipts.find(r=>r.ok===true&&r.backend==='xinput-physical');
      check(Boolean(pending&&ok),'actual native physical success/refusal receipts available '+model);
      await mountAya(model,height);await configure([pending]);await click();await page.waitForTimeout(260);
      check(await page.evaluate(()=>window.f.vibrations.length)===1&&/未就绪/.test(await receiptText()),'Manual first refusal is visible and suppresses second pulse '+model+' @'+height);
      check(await page.locator('.vibration-test-receipt.failed').count()===1,'Manual refusal stays failed '+model+' @'+height);
      check((await page.locator('.rumble-bubble .availability-chip').textContent()).includes('未完成')&&(await page.locator('.state-chip').textContent()).includes('接口可用'),'Manual refusal does not retain a misleading ready/test-success badge '+model+' @'+height);
      if(keep)await captureBootFixturePng(page,out,model.split('.').at(-1)+'-refused-'+height+'.png');
      await mountAya(model,height);await configure([ok,ok]);await click();await page.waitForTimeout(300);
      check(JSON.stringify(await page.evaluate(()=>window.f.vibrations))==='[30,30]'&&/实际震感仍需手动确认/.test(await receiptText()),'Manual accepted requests retain two pulses without claiming motor success '+model+' @'+height);
      check(await page.locator('.vibration-test-receipt.failed').count()===0&&!(await page.locator('.vibrate-button').isDisabled()),'Manual accepted test releases busy owner '+model+' @'+height);
      check(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Manual feedback fits width '+model+' @'+height);
    }
    const [model,row]=manualVibrationSelected?models.find(([,record])=>record.family==='onexplayer'):models[0],ok=row.receipts.find(r=>r.ok===true&&r.backend==='xinput-physical'),changed=row.receipts.find(r=>r.ok===false&&r.reason==='source-changed');
    await mountAya(model);await configure([ok,changed]);await click();await page.waitForTimeout(300);
    check(await page.evaluate(()=>window.f.vibrations.length)===2&&/后段请求未完成/.test(await receiptText())&&/来源已变化/.test(await receiptText()),'Manual second refusal cannot become test success');
    await mountAya(model);await configure([{reject:true}]);await click();await page.waitForTimeout(200);
    check(await page.evaluate(()=>window.f.vibrations.length)===1&&/未取得震动回执/.test(await receiptText()),'Manual transport exception remains unconfirmed and is not retried');
    await mountAya(model);await configure([{}]);await click();await page.waitForTimeout(200);
    check(await page.evaluate(()=>window.f.vibrations.length)===1&&/未被确认/.test(await receiptText()),'Manual malformed receipt cannot invent success or a second pulse');
    await mountAya(model);await configure([{deferred:true},ok]);await click();await page.waitForFunction(()=>window.f.pendingVibrations.length===1);
    await page.locator('.vibrate-button').evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    check(await page.evaluate(()=>window.f.vibrations.length)===1&&await page.locator('.vibrate-button').isDisabled(),'Manual overlapping click cannot enqueue another test');
    await page.locator('.rumble-row input').evaluate(input=>{input.value='70';input.dispatchEvent(new Event('input',{bubbles:true}))});
    await page.evaluate(value=>window.f.pendingVibrations.shift().resolve(value),ok);await page.waitForTimeout(300);
    check(JSON.stringify(await page.evaluate(()=>window.f.vibrations))==='[30,30]','Manual both pulses keep click-time strength despite later slider edits');
    await mountAya(model,720,true);await configure([ok,ok]);await click();await page.waitForTimeout(45);await page.evaluate(()=>window.show(false));await page.waitForTimeout(230);
    check(await page.evaluate(()=>window.f.vibrations.length)===1,'Manual leaving page during gap cancels second pulse');
    await page.evaluate(()=>window.show(true));check(await page.locator('.vibration-test-receipt').count()===0,'Manual cached page clears stale receipt');
    await mountAya(model,720,true);await configure([{deferred:true}]);await click();await page.waitForFunction(()=>window.f.pendingVibrations.length===1);
    await page.evaluate(async()=>{await window.show(false);await window.show(true)});await configure([{deferred:true},ok]);await click();await page.waitForFunction(()=>window.f.pendingVibrations.length===2);
    await page.evaluate(value=>window.f.pendingVibrations.shift().resolve(value),ok);await page.waitForTimeout(45);
    check(await page.locator('.vibrate-button').isDisabled(),'Manual retired response cannot clear a newer test busy state');
    await page.evaluate(value=>window.f.pendingVibrations.shift().resolve(value),ok);await page.waitForTimeout(300);
    check(await page.evaluate(()=>window.f.vibrations.length)===3&&/实际震感仍需手动确认/.test(await receiptText()),'Manual current activation alone completes its test');
    await mountAya(model,720,false,0);await configure([ok,ok]);await click();await page.waitForTimeout(300);
    check(JSON.stringify(await page.evaluate(()=>window.f.vibrations))==='[0,0]'&&/强度为 0/.test(await receiptText()),'Manual zero strength cannot be mistaken for a motor failure');
    for(const [other,record]of Object.entries(nativeFeedback.models).filter(([,value])=>value.family!=='ayanero')){
      await page.evaluate(async args=>window.mount('card','steamdeck',false,{family:args.family,deviceClass:args.model}),{family:record.family,model:other});
      await page.waitForFunction(()=>!document.querySelector('.vibrate-button')?.disabled);
      const refusal=record.receipts.find(r=>r.ok===false&&r.reason==='no-xinput-physical-source');await configure([refusal,refusal]);await click();await page.waitForTimeout(300);
      check(await page.evaluate(()=>window.f.vibrations.length)===1&&await page.locator('.vibration-test-receipt.failed').count()===1,'other-family refusal is visible and stops the second pulse '+other);
    }
    await mountAya(model);await configure([ok,ok]);await click();await page.waitForTimeout(300);if(keep)await captureBootFixturePng(page,out,'aya-accepted-unverified.png');
    await page.evaluate(()=>window.unmount());check(await page.evaluate(()=>window.__listenerCount())===0,'Manual feedback unmount retains no IPC subscriptions');
  }

  check(errors.length === 0, 'no browser errors', errors);
} catch (error) { failure = error.stack || String(error); }
finally {
  try{await session?.close();}finally{
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  stop();}
  const bindings = [...sources].map(([file, hash]) => ({ path: path.relative(repo, file).replaceAll('\\', '/'), sha256: hash, unchanged: fs.existsSync(file) && sha(fs.readFileSync(file)) === hash }));
  const inputsUnchanged = bindings.every(item => item.unchanged);
  const pass = !failure && errors.length === 0 && inputsUnchanged && checks.every(item => item.pass);
  const result = { pass, baseline, selectedCases:selectedIndex>=0?process.argv[selectedIndex+1]:"default", nativeFeedbackModels:ayaVibrationSelected?Object.keys(nativeFeedback.models):[], inputsUnchanged, hardwareIo: false, checks, measurements, errors, failure, boundaries: ['Memory IPC/settings only; no installed application or physical controller is operated.', 'Consumer timings measure JavaScript/Vue flushes. Paced frame intervals and DevTools Paint traces cover this browser fixture; neither establishes native packet cadence, installed WebView or physical latency.', 'The TDP reference uses the actual Slider and shared cadence constant; the full page/gamepad engine release gate is separate.'] };
  if (receiptOnly) {
    console.log(JSON.stringify({ ...result, bindings }, null, 2));
  } else {
    if(keep)writeBootFixtureFile(out, 'source-bindings.json', JSON.stringify(bindings, null, 2));
    if(keep)writeBootFixtureFile(out, 'results.json', JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ pass, baseline, inputsUnchanged, checks: checks.length, failures: checks.filter(c => !c.pass).map(c => c.name), measurements, failure, out:keep?out:null }, null, 2));
  }
  if (failure || !inputsUnchanged || (!baseline && !pass)) process.exitCode = 1;
}

});
