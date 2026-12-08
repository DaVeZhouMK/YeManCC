// Production frame model/service/runtime with memory-only native/storage boundaries.
import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import path from 'node:path';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
import {createPerformanceMemoryFixture} from './fixtures/performance_memory_fixture.mjs';
const postPowerAwaitOnly=process.argv.includes('--post-power-await-only');
const sharedPowerOnly=process.argv.includes('--shared-power-only');
const directed=postPowerAwaitOnly||sharedPowerOnly;
const req=createRequire(path.join(process.cwd(),'package.json')),{transformSync}=req('esbuild'),vue=req('vue');
const cases=[],out=path.resolve(process.env.YEMAN_FRAME_RATE_TEST_OUT || '../../Build/Validation/independent-frame-rates-20261009');fs.mkdirSync(out,{recursive:true});
function evaluate(text,imports={},globals={}){const module={exports:{}};vm.runInNewContext(transformSync(text,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console,structuredClone,require(name){if(name==='vue')return vue;if(name in imports)return imports[name];throw Error('unexpected dependency '+name)},...globals});return module.exports;}
const model=evaluate(fs.readFileSync('src/bridge/frameRateModel.ts','utf8'));
const performanceModels=evaluate(fs.readFileSync('src/bridge/performanceControls.ts','utf8'));
const settingsModel=directed?null:evaluate(req('esbuild').buildSync({entryPoints:['src/bridge/settingsRepository.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['vue']}).outputFiles[0].text);
let prefs={rtss:{future:'KEEP'},tdp:{fpsLimit:75,tdpMax:27,future:'TDP'},performanceSchedule:{}},generation=1,mode='ac',game=null,initialized=true,phase='ready',actual=75,failWrite=false,failReload=false,reliablePower=true,deviceTemplate='portable',readHook=null,storeHook=null;
let custom={entries:{},rtss:{}},schedule={configured:true,enabled:true,active:{ac:'balanced',dc:'balanced'},profiles:{ac:{balanced:{cpuPreset:'turbo',tdpMax:25,fpsTarget:30}},dc:{balanced:{cpuPreset:'balanced',tdpMax:12,fpsTarget:120}}}};
let targetAdmission=true,powerReadHook=null,writePreparationHook=null,reloadReceiptHook=null,templateReads=0;
let liveRtssLimit=null;
const readinessListeners=new Set(),appliedListeners=new Set();
const detectionPort={isGameStatusCurrent:()=>targetAdmission,isCurrentGameTarget:captured=>targetAdmission && captured===game,
 subscribeGameTargetReadiness:cb=>{readinessListeners.add(cb);return()=>readinessListeners.delete(cb);}};
let optimizer={enabled:false,target:90};const trace={writes:[],rtss:[],reloads:[],targets:[],performance:[],cores:[],phaseReads:0,powerReads:0,rtssReads:0};
const source=vue.ref('ac'),gameListeners=new Set(),customListeners=new Set(),scheduleListeners=new Set(),tasks=new Map();
const repository={getSettingsGeneration:()=>generation,assertSettingsGeneration:expected=>{if(expected!==generation)throw Error('generation-changed')},async readSettingsSection(key){if(storeHook){const hook=storeHook;storeHook=null;await hook()}return structuredClone(prefs[key]||{})},async saveSettingsSection(key,patch,expected){repository.assertSettingsGeneration(expected);prefs[key]={...prefs[key],...structuredClone(patch)};trace.writes.push({key,patch:structuredClone(patch)})}};
repository.updateSettings=async mutate=>{const next=structuredClone(prefs);await mutate(next);prefs=next;trace.writes.push({key:'rtss',patch:structuredClone(next.rtss)});};
const target={getPolicyGame:()=>game,isPolicyGameInitialized:()=>initialized,gamePolicyKey:g=>g?g.path.split(/[\/]/).at(-1).toLowerCase():'',subscribePolicyGameStatus(cb){gameListeners.add(cb);cb(game);return()=>gameListeners.delete(cb)}};
const float={isContinuousFloat:()=>false,getFloatInfo:()=>({...optimizer}),setFloatRtssLinked:()=>{},async setFloatTarget(fps){optimizer.target=fps;trace.targets.push(fps)}};
const yeman={async detectPerformanceTemplate(){templateReads++;return deviceTemplate},async detectPowerModeReliable(){trace.powerReads++;if(powerReadHook)await powerReadHook(trace.powerReads);return reliablePower?mode:null},async detectPowerMode(){trace.powerReads++;return mode},async readRtssLimit(){trace.rtssReads++;if(readHook){const hook=readHook;readHook=null;await hook()}return actual},async setRtssLimit(fps,current,retired,_scope,reuseMatchingLimit=false){if(writePreparationHook){const hook=writePreparationHook;writePreparationHook=null;const read=hook();await (retired?Promise.race([read,retired]):read);}if(current&&!current())return false;if(failWrite)throw Error('simulated-RTSS-write-failure');if(!reuseMatchingLimit||actual!==fps){actual=fps;trace.rtss.push(fps);}trace.reloads.push(fps);if(failReload)throw Error('simulated-live-reload-failure');if(reloadReceiptHook){const hook=reloadReceiptHook;reloadReceiptHook=null;await hook()}if(liveRtssLimit!==null)liveRtssLimit=actual;return true}};
let powerFact=null,residentNow=100000;
const powerSnapshot=()=>({phase,hardwareWritesAllowed:phase==='ready',generation:1,suspendSerial:0,observedNotificationSequence:0,
 ...(powerFact??{known:true,publicationRevision:1,notificationPending:false})});
let lifecycleReadHook=null, sharedLifecycleReadHook=null;
const api={powerLifecycle:{async get(_timeout,signal){trace.phaseReads++;return lifecycleReadHook?lifecycleReadHook(signal):powerSnapshot()}}};
const powerEvents=new Map();
const powerTimers=new Map();
const powerModule=evaluate(fs.readFileSync('src/bridge/powerLifecycleState.ts','utf8'),{'./ipc':{}},{queueMicrotask,setTimeout,clearTimeout,AbortController});
const sharedPower=powerModule.createSharedPowerLifecycleSource({read:async()=>sharedLifecycleReadHook?sharedLifecycleReadHook():powerSnapshot(),listen(name,callback){powerEvents.set(name,callback);return()=>powerEvents.delete(name);},
 ...(sharedPowerOnly?{clock:{setTimeout(fn,delay){const key={};powerTimers.set(key,{fn,delay});return key;},clearTimeout:key=>powerTimers.delete(key)}}:{})});
const perf={isPerformanceScheduleBusy:()=>false,async loadGameCustomConfig(){return structuredClone(custom)},async loadPerformanceSchedule(){return structuredClone(schedule)},resolveGameCustomProfiles:entry=>({ac:entry.acMode?schedule.profiles.ac[entry.acMode]:entry.ac,dc:entry.dcMode?schedule.profiles.dc[entry.dcMode]:entry.dc}),onGameCustomConfigChanged(cb){customListeners.add(cb);return()=>customListeners.delete(cb)},onPerformanceScheduleChanged(cb){scheduleListeners.add(cb);return()=>scheduleListeners.delete(cb)},async restorePerformanceScheduleIfConfigured(_side,options){trace.performance.push(game?.pid||null);return options?.withReceipt?{ownership:'auto',scope:game?'dedicated':'global',applied:true}:'auto'},reconcilePerformanceScheduleTdp:async()=>true};
if(!directed){
 const {continuousControlsFromSchedule,continuousControlsForEntry}=createPerformanceMemoryFixture().schedule;
 Object.assign(perf,{continuousControlsFromSchedule,continuousControlsForEntry});
}
const loadLimits=backend=>evaluate(fs.readFileSync('src/bridge/frameRateLimits.ts','utf8'),{'./gamedetect':detectionPort,'./settingsRepository':repository,'./yeman':yeman,'./gamePolicyTarget':target,'./frameRateModel':model,'./performanceSchedule':perf,'./autofloat':backend,'./api':api,'./powerSource':{powerSourceMode:source},'./powerLifecycleState':{...sharedPower,isSharedPowerLifecycleAdmitted:powerModule.isSharedPowerLifecycleAdmitted}},{AbortController});
const limits=loadLimits(float);
perf.onContinuousPerformanceApplied=cb=>{appliedListeners.add(cb);return()=>appliedListeners.delete(cb);};
const runtime=directed?null:evaluate(fs.readFileSync('src/bridge/gamePolicyRuntime.ts','utf8'),{'./performanceControls':performanceModels,'./gamedetect':detectionPort,'./powerSource':{powerSourceMode:source,powerSourceBatteryPresent:vue.ref(true)},'./yeman':yeman,'./frameRateLimits':limits,'./autofloat':float,'./gamePolicyTarget':target,'./performanceSchedule':perf,'@/scheduler':{registerScheduledTask(name,ms,run){tasks.set(name,{ms,run});return()=>tasks.delete(name)}},'./api':api,'./quickActionLock':{isQuickActionBusy:()=>false},'./gameCorePolicy':{onForegroundSmtApplied:()=>()=>{},detectGameCorePolicy:async()=>({heterogeneous:false,smtAvailable:false}),applyGameCorePolicy:async()=>({ok:true,applied:true}),clearGameCorePolicy:async()=>{trace.cores.push('clear');return true}},
 './powerLifecycleState':{...sharedPower,isSharedPowerLifecycleAdmitted:powerModule.isSharedPowerLifecycleAdmitted},
 './powerResume':evaluate(fs.readFileSync('src/bridge/powerResume.ts','utf8')),
 './monitorData':{subscribeMonitorControlSnapshot:()=>()=>{}},
 './monitorSnapshotSignals':evaluate(fs.readFileSync('src/bridge/monitorSnapshotSignals.ts','utf8'),{'./monitorFrameTime':evaluate(fs.readFileSync('src/bridge/monitorFrameTime.ts','utf8')),'./monitorCoreTiles':evaluate(fs.readFileSync('src/bridge/monitorCoreTiles.ts','utf8'))}),
},{AbortController,Date:class extends Date{static now(){return residentNow;}}});
async function flush(){for(let i=0;i<120;i++){await Promise.resolve();await vue.nextTick();}}
async function settleResident(){
 await flush();
 for(const advance of [0,3000,7000]){residentNow+=advance;await tasks.get('game-policy-runtime-retry')?.run();await flush();}
}
async function check(name,run){await run();cases.push(name)}
function resetTrace(){for(const key of ['writes','rtss','reloads','targets','performance','cores'])trace[key]=[]}
function rates(ac,dc){return model.frameRatePair({},ac,dc)}
function record(ac,dc){return model.dedicatedFrameRateRecord(rates(ac,dc))}

if(sharedPowerOnly){
 const results=[];
 const publish=patch=>{powerFact={...powerFact,...patch};powerEvents.get('power.lifecycleChanged')?.(powerSnapshot());};
 {
  const kind='retire-legacy-frame-migration-before-settings-dispatch';
  const saved=repository.saveSettingsSection;
  const previous=prefs;
  let entered,release,ready=true;
  const queued=new Promise(resolve=>{entered=resolve;});
  const held=new Promise(resolve=>{release=resolve;});
  const restore={read:work=>work(),check(){assert(ready,'retired frame migration');},admitted:()=>ready};
  try{
   game=null;generation++;prefs={rtss:{},tdp:{fpsLimit:45},performanceSchedule:{}};resetTrace();
   repository.saveSettingsSection=async(key,patch,expected,options,beforeSubmit)=>{
    entered();await held;beforeSubmit?.();return saved(key,patch,expected,options);
   };
   const first=limits.ensureGlobalFrameRates(restore).then(()=>null,error=>error);
   await queued;ready=false;release();
   const retired=await first;
   assert.equal(trace.writes.length,0,'the retired migration sent a settings write');
   assert.match(retired?.message??'',/retired frame migration/);
   const pair=await limits.ensureGlobalFrameRates({...restore,check(){},admitted:()=>true});
   assert.equal(pair.ac.fps,45);assert.equal(trace.writes.length,1);
   results.push({kind,status:'PASS'});
  }catch(error){results.push({kind,status:'FAIL',error:{message:error.message,stack:error.stack}});}
  finally{release();repository.saveSettingsSection=saved;prefs=previous;generation++;}
 }
 {
  const kind='incomplete-direct-ready-cannot-admit-before-public-readback';
  powerFact={phase:'ready',known:true,generation:78,hardwareWritesAllowed:true,inputReady:true,observedNotificationSequence:5,suspendSerial:10};
  game=null;prefs={rtss:{frameRates:rates(30,30)}};mode='ac';source.value='ac';initialized=true;actual=80;
  optimizer={enabled:true,target:75};resetTrace();
  let releasePublic;
  const heldPublic=new Promise(resolve=>{releasePublic=resolve;});
  sharedLifecycleReadHook=()=>heldPublic;
  const off=sharedPower.onSharedPowerLifecycle(()=>{});
  try{
   await flush();
   assert.equal(powerModule.isSharedPowerLifecycleAdmitted(sharedPower.getSharedPowerLifecycle()),false);
   assert.equal(await limits.applyIndependentFrameRates(),false,'a Ready without publication identity cannot grant an RTSS write');
   assert.deepEqual([trace.rtss,trace.reloads,trace.targets],[[],[],[]]);
   publish({publicationRevision:1});await flush();
   assert.equal(await limits.applyIndependentFrameRates(),true,'a complete current Ready can still resume');
   assert.deepEqual([trace.rtss,trace.reloads,trace.targets],[[30],[30],[30]]);
   results.push({kind,status:'PASS'});
  }catch(error){results.push({kind,status:'FAIL',error:{message:error.message,stack:error.stack}});}
  finally{off();sharedLifecycleReadHook=null;releasePublic(null);powerFact=null;assert.equal(powerTimers.size,0);}
 }
 {
  const kind='held-lifecycle-ipc-retires-on-merged-suspend';
  powerFact={phase:'ready',known:true,generation:79,hardwareWritesAllowed:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:6,suspendSerial:11};
  game=null;prefs={rtss:{frameRates:rates(30,30)}};mode='ac';source.value='ac';initialized=true;actual=80;
  optimizer={enabled:true,target:75};resetTrace();
  const off=sharedPower.onSharedPowerLifecycle(()=>{});await flush();
  let release,aborted=false,old;
  const prior=powerSnapshot();
  lifecycleReadHook=signal=>{
   lifecycleReadHook=null;
   return new Promise((resolve,reject)=>{
    release=()=>resolve(prior);
    signal?.addEventListener('abort',()=>{aborted=true;reject(Error('IPC request retired'));},{once:true});
   });
  };
  try{
   old=limits.applyIndependentFrameRates();await flush();assert(release,'original lifecycle read must be in flight');
   publish({publicationRevision:2,observedNotificationSequence:7,suspendSerial:12});
   assert.equal(await old,false);
   assert.equal(await limits.applyIndependentFrameRates(),true);
   assert.deepEqual(trace.rtss,[30]);assert.deepEqual(trace.targets,[30]);
   assert.equal(aborted,true,'the superseded lifecycle IPC must retire before the original reply');
   release();await flush();assert.deepEqual(trace.rtss,[30]);
   results.push({kind,status:'PASS'});
  }catch(error){results.push({kind,status:'FAIL',error:{message:error.message,stack:error.stack}});}
  finally{release?.();await old;lifecycleReadHook=null;off();powerFact=null;assert.equal(powerTimers.size,0);}
 }
 for(const kind of ['suspend-during-rtss-read','same-generation-sequence-at-final-power-read','queued-before-suspend','held-old-rtss-read','same-scope-readmission','same-scope-publication','pending-ready-refused','merged-suspend-held-power-read','merged-suspend-held-settings-read','merged-suspend-held-write-preparation','native-readback-ready-first','native-readback-suspend-first']){
  const merged=kind.startsWith('merged-suspend-');
  powerFact={phase:'ready',known:true,generation:80,hardwareWritesAllowed:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:7,suspendSerial:12};
  game=null;prefs={rtss:{frameRates:rates(30,30)}};mode='ac';source.value='ac';initialized=true;actual=kind==='same-generation-sequence-at-final-power-read'?30:80;
  const templateCase=kind==='merged-suspend-held-settings-read';
  if(templateCase)prefs.rtss.templateDefaults=true;
  const expectedFps=templateCase?120:30,templatesBefore=templateReads;
  optimizer={enabled:true,target:75};resetTrace();trace.powerReads=0;
  const releaseObserver=sharedPower.onSharedPowerLifecycle(state=>{
   if(kind==='same-scope-readmission'&&state.notificationPending)publish({notificationPending:false,publicationRevision:3});
  });await flush();
  let release,enter,task,queued,successor,observed;
  const reached=new Promise(resolve=>{enter=resolve}),held=new Promise(resolve=>{release=resolve});
  try{
   if(kind.startsWith('native-readback-')){
    const prior=powerSnapshot(),suspended=kind==='native-readback-suspend-first';
    powerFact={...prior,suspendSerial:13,publicationRevision:2,observedNotificationSequence:8,
     ...(suspended?{phase:'suspended',hardwareWritesAllowed:false,inputReady:false}:{})};
    assert.equal(await limits.applyIndependentFrameRates(),false,'old request must not adopt the new snapshot');
    assert.deepEqual(trace.rtss,[]);assert.deepEqual(trace.targets,[]);
    assert.equal(sharedPower.getSharedPowerLifecycle().suspendSerial,13,'undelivered Native readback must advance the public scope');
    if(suspended){
     assert.equal(sharedPower.getSharedPowerLifecycle().hardwareWritesAllowed,false);
     assert.equal(await limits.applyIndependentFrameRates(),false,'unconfirmed Ready cannot write');
     assert.equal(powerTimers.size,1,'same public source owns the missing Ready retry');
     powerFact={...powerFact,phase:'ready',hardwareWritesAllowed:true,inputReady:true,publicationRevision:3,observedNotificationSequence:9};
     const [key,timer]=powerTimers.entries().next().value;powerTimers.delete(key);timer.fn();await flush();
     assert.equal(powerTimers.size,0);
    }
    powerEvents.get('power.lifecycleChanged')?.(prior);await flush();
    assert.equal(sharedPower.getSharedPowerLifecycle().suspendSerial,13,'delayed old publication cannot regress the source');
    assert.equal(await limits.applyIndependentFrameRates(),true);
    assert.deepEqual(trace.rtss,[30]);assert.deepEqual(trace.targets,[30]);
    assert.equal(sharedPower.getSharedPowerLifecycleDiagnostics().subscriberCount,1);
    results.push({kind,status:'PASS',observed:{retiredWrites:0,successorWrites:[...trace.rtss]}});
    continue;
   }
   if(kind==='pending-ready-refused'){
    publish({notificationPending:true,publicationRevision:2});
    task=limits.applyIndependentFrameRates();
   }else{
    if(kind==='same-generation-sequence-at-final-power-read')powerReadHook=async n=>{if(n===3){enter();await held;}};
    else if(kind==='merged-suspend-held-power-read')powerReadHook=async n=>{if(n===1){enter();await held;}};
    else if(kind==='merged-suspend-held-settings-read')storeHook=()=>{enter();return held;};
    else if(kind==='merged-suspend-held-write-preparation')writePreparationHook=()=>{enter();return held;};
    else readHook=()=>{enter();return held;};
    task=limits.applyIndependentFrameRates();
    let timeout;
    try{await Promise.race([reached,task.then(()=>{throw Error('operation did not reach held boundary');}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('held boundary timeout')),1200);})]);}
    finally{clearTimeout(timeout);}
    if(kind==='queued-before-suspend')queued=limits.applyIndependentFrameRates();
    if(kind==='suspend-during-rtss-read'||kind==='queued-before-suspend'||kind==='held-old-rtss-read'){
     publish({phase:'suspended',hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:8});
     publish({phase:'ready',generation:81,hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:9});
     powerEvents.get('power.suspending')?.({phase:'suspending',generation:80});
    }else if(kind==='same-generation-sequence-at-final-power-read')publish({publicationRevision:2,observedNotificationSequence:8});
     else if(kind==='same-scope-readmission')publish({notificationPending:true,publicationRevision:2});
     else if(merged)publish({suspendSerial:13});
    else publish({publicationRevision:2});
   }
    if(kind==='held-old-rtss-read'||kind==='same-scope-readmission'||merged){
    successor=limits.applyIndependentFrameRates();
    let timeout;
    try{
      const [oldApplied,newApplied]=await Promise.race([Promise.all([task,successor]),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('new Ready remained queued behind the revoked read: '+kind)),1200);})]);
     assert.equal(oldApplied,false);assert.equal(newApplied,true);
     assert.deepEqual(trace.rtss,[expectedFps]);assert.deepEqual(trace.targets,[expectedFps]);
     assert.equal(sharedPower.getSharedPowerLifecycleDiagnostics().subscriberCount,1,'revoked reader retained its subscription');
     if(templateCase)assert.equal(templateReads,templatesBefore+1,'current Ready must perform the template read');
     release();await flush();
     if(templateCase)assert.equal(templateReads,templatesBefore+1,'retired settings response must not start a template read');
     assert.deepEqual(trace.rtss,[expectedFps]);assert.deepEqual(trace.targets,[expectedFps]);
     results.push({kind,status:'PASS',observed:{oldApplied,newApplied,rtss:[...trace.rtss],targets:[...trace.targets]}});
     continue;
    }finally{clearTimeout(timeout);}
   }
   release();
   const applied=await task,queuedApplied=queued?await queued:undefined;
   observed={applied,queuedApplied,rtss:[...trace.rtss],targets:[...trace.targets]};
   if(kind==='same-scope-publication'){
    assert.equal(applied,true);assert.deepEqual(trace.rtss,[30]);assert.deepEqual(trace.targets,[30]);
   }else{
    assert.equal(applied,false,'old or unconfirmed request must not report success');
    if(queued)assert.equal(queuedApplied,false,'queued old request must not borrow the new Ready');
    assert.deepEqual(trace.rtss,[]);assert.deepEqual(trace.targets,[]);
    assert.equal(sharedPower.getSharedPowerLifecycleDiagnostics().subscriberCount,1,'request observer must be released');
    if(kind==='pending-ready-refused')publish({notificationPending:false,publicationRevision:3});
    assert.equal(await limits.applyIndependentFrameRates(),true,'a current request can proceed on accepted Ready');
    assert.equal(actual,30);assert.deepEqual(trace.targets,[30]);
   }
   assert.equal(sharedPower.getSharedPowerLifecycleDiagnostics().subscriberCount,1);
   results.push({kind,status:'PASS',observed});
  }catch(error){results.push({kind,status:'FAIL',observed,error:{message:error.message,stack:error.stack}});}
   finally{release();await Promise.allSettled([task,queued,successor]);readHook=powerReadHook=storeHook=writePreparationHook=null;releaseObserver();powerFact=null;assert.equal(powerTimers.size,0,'scope teardown releases the shared readback clock');}
 }
 for(const confirmed of [true,false]){
  const kind=confirmed?'confirmed-reload-receipt-crosses-suspend':'failed-reload-receipt-crosses-suspend';
  powerFact={phase:'ready',known:true,generation:80,hardwareWritesAllowed:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:7,suspendSerial:12};
  game=null;prefs={rtss:{frameRates:rates(30,30)}};mode='ac';source.value='ac';actual=80;optimizer={enabled:true,target:75};resetTrace();
  const off=sharedPower.onSharedPowerLifecycle(()=>{});await flush();
  let enter,release,old,next;const reached=new Promise(resolve=>{enter=resolve}),held=new Promise(resolve=>{release=resolve});
  try{
   reloadReceiptHook=async()=>{enter();await held;if(!confirmed)throw Error('reload did not complete');};
   old=limits.applyIndependentFrameRates().then(value=>({value}),error=>({error}));
   await Promise.race([reached,old.then(()=>{throw Error('RTSS did not reach the reload receipt');})]);
   publish({suspendSerial:13,observedNotificationSequence:8,publicationRevision:2});
   next=limits.applyIndependentFrameRates();await flush();
   assert.deepEqual(trace.rtss,[30],'the new scope waits for the submitted action to settle');
   assert.deepEqual(trace.targets,[]);
   release();const oldResult=await old;
   if(confirmed)assert.equal(oldResult.value,false,'the old scope cannot report current success');
   else assert.match(oldResult.error?.message??'',/reload did not complete/);
   assert.equal(await next,true);
   assert.deepEqual(trace.rtss,[30],'a matching profile is not rewritten');assert.deepEqual(trace.reloads,confirmed?[30]:[30,30],'only an unconfirmed reload should be repeated');
   assert.deepEqual(trace.targets,[30],'only the current scope applies the optimizer target');
   results.push({kind,status:'PASS'});
  }catch(error){results.push({kind,status:'FAIL',error:{message:error.message,stack:error.stack}});}
  finally{release();await Promise.allSettled([old,next]);off();powerFact=null;reloadReceiptHook=null;assert.equal(powerTimers.size,0);}
 }
 for(const kind of ['legacy-profile-read-after-suspend','legacy-profile-read-after-coalesced-ready','unsupported-profile-global-fallback']){
  const fallback=kind==='unsupported-profile-global-fallback';
  let enter,release,task,successor,first=true;
  const reached=new Promise(resolve=>{enter=resolve}),held=new Promise(resolve=>{release=resolve});
  const legacy={version:1,entries:{'game.exe':{displayName:'Game',enabled:true}},rtss:{'game.exe':record(45,35)}};
  const owner=createPerformanceMemoryFixture({gameActive:true,ports:{...(fallback?{initialCustom:{...legacy,version:2}}:{customDocuments:[]}),initialSettings:{gameCustom:legacy},
   async beforeSettingsRead(key){if(key==='gameCustom'&&first){first=false;enter();await held;}}
  }});
  const originalLoad=perf.loadGameCustomConfig;
  perf.loadGameCustomConfig=owner.schedule.loadGameCustomConfig;
  powerFact={phase:'ready',known:true,generation:80,hardwareWritesAllowed:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:7,suspendSerial:12};
  game=owner.game;prefs={rtss:{frameRates:rates(30,30)}};actual=80;optimizer={enabled:true,target:75};resetTrace();
  const stop=sharedPower.onSharedPowerLifecycle(()=>{});
  try{
   await flush();task=limits.applyIndependentFrameRates();
   if(fallback){
    assert.equal(await task,true);assert.deepEqual(trace.rtss,[30]);assert.deepEqual(trace.targets,[30]);
    assert.equal(owner.schedule.getGameCustomRecoveryState().reason,'unsupported');assert.deepEqual(owner.effects,[]);
    results.push({kind,status:'PASS',observed:{storageWrites:owner.effects.length,rtss:[...trace.rtss]}});
    continue;
   }
   await Promise.race([reached,task.then(()=>{throw Error('RTSS did not reach the real legacy read');})]);
   if(kind==='legacy-profile-read-after-suspend')publish({phase:'suspended',hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:8,suspendSerial:13});
   publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:9,suspendSerial:13});
   assert.equal(await task,false);assert.deepEqual(trace.rtss,[]);
   release();
   // Joining the real repository queue guarantees the retired read has settled.
   await owner.schedule.loadGameCustomConfig('read-only');
   assert.deepEqual(owner.effects,[],'retired RTSS read migrated legacy settings');
   successor=limits.applyIndependentFrameRates();assert.equal(await successor,true);
   assert.deepEqual(trace.rtss,[45]);assert.deepEqual(trace.targets,[45]);
   assert.deepEqual(owner.effects,[],'current RTSS applies the legacy cap without migrating its source');
   assert.equal(JSON.stringify(owner.settings.gameCustom),JSON.stringify(legacy));
   assert.equal(sharedPower.getSharedPowerLifecycleDiagnostics().subscriberCount,1);
   results.push({kind,status:'PASS',observed:{storageWrites:owner.effects.length,rtss:[...trace.rtss],targets:[...trace.targets]}});
  }catch(error){results.push({kind,status:'FAIL',observed:{storageEffects:owner.effects,rtss:trace.rtss},error:{message:error.message,stack:error.stack}});}
  finally{release();await Promise.allSettled([task,successor]);perf.loadGameCustomConfig=originalLoad;stop();powerFact=null;assert.equal(powerTimers.size,0);}
 }
 {
  const kind='ready-while-float-owner-drains',intervals=new Set();let interval,release,enter,closing;
  const held=new Promise(resolve=>{release=resolve}),reached=new Promise(resolve=>{enter=resolve});
  const realFloat=evaluate(fs.readFileSync('src/bridge/autofloat.ts','utf8'),{
   './powerLifecycleState':{...powerModule,...sharedPower},
   './gamePolicyTarget':target,'./performanceControls':performanceModels,
   './monitorControlFramerate':evaluate(fs.readFileSync('src/bridge/monitorControlFramerate.ts','utf8')),
   './monitorSnapshotSignals':{},'./tdpStaticDiagnostics':{observePerformanceReceipt:()=>{}},
   './ipc':{invoke:async()=>({ok:false})},'./settingsRepository':repository,
   './monitorData':{acquireMonitorDemand:()=>()=>{},subscribeMonitorControlSnapshot:()=>()=>{},monitorDemandConfirmed:()=>({fps:true}),monitorSnapshotEpoch:()=>1,
    readMonitorSnapshot:()=>{enter();return held;}},
   './yeman':{...yeman,PW:{YEMAN:'policy'},getActiveScheme:async()=>'',readPowerParams:async()=>null,
    applyFloatPowerParams:async()=>true,getTdpHardwareMinimum:()=>2,getTdpHardwareMaximum:()=>45,
    getTdpExecutionCapability:async()=>({ready:false}),ensureTdpDaemon:async()=>false}
  },{performance,window:{setTimeout:()=>0,clearTimeout(){}},setInterval(fn){interval=fn;intervals.add(1);return 1;},clearInterval(id){intervals.delete(id);}});
  const service=loadLimits(realFloat),bank={...performanceModels.defaultContinuousBank('ac'),tdp:15};
  powerFact={phase:'ready',known:true,generation:80,hardwareWritesAllowed:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:7,suspendSerial:12};
  game=null;mode='ac';source.value='ac';prefs={rtss:{frameRates:rates(45,35)},tdp:{float:{target:75}}};actual=30;resetTrace();
  const stop=sharedPower.onSharedPowerLifecycle(()=>{});
  try{
   await flush();realFloat.setFloatRtssLinked(false);
   await realFloat.enableContinuousFloat(bank,'ac',75,async()=>true,async()=>{});assert.equal(intervals.size,1);
   interval();await reached;
   publish({phase:'suspended',hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:8,suspendSerial:13});
   closing=realFloat.disableFloat();
   assert(realFloat.getFloatInfo().enabled&&!realFloat.isContinuousFloat(),'old monitor read must hold the close after owner retirement');
   publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:9,suspendSerial:13});
   assert.equal(await service.applyIndependentFrameRates(),true);assert.deepEqual(trace.rtss,[45]);
   assert.deepEqual(trace.writes,[],'Ready rewrote the float preference while the prior owner was draining');
   assert.equal(realFloat.getFloatInfo().target,75);
   release(null);await closing;assert.equal(intervals.size,0);
   await realFloat.enableContinuousFloat(bank,'ac',75,async()=>true,async()=>{});
   assert.equal(await service.applyIndependentFrameRates(),true);assert.equal(realFloat.getFloatInfo().target,45);
   assert.deepEqual(trace.writes,[]);assert.deepEqual(trace.rtss,[45]);
   results.push({kind,status:'PASS',observed:{preferenceWrites:trace.writes.length,rtss:trace.rtss,newTarget:realFloat.getFloatInfo().target}});
  }catch(error){results.push({kind,status:'FAIL',observed:{writes:trace.writes,rtss:trace.rtss},error:{message:error.message,stack:error.stack}});}
  finally{release(null);await closing;await realFloat.disableFloat();stop();powerFact=null;assert.equal(intervals.size,0);assert.equal(powerTimers.size,0);}
 }
 const result={option:'--shared-power-only',passed:results.filter(x=>x.status==='PASS').length,failed:results.filter(x=>x.status==='FAIL').length,cases:results,sourceBindings:['src/bridge/frameRateLimits.ts','src/bridge/autofloat.ts','src/bridge/performanceSchedule.ts','src/bridge/powerLifecycleState.ts','tools/fixtures/performance_memory_fixture.mjs','tools/independent_frame_rates_selftest.mjs'].map(file=>({file,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')}))};
 fs.writeFileSync(path.join(out,'service-results.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({option:result.option,passed:result.passed,failed:result.failed}));
 if(result.failed)process.exitCode=1;
}else if(postPowerAwaitOnly){
 const results=[];
 for(const kind of ['stable','same-pid-new-identity-generation','unknown-retained-display','caller-cancelled']){
  targetAdmission=true;game={pid:101,processCreated:'134380749298323014',path:'C:/Games/a.exe',name:'a.exe',identityGeneration:11,generation:30};
  prefs={rtss:{frameRates:rates(30,30)}};custom={entries:{},rtss:{}};mode='ac';source.value='ac';initialized=true;phase='ready';actual=30;reliablePower=true;optimizer={enabled:true,target:75};resetTrace();trace.powerReads=0;
  let released,reached,callerCurrent=true;
  const hold=new Promise(resolve=>{released=resolve}),entered=new Promise(resolve=>{reached=resolve});
  powerReadHook=async ordinal=>{if(ordinal===3){reached();await hold;}};
  let observed,task;
  try{
   task=limits.applyIndependentFrameRates(()=>callerCurrent);
   let boundaryTimer;
   try { await Promise.race([entered, task.then(()=>{throw Error('FINAL_POWER_AWAIT_NOT_REACHED');}), new Promise((_,reject)=>{boundaryTimer=setTimeout(()=>reject(Error('FINAL_POWER_AWAIT_NOT_REACHED')),1200);})]); }
   finally { clearTimeout(boundaryTimer); }
   assert.equal(trace.powerReads,3,'must stop at the final power await');
   if(kind==='same-pid-new-identity-generation')game={...game,identityGeneration:12,generation:31};
   if(kind==='unknown-retained-display')targetAdmission=false;
   if(kind==='caller-cancelled')callerCurrent=false;
   released();const applied=await task;
   observed={applied,optimizerTarget:optimizer.target,targets:[...trace.targets],rtssWrites:[...trace.rtss],powerReads:trace.powerReads,retainedDisplayPid:game.pid};
   assert.deepEqual(trace.rtss,[],'equal disk cap isolates final-await mutation');
   if(kind==='stable'){assert.equal(applied,true);assert.deepEqual(trace.targets,[30]);assert.equal(optimizer.target,30);}
   else {assert.equal(applied,false,'revoked final-await operation must return false');assert.deepEqual(trace.targets,[],'revoked final-await operation must not update optimizer');assert.equal(optimizer.target,75);}
   results.push({kind,status:'PASS',observed});
  }catch(error){results.push({kind,status:'FAIL',observed,error:{name:error.name,message:error.message,code:error.code,stack:error.stack}});}
  finally{released();if(task)await task.catch(()=>{});powerReadHook=null;}
 }
 const result={suite:'independent_frame_rates_selftest',option:'--post-power-await-only',selected:results.length,passed:results.filter(row=>row.status==='PASS').length,failed:results.filter(row=>row.status==='FAIL').length,cases:results,sourceBindings:['src/bridge/frameRateLimits.ts','src/bridge/frameRateModel.ts'].map(file=>({file,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')})),identityClosureComplete:false,actualFrameService:true,detectorAdmission:'inert boolean/reference port, not native detection validation',yemanAndFloat:'memory ports',runtimeStarted:false,fullOriginalSuiteExecuted:false};
 fs.writeFileSync(path.join(out,'service-results.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({suite:result.suite,option:result.option,passed:result.passed,failed:result.failed}));if(result.failed)process.exitCode=1;
}else{
await check('Fresh model, actual settings defaults and global read all use locked AC 120/DC 60 without saving',async()=>{const before=prefs;const pair=model.frameRatePair({});assert.equal(pair.ac.fps,120);assert.equal(pair.dc.fps,60);const fresh=settingsModel.normalizeSettings({});assert.equal(fresh.rtss.frameRates.ac.fps,120);assert.equal(fresh.rtss.frameRates.dc.fps,60);prefs=fresh;generation++;resetTrace();const loaded=await limits.loadGlobalFrameRates();assert.equal(loaded.ac.fps,120);assert.equal(loaded.dc.fps,60);assert.equal(trace.writes.length,0);prefs=before;generation++});
await check('New presets do not hide explicit legacy scalar zero/120 or old profile FPS; saved independent values win',()=>{for(const fps of [0,120,75]){const legacy=settingsModel.normalizeSettings({tdp:{fpsLimit:fps}});assert.equal(legacy.tdp.fpsLimit,fps);assert.equal(legacy.rtss.frameRates,undefined)}const prior=settingsModel.normalizeSettings({performanceSchedule:{profiles:{dc:{eco:{fpsTarget:35}}}}});assert.equal(prior.rtss.frameRates,undefined);const saved=settingsModel.normalizeSettings({tdp:{fpsLimit:75},rtss:{frameRates:rates(85,45),future:'KEEP'}});assert.equal(saved.rtss.frameRates.ac.fps,85);assert.equal(saved.rtss.frameRates.dc.fps,45);assert.equal(saved.rtss.future,'KEEP');const partial=settingsModel.normalizeSettings({rtss:{frameRates:{ac:{fps:90,ceiling:120,lastFps:90}}}});assert.equal(partial.rtss.frameRates.ac.fps,90);assert.equal(partial.rtss.frameRates.dc.fps,60)});
await check('Production dedicated save seeds a new entry at 120/60 even when global is 90/35 and retains an existing pair',async()=>{
 const owner=createPerformanceMemoryFixture({ports:{initialSettings:{performanceSchedule:{configured:false,enabled:false},rtss:{frameRates:rates(90,35)}}}});
 await owner.schedule.saveGameCustomConfig({version:1,entries:{'new.exe':{}},rtss:{}});
 const added=await owner.schedule.loadGameCustomConfig();assert.equal(added.rtss['new.exe'].acFps,120);assert.equal(added.rtss['new.exe'].dcFps,60);
 await owner.schedule.saveGameCustomConfig({version:1,entries:{'old.exe':{}},rtss:{'old.exe':record(85,45)}});
 const retained=await owner.schedule.loadGameCustomConfig();assert.equal(retained.rtss['old.exe'].acFps,85);assert.equal(retained.rtss['old.exe'].dcFps,45);
 assert.equal(owner.settings.rtss.frameRates.ac.fps,90);assert.equal(owner.settings.rtss.frameRates.dc.fps,35);assert.equal(owner.hardwareWrites.length,0);
});
await check('Legacy single FPS scalar migrates read-only into two modes without erasing TDP/unknown data',async()=>{const pair=await limits.loadGlobalFrameRates();assert.equal(pair.ac.fps,75);assert.equal(pair.dc.fps,75);assert.equal(trace.writes.length,0);await limits.saveGlobalFrameRate('ac',110);assert.equal((await limits.loadGlobalFrameRates()).dc.fps,75);assert.equal(prefs.rtss.future,'KEEP');assert.equal(prefs.tdp.fpsLimit,75);assert.equal(prefs.tdp.tdpMax,27)});
await check('Concurrent AC/DC saves serialize without losing either side',async()=>{await Promise.all([limits.saveGlobalFrameRate('ac',120),limits.saveGlobalFrameRate('dc',60)]);const pair=await limits.loadGlobalFrameRates();assert.equal(pair.ac.fps,120);assert.equal(pair.dc.fps,60)});
await check('Zero disables a side but preserves its last nonzero FPS and the other side',async()=>{await limits.saveGlobalFrameRate('dc',{fps:0,lastFps:60,ceiling:0});const pair=await limits.loadGlobalFrameRates();assert.equal(pair.dc.fps,0);assert.equal(pair.dc.lastFps,60);assert.equal(pair.dc.ceiling,0);assert.equal(pair.ac.fps,120)});
await check('Independent ceiling persists even when actual FPS is lower',async()=>{await limits.saveGlobalFrameRate('ac',{fps:110,lastFps:110,ceiling:300});assert.equal((await limits.loadGlobalFrameRates()).ac.ceiling,300)});
await check('Queued submissions snapshot their own value rather than a later caller mutation',async()=>{const submitted={fps:110,ceiling:300,lastFps:110};const save=limits.saveGlobalFrameRate('ac',submitted);submitted.fps=299;submitted.ceiling=300;await save;assert.equal((await limits.loadGlobalFrameRates()).ac.fps,110)});
await check('Old per-side active combination values migrate once then no longer follow mode changes',async()=>{generation++;prefs={rtss:{},tdp:{fpsLimit:99},performanceSchedule:{enabled:true,active:{ac:'eco',dc:'extreme'},profiles:{ac:{eco:{fpsTarget:30}},dc:{extreme:{fpsTarget:120}}}}};const pair=await limits.ensureGlobalFrameRates();assert.equal(pair.ac.fps,30);assert.equal(pair.dc.fps,120);prefs.performanceSchedule.profiles.ac.eco.fpsTarget=250;assert.equal((await limits.loadGlobalFrameRates()).ac.fps,30)});
await check('Legacy dedicated profile FPS migrates into RTSS map, explicit map wins on subsequent mode edits',async()=>{
 const migrate=async value=>{
  const owner=createPerformanceMemoryFixture({ports:{initialCustom:value}}),normalized=await owner.schedule.loadGameCustomConfig();
  assert.equal(owner.hardwareWrites.length,0);return normalized;
 };
 const original={entries:{'A.exe':{ac:{fpsTarget:50},dc:{fpsTarget:70}}},rtss:{}};
 const converted=await migrate(original);assert.equal(converted.rtss['a.exe'].acFps,50);assert.equal(converted.rtss['a.exe'].dcFps,70);converted.entries['a.exe'].ac.fpsTarget=300;converted.rtss['a.exe'].future='KEEP';const explicit=await migrate(converted);assert.equal(explicit.rtss['a.exe'].acFps,50);assert.equal(explicit.rtss['a.exe'].future,'KEEP');converted.rtss['a.exe'].dcFps=999;assert.equal((await migrate(converted)).rtss['a.exe'].dcFps,300);
});
await check('Global FPS applies actual DC side, including zero, without CPU/profile writes',async()=>{await limits.saveGlobalFrameRate('ac',110);await limits.saveGlobalFrameRate('dc',0);game=null;mode='dc';source.value='dc';actual=120;resetTrace();assert(await limits.applyIndependentFrameRates());assert.equal(actual,0);assert.deepEqual(trace.performance,[]);assert.deepEqual(trace.cores,[])});
const A={pid:101,processCreated:'A-1',path:'R:/memory/a.exe'},B={pid:202,processCreated:'B-1',path:'R:/memory/b.exe'};
custom={entries:{'a.exe':{enabled:true,ac:{cpuPreset:'turbo',tdpMax:25,fpsTarget:30},dc:{cpuPreset:'balanced',tdpMax:12,fpsTarget:250}},'b.exe':{enabled:true,ac:{cpuPreset:'turbo',tdpMax:26},dc:{cpuPreset:'balanced',tdpMax:10}}},rtss:{'a.exe':record(85,45),'b.exe':record(96,36)}};
await check('Dedicated FPS uses its own AC/DC map, never inherited profile FPS or global record',async()=>{game=A;mode='ac';source.value='ac';actual=110;resetTrace();assert(await limits.applyIndependentFrameRates());assert.equal(actual,85);assert.equal(prefs.rtss.frameRates.ac.fps,110);custom.entries['a.exe'].ac.fpsTarget=300;assert.equal((await limits.effectiveFrameRates()).pair.ac.fps,85)});
await check('Disabling dedicated owner and game exit restore global values even in manual performance mode',async()=>{custom.entries['a.exe'].enabled=false;await limits.applyIndependentFrameRates();assert.equal(actual,110);custom.entries['a.exe'].enabled=true;await limits.applyIndependentFrameRates();game=null;await limits.applyIndependentFrameRates();assert.equal(actual,110)});
await check('Read-only/unchanged FPS reconciliation does not reload RTSS',async()=>{resetTrace();assert(await limits.applyIndependentFrameRates());assert.deepEqual(trace.rtss,[]);assert.deepEqual(trace.targets,[])});
await check('An explicit active edit resends the live cap even when Global already contains it',async()=>{
 game=null;mode='ac';source.value='ac';actual=110;liveRtssLimit=120;resetTrace();
 try{
  await limits.saveGlobalFrameRate('ac',110);
  assert.equal(liveRtssLimit,120,'saving the preference alone must not change live RTSS');
  assert.deepEqual(trace.reloads,[]);
  assert.equal(await limits.applyIndependentFrameRates(undefined,false,{side:'ac',dedicated:false}),true);
  assert.equal(liveRtssLimit,110);
  assert.deepEqual(trace.rtss,[],'a matching disk profile does not need rewriting');
  assert.deepEqual(trace.reloads,[110]);
  await limits.applyIndependentFrameRates();assert.deepEqual(trace.reloads,[110],'unchanged background reconciliation does not resend');
 }finally{liveRtssLimit=null}
});
await check('A dedicated edit with a matching file still dispatches, and a failed dispatch stays owed',async()=>{
 game=A;mode='ac';source.value='ac';actual=85;liveRtssLimit=120;resetTrace();failReload=true;
 try{
  await assert.rejects(limits.applyIndependentFrameRates(undefined,false,{side:'ac',dedicated:true}),/simulated-live-reload-failure/);
  assert.equal(liveRtssLimit,120);
  failReload=false;assert.equal(await limits.applyIndependentFrameRates(),true);
  assert.equal(liveRtssLimit,85);assert.deepEqual(trace.rtss,[]);assert.deepEqual(trace.reloads,[85,85]);
 }finally{game=null;failReload=false;liveRtssLimit=null;actual=110;}
});
await check('A saved target replaced before the explicit application is never acknowledged as the requested 96',async()=>{
 const prior=prefs;game=null;mode='ac';source.value='ac';prefs={rtss:{frameRates:rates(95,60)}};actual=95;resetTrace();
 try{
  assert.equal(await limits.applyIndependentFrameRates(()=>true,false,{side:'ac',dedicated:false,fps:96}),false);
  assert.deepEqual(trace.reloads,[]);assert.deepEqual(trace.rtss,[]);
 }finally{prefs=prior;actual=110;}
});
await check('An explicit noncurrent bank or owner does not dispatch an unrelated cap',async()=>{
 mode='ac';source.value='ac';actual=110;resetTrace();
 assert.equal(await limits.applyIndependentFrameRates(undefined,false,{side:'dc',dedicated:false}),false);
 game=A;
 try{assert.equal(await limits.applyIndependentFrameRates(undefined,false,{side:'ac',dedicated:false}),false);assert.deepEqual(trace.reloads,[]);}
 finally{game=null}
});
await check('Recording a noncurrent power-side value does not apply it to current output',async()=>{resetTrace();mode='ac';source.value='ac';await limits.saveGlobalFrameRate('dc',40);await limits.applyIndependentFrameRates();assert.equal(actual,110);assert.deepEqual(trace.rtss,[])});
await check('Native power gate and uninitialized game policy defer hardware changes',async()=>{actual=10;phase='resuming';assert.equal(await limits.applyIndependentFrameRates(),false);assert.equal(actual,10);phase='ready';initialized=false;assert.equal(await limits.applyIndependentFrameRates(),false);initialized=true});
await check('Unknown power status defers independent RTSS changes instead of defaulting to AC',async()=>{const before=actual;reliablePower=false;resetTrace();assert.equal(await limits.applyIndependentFrameRates(),false);assert.equal(actual,before);assert.deepEqual(trace.rtss,[]);reliablePower=true});
await check('Failed live reload is retried even after disk Limit already equals the saved target',async()=>{game=null;mode='ac';source.value='ac';actual=10;resetTrace();failReload=true;await assert.rejects(limits.applyIndependentFrameRates());assert.equal(actual,110);failReload=false;assert(await limits.applyIndependentFrameRates());assert.deepEqual(trace.rtss,[110]);assert.deepEqual(trace.reloads,[110,110])});
await check('Power changes during RTSS read cancel stale side before file write',async()=>{game=null;mode='ac';source.value='ac';actual=10;resetTrace();readHook=async()=>{mode='dc';source.value='dc'};assert.equal(await limits.applyIndependentFrameRates(),false);assert.deepEqual(trace.rtss,[]);await limits.applyIndependentFrameRates();assert.equal(actual,40)});
await check('Game PID reuse/switch during queued read cannot replay old dedicated cap',async()=>{game=A;mode='ac';source.value='ac';actual=10;resetTrace();readHook=async()=>{game=B};assert.equal(await limits.applyIndependentFrameRates(),false);assert.deepEqual(trace.rtss,[]);await limits.applyIndependentFrameRates();assert.equal(actual,96)});
await check('Save failure keeps both prior independent modes and other feature fields',async()=>{const before=JSON.stringify(prefs);const previous=repository.updateSettings;repository.updateSettings=async()=>{throw Error('write-failed')};try{await assert.rejects(limits.saveGlobalFrameRate('ac',200));assert.equal(JSON.stringify(prefs),before)}finally{repository.updateSettings=previous}});
await check('Queued old-generation save cannot contaminate a reset/new settings directory',async()=>{const before=JSON.stringify(prefs);const request=limits.saveGlobalFrameRate('ac',220);generation++;await assert.rejects(request);assert.equal(JSON.stringify(prefs),before)});
custom.entries['a.exe'].acMode='balanced';custom.entries['a.exe'].dcMode='balanced';game=A;mode='ac';source.value='ac';actual=85;phase='ready';
powerFact={known:true,inputReady:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,suspendSerial:1};runtime.startGamePolicyRuntime();await settleResident();
await check('Resident waits for game readiness without probing hardware or keeping an idle timer',async()=>{
 await flush();assert.equal(tasks.size,0);resetTrace();const frameReads=trace.rtssReads;targetAdmission=false;for(const callback of readinessListeners)callback(false);await flush();
 assert.equal(tasks.size,0);assert.deepEqual(trace.rtss,[]);assert.deepEqual(trace.performance,[]);assert.deepEqual(trace.cores,[]);
 assert.equal(trace.rtssReads,frameReads);
 targetAdmission=true;for(const callback of readinessListeners)callback(true);await flush();assert.equal(tasks.size,0);
});
await check('Global legacy combo edits cannot replay an independent dedicated owner or unchanged FPS',async()=>{resetTrace();schedule.profiles.ac.balanced.tdpMax=28;schedule.profiles.ac.balanced.fpsTarget=300;for(const cb of scheduleListeners)cb(schedule);await flush();assert.equal(trace.performance.length,0);assert.deepEqual(trace.rtss,[]);assert.equal(actual,85)});
await check('Frame-only dedicated edit never replays CPU/TDP/core policies',async()=>{resetTrace();custom.rtss['a.exe'].acFps=100;for(const cb of customListeners)cb(custom);await flush();assert.equal(actual,100);assert.deepEqual(trace.performance,[]);assert.deepEqual(trace.cores,[])});
await check('AC/DC native notification swaps cap once without a background power poll',async()=>{resetTrace();mode='dc';source.value='dc';await flush();assert.equal(actual,45);assert.deepEqual(trace.rtss,[45]);assert.deepEqual(trace.performance,[101])});
await check('Dedicated exit restores global DC cap even when global performance is manual',async()=>{schedule.enabled=false;game=null;for(const cb of gameListeners)cb(game);await flush();assert.equal(actual,40)});
await check('Idle resident owner has no retry task and does not query power, native gate or RTSS after successful application',async()=>{await settleResident();const before={phase:trace.phaseReads,power:trace.powerReads,rtss:trace.rtssReads};assert.equal(tasks.size,0);for(let i=0;i<100;i++)await flush();assert.deepEqual({phase:trace.phaseReads,power:trace.powerReads,rtss:trace.rtssReads},before)});
const publishResidentPower=async patch=>{powerFact={...powerFact,...patch};powerEvents.get('power.lifecycleChanged')?.(powerSnapshot());await flush();};
await check('Resident restores lost FPS after a new physical sleep and ignores a late older Ready',async()=>{
 assert.equal(actual,40);assert.equal(tasks.size,0);resetTrace();
 await publishResidentPower({publicationRevision:2,observedNotificationSequence:2});
 assert.deepEqual(trace.rtss,[]);assert.equal(tasks.size,0);
 // Windows can deliver only the committed snapshot for the new sleep serial.
 actual=0;await publishResidentPower({publicationRevision:3,observedNotificationSequence:3,suspendSerial:2});
 assert.deepEqual(trace.rtss,[40],'An already acknowledged preference needs one fresh hardware reconciliation after a new sleep');assert.equal(actual,40);
 assert.deepEqual(trace.performance,[]);assert.deepEqual(trace.cores,[]);
 powerEvents.get('power.lifecycleChanged')?.({...powerSnapshot(),publicationRevision:4,observedNotificationSequence:2,suspendSerial:1});
 await settleResident();assert.deepEqual(trace.rtss,[40]);assert.equal(tasks.size,0);
});
await check('Resident waits through suspend and late game readiness, then reads the new FPS once',async()=>{
 resetTrace();actual=0;targetAdmission=false;
 await publishResidentPower({phase:'suspended',notificationPending:true,hardwareWritesAllowed:false,publicationRevision:5,observedNotificationSequence:4,suspendSerial:3});
 assert.deepEqual(trace.rtss,[]);assert.equal(tasks.size,0);
 await publishResidentPower({phase:'ready',notificationPending:false,hardwareWritesAllowed:true,publicationRevision:6,observedNotificationSequence:5});
 assert.deepEqual(trace.rtss,[]);
 targetAdmission=true;for(const callback of readinessListeners)callback(true);await settleResident();
 assert.deepEqual(trace.rtss,[40]);assert.equal(actual,40);assert.equal(tasks.size,0);
 resetTrace();const frameReads=trace.rtssReads;
 liveRtssLimit=0;
 await publishResidentPower({publicationRevision:7,observedNotificationSequence:6,suspendSerial:4});await settleResident();
 assert.equal(trace.rtssReads,frameReads+1,'new physical sleep revalidates the stored cap');
 assert.equal(liveRtssLimit,40,'unchanged disk Limit does not prove the live cap survived sleep');
 assert.deepEqual(trace.rtss,[],'restoring the live limit must not rewrite a matching profile');assert.equal(tasks.size,0);
 await publishResidentPower({publicationRevision:8,observedNotificationSequence:6,suspendSerial:4});await settleResident();
 assert.deepEqual(trace.reloads,[40],'a repeated Ready in the same wake cannot reload again');
 liveRtssLimit=null;
});
await check('Resident restores the cap when its Native read sees the new sleep scope before any event',async()=>{
 resetTrace();actual=0;
 powerFact={...powerFact,publicationRevision:8,observedNotificationSequence:7,suspendSerial:5};
 await limits.saveGlobalFrameRate('dc',42);
 await flush();
 assert.equal(sharedPower.getSharedPowerLifecycle().suspendSerial,5);
 assert.deepEqual(trace.rtss,[42]);assert.equal(actual,42);
 await settleResident();assert.deepEqual(trace.rtss,[42]);assert.equal(tasks.size,0);
 await limits.saveGlobalFrameRate('dc',40);await settleResident();
});
await check('Stopping resident owner removes power/frame subscriptions and the original retry task',async()=>{runtime.stopGamePolicyRuntime();assert.equal(tasks.size,0);assert.equal(readinessListeners.size,0);assert.equal(appliedListeners.size,0);resetTrace();mode='ac';source.value='ac';for(const cb of customListeners)cb(custom);await flush();assert.deepEqual(trace.rtss,[])});
await check('Restarting the resident owner rechecks RTSS rather than reusing a stopped-session receipt',async()=>{mode='dc';source.value='dc';actual=299;resetTrace();runtime.startGamePolicyRuntime();await settleResident();assert.equal(actual,40);assert.deepEqual(trace.rtss,[40]);runtime.stopGamePolicyRuntime();assert.equal(tasks.size,0)});
await check('Resident continuous owner ignores edits to inactive DC bank and applies active AC/new power bank',async()=>{schedule.controls={version:1,ac:performanceModels.defaultContinuousBank('ac'),dc:performanceModels.defaultContinuousBank('dc')};schedule.enabled=true;game=null;mode='ac';source.value='ac';runtime.startGamePolicyRuntime();await settleResident();resetTrace();schedule.controls.dc.tdp=29;for(const cb of scheduleListeners)cb(schedule);await flush();assert.deepEqual(trace.performance,[]);schedule.controls.ac.tdp=54;for(const cb of scheduleListeners)cb(schedule);await flush();assert.equal(trace.performance.length,1);resetTrace();mode='dc';source.value='dc';await flush();assert.equal(trace.performance.length,1);runtime.stopGamePolicyRuntime();delete schedule.controls});
await check('Legacy FPS normalization materializes remembered45FPS once and never reinterprets it as a fresh template',async()=>{const before=prefs;deviceTemplate='desktop';prefs=settingsModel.normalizeSettings({tdp:{fpsLimit:45}});generation++;assert.equal((await limits.ensureGlobalFrameRates()).ac.fps,45);assert.equal(prefs.rtss.templateDefaults,false);assert.equal((await limits.loadGlobalFrameRates()).ac.fps,45);prefs=before;deviceTemplate='portable';generation++});
await check('Battery templates resolve desktop200/portable120 with DC60; explicit saved120 is preserved',async()=>{const before=prefs;deviceTemplate='desktop';prefs=settingsModel.normalizeSettings({});generation++;resetTrace();let pair=await limits.loadGlobalFrameRates();assert.equal(pair.ac.fps,200);assert.equal(pair.dc.fps,60);assert.equal(trace.writes.length,0);prefs=settingsModel.normalizeSettings({rtss:{frameRates:rates(120,60)}});generation++;pair=await limits.loadGlobalFrameRates();assert.equal(pair.ac.fps,120);assert.equal(prefs.rtss.templateDefaults,false);deviceTemplate='portable';prefs=settingsModel.normalizeSettings({});generation++;assert.equal((await limits.loadGlobalFrameRates()).ac.fps,120);prefs=before;generation++});
const editor=fs.readFileSync('src/views/PerformanceScheduleView.vue','utf8'),pair=fs.readFileSync('src/components/FrameRatePair.vue','utf8'),widget=fs.readFileSync('src/components/RtssFrameLimit.vue','utf8'),app=fs.readFileSync('src/App.vue','utf8'),perfText=fs.readFileSync('src/bridge/performanceSchedule.ts','utf8');
await check('Source contract removes profile FPS editors/gates/toggle and old AC-only startup replay',()=>{assert(!editor.includes('editingDraft.fpsTarget'));assert(!editor.includes('fpsCeiling'));assert(!widget.includes('Toggle'));assert(!widget.includes('autoMode'));assert(!app.includes('applyRtssLimitConfig'));assert(pair.includes("value===0?'关闭锁帧'"));assert(perfText.includes('await enableContinuousFloat('));assert(!perfText.includes('hasFpsFloatTarget'));});
await check('Resident retries a failed first native power read after Ready without another wake',async()=>{
 mode='dc';source.value='dc';actual=40;runtime.startGamePolicyRuntime();await settleResident();
 resetTrace();liveRtssLimit=0;
 let reads=0;
 try{
  lifecycleReadHook=async()=>{if(++reads===1)throw Error('transient lifecycle read failure');return powerSnapshot();};
  await publishResidentPower({publicationRevision:powerFact.publicationRevision+1,observedNotificationSequence:powerFact.observedNotificationSequence+1,suspendSerial:powerFact.suspendSerial+1});
  assert.equal(reads,1);assert.deepEqual(trace.reloads,[]);assert.equal(liveRtssLimit,0);
  assert(tasks.has('game-policy-runtime-retry'),'current wake remains pending after read failure');
  await settleResident();
  assert.deepEqual(trace.reloads,[40]);assert.deepEqual(trace.rtss,[]);assert.equal(liveRtssLimit,40);
  assert.equal(tasks.size,0,'successful recovery retires the original retry task');
 }finally{lifecycleReadHook=null;liveRtssLimit=null;runtime.stopGamePolicyRuntime();}
});
const report={suite:'Independent frame-rate production service/runtime',passed:cases.length,cases,scope:'Actual TypeScript model/service/runtime and legacy normalizer; storage/native/hardware are memory-only'};fs.writeFileSync(path.join(out,'service-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));

}
