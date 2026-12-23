// Exact original quickapp owner under inert file/process boundaries, plus real LS list read-only.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {createRequire} from 'node:module';
const root=path.resolve(import.meta.dirname,'..');
const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild');
const runtimePower=process.argv.includes('--runtime-power'),configStorm=process.argv.includes('--config-storm'),steamInstallations=process.argv.includes('--steam-installations'),actionPower=process.argv.includes('--action-power');assert([runtimePower,configStorm,steamInstallations,actionPower].filter(Boolean).length<=1,'combined Lossless selections');
if(actionPower)assert.deepEqual(process.argv.slice(2),['--action-power']);
const artifactRoot=process.env.YMCC_DECKY_ARTIFACT_ROOT;
const ownerMode = !runtimePower && !configStorm && !steamInstallations && !actionPower;
assert(artifactRoot===undefined||artifactRoot.trim(),'YMCC_DECKY_ARTIFACT_ROOT must be nonempty');
const task=artifactRoot===undefined?null:(await import('./fixtures/decky_task_paths.mjs')).task;
const runtimeOutput=runtimePower&&task?path.join(task,'validation/LOSSLESS-RUNTIME-POWER.json'):null;
if(runtimeOutput)assert(!fs.existsSync(runtimeOutput),'LOSSLESS_RUNTIME_POWER_RAW_ALREADY_EXISTS');
const steamInstallationsOutput=steamInstallations&&task?path.join(task,'validation/LOSSLESS-STEAM-INSTALLATIONS.json'):null;
if(steamInstallationsOutput)assert(!fs.existsSync(steamInstallationsOutput),'LOSSLESS_STEAM_INSTALLATIONS_RAW_ALREADY_EXISTS');
const actionPowerOutput=actionPower&&task?path.join(task,'validation/LOSSLESS-ACTION-POWER-RESULT.json'):null;
if(actionPowerOutput)assert(!fs.existsSync(actionPowerOutput),'LOSSLESS_ACTION_POWER_RAW_ALREADY_EXISTS');
const configStormOutput=configStorm&&task?path.join(task,'validation/LOSSLESS-CONFIG-RESULT.json'):null;
if(configStormOutput)assert(!fs.existsSync(configStormOutput),'LOSSLESS_CONFIG_RAW_ALREADY_EXISTS');
assert.ok(configStorm||!process.env.YMCC_LOSSLESS_CONFIG_SOURCE,'Fixed config source requires --config-storm');
const sourcePath=path.resolve(process.env.YMCC_LOSSLESS_CONFIG_SOURCE||path.join(root,'src/bridge/quickapp.ts'));
const source=fs.readFileSync(sourcePath,'utf8');
const configFixtures=[];let configRunning=false;const configReceipts=[];
const configPin=p=>({path:path.resolve(p),sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});
const configInputs=configStorm?[sourcePath,...['src/bridge/losslessProfiles.ts','src/bridge/losslessRuntimeState.ts','src/bridge/powerLifecycleState.ts','src/bridge/api.ts','src/bridge/ipc.ts','tools/lossless_scaling_selftest.mjs','tools/fixtures/decky_task_paths.mjs','package.json'].map(p=>path.join(root,p)),require.resolve('esbuild'),createRequire(require.resolve('esbuild')).resolve('@esbuild/win32-x64/esbuild.exe'),process.execPath].map(configPin):[];

function load(text,modules={},globals={}){const module={exports:{}};vm.runInNewContext(transformSync(text,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,structuredClone,console,AbortController,Uint8Array,TextEncoder,btoa:value=>Buffer.from(value,'binary').toString('base64'),require:name=>{if(name==='./losslessProgramState')return load(fs.readFileSync(path.join(root,'src/bridge/losslessProgramState.ts'),'utf8'));if(!(name in modules))throw Error('Unexpected import '+name);return modules[name];},...globals});return module.exports;}
function realTransport(){
 const timers=new Map(),posted=[];let nextTimer=1,listener;
 const module={exports:{}};const window={chrome:{webview:{postMessage:packet=>posted.push(packet),addEventListener:(_,fn)=>{listener=fn;}}},dispatchEvent(){},addEventListener(){},removeEventListener(){}};
 vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'src/bridge/ipc.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,window,console,queueMicrotask,setTimeout:(fn,ms)=>{const id=nextTimer++;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)});
 const bridge=(name,imports)=>load(fs.readFileSync(path.join(root,'src/bridge',name+'.ts'),'utf8'),imports);
 const settings=bridge('settingsBaseline',{'../../PowerControl/settings-baseline.json':JSON.parse(fs.readFileSync(path.join(root,'PowerControl/settings-baseline.json'),'utf8'))});
 const boot=bridge('bootModeGlobalPreferences',{'./inputConfigHash':bridge('inputConfigHash'),'./settingsBaseline':settings});
 const availability=load(fs.readFileSync(path.join(root,'src/bug-report/availability.ts'),'utf8'));
 const ipc=module.exports,api=bridge('api',{'./ipc':ipc,'./powerLifecycleState':bridge('powerLifecycleState',{'./ipc':ipc}),'../bug-report/client':{captureBug:()=>{throw Error('Unexpected diagnostic capture in Settings IPC fixture');}},'../bug-report/availability':availability,'./steamInstallationFacts':bridge('steamInstallationFacts'),'./bootModeGlobalPreferences':boot});
 return {ipc,api,timers,posted,fire:ms=>{for(const [id,t]of [...timers])if(t.ms<=ms){timers.delete(id);t.fn();}},reply:(value,id=posted.at(-1).id)=>listener({data:{id,...value}})};
}
function runtimeFixture(initial={},detect=async()=>({known:true,running:false}),exactDetectWire=false){
 let snapshot={phase:'ready',generation:71,known:true,inputReady:true,hardwareWritesAllowed:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1,...initial},seq=0,held=false,resolveWatch,rejectWatch,gameListener=null;
 const timers=new Map(),events=new Map(),watches=[],watchSignals=[],reads=[];const on=(name,fn)=>{if(!events.has(name))events.set(name,new Set());events.get(name).add(fn);return()=>{events.get(name).delete(fn);if(!events.get(name).size)events.delete(name);};};
 const globals={window:{},queueMicrotask,setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)};
 const power=load(fs.readFileSync(path.join(root,'src/bridge/powerLifecycleState.ts'),'utf8'),{'./ipc':{on,invoke:async(command,args,options)=>{assert.equal(command,'power.lifecycle');assert.equal(options.timeoutMs,3000);reads.push(command);return {...snapshot};}}},globals);
 const detectWire=async()=>{const observed=snapshot,result=await detect();return exactDetectWire?result:{powerGeneration:observed.generation,powerNotificationSequence:observed.observedNotificationSequence,powerSuspendSerial:observed.suspendSerial??0,...result};};
 const watch=(active,detailed,signal)=>{
  watches.push({active,detailed});watchSignals.push(signal);
  if(!held)return Promise.resolve(true);
  held=false;return new Promise((resolve,reject)=>{
   const abort=()=>rejectWatch(Error('IPC request retired'));
   resolveWatch=value=>{signal?.removeEventListener('abort',abort);resolve(value);};
   rejectWatch=error=>{signal?.removeEventListener('abort',abort);reject(error);};
   signal?.addEventListener('abort',abort,{once:true});
  });
 };
 const runtime=load(fs.readFileSync(path.join(root,'src/bridge/losslessRuntimeState.ts'),'utf8'),{'./api':{losslessRuntime:{detect:detectWire,watch}},'./ipc':{on},'./powerLifecycleState':power,'./gamePolicyTarget':{subscribePolicyGameStatus:fn=>{gameListener=fn;fn(null);return()=>{gameListener=null;};}}},globals);
 return {runtime,power,watches,watchSignals,timers,events,reads,holdNext:()=>held=true,release:()=>{resolveWatch?.(true);resolveWatch=null;},reject:()=>{rejectWatch?.(Error('owned earlier watch rejection'));rejectWatch=null;},game:value=>gameListener?.(value),setNative:patch=>{snapshot={...snapshot,...patch};},publish:(patch={},raw=false)=>{assert.ok(events.has('power.lifecycleChanged'),'actual Native event subscription must be bound');snapshot={...snapshot,...patch,...(raw?{}:{publicationRevision:snapshot.publicationRevision+1,observedNotificationSequence:snapshot.observedNotificationSequence+1})};for(const fn of [...events.get('power.lifecycleChanged')??[]])fn({...snapshot});},inspect:()=>power.getSharedPowerLifecycleDiagnostics()};
}
if(steamInstallations){
 assert.deepEqual(process.argv.slice(2),['--steam-installations'],'exact Steam installation selection required');
 const {steamInstallationCases}=await import('./fixtures/lossless_steam_installations.mjs');
 const record=await steamInstallationCases({root,source,load});
 if(steamInstallationsOutput)fs.writeFileSync(steamInstallationsOutput,JSON.stringify(record,null,2)+'\n',{flag:'wx'});require('esbuild').stop();console.log(JSON.stringify(record));process.exitCode=record.pass?0:1;
}else if(runtimePower){
const reports=[];let assertions=0;const verify=(value,message)=>{assertions++;assert.ok(value,message);},flush=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
const definitions=[];const scenario=(name,fn)=>definitions.push({name,fn});
 for(const kind of ['cached','in-flight'])scenario(`scoped-hint-fences-${kind}-observation-until-matching-fact`,async()=>{
   let calls=0,release;
   const held=new Promise(resolve=>{release=resolve;});
   const f=runtimeFixture({suspendSerial:8},async()=>{
    const pid=++calls;if(kind==='in-flight'&&pid===1)await held;
    return {known:true,running:true,pid};
   });
   let reentrant,old,oldValue;
   const offEarlier=f.power.onSharedPowerLifecycle(state=>{
    if(state.scopeReadbackPending&&!reentrant)reentrant=f.runtime.readLosslessRuntime();
   });
   const stop=f.runtime.startLosslessRuntimeOwner();
   try{
    await flush();
    old=f.runtime.readLosslessRuntime().then(value=>{oldValue=value;return value;});
    await flush();
    verify(calls===1&&(kind==='cached'?oldValue?.pid===1:oldValue===undefined),'original observation was not prepared');
    for(const receive of f.events.get('power.resumed'))receive({generation:72,readbackScope:{suspendSerial:9,notificationSequence:2}});
    verify(f.power.getSharedPowerLifecycle()?.scopeReadbackPending===true&&!!reentrant,'new scope did not fence the old Ready');
    verify((await reentrant).known===false,'earlier shared subscriber read the revoked observation');
    const denied=await f.runtime.readLosslessRuntime();
    verify(denied.known===false&&calls===1,'a direct read issued a detect while the shared scope was unconfirmed');
    if(kind==='in-flight')verify(oldValue?.reason==='observation-invalidated','old caller still waited for revoked detection');
    f.publish({generation:72,suspendSerial:9});await flush();
    const current=await f.runtime.readLosslessRuntime();
    verify(current.pid===2&&calls===2,'matching Ready did not admit exactly one fresh detection before old reply');
    release();await old;await flush();
    verify((await f.runtime.readLosslessRuntime()).pid===2,'late old detect replaced the current observation');
   }finally{release();await old;offEarlier();stop();await flush();}
   verify(f.timers.size===0&&f.events.size===0,'scoped read retained source resources');
 });
scenario('future-runtime-push-fences-cached-observation-until-public-readback',async()=>{
 let detects=0;
 const f=runtimeFixture({suspendSerial:8},async()=>({known:true,running:true,pid:++detects,observedAt:100}));
 const stop=f.runtime.startLosslessRuntimeOwner();
 try{
  await flush();
  verify((await f.runtime.readLosslessRuntime()).pid===1,'old observation was not cached');
  for(const receive of f.events.get('lossless.runtime'))receive({known:true,running:true,pid:2,observedAt:200,
   powerGeneration:72,powerNotificationSequence:2,powerSuspendSerial:9,powerPublicationRevision:2});
  verify(!(await f.runtime.readLosslessRuntime()).known,'future push left the old cached observation available');
  await flush();
  verify(f.power.getSharedPowerLifecycle()?.scopeReadbackPending===true,'old Ready readback settled the newer scope');
  f.setNative({generation:72,suspendSerial:9,observedNotificationSequence:2,publicationRevision:2});
  const next=[...f.timers.entries()][0];verify(!!next,'missing a bounded shared read after the old Ready');
  f.timers.delete(next[0]);next[1].fn();await flush();
  verify((await f.runtime.readLosslessRuntime()).pid===2&&detects===1,'matching readback failed to release the buffered current observation');
 }finally{stop();await flush();}
 verify(f.timers.size===0&&f.events.size===0,'scope read retained resources');
});
scenario('post-wake-detect-fences-late-runtime-receipt',async()=>{
 const f=runtimeFixture({suspendSerial:8},async()=>({known:true,running:true,pid:303,observedAt:300}));
 const stop=f.runtime.startLosslessRuntimeOwner();
 const deliver=(pid,observedAt)=>{
  for(const receive of f.events.get('lossless.runtime')??[])receive({known:true,running:true,pid,observedAt,powerGeneration:71,powerNotificationSequence:3,powerSuspendSerial:9,powerPublicationRevision:3});
 };
 try{
  await flush();
  f.publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:9});await flush();
  verify((await f.runtime.readLosslessRuntime()).known===false,'suspended scope allowed detection');
  f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();
  verify((await f.runtime.readLosslessRuntime()).pid===303,'current Ready did not admit a fresh detection');
  deliver(202,200);
  verify((await f.runtime.readLosslessRuntime()).pid===303,'late same-scope runtime receipt overwrote newer post-wake detection');
  deliver(404,400);
  verify((await f.runtime.readLosslessRuntime()).pid===404,'new runtime observation was not applied');
  f.runtime.invalidateLosslessRuntime();
  verify(!(await f.runtime.readLosslessRuntime()).known,'older detection bypassed the retained observation watermark after invalidation');
  deliver(505,500);
  verify((await f.runtime.readLosslessRuntime()).pid===505,'new observation could not recover an invalidated cache');
 }finally{stop();await flush();}
 verify(f.events.size===0&&f.timers.size===0,'observation ordering test retained source resources');
});
scenario('direct-detect-cannot-adopt-a-scope-before-public-ready',async()=>{
 const receipt=(pid,sequence,serial)=>({known:true,running:true,pid,powerGeneration:71,powerNotificationSequence:sequence,powerSuspendSerial:serial});
 const denied={known:false,running:false,readable:false,reason:'power-not-ready'};
 const answers=[receipt(202,2,9),receipt(101,1,8),denied,{known:true,running:true,pid:101},receipt(202,2,9)];let detects=0;
 const f=runtimeFixture({suspendSerial:8},async()=>{detects++;return answers.shift();},true);
 const stop=f.runtime.startLosslessRuntimeOwner();
 try{
  await flush();
  verify((await f.runtime.readLosslessRuntime()).known===false,'direct detect adopted a newer Native scope before public Ready');
  f.publish({suspendSerial:9});await flush();
  verify((await f.runtime.readLosslessRuntime()).known===false,'direct detect adopted an older Native scope after public Ready');
  verify((await f.runtime.readLosslessRuntime()).known===false,'Native power denial must stay unavailable');
  verify((await f.runtime.readLosslessRuntime()).known===false,'unscoped Native confirmation must stay unavailable');
  verify((await f.runtime.readLosslessRuntime()).pid===202&&detects===5,'a rejected receipt became a permanent cached result');
  verify((await f.runtime.readLosslessRuntime()).pid===202&&detects===5,'valid current receipt was not cached');
 }finally{stop();await flush();}
 verify(f.events.size===0&&f.timers.size===0,'direct detect scope check retained resources');
});
scenario('newer-direct-detect-fences-old-ready-until-public-readback',async()=>{
 let detects=0;
 const f=runtimeFixture({suspendSerial:8},async()=>({known:true,running:true,pid:201+(++detects),
  powerGeneration:71,powerNotificationSequence:2,powerSuspendSerial:9}),true);
 const stop=f.runtime.startLosslessRuntimeOwner();
 try{
  await flush();
  verify((await f.runtime.readLosslessRuntime()).known===false,'detect must not adopt the new scope itself');
  await flush();
  verify(f.power.getSharedPowerLifecycle()?.scopeReadbackPending===true&&
   f.power.getSharedPowerLifecycle()?.hardwareWritesAllowed===false,'newer detect left public writes admitted on the old scope');
  verify((await f.runtime.readLosslessRuntime()).known===false&&detects===1,'old public readback reopened runtime discovery');
  f.publish({suspendSerial:9});await flush();
  verify((await f.runtime.readLosslessRuntime()).pid===203&&detects===2,'matching public Ready did not resume discovery');
 }finally{stop();await flush();}
 verify(f.events.size===0&&f.timers.size===0,'scope confirmation left subscriptions or retries');
});
scenario('retired-direct-detect-cannot-fence-restarted-owner',async()=>{
 let finish;
 const oldReply=new Promise(resolve=>{finish=resolve;});
 const f=runtimeFixture({suspendSerial:8},()=>oldReply,true);
 const stop=f.runtime.startLosslessRuntimeOwner();
 let stopNew=()=>{};
 try{
  await flush();const oldRead=f.runtime.readLosslessRuntime();await flush();
  stop();verify((await oldRead).known===false,'stopping must release the old reader');
  stopNew=f.runtime.startLosslessRuntimeOwner();await flush();
  finish({known:true,running:true,pid:202,powerGeneration:71,powerNotificationSequence:2,powerSuspendSerial:9});
  await flush();
  verify(f.power.getSharedPowerLifecycle()?.hardwareWritesAllowed===true&&
   !f.power.getSharedPowerLifecycle()?.scopeReadbackPending,'retired reply fenced the restarted owner');
 }finally{finish(null);stop();stopNew();await flush();}
 verify(f.events.size===0&&f.timers.size===0,'restarting retained old observation resources');
});
for(const reentrant of [false,true])scenario(reentrant?'same-scope-readmission-releases-old-detect':'merged-suspend-releases-old-detect-without-replaying-watch',async()=>{
 let release,calls=0;const held=new Promise(resolve=>{release=resolve;});
 const f=runtimeFixture({suspendSerial:8},async()=>{const pid=++calls;if(pid===1)await held;return {known:true,running:false,pid};});
 const offEarlier=reentrant?f.power.onSharedPowerLifecycle(state=>{
  if(state.notificationPending)f.publish({publicationRevision:4,notificationPending:false},true);
 }):()=>{};
 const stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation();let old,next,joined,oldResult,joinedResult;
 try{await flush();const watches=f.watches.length;old=f.runtime.readLosslessRuntime().then(value=>{oldResult=value;});await flush();verify(calls===1,'first detect must be pending');
 f.publish({publicationRevision:2},true);joined=f.runtime.readLosslessRuntime().then(value=>{joinedResult=value;});await flush();verify(calls===1,'diagnostic publication started a second detect');
 f.publish(reentrant?{publicationRevision:3,notificationPending:true}:{publicationRevision:3,suspendSerial:9},true);await flush();let current;next=f.runtime.readLosslessRuntime().then(value=>{current=value;return value;});await flush();
 verify(current?.pid===2,'old detect blocked a read after same-generation merged suspend');verify(f.watches.length===watches,'merged suspend replayed an unchanged native watch');
 verify(oldResult?.reason==='observation-invalidated'&&joinedResult?.reason==='observation-invalidated','old callers still waited for the revoked IPC');
 release();await old;await joined;verify((await f.runtime.readLosslessRuntime()).pid===2,'late old detect overwrote the current observation');
 }finally{release();await Promise.allSettled([old,next,joined]);off();stop();offEarlier();await flush();}
 verify(f.timers.size===0&&f.events.size===0,'merged suspend retained source resources');
});
scenario('cached-program-delivery-rechecks-shared-power-after-await',async()=>{
 for(const method of ['readLosslessProgram','readLosslessRuntime']){
 const f=runtimeFixture({suspendSerial:8},async()=>({known:true,running:true}));
 let stop=f.runtime.startLosslessRuntimeOwner();const off=f.runtime.retainLosslessObservation();
 try{
  await flush();
  verify((await f.runtime[method]()).running,'initial Ready must cache a running observation');
  const diagnostic=f.runtime[method]();
  f.publish({publicationRevision:2},true);
  verify((await diagnostic).running,'metadata-only publication must preserve the observation');
  const acrossDenial=f.runtime[method]();
  f.publish({publicationRevision:3,notificationPending:true},true);
  const denied=await acrossDenial;
  verify(!denied.known&&!denied.running,'cached program receipt escaped after shared power denial');
  f.publish({publicationRevision:4,notificationPending:false},true);
  verify((await f.runtime[method]()).running,'confirmed Ready must obtain a fresh observation');
  const acrossReadmission=f.runtime[method]();
  f.publish({publicationRevision:5,notificationPending:true},true);
  f.publish({publicationRevision:6,notificationPending:false},true);
  const stale=await acrossReadmission;
  verify(!stale.known&&!stale.running,'same wire scope readmission revived the previous receipt');
  verify((await f.runtime[method]()).running,'current Ready must recover before resident replacement');
  const acrossOwner=f.runtime[method]();
  stop();stop=f.runtime.startLosslessRuntimeOwner();
  const retired=await acrossOwner;
  verify(!retired.known&&!retired.running,'same-scope resident replacement revived a cached receipt');await flush();
  verify((await f.runtime[method]()).running,'replacement resident must obtain its own observation');
 }finally{off();stop();await flush();}
 verify(f.timers.size===0&&f.events.size===0,method+': read retained source resources');
 }
});
scenario('merged-ready-replaces-an-unconfirmed-watch-before-late-rejection',async()=>{
 const f=runtimeFixture({suspendSerial:8});const stop=f.runtime.startLosslessRuntimeOwner();let off=()=>{};
 try{
  await flush();f.holdNext();off=f.runtime.retainLosslessObservation();await flush();
  const before=f.watches.length;
  verify(before===2&&f.watches.at(-1).detailed,'original watch did not reach the held IPC');
  f.publish({publicationRevision:2},true);await flush();
  verify(f.watches.length===before&&!f.watchSignals[before-1]?.aborted,'metadata replaced a watch in the same scope');
  f.publish({suspendSerial:9});await flush();
  verify(f.watches.length===before+1&&f.watches.at(-1).active&&f.watches.at(-1).detailed,'merged Ready must send current interest before the old acknowledgement settles');
  verify(f.watchSignals[before-1]?.aborted===true&&f.watchSignals[before]?.aborted===false,'only the obsolete reply wait is retired');
  f.reject();await flush();
  f.publish({publicationRevision:3},true);await flush();
  verify(f.watches.length===before+1&&f.timers.size===0,'late rejection or metadata replayed the acknowledged watch');
 }finally{f.release();off();stop();await flush();}
 verify(f.watches.at(-1).active===false&&f.timers.size===0&&f.events.size===0,'stop failed to return the recovered watch and subscriptions');
});
scenario('pending-and-closed-native-facts-retire-detailed-observation',async()=>{
 const f=runtimeFixture();const stop=f.runtime.startLosslessRuntimeOwner();let off=()=>{};try{await flush();off=f.runtime.retainLosslessObservation();await flush();verify(f.watches.at(-1).active&&f.watches.at(-1).detailed,'admitted detailed observation failed to start');f.publish({notificationPending:true});await flush();verify(f.watches.at(-1).active===false,'same-generation pending retained active Lossless observation');f.publish({notificationPending:false,hardwareWritesAllowed:false});await flush();verify(f.watches.at(-1).active===false,'closed native write gate reenabled Lossless observation');f.publish({hardwareWritesAllowed:true,inputReady:false});await flush();verify(f.watches.at(-1).active&&f.watches.at(-1).detailed,'current same-generation Native Ready did not restore detailed observation');const count=f.watches.length;f.publish({inputReady:true});f.publish({inputReady:true});await flush();verify(f.watches.length===count,'input or diagnostic metadata repeated Lossless interest');}finally{off();stop();f.release();await flush();}verify(f.timers.size===0&&f.events.size===0,'stopped Lossless owner retained source timers or subscriptions');
});
scenario('queued-enable-never-runs-after-last-resident-stops',async()=>{
 const f=runtimeFixture();f.holdNext();const stop=f.runtime.startLosslessRuntimeOwner();let off=()=>{};try{await flush();verify(f.watches.length===1&&!f.watches[0].active,'initial held transaction must be inactive');off=f.runtime.retainLosslessObservation();stop();f.release();await flush();verify(f.watches.every(x=>!x.active),'queued inactive owner replayed an enable after stop');verify(f.watches.at(-1).active===false,'final native interest did not return OFF');}finally{off();stop();f.release();await flush();}verify(f.timers.size===0&&f.events.size===0,'stopped queued owner retained a source resource');
});
scenario('pending-ready-ABA-coalesces-to-one-current-enable',async()=>{
 const f=runtimeFixture();f.holdNext();const stop=f.runtime.startLosslessRuntimeOwner();let off=()=>{};try{await flush();off=f.runtime.retainLosslessObservation();f.publish({notificationPending:true});f.publish({notificationPending:false});await flush();f.release();await flush();verify(f.watches.filter(x=>x.active).length===1,'superseded ABA interest was sent before the current interest');verify(f.watches.at(-1).active&&f.watches.at(-1).detailed,'ABA lost the current admitted detailed owner');}finally{off();stop();f.release();await flush();}verify(f.watches.at(-1).active===false&&f.timers.size===0,'ABA owner did not return inactive');
});
scenario('cold-closed-and-reordered-ready-remain-denied-until-current-fact',async()=>{
 const f=runtimeFixture({hardwareWritesAllowed:false});const off=f.runtime.retainLosslessObservation(),stop=f.runtime.startLosslessRuntimeOwner();try{await flush();verify(f.watches.every(x=>!x.active),'cold native write-gate closure admitted Lossless observation');f.publish({hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:0,publicationRevision:2},true);await flush();verify(f.watches.every(x=>!x.active),'out-of-order Ready reopened the observation owner');f.publish({hardwareWritesAllowed:true,notificationPending:false,publicationRevision:3,observedNotificationSequence:3},true);await flush();verify(f.watches.at(-1).active&&f.watches.at(-1).detailed,'new Native fact failed to recover cold observation');}finally{off();stop();await flush();}verify(f.timers.size===0&&f.events.size===0,'cold owner retained shared resources');
});
scenario('shared-game-and-two-consumer-interest-keeps-reference-counts',async()=>{
 const f=runtimeFixture(),stopA=f.runtime.startLosslessRuntimeOwner(),stopB=f.runtime.startLosslessRuntimeOwner();let y=()=>{},decky=()=>{};try{await flush();f.game({pid:17});await flush();verify(f.watches.at(-1).active&&!f.watches.at(-1).detailed,'game-only observation lost its basic interest');y=f.runtime.retainLosslessObservation();decky=f.runtime.retainLosslessObservation();await flush();verify(f.watches.at(-1).detailed,'two visible consumers did not share detailed interest');const count=f.watches.length;y();await flush();verify(f.watches.length===count,'one consumer release stopped the remaining consumer');decky();await flush();verify(f.watches.at(-1).active&&!f.watches.at(-1).detailed,'game-only interest was lost after both detail consumers returned');stopA();await flush();verify(f.watches.at(-1).active,'one resident release stopped the remaining resident');}finally{y();decky();stopA();stopB();await flush();}verify(f.watches.at(-1).active===false&&f.timers.size===0&&f.events.size===0,'last resident failed to return native interest and source resources');
});
scenario('runtime-receipt-follows-current-public-scope-after-coalesced-wake',async()=>{
 const receipt=(pid,sequence,serial,observedAt)=>({known:true,running:true,readable:true,pid,processCreated:'90',path:'observed.exe',button:'',status:'',reason:'',configRevision:0,observedAt,powerGeneration:71,powerNotificationSequence:sequence,powerSuspendSerial:serial,powerPublicationRevision:sequence});
 const f=runtimeFixture({suspendSerial:1},async()=>receipt(202,2,2,200));
 const stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation();
 const deliver=value=>{for(const fn of [...f.events.get('lossless.runtime')??[]])fn(value);};
 try{
  await flush();deliver(receipt(101,1,1,100));verify((await f.runtime.readLosslessRuntime()).pid===101,'current observation was not adopted');
  f.publish({suspendSerial:2});await flush();
  deliver(receipt(111,1,1,150));
  verify((await f.runtime.readLosslessRuntime()).pid===202,'old queued observation overwrote current scope after coalesced Ready');
  deliver(receipt(303,3,3,300));
  verify(!(await f.runtime.readLosslessRuntime()).known,'old or future receipt remained visible before the matching public fact');
  f.publish({suspendSerial:3});await flush();
  verify((await f.runtime.readLosslessRuntime()).pid===303,'matching Ready failed to consume the observed future receipt');
  deliver(receipt(111,2,2,400));
  verify((await f.runtime.readLosslessRuntime()).pid===303,'retired scope bypassed the new cache with a later timestamp');
 }finally{off();stop();await flush();}
 verify(f.timers.size===0&&f.events.size===0&&f.watches.at(-1).active===false,'scoped observer retained resources after stop');
});
scenario('same-scope-runtime-receipt-waits-for-public-ready',async()=>{
 for(const outcome of ['ready','ready-during-fanout','new-sleep','stop']){
  const receipt=(pid,observedAt)=>({known:true,running:true,readable:true,pid,processCreated:'90',path:'observed.exe',button:'',status:'',reason:'',configRevision:0,observedAt,powerGeneration:71,powerNotificationSequence:2,powerSuspendSerial:8,powerPublicationRevision:3});
  let detects=0,updates=0;
  const f=runtimeFixture({suspendSerial:8},async()=>{detects++;return {known:false,running:false,pid:0};});
  const deliver=value=>{for(const fn of [...f.events.get('lossless.runtime')??[]])fn(value);};
  const offEarlier=outcome==='ready-during-fanout'?f.power.onSharedPowerLifecycle(state=>{
   if(state.phase==='ready'&&state.observedNotificationSequence===2)deliver(receipt(404,400));
  }):()=>{};
  const stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation(),offUpdate=f.runtime.subscribeLosslessRuntime(()=>updates++);
  try{
   await flush();
   f.publish({phase:'resuming',hardwareWritesAllowed:false});await flush();
   verify(f.power.getSharedPowerLifecycle().observedNotificationSequence===2&&f.watches.at(-1).active===false,'fixture did not observe the held Native scope');
   deliver(receipt(303,300));deliver(receipt(202,200));await flush();
   verify(updates===0&&detects===0,'a held receipt consumed data or started a detect before public Ready');
   if(outcome==='stop')stop();
   else if(outcome==='new-sleep'){
    f.publish({phase:'suspended',suspendSerial:9});
    f.publish({phase:'ready',hardwareWritesAllowed:true});
   }else f.publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:3},true);
   await flush();
   if(outcome==='ready'||outcome==='ready-during-fanout'){
    verify(updates===1,'current Ready lost the held Native observation');
    verify((await f.runtime.readLosslessRuntime()).pid===(outcome==='ready'?303:404)&&detects===0,'Ready must adopt only the newest receipt without a replacement detect');
    f.publish({publicationRevision:4},true);await flush();
    verify(updates===1,'duplicate publication replayed the held receipt');
   }else verify(updates===0&&detects===0,'stopped or superseded Native observation was replayed');
  }finally{offEarlier();offUpdate();off();stop();await flush();}
  verify(f.events.size===0&&f.timers.size===0&&f.watches.at(-1).active===false,'receipt test retained observation resources');
 }
});
scenario('same-scope-readmission-does-not-replay-old-runtime-push',async()=>{
 for(const timing of ['held','after-ready','reentrant']){
  const f=runtimeFixture({suspendSerial:8},async()=>({known:true,running:true,pid:505,observedAt:500}));
  const deliver=(pid,revision,observedAt)=>{
   for(const fn of [...f.events.get('lossless.runtime')??[]])fn({known:true,running:true,pid,observedAt,
    powerGeneration:71,powerNotificationSequence:1,powerSuspendSerial:8,powerPublicationRevision:revision});
  };
  const offEarlier=timing==='reentrant'?f.power.onSharedPowerLifecycle(state=>{
   if(state.notificationPending){deliver(303,2,300);f.publish({publicationRevision:4,notificationPending:false},true);}
  }):()=>{};
  const stop=f.runtime.startLosslessRuntimeOwner();let updates=0;
  const offUpdate=f.runtime.subscribeLosslessRuntime(()=>updates++);
  try{
   await flush();f.publish({publicationRevision:2},true);
   deliver(202,2,200);
   verify((await f.runtime.readLosslessRuntime()).pid===202,'initial current runtime push was not accepted');
   f.publish({publicationRevision:3,notificationPending:true},true);
   if(timing==='held'){deliver(404,4,400);deliver(303,2,900);}
   if(timing!=='reentrant')f.publish({publicationRevision:4,notificationPending:false},true);
   if(timing==='after-ready')deliver(303,2,900);
   await flush();
   verify(updates===(timing==='held'?2:1),'pre-denial runtime push crossed a same-scope readmission');
   verify((await f.runtime.readLosslessRuntime()).pid===(timing==='held'?404:505),'readmission lost the current observation');
   f.publish({publicationRevision:5},true);deliver(606,4,600);
   verify((await f.runtime.readLosslessRuntime()).pid===606,'metadata-only publication raised the readmission floor');
  }finally{offUpdate();stop();offEarlier();await flush();}
  verify(f.timers.size===0&&f.events.size===0,'readmission retained source resources');
 }
});
scenario('same-stamp-readmission-verifies-ambiguous-runtime-push',async()=>{
 let reads=0,release,releaseLate;
 const held=new Promise(resolve=>{release=resolve;});
 const heldLate=new Promise(resolve=>{releaseLate=resolve;});
 const f=runtimeFixture({suspendSerial:8},async()=>{
  const call=++reads;if(call===1)await held;if(call===3)await heldLate;
  return {known:true,running:true,pid:500+call,observedAt:500+call};
 });
 const deliver=(pid,observedAt)=>{
  for(const fn of [...f.events.get('lossless.runtime')??[]])fn({known:true,running:true,pid,observedAt,
   powerGeneration:71,powerNotificationSequence:1,powerSuspendSerial:8,powerPublicationRevision:1});
 };
 const stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation(),updates=[];
 const offUpdate=f.runtime.subscribeLosslessRuntime(()=>updates.push(f.runtime.readLosslessRuntime()));
 try{
  await flush();deliver(202,200);verify((await f.runtime.readLosslessRuntime()).pid===202,'initial push was not cached');
  f.publish({hardwareWritesAllowed:false},true);
  deliver(303,300);await flush();
  verify(reads===0,'held power must not start runtime detection');
  f.publish({hardwareWritesAllowed:true},true);await flush();
  for(const [id,timer] of [...f.timers]){f.timers.delete(id);timer.fn();}
  await flush();
  verify(f.power.getSharedPowerLifecycle()?.hardwareWritesAllowed===true&&f.power.getSharedPowerLifecycle()?.publicationRevision===1,
   'actual shared read did not restore the identical stamp');
  verify(updates.length===1,'old runtime push was published on identical-stamp recovery');
  deliver(304,301);deliver(305,302);await flush();
  verify(reads===1&&updates.length===1,'ambiguous wake hints must join one in-flight read');
  release();await flush();
  verify((await f.runtime.readLosslessRuntime()).pid===502&&reads===2,'in-flight hints did not merge into one follow-up read');
  verify((await Promise.all(updates)).slice(1).every(value=>value.pid>=501),'old observation escaped a confirming read');
  deliver(401,400);await flush();verify(reads===3,'the next hint did not start its confirming read');
  const updatesBeforeStop=updates.length;
  f.publish({hardwareWritesAllowed:false},true);deliver(402,401);off();stop();await flush();
  releaseLate();await flush();
  verify(updates.length===updatesBeforeStop,'the late verification was published after stop');
  verify(reads===3&&f.events.size===0&&f.timers.size===0,'stopping retained observation work or started a retired read');
 }finally{release();releaseLate();offUpdate();off();stop();await flush();}
});
scenario('same-scope-publication-replaces-ambiguous-runtime-verification',async()=>{
 let reads=0,release;
 const held=new Promise(resolve=>{release=resolve;});
 const f=runtimeFixture({suspendSerial:8},async()=>{
  if(++reads===1){await held;return {known:true,running:true,pid:901,observedAt:901};}
  return {known:true,running:true,pid:502,observedAt:502};
 });
 const stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation();
 const updates=[];
 const offUpdate=f.runtime.subscribeLosslessRuntime(()=>updates.push(f.runtime.readLosslessRuntime()));
 try{
  await flush();
  f.publish({hardwareWritesAllowed:false},true);
  f.publish({hardwareWritesAllowed:true},true);
  await flush();
  for(const [id,timer] of [...f.timers]){f.timers.delete(id);timer.fn();}
  await flush();
  const prior=f.power.getSharedPowerLifecycle();
  verify(prior.publicationAdmissionReused===true,'fixture must restore the identical Native admission stamp');
  for(const fn of [...f.events.get('lossless.runtime')??[]])fn({known:true,running:true,pid:303,observedAt:303,
   powerGeneration:71,powerNotificationSequence:1,powerSuspendSerial:8,powerPublicationRevision:1});
  await flush();
  verify(reads===1&&updates.length===0,'the ambiguous observation must start one verification');
  const posted=f.watches.length;
  f.publish({publicationRevision:2},true);await flush();
  verify(f.power.getSharedPowerLifecycle().admissionRevision===prior.admissionRevision,'fixture must retain the same admission');
  verify(reads===2&&updates.length===1,'current Ready must verify before the retired reply arrives');
  verify((await updates[0]).pid===502&&f.watches.length===posted,'verification must publish the current result without re-registering interest');
  release();await flush();
  verify((await f.runtime.readLosslessRuntime()).pid===502&&updates.length===1,'late verification replaced the current result');
 }finally{release();offUpdate();off();stop();await flush();}
});
scenario('retire-held-watch-ack-at-public-boundary-or-stop',async()=>{
 for(const route of ['suspend-then-ready','observation-off','stop']){
  const f=runtimeFixture({suspendSerial:8}),stop=f.runtime.startLosslessRuntimeOwner();
  let off=()=>{};
  try{
   await flush();f.holdNext();off=f.runtime.retainLosslessObservation();await flush();
   const before=f.watches.length;
   verify(f.watches.at(-1).active===true,'old watch must be sent with its reply held');
   if(route==='suspend-then-ready')f.publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:9});
   else if(route==='observation-off')off();
   else stop();
   await flush();
   verify(f.watches.length===before+1&&!f.watches.at(-1).active,
    'current observation intent must be sent before the old acknowledgement settles: '+route);
   verify(f.watchSignals[before-1]?.aborted===true&&f.watchSignals[before]?.aborted===false,'only the obsolete reply wait is retired: '+route);
   if(route==='suspend-then-ready'){
    f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();
    verify(f.watches.length===before+2&&f.watches.at(-1).active,'current Ready must restore observation');
   }
   const after=f.watches.length;
   if(route!=='stop'){f.publish({publicationRevision:20},true);await flush();}
   f.release();
   await flush();
   verify(f.watches.length===after&&f.timers.size===0,'old completion or metadata cannot reissue the current watch');
  }finally{f.release();off();stop();await flush();}
  verify(f.timers.size===0&&f.events.size===0&&f.watches.at(-1).active===false,'held watch must leave no observer or retry behind');
 }
 const t=realTransport(),abort=new AbortController();
 const old=t.api.losslessRuntime.watch(true,true,abort.signal).then(()=>'',error=>error.message);
 const older=t.posted.at(-1);
 abort.abort();await flush();
 verify(await old==='IPC request retired'&&t.timers.size===0,'production bridge failed to return the obsolete IPC timer');
 let stopped=false;
 const current=t.api.losslessRuntime.watch(false,false).then(value=>{stopped=value===true;});
 const newer=t.posted.at(-1);
 verify(older?.cmd==='lossless.watch'&&older.args.active===true&&newer?.cmd==='lossless.watch'&&newer.args.active===false&&older.id<newer.id,
  'production bridge must preserve Native ON then OFF posting order');
 t.reply({result:true},older.id);await flush();
 verify(!stopped&&t.timers.size===1,'old Native receipt cannot complete the current watch');
 t.reply({result:true},newer.id);await current;
 verify(stopped&&t.timers.size===0,'only the current Native receipt completes OFF and returns its timer');
});
scenario('lost-watch-reply-recovers-once-without-another-power-notice',async()=>{
 for(const kind of ['recover','exhausted','resleep','released','close-lost']){
  const initial={phase:'suspended',hardwareWritesAllowed:false,suspendSerial:8};
  const f=runtimeFixture(initial),stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation();
  const fire=async()=>{
   const retry=[...f.timers].find(([,timer])=>timer.ms===500);
   verify(retry,'the unconfirmed watch must own a bounded retry');
   f.timers.delete(retry[0]);retry[1].fn();await flush();
  };
  try{
   await flush();
   if(kind!=='close-lost')f.holdNext();
   f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();
   verify(f.watches.at(-1).active&&f.watches.at(-1).detailed,'public Ready did not start the requested observation');
   if(kind==='close-lost'){
    f.holdNext();stop();await flush();
    verify(f.watches.at(-1).active===false,'last release did not start native observation cleanup');
   }
   const before=f.watches.length;
   f.reject();await flush();
   verify([...f.timers.values()].filter(timer=>timer.ms===500).length===1,'a lost reply left the watch without recovery');
   if(kind==='resleep'||kind==='released'){
    const stale=[...f.timers.values()].find(timer=>timer.ms===500);
    if(kind==='resleep')f.publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:9});else stop();
    await flush();
    verify(![...f.timers.values()].some(timer=>timer.ms===500),'revoked watch retained the old retry');
    stale.fn();await flush();
    verify(f.watches.length===before+1&&!f.watches.at(-1).active,'a revoked retry reopened observation');
    if(kind==='resleep'){
     f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();
     verify(f.watches.length===before+2&&f.watches.at(-1).active,'new Ready did not recover the original interest');
    }
   }else{
    if(kind==='exhausted')f.holdNext();
    await fire();
    verify(f.watches.length===before+1&&f.watches.at(-1).active===(kind!=='close-lost'),'recovery did not repeat the current desired watch exactly once');
    if(kind==='exhausted'){
     f.reject();await flush();
     verify(f.timers.size===0&&f.watches.length===before+1,'a failed retry kept polling');
     f.publish({suspendSerial:9});await flush();
     verify(f.watches.length===before+2&&f.watches.at(-1).active,'a newer scope could not recover an exhausted watch');
    }
   }
  }finally{off();stop();await flush();}
  verify(f.timers.size===0&&f.events.size===0&&f.watches.at(-1).active===false,'watch owner retained resources after cleanup');
 }
});
for(const trigger of ['native-detect','shared-ready'])scenario(`fresh-${trigger}-reopens-exhausted-watch-once`,async()=>{
 const f=runtimeFixture({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:8});
 const stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation();
 const exhaust=async()=>{
  f.reject();await flush();
  const retry=[...f.timers].find(([,timer])=>timer.ms===500);
  verify(retry,'missing bounded retry');
  f.holdNext();f.timers.delete(retry[0]);retry[1].fn();await flush();
  f.reject();await flush();
  verify(f.timers.size===0,'exhausted watch must not poll');
 };
 try{
  await flush();f.holdNext();f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();await exhaust();
  const before=f.watches.length;
  f.holdNext();
  if(trigger==='native-detect')await f.runtime.readLosslessRuntime();
  else f.power.requestSharedPowerLifecycleReconcile('fixture-current-ready');
  await flush();
  verify(f.watches.length===before+1&&f.watches.at(-1).active&&f.watches.at(-1).detailed,`${trigger} did not rearm exhausted interest`);
  f.reject();await flush();verify(f.timers.size===0,'read-triggered attempt must not start another timer');
  const exhausted=f.watches.length;
  f.power.requestSharedPowerLifecycleReconcile('fixture-duplicate-ready');await flush();
  f.runtime.invalidateLosslessRuntime();await f.runtime.readLosslessRuntime();await flush();
  verify(f.watches.length===exhausted,'repeated reads renewed the same exhausted watch');
  f.publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:9});await flush();
  f.runtime.invalidateLosslessRuntime();await f.runtime.readLosslessRuntime();await flush();
  verify(f.watches.length===exhausted+1&&!f.watches.at(-1).active,'suspend must return interest without reopening it');
 }finally{off();stop();await flush();}
 verify(f.timers.size===0&&f.events.size===0,'cleanup retained observation resources');
});
scenario('same-scope-new-watch-interest-gets-its-own-confirmation',async()=>{
 const f=runtimeFixture({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:8});
 const stop=f.runtime.startLosslessRuntimeOwner();
 let off=()=>{};
 const exhaust=async()=>{
  f.reject();await flush();
  const retry=[...f.timers].find(([,timer])=>timer.ms===500);
  verify(retry,'missing bounded retry');
  f.holdNext();f.timers.delete(retry[0]);retry[1].fn();await flush();
  f.reject();await flush();
  verify(f.timers.size===0,'exhausted interest must not poll');
 };
 const confirm=async reason=>{f.power.requestSharedPowerLifecycleReconcile(reason);await flush();};
 try{
  await flush();f.game({path:'game.exe'});await flush();
  f.holdNext();f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();await exhaust();
  const ordinary=f.watches.length;
  f.holdNext();await confirm('fixture-ordinary-interest');
  verify(f.watches.length===ordinary+1&&f.watches.at(-1).active&&!f.watches.at(-1).detailed,'ordinary interest did not use its confirmation');
  f.reject();await flush();
  f.holdNext();off=f.runtime.retainLosslessObservation();await flush();await exhaust();
  const detailed=f.watches.length;
  f.holdNext();await confirm('fixture-detailed-interest');
  verify(f.watches.length===detailed+1&&f.watches.at(-1).active&&f.watches.at(-1).detailed,'new detailed interest lost its own confirmation');
  f.reject();await flush();await confirm('fixture-duplicate-detailed-interest');
  verify(f.watches.length===detailed+1&&f.timers.size===0,'duplicate confirmation renewed detailed interest');
 }finally{off();stop();await flush();}
 verify(f.timers.size===0&&f.events.size===0&&!f.watches.at(-1).active,'cleanup retained observation resources');
});
scenario('same-scope-ready-before-watch-send',async()=>{
 const f=runtimeFixture({suspendSerial:8});
 let queueWatch=false,queued=false;
 const earlier=f.power.onSharedPowerLifecycle(()=>{},{onReadyRecheck:()=>{
  if(!queueWatch)return;
  queueWatch=false;queued=true;f.holdNext();f.game({path:'game.exe'});
 }});
 const stop=f.runtime.startLosslessRuntimeOwner();
 try{
  await flush();queueWatch=true;
  f.power.requestSharedPowerLifecycleReconcile('fixture-ready-before-watch-send');await flush();
  verify(queued&&f.watches.at(-1).active,'earlier Ready observer must queue the registration');
  f.reject();await flush();
  const retry=[...f.timers].find(([,timer])=>timer.ms===500);
  verify(retry,'initial loss keeps the ordinary retry');
  f.holdNext();f.timers.delete(retry[0]);retry[1].fn();await flush();
  const before=f.watches.length;
  f.reject();await flush();
  verify(f.watches.length===before+1&&f.watches.at(-1).active,'Ready before send must preserve one final registration');
  verify(f.timers.size===0,'final registration must not rearm the timer');
 }finally{stop();earlier();await flush();}
 verify(f.timers.size===0&&f.events.size===0&&!f.watches.at(-1).active,'cleanup retained observation resources');
});
scenario('same-scope-ready-during-final-watch-wait',async()=>{
 for(const mode of ['initial-lost','initial-success','initial-resleep','lost','success','resleep','backoff-lost','backoff-success','backoff-resleep']){
  const f=runtimeFixture({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:8});
  const stop=f.runtime.startLosslessRuntimeOwner(),off=f.runtime.retainLosslessObservation();
  try{
   await flush();f.holdNext();f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();
   const duringInitial=mode.startsWith('initial-');
   if(duringInitial){
    const sent=f.watches.length,signal=f.watchSignals.at(-1);
    f.power.requestSharedPowerLifecycleReconcile('fixture-ready-during-initial-watch');await flush();
    f.power.requestSharedPowerLifecycleReconcile('fixture-duplicate-initial-ready');await flush();
    verify(f.watches.length===sent&&!signal.aborted,'early confirmations must leave the first registration intact');
   }
   f.reject();await flush();
   const retry=[...f.timers].find(([,timer])=>timer.ms===500);
   verify(retry,'missing original bounded retry');
   const duringBackoff=mode.startsWith('backoff-');
   if(duringBackoff){
    const sent=f.watches.length;
    f.power.requestSharedPowerLifecycleReconcile('fixture-ready-during-backoff');await flush();
    verify(f.watches.length===sent&&f.timers.get(retry[0])===retry[1],'confirmation keeps the original backoff');
   }
   f.holdNext();f.timers.delete(retry[0]);retry[1].fn();await flush();
   const before=f.watches.length,signal=f.watchSignals.at(-1);
   if(!duringBackoff&&!duringInitial){
    f.power.requestSharedPowerLifecycleReconcile('fixture-current-ready');await flush();
    f.power.requestSharedPowerLifecycleReconcile('fixture-duplicate-ready');await flush();
   }
   verify(f.watches.length===before&&!signal.aborted,'Ready readbacks must leave the current registration intact');
   if(mode.endsWith('lost')){
    f.holdNext();f.reject();await flush();
    verify(f.watches.length===before+1&&f.watches.at(-1).active,'Ready confirmed during a lost reply must retain one recovery');
    f.reject();await flush();
    f.power.requestSharedPowerLifecycleReconcile('fixture-after-recovery');await flush();
    verify(f.watches.length===before+1&&f.timers.size===0,'confirmation must not renew the recovery budget');
   }else if(mode.endsWith('success')){
    f.release();await flush();
    verify(f.watches.length===before&&f.timers.size===0,'a successful registration consumes pending confirmation without replay');
   }else{
    f.publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:9});await flush();
    verify(signal.aborted&&f.watches.length===before+1&&!f.watches.at(-1).active,'new suspend cancels the old confirmation and returns interest');
   }
  }finally{off();stop();await flush();}
  verify(f.timers.size===0&&f.events.size===0,'cleanup retained observation resources');
 }
});
const selected=[];for(let i=2;i<process.argv.length;i++){if(process.argv[i]==='--runtime-power')continue;assert.equal(process.argv[i],'--case','unknown Lossless runtime selection');const value=process.argv[++i];assert(value&&definitions.some(x=>x.name===value)&&!selected.includes(value),'invalid or duplicate Lossless runtime case');selected.push(value);}
for(const {name,fn}of definitions){if(selected.length&&!selected.includes(name))continue;try{await fn();reports.push({name,pass:true});}catch(error){reports.push({name,pass:false,error:String(error.message??error)});break;}}
const result={pass:reports.every(x=>x.pass)&&reports.length===(selected.length||definitions.length),selection:'runtime-power',selectedCases:selected,assertions,cases:reports,actualSharedSource:true,nativeBindingsRequired:true,nativeBoundary:'inert watch/detect and native power fact inputs',nativeRuntimeMonitorExecuted:false,physicalActions:0};
if(runtimeOutput)fs.writeFileSync(runtimeOutput,JSON.stringify(result,null,2)+'\n',{flag:'wx'});require('esbuild').stop();console.log('LOSSLESS_RUNTIME_POWER_RESULT '+JSON.stringify(result));process.exitCode=result.pass?0:1;

}else{
const profiles=load(fs.readFileSync(path.join(root,'src/bridge/losslessProfiles.ts'),'utf8'));
const profile=(title,p,enabled=true)=>`    <Profile><Title>${title}</Title><Path>${p}</Path><AutoScale>${enabled}</AutoScale><ScalingType>FSR</ScalingType><FrameGeneration>LSFG3</FrameGeneration></Profile>`;
const xml=`<Settings><Unknown>retained</Unknown>\n  <GameProfiles>\n${profile('A','D:\\Games\\a.exe')}\n${profile('B','D:\\Games\\b.exe')}\n  </GameProfiles>\n</Settings>`;
const observedScripts=new Set();
const file='Q:\\LocalData\\Lossless Scaling\\Settings.xml',exe='C:\\SOFT\\Lossless.Scaling\\LosslessScaling.exe';
function fixture(options={}){
 let runtime;const files=new Map([[file,options.xml??xml],[exe,'locked-asset']]);const originalSet=files.set.bind(files);files.set=(p,value)=>{runtime?.invalidateLosslessRuntime();return originalSet(p,value);};const events=[];let running=!!options.running,stamp='123',liveXml=options.liveXml;const hooks=new Proxy({closeDenied:!!options.closeDenied,backupDenied:false,sourceChange:false,startDenied:false,observeUnknown:false,replaceProcess:false,statusMissing:false},{set(object,key,value){object[key]=value;runtime?.invalidateLosslessRuntime();return true;}});let title='A',button='缩放';
 const api={windowApi:{losslessReturnTarget:async(target,enabled)=>{events.push('focus-target:'+JSON.stringify({target,enabled}));return {ok:true};}},fs:{exists:async p=>files.has(p),readTextFile:async p=>{if(!files.has(p))throw Error('missing fixture '+p);return files.get(p);},writeTextFileAtomic:async(p,text)=>{events.push('write:'+p);if(p.endsWith('.ymccbak')&&hooks.backupDenied)throw Error('backup denied');if(p===file&&running)throw Error('SHARING_VIOLATION_RUNNING_LS');files.set(p,text);if(p.endsWith('.ymccbak')&&hooks.sourceChange)files.set(file,xml.replace('retained','external-update'));}},
 losslessRuntime:{detect:async()=>{events.push('runtime-detect');if(hooks.runtimeUnknown)return {known:false,running:false,readable:false,pid:0,processCreated:'0',path:'',button:'',status:'',reason:'multiple-lossless-instances',configRevision:0};if(running)events.push('status-readonly');return {known:true,running,readable:running&&!hooks.observeUnknown,pid:running?71:0,processCreated:hooks.replaceProcess?stamp+'new':stamp,path:hooks.runtimePath??exe,button,status:hooks.statusMissing?'':'Scaling: "window"\nResolution: fixture\nProfile: "'+title+'"',reason:'',configRevision:0};},watch:async()=>true,ensureRunning:async p=>{const started=!running;assert.equal(p,hooks.runtimePath??exe);if(hooks.startDenied)return {ok:false,reason:'denied',win32Error:5};if(!running){events.push('launch:'+JSON.stringify(['-StartMinimized']));running=true;title='A';button='缩放';}else events.push('reuse');return {ok:true,started,reused:!started,pid:71,processCreated:stamp,path:hooks.runtimePath??exe};},
 observe:async identity=>{assert.equal(identity.exe,exe);assert.equal(identity.pid,71);events.push('status-readonly');if(hooks.observeUnknown)return {ok:false,button:'',status:''};return {ok:true,button,status:hooks.statusMissing?'':'Scaling: "window"\nResolution: fixture\nProfile: "'+title+'"'};},
 resetFailed:async request=>{assert.equal(request.pid,71);assert.equal(request.processCreated,stamp);assert.ok(request.retryAttempt===0||request.retryAttempt===1);events.push('native-timeout-reset');if(hooks.resetDenied)return {failureResetRequested:true,failureResetAttempted:true,failureResetTerminated:false,failureResetClosed:false,failureResetReason:'failure-reset-terminate-denied'};running=false;return {failureResetRequested:true,failureResetAttempted:true,failureResetTerminated:true,failureResetClosed:true};},
 ensureScaling:async request=>{assert.equal(request.exe,hooks.runtimePath??exe);assert.equal(request.pid,71);assert.equal(request.processCreated,stamp);events.push('native-ensure-scaling');assert.ok(request.retryAttempt===0||request.retryAttempt===1);if(hooks.injectedErrorOnce){const error=hooks.injectedErrorOnce;hooks.injectedErrorOnce=null;throw error;}if(hooks.timeoutOnce){hooks.timeoutOnce=false;throw Object.assign(new Error('IPC command timed out: lossless.ensureScaling'),{code:'IPC_TIMEOUT',command:'lossless.ensureScaling'});}if(hooks.timeoutEvery)throw Object.assign(new Error('IPC command timed out: lossless.ensureScaling'),{code:'IPC_TIMEOUT',command:'lossless.ensureScaling'});assert.equal(request.reapply,true);assert.equal(request.refreshWindow,true);assert.equal(request.resetOnFailure,false);if(hooks.activationGate)await hooks.activationGate;events.push('game-target:'+JSON.stringify({pid:request.gamePid,processCreated:request.gameProcessCreated,path:request.gamePath}));if(hooks.observeUnknown)return {ok:false,enabled:null,invoked:false,pending:false,cancelled:false,reason:'no-focus-automation-unavailable'};if(hooks.activationReason)return {ok:false,enabled:null,invoked:true,pending:true,cancelled:hooks.activationReason==='target-not-foreground',reason:hooks.activationReason,...(hooks.legacyResetReceipt?{failureResetRequested:true,failureResetClosed:true}:{})};const already=button==='取消缩放';if(already&&title!==request.profileTitle)return {ok:false,enabled:false,invoked:false,pending:false,cancelled:false,reason:'another-profile-active'};if(already&&request.reapply)events.push('native-reapply');title=request.profileTitle;button='取消缩放';events.push('native-window-refresh');return {windowRefreshed:!hooks.omitRefreshReceipt,refreshAttempted:true,ok:true,enabled:true,invoked:!already||request.reapply,pending:false,cancelled:false,restarted:already&&request.reapply,stopInvoked:already&&request.reapply,reason:''};}},
 registry:{read:async()=>null},proc:{findExact:async p=>({found:p===(hooks.runtimePath??exe)?running:/[ab]\.exe$/i.test(p),pid:p===(hooks.runtimePath??exe)?(running?71:0):110}),identity:async pid=>pid===71?({valid:running||!!hooks.retainedIdentity,pid,processCreated:hooks.replaceProcess?stamp+'new':stamp,path:hooks.runtimePath??exe}):({valid:!hooks.gameMissing,pid,processCreated:'4567',path:options.gamePath??'D:\\Games\\a.exe'})},
 shell:{execute:async(p,args)=>{events.push('launch:'+JSON.stringify(args));if(hooks.startDenied)return false;running=true;title=args.includes('-auto')?'A':title;button=args.includes('-auto')?'取消缩放':button;return true;},run:async(p,args)=>{if(args.includes('Write-Output $env:LOCALAPPDATA'))return {exitCode:0,stdout:'Q:\\LocalData',stderr:''};const script=args.includes('-EncodedCommand')?Buffer.from(args.at(-1),'base64').toString('utf16le'):args.join(' ');if(args.includes('-EncodedCommand'))observedScripts.add(script);if(script.includes('YMCC_LOSSLESS_CLOSE')){events.push('normal-close');assert.match(script,/GetProcessTimes/);assert.match(script,/QueryFullProcessImageName/);assert.match(script,/PostMessage/);assert.ok(!script.includes('CloseMainWindow'));assert.ok(!script.includes('ShowWindow'));if(hooks.closeDenied)return {exitCode:1,stdout:'',stderr:'close to tray'};running=false;if(liveXml)files.set(file,liveXml);return {exitCode:0,stdout:'',stderr:''};}if(script.includes('原开启动作不重发')){events.push('bounded-start-observation');return {exitCode:0,stdout:'',stderr:''};}if(script.includes('UIAutomationClient')){events.push('status-readonly');assert.ok(!script.includes('.Invoke('));if(hooks.observeUnknown)return {exitCode:1,stdout:'',stderr:'UIA denied'};return {exitCode:0,stdout:JSON.stringify({title:options.selectedTitle??title,button,status:hooks.statusMissing?'':'Scaling: "window"\nResolution: fixture\nProfile: "'+title+'"'}),stderr:''};}throw Error('Unexpected actual shell operation');}}};
 api.paths={localAppDataEnvironment:async()=>options.localAppDataReply?options.localAppDataReply('Q:\\LocalData'):'Q:\\LocalData'};
 const run=api.shell.run;
 api.shell.run=async (program,args)=>{
  assert.ok(!args.includes('Write-Output $env:LOCALAPPDATA'),'settings path must not spawn PowerShell');
  return run(program,args);
 };
 const io=[];
 if(configStorm){
  const originalFs=api.fs;let mainWrites=0,backupWrites=0;
  const allowed=p=>assert.ok(p===file||p===file+'.ymccbak'||p===exe,'Undeclared memory path '+p);
  api.fs={exists:async p=>{allowed(p);io.push({api:'exists',path:p});if(hooks.existsDenied)throw Error('CONFIG_ACCESS_DENIED');return files.has(p);},
   readTextFile:async(p,maxBytes,options)=>{allowed(p);const event={api:'read',path:p,maxBytes,bounded:options?.bounded===true};io.push(event);
    try{
     if((p===file&&hooks.readDenied)||(p===file+'.ymccbak'&&hooks.backupReadDenied)||(p===file&&mainWrites&&hooks.mainReadbackDenied)||(p===file+'.ymccbak'&&backupWrites&&hooks.backupReadbackDenied))throw Error('CONFIG_SHARING_VIOLATION');
     let text=await originalFs.readTextFile(p);
     if(p===file+'.ymccbak'&&backupWrites&&hooks.backupReadbackMismatch)text=text.replace('</Settings>','<ReceiptMismatch/></Settings>');
     if(p===file&&mainWrites&&hooks.mainReadbackMismatch)text=text.replace('</Settings>','<ReceiptMismatch/></Settings>');
     event.size=Buffer.byteLength(text);event.sha256=crypto.createHash('sha256').update(text).digest('hex');
     if(options?.bounded){
      // Original API receipt decoder, inert IPC range response, no native host.
      const t=realTransport(),waiting=t.api.fs.readTextFile(p,maxBytes,options);event.nativeRequest=t.posted[0];
      const content=Buffer.from(text).subarray(0,maxBytes).toString('utf8');
      t.reply({result:{offset:0,size:event.size,content}});text=await waiting;assert.equal(t.timers.size,0);
     }
     event.ok=true;return text;
    }catch(error){event.ok=false;event.error=String(error);throw error;}
   },
   writeTextFileAtomic:async(p,text)=>{allowed(p);assert.ok(p===file||p===file+'.ymccbak');const backup=p.endsWith('.ymccbak');const event={api:'write',path:p,bytes:Buffer.byteLength(text),sha256:crypto.createHash('sha256').update(text).digest('hex')};io.push(event);
    try{if(backup)backupWrites++;else mainWrites++;if(!backup&&hooks.mainWriteFault)throw Error(hooks.mainWriteFault);if((backup&&hooks.backupSilentDrop)||(!backup&&hooks.mainSilentDrop)){event.silentDrop=true;event.ok=true;return;}await originalFs.writeTextFileAtomic(p,text);event.ok=true;}
    catch(error){event.ok=false;event.error=String(error);throw error;}
   }};
 }
 const authority=runtimeFixture({suspendSerial:1});
 authority.power.onSharedPowerLifecycle(()=>{});
 authority.publish({},true);
 const runShell=api.shell.run;
 api.shell.run=(program,args,timeout,observation,admission)=>{
  const command=args.includes('-EncodedCommand')?Buffer.from(args.at(-1),'base64').toString('utf16le'):'';
  if(command.includes('YMCC_LOSSLESS_CLOSE')){
   assert.equal(timeout,12000);
   assert.match(command,/WaitForSingleObject\(handle,8000\)/);
   assert.equal(command.match(/PostMessage\(main,/g)?.length,1);
   const {powerScope:[expectedPowerGeneration,expectedPowerSuspendSerial,expectedPowerNotificationSequence],
    powerPublicationRevision:expectedPowerPublicationRevision}=authority.power.captureSharedPowerPublicationPermit().wire;
   assert.deepEqual(structuredClone(admission),{expectedPowerGeneration,expectedPowerSuspendSerial,expectedPowerNotificationSequence,expectedPowerPublicationRevision});
  }
  return runShell(program,args,timeout,observation,admission);
 };
 const controlWires=[];
 for(const name of ['ensureRunning','ensureScaling','resetFailed']){
  const original=api.losslessRuntime[name];
  api.losslessRuntime[name]=(request,wire)=>{
   const permit=authority.power.captureSharedPowerPublicationPermit();
   assert.ok(permit,'control submitted without Ready');
   assert.deepEqual(structuredClone(wire),structuredClone(permit.wire));
   controlWires.push({name,wire:structuredClone(wire)});
   return original(request);
  };
 }
 if(options.exists){const exists=api.fs.exists;api.fs.exists=async p=>options.exists(p,await exists(p));}
 if(options.readText){const read=api.fs.readTextFile;api.fs.readTextFile=async(p,...rest)=>options.readText(p,await read(p,...rest));}
 if(options.beforeWrite){const write=api.fs.writeTextFileAtomic;api.fs.writeTextFileAtomic=async(p,text)=>{await options.beforeWrite(p);return write(p,text);};}
 let ticket=0,writeState='unknown',deadline=0;const statuses=[],currentReads=[];
 const now=options.clock?.now??Date.now;
 function inspectWrite(){if(writeState==='reserved'&&now()>=deadline)writeState='retired';return {ticket,state:writeState,remainingMs:writeState==='reserved'?deadline-now():0};}
 api.fs.losslessSettingsWriteTicket=async scope=>{assert(scope);if(['running','reserved'].includes(inspectWrite().state))return 0;writeState='reserved';deadline=now()+8000;return ++ticket;};
 api.fs.losslessSettingsWriteStatus=async id=>{const state=id===ticket?(writeState==='reserved'?writeState='retired':writeState):'unknown';statuses.push({ticket:id,state});return options.writeStatus?.({ticket:id,state})??{ticket:id,state};};
 api.fs.losslessSettingsWriteCurrent=async scope=>{assert.equal(scope.length,3);const current=inspectWrite();currentReads.push(current);return options.readCurrent?.(current)??current;};
 const write=api.fs.writeTextFileAtomic;
 api.fs.writeTextFileAtomic=async(p,text,timeout,opts)=>{
  assert.equal(opts?.losslessSettingsWriteTicket,ticket);assert(opts?.powerScope);assert.equal(timeout,2000);
  const nativeWrite=(async()=>{
   if(options.beforeStart)await options.beforeStart(p);
   if(opts.losslessSettingsWriteTicket!==ticket||inspectWrite().state!=='reserved')throw Error('old reservation cannot start');
   writeState='running';
   try{await write(p,text,timeout,opts);writeState='committed';}catch(error){writeState='failed';throw error;}
  })();
  await (options.writeReply?.(p,nativeWrite,timeout)??nativeWrite);
  await options.afterWrite?.(p,timeout,opts);
 };
 runtime=load(fs.readFileSync(path.join(root,'src/bridge/losslessRuntimeState.ts'),'utf8'),{'./api':api,'./ipc':{on:()=>()=>{}},'./powerLifecycleState':authority.power,'./gamePolicyTarget':{subscribePolicyGameStatus:()=>()=>{}}});
 const profileApi=options.onProfileParse?{...profiles,parseLsProfiles:text=>{options.onProfileParse(text);return profiles.parseLsProfiles(text);}}:profiles;
 const newOwner=()=>load(source+'\nexport const unsafeImportForRegression=ensureLsProfileUnlocked;',{'./api':api,'./losslessProfiles':profileApi,'./losslessRuntimeState':runtime,'./powerLifecycleState':authority.power,'./gamedetect':{},'./optiscalerClientSync':{},'./yeman':{}},{setTimeout,clearTimeout,...options.clock?.timers});
 const created={owner:newOwner(),newOwner,files,events,hooks,io,authority,statuses,currentReads,controlWires,running:()=>running,observe:(t,b)=>{title=t;button=b;runtime.invalidateLosslessRuntime();},runtime};if(configStorm)configFixtures.push(created);return created;
}
const mirrorOwnerCase='mirror delegates only to shared original YMCC owner, and both original views use that same entry';
const results=[];async function check(name,action){
 if((configStorm&&!configRunning)||(actionPower&&name!==mirrorOwnerCase&&!name.startsWith('action power:')))return;
 if(actionPower){try{await action();results.push({name,pass:true});console.log('PASS '+name);}catch(error){results.push({name,pass:false,error:String(error)});console.log('FAIL '+name+' : '+error);}return;}
 if(!configStorm){await action();results.push(name);console.log('PASS '+name);return;}
 const start=configFixtures.length;let error='';try{await action();}catch(failure){error=String(failure);}
 const fixtures=configFixtures.slice(start).map(f=>({events:f.events,io:f.io,files:[...f.files].filter(([p])=>p!==exe).map(([p,text])=>({path:p,bytes:Buffer.byteLength(text),sha256:crypto.createHash('sha256').update(text).digest('hex')})),running:f.running()}));
 const pass=!error;configReceipts.push({name,pass,error,fixtures});if(pass)results.push(name);console.log((pass?'PASS ':'FAIL ')+name+(error?' : '+error:''));
}
const realRequest={exe,pid:71,processCreated:'123',gamePath:'D:/Games/a.exe',profileTitle:'A',refreshWindow:true,resetOnFailure:false,retryAttempt:0};
const realControlPower={powerScope:[71,2,5],powerPublicationRevision:12};
if(configStorm){
 configRunning=true;
 const game='D:/Games/c.exe',backup=file+'.ymccbak';
 const noCommands=f=>assert.deepEqual(f.events.filter(e=>e.startsWith('launch:')||e==='normal-close'||e==='native-ensure-scaling'||e.startsWith('focus-target:')),[]);
 const preserved=(f,before,oldBackup)=>{assert.equal(f.files.get(file),before);assert.equal(f.files.get(backup),oldBackup);assert.ok(!f.io.some(e=>e.api==='write'));noCommands(f);};
 await check('missing settings stays missing and never borrows backup authority',async()=>{const f=fixture();f.files.delete(file);f.files.set(backup,xml);await assert.rejects(f.owner.ensureLsProfile(game),/未找到/);await f.owner.stopLosslessScaling(game);assert.equal(f.files.has(file),false);assert.equal(f.files.get(backup),xml);noCommands(f);});
 await check('existing denied settings is not treated as missing and explicit retry recovers',async()=>{const f=fixture();f.hooks.readDenied=true;await assert.rejects(f.owner.ensureLsProfile(game),/SHARING/);preserved(f,xml,undefined);f.hooks.readDenied=false;await f.owner.ensureLsProfile(game);assert.ok(profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),game));});
 await check('failed exists is an IO error and does not manufacture an empty document',async()=>{const f=fixture();f.hooks.existsDenied=true;await assert.rejects(f.owner.ensureLsProfile(game),/ACCESS_DENIED/);preserved(f,xml,undefined);f.hooks.existsDenied=false;await f.owner.ensureLsProfile(game);});
 const malformed=[['empty',''],['truncated',xml.slice(0,-12)],['wrong root',xml.replaceAll('Settings>','Other>')],['unclosed unknown node',xml.replace('<Unknown>retained</Unknown>','<Unknown>retained')],['duplicate GameProfiles',xml.replace('</Settings>','<GameProfiles></GameProfiles></Settings>')],['scalar GameProfiles','<Settings>\n  <GameProfiles>42\n  </GameProfiles>\n</Settings>'],['DTD','<!DOCTYPE Settings [<!ENTITY x "value">]>'+xml],['invalid entity',xml.replace('retained','&missing;')],['duplicate Path',xml.replace('<Path>'+profiles.parseLsProfiles(xml)[0].path+'</Path>','<Path>'+profiles.parseLsProfiles(xml)[0].path+'</Path><Path>D:/Other/a.exe</Path>')],['invalid AutoScale',xml.replace('<AutoScale>true</AutoScale>','<AutoScale>1</AutoScale>')],['duplicate root attribute',xml.replace('<Settings>','<Settings mode="x" mode="y">')],['future root schema',xml.replace('<Settings>','<Settings schemaVersion="999">')],['unknown root format',xml.replace('<Settings>','<Settings><FormatVersion>unrecognized</FormatVersion>')]];
 for(const [name,bad]of malformed)await check(name+' refuses before replacing original or backup',async()=>{const f=fixture({xml:bad});f.files.set(backup,'KEEP-OLD-BACKUP');await assert.rejects(f.owner.ensureLsProfile(game));preserved(f,bad,'KEEP-OLD-BACKUP');});
 await check('UTF8 byte limit rejects a multibyte document below the old character limit',async()=>{const big=xml.replace('retained','界'.repeat(750000)),f=fixture({xml:big});await assert.rejects(f.owner.ensureLsProfile(game),/LIMIT|上限|超限/);preserved(f,big,undefined);});
 await check('ASCII over-limit configuration cannot be consumed or written',async()=>{const big=xml.replace('retained','x'.repeat(2*1024*1024)),f=fixture({xml:big});await assert.rejects(f.owner.getLosslessGameState(game),/LIMIT|格式|上限|超限/);preserved(f,big,undefined);});
 await check('ON preserves unknown XML and foreign game bytes and independently verifies backup/main',async()=>{const before=xml.replace('<Unknown>retained</Unknown>','<!-- note --><Unknown mode="keep"><Nested><![CDATA[a<b]]></Nested></Unknown>'),f=fixture({xml:before});await f.owner.ensureLsProfile(game);const after=f.files.get(file);assert.ok(after.includes(profiles.parseLsProfiles(before)[1].block));assert.ok(after.includes('<!-- note --><Unknown mode="keep"><Nested><![CDATA[a<b]]></Nested></Unknown>'));assert.equal(f.files.get(backup),before);assert.ok(f.io.some(e=>e.api==='read'&&e.path===backup&&e.ok));assert.ok(f.io.filter(e=>e.api==='read').every(e=>e.bounded&&e.maxBytes===2*1024*1024));noCommands(f);});
 await check('OFF preserves unknown and foreign profile fields and verifies both persisted files',async()=>{const f=fixture();await f.owner.stopLosslessScaling('D:/Games/a.exe');const after=f.files.get(file);assert.equal(profiles.parseLsProfiles(after)[0].enabled,false);assert.ok(after.includes(profiles.parseLsProfiles(xml)[1].block));assert.ok(after.includes('<Unknown>retained</Unknown>'));assert.equal(f.files.get(backup),xml);assert.ok(f.io.some(e=>e.api==='read'&&e.path===backup&&e.ok));noCommands(f);});
 for(const op of ['ON','OFF'])await check(op+' silent backup acknowledgement cannot claim saved and retry is explicit',async()=>{const f=fixture();const old=xml.replace('retained','older-backup');f.files.set(backup,old);f.hooks.backupSilentDrop=true;const action=()=>op==='ON'?f.owner.ensureLsProfile(game):f.owner.stopLosslessScaling('D:/Games/a.exe');await assert.rejects(action(),/备份|回读/);assert.equal(f.files.get(file),xml);assert.equal(f.files.get(backup),old);assert.ok(!f.io.some(e=>e.api==='write'&&e.path===file));f.hooks.backupSilentDrop=false;await action();noCommands(f);});
 for(const op of ['ON','OFF'])await check(op+' backup readback denial is a failed receipt and clears only on retry',async()=>{const f=fixture();f.hooks.backupReadbackDenied=true;const action=()=>op==='ON'?f.owner.ensureLsProfile(game):f.owner.stopLosslessScaling('D:/Games/a.exe');await assert.rejects(action(),/SHARING/);assert.equal(f.files.get(file),xml);f.hooks.backupReadbackDenied=false;await action();noCommands(f);});
 for(const fault of ['FULL_DISK','FLUSH_FAILED','ATOMIC_REPLACE_FAILED'])await check(fault+' refuses main publication then explicit retry succeeds',async()=>{const f=fixture();f.hooks.mainWriteFault=fault;await assert.rejects(f.owner.ensureLsProfile(game),new RegExp(fault));assert.equal(f.files.get(file),xml);assert.equal(f.files.get(backup),xml);f.hooks.mainWriteFault='';await f.owner.ensureLsProfile(game);noCommands(f);});
 for(const op of ['ON','OFF'])await check(op+' silent main acknowledgement fails its independent readback and retries',async()=>{const f=fixture();f.hooks.mainSilentDrop=true;const action=()=>op==='ON'?f.owner.ensureLsProfile(game):f.owner.stopLosslessScaling('D:/Games/a.exe');await assert.rejects(action(),/回读/);assert.equal(f.files.get(file),xml);f.hooks.mainSilentDrop=false;await action();noCommands(f);});
 for(const hook of ['mainReadbackDenied','mainReadbackMismatch'])await check(hook+' does not acknowledge the published document before retry',async()=>{const f=fixture();f.hooks[hook]=true;await assert.rejects(f.owner.ensureLsProfile(game),/SHARING|回读/);f.hooks[hook]=false;await f.owner.ensureLsProfile(game);assert.ok(profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),game));noCommands(f);});
 await check('future backup is preserved and cannot be silently downgraded',async()=>{const f=fixture(),future=xml.replace('<Settings>','<Settings schemaVersion="999">');f.files.set(backup,future);await assert.rejects(f.owner.ensureLsProfile(game),/版本/);preserved(f,xml,future);});
 await check('unreadable existing backup is retained until the IO fault is released',async()=>{const f=fixture();f.files.set(backup,xml);f.hooks.backupReadDenied=true;await assert.rejects(f.owner.ensureLsProfile(game),/SHARING/);preserved(f,xml,xml);f.hooks.backupReadDenied=false;await f.owner.ensureLsProfile(game);});
 await check('source change after backup is never replaced and next valid explicit action preserves it',async()=>{const f=fixture();f.hooks.sourceChange=true;await assert.rejects(f.owner.ensureLsProfile(game),/配置已变化/);const newer=xml.replace('retained','external-update');assert.equal(f.files.get(file),newer);assert.ok(!f.io.some(e=>e.api==='write'&&e.path===file));f.hooks.sourceChange=false;await f.owner.ensureLsProfile(game);assert.match(f.files.get(file),/external-update/);});
 await check('same-game duplicate path never grants ambiguous configuration ownership',async()=>{const bad=xml.replace('</GameProfiles>',profile('duplicate','D:/Games/a.exe')+'</GameProfiles>'),f=fixture({xml:bad});await assert.rejects(f.owner.stopLosslessScaling('D:/Games/a.exe'),/重复/);preserved(f,bad,undefined);});
 await check('foreign active session keeps the original refusal gate without focus or writes',async()=>{const f=fixture({running:true});f.observe('B','取消缩放');await assert.rejects(f.owner.stopLosslessScaling('D:/Games/a.exe'),/另一 EXE/);preserved(f,xml,undefined);assert.equal(f.running(),true);});
 await check('queued retry after rejected backup keeps owner queue usable',async()=>{const f=fixture();f.hooks.backupDenied=true;await assert.rejects(f.owner.ensureLsProfile(game),/backup denied/);assert.equal(f.files.get(file),xml);f.hooks.backupDenied=false;await f.owner.ensureLsProfile(game);assert.ok(profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),game));noCommands(f);});
 await check('XML declaration namespace BOM CRLF and existing custom fields survive a reenable',async()=>{const crlf=String.fromCharCode(13,10),before=String.fromCharCode(0xfeff)+'<?xml version="1.0" encoding="utf-8"?>'+crlf+xml.replace('<Settings>','<Settings xmlns:xsi="urn:fixture-xsi" extension="keep">').replace('<AutoScale>true</AutoScale>','<AutoScale>false</AutoScale><Custom flag="yes"><Nested>keep</Nested></Custom>').replaceAll(String.fromCharCode(10),crlf),f=fixture({xml:before});await f.owner.ensureLsProfile('D:/Games/a.exe');assert.equal(f.files.get(file),before.replace('<AutoScale>false</AutoScale>','<AutoScale>true</AutoScale>').replace(profiles.parseLsProfiles(before)[0].path,'D:/Games/a.exe'));assert.equal(f.files.get(backup),before);noCommands(f);});
 await check('enlarged candidate over byte limit is refused before touching either file',async()=>{const before=xml.replace('retained','x'.repeat(2*1024*1024-Buffer.byteLength(xml)-700)),f=fixture({xml:before});await assert.rejects(f.owner.ensureLsProfile(game),/LIMIT|上限|超限/);preserved(f,before,undefined);});
 await check('corrupt existing backup is preserved without overwriting a valid primary',async()=>{const f=fixture();f.files.set(backup,'CORRUPT-BACKUP');await assert.rejects(f.owner.ensureLsProfile(game));preserved(f,xml,'CORRUPT-BACKUP');});
 await check('over-limit existing backup is preserved without touching the current primary',async()=>{const big=xml.replace('retained','x'.repeat(2*1024*1024)),f=fixture();f.files.set(backup,big);await assert.rejects(f.owner.ensureLsProfile(game),/LIMIT|上限|超限/);preserved(f,xml,big);});
 await check('backup readback mismatch rejects its acknowledgement then explicit retry heals',async()=>{const f=fixture();f.hooks.backupReadbackMismatch=true;await assert.rejects(f.owner.ensureLsProfile(game),/备份|回读/);assert.equal(f.files.get(file),xml);f.hooks.backupReadbackMismatch=false;await f.owner.ensureLsProfile(game);noCommands(f);});
 await check('OFF refuses unknown schema before considering an app close or a write',async()=>{const bad=xml.replace('<Settings>','<Settings version="unrecognized">'),f=fixture({xml:bad,running:true});await assert.rejects(f.owner.stopLosslessScaling('D:/Games/a.exe'),/版本/);preserved(f,bad,undefined);});
 await check('nonliteral managed Path is unknown identity and cannot create a second game profile',async()=>{const bad=xml.replace('<Path>','<Path kind="future">'),f=fixture({xml:bad});await assert.rejects(f.owner.ensureLsProfile('D:/Games/a.exe'));preserved(f,bad,undefined);});
 configRunning=false;
}
await check('action power: actual IPC/API preserves the original scope and 13-second timeout',async()=>{
 const t=realTransport(),waiting=t.api.losslessRuntime.ensureScaling(realRequest,realControlPower).catch(e=>e);assert.equal(t.posted[0].cmd,'lossless.ensureScaling');assert.deepEqual(structuredClone(t.posted[0].args),{...realRequest,...realControlPower});assert.equal([...t.timers.values()][0].ms,13000);t.fire(12999);assert.equal(t.timers.size,1);t.fire(13000);const error=await waiting;assert.equal(error.code,'IPC_TIMEOUT');assert.equal(error.command,'lossless.ensureScaling');
 const f=fixture();f.hooks.injectedErrorOnce=error;const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);assert.equal(result.confirmed,true);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,1);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,2);
});
await check('actual returned native timeout text is a receipt and cannot authorize killing',async()=>{
 const t=realTransport(),waiting=t.api.losslessRuntime.ensureScaling(realRequest,realControlPower).catch(e=>e);t.reply({error:'provider timed out: lossless.ensureScaling'});const error=await waiting;assert.ok(error instanceof t.ipc.IpcRemoteError);assert.equal(error.code,undefined);assert.equal(t.timers.size,0);
 const f=fixture();f.hooks.injectedErrorOnce=error;const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);assert.equal(result.confirmed,false);assert.equal(result.pending,false);assert.equal(f.running(),true);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,0);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);
});
await check('an unrelated IPC timeout cannot authorize the LS scaling watchdog',async()=>{
 const f=fixture();f.hooks.injectedErrorOnce=Object.assign(new Error('IPC command timed out: lossless.getState'),{code:'IPC_TIMEOUT',command:'lossless.getState'});const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);assert.equal(result.confirmed,false);assert.equal(f.running(),true);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,0);
});
await check('action power: actual reset API supplies the original scope and explicit timeout trigger',async()=>{
 const t=realTransport(),request={exe,pid:71,processCreated:'123',retryAttempt:0},waiting=t.api.losslessRuntime.resetFailed(request,realControlPower);assert.deepEqual(structuredClone(t.posted[0].args),{...request,trigger:'scaling-ipc-timeout',...realControlPower});assert.equal(t.posted[0].cmd,'lossless.resetFailed');t.reply({result:{failureResetRequested:true,failureResetClosed:true}});assert.equal((await waiting).failureResetClosed,true);assert.equal(t.timers.size,0);
});

await check('baseline locked-file failure reproduced inside the exact unguarded original import body',async()=>{const f=fixture({running:true});await assert.rejects(f.owner.unsafeImportForRegression('D:\\Games\\c.exe'),/SHARING_VIOLATION/);assert.equal(f.files.get(file),xml);});
await check('fixed original import closes LS before fresh read/write and restores its app once',async()=>{const f=fixture({running:true});await f.owner.ensureLsProfile('D:\\Games\\c.exe');assert.equal(f.running(),true);assert.equal(f.events.filter(e=>e==='normal-close').length,1);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);assert.ok(f.events.indexOf('normal-close')<f.events.indexOf('write:'+file));const parsed=profiles.parseLsProfiles(f.files.get(file));assert.deepEqual(Array.from(parsed,p=>p.title),['A','B','c.exe']);assert.match(f.files.get(file),/<Unknown>retained<\/Unknown>/);});
await check('LS final in-memory save is read after normal close, not overwritten by the earlier snapshot',async()=>{const newer=xml.replace('retained','latest-live-save'),f=fixture({running:true,liveXml:newer});await f.owner.ensureLsProfile('D:\\Games\\c.exe');assert.match(f.files.get(file),/latest-live-save/);assert.equal(f.files.get(file+'.ymccbak'),newer);});
await check('closed LS import keeps it closed and does not launch an unrelated scaling session',async()=>{const f=fixture();await f.owner.ensureLsProfile('D:\\Games\\c.exe');assert.equal(f.running(),false);assert.equal(f.events.filter(e=>e==='normal-close'||e.startsWith('launch:')).length,0);});
await check('refused normal closure does not force-kill LS or touch either original file',async()=>{const f=fixture({running:true,closeDenied:true});await assert.rejects(f.owner.ensureLsProfile('D:\\Games\\c.exe'),/close to tray/);assert.equal(f.files.get(file),xml);assert.equal(f.files.has(file+'.ymccbak'),false);assert.equal(f.running(),true);});
await check('backup failure preserves main and restores the original LS app',async()=>{const f=fixture({running:true});f.hooks.backupDenied=true;await assert.rejects(f.owner.ensureLsProfile('D:\\Games\\c.exe'),/backup denied/);assert.equal(f.files.get(file),xml);assert.equal(f.running(),true);});
await check('a source change after backup is rejected before original-file replacement',async()=>{const f=fixture({running:true});f.hooks.sourceChange=true;await assert.rejects(f.owner.ensureLsProfile('D:\\Games\\c.exe'),/配置已变化/);assert.match(f.files.get(file),/external-update/);assert.ok(!f.events.includes('write:'+file));assert.equal(f.running(),true);});
await check('malformed XML fails before closing the live LS process or replacing its backup',async()=>{const f=fixture({running:true,xml:'<broken>'});f.files.set(file+'.ymccbak','known-good');await assert.rejects(f.owner.ensureLsProfile('D:\\Games\\c.exe'),/格式/);assert.deepEqual(f.events.filter(e=>e!=='runtime-detect'&&e!=='status-readonly'),[]);assert.equal(f.files.get(file+'.ymccbak'),'known-good');assert.equal(f.running(),true);});
await check('AutoScale true does not mean actual running/scaling when LS is closed',async()=>{const f=fixture();const state=await f.owner.getLosslessGameState('D:\\Games\\a.exe');assert.equal(state.profile.enabled,true);assert.equal(state.enabled,false);assert.equal(state.running,false);assert.deepEqual(f.events.filter(e=>e!=='runtime-detect'&&e!=='status-readonly'),[]);});
await check('Lossless profile reads reuse only the current validated parse',async()=>{
 const parsed=[];const f=fixture({onProfileParse:text=>parsed.push(text)}),target='D:\\Games\\a.exe';
 assert.equal(await f.owner.hasLsProfile(target),true);assert.deepEqual(parsed,[xml]);
 assert.equal((await f.owner.getLosslessGameState(target)).profile.enabled,true);assert.deepEqual(parsed,[xml,xml]);
 const changed=xml.replace(/<Path>[^<]*a\.exe<\/Path>/i,'<Path>D:\\Games\\new.exe</Path>');
 assert.notEqual(changed,xml);f.files.set(file,changed);
 assert.equal(await f.owner.hasLsProfile(target),false);assert.deepEqual(parsed,[xml,xml,changed]);
 f.files.set(file,changed.replace('<Settings>','<Settings Version="999">'));
 assert.equal(await f.owner.hasLsProfile('D:\\Games\\new.exe'),false);
 assert.deepEqual(parsed,[xml,xml,changed]);
});
await check('readonly actual LS active-profile receipt and stop-button identify this EXE only',async()=>{const f=fixture({running:true});f.observe('A','取消缩放');assert.equal((await f.owner.getLosslessGameState('D:\\Games\\a.exe')).enabled,true);assert.equal((await f.owner.getLosslessGameState('D:\\Games\\b.exe')).enabled,false);assert.ok(f.events.every(e=>e==='status-readonly'||e==='runtime-detect'));});
await check('unreadable actual status is unknown and never fabricated as hardware off/on',async()=>{const f=fixture({running:true});f.hooks.observeUnknown=true;assert.equal((await f.owner.getLosslessGameState('D:\\Games\\a.exe')).enabled,null);});
await check('original on quietly starts with fixed native arguments and no profile reset',async()=>{const f=fixture();const result=await f.owner.oneClickFrameGen('D:\\Games\\a.exe');assert.equal(result.alreadyHadProfile,true);assert.equal(f.files.get(file),xml);assert.equal(f.events.filter(e=>e.startsWith('launch:'))[0],'launch:'+JSON.stringify(['-StartMinimized']));});
await check('shared original on confirms its read-only receipt after one launch, without replay or XML writes',async()=>{const f=fixture();const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);assert.equal(result.confirmed,true);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);assert.equal(f.files.get(file),xml);assert.ok(f.events.includes('status-readonly'));assert.equal(result.runtimeConfirmed,true);});
await check('original launch refusal is visible rather than a false success',async()=>{const f=fixture();f.hooks.startDenied=true;await assert.rejects(f.owner.oneClickFrameGen('D:\\Games\\a.exe'),/启动请求失败/);});
await check('off closes selected EXE session and disables only its AutoScale after process exit',async()=>{const f=fixture({running:true});f.observe('A','取消缩放');const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);assert.equal(result.confirmed,true);assert.equal(f.running(),false);assert.equal(profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),'D:\\Games\\a.exe').enabled,false);assert.equal(profiles.parseLsProfiles(f.files.get(file)).length,2);assert.equal(profiles.parseLsProfiles(f.files.get(file))[1].title,'B');assert.ok(f.events.indexOf('normal-close')<f.events.indexOf('write:'+file));assert.equal(f.files.get(file+'.ymccbak'),xml);});
await check('original off refuses another EXE session and keeps LS running',async()=>{const f=fixture({running:true});f.observe('B','取消缩放');await assert.rejects(f.owner.stopLosslessScaling('D:\\Games\\a.exe'),/另一 EXE/);assert.equal(f.running(),true);assert.ok(!f.events.includes('normal-close'));});
await check('existing generated EXE list is required; missing match never creates a sidebar preset',async()=>{const f=fixture();const state=await f.owner.getLosslessGameState('D:\\Games\\missing.exe');assert.equal(state.profile,null);assert.equal(state.controlAvailable,true);assert.equal(f.files.get(file),xml);assert.deepEqual(f.events.filter(e=>e!=='runtime-detect'&&e!=='status-readonly'),[]);});
await check('Xbox UIA failure keeps explicit controls usable without falsely confirming scaling',async()=>{
 const f=fixture();f.hooks.observeUnknown=true;
 const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 assert.equal(result.confirmed,false);assert.equal(result.runtimeConfirmed,null);assert.match(result.notice,/待确认/);
 const state=await f.owner.getLosslessGameState('D:\\Games\\a.exe');assert.equal(state.enabled,null);assert.equal(state.configuredEnabled,true);assert.equal(state.controlAvailable,true);assert.equal(state.running,true);
 assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);
 const stopped=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);assert.equal(stopped.confirmed,true);assert.equal(f.running(),false);
 assert.equal(profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),'D:\\Games\\a.exe').enabled,false);
});
await check('unreadable unowned session cannot close another game or delete configuration',async()=>{
 const f=fixture({running:true});f.hooks.observeUnknown=true;
 await assert.rejects(f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false),/不可读|未确认/);
 assert.equal(f.running(),true);assert.equal(f.files.get(file),xml);assert.ok(!f.events.includes('normal-close'));
});
await check('recorded LS launch ownership is invalid after process birth changes',async()=>{
 const f=fixture();f.hooks.observeUnknown=true;await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 f.hooks.replaceProcess=true;await assert.rejects(f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false),/不可读|未确认/);
 assert.equal(f.files.get(file),xml);assert.ok(!f.events.includes('normal-close'));
});
await check('off still closes its owned session after external profile removal without inventing other-session runtime proof',async()=>{
 const f=fixture();f.hooks.observeUnknown=true;await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 const old=profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),'D:\\Games\\a.exe');f.files.set(file,f.files.get(file).slice(0,old.start)+f.files.get(file).slice(old.end));
 const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);assert.equal(result.confirmed,true);assert.equal(result.runtimeConfirmed,false);assert.equal(f.running(),false);
 const other=fixture({running:true,xml:f.files.get(file)});const off=await other.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);assert.equal(off.confirmed,true);assert.equal(off.runtimeConfirmed,null);assert.equal(other.running(),true);assert.ok(!other.events.includes('normal-close'));
});
await check('off with LS already closed disables current profile without launching',async()=>{
 const f=fixture();const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);
 assert.equal(result.confirmed,true);assert.equal(result.runtimeConfirmed,false);assert.equal(f.running(),false);
 assert.equal(profiles.parseLsProfiles(f.files.get(file))[1].title,'B');assert.ok(!f.events.some(e=>e.startsWith('launch:')));
 const before=f.events.length;await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);assert.equal(f.events.filter(e=>e.startsWith('launch:')||e==='normal-close').length,0);
});
await check('off failed normal close preserves profile and backup without force termination',async()=>{
 const f=fixture({running:true,closeDenied:true});f.observe('A','取消缩放');
 await assert.rejects(f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false),/close to tray/);
 assert.equal(f.files.get(file),xml);assert.ok(!f.files.has(file+'.ymccbak'));assert.equal(f.running(),true);
});
await check('off accepts signaled exit despite a retained process identity',async()=>{
 const f=fixture({running:true});f.hooks.retainedIdentity=true;f.observe('A','取消缩放');
 const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);
 assert.equal(result.confirmed,true);assert.equal(result.runtimeConfirmed,false);
 assert.equal(f.events.filter(e=>e==='normal-close').length,1);
 assert.equal(profiles.parseLsProfiles(f.files.get(file))[0].enabled,false);
});
await check('off reads final LS save before disabling only selected block',async()=>{
 const newer=xml.replace('retained','latest-final-save'),f=fixture({running:true,liveXml:newer});f.observe('A','取消缩放');
 await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);
 assert.match(f.files.get(file),/latest-final-save/);assert.equal(f.files.get(file+'.ymccbak'),newer);assert.equal(profiles.parseLsProfiles(f.files.get(file))[1].title,'B');
});
await check('off backup failure or concurrent external update cannot overwrite current XML',async()=>{
 for(const kind of ['backupDenied','sourceChange']){
  const f=fixture({running:true});f.observe('A','取消缩放');f.hooks[kind]=true;
  await assert.rejects(f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false));
  assert.equal(profiles.parseLsProfiles(f.files.get(file)).length,2);assert.equal(f.running(),false);
 }
});
await check('on reenables only AutoScale while retaining custom scaling fields',async()=>{
 const custom=xml.replace('<AutoScale>true</AutoScale>','<AutoScale>false</AutoScale>').replace('<FrameGeneration>LSFG3</FrameGeneration>','<FrameGeneration>LSFG4-custom</FrameGeneration>'),f=fixture({xml:custom});
 await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 const list=profiles.parseLsProfiles(f.files.get(file));assert.equal(list[0].enabled,true);assert.match(list[0].block,/LSFG4-custom/);assert.equal(list.length,2);
});
await check('LS enable and disable never register a return-game focus target',async()=>{
 const f=fixture(),target={pid:110,processCreated:'4567',path:'D:\\Games\\a.exe'};
 await f.owner.setLosslessScalingEnabled(target.path,true,()=>{},target);
 await f.owner.setLosslessScalingEnabled(target.path,false,()=>{},target);
 const calls=f.events.filter(e=>e.startsWith('focus-target:')).map(e=>JSON.parse(e.slice('focus-target:'.length)));
 assert.deepEqual(calls,[]);
});
await check('warm ON reuses the exact instance without a shell launch or focus target',async()=>{
 const f=fixture({running:true});await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,0);assert.ok(f.events.includes('reuse'));
 assert.ok(!f.events.some(e=>e.startsWith('focus-target:')));
});
await check('AutoScale active Profile is authoritative even while the selected row is another game',async()=>{
 const f=fixture({running:true,selectedTitle:'B'});f.observe('A','无缩放');
 assert.equal((await f.owner.getLosslessGameState('D:\\Games\\a.exe')).enabled,true);
 await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);
 assert.equal(f.running(),false);assert.equal(profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),'D:\\Games\\a.exe').enabled,false);
 assert.ok(!f.events.some(e=>e.startsWith('launch:')||e.startsWith('focus-target:')));
});
await check('missing active Profile receipt is unknown, never proof that the selected game is active',async()=>{
 const f=fixture({running:true});f.observe('B','无缩放');f.hooks.statusMissing=true;
 assert.equal((await f.owner.getLosslessGameState('D:\\Games\\a.exe')).enabled,null);
 await assert.rejects(f.owner.stopLosslessScaling('D:\\Games\\a.exe'),/不可读|未确认/);
 assert.ok(!f.events.includes('normal-close'));assert.equal(f.files.get(file),xml);
});
await check('refused OFF never sends an ON or focus request on status refresh',async()=>{
 const f=fixture({running:true,closeDenied:true});f.observe('A','无缩放');
 await assert.rejects(f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false),/close to tray/);
 for(let i=0;i<3;i++)assert.equal((await f.owner.getLosslessGameState('D:\\Games\\a.exe')).configuredEnabled,true);
 assert.ok(!f.events.some(e=>e.startsWith('launch:')||e.startsWith('focus-target:')));
 assert.equal(f.events.filter(e=>e==='normal-close').length,1);
});
await check('same-name matching is case-insensitive, exact-path first, and ambiguous duplicates fail closed',()=>{const list=profiles.parseLsProfiles(xml);assert.equal(profiles.matchLsProfile(list,'d:/games/A.EXE').title,'A');assert.equal(profiles.matchLsProfile(list,'Q:/Moved/a.exe').title,'A');const duplicate=profiles.parseLsProfiles(xml.replace('</GameProfiles>',profile('A2','Q:\\Other\\a.exe')+'</GameProfiles>'));assert.equal(profiles.matchLsProfile(duplicate,'D:/Games/a.exe').title,'A');assert.throws(()=>profiles.matchLsProfile(duplicate,'Z:/Other/a.exe'),/同名 EXE/);});
await check(mirrorOwnerCase,async()=>{
 const game={pid:101,processCreated:'native-created',path:'D:\\Games\\a.exe'};let current=game,calls=0,released=0;
 const key={gameMirrorIdentity:g=>g?JSON.stringify(g):''},shared={getLosslessGameState:async()=>({xml,profile:{path:game.path},enabled:false,configuredEnabled:true,controlAvailable:true,running:false}),setLosslessScalingEnabled:async(p,on,checkpoint)=>{checkpoint();assert.equal(p,game.path);assert.equal(on,true);assert.equal(checkpoint.yOptions.frame,'LSFG4');calls++;return {confirmed:true,notice:'original-owner'};},onLosslessScalingChanged:()=>()=>{}};
 const power={known:true,generation:1,phase:'ready',hardwareWritesAllowed:true,
  suspendSerial:0,observedNotificationSequence:1,publicationRevision:1};
 const authority=load(fs.readFileSync(path.join(root,'src/bridge/powerLifecycleState.ts'),'utf8'),{'./ipc':{}});
 const gameActionPermit=authority.captureSharedPowerPublicationPermit(()=>power);
 assert.ok(gameActionPermit);
 const adapter=load(fs.readFileSync(path.join(root,'src/bridge/losslessScaling.ts'),'utf8'),{'../components/yLosslessOptions':{ySettings:path=>path===game.path?{frame:'LSFG4'}:undefined},'./deckyLosslessState':{waitForDeckyLosslessAction:async(run,checkpoint)=>({pending:false,result:await run(checkpoint)}),deckyLosslessText:value=>value},'./api':{powerLifecycle:{get:async()=>({...power})}},'./quickapp':shared,'./gamePolicyTarget':{getPolicyGame:()=>current},'./deckyGameActions':key,'./quickActionLock':{tryAcquireQuickAction:()=>()=>released++}});
 const context={gameIdentity:JSON.stringify(game),gameAdmission:{lossless:xml},generation:1,gameActionPermit,checkpoint:()=>{}};assert.equal((await adapter.setLosslessFromMirror({field:'losslessScaling',value:'on'},context)).applied,true);assert.equal(calls,1);assert.equal(released,1);
 current={...game,pid:102};await assert.rejects(adapter.setLosslessFromMirror({field:'losslessScaling',value:'on'},context),/UNCONFIRMED/);assert.equal(calls,1);
 const thin=fs.readFileSync(path.join(root,'src/bridge/losslessScaling.ts'),'utf8');for(const token of ['shell.run','shell.execute','writeTextFile','AutoScale>','UIAutomationClient','InvokePattern'])assert.ok(!thin.includes(token),token);
 for(const p of ['src/components/GameQuickActions.vue','src/views/QuickAppView.vue'])assert.ok(fs.readFileSync(path.join(root,p),'utf8').includes('setLosslessScalingEnabled'));
});
await check('native activation receives the exact current YMCC game PID and birth, without focus calls',async()=>{
 for(const target of [{pid:110,processCreated:'4567',path:'D:\\Games\\a.exe'},{pid:220,processCreated:'8901',path:'D:\\Games\\b.exe'}]){
  const f=fixture();await f.owner.setLosslessScalingEnabled(target.path,true,()=>{},target);
  assert.deepEqual(f.events.filter(e=>e.startsWith('game-target:')).map(e=>JSON.parse(e.slice('game-target:'.length))),[target]);
  assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);assert.ok(!f.events.some(e=>e.startsWith('focus-target:')));
 }
});
await check('supplied path mismatch is rejected; absent PID is an optional path-only activation',async()=>{
 const mismatch=fixture();const result=await mismatch.owner.oneClickFrameGen('D:\\Games\\a.exe',()=>{},{pid:110,processCreated:'4567',path:'D:\\Games\\b.exe'});
 assert.equal(result.activation.reason,'game-identity-unavailable');assert.ok(!mismatch.events.includes('native-ensure-scaling'));
 const missing=fixture();missing.hooks.gameMissing=true;const pathOnly=await missing.owner.oneClickFrameGen('D:\\Games\\a.exe');assert.equal(pathOnly.activation.ok,true);assert.ok(missing.events.includes('native-ensure-scaling'));assert.deepEqual(missing.events.filter(e=>e.startsWith('game-target:')).map(e=>JSON.parse(e.slice('game-target:'.length))),[{path:'D:\\Games\\a.exe'}]);
});
await check('busy native activation and foreground mismatch do not replay launch or trigger focus',async()=>{
 for(const reason of ['scaling-busy','target-not-foreground']){const f=fixture();f.hooks.activationReason=reason;const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);assert.equal(result.runtimeConfirmed,false);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);assert.ok(!f.events.some(e=>e.startsWith('focus-target:')));}
});
await check('two YMCC consumers share one discovery and status receipt; external manual changes invalidate without commands',async()=>{
 const f=fixture({running:true});f.observe('A','取消缩放');const [y,decky]=await Promise.all([f.owner.getLosslessGameState('D:\\Games\\a.exe'),f.owner.getLosslessGameState('D:\\Games\\a.exe')]);
 assert.equal(y.enabled,true);assert.equal(decky.enabled,true);assert.equal(f.events.filter(e=>e==='runtime-detect').length,1);
 for(let i=0;i<100;i++)await f.owner.getLosslessGameState('D:\\Games\\a.exe');assert.equal(f.events.filter(e=>e==='runtime-detect').length,1);
 f.observe('A','缩放');assert.equal((await f.owner.getLosslessGameState('D:\\Games\\a.exe')).enabled,false);
 assert.ok(!f.events.some(e=>e.startsWith('launch:')||e==='native-ensure-scaling'||e==='normal-close'));
});
await check('external startup from another directory is reused; unknown discovery never launches a second instance',async()=>{
 const f=fixture({running:true});f.hooks.runtimePath='E:\\Portable\\LosslessScaling.exe';
 assert.equal((await f.owner.resolveLs()).exe,f.hooks.runtimePath);await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 assert.ok(!f.events.some(e=>e.startsWith('launch:')));assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);
 const conflict=fixture();conflict.hooks.runtimeUnknown=true;await assert.rejects(conflict.owner.oneClickFrameGen('D:\\Games\\a.exe'),/实例未确认/);assert.ok(!conflict.events.some(e=>e.startsWith('launch:')));
});
await check('shared cache rejects late reads and older event receipts without inventing OFF',async()=>{
 const f=fixture();let release,calls=0;const pending=new Promise(resolve=>release=resolve);const state=new f.runtime.LosslessStateOwner(()=>{calls++;return pending;});
 const old=state.read(),peer=state.read();const fresh={known:true,running:true,readable:true,pid:81,processCreated:'890',path:exe,button:'取消缩放',status:'actual',reason:'',configRevision:0,observedAt:200};
 state.accept(fresh);state.accept({...fresh,pid:71,observedAt:100});release({...fresh,running:false,observedAt:50});
 assert.equal((await old).pid,81);assert.equal((await peer).pid,81);assert.equal(calls,1);
});
const flushActions=async()=>{for(let i=0;i<160;i++)await Promise.resolve();};
const actionTarget='D:\\Games\\a.exe';
const actionCalls=f=>f.events.filter(event=>event==='native-ensure-scaling').length;
const observeAction=task=>{const observed={done:false,ok:false,error:''};void task.then(()=>{observed.done=true;observed.ok=true;},error=>{observed.done=true;observed.error=String(error);});return observed;};
await check('action power: a new Lossless document request waits for shared Ready',async()=>{
 let pathReads=0;
 const f=fixture({localAppDataReply:value=>{++pathReads;return value;}});
 f.authority.publish({hardwareWritesAllowed:false});
 await assert.rejects(f.owner.getLosslessGameState(actionTarget),/电源状态已变化/);
 assert.equal(pathReads,0);
 f.authority.publish({hardwareWritesAllowed:true});
 assert.equal((await f.owner.getLosslessGameState(actionTarget)).profile.title,'A');
 assert.equal(pathReads,1);
});
await check('action power: a retired Lossless path reply cannot start reading Settings.xml',async()=>{
 const held=Promise.withResolvers(),release=Promise.withResolvers();
 let reads=0;
 const f=fixture({localAppDataReply:async value=>{held.resolve();await release.promise;return value;},
  readText:(_path,value)=>{++reads;return value;}});
 const old=f.owner.getLosslessGameState(actionTarget);
 const oldResult=observeAction(old);
 try{
  await held.promise;
  f.authority.publish({hardwareWritesAllowed:false});
  await flushActions();
  assert.equal(oldResult.done&&!oldResult.ok,true);
 }finally{release.resolve();await Promise.allSettled([old]);await flushActions();}
 assert.equal(reads,0,'retired path reply sent a Settings.xml read');
 f.authority.publish({hardwareWritesAllowed:true});
 assert.equal((await f.owner.getLosslessGameState(actionTarget)).profile.title,'A');
 assert.equal(reads,1);
});
await check('action power: a new notification bypasses a held Lossless document read',async()=>{
 let release,reads=0;
 const f=fixture({readText:(_path,value)=>++reads===1?new Promise(resolve=>release=()=>resolve(value)):value});
 const read=()=>f.owner.getLosslessGameState(actionTarget);
 const old=read(),before=observeAction(old);await flushActions();assert.equal(typeof release,'function');
 let duplicate,next,after;
 try{
  const prior=f.authority.power.getSharedPowerLifecycle();
  f.authority.publish({publicationRevision:prior.publicationRevision+1},true);
  duplicate=read();observeAction(duplicate);await flushActions();
  assert.equal(reads,1,'publication revision alone should reuse the current document read');
  f.authority.publish({publicationRevision:prior.publicationRevision+2,observedNotificationSequence:prior.observedNotificationSequence+1},true);
  next=read();after=observeAction(next);await flushActions();
  assert.equal(after.done&&after.ok,true,'fresh document must return before the old file reply');
  assert.equal(reads,2);
  assert.equal(before.done&&!before.ok,true,'retired scope must release the first reader before the old file reply');
 }finally{release();await Promise.allSettled([old,duplicate,next]);}
 assert.equal(before.done&&!before.ok,true,'late old document cannot be published');
 assert.equal((await read()).profile.title,'A');assert.equal(reads,2,'late old completion must not evict the new document');
 assert.equal(actionCalls(f),0,'readback cannot submit a control');
});
await check('action power: a retired launch preflight cannot read Settings.xml after the exists reply',async()=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 let reads=0,hold=true;
 const f=fixture({exists:async (path,exists)=>{
   if(path===file&&hold){hold=false;entered.resolve();await release.promise;}
   return exists;
  },readText:(_path,value)=>{++reads;return value;}});
 const old=f.owner.setLosslessScalingEnabled(actionTarget,true);
 const observed=observeAction(old);
 try{
  await flushActions();
  assert.equal(hold,false);
  await entered.promise;
  f.authority.publish({suspendSerial:2});
  await flushActions();
  assert.equal(observed.done&&!observed.ok,true);
 }finally{release.resolve();await Promise.allSettled([old]);await flushActions();}
 assert.equal(reads,0);
 assert.equal(actionCalls(f),0);
 await f.owner.setLosslessScalingEnabled(actionTarget,true);
 assert.equal(actionCalls(f),1);
});
await check('action power: a merged wake retires an old read before a new click',async()=>{
 let release,reads=0;
 const f=fixture({readText:(_path,value)=>++reads===1?new Promise(resolve=>release=()=>resolve(value)):value});
 const on=()=>f.owner.setLosslessScalingEnabled(actionTarget,true);
 const old=on(),before=observeAction(old);await flushActions();assert.equal(typeof release,'function');assert.equal(actionCalls(f),0);
 f.authority.publish({suspendSerial:2});
 assert.equal(f.authority.power.getSharedPowerLifecycle().suspendSerial,2);
 const next=on(),after=observeAction(next);await flushActions();
 const checkpoint={distinct:next!==old,oldSettled:before.done&&!before.ok,completed:after.done&&after.ok,controls:actionCalls(f)};
 release();await Promise.allSettled([old,next]);
 assert.deepEqual(checkpoint,{distinct:true,oldSettled:true,completed:true,controls:1});
 assert.equal(actionCalls(f),1,'late read must not submit another control');
});
await check('action power: a new scope bypasses an unreturned settings path read',async()=>{
 let release,reads=0;
 const f=fixture({localAppDataReply:reply=>++reads===1?new Promise(resolve=>release=()=>resolve('Q:\\Retired')):reply});
 const on=()=>f.owner.setLosslessScalingEnabled(actionTarget,true);
 const old=on(),before=observeAction(old);await flushActions();assert.equal(typeof release,'function');
 f.authority.publish({suspendSerial:2});
 const next=on(),after=observeAction(next);await flushActions();
 const state={oldRetired:before.done&&!before.ok,nextCompleted:after.done&&after.ok,controls:actionCalls(f),reads};
 release();await Promise.allSettled([old,next]);
 assert.deepEqual(state,{oldRetired:true,nextCompleted:true,controls:1,reads:2});
 assert.equal(await f.owner.getLsSettingsPath(),file,'late path must not replace the current cache');
 assert.equal(reads,2,'confirmed path remains cached');
 assert.equal(actionCalls(f),1,'late read cannot replay the retired click');
});
for(const submitted of [false,true])await check(`action power: same-scope readmission ${submitted?'settles a submitted control':'retires a held read'}`,async()=>{
 let release,restore;
 const f=fixture(submitted?{}:{readText:(_path,value)=>!release?new Promise(resolve=>release=()=>resolve(value)):value});
 const off=f.authority.power.onSharedPowerLifecycle(state=>{
  if(restore&&state.hardwareWritesAllowed===false){const next=restore;restore=null;f.authority.publish(next,true);}
 });
 try{
  if(submitted)f.hooks.activationGate=new Promise(resolve=>release=resolve);
  const click=()=>f.owner.setLosslessScalingEnabled(actionTarget,true);
  const old=click(),before=observeAction(old);await flushActions();
  assert.equal(typeof release,'function');assert.equal(actionCalls(f),submitted?1:0);
  const prior=f.authority.power.getSharedPowerLifecycle();
  restore={hardwareWritesAllowed:true,publicationRevision:prior.publicationRevision+2};
  f.authority.publish({hardwareWritesAllowed:false,publicationRevision:prior.publicationRevision+1},true);
  const current=f.authority.power.getSharedPowerLifecycle();
  assert.equal(current.admissionRevision,prior.admissionRevision+1);
  assert.deepEqual([current.generation,current.suspendSerial,current.observedNotificationSequence],[prior.generation,prior.suspendSerial,prior.observedNotificationSequence]);
  const next=click(),after=observeAction(next);await flushActions();
  const checkpoint={distinct:next!==old,oldSettled:before.done,nextSettled:after.done,controls:actionCalls(f)};
  release();const [first,second]=await Promise.allSettled([old,next]);
  assert.deepEqual(checkpoint,{distinct:true,oldSettled:!submitted,nextSettled:!submitted,controls:1});
  assert.equal(first.status,'rejected');assert.equal(second.status,'fulfilled');assert.equal(actionCalls(f),submitted?2:1);
 }finally{release?.();off();}
});
await check('action power: caller permit cannot borrow a Ready publication after preflight',async()=>{
 const f=fixture(),power=f.authority.power;
 const permit=power.captureSharedPowerPublicationPermit();assert.ok(permit?.current());
 f.authority.publish({publicationRevision:permit.wire.powerPublicationRevision+1},true);
 assert.equal(permit.current(),false);
 const checkpoint=Object.assign(()=>{},{permit});
 await assert.rejects(f.owner.setLosslessScalingEnabled(actionTarget,true,checkpoint),/电源状态/);
 await assert.rejects(f.owner.setLosslessScalingEnabled(actionTarget,false,checkpoint),/电源状态/);
 await assert.rejects(f.owner.removeLosslessGameProfile(actionTarget,checkpoint),/电源状态/);
 assert.equal(actionCalls(f),0);
 await f.owner.setLosslessScalingEnabled(actionTarget,true);
 assert.equal(actionCalls(f),1);
});
function pageHandler(file,name){
 const ts=require('typescript'),descriptor=require('vue/compiler-sfc').parse(fs.readFileSync(path.join(root,file),'utf8')).descriptor;
 const ast=ts.createSourceFile('page.ts',descriptor.scriptSetup.content,ts.ScriptTarget.Latest,true);
 const handler=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
 assert.ok(handler,name);return handler.getText(ast);
}
await check('action power: QuickApp ignores a late success or failure after page or publication retirement',async()=>{
 for(const retired of ['page','publication','none'])for(const ok of [true,false]){
  let active=true,valid=true,released=0,calls=0;const busy={value:false},statusMsg={value:''},errMsg={value:''};
  let finish;const held=new Promise(resolve=>finish=resolve),permit={current:()=>valid};
  const page=vm.runInNewContext(transformSync(pageHandler('src/views/QuickAppView.vue','onLaunchLs')+'\nonLaunchLs;', {loader:'ts'}).code, {
   get quickPageActive(){return active;},quickPageEpoch:1,captureSharedPowerPublicationPermit:()=>permit,
   tryAcquireQuickAction:()=>()=>released++,busy,statusMsg,errMsg,game:{value:{path:actionTarget}},isCurrentGameTarget:()=>true,
   setLosslessScalingEnabled:async(_path,_enabled,check)=>{assert.equal(check.permit,permit);calls++;await held;if(!ok)throw Error('receipt failed');return {notice:'confirmed'};}
  });
  const pending=page();assert.equal(calls,1);assert.equal(released,0);
  if(retired==='page')active=false;if(retired==='publication')valid=false;
  finish();await pending;assert.equal(released,1);assert.equal(busy.value,false);
  assert.equal(statusMsg.value,retired==='none'&&ok?'confirmed':'');
  assert.equal(errMsg.value,retired==='none'&&!ok?'插帧失败：receipt failed':'');
 }
});
await check('action power: old Y-panel target preflight cannot enter the original action owner',async()=>{
 let valid=true,released=0,calls=0,finish,refreshes=0;
 const held=new Promise(resolve=>finish=resolve),permit={current:()=>valid},busy={value:false};
 const run=load(pageHandler('src/components/GameQuickActions.vue','runLosslessScaling')+'\nmodule.exports=runLosslessScaling;',{}, {
  props:{open:true},disposed:false,targetEpoch:1,taskViewSessionEpoch:1,busy,getSettingsGeneration:()=>1,
  disabledForAction:{value:false},targetGame:{value:{path:actionTarget}},losslessReading:{value:false},losslessState:{value:{controlAvailable:true,profile:{}}},
  tryAcquireQuickAction:()=>()=>released++,status:()=>{},ensureTarget:()=>held,assertActionTarget:()=>{},isActionTargetCurrent:()=>true,
  setLosslessScalingEnabled:()=>calls++,removeLosslessGameProfile:()=>calls++,refreshLosslessState:()=>refreshes++
 });
 const pending=run('on',null,permit);assert.equal(busy.value,true);valid=false;
 finish({path:actionTarget});await pending;assert.equal(calls,0);assert.equal(released,1);assert.equal(busy.value,false);assert.equal(refreshes,0);
});
await check('action power: publication revision retires an old click before admitting a new one',async()=>{
 let release,reads=0;
 const f=fixture({readText:(_path,value)=>++reads===1?new Promise(resolve=>release=()=>resolve(value)):value});
 const on=()=>f.owner.setLosslessScalingEnabled(actionTarget,true);
 const old=on(),before=observeAction(old);await flushActions();assert.equal(typeof release,'function');
 f.authority.publish({publicationRevision:2},true);
 assert.equal(f.authority.power.getSharedPowerLifecycle().publicationRevision,2);
 const next=on();assert.notEqual(next,old);
 try{
  await flushActions();assert.equal(before.done&&!before.ok,true);
  await next;assert.equal(actionCalls(f),1);
  assert.ok(f.controlWires.length&&f.controlWires.every(x=>x.wire.powerPublicationRevision===2));
 }finally{release();await Promise.allSettled([old,next]);}
 assert.equal(actionCalls(f),1);
});
await check('action power: submitted control retains ownership through its real reply',async()=>{
 const f=fixture();let release;f.hooks.activationGate=new Promise(resolve=>release=resolve);
 const on=()=>f.owner.setLosslessScalingEnabled(actionTarget,true);
 const old=on(),before=observeAction(old);await flushActions();assert.equal(actionCalls(f),1);
 f.authority.publish({suspendSerial:2});
 const next=on();await flushActions();
 const checkpoint={distinct:next!==old,oldSettled:before.done,controls:actionCalls(f)};
 release();const [first,second]=await Promise.allSettled([old,next]);
 assert.deepEqual(checkpoint,{distinct:true,oldSettled:false,controls:1});
 assert.equal(first.status,'rejected');assert.equal(second.status,'fulfilled');assert.equal(actionCalls(f),2);
});
await check('action power: an old scaling timeout cannot reset under a newer publication',async()=>{
 const f=fixture();let expire;
 f.hooks.activationGate=new Promise((_,reject)=>expire=reject);
 const old=f.owner.setLosslessScalingEnabled(actionTarget,true),before=observeAction(old);
 await flushActions();assert.equal(actionCalls(f),1);
 f.authority.publish({publicationRevision:2},true);
 assert.equal(before.done,false,'the submitted control must wait for its own reply');
 expire(Object.assign(Error('scaling IPC timed out'),{code:'IPC_TIMEOUT',command:'lossless.ensureScaling'}));
 await assert.rejects(old);
 assert.equal(f.events.includes('native-timeout-reset'),false);
 f.hooks.activationGate=undefined;
 assert.equal((await f.owner.setLosslessScalingEnabled(actionTarget,true)).confirmed,true);
 assert.deepEqual(f.controlWires.filter(x=>x.name==='ensureScaling').map(x=>x.wire.powerPublicationRevision),[1,2]);
});
await check('action power: a committed settings write is not released early or followed by another old write',async()=>{
 let release;
 const f=fixture({beforeWrite:p=>p.endsWith('.ymccbak')&&!release?new Promise(resolve=>release=resolve):undefined});
 const old=f.owner.setLosslessScalingEnabled(actionTarget,false),before=observeAction(old);
 await flushActions();assert.equal(typeof release,'function');
 f.authority.publish({suspendSerial:2});
 const next=f.owner.setLosslessScalingEnabled(actionTarget,true),after=observeAction(next);await flushActions();
 const checkpoint={oldSettled:before.done,nextSettled:after.done,controls:actionCalls(f)};
 release();const [first,second]=await Promise.allSettled([old,next]);
 assert.deepEqual(checkpoint,{oldSettled:false,nextSettled:false,controls:0});
 assert.equal(first.status,'rejected');assert.equal(second.status,'fulfilled');assert.equal(actionCalls(f),1);
 assert.deepEqual(f.events.filter(e=>e.startsWith('write:')),['write:'+file+'.ymccbak']);
});
await check('action power: a late read after closing LS cannot restart the old process',async()=>{
 let release;
 const f=fixture({running:true,readText:(_path,value)=>f.events.includes('normal-close')&&!release?new Promise(resolve=>release=()=>resolve(value)):value});
 const old=f.owner.setLosslessScalingEnabled('D:\\Games\\missing.exe',true),before=observeAction(old);
 await flushActions();assert.equal(typeof release,'function');assert.equal(f.running(),false);
 f.authority.publish({suspendSerial:2});await flushActions();
 const retired=before.done&&!before.ok;release();await Promise.allSettled([old]);
 assert.equal(retired,true);assert.equal(f.running(),false);
 assert.ok(!f.events.some(e=>e.startsWith('launch:')||e.startsWith('write:')));
});
await check('action power: a lost committed Settings reply cannot lock the next scope',async()=>{
 let held,expire,release,timeout;
 const f=fixture({afterWrite:(p,ms)=>{
  if(!p.endsWith('.ymccbak')||held)return;
  timeout=ms;held=new Promise((resolve,reject)=>{release=resolve;expire=reject;});return held;
 }});
 const old=f.owner.setLosslessScalingEnabled(actionTarget,false),before=observeAction(old);
 let next;
 try{
  await flushActions();assert(held&&f.files.has(file+'.ymccbak'),'first backup must have committed');
  f.authority.publish({suspendSerial:2});
  next=f.owner.setLosslessScalingEnabled(actionTarget,true);const after=observeAction(next);await flushActions();
  assert(!after.done&&actionCalls(f)===0,'cannot overtake the unresolved old writer');
  if(timeout>0)expire(Error('lost local backup reply'));
  await flushActions();
  assert.deepEqual({oldSettled:before.done&&!before.ok,nextSettled:after.done&&after.ok,controls:actionCalls(f)},
   {oldSettled:true,nextSettled:true,controls:1},'settled native backup without IPC reply locked the next Ready');
  assert.deepEqual(f.events.filter(e=>e.startsWith('write:')),['write:'+file+'.ymccbak']);
  assert.deepEqual(f.statuses,[{ticket:1,state:'committed'}]);
 }finally{release?.();await Promise.allSettled([old,next]);}
});
await check('action power: actual Settings IPC times out without accepting the retired reply',async()=>{
 const t=realTransport(),scope=[71,2,5];
 const reservation=t.api.fs.losslessSettingsWriteTicket(scope,2000);
 assert.equal(t.posted.at(-1).cmd,'fs.losslessSettingsWriteTicket');
 assert.deepEqual(Array.from(t.posted.at(-1).args.powerScope),scope);
 t.reply({result:17});assert.equal(await reservation,17);
 const write=t.api.fs.writeTextFileAtomic(file,'<Settings/>',2000,{losslessSettingsWriteTicket:17,powerScope:scope});
 const packet=t.posted.at(-1);assert.equal(packet.cmd,'fs.writeTextFileAtomic');assert.equal(packet.args.losslessSettingsWriteTicket,17);
 const timedOut=assert.rejects(write,error=>error.code==='IPC_TIMEOUT'&&error.command===packet.cmd);
 t.fire(1999);assert.equal(t.timers.size,1);t.fire(2000);await timedOut;
 const read=t.api.fs.losslessSettingsWriteStatus(17,2000);
 assert.equal(t.posted.at(-1).cmd,'fs.losslessSettingsWriteStatus');assert.equal(t.posted.at(-1).args.ticket,17);
 t.reply({result:true},packet.id);
 t.reply({result:{ticket:17,state:'committed'}});assert.deepEqual(await read,{ticket:17,state:'committed'});
 const abort=new AbortController(),oldCurrent=t.api.fs.losslessSettingsWriteCurrent(scope,2000,abort.signal);
 const old=t.posted.at(-1);assert.equal(old.cmd,'fs.losslessSettingsWriteCurrent');assert.deepEqual(Array.from(old.args.powerScope),scope);assert.equal('ticket' in old.args,false);
 const cancelled=assert.rejects(oldCurrent,/IPC request retired/);abort.abort(Error('new sleep'));await cancelled;
 const stillRunning=t.api.fs.losslessSettingsWriteCurrent(scope,2000);
 t.reply({result:{ticket:17,state:'committed',remainingMs:0}},old.id);
 t.reply({result:{ticket:18,state:'running',remainingMs:0}});assert.deepEqual(await stillRunning,{ticket:18,state:'running',remainingMs:0});
 assert.equal(t.posted.length,5);assert.equal(t.timers.size,0);
});
for(const invalidation of ['none','wrong ticket','new sleep'])await check(`action power: a running write with lost reply and ${invalidation}`,async()=>{
 let releaseNative,expire,observedStatus;
 const firstStatus=new Promise(resolve=>observedStatus=resolve);
 const f=fixture({beforeWrite:p=>p.endsWith('.ymccbak')&&!releaseNative?new Promise(resolve=>releaseNative=resolve):undefined,
  writeReply:(p,response)=>p.endsWith('.ymccbak')&&!expire?Promise.race([response,new Promise((_,reject)=>expire=reject)]):response,
  writeStatus:status=>{
   if(status.state==='running')observedStatus();
   if(status.state==='committed'&&invalidation==='wrong ticket')return {...status,ticket:status.ticket+1};
  }});
 const old=f.owner.setLosslessScalingEnabled(actionTarget,false),oldResult=observeAction(old);let next;
 try{
  await flushActions();assert(releaseNative&&expire&&!f.files.has(file+'.ymccbak'));
  f.authority.publish({suspendSerial:2});expire(Error('lost local write reply'));
  next=f.owner.setLosslessScalingEnabled(actionTarget,true);const after=observeAction(next);
  await flushActions();assert(oldResult.done&&!oldResult.ok);
  assert.deepEqual(f.statuses,[{ticket:1,state:'running'}]);await firstStatus;
  assert.equal(after.done,false);assert.equal(actionCalls(f),0);
  if(invalidation==='new sleep')f.authority.publish({phase:'suspending',hardwareWritesAllowed:false,suspendSerial:3});
  releaseNative();await Promise.allSettled([old,next]);await flushActions();
  assert.equal(after.ok,invalidation==='none');assert.equal(actionCalls(f),invalidation==='none'?1:0);
  assert.deepEqual(f.events.filter(e=>e.startsWith('write:')),['write:'+file+'.ymccbak']);
  assert.deepEqual(f.statuses.map(s=>s.state),invalidation==='new sleep'?['running']:['running','committed']);
 }finally{releaseNative?.();await Promise.allSettled([old,next]);}
});
for(const nextSleep of [false,true])await check(`action power: a rebuilt page waits for the old Native write (${nextSleep?'new sleep':'commit'})`,async()=>{
 let releaseWrite,loseReply;
 const f=fixture({beforeWrite:p=>p.endsWith('.ymccbak')&&!releaseWrite?new Promise(resolve=>releaseWrite=resolve):undefined,
  writeReply:(p,reply)=>p.endsWith('.ymccbak')&&!loseReply?Promise.race([reply,new Promise((_,reject)=>loseReply=reject)]):reply});
 const old=f.owner.setLosslessScalingEnabled(actionTarget,false);const oldState=observeAction(old);let successor;
 try{
  await flushActions();assert(releaseWrite&&loseReply);
  f.authority.publish({suspendSerial:2});loseReply(Error('old document lost its write reply'));
  successor=f.newOwner().setLosslessScalingEnabled(actionTarget,true);const state=observeAction(successor);
  await flushActions();assert(oldState.done&&!oldState.ok);
  assert.equal(actionCalls(f),0,'rebuilt page submitted control while the old write was running');
  assert(!f.events.some(e=>e.startsWith('launch:')));assert.equal(state.done,false);
  if(nextSleep)f.authority.publish({phase:'suspending',hardwareWritesAllowed:false,suspendSerial:3});
  releaseWrite();await Promise.allSettled([old,successor]);
  assert.equal(state.ok,!nextSleep);assert.equal(actionCalls(f),nextSleep?0:1);
  assert.deepEqual(f.events.filter(e=>e.startsWith('write:')),['write:'+file+'.ymccbak']);
 }finally{releaseWrite?.();await Promise.allSettled([old,successor]);}
});
await check('action power: rebuilt page waits out a queued reservation without cancelling it',async()=>{
 let tick=0,nextTimer,releaseStart,loseReply;
 const clock={now:()=>tick,timers:{setTimeout:(fire,ms)=>(nextTimer={fire,ms}),clearTimeout:id=>{if(nextTimer===id)nextTimer=null;}}};
 const f=fixture({clock,beforeStart:()=>new Promise(resolve=>releaseStart=resolve),
  writeReply:(_p,reply)=>Promise.race([reply,new Promise((_,reject)=>loseReply=reject)])});
 const old=f.owner.setLosslessScalingEnabled(actionTarget,false);const before=observeAction(old);let successor;
 try{
  await flushActions();assert(releaseStart&&loseReply);
  successor=f.newOwner().setLosslessScalingEnabled(actionTarget,true);const after=observeAction(successor);
  await flushActions();
  for(const delay of [250,500,7250]){
   assert.equal(nextTimer?.ms,delay);assert.equal(actionCalls(f),0);assert.equal(after.done,false);
   const timer=nextTimer;tick+=delay;timer.fire();await flushActions();
  }
  await successor;assert.equal(after.ok,true);assert.equal(actionCalls(f),1);
  assert.deepEqual(f.currentReads.map(e=>e.state),['unknown','reserved','reserved','reserved','retired']);
  assert.deepEqual(f.statuses,[],'a new page must not retire an exact ticket that it never owned');
  releaseStart();await Promise.allSettled([old]);assert(before.done&&!before.ok);
  assert(!f.events.some(e=>e.startsWith('write:')));
 }finally{releaseStart?.();loseReply?.(Error('test ended'));await Promise.allSettled([old,successor]);}
});
await check('newer OFF revokes pending ON and late activation never reopens or deletes custom parameters',async()=>{
 const f=fixture();let release;f.hooks.activationGate=new Promise(resolve=>release=resolve);
 const on=f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);const rejection=assert.rejects(on,/较新/);
 for(let i=0;i<150&&!f.events.includes('native-ensure-scaling');i++)await Promise.resolve();assert.ok(f.events.includes('native-ensure-scaling'));
 const off=f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false);release();await rejection;
 assert.equal((await off).confirmed,true);assert.equal(f.running(),false);const p=profiles.matchLsProfile(profiles.parseLsProfiles(f.files.get(file)),'D:\\Games\\a.exe');assert.equal(p.enabled,false);assert.match(p.block,/<FrameGeneration>LSFG3<\/FrameGeneration>/);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);
});
await check('YMCC owns observation interest once for both consumers, suspends and disposes without retry timers',async()=>{
 const f=runtimeFixture({suspendSerial:1}),{runtime,watches}=f;
 const flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
 const stopA=runtime.startLosslessRuntimeOwner(),stopB=runtime.startLosslessRuntimeOwner();await flush();assert.deepEqual(watches.at(-1),{active:false,detailed:false});
 f.game({path:'game.exe'});await flush();assert.deepEqual(watches.at(-1),{active:true,detailed:false});
 const y=runtime.retainLosslessObservation(),decky=runtime.retainLosslessObservation();await flush();assert.deepEqual(watches.at(-1),{active:true,detailed:true});
 y();await flush();assert.deepEqual(watches.at(-1),{active:true,detailed:true});
 f.publish({phase:'suspended',suspendSerial:2,hardwareWritesAllowed:false});await flush();assert.deepEqual(watches.at(-1),{active:false,detailed:false});
 f.publish({phase:'ready',hardwareWritesAllowed:true});await flush();assert.deepEqual(watches.at(-1),{active:true,detailed:true});
 decky();await flush();assert.deepEqual(watches.at(-1),{active:true,detailed:false});
 stopA();stopA();assert.ok(f.events.has('power.lifecycleChanged'));stopB();await flush();assert.equal(f.events.size,0);assert.equal(f.timers.size,0);assert.deepEqual(watches.at(-1),{active:false,detailed:false});
});
await check('ON needing profile changes cannot close another active or unreadable external session',async()=>{
 for(const unreadable of [false,true]){
  const f=fixture({running:true});f.observe('B','取消缩放');f.hooks.observeUnknown=unreadable;
  await assert.rejects(f.owner.oneClickFrameGen('D:\\Games\\missing.exe'),/另一 EXE|不可读/);
  assert.equal(f.running(),true);assert.equal(f.files.get(file),xml);assert.ok(!f.events.includes('normal-close'));assert.ok(!f.events.some(e=>e.startsWith('write:')));
 }
});
await check('an unreadable manually started instance does not become owned after an unconfirmed ON',async()=>{
 const f=fixture({running:true});f.hooks.observeUnknown=true;const on=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);assert.equal(on.confirmed,false);
 await assert.rejects(f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',false),/不可读|未确认/);
 assert.equal(f.running(),true);assert.ok(!f.events.includes('normal-close'));assert.equal(f.files.get(file),xml);
});

await check('program lamp reads the shared process receipt even without an EXE rule, XML or UIA',async()=>{
 for(const running of [false,true])for(const configuration of ['none','unbound','FSR-only','LSFG-only']){
  const f=fixture({running});f.hooks.observeUnknown=true;
  if(configuration==='none')f.files.delete(file);
  else if(configuration==='unbound')f.files.set(file,'<Settings><GameProfiles><Profile><Title>Manual</Title><Path></Path><AutoScale>false</AutoScale></Profile></GameProfiles></Settings>');
  else if(configuration==='FSR-only')f.files.set(file,xml.replaceAll('<FrameGeneration>LSFG3</FrameGeneration>','<FrameGeneration>NONE</FrameGeneration>'));
  else f.files.set(file,xml.replaceAll('<ScalingType>FSR</ScalingType>','<ScalingType>OFF</ScalingType><FSRType>ORIGINAL</FSRType>'));
  const [program,runtime]=await Promise.all([f.runtime.readLosslessProgram(),f.runtime.readLosslessRuntime()]);
  assert.equal(program.known,true);assert.equal(program.running,running);assert.equal(runtime.running,running);
  assert.equal(f.events.filter(e=>e==='runtime-detect').length,1);
  assert.equal(Object.keys(program).sort().join(','),'known,running');
  assert.ok(!f.events.some(e=>e.startsWith('write:')||e.startsWith('launch:')||e==='normal-close'||e==='native-ensure-scaling'));
 }
});
await check('program lamp never converts an unknown or multiple runtime into a stopped receipt',async()=>{
 const f=fixture({running:true});f.hooks.runtimeUnknown=true;const unknown=await f.runtime.readLosslessProgram();
 assert.equal(unknown.known,false);assert.equal(unknown.running,false);
 f.hooks.runtimeUnknown=false;const recovered=await f.runtime.readLosslessProgram();assert.equal(recovered.known,true);assert.equal(recovered.running,true);
 assert.ok(!f.events.some(e=>e.startsWith('write:')||e.startsWith('launch:')||e==='normal-close'));
});

await check('explicit retry cannot be confirmed by a stale On cache after native failure',async()=>{
 const f=fixture({running:true});f.observe('A','取消缩放');f.hooks.activationReason='restart-stop-unconfirmed';
 const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 assert.equal(result.confirmed,false);assert.equal(result.runtimeConfirmed,null);assert.match(result.notice,/停止未获确认/);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);
 assert.equal(f.files.get(file),xml);assert.ok(!f.events.includes('normal-close'));
});
await check('explicit retry rebuilds current profile without changing XML, closing process or sending focus',async()=>{
 const f=fixture({running:true});f.observe('A','取消缩放');const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 assert.equal(result.confirmed,true);assert.match(result.notice,/重建本次会话/);assert.equal(f.events.filter(e=>e==='native-reapply').length,1);
 assert.equal(f.files.get(file),xml);assert.equal(f.running(),true);assert.ok(!f.events.some(e=>e.startsWith('focus-target:')||e==='normal-close'));
});
if (ownerMode && task) {
 const scriptDir = path.join(task, 'Build/LS-Owner-Scripts');
 fs.mkdirSync(scriptDir, {recursive: true});
 for (const [index, script] of [...observedScripts].entries()) {
  fs.writeFileSync(path.join(scriptDir, `ls-owner-${index}.ps1`), script);
 }
}
// The user's two real imports are only read here. No applications or games are launched.
await check('shared explicit owner requests one native window refresh and reports its receipt',async()=>{
 const f=fixture();const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 assert.equal(result.confirmed,true);assert.match(result.notice,/已提交游戏前台请求/);assert.equal(f.events.filter(e=>e==='native-window-refresh').length,1);
});
await check('denied native window refresh is not confirmed by cached active profile',async()=>{
 const f=fixture();await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);f.events.length=0;f.hooks.activationReason='window-refresh-activation-denied';
 const result=await f.owner.setLosslessScalingEnabled('D:\\Games\\a.exe',true);
 assert.equal(result.confirmed,false);assert.match(result.notice,/系统未允许窗口刷新/);assert.equal(f.events.filter(e=>e==='native-window-refresh').length,0);
});
await check('denied redraw request cannot be confirmed from stale active state',async()=>{
 const f=fixture();await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);f.events.length=0;f.hooks.activationReason='window-redraw-request-denied';
 const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.match(result.notice,/未接受原生重绘请求/);assert.doesNotMatch(result.notice,/已应用/);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);
});
await check('denied frame request cannot be confirmed from stale active state',async()=>{
 const f=fixture();await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);f.events.length=0;f.hooks.activationReason='window-frame-request-denied';
 const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.match(result.notice,/未接受原生窗口框架刷新请求/);assert.doesNotMatch(result.notice,/已应用/);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);
});
await check('returned paused activation preserves instance and XML; next explicit click still works',async()=>{
 const f=fixture();f.hooks.activationReason='scaling-paused';
 const first=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(first.confirmed,false);assert.equal(first.pending,false);assert.equal(f.running(),true);assert.match(first.notice,/已保留小黄鸭运行/);assert.equal(f.files.get(file),xml);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,0);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);
 f.hooks.activationReason='';const second=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);assert.equal(second.confirmed,true);assert.equal(f.running(),true);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);
});
await check('denied timeout reset ends UI wait without claiming closed or retrying',async()=>{
 const f=fixture();f.hooks.timeoutOnce=true;f.hooks.resetDenied=true;const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.equal(result.pending,false);assert.equal(f.running(),true);assert.match(result.notice,/强制结束小黄鸭未获确认/);assert.doesNotMatch(result.notice,/已清理/);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,1);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);assert.equal(f.files.get(file),xml);
});
await check('returned pause, foreground loss, unreadable or provider errors never auto-kill or auto-retry',async()=>{
 for(const reason of ['scaling-paused','target-not-foreground','scaling-state-unavailable','no-focus-automation-unavailable','window-frame-request-denied']){const f=fixture();f.hooks.activationReason=reason;const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);assert.equal(result.confirmed,false);assert.equal(result.pending,false);assert.equal(f.running(),true);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,0);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);assert.equal(f.files.get(file),xml);}
});
await check('unreturned native action uses independent timeout reset then one successful retry',async()=>{
 const f=fixture();f.hooks.timeoutOnce=true;const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,true);assert.match(result.notice,/已自动重试 1 次/);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,1);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,2);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,2);
});
await check('two unreturned native actions stop after two exact watchdog resets',async()=>{
 const f=fixture();f.hooks.timeoutEvery=true;const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.equal(result.pending,false);assert.equal(f.running(),false);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,2);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,2);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,2);
});
await check('denied method3 foreground request cannot use stale active profile to confirm',async()=>{
 const f=fixture();f.hooks.activationReason='window-foreground-request-denied';
 const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.match(result.notice,/未接受游戏前台请求/);assert.doesNotMatch(result.notice,/已应用/);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);
});
await check('a paused reply on the one timeout retry preserves the new instance',async()=>{
 const f=fixture();f.hooks.timeoutOnce=true;f.hooks.activationReason='scaling-paused';const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.equal(result.pending,false);assert.equal(f.running(),true);assert.match(result.notice,/自动重试 1 次/);assert.match(result.notice,/已保留小黄鸭运行/);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,1);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,2);
});
await check('legacy reset metadata on an ordinary reply cannot authorize another launch',async()=>{
 const f=fixture();f.hooks.activationReason='scaling-paused';f.hooks.legacyResetReceipt=true;const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.equal(f.events.filter(e=>e==='native-ensure-scaling').length,1);assert.equal(f.events.filter(e=>e==='native-timeout-reset').length,0);assert.equal(f.events.filter(e=>e.startsWith('launch:')).length,1);
});
await check('missing window-refresh receipt cannot confirm the explicit request',async()=>{
 const f=fixture();f.hooks.omitRefreshReceipt=true;
 const result=await f.owner.setLosslessScalingEnabled('D:/Games/a.exe',true);
 assert.equal(result.confirmed,false);assert.doesNotMatch(result.notice,/已应用/);
});
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const actualPath=configStorm||actionPower?null:path.join(process.env.LOCALAPPDATA,'Lossless Scaling/Settings.xml');
let realListReadOnly={available:false};
if(actualPath&&fs.existsSync(actualPath)){
 const bytes=fs.readFileSync(actualPath),actual=profiles.parseLsProfiles(bytes.toString('utf8')),realGames=actual.filter(p=>p.path);
 if(process.argv.includes('--require-two-real-exes')){assert.equal(realGames.length,2);for(const key of ['cyberpunk2077.exe','warno.exe'])assert.ok(realGames.some(p=>profiles.lsExeKey(p.path)===key));}
 assert.equal(hash(fs.readFileSync(actualPath)),hash(bytes));realListReadOnly={available:true,path:actualPath,sha256:hash(bytes),profileCount:actual.length};
}
const report=configStorm?null:{pass:true,stage:'Lossless-Toggle-Xbox-20261022',cases:results.length,results,
 sourceHashes:Object.fromEntries(['src/bridge/quickapp.ts','src/bridge/ipc.ts','src/bridge/api.ts','src/bridge/losslessProfiles.ts','src/bridge/losslessScaling.ts','src/bridge/deckyLosslessState.ts','tools/lossless_scaling_selftest.mjs'].map(name=>[name,hash(fs.readFileSync(path.join(root,name)))])),
 exactOriginalOwnerExecuted:true,sideEffectBoundaries:'inert memory fs/process/shell; not live YMCC acceptance',realListReadOnly,actualProductYmccExecuted:false,actualLSControlActions:0,realSettingsWrites:0,realGameLaunches:0};
if(configStorm){
 const after=configInputs.map(p=>configPin(p.path));const changedInputs=after.filter((p,i)=>p.sha256!==configInputs[i].sha256);const failures=configReceipts.filter(r=>!r.pass).length;
 const selected={pass:failures===0&&changedInputs.length===0,selection:'original lossless owner --config-storm',cases:configReceipts.length,failures,receipts:configReceipts,source:configPin(sourcePath),inputsBefore:configInputs,inputsAfter:after,changedInputs,exactOriginalOwnerExecuted:true,realListReadOnly:{available:false,probeAttempted:false},actualProductYmccExecuted:false,actualLSControlActions:0,realSettingsWrites:0,realGameLaunches:0,scope:'inert memory fs/app/process/focus; current config transaction only'};
 if(configStormOutput)fs.writeFileSync(configStormOutput,JSON.stringify(selected,null,2),{flag:'wx'});
 require('esbuild').stop();
 console.log(JSON.stringify(selected));
 process.exitCode=selected.pass?0:1;
}else if(actionPower){
 const failures=results.filter(r=>!r.pass).length;
 const selected={...report,pass:results.length>0&&!failures,stage:'Lossless action public power scope',failures,sourceHashes:{...report.sourceHashes,...Object.fromEntries(['src/bridge/powerLifecycleState.ts','src/bridge/losslessRuntimeState.ts'].map(name=>[name,hash(fs.readFileSync(path.join(root,name)))]))}};
 if(actionPowerOutput)fs.writeFileSync(actionPowerOutput,JSON.stringify(selected,null,2),{flag:'wx'});
 console.log(JSON.stringify(selected));
 process.exitCode=selected.pass?0:1;
}else{
 if(task)fs.writeFileSync(path.join(task,'validation/MAINLINE20-LOSSLESS-OWNER.json'),JSON.stringify(report,null,2));
 require('esbuild').stop();
 console.log(JSON.stringify(report));
}
}
