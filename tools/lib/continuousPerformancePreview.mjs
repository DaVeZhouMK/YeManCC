// Both the browser regression and H5 preview compile the production Vue page.
// Only the hardware/configuration boundary is replaced by an in-memory fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
const root=path.resolve(import.meta.dirname,'../..'),require=createRequire(path.join(root,'package.json'));
const {build}=require('esbuild'),{parse,compileScript,compileStyle}=require('vue/compiler-sfc');
export async function createPerformancePreviewServer(port=0, options={}) {
const sourcePins={},pin=(file,body=fs.readFileSync(file))=>{sourcePins[path.resolve(file)]=createHash('sha256').update(body).digest('hex');return body;};
const assetRoot=path.resolve(options.simulationAssetRoot||path.join(root,'public/performance-simulation'));
const mocks={
 'ccdRuntime':`import {reactive,computed} from 'vue';export const ccdState=reactive({mode:0,busy:false,notice:''});export const ccdAvailable=computed(()=>false);export const ccdOptions=computed(()=>[]);export const retryCurrentCcd=computed(()=>false);export const watchCcdSettingsTopology=()=>()=>{};export const selectCcdMode=async()=>{};export const recordCcdVisibility=()=>{};`,
 'ipc':`export const isNativeRuntime=true;export const on=()=>()=>{};export const emitNativeEvent=async()=>{};export const invoke=async(command,args)=>{if(command==='diagnostics.frontendTrace'&&window.__ccdPorts){window.__ccdPorts.traces.push(args);return {ok:true};}return null;};`,
 'monitorAppliedTdp':`export const subscribeMonitorTdpState=fn=>{const listeners=window.__tdpRuntimeListeners??=new Set();listeners.add(fn);return()=>listeners.delete(fn)};`,
 'gameproc':`export const closeJoyxoffIfRunning=async()=>{};`,
 'powerSource':`import {ref} from 'vue';export const powerSourceMode=ref('ac');window.__setPower=value=>{window.__fixture.side=value;powerSourceMode.value=value};`,
 'gamePolicyTarget':`export const getPolicyGame=()=>window.__fixture.game;export const subscribePolicyGameStatus=cb=>{const listeners=window.__fixtureGameListeners??=new Set();listeners.add(cb);return()=>listeners.delete(cb)};
 const readiness=new Set();export function subscribePolicyGameReadiness(cb){readiness.add(cb);cb(window.__fixture.gameReady);return()=>readiness.delete(cb);}
 window.__setGameReady=ready=>{window.__fixture.gameReady=ready;for(const cb of readiness)cb(ready);};`,
 'performanceSchedule':`import {patchContinuousBank} from '@/bridge/performanceControls';import {frameRateSetting} from '@/bridge/frameRateModel';
 const f=()=>window.__fixture,copy=x=>JSON.parse(JSON.stringify(x));
 const listeners=new Set(),customListeners=new Set();let delayId=0;
 const queues={read:[],effectiveRead:[],ack:[]},releases=new Map();
 function delayNext(kind){const id=++delayId;queues[kind].push(id);f().delays.push({id,kind,state:'armed'});return id;}
 async function hold(kind,snapshot,read){const id=queues[kind].shift();if(read)read.delayId=id??null;if(!id)return snapshot;const delay=f().delays.find(d=>d.id===id);if(read)delay.readId=read.id;delay.state='held';delay.snapshot=copy(snapshot);await new Promise(resolve=>releases.set(id,resolve));delay.state='released';return snapshot;}
 // Read gates capture first; ACK gates are reached only after storage and notification.
 window.__delayNextRead=()=>delayNext('read');window.__delayNextEffectiveRead=()=>delayNext('effectiveRead');window.__delayNextCommitAck=()=>delayNext('ack');
 window.__releaseDelay=id=>{const release=releases.get(id);if(!release)throw Error('Delay is not held: '+id);releases.delete(id);release();};
 window.__refresh=()=>{for(const cb of listeners)cb();};
 window.__setEffectiveScope=scope=>{f().effectiveScope=scope;for(const cb of customListeners)cb();};
 window.__setGame=game=>{const x=f();x.game=copy(game);const key=game?.name||'';x.games[key]??={controls:copy(x.initialDedicatedControls),frames:copy(x.initialDedicatedFrames)};x.dedicatedControls=x.games[key].controls;x.dedicatedFrames=x.games[key].frames;for(const cb of window.__fixtureGameListeners||[])cb(game);};
 function snapshot(scope='global',editSide){const x=f(),owner=scope==='effective'?x.effectiveScope:scope==='dedicated'?'dedicated':'global',controls=owner==='dedicated'?x.dedicatedControls:x.controls,frameRates=owner==='dedicated'?x.dedicatedFrames:x.frames,side=editSide||x.side,bank=side?copy(controls[side]):null,smt=scope==='dedicated'?(x.games[x.game?.name||'']?.smt??'default'):x.smt;
 return {side,actualSide:x.side,powerScheme:x.powerSchemes?.[side]??'yeman',bank,gameName:x.game?.name||'',coreGroups:[{label:'大核',physical:4,logical:8},{label:'小核',physical:4,logical:4}],controls:copy(controls),frameRates:copy(frameRates),hybrid:x.hybrid!==false,smtAvailable:x.smtAvailable!==false,hyperThreadMode:smt,configured:true,hardwareMinimum:2,hardwareMaximum:150,identity:{scope:owner,followEffective:scope==='effective',side,actualSide:x.side,exe:x.game?.name||'',pid:x.game?.pid||0,processCreated:x.game?.processCreated||'',path:x.game?.path||'',identityGeneration:x.game?.identityGeneration,generation:1,revision:JSON.stringify([bank,frameRates[side],smt,x.powerSchemes?.[side]??'yeman'])}};}
 export async function getContinuousPerformanceSnapshot(scope='global',editSide,_timing,access,_display,_wake,gameReadMode){
 if(scope==='effective'&&!f().gameReady)throw Error('Game target observation pending');
 if(scope==='effective'&&f().failEffectiveReads>0){f().failEffectiveReads--;throw Error('Injected performance read failure');}
 const value=snapshot(scope,editSide);
 if(gameReadMode==='global-preview'){
   if(scope!=='global'||access!=='read-only')throw Error('Invalid global preview');
   Object.assign(value.identity,{pid:0,exe:'',processCreated:'',path:'',identityGeneration:undefined});value.gameName='';
 }
 const read={gameReadMode,id:f().reads.length+1,scope,side:value.side,cause:f().readCause??null,identity:copy(value.identity),state:'captured'};f().scopes.push(value.identity.scope);f().reads.push(read);if(f().holdAllReads)delayNext('read');const kind=scope==='effective'&&queues.effectiveRead.length?'effectiveRead':'read';const result=await hold(kind,value,read);read.state='delivered';return result;}
 export async function updateContinuousPerformanceControls(expected,patch){const x=f(),current=snapshot(expected.followEffective?'effective':expected.scope,expected.side);const keys=['scope','side','actualSide','exe','pid','processCreated','generation','revision'];if(keys.some(key=>current.identity[key]!==expected[key])){x.rejectedWrites.push({expected:copy(expected),current:current.identity,patch:copy(patch)});throw Error('供电、游戏或配置已变化');}
 if(x.failNextCommit){const reason=String(x.failNextCommit);delete x.failNextCommit;x.rejectedWrites.push({expected:copy(expected),patch:copy(patch),reason});throw Error(reason);}
 const controls=expected.scope==='dedicated'?x.dedicatedControls:x.controls,frames=expected.scope==='dedicated'?x.dedicatedFrames:x.frames;
 const {powerScheme,...bankPatch}=patch;if(powerScheme){x.powerSchemes??={ac:'yeman',dc:'yeman'};x.powerSchemes[expected.side]=powerScheme;}if(Object.keys(bankPatch).length)controls[expected.side]=patchContinuousBank(controls[expected.side],bankPatch,expected.side,x.powerSchemes?.[expected.side]??'yeman');if(patch.frameRate)frames[expected.side]=frameRateSetting(patch.frameRate);if(patch.hyperThreadMode){const mode=patch.hyperThreadMode==='off'?'off':'default';if(expected.scope==='dedicated'&&!expected.followEffective)x.games[x.game.name].smt=mode;else x.smt=mode;}
 x.writes.push({scope:expected.scope,side:expected.side,exe:expected.exe,patch:copy(patch),expected:copy(expected)});const receipt=snapshot(expected.followEffective?'effective':expected.scope,expected.side);for(const cb of listeners)cb();return hold('ack',receipt);}
 export async function updateContinuousFrameRate(expected,value){return (await updateContinuousPerformanceControls(expected,{frameRate:value})).frameRates;}
 export const stopPerformanceScheduleAndUseWindowsBalanced=async()=>{f().systemActions??=[];f().systemActions.push('stop-and-balanced');f().suspended=true;f().windowsScheme='balanced';};
 export const removeGameCustomProfile=async()=>{throw Error('Profile removal is outside this memory fixture');};export const restorePerformanceScheduleIfConfigured=async()=>f().effectiveScope;
 export const onPerformanceScheduleChanged=cb=>{listeners.add(cb);return()=>listeners.delete(cb)};export const onGameCustomConfigChanged=cb=>{customListeners.add(cb);return()=>customListeners.delete(cb)};export const loadGameCustomConfig=async()=>({entries:{},rtss:{}});`,
 'frameRateLimits':`export * from '@/bridge/frameRateModel';export const loadGlobalFrameRates=async()=>window.__fixture.frames;export const onFrameRatesChanged=()=>()=>{};`,
};
if(options.ccdRuntime){
 delete mocks.ccdRuntime;
 mocks.ccdPorts=`const params=new URLSearchParams(location.search);window.__ccdPorts={writes:[],traces:[],probes:0,mode:0,active:false,failNext:false,pendingNext:false,hold:false,release:null};
 export const shell={run:async()=>{throw Error('External helper forbidden in CCD memory fixture')}};
 export const on=()=>()=>{};export const isNativeRuntime=true;export const emitNativeEvent=async()=>{};
 export async function invoke(command,args){const f=window.__ccdPorts,count=Number(params.get('ccd')||2),logicalPerDomain=params.get('cpu')==='388'?12:params.get('cpu')==='395'?16:8,masks=(logicalPerDomain===12?['0xfff','0xfff000']:logicalPerDomain===16?['0xffff','0xffff0000']:['0xff','0xff00','0xff0000']).slice(0,count);const lease=()=>({owner:'native.ccd',generation:f.writes.length,mode:f.mode,active:f.active});
 if(command==='diagnostics.frontendTrace'){f.traces.push(args);return {ok:true};}if(command==='cpu.topology'){f.probes++;return {supported:true,available:true,performanceSupported:!['single','missing'].includes(params.get('die'))||params.get('cpuid')==='ccd',multiCcdConfirmed:!['single','missing'].includes(params.get('die'))||params.get('cpuid')==='ccd',multiCcdSource:params.get('cpuid')==='ccd'?'amd_cpuid_80000026_and_l3':'windows_processor_die',coreArchitectureDetected:params.get('arch')!=='unknown',heterogeneous:params.get('uniform')!=='1',l3Domains:count,logical:count*logicalPerDomain,physicalCores:count*logicalPerDomain/2,ccdMasks:masks,domains:masks.map((mask,i)=>({index:i+1,mask,logical:logicalPerDomain})),singleGroupRepresentable:params.get('cross')!=='1',operation:'process_affinity',effectScope:'global_process_affinity_by_l3_domain',mechanism:'SetProcessAffinityMask',physicalCcdPowerOff:false,topologySource:'windows_relation_cache_l3',lease:lease()};}
 if(command==='cpu.setCcdMode'){f.writes.push(args.mode);if(f.hold)await new Promise(resolve=>f.release=resolve);if(f.failNext){f.failNext=false;return {ok:false,error:'fixture CCD failure'};}f.mode=args.mode;f.active=true;const pending=f.pendingNext;f.pendingNext=false;return {ok:true,requestId:'fixture-'+f.writes.length,generation:f.writes.length,mode:f.mode,operation:'process_affinity',effectScope:'global_process_affinity_by_l3_domain',mechanism:'SetProcessAffinityMask',physicalCcdPowerOff:false,targetMask:args.mode?masks[args.mode-1]:'0x'+masks.reduce((all,mask)=>all|BigInt(mask),0n).toString(16),accepted:true,applicationState:pending?'pending':'applied',applied:!pending,observed:null,verification:'per_process_affinity_readback',affected:{attempted:4,verified:pending?2:4,openFailed:pending?2:0,setFailed:0,verifyFailed:0},backgroundRefresh:true,lease:lease()};}return null;}`;
}
if(options.simulationPower){
 mocks.ipc=`export const isNativeRuntime=true;const listeners=new Map();
 let fact={phase:'ready',known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:19,hardwareWritesAllowed:true,inputReady:true,notificationPending:false};
 export const on=(name,fn)=>{const set=listeners.get(name)||new Set();listeners.set(name,set);set.add(fn);return()=>set.delete(fn);};
 export const emitNativeEvent=async()=>{};
 export const invoke=async command=>command==='power.lifecycle'?structuredClone(fact):null;
 window.__simulationPower=patch=>{fact={...fact,...patch};for(const fn of listeners.get('power.lifecycleChanged')||[])fn(structuredClone(fact));};`;
}
// The panel uses the real read-only auto-memory policy when showing removal
// confirmation. Keep storage mocked and pin the two pure policy helpers.
const scheduleText=pin(path.join(root,'src/bridge/performanceSchedule.ts')).toString('utf8');
for(const name of ['isGameCustomAutoMemoryExcluded','allowsGameCustomAutoMemory']){
 const marker='export function '+name+'(';
 const start=scheduleText.indexOf(marker),end=scheduleText.indexOf('\n}',start);
 assert(start>=0 && start===scheduleText.lastIndexOf(marker) && end>start,'Performance policy helper missing or ambiguous: '+name);
 mocks.performanceSchedule+='\n'+scheduleText.slice(start,end+2)+'\n';
}
const styles=[];
let entry=`import {createApp,h,ref,nextTick,KeepAlive} from 'vue';import Panel from './src/components/ContinuousPerformancePanel.vue';import {performancePanelTarget} from './src/gamepad/performanceNavigation';import Page from './src/views/PerformanceScheduleView.vue';import {normalizeContinuousControls,defaultContinuousBank} from './src/bridge/performanceControls';import {frameRatePair} from './src/bridge/frameRateModel';import {spatialNavigationTarget,createSpatialMeasurements,type SpatialMeasurements} from './src/gamepad/spatial';
 const params=new URLSearchParams(location.search),template=params.get('template')==='desktop'?'desktop':'portable';window.__fixture={side:'ac',powerSchemes:{ac:'yeman',dc:'yeman'},hybrid:params.get('uniform')!=='1',controls:normalizeContinuousControls({ac:defaultContinuousBank('ac',template),dc:defaultContinuousBank('dc',template)}),frames:frameRatePair({ac:template==='desktop'?200:120,dc:60}),smt:'on',game:{name:'a.exe',path:'C:/Games/a.exe',pid:77,processCreated:'100077'},writes:[],scopes:[],reads:[],delays:[],rejectedWrites:[],effectiveScope:'global',gameReady:params.get('pending')!=='1'};window.__fixture.dedicatedControls=structuredClone(window.__fixture.controls);window.__fixture.dedicatedFrames=structuredClone(window.__fixture.frames);window.__fixture.initialDedicatedControls=structuredClone(window.__fixture.dedicatedControls);window.__fixture.initialDedicatedFrames=structuredClone(window.__fixture.dedicatedFrames);window.__fixture.games={'a.exe':{controls:window.__fixture.dedicatedControls,frames:window.__fixture.dedicatedFrames}};window.__settle=async()=>{await nextTick();await new Promise(requestAnimationFrame);await nextTick();};
 window.__move=(dx,dy)=>{const elements=[...document.querySelectorAll('[data-gp-row][data-gp-col]')].filter(el=>!el.disabled&&el.getBoundingClientRect().width>0);const resolved=performancePanelTarget(elements,document.activeElement,{dx,dy});const target=resolved===undefined?spatialNavigationTarget(elements,document.activeElement,{dx,dy}):resolved;if(target)target.focus({preventScroll:true});return target?.getAttribute('aria-label')||target?.textContent};
 window.__command=action=>window.dispatchEvent(new CustomEvent('gp:page-command',{cancelable:true,detail:{action}}));const dedicated=params.get('dedicated')==='1';const app=createApp(dedicated?{render:()=>h('div',{'data-gp-game-quick-menu':''},[h('button',{'data-gp-game-row':'controls','data-gp-row':'-1','data-gp-col':'0'},'顶部入口'),h('div',{'data-gp-custom-body':''},[h(Panel,{scope:'dedicated'}),h('button',{style:{width:'50%'},'data-gp-game-row':'custom-input-pad','data-gp-row':'8','data-gp-col':'0'},'专属手柄'),h('button',{style:{width:'50%'},'data-gp-game-row':'custom-input-gyro','data-gp-row':'8','data-gp-col':'1'},'专属陀螺仪')])])}:params.get('summary')==='1'?{render:()=>h(Panel,{scope:'effective',summaryOnly:true})}:Page);app.mount('#app');window.__unmount=()=>app.unmount();if(params.get('simulation')==='1'){const timer=setInterval(()=>{const button=document.querySelector('[data-performance-simulation-entry]');if(button){clearInterval(timer);button.click();}},20);setTimeout(()=>clearInterval(timer),10000);}`;
if(options.realNavigation){
 const engine=pin(path.join(root,'src/gamepad/engine.ts')).toString('utf8'),begin=engine.indexOf('function focusables('),end=engine.indexOf('function isRangeInput(',begin),offer=engine.slice(engine.indexOf('function offerPageCommand('),engine.indexOf('function navigate(',engine.indexOf('function offerPageCommand(')));
 const inlineEditBegin=engine.indexOf('let inlineEditElement:'),inlineEditEnd=engine.indexOf('function fanNodeEditRepeatInterval(',inlineEditBegin);
 assert(begin>=0&&end>begin&&inlineEditBegin>=0&&inlineEditEnd>inlineEditBegin,'Production navigation and inline edit extraction boundaries');
 const inlineEdit=engine.slice(inlineEditBegin,inlineEditEnd);
 assert(inlineEdit.includes('function keepFanNodeEditorIn(')&&inlineEdit.includes('function resetInlineEditCadence('),'Production inline edit focus bindings required');
 const start=entry.indexOf("const dedicated=params.get('dedicated')==='1';const app="),finish=entry.indexOf("app.mount('#app');",start);assert(start>=0&&finish>start);
 const dedicated=`const dedicated=params.get('dedicated')==='1';const app=createApp(dedicated?{render:()=>h('div',{'data-gp-game-quick-menu':'','data-gp-modal':'',style:{display:'flex',flexDirection:'column',gap:'8px'}},[h('div',{'data-gp-game-row':'controls',style:{display:'flex',gap:'8px'}},[h('button',{'data-gp-row':'0','data-gp-col':'0'},'切换程序'),h('button',{'data-gp-row':'0','data-gp-col':'1'},'暂停游戏'),h('button',{'data-gp-row':'0','data-gp-col':'2'},'关闭游戏')]),h('div',{'data-gp-custom-panel':'','data-gp-expanded':'true'},[h('button',{'data-gp-custom-entry':'','data-gp-game-row':'custom-entry',style:{width:'100%'}},'专属配置'),h('div',{'data-gp-custom-body':'',style:{display:'grid',gap:'8px'}},[h(Panel,{scope:'dedicated'}),h('div',{style:{display:'flex',gap:'8px'}},[h('button',{'data-gp-game-row':'custom-input-pad','data-gp-row':'8','data-gp-col':'0',style:{width:'50%'}},'专属手柄'),h('button',{'data-gp-game-row':'custom-input-gyro','data-gp-row':'8','data-gp-col':'1',style:{width:'50%'}},'专属陀螺仪')]),h('div',{'data-gp-custom-actions':'','data-gp-game-row':'custom-actions',style:{display:'flex',gap:'8px'}},[h('button',{'data-gp-row':'9','data-gp-col':'0',style:{width:'50%'}},'启用配置'),h('button',{'data-gp-row':'9','data-gp-col':'1',style:{width:'50%'}},'B关闭页面')])])]),h('button',{'data-gp-game-row':'rules-entry',style:{width:'100%'}},'游戏黑白名单')])}:params.get('summary')==='1'?{render:()=>h(Panel,{scope:'effective',summaryOnly:true})}:Page);`;
 entry=entry.slice(0,start)+dedicated+entry.slice(finish);
 entry+=`\nimport {focusGamepadElement,recoverGamepadFocus,setGamepadFocused} from './src/gamepad/focus';const FOCUSABLE='button:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]),input:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]),select:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]),[tabindex]:not([tabindex="-1"]):not([data-gp-ignore])';\n`+inlineEdit+offer+engine.slice(begin,end)+`\nwindow.__move=moveFocus;window.__auditFocusables=focusables;`;
 const editBegin=engine.indexOf('function isRangeInput('),editEnd=engine.indexOf('function microAdjustSlider(',editBegin),microEnd=engine.indexOf('// These two actions',editEnd),cadenceBegin=engine.indexOf('let sliderAccelStart ='),cadenceEnd=engine.indexOf('let gamepadConnected',cadenceBegin),backBegin=engine.indexOf('function handleGamepadBack('),backEnd=engine.indexOf('function tick(',backBegin);
 const dropdownImport=engine.match(/^import \{ ([^{}\r\n]+) \} from '@\/gamepad\/controlScope';$/m);
 assert(editBegin>=0&&editEnd>editBegin&&microEnd>editEnd&&cadenceBegin>=0&&cadenceEnd>cadenceBegin&&backBegin>=0&&backEnd>backBegin&&dropdownImport,'Production engine extraction boundaries');
 const dropdownBindings=new Set(dropdownImport[1].split(',').map(name=>name.trim()));
 assert(['GAMEPAD_DROPDOWN_MENU','gamepadTargetInCurrentLayer','isGamepadFocusCandidate','openGamepadDropdown','topGamepadModal'].every(name=>dropdownBindings.has(name)),'Production control scope bindings required');
 assert(engine.slice(editBegin,editEnd).includes('function invalidateSliderEdit('),'Production slider invalidation must be inside the extracted edit functions');
 const confirmable=engine.match(/^const CONFIRMABLE = .+;$/m);
 assert(confirmable,'Production confirmable selector must be included with activate()');
 entry+="\nimport {captureKeyFeedbackPower,feedbackOnGamepadFocusMove,sendKeyFeedback} from './src/bridge/keyFeedback';\n"+dropdownImport[0].replace("'@/gamepad/controlScope'","'./src/gamepad/controlScope'")+'\n'+confirmable[0]+'\n';
 // Extract the production cadence and edit consumers; only native notification IO is stubbed.
 entry+=`\nimport {EDIT_REPEAT_BASE_MS,editRepeatInterval,editRepeatRate,heldEditSteps} from './src/gamepad/sliderRepeat';import {withGamepadActivation} from './src/gamepad/activationEvidence';import {getContinuousPerformanceSnapshot as fixtureSnapshot,updateContinuousPerformanceControls as fixtureCommit} from './src/bridge/performanceSchedule';let sliderEditMode=null;const isMouseModeSuppressed=()=>false;const focusFirst=()=>false;const navigate=()=>{};const log=()=>{};window.__nativeEditEvents=[];const emitNativeEvent=(type,payload)=>{window.__nativeEditEvents.push({type,payload:structuredClone(payload),at:performance.now()});return Promise.resolve();};`+engine.slice(cadenceBegin,cadenceEnd)+engine.slice(editBegin,microEnd)+engine.slice(backBegin,backEnd)+`\nwindow.__press=(action,repeat)=>dispatchNativeUiAction({},action,repeat);window.__readEdit=()=>Boolean(sliderEditMode);window.__microAdjustSlider=microAdjustSlider;window.__editRepeatInterval=editRepeatInterval;window.__flushVue=()=>nextTick();window.addEventListener('gp:slider-edit-start',syncNativeSliderEdit);window.addEventListener('gp:slider-edit-end',endNativeSliderEdit);window.addEventListener('gp:slider-edit-cancel',endNativeSliderEdit);window.addEventListener('gp:slider-edit-invalidated',invalidateSliderEdit);window.__externalTdp=async(scope,side,value)=>{const snapshot=await fixtureSnapshot(scope,side);return fixtureCommit(snapshot.identity,{tdp:value});};`;
}
if(options.draftHarness){
 const start=entry.indexOf("const dedicated=params.get('dedicated')==='1';const app="),finish=entry.indexOf("app.mount('#app');",start);assert(start>=0&&finish>start);
 entry=entry.slice(0,start)+"const fixtureScope=ref(params.get('scope')||'global');window.__setScope=value=>{fixtureScope.value=value};const fixtureActive=ref(true);window.__setPanelActive=value=>{fixtureActive.value=value};const dedicated=false;const app=createApp({render:()=>h(KeepAlive,null,{default:()=>fixtureActive.value?h(Panel,{scope:fixtureScope.value}):null})});"+entry.slice(finish);
 entry+=`\nwindow.__unmountPreview=()=>app.unmount();`;
}
if(options.topProfile){
 mocks.gamedetect="export const refreshGameStatus=async()=>window.__fixture.game;export const refreshGameStatusStrict=refreshGameStatus;export const subscribeGameStatus=cb=>{cb(window.__fixture.game);return()=>{}};export const detectedGameName=g=>g?.name||'';";
 if(options.profileNavigation){
  // The recognition menu is read-only here. Unexpected mutations must fail.
  assert(options.simulationPower);
  mocks.gamedetect+=`
   export const getCurrentGame=()=>window.__fixture.game;
   export async function refreshSummonedGameStatus(pid,scope){
    const game=await refreshGameStatusStrict();
    return scope.current()&&game?.pid===pid&&game.processCreated===scope.processCreated?{...game}:null;
   }`;
  mocks.performanceSchedule+=`
   async function refuseWrite(){
    window.__profileWriteAttempted=true;
    throw Error('Read-only profile navigation');
   }
   export const createGameCustomProfile=refuseWrite,setGameCustomAutoMemory=refuseWrite;`;
 }else mocks.ipc="export const on=()=>()=>{};";
 mocks.gameQuickSession="export const getLockedGameTarget=()=>null;export const isGameTargetSame=(a,b)=>a?.pid===b?.pid;export const unlockGameTarget=()=>{};";
 mocks.virtualTargetPolicyState="import {ref} from 'vue';export const useVirtualTargetPolicy=()=>ref(null);export const currentVirtualTargetPolicy=()=>null;";
 mocks.virtualTargetPolicy="export const virtualTargetOptions=items=>items;export const virtualTargetSelectionError=()=>null;export const requireVirtualTargetAllowed=()=>{};export const STEAM_DECK_SELF_OUTPUT_MESSAGE='';";
 mocks.settingsRepository="export const getSettingsGeneration=()=>1;";
 mocks.performanceSchedule=mocks.performanceSchedule.replace('export const loadGameCustomConfig=async()=>({entries:{},rtss:{}});',"export const loadGameCustomConfig=async()=>({version:1,entries:{'a.exe':{enabled:true,controls:copy(f().dedicatedControls),displayName:'Fixture',ac:{},dc:{},padPersona:'follow',gyroOverride:'follow'}},rtss:{}});export const loadPerformanceSchedule=async()=>({profiles:{ac:{performance:{}},dc:{performance:{}}},active:{ac:'performance',dc:'performance'}});export const patchGameCustomProfile=async()=>{};");
 mocks.profileQuickShell="import {h} from 'vue';import Profile from './src/components/GameCustomProfilePanel.vue';export default {props:['game','open'],render(){return h('div',{'data-gp-game-quick-menu':'',style:{display:'grid',gap:'8px'}},[h('div',{'data-gp-game-row':'controls',style:{display:'flex',gap:'8px'}},[h('button',{'data-gp-game-control':'switch-program'},'切换程序'),h('button',{},'暂停游戏'),h('button',{},'关闭游戏')]),h(Profile,{game:this.game,open:this.open}),h('button',{'data-gp-game-row':'rules-entry',style:{width:'100%'}},'游戏黑白名单')])}};";
 const start=entry.indexOf("const dedicated=params.get('dedicated')==='1';const app="),end=entry.indexOf("app.mount('#app');",start);assert(start>=0&&end>start);
 entry=entry.slice(0,start)+"const dedicated=false;const app=createApp({render:()=>h('div',{class:'app-stage',style:{zoom:Number(params.get('zoom')||1)}},[h(Recognition)])});"+entry.slice(end)+"\nimport Recognition from './src/components/GameRecognitionControl.vue';";
}
if(options.ccdSettings){
 entry+="\nimport CcdCard from './src/components/CcdCard.vue';";
 const start=entry.indexOf("const dedicated=params.get('dedicated')==='1';const app="),end=entry.indexOf("app.mount('#app');",start);assert(start>=0&&end>start);
 entry=entry.slice(0,start)+"const dedicated=params.get('dedicated')==='1',settingsShown=ref(false);const app=createApp({render:()=>h('div',[h('div',{style:{display:'flex',gap:'6px',marginBottom:'8px'}},[h('button',{id:'test-performance',onClick:()=>settingsShown.value=false},'性能调度'),h('button',{id:'test-ccd-settings',onClick:()=>settingsShown.value=true},'设置')]),settingsShown.value?h(CcdCard):dedicated?h(Panel,{scope:'dedicated'}):params.get('summary')==='1'?h(Panel,{scope:'effective',summaryOnly:true}):h(Page)])});"+entry.slice(end);
}
if(options.visibilityLifecycle)entry+=`
import {isUiVisible as readActualUiVisibility} from './src/bridge/uiLifecycle';window.__actualUiVisible=readActualUiVisibility;`;
const built=await build({metafile:true,stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,outfile:'fixture.js',platform:'browser',format:'iife',loader:{'.png':'dataurl','.svg':'dataurl'},alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'continuous-ui-fixture',setup(builder){
 builder.onResolve({filter:/.*/},args=>{if(options.simulationPower&&args.path==='./ipc'&&args.importer.endsWith('powerLifecycleState.ts'))return {path:'ipc',namespace:'fixture'};if(options.ccdRuntime&&args.importer.endsWith('cpuctl.ts')&&['./ipc','./api'].includes(args.path))return {path:'ccdPorts',namespace:'fixture'};if(options.topProfile&&args.path.endsWith('GameQuickActions.vue'))return {path:'profileQuickShell',namespace:'fixture'};const name=args.path.split('/').pop().replace(/\.ts$/,'');if(name in mocks&&(args.path.includes('bridge/')||args.importer.endsWith('performanceSimulation.ts')))return{path:name,namespace:'fixture'}});
 builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
 builder.onLoad({filter:/\.vue$/},args=>{const selected=options.simulationWindowSourceFile&&args.path===path.join(root,'src/components/PerformanceSimulationWindow.vue')?path.resolve(options.simulationWindowSourceFile):options.panelSourceFile&&args.path===path.join(root,'src/components/ContinuousPerformancePanel.vue')?path.resolve(options.panelSourceFile):args.path;const{descriptor,errors}=parse(pin(selected).toString('utf8'),{filename:args.path});assert.deepEqual(errors,[]);const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8);const script=compileScript(descriptor,{id,inlineTemplate:true});for(const s of descriptor.styles){const result=compileStyle({source:s.content,filename:args.path,id,scoped:s.scoped});assert.deepEqual(result.errors,[]);styles.push(result.code)}return{contents:script.content.replace('export default','const _component=')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)}});
}}]});
const css=['tokens.css','gamepad.css','integratedConsole.css'].map(name=>fs.readFileSync(path.join(root,'src/styles',name),'utf8')).join('\n')+'\n'+styles.join('\n')+'\n'+built.outputFiles.filter(file=>file.path?.endsWith('.css')).map(file=>file.text).join('\n');
const extraCss=built.outputFiles.filter(file=>file.path?.endsWith('.css')).map(file=>file.text).join('\n');
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>YMCC · 性能调度 · 正式组件预览</title><style>'+css+'\n'+(options.topProfile?'html,body{height:100%;overflow:hidden}#app{width:780px!important;height:100vh;overflow:hidden!important}.app-stage{width:460px}':'')+'\n*{box-sizing:border-box}body{background:var(--bg-solid)}#app{width:calc(580px - var(--nav-w));max-width:100%;margin-left:auto;padding:12px 12px 24px;overflow-x:hidden;overflow-y:auto;scrollbar-gutter:stable;scroll-padding:24px}</style><div id="app"></div><script src="/fixture.js"></script>';
const server=createServer((request,response)=>{response.setHeader('Cache-Control','no-store');const url=new URL(request.url,'http://localhost');if(url.pathname.startsWith('/performance-simulation/')){const name=path.basename(url.pathname);const file=path.join(assetRoot,name);if(!fs.existsSync(file)){response.writeHead(404);response.end();return}response.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8');const bytes=fs.readFileSync(file);const key=path.resolve(file);if(sourcePins[key]&&sourcePins[key]!==createHash('sha256').update(bytes).digest('hex'))throw Error('Simulation preview asset changed during request: '+key);pin(file,bytes);response.end(bytes);return}response.setHeader('Content-Type',url.pathname==='/fixture.js'?'text/javascript':'text/html; charset=utf-8');response.end(url.pathname==='/fixture.js'?built.outputFiles.find(file=>file.path.endsWith('.js')).text:html)});

for(const input of Object.keys(built.metafile.inputs)){const file=path.resolve(root,input);if(fs.existsSync(file)&&fs.statSync(file).isFile()&&!sourcePins[file])pin(file);}
if(options.observeBuild)options.observeBuild({metafile:built.metafile,requireCache:require.cache,sourcePins,bundle:built.outputFiles.find(file=>file.path.endsWith('.js')).text});
server.previewEvidence={sourcePins,bundleSha256:createHash('sha256').update(built.outputFiles.find(file=>file.path.endsWith('.js')).text).digest('hex'),explicitSimulationWindow:options.simulationWindowSourceFile?path.resolve(options.simulationWindowSourceFile):null,simulationAssetRoot:assetRoot,memoryPorts:Object.keys(mocks)};
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)});
return server;
}
