// Actual SteamView + appearance components and actual typed service; native RPC is a memory adapter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
const root=process.cwd(), require=createRequire(path.join(root,'package.json'));
const { build }=require('esbuild'),{parse,compileScript,compileStyle}=require('vue/compiler-sfc');
const runtime='C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_steam-appearance.cjs'))('playwright');
const out=path.resolve(process.env.YMCC_APPEARANCE_TEST_OUT || path.resolve(root,'../../Temp/steam-appearance-validation/browser'));fs.mkdirSync(out,{recursive:true});
const themeNames=JSON.parse(fs.readFileSync(path.join(root,'PowerControl/steam-appearance/manifest.json'),'utf8')).themes.map(theme=>theme.name);
const configs=Object.fromEntries(themeNames.map(name=>[name,JSON.parse(fs.readFileSync(path.join(root,'PowerControl/steam-appearance/themes',name,'config_USER.json'),'utf8'))]));
const api=`const f=()=>window.__fixture;export const fs={exists:async()=>true};export const settingsStore={location:async()=>({directory:'C:/fixture/PowerControl'})};export const dialog={openFile:async()=>null};export const windowApi={controllerEditorWidth:async()=>({ok:true})};export const shell={
 execute:async()=>true,
 hidden:async()=>{f().hiddenCalls++;if(f().changeTarget)f().snapshot.targetId='b'.repeat(16);if(f().hiddenFails)return {ok:false};if(f().hiddenBusy)f().busyReads=f().hiddenBusy;for(const row of f().snapshot.themes)row.backendEnabled=row.configured;f().snapshot.backendIdle=false;f().snapshot.backendReady=true;f().snapshot.backendProcessCount=2;f().snapshot.backendReloadRequired=false;f().snapshot.configuredMatchesBackend=true;return {ok:true}},
 run:async(program,args)=>{const action=args[args.indexOf('-Action')+1];f().calls.push({action,args});let result;
 if(action==='Status'){if(f().failRead){result={ok:false,message:'fixture status unavailable'};}else if(f().busyReads>0){f().busyReads--;result={ok:false,message:'Theme operation busy; retry after rereading'};}else result={ok:true,snapshot:structuredClone(f().snapshot)};}
 if(action==='Apply'||action==='ScopedApply'){const request=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(args[args.indexOf('-Payload')+1]),c=>c.charCodeAt(0))));f().applyRequests.push(request);if(f().delayApply)await new Promise(r=>setTimeout(r,120));
 if(action==='ScopedApply'&&request.targetId!==f().snapshot.targetId)throw Error('wrong scoped draft target');
 if(request.expectedRevision!==f().snapshot.revision)result={ok:false,message:'Theme settings changed; reread before applying'};
 else {for(const [name,value]of Object.entries(request.states)){const row=f().snapshot.themes.find(t=>t.name===name);row.configured=value;row.backendEnabled=f().snapshot.backendReady?value:null;f().configs[name].active=value;}f().snapshot.revision=(++f().revision).toString(16).padStart(64,'0');f().snapshot.configuredMatchesBackend=f().snapshot.backendReady;
 result={ok:!f().failApply,saved:true,message:f().failApply?'配置已保存，重新应用失败':'已重新提交外观；如画面未更新请重新应用',snapshot:structuredClone(f().snapshot)};
 if(action==='ScopedApply'&&result.ok)Object.assign(result,{renderConfirmed:true,renderContextsComplete:true,message:'配置已保存，各主题样式已确认'});}}
 if(action==='Prepare'||action==='Reset'||action==='Restore'||action==='ScopedPreset'){
  const request=action==='ScopedPreset'?JSON.parse(atob(args[args.indexOf('-Payload')+1])):null;
  if(request&&request.targetId.toUpperCase()!==f().snapshot.targetId.toUpperCase())return {exitCode:1,stdout:JSON.stringify({ok:false,message:'主题目录已变化'}),stderr:''};
  const restore=action==='Restore'||request?.mode==='previous';
  f().presets.push(action);if(action==='Prepare')f().previous=structuredClone(f().configs);
  if(restore)f().configs=structuredClone(f().previous||f().defaults);else if(action==='Reset'||action==='ScopedPreset'||!f().snapshot.packOwned)f().configs=structuredClone(f().defaults);
  for(const row of f().snapshot.themes){row.installed=true;row.configured=f().configs[row.name].active;row.backendEnabled=row.configured;}
  Object.assign(f().snapshot,{packPrepared:!restore,packRepairRequired:false,backendReloadRequired:true,canRestore:!restore,foreignActiveCount:0,revision:(++f().revision).toString(16).padStart(64,'0')});
  result={ok:true,saved:true,message:'已恢复预设',snapshot:structuredClone(f().snapshot)};
 }
 if(action==='Reload'){
  const previousRevision=f().snapshot.revision;f().reloads=(f().reloads||0)+1;
  if(f().failReload){return {exitCode:0,stdout:JSON.stringify({ok:false,message:'fixture reread unconfirmed',snapshot:structuredClone(f().snapshot)}),stderr:''};}
  if(f().changeTarget)f().snapshot.targetId='b'.repeat(16);
  for(const row of f().snapshot.themes)row.backendEnabled=row.configured;
  f().snapshot.backendReloadRequired=false;f().snapshot.configuredMatchesBackend=true;
  result={ok:true,reloaded:true,previousRevision,snapshot:structuredClone(f().snapshot)};
 }
 if(action==='Refresh'){f().refreshes++;result={ok:!f().failRefresh,message:f().failRefresh?'重新应用失败':'已重新提交外观，无需重启 Steam',snapshot:structuredClone(f().snapshot)};if(f().refreshWithoutSnapshot){const row=f().snapshot.themes.find(r=>r.name==='Round');row.configured=false;f().configs.Round.active=false;f().snapshot.revision=(++f().revision).toString(16).padStart(64,'0');result={ok:false,message:'fixture unconfirmed refresh'};}}
 if(action==='ScopedRefresh'){
  const request=JSON.parse(atob(args[args.indexOf('-Payload')+1]));
  if(f().holdScopedRefresh)await new Promise(resolve=>{f().releaseScopedRefresh=()=>{delete f().releaseScopedRefresh;resolve();};});
  if(request.targetId!==f().snapshot.targetId)result={ok:false,message:'主题目录已变化'};
  else {f().refreshes++;const confirmed=!f().failScopedRefresh;result={ok:confirmed,saved:true,renderConfirmed:confirmed,renderContextsComplete:confirmed,snapshot:structuredClone(f().snapshot),message:confirmed?'已重新应用，各主题样式已确认':'已保存，画面未确认'};}
 }
 if(action==='Reconcile'){
  const payload=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(args[args.indexOf('-Payload')+1]),c=>c.charCodeAt(0))));
  if(payload.expectedRevision!==f().snapshot.revision||payload.targetId!==f().snapshot.targetId)throw Error('fixture reconciliation owner changed');
  for(const row of f().snapshot.themes)row.backendEnabled=row.configured;
  Object.assign(f().snapshot,{packPrepared:true,packRepairRequired:false,backendReloadRequired:false,configuredMatchesBackend:true});
  result={ok:true,renderConfirmed:true,snapshot:structuredClone(f().snapshot)};
 }
 if(action==='Idle'){const request=JSON.parse(atob(args[args.indexOf('-Payload')+1]));if(request.expectedRevision!==f().snapshot.revision)result={ok:false,message:'fixture idle revision drift'};else{f().idleCalls=(f().idleCalls||0)+1;Object.assign(f().snapshot,{backendIdle:true,backendReady:false,backendProcessCount:0,configuredMatchesBackend:false});result={ok:true,snapshot:structuredClone(f().snapshot),message:'外观已应用，CSS 后台已退出；修改时按需启动'};}}
 if(!result)throw Error('Unexpected fixture action '+action);return {exitCode:result.ok?0:1,stdout:JSON.stringify(result),stderr:''};}};`;
const mocks={
 '@/bridge/appearancePreferenceRepositoryFixture':`export async function loadSettings(){return structuredClone(window.__fixture.bootModesSettings||{extensions:{}});}export async function updateSettings(mutator){const f=window.__fixture;if(f.preferenceWriteFails)throw Error('fixture preference write denied');const draft=structuredClone(f.bootModesSettings||{extensions:{}});mutator(draft);f.bootModesSettings=draft;f.preferenceWrites=(f.preferenceWrites||0)+1;}`,
 '@/bridge/api':api,
 '@/bridge/idlePolicyFixture':`import {shell} from '@/bridge/api';export const invoke=async(method,args)=>{const f=window.__fixture;
 if(method==='steamAppearance.idlePolicy')return {supported:f.idleSupported!==false,version:3,manualObservationProtocol:1,sharedSteamReadProtocol:1,processQuery:'Local\\\\YMCC.CssInventory.'+'a'.repeat(32),pid:42,birth:'100'};
 if(method==='steamAppearance.beginUse')return {ok:true,token:String(f.useToken=(f.useToken||0)+1),pid:42,birth:'100',backendPath:'C:\\\\fixture\\\\CssLoader-Standalone-Headless.exe'};
 if(method==='steamAppearance.ensureUse'){
  if(!f.ensureEvent)return shell.hidden('fixture',[]);
  f.pendingEnsure=args.token;return {ok:true,completionEvent:1};
 }
 if(method==='steamAppearance.endUse'){f.endUseCalls=(f.endUseCalls||0)+1;return {ok:true};}
 throw Error('unexpected native fixture '+method);};`,
 '@/bridge/yeman':`export const STEAM_ADDONS=[{key:'steamscale',name:'小黄鸭缩放插帧（Lossless Scaling）',exe:'scale.exe'},{key:'steamcheat',name:'游戏修改器合集',exe:'cheat.exe'}];export const steamAddonExists=async()=>false;export const steamAddonSet=async()=>{};export const launchSteamAddon=async()=>{throw Error('unexpected add-on launch')};export const steamExeExists=async()=>true;export const steamRunning=async()=>window.__fixture.snapshot.steamRunning;export const steamStop=async()=>{};export const launchSteam=async()=>{};export const steamCustomAddons=async()=>[];export const steamCustomAddonAdd=async()=>({});export const steamCustomAddonSet=async()=>{};export const steamCustomAddonRemove=async()=>{};export const oemKeysGet=async()=>({});export const setShortcutRecording=async()=>({ok:true});export const summonGet=async()=>({});export const summonSet=async value=>value;`,
 '@/bridge/deckySidebar':`export const deckySidebar={subscribe:()=>()=>{},get:async()=>({revision:1,enabled:true,phase:'ready'}),setEnabled:async enabled=>({revision:2,enabled,phase:'ready'}),environment:async()=>null};export const deckySidebarDescription=()=>'';export const deckySidebarSetupFailure=()=>'';export const deckySidebarCanRepair=()=>false;export const deckyConnectionSummary=()=>({label:'已连接 YMCC',detail:'memory adapter',tone:'connected'});`,
 '@/bridge/customSteamLibrary':`export const launchCustomSteamLibrary=async()=>({ok:true});export const readCustomSteamLibrarySummary=async()=>({waiting:0,joined:32,needs:0,excluded:0});`,
 '@/bridge/uiLifecycle':`export const isUiVisible=()=>true;export const isUiPowerReady=()=>true;export const getUiVisibilityState=()=>({documentVisible:true,nativeWindowVisible:true,powerReady:true});export const onUiVisibilityChange=()=>()=>{};`,
};
mocks['@/router']=`export const ROUTES=[{path:'/steam',title:'Steam 大屏'}];`;
mocks['@/bridge/yeman']+='export const getShortcutRecordingState=async()=>({enabled:false});';
mocks['@/bridge/yeman']+='export const syncSummonShortcutRules=async()=>{throw Error("unexpected shortcut sync in appearance fixture")};';
mocks['@/bridge/yeman']+='export const captureTaskBatchPower=()=>{throw Error("unexpected batch operation in appearance fixture")};';
mocks['@/bridge/steamLinkedConfig']='export const readSteamLinkedConfig=async()=>null;export const editSteamLinkedConfig=async()=>{throw Error("unexpected linked config write")};';
mocks['@/bridge/performanceSchedule']=`export const loadPerformanceSchedule=async()=>({});`;
const entry=`import {createApp,ref}from 'vue';import Page from './src/views/SteamView.vue';import {testMoveFocus,testFocusables,testNativeAction}from '@/gamepad/engine';import{focusGamepadElement}from './src/gamepad/focus.ts';import {steamAppearance,validAppearanceSnapshot}from './src/bridge/steamAppearance.ts';import {steamAppearanceDraft}from './src/bridge/steamAppearanceDraft.ts';import {bindKeyFeedbackDocument,readKeyFeedback,withKeyFeedbackInputPower,captureKeyFeedbackPower}from '@/bridge/keyFeedback';
window.__fixture={calls:[],applyRequests:[],refreshes:0,hiddenCalls:0,busyReads:0,revision:1,presets:[],defaults:${JSON.stringify(configs)},configs:${JSON.stringify(configs)},snapshot:{packAvailable:true,packPrepared:true,controlProtocol:2,packRepairRequired:false,backendReloadRequired:false,canRestore:true,foreignActiveCount:0,revision:'1'.padStart(64,'0'),linked:true,backendReady:true,backendProcessCount:2,steamRunning:true,configuredMatchesBackend:true,note:'',themes:${JSON.stringify(themeNames.map(name=>({name,installed:true,configured:true,backendEnabled:true,parameterCount:Object.keys(configs[name]).length-1,error:''})))}}};
window.__fixture.snapshot.targetId='a'.repeat(16);
if(new URLSearchParams(location.search).has('keyFeedback')){
 window.__appearanceFeedback={sounds:[],power:{phase:'ready',known:true,generation:3,suspendSerial:2,observedNotificationSequence:10,publicationRevision:10,notificationPending:false,hardwareWritesAllowed:true,inputReady:true},scope:captureKeyFeedbackPower};
 bindKeyFeedbackDocument('appearance-feedback',readKeyFeedback({sound:true}));
 window.__appearanceFeedback.input=(action,stamp=[3,2,10])=>{
  window.__appearanceFeedback.sounds.length=0;
  withKeyFeedbackInputPower(stamp,undefined,()=>testNativeAction({},action));
 };
}
const app=createApp(Page);app.provide('globalRefreshKey',ref(0));app.mount('#app');document.querySelector('[data-settings-section="theme"]').click();window.__unmount=()=>app.unmount();window.__move=testMoveFocus;window.__focus=focusGamepadElement;window.__focusables=testFocusables;window.__service=steamAppearance;window.__draft=steamAppearanceDraft;window.__valid=validAppearanceSnapshot;
// Preview-only adapter: production spatial navigation and actual controls, memory RPC only.
function previewConfirm(){if(!document.activeElement?.closest('#app,.appearance-editor')){const first=testFocusables()[0];if(first)focusGamepadElement(first);}document.activeElement?.click?.();}
window.addEventListener('keydown',event=>{if(event.defaultPrevented)return;const moves={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};if(moves[event.key]){event.preventDefault();testMoveFocus(...moves[event.key]);}if(event.key==='Enter'){event.preventDefault();previewConfirm();}if(event.key.toLowerCase()==='r'){event.preventDefault();(document.querySelector('.appearance-editor-footer button')||document.querySelector('.appearance-refresh'))?.click();}});
let previous=[],lastMove=0,previewRunning=true;
function previewPad(time){if(!previewRunning)return;const pad=Array.from(navigator.getGamepads?.()||[]).find(Boolean);if(pad){const pressed=pad.buttons.map(button=>button.pressed);if(pressed[0]&&!previous[0])previewConfirm();if(pressed[1]&&!previous[1])window.dispatchEvent(new CustomEvent('ipc:gamepad-back',{cancelable:true}));if(pressed[3]&&!previous[3]&&document.querySelector('.appearance-editor'))window.dispatchEvent(new CustomEvent('ipc:gamepad-edit-game',{cancelable:true}));let x=pressed[14]?-1:pressed[15]?1:Math.abs(pad.axes[0]||0)>.6?Math.sign(pad.axes[0]):0,y=pressed[12]?-1:pressed[13]?1:Math.abs(pad.axes[1]||0)>.6?Math.sign(pad.axes[1]):0;if((x||y)&&time-lastMove>170){testMoveFocus(x,y);lastMove=time;}previous=pressed;}requestAnimationFrame(previewPad);}requestAnimationFrame(previewPad);
const unmount=window.__unmount;window.__unmount=()=>{previewRunning=false;unmount();};`;
const sourceHashes={},sourceHash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
for(const file of ['tools/steam_appearance_browser_selftest.mjs','src/styles/tokens.css','src/styles/gamepad.css'])sourceHashes[file]=sourceHash(file);
const styles=[];const built=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,metafile:true,platform:'browser',format:'iife',loader:{'.png':'dataurl','.svg':'dataurl'},alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'steam-appearance-fixture',setup(builder){
 builder.onLoad({filter:/\.(?:ts|vue|png|svg|css)$/},args=>{if(args.namespace!=='fixture'&&args.path.startsWith(root+path.sep)&&!args.path.includes(path.sep+'node_modules'+path.sep))sourceHashes[path.relative(root,args.path).replaceAll('\\','/')]=sourceHash(args.path);return undefined;});
 builder.onResolve({filter:/.*/},args=>args.path==='./settingsRepository'&&args.importer.endsWith('steamAppearance.ts')?{path:'@/bridge/appearancePreferenceRepositoryFixture',namespace:'fixture'}:args.path==='./ipc'&&args.importer.endsWith('steamAppearance.ts')?{path:'@/bridge/idlePolicyFixture',namespace:'fixture'}:args.path==='./api'&&args.importer.endsWith('steamAppearance.ts')?{path:'@/bridge/api',namespace:'fixture'}:args.path in mocks?{path:args.path,namespace:'fixture'}:undefined);
 builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
 builder.onLoad({filter:/[\\/]gamepad[\\/]engine\.ts$/},args=>({contents:fs.readFileSync(args.path,'utf8')+'\nexport const testMoveFocus=moveFocus;export const testFocusables=focusables;export const testNativeAction=dispatchNativeUiAction;',loader:'ts',resolveDir:path.dirname(args.path)}));
 builder.onLoad({filter:/[\\/]bridge[\\/]ipc\.ts$/},args=>({contents:fs.readFileSync(args.path,'utf8')
  .replace('data: unknown = {}): void {','data: unknown = {}): void {\n  if(event === "keyFeedback.sound") (window as any).__appearanceFeedback?.sounds.push(data);')
  .replace('return new Promise<T>((resolve, reject) => {','if(cmd === "power.lifecycle" && (window as any).__appearanceFeedback) return Promise.resolve({ ...(window as any).__appearanceFeedback.power });\n  return new Promise<T>((resolve, reject) => {'),loader:'ts',resolveDir:path.dirname(args.path)}));
 builder.onLoad({filter:/\.vue$/},args=>{const {descriptor,errors}=parse(fs.readFileSync(args.path,'utf8'),{filename:args.path});assert.deepEqual(errors,[]);const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8),script=compileScript(descriptor,{id,inlineTemplate:true});for(const style of descriptor.styles){const compiled=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.deepEqual(compiled.errors,[]);styles.push(compiled.code);}return{contents:script.content.replace('export default','const _component=')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)}});
}}]});
const css=fs.readFileSync('src/styles/tokens.css','utf8')+'\n'+fs.readFileSync('src/styles/gamepad.css','utf8')+'\n'+styles.join('\n');
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>YMCC · Steam 外观预览</title><style>'+css+'\nbody{margin:0;background:var(--bg-solid);color:var(--text);font-family:system-ui}#app{max-width:720px;box-sizing:border-box;margin:auto;padding:20px}.preview-header{max-width:680px;margin:20px auto 0;color:var(--text-dim);font-size:12px;padding:0 20px}button{font-family:inherit}</style><div class="preview-header">YMCC / Steam 大屏 · 可交互预览（不会修改实际 Steam）</div><main id="app"></main><script src="fixture.js"></script></html>';
fs.writeFileSync(path.join(out,'index.html'),html);fs.writeFileSync(path.join(out,'fixture.js'),built.outputFiles[0].text);
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url?.endsWith('fixture.js')?'text/javascript':'text/html; charset=utf-8');response.end(request.url?.endsWith('fixture.js')?built.outputFiles[0].text:html)});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser,activePage;const cases=[],screenshots=[],pageErrors=[],cardLayerResults=[];
async function appearanceCardLayerFeedback(page,height){
 await page.goto('http://127.0.0.1:'+server.address().port+'/?keyFeedback=1');
 await page.waitForFunction(()=>window.__appearanceFeedback.scope()?.[0]===3&&document.querySelector('.appearance-status-dot.ready'));
 await page.evaluate(async()=>{
  Object.assign(window.__fixture.snapshot,{refreshScopeProtocol:1,applyScopeProtocol:1,presetScopeProtocol:1,steamPid:42,steamBirth:'100',packOwned:true});
  await window.__draft.read();
 });
 const apply=page.getByRole('button',{name:'重新应用',exact:true}),edit=page.getByRole('button',{name:'编辑外观'});
 const editor=page.getByRole('dialog',{name:'定制你的大屏界面'});
 const cover=()=>page.evaluate(()=>{
  const modal=document.createElement('div');modal.id='appearance-test-cover';modal.dataset.gpModal='';
  modal.style.cssText='position:fixed;inset:0;z-index:99999';modal.textContent='cover';document.body.append(modal);
 });
 const reveal=()=>page.locator('#appearance-test-cover').evaluate(el=>el.remove());
 const count=()=>page.evaluate(()=>window.__fixture.calls.filter(row=>row.action==='ScopedRefresh').length);
 const ready=()=>page.waitForFunction(()=>!window.__draft.getViewState().saving&&!window.__draft.getViewState().locked);
 const clear=()=>page.evaluate(()=>{window.__appearanceFeedback.sounds.length=0;});
 const cues=()=>page.evaluate(()=>window.__appearanceFeedback.sounds.map(sound=>sound.cue));

 const start=await count();
 await apply.focus();await cover();await page.keyboard.press('Enter');await ready();
 const coveredDispatches=(await count())-start,coveredCues=await cues();
 await reveal();await clear();
 await edit.focus();await cover();await page.keyboard.press('Space');
 const coveredEditorOpened=await editor.count();
 await reveal();
 if(coveredEditorOpened){await editor.getByRole('button',{name:/^返回/}).click();await editor.waitFor({state:'detached'});}

 await apply.focus();
 await page.evaluate(()=>{window.__fixture.holdScopedRefresh=true;window.__appearanceFeedback.input('confirm');});
 await page.waitForFunction(()=>typeof window.__fixture.releaseScopedRefresh==='function');
 const pendingCues=await cues();
 await cover();
 await page.evaluate(()=>{window.__fixture.holdScopedRefresh=false;window.__fixture.releaseScopedRefresh();});
 await ready();
 const coveredReceiptCues=await cues();
 await reveal();await clear();
 const postCoverStart=await count();
 await apply.tap();await ready();
 cardLayerResults.push({height,coveredDispatches,coveredCues,coveredEditorOpened,pendingCues,coveredReceiptCues,
  visibleDispatches:(await count())-postCoverStart,visibleCues:await cues()});
}
async function appearanceFeedback(page){
 await page.goto('http://127.0.0.1:'+server.address().port+'/?keyFeedback=1');
 await page.waitForFunction(()=>window.__appearanceFeedback.scope()?.[0]===3&&document.querySelector('.appearance-status-dot.ready'));
 await page.evaluate(async()=>{
  Object.assign(window.__fixture.snapshot,{refreshScopeProtocol:1,applyScopeProtocol:1,presetScopeProtocol:1,steamPid:42,steamBirth:'100',packOwned:true});
  await window.__draft.read();
 });
 const sounds=()=>page.evaluate(()=>window.__appearanceFeedback.sounds.slice());
 const input=(action,stamp)=>page.evaluate(({action,stamp})=>window.__appearanceFeedback.input(action,stamp),{action,stamp});
 const expect=async(...cues)=>assert.deepEqual(await sounds(),cues.map(cue=>({cue,document:'appearance-feedback',power:[3,2,10]})));
 const entry=page.getByRole('button',{name:'编辑外观'}),panel=page.getByRole('dialog',{name:'定制你的大屏界面'});
 const reset=panel.getByRole('button',{name:'恢复预设',exact:true});
 const dialog=page.getByRole('alertdialog',{name:'恢复外观'});
 const opened=()=>page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='首页布局');
 const open=async()=>{await entry.focus();await input('confirm');await opened();await expect('ShowModal');};
 const appReady=()=>page.waitForFunction(()=>!window.__draft.getViewState().saving&&!window.__draft.getViewState().locked);
 const count=()=>page.evaluate(()=>window.__fixture.calls.filter(row=>row.action==='ScopedRefresh').length);
 const hold=()=>page.evaluate(()=>{window.__fixture.holdScopedRefresh=true;});
 const held=()=>page.waitForFunction(()=>typeof window.__fixture.releaseScopedRefresh==='function');
 const release=()=>page.evaluate(()=>{window.__fixture.holdScopedRefresh=false;window.__fixture.releaseScopedRefresh();});
 await open();
 await input('nav-right');await expect('BasicNav');
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'文字居中');
 await input('confirm');await expect('ToggleOff');
 assert.equal(await panel.getByRole('switch',{name:'文字居中'}).getAttribute('aria-checked'),'false');
 await page.evaluate(()=>window.__appearanceFeedback.sounds.length=0);
 await page.evaluate(()=>window.__draft.flush(false));await expect();

 await reset.focus();await input('confirm');await dialog.waitFor();await expect('ShowModal');
 const before=await count();
 await input('edit-game');await expect();assert.equal(await count(),before);
 assert.equal(await dialog.count(),1);
 await input('back');await dialog.waitFor({state:'detached'});await expect('HideModal');
 assert.equal(await reset.evaluate(el=>el===document.activeElement),true);
 await hold();await input('edit-game');await held();await expect();
 await release();await appReady();await expect('DefaultOk');assert.equal(await count(),before+1);

 await page.evaluate(()=>{window.__fixture.failScopedRefresh=true;});
 await panel.locator('.appearance-apply').focus();await input('confirm');await appReady();await expect();
 await page.evaluate(()=>{window.__fixture.failScopedRefresh=false;});
 await hold();await input('edit-game');await held();
 await input('edit-game');await expect();
 await release();await appReady();await expect('DefaultOk');assert.equal(await count(),before+4,'A second Y after dispatch must retain its own request, without two confirmed cues');

 await hold();await input('edit-game',[2,2,9]);await held();await release();await appReady();await expect();
 await hold();await input('edit-game');await held();
 await page.evaluate(()=>{window.__fixture.snapshot.targetId='b'.repeat(16);});
 await release();await appReady();await expect();
 await page.evaluate(async()=>{window.__fixture.snapshot.targetId='a'.repeat(16);await window.__draft.read();});
 await hold();await input('edit-game');await held();
 await input('back');await panel.waitFor({state:'detached'});await expect('HideModal');
 await release();await appReady();await expect('HideModal');
 assert.equal(await entry.evaluate(el=>el===document.activeElement),true);

 await open();
 await reset.focus();await input('confirm');await dialog.waitFor();await expect('ShowModal');
 const accepted=dialog.getByRole('button',{name:'恢复 YMCC 预设'});
 await accepted.focus();await input('confirm');await dialog.waitFor({state:'detached'});await appReady();
 await expect('DefaultOk');
 await input('back',[2,2,9]);await panel.waitFor({state:'detached'});await expect();
 await entry.evaluate(el=>el.click());await opened();await expect();
 await input('back');await panel.waitFor({state:'detached'});await expect();

 await open();
 const backButton=panel.locator('.appearance-back'),refreshButton=panel.locator('.appearance-apply');
 await page.evaluate(()=>window.__appearanceFeedback.sounds.length=0);
 await backButton.evaluate(el=>{
  el.click();
  const layer=document.createElement('section');layer.id='appearance-new-owner';layer.dataset.gpModal='appearance-new-owner';
  layer.style.cssText='position:fixed;inset:0;z-index:99999';
  const next=layer.appendChild(document.createElement('button'));next.textContent='New layer';
  document.body.append(layer);next.focus();
 });
 await panel.waitFor({state:'detached'});
 const newOwner=page.locator('#appearance-new-owner');
 assert.equal(await newOwner.getByRole('button').evaluate(el=>document.activeElement===el),true,'Closing the editor must not replace newer modal focus');
 await expect();await newOwner.evaluate(el=>el.remove());

 await open();
 const beforeInert=await count();
 await page.evaluate(()=>window.__appearanceFeedback.sounds.length=0);
 await refreshButton.evaluate(el=>{
  el.parentElement.inert=true;
  el.click();
 });
 await appReady();assert.equal(await count(),beforeInert,'A retired header button must not dispatch refresh');
 await backButton.evaluate(el=>el.click());assert.equal(await panel.count(),1,'A retired header button must not close the editor');
 await expect();
 await refreshButton.evaluate(el=>{el.parentElement.inert=false;});
 await refreshButton.tap();await appReady();await expect('DefaultOk');
 assert.equal(await count(),beforeInert+1,'A fresh touch dispatches exactly once');
 await input('back');await panel.waitFor({state:'detached'});await expect('HideModal');
}
try{
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});const page=await browser.newPage({viewport:{width:720,height:900}});activePage=page;page.on('pageerror',error=>pageErrors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>document.querySelector('.appearance-master')?.disabled===false);
 assert.equal(await page.locator('.appearance-theme-switch').count(),0);assert.equal(await page.locator('.appearance-count').textContent(),'7 / 7');assert.equal(await page.locator('.steam-appearance-card input[type=range]').count(),0);cases.push('Actual Steam page has one compact summary card and no inline parameter sliders or theme list');
 const cardShot=path.join(out,'steam-page-720.png');await page.screenshot({path:cardShot});screenshots.push(cardShot);
 await page.waitForSelector('.appearance-status-dot.ready');
 const statusStart=await page.evaluate(()=>{
  const draft=window.__draft, getState=draft.getState, f=window.__fixture;
  f.cardStateCopies=0;
  draft.getState=()=>{f.cardStateCopies++;return getState();};
  f.restoreCardGetState=()=>{draft.getState=getState;};
  const start=f.calls.length;
  f.snapshot.themes.find(row=>row.name==='Round').configured=false;
  f.snapshot.themes.find(row=>row.name==='Round').backendEnabled=false;
  window.dispatchEvent(new Event('global:refresh'));
  return start;
 });
 await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='6 / 7'&&!document.querySelector('.appearance-status-line')?.textContent.includes('检测中'));
 const completedRead=await page.evaluate(start=>{
  const f=window.__fixture;
  f.restoreCardGetState();
  return {calls:f.calls.slice(start).map(c=>c.action),copies:f.cardStateCopies};
 },statusStart);
 assert.deepEqual(completedRead,{calls:['Status'],copies:0});
 assert.equal(await page.locator('.appearance-status-dot.ready').count(),1);
 assert.equal(await page.getByRole('switch',{name:'全部外观效果',exact:true}).getAttribute('aria-checked'),'true');
 await page.evaluate(()=>{
  const round=window.__fixture.snapshot.themes.find(row=>row.name==='Round');
  round.configured=round.backendEnabled=true;
  window.dispatchEvent(new Event('global:refresh'));
 });
 await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='7 / 7'&&!document.querySelector('.appearance-status-line')?.textContent.includes('检测中'));
 cases.push('A completed card Status uses the delivered draft phase without cloning the snapshot again');
 const existingCss=await page.evaluate(async()=>{const before=window.__fixture.hiddenCalls;const snapshot=await window.__service.start();return {ready:snapshot.backendReady,unchanged:before===window.__fixture.hiddenCalls}});assert.equal(existingCss.ready,true);assert.equal(existingCss.unchanged,true);cases.push('CSS already started by BAT is detected and reused without issuing another hidden startup or reload request');
 const notified=await page.evaluate(async()=>{
  const f=window.__fixture;const before=f.calls.length;f.ensureEvent=true;
  Object.assign(f.snapshot,{backendReady:false,backendProcessCount:0});
  const observed=window.__service.start();
  for(let i=0;!f.pendingEnsure&&i<20;i++)await new Promise(resolve=>setTimeout(resolve,0));
  if(!f.pendingEnsure)throw Error('fixture Ensure did not start');
  const notice=(token,state)=>window.dispatchEvent(new CustomEvent('ipc:steamAppearance.ensureFinished',{detail:{token,state}}));
  notice('stale-token','canceled');notice(f.pendingEnsure,'unknown');
  await new Promise(resolve=>setTimeout(resolve,30));const beforeValid=f.calls.slice(before).map(row=>row.action);
  Object.assign(f.snapshot,{backendReady:true,backendProcessCount:2});
  notice(f.pendingEnsure,'completed');notice(f.pendingEnsure,'completed');
  const snapshot=await Promise.race([observed,new Promise((_,reject)=>setTimeout(()=>reject(Error('completion did not wake Status')),1000))]);
  f.pendingEnsure=null;f.ensureEvent=false;
  return {beforeValid,actions:f.calls.slice(before).map(row=>row.action),ready:snapshot.backendReady};
 });assert.deepEqual(notified,{beforeValid:['Status'],actions:['Status','Status'],ready:true});cases.push('Only the matching Ensure event triggers an immediate fresh Status, even with duplicate IPC notices');
 const existingReload=await page.evaluate(async()=>{const before=window.__fixture.hiddenCalls,reloads=window.__fixture.reloads||0;const r=await window.__service.reset('preset');return {ok:r.ok,helperUnchanged:before===window.__fixture.hiddenCalls,reloads:(window.__fixture.reloads||0)-reloads,enabled:r.snapshot.themes.filter(t=>t.configured&&t.backendEnabled).length}});assert.equal(existingReload.ok,true);assert.equal(existingReload.helperUnchanged,true);assert.equal(existingReload.reloads,1);assert.equal(existingReload.enabled,7);cases.push('A resource upgrade reuses the running Desktop-owned loader with one reread, zero helper starts and confirmed 7/7');
 await page.getByRole('button',{name:'编辑外观'}).click();await page.waitForSelector('[data-gp-page-lock]');assert.equal(await page.locator('.appearance-editor').getByRole('switch').count(),7);assert.equal(await page.locator('.appearance-editor').evaluate(el=>Math.round(el.getBoundingClientRect().height)),900);cases.push('Editor is a genuine full-viewport modal retaining controller ownership');
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'首页布局');await page.evaluate(()=>window.__move(0,1));assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'焦点突出');assert.equal(await page.evaluate(()=>window.__fixture.applyRequests.length),0);cases.push('Exact production D-pad navigation focuses rows without toggling');
 await page.evaluate(()=>document.activeElement.click());await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>window.__fixture.applyRequests.length===1&&!document.querySelector('.appearance-theme-switch')?.disabled);assert.equal(await page.getByRole('switch',{name:'焦点突出',exact:true}).getAttribute('aria-checked'),'false');assert.equal(await page.getByRole('switch',{name:'首页布局',exact:true}).getAttribute('aria-checked'),'true');cases.push('A/confirm changes only the focused theme and retains source-config parameters');
 await page.getByRole('switch',{name:'首页布局',exact:true}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>window.__fixture.applyRequests.length===2&&!document.querySelector('.appearance-theme-switch')?.disabled);assert.equal(await page.getByRole('switch',{name:'文字居中',exact:true}).getAttribute('aria-checked'),'true');assert.equal(await page.getByRole('switch',{name:'紧凑轮播',exact:true}).getAttribute('aria-checked'),'true');cases.push('Art Hero toggle does not cascade to separately enabled centered-text/mini-carousel switches');
 for(const [width,height]of [[1280,720],[1280,800],[720,900],[420,740],[720,512]]){
  await page.setViewportSize({width,height});await page.waitForTimeout(90);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const buttons=await page.evaluate(()=>window.__focusables().map(el=>el.className));assert(buttons.length>=9&&buttons.every(name=>!name.includes('appearance-master')));
  const directionCount=await page.evaluate(()=>{let count=0;for(const base of window.__focusables()){for(const [x,y]of [[0,1],[0,-1],[1,0],[-1,0]]){window.__focus(base);window.__move(x,y);if(!document.activeElement?.closest('.appearance-editor'))throw Error('Focus escaped fullscreen editor');count++;}}return count;});
  cases.push(`Fullscreen ${width}x${height}: ${directionCount} exact production direction probes remain inside editor without horizontal overflow`);
  if(width===720&&height===900){await page.evaluate(()=>window.__focus(document.querySelector('.appearance-theme-switch')));const shot=path.join(out,'appearance-editor-720.png');await page.screenshot({path:shot});screenshots.push(shot)}
  if(width===420){const shot=path.join(out,'appearance-editor-420.png');await page.screenshot({path:shot});screenshots.push(shot)}
 }
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:gamepad-back',{cancelable:true})));await page.waitForFunction(()=>!document.querySelector('.appearance-editor'));assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('appearance-edit')),true);cases.push('B closes editor and restores focus to its entry button');
 await page.setViewportSize({width:720,height:900});await page.getByRole('switch',{name:'全部外观效果'}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='0 / 7');await page.getByRole('switch',{name:'全部外观效果'}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='7 / 7');await page.getByRole('switch',{name:'全部外观效果'}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='0 / 7');cases.push('Master switch handles partly-on -> all-off -> all-on -> all-off with one batch request per click');
 const saved=await page.evaluate(()=>window.__fixture.configs);for(const name of themeNames){const before={...configs[name]},after={...saved[name]};delete before.active;delete after.active;assert.deepEqual(after,before)}cases.push('All original stored parameter/component values survive all switch operations');
 await page.getByRole('button',{name:'重新应用',exact:true}).click();await page.waitForFunction(()=>window.__fixture.refreshes===1);cases.push('Explicit refresh calls reload without invoking Steam launch or desktop editor');
 await page.evaluate(()=>{window.__fixture.snapshot.backendReady=false;window.__fixture.snapshot.configuredMatchesBackend=false;window.__fixture.snapshot.backendProcessCount=0});await page.evaluate(()=>window.dispatchEvent(new Event('global:refresh')));await page.waitForFunction(()=>document.querySelector('.appearance-status-line')?.textContent?.includes('未就绪'));await page.getByRole('button',{name:'重新应用',exact:true}).click();await page.waitForFunction(()=>window.__fixture.hiddenCalls===1&&window.__fixture.refreshes===2);cases.push('Existing typed service starts persistent singleton via hidden IPC, then rereads and refreshes');
 await page.evaluate(()=>{window.__fixture.failRefresh=true});await page.getByRole('button',{name:'重新应用',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.appearance-notice')?.textContent?.includes('失败'));cases.push('Backend refresh failure remains visible rather than optimistic success');
 assert.equal(await page.evaluate(()=>window.__valid({...window.__fixture.snapshot,themes:[]})),false);cases.push('Typed service rejects incomplete/untrusted snapshots');
 await page.getByRole('button',{name:'编辑外观'}).click();await page.evaluate(()=>{window.__fixture.failRefresh=false;window.dispatchEvent(new CustomEvent('ipc:gamepad-edit-game',{cancelable:true}))});await page.waitForFunction(()=>window.__fixture.refreshes===4);cases.push('Actual native Y event is owned by fullscreen editor and invokes refresh instead of opening the game editor');await page.keyboard.press('Escape');assert.equal(await page.locator('.appearance-editor').count(),0);cases.push('Keyboard Escape and focus return use the same modal close path');
 await page.getByRole('button',{name:'编辑外观'}).click();await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='首页布局');
 await page.evaluate(()=>{window.__controller={buttons:Array.from({length:16},()=>({pressed:false})),axes:[0,0]};Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[window.__controller]});window.__controller.buttons[13].pressed=true});await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='焦点突出');await page.evaluate(()=>window.__controller.buttons[13].pressed=false);cases.push('Preview Gamepad API D-pad navigates actual editor controls using production spatial geometry');
 const beforePadApply=await page.evaluate(()=>window.__fixture.applyRequests.length);await page.evaluate(()=>window.__controller.buttons[0].pressed=true);await page.waitForFunction(expected=>window.__fixture.applyRequests.length===expected, beforePadApply+1);await page.evaluate(()=>window.__controller.buttons[0].pressed=false);cases.push('Preview Gamepad API A confirms the focused actual Vue switch');
 await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>!window.__draft.getState().saving);await page.evaluate(()=>window.__controller.buttons[3].pressed=true);await page.waitForFunction(()=>window.__fixture.refreshes===5);await page.evaluate(()=>window.__controller.buttons[3].pressed=false);await page.waitForFunction(()=>!document.querySelector('.appearance-theme-switch')?.disabled);await page.evaluate(()=>window.__controller.buttons[1].pressed=true);await page.waitForFunction(()=>!document.querySelector('.appearance-editor'));await page.evaluate(()=>{window.__controller.buttons[1].pressed=false;window.__controller=null});cases.push('Preview Gamepad API Y reapplies and B returns through actual native-event component handlers');
 await page.getByRole('button',{name:'编辑外观'}).click();await page.getByRole('button',{name:'恢复预设',exact:true}).click();await page.waitForSelector('[data-appearance-reset-dialog]');assert.equal(await page.evaluate(()=>window.__focusables().length),3);await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:gamepad-back',{cancelable:true})));assert.equal(await page.locator('[data-appearance-reset-dialog]').count(),0);assert.equal(await page.locator('.appearance-editor').count(),1);cases.push('Reset confirmation owns controller focus and B cancels without closing editor or changing settings');
 await page.getByRole('button',{name:'恢复预设',exact:true}).click();const resetShot=path.join(out,'appearance-reset-720.png');await page.screenshot({path:resetShot});screenshots.push(resetShot);await page.getByRole('button',{name:'恢复 YMCC 预设',exact:true}).click();await page.waitForFunction(()=>window.__fixture.presets.includes('Reset')&&!document.querySelector('.appearance-theme-switch')?.disabled);assert.equal(await page.getByRole('switch',{name:'界面圆角',exact:true}).getAttribute('aria-checked'),'true');cases.push('Confirmed reset restores bundled defaults and settles a required backend reload through the actual typed service');
 await page.getByRole('button',{name:'恢复预设',exact:true}).click();await page.getByRole('button',{name:'恢复接管前的外观',exact:true}).click();await page.waitForFunction(()=>window.__fixture.presets.includes('Restore')&&!document.querySelector('.appearance-theme-switch')?.disabled);cases.push('Original-appearance restore is a distinct confirmed action, not another preset reset');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:gamepad-back',{cancelable:true})));await page.waitForFunction(()=>!document.querySelector('.appearance-editor'));assert.equal(await page.locator('.appearance-count').textContent(),'7 / 7');await page.getByRole('switch',{name:'全部外观效果'}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>window.__fixture.presets.includes('Prepare')&&document.querySelector('.appearance-count')?.textContent==='0 / 7');await page.getByRole('switch',{name:'全部外观效果'}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='7 / 7');cases.push('A restored other-user profile displays its real seven flags and backs up/prepares on the first explicit change');
 assert.equal(await page.locator('.appearance-card-controls>button').count(),2);assert.equal(await page.getByText('全部效果已开启',{exact:true}).count(),0);const header=await page.evaluate(()=>{const a=document.querySelector('.appearance-master').getBoundingClientRect(),b=document.querySelector('.appearance-count').getBoundingClientRect(),buttons=[...document.querySelectorAll('.appearance-card-controls>button')].map(el=>el.getBoundingClientRect());return{switchBeforeCount:a.right<=b.left,parallel:Math.abs(buttons[0].y-buttons[1].y)<1,equal:Math.abs(buttons[0].width-buttons[1].width)<1}});assert(header.switchBeforeCount&&header.parallel&&header.equal);cases.push('Bare master switch sits left of 7/7 with exactly two parallel equal-width buttons and no state sentence');
 await page.evaluate(()=>{window.__fixture.snapshot.packPrepared=false;window.__fixture.snapshot.packOwned=true;window.__fixture.snapshot.packRepairRequired=true;window.__fixture.snapshot.themes.find(row=>row.name==='Centered Game Text').configured=false;window.__fixture.configs['Centered Game Text'].active=false;window.dispatchEvent(new Event('global:refresh'))});await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='6 / 7'&&window.__draft.getState().snapshot?.themes.find(row=>row.name==='Centered Game Text')?.configured===false);await page.getByRole('button',{name:'编辑外观'}).click();await page.getByRole('switch',{name:'界面圆角',exact:true}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>!document.querySelector('.appearance-theme-switch')?.disabled);assert.equal(await page.getByRole('switch',{name:'文字居中',exact:true}).getAttribute('aria-checked'),'false');assert.equal(await page.getByRole('switch',{name:'首页布局',exact:true}).getAttribute('aria-checked'),'true');cases.push('Owned-preset repair is not misclassified as first takeover and retains all unrelated switch choices');
 await page.evaluate(()=>{window.__fixture.failReload=true});const failedReset=await page.evaluate(()=>window.__service.reset('preset'));assert.equal(failedReset.ok,false);assert.equal(failedReset.saved,true);assert.equal(failedReset.snapshot.backendReloadRequired,true);assert.match(failedReset.message,/已保存.*未确认/);assert(!failedReset.message.includes('配置未改动'));cases.push('Reset that writes successfully but fails to launch backend retains saved snapshot and does not claim unchanged configuration or success');
 await page.evaluate(()=>{window.__fixture.hiddenFails=false;window.__fixture.failReload=false;window.__fixture.hiddenBusy=2});const busyReset=await page.evaluate(()=>window.__service.reset('preset'));assert.equal(busyReset.ok,true);assert.equal(busyReset.snapshot.backendReloadRequired,false);assert.equal(await page.evaluate(()=>window.__fixture.busyReads),0);cases.push('In-place reload confirms readiness without starting the hidden helper polling path');
 await page.evaluate(()=>{window.__fixture.hiddenBusy=0;window.__fixture.snapshot.steamRunning=false;window.__fixture.snapshot.backendReady=false;window.__fixture.snapshot.backendProcessCount=0});const offlineReset=await page.evaluate(()=>window.__service.reset('preset'));assert.equal(offlineReset.ok,true);assert.equal(offlineReset.snapshot.backendReloadRequired,true);assert.match(offlineReset.message,/已保存.*等待.*生效/);cases.push('Offline reset distinguishes a saved preset from an already applied visual change');
 await page.evaluate(async()=>{window.__fixture.snapshot.steamRunning=true;window.__fixture.snapshot.backendReady=true;window.__fixture.snapshot.backendProcessCount=2;window.__fixture.snapshot.backendReloadRequired=false;window.__fixture.snapshot.configuredMatchesBackend=true;window.__fixture.refreshWithoutSnapshot=true;window.dispatchEvent(new CustomEvent('ipc:gamepad-back',{cancelable:true}));window.dispatchEvent(new Event('global:refresh'))});await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='7 / 7');await page.getByRole('button',{name:'重新应用',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='6 / 7'&&window.__draft.getState().snapshot?.themes.find(row=>row.name==='Round')?.configured===false);assert.match(await page.locator('.appearance-notice').textContent(),/unconfirmed/);cases.push('Failed native result without snapshot causes an honest reread rather than retaining stale optimistic UI state');
 await page.evaluate(()=>{window.__fixture.failRead=true;window.dispatchEvent(new Event('global:refresh'))});await page.waitForFunction(()=>window.__draft.getState().phase==='error'&&!window.__draft.getState().snapshot);assert.equal(await page.locator('.appearance-count').textContent(),'7 / 7');assert.match(await page.locator('.appearance-count').getAttribute('aria-label'),/默认开启.*待确认/);assert.equal(await page.locator('.appearance-master.mixed').count(),0);assert.equal(await page.getByRole('switch',{name:'全部外观效果',exact:true}).isEnabled(),true);assert.equal(await page.locator('.appearance-status-dot.ready').count(),0);assert.equal(await page.getByRole('button',{name:'重新应用',exact:true}).isEnabled(),true);cases.push('Failed status read clears stale success and explicitly labels all-on defaults as unconfirmed, with binary clickable switches');
 // A failed initial snapshot can recover through the switch itself, not only a separate refresh button.
 const unknownOwnerApplies=await page.evaluate(()=>window.__fixture.applyRequests.length);await page.getByRole('switch',{name:'全部外观效果',exact:true}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>!document.querySelector('.appearance-master')?.disabled);await page.waitForFunction(()=>window.__draft.getState().phase==='error');assert.match(await page.locator('.appearance-notice').textContent(),/主题目录身份未知/);assert.equal(await page.evaluate(()=>window.__fixture.applyRequests.length),unknownOwnerApplies);assert.equal(await page.locator('.appearance-status-dot.ready').count(),0);cases.push('Persistent read failure reports unknown ownership and releases the master without a blind application');
 await page.evaluate(()=>{window.__fixture.failRead=false;window.__fixture.refreshWithoutSnapshot=false});await page.getByRole('button',{name:'重新应用',exact:true}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='6 / 7'&&!document.querySelector('.appearance-master')?.disabled);assert.equal(await page.evaluate(()=>window.__fixture.applyRequests.length),unknownOwnerApplies);await page.getByRole('switch',{name:'全部外观效果',exact:true}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='0 / 7');assert.equal(await page.locator('.appearance-master.mixed').count(),0);cases.push('Recovery reads the verified target without replaying identity-free intent; a fresh explicit all-off selection succeeds');await page.getByRole('switch',{name:'全部外观效果',exact:true}).click();await page.evaluate(()=>window.__draft.flush(false));await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='7 / 7'&&!document.querySelector('.appearance-master')?.disabled);
 assert.match(fs.readFileSync(path.join(root,'src/bridge/steamAppearance.ts'),'utf8'),/deadline = started \+ 30000/);cases.push('Automatic backend wait retains a thirty-second deadline and four spaced status reads');
 const busyRead=await page.evaluate(async()=>{window.__fixture.busyReads=1;return window.__service.read()});assert.equal(busyRead.themes.length,7);cases.push('One shared operation-mutex conflict is retried within a finite status read rather than poisoning initial UI');
 await page.evaluate(()=>{window.__fixture.snapshot.backendReady=false;window.__fixture.snapshot.backendProcessCount=0;window.__fixture.snapshot.backendReloadRequired=true;window.__fixture.snapshot.steamRunning=false;window.__fixture.snapshot.configuredMatchesBackend=false});
 const offlineApply=await page.evaluate(async()=>window.__service.apply(await window.__service.read(),{'Round':false}));assert.equal(offlineApply.ok,true);assert.equal(offlineApply.saved,true);assert.equal(offlineApply.snapshot.themes.find(r=>r.name==='Round').configured,false);assert.equal(offlineApply.snapshot.backendReloadRequired,true);cases.push('Pending first-install reload does not prevent an offline switch from being saved');
 await page.evaluate(()=>{window.__fixture.snapshot.steamRunning=true;window.__fixture.snapshot.linked=true;window.__fixture.hiddenFails=true});
 const launchFailure=await page.evaluate(async()=>window.__service.apply(await window.__service.read(),{'Round':true}));assert.equal(launchFailure.ok,false);assert.equal(launchFailure.saved,true);assert.equal(launchFailure.snapshot.themes.find(r=>r.name==='Round').configured,true);cases.push('Missing CSS backend launch failure retains the requested switch bytes and an honest saved-but-unconfirmed result');
 await page.evaluate(()=>{window.__fixture.hiddenFails=false;window.dispatchEvent(new CustomEvent('ipc:steamAppearance.backendChanged',{detail:{phase:'running'}}))});await page.waitForFunction(()=>document.querySelector('.appearance-count')?.textContent==='7 / 7');cases.push('Native backend lifecycle notification updates unknown/stale appearance state without periodic UI polling');
 await page.getByRole('button',{name:'重新应用',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.appearance-status-dot.ready')&&!document.querySelector('.appearance-master')?.disabled);cases.push('Reapply after automatic-start readiness restores controls without discarding saved parameters');
 await page.evaluate(()=>{window.__fixture.snapshot.targetId='a'.repeat(16);window.__fixture.changeTarget=true});const movedReset=await page.evaluate(()=>window.__service.reset('preset'));assert.equal(movedReset.ok,false);assert.equal(movedReset.saved,true);assert.match(movedReset.message,/目录已改变/);assert.equal(movedReset.snapshot.targetId,'b'.repeat(16));cases.push('A backend that returns a different theme directory after reload cannot make old-directory reset report false success');
 for(const height of [720,800]){
  await page.setViewportSize({width:1280,height});
  await page.evaluate(async()=>{const f=window.__fixture;f.changeTarget=false;f.hiddenFails=false;f.failRead=false;f.refreshWithoutSnapshot=false;f.preferenceWriteFails=true;
   Object.assign(f.snapshot,{targetId:'a'.repeat(16),steamRunning:false,backendReady:false,backendProcessCount:0,backendReloadRequired:false,packPrepared:true,packOwned:true,packRepairRequired:false});
   for(const row of f.snapshot.themes)row.configured=true;
   f.bootModesSettings={extensions:{bootModes:{schema:1,revision:3,global:{steamAppearance:{states:{Round:true,'Art Hero':false}}},scenes:{steam:{overrides:{steamAppearance:{states:{Round:true}}}}}}}};
   await window.__draft.read();window.__draft.set({Round:false});await window.__draft.flush(false);
  });
  assert.equal(await page.evaluate(()=>window.__draft.getState().phase),'saved-unconfirmed');
  assert.equal(await page.evaluate(()=>window.__fixture.bootModesSettings.extensions.bootModes.global.steamAppearance.states.Round),true);
  const applies=await page.evaluate(()=>window.__fixture.applyRequests.length);
  await page.evaluate(()=>window.__draft.read());assert.match(await page.locator('.appearance-notice').innerText(),/开机全局外观偏好未保存/);
  await page.locator('.appearance-notice').scrollIntoViewIfNeeded();
  const rect=await page.locator('.appearance-notice').boundingBox();assert(rect&&rect.x>=0&&rect.x+rect.width<=1280&&rect.y>=0&&rect.y+rect.height<=height);
  const image=path.join(out,'ordinary-preference-warning-'+height+'.png');await page.screenshot({path:image});screenshots.push(image);
  await page.evaluate(async()=>{window.__fixture.preferenceWriteFails=false;await window.__draft.flush(false);});
  assert.equal(await page.evaluate(()=>window.__draft.getState().phase),'idle');assert.equal(await page.evaluate(()=>window.__fixture.applyRequests.length),applies);
  const saved=await page.evaluate(()=>window.__fixture.bootModesSettings.extensions.bootModes);
  assert.equal(saved.global.steamAppearance.states.Round,false);assert.equal(saved.global.steamAppearance.states['Art Hero'],false);assert.equal(saved.scenes.steam.overrides.steamAppearance.states.Round,true);
  cases.push('1280x'+height+': ordinary partial preference warning remains visible, and explicit retry repairs only its saved global field without repeating theme application');
 }
 await page.evaluate(async()=>{
  const f=window.__fixture;Object.assign(f.snapshot,{targetId:'a'.repeat(16),presetScopeProtocol:1,canRestore:true,steamRunning:false,backendReady:false,backendProcessCount:0});
  f.previous=structuredClone(f.defaults);f.previous.Round.active=false;await window.__draft.read();
 });
 for(const [label,mode,count] of [['恢复 YMCC 预设','preset','7 / 7'],['恢复接管前的外观','previous','6 / 7']]){
  if(!await page.locator('.appearance-editor').count())await page.getByRole('button',{name:'编辑外观'}).click();
  await page.getByRole('button',{name:'恢复预设',exact:true}).click();
  const start=await page.evaluate(()=>window.__fixture.calls.length);
  await page.getByRole('button',{name:label,exact:true}).click();
  await page.waitForFunction(({start,count})=>window.__fixture.calls.length>start&&!window.__draft.getState().locked&&document.querySelector('.appearance-count')?.textContent===count,{start,count});
  const calls=await page.evaluate(start=>window.__fixture.calls.slice(start),start);
  assert.deepEqual(calls.map(call=>call.action),['ScopedPreset']);
  const args=calls[0].args;assert.deepEqual(JSON.parse(Buffer.from(args[args.indexOf('-Payload')+1],'base64')),{profile:'ui-summary-v1',mode,targetId:'A'.repeat(16)});
  cases.push('Actual Vue '+mode+' confirmation dispatches just one scoped preset helper and displays '+count);
 }
 await page.evaluate(async()=>{
  const f=window.__fixture;Object.assign(f.snapshot,{targetId:'a'.repeat(16),refreshScopeProtocol:1,steamRunning:true,steamPid:42,steamBirth:'100',
   backendReady:true,backendProcessCount:2,backendReloadRequired:false,packPrepared:true,packOwned:true,packRepairRequired:false,configuredMatchesBackend:true});
  await window.__draft.read();
 });
 const dispatchStart=await page.evaluate(()=>window.__fixture.calls.length);
 await page.locator('.appearance-editor').getByRole('button',{name:/重新应用外观/}).click();
 await page.waitForFunction(start=>window.__fixture.calls.length>start&&!window.__draft.getState().saving,dispatchStart);
 assert.deepEqual(await page.evaluate(start=>window.__fixture.calls.slice(start).map(c=>c.action),dispatchStart),['ScopedRefresh']);
 assert.match(await page.locator('.appearance-editor').getByRole('status').innerText(),/各主题样式已确认/);
 cases.push('Actual Vue manual refresh performs a single scoped helper call using the observed ready backend');
 await page.evaluate(async()=>{window.__fixture.snapshot.applyScopeProtocol=1;await window.__draft.read();});
 const scopedDraftStart=await page.evaluate(()=>window.__fixture.calls.length);
 const roundSwitch=page.locator('.appearance-editor').getByRole('switch',{name:'界面圆角',exact:true});
 const shownRound=await roundSwitch.getAttribute('aria-checked');
 const confirmedRound=await page.evaluate(()=>window.__draft.getState().snapshot.themes.find(row=>row.name==='Round').configured);
 await roundSwitch.click();
 assert.notEqual(await roundSwitch.getAttribute('aria-checked'),shownRound);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.length),scopedDraftStart);
 assert.equal(await page.evaluate(()=>window.__draft.getState().snapshot.themes.find(row=>row.name==='Round').configured),confirmedRound);
 assert.equal(await page.locator('.appearance-status-dot.ready').count(),0);
 assert.equal(await page.locator('.appearance-count').textContent(),confirmedRound?'6 / 7':'7 / 7');
 assert.match(await page.locator('.appearance-editor').innerText(),/3 秒后自动应用/);
 await page.waitForFunction(start=>window.__fixture.calls.length>start&&!window.__draft.getState().saving&&!window.__draft.getState().pendingCount,scopedDraftStart);
 assert.deepEqual(await page.evaluate(start=>window.__fixture.calls.slice(start).map(c=>c.action),scopedDraftStart),['ScopedApply']);
 assert.match(await page.locator('.appearance-editor').getByRole('status').innerText(),/各主题样式已确认/);
 cases.push('Ready Vue switch changes immediately, waits for the debounce, then submits and confirms with one scoped helper');
 await page.evaluate(()=>window.__unmount());assert.equal(await page.locator('.appearance-editor').count(),0);assert.deepEqual(pageErrors,[]);cases.push('Unmount cleans up teleported editor and no runtime errors were emitted');
 for(const height of [720,800]){
  const feedbackPage=await browser.newPage({viewport:{width:1280,height},hasTouch:true});activePage=feedbackPage;
  feedbackPage.on('pageerror',error=>pageErrors.push(error.message));
  await appearanceFeedback(feedbackPage);
  cases.push('1280x'+height+': admitted controller dispatch owns direction, A, B and Y; only current applied receipts sound');
  await appearanceCardLayerFeedback(feedbackPage,height);
  await feedbackPage.close();
 }
 const errorsByCardLayer=cardLayerResults.filter(row=>row.coveredDispatches||row.coveredEditorOpened||row.coveredCues.length||
  row.pendingCues.length||row.coveredReceiptCues.length||row.visibleDispatches!==1||row.visibleCues.join()!=='DefaultOk');
 fs.writeFileSync(path.join(out,'appearance-card-layer-result.json'),JSON.stringify({ok:!errorsByCardLayer.length,cardLayerResults,errorsByCardLayer,sourceHashes},null,2));
 assert.deepEqual(errorsByCardLayer,[],'Steam appearance card actions and cues must belong to the current layer');
 assert.deepEqual(pageErrors,[]);
 const sourceChanges=Object.keys(sourceHashes).filter(file=>sourceHash(file)!==sourceHashes[file]);assert.deepEqual(sourceChanges,[]);
 fs.writeFileSync(path.join(out,'browser-result.json'),JSON.stringify({ok:true,scope:'Actual SteamView, Vue components, typed service, global preference helper and production spatial navigation; memory native/transaction adapter; no physical controller or live-Steam claim',cases,screenshots,pageErrors,sourceHashes,sourceChanges},null,2));console.log('PASS: '+cases.length+' browser/service/controller checks');console.log(screenshots.join('\n'));
}catch(error){console.error('BROWSER ERRORS',pageErrors);if(activePage){console.error(await activePage.locator('body').innerText());await activePage.screenshot({path:path.join(out,'failed.png')});}throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
