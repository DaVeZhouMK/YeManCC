// Real controller, gyro and preview views. Storage/IPC are in-memory only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const req=createRequire(path.join(root,'package.json'));
// Compact channels expose the value through their tooltip and accessible label.
async function channelValue(channel){
  const {name,title,label}=await channel.evaluate(button=>({
    name:button.querySelector('.channel-name')?.textContent,title:button.title,label:button.getAttribute('aria-label'),
  }));
  const split=title.indexOf(' · ');
  assert(name && split>0,'channel name and status are required');
  const value=title.slice(0,split);
  assert.equal(label,name+'：'+value+'，'+title.slice(split+3));
  return value;
}
const {build}=req('esbuild'),{parse,compileScript,compileStyle}=req('vue/compiler-sfc');
import {fixtureBrowserExecutable,resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(root,'../../../Temp/YMCC-StaticBlockedUI-Dependencies/node_modules');
const channelPowerOnly=process.argv.includes('--channel-power-only');
const legionArtworkOnly=process.argv.includes('--legion-artwork-only');
const outputArgs=process.argv.slice(2).filter(arg=>!['--channel-power-only','--gyro-wake-only','--legion-artwork-only'].includes(arg));let positionalOut,explicitOut;
let powerPreviewOnly=false,gyroStatusOnly=false;
const gyroWakeOnly=process.argv.includes('--gyro-wake-only');
for(let i=0;i<outputArgs.length;i++){const arg=outputArgs[i];if(arg==='--out'||arg==='--output'){assert(outputArgs[i+1],'output directory is required');explicitOut=outputArgs[++i]}else if(arg==='--power-preview-only'){assert(!powerPreviewOnly,'duplicate preview selection');powerPreviewOnly=true}else if(arg==='--gyro-status-only'){assert(!gyroStatusOnly,'duplicate gyro status selection');gyroStatusOnly=true}else{assert(!arg.startsWith('--'),'unknown option: '+arg);assert(!positionalOut,'only one positional output directory is accepted');positionalOut=arg}}
assert([powerPreviewOnly,gyroStatusOnly,channelPowerOnly,legionArtworkOnly].filter(Boolean).length<=1,'select only one isolated scenario');
assert(!gyroWakeOnly||!(powerPreviewOnly||gyroStatusOnly||channelPowerOnly||legionArtworkOnly),'gyro wake is a separate scenario');
gyroStatusOnly ||= gyroWakeOnly;
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
assert(path.isAbsolute(runtime),'Expected absolute workspace browser module directory');
resolveHwinfoInput(path.join(runtime,'playwright/package.json'));
const loadBrowser=createRequire(path.join(runtime,'_controller-display-test.cjs'));
const driver=resolveHwinfoInput(loadBrowser.resolve('playwright'));
const executablePath=fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE);
const requested=explicitOut || positionalOut || process.env.YMCC_UI_BROWSER_OUT;
if(requested)await withBrowserFixtureOutput(requested,run);
else await withHwinfoFixtureOutput(null,'browser',async dir=>{
  const keys=['TMP','TEMP','TMPDIR','ESBUILD_TEMP_DIR','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CHROME_CRASHPAD_DATABASE_PATH'];
  const prior=keys.map(key=>process.env[key]);
  try{
    for(const key of keys)process.env[key]=dir;
    await run(dir.split(path.sep).join('/'));
    const leftovers=fs.readdirSync(dir).filter(name=>name==='sources'||/\.(png|json)$/i.test(name));
    assert.deepEqual(leftovers,[],'scratch must not materialize source snapshots, PNGs or reports');
  }finally{
    keys.forEach((key,i)=>{if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i];});
  }
},{logCleanup:console.error});
async function run(out){
const {chromium}=loadBrowser(driver);
assert(!fs.existsSync(path.join(out,'results.json'))&&!fs.existsSync(path.join(out,'source-bindings.json')),'choose a fresh output directory; prior run evidence is retained');
const styles=[],cases=[],errors=[],screenshots=[],screenshotStates=[],environmentStates=[];
// Bind the exact product bytes bundled in this run; parallel edits fail this run.
const sources=new Map();
// Scratch runs still render and validate each PNG, but keep no screenshot copies.
let rendered=0;
async function capture(page,filename,fullPage=false){
  const png=await page.screenshot({type:'png',animations:'disabled',fullPage});
  assert(png.length>24 && png.readUInt32BE(0)===0x89504e47 && png.readUInt32BE(16)>0 && png.readUInt32BE(20)>0,'invalid preview screenshot');
  rendered++;
  if(requested){
    fs.writeFileSync(filename,png,{flag:'wx'});
    screenshots.push(filename);
  }
}
function source(filename){
  const data=fs.readFileSync(filename),sha256=createHash('sha256').update(data).digest('hex');
  const relative=path.relative(root,filename).replaceAll('\\','/');
  const prior=sources.get(relative);assert(!prior||prior.sha256===sha256,'source changed while bundling: '+relative);
  if(!prior){
    sources.set(relative,{path:relative,sha256});
    if(!requested)return data;
    const copy=path.join(out,'sources',relative);fs.mkdirSync(path.dirname(copy),{recursive:true});fs.writeFileSync(copy,data)}
  return data;
}
source(fileURLToPath(import.meta.url));
let browser,browserServer,server,passed=false,failure=null,browserPid=null,httpPort=null,observations=null;
try{
const mocks={
  // Current views use GameInputEditor. This seam models only the base-settings
  // editor; the actual normalizeSettings/evaluateInputCasWrite remain below.
  '@/bridge/gameInputEditor':`import {loadSettings,compareAndSwapInputSettings} from '@/bridge/settingsRepository';export async function readGameInputEditor(){return {input:(await loadSettings()).input,target:{exe:'',pid:0,processCreated:'',generation:1},ownerEpoch:1,gameName:''}};export async function saveGameInputEditor(editor,patch,isCurrent=()=>true){if(!isCurrent())throw Error('stale editor');return compareAndSwapInputSettings(editor.input.revision,patch)};export function onGameInputEditorChanged(cb){const listeners=window.__fixture.editorListeners;listeners.add(cb);return ()=>listeners.delete(cb)}`,
  '@/bridge/ipc':`export function setGyroTelemetryInterest(){};export const isNativeRuntime=true;export function getLastGamepadState(){return window.__fixture.lastGamepadState};export function on(name,cb){const f=window.__fixture;const list=f.events[name]??=new Set();list.add(cb);return ()=>list.delete(cb)};export async function invoke(method,args){const f=window.__fixture;f.requests.push(method);f.ipcCalls.push({method,args:structuredClone(args??{})});if(method==='gyro.windowsSensors.get')return {contextStableAtCheck:true,selectedAtQuery:{gyro:{present:true}}};if(method==='oem.keys.get')return {familyId:'msi-claw',supported:true,keys:[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:true},{keyId:'m2',label:'M2',backIndex:2,captureImplemented:true}]};if(method==='screenTouchpads.get'){const state=f.touchpads[args?.persona??'steamdeck'];if(!state)throw Error('unknown fixture touchpad persona');return structuredClone(state)}if(method==='screenTouchpads.set'){f.apiCalls.push('screenTouchpads.set');throw Error('touchpad writes outside display fixture')}if(method==='input.shortcutRuntime.get')return f.shortcut??{active:false};if(method==='input.shortcutRuntime.clear'){f.shortcut={active:false};window.__emit('input.shortcutRuntime',f.shortcut)}return {ok:true}}`,
  '@/bridge/settingsRepository':`import {evaluateInputCasWrite} from ${JSON.stringify(path.join(root,'src/bridge/settingsRepository.ts'))};export {mergeSettings,VirtualStartProtectionActive} from ${JSON.stringify(path.join(root,'src/bridge/settingsRepository.ts'))};const clone=v=>JSON.parse(JSON.stringify(v));export function onInputSettingsChanged(cb){const listeners=window.__fixture.settingsListeners;listeners.add(cb);return ()=>listeners.delete(cb)};export async function loadSettings(){return clone(window.__fixture.settings)};export async function compareAndSwapInputSettings(revision,patch){const f=window.__fixture;const detached=clone(patch);f.writes.push(detached);const r=evaluateInputCasWrite(f.settings.input,revision,detached,true);if(r.ok){f.settings.input=clone(r.value);queueMicrotask(()=>{for(const cb of f.settingsListeners)cb()})}return r}`,
  // Profile deletion/performance restoration is outside this display fixture.
  // Keep this IO boundary inert; accidental actions are recorded and fail.
  '@/bridge/performanceSchedule':`export function allowsGameCustomAutoMemory(){window.__fixture.apiCalls.push('profile.autoMemory');throw Error('profile auto memory outside display fixture')};export async function loadGameCustomConfig(){return {entries:{},rtss:{}}};export async function removeGameCustomProfile(){window.__fixture.apiCalls.push('profile.remove');throw Error('profile removal outside display fixture')};export async function restorePerformanceScheduleIfConfigured(){window.__fixture.apiCalls.push('performance.restore');throw Error('performance restore outside display fixture')}`,
  '@/bridge/gameInputOverride':`export function getGameInputOverrideState(){return {locked:false,identity:''}};export function subscribeGameInputOverrideState(cb){cb(getGameInputOverrideState());return ()=>{}}`,
  '@/bridge/api':`export const fs={},settingsStore={},shell={open:async()=>{window.__fixture.apiCalls.push('shell.open')}},windowApi={controllerEditorWidth:async(owner,on,scale,permit)=>{window.__fixture.apiCalls.push({method:'window.controllerEditorWidth',owner,on,scale:scale??null,current:permit?.current()??null});
    if(on&&window.__fixture.holdNextWidth){
      window.__fixture.holdNextWidth=false;
      await new Promise(resolve=>{window.__fixture.finishWidth=resolve});
    }
    return {ok:true}}}`,
  '@/bridge/gameproc':`export async function closeJoyxoffIfRunning(){};export async function getGameInputRedistState(){return {mouseInterfaceAvailable:true}}`,
  // Bundle the real focus and viewport helpers used by Dropdown.
  '@/components/SteamDeckMouseSensitivity.vue':`export default {render(){return null}}`,
  ...(!legionArtworkOnly?{'@/components/ControllerShortcutsCard.vue':`export default {render(){return null}}`}:{
    '@/components/MouseModeSettings.vue':`export default {render(){return null}}`,
    '@/components/DesktopMouseProfile.vue':`export default {render(){return null}}`,
    '@/bridge/yeman':`import {invoke} from '@/bridge/ipc';import {normalizeOemKeysSnapshot} from '@/bridge/controllerShortcutRules';
      export async function oemKeysGet(){return normalizeOemKeysSnapshot(await invoke('oem.keys.get',{}))}
      export async function summonGet(){throw Error('use in-memory shortcut defaults')}
      export async function syncSummonShortcutRules(){window.__fixture.apiCalls.push('summon.sync');throw Error('unexpected shortcut write')}`,
  }),
  '@/components/ControllerFeedbackCapabilitiesCard.vue':`export default {render(){return null}}`,
  '@/views/ControllerShortcutEditorView.vue':`export default {render(){return null}}`,
};
if(legionArtworkOnly){
  mocks['@/bridge/gameproc']+='\nexport async function setMouseBackend(){window.__fixture.apiCalls.push("mouse.backend");throw Error("unexpected mouse backend write")}';
  mocks['@/bridge/settingsRepository']+='\nexport function getSettingsRecoveryState(){return null}';
}
mocks['@/bridge/ipc']+='\nexport class IpcTimeoutError extends Error {}';
mocks['@/bridge/ipc'] += `
export function emitNativeEvent(name) {
  window.__fixture.apiCalls.push('event:' + name);
  throw new Error('Unexpected native event in controller display fixture: ' + name);
}`;
mocks['@/bridge/ipc']=mocks['@/bridge/ipc'].replace("if(method==='gyro.windowsSensors.get')", "if(method==='power.lifecycle')return structuredClone(f.power);"+(channelPowerOnly?'':"if(method==='oem.keys.status')return {schemaVersion:1,deviceClass:'handheld',familyId:'msi-claw',supported:true,keys:[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:true},{keyId:'m2',label:'M2',backIndex:2,captureImplemented:true}],runtime:{keyboardActive:true}};")+"if(method==='gyro.windowsSensors.get')");
if(channelPowerOnly)mocks['@/bridge/ipc']=mocks['@/bridge/ipc'].replace('invoke(method,args)', 'invoke(method,args,options)').replace("if(method==='oem.keys.get')", "if(method==='oem.keys.status')return new Promise((resolve,reject)=>f.channelReads.push({resolve,reject,signal:options?.signal}));if(method==='input.shortcutRuntime.get')return new Promise((resolve,reject)=>f.shortcutReads.push({resolve,reject,signal:options?.signal}));if(method==='oem.keys.get')");
const result=await build({metafile:true,loader:{'.png':'dataurl','.svg':'dataurl'},stdin:{resolveDir:root,loader:'ts',contents:`
import {DEFAULT_GAMEPAD_REDIST_DIRECTORY,HIDHIDE_INSTALLER_NAME} from './src/bridge/hidHideSetupPrompt.ts';import {createApp,nextTick} from 'vue';import {screenTouchpadDefaults} from './src/bridge/screenTouchpads.ts';import Preview from './src/components/GamepadVisualizer.vue';import {normalizeSettings} from './src/bridge/settingsRepository.ts';
${powerPreviewOnly ? 'const Controller=Preview,Gyro=Preview;' : `import Controller from './src/views/ButtonMappingView.vue';import Gyro from './src/views/GyroMotionView.vue';`}
${!powerPreviewOnly&&!gyroStatusOnly&&!channelPowerOnly?`import Pads from './src/components/ScreenTouchpadsSettings.vue';
window.__mountPads=persona=>{const host=document.createElement('section');host.id='touchpad-fixture';document.body.append(host);const pads=createApp(Pads,{persona,steamDeckEnabled:persona==='steamdeck',ps5Enabled:persona==='dualsense-edge'});pads.mount(host);window.__unmountPads=()=>{pads.unmount();host.remove()}};`:''}
import {getUiVisibilityState,startUiPowerReconciliation} from './src/bridge/uiLifecycle.ts';
window.__uiVisibility=getUiVisibilityState;
import {getSharedPowerLifecycle,onSharedPowerLifecycle,requestSharedPowerLifecycleReconcile} from './src/bridge/powerLifecycleState.ts';
${channelPowerOnly?`import {useInputShortcutRuntime} from './src/bridge/inputShortcutRuntimeState.ts';
window.__confirmRuntimePower=()=>new Promise(resolve=>{const off=onSharedPowerLifecycle(()=>{},{onReadyRecheck:()=>{off();resolve()}});requestSharedPowerLifecycleReconcile('fixture-runtime-recheck')});
window.__retainRuntimePower=()=>onSharedPowerLifecycle(()=>{});
window.__startRuntimeProbe=()=>{const f=window.__fixture;const node=document.createElement('div');const app=createApp({setup(){const state=useInputShortcutRuntime();f.runtimeValue=()=>state.value;return ()=>null}});app.mount(node);f.stopRuntimeProbe=()=>app.unmount()};`:''}
import {spatialNavigationTarget} from './src/gamepad/spatial.ts';
window.__statusDirection=(base,dx,dy)=>{const current=document.querySelector(base);const controls=[...document.querySelectorAll('.gyro-integrated-page [data-gp-row]')].filter(n=>!n.disabled&&n.getClientRects().length);return spatialNavigationTarget(controls,current,{dx,dy})};
const initial=normalizeSettings({input:{outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true},gyroMotion:{enabled:true,preset:'custom',outputStick:'right',outputMode:'virtual-stick',motionMode:'on',virtualPadLink:true}}});
window.__fixture={settings:initial,events:{},writes:[],requests:[],ipcCalls:[],apiCalls:[],touchpads:Object.fromEntries(['disabled','steamdeck','dualsense-edge','elite'].map(persona=>[persona,{...screenTouchpadDefaults(persona),persona,ok:true,available:true,steamDeckAvailable:false,ps5Available:false,visible:false,reason:'isolated-display-fixture'}])),shortcut:null,lastGamepadState:null,settingsListeners:new Set(),editorListeners:new Set(),power:{generation:1,phase:'ready',known:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,suspendSerial:7,inputReady:false,hardwareWritesAllowed:true}};window.__emit=(name,data)=>{if(name==='gamepad.state')window.__fixture.lastGamepadState=data;for(const cb of window.__fixture.events[name]??[])cb(data)};window.__normalize=normalizeSettings;window.__tick=nextTick;window.__environmentInstallerDefaults={directory:DEFAULT_GAMEPAD_REDIST_DIRECTORY,name:HIDHIDE_INSTALLER_NAME};
 window.__gyroPower=getSharedPowerLifecycle;
 let app;window.__mount=(mode,persona='elite')=>{app?.unmount();app=createApp(mode==='controller'?Controller:mode==='gyro'?Gyro:Preview,mode==='preview'?{persona,settings:{enabled:false},showTestMode:false}:{});app.mount('#app')};
 ${powerPreviewOnly||channelPowerOnly ? `window.__fixture.power={generation:1,phase:'ready',known:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,suspendSerial:7,inputReady:false,hardwareWritesAllowed:true};
 window.__fixture.channelReads=[];window.__fixture.shortcutReads=[];
 const stopReentry=onSharedPowerLifecycle(power=>{
  const f=window.__fixture;
  if(!f.reenterReady||power.phase!=='resuming')return;
  f.reenterReady=false;f.reentryRevision=power.admissionRevision;
  f.power={...f.power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:f.power.publicationRevision+1};
  window.__emit('power.lifecycleChanged',f.power);
 });
 const ui=startUiPowerReconciliation();window.__stopPreview=()=>{app.unmount();ui.stop();stopReentry();};window.__mount(${JSON.stringify(channelPowerOnly?'controller':'preview')});` : `${gyroStatusOnly&&!gyroWakeOnly?'onSharedPowerLifecycle(()=>{});':''}window.__mount('controller');`}
`},bundle:true,write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'controller-display-fixture',setup(b){
  b.onResolve({filter:/.*/},args=>{
    if(args.path in mocks)return {path:args.path,namespace:'fixture'};
    // Pure helpers import IPC/API relatively; route those imports to the same
    // isolated boundary rather than bundling a second, real bridge instance.
    if(args.path.startsWith('.')&&path.isAbsolute(args.importer)){
      const target=path.resolve(path.dirname(args.importer),args.path).replace(/\.ts$/,'');
      for(const name of ['ipc','api','gameInputEditor','gameInputOverride','performanceSchedule'])if(target===path.join(root,'src/bridge',name))return {path:'@/bridge/'+name,namespace:'fixture'};
    }
  });
  b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
  b.onLoad({filter:/\.(?:ts|tsx|json)$/},args=>{if(args.path.startsWith(path.join(root,'src')+path.sep)||args.path===path.join(root,'native','monitor_gamepad_legion_go_s.json'))return {contents:source(args.path).toString('utf8'),loader:path.extname(args.path).slice(1),resolveDir:path.dirname(args.path)}});
   b.onLoad({filter:/\.svg$/},args=>{if(args.path.startsWith(path.join(root,'src')+path.sep))return {contents:source(args.path),loader:'dataurl'}});
  b.onLoad({filter:/\.vue$/},args=>{
    const {descriptor,errors}=parse(source(args.path).toString('utf8'),{filename:args.path});assert.deepEqual(errors,[]);
    const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8);
    const compiled=compileScript(descriptor,{id,inlineTemplate:true});
    for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.deepEqual(css.errors,[]);styles.push(css.code)}
    return {contents:compiled.content.replace('export default','const _component =')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)};
  });
}}]});
const js=result.outputFiles[0].text;
const css=source(path.join(root,'src/styles/tokens.css')).toString('utf8')+'\n'+(gyroStatusOnly?source(path.join(root,'src/styles/integratedConsole.css')).toString('utf8')+'\n':'')+styles.join('\n');
const html='<!doctype html><meta charset="utf-8"><title>Controller display validation</title><style>'+css+'\nbody{margin:0;background:var(--bg-solid);color:var(--text);font-family:system-ui}#app{padding:24px;max-width:800px;margin:auto}</style><main id="app"></main><script src="/fixture.js"></script>';
server=createServer((request,response)=>{
  if(request.url.startsWith('/gamepad-base.png')){response.setHeader('Content-Type','image/png');response.end(source(path.join(root,'public/gamepad-base.png')));return}
  response.setHeader('Content-Type',request.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');response.end(request.url==='/fixture.js'?js:html);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
httpPort=server.address().port;
  browserServer=await chromium.launchServer({headless:true,executablePath});
  browserPid=browserServer.process().pid;browser=await chromium.connect(browserServer.wsEndpoint());
  const page=await browser.newPage({viewport:{width:1120,height:900}});page.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+httpPort;
  await page.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||url.startsWith('data:'))return route.continue();errors.push('external request blocked: '+url);return route.abort()});
  await page.goto(origin);
  if(legionArtworkOnly){
    const preview=page.locator('.controller-preview-host .device-diagram');
    const selected=page.locator('.persona-btn.active');
    const awaitArtwork=async(artwork)=>{
      await preview.and(page.locator(`[data-diagram-persona="${artwork}"]`)).waitFor({timeout:5000});
      assert.equal(await preview.count(),1);
    };
    await awaitArtwork('steamdeck');
    const writes=await page.evaluate(()=>window.__fixture.writes.length);
    const mountSaved=async(persona,enabled)=>page.evaluate(({persona,enabled})=>{
      const f=window.__fixture;
      f.lastGamepadState=null;f.shortcut=null;
      f.settings=window.__normalize({input:{outputTarget:{persona,buttonMappingEnabled:enabled}}});
      window.__mount('controller');
    },{persona,enabled});
    const publishArtworkReady=()=>page.evaluate(async()=>{
      const f=window.__fixture;
      f.power={...f.power,publicationRevision:f.power.publicationRevision+1};
      window.__emit('power.lifecycleChanged',f.power);
      await window.__tick();
    });
    await mountSaved('disabled',false);
    await publishArtworkReady();
    await page.getByRole('button',{name:'关闭虚拟手柄',exact:true}).and(selected).waitFor();
    await awaitArtwork('legion-go-s');
    const vector=preview.locator('.device-vector');
    const legion=JSON.parse(source(path.join(root,'native/monitor_gamepad_legion_go_s.json')));
    assert.equal(await vector.getAttribute('viewBox'),`0 0 ${legion.width} ${legion.height}`);
    assert.deepEqual(await vector.locator('[data-fill-for]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-fill-for'))),legion.nodes.filter(n=>n.fillFor).map(n=>n.fillFor.join(' ')));
    assert.deepEqual(await preview.locator('.device-key[data-back-index]').evaluateAll(nodes=>nodes.map(n=>n.dataset.backIndex)),['1','2','3','4']);
    assert.equal(await preview.locator('.device-key[data-control="guide"], .device-key[data-control="touchpad"]').count(),0);
    cases.push('saved OFF uses the approved Go S contours and four in-screen rear positions only on the controller page');
    const beforeSubscriptions=await page.evaluate(()=>window.__fixture.events['gamepad.state']?.size??0);
    const send=async (buttons,axes,oem=[],connected=true)=>page.evaluate(({buttons,axes,oem,connected})=>{
      const p=window.__fixture.power;
      window.__emit('gamepad.state',{connected,buttons,axes,oemPressedKeys:oem,inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence]});
    },{buttons,axes,oem,connected});
    const nativeRear=preview.locator('.device-key[data-oem-key="m1"]');
    await nativeRear.waitFor({state:'attached'});
    const stickTransforms=()=>vector.locator('[data-stick]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('transform')));
    const neutral=await stickTransforms();
    await send(Array.from({length:16},()=>true),[.75,.5,-.5,-1],['m1']);
    await nativeRear.and(page.locator('.live')).waitFor({state:'attached',timeout:3000});
    const standard=preview.locator('.device-key[data-button-index]');
    assert.deepEqual((await standard.evaluateAll(nodes=>nodes.filter(n=>n.classList.contains('live')).map(n=>+n.dataset.buttonIndex))).sort((a,b)=>a-b),Array.from({length:16},(_,i)=>i));
    assert.equal(await vector.locator('[data-fill-live="true"]').count(),17);
    assert.deepEqual(await stickTransforms(),['translate(24 -16)','translate(-16 32)']);
    for(const [width,height] of [[1024,600],[1280,800]]){
      await page.setViewportSize({width,height});
      const box=await vector.boundingBox();assert(box&&box.width>100&&Math.abs(box.width/box.height-legion.width/legion.height)<.01);
      const shot=path.join(out,`legion-go-s-controller-${width}x${height}.png`);
      await capture(page,shot);
    }
    await send([],[],[],false);
    await preview.locator('.live').first().waitFor({state:'detached'});
    assert.deepEqual(await stickTransforms(),neutral);
    assert.equal(await page.evaluate(()=>window.__fixture.events['gamepad.state']?.size??0),beforeSubscriptions);
    cases.push('existing input feed paints all 16 standard presses, both axes and observed OEM rear press; disconnect clears everything');
    const allHeld=Array(16).fill(true);
    await send(allHeld,[1,1,-1,-1],['m1']);
    await nativeRear.and(page.locator('.live')).waitFor({state:'attached',timeout:3000});
    assert.equal(await vector.locator('[data-fill-live="true"]').count(),17);
    await send(allHeld,[1,1,-1,-1],['m1'],false);
    await preview.locator('.live').first().waitFor({state:'detached',timeout:3000});
    assert.equal(await vector.locator('[data-fill-live="true"]').count(),0);
    assert.deepEqual(await stickTransforms(),neutral);
    cases.push('Go S disconnect ignores residual OEM, all standard buttons and both stick samples');
    const runtime=async (persona,virtualEnabled)=>page.evaluate(({persona,virtualEnabled})=>{
      const f=window.__fixture;
      f.shortcut={active:true,persona,virtualEnabled,gyroEnabled:false};
      window.__emit('input.shortcutRuntime',f.shortcut);
    },{persona,virtualEnabled});
    await runtime('elite',true);await awaitArtwork('xbox');
    await page.getByRole('button',{name:'Xbox',exact:true}).and(selected).waitFor();
    await runtime('elite',false);await awaitArtwork('xbox');
    await runtime('disabled',false);await awaitArtwork('legion-go-s');
    const saved=await page.evaluate(()=>window.__fixture.settings.input.outputTarget);
    assert.equal(saved.persona,'disabled');assert.equal(saved.buttonMappingEnabled,false);
    assert.equal(await page.evaluate(()=>window.__fixture.writes.length),writes);
    await mountSaved('elite',true);await awaitArtwork('xbox');
    await publishArtworkReady();
    await send([true],[1,0,0,0]);
    await preview.locator('.device-key[data-control="a"].live').waitFor({state:'attached'});
    const offButton=page.getByRole('button',{name:'关闭虚拟手柄',exact:true});
    await offButton.click();
    await offButton.and(selected).waitFor();
    await awaitArtwork('legion-go-s');
    const committed=await page.evaluate(()=>({target:window.__fixture.settings.input.outputTarget,writes:window.__fixture.writes.length}));
    assert.equal(committed.target.persona,'disabled');
    assert.equal(committed.target.buttonMappingEnabled,false);
    assert.equal(committed.writes,writes+1);
    cases.push('actual Close Virtual Controller click commits only the existing disabled target and selects Go S');
    await page.evaluate(()=>window.__mount('preview','disabled'));
    await page.locator('.device-diagram[data-diagram-persona="xbox"]').waitFor();
    assert.equal(await page.locator('.device-diagram[data-diagram-persona="legion-go-s"]').count(),0);
    cases.push('Xbox (including temporarily inactive output) and generic disabled previews keep Xbox artwork without writing settings');
  }else if(channelPowerOnly){
    const back=page.locator('[data-feature="back"]');
    const waitBackValue=async value=>{
      await page.waitForFunction(expected=>document.querySelector('[data-feature="back"]')?.title.startsWith(expected+' · '),value);
      assert.equal(await channelValue(back),value);
    };
    const readCount=()=>page.evaluate(()=>window.__fixture.channelReads.length);
    const waitRead=n=>page.waitForFunction(n=>window.__fixture.channelReads.length===n,n,{timeout:2000});
    const publish=(phase,serial)=>page.evaluate(({phase,serial})=>{
      const f=window.__fixture;
      f.power={...f.power,phase,suspendSerial:serial,publicationRevision:f.power.publicationRevision+1,
        observedNotificationSequence:f.power.observedNotificationSequence+1,notificationPending:phase!=='ready',hardwareWritesAllowed:phase==='ready'};
      window.__emit('power.lifecycleChanged',f.power);
    },{phase,serial});
    const answer=(index,deviceClass,implemented=true)=>page.evaluate(async({index,deviceClass,implemented})=>{
      window.__fixture.channelReads[index].resolve({schemaVersion:1,deviceClass,familyId:'msi-claw',supported:true,
        keys:[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:implemented}],runtime:{keyboardActive:true}});
      await window.__tick();
    },{index,deviceClass,implemented});
    const initialScope=await page.evaluate(()=>{
      const p=window.__fixture.power;
      return [p.generation,p.suspendSerial,p.observedNotificationSequence];
    });
    const press=(scope,publicationOffset)=>page.evaluate(async ({scope,publicationOffset})=>{
      const p=window.__fixture.power;
      window.__emit('gamepad.state',{oemPressedKeys:['m1'],inputReceiptPowerScope:scope??[p.generation,p.suspendSerial,p.observedNotificationSequence],
        inputReceiptPowerPublicationRevision:publicationOffset===undefined?undefined:p.publicationRevision+publicationOffset});
      await window.__tick();
    },{scope,publicationOffset});
    await waitRead(1);await answer(0,'old');await press();
    const shortcutCount=()=>page.evaluate(()=>window.__fixture.shortcutReads.length);
    await page.waitForFunction(()=>window.__fixture.shortcutReads.length>0);
    const oldShortcutCount=await shortcutCount();
    await waitBackValue('已收到 1/1');
    await back.click();await waitRead(2);
    await publish('suspended',8);await press();
    assert(await page.evaluate(()=>window.__fixture.shortcutReads.every(read=>read.signal?.aborted)), 'suspend must release old shortcut status waits');
    assert.equal(await channelValue(back),'待确认','old OEM observations must be retired on public suspend');
    assert(await page.evaluate(()=>window.__fixture.channelReads[1].signal?.aborted),'old OEM IPC wait must release before its reply');
    await publish('ready',8);await waitRead(3);
    assert.equal(await shortcutCount(),oldShortcutCount+1,'Ready replaces the shortcut observation without waiting for the old reply');
    await publish('ready',9);await waitRead(4);
    assert.equal(await shortcutCount(),oldShortcutCount+2,'coalesced Ready replaces the preceding shortcut observation');
    await page.evaluate(async()=>{
      const reads=window.__fixture.shortcutReads;
      reads.at(-1).resolve({active:true,persona:'disabled',virtualEnabled:false,gyroEnabled:false});
      await window.__tick();
      for(const read of reads.slice(0,-1))read.resolve({active:true,persona:'elite',virtualEnabled:true,gyroEnabled:false});
      await window.__tick();
    });
    assert.match(await page.locator('.controller-page-title').textContent(),/手柄控制/,'old status cannot roll back the displayed current mode');
    assert(await page.evaluate(()=>window.__fixture.channelReads[2].signal?.aborted),'coalesced Ready must retire the preceding read');
    await answer(3,'current');await answer(1,'old',false);await answer(2,'prior-wake',false);
    await waitBackValue('待按键确认');
    await press(initialScope);
    assert.equal(await channelValue(back),'待按键确认','old OEM input scope cannot confirm the current button');
    await press(undefined,-1);
    assert.equal(await channelValue(back),'待按键确认','old publication in the current scope cannot confirm OEM input');
    await press(undefined,1);
    assert.equal(await channelValue(back),'待按键确认','future publication cannot confirm OEM input before admission');
    await press(undefined,0);await waitBackValue('已收到 1/1');
    cases.push('OEM samples require the matching Ready publication within the current scope');
    cases.push('Visible OEM state retires held reads and observations on suspend and coalesced Ready, then accepts the current sample');
    await page.evaluate(async()=>{const f=window.__fixture;window.__emit('power.lifecycleChanged',f.power);await window.__tick()});
    assert.equal(await readCount(),4,'duplicate Ready grants no further refresh');
    assert.equal(await shortcutCount(),oldShortcutCount+2,'duplicate Ready grants no shortcut refresh');
    await page.evaluate(()=>{for(const cb of window.__fixture.settingsListeners)cb();window.__emit('input.shortcutRuntime',{});});await waitRead(5);
    await page.waitForFunction(n=>window.__fixture.shortcutReads.length===n,oldShortcutCount+3);
    await page.evaluate(async()=>{
      const read=window.__fixture.shortcutReads.at(-1);
      window.__emit('input.shortcutRuntime',{active:true,persona:'elite',virtualEnabled:true});
      read.resolve({active:true,persona:'elite',virtualEnabled:true,gyroEnabled:false});
      await window.__tick();
    });
    assert.match(await page.locator('.controller-page-title').textContent(),/SteamDeck/,'unstamped runtime event cannot publish the rejected Xbox mode');
    assert.equal(await shortcutCount(),oldShortcutCount+4,'runtime hint starts one fresh read');
    assert(await page.evaluate(()=>window.__fixture.shortcutReads.at(-2).signal?.aborted),'runtime hint retires the pending read');
    await page.evaluate(async()=>{window.__fixture.shortcutReads.at(-1).resolve({active:false,persona:'disabled',virtualEnabled:false,gyroEnabled:false});await window.__tick()});
    assert.match(await page.locator('.controller-page-title').textContent(),/SteamDeck/,'only the fresh read can publish the new mode');
    await page.evaluate(()=>{for(const cb of window.__fixture.settingsListeners)cb();window.__emit('input.shortcutRuntime',{});});await waitRead(6);
    const beforeReentry=await shortcutCount();
    const retired=await page.evaluate(()=>{
      const f=window.__fixture,oem=f.channelReads.at(-1),shortcut=f.shortcutReads.at(-1);
      f.reenterReady=true;
      f.power={...f.power,phase:'resuming',hardwareWritesAllowed:false,publicationRevision:f.power.publicationRevision+1};
      window.__emit('power.lifecycleChanged',f.power);
      return {revision:f.reentryRevision,oem:oem.signal?.aborted,shortcut:shortcut.signal?.aborted};
    });
    assert(retired.revision>0,'the shared source observed the missed admission boundary');
    assert.deepEqual([retired.oem,retired.shortcut],[true,true],'same-scope Ready retires both reads before their old replies');
    await waitRead(7);
    assert.equal(await shortcutCount(),beforeReentry+1,'current Ready replaces shortcut status once');
    await answer(6,'reentered');await answer(5,'retired',false);
    await page.evaluate(async()=>{
      const reads=window.__fixture.shortcutReads;
      reads.at(-1).resolve({active:true,persona:'disabled',virtualEnabled:false,gyroEnabled:false});
      reads.at(-2).resolve({active:true,persona:'elite',virtualEnabled:true,gyroEnabled:false});await window.__tick();
    });
    assert.match(await page.locator('.controller-page-title').textContent(),/手柄控制/);
    await waitBackValue('待按键确认');
    cases.push('Same-scope reentrant Ready replaces OEM and shortcut reads and ignores late replies');
    await page.evaluate(()=>{for(const cb of window.__fixture.settingsListeners)cb();window.__emit('input.shortcutRuntime',{});});await waitRead(8);
    await page.evaluate(async()=>{
      const f=window.__fixture;
      f.channelReads.at(-1).reject(Error('inert OEM reply lost'));
      f.shortcutReads.at(-1).reject(Error('inert shortcut reply lost'));
      await window.__tick();
    });
    await waitRead(9);
    const beforeRepair=await shortcutCount();
    await publish('ready',9);
    assert.equal(await readCount(),10,'new notification replaces the already pending OEM repair once');
    assert(await page.evaluate(()=>window.__fixture.channelReads[8].signal?.aborted),
      'the repair from the preceding notification must be retired');
    assert.equal(await shortcutCount(),beforeRepair+1,'new Ready observation repairs a failed shortcut read');
    await page.evaluate(async()=>{
      const f=window.__fixture;
      f.channelReads.at(-1).reject(Error('inert OEM retry lost'));
      f.shortcutReads.at(-1).reject(Error('inert shortcut retry lost'));
      await window.__tick();
    });
    const shortcutBeforeNextScope=await shortcutCount();
    await publish('ready',9);
    assert.equal(await readCount(),10,'further observations do not repeat the failed OEM repair');
    assert.equal(await shortcutCount(),shortcutBeforeNextScope+1,'new notification scope starts one shortcut read');
    await page.evaluate(async()=>{
      const f=window.__fixture;
      window.__emit('power.lifecycleChanged',f.power);
      await window.__tick();
    });
    assert.equal(await shortcutCount(),shortcutBeforeNextScope+1,'duplicate Ready cannot restart the current shortcut read');
    cases.push('New Ready observation repairs each failed status read once within the same suspend period');
    await page.evaluate(()=>{for(const cb of window.__fixture.settingsListeners)cb()});await waitRead(11);
    await page.evaluate(()=>window.__stopPreview());
    assert(await page.evaluate(()=>window.__fixture.channelReads.at(-1).signal?.aborted),'unmount must release current IPC wait');
    await answer(10,'after-unmount');assert.equal(await readCount(),11);
    assert.equal(await page.evaluate(()=>window.__fixture.events['power.lifecycleChanged']?.size??0),0);
    assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);
    cases.push('Duplicate Ready and late unmount reply produce no restart, retained subscription, or settings write');
    await page.evaluate(async()=>{
      const f=window.__fixture;
      window.__startRuntimeProbe();await window.__tick();
    });
    const runtimeRead = await shortcutCount();
    const old = {active:true,persona:'elite',virtualEnabled:true,gyroEnabled:true};
    await publish('suspending',10);
    assert(await page.evaluate(()=>window.__fixture.shortcutReads.at(-1).signal?.aborted),'sleep retires the shared sidebar read');
    await publish('ready',10);
    assert.equal(await shortcutCount(),runtimeRead+1,'new Ready replaces the sidebar read before the old reply');
    await page.evaluate(async old=>{
      const f=window.__fixture;
      f.shortcutReads.at(-1).resolve({...old,persona:'steamdeck'});
      f.shortcutReads.at(-2).resolve(old);await window.__tick();
    },old);
    assert.equal(await page.evaluate(()=>window.__fixture.runtimeValue().persona),'steamdeck');
    await page.evaluate(async old=>{window.__emit('input.shortcutRuntime',old);await window.__tick();},old);
    assert.equal(await page.evaluate(()=>window.__fixture.runtimeValue()),null,'unstamped notifications cannot publish an old mode');
    const pendingRead=await shortcutCount();
    await page.evaluate(()=>window.__confirmRuntimePower());
    assert.equal(await shortcutCount(),pendingRead,'same-scope power confirmation leaves a healthy read in flight');
    await page.evaluate(async()=>{window.__fixture.shortcutReads.at(-1).reject(Error('shortcut reply lost after power confirmation'));await window.__tick()});
    assert.equal(await shortcutCount(),pendingRead+1,'a power confirmation received before failure must still repair the current shortcut read');
    await page.evaluate(async old=>{window.__fixture.shortcutReads.at(-1).resolve({...old,persona:'steamdeck'});await window.__tick()},old);
    assert.equal(await page.evaluate(()=>window.__fixture.runtimeValue()?.persona),'steamdeck');
    cases.push('Same-scope power confirmation repairs a subsequently failed shortcut read exactly once');
    const beforeRevisionRead=await shortcutCount();
    await page.evaluate(async()=>{window.__emit('input.shortcutRuntime',{});await window.__tick()});
    const republishRuntime=()=>page.evaluate(async()=>{
      const f=window.__fixture;
      f.power={...f.power,publicationRevision:f.power.publicationRevision+1};
      window.__emit('power.lifecycleChanged',f.power);
      await window.__tick();
    });
    await republishRuntime();
    assert.equal(await shortcutCount(),beforeRevisionRead+2,'new Ready publication starts a shortcut status read before the old reply');
    assert(await page.evaluate(()=>window.__fixture.shortcutReads.at(-2).signal.aborted));
    await page.evaluate(async old=>{
      const reads=window.__fixture.shortcutReads;
      reads.at(-1).resolve({...old,persona:'steamdeck'});
      await window.__tick();
      reads.at(-2).resolve(old);
      await window.__tick();
    },old);
    assert.equal(await page.evaluate(()=>window.__fixture.runtimeValue()?.persona),'steamdeck');
    await republishRuntime();
    assert.equal(await shortcutCount(),beforeRevisionRead+2,'settled shortcut status does not need another read');
    assert.equal(await page.evaluate(()=>window.__fixture.runtimeValue()?.persona),'steamdeck');
    cases.push('A newer Ready publication replaces a pending shortcut read and preserves confirmed status');
    await page.evaluate(async()=>{window.__emit('input.shortcutRuntime',{});await window.__tick()});
    await page.evaluate(()=>window.__fixture.stopRuntimeProbe());
    assert(await page.evaluate(()=>window.__fixture.shortcutReads.at(-1).signal?.aborted),'last subscriber releases the pending read');
    cases.push('Sidebar runtime retires old reads and treats an unstamped event as a readback hint');
    await page.evaluate(()=>{window.__fixture.stopRuntimePower=window.__retainRuntimePower();});
    await publish('ready',10);
    const beforeReplacement=await shortcutCount();
    await page.evaluate(async()=>{
      const f=window.__fixture;
      window.__startRuntimeProbe();await window.__tick();
      f.shortcutReads.at(-1).signal.addEventListener('abort',()=>window.__startRuntimeProbe(),{once:true});
      f.stopRuntimeProbe();await window.__tick();
    });
    assert.equal(await shortcutCount(),beforeReplacement+2,'old and replacement shortcut owners each start their own read');
    assert(await page.evaluate(()=>!window.__fixture.shortcutReads.at(-1).signal.aborted),'replacement owner can read while old owner is released');
    await page.evaluate(()=>window.__fixture.stopRuntimeProbe());
    assert(await page.evaluate(()=>window.__fixture.shortcutReads.at(-1).signal.aborted),'replacement owner retains its own teardown during reentrant retirement');
    assert.equal(await page.evaluate(()=>window.__fixture.events['input.shortcutRuntime']?.size??0),0);
    await page.evaluate(()=>window.__fixture.stopRuntimePower());
    cases.push('Reentrant shortcut owner replaces and releases its own read and subscription');
  }else if(gyroStatusOnly){
    const status=page.locator('.gyro-heading-status .gyro-virtual-status').nth(1);
    const signal=page.locator('.gyro-heading-status .gyro-virtual-status').first();
    const gyroButton=page.locator('.gyro-power-btn:not(.link)');
    const simulation=page.locator('.gyro-simulation-open');
    let requestId=100;
    const mount=async(persona='steamdeck',enabled=true,link=true,gyro=true)=>{
      await page.evaluate(({persona,enabled,link,gyro})=>{
        const f=window.__fixture;
        f.shortcut=null;
        f.settings=window.__normalize({input:{outputTarget:{persona,buttonMappingEnabled:enabled,gyroEnabled:gyro},gyroMotion:{enabled:gyro,preset:'fps',outputMode:'virtual-stick',motionMode:'off',motionTrigger:'LT',virtualPadLink:link}}});
        window.__mount('gyro');
      },{persona,enabled,link,gyro});
      await page.waitForFunction(count=>document.querySelectorAll('.gyro-heading-status .gyro-virtual-status').length===count,gyro?2:1,{timeout:4000});
    };
    const report=async(persona='steamdeck',overrides={},scope,publication)=>{
      const output={state:'active',reason:'current-session-frame-accepted',requestedPersona:persona,boundPersona:persona,hostEpoch:2,hostAlive:true,prepared:true,neutralized:true,frameAccepted:true,sourceLive:true,sourceCurrent:true,steamRunning:true,suppressionState:'verified',startProtection:{requestId:++requestId,persona,locked:false,phase:'success'},...overrides};
      await page.evaluate(async ({output,scope,publication})=>{
        const p=window.__fixture.power;
        window.__emit('gamepad.state',{connected:output.sourceLive,virtualOutput:output,
          inputReceiptPowerScope:scope??[p.generation,p.suspendSerial,p.observedNotificationSequence],inputReceiptPowerPublicationRevision:publication??p.publicationRevision});
        await window.__tick();
      },{output,scope,publication});
      return output;
    };
    const text=async(expected,tone)=>{
      // Healthy output hides the secondary warning; require positive readiness,
      // not merely a missing label (also absent in direct and disconnected modes).
      if(tone==='on'){
        assert.equal(expected,'虚拟手柄正常启用');
        assert.equal(await status.count(),0,await page.locator('.gyro-heading-status').innerText());
        assert(await signal.isVisible());
        assert.equal(await simulation.innerText({timeout:3000}),'模拟测试陀螺仪');
        assert(await simulation.isEnabled());
        return;
      }
      assert.equal(await status.innerText({timeout:3000}),expected);
      assert((await status.getAttribute('class')).split(/\s+/).includes(tone));
    };
    const publishRuntime=async state=>page.evaluate(async state=>{
      const current=state??{active:false,persona:'steamdeck',virtualEnabled:true,gyroEnabled:true};
      window.__fixture.shortcut=current;
      window.__emit('input.shortcutRuntime',current);await window.__tick();
    },state);
    if(gyroWakeOnly){
      // An accepted virtual frame must not revive a disabled sensor or its test UI.
      for(const persona of ['steamdeck','dualsense-edge','elite']){
        await mount(persona,true,false,false);
        await report(persona);
        assert.equal(await signal.innerText(),'信号已断开');
        assert.equal(await status.count(),0);
        assert.equal(await simulation.count(),0);
        cases.push(persona+' disabled gyro stays disconnected after accepted output');
      }
      await mount('disabled',false,true,true);
      await report();
      await text('虚拟手柄-未开启','off');
      assert(await simulation.isDisabled());
      assert.equal(await signal.innerText(),'陀螺仪信号无');
      await page.evaluate(()=>{const p=window.__fixture.power;window.dispatchEvent(new CustomEvent('input:motion-telemetry',{detail:{gyro:{x:2,y:0,z:0},sensorPresent:true,sequence:1,inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence]}}));});
      const waitSignal=label=>page.waitForFunction(label=>document.querySelector('.gyro-heading-status .gyro-virtual-status')?.textContent.trim()===label,label,{timeout:4000});
      await waitSignal('陀螺仪信号有');
      assert(await simulation.isDisabled());
      await waitSignal('陀螺仪信号无');
      await text('虚拟手柄-未开启','off');
      cases.push('sensor signal arrives and expires without enabling virtual output');
      await mount('steamdeck',true,false);
      const publish=patch=>page.evaluate(async patch=>{
        const f=window.__fixture;f.power={...f.power,...patch};window.__emit('power.lifecycleChanged',f.power);await window.__tick();
      },patch);
      const deliver=(publication,scope)=>page.evaluate(async ({requestId,publication,scope})=>{
        const p=window.__fixture.power;
        window.__emit('gamepad.state',{inputReceiptPowerScope:scope??[p.generation,p.suspendSerial,p.observedNotificationSequence],inputReceiptPowerPublicationRevision:publication,virtualOutput:{state:'active',requestedPersona:'steamdeck',boundPersona:'steamdeck',hostEpoch:2,hostAlive:true,prepared:true,neutralized:true,frameAccepted:true,sourceLive:true,sourceCurrent:true,steamRunning:true,suppressionState:'verified',startProtection:{requestId,persona:'steamdeck',locked:false,phase:'success'}}});await window.__tick();
      },{requestId:++requestId,publication,scope});
      const pending=async()=>{
        assert((await status.getAttribute('class',{timeout:3000})).split(/\s+/).includes('pending'));
        assert.equal(await simulation.innerText(),'等待手柄就绪');
        assert(await simulation.isDisabled());
      };
      await publish({phase:'ready',notificationPending:true,hardwareWritesAllowed:false,suspendSerial:8,observedNotificationSequence:2,publicationRevision:2});
      await deliver(3);await pending();
      await publish({notificationPending:false,hardwareWritesAllowed:true,publicationRevision:3});
      await text('虚拟手柄正常启用','on');
      cases.push('Gyro retains an early exact-scope receipt until pending Ready is confirmed');
      await publish({notificationPending:true,hardwareWritesAllowed:false,suspendSerial:9,observedNotificationSequence:3,publicationRevision:4});
      await deliver(5);await pending();
      await publish({phase:'suspended',notificationPending:false,suspendSerial:10,observedNotificationSequence:4,publicationRevision:5});
      await publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:6});await pending();
      await deliver(6);await text('虚拟手柄正常启用','on');
      cases.push('New suspend retires the stored Gyro receipt and current evidence still works');
      await publish({publicationRevision:7});await pending();
      await deliver(6);await pending();
      await deliver(8);await pending();
      await publish({publicationRevision:8});
      await text('虚拟手柄正常启用','on');
      cases.push('Gyro requires matching publication within one Ready scope');
      await publish({publicationRevision:9});await pending();
      await page.evaluate(()=>{window.__fixture.power.publicationRevision=10;});
      await deliver(10);
      await page.waitForFunction(()=>document.querySelector('.gyro-simulation-open:enabled')?.textContent.includes('模拟测试陀螺仪'),null,{timeout:4000});
      await text('虚拟手柄正常启用','on');
      cases.push('Gyro reconciles a missed publication through the shared owner');
      await publish({publicationRevision:11});await pending();
      const currentScope=await page.evaluate(()=>{
        const p=window.__fixture.power;
        return [p.generation,p.suspendSerial,p.observedNotificationSequence];
      });
      for(const index of [0,1,2]){
        const stale=currentScope.slice();
        stale[index]--;
        await deliver(11,stale);
        await pending();
      }
      await deliver(11,currentScope);
      await text('虚拟手柄正常启用','on');
      cases.push('Matching publication cannot override stale generation, suspend serial or notification sequence');
      // Drive fault and recovery through the current heading and real action.
      for(const persona of ['steamdeck','dualsense-edge','elite']){
        await mount(persona,true,false);
        const prior=await page.evaluate(()=>window.__fixture.power.publicationRevision);
        await page.waitForFunction(rev=>{
          const live=window.__gyroPower();
          return live?.publicationRevision===rev && live.publicationAdmissionReused===true;
        },prior,{timeout:3000});
        await report(persona);
        await pending();
        await publish({publicationRevision:prior+1});
        await page.waitForFunction(rev=>{
          const live=window.__gyroPower();
          return live?.publicationRevision===rev && !live.publicationAdmissionReused;
        },prior+1,{timeout:3000});
        await report(persona,{},undefined,prior);
        await pending();
        cases.push(persona+' remount rejects reused Ready stamp and late prior publication');
        await report(persona);
        await text('虚拟手柄正常启用','on');
        await publish({publicationRevision:prior+1});
        assert.notEqual(await page.evaluate(()=>window.__gyroPower().publicationAdmissionReused),true);
        await text('虚拟手柄正常启用','on');
        cases.push(persona+' duplicate Ready without listener retirement preserves healthy output');
        await report(persona,{state:'suspected-failed',reason:'transport-fault'});
        await text('虚拟手柄-失败','warning');
        assert(await simulation.isDisabled());
        assert.match(await status.getAttribute('title'),/通信异常/);
        await report(persona,{state:'suspected-failed',reason:'physical-return-unconfirmed'});
        await text('虚拟手柄-失败','warning');
        assert.match(await status.getAttribute('title'),/尚未确认本机手柄/);
        assert.equal(await simulation.getAttribute('title'),await status.getAttribute('title'));
        assert(await simulation.isDisabled());
        await report(persona,{state:'recovering'});
        await text('虚拟手柄-正在恢复','pending');
        await pending();
        const ready=await report(persona);
        await text('虚拟手柄正常启用','on');
        await report(persona,{state:'suspected-failed',reason:'transport-fault',startProtection:{...ready.startProtection,requestId:1}});
        await text('虚拟手柄正常启用','on');
        cases.push(persona+' post-wake transport fault, return warning, recovery and stale fault rejection');
      }
      await mount();
      await publish({publicationRevision:await page.evaluate(()=>window.__fixture.power.publicationRevision+1)});
      for(const [patch,label,tone] of [
        [{steamRunning:false},'虚拟手柄-Steam未开启实际无效','warning'],
        [{sourceCurrent:false},'虚拟手柄-等待输入','pending'],
        [{switchPending:true},'虚拟手柄-检查中','pending']
      ]){
        await report('steamdeck',patch);
        await text(label,tone);
        assert(await simulation.isDisabled());
        assert.equal(await simulation.getAttribute('title'),await status.getAttribute('title'));
      }
      await report('elite');
      await text('虚拟手柄-正在切换','pending');
      assert(await simulation.isDisabled());
      cases.push('Steam absence, stale source, switch pending and wrong persona block simulation');
      const shortcut=(virtualEnabled,gyroEnabled)=>publishRuntime({active:true,persona:'elite',virtualEnabled,gyroEnabled});
      await shortcut(true,true);
      await text('虚拟手柄正常启用','on');
      await shortcut(false,false);
      await waitSignal('信号已断开');
      assert.equal(await simulation.count(),0);
      await shortcut(true,true);
      await text('虚拟手柄-状态待确认','pending');
      assert(await simulation.isDisabled());
      await report('elite');
      await text('虚拟手柄正常启用','on');
      cases.push('same-persona shortcut re-enable requires a fresh receipt');
      await page.evaluate(()=>Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[]}));
      const dialog=page.getByRole('dialog',{name:'模拟陀螺仪',exact:true});
      const openTest=async()=>{
        await simulation.click({timeout:3000});
        await dialog.waitFor({state:'visible',timeout:3000});
        assert.equal(await page.locator('[data-gp-scope="gyro-page"]').count(),0);
        assert.equal(await page.locator('[data-gp-scope="gyro-simulation"][data-gp-page-lock]').count(),1);
      };
      await openTest();
      await shortcut(true,false);
      await report('elite');
      await waitSignal('信号已断开');
      assert.equal(await simulation.count(),0);
      await publishRuntime(null);
      await report();
      await text('虚拟手柄正常启用','on');
      assert.equal(await page.evaluate(()=>window.__fixture.settings.input.outputTarget.persona),'steamdeck');
      assert.equal(await dialog.count(),0);
      assert.equal(await page.locator('[data-gp-scope="gyro-page"]').count(),1);
      cases.push('temporary gyro shutdown hides simulation and restores configured persona without writes');
      // Cover the teleported dialog between DOM insertion and its mounted nextTick.
      await page.evaluate(()=>{
        const observer=new MutationObserver(()=>{
          if(!document.querySelector('.gyro-simulation-window'))return;
          observer.disconnect();
          const layer=document.createElement('div');
          layer.dataset.gpModal='gyro-opening-cover';
          layer.style.cssText='position:fixed;inset:0;z-index:99999';
          const button=document.createElement('button');
          button.textContent='Cover';
          layer.append(button);document.body.append(layer);button.focus();
        });
        observer.observe(document.body,{childList:true,subtree:true});
      });
      await openTest();
      const openingCover=page.locator('[data-gp-modal="gyro-opening-cover"]');
      assert(await openingCover.evaluate(el=>el.contains(document.activeElement)),'simulation mount stole covering focus');
      await openingCover.evaluate(el=>el.remove());
      cases.push('simulation mount preserves focus in a covering modal');
      const play=dialog.locator('[data-gyro-enter-play]');
      await play.evaluate(el=>{
        el.click();
        const layer=document.createElement('div');
        layer.dataset.gpModal='gyro-play-cover';
        layer.style.cssText='position:fixed;inset:0;z-index:99999';
        const button=document.createElement('button');
        button.textContent='Cover';
        layer.append(button);document.body.append(layer);button.focus();
      });
      const playCover=page.locator('[data-gp-modal="gyro-play-cover"]');
      assert(await playCover.evaluate(el=>el.contains(document.activeElement)),'late canvas focus stole covering focus');
      assert(!await play.evaluate(el=>el.classList.contains('active')),'covered launch cannot silently resume');
      await playCover.evaluate(el=>el.remove());
      await play.click({timeout:3000});
      await page.waitForFunction(()=>document.activeElement?.matches('.gyro-simulation-window canvas'),null,{timeout:3000});
      await page.keyboard.down('Escape');
      try{
        await page.waitForFunction(()=>document.activeElement?.matches('[data-gyro-enter-play]'),null,{timeout:3000});
        await page.keyboard.down('Escape');
        assert(await dialog.isVisible(),'holding Escape must not exit both play and the editor');
        assert(await play.evaluate(el=>el===document.activeElement));
      }finally{await page.keyboard.up('Escape')}
      cases.push('one held Escape returns to adjustment without dismissing the simulation');
      cases.push('covered play cancels before canvas focus; fresh play and return remain available');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'detached',timeout:3000});
      await page.waitForFunction(()=>document.activeElement===document.querySelector('.gyro-simulation-open'),null,{timeout:3000});
      await text('虚拟手柄正常启用','on');
      cases.push('simulation reopens after shortcut shutdown and returns focus to the launch button');
      // A retired dialog may receive its acquire acknowledgement after a new
      // dialog has opened. Its compensating release must name only the old owner.
      await page.evaluate(()=>{window.__fixture.holdNextWidth=true});
      await openTest();
      await page.waitForFunction(()=>!!window.__fixture.finishWidth,null,{timeout:3000});
      const closeTest=async()=>{
        await dialog.locator('.gyro-simulation-heading button[data-gp-pane="gyro-settings"]').click({timeout:3000});
        await dialog.waitFor({state:'detached',timeout:3000});
      };
      await closeTest();
      assert.equal(await page.evaluate(()=>window.__fixture.apiCalls.length),5);
      await openTest();
      await page.waitForFunction(()=>window.__fixture.apiCalls.length===6,null,{timeout:3000});
      await page.evaluate(()=>{window.__fixture.finishWidth();delete window.__fixture.finishWidth});
      await page.waitForFunction(()=>window.__fixture.apiCalls.length===7,null,{timeout:3000});
      assert(await dialog.isVisible());
      await page.evaluate(()=>{
        const back=new CustomEvent('ipc:gamepad-back',{cancelable:true});
        window.dispatchEvent(back);
        if(!back.defaultPrevented)throw Error('simulation failed to consume Back');
        const layer=document.createElement('div');
        layer.dataset.gpModal='gyro-successor';
        layer.style.cssText='position:fixed;inset:0;z-index:99999';
        const button=document.createElement('button');
        button.textContent='Next';
        layer.append(button);document.body.append(layer);button.focus();
      });
      await dialog.waitFor({state:'detached',timeout:3000});
      const successor=page.locator('[data-gp-modal="gyro-successor"]');
      assert(await successor.evaluate(el=>el.contains(document.activeElement)),'simulation return stole successor focus');
      await successor.evaluate(el=>el.remove());
      cases.push('simulation Back preserves focus in a successor modal');
      await text('虚拟手柄正常启用','on');
      cases.push('late width acknowledgement releases only the retired simulation owner after reopen');
      assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);
    }else{
    await mount('disabled',false,true,false);
    assert.equal(await signal.innerText(),'陀螺仪信号无');
    assert.equal(await gyroButton.locator('small').innerText(),'信号无');
    assert(await gyroButton.isDisabled());
    await report();
    assert.equal(await signal.innerText(),'陀螺仪信号无','controller input does not establish gyro signal');
    await page.evaluate(()=>{const p=window.__fixture.power;window.dispatchEvent(new CustomEvent('input:motion-telemetry',{detail:{gyro:{x:2,y:0,z:0},sensorPresent:true,sequence:1,inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence]}}));});
    await page.waitForFunction(()=>document.querySelector('.gyro-heading-status .gyro-virtual-status')?.textContent.includes('陀螺仪信号有'));
    assert(await simulation.isDisabled(),'sensor signal does not enable a virtual controller');
    await page.waitForFunction(()=>document.querySelector('.gyro-heading-status .gyro-virtual-status')?.textContent.includes('陀螺仪信号无'));
    assert.equal(await gyroButton.locator('small').innerText(),'信号无');
    cases.push('Gyro signal follows sensor evidence and expires independently of physical and virtual controller state');
    await mount('disabled',false,true);
    await text('虚拟手柄-未开启','off');
    assert.match(await page.locator('.gyro-power-btn.link').innerText(),/已开启/);
    assert.match(await gyroButton.innerText(),/虚拟手柄不可用/);
    assert.match(await gyroButton.getAttribute('class'),/\bwarning\b/);
    assert.equal(await simulation.innerText(),'未启用虚拟手柄');
    assert(await simulation.isDisabled());
    cases.push('unrequested virtual controller shows no signal, yellow gyro warning and a disabled simulation even with linkage enabled');
    await mount('steamdeck',false);
    await report();
    await text('虚拟手柄-未开启','off');
    assert(await simulation.isDisabled());
    cases.push('a saved persona or leftover native receipt cannot turn an unrequested output into enabled');
    for(const persona of ['steamdeck','dualsense-edge','elite']){
      await mount(persona,true,false);
      await text('虚拟手柄-状态待确认','pending');
      await report(persona);
      await text('虚拟手柄正常启用','on');
      assert.equal(await simulation.innerText(),'模拟陀螺仪');
      assert(await simulation.isEnabled());
      assert.match(await gyroButton.innerText(),/已开启/);
      await report(persona,{state:'suspected-failed',reason:'transport-fault'});
      await text('虚拟手柄-失败','warning');
      assert(await simulation.isDisabled());
      assert.match(await gyroButton.innerText(),/虚拟手柄不可用/);
      assert.match(await status.getAttribute('title'),/通信异常/);
      // Same label and tone, different reason: both tooltips must still update.
      await report(persona,{state:'suspected-failed',reason:'physical-return-unconfirmed'});
      await text('虚拟手柄-失败','warning');
      assert.match(await status.getAttribute('title'),/尚未确认本机手柄/);
      assert.equal(await simulation.getAttribute('title'),await status.getAttribute('title'));
      assert(await simulation.isDisabled());
      await report(persona,{state:'recovering'});
      await text('虚拟手柄-正在恢复','pending');
      const ready=await report(persona);
      await text('虚拟手柄正常启用','on');
      await report(persona,{state:'suspected-failed',reason:'transport-fault',startProtection:{...ready.startProtection,requestId:1}});
      await text('虚拟手柄正常启用','on');
      cases.push(persona+' actual backend confirmation/fault/recovery and stale-receipt rejection; linkage off stays independent');
    }
    await mount();
    await report('steamdeck',{steamRunning:false});
    await text('虚拟手柄-Steam未开启实际无效','warning');
    assert.match(await status.getAttribute('title'),/Steam/);
    await report('steamdeck',{sourceCurrent:false});
    await text('虚拟手柄-等待输入','pending');
    await report('steamdeck',{switchPending:true});
    await text('虚拟手柄-检查中','pending');
    await report('elite');
    await text('虚拟手柄-正在切换','pending');
    cases.push('Steam absent, missing current input, unfinished switch and mismatched persona cannot falsely display enabled');
    await publishRuntime({active:true,persona:'elite',virtualEnabled:true,gyroEnabled:true});
    // The earlier current-power Elite receipt becomes applicable when Elite is selected.
    await text('虚拟手柄正常启用','on');
    await report('elite');
    await text('虚拟手柄正常启用','on');
    await publishRuntime({active:true,persona:'elite',virtualEnabled:false,gyroEnabled:false});
    await text('虚拟手柄-未开启','off');
    await publishRuntime({active:true,persona:'elite',virtualEnabled:true,gyroEnabled:true});
    await text('虚拟手柄-状态待确认','pending');
    await report('elite');
    await text('虚拟手柄正常启用','on');
    await publishRuntime({active:true,persona:'elite',virtualEnabled:true,gyroEnabled:false});
    // The runtime hint retires the previous override before the readback returns.
    await report('elite');
    await text('虚拟手柄正常启用','on');
    assert.match(await gyroButton.innerText(),/已关闭/);
    cases.push('same-persona re-enable requires new backend evidence; a gyro-only shortcut leaves the confirmed virtual controller enabled');
    await publishRuntime(null);
    await report();
    await text('虚拟手柄正常启用','on');
    assert.equal(await page.evaluate(()=>window.__fixture.settings.input.outputTarget.persona),'steamdeck');
    cases.push('temporary controller enable/disable/persona state is read-only and clears back to configured selection');
    const temporaryState={active:true,persona:'elite',virtualEnabled:true,gyroEnabled:true};
    const priorScope=await page.evaluate(()=>{
      const p=window.__fixture.power;
      return [p.generation,p.suspendSerial,p.observedNotificationSequence];
    });
    const power=async(phase,advance=false)=>page.evaluate(async({phase,advance})=>{
      const f=window.__fixture;
      f.power={...f.power,phase,notificationPending:phase!=='ready',hardwareWritesAllowed:phase==='ready',
        suspendSerial:f.power.suspendSerial+Number(advance),publicationRevision:f.power.publicationRevision+1,
        observedNotificationSequence:f.power.observedNotificationSequence+1};
      window.__emit('power.lifecycleChanged',f.power);await window.__tick();
    },{phase,advance});
    await publishRuntime(temporaryState);
    await text('虚拟手柄-状态待确认','pending');
    await power('suspended',true);
    await text('虚拟手柄状态待确认','pending');
    await page.evaluate(()=>{window.__fixture.shortcut={active:false,persona:'steamdeck',virtualEnabled:true,gyroEnabled:true}});
    await power('ready');
    await page.evaluate(async state=>{window.__emit('input.shortcutRuntime',state);await window.__tick()},temporaryState);
    await text('虚拟手柄-状态待确认','pending');
    await power('ready',true);
    await publishRuntime(temporaryState);
    await text('虚拟手柄-状态待确认','pending');
    await publishRuntime(null);
    await text('虚拟手柄-状态待确认','pending');
    cases.push('Gyro clears temporary feedback at sleep and ignores old runtime hints after Ready');
    await report('steamdeck',{},priorScope);
    await text('虚拟手柄-状态待确认','pending');
    assert(await simulation.isDisabled());
    await report();
    await text('虚拟手柄正常启用','on');
    assert(await simulation.isEnabled());
    cases.push('Gyro rejects stale output after wake and re-enables simulation on a current-scope receipt');
    await page.evaluate(async()=>{
      const p=window.__fixture.power;
      window.__emit('gamepad.state',{inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence]});
      await window.__tick();
    });
    await text('虚拟手柄-状态待确认','pending');
    cases.push('missing current backend evidence clears a previous success');
    for(const height of [720,800])for(const width of [800,540]){
      await page.setViewportSize({width:1280,height});
      await page.evaluate(width=>{document.getElementById('app').style.width=width+'px'},width);
      for(const state of ['off','on','fault']){
        await mount('steamdeck',state!=='off');
        if(state!=='off')await report('steamdeck',state==='fault'?{state:'suspected-failed',reason:'transport-fault'}:{});
        const layout=await page.evaluate(()=>{
          const header=document.querySelector('.gyro-page-heading'),title=header.querySelector('h1'),status=header.querySelector('.gyro-heading-status'),labels=[...status.children],action=header.querySelector('button');
          const rect=n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height}};
          return {header:rect(header),title:rect(title),status:rect(status),action:rect(action),textFits:labels.every(label=>label.scrollWidth<=label.clientWidth&&rect(label).right<=rect(status).right+1),focusStops:status.querySelectorAll('button,a,input,select,[tabindex]').length,tabIndex:status.tabIndex,actionRow:action.dataset.gpRow,actionCol:action.dataset.gpCol};
        });
        assert(layout.title.right<layout.status.left&&layout.status.right<layout.action.left,'heading columns do not overlap');
        assert(layout.textFits,'entire concise label remains visible at '+width+' / '+height+' / '+state);
        assert(layout.header.height<=42,'status must not add a second heading row');
        assert.equal(layout.focusStops,0);assert.equal(layout.tabIndex,-1);
        assert.equal(layout.actionRow,'-2');assert.equal(layout.actionCol,'1');
        assert(await gyroButton.evaluate(button=>{
          const next=button.nextElementSibling;
          return button.scrollWidth<=button.clientWidth && button.getBoundingClientRect().right<next.getBoundingClientRect().left;
        }),'gyro warning fits beside linkage at '+width+' / '+height+' / '+state);
        if(width===800){const shot=path.join(out,'gyro-status-'+state+'-'+height+'.png');await capture(page,shot)}
      }
      await report();
      const navigation=await page.evaluate(()=>{
        const right=document.querySelector('.gyro-power-btn.link'),left=document.querySelector('.gyro-power-btn:not(.link)'),simulation=document.querySelector('.gyro-simulation-open');
        return {down:window.__statusDirection('.gyro-simulation-open',0,1)===right,left:window.__statusDirection('.gyro-power-btn.link',-1,0)===left,right:window.__statusDirection('.gyro-power-btn:not(.link)',1,0)===right,up:window.__statusDirection('.gyro-power-btn.link',0,-1)===simulation};
      });
      assert.deepEqual(navigation,{down:true,left:true,right:true,up:true});
      cases.push('1280x'+height+' panel '+width+': off/on/fault labels fit one row; actual spatial resolver keeps natural up/down/left/right');
    }
    await page.evaluate(()=>window.scrollTo(0,140));
    const scroll=await page.evaluate(()=>window.scrollY);
    await report();
    await report('steamdeck',{state:'suspected-failed',reason:'transport-fault'});
    assert.equal(await page.evaluate(()=>window.scrollY),scroll,'status updates must not move the page');
    assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0,'status detection must not save or enable anything');
    await page.evaluate(()=>window.__mount('preview'));
    assert.equal(await page.evaluate(()=>window.__fixture.events['input.shortcutRuntime']?.size??0),0);
    assert.equal(await page.evaluate(()=>window.__fixture.events['gamepad.state']?.size??0),1,'only the already-existing preview subscription remains after gyro unmount');
    cases.push('status updates preserve scroll and settings, and gyro subscriptions are removed on unmount');
    await mount('disabled',false,true,false);
    await page.evaluate(()=>{const p=window.__fixture.power;window.dispatchEvent(new CustomEvent('input:motion-telemetry',{detail:{gyro:{x:2,y:0,z:0},sensorPresent:true,sequence:1,inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence]}}));});
    await page.waitForFunction(()=>document.querySelector('.gyro-power-btn:not(.link)')?.classList.contains('off'));
    await gyroButton.click();
    assert.match(await gyroButton.innerText(),/虚拟手柄不可用/);
    assert.match(await gyroButton.getAttribute('class'),/\bwarning\b/);
    assert(await simulation.isDisabled());
    await gyroButton.click();
    assert.match(await gyroButton.innerText(),/已关闭/);
    assert.equal(await gyroButton.getAttribute('aria-pressed'),'false');
    cases.push('actual clicks without a virtual controller go from closed to yellow warning and back to closed');
    }
  }else if(powerPreviewOnly){
    const artwork=page.locator('.device-vector');
    await artwork.waitFor();
    const unchanged=()=>page.evaluate(()=>window.__artwork===document.querySelector('.device-vector'));
    const remember=()=>page.evaluate(()=>{window.__artwork=document.querySelector('.device-vector')});
    await remember();
    await page.evaluate(async()=>{const f=window.__fixture;f.power={...f.power,generation:2,phase:'resuming',publicationRevision:2,observedNotificationSequence:2,hardwareWritesAllowed:false};window.__emit('power.lifecycleChanged',f.power);
      window.__emit('power.resume-ready',{generation:2});window.__emit('power.resumed',{generation:1});await window.__tick()});
    assert.equal(await unchanged(),true,'unconfirmed Ready hints must not rebuild live artwork');
    await page.evaluate(async()=>{window.dispatchEvent(new Event('ipc:window.hidden'));const f=window.__fixture;f.power={...f.power,phase:'ready',publicationRevision:3,hardwareWritesAllowed:true};window.__emit('window.focus');await window.__tick()});
    await page.waitForFunction(()=>window.__fixture.ipcCalls.filter(call=>call.method==='power.lifecycle').length>=2);
    assert.equal(await unchanged(),true,'confirmed wake must retain the redraw while hidden');
    await page.evaluate(async()=>{window.dispatchEvent(new Event('ipc:window.shown'));await window.__tick()});
    await page.waitForFunction(()=>window.__artwork!==document.querySelector('.device-vector'));
    await remember();
    await page.waitForFunction(()=>window.__artwork!==document.querySelector('.device-vector'),null,{timeout:1500});
    await remember();
    await page.evaluate(async()=>{const f=window.__fixture;window.__emit('power.lifecycleChanged',{...f.power,publicationRevision:4,inputReady:true});window.__emit('power.resumed',{generation:2});window.__emit('power.resume-ready',{generation:2});await window.__tick()});
    assert.equal(await unchanged(),true,'committed duplicates or input readiness must not rebuild artwork again');
    cases.push('Current public wake rebuilds the hidden controller preview once on show with the original bounded retry');
    await page.evaluate(async()=>{window.dispatchEvent(new Event('ipc:window.hidden'));const f=window.__fixture;f.power={...f.power,publicationRevision:5,suspendSerial:8,inputReady:true};window.__emit('power.lifecycleChanged',f.power);await window.__tick()});
    assert.equal(await unchanged(),true,'same-generation wake must defer hidden artwork work');
    await page.evaluate(async()=>{window.dispatchEvent(new Event('ipc:window.shown'));await window.__tick()});
    assert.equal(await unchanged(),false,'same-generation Ready with a new suspend serial must reload the artwork on show');
    await remember();
    await page.waitForFunction(()=>window.__artwork!==document.querySelector('.device-vector'),null,{timeout:1500});
    await remember();
    await page.evaluate(async()=>{const f=window.__fixture;window.__emit('power.lifecycleChanged',{...f.power,publicationRevision:6,inputReady:false});window.__emit('power.lifecycleChanged',{...f.power,publicationRevision:7,suspendSerial:7});await window.__tick()});
    assert.equal(await unchanged(),true,'duplicate and delayed pre-suspend Ready must not reload the artwork');
    await page.clock.install();
    const holdB=(x=0)=>page.evaluate(x=>{
      const p=window.__fixture.power;
      window.__emit('gamepad.state',{connected:true,buttons:[false,true],axes:[x,0,0,0],inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence]});
    },x);
    const startTest=()=>page.evaluate(()=>{
      window.__testExits=0;
      window.__testExitListener??=(e=>{if(e.detail===false)window.__testExits++});
      window.addEventListener('ipc:gamepad.testmode',window.__testExitListener);
      window.dispatchEvent(new CustomEvent('ipc:gamepad.testmode',{detail:true}));
    });
    const exits=()=>page.evaluate(()=>window.__testExits);
    const power=(phase,serial)=>page.evaluate(({phase,serial})=>{
      const f=window.__fixture;
      f.power={...f.power,phase,suspendSerial:serial,publicationRevision:f.power.publicationRevision+10,
        observedNotificationSequence:f.power.observedNotificationSequence+1,notificationPending:phase!=='ready',hardwareWritesAllowed:phase==='ready'};
      window.__emit('power.lifecycleChanged',f.power);
    },{phase,serial});
    for(const coalesced of [false,true]){
      await startTest();await holdB();await page.clock.runFor(1000);
      if(!coalesced){
        await power('suspended',9);await holdB();await page.clock.runFor(3100);
        assert.equal(await exits(),0,'a hold interrupted by suspend must not exit while held');
      }
      await power('ready',coalesced?10:9);await page.clock.runFor(3100);
      assert.equal(await exits(),0,'coalesced Ready must not complete a hold from the last sleep scope');
      await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.hidden')));
      await holdB();await page.clock.runFor(3100);
      assert.equal(await exits(),1,'a fresh B hold must still exit while the window is hidden');
      await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.shown')));
    }
    cases.push('Controller test-mode hold restarts after explicit or coalesced public sleep while hidden escape still works');
    await page.evaluate(async()=>{
      const f=window.__fixture;
      window.__emit('power.resumed',{generation:f.power.generation,readbackScope:{
        suspendSerial:f.power.suspendSerial,notificationSequence:f.power.observedNotificationSequence+1}});
      await window.__tick();
    });
    assert.equal(await page.evaluate(()=>window.__uiVisibility().visible),false,'new scope hint must pause presentation while readback still returns old Ready');
    await power('ready',10);
    assert.equal(await page.evaluate(()=>window.__uiVisibility().visible),true,'current Ready should release presentation with input still unconfirmed');
    cases.push('Presentation waits for the current scoped Ready without requiring input admission');
    await startTest();await holdB();await page.clock.runFor(1000);
    await power('ready',10);await page.clock.runFor(3100);
    assert.equal(await exits(),0,'new notification scope must retire the old B hold even when Ready and suspend serial are unchanged');
    await holdB();await page.clock.runFor(1000);
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.power={...f.power,inputReady:!f.power.inputReady};
      window.__emit('power.lifecycleChanged',f.power);
    });
    await page.clock.runFor(2100);
    assert.equal(await exits(),1,'input readiness alone must not cancel a fresh B hold');
    await startTest();
    await holdB();await page.clock.runFor(1000);
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.power={...f.power,publicationRevision:f.power.publicationRevision+1};
      window.__emit('power.lifecycleChanged',f.power);
    });
    await page.clock.runFor(2100);
    assert.equal(await exits(),0,'a new publication cancels the preceding B hold even within the same Ready scope');
    await holdB();await page.clock.runFor(3100);
    assert.equal(await exits(),1,'a fresh B hold on the new publication still exits test mode');
    cases.push('A new notification or publication retires B holds while input readiness alone preserves them');
    await startTest();await holdB();await page.clock.runFor(1000);
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.reenterReady=true;
      f.power={...f.power,phase:'resuming',hardwareWritesAllowed:false,publicationRevision:f.power.publicationRevision+1};
      window.__emit('power.lifecycleChanged',f.power);
    });
    assert(await page.evaluate(()=>window.__fixture.reentryRevision>0),'the shared source observed the missed admission boundary');
    await page.clock.runFor(3100);
    assert.equal(await exits(),0,'same-scope Ready must not complete a B hold interrupted by sleep');
    await holdB();await page.clock.runFor(3100);
    assert.equal(await exits(),1,'a new B hold still exits test mode');
    cases.push('Same-scope reentrant Ready discards the old B hold and allows a fresh hold');
    await remember();
    await power('ready',11);
    assert.equal(await unchanged(),false,'current Ready starts the original artwork reload');
    await remember();
    await page.evaluate(()=>{
      const f=window.__fixture;
      window.__emit('power.resumed',{generation:f.power.generation,readbackScope:{suspendSerial:12,notificationSequence:f.power.observedNotificationSequence+1}});
    });
    await page.clock.runFor(300);
    assert.equal(await unchanged(),true,'an unresolved newer scope must retire the previous artwork retry');
    await power('ready',12);
    assert.equal(await unchanged(),false,'the new confirmed Ready must reload the artwork');
    await remember();
    await page.clock.runFor(300);
    assert.equal(await unchanged(),false,'the new Ready keeps its own bounded artwork retry');
    cases.push('Scoped readback retires old artwork retry and the confirmed wake owns the new redraw');
    const stickX=()=>page.locator('.device-vector [data-stick="0"]').evaluate(n=>n.transform.baseVal.consolidate()?.matrix.e??0);
    const pendingReady=()=>page.evaluate(()=>{
      const f=window.__fixture;
      f.power={...f.power,phase:'ready',notificationPending:true,suspendSerial:f.power.suspendSerial+1,
        observedNotificationSequence:f.power.observedNotificationSequence+1,publicationRevision:f.power.publicationRevision+1};
      window.__emit('power.lifecycleChanged',f.power);
    });
    const confirmPending=()=>page.evaluate(()=>{
      const f=window.__fixture;
      f.power={...f.power,notificationPending:false,publicationRevision:f.power.publicationRevision+1};
      window.__emit('power.lifecycleChanged',f.power);
    });
    await pendingReady();await startTest();await holdB(1);await page.clock.runFor(50);
    assert.equal(await stickX(),0,'pending Ready cannot present the early frame');
    await confirmPending();await page.clock.runFor(3100);
    assert(await stickX()>0,'confirmed Ready presents the retained current frame');
    assert.equal(await exits(),0,'the retained visual frame does not start a held action');
    await pendingReady();await holdB(1);await power('suspended',15);await power('ready',15);await page.clock.runFor(50);
    assert.equal(await stickX(),0,'a newer suspend retires the retained frame');
    cases.push('Preview draws a retained early current frame only after Ready, without replaying held input');
    const stampedFrame=(delta,pressed,x)=>page.evaluate(({delta,pressed,x})=>{
      const p=window.__fixture.power;
      window.__emit('gamepad.state',{connected:true,buttons:[false,pressed],axes:[x,0,0,0],
        inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],
        inputReceiptPowerPublicationRevision:p.publicationRevision+delta});
    },{delta,pressed,x});
    await startTest();
    await stampedFrame(-1,true,1);
    await page.clock.runFor(3100);
    assert.equal(await exits(),0,'old stamped B cannot exit test mode');
    assert.equal(await stickX(),0,'old stamped axis cannot redraw the preview');
    await stampedFrame(0,true,1);
    await page.clock.runFor(1000);
    assert(await stickX()>0);
    await stampedFrame(-1,false,-1);
    await page.clock.runFor(2100);
    assert.equal(await exits(),1,'old release cannot cancel a current B hold');
    cases.push('Old publication cannot inject B or cancel a fresh held exit');
    await startTest();
    await stampedFrame(0,true,1);
    await page.clock.runFor(1000);
    await stampedFrame(0,false,0);
    await page.clock.runFor(3100);
    assert.equal(await exits(),0,'current release cancels B exit');
    assert.equal(await stickX(),0,'current neutral returns the stick to center');
    cases.push('Current neutral clears preview axes and cancels the held test exit');
    await stampedFrame(2,true,1);
    await page.clock.runFor(100);
    assert.equal(await stickX(),0);
    await confirmPending();
    await page.clock.runFor(100);
    assert.equal(await stickX(),0,'intermediate publication must not draw a future sample');
    await confirmPending();
    await page.clock.runFor(3100);
    assert(await stickX()>0,'matching publication admits the buffered visual');
    assert.equal(await exits(),0,'buffered B is never an actionable hold');
    cases.push('Only matching publication draws a future frame and it never replays B');
    await stampedFrame(0,false,0);
    await page.clock.runFor(50);
    await stampedFrame(1,true,1);
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.power={...f.power,publicationRevision:f.power.publicationRevision+2};
      window.__emit('power.lifecycleChanged',f.power);
    });
    await page.clock.runFor(3100);
    assert.equal(await stickX(),0,'skipped publication retires its future sample');
    assert.equal(await exits(),0);
    await stampedFrame(0,true,1);
    await page.clock.runFor(3100);
    assert.equal(await exits(),1,'fresh stamped input remains actionable after a skipped revision');
    cases.push('Skipping a buffered publication retires both axes and B until fresh input');
    await startTest();
    await stampedFrame(2,true,1);
    await stampedFrame(1,true,-1);
    await confirmPending();
    await page.clock.runFor(100);
    assert.equal(await stickX(),0,'older buffered sample must not displace a newer publication');
    await confirmPending();
    await page.clock.runFor(3100);
    assert(await stickX()>0);
    assert.equal(await exits(),0);
    cases.push('Out-of-order future frames preserve the highest publication without starting B');
    await stampedFrame(1,true,-1);
    await stampedFrame(1,false,0);
    await confirmPending();
    await page.clock.runFor(3100);
    assert.equal(await stickX(),0);
    assert.equal(await exits(),0);
    cases.push('Latest neutral wins within one buffered publication');
    const disconnect=delta=>page.evaluate(delta=>{
      const p=window.__fixture.power;
      window.__emit('gamepad.state',{connected:false,buttons:[],axes:[],
        inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],
        inputReceiptPowerPublicationRevision:p.publicationRevision+delta});
    },delta);
    await stampedFrame(0,true,1);
    await page.clock.runFor(100);
    await disconnect(-1);
    await page.clock.runFor(100);
    assert(await stickX()>0);
    assert.equal(await exits(),0,'stale disconnect must not terminate an active test');
    await disconnect(0);
    await page.clock.runFor(100);
    assert.equal(await exits(),1,'current disconnect must terminate immediately');
    assert.equal(await stickX(),0);
    await disconnect(0);
    await page.clock.runFor(3100);
    assert.equal(await exits(),1,'duplicate disconnect and old hold timer cannot terminate twice');
    cases.push('Only current disconnect exits once and clears live axes and hold timer');
    await startTest();
    const bKey=page.locator('.device-key[data-button-index="1"]');
    assert.equal(await bKey.count(),1);
    const bLit=()=>bKey.evaluate(el=>el.classList.contains('live'));
    for(const malformed of ['false',1,{},[false]]){
      await stampedFrame(0,malformed,0);
      await page.clock.runFor(3100);
      assert.equal(await exits(),0,'non-boolean B must never arm test-mode exit: '+JSON.stringify(malformed));
      assert.equal(await bLit(),malformed===1,'only legacy numeric one may light the preview: '+JSON.stringify(malformed));
    }
    await stampedFrame(0,true,0);
    await page.clock.runFor(3100);
    assert.equal(await exits(),1);
    cases.push('Only a boolean true on the gamepad wire can trigger the held B exit');
    const connectionFrame=(connected,delta=0)=>page.evaluate(({connected,delta})=>{
      const p=window.__fixture.power;
      window.__emit('gamepad.state',{connected,buttons:[false,true],axes:[1,0,0,0],
        inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],
        inputReceiptPowerPublicationRevision:p.publicationRevision+delta});
    },{connected,delta});
    await startTest();
    for(const value of [undefined,null,'false',0,1,{}]){
      await stampedFrame(0,true,1);
      await page.clock.runFor(500);
      await connectionFrame(value);
      await page.clock.runFor(3100);
      assert.equal(await exits(),0,'invalid connection must cancel the hold without forging a disconnect');
      assert.equal(await stickX(),0);
      assert.equal(await bLit(),false);
    }
    cases.push('Malformed current connection clears stale input without exiting test mode');
    await stampedFrame(1,false,-1);
    await connectionFrame('false',1);
    await confirmPending();
    await page.clock.runFor(100);
    assert(await stickX()<0,'malformed deferred frame must not replace a valid buffered sample');
    await stampedFrame(0,true,1);
    await page.clock.runFor(500);
    await connectionFrame(null,-1);
    await page.clock.runFor(2600);
    assert.equal(await exits(),1,'malformed stale input cannot interrupt a genuine current hold');
    cases.push('Invalid deferred and stale connections cannot replace accepted input');
    await startTest();
    await stampedFrame(0,true,1);
    await page.clock.runFor(100);
    assert(await bLit());
    await connectionFrame(false);
    await page.clock.runFor(100);
    assert.equal(await exits(),1);
    assert.equal(await bLit(),false,'disconnect overrides residual button bits');
    assert.equal(await stickX(),0,'disconnect overrides residual axis values');
    cases.push('Current disconnect wins over non-neutral fields in the last packet');
    await connectionFrame(false,1);
    await confirmPending();
    await page.clock.runFor(100);
    assert.equal(await bLit(),false);
    assert.equal(await stickX(),0);
    await stampedFrame(0,true,1);
    await page.clock.runFor(100);
    assert(await bLit());
    assert(await stickX()>0);
    cases.push('Deferred disconnect stays neutral and fresh reconnection restores live input');
    await page.evaluate(()=>window.__stopPreview());
    assert.deepEqual(await page.evaluate(()=>['power.lifecycleChanged','power.resumed','power.resume-ready','gamepad.state'].map(name=>(window.__fixture.events[name]?.size??0))),[0,0,0,0]);
    cases.push('Coalesced same-generation Ready also rebuilds the hidden preview without duplicate recovery');
  }else{
  await page.waitForFunction(()=>document.querySelector('.persona-btn.active')?.textContent==='SteamDeck');
  const baseline=await page.evaluate(()=>structuredClone(window.__fixture.settings));
  assert.deepEqual(await page.locator('.persona-btn').allTextContents(),['关闭虚拟手柄','SteamDeck','PS5','Xbox']);cases.push('current selector exposes disabled/Deck/Edge/Elite only');
  const channels=page.locator('.controller-channel-list .controller-channel');
  const output=page.locator('.controller-output-status');
  const status=output.locator('strong');
  const channel=id=>channels.and(page.locator('[data-feature="'+id+'"]'));
  const values=async()=>[await status.textContent(),await channelValue(channel('gyro')),await channelValue(channel('back'))];
  assert.equal(await output.locator('span').textContent(),'虚拟输出');
  assert.deepEqual(await channels.locator('.channel-name').allTextContents(),['背部按键','专用按键','陀螺仪']);
  assert.equal(await status.textContent(),'待确认');cases.push('saved intent alone never claims runtime success');
  const personaLabels={disabled:'关闭虚拟手柄',steamdeck:'SteamDeck','dualsense-edge':'PS5',elite:'Xbox'};
  const assertSelected=async persona=>{
    await page.waitForFunction(label=>document.querySelectorAll('.persona-btn.active').length===1&&document.querySelector('.persona-btn.active')?.textContent===label,personaLabels[persona]);
    assert.deepEqual(await page.locator('.persona-btn.active').allTextContents(),[personaLabels[persona]],'selected button must match named persona '+persona);
  };
  const assertTouchpadDefaults=async persona=>{
    await page.evaluate(persona=>window.__mountPads(persona),persona);
    const panel=page.locator('#touchpad-fixture');
    try {
      await page.waitForFunction(persona=>window.__fixture.ipcCalls.filter(call=>call.method==='screenTouchpads.get').at(-1)?.args.persona===persona,persona,{timeout:2000});
      // The native-controller profile keeps the summon overlay enabled even with touchpads off.
      assert.equal(await panel.getByRole('slider',{name:'触摸板缩放',exact:true}).inputValue({timeout:2000}),'100');
      assert.equal(await panel.getByRole('slider',{name:'触摸板显示透明度',exact:true}).inputValue({timeout:2000}),'80');
      const sliderValues=await panel.locator('.slider-val').allTextContents();assert.deepEqual(sliderValues.map(v=>v.replace(/\s/g,'')),['100%','80%']);
      assert(!/undefined|NaN/.test(await panel.textContent()),'full display defaults must survive get reply');
      cases.push(persona+' complete touchpad get reply retains real scale100/opacity80 display defaults');
    } finally { await page.evaluate(()=>window.__unmountPads()); }
  };
  const personaShot=async persona=>{
    await assertSelected(persona);
    const before=await page.locator('.persona-btn').evaluateAll(nodes=>nodes.map(n=>({label:n.textContent,active:n.classList.contains('active'),color:getComputedStyle(n).color,background:getComputedStyle(n).backgroundColor})));
    // ButtonMappingView uses 120ms color/background transitions. Finish finite
    // animations when capturing so a named screenshot shows its settled state.
    const shot=path.join(out,persona+'-steam-stopped.png');await capture(page,shot);
    const after=await page.locator('.persona-btn').evaluateAll(nodes=>nodes.map(n=>({label:n.textContent,active:n.classList.contains('active'),color:getComputedStyle(n).color,background:getComputedStyle(n).backgroundColor})));
    screenshotStates.push({persona,expectedLabel:personaLabels[persona],before,after});
    assert.deepEqual(after.filter(n=>n.active).map(n=>n.label),[personaLabels[persona]]);
    assert(after.filter(n=>!n.active).every(n=>n.color!==after.find(n=>n.active).color),'settled paint must distinguish selected persona');
  };
  const snapshot=async(persona,steamRunning,state='active')=>{
    await page.evaluate(async({persona,steamRunning,state})=>{const f=window.__fixture;if(f.nativePersona!==persona){f.nativePersona=persona;f.nativeRequestId=(f.nativeRequestId||0)+1;}window.__emit('gamepad.state',{inputReceiptPowerScope:[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence],virtualOutput:{startProtection:{requestId:f.nativeRequestId,persona,locked:false,phase:state==='suspected-failed'?'failure':'success',elapsedMs:0,remainingMs:0,maxMs:30000,settleMs:10000,verificationPending:false},hostEpoch:2,sourceCurrent:true,state,reason:state==='suspected-failed'?'transport-fault':'current-session-frame-accepted',requestedPersona:persona,boundPersona:persona,hostAlive:true,prepared:true,neutralized:true,frameAccepted:true,sourceLive:true,suppressionState:'verified',steamRunning}});await window.__tick()},{persona,steamRunning,state});await assertSelected(persona);
  };
  const temporary=async(persona,enabled=true)=>{await page.evaluate(async({persona,enabled})=>{const state={active:true,persona,virtualEnabled:enabled,gyroEnabled:enabled};window.__fixture.shortcut=state;window.__emit('input.shortcutRuntime',state);await window.__tick()}, {persona,enabled});await assertSelected(persona)};
  // Exercise the actual Vue consumer with read-only gamepad.state snapshots.
  // A generic child exit (12/13) cannot identify which dependency failed.
  const environmentNote=page.locator('.persona-block > .environment-note, .persona-block > .fault-line');
  const environmentDefaults=await page.evaluate(()=>window.__environmentInstallerDefaults);
  const environmentCases=[
    {name:'idle has no notice',setup:{driverSetup:0},none:true},
    {name:'Ready has no notice',setup:{driverSetup:2},none:true},
    {name:'Ready ignores stale installer notice',setup:{driverSetup:2,hidHideSetupNotice:5},none:true},
  ];
  for(const [driverSetup,driverSetupResult] of [[6,12],[7,13]]){
    for(const hidHideSetupNotice of [undefined,0,1,2,3,4,7,8,99,driverSetup===6?6:5]){
      environmentCases.push({name:'newer driver running: generic exit '+driverSetupResult+' with notice '+hidHideSetupNotice+' stays neutral',setup:{driverSetup,driverSetupResult,...(hidHideSetupNotice===undefined?{}:{hidHideSetupNotice})},neutral:true,pattern:/未能确认|未确认/});
    }
  }
  const customDirectory='D:\\YMCC Fixture\\redist';
  for(const [driverSetup,hidHideSetupNotice,title] of [[6,5,'缺少 HidHide 安装器'],[7,6,'HidHide 安装器校验失败']]){
    environmentCases.push({name:'confirmed installer notice '+hidHideSetupNotice+' uses reported directory',setup:{driverSetup,hidHideSetupNotice,driverSetupRedistDir:customDirectory},title,installer:customDirectory+'\\'+environmentDefaults.name});
    environmentCases.push({name:'confirmed installer notice '+hidHideSetupNotice+' reuses default directory',setup:{driverSetup,hidHideSetupNotice,driverSetupRedistDir:''},title,installer:environmentDefaults.directory+'\\'+environmentDefaults.name});
  }
  environmentCases.push(
    {name:'unverified preparation stays neutral',setup:{driverSetup:3,hidHideSetupNotice:8},neutral:true,pattern:/未能确认|未确认/},
    {name:'unknown inventory stays advisory',setup:{driverSetup:8,hidHideSetupNotice:8},neutral:true,pattern:/清单.*未识别/},
    {name:'Pending owns the existing preparation',setup:{driverSetup:1,hidHideSetupNotice:5},neutral:true,pattern:/后台正在检查并按需准备/},
    {name:'Slow observes the same installation',setup:{driverSetup:5,hidHideSetupNotice:6},neutral:true,pattern:/仍在等待本次准备结束/},
    {name:'unknown future status stays neutral',setup:{driverSetup:99,hidHideSetupNotice:5},neutral:true,pattern:/未确认/},
    {name:'reboot remains a reported fact',setup:{driverSetup:4,hidHideSetupNotice:7},title:'手柄驱动安装后需要重启',pattern:/重启 Windows/},
    {name:'reboot is preserved without an installer diagnosis',setup:{driverSetup:4,hidHideSetupNotice:8},title:'手柄驱动安装后需要重启',pattern:/重启 Windows/},
  );
  const emitEnvironment=async(setup,extra={})=>{
    await page.evaluate(async({setup,extra})=>{window.__emit('gamepad.state',{inputReceiptPowerScope:window.__fixture.lastGamepadState?.inputReceiptPowerScope,virtualOutput:window.__fixture.lastGamepadState?.virtualOutput,...setup,...extra});await window.__tick()},{setup,extra});
  };
  const writesBeforeEnvironment=await page.evaluate(()=>window.__fixture.writes.length);
  for(const height of [720,800]){
    await page.setViewportSize({width:1280,height});
    // Active runtime feedback models a usable installed/newer driver. This
    // fixture cannot prove an installed version or run a native driver.
    await snapshot('steamdeck',true);
    for(const scenario of environmentCases){
      await emitEnvironment(scenario.setup);
      const actual={viewport:{width:1280,height},name:scenario.name,setup:scenario.setup,notices:await environmentNote.allTextContents(),titles:await environmentNote.locator('strong').allTextContents(),faultLines:await page.locator('.persona-block > .fault-line').count(),buttons:await page.locator('.persona-btn').evaluateAll(nodes=>nodes.map(n=>({label:n.textContent,disabled:n.disabled}))),runtime:await status.textContent()};
      environmentStates.push(actual);
      const label=height+' '+scenario.name;
      if(scenario.none)assert.deepEqual(actual.notices,[],label);
      else{
        assert.equal(actual.notices.length,1,label);
        if(scenario.title)assert.deepEqual(actual.titles,[scenario.title],label);
        if(scenario.pattern)assert.match(actual.notices[0],scenario.pattern,label);
        if(scenario.installer)assert(actual.notices[0].includes(scenario.installer),label+' must use the snapshot/default installer path');
        if(scenario.neutral){
          if(actual.faultLines||/HidHide|缺少|校验失败/.test(actual.notices[0])){const shot=path.join(out,'environment-regression-'+height+'.png');await capture(page,shot)}
          assert.equal(actual.faultLines,0,label+' must be advisory');
          assert.doesNotMatch(actual.notices[0],/HidHide|缺少|校验失败/,label+' must not blame HidHide');
        }
      }
      assert.equal(actual.buttons.length,4,label);
      assert(actual.buttons.every(button=>!button.disabled),label+' must leave every persona selectable');
      assert.equal(actual.runtime,'已开启',label+' must preserve actual runtime success');
      cases.push('environment '+label);
    }
    await emitEnvironment({driverSetup:6,hidHideSetupNotice:8,driverSetupResult:12},{backendFaultHold:true});
    assert(await page.getByText('虚拟输出已停写',{exact:true}).isVisible(),'real backendFaultHold remains visible');
    assert.match(await page.locator('.persona-block').textContent(),/后端创建或输入输出失败/);
    assert.doesNotMatch(await page.locator('.persona-block').textContent(),/缺少 HidHide|HidHide 安装器校验失败/);
    cases.push('environment '+height+' backendFaultHold remains independent of preparation notice');
    for(const recoveryFallback of [1,2]){
      await emitEnvironment({driverSetup:2},{recoveryFallback});
      assert(await page.getByText('虚拟未恢复',{exact:true}).isVisible(),'recovery fallback remains visible');
      if(recoveryFallback===2)assert.match(await page.locator('.persona-block').textContent(),/读回：物理可用/);
      cases.push('environment '+height+' recovery fallback '+recoveryFallback+' remains visible');
    }
    await emitEnvironment({driverSetup:6,hidHideSetupNotice:8,driverSetupResult:12});
    const shot=path.join(out,'environment-neutral-'+height+'.png');await capture(page,shot);
  }
  assert.equal(await page.evaluate(()=>window.__fixture.writes.length),writesBeforeEnvironment,'environment feedback never writes settings');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings),baseline,'environment feedback preserves saved input');
  await emitEnvironment({driverSetup:2});
  await page.setViewportSize({width:1120,height:900});
  for(const persona of ['steamdeck','dualsense-edge']){
    await temporary(persona);await snapshot(persona,false);
    assert.equal(await status.textContent(),'Steam未运行');
    await page.evaluate(async()=>{window.__emit('gyro.telemetry',{sensorPresent:true});await window.__tick()});
    assert.equal(await output.getAttribute('data-tone'),'warning');assert.match(await output.getAttribute('title'),/需要 Steam/);
    assert.deepEqual(await values(),['Steam未运行','已识别体感源','待按键确认']);assert.match(await channel('gyro').getAttribute('title'),/仍需确认新鲜输入/);assert.match(await channel('back').getAttribute('title'),/总库登记：M1、M2/);
    cases.push(persona+' shows missing Steam warning, preserves gyro/back-button capabilities and follows runtime persona');
    await assertTouchpadDefaults(persona);await personaShot(persona);
    await snapshot(persona,true);assert.equal(await status.textContent(),'已开启');assert.deepEqual(await values(),['已开启','已识别体感源','待按键确认']);cases.push(persona+' returns to backend success after Steam starts');
    await snapshot(persona,null);assert.equal(await status.textContent(),'已开启');cases.push(persona+' unknown Steam state does not invent missing Steam');
    await snapshot(persona,true,'suspected-failed');assert.equal(await status.textContent(),'失败');assert.equal(await output.getAttribute('data-tone'),'warning');cases.push(persona+' retains independent backend failure');
    await temporary(persona,false);await snapshot(persona,false);assert.equal(await status.textContent(),'未开启');assert.equal(await output.getAttribute('data-tone'),'off');cases.push(persona+' disabled runtime is off, not missing Steam');
  }
  await temporary('elite');await snapshot('elite',false);assert.equal(await status.textContent(),'已开启');
  await page.evaluate(async()=>{window.__emit('gyro.telemetry',{sensorPresent:true});await window.__tick()});
  assert.deepEqual(await values(),['已开启','已识别体感源','待按键确认']);await assertTouchpadDefaults('elite');cases.push('Xbox is unaffected by missing Steam');
  await temporary('disabled',false);await snapshot('disabled',false);assert.deepEqual(await values(),['未开启','需虚拟手柄','待按键确认']);await assertTouchpadDefaults('disabled');cases.push('disabled runtime selects close-output button without claiming capability');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings),baseline);assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);cases.push('runtime feedback never writes saved configuration');
  // controllerPersona.ts performs one-way settings migration. Retired identities
  // must not reappear as selectable buttons, including disabled saved requests.
  for(const [old,current,label] of [['xbox360','elite','Xbox'],['dualshock4','dualsense-edge','PS5'],['dualsense','dualsense-edge','PS5']])for(const enabled of [false,true]){
    await page.evaluate(({old,enabled})=>{const f=window.__fixture;f.shortcut=null;f.settings=window.__normalize({input:{outputTarget:{persona:old,buttonMappingEnabled:enabled,descriptorHash:'retired'}}});window.__mount('controller')},{old,enabled});
    await page.waitForFunction(label=>document.querySelector('.persona-btn.active')?.textContent===label,label);
    await assertSelected(current);assert.deepEqual(await page.locator('.persona-btn').allTextContents(),['关闭虚拟手柄','SteamDeck','PS5','Xbox']);
    const saved=await page.evaluate(()=>window.__fixture.settings.input.outputTarget);
    assert.equal(saved.persona,current);assert.equal(saved.buttonMappingEnabled,enabled);assert.equal(saved.descriptorHash,null);
    assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);cases.push(old+' migrates only to '+current+' without hydration writes; enabled='+enabled);
  }
  await page.evaluate(baseline=>{window.__fixture.settings=structuredClone(baseline);window.__fixture.shortcut=null;window.__mount('gyro')},baseline);
  // GyroMotionView's current 输出到 field moved from row 5 to row 12.
  // Bind to its semantic field, preserving left/right order and saved values.
  const stick=page.locator('.field').filter({has:page.getByText('输出到',{exact:true})}).locator('.seg');
  await page.waitForFunction(()=>[...document.querySelectorAll('.field')].some(field=>field.querySelector(':scope > span')?.textContent==='输出到'&&field.querySelector('button.active')?.textContent?.trim()==='右摇杆'));
  assert.equal(await stick.count(),1);
  assert.deepEqual(await stick.locator('button .seg-main').allTextContents(),['左摇杆','右摇杆']);
  const positions=await stick.locator('button').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().x));assert(positions[0]<positions[1]);
  assert.equal(await page.evaluate(()=>window.__fixture.writes.length),0);assert.deepEqual(await page.evaluate(()=>window.__fixture.settings),baseline);cases.push('gyro UI places left before right while saved right selection and hydration remain unchanged');
  const gyroShot=path.join(out,'gyro-left-right-layout.png');await capture(page,gyroShot,true);
  await stick.getByRole('button',{name:'左摇杆',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.settings.input.gyroMotion.outputStick==='left');cases.push('left UI still saves left output value');
  await stick.getByRole('button',{name:'右摇杆',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.settings.input.gyroMotion.outputStick==='right');cases.push('right UI still saves right output value');
  const writesBeforePreview=await page.evaluate(()=>window.__fixture.writes.length);
  // GamepadVisualizer now uses ControllerDeviceDiagram/ControllerVectorArtwork.
  // controllerDiagramData.json supplies these exact display travel distances;
  // test real SVG translations rather than the removed fallback circle centers.
  const geometry={'steamdeck':{diagram:'steamdeck',travel:[14,14]},'dualsense-edge':{diagram:'ps5',travel:[20.04,22.01486268174475]},elite:{diagram:'xbox',travel:[19.98,19.98]}};
  const models=JSON.parse(source(path.join(root,'src/bridge/controllerDiagramData.json')));
  const nodes=model=>model.nodes.flatMap(function walk(n){return [n,...(n.children||[]).flatMap(walk)]});
  const coords=()=>page.locator('.device-vector [data-stick]').evaluateAll(nodes=>nodes.map(n=>{const m=n.transform.baseVal.consolidate()?.matrix;return {stick:+n.dataset.stick,x:m?.e??0,y:m?.f??0}}).sort((a,b)=>a.stick-b.stick));
  const sendAxes=async (axes,pressed=false)=>page.evaluate(async ({axes,pressed})=>{const p=window.__fixture.power;window.__emit('gamepad.state',{inputReceiptPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],connected:true,name:'Validation Controller',buttons:pressed?Array.from({length:12},(_,i)=>i===10||i===11):[],axes});await window.__tick()},{axes,pressed});
  const stickFills=()=>page.locator('.device-vector [data-stick]').evaluateAll(nodes=>nodes.map(n=>Array.from(n.querySelectorAll('path'),path=>getComputedStyle(path).fill)));
  const close=(actual,expected)=>assert(Math.abs(actual-expected)<1e-5,'SVG translation '+actual+' != '+expected);
  for(const [persona,{diagram,travel}] of Object.entries(geometry)){
    const stickNodes=nodes(models[diagram]).filter(n=>n.stick!=null);assert.equal(stickNodes.length,2);for(const n of stickNodes)assert.deepEqual(n.travel,travel,'source-backed preview travel changed');
    await page.evaluate(persona=>window.__mount('preview',persona),persona);
    assert.equal(await page.locator('.device-diagram').getAttribute('data-diagram-persona'),diagram);
    await sendAxes([0,0,0,0]);const neutral=await coords();assert.deepEqual(neutral,[{stick:0,x:0,y:0},{stick:1,x:0,y:0}]);
    if(diagram==='steamdeck'){
      const clear=[['none','none'],['none','none']];
      assert.deepEqual(await stickFills(),clear,'both Deck stick caps must show the background');
      await sendAxes([1,0,-1,0]);assert.deepEqual(await stickFills(),clear,'axis movement must not make the Deck sticks opaque');
      await sendAxes([1,0,-1,0],true);assert.deepEqual(await stickFills(),[['rgb(72, 151, 210)','none'],['rgb(72, 151, 210)','none']]);
      await sendAxes([0,0,0,0]);assert.deepEqual(await stickFills(),clear,'releasing L3/R3 must restore transparency');
      cases.push('both Deck sticks are transparent when idle or moving and highlight only while pressed');
    }
    for(const axes of [[0,1,0,1],[0,-1,0,-1],[1,0,-1,0],[0,1,0,-1],[0.25,0.125,-0.25,-0.125]]){
      await sendAxes(axes);const drawn=await coords();assert.equal(drawn.length,2);
      for(let i=0;i<2;i++){close(drawn[i].x,neutral[i].x+axes[i*2]*travel[0]);close(drawn[i].y,neutral[i].y-axes[i*2+1]*travel[1])}
      cases.push(persona+' both actual SVG stick caps retain display-only X/Y for '+axes.join(','));
    }
    await sendAxes([0,1,0,-1]);const previewShot=path.join(out,persona+'-stick-left-up-right-down.png');await capture(page,previewShot);
    const visible=await coords();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.hidden')));
    await sendAxes([1,0,-1,0]);await sendAxes([0,-1,0,1]);assert.deepEqual(await coords(),visible);
    await page.evaluate(async()=>{window.dispatchEvent(new CustomEvent('ipc:window.shown'));await window.__tick()});const resumed=await coords();
    close(resumed[0].y,neutral[0].y+travel[1]);close(resumed[1].y,neutral[1].y-travel[1]);close(resumed[0].x,0);close(resumed[1].x,0);cases.push(persona+' hidden preview freezes both sticks and resumes only the latest sample with corrected Y');
    await sendAxes([0,0,0,0]);assert.deepEqual(await coords(),neutral);cases.push(persona+' neutral returns both sticks to unchanged centers');
  }
  assert.equal(await page.evaluate(()=>window.__fixture.writes.length),writesBeforePreview);cases.push('preview never changes settings');
  }
  const windowCalls=await page.evaluate(()=>window.__fixture.apiCalls);
  if(gyroWakeOnly){
    const owners=[0,2,4,5].map(index=>windowCalls[index]?.owner);
    for(const id of owners)assert.match(id,/^gyro-simulation-/);
    assert.equal(new Set(owners).size,4);
    const pairs=owners.map(owner=>[
      {method:'window.controllerEditorWidth',owner,on:true,scale:2,current:true},
      {method:'window.controllerEditorWidth',owner,on:false,scale:null,current:null}
    ]);
    assert.deepEqual(windowCalls,[...pairs[0],...pairs[1],pairs[2][0],pairs[3][0],pairs[2][1],pairs[3][1]],
      'only paired simulation width requests with current acquisition permits');
  }else assert.deepEqual(windowCalls,[],'no window/shell APIs requested');
  assert(!Object.keys(result.metafile.inputs).some(p=>/(^|[/\\])src[/\\]bridge[/\\]ipc\.ts$/.test(p)),'real native bridge was not bundled');
  for(const binding of sources.values())assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,binding.path))).digest('hex'),binding.sha256,'source drift: '+binding.path);
  assert.deepEqual(errors,[],'no browser runtime errors');
  if(requested)observations=await page.evaluate(()=>({requests:window.__fixture.requests,ipcCalls:window.__fixture.ipcCalls,touchpads:window.__fixture.touchpads,apiCalls:window.__fixture.apiCalls,writes:window.__fixture.writes,input:window.__fixture.settings.input}));
  passed=true;
}catch(error){failure={name:error.name,message:error.message,stack:error.stack};throw error}
finally{
  let cleanupError;
  for(const close of [()=>browser?.close(),()=>browserServer?.close()])try{await close()}catch(error){cleanupError=String(error);passed=false}
  try{if(server?.listening)await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}catch(error){cleanupError=String(error);passed=false}
  const bindings=[...sources.values()].map(binding=>({...binding,endSha256:createHash('sha256').update(fs.readFileSync(path.join(root,binding.path))).digest('hex')}));
  const sourceError=bindings.every(b=>b.sha256===b.endSha256)?null:'source changed before final cleanup';if(sourceError)passed=false;
  if(requested){
  fs.writeFileSync(path.join(out,'source-bindings.json'),JSON.stringify({sources:bindings,unchanged:!sourceError},null,2));
  if(observations)fs.writeFileSync(path.join(out,'fixture-observations.json'),JSON.stringify(observations,null,2));
  fs.writeFileSync(path.join(out,'persona-screenshot-states.json'),JSON.stringify(screenshotStates,null,2));
  fs.writeFileSync(path.join(out,'environment-states.json'),JSON.stringify(environmentStates,null,2));
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({pass:passed,cases,screenshots,errors,failure,cleanupError,sourceError,hardwareOperations:0,scope:'actual current controller/gyro/preview components; in-memory base-editor/CAS/IPC only; no per-game ownership or native delivery claim'},null,2));
  fs.writeFileSync(path.join(out,'process-exit.json'),JSON.stringify({browserPid,httpPort,browserConnected:browser?.isConnected()??false,httpListening:server?.listening??false,cleanupError:cleanupError??null},null,2));
  }
  if((cleanupError||sourceError)&&!failure)throw Error(cleanupError||sourceError);
  if(passed){console.log('CONTROLLER_DISPLAY_BROWSER_PASS cases='+cases.length+' hardwareOperations=0 rendered='+rendered+' sourceChecks='+sources.size+' reports='+(requested?'explicit':'none'));if(requested)console.log(screenshots.join('\n'))}
}
}
