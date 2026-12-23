import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
// Production monitor action/output coordinator/HUD host and current data model.
// Only native/window/settings/sensor IO boundaries are synthetic; no installed state is changed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createRequire} from 'node:module';
const root=path.resolve(import.meta.dirname,'..');
const requestedOutput=process.env.YMCC_DECKY_ARTIFACT_ROOT;
assert(requestedOutput===undefined||requestedOutput.trim(),'Decky fixture output must not be blank');
const validation=requestedOutput===undefined?null:displayOwnerDirectory(path.join(displayOwnerDirectory(requestedOutput),'validation'));
const receiptPath=validation?path.join(validation,'DECKY-MONITOR-OUTPUT-INTEGRATION.json'):null;
if(receiptPath&&fs.lstatSync(receiptPath,{throwIfNoEntry:false}))throw Error('Decky integration receipt already exists');
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const f={settings:{rtss:{}},events:new Map(),calls:[],native:null,nextId:1,extension:null,rtss:true,layout:'Empty.ovl',demand:0,reads:0,steamShown:false,steamPresence:true,steamPosition:0,saves:[],failCreate:false,
  emit(name,args){for(const fn of this.events.get(name)??[])fn(args);}};
const now=Date.now(),runId='c'.repeat(32),peer={connection:'1',runId,connected:true};
const game={appId:480,gameId:'480',browserGameId:'480',overlayTitle:'SP Overlay: 2/3/4',overlayPid:2,overlayBrowserId:3,ownerBrowserId:5,overlayBrowserType:4,overlayNativeAppId:480};
f.snapshot={top:{ts:now,cpuUsage:32,tempC:54,coreUsage:[10,20,30,40],coreClocks:[4.1,4.2,4.3,4.4],cpuFreqMhz:4100,cpuVoltageV:1.15,hwDown:false,fileReadMBps:38.5,fileWriteMBps:1.7,fileSystemTs:now,fileSystemSource:'windows-filesystem-disk-activity',ramUsedGB:12,ramTotalGB:32},fps:{ts:now,pid:480,fpsSource:'hwinfo-presented',fpsObservedAt:now,fps:120,fps1:95,gpu:64},hwDown:false};
globalThis.__deckyMonitorOutputTest=f;globalThis.window=Object.assign(new EventTarget(),{setTimeout,clearTimeout});
globalThis.document={visibilityState:"visible",createElement(){return {}},addEventListener(){},removeEventListener(){}};
const mocks={
 // monitorOutput -> bootModeModel imports tier converters. A HUD action
 // must never touch them or initialize the performance/hardware owners.
 'src/bridge/performanceSchedule.ts':`export function snapshotPerformanceSchedule(){throw Error('Unexpected HUD performance conversion')} export const continuousControlsFromSchedule=snapshotPerformanceSchedule;`,
 'src/bridge/ipc.ts':`export class IpcRemoteError extends Error{} export class IpcPostError extends Error{} export const isNativeRuntime=true;export const invoke=(command,args)=>globalThis.__deckyMonitorOutputTest.invoke(command,args);export function on(name,fn){const f=globalThis.__deckyMonitorOutputTest;const set=f.events.get(name)||new Set();f.events.set(name,set);set.add(fn);return()=>set.delete(fn)}`,
 'src/bridge/settingsRepository.ts':`export class SettingsPowerSuperseded extends Error{} export class MonitorUnderlayWriteConflict extends Error{} export function cachedBootStartupReceiptOwner(){} export async function loadSettings(){return structuredClone(globalThis.__deckyMonitorOutputTest.settings)} export async function loadScopedSettings(scope){scope.check();return loadSettings()} export async function readPersistedMonitorOutput(scope){scope.check();return readSettingsSection('rtss').then(section=>section.monitorOutput)} export async function updateSettings(edit){const f=globalThis.__deckyMonitorOutputTest;const next=structuredClone(f.settings);edit(next);f.settings=next} export async function updateSettingsWithReceipt(edit,select){await updateSettings(edit);return select(await loadSettings())} export async function updateMonitorEditorWithReceipt(){throw Error('Unexpected editor write')} export async function updateMonitorUnderlayWithReceipt(){throw Error('Unexpected underlay write')} export async function readSettingsSection(name){return structuredClone(globalThis.__deckyMonitorOutputTest.settings[name]||{})}export async function saveSettingsSection(name,patch){const f=globalThis.__deckyMonitorOutputTest;f.saves.push({name,patch:structuredClone(patch)});const current=f.settings[name]||{};f.settings[name]={...current,...structuredClone(patch),...(patch.monitorOutput?{monitorOutput:{...current.monitorOutput,...structuredClone(patch.monitorOutput)}}:{})}}`,
 'src/bridge/yeman.ts':`const f=()=>globalThis.__deckyMonitorOutputTest;export async function rtssRunning(){return f().rtss}export async function toggleRtss(show){f().calls.push(['rtss-background',show]);if(!show)throw Error('Unexpected RTSS stop');f().rtss=show}export async function readRtssMonitorState(check){const layout=await readOverlayLayout();return {layout,visible:check?.(layout)===false?null:await monitorOn(layout)}};export async function readOverlayLayout(){return f().layout};export async function monitorOn(layout){return !!layout&&layout!=="Empty.ovl"}export async function setOverlayLayout(v){f().calls.push(['rtss-layout',v]);f().layout=v==='off'?'Empty.ovl':({W:'YeManOBS-W-1.ovl',L:'YeManOBS-L-1.ovl',J:'YeManOBS-JJ-1.ovl'})[v];return {mode:'live'}}export async function readRtssZoom(){return 5}`,
 'src/bridge/monitorData.ts':`const f=()=>globalThis.__deckyMonitorOutputTest;export function acquireMonitorDemand(){f().demand++;let closed=false;return()=>{if(!closed){closed=true;f().demand--}}}export async function readMonitorSnapshot(){f().reads++;return f().snapshot}export function subscribeMonitorSnapshot(fn){fn(f().snapshot);return()=>{}}export const subscribeMonitorHudSnapshot=subscribeMonitorSnapshot;export function isOwnedMonitorDisplaySnapshot(){return false} export function subscribeMonitorTdpState(fn){fn(null);return()=>{}}export function acceptPublishedMonitorSnapshot(){}`,
 'src/bridge/deckyMirrorExtensions.ts':`export function registerDeckyMirrorExtension(ext){globalThis.__deckyMonitorOutputTest.extension=ext;return()=>{globalThis.__deckyMonitorOutputTest.extension=null}}`,
};
const entry=`export {startMonitorHudHost} from './src/bridge/monitorHudHost';export {createMonitorMirrorActions} from './src/bridge/deckyMonitorActions';export {normalizeMonitorOutput,HUD_LAYOUTS,HUD_METRICS} from './src/bridge/monitorHudModel';export {readMonitorOutputPreferences,saveMonitorOutputPreferences,monitorOutputCoordinator} from './src/bridge/monitorOutput';export {saveSettingsSection} from './src/bridge/settingsRepository';export {admitHudFrame} from './src/bridge/monitorHudProtocol';export {hudWirePreferences,hudWireData} from './src/bridge/monitorHudWire';export {admitDesktopHudFrame} from './src/bridge/desktopHudProtocol';export {captureSharedPowerPublicationPermit,onSharedPowerLifecycle} from './src/bridge/powerLifecycleState';`;
const b=await build({stdin:{contents:entry,loader:'ts',resolveDir:root},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'inert-native-boundaries',setup(build){build.onLoad({filter:/\.ts$/},args=>{const name=path.relative(root,args.path).replaceAll('\\','/');return mocks[name]?{contents:mocks[name],loader:'ts',resolveDir:path.dirname(args.path)}:undefined;});}}]});
const bundle=b.outputFiles[0].text+'\n//# sourceURL=decky-monitor-output-under-test.mjs\n';
const m=await import(`data:text/javascript;base64,${Buffer.from(bundle).toString('base64')}`),cases=[];
const flush=async()=>{for(let i=0;i<24;i++)await new Promise(resolve=>setImmediate(resolve));};
const steamFrames=[],desktopFrames=[];
f.invoke=async(command,args={})=>{
 f.calls.push([command,args]);
 if(command==='monitorNotice.status')return {leaseProtocol:1,available:false,recoveryBlocked:true,id:0};
 if(command==='sys.info')return {};
 if(command==='power.lifecycle')return structuredClone(monitorPower);
 if(command==='diagnostics.frontendTrace'||command==='monitor.gamepadStatus.set')return true;
 if(command==='desktopHud.status')return {available:true,id:f.native?.id??0,nonce:f.native?.nonce};
 if(command==='desktopHud.create'){if(f.failCreate)throw Error('Synthetic native create unavailable');assert.equal(args.scope,'global');assert.equal(args.pid,undefined);const value={id:f.nextId++,nonce:args.nonce};f.native=value;queueMicrotask(()=>f.emit('desktopHud.ready',value));return value;}
 if(command==='desktopHud.frame'){const admitted=m.admitDesktopHudFrame(args.frame,args.hudId,args.nonce,Date.now(),-1);assert.ok(admitted,'Current desktop monitor schema must be admitted');desktopFrames.push(admitted);queueMicrotask(()=>f.emit('desktopHud.painted',{id:args.hudId,nonce:args.nonce,seq:args.frame.seq}));return true;}
 if(command==='desktopHud.close'){const own=f.native;if(own){assert.equal(args.hudId,own.id);assert.equal(args.nonce,own.nonce);f.native=null;queueMicrotask(()=>f.emit('desktopHud.closed',own));}return true;}
 if(command==='monitor.hudPulse.set'||command==='monitor.hudPulse.ack')return true;
 if(command==='deckySidebar.get')return {steamKnown:true,steamRunning:f.steamPresence};
 if(command==='steam.settings.get')return {ok:true,available:true,pending:false,via:'live',liveConfirmed:true,applicationConfirmed:true,position:f.steamPosition,detail:4,scale:1,saturation:1,opacity:.86};
 if(command==='steam.settings.set'){f.steamPosition=args.monitor.position;return {ok:true,available:true,pending:false,via:'live',liveConfirmed:true,applicationConfirmed:true,...args.monitor};}
 if(command==='deckySidebar.mirrorReply'){
  const frame=args.message;if(frame.type==='hud'){assert.equal(args.connection,peer.connection);const admitted=m.admitHudFrame(frame,runId,Date.now(),-1);assert.ok(admitted,'Current Steam monitor schema must be admitted');steamFrames.push(admitted);f.steamShown=frame.show;
   queueMicrotask(()=>f.extension?.request({...peer,request:{runId,command:'hud.ack',ok:true,status:{capable:true,game,shown:frame.show,hiddenConfirmed:!frame.show,session:frame.session,operation:frame.operation,reason:''}}}));}
  return true;
 }
 throw Error('Unexpected test IO '+command);
};
const originalOther={frameLimitAc:60,frameLimitDc:30,rtssStartup:true};
f.settings.rtss={...originalOther,monitorOutput:m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'desktop',steamPosition:4,rtssTemplate:'L',ymcc:{layout:'tactical',scale:1.4,position:6,fields:Object.fromEntries(m.HUD_METRICS.map(metric=>[metric.id,true])),opacity:.67,hideUnavailable:false}})};
const monitorPower={known:true,inputReady:true,notificationPending:false,generation:1,phase:'ready',hardwareWritesAllowed:true,suspendSerial:0,observedNotificationSequence:0,publicationRevision:1};
const actions=m.createMonitorMirrorActions({allowed:()=>true,power:async()=>monitorPower,
 capturePower:m.captureSharedPowerPublicationPermit,scope:()=>m.captureSharedPowerPublicationPermit()?.operationKey??null,
 observePower:listener=>m.onSharedPowerLifecycle(snapshot=>{f.calls.push([`recovery:${snapshot.phase}:${snapshot.scopeReadbackPending}:${m.captureSharedPowerPublicationPermit()?.operationKey}`]);listener(snapshot);},{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true}),observePreferences:()=>()=>{},
 read:()=>m.readMonitorOutputPreferences(),save:async(enabled,_permit,accept)=>{await m.saveSettingsSection('rtss',{monitorOutput:{enabled}});const committed=await m.readMonitorOutputPreferences();await f.saveReceiptGate;accept(committed);if(!_permit.current())throw Error('fixture save receipt power retired');},
 apply:(prefs,permit,current)=>{const applied=m.monitorOutputCoordinator.applyScoped(prefs,permit,current);f.observeApply?.(applied);return applied;}});
let host;
async function toggle(enabled){const current=await m.readMonitorOutputPreferences();return actions.execute({enabled},{generation:1,checkpoint(){},controlAdmission:{monitor:JSON.stringify(current)}});}
async function check(name,fn){await fn();cases.push(name);}
async function saveOff(extra){const current=await m.readMonitorOutputPreferences();const prefs=m.normalizeMonitorOutput({...current,...extra,enabled:false});await m.saveMonitorOutputPreferences(prefs);assert((await m.monitorOutputCoordinator.apply(prefs)).ok);await flush();return prefs;}
try{
 host=m.startMonitorHudHost();await host.ready();await flush();
 await check('Current host restores original enabled desktop monitor with one shared demand and admits the new frame schema',()=>{assert(f.native);assert.equal(f.demand,1);assert.equal(host.inspect().carrier,'desktop');assert.equal(desktopFrames.at(-1).preferences.ymcc.layout,'verticalLedger');assert.equal(desktopFrames.at(-1).data.values.fps,120);assert.equal(desktopFrames.at(-1).data.values.diskRead,38.5);});
 const original=await m.readMonitorOutputPreferences();
 await check('Decky OFF reaches the real coordinator, closes owned output and releases sample/clock users',async()=>{const result=await toggle(false);await flush();assert.equal(result.saved,true);assert.equal(result.applied,true);assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(host.inspect().clock.users,0);assert.deepEqual(await m.readMonitorOutputPreferences(),{...original,enabled:false});});
 await check('Decky ON reaches the real coordinator and restores chosen new template without resetting monitor appearance or FPS limits',async()=>{const result=await toggle(true);await flush();assert.equal(result.saved,true);assert.equal(result.applied,true);assert(f.native);assert.equal(f.demand,1);assert.deepEqual(await m.readMonitorOutputPreferences(),original);assert.deepEqual(f.saves.filter(row=>Object.keys(row.patch.monitorOutput??{}).length===1).map(row=>row.patch),[{monitorOutput:{enabled:false}},{monitorOutput:{enabled:true}}]);for(const [key,value]of Object.entries(originalOther))assert.equal(f.settings.rtss[key],value);});
 for (const readyFirst of [false,true]) {
 if (readyFirst) { assert((await toggle(true)).applied); await flush(); }
 await check(`Decky OFF committed before sleep closes the same HUD when Ready arrives ${readyFirst?'before':'after'} the save receipt`,async()=>{
  const owned=f.native;
  const closeCount=()=>f.calls.filter(([cmd])=>cmd==='desktopHud.close').length;
  const before=closeCount(), writes=f.saves.length;
  const {suspendSerial:oldSerial,observedNotificationSequence:oldSequence,publicationRevision:oldRevision}=monitorPower;
  const serial=oldSerial+1;
  let release;
  const applyResult=new Promise((resolve,reject)=>{f.observeApply=applied=>applied.then(resolve,reject);});
  f.saveReceiptGate=new Promise(resolve=>{release=resolve;});
  const pending=toggle(false);
  try{
   await flush();
   assert.equal(f.saves.length,writes+1);
   assert.equal(f.settings.rtss.monitorOutput.enabled,false);
   Object.assign(monitorPower,{phase:'suspended',hardwareWritesAllowed:false,suspendSerial:serial,observedNotificationSequence:oldSequence+1,publicationRevision:oldRevision+1});
   f.emit('power.lifecycleChanged',structuredClone(monitorPower));await flush();
   const publishReady=async()=>{
    Object.assign(monitorPower,{phase:'ready',hardwareWritesAllowed:true,
     observedNotificationSequence:oldSequence+2,publicationRevision:oldRevision+2});
    f.emit('power.lifecycleChanged',structuredClone(monitorPower));await flush();
    assert.deepEqual(m.captureSharedPowerPublicationPermit()?.wire.powerScope,[1,serial,oldSequence+2]);
   };
   if(readyFirst) await publishReady();
   assert.deepEqual(f.native,owned);assert.equal(closeCount(),before);
   release();
   const receipt=await pending;
   assert(receipt.saved&&receipt.pending);
   if(!readyFirst){
    assert.deepEqual(f.native,owned);assert.equal(closeCount(),before);
    await publishReady();
   }
   const timeout=new AbortController();
   const applied=await Promise.race([applyResult,delay(1500,null,{signal:timeout.signal})])
    .finally(()=>timeout.abort());
   assert.equal(applied?.ok,true,JSON.stringify({applied,host:host.inspect(),commands:f.calls.slice(-35).map(([cmd])=>cmd)}));
   assert.equal(f.native,null);assert.equal(closeCount(),before+1);
   const [,args]=f.calls.findLast(([cmd])=>cmd==='desktopHud.close');
   assert.equal(args.hudId,owned.id);assert.equal(args.nonce,owned.nonce);
   assert.deepEqual(args.powerScope,[1,serial,oldSequence+2]);assert.equal(args.powerPublicationRevision,oldRevision+2);
   assert.equal(f.saves.length,writes+1);assert.equal(f.demand,0);
  }finally{release();f.saveReceiptGate=undefined;f.observeApply=undefined;await pending.catch(()=>{});}
 });
 }
 await saveOff({ymccCarrier:'steam-preferred'});
 const applyInternalSteam=enabled=>{
  const permit=m.captureSharedPowerPublicationPermit();assert(permit);
  return m.monitorOutputCoordinator.applyScoped(m.normalizeMonitorOutput({ ...f.settings.rtss.monitorOutput,
   enabled, output:'ymcc', ymccCarrier:'steam-preferred' }),permit,()=>permit.current());
 };
 f.extension.connected(peer);f.extension.request({...peer,request:{runId,command:'hud.status',status:{capable:true,game,shown:false,hiddenConfirmed:true,session:null,operation:0,reason:''}}});await flush();
 await check('Internal Steam carrier admits a HUD frame and waits for first-paint acknowledgement',async()=>{const result=await applyInternalSteam(true);await flush();assert.equal(result.ok,true);assert.equal(host.inspect().carrier,'steam',JSON.stringify({result,steam:host.inspect().steam,commands:f.calls.slice(-30).map(([c])=>c)}));assert.equal(f.steamShown,true);assert.equal(f.native,null);assert.equal(f.demand,1);const frame=steamFrames.findLast(frame=>frame.show);assert.equal(frame.preferences.ymcc.layout,'verticalLedger');assert.equal(frame.data.values.fps,120);assert.equal(frame.data.values.diskRead,38.5);assert(Buffer.byteLength(JSON.stringify(frame))<=65536);});
 await check('Internal Steam carrier closes its HUD while RTSS runs',async()=>{const result=await applyInternalSteam(false);await flush();assert.equal(result.ok,true);assert.equal(f.steamShown,false);assert.equal(f.demand,0);assert.equal(f.rtss,true);});
 await check('Every current HUD template and extended metric selection remains accepted by the Steam protocol',async()=>{const sample=steamFrames.findLast(frame=>frame.show);assert(sample);for(const layout of m.HUD_LAYOUTS){const frame={...sample,expiresAt:Date.now()+6000,preferences:m.normalizeMonitorOutput({...sample.preferences,ymcc:{...sample.preferences.ymcc,layout:layout.value,fields:Object.fromEntries(m.HUD_METRICS.map(metric=>[metric.id,true]))}})};assert.ok(m.admitHudFrame(frame,runId,Date.now(),-1),layout.value);assert(Buffer.byteLength(JSON.stringify(frame))<65536);}});
 await check('Largest accepted custom background plus all new metrics stays within the native/Decky message limit',()=>{const sample=steamFrames.findLast(frame=>frame.show),prefix='data:image/webp;base64,';const image=prefix+'A'.repeat(Math.floor((45000-prefix.length)/4)*4);const preferences=m.normalizeMonitorOutput({...sample.preferences,ymcc:{...sample.preferences.ymcc,fields:Object.fromEntries(m.HUD_METRICS.map(metric=>[metric.id,true])),underlayPreset:'custom',underlayImage:image}});assert.equal(preferences.ymcc.underlayImage,image);const frame={...sample,expiresAt:Date.now()+6000,preferences:m.hudWirePreferences(preferences),data:m.hudWireData(sample.data,preferences)};assert.equal(m.admitHudFrame(frame,runId,Date.now(),-1)?.preferences.ymcc.underlayImage,image);assert(Buffer.byteLength(JSON.stringify(frame))<=65536);});
 await saveOff({output:'rtss'});
 await check('Decky migrates legacy RTSS output to the desktop classic HUD without reactivating the old overlay',async()=>{
  const migrated=await m.readMonitorOutputPreferences();
  assert.equal(migrated.output,'ymcc');assert.equal(migrated.ymccCarrier,'desktop');
  assert.equal(migrated.ymcc.layout,'rtssClassic');assert.equal(migrated.rtssTemplate,'L');
  assert((await toggle(true)).applied);await flush();
  assert.equal(host.inspect().carrier,'desktop');assert(f.native);assert.equal(f.demand,1);
  assert.equal(f.layout,'Empty.ovl');assert.equal(f.steamShown,false);
  assert((await toggle(false)).applied);await flush();
  assert.equal(f.native,null);assert.equal(f.demand,0);assert.equal(f.layout,'Empty.ovl');assert.equal(f.rtss,true);
  const off=await m.readMonitorOutputPreferences();
  assert.equal(off.ymcc.layout,'rtssClassic');assert.equal(off.rtssTemplate,'L');
 });
 await saveOff({output:'steam'});
 await check('Legacy Steam native selection maps to the desktop HUD in Decky',async()=>{const migrated=await m.readMonitorOutputPreferences();assert.equal(migrated.output,'ymcc');assert.equal(migrated.ymccCarrier,'desktop');assert.equal(migrated.steamPosition,4);assert((await toggle(true)).applied);await flush();assert.equal(host.inspect().carrier,'desktop');assert.equal(f.steamShown,false);assert.equal(f.steamPosition,0);assert((await toggle(false)).applied);await flush();assert.equal(f.steamShown,false);assert.equal(f.steamPosition,0);assert.equal(f.demand,0);});
 await saveOff({output:'ymcc',ymccCarrier:'desktop'});f.failCreate=true;
 await check('A display failure keeps accepted ON saved, reports pending and never invents an applied state',async()=>{const result=await toggle(true);await flush();assert.equal(result.saved,true);assert.equal(result.applied,false);assert.equal(result.pending,true);assert.equal((await m.readMonitorOutputPreferences()).enabled,true);assert.equal(f.native,null);});
 f.failCreate=false;await toggle(false);await flush();
 await check('Decky integration never writes unrelated frame limits or shuts RTSS down',()=>{for(const [key,value]of Object.entries(originalOther))assert.equal(f.settings.rtss[key],value);assert.equal(f.calls.some(([cmd,value])=>cmd==='rtss-background'&&value===false),false);});
 host.stop();await flush();host=null;
 await check('Host stop removes extension and every native event listener and releases all data users',()=>{assert.equal(f.extension,null);assert.equal(f.demand,0);assert([...f.events.values()].every(set=>set.size===0));});
 const report={passed:cases.length,cases,currentLayouts:m.HUD_LAYOUTS.map(layout=>layout.value),currentMetrics:m.HUD_METRICS.map(metric=>metric.id),actualProductionAction:true,actualOutputCoordinator:true,actualHudHostAndProtocols:true,nativeWindowReceiptsSynthetic:true,actualSteam:false,realConfigWrites:0,hardwareWrites:0};
 if(validation){
   fs.mkdirSync(validation,{recursive:true});
   displayOwnerDirectory(validation);
   fs.writeFileSync(receiptPath,JSON.stringify(report,null,2),{flag:'wx'});
 }
 console.log(JSON.stringify(report,null,2));
}finally{actions.stop();host?.stop();await flush();delete globalThis.__deckyMonitorOutputTest;delete globalThis.window;delete globalThis.document;}
