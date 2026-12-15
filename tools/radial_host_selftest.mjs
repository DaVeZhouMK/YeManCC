import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {createRequire} from 'node:module';
import {beginRadialHostTools,radialHostInputPlugin,completeRadialHostCompile,verifyRadialHostTools,validateRadialHostOutput,writeRadialHostReport} from './ymcc_sim/global/radial-host-tool-scope/index.mjs';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(path.join(root,'package.json'));
const fanOffPublicationBoundary='fan-off-release-late-notice';
const fanReadbackNames=['fan-readback-sequence','fan-readback-coalesced','fan-readback-suspending'];
const inputReadNames=['held-input-preparation','held-input-global-read','held-input-saved-read','held-input-saved-read-same-wheel','settling-input-cas'];
const inputPublicationNames=['held-input-publication-read','held-input-publication-native-cas','settling-input-publication-cas'];
const tdpPreparationNames=['tdp-preparation-held-capability','tdp-preparation-held-snapshot','tdp-preparation-notified-snapshot','tdp-preparation-native-rejection','tdp-preparation-renderer-not-ready'];
const settingsActionReadNames=['held-action-settings','held-tdp-final-settings','held-action-shared-settings'];
const utilityRefreshBoundary='utility-refresh-late-power-notice';
const inputFanRefreshBoundary='input-fan-refresh-late-power-notice';
const utilityAndPerfReadNames=['held-monitor-preflight','held-monitor-after-save','held-steam-preflight','held-steam-after-submit','held-performance-capability','held-performance-snapshot','held-tdp-capability','held-performance-publication','held-tdp-publication'];
const sleepArgs=process.argv.slice(3),allowedBoundaryNames=['same-scope-readmission','pad-disconnect-publication','settings-summon-publication','pending-active','pending-summon','incomplete-ready','held-power','held-settings','summon-readback-first','summon-readback-held-power','held-checkpoint','held-create','missing-ready','duplicate-ready','held-fan-power',...fanReadbackNames,fanOffPublicationBoundary,'held-action-power','action-readback-first','held-input-power','held-utility-power','settling-performance',...inputReadNames,...inputPublicationNames,...tdpPreparationNames,...settingsActionReadNames,...utilityAndPerfReadNames,utilityRefreshBoundary,inputFanRefreshBoundary];
if(sleepArgs.some(arg=>arg!=='--exercise-development'&&arg!=='--sleep-lifecycle-only'&&!arg.startsWith('--sleep-boundary='))||sleepArgs.filter(arg=>arg==='--sleep-lifecycle-only').length>1||sleepArgs.filter(arg=>arg.startsWith('--sleep-boundary=')).length>1||sleepArgs.some(arg=>arg.startsWith('--sleep-boundary=')&&(!sleepArgs.includes('--sleep-lifecycle-only')||!allowedBoundaryNames.includes(arg.slice('--sleep-boundary='.length)))))throw Error('Unknown or unsupported exact radial sleep selection');
const output=validateRadialHostOutput(process.argv[2]);
let toolScope;try{toolScope=beginRadialHostTools(root,output);}catch(error){const report={pass:false,status:'BLOCKED',reason:'RADIAL_HOST_TOOL_AUTHORITY_UNAVAILABLE',error:error.message,checks:0,hardwareWrites:0,installedApplicationMutated:false};writeRadialHostReport(output,report);console.error(JSON.stringify(report));process.exit(7);}
const {build}=require(toolScope.authority.compilerEntry);
const development=process.argv.includes('--exercise-development');
const sleepOnly=process.argv.includes('--sleep-lifecycle-only'),sleepBoundary=process.argv.find(value=>value.startsWith('--sleep-boundary='))?.slice('--sleep-boundary='.length)||'';
const state={handlers:new Map(),calls:[],revision:0,generation:1,power:1,suspendSerial:0,ready:true,hardwareWritesAllowed:true,notificationPending:false,known:true,publicationRevision:1,capable:true,ack:false,writes:[],results:[],feedbackReceipts:[],created:[],closed:[],windows:[],model:null,delay:null};
state.windowPower=[];
globalThis.__radialHostFixture=state;globalThis.window=new EventTarget();
globalThis.document=Object.assign(new EventTarget(),{visibilityState:'hidden',createElement:()=>({})});
// Keep original production host/actions. Only its interval clock is virtual;
// the native transport remains the existing explicit memory terminal.
const originalSetInterval=globalThis.setInterval,originalClearInterval=globalThis.clearInterval;
const originalSetTimeout=globalThis.setTimeout,originalClearTimeout=globalThis.clearTimeout,powerRetryTimers=new Map();
globalThis.setTimeout=(callback,delay,...args)=>{if([1000,2000,5000,15000,30000].includes(delay)){const token={};powerRetryTimers.set(token,{callback:()=>callback(...args),delay});return token;}return originalSetTimeout(callback,delay,...args);};
globalThis.clearTimeout=token=>{if(powerRetryTimers.has(token))powerRetryTimers.delete(token);else originalClearTimeout(token);};
const heartbeatTimers=new Map();let heartbeatClock=0,heartbeatTimerId=0,heartbeatCallbacks=0;
globalThis.setInterval=(callback,period)=>{const id=++heartbeatTimerId;heartbeatTimers.set(id,{callback,period,next:heartbeatClock+period});return id;};
globalThis.clearInterval=id=>heartbeatTimers.delete(id);
async function advanceHeartbeat(ms){const end=heartbeatClock+ms;for(;;){const next=[...heartbeatTimers.entries()].filter(([,v])=>v.next<=end).sort((a,b)=>a[1].next-b[1].next)[0];if(!next)break;heartbeatClock=next[1].next;next[1].next+=next[1].period;heartbeatCallbacks++;next[1].callback();for(let n=0;n<12;n++)await Promise.resolve();}heartbeatClock=end;}

// The real preference/normalization/testing contract uses only this process's repository and storage terminals.
const originalStorage=globalThis.localStorage,storage=new Map();globalThis.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)};
state.sections={ui:{}};state.testingAck=true;state.testingRequests=[];state.rejectNextDisable=false;
const sourceHashes=toolScope.sourceHashes,hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
let checks=0,phase='default-admission',finalReport;
process.on('uncaughtExceptionMonitor',error=>{try{writeRadialHostReport(output,{pass:false,checks,phase,error:error.stack,sourceHashes,toolScope:toolScope.report,hardwareWrites:0,installedApplicationMutated:false});}catch(recording){console.error('RADIAL_HOST_REPORT_NOT_WRITTEN '+recording.message);}});
state.utility={revision:0,monitor:{ymccTemplate:'A',enabled:false,output:'ymcc',ymccTemplateRevision:10,ymcc:{scale:1.2},ymccTemplates:{A:{scale:1.2},B:{scale:.7}}},steam:{known:true,running:true,mode:'desktop',pid:123,birth:'456',reason:''},calls:[],launchPending:false};
state.input={revision:0,raw:{revision:1,applyStatus:'saved-pending',outputTarget:{persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false},gyroMotion:{enabled:false,preset:'fps',virtualPadLink:true}},calls:[]};
state.fan={preset:'balanced',active:false,ready:false,hasIntent:false,intent:0,cancel:0,display:null,source:{featureEnabled:true,preset:'balanced',nodes:[{tempC:40,dutyPercent:30}],presetCurves:{soft:[{tempC:40,dutyPercent:20}],balanced:[{tempC:40,dutyPercent:30}],aggressive:[{tempC:40,dutyPercent:50}]}},calls:[],revision:0};
const modules={
 'radial-utilities-host':`import {createRadialUtilityActions} from '@/radial/utilityActions';import {powerLifecycle} from '@/bridge/api';import {normalizeMonitorOutput,switchMonitorHudTemplate} from '@/bridge/monitorHudModel';const s=globalThis.__radialHostFixture,f=s.utility;const read=async(kind,value)=>{const held=f[kind];if(held&&held.skip--===0){f[kind]=null;held.entered=true;await held.promise;}return value};export const createLocalRadialUtilityActions=alive=>{const a=createRadialUtilityActions({alive,power:signal=>powerLifecycle.get(undefined,signal),now:()=>1000,nextRevision:()=>String(++f.revision),monitor:{read:()=>read('monitorRead',normalizeMonitorOutput(f.monitor)),busy:()=>false,save:async(template,revision,admit)=>{if(!admit(normalizeMonitorOutput(f.monitor)))throw Error('SOURCE_CHANGED');f.monitor=switchMonitorHudTemplate(normalizeMonitorOutput(f.monitor),template,revision);f.calls.push('template:'+template);return normalizeMonitorOutput(f.monitor)}},steam:{read:()=>read('steamRead',structuredClone(f.steam)),launchPending:()=>f.launchPending,launch:async admit=>{if(!admit())throw Error('CANCELED');f.calls.push('launch');f.launchPending=true;return true;},switchMode:async state=>{f.calls.push('bigpicture:'+state.pid);f.steam.mode='bigpicture'},shutdown:async state=>{f.calls.push('stop:'+state.pid)}}});return {...a,observe:()=>()=>{}}};`,
 'radial-input-host':`import {createRadialInputActions} from '@/radial/inputActions';import {powerLifecycle} from '@/bridge/api';import {globalMirrorRead} from '@/bridge/deckyGlobalActions';import {tryAcquireQuickAction,isQuickActionBusy} from '@/bridge/quickActionLock';const s=globalThis.__radialHostFixture,f=s.input;f.busy=isQuickActionBusy;export const createLocalRadialInputActions=alive=>{const readGlobal=async()=>{const value=globalMirrorRead({},f.raw,null),read=f.readHold;if(read&&read.skip--===0){f.readHold=null;read.entered=true;await read.promise;}return value};const actions=createRadialInputActions({read:async()=>({scope:'global',global:await readGlobal(),policy:null,locked:false,busy:isQuickActionBusy()}),
 global:{allowed:alive,game:()=>null,locked:()=>false,targetPolicy:()=>null,side:()=>null,read:readGlobal,power:context=>context.readPower?context.readPower(signal=>powerLifecycle.get(undefined,signal)):powerLifecycle.get(),acquire:tryAcquireQuickAction,
 cas:async(revision,patch,admit,options)=>{if(revision!==f.raw.revision||admit&&!admit())return {ok:false,value:f.raw};const native=f.nativeCasHold;if(native){f.nativeCasHold=null;native.entered=true;await native.promise;}if(!f.admit('cas',options?.powerPublication))return {ok:false,value:f.raw};for(const [key,value]of Object.entries(patch))f.raw[key]=value&&typeof value==='object'?{...f.raw[key],...value}:value;f.raw.revision++;f.calls.push(patch);const receipt=structuredClone(f.raw),cas=f.casHold;if(cas){f.casHold=null;cas.entered=true;await cas.promise;}return {ok:true,value:receipt}},closeJoyxoff:async power=>f.admit('joyxoff',power),clearShortcut:async power=>f.admit('clear',power)},
 game:{featureAllowed:alive,game:()=>null},nextRevision:()=>String(++f.revision)});return {...actions,observe:()=>()=>{}}};`,
 'radial-fan-host':`import {createRadialFanActions} from '@/radial/fanActions';const s=globalThis.__radialHostFixture,f=s.fan;export const createLocalRadialFanActions=alive=>createRadialFanActions({
  owner:{get state(){return f.ready?'ready':'idle'},get controlReady(){return f.ready},get hasControlIntent(){return f.hasIntent},get controlIntentRevision(){return f.intent},get controlCancellationRevision(){return f.cancel},recoveryActive:false,
    stagePendingControlCurve(){f.intent++},async start(){f.calls.push('start');f.hasIntent=true;return {allowed:true,writeReady:true}},async apply(){f.calls.push('apply');f.ready=f.active=true;return {}},async applyPreset(preset){f.calls.push('preset:'+preset);f.ready=f.active=true;return {}},async disable(onRelease){f.calls.push('disable');const hadControl=f.ready,attempt=++f.intent;f.cancel++;f.hasIntent=f.ready=f.active=false;const held=f.offHold;if(held){f.offHold=null;held.entered=true;await held.promise;}if(hadControl&&!f.refuseOffReceipt)onRelease?.(()=>f.intent===attempt);return {}}},
  enabled:()=>f.active,currentPreset:()=>f.preset,read:async()=>structuredClone(f.source),curves:(source,preset)=>source.presetCurves[preset],save:async(preset,expected)=>{if(JSON.stringify(expected)!==JSON.stringify(f.source))throw Error('SOURCE_CHANGED');f.preset=preset;f.source={...f.source,preset,nodes:structuredClone(f.source.presetCurves[preset])};f.calls.push('save:'+preset);return structuredClone(f.source.nodes)},
  updateActive:()=>{},updateDuty:()=>{},power:async signal=>{const held=f.powerRead;if(held){f.powerRead=null;held.entered=true;held.signal=signal;await held.promise;}return s.nativePower()},featureAllowed:alive,uiBusy:()=>false,currentDisplay:()=>f.display,display:value=>f.display=value,nextRevision:()=>String(++f.revision)});`,
 '@/bridge/deckyFanDisplay':`export const onFanMirrorDisplay=()=>()=>{};export const onFanMirrorUiGate=()=>()=>{};`,
 '@/bridge/ipc':`const s=globalThis.__radialHostFixture;export class IpcPostError extends Error {}export const isNativeRuntime=true;export function on(k,cb){if(!s.handlers.has(k))s.handlers.set(k,new Set());s.handlers.get(k).add(cb);return()=>s.handlers.get(k).delete(cb)}export const invoke=(cmd,a={},options={})=>s.invoke(cmd,a,options);export const emitNativeEvent=(event,data)=>s.feedback.push({event,data});`,
 '@/bridge/api':`const s=globalThis.__radialHostFixture;export const powerLifecycle={get:async(_timeout,signal)=>{const held=s.powerRead;if(held&&!(held.skip>0&&held.skip--)){s.powerRead=null;held.entered=true;held.signal=signal;return held.promise;}return s.nativePower();}};const shellResult=async action=>{s.windows.push(action);const reply=s.nextShellReply;s.nextShellReply=undefined;return reply===undefined?true:reply;};export const shell={execute:async(...a)=>shellResult(a),open:async(...a)=>shellResult(a),taskView:async(power,signal)=>{s.taskViewPower=power;s.taskViewSignal=signal;return shellResult('taskView');}};export const windowApi={show:async(power)=>{s.windowPower.push(power);s.windows.push('ymcc');return true},showForPageHandoff:async(power)=>{s.windowPower.push(power);s.windows.push('ymcc');s.pageShows++;const reply=s.nextPageShow;s.nextPageShow=undefined;return reply===undefined?true:reply}};`,
 'radial-preference-repository':`const s=globalThis.__radialHostFixture;export const getSettingsGeneration=()=>s.generation;export const readPersistedDynamicBackgroundEnabled=async()=>s.sections.ui?.dynamicBackgroundEnabled===true;export const readPersistedUiScopedSwitch=async(key,check)=>{check();return s.sections.ui?.[key]===true;};export const readPersistedWindowPlacement=async()=>{throw Error("window placement outside radial fixture")};export const saveWallpaperPosition=async()=>{throw Error("wallpaper position outside radial fixture")};export const saveWallpaperTuning=async()=>{throw Error("wallpaper tuning outside radial fixture")};export const assertSettingsGeneration=value=>{if(value!==s.generation)throw Error('settings generation changed')};export const readSettingsSection=async key=>structuredClone(s.sections[key]);export const saveSettingsSection=async(key,patch,generation=s.generation,_origin,check)=>{assertSettingsGeneration(generation);check?.();s.sections[key]={...s.sections[key],...structuredClone(patch)}};
 const outsideFixture=async()=>{throw Error('wallpaper persistence outside radial fixture');};export {outsideFixture as readPersistedBootBackground,outsideFixture as readPersistedBootSteamWallpaper,outsideFixture as readPersistedWallpaperDownloadCpuThreshold,outsideFixture as readPersistedWallpaperDownloadSwitches};`,
 '@/bridge/settingsRepository':`export const getSettingsGeneration=()=>globalThis.__radialHostFixture.generation;`,
 '@/bridge/yeman':`const s=globalThis.__radialHostFixture;export const getTdpExecutionCapability=async(refresh,signal)=>{s.preparationReads?.push({stage:'capability',refresh,signal});const value={ready:s.capable,minPL1:5,maxPL1:30},held=s.capabilityRead;if(held){s.capabilityRead=null;held.entered=true;await held.promise;}return value};`,
 '@/bridge/performanceSchedule':`const s=globalThis.__radialHostFixture;export const getContinuousPerformanceSnapshot=async(scope,_side,_timing,access,_display,owner)=>{s.preparationReads?.push({stage:'snapshot',scope,access,owner});const value=s.snapshot(),held=s.performanceRead;if(held){s.performanceRead=null;held.entered=true;await held.promise;}return value};export const updateContinuousPerformanceControls=async(identity,patch,admit,edit,owner)=>{if(!edit||!owner)throw Error('fixture requires original scheduler owner');await edit.confirm();if(!admit()||!edit.admit()||!owner.current()||owner.publication!==s.nativePower().publicationRevision)throw Error('fixture scheduler admission refused');s.writes.push({identity,patch,publication:owner.publication,scope:owner.scope});s.bank=s.patch(s.bank,patch,'ac');s.bankRevision++;const held=s.performanceAck;if(held){held.entered=true;await held.promise;}return {...s.snapshot(),tdpWriteReceipt:{requested:s.bank.tdp,accepted:s.ack?(s.acceptedWatts??s.bank.tdp):null,ok:s.ack,proof:s.ack?'write-ack':'unconfirmed'}};};`,
 'radial-settings':`export const loadRadialSettings=async()=>{const s=globalThis.__radialHostFixture,held=s.settingsRead;if(held&&!(held.skip>0&&held.skip--)){if(!held.shared)s.settingsRead=null;held.entered=true;held.reads=(held.reads??0)+1;const value=await held.promise;if(value?.pages)return value;}return structuredClone(s.model);};`,
};
const compiled=await build({stdin:{contents:`export {beginSharedPowerLifecycleReadback} from './src/bridge/powerLifecycleState';export {bindKeyFeedbackDocument,publishKeyFeedbackSettings} from './src/bridge/keyFeedback';export {getSharedPowerLifecycle,getSharedPowerLifecycleDiagnostics,onSharedPowerLifecycle} from './src/bridge/powerLifecycleState';export {startForegroundPowerSourceRefresh} from './src/bridge/powerSource';export {startRadialHost} from './src/radial/host';export {defaultRadialSettings} from './src/radial/model';export {isRadialTestingEnabled} from './src/radial/testingState';export {RADIAL_USER_AVAILABLE} from './src/radial/availability';export {setRadialTestingPreference,syncRadialTestingPreference} from './src/radial/testing';export {loadUiSettings,getUiSetting} from './src/bridge/uiSettings';export {defaultContinuousBank,patchContinuousBank} from './src/bridge/performanceControls';`,resolveDir:root,loader:'ts'},bundle:true,write:false,metafile:true,platform:'node',format:'cjs',alias:{'@':path.join(root,'src')},plugins:[radialHostInputPlugin(toolScope),{name:'radial-memory-contract',setup(b){b.onResolve({filter:/.*/},a=>{const owner=a.importer.replaceAll('\\','/').endsWith('/radial/host.ts');const key=/\/bridge\/(powerLifecycleState|powerSource|keyFeedback)\.ts$/.test(a.importer.replaceAll('\\','/'))&&a.path==='./ipc'?'@/bridge/ipc':a.importer.replaceAll('\\','/').endsWith('/bridge/uiSettings.ts')&&a.path==='./settingsRepository'?'radial-preference-repository':owner&&a.path==='./settings'?'radial-settings':owner&&a.path==='./fanHost'?'radial-fan-host':owner&&a.path==='./inputHost'?'radial-input-host':owner&&a.path==='./utilitiesHost'?'radial-utilities-host':a.path;if(key in modules)return{path:key,namespace:'fixture'};});b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:modules[a.path],loader:'ts'}));}}]});
completeRadialHostCompile(toolScope,compiled,Object.keys(modules));
const module={exports:{}};new Function('require','module','exports',compiled.outputFiles[0].text)(require,module,module.exports);const {beginSharedPowerLifecycleReadback,getSharedPowerLifecycle,getSharedPowerLifecycleDiagnostics,onSharedPowerLifecycle,startRadialHost,defaultRadialSettings,RADIAL_USER_AVAILABLE,isRadialTestingEnabled,setRadialTestingPreference,syncRadialTestingPreference,loadUiSettings,getUiSetting,defaultContinuousBank,patchContinuousBank}=module.exports;

for(const input of ['tools/radial_host_selftest.mjs','src/radial/availability.ts','src/radial/testingState.ts','src/radial/testing.ts','src/bridge/uiSettings.ts'])sourceHashes[input]=hash(path.join(root,input));
await loadUiSettings();assert.equal(RADIAL_USER_AVAILABLE,true,'Actual release availability remains true');assert.equal(getUiSetting('radialTestingEnabled'),false,'Actual UI preference default remains closed');
assert.equal(isRadialTestingEnabled(),false,"Every host starts behind closed runtime admission");
// Admission is exercised below through the real public contract, never a ref assignment.
state.bank=defaultContinuousBank('ac');state.bank.tdp=15;state.bank.tdpCeiling=25;state.patch=patchContinuousBank;state.bankRevision=0;state.snapshot=()=>({identity:{scope:'global',followEffective:true,side:'ac',actualSide:'ac',exe:'',pid:0,processCreated:'',generation:1,revision:'captured-'+state.bankRevision},side:'ac',bank:structuredClone(state.bank),controls:{version:1,ac:structuredClone(state.bank),dc:structuredClone(state.bank)},frameRates:{ac:{mode:'off'},dc:{mode:'off'}},hardwareMinimum:5,hardwareMaximum:30,hybrid:true,smtAvailable:false,hyperThreadMode:'default',configured:true});
state.model=defaultRadialSettings();
// Retain explicit legacy direct actions while checking the new fan group separately.
state.model.pages[0].items[6]={id:'tdp',label:'TDP',action:'tdp',enabled:true};state.model.pages[0].items[7]={id:'browserDirect',label:'浏览器',action:'windows.browser',enabled:true};state.model.pages[0].items[3]={id:'fanControls',label:'风扇',action:'fan',enabled:true};
state.model.pages[0].items[4]={id:'settings',label:'设置',action:'page.settings',enabled:true};
const inputPage=defaultRadialSettings().pages[0];inputPage.id='input-test';inputPage.items.forEach(item=>{if(!item.action.startsWith('input.'))item.id='input-fixture-'+item.id;item.children?.forEach(child=>child.id='input-fixture-'+child.id)});state.model.pages.push(inputPage);state.model.pages[0].items[2]={id:'monitor',label:'监控',action:'page.monitor',enabled:true};
const utilityPage=defaultRadialSettings().pages[0];utilityPage.id='utility-test';utilityPage.items.forEach(item=>{item.id='utility-'+item.id;item.children?.forEach(child=>child.id='utility-'+child.id)});state.model.pages.push(utilityPage);
const levelPage=defaultRadialSettings().pages[0];levelPage.id='level-test';levelPage.items.forEach((item,i)=>{item.id='level-fixture-'+i;item.children?.forEach((child,j)=>child.id='level-fixture-'+i+'-'+j)});levelPage.items[0]={id:'volume-test',label:'Volume',action:'system.volume',enabled:true};levelPage.items[1]={id:'brightness-test',label:'Brightness',action:'display.brightness',enabled:true};state.model.pages.push(levelPage);
state.nativePower=()=>({phase:state.ready?'ready':'suspending',generation:state.power,suspendSerial:state.suspendSerial,inputReady:state.ready,hardwareWritesAllowed:state.hardwareWritesAllowed,notificationPending:state.notificationPending,known:state.known,publicationRevision:state.publicationRevision,observedNotificationSequence:state.notificationSequenceOverride??state.publicationRevision});
state.input.nativeRequests=[];
state.input.admit=(kind,permit)=>{const p=state.nativePower(),wire=permit?.wire;
 const accepted=wire?.powerPublicationRevision===p.publicationRevision&&JSON.stringify(wire.powerScope)===JSON.stringify([p.generation,p.suspendSerial,p.observedNotificationSequence]);
 state.input.nativeRequests.push({kind,wire,accepted});return accepted;};
state.invoke=async(cmd,args)=>{if(cmd==='power.lifecycle')return state.nativePower();if(cmd==='radial.testing.configure'){const p=state.nativePower();assert.equal(args.powerPublicationRevision,p.publicationRevision);assert.deepEqual(args.powerScope,[p.generation,p.suspendSerial,p.observedNotificationSequence]);state.testingRequests.push(structuredClone(args));const failedDisable=!args.enabled&&state.rejectNextDisable;if(failedDisable)state.rejectNextDisable=false;return {ok:!failedDisable&&(!args.enabled||state.testingAck),enabled:!!args.enabled&&state.testingAck,reason:'fixture native admission refused'};}state.calls.push({cmd,args});if(cmd==='radial.create'){const receipt={id:state.created.length+1,nonce:args.nonce};state.created.push({receipt,args});if(state.delay)await state.delay.promise;return receipt;}if(cmd==='radial.result'){state.results.push(args);return true;}if(cmd==='radial.close'){state.closed.push(args);return true;}return true;};
const nativePowerTransition=ready=>{state.ready=ready;state.hardwareWritesAllowed=ready;state.notificationPending=false;state.publicationRevision++;emit('power.lifecycleChanged',state.nativePower());};
const invokeOrdinary=state.invoke;
state.invoke=(cmd,args,options)=>{
 if(cmd==='radial.level'){
   const p=state.nativePower();assert.deepEqual(args.powerScope,[p.generation,p.suspendSerial,p.observedNotificationSequence]);assert.equal(args.powerPublicationRevision,p.publicationRevision);
   const source='fixture:'+args.action;
   if(args.value===undefined){
     state.calls.push({cmd,args});
     const held=state.levelReadReply;
     return Promise.resolve(held).then(()=>({ok:true,value:held?19:state.levelReadValues?.[args.action]??40,source}));
   }
   assert.equal(args.source,source);
   (state.levelWrites??=[]).push(args);
   const held=state.levelReply;state.levelReply=null;
   return Promise.resolve(held).then(()=>({ok:true,value:args.value,source}));
 }
 if(cmd==='radial.result'&&args.powerPublicationRevision!==undefined){
   const native=state.nativePower();
   assert.deepEqual(args.powerScope,[native.generation,native.suspendSerial,native.observedNotificationSequence]);
   assert.equal(args.powerPublicationRevision,native.publicationRevision);
   if (args.result.levels && state.retireLevelResult) {
     state.retireLevelResult = false;
     ++state.publicationRevision;
     return Promise.resolve(false);
   }
   if(args.result.feedbackProof==='windows-accepted'&&state.retireTaskViewFeedback){state.retireTaskViewFeedback=false;++state.publicationRevision;return Promise.resolve(false);}
 }
 if(cmd==='radial.result'&&args.result.feedbackOnly){state.feedbackReceipts.push(args);return Promise.resolve(true);}
 if(cmd==='radial.openWindowsTarget'){
   const power=state.nativePower();
   assert.deepEqual(args.powerScope,[power.generation,power.suspendSerial,power.observedNotificationSequence]);
   assert.equal(args.powerPublicationRevision,power.publicationRevision);
   assert(options.signal&&!options.signal.aborted);
   assert(['windows.thisPc','windows.browser'].includes(args.target));
   state.windows.push(args.target==='windows.thisPc'?['explorer.exe',['shell:MyComputerFolder']]:['https://www.bing.com/']);
   const reply=state.nextShellReply;state.nextShellReply=undefined;
   return Promise.resolve(reply===undefined?true:reply);
 }
 return invokeOrdinary(cmd,args,options);
};
const cueFor=id=>state.feedbackReceipts.filter(row=>row.result.requestId===id);
const emit=(event,data)=>{if(event==='radial.summon-request')data={issuedAt:Date.now(),expiresAt:Date.now()+4000,powerGeneration:state.power,powerSuspendSerial:state.suspendSerial,powerNotificationSequence:state.nativePower().observedNotificationSequence,nativeDocument:'1',...(data.source==='settings'?{powerPublicationRevision:state.publicationRevision}:{}),...data};for(const cb of state.handlers.get(event)||[])cb(data);};
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,2));}throw Error('Radial owner did not settle');}
state.feedback=[];state.pageShows=0;
const router={currentRoute:{value:{path:'/schedule'}},async push(path){state.windows.push(path);const reply=state.nextRoute;state.nextRoute=null;if(reply)return reply(path);router.currentRoute.value={path};}};
let host=startRadialHost(router);
const check=(v)=>{assert.ok(v);checks++;};
{
 for (const source of ['monitor','shortcut','fullscreen','fullscreen-raw','settings']) emit('radial.summon-request',{source});
 window.dispatchEvent(new Event('ymcc:radial-settings-changed'));
 await new Promise(resolve=>setTimeout(resolve,5));
 check(state.handlers.size===0);check(state.calls.length===0);check(state.created.length===0);
 check(state.windows.length===0);check(state.writes.length===0);host.stop();host.stop();check(state.closed.length===0);
}
const defaultGateChecks=checks;
const releaseFixturePower=onSharedPowerLifecycle(()=>{});
beginSharedPowerLifecycleReadback()(state.nativePower());
phase='public-contract-refusal';
state.testingAck=false;await assert.rejects(setRadialTestingPreference(true),/fixture native admission refused/);check(!isRadialTestingEnabled());check(![...state.handlers.keys()].some(k=>k.startsWith('radial.'))&&state.calls.length===0&&state.created.length===0);
state.rejectNextDisable=true;
const beforeOffRetry=state.testingRequests.length;
await assert.rejects(setRadialTestingPreference(false),/fixture native admission refused/);
await syncRadialTestingPreference();check(!isRadialTestingEnabled());
assert.deepEqual(state.testingRequests.slice(beforeOffRetry).map(a=>a.enabled),[false,false]);checks++;
phase='public-contract-repeat-disabled';
const settledOffCount=state.testingRequests.length;
await Promise.all([syncRadialTestingPreference(),syncRadialTestingPreference(),syncRadialTestingPreference()]);
assert.equal(state.testingRequests.length,settledOffCount,'An acknowledged disable must not repeat native cleanup');checks++;
phase='public-contract-admission';
state.testingAck=true;await setRadialTestingPreference(true);check(isRadialTestingEnabled()&&getUiSetting('radialTestingEnabled'));check(state.testingRequests.some(value=>value.enabled===true));
const beforeSecondOff=state.testingRequests.length;
await setRadialTestingPreference(false);
assert.deepEqual(state.testingRequests.slice(beforeSecondOff).map(a=>a.enabled),[false]);checks++;
await setRadialTestingPreference(true);check(isRadialTestingEnabled());
releaseFixturePower();
// Explicit menu data is local to the original memory settings terminal.
state.model.enabled=true;
host=startRadialHost(router);
phase='admitted-idle-heartbeat';
assert.equal(heartbeatTimers.size,0,'An admitted host without an open wheel must own no heartbeat timer');checks++;
const idleCallbacks=heartbeatCallbacks;await advanceHeartbeat(120000);
assert.equal(heartbeatCallbacks,idleCallbacks,'Two virtual idle minutes must perform no heartbeat callbacks');checks++;const idleCallbackDelta=heartbeatCallbacks-idleCallbacks;
phase='original-host-business-scenarios';
{
async function summon(source='shortcut'){const count=state.created.length;emit('radial.summon-request',{source,x:42,y:84});await until(()=>state.created.length>count&&state.calls.some(c=>c.cmd==='radial.frame'&&c.args.wheelId===state.created.at(-1).receipt.id));const r=state.created.at(-1).receipt;return{wheelId:r.id,nonce:r.nonce};}
emit('radial.summon-request',{source:'shortcut',issuedAt:Date.now()-7000,expiresAt:Date.now()-1000});await new Promise(r=>setTimeout(r,5));check(state.created.length===0);
emit('radial.summon-request',{source:'shortcut',powerGeneration:0});await new Promise(r=>setTimeout(r,5));check(state.created.length===0);
let owner=await summon();check(state.created.at(-1).args.source==='shortcut');
if(!sleepOnly){
phase='owned-heartbeat-lifecycle';
check(heartbeatTimers.size===1);
const originalInvoke=state.invoke;let keepAliveCalls=0,delayedHeartbeat;
state.invoke=(cmd,args,options)=>{if(cmd==='radial.keepAlive'){keepAliveCalls++;return new Promise((resolve,reject)=>{delayedHeartbeat={resolve,reject,options,args};});}return originalInvoke(cmd,args,options);};
await advanceHeartbeat(2000);check(keepAliveCalls===1);
const firstHeartbeat=delayedHeartbeat;const oldHeartbeatTick=[...heartbeatTimers.values()][0].callback;
await advanceHeartbeat(8000);
assert.equal(keepAliveCalls,1,'A delayed heartbeat must not accumulate requests across later slots');checks++;
emit('radial.closed',owner);check(heartbeatTimers.size===0);
check(firstHeartbeat.options?.signal?.aborted===true);
const afterCloseCallbacks=heartbeatCallbacks;await advanceHeartbeat(120000);check(heartbeatCallbacks===afterCloseCallbacks);
owner=await summon();check(heartbeatTimers.size===1);
await advanceHeartbeat(2000);check(keepAliveCalls===2);
const secondHeartbeat=delayedHeartbeat;const successor=owner,closedBeforeStale=state.closed.length;
oldHeartbeatTick();check(keepAliveCalls===2);
firstHeartbeat.reject(new Error('late previous heartbeat'));
for(let n=0;n<12;n++)await Promise.resolve();
assert.equal(state.closed.length,closedBeforeStale,'Old heartbeat failure must not close the successor wheel');checks++;
await advanceHeartbeat(6000);
assert.equal(keepAliveCalls,2,'Old finally must not clear the successor in-flight heartbeat');checks++;
state.invoke=originalInvoke;secondHeartbeat.resolve(true);
for(let n=0;n<12;n++)await Promise.resolve();
const beforeHealthy=state.calls.filter(c=>c.cmd==='radial.keepAlive').length;
await advanceHeartbeat(2000);check(state.calls.filter(c=>c.cmd==='radial.keepAlive').length===beforeHealthy+1);
const closeBeforeRefusal=state.closed.length;
state.invoke=(cmd,args,options)=>cmd==='radial.keepAlive'?Promise.resolve(false):originalInvoke(cmd,args,options);
await advanceHeartbeat(2000);check(state.closed.length===closeBeforeRefusal+1);check(heartbeatTimers.size===0);
state.invoke=originalInvoke;owner=await summon();
}
phase='original-host-business-scenarios';

let request=0;
async function intent(itemId,extra={}){const before=state.results.length,id='request-'+(++request),now=Date.now();const body={requestId:id,itemId,revision:state.model.revision,issuedAt:now,expiresAt:now+5000,...extra};emit('radial.intent',{...owner,intent:body});await until(()=>state.results.length>before);return {outcome:state.results.at(-1).result,body};}
const sleepBoundaryNames=allowedBoundaryNames;
const sleepResults=[];
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve,entered:false};};
async function sleepFlush(){for(let n=0;n<180;n++)await Promise.resolve();await new Promise(resolve=>originalSetTimeout(resolve,2));}
async function exerciseSleepBoundaries(){
 host.stop();await sleepFlush();
 const selected=sleepBoundary?sleepBoundaryNames.filter(name=>name===sleepBoundary):sleepBoundaryNames;
 const publish=(patch={},deliver=true)=>{Object.assign(state,patch);state.publicationRevision++;const value=state.nativePower();if(deliver)emit('power.lifecycleChanged',value);return value;};
 const pending=()=>{const fact=publish({ready:true,hardwareWritesAllowed:false,notificationPending:true}),shared=getSharedPowerLifecycle();assert(shared&&shared.known===true&&shared.phase==='ready'&&shared.notificationPending===true&&shared.hardwareWritesAllowed===false&&shared.generation===fact.generation,'actual shared source must consume the pending native fact');return fact;};
 const ready=(deliver=true)=>publish({ready:true,hardwareWritesAllowed:true,notificationPending:false,known:true},deliver);
 const closeCurrent=async current=>{emit('radial.closed',current);await sleepFlush();assert.equal(heartbeatTimers.size,0);};
 const isClosed=current=>state.closed.some(row=>row.wheelId===current.wheelId&&row.nonce===current.nonce);
 let requestId=0;
 const sendIntent=(current,itemId,extra={})=>{const now=Date.now(),id='sleep-'+(++requestId);emit('radial.intent',{...current,intent:{requestId:id,itemId,revision:state.model.revision,issuedAt:now,expiresAt:now+4000,...extra}});return id;};
 for(const name of selected){
  phase='sleep-'+name;let held=null,heldFrame,refuseFrame,stopEarlier;
  const invoke=state.invoke;
  try{
   if(name.startsWith('held-steam-'))state.utility.steam.mode='desktop';
   if(name===utilityRefreshBoundary){
    state.utility.steam={known:true,running:true,mode:'desktop',pid:123,birth:'456',reason:''};
    state.utility.monitor.ymccTemplate='A';
   }
   if(name===fanOffPublicationBoundary){
    state.fan.preset='balanced';state.fan.active=true;state.fan.ready=true;state.fan.hasIntent=true;
    state.fan.display=null;
   }
   if(name===inputFanRefreshBoundary){
    state.input.raw={...state.input.raw,revision:state.input.raw.revision+1,outputTarget:{...state.input.raw.outputTarget,persona:'disabled'}};
    state.fan.preset='balanced';state.fan.active=false;state.fan.ready=false;state.fan.hasIntent=false;
   }
   let restore;
   if(name==='same-scope-readmission')stopEarlier=onSharedPowerLifecycle(value=>{
    if(restore&&value.hardwareWritesAllowed===false){const next=restore;restore=null;emit('power.lifecycleChanged',next);}
   });
   ready();host=startRadialHost(router);await sleepFlush();
   let preparation;
   if(tdpPreparationNames.includes(name)){
    const prior=state.nativePower(),native=name==='tdp-preparation-native-rejection',capability=name==='tdp-preparation-held-capability';
    const deferredRenderer=name==='tdp-preparation-renderer-not-ready';
    preparation={prior,native,capability,deferredRenderer,rejections:0};state.preparationReads=[];
    if(native||deferredRenderer){
     state.invoke=(cmd,args,...rest)=>{
      if(cmd==='radial.frame'&&args.powerPublicationRevision!==undefined&&args.frame.tdp.available){
       if(deferredRenderer&&!preparation.next){preparation.next=prior;preparation.rejections++;return Promise.resolve('renderer-not-ready');}
       if(!preparation.next)preparation.next=publish({notificationSequenceOverride:prior.observedNotificationSequence},false);
       const live=state.nativePower();
       assert.deepEqual(args.powerScope,[live.generation,live.suspendSerial,live.observedNotificationSequence]);
       if(args.powerPublicationRevision!==live.publicationRevision){preparation.rejections++;return Promise.resolve(false);}
      }
      return invoke(cmd,args,...rest);
     };
    }else{held=deferred();state[capability?'capabilityRead':'performanceRead']=held;}
   }
   if(name==='duplicate-ready'){
    state.invoke=(cmd,args,...rest)=>{
     if(!heldFrame&&cmd==='radial.frame')return heldFrame=new Promise((_,reject)=>{refuseFrame=reject;});
     return invoke(cmd,args,...rest);
    };
   }
   let current;
   if(name==='duplicate-ready'){
    const count=state.created.length;
    emit('radial.summon-request',{source:'shortcut',x:42,y:84});
    await until(()=>state.created.length>count&&heldFrame);
    const receipt=state.created.at(-1).receipt;
    current={wheelId:receipt.id,nonce:receipt.nonce};
   }else current=await summon();
   assert.equal(heartbeatTimers.size,1);
   const createdBefore=state.created.length,writesBefore=state.writes.length,windowsBefore=state.windows.length;
   let delayedSummon;
   if(name===utilityRefreshBoundary){
    const latestFrame=()=>state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId)?.args.frame;
    await until(()=>latestFrame()?.utilities['steam.controls'].available&&latestFrame()?.utilities['monitor.templates'].available);
    await sleepFlush();
    const prior=state.nativePower();
    const initialSteam=latestFrame().utilities['steam.controls'].selected;
    assert.notEqual(initialSteam,'bigpicture');
    state.utility.steam={known:true,running:true,mode:'bigpicture',pid:123,birth:'456',reason:''};
    held=deferred();let staleRequest, rejected=0;
    state.invoke=async(cmd,args,...rest)=>{
     if(!staleRequest&&cmd==='radial.frame'&&args.frame.utilities['steam.controls'].selected==='bigpicture'){
      staleRequest=args;held.entered=true;await held.promise;
      if(args.powerPublicationRevision!==undefined&&args.powerPublicationRevision!==state.nativePower().publicationRevision){rejected++;return false;}
     }
     return invoke(cmd,args,...rest);
    };
    await advanceHeartbeat(2000);await until(()=>held.entered);
    assert.deepEqual(staleRequest.powerScope,[prior.generation,prior.suspendSerial,prior.observedNotificationSequence]);
    assert.equal(staleRequest.powerPublicationRevision,prior.publicationRevision);
    const newer=publish({},false);
    held.resolve();await until(()=>rejected===1);await sleepFlush();
    assert.equal(latestFrame().utilities['steam.controls'].selected,initialSteam);
    assert.equal(isClosed(current),false);
    emit('power.lifecycleChanged',newer);
    state.utility.monitor.ymccTemplate='B';
    await advanceHeartbeat(2000);
    await until(()=>latestFrame()?.utilities['steam.controls'].selected==='bigpicture'&&latestFrame()?.utilities['monitor.templates'].selected==='B');
    assert.equal(state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId).args.powerPublicationRevision,newer.publicationRevision);
    await closeCurrent(current);
    sleepResults.push({name,passed:true,retiredFrames:1,successorGroups:2});checks++;
    continue;
   }
   if(name===inputFanRefreshBoundary){
    const frames=()=>state.calls.filter(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId);
    const latest=()=>frames().at(-1)?.args.frame;
    const pad=frame=>frame?.input.controls.find(control=>control.key==='padPersona')?.value;
    await until(()=>latest()?.fan.available&&latest()?.input.available&&latest()?.utilities['steam.controls'].available);
    await sleepFlush();
    const prior=state.nativePower(),originalPad=pad(latest()),originalFan=latest().fan.choice;
    assert.notEqual(originalPad,'elite');assert.notEqual(originalFan,'balanced');
    state.input.raw={...state.input.raw,revision:state.input.raw.revision+1,outputTarget:{...state.input.raw.outputTarget,persona:'elite'}};
    state.fan.active=true;state.fan.ready=true;state.fan.hasIntent=true;
    held=deferred();
    const rejected=[];
    state.invoke=async(cmd,args,...rest)=>{
     if(cmd==='radial.frame'&&args.wheelId===current.wheelId&&(pad(args.frame)==='elite'||args.frame.fan.choice==='balanced')){
      if(!held.entered){held.entered=true;await held.promise;}
      if(args.powerPublicationRevision!==undefined&&args.powerPublicationRevision!==state.nativePower().publicationRevision){rejected.push(args);return false;}
     }
     return invoke(cmd,args,...rest);
    };
    await advanceHeartbeat(2000);await until(()=>held.entered);
    const newer=publish({},false);
    held.resolve();await until(()=>rejected.length===2);await sleepFlush();
    assert.deepEqual(rejected.map(args=>args.powerPublicationRevision),[prior.publicationRevision,prior.publicationRevision]);
    assert(rejected.every(args=>JSON.stringify(args.powerScope)===JSON.stringify([prior.generation,prior.suspendSerial,prior.observedNotificationSequence])));
    assert.equal(pad(latest()),originalPad);assert.equal(latest().fan.choice,originalFan);assert.equal(isClosed(current),false);
    emit('power.lifecycleChanged',newer);
    await advanceHeartbeat(2000);
    await until(()=>pad(latest())==='elite'&&latest()?.fan.choice==='balanced');
    assert.equal(frames().at(-1).args.powerPublicationRevision,newer.publicationRevision);
    await closeCurrent(current);
    sleepResults.push({name,passed:true,retiredFrames:rejected.length,successorGroups:2});checks++;
    continue;
   }
   if(preparation){
    const {prior,native,capability,deferredRenderer}=preparation;
    const frames=()=>state.calls.filter(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId&&c.args.frame.tdp.available);
    if(native||deferredRenderer)await until(()=>preparation.rejections===1&&getSharedPowerLifecycle()?.publicationRevision===preparation.next.publicationRevision);
    else{
     await until(()=>held.entered);assert.equal(frames().length,0);
     const notified = capability || name === 'tdp-preparation-notified-snapshot';
     assert.deepEqual(state.preparationReads.map(r=>r.stage),capability?['capability']:['capability','snapshot']);
     preparation.next=publish({notificationSequenceOverride:prior.observedNotificationSequence},notified);
     if (notified) {
      try {
       await sleepFlush();
       assert.equal(state.preparationReads.filter(r=>r.stage==='capability').length,2,'new Ready starts before the old read replies');
       assert.equal(state.preparationReads[0].signal.aborted,true);
       if (!capability) assert.equal(state.preparationReads[1].owner.signal.aborted,true);
       await until(()=>frames().some(c=>c.args.powerPublicationRevision===preparation.next.publicationRevision));
      } finally {held.resolve();}
     } else held.resolve();
     await until(()=>getSharedPowerLifecycle()?.publicationRevision===preparation.next.publicationRevision);
    }
    const next=preparation.next;assert.equal(next.generation,prior.generation);assert.equal(next.suspendSerial,prior.suspendSerial);
    assert.equal(next.observedNotificationSequence,prior.observedNotificationSequence);
    await sleepFlush();assert(!isClosed(current));
    assert(!frames().some(c=>c.args.powerPublicationRevision<next.publicationRevision));
    if (deferredRenderer) {
     assert.equal(frames().length,0);
     await advanceHeartbeat(2000);
    }
    await until(()=>frames().some(c=>c.args.powerPublicationRevision===next.publicationRevision));
    const accepted=frames().find(c=>c.args.powerPublicationRevision===next.publicationRevision).args;
    assert.deepEqual(accepted.powerScope,[next.generation,next.suspendSerial,next.observedNotificationSequence]);
    const reads=state.preparationReads;
    assert.deepEqual(reads.map(r=>r.stage),capability?['capability','capability','snapshot']:['capability','snapshot','capability','snapshot']);
    assert.equal(reads.filter(r=>r.stage==='capability').length,2);
    assert(reads.filter(r=>r.stage==='capability').every(r=>r.refresh&&r.signal instanceof AbortSignal));
    assert(reads.filter(r=>r.stage==='snapshot').every(r=>r.scope==='effective'&&r.access==='read-only'&&r.owner.signal===r.owner.profilePreparation.signal));
    assert.equal(state.writes.length,writesBefore);
    await advanceHeartbeat(2000);await sleepFlush();assert.equal(reads.filter(r=>r.stage==='capability').length,2);
    await closeCurrent(current);
    sleepResults.push({name,passed:true,publicationOnly:!deferredRenderer,oldFrames:0,successorFrames:1,nativeRefusals:preparation.rejections});checks++;
    continue;
   }else if(name==='settings-summon-publication'){
    const old=state.nativePower(),oldRequest={source:'settings',powerPublicationRevision:old.publicationRevision};
    const next=publish({notificationSequenceOverride:old.observedNotificationSequence});
    assert.equal(getSharedPowerLifecycle().publicationRevision,next.publicationRevision);
    emit('radial.summon-request',oldRequest);await sleepFlush();
    assert.equal(isClosed(current),false,'stale settings publication must not toggle the active wheel');
    const dispatch=deferred();
    state.invoke=async(cmd,args,options)=>{
     if(cmd==='radial.close'&&args.userInitiated){
      assert.equal(args.powerPublicationRevision,next.publicationRevision);
      assert.deepEqual(args.powerScope,[next.generation,next.suspendSerial,next.observedNotificationSequence]);
      assert.deepEqual([args.wheelId,args.nonce,args.nativeDocument],[current.wheelId,current.nonce,'1']);
      dispatch.entered=true;await dispatch.promise;
      if(args.powerPublicationRevision!==state.nativePower().publicationRevision)return false;
     }
     return invoke(cmd,args,options);
    };
    try{
     emit('radial.summon-request',{source:'settings'});await until(()=>dispatch.entered);
     publish({},false);dispatch.resolve();await sleepFlush();
     assert.equal(isClosed(current),false,'Native refusal must not retire the live wheel');
     assert.equal(heartbeatTimers.size,1);
     emit('power.lifecycleChanged',state.nativePower());
    }finally{dispatch.resolve();state.invoke=invoke;}
    emit('radial.summon-request',{source:'settings'});await until(()=>isClosed(current));
    emit('radial.summon-request',oldRequest);
    emit('radial.summon-request',{source:'settings',powerPublicationRevision:undefined});await sleepFlush();
    assert.equal(state.created.length,createdBefore,'stale or missing publication must not open a wheel');
    held=deferred();state.settingsRead=held;
    emit('radial.summon-request',{source:'settings'});await until(()=>held.entered);
    const latest=publish();held.resolve();await sleepFlush();
    assert.equal(state.created.length,createdBefore,'settings readback must not adopt a newer publication');
    current=await summon('settings');
    assert.equal(state.created.at(-1).args.powerPublicationRevision,latest.publicationRevision);
    await closeCurrent(current);
   }else if(name==='pad-disconnect-publication'){
    const prior=state.nativePower();
    publish({suspendSerial:prior.suspendSerial+1});await sleepFlush();
    assert.equal(isClosed(current),true,'new Ready retires the old wheel');
    current=await summon('settings');
    const receipt=(power,connected=false)=>({connected,
      inputReceiptPowerScope:[power.generation,power.suspendSerial,power.observedNotificationSequence],
      inputReceiptPowerPublicationRevision:power.publicationRevision});
    emit('gamepad.state',receipt(prior));await sleepFlush();
    assert.equal(isClosed(current),false,'a late prior-scope disconnect must leave the new wheel open');
    const sameScope=state.nativePower();
    const latest=publish({notificationSequenceOverride:sameScope.observedNotificationSequence});await sleepFlush();
    emit('gamepad.state',receipt(sameScope));emit('gamepad.state',{connected:false});await sleepFlush();
    assert.equal(isClosed(current),false,'older publication and unscoped frames cannot close the wheel');
    const next={...latest,publicationRevision:latest.publicationRevision+1};
    emit('gamepad.state',receipt(next));await sleepFlush();
    assert.equal(isClosed(current),false,'a future disconnect cannot close before owner confirmation');
    emit('gamepad.state',receipt(next,true));
    emit('gamepad.state',receipt(latest));await sleepFlush();
    assert.equal(isClosed(current),false,'an older frame cannot supersede the newer connected observation');
    ready();await sleepFlush();
    assert.equal(isClosed(current),false,'a connected frame cancels the buffered disconnect');
    const retiredPending={...state.nativePower(),publicationRevision:state.publicationRevision+1};
    emit('gamepad.state',receipt(retiredPending));await sleepFlush();
    await closeCurrent(current);
    current=await summon('settings');
    ready();await sleepFlush();
    assert.equal(isClosed(current),false,'a buffered disconnect is retired with the wheel that received it');
    const missed=ready(false),closeCount=state.closed.length;
    emit('gamepad.state',receipt(missed));await sleepFlush();
    assert.equal(getSharedPowerLifecycle()?.publicationRevision,missed.publicationRevision,'future disconnect requests a missed owner publication');
    assert.equal(isClosed(current),true,'confirmed current disconnect closes the wheel');
    assert.equal(state.closed.length,closeCount+1);
    assert.equal(heartbeatTimers.size,0);
   }else if(name==='same-scope-readmission'){
    const old=state.nativePower(),before=getSharedPowerLifecycle();
    const issuedAt=Date.now()-50;
    delayedSummon={source:'shortcut',powerGeneration:old.generation,powerSuspendSerial:old.suspendSerial,powerNotificationSequence:old.observedNotificationSequence,issuedAt,expiresAt:issuedAt+4000};
    emit('power.lifecycleChanged',{...old,publicationRevision:old.publicationRevision+1});await sleepFlush();
    assert.equal(isClosed(current),false,'publication metadata alone keeps the wheel open');
    restore={...old,publicationRevision:old.publicationRevision+3};
    emit('power.lifecycleChanged',{...old,publicationRevision:old.publicationRevision+2,hardwareWritesAllowed:false});await sleepFlush();
    const after=getSharedPowerLifecycle();
    assert.equal(after.admissionRevision,before.admissionRevision+1);
    assert.deepEqual([after.generation,after.suspendSerial,after.observedNotificationSequence],[before.generation,before.suspendSerial,before.observedNotificationSequence]);
    assert.equal(after.hardwareWritesAllowed,true);
    assert.equal(isClosed(current),true,'same-scope retirement must close the old wheel');
    assert.equal(heartbeatTimers.size,0);
    sendIntent(current,'settings');await sleepFlush();assert.equal(state.windows.length,windowsBefore);
    state.publicationRevision+=4;
   }else if(name==='pending-active'){
    const old=state.nativePower();pending();await sleepFlush();
    assert.equal(isClosed(current),true,'pending shared power must retire the current radial session');
    assert.equal(heartbeatTimers.size,0,'pending shared fence must release the owned heartbeat');
    emit('power.lifecycleChanged',old);await sleepFlush();assert.equal(heartbeatTimers.size,0);ready();await sleepFlush();
   }else if(name==='pending-summon'){
    await closeCurrent(current);pending();await sleepFlush();
    emit('radial.summon-request',{source:'settings'});await sleepFlush();
    assert.equal(state.created.length,createdBefore,'unadmitted Ready must reject a fresh radial summon');ready();await sleepFlush();
   }else if(name==='incomplete-ready'){
    const incomplete={...state.nativePower(),publicationRevision:undefined};
    held=deferred();state.powerRead=held;
    const id=sendIntent(current,'settings');await until(()=>held.entered);
    held.resolve(incomplete);await until(()=>state.results.some(row=>row.result.requestId===id)||state.windows.length!==windowsBefore);
    assert.equal(state.windows.length,windowsBefore,'an incomplete direct receipt must not open a page');
    assert.equal(state.results.find(row=>row.result.requestId===id)?.result.ok,false);
    await closeCurrent(current);
    held=deferred();state.powerRead=held;
    emit('radial.summon-request',{source:'settings'});await until(()=>held.entered);
    held.resolve(incomplete);await sleepFlush();
    assert.equal(state.created.length,createdBefore,'an incomplete direct receipt must not create a wheel');
   }else if(name==='held-power'||name==='held-settings'){
    await closeCurrent(current);held=deferred();const captured=state.nativePower();
    if(name==='held-power')state.powerRead=held;else state.settingsRead=held;
    emit('radial.summon-request',{source:'settings'});await until(()=>held.entered);
    pending();ready();held.resolve(captured);await sleepFlush();
    assert.equal(state.created.length,createdBefore,'retired pending summon read must not create a wheel after same-generation recovery');
   }else if(name==='summon-readback-first'||name==='summon-readback-held-power'){
    await closeCurrent(current);held=deferred();const heldPower=name==='summon-readback-held-power';
    if(heldPower)state.powerRead=held;else state.settingsRead=held;
    const old=state.nativePower();
    emit('radial.summon-request',{source:'settings'});await until(()=>held.entered);
    emit('radial.summon-request',{source:'settings',powerSuspendSerial:old.suspendSerial+2});await sleepFlush();
    assert.equal(getSharedPowerLifecycle().suspendSerial,old.suspendSerial,'a newer hint without a matching Native receipt cannot advance shared power');
    if(heldPower)assert.equal(held.signal?.aborted,false,'the unconfirmed hint cannot retire the older power read');
    emit('radial.summon-request',{source:'settings'});await sleepFlush();
    assert.equal(state.created.length,createdBefore,'a same-period duplicate cannot bypass the old preflight');
    state.suspendSerial++;state.publicationRevision++;
    const next=state.nativePower();
    emit('radial.summon-request',{source:'settings'});await sleepFlush();
    assert.equal(state.created.length,createdBefore+1,'the new period summon must use Native readback while the previous preflight is held');
    assert.equal(getSharedPowerLifecycle().suspendSerial,next.suspendSerial,'the readback must advance the one shared source');
    if(heldPower)assert.equal(held.signal?.aborted,true,'confirmed new Ready releases the obsolete power IPC wait');
    const fresh=state.created.at(-1),owner={wheelId:fresh.receipt.id,nonce:fresh.receipt.nonce};
    assert.equal(fresh.args.powerSuspendSerial,next.suspendSerial);assert.equal(heartbeatTimers.size,1);
    held.resolve(old);emit('power.lifecycleChanged',old);emit('radial.summon-request',{source:'settings',powerSuspendSerial:old.suspendSerial});await sleepFlush();
    assert.equal(state.created.length,createdBefore+1);assert.equal(isClosed(owner),false,'late old work must not touch the current wheel');
    await closeCurrent(owner);
   }else if(name==='held-checkpoint'){
    held=deferred();state.settingsRead=held;sendIntent(current,'settings');await until(()=>held.entered);
    pending();ready();held.resolve();await sleepFlush();
    assert.equal(state.windows.length,windowsBefore,'retired settings checkpoint must not open a page');
    assert.equal(isClosed(current),true);assert.equal(heartbeatTimers.size,0);
   }else if(name==='held-create'){
    await closeCurrent(current);held=deferred();state.delay=held;
    emit('radial.summon-request',{source:'settings'});await until(()=>state.created.length>createdBefore);
    const late=state.created.at(-1).receipt;pending();ready();held.resolve();await sleepFlush();state.delay=null;
    assert.equal(isClosed({wheelId:late.id,nonce:late.nonce}),true,'late created wheel must return its exact native receipt');
    assert.equal(heartbeatTimers.size,0,'retired create must not acquire a heartbeat');
   }else if(['held-action-power','action-readback-first','held-input-power','held-utility-power','settling-performance'].includes(name)){
    const getResult=id=>state.results.find(r=>r.result.requestId===id)?.result;
    const frames=()=>state.calls.filter(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId).map(c=>c.args.frame).reverse();
    const input=name==='held-input-power',utility=name==='held-utility-power',settling=name==='settling-performance';
    const source=()=>input?frames().find(frame=>frame.input.available)?.input:utility?frames().find(frame=>frame.utilities['monitor.templates'].available)?.utilities['monitor.templates']:frames().find(frame=>frame.performance.enabled)?.performance;
    await until(source);
    const writes=input?state.input.calls:utility?state.utility.calls:state.writes,before=writes.length;
    const template=state.utility.monitor.ymccTemplate==='A'?'B':'A';
    const apply=()=>input?sendIntent(current,'virtualPad',{inputField:'padPersona',inputValue:'elite',inputRevision:source().sourceRevision}):utility?sendIntent(current,'utility-monitor',{utilityChoice:template,utilityRevision:source().sourceRevision}):sendIntent(current,'pages',{control:'tdp',value:18,controlRevision:source().sourceRevision});
    const prior=state.nativePower();held=deferred();
    if(settling){state.ack=true;state.performanceAck=held;}else{held.skip=input||utility?1:0;state.powerRead=held;}
    const old=apply();await until(()=>held.entered||getResult(old));assert(held.entered,'expected to reach held checkpoint or settlement: '+getResult(old)?.message);
    emit('power.lifecycleChanged',{...prior,publicationRevision:prior.publicationRevision+1});await sleepFlush();
    assert.equal(getResult(old),undefined,'publication metadata alone leaves the old action read in flight');
    const broadcast=name!=='action-readback-first';
    state.publicationRevision++;
    const next=publish({},broadcast);
    if(!broadcast)held.resolve(next);
    await sleepFlush();
    assert.equal(getResult(old)?.ok,settling?undefined:false,'only an already-dispatched action can remain pending across this edge');
    assert.equal(writes.length,before+(settling?1:0),'a superseded action must not reach its write owner');
    assert.equal(isClosed(current),false,'sequence alone keeps the wheel open');
    assert.equal(getSharedPowerLifecycle().observedNotificationSequence,next.observedNotificationSequence,'ordered readback and broadcast use the same shared authority');
    if(settling){held.resolve();await until(()=>getResult(old));assert.equal(getResult(old).proof,'write-ack','already dispatched action keeps its owner receipt');assert.equal(getResult(old).ok,false);assert.equal(getResult(old).applied,false);assert.equal(getResult(old).feedbackProof,undefined);}
    else{
     state.ack=true;
     const successor=apply();await until(()=>getResult(successor));
     assert.equal(getResult(successor).ok,true);
     assert.equal(held.signal?.aborted,true);
    }
    held.resolve(prior);emit('power.lifecycleChanged',prior);await sleepFlush();
    assert.equal(writes.length,before+1,'old reply and old notice do not replay the action');
    await closeCurrent(current);
    // This case has one explicitly admitted successor, unlike the sleep cases below.
    current=await summon('settings');
    const beforePage=state.windows.length;sendIntent(current,'settings');await until(()=>state.windows.length>=beforePage+2);
    assert.equal(isClosed(current),true);
    sleepResults.push({name,passed:true,sameGeneration:state.power,newExplicitSummon:true,retiredWrites:0,successorWrites:settling?0:1,settledWrites:settling?1:0});checks++;
    continue;
   }else if(utilityAndPerfReadNames.includes(name)){
    const getResult=id=>state.results.find(r=>r.result.requestId===id)?.result;
    const frame=()=>state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId&&c.args.frame.tdp.available&&
     c.args.frame.utilities['monitor.templates'].available&&c.args.frame.utilities['steam.controls'].available)?.args.frame;
    await until(frame);await sleepFlush();
    const before=state.utility.calls.length,writes=state.writes.length,prior=state.nativePower();
    const monitor=name.startsWith('held-monitor-'),steam=name.startsWith('held-steam-'),utility=monitor||steam;
    const post=name==='held-monitor-after-save'||name==='held-steam-after-submit';
    const oldTemplate=state.utility.monitor.ymccTemplate,newTemplate=oldTemplate==='A'?'B':'A';
    const selectUtility=(group,choice)=>sendIntent(current,group==='monitor.templates'?'utility-monitor':'utility-steam',
     {utilityChoice:choice,utilityRevision:frame().utilities[group].sourceRevision});
    const legacy=name==='held-tdp-capability'||name==='held-tdp-publication';
    const selectPerf=value=>legacy?sendIntent(current,'tdp',{value}):sendIntent(current,'pages',
     {control:'tdp',value,controlRevision:frame().performance.sourceRevision});
    if(name.endsWith('-publication')){
     state.notificationSequenceOverride=prior.observedNotificationSequence;
     state.capabilityRead=held=deferred();state.ack=true;
     const stale=selectPerf(16);await until(()=>held.entered);
     const latest=publish();held.resolve();await until(()=>getResult(stale));
     assert.equal(getResult(stale).ok,false);assert.equal(getResult(stale).feedbackProof,undefined);assert.equal(state.writes.length,writes);
     state.performanceAck=held=deferred();
     const settling=selectPerf(17);await until(()=>held.entered);
     assert.equal(state.writes.at(-1).publication,latest.publicationRevision);
     const successorPower=publish();held.resolve();await until(()=>getResult(settling));state.performanceAck=null;
     const retired=getResult(settling);
     assert.equal(retired.ok,false);assert.equal(retired.applied,false);assert.equal(retired.feedbackProof,undefined);
     assert.equal(retired.saved,true);assert.equal(state.writes.length,writes+1);
     assert.equal(retired.performance,undefined);assert.equal(retired.tdp,undefined);
     await until(()=>frame()?.tdp.value===17);
     const recovered=state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId&&c.args.frame.tdp.value===17);
     assert.equal(recovered.args.powerPublicationRevision,successorPower.publicationRevision);
     const successor=selectPerf(18);
     await until(()=>getResult(successor));
     assert.equal(getResult(successor).feedbackProof,'tdp-write-ack',getResult(successor).message);
     assert.deepEqual(state.writes.slice(writes).map(row=>row.publication),[latest.publicationRevision,successorPower.publicationRevision]);
     await closeCurrent(current);
     sleepResults.push({name,passed:true,preDispatchWrites:0,settledWrites:1,staleSuccessFeedback:0,successorWrites:1});checks++;
     continue;
    }
    held=deferred();held.skip=post?1:0;
    if(utility)state.utility[monitor?'monitorRead':'steamRead']=held;
    else state[name==='held-performance-snapshot'?'performanceRead':'capabilityRead']=held;
    state.ack=true;
    const old=monitor?selectUtility('monitor.templates',newTemplate):steam?selectUtility('steam.controls','bigpicture'):selectPerf(16);
    await until(()=>held.entered||getResult(old));assert(held.entered,'expected to reach the selected real action read');
    assert.equal(state.utility.calls.length,before+(post?1:0));assert.equal(state.writes.length,writes);
    assert.equal(cueFor(old).length,steam&&post?1:0,'Steam acceptance precedes the held read; preflight has no cue');
    const next=publish();await sleepFlush();
    assert.equal(getResult(old)?.ok,false,'retired utility or performance read must release the wheel before its return');
    assert.equal(isClosed(current),false);
    if(post){const group=monitor?'monitor.templates':'steam.controls',selected=monitor?newTemplate:'bigpicture';
     assert.equal(frame().utilities[group].selected,selected,'current wheel must observe the submitted operation without replay');}
    const monitorChoice=post?oldTemplate:newTemplate,monitorRevision=monitor?frame().utilities['monitor.templates'].sourceRevision:undefined;
    const successor=monitor?selectUtility('monitor.templates',monitorChoice):steam?selectUtility('steam.controls','stop'):selectPerf(18);
    await until(()=>getResult(successor));assert.equal(getResult(successor).ok,true,getResult(successor).message);
    if(monitor){const receipt=getResult(successor);
     assert.equal(receipt.feedbackProof,'monitor-template-saved');assert.equal(receipt.itemId,'utility-monitor');
     assert.equal(receipt.utilityChoice,monitorChoice);assert.equal(receipt.utilityRevision,monitorRevision);
     assert.equal(getResult(old)?.utilityRevision,undefined,'retired monitor selection does not carry audio authority');
    }
    if(steam)assert.equal(cueFor(successor).length,1);
    held.resolve();emit('power.lifecycleChanged',prior);await sleepFlush();
    const expectedCalls=monitor?(post?['template:'+newTemplate,'template:'+oldTemplate]:['template:'+newTemplate]):steam?(post?['bigpicture:123','stop:123']:['stop:123']):[];
    assert.deepEqual(state.utility.calls.slice(before),expectedCalls);
    assert.equal(getResult(old)?.feedbackProof,undefined,'retired utility cannot confirm after a power notification');
    assert.equal(cueFor(old).length,steam&&post?1:0,'retiring an old read never replays its cue');
    assert.deepEqual(state.writes.slice(writes).map(row=>row.patch.tdp),utility?[]:[18]);
    assert.equal(getSharedPowerLifecycle().observedNotificationSequence,next.observedNotificationSequence);
    await closeCurrent(current);
    sleepResults.push({name,passed:true,originalSubmissions:post?1:0,successorSubmissions:1});checks++;
    continue;
   }else if(settingsActionReadNames.includes(name)){
    const getResult=id=>state.results.find(r=>r.result.requestId===id)?.result;
    const frame=()=>state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId&&c.args.frame.tdp.available);
    await until(frame);await sleepFlush();
    const prior=state.nativePower(),oldSettings=structuredClone(state.model),writes=state.writes.length;
    const shared=name==='held-action-shared-settings';
    held=deferred();held.shared=shared;held.skip=name==='held-tdp-final-settings'?1:0;state.settingsRead=held;
    state.ack=true;
    const old=sendIntent(current,'tdp',{value:16});await until(()=>held.entered||getResult(old));
    assert.equal(held.entered,true,'fixture must reach the selected settings checkpoint');
    emit('power.lifecycleChanged',{...prior,publicationRevision:prior.publicationRevision+1});await sleepFlush();
    assert.equal(getResult(old),undefined,'publication revision alone does not revoke an action');
    state.publicationRevision++;const next=publish();await sleepFlush();
    assert.equal(getResult(old)?.ok,false,'retired settings preflight must release the open wheel before its read returns');
    assert.equal(state.writes.length,writes);
    assert.equal(isClosed(current),false,'a new sequence alone retains the wheel');
    const successor=sendIntent(current,'tdp',{value:18});
    if(shared){
     await until(()=>held.reads===2||getResult(successor));assert.equal(held.reads,2,'new action may join the repository read under its own epoch');
     assert.equal(getResult(successor),undefined);assert.equal(state.writes.length,writes,'joining a read cannot substitute for current settings');
     state.settingsRead=null;held.resolve();
    }
    await until(()=>getResult(successor));assert.equal(getResult(successor).ok,true);
    assert.deepEqual(state.writes.slice(writes).map(row=>row.patch.tdp),[18]);
    held.resolve(oldSettings);emit('power.lifecycleChanged',prior);await sleepFlush();
    assert.equal(state.writes.length,writes+1);assert.equal(isClosed(current),false);
    assert.equal(getSharedPowerLifecycle().observedNotificationSequence,next.observedNotificationSequence);
    await closeCurrent(current);
    sleepResults.push({name,passed:true,retiredWrites:0,successorWrites:1,sharedSettingsRead:shared});checks++;
    continue;
   }else if(inputPublicationNames.includes(name)){
    const getResult=id=>state.results.find(r=>r.result.requestId===id);
    const source=()=>state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId&&c.args.frame.input?.available)?.args.frame.input;
    const apply=(value,frame=source())=>sendIntent(current,'virtualPad',{inputField:'padPersona',inputValue:value,inputRevision:frame.sourceRevision});
    await until(source);await sleepFlush();
    const before=state.input.calls.length,offset=state.input.nativeRequests.length;
    const committed=name==='settling-input-publication-cas',native=name==='held-input-publication-native-cas';
    const oldValue=state.input.raw.outputTarget.persona==='elite'?'dualsense-edge':'elite';
    held=deferred();
    if(committed)state.input.casHold=held;
    else if(native)state.input.nativeCasHold=held;
    else {held.skip=0;state.input.readHold=held;}
    const old=apply(oldValue);await until(()=>held.entered||getResult(old));assert(held.entered);
    const prior=state.nativePower();const next=publish({notificationSequenceOverride:prior.observedNotificationSequence},!native);
    assert.equal(next.generation,prior.generation);assert.equal(next.suspendSerial,prior.suspendSerial);
    assert.equal(next.observedNotificationSequence,prior.observedNotificationSequence);
    assert(!isClosed(current));held.resolve();await until(()=>getResult(old));
    assert.equal(getResult(old).result.ok,false);assert.equal(getResult(old).result.feedbackProof,undefined);
    assert.equal(state.input.calls.length,before+(committed?1:0));
    const powerWire=p=>({powerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],powerPublicationRevision:p.publicationRevision});
    assert.deepEqual(state.input.nativeRequests.slice(offset),native||committed?[{kind:'cas',wire:powerWire(prior),accepted:committed}]:[]);
    emit('power.lifecycleChanged',next);await sleepFlush();
    const nextValue=state.input.raw.outputTarget.persona==='steamdeck'?'elite':'steamdeck';
    assert.equal(getResult(old).result.input,undefined, 'retired result can settle the request but cannot publish input');
    if(committed)await until(()=>source()?.controls.find(control=>control.key==='padPersona')?.value===oldValue);
    const successor=apply(nextValue);await until(()=>getResult(successor));
    const receipt=getResult(successor);assert.equal(receipt.result.ok,true,receipt.result.message);
    assert.equal(receipt.result.feedbackProof,'input-choice-saved');
    assert.equal(receipt.powerPublicationRevision,next.publicationRevision);
    const expectedPorts=nextValue==='steamdeck'?['joyxoff','cas','clear']:['cas','clear'];
    assert.deepEqual(state.input.nativeRequests.slice(-expectedPorts.length),expectedPorts.map(kind=>({kind,wire:powerWire(next),accepted:true})));
    assert.deepEqual(state.input.calls.slice(before).map(patch=>patch.outputTarget.persona),committed?[oldValue,nextValue]:[nextValue]);
    assert.equal(state.input.busy(),false);
    await closeCurrent(current);
    sleepResults.push({name,passed:true,publicationOnly:true,oldCommits:committed?1:0,successorCommits:1});checks++;
    continue;
   }else if(inputReadNames.includes(name)){
    const getResult=id=>state.results.find(r=>r.result.requestId===id)?.result;
    const source=()=>state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId&&c.args.frame.input?.available)?.args.frame.input;
    const apply=value=>sendIntent(current,'virtualPad',{inputField:'padPersona',inputValue:value,inputRevision:source().sourceRevision});
    await until(source);await sleepFlush();
    const before=state.input.calls.length,oldValue=state.input.raw.outputTarget.persona==='elite'?'dualsense-edge':'elite';
    const newValue=oldValue==='elite'?'dualsense-edge':'elite';
    const cas=name==='settling-input-cas',sameWheelSave=name==='held-input-saved-read-same-wheel';
    const alreadySaved=cas||name==='held-input-saved-read'||sameWheelSave;
    const sequenceOnly=name==='held-input-global-read'||sameWheelSave;
    held=deferred();
    if(cas)state.input.casHold=held;
    else {held.skip=alreadySaved?2:inputReadNames.indexOf(name);state.input.readHold=held;}
    const old=apply(oldValue);await until(()=>held.entered||getResult(old));assert(held.entered,'fixture must hold the selected actual input stage');
    assert.equal(state.input.calls.length,before+(alreadySaved?1:0));
    const prior=state.nativePower();const next=publish(sequenceOnly?{}:{suspendSerial:prior.suspendSerial+1});await sleepFlush();
    assert.equal(isClosed(current),!sequenceOnly);
    if(cas){
     assert.equal(state.input.busy(),true,'an already submitted input CAS keeps the original lock');
     assert.equal(getResult(old),undefined);held.resolve();await sleepFlush();
     assert.equal(state.input.busy(),false,'the original CAS terminal must release its lock');
    }
    if(!sequenceOnly){current=await summon('settings');await until(source);}
    if(sameWheelSave)assert.equal(source().controls.find(control=>control.key==='padPersona').value,oldValue,
     'the still-open wheel must show the durable save before its retired refresh returns');
    const successor=apply(newValue);await until(()=>getResult(successor));
    assert.equal(getResult(successor).ok,true,'successor input must save while the retired read is still held: '+getResult(successor).message);
    assert.equal(getResult(successor).feedbackProof,alreadySaved?'input-choice-saved':undefined,
     'an admitted successor confirms only if the selected persona really changed');
    assert.equal(state.input.busy(),false);
    held.resolve();emit('power.lifecycleChanged',prior);await sleepFlush();
    assert.equal(getSharedPowerLifecycle().observedNotificationSequence,next.observedNotificationSequence);
    assert.equal(state.input.raw.outputTarget.persona,newValue);
    assert.deepEqual(state.input.calls.slice(before).map(patch=>patch.outputTarget.persona),alreadySaved?[oldValue,newValue]:[newValue]);
    assert.equal(getResult(old)?.feedbackProof,undefined,'retired input save cannot play in the current power period');
    assert.equal(getResult(old)?.ok,sequenceOnly?false:undefined,'old read cannot publish a success to the successor');
    await closeCurrent(current);
    sleepResults.push({name,passed:true,retiredRead:!cas,preexistingSaves:alreadySaved?1:0,successorSaves:1});checks++;
    continue;
   }else if(name===fanOffPublicationBoundary){
    const frame=()=>state.calls.findLast(c=>c.cmd==='radial.frame'&&c.args.wheelId===current.wheelId)?.args.frame.fan;
    await until(()=>frame()?.confirmed);
    const permit=state.nativePower(),before=state.fan.calls.length;
    held=deferred();state.fan.offHold=held;
    let refused;
    state.invoke=(cmd,args,...rest)=>{
     if(cmd==='radial.result'&&args.result.feedbackProof==='fan-off-released'&&args.powerPublicationRevision!==undefined&&
        args.powerPublicationRevision!==state.nativePower().publicationRevision){refused=args;return Promise.resolve(false);}
     return invoke(cmd,args,...rest);
    };
    const id=sendIntent(current,'fanControls',{fanChoice:'off',fanRevision:frame().sourceRevision});
    const response=()=>state.results.find(row=>row.result.requestId===id);
    await until(()=>held.entered&&response());
    assert.equal(response().powerPublicationRevision,permit.publicationRevision);
    assert.equal(response().result.proof,'fan-off-awaiting-release');
    const next=publish({},false);
    held.resolve();await until(()=>refused||cueFor(id).length);
    assert.equal(refused?.powerPublicationRevision,permit.publicationRevision);
    assert.deepEqual(refused?.powerScope,[permit.generation,permit.suspendSerial,permit.observedNotificationSequence]);
    assert.equal(cueFor(id).length,0);
    assert.deepEqual(state.fan.calls.slice(before),['disable']);
    assert.equal(state.fan.active,false);
    emit('power.lifecycleChanged',next);
    await closeCurrent(current);
    sleepResults.push({name,passed:true,releaseCalls:1,staleCuesRefused:1});checks++;
    continue;
   }else if(name==='held-fan-power'||fanReadbackNames.includes(name)){
    const fanFrame=wheel=>[...state.calls].reverse().filter(c=>c.args.wheelId===wheel.wheelId).map(c=>c.args.result?.fan??c.args.frame?.fan).find(fan=>fan?.available);
    const startFan=(wheel,choice)=>sendIntent(wheel,'fanControls',{fanChoice:choice,fanRevision:fanFrame(wheel).sourceRevision});
    const getResult=id=>state.results.find(r=>r.result.requestId===id)?.result;
    await until(()=>fanFrame(current));
    if(fanReadbackNames.includes(name)){
     const prior=state.nativePower(),before=state.fan.calls.length;
     held=deferred();state.fan.powerRead=held;
     const old=startFan(current,'soft');await until(()=>held.entered||getResult(old));
     assert(held.entered,'fan-specific read must be reached after the common action checkpoint');
     const changesSerial=name!=='fan-readback-sequence',suspending=name==='fan-readback-suspending';
     const missed=publish({...changesSerial&&{suspendSerial:prior.suspendSerial+1},
       ...suspending&&{ready:false,hardwareWritesAllowed:false,notificationPending:true}},false);
     assert.equal(getSharedPowerLifecycle().observedNotificationSequence,prior.observedNotificationSequence);
     held.resolve();await sleepFlush();
     assert(!state.fan.calls.slice(before).some(call=>call==='start'||call==='apply'||call.startsWith('preset:')||call.startsWith('save:')),
       'the old fan choice must not save a curve or ask the fan owner to start/apply after missed ingress');
     assert.equal(getSharedPowerLifecycle().observedNotificationSequence,missed.observedNotificationSequence);
     assert.equal(getSharedPowerLifecycle().suspendSerial,missed.suspendSerial);
     assert.equal(getSharedPowerLifecycle().hardwareWritesAllowed,missed.hardwareWritesAllowed);
     assert.equal(held.signal?.aborted,true);
     assert.equal(isClosed(current),changesSerial);
     if(!changesSerial)assert.equal(getResult(old)?.ok,false);
     emit('power.lifecycleChanged',prior);await sleepFlush();
     assert.equal(getSharedPowerLifecycle().observedNotificationSequence,missed.observedNotificationSequence);
     if(suspending){ready();await sleepFlush();}
     if(changesSerial){current=await summon('settings');await until(()=>fanFrame(current));}
     const successor=startFan(current,'aggressive');await until(()=>getResult(successor));
     assert.equal(getResult(successor).ok,true);
     assert.deepEqual(state.fan.calls.slice(before).filter(call=>call.startsWith('save:')),['save:aggressive']);
     await closeCurrent(current);
     sleepResults.push({name,passed:true,oldFanSubmissions:0,successorFanSaves:1,oldReadRetired:true});checks++;
     continue;
    }
    for(const boundary of ['sequence','suspend']){
     if(boundary==='suspend'){await closeCurrent(current);current=await summon('settings');await until(()=>fanFrame(current));}
     held=deferred();state.fan.powerRead=held;const before=state.fan.calls.length;
     const old=startFan(current,'soft');await until(()=>held.entered||getResult(old));
     assert(held.entered,'fan power read was not reached ('+boundary+'): '+getResult(old)?.message);
     const prior=state.nativePower();emit('power.lifecycleChanged',{...prior,publicationRevision:prior.publicationRevision+1});await sleepFlush();
     assert.equal(getResult(old),undefined,'publication metadata alone leaves the old read in flight');
     state.publicationRevision++;
     publish(boundary==='suspend'?{suspendSerial:state.suspendSerial+1}:{});await sleepFlush();
     if(boundary==='suspend'){assert(isClosed(current));current=await summon('settings');await until(()=>fanFrame(current));}
     else assert.equal(isClosed(current),false,'sequence alone must keep the current wheel open');
     const after=startFan(current,'aggressive');await sleepFlush();
     assert(state.fan.calls.slice(before).includes('save:aggressive'),'successor must save before the old power read returns ('+boundary+')');
     await until(()=>getResult(after));assert.equal(getResult(after).ok,true);assert.equal(held.signal?.aborted,true);
     held.resolve();await sleepFlush();assert(!state.fan.calls.slice(before).includes('save:soft'),'late read must not save the retired preset');
    }
    await closeCurrent(current);
   }else if(name==='missing-ready'){
    pending();await sleepFlush();ready(false);
    assert.equal(powerRetryTimers.size,1,'one shared timer owns lost Ready observation');
    const [token,timer]=powerRetryTimers.entries().next().value;powerRetryTimers.delete(token);timer.callback();await sleepFlush();
    assert.equal(getSharedPowerLifecycle().hardwareWritesAllowed,true);assert.equal(powerRetryTimers.size,0);
    assert.equal(isClosed(current),true);assert.equal(heartbeatTimers.size,0);
   }else{
    const fact=ready(),before=state.created.length;for(let n=0;n<100;n++)emit('power.lifecycleChanged',fact);await sleepFlush();
    assert.equal(state.created.length,before,'duplicate Ready must not recreate a wheel');assert.equal(isClosed(current),false);assert.equal(heartbeatTimers.size,1);
    await until(()=>heldFrame);state.invoke=invoke;
    const previousSerial=state.suspendSerial;
    publish({suspendSerial:previousSerial+1});await sleepFlush();
    assert.equal(isClosed(current),true,'coalesced same-generation Ready must retire the previous wheel');
    assert.equal(heartbeatTimers.size,0);
    emit('radial.summon-request',{source:'shortcut',powerSuspendSerial:previousSerial});await sleepFlush();
    assert.equal(state.created.length,before,'an old queued summon must never create a wheel in a new period');
    current=await summon('settings');
    refuseFrame(Error('old wheel frame returned after wake'));
    emit('radial.summon-request',{source:'shortcut',powerSuspendSerial:previousSerial});
    emit('power.lifecycleChanged',fact);await sleepFlush();
    assert.equal(isClosed(current),false,'old frame failure, old summon and old Ready cannot close a new wheel');
    assert.equal(state.created.at(-1).args.powerSuspendSerial,state.suspendSerial,'create must carry the current suspend serial');
    await closeCurrent(current);
   }
   assert.equal(state.writes.length,writesBefore,'retired sleep work must not issue a performance write');
   current=await summon('settings');assert.equal(heartbeatTimers.size,1,'fresh explicit summon works after same-generation Ready');
   if(delayedSummon){
    assert(delayedSummon.expiresAt>Date.now(),'the queued request must still be within its original delivery budget');
    const openCount=state.created.length;
    emit('radial.summon-request',delayedSummon);await sleepFlush();
    assert.equal(isClosed(current),false,'a queued pre-denial summon must not close the newer wheel in the same scope');
    assert.equal(state.created.length,openCount,'an old summon must not replace the current wheel');
    assert.equal(heartbeatTimers.size,1);
   }
   const beforePage=state.windows.length;sendIntent(current,'settings');await until(()=>state.windows.length>=beforePage+2);
   assert.equal(heartbeatTimers.size,0);assert.equal(isClosed(current),true);
   sleepResults.push({name,passed:true,sameGeneration:state.power,newExplicitSummon:true,oldPerformanceWrites:state.writes.length-writesBefore});checks++;
  }finally{
   state.invoke=invoke;state.preparationReads=undefined;refuseFrame?.(Error('fixture returned old frame'));
   state.input.readHold=state.input.casHold=null;
   state.utility.monitorRead=state.utility.steamRead=state.capabilityRead=state.performanceRead=null;
   held?.resolve(state.nativePower());state.notificationSequenceOverride=undefined;state.powerRead=state.settingsRead=state.delay=state.fan.powerRead=state.performanceAck=null;host.stop();stopEarlier?.();await sleepFlush();
   assert.equal(heartbeatTimers.size,0);assert.equal(powerRetryTimers.size,0);assert.equal(getSharedPowerLifecycleDiagnostics().subscriberCount,0);
  }
 }
 assert.deepEqual(sleepResults.map(row=>row.name),selected);
 console.log(JSON.stringify({radialSleepBoundaries:sleepResults}));
}

try{
 if(sleepOnly){
 await exerciseSleepBoundaries();
 finalReport={pass:true,checks,defaultGateChecks,sourceHashes,toolScope:toolScope.report,sleepBoundaries:sleepResults,selectedSleepNames:sleepResults.map(row=>row.name),actualConsumer:'src/radial/host.ts',originalBusinessCasesNotRun:true,hardwareWrites:0,installedApplicationMutated:false};
 }else{
 const activeBefore=state.closed.length,createdBefore=state.created.length;
 for(const source of ['monitor','fullscreen','fullscreen-raw'])emit('radial.summon-request',{source});
 await new Promise(r=>setTimeout(r,10));check(state.closed.length===activeBefore&&state.created.length===createdBefore);
 emit('radial.summon-request',{source:'shortcut'});await until(()=>state.closed.length>activeBefore);check(state.closed.at(-1).wheelId===owner.wheelId);owner=await summon();
 let result=await intent('tdp',{value:16});check(!result.outcome.ok&&result.outcome.proof==='unconfirmed');check(state.writes.length===1);check(state.writes[0].identity.revision==='captured-0');
 emit('radial.intent',{...owner,intent:result.body});await new Promise(r=>setTimeout(r,5));check(state.writes.length===1);
 state.ack=true;result=await intent('tdp',{value:16});check(result.outcome.ok&&result.outcome.proof==='write-ack'&&result.outcome.feedbackProof==='tdp-write-ack');check(state.writes.length===2);
 result=await intent('tdp',{value:100});check(!result.outcome.ok&&state.writes.length===2);
 result=await intent('tdp',{value:16,issuedAt:Date.now()-8000,expiresAt:Date.now()-3000});check(!result.outcome.ok&&state.writes.length===2);
 state.capable=false;result=await intent('tdp',{value:16});check(!result.outcome.ok&&state.writes.length===2);state.capable=true;
 state.model.revision++;result=await intent('browserDirect');check(!result.outcome.ok&&state.windows.length===0);state.model.revision--;
 emit('radial.intent',{...owner,nonce:'stale-session',intent:{requestId:'bad'}});check(state.windows.length===0);
 const count=state.closed.length;nativePowerTransition(false);emit('power.suspending',{});await until(()=>state.closed.length>count);check(state.closed.at(-1).wheelId===owner.wheelId);nativePowerTransition(true);
 owner=await summon('fullscreen');check(state.created.at(-1).args.source==='fullscreen'&&state.created.at(-1).args.x===42);
 nativePowerTransition(false);emit('power.suspending',{});await until(()=>state.closed.some(c=>c.wheelId===owner.wheelId));nativePowerTransition(true);
 owner=await summon('fullscreen-raw');check(state.created.at(-1).args.source==='fullscreen-raw');
 result=await intent('thisPc');check(result.outcome.ok&&result.outcome.feedbackProof==='windows-accepted');await until(()=>state.closed.some(c=>c.wheelId===owner.wheelId));assert.deepEqual(state.windows[0],['explorer.exe',['shell:MyComputerFolder']]);checks++;
 owner=await summon();state.nextShellReply=false;result=await intent('browserDirect');check(!result.outcome.ok&&!result.outcome.feedbackProof&&!state.closed.some(c=>c.wheelId===owner.wheelId));
 for(const target of ['taskView','browserDirect','thisPc']){
   state.notificationSequenceOverride=state.nativePower().observedNotificationSequence;
   let release;state.nextShellReply=new Promise(resolve=>{release=resolve;});
   const before=state.windows.length,late=intent(target);
   await until(()=>state.windows.length===before+1);
   if(target==='taskView'){
    assert.deepEqual(state.taskViewPower,{powerScope:[state.power,state.suspendSerial,state.notificationSequenceOverride],powerPublicationRevision:state.publicationRevision});
    check(state.taskViewSignal&&!state.taskViewSignal.aborted);
   }
   ++state.publicationRevision; // Native changed before event delivery.
   release(true);result=await late;
   check(!result.outcome.ok&&!result.outcome.feedbackProof&&!state.closed.some(c=>c.wheelId===owner.wheelId));
   state.retireTaskViewFeedback=true;
   result=await intent(target);
   check(!result.outcome.ok&&!result.outcome.feedbackProof&&!state.closed.some(c=>c.wheelId===owner.wheelId));
   result=await intent(target);
   check(result.outcome.ok&&result.outcome.feedbackProof==='windows-accepted'&&state.windows.length===before+3);
   await until(()=>state.closed.some(c=>c.wheelId===owner.wheelId));
   delete state.notificationSequenceOverride;
   nativePowerTransition(true);
   owner=await summon();
 }
 {
   phase='serialized-passive-frame-receipts';
   emit('radial.closed',owner);
   const originalInvoke=state.invoke, ack=deferred();
   const submitted=[];
   state.invoke=async(cmd,args,...rest)=>{
    if(cmd!=='radial.frame')return originalInvoke(cmd,args,...rest);
    submitted.push(args);
    const reply=await originalInvoke(cmd,args,...rest);
    if(submitted[0]===args){ack.entered=true;await ack.promise;}
    return reply;
   };
   try{
    owner=await summon();
    await until(()=>ack.entered);
    await sleepFlush();
    assert.equal(submitted.length,1,'a second full frame must wait for the first receipt');
    ack.resolve();
    const final=()=>submitted.at(-1)?.frame;
    await until(()=>final()?.tdp.available&&final()?.levels['system.volume']===40&&final()?.fan.available&&final()?.input.available&&
     final()?.utilities['steam.controls'].available&&final()?.utilities['monitor.templates'].available);
    assert(submitted.every(args=>args.powerPublicationRevision===state.nativePower().publicationRevision));
    checks++;
   }finally{ack.resolve();state.invoke=originalInvoke;}
 }
 for(const advancePower of [false,true]){
   phase=advancePower?'level-intent-power-advanced-before-preflight':'level-intent-after-frame-before-ack';
   emit('radial.closed',owner);
   const originalInvoke=state.invoke, ack=deferred();
   state.invoke=async(cmd,args,...rest)=>{
    const reply=await originalInvoke(cmd,args,...rest);
    if(!ack.entered&&cmd==='radial.frame'&&args.frame.levels['system.volume']===40){
     ack.entered=true;
     await ack.promise;
    }
    return reply;
   };
   try{
    owner=await summon();
    await until(()=>ack.entered);
    const before=state.levelWrites?.length??0;
    const replies=state.results.length;
    const request=intent('volume-test',{value:52});
    await sleepFlush();
    assert.equal(state.levelWrites?.length??0,before);
    assert.equal(state.results.length,replies);
    if(advancePower){
     state.notificationSequenceOverride=state.nativePower().observedNotificationSequence;
     state.publicationRevision++;
    }
    ack.resolve();
    const {outcome}=await request;
    if(advancePower){
     assert.equal(outcome.ok,false);
     assert.equal(state.levelWrites.length,before);
     assert.equal(getSharedPowerLifecycle()?.publicationRevision,state.publicationRevision);
    }else{
     assert.equal(outcome.ok,true,outcome.message);
     assert.equal(state.levelWrites.length,before+1);
     assert.equal(state.levelWrites.at(-1).expected,40);
     assert.equal(state.levelWrites.at(-1).powerPublicationRevision,state.nativePower().publicationRevision);
    }
    checks++;
   }finally{
    ack.resolve();state.invoke=originalInvoke;
    if(advancePower){delete state.notificationSequenceOverride;nativePowerTransition(true);}
   }
 }
 {
   phase='level-preparation-publication-catchup';
   emit('radial.closed',owner);
   const hold=deferred();state.levelReadReply=hold.promise;
   owner=await summon();
   const reads=()=>state.calls.filter(c=>c.cmd==='radial.level'&&c.args.wheelId===owner.wheelId&&c.args.value===undefined);
   const frames=()=>state.calls.filter(c=>c.cmd==='radial.frame'&&c.args.wheelId===owner.wheelId);
   await until(()=>reads().length===2);
   state.notificationSequenceOverride=state.nativePower().observedNotificationSequence;
   const oldRevision=state.publicationRevision;
   delete state.levelReadReply;
   try {
     nativePowerTransition(true);
     await sleepFlush();
     assert.equal(reads().length,4,'current Ready must read both levels while old IPC is held');
     await until(()=>frames().some(c=>c.args.frame.levels['system.volume']===40));
   } finally {hold.resolve();}
   await sleepFlush();
   check(reads().length===4&&reads().slice(2).every(c=>c.args.powerPublicationRevision===oldRevision+1));
   check(frames().some(c=>c.args.powerPublicationRevision===oldRevision+1&&c.args.frame.levels['display.brightness']===40));
   check(!frames().some(c=>c.args.frame.levels['system.volume']===19||c.args.frame.levels['display.brightness']===19));
   delete state.notificationSequenceOverride;nativePowerTransition(true);
 }
 for(const [itemId,action] of [['volume-test','system.volume'],['brightness-test','display.brightness']]){
   await until(()=>state.calls.some(c=>c.cmd==='radial.frame'&&c.args.wheelId===owner.wheelId&&c.args.frame.levels[action]===40));
   const before=state.levelWrites?.length??0;
   const hold=deferred();state.levelReply=hold.promise;
   state.notificationSequenceOverride=state.nativePower().observedNotificationSequence;
   const old=intent(itemId,{value:55});await until(()=>state.levelWrites?.length===before+1);
   state.levelReadValues={[action]:55};
   ++state.publicationRevision;hold.resolve();result=await old;
   assert.equal(result.outcome.ok,false);
   assert.equal(result.outcome.levels,undefined,'an unscoped settlement must carry no cached levels');
   await until(()=>state.calls.some(c=>c.cmd==='radial.frame'&&c.args.wheelId===owner.wheelId&&
    c.args.powerPublicationRevision===state.publicationRevision&&c.args.frame.levels[action]===55));
   result=await intent(itemId,{value:61});
   check(result.outcome.ok&&result.outcome.levels[action]===61&&state.levelWrites.length===before+2);
   check(state.levelWrites.at(-1).expected===55&&state.levelWrites.at(-1).powerPublicationRevision===state.publicationRevision);
   delete state.levelReadValues;
   delete state.notificationSequenceOverride;nativePowerTransition(true);
 }
 {
   phase = 'level-result-native-refusal';
   const action = 'display.brightness';
   state.notificationSequenceOverride = state.nativePower().observedNotificationSequence;
   state.levelReadValues = { [action]: 62 };
   state.retireLevelResult = true;
   const before = state.levelWrites.length;
   result = await intent('brightness-test', { value: 62 });
   assert.equal(state.retireLevelResult, false);
   assert.equal(result.outcome.ok, false);
   assert.equal(result.outcome.levels, undefined);
   await until(() => state.calls.some(call => call.cmd === 'radial.frame' &&
     call.args.wheelId === owner.wheelId && call.args.powerPublicationRevision === state.publicationRevision &&
     call.args.frame.levels[action] === 62));
   check(state.levelWrites.length === before + 1);
   delete state.levelReadValues;
   delete state.notificationSequenceOverride;
   nativePowerTransition(true);
 }
 for(const boundary of ['expired','settings','close','suspend']){
   let release;state.nextShellReply=new Promise(resolve=>{release=resolve;});
   const issuedAt=Date.now(),requestId='shell-'+boundary,expiresAt=issuedAt+(boundary==='expired'?250:5000);
   emit('radial.intent',{...owner,intent:{requestId,itemId:'browserDirect',revision:state.model.revision,issuedAt,expiresAt}});
   await until(()=>!state.nextShellReply);
   check(!state.results.some(row=>row.result.requestId===requestId));
   if(boundary==='expired')await new Promise(resolve=>setTimeout(resolve,Math.max(1,expiresAt-Date.now()+1)));
   if(boundary==='settings'){state.model.revision++;window.dispatchEvent(new Event('ymcc:radial-settings-changed'));}
   if(boundary==='close')emit('radial.closed',owner);
   if(boundary==='suspend')nativePowerTransition(false);
   release(true);await sleepFlush();
   const receipt=state.results.find(row=>row.result.requestId===requestId)?.result;
   check(boundary==='expired'?receipt?.ok===false&&!receipt.feedbackProof:receipt===undefined);
   if(boundary==='suspend')nativePowerTransition(true);
   if(boundary!=='expired')owner=await summon();
 }
 result=await intent('ymcc');check(result.outcome.ok&&!result.outcome.feedbackProof);await until(()=>state.windows.includes('ymcc'));
 owner=await summon();result=await intent('settings');check(result.outcome.ok&&!result.outcome.feedbackProof);await until(()=>state.windows.includes('/settings'));
 assert.deepEqual(state.windowPower.slice(-2),Array.from({length:2},()=>({powerScope:[state.power,state.suspendSerial,state.nativePower().observedNotificationSequence],powerPublicationRevision:state.publicationRevision})));checks++;
 phase='page-handoff-feedback';
 const policy={sound:true,volume:100,vibration:false,intensity:1};
 const {bindKeyFeedbackDocument,publishKeyFeedbackSettings}=module.exports;
 document.visibilityState='visible';
 bindKeyFeedbackDocument('radial-test',policy,'30');
 const sounds=()=>state.feedback.filter(row=>row.event==='keyFeedback.sound').map(row=>row.data);
 const registered={accepted:true,stableOrdinaryEpoch:'30'};
 const pageAction=async({from='/schedule',reply=registered,route,pause}={})=>{
   router.currentRoute.value={path:from};owner=await summon();
   const before=state.pageShows;
   state.nextPageShow=reply;state.nextRoute=route;
   const {body}=await intent('settings');await until(()=>state.pageShows===before+1);
   await pause?.();await sleepFlush();return body;
 };
 const opening=await pageAction();
 assert.deepEqual(sounds(),[{cue:'ChangeTabs',document:'radial-test',power:[state.power,state.suspendSerial,state.publicationRevision],windowEpoch:'30'}]);checks++;
 emit('radial.intent',{...owner,intent:opening});await sleepFlush();check(sounds().length===1);
 await pageAction({from:'/settings'});check(sounds().length===1);
 await pageAction({reply:{accepted:true,stableOrdinaryEpoch:null}});check(router.currentRoute.value.path==='/settings'&&sounds().length===1);
 await pageAction({reply:true});check(router.currentRoute.value.path==='/settings'&&sounds().length===1);
 await pageAction({reply:false});check(router.currentRoute.value.path==='/schedule'&&sounds().length===1);
 await pageAction({reply:{accepted:true,stableOrdinaryEpoch:'29'}});check(router.currentRoute.value.path==='/settings'&&sounds().length===1);
 await pageAction({route:async()=>{router.currentRoute.value={path:'/rtss'};}});check(router.currentRoute.value.path==='/rtss'&&sounds().length===1);
 await pageAction({route:async()=>({type:4})});check(router.currentRoute.value.path==='/schedule'&&sounds().length===1);
 for (const advance of ['publication', 'suspending']) {
   let release;
   const previous = state.nativePower();
   await pageAction({reply:new Promise(resolve=>{release=resolve;}),pause:async()=>{
     state.notificationSequenceOverride = previous.observedNotificationSequence;
     ++state.publicationRevision;
     if (advance === 'suspending') state.ready = state.hardwareWritesAllowed = false;
     release(registered);
   }});
   assert.equal(router.currentRoute.value.path, '/schedule', `stale window receipt after silent ${advance}`);
   assert.equal(sounds().length, 1);
   checks++;
   delete state.notificationSequenceOverride;
   nativePowerTransition(true);
 }
 for(const boundary of ['retarget','reconfigure','suspend']){
   let release;
   await pageAction({reply:new Promise(resolve=>{release=resolve;}),pause:async()=>{
     if(boundary==='retarget')router.currentRoute.value={path:'/rtss'};
     if(boundary==='reconfigure')window.dispatchEvent(new Event('ymcc:radial-settings-changed'));
     if(boundary==='suspend')nativePowerTransition(false);
     release(registered);
   }});
   check(router.currentRoute.value.path===(boundary==='retarget'?'/rtss':'/schedule')&&sounds().length===1);
   if(boundary==='suspend')nativePowerTransition(true);
 }
 for(const boundary of ['silent-publication','mute-cycle','window-epoch']){
   let release;
   await pageAction({route:async path=>{
     await new Promise(resolve=>{release=resolve;});router.currentRoute.value={path};
   },pause:async()=>{
     await until(()=>!!release);
     if(boundary==='mute-cycle'){publishKeyFeedbackSettings({...policy,sound:false});publishKeyFeedbackSettings(policy);}
     else if (boundary === 'window-epoch') window.dispatchEvent(new CustomEvent('ipc:window.keyFeedbackEpoch',{detail:{epoch:'31'}}));
     else {
       state.notificationSequenceOverride = state.nativePower().observedNotificationSequence;
       ++state.publicationRevision;
     }
     release();
   }});
   check(router.currentRoute.value.path==='/settings'&&sounds().length===1);
   if (boundary === 'silent-publication') {
     delete state.notificationSequenceOverride;
     nativePowerTransition(true);
   }
 }
 document.visibilityState='hidden';
 phase='original-host-business-scenarios';
 owner=await summon();
 state.acceptedWatts=17;result=await intent('tdp',{value:18});check(!result.outcome.ok&&result.outcome.saved&&!result.outcome.applied&&!result.outcome.feedbackProof);
 delete state.acceptedWatts;
 const performanceFrame=()=>state.results.filter(r=>r.wheelId===owner.wheelId&&r.result.performance).at(-1)?.result.performance??state.calls.filter(c=>c.cmd==='radial.frame'&&c.args.wheelId===owner.wheelId).at(-1)?.args.frame.performance;
 const beforeControls=state.writes.length;
 result=await intent('pages',{control:'tdp',value:16,controlRevision:'stale'});check(!result.outcome.ok&&state.writes.length===beforeControls);
 let source=performanceFrame();check(source.enabled&&source.controls.some(c=>c.key==='bias'));
 result=await intent('pages',{control:'mode',value:'manual',controlRevision:source.sourceRevision});check(result.outcome.ok&&result.outcome.saved&&!result.outcome.applied&&result.outcome.feedbackProof==='performance-mode-saved');check(result.outcome.performance.mode==='manual'&&state.writes.at(-1).patch.mode==='manual');
 source=performanceFrame();result=await intent('pages',{control:'mode',value:'manual',controlRevision:source.sourceRevision});check(!result.outcome.feedbackProof);
 source=performanceFrame();const turbo=source.controls.find(control=>control.key==='turbo').value;
 result=await intent('pages',{control:'turbo',value:!turbo,controlRevision:source.sourceRevision});check(result.outcome.feedbackProof===(turbo?'performance-switch-off-saved':'performance-switch-on-saved')&&!result.outcome.applied);
 source=performanceFrame();result=await intent('pages',{control:'frequencyMHz',value:2300,controlRevision:source.sourceRevision});check(result.outcome.ok&&!result.outcome.feedbackProof&&state.writes.at(-1).patch.manual.frequencyMHz===2300);
 const confirmedCount=state.writes.length;emit('radial.intent',{...owner,intent:result.body});await new Promise(r=>setTimeout(r,5));check(state.writes.length===confirmedCount);
 source=performanceFrame();result=await intent('pages',{control:'coreMode',value:'bigOnly',controlRevision:source.sourceRevision});check(!result.outcome.ok&&state.writes.length===confirmedCount);
 const fanFrame=()=>{const args=state.calls.findLast(c=>c.args.wheelId===owner.wheelId&&(c.args.result?.fan||c.args.frame?.fan))?.args;return args?.result?.fan??args?.frame?.fan;};
 const fanRevision=()=>fanFrame().sourceRevision;
 result=await intent('fanControls',{fanChoice:'soft',fanRevision:'stale'});check(!result.outcome.ok&&state.fan.calls.length===0);
 let fanSource=fanFrame();check(fanSource.available&&fanSource.choice==='off');
 result=await intent('fanControls',{fanChoice:'soft',fanRevision:fanSource.sourceRevision});check(result.outcome.ok&&result.outcome.saved&&result.outcome.pending&&!result.outcome.applied&&result.outcome.proof==='settings-commit'&&result.outcome.feedbackProof==='fan-preset-saved');await until(()=>state.fan.active);check(state.fan.calls.includes('save:soft')&&state.fan.calls.filter(c=>c==='start').length===1);
 const fanCalls=state.fan.calls.length;emit('radial.intent',{...owner,intent:result.body});await new Promise(r=>setTimeout(r,5));check(state.fan.calls.length===fanCalls);
 result=await intent('fanControls',{fanChoice:'invalid',fanRevision:fanRevision()});check(!result.outcome.ok&&state.fan.calls.length===fanCalls);
 state.fan.source.presetCurves.soft[0].dutyPercent++;result=await intent('fanControls',{fanChoice:'aggressive',fanRevision:fanRevision()});check(!result.outcome.ok&&state.fan.calls.length===fanCalls);
 result=await intent('fanControls',{fanChoice:'off',fanRevision:fanRevision()});check(result.outcome.ok&&!result.outcome.applied&&!result.outcome.feedbackProof&&result.outcome.proof==='fan-off-awaiting-release');await until(()=>cueFor(result.body.requestId).length);check(!state.fan.active&&cueFor(result.body.requestId).length===1&&cueFor(result.body.requestId)[0].result.feedbackProof==='fan-off-released');
 const inputFrame=()=>state.results.filter(r=>r.wheelId===owner.wheelId&&r.result.input).at(-1)?.result.input??state.calls.filter(c=>c.cmd==='radial.frame'&&c.args.wheelId===owner.wheelId).at(-1)?.args.frame.input;
 result=await intent('virtualPad',{inputField:'padPersona',inputValue:'elite',inputRevision:'stale'});check(!result.outcome.ok&&state.input.calls.length===0);
 let inputSource=inputFrame();check(inputSource.available&&inputSource.scope==='global');
 result=await intent('virtualPad',{inputField:'gyroEnabled',inputValue:'on',inputRevision:inputSource.sourceRevision});check(!result.outcome.ok&&state.input.calls.length===0);
 result=await intent('virtualPad',{inputField:'padPersona',inputValue:'elite',inputRevision:inputFrame().sourceRevision});check(result.outcome.ok&&result.outcome.saved&&result.outcome.pending&&!result.outcome.applied&&result.outcome.proof==='settings-commit'&&result.outcome.feedbackProof==='input-choice-saved');check(state.input.raw.outputTarget.persona==='elite'&&state.input.raw.gyroMotion.enabled);
 const inputCalls=state.input.calls.length;emit('radial.intent',{...owner,intent:result.body});await new Promise(r=>setTimeout(r,5));check(state.input.calls.length===inputCalls);
 result=await intent('gyro',{inputField:'gyroPreset',inputValue:'racing',inputRevision:inputFrame().sourceRevision});check(result.outcome.ok&&state.input.raw.gyroMotion.preset==='racing'&&result.outcome.feedbackProof==='input-choice-saved');
 result=await intent('gyro',{inputField:'gyroEnabled',inputValue:'off',inputRevision:inputFrame().sourceRevision});check(result.outcome.ok&&!state.input.raw.gyroMotion.enabled&&result.outcome.feedbackProof==='input-gyro-off-saved');
 const afterOff=state.input.calls.length;result=await intent('gyro',{inputField:'gyroPreset',inputValue:'fps',inputRevision:inputFrame().sourceRevision});check(!result.outcome.ok&&state.input.calls.length===afterOff);
 result=await intent('virtualPad',{inputField:'padPersona',inputValue:'disabled',inputRevision:inputFrame().sourceRevision});check(result.outcome.ok&&!state.input.raw.outputTarget.buttonMappingEnabled);
 const utilityFrame=group=>state.results.filter(r=>r.wheelId===owner.wheelId&&r.result.utilities).at(-1)?.result.utilities[group]??state.calls.filter(c=>c.cmd==='radial.frame'&&c.args.wheelId===owner.wheelId).at(-1)?.args.frame.utilities[group];
 result=await intent('utility-monitor',{utilityChoice:'B',utilityRevision:'stale'});check(!result.outcome.ok&&!result.outcome.feedbackProof&&result.outcome.utilityRevision===undefined&&state.utility.calls.length===0);
 result=await intent('utility-monitor',{utilityChoice:'B',utilityRevision:utilityFrame('monitor.templates').sourceRevision});check(result.outcome.ok&&result.outcome.saved&&!result.outcome.applied&&result.outcome.proof==='settings-commit'&&result.outcome.feedbackProof==='monitor-template-saved');check(state.utility.monitor.ymccTemplate==='B'&&!state.utility.monitor.enabled);
 check(result.outcome.itemId===result.body.itemId&&result.outcome.utilityChoice===result.body.utilityChoice&&result.outcome.utilityRevision===result.body.utilityRevision);
 const utilityCount=state.utility.calls.length;emit('radial.intent',{...owner,intent:result.body});await new Promise(r=>setTimeout(r,5));check(state.utility.calls.length===utilityCount);
 result=await intent('utility-monitor',{utilityChoice:'stop',utilityRevision:utilityFrame('monitor.templates').sourceRevision});check(!result.outcome.ok&&state.utility.calls.length===utilityCount);
 result=await intent('utility-steam',{utilityChoice:'bigpicture',utilityRevision:utilityFrame('steam.controls').sourceRevision});check(result.outcome.ok&&result.outcome.applied&&state.utility.calls.includes('bigpicture:123'));
 check(cueFor(result.body.requestId).length===1&&cueFor(result.body.requestId)[0].result.utilityChoice==='bigpicture');
 result=await intent('utility-steam',{utilityChoice:'bigpicture',utilityRevision:utilityFrame('steam.controls').sourceRevision});check(result.outcome.ok&&cueFor(result.body.requestId).length===0);
 result=await intent('utility-steam',{utilityChoice:'stop',utilityRevision:utilityFrame('steam.controls').sourceRevision});check(result.outcome.ok&&result.outcome.pending&&!result.outcome.applied&&state.utility.calls.includes('stop:123'));
 check(cueFor(result.body.requestId).length===1&&cueFor(result.body.requestId)[0].result.utilityChoice==='stop');
 // Keep the original result immediate, while a newer explicit operation retires the OFF audio ticket.
 result=await intent('fanControls',{fanChoice:'aggressive',fanRevision:fanRevision()});check(result.outcome.ok);await until(()=>state.fan.ready);await advanceHeartbeat(2000);await sleepFlush();
 const offHold=deferred();state.fan.offHold=offHold;
 const retiringOff=await intent('fanControls',{fanChoice:'off',fanRevision:fanRevision()});
 try{
  assert.equal(retiringOff.outcome.pending,true,retiringOff.outcome.message);check(cueFor(retiringOff.body.requestId).length===0);await until(()=>offHold.entered);
  await intent('utility-monitor',{utilityChoice:'A',utilityRevision:utilityFrame('monitor.templates').sourceRevision});
 }finally{offHold.resolve();}
 await sleepFlush();check(cueFor(retiringOff.body.requestId).length===0);
 await advanceHeartbeat(2000);await sleepFlush();
 result=await intent('fanControls',{fanChoice:'soft',fanRevision:fanRevision()});assert.equal(result.outcome.ok,true,result.outcome.message);await until(()=>state.fan.ready);await advanceHeartbeat(2000);await sleepFlush();
 const sleepingOff=deferred();state.fan.offHold=sleepingOff;
 const beforeSleep=await intent('fanControls',{fanChoice:'off',fanRevision:fanRevision()});
 try{
  await until(()=>sleepingOff.entered);check(beforeSleep.outcome.pending&&cueFor(beforeSleep.body.requestId).length===0);
  nativePowerTransition(false);await until(()=>state.closed.some(row=>row.wheelId===owner.wheelId));
 }finally{sleepingOff.resolve();}
 await sleepFlush();check(cueFor(beforeSleep.body.requestId).length===0);
 nativePowerTransition(true);owner=await summon();
 const old=owner,power=state.nativePower();
 const sourceEdge={known:true,ac:false,generation:power.generation,revision:2,suspendSerial:power.suspendSerial,observedNotificationSequence:power.observedNotificationSequence};
 const stopSource=module.exports.startForegroundPowerSourceRefresh(()=>assert.fail('hidden fixture must not perform a foreground AC/DC read'));
 try{
  emit('power.sourceChanged',{...sourceEdge,observedNotificationSequence:sourceEdge.observedNotificationSequence-1});
  await sleepFlush();assert(!state.closed.some(c=>c.wheelId===old.wheelId),'old AC/DC receipt must not close the current wheel');
  emit('power.sourceChanged',sourceEdge);await until(()=>state.closed.some(c=>c.wheelId===old.wheelId));
  emit('power.sourceChanged',sourceEdge);await sleepFlush();check(state.closed.filter(c=>c.wheelId===old.wheelId).length===1);
 }finally{stopSource();}
 let release;state.delay={promise:new Promise(r=>release=r)};const before=state.created.length;emit('radial.summon-request',{source:'shortcut'});await until(()=>state.created.length>before);const late=state.created.at(-1).receipt;host.stop();release();await until(()=>state.closed.some(c=>c.wheelId===late.id&&c.nonce===late.nonce));check(true);
 check([...state.handlers.values()].every(v=>v.size===0));
 await exerciseSleepBoundaries();
 finalReport={pass:true,checks,defaultGateChecks,sleepBoundaries:sleepResults,selectedSleepNames:sleepBoundaryNames,heartbeat:{virtualTime:true,idleObservationMs:120000,idleCallbacks:idleCallbackDelta,normalPeriodMs:2000,slowReadPeakInFlight:1,ownedTimersAfterStop:heartbeatTimers.size},sourceHashes,toolScope:toolScope.report,gateContract:'Actual uiSettings -> setRadialTestingPreference -> syncRadialTestingPreference -> inert native receipt -> actual testingState; no environment bypass or direct ref write',actualConsumer:'src/radial/host.ts',performanceProvider:'memory fixture; real schedule writer separately covered by continuous_performance_selftest',hardwareWrites:0,installedApplicationMutated:false};
 }
}finally{host.stop();const releaseCleanupPower=onSharedPowerLifecycle(()=>{});state.ready=true;state.hardwareWritesAllowed=true;state.known=true;state.notificationPending=false;state.publicationRevision++;beginSharedPowerLifecycleReadback()(state.nativePower());try{await setRadialTestingPreference(false);}finally{releaseCleanupPower();}assert.equal(isRadialTestingEnabled(),false,'Public contract restores default-closed admission');for(const [input,digest]of Object.entries(sourceHashes))assert.equal(hash(path.join(root,input)),digest,'Source changed: '+input);verifyRadialHostTools(toolScope);if(finalReport){finalReport.restoredAdmissionClosed=true;finalReport.testingRequests=state.testingRequests;writeRadialHostReport(output,finalReport);console.log(JSON.stringify({pass:true,checks,defaultGateChecks,restoredAdmissionClosed:true}));}globalThis.setInterval=originalSetInterval;globalThis.clearInterval=originalClearInterval;globalThis.setTimeout=originalSetTimeout;globalThis.clearTimeout=originalClearTimeout;globalThis.localStorage=originalStorage;delete globalThis.__radialHostFixture;}

}
