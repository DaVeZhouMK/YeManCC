import assert from 'node:assert/strict';
import {verifyMouseStatusHint} from './mouse_status_hint_selftest.mjs';
import path from 'node:path';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
async function verifyStartupRead(root, transformSync) {
 const app = readFileSync(path.join(root, 'src/App.vue'), 'utf8');
 const start = app.indexOf('async function syncMouseModeAtStartup()');
 const end = app.indexOf('function onBackgroundVisibilityChange', start);
 assert(start >= 0 && end > start);
 const helper = readFileSync(path.join(root, 'src/bridge/startupTaskPower.ts'), 'utf8')
  .replace(/^import .*$/m, '').replace(/^export /m, '');
 const code = transformSync(helper + '\n' + app.slice(start, end) + '\nsyncMouseModeAtStartup();', {loader:'ts'}).code;
 for (const mode of ['successor', 'successor-after-reply', 'unmount', 'read-failure', 'browser']) {
  const startupTaskLifetime = new AbortController();
  const listeners = new Set(), reads = [], published = [];
  let revision = 1;
  const operationKey = '4:1:9:2', powerScope = [4, 1, 9];
  const capture = () => {
   const publicationRevision = revision;
   return {operationKey, wire:{powerScope,powerPublicationRevision:publicationRevision}, current:()=>revision===publicationRevision};
  };
  const done = vm.runInNewContext(code, {
   AbortController, startupTaskLifetime, isNativeRuntime:mode!=='browser',
   captureSharedPowerPublicationPermit:capture,
   onSharedPowerLifecycle(listener) {listeners.add(listener);return()=>listeners.delete(listener);},
   async withFirstTaskPower(signal, run, requirePublication) {
    assert.equal(signal,startupTaskLifetime.signal);assert.equal(requirePublication,true);
    const permit=capture();
    await run({powerScope,publicationRevision:revision,check(){if(signal.aborted||!permit.current())throw Error('retired');}});
   },
   bindScheduledTaskPower:power=>power,
   getMouseModeState(signal) {
    return new Promise((resolve,reject)=>{
     reads.push({signal,resolve,reject});
     signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});
    });
   },
   acceptMouseModeState(_state,permit) {
    if(mode==='browser')assert.equal(permit,undefined);
    else {assert.equal(permit.wire.powerPublicationRevision,revision);assert(permit.current());}
    return true;
   },
   window:{dispatchEvent:event=>published.push(event.detail)}, CustomEvent,
  });
  assert.equal(reads.length,1);
  const superseded = mode.startsWith('successor');
  if(superseded){
   if(mode==='successor-after-reply')reads[0].resolve({mode:'off'});
   revision++;
   for(const listener of listeners)listener({publicationRevision:revision});
   await new Promise(setImmediate);
   assert.equal(reads[0].signal.aborted,true,'Superseding Ready must cancel the in-flight startup read');
   assert.equal(reads.length,2,'The new Ready must own exactly one startup read');
   reads[0].resolve({mode:'off'});
   reads[1].resolve({mode:'on'});
  } else if(mode==='unmount')startupTaskLifetime.abort();
  else if(mode==='read-failure')reads[0].reject(Error('Native read failed'));
  else reads[0].resolve({mode:'on'});
  await done;
  assert.equal(listeners.size,0);
  assert.deepEqual(published.map(state=>state.mode),superseded||mode==='browser'?['on']:[]);
  assert.equal(reads.length,superseded?2:1);
 }
}

export async function verifyMouseBridge(root) {
 const {build,transformSync}=createRequire(path.join(root,'package.json'))('esbuild');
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
 const real=await build({stdin:{contents:"import {getMouseModeState,setMouseBackend,setMouseModeEnabled,setMouseModePolicy,toggleMouseMode} from './src/bridge/gameproc';import {steamDeckMouseGet,steamDeckMouseSet} from './src/bridge/steamDeckMouse';import {setMouseAutoRuleList} from './src/bridge/mouseAutoRules';import {onSharedPowerLifecycle,captureSharedPowerPublicationPermit} from './src/bridge/powerLifecycleState';globalThis.__timed={getMouseModeState,setMouseBackend,setMouseModeEnabled,setMouseModePolicy,toggleMouseMode,steamDeckMouseGet,steamDeckMouseSet,setMouseAutoRuleList,onSharedPowerLifecycle,captureSharedPowerPublicationPermit};",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife'});
 let message,posted,timerId=0;const timers=new Map();
 const document=new EventTarget();Object.assign(document,{visibilityState:"visible",hidden:false});
 const window=new EventTarget();Object.assign(window,{chrome:{webview:{postMessage(value){posted=value;},addEventListener(name,fn){message=fn;}}}});
 const timedContext=vm.createContext({console,window,document,Event,CustomEvent,AbortController,queueMicrotask,setTimeout(fn,ms){const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}});
 vm.runInContext(real.outputFiles[0].text,timedContext);
 document.dispatchEvent(new Event("visibilitychange"));window.dispatchEvent(new CustomEvent("ipc:window.hidden"));window.dispatchEvent(new CustomEvent("ipc:window.shown"));assert.equal(timers.size,0,"visibility environment must not fabricate a native timeout");
 await assert.rejects(timedContext.__timed.steamDeckMouseSet(100),/电源状态/);assert.equal(posted,undefined);
 const mouse=timedContext.__timed;
 const confirmMouseReceipt=async fact=>{
  for(let step=0;step<12&&posted?.cmd!=='power.lifecycle';step++)await Promise.resolve();
  assert.equal(posted.cmd,'power.lifecycle');
  message({data:{id:posted.id,result:fact}});
 };
 const initialPower={phase:'ready',known:true,hardwareWritesAllowed:true,generation:24,suspendSerial:8,observedNotificationSequence:16,publicationRevision:1};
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
  message({data:{id:posted.id,result:{ok:true}}});
  if(index===0||index===3)await confirmMouseReceipt(initialPower);
  assert.equal((await pending).ok,true);
 }
 for(const call of [()=>timedContext.__timed.setMouseBackend('ymcc'),()=>timedContext.__timed.steamDeckMouseGet(),()=>timedContext.__timed.steamDeckMouseSet(100)]){
  const pending=call(),expired=posted.id;assert.equal(timers.size,1);const [id,timer]=[...timers][0];assert.equal(timer.ms,30000);timers.delete(id);timer.fn();
  await assert.rejects(pending,/timed out/);message({data:{id:expired,result:{ok:true,backend:'steam'}}});assert.equal(timers.size,0);
 }
 assert.deepEqual(Array.from(posted.args.powerScope),[24,8,16]);
 const retry=timedContext.__timed.setMouseBackend('joyxoff');message({data:{id:posted.id,result:{ok:true,backend:'joyxoff'}}});await confirmMouseReceipt(initialPower);assert.equal((await retry).backend,'joyxoff');assert.equal(timers.size,0);
 const scopedBackend=timedContext.__timed.setMouseBackend('ymcc',bootContext);assert.deepEqual(JSON.parse(JSON.stringify(posted.args.bootContext)),bootContext);message({data:{id:posted.id,result:{ok:false,reason:'boot_request_expired',superseded:true}}});assert.equal((await scopedBackend).ok,false);assert.equal(timers.size,0);
 const original=mouse.captureSharedPowerPublicationPermit();assert(original);
 const send=mouse.steamDeckMouseSet(170,undefined,original);
 assert.equal(posted.cmd,'steam.settings.set');assert.equal(posted.args.mousePercent,170);
 assert.deepEqual(Array.from(posted.args.powerScope),[24,8,16]);assert.equal(posted.args.powerPublicationRevision,1);
 message({data:{id:posted.id,result:{ok:true}}});assert.equal((await send).ok,true);
 message({data:{event:'power.lifecycleChanged',data:{phase:'ready',known:true,hardwareWritesAllowed:true,generation:24,suspendSerial:8,observedNotificationSequence:16,publicationRevision:2}}});
 assert.equal(original.current(),false,'same-tuple publication must retire the original slider write');
 const before=posted;await assert.rejects(mouse.steamDeckMouseSet(180,undefined,original),/电源状态/);assert.equal(posted,before);
 const fresh=mouse.steamDeckMouseSet(190,undefined,mouse.captureSharedPowerPublicationPermit());
 assert.equal(posted.args.powerPublicationRevision,2);message({data:{id:posted.id,result:{ok:true}}});assert.equal((await fresh).ok,true);
 const baseline={blacklist:[],whitelist:[]},picked=['fixture.exe'];
 const write=(permit)=>mouse.setMouseAutoRuleList('blacklist',picked,baseline,undefined,permit);
 const beforeRules=posted;
 await assert.rejects(write(original),/电源状态/);assert.equal(posted,beforeRules);
 const picker=mouse.captureSharedPowerPublicationPermit();assert(picker);
 const accepted=write(picker);
 assert.equal(posted.cmd,'mouseMode.rules.set');assert.deepEqual(Array.from(posted.args.powerScope),[24,8,16]);
 assert.equal(posted.args.powerPublicationRevision,2);
 const receiptRules={ok:true,blacklist:picked,whitelist:[]};
 const readyRules={phase:'ready',known:true,hardwareWritesAllowed:true,generation:24,suspendSerial:8,observedNotificationSequence:16,publicationRevision:2};
 message({data:{id:posted.id,result:receiptRules}});
 for(let step=0;step<12&&posted?.cmd!=='power.lifecycle';step++)await Promise.resolve();
 assert.equal(posted.cmd,'power.lifecycle');
 message({data:{id:posted.id,result:readyRules}});
 assert.equal((await accepted).ok,true);
 const late=write(picker),lateId=posted.id;
 message({data:{event:'power.lifecycleChanged',data:{phase:'ready',known:true,hardwareWritesAllowed:true,generation:24,suspendSerial:8,observedNotificationSequence:16,publicationRevision:3}}});
 message({data:{id:lateId,result:receiptRules}});await assert.rejects(late,/电源状态/);
 const beforeNativeSuspend=mouse.captureSharedPowerPublicationPermit();assert(beforeNativeSuspend);
 const hiddenSuspend=write(beforeNativeSuspend);
 message({data:{id:posted.id,result:{...receiptRules,ok:false,reason:'mouse-rules-conflict'}}});
 for(let step=0;step<12&&posted?.cmd!=='power.lifecycle';step++)await Promise.resolve();
 assert.equal(posted.cmd,'power.lifecycle');
 assert.equal(beforeNativeSuspend.current(),true);
 const blocked=assert.rejects(hiddenSuspend,/电源状态/);
 message({data:{id:posted.id,result:{...readyRules,phase:'suspending',hardwareWritesAllowed:false,
  notificationPending:true,observedNotificationSequence:17,publicationRevision:4}}});
 await blocked;
 assert.equal(beforeNativeSuspend.current(),false);
 const currentReady={...readyRules,observedNotificationSequence:17,publicationRevision:5};
 message({data:{event:'power.lifecycleChanged',data:currentReady}});
 const manual=mouse.setMouseModePolicy('auto');
 assert.equal(posted.cmd,'mouseMode.setPolicy');
 const rejectsOld=assert.rejects(manual,/电源状态/);
 message({data:{id:posted.id,result:{ok:true,mode:'auto',stateKnown:true}}});
 await confirmMouseReceipt({...currentReady,phase:'suspending',hardwareWritesAllowed:false,
  notificationPending:true,observedNotificationSequence:18,publicationRevision:6});
 await rejectsOld;
 const publishPower=fact=>message({data:{event:'power.lifecycleChanged',data:fact}});
 const readReady={...currentReady,observedNotificationSequence:18,publicationRevision:7};
 publishPower(readReady);
 const first=mouse.getMouseModeState(undefined,true);
 const firstOutcome=first.catch(error=>error);
 for(let step=0;step<12&&posted?.cmd!=='mouseMode.get';step++)await Promise.resolve();
 assert.equal(posted.cmd,'mouseMode.get');assert.equal(posted.args.includeSavedMode,true);
 const oldReadId=posted.id;
 const successor={...readReady,publicationRevision:8};
 publishPower(successor);
 const second=mouse.getMouseModeState(undefined,true);
 const duplicate=mouse.getMouseModeState(undefined,true);
 for(let step=0;step<12&&posted?.id===oldReadId;step++)await Promise.resolve();
 assert.notEqual(posted.id,oldReadId,'new Ready must not join the prior publication read');
 assert.equal(posted.cmd,'mouseMode.get');
 const freshId=posted.id;
 message({data:{id:oldReadId,result:{ok:true,mode:'off'}}});
 message({data:{id:freshId,result:{ok:true,mode:'auto'}}});
 await confirmMouseReceipt(successor);
 assert.equal((await second).mode,'auto');assert.equal((await duplicate).mode,'auto');
 assert.match((await firstOutcome).message,/电源状态/);
 const hiddenRead=mouse.getMouseModeState();
 const hiddenRejected=assert.rejects(hiddenRead,/电源状态/);
 for(let step=0;step<12&&posted?.cmd!=='mouseMode.get';step++)await Promise.resolve();
 assert.equal(posted.cmd,'mouseMode.get');
 message({data:{id:posted.id,result:{ok:true,mode:'on'}}});
 await confirmMouseReceipt({...successor,phase:'suspending',hardwareWritesAllowed:false,
  notificationPending:true,observedNotificationSequence:19,publicationRevision:9});
 await hiddenRejected;
 stopPower();
 await verifyStartupRead(root, transformSync);
 return {status:'PASS',cases:42,statusHint:await verifyMouseStatusHint(root),consumer:'bundled-production-gameproc-and-shared-mouse-admission;native-IPC-only;system-boundary-rejects-all-calls'};
}
