// Run production App event handler and power predicate with inert media/IPC.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
const read = path => fs.readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
function select(text,start,end){
  const from=text.indexOf(start),to=text.indexOf(end,from+start.length);
  assert.ok(from>=0&&to>from,start);
  return text.slice(from,to).replace(/^export /gm,'');
}
const app=process.argv[2]?fs.readFileSync(process.argv[2],'utf8'):read('src/App.vue');
const dynamic=read('src/bridge/dynamicBackground.ts');
const power=read('src/bridge/powerLifecycleState.ts');
const {code}=transformSync([
  read('src/bridge/gameMediaRevisionFence.ts').replace(/^export /gm,''),
  'const sharedMediaRevisions=gameMediaRevisions;',
  app.includes('function commitDynamicGameBackground')?select(app,'function commitDynamicGameBackground','// The fixed fallback and game-grace reads'):'',
  select(power,'function isSharedPowerLifecycleAdmitted','// The write scope follows'),
  select(dynamic,'function sameBackgroundSleep','async function withBackgroundPower'),
  select(app,app.includes('let backgroundValidationSequence')?'let backgroundValidationSequence':'function onDynamicBackgroundLoaded','// Only the main renderer owns placement'),
].join('\n'),{loader:'ts'});
const ready={phase:'ready',known:true,hardwareWritesAllowed:true,generation:12,suspendSerial:7,observedNotificationSequence:39,admissionRevision:2,publicationRevision:56};
const game={pid:17,processCreated:'417',path:'game.exe'};
const loaded={url:'local-fixture.mp4',pid:game.pid,processCreated:game.processCreated,backgroundPowerScope:ready};
const cases=[];
async function run(name,{initial=ready,after,known=false,match=true,detail=loaded,expected,reads}){
  let committed=0,detected=0;
  const live=match?game:{...game,processCreated:'other'};
  let resolve;
  const pending=new Promise(done=>{resolve=done;});
  const c={power:initial,dynamicBackgroundGeneration:0,dynamicOriginalFallback:null,lastDynamicGameIdentity:null,
    dynamicBackgroundActive:{value:false},getSharedPowerLifecycle:()=>c.power,dynamicBackgroundAllowed:()=>true,
    isFailedDynamicVariant:()=>false,isGameStatusCurrent:()=>known,getCurrentGame:()=>live,isCurrentGameTarget:()=>true,
    detectGame:()=>{detected++;return pending;},applyBackgroundState:()=>{committed++;}};
  vm.runInNewContext(code,c);
  c.onDynamicBackgroundLoaded({detail});
  if(after)c.power=after;
  resolve(live);
  await new Promise(done=>setImmediate(done));
  cases.push({name,committed,detected,generation:c.dynamicBackgroundGeneration,
    ok:committed===expected&&detected===reads&&c.dynamicBackgroundGeneration===expected});
}
await run('coalesced newer ready precedes delivery',{initial:{...ready,admissionRevision:3},known:true,expected:0,reads:0});
await run('stale ingress never touches detect',{initial:{...ready,observedNotificationSequence:40},expected:0,reads:0});
await run('queued native validation returns after next ready',{after:{...ready,observedNotificationSequence:40},expected:0,reads:1});
await run('queued native validation returns during scoped readback',{after:{...ready,scopeReadbackPending:true},expected:0,reads:1});
await run('queued native validation returns after local denial was coalesced',{after:{...ready,admissionRevision:3},expected:0,reads:1});
await run('diagnostic publication does not retire valid playback',{after:{...ready,publicationRevision:57},expected:1,reads:1});
await run('same scoped validated game still applies immediately',{known:true,expected:1,reads:0});
await run('same scoped different process remains rejected',{known:true,match:false,expected:0,reads:0});
await run('a late wrong process does not retire the current media read',{match:false,expected:0,reads:1});
for(const order of ['first','last','error','switch']){
 const replies=[],shown=[];
 const c={dynamicBackgroundGeneration:7,dynamicOriginalFallback:null,lastDynamicGameIdentity:null,
  dynamicBackgroundActive:{value:false},getSharedPowerLifecycle:()=>ready,dynamicBackgroundAllowed:()=>true,
  isFailedDynamicVariant:()=>false,isGameStatusCurrent:()=>false,isCurrentGameTarget:()=>true,
  detectGame:()=>new Promise((resolve,reject)=>replies.push({resolve,reject})),applyBackgroundState:value=>shown.push(value.url)};
 vm.runInNewContext(code,c);
 c.onDynamicBackgroundLoaded({detail:loaded});
 if(order==='error')replies[0].reject(Error('temporary validation failure'));
 else if(order==='switch'){++c.dynamicBackgroundGeneration;replies[0].resolve(game);}
 else{
  c.onDynamicBackgroundLoaded({detail:{...loaded,url:'new.mp4'}});
  for(const i of order==='first'?[0,1]:[1,0])replies[i].resolve(game);
 }
 await new Promise(done=>setImmediate(done));
 const expected=order==='first'||order==='last'?['new.mp4']:[];
 cases.push({name:'loaded validation '+order,shown,generation:c.dynamicBackgroundGeneration,
  ok:JSON.stringify(shown)===JSON.stringify(expected)&&c.dynamicBackgroundGeneration===(order==='error'?7:8)});
}
await run('unscoped loaded event cannot acquire current authority',{known:true,detail:{url:loaded.url,pid:game.pid,processCreated:game.processCreated},expected:0,reads:0});
for(const edge of ['newer','alias','current']){
 let refresh=0,resolve;
 const shown=[],pending=new Promise(done=>resolve=done);
 const c={dynamicBackgroundGeneration:7,dynamicOriginalFallback:null,lastDynamicGameIdentity:'active',
  dynamicBackgroundActive:{value:true},getSharedPowerLifecycle:()=>ready,dynamicBackgroundAllowed:()=>true,
  isFailedDynamicVariant:()=>false,isGameStatusCurrent:()=>false,isCurrentGameTarget:()=>true,
  detectGame:()=>pending,requestSharedBackgroundRefresh:()=>refresh++,applyBackgroundState:v=>shown.push(v.url)};
 vm.runInNewContext(code,c);
 c.onDynamicBackgroundLoaded({detail:{...loaded,mediaKey:'old',mediaBindingRevision:3}});
 c.rev=edge==='newer'?4:3;c.alias=edge==='alias'?'new':undefined;
 vm.runInNewContext("sharedMediaRevisions.observe('old',rev,alias)",c);
 resolve(game);await new Promise(done=>setImmediate(done));
 const accepted=edge==='current';
 cases.push({name:'media revision during validation '+edge,shown,refresh,generation:c.dynamicBackgroundGeneration,
  ok:shown.length===Number(accepted)&&refresh===Number(!accepted)&&c.dynamicBackgroundGeneration===7+Number(accepted)&&
    (accepted||c.lastDynamicGameIdentity==='active')});
}
// Run the actual App watcher and decoder-release body, not a second policy model.
const {code:watchCode}=transformSync([
  select(power,'function isUiPowerReady','// The write scope follows'),
  select(dynamic,'function sameBackgroundSleep','async function withBackgroundPower'),
  select(app,'function suspendBackgroundVideo','function pauseBackgroundVideoForWindow'),
  select(app,'let sharedPowerKey =','let pcieStartupInFlight'),
  select(app,'stopSharedPowerWatch = onSharedPowerLifecycle(state => {','stopCcdStartupWatch = watchRememberedCcdStartup'),
].join('\n'),{loader:'ts'});
function watchCase(name,updates,expected,source='dynamic',kind='video'){
  const calls=[];
  const video={pause:()=>calls.push('pause'),removeAttribute:name=>calls.push('remove:'+name),load:()=>calls.push('load')};
  const fixed={url:'fixed-fixture.png'},c={window:{clearTimeout:()=>{}},CustomEvent,
    resumeLifecycleActive:true,resumeWorkAllowed:true,resumePreparation:null,resumeRetryTimer:null,resumeVideoTimer:null,
    backgroundKind:{value:kind},backgroundSource:{value:source},backgroundVideo:{value:video},backgroundVideoSuspended:{value:false},
    backgroundPlayback:{value:null},dynamicBackgroundActive:{value:true},videoDesired:{value:true},dynamicOriginalFallback:null,lastFixedBackgroundState:fixed,
    sharedMediaPending:null,sharedMediaRefreshOwner:null,dynamicBackgroundGeneration:0,lastDynamicGameIdentity:'game',dynamicBackgroundNoGameTimer:null,
    dynamicBackgroundFollowup:null,continueMouseModeEvent(){},
    fanWakeRequests:new Map(),sleepPlanOptimizationQueue:{invalidate(){}},sleepPlanOptimizationConfirmation:null,sleepPlanOptimizationRequest:null,
    networkAccelerationWake:{observe(){},cancel(){},schedule(){}},resumeQueue:{invalidate(){}},tdpRuntimeStore:{invalidatePower(){}},
    latestResumeGeneration:ready.generation,
    ensureStartupPcie(){},continueGamepadTdp(){},observePowerChangePerformanceRestore(){},retireSleepPowerPlanRead(){},
    onSharedPowerLifecycle(fn){c.send=fn;return ()=>{};},scheduleResumeTransaction(){},scheduleBackgroundVideoResume(){},
    onPowerResumed(){},onPowerResumeReady(){},onPowerResuming(){},onPowerSuspending(){},resumeBackgroundVideo(){},
    queueSharedBackgroundRefresh(){},clearBackgroundRetry(){},invalidateBackgroundMedia:()=>calls.push('invalidate'),
    applyBackgroundState(value,source){assert.equal(value,fixed);assert.equal(source,'fixed');assert.equal(c.dynamicBackgroundActive.value,false);calls.push('fixed');c.backgroundSource.value=source;c.backgroundKind.value='image';},
    requestSharedBackgroundRefresh:()=>calls.push('fresh')};
  vm.runInNewContext(watchCode,c);
  c.send(ready);
  for(const update of updates)c.send({...ready,...update});
  cases.push({name,calls,expected,ok:JSON.stringify(calls)===JSON.stringify(expected)});
}
const release=['invalidate','pause','remove:src','load','fixed'];
watchCase('active video releases before fresh read when local denial was coalesced',[{admissionRevision:3},{admissionRevision:3,publicationRevision:57}],[...release,'fresh']);
watchCase('active video releases before fresh read on same Ready with a new notification',[{observedNotificationSequence:40}],[...release,'fresh']);
watchCase('active video releases before fresh read on a new suspend serial',[{suspendSerial:8}],[...release,'fresh']);
watchCase('active video dropped on denial without waiting for the next Ready',[{hardwareWritesAllowed:false}],release);
watchCase('fresh read follows observed scoped denial only once',[{hardwareWritesAllowed:false,scopeReadbackPending:true},{admissionRevision:3},{admissionRevision:3,publicationRevision:57}],[...release,'fresh']);
watchCase('diagnostic-only publication leaves playback installed',[{publicationRevision:57}],[]);
watchCase('fixed video is not owned by dynamic admission',[{admissionRevision:3}],[],'fixed');
watchCase('coalesced physical suspend still unloads fixed playback',[{suspendSerial:8}],['invalidate','pause','remove:src','load','fresh'],'fixed');
watchCase('dynamic still image is not torn down by the decoder fence',[{admissionRevision:3}],[],'dynamic','image');
const ok=cases.every(row=>row.ok);console.log(JSON.stringify({ok,cases},null,2));process.exitCode=ok?0:1;
