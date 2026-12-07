// Real overview, editor, switch components and live-edit queue with inert output ports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
const root=process.cwd(), require=createRequire(path.join(root,'package.json'));
const {build}=require('esbuild'), {parse,compileScript}=require('vue/compiler-sfc');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_monitor-feedback.cjs'))('playwright');
const stubs={
  '@/bridge/monitorOutput':`const f=()=>window.fixture;
    export async function readMonitorOutputPreferences(){return structuredClone(f().saved)}
    export async function readMonitorOutputRuntime(){return {applied:'ymcc',backend:true,ymccAvailable:true}}
    export async function saveMonitorOutputPreferences(value){
      f().saves.push(value);const result=await new Promise(resolve=>f().finishSave=resolve);
      if(!result)throw Error('fixture-save-failed');f().saved=result===true?value:result;return f().saved;
    }
    export const monitorOutputCoordinator={async apply(value){
      f().applies++;const ok=await new Promise(resolve=>f().finishApply=resolve);
      return {ok,phase:'done',applied:ok?(value.enabled?'ymcc':'off'):'unknown',reason:'fixture-apply-failed'};
    }};
    export const onMonitorOutputPreferencesChanged=()=>()=>{};
    export const onMonitorHudAvailability=()=>()=>{};`,
  '@/bridge/monitorHardwareMetadata':`export async function readMonitorCpuName(){return ''}`,
  '@/bridge/performanceSchedule':`const f=()=>window.fixture;
    export async function loadGameCustomConfig(){return {version:1,entries:{},rtss:{},autoMemory:f().autoMemory}}
    export async function setGameCustomAutoMemory(value){
      if(!await new Promise(resolve=>f().finishGameSave=resolve))throw Error('fixture-game-save-failed');
      f().autoMemory=value;
    }
    export const onGameCustomConfigChanged=()=>()=>{};
    export function createGameCustomProfile(){throw Error('unexpected create')}
    export function removeGameCustomProfile(){throw Error('unexpected remove')}
    export function restorePerformanceScheduleIfConfigured(){throw Error('unexpected restore')}`,
  '@/bridge/gameCustomProfileTarget':`export function captureGameCustomProfileTarget(){throw Error('unexpected capture')}`,
  '@/bridge/gamedetect':`export const detectedGameName=()=>'';`,
  '@/bridge/gamePolicyHysteresis':`export const gamePolicyKey=()=>'';`,
  '@/bridge/settingsRepository':`export const getSettingsGeneration=()=>7;`,
  '@/bridge/quickActionLock':`export function tryAcquireQuickAction(){throw Error('unexpected acquire')}`,
  '@/bridge/monitorData':`export const subscribeMonitorSnapshot=()=>()=>{};export const subscribeMonitorTdpState=()=>()=>{};`,
  '@/bridge/monitorGameLogo':`export const subscribeMonitorGameLogo=()=>()=>{};`,
  '@/bridge/yeman':`export async function setRtssZoom(){}`,
  '@/bridge/monitorHudUnderlayImport':`export async function prepareHudUnderlayFile(){}`,
  '@/bridge/monitorHudUnderlayPicker':`export async function pickNativeHudUnderlayFile(){}`,
  '@/bridge/ipc':`export const isNativeRuntime=false;export function emitNativeEvent(name,data){if(name==='keyFeedback.sound')window.fixture.sounds.push(data)}`,
  'fixture-power':`export const getSharedPowerLifecycle=()=>({});export const sharedPowerWriteScope=()=>[7,2,11];`,
  'fixture-child':`export default {template:'<div/>'};`,
};
const baseline=process.env.YMCC_MONITOR_FEEDBACK_BASELINE;
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:`
 import {createApp,h,ref} from 'vue';import Monitor from './src/components/MonitorOutputSettings.vue';
 import GameProfile from './src/components/GameCustomProfilePanel.vue';
 import {normalizeMonitorOutput} from './src/bridge/monitorHudModel';
 import {bindKeyFeedbackDocument,readKeyFeedback,withKeyFeedbackInputPower} from './src/bridge/keyFeedback';
 import {withGamepadActivation} from './src/gamepad/activationEvidence';
 const mounted=ref(true),instance=ref(null);
 const f=window.fixture={saved:normalizeMonitorOutput({enabled:true,output:'ymcc',popupEnabled:true}),sounds:[],saves:[],applies:0,autoMemory:false};
 f.press=el=>withKeyFeedbackInputPower([7,2,11],undefined,()=>withGamepadActivation(el,()=>el.click()));
 f.flush=()=>instance.value.flushEdits();f.unmount=()=>mounted.value=false;
 bindKeyFeedbackDocument('monitor-feedback',readKeyFeedback(undefined));
 createApp({render:()=>mounted.value?(location.search==='?game'?h(GameProfile,{game:null,open:true}):h(Monitor,{overviewOnly:!location.search,previewOnly:true,ref:instance})):null}).mount('#app');`},
 write:false,bundle:true,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},
 define:{'process.env.NODE_ENV':'"production"'},loader:{'.png':'dataurl','.svg':'dataurl'},
 plugins:[{name:'monitor-switch-feedback',setup(b){
   b.onResolve({filter:/.*/},a=>{
     let key=a.path;
     if(a.importer.endsWith('keyFeedback.ts')&&key==='./powerLifecycleState')key='fixture-power';
     else if(a.importer.endsWith('keyFeedback.ts')&&key==='./ipc')key='@/bridge/ipc';
     else if(/\/(MonitorHudPreview|MonitorCrosshair|InlineIcon|AppIcon|OverflowGameName|GameProfileRemoveDialog)\.vue$/.test(key))key='fixture-child';
     if(key in stubs)return {path:key,namespace:'stub'};
   });
   b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'ts'}));
   b.onLoad({filter:/\.vue$/},a=>{
     const src=baseline&&a.path.endsWith('MonitorOutputSettings.vue')?baseline:a.path;
     const {descriptor,errors}=parse(fs.readFileSync(src,'utf8'));assert.deepEqual(errors,[]);
     return {contents:compileScript(descriptor,{id:'monitor-feedback',inlineTemplate:true}).content,loader:'ts'};
   });
 }}],
});
const server=createServer((req,res)=>{
  res.setHeader('Content-Type',req.url==='/test.js'?'text/javascript':'text/html; charset=utf-8');
  res.end(req.url==='/test.js'?bundle.outputFiles[0].text:'<!doctype html><div id="app"></div><script src="/test.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const cases=[],errors=[];
let browser;
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const page=await browser.newPage();page.setDefaultTimeout(4500);page.on('pageerror',e=>errors.push(e.message));
  const sw=name=>page.getByRole('switch',{name,exact:true});
  const held=async port=>page.waitForFunction(port=>typeof window.fixture[port]==='function',port);
  const settle=async (port,value)=>page.evaluate(([port,value])=>{const done=window.fixture[port];delete window.fixture[port];done(value)},[port,value]);
  const sounds=()=>page.evaluate(()=>window.fixture.sounds.map(data=>data.cue));
  const flush=()=>page.evaluate(()=>window.fixture.flush().catch(()=>{}));
  const reset=()=>page.goto(`http://127.0.0.1:${server.address().port}`);
  if(process.argv.includes('--game-profile-only')) {
    await page.goto('http://127.0.0.1:'+server.address().port+'/?game');
    const auto=page.locator('[data-gp-custom-auto-memory]');
    await auto.click(); await held('finishGameSave'); assert.deepEqual(await sounds(),[]);
    await settle('finishGameSave',false); await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-auto-memory]').disabled);
    assert.equal(await auto.getAttribute('aria-pressed'),'false'); assert.deepEqual(await sounds(),[]); cases.push('rejected auto-memory stays silent');
    await auto.evaluate(el=>window.fixture.press(el)); await held('finishGameSave'); assert.deepEqual(await sounds(),[]);
    await settle('finishGameSave',true); await page.waitForFunction(()=>document.querySelector('[data-gp-custom-auto-memory]').getAttribute('aria-pressed')==='true');
    assert.deepEqual(await sounds(),['ToggleOn']); cases.push('gamepad auto-memory cues once after readback');
    await auto.click(); await held('finishGameSave'); await settle('finishGameSave',true);
    await page.waitForFunction(()=>document.querySelector('[data-gp-custom-auto-memory]').getAttribute('aria-pressed')==='false');
    assert.deepEqual(await sounds(),['ToggleOn','ToggleOff']); cases.push('pointer auto-memory OFF cues once after readback');
    await auto.click(); await held('finishGameSave'); await page.evaluate(()=>window.fixture.unmount()); await settle('finishGameSave',true);
    await page.waitForFunction(()=>window.fixture.autoMemory===true && !document.querySelector('[data-gp-custom-auto-memory]'));
    assert.deepEqual(await sounds(),['ToggleOn','ToggleOff']); cases.push('closed game panel drops late cue');
  } else {
  await reset();await sw('弹出提示').click();await held('finishSave');assert.deepEqual(await sounds(),[]);
  await settle('finishSave',false);await flush();assert.deepEqual(await sounds(),[]);cases.push('failed popup save stays silent');
  await reset();await sw('弹出提示').evaluate(el=>window.fixture.press(el));await held('finishSave');assert.deepEqual(await sounds(),[]);
  await settle('finishSave',true);await flush();assert.deepEqual(await sounds(),['ToggleOff']);cases.push('gamepad popup acknowledges settings once');
  await reset();await sw('显示监控').click();await held('finishSave');await settle('finishSave',true);
  await held('finishApply');assert.deepEqual(await sounds(),[]);await settle('finishApply',true);await flush();
  assert.deepEqual(await sounds(),['ToggleOff']);cases.push('display switch waits for output acknowledgement');
  await reset();await sw('显示监控').click();await held('finishSave');await settle('finishSave',true);
  await held('finishApply');await settle('finishApply',false);await flush();assert.deepEqual(await sounds(),[]);cases.push('display output failure stays silent');
  await reset();await sw('弹出提示').click();await held('finishSave');await sw('弹出提示').click();
  await settle('finishSave',true);await held('finishSave');assert.deepEqual(await sounds(),[]);
  await settle('finishSave',true);await flush();assert.deepEqual(await sounds(),['ToggleOn']);cases.push('only latest queued change of the same switch acknowledges');
  await reset();await sw('弹出提示').click();await held('finishSave');await page.evaluate(()=>{window.fixture.heldFlush=window.fixture.flush();window.fixture.unmount()});
  await settle('finishSave',true);await page.evaluate(()=>window.fixture.heldFlush);assert.deepEqual(await sounds(),[]);cases.push('unmounted monitor does not acknowledge old save');
  await page.goto('http://127.0.0.1:'+server.address().port+'/?editor'); await page.locator('[data-settings-section="fields"]').click();
  await page.evaluate(()=>{window.fixture.sounds.length=0});
  const hide=page.getByRole('button',{name:'无数据自动隐藏',exact:true});
  const enabled=(await hide.getAttribute('aria-pressed'))==='true';
  await hide.evaluate(el=>window.fixture.press(el)); await held('finishSave'); assert.deepEqual(await sounds(),[]);
  await settle('finishSave',true); await flush();
  assert.deepEqual(await sounds(),[enabled?'ToggleOff':'ToggleOn']); cases.push('gamepad hide-unavailable cues once after save');
  await hide.click(); await held('finishSave'); await settle('finishSave',false); await flush();
  assert.deepEqual(await sounds(),[enabled?'ToggleOff':'ToggleOn']); cases.push('rejected hide-unavailable save stays silent');
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify({cases,errors}));
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
