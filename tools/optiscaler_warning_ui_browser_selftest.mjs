// Real Vue components and popup/focus code. Native/game/client operations are
// mocked. QuickAppView's intentionally hidden entry is exposed ONLY in this
// compiled fixture, without changing its production visibility settings.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild');
const {parse,compileScript,compileStyle}=req('vue/compiler-sfc');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_opti-ui.cjs'))('playwright');
const out=process.env.YMCC_OPTI_UI_OUT||path.resolve(root,'../../Build/Validation/opti-warning-link-20261010/warning-ui');
const transient=process.argv.includes('--transient');
if(!transient)fs.mkdirSync(out,{recursive:true});
const mocks={
 '@/bridge/quickapp': `
 export const LS_PRIMARY='C:/fixture/LS.exe',OPTISCALER_CLIENT_DIR='C:/fixture/OPT',OPTISCALER_CLIENT_EXE='OPT.exe',OPTISCALER_CLIENT_URL='about:blank';
 export const dirnameOf=p=>p.slice(0,p.lastIndexOf('\\\\'));
 export const getLosslessGameState=async()=>({enabled:false}),setLosslessScalingEnabled=async()=>({notice:'fixture'});
 export const removeLosslessGameProfile=async()=>({}),onLosslessScalingChanged=()=>()=>{};
 export async function optiscalerAnalyze(p){window.__fixture.scans.push(p);return {ok:window.__fixture.scanComplete,scanComplete:window.__fixture.scanComplete,antiCheat:window.__fixture.antiCheat,availableBackends:['fsr','xess'],missing:window.__fixture.scanComplete?[]:['扫描不完整']}}
 export async function oneClickOptiScaler(p,u,b,o){window.__fixture.installs.push({path:p,uninstall:u,backend:b,options:o});return {ok:true,written:3,backend:b,version:'0.9.5-pre4',antiCheat:!u&&window.__fixture.antiCheat,clientSyncMessage:'已登记到 OPT 客户端（模拟）'}};
 export const optiConsoleInstalled=async()=>true,openOptiConsole=async()=>{window.__fixture.clientOpens++;return '登记已同步（模拟）'};
 `,
 '@/bridge/gamedetect': `export const getCurrentGame=()=>window.__fixture.game,detectGame=async()=>getCurrentGame(),refreshGameStatus=detectGame,refreshGameStatusStrict=detectGame,detectedGameName=g=>g?.title||g?.name||'';export const isCurrentGameTarget=g=>!!g&&getCurrentGame()?.pid===g.pid,validateGameTarget=async g=>isCurrentGameTarget(g)?getCurrentGame():null;export const subscribeGameStatus=cb=>{cb(getCurrentGame());return ()=>{}};export const isGameStatusCurrent=()=>true,subscribeGameTargetReadiness=cb=>{cb(isGameStatusCurrent());return ()=>{}};`,
 '@/bridge/uiSettings': `export const getUiSetting=()=>true;export const loadUiSettings=async()=>{};export const setUiSettings=async()=>{};`,
 '@/bridge/gameTrainer': `export const openGameTrainerManager=async()=>{};export const cancelGameTrainerPreparation=async()=>{};export const getGameTrainerState=()=>null,getReadyGameTrainer=()=>null;export const subscribeGameTrainerState=()=>()=>{};export class GameTrainerCancelledError extends Error{};export const openOrSearchGameTrainer=async()=>({})`,
 '@/bridge/speedhack': `export const SPEED_PRESETS=[1,1.5,2],getGameSpeedState=()=>null,isMinecraftTarget=()=>false,applyGameSpeed=async()=>({ok:true}),clearGameSpeed=async()=>({ok:true})`,
 '@/bridge/gameproc': `export const QUICKAPP_SUSPENDED_EVENT='fixture-suspended',hasSuspendedState=async()=>({suspended:false}),waitForProcessExit=async()=>true;export const closeGame=async()=>{window.__fixture.closes++;return {ok:true}};export const resumeGame=async()=>({ok:true}),suspendGame=async()=>({ok:true}),toggleMouseMode=async()=>({ok:true})`,
 '@/bridge/gameQuickSession': `export const getLockedGameTarget=()=>window.__fixture.locked||null,lockGameTarget=g=>(window.__fixture.locked={...g,lockGeneration:1}),unlockGameTarget=()=>{window.__fixture.locked=null;return true},validateLockedGameTarget=async()=>getLockedGameTarget(),captureAndLockGameTarget=async g=>g?lockGameTarget(g):null,isGameTargetSame=(a,b)=>!!a&&!!b&&a.pid===b.pid&&a.path===b.path&&a.processCreated===b.processCreated`,
 '@/bridge/gamePolicyTarget': `export const getPolicyGame=()=>window.__fixture.game,subscribePolicyGameStatus=cb=>{cb(window.__fixture.game);window.__policyUpdate=cb;return ()=>{window.__policyUpdate=null}}`,
 '@/bridge/gameInputOverride': `export const effectiveInputPersona=()=> 'disabled'`,
 '@/bridge/settingsRepository': `export const getSettingsGeneration=()=>1,loadSettings=async()=>({input:{}}),readSettingsSection=async()=>({apps:[{name:'Fixture App',path:'C:/fixture/app.exe'}]}),saveSettingsSection=async()=>{},getSettingsRecoveryState=()=>({status:'ready'})`,
 'feedback-ipc': `export const emitNativeEvent=(event,data)=>window.__feedbackMessages.push({event,data});`,
 'feedback-power': `export const getSharedPowerLifecycle=()=>window.__power;export const sharedPowerWriteScope=s=>s?.phase==='ready'&&s.hardwareWritesAllowed&&!s.notificationPending?[s.generation,s.suspendSerial,s.observedNotificationSequence]:null;`,
 '@/bridge/losslessRuntimeState': `export const retainLosslessObservation=()=>()=>{},readLosslessProgram=async()=>({ok:true})`,
 '@/bridge/yeman': `
 export const launchSteamAddon=async()=>{throw Error('Out-of-scope Steam action')};
 export function captureTaskBatchPower(signal,retired,original){const revision=window.__fixture.powerRevision??0;return {check(){if((window.__fixture.powerRevision??0)!==revision||(original&&!original.current()))throw Error('fixture power retired');}}}
 export async function executePowerScoped(p,a,isCurrent,power){if(!power)throw Error('original permit required');power.check();if(isCurrent&&!isCurrent())throw Error('target retired');window.__fixture.executions.push({path:p,args:a});return true;}
 `,
 '@/bridge/quickActionLock': `export const tryAcquireQuickAction=()=>()=>{}`,
 '@/gamepad/engine': `export const isMouseModeSuppressed=()=>false`,
 '@/bridge/api': `export const fs={exists:async()=>false,getFileIcon:async()=>null},shell={execute:async(p,a)=>{window.__fixture.executions.push({path:p,args:a});return true},open:async()=>true},dialog={openFile:async()=>{window.__fixture.filePickers++;return 'D:\\\\Fixture\\\\Game.exe'}},registry={read:async()=>96,write:async()=>true},display={getModes:async()=>({modes:[]}),setMode:async()=>{},setTopology:async()=>{}},proc={terminateTree:async()=>{}},windowApi={openTaskView:async()=>{}}`,
 '@/bridge/music': `import {ref} from 'vue';export const folder=ref(''),baseUrl=ref(''),tracks=ref([]),index=ref(0),playing=ref(false),mode=ref('order'),error=ref(''),currentName=ref(''),hasFolder=ref(false),volume=ref(1),muted=ref(false);export const chooseFolder=async()=>{},scanFolder=async()=>{},togglePlay=()=>{},playNext=()=>{},playPrev=()=>{},setMode=()=>{},setVolume=()=>{},persistVolume=()=>{},toggleMute=()=>{}`,
};
mocks['@/bridge/powerLifecycleState']=`
 export const getSharedPowerLifecycle=()=>({...window.__power,known:true,publicationRevision:window.__fixture?.powerRevision??0});
 export const isSharedPowerLifecycleAdmitted=p=>p?.hardwareWritesAllowed===true;
 export const sharedPowerOperationKey=p=>isSharedPowerLifecycleAdmitted(p)?'3:2:4':undefined;
 export const sharedPowerWriteScope=p=>isSharedPowerLifecycleAdmitted(p)?[3,2,4]:null;
 export const onSharedPowerLifecycle=()=>()=>{};
 export const beginSharedPowerLifecycleReadback=()=>()=>{};
 export function captureSharedPowerPublicationPermit(){
  const publication=getSharedPowerLifecycle().publicationRevision;
  return {wire:{powerScope:[3,2,4],powerPublicationRevision:publication},current:()=>getSharedPowerLifecycle().publicationRevision===publication};
 }
`;
for(const name of ['AppIcon','InlineIcon','GameCustomProfilePanel','GameRulePanel','GameTrainerMenu','GameLosslessMenu'])mocks[`@/components/${name}.vue`]=`import {defineComponent,h} from 'vue';export default defineComponent({setup:()=>()=>h('span')})`;
mocks['@/components/Dropdown.vue']=`import {defineComponent,h} from 'vue';export default defineComponent({setup(_, {expose}){expose({closeMenu(){}});return ()=>h('span')}})`;
mocks['@/bridge/settingsRepository'] += `;export const saveQuickAppList=async()=>{throw Error('Out-of-scope app list write')},QuickAppListChanged='fixture:quick-app-list';`;
mocks['@/bridge/settingsRepository'] += `;export const captureQuickAppListPower=()=>null;`;
mocks['@/bridge/music'] += `;export const modeSaving=ref(false),captureMusicWritePower=()=>null;`;
mocks['@/bridge/api'] += `;export const powerLifecycle={get:async()=>{throw Error('Out-of-scope power read')}};`;
mocks['@/bridge/api'] += `;const pickFile=dialog.openFile;dialog.openFile=async(filters,signal,wire)=>{const f=window.__fixture;f.pickerWire=wire;if(f.delayPicker)await new Promise(resolve=>{window.__finishPicker=resolve});return pickFile()};`;
const styles=[];
const bundle=await build({stdin:{contents:`import {createApp} from 'vue';import Top from './src/components/GameQuickActions.vue';import View from './src/views/QuickAppView.vue';
 import {bindKeyFeedbackDocument,publishKeyFeedbackSettings,withKeyFeedbackInputPower} from '@/bridge/keyFeedback';
 const feedback={sound:true,volume:100,vibration:false,intensity:1};
 window.__feedbackMessages=[];bindKeyFeedbackDocument('fixture',feedback);
 window.__power={phase:'ready',hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:4};
 window.__back=()=>{const p=window.__power;let consumed=false;withKeyFeedbackInputPower([p.generation,p.suspendSerial,p.observedNotificationSequence],undefined,()=>{consumed=!window.dispatchEvent(new Event('ipc:gamepad-back',{cancelable:true}));});return consumed;};
 window.__mute=()=>publishKeyFeedbackSettings({...feedback,sound:false},false);
 window.__fixture={game:{pid:4321,name:'Game.exe',title:'测试游戏',path:'D:\\\\Fixture\\\\Game.exe',ts:1,processCreated:'fixture-created'},antiCheat:true,scanComplete:true,scans:[],installs:[],executions:[],closes:0,clientOpens:0,filePickers:0};
 const component=location.search.includes('view')?View:Top;const app=createApp(component,{game:window.__fixture.game,open:true});const vm=app.mount('#app');window.__unmount=()=>app.unmount();window.__run=()=>{window.__done=false;vm.runOpti().finally(()=>window.__done=true)};`,resolveDir:root,sourcefile:'opti-browser-fixture.ts'},bundle:true,write:false,format:'esm',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl','.jpg':'dataurl'},plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/^@\//},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:{path:path.join(root,'src',a.path.slice(2)+(path.extname(a.path)?'':'.ts'))});
 b.onResolve({filter:/^\.\/api$/},()=>({path:'@/bridge/api',namespace:'mock'}));
 b.onResolve({filter:/^\.\/ipc$/},a=>a.importer.endsWith('keyFeedback.ts')?{path:'feedback-ipc',namespace:'mock'}:null);
 b.onResolve({filter:/^\.\/powerLifecycleState$/},a=>a.importer.endsWith('keyFeedback.ts')?{path:'feedback-power',namespace:'mock'}:null);
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));
 b.onLoad({filter:/\.vue$/},a=>{
  let text=fs.readFileSync(a.path,'utf8');
  if(a.path.endsWith('GameQuickActions.vue')){
   assert.match(text,/defineExpose\(\{ refreshGame \}\)/);
   assert.match(text,/@click="runFsr"/);
   text=text.replace('defineExpose({ refreshGame })','defineExpose({ refreshGame });\nasync function fixtureRunFsr(event: MouseEvent) { const w = window as any; w.__done = false; try { const run = runFsr(event); if (w.__fixture.retireBeforeRender) w.__unmount(); await run; } finally { w.__done = true; } }');
   text=text.replace('@click="runFsr"','@click="fixtureRunFsr"');
  }
  if(a.path.endsWith('QuickAppView.vue'))text=text.replace('</script>','defineExpose({runOpti:onOptiScalerCurrent});\n</script>');
  const {descriptor,errors}=parse(text,{filename:a.path});assert.equal(errors.length,0);
  const id='data-v-'+createHash('sha256').update(a.path).digest('hex').slice(0,8);
  const script=compileScript(descriptor,{id,inlineTemplate:true});
  for(const s of descriptor.styles){const css=compileStyle({source:s.content,filename:a.path,id,scoped:s.scoped});assert.equal(css.errors.length,0);styles.push(css.code)}
  return {contents:script.content.replace('export default','const _component=')+`\n_component.__scopeId=${JSON.stringify(id)};export default _component;`,loader:'ts',resolveDir:path.dirname(a.path)};
 });
}}]});
const css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\nbody{margin:0;padding:16px;background:#101620;color:#ddd;font-family:"Microsoft YaHei",sans-serif}.game-quick-menu{max-width:460px}'+styles.join('\n');
const server=createServer((q,s)=>{if(q.url.startsWith('/fixture.js')){s.setHeader('Content-Type','text/javascript');s.end(bundle.outputFiles[0].text)}else{s.setHeader('Content-Type','text/html; charset=utf-8');s.end(`<style>${css}</style><div id="app"></div><script type="module" src="/fixture.js"></script>`)}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;const errors=[],cases=[],screenshots=[];
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 const page=await browser.newPage({viewport:{width:1280,height:800}});page.on('pageerror',e=>errors.push(e.message));
 async function load(mode,patch={}){await page.goto(`http://127.0.0.1:${server.address().port}/?${mode}`);await page.waitForFunction(()=>typeof window.__run==='function');await page.evaluate(p=>Object.assign(window.__fixture,p),patch)}
 async function begin(){
  // The top picker intentionally does not emit an opening cue without activation.
  // Exercise the real click path rather than calling the exposed handler bare.
  if(page.url().endsWith('?top'))await page.locator('[data-gp-game-control="fsr-import"]').click();
  else await page.evaluate(()=>window.__run());
  await page.getByRole('button',{name:'确认方案并继续',exact:true}).waitFor();
 }
 async function choose(){await page.getByRole('button',{name:'确认方案并继续',exact:true}).click();await page.locator('.opti-picker').waitFor({state:'detached'})}
 async function finishMessage(mode){if(mode==='view')await page.getByRole('button',{name:'知道了',exact:true}).click();await page.waitForFunction(()=>window.__done)}
 const cues=()=>page.evaluate(()=>window.__feedbackMessages.map(m=>m.data.cue));
 const sendBack=()=>page.evaluate(()=>window.__back());
 const restartOnly=process.argv.includes('--restart-power-only');
 const manualOnly=process.argv.includes('--manual-picker-power-only');
 if(manualOnly)for(const mode of ['top','view']){
  await load(mode,{game:null,delayPicker:true});
  if(mode==='top')await page.evaluate(()=>window.__policyUpdate(null));
  await begin();await choose();
  if(mode==='view')await page.getByRole('button',{name:'手动选择',exact:true}).click();
  await page.waitForFunction(()=>typeof window.__finishPicker==='function');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.pickerWire),{powerScope:[3,2,4],powerPublicationRevision:0});
  await page.evaluate(()=>{window.__fixture.powerRevision=1;window.__finishPicker()});
  await page.waitForFunction(()=>window.__done);
  assert.deepEqual(await page.evaluate(()=>({scans:window.__fixture.scans,installs:window.__fixture.installs})),{scans:[],installs:[]});
  cases.push(`${mode}: original picker publication; late path cannot reach analyze or install`);
 }
 if(!manualOnly)
 for(const height of [720,800])for(const mode of ['top','view']){
  await page.setViewportSize({width:1280,height});
  for (const retired of [false,true]) {
   await load(mode,{antiCheat:false});await begin();await choose();await page.getByRole('button',{name:'结束游戏并继续',exact:true}).click();
   if(mode==='view')await page.getByLabel('OptiScaler 安装成功',{exact:true}).getByRole('button',{name:'知道了',exact:true}).click();
   const launch=page.getByRole('button',{name:'启动游戏',exact:true});
   await launch.waitFor();
   if(retired)await page.evaluate(()=>{window.__fixture.powerRevision=1;});
   await launch.click();
   await page.waitForFunction(()=>window.__done);
   assert.deepEqual(await page.evaluate(()=>({installs:window.__fixture.installs.length,executions:window.__fixture.executions})),
    {installs:1,executions:retired?[]:[{path:'D:\\Fixture\\Game.exe',args:[]}]});
   cases.push(`${mode} ${height}: ${retired?'readmission preserves install without launch':'original permit starts the game once'}`);
  }
  if(restartOnly)continue;
  await load(mode);await begin();
  const row=page.locator(mode==='top'?'.quick-opti-anticheat-actions':'.opti-picker-anticheat-actions');
  const boxes=await row.locator('button').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width}}));
  assert.equal(boxes.length,2);assert(Math.abs(boxes[0].y-boxes[1].y)<2);assert(boxes[1].x>boxes[0].x);
  assert.equal(await page.getByRole('button',{name:'卸载并还原',exact:true}).count(),1);
  assert.equal(await page.getByRole('button',{name:'卸载并还原游戏文件',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'添加到 OPT',exact:true}).count(),0);
  if(!transient){const shot=path.join(out,`${mode}-picker-1280x${height}.png`);await page.screenshot({path:shot});screenshots.push(shot);}
  await page.getByRole('button',{name:'反作弊离线说明',exact:true}).click();await choose();
  await page.getByText('反作弊离线使用说明',{exact:true}).waitFor();await page.getByRole('button',{name:'知道了',exact:true}).click();await page.waitForFunction(()=>window.__done);
  assert.deepEqual(await page.evaluate(()=>({installs:window.__fixture.installs.length,closes:window.__fixture.closes,pickers:window.__fixture.filePickers})),{installs:0,closes:0,pickers:0});cases.push(`${mode}: parallel help/restore buttons; help is read-only`);

  await load(mode);await begin();await choose();await page.getByRole('button',{name:'我了解风险，仍然导入',exact:true}).waitFor();
  await page.waitForFunction(()=>document.activeElement?.textContent==='取消');
  if(!transient){const warning=path.join(out,`${mode}-warning-1280x${height}.png`);await page.screenshot({path:warning});screenshots.push(warning);}
  await page.locator('[data-gp-modal]').getByRole('button',{name:'取消',exact:true}).click();await page.waitForFunction(()=>window.__done);
  assert.deepEqual(await page.evaluate(()=>({installs:window.__fixture.installs.length,closes:window.__fixture.closes})),{installs:0,closes:0});cases.push(`${mode}: risk defaults to cancel; cancellation never installs or closes game`);

  await load(mode);await begin();await choose();await page.getByRole('button',{name:'我了解风险，仍然导入',exact:true}).click();
  await page.getByRole('button',{name:'结束游戏并继续',exact:true}).click();
  if(mode==='view')await page.getByText('OptiScaler 安装成功',{exact:true}).waitFor();
  await finishMessage(mode);
  const accepted=await page.evaluate(()=>({installs:window.__fixture.installs,executions:window.__fixture.executions}));
  assert.equal(accepted.installs.length,1);assert.equal(accepted.installs[0].options.acknowledgeAntiCheatRisk,true);assert.equal(accepted.installs[0].path,'D:\\Fixture\\Game.exe');assert.deepEqual(accepted.executions,[]);
  assert.deepEqual(await cues(),['ShowModal','HideModal','ShowModal','HideModal','ShowModal','HideModal']);
  assert.equal(await page.getByRole('button',{name:'启动游戏',exact:true}).count(),0);cases.push(`${mode}: accepted warning forwards target-bound acknowledgement and never offers launch`);

  await load(mode,{antiCheat:false});await begin();await choose();await page.getByRole('button',{name:'结束游戏并继续',exact:true}).click();
  if(mode==='view'){await page.getByText('OptiScaler 安装成功',{exact:true}).waitFor();await page.getByRole('button',{name:'知道了',exact:true}).click()}
  await page.getByRole('button',{name:'启动游戏',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__fixture.installs[0].options.acknowledgeAntiCheatRisk),false);
  await page.locator('[data-gp-modal]').getByRole('button',{name:'取消',exact:true}).click();await page.waitForFunction(()=>window.__done);cases.push(`${mode}: non-anticheat imports preserve optional launch flow`);

  await load(mode);await begin();await page.getByRole('button',{name:'卸载并还原',exact:true}).click();await choose();await page.getByRole('button',{name:'结束游戏并继续',exact:true}).click();await finishMessage(mode);
  assert.equal(await page.evaluate(()=>window.__fixture.installs[0].uninstall),true);assert.equal(await page.evaluate(()=>window.__fixture.scans.length),0);cases.push(`${mode}: restore works without requesting anti-cheat acknowledgement`);

  await load(mode,{scanComplete:false});await begin();await choose();
  if(mode==='view')await page.getByRole('button',{name:'知道了',exact:true}).click();await page.waitForFunction(()=>window.__done);
  assert.equal(await page.evaluate(()=>window.__fixture.installs.length),0);assert.equal(await page.getByRole('button',{name:'我了解风险，仍然导入',exact:true}).count(),0);cases.push(`${mode}: incomplete scan remains blocked`);
 }
 if(!restartOnly&&!manualOnly){
 for(const mode of ['top','view']){
  await page.setViewportSize({width:420,height:640});await load(mode);await begin();await choose();
  await page.getByRole('button',{name:'我了解风险，仍然导入',exact:true}).waitFor();
  const bounds=await page.locator(mode==='top'?'.quick-dialog[data-gp-modal]':'.fsr-confirm[data-gp-modal]:not(.opti-picker)').evaluate(n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}});
  assert(bounds.left>=0&&bounds.right<=422&&bounds.top>=0&&bounds.bottom<=642);
  if(!transient){const shot=path.join(out,`${mode}-warning-420x640.png`);await page.screenshot({path:shot});screenshots.push(shot);}
  assert.equal(await sendBack(),true);
  await page.waitForFunction(()=>window.__done);assert.equal(await page.evaluate(()=>window.__fixture.installs.length),0);
  assert.deepEqual(await cues(),['ShowModal','HideModal','ShowModal','HideModal']);
  cases.push(`${mode}: warning fits 420x640 viewport; gamepad Back cancels without installation`);
 }
 await load('top');await begin();
 await page.evaluate(()=>{window.__fixture.game=null;window.__policyUpdate(null)});
 await page.waitForFunction(()=>window.__done);assert.deepEqual(await cues(),['ShowModal']);
 await load('top');await begin();await page.evaluate(()=>window.__unmount());
 await page.waitForFunction(()=>window.__done);assert.deepEqual(await cues(),['ShowModal']);
 cases.push('visible Opti picker detaches silently on target loss and unmount');
 await load('top',{retireBeforeRender:true});
 await page.locator('[data-gp-game-control="fsr-import"]').click();
 await page.waitForFunction(()=>window.__done);assert.deepEqual(await cues(),[]);
 cases.push('no sound when the picker is retired before its first render');
 await load('top');await page.evaluate(()=>window.__mute());await begin();assert.equal(await sendBack(),true);
 await page.waitForFunction(()=>window.__done);assert.deepEqual(await cues(),[]);
 cases.push('muted open and consumed Back do not emit IPC');
 await page.setViewportSize({width:1280,height:800});await load('view');
 const card=page.getByRole('button',{name:/Fixture App/});
 await card.click();await page.locator('.launch-menu[data-gp-modal]').getByRole('button',{name:'启动',exact:true}).waitFor();
 assert.equal(await sendBack(),true);assert.equal(await sendBack(),false);
 assert.deepEqual(await cues(),['OpenSideMenu','CloseSideMenu']);
 assert.equal(await card.getAttribute('data-key-feedback-own-cue'),'');
 assert.deepEqual(await page.evaluate(()=>window.__feedbackMessages.map(m=>[m.event,m.data.document])),[['keyFeedback.sound','fixture'],['keyFeedback.sound','fixture']]);
 cases.push('shortcut menu uses one open and one close envelope, without generic confirmation');
 await card.click();await page.locator('.launch-menu[data-gp-modal]').getByRole('button',{name:'启动',exact:true}).waitFor();
 await page.evaluate(()=>{window.__power={phase:'ready',hardwareWritesAllowed:true,generation:4,suspendSerial:3,observedNotificationSequence:8}});
 assert.equal(await sendBack(),true);
 assert.deepEqual(await cues(),['OpenSideMenu','CloseSideMenu','OpenSideMenu']);
 await card.click();await page.locator('.launch-menu[data-gp-modal]').getByRole('button',{name:'启动',exact:true}).waitFor();
 assert.equal(await sendBack(),true);
 assert.deepEqual(await page.evaluate(()=>window.__feedbackMessages.at(-1).data.power),[4,3,8]);
 cases.push('after Ready flips, an old popup closes silently and a fresh popup uses only the new scope');
 }
 assert.deepEqual(errors,[]);
 const report={suite:restartOnly?'Opti restart power real Vue UI':'Opti warning real Vue UI',passed:cases.length,cases,screenshots,pageErrors:errors,scope:'Both real Vue handlers/templates/focus code; test-only expose of hidden view handler; native/game/client operations mocked; no real config writes'};
 if(!transient)fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
