// Real Vue controls + production gamepad engine in Chromium. All storage and
// Steam IPC is memory-only; this test never changes Steam or installed YMCC.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import {captureBootFixturePng,fixtureOutputDirectory,launchBootBrowser,reserveBootFixtureReport,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild'),{parse,compileScript,compileStyle}=req('vue/compiler-sfc');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const loadChromium=()=>createRequire(path.join(runtime,'_screen-touchpads-polish.cjs'))('playwright').chromium;
const requestedOut=process.env.YEMAN_SCREEN_TOUCHPADS_POLISH_VALIDATION;
const reportName='browser-verification.json';
let out=null,receipt;
const record=result=>{assert.equal(receipt,undefined,'Duplicate screen browser receipt');receipt=result;};
const capture=(page,name,options)=>out?captureBootFixturePng(page,out,name,options):undefined;
const selected=process.argv.includes('--auto-hide-relative-only'),steamAllOnly=process.argv.includes('--steam-all-only'),presetOnly=process.argv.includes('--preset-defaults-only');
const choicesOnly=process.argv.includes('--choice-feedback-only');
const slidersOnly=process.argv.includes('--slider-feedback-only');
const masterOnly=process.argv.includes('--master-feedback-only');
const wakeOnly=process.argv.includes('--wake-readback-only');
const feedbackOnly=choicesOnly||slidersOnly||masterOnly;
if([selected,steamAllOnly,presetOnly,choicesOnly,slidersOnly,masterOnly,wakeOnly].filter(Boolean).length>1)throw Error('Select exactly one screen scope');
if(process.argv.slice(2).some(arg=>!['--auto-hide-relative-only','--steam-all-only','--preset-defaults-only','--master-feedback-only','--choice-feedback-only','--slider-feedback-only','--wake-readback-only'].includes(arg)))throw Error('Unknown screen touchpad case selection');
if(requestedOut!==undefined){
 out=fixtureOutputDirectory(requestedOut);
 fs.mkdirSync(out,{recursive:true});
 reserveBootFixtureReport(out,reportName,'Screen touchpad browser',{suite:'screen-touchpads-browser'},[],{screenshots:true});
}
if(process.env.SELENIUM_REMOTE_URL)throw Error('Screen touchpad browser fixture requires a local browser');
const css=[fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')],cases=[],errors=[];
const mocks={
 'feedback-power':`export const getSharedPowerLifecycle=()=>({known:true,publicationRevision:1,...window.__fixture.padPower});
 export const isUiPowerReady=state=>state?.phase==='ready';
 export const sharedPowerWriteScope=state=>isUiPowerReady(state)?[state.generation,state.suspendSerial,state.observedNotificationSequence]:null;
 export const sharedPowerOperationKey=state=>sharedPowerWriteScope(state)?.join(':');
 export function captureSharedPowerPublicationPermit(){const state=getSharedPowerLifecycle(),powerScope=sharedPowerWriteScope(state);return powerScope?{wire:{powerScope,powerPublicationRevision:state.publicationRevision},current:()=>{const live=getSharedPowerLifecycle();return sharedPowerOperationKey(live)===sharedPowerOperationKey(state)&&live.publicationRevision===state.publicationRevision;}}:null;}
 export async function confirmSharedPowerPublication(permit,signal){
  if(signal?.aborted||!permit?.current())return false;
  await Promise.resolve();
  const live=getSharedPowerLifecycle(),scope=sharedPowerWriteScope(live);
  return !signal?.aborted&&permit.current()&&live.known===true&&!live.scopeReadbackPending&&
   !!scope&&scope.every((part,i)=>part===permit.wire.powerScope[i])&&live.publicationRevision===permit.wire.powerPublicationRevision;
 }
 export function onSharedPowerLifecycle(fn,options){const listener=()=>fn(getSharedPowerLifecycle());const recheck=()=>options?.onReadyRecheck?.(getSharedPowerLifecycle());window.addEventListener('fixture:pad-power',listener);window.addEventListener('fixture:pad-recheck',recheck);listener();return()=>{window.removeEventListener('fixture:pad-power',listener);window.removeEventListener('fixture:pad-recheck',recheck);};}`,
 '@/router':`export const ROUTES=[];`,
 '@/bridge/uiSettings':`export function getUiSetting(key){return key==='windowPlacement'?(window.__windowPlacement||'right'):undefined} export async function loadUiSettings(){}` ,
 '@/bridge/performanceSchedule':`export async function loadPerformanceSchedule(){return {enabled:false}}`,
 '@/bridge/yeman':`export async function summonGet(){return {enabled:true}}`,
 '@/robust/frontendDiagnostics':`export function reportFrontendError(){} export function reportFrontendTrace(){} export function observeGamepadOverlaySessionEntry(){}`,
 '@/bridge/ipc':`export const isNativeRuntime=true;
export class IpcRemoteError extends Error {}
 export function emitNativeEvent(type,detail){window.dispatchEvent(new CustomEvent('native:'+type,{detail}))}
 export function on(type,fn){const cb=e=>fn(e.detail);window.addEventListener('ipc:'+type,cb);return ()=>window.removeEventListener('ipc:'+type,cb)}
 function padState(persona){const f=window.__fixture;return {...structuredClone(f.padProfiles[persona]),persona,ok:true,available:true,visible:f.padProfiles[persona].enabled,
 steamDeckAvailable:persona==='steamdeck'&&f.currentPersona==='steamdeck'&&f.targetEnabled,
 ps5Available:persona==='dualsense-edge'&&['dualsense-edge','dualsense'].includes(f.currentPersona)&&f.targetEnabled,
 ps4Available:persona==='dualsense-edge'&&f.currentPersona==='dualshock4'&&f.targetEnabled};}
 export async function invoke(type,args,options){const f=window.__fixture;
 if(type==='steam.settings.get'&&args.scope==='mouse')return structuredClone(f.steam);
 if(type==='steam.settings.set'&&Number.isInteger(args.mousePercent)){f.savedSteam.push(args.mousePercent);f.steam={...f.steam,percent:args.mousePercent,appliedLive:true};return structuredClone(f.steam)}
 if(type==='screenTouchpads.get'){
  f.padReads=(f.padReads||0)+1;if(f.padReadUnavailable)throw Error('fixture read unavailable');
  const state=padState(args.persona);
  if(f.holdPadRead){f.holdPadRead=false;f.heldPadReadSignal=options?.signal;if(await new Promise(resolve=>f.finishPadRead=resolve)==='fail')throw Error('held status read failed');}
  return state;
 }
 if(type==='screenTouchpads.set'){
  const {powerScope,...request}=args;
  const p=f.padPower;
  if(JSON.stringify(powerScope)!==JSON.stringify([p.generation,p.suspendSerial,p.observedNotificationSequence]))throw Error('Bad touchpad write scope in browser fixture');
  f.savedPads.push(structuredClone(request));
  const outcome=f.holdMaster ? await new Promise(resolve=>f.finishMaster=resolve) : 'ok';
  if(outcome==='failed')return {ok:false,settingsSaved:false,reason:'settings-write-failed'};
  if(outcome==='wrong-value')return {...padState(args.persona),settingsSaved:true};
  if(outcome==='wrong-profile')return {...padState('elite'),settingsSaved:true};
  if(outcome==='not-saved')return {...padState(args.persona),...args.config,settingsSaved:false};
  Object.assign(f.padProfiles[args.persona],args.config);
  if(args.config.layout!==undefined)f.padProfiles[args.persona].enabled=args.config.layout!=='off';
  const value={...padState(args.persona),settingsSaved:true};
  if(outcome==='apply-failed')return {...value,ok:false,reason:'native-apply-failed'};
  return value;
 }
 throw new Error('Unexpected production IPC: '+type);}`,
};
const fixture=`<script setup lang="ts">
import {ref} from 'vue';import Steam from './src/components/SteamDeckMouseSensitivity.vue';import Pads from './src/components/ScreenTouchpadsSettings.vue';import Slider from './src/components/Slider.vue';import BootFields from './src/components/BootModeFields.vue';
const disabled=ref(false),regular=ref(50),persona=ref('steamdeck'),targetEnabled=ref(true);const preset=ref();window.__setPreset=(p,c)=>{preset.value=c;window.__setPersona(p,false)};function savePreset(c){window.__fixture.presetUpdates.push({persona:persona.value,config:structuredClone(c)});preset.value=c;}window.__disableSteam=v=>disabled.value=v;
const boot=ref();window.__setBoot=c=>{boot.value=c;};function saveBoot(c){const snapshot=structuredClone(JSON.parse(JSON.stringify(c)));window.__fixture.bootUpdates.push(snapshot);boot.value=c;}
window.__setPersona=(p,on=true)=>{window.__fixture.currentPersona=p;window.__fixture.targetEnabled=on;persona.value=p;targetEnabled.value=on;};
</script><template><section><Steam :disabled="disabled"/><BootFields v-if="boot" module="touch" :value="boot" :persona="persona" :disabled="false" :support="{}" :apps="[]" @change="saveBoot"/><Pads v-else :preset-config="preset" @preset-update="savePreset" :key="persona" :persona="persona" :steam-deck-enabled="persona==='steamdeck' && targetEnabled" :ps5-enabled="['dualsense-edge','dualsense','dualshock4'].includes(persona) && targetEnabled"/><Slider v-model="regular" label="普通滑条" :min="0" :max="100" :step="5"/></section></template>`;
function compile(source,filename,resolveDir){const {descriptor,errors}=parse(source,{filename});assert.equal(errors.length,0);const id='data-v-'+createHash('sha256').update(filename).digest('hex').slice(0,8);let script=compileScript(descriptor,{id,inlineTemplate:true}).content;for(const style of descriptor.styles){const c=compileStyle({source:style.content,id,scoped:style.scoped});assert.equal(c.errors.length,0);css.push(c.code)}script=script.replace('export default','const _component=')+`\n_component.__scopeId=${JSON.stringify(id)};export default _component;`;return {contents:script,loader:'ts',resolveDir};}
const entry=compile(fixture,'screen-touchpads-polish.vue',root);
const bundle=await build({stdin:{...entry,contents:entry.contents.replace('export default _component;',`
import {createApp} from 'vue';import {startGamepad} from './src/gamepad/engine.ts';import {screenTouchpadDefaults} from './src/bridge/screenTouchpads.ts';
import {bindKeyFeedbackDocument,readKeyFeedback,withKeyFeedbackInputPower} from './src/bridge/keyFeedback';
import {withGamepadActivation} from './src/gamepad/activationEvidence';
window.__fixture={steam:{ok:true,available:true,percent:100,pending:false,steamRunning:true,liveAvailable:true},pads:{...screenTouchpadDefaults('steamdeck'),ok:true,available:true,visible:true},savedSteam:[],savedPads:[],presetUpdates:[],currentPersona:'steamdeck',targetEnabled:true};
window.__fixture.padProfiles=Object.fromEntries(['disabled','steamdeck','dualsense-edge','elite'].map(p=>[p,screenTouchpadDefaults(p)]));
window.__fixture.padPower={phase:'ready',generation:7,suspendSerial:2,observedNotificationSequence:11};
${feedbackOnly ? `
const f=window.__fixture;f.sounds=[];f.holdMaster=true;
f.pressMaster=element=>withKeyFeedbackInputPower([7,2,11],undefined,()=>withGamepadActivation(element,()=>element.click()));
window.addEventListener('native:keyFeedback.sound',event=>f.sounds.push(event.detail));
bindKeyFeedbackDocument('pad-master',readKeyFeedback(undefined));` : ''}
createApp(_component).mount('#app');startGamepad({router:{currentRoute:{value:{path:'/button-mapping'}},push:async()=>{}}});`)},bundle:true,write:false,format:'iife',platform:'browser',loader:{'.svg':'dataurl','.png':'dataurl'},alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'actual-screen-touchpads-controls',setup(b){b.onResolve({filter:/.*/},args=>{if((args.path==='@/bridge/powerLifecycleState'&&/[/\\](ScreenTouchpadsSettings|SteamDeckMouseSensitivity)\.vue$/.test(args.importer))||(args.path==='./powerLifecycleState'&&/(?:steamDeckMouse|screenTouchpads)\.ts$/.test(args.importer))||(feedbackOnly&&args.path==='./powerLifecycleState'&&args.importer.endsWith('keyFeedback.ts')))return {path:'feedback-power',namespace:'mock'};const key=args.path==='./ipc' && /src[/\\]bridge[/\\]/.test(args.importer)?'@/bridge/ipc':args.path;return mocks[key]?{path:key,namespace:'mock'}:undefined});b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));b.onLoad({filter:/\.vue$/},args=>compile(fs.readFileSync(path.normalize(args.path)===path.join(root,'src/components/ScreenTouchpadsSettings.vue')&&process.env.YMCC_SCREEN_TOUCHPAD_COMPONENT_SOURCE?process.env.YMCC_SCREEN_TOUCHPAD_COMPONENT_SOURCE:args.path,'utf8'),args.path,path.dirname(args.path)));}}]});
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${css.join('\n')}body{margin:0;padding:20px;background:var(--bg-solid);color:var(--text);font-family:system-ui}section{max-width:520px}button.focused,input.focused{outline:2px solid var(--accent)}</style><div id="app"></div><script src="/fixture.js"></script></html>`;
const server=createServer((r,res)=>{res.setHeader('Content-Type',r.url==='/fixture.js'?'text/javascript':'text/html;charset=utf-8');res.end(r.url==='/fixture.js'?bundle.outputFiles[0].text:html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browserRun;
try{browserRun=await launchBootBrowser(loadChromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});const page=await browserRun.browser.newPage({viewport:{width:680,height:820},hasTouch:true});page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:${server.address().port}`);
 const steam=page.locator('input[aria-label="SteamDeck鼠标灵敏度"]');await steam.waitFor();await page.waitForFunction(()=>!document.querySelector('input[aria-label="SteamDeck鼠标灵敏度"]').disabled);
 async function switchPersona(persona,on=true){await page.evaluate(([p,on])=>window.__setPersona(p,on),[persona,on]);await page.waitForTimeout(70);await page.evaluate(()=>{const f=window.__fixture,p=['dualsense','dualshock4'].includes(f.currentPersona)?'dualsense-edge':f.currentPersona;window.dispatchEvent(new CustomEvent('ipc:screenTouchpads.updated',{detail:{...f.padProfiles[p],persona:p,ok:true,available:true,visible:f.padProfiles[p].enabled,steamDeckAvailable:p==='steamdeck'&&f.targetEnabled,ps5Available:['dualsense-edge','dualsense'].includes(f.currentPersona)&&f.targetEnabled,ps4Available:f.currentPersona==='dualshock4'&&f.targetEnabled}}))});assert.equal(await page.locator('.screen-touchpads-bubble').count(),1)}
 async function controlValue(label){return page.locator(`button[aria-label="${label}"]`).innerText()}
 async function chooseControl(label,option){const trigger=page.locator(`button[aria-label="${label}"]`);await trigger.click();await page.locator('.dd-menu:visible').last().getByRole('option',{name:option,exact:true}).click();await page.waitForTimeout(90)}
 async function action(name){await page.evaluate(name=>window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action:name}})),name);await page.waitForTimeout(30)}
 async function runAutoHideRelative(){
 // Default and option persistence use the real dropdown, config validator and bridge.
 const hideLabel='触摸板和专用按键自动隐藏';
 for(const persona of ['disabled','steamdeck','dualsense-edge','elite']){
  await switchPersona(persona);assert.equal(await controlValue('呼出YeManCC控制中心位置'),'对侧【左侧】呼出');
  cases.push({name:persona+'-summon-default-opposite-left',ok:true});
 }
 await page.evaluate(()=>{window.__windowPlacement='left';window.dispatchEvent(new Event('ui-settings:changed'));});
 assert.equal(await controlValue('呼出YeManCC控制中心位置'),'对侧【右侧】呼出');
 await chooseControl('呼出YeManCC控制中心位置','同侧【左侧】呼出');
 assert.equal(await page.evaluate(()=>window.__fixture.padProfiles.elite.summonPosition),'same');
 await page.evaluate(()=>{window.__windowPlacement='right';window.dispatchEvent(new Event('ui-settings:changed'));});
 assert.equal(await controlValue('呼出YeManCC控制中心位置'),'同侧【右侧】呼出');
 await chooseControl('呼出YeManCC控制中心位置','对侧【左侧】呼出');
 cases.push({name:'same-and-opposite-labels-follow-global-window-side',ok:true});

 for(const persona of ['disabled','steamdeck','dualsense-edge','elite']){
  await switchPersona(persona);assert.equal(await controlValue(hideLabel),'15秒');
  cases.push({name:persona+'-auto-hide-default-15-seconds',ok:true});
 }
 await switchPersona('steamdeck');
 for(const seconds of [1,3,5,10,15,30,45,60,120,0]){
  await chooseControl(hideLabel,seconds===0?'关闭':seconds+'秒');
  assert.equal(await page.evaluate(()=>window.__fixture.padProfiles.steamdeck.autoHideSeconds),seconds);
  await switchPersona('dualsense-edge');assert.equal(await controlValue(hideLabel),'15秒');
  await switchPersona('steamdeck');assert.equal(await controlValue(hideLabel),seconds===0?'关闭':seconds+'秒');
  cases.push({name:'auto-hide-'+seconds+'-seconds-persists-across-persona-switch',ok:true});
 }
 }
 if(wakeOnly){
  await page.evaluate(()=>{window.__fixture.padReadUnavailable=true;window.__setPersona('elite',true);});
  const master=page.getByRole('switch',{name:'触控板总开关'});
  await page.getByText('fixture read unavailable',{exact:true}).waitFor();
  assert.equal(await master.isDisabled(),true);
  const before=await page.evaluate(()=>{
   const f=window.__fixture;
   f.padPower={phase:'suspending',generation:8,suspendSerial:3,observedNotificationSequence:12};
   window.dispatchEvent(new Event('fixture:pad-power'));
   return f.padReads;
  });
  await page.evaluate(()=>{
   const f=window.__fixture;f.padReadUnavailable=false;f.padPower={...f.padPower,phase:'ready'};
   window.dispatchEvent(new Event('fixture:pad-power'));
  });
  await page.waitForFunction(()=>!document.querySelector('[aria-label="触控板总开关"]').disabled,undefined,{timeout:1500});
  await page.evaluate(()=>window.dispatchEvent(new Event('fixture:pad-power')));
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[before+1,0]);
  await page.evaluate(()=>{
   const f=window.__fixture;f.holdPadRead=true;
   f.padPower={phase:'ready',generation:9,suspendSerial:4,observedNotificationSequence:13};
   window.dispatchEvent(new Event('fixture:pad-power'));
  });
  await page.waitForFunction(()=>typeof window.__fixture.finishPadRead==='function');
  await page.evaluate(()=>{
   const f=window.__fixture;f.padProfiles.elite.masterEnabled=false;
   f.padPower={phase:'ready',generation:10,suspendSerial:5,observedNotificationSequence:14};
   window.dispatchEvent(new Event('fixture:pad-power'));
  });
  await page.waitForFunction(()=>document.querySelector('[aria-label="触控板总开关"]').getAttribute('aria-checked')==='false');
  assert.equal(await page.evaluate(()=>window.__fixture.heldPadReadSignal?.aborted),true);
  await page.evaluate(async()=>{window.__fixture.finishPadRead();await new Promise(requestAnimationFrame);});
  assert.equal(await master.getAttribute('aria-checked'),'false');
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[before+3,0]);
  const heldReads=await page.evaluate(()=>{
   const f=window.__fixture;f.holdPadRead=true;delete f.finishPadRead;window.__setPersona('disabled',true);return f.padReads;
  });
  await page.waitForFunction(()=>typeof window.__fixture.finishPadRead==='function');
  await page.evaluate(()=>{
   window.dispatchEvent(new Event('fixture:pad-recheck'));
   window.__fixture.finishPadRead('fail');
  });
  await page.waitForFunction(()=>!document.querySelector('[aria-label="触控板总开关"]').disabled,undefined,{timeout:1500});
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[heldReads+2,0]);
  const saveReads=await page.evaluate(()=>{
   const f=window.__fixture;f.holdMaster=true;return f.padReads;
  });
  await master.click();
  await page.waitForFunction(()=>typeof window.__fixture.finishMaster==='function');
  await page.evaluate(()=>{
   const f=window.__fixture;
   f.padPower={phase:'suspending',generation:11,suspendSerial:6,observedNotificationSequence:15};
   window.dispatchEvent(new Event('fixture:pad-power'));
   f.padPower={...f.padPower,phase:'ready'};
   window.dispatchEvent(new Event('fixture:pad-power'));
  });
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[saveReads,1]);
  const beforeOldSaveReply=await master.getAttribute('aria-checked');
  await page.evaluate(()=>{
   const f=window.__fixture;delete f.finishPadRead;f.holdPadRead=true;f.finishMaster('ok');
  });
  await page.waitForFunction(()=>typeof window.__fixture.finishPadRead==='function');
  assert.equal(await master.getAttribute('aria-checked'),beforeOldSaveReply,'an old save receipt cannot update controls before the new Ready read');
  await page.evaluate(()=>window.__fixture.finishPadRead());
  await page.waitForFunction(()=>!document.querySelector('[aria-label="触控板总开关"]').disabled);
  assert.notEqual(await master.getAttribute('aria-checked'),beforeOldSaveReply,'the current read shows the persisted setting');
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[saveReads+1,1]);
  await page.evaluate(()=>{delete window.__fixture.finishMaster;delete window.__fixture.finishPadRead;});
  await master.click();
  await page.waitForFunction(()=>typeof window.__fixture.finishMaster==='function');
  await page.evaluate(()=>{
   const f=window.__fixture;f.holdPadRead=true;f.finishMaster('failed');
  });
  await page.waitForFunction(()=>typeof window.__fixture.finishPadRead==='function');
  await page.evaluate(()=>{
   const f=window.__fixture;
   f.padPower={phase:'suspending',generation:12,suspendSerial:7,observedNotificationSequence:16};
   window.dispatchEvent(new Event('fixture:pad-power'));
  });
  assert.equal(await page.evaluate(()=>window.__fixture.heldPadReadSignal?.aborted),true,'new suspend cancels failed-save readback');
  await page.evaluate(()=>{
   const f=window.__fixture;f.padProfiles.disabled.masterEnabled=false;
   f.padPower={...f.padPower,phase:'ready'};
   window.dispatchEvent(new Event('fixture:pad-power'));
  });
  await page.waitForFunction(()=>{
   const el=document.querySelector('[aria-label="触控板总开关"]');return !el.disabled&&el.getAttribute('aria-checked')==='false';
  },undefined,{timeout:1500});
  await page.evaluate(async()=>{window.__fixture.finishPadRead();await new Promise(requestAnimationFrame);});
  assert.equal(await master.getAttribute('aria-checked'),'false');
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[saveReads+3,2]);
  await page.evaluate(()=>delete window.__fixture.finishMaster);
  await master.click();
  await page.waitForFunction(()=>typeof window.__fixture.finishMaster==='function');
  await page.evaluate(async()=>{
   const f=window.__fixture;
   f.padPower={phase:'suspending',generation:13,suspendSerial:8,observedNotificationSequence:17};
   window.dispatchEvent(new Event('fixture:pad-power'));
   f.finishMaster('failed');
   await new Promise(requestAnimationFrame);
  });
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[saveReads+3,3]);
  await page.evaluate(()=>{
   const f=window.__fixture;f.padPower={...f.padPower,phase:'ready'};
   window.dispatchEvent(new Event('fixture:pad-power'));
  });
  await page.waitForFunction(()=>!document.querySelector('[aria-label="触控板总开关"]').disabled);
  assert.deepEqual(await page.evaluate(()=>[window.__fixture.padReads,window.__fixture.savedPads.length]),[saveReads+4,3]);
  assert.deepEqual(errors,[]);
  record({ok:true,selection:'wake-readback-only',cases:['public Ready repairs a failed live read once with zero writes','a newer Ready cancels a held old read and rejects its stale reply','same-scope Ready recheck survives an in-flight read failure','Ready during a submitted save queues one read after settlement','new suspend cancels failed-save readback and the next Ready recovers without replaying the save','save failure delivered during suspend waits for Ready before readback'],errors});
 }else if(slidersOnly){
  page.setDefaultTimeout(6000);
  const writes=()=>page.evaluate(()=>structuredClone(window.__fixture.savedPads));
  const sounds=()=>page.evaluate(()=>window.__fixture.sounds);
  const clear=()=>page.evaluate(()=>{window.__fixture.sounds.length=0;});
  const expected=(...cues)=>cues.map(cue=>({cue,document:'pad-master',power:[7,2,11]}));
  const pad=async (action,stamp=[7,2,11])=>{
   await clear();
   await page.evaluate(([action,stamp])=>window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,repeat:false,provenance:{keyFeedbackPower:stamp}}})),[action,stamp]);
   await page.evaluate(()=>new Promise(requestAnimationFrame));
   return sounds();
  };
  const range=label=>page.getByRole('slider',{name:label,exact:true});
  const finish=()=>page.evaluate(()=>{const f=window.__fixture;const done=f.finishMaster;delete f.finishMaster;done('ok');});
  const ready=label=>page.waitForFunction(label=>[...document.querySelectorAll('input[type=range]')].some(el=>!el.disabled&&el.getAttribute('aria-label')===label),label);
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.finishMaster==='function');
  await page.evaluate(()=>{window.__fixture.holdMaster=false;});
  await chooseControl('左触摸板映射模式','模拟鼠标');
  await page.evaluate(()=>{window.__fixture.holdMaster=true;});
  for(const height of [720,800]){
   await page.setViewportSize({width:1280,height});
   for(const [label,key] of [['触摸板缩放','scale'],['触摸板显示透明度','transparency'],['触摸板鼠标灵敏度','mouseSensitivity']]){
    const slider=range(label),before=(await writes()).length;
    await ready(label);
    const start=Number(await slider.inputValue());
    await slider.focus();assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
    assert.deepEqual(await pad('nav-right'),expected('SliderUp'));
    assert.equal(await slider.inputValue(),String(start+5));
    // Wait past the old debounce; a held edit is not a save.
    await page.waitForTimeout(240);
    assert.equal((await writes()).length,before,'A held draft must never write');
    assert.deepEqual(await pad('back'),[]);
    assert.equal(await slider.inputValue(),String(start));
    assert.equal((await writes()).length,before);
    await slider.focus();assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
    assert.deepEqual(await pad('nav-left'),expected('SliderDown'));
    assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
    await held();
    assert.deepEqual((await writes()).at(-1),{persona:'steamdeck',config:{[key]:start-5}});
    await clear();await finish();await ready(label);
    assert.deepEqual(await sounds(),[],'The receipt never replays the edit cue');
    assert.equal(await slider.inputValue(),String(start-5));
    assert.equal((await writes()).length,before+1);
   }
   const label='触摸板缩放';
   const scale=range(label), start=await scale.inputValue(), before=(await writes()).length;
   await scale.focus();await pad('confirm');await pad('nav-right');
   await page.evaluate(()=>{
    const f=window.__fixture;f.padPower={phase:'suspending',generation:8,suspendSerial:3,observedNotificationSequence:12};
    window.dispatchEvent(new Event('fixture:pad-power'));
   });
   assert.equal(await scale.inputValue(),start);
   await clear();
   await scale.evaluate(el=>{el.value=String(Number(el.value)+5);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
   assert.equal((await writes()).length,before);
   assert.deepEqual(await sounds(),[]);
   await page.evaluate(()=>{
    window.__fixture.padPower={phase:'ready',generation:7,suspendSerial:2,observedNotificationSequence:11};
    window.dispatchEvent(new Event('fixture:pad-power'));
   });
   const box=await scale.boundingBox(), y=box.y+box.height/2;
   const cdp=await page.context().newCDPSession(page);
   try {
    const send=(type,x)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x===undefined?[]:[{x,y}]});
    await send('touchStart',box.x+box.width*.32);await send('touchMove',box.x+box.width*.7);
    await page.waitForFunction(([name,value])=>document.querySelector('input[aria-label="'+name+'"]').value!==value,[label,start]);
    assert.equal((await writes()).length,before);
    await clear();await send('touchCancel');
    await page.waitForFunction(([name,value])=>document.querySelector('input[aria-label="'+name+'"]').value===value,[label,start]);
    assert.equal((await writes()).length,before);assert.deepEqual(await sounds(),[]);
    await send('touchStart',box.x+box.width*.32);await send('touchMove',box.x+box.width*.7);
    await page.waitForFunction(([name,value])=>document.querySelector('input[aria-label="'+name+'"]').value!==value,[label,start]);
    const attempt=Number(await scale.inputValue());
    await send('touchEnd');await held();
    assert.equal((await writes()).length,before+1);
    assert.deepEqual((await writes()).at(-1),{persona:'steamdeck',config:{scale:attempt}});
    assert.deepEqual(await sounds(),expected(attempt>Number(start)?'SliderUp':'SliderDown'));
    await clear();await finish();await ready(label);assert.deepEqual(await sounds(),[]);
   } finally { await cdp.detach(); }
   cases.push({name:'all live slider edits confirm once or cancel without writing at 1280x'+height,ok:true});
   const liveWrites=(await writes()).length;
   const boot={profiles:{steamdeck:{layout:'dual',enabled:true,leftMode:'mouse',scale:50,transparency:45,mouseSensitivity:100},elite:{scale:170}}};
   const bootUpdates=()=>page.evaluate(()=>structuredClone(window.__fixture.bootUpdates));
   await page.evaluate(config=>{window.__fixture.bootUpdates=[];window.__setBoot(config);},boot);
   await ready(label);
   assert.equal(await scale.inputValue(),'50');
   for(const sliderLabel of ['触摸板缩放','触摸板显示透明度','触摸板鼠标灵敏度']){
    const slider=range(sliderLabel), initial=await slider.inputValue();
    await slider.focus();assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
    assert.equal(await slider.getAttribute('data-boot-slider-editing'),null,'No second draft in BootModeFields');
    assert.deepEqual(await pad('nav-right'),expected('SliderUp'));
    assert.equal(await slider.inputValue(),String(Number(initial)+5));
    assert.deepEqual(await bootUpdates(),[]);
    assert.deepEqual(await pad('back'),[]);
    assert.equal(await slider.inputValue(),initial);
    assert.deepEqual(await bootUpdates(),[]);
   }
   const bootBox=await scale.boundingBox();
   const bootCdp=await page.context().newCDPSession(page);
   try {
    const touch=(type,ratio)=>bootCdp.send('Input.dispatchTouchEvent',{type,touchPoints:ratio===undefined?[]:[{x:bootBox.x+bootBox.width*ratio,y:bootBox.y+bootBox.height/2}]});
    await clear();await touch('touchStart',.01);await touch('touchEnd');
    assert.equal(await scale.inputValue(),'50');assert.deepEqual(await bootUpdates(),[]);assert.deepEqual(await sounds(),[]);
    await touch('touchStart',.4);await touch('touchMove',.7);
    await page.waitForFunction(()=>document.querySelector('input[aria-label="触摸板缩放"]').value!=='50');
    await clear();await touch('touchCancel');
    assert.equal(await scale.inputValue(),'50');assert.deepEqual(await bootUpdates(),[]);assert.deepEqual(await sounds(),[]);
    await touch('touchStart',.4);await touch('touchMove',.7);
    const value=Number(await scale.inputValue());assert.ok(value>50);
    await touch('touchEnd');
    assert.deepEqual(await bootUpdates(),[{profiles:{...boot.profiles,steamdeck:{...boot.profiles.steamdeck,scale:value}}}]);
    assert.deepEqual(await sounds(),expected('SliderUp'));
   } finally { await bootCdp.detach(); }
   const transparency=range('触摸板显示透明度');
   await transparency.focus();assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
   assert.deepEqual(await pad('nav-right'),expected('SliderUp'));
   assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
   const updates=await bootUpdates();assert.equal(updates.length,2);
   assert.deepEqual(updates[1],{profiles:{...updates[0].profiles,steamdeck:{...updates[0].profiles.steamdeck,transparency:50}}});
   assert.equal((await writes()).length,liveWrites,'Boot draft must not touch the live profile');
   await page.evaluate(()=>window.__setBoot(undefined));await ready(label);
   cases.push({name:'real BootModeFields owns no nested slider draft and updates one field at 1280x'+height,ok:true});
   const previousScale=await scale.inputValue();
   await scale.focus();await pad('confirm');await pad(Number(previousScale)>50?'nav-left':'nav-right');
   assert.notEqual(await scale.inputValue(),previousScale);
   await switchPersona('dualsense-edge');
   await switchPersona('steamdeck');
   assert.equal(await scale.inputValue(),previousScale);
   assert.equal((await writes()).length,liveWrites,'Changing profile must discard the draft');
   cases.push({name:'profile switch discards an active slider draft at 1280x'+height,ok:true});
  }
  assert.deepEqual(errors,[]);
  record({ok:true,selection:'slider-feedback-only',cases,errors,realGamepadEngine:true,realVueComponents:true,realDeviceWrites:false});
 }else if(choicesOnly){
  const reads=()=>page.evaluate(()=>window.__fixture.padReads);
  const writes=()=>page.evaluate(()=>structuredClone(window.__fixture.savedPads));
  const sounds=()=>page.evaluate(()=>window.__fixture.sounds);
  const clear=()=>page.evaluate(()=>{window.__fixture.sounds.length=0;});
  const expected=(...cues)=>cues.map(cue=>({cue,document:'pad-master',power:[7,2,11]}));
  const trigger=label=>page.getByRole('button',{name:label,exact:true});
  page.setDefaultTimeout(6000);
  const menu=()=>page.locator('[role="listbox"][data-gp-dropdown-menu]:not([inert])');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const pad=async action=>{
   await clear();
   await page.evaluate(action=>window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,repeat:false,provenance:{keyFeedbackPower:[7,2,11]}}})),action);
   await page.evaluate(()=>new Promise(requestAnimationFrame));
   return sounds();
  };
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.finishMaster==='function');
  async function finish(result){await page.evaluate(result=>{const f=window.__fixture;const done=f.finishMaster;delete f.finishMaster;done(result);},result);}
  async function openTouch(control){await clear();await control.tap();await menu().waitFor();assert.deepEqual(await sounds(),expected('DefaultOk'));await clear();}
  async function selectTouch(control,label){await openTouch(control);await menu().getByRole('option',{name:label,exact:true}).tap();await held();assert.deepEqual(await sounds(),[],'Closing a selection does not acknowledge a pending write');}
  async function ready(control){await control.locator('xpath=self::button[not(@disabled)]').waitFor();}
  async function reachableFrom(start,labels){
   const locate=label=>page.locator('.touchpad-page-settings').getByLabel(label,{exact:true});
   const seen=new Set([start]), remaining=[start];
   while(remaining.length&&labels.some(label=>!seen.has(label))){
    const from=remaining.shift();
    for(const direction of ['nav-up','nav-down','nav-left','nav-right']){
     await locate(from).focus();
     const cues=await pad(direction);
     const to=await page.evaluate(()=>document.activeElement?.closest('.touchpad-page-settings')?document.activeElement.getAttribute('aria-label'):null);
     if(!to||to===from)continue;
     assert.deepEqual(cues,expected('BasicNav'),from+' → '+to);
     if(!seen.has(to)){seen.add(to);remaining.push(to);}
    }
   }
   for(const label of labels)assert(seen.has(label),`${label} is not directionally reachable from ${start}: ${[...seen]}`);
   return [...seen];
  }
  for(const height of [720,800]){
   await page.setViewportSize({width:1280,height});
   await switchPersona('elite');await switchPersona('steamdeck');
   const layout=trigger('屏幕触摸板布局');
   // Explicitly start a fresh known dual-layout profile in each arm.
   const start=await writes();
   const common=['触摸板和专用按键自动隐藏','呼出YeManCC控制中心位置','专用按键组合','背部按键组合','触摸板触摸反馈'];
   const dual=await reachableFrom('触控板总开关',['屏幕触摸板布局','左触摸板映射模式','右触摸板映射模式',...common]);
   await layout.focus();assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
   const selected=menu().getByRole('option',{name:'双触摸板',exact:true});
   assert.equal(await active(selected),true);
   assert.deepEqual(await pad('confirm'),[],'Same option must not play a save cue');
   await menu().waitFor({state:'detached'});assert.equal(await active(layout),true);assert.equal((await writes()).length,start.length);
   await layout.focus();assert.deepEqual(await pad('confirm'),expected('DefaultOk'));
   assert.deepEqual(await pad('nav-down'),expected('BasicNav'));
   assert.equal(await active(menu().getByRole('option',{name:'单触摸板',exact:true})),true);
   assert.deepEqual(await pad('confirm'),[],'Only the original accepted layout may play a confirmation');
   await held();assert.equal(await layout.innerText(),'双触摸板');
   await finish('ok');await ready(layout);
   assert.deepEqual(await sounds(),expected('DefaultOk'));assert.equal(await layout.innerText(),'单触摸板');
   assert.deepEqual((await writes()).at(-1),{persona:'steamdeck',config:{layout:'single',enabled:true}});
   const single=await reachableFrom('触控板总开关',['屏幕触摸板布局','单触摸板映射模式',...common]);
   await openTouch(layout);assert.deepEqual(await pad('back'),expected('DefaultOk'));
   await menu().waitFor({state:'detached'});assert.equal(await active(layout),true);assert.equal((await writes()).length,start.length+1);

   for(const [label,option,value,config] of [
   ['单触摸板映射模式','键盘 ↑ / ← / ↓ / →','键盘 ↑ / ← / ↓ / →',{singleMode:'arrows'}],
    ['触摸板和专用按键自动隐藏','30秒','30秒',{autoHideSeconds:30}],
    ['呼出YeManCC控制中心位置','同侧【右侧】呼出','同侧【右侧】呼出',{summonPosition:'same',summonEnabled:true,summonPlacementVersion:1}],
    ['专用按键组合','只开启 Steam','只开启 Steam',{standaloneSpecialMode:'off',specialMask:1,specialEnabled:true}],
    ['背部按键组合','L4+R4','L4+R4',{rearMask:5,rearEnabled:true}],
    ['触摸板触摸反馈','强震动反馈','强震动反馈',{touchFeedback:'strong'}],
    ['屏幕触摸板布局','双触摸板','双触摸板',{layout:'dual',enabled:true}],
    ['左触摸板映射模式','键盘 ↑ / ← / ↓ / →','键盘 ↑ / ← / ↓ / →',{leftMode:'arrows'}],
    ['右触摸板映射模式','关闭右侧区域','关闭右侧区域',{rightMode:'off'}],
   ]){
    const control=trigger(label),beforeReads=await reads(),beforeWrites=(await writes()).length;
    await selectTouch(control,option);await finish('ok');await ready(control);
    assert.equal(await control.innerText(),value,label);assert.deepEqual(await sounds(),expected('DefaultOk'),label);
    const saved=await writes();assert.equal(saved.length,beforeWrites+1);assert.deepEqual(saved.at(-1),{persona:'steamdeck',config});
    assert.equal(await reads(),beforeReads,label+' success does not request another read');
   }
   const hide=trigger('触摸板和专用按键自动隐藏');
   for(const outcome of ['failed','wrong-value','wrong-profile','not-saved','apply-failed']){
    const beforeReads=await reads(),beforeWrites=(await writes()).length;
    await selectTouch(hide,'45秒');await finish(outcome);await ready(hide);
    assert.deepEqual(await sounds(),[],outcome);
    assert.equal(await hide.innerText(),outcome==='apply-failed'?'45秒':'30秒',outcome);
    assert.equal((await writes()).length,beforeWrites+1);
    assert.equal(await reads(),beforeReads+(['failed','wrong-profile','not-saved'].includes(outcome)?1:0),outcome);
   }
   await selectTouch(hide,'60秒');await switchPersona('elite');await clear();await finish('ok');await page.evaluate(()=>new Promise(requestAnimationFrame));
   assert.equal(await hide.innerText(),'15秒');assert.deepEqual(await sounds(),[],'An inactive editor cannot announce a saved choice');
   await selectTouch(hide,'30秒');
   const beforeReadFailure=await reads(), beforeWriteFailure=(await writes()).length;
   await page.evaluate(()=>{window.__fixture.padReadUnavailable=true;});
   await finish('failed');
   await page.waitForFunction(n=>window.__fixture.padReads===n+1,beforeReadFailure);
   assert.equal(await hide.isDisabled(),true);assert.deepEqual(await sounds(),[]);
   assert.equal((await writes()).length,beforeWriteFailure);
   await page.evaluate(()=>{window.__fixture.padReadUnavailable=false;});
   // Restore only the fixture memory between sizes, not via a product write.
   await page.evaluate(()=>{const f=window.__fixture;Object.assign(f.padProfiles.steamdeck,f.pads);});
   cases.push({name:'each live dropdown owns one confirmed cue, with rejected and retired controls at 1280x'+height,ok:true,directionalReachability:{dual,single}});
  }
  assert.deepEqual(errors,[]);
  record({ok:true,selection:'choice-feedback-only',cases,errors,realGamepadEngine:true,realVueComponents:true,realDeviceWrites:false});
 }else if(feedbackOnly){
  const master=page.getByRole('switch',{name:'触控板总开关',exact:true});
  const sounds=()=>page.evaluate(()=>window.__fixture.sounds);
  async function held(){await page.waitForFunction(()=>typeof window.__fixture.finishMaster==='function');assert.deepEqual(await sounds(),[]);}
  async function finish(result){await page.evaluate(result=>{const f=window.__fixture;const done=f.finishMaster;delete f.finishMaster;done(result);},result);}
  assert.equal(await master.getAttribute('aria-checked'),'true');
  await master.tap();await held();await finish('failed');
  await page.getByText('设置保存失败，未应用。',{exact:true}).waitFor();
  assert.equal(await master.getAttribute('aria-checked'),'true');assert.deepEqual(await sounds(),[]);
  cases.push({name:'failed save restores master without a cue',ok:true});
  await master.tap();await held();await finish('ok');
  await page.waitForFunction(()=>window.__fixture.sounds.length===1);
  assert.deepEqual(await sounds(),[{cue:'ToggleOff',document:'pad-master',power:[7,2,11]}]);
  cases.push({name:'trusted touch confirms OFF only after save',ok:true});
  await page.evaluate(()=>window.__fixture.sounds=[]);
  await master.evaluate(el=>window.__fixture.pressMaster(el));await held();await finish('ok');
  await page.waitForFunction(()=>window.__fixture.sounds.length===1);
  assert.deepEqual(await sounds(),[{cue:'ToggleOn',document:'pad-master',power:[7,2,11]}]);
  cases.push({name:'gamepad confirms ON only after save',ok:true});
  await page.evaluate(()=>window.__fixture.sounds=[]);
  await master.tap();await held();await switchPersona('elite');await finish('ok');
  assert.equal(await master.getAttribute('aria-checked'),'true');assert.deepEqual(await sounds(),[]);
  cases.push({name:'late receipt from the removed persona stays silent',ok:true});
  assert.deepEqual(errors,[]);
  record({ok:true,selection:'master-feedback-only',cases,errors});
 }else if(presetOnly){
  for(const height of [720,800]){
   await page.setViewportSize({width:1280,height});await page.addStyleTag({content:'section{margin-left:auto;width:520px}'});
   for(const persona of ['disabled','steamdeck','dualsense-edge','elite']){
    const base={summonPosition:'opposite',summonPlacementVersion:1,summonEnabled:true,autoHideSeconds:15};
    const native=persona==='disabled'?{standaloneSpecialMode:'ps5'}:{standaloneSpecialMode:'off',specialMask:persona==='dualsense-edge'?3:1,specialEnabled:true};
    const nativeLabel=persona==='disabled'||persona==='dualsense-edge'?'开启PS5全部':persona==='elite'?'开启Xbox按键':'只开启 Steam';
    const variants=[['missing',{},'开启Steam全部'],['explicit-off',{standaloneSpecialMode:'off',specialMask:0,specialEnabled:false},'关闭'],['mask-off',{specialMask:0},'关闭'],['flag-off',{specialEnabled:false},'关闭'],['Steam-zero',{standaloneSpecialMode:'steamdeck',specialMask:0,specialEnabled:false},'开启Steam全部'],['disabled-and-zero',{masterEnabled:false,standaloneSpecialMode:'off',specialMask:0,specialEnabled:false,autoHideSeconds:0,transparency:0,summonPosition:'off',summonEnabled:false},'关闭'],['native-choice',native,nativeLabel],['legacy-enabled',{enabled:true},'开启Steam全部']];
    for(const [variant,patch,expected]of variants){
     const saved={...base,...patch};await page.evaluate(([p,c])=>window.__setPreset(p,c),[persona,saved]);await page.waitForTimeout(70);
     assert.equal(await controlValue('专用按键组合'),expected,'preset '+persona+' '+variant+' special selection');
     assert.equal(await controlValue('屏幕触摸板布局'),variant==='legacy-enabled'?'双触摸板':'关闭','preset layout matches native compatibility');
     if(variant==='disabled-and-zero'){assert.equal(await page.getByRole('switch',{name:'触控板总开关',exact:true}).getAttribute('aria-checked'),'false');assert.equal(await controlValue('触摸板和专用按键自动隐藏'),'关闭');}
     cases.push({name:persona+'-preset-'+variant+'-1280x'+height,ok:true});
    }
    await page.evaluate(([p,c])=>window.__setPreset(p,c),[persona,base]);await page.waitForTimeout(70);
    const before=await page.evaluate(()=>window.__fixture.presetUpdates.length);await chooseControl('触摸板和专用按键自动隐藏','30秒');
    const writes=await page.evaluate(()=>window.__fixture.presetUpdates);assert.equal(writes.length,before+1);assert.deepEqual(writes.at(-1),{persona,config:{...base,autoHideSeconds:30}},'editing a partial preset must not persist synthesized defaults');
    await page.waitForFunction(()=>document.querySelectorAll('.dd-menu').length===0);
    const key=page.getByRole('button',{name:'专用按键组合',exact:true});await key.focus();await action('confirm');await page.getByRole('listbox').waitFor();await action('back');await page.waitForFunction(()=>document.querySelectorAll('.dd-menu').length===0);assert.equal(await key.evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.evaluate(()=>window.__fixture.presetUpdates.length),before+1);cases.push({name:persona+'-partial-edit-and-B-preserve-intent-1280x'+height,ok:true});
   }
   await capture(page,'partial-presets-'+height+'.png');
  }
  assert.equal(await page.evaluate(()=>window.__fixture.savedPads.length),0);assert.deepEqual(errors,[]);
  record({ok:true,selection:'preset-defaults-only',cases,errors,realGamepadEngine:true,realVueComponents:true,steamModified:false});
 }else if(steamAllOnly){
  for(const height of [700,720,800]){
   await page.setViewportSize({width:1280,height});await page.addStyleTag({content:'section{margin-left:auto;width:520px}'});
   for(const persona of ['disabled','steamdeck','dualsense-edge','elite']){
    await switchPersona(persona,false);
    assert.equal(await controlValue('专用按键组合'),'开启Steam全部');
    assert.equal(await controlValue('呼出YeManCC控制中心位置'),'对侧【左侧】呼出');
    assert.equal(await page.getByText('呼出YeManCC控制中心',{exact:true}).count(),1);
    const special=page.getByRole('button',{name:'专用按键组合',exact:true}),summon=page.getByRole('button',{name:'呼出YeManCC控制中心位置',exact:true});
    await special.focus();await action('confirm');await page.getByRole('listbox').waitFor();
    assert.equal(await page.getByRole('option',{name:'开启Steam全部',exact:true}).count(),1);
    if(persona==='dualsense-edge')assert.equal(await page.getByRole('option',{name:'开启PS5全部',exact:true}).count(),1);
    if(persona==='elite')assert.equal(await page.getByRole('option',{name:'开启Xbox按键',exact:true}).count(),1);
    await action('back');assert.equal(await special.evaluate(el=>el===document.activeElement),true);
    await summon.focus();await action('nav-right');assert.equal(await special.evaluate(el=>el===document.activeElement),true,'same-row right navigation '+persona);
    await action('nav-left');assert.equal(await summon.evaluate(el=>el===document.activeElement),true,'same-row left navigation '+persona);
    cases.push({name:persona+'-default-Steam-pair-opposite-summon-and-gamepad-1280x'+height,ok:true});
   }
   for(const [persona,label,mask]of [['dualsense-edge','开启PS5全部',3],['elite','开启Xbox按键',1]]){
    await switchPersona(persona);await chooseControl('专用按键组合',label);
    const stored=await page.evaluate(p=>window.__fixture.padProfiles[p],persona);assert.equal(stored.standaloneSpecialMode,'off');assert.equal(stored.specialMask,mask);
    await switchPersona('disabled');await switchPersona(persona);assert.equal(await controlValue('专用按键组合'),label);
    await chooseControl('专用按键组合','开启Steam全部');assert.equal(await page.evaluate(p=>window.__fixture.padProfiles[p].standaloneSpecialMode,persona),'steamdeck');
    cases.push({name:persona+'-native-choice-preserved-and-return-to-Steam-1280x'+height,ok:true});
   }
   await capture(page,'steam-all-profiles-'+height+'.png');
  }
  assert.deepEqual(errors,[]);record({ok:true,selection:'steam-all-only',cases,errors,realGamepadEngine:true,realVueComponents:true,steamModified:false});
 }else if(selected){
  await runAutoHideRelative();
  for(const height of [720,800]){
   await page.setViewportSize({width:1280,height});
   await page.addStyleTag({content:'section{margin-left:auto;width:520px}'});
   await switchPersona('steamdeck');await chooseControl('触摸板和专用按键自动隐藏','关闭');
   const trigger=page.locator('button[aria-label="触摸板和专用按键自动隐藏"]');await trigger.focus();await action('confirm');
   assert.equal(await page.locator('.dd-menu:visible').count(),1);await action('nav-down');await action('confirm');await page.waitForTimeout(100);
   assert.equal(await controlValue('触摸板和专用按键自动隐藏'),'1秒');
   assert.equal(await page.evaluate(()=>window.__fixture.padProfiles.steamdeck.autoHideSeconds),1);
   const summon=page.locator('button[aria-label="呼出YeManCC控制中心位置"]');await summon.focus();await action('confirm');
   assert.equal(await page.locator('.dd-menu:visible').count(),1);await action('back');await page.locator('.dd-menu').waitFor({state:'hidden'});assert.equal(await page.locator('.dd-menu:visible').count(),0);
   cases.push({name:'production-gamepad-dropdown-save-and-cancel-1280x'+height,ok:true});
   await capture(page,'touch-controls-'+height+'.png');
  }
  assert.deepEqual(errors,[]);
  record({ok:true,selection:'auto-hide-relative-only',cases,errors,realGamepadEngine:true,realVueComponents:true,steamModified:false});
 }else{
 assert.equal(await page.locator('.screen-touchpad-layout button').innerText(),'双触摸板');
 assert.equal(await page.locator('.screen-touchpad-mode').count(),2);
 assert.ok((await page.locator('.screen-touchpad-mode').nth(0).innerText()).replace(/\s+/g,'').includes('SteamDeck左触摸板Steam内设置'));
 assert.ok((await page.locator('.screen-touchpad-mode').nth(1).innerText()).replace(/\s+/g,'').includes('SteamDeck右触摸板Steam内设置'));
 cases.push({name:'new-SteamDeck-profile-defaults-to-dual-native-mappings',ok:true});
 await capture(page,'preset-steamdeck-settings.png');
 await switchPersona('dualsense-edge');assert.equal(await page.locator('.screen-touchpad-layout button').innerText(),'单触摸板');
 assert.equal(await page.locator('.screen-touchpad-mode').count(),0);assert.equal(await page.locator('.screen-touchpad-single-mode').count(),1);
 assert.ok((await page.locator('.screen-touchpad-single-mode').innerText()).replace(/\s+/g,'').includes('PS5触摸板Steam内设置'));
 cases.push({name:'new-PS5-profile-defaults-to-single-native-mapping',ok:true});
 await capture(page,'preset-ps5-settings.png');
 for(const persona of ['disabled','elite']){await switchPersona(persona);assert.equal(await page.locator('.screen-touchpad-layout button').innerText(),'关闭');assert.equal(await page.locator('.screen-touchpad-mode,.screen-touchpad-single-mode').count(),0);cases.push({name:persona+'-new-profile-remains-off',ok:true});}
 assert.equal((await page.evaluate(()=>window.__fixture.savedPads)).length,0);cases.push({name:'loading-presets-does-not-overwrite-saved-settings',ok:true});
 for(const [persona,mask] of [['steamdeck',3],['dualsense-edge',3],['elite',1],['dualshock4',3]]){
  await switchPersona(persona);assert.equal(await controlValue('专用按键组合'),'都开启');
  const profile=['dualsense','dualshock4'].includes(persona)?'dualsense-edge':persona;
  assert.equal(await page.evaluate(p=>window.__fixture.padProfiles[p].specialMask,profile),mask);
  cases.push({name:persona+'-new-special-buttons-default-all-on',ok:true});
 }
 await switchPersona('disabled');assert.equal(await controlValue('专用按键组合'),'关闭');
 assert.equal(await page.locator('button[aria-label="专用按键组合"]').isDisabled(),false);
 assert.equal(await page.evaluate(()=>window.__fixture.savedPads.length),0);
 cases.push({name:'default-special-buttons-render-without-persisting-or-enabling-disabled-profile',ok:true});
 await runAutoHideRelative();
 // All remaining old-profile regressions deliberately start with saved opt-outs.
 await page.evaluate(()=>{for(const p of Object.values(window.__fixture.padProfiles)){p.specialMask=0;p.specialEnabled=false;}});
 for(const persona of ['steamdeck','dualsense-edge','elite']){
  await switchPersona(persona);assert.equal(await controlValue('专用按键组合'),'关闭');
  cases.push({name:persona+'-saved-special-off-is-not-overwritten-on-load',ok:true});
 }
 await switchPersona('steamdeck');
 assert.equal(await controlValue('触摸板触摸反馈'),'中震动反馈');
 cases.push({name:'SteamDeck-touch-feedback-default-medium',ok:true});
 await chooseControl('触摸板触摸反馈','关闭');
 assert.equal(await page.evaluate(()=>window.__fixture.padProfiles.steamdeck.touchFeedback),'off');
 await switchPersona('dualsense-edge');assert.equal(await controlValue('触摸板触摸反馈'),'中震动反馈');
 await switchPersona('steamdeck');assert.equal(await controlValue('触摸板触摸反馈'),'关闭');
 cases.push({name:'saved-touch-feedback-off-survives-persona-switch',ok:true});
 const hapticBaseline=await page.evaluate(()=>({p:window.__fixture.currentPersona,on:window.__fixture.targetEnabled}));
 for(const [value,label] of [['minimal','最小震动反馈'],['medium','中震动反馈'],['strong','强震动反馈']]) {
  await chooseControl('触摸板触摸反馈',label);
  assert.equal(await page.evaluate(()=>window.__fixture.padProfiles.steamdeck.touchFeedback),value);
  assert.ok((await page.evaluate(()=>window.__fixture.savedPads)).some(p=>p.persona==='steamdeck'&&p.config.touchFeedback===value));
  await switchPersona('dualsense-edge');assert.equal(await controlValue('触摸板触摸反馈'),'中震动反馈');
  await switchPersona('steamdeck');assert.equal(await controlValue('触摸板触摸反馈'),label);
  assert.deepEqual(await page.evaluate(()=>({p:window.__fixture.currentPersona,on:window.__fixture.targetEnabled})),hapticBaseline);
  cases.push({name:'touch-feedback-'+value+'-persists-without-mutating-virtual-target',ok:true});
 }
 await chooseControl('触摸板触摸反馈','关闭');
 async function checkValue(label,expected,el=steam){assert.equal(Number(await el.inputValue()),expected,label);cases.push({name:label,ok:true})}
 await checkValue('initial-Steam-value-preserved',100);assert.equal(await steam.getAttribute('step'),'any');assert.equal(await steam.getAttribute('data-gp-step'),'5');
 await steam.focus();await action('confirm');await action('nav-right');await checkValue('gamepad-right-advances-5-percent',105);await action('nav-left');await checkValue('gamepad-left-decreases-5-percent',100);
 await action('slider-increase');await checkValue('gamepad-trigger-increase',105);await action('slider-decrease');await checkValue('gamepad-trigger-decrease',100);await action('confirm');await page.waitForTimeout(220);assert.deepEqual(await page.evaluate(()=>window.__fixture.savedSteam),[100]);cases.push({name:'gamepad-A-commits-through-production-Steam-bridge',ok:true});
 async function externalValue(percent){await page.evaluate(percent=>{const f=window.__fixture;f.steam.percent=percent;window.dispatchEvent(new CustomEvent('ipc:steamDeckMouse.updated',{detail:structuredClone(f.steam)}))},percent);await page.waitForTimeout(30)}
 await externalValue(103);await checkValue('off-grid-Steam-readback-not-rewritten',103);await action('confirm');await action('nav-right');await checkValue('off-grid-right-to-next-5-percent-grid',105);await action('nav-left');await checkValue('grid-left-to-100',100);await action('confirm');await page.waitForTimeout(220);
 await externalValue(103);await action('confirm');await action('nav-left');await checkValue('off-grid-left-to-previous-grid',100);await action('confirm');await page.waitForTimeout(220);
 await externalValue(1);await action('confirm');await action('nav-left');await checkValue('minimum-remains-1',1);await action('nav-right');await checkValue('minimum-right-to-5',5);await action('confirm');await page.waitForTimeout(220);
 await externalValue(300);await action('confirm');await action('nav-right');await checkValue('maximum-remains-300',300);await action('nav-left');await checkValue('maximum-left-to-295',295);await action('confirm');await page.waitForTimeout(220);
 const regular=page.locator('input[aria-label="普通滑条"]');await regular.focus();await action('confirm');await action('nav-right');await checkValue('ordinary-slider-gamepad-regression',55,regular);await action('confirm');
 const transparency=page.locator('input[aria-label="触摸板显示透明度"]');await checkValue('transparency-default-80',80,transparency);await transparency.focus();await action('confirm');await action('nav-right');await checkValue('transparency-gamepad-edit',85,transparency);await action('confirm');await page.waitForTimeout(220);assert.ok((await page.evaluate(()=>window.__fixture.savedPads)).some(p=>p.persona==='steamdeck' && p.config.transparency===85));
 const scale=page.locator('input[aria-label="触摸板缩放"]');
 await checkValue('scale-default-100',100,scale);
 assert.equal(await scale.getAttribute('min'),'50');assert.equal(await scale.getAttribute('max'),'200');assert.equal(await scale.getAttribute('step'),'5');assert.equal(await scale.getAttribute('data-gp-accelerate'),'false');cases.push({name:'scale-bounds-step-and-no-acceleration',ok:true});
 await scale.focus();await action('confirm');await action('nav-right');await checkValue('scale-gamepad-right-105',105,scale);await action('nav-left');await checkValue('scale-gamepad-left-100',100,scale);
 await action('slider-increase');await checkValue('scale-gamepad-trigger-105',105,scale);await action('slider-decrease');await checkValue('scale-gamepad-trigger-100',100,scale);await action('confirm');await page.waitForTimeout(220);
 assert.equal((await page.evaluate(()=>window.__fixture.savedPads)).some(p=>p.persona==='steamdeck' && p.config.scale===100),false);cases.push({name:'unchanged-scale-gamepad-confirm-does-not-save',ok:true});
 await scale.press('ArrowRight');await checkValue('scale-keyboard-right-exactly-5',105,scale);await scale.press('ArrowLeft');await checkValue('scale-keyboard-left-exactly-5',100,scale);await page.waitForTimeout(220);
 await setRange('触摸板缩放',50);await scale.focus();await action('confirm');await action('nav-left');await checkValue('scale-minimum-remains-50',50,scale);await action('nav-right');await checkValue('scale-minimum-right-55',55,scale);await action('confirm');await page.waitForTimeout(220);
 await setRange('触摸板缩放',200);await scale.focus();await action('confirm');await action('nav-right');await checkValue('scale-maximum-remains-200',200,scale);await action('nav-left');await checkValue('scale-maximum-left-195',195,scale);await action('confirm');await page.waitForTimeout(220);
 await setRange('触摸板缩放',100);
 async function setLayout(name){await page.locator('.screen-touchpad-layout button').click();await page.locator('.dd-menu:visible').last().getByRole('option',{name,exact:true}).click();await page.waitForTimeout(80)}
 async function enablePads(){await setLayout('双触摸板')}
 async function stageRange(label,value){const slider=page.getByRole('slider',{name:label,exact:true});await slider.focus();await action('confirm');await slider.evaluate((el,value)=>{el.value=String(value);el.dispatchEvent(new Event('input',{bubbles:true}));},value);}
 async function setRange(label,value){await stageRange(label,value);await action('confirm');}
 for(const [persona,opacity,size] of [['disabled',35,50],['dualsense-edge',70,150],['elite',60,200]]){await switchPersona(persona);await enablePads();assert.equal(await controlValue('触摸板触摸反馈'),'中震动反馈');cases.push({name:persona+'-enabled-layout-inherits-medium-feedback',ok:true});await checkValue(persona+'-default-80',80,transparency);await checkValue(persona+'-default-scale-100',100,scale);await setRange('触摸板显示透明度',opacity);await checkValue(persona+'-independent-opacity',opacity,transparency);await setRange('触摸板缩放',size);await checkValue(persona+'-independent-scale',size,scale);}
 for(const [persona,opacity,size] of [['disabled',35,50],['dualsense-edge',70,150],['elite',60,200],['steamdeck',85,100]]){await switchPersona(persona);await checkValue(persona+'-restored-opacity',opacity,transparency);await checkValue(persona+'-restored-scale',size,scale);}
 await stageRange('触摸板显示透明度',95);await switchPersona('dualsense-edge');await setRange('触摸板显示透明度',65);const profiles=await page.evaluate(()=>window.__fixture.padProfiles);assert.equal(profiles.steamdeck.transparency,85);assert.equal(profiles['dualsense-edge'].transparency,65);assert.equal(profiles.disabled.transparency,35);cases.push({name:'fast-persona-switch-discards-unconfirmed-transparency',ok:true});
 await switchPersona('steamdeck');await stageRange('触摸板缩放',105);await switchPersona('elite');await setRange('触摸板缩放',175);
 const scaleProfiles=await page.evaluate(()=>window.__fixture.padProfiles);assert.equal(scaleProfiles.steamdeck.scale,100);assert.equal(scaleProfiles.elite.scale,175);assert.equal(scaleProfiles['dualsense-edge'].scale,150);assert.equal(scaleProfiles.disabled.scale,50);cases.push({name:'fast-persona-switch-discards-unconfirmed-scale',ok:true});
 await switchPersona('disabled');await page.locator('.screen-touchpad-mode').first().locator('button').click();assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name:'SteamDeck 左触摸板 (Steam内设置)',exact:true}).count(),0);await page.keyboard.press('Escape');cases.push({name:'non-SteamDeck-mode-does-not-offer-native-Deck-pad',ok:true});
 await switchPersona('steamdeck',false);
 assert.ok((await page.locator('.screen-touchpad-mode').first().innerText()).replace(/\s+/g,'').includes('SteamDeck左触摸板Steam内设置'));
 assert.ok((await page.locator('.screen-touchpad-mode').nth(1).innerText()).replace(/\s+/g,'').includes('SteamDeck右触摸板Steam内设置'));
 await page.locator('.screen-touchpad-mode').first().locator('button').click();const inactiveDeck=page.locator('.dd-menu:visible').last().getByRole('option',{name:'SteamDeck 左触摸板 (Steam内设置)',exact:true});
 assert.equal(await inactiveDeck.count(),1);assert.ok((await inactiveDeck.getAttribute('class')).includes('dd-opt-disabled'));
 const deckSaveCount=await page.evaluate(()=>window.__fixture.savedPads.length);await inactiveDeck.click();assert.equal(await page.evaluate(()=>window.__fixture.savedPads.length),deckSaveCount);
 await page.keyboard.press('Escape');cases.push({name:'inactive-SteamDeck-shows-preset-label-but-cannot-select-native-pad',ok:true});
 await switchPersona('steamdeck',true);await page.locator('.screen-touchpad-mode').first().locator('button').click();assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name:'SteamDeck 左触摸板 (Steam内设置)',exact:true}).count(),1);await page.keyboard.press('Escape');cases.push({name:'active-SteamDeck-offers-native-pad',ok:true});
 assert.equal(await page.locator('.screen-touchpads-bubble [role="switch"]').count(),0);cases.push({name:'layout-dropdown-replaces-switch',ok:true});
 for(const persona of ['disabled','steamdeck','elite','dualsense-edge']) {
  await switchPersona(persona,true);await setLayout('单触摸板');assert.equal(await page.locator('.screen-touchpad-mode').count(),0);assert.equal(await page.locator('.screen-touchpad-single-mode').count(),1);
  await page.locator('.screen-touchpad-single-mode button').click();assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name:'PS5触摸板 (Steam内设置)',exact:true}).count(),persona==='dualsense-edge'?1:0);
  for(const name of ['键盘 W / A / S / D','键盘 ↑ / ← / ↓ / →','模拟鼠标'])assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name,exact:true}).count(),1);
  await page.keyboard.press('Escape');cases.push({name:persona+'-single-layout-only-one-mapping-and-correct-native-eligibility',ok:true});
  await setLayout('关闭');assert.equal(await page.locator('.screen-touchpad-mode,.screen-touchpad-single-mode').count(),0);assert.equal(await scale.count(),0);cases.push({name:persona+'-off-hides-mapping-and-controls',ok:true});
 }
 await switchPersona('dualsense-edge',true);await setLayout('单触摸板');await page.locator('.screen-touchpad-single-mode button').click();await page.locator('.dd-menu:visible').last().getByRole('option',{name:'PS5触摸板 (Steam内设置)',exact:true}).click();await page.waitForTimeout(80);
 assert.equal((await page.evaluate(()=>window.__fixture.padProfiles))['dualsense-edge'].singleMode,'dualsense');cases.push({name:'PS5-single-native-mapping-saved-to-PS5-profile',ok:true});
 await capture(page,'single-ps5-settings.png');
 await switchPersona('dualsense-edge',false);assert.ok((await page.locator('.screen-touchpad-single-mode').innerText()).replace(/\s+/g,'').includes('PS5触摸板Steam内设置'));
 await page.locator('.screen-touchpad-single-mode button').click();const inactivePs=page.locator('.dd-menu:visible').last().getByRole('option',{name:'PS5触摸板 (Steam内设置)',exact:true});
 assert.equal(await inactivePs.count(),1);assert.ok((await inactivePs.getAttribute('class')).includes('dd-opt-disabled'));
 const psSaveCount=await page.evaluate(()=>window.__fixture.savedPads.length);await inactivePs.click();assert.equal(await page.evaluate(()=>window.__fixture.savedPads.length),psSaveCount);
 await page.keyboard.press('Escape');cases.push({name:'PS5-native-single-label-kept-but-disabled-when-virtual-target-off',ok:true});
 await switchPersona('elite',true);await setLayout('单触摸板');await page.locator('.screen-touchpad-single-mode button').click();await page.locator('.dd-menu:visible').last().getByRole('option',{name:'键盘 ↑ / ← / ↓ / →',exact:true}).click();await page.waitForTimeout(80);
 await switchPersona('dualsense-edge',true);assert.ok((await page.locator('.screen-touchpad-single-mode').innerText()).replace(/\s+/g,'').includes('PS5触摸板Steam内设置'));await switchPersona('elite',true);assert.ok((await page.locator('.screen-touchpad-single-mode').innerText()).includes('↑'));cases.push({name:'single-layout-and-mode-restore-without-profile-cross-talk',ok:true});
 await page.locator('.screen-touchpad-layout button').focus();await action('confirm');assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name:'单触摸板',exact:true}).count(),1);await page.keyboard.press('Escape');cases.push({name:'gamepad-opens-layout-dropdown',ok:true});
 // Actual compiled controls exercise both native halves, including legacy PS4.
 for(const persona of ['dualsense-edge','dualsense','dualshock4']){
  const label=persona==='dualshock4'?'PS4':'PS5';await switchPersona(persona,true);await setLayout('单触摸板');await setLayout('双触摸板');
  assert.equal(await page.locator('.screen-touchpad-mode').count(),2);
  for(const [i,side] of [[0,'左'],[1,'右']]){
   const name=label+' '+side+'触摸板';const row=page.locator('.screen-touchpad-mode').nth(i);
   assert.ok((await row.innerText()).includes(name));await row.locator('button').click();const option=page.locator('.dd-menu:visible').last().getByRole('option',{name,exact:true});
   assert.equal(await option.count(),1);assert.ok(!(await option.getAttribute('class')).includes('dd-opt-disabled'));await option.click();await page.waitForTimeout(80);
  }
  const cfg=await page.evaluate(()=>window.__fixture.padProfiles['dualsense-edge']);assert.equal(cfg.layout,'dual');assert.equal(cfg.leftMode,'dualsense');assert.equal(cfg.rightMode,'dualsense');
  assert.equal(await page.locator('input[aria-label="触摸板鼠标灵敏度"]').count(),0);
  cases.push({name:persona+'-dual-native-left-and-right-dropdowns-enabled-and-saved',ok:true});
  await page.waitForTimeout(200);await capture(page,persona+'-dual-native-settings.png',{animations:'disabled'});
  if(persona==='dualshock4'){
   assert.equal(await page.locator('button[aria-label="背部按键组合"]').isDisabled(),true);
   await page.locator('button[aria-label="专用按键组合"]').click();assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name:'只开启静音',exact:true}).count(),0);
   await page.keyboard.press('Escape');cases.push({name:'PS4-offers-native-PS-only-without-Mute-or-Edge-rear-buttons',ok:true});
  }
  await switchPersona(persona,false);
  for(const [i,side] of [[0,'左'],[1,'右']]){
   const row=page.locator('.screen-touchpad-mode').nth(i),name=label+' '+side+'触摸板';assert.ok((await row.innerText()).includes(name));
   await row.locator('button').click();const option=page.locator('.dd-menu:visible').last().getByRole('option',{name,exact:true});assert.ok((await option.getAttribute('class')).includes('dd-opt-disabled'));
   const saves=await page.evaluate(()=>window.__fixture.savedPads.length);await option.click();assert.equal(await page.evaluate(()=>window.__fixture.savedPads.length),saves);await page.keyboard.press('Escape');
  }
  cases.push({name:persona+'-dual-native-disabled-when-target-off-without-mutating-saved-mapping',ok:true});
  await switchPersona('elite',true);await switchPersona(persona,true);assert.equal(await page.locator('.screen-touchpad-layout button').innerText(),'双触摸板');
  cases.push({name:persona+'-dual-layout-and-mappings-restore-after-persona-switch',ok:true});
 }
 await page.locator('.screen-touchpad-mode').first().locator('button').click();await page.locator('.dd-menu:visible').last().getByRole('option',{name:'键盘 W / A / S / D',exact:true}).click();await page.waitForTimeout(80);
 assert.equal(await page.evaluate(()=>window.__fixture.padProfiles['dualsense-edge'].leftMode),'wasd');assert.equal(await page.evaluate(()=>window.__fixture.padProfiles['dualsense-edge'].rightMode),'dualsense');
 cases.push({name:'PS-dual-left-keyboard-and-right-native-mappings-can-coexist',ok:true});
 await setLayout('关闭');await setLayout('单触摸板');await setLayout('双触摸板');
 assert.equal(await page.evaluate(()=>window.__fixture.padProfiles['dualsense-edge'].leftMode),'wasd');assert.equal(await page.evaluate(()=>window.__fixture.padProfiles['dualsense-edge'].rightMode),'dualsense');
 cases.push({name:'PS-dual-custom-mappings-survive-off-single-dual-layout-switches',ok:true});
 await switchPersona('dualsense-edge',true);
 const controlDropdownLabels=['呼出YeManCC控制中心位置','专用按键组合','背部按键组合'];
 for(const label of controlDropdownLabels)assert.equal(await page.locator(`button[aria-label="${label}"]`).count(),1);
 cases.push({name:'screen-controls-use-three-dropdowns',ok:true});
 await switchPersona('steamdeck',true);await setLayout('关闭');
 for(const [option,mask] of [['关闭',0],['只开启 Steam',1],['只开启三点',2],['都开启',3]]){await chooseControl('专用按键组合',option);const cfg=await page.evaluate(()=>window.__fixture.padProfiles.steamdeck);assert.equal(cfg.specialMask,mask);assert.equal(cfg.specialEnabled,mask!==0);cases.push({name:'steam-special-dropdown-'+mask,ok:true})}
 for(const [option,mask] of [['L5+R5',10],['L4+R4',5],['全开启',15],['全关闭',0]]){await chooseControl('背部按键组合',option);const cfg=await page.evaluate(()=>window.__fixture.padProfiles.steamdeck);assert.equal(cfg.rearMask,mask);assert.equal(cfg.rearEnabled,mask!==0);assert.equal(await controlValue('背部按键组合'),option);cases.push({name:'steam-rear-dropdown-'+mask,ok:true})}
 async function verifyRearMenu(labels,file,name){await page.locator('button[aria-label="背部按键组合"]').click();const menu=page.locator('.dd-menu:visible').last();assert.equal(await menu.getByRole('option').count(),4);assert.deepEqual((await menu.getByRole('option').allTextContents()).map(label=>label.trim()),labels);await page.waitForFunction(()=>{const menu=document.querySelector('.dd-menu');return menu&&Number(getComputedStyle(menu).opacity)===1});await capture(page,file,{animations:'disabled'});await page.keyboard.press('Escape');cases.push({name,ok:true})}
 await verifyRearMenu(['L5+R5','L4+R4','全开启','全关闭'],'sd-rear-combinations-dropdown.png','SD-rear-menu-has-only-four-real-name-choices');
 await page.evaluate(()=>{window.__fixture.padProfiles.steamdeck.rearMask=2;window.__fixture.padProfiles.steamdeck.rearEnabled=true});await switchPersona('elite',true);await switchPersona('steamdeck',true);assert.equal(await controlValue('背部按键组合'),'选择组合');assert.equal(await page.evaluate(()=>window.__fixture.padProfiles.steamdeck.rearMask),2);await chooseControl('背部按键组合','L5+R5');assert.equal(await page.evaluate(()=>window.__fixture.padProfiles.steamdeck.rearMask),10);cases.push({name:'legacy-single-key-mask-preserved-until-a-four-choice-pair-is-selected',ok:true});
 for(const [option,expected] of [['关闭','关闭'],['对侧【左侧】呼出','对侧【左侧】呼出'],['同侧【右侧】呼出','同侧【右侧】呼出']]){await chooseControl('呼出YeManCC控制中心位置',option);const cfg=await page.evaluate(()=>window.__fixture.padProfiles.steamdeck);assert.equal(cfg.summonPosition,option==='对侧【左侧】呼出'?'opposite':option==='同侧【右侧】呼出'?'same':'off');assert.equal(cfg.summonEnabled,option!=='关闭');assert.equal(await controlValue('呼出YeManCC控制中心位置'),expected);cases.push({name:'summon-position-dropdown-'+option,ok:true})}
 await switchPersona('dualsense-edge',true);await setLayout('关闭');
 for(const [option,mask] of [['关闭',0],['只开启 PS',1],['只开启静音',2],['都开启',3]]){await chooseControl('专用按键组合',option);const cfg=await page.evaluate(()=>window.__fixture.padProfiles['dualsense-edge']);assert.equal(cfg.specialMask,mask);assert.equal(cfg.specialEnabled,mask!==0);cases.push({name:'ps-special-dropdown-'+mask,ok:true})}
 for(const [option,mask] of [['LFN+RFN',5],['LB+RB',10],['全开启',15],['全关闭',0]]){await chooseControl('背部按键组合',option);const cfg=await page.evaluate(()=>window.__fixture.padProfiles['dualsense-edge']);assert.equal(cfg.rearMask,mask);assert.equal(cfg.rearEnabled,mask!==0);assert.equal(await controlValue('背部按键组合'),option);cases.push({name:'ps-rear-dropdown-'+mask,ok:true})}
 await verifyRearMenu(['LFN+RFN','LB+RB','全开启','全关闭'],'ps-rear-combinations-dropdown.png','PS5-rear-menu-has-only-four-real-name-choices');
 const nativeMain=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8');
 const summonHandler=nativeMain.match(/case ymcc::screenpads::kSummonMessage:([\s\S]*?)case ymcc::screenpads::kRefreshMessage:/)?.[1];
 assert.ok(summonHandler,'Screen-button owner route must exist');assert.match(summonHandler,/nativeYmccShortcutEmit\("window\.summon",\s*0\);/);
 assert.match(fs.readFileSync(path.join(root,'native/screen_button_overlay.h'),'utf8'),/PostMessageW\(parent,kSummonMessage,0,0\)/);cases.push({name:'Y-uses-default-summon-route-without-forced-Windows-maximize',ok:true});
 await switchPersona('disabled',false);
 assert.equal(await page.locator('button[aria-label="专用按键组合"]').isDisabled(),false);
 assert.equal(await page.locator('button[aria-label="背部按键组合"]').isDisabled(),true);
 assert.equal(await page.locator('button[aria-label="呼出YeManCC控制中心位置"]').isDisabled(),false);
 cases.push({name:'disabled-output-special-dropdown-remains-actionable-with-rear-gate-unchanged',ok:true});
 await page.locator('button[aria-label="专用按键组合"]').click();
 assert.deepEqual((await page.locator('.dd-menu:visible').last().getByRole('option').allTextContents()).map(s=>s.trim()),['关闭','开启Steam全部','开启PS5全部']);
 await page.keyboard.press('Escape');cases.push({name:'disabled-output-has-exactly-three-requested-special-choices',ok:true});
 const otherProfilesBefore=await page.evaluate(()=>JSON.stringify([window.__fixture.padProfiles.steamdeck,window.__fixture.padProfiles['dualsense-edge'],window.__fixture.padProfiles.elite]));
 for(const [option,mode] of [['开启Steam全部','steamdeck'],['开启PS5全部','ps5'],['关闭','off']]){
  await chooseControl('专用按键组合',option);assert.equal(await controlValue('专用按键组合'),option);
  const stored=await page.evaluate(()=>({disabled:window.__fixture.padProfiles.disabled,targetEnabled:window.__fixture.targetEnabled,persona:window.__fixture.currentPersona,lastSave:window.__fixture.savedPads.at(-1)}));
  assert.equal(stored.disabled.standaloneSpecialMode,mode);assert.equal(stored.targetEnabled,false);assert.equal(stored.persona,'disabled');
  assert.deepEqual(stored.lastSave,{persona:'disabled',config:{standaloneSpecialMode:mode}});
  cases.push({name:'disabled-output-special-selection-'+mode+'-saves-only-overlay-preset',ok:true});
 }
 assert.equal(await page.evaluate(()=>JSON.stringify([window.__fixture.padProfiles.steamdeck,window.__fixture.padProfiles['dualsense-edge'],window.__fixture.padProfiles.elite])),otherProfilesBefore);
 cases.push({name:'disabled-special-dropdown-never-overwrites-Steam-PS-Xbox-profiles',ok:true});
 await chooseControl('专用按键组合','开启Steam全部');await switchPersona('elite',true);await switchPersona('disabled',false);
 assert.equal(await controlValue('专用按键组合'),'开启Steam全部');cases.push({name:'disabled-special-preset-restores-after-persona-switch',ok:true});
 await page.locator('button[aria-label="专用按键组合"]').click();await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.dd-menu')).opacity)===1);
 await capture(page,'disabled-special-three-options.png',{animations:'disabled'});await page.keyboard.press('Escape');
 await chooseControl('专用按键组合','关闭');
 await switchPersona('steamdeck',true);await page.locator('button[aria-label="专用按键组合"]').focus();await action('confirm');assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name:'只开启 Steam',exact:true}).count(),1);await page.keyboard.press('Escape');cases.push({name:'gamepad-opens-special-dropdown',ok:true});
 await page.locator('button[aria-label="背部按键组合"]').focus();await action('confirm');assert.equal(await page.locator('.dd-menu:visible').last().getByRole('option',{name:'L5+R5',exact:true}).count(),1);await page.keyboard.press('Escape');cases.push({name:'gamepad-opens-rear-dropdown',ok:true});
 await setLayout('关闭');await chooseControl('呼出YeManCC控制中心位置','关闭');await chooseControl('专用按键组合','关闭');await chooseControl('背部按键组合','全关闭');assert.equal(await scale.count(),0);assert.equal(await page.locator('input[aria-label="触摸板显示透明度"]').count(),0);cases.push({name:'all-dropdown-overlays-off-hide-shared-sliders',ok:true});
 await chooseControl('呼出YeManCC控制中心位置','同侧【右侧】呼出');assert.equal(await scale.count(),1);assert.equal(await page.locator('input[aria-label="触摸板显示透明度"]').count(),1);cases.push({name:'summon-only-mode-retains-shared-sliders',ok:true});
await capture(page,'touchpad-off-independent-buttons.png');
 const body=await page.locator('body').innerText();assert.ok(!body.includes('屏幕双触摸板'));for(const removed of ['模拟触摸自测','键盘模式按区域中心判断方向','左右区域已显示','底部点击条'])assert.ok(!body.includes(removed),removed);assert.equal(await page.locator('.screen-touchpad-test').count(),0);cases.push({name:'removed-explanations-and-public-selftest',ok:true});
 await capture(page,'controller-settings.png');await page.evaluate(()=>window.__disableSteam(true));assert.equal(await steam.isDisabled(),true);cases.push({name:'disabled-slider-stays-disabled',ok:true});assert.deepEqual(errors,[]);
 record({ok:true,cases,errors,realGamepadEngine:true,realVueComponents:true,steamModified:false});
 }
}finally{
 try{await browserRun?.close();}finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
}
assert(receipt?.ok===true,'Missing successful screen browser receipt');
if(out)writeBootFixtureFile(out,reportName,JSON.stringify(receipt,null,2));
console.log('SCREEN_TOUCHPADS_BROWSER_RECEIPT '+JSON.stringify(receipt));
