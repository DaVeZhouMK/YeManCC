// Real SleepGuardView/Toggle + real wakePassword API; all OS writes are isolated mocks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild');
const {parse,compileScript,compileStyle}=req('vue/compiler-sfc');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_sleep-wake-password-selftest.cjs'))('playwright');
const out=process.env.YMCC_WAKE_PASSWORD_BROWSER_OUT||path.resolve(root,'../../Build/Validation/sleep-wake-password-20261007/browser');
fs.mkdirSync(out,{recursive:true});
const cases=[],screenshots=[],errors=[],styles=[];
const staticWakeIdentityOnly=process.argv.includes('--static-wake-identity-only');
const staticWakeOnly=staticWakeIdentityOnly||process.argv.includes('--static-wake-only');
const keyFeedbackOnly=process.argv.includes('--key-feedback-only');
const fullHibernateRepairOnly=process.argv.includes('--full-hibernate-repair-only');
const hibernateSizeScopeOnly=process.argv.includes('--hibernate-size-scope-only');
const pagePath=path.join(root,'src/views/SleepGuardView.vue');
const pageSource=fs.readFileSync(process.env.YMCC_SLEEP_PAGE_SOURCE||pagePath,'utf8');
const native=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8');
const domain=fs.readFileSync(path.join(root,'native/sleep_wake_password.h'),'utf8');
assert(!pageSource.includes('wakePassword.get('));
assert(!native.includes('ipc_on("power.wakePassword.get"'));
assert.equal((native.match(/sleep_wake_password::apply\(/g)||[]).length,1);
assert(!domain.includes('SCHEME_CURRENT')||domain.indexOf('SCHEME_CURRENT')<domain.indexOf('namespace'));
for(const planToken of ['WIN_BAL','GUID_BALANCED_POWER_SCHEME','381b4222'])assert(!domain.includes(planToken));
assert(native.includes('{"wakePasswordEnabled", currentSleep.value("wakePasswordEnabled", false)}'));
cases.push('Source contract: only one user-action setter, no system-read getter or automatic wake-password path; unrelated sleep saves preserve preference');

const bridgeSource=fs.readFileSync(path.join(root,'src/bridge/yeman.ts'),'utf8');
const timeoutConverter=bridgeSource.slice(bridgeSource.indexOf('function timeoutSecondsToMinutes('),bridgeSource.indexOf('/** 读取固定野蛮电源方案中的 Windows 11 屏幕/睡眠/休眠超时'));
assert(timeoutConverter.startsWith('function timeoutSecondsToMinutes('));
const staticWakeBridge=bridgeSource.slice(bridgeSource.indexOf('export interface StaticWakeOperation'),bridgeSource.indexOf('export interface SleepPowerPlanOptimizationResult'));
assert(staticWakeBridge.includes('checkedStaticWakeStatus'));
const autoScanBridge=bridgeSource.slice(bridgeSource.indexOf('export async function getStaticWakeAutoScanEnabled'),bridgeSource.indexOf('async function readPlanPowerIndex('));
assert(autoScanBridge.includes('staticWakeAutoScanEnabled'));
const mocks={
  'feedback-power':`export const getSharedPowerLifecycle=()=>({phase:'ready',hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:4});export const sharedPowerWriteScope=s=>[s.generation,s.suspendSerial,s.observedNotificationSequence];`,
  '@/bridge/sleepRecovery':`export const getAutomaticSleepRecovery=async()=>({ok:true,enabled:false,phase:'idle',generation:0,healthVerified:false});export const setAutomaticSleepRecovery=async()=>{throw Error('unexpected automatic preference write')};`,
  '@/bridge/yeman':`
    import {invoke} from '@/bridge/ipc';
    import {captureSharedPowerPublicationPermit,getSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,sharedPowerWriteScope} from '@/bridge/powerLifecycleState';
    ${staticWakeBridge}
    ${autoScanBridge}
    ${timeoutConverter}
    async function readSettingsSection(){return {...window.__fixture.sleepSettings};}
    function getSettingsRecoveryState(){return {status:'ready',persisted:true};}
    async function saveSettingsSection(section,patch,generation,options,check,wire){
      const f=window.__fixture;if(f.staticSaveFail)throw Error('fixture preference save failed');
      check?.();Object.assign(f.sleepSettings,patch);
      f.staticPreferenceWrites.push(patch.staticWakeAutoScanEnabled);
      (f.sleepPreferenceWires??=[]).push({patch,wire});
      if(f.holdSleepPreferenceAck){f.holdSleepPreferenceAck=false;await new Promise(resolve=>f.releaseSleepPreferenceAck=resolve);}
    }
    export const PW={YEMAN:'1cb8b882-a900-4b9f-9bac-99d151e64441'};
    export async function sleepGuardGet(){window.__fixture.guardReads++;return {...window.__fixture.guard,wakePasswordEnabled:window.__fixture.preference};}
    export async function sleepGuardSet(on){window.__fixture.guardWrites.push({enabled:on});window.__fixture.guard.enabled=on;}
    export async function sleepGuardSetConfig(patch){window.__fixture.guardWrites.push(patch);Object.assign(window.__fixture.guard,patch);}
    export const getPowerBtnIdx=async isAc=>window.__fixture.buttonIndices?.[isAc?'ac':'dc']??2;
    export const setPowerBtnIdx=async()=>{(window.__fixture.buttonMutations??=[]).push('index');};
    export const getActiveScheme=async()=>{
      const f=window.__fixture;
      const scheme=f.buttonPlanReads?.shift()??PW.YEMAN;
      if(f.holdButtonPlanRead){f.holdButtonPlanRead=false;await new Promise(resolve=>f.releaseButtonPlanRead=resolve);}
      return scheme;
    };
    export const reactivateCurrentScheme=async()=>{const f=window.__fixture;(f.buttonMutations??=[]).push('activate');if(f.activationFails)throw Error('fixture activation failed');if(f.timeoutAfterActivation!==undefined){f.dcSleepSeconds=f.timeoutAfterActivation;delete f.timeoutAfterActivation;}};
    export const captureSleepPowerWrite=()=>({powerAdmission:{expectedPowerGeneration:1,expectedPowerNotificationSequence:1}});
    export const assertPowerButtonPolicy=async()=>{};
    export const assertPowerButtonBattery=async()=>{if(window.__fixture.buttonBatteryConfirmed===false)throw Error('fixture battery not confirmed');};
    export const readSleepTimeoutPolicyConflict=async()=>window.__fixture.timeoutPolicyConflict??null;
    export const readHibernateState=async()=>{const f=window.__fixture;if(f.holdHibernateState){f.holdHibernateState=false;await new Promise(resolve=>f.releaseHibernateState=resolve);}return {enabledKnown:f.hibernateEnabled!==null,enabled:f.hibernateEnabled,supportedKnown:f.hibernateSupport!==null,supported:f.hibernateSupport!==false,fullS4Available:f.fullS4Available,modernStandbySupported:f.modernStandbySupported,traditionalS3Supported:f.traditionalS3Supported};},setHibernateSize=async()=>{window.__fixture.hibernateSizeWrites++;},readTotalMemoryGB=async()=>16;
    export async function readHibernateSize(){const f=window.__fixture;const size=f.hibernateSize;f.hibernateSizeReads++;if(f.holdHibernateSize){f.holdHibernateSize=false;await new Promise(resolve=>f.releaseHibernateSize=resolve);}return size;}
    export async function setHibernate(enabled){const f=window.__fixture;f.hibernateWrites++;if(f.hibernateHold)await new Promise(resolve=>f.releaseHibernate=resolve);if(f.hibernateReject)throw Error('blocked in fixture');f.hibernateEnabled=enabled;f.fullS4Available=enabled;return {exitCode:0};}
    export const readSleepTimeouts=async()=>{const f=window.__fixture;f.timeoutReads=(f.timeoutReads||0)+1;return {acScreen:0,dcScreen:0,acSleep:timeoutSecondsToMinutes(f.acSleepSeconds??0),dcSleep:timeoutSecondsToMinutes(f.dcSleepSeconds===undefined?0:f.dcSleepSeconds),acHibernate:timeoutSecondsToMinutes(f.acHibernateSeconds??0),dcHibernate:0};};
    export const setSleepTimeout=async(field,ac,minutes)=>{const f=window.__fixture;(f.timeoutWrites??=[]).push({field,ac,minutes});if(f.timeoutSavedApplyFails){f.dcSleepSeconds=minutes*60;throw Object.assign(Error('fixture saved but not applied'),{sleepTimeoutApplyUnconfirmed:true});}return {saved:true,applied:true};};
  `,
  '@/bridge/ipc':`
    export const isNativeRuntime=true;
    export function emitNativeEvent(event,data){if(event==='keyFeedback.sound')window.__fixture.feedback.push({event,data});}
    export function on(event,handler){const listener=e=>handler(e.detail);window.addEventListener('ipc:'+event,listener);return ()=>window.removeEventListener('ipc:'+event,listener);}

    export async function invoke(method,args,options){
      const f=window.__fixture;
      if(method==='power.lifecycle'){f.sharedPowerReads=(f.sharedPowerReads||0)+1;return f.sharedPower;}
      if(method.startsWith('sleep.staticWake.')){
        f.staticCalls.push({method,args});
        if(method==='sleep.staticWake.get'){
          if(args.requestId&&f.staticReceiptReadBlocked){f.staticReceiptReadFailures=(f.staticReceiptReadFailures||0)+1;throw Error('fixture receipt read failed');}
          const status={...f.staticStatus,...(args.requestId?{operation:f.staticOverride||f.staticOperations[args.requestId]||{requestId:args.requestId,action:'',state:'unknown'}}:{})};
          if(args.requestId&&f.staticHoldNextReceipt){
            f.staticHoldNextReceipt=false;
            f.staticHeldReceiptSignal=options?.signal;
            if(await new Promise(resolve=>f.staticReleaseReceipt=resolve))throw Error('fixture held receipt read failed');
          }
          return status;
        }
        const action=method.endsWith('.scan')?'scan':'restore',requestId=args.requestId;
        if(f.staticDropBeforeNative){f.staticLastId=requestId;throw Error('fixture request did not reach Native');}
        f.staticOperations[requestId]={requestId,action,state:'running'};f.staticLastId=requestId;
        if(f.staticTimeout)throw Error('fixture local timeout, native still running');
        if(f.staticHold)await new Promise(resolve=>f.staticRelease=resolve);
        const op=f.staticOperations[requestId]={requestId,action,state:'completed',ok:!f.staticFail};
        f.staticStatus={...f.staticStatus,enabled:action==='scan',phase:action==='scan'?'applied':'idle',lastScanEpoch:1};
        if(f.staticEmitBeforeAck)window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated',{detail:f.staticStatus}));
        return {ok:op.ok,status:{...f.staticStatus,...(f.staticFail?{failed:1,lastError:'static-wake-operation-busy'}:{}),operation:f.staticAckOverride||op}};
      }
      f.invokes.push({method,args});
      if(method!=='power.wakePassword.set')throw Error('unexpected extra native IPC: '+method);
      if(f.hold)await new Promise(resolve=>f.release=resolve);
      if(f.throwSet)throw Error('power writes blocked during suspend');
      if(f.failure){const bad=f.failure;f.failure=null;return bad;}
      f.ac=f.dc=Number(args.enabled);f.preference=args.enabled;
      sessionStorage.setItem('wake-password-preference',JSON.stringify(f.preference));
      return {ok:true,known:true,enabled:args.enabled,mixed:false,ac:f.ac,dc:f.dc,win32Error:0,rollbackOk:true,reactivationError:f.reactivationError,preferenceSaved:!f.failPreferenceSave};
    }
  `,
};
const bundle=await build({
  stdin:{resolveDir:root,loader:'ts',contents:`
    import {createApp,ref} from 'vue';import Page from './src/views/SleepGuardView.vue';
    import {bindKeyFeedbackDocument,withKeyFeedbackInputPower} from '@/bridge/keyFeedback';
    import {onSharedPowerLifecycle} from '@/bridge/powerLifecycleState';
    const preference=JSON.parse(sessionStorage.getItem('wake-password-preference')||'false');
    window.__fixture={preference,ac:Number(preference),dc:Number(preference),invokes:[],guardWrites:[],guardReads:0,guard:{enabled:true,mode:'custom',suspended:0,pauseGameOnSleep:true,retryOnEntryFailure:true,retryOnNonUserWake:true,steamOverlayOffFix:true,joyXoffAutoClose:true}};
    Object.assign(window.__fixture,{hibernateEnabled:true,hibernateWrites:0,hibernateSize:50,hibernateSizeReads:0,hibernateSizeWrites:0,feedback:[]});
    if(${hibernateSizeScopeOnly})window.__fixture.fullS4Available=true;
    if(${fullHibernateRepairOnly})window.__fixture.fullS4Available=false;
    if(${keyFeedbackOnly})bindKeyFeedbackDocument('sleep-fixture',{sound:true,volume:100,vibration:false,intensity:1});
    Object.assign(window.__fixture,{staticEnabled:true,sleepSettings:{sleepPowerPlanOptimizationEnabled:true,staticWakeAutoScanEnabled:true},staticCalls:[],staticPreferenceWrites:[],staticOperations:{},staticStatus:{enabled:true,phase:'idle',lastScanEpoch:0,devices:0,software:0,timers:0,protectedDevices:0,failed:0,restorePending:0,diagnosticSourceReady:true,lastError:''}});
    window.__fixture.sharedPower={phase:'ready',generation:3,known:true,hardwareWritesAllowed:true,inputReady:true,suspendSerial:2,observedNotificationSequence:4,publicationRevision:4};
    if(new URLSearchParams(location.search).has('initialPowerPending'))window.__fixture.sharedPower.hardwareWritesAllowed=false;
    window.__hibernateGamepadBack=()=>{const p=window.__fixture.sharedPower;let handled=false;withKeyFeedbackInputPower([p.generation,p.suspendSerial,p.observedNotificationSequence],undefined,()=>{handled=!window.dispatchEvent(new Event('ipc:gamepad-back',{cancelable:true}));});return handled;};
    if(${staticWakeOnly})onSharedPowerLifecycle(()=>{});
    window.__publishStaticPower=patch=>{const f=window.__fixture;f.sharedPower={...f.sharedPower,...patch,publicationRevision:f.sharedPower.publicationRevision+1,observedNotificationSequence:f.sharedPower.observedNotificationSequence+1};window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));};
    window.__completeStatic=(requestId,ok=true,emit=true)=>{const f=window.__fixture,op=f.staticOperations[requestId];f.staticOperations[requestId]={...op,state:'completed',ok};f.staticStatus={...f.staticStatus,phase:op.action==='scan'?'applied':'idle',enabled:op.action==='scan',lastScanEpoch:1};if(emit)window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated',{detail:f.staticStatus}));};
    const refreshKey=ref(0);window.__refresh=()=>refreshKey.value++;
    let app;window.__mount=()=>{app=createApp(Page);app.provide('globalRefreshKey',refreshKey);app.mount('#app')};window.__remount=()=>{app.unmount();window.__mount()};window.__mount();
  `},bundle:true,write:false,format:'iife',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl'},alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'sleep-wake-password-fixture',setup(b){
    b.onResolve({filter:/.*/},args=>{
      if(args.path==='./powerLifecycleState'&&args.importer.endsWith('keyFeedback.ts'))return {path:'feedback-power',namespace:'fixture'};
      if(args.path==='./ipc'&&(args.importer.endsWith('api.ts')||args.importer.endsWith('sleepRecovery.ts')||args.importer.endsWith('keyFeedback.ts')||args.importer.endsWith('powerLifecycleState.ts')))return {path:'@/bridge/ipc',namespace:'fixture'};
      return args.path in mocks?{path:args.path,namespace:'fixture'}:null;
    });
    b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
    b.onLoad({filter:/\.vue$/},args=>{
      const {descriptor,errors}=parse(args.path===pagePath?pageSource:fs.readFileSync(args.path,'utf8'),{filename:args.path});assert.deepEqual(errors,[]);
      const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8);
      const compiled=compileScript(descriptor,{id,inlineTemplate:true});
      for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.deepEqual(css.errors,[]);styles.push(css.code);}
      return {contents:compiled.content.replace('export default','const _component =')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)};
    });
  }}],
});
const js=bundle.outputFiles[0].text;
const css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n');
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>睡眠唤醒密码验证</title><style>'+css+'\nbody{margin:0;background:var(--bg-solid);color:var(--text);font-family:"Microsoft YaHei",system-ui}#app{max-width:620px;margin:auto;padding:16px}</style><main id="app"></main><script src="/fixture.js"></script></html>';
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');response.end(request.url==='/fixture.js'?js:html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const page=await browser.newPage({viewport:{width:680,height:960}});page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(staticWakeOnly||keyFeedbackOnly||fullHibernateRepairOnly||hibernateSizeScopeOnly?5000:30000);
  await page.goto('http://127.0.0.1:'+server.address().port);
  if(hibernateSizeScopeOnly){
    const entryRetry=page.getByRole('switch',{name:'入睡失败重试',exact:true});
    const nonUserRetry=page.getByRole('switch',{name:'非手动唤醒重睡',exact:true});
    const entryHint=page.getByRole('status',{name:'入睡失败重试适用性'});
    await page.evaluate(()=>{const f=window.__fixture;f.guard.retryOnEntryFailure=false;f.modernStandbySupported=true;window.__refresh();});
    await entryRetry.and(page.locator('[aria-checked="false"]:enabled')).waitFor();
    await page.evaluate(()=>{window.__fixture.holdHibernateState=true;window.__refresh();});
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    assert(await entryRetry.isDisabled(),'A held refresh must not reuse the previously confirmed S0 capability');
    assert(await nonUserRetry.isEnabled(),'A saved S0 repair can still be disabled while capability is being refreshed');
    assert.match(await entryHint.innerText(),/待确认/);
    await page.evaluate(()=>{const f=window.__fixture;f.modernStandbySupported=false;f.traditionalS3Supported=true;f.releaseHibernateState();delete f.releaseHibernateState;});
    await entryHint.filter({hasText:'不适用于 S3 睡眠或 S4 休眠'}).waitFor();
    assert(await entryRetry.isDisabled());
    await page.evaluate(()=>{window.__fixture.modernStandbySupported=null;window.__refresh();});
    await entryHint.filter({hasText:'尚未确认 S0'}).waitFor();
    assert(await entryRetry.isDisabled());
    await page.evaluate(()=>{window.__fixture.modernStandbySupported=true;window.__refresh();});
    await entryRetry.and(page.locator('button:enabled')).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__fixture.guardWrites),[]);
    cases.push('S0 repair admission distinguishes a pending, unsupported, unknown and fresh capability without writing a preference');
    await page.evaluate(()=>{
      const f=window.__fixture;f.hibernateEnabled=null;f.fullS4Available=null;f.holdHibernateState=true;
      window.__publishStaticPower({suspendSerial:f.sharedPower.suspendSerial+1});
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    assert(await entryRetry.isDisabled(),'A new power scope must retire the previous S0 receipt');
    await page.evaluate(()=>{const f=window.__fixture;f.releaseHibernateState();delete f.releaseHibernateState;});
    await entryRetry.and(page.locator('button:enabled')).waitFor();
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    assert(await page.getByRole('switch',{name:'系统休眠开关',exact:true}).isDisabled(),'S0 support cannot settle the unknown S4 switch');
    await page.evaluate(()=>{const f=window.__fixture;f.hibernateEnabled=true;f.fullS4Available=true;window.__refresh();});
    cases.push('A fresh scoped S0 receipt is usable even when S4 switch recovery still needs readback');
    await page.getByText('预计占用 8.0 GB',{exact:true}).waitFor();
    const s4Size=page.getByRole('slider',{name:'休眠文件大小',exact:true});
    assert(await s4Size.isEnabled());
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.acHibernateSeconds=25;f.holdHibernateState=true;window.__refresh();
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    assert(await s4Size.isDisabled(),'S4 size must not remain editable during capability readback');
    await page.getByRole('button',{name:'空闲超时',exact:true}).click();
    const pendingTimeout=page.getByRole('button',{name:'已接通电源：进入休眠超时',exact:true});
    await pendingTimeout.click();
    const pendingOptions=page.locator('[id="'+await pendingTimeout.getAttribute('aria-controls')+'"]');
    assert.equal(await pendingOptions.getByRole('option',{name:'1 分钟',exact:true}).getAttribute('aria-disabled'),'true');
    assert.equal(await pendingOptions.getByRole('option',{name:'从不',exact:true}).getAttribute('aria-disabled'),null);
    await page.evaluate(()=>window.__fixture.releaseHibernateState());
    await pendingOptions.getByRole('option',{name:'1 分钟',exact:true}).and(page.locator(':not([aria-disabled="true"])')).waitFor();
    await pendingTimeout.click();
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    assert(await s4Size.isEnabled());
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateSizeWrites,window.__fixture.timeoutWrites?.length??0]),[0,0]);
    cases.push('Pending S4 capability permits only clearing a saved timeout and blocks size edits; positive readback reopens both without writes');
    await page.evaluate(()=>{const f=window.__fixture;f.holdHibernateSize=true;window.__refresh();});
    await page.waitForFunction(()=>!!window.__fixture.releaseHibernateSize);
    await page.evaluate(()=>{window.__fixture.hibernateSize=null;window.__publishStaticPower({generation:4,suspendSerial:3});});
    await page.getByText('预计占用 8.0 GB',{exact:true}).waitFor({state:'hidden',timeout:1500});
    await page.getByRole('button',{name:'重新读取休眠文件大小'}).waitFor();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='重新读取休眠文件大小'&&!button.disabled));
    await page.evaluate(()=>{window.__fixture.hibernateSize=75;window.__refresh();});
    await page.getByText('预计占用 12.0 GB',{exact:true}).waitFor();
    await page.evaluate(async()=>{window.__fixture.releaseHibernateSize();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
    assert(await page.getByText('预计占用 12.0 GB',{exact:true}).isVisible());
    assert.equal(await page.getByRole('button',{name:'重新读取休眠文件大小'}).count(),0);
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.hibernateSizeWrites]),[0,0]);
    assert.deepEqual(errors,[]);
    cases.push('A new power scope retires old S4 size; unavailable read remains retryable and whole-page refresh reads the current size without a write');
    const acMenu=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
    const dcMenu=page.getByRole('button',{name:'电池时电源按钮操作',exact:true});
    const rereadButtons=page.getByRole('button',{name:'重新读取电源键设置',exact:true});
    await page.setViewportSize({width:360,height:960});
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.buttonPlanReads=['1cb8b882-a900-4b9f-9bac-99d151e64441','381b4222-f694-41f0-9685-ff5bb260df2e'];
      f.holdButtonPlanRead=true;
    });
    await rereadButtons.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseButtonPlanRead==='function');
    assert(await rereadButtons.isDisabled());
    assert(await acMenu.isDisabled());
    assert(await dcMenu.isDisabled());
    await page.evaluate(()=>window.__fixture.releaseButtonPlanRead());
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='重新读取电源键设置'&&!b.disabled));
    assert(await acMenu.isDisabled());
    assert(await dcMenu.isDisabled());
    await page.evaluate(()=>{window.__fixture.buttonIndices={ac:0,dc:3};});
    await rereadButtons.click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="插电时电源按钮操作"]')?.textContent.includes('睡眠'));
    assert.match(await dcMenu.innerText(),/关闭屏幕/);
    await page.evaluate(()=>window.__publishStaticPower({phase:'suspended',generation:5,hardwareWritesAllowed:false,inputReady:false}));
    assert(await rereadButtons.isDisabled());
    assert(await acMenu.isDisabled());
    assert(await dcMenu.isDisabled());
    await page.evaluate(()=>window.__publishStaticPower({phase:'ready',generation:5,hardwareWritesAllowed:true,inputReady:true}));
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='重新读取电源键设置'&&!b.disabled));
    const buttonBox=await rereadButtons.boundingBox();
    assert(buttonBox&&buttonBox.x>=0&&buttonBox.x+buttonBox.width<=360);
    await page.setViewportSize({width:680,height:960});
    assert.deepEqual(await page.evaluate(()=>window.__fixture.buttonMutations??[]),[]);
    cases.push('A changed plan keeps both button values unconfirmed; explicit readback recovers both values without an index or plan write');
    const assertS4Choice=async(menu,disabled)=>{
      await menu.click();
      const menuId=await menu.getAttribute('aria-controls');
      assert(menuId);
      const list=page.locator('[id="'+menuId+'"]');
      assert.equal(await list.getByRole('option',{name:'休眠',exact:true}).getAttribute('aria-disabled'),disabled?'true':null);
      assert.equal(await list.getByRole('option',{name:'睡眠',exact:true}).getAttribute('aria-disabled'),null);
      await menu.click();await list.waitFor({state:'hidden'});
    };
    const s4Status=page.getByRole('status',{name:'完整 S4 休眠状态'});
    await page.evaluate(()=>{window.__fixture.hibernateSupport=null;window.__refresh();});
    await page.waitForFunction(()=>document.querySelector('[aria-label="完整 S4 休眠状态"]').textContent.includes('S4 支持情况未知'));
    for(const menu of [acMenu,dcMenu])await assertS4Choice(menu,true);
    const reread=page.getByRole('button',{name:'重新读取休眠状态',exact:true});
    await page.evaluate(()=>{window.__fixture.hibernateSupport=false;});
    await reread.click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="完整 S4 休眠状态"]').textContent.includes('此设备不支持 S4 休眠'));
    assert.equal(await reread.count(),0);
    for(const menu of [acMenu,dcMenu])await assertS4Choice(menu,true);
    await page.evaluate(()=>{window.__fixture.hibernateSupport=true;window.__refresh();});
    await page.waitForFunction(()=>document.querySelector('[aria-label="完整 S4 休眠状态"]').textContent.includes('完整 S4 休眠可用'));
    assert.match(await s4Status.innerText(),/完整 S4 休眠可用/);
    for(const menu of [acMenu,dcMenu])await assertS4Choice(menu,false);
    await page.evaluate(()=>{window.__fixture.fullS4Available=null;window.__refresh();});
    await s4Status.filter({hasText:'完整休眠文件状态未知'}).waitFor();
    for(const menu of [acMenu,dcMenu])await assertS4Choice(menu,true);
    await page.evaluate(()=>{window.__fixture.fullS4Available=false;window.__refresh();});
    await s4Status.filter({hasText:'当前没有可用的完整休眠文件'}).waitFor();
    for(const menu of [acMenu,dcMenu])await assertS4Choice(menu,true);
    await page.evaluate(()=>{window.__fixture.hibernateEnabled=false;window.__refresh();});
    await s4Status.filter({hasText:'系统休眠已关闭'}).waitFor();
    for(const menu of [acMenu,dcMenu])await assertS4Choice(menu,false);
    await page.evaluate(()=>{window.__fixture.hibernateEnabled=true;window.__refresh();});
    await s4Status.filter({hasText:'当前没有可用的完整休眠文件'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.hibernateSizeWrites]),[0,0]);
    cases.push('AC/DC S4 choices distinguish off, unknown, incomplete and available S4 without writes');
    await page.setViewportSize({width:360,height:960});
    await page.evaluate(()=>{const f=window.__fixture;f.fullS4Available=false;f.acSleepSeconds=15;f.acHibernateSeconds=25;window.__refresh();});
    await page.getByRole('button',{name:'空闲超时',exact:true}).click();
    const sleepTimeout=page.getByRole('button',{name:'已接通电源：进入睡眠超时',exact:true});
    const hibernateTimeout=page.getByRole('button',{name:'已接通电源：进入休眠超时',exact:true});
    assert.equal(await sleepTimeout.innerText(),'15 秒');
    assert.equal(await hibernateTimeout.innerText(),'25 秒');
    assert.deepEqual(await page.evaluate(()=>window.__fixture.timeoutWrites??[]),[]);
    await hibernateTimeout.click();
    const timeoutList=page.locator('[id="'+await hibernateTimeout.getAttribute('aria-controls')+'"]');
    assert.equal(await timeoutList.getByRole('option',{name:'1 分钟',exact:true}).getAttribute('aria-disabled'),'true');
    const neverOption=timeoutList.getByRole('option',{name:'从不',exact:true});
    await page.waitForFunction(id=>{
      const menu=document.getElementById(id);
      const option=menu?.querySelector('[data-dd-index="0"]');
      if(!menu||!option||getComputedStyle(menu).position!=='fixed')return false;
      const rect=menu.getBoundingClientRect(),target=option.getBoundingClientRect();
      return rect.left>=0&&rect.top>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight&&
        option.contains(document.elementFromPoint(target.x+target.width/2,target.y+target.height/2));
    },await timeoutList.getAttribute('id'));
    await page.screenshot({path:path.join(out,'timeout-menu-360.png'),animations:'disabled'});
    await neverOption.click();
    await page.waitForFunction(()=>window.__fixture.timeoutWrites?.length===1);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.timeoutWrites),[{field:'hibernate',ac:true,minutes:0}]);
    assert.equal(await hibernateTimeout.innerText(),'从不');
    cases.push('At 360px with real popup positioning, existing seconds remain exact and clearing unavailable S4 requires an explicit zero choice');
    const dcSleepTimeout=page.getByRole('button',{name:'使用电池：进入睡眠超时',exact:true});
    const retryTimeout=page.getByRole('button',{name:'重新读取超时设置'});
    await page.evaluate(()=>{window.__fixture.dcSleepSeconds=null;window.__refresh();});
    await page.getByText('部分超时设置尚未确认。',{exact:true}).waitFor();
    assert.equal(await dcSleepTimeout.innerText(),'待确认');
    assert(await dcSleepTimeout.isDisabled());
    assert.equal(await sleepTimeout.innerText(),'15 秒');
    assert(await sleepTimeout.isEnabled());
    const partialReads=await page.evaluate(()=>window.__fixture.timeoutReads);
    await retryTimeout.click();
    await page.getByText('部分超时设置尚未确认。',{exact:true}).waitFor();
    assert(await dcSleepTimeout.isDisabled());
    await page.evaluate(()=>{window.__fixture.dcSleepSeconds=60;});
    await retryTimeout.click();
    await retryTimeout.waitFor({state:'hidden'});
    assert.equal(await dcSleepTimeout.innerText(),'1 分钟');
    assert(await dcSleepTimeout.isEnabled());
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutReads,window.__fixture.timeoutWrites.length]),[partialReads+2,1]);
    cases.push('Partial read leaves only the unknown index disabled and manually retryable without power writes');
    await page.evaluate(()=>{window.__fixture.timeoutSavedApplyFails=true;window.__fixture.activationFails=true;});
    await dcSleepTimeout.click();
    const dcTimeoutList=page.locator('[id="'+await dcSleepTimeout.getAttribute('aria-controls')+'"]');
    await dcTimeoutList.getByRole('option',{name:'3 分钟',exact:true}).click();
    const retryApply=page.getByRole('button',{name:'重新应用空闲超时设置'});
    await retryApply.waitFor();
    assert.equal(await dcSleepTimeout.innerText(),'3 分钟');
    const beforeRetry=await page.evaluate(()=>window.__fixture.buttonMutations?.length??0);
    await retryApply.click();
    await page.getByText('未能确认应用空闲超时设置。',{exact:true}).waitFor();
    assert(await retryApply.isVisible());
    await page.evaluate(()=>{window.__fixture.activationFails=false;window.__fixture.timeoutAfterActivation=300;});
    await retryApply.click();
    await page.getByText('空闲超时在刷新期间发生变化，尚未确认应用。',{exact:true}).waitFor();
    assert(await retryApply.isVisible());
    assert.equal(await dcSleepTimeout.innerText(),'5 分钟');
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),[2,beforeRetry+2]);
    cases.push('An external timeout change during manual activation stays visible and unconfirmed without rewriting the index');
    await page.evaluate(()=>{window.__fixture.timeoutPolicyConflict='系统策略已将使用电池时的睡眠超时设为 0 秒，尚未确认应用。';});
    await retryApply.click();
    await page.getByText('系统策略已将使用电池时的睡眠超时设为 0 秒，尚未确认应用。',{exact:true}).waitFor();
    assert(await retryApply.isVisible());
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),[2,beforeRetry+2]);
    cases.push('A conflicting policy leaves manual activation unconfirmed and makes no plan or index write');
    await page.evaluate(()=>{delete window.__fixture.timeoutPolicyConflict;});
    await retryApply.click();
    await retryApply.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),[2,beforeRetry+3]);
    cases.push('A saved timeout survives failed activation and explicit retry only refreshes the current plan');
    await page.setViewportSize({width:680,height:960});
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.fullS4Available=true;
      f.hibernateSize=60;
      f.holdHibernateSize=true;
      delete f.releaseHibernateSize;
      window.__publishStaticPower({generation:5,suspendSerial:4});
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateSize==='function');
    const toggle=page.getByRole('switch',{name:'系统休眠开关',exact:true});
    await toggle.click();
    const confirm=page.getByRole('alertdialog',{name:'关闭系统休眠确认'});
    await page.evaluate(()=>{window.__fixture.hibernateSize=75;});
    await confirm.getByRole('button',{name:'确认关闭',exact:true}).click();
    await confirm.waitFor({state:'detached'});
    const beforeLateRead=await page.evaluate(()=>window.__fixture.hibernateSizeReads);
    await page.evaluate(async()=>{
      window.__fixture.releaseHibernateSize();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    assert.match(await toggle.locator('xpath=ancestor::*[contains(@class,"toggle-row")]').locator('.toggle-desc').innerText(),/休眠已关闭/);
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateSizeReads),beforeLateRead+1);
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.hibernateSizeWrites]),[1,0]);
    assert.deepEqual(errors,[]);
    cases.push('Closing S4 retires an in-flight size receipt in the same power scope and reads the post-write value without an extra write');
    const report={suite:'hibernate-size-scope-browser',pass:true,cases,realWindowsWrites:0,pageSha256:createHash('sha256').update(pageSource).digest('hex')};
    fs.writeFileSync(path.join(out,'hibernate-size-scope-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  } else if(fullHibernateRepairOnly){
    await page.setViewportSize({width:360,height:800});
    const nonManual=page.getByRole('switch',{name:'非手动唤醒重睡',exact:true});
    await nonManual.waitFor();
    const nonManualRow=nonManual.locator('xpath=ancestor::*[contains(@class,"toggle-row")]');
    assert.match(await nonManualRow.locator('.toggle-desc').innerText(),/电源键发起睡眠后.*Windows 报告非手动唤醒.*插拔电源本身不会触发重睡/);
    await nonManual.scrollIntoViewIfNeeded();
    assert(await nonManualRow.locator('.toggle-desc').evaluate(el=>getComputedStyle(el).whiteSpace==='normal'&&el.scrollWidth<=el.clientWidth&&el.clientHeight>parseFloat(getComputedStyle(el).lineHeight)));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await page.screenshot({path:path.join(out,'sleep-protection-boundary-360.png'),fullPage:true});
    await page.getByRole('button',{name:'空闲超时',exact:true}).click();
    await page.getByText('由 Windows 按空闲时间执行，不会替代电源键发起的睡眠补救。',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.guardWrites.length]),[0,0]);
    cases.push('Protection and Windows idle settings display distinct action boundaries without writes');
    await page.setViewportSize({width:680,height:960});
    const tab=page.getByRole('button',{name:'按键与休眠',exact:true});
    await tab.click();
    const repair=page.getByRole('button',{name:'恢复完整休眠',exact:true});
    const toggle=page.getByRole('switch',{name:'系统休眠开关',exact:true});
    const count=()=>page.evaluate(()=>window.__fixture.hibernateWrites);
    await repair.waitFor();
    assert.equal(await count(),0);
    cases.push('Incomplete S4 renders the explicit repair without writing on page open');
    await page.setViewportSize({width:360,height:800});
    await repair.scrollIntoViewIfNeeded();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await page.screenshot({path:path.join(out,'full-hibernate-repair-360.png'),fullPage:true});
    await page.evaluate(()=>{window.__fixture.hibernateHold=true;window.__fixture.hibernateReject=true;});
    await repair.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernate==='function');
    assert(await repair.isDisabled());
    await page.evaluate(()=>window.__fixture.releaseHibernate());
    await page.getByText(/休眠开启失败/).waitFor();
    assert(await repair.isEnabled());
    assert.equal(await count(),1);
    cases.push('A failed explicit write disables duplicate input while pending, then permits retry');
    await page.evaluate(()=>{window.__fixture.hibernateHold=false;window.__fixture.hibernateReject=false;});
    await repair.press('Enter');
    await repair.waitFor({state:'detached'});
    assert(await toggle.evaluate(node=>document.activeElement===node),'Focus must return to the hibernate switch when the repair button disappears');
    assert.equal(await count(),2);
    assert.equal(await page.evaluate(()=>window.__fixture.fullS4Available),true);
    cases.push('Complete S4 hides the repair after readback and restores focus to the hibernate switch');
    await page.evaluate(()=>{const f=window.__fixture;f.fullS4Available=false;f.hibernateHold=true;delete f.releaseHibernate;window.__remount();});
    await tab.click();
    await repair.press('Enter');
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernate==='function');
    await tab.focus();
    await page.evaluate(()=>window.__fixture.releaseHibernate());
    await repair.waitFor({state:'detached'});
    assert(await tab.evaluate(node=>document.activeElement===node),'Completion must not take focus from another control');
    assert.equal(await count(),3);
    assert.deepEqual(errors,[]);
    cases.push('Explicit user focus on another control is preserved on completion');
    const result={suite:'full-hibernate-repair-browser',pass:true,cases,realWindowsWrites:0,pageSha256:createHash('sha256').update(pageSource).digest('hex')};
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result));
  }else if(keyFeedbackOnly){
    const tab=page.getByRole('button',{name:'按键与休眠',exact:true});
    const toggle=page.getByRole('switch',{name:'系统休眠开关',exact:true});
    const modal=page.getByRole('alertdialog',{name:'关闭系统休眠确认'});
    const ok=modal.getByRole('button',{name:'确认关闭'}),cancel=modal.getByRole('button',{name:'取消'});
    const back=()=>page.evaluate(()=>window.__hibernateGamepadBack());
    const cues=()=>page.evaluate(()=>window.__fixture.feedback.map(m=>[m.event,m.data.document,m.data.cue]));
    const expected=(...items)=>items.map(cue=>['keyFeedback.sound','sleep-fixture',cue]);
    const clear=()=>page.evaluate(()=>{window.__fixture.feedback=[]});
    await tab.click();await clear();
    await toggle.click();await modal.waitFor();assert.deepEqual(await cues(),expected('ShowModal'));
    assert.equal(await back(),true);await modal.waitFor({state:'detached'});
    assert.deepEqual(await cues(),expected('ShowModal','HideModal'));
    cases.push('request opens the visible modal; B closes once without toggling or writing');
    await clear();await toggle.click();await modal.waitFor();
    await page.evaluate(()=>{window.__fixture.hibernateHold=true;window.__fixture.hibernateReject=true});
    assert.equal(await ok.getAttribute('data-key-feedback-own-cue'),'');
    await ok.click();await page.waitForFunction(()=>!!window.__fixture.releaseHibernate);
    assert(await ok.isDisabled());assert(await cancel.isDisabled());assert.equal(await back(),true);
    assert.deepEqual(await cues(),expected('ShowModal'));
    await page.evaluate(()=>window.__fixture.releaseHibernate());await modal.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateWrites),1);
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    assert.deepEqual(await cues(),expected('ShowModal','HideModal'));
    cases.push('rejected write closes only when the visible modal actually dismisses; busy Back does not dismiss or duplicate the write');
    await clear();await toggle.click();await modal.waitFor();
    await page.getByRole('button',{name:'睡眠保护',exact:true}).click();
    assert.equal(await tab.getAttribute('aria-pressed'),'true');assert(await modal.isVisible());
    assert.deepEqual(await cues(),expected('ShowModal'));
    await page.evaluate(()=>window.__remount());await modal.waitFor({state:'detached'});
    assert.deepEqual(await cues(),expected('ShowModal'));
    cases.push('covered tabs cannot displace the confirmation; remount retires it silently');
    await tab.click();await clear();
    await page.evaluate(()=>{window.__fixture.hibernateHold=true;window.__fixture.hibernateReject=false;delete window.__fixture.releaseHibernate;});
    await toggle.click();await modal.waitFor();await ok.click();
    await page.waitForFunction(()=>!!window.__fixture.releaseHibernate);
    assert.deepEqual(await cues(),expected('ShowModal'));
    await page.evaluate(()=>{const f=window.__fixture;f.releaseHibernate();delete f.releaseHibernate;});
    await modal.waitFor({state:'detached'});
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    assert.deepEqual(await cues(),expected('ShowModal','ToggleOff'));
    cases.push('confirmed hibernation OFF plays its switch cue once after readback');
    await clear();
    await toggle.click();await page.waitForFunction(()=>!!window.__fixture.releaseHibernate);
    assert.deepEqual(await cues(),[]);
    await page.evaluate(()=>window.__fixture.releaseHibernate());
    await page.waitForFunction(()=>window.__fixture.feedback.length===1);
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    assert.deepEqual(await cues(),expected('ToggleOn'));
    cases.push('confirmed hibernation ON plays its switch cue once after readback');
    await clear();await toggle.click();await modal.waitFor();
    await page.evaluate(()=>{delete window.__fixture.releaseHibernate;});await ok.click();
    await page.waitForFunction(()=>!!window.__fixture.releaseHibernate);
    await page.evaluate(()=>{const f=window.__fixture;for(const hardwareWritesAllowed of [false,true]){
      f.sharedPower={...f.sharedPower,hardwareWritesAllowed,publicationRevision:f.sharedPower.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
    }f.releaseHibernate();});
    await modal.waitFor({state:'detached'});
    await page.getByText('休眠已关闭',{exact:true}).waitFor();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    assert.deepEqual(await cues(),expected('ShowModal'));
    cases.push('same-tuple renewed Ready suppresses stale completion cues while new-scope readback shows the actual OFF state');
    const writesBeforeRefresh=await page.evaluate(()=>{
      const f=window.__fixture;f.hibernateEnabled=true;window.__refresh();return f.hibernateWrites;
    });
    await page.getByRole('switch',{name:'系统休眠开关',exact:true,checked:true}).waitFor();
    await toggle.click();await modal.waitFor();
    const holdStateRefresh=async()=>{
      await page.evaluate(()=>{const f=window.__fixture;delete f.releaseHibernateState;f.holdHibernateState=true;window.__refresh();});
      await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    };
    const releaseStateRefresh=(enabled)=>page.evaluate(enabled=>{
      const f=window.__fixture;f.hibernateEnabled=enabled;f.releaseHibernateState();
    },enabled);
    await holdStateRefresh();
    assert(await ok.isDisabled(),'Close must not be actionable during same-scope readback');
    assert(await cancel.isEnabled(),'Cancel must remain available during readback');
    await releaseStateRefresh(true);
    await page.waitForFunction(()=>document.querySelector('.sleep-danger')?.disabled===false);
    cases.push('Same-scope readback temporarily blocks confirmation and preserves it when S4 is still enabled');
    await holdStateRefresh();await releaseStateRefresh(null);
    await modal.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateWrites),writesBeforeRefresh);
    cases.push('Unknown S4 state retires the old confirmation without writing');
    assert.deepEqual(errors,[]);
    const report={suite:'Hibernate key feedback in real SleepGuardView',passed:cases.length,cases,pageErrors:errors,realWindowsWrites:0};
    fs.writeFileSync(path.join(out,'key-feedback-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
    process.exitCode=0;
  }else
  staticWake: if(staticWakeOnly){
    const auto=page.getByRole('switch',{name:'自动扫描并屏蔽',exact:true});
    const summary=page.getByRole('status',{name:'静态唤醒屏蔽状态'}),retry=page.getByRole('button',{name:'重试恢复',exact:true});
    const plan=page.getByRole('switch',{name:'睡眠电源修复',exact:true});
    await auto.waitFor();await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    const writes=()=>page.evaluate(()=>window.__fixture.staticCalls.filter(c=>!c.method.endsWith('.get')).length);
    const checked=()=>auto.getAttribute('aria-checked');
    assert.equal(await writes(),0);assert.equal(await checked(),'true');assert.equal(await page.getByRole('button',{name:'扫描并屏蔽',exact:true}).count(),0);
    cases.push('actual automatic switch replaces manual scan; mount only reads status and preference');
    await page.evaluate(()=>{const f=window.__fixture;f.staticStatus={...f.staticStatus,enabled:false,phase:'restore-pending',restorePending:1585};window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));});
    await retry.waitFor();
    assert.match(await summary.innerText(),/^自动扫描受阻 · 待恢复 1585/);
    assert.equal(await checked(),'true');assert.equal(await writes(),0);
    cases.push('pending restore visibly blocks automatic scanning without changing the saved preference or issuing a write');
    for(const [index,lastError] of [
      'restore-read: device-name-or-instance-identity-changed',
      'restore-prewrite-read: device-name-or-instance-identity-changed',
      'restore-write: device-identity-ambiguous',
      'restore-readback: device-name-or-instance-identity-changed',
    ].entries()){
      const restorePending=index+1;
      await page.evaluate(({lastError,restorePending})=>{const f=window.__fixture;f.staticStatus={...f.staticStatus,failed:1,restorePending,lastError};window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));},{lastError,restorePending});
      await summary.getByText(`自动扫描受阻 · 恢复受阻：无法确认原设备身份 · 待恢复 ${restorePending}`,{exact:true}).waitFor();
      assert(await retry.isVisible());
      assert.equal(await checked(),'true');assert.equal(await writes(),0);
    }
    cases.push('Device identity failures across restore stages explain the blocker without any extra device write');
    for(const [lastError,expected] of [
      ['restore-read: device-label-not-found','当前设备列表找不到原名称'],
      ['restore-prewrite-read: device-label-not-unique','当前有多个设备使用原名称'],
      ['restore-write: device-instance-id-mismatch','同名设备的实例与原记录不匹配'],
      ['restore-readback: device-instance-id-mismatch','同名设备的实例与原记录不匹配'],
    ]) {
      await page.evaluate(lastError=>{const f=window.__fixture;f.staticStatus={...f.staticStatus,restorePending:1,lastError};window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));},lastError);
      await summary.getByText(`自动扫描受阻 · 恢复受阻：${expected} · 待恢复 1`,{exact:true}).waitFor();
      assert(await retry.isVisible());
      assert.equal(await checked(),'true');assert.equal(await writes(),0);
    }
    cases.push('Explicit identity rejection reasons stay distinct through the page status without creating repair authority');
    if(staticWakeIdentityOnly){
      assert.deepEqual(errors,[]);
      const report={suite:'Static wake identity status on real SleepGuardView and typed bridge',passed:cases.length,cases,pageErrors:errors,realWindowsWrites:0,fullStaticWakeSuite:false};
      fs.writeFileSync(path.join(out,'static-wake-identity-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
      break staticWake;
    }
    await page.evaluate(()=>{const f=window.__fixture;f.staticStatus={...f.staticStatus,enabled:true,phase:'partial',lastScanEpoch:1,devices:2,software:864,timers:2,failed:1,restorePending:0,lastError:'fixture unsupported item'};window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated'));});
    await page.waitForFunction(()=>document.querySelector('.sleep-static-wake p').textContent.includes('软件 864'));
    for(const text of ['设备 2','软件 864','定时器 2','失败 1'])assert((await summary.innerText()).includes(text));
    cases.push('automatic native completion refreshes visible counts and truthful failure without a scan click');
    await plan.click();await page.waitForFunction(()=>window.__fixture.sleepSettings.sleepPowerPlanOptimizationEnabled===false);assert.equal(await writes(),0);assert.equal(await checked(),'true');
    await plan.click();await page.waitForFunction(()=>window.__fixture.sleepSettings.sleepPowerPlanOptimizationEnabled===true);cases.push('power repair switch remains independent and never scans or restores wake sources');
    await page.evaluate(()=>window.__fixture.staticTimeout=true);await auto.click();
    await summary.filter({hasText:'正在确认上次恢复结果…'}).waitFor();
    assert.equal(await writes(),1);assert.equal(await checked(),'false');assert(await auto.isDisabled());assert(await plan.isDisabled());
    await page.waitForTimeout(100);assert.equal(await writes(),1);cases.push('OFF commits preference and restores once; timeout keeps exact pending ownership and blocks duplicate writes');
    await page.evaluate(()=>{window.__fixture.staticOverride={requestId:'another-request',action:'restore',state:'completed',ok:true};window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated'));});
    await summary.filter({hasText:'上次恢复结果未确认，屏蔽状态读取失败'}).waitFor();assert(await auto.isDisabled());cases.push('unrelated completion is rejected as an unconfirmed read and cannot unlock this restore');
    await page.evaluate(()=>{const f=window.__fixture;f.staticOverride={requestId:f.staticLastId,action:'scan',state:'completed',ok:true};window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated'));});
    await page.waitForTimeout(40);assert(await auto.isDisabled());cases.push('same request ID with wrong action cannot authorize another write');
    await page.evaluate(()=>{const f=window.__fixture;f.staticOverride=null;f.staticStatus={...f.staticStatus,devices:0,software:0,timers:0,failed:0,lastError:''};window.__completeStatic(f.staticLastId);});
    await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    assert.equal(await writes(),1);assert(!(await summary.innerText()).includes('正在确认上次恢复结果…'));assert.equal(await retry.count(),0);cases.push('verified exact native completion unlocks switch without replaying scan or restore');
    const reads=await page.evaluate(()=>window.__fixture.staticCalls.filter(c=>c.method.endsWith('.get')).length);
    await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.__fixture.staticCalls.filter(c=>c.method.endsWith('.get')).length),reads);cases.push('event refresh creates no polling timer');
    await page.evaluate(()=>window.__fixture.staticTimeout=false);await auto.click();
    await page.waitForFunction(()=>window.__fixture.staticPreferenceWrites.at(-1)===true);assert.equal(await writes(),1);assert.equal(await checked(),'true');
    await page.evaluate(()=>window.__remount());await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    assert.equal(await checked(),'true');assert.equal(await writes(),1);cases.push('ON persists through remount and delegates delayed scanning to native instead of direct scan IPC');
    if(process.argv.includes('--static-wake-retired-request')){
      const coalesced=process.argv.includes('--static-wake-coalesced-ready');
      await page.evaluate(()=>window.__fixture.staticDropBeforeNative=true);await auto.click();
      await page.waitForFunction(()=>window.__fixture.staticCalls.some(c=>c.method==='sleep.staticWake.get'&&c.args.requestId===window.__fixture.staticLastId));
      await summary.filter({hasText:'正在确认上次恢复结果…'}).waitFor();
      assert(await auto.isDisabled(),'unknown does not retire an operation in its original write scope');
      const before=await page.evaluate(merged=>{
        const f=window.__fixture;
        const reads=f.staticCalls.filter(c=>c.method==='sleep.staticWake.get'&&c.args.requestId===f.staticLastId).length;
        f.staticOverride={requestId:f.staticLastId,action:'restore',state:'running'};
        if(!merged)window.__publishStaticPower({phase:'suspended',generation:4,suspendSerial:3,hardwareWritesAllowed:false,inputReady:false});
        window.__publishStaticPower({phase:'ready',suspendSerial:3,hardwareWritesAllowed:true,inputReady:true});
        return reads;
      },coalesced);
      await page.waitForFunction(n=>window.__fixture.staticCalls.filter(c=>c.method==='sleep.staticWake.get'&&c.args.requestId===window.__fixture.staticLastId).length>n,before);
      await page.waitForTimeout(40);
      assert(await auto.isDisabled(),'a running exact receipt survives the new Ready');
      await page.evaluate(()=>{window.__fixture.staticOverride=null;window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));});
      await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled,undefined,{timeout:1500}).catch(()=>assert.fail('confirmed new scope and exact unknown receipt must release the obsolete request'));
      assert(await retry.isEnabled());assert.equal(await writes(),2);assert.deepEqual(errors,[]);
      cases.push('an unreceived request stays locked in its original scope and is retired without replay after a confirmed newer scope');
      fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify({passed:cases.length,cases,pageErrors:errors},null,2));
      console.log(`STATIC_WAKE_RETIRED_REQUEST_OK checks=${cases.length}`);
    }else if(process.argv.includes('--static-wake-power-readback')){
      const retryRead=process.argv.includes('--static-wake-readback-retry');
      const heldRead=process.argv.includes('--static-wake-held-readback');
      const heldFailure=process.argv.includes('--static-wake-held-failure');
      const nextScope=process.argv.includes('--static-wake-next-scope');
      await page.evaluate(()=>window.__fixture.staticTimeout=true);await auto.click();
      await summary.filter({hasText:'正在确认上次恢复结果…'}).waitFor();
      await page.evaluate(()=>{
        const f=window.__fixture;
        window.__publishStaticPower({phase:'suspended',generation:4,suspendSerial:3,hardwareWritesAllowed:false,inputReady:false});
        window.__completeStatic(f.staticLastId,false,false);
      });
      await page.waitForTimeout(50);assert(await auto.isDisabled());
      if(retryRead)await page.evaluate(()=>window.__fixture.staticReceiptReadBlocked=true);
      if(heldRead||nextScope)await page.evaluate(()=>window.__fixture.staticHoldNextReceipt=true);
      await page.evaluate(()=>window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true}));
      if(nextScope){
        await page.waitForFunction(()=>typeof window.__fixture.staticReleaseReceipt==='function');
        await page.evaluate(()=>{
          window.__publishStaticPower({phase:'suspended',generation:5,suspendSerial:4,hardwareWritesAllowed:false,inputReady:false});
          window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true});
        });
        await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled,undefined,{timeout:1500});
        assert.equal(await page.evaluate(()=>window.__fixture.staticHeldReceiptSignal?.aborted),true);
        await page.evaluate(()=>window.__fixture.staticReleaseReceipt(true));
        cases.push('a newer Ready settles the original restore before the obsolete status read returns');
      }
      if(heldRead){
        await page.waitForFunction(()=>typeof window.__fixture.staticReleaseReceipt==='function');
        const before=await page.evaluate(()=>{
          const f=window.__fixture;f.staticReceiptReadBlocked=true;
          const reads=f.sharedPowerReads||0;
          window.dispatchEvent(new CustomEvent('ipc:window.focus'));
          return reads;
        });
        await page.waitForFunction(reads=>window.__fixture.sharedPowerReads>reads,before);
        const receiptReads=await page.evaluate(fail=>{
          const f=window.__fixture;
          if(fail)f.staticReceiptReadBlocked=false;
          f.staticReleaseReceipt(fail);
          return f.staticReceiptReadFailures||0;
        },heldFailure);
        assert.equal(receiptReads,0,'same-scope confirmation must not replace an unresolved exact receipt read');
      }
      if(retryRead){
        await page.waitForFunction(()=>window.__fixture.staticReceiptReadFailures>0);
        assert(await auto.isDisabled());
        assert.equal(await writes(),2);
        await page.evaluate(()=>{
          window.__fixture.staticReceiptReadBlocked=false;
          window.dispatchEvent(new CustomEvent('ipc:window.focus'));
        });
      }
      await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
      const trace=await page.evaluate(()=>{const f=window.__fixture;return f.staticCalls.filter(c=>c.args.requestId===f.staticLastId).map(c=>c.method);});
      assert.equal(trace.filter(method=>method==='sleep.staticWake.restore').length,1);
      assert(trace.filter(method=>method==='sleep.staticWake.get').length>=2);
      if(heldRead)assert.equal(trace.filter(method=>method==='sleep.staticWake.get').length,heldFailure?3:2);
      if(nextScope)assert.equal(trace.filter(method=>method==='sleep.staticWake.get').length,3);
      assert((await summary.innerText()).includes('恢复未完成'));assert.equal(await writes(),2);
      cases.push('public Ready rechecks only the exact timed-out restore, without a completion event or another write');
      if(retryRead)cases.push('a failed Ready receipt read recovers on the next same-scope confirmation without another write');
      if(heldRead)cases.push(heldFailure?'a confirmation during a failed read is consumed once':'an exact terminal read does not need a queued followup');
      assert.deepEqual(errors,[]);
      fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify({passed:cases.length,cases,pageErrors:errors},null,2));
      console.log(`STATIC_WAKE_POWER_READBACK_OK checks=${cases.length}`);
    }else{
    await page.evaluate(()=>window.__fixture.staticTimeout=true);await auto.click();
    await summary.filter({hasText:'正在确认上次恢复结果…'}).waitFor();
    await page.evaluate(()=>window.__completeStatic(window.__fixture.staticLastId,false));
    await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    assert((await summary.innerText()).includes('恢复未完成'));assert.equal(await writes(),2);assert(await retry.isVisible());cases.push('confirmed restore failure stays visible and exposes bounded retry while OFF');
    await page.evaluate(()=>{const f=window.__fixture;f.staticTimeout=false;f.staticFail=true;f.staticEmitBeforeAck=true;});await retry.click();
    await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);await page.waitForTimeout(40);
    const confirmedFailure=await summary.innerText();
    assert(confirmedFailure.includes('恢复未完成')&&confirmedFailure.includes('失败 1'));cases.push('event before failed direct ACK cannot replace that failure with an older journal');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated')));await page.waitForTimeout(40);
    assert.equal(await summary.innerText(),confirmedFailure);cases.push('ordinary refresh preserves confirmed operation failure');
    await page.evaluate(()=>{const f=window.__fixture;f.staticFail=false;f.staticEmitBeforeAck=false;f.staticTimeout=false;f.staticHold=true;});await retry.click();
    await page.waitForFunction(()=>!!window.__fixture.staticRelease);assert(await auto.isDisabled());
    const pendingCount=await writes();await page.evaluate(()=>document.querySelector('.sleep-static-action button').click());assert.equal(await writes(),pendingCount);
    await page.evaluate(()=>{const f=window.__fixture;f.staticStatus={...f.staticStatus,failed:0,lastError:''};f.staticHold=false;f.staticRelease();});await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    cases.push('pending restore blocks duplicates and accepts its verified direct ACK');
    await page.evaluate(()=>window.__fixture.staticSaveFail=true);await auto.click();
    await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    assert.equal(await checked(),'false');assert.equal(await writes(),pendingCount);assert((await page.locator('.sleep-notice').innerText()).includes('自动扫描设置保存结果未确认'));
    cases.push('failed preference write keeps remembered OFF and performs no restore or scan');
    await page.evaluate(()=>{window.__fixture.staticSaveFail=false;});await auto.click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="自动扫描并屏蔽"]').getAttribute('aria-checked')==='true');
    await page.evaluate(()=>{
      const f=window.__fixture;f.staticFail=true;
      f.staticStatus={...f.staticStatus,enabled:false,phase:'restore-pending',restorePending:1585};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await summary.filter({hasText:'自动扫描受阻 · 待恢复 1585'}).waitFor();
    await retry.click();
    await page.waitForFunction(expected=>window.__fixture.staticCalls.filter(c=>!c.method.endsWith('.get')).length===expected,pendingCount+1);
    await retry.and(page.locator('button:enabled')).waitFor();
    await summary.filter({hasText:'自动扫描受阻 · 待恢复 1585'}).waitFor();
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,enabled:true,phase:'applied',lastScanEpoch:2,software:5,failed:0,restorePending:0,lastError:''};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await summary.filter({hasText:'已应用支持项'}).waitFor();
    assert((await summary.innerText()).includes('软件 5'));
    assert.equal(await retry.count(),0);assert.equal(await writes(),pendingCount+1);
    cases.push('a newer successful automatic scan replaces stale restore failure without replaying the operation');
    await page.evaluate(()=>window.__fixture.holdSleepPreferenceAck=true);
    await auto.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseSleepPreferenceAck==='function');
    const transmitted=await page.evaluate(()=>window.__fixture.sleepPreferenceWires.at(-1));
    assert.deepEqual(transmitted.patch,{staticWakeAutoScanEnabled:false});
    assert.equal(transmitted.wire.powerScope.length,3);
    assert.equal(await checked(),'true');
    await page.evaluate(()=>{window.__publishStaticPower({suspendSerial:window.__fixture.sharedPower.suspendSerial+1});window.__fixture.releaseSleepPreferenceAck();});
    await page.waitForFunction(()=>document.querySelector('[aria-label="自动扫描并屏蔽"]').getAttribute('aria-checked')==='false');
    assert.equal(await writes(),pendingCount+1);assert(await retry.isVisible());
    assert((await page.locator('.sleep-notice').innerText()).includes('如有待恢复项，请手动恢复'));
    cases.push('cross-suspend OFF ACK reads committed preference and makes restoration explicit, without auto restore');
    assert.deepEqual(errors,[]);const report={suite:'Static wake completion on real SleepGuardView and typed bridge',passed:cases.length,cases,pageErrors:errors,realWindowsWrites:0,pollingAdded:false};
    fs.writeFileSync(path.join(out,'static-wake-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
    }
  }else{
  const row=page.locator('.toggle-row').filter({has:page.locator('.toggle-label',{hasText:/^唤醒需要密码$/})});
  const button=row.getByRole('switch',{name:'唤醒需要密码',exact:true});
  await button.waitFor({state:'visible'});
  const checked=()=>button.getAttribute('aria-checked');
  assert.equal(await checked(),'false');assert.equal(await row.locator('.toggle-desc').textContent(),'仅适用于野蛮系统电源');
  assert.equal(await row.locator('..').locator('h3').textContent(),'系统保护');
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),0);
  cases.push('Default is off and the fixed-plan subtitle appears in System Protection; mount sends zero wake-password system IPC');
  await button.and(page.locator('button:enabled')).waitFor();
  await button.focus();assert.equal(await button.evaluate(node=>document.activeElement===node),true);
  cases.push('The switch uses a real focusable button for keyboard/controller activation');
  const shot=path.join(out,'sleep-wake-password-default.png');await page.screenshot({path:shot,fullPage:true});screenshots.push(shot);

  await page.waitForTimeout(500);
  const readsBeforeRemount=await page.evaluate(()=>window.__fixture.guardReads);
  await page.evaluate(()=>window.__remount());
  await page.waitForFunction(before=>window.__fixture.guardReads>before,readsBeforeRemount);
  await button.and(page.locator('button:enabled')).waitFor();
  const readsBeforeRefresh=await page.evaluate(()=>window.__fixture.guardReads);
  await page.evaluate(()=>window.__refresh());
  await page.waitForFunction(before=>window.__fixture.guardReads>before,readsBeforeRefresh);
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),0);
  cases.push('Idle, page remount and global refresh do not read/write/activate the wake-password power setting');
  await button.focus();await page.keyboard.press('Space');
  await page.waitForFunction(()=>window.__fixture.ac===1&&window.__fixture.dc===1);
  assert.equal(await checked(),'true');
  const expectedWrite=enabled=>({method:'power.wakePassword.set',args:{enabled,expectedPowerGeneration:3,expectedPowerNotificationSequence:4,expectedPowerSuspendSerial:2,powerPublicationRevision:4}});
  assert.deepEqual(await page.evaluate(()=>window.__fixture.invokes),[expectedWrite(true)]);
  assert.equal(await page.evaluate(()=>window.__fixture.guardWrites.length),0);
  cases.push('Only a user Space/A-style click sends enabled=true, unifies AC/DC and does not modify the sleep guard');
  await button.click();await page.waitForFunction(()=>window.__fixture.ac===0&&window.__fixture.dc===0);
  assert.equal(await checked(),'false');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.invokes.at(-1)),expectedWrite(false));
  cases.push('User disable sends enabled=false for AC/DC=0 without a current/Balanced scheme argument');

  await page.evaluate(()=>{window.__fixture.hold=true;});await button.click();
  await page.waitForFunction(()=>typeof window.__fixture.release==='function');
  assert.equal(await button.isDisabled(),true);assert.equal(await checked(),'false');
  const waitingCalls=await page.evaluate(()=>window.__fixture.invokes.length);
  await row.click();assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),waitingCalls);
  await page.evaluate(()=>{window.__fixture.hold=false;window.__fixture.release();delete window.__fixture.release;});
  await page.waitForFunction(()=>window.__fixture.ac===1&&window.__fixture.dc===1);
  assert.equal(await checked(),'true');
  cases.push('Pending write disables duplicate clicks and the switch changes only after verified ACK');
  await page.reload();await button.waitFor({state:'visible'});await page.waitForFunction(()=>window.__fixture.guardReads===1);
  assert.equal(await checked(),'true');assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),0);
  cases.push('Saved user choice survives F5 via existing sleep configuration only; restarting the page does not reapply it');
  await button.click();await page.waitForFunction(()=>window.__fixture.dc===0);

  await page.evaluate(()=>{window.__fixture.failure={ok:false,known:true,enabled:false,mixed:false,ac:0,dc:0,win32Error:5,stage:'write-dc',rollbackOk:true};});
  const notice=page.locator('.sleep-notice');
  await button.click();await page.waitForFunction(()=>document.querySelector('.sleep-notice')?.textContent.includes('唤醒密码设置失败'));
  assert.equal(await checked(),'false');assert((await notice.textContent()).includes('Windows 拒绝写入电源方案'));
  assert(!(await notice.textContent()).includes('组策略'));
  cases.push('Denied write preserves the original state and does not infer group policy');
  await page.evaluate(()=>{window.__fixture.failure={ok:false,known:true,enabled:true,mixed:true,ac:0,dc:1,win32Error:5,stage:'write-ac',rollbackOk:false};});
  await button.click();
  const unify=page.getByRole('button',{name:'两档均要求密码',exact:true});
  await unify.waitFor();
  assert.equal(await checked(),'true');
  assert.equal(await page.getByText('插电：不需要密码 · 电池：需要密码',{exact:true}).isVisible(),true);
  await page.evaluate(()=>{window.__fixture.failure={ok:false,known:false,enabled:false,mixed:false,ac:0,dc:0,win32Error:2,stage:'read',rollbackOk:true};});
  await unify.click();
  await page.waitForFunction(()=>document.querySelector('.sleep-notice')?.textContent.includes('错误 2'));
  assert.equal(await unify.isVisible(),true);
  assert.equal(await page.getByText('上次确认：插电：不需要密码 · 电池：需要密码',{exact:true}).isVisible(),true);
  assert.equal(await checked(),'true');
  await page.evaluate(()=>{window.__fixture.failure=null;});
  const beforeUnify=await page.evaluate(()=>window.__fixture.invokes.length);
  await unify.focus();await page.keyboard.press('Space');await unify.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(before=>window.__fixture.invokes.slice(before),beforeUnify),[expectedWrite(true)]);
  await button.click();await page.waitForFunction(()=>window.__fixture.dc===0);
  cases.push('Known mixed AC/DC values are visible and one explicit keyboard action unifies both to require a password');
  cases.push('Unknown unification result keeps the last confirmed split and the explicit retry');
  await page.evaluate(()=>{window.__fixture.failure={ok:false,known:false,enabled:false,mixed:false,ac:0,dc:0,win32Error:2,stage:'read',rollbackOk:true};});
  await button.click();await page.waitForFunction(()=>document.querySelector('.sleep-notice')?.textContent.includes('错误 2'));
  assert.equal(await checked(),'false');assert.equal(await button.isDisabled(),false);
  cases.push('Missing/unreadable fixed plan reports error and leaves a retryable user switch; no automatic fallback to another plan');
  await page.evaluate(()=>{window.__fixture.throwSet=true;});await button.click();
  await page.waitForFunction(()=>document.querySelector('.sleep-notice')?.textContent.includes('power writes blocked'));
  assert.equal(await checked(),'false');await page.evaluate(()=>{window.__fixture.throwSet=false;});
  cases.push('Power-transition/transport exception re-enables controls without automatic retries or false state');
  await page.evaluate(()=>{window.__fixture.failPreferenceSave=true;});await button.click();
  await page.waitForFunction(()=>window.__fixture.dc===1);
  assert.equal(await checked(),'true');assert((await notice.textContent()).includes('状态记忆保存失败'));
  cases.push('Hardware success plus preference-save failure reports only the memory failure, not a false power-setting failure');
  await page.evaluate(()=>{window.__fixture.failPreferenceSave=false;});
  await page.evaluate(()=>{window.__fixture.reactivationError=5;});await button.click();
  await page.waitForFunction(()=>document.querySelector('.sleep-notice')?.textContent.includes('未能重新应用'));
  assert.equal(await checked(),'false');
  await page.evaluate(()=>{window.__fixture.reactivationError=0;});await button.click();
  await page.waitForFunction(()=>window.__fixture.dc===1);
  cases.push('Verified saved indices update the switch, while failed activation is reported separately');
  const pause=page.getByRole('switch',{name:'睡眠暂停游戏',exact:true});
  const callsBeforePause=await page.evaluate(()=>window.__fixture.invokes.length);
  await pause.click();await page.waitForFunction(()=>window.__fixture.guard.pauseGameOnSleep===false);
  await page.evaluate(()=>window.__refresh());
  await page.waitForFunction(()=>window.__fixture.guardReads>=2);
  assert.equal(await checked(),'true');assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),callsBeforePause);
  cases.push('Other sleep switches and refresh preserve the remembered wake-password choice without touching its power setting');
  await page.waitForTimeout(700);assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),callsBeforePause);
  cases.push('No wake-password polling, deferred reactivation, scheduled retry or idle work after the user action');
  await page.evaluate(()=>window.__fixture.hold=true);
  await button.click();
  await page.waitForFunction(()=>typeof window.__fixture.release==='function');
  await page.evaluate(()=>{
    const f=window.__fixture;
    for(const hardwareWritesAllowed of [false,true]){
      f.sharedPower={...f.sharedPower,hardwareWritesAllowed,publicationRevision:f.sharedPower.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
    }
    f.hold=false;f.release();delete f.release;
  });
  await page.waitForFunction(()=>window.__fixture.dc===0);
  await button.waitFor({state:'visible'});
  assert.equal(await button.isDisabled(),false);
  assert.equal(await checked(),'true');
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),callsBeforePause+1);
  cases.push('Renewed Ready with the same Native tuple cannot revive a revoked late ACK or replay the write');
  for(const remembered of [false,true]){
    await page.evaluate(value=>sessionStorage.setItem('wake-password-preference',JSON.stringify(value)),remembered);
    await page.goto('http://127.0.0.1:'+server.address().port+'/?initialPowerPending');
    await button.waitFor({state:'visible'});
    assert.equal(await button.isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.__fixture.guardReads),0);
    await page.evaluate(()=>window.__publishStaticPower({hardwareWritesAllowed:true}));
    await button.and(page.locator('button:enabled')).waitFor({timeout:2500});
    assert.equal(await checked(),String(remembered));
    assert.equal(await page.evaluate(()=>window.__fixture.guardReads),1);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.invokes),[]);
    cases.push('First Ready restores the remembered '+(remembered?'ON':'OFF')+' switch without touching the Windows power setting');
  }
  assert.deepEqual(errors,[]);
  const report={suite:'Sleep wake password UI browser',passed:cases.length,cases,screenshots,pageErrors:errors,scope:'Real SleepGuardView + Toggle + wakePassword API; native invocation/storage mocked, no installed power-plan writes'};
  fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
  }
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
