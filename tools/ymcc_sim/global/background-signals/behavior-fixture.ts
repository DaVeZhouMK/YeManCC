import assert from 'node:assert/strict';
import {backgroundGet,backgroundReadSelection,backgroundInstall,backgroundClear,dynamicBackgroundGet,dynamicBackgroundInstallUrl,dynamicBackgroundInstallOnline,dynamicBackgroundClear,getBackgroundOpacity,previewBackgroundOpacity,getBackgroundBlur,previewBackgroundBlur,saveBackgroundTuning,notifyBackgroundChanged} from '../../../../src/bridge/background';
import {nextLowBatteryStatic,shouldSkipVideoReconcile} from '../../../../src/bridge/backgroundPolicy';
import {refreshDynamicBackground,getDynamicBackgroundState} from '../../../../src/bridge/dynamicBackground';
import {gameMediaRevisions} from '../../../../src/bridge/gameMediaRevisionFence';
import {onSharedPowerLifecycle,isSharedPowerLifecycleAdmitted} from '../../../../src/bridge/powerLifecycleState';

const rows:any[]=[];let events:any[]=[];let calls:any[]=[];let subscriptions=0;
const game={pid:4242,processCreated:'133700000000000001',path:'X:/YMCC-FIXTURE/game.exe',title:'Synthetic Fixture',name:'Synthetic Fixture'};
const media=()=>({key:'exe-fixture',ready:true,dynamicReady:true,staticReady:true,deleted:false,identityVerified:true,bindingRevision:7,status:'ready',appId:123,name:'Synthetic Fixture',url:'https://game-media.localhost/fixture.mp4',localUrl:'https://game-media.localhost/fixture.mp4',asset:{id:'asset-fixture',revision:'v1',kind:'video',mime:'video/mp4',extension:'mp4',bytes:32},playback:{start:1,end:5,fit:'cover'}});
const power={phase:'ready',generation:1,suspendSerial:0,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:1,observedNotificationSequence:1,notificationPending:false};
const selectionPower={powerScope:[1,0,1] as const,powerPublicationRevision:1};
const lifecycleListeners=new Set<(value:unknown)=>void>();
const allowed=new Set(['power.lifecycle','game.detect','gameMedia.resolve','gameMedia.identity','gameMedia.legacy','gameMedia.background','background.get','background.install','background.clear','dynamicBackground.get','dynamicBackground.installUrl','dynamicBackground.installOnline','dynamicBackground.clear']);
let native:(op:string,args:any)=>any;
const fixture:any={settings:{dynamicBackgroundEnabled:true,steamDynamicWallpaperEnabled:true,steamWallpaperBackgroundDownload:false,backgroundOpacity:0.64,backgroundBlur:0},forbidden:[],get subscriptions(){return subscriptions;},set subscriptions(value:number){subscriptions=value;},
 async invoke(op:string,args:any,options:any){calls.push({op,args,options});if(!allowed.has(op)){this.forbidden.push(op);throw Error('FORBIDDEN_REAL_IO:'+op);}if(op==='power.lifecycle')return {...power};return native(op,args);},
 listen(name:string,listener:(value:unknown)=>void){if(name!=='power.lifecycleChanged')return; lifecycleListeners.add(listener);return()=>lifecycleListeners.delete(listener);},
 async writeSettings(patch:any){Object.assign(this.settings,patch);},
 async writeTuning(channel:string,expected:number,value:number,current:()=>boolean,permit:unknown){
  assert.deepEqual(permit,selectionPower);const opacity=channel==='opacity',factor=opacity?100:1,key=opacity?'backgroundOpacity':'backgroundBlur';
  assert.equal(Math.round(this.settings[key]*factor),expected);
  if(!current())return;
  await this.writeSettings({[key]:value/factor});return {changed:true,value};
 }};
(globalThis as any).__backgroundFixture=fixture;
(globalThis as any).window=new EventTarget();
(globalThis as any).CustomEvent=class<T> extends Event {detail:T;constructor(type:string,options:any){super(type);this.detail=options.detail;}};
(globalThis as any).localStorage={getItem(){fixture.forbidden.push('user-storage.get');throw Error('USER_STORAGE_NOT_ALLOWED');},setItem(){fixture.forbidden.push('user-storage.set');throw Error('USER_STORAGE_NOT_ALLOWED');},removeItem(){fixture.forbidden.push('user-storage.remove');throw Error('USER_STORAGE_NOT_ALLOWED');}};
for(const name of ['background:changed','background:opacity-changed','background:blur-changed','dynamic-background:loaded'])window.addEventListener(name,(event:any)=>events.push({name,detail:event.detail}));
function reset(){events=[];calls=[];fixture.settings.dynamicBackgroundEnabled=true;fixture.writeSettings=async(patch:any)=>{Object.assign(fixture.settings,patch);};native=(op,args)=>{if(op==='gameMedia.resolve')return media();if(op==='game.detect')return {...game};if(op==='gameMedia.background')return {queued:0};throw Error('UNEXPECTED_IO_OPERATION:'+op);};}
async function row(id:string,input:any,consumer:string,action:()=>Promise<any>|any){reset();try{const state=await action();await Promise.resolve();rows.push({id,status:'PASS',inputConsumerStateFeedback:{source:'source-derived-fixture',input,consumer,state,feedback:{events:[...events],calls:[...calls]}}});}catch(error:any){rows.push({id,status:'FAIL',inputConsumerStateFeedback:{source:'source-derived-fixture',input,consumer,state:'assertion-failed',feedback:{code:error.code||error.message,exceptionType:error.name,events:[...events],calls:[...calls]}}});}}
function noLoaded(){assert.equal(events.filter(x=>x.name==='dynamic-background:loaded').length,0);}
function deferred<T>(){let resolve!:(value:T)=>void;let reject!:(value:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {resolve,reject,promise};}

// Model the lifetime of the App's external subscriber, not its lifecycle logic.
const ready=deferred<void>();
const releasePower=onSharedPowerLifecycle(state=>{if(isSharedPowerLifecycleAdmitted(state))ready.resolve();});
try{
await ready.promise;
assert.deepEqual(calls.map(call=>call.op),['power.lifecycle']);
await row('policy.hysteresis',{percentages:[18,23,26],ac:0,chargeW:-8},'backgroundPolicy.nextLowBatteryStatic',()=>{let state=false;const actual=[18,23,26].map(batteryPercent=>(state=nextLowBatteryStatic(state,{ac:0,hasBattery:true,batteryPercent,chargeW:-8},true)));assert.deepEqual(actual,[true,true,false]);assert.equal(nextLowBatteryStatic(true,{ac:1,hasBattery:true,batteryPercent:18,chargeW:4},true),false);assert.equal(nextLowBatteryStatic(true,null,false),false);return actual;});
await row('policy.invalid-samples',{invalidFields:['NaN-percent','Infinity-percent','NaN-chargeW','unknown-ac','wrong-bool']},'backgroundPolicy.nextLowBatteryStatic',()=>{const samples:any[]=[{ac:0,hasBattery:true,batteryPercent:NaN,chargeW:-8},{ac:0,hasBattery:true,batteryPercent:Infinity,chargeW:-8},{ac:0,hasBattery:true,batteryPercent:10,chargeW:NaN},{ac:255,hasBattery:true,batteryPercent:10,chargeW:-8},{ac:0,hasBattery:'true',batteryPercent:10,chargeW:-8}];for(const sample of samples)for(const state of [false,true])assert.equal(nextLowBatteryStatic(state,sample,true),state,'bad sample must preserve current state');return {retainsBothStates:true};});
await row('policy.video-reconciliation',{allBooleanCombinations:true},'backgroundPolicy.shouldSkipVideoReconcile',()=>{for(const intent of [false,true])for(const shouldPlay of [false,true])for(const actual of [false,true])assert.equal(shouldSkipVideoReconcile(intent,shouldPlay,actual),intent===shouldPlay&&actual===shouldPlay);return {combinations:8};});
await row('bridge.fixed-and-dynamic-requests',{source:'fixture-only.mp4',target:game},'background.ts IPC request builders',async()=>{native=(op,args)=>({enabled:!op.endsWith('clear'),url:op.endsWith('clear')?'':'https://user-assets.localhost/fixture.mp4'});await backgroundGet();await backgroundReadSelection(selectionPower);await backgroundInstall('fixture-only.mp4','old',selectionPower);await backgroundClear('new',selectionPower);await dynamicBackgroundGet();await dynamicBackgroundInstallUrl('https://fixture.invalid/video.mp4','video',123,'Synthetic Fixture','fixture',selectionPower,game);await dynamicBackgroundInstallOnline('https://fixture.invalid/video.mp4',['https://fixture.invalid/fallback.mp4'],123,'Synthetic Fixture','fixture',selectionPower,'video',game);await dynamicBackgroundClear(selectionPower);assert.deepEqual(calls.map(x=>x.op),['background.get','background.get','background.install','background.clear','dynamicBackground.get','dynamicBackground.installUrl','dynamicBackground.installOnline','dynamicBackground.clear']);assert.deepEqual(calls[1].args,{withSelector:true,...selectionPower});assert.deepEqual(calls[2].args,{source:'fixture-only.mp4',expectedSelector:'old',...selectionPower});assert.deepEqual(calls[3].args,{expectedSelector:'new',...selectionPower});assert.equal(calls[2].options.timeoutMs,30000);assert.equal(calls[5].options.timeoutMs,120000);assert.equal(calls[5].args.processCreated,game.processCreated);for(const call of calls.slice(5)){assert.deepEqual(call.args.powerScope,selectionPower.powerScope);assert.equal(call.args.powerPublicationRevision,selectionPower.powerPublicationRevision);}return {requests:calls.length,transport:'memory-only'};});
await row('bridge.visual-settings-feedback',{opacity:4,blur:99},'background.ts preview normalization -> scoped settings IO',async()=>{const opacity=previewBackgroundOpacity(4),blur=previewBackgroundBlur(99);assert.equal(opacity,0.8);assert.equal(blur,24);assert.equal(getBackgroundOpacity(),0.64);assert.equal(getBackgroundBlur(),0);await saveBackgroundTuning('opacity',64,80,()=>true,selectionPower);await saveBackgroundTuning('blur',0,24,()=>true,selectionPower);assert.equal(getBackgroundOpacity(),0.8);assert.equal(getBackgroundBlur(),24);assert.deepEqual(events.map(x=>x.name),['background:opacity-changed','background:blur-changed']);notifyBackgroundChanged({enabled:true,url:'https://user-assets.localhost/fixture.png?v=1',kind:'image'});assert.match(events[2].detail.url,/&ui=\d+$/);return {opacity,blur};});
await row('bridge.settings-io-failure',{writeRejects:true},'background.ts saveBackgroundTuning',async()=>{fixture.writeSettings=async()=>{throw Error('FIXTURE_SETTINGS_WRITE_FAILED');};await assert.rejects(saveBackgroundTuning('opacity',80,40,()=>true,selectionPower),/FIXTURE_SETTINGS_WRITE_FAILED/);assert.equal(events.length,0);return {rejected:true,successEvent:false};});
await row('bridge.native-io-failure',{nativeRejects:true},'background.ts backgroundInstall',async()=>{native=()=>{throw Error('FIXTURE_NATIVE_FAILED');};await assert.rejects(backgroundInstall('fixture-only.mp4','old',selectionPower),/FIXTURE_NATIVE_FAILED/);assert.equal(events.length,0);return {rejected:true};});
await row('dynamic.cached-media',{game,entries:['complete pair','dynamic cache missing its static pair']},'dynamicBackground.refresh -> real SharedGameMedia.lookup -> fresh game.detect -> loaded event',async()=>{
 const verify=async(staticReady:boolean,expectedCalls:string[])=>{
  const first=calls.length,firstEvent=events.length;
  native=op=>{if(op==='gameMedia.resolve')return {...media(),staticReady};if(op==='game.detect')return {...game};throw Error('UNEXPECTED_IO_OPERATION:'+op);};
  const result=await refreshDynamicBackground({...game});
  assert.equal(result?.state.enabled,true);assert.equal(result?.state.processCreated,game.processCreated);assert.equal(result?.state.mediaBindingRevision,7);
  assert.deepEqual(events.slice(firstEvent).map(x=>x.name),['dynamic-background:loaded']);
  assert.deepEqual(calls.slice(first).map(x=>x.op),expectedCalls);
  const detection=calls.at(-1);
  assert.equal(detection.args.expectedPowerGeneration,power.generation);
  assert.equal(detection.args.expectedPowerNotificationSequence,power.observedNotificationSequence);
  assert.equal(detection.args.expectedPowerSuspendSerial,power.suspendSerial);
  return result?.state;
 };
 // Keep the original second lookup assertion for the cache that still needs repair.
 await verify(false,['gameMedia.resolve','gameMedia.resolve','game.detect']);
 const complete=await verify(true,['gameMedia.resolve','game.detect']);
 return complete;
});
await row('dynamic.disabled-no-io',{enabled:false},'dynamicBackground.refresh/get',async()=>{fixture.settings.dynamicBackgroundEnabled=false;assert.equal(await refreshDynamicBackground({...game}),null);assert.deepEqual(await getDynamicBackgroundState(),{enabled:false,url:''});assert.equal(calls.length,0);noLoaded();return {disabled:true};});
await row('dynamic.duplicate-inflight',{samePidAndCreation:true},'dynamicBackground.backgroundInFlight map',async()=>{const gate=deferred<any>();native=(op)=>op==='gameMedia.resolve'?gate.promise:op==='game.detect'?{...game}:{queued:0};const first=refreshDynamicBackground({...game}),second=refreshDynamicBackground({...game});assert.equal(calls.length,1);gate.resolve(media());assert.deepEqual(await first,await second);assert.equal(events.filter(x=>x.name==='dynamic-background:loaded').length,1);return {oneInputLookup:true,oneLoadedEvent:true};});
await row('dynamic.coalesced-ready',{sameGame:true,sameGeneration:true,suspendSerialChanged:true,oldLegacyHeld:true},'public power -> dynamicBackground refresh and legacy migration',async()=>{
 const oldReply=deferred<any>(),oldEntered=deferred<void>();let legacy=0;
 native=(op)=>{
  if(op==='gameMedia.resolve')return {...media(),ready:false};
  if(op==='gameMedia.identity')return {appId:123,verified:true};
  if(op==='gameMedia.legacy'){if(++legacy===1){oldEntered.resolve();return oldReply.promise;}return {...media(),bindingRevision:8,currentGameWallpaperFallback:true};}
  if(op==='game.detect')return {...game};
  throw Error('UNEXPECTED_IO_OPERATION:'+op);
 };
 const old=refreshDynamicBackground({...game});
 try{
  await Promise.race([oldEntered.promise,old.then(()=>assert.fail('Old legacy migration was not reached'))]);
  const oldSignal=calls.find(call=>call.op==='gameMedia.legacy')?.options?.signal;
  ++power.suspendSerial;++power.publicationRevision;++power.observedNotificationSequence;
  for(const listener of lifecycleListeners)listener({...power});
  const fresh=refreshDynamicBackground({...game});
  assert.equal(calls.filter(call=>call.op==='gameMedia.resolve').length,2,'New Ready must not join the old Promise');
  assert.equal((await fresh)?.state.mediaBindingRevision,8);
  assert.equal(await old,null,'Old caller must settle before its transport reply');
  assert.equal(oldSignal?.aborted,true);
  oldReply.resolve({...media(),currentGameWallpaperFallback:true});
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.deepEqual(events.filter(x=>x.name==='dynamic-background:loaded').map(x=>x.detail.mediaBindingRevision),[8]);
  return {oldRetiredBeforeReply:true,newRevision:8,legacyCalls:legacy};
 }finally{oldReply.resolve(null);await old.catch(()=>{});}
});
await row('dynamic.result-handoff',{notificationAfterLoaded:true},'dynamicBackground result handoff',async()=>{
 let revision=10;
 native=op=>op==='game.detect'?{...game}:{...media(),bindingRevision:revision};
 const advance=()=>queueMicrotask(()=>queueMicrotask(()=>{
  ++power.publicationRevision;++power.observedNotificationSequence;
  for(const listener of lifecycleListeners)listener({...power});
 }));
 window.addEventListener('dynamic-background:loaded',advance,{once:true});
 try{
  assert.equal(await refreshDynamicBackground({...game}),null,'Revoked result must not escape the bridge');
  revision=11;
  assert.equal((await refreshDynamicBackground({...game}))?.state.mediaBindingRevision,11);
  assert.deepEqual(events.map(event=>event.detail.mediaBindingRevision),[10,11]);
  return {oldResultRetired:true,newRevision:11};
 }finally{window.removeEventListener('dynamic-background:loaded',advance);}
});
await row('dynamic.pid-reuse',{samePid:true,newProcessCreated:'133700000000000002'},'dynamicBackground fresh process valve',async()=>{native=(op)=>op==='game.detect'?{...game,processCreated:'133700000000000002'}:media();assert.equal(await refreshDynamicBackground({...game}),null);noLoaded();return {rejectedStaleIdentity:true};});
await row('dynamic.missing-process-identity',{processCreated:''},'dynamicBackground process admission',async()=>{await assert.rejects(refreshDynamicBackground({...game,processCreated:''}),/进程身份/);assert.equal(calls.length,0);noLoaded();return {rejectedBeforeIo:true};});
await row('dynamic.disabled-during-request',{settingsChangedWhilePending:true},'dynamicBackground refresh final admission',async()=>{const gate=deferred<any>();native=(op)=>op==='gameMedia.resolve'?gate.promise:op==='game.detect'?{...game}:{queued:0};const pending=refreshDynamicBackground({...game});fixture.settings.dynamicBackgroundEnabled=false;gate.resolve(media());assert.equal(await pending,null);noLoaded();return {ignoredLateReply:true};});
await row('dynamic.read-disabled-during-request',{settingsChangedDuringGet:true},'dynamicBackground.getDynamicBackgroundState final admission',async()=>{const gate=deferred<any>(),entered=deferred<void>();let detected=0;native=(op)=>op==='game.detect'?(++detected===1?{...game}:(entered.resolve(),gate.promise)):media();const pending=getDynamicBackgroundState();await Promise.race([entered.promise,pending.then(()=>assert.fail('Second real game.detect was not reached'))]);fixture.settings.dynamicBackgroundEnabled=false;gate.resolve({...game});assert.deepEqual(await pending,{enabled:false,url:''});return {ignoredLateRead:true};});
await row('dynamic.deleted-entry',{ready:true,deleted:true},'dynamicBackground.refresh/get cache contract',async()=>{native=(op)=>op==='game.detect'?{...game}:{...media(),deleted:true};assert.equal(await refreshDynamicBackground({...game}),null);assert.deepEqual(await getDynamicBackgroundState(),{enabled:false,url:''});noLoaded();return {deletedNotRendered:true};});
await row('dynamic.invalid-entry',{ready:'true',kind:'script',url:{unsafe:true}},'dynamicBackground runtime media receipt contract',async()=>{native=(op)=>op==='game.detect'?{...game}:{...media(),ready:'true',url:{unsafe:true},localUrl:null,asset:{...media().asset,kind:'script'}};assert.equal(await refreshDynamicBackground({...game}),null);assert.deepEqual(await getDynamicBackgroundState(),{enabled:false,url:''});noLoaded();return {invalidReceiptNotRendered:true};});
await row('dynamic.revision-invalidated',{newRevision:8,replyRevision:7},'dynamicBackground + real GameMediaRevisionFence',async()=>{native=(op)=>{if(op==='game.detect'){gameMediaRevisions.observe('exe-fixture',8);return {...game};}return media();};assert.equal(await refreshDynamicBackground({...game}),null);assert.deepEqual(await getDynamicBackgroundState(),{enabled:false,url:''});noLoaded();return {outdatedRevisionNotRendered:true};});
await row('dynamic.native-io-failure',{op:'game.detect',rejects:true},'dynamicBackground actual admission IO failure',async()=>{native=(op)=>{if(op==='game.detect')throw Error('FIXTURE_DETECT_FAILED');return {...media(),bindingRevision:9};};await assert.rejects(refreshDynamicBackground({...game}),/FIXTURE_DETECT_FAILED/);noLoaded();return {failurePreserved:true};});
await row('dynamic.missing-ack',{op:'game.detect',reply:null},'dynamicBackground exact process receipt',async()=>{native=(op)=>op==='game.detect'?null:{...media(),bindingRevision:9};assert.equal(await refreshDynamicBackground({...game}),null);assert.deepEqual(await getDynamicBackgroundState(),{enabled:false,url:''});noLoaded();return {noFalseLoadedEvent:true};});
await row('dynamic.pending-without-ack',{op:'gameMedia.resolve',heldReply:true},'dynamicBackground pending transport',async()=>{const gate=deferred<any>();native=()=>gate.promise;let settled=false;const pending=refreshDynamicBackground({...game,pid:4343}).finally(()=>{settled=true;});try{await Promise.resolve();await Promise.resolve();assert.equal(settled,false);noLoaded();return {completedBeforeReply:false,successReceipt:false};}finally{gate.resolve(null);await pending.catch(()=>{});}});
}finally{releasePower();}
assert.deepEqual(fixture.forbidden,[]);assert.equal(subscriptions,0);
console.log('BACKGROUND_BEHAVIOR_RECEIPT '+JSON.stringify({schemaVersion:1,status:rows.every(x=>x.status==='PASS')?'PASS':'FAIL',checks:rows,executedProductModules:['src/bridge/background.ts','src/bridge/backgroundPolicy.ts','src/bridge/dynamicBackground.ts','src/bridge/sharedGameMedia.ts','src/bridge/gameMediaRevisionFence.ts','src/bridge/steamMediaSource.ts'],safety:{realNativeCalls:0,userStorageReads:0,wallpaperChanged:false,hostStarted:false,appStarted:false,forbiddenCalls:fixture.forbidden,subscriptions}}));
process.exitCode=rows.every(x=>x.status==='PASS')?0:1;

