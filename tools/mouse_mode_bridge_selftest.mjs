import assert from 'node:assert/strict';
import {verifyMouseStatusHint} from './mouse_status_hint_selftest.mjs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
export async function verifyMouseBridge(root) {
 const {build}=createRequire(path.join(root,'package.json'))('esbuild');
 const bundle=await build({stdin:{contents:"import {closeJoyxoffIfRunning,setMouseModeEnabled,setMouseModePolicy,toggleMouseMode} from './src/bridge/gameproc';globalThis.__bridge={closeJoyxoffIfRunning,setMouseModeEnabled,setMouseModePolicy,toggleMouseMode};",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',plugins:[{name:'isolated-native-boundary',setup(builder){
  builder.onResolve({filter:/^\.\/(?:api|ipc)$/},args=>({path:args.path,namespace:'memory-native'}));
  builder.onLoad({filter:/.*/,namespace:'memory-native'},args=>({loader:'js',contents:args.path==='./ipc'?"export const isNativeRuntime=false;export const invoke=(command,args)=>globalThis.__invoke(command,args);export const on=()=>()=>{};export class IpcPostError extends Error{};export class IpcRemoteError extends Error{};":"const reject=()=>{throw Error('Legacy system/shell route reached')};export const fs=new Proxy({},{get:()=>reject}),proc=fs,shell=fs;"}));
 }}]});
 const calls=[];let receipt={ok:true,closed:true,stateKnown:true};
 const context=vm.createContext({__invoke:async(command,args)=>{calls.push({command,args});return receipt;}});vm.runInContext(bundle.outputFiles[0].text,context);
 const bridge=context.__bridge;
 assert.equal(await bridge.closeJoyxoffIfRunning(),true);assert.equal(calls.at(-1).command,'mouseMode.releaseJoyxoff');
 receipt={ok:true,closed:false,stateKnown:true};assert.equal(await bridge.closeJoyxoffIfRunning(),false);
 receipt={ok:false,closed:false,stateKnown:true,error:'close failed'};await assert.rejects(bridge.closeJoyxoffIfRunning(),/close failed/);
 receipt={ok:true,closed:true,stateKnown:false};await assert.rejects(bridge.closeJoyxoffIfRunning(),/关闭未确认/);
 receipt={ok:true,on:true,stateKnown:true};await bridge.setMouseModeEnabled(true);assert.equal(calls.at(-1).command,'mouseMode.set');assert.equal(calls.at(-1).args.on,true);
 await bridge.setMouseModeEnabled(false);assert.equal(calls.at(-1).args.on,false);
 await bridge.toggleMouseMode();assert.equal(calls.at(-1).command,'mouseMode.toggle');
 for(const mode of ['auto','on','off']){await bridge.setMouseModePolicy(mode);assert.equal(calls.at(-1).command,'mouseMode.setPolicy');assert.equal(calls.at(-1).args.mode,mode);}
 const bootContext={input:{revision:7,startupObservedBoot:'fixture-boot'},extensions:{bootModes:{schema:1,revision:3,current:'global'}}};
 for(const action of [()=>bridge.setMouseModeEnabled(true,bootContext),()=>bridge.setMouseModePolicy('auto',bootContext)]){
  await action();assert.deepEqual(calls.at(-1).args.bootContext,bootContext,'original bridge must carry exact native boot admission context');
 }
 const real=await build({stdin:{contents:"import {setMouseBackend,setMouseModeEnabled,setMouseModePolicy,toggleMouseMode} from './src/bridge/gameproc';import {steamDeckMouseGet,steamDeckMouseSet} from './src/bridge/steamDeckMouse';import {onSharedPowerLifecycle} from './src/bridge/powerLifecycleState';globalThis.__timed={setMouseBackend,setMouseModeEnabled,setMouseModePolicy,toggleMouseMode,steamDeckMouseGet,steamDeckMouseSet,onSharedPowerLifecycle};",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife'});
 let message,posted,timerId=0;const timers=new Map();
 const document=new EventTarget();Object.assign(document,{visibilityState:"visible",hidden:false});
 const window=new EventTarget();Object.assign(window,{chrome:{webview:{postMessage(value){posted=value;},addEventListener(name,fn){message=fn;}}}});
 const timedContext=vm.createContext({console,window,document,Event,CustomEvent,AbortController,queueMicrotask,setTimeout(fn,ms){const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}});
 vm.runInContext(real.outputFiles[0].text,timedContext);
 document.dispatchEvent(new Event("visibilitychange"));window.dispatchEvent(new CustomEvent("ipc:window.hidden"));window.dispatchEvent(new CustomEvent("ipc:window.shown"));assert.equal(timers.size,0,"visibility environment must not fabricate a native timeout");
 await assert.rejects(timedContext.__timed.steamDeckMouseSet(100),/电源状态/);assert.equal(posted,undefined);
 const mouse=timedContext.__timed;
 const actions=[()=>mouse.setMouseBackend('ymcc'),()=>mouse.setMouseModeEnabled(false,bootContext),()=>mouse.setMouseModePolicy('auto',bootContext),()=>mouse.toggleMouseMode()];
 for(const action of actions){await assert.rejects(action(),/电源状态/);assert.equal(posted,undefined);}
 let ready;
 const readySeen=new Promise(resolve=>{ready=resolve;});
 const stopPower=timedContext.__timed.onSharedPowerLifecycle(snapshot=>{if(snapshot.hardwareWritesAllowed)ready();});
 await Promise.resolve();
 assert.equal(posted.cmd,'power.lifecycle');
 message({data:{id:posted.id,result:{phase:'ready',known:true,hardwareWritesAllowed:true,generation:24,suspendSerial:8,observedNotificationSequence:16,publicationRevision:1}}});
 await readySeen;
 for(const [index,action] of actions.entries()){
  const pending=action();
  assert.equal(posted.cmd,['mouseMode.setBackend','mouseMode.set','mouseMode.setPolicy','mouseMode.toggle'][index]);
  assert.deepEqual(Array.from(posted.args.powerScope),[24,8,16]);assert.equal(posted.args.powerPublicationRevision,1);
  message({data:{id:posted.id,result:{ok:true}}});assert.equal((await pending).ok,true);
 }
 for(const call of [()=>timedContext.__timed.setMouseBackend('ymcc'),()=>timedContext.__timed.steamDeckMouseGet(),()=>timedContext.__timed.steamDeckMouseSet(100)]){
  const pending=call(),expired=posted.id;assert.equal(timers.size,1);const [id,timer]=[...timers][0];assert.equal(timer.ms,30000);timers.delete(id);timer.fn();
  await assert.rejects(pending,/timed out/);message({data:{id:expired,result:{ok:true,backend:'steam'}}});assert.equal(timers.size,0);
 }
 assert.deepEqual(Array.from(posted.args.powerScope),[24,8,16]);
 const retry=timedContext.__timed.setMouseBackend('joyxoff');message({data:{id:posted.id,result:{ok:true,backend:'joyxoff'}}});assert.equal((await retry).backend,'joyxoff');assert.equal(timers.size,0);
 const scopedBackend=timedContext.__timed.setMouseBackend('ymcc',bootContext);assert.deepEqual(JSON.parse(JSON.stringify(posted.args.bootContext)),bootContext);message({data:{id:posted.id,result:{ok:false,reason:'boot_request_expired',superseded:true}}});assert.equal((await scopedBackend).ok,false);assert.equal(timers.size,0);
 stopPower();
 return {status:'PASS',cases:27,statusHint:await verifyMouseStatusHint(root),consumer:'bundled-production-gameproc-and-shared-mouse-admission;native-IPC-only;system-boundary-rejects-all-calls'};
}
