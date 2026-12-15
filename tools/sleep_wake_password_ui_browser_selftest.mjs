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

const cases=[],screenshots=[],errors=[],styles=[];
const staticWakeIdentityOnly=process.argv.includes('--static-wake-identity-only');
const staticWakeOnly=staticWakeIdentityOnly||process.argv.includes('--static-wake-only');
const receiptOnly=process.argv.includes('--receipt-only');
if (!receiptOnly) fs.mkdirSync(out,{recursive:true});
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
const guardSetterStart=bridgeSource.indexOf('export async function sleepGuardSetConfig(');
const guardSetterEnd=bridgeSource.indexOf('export interface SleepFactEvent',guardSetterStart);
assert(guardSetterStart>=0&&guardSetterEnd>guardSetterStart);
const guardSetter=bridgeSource.slice(guardSetterStart,guardSetterEnd);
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
    ${autoScanBridge.replace('export async function getSleepPowerPlanOptimizationEnabled(', 'async function readSleepPlanPreference(').replace('export async function getStaticWakeAutoScanEnabled(', 'async function readStaticWakePreference(')}
    export async function getStaticWakeAutoScanEnabled(){
      const f=window.__fixture;f.scanPreferenceReads=(f.scanPreferenceReads??0)+1;
      const value=await readStaticWakePreference();
      if(f.holdScanPreferenceRead){f.holdScanPreferenceRead=false;await new Promise(resolve=>f.releaseScanPreferenceRead=resolve);}
      return value;
    }
    export async function getSleepPowerPlanOptimizationEnabled(requirePersisted){
      const f=window.__fixture;f.planPreferenceReads=(f.planPreferenceReads??0)+1;
      const value=await readSleepPlanPreference(requirePersisted);
      if(f.holdPlanPreferenceRead){f.holdPlanPreferenceRead=false;await new Promise(resolve=>f.releasePlanPreferenceRead=resolve);}
      return value;
    }
    ${timeoutConverter}
    async function readSettingsSection(){return {...window.__fixture.sleepSettings};}
    function getSettingsRecoveryState(){return {status:'ready',persisted:true};}
    async function saveSettingsSection(section,patch,generation,options,check,wire){
      const f=window.__fixture;if(f.staticSaveFail)throw Error('fixture preference save failed');
      check?.();Object.assign(f.sleepSettings,patch);
      f.staticPreferenceWrites.push(patch.staticWakeAutoScanEnabled);
      (f.sleepPreferenceWires??=[]).push({patch,wire});
      if(f.holdSleepPreferenceAck){f.holdSleepPreferenceAck=false;await new Promise(resolve=>f.releaseSleepPreferenceAck=resolve);}
      if(f.dropStaticPreferenceAck&&patch.staticWakeAutoScanEnabled===false)throw Error('fixture preference receipt lost');
    }
    export const PW={YEMAN:'1cb8b882-a900-4b9f-9bac-99d151e64441'};
    export async function sleepGuardGet(){
      const f=window.__fixture;f.guardReads++;
      const snapshot=f.snapshotGuardRead?{...f.guard,wakePasswordEnabled:f.preference}:null;
      if(f.holdGuardRead){f.holdGuardRead=false;await new Promise(resolve=>f.releaseGuardRead=resolve);}
      return snapshot??{...f.guard,wakePasswordEnabled:f.preference};
    }
    export async function sleepGuardSet(on){window.__fixture.guardWrites.push({enabled:on});window.__fixture.guard.enabled=on;}
    // Boot contexts are outside this ordinary settings-page fixture.
    const captureBootPreferenceWrite=options=>{if(options.bootContext)throw Error('unexpected boot context');return options;};
    ${guardSetter}
    export const getPowerBtnIdx=async isAc=>{
      const f=window.__fixture;
      if(f.switchPlanOnFinalButtonRead){
        f.activeButtonPlan=f.switchPlanOnFinalButtonRead;
        delete f.switchPlanOnFinalButtonRead;
      }
      const indices=f.buttonIndices??{};
      const side=isAc?'ac':'dc';
      return Object.hasOwn(indices,side)?indices[side]:2;
    };
    export const setPowerBtnIdx=async(ac,index)=>{
      const f=window.__fixture;(f.buttonMutations??=[]).push('index');
      (f.buttonIndices??={})[ac?'ac':'dc']=index;
      return {saved:true};
    };
    export const getActiveScheme=async()=>{
      const f=window.__fixture;
      f.buttonPlanReadCount=(f.buttonPlanReadCount??0)+1;
      const scheme=f.buttonPlanReads?.shift()??f.activeButtonPlan??PW.YEMAN;
      if(f.holdButtonPlanRead){f.holdButtonPlanRead=false;await new Promise(resolve=>f.releaseButtonPlanRead=resolve);}
      return scheme;
    };
    export const reactivateCurrentScheme=async(_submitted,_scheme,isCurrent,verifyButtons,verifyBeforeRefresh,verifyAtDispatch)=>{
      const f=window.__fixture;
      if(isCurrent&&!isCurrent())throw Error('fixture activation retired');
      await verifyButtons?.();
      await verifyBeforeRefresh?.();
      if(f.buttonChangeBeforeDispatch){Object.assign(f.buttonIndices,f.buttonChangeBeforeDispatch);delete f.buttonChangeBeforeDispatch;}
      if(f.timeoutChangeBeforeDispatch){Object.assign(f,f.timeoutChangeBeforeDispatch);delete f.timeoutChangeBeforeDispatch;}
      await verifyAtDispatch?.();
      if(isCurrent&&!isCurrent())throw Error('fixture activation retired');
      (f.buttonMutations??=[]).push('activate');
      if(f.holdButtonActivation)await new Promise(resolve=>f.releaseButtonActivation=resolve);
      if(f.activationFails)throw Error('fixture activation failed');
      if(f.timeoutAfterActivation!==undefined){f.dcSleepSeconds=f.timeoutAfterActivation;delete f.timeoutAfterActivation;}
      if(f.switchPlanAfterButtonActivation){
        f.switchPlanOnFinalButtonRead=f.switchPlanAfterButtonActivation;
        delete f.switchPlanAfterButtonActivation;
      }
    };
    export const captureSleepPowerWrite=(options={},bindPublication=false)=>{
      const p=window.__fixture.sharedPower;
      return {...options,powerAdmission:{expectedPowerGeneration:p.generation,expectedPowerSuspendSerial:p.suspendSerial,
        expectedPowerNotificationSequence:p.observedNotificationSequence},
        publicationBinding:bindPublication&&p.hardwareWritesAllowed?{revision:p.publicationRevision,key:'fixture'}:null};
    };
    export const assertPowerButtonPolicy=async()=>{};
    export const assertPowerButtonBattery=async()=>{if(window.__fixture.buttonBatteryConfirmed===false)throw Error('fixture battery not confirmed');};
    export const readSleepTimeoutPolicyConflict=async()=>window.__fixture.timeoutPolicyConflict??null;
    export const readHibernateState=async(signal)=>{const f=window.__fixture;const read=()=>({enabledKnown:f.hibernateEnabled!==null,enabled:f.hibernateEnabled,supportedKnown:f.hibernateSupport!==null,supported:f.hibernateSupport!==false,fullS4Available:f.fullS4Available,modernStandbySupported:f.modernStandbySupported,traditionalS3Supported:f.traditionalS3Supported});f.hibernateStateReads=(f.hibernateStateReads||0)+1;const held=f.snapshotHibernateStateOnRead?read():null;if(f.holdHibernateState){f.holdHibernateState=false;f.heldHibernateSignal=signal;await new Promise(resolve=>f.releaseHibernateState=resolve);}return held??read();};
    export const setHibernateSize=async(size)=>{const f=window.__fixture;f.hibernateSizeWrites++;f.hibernateSize=size;if(f.dropHibernateSizeAck){if(f.loseFullS4OnSizeWrite)f.fullS4Available=false;throw Error('fixture size write receipt lost');}return {saved:true,applied:true};};
    export async function readTotalMemoryGB(){const f=window.__fixture;const size=f.memoryGB??16;if(f.holdMemoryRead){f.holdMemoryRead=false;await new Promise(resolve=>f.releaseMemoryRead=resolve);}return size;}
    export async function readHibernateSize(signal?: AbortSignal){
      const f=window.__fixture;
      const size=f.hibernateSize;
      f.hibernateSizeReads++;
      if(f.holdHibernateSize){
        f.holdHibernateSize=false;
        f.heldHibernateSizeSignal=signal;
        await new Promise(resolve=>f.releaseHibernateSize=resolve);
      }
      return size;
    }
    export async function setHibernate(enabled){const f=window.__fixture;f.hibernateWrites++;if(f.hibernateHold)await new Promise(resolve=>f.releaseHibernate=resolve);if(f.hibernateReject)throw Error('blocked in fixture');f.hibernateEnabled=enabled;f.fullS4Available=enabled;if(f.dropHibernateAck)throw Error('fixture S4 receipt lost');return {exitCode:0};}
    export const readSleepTimeouts=async()=>{
      const f=window.__fixture;f.timeoutReads=(f.timeoutReads||0)+1;
      const read=()=>Object.fromEntries(['acScreen','dcScreen','acSleep','dcSleep','acHibernate','dcHibernate'].map(key=>[
        key,timeoutSecondsToMinutes(f[key+'Seconds']===undefined?0:f[key+'Seconds']),
      ]));
      const snapshot=f.snapshotTimeoutRead?read():null;
      if(f.holdTimeoutRead){f.holdTimeoutRead=false;await new Promise(resolve=>f.releaseTimeoutRead=resolve);}
      return snapshot??read();
    };
    export const setSleepTimeout=async(field,ac,minutes)=>{
      const f=window.__fixture;(f.timeoutWrites??=[]).push({field,ac,minutes});
      f[(ac?'ac':'dc')+field[0].toUpperCase()+field.slice(1)+'Seconds']=minutes*60;
      if(f.holdTimeoutAck)await new Promise(resolve=>f.releaseTimeoutAck=resolve);
      if(f.timeoutDropAck)throw Error('fixture timeout write receipt lost');
      if(f.timeoutSavedApplyFails)throw Object.assign(Error('fixture saved but not applied'),{sleepTimeoutApplyUnconfirmed:true});
      return {saved:true,applied:!f.timeoutSavedWithoutApply};
    };
  `,
  '@/bridge/ipc':`
    export const isNativeRuntime=true;
    export function emitNativeEvent(event,data){if(event==='keyFeedback.sound')window.__fixture.feedback.push({event,data});}
    export function on(event,handler){const listener=e=>handler(e.detail);window.addEventListener('ipc:'+event,listener);return ()=>window.removeEventListener('ipc:'+event,listener);}

    export async function invoke(method,args,options){
      const f=window.__fixture;
      if(method==='power.lifecycle'){f.sharedPowerReads=(f.sharedPowerReads||0)+1;return f.sharedPower;}
      if(method==='sleepGuard.setConfig'){
        const {powerScope,powerPublicationRevision,...patch}=args;
        f.guardWrites.push(patch);
        (f.guardWritePermits??=[]).push({powerScope,powerPublicationRevision});
        if(JSON.stringify(powerScope)!==JSON.stringify([f.sharedPower.generation,f.sharedPower.suspendSerial,f.sharedPower.observedNotificationSequence])||
            powerPublicationRevision!==f.sharedPower.publicationRevision||f.sharedPower.hardwareWritesAllowed!==true)
          throw Error('fixture rejected stale sleep protection permit');
        Object.assign(f.guard,patch);
        if(f.holdGuardAck){f.holdGuardAck=false;await new Promise(resolve=>f.releaseGuardAck=resolve);}
        if(f.dropGuardAck){f.dropGuardAck=false;throw Error('fixture lost sleep protection receipt');}
        return true;
      }
      if(method.startsWith('sleep.staticWake.')){
        f.staticCalls.push({method,args});
        if(method==='sleep.staticWake.get'){
          if(args.requestId&&f.staticReceiptReadBlocked){f.staticReceiptReadFailures=(f.staticReceiptReadFailures||0)+1;throw Error('fixture receipt read failed');}
          const status={...f.staticStatus,...(args.requestId?{operation:f.staticOverride||f.staticOperations[args.requestId]||{requestId:args.requestId,action:'',state:'unknown'}}:{})};
          if(!args.requestId&&f.staticHoldNextStatus){
            f.staticHoldNextStatus=false;
            f.staticHeldStatusSignal=options?.signal;
            await new Promise(resolve=>f.staticReleaseStatus=resolve);
          }
          if(args.requestId&&f.staticHoldNextReceipt){
            f.staticHoldNextReceipt=false;
            f.staticHeldReceiptSignal=options?.signal;
            if(await new Promise(resolve=>f.staticReleaseReceipt=resolve))throw Error('fixture held receipt read failed');
          }
          return status;
        }
        const action=method.endsWith('.scan')?'scan':'restore',requestId=args.requestId;
        f.staticStatusAbortedAtAction=f.staticHeldStatusSignal?.aborted;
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
      if(f.dropWakePasswordAck)throw Error('fixture wake-password receipt lost');
      return {ok:true,known:true,enabled:args.enabled,mixed:false,ac:f.ac,dc:f.dc,win32Error:0,rollbackOk:true,reactivated:!f.inactivePasswordPlan&&!f.reactivationError,reactivationError:f.reactivationError??0,preferenceSaved:!f.failPreferenceSave};
    }
  `,
};
const bundle=await build({
  stdin:{resolveDir:root,loader:'ts',contents:`
    import {createApp,ref} from 'vue';import Page from './src/views/SleepGuardView.vue';
    import {bindKeyFeedbackDocument,withKeyFeedbackInputPower} from '@/bridge/keyFeedback';
    import {getSharedPowerLifecycle,onSharedPowerLifecycle} from '@/bridge/powerLifecycleState';
    window.__currentSharedPower=()=>getSharedPowerLifecycle();
    const preference=JSON.parse(sessionStorage.getItem('wake-password-preference')||'false');
    window.__fixture={preference,ac:Number(preference),dc:Number(preference),invokes:[],guardWrites:[],guardReads:0,guard:{enabled:true,mode:'custom',suspended:0,pauseGameOnSleep:true,retryOnEntryFailure:true,retryOnNonUserWake:true,steamOverlayOffFix:true,joyXoffAutoClose:true}};
    Object.assign(window.__fixture,{hibernateEnabled:true,hibernateWrites:0,hibernateSize:50,hibernateSizeReads:0,hibernateSizeWrites:0,feedback:[]});
    if(${hibernateSizeScopeOnly})window.__fixture.fullS4Available=true;
    if(${fullHibernateRepairOnly})window.__fixture.fullS4Available=false;
    if(${keyFeedbackOnly||hibernateSizeScopeOnly})bindKeyFeedbackDocument('sleep-fixture',{sound:true,volume:100,vibration:false,intensity:1});
    Object.assign(window.__fixture,{staticEnabled:true,sleepSettings:{sleepPowerPlanOptimizationEnabled:true,staticWakeAutoScanEnabled:true},staticCalls:[],staticPreferenceWrites:[],staticOperations:{},staticStatus:{enabled:true,phase:'idle',lastScanEpoch:0,devices:0,software:0,timers:0,protectedDevices:0,failed:0,restorePending:0,diagnosticSourceReady:true,lastError:''}});
    window.__fixture.sharedPower={phase:'ready',generation:3,known:true,hardwareWritesAllowed:true,inputReady:true,suspendSerial:2,observedNotificationSequence:4,publicationRevision:4};
    if(new URLSearchParams(location.search).has('initialPowerPending'))window.__fixture.sharedPower.hardwareWritesAllowed=false;
    if(new URLSearchParams(location.search).has('holdInitialGuardRead'))Object.assign(window.__fixture,{holdGuardRead:true,snapshotGuardRead:true});
    if(new URLSearchParams(location.search).has('holdInitialPlanPreference'))window.__fixture.holdPlanPreferenceRead=true;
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
  async function verifyHibernateSizeAfterSwitchWrite(toggle, confirm){
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.fullS4Available=true;
      f.hibernateSize=60;
      f.holdHibernateSize=true;
      delete f.releaseHibernateSize;
      window.__publishStaticPower({generation:f.sharedPower.generation+1,suspendSerial:f.sharedPower.suspendSerial+1});
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateSize==='function');
    const readsBeforeClose=await page.evaluate(()=>window.__fixture.hibernateSizeReads);
    await toggle.click();
    await page.evaluate(()=>{window.__fixture.hibernateSize=75;});
    await confirm.getByRole('button',{name:'确认关闭',exact:true}).click();
    await confirm.waitFor({state:'detached'});
    await page.waitForFunction(n=>window.__fixture.hibernateSizeReads===n+1,readsBeforeClose,{timeout:1500});
    const beforeLateRead=await page.evaluate(()=>window.__fixture.hibernateSizeReads);
    await page.evaluate(async()=>{
      window.__fixture.releaseHibernateSize();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    assert.match(await toggle.locator('xpath=ancestor::*[contains(@class,"toggle-row")]').locator('.toggle-desc').innerText(),/休眠已关闭/);
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateSizeReads),beforeLateRead);
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.hibernateSizeWrites]),[1,0]);
    assert.deepEqual(errors,[]);
    cases.push('Closing S4 retires an in-flight size receipt in the same power scope and reads the post-write value without an extra write');
  }
  if(hibernateSizeScopeOnly && process.argv.includes('--hibernate-size-after-switch-write')){
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    const toggle=page.getByRole('switch',{name:'系统休眠开关',exact:true});
    const confirm=page.getByRole('alertdialog',{name:'关闭系统休眠确认'});
    await toggle.and(page.locator('[aria-checked="true"]:enabled')).waitFor();
    await verifyHibernateSizeAfterSwitchWrite(toggle, confirm);
    const report={suite:'hibernate-size-after-switch-write',cases,pageErrors:errors,realWindowsWrites:0};
    if(!receiptOnly) fs.writeFileSync(path.join(out,'hibernate-size-after-switch-write.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
  } else if(hibernateSizeScopeOnly){
    await page.goto('http://127.0.0.1:'+server.address().port+'/?holdInitialGuardRead');
    const pauseGame=page.getByRole('switch',{name:'睡眠暂停游戏',exact:true});
    await page.waitForFunction(()=>typeof window.__fixture.releaseGuardRead==='function');
    assert(await pauseGame.isDisabled());
    const guardReads=await page.evaluate(()=>{
      const f=window.__fixture;
      const before=f.guardReads;
      const power=window.__currentSharedPower();
      f.guard.pauseGameOnSleep=false;
      window.__publishStaticPower({generation:power.generation+1,suspendSerial:power.suspendSerial+1});
      if(window.__currentSharedPower().generation!==power.generation+1)throw Error('New Ready was not accepted');
      return before;
    });
    await pauseGame.and(page.locator('[aria-checked="false"]:enabled')).waitFor({timeout:2500});
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.guardReads,window.__fixture.guardWrites.length]),[guardReads+1,0]);
    await page.evaluate(async()=>{
      window.__fixture.releaseGuardRead();
      await new Promise(resolve=>setTimeout(resolve,0));
    });
    assert(await pauseGame.isEnabled());
    assert.equal(await pauseGame.getAttribute('aria-checked'),'false');
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.guardReads,window.__fixture.guardWrites.length]),[guardReads+1,0]);
    cases.push('A new Ready scope reads protection options while the old request is held; the late reply cannot change them');
    await page.goto('http://127.0.0.1:'+server.address().port+'/?holdInitialGuardRead');
    await page.waitForFunction(()=>typeof window.__fixture.releaseGuardRead==='function');
    const publicationGuardReads=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower();
      const before=f.guardReads;
      f.guard.pauseGameOnSleep=false;
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      const current=window.__currentSharedPower();
      if(current.publicationRevision!==power.publicationRevision+1 ||
          current.observedNotificationSequence!==power.observedNotificationSequence ||
          current.admissionRevision!==power.admissionRevision)throw Error('Expected a publication-only Ready update');
      return before;
    });
    await pauseGame.and(page.locator('[aria-checked="false"]:enabled')).waitFor({timeout:2500});
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.guardReads,window.__fixture.guardWrites.length]),[publicationGuardReads+1,0]);
    await page.evaluate(async()=>{
      window.__fixture.releaseGuardRead();
      await new Promise(resolve=>setTimeout(resolve,0));
    });
    assert.equal(await pauseGame.getAttribute('aria-checked'),'false');
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.guardReads,window.__fixture.guardWrites.length]),[publicationGuardReads+1,0]);
    cases.push('A publication-only Ready update reads protection settings while the original read is held and ignores its late result');
    const rememberedPassword=page.getByRole('switch',{name:'唤醒需要密码',exact:true});
    await rememberedPassword.and(page.locator('[aria-checked="false"]:enabled')).waitFor();
    const readyGuardReads=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower(),before=f.guardReads;
      f.guard.pauseGameOnSleep=true;
      f.preference=true;
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      return before;
    });
    await pauseGame.and(page.locator('[aria-checked="true"]:enabled')).waitFor({timeout:2500});
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.guardReads,window.__fixture.guardWrites.length]),[readyGuardReads+1,0]);
    cases.push('A publication-only Ready update refreshes an already displayed pause-game preference without saving');
    assert.equal(await rememberedPassword.getAttribute('aria-checked'),'true');
    assert.deepEqual(await page.evaluate(()=>window.__fixture.invokes),[]);
    cases.push('The same Ready read refreshes the remembered wake-password preference before any password operation');
    await page.goto('http://127.0.0.1:'+server.address().port);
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
    const capabilityReads=await page.evaluate(()=>{
      const f=window.__fixture;f.snapshotHibernateStateOnRead=true;f.holdHibernateState=true;window.__refresh();return f.hibernateStateReads;
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    assert(await entryRetry.isDisabled());
    const [oldPower,newPower]=await page.evaluate(()=>{
      const f=window.__fixture;
      const before=window.__currentSharedPower();
      f.sharedPower={...f.sharedPower,publicationRevision:f.sharedPower.publicationRevision+1};
      f.modernStandbySupported=false;
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      const after=window.__currentSharedPower();
      f.releaseHibernateState();
      delete f.releaseHibernateState;
      return [before,after];
    });
    assert.equal(newPower.publicationRevision,oldPower.publicationRevision+1,'The real bridge must accept the new Ready publication');
    for(const key of ['generation','suspendSerial','observedNotificationSequence','admissionRevision','hardwareWritesAllowed'])
      assert.equal(newPower[key],oldPower[key],key);
    assert.equal(newPower.hardwareWritesAllowed,true);
    await entryHint.filter({hasText:'不适用于 S3 睡眠或 S4 休眠'}).waitFor({timeout:2500});
    assert(await entryRetry.isDisabled());
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateStateReads),capabilityReads+2,'One retired and one replacement capability read');
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.guardWrites.length,window.__fixture.hibernateWrites]),[0,0]);
    await page.evaluate(()=>{const f=window.__fixture;delete f.snapshotHibernateStateOnRead;f.modernStandbySupported=true;window.__refresh();});
    await entryRetry.and(page.locator('button:enabled')).waitFor();
    cases.push('A same-scope Ready publication hands off the S0/S4 capability read without changing any setting');
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    const displayedCapabilityReads=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower(),before=f.hibernateStateReads;
      f.fullS4Available=false;
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      return before;
    });
    await page.getByRole('status',{name:'完整 S4 休眠状态'}).filter({hasText:'当前没有可用的完整休眠文件'}).waitFor({timeout:2500});
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.hibernateStateReads,f.hibernateWrites,f.hibernateSizeWrites];
    }),[displayedCapabilityReads+1,0,0]);
    await page.evaluate(()=>{window.__fixture.fullS4Available=true;});
    await page.getByRole('button',{name:'睡眠保护',exact:true}).click();
    cases.push('A same-scope Ready publication refreshes already displayed S4 capability without writing hibernate settings');
    const churnReads=await page.evaluate(()=>{
      const f=window.__fixture;f.holdHibernateState=true;window.__refresh();return f.hibernateStateReads;
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    const advanceCapabilityPublication=async(holdReplacement)=>page.evaluate(hold=>{
      const f=window.__fixture;
      f.holdHibernateState=hold;
      f.sharedPower={...f.sharedPower,publicationRevision:f.sharedPower.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      const release=f.releaseHibernateState;
      delete f.releaseHibernateState;
      release();
      return window.__currentSharedPower().publicationRevision===f.sharedPower.publicationRevision;
    },holdReplacement);
    assert(await advanceCapabilityPublication(true));
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    assert(await advanceCapabilityPublication(false));
    assert.deepEqual(await page.evaluate(async()=>{
      await new Promise(resolve=>setTimeout(resolve,0));
      const f=window.__fixture;return [f.hibernateStateReads,f.guardWrites.length,f.hibernateWrites];
    }),[churnReads+2,0,0],'Publication churn must not create a third capability read or any setting write');
    await entryHint.filter({hasText:'睡眠能力待确认'}).waitFor();
    assert(await entryRetry.isDisabled());
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    await page.getByRole('button',{name:'重新读取休眠状态',exact:true}).click();
    await page.getByRole('button',{name:'睡眠保护',exact:true}).click();
    await entryRetry.and(page.locator('button:enabled')).waitFor();
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateStateReads),churnReads+3);
    cases.push('Consecutive same-scope Ready publications allow one follow-up; the read-only retry resolves the pending capability');
    const scopeCapabilityReads=await page.evaluate(()=>{
      const f=window.__fixture;
      f.snapshotHibernateStateOnRead=true;f.holdHibernateState=true;window.__refresh();return f.hibernateStateReads;
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateState==='function');
    await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower();
      f.modernStandbySupported=false;
      window.__publishStaticPower({phase:'suspended',generation:power.generation+1,suspendSerial:power.suspendSerial+1,hardwareWritesAllowed:false,inputReady:false});
    });
    assert.equal(await page.evaluate(()=>window.__fixture.heldHibernateSignal?.aborted),true,
      'suspend must cancel the old page-owned hibernate read before the next Ready');
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateStateReads),scopeCapabilityReads+1);
    await page.evaluate(()=>window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true}));
    await entryHint.filter({hasText:'不适用于 S3 睡眠或 S4 休眠'}).waitFor({timeout:2500});
    await page.evaluate(async()=>{
      const f=window.__fixture;f.releaseHibernateState();delete f.releaseHibernateState;delete f.snapshotHibernateStateOnRead;
      await new Promise(resolve=>setTimeout(resolve,0));
    });
    assert(await entryRetry.isDisabled());
    assert.match(await entryHint.innerText(),/不适用于 S3 睡眠或 S4 休眠/);
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.hibernateStateReads,f.hibernateWrites,f.guardWrites.length];
    }),[scopeCapabilityReads+2,0,0]);
    cases.push('A new Ready scope reads S0/S4 capability while an old request is held; the late S0 grant cannot reopen the repair switch');
    await page.evaluate(()=>{
      const f=window.__fixture;f.modernStandbySupported=true;f.hibernateEnabled=null;f.fullS4Available=null;f.holdHibernateState=true;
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
    await s4Size.focus();
    await s4Size.evaluate(input=>{
      window.__fixture.sizeEditEnds=0;
      input.addEventListener('gp:slider-edit-end',()=>window.__fixture.sizeEditEnds++);
    });
    await page.keyboard.down('ArrowRight');
    assert(Number(await s4Size.inputValue())>50);
    await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower();
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      if(window.__currentSharedPower().publicationRevision!==power.publicationRevision+1)throw Error('New Ready publication was not accepted');
    });
    await page.waitForFunction(()=>{
      const slider=document.querySelector('[aria-label="休眠文件大小"]');
      return slider&&!slider.disabled&&slider.value==='50';
    });
    await page.keyboard.up('ArrowRight');
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.sizeEditEnds,window.__fixture.hibernateSizeWrites]),[0,0]);
    cases.push('A Ready publication invalidates an armed size slider through the delayed keyboard release');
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
    await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower();
      f.hibernateSize=null;
      window.__publishStaticPower({generation:power.generation+1,suspendSerial:power.suspendSerial+1});
    });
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
    const displayedSizeReads=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower(),before=f.hibernateSizeReads;
      f.hibernateSize=50;
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      if(window.__currentSharedPower().publicationRevision!==power.publicationRevision+1)throw Error('New Ready publication was not accepted');
      return before;
    });
    await page.getByText('预计占用 8.0 GB',{exact:true}).waitFor({timeout:2500});
    assert(await s4Size.isEnabled());
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.hibernateSizeReads,f.hibernateWrites,f.hibernateSizeWrites];
    }),[displayedSizeReads+1,0,0]);
    cases.push('A same-scope Ready publication refreshes displayed hibernate size and its estimate without writing settings');
    await page.evaluate(()=>{const f=window.__fixture;f.hibernateSize=null;f.holdMemoryRead=true;window.__refresh();});
    await page.waitForFunction(()=>typeof window.__fixture.releaseMemoryRead==='function');
    const retrySize=page.getByRole('button',{name:'重新读取休眠文件大小'});
    await retrySize.waitFor({timeout:2500});
    assert(await s4Size.isDisabled());
    assert(await page.locator('.sleep-hibernate-size').getByText('未读取',{exact:true}).isVisible());
    await page.evaluate(()=>{window.__fixture.hibernateSize=75;});
    await retrySize.click();
    await retrySize.waitFor({state:'hidden'});
    await page.getByText('预计占用 12.0 GB',{exact:true}).waitFor();
    await page.evaluate(()=>window.__fixture.releaseMemoryRead());
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.hibernateSizeWrites]),[0,0]);
    cases.push('An unknown S4 size and explicit read-only recovery do not wait for unrelated memory IPC');
    for(const nextGeneration of [true,false]){
      await page.evaluate(()=>{window.__fixture.hibernateSize=null;window.__refresh();});
      await retrySize.waitFor();
      const sizeReads=await page.evaluate(()=>{
        const f=window.__fixture;
        f.hibernateSize=50;f.holdHibernateSize=true;delete f.releaseHibernateSize;
        return f.hibernateSizeReads;
      });
      await retrySize.click();
      await page.waitForFunction(()=>typeof window.__fixture.releaseHibernateSize==='function');
      await page.evaluate(nextGeneration=>{
        const f=window.__fixture,power=window.__currentSharedPower();
        f.hibernateSize=75;
        if(nextGeneration) {
          window.__publishStaticPower({generation:power.generation+1,suspendSerial:power.suspendSerial+1});
          if(window.__currentSharedPower().generation!==power.generation+1)throw Error('New Ready was not accepted');
        } else {
          f.sharedPower={...power,publicationRevision:power.publicationRevision+1};
          window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
          if(window.__currentSharedPower().publicationRevision!==power.publicationRevision+1)throw Error('New Ready publication was not accepted');
        }
      },nextGeneration);
      const currentSize=page.getByText('预计占用 12.0 GB',{exact:true});
      await currentSize.waitFor({timeout:2500});
      assert.equal(await page.evaluate(()=>window.__fixture.heldHibernateSizeSignal?.aborted),true);
      await page.evaluate(async()=>{window.__fixture.releaseHibernateSize();await new Promise(resolve=>setTimeout(resolve,0));});
      assert(await currentSize.isVisible());
      assert(await s4Size.isEnabled());
      assert.deepEqual(await page.evaluate(()=>{
        const f=window.__fixture;return [f.hibernateSizeReads,f.hibernateWrites,f.hibernateSizeWrites];
      }),[sizeReads+2,0,0]);
      cases.push(`${nextGeneration?'A new Ready scope':'A same-scope Ready publication'} reads the current S4 file size while an old retry is held and ignores the late estimate`);
    }
    const acMenu=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
    const dcMenu=page.getByRole('button',{name:'电池时电源按钮操作',exact:true});
    const rereadButtons=page.getByRole('button',{name:'重新读取电源键设置',exact:true});
    const beforeIndependentRefresh=await page.evaluate(()=>{
      const f=window.__fixture;
      f.holdGuardRead=true;
      f.buttonIndices={ac:0,dc:3};
      f.hibernateSize=60;
      window.__refresh();
      return f.timeoutReads;
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseGuardRead==='function');
    await page.getByText('预计占用 9.6 GB',{exact:true}).waitFor({timeout:2500});
    await page.waitForFunction(before=>window.__fixture.timeoutReads===before+1&&
      document.querySelector('[aria-label="插电时电源按钮操作"]')?.textContent.includes('睡眠'),beforeIndependentRefresh);
    assert.match(await dcMenu.innerText(),/关闭屏幕/);
    await page.getByRole('button',{name:'睡眠保护',exact:true}).click();
    const s0ButtonScope=page.getByRole('status',{name:'S0 自动补救的电源键条件',exact:true});
    const scopeText=await s0ButtonScope.innerText();
    assert.match(scopeText,/插电（AC）：保存为「睡眠」/);
    assert.match(scopeText,/插电（AC）：保存为「睡眠」。仍须有本轮由实体电源键发起 S0 睡眠的证据。/);
    assert.match(scopeText,/电池（DC）：保存为「关闭屏幕」。该动作不符合 S0 自动补救的按键条件。/);
    assert.match(scopeText,/不是当前供电或 Windows 生效动作/);
    assert.doesNotMatch(scopeText,/满足按键设置条件/);
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    cases.push('Mixed AC/DC button settings are labeled as saved plan values, not effective action or S0 retry admission');
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.guardWrites.length,f.buttonMutations?.length??0,f.timeoutWrites?.length??0,f.hibernateSizeWrites];
    }),[0,0,0,0]);
    await page.evaluate(()=>{const f=window.__fixture;f.releaseGuardRead();delete f.buttonIndices;});
    cases.push('Power-button, idle-timeout and S4 size readbacks complete while protection settings IPC is held');
    await page.evaluate(()=>{
      const f=window.__fixture;f.memoryGB=20;f.holdTimeoutRead=true;window.__refresh();
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseTimeoutRead==='function');
    await page.getByText('预计占用 12.0 GB',{exact:true}).waitFor({timeout:2500});
    await page.evaluate(()=>window.__fixture.releaseTimeoutRead());
    cases.push('The hibernation estimate uses the current memory read while idle-timeout IPC is held');
    await page.getByRole('button',{name:'空闲超时',exact:true}).click();
    const timeoutReadsBeforeReady = await page.evaluate(()=>{
      const f=window.__fixture;
      delete f.releaseTimeoutRead;
      f.holdTimeoutRead=true;
      window.__refresh();
      return f.timeoutReads;
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseTimeoutRead==='function');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.acSleepSeconds=45;
      f.dcSleepSeconds=90;
      f.sharedPower={...f.sharedPower,publicationRevision:f.sharedPower.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      f.releaseTimeoutRead();
    });
    const refreshedAc=page.getByRole('button',{name:'已接通电源：进入睡眠超时',exact:true});
    const refreshedDc=page.getByRole('button',{name:'使用电池：进入睡眠超时',exact:true});
    await refreshedAc.and(page.locator('button:enabled')).filter({hasText:'45 秒'}).waitFor({timeout:2500});
    assert.equal(await refreshedDc.innerText(),'1 分钟 30 秒');
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.timeoutReads,f.timeoutWrites?.length??0,f.buttonMutations?.length??0];
    }),[timeoutReadsBeforeReady+2,0,0]);
    const timeoutScopeReads=await page.evaluate(()=>{
      const f=window.__fixture;delete f.releaseTimeoutRead;
      f.snapshotTimeoutRead=true;f.holdTimeoutRead=true;window.__refresh();return f.timeoutReads;
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseTimeoutRead==='function');
    await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower();
      f.acSleepSeconds=75;f.dcSleepSeconds=120;
      window.__publishStaticPower({generation:power.generation+1,suspendSerial:power.suspendSerial+1});
      if(window.__currentSharedPower().generation!==power.generation+1)throw Error('New Ready was not accepted');
    });
    await refreshedAc.and(page.locator('button:enabled')).filter({hasText:'1 分钟 15 秒'}).waitFor({timeout:2500});
    await page.evaluate(async()=>{
      const f=window.__fixture;f.releaseTimeoutRead();delete f.snapshotTimeoutRead;
      await new Promise(resolve=>setTimeout(resolve,0));
    });
    assert.equal(await refreshedAc.innerText(),'1 分钟 15 秒');
    assert.equal(await refreshedDc.innerText(),'2 分钟');
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.timeoutReads,f.timeoutWrites?.length??0,f.buttonMutations?.length??0];
    }),[timeoutScopeReads+2,0,0]);
    cases.push('A new Ready scope confirms current AC/DC idle timeouts while the old request is held, with no settings writes');
    const displayedTimeoutReads=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower(),before=f.timeoutReads;
      f.acSleepSeconds=30;
      f.dcSleepSeconds=60;
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      return before;
    });
    await refreshedAc.and(page.locator('button:enabled')).filter({hasText:'30 秒'}).waitFor({timeout:2500});
    assert.equal(await refreshedDc.innerText(),'1 分钟');
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.timeoutReads,f.timeoutWrites?.length??0,f.buttonMutations?.length??0];
    }),[displayedTimeoutReads+1,0,0]);
    cases.push('A same-scope Ready publication refreshes displayed AC/DC idle timeouts without writes');
    await page.evaluate(()=>{const f=window.__fixture;delete f.acSleepSeconds;delete f.dcSleepSeconds;window.__refresh();});
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    cases.push('A same-scope Ready publication hands off a pending idle-timeout read exactly once with no settings write');
    await page.evaluate(()=>{
      const f=window.__fixture;f.memoryGB=24;f.holdMemoryRead=true;delete f.releaseMemoryRead;window.__refresh();
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseMemoryRead==='function');
    await page.evaluate(()=>{delete window.__fixture.memoryGB;window.__refresh();});
    const currentEstimate=page.getByText('预计占用 9.6 GB',{exact:true});
    await currentEstimate.waitFor();
    await page.evaluate(async()=>{
      window.__fixture.releaseMemoryRead();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    assert(await currentEstimate.isVisible());
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.guardWrites.length,f.buttonMutations?.length??0,f.timeoutWrites?.length??0,f.hibernateSizeWrites];
    }),[0,0,0,0]);
    cases.push('A superseded memory read cannot replace a newer S4 estimate, and neither refresh writes settings');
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
    await page.evaluate(()=>window.__publishStaticPower({phase:'suspended',generation:window.__currentSharedPower().generation+1,hardwareWritesAllowed:false,inputReady:false}));
    assert(await rereadButtons.isDisabled());
    assert(await acMenu.isDisabled());
    assert(await dcMenu.isDisabled());
    await page.evaluate(()=>window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true}));
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='重新读取电源键设置'&&!b.disabled));
    const buttonBox=await rereadButtons.boundingBox();
    assert(buttonBox&&buttonBox.x>=0&&buttonBox.x+buttonBox.width<=360);
    await page.setViewportSize({width:680,height:960});
    assert.deepEqual(await page.evaluate(()=>window.__fixture.buttonMutations??[]),[]);
    cases.push('A changed plan keeps both button values unconfirmed; explicit readback recovers both values without an index or plan write');
    await page.evaluate(()=>{
      const f=window.__fixture;
      delete f.releaseButtonPlanRead;
      f.holdButtonPlanRead=true;
      f.buttonPlanReads=['381b4222-f694-41f0-9685-ff5bb260df2e'];
    });
    await rereadButtons.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseButtonPlanRead==='function');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.buttonIndices={ac:3,dc:0};
      f.sharedPower={...f.sharedPower,publicationRevision:f.sharedPower.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      f.releaseButtonPlanRead();
    });
    await acMenu.and(page.locator('button:enabled')).filter({hasText:'关闭屏幕'}).waitFor({timeout:2500});
    assert.match(await dcMenu.innerText(),/睡眠/);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.buttonMutations??[]),[]);
    cases.push('A newer Ready publication for the same scope retires the old button read and confirms both indexes without any write');
    const readyButtonReads=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower(),before=f.buttonPlanReadCount;
      f.buttonIndices={ac:0,dc:3};
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      return before;
    });
    await acMenu.and(page.locator('button:enabled')).filter({hasText:'睡眠'}).waitFor({timeout:2500});
    assert.match(await dcMenu.innerText(),/关闭屏幕/);
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.buttonPlanReadCount,f.buttonMutations?.length??0];
    }),[readyButtonReads+2,0]);
    cases.push('A same-scope Ready publication rechecks already displayed button actions without writing or activating a plan');
    await page.evaluate(()=>{
      const f=window.__fixture;
      delete f.releaseButtonPlanRead;
      f.holdButtonPlanRead=true;
      f.buttonPlanReads=['381b4222-f694-41f0-9685-ff5bb260df2e'];
    });
    await rereadButtons.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseButtonPlanRead==='function');
    const planReads=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower(),before=f.buttonPlanReadCount;
      f.buttonIndices={ac:0,dc:3};
      window.__publishStaticPower({generation:power.generation+1,suspendSerial:power.suspendSerial+1});
      if(window.__currentSharedPower().generation!==power.generation+1)throw Error('New Ready was not accepted');
      return before;
    });
    await acMenu.and(page.locator('button:enabled')).filter({hasText:'睡眠'}).waitFor({timeout:2500});
    await page.evaluate(async()=>{window.__fixture.releaseButtonPlanRead();await new Promise(resolve=>setTimeout(resolve,0));});
    assert(await acMenu.isEnabled());
    assert.match(await acMenu.innerText(),/睡眠/);
    assert.match(await dcMenu.innerText(),/关闭屏幕/);
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;return [f.buttonPlanReadCount,f.buttonMutations?.length??0];
    }),[planReads+2,0]);
    cases.push('A new Ready scope reads the current AC/DC button actions while an old plan read is held, without writing or activating a plan');
    await page.evaluate(()=>{window.__fixture.buttonIndices={ac:0,dc:3};});
    await rereadButtons.click();
    await acMenu.and(page.locator('button:enabled')).filter({hasText:'睡眠'}).waitFor();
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
    const s4Switch=page.getByRole('switch',{name:'系统休眠开关',exact:true});
    await page.evaluate(()=>{const f=window.__fixture;f.hibernateSupport=null;f.hibernateEnabled=false;window.__refresh();});
    await page.waitForFunction(()=>document.querySelector('[aria-label="完整 S4 休眠状态"]').textContent.includes('S4 支持情况未知'));
    assert(await s4Switch.isDisabled(),'unknown support must not allow enabling an off S4 switch');
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateWrites),0);
    await page.evaluate(()=>{const f=window.__fixture;f.hibernateEnabled=true;window.__refresh();});
    await s4Switch.and(page.locator('[aria-checked="true"]')).waitFor();
    assert(await s4Switch.isEnabled(),'unknown capability must not block opting out of known enabled hibernation');
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateWrites),0);
    cases.push('Unknown S4 capability blocks enabling hibernation but preserves the off path for a confirmed enabled switch');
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
    if (!receiptOnly) await page.screenshot({path:path.join(out,'timeout-menu-360.png'),animations:'disabled'});
    await neverOption.click();
    await page.waitForFunction(()=>window.__fixture.timeoutWrites?.length===1);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.timeoutWrites),[{field:'hibernate',ac:true,minutes:0}]);
    assert.equal(await hibernateTimeout.innerText(),'从不');
    assert.equal(await page.evaluate(()=>window.__fixture.acHibernateSeconds),0);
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
    await page.evaluate(()=>{window.__fixture.timeoutChangeBeforeDispatch={dcSleepSeconds:180};});
    await retryApply.click();
    await page.getByText('空闲超时在重新应用前发生变化，未刷新电源方案。',{exact:true}).waitFor({timeout:2500});
    assert.equal(await dcSleepTimeout.innerText(),'3 分钟');
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),[2,beforeRetry+2]);
    cases.push('An external timeout change after the last scheme probe blocks dispatch without rewriting the index');
    await page.evaluate(()=>{window.__fixture.timeoutPolicyConflict='空闲超时应用未完成，系统策略限制了电池供电时的设置。';});
    await retryApply.click();
    const policyNotice=page.getByText('空闲超时应用未完成，系统策略限制了电池供电时的设置。',{exact:true});
    await policyNotice.waitFor();
    assert(!await policyNotice.evaluate(node=>node.classList.contains('is-ok')),'an incomplete power setting must not be styled as successful');
    assert(await retryApply.isVisible());
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),[2,beforeRetry+2]);
    cases.push('A conflicting policy leaves manual activation unconfirmed, displays a warning, and makes no plan or index write');
    await page.evaluate(()=>{delete window.__fixture.timeoutPolicyConflict;});
    await retryApply.click();
    await retryApply.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),[2,beforeRetry+3]);
    cases.push('A saved timeout survives failed activation and explicit retry only refreshes the current plan');
    await page.evaluate(()=>{window.__fixture.timeoutSavedApplyFails=false;});
    const selectDcTimeout=async(label)=>{
      await dcSleepTimeout.click();
      await page.evaluate(()=>{window.__fixture.feedback=[];});
      await dcTimeoutList.getByRole('option',{name:label,exact:true}).click();
      await dcSleepTimeout.filter({hasText:label}).waitFor();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    };
    const timeoutCues=()=>page.evaluate(()=>window.__fixture.feedback.map(record=>record.data.cue));
    await selectDcTimeout('10 分钟');
    assert.deepEqual(await timeoutCues(),['DefaultOk']);
    const writesBeforeLostAck=await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]);
    await page.evaluate(()=>{window.__fixture.timeoutDropAck=true;});
    await selectDcTimeout('5 分钟');
    await retryApply.waitFor();
    assert.deepEqual(await timeoutCues(),[]);
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),
      [writesBeforeLostAck[0]+1,writesBeforeLostAck[1]]);
    await retryApply.click();
    await retryApply.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),
      [writesBeforeLostAck[0]+1,writesBeforeLostAck[1]+1]);
    await page.evaluate(()=>{window.__fixture.timeoutDropAck=false;});
    cases.push('A missing idle-timeout write receipt with matching readback offers explicit activation without replaying the write');
    await page.evaluate(()=>{window.__fixture.holdTimeoutAck=true;window.__fixture.timeoutDropAck=true;});
    await dcSleepTimeout.click();
    await page.evaluate(()=>{window.__fixture.feedback=[];});
    await dcTimeoutList.getByRole('option',{name:'10 分钟',exact:true}).click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseTimeoutAck==='function');
    await page.evaluate(()=>{
      const f=window.__fixture;
      window.__publishStaticPower({generation:f.sharedPower.generation+1,suspendSerial:f.sharedPower.suspendSerial+1});
      f.releaseTimeoutAck();
    });
    await dcSleepTimeout.filter({hasText:'10 分钟'}).waitFor();
    await retryApply.waitFor();
    assert.deepEqual(await timeoutCues(),[]);
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.timeoutWrites.length,window.__fixture.buttonMutations.length]),
      [writesBeforeLostAck[0]+2,writesBeforeLostAck[1]+1]);
    await retryApply.click();
    await retryApply.waitFor({state:'hidden'});
    await page.evaluate(()=>{window.__fixture.holdTimeoutAck=false;window.__fixture.timeoutDropAck=false;});
    cases.push('Across a new power scope, only fresh readback can recover the lost idle-timeout save and offer explicit activation');
    await page.evaluate(()=>{window.__fixture.timeoutSavedWithoutApply=true;});
    await selectDcTimeout('15 分钟');
    await retryApply.waitFor();
    assert.deepEqual(await timeoutCues(),[],'saved-only timeout must not play the applied cue');
    cases.push('Only a confirmed applied idle timeout plays the success cue; saved-only remains visible and retryable');
    const beforeIncompleteRetry=await page.evaluate(()=>window.__fixture.buttonMutations.length);
    const dcScreenTimeout=page.getByRole('button',{name:'使用电池：关闭屏幕超时',exact:true});
    await page.evaluate(()=>{window.__fixture.dcScreenSeconds=null;window.__refresh();});
    await page.getByText('部分超时设置尚未确认。',{exact:true}).waitFor();
    assert.equal(await dcScreenTimeout.innerText(),'待确认');
    assert(await dcSleepTimeout.isEnabled());
    assert(await retryApply.isDisabled(),'a known partial read must block whole-plan timeout reactivation');
    await page.evaluate(()=>{window.__fixture.dcScreenSeconds=0;});
    await retryTimeout.click();
    await dcScreenTimeout.filter({hasText:'从不'}).waitFor();
    assert(await retryApply.isEnabled());
    assert.equal(await page.evaluate(()=>window.__fixture.buttonMutations.length),beforeIncompleteRetry);
    cases.push('Partial idle timeout readback blocks plan reactivation while known values stay editable and zero remains distinct');
    const beforeTimeoutPlanSwitch=await page.evaluate(()=>{
      const f=window.__fixture;
      delete f.releaseTimeoutRead;
      f.holdTimeoutRead=true;
      f.timeoutDropAck=true;
      return f.timeoutWrites.length;
    });
    await dcSleepTimeout.click();
    await page.evaluate(()=>{window.__fixture.feedback=[];});
    await dcTimeoutList.getByRole('option',{name:'20 分钟',exact:true}).click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseTimeoutRead==='function');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.activeButtonPlan='381b4222-f694-41f0-9685-ff5bb260df2e';
      f.releaseTimeoutRead();
    });
    await page.getByText('使用野蛮电源计划后可修改超时',{exact:true}).waitFor({timeout:2500});
    assert(await dcSleepTimeout.isDisabled());
    assert(await retryApply.isDisabled());
    assert.deepEqual(await timeoutCues(),[]);
    await page.evaluate(()=>{
      const f=window.__fixture;
      delete f.activeButtonPlan;
      f.timeoutDropAck=false;
      f.timeoutSavedWithoutApply=false;
      window.__refresh();
    });
    await dcSleepTimeout.filter({hasText:'20 分钟'}).and(page.locator('button:enabled')).waitFor();
    assert.equal(await page.evaluate(()=>window.__fixture.timeoutWrites.length),beforeTimeoutPlanSwitch+1);
    cases.push('A plan switch during lost timeout receipt readback retires the active-plan display and leaves the saved edit intact');
    await page.setViewportSize({width:680,height:960});
    await page.getByRole('button',{name:'按键与休眠',exact:true}).click();
    const acPowerButton=page.getByRole('button',{name:'插电时电源按钮操作',exact:true});
    await page.evaluate(()=>{window.__fixture.holdButtonActivation=true;});
    await acPowerButton.click();
    const acPowerMenu=page.locator('[id="'+await acPowerButton.getAttribute('aria-controls')+'"]');
    await page.evaluate(()=>{window.__fixture.feedback=[];});
    await acPowerMenu.getByRole('option',{name:'关闭屏幕',exact:true}).click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseButtonActivation==='function');
    assert.equal(await acPowerButton.innerText(),'关闭屏幕');
    assert.deepEqual(await timeoutCues(),[],'saved-only button index must not play the applied cue');
    await page.evaluate(()=>{const f=window.__fixture;f.holdButtonActivation=false;f.releaseButtonActivation();});
    await page.waitForFunction(()=>window.__fixture.feedback.some(record=>record.data.cue==='DefaultOk'));
    assert.deepEqual(await timeoutCues(),['DefaultOk']);
    cases.push('A saved power-button action plays confirmation only after its delayed plan activation');
    await page.evaluate(()=>{const f=window.__fixture;f.holdButtonActivation=true;delete f.releaseButtonActivation;});
    await acPowerButton.click();
    await page.evaluate(()=>{window.__fixture.feedback=[];});
    await acPowerMenu.getByRole('option',{name:'睡眠',exact:true}).click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseButtonActivation==='function');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.sharedPower={...f.sharedPower,publicationRevision:f.sharedPower.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      f.holdButtonActivation=false;
      f.releaseButtonActivation();
    });
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const retryButtonApply=page.getByRole('button',{name:'重新应用电源键设置',exact:true});
    assert(await retryButtonApply.isVisible(),'retired publication must not confirm a delayed button activation');
    assert(await retryButtonApply.isEnabled());
    assert.deepEqual(await timeoutCues(),[]);
    const powerButtonMutations=()=>page.evaluate(()=>window.__fixture.buttonMutations);
    const beforeButtonRetry=await powerButtonMutations();
    await retryButtonApply.click();
    await retryButtonApply.waitFor({state:'hidden'});
    assert.deepEqual(await powerButtonMutations(),[...beforeButtonRetry,'activate']);
    assert.deepEqual(await timeoutCues(),[]);
    cases.push('A delayed button activation cannot clear the warning after the original Ready publication changes; retry only refreshes the plan');
    const beforeExternalEdit=await powerButtonMutations();
    await page.evaluate(()=>{window.__fixture.buttonChangeBeforeDispatch={ac:0};});
    await acPowerButton.click();
    await page.evaluate(()=>{window.__fixture.feedback=[];});
    await acPowerMenu.getByRole('option',{name:'关闭屏幕',exact:true}).click();
    await page.waitForFunction(()=>!window.__fixture.buttonChangeBeforeDispatch);
    await retryButtonApply.waitFor({timeout:2500});
    await acPowerButton.filter({hasText:'睡眠'}).waitFor();
    assert.deepEqual(await powerButtonMutations(),[...beforeExternalEdit,'index']);
    assert.deepEqual(await timeoutCues(),[]);
    const rereadPartialButtons=page.getByRole('button',{name:'重新读取电源键设置',exact:true});
    const dcPowerButton=page.getByRole('button',{name:'电池时电源按钮操作',exact:true});
    await page.evaluate(()=>{window.__fixture.buttonIndices.dc=null;});
    await rereadPartialButtons.click();
    await dcPowerButton.filter({hasText:'未读取，可选择操作'}).waitFor();
    assert(await retryButtonApply.isDisabled(),'partial button readback must disable whole-plan reactivation');
    assert(await acPowerButton.isEnabled());
    assert(await dcPowerButton.isEnabled());
    assert.deepEqual(await powerButtonMutations(),[...beforeExternalEdit,'index']);
    await page.evaluate(()=>{window.__fixture.buttonIndices.dc=3;});
    await rereadPartialButtons.click();
    await dcPowerButton.filter({hasText:'关闭屏幕'}).waitFor();
    assert(await retryButtonApply.isEnabled());
    await retryButtonApply.click();
    await retryButtonApply.waitFor({state:'hidden'});
    assert.deepEqual(await powerButtonMutations(),[...beforeExternalEdit,'index','activate']);
    cases.push('A partial button readback keeps each side editable and blocks explicit plan refresh until a read-only retry confirms both sides');
    cases.push('An in-place button edit after the scheme probe blocks activation; explicit retry applies current indexes without rewriting them');
    const beforeEditDuringActivation=await powerButtonMutations();
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.holdButtonActivation=true;
      delete f.releaseButtonActivation;
    });
    await acPowerButton.click();
    await page.evaluate(()=>{window.__fixture.feedback=[];});
    await acPowerMenu.getByRole('option',{name:'关闭屏幕',exact:true}).click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseButtonActivation==='function');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.buttonIndices.ac=0;
      f.holdButtonActivation=false;
      f.releaseButtonActivation();
    });
    await acPowerButton.filter({hasText:'睡眠'}).waitFor({timeout:2500});
    assert(await retryButtonApply.isEnabled());
    assert.deepEqual(await timeoutCues(),[]);
    assert.deepEqual(await powerButtonMutations(),[...beforeEditDuringActivation,'index','activate']);
    await retryButtonApply.click();
    await retryButtonApply.waitFor({state:'hidden'});
    assert.deepEqual(await powerButtonMutations(),[...beforeEditDuringActivation,'index','activate','activate']);
    assert.deepEqual(await timeoutCues(),[]);
    cases.push('An in-place button edit during activation retires the applied cue and reads back the current index without rewriting it');
    const beforeRecoveredButton=await powerButtonMutations();
    await page.evaluate(()=>{window.__fixture.buttonIndices.dc=null;});
    await rereadPartialButtons.click();
    await dcPowerButton.filter({hasText:'未读取，可选择操作'}).waitFor();
    await acPowerButton.click();
    await acPowerMenu.getByRole('option',{name:'不操作',exact:true}).click();
    await acPowerButton.filter({hasText:'不操作'}).waitFor();
    await retryButtonApply.waitFor();
    await page.evaluate(()=>{window.__fixture.buttonIndices.dc=3;});
    await retryButtonApply.waitFor({state:'hidden'});
    await dcPowerButton.filter({hasText:'关闭屏幕'}).waitFor({timeout:2500});
    assert.deepEqual(await powerButtonMutations(),[...beforeRecoveredButton,'index','activate']);
    cases.push('Completed activation publishes the previously unreadable side from verified readback without writing it');
    const beforeFinalSchemeChange=await powerButtonMutations();
    await acPowerButton.click();
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.feedback=[];
      f.switchPlanAfterButtonActivation='381b4222-f694-41f0-9685-ff5bb260df2e';
    });
    await acPowerMenu.getByRole('option',{name:'睡眠',exact:true}).click();
    await page.waitForFunction(()=>!!window.__fixture.activeButtonPlan);
    await page.getByText('使用野蛮电源计划后可修改按键',{exact:true}).waitFor({timeout:2500});
    assert(await retryButtonApply.isDisabled());
    assert.deepEqual(await timeoutCues(),[]);
    assert.deepEqual(await powerButtonMutations(),[...beforeFinalSchemeChange,'index','activate']);
    await page.evaluate(()=>{delete window.__fixture.activeButtonPlan;});
    await rereadPartialButtons.click();
    await acPowerButton.filter({hasText:'睡眠'}).waitFor();
    await retryButtonApply.click();
    await retryButtonApply.waitFor({state:'hidden'});
    assert.deepEqual(await powerButtonMutations(),[...beforeFinalSchemeChange,'index','activate','activate']);
    cases.push('A plan switch during final button readback blocks confirmation until the current plan is read and explicitly reapplied');
    const toggle=page.getByRole('switch',{name:'系统休眠开关',exact:true});
    const confirm=page.getByRole('alertdialog',{name:'关闭系统休眠确认'});
    await toggle.click();
    await confirm.waitFor();
    const writesBeforeReady=await page.evaluate(()=>{
      const f=window.__fixture,power=window.__currentSharedPower(),before=f.hibernateWrites;
      f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      if(window.__currentSharedPower().publicationRevision!==power.publicationRevision+1)throw Error('New Ready publication was not accepted');
      return before;
    });
    await confirm.waitFor({state:'detached',timeout:2500});
    await toggle.and(page.locator('[aria-checked="true"]:enabled')).waitFor();
    assert.equal(await page.evaluate(()=>window.__fixture.hibernateWrites),writesBeforeReady);
    cases.push('A same-scope Ready publication dismisses the stale confirmation before any hibernate write');
    await verifyHibernateSizeAfterSwitchWrite(toggle, confirm);
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.hibernateEnabled=true;f.fullS4Available=true;f.dropHibernateSizeAck=true;
      window.__publishStaticPower({generation:f.sharedPower.generation+1,suspendSerial:f.sharedPower.suspendSerial+1});
    });
    await page.waitForFunction(()=>{const s=document.querySelector('[aria-label="休眠文件大小"]');return s&&!s.disabled&&s.value==='75';});
    await s4Size.press('ArrowRight');
    const confirmedSizeNotice=page.getByText('已重新确认所选休眠文件大小。',{exact:true});
    await confirmedSizeNotice.waitFor();
    assert(await confirmedSizeNotice.evaluate(node=>node.classList.contains('is-ok')));
    const confirmedSize=await s4Size.inputValue();
    assert(Number(confirmedSize)>75);
    assert.equal(Number(confirmedSize),await page.evaluate(()=>window.__fixture.hibernateSize));
    await page.evaluate(()=>{window.__fixture.loseFullS4OnSizeWrite=true;});
    await s4Size.press('ArrowRight');
    await page.getByText('已读回所选休眠文件大小，但完整 S4 休眠未确认。',{exact:true}).waitFor();
    assert(await s4Size.isDisabled());
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.hibernateSizeWrites]),[1,2]);
    assert.deepEqual(errors,[]);
    cases.push('Size readback after a lost write receipt only confirms full S4 when a fresh capability read agrees, without replaying the write');
    await page.evaluate(()=>{window.__fixture.dropHibernateAck=true;});
    await toggle.click();
    await page.evaluate(()=>{window.__fixture.feedback=[];});
    await confirm.getByRole('button',{name:'确认关闭',exact:true}).click();
    await page.getByText('已读回系统休眠为关闭，操作回执未确认。',{exact:true}).waitFor({timeout:2500});
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    assert.deepEqual(await timeoutCues(),[]);
    await toggle.click();
    await page.getByText('已读回完整 S4 休眠可用，操作回执未确认。',{exact:true}).waitFor({timeout:2500});
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    assert.deepEqual(await timeoutCues(),[]);
    assert.deepEqual(await page.evaluate(()=>[window.__fixture.hibernateWrites,window.__fixture.hibernateSizeWrites]),[3,2]);
    cases.push('Lost switch receipts show observed S4 state without success cues or replaying switch and size writes');
    await page.goto('http://127.0.0.1:'+server.address().port);
    const protectionTimeout=page.getByRole('switch',{name:'睡眠超时',exact:true});
    await pauseGame.and(page.locator('[aria-checked="true"]:enabled')).waitFor();
    await page.evaluate(()=>{
      const f=window.__fixture;f.guard.retryOnSleepTimeout=true;
      f.modernStandbySupported=false;f.traditionalS3Supported=true;window.__refresh();
    });
    await protectionTimeout.and(page.locator('[aria-checked="true"]:enabled')).waitFor();
    await protectionTimeout.click();
    await protectionTimeout.and(page.locator('[aria-checked="false"]:disabled')).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__fixture.guardWrites),[{mode:'custom',retryOnSleepTimeout:false}]);
    cases.push('An already saved S0 timeout repair can be turned off on S3 but cannot be turned back on');
    await page.evaluate(()=>{window.__fixture.holdGuardAck=true;window.__fixture.feedback=[];});
    await pauseGame.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseGuardAck==='function');
    assert.equal(await pauseGame.getAttribute('aria-checked'),'true');
    const retiredPublication=await page.evaluate(()=>{
      const f=window.__fixture,p=window.__currentSharedPower();
      f.sharedPower={...f.sharedPower,publicationRevision:p.publicationRevision+1};
      window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
      if(window.__currentSharedPower().publicationRevision!==p.publicationRevision+1)throw Error('new Ready rejected');
      f.releaseGuardAck();
      return p.publicationRevision;
    });
    await pauseGame.and(page.locator('[aria-checked="false"]:enabled')).waitFor();
    await page.evaluate(()=>{window.__fixture.dropGuardAck=true;});
    await pauseGame.click();
    await pauseGame.and(page.locator('[aria-checked="true"]:enabled')).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__fixture.guardWrites),[
      {mode:'custom',retryOnSleepTimeout:false},{mode:'custom',pauseGameOnSleep:false},{mode:'custom',pauseGameOnSleep:true},
    ]);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.guardWritePermits.slice(-2)),[
      {powerScope:[3,2,4],powerPublicationRevision:retiredPublication},
      {powerScope:[3,2,4],powerPublicationRevision:retiredPublication+1},
    ]);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.feedback),[]);
    cases.push('Retired and lost pause-game receipts resolve by readback without success cues or replaying writes');
    const report={suite:'hibernate-size-scope-browser',pass:true,cases,realWindowsWrites:0,pageSha256:createHash('sha256').update(pageSource).digest('hex')};
    if (!receiptOnly) fs.writeFileSync(path.join(out,'hibernate-size-scope-results.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
  } else if(fullHibernateRepairOnly){
    await page.setViewportSize({width:360,height:800});
    const nonManual=page.getByRole('switch',{name:'非手动唤醒重睡',exact:true});
    await nonManual.waitFor();
    const nonManualRow=nonManual.locator('xpath=ancestor::*[contains(@class,"toggle-row")]');
    assert.match(await nonManualRow.locator('.toggle-desc').innerText(),/电源键发起睡眠后.*Windows 报告非手动唤醒.*插拔电源本身不会触发重睡/);
    await nonManual.scrollIntoViewIfNeeded();
    assert(await nonManualRow.locator('.toggle-desc').evaluate(el=>getComputedStyle(el).whiteSpace==='normal'&&el.scrollWidth<=el.clientWidth&&el.clientHeight>parseFloat(getComputedStyle(el).lineHeight)));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    if (!receiptOnly) await page.screenshot({path:path.join(out,'sleep-protection-boundary-360.png'),fullPage:true});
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
    if (!receiptOnly) await page.screenshot({path:path.join(out,'full-hibernate-repair-360.png'),fullPage:true});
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
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.hibernateHold=false;
      f.hibernateEnabled=null;
      f.fullS4Available=null;
      window.__refresh();
    });
    const retryState=page.getByRole('button',{name:'重新读取休眠状态',exact:true});
    await retryState.and(page.locator('button:enabled')).waitFor();
    assert(await toggle.isDisabled(),'An unknown switch after ordinary refresh must not turn into an enable gesture');
    assert.equal(await count(),3);
    await page.evaluate(()=>{
      window.__fixture.hibernateEnabled=false;
      window.__fixture.fullS4Available=false;
    });
    await retryState.click();
    await toggle.and(page.locator('button:enabled[aria-checked="false"]')).waitFor();
    assert.equal(await count(),3);
    await toggle.click();
    await toggle.and(page.locator('button:enabled[aria-checked="true"]')).waitFor();
    assert.equal(await count(),4);
    assert.deepEqual(errors,[]);
    cases.push('Unknown S4 switch blocks writes after ordinary refresh; read-only retry confirms off before explicit enable');
    const result={suite:'full-hibernate-repair-browser',pass:true,cases,realWindowsWrites:0,pageSha256:createHash('sha256').update(pageSource).digest('hex')};
    if (!receiptOnly) fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');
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
    if (!receiptOnly) fs.writeFileSync(path.join(out,'key-feedback-results.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report,null,2));
    process.exitCode=0;
  }else
  staticWake: if(staticWakeOnly){
    if(!staticWakeIdentityOnly){
      await page.goto('http://127.0.0.1:'+server.address().port+'/?holdInitialPlanPreference');
      const heldPlan=page.getByRole('switch',{name:'睡眠电源修复',exact:true});
      await page.waitForFunction(()=>typeof window.__fixture.releasePlanPreferenceRead==='function');
      assert(await heldPlan.isDisabled());
      const reads=await page.evaluate(()=>{
        const f=window.__fixture,power=window.__currentSharedPower();
        const before=f.planPreferenceReads;
        f.sleepSettings.sleepPowerPlanOptimizationEnabled=false;
        window.__publishStaticPower({generation:power.generation+1,suspendSerial:power.suspendSerial+1});
        if(window.__currentSharedPower().generation!==power.generation+1)throw Error('New Ready was not accepted');
        return before;
      });
      await heldPlan.and(page.locator('[aria-checked="false"]:enabled')).waitFor({timeout:2500});
      await page.evaluate(async()=>{window.__fixture.releasePlanPreferenceRead();await new Promise(resolve=>setTimeout(resolve,0));});
      assert.equal(await heldPlan.getAttribute('aria-checked'),'false');
      assert(await heldPlan.isEnabled());
      assert.deepEqual(await page.evaluate(()=>{
        const f=window.__fixture;return [f.planPreferenceReads,f.staticPreferenceWrites.length,f.staticCalls.filter(c=>!c.method.endsWith('.get')).length];
      }),[reads+1,0,0]);
      cases.push('A new Ready scope recovers a pending power repair preference without waiting for the old read, saving, scanning or restoring');
      const displayedPlanReads=await page.evaluate(()=>{
        const f=window.__fixture,power=window.__currentSharedPower(),before=f.planPreferenceReads;
        f.sleepSettings.sleepPowerPlanOptimizationEnabled=true;
        f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
        window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
        if(window.__currentSharedPower().publicationRevision!==power.publicationRevision+1)throw Error('New Ready publication was not accepted');
        return before;
      });
      await heldPlan.and(page.locator('[aria-checked="true"]:enabled')).waitFor({timeout:2500});
      assert.deepEqual(await page.evaluate(()=>{
        const f=window.__fixture;return [f.planPreferenceReads,f.staticPreferenceWrites.length,f.staticCalls.filter(c=>!c.method.endsWith('.get')).length];
      }),[displayedPlanReads+1,0,0]);
      cases.push('A same-scope Ready publication refreshes the displayed power repair preference without saving, scanning or restoring');
      await page.goto('http://127.0.0.1:'+server.address().port);
    }
    const auto=page.getByRole('switch',{name:'自动扫描并屏蔽',exact:true});
    const summary=page.getByRole('status',{name:'静态唤醒屏蔽状态'}),retry=page.getByRole('button',{name:'重试恢复',exact:true});
    const plan=page.getByRole('switch',{name:'睡眠电源修复',exact:true});
    await auto.waitFor();await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    const writes=()=>page.evaluate(()=>window.__fixture.staticCalls.filter(c=>!c.method.endsWith('.get')).length);
    const checked=()=>auto.getAttribute('aria-checked');
    assert.equal(await writes(),0);assert.equal(await checked(),'true');assert.equal(await page.getByRole('button',{name:'扫描并屏蔽',exact:true}).count(),0);
    cases.push('actual automatic switch replaces manual scan; mount only reads status and preference');
    if (!staticWakeIdentityOnly) {
      const before=await page.evaluate(()=>{
        const f=window.__fixture,power=window.__currentSharedPower(),reads=f.staticCalls.length;
        f.staticStatus={...f.staticStatus,phase:'restore-pending',restorePending:1};
        f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
        window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
        return reads;
      });
      await summary.filter({hasText:'待恢复'}).waitFor({timeout:2500});
      await retry.waitFor();
      assert.equal(await writes(),0);
      assert.equal(await page.evaluate(()=>window.__fixture.staticCalls.length),before+1);
      await page.evaluate(()=>{window.__fixture.staticStatus.restorePending=0;});
      cases.push('A same-scope Ready publication reads pending restore status without scanning or restoring');
    }
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,enabled:false,phase:'idle',lastScanEpoch:0};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await summary.filter({hasText:'自动扫描已开启 · 当前未屏蔽'}).waitFor();
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,enabled:true,phase:'applied',lastScanEpoch:1,protectedDevices:2};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await summary.filter({hasText:'扫描完成 · 无已屏蔽项'}).waitFor({timeout:2000});
    assert.match(await summary.innerText(),/保护 2/);
    assert.equal(await retry.count(),0);
    assert.equal(await checked(),'true');assert.equal(await writes(),0);
    cases.push('A completed scan with zero blocked items is distinct from idle and retains protected-device counts');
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
      ['restore-read: device-instance-present-original-label-missing','已找到原设备，但原唤醒名称已不可用'],
      ['restore-read: device-label-not-found','当前设备列表找不到原名称'],
      ['restore-prewrite-read: device-label-not-unique','当前有多个设备使用原名称'],
      ['restore-write: device-instance-id-mismatch','同名设备的实例与原记录不匹配'],
      ['restore-readback: device-instance-id-mismatch','同名设备的实例与原记录不匹配'],
      ['restore-read: powercfg-failed:1460;ran=1;elapsedMs=2531;timeoutMs=2500;phase=wake-armed;completion=deadline;win32Error=0','恢复前读取超时：等待唤醒源列表超过 2500 ms'],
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
      if (!receiptOnly) fs.writeFileSync(path.join(out,'static-wake-identity-results.json'),JSON.stringify(report,null,2));
      console.log(JSON.stringify(report,null,2));
      break staticWake;
    }
    await page.evaluate(()=>{const f=window.__fixture;f.staticStatus={...f.staticStatus,enabled:true,phase:'partial',lastScanEpoch:1,devices:2,software:864,timers:2,failed:1,restorePending:0,lastError:'fixture unsupported item'};window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated'));});
    await page.waitForFunction(()=>document.querySelector('.sleep-static-wake p').textContent.includes('软件 864'));
    for(const text of ['设备 2','软件 864','定时器 2','失败 1'])assert((await summary.innerText()).includes(text));
    assert.equal(await retry.count(),0,'no restore debt means the manual restore action must retire');
    cases.push('automatic native completion refreshes visible counts and truthful failure without a scan click');
    const beforeStatusBurst=await page.evaluate(()=>{
      const f=window.__fixture;
      const reads=f.staticCalls.filter(c=>c.method==='sleep.staticWake.get').length;
      f.staticHoldNextStatus=true;
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
      return reads;
    });
    await page.waitForFunction(()=>typeof window.__fixture.staticReleaseStatus==='function');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,software:865};
      for(let i=0;i<6;i++)window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    assert.equal(await page.evaluate(()=>window.__fixture.staticCalls.filter(c=>c.method==='sleep.staticWake.get').length),beforeStatusBurst+1);
    await page.evaluate(()=>window.__fixture.staticReleaseStatus());
    await summary.filter({hasText:'软件 865'}).waitFor();
    assert.equal(await page.evaluate(()=>window.__fixture.staticCalls.filter(c=>c.method==='sleep.staticWake.get').length),beforeStatusBurst+2);
    assert.equal(await writes(),0);
    cases.push('same-publication scan updates collapse to one current status read after an in-flight read');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticReleaseStatus=undefined;
      f.staticHoldNextStatus=true;
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await page.waitForFunction(()=>typeof window.__fixture.staticReleaseStatus==='function');
    const readsAtSuspend=await page.evaluate(()=>{
      const f=window.__fixture;
      const reads=f.staticCalls.filter(c=>c.method==='sleep.staticWake.get').length;
      window.__publishStaticPower({phase:'suspended',hardwareWritesAllowed:false,inputReady:false});
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
      return reads;
    });
    assert.equal(await page.evaluate(()=>window.__fixture.staticHeldStatusSignal?.aborted),true,
      'the shared suspend must retire the old read before a new Ready');
    assert.equal(await page.evaluate(()=>window.__fixture.staticCalls.filter(c=>c.method==='sleep.staticWake.get').length),readsAtSuspend);
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,software:866};
      window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true});
    });
    await summary.filter({hasText:'软件 866'}).waitFor();
    await page.evaluate(async()=>{
      window.__fixture.staticReleaseStatus();
      await new Promise(resolve=>setTimeout(resolve,0));
    });
    assert((await summary.innerText()).includes('软件 866'));
    assert.equal(await page.evaluate(()=>window.__fixture.staticCalls.filter(c=>c.method==='sleep.staticWake.get').length),readsAtSuspend+1);
    assert.equal(await writes(),0);
    cases.push('shared suspend cancels an old scan status read and the next Ready reads the current snapshot once');
    await plan.click();await page.waitForFunction(()=>window.__fixture.sleepSettings.sleepPowerPlanOptimizationEnabled===false);assert.equal(await writes(),0);assert.equal(await checked(),'true');
    await plan.click();await page.waitForFunction(()=>window.__fixture.sleepSettings.sleepPowerPlanOptimizationEnabled===true);cases.push('power repair switch remains independent and never scans or restores wake sources');
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticReleaseStatus=undefined;
      f.staticHoldNextStatus=true;
      f.staticTimeout=true;
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await page.waitForFunction(()=>typeof window.__fixture.staticReleaseStatus==='function');
    await auto.click();
    await page.waitForFunction(()=>window.__fixture.staticCalls.some(c=>c.method==='sleep.staticWake.restore'));
    assert.equal(await page.evaluate(()=>window.__fixture.staticStatusAbortedAtAction),true,
      'manual restore must retire the in-flight status read');
    await page.evaluate(()=>window.__fixture.staticReleaseStatus());
    cases.push('manual restore cancels the obsolete status read before reconciling its receipt');
    await summary.filter({hasText:'上次恢复结果尚未确认'}).waitFor();
    assert.equal(await writes(),1);assert.equal(await checked(),'false');assert(await auto.isDisabled());assert(await plan.isDisabled());
    await page.waitForTimeout(100);assert.equal(await writes(),1);cases.push('OFF commits preference and restores once; timeout keeps exact pending ownership and blocks duplicate writes');
    const reread=page.getByRole('button',{name:'重新读取屏蔽状态'});
    await reread.waitFor();
    const pendingReads=await page.evaluate(()=>window.__fixture.staticCalls.filter(c=>c.method==='sleep.staticWake.get'&&c.args.requestId===window.__fixture.staticLastId).length);
    await reread.click();
    await page.waitForFunction(n=>window.__fixture.staticCalls.filter(c=>c.method==='sleep.staticWake.get'&&c.args.requestId===window.__fixture.staticLastId).length===n+1,pendingReads);
    assert(await auto.isDisabled());assert.equal(await writes(),1);
    await page.evaluate(()=>{window.__fixture.staticOverride={requestId:'another-request',action:'restore',state:'completed',ok:true};window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated'));});
    await summary.filter({hasText:'上次恢复结果未确认，屏蔽状态读取失败'}).waitFor();assert(await auto.isDisabled());cases.push('unrelated completion is rejected as an unconfirmed read and cannot unlock this restore');
    await page.evaluate(()=>{const f=window.__fixture;f.staticOverride={requestId:f.staticLastId,action:'scan',state:'completed',ok:true};window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated'));});
    await page.waitForTimeout(40);assert(await auto.isDisabled());cases.push('same request ID with wrong action cannot authorize another write');
    await page.evaluate(()=>{const f=window.__fixture;f.staticOverride=null;f.staticStatus={...f.staticStatus,devices:0,software:0,timers:0,failed:0,lastError:''};window.__completeStatic(f.staticLastId,true,false);});
    assert(await auto.isDisabled());
    await reread.click();
    await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    assert.equal(await writes(),1);assert(!(await summary.innerText()).includes('正在确认上次恢复结果…'));assert.equal(await retry.count(),0);assert.equal(await reread.count(),0);cases.push('manual read of the exact pending request recovers a lost completion event without replaying scan or restore');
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
      await summary.filter({hasText:'上次恢复结果尚未确认'}).waitFor();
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
      if (receiptOnly) {
        console.log(JSON.stringify({passed:cases.length,cases,pageErrors:errors}));
      } else {
        fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify({passed:cases.length,cases,pageErrors:errors},null,2));
        console.log(`STATIC_WAKE_RETIRED_REQUEST_OK checks=${cases.length}`);
      }
    }else if(process.argv.includes('--static-wake-power-readback')){
      const retryRead=process.argv.includes('--static-wake-readback-retry');
      const heldRead=process.argv.includes('--static-wake-held-readback');
      const heldFailure=process.argv.includes('--static-wake-held-failure');
      const nextScope=process.argv.includes('--static-wake-next-scope');
      const nextPublication=process.argv.includes('--static-wake-next-publication');
      await page.evaluate(()=>window.__fixture.staticTimeout=true);await auto.click();
      await summary.filter({hasText:'上次恢复结果尚未确认'}).waitFor();
      await page.evaluate(()=>{
        const f=window.__fixture;
        window.__publishStaticPower({phase:'suspended',generation:4,suspendSerial:3,hardwareWritesAllowed:false,inputReady:false});
        window.__completeStatic(f.staticLastId,false,false);
      });
      await page.waitForTimeout(50);assert(await auto.isDisabled());
      if(retryRead)await page.evaluate(()=>window.__fixture.staticReceiptReadBlocked=true);
      if(heldRead||nextScope||nextPublication)await page.evaluate(publication=>{
        const f=window.__fixture;
        f.staticHoldNextReceipt=true;
        if(publication)f.staticOverride={requestId:f.staticLastId,action:'restore',state:'completed',ok:true};
      },nextPublication);
      await page.evaluate(()=>window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true}));
      if(nextScope||nextPublication){
        await page.waitForFunction(()=>typeof window.__fixture.staticReleaseReceipt==='function');
        await page.evaluate(publication=>{
          if(publication){
            const f=window.__fixture,power=window.__currentSharedPower();
            f.staticOverride=null;
            f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
            window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
            if(window.__currentSharedPower().publicationRevision!==power.publicationRevision+1)throw Error('New Ready publication was not accepted');
          }else{
            window.__publishStaticPower({phase:'suspended',generation:5,suspendSerial:4,hardwareWritesAllowed:false,inputReady:false});
            window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true});
          }
        },nextPublication);
        await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled,undefined,{timeout:1500});
        assert.equal(await page.evaluate(()=>window.__fixture.staticHeldReceiptSignal?.aborted),true);
        await page.evaluate(async publication=>{window.__fixture.staticReleaseReceipt(!publication);await new Promise(resolve=>setTimeout(resolve,0));},nextPublication);
        cases.push(nextPublication?'a newer Ready publication settles the exact restore and ignores the delayed superseded success':'a newer Ready settles the original restore before the obsolete status read returns');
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
      if(nextScope||nextPublication)assert.equal(trace.filter(method=>method==='sleep.staticWake.get').length,3);
      assert((await summary.innerText()).includes('恢复未完成'));assert.equal(await writes(),2);
      cases.push('public Ready rechecks only the exact timed-out restore, without a completion event or another write');
      if(retryRead)cases.push('a failed Ready receipt read recovers on the next same-scope confirmation without another write');
      if(heldRead)cases.push(heldFailure?'a confirmation during a failed read is consumed once':'an exact terminal read does not need a queued followup');
      assert.deepEqual(errors,[]);
      if (receiptOnly) {
        console.log(JSON.stringify({passed:cases.length,cases,pageErrors:errors}));
      } else {
        fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify({passed:cases.length,cases,pageErrors:errors},null,2));
        console.log(`STATIC_WAKE_POWER_READBACK_OK checks=${cases.length}`);
      }
    }else{
    await page.evaluate(()=>window.__fixture.staticTimeout=true);await auto.click();
    await summary.filter({hasText:'上次恢复结果尚未确认'}).waitFor();
    await page.evaluate(()=>window.__completeStatic(window.__fixture.staticLastId,false));
    await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);
    assert((await summary.innerText()).includes('恢复未完成'));assert.equal(await writes(),2);assert(await retry.isVisible());cases.push('confirmed restore failure stays visible and exposes bounded retry while OFF');
    await page.evaluate(()=>{const f=window.__fixture;f.staticTimeout=false;f.staticFail=true;f.staticEmitBeforeAck=true;});await retry.click();
    await page.waitForFunction(()=>!document.querySelector('[aria-label="自动扫描并屏蔽"]').disabled);await page.waitForTimeout(40);
    const confirmedFailure=await summary.innerText();
    assert(confirmedFailure.includes('恢复未完成')&&confirmedFailure.includes('失败 1'));cases.push('event before failed direct ACK cannot replace that failure with an older journal');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:sleep.staticWake.updated')));await page.waitForTimeout(40);
    assert.equal(await summary.innerText(),confirmedFailure);cases.push('ordinary refresh preserves confirmed operation failure');
    const writesBeforeSuspend=await writes();
    await page.evaluate(()=>window.__publishStaticPower({phase:'suspended',hardwareWritesAllowed:false,inputReady:false}));
    await auto.and(page.locator('button:disabled')).waitFor();
    assert(await retry.isVisible());
    assert(await retry.isDisabled(),'restore remains visible but is not actionable without Ready admission');
    assert.equal(await writes(),writesBeforeSuspend);
    await page.evaluate(()=>window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true}));
    await retry.and(page.locator('button:enabled')).waitFor();
    assert.equal(await writes(),writesBeforeSuspend);
    cases.push('Restore retry waits for a new admitted power scope without replaying the old action');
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
      f.staticStatus={...f.staticStatus,enabled:true,phase:'applied',lastScanEpoch:2,devices:2,software:902,timers:2,failed:0,restorePending:0,lastError:''};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await summary.filter({hasText:'已应用支持项'}).waitFor();
    assert((await summary.innerText()).includes('保留的屏蔽记录：设备 2、软件 902、定时器 2'));
    assert.equal(await retry.count(),0);assert.equal(await writes(),pendingCount+1);
    cases.push('a newer successful automatic scan labels retained counts and replaces stale restore failure without replaying the operation');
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
    await auto.click();
    await auto.and(page.locator('[aria-checked="true"]:enabled')).waitFor();
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,enabled:false,phase:'idle',devices:0,software:0,timers:0,failed:0,restorePending:0,lastError:''};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
      delete f.releaseSleepPreferenceAck;
      f.holdSleepPreferenceAck=true;
      f.dropStaticPreferenceAck=true;
    });
    await summary.filter({hasText:'自动扫描已开启 · 当前未屏蔽'}).waitFor();
    await auto.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseSleepPreferenceAck==='function');
    const beforeLostOff=await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,enabled:false,phase:'restore-pending',restorePending:2};
      f.holdScanPreferenceRead=true;
      f.releaseSleepPreferenceAck();
      return {reads:f.staticCalls.filter(c=>c.method.endsWith('.get')).length,writes:f.staticPreferenceWrites.length,prefs:f.scanPreferenceReads};
    });
    await page.waitForFunction(()=>typeof window.__fixture.releaseScanPreferenceRead==='function');
    await page.evaluate(async()=>{window.__refresh();await new Promise(resolve=>setTimeout(resolve,0));});
    assert.equal(await page.evaluate(()=>window.__fixture.scanPreferenceReads),beforeLostOff.prefs+1,
      'Ordinary refresh must not supersede the lost OFF acknowledgement read');
    await page.evaluate(()=>window.__fixture.releaseScanPreferenceRead());
    await auto.and(page.locator('[aria-checked="false"]:enabled')).waitFor();
    await summary.filter({hasText:'待恢复 2'}).waitFor({timeout:2500});
    assert(await retry.isEnabled());
    assert.equal(await writes(),pendingCount+1);
    assert.deepEqual(await page.evaluate(()=>{
      const f=window.__fixture;
      return {reads:f.staticCalls.filter(c=>c.method.endsWith('.get')).length,writes:f.staticPreferenceWrites.length};
    }),{reads:beforeLostOff.reads+2,writes:beforeLostOff.writes});
    cases.push('A concurrent refresh cannot supersede lost OFF acknowledgement recovery; one recovery journal read exposes restore debt without a write');
    await auto.click();
    await auto.and(page.locator('[aria-checked="true"]:enabled')).waitFor();
    await page.evaluate(()=>{
      const f=window.__fixture;
      delete f.releaseScanPreferenceRead;
      f.holdScanPreferenceRead=true;
    });
    await auto.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseScanPreferenceRead==='function');
    const beforeNewReady=await page.evaluate(()=>{
      const f=window.__fixture;
      f.sleepSettings.staticWakeAutoScanEnabled=true;
      window.__publishStaticPower({publicationRevision:f.sharedPower.publicationRevision+1});
      f.releaseScanPreferenceRead();
      return {prefs:f.scanPreferenceReads,writes:f.staticPreferenceWrites.length};
    });
    await auto.and(page.locator('[aria-checked="true"]:enabled')).waitFor({timeout:2500});
    await summary.filter({hasText:'自动扫描受阻 · 待恢复 2'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>({prefs:window.__fixture.scanPreferenceReads,writes:window.__fixture.staticPreferenceWrites.length})),
      {prefs:beforeNewReady.prefs+1,writes:beforeNewReady.writes});
    assert.equal(await writes(),pendingCount+1);
    cases.push('Ready published during lost OFF readback is consumed once after the write settles and never replays restore');
    // Win5 had one unresolved device. An automatic prerequisite restore
    // can clear it while the next scan is still waiting for its one-minute delay.
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.staticFail=true;
      f.staticStatus={...f.staticStatus,enabled:false,phase:'restore-pending',lastScanEpoch:2,restorePending:1,
        failed:1,lastError:'restore-read: device-label-not-found'};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    });
    await summary.filter({hasText:'当前设备列表找不到原名称'}).waitFor({timeout:2500});
    const beforeLastRestore=await writes();
    await retry.click();
    await retry.and(page.locator('button:enabled')).waitFor();
    assert.equal(await writes(),beforeLastRestore+1);
    const settledRead=async epoch=>page.evaluate(epoch=>{
      const f=window.__fixture;
      f.staticStatus={...f.staticStatus,enabled:false,phase:'idle',lastScanEpoch:epoch,
        devices:0,software:0,timers:0,restorePending:0,failed:0,lastError:''};
      window.dispatchEvent(new Event('ipc:sleep.staticWake.updated'));
    },epoch);
    await settledRead(1);
    await summary.filter({hasText:'恢复未完成'}).waitFor({timeout:2500});
    assert(await retry.isVisible(),'an older idle journal must not clear this restore warning');
    await settledRead(2);
    await summary.filter({hasText:'自动扫描已开启 · 当前未屏蔽'}).waitFor({timeout:2500});
    assert.equal(await retry.count(),0,'settled debt must not offer another restore before the next scan');
    assert.equal(await writes(),beforeLastRestore+1);
    assert.equal(await checked(),'true');
    cases.push('a later clean journal settles known restore debt without replay or waiting for a newer scan epoch');
    assert.deepEqual(errors,[]);const report={suite:'Static wake completion on real SleepGuardView and typed bridge',passed:cases.length,cases,pageErrors:errors,realWindowsWrites:0,pollingAdded:false};
    if (!receiptOnly) fs.writeFileSync(path.join(out,'static-wake-results.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report,null,2));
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
  if (!receiptOnly) {
    const shot=path.join(out,'sleep-wake-password-default.png');
    await page.screenshot({path:shot,fullPage:true});
    screenshots.push(shot);
  }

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
  const retryEnable=page.getByRole('button',{name:'设为需要密码',exact:true});
  assert.equal(await retryEnable.isVisible(),true);
  assert.equal(await page.getByText('上次确认：插电：不需要密码 · 电池：需要密码',{exact:true}).isVisible(),true);
  assert.equal(await checked(),'true');
  await page.evaluate(()=>{window.__fixture.failure=null;});
  const beforeUnify=await page.evaluate(()=>window.__fixture.invokes.length);
  await retryEnable.focus();await page.keyboard.press('Space');await retryEnable.waitFor({state:'detached'});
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
  const retryPasswordApply=page.getByRole('button',{name:'重试应用',exact:true});
  const callsBeforePasswordApply=await page.evaluate(()=>window.__fixture.invokes.length);
  await page.evaluate(()=>{window.__fixture.reactivationError=0;});
  await retryPasswordApply.click();
  await retryPasswordApply.waitFor({state:'hidden'});
  assert.equal(await checked(),'false');
  assert.equal(await page.evaluate(()=>window.__fixture.dc),0);
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),callsBeforePasswordApply+1);
  await button.click();
  await page.waitForFunction(()=>window.__fixture.dc===1);
  cases.push('Verified saved indices update the switch, while failed activation offers a single explicit same-value retry');
  await page.evaluate(()=>{window.__fixture.inactivePasswordPlan=true;});await button.click();
  await page.waitForFunction(()=>document.querySelector('.sleep-notice')?.textContent.includes('野蛮电源方案不活动'));
  assert.equal(await checked(),'false');
  const callsBeforeInactiveRetry=await page.evaluate(()=>window.__fixture.invokes.length);
  await page.evaluate(()=>{window.__fixture.inactivePasswordPlan=false;});
  await retryPasswordApply.click();await retryPasswordApply.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),callsBeforeInactiveRetry+1);
  await button.click();await page.waitForFunction(()=>window.__fixture.dc===1);
  cases.push('An inactive scheme saves the password setting without confirming application and offers a same-value retry');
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
  // The first attempt saves the preference but loses its actual AC/DC receipt.
  await page.evaluate(()=>{window.__fixture.dropWakePasswordAck=true;});
  await button.click();
  const unconfirmed=page.locator('#sleep-wake-password-unconfirmed');
  await unconfirmed.waitFor();
  assert.equal(await checked(),'true');
  const lostAckBaseline=await page.evaluate(()=>{
    const f=window.__fixture;
    window.__refresh();
    return {reads:f.guardReads,writes:f.invokes.length,preference:f.preference};
  });
  assert.equal(lostAckBaseline.preference,false);
  await page.waitForFunction(before=>window.__fixture.guardReads>before,lostAckBaseline.reads);
  assert.equal(await checked(),'true','Remembered preference replaced the last displayed value without an AC/DC receipt');
  assert.equal(await unconfirmed.isVisible(),true);
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),lostAckBaseline.writes);
  await page.evaluate(()=>{window.__fixture.dropWakePasswordAck=false;});
  await page.getByRole('button',{name:'设为需要密码',exact:true}).click();
  await unconfirmed.waitFor({state:'detached'});
  assert.equal(await checked(),'true');
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),lostAckBaseline.writes+1);
  cases.push('A refresh after the first lost receipt preserves the last displayed value; only an explicit acknowledged write resolves it');
  await page.evaluate(()=>{
    window.__fixture.failure={ok:false,known:true,enabled:true,mixed:true,ac:1,dc:0,win32Error:5};
  });
  await button.click();
  await unify.waitFor();
  assert.equal(await checked(),'true');
  const beforeResume=await page.evaluate(()=>window.__fixture.invokes.length);
  await page.evaluate(()=>{
    const f=window.__fixture,power=window.__currentSharedPower();
    f.sharedPower={...f.sharedPower,publicationRevision:power.publicationRevision+1};
    window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:f.sharedPower}));
    const current=window.__currentSharedPower();
    if(current.publicationRevision!==power.publicationRevision+1 ||
        current.observedNotificationSequence!==power.observedNotificationSequence ||
        current.admissionRevision!==power.admissionRevision)throw Error('Expected a publication-only Ready update');
  });
  await page.getByText('上次确认：插电：需要密码 · 电池：不需要密码',{exact:true}).waitFor({timeout:2500});
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),beforeResume);
  assert(await unify.isEnabled());
  cases.push('A publication-only Ready update marks the last mixed password pair historical without any password IPC');
  await page.evaluate(()=>window.__publishStaticPower({phase:'suspended',generation:4,suspendSerial:3,hardwareWritesAllowed:false,inputReady:false}));
  await page.getByText('上次确认：插电：需要密码 · 电池：不需要密码',{exact:true}).waitFor({timeout:2500});
  assert.equal(await unify.isDisabled(),true);
  await page.evaluate(()=>window.__publishStaticPower({phase:'ready',hardwareWritesAllowed:true,inputReady:true}));
  await unify.and(page.locator('button:enabled')).waitFor({timeout:2500});
  assert.equal(await page.evaluate(()=>window.__fixture.invokes.length),beforeResume);
  const freshScope=await page.evaluate(()=>window.__fixture.sharedPower);
  await unify.click();
  await unify.waitFor({state:'detached'});
  assert.equal(await checked(),'true');
  assert.deepEqual(await page.evaluate(before=>window.__fixture.invokes.slice(before),beforeResume),[{
    method:'power.wakePassword.set',args:{enabled:true, expectedPowerGeneration:4, expectedPowerSuspendSerial:3,
      expectedPowerNotificationSequence:freshScope.observedNotificationSequence,powerPublicationRevision:freshScope.publicationRevision},
  }]);
  cases.push('Resume retains the last observed mixed pair, never writes automatically, and allows explicit unification under fresh admission');
  assert.deepEqual(errors,[]);
  const report={suite:'Sleep wake password UI browser',passed:cases.length,cases,screenshots,pageErrors:errors,scope:'Real SleepGuardView + Toggle + wakePassword API; native invocation/storage mocked, no installed power-plan writes'};
  if (!receiptOnly) fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  }
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
