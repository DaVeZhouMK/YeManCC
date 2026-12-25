// Exact host/coordinator/router/clock/relay/desktop owner integration with inert IO.
// All native HWNDs, Steam statuses and snapshots here are synthetic test receipts.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {withHudModule} from './fixtures/monitor_hud_module.mjs';
const root=process.cwd();
await withHudModule('host',process.env.YMCC_HUD_OPTIONAL_OUT,async({args,emitArtifact,loadModule})=>{
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const mocks={
 // Boot receipt parsing must not run the unrelated power scheduler.
 'src/bridge/performanceSchedule.ts':`export function snapshotPerformanceSchedule(){throw Error('Unexpected performance scheduling in HUD replay')}
 export const continuousControlsFromSchedule=snapshotPerformanceSchedule;`,
 // Transient notifications have separate consumer/renderer coverage; this fixture
 // isolates the persistent HUD data-demand and output-coordinator lifecycle.
 'src/bridge/monitorNoticeHost.ts':`export function startMonitorNoticeHost(){return {ready(){},update(){},stop(){}}}`,
 'src/bridge/monitorGameLogo.ts':"export const subscribeMonitorGameLogo=()=>()=>{};",
 'src/bridge/ipc.ts':"export class IpcRemoteError extends Error {} export class IpcPostError extends Error {} export const isNativeRuntime=true;export const invoke=(command,args,options)=>globalThis.__hudHostTest.invoke(command,args,options);export function on(name,fn){const f=globalThis.__hudHostTest;const listeners=f.events.get(name)||new Set();f.events.set(name,listeners);listeners.add(fn);return ()=>listeners.delete(fn)}",
 'src/bridge/settingsRepository.ts':"export function cachedBootStartupReceiptOwner(){return undefined}export async function loadSettings(){return structuredClone(globalThis.__hudHostTest.settings)}export async function updateSettings(edit){edit(globalThis.__hudHostTest.settings)}export async function readSettingsSection(name,options){const f=globalThis.__hudHostTest;f.settingsReads++;if(f.sectionReader)return f.sectionReader(name,options);if(f.settingsReadFailures>0){--f.settingsReadFailures;throw Error('synthetic settings read failure')}const value=structuredClone(f.settings[name]||{});if(f.settingsReadGate){const wait=f.settingsReadGate;f.settingsReadGate=null;await wait}return value}export async function saveSettingsSection(name,patch){Object.assign(globalThis.__hudHostTest.settings[name],structuredClone(patch))}",
 'src/bridge/yeman.ts':`import {beginRtssOsdEnable} from './rtssOsdIntent';const f=()=>globalThis.__hudHostTest;export async function rtssRunning(){return f().rtss}export async function toggleRtss(show){if(!show)throw Error('RTSS must remain in background');++f().backendStarts;if(f().failRtssStart)throw Error('synthetic RTSS backend unavailable');f().rtss=show}export async function readRtssMonitorState(check){const layout=await readOverlayLayout();return {layout,visible:check?.(layout)===false?null:await monitorOn(layout)}};export async function readOverlayLayout(){return f().layout};export async function monitorOn(layout){return !!layout&&layout!=='Empty.ovl'&&f().osd!==false}export async function setOverlayLayout(v,_scale,current,_power,options){if(v!=='off')beginRtssOsdEnable();if(current&&!await current())throw Error('RTSS_OUTPUT_REQUEST_EXPIRED');if(options?.visibilityOnly)f().calls.push(['fixture.rtssHideOnly',current?.startupPower?.wire]);else f().rtssLoads.push(v);if(v==='off'&&f().rtssOffGate)await f().rtssOffGate;if(current&&!await current())throw Error('RTSS_OUTPUT_REQUEST_EXPIRED');if(options?.visibilityOnly){if(f().failRtssOff)throw Error('synthetic RTSS visibility save failure');f().osd=false;return {mode:'hidden'}}if(v==='off'?f().failRtssOff:f().failRtssLoad)throw Error('synthetic RTSS template save or readback failure');f().osd=v!=='off';f().layout=v==='off'?'Empty.ovl':({W:'YeManOBS-W-1.ovl',L:'YeManOBS-L-1.ovl',J:'YeManOBS-JJ-1.ovl'})[v];return {mode:f().rtss?'live':'saved'}}export async function readRtssZoom(){return 5}export async function detectCpuName(){return 'Fixture CPU'}`,
 'src/bridge/monitorData.ts':"const f=()=>globalThis.__hudHostTest;export function acquireMonitorDemand(){f().demand++;let closed=false;return()=>{if(!closed){closed=true;f().demand--}}}export async function readMonitorSnapshot(){f().reads++;return f().snapshot}export function subscribeMonitorSnapshot(fn){fn(f().snapshot);return ()=>{}}export const subscribeMonitorHudSnapshot=subscribeMonitorSnapshot;export function subscribeMonitorTdpState(fn){fn(null);return ()=>{}}export function acceptPublishedMonitorSnapshot(){}export function isOwnedMonitorDisplaySnapshot(){return false}",
 'src/bridge/deckyMirrorExtensions.ts':"export function registerDeckyMirrorExtension(ext){globalThis.__hudHostTest.extension=ext;return()=>{globalThis.__hudHostTest.extension=null}}",
};
mocks['src/bridge/settingsRepository.ts']+=`export async function loadScopedSettings(scope){
  const f=globalThis.__hudHostTest;
  scope?.check();
  f.bootReadPermits?.push(scope && {powerScope:[...scope.powerScope],powerPublicationRevision:scope.powerPublicationRevision});
  const settings=await loadSettings();
  await f.bootReadHook?.();
  scope?.check();
  return settings;
 }
 export class SettingsPowerSuperseded extends Error {}
 export async function updateSettingsWithReceipt(edit,select){await updateSettings(edit);return structuredClone(select(globalThis.__hudHostTest.settings))}
 export async function readPersistedMonitorOutput(scope){const f=globalThis.__hudHostTest;if(!f.placementRead)throw Error('Unexpected placement readback');scope.check();const output=await f.placementRead(scope);scope.check();return output;}`;
mocks['src/bridge/settingsRepository.ts']+=`
 export class MonitorUnderlayWriteConflict extends Error {}
 async function writeChecked(edit,select,confirm,Conflict){
  const fixture=globalThis.__hudHostTest,next=structuredClone(fixture.settings);
  edit(next);const value=select(next);
  if(!confirm(value))throw new Conflict('Synthetic settings receipt mismatch');
  fixture.settings=next;return structuredClone(value);
 }
 export async function updateMonitorEditorWithReceipt(edit,select,confirm){
  const f=globalThis.__hudHostTest;
  if(f.rejectPlacementWrite)throw Error('Synthetic lost placement receipt');
  const receipt=await writeChecked(edit,select,confirm,Error);
  await f.afterEditorWrite?.();
  return receipt;
 }
 export function updateMonitorUnderlayWithReceipt(edit,select,confirm){return writeChecked(edit,select,confirm,MonitorUnderlayWriteConflict)}`;
const startupOnly=args.includes('--startup-only'),withStartup=args.includes('--with-startup');
const editedVisibilityWakeNames=['visibility-edit-wake-running','visibility-edit-wake-focused','visibility-edit-wake-always'];
editedVisibilityWakeNames.push('visibility-edit-wake-bank-a-running','visibility-edit-wake-bank-a-focused','visibility-edit-wake-bank-a-always');
const selectionArgs=args.filter(v=>v.startsWith('--startup-case=')),selectedStartup=selectionArgs[0]?.slice('--startup-case='.length);
if(args.some(v=>v!=='--startup-only'&&v!=='--with-startup'&&!v.startsWith('--startup-case='))||new Set(args).size!==args.length||selectionArgs.length>1||startupOnly&&withStartup||selectionArgs.length&&(!selectedStartup||!startupOnly&&!withStartup)||withStartup&&!selectedStartup)throw Error('Unknown HUD fixture selection');
const visibilityNames=['visibility-terminal','visibility-frame-rejection','visibility-frame-reply-before-suspend-notice','visibility-frame-error-before-suspend-notice','visibility-cadence','visibility-missing','visibility-hidden','visibility-repair-missed-suspend','visibility-transient','visibility-policy-hold','visibility-sleep','visibility-late-off','visibility-budget','visibility-healthy-reset','visibility-status-failure','visibility-foreign'];
visibilityNames.push('visibility-post-failure','visibility-post-closed-first','visibility-layout-lost','visibility-restored-during-confirm','visibility-stale-during-confirm');
visibilityNames.push('visibility-restored-between-checks','visibility-stale-between-checks');
visibilityNames.push('visibility-repaint-during-confirm','visibility-ordinary-paint-during-confirm');
visibilityNames.push('visibility-restored-before-close','visibility-restored-last-check');
const scopedVisibilityNames=['visibility-late-stop','visibility-late-after-wake','visibility-stale-frame-after-wake','visibility-frame-power-readback','visibility-frame-power-refusal-after-recovery','visibility-clock-back'];
const supervisionNames=['supervision-clock-expired-unowned','supervision-clock-expired','supervision-unavailable','supervision-unavailable-before-pulse','supervision-unknown-before-pulse','supervision-outdated-pulse','supervision-aborted','supervision-exhaustion','supervision-late-off'];
const wakeSettingsNames=['settings-wake-confirm','settings-wake-stays-failed','settings-wake-off','settings-wake-output-switch','settings-wake-stop','settings-wake-new-hold'];
const gameVisibilityWakeNames=['game-visibility-wake-retry','game-visibility-wake-early','game-visibility-wake-off','game-visibility-wake-cap','game-visibility-wake-always','game-visibility-wake-new-hold','game-visibility-wake-owned','game-visibility-wake-late-close','game-visibility-wake-late-close-withdrawn','game-visibility-wake-withdrawn','game-visibility-wake-withdrawn-inflight'];
gameVisibilityWakeNames.push('game-visibility-wake-late-close-delayed','game-visibility-wake-late-close-delayed-withdrawn');
const gameCarrierRepairNames=['game-carrier-repair','game-carrier-repair-cap','game-carrier-repair-late-off','game-carrier-repair-late-hold','game-carrier-repair-late-game-exit'];
const startupNames=[...gameCarrierRepairNames,...gameVisibilityWakeNames,...wakeSettingsNames,...visibilityNames,...supervisionNames,'read-retry','create-retry','unavailable-retry','exhaustion','off-cancels','output-switch','read-race-off','read-race-on','sleep-retry','native-terminal','stale-reconcile-off','healthy-cost','read-exhaustion','stop-pending','retry-native-pulse','late-create-off','settings-confirmed-during','settings-confirmed-after','settings-confirmed-hold','settings-confirmed-repeat-failure'];
const powerScopeNames=['power-scope-inflight','power-scope-readmission','power-scope-retry-deadline','power-scope-reentrant-ready-retry','power-scope-held-settings-deadline','power-scope-exhausted','power-scope-completed-carrier','power-scope-stop','power-scope-native-notice-late','power-scope-rtss-retirement','power-scope-rtss-retirement-second-hold','power-scope-rtss-retirement-new-publication','power-scope-rtss-retirement-active-publication'];
powerScopeNames.push('power-scope-held-settings-clock-back','power-scope-resume-settings-clock-back');
const pendingWakeClockNames=['power-wake-clock-pending-expired','power-wake-clock-pending-retained','power-wake-clock-pending-rejected','power-wake-clock-pending-stopped'];
const wakeClockNames=['power-wake-clock-refusal-before-publication','power-wake-clock-publication-during-read','power-wake-clock-lost','power-wake-clock-retained',...pendingWakeClockNames];
const startupSelection=selectedStartup?.split(',');
const bootReceiptNames=['boot-receipt-saved','boot-receipt-replaced','boot-monitor-replaced','boot-receipt-inflight-replaced','boot-receipt-read-retired'];
const settingsBoundaryNames=['settings-boundary-merged-off','settings-boundary-suspend-on','settings-boundary-notification'];
const earlyCloseNames=['create-closed-before-ack','create-closed-after-timeout','create-closed-before-ack-off','create-closed-before-ack-new-hold','create-closed-notice-lost-after-wake'];
earlyCloseNames.push('create-all-receipts-lost-after-wake','create-settlement-foreign-nonce','create-not-delivered-after-wake','create-retirement-reply-lost');
earlyCloseNames.push('create-retirement-readback-new-hold');
earlyCloseNames.push('owned-close-reply-and-notice-lost','owned-close-still-present');
const steamFallbackNames=['steam-fallback-same-binding','steam-fallback-new-power','steam-fallback-new-peer','steam-fallback-explicit','steam-fallback-off'];
const steamPublicationName='steam-hud-explicit-publication';
const mappingAdmissionNames=['mapping-publication-retry','mapping-publication-cap','mapping-publication-off','mapping-remote-error','mapping-missed-ready','mapping-refused-current'];
const placementWakeNames=['placement-wake-held-read','placement-wake-missing-notice','placement-current-rollback'];
const desktopGestureNames=['desktop-gesture-held-read','desktop-gesture-missing-notice'];
const selectableStartupNames=[...startupNames,...powerScopeNames,...scopedVisibilityNames,...wakeClockNames,...bootReceiptNames,...settingsBoundaryNames,...earlyCloseNames,...steamFallbackNames,...mappingAdmissionNames,...placementWakeNames,...desktopGestureNames,...editedVisibilityWakeNames,steamPublicationName];
if(startupSelection&&(new Set(startupSelection).size!==startupSelection.length||startupSelection.some(name=>!selectableStartupNames.includes(name))))throw Error('Unknown HUD startup case');
// Only these scenarios inject a changing game identity. The owned-close
// selection still exercises the production game target and detector.
if((startupOnly||withStartup)&&(!startupSelection||startupSelection.some(name=>gameCarrierRepairNames.includes(name)||editedVisibilityWakeNames.includes(name)||name==='visibility-layout-lost'))){
 mocks['src/bridge/gamePolicyTarget.ts']=`export const getPolicyGame=()=>globalThis.__hudHostTest.policyGame??null;export const isPolicyGameCurrent=()=>globalThis.__hudHostTest.policyGameCurrent===true;`;
}
const compiledInputs={};
const b=await build({metafile:true,stdin:{contents:"export {startMonitorHudHost} from './src/bridge/monitorHudHost.ts';export {normalizeMonitorOutput,monitorHudChoiceContext} from './src/bridge/monitorHudModel.ts';export {monitorOutputCoordinator,saveMonitorOutputPreferences,saveMonitorHudChoice,saveMonitorHudTemplate} from './src/bridge/monitorOutput.ts';export {onSharedPowerLifecycle,getSharedPowerLifecycle,captureSharedPowerPublicationPermit} from './src/bridge/powerLifecycleState.ts';",resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'inert-host-io',setup(build){build.onLoad({filter:/\.ts$/},args=>{const key=path.relative(root,args.path).replaceAll('\\','/');const sourcePath=key==='src/bridge/desktopHudOwner.ts'&&process.env.YMCC_HUD_DESKTOP_SOURCE||key==='src/bridge/monitorOutput.ts'&&process.env.YMCC_HUD_OUTPUT_SOURCE||key==='src/bridge/monitorOutputCoordinator.ts'&&process.env.YMCC_HUD_COORDINATOR_SOURCE||key==='src/bridge/monitorHudHost.ts'&&process.env.YMCC_HUD_HOST_SOURCE||key==='src/bridge/monitorHudClock.ts'&&process.env.YMCC_HUD_CLOCK_SOURCE||args.path;const contents=mocks[key]??fs.readFileSync(sourcePath,'utf8');compiledInputs[args.path]={kind:mocks[key]?'synthetic-port':'production',sourcePath:mocks[key]?undefined:sourcePath,sha256:crypto.createHash('sha256').update(contents).digest('hex')};return {contents,loader:'ts',resolveDir:path.dirname(args.path)}})}}]});
for(const input of Object.keys(b.metafile.inputs)){const resolved=path.resolve(root,input);if(!compiledInputs[resolved]&&fs.existsSync(resolved))compiledInputs[resolved]={kind:'production',sha256:crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex')};}emitArtifact('HOST-COMPILED-INPUTS.json',JSON.stringify(compiledInputs,null,2));
const cases=[];let host;
const now=Date.now(),runId='a'.repeat(32),peer={connection:'1',runId,connected:true};
const game={appId:1091500,gameId:'1091500',browserGameId:'1091500',overlayTitle:'SP Overlay: 2/3/4',overlayPid:2,overlayBrowserId:3,ownerBrowserId:5,overlayBrowserType:4,overlayNativeAppId:1091500};
const f={settings:{rtss:{}},events:new Map(),calls:[],native:null,nextId:1,extension:null,rtss:true,layout:'YeManOBS-W-1.ovl',demand:0,reads:0,nativeFaults:0,steamShown:false,steamPresence:true,failSteamShow:false,snapshot:{top:{ts:now,cpuUsage:10,tempC:50,coreUsage:[10,20,30],hwDown:false},fps:{ts:now,fps:60,fps1:40,gpu:20},hwDown:false},emit(name,args){for(const fn of this.events.get(name)||[])fn(args)}};
f.settingsReads=0;f.settingsReadFailures=0;f.settingsReadGate=null;f.createFailures=0;f.nativeAvailable=true;f.power={known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,inputReady:false,notificationPending:false,suspendSerial:1,publicationRevision:1,observedNotificationSequence:1};
f.backendStarts=0;f.failRtssStart=false;f.rtssLoads=[];f.failRtssLoad=false;f.failNativeClose=false;f.delayCloseEvent=false;f.closedEvents=[];f.statusHolds=0;f.statusGate=null;
globalThis.__hudHostTest=f;globalThis.document=Object.assign(new EventTarget(),{visibilityState:'visible',createElement:()=>({content:{firstChild:null}})});
globalThis.window=Object.assign(new EventTarget(),{setTimeout,clearTimeout});
const request=status=>f.extension.request({...peer,request:{runId,command:'hud.status',status}});
f.invoke=async(command,args={})=>{
 f.calls.push([command,args]);
 if(command==='diagnostics.frontendTrace')return {ok:true};
 if(command==='sys.info')return {cpuName:'Fixture CPU'};
 if(command==='power.lifecycle')return structuredClone(f.power);
 if(command==='desktopHud.status'){if(f.powerScopeHold&&host?.inspect().restoring){f.powerScopeHold=false;f.powerScopeEntered=true;await f.powerScopeGate;}if(f.statusHolds>0){--f.statusHolds;await f.statusGate;}if(f.statusFailures>0){--f.statusFailures;throw Error('synthetic visibility status failure')}return {available:f.nativeAvailable&&f.nativeFaults<3,id:f.native?.id??0,nonce:f.native?.nonce,rendererFailures:f.nativeFaults,recoveryBlocked:f.nativeFaults>=3,ready:!!f.native,armed:!!f.native,visible:!!f.native,layoutReady:true,controllerVisible:true,presentationAllowed:true,...f.visibilityStatus}};
 if(command==='desktopHud.create'){if(f.createFailures>0){--f.createFailures;throw Error('synthetic one-shot native creation failure')}assert(f.nativeFaults<3,'native process-lifetime recovery budget must not be bypassed');assert.equal(args.scope,'global');assert.equal(args.pid,undefined);const v={id:f.nextId++,nonce:args.nonce};f.native=v;queueMicrotask(()=>f.emit('desktopHud.ready',v));return v}
 if(command==='desktopHud.frame'){if(f.rejectMissingFrames&&!f.native)return false;queueMicrotask(()=>f.emit('desktopHud.painted',{id:args.hudId,nonce:args.nonce,seq:args.frame.seq}));return true}
 if(command==='desktopHud.close'){if(f.failNativeClose)throw Error('synthetic native close failure');const v=f.native;if(v){assert.equal(v.id,args.hudId);assert.equal(v.nonce,args.nonce);f.native=null;f.delayCloseEvent?f.closedEvents.push(v):queueMicrotask(()=>f.emit('desktopHud.closed',v))}return true}
 if(command==='monitor.hudPulse.set'){
  if(!f.pulseAdmission)return true;
  if((!args.enabled||args.update)&&args.nonce!==f.pulseNonce)return false;
  if(args.enabled&&!args.update){
   const power=f.power,scope=args.powerScope;
   if(power.phase!=='ready'||!power.hardwareWritesAllowed||power.notificationPending||
      args.powerPublicationRevision!==power.publicationRevision||scope?.length!==3||
      scope[0]!==power.generation||scope[1]!==power.suspendSerial||scope[2]!==power.observedNotificationSequence)return false;
  }
  f.pulseNonce=args.enabled?args.nonce:null;return true;
 }
 if(command==='monitor.hudPulse.ack')return !f.pulseAdmission||f.pulseNonce===args.nonce;
 if(command==='deckySidebar.get')return {steamKnown:true,steamRunning:f.steamPresence};
 if(command==='steam.settings.get')return {ok:true,available:true,pending:false,via:'live',liveConfirmed:true,applicationConfirmed:true,position:0,detail:4,scale:1,saturation:1,opacity:.86};
 if(command==='steam.settings.set')return {ok:true,available:true,pending:false,via:'live',liveConfirmed:true,applicationConfirmed:true,...args.monitor};
 if(command==='deckySidebar.mirrorReply'){
  const frame=args.message;if(frame.type==='hud'){
   const shown=frame.show&&!f.failSteamShow;f.steamShown=shown;
   queueMicrotask(()=>f.extension?.request({...peer,connection:args.connection,request:{runId,command:'hud.ack',ok:!frame.show||!f.failSteamShow,status:{capable:true,game,shown,hiddenConfirmed:!shown,session:frame.session,operation:frame.operation,reason:shown||!frame.show?'':'synthetic create failure'}}}));
  }
  return true;
 }
 throw Error('Unexpected test IO '+command);
};
const m=await loadModule(b.outputFiles[0].contents),flush=async(n=12)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r))},check=(name,fn)=>{fn();cases.push(name)};
function assertClassicFrame(){
 const last=f.calls.findLast(([cmd,args])=>cmd==='desktopHud.frame'&&args.hudId===f.native?.id);
 assert(last,'the current desktop owner must paint');
 assert.equal(last[1].frame.preferences.ymcc.layout,'rtssClassic');
 assert.equal(f.demand,1);
 assert.equal(f.steamShown,false);
}
f.settings.rtss.monitorOutput=m.normalizeMonitorOutput();
try{
 const runStartup=async()=>{
 const startupResults=[];
 for(const name of (startupSelection?selectableStartupNames.filter(name=>startupSelection.includes(name)):startupNames)){
  console.error('STARTUP_CASE_BEGIN '+name);
  const originalNow=Date.now,originalSet=window.setTimeout,originalClear=window.clearTimeout;
  let currentNow=now,nextTimer=0;const timers=new Map();
  Date.now=()=>currentNow;
  window.setTimeout=(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,at:currentNow+ms,ms});return id};
  window.clearTimeout=id=>timers.delete(id);
  f.native=null;f.nativeFaults=0;f.nativeAvailable=true;f.createFailures=0;f.settingsReads=0;f.settingsReadFailures=0;f.settingsReadGate=null;
  f.rejectMissingFrames=false;f.visibilityStatus=undefined;f.statusFailures=0;f.statusHolds=0;f.statusGate=null;f.delayCloseEvent=false;f.failNativeClose=false;f.failSteamShow=false;f.failRtssLoad=false;f.failRtssStart=false;f.rtss=true;
  f.settings.rtss.monitorOutput=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'desktop'});
  f.power={known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,inputReady:false,notificationPending:false,suspendSerial:1,publicationRevision:1,observedNotificationSequence:1};
  const callStart=f.calls.length,readsStart=f.reads;
  const creates=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.create').length;
  const advance=async(ms)=>{currentNow+=ms;for(const [id,t]of [...timers])if(t.at<=currentNow&&timers.delete(id))t.fn();await flush(48)};
  const start=async()=>{host=m.startMonitorHudHost();await host.ready();await flush(48)};
  let failure=null;const scopeObservations=[];
  const originalApply=m.monitorOutputCoordinator.apply;const powerScopeCurrents=[];
  if(powerScopeNames.includes(name))m.monitorOutputCoordinator.apply=(...args)=>{if(args[2])powerScopeCurrents.push(args[2]);return originalApply(...args);};
  try{
   if(gameCarrierRepairNames.includes(name)){
    const prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'desktop',ymcc:{visibility:'game-running'}});
    f.settings.rtss.monitorOutput=prefs;
    const invoke=f.invoke;
    let frameRejected=false,statusPatch,statusGate,confirmationGate;
    f.invoke=async(cmd,args,options)=>{
     if(cmd==='power.lifecycle'&&confirmationGate){
      const hold=confirmationGate;confirmationGate=null;await hold;
     }
     if(cmd==='desktopHud.frame'&&frameRejected){f.calls.push([cmd,args]);return false;}
     if(cmd==='desktopHud.status'){
      const status=await invoke(cmd,args,options);
      const receipt={...status,hiddenConfirmed:!f.native,createIdle:true,createRevision:1,...statusPatch};
      if(statusGate){const hold=statusGate;statusGate=null;await hold;}
      return receipt;
     }
     return invoke(cmd,args,options);
    };
    const publish=async power=>{f.power=power;f.emit('power.lifecycleChanged',power);await flush(72);};
    const pulse=async()=>{
     await advance(10000);
     const nonce=host.inspect().clock.nonce;
     assert(nonce,'missing HUD retains the existing sensor-free supervision lease');
     f.emit('monitor.hudPulse',{nonce,snapshot:f.snapshot});await flush(72);
    };
    try{
     await start();assert.equal(creates(),1);assert(f.native);
     const prior=f.native;
     await publish({...f.power,phase:'suspending',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2});
     f.native=null;f.emit('desktopHud.closed',prior);await flush(24);
     frameRejected=true;
     await publish({...f.power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3});
     await advance(1000);await advance(3000);
     const exhausted=creates();
     assert.equal(exhausted,4,'three post-wake creates fail before first paint');
     assert.equal(host.inspect().recovery.restoreAttempts,3);
     assert.equal(f.native,null);assert.equal(f.demand,0);
     const reads=f.reads,settingsReads=f.settingsReads;
     for(let i=0;i<8;i++)await pulse();
     assert.equal(creates(),exhausted,'a missing game-only HUD remains idle before the game starts');
     assert.equal(f.reads,reads);assert.equal(timers.size,0);
     f.policyGame={pid:416,processCreated:'134416273872212414'};
     await pulse();await pulse();
     assert.equal(creates(),exhausted,'an unconfirmed or retained game is not enough');
     f.policyGameCurrent=true;
     statusPatch={id:0,createIdle:false};
     await pulse();await pulse();
     assert.equal(creates(),exhausted,'a native Create may still be in flight even with id=0');
     statusPatch=undefined;
     await pulse();
     assert.equal(creates(),exhausted,'first empty status does not authorize replacement');
     if(name==='game-carrier-repair-late-game-exit'){
      const priorRepairs=host.inspect().desktop.visibilityHealth.repairs;
      let release;
      confirmationGate=new Promise(resolve=>{release=resolve});
      await pulse();
      assert.equal(confirmationGate,null,'the second empty status requested a power confirmation');
      assert.equal(host.inspect().desktop.visibilityHealth.checking,true);
      const running=f.policyGame;
      f.policyGame=null;
      release();await flush(72);
      assert.equal(creates(),exhausted);
      assert.equal(f.demand,0);
      assert.equal(host.inspect().desktop.visibilityHealth.repairs,priorRepairs,'a game exit during confirmation must not spend a repair');
      f.policyGame=running;frameRejected=false;
      await pulse();
      assert.equal(creates(),exhausted,'the next game needs two fresh empty receipts');
      await pulse();
      assert.equal(creates(),exhausted+1);
      assert.equal(host.inspect().desktop.visibilityHealth.repairs,priorRepairs+1);
      assert.equal(f.demand,1);
     }else if(name==='game-carrier-repair-late-off'||name==='game-carrier-repair-late-hold'){
      let release;
      statusGate=new Promise(resolve=>{release=resolve});
      await pulse();assert.equal(host.inspect().desktop.visibilityHealth.checking,true);
      if(name==='game-carrier-repair-late-off'){
       const off=m.normalizeMonitorOutput({...prefs,enabled:false});
       await m.saveMonitorOutputPreferences(off);await m.monitorOutputCoordinator.apply(off);
      }else await publish({...f.power,phase:'suspending',hardwareWritesAllowed:false,suspendSerial:3,publicationRevision:4,observedNotificationSequence:4});
      release();await flush(72);
      assert.equal(creates(),exhausted,'late missing receipt cannot resurrect a retired intent or Ready scope');
      assert.equal(f.demand,0);assert.equal(f.native,null);assert.equal(timers.size,0);
     }else if(name==='game-carrier-repair-cap'){
      for(let i=0;i<10;i++)await pulse();
      assert.equal(creates(),exhausted+3,'persistent failure is capped by the existing visibility repair budget');
      assert.equal(f.demand,0);assert.equal(f.native,null);assert.equal(timers.size,0);
     }else{
      frameRejected=false;
      await pulse();
      assert.equal(creates(),exhausted+1,'confirmed empty carrier recovers after a later authoritative game starts');
      assert(host.inspect().desktop.owned?.painted);
      assert.equal(f.demand,1);assert.equal(f.settingsReads,settingsReads);
      const frame=f.calls.filter(([cmd])=>cmd==='desktopHud.frame').at(-1)[1].frame;
      assert.deepEqual(frame.policyGame,f.policyGame);
      await pulse();await pulse();
      assert.equal(creates(),exhausted+1,'a healthy carrier is reused');
      assert.equal(timers.size,0);
     }
    }finally{f.invoke=invoke;f.policyGame=null;f.policyGameCurrent=false;}
   }else if(editedVisibilityWakeNames.includes(name)){
    const target=name.endsWith('-always')?'always':name.endsWith('-focused')?'game-focused':'game-running';
    const initial=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccVisibility:target==='always'?'game-running':'always'});
    f.settings.rtss.monitorOutput=initial;
    const publish=async fact=>{f.power=fact;f.emit('power.lifecycleChanged',fact);await flush(64)};
    await start();
    assert.equal(creates(),1);
    const first=f.native;
    const saved=await m.saveMonitorHudChoice(m.monitorHudChoiceContext(initial),{key:'visibility',value:target});
    assert.equal(saved.ymccVisibility,target);
    assert.equal(f.settings.rtss.monitorOutput.ymcc.visibility,target);
    assert.equal(creates(),1,'a presentation edit must not rebuild the window');
    const bank=name.includes('-bank-a-')?'A':'B';
    if(bank==='A'){
     const switched=await m.saveMonitorHudTemplate('A',(saved.ymccTemplateRevision??0)+1,current=>current.ymccTemplate==='B');
     assert.equal(switched?.ymccTemplate,'A');
     assert.equal(switched.ymccVisibility,target);
     assert.equal(switched.ymcc.visibility,target);
     await flush(64);
     assert.equal(creates(),1,'template change must not recreate the HUD');
    }
    const hold={...f.power,phase:'suspended',hardwareWritesAllowed:false,generation:2,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2};
    await publish(hold);
    f.native=null;f.emit('desktopHud.closed',first);await flush(48);
    const wakeAt=f.calls.length;
    await publish({...hold,phase:'ready',hardwareWritesAllowed:true,generation:3,publicationRevision:3,observedNotificationSequence:3});
    await flush(80);
    assert.equal(creates(),2,'wake should replace only the closed HUD');
    const frames=f.calls.slice(wakeAt).filter(([cmd])=>cmd==='desktopHud.frame').map(([,args])=>args);
    assert(frames.length>0);
    for(const frame of frames){
     assert.equal(frame.hudId,f.native.id);
     assert.equal(f.settings.rtss.monitorOutput.ymccTemplate,bank);
     assert.equal(frame.frame.preferences.ymcc.visibility,target,'recreated HUD used a stale presentation policy');
     assert.equal(frame.frame.policyGame,target==='always'?undefined:null);
    }
    const nonce=host.inspect().clock.nonce;
    try{
     f.policyGameCurrent=true;
     for(const game of [{pid:123,processCreated:'101'},{pid:321,processCreated:'102'},null]){
      f.policyGame=game;
      const at=f.calls.length;
      await advance(1000);f.emit('monitor.hudPulse',{nonce,snapshot:f.snapshot});await flush(48);
      const sent=f.calls.slice(at).find(([cmd])=>cmd==='desktopHud.frame')?.[1].frame;
      assert(sent,'missing post-wake HUD frame');
      assert.equal(sent.preferences.ymcc.visibility,target);
      assert.deepEqual(sent.policyGame,target==='always'?undefined:game);
      assert.equal(creates(),2,'game changes should reuse the restored window');
     }
    }finally{f.policyGame=null;f.policyGameCurrent=false;}
   }else if(gameVisibilityWakeNames.includes(name)){
    const visibility=name==='game-visibility-wake-always'?'always':name==='game-visibility-wake-early'?'game-focused':'game-running';
    f.settings.rtss.monitorOutput=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{visibility}});
    const publish=async fact=>{f.power=fact;f.emit('power.lifecycleChanged',fact);await flush(64)};
    await start();
    assert.equal(creates(),1);
    const first=f.native;
    assert(first);
    const hold={...f.power,phase:'suspended',hardwareWritesAllowed:false,generation:2,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2};
    const wake={...hold,phase:'ready',hardwareWritesAllowed:true,generation:3,publicationRevision:3,observedNotificationSequence:3};
    await publish(hold);
    if(name==='game-visibility-wake-owned'){
      await publish(wake);
      const operations=f.calls.length;
      await publish({...wake,gameWakeRecoveryRevision:1});
      await advance(3000);
      assert.equal(f.native?.id,first.id);
      assert.equal(creates(),1);
      assert(!f.calls.slice(operations).some(([cmd,args])=>cmd==='desktopHud.status'||
        (cmd==='diagnostics.frontendTrace'&&args.message.includes('game-wake-restore-armed'))));
    }else if(name.startsWith('game-visibility-wake-late-close')){
      const withdrawn=name.endsWith('-withdrawn');
      await publish(wake);
      await publish({...wake,gameWakeRecoveryRevision:1});
      assert.equal(creates(),1,'a still-owned HUD needs no new window');
      if(name.includes('-delayed')){
        await advance(24505);
        await publish({...wake,gameWakeRecoveryRevision:1});
        assert.equal(f.native?.id,first.id);
        assert.equal(creates(),1,'duplicate recovery must not replace a retained window');
      }
      if(withdrawn)await publish({...wake,gameWakeRecoveryRevision:0,gameWakeRecoveryRevokedThrough:1});
      f.nativeAvailable=false;
      f.native=null;f.emit('desktopHud.closed',first);await flush(48);
      await advance(1000);await advance(3000);
      assert.equal(host.inspect().recovery.restoreAttempts,3);
      f.nativeAvailable=true;
      await advance(3000);
      assert.equal(creates(),withdrawn?1:2,'a late close can use only a current game recovery continuation');
    }else{
      f.native=null;f.emit('desktopHud.closed',first);await flush(48);
      f.nativeAvailable=false;
      await publish(wake);
      assert.equal(creates(),1);
      if(name==='game-visibility-wake-early')await publish({...wake,gameWakeRecoveryRevision:1});
      await advance(1000);await advance(3000);
      assert.equal(host.inspect().recovery.restoreAttempts,3);
      assert.equal(f.demand,0);
      if(name!=='game-visibility-wake-cap')f.nativeAvailable=true;
      await publish({...wake,gameWakeRecoveryRevision:1});
      if(name==='game-visibility-wake-new-hold'){
        assert(timers.size>0,'the prior wake actually queued a continuation');
        const nextHold={...hold,generation:4,suspendSerial:3,publicationRevision:4,observedNotificationSequence:4,gameWakeRecoveryRevision:1};
        await publish(nextHold);
        f.emit('power.lifecycleChanged',{...wake,gameWakeRecoveryRevision:2});
        await advance(3000);
        assert.equal(creates(),1,'an old recovery event cannot reopen the HUD while asleep');
        assert.equal(f.demand,0);
        f.nativeAvailable=false;
        const nextWake={...nextHold,phase:'ready',hardwareWritesAllowed:true,generation:5,publicationRevision:5,observedNotificationSequence:5};
        await publish(nextWake);
        await advance(1000);await advance(3000);
        f.nativeAvailable=true;
        f.emit('power.lifecycleChanged',{...wake,gameWakeRecoveryRevision:2});
        await advance(3000);
        assert.equal(creates(),1,'the next wake cannot inherit the retired continuation');
        await publish({...nextWake,gameWakeRecoveryRevision:2});
        await advance(3000);
        assert.equal(creates(),2,'the next wake can use its own recovery receipt');
      }else{
        if(name==='game-visibility-wake-withdrawn'||name==='game-visibility-wake-withdrawn-inflight'){
          assert(host.inspect().recovery.retryAt>0,'the recovery receipt queued the extra attempt');
          let release,entered=false;
          if(name==='game-visibility-wake-withdrawn-inflight'){
            const gate=new Promise(resolve=>{release=resolve});
            m.monitorOutputCoordinator.apply=async(...args)=>{entered=true;await gate;return originalApply(...args);};
            await advance(3000);
            assert(entered&&host.inspect().restoring,'the extra attempt entered the output transaction');
          }
          await publish({...wake,gameWakeRecoveryRevision:0,gameWakeRecoveryRevokedThrough:1});
          assert.equal(host.inspect().recovery.powerHeld,false,'withdrawal can precede the shared hold');
          release?.();
          await advance(3000);
          assert.equal(creates(),1,'a withdrawn game recovery cannot create the HUD');
          assert.equal(host.inspect().recovery.retryAt,0);
        }
        if(name==='game-visibility-wake-off'){
          const disabled=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:false});
          assert((await m.monitorOutputCoordinator.apply(disabled)).ok);
        }
        await advance(3000);
        const restored=name==='game-visibility-wake-retry'||name==='game-visibility-wake-early';
        assert.equal(creates(),restored?2:1,'game recovery restores a missing enabled game HUD at its bounded continuation');
        assert.equal(f.demand,restored?1:0);
        if(name==='game-visibility-wake-cap')assert.equal(host.inspect().recovery.restoreAttempts,4);
        const statusCount=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.status').length;
        const statusAfter=statusCount();
        await publish({...wake,gameWakeRecoveryRevision:1});
        await publish({...wake,gameWakeRecoveryRevision:2});
        await advance(3000);
        assert.equal(creates(),restored?2:1,'duplicate and subsequent recovery hints cannot recreate or refund the budget');
        assert.equal(statusCount(),statusAfter);
      }
    }
   }else if(desktopGestureNames.includes(name)){
    const reads=[];
    let releaseWrite,releaseRead;
    f.afterEditorWrite=()=>new Promise(resolve=>{releaseWrite=resolve;});
    const original=structuredClone(f.settings.rtss.monitorOutput);
    const drag={dragX:.25,dragY:.5,dragRevision:10,dragLocked:false};
    f.placementRead=async scope=>{
      reads.push([...scope.powerScope]);
      if(reads.length===1)return new Promise(resolve=>{releaseRead=resolve;});
      return structuredClone(f.settings.rtss.monitorOutput);
    };
    const frames=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.frame').map(([,args])=>args);
    const publish=async fact=>{f.power=fact;f.emit('power.lifecycleChanged',fact);await flush(48);};
    try{
      await start();
      const first=frames().at(-1);
      assert(first);
      f.emit('desktopHud.placement',{id:first.hudId,nonce:first.nonce,seq:first.frame.seq,
        sourceTemplate:original.ymccTemplate,sourceRevision:original.ymccTemplateRevision??0,
        sourcePosition:original.ymcc.position,sourcePlacement:{dragLocked:false,dragRevision:0},placement:drag,
        powerScope:[1,1,1],powerPublicationRevision:1});
      await flush(48);
      assert(releaseWrite,'the gesture must commit and hold its receipt');
      await publish({...f.power,publicationRevision:2});
      releaseWrite();await flush(48);
      assert.deepEqual(reads,[[1,1,1]]);
      assert(releaseRead);
      // A different renderer saved a new output policy while the old read was held.
      f.settings.rtss.monitorOutput=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,ymccVisibility:'game-running'});
      const next={...f.power,generation:2,suspendSerial:2,observedNotificationSequence:3,publicationRevision:4};
      if(name==='desktop-gesture-held-read'){
        await publish({...f.power,phase:'suspended',hardwareWritesAllowed:false,observedNotificationSequence:2,publicationRevision:3});
        await publish(next);
        assert.deepEqual(reads,[[1,1,1],[2,2,3]],'new Ready must not wait for retired appearance IO');
      }else{
        f.power=next;
        assert.equal(m.getSharedPowerLifecycle()?.generation,1);
      }
      releaseRead(original);await flush(48);
      assert.deepEqual(reads,[[1,1,1],[2,2,3]]);
      const nonce=host.inspect().clock.nonce;
      await advance(1000);f.emit('monitor.hudPulse',{nonce,snapshot:f.snapshot});await flush(48);
      assert.equal(frames().at(-1)?.frame.preferences.ymcc.dragX,drag.dragX);
      assert.equal(frames().at(-1)?.frame.preferences.ymcc.visibility,'game-running','gesture readback lost the newer output policy');
    }finally{
      releaseWrite?.();releaseRead?.(original);host?.stop();await flush(48);
      f.placementRead=null;f.afterEditorWrite=null;
    }
   }else if(placementWakeNames.includes(name)){
    const originalInvoke=f.invoke, mappingRequests=[], reads=[];
    const held=new Promise(resolve=>{f.releasePlacementRead=resolve});
    const previousPosition={x:.2,y:.3,revision:1}, currentPosition={x:.6,y:.7,revision:2};
    f.settings.rtss.monitorOutput={...f.settings.rtss.monitorOutput,gamepadStatusEnabled:true,gamepadStatusPosition:previousPosition};
    const originalOutput=structuredClone(f.settings.rtss.monitorOutput);
    f.rejectPlacementWrite=true;
    f.placementRead=async permit=>{
      reads.push([...permit.powerScope]);
      return reads.length===1?held:{...originalOutput,gamepadStatusPosition:currentPosition};
    };
    f.invoke=async(command,args,options)=>{
      if(command!=='monitor.gamepadStatus.set')return originalInvoke(command,args,options);
      mappingRequests.push(args);return true;
    };
    try{
      await start();
      const initial=mappingRequests.find(req=>req.enabled);
      assert(initial);
      const notice={...currentPosition,priorRevision:1,powerScope:initial.powerScope,
        powerPublicationRevision:initial.powerPublicationRevision,placementOwner:initial.placementOwner};
      f.emit('monitor.gamepadStatus.placement',notice);await flush(48);
      assert.deepEqual(reads,[[1,1,1]]);
      const sleeping={...f.power,phase:'suspended',hardwareWritesAllowed:false,observedNotificationSequence:2,publicationRevision:2};
      const resumed={...f.power,generation:2,suspendSerial:2,observedNotificationSequence:3,publicationRevision:3};
      if(name==='placement-current-rollback'){
        f.releasePlacementRead(originalOutput);await flush(48);
        assert.deepEqual(reads,[[1,1,1]]);
        const rollbacks=mappingRequests.filter(req=>req.rejectedRevision!==undefined);
        assert.equal(rollbacks.length,1);
        assert.equal(rollbacks[0].rejectedRevision,2);
        assert.deepEqual(rollbacks[0].position,previousPosition);
      }else if(name==='placement-wake-held-read'){
        f.power=sleeping;f.emit('power.lifecycleChanged',sleeping);await flush(48);
        f.power=resumed;f.emit('power.lifecycleChanged',resumed);await flush(48);
        assert.deepEqual(reads,[[1,1,1],[2,2,3]],'new Ready must overtake the old placement read');
      }else{
        f.power=resumed;
        assert.equal(m.getSharedPowerLifecycle()?.generation,1);
      }
      if(name!=='placement-current-rollback'){
        f.releasePlacementRead(originalOutput);await flush(48);
        assert.deepEqual(reads,[[1,1,1],[2,2,3]]);
        assert.equal(mappingRequests.some(req=>req.rejectedRevision!==undefined),false,'retired data must not roll back a drag');
        assert.deepEqual(mappingRequests.filter(req=>req.enabled).at(-1)?.position,currentPosition);
      }
    }finally{
      f.releasePlacementRead?.(originalOutput);host?.stop();await flush(48);
      f.invoke=originalInvoke;f.placementRead=null;f.rejectPlacementWrite=false;f.releasePlacementRead=null;
    }
   }else if(mappingAdmissionNames.includes(name)){
    const originalInvoke=f.invoke, requests=[];
    let disableCount=0, admitted=false, release;
    const off=name==='mapping-publication-off', cap=name==='mapping-publication-cap', remoteError=name==='mapping-remote-error';
    const missedReady=name==='mapping-missed-ready', refusedCurrent=name==='mapping-refused-current';
    const powerReads=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='power.lifecycle').length;
    f.settings.rtss.monitorOutput={...f.settings.rtss.monitorOutput,gamepadStatusEnabled:true};
    const publish=async revision=>{
     f.power={...f.power,publicationRevision:revision};f.emit('power.lifecycleChanged',f.power);await flush(48);
     assert.equal(m.getSharedPowerLifecycle()?.publicationRevision,revision,'host must see the updated power publication');
    };
    f.invoke=async(command,args,options)=>{
     if(command!=='monitor.gamepadStatus.set')return originalInvoke(command,args,options);
     if(!args.enabled){++disableCount;admitted=false;return true;}
     const pending=new Promise(resolve=>{release=resolve});
     requests.push({scope:args.powerScope,revision:args.powerPublicationRevision});
     await pending;
     if(remoteError)throw Error('synthetic unrelated IPC error');
     if(!off && !refusedCurrent && args.powerPublicationRevision===f.power.publicationRevision){admitted=true;return true;}
     return false;
    };
    try{
     await start();assert(f.native,'desktop monitor must already be active');
     assert.deepEqual(requests,[{scope:[1,1,1],revision:1}]);
     if(missedReady || refusedCurrent){
      const originalReads=powerReads();
      if(missedReady)f.power={...f.power,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
      assert.equal(m.getSharedPowerLifecycle()?.generation,1);
      release();await flush(48);
      assert.equal(powerReads(),originalReads+1,'a refusal of the current publication requests one shared readback');
      if(missedReady){
       assert.deepEqual(requests,[{scope:[1,1,1],revision:1},{scope:[2,2,2],revision:2}]);
       release();await flush(48);assert.equal(admitted,true);
      }else{
       assert.equal(requests.length,1,'an unchanged publication never resends the refused request');
      }
     }else{
     await publish(2);assert.equal(requests.length,1,'an in-flight request must deduplicate a publication-only update');
     if(off){
      await m.saveMonitorOutputPreferences({...f.settings.rtss.monitorOutput,gamepadStatusEnabled:false});await flush(48);
      assert.equal(disableCount,1);
     }
     release();await flush(48);
     if(off||remoteError){assert.equal(requests.length,1);assert.equal(admitted,false);}
     else{
      assert.deepEqual(requests,[{scope:[1,1,1],revision:1},{scope:[1,1,1],revision:2}]);
      if(cap){
       await publish(3);
       assert.equal(requests.length,2,'the second request stays in flight across a new publication');
      }
      release();await flush(48);
      if(cap){
       assert.deepEqual(requests,[{scope:[1,1,1],revision:1},{scope:[1,1,1],revision:2},{scope:[1,1,1],revision:3}]);
       assert.equal(admitted,false,'the previous publication did not commit');
       await publish(3);
       assert.equal(requests.length,3,'a duplicate publication cannot resend the in-flight request');
       release();await flush(48);
       await publish(4);
       assert.equal(requests.length,3,'later publications do not replay a successful request');
      }else{
       assert.equal(requests.length,2,'the admitted retry must not send another request');
      }
      assert.equal(admitted,true);
     }
     }
     assert.equal(creates(),1,'the mapping admission must not recreate the desktop monitor');
     await advance(4000);assert.equal(timers.size,0,'the mapping must not schedule polling');
    }finally{
     release?.();host?.stop();await flush(48);f.invoke=originalInvoke;
    }
   }else if(name==='power-wake-clock-refusal-before-publication'||name==='power-wake-clock-publication-during-read'){
    const invoke=f.invoke;
    const holdRead=name==='power-wake-clock-publication-during-read';
    let settleRead,confirmationSignal;
    const heldRead=new Promise(resolve=>{settleRead=resolve;});
    f.pulseAdmission=true;
    try{
     await start();
     const owned=f.native;
     assert(owned);
     const enables=()=>f.calls.slice(callStart).filter(([cmd,args])=>cmd==='monitor.hudPulse.set'&&args.enabled);
     f.power={...f.power,phase:'resuming',generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2,hardwareWritesAllowed:false};
     f.emit('power.lifecycleChanged',f.power);await flush(48);
     let readsAfterRefusal=0, refused=false;
     f.invoke=async (command,args,options)=>{
      if(command==='monitor.hudPulse.set'&&args.enabled&&args.powerPublicationRevision===3){
       // Native advances before answering this exact-publication request. Its broadcast is withheld.
       f.power={...f.power,publicationRevision:4};
       const accepted=await invoke(command,args,options);
       assert.equal(accepted,false);
       refused=true;
       return accepted;
      }
      if(command==='power.lifecycle'&&refused){
       ++readsAfterRefusal;
       if(holdRead&&readsAfterRefusal===1){
        confirmationSignal=options?.signal;
        return heldRead;
       }
      }
      return invoke(command,args,options);
     };
     f.power={...f.power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:3};
     f.emit('power.lifecycleChanged',f.power);await flush(96);
     assert.equal(readsAfterRefusal,1);
     if(holdRead){
      assert.equal(confirmationSignal?.aborted,false);
      assert.deepEqual(enables().map(([,args])=>args.powerPublicationRevision),[1,3]);
      assert.equal(m.getSharedPowerLifecycle().publicationRevision,3);
      f.emit('power.lifecycleChanged',f.power);await flush(48);
      assert.equal(m.getSharedPowerLifecycle().publicationRevision,4);
     }
     assert.deepEqual(enables().map(([,args])=>args.powerPublicationRevision),[1,3,4]);
     if(holdRead){
      assert.equal(confirmationSignal?.aborted,true);
      settleRead({...f.power,publicationRevision:3});await flush(48);
     }
     assert.equal(m.getSharedPowerLifecycle().publicationRevision,4);
     assert(host.inspect().clock.enabled);
     assert.equal(f.native,owned);
     assert.equal(creates(),1);
     assert.equal(f.demand,1);
     f.emit('power.lifecycleChanged',f.power);await flush(48);
     assert.equal(enables().length,3);
    }finally{settleRead?.(f.power);f.invoke=invoke;f.pulseAdmission=false;}
   }else if(wakeClockNames.includes(name)){
    f.pulseAdmission=true;f.pulseNonce=null;
    const invoke=f.invoke;
    const pending=pendingWakeClockNames.includes(name),stopped=name==='power-wake-clock-pending-stopped';
    let finishOld,finishCurrent,oldSignal,currentSignal;
    const oldReply=new Promise(resolve=>{finishOld=resolve}),currentReply=new Promise(resolve=>{finishCurrent=resolve});
    try{
     await start();assert(f.native);const first=f.native,oldNonce=host.inspect().clock.nonce;
     assert(oldNonce);assert.equal(f.pulseNonce,oldNonce);assert.equal(f.demand,1);
     const pulseCalls=()=>f.calls.slice(callStart).filter(([cmd])=>cmd.startsWith('monitor.hudPulse.'));
     const acks=nonce=>pulseCalls().filter(([cmd,args])=>cmd==='monitor.hudPulse.ack'&&args.nonce===nonce).length;
     const enables=()=>pulseCalls().filter(([cmd,args])=>cmd==='monitor.hudPulse.set'&&args.enabled&&!args.update);
     const priorAck=acks(oldNonce);
     if(pending){
      f.invoke=async(command,args,options)=>{
       const accepted=await invoke(command,args,options);
       if(command!=='monitor.hudPulse.ack')return accepted;
       assert(accepted,'modeled Native must accept the ACK in its own generation');
       if(args.nonce===oldNonce){oldSignal=options?.signal;return oldReply;}
       currentSignal=options?.signal;return currentReply;
      };
      currentNow+=1000;f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:f.snapshot});await flush(48);
      assert.equal(acks(oldNonce),priorAck+1);assert.equal(oldSignal?.aborted,false);
     }
     const oldAckCount=acks(oldNonce);
     assert.deepEqual(enables().map(([,a])=>[a.powerScope,a.powerPublicationRevision]),[[[1,1,1],1]]);
     f.power={...f.power,phase:'resuming',generation:2,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2,hardwareWritesAllowed:false};
     f.emit('power.lifecycleChanged',f.power);await flush(48);
     assert.equal(f.pulseNonce,null);assert.equal(host.inspect().clock.nonce,null);assert.equal(enables().length,1);
     if(pending)assert.equal(oldSignal?.aborted,true,'hold cancels the old outstanding ACK');
     f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:f.snapshot});await flush(48);
     assert.equal(acks(oldNonce),oldAckCount,'an old pulse cannot renew while held');
     currentNow+=name==='power-wake-clock-pending-expired'?8000:500;
     f.power={...f.power,phase:'ready',publicationRevision:3,hardwareWritesAllowed:true};
     f.emit('power.lifecycleChanged',f.power);await flush(96);
     const freshNonce=host.inspect().clock.nonce;
     assert(freshNonce&&freshNonce!==oldNonce);assert.equal(f.pulseNonce,freshNonce);
     assert.deepEqual(enables().map(([,a])=>[a.powerScope,a.powerPublicationRevision]),[[[1,1,1],1],[[2,2,2],3]]);
     assert.equal(acks(oldNonce),oldAckCount,'Ready never probes the retired nonce');
     assert.equal(creates(),1);assert.equal(f.native,first);assert.equal(f.demand,1);
     if(name!=='power-wake-clock-lost')f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:null,expired:true});
     f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:f.snapshot});await flush(48);
     assert.equal(host.inspect().clock.nonce,freshNonce);assert.equal(acks(oldNonce),oldAckCount);assert.equal(acks(freshNonce),0);
     if(pending){
      f.emit('monitor.hudPulse',{nonce:freshNonce,snapshot:f.snapshot});await flush(48);
      assert.equal(acks(freshNonce),1);assert.equal(currentSignal?.aborted,false);assert.equal(timers.size,1);
      if(stopped){host.stop();await flush(48);assert.equal(currentSignal?.aborted,true);assert.equal(f.pulseNonce,null);}
      finishOld(name!=='power-wake-clock-pending-rejected');await flush(48);
      assert.equal(timers.size,stopped?0:1,'old receipt cannot clear the current ACK deadline');
      finishCurrent(true);await flush(48);
      assert.equal(acks(freshNonce),1);assert.equal(timers.size,0);assert.equal(creates(),1);
      assert.equal(host.inspect().clock.nonce,stopped?null:freshNonce);
     }
     f.power={...f.power,publicationRevision:4};f.emit('power.lifecycleChanged',f.power);await flush(48);
     assert.equal(enables().length,2,'publication-only updates must not open another transport');
    }finally{finishOld(false);finishCurrent(false);f.invoke=invoke;f.pulseAdmission=false;f.pulseNonce=null;}
   }else if(supervisionNames.includes(name)){
    const ordinaryRecoveryFirst=['supervision-unavailable-before-pulse','supervision-unknown-before-pulse'].includes(name);
    const unavailableAtStart=name==='supervision-unavailable'||ordinaryRecoveryFirst||name==='supervision-outdated-pulse';
    if(unavailableAtStart)f.nativeAvailable=false;
    if(name==='supervision-exhaustion')f.createFailures=99;
    if(name==='supervision-aborted'||name==='supervision-late-off'||name==='supervision-clock-expired-unowned'){
     let abort=true;m.monitorOutputCoordinator.apply=(...args)=>{if(abort){abort=false;return Promise.reject(Error('MONITOR_OUTPUT_REQUEST_EXPIRED'))}return originalApply(...args)};
    }
    await start();
    if(name==='supervision-clock-expired-unowned'){
     const oldNonce=host.inspect().clock.nonce;assert(oldNonce);assert.equal(f.native,null);
     f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:null,expired:true});await flush(96);
     assert.equal(creates(),0,'no immediate spin/recreate on a failed supervision clock');
     await advance(3000);assert.equal(creates(),1);assert(f.native);assert.notEqual(host.inspect().clock.nonce,oldNonce);
    }else if(name==='supervision-clock-expired'){
     const oldNonce=host.inspect().clock.nonce,oldId=f.native.id;f.native=null;
     f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:null,expired:true});await flush(96);
     assert.equal(creates(),2,'native lease expiry restarts the current enabled monitor without a browser timer');
     assert(f.native&&f.native.id!==oldId);assert.notEqual(host.inspect().clock.nonce,oldNonce);
     f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:null,expired:true});await flush(48);assert.equal(creates(),2,'obsolete expiry cannot kill the replacement clock');
    }else{
    if(unavailableAtStart||name==='supervision-exhaustion'){await advance(1000);await advance(3000);}
    assert.equal(f.native,null,'synthetic startup leaves no descriptor');assert.equal(f.demand,0);
    const nonce=host.inspect().clock.nonce;assert(nonce,'enabled monitor retains a sensor-free native supervision lease without a window');
    const statuses=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.status').length;
    const pulse=async ms=>{await advance(ms);f.emit('monitor.hudPulse',{nonce:host.inspect().clock.nonce,snapshot:f.snapshot});await flush(96)};
    if(name==='supervision-late-off'){
     let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=1;await pulse(10000);
     const off=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:false});await m.saveMonitorOutputPreferences(off);await m.monitorOutputCoordinator.apply(off);release();await flush(96);
     assert.equal(creates(),0);assert.equal(f.native,null);assert.equal(host.inspect().clock.users,0);
    }else{
     const base=statuses();await pulse(5999);assert.equal(statuses(),base,'no fast status loop during missing-owner supervision');
     if(name==='supervision-unavailable'||ordinaryRecoveryFirst)f.nativeAvailable=true;
     if(ordinaryRecoveryFirst){
      const readsBefore=statuses();
      f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(96);
      assert(statuses()>readsBefore,'ordinary HUD availability reads before the next pulse');
      assert.equal(creates(),0);
     }
     if(name==='supervision-unknown-before-pulse'){
      const readsBefore=statuses();
      f.statusFailures=1;
      f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:true});await flush(96);
      assert(statuses()>readsBefore);
      assert.equal(f.statusFailures,0,'an ordinary status request fails after the confirmed transition');
      assert.equal(creates(),0);
     }
     if(name==='supervision-outdated-pulse'){
      const invoke=f.invoke;
      let release;
      f.invoke=(cmd,...args)=>{
       if(cmd==='desktopHud.status'&&!release)return new Promise(resolve=>{release=resolve});
       return invoke(cmd,...args);
      };
      try{
       await pulse(4001);
       assert(release,'visibility pulse starts a held status read');
       const readsBefore=statuses();
       f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(96);
       assert(statuses()>readsBefore,'ordinary status read confirms the carrier is unavailable');
       release({available:true,id:0});await flush(96);
       assert.equal(host.inspect().recovery.restoreAttempts,3,'older pulse receipt cannot refund exhausted attempts');
       assert.equal(creates(),0);
      }finally{f.invoke=invoke;release?.({available:false,id:0});}
      f.nativeAvailable=true;
     }
     await pulse(4001);await pulse(10000);
     if(name==='supervision-exhaustion'){assert.equal(creates(),3,'read-only supervision never refunds failed creation attempts');assert.equal(f.native,null);assert.equal(host.inspect().recovery.restoreAttempts,3);}
     else{assert.equal(creates(),1,'current enabled intent recovers without a manual toggle');assert(f.native);assert.equal(f.demand,1);}
    }
    }
   }else if(visibilityNames.includes(name)||scopedVisibilityNames.includes(name)){
    if(name==='visibility-stale-frame-after-wake'||name==='visibility-layout-lost'){
     f.settings.rtss.monitorOutput=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'desktop',ymcc:{visibility:'game-focused'}});
    }
    if(name==='visibility-layout-lost'){
     f.policyGame={pid:416,processCreated:'134416273872212414'};
     f.policyGameCurrent=true;
    }
    await start();assert(f.native);const first=f.native;
    const statuses=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.status').length;
    const pulse=async ms=>{await advance(ms);const nonce=host.inspect().clock.nonce;assert(nonce,'existing HUD clock remains owned');f.emit('monitor.hudPulse',{nonce,snapshot:f.snapshot});await flush(96)};
    const base=statuses(),reads=f.reads;
    if(name==='visibility-terminal'){
     f.nativeFaults=3;await pulse(10000);assert.equal(statuses(),base+1);await pulse(10000);await pulse(10000);
     assert.equal(statuses(),base+1,'native terminal failure must also stop visibility probing');assert.equal(creates(),1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
    }else if(name==='visibility-frame-power-readback'){
     const invoke=f.invoke;
     const readsBefore=f.calls.slice(callStart).filter(([command])=>command==='power.lifecycle').length;
     const stale=f.power;
     const successor={...stale,suspendSerial:2,publicationRevision:3,observedNotificationSequence:3};
     const refused=[];
     let finishRead;
     const readGate=new Promise(resolve=>{finishRead=resolve;});
     f.power=successor; // Native committed Ready. Its notification is missing.
     f.invoke=(command,args,options)=>{
      if(command==='desktopHud.frame'&&args.powerScope[1]===stale.suspendSerial){
       refused.push(args.frame.seq);
       return Promise.resolve('power-changed');
      }
      if(command==='power.lifecycle'){
       f.calls.push([command,args]);
       return readGate;
      }
      return invoke(command,args,options);
     };
     try{
      await pulse(1000);
      assert.equal(refused.length,1);
      assert.equal(f.calls.slice(callStart).filter(([command])=>command==='power.lifecycle').length,readsBefore+1,
       'Native refusal must wake the shared power read without a lifecycle notification');
      await pulse(1000);
      assert.equal(refused.length,2);
      finishRead(successor);await flush(96);
      await pulse(1000);
      const calls=f.calls.slice(callStart);
      assert.equal(calls.filter(([command])=>command==='power.lifecycle').length,readsBefore+1);
      assert(calls.some(([command,args])=>command==='desktopHud.frame'&&args.powerScope[1]===2&&args.powerScope[2]===3));
      assert.equal(creates(),1);
      assert.deepEqual(f.native,first);
      assert.equal(calls.filter(([command])=>command==='desktopHud.close').length,0);
     }finally{finishRead(successor);f.invoke=invoke;}
    }else if(name==='visibility-frame-power-refusal-after-recovery'){
     const invoke=f.invoke;
     const calls=()=>f.calls.slice(callStart);
     const powerReads=()=>calls().filter(([command])=>command==='power.lifecycle').length;
     const initialReads=powerReads();
     let rejectNext=true;
     f.invoke=(command,args,options)=>{
      if(command==='desktopHud.frame'&&(rejectNext||args.powerScope[1]!==f.power.suspendSerial)){
       rejectNext=false;
       return Promise.resolve('power-changed');
      }
      return invoke(command,args,options);
     };
     try{
      // Native held admission briefly, then a read already sees the same Ready.
      await pulse(1000);
      assert.equal(powerReads(),initialReads+1);
      await pulse(1000);
      assert(calls().filter(([command])=>command==='desktopHud.frame').length>=2);
      assert.equal(powerReads(),initialReads+1,'accepted current frames require no shared read');
      f.power={...f.power,suspendSerial:2,publicationRevision:3,observedNotificationSequence:3};
      await pulse(1000);
      assert.equal(powerReads(),initialReads+2,'a later refusal after successful frames must request another shared read');
      await pulse(1000);
      assert(calls().some(([command,args])=>command==='desktopHud.frame'&&args.powerScope[1]===2));
      assert.equal(powerReads(),initialReads+2);
      assert.equal(creates(),1);
      assert.deepEqual(f.native,first);
      assert.equal(calls().filter(([command])=>command==='desktopHud.close').length,0);
     }finally{f.invoke=invoke;}
    }else if(name==='visibility-stale-frame-after-wake'){
     const invoke=f.invoke;let release;
     const oldNonce=host.inspect().clock.nonce;assert(oldNonce);
     const frames=[],framePower=[];
     f.invoke=(command,...args)=>{
      if(command==='desktopHud.frame'){
       frames.push(args[0].frame.seq);
       framePower.push(args[0].powerScope);
       if(!release)return new Promise(resolve=>{release=resolve});
      }
      return invoke(command,...args);
     };
     try{
      await pulse(1000);assert(release,'an old-scope frame must be in flight');
      const next={...f.power,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2};
      f.power={...next,phase:'suspended',hardwareWritesAllowed:false};f.emit('power.lifecycleChanged',f.power);await flush(24);
      assert.equal(host.inspect().clock.nonce,null,'suspend must retire the old clock');
      await advance(1000);f.emit('monitor.hudPulse',{nonce:oldNonce,snapshot:f.snapshot});await flush(48);
      assert.equal(frames.length,1,'the retired clock cannot start a frame while admission is closed');
      f.power={...next,publicationRevision:3,observedNotificationSequence:3};f.emit('power.lifecycleChanged',f.power);await flush(48);
      await pulse(1000);
      assert.equal(frames.length,2,'current frames must continue before the old reply');
      assert(frames[1]>frames[0]);
      assert.deepEqual(framePower,[[f.power.generation,1,1],[f.power.generation,2,3]],'each frame retains the scope captured at submission');
      assert.equal(host.inspect().desktop.owned?.actualVisible,true);
      f.emit('desktopHud.prepared',{...first,seq:frames[0],visibilityRevision:1,armed:true,visible:false});
      await flush();
      assert.equal(host.inspect().desktop.owned?.actualVisible,true,'a prepared receipt from the old scope cannot hide the current HUD');
      f.emit('desktopHud.prepared',{...first,seq:frames[1],visibilityRevision:2,armed:true,visible:false});
      await flush();
      assert.equal(host.inspect().desktop.owned?.actualVisible,false,'current prepared receipt can still hide the HUD');
      f.emit('desktopHud.visibility',{...first,seq:frames[0],visibilityRevision:3,armed:true,visible:true});
      await flush();
      assert.equal(host.inspect().desktop.owned?.actualVisible,false,'old visibility receipt cannot re-show the current HUD');
      f.emit('desktopHud.painted',{...first,seq:frames[0],visibilityRevision:3,armed:true,visible:true});
      await flush();
      assert.equal(host.inspect().desktop.owned?.actualVisible,false,'old painted receipt cannot re-show the current HUD');
      f.emit('desktopHud.visibility',{...first,seq:frames[1],visibilityRevision:4,armed:true,visible:true});
      await flush();
      assert.equal(host.inspect().desktop.owned?.actualVisible,true,'current visibility receipt still re-shows the HUD');
      release(false);await flush(80);
      assert.deepEqual(f.native,first,'the stale rejection must not close the surviving HUD');
      assert.equal(creates(),1);assert.equal(f.demand,1);
      assert.equal(f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close').length,0);
     }finally{release?.(false);f.invoke=invoke;}
    }else if(name==='visibility-post-failure'||name==='visibility-post-closed-first'){
     const invoke=f.invoke,closedFirst=name==='visibility-post-closed-first';
     let rejected=0;
     f.invoke=(cmd,args,options)=>{
      if(cmd==='desktopHud.frame'&&args.hudId===first.id){
       f.calls.push([cmd,args]);++rejected;++f.nativeFaults;
       if(closedFirst){
        f.native=null;
        f.emit('desktopHud.closed',{...first,reason:'renderer-frame-post-failed'});
       }
       return Promise.resolve(false);
      }
      return invoke(cmd,args,options);
     };
     try{
      await pulse(1000);
      assert.equal(rejected,1);
      assert.equal(creates(),2,'a failed delivery must replace the renderer once');
      assert(f.native&&f.native.id!==first.id&&host.inspect().desktop.owned.painted);
      const replacement=f.native;
      f.emit('desktopHud.closed',{...first,reason:'renderer-frame-post-failed'});
      await pulse(1000);
      assert.equal(f.native,replacement);assert.equal(creates(),2);assert.equal(f.demand,1);
      assert.equal(f.nativeFaults,1);
      const closed=f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close');
      assert.equal(closed.length,closedFirst?0:1);
      if(!closedFirst)assert.equal(closed[0][1].closeTriggerV1,'frame-rejected');
     }finally{f.invoke=invoke;}
    }else if(name==='visibility-layout-lost'){
     // Both viewport requests disappeared. The existing slow health check
     // must still reach an owned, armed but unmeasured window.
     const invoke=f.invoke;
     f.invoke=(cmd,args,options)=>{
      if(cmd==='desktopHud.frame'&&args.hudId===first.id){
       f.calls.push([cmd,args]);return Promise.resolve(true); // no painted event without layout
      }
      return invoke(cmd,args,options);
     };
     try{
      f.visibilityStatus={layoutReady:false,armed:true,visible:false,presentationAllowed:false,reason:'waiting-game-focus'};
      await pulse(10000);await pulse(10000);
      assert.equal(creates(),1,'the background game is intentionally hidden');
      f.visibilityStatus={layoutReady:false,armed:true,visible:false,presentationAllowed:true};
      await pulse(10000);assert.equal(creates(),1);
      await pulse(10000);assert.equal(creates(),2);
      f.visibilityStatus=undefined;
      await pulse(10000);
      assert(f.native&&f.native.id!==first.id&&host.inspect().desktop.owned.painted);
      assert.equal(creates(),2);assert.equal(f.demand,1);
      assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
      const latest=f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.frame').at(-1)[1];
      assert.equal(latest.hudId,f.native.id);
      assert.deepEqual(latest.frame.policyGame,f.policyGame);
     }finally{f.invoke=invoke;f.policyGame=null;f.policyGameCurrent=false;}
    }else if(name==='visibility-frame-rejection'){
     // Production native frame() rejects a vanished descriptor. A successful
     // close(id, nonce) when already absent sends no second closed event.
     f.rejectMissingFrames=true;f.native=null;await pulse(1000);
     assert.equal(creates(),2,'confirmed disappearance without a closed event must retire the successful host key');assert.equal(f.demand,1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
    }else if(name==='visibility-frame-reply-before-suspend-notice'||name==='visibility-frame-error-before-suspend-notice'){
     const invoke=f.invoke;
     let complete;
     f.invoke=(command,args,options)=>{
      if(command==='desktopHud.frame'&&!complete){
       return new Promise((resolve,reject)=>{
        complete=()=>name==='visibility-frame-error-before-suspend-notice'?reject(Error('late frame transport error')):resolve(false);
       });
      }
      return invoke(command,args,options);
     };
     try{
      const powerReads=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='power.lifecycle').length;
      await pulse(1000);assert(complete,'frame must already be in flight');
      const readsBeforeFailure=powerReads(),retiredPulseNonce=host.inspect().clock.nonce;
      f.power={...f.power,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2};
      complete();await flush(96);
      assert.equal(powerReads(),readsBeforeFailure+1,'old frame failure requires one shared power readback, not a polling loop');
      assert.equal(f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close').length,0,'an old frame failure must not close the HUD after Native suspends');
      assert.deepEqual(f.native,first);
      assert.equal(host.inspect().recovery.powerHeld,true,'shared readback must discover the missed suspend');
      assert.equal(creates(),1);
      assert.equal(host.inspect().clock.nonce,null,'the discovered suspend parks the HUD clock');for(let i=0;i<2;i++){await advance(1000);f.emit('monitor.hudPulse',{nonce:retiredPulseNonce,snapshot:f.snapshot});await flush(96);}
      assert.equal(powerReads(),readsBeforeFailure+1,'held pulses cannot restart the failed-frame power read');
      assert.equal(f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close').length,0,'held pulses cannot close the original HUD');
      f.power={...f.power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3};
      f.emit('power.lifecycleChanged',f.power);await flush(96);
      await pulse(1000);
      assert.equal(host.inspect().recovery.powerHeld,false);
      assert.deepEqual(f.native,first,'successor Ready continues on the original descriptor');
      assert.equal(creates(),1);
      assert.equal(f.demand,1);
     }finally{complete?.();f.invoke=invoke;}
    }else if(name==='visibility-clock-back'){
     const counts=()=>['desktopHud.frame','monitor.hudPulse.ack','desktopHud.status'].map(command=>
       f.calls.slice(callStart).filter(([cmd])=>cmd===command).length);
     await pulse(10000);
     const before=counts();
     const delta=()=>counts().map((count,index)=>count-before[index]);
     currentNow-=60000;
     await pulse(1000);
     assert.deepEqual(delta(),[1,1,1],'clock rollback must not stall the display, its lease or supervision');
     await pulse(0);
     assert.deepEqual(delta(),[1,1,1],'repeated pulse must not double-send');
     await pulse(1000);
     assert.deepEqual(delta(),[2,2,1]);
     await pulse(9000);
     assert.deepEqual(delta(),[3,3,2],'normal cadence resumes after one correction');
     assert.equal(creates(),1);assert.deepEqual(f.native,first);assert.equal(timers.size,0);
    }else if(name==='visibility-cadence'){

     const powerReads=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='power.lifecycle').length;
     const healthyPowerReads=powerReads();
     await pulse(9999);assert.equal(statuses(),base);await pulse(1);assert.equal(statuses(),base+1);
     for(let i=0;i<9;i++)await pulse(1000);assert.equal(statuses(),base+1);await pulse(1000);assert.equal(statuses(),base+2);
     assert.equal(creates(),1);assert.equal(f.reads,reads,'visibility must not read sensors');assert.equal(timers.size,0,'no visibility timer');
     assert.equal(powerReads(),healthyPowerReads,'successful frames and healthy visibility add no power query');
    }else if(name==='visibility-missing'){
     f.native=null;await pulse(10000);assert.equal(creates(),1);await pulse(10000);
     assert.equal(creates(),2);assert(f.native&&f.native.id!==first.id);assert.equal(f.demand,1);
    }else if(name==='visibility-hidden'){
     f.visibilityStatus={visible:false};await pulse(10000);assert.equal(creates(),1);await pulse(10000);
     assert.equal(creates(),2);assert.equal(f.demand,1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,1);
     const repairCloses=f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close');
     assert.equal(repairCloses.length,1,'visibility repair closes only its original owned HUD');
     assert.equal(repairCloses[0][1].hudId,first.id);
     assert.equal(repairCloses[0][1].nonce,first.nonce);
     assert.deepEqual(repairCloses[0][1].powerScope,[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence]);
     assert.equal(repairCloses[0][1].powerPublicationRevision,f.power.publicationRevision,'visibility repair carries its current power publication to native close');
    }else if(name==='visibility-restored-between-checks'||name==='visibility-stale-between-checks'){
     const restored=name==='visibility-restored-between-checks';
     const visible=visibilityRevision=>f.emit('desktopHud.visibility',{...first,seq:1,visibilityRevision,armed:true,visible:true});
     visible(2);
     f.visibilityStatus={visible:false};
     await pulse(10000);
     assert.equal(host.inspect().desktop.visibilityHealth.failures,1);
     visible(restored?3:1);
     await pulse(10000);
     assert.equal(creates(),restored?1:2,'separate visibility incidents must not combine');
     if(restored){
      assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
      await pulse(10000);
      assert.equal(creates(),2,'two subsequent failures still repair the window');
     }
    }else if(name==='visibility-restored-before-close'||name==='visibility-restored-last-check'){
     f.visibilityStatus={visible:false};
     await pulse(10000);
     const invoke=f.invoke;
     let delivered=false;
     f.invoke=(cmd,args,options)=>{
      if(cmd==='diagnostics.frontendTrace'&&args.message.includes('visibility-repair')){
       queueMicrotask(async()=>{
        if(name==='visibility-restored-last-check'){
         await Promise.resolve();
         await Promise.resolve();
         assert(!f.calls.slice(callStart).some(([command])=>command==='desktopHud.close'));
        }
        delivered=true;
        f.visibilityStatus=undefined;
        f.emit('desktopHud.visibility',{...first,seq:1,visibilityRevision:1,armed:true,visible:true});
       });
      }
      return invoke(cmd,args,options);
     };
     try{
      await pulse(10000);
      assert(delivered,'expected a repair decision');
      assert.equal(creates(),1,'late recovery must keep the original owner');
      assert.equal(host.inspect().desktop.visibilityHealth.repairs,0,'cancelled close spent repair budget');
      assert.equal(f.demand,1);
      assert(!f.calls.slice(callStart).some(([cmd])=>cmd==='desktopHud.close'));
     }finally{f.invoke=invoke;}
    }else if(name.endsWith('-during-confirm')){
     const paint=name.includes('paint');
     const restored=name==='visibility-restored-during-confirm'||name==='visibility-repaint-during-confirm';
     f.emit('desktopHud.visibility',{...first,seq:1,visibilityRevision:2,armed:true,visible:true});
     f.visibilityStatus={visible:false};
     await pulse(10000);
     const invoke=f.invoke;
     let release;
     f.invoke=(cmd,args,options)=>cmd==='power.lifecycle'&&!release?new Promise(resolve=>{release=resolve;}):invoke(cmd,args,options);
     try{
      await pulse(10000);
      assert(release,'repair must wait for power confirmation');
      if(restored)f.visibilityStatus=undefined;
      f.emit(paint?'desktopHud.painted':'desktopHud.visibility',{...first,seq:1,visibilityRevision:restored?3:paint?2:1,armed:true,visible:true});
      await flush(24);
      release(structuredClone(f.power));await flush(96);
      assert.equal(f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close').length,restored?0:1,'only a new visibility receipt may cancel repair');
      assert.equal(creates(),restored?1:2);
      assert.equal(host.inspect().desktop.visibilityHealth.repairs,restored?0:1);
      assert.equal(host.inspect().restoring,false,'repair must finish before the next scenario');
     }finally{f.invoke=invoke;}
    }else if(name==='visibility-repair-missed-suspend'){
     const powerReads=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='power.lifecycle').length;
     const before=powerReads();
     f.visibilityStatus={visible:false};await pulse(10000);
     assert.equal(powerReads(),before,'one mismatch needs no extra read');
     assert.equal(host.inspect().desktop.visibilityHealth.failures,1);
     f.power={...f.power,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2};
     await pulse(10000);
     assert.equal(f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close').length,0,'a missed suspend must keep the current HUD from being closed by visibility repair');
     assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
     assert.equal(powerReads(),before+1);
     assert.equal(creates(),1);
    }else if(name==='visibility-transient'){
     f.visibilityStatus={visible:false};await pulse(10000);f.visibilityStatus=undefined;await pulse(10000);await pulse(10000);
     assert.equal(creates(),1);assert.equal(host.inspect().desktop.visibilityHealth.failures,0);
    }else if(name==='visibility-policy-hold'){
     for(const reason of ['waiting-game','waiting-game-focus','radial-suspended']){f.visibilityStatus={visible:false,presentationAllowed:false,reason};await pulse(10000);await pulse(10000);}
     assert.equal(creates(),1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
    }else if(name==='visibility-sleep'){
     const retiredNonce=host.inspect().clock.nonce;assert(retiredNonce);
     f.power={...f.power,phase:'resuming',hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2};f.emit('power.lifecycleChanged',f.power);await flush(48);
     const held=statuses();f.visibilityStatus={visible:false};
     assert.equal(host.inspect().clock.nonce,null,'sleep parks the transport');
     for(let i=0;i<2;i++){await advance(10000);f.emit('monitor.hudPulse',{nonce:retiredNonce,snapshot:f.snapshot});await flush(96);}
     assert.equal(statuses(),held,'shared sleep denies visibility probes');assert.equal(creates(),1);
    }else if(name==='visibility-late-off'){
     f.native=null;await pulse(10000);let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=1;
     await pulse(10000);assert.equal(host.inspect().desktop.visibilityHealth.checking,true);
     const disabled=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:false});await m.saveMonitorOutputPreferences(disabled);
     const result=await m.monitorOutputCoordinator.apply(disabled);assert(result.ok);release();await flush(96);
     assert.equal(f.native,null);assert.equal(creates(),1);assert.equal(f.demand,0);
    }else if(name==='visibility-late-after-wake'){
     const invoke=f.invoke;
     const oldNonce=host.inspect().clock.nonce;
     let release,signal;
     f.invoke=(cmd,args,options)=>{
      if(cmd==='desktopHud.status'&&!release){signal=options?.signal;return new Promise(resolve=>{release=resolve});}
      return invoke(cmd,args,options);
     };
     const publish=async patch=>{f.power={...f.power,...patch};f.emit('power.lifecycleChanged',f.power);await flush(96);};
     try{
      await pulse(10000);
      assert(release);
      assert(host.inspect().desktop.visibilityHealth.checking);
      await publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2});
      assert.equal(host.inspect().clock.nonce,null);
      assert(signal?.aborted,'suspend cancels the old status transport');
      await publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3});
      assert.notEqual(host.inspect().clock.nonce,oldNonce);
      const readsBefore=statuses();
      await pulse(0);
      assert(statuses()>readsBefore,'new Ready performs the visibility check before the old reply');
      release({available:false,id:0,recoveryBlocked:true});await flush(96);
      assert.equal(host.inspect().desktop.recoveryBlocked,false,'terminal status from a retired scope cannot block the HUD');
      assert.equal(creates(),1);
      assert.deepEqual(f.native,first);
      assert.equal(f.demand,1);
     }finally{f.invoke=invoke;release?.({available:false,id:0});}
    }else if(name==='visibility-late-stop'){
     const nonce=host.inspect().clock.nonce;f.visibilityStatus={visible:false};await pulse(10000);
     let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=1;
     try{
      await pulse(10000);assert.equal(host.inspect().desktop.visibilityHealth.checking,true);assert.deepEqual(f.native,first);
      host.stop();await flush(48);
      assert.equal(f.native,null,'stop closes the live owned HUD without waiting for a visibility reply');assert.equal(f.demand,0);assert.equal(host.inspect().clock.users,0);
      release();f.emit('monitor.hudPulse',{nonce,snapshot:null,expired:true});await flush(96);
      assert.equal(creates(),1,'a late visibility reply or expired pulse must not recreate after stop');assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(timers.size,0);
     }finally{release();}
    }else if(name==='visibility-budget'){
     for(let i=0;i<3;i++){f.native=null;await pulse(10000);await pulse(10000);assert.equal(creates(),i+2);}
     const count=statuses();f.native=null;await pulse(10000);await pulse(10000);
     assert.equal(creates(),4);assert.equal(statuses(),count+2,'exhaustion keeps the same slow read-only check, never repeated creation');assert.equal(host.inspect().desktop.visibilityHealth.repairs,3);
    }else if(name==='visibility-healthy-reset'){
     for(let i=0;i<4;i++){f.native=null;await pulse(10000);await pulse(10000);assert.equal(creates(),i+2);await pulse(10000);assert.equal(host.inspect().desktop.visibilityHealth.repairs,0,'confirmed healthy visibility ends an incident, not the native renderer budget');}
    }else if(name==='visibility-status-failure'){
     f.statusFailures=2;await pulse(10000);await pulse(10000);assert.equal(creates(),1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
    }else if(name==='visibility-foreign'){
     f.visibilityStatus={id:first.id+99,nonce:'foreign-descriptor-token',visible:false};await pulse(10000);await pulse(10000);
     assert.equal(creates(),1);assert(f.native);assert.equal(f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close').length,0);
    }
   }else if(name==='power-scope-inflight'||name==='power-scope-readmission'||name==='power-scope-stop'){

    const reentrant=name==='power-scope-readmission';
    const publish=patch=>{f.power={...f.power,...patch};f.emit('power.lifecycleChanged',f.power);};
    const offPeer=reentrant?m.onSharedPowerLifecycle(state=>{
     if(state.publicationRevision===2&&!state.hardwareWritesAllowed)publish({publicationRevision:3,hardwareWritesAllowed:true});
    }):()=>{};
    let release;f.powerScopeGate=new Promise(resolve=>{release=resolve});f.powerScopeHold=true;f.powerScopeEntered=false;
    try{
     await start();assert(f.powerScopeEntered,'hold occurs inside actual recovery apply');assert.equal(powerScopeCurrents.length,1);const oldCurrent=powerScopeCurrents[0];
     assert.equal(await oldCurrent(),true);const charged=host.inspect().recovery.restoreAttempts;assert.equal(charged,1);
     if(name==='power-scope-stop')host.stop();
     const before=m.getSharedPowerLifecycle();
     publish(reentrant?{publicationRevision:2,hardwareWritesAllowed:false}:{publicationRevision:2,observedNotificationSequence:2});await flush(24);
     if(reentrant){const after=m.getSharedPowerLifecycle();assert.equal(after.publicationRevision,3);assert.equal(after.admissionRevision,before.admissionRevision+1);assert.equal(after.observedNotificationSequence,before.observedNotificationSequence);}
     const oldStillCurrent=await oldCurrent();scopeObservations.push({stage:'new-ready-scope-before-old-return',oldStillCurrent,chargedBefore:charged,chargedAfter:host.inspect().recovery.restoreAttempts});
     assert.equal(oldStillCurrent,false,'same-generation notification retires the actual old HUD request');assert.equal(host.inspect().recovery.restoreAttempts,charged,'scope retirement cannot refund an existing attempt');
     release();release=null;await flush(96);
     if(name==='power-scope-stop'){assert.equal(creates(),0);assert.equal(f.native,null);assert.equal(f.demand,0);}
     else{const due=host.inspect().recovery.retryAt;assert.equal(due,currentNow+1000,'original obsolete-attempt settlement keeps its existing first retry delay');await advance(due-currentNow);assert.equal(creates(),1);assert(f.native);assert(powerScopeCurrents.length>=2);assert.equal(await powerScopeCurrents.at(-1)(),true);assert.equal(f.demand,1);}
    }finally{offPeer();release?.();f.powerScopeHold=false;await flush(48);}
   }else if(name==='power-scope-rtss-retirement'||name==='power-scope-rtss-retirement-second-hold'||name==='power-scope-rtss-retirement-new-publication'||name==='power-scope-rtss-retirement-active-publication'){
    // A saved legacy template now belongs to the desktop. Even a live,
    // unrelated RTSS OSD must survive every suspend/publication sequence.
    await start();
    const originalOsd=f.osd;
    f.osd=true;
    const loads=f.rtssLoads.length,starts=f.backendStarts;
    const publish=async patch=>{f.power={...f.power,...patch};f.emit('power.lifecycleChanged',f.power);await flush(96);};
    const checkIndependent=()=>{
     assert.equal(f.osd,true);assert.equal(f.rtssLoads.length,loads);assert.equal(f.backendStarts,starts);
     assert(!f.calls.slice(callStart).some(([cmd])=>cmd==='fixture.rtssHideOnly'));
    };
    try{
     const selected=m.normalizeMonitorOutput({enabled:true,output:'rtss'});
     await m.saveMonitorOutputPreferences(selected);
     const permit=m.captureSharedPowerPublicationPermit();assert(permit);
     assert((await m.monitorOutputCoordinator.applyScoped(selected,permit,()=>true)).ok);
     await flush(96);assertClassicFrame();checkIndependent();
     const visible=f.native,created=creates();
     await publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:2,observedNotificationSequence:2});
     checkIndependent();
     if(name.endsWith('-active-publication'))await publish({publicationRevision:3});
     await publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:4,observedNotificationSequence:3});
     if(name.endsWith('-new-publication'))await publish({publicationRevision:5});
     if(name.endsWith('-second-hold')){
      await publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:3,publicationRevision:5,observedNotificationSequence:4});
      checkIndependent();
      await publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:6,observedNotificationSequence:5});
     }
     await publish({publicationRevision:7});
     checkIndependent();assertClassicFrame();
     assert.deepEqual(f.native,visible);assert.equal(creates(),created);
    }finally{f.osd=originalOsd;}
   }else if(name==='power-scope-native-notice-late'){
    const invoke=f.invoke;
    const original=m.getSharedPowerLifecycle;
    let denied=0;
    f.invoke=async(cmd,args,options)=>{
     if(cmd!=='desktopHud.create')return invoke(cmd,args,options);
     if(denied){
      assert.deepEqual(args.powerScope,[1,1,1]);
      assert.equal(args.powerPublicationRevision,f.power.publicationRevision);
      scopeObservations.push({stage:'fresh-create-admitted',wireRevision:args.powerPublicationRevision,nativeRevision:f.power.publicationRevision});
      return invoke(cmd,args,options);
     }
     const oldRevision=f.power.publicationRevision;
     f.power={...f.power,publicationRevision:oldRevision+1};
     assert.equal(original()?.publicationRevision,oldRevision,'Native updates before the renderer notification');
     assert.deepEqual(args.powerScope,[1,1,1]);
     assert.equal(args.powerPublicationRevision,oldRevision);
     assert.notEqual(args.powerPublicationRevision,f.power.publicationRevision);
     scopeObservations.push({stage:'native-create-refused',wireRevision:args.powerPublicationRevision,nativeRevision:f.power.publicationRevision});
     f.calls.push([cmd,args]);
     ++denied;
     throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
    };
    try{
     await start();
     assert.equal(denied,1);assert.equal(creates(),1);assert.equal(f.native,null);assert.equal(f.demand,0);
     const due=host.inspect().recovery.retryAt;
     assert.equal(due,currentNow+1000);
     f.emit('power.lifecycleChanged',f.power);await flush(48);
     assert.equal(original()?.publicationRevision,f.power.publicationRevision);
     assert.equal(creates(),1);
     await advance(due-currentNow);
     assert.equal(creates(),2);assert(f.native);assert.equal(f.demand,1);
    }finally{f.invoke=invoke;}
   }else if(name==='power-scope-retry-deadline'){
    f.createFailures=1;await start();const oldRetryAt=host.inspect().recovery.retryAt,charged=host.inspect().recovery.restoreAttempts;assert.equal(creates(),1);assert.equal(charged,1);assert.equal(oldRetryAt,currentNow+1000);
    f.power={...f.power,publicationRevision:2,observedNotificationSequence:2};f.emit('power.lifecycleChanged',f.power);await flush(48);
    scopeObservations.push({stage:'same-generation-existing-delay',oldRetryAt,newRetryAt:host.inspect().recovery.retryAt,chargedBefore:charged,chargedAfter:host.inspect().recovery.restoreAttempts});
    assert.equal(host.inspect().recovery.retryAt,oldRetryAt,'same Ready scope advance retains the original retry deadline');assert.equal(host.inspect().recovery.restoreAttempts,charged);assert.equal(creates(),1);
    await advance(999);assert.equal(creates(),1);await advance(1);assert.equal(creates(),2);assert(f.native);assert.equal(timers.size,0);
   }else if(name==='power-scope-reentrant-ready-retry'){
    const invoke=f.invoke;let release,held=false,readyDuringAbort=0;
    const oldStatus=new Promise(resolve=>{release=resolve;});
    const publish=(phase,writes,sequence)=>{
     f.power={...f.power,phase,hardwareWritesAllowed:writes,publicationRevision:sequence,observedNotificationSequence:sequence};
     f.emit('power.lifecycleChanged',f.power);
    };
    f.invoke=async(cmd,args,options)=>{
     if(cmd==='desktopHud.status'&&options?.signal&&!held){
      held=true;options.signal.addEventListener('abort',()=>{++readyDuringAbort;publish('ready',true,3);},{once:true});
      await oldStatus;
     }
     return invoke(cmd,args,options);
    };
    try{
     f.createFailures=1;await start();assert(held);assert.equal(creates(),1);
     const due=host.inspect().recovery.retryAt;assert.equal(due,currentNow+1000);
     await advance(100);publish('resuming',false,2);await flush(48);
     assert.equal(readyDuringAbort,1);assert.equal(host.inspect().recovery.powerHeld,false);
     assert.equal(host.inspect().recovery.retryAt,due,'same-scope Ready keeps the original due time');
     await advance(due-currentNow-1);assert.equal(creates(),1);
     await advance(1);assert.equal(creates(),2,'the outer hold must not remove the current Ready retry');
     assert(f.native);assert.equal(f.demand,1);
     release();await flush(48);assert.equal(creates(),2,'the retired read cannot reopen the HUD');
    }finally{release();f.invoke=invoke;await flush(48);}
   }else if(name==='power-scope-held-settings-deadline'||name==='power-scope-held-settings-clock-back'||name==='power-scope-resume-settings-clock-back'){
    f.settingsReadFailures=1;await start();const due=host.inspect().recovery.retryAt;
    assert.equal(due,currentNow+1000);assert.equal(f.settingsReads,1);
    const publish=(phase,writes,sequence)=>{f.power={...f.power,phase,hardwareWritesAllowed:writes,publicationRevision:sequence,observedNotificationSequence:sequence};f.emit('power.lifecycleChanged',f.power);};
    await advance(100);publish('resuming',false,2);await flush(48);
    assert.equal(timers.size,0,'a closed power gate owns no retry timer');assert.equal(host.inspect().clock.users,0);
    if(name==='power-scope-resume-settings-clock-back')currentNow-=60000;
    await advance(100);publish('ready',true,3);await flush(48);
    assert.equal(f.settingsReads,1,'same sleep boundary must not spend the next read before its original deadline');
    if(name==='power-scope-resume-settings-clock-back'){
     await advance(1000);
    }else{
     assert.equal(host.inspect().recovery.retryAt,due);
     await advance(due-currentNow-1);assert.equal(f.settingsReads,1);
     if(name==='power-scope-held-settings-clock-back'){
      // Browser timers elapse independently of an OS wall-clock correction.
      const [id,alarm]=[...timers].find(([,timer])=>timer.at===due);
      currentNow+=1-60000;timers.delete(id);alarm.fn();await flush(48);
     }else await advance(1);
    }
    assert.equal(f.settingsReads,2,'a wall-clock correction must not strand the retry');
    assert.equal(creates(),1);assert(f.native);assert.equal(timers.size,0);
   }else if(name==='power-scope-exhausted'){
    f.createFailures=99;await start();await advance(1000);await advance(3000);assert.equal(creates(),3);assert.equal(host.inspect().recovery.restoreAttempts,3);
    for(const value of [{phase:'ready',hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:2},{phase:'resuming',hardwareWritesAllowed:false,publicationRevision:3,observedNotificationSequence:3},{phase:'ready',hardwareWritesAllowed:true,publicationRevision:4,observedNotificationSequence:4}]){f.power={...f.power,...value};f.emit('power.lifecycleChanged',f.power);await flush(48);}
    await advance(60000);scopeObservations.push({stage:'same-generation-no-refund',creates:creates(),charged:host.inspect().recovery.restoreAttempts});assert.equal(creates(),3);assert.equal(host.inspect().recovery.restoreAttempts,3);assert.equal(timers.size,0);assert.equal(f.native,null);
   }else if(name==='power-scope-completed-carrier'){
    await start();assert(f.native);const carrier={...f.native},priorApplies=powerScopeCurrents.length,oldCurrent=powerScopeCurrents.at(-1);assert.equal(await oldCurrent(),true);
    f.power={...f.power,publicationRevision:2,observedNotificationSequence:2};f.emit('power.lifecycleChanged',f.power);await flush(96);
    scopeObservations.push({stage:'retained-carrier-new-scope',oldCurrent:await oldCurrent(),priorApplies,newApplies:powerScopeCurrents.length,creates:creates()});
    assert.equal(await oldCurrent(),false);assert.equal(powerScopeCurrents.length,priorApplies,'completed painted carrier needs no new apply');assert.deepEqual(f.native,carrier);assert.equal(creates(),1);assert.equal(f.demand,1);
    const applies=powerScopeCurrents.length,calls=f.calls.length;for(let i=3;i<1003;i++){f.power={...f.power,publicationRevision:i};f.emit('power.lifecycleChanged',f.power);}await flush(48);
    assert.equal(powerScopeCurrents.length,applies,'publication-only observations do not reapply HUD');assert.equal(f.calls.length,calls,JSON.stringify([...new Set(f.calls.slice(calls).map(([cmd])=>cmd))]));assert.equal(creates(),1);
   }else if(name==='read-retry'){
    f.settingsReadFailures=1;await start();assert.equal(f.settingsReads,1);assert.equal(f.native,null);
    const retryAt=host.inspect().recovery.retryAt;
    f.power={...f.power,publicationRevision:2,observedNotificationSequence:2};f.emit('power.lifecycleChanged',f.power);await flush(48);
    assert.equal(f.settingsReads,1,'same-boundary notification cannot bypass the settings retry deadline');
    assert.equal(host.inspect().recovery.retryAt,retryAt);assert.equal(f.native,null);
    await advance(999);assert.equal(f.settingsReads,1);
    await advance(1);assert.equal(f.settingsReads,2);assert(f.native);assert.equal(f.demand,1);assert.equal(timers.size,0);
    // A failed backup commit must not arm the HUD or its alerts from the fallback.
    host.stop();await flush(48);host=null;
    const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
    const code=await compileSettingsConsumer(root);
    const backup=await createSettingsFixture(code).repo.loadSettings({requireReady:true});
    backup.rtss.monitorOutput=structuredClone(f.settings.rtss.monitorOutput);
    const store=createSettingsFixture(code,'{broken',backup);
    store.state.writeFailure=true;
    const priorCreates=creates(),priorReads=f.settingsReads;
    f.sectionReader=store.repo.readSettingsSection;
    try{
     await start();
     assert.equal(store.repo.getSettingsRecoveryState().reason,'write-failed');
     assert.equal(store.state.writes.length,0);
     assert.equal(creates(),priorCreates,'uncommitted backup started the HUD');
     assert.equal(f.demand,0);
     assert.equal(host.inspect().recovery.settingsPending,true);
     store.state.writeFailure=false;
     await advance(999);assert.equal(f.settingsReads,priorReads+1);
     await advance(1);await flush(128);
     assert.equal(f.settingsReads,priorReads+2);
     assert.equal(store.state.writes.length,1);
     assert.equal(creates(),priorCreates+1);
     assert.equal(f.demand,1);
    }finally{delete f.sectionReader;}
   }else if(name==='create-retry'){
    f.createFailures=1;await start();assert.equal(creates(),1);assert.equal(f.native,null);
    for(let i=0;i<1000;i++)f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(48);
    assert.equal(creates(),1);await advance(1000);assert.equal(creates(),2);assert(f.native);assert.equal(timers.size,0);
   }else if(name==='unavailable-retry'){
    f.nativeAvailable=false;await start();assert.equal(creates(),0);assert.equal(f.demand,0);
    f.nativeAvailable=true;await advance(1000);assert.equal(creates(),1);assert(f.native);
   }else if(bootReceiptNames.includes(name)){
    const boot='windows-volatile-v2|{16605190-1234-4000-8000-222222222222}', mode='xbox-steam', optional=f.settings;
    const desired=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'desktop'});
    f.settings={rtss:{monitorOutput:{...desired,enabled:false}},input:{revision:2,startupObservedBoot:boot},extensions:{
     bootModes:{schema:1,revision:5,boot:mode,bootEnabled:true,current:mode},bootModesAppliedBoot:boot,bootModesClaimWriteId:'fixture-claim',
     bootModesStartupResult:{schema:1,boot,mode,sourceRevision:4,revision:4,status:'partial',applied:[],pending:['claim'],skipped:[]},
    }};
    let release;
    try{
     f.nativeAvailable=false;await start();
     const write={origin:'boot-mode',bootContext:structuredClone({input:f.settings.input,extensions:f.settings.extensions})};
     await m.saveMonitorOutputPreferences(desired,write);
     const initial=await m.monitorOutputCoordinator.apply(desired,write);await flush(48);
     assert(!initial.ok);assert.equal(creates(),0);assert(host.inspect().recovery.retryAt,'the existing recovery must be pending');
     f.settings.extensions.bootModesActiveBoot=boot;
     f.settings.extensions.bootModesStartupResult={...f.settings.extensions.bootModesStartupResult,revision:5,
      pending:['monitor'],modules:{monitor:{state:'waiting',requested:structuredClone(desired)}}};
     if(name==='boot-receipt-replaced')f.settings.extensions.bootModesClaimWriteId='replacement-claim';
     if(name==='boot-monitor-replaced')f.settings.rtss.monitorOutput={...desired,enabled:false};
     if(name==='boot-receipt-inflight-replaced'){
      f.powerScopeGate=new Promise(resolve=>{release=resolve;});f.powerScopeHold=true;f.powerScopeEntered=false;
     }
     f.bootReadPermits=[];
     if(name==='boot-receipt-read-retired'){
      f.bootReadHook=()=>new Promise(resolve=>{release=resolve;});
     }
     const originalPower=f.power;
     f.nativeAvailable=true;await advance(1000);
     assert(f.bootReadPermits.length>0);
     assert(f.bootReadPermits.every(permit=>permit?.powerPublicationRevision===originalPower.publicationRevision));
     assert.deepEqual(f.bootReadPermits[0].powerScope,[originalPower.generation,originalPower.suspendSerial,originalPower.observedNotificationSequence]);
     if(name==='boot-receipt-read-retired'){
      assert.equal(typeof release,'function');
      f.power={...originalPower,phase:'suspending',hardwareWritesAllowed:false,publicationRevision:originalPower.publicationRevision+1};
      f.emit('power.lifecycleChanged',f.power);
      f.bootReadHook=undefined;release();await flush(48);
     }
     if(name==='boot-receipt-inflight-replaced'){
      assert(f.powerScopeEntered,'the matching recovery must reach held carrier IO before replacement');
      f.settings.extensions.bootModesClaimWriteId='replacement-during-io';release();await flush(48);
     }
     if(name==='boot-receipt-saved'){
      assert.equal(creates(),1,'the matching HUD recovery was discarded after its own startup receipt was saved');assert(f.native);
     }else{
      assert.equal(creates(),0,'a retired boot monitor request reached the native carrier');assert.equal(f.native,null);
     }
    }finally{release?.();f.bootReadHook=undefined;f.bootReadPermits=undefined;f.powerScopeHold=false;await flush(48);f.settings=optional;}
   }else if(name==='exhaustion'){
    f.createFailures=99;await start();await advance(1000);await advance(3000);
    assert.equal(creates(),3);assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(timers.size,0);assert.equal(host.inspect().clock.users,1,'only the sensor-free supervision lease remains');assert.equal(host.inspect().recovery.visibilityLease,true);
    f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(48);
    const calls=f.calls.length;for(let i=0;i<1000;i++)f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(48);await advance(60000);
    assert.equal(creates(),3);assert.equal(f.calls.length,calls);assert.equal(f.reads,readsStart);
   }else if(name==='off-cancels'||name==='output-switch'){
    f.createFailures=1;await start();const next=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,...(name==='off-cancels'?{enabled:false}:{output:'rtss'})});
    await m.saveMonitorOutputPreferences(next);const result=await m.monitorOutputCoordinator.apply(next);await flush(48);assert(result.ok);
    await advance(30000);assert.equal(timers.size,0);
    if(name==='off-cancels'){assert.equal(creates(),1);assert.equal(f.native,null);assert.equal(f.demand,0);}
    else{assert.equal(creates(),2);assert.equal(result.applied,'ymcc');assertClassicFrame();}
   }else if(name==='read-race-off'||name==='read-race-on'){
    let release;f.settingsReadGate=new Promise(resolve=>{release=resolve});
    f.settings.rtss.monitorOutput.enabled=name==='read-race-off';host=m.startMonitorHudHost();const pending=host.ready();await flush(12);
    const next=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:name==='read-race-on'});
    await m.saveMonitorOutputPreferences(next);const result=await m.monitorOutputCoordinator.apply(next);await flush(24);
    if(name==='read-race-off')assert(result.ok);else assert(!result.ok&&result.phase==='preflight');
    release();await pending;await flush(48);assert.equal(f.settings.rtss.monitorOutput.enabled,next.enabled);
    assert.equal(!!f.native,next.enabled);assert.equal(creates(),next.enabled?1:0);assert.equal(timers.size,0);
   }else if(name==='sleep-retry'){
    f.createFailures=1;await start();f.power={...f.power,phase:'resuming',generation:2,hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2};
    f.emit('power.lifecycleChanged',f.power);await flush(24);await advance(10000);assert.equal(creates(),1);assert.equal(f.demand,0);assert.equal(timers.size,0);
    f.power={...f.power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:3};f.emit('power.lifecycleChanged',f.power);await flush(48);
    assert.equal(creates(),2);assert(f.native);assert.equal(timers.size,0);assert.equal(f.power.inputReady,false);
   }else if(name==='native-terminal'){
    await start();const old=f.native;f.native=null;f.nativeFaults=3;f.emit('desktopHud.closed',old);await flush(48);
    assert.equal(creates(),1);assert.equal(f.demand,0);assert.equal(timers.size,0);const calls=f.calls.length;await advance(60000);assert.equal(f.calls.length,calls);
   }else if(name==='stale-reconcile-off'){
    await start();const old=f.native;f.native=null;let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=2;
    f.emit('desktopHud.closed',old);await flush(12);assert.equal(f.statusHolds,0);
    const next=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:false});await m.saveMonitorOutputPreferences(next);
    const off=await m.monitorOutputCoordinator.apply(next);assert(off.ok);release();await flush(48);
    assert.equal(f.native,null);assert.equal(creates(),1);assert.equal(f.demand,0);assert.equal(timers.size,0);
   }else if(name==='healthy-cost'){
    await start();assert(f.native);const count=f.calls.length,reads=f.reads;
    assert.equal(timers.size,0);await advance(60000);assert.equal(f.calls.length,count);assert.equal(f.reads,reads);assert.equal(creates(),1);assert.equal(f.demand,1);
   }else if(name==='read-exhaustion'){
    f.power={...f.power,suspendSerial:7};
    f.settingsReadFailures=99;await start();await advance(1000);await advance(3000);assert.equal(f.settingsReads,3);assert.equal(f.native,null);assert.equal(timers.size,0);assert.equal(host.inspect().clock.users,0);
    const calls=f.calls.length;await advance(60000);assert.equal(f.calls.length,calls);assert.equal(f.settingsReads,3);
    const prior={...f.power,publicationRevision:2,observedNotificationSequence:2};
    f.settingsReadFailures=0;f.power=prior;f.emit('power.lifecycleChanged',prior);await flush(48);
    assert.equal(f.settingsReads,3,'same-boundary notification cannot rearm an exhausted read');assert.equal(creates(),0);
    f.power={...prior,phase:'suspending',hardwareWritesAllowed:false,suspendSerial:8,publicationRevision:3,observedNotificationSequence:3};
    f.emit('power.lifecycleChanged',f.power);await flush(48);
    f.emit('power.lifecycleChanged',{...prior,publicationRevision:4});await advance(60000);
    assert.equal(f.settingsReads,3,'hold or late prior Ready cannot rearm the read');assert.equal(creates(),0);assert.equal(timers.size,0);
    f.power={...prior,suspendSerial:8,publicationRevision:5,observedNotificationSequence:4};f.emit('power.lifecycleChanged',f.power);await flush(80);
    assert.equal(f.settingsReads,4,'confirmed new sleep boundary must rearm exhausted startup settings');
    assert.equal(creates(),1);assert(f.native);assert.equal(f.demand,1);assert.equal(timers.size,0);
   }else if(wakeSettingsNames.includes(name)){
    const publish=(phase,generation,serial,sequence)=>{
     f.power={...f.power,phase,generation,hardwareWritesAllowed:phase==='ready',suspendSerial:serial,publicationRevision:sequence,observedNotificationSequence:sequence};
     f.emit('power.lifecycleChanged',f.power);
    };
    const reads=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='power.lifecycle').length;
    f.power={...f.power,suspendSerial:7};f.settingsReadFailures=name==='settings-wake-stays-failed'?99:4;
    await start();assert.equal(f.settingsReads,1);
    publish('suspended',2,8,2);await flush(48);assert.equal(timers.size,0);
    publish('ready',2,8,3);await flush(48);assert.equal(f.settingsReads,2);
    await advance(1000);assert.equal(f.settingsReads,3);
    const invoke=f.invoke;let release;const checked=[],cpuReads=[],cpuChecks=[];
    const gate=new Promise(resolve=>{release=resolve});
    f.invoke=async(command,args,options)=>{
     if(command==='sys.info')cpuReads.push(options?.signal);
     if(command==='power.lifecycle'){
      const settingsReads=f.settingsReads, created=creates();
      const receipt=await invoke(command,args,options);
      // CPU metadata confirms sys.info with the same abort signal; it is not a HUD retry.
      const metadata=options?.signal&&cpuReads.includes(options.signal);
      (metadata?cpuChecks:checked).push({generation:receipt.generation,phase:receipt.phase,settingsReads,created});
      await gate;
      return receipt;
     }
     return invoke(command,args,options);
    };
    try{
     const before=reads();await advance(3000);
     assert.equal(f.settingsReads,4);assert.equal(creates(),0);
     assert.equal(reads(),before+1,'exhausted post-wake settings must ask the shared owner once');
     if(name==='settings-wake-off'||name==='settings-wake-output-switch'){
      await m.saveMonitorOutputPreferences(m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:name!=='settings-wake-off',output:name==='settings-wake-off'?'ymcc':'rtss'}));
     }else if(name==='settings-wake-stop')host.stop();
     else if(name==='settings-wake-new-hold')publish('suspended',3,9,4);
     release();await flush(48);
     if(name==='settings-wake-new-hold')assert.equal(f.settingsReads,4,'late Ready cannot continue settings under a new hold');
     else {await advance(3000);await advance(60000);}
     const restores=name==='settings-wake-confirm'||name==='settings-wake-output-switch';
     const continues=restores||name==='settings-wake-stays-failed';
     assert.equal(f.settingsReads,continues?5:4,'only the current settings intent may use the final read');
     assert.equal(creates(),restores?1:0);
     if(name==='settings-wake-output-switch')assertClassicFrame();
     const expectedChecks=[{generation:2,phase:'ready',settingsReads:4,created:0}];
     // A recovered carrier separately confirms its terminal receipt after creation.
     if(restores)expectedChecks.push({generation:2,phase:'ready',settingsReads:5,created:1});
     if(name==='settings-wake-new-hold')expectedChecks.push({generation:3,phase:'suspended',settingsReads:4,created:0});
     assert.deepEqual(checked,expectedChecks,'settings recovery and carrier confirmation must stay bounded and observe a new hold');
     const expectedCpu=name==='settings-wake-confirm'?[{generation:2,phase:'ready',settingsReads:5,created:1}]:[];
     assert.equal(cpuReads.length,expectedCpu.length);
     assert.deepEqual(cpuChecks,expectedCpu,'CPU name needs its own single matching publication check');
     if(name!=='settings-wake-new-hold')assert.equal(timers.size,0);
    }finally{release();f.invoke=invoke;await flush(48);}
   }else if(name.startsWith('settings-confirmed-')){
    f.power={...f.power,suspendSerial:7};f.settingsReadFailures=2;
    await start();await advance(1000);
    assert.equal(f.settingsReads,2);
    let fail;
    f.settingsReadGate=new Promise((_,reject)=>{fail=reject;});
    await advance(3000);
    assert.equal(f.settingsReads,3);assert.equal(creates(),0);
    const failedContinuation=name==='settings-confirmed-repeat-failure';
    const confirmedAfter=name==='settings-confirmed-after'||failedContinuation;
    if(confirmedAfter) {fail(Error('final read failed'));await flush(48);}
    const reads=f.calls.filter(([cmd])=>cmd==='power.lifecycle').length;
    f.emit('window.shown');await flush(48);
    assert.equal(f.calls.filter(([cmd])=>cmd==='power.lifecycle').length,reads+1);
    if(!confirmedAfter){
     assert.equal(f.settingsReads,3,'confirmation cannot overlap repository work');
     if(name==='settings-confirmed-hold'){
      f.power={...f.power,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:8,publicationRevision:2,observedNotificationSequence:2};
      f.emit('power.lifecycleChanged',f.power);
     }
     fail(Error('final read failed'));await flush(48);
    }
    if(failedContinuation)f.settingsReadFailures=1;
    await advance(3000);
    const expected=name==='settings-confirmed-hold'?3:4;
    assert.equal(f.settingsReads,expected,'a fresh Ready confirmation can continue only the current settings read');
    assert.equal(creates(),expected===4&&!failedContinuation?1:0);
    f.emit('window.focus');await flush(48);await advance(60000);
    assert.equal(f.settingsReads,expected,'same-scope confirmation must not replenish a consumed continuation');
    if(failedContinuation){
     // A failed continuation must not replenish the same scope's budget.
     assert.equal(creates(),0);
     f.power={...f.power,suspendSerial:8,publicationRevision:2,observedNotificationSequence:2};
     f.emit('power.lifecycleChanged',f.power);await flush(48);
     assert.equal(f.settingsReads,expected+1,'the next committed sleep boundary gets its own read');
     assert.equal(creates(),1);
    }
   }else if(settingsBoundaryNames.includes(name)){
    const suspended=name==='settings-boundary-suspend-on',notification=name==='settings-boundary-notification';
    f.power={...f.power,suspendSerial:7};
    f.settings.rtss.monitorOutput.enabled=!suspended;
    let release;f.settingsReadGate=new Promise(resolve=>{release=resolve});
    host=m.startMonitorHudHost();const pending=host.ready();
    try{
     await flush(24);assert.equal(f.settingsReads,1);
     if(suspended){
      f.power={...f.power,suspendSerial:8,phase:'suspending',hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2};
      f.emit('power.lifecycleChanged',f.power);await flush(24);
      assert.equal(creates(),0);
     }
     f.settings.rtss.monitorOutput.enabled=suspended;
     f.power={...f.power,suspendSerial:notification?7:8,phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3};
     f.emit('power.lifecycleChanged',f.power);await flush(48);
     assert.equal(f.settingsReads,1,'repository work still owns its settlement');
     assert.equal(creates(),0);
    }finally{release();await pending;await flush(80);}
    assert.equal(creates(),suspended?1:0,'only the current boundary preferences may create a HUD');
    if(notification){
     assert.equal(host.inspect().recovery.settingsAttempts,1,'notification-only advance cannot refund the retired attempt');
     await advance(999);assert.equal(f.settingsReads,1,'notification-only advance must keep the normal backoff');
     await advance(1);
    }
    assert.equal(f.settingsReads,2,'current Ready needs one fresh settings validation after settlement');
    assert.equal(!!f.native,suspended);assert.equal(f.demand,suspended?1:0);assert.equal(timers.size,0);
   }else if(name==='stop-pending'){
    let release;f.settingsReadGate=new Promise(resolve=>{release=resolve});host=m.startMonitorHudHost();const pending=host.ready();await flush(12);host.stop();await flush(24);release();await pending;await flush(48);
    assert.equal(creates(),0);assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(timers.size,0);
   }else if(name==='retry-native-pulse'){
    f.createFailures=1;await start();const nonce=host.inspect().clock.nonce;assert(nonce);
    currentNow+=1000;f.emit('monitor.hudPulse',{nonce,snapshot:null});await flush(48);
    assert.equal(creates(),2);assert(f.native);assert.equal(timers.size,0); // Browser timeouts never fired.
   }else if(name===steamPublicationName){
    f.steamPresence=true;await start();assert(f.native);
    f.extension.connected(peer);
    request({capable:true,game,shown:false,hiddenConfirmed:true,session:null,operation:0,reason:''});await flush(24);
    const preferred=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'steam-preferred'});
    const wire={powerScope:[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence],powerPublicationRevision:f.power.publicationRevision};
    const power={wire,current:()=>f.power.publicationRevision===wire.powerPublicationRevision};
    const from=f.calls.length;
    assert((await m.monitorOutputCoordinator.applyScoped(preferred,power,()=>true)).ok);
    const hud=()=>f.calls.slice(from).filter(([cmd,a])=>cmd==='deckySidebar.mirrorReply'&&a.message.type==='hud'&&a.message.show).map(([,a])=>a);
    assert(hud().length);
    assert.deepEqual(hud()[0].powerScope,wire.powerScope);
    assert.equal(hud()[0].powerPublicationRevision,wire.powerPublicationRevision);
    assert.equal(hud()[0].bootContext,undefined);
    assert.equal(host.inspect().carrier,'steam');
    const sent=hud().length,nonce=host.inspect().clock.nonce;assert(nonce);
    currentNow+=1001;f.emit('monitor.hudPulse',{nonce,snapshot:null});await flush(24);
    assert(hud().length>sent);
    assert(hud().slice(sent).every(a=>!Object.hasOwn(a,'powerPublicationRevision')));
   }else if(steamFallbackNames.includes(name)){
    const invoke=f.invoke,preferred=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'steam-preferred'});
    const shownRequests=()=>f.calls.slice(callStart).filter(([cmd,args])=>cmd==='deckySidebar.mirrorReply'&&args.message?.type==='hud'&&args.message.show);
    const status={capable:true,game,shown:false,hiddenConfirmed:true,session:null,operation:0,reason:''};
    const publish=value=>{f.power=value;f.emit('power.lifecycleChanged',value);};
    const sendStatus=(bound=peer)=>f.extension.request({...bound,request:{runId,command:'hud.status',status}});
    // Stop the old infinite loop after its first unwanted reopen so the red run can finish.
    f.invoke=async(cmd,args,options)=>{
     if(cmd==='deckySidebar.mirrorReply'&&args.message?.type==='hud'&&args.message.show&&shownRequests().length>=1)f.failSteamShow=false;
     return invoke(cmd,args,options);
    };
    try{
     f.steamPresence=true;f.power={...f.power,suspendSerial:1};await start();assert(f.native);
     f.extension.connected(peer);sendStatus();await flush(24);
     f.failSteamShow=true;const fallback=await m.monitorOutputCoordinator.apply(preferred);await flush(48);
     assert(fallback.ok&&fallback.reason.includes('恢复全局桌面'));
     assert.equal(shownRequests().length,1,'the confirmed fallback must not immediately reattempt the same Steam binding');
     assert.equal(host.inspect().carrier,'desktop');const restored=f.native;assert(restored);assert.equal(creates(),2);
     f.failSteamShow=false;sendStatus();sendStatus();
     publish({...f.power,publicationRevision:2,observedNotificationSequence:2});await flush(48);
     assert.equal(shownRequests().length,1,'status and same-boundary notification do not retry Steam');assert.equal(f.native,restored);
     if(name==='steam-fallback-new-power'){
      const prior=f.power;publish({...prior,phase:'suspended',suspendSerial:2,hardwareWritesAllowed:false,publicationRevision:3,observedNotificationSequence:3});
      sendStatus();f.emit('power.lifecycleChanged',prior);await flush(48);assert.equal(shownRequests().length,1);
      publish({...prior,suspendSerial:2,publicationRevision:4,observedNotificationSequence:4});
     }else if(name==='steam-fallback-new-peer'){
      const next={...peer,connection:'2'};f.extension.connected(next);sendStatus(peer);await flush(24);assert.equal(shownRequests().length,1,'old peer status cannot rearm Steam');
      sendStatus(next);
     }else if(name==='steam-fallback-explicit'){
      assert((await m.monitorOutputCoordinator.apply(preferred)).ok);
     }else if(name==='steam-fallback-off'){
      assert((await m.monitorOutputCoordinator.apply({...preferred,enabled:false})).ok);
      f.extension.connected({...peer,connection:'2'});sendStatus({...peer,connection:'2'});
      publish({...f.power,generation:2,suspendSerial:2,publicationRevision:3,observedNotificationSequence:3});
     }
     await flush(80);
     const retry=['steam-fallback-new-power','steam-fallback-new-peer','steam-fallback-explicit'].includes(name);
     assert.equal(shownRequests().length,retry?2:1);assert.equal(creates(),2);
     if(retry){assert.equal(host.inspect().carrier,'steam');assert(f.steamShown);assert.equal(f.native,null);}
     else{assert(!f.steamShown);assert.equal(f.native,name==='steam-fallback-off'?null:restored);}
    }finally{f.failSteamShow=false;f.invoke=invoke;}
   }else if(name==='owned-close-reply-and-notice-lost'||name==='owned-close-still-present'){
    const invoke=f.invoke;await start();const old=f.native;assert(old);
    const stillPresent=name==='owned-close-still-present';
    let closes=0,closeSignal;
    f.invoke=async(cmd,args,options)=>{
     if(cmd==='desktopHud.close'&&args.hudId===old.id){
      assert.equal(args.nonce,old.nonce);++closes;if(!stillPresent)f.native=null;
      closeSignal=options?.signal;
      return new Promise((_,reject)=>closeSignal?.addEventListener('abort',()=>reject(Error('IPC request retired')),{once:true}));
     }
     const result=await invoke(cmd,args,options);
     return cmd==='desktopHud.status'?{...result,hiddenConfirmed:result.id===0}:result;
    };
    try{
     const disabled=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:false});
     await m.saveMonitorOutputPreferences(disabled);
     const off=m.monitorOutputCoordinator.apply(disabled);await flush(48);assert.equal(closes,1);
     await advance(5000);const result=await off;
     assert.equal(closeSignal?.aborted,true,'lost Close must retire the IPC wait at the owner deadline');
     assert.equal(result.ok,!stillPresent,'OFF requires the destroyed owned HUD to be confirmed');
     assert.equal(host.inspect().desktop.owned?.id,stillPresent?old.id:undefined);
     assert.equal(f.demand,0);assert.equal(creates(),1);assert.equal(closes,1);
    }finally{f.invoke=invoke;}
   }else if(earlyCloseNames.includes(name)){
    const invoke=f.invoke;let release,old,oldSignal;
    const foreignSettlement=name==='create-settlement-foreign-nonce';
    const supersededRead=name==='create-retirement-readback-new-hold';
    const retireReplyLost=supersededRead||name==='create-retirement-reply-lost';
    const undelivered=retireReplyLost||name==='create-not-delivered-after-wake';
    const lostReady=undelivered||foreignSettlement||name==='create-all-receipts-lost-after-wake';
    let createRevision=1,retired=0,retireCalls=0,lateRejected=false;
    let holdStatus=false,releaseStatus,oldStatusSignal;
    const gate=new Promise(resolve=>{release=resolve});
    f.invoke=async(cmd,args,options)=>{
     if(cmd==='desktopHud.status'){
      const state=await invoke(cmd,args,options);
      const reply={...state,hiddenConfirmed:state.id===0,...(undelivered?{createRevision,createIdle:state.id===0}:{}),...(!undelivered&&lostReady&&old&&state.id===0?{settledCreateNonce:foreignSettlement?'foreign-create-nonce':old.nonce}:{})};
      if(holdStatus&&!releaseStatus){oldStatusSignal=options?.signal;await new Promise(resolve=>{releaseStatus=resolve;});}
      else if(holdStatus)return {...reply,createRevision:1,createIdle:false};
      return reply;
     }
     if(cmd==='desktopHud.retireCreate'&&undelivered){
      ++retireCalls;
      assert.equal(f.native,null);assert.equal(args.createRevision,1);
      if(createRevision===args.createRevision){++createRevision;++retired;}
      if(retireReplyLost)return new Promise(()=>{});
      return {retired:true,createRevision};
     }
     if(cmd==='desktopHud.create'&&undelivered){
      if(old){assert.equal(args.createRevision,createRevision);++createRevision;return invoke(cmd,args,options);}
      oldSignal=options?.signal;old={nonce:args.nonce,createRevision:args.createRevision};f.calls.push([cmd,args]);
      await gate;
      if(old.createRevision!==createRevision){lateRejected=true;throw Error('Obsolete creation revision');}
      return invoke(cmd,args,options);
     }
     if(cmd!=='desktopHud.create'||old)return invoke(cmd,args,options);
     oldSignal=options?.signal;
     if(lostReady){
      const emit=f.emit;
      f.emit=(name,event)=>{if(name!=='desktopHud.ready')emit.call(f,name,event);};
      try{old=await invoke(cmd,args,options);}finally{f.emit=emit;}
     }else old=await invoke(cmd,args,options);
     await gate;return old;
    };
    try{
     f.power={...f.power,suspendSerial:1};await start();assert(old);assert(host.inspect().desktop.creating);assert.equal(creates(),1);
     if(!lostReady){
      f.emit('desktopHud.closed',{...old,id:old.id+100});await flush(12);
      assert(host.inspect().desktop.creating,'closed must match the ID already received with Ready');
     }
     const held={...f.power,phase:'suspended',generation:2,suspendSerial:2,hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2};
     const publish=value=>{f.power=value;f.emit('power.lifecycleChanged',value);};
     const wake={...held,phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3};
     publish(held);await flush(24);
     f.emit('desktopHud.closed',{...old,nonce:'foreign-owner-notice'});await flush(12);
     assert(host.inspect().desktop.creating,'another owner cannot retire the pending Create');
     const missedClose=lostReady||name==='create-closed-notice-lost-after-wake';
     if(name==='create-closed-after-timeout'||missedClose){
      await advance(5500);assert(!host.inspect().desktop.opening);assert(host.inspect().desktop.creating,'a timeout alone cannot release the native mutation');
     }
     f.native=null;
     if(missedClose){
      publish(wake);await flush(96);
      if(retireReplyLost){
       assert.equal(retired,1,'one native retirement before timeout');assert.equal(creates(),1,'no replacement before retirement timeout');holdStatus=supersededRead;await advance(5000);
       if(supersededRead){
        assert(releaseStatus,'first Ready must reach the bounded status read');
        const next={...held,generation:3,suspendSerial:3,publicationRevision:4,observedNotificationSequence:4};
        assert.equal(creates(),1,'no replacement while the confirming read is held');
        publish(next);holdStatus=false;f.emit('power.lifecycleChanged',wake);await flush(48);
        assert.equal(oldStatusSignal?.aborted,true,'new hold aborts the old status read');assert.equal(creates(),1,'new hold cannot create a replacement');
        publish({...next,phase:'ready',hardwareWritesAllowed:true,publicationRevision:5,observedNotificationSequence:5});
        await flush(96);assert.equal(creates(),2,'new Ready restores without the old result');releaseStatus();await flush(48);
       }
      }
      if(foreignSettlement){
       assert(host.inspect().desktop.creating,'other Create settlement must not release the in-flight Create');
       assert.equal(creates(),1);
       f.emit('desktopHud.closed',old);await flush(96);
       const retryAt=host.inspect().recovery.retryAt;
       if(retryAt)await advance(retryAt-currentNow);
      }
     }else{f.emit('desktopHud.closed',old);await flush(24);}
     assert(!host.inspect().desktop.creating,'exact Native close must release the in-flight Create');
     assert.equal(oldSignal?.aborted,true,'retire the outstanding transport wait after exact close');
     if(!missedClose)assert.equal(creates(),1,'the close itself does not grant admission');
     const off=name==='create-closed-before-ack-off',newHold=name==='create-closed-before-ack-new-hold';
     if(off){
      const disabled=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:false});
      await m.saveMonitorOutputPreferences(disabled);assert((await m.monitorOutputCoordinator.apply(disabled)).ok);
     }
     if(newHold){
      const next={...held,generation:3,suspendSerial:3,publicationRevision:4,observedNotificationSequence:4};
      publish(next);f.emit('power.lifecycleChanged',wake);await flush(48);assert.equal(creates(),1,'old Ready cannot rebuild in a newer hold');
      publish({...next,phase:'ready',hardwareWritesAllowed:true,publicationRevision:5,observedNotificationSequence:5});
     }else if(!missedClose)publish(wake);
     await flush(96);assert.equal(creates(),off?1:2);assert.equal(f.demand,off?0:1);
     const current=f.native;if(!off){assert(current);assert.notEqual(current.id,old.id);}
     const closes=f.calls.slice(callStart).filter(([cmd,args])=>cmd==='desktopHud.close'&&args.hudId===old.id).length;
     release();await flush(48);await advance(12000);
     if(undelivered){assert.equal(retired,1);assert.equal(retireCalls,1);assert(lateRejected,'delayed original Create cannot acquire the retired revision');}
     assert.equal(f.native,current,'late Create success cannot affect the current owner');
     assert.equal(f.calls.slice(callStart).filter(([cmd,args])=>cmd==='desktopHud.close'&&args.hudId===old.id).length,closes);
     assert.equal(creates(),off?1:2);
    }finally{release();releaseStatus?.();f.invoke=invoke;}
   }else if(name==='late-create-off'){
    const invoke=f.invoke;let release,late;
    const gate=new Promise(resolve=>{release=resolve});
    f.invoke=async(cmd,args)=>{if(cmd==='desktopHud.create'){late=await invoke(cmd,args);await gate;return late}return invoke(cmd,args)};
    host=m.startMonitorHudHost();await host.ready();await flush(24);assert(late);
    const disabled=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,enabled:false});await m.saveMonitorOutputPreferences(disabled);
    const off=m.monitorOutputCoordinator.apply(disabled);await flush(12);release();const result=await off;await flush(48);
    assert(result.ok);assert.equal(f.native,null);assert.equal(creates(),1);assert.equal(f.demand,0);assert.equal(timers.size,0);f.invoke=invoke;
   }
  }catch(error){failure=String(error);}
  const state=host?.inspect();
  try{host?.stop();await flush(48);assert.equal(f.demand,0);assert.equal(f.native,null);assert.equal(timers.size,0);assert([...f.events.values()].every(s=>s.size===0));}catch(error){failure??=String(error);}
  finally{m.monitorOutputCoordinator.apply=originalApply;host=null;Date.now=originalNow;window.setTimeout=originalSet;window.clearTimeout=originalClear;}
  startupResults.push({name,ok:failure===null,error:failure,creates:creates(),settingsReads:f.settingsReads,sourceReads:f.reads-readsStart,host:state,...(powerScopeNames.includes(name)?{scopeObservations}:{} )});
  console.error('STARTUP_CASE_END '+name+' '+(failure===null?'PASS':failure));
 }
 const report={ok:startupResults.every(r=>r.ok),selected:startupResults.map(r=>r.name),cases:startupResults,actualAppChanged:false,
  scope:'Current production HUD host/coordinator/router/desktop owner/clock and shared-power source; inert settings/native leaf ports, controlled finite timers; no native pixels, installed runtime or CPU percentage claim.'};
 emitArtifact('HOST-STARTUP-SELFTEST.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(!report.ok)process.exitCode=2;
 };
 if(!startupOnly){
 host=m.startMonitorHudHost();await host.ready();await flush();
 check('Actual host auto-restores saved global desktop without game or Steam availability checks',()=>{assert.equal(host.inspect().carrier,'desktop');assert(f.native);assert.equal(f.demand,1);assert.equal(f.reads,1);assert(!f.calls.some(([cmd])=>cmd.startsWith('steam.settings')||cmd==='deckySidebar.get'))});
 const createCount=()=>f.calls.filter(([cmd])=>cmd==='desktopHud.create').length;
 f.extension.connected(peer);request({capable:true,game,shown:false,hiddenConfirmed:true,session:null,operation:0,reason:''});await flush();
 check('Loading an available formal plugin cannot change default desktop output or recreate its window',()=>{assert.equal(host.inspect().carrier,'desktop');assert.equal(createCount(),1);assert(!f.steamShown)});
 const preferred=m.normalizeMonitorOutput({ymccCarrier:'steam-preferred'});await m.saveMonitorOutputPreferences(preferred);await flush();
 check('Carrier choice is a draft; preference persistence itself cannot migrate live output',()=>{assert.equal(host.inspect().carrier,'desktop');assert(!f.steamShown)});
 let result=await m.monitorOutputCoordinator.apply(preferred);await flush(24);
 check('Explicit Apply uses formal Steam relay and first-paint ACK through actual host; no stale default intent is queued',()=>{assert(result.ok);assert.equal(host.inspect().carrier,'steam');assert(f.steamShown);assert.equal(f.native,null);assert.equal(f.settings.rtss.monitorOutput.ymccCarrier,'steam-preferred');assert.equal(createCount(),1);assert.equal(f.demand,1);assert.equal(f.reads,2)});
 f.steamShown=false;f.steamPresence=false;f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(24);
 check('Existing confirmed Steam-exit event restores global desktop without process polling, game binding or fallback fixtures',()=>{assert.equal(host.inspect().carrier,'desktop');assert(f.native);assert(!f.steamShown);assert.equal(f.demand,1);assert.equal(f.reads,3);assert.equal(createCount(),2)});
 const old=f.native;f.native=null;f.emit('desktopHud.closed',old);await flush(24);
 check('Unexpected native close triggers one bounded restore, while close events from migrations cannot produce a reopen loop',()=>{assert.equal(host.inspect().carrier,'desktop');assert(f.native);assert.equal(createCount(),3)});await flush(24);assert.equal(createCount(),3);
 f.steamPresence=true;f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:true});f.extension.connected({...peer,connection:'2'});
 // Reconnect changes authenticated peer identity; subsequent replies use that exact peer.
 // Restore original peer for this fixture without admitting stale status from connection 2.
 f.extension.connected(peer);request({capable:true,game,shown:false,hiddenConfirmed:true,session:null,operation:0,reason:''});await flush(24);
 f.failSteamShow=true;result=await m.monitorOutputCoordinator.apply(preferred);await flush(24);
 check('Formal create failure is reclaimed and shown to the user as confirmed desktop recovery, not false Steam success',()=>{assert(result.ok);assert(result.reason.includes('恢复全局桌面'));assert.equal(host.inspect().carrier,'desktop');assert(f.native);assert(!f.steamShown);assert.equal(f.demand,1)});
 const off=m.normalizeMonitorOutput({...preferred,enabled:false});result=await m.monitorOutputCoordinator.apply(off);await flush(24);
 check('Master off closes whichever owned carrier is active, releases sole data demand, retains RTSS and does not restart',()=>{assert(result.ok);assert.equal(f.native,null);assert(!f.steamShown);assert.equal(f.demand,0);assert(f.rtss)});
 // Native Carrier spends its process-lifetime budget before emitting close.
 // Verify the real host stops reconciling at that native availability gate.
 result=await m.monitorOutputCoordinator.apply(m.normalizeMonitorOutput());await flush(24);assert(result.ok);
 const faultCreateStart=createCount();
 for(let fault=1;fault<=3;fault++){
  const crashed=f.native;assert(crashed);f.native=null;f.nativeFaults=fault;
  f.emit('desktopHud.closed',{...crashed,reason:'webview-process-failed-1'});await flush(36);
  if(fault<3){assert(f.native);assert.equal(createCount(),faultCreateStart+fault);}
  else{assert.equal(f.native,null);assert.equal(createCount(),faultCreateStart+2);assert.equal(f.demand,0);}
 }
 check('Renderer faults recover twice, then native availability blocks further host recreation and releases demand',()=>{assert.equal(createCount(),faultCreateStart+2);assert.equal(f.demand,0);assert.equal(host.inspect().desktop.owned,null)});
 const blockedCalls=f.calls.length,blockedReads=f.reads;
 for(let i=0;i<100;i++)f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});
 await flush(60);const settledCalls=f.calls.length;await flush(60);
 check('Terminal renderer block cannot become a status/restore/sensor retry loop',()=>{assert.equal(createCount(),faultCreateStart+2);assert.equal(f.reads,blockedReads);assert.equal(f.demand,0);assert.equal(f.calls.length,settledCalls);assert(!f.calls.slice(blockedCalls).some(([cmd])=>cmd==='desktopHud.create'))});
 result=await m.monitorOutputCoordinator.apply(m.normalizeMonitorOutput());await flush(24);
 check('Explicit output apply also respects terminal native recovery gate',()=>{assert(!result.ok);assert.equal(createCount(),faultCreateStart+2);assert.equal(f.native,null);assert.equal(f.demand,0)});
 host.stop();await flush();host=null;check('Stopping the host removes all IO event listeners/extension and cannot leave acquisition or control leases',()=>{assert.equal(f.extension,null);assert.equal(f.demand,0);assert([...f.events.values()].every(s=>s.size===0))});
 const regressionFailures=[],switchTraces=[];
 const scenario=async(name,run)=>{try{await run();cases.push(name);}catch(error){regressionFailures.push({name,error:String(error)});}finally{host?.stop();await flush(24);host=null;f.statusHolds=0;f.statusGate=null;f.delayCloseEvent=false;f.closedEvents=[];f.failRtssLoad=false;f.failNativeClose=false;f.failRtssStart=false;f.rtss=true;}};
 async function freshHost(){
  f.native=null;f.nativeFaults=0;f.steamShown=false;f.steamPresence=false;f.failSteamShow=false;f.rtssLoads=[];
  f.settings.rtss.monitorOutput=m.normalizeMonitorOutput({output:'ymcc',enabled:true,ymccCarrier:'desktop'});
  host=m.startMonitorHudHost();await host.ready();await flush(24);assert(f.native,'fresh explicit desktop must be available');
  f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(12);
 }
 // A legacy RTSS preference now selects the YMCC desktop renderer. Test
 // persistence, failures and delayed close notifications at that owner.
 await scenario('Saved legacy RTSS style survives an unexpected desktop closure before explicit apply',async()=>{
  await freshHost();const existing=f.native,createdBefore=createCount();
  const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true,rtssTemplate:'W'});
  await m.saveMonitorOutputPreferences(selected);await flush(24);
  assert.equal(f.native?.id,existing.id);assert.equal(createCount(),createdBefore);
  f.native=null;f.emit('desktopHud.closed',{...existing,reason:'synthetic-close-between-save-and-apply'});await flush(48);
  assert.equal(createCount(),createdBefore+1);assertClassicFrame();
  const applied=await m.monitorOutputCoordinator.apply(selected);await flush(24);
  assert(applied.ok);assert.equal(applied.applied,'ymcc');assertClassicFrame();
  assert.deepEqual(f.rtssLoads,[]);
 });
 await scenario('Failed classic creation and late close cannot revive the prior layout after Steam reconnect',async()=>{
  await freshHost();const old=f.native;
  f.delayCloseEvent=true;f.createFailures=1;
  const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true,rtssTemplate:'W'});await m.saveMonitorOutputPreferences(selected);
  const failed=await m.monitorOutputCoordinator.apply(selected);await flush(24);
  assert(!failed.ok);assert.equal(failed.phase,'show-ymcc');
  assertClassicFrame();
  const recovered=f.native.id,created=createCount();
  assert.notEqual(recovered,old.id);
  const late=f.closedEvents.splice(0);assert.equal(late.length,1);assert.equal(late[0].id,old.id);
  for(const event of late)f.emit('desktopHud.closed',event);f.extension.connected(peer);await flush(48);
  assert.equal(f.native?.id,recovered);assert.equal(createCount(),created);assertClassicFrame();
  switchTraces.push({name:'classic-recovery-after-create-failure',failed,old:old.id,recovered,created});
  f.delayCloseEvent=false;
  const retry=await m.monitorOutputCoordinator.apply(selected);await flush(24);
  assert(retry.ok);assert.equal(retry.applied,'ymcc');assertClassicFrame();assert.deepEqual(f.rtssLoads,[]);
 });
 await scenario('Unconfirmed master OFF cannot auto-enable the previous custom output after its eventual native close',async()=>{
  await freshHost();const closing=f.native,createdBefore=createCount();f.failNativeClose=true;
  const disabled=m.normalizeMonitorOutput({output:'ymcc',enabled:false,ymccCarrier:'desktop'});
  const failed=await m.monitorOutputCoordinator.apply(disabled);await flush(24);assert(!failed.ok);assert.equal(failed.phase,'hide-ymcc');
  f.native=null;f.emit('desktopHud.closed',{...closing,reason:'synthetic-late-close-after-unconfirmed-off'});await flush(48);
  switchTraces.push({name:'unconfirmed-off-with-eventual-close',result:failed,customCreates:createCount()-createdBefore,ownedHud:f.native,demand:f.demand,host:host.inspect()});
  assert.equal(f.native,null,'master OFF intent must remain off even when the initial close ACK failed');assert.equal(createCount(),createdBefore);assert.equal(f.demand,0);
  f.failNativeClose=false;const shown=await m.monitorOutputCoordinator.apply(m.normalizeMonitorOutput({output:'ymcc',enabled:true,ymccCarrier:'desktop'}));await flush(24);assert(shown.ok);assert(f.native);assert.equal(f.demand,1,'explicit re-enable remains usable');
 });
 await scenario('A late availability reply cannot recreate the explicit classic desktop',async()=>{
  await freshHost();f.delayCloseEvent=true;const renewed=await m.monitorOutputCoordinator.apply(m.normalizeMonitorOutput({output:'ymcc',enabled:true,ymccCarrier:'desktop'}));await flush(24);assert(renewed.ok);f.delayCloseEvent=false;const earlierClosed=f.closedEvents.splice(0);assert.equal(earlierClosed.length,1);
  const crashed=f.native;f.native=null;let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=2;
  f.emit('desktopHud.closed',{...crashed,reason:'synthetic-unexpected-close'});await flush(12);assert.equal(f.statusHolds,0,'availability and reconciliation must both reach the held native query');
  const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true,rtssTemplate:'L'}),start=f.rtssLoads.length;
  await m.saveMonitorOutputPreferences(selected);const applied=await m.monitorOutputCoordinator.apply(selected);await flush(24);assert(applied.ok);assertClassicFrame();const appliedId=f.native.id,created=createCount();
  for(const event of earlierClosed)f.emit('desktopHud.closed',event);release();await flush(48);
  switchTraces.push({name:'deferred-reconcile-after-successful-switch',result:applied,loads:f.rtssLoads.slice(start),ownedHud:f.native,host:host.inspect()});
  assert.equal(f.native?.id,appliedId);assert.equal(createCount(),created);assertClassicFrame();assert.deepEqual(f.rtssLoads.slice(start),[]);
 });
 await scenario('Appearance edits during a pending native availability query still restore the current custom output once',async()=>{
  await freshHost();const crashed=f.native,createdBefore=createCount();f.native=null;let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=2;
  f.emit('desktopHud.closed',{...crashed,reason:'synthetic-unexpected-close-before-appearance-edit'});await flush(12);assert.equal(f.statusHolds,0);
  const appearance=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,ymcc:{...f.settings.rtss.monitorOutput.ymcc,opacity:.37}});await m.saveMonitorOutputPreferences(appearance);
  release();await flush(48);
  switchTraces.push({name:'current-custom-appearance-during-recovery',customCreates:createCount()-createdBefore,ownedHud:f.native,demand:f.demand,host:host.inspect()});
  assert(f.native,'canceling stale output intent must not cancel current custom recovery after a harmless appearance edit');assert.equal(createCount(),createdBefore+1);assert.equal(f.demand,1);
 });

 for(const running of [true,false])await scenario('Classic desktop ON/OFF is independent of an external RTSS backend running='+running,async()=>{
  await freshHost();const starts=f.backendStarts;
  f.rtss=running;f.failRtssStart=true;f.failRtssOff=true;
  try{
   const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true});
   await m.saveMonitorOutputPreferences(selected);
   const on=await m.monitorOutputCoordinator.apply(selected);await flush(24);
   assert(on.ok);assert.equal(on.applied,'ymcc');assertClassicFrame();
   const old=f.native,created=createCount();
   const disabled=m.normalizeMonitorOutput({...selected,enabled:false});await m.saveMonitorOutputPreferences(disabled);
   const closed=await m.monitorOutputCoordinator.apply(disabled);await flush(24);
   assert(closed.ok);assert.equal(closed.applied,'off');
   f.emit('desktopHud.closed',{...old,reason:'late-owned-close-after-off'});f.extension.connected(peer);await flush(48);
   assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(createCount(),created);
   assert.equal(f.backendStarts,starts);assert.equal(f.rtss,running);assert.deepEqual(f.rtssLoads,[]);
  }finally{f.failRtssOff=false;}
 });
 await scenario('Classic OFF waits for the native close acknowledgement and ignores an unrelated RTSS save',async()=>{
  await freshHost();const closing=f.native,createdBefore=createCount(),invoke=f.invoke;
  let release,entered=false;const gate=new Promise(resolve=>{release=resolve});
  f.invoke=async(cmd,...rest)=>{if(cmd==='desktopHud.close'){entered=true;await gate;}return invoke(cmd,...rest)};
  try{
   const disabled=m.normalizeMonitorOutput({output:'rtss',enabled:false});await m.saveMonitorOutputPreferences(disabled);let settled=false;
   const pending=m.monitorOutputCoordinator.apply(disabled).then(result=>{settled=true;return result});await flush(24);
   assert(entered);assert.equal(settled,false);assert.equal(f.native?.id,closing.id);
   release();const result=await pending;await flush(24);
   assert(result.ok);assert.equal(result.applied,'off');assert.equal(f.native,null);assert.equal(f.demand,0);
   f.emit('desktopHud.closed',closing);await flush(24);
   assert.equal(f.native,null);assert.equal(createCount(),createdBefore);assert.deepEqual(f.rtssLoads,[]);
  }finally{release();f.invoke=invoke;}
 });
 const report={ok:regressionFailures.length===0,passed:cases.length,failed:regressionFailures.length,failures:regressionFailures,switchTraces,cases,actualAppChanged:false,actualSteamWindow:false,scope:'Exact production host/coordinator/router/clock/relay/desktop owner with explicitly synthetic HWND, native cache and authenticated-plugin receipts. Not desktop/Steam pixel acceptance.'};emitArtifact('HOST-OPTIONAL-STEAM-SELFTEST.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(regressionFailures.length)process.exitCode=2;
 }
 if(startupOnly||withStartup&&!process.exitCode)await runStartup();
}finally{host?.stop();await flush();delete globalThis.__hudHostTest;delete globalThis.window}
});
