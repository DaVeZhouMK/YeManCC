// Exact host/coordinator/router/clock/relay/desktop owner integration with inert IO.
// All native HWNDs, Steam statuses and snapshots here are synthetic test receipts.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const root=process.cwd(),requestedOut=process.env.YMCC_HUD_OPTIONAL_OUT;
const out=requestedOut===undefined?null:path.resolve(requestedOut);
function verifyOut(){
 const workspace=path.resolve('G:/YeManCC-Work'),relative=path.relative(workspace,out);
 assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep),'Output must stay inside G:/YeManCC-Work');
 for(let dir=out;;dir=path.dirname(dir)){
  const stat=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(stat)assert(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(dir,fs.realpathSync.native(dir))==='','Redirected output is not allowed');
  if(path.relative(workspace,dir)==='')break;
 }
}
const artifactNames=['HOST-COMPILED-INPUTS.json','host-under-test.mjs','HOST-STARTUP-SELFTEST.json','HOST-OPTIONAL-STEAM-SELFTEST.json'];
if(out){
 verifyOut();
 for(const name of artifactNames)assert(!fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}),'Output artifact already exists: '+name);
}
function emitArtifact(name,contents){
 if(!out)return;
 verifyOut();fs.mkdirSync(out,{recursive:true});verifyOut();
 fs.writeFileSync(path.join(out,name),contents,{flag:'wx'});
}
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const mocks={
 // Transient notifications have separate consumer/renderer coverage; this fixture
 // isolates the persistent HUD data-demand and output-coordinator lifecycle.
 'src/bridge/monitorNoticeHost.ts':`export function startMonitorNoticeHost(){return {ready(){},update(){},stop(){}}}`,
 'src/bridge/monitorGameLogo.ts':"export const subscribeMonitorGameLogo=()=>()=>{};",
 'src/bridge/ipc.ts':"export class IpcRemoteError extends Error {} export const isNativeRuntime=true;export const invoke=(command,args,options)=>globalThis.__hudHostTest.invoke(command,args,options);export function on(name,fn){const f=globalThis.__hudHostTest;const listeners=f.events.get(name)||new Set();f.events.set(name,listeners);listeners.add(fn);return ()=>listeners.delete(fn)}",
 'src/bridge/settingsRepository.ts':"export function cachedBootStartupReceiptOwner(){return undefined}export async function loadSettings(){return structuredClone(globalThis.__hudHostTest.settings)}export async function updateSettings(edit){edit(globalThis.__hudHostTest.settings)}export async function readSettingsSection(name){const f=globalThis.__hudHostTest;f.settingsReads++;if(f.settingsReadFailures>0){--f.settingsReadFailures;throw Error('synthetic settings read failure')}const value=structuredClone(f.settings[name]||{});if(f.settingsReadGate){const wait=f.settingsReadGate;f.settingsReadGate=null;await wait}return value}export async function saveSettingsSection(name,patch){Object.assign(globalThis.__hudHostTest.settings[name],structuredClone(patch))}",
 'src/bridge/yeman.ts':`import {beginRtssOsdEnable} from './rtssOsdIntent';const f=()=>globalThis.__hudHostTest;export async function rtssRunning(){return f().rtss}export async function toggleRtss(show){if(!show)throw Error('RTSS must remain in background');++f().backendStarts;if(f().failRtssStart)throw Error('synthetic RTSS backend unavailable');f().rtss=show}export async function readRtssMonitorState(check){const layout=await readOverlayLayout();return {layout,visible:check?.(layout)===false?null:await monitorOn(layout)}};export async function readOverlayLayout(){return f().layout};export async function monitorOn(layout){return !!layout&&layout!=='Empty.ovl'&&f().osd!==false}export async function setOverlayLayout(v,_scale,current,_power,options){if(v!=='off')beginRtssOsdEnable();if(current&&!await current())throw Error('RTSS_OUTPUT_REQUEST_EXPIRED');if(!options?.visibilityOnly)f().rtssLoads.push(v);if(v==='off'&&f().rtssOffGate)await f().rtssOffGate;if(current&&!await current())throw Error('RTSS_OUTPUT_REQUEST_EXPIRED');if(options?.visibilityOnly){if(f().failRtssOff)throw Error('synthetic RTSS visibility save failure');f().osd=false;return {mode:'hidden'}}if(v==='off'?f().failRtssOff:f().failRtssLoad)throw Error('synthetic RTSS template save or readback failure');f().osd=v!=='off';f().layout=v==='off'?'Empty.ovl':({W:'YeManOBS-W-1.ovl',L:'YeManOBS-L-1.ovl',J:'YeManOBS-JJ-1.ovl'})[v];return {mode:f().rtss?'live':'saved'}}export async function readRtssZoom(){return 5}export async function detectCpuName(){return 'Fixture CPU'}`,
 'src/bridge/monitorData.ts':"const f=()=>globalThis.__hudHostTest;export function acquireMonitorDemand(){f().demand++;let closed=false;return()=>{if(!closed){closed=true;f().demand--}}}export async function readMonitorSnapshot(){f().reads++;return f().snapshot}export function subscribeMonitorSnapshot(fn){fn(f().snapshot);return ()=>{}}export const subscribeMonitorHudSnapshot=subscribeMonitorSnapshot;export function subscribeMonitorTdpState(fn){fn(null);return ()=>{}}export function acceptPublishedMonitorSnapshot(){}export function isOwnedMonitorDisplaySnapshot(){return false}",
 'src/bridge/deckyMirrorExtensions.ts':"export function registerDeckyMirrorExtension(ext){globalThis.__hudHostTest.extension=ext;return()=>{globalThis.__hudHostTest.extension=null}}",
};
mocks['src/bridge/settingsRepository.ts']+=`export async function updateSettingsWithReceipt(edit,select){await updateSettings(edit);return structuredClone(select(globalThis.__hudHostTest.settings))}
 export async function readPersistedMonitorOutput(){throw Error('Unexpected placement readback')}`;
mocks['src/bridge/settingsRepository.ts']+=`
 export class MonitorUnderlayWriteConflict extends Error {}
 async function writeChecked(edit,select,confirm,Conflict){
  const fixture=globalThis.__hudHostTest,next=structuredClone(fixture.settings);
  edit(next);const value=select(next);
  if(!confirm(value))throw new Conflict('Synthetic settings receipt mismatch');
  fixture.settings=next;return structuredClone(value);
 }
 export function updateMonitorEditorWithReceipt(edit,select,confirm){return writeChecked(edit,select,confirm,Error)}
 export function updateMonitorUnderlayWithReceipt(edit,select,confirm){return writeChecked(edit,select,confirm,MonitorUnderlayWriteConflict)}`;
const args=process.argv.slice(2),startupOnly=args.includes('--startup-only'),withStartup=args.includes('--with-startup');
const selectionArgs=args.filter(v=>v.startsWith('--startup-case=')),selectedStartup=selectionArgs[0]?.slice('--startup-case='.length);
if(args.some(v=>v!=='--startup-only'&&v!=='--with-startup'&&!v.startsWith('--startup-case='))||new Set(args).size!==args.length||selectionArgs.length>1||startupOnly&&withStartup||selectionArgs.length&&(!selectedStartup||!startupOnly&&!withStartup)||withStartup&&!selectedStartup)throw Error('Unknown HUD fixture selection');
const visibilityNames=['visibility-terminal','visibility-frame-rejection','visibility-cadence','visibility-missing','visibility-hidden','visibility-transient','visibility-policy-hold','visibility-sleep','visibility-late-off','visibility-budget','visibility-healthy-reset','visibility-status-failure','visibility-foreign'];
const scopedVisibilityNames=['visibility-late-stop','visibility-stale-frame-after-wake'];
const supervisionNames=['supervision-clock-expired-unowned','supervision-clock-expired','supervision-unavailable','supervision-aborted','supervision-exhaustion','supervision-late-off'];
const wakeSettingsNames=['settings-wake-confirm','settings-wake-stays-failed','settings-wake-off','settings-wake-output-switch','settings-wake-stop','settings-wake-new-hold'];
const startupNames=[...wakeSettingsNames,...visibilityNames,...supervisionNames,'read-retry','create-retry','unavailable-retry','exhaustion','off-cancels','output-switch','read-race-off','read-race-on','sleep-retry','native-terminal','stale-reconcile-off','healthy-cost','read-exhaustion','stop-pending','retry-native-pulse','late-create-off','settings-confirmed-during','settings-confirmed-after','settings-confirmed-hold','settings-confirmed-repeat-failure'];
const powerScopeNames=['power-scope-inflight','power-scope-readmission','power-scope-retry-deadline','power-scope-reentrant-ready-retry','power-scope-held-settings-deadline','power-scope-exhausted','power-scope-completed-carrier','power-scope-stop'];
const pendingWakeClockNames=['power-wake-clock-pending-expired','power-wake-clock-pending-retained','power-wake-clock-pending-rejected','power-wake-clock-pending-stopped'];
const wakeClockNames=['power-wake-clock-lost','power-wake-clock-retained',...pendingWakeClockNames];
const startupSelection=selectedStartup?.split(',');
const bootReceiptNames=['boot-receipt-saved','boot-receipt-replaced','boot-monitor-replaced','boot-receipt-inflight-replaced'];
const settingsBoundaryNames=['settings-boundary-merged-off','settings-boundary-suspend-on','settings-boundary-notification'];
const earlyCloseNames=['create-closed-before-ack','create-closed-after-timeout','create-closed-before-ack-off','create-closed-before-ack-new-hold','create-closed-notice-lost-after-wake'];
earlyCloseNames.push('create-all-receipts-lost-after-wake','create-settlement-foreign-nonce','create-not-delivered-after-wake','create-retirement-reply-lost');
earlyCloseNames.push('create-retirement-readback-new-hold');
earlyCloseNames.push('owned-close-reply-and-notice-lost','owned-close-still-present');
const steamFallbackNames=['steam-fallback-same-binding','steam-fallback-new-power','steam-fallback-new-peer','steam-fallback-explicit','steam-fallback-off'];
const mappingAdmissionNames=['mapping-publication-retry','mapping-publication-cap','mapping-publication-off','mapping-remote-error'];
const selectableStartupNames=[...startupNames,...powerScopeNames,...scopedVisibilityNames,...wakeClockNames,...bootReceiptNames,...settingsBoundaryNames,...earlyCloseNames,...steamFallbackNames,...mappingAdmissionNames];
if(startupSelection&&(new Set(startupSelection).size!==startupSelection.length||startupSelection.some(name=>!selectableStartupNames.includes(name))))throw Error('Unknown HUD startup case');
const compiledInputs={};
const b=await build({metafile:true,stdin:{contents:"export {startMonitorHudHost} from './src/bridge/monitorHudHost.ts';export {normalizeMonitorOutput} from './src/bridge/monitorHudModel.ts';export {monitorOutputCoordinator,saveMonitorOutputPreferences} from './src/bridge/monitorOutput.ts';export {onSharedPowerLifecycle,getSharedPowerLifecycle} from './src/bridge/powerLifecycleState.ts';",resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'inert-host-io',setup(build){build.onLoad({filter:/\.ts$/},args=>{const key=path.relative(root,args.path).replaceAll('\\','/');const sourcePath=key==='src/bridge/desktopHudOwner.ts'&&process.env.YMCC_HUD_DESKTOP_SOURCE||key==='src/bridge/monitorOutput.ts'&&process.env.YMCC_HUD_OUTPUT_SOURCE||key==='src/bridge/monitorOutputCoordinator.ts'&&process.env.YMCC_HUD_COORDINATOR_SOURCE||key==='src/bridge/monitorHudHost.ts'&&process.env.YMCC_HUD_HOST_SOURCE||key==='src/bridge/monitorHudClock.ts'&&process.env.YMCC_HUD_CLOCK_SOURCE||args.path;const contents=mocks[key]??fs.readFileSync(sourcePath,'utf8');compiledInputs[args.path]={kind:mocks[key]?'synthetic-port':'production',sourcePath:mocks[key]?undefined:sourcePath,sha256:crypto.createHash('sha256').update(contents).digest('hex')};return {contents,loader:'ts',resolveDir:path.dirname(args.path)}})}}]});
for(const input of Object.keys(b.metafile.inputs)){const resolved=path.resolve(root,input);if(!compiledInputs[resolved]&&fs.existsSync(resolved))compiledInputs[resolved]={kind:'production',sha256:crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex')};}emitArtifact('HOST-COMPILED-INPUTS.json',JSON.stringify(compiledInputs,null,2));
emitArtifact('host-under-test.mjs',b.outputFiles[0].text);const cases=[];let host;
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
const m=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].contents).toString('base64')),flush=async(n=12)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r))},check=(name,fn)=>{fn();cases.push(name)};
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
   if(mappingAdmissionNames.includes(name)){
    const originalInvoke=f.invoke, requests=[];
    let disableCount=0, admitted=false, release;
    const off=name==='mapping-publication-off', cap=name==='mapping-publication-cap', remoteError=name==='mapping-remote-error';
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
     if(!off && args.powerPublicationRevision===f.power.publicationRevision){admitted=true;return true;}
     return false;
    };
    try{
     await start();assert(f.native,'desktop monitor must already be active');
     assert.deepEqual(requests,[{scope:[1,1,1],revision:1}]);
     await publish(2);assert.equal(requests.length,1,'an in-flight request must deduplicate a publication-only update');
     if(off){
      await m.saveMonitorOutputPreferences({...f.settings.rtss.monitorOutput,gamepadStatusEnabled:false});await flush(48);
      assert.equal(disableCount,1);
     }
     release();await flush(48);
     if(off||remoteError){assert.equal(requests.length,1);assert.equal(admitted,false);}
     else{
      assert.deepEqual(requests,[{scope:[1,1,1],revision:1},{scope:[1,1,1],revision:2}]);
      if(cap)await publish(3);
      release();await flush(48);
      assert.equal(requests.length,2,'one send may use at most one immediate publication retry');
      assert.equal(admitted,!cap);
     }
     assert.equal(creates(),1,'the mapping admission must not recreate the desktop monitor');
     await advance(4000);assert.equal(timers.size,0,'the mapping must not schedule polling');
    }finally{
     release?.();host?.stop();await flush(48);f.invoke=originalInvoke;
    }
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
    if(name==='supervision-unavailable')f.nativeAvailable=false;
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
    if(name==='supervision-unavailable'||name==='supervision-exhaustion'){await advance(1000);await advance(3000);}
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
     if(name==='supervision-unavailable')f.nativeAvailable=true;
     await pulse(4001);await pulse(10000);
     if(name==='supervision-exhaustion'){assert.equal(creates(),3,'read-only supervision never refunds failed creation attempts');assert.equal(f.native,null);assert.equal(host.inspect().recovery.restoreAttempts,3);}
     else{assert.equal(creates(),1,'current enabled intent recovers without a manual toggle');assert(f.native);assert.equal(f.demand,1);}
    }
    }
   }else if(visibilityNames.includes(name)||scopedVisibilityNames.includes(name)){
    await start();assert(f.native);const first=f.native;
    const statuses=()=>f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.status').length;
    const pulse=async ms=>{await advance(ms);const nonce=host.inspect().clock.nonce;assert(nonce,'existing HUD clock remains owned');f.emit('monitor.hudPulse',{nonce,snapshot:f.snapshot});await flush(96)};
    const base=statuses(),reads=f.reads;
    if(name==='visibility-terminal'){
     f.nativeFaults=3;await pulse(10000);assert.equal(statuses(),base+1);await pulse(10000);await pulse(10000);
     assert.equal(statuses(),base+1,'native terminal failure must also stop visibility probing');assert.equal(creates(),1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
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
      release(false);await flush(80);
      assert.deepEqual(f.native,first,'the stale rejection must not close the surviving HUD');
      assert.equal(creates(),1);assert.equal(f.demand,1);
      assert.equal(f.calls.slice(callStart).filter(([cmd])=>cmd==='desktopHud.close').length,0);
     }finally{release?.(false);f.invoke=invoke;}
    }else if(name==='visibility-frame-rejection'){
     // Production native frame() rejects a vanished descriptor. A successful
     // close(id, nonce) when already absent sends no second closed event.
     f.rejectMissingFrames=true;f.native=null;await pulse(1000);
     assert.equal(creates(),2,'confirmed disappearance without a closed event must retire the successful host key');assert.equal(f.demand,1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,0);
    }else if(name==='visibility-cadence'){

     await pulse(9999);assert.equal(statuses(),base);await pulse(1);assert.equal(statuses(),base+1);
     for(let i=0;i<9;i++)await pulse(1000);assert.equal(statuses(),base+1);await pulse(1000);assert.equal(statuses(),base+2);
     assert.equal(creates(),1);assert.equal(f.reads,reads,'visibility must not read sensors');assert.equal(timers.size,0,'no visibility timer');
    }else if(name==='visibility-missing'){
     f.native=null;await pulse(10000);assert.equal(creates(),1);await pulse(10000);
     assert.equal(creates(),2);assert(f.native&&f.native.id!==first.id);assert.equal(f.demand,1);
    }else if(name==='visibility-hidden'){
     f.visibilityStatus={visible:false};await pulse(10000);assert.equal(creates(),1);await pulse(10000);
     assert.equal(creates(),2);assert.equal(f.demand,1);assert.equal(host.inspect().desktop.visibilityHealth.repairs,1);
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
   }else if(name==='power-scope-held-settings-deadline'){
    f.settingsReadFailures=1;await start();const due=host.inspect().recovery.retryAt;
    assert.equal(due,currentNow+1000);assert.equal(f.settingsReads,1);
    const publish=(phase,writes,sequence)=>{f.power={...f.power,phase,hardwareWritesAllowed:writes,publicationRevision:sequence,observedNotificationSequence:sequence};f.emit('power.lifecycleChanged',f.power);};
    await advance(100);publish('resuming',false,2);await flush(48);
    assert.equal(timers.size,0,'a closed power gate owns no retry timer');assert.equal(host.inspect().clock.users,0);
    await advance(100);publish('ready',true,3);await flush(48);
    assert.equal(f.settingsReads,1,'same sleep boundary must not spend the next read before its original deadline');
    assert.equal(host.inspect().recovery.retryAt,due);
    await advance(due-currentNow-1);assert.equal(f.settingsReads,1);
    await advance(1);assert.equal(f.settingsReads,2);assert.equal(creates(),1);assert(f.native);assert.equal(timers.size,0);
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
    assert.equal(powerScopeCurrents.length,applies,'publication-only observations do not reapply HUD');assert.equal(f.calls.length,calls);assert.equal(creates(),1);
   }else if(name==='read-retry'){
    f.settingsReadFailures=1;await start();assert.equal(f.settingsReads,1);assert.equal(f.native,null);
    const retryAt=host.inspect().recovery.retryAt;
    f.power={...f.power,publicationRevision:2,observedNotificationSequence:2};f.emit('power.lifecycleChanged',f.power);await flush(48);
    assert.equal(f.settingsReads,1,'same-boundary notification cannot bypass the settings retry deadline');
    assert.equal(host.inspect().recovery.retryAt,retryAt);assert.equal(f.native,null);
    await advance(999);assert.equal(f.settingsReads,1);
    await advance(1);assert.equal(f.settingsReads,2);assert(f.native);assert.equal(f.demand,1);assert.equal(timers.size,0);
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
     f.nativeAvailable=true;await advance(1000);
     if(name==='boot-receipt-inflight-replaced'){
      assert(f.powerScopeEntered,'the matching recovery must reach held carrier IO before replacement');
      f.settings.extensions.bootModesClaimWriteId='replacement-during-io';release();await flush(48);
     }
     if(name==='boot-receipt-saved'){
      assert.equal(creates(),1,'the matching HUD recovery was discarded after its own startup receipt was saved');assert(f.native);
     }else{
      assert.equal(creates(),0,'a retired boot monitor request reached the native carrier');assert.equal(f.native,null);
     }
    }finally{release?.();f.powerScopeHold=false;await flush(48);f.settings=optional;}
   }else if(name==='exhaustion'){
    f.createFailures=99;await start();await advance(1000);await advance(3000);
    assert.equal(creates(),3);assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(timers.size,0);assert.equal(host.inspect().clock.users,1,'only the sensor-free supervision lease remains');assert.equal(host.inspect().recovery.visibilityLease,true);
    f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(48);
    const calls=f.calls.length;for(let i=0;i<1000;i++)f.emit('deckySidebar.updated',{steamKnown:true,steamRunning:false});await flush(48);await advance(60000);
    assert.equal(creates(),3);assert.equal(f.calls.length,calls);assert.equal(f.reads,readsStart);
   }else if(name==='off-cancels'||name==='output-switch'){
    f.createFailures=1;await start();const next=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,...(name==='off-cancels'?{enabled:false}:{output:'rtss'})});
    await m.saveMonitorOutputPreferences(next);const result=await m.monitorOutputCoordinator.apply(next);await flush(48);assert(result.ok);
    await advance(30000);assert.equal(creates(),1);assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(timers.size,0);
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
    const invoke=f.invoke;let release;const checked=[];
    const gate=new Promise(resolve=>{release=resolve});
    f.invoke=async(command,args,options)=>{
     if(command==='power.lifecycle'){const receipt=await invoke(command,args,options);checked.push([receipt.generation,receipt.phase]);await gate;return receipt;}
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
     const continues=name==='settings-wake-confirm'||name==='settings-wake-stays-failed';
     assert.equal(f.settingsReads,continues?5:4,'only the current settings intent may use the final read');
     assert.equal(creates(),name==='settings-wake-confirm'?1:0);
     assert.deepEqual(checked,name==='settings-wake-new-hold'?[[2,'ready'],[3,'suspended']]:[[2,'ready']],
      'one wake confirmation may not start a retry loop or suppress observation of a new hold');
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
 await scenario('Saving an RTSS target withdraws old recovery intent without migrating output before explicit apply',async()=>{
  await freshHost();const existing=f.native,createdBefore=createCount(),start=f.rtssLoads.length;
  const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true,rtssTemplate:'W'});await m.saveMonitorOutputPreferences(selected);await flush(24);
  assert.equal(f.native?.id,existing.id,'persistence alone cannot migrate the current live window');assert.equal(createCount(),createdBefore);assert.deepEqual(f.rtssLoads.slice(start),[]);
  f.native=null;f.emit('desktopHud.closed',{...existing,reason:'synthetic-close-between-save-and-apply'});await flush(48);
  switchTraces.push({name:'saved-target-before-explicit-apply',loads:f.rtssLoads.slice(start),customCreates:createCount()-createdBefore,ownedHud:f.native,demand:f.demand,host:host.inspect()});
  assert.equal(f.native,null,'old custom recovery is obsolete as soon as a different output has been saved');assert.equal(createCount(),createdBefore);assert.deepEqual(f.rtssLoads.slice(start),[]);assert.equal(f.demand,0);
  const applied=await m.monitorOutputCoordinator.apply(selected);await flush(24);assert(applied.ok);assert.equal(f.native,null);assert.equal(f.layout,'YeManOBS-W-1.ovl');assert.deepEqual(f.rtssLoads.slice(start),['W']);
 });
 await scenario('Failed RTSS selection cannot revive the previous custom HUD after a late close and Steam reconnect',async()=>{
  await freshHost();const old=f.native;const createdBefore=createCount(),start=f.rtssLoads.length;
  f.delayCloseEvent=true;f.failRtssLoad=true;
  const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true,rtssTemplate:'W'});await m.saveMonitorOutputPreferences(selected);
  const failed=await m.monitorOutputCoordinator.apply(selected);await flush(24);
  assert(!failed.ok);assert.equal(failed.phase,'show-rtss');assert.equal(f.native,null);
  const late=f.closedEvents.splice(0);assert.equal(late.length,1);assert.equal(late[0].id,old.id);
  for(const event of late)f.emit('desktopHud.closed',event);f.extension.connected(peer);await flush(48);
  switchTraces.push({name:'failed-target-with-late-close',result:failed,loads:f.rtssLoads.slice(start),customCreates:createCount()-createdBefore,ownedHud:f.native,host:host.inspect()});
  assert.equal(f.native,null,'saved RTSS intent must not be replaced by a stale custom-output recovery');
  assert.equal(createCount(),createdBefore);assert.deepEqual(f.rtssLoads.slice(start),['W']);
  f.delayCloseEvent=false;f.failRtssLoad=false;const retry=await m.monitorOutputCoordinator.apply(selected);await flush(24);assert(retry.ok);assert.equal(f.native,null);assert.equal(f.layout,'YeManOBS-W-1.ovl');assert.deepEqual(f.rtssLoads.slice(start),['W','W'],'failed target followed by explicit retry has no automatic off or extra load');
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
 await scenario('A pre-existing availability wait cannot reapply RTSS after an explicit RTSS switch already completed',async()=>{
  await freshHost();f.delayCloseEvent=true;const renewed=await m.monitorOutputCoordinator.apply(m.normalizeMonitorOutput({output:'ymcc',enabled:true,ymccCarrier:'desktop'}));await flush(24);assert(renewed.ok);f.delayCloseEvent=false;const earlierClosed=f.closedEvents.splice(0);assert.equal(earlierClosed.length,1);
  const crashed=f.native;f.native=null;let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=2;
  f.emit('desktopHud.closed',{...crashed,reason:'synthetic-unexpected-close'});await flush(12);assert.equal(f.statusHolds,0,'availability and reconciliation must both reach the held native query');
  const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true,rtssTemplate:'L'}),start=f.rtssLoads.length;
  await m.saveMonitorOutputPreferences(selected);const applied=await m.monitorOutputCoordinator.apply(selected);await flush(24);assert(applied.ok);assert.deepEqual(f.rtssLoads.slice(start),['L']);
  for(const event of earlierClosed)f.emit('desktopHud.closed',event);release();await flush(48);
  switchTraces.push({name:'deferred-reconcile-after-successful-switch',result:applied,loads:f.rtssLoads.slice(start),ownedHud:f.native,host:host.inspect()});
  assert.equal(f.native,null);assert.deepEqual(f.rtssLoads.slice(start),['L'],'stale reconciliation must not run another full RTSS load');
 });
 await scenario('Appearance edits during a pending native availability query still restore the current custom output once',async()=>{
  await freshHost();const crashed=f.native,createdBefore=createCount();f.native=null;let release;f.statusGate=new Promise(resolve=>{release=resolve});f.statusHolds=2;
  f.emit('desktopHud.closed',{...crashed,reason:'synthetic-unexpected-close-before-appearance-edit'});await flush(12);assert.equal(f.statusHolds,0);
  const appearance=m.normalizeMonitorOutput({...f.settings.rtss.monitorOutput,ymcc:{...f.settings.rtss.monitorOutput.ymcc,opacity:.37}});await m.saveMonitorOutputPreferences(appearance);
  release();await flush(48);
  switchTraces.push({name:'current-custom-appearance-during-recovery',customCreates:createCount()-createdBefore,ownedHud:f.native,demand:f.demand,host:host.inspect()});
  assert(f.native,'canceling stale output intent must not cancel current custom recovery after a harmless appearance edit');assert.equal(createCount(),createdBefore+1);assert.equal(f.demand,1);
 });

 for(const saved of [true,false])await scenario('OFF after failed backend start releases the owned desktop with '+(saved?'verified offline RTSS save':'unconfirmed RTSS save'),async()=>{
  await freshHost();const old=f.native,createdBefore=createCount(),start=f.rtssLoads.length,starts=f.backendStarts;
  f.rtss=false;f.failRtssStart=true;const selected=m.normalizeMonitorOutput({output:'rtss',enabled:true});await m.saveMonitorOutputPreferences(selected);
  const failed=await m.monitorOutputCoordinator.apply(selected);await flush(24);assert(!failed.ok);assert.equal(failed.phase,'rtss-backend');assert(f.native,'failed preflight preserves current native window');
  const disabled=m.normalizeMonitorOutput({...selected,enabled:false});await m.saveMonitorOutputPreferences(disabled);
  let closed;f.failRtssOff=!saved;try{closed=await m.monitorOutputCoordinator.apply(disabled);await flush(24);}finally{f.failRtssOff=false;}
  switchTraces.push({name:saved?'backend-failure-then-off':'backend-failure-then-off-unconfirmed',failed,closed,backendStarts:f.backendStarts-starts,loads:f.rtssLoads.slice(start),native:f.native,demand:f.demand,host:host.inspect()});
  assert.equal(f.native,null,'OFF must release the known native owner even when RTSS is unavailable');assert.equal(f.demand,0);assert.equal(closed.ok,saved);
  assert.equal(closed.applied,saved?'off':'unknown');assert.equal(closed.phase,saved?'done':'hide-rtss');
  assert.equal(f.backendStarts-starts,1,'OFF cannot try to start the failed backend again');assert.equal(f.rtss,false);assert.deepEqual(f.rtssLoads.slice(start),['off']);
  f.emit('desktopHud.closed',{...old,reason:'late-owned-close-after-off'});f.extension.connected(peer);await flush(48);assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(createCount(),createdBefore);
 });

 await scenario('RTSS OFF closes the registered HUD before awaiting RTSS acknowledgement',async()=>{
  await freshHost();const closing=f.native,createdBefore=createCount(),loads=f.rtssLoads.length;let release;f.rtssOffGate=new Promise(resolve=>{release=resolve});
  try{
   const disabled=m.normalizeMonitorOutput({output:'rtss',enabled:false});await m.saveMonitorOutputPreferences(disabled);let settled=false;
   const pending=m.monitorOutputCoordinator.apply(disabled).then(result=>{settled=true;return result});await flush(24);
   const immediate={native:f.native,demand:f.demand,settled,rtssLoads:f.rtssLoads.slice(loads)};
   release();const result=await pending;await flush(24);
   switchTraces.push({name:'owned-close-before-capability-IO',immediate,result,ownedHud:f.native,demand:f.demand,host:host.inspect()});
   assert.equal(immediate.native,null,'known owner must close before RTSS acknowledges OFF');assert.equal(immediate.demand,0);assert.equal(immediate.settled,false,'a closed native owner alone is not full output confirmation');assert.deepEqual(immediate.rtssLoads,['off']);
   assert(result.ok);assert.equal(result.applied,'off');assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(createCount(),createdBefore);
   f.emit('desktopHud.closed',{...closing,reason:'late-close-after-held-capability-query'});await flush(24);assert.equal(f.native,null);
  }finally{release();f.rtssOffGate=null;}
 });
 const report={ok:regressionFailures.length===0,passed:cases.length,failed:regressionFailures.length,failures:regressionFailures,switchTraces,cases,actualAppChanged:false,actualSteamWindow:false,scope:'Exact production host/coordinator/router/clock/relay/desktop owner with explicitly synthetic HWND, native cache and authenticated-plugin receipts. Not desktop/Steam pixel acceptance.'};emitArtifact('HOST-OPTIONAL-STEAM-SELFTEST.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(regressionFailures.length)process.exitCode=2;
 }
 if(startupOnly||withStartup&&!process.exitCode)await runStartup();
}finally{host?.stop();await flush();delete globalThis.__hudHostTest;delete globalThis.window}
