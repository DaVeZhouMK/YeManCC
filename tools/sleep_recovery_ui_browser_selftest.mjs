import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const req=createRequire(path.join(root,'package.json'));const {build}=req('esbuild');
const {parse,compileScript,compileStyle}=req('vue/compiler-sfc');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_sleep-recovery-selftest.cjs'))('playwright');
const receiptOnly = process.argv.includes('--receipt-only');
const out=process.env.YMCC_SLEEP_RECOVERY_UI_OUT||path.resolve(root,'../../Build/Validation/SleepRecoveryUI-20261011/browser');
if (!receiptOnly) fs.mkdirSync(out, {recursive: true});
const styles=[],cases=[],errors=[];
const report={ok:true,inspectionToken:'check-1',expiresInMs:30000,generation:7,healthVerified:false,state:{leaseCount:1,ownerPresent:true,markerLimit:false,inSuspend:true,gameSuspended:true,recoveryPending:false},games:[{pid:123,created:'1234',identityMatches:true,threadsKnown:true,threadCount:4,suspendedThreads:4,allRunning:false}],input:{epoch:99,alive:true,prepared:true,wanted:true,ready:true,quarantined:false,transportFault:false,faultHold:false,admissionRevoked:false,gameInput:'unknown'},steam:{ok:false,reason:'not-enabled'},checks:[{id:'retained-leases',severity:'warning',detail:'仍有原游戏睡眠租约'},{id:'game-input-unverified',severity:'unknown',detail:'真实游戏输入未验'}],log:{available:true,truncated:false},repair:{allowed:true,reason:'',sleepTargets:1,inputRefresh:true,staleFlagReconcile:false}};
const initialPower = {known:true,phase:'ready',generation:1,suspendSerial:1,
 observedNotificationSequence:1,publicationRevision:1,notificationPending:false,hardwareWritesAllowed:true};
const mocks={'@/bridge/uiLifecycle':`export const isUiVisible=()=>window.__fixture.visible!==false;export const onUiVisibilityChange=notify=>{const listener=()=>notify({visible:isUiVisible()}); window.addEventListener("fixture-visibility",listener);return ()=>window.removeEventListener("fixture-visibility",listener);};`,
 '@/bridge/yeman':`export const PW={YEMAN:'fixture'};export const sleepGuardGet=async()=>({enabled:true,mode:'custom',suspended:0,pauseGameOnSleep:true,retryOnEntryFailure:true,retryOnNonUserWake:true,steamOverlayOffFix:true,joyXoffAutoClose:true,wakePasswordEnabled:false});export const sleepGuardSet=async()=>{},sleepGuardSetConfig=async()=>{},getPowerBtnIdx=async()=>2,setPowerBtnIdx=async()=>{},getActiveScheme=async()=>PW.YEMAN,reactivateCurrentScheme=async()=>{};export const readHibernateState=async()=>({enabledKnown:true,enabled:true,supportedKnown:true,supported:true}),setHibernate=async()=>({exitCode:0}),readHibernateSize=async()=>50,setHibernateSize=async()=>{},readTotalMemoryGB=async()=>16,readSleepTimeouts=async()=>({acScreen:0,dcScreen:0,acSleep:0,dcSleep:0,acHibernate:0,dcHibernate:0}),setSleepTimeout=async()=>{},getSleepPowerPlanOptimizationEnabled=async()=>true,setSleepPowerPlanOptimizationEnabled=async()=>{};`,
 '@/bridge/api':`export const wakePassword={set:async()=>{throw Error('unrelated power setting')}};export const shell={open:async p=>{window.__fixture.opened.push(p);return true}};`,
 '@/bridge/ipc':`export const isNativeRuntime=true;export async function invoke(cmd,args){const f=window.__fixture;f.calls.push({cmd,args});
 const power=f.powerFact??window.__fixtureInitialPower??${JSON.stringify(initialPower)};
 const write=cmd==='sleepRecovery.autoSet';
 const contact=cmd==='steamGameLink.get';
 if(write||contact||cmd==='sleepRecovery.autoGet'){
   const expectedScope=[power.generation,power.suspendSerial,power.observedNotificationSequence];
   if(power.known!==true||power.phase!=='ready'||power.notificationPending||!power.hardwareWritesAllowed||
      !Array.isArray(args?.powerScope)||args.powerScope.length!==expectedScope.length||
      !expectedScope.every((value,index)=>args.powerScope[index]===value)||
      args.powerPublicationRevision!==power.publicationRevision||
      Object.keys(args).length!==(write?3:2)||(write&&typeof args.enabled!=='boolean')){
     (f.invalidReadyRequests??=[]).push({cmd,args,power});
     if(!write&&!contact)return {ok:false,reason:'power-publication-expired'};
     throw Error('fixture Native rejected the shared Ready permit');
   }
 }
 if(contact){if(f.holdNextGameLink){f.holdNextGameLink=false;await new Promise(resolve=>f.releaseOldGameLink=resolve);throw Error('retired link request');}if(f.failGameLinkReads>0){f.failGameLinkReads--;throw Error('fixture link read timeout');}return {schemaVersion:1,phase:'unavailable',fresh:false,readOnly:true};}
 const auto=cmd==='sleepRecovery.autoGet'?structuredClone(f.autoState):undefined;if(f.hold===cmd)await new Promise(resolve=>f.release=resolve);if(f.fail===cmd)throw Error('fixture IPC timeout');if(cmd==='power.lifecycle')return power;if(cmd==='sleepRecovery.autoGet')return auto;if(cmd==='sleepRecovery.autoSet'){if(f.rejectSave)return {ok:false,reason:'save-failed'};f.autoState.enabled=args.enabled;f.autoState.phase=args.enabled?'idle':'off';sessionStorage.setItem('sleep-auto',JSON.stringify(args.enabled));if(f.holdSaveAck)await new Promise(resolve=>f.release=resolve);window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:structuredClone(f.autoState)}));return structuredClone(f.autoState)}if(cmd==='sleepRecovery.inspect')return structuredClone(f.report);if(cmd==='sleepRecovery.repair'){if(f.emitBeforeReceipt)window.dispatchEvent(new CustomEvent('ipc:game.wake-recovery',{detail:{requestId:args.inspectionToken,healthVerified:false}}));return structuredClone(f.receipt)}if(cmd==='sleepRecovery.exportFeedback')return structuredClone(f.exportResult);throw Error('unexpected native method '+cmd)}export function on(event,handler){const listener=e=>handler(e.detail);window.addEventListener('ipc:'+event,listener);return ()=>window.removeEventListener('ipc:'+event,listener)};`,
};
const assertReadyRequests=async page=>assert.deepEqual(
 await page.evaluate(()=>window.__fixture.invalidReadyRequests??[]),[],
 'every recovery preference request must carry its current Native Ready permit');
const saveReply="return structuredClone(f.autoState)}if(cmd==='sleepRecovery.inspect')";
assert.equal(mocks['@/bridge/ipc'].split(saveReply).length,2);
mocks['@/bridge/ipc']=mocks['@/bridge/ipc'].replace(saveReply,"if(f.loseSaveReply)throw Error('fixture IPC timeout after commit');"+saveReply);
mocks['@/bridge/ipc']+=`export function emitNativeEvent(name,payload){if(name==='keyFeedback.sound')window.__fixture.sounds.push(payload);}`;
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:`
import {createApp,ref,h,KeepAlive} from 'vue';import Page from './src/components/SteamRecoveryDiagnostics.vue';
import {bindKeyFeedbackDocument} from './src/bridge/keyFeedback';
window.__fixture={autoState:{ok:true,enabled:JSON.parse(sessionStorage.getItem('sleep-auto')||'true'),phase:'idle',generation:0,healthVerified:false},calls:[],opened:[],report:${JSON.stringify(report)},receipt:{ok:true,accepted:true,requestId:'check-1',gameQueued:true,inputQueued:true,flagsReconciled:false,reason:'accepted-not-health-verified',healthVerified:false},exportResult:{ok:true,path:'C:/Users/Fixture/Desktop/SleepFeedback',uploaded:false}};
window.__fixture.sounds=[];bindKeyFeedbackDocument('sleep-auto-fixture',{sound:true,volume:100,vibration:false,intensity:1});
const shown=ref(true);window.__shown=v=>shown.value=v;
let app;window.__mount=()=>{app=createApp({setup:()=>()=>h(KeepAlive,null,()=>shown.value?h(Page):h('div',{id:'hidden-page'},'Other page'))});app.provide('globalRefreshKey',ref(0));app.mount('#app')};window.__remount=()=>{app.unmount();window.__mount()};window.__mount();
`},bundle:true,write:false,format:'iife',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl'},alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'sleep-recovery-fixture',setup(b){b.onResolve({filter:/.*/},a=>{if(a.path==='./ipc'&&(a.importer.endsWith('sleepRecovery.ts')||a.importer.endsWith('steamGameLink.ts')||a.importer.endsWith('powerLifecycleState.ts')||a.importer.endsWith('keyFeedback.ts')))return {path:'@/bridge/ipc',namespace:'fixture'};return a.path in mocks?{path:a.path,namespace:'fixture'}:null});b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));b.onLoad({filter:/\.vue$/},a=>{const {descriptor,errors}=parse(fs.readFileSync(a.path,'utf8'),{filename:a.path});assert.deepEqual(errors,[]);const id='data-v-'+createHash('sha256').update(a.path).digest('hex').slice(0,8);const compiled=compileScript(descriptor,{id,inlineTemplate:true});for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:a.path,id,scoped:style.scoped});assert.deepEqual(css.errors,[]);styles.push(css.code)}return {contents:compiled.content.replace('export default','const _component=')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(a.path)}})}}]});
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>'+fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n')+'\nbody{margin:0;background:var(--bg-solid);color:var(--text);font:14px "Microsoft YaHei",sans-serif}#app{max-width:620px;margin:auto;padding:14px;box-sizing:border-box}</style><main id="app"></main><script src="/fixture.js"></script></html>';
const server=createServer((r,s)=>{s.setHeader('Content-Type',r.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');s.end(r.url==='/fixture.js'?bundle.outputFiles[0].text:html)});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 const page=await browser.newPage({viewport:{width:650,height:1050}});page.on('pageerror',e=>errors.push(String(e)));

 await page.addInitScript(()=>sessionStorage.setItem('sleep-auto','false')); // saved-off user profile
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 const panel=page.locator('.sleep-recovery-auto');const sw=panel.getByRole('switch',{name:'睡眠唤醒 Steam 自动修复',exact:true});
 const count=cmd=>page.evaluate(c=>window.__fixture.calls.filter(x=>x.cmd===c).length,cmd);
 const soundCues=()=>page.evaluate(()=>window.__fixture.sounds.map(x=>x.cue));
 const settle=()=>page.waitForTimeout(70);
 await settle();assert.equal(await panel.locator('button').count(),1);assert.equal(await panel.locator('input,select,textarea,details').count(),0);assert((await panel.innerText()).includes('睡眠唤醒 Steam 自动修复'));assert(!(await sw.evaluate(e=>e.classList.contains('on'))));
 assert.equal(await count('sleepRecovery.autoGet'),1);
 assert.deepEqual(await page.evaluate(()=>window.__fixture.calls.find(x=>x.cmd==='sleepRecovery.autoGet').args),{powerScope:[1,1,1],powerPublicationRevision:1});
assert.equal(await count('sleepRecovery.inspect'),0);assert.equal(await count('sleepRecovery.repair'),0);cases.push('single compact switch inside real sleep-operation card; settings read only, no diagnostic/AppID/report form');
 await page.evaluate(()=>window.__fixture.hold='sleepRecovery.autoSet');await sw.click();
 await page.waitForFunction(()=>typeof window.__fixture.release==='function');assert.deepEqual(await soundCues(),[]);
 await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release();});
 await settle();assert(await sw.evaluate(e=>e.classList.contains('on')));assert.equal(await count('sleepRecovery.autoSet'),1);const call=await page.evaluate(()=>window.__fixture.calls.find(x=>x.cmd==='sleepRecovery.autoSet'));assert.deepEqual(call.args,{enabled:true,powerScope:[1,1,1],powerPublicationRevision:1});assert.equal(await page.getByRole('alertdialog').count(),0);assert.equal(await count('sleepRecovery.inspect'),0);assert.equal(await count('sleepRecovery.repair'),0);assert.deepEqual(await soundCues(),['ToggleOn']);cases.push('one acknowledged click enables Steam-only wake check and sounds once, without opening a modal or starting repair');
 const beforeProofWait=await page.evaluate(()=>window.__fixture.calls.length);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'wake-proof-wait',generation:1,reason:'steam-confirmed-user-wake-not-observed',healthVerified:false}})));
 await settle();
 assert((await panel.innerText()).includes('尚未确认本轮唤醒，Steam 恢复暂未继续。'));
 assert.equal(await panel.locator('button').count(),1);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.length),beforeProofWait);
 cases.push('wake proof wait shows the recorded Native state without polling or taking recovery action');
 const beforeOverlayBlock=await page.evaluate(()=>window.__fixture.calls.length);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'blocked',generation:1,reason:'steam-overlay-focus-active-or-unknown',steamRecovery:{associationVerified:true},healthVerified:false}})));
 await settle();
 assert((await panel.innerText()).includes('Steam 浮层焦点活跃或状态不明，本轮输入恢复已停止。'));
 assert.equal(await panel.locator('button').count(),1);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.length),beforeOverlayBlock);
 cases.push('the recorded overlay focus block explains the stop without asserting a visible overlay or initiating a retry');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'waiting',generation:1,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('正在后台'));assert.equal(await count('sleepRecovery.autoSet'),1);cases.push('native wake status updates the short description; UI does not own automation or poll');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'session-wait',generation:1,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('同一 Steam 会话重新就绪'));assert.equal(await panel.locator('button').count(),1);cases.push('temporary same-client reconnect is one-line session wait, not original-game-lost or success');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'settle-wait',generation:1,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('等待 Steam 手柄重连'));assert.equal(await panel.locator('button').count(),1);cases.push('late controller reconnect is an inline settling note, still a single switch with no automatic success claim');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'blocked',generation:1,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('后台日志'));assert.equal(await panel.locator('button').count(),1);cases.push('failure is a one-line note, no long report/error panel and no duplicate restart');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'recorded',generation:1,healthVerified:false}})));await settle();assert(!(await panel.innerText()).includes('修复成功'));cases.push('recorded checks never claim real game-input recovery');
 await page.evaluate(()=>window.__fixture.hold='sleepRecovery.autoSet');await sw.click();await settle();assert(await sw.isDisabled());assert(await sw.evaluate(e=>e.classList.contains('on')));assert.equal(await count('sleepRecovery.autoSet'),2);
 await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();assert(!(await sw.evaluate(e=>e.classList.contains('on'))));cases.push('pending save disables duplicates, updates switch only after authoritative ACK');
 const beforeRejectedCues=await soundCues();
 await page.evaluate(()=>window.__fixture.rejectSave=true);await sw.click();await settle();assert(!(await sw.evaluate(e=>e.classList.contains('on'))));assert((await panel.innerText()).includes('保存失败'));await page.evaluate(()=>window.__fixture.rejectSave=false);assert.deepEqual(await soundCues(),beforeRejectedCues);cases.push('failed persistence leaves previous switch state, stays silent and never starts repair');
 await sw.click();await settle();await page.evaluate(()=>window.__remount());await settle();assert(await sw.evaluate(e=>e.classList.contains('on')));assert.equal(await count('sleepRecovery.inspect'),0);assert.equal(await count('sleepRecovery.repair'),0);cases.push('remembered enabled preference survives remount without reapply/repair');
 await page.evaluate(()=>window.__shown(false));await page.locator('#hidden-page').waitFor();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:false,phase:'off',generation:1,healthVerified:false}})));await page.evaluate(()=>window.__shown(true));await panel.waitFor();await settle();assert(await sw.evaluate(e=>e.classList.contains('on')));cases.push('hidden KeepAlive page removes event handlers and re-reads native memory on activation');
 await page.evaluate(()=>{window.__shown(false);window.__fixture.hold='sleepRecovery.autoGet'});await page.locator('#hidden-page').waitFor();await page.evaluate(()=>window.__shown(true));await settle();
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:false,phase:'off',generation:1,healthVerified:false}})));await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();assert(!(await sw.evaluate(e=>e.classList.contains('on'))));cases.push('late stale memory read cannot overwrite newer authoritative status event');
 await page.evaluate(()=>{window.__fixture.autoState.enabled=false;window.__fixture.fail='sleepRecovery.autoSet'});await sw.click();await settle();assert((await panel.innerText()).includes('刷新确认'));assert(!(await sw.evaluate(e=>e.classList.contains('on'))));const sets=await count('sleepRecovery.autoSet');await page.waitForTimeout(350);assert.equal(await count('sleepRecovery.autoSet'),sets);cases.push('ambiguous transport failure shows concise warning, no automatic setting retry or health claim');
 await page.setViewportSize({width:360,height:800});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));assert((await panel.boundingBox()).height<130);await panel.scrollIntoViewIfNeeded();if (!receiptOnly) await page.screenshot({path:path.join(out,'sleep-auto-switch-360.png'),fullPage:true});cases.push('360px handheld layout: switch stays below 130px, no horizontal overflow');
 await page.evaluate(()=>{window.__fixture.fail='';window.__remount()});await settle();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'waiting',generation:1,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('正在后台'));assert.equal(await count('sleepRecovery.inspect')+await count('sleepRecovery.repair'),0);cases.push('remount does not duplicate native action; automation remains independent of page presence');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'idle',generation:1,healthVerified:false}})));await settle();if (!receiptOnly) await panel.screenshot({path:path.join(out,'sleep-auto-switch-cropped.png')});
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'recorded',scope:'steam',generation:1,steamRecovery:{status:'current',associationVerified:true},healthVerified:false}})));await settle();assert((await panel.innerText()).includes('Steam 原游戏关联已核对'));assert((await panel.innerText()).includes('手柄输入尚未确认'));cases.push('Steam-current result is distinct from game-input verification and independent of device-owner state');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'recorded',scope:'steam',generation:1,steamRecovery:{status:'current',associationVerified:true},steamInputRecovery:{status:'context-current',contextMatched:true,gameInputVerified:false},healthVerified:false}})));await settle();assert((await panel.innerText()).includes('实际游戏内手柄操作仍待实测确认'));assert(!(await panel.innerText()).includes('修复成功'));cases.push('native input-context readback never substitutes for actual game button/axis acceptance');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'blocked',scope:'steam',generation:1,steamRecovery:{status:'current',associationVerified:true},steamInputRecovery:{status:'stale-context',contextMatched:false,gameInputVerified:false},healthVerified:false}})));await settle();assert((await panel.innerText()).includes('游戏关联保留，但输入恢复未确认'));assert((await panel.innerText()).includes('后台日志'));cases.push('current library association plus failed input recovery is displayed as input failure, not association loss or success');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'game-wait',scope:'steam',generation:1,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('等待原游戏睡眠暂停释放'));assert.equal(await panel.locator('button').count(),1);assert.equal(await panel.locator('input,select,textarea,details').count(),0);cases.push('sleep-lease wait remains one short automatic status, with no manual unlock form or device readiness gate');
 assert.equal(await page.getByText('Steam大屏唤醒手柄卡死修复',{exact:true}).count(),0);assert.equal(await page.locator('.steam-overlay-confirm').count(),0);cases.push('abandoned Overlay-off row/dialog is unreachable even when a legacy snapshot says true');
 // No sleep.recovery-auto event is delivered for this cycle.
 await page.evaluate(()=>{window.__shown(false);window.__fixture.hold='sleepRecovery.autoGet'});
 await page.locator('#hidden-page').waitFor();await page.evaluate(()=>window.__shown(true));await panel.waitFor();await settle();
 const preWakeReads=await count('sleepRecovery.autoGet'), preWakeWrites=await count('sleepRecovery.autoSet');
 const publishPower=(phase,generation=2)=>page.evaluate(({phase,generation})=>{
  const fact={known:true,phase,generation,suspendSerial:generation,observedNotificationSequence:generation,publicationRevision:generation*2-(phase==='ready'?1:2),notificationPending:false,hardwareWritesAllowed:phase==='ready'};
  window.__fixture.powerFact=fact;
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:fact}));
 },{phase,generation});
 await publishPower('suspended');
 await page.evaluate(()=>{const f=window.__fixture;f.releaseOldRead=f.release;f.hold='';f.autoState={...f.autoState,enabled:true,generation:2,phase:'game-wait'};});
 await publishPower('ready');await settle();
 assert.equal(await count('sleepRecovery.autoGet'),preWakeReads+1,'public Ready must recover the status without a dedicated wake status event');
 assert((await panel.innerText()).includes('等待原游戏睡眠暂停释放'));
 await page.evaluate(()=>window.__fixture.releaseOldRead());await publishPower('ready');await settle();
 assert((await panel.innerText()).includes('等待原游戏睡眠暂停释放'),'late pre-suspend read must not replace current status');
 assert.equal(await count('sleepRecovery.autoGet'),preWakeReads+1);assert.equal(await count('sleepRecovery.autoSet'),preWakeWrites);
 cases.push('public wake re-reads status once despite a held pre-suspend read and a lost dedicated event; no write replay');
 // The queued legacy broadcast refers to the earlier recovery task.
 await page.evaluate(()=>{window.__fixture.hold='sleepRecovery.autoGet'});
 await publishPower('suspended',3);
 await page.evaluate(()=>{const f=window.__fixture;f.autoState={...f.autoState,generation:3,phase:'game-wait'};});
 await publishPower('ready',3);await settle();
 const oldStatus=()=>page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:false,phase:'off',generation:2,healthVerified:false}})));
 await oldStatus();await settle();assert(await sw.evaluate(e=>e.classList.contains('on')),'old notification must not replace the switch while Ready readback is in flight');
 await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();
 await oldStatus();await settle();assert((await panel.innerText()).includes('等待原游戏睡眠暂停释放'));
 assert(await sw.evaluate(e=>e.classList.contains('on')));assert.equal(await count('sleepRecovery.autoSet'),preWakeWrites);
 const preSaveReads=await count('sleepRecovery.autoGet');
 const beforeRetiredCues=await soundCues();
 cases.push('late old recovery status cannot preempt current readback or present obsolete settings');
 await page.evaluate(()=>window.__fixture.hold='sleepRecovery.autoSet');await sw.click();await settle();
 assert.equal(await count('sleepRecovery.autoSet'),preWakeWrites+1);
 await publishPower('suspended',4);await publishPower('ready',4);await settle();
 assert.deepEqual(await soundCues(),beforeRetiredCues);
 assert(await sw.isDisabled());assert.equal(await count('sleepRecovery.autoGet'),preSaveReads);
 await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();
 assert(!(await sw.isDisabled()));assert(!(await sw.evaluate(e=>e.classList.contains('on'))));
 assert.equal(await count('sleepRecovery.autoGet'),preSaveReads+1);assert.equal(await count('sleepRecovery.autoSet'),preWakeWrites+1);
 assert.deepEqual(await soundCues(),beforeRetiredCues);
 cases.push('wake during a submitted save waits for its original reply, then reads current status without replaying the write or its feedback');
 const preRetryReads=await count('sleepRecovery.autoGet');
 await publishPower('suspended',5);
 // Hold the first status read so the fixture can fail it once, then allow
 // the replacement. The shared read must see the same Native Ready fact.
 await page.evaluate(()=>{
  const f=window.__fixture;
  f.hold='sleepRecovery.autoGet';
  f.autoState={...f.autoState,enabled:true,generation:5,phase:'game-wait'};
 });
 await publishPower('ready',5);await settle();
 await page.evaluate(()=>{const f=window.__fixture;f.hold='';f.fail='sleepRecovery.autoGet';f.release();queueMicrotask(()=>{f.fail=''});});
 await settle();
 assert.equal(await count('sleepRecovery.autoGet'),preRetryReads+2,'a failed wake status read must recover without another status event');
 assert((await panel.innerText()).includes('等待原游戏睡眠暂停释放'));
 assert.equal(await count('sleepRecovery.autoSet'),preWakeWrites+1);
 cases.push('a lost wake status read is replaced once, without resending the setting');
 const remountReads=await count('sleepRecovery.autoGet'),remountWrites=await count('sleepRecovery.autoSet');
 await page.evaluate(()=>{window.__fixture.hold='sleepRecovery.autoSet'});await sw.click();await settle();
 assert.equal(await count('sleepRecovery.autoSet'),remountWrites+1);
 await publishPower('suspended',6);await publishPower('ready',6);
 await page.evaluate(()=>window.__remount());await panel.waitFor();await settle();
 assert(await sw.isDisabled(),'a remount must not enable a competing setting write before the original reply');
 assert.equal(await count('sleepRecovery.autoGet'),remountReads,'a remount must not read pre-save state');
 await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();
 assert(!(await sw.isDisabled()));assert(!(await sw.evaluate(e=>e.classList.contains('on'))));
 assert.equal(await count('sleepRecovery.autoGet'),remountReads+1);
 assert.equal(await count('sleepRecovery.autoSet'),remountWrites+1);
 cases.push('remount after wake waits for the in-flight save and then reads current status once');
 const diagnosticsReads=await count('steamGameLink.get');
 await publishPower('suspended',7);
 await page.evaluate(()=>{window.__fixture.failGameLinkReads=1;});
 await publishPower('ready',7);await settle();
 assert.equal(await count('steamGameLink.get'),diagnosticsReads+2,'one lost Steam contact read must recover on the same Ready without a second notification');
 assert(!((await page.locator('.steam-recovery-diagnostics').innerText()).includes('Steam 联系状态读取失败')));
 cases.push('Steam contact recovers one lost read using current public Ready, without replaying repair');
 const persistentReads=await count('steamGameLink.get'), persistentWrites=await count('sleepRecovery.autoSet');
 await publishPower('suspended',8);
 await page.evaluate(()=>{window.__fixture.failGameLinkReads=3;});
 await publishPower('ready',8);await settle();
 await publishPower('ready',8);await settle();
 assert.equal(await count('steamGameLink.get'),persistentReads+2,'persistent contact failure has one retry per public scope');
 assert.equal(await count('sleepRecovery.autoSet'),persistentWrites);
 assert((await page.locator('.steam-recovery-diagnostics').innerText()).includes('Steam 联系状态读取失败'));
 await page.evaluate(()=>{window.__fixture.failGameLinkReads=0;});
 cases.push('persistent Steam contact failure stops after one read-only retry; duplicate Ready cannot reset the budget');
 const hiddenReads=await count('steamGameLink.get');
 const setVisible=visible=>page.evaluate(visible=>{window.__fixture.visible=visible;window.dispatchEvent(new Event('fixture-visibility'));},visible);
 await setVisible(false);
 await publishPower('suspended',9);
 await publishPower('ready',9);await settle();
 assert.equal(await count('steamGameLink.get'),hiddenReads,'wake during hidden state defers the contact read');
 await page.evaluate(()=>{window.__fixture.failGameLinkReads=1;});
 await setVisible(true);await settle();
 assert.equal(await count('steamGameLink.get'),hiddenReads+2,'first visible contact read after a hidden wake retries once without another Ready');
 assert(!((await page.locator('.steam-recovery-diagnostics').innerText()).includes('Steam 联系状态读取失败')));
 assert.equal(await count('sleepRecovery.autoSet'),persistentWrites);
 assert.equal(await count('sleepRecovery.repair'),0);
 cases.push('hidden wake defers Steam contact, then the first failed visible read recovers within the same public scope');
 const beforeContactRepublish=await count('steamGameLink.get');
 await setVisible(false);
 await page.evaluate(()=>{window.__fixture.holdNextGameLink=true;});
 await setVisible(true);
 await page.waitForFunction(()=>typeof window.__fixture.releaseOldGameLink==='function');
 const previousContactPermit=await page.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd==='steamGameLink.get').at(-1).args);
 const republishContactReady=()=>page.evaluate(()=>{
  const f=window.__fixture;
  f.powerFact={...f.powerFact,publicationRevision:f.powerFact.publicationRevision+1};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.powerFact}));
 });
 await republishContactReady();await settle();
 assert.equal(await count('steamGameLink.get'),beforeContactRepublish+2,'new Ready must replace held Steam contact read');
 assert.deepEqual(await page.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd==='steamGameLink.get').at(-1).args),
  {...previousContactPermit,powerPublicationRevision:previousContactPermit.powerPublicationRevision+1});
 await page.evaluate(()=>window.__fixture.releaseOldGameLink());await settle();
 assert.equal(await count('steamGameLink.get'),beforeContactRepublish+2);
 assert(!((await page.locator('.steam-recovery-diagnostics').innerText()).includes('Steam 联系状态读取失败')));
 cases.push('new same-scope Ready replaces a held Steam contact read and rejects the late failure');
 const statusReads=await count('sleepRecovery.autoGet');
 const statusWrites=await count('sleepRecovery.autoSet');
 const statusCues=await soundCues();
 const resumeHint=()=>page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:window.__fixture.powerFact})));
 await publishPower('suspended',10);
 await page.evaluate(()=>{const f=window.__fixture;f.fail='sleepRecovery.autoGet';f.autoState={...f.autoState,enabled:true,generation:10,phase:'game-wait'};});
 await publishPower('ready',10);await settle();
 assert.equal(await count('sleepRecovery.autoGet'),statusReads+2,'the original confirmation gets just one status retry');
 await page.evaluate(()=>{window.__fixture.fail='';});
 await resumeHint();await settle();
 assert.equal(await count('sleepRecovery.autoGet'),statusReads+3,'a fresh same-scope confirmation must recover the failed status read');
 assert((await panel.innerText()).includes('等待原游戏睡眠暂停释放'));
 await resumeHint();await settle();
 assert.equal(await count('sleepRecovery.autoGet'),statusReads+3,'a duplicate hint after recovery must not reread');
 assert.equal(await count('sleepRecovery.autoSet'),statusWrites);
 assert.equal(await count('sleepRecovery.repair'),0);
 assert.deepEqual(await soundCues(),statusCues);
 cases.push('a later same-scope public confirmation restores the sleep setting status after both reads failed, without replaying writes');
 const heldReads=await count('sleepRecovery.autoGet');
 await publishPower('suspended',11);
 await page.evaluate(()=>{window.__fixture.hold='sleepRecovery.autoGet';});
 await publishPower('ready',11);await settle();
 await resumeHint();await settle();
 assert.equal(await count('sleepRecovery.autoGet'),heldReads+1,'a confirmation must not overlap the in-flight status read');
 await page.evaluate(()=>{const f=window.__fixture;f.hold='';f.fail='sleepRecovery.autoGet';f.release();queueMicrotask(()=>{f.fail=''});});
 await settle();
 assert.equal(await count('sleepRecovery.autoGet'),heldReads+2,'a confirmation received during a failed read must be retained once');
 cases.push('a same-scope confirmation received during a status read is retained only if the read fails');
 const obsoleteReads=await count('sleepRecovery.autoGet');
 await publishPower('suspended',12);
 await page.evaluate(()=>{window.__fixture.fail='sleepRecovery.autoGet';});
 await publishPower('ready',12);await settle();
 assert.equal(await count('sleepRecovery.autoGet'),obsoleteReads+2);
 const obsoleteFact=await page.evaluate(()=>window.__fixture.powerFact);
 await publishPower('suspended',13);
 await page.evaluate(fact=>{window.__fixture.fail='';window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:fact}));},obsoleteFact);
 await settle();
 assert.equal(await count('sleepRecovery.autoGet'),obsoleteReads+2,'a new suspend must retire the old pending read');
 await publishPower('ready',13);await settle();
 assert.equal(await count('sleepRecovery.autoGet'),obsoleteReads+3,'a new Ready must be able to read normally');
 assert.equal(await count('sleepRecovery.autoSet'),statusWrites);
 assert.equal(await count('sleepRecovery.repair'),0);
 assert.deepEqual(await soundCues(),statusCues);
 cases.push('a new suspend retires the failed status read and its old Ready hint, while the next wake reads normally');
 const cleanPage=await browser.newPage({viewport:{width:650,height:1050}});cleanPage.on('pageerror',e=>errors.push(String(e)));
 await cleanPage.goto(`http://127.0.0.1:${server.address().port}`);await cleanPage.waitForTimeout(100);
 const cleanSwitch=cleanPage.locator('.sleep-recovery-auto').getByRole('switch',{name:'睡眠唤醒 Steam 自动修复',exact:true});assert(await cleanSwitch.evaluate(e=>e.classList.contains('on')));
 assert.equal(await cleanPage.evaluate(()=>window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoSet'||x.cmd==='sleepRecovery.inspect'||x.cmd==='sleepRecovery.repair').length),0);cases.push('fresh profile defaults automatic Steam recovery on, but mounting does not inspect/repair/apply Steam');
 await cleanSwitch.click();await cleanPage.waitForTimeout(100);assert(!(await cleanSwitch.evaluate(e=>e.classList.contains('on'))));
 await cleanPage.reload();await cleanPage.waitForTimeout(100);assert(!(await cleanPage.locator('.sleep-recovery-auto').getByRole('switch',{name:'睡眠唤醒 Steam 自动修复',exact:true}).evaluate(e=>e.classList.contains('on'))));cases.push('explicit opt-out stays off after reload rather than being forced on again');
 const lostReplyBaseline=await cleanPage.evaluate(()=>({reads:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoGet').length,writes:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoSet').length,sounds:window.__fixture.sounds.length}));
 await cleanPage.evaluate(()=>{window.__fixture.loseSaveReply=true;});
 await cleanSwitch.click();await cleanPage.waitForTimeout(100);
 const confirmed=await cleanPage.evaluate(()=>({reads:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoGet').length,writes:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoSet').length,sounds:window.__fixture.sounds.length}));
 assert.deepEqual(confirmed,{reads:lostReplyBaseline.reads+1,writes:lostReplyBaseline.writes+1,sounds:lostReplyBaseline.sounds},'an uncertain save must read back once without resending or acknowledging the lost reply');
 assert(await cleanSwitch.evaluate(e=>e.classList.contains('on')),'the switch reflects the committed value after readback');
 cases.push('same-scope lost save reply reconciles through one read, without replay or success feedback');
 const ambiguousBaseline=await cleanPage.evaluate(()=>({reads:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoGet').length,writes:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoSet').length,sounds:window.__fixture.sounds.length}));
 await cleanPage.evaluate(()=>{window.__fixture.loseSaveReply=true;window.__fixture.fail='sleepRecovery.autoGet';});
 await cleanSwitch.click();await cleanPage.waitForTimeout(100);
 assert(await cleanSwitch.evaluate(e=>e.classList.contains('on')),'failed reads must not guess the saved value');
 await cleanPage.evaluate(()=>{
  window.__fixture.fail='';
  window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:{known:true,phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:1,publicationRevision:1,notificationPending:false,hardwareWritesAllowed:true}}));
 });
 await cleanPage.waitForTimeout(100);
 assert(!(await cleanSwitch.evaluate(e=>e.classList.contains('on'))),'public Ready must recover status after the save reply and status reads were lost');
 const reconciled=await cleanPage.evaluate(()=>({reads:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoGet').length,writes:window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoSet').length,sounds:window.__fixture.sounds.length}));
 assert.deepEqual(reconciled,{reads:ambiguousBaseline.reads+3,writes:ambiguousBaseline.writes+1,sounds:ambiguousBaseline.sounds});
 cases.push('failed readback of an uncertain save recovers from the same public Ready without replay');
 await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,enabled:true,generation:1,phase:'recorded',steamInputRecovery:{contextMatched:true}};
  f.powerFact={known:true,phase:'ready',generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:3,notificationPending:false,hardwareWritesAllowed:true};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.powerFact}));
 });
 const cleanPanel=cleanPage.locator('.sleep-recovery-auto');
 await cleanPage.waitForFunction(()=>document.querySelector('.sleep-recovery-auto [role="switch"]').classList.contains('on'));
 assert(!(await cleanPanel.innerText()).includes('本轮 Steam 原游戏输入归属已核对'),'the current preference may accompany a prior task but its result must not be shown as current');
 await cleanPage.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{...window.__fixture.autoState,generation:2}})));
 await cleanPanel.getByText('本轮 Steam 原游戏输入归属已核对；实际游戏内手柄操作仍待实测确认。',{exact:true}).waitFor();
 cases.push('Ready readback adopts the saved preference without displaying a prior generation result');
 const beforeEarlyPush=await cleanPage.evaluate(()=>window.__fixture.calls.length);
 await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,enabled:false,generation:3,phase:'off',steamInputRecovery:undefined};
  window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:f.autoState}));
 });
 assert(await cleanSwitch.evaluate(e=>e.classList.contains('on')),'a future task push must not update the switch before shared Ready');
 assert((await cleanPanel.innerText()).includes('本轮 Steam 原游戏输入归属已核对'),'a future push must not replace the current result');
 assert.equal(await cleanPage.evaluate(()=>window.__fixture.calls.length),beforeEarlyPush,'a future push does not start an independent read');
 await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.powerFact={...f.powerFact,generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:5};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.powerFact}));
 });
 await cleanPage.waitForFunction(()=>!document.querySelector('.sleep-recovery-auto [role="switch"]').classList.contains('on'));
 const earlyPushCalls=await cleanPage.evaluate(offset=>window.__fixture.calls.slice(offset).map(call=>call.cmd),beforeEarlyPush);
 assert.equal(earlyPushCalls.filter(cmd=>cmd==='sleepRecovery.autoGet').length,1);
 assert(!earlyPushCalls.includes('sleepRecovery.autoSet'));
 cases.push('a future task push waits for shared Ready and the normal preference readback');
 await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,statusRevision:12};
 });
 await cleanSwitch.click();
 await cleanPage.waitForFunction(()=>document.querySelector('.sleep-recovery-auto [role="switch"]').classList.contains('on'));
 const beforeOldSnapshot=await cleanPage.evaluate(()=>window.__fixture.calls.length);
 await cleanPage.evaluate(()=>{
  for(const stale of [
   {enabled:false,phase:'off',statusRevision:11},
   {enabled:true,phase:'recorded',statusRevision:10,steamInputRecovery:{contextMatched:true}},
  ]) window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{...window.__fixture.autoState,...stale}}));
 });
 assert(await cleanSwitch.evaluate(e=>e.classList.contains('on')),'an older status cannot undo a saved preference in the same power generation');
 assert(!(await cleanPanel.innerText()).includes('本轮 Steam 原游戏输入归属已核对'),'an older result cannot reappear after a saved preference');
 assert.equal(await cleanPage.evaluate(()=>window.__fixture.calls.length),beforeOldSnapshot);
 cases.push('same-generation status snapshots older than a save receipt cannot overwrite its setting or restore an old result');
 const beforeUncommittedSave=await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.loseSaveReply=false;
  f.fail='sleepRecovery.autoSet';
  f.hold='sleepRecovery.autoGet';
  f.release=undefined;
  return {writes:f.calls.filter(call=>call.cmd==='sleepRecovery.autoSet').length,sounds:f.sounds.length};
 });
 await cleanSwitch.click();
 await cleanPage.waitForFunction(()=>typeof window.__fixture.release==='function');
 assert((await cleanPanel.innerText()).includes('刷新确认'));
 await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,generation:3,statusRevision:13};
  window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:f.autoState}));
  f.hold='';
  f.release();
 });
 await cleanPage.waitForTimeout(70);
 assert(await cleanSwitch.evaluate(e=>e.classList.contains('on')),'the preference remains enabled');
 assert((await cleanPanel.innerText()).includes('刷新确认'),'a newer status push with the opposite preference must keep the save warning');
 assert.deepEqual(await cleanPage.evaluate(()=>({writes:window.__fixture.calls.filter(call=>call.cmd==='sleepRecovery.autoSet').length,sounds:window.__fixture.sounds.length})),
  {writes:beforeUncommittedSave.writes+1,sounds:beforeUncommittedSave.sounds});
 await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,generation:3,statusRevision:14};
  window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:f.autoState}));
 });
 assert((await cleanPanel.innerText()).includes('刷新确认'),'repeated snapshots must still preserve the warning');
 await cleanPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,enabled:false,phase:'off',statusRevision:15};
  window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:f.autoState}));
 });
 await cleanPage.waitForFunction(()=>!document.querySelector('.sleep-recovery-auto [role="switch"]').classList.contains('on'));
 assert(!(await cleanPanel.innerText()).includes('刷新确认'),'a later snapshot confirming the requested preference clears the warning');
 cases.push('an unconfirmed save keeps its warning across contradictory status pushes until the requested preference is confirmed');
 await assertReadyRequests(cleanPage);
 await cleanPage.close();
 const keptPage=await browser.newPage();keptPage.on('pageerror',e=>errors.push(String(e)));
 await keptPage.addInitScript(power=>{
  const {publicationRevision,...legacyReady}=power;
  window.__fixtureInitialPower=legacyReady;
 },initialPower);
 await keptPage.goto(`http://127.0.0.1:${server.address().port}`);
 const keptPanel=keptPage.locator('.sleep-recovery-auto');
 const keptSwitch=keptPanel.getByRole('switch',{name:'睡眠唤醒 Steam 自动修复',exact:true});
 await keptPage.waitForFunction(()=>window.__fixture.calls.some(call=>call.cmd==='power.lifecycle'));
 await settle();
 assert(await keptSwitch.isDisabled(),'unversioned Ready cannot enable the recovery preference');
 assert(await keptPage.getByRole('button',{name:'检查状态'}).isDisabled(),'unversioned Ready cannot enable contact readback');
 assert.equal(await keptPage.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd==='steamGameLink.get').length),0);
 assert.deepEqual(await keptPage.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd.startsWith('sleepRecovery.'))),[]);
 await keptPage.evaluate(power=>{
  window.__fixture.powerFact=power;
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:power}));
 },initialPower);
 await keptSwitch.evaluate(e=>new Promise(resolve=>{
  if(!e.disabled){resolve();return;}
  const observer=new MutationObserver(()=>{if(!e.disabled){observer.disconnect();resolve();}});
  observer.observe(e,{attributes:true,attributeFilter:['disabled']});
 }));
 await keptPage.waitForFunction(()=>window.__fixture.calls.some(call=>call.cmd==='sleepRecovery.autoGet'));
 cases.push('unversioned Ready keeps the recovery preference disabled until Native publishes its permit');
 await keptPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,generation:1,phase:'recorded',steamInputRecovery:{contextMatched:true}};
  window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:f.autoState}));
 });
 await keptPanel.getByText('本轮 Steam 原游戏输入归属已核对；实际游戏内手柄操作仍待实测确认。',{exact:true}).waitFor();
 await keptPage.evaluate(()=>window.__shown(false));
 await keptPage.locator('#hidden-page').waitFor();
 const beforeReopen=await keptPage.evaluate(()=>{
  const f=window.__fixture;
  f.powerFact={known:true,phase:'suspended',generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2,notificationPending:false,hardwareWritesAllowed:false};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.powerFact}));
  const reads=f.calls.filter(call=>call.cmd==='sleepRecovery.autoGet').length;
  window.__shown(true);
  return reads;
 });
 await keptPanel.waitFor();
 assert(await keptSwitch.isDisabled());
 assert(!(await keptPanel.innerText()).includes('本轮 Steam 原游戏输入归属已核对'),'a cached page must clear its previous result when reopened before shared Ready');
 assert.equal(await keptPage.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd==='sleepRecovery.autoGet').length),beforeReopen);
 await keptPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,generation:2,phase:'game-wait',steamInputRecovery:undefined};
  f.powerFact={...f.powerFact,phase:'ready',publicationRevision:3,hardwareWritesAllowed:true};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.powerFact}));
 });
 await keptPanel.getByText('正在等待原游戏睡眠暂停释放，再恢复 Steam 输入归属；不会解除手动暂停。',{exact:true}).waitFor();
 assert.equal(await keptPage.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd==='sleepRecovery.autoGet').length),beforeReopen+1);
 cases.push('cached recovery page clears the prior result while suspended and reads once on the next shared Ready');
 const readCounts=()=>keptPage.evaluate(()=>{
  const calls=window.__fixture.calls;
  return {reads:calls.filter(call=>call.cmd==='sleepRecovery.autoGet').length,
          writes:calls.filter(call=>call.cmd==='sleepRecovery.autoSet').length};
 });
 const lastPermit = cmd => keptPage.evaluate(cmd => window.__fixture.calls.filter(call => call.cmd === cmd).at(-1).args, cmd);
 const readyPermit = revision => ({powerScope:[2,2,2],powerPublicationRevision:revision});
 const beforeVersionRead=await readCounts();
 const republish=hold=>keptPage.evaluate(hold=>{
  const f=window.__fixture;
  f.hold=hold;
  f.powerFact={...f.powerFact,publicationRevision:f.powerFact.publicationRevision+1};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.powerFact}));
 },hold);
 await republish('sleepRecovery.autoGet');
 await settle();
 assert.equal((await readCounts()).reads,beforeVersionRead.reads+1,'new Ready starts the current status read');
 assert.deepEqual(await lastPermit('sleepRecovery.autoGet'),readyPermit(4));
 await keptPage.evaluate(()=>{
  const f=window.__fixture;
  f.autoState={...f.autoState,phase:'wake-proof-wait'};
 });
 await republish('');
 await keptPanel.getByText('尚未确认本轮唤醒，Steam 恢复暂未继续。',{exact:true}).waitFor();
 await keptPage.evaluate(()=>window.__fixture.release());
 await settle();
 assert((await keptPanel.innerText()).includes('尚未确认本轮唤醒'));
 assert.deepEqual(await readCounts(),{reads:beforeVersionRead.reads+2,writes:beforeVersionRead.writes});
 assert.deepEqual(await lastPermit('sleepRecovery.autoGet'),readyPermit(5));
 cases.push('new Ready replaces an in-flight status read and discards the old status');
 const beforeVersionSave=await readCounts();
 await keptPage.evaluate(()=>{window.__fixture.holdSaveAck=true;});
 await keptSwitch.click();
 await settle();
 assert.deepEqual(await readCounts(),{reads:beforeVersionSave.reads,writes:beforeVersionSave.writes+1});
 assert.deepEqual(await lastPermit('sleepRecovery.autoSet'),{enabled:false,...readyPermit(5)});
 assert.equal(await keptPage.evaluate(()=>sessionStorage.getItem('sleep-auto')),'false','the simulated save committed before Ready advanced');
 await republish('');
 await settle();
 assert(await keptSwitch.isDisabled());
 assert.deepEqual(await readCounts(),{reads:beforeVersionSave.reads,writes:beforeVersionSave.writes+1});
 await keptPage.evaluate(()=>window.__fixture.release());
 await settle();
 assert(!(await keptSwitch.isDisabled()));
 assert(!(await keptSwitch.evaluate(el=>el.classList.contains('on'))));
 assert.deepEqual(await readCounts(),{reads:beforeVersionSave.reads+1,writes:beforeVersionSave.writes+1});
 assert.deepEqual(await lastPermit('sleepRecovery.autoGet'),readyPermit(6));
 cases.push('new Ready waits for a committed save and then reads status without resending the write');
 await assertReadyRequests(keptPage);
 const beforeLostPublication=await readCounts();
 const beforeLostPublicationSounds=await keptPage.evaluate(()=>window.__fixture.sounds.length);
 // Native advanced, but neither the Ready event nor a wake hint reached this page.
 await keptPage.evaluate(()=>{
  const f=window.__fixture;
  f.powerFact={...f.powerFact,publicationRevision:7};
 });
 await keptSwitch.click();
 await keptPanel.getByText('唤醒后核对原游戏与 Steam 输入归属',{exact:true}).waitFor();
 await settle();
 const lostPublication=await keptPage.evaluate(()=>{
  const f=window.__fixture;
  return {rejected:f.invalidReadyRequests.splice(0).map(({cmd,args})=>({cmd,args})),
          saved:sessionStorage.getItem('sleep-auto'),sounds:f.sounds.length};
 });
 assert.deepEqual(lostPublication,{rejected:[
  {cmd:'sleepRecovery.autoSet',args:{enabled:true,...readyPermit(6)}},
  {cmd:'sleepRecovery.autoGet',args:readyPermit(6)},
 ],saved:'false',sounds:beforeLostPublicationSounds});
 assert.deepEqual(await readCounts(),{reads:beforeLostPublication.reads+2,writes:beforeLostPublication.writes+1});
 assert.deepEqual(await lastPermit('sleepRecovery.autoGet'),readyPermit(7));
 assert(!(await keptSwitch.isDisabled()));
 assert(!(await keptSwitch.evaluate(el=>el.classList.contains('on'))));
 cases.push('lost Ready publication rejects the stale save and reads the current preference without replay');
 await keptPage.close();
 await assertReadyRequests(page);
 assert.deepEqual(errors,[]);const result={suite:'automatic sleep recovery single switch, real Vue page + native mocked',passed:cases.length,cases,hardwareOperations:0,liveSteamOperations:0};
 if (!receiptOnly) fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
