import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';

const root = path.resolve(import.meta.dirname, '..');
const requestedOutput = process.env.YMCC_DECKY_ARTIFACT_ROOT;
assert(requestedOutput === undefined || requestedOutput.trim(), 'Decky fixture output must not be blank');
const validation = requestedOutput === undefined
  ? null
  : displayOwnerDirectory(path.join(displayOwnerDirectory(requestedOutput), 'validation'));
const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild');
const nativeEvents=new Map(),windowEvents=new Map();let visible=false,visibilityChange,reads=0,read=async()=>({known:true,acLine:1});
const readyPower = {known: true, phase: 'ready', generation: 1, suspendSerial: 0, observedNotificationSequence: 0};
let lifecycleListener;
let tdpMode = null;
const sourceReceipt = value => ({generation: readyPower.generation, ...value});
const module={exports:{}};vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'src/bridge/powerSource.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,queueMicrotask,AbortController,window:{addEventListener:(k,v)=>windowEvents.set(k,v),removeEventListener:k=>windowEvents.delete(k)},require:name=>{
 if(name==='vue')return {ref:value=>({value}),readonly:value=>value};
 if(name==='./ipc')return {invoke:async command=>{assert.equal(command,'power.sourceSnapshot');reads++;return sourceReceipt(await read());},on:(key,action)=>{nativeEvents.set(key,value=>action(sourceReceipt(value)));return()=>nativeEvents.delete(key);}};
 if(name==='./tdpRuntimeState')return {tdpRuntimeStore:{
  get:()=>({mode:tdpMode,status:tdpMode?'known':'unknown'}),
  powerMode:mode=>{tdpMode=mode;},
  invalidatePower:()=>{tdpMode=null;},
 }};
 if(name==='./powerLifecycleState')return {
  getSharedPowerLifecycle:()=>readyPower,
  onSharedPowerLifecycle:listener=>{
   lifecycleListener=listener;
   listener(readyPower);
   return()=>{lifecycleListener=undefined;};
  },
 };
 if(name==='./yeman')return {detectPowerModeReliable:()=>{throw Error('No hardware probe fallback in native snapshot test');}};
 if(name==='./uiLifecycle')return {isUiPowerReady:state=>state?.known===true&&state.phase==='ready'&&!state.notificationPending&&!state.scopeReadbackPending,isUiVisible:()=>visible,onUiVisibilityChange:action=>{visibilityChange=action;return()=>{visibilityChange=null};}};
 throw Error('Unexpected import '+name);
}});
const api=module.exports,cases=[];async function check(name,action){await action();cases.push(name);}
const flush=async()=>{for(let i=0;i<25;i++)await Promise.resolve();};
let repaired=0;const stop=api.startForegroundPowerSourceRefresh(()=>{repaired++});
await check('binding hidden source events creates zero IO/timers or mutation',()=>{assert.equal(reads,0);assert.equal(api.powerSourceMode.value,null);assert.equal(nativeEvents.size,3);});
await check('plug event updates AC immediately with no polling/read',()=>{nativeEvents.get('power.sourceChanged')({ac:true});assert.equal(api.powerSourceMode.value,'ac');assert.equal(reads,0);});
const plugEpoch=api.powerSourceEpoch;
assert(Number.isSafeInteger(plugEpoch));
nativeEvents.get('power.sourceChanged')({ac:true});
assert.equal(api.powerSourceEpoch,plugEpoch,'identical notifications preserve the receipt');
await check('unplug event updates DC immediately with no polling/read',()=>{nativeEvents.get('power.sourceChanged')({ac:false});assert.equal(api.powerSourceMode.value,'dc');assert.equal(reads,0);});
await check('invalid unknown-source notification cannot fabricate AC or DC',()=>{nativeEvents.get('power.sourceChanged')({ac:null});assert.equal(api.powerSourceMode.value,'dc');});
await check('settled original power event repairs current source without writes',()=>{nativeEvents.get('power.acChanged')({ac:true});assert.equal(api.powerSourceMode.value,'ac');assert.equal(reads,0);});
assert.equal(api.powerSourceEpoch,plugEpoch+2,'AC to DC to AC must not revive old receipts');
await check('mirror-open read cannot roll back a newer DC native event',async()=>{let resolve;read=()=>new Promise(done=>resolve=done);const promise=api.refreshPowerSourceSnapshot(true);assert.equal(typeof resolve,'function');nativeEvents.get('power.sourceChanged')({ac:false});resolve({known:true,acLine:1});await promise;assert.equal(api.powerSourceMode.value,'dc');});
await check('foreground delayed read cannot roll back a newer native unplug event',async()=>{let resolve;read=()=>new Promise(done=>resolve=done);visible=true;windowEvents.get('focus')();await flush();assert.equal(typeof resolve,'function');nativeEvents.get('power.sourceChanged')({ac:false});resolve({known:true,acLine:1});await flush();assert.equal(api.powerSourceMode.value,'dc');});
await check('unknown one-shot native snapshot clears the cached source',async()=>{read=async()=>({known:false,acLine:255});await api.refreshPowerSourceSnapshot(true);assert.equal(api.powerSourceMode.value,null);});
assert.equal(api.powerSourceEpoch,plugEpoch+4,'only the new DC and confirmed unknown advance the epoch');
await check('hidden window focus never creates a resident read loop',async()=>{visible=false;const before=reads;windowEvents.get('focus')();await flush();assert.equal(reads,before);});
await check('shared long heartbeat repairs dropped event once, unchanged side causes no reapply or source read',async()=>{
 const before=reads,callbacks=repaired;nativeEvents.get('power.sourceHeartbeat')({ac:true});assert.equal(api.powerSourceMode.value,'ac');assert.equal(repaired,callbacks+1);
 for(let i=0;i<100;i++)nativeEvents.get('power.sourceHeartbeat')({ac:true});assert.equal(repaired,callbacks+1);assert.equal(reads,before);
});
await check('stop removes every native/visibility/window subscription',()=>{stop();assert.equal(nativeEvents.size,0);assert.equal(windowEvents.size,0);assert.equal(visibilityChange,null);assert.equal(lifecycleListener,undefined);});
const receipt = {
  stage: 'Mainline20', cases, exactOriginalSourceExecuted: true,
  realHardwareWrites: 0, realConfigWrites: 0, newPolling: 0,
};
if (validation) {
  fs.mkdirSync(validation, {recursive: true});
  displayOwnerDirectory(validation);
  const destination = path.join(validation, 'MAINLINE20-POWER-SOURCE.json');
  const existing = fs.lstatSync(destination, {throwIfNoEntry: false});
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1 ||
      path.relative(destination, fs.realpathSync.native(destination)))) {
    throw Error('Decky power source receipt must be an ordinary file');
  }
  fs.writeFileSync(destination, JSON.stringify(receipt, null, 2), {flag: existing ? 'w' : 'wx'});
}
console.log('Original AC/DC event and stale-read tests passed: ' + cases.length);
