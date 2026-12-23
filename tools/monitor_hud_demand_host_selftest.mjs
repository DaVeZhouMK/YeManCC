// Production HUD host, coordinator, sample source, clock and unified demand hub.
// Native windows/receipts are synthetic. No hardware, process or filesystem IO.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const requestedOut=process.env.YMCC_HUD_DEMAND_OUT;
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
if(out){verifyOut();assert(!fs.existsSync(out),'Output directory must be new');}
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const mocks={
 // Boot-mode normalization imports the scheduler. No scheduling is allowed here.
 'src/bridge/performanceSchedule.ts':`
  export function continuousControlsFromSchedule(){throw Error('Unexpected schedule read')}
  export function snapshotPerformanceSchedule(){throw Error('Unexpected schedule snapshot')}`,
 // Transient notifications have separate consumer/renderer coverage; this fixture
 // isolates the persistent HUD data-demand and output-coordinator lifecycle.
 'src/bridge/monitorNoticeHost.ts':`export function startMonitorNoticeHost(){return {ready(){},update(){},stop(){}}}`,
 'src/bridge/ipc.ts':`export const isNativeRuntime=true;
  export class IpcRemoteError extends Error {}
  export class IpcPostError extends Error {}
  export const invoke=(command,args,options)=>globalThis.__hudDemandHost.invoke(command,args,options);
  export function on(name,fn){const f=globalThis.__hudDemandHost;const listeners=f.events.get(name)||new Set();f.events.set(name,listeners);listeners.add(fn);return()=>listeners.delete(fn)}`,
 'src/bridge/api.ts':`export const fs={readTextFile(){throw Error('No compatibility file reads')}};export const windowApi={};`,
 'src/bridge/settingsRepository.ts':`export async function updateSettings(edit){edit(globalThis.__hudDemandHost.settings)}export async function readSettingsSection(name){return structuredClone(globalThis.__hudDemandHost.settings[name]||{})}
  export async function loadSettings(){return structuredClone(globalThis.__hudDemandHost.settings)}
  export const loadScopedSettings=loadSettings;
  export class SettingsPowerSuperseded extends Error{}
  export function updateSettingsWithReceipt(){throw Error('Unexpected generic receipt write')}
  export async function readPersistedMonitorOutput({check,powerScope,powerPublicationRevision}){
   const f=globalThis.__hudDemandHost;check();f.placementReads=(f.placementReads??0)+1;
   f.placementReadPermits??=[];
   f.placementReadPermits.push({powerScope:[...powerScope],powerPublicationRevision});
   const output=structuredClone(f.settings.rtss.monitorOutput);
   await f.beforePlacementReadReceipt?.();check();return output;
  }
  export function cachedBootStartupReceiptOwner(){return null}
  export class MonitorUnderlayWriteConflict extends Error{}
  export async function updateMonitorEditorWithReceipt(edit,select,confirm,power){
   const f=globalThis.__hudDemandHost,next=structuredClone(f.settings);power?.check();edit(next);
   if(power){
    f.placementWrites??=[];f.placementWrites.push({powerScope:[...power.powerScope],powerPublicationRevision:power.powerPublicationRevision});
    if(f.beforePlacementPersist){const before=f.beforePlacementPersist;f.beforePlacementPersist=undefined;before();}
    power.check();
   }
   const selected=select(next);
   if(f.alterPlacementReceipt){
    f.alterPlacementReceipt=false;
    selected.gamepadStatusPosition={...selected.gamepadStatusPosition,x:.91};
   }
   if(!confirm(selected))throw Error('Editor receipt mismatch');
   f.settings=next;if(power)await f.afterPlacementPersist?.();return structuredClone(selected);
  }
  export function updateMonitorUnderlayWithReceipt(){throw Error('Unexpected underlay receipt write')}
  export async function saveSettingsSection(name,patch){Object.assign(globalThis.__hudDemandHost.settings[name],structuredClone(patch))}`,
 'src/bridge/yeman.ts':`const f=()=>globalThis.__hudDemandHost;export async function rtssRunning(){return true}
  export async function toggleRtss(show){assertRtss(show)}function assertRtss(show){if(!show)throw Error('RTSS must remain in background')}
  export async function readRtssMonitorState(check){const layout=await readOverlayLayout();return {layout,visible:check?.(layout)===false?null:await monitorOn(layout)}};export async function readOverlayLayout(){return f().layout};export async function monitorOn(layout){return !!layout&&layout!=="Empty.ovl"}
  export async function setOverlayLayout(v){f().layout=v==='off'?'Empty.ovl':({W:'YeManOBS-W-1.ovl',L:'YeManOBS-L-1.ovl',J:'YeManOBS-JJ-1.ovl'})[v];return {mode:'live'}}
  export async function readRtssZoom(){return 5}export async function detectCpuName(){return 'Fixture CPU'}`,
 'src/bridge/monitorAppliedTdp.ts':`export function advanceMonitorTdpDisplay(){}
  export function subscribeMonitorTdpState(fn){fn(null);return()=>{}}`,
 'src/bridge/monitorGameLogo.ts':`export function subscribeMonitorGameLogo(){throw Error('No logo acquisition in this fixture')}`,
 'src/bridge/deckyMirrorExtensions.ts':`export function registerDeckyMirrorExtension(ext){globalThis.__hudDemandHost.extension=ext;return()=>{globalThis.__hudDemandHost.extension=null}}`,
};
const f={settings:{rtss:{}},events:new Map(),calls:[],native:null,nextId:1,extension:null,layout:'Empty.ovl',actual:{top:false,fps:false},seq:0,
 emit(name,args){for(const fn of this.events.get(name)||[])fn(args)}};
f.power={known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,suspendSerial:1};
const timers=new Map();let timerId=0;
globalThis.__hudDemandHost=f;
globalThis.document=Object.assign(new EventTarget(),{visibilityState:'visible',createElement(){return {content:{}}}});
globalThis.window=Object.assign(new EventTarget(),{setTimeout(fn,ms){const id=++timerId;timers.set(id,{fn,ms});return id},clearTimeout(id){timers.delete(id)}});
f.invoke=async(command,args={},options)=>{
 f.calls.push({command,args});
 if(command==='power.lifecycle')return f.power;
 if(command==='sys.info')return f.readCpuName ? f.readCpuName(options?.signal) : {cpuName:'Fixture CPU'};
 if(command==='diagnostics.frontendTrace')return true;
 if(command==='monitor.gamepadStatus.set'){
  assert.equal(typeof args.enabled,'boolean');
  if(args.enabled){
   assert.deepEqual(args.powerScope,[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence]);
   assert.equal(args.powerPublicationRevision,f.power.publicationRevision);
   if(f.deferNextGamepadStatus){const defer=f.deferNextGamepadStatus;delete f.deferNextGamepadStatus;return defer(options);}
  }
  return true;
 }
 if(command==='desktopHud.status')return {available:true,id:f.native?.id??0,nonce:f.native?.nonce};
 if(command==='desktopHud.create'){assert.equal(args.scope,'global');const v={id:f.nextId++,nonce:args.nonce};f.native=v;queueMicrotask(()=>f.emit('desktopHud.ready',v));return v}
 if(command==='desktopHud.frame'){queueMicrotask(()=>f.emit('desktopHud.painted',{id:args.hudId,nonce:args.nonce,seq:args.frame.seq}));return true}
 if(command==='desktopHud.close'){const v=f.native;if(v){assert.equal(args.hudId,v.id);assert.equal(args.nonce,v.nonce);f.native=null;queueMicrotask(()=>f.emit('desktopHud.closed',v))}return true}
 if(command==='monitor.hudPulse.set'||command==='monitor.hudPulse.ack')return true;
 if(command==='monitor.start'||command==='monitor.stop'){if(args.top)f.actual.top=command==='monitor.start';if(args.fps)f.actual.fps=command==='monitor.start';return {ok:true}}
 if(command==='monitor.snapshot')return {schema:1,available:false,session:1,generation:1,relayEpoch:0,seq:++f.seq,topActive:f.actual.top,fpsActive:f.actual.fps};
 if(command==='monitor.takeover')return {ok:true,cleaned:true};
 if(command==='monitor.release')return {ok:true};
 throw Error('Unexpected IO '+command);
};
const b=await build({absWorkingDir:root,stdin:{resolveDir:root,loader:'ts',contents:`export {startMonitorHudHost} from './src/bridge/monitorHudHost.ts';
 export {IpcPostError} from './src/bridge/ipc.ts';
 export {createMonitorCpuNameSource,subscribeMonitorCpuName} from './src/bridge/monitorHardwareMetadata.ts';
 export {normalizeMonitorOutput,monitorEditorContext,HUD_METRICS,setCpuAlert} from './src/bridge/monitorHudModel.ts';
 export {monitorOutputCoordinator,saveMonitorOutputPreferences,saveMonitorEditorChanges,onMonitorOutputPreferencesChanged,onMonitorOutputApplied} from './src/bridge/monitorOutput.ts';
 export {acquireMonitorDemand,monitorDemandConfirmed} from './src/bridge/monitorData.ts';`},bundle:true,platform:'node',format:'esm',write:false,
 plugins:[{name:'inert-edges',setup(b){b.onLoad({filter:/\.ts$/},a=>{const k=path.relative(root,a.path).replaceAll('\\','/');return mocks[k]?{contents:mocks[k],loader:'ts',resolveDir:path.dirname(a.path)}:undefined})}}]});
const m=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].contents).toString('base64'));
const flush=async()=>{for(let i=0;i<35;i++)await new Promise(r=>setImmediate(r))};
const cases=[];const check=(name,fn)=>{fn();cases.push(name)};
const flags=(...ids)=>Object.fromEntries(m.HUD_METRICS.map(v=>[v.id,ids.includes(v.id)]));
let prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{fields:flags('cpuTemp'),underlay:'none'}}),host,offAuto;
f.settings.rtss.monitorOutput=prefs;
try{
 {
  let key, notify, watched=0, unwatch=0;
  const reads=[],editor=[],hud=[];
  const subscribe=m.createMonitorCpuNameSource({current:()=>key,
   watch(fn){watched++;notify=fn;fn();return()=>{unwatch++;notify=undefined;};},
   read:signal=>new Promise((resolve,reject)=>reads.push({resolve,reject,signal}))});
  const first=subscribe(name=>editor.push(name)), second=subscribe(name=>hud.push(name));
  check('CPU metadata demand shares one power subscription and does not read without Ready',()=>{
   assert.equal(watched,1);assert.equal(reads.length,0);
  });
  key='ready-1';notify();key='ready-2';notify();
  check('CPU metadata starts the successor read without waiting for the retired request',()=>{assert.equal(reads.length,2);assert.equal(reads[0].signal.aborted,true)});
  reads[0].resolve('Retired CPU');await flush();
  check('retired CPU metadata never reaches either view or the cache',()=>{
   assert.deepEqual(editor,[]);assert.deepEqual(hud,[]);assert.equal(reads.length,2);
  });
  reads[1].reject(Error('empty or unavailable'));await flush();notify();
  check('CPU metadata misses do not retry repeatedly within one Ready scope',()=>assert.equal(reads.length,2));
  key='ready-3';notify();first();reads[2].resolve(' Current CPU ');await flush();
  check('the next Ready scope may finish; the detached consumer is not notified',()=>{
   assert.deepEqual(editor,[]);assert.deepEqual(hud,['Current CPU']);
  });
  second();key=undefined;const cached=[];const stop=subscribe(name=>cached.push(name));
  assert.deepEqual(cached,[]);key='ready-4';notify();stop();
  check('a confirmed CPU name is reused only when Ready and all observers release',()=>{
   assert.deepEqual(cached,['Current CPU']);assert.equal(reads.length,3);assert.equal(unwatch,2);
  });
 }
 for(const reentrantNotification of [false,true]){
  let key='ready-1',notify;
  const reads=[],labels=[];
  const subscribe=m.createMonitorCpuNameSource({current:()=>key,
   watch(fn){notify=fn;return()=>{};},
   read:signal=>new Promise(resolve=>reads.push({resolve,signal,key}))});
  const stop=subscribe(name=>labels.push(name));
  reads[0].signal.addEventListener('abort',()=>{
   key='ready-3';
   if(reentrantNotification)notify();
  },{once:true});
  key='ready-2';notify();
  check(reentrantNotification?'CPU metadata deduplicates a Ready broadcast during abort':'CPU metadata starts the actual Ready scope after abort synchronously advances power',()=>{
   assert.deepEqual(reads.map(r=>r.key),['ready-1','ready-3']);
  });
  reads[0].resolve('Retired CPU');await flush();
  if(reentrantNotification)check('retired metadata cannot release a reentrantly started read',()=>{
   notify();
   assert.deepEqual(labels,[]);
   assert.deepEqual(reads.map(r=>r.key),['ready-1','ready-3']);
   assert.equal(reads[1].signal.aborted,false);
  });
  reads[1].resolve('Current scope CPU');await flush();
  check(reentrantNotification?'reentrantly started metadata is delivered once':'the advanced Ready can deliver its receipt without another power broadcast',()=>{
   assert.deepEqual(labels,['Current scope CPU']);
  });
  stop();
 }
 {
  let key='ready-1',notify;
  const reads=[],labels=[];
  const subscribe=m.createMonitorCpuNameSource({current:()=>key,
   watch(fn){notify=fn;return()=>{};},
   read:signal=>new Promise(resolve=>reads.push({resolve,signal}))});
  const stop=subscribe(name=>labels.push(name));
  reads[0].signal.addEventListener('abort',stop,{once:true});
  key='ready-2';notify();
  check('releasing the last CPU metadata subscriber during abort starts no successor read',()=>{
   assert.equal(reads.length,1);
  });
  reads[0].resolve('Retired CPU');await flush();
  assert.deepEqual(labels,[]);
 }
 if (process.argv.includes('--cpu-metadata-only')) {
  const old = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const signals = [];
  const labels = [];
  f.readCpuName = signal => {
    signals.push(signal);
    if (signals.length === 1) return old.promise;
    if (signals.length === 2) return pending.promise;
    return {cpuName:'Successor CPU'};
  };
  const stop = m.subscribeMonitorCpuName(name => labels.push(name));
  try {
   await flush();
   assert.equal(signals.length,1);
   f.power={...f.power,publicationRevision:2};
   f.emit('power.lifecycleChanged',f.power);
   await flush();
   check('same-scope Ready starts its CPU metadata read before the old reply',()=>{
    assert.equal(signals.length,2);
    assert.equal(signals[0].aborted,true);
   });
   const beforeLateReply=f.calls.length;
   old.resolve({cpuName:'Stale CPU'});
   await flush();
   check('retired CPU metadata reply causes neither delivery nor a readback',()=>{
    assert.deepEqual(labels,[]);
    assert.equal(f.calls.length,beforeLateReply);
   });
   f.power={...f.power,notificationPending:true,observedNotificationSequence:2,hardwareWritesAllowed:false};
   pending.resolve({cpuName:'Pending CPU'});
   await flush();
   check('Native pending seen only on readback prevents stale CPU metadata delivery',()=>assert.deepEqual(labels,[]));
   f.power={...f.power,notificationPending:false,hardwareWritesAllowed:true,generation:2,suspendSerial:2,publicationRevision:3};
   f.emit('power.lifecycleChanged',f.power);
   await flush();
   check('successor Ready reads and delivers a fresh CPU name',()=>{
    assert.deepEqual(labels,['Successor CPU']);assert.equal(signals.length,3);
   });
  } finally {stop();old.resolve(null);pending.resolve(null);delete f.readCpuName;}
  console.log(JSON.stringify({checks:cases.length,cases},null,2));
 } else {
 host=m.startMonitorHudHost();await host.ready();await flush();
 const originalWindow={...f.native},originalClock=host.inspect().clock.nonce;if(process.env.YMCC_HUD_DEMAND_DEBUG)console.log(JSON.stringify({inspect:host.inspect(),calls:f.calls.map(c=>({command:c.command,...(c.command==='monitor.hudPulse.set'?c.args:{})}))},null,2));
 const count=cmd=>f.calls.filter(c=>c.command===cmd).length;
 check('the active HUD obtains CPU metadata through exactly one Native sys.info call',()=>assert.equal(count('sys.info'),1));
 const controlCalls=()=>f.calls.filter(c=>c.command==='monitor.hudPulse.set'&&c.args.enabled===true&&!c.args.update).length;
 const initialClockStarts=controlCalls();
 check('saved CPU-only fields reach the actual host and native hub before its first start',()=>{const state=host.inspect();assert(f.native);assert.deepEqual(f.actual,{top:true,fps:false});assert.equal(state.sampleUsers,1);assert.equal(count('monitor.snapshot'),1);assert.equal(state.recovery.visibilityLease,true);assert.equal(state.clock.users,2);assert.equal(initialClockStarts,1)});
 async function save(...ids){prefs=m.normalizeMonitorOutput({...prefs,ymcc:{...prefs.ymcc,fields:flags(...ids)}});await m.saveMonitorOutputPreferences(prefs);await flush()}
 await save('fps');
 check('live CPU-to-FPS change reaches existing hub without replacing the HWND, clock nonce or source read',()=>{assert.deepEqual(f.actual,{top:false,fps:true});assert.deepEqual(f.native,originalWindow);assert.equal(host.inspect().clock.nonce,originalClock);assert.equal(controlCalls(),initialClockStarts);assert.equal(count('monitor.snapshot'),1)});
 await save('fpsLimit');
 check('live switch to only the frame cap releases HUD FPS demand',()=>assert.deepEqual(f.actual,{top:true,fps:false}));
 await save('clock','tdpLimit');
 check('software-only preferences release both sensor channels while retaining the visible HUD clock',()=>{assert.deepEqual(f.actual,{top:false,fps:false});assert.equal(host.inspect().clock.enabled,true);assert.equal(host.inspect().clock.nonce,originalClock);assert(f.native)});
 offAuto=m.acquireMonitorDemand('autofloat-fixture',{fps:true});await flush();
 await save('fpsLimit');
 check('another owner keeps FPS alive while the product HUD requests only the frame cap',()=>{assert.deepEqual(f.actual,{top:true,fps:true});assert.equal(count('monitor.snapshot'),2);});
 await save('clock','tdpLimit');
 check('product HUD preferences cannot stop an independent FPS consumer',()=>assert.deepEqual(f.actual,{top:false,fps:true}));
 offAuto();offAuto=null;await flush();
 check('independent FPS disposer stops its own channel after product HUD no longer needs it',()=>assert.deepEqual(f.actual,{top:false,fps:false}));
 await save('cpuTemp');
 assert.equal(count('monitor.snapshot'),3,'re-enabling hardware after software-only mode reads one initial snapshot');
 const before={window:{...f.native},clock:host.inspect().clock.nonce,starts:count('monitor.start'),stops:count('monitor.stop'),reads:count('monitor.snapshot'),clockStarts:controlCalls()};
 for(let i=0;i<100;i++)await m.saveMonitorOutputPreferences(prefs);await flush();
 check('100 persisted unchanged selections cannot restart native collection or the HUD clock',()=>{assert.equal(count('monitor.start'),before.starts);assert.equal(count('monitor.stop'),before.stops);assert.equal(count('monitor.snapshot'),before.reads);assert.equal(controlCalls(),before.clockStarts);assert.deepEqual(f.native,before.window);assert.equal(host.inspect().clock.nonce,before.clock)});
 const off=m.normalizeMonitorOutput({...prefs,enabled:false});const result=await m.monitorOutputCoordinator.apply(off);await flush();
 check('master-off closes the actual owned carrier and its sensors without a replacement read',()=>{assert(result.ok);assert.equal(f.native,null);assert.deepEqual(f.actual,{top:false,fps:false});assert.equal(host.inspect().sampleUsers,0);assert.equal(count('monitor.snapshot'),before.reads)});
 host.stop();host=null;await flush();
 check('host teardown removes all event listeners, source/clock leases and guarded IO timers',()=>{assert.equal(f.extension,null);assert([...f.events.values()].every(s=>s.size===0));assert.equal(timers.size,0)});
 // The optional passive status has its own native route; carrier recovery
 // must not replay it or revive the retired persistent mouse watermark.
 const status=()=>f.calls.filter(c=>c.command==='monitor.gamepadStatus.set').map(c=>c.args.enabled);
 check('no passive gamepad status is requested by default or by the old mouse preference',()=>{
  assert.equal(m.normalizeMonitorOutput({mouseStatusEnabled:true}).gamepadStatusEnabled,false);
  assert.equal(m.normalizeMonitorOutput({gamepadStatusEnabled:'true'}).gamepadStatusEnabled,false);
  assert.equal(m.normalizeMonitorOutput().gamepadStatusScale,100);
  assert.equal(m.normalizeMonitorOutput().gamepadStatusAppearance,'follow');
  for(const raw of [null,1,'elite','xbox-custom'])
   assert.equal(m.normalizeMonitorOutput({gamepadStatusAppearance:raw}).gamepadStatusAppearance,'follow');
  for(const value of ['follow','xbox','steamdeck','ps5','legion-go-s'])
   assert.equal(m.normalizeMonitorOutput({gamepadStatusAppearance:value}).gamepadStatusAppearance,value);
  for(const [raw,expected] of [['150',100],[NaN,100],[-1,50],[135,140],[201,200]])
   assert.equal(m.normalizeMonitorOutput({gamepadStatusScale:raw}).gamepadStatusScale,expected);
  assert.deepEqual(status(),[]);
 });
 prefs=m.normalizeMonitorOutput({...prefs,enabled:true,gamepadStatusEnabled:true});f.settings.rtss.monitorOutput=prefs;
 host=m.startMonitorHudHost();await host.ready();await flush();
 check('saved opt-in starts the independent passive status exactly once',()=>assert.deepEqual(status(),[true]));
 const priorCarrier={...f.native},clockBefore=host.inspect().clock.nonce;
 const sensorsBefore=[count('monitor.start'),count('monitor.stop'),count('monitor.snapshot')];
 async function editSwitch(key,value){
  const current=m.normalizeMonitorOutput(f.settings.rtss.monitorOutput);
  const result=await m.saveMonitorEditorChanges(new Map([[key,{context:m.monitorEditorContext(current),
   matches:p=>p[key]===value,update:p=>{p[key]=value}}]]));
  assert.equal(result.saved[key],value);return result;
 }
 const resize=await editSwitch('gamepadStatusScale',160);
 await editSwitch('gamepadStatusScale',160);await flush();
 check('scale persists and only reconfigures the independent gamepad window once',()=>{
  const requests=f.calls.filter(c=>c.command==='monitor.gamepadStatus.set');
  assert.deepEqual(requests.map(c=>c.args.scale),[100,160]);assert(resize.changed.has('gamepadStatusScale'));
  assert.equal(f.settings.rtss.monitorOutput.gamepadStatusScale,160);
  assert.deepEqual(f.native,priorCarrier);assert.equal(host.inspect().clock.nonce,clockBefore);
  assert.deepEqual([count('monitor.start'),count('monitor.stop'),count('monitor.snapshot')],sensorsBefore);
 });
 Object.assign(f.settings.rtss.monitorOutput,{mouseStatusEnabled:true,unknownPreference:'preserve'});
 const offStatus=await editSwitch('gamepadStatusEnabled',false);
 check('a real editor save removes the legacy mouse flag while retaining unknown settings',()=>{
  assert(!Object.hasOwn(f.settings.rtss.monitorOutput,'mouseStatusEnabled'));
  assert.equal(f.settings.rtss.monitorOutput.unknownPreference,'preserve');
 });
 const duplicateStatus=await editSwitch('gamepadStatusEnabled',false);
 assert(offStatus.changed.has('gamepadStatusEnabled'));assert.equal(duplicateStatus.changed.size,0);
 await flush();
 check('turning status off once does not restart HUD collection or its carrier',()=>{
  assert.deepEqual(status(),[true,true,false]);assert.deepEqual(f.native,priorCarrier);
  assert.equal(host.inspect().clock.nonce,clockBefore);
  assert.deepEqual([count('monitor.start'),count('monitor.stop'),count('monitor.snapshot')],sensorsBefore);
 });
 f.native=null;f.emit('desktopHud.closed',priorCarrier);await flush();
 check('carrier recovery neither reopens passive status nor sends the retired mouse field',()=>{
  assert(f.native&&f.native.id!==priorCarrier.id);assert.deepEqual(status(),[true,true,false]);
  assert(f.calls.filter(c=>c.command==='desktopHud.frame').every(c=>!Object.hasOwn(c.args.frame,'mouseMode')&&!Object.hasOwn(c.args.frame.preferences,'mouseStatusEnabled')));
 });
 // A hot editor save updates alerts without restarting the display. A
 // subsequent carrier recovery must not publish the pre-edit alert snapshot.
 const alertValues=p=>[p.popupEnabled,p.cpuThrottleAlert,p.cpuTemperatureAlert,p.cpuTemperatureLimit];
 const recoveredAlerts=[];
 const stopAlerts=m.onMonitorOutputApplied((p,result,intent)=>{
  if(result.ok&&intent?.recovery)recoveredAlerts.push(alertValues(p));
 });
 try{
  const heat=async(enabled,limit)=>{
   const context=m.monitorEditorContext(m.normalizeMonitorOutput(f.settings.rtss.monitorOutput));
   await m.saveMonitorEditorChanges(new Map([['cpuTemperatureAlert',{context,
    update:p=>m.setCpuAlert(p,'cpuTemperatureAlert',enabled,limit),
    matches:p=>p.cpuTemperatureAlert===enabled&&(!enabled||(p.popupEnabled&&p.cpuTemperatureLimit===limit))}]]));
  };
  await heat(true,95);
  await editSwitch('cpuThrottleAlert',true);
  for(const [action,expected] of [
   ['enabled',[true,true,true,95]],['muted',[false,true,true,95]],
   ['new threshold',[true,true,true,85]],['temperature off',[true,true,false,85]],
   ['disabled',[true,false,false,85]]]){
   if(action==='muted')await editSwitch('popupEnabled',false);
   if(action==='new threshold')await heat(true,85);
   if(action==='temperature off')await heat(false);
   if(action==='disabled')await editSwitch('cpuThrottleAlert',false);
   await flush();
   assert.deepEqual(alertValues(f.settings.rtss.monitorOutput),expected);
   const closing={...f.native},before=recoveredAlerts.length;
   f.native=null;f.emit('desktopHud.closed',closing);await flush();
   check('carrier recovery retains both CPU alerts, limit and popup: '+action,()=>{
    assert(f.native&&f.native.id!==closing.id);
    assert.deepEqual(recoveredAlerts.slice(before),[expected]);
   });
  }
 }finally{stopAlerts();}
 await editSwitch('cpuTemperatureLimit',90);
 const hidden=(await editSwitch('enabled',false)).saved;
 assert((await m.monitorOutputCoordinator.apply(hidden)).ok);
 await editSwitch('gamepadStatusEnabled',true);await flush();
 check('enabled passive status can outlive master HUD visibility without a sampler',()=>{
  assert.deepEqual(status(),[true,true,false,true]);assert.equal(f.native,null);assert.equal(host.inspect().sampleUsers,0);
  assert.equal(f.calls.filter(c=>c.command==='monitor.gamepadStatus.set').at(-1).args.scale,160);
 });
 const appearanceBefore=count('monitor.gamepadStatus.set');
 const snapshotsBeforeAppearance=count('monitor.snapshot');
 const appearanceEdit=await editSwitch('gamepadStatusAppearance','legion-go-s');
 const sameAppearance=await editSwitch('gamepadStatusAppearance','legion-go-s');await flush();
 check('fixed appearance persists and only reconfigures the independent overlay, including while the HUD is hidden',()=>{
  const request=f.calls.filter(c=>c.command==='monitor.gamepadStatus.set').at(-1).args;
  assert(appearanceEdit.changed.has('gamepadStatusAppearance'));assert.equal(sameAppearance.changed.size,0);
  assert.equal(request.appearance,'legion-go-s');assert.equal(request.scale,160);
  assert.equal(count('monitor.gamepadStatus.set'),appearanceBefore+1);
  assert.equal(count('monitor.snapshot'),snapshotsBeforeAppearance);assert.equal(host.inspect().sampleUsers,0);
 });
 const drag=(x,y,revision,priorRevision,powerScope=[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence],powerPublicationRevision=f.power.publicationRevision,placementOwner=f.calls.findLast(c=>c.command==='monitor.gamepadStatus.set'&&c.args.scale!==undefined)?.args.placementOwner)=>
  f.emit('monitor.gamepadStatus.placement',{x,y,revision,priorRevision,powerScope,powerPublicationRevision,placementOwner:placementOwner??undefined});
 const lastStatus=()=>f.calls.filter(c=>c.command==='monitor.gamepadStatus.set').at(-1).args;
 drag(.22,.32,17,0);await flush();
 const confirmed={x:.22,y:.32,revision:17};
 check('native placement commits and the host sends the confirmed coordinates back',()=>{
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,confirmed);
  assert.deepEqual(lastStatus().position,confirmed);assert.equal(lastStatus().rejectedRevision,undefined);
  assert.deepEqual(f.placementWrites.at(-1),{powerScope:[1,1,1],powerPublicationRevision:1});
 });
 drag(.24,.34,18,0);await flush();
 check('stale prior revision requests rollback to the last confirmed coordinates',()=>{
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,confirmed);
  assert.deepEqual(lastStatus().position,confirmed);assert.equal(lastStatus().rejectedRevision,18);
  assert.equal(lastStatus().scale,undefined);assert.equal(f.settings.rtss.monitorOutput.gamepadStatusScale,160);
  assert.equal(lastStatus().appearance,undefined);assert.equal(f.settings.rtss.monitorOutput.gamepadStatusAppearance,'legion-go-s');
 });
 f.alterPlacementReceipt=true;drag(.26,.36,19,17);await flush();
 check('a receipt with the right revision but wrong coordinates cannot confirm a drag',()=>{
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,confirmed);
  assert.deepEqual(lastStatus().position,confirmed);assert.equal(lastStatus().rejectedRevision,19);
 });
 drag(.28,.38,20,17);await flush();
 check('a new legitimate drag after rejection can still commit',()=>{
  const latest={x:.28,y:.38,revision:20};
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,latest);
  assert.deepEqual(lastStatus().position,latest);assert.equal(lastStatus().rejectedRevision,undefined);
 });
 f.power={...f.power,phase:'suspended',generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2,hardwareWritesAllowed:false};
 f.emit('power.lifecycleChanged',f.power);await flush();
 f.power={...f.power,phase:'ready',publicationRevision:3,hardwareWritesAllowed:true};
 f.emit('power.lifecycleChanged',f.power);await flush();
 const onceReady={x:.28,y:.38,revision:20};
 const requestsAfterWake=count('monitor.gamepadStatus.set');
 drag(.81,.82,21,20,[1,1,1],1);await flush();
 check('a delayed pre-sleep placement cannot save or roll back under the new Ready',()=>{
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,onceReady);
  assert.equal(count('monitor.gamepadStatus.set'),requestsAfterWake);
  assert.deepEqual(lastStatus().powerScope,[2,2,2]);assert.equal(lastStatus().powerPublicationRevision,3);
  assert.equal(lastStatus().scale,160);
 });
 drag(.81,.82,21,20,[2,2,2],2);await flush();
 check('an old same-scope publication cannot save or roll back in the current publication',()=>{
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,onceReady);
  assert.equal(count('monitor.gamepadStatus.set'),requestsAfterWake);
 });
 f.beforePlacementPersist=()=>{
  f.power={...f.power,phase:'suspended',generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:4,hardwareWritesAllowed:false};
  f.emit('power.lifecycleChanged',f.power);
 };
 drag(.91,.93,22,20);await flush();
 check('a scope revoked inside queued settings work cannot persist the drag',()=>{
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,onceReady);
  assert.equal(count('monitor.gamepadStatus.set'),requestsAfterWake);
 });
 f.power={...f.power,phase:'ready',publicationRevision:5,hardwareWritesAllowed:true};
 f.emit('power.lifecycleChanged',f.power);await flush();
 drag(.31,.41,22,20);await flush();
 check('current-scope placement still saves after wake',()=>{
  const fresh={x:.31,y:.41,revision:22};
  assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,fresh);
  assert.deepEqual(lastStatus().position,fresh);assert.equal(lastStatus().rejectedRevision,undefined);
 });
 const lateNotices=[];
 const offLate=m.onMonitorOutputPreferencesChanged(prefs=>lateNotices.push(prefs.gamepadStatusPosition));
 try{
  const firstWakeWrite=f.placementWrites.length;
  f.afterPlacementPersist=()=>{
   f.power={...f.power,phase:'suspended',generation:4,suspendSerial:4,observedNotificationSequence:4,publicationRevision:6,hardwareWritesAllowed:false};
   f.emit('power.lifecycleChanged',f.power);
  };
  drag(.33,.43,23,22);await flush();
  f.power={...f.power,phase:'ready',publicationRevision:7,hardwareWritesAllowed:true};
  f.emit('power.lifecycleChanged',f.power);await flush();
  check('Ready recovers the persisted placement without replaying the old gesture or receipt',()=>{
   const persisted={x:.33,y:.43,revision:23};
   assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,persisted);
   assert.deepEqual(lastStatus().position,persisted);
   assert.deepEqual(lastStatus().powerScope,[4,4,4]);assert.equal(lastStatus().powerPublicationRevision,7);
   assert.equal(lastStatus().rejectedRevision,undefined);assert.equal(f.placementWrites.length,firstWakeWrite+1);
   assert.deepEqual(lateNotices,[]);
  });
  const publish=revision=>{
   f.power={...f.power,publicationRevision:revision};f.emit('power.lifecycleChanged',f.power);
  };
  const readsBefore=f.placementReads,writesBefore=f.placementWrites.length;
  f.afterPlacementPersist=()=>{publish(8);throw Error('lost receipt after commit');};
  let releaseRead;
  f.beforePlacementReadReceipt=()=>new Promise(resolve=>{releaseRead=resolve;});
  drag(.34,.44,24,23);await flush();
  const releaseOldRead=releaseRead;
  assert.equal(typeof releaseOldRead,'function');
  f.beforePlacementReadReceipt=()=>{throw Error('read unavailable');};
  publish(9);await flush();
  check('new Ready starts its own read while the older read is held',()=>{
   assert.equal(f.placementReads,readsBefore+2);assert.equal(lastStatus().position.revision,23);
  });
  releaseOldRead();await flush();
  check('failed successor readback stays unconfirmed when the retired read returns',()=>{
   assert.equal(f.placementReads,readsBefore+2);assert.equal(lastStatus().position.revision,23);
  });
  delete f.beforePlacementReadReceipt;
  publish(10);await flush();
  check('later Ready in the same scope recovers the committed position after a lost receipt',()=>{
   assert.equal(f.placementReads,readsBefore+3);assert.equal(f.placementWrites.length,writesBefore+1);
   assert.deepEqual(f.placementReadPermits.slice(-3),[8,9,10].map(powerPublicationRevision=>({powerScope:[4,4,4],powerPublicationRevision})));
   assert.deepEqual(lastStatus().position,{x:.34,y:.44,revision:24});assert.equal(lastStatus().powerPublicationRevision,10);
   assert.deepEqual(lateNotices,[]);
  });
  delete f.afterPlacementPersist;
  f.beforePlacementPersist=()=>publish(11);
  drag(.35,.45,25,24);await flush();
  check('publication retired before commit reads the unchanged disk position without rollback or replay',()=>{
   assert.equal(f.placementReads,readsBefore+4);assert.equal(f.placementWrites.length,writesBefore+2);
   assert.deepEqual(lastStatus().position,{x:.34,y:.44,revision:24});assert.equal(lastStatus().rejectedRevision,undefined);
   assert.deepEqual(lateNotices,[]);
  });
  f.afterPlacementPersist=()=>publish(12);
  f.beforePlacementReadReceipt=()=>new Promise(resolve=>{releaseRead=resolve;});
  drag(.36,.46,25,24);await flush();
  const newer={x:.37,y:.47,revision:26};
  f.settings.rtss.monitorOutput.gamepadStatusPosition=newer;
  // Saving another field delivers the newer settings document to the host.
  await editSwitch('gamepadStatusScale',150);await flush();
  const requestsWithNewer=count('monitor.gamepadStatus.set');
  delete f.beforePlacementReadReceipt;releaseRead();await flush();
  check('a held readback cannot overwrite a newer placement delivered by preferences',()=>{
   assert.deepEqual(lateNotices,[newer]);assert.deepEqual(lastStatus().position,newer);
   assert.equal(count('monitor.gamepadStatus.set'),requestsWithNewer);assert.equal(lastStatus().scale,150);
  });
  lateNotices.length=0;
  const readsBeforeLost=f.placementReads;
  const statusBeforeLost=count('monitor.gamepadStatus.set');
  f.afterPlacementPersist=()=>{throw Error('lost receipt in the original publication');};
  drag(.38,.48,27,26);await flush();
  check('lost receipt in current publication reads back the committed position without rollback',()=>{
   const persisted={x:.38,y:.48,revision:27};
   assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,persisted);
   assert.equal(f.placementReads,readsBeforeLost+1);
   assert.equal(count('monitor.gamepadStatus.set'),statusBeforeLost+1);
   assert.deepEqual(lastStatus().position,persisted);assert.equal(lastStatus().rejectedRevision,undefined);
   assert.deepEqual(lateNotices,[]);
  });
  delete f.afterPlacementPersist;
  f.alterPlacementReceipt=true;
  f.beforePlacementReadReceipt=()=>new Promise(resolve=>{releaseRead=resolve;});
  const beforeRetiredRollback=count('monitor.gamepadStatus.set');
  drag(.39,.49,28,27);await flush();
  assert.equal(typeof releaseRead,'function');
  const releaseOriginalRollbackRead=releaseRead;
  publish(13);await flush();
  assert.notEqual(releaseRead,releaseOriginalRollbackRead);
  delete f.beforePlacementReadReceipt;
  releaseRead();releaseOriginalRollbackRead();await flush();
  check('a confirmed absent drag cannot roll back on a successor publication',()=>{
   assert.equal(count('monitor.gamepadStatus.set'),beforeRetiredRollback);
   assert.deepEqual(lastStatus().position,{x:.38,y:.48,revision:27});
  });
  const readsBeforeStop=f.placementReads;
  f.afterPlacementPersist=()=>host.stop();
  drag(.32,.42,29,27);await flush();
  check('owner retirement after persistence keeps the position but suppresses the late preference notice',()=>{
   assert.deepEqual(f.settings.rtss.monitorOutput.gamepadStatusPosition,{x:.32,y:.42,revision:29});
   assert.equal(f.placementReads,readsBeforeStop);
   assert.deepEqual(lateNotices,[]);
  });
 }finally{offLate();delete f.afterPlacementPersist;}
 host=null;
 check('host stop sends one final passive status off and releases listeners and timers',()=>{
  assert.equal(lastStatus().enabled,false);assert.equal(status().filter(enabled=>!enabled).length,2);assert([...f.events.values()].every(s=>s.size===0));assert.equal(timers.size,0);
 });
 // Leave the legacy record raw so startup must migrate it to the YMCC retro template.
 f.settings.rtss.monitorOutput={enabled:true,output:'rtss',gamepadStatusEnabled:true,gamepadStatusScale:130,gamepadStatusAppearance:'steamdeck'};
 const retroStart=f.calls.length;
 const statusBeforeRtss=count('monitor.gamepadStatus.set'),samplesBeforeRtss=count('monitor.snapshot');
 host=m.startMonitorHudHost();await host.ready();await flush();
 check('legacy RTSS startup sends independent mapping and paints the YMCC retro HUD',()=>{
  assert.equal(count('monitor.gamepadStatus.set'),statusBeforeRtss+1);
  assert.equal(lastStatus().appearance,'steamdeck');
  assert.equal(lastStatus().enabled,true);assert.equal(lastStatus().scale,130);
  assert(f.native);assert.equal(host.inspect().sampleUsers,1);
  assert.equal(count('monitor.snapshot'),samplesBeforeRtss+1);
  const frames=f.calls.slice(retroStart).filter(c=>c.command==='desktopHud.frame');
  assert(frames.length>0);
  for(const {args} of frames){
   assert.equal(args.hudId,f.native.id);assert.equal(args.nonce,f.native.nonce);
   assert.equal(args.frame.preferences.output,'ymcc');
   assert.equal(args.frame.preferences.ymcc.layout,'rtssClassic');
  }
  assert.equal(f.layout,'Empty.ovl');
 });
 const beforeReusedWrites=f.placementWrites.length;
 assert.equal(lastStatus().locked,true);
 drag(.38,.48,30,0);await flush();
 assert.equal(f.placementWrites.length,beforeReusedWrites);
 const retro=m.normalizeMonitorOutput(f.settings.rtss.monitorOutput);
 // Continue the independent mapping checks with the metrics HUD explicitly off.
 retro.ymcc.dragLocked=false;retro.ymcc.dragRevision=(retro.ymcc.dragRevision??0)+1;
 retro.enabled=false;
 await m.saveMonitorOutputPreferences(retro);
 const hiddenRetro=await m.monitorOutputCoordinator.apply(retro);await flush();
 assert(hiddenRetro.ok);assert.equal(f.native,null);assert.equal(lastStatus().enabled,true);
 const samplesWhileHidden=count('monitor.snapshot');
 assert.equal(samplesWhileHidden,samplesBeforeRtss+1);
 assert.equal(lastStatus().locked,false);
 const reusedOwner=lastStatus().placementOwner;
 assert(Number.isSafeInteger(reusedOwner)&&reusedOwner>0);
 drag(.40,.50,30,0,undefined,undefined,null);
 drag(.41,.51,30,0,undefined,undefined,reusedOwner-1);await flush();
 check('readmission of the same Native publication cannot save a queued drag',()=>{
  assert.equal(f.placementWrites.length,beforeReusedWrites);
  assert.equal(f.settings.rtss.monitorOutput.gamepadStatusPosition,undefined);
 });
 drag(.42,.52,30,0);await flush();
 check('a drag tagged by the current configuration can save on the reused publication',()=>{
  assert.equal(f.placementWrites.length,beforeReusedWrites+1);
  assert.deepEqual(lastStatus().position,{x:.42,y:.52,revision:30});
 });
 const nextStatus=()=>{
  const held={};
  f.deferNextGamepadStatus=options=>new Promise((resolve,reject)=>{
   if(!options){Object.assign(held,{resolve,reject});return;}
   const {signal,timeoutMs}=options;
   const settle=(fn,value)=>{window.clearTimeout(held.timer);signal.removeEventListener('abort',abort);fn(value);};
   const abort=()=>settle(reject,new Error('request retired'));
   Object.assign(held,{signal,resolve:value=>settle(resolve,value),reject:error=>settle(reject,error)});
   held.timer=window.setTimeout(()=>held.reject(new Error('receipt timed out')),timeoutMs);
   signal.addEventListener('abort',abort,{once:true});
  });
  return held;
 };
 const advancePublication=async()=>{
  f.power={...f.power,publicationRevision:f.power.publicationRevision+1};
  f.emit('power.lifecycleChanged',f.power);await flush();
 };
 const beforeRace=count('monitor.gamepadStatus.set');
 const delayedStatus=nextStatus();
 await editSwitch('gamepadStatusScale',140);await flush();
 assert.equal(count('monitor.gamepadStatus.set'),beforeRace+1);
 await advancePublication();
 assert.equal(count('monitor.gamepadStatus.set'),beforeRace+1,'a publication must not resend a still-in-flight write');
 delayedStatus.resolve(false);await flush();
 check('same-scope publication that overtook a rejected configure gets one fresh passive status request',()=>{
  assert.equal(count('monitor.gamepadStatus.set'),beforeRace+2);
  assert.equal(lastStatus().powerPublicationRevision,f.power.publicationRevision);assert.equal(lastStatus().scale,140);
  assert.equal(count('monitor.snapshot'),samplesWhileHidden);assert.equal(host.inspect().sampleUsers,0);
 });
 await advancePublication();
 check('an accepted passive status request is not replayed on another publication',()=>assert.equal(count('monitor.gamepadStatus.set'),beforeRace+2));
 const beforeBound=count('monitor.gamepadStatus.set');
 const rejectedFirst=nextStatus();await editSwitch('gamepadStatusScale',150);await flush();
 await advancePublication();const rejectedSecond=nextStatus();rejectedFirst.resolve(false);await flush();
 assert.equal(count('monitor.gamepadStatus.set'),beforeBound+2);
 await advancePublication();rejectedSecond.resolve(false);await flush();
 check('successive explicit refusals converge on the newest admitted publication',()=>{
  assert.equal(count('monitor.gamepadStatus.set'),beforeBound+3);
  assert.equal(lastStatus().powerPublicationRevision,f.power.publicationRevision);
 });
 const beforeLaterPublication=count('monitor.gamepadStatus.set');
 const refused=nextStatus();await editSwitch('gamepadStatusScale',170);await flush();
 refused.resolve(false);await flush();
 f.emit('power.lifecycleChanged',f.power);await flush();
 assert.equal(count('monitor.gamepadStatus.set'),beforeLaterPublication+1,'same publication must not be retried');
 await advancePublication();
 check('publication received after refusal can reconcile without another user action',()=>{
  if(count('monitor.gamepadStatus.set')!==beforeLaterPublication+2)console.log(JSON.stringify({power:f.power,last:lastStatus(),recent:f.calls.slice(-12)}));
  assert.equal(count('monitor.gamepadStatus.set'),beforeLaterPublication+2);
  assert.equal(lastStatus().powerPublicationRevision,f.power.publicationRevision);
 });
 const beforeTransport=count('monitor.gamepadStatus.set');
 const lostStatus=nextStatus();await editSwitch('gamepadStatusScale',120);await flush();
 await advancePublication();lostStatus.reject(new Error('receipt lost'));await flush();
 await advancePublication();
 check('missing transport receipt does not replay a configure whose result is unknown',()=>assert.equal(count('monitor.gamepadStatus.set'),beforeTransport+1));
 const beforeUnsent=count('monitor.gamepadStatus.set');
 const unsent=nextStatus();await editSwitch('gamepadStatusScale',130);await flush();
 await advancePublication();unsent.reject(new m.IpcPostError('not posted'));await flush();
 check('confirmed local post failure may use the newer Ready publication',()=>{
  assert.equal(count('monitor.gamepadStatus.set'),beforeUnsent+2);
  assert.equal(lastStatus().powerPublicationRevision,f.power.publicationRevision);
 });
 const beforeTimeout=count('monitor.gamepadStatus.set');
 const timeout=nextStatus();await editSwitch('gamepadStatusScale',140);await flush();
 assert.equal(timers.get(timeout.timer)?.ms,5000,'configure must bound a missing reply');
 timers.get(timeout.timer).fn();await flush();await advancePublication();
 check('timed-out configure releases its timer but does not replay unknown application',()=>{
  assert(!timers.has(timeout.timer));assert.equal(count('monitor.gamepadStatus.set'),beforeTimeout+1);
 });
 const heldOnSleep=nextStatus();await editSwitch('gamepadStatusScale',150);await flush();
 const beforeSleep=count('monitor.gamepadStatus.set');
 f.power={...f.power,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:f.power.suspendSerial+1};
 await advancePublication();
 check('shared sleep retires the held configure wait without sending another configure',()=>{
  assert(heldOnSleep.signal?.aborted);assert(!timers.has(heldOnSleep.timer));assert.equal(count('monitor.gamepadStatus.set'),beforeSleep);
 });
 f.power={...f.power,phase:'ready',hardwareWritesAllowed:true};await advancePublication();
 heldOnSleep.resolve(false);await flush();
 check('current Ready configures once after sleep and ignores the retired reply',()=>{
  assert.equal(count('monitor.gamepadStatus.set'),beforeSleep+1);
  assert.equal(lastStatus().scale,150);
 });
 const retiredStatus=nextStatus();await editSwitch('gamepadStatusScale',160);await flush();
 await editSwitch('gamepadStatusEnabled',false);await editSwitch('gamepadStatusEnabled',true);await flush();
 const afterReplacement=count('monitor.gamepadStatus.set');
 await advancePublication();retiredStatus.resolve(false);await flush();
 check('late refusal from a retired same-key configure cannot replay the replacement',()=>{
  assert(retiredStatus.signal?.aborted);assert(!timers.has(retiredStatus.timer));
  assert.equal(count('monitor.gamepadStatus.set'),afterReplacement);
  assert.equal(lastStatus().enabled,true);assert.equal(lastStatus().scale,160);
  assert.equal(count('monitor.snapshot'),samplesWhileHidden);
 });
 host.stop();host=null;await flush();
 f.settings.rtss.monitorOutput=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:'A',ymcc:{fields:flags('cpuTemp'),underlay:'none'}});
 host=m.startMonitorHudHost();await host.ready();await flush();
 const frame=()=>f.calls.filter(c=>c.command==='desktopHud.frame'&&c.args.hudId===f.native?.id).at(-1).args.frame;
 const gesture=(name,extra)=>{
  const saved=m.normalizeMonitorOutput(f.settings.rtss.monitorOutput);
  f.emit('desktopHud.'+name,{...f.native,seq:frame().seq,sourceTemplate:saved.ymccTemplate,
   sourceRevision:saved.ymccTemplateRevision??0,sourcePosition:saved.ymcc.position,
   powerScope:[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence],
   powerPublicationRevision:f.power.publicationRevision,...extra});
 };
 const bump=()=>{f.power={...f.power,publicationRevision:f.power.publicationRevision+1};f.emit('power.lifecycleChanged',f.power);};
 const writes=f.placementWrites.length;
 f.beforePlacementPersist=bump;
 gesture('placement',{sourcePlacement:{dragLocked:false,dragRevision:0},placement:{dragLocked:false,dragRevision:101,dragX:.2,dragY:.3}});
 await flush();
 check('desktop drag rejects a retired publication at the frontend save boundary',()=>{
  assert.equal(f.placementWrites.length,writes+1);
  assert.equal(f.settings.rtss.monitorOutput.ymcc.dragRevision,0);
 });
 let release;
 f.afterPlacementPersist=()=>new Promise(resolve=>{release=resolve;});
 gesture('template',{template:'B',revision:101});await flush();
 assert.equal(f.settings.rtss.monitorOutput.ymccTemplate,'B');assert(release);
 bump();await flush();
 const observed=[],reads=f.placementReads;const offGesture=m.onMonitorOutputPreferencesChanged(value=>observed.push(value));
 f.afterPlacementPersist=undefined;release();await flush();offGesture();
 check('committed desktop template does not publish its retired receipt or replay a write',()=>{
  assert.equal(observed.length,0);assert.equal(f.settings.rtss.monitorOutput.ymccTemplate,'B');
  assert.equal(f.placementWrites.length,writes+2);
 });
 await new Promise(resolve=>setTimeout(resolve,1050));
 f.emit('monitor.hudPulse',{nonce:host.inspect().clock.nonce});await flush();
 check('current desktop frame reads the saved template without an old success or rejection cue',()=>{
  assert.equal(f.placementReads,reads+1);assert.equal(frame().preferences.ymccTemplate,'B');
  assert.equal(frame().templateReceipt,undefined);assert.equal(frame().templateRejected,undefined);
 });
 const previousFrame=frame().seq;
 gesture('template',{template:'A',revision:102});await flush();
 assert.equal(f.settings.rtss.monitorOutput.ymccTemplate,'A');assert.equal(frame().seq,previousFrame);
 bump();
 await new Promise(resolve=>setTimeout(resolve,1050));
 f.emit('monitor.hudPulse',{nonce:host.inspect().clock.nonce});await flush();
 check('a template cue queued before publication retirement is dropped at frame send',()=>{
  assert(frame().seq>previousFrame);assert.equal(frame().preferences.ymccTemplate,'A');
  assert.equal(frame().templateReceipt,undefined);assert.equal(frame().templateRejected,undefined);
  assert.equal(f.placementWrites.length,writes+3);
 });
 host.stop();host=null;await flush();
 const resultFile={ok:true,checks:cases.length,cases,nativeFlags:{...f.actual},hardwareReads:false,realWindows:false,sourceSha256:Object.fromEntries(['src/bridge/monitorHudHost.ts','src/bridge/desktopHudOwner.ts','src/bridge/monitorHudModel.ts','src/bridge/monitorHudSampleSource.ts','src/bridge/monitorHudClock.ts','src/bridge/monitorData.ts','src/bridge/monitorOutput.ts'].map(p=>[p,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex')])),scope:'Actual product host/coordinator/router/desktop owner/sample/clock/unified hub; inert IPC edges, synthetic native descriptors, existing native control protocol. No deployment or HWiNFO acceptance.'};
 if(out){verifyOut();fs.mkdirSync(out);verifyOut();fs.writeFileSync(path.join(out,'HOST-DEMAND-RESULT.json'),JSON.stringify(resultFile,null,2)+'\n',{flag:'wx'});}
 console.log(JSON.stringify(resultFile,null,2));
 }
}catch(error){
 // Node can print the entire in-memory bundle as the location of an error.
 const stack=String(error?.stack??error).split(/\r?\n/).filter(line=>!line.includes('data:text/javascript')).slice(0,12);
 console.error(stack.map(line=>line.slice(0,400)).join('\n'));process.exitCode=1;
}finally{offAuto?.();host?.stop();await flush();delete globalThis.__hudDemandHost;delete globalThis.window}
