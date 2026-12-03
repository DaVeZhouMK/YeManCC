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
const out=process.env.YMCC_SLEEP_RECOVERY_UI_OUT||path.resolve(root,'../../Build/Validation/SleepRecoveryUI-20261011/browser');
fs.mkdirSync(out,{recursive:true});const styles=[],cases=[],errors=[];
const report={ok:true,inspectionToken:'check-1',expiresInMs:30000,generation:7,healthVerified:false,state:{leaseCount:1,ownerPresent:true,markerLimit:false,inSuspend:true,gameSuspended:true,recoveryPending:false},games:[{pid:123,created:'1234',identityMatches:true,threadsKnown:true,threadCount:4,suspendedThreads:4,allRunning:false}],input:{epoch:99,alive:true,prepared:true,wanted:true,ready:true,quarantined:false,transportFault:false,faultHold:false,admissionRevoked:false,gameInput:'unknown'},steam:{ok:false,reason:'not-enabled'},checks:[{id:'retained-leases',severity:'warning',detail:'仍有原游戏睡眠租约'},{id:'game-input-unverified',severity:'unknown',detail:'真实游戏输入未验'}],log:{available:true,truncated:false},repair:{allowed:true,reason:'',sleepTargets:1,inputRefresh:true,staleFlagReconcile:false}};
const mocks={'@/bridge/uiLifecycle':`export const isUiVisible=()=>true;export const onUiVisibilityChange=()=>()=>{};`,'@/bridge/steamGameLink':`export const getSteamGameLink=async()=>{const f=window.__fixture;f.calls.push({cmd:'steamGameLink.get'});if(f.failGameLinkReads>0){f.failGameLinkReads--;throw Error('fixture link read timeout');}return {schemaVersion:1,phase:'unavailable',fresh:false,readOnly:true};};`,
 '@/bridge/yeman':`export const PW={YEMAN:'fixture'};export const sleepGuardGet=async()=>({enabled:true,mode:'custom',suspended:0,pauseGameOnSleep:true,retryOnEntryFailure:true,retryOnNonUserWake:true,steamOverlayOffFix:true,joyXoffAutoClose:true,wakePasswordEnabled:false});export const sleepGuardSet=async()=>{},sleepGuardSetConfig=async()=>{},getPowerBtnIdx=async()=>2,setPowerBtnIdx=async()=>{},getActiveScheme=async()=>PW.YEMAN,reactivateCurrentScheme=async()=>{};export const readHibernateState=async()=>({enabledKnown:true,enabled:true,supportedKnown:true,supported:true}),setHibernate=async()=>({exitCode:0}),readHibernateSize=async()=>50,setHibernateSize=async()=>{},readTotalMemoryGB=async()=>16,readSleepTimeouts=async()=>({acScreen:0,dcScreen:0,acSleep:0,dcSleep:0,acHibernate:0,dcHibernate:0}),setSleepTimeout=async()=>{},getSleepPowerPlanOptimizationEnabled=async()=>true,setSleepPowerPlanOptimizationEnabled=async()=>{};`,
 '@/bridge/api':`export const wakePassword={set:async()=>{throw Error('unrelated power setting')}};export const shell={open:async p=>{window.__fixture.opened.push(p);return true}};`,
 '@/bridge/ipc':`export const isNativeRuntime=true;export async function invoke(cmd,args){const f=window.__fixture;f.calls.push({cmd,args});const auto=cmd==='sleepRecovery.autoGet'?structuredClone(f.autoState):undefined;if(f.hold===cmd)await new Promise(resolve=>f.release=resolve);if(f.fail===cmd)throw Error('fixture IPC timeout');if(cmd==='power.lifecycle')return {known:true,phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:1,publicationRevision:1,notificationPending:false,hardwareWritesAllowed:true};if(cmd==='sleepRecovery.autoGet')return auto;if(cmd==='sleepRecovery.autoSet'){if(f.rejectSave)return {ok:false,reason:'save-failed'};f.autoState.enabled=args.enabled;f.autoState.phase=args.enabled?'idle':'off';sessionStorage.setItem('sleep-auto',JSON.stringify(args.enabled));window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:structuredClone(f.autoState)}));return structuredClone(f.autoState)}if(cmd==='sleepRecovery.inspect')return structuredClone(f.report);if(cmd==='sleepRecovery.repair'){if(f.emitBeforeReceipt)window.dispatchEvent(new CustomEvent('ipc:game.wake-recovery',{detail:{requestId:args.inspectionToken,healthVerified:false}}));return structuredClone(f.receipt)}if(cmd==='sleepRecovery.exportFeedback')return structuredClone(f.exportResult);throw Error('unexpected native method '+cmd)}export function on(event,handler){const listener=e=>handler(e.detail);window.addEventListener('ipc:'+event,listener);return ()=>window.removeEventListener('ipc:'+event,listener)};`,
};
// A shared readback must return the same Native state as its last publication.
mocks['@/bridge/ipc']=mocks['@/bridge/ipc'].replace("if(cmd==='power.lifecycle')return {", "if(cmd==='power.lifecycle')return f.powerFact??{");
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:`
import {createApp,ref,h,KeepAlive} from 'vue';import Page from './src/components/SteamRecoveryDiagnostics.vue';
window.__fixture={autoState:{ok:true,enabled:JSON.parse(sessionStorage.getItem('sleep-auto')||'true'),phase:'idle',generation:0,healthVerified:false},calls:[],opened:[],report:${JSON.stringify(report)},receipt:{ok:true,accepted:true,requestId:'check-1',gameQueued:true,inputQueued:true,flagsReconciled:false,reason:'accepted-not-health-verified',healthVerified:false},exportResult:{ok:true,path:'C:/Users/Fixture/Desktop/SleepFeedback',uploaded:false}};
const shown=ref(true);window.__shown=v=>shown.value=v;
let app;window.__mount=()=>{app=createApp({setup:()=>()=>h(KeepAlive,null,()=>shown.value?h(Page):h('div',{id:'hidden-page'},'Other page'))});app.provide('globalRefreshKey',ref(0));app.mount('#app')};window.__remount=()=>{app.unmount();window.__mount()};window.__mount();
`},bundle:true,write:false,format:'iife',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl'},alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'sleep-recovery-fixture',setup(b){b.onResolve({filter:/.*/},a=>{if(a.path==='./ipc'&&(a.importer.endsWith('sleepRecovery.ts')||a.importer.endsWith('powerLifecycleState.ts')))return {path:'@/bridge/ipc',namespace:'fixture'};return a.path in mocks?{path:a.path,namespace:'fixture'}:null});b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));b.onLoad({filter:/\.vue$/},a=>{const {descriptor,errors}=parse(fs.readFileSync(a.path,'utf8'),{filename:a.path});assert.deepEqual(errors,[]);const id='data-v-'+createHash('sha256').update(a.path).digest('hex').slice(0,8);const compiled=compileScript(descriptor,{id,inlineTemplate:true});for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:a.path,id,scoped:style.scoped});assert.deepEqual(css.errors,[]);styles.push(css.code)}return {contents:compiled.content.replace('export default','const _component=')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(a.path)}})}}]});
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>'+fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n')+'\nbody{margin:0;background:var(--bg-solid);color:var(--text);font:14px "Microsoft YaHei",sans-serif}#app{max-width:620px;margin:auto;padding:14px;box-sizing:border-box}</style><main id="app"></main><script src="/fixture.js"></script></html>';
const server=createServer((r,s)=>{s.setHeader('Content-Type',r.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');s.end(r.url==='/fixture.js'?bundle.outputFiles[0].text:html)});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 const page=await browser.newPage({viewport:{width:650,height:1050}});page.on('pageerror',e=>errors.push(String(e)));

 await page.addInitScript(()=>sessionStorage.setItem('sleep-auto','false')); // saved-off user profile
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 const panel=page.locator('.sleep-recovery-auto');const sw=panel.getByRole('switch',{name:'睡眠唤醒 Steam 自动修复',exact:true});
 const count=cmd=>page.evaluate(c=>window.__fixture.calls.filter(x=>x.cmd===c).length,cmd);
 const settle=()=>page.waitForTimeout(70);
 await settle();assert.equal(await panel.locator('button').count(),1);assert.equal(await panel.locator('input,select,textarea,details').count(),0);assert((await panel.innerText()).includes('睡眠唤醒 Steam 自动修复'));assert(!(await sw.evaluate(e=>e.classList.contains('on'))));
 assert.equal(await count('sleepRecovery.autoGet'),1);assert.equal(await count('sleepRecovery.inspect'),0);assert.equal(await count('sleepRecovery.repair'),0);cases.push('single compact switch inside real sleep-operation card; settings read only, no diagnostic/AppID/report form');
 await sw.click();await settle();assert(await sw.evaluate(e=>e.classList.contains('on')));assert.equal(await count('sleepRecovery.autoSet'),1);const call=await page.evaluate(()=>window.__fixture.calls.find(x=>x.cmd==='sleepRecovery.autoSet'));assert.deepEqual(call.args,{enabled:true});assert.equal(await page.getByRole('alertdialog').count(),0);assert.equal(await count('sleepRecovery.inspect'),0);assert.equal(await count('sleepRecovery.repair'),0);cases.push('one click enables Steam-only wake check, no confirmation or immediate repair');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'waiting',generation:7,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('正在后台'));assert.equal(await count('sleepRecovery.autoSet'),1);cases.push('native wake status updates the short description; UI does not own automation or poll');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'session-wait',generation:7,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('同一 Steam 会话重新就绪'));assert.equal(await panel.locator('button').count(),1);cases.push('temporary same-client reconnect is one-line session wait, not original-game-lost or success');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'settle-wait',generation:7,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('等待 Steam 手柄重连'));assert.equal(await panel.locator('button').count(),1);cases.push('late controller reconnect is an inline settling note, still a single switch with no automatic success claim');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'blocked',generation:7,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('后台日志'));assert.equal(await panel.locator('button').count(),1);cases.push('failure is a one-line note, no long report/error panel and no duplicate restart');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'recorded',generation:7,healthVerified:false}})));await settle();assert(!(await panel.innerText()).includes('修复成功'));cases.push('recorded checks never claim real game-input recovery');
 await page.evaluate(()=>window.__fixture.hold='sleepRecovery.autoSet');await sw.click();await settle();assert(await sw.isDisabled());assert(await sw.evaluate(e=>e.classList.contains('on')));assert.equal(await count('sleepRecovery.autoSet'),2);
 await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();assert(!(await sw.evaluate(e=>e.classList.contains('on'))));cases.push('pending save disables duplicates, updates switch only after authoritative ACK');
 await page.evaluate(()=>window.__fixture.rejectSave=true);await sw.click();await settle();assert(!(await sw.evaluate(e=>e.classList.contains('on'))));assert((await panel.innerText()).includes('保存失败'));await page.evaluate(()=>window.__fixture.rejectSave=false);cases.push('failed persistence leaves previous switch state and never starts repair');
 await sw.click();await settle();await page.evaluate(()=>window.__remount());await settle();assert(await sw.evaluate(e=>e.classList.contains('on')));assert.equal(await count('sleepRecovery.inspect'),0);assert.equal(await count('sleepRecovery.repair'),0);cases.push('remembered enabled preference survives remount without reapply/repair');
 await page.evaluate(()=>window.__shown(false));await page.locator('#hidden-page').waitFor();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:false,phase:'off',generation:8,healthVerified:false}})));await page.evaluate(()=>window.__shown(true));await panel.waitFor();await settle();assert(await sw.evaluate(e=>e.classList.contains('on')));cases.push('hidden KeepAlive page removes event handlers and re-reads native memory on activation');
 await page.evaluate(()=>{window.__shown(false);window.__fixture.hold='sleepRecovery.autoGet'});await page.locator('#hidden-page').waitFor();await page.evaluate(()=>window.__shown(true));await settle();
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:false,phase:'off',generation:8,healthVerified:false}})));await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();assert(!(await sw.evaluate(e=>e.classList.contains('on'))));cases.push('late stale memory read cannot overwrite newer authoritative status event');
 await page.evaluate(()=>{window.__fixture.autoState.enabled=false;window.__fixture.fail='sleepRecovery.autoSet'});await sw.click();await settle();assert((await panel.innerText()).includes('刷新确认'));assert(!(await sw.evaluate(e=>e.classList.contains('on'))));const sets=await count('sleepRecovery.autoSet');await page.waitForTimeout(350);assert.equal(await count('sleepRecovery.autoSet'),sets);cases.push('ambiguous transport failure shows concise warning, no automatic setting retry or health claim');
 await page.setViewportSize({width:360,height:800});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));assert((await panel.boundingBox()).height<130);await panel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'sleep-auto-switch-360.png'),fullPage:true});cases.push('360px handheld layout: switch stays below 130px, no horizontal overflow');
 await page.evaluate(()=>{window.__fixture.fail='';window.__remount()});await settle();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'waiting',generation:9,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('正在后台'));assert.equal(await count('sleepRecovery.inspect')+await count('sleepRecovery.repair'),0);cases.push('remount does not duplicate native action; automation remains independent of page presence');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'idle',generation:9,healthVerified:false}})));await settle();await panel.screenshot({path:path.join(out,'sleep-auto-switch-cropped.png')});
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'recorded',scope:'steam',generation:9,steamRecovery:{status:'current',associationVerified:true},healthVerified:false}})));await settle();assert((await panel.innerText()).includes('Steam 原游戏关联已核对'));assert((await panel.innerText()).includes('手柄输入尚未确认'));cases.push('Steam-current result is distinct from game-input verification and independent of device-owner state');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'recorded',scope:'steam',generation:10,steamRecovery:{status:'current',associationVerified:true},steamInputRecovery:{status:'context-current',contextMatched:true,gameInputVerified:false},healthVerified:false}})));await settle();assert((await panel.innerText()).includes('实际游戏内手柄操作仍待实测确认'));assert(!(await panel.innerText()).includes('修复成功'));cases.push('native input-context readback never substitutes for actual game button/axis acceptance');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'blocked',scope:'steam',generation:10,steamRecovery:{status:'current',associationVerified:true},steamInputRecovery:{status:'stale-context',contextMatched:false,gameInputVerified:false},healthVerified:false}})));await settle();assert((await panel.innerText()).includes('游戏关联保留，但输入恢复未确认'));assert((await panel.innerText()).includes('后台日志'));cases.push('current library association plus failed input recovery is displayed as input failure, not association loss or success');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.recovery-auto',{detail:{ok:true,enabled:true,phase:'game-wait',scope:'steam',generation:11,healthVerified:false}})));await settle();assert((await panel.innerText()).includes('等待原游戏睡眠暂停释放'));assert.equal(await panel.locator('button').count(),1);assert.equal(await panel.locator('input,select,textarea,details').count(),0);cases.push('sleep-lease wait remains one short automatic status, with no manual unlock form or device readiness gate');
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
 cases.push('late old recovery status cannot preempt current readback or present obsolete settings');
 await page.evaluate(()=>window.__fixture.hold='sleepRecovery.autoSet');await sw.click();await settle();
 assert.equal(await count('sleepRecovery.autoSet'),preWakeWrites+1);
 await publishPower('suspended',4);await publishPower('ready',4);await settle();
 assert(await sw.isDisabled());assert.equal(await count('sleepRecovery.autoGet'),preSaveReads);
 await page.evaluate(()=>{window.__fixture.hold='';window.__fixture.release()});await settle();
 assert(!(await sw.isDisabled()));assert(!(await sw.evaluate(e=>e.classList.contains('on'))));
 assert.equal(await count('sleepRecovery.autoGet'),preSaveReads+1);assert.equal(await count('sleepRecovery.autoSet'),preWakeWrites+1);
 cases.push('wake during a submitted save waits for its original reply, then reads current status without replaying the write');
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
 const cleanPage=await browser.newPage({viewport:{width:650,height:1050}});cleanPage.on('pageerror',e=>errors.push(String(e)));
 await cleanPage.goto(`http://127.0.0.1:${server.address().port}`);await cleanPage.waitForTimeout(100);
 const cleanSwitch=cleanPage.locator('.sleep-recovery-auto').getByRole('switch',{name:'睡眠唤醒 Steam 自动修复',exact:true});assert(await cleanSwitch.evaluate(e=>e.classList.contains('on')));
 assert.equal(await cleanPage.evaluate(()=>window.__fixture.calls.filter(x=>x.cmd==='sleepRecovery.autoSet'||x.cmd==='sleepRecovery.inspect'||x.cmd==='sleepRecovery.repair').length),0);cases.push('fresh profile defaults automatic Steam recovery on, but mounting does not inspect/repair/apply Steam');
 await cleanSwitch.click();await cleanPage.waitForTimeout(100);assert(!(await cleanSwitch.evaluate(e=>e.classList.contains('on'))));
 await cleanPage.reload();await cleanPage.waitForTimeout(100);assert(!(await cleanPage.locator('.sleep-recovery-auto').getByRole('switch',{name:'睡眠唤醒 Steam 自动修复',exact:true}).evaluate(e=>e.classList.contains('on'))));cases.push('explicit opt-out stays off after reload rather than being forced on again');
 await cleanPage.close();
 assert.deepEqual(errors,[]);const result={suite:'automatic sleep recovery single switch, real Vue page + native mocked',passed:cases.length,cases,hardwareOperations:0,liveSteamOperations:0};fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
