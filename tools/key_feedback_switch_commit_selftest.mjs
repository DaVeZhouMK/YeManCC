// Exercise real Power/RTSS pages and the Settings predownload row with fake OS ports.
// The sink records actual feedback IPC; it is not an audio-device test.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const require = createRequire(path.join(root, 'package.json'));
const { build } = require('esbuild');
const { parse, compileScript, compileStyle } = require('vue/compiler-sfc');
const ts = require('typescript');
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(path.join(runtime, '_feedback-switch.cjs'))('playwright');
assert(process.argv[2], 'Supply a fresh evidence path');
const out = path.resolve(process.argv[2]);
fs.mkdirSync(out);

const settingsSource = parse(fs.readFileSync(path.join(root, 'src/views/SettingsView.vue'), 'utf8')).descriptor;
const settingsScript = ts.createSourceFile('settings.ts', settingsSource.scriptSetup.content, ts.ScriptTarget.Latest, true);
const names = new Set(['onUpdatePredownloadChange', 'onFloatingSummonChange', 'onVideoBatteryPauseChange']);
const handlers = settingsScript.statements.filter(n => ts.isFunctionDeclaration(n) && names.has(n.name?.text));
assert.equal(handlers.length, names.size);
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children || []) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
}
const attr = (node, name, value) => node.type === 1 && node.props.some(p => p.type === 6 && p.name === name && (value === undefined || p.value?.content === value));
const settingsTemplate = settingsSource.template.ast;
const update = find(settingsTemplate, n => attr(n, 'class', 'update-background-option')).loc.source;
const floating = find(settingsTemplate, n => n.tag === 'Toggle' && attr(n, 'data-floating-summon-toggle')).loc.source;
const personalVideo = find(settingsTemplate, n => n.tag === 'Toggle' && attr(n, 'label', '离电暂停视频')).loc.source;
const steamSource = parse(fs.readFileSync(path.join(root, 'src/views/SteamView.vue'), 'utf8')).descriptor;
const steamScript = ts.createSourceFile('steam.ts', steamSource.scriptSetup.content, ts.ScriptTarget.Latest, true);
const steamNames = new Set(['changeWallpaper','changeWallpaperDownloads','changeWallpaperPauseOnBattery',
  'changeControllerCursorHide','changeMenuGameIdRepair','setDeckyEnabled','onAddon','onCustomAddon']);
const steamHandlers = steamScript.statements.filter(n => ts.isFunctionDeclaration(n) && steamNames.has(n.name?.text));
assert.equal(steamHandlers.length,steamNames.size);
const steamRows = [n=>n.tag==='SteamWallpaperPlaybackToggle', ...['pause-on-battery','download'].map(key=>n=>attr(n,'data-steam-wallpaper-setting',key)),
  ...['controller-cursor-hide','menu-game-id-repair'].map(key=>n=>attr(n,'data-steam-setting',key)),
  n=>n.tag==='Toggle'&&attr(n,'label','Steam 插件商店'), n=>n.tag==='Toggle'&&n.props.some(p=>p.exp?.content==='states[l.key]'),
  n=>n.tag==='Toggle'&&n.props.some(p=>p.exp?.content==='addon.enabled')].map(test=>find(steamSource.template.ast,test).loc.source);
const components = new Set(['@/components/BootModesPanel.vue', '@/components/SteamMonitorSettings.vue']);
const mocks = {
  'settings-rows': `<script setup lang="ts">
    import { ref } from 'vue';
    import Toggle from '@/components/Toggle.vue';
    import { updatePredownloadState, setUpdatePredownloadEnabled } from '@/bridge/updatePredownload';
    const updateCacheState={busy:false}, errMsg=ref(''), floatingSummonBusy=ref(false), floatingSummonEnabled=ref(false);
    const videoBatteryPause=ref(false);let videoBatteryPauseBusy=false;
    const getUiSetting=key=>key==='videoBatteryPause'?window.fixture.settings.videoBatteryPause===true:window.fixture.floating;
    async function setUiSettings(patch){const f=window.fixture;if('videoBatteryPause' in patch){await f.effect('video');if(!f.mismatch)Object.assign(f.settings,patch);}else{await f.effect('floating');if(!f.mismatch)f.floating=patch.floatingSummonEnabled;}}
    ${handlers.map(n=>n.getText(settingsScript)).join('\n')}
    </script><template><div><p role="status">{{errMsg}}</p>${floating}${update}${personalVideo}</div></template>`,
  'steam-rows': `<script setup lang="ts">
    import { ref,computed } from 'vue';
    import Toggle from '@/components/Toggle.vue';
    import SteamWallpaperPlaybackToggle from '@/components/SteamWallpaperPlaybackToggle.vue';
    const f=window.fixture, errMsg=ref(''), errors=ref([]), busy=ref(false), steamChecking=false;
    const wallpaperEnabled=ref(false), wallpaperPauseOnBattery=ref(false), wallpaperDownloadEnabled=ref(false);
    const wallpaperBusy=ref(false), wallpaperBatteryBusy=ref(false), wallpaperDownloadSettingBusy=ref(false);
    const wallpaperError=ref(''),wallpaperBatteryError=ref(''),wallpaperDownloadSettingError=ref('');
    const controllerCursorHide=ref(false),controllerCursorBusy=ref(false),controllerCursorError=ref('');
    const menuGameIdRepair=ref(false),menuGameIdBusy=ref(false),menuGameIdError=ref('');
    const deckyState=ref({enabled:false,revision:0}),deckyBusy=ref(false);let deckyViewEpoch=1;
    const l={key:'fixed',name:'联动固定项'},index=0,states=ref({fixed:false}), STEAM_ADDONS=[l];
    const customAddons=ref([{id:'custom',name:'联动自选项',enabled:false}]),addon=computed(()=>customAddons.value[0]);
    const showNotice=text=>{errors.value.push(text);},deckySidebarSetupFailure=e=>String(e.message);
    function acceptDeckyState(state){if(state.revision>=deckyState.value.revision)deckyState.value=state;}
    const deckySidebar={environment:async()=>null,async setEnabled(enabled){await f.effect('decky');return {enabled:f.mismatch?!enabled:enabled,revision:deckyState.value.revision+1};}};
    const steamExeExists=async()=>!f.noExe,steamAddonSet=()=>f.effect('fixed'),steamCustomAddonSet=()=>f.effect('custom');
    const getUiSetting=key=>f.settings[key]===true;
    async function setUiSettings(patch){await f.effect(Object.keys(patch)[0]);if(!f.mismatch)Object.assign(f.settings,patch);}
    const steamWallpaperEnabled=()=>getUiSetting('steamDynamicWallpaperEnabled'),setSteamWallpaperEnabled=enabled=>setUiSettings({steamDynamicWallpaperEnabled:enabled});
    const backgroundDownloadEnabled=()=>getUiSetting('steamWallpaperBackgroundDownload'),setBackgroundDownloadEnabled=enabled=>setUiSettings({steamWallpaperBackgroundDownload:enabled});
    const failure=computed(()=>[errMsg.value, ...errors.value,wallpaperError.value,wallpaperBatteryError.value,wallpaperDownloadSettingError.value,controllerCursorError.value,menuGameIdError.value].filter(Boolean).join(' '));
    ${steamHandlers.map(n=>n.getText(steamScript)).join('\n')}
    </script><template><div><p role="status">{{failure}}</p>${steamRows.join('')}</div></template>`,
  '@/bridge/ipc': `export function emitNativeEvent(name,data){if(name==='keyFeedback.sound')window.fixture.sounds.push(data);if(name==='keyFeedback.settings')window.fixture.policies.push(data);}
    export async function invoke(cmd){if(cmd!=='window.gestureSummonStatus')throw Error('Unplanned IPC '+cmd);return {enabled:false,available:true};}
    export const on=()=>()=>{};`,
  'gesture-settings': `export const loadUiSettings=async()=>{};
    export const getUiSetting=key=>key==='windowPlacement'?'left':window.fixture.settings.gestureSummonEnabled===true;
    export async function setUiSettings(patch){await window.fixture.effect('gesture');if(!window.fixture.mismatch)Object.assign(window.fixture.settings,patch);}`,
  '@/bridge/topmon': `export const topMonitorData={value:{tempC:55}};`,
  '@/bridge/monitorSnapshotSignals': `export const monitorCpuTemperature=s=>s.tempC;`,
  '@/bridge/deckyFanDisplay': `export const onFanMirrorDisplay=()=>()=>{},registerFanMirrorUiBlocker=()=>()=>{},notifyFanMirrorUiGate=()=>{};`,
  '@/bridge/fanDiagnostics': `export function fanDiagnosticLog(){}`,
  '@/bridge/fanHost': `export const fanHostLifecycle={onWakeAdmitted:()=>()=>{},state:'stopped',phase:'idle',controlReady:false,coordinatorSnapshot:{powerGeneration:7}};export const resolveFanEntryAction=()=> 'idle';`,
  '@/bridge/fanFeature': `const curve=[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:20},{tempC:70,dutyPercent:45},{tempC:100,dutyPercent:90}];
    export const FAN_FORCE_PREVIEW=false,getFanPresetCurve=()=>structuredClone(curve),getFanFeatureSettings=()=>({configured:true,preset:'balanced',nodes:getFanPresetCurve(),presetCurves:{balanced:getFanPresetCurve()},motionEnabled:false});
    export const recordFanHandshake=async()=>{},saveFanCurve=async()=>{window.fixture.calls.push('curve');},setFanDiagnosticLoggingEnabled=()=>{},setFanControlActive=()=>{},setFanNavigationDuty=()=>{},setFanMotionEnabled=async()=>{};`,
  '@/bridge/powerLifecycleState': `export const onSharedPowerLifecycle=()=>()=>{},isSharedFanSuspendSuperseded=()=>false,
    getSharedPowerLifecycle=()=>window.fixture.power,isSharedPowerLifecycleAdmitted=p=>p?.ready===true,requestSharedPowerLifecycleReconcile=()=>{};`,
  '@/bridge/mouseModeState': `export const watchMouseModeState=()=>()=>{};`,
  '@/robust/frontendDiagnostics': `export const reportFrontendTrace=()=>{},observeGamepadOverlaySessionEntry=()=>{};`,
  '@/router': `export const ROUTES=['/fan'];`,
  '@/bridge/residentNavigation': `export const residentNavigationRoutes=()=>['/fan'];`,
  'feedback-power': `export const getSharedPowerLifecycle=()=>window.fixture.power;
    export const sharedPowerWriteScope=p=>p?.ready?[p.gen,p.serial,p.sequence]:null;`,
  '@/bridge/uiLifecycle': `export const isUiVisible=()=>window.fixture.visible;
    export const getUiVisibilityState=()=>({visible:isUiVisible()});
    export function onUiVisibilityChange(fn){const cb=()=>fn(getUiVisibilityState());window.addEventListener('fixture:visibility',cb);return()=>window.removeEventListener('fixture:visibility',cb);}`,
  '@/bridge/gamedetect': `export const detectGame=async()=>window.fixture.game;export const getCurrentGame=()=>window.fixture.game;
    export const isGameStatusCurrent=()=>true;export const subscribeGameStatus=()=>()=>{};export const subscribeGameTargetReadiness=()=>()=>{};`,
  '@/bridge/settingsRepository': `export const readSettingsSection=async()=>({...window.fixture.settings});
    export const getSettingsRecoveryState=()=>({status:'ready'});
    export async function updateSettings(update){await window.fixture.effect('settings');update({ui:window.fixture.settings});}
    export async function saveSettingsSection(_name,patch){await window.fixture.effect('settings');Object.assign(window.fixture.settings,patch)}`,
  '@/bridge/api': `export const shell={hidden:async()=>{throw Error('unexpected shell')}};`,
  '@/bridge/desktopModeStartup': `export const DESKTOP_MODE_BOOT_TASK='desktop',DESKTOP_MODE_BOOT_CHANGED_EVENT='fixture:desktop';export const setDesktopModeStartup=async()=>{};`,
  '@/bridge/networkAccelerationStartup': `export const NETWORK_ACCELERATION_BOOT_CHANGED_EVENT='fixture:network';export const readNetworkAccelerationStartup=async()=>false;export const setNetworkAccelerationStartup=async()=>{};`,
  '@/bridge/gameBarControllerStartup': `export const GAME_BAR_CONTROLLER_CHANGED_EVENT='fixture:gamebar';export const readGameBarControllerEnabled=async()=>false;export const setGameBarControllerEnabled=async()=>{};`,
  '@/bridge/yeman': `const f=()=>window.fixture;
    export const summonGet=async()=>({});
    export const BOOT_RTSS_TASK='rtss',BOOT_MIRROR_CHANGED_EVENT='fixture:boot',RTSS_ZOOM_MIN=1,RTSS_ZOOM_MAX=12;
    export async function taskExists(name){if(name==='节能-能源之星'){++f().taskReads;if(f().taskReadFail)throw Error('fixture task read failed');return f().task}return false;}
    export async function toggleTask(name,on){await f().effect('task');if(!f().mismatch)f().task=on;return on;}
    export const searchState=async()=>'full',openSearchFolder=async()=>{},readBootMirrorState=async()=>false,toggleBootMirror=async v=>v;
    export const readHardwareGpuSchedule=async()=>false,writeHardwareGpuSchedule=async()=>{},readBootRtssState=async()=>false,toggleBootRtss=async v=>v;
    export const deleteAllYemanTasks=async()=>{},restoreAllYemanTasks=async()=>{};
    export const rtssRunning=async()=>f().rtss,monitorOn=async()=>f().monitor,readOverlayLayout=async()=>'YeManOBS-W-1.ovl';
    export async function toggleRtss(on,current){if(current&&!await current())throw Error('stale fixture RTSS request');await f().effect('rtss');f().rtss=on;}
    export async function setOverlayLayout(v){await f().effect('monitor');f().monitor=v!=='off';return {mode:'live'};}
    export const setRtssLimit=async()=>{},saveFps=async()=>{},setRtssZoom=async()=>{},readRtssZoom=async()=>5;`,
};
const entry = `
import {createApp,h,ref,nextTick} from 'vue';
import Power from './src/views/PowerView.vue';
import Rtss from './src/views/RtssView.vue';
import Settings from 'settings-rows';
import Steam from 'steam-rows';
import Feedback from './src/components/KeyFeedbackSettings.vue';
import Fan from './src/views/FanView.vue';
import Gesture from './src/components/GestureSummonSettings.vue';
import {bindKeyFeedbackDocument,readKeyFeedback,withKeyFeedbackInputPower} from '@/bridge/keyFeedback';
import {withGamepadActivation} from '@/gamepad/activationEvidence';
import {startGamepad} from '@/gamepad/engine';
import {gamepadSerialPending} from '@/gamepad/serial';
import {registerUpdatePredownloadProvider,setUpdatePredownloadEnabled} from '@/bridge/updatePredownload';
const query=new URLSearchParams(location.search);
const f=window.fixture={sounds:[],policies:[],calls:[],settings:{},task:false,taskReads:0,rtss:true,monitor:true,floating:false,visible:true,game:null,power:{ready:true,gen:7,serial:2,sequence:10}};
if(query.has('base')) f.settings.keyFeedback={sound:true,volume:Number(query.get('base')),vibration:false,intensity:1};
f.effect=async port=>{f.calls.push(port);if(f.hold===port)await new Promise(resolve=>f.release=resolve);if(f.fail===port)throw Error('fixture rejected '+port);};
const status=enabled=>({enabled,phase:'idle'});
let stop;
f.provider=(initial=false)=>{stop?.();let listener;
 stop=registerUpdatePredownloadProvider({read:async()=>status(initial),subscribe(fn){listener=fn},async setEnabled(on){await f.effect('predownload');const snapshot=status(f.mismatch?!on:on);listener?.(snapshot);return snapshot;}});};
f.setUpdate=setUpdatePredownloadEnabled;
f.hide=()=>{f.visible=false;window.dispatchEvent(new Event('ipc:window.hidden'));window.dispatchEvent(new Event('fixture:visibility'));};
f.overlay=session=>window.dispatchEvent(new CustomEvent('ipc:window.overlayPresentation',{detail:{active:!!session,session}}));
const Page={power:Power,rtss:Rtss,settings:Settings,feedback:Feedback,fan:Fan,steam:Steam,gesture:Gesture}[query.get('page')];
f.fanPress=(el,overlay)=>withKeyFeedbackInputPower([f.power.gen,f.power.serial,f.power.sequence],overlay,()=>withGamepadActivation(el,()=>el.click()));
f.gamepadEvent=(el,kind,detail,overlay)=>withKeyFeedbackInputPower([f.power.gen,f.power.serial,f.power.sequence],overlay,()=>el.dispatchEvent(new CustomEvent(kind,{detail,bubbles:true,cancelable:true})));
let uiSeq=0;
f.startGamepad=()=>startGamepad({router:{currentRoute:{value:{path:'/fan'}}}});
f.nativeAction=async(action,overlay,power=[f.power.gen,f.power.serial,f.power.sequence])=>{
  window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq:++uiSeq,repeat:false,
    provenance:{session:'fan-engine-fixture',keyFeedbackPower:power,...(overlay?{overlaySession:overlay}:{})}}}));
  while(gamepadSerialPending()) await new Promise(requestAnimationFrame);
};
const hidden=ref(false);f.hidePanel=async()=>{hidden.value=true;await nextTick();};
f.provider();bindKeyFeedbackDocument('switch-commit-fixture',readKeyFeedback(f.settings.keyFeedback));
createApp({setup:()=>()=>h('section',{hidden:hidden.value},[h(Page,query.has('compact')?{compact:true}:undefined)])}).mount('#app');`;
const styles = [];
function compile(source, file) {
  const { descriptor, errors } = parse(source, { filename: file });
  assert.deepEqual(errors, []);
  const id = 'data-v-feedback-' + path.basename(file, '.vue');
  for (const style of descriptor.styles) {
    const css = compileStyle({ source: style.content, filename: file, id, scoped: style.scoped });
    assert.deepEqual(css.errors, []);
    styles.push(css.code);
  }
  return { contents: compileScript(descriptor, { id, inlineTemplate: true }).content.replace('export default', 'const view =') + `\nview.__scopeId=${JSON.stringify(id)};export default view;`, loader: 'ts', resolveDir: path.dirname(file) };
}
const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, write: false, bundle: true,
  alias: { '@': path.join(root, 'src') }, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.svg': 'dataurl', '.png': 'dataurl' },
  plugins: [{ name: 'feedback-switch-boundaries', setup(b) {
    b.onResolve({ filter: /.*/ }, a => {
      if (a.importer.endsWith('GestureSummonSettings.vue') && a.path==='@/bridge/uiSettings') return { path: 'gesture-settings', namespace:'fixture' };
      if (a.importer.endsWith('keyFeedback.ts') && a.path === './ipc') return { path: '@/bridge/ipc', namespace: 'fixture' };
      if (a.importer.endsWith('keyFeedback.ts') && a.path === './powerLifecycleState') return { path: 'feedback-power', namespace: 'fixture' };
      if (a.path in mocks || components.has(a.path)) return { path: a.path, namespace: 'fixture' };
    });
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => a.path.endsWith('-rows') ? compile(mocks[a.path], path.join(root, a.path+'.vue')) :
      { contents: mocks[a.path] ?? 'export default {};', resolveDir: root, loader: 'ts' });
    b.onLoad({ filter: /\.vue$/ }, a => compile(fs.readFileSync(a.path, 'utf8'), a.path));
  } }],
});
const js = bundle.outputFiles[0].text;
const server = createServer((request, response) => {
  const script = request.url === '/fixture.js';
  response.setHeader('Content-Type', script ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
  response.end(script ? js : `<!doctype html><style>${styles.join('\n')}</style><div id="app"></div><script src="/fixture.js"></script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const cases = [], errors = [];
let browser;
try {
  browser = await chromium.launch({ headless:true, executablePath:process.env.YMCC_UI_BROWSER_EXE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('switch', { name, exact:true });
  const sounds = () => page.evaluate(() => window.fixture.sounds);
  async function check(name, pageName, run) {
    await page.goto(`http://127.0.0.1:${server.address().port}/?page=${pageName}`);
    await run();
    assert.deepEqual(errors, []);
    cases.push(name);
    console.log('PASS ' + name);
  }
  async function set(fields) { await page.evaluate(v => Object.assign(window.fixture, v), fields); }
  async function waitHeld() { await page.waitForFunction(() => typeof window.fixture.release === 'function'); }
  async function release() { await page.evaluate(() => window.fixture.release()); }
  async function enabled(control) { await page.waitForFunction(name => [...document.querySelectorAll('[role=switch]')].some(e => e.getAttribute('aria-label') === name && !e.disabled), await control.getAttribute('aria-label')); }
  async function expected(cue, overlay) {
    await page.waitForFunction(() => window.fixture.sounds.length > 0);
    assert.deepEqual(await sounds(), [{cue,document:'switch-commit-fixture',power:[7,2,10],...(overlay ? {overlay} : {})}]);
  }
  const steamControls = [['动态壁纸播放','steamDynamicWallpaperEnabled'],['离电关闭','steamWallpaperPauseOnBattery'],
    ['后台下载','steamWallpaperBackgroundDownload'],['手柄模式隐藏鼠标','steamControllerCursorHide'],
    ['自动补全游戏 ID','steamMenuGameIdRepair'],['Steam 插件商店','decky'],['联动固定项','fixed'],['联动自选项','custom']];
  for (const [label,port] of steamControls) {
    await check(label+' waits for acknowledged ON and confirms OFF with gamepad in overlay','steam',async()=>{
      const control=button(label); await set({hold:port}); await control.click(); await waitHeld();
      assert.deepEqual(await sounds(),[]); await release();
      await page.waitForFunction(name=>document.querySelector('[role=switch][aria-label="'+name+'"]')?.getAttribute('aria-checked')==='true',label);
      await expected('ToggleOn');
      await page.evaluate(()=>{window.fixture.sounds=[];window.fixture.hold='';window.fixture.overlay('42');});
      await control.evaluate(el=>window.fixture.fanPress(el,'42')); await expected('ToggleOff','42');
      assert.equal(await control.getAttribute('aria-checked'),'false');
    });
    await check(label+' rejects failed write silently','steam',async()=>{
      const control=button(label); await set({fail:port}); await control.click();
      await page.waitForFunction(()=>document.querySelector('[role=status]')?.textContent.includes('fixture rejected'));
      assert.equal(await control.getAttribute('aria-checked'),'false'); assert.deepEqual(await sounds(),[]);
    });
  }
  await check('A successful Steam reply from the previous overlay does not play','steam',async()=>{
    const control=button('动态壁纸播放'); await page.evaluate(()=>window.fixture.overlay('44'));
    await set({hold:'steamDynamicWallpaperEnabled'}); await control.click(); await waitHeld();
    await page.evaluate(()=>window.fixture.overlay('45')); await release();
    await page.waitForFunction(()=>document.querySelector('[aria-label="动态壁纸播放"]')?.getAttribute('aria-checked')==='true');
    assert.deepEqual(await sounds(),[]);
  });
  await check('Fan startup uses acknowledged sound and rolls back without another cue','fan',async()=>{
    const control=button('开机/休眠唤醒启动风扇'); await set({hold:'settings'}); await control.click(); await waitHeld();
    assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOn');
    await set({hold:'',fail:'settings'}); await control.click();
    await page.locator('.fan-status-banner[title="开机/休眠唤醒启动风扇设置保存失败"]').waitFor();
    assert.equal(await control.getAttribute('aria-checked'),'true'); await expected('ToggleOn');
  });
  await check('Personal video power preference sounds only after confirmed save','settings',async()=>{
    const control=button('离电暂停视频'); await set({hold:'video'}); await control.click(); await waitHeld();
    assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOn');
    await set({hold:'',fail:'video'}); await control.click();
    await page.getByText(/离电暂停视频设置保存失败/).waitFor();
    assert.equal(await control.getAttribute('aria-checked'),'true'); await expected('ToggleOn');
  });
  for (const compact of [false,true]) {
    await check('Gesture summon '+(compact?'compact':'toggle')+' confirms save and rejects failure silently',compact?'gesture&compact=1':'gesture',async()=>{
      const control=compact?page.locator('.gesture-compact-button'):button('手势呼出');
      const checked=compact?'aria-pressed':'aria-checked';
      await set({hold:'gesture'});await control.click();await waitHeld();
      assert.deepEqual(await sounds(),[]);assert.equal(await control.getAttribute(checked),'false');
      await release();await expected('ToggleOn');assert.equal(await control.getAttribute(checked),'true');
      await set({hold:'',fail:'gesture'});await control.click();
      await page.getByRole('alert').waitFor();assert.equal(await control.getAttribute(checked),'true');await expected('ToggleOn');
    });
  }
  await check('Power optimistic value is silent until one successful save', 'power', async () => {
    const control = button('风扇控制'); await set({hold:'settings'}); await control.click(); await waitHeld();
    assert.equal(await control.getAttribute('aria-checked'), 'true'); assert.deepEqual(await sounds(), []);
    await release(); await expected('ToggleOn');
  });
  await check('Power rejected save restores state and remains silent in overlay', 'power', async () => {
    const control = button('风扇控制'); await page.evaluate(()=>window.fixture.overlay('23')); await set({fail:'settings'}); await control.click();
    await page.getByText(/风扇控制开机启动设置失败/).waitFor(); assert.equal(await control.getAttribute('aria-checked'), 'false'); assert.deepEqual(await sounds(), []);
  });
  await check('Power task write confirmation uses the real readback and overlay stamp', 'power', async () => {
    await page.evaluate(()=>window.fixture.overlay('23')); await button('能源之星').click(); await expected('ToggleOn','23');
  });
  await check('Power mismatched readback and unreadable OFF never emit a cue', 'power', async () => {
    const control=button('能源之星'); await set({hold:'task',mismatch:true}); await control.click(); await waitHeld(); await release(); await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'false'); assert.deepEqual(await sounds(),[]);
    await set({hold:null,mismatch:false}); await control.click(); await expected('ToggleOn');
    const reads=await page.evaluate(()=>{const f=window.fixture;f.taskReadFail=true;f.sounds=[];return f.taskReads;});
    await control.click(); await page.getByText(/任务计划状态读取失败/).waitFor();
    assert.equal(await control.getAttribute('aria-checked'),'true'); assert.equal(await page.evaluate(()=>window.fixture.taskReads),reads+1); assert.deepEqual(await sounds(),[]);
  });
  await check('RTSS and monitor play only after their explicit effect returns', 'rtss', async () => {
    const control=button('RTSS'); await page.waitForFunction(()=>document.querySelector('[aria-label=RTSS]')?.getAttribute('aria-checked')==='true');
    await set({hold:'rtss'}); await control.click(); await waitHeld(); assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOff');
    await page.evaluate(()=>{const f=window.fixture; f.sounds=[]; f.overlay('23'); f.hold='monitor'; f.release=null;});
    await button('监控数据').click(); await waitHeld(); assert.deepEqual(await sounds(),[]); await release(); await expected('ToggleOff','23');
  });
  await check('RTSS waiting for a running game is silent until the existing retry succeeds', 'rtss', async () => {
    const control=button('RTSS'); await page.waitForFunction(()=>document.querySelector('[aria-label=RTSS]')?.getAttribute('aria-checked')==='true');
    await set({game:{name:'Fixture game',pid:77}}); await control.click(); await page.getByText('Fixture game',{exact:true}).waitFor();
    assert.deepEqual(await sounds(),[]); assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[]);
    await set({game:null}); await expected('ToggleOff'); assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['rtss']);
  });
  await check('RTSS failure and native hide suppress feedback', 'rtss', async () => {
    const control=button('监控数据'); await set({fail:'monitor'}); await control.click(); await page.getByText(/监控切换失败/).waitFor(); assert.deepEqual(await sounds(),[]);
    await set({fail:null,hold:'monitor'}); await control.click(); await waitHeld(); await page.evaluate(()=>window.fixture.hide()); await release();
    await enabled(control); assert.equal(await control.getAttribute('aria-checked'),'false'); assert.deepEqual(await sounds(),[]);
  });
  await check('Settings predownload accepts published success but not an overlapping call', 'settings', async () => {
    await set({hold:'predownload'}); await button('自动后台预下载').click(); await waitHeld(); assert.deepEqual(await sounds(),[]);
    assert.equal(await page.evaluate(()=>window.fixture.setUpdate(true)),false);
    await release(); await expected('ToggleOn');
  });
  await check('Settings ignores a replaced provider even when replacement already has the requested value', 'settings', async () => {
    await set({hold:'predownload'}); const control=button('自动后台预下载'); await control.click(); await waitHeld();
    await page.evaluate(()=>window.fixture.provider(true)); await enabled(control); await release(); await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.equal(await control.getAttribute('aria-checked'),'true'); assert.deepEqual(await sounds(),[]);
  });
  await check('Settings connected but hidden row can finish saving without playing', 'settings', async () => {
    await set({hold:'floating'}); const control=button('悬浮呼出'); await control.click(); await waitHeld();
    await page.evaluate(()=>window.fixture.hidePanel()); await release();
    await page.waitForFunction(()=>document.querySelector('[aria-label="悬浮呼出"]')?.getAttribute('aria-checked')==='true');
    assert.deepEqual(await sounds(),[]);
  });
  await check('Settings old power receipt remains silent after the next generation', 'settings', async () => {
    await set({hold:'floating'}); const control=button('悬浮呼出'); await control.click(); await waitHeld();
    await set({power:{ready:true,gen:8,serial:3,sequence:15}}); await release(); await enabled(control);
    assert.equal(await control.getAttribute('aria-checked'),'true'); assert.deepEqual(await sounds(),[]);
  });
  const level = name => page.getByRole('button', { name, exact:true });
  async function choose(name, option) {
    await page.getByRole('listbox').waitFor({state:'detached'});
    const control=level(name); await control.click();
    assert.deepEqual(await page.getByRole('option').allTextContents().then(items=>items.map(v=>v.trim())), ['关闭','轻','普通','重']);
    await page.getByRole('option',{name:option,exact:true}).click();
  }
  async function policy(num) { await page.waitForFunction(n=>window.fixture.policies.length===n,num); return page.evaluate(()=>window.fixture.policies.at(-1)); }
  await check('Two menus offer the same three tiers and off, without preview sounds', 'feedback', async () => {
    await level('声音强度').waitFor();
    assert.equal(await page.locator('.key-feedback-settings .dd-trigger').count(),2);
    assert.equal(await page.locator('input[type=range],[role=switch]').count(),0);
    assert.match(await level('声音强度').textContent(),/普通/);
    assert.match(await level('震动强度').textContent(),/关闭/);
    await choose('声音强度','轻'); assert.equal((await policy(1)).volume,70);
    await choose('声音强度','重'); assert.equal((await policy(2)).volume,130);
    await choose('震动强度','重'); assert.deepEqual(await policy(3),{sound:true,volume:130,vibration:true,intensity:2,document:'switch-commit-fixture'});
    // Disabling is published immediately, then persisted; neither message is a playback request.
    await choose('震动强度','关闭'); assert.equal((await policy(5)).vibration,false);
    await choose('声音强度','关闭'); assert.equal((await policy(7)).sound,false);
    assert.deepEqual(await sounds(),[]);
  });
  await check('Legacy custom gain is preserved as normal and zero migrates as off', 'feedback&base=40', async () => {
    assert.match(await level('声音强度').textContent(),/普通/);
    await choose('声音强度','重'); assert.equal((await policy(1)).volume,52);
    await choose('声音强度','普通'); assert.equal((await policy(2)).volume,40);
    await page.goto(`http://127.0.0.1:${server.address().port}/?page=feedback&base=0`);
    assert.match(await level('声音强度').textContent(),/关闭/);
    await choose('声音强度','普通'); assert.equal((await policy(1)).volume,100);
  });
  async function moveCurve(dy, beforeRelease=async()=>{}) {
    const dot=page.locator('.chart-node-hit').nth(1); await dot.scrollIntoViewIfNeeded();
    const r=await dot.boundingBox(); const x=r.x+r.width/2,y=r.y+r.height/2;
    await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x,y+dy,{steps:5});
    await beforeRelease(); await page.mouse.up();
  }
  await check('Fan drag emits once on release, with the same slider direction and overlay scope', 'fan', async () => {
    await page.evaluate(()=>window.fixture.overlay('23'));
    await moveCurve(-30,async()=>assert.deepEqual(await sounds(),[])); await expected('SliderUp','23');
    await page.evaluate(()=>window.fixture.sounds=[]);
    await moveCurve(18,async()=>assert.deepEqual(await sounds(),[])); await expected('SliderDown','23');
  });
  await check('Fan tap and a drag crossing a power epoch stay silent', 'fan', async () => {
    await moveCurve(0); assert.deepEqual(await sounds(),[]);
    await moveCurve(-25,()=>set({power:{ready:true,gen:8,serial:3,sequence:15}}));
    assert.deepEqual(await sounds(),[]);
  });
  await check('Fan gamepad plays the same up/down cues during edits, not on A', 'fan', async () => {
    const dot=page.locator('.chart-node-hit').nth(1);
    await dot.evaluate(el=>window.fixture.fanPress(el));
    assert.deepEqual(await sounds(),[]);
    const move=dy=>dot.evaluate((el,direction)=>window.fixture.gamepadEvent(el,'gp:spatial-edit',{dx:0,dy:direction}),dy);
    await move(-1); await expected('SliderUp');
    await page.evaluate(()=>window.fixture.sounds=[]);
    await move(1); await expected('SliderDown');
    await page.evaluate(()=>window.fixture.sounds=[]);
    await dot.evaluate(el=>window.fixture.fanPress(el));
    assert.deepEqual(await sounds(),[]);
  });
  await check('Fan mouse release at the starting point still cues a changed successor', 'fan', async () => {
    const dot=page.locator('.chart-node-hit').nth(1), successor=page.locator('.chart-node-hit').nth(2);
    await dot.scrollIntoViewIfNeeded();
    const r=await dot.boundingBox(), x=r.x+r.width/2, y=r.y+r.height/2;
    const before=await dot.getAttribute('aria-label'), later=await successor.getAttribute('aria-label');
    await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x,y-150,{steps:5});
    await page.mouse.move(x,y,{steps:5});
    assert.deepEqual(await sounds(),[]);
    await page.mouse.up();
    assert.equal(await dot.getAttribute('aria-label'),before);
    assert.notEqual(await successor.getAttribute('aria-label'),later);
    await expected('SliderUp');
  });
  await check('Fan off-center tap neither edits the curve nor cues', 'fan', async () => {
    const dot=page.locator('.chart-node-hit').nth(1);
    const before=await dot.getAttribute('aria-label');
    await dot.click({position:{x:16,y:6}});
    assert.equal(await dot.getAttribute('aria-label'),before);
    assert.deepEqual(await sounds(),[]);
  });
  for (const overlay of [undefined,'23']) {
    await check('Fan real gamepad engine adjusts before confirm in '+(overlay?'overlay':'ordinary window'), 'fan', async () => {
      await page.evaluate(scope=>{window.fixture.startGamepad();if(scope)window.fixture.overlay(scope);},overlay);
      const action=(name,power)=>page.evaluate(([n,s,p])=>window.fixture.nativeAction(n,s,p),[name,overlay,power]);
      const dot=page.locator('.chart-node-hit').nth(1);
      await dot.focus();
      await action('confirm');
      assert.equal(await dot.getAttribute('aria-pressed'),'true');
      await action('nav-up',[6,1,9]); // stale stamp must not borrow the live edit's power scope
      assert.deepEqual(await sounds(),[]);
      await action('nav-up'); await expected('SliderUp',overlay);
      await page.evaluate(()=>window.fixture.sounds=[]);
      await action('confirm');
      assert.equal(await dot.getAttribute('aria-pressed'),'false');
      assert.deepEqual(await sounds(),[]);
    });
  }
  await check('Feedback dropdowns commit independently via gamepad menu events in overlay', 'feedback&base=40', async () => {
    await page.evaluate(()=>window.fixture.overlay('23'));
    for (const [name, choice, count, selected] of [['声音强度','重',1,52],['震动强度','轻',2,0]]) {
      const control=level(name);
      await control.evaluate(el=>window.fixture.gamepadEvent(el,'gp:dropdown-open',null,'23'));
      const list=page.getByRole('listbox');
      await list.waitFor();
      assert.deepEqual(await list.getByRole('option').allTextContents().then(v=>v.map(s=>s.trim())),['关闭','轻','普通','重']);
      await control.evaluate(el=>window.fixture.gamepadEvent(el,'gp:dropdown-nav',{dir:1},'23'));
      const option=list.getByRole('option',{name:choice,exact:true});
      assert.equal(await option.evaluate(el=>document.activeElement===el),true);
      await option.evaluate(el=>window.fixture.fanPress(el,'23'));
      const current=await policy(count);
      assert.equal(current.volume,52);
      if (count===1) assert.equal(current.vibration,false);
      else { assert.equal(current.vibration,true); assert.equal(current.intensity,selected); }
      assert.match(await control.textContent(),new RegExp(choice));
      await list.waitFor({state:'detached'});
    }
    assert.deepEqual(await sounds(),[]);
  });
  async function touchCurve(type, shift) {
    const dot=page.locator('.chart-node-hit').nth(1);
    await dot.scrollIntoViewIfNeeded();
    const rect=await dot.boundingBox();
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    await page.evaluate(()=>{
      window.fixture.touch=[];
      for (const type of ['pointerdown','pointermove','pointerup','pointercancel']) document.addEventListener(type,e=>{
        window.fixture.touch.push([e.type,e.pointerType,e.isTrusted]);
      },{capture:true});
    });
    const cdp=await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+shift,id:1}]});
      assert.deepEqual(await sounds(),[]);
      await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:[]});
    } finally { await cdp.detach(); }
    const events=await page.evaluate(()=>window.fixture.touch);
    assert.ok(events.some(([t,p,v])=>t==='pointermove'&&p==='touch'&&v));
    assert.deepEqual(events.at(-1),[type==='touchEnd'?'pointerup':'pointercancel','touch',true]);
  }
  await check('Fan trusted touch emits a single slider cue with the overlay stamp at release', 'fan', async () => {
    await page.evaluate(()=>window.fixture.overlay('23'));
    await touchCurve('touchEnd',-38);
    await expected('SliderUp','23');
  });
  await check('Fan trusted touch cancellation never emits a slider cue', 'fan', async () => {
    await touchCurve('touchCancel',-38);
    assert.deepEqual(await sounds(),[]);
  });
  for (const transition of ['power','overlay']) {
    await check('Fan edit from old '+transition+' stays silent, next gamepad edit plays once', 'fan', async () => {
      const dot=page.locator('.chart-node-hit').nth(1);
      await page.evaluate(()=>window.fixture.overlay('23'));
      const press=session=>dot.evaluate((el,scope)=>window.fixture.fanPress(el,scope),session);
      const move=session=>dot.evaluate((el,scope)=>window.fixture.gamepadEvent(el,'gp:spatial-edit',{dx:0,dy:-1},scope),session);
      await press('23'); await move('23');
      await expected('SliderUp','23');
      await page.evaluate(()=>window.fixture.sounds=[]);
      const session=transition==='overlay'?'42':'23';
      const power=transition==='power'?{ready:true,gen:8,serial:3,sequence:15}:{ready:true,gen:7,serial:2,sequence:10};
      if (transition==='power') {
        await set({power:{...power,ready:false}});
        await set({power});
      } else await page.evaluate(s=>window.fixture.overlay(s),session);
      await move(session); await press(session);
      assert.deepEqual(await sounds(),[]);
      await press(session); await move(session); await press(session);
      assert.deepEqual(await sounds(),[{cue:'SliderUp',document:'switch-commit-fixture',power:[power.gen,power.serial,power.sequence],overlay:session}]);
    });
  }
} finally {
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ cases, errors, scope:'Real Vue controls, memory-only service ports, distinct simulated presentation/power epochs; no audio output or hardware writes.' }, null, 2));
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
