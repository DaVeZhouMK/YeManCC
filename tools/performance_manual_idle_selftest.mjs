import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { evidenceParent } from './ymcc_sim/global/runner.mjs';
import {createPerformanceMemoryFixture,evaluatePerformanceModule,models,frames} from './fixtures/performance_memory_fixture.mjs';
import {compileSettingsConsumer,createSettingsFixture} from './fixtures/settings_baseline.mjs';
const require=createRequire(path.resolve('package.json'));
const ts=require('typescript');
const clone=x=>structuredClone(x);
const arg=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1]};
const baseline=arg('--baseline');
const source=file=>fs.readFileSync(baseline?path.join(baseline,path.basename(file)):file,'utf8');
const fixture=options=>createPerformanceMemoryFixture({...options,source});
const results=[],notRun=[];
const filter=arg('--filter');
async function check(name,run){if(filter&&!name.includes(filter)){notRun.push(name);return;}try{await run();results.push({name,pass:true})}catch(error){results.push({name,pass:false,error:error.message})}}
await check('wake power source: unknown preparation must not invent AC',async()=>{
 for(const initial of ['ac','dc',null])for(const side of ['ac','dc',null]){
  const rows=[];
  const f=fixture({mode:'auto',ports:{observePerformanceReceipt:(event,data)=>rows.push({event,...data})}});
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   f.sourceMode.value=side;
   const outcome=await f.schedule.restorePerformanceScheduleAfterWake(initial,false,()=>true);
   const receipt=rows.at(-1);
   assert.equal(receipt.event,'performance.wake-restore');
   assert.equal(receipt.requestedMode,initial);
   assert.equal(receipt.observedMode,side);
   if(!side||(initial&&initial!==side)){
    assert.equal(outcome,'unconfirmed');
    assert.equal(f.hardwareWrites.length,0);
    assert.equal(receipt.reason,side?'power-source-mismatch':'power-source-unconfirmed');
   }else{
    assert.equal(outcome,'settled');
    assert(f.hardwareWrites.length>0);
    assert.equal(receipt.reason,undefined);
   }
  }finally{stop();}
 }
});
await check('wake power source: dedicated and global TDP and FPS follow the confirmed bank',async()=>{
 const seed=fixture({mode:'auto',dedicated:true});
 const initialCustom=await seed.schedule.loadGameCustomConfig();
 const profile=initialCustom.entries['game.exe'];
 profile.controls.ac.tdp=41;
 profile.controls.dc.tdp=19;
 for(const side of ['ac','dc'])for(const enabled of [true,false])for(const frameState of ['active','disabled','invalid']){
  initialCustom.rtss['game.exe']={enabled:frameState!=='disabled',acFps:frameState==='invalid'?'invalid':80,dcFps:40};
  profile.enabled=enabled;
  const targets=[],receipts=[],writes=[];
  const f=fixture({mode:'auto',gameActive:true,side,ports:{initialCustom,
   beforeCustomWriteCommit:path=>writes.push(path),
   observePerformanceReceipt:(event,data)=>receipts.push({event,...data}),
   onFloatTarget:(bank,fps)=>targets.push([bank,fps])}});
  f.settings.rtss.frameRates.ac.fps=90;
  f.settings.rtss.frameRates.dc.fps=45;
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   const result=await f.schedule.restorePerformanceScheduleAfterWake(null,false,()=>true);
   const watts=enabled?(side==='ac'?41:19):(side==='ac'?55:30);
   const fps=enabled&&frameState==='active'?(side==='ac'?80:40):(side==='ac'?90:45);
   assert.equal(result,'settled');
   assert.equal(receipts.at(-1).scope,enabled?'dedicated':'global');
   assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp'),[{kind:'tdp',side,watts}]);
   assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='cpu').flatMap(w=>w.params.sides),[side]);
   assert.deepEqual(targets,[[side,fps]]);
   assert.deepEqual(writes,[],'wake must not replace the saved game profile or frame settings');
  }finally{stop();}
 }
});
await check('wake power source: unreadable game policy cannot authorize global CPU writes',async()=>{
 for(const side of ['ac','dc'])for(const version of [2,'2',1]){
  const writes=[],receipts=[];
  const initialCustom={version,entries:version===1?null:{'game.exe':{enabled:true}},rtss:{}};
  const f=fixture({side,mode:'auto',gameActive:true,ports:{initialCustom,
   beforeCustomWriteCommit:file=>writes.push(file),
   observePerformanceReceipt:(event,data)=>receipts.push({event,...data})}});
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(await f.schedule.restorePerformanceScheduleAfterWake(null,false,()=>true),'unconfirmed');
   assert.equal(f.schedule.getGameCustomRecoveryState().reason,version===1?'corrupt':'unsupported');
   assert.equal(receipts.at(-1).reason,'game-profile-unconfirmed');
   assert.equal(receipts.at(-1).beganActions,false);
   assert.deepEqual(f.hardwareWrites,[]);
   assert.deepEqual(writes,[]);
  }finally{stop();}
 }
});
await check('wake power source: late game profile failure stops subsequent writes',async()=>{
 for(const ordinary of [false,true])for(const dedicated of [true,false])for(const failAt of [2,3,4,5,6,7,8,9,10]){
  let reads=0,writesBeforeFailure;
  const receipts=[];
  const f=fixture({mode:'auto',gameActive:true,dedicated,ports:{
   beforeCustomRead:()=>{
    if(++reads!==failAt)return;
    writesBeforeFailure=clone(f.hardwareWrites);
    throw Error('profile read interrupted');
   },
   observePerformanceReceipt:(event,data)=>receipts.push({event,...data})}});
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   if(ordinary){
    await assert.rejects(f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true}),/游戏专属配置尚未完成可靠读取/);
   }else{
    assert.equal(await f.schedule.restorePerformanceScheduleAfterWake(null,false,()=>true),'unconfirmed');
    assert.equal(receipts.at(-1).reason,'game-profile-unconfirmed');
   }
   assert.equal(reads,failAt);
   assert.deepEqual(f.hardwareWrites,writesBeforeFailure);
   assert.equal(f.floating,false);
  }finally{stop();}
 }
});
await check('wake power source: resident owner denies failed profile reads and recovers on valid data',async()=>{
 for(const dedicated of [true,false]){
  const ports={};
  const f=fixture({mode:'auto',gameActive:true,dedicated,ports});
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(await f.schedule.restorePerformanceScheduleAfterWake(null,false,()=>true),'settled');
   const writes=clone(f.hardwareWrites);
   ports.customReadFailure=true;
   await f.schedule.loadGameCustomConfig('read-only');
   assert.equal(f.ownerLease.isCurrent(),false);
   assert.equal(await f.ownerLease(),false);
   ports.customReadFailure=false;
   assert.equal(await f.ownerLease(),true);
   assert.deepEqual(f.hardwareWrites,writes);
  }finally{stop();}
 }
});
await check('wake power source: confirmed desktop restores global TDP without a readable game file',async()=>{
 for(const side of ['ac','dc'])for(const version of [1,2]){
  const writes=[],receipts=[];
  const f=fixture({mode:'auto',side,gameActive:false,ports:{
   initialCustom:{version,entries:version===1?null:{},rtss:{}},
   beforeCustomWriteCommit:path=>writes.push(path),
   observePerformanceReceipt:(event,data)=>receipts.push({event,...data})}});
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(await f.schedule.restorePerformanceScheduleAfterWake(null,false,()=>true),'settled');
   assert.equal(receipts.at(-1).scope,'global');
   const watts=side==='ac'?55:30;
   assert.equal(receipts.at(-1).acceptedW,watts);
   assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp'),[{kind:'tdp',side,watts}]);
   assert.deepEqual(writes,[]);
  }finally{stop();}
 }
});
await check('resident TDP: unreadable profiles allow only a confirmed desktop',async()=>{
 for(const side of ['ac','dc'])for(const gameReady of [true,false])for(const gameActive of [true,false]){
  const f=fixture({mode:'auto',side,gameActive,ports:{gameReady,initialCustom:{version:2,entries:{},rtss:{}}}});
  const allowed=gameReady&&!gameActive;
  assert.equal(await f.reconcileResidentTdp(),allowed);
  assert.deepEqual(f.hardwareWrites,allowed?[{kind:'tdp',side,watts:side==='ac'?55:30}]:[]);
 }
});
await check('resident TDP: a confirmed desktop must remain current until the final write',async()=>{
 for(const side of ['ac','dc'])for(const change of ['launch','lost-readiness','unchanged']){
  let dispatches=0;
  const f=fixture({mode:'auto',side,gameActive:false,ports:{
   gameReady:true,initialCustom:{version:2,entries:{},rtss:{}},
   beforeTdpWrite(){
    dispatches++;
    if(change==='launch')f.setGame({pid:101,processCreated:'99',path:'C:/game.exe',name:'game.exe'});
    if(change==='lost-readiness')f.setGameReady(false);
   },
  }});
  const expected=change==='unchanged';
  assert.equal(await f.reconcileResidentTdp(),expected);
  assert.equal(dispatches,1,'the test must reach the final write boundary');
  assert.deepEqual(f.hardwareWrites,expected?[{kind:'tdp',side,watts:side==='ac'?55:30}]:[]);
 }
});
await check('boot performance: committed configuration is not an application receipt after a profile read failure',async()=>{
 for(const mode of ['global','steam','xbox','xbox-steam'])for(const failAt of [1,2,5,10]){
  let reads=0,prior;
  const f=fixture({mode:'auto',gameActive:true,dedicated:true,ports:{beforeCustomRead:()=>{
   if(++reads===failAt){prior=clone(f.hardwareWrites);throw Error('profile read interrupted');}
  }}});
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   const config=await f.schedule.loadPerformanceSchedule();
   config.controls.ac.tdp=42;
   const result=await f.schedule.applyPerformanceConfiguration(config,f.settings.rtss.frameRates,{
    withReceipt:true,startup:{generation:1,boot:'probe',mode,sourceRevision:0,revision:1}});
   assert.equal(f.settings.performanceSchedule.controls.ac.tdp,42);
   assert.equal(result.saved,true);
   assert.equal(result.applied,false);
   assert.equal(result.scope,'none');
   assert.equal(result.ownership,'none');
   assert.equal(reads,failAt);
   assert.deepEqual(f.hardwareWrites,prior);
  }finally{stop();}
 }
});
let freshSettingsCode,freshSettingsCompilation;
async function initialRepositorySettings(initial) {
 freshSettingsCode??=await compileSettingsConsumer(process.cwd(),{onCompiled:result=>{
  const pin=file=>{const bytes=fs.readFileSync(file);return {bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')}};
  freshSettingsCompilation={inputs:Object.fromEntries(Object.keys(result.metafile.inputs).filter(file=>file!=='<stdin>').map(file=>[file,pin(file)])),bundleSha256:crypto.createHash('sha256').update(result.outputFiles[0].text).digest('hex'),node:pin(process.execPath)};
 }});
 const repository=createSettingsFixture(freshSettingsCode,initial);
 return clone(await repository.repo.loadSettings());
}
for(const template of ['desktop','portable'])await check('TDP fresh: missing configuration '+template+' applies the same defaults shown by the panel',async()=>{
 const settings=await initialRepositorySettings(),f=fixture({ports:{initialSettings:settings,template}});
 const shown=await f.schedule.getContinuousPerformanceSnapshot('global'),watts=template==='desktop'?120:55;
 assert.equal(shown.bank.tdp,watts);assert.equal(shown.bank.tdpValid,undefined,'fresh repository defaults were mistaken for a damaged saved target');
 assert.equal(shown.bank.cpuValid,undefined);assert.equal(f.hardwareWrites.length,0,'reading the panel wrote hardware');
 const receipt=await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{restoreRemembered:true,withReceipt:true});
 assert.equal(receipt.applied,true);assert.equal(receipt.application.tdp.requested,shown.bank.tdp);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,shown.bank.tdp);
});
await check('TDP fresh: old untouched initial document resolves desktop120 after a cold restart',async()=>{
 const settings=await initialRepositorySettings({performanceSchedule:{version:2,configured:true,enabled:true,active:{ac:'elite',dc:'medium'},profiles:{}}});
 for(let restart=0;restart<2;restart++){
  const f=fixture({ports:{initialSettings:settings,template:'desktop'}}),shown=await f.schedule.getContinuousPerformanceSnapshot('global');
  assert.equal(shown.bank.tdp,120);assert.notEqual(shown.bank.tdpValid,false);
  assert.equal(await f.reconcileResidentTdp(),true);assert.equal(f.hardwareWrites.at(-1)?.watts,120);
 }
});
await check('TDP fresh: missing or malformed saved values remain paused and explicit120 repairs the displayed target',async()=>{
 for(const raw of [{configured:true,enabled:true},{configured:true,enabled:true,controls:{ac:{tdp:null}}},{version:2,configured:true,enabled:true,active:{ac:'elite',dc:'medium'},profiles:{},controls:null}]){
  const settings=await initialRepositorySettings({performanceSchedule:raw}),f=fixture({ports:{initialSettings:settings,template:'desktop'}});
  const shown=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(shown.bank.tdpValid,false);
  assert.equal(await f.reconcileResidentTdp(),false);assert.equal(f.hardwareWrites.length,0);
  const repaired=await f.schedule.updateContinuousPerformanceControls(shown.identity,{tdp:120,tdpCeiling:120});
  assert.equal(repaired.bank.tdpValid,undefined);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,120);
 }
});
await check('TDP fresh: saved55 stays55 on a desktop and saved OFF stays closed',async()=>{
 const raw={version:2,configured:true,enabled:true,controls:models.normalizeContinuousControls(undefined)};
 for(const suspended of [false,true]){
  const settings=await initialRepositorySettings({performanceSchedule:{...raw,suspended}}),f=fixture({ports:{initialSettings:settings,template:'desktop'}});
  const shown=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(shown.bank.tdp,55);
  assert.equal(await f.reconcileResidentTdp(),!suspended);
  if(suspended)assert.equal(f.hardwareWrites.length,0);else assert.equal(f.hardwareWrites.at(-1)?.watts,55);
 }
});
for (const dedicated of [false,true]) {
 await check((dedicated?'专属':'全局')+' 全局OFF保留预设，阻断AC/DC/换游戏与恢复',async()=>{
  const f=fixture({dedicated,mode:'auto'}),before=JSON.stringify(f.settings.performanceSchedule.controls);
  await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});const oldLease=f.ownerLease;
  await f.schedule.stopPerformanceScheduleAndUseWindowsBalanced();
  assert.equal(f.floating,false);assert.equal(f.settings.performanceSchedule.suspended,true);
  assert.equal(JSON.stringify(f.settings.performanceSchedule.controls),before);assert.equal(await oldLease(),false);
  f.effects.length=0;f.hardwareWrites.length=0;
  for(const side of ['ac','dc','ac']){f.sourceMode.value=side;assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true}),'none');assert.equal(await f.schedule.getPerformanceScheduleOwnership(),'none');assert.equal(await f.schedule.refreshPerformanceScheduleCoreMode(),false);}
  assert.deepEqual(f.hardwareWrites,[]);assert.deepEqual(f.effects,[]);
  const current=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(current.identity,{mode:'auto'});
  assert.equal(f.settings.performanceSchedule.suspended,false);assert.ok(f.effects.includes('start-float'));
 });
 await check((dedicated?'专属':'全局')+' 核心分界提交只改核心规则，不重放TDP/CPU/浮动',async()=>{
  const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:4,observedNotificationSequence:6,publicationRevision:1};
  const scopes=[];
  const f=fixture({dedicated,mode:'auto',ports:{lifecycle:ready,onScopedCoreWrite:scope=>scopes.push(clone(scope)),onScopedActivation:scope=>scopes.push(clone(scope))}});
  const stop=f.observePower();
  try{
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(f.readRuntimePower()?.observedNotificationSequence,ready.observedNotificationSequence);
   await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});
   f.publishRuntimePower({publicationRevision:2}); // A new local edit may use a metadata-only publication.
   f.hardwareWrites.length=0;f.effects.length=0;scopes.length=0;const snap=await f.schedule.getContinuousPerformanceSnapshot();
   await f.schedule.updateContinuousPerformanceControls(snap.identity,{auto:{coreSplit:60,coreHigh:'littleFirst',coreLow:'bigOnly'}});
   assert.ok(f.effects.includes('update-core-rules'));assert.ok(!f.effects.includes('stop-float'));assert.ok(!f.effects.includes('start-float'));
   assert.deepEqual(f.hardwareWrites.map(w=>w.kind),['core','active-scheme']);
   assert.deepEqual(scopes,[[2,4,6],[2,4,6]],'both writes must carry the current public power receipt');
  }finally{stop();}
  assert.equal(f.runtimePowerListenerCount(),0);
 });
}
for(const dedicated of [false,true])await check((dedicated?'专属':'全局')+' 核心规则被替换后不得覆盖当前浮动规则',async()=>{
 let replaced=false,replaceFile;
 const f=fixture({dedicated,mode:'auto',ports:{afterCustomWrite(path,files){
  if(!path.endsWith('game-custom.json'))return;
  replaceFile=()=>{
   const doc=JSON.parse(files.get(path));
   doc.entries['game.exe'].controls.ac.auto.coreLow='littleOnly';
   files.set(path,JSON.stringify(doc));replaced=true;
  };
 }}});
 const stop=f.observePower();
 let unsubscribe;
 try{
  await new Promise(resolve=>setImmediate(resolve));
  await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});
  const snap=await f.schedule.getContinuousPerformanceSnapshot();
  unsubscribe=dedicated?f.schedule.onGameCustomConfigChanged(()=>replaceFile?.()):
   f.schedule.onPerformanceScheduleChanged(config=>{
    if(config.controls.ac.auto.coreLow!=='bigOnly')return;
    const replacement=structuredClone(f.settings.performanceSchedule);
    replacement.controls.ac.auto.coreLow='littleOnly';
    f.settings.performanceSchedule=replacement;replaced=true;
   });
  f.effects.length=0;f.hardwareWrites.length=0;
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(snap.identity,{auto:{coreLow:'bigOnly',coreHigh:'littleFirst'}}),/outdated/);
  assert(replaced);
  assert(!f.effects.includes('update-core-rules'));
  assert.deepEqual(f.hardwareWrites,[]);
  assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).bank.auto.coreLow,'littleOnly');
 }finally{unsubscribe?.();stop();}
});
for(const [stage,boundary] of [['Native power receipt','new wake'],['active scheme','new wake'],['active scheme','same scope reopens'],['core topology','new wake'],['core topology','same scope reopens'],['submitted core write','new wake']])await check('core-only edit retires '+stage+' on '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:4,observedNotificationSequence:6,publicationRevision:1};
 const sameScope=boundary==='same scope reopens',inFlightWrite=stage==='submitted core write';
 const next=sameScope?{...ready,publicationRevision:3}:
  {...ready,generation:3,suspendSerial:5,observedNotificationSequence:7,publicationRevision:3};
 const scopes=[],ports={lifecycle:ready,onScopedCoreWrite:scope=>scopes.push(clone(scope))};
 const f=fixture({mode:'auto',ports}),stop=f.observePower();
 let edit,restore,release,aborts=0,restored;
 const probe=f.powerTerminals.detectCoreArchitecture;
 if(stage==='core topology')f.powerTerminals.detectCoreArchitecture=async()=>null;
 try{
  await turn();assert.equal(f.readRuntimePower()?.generation,2);
  await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});
  f.hardwareWrites.length=0;scopes.length=0;
  const snap=await f.schedule.getContinuousPerformanceSnapshot();
  const hold=signal=>{
   if(release)return;
   signal?.addEventListener('abort',()=>{aborts++},{once:true});
   return new Promise(resolve=>{release=resolve});
  };
  if(stage==='Native power receipt')ports.beforeSchedulePowerRead=hold;
  else if(stage==='core topology'){
   f.powerTerminals.detectCoreArchitecture=probe;
   ports.beforeArchitectureRead=hold;
  }else if(inFlightWrite){
   const write=f.powerTerminals.setCoreModeAc;
   f.powerTerminals.setCoreModeAc=async mode=>{await write(mode);await hold()};
  }else ports.beforeActiveSchemeRead=hold;
  edit=f.schedule.updateContinuousPerformanceControls(snap.identity,{auto:{coreSplit:11,coreHigh:'littleFirst',coreLow:'bigOnly'}});
  await turn();assert.equal(typeof release,'function','core update reached the gated step');
  assert.equal(f.settings.performanceSchedule.controls.ac.auto.coreSplit,11,'the settings transaction is already committed');
  f.publishRuntimePower({...next,phase:sameScope?'ready':'suspended',hardwareWritesAllowed:false,publicationRevision:2});
  await turn();assert.deepEqual(f.hardwareWrites.map(w=>w.kind),inFlightWrite?['core']:[],'retired edit sends no new writes while suspended');
  f.publishRuntimePower(next);
  const ownsWake=()=>f.readRuntimePower()?.generation===next.generation&&f.isPowerAdmitted(f.readRuntimePower());
  restore=f.schedule.restorePerformanceScheduleAfterWake('ac',false,ownsWake).then(value=>{restored=value;return value});
  await turn();
  if(inFlightWrite){
   assert.equal(restored,undefined,'an already submitted write must settle before the new owner');
   release();await edit;await turn();
  }
  assert.equal(restored,'settled','current public Ready must not wait for the retired core read');
  assert.equal(aborts,inFlightWrite?0:1,'retire only the old read even if the transport still produces a reply');
  const scope=[next.generation,next.suspendSerial,next.observedNotificationSequence];
  assert.deepEqual(scopes,inFlightWrite?[[2,4,6],scope]:[scope]);
  if(inFlightWrite)assert.deepEqual(f.hardwareWrites.map(w=>w.kind).slice(0,2),['core','tdp'],'no activation for the old core submission');
  assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,1);
  const writes=clone(f.hardwareWrites);release();await edit;await turn();
  assert.deepEqual(f.hardwareWrites,writes,'late read cannot apply the old core rule or replay the bank');
 }finally{release?.();stop();await Promise.allSettled([edit,restore]);}
 assert.equal(f.runtimePowerListenerCount(),0);
});
await check('平衡切换失败仍保持OFF，重试不重新启用；暂停时核心编辑只保存',async()=>{
 const f=fixture({mode:'auto'});f.setSwitchFailure(true);await assert.rejects(f.schedule.stopPerformanceScheduleAndUseWindowsBalanced(),/overlay rejected/);
 assert.equal(f.settings.performanceSchedule.suspended,true);assert.equal(await f.schedule.getPerformanceScheduleOwnership(),'none');
 const s=await f.schedule.getContinuousPerformanceSnapshot();f.hardwareWrites.length=0;await f.schedule.updateContinuousPerformanceControls(s.identity,{auto:{coreSplit:11}});assert.deepEqual(f.hardwareWrites,[]);
 f.setSwitchFailure(false);await f.schedule.stopPerformanceScheduleAndUseWindowsBalanced();assert.equal(f.settings.performanceSchedule.suspended,true);
});
await check('OFF立即拒绝迟到的旧bank，不等待保存完成才关门',async()=>{
 const f=fixture({mode:'auto'});await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});const lease=f.ownerLease;
 const stopping=f.schedule.stopPerformanceScheduleAndUseWindowsBalanced();assert.equal(await lease(),false);await stopping;
});
for(const dedicated of [false,true])for(const side of ['ac','dc']) {
  const label=(dedicated?'专属':'全局')+'/'+side;
  await check(label+' 手动读取与被动恢复重复20次不写硬件或设置',async()=>{
    const f=fixture({dedicated,side});const before=JSON.stringify(f.settings);
    await f.schedule.getContinuousPerformanceSnapshot();
    for(let i=0;i<20;i++)assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true}),'manual');
    assert.deepEqual(f.effects,[]);assert.equal(JSON.stringify(f.settings),before);
  });
  await check(label+' 手动无变化提交不重复下发',async()=>{
    const f=fixture({dedicated,side});let snap=await f.schedule.getContinuousPerformanceSnapshot();
    for(const patch of [{mode:'manual'},{tdp:snap.bank.tdp},{manual:{frequencyMHz:snap.bank.manual.frequencyMHz}},{}])snap=await f.schedule.updateContinuousPerformanceControls(snap.identity,patch);
    assert.deepEqual(f.effects,[]);
  });
  await check(label+' 用户实际调节一次仍下发且不启动浮动',async()=>{
    const f=fixture({dedicated,side});const snap=await f.schedule.getContinuousPerformanceSnapshot();
    const next=await f.schedule.updateContinuousPerformanceControls(snap.identity,{tdp:snap.bank.tdp-1});
    assert.equal(next.bank.tdp,snap.bank.tdp-1);assert.equal(f.effects.filter(x=>x==='tdp-'+side).length,1);
    assert.equal(f.effects.filter(x=>x==='cpu-'+side).length,1);assert(!f.effects.includes('start-float'));
    f.effects.length=0;await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});assert.deepEqual(f.effects,[]);
  });
  await check(label+' 自动模式被动恢复继续正常执行',async()=>{
    const f=fixture({dedicated,side,mode:'auto'});
    assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true}),'auto');
    assert(f.effects.includes('tdp-'+side));assert(f.effects.includes('cpu-'+side));assert(f.effects.includes('start-float'));
  });
}
await check('手动被动恢复只停止遗留自动浮动一次，不重设CPU/TDP',async()=>{
  const f=fixture({float:true});for(let i=0;i<5;i++)await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});
  assert.deepEqual(f.effects,['stop-float']);assert.equal(f.floating,false);
});
await check('AC自动/DC手动的恢复与归属按当前电源侧判断',async()=>{
  const f=fixture({mode:'auto'});f.settings.performanceSchedule.controls.dc.mode='manual';
  assert.equal(await f.schedule.getPerformanceScheduleOwnership(),'auto');f.sourceMode.value='dc';
  assert.equal(await f.schedule.getPerformanceScheduleOwnership(),'manual');
  await f.schedule.restorePerformanceScheduleIfConfigured('dc',{automaticOnly:true});assert.deepEqual(f.effects,[]);
});
await check('旧版手动配置被动恢复仍保持静态',async()=>{
  const f=fixture({legacy:true});assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true}),'manual');assert.deepEqual(f.effects,[]);
});
await check('显式启用/删除专属的原有恢复入口仍可应用手动参数',async()=>{
  const f=fixture();assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured(),'manual');assert(f.effects.includes('tdp-ac'));assert(f.effects.includes('cpu-ac'));
});
await check('dedicatedOnly在无专属时不接管全局',async()=>{
  const f=fixture({mode:'auto'});assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured('ac',{dedicatedOnly:true,automaticOnly:true}),'none');assert.deepEqual(f.effects,[]);
});
await check('启动/唤醒/方案变动/ACDC和常驻游戏恢复均显式限制自动模式',async()=>{
  const counts={};
  const assertAutomaticOnly=(node,ast,file)=>{
    const options=node.arguments[1];assert(options&&ts.isObjectLiteralExpression(options),file+' missing passive options');
    assert(options.properties.some(p=>ts.isPropertyAssignment(p)&&p.name.getText(ast)==='automaticOnly'&&p.initializer.kind===ts.SyntaxKind.TrueKeyword),file+' missing automaticOnly:true');
  };
  let wakeCalls=0;
  for(const file of ['src/App.vue','src/bridge/gamePolicyRuntime.ts']){
    const text=source(file),body=file.endsWith('.vue')?/<script\b[^>]*>([\s\S]*?)<\/script>/.exec(text)[1]:text;
    const ast=ts.createSourceFile(file+'.ts',body,ts.ScriptTarget.Latest,true);let count=0;
    function visit(node){if(ts.isCallExpression(node)){
      const callee=node.expression.getText(ast);
      if(callee==='restorePerformanceScheduleIfConfigured'){count++;assertAutomaticOnly(node,ast,file);}
      if(callee==='restorePerformanceScheduleAfterWake'){assert.equal(file,'src/App.vue');count++;wakeCalls++;}
    }ts.forEachChild(node,visit)}visit(ast);counts[file]=count;
  }
  assert.equal(counts['src/App.vue'],4);assert.equal(counts['src/bridge/gamePolicyRuntime.ts'],1);
  assert.equal(wakeCalls,1);
  const file='src/bridge/performanceSchedule.ts',ast=ts.createSourceFile(file,source(file),ts.ScriptTarget.Latest,true);
  const wake=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='restorePerformanceScheduleAfterWake'&&node.body);
  assert.equal(wake.length,1);
  let forwarded=0;
  function visitWake(node){if(ts.isCallExpression(node)&&node.expression.getText(ast)==='restorePerformanceScheduleUnsafe'){
    forwarded++;assertAutomaticOnly(node,ast,file);
  }ts.forEachChild(node,visitWake)}visitWake(wake[0].body);
  assert.equal(forwarded,1);
});
for(const dedicated of [false,true])await check((dedicated?'dedicated':'global')+' resident restores remembered manual policy once per side event; idle retries do not replay',async()=>{
 const f=fixture({dedicated}),flush=async()=>{for(let i=0;i<1500;i++)await Promise.resolve();for(const run of f.tasks.values())await run();for(let i=0;i<1500;i++)await Promise.resolve()};
 f.runtime.startGamePolicyRuntime();await flush();assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);
 for(const side of ['dc','ac','dc']){const begin=f.hardwareWrites.filter(w=>w.kind==='cpu').length;f.sourceMode.value=side;for(const callback of f.powerListeners)callback();await flush();const writes=f.hardwareWrites.filter(w=>w.kind==='cpu');assert.equal(writes.length,begin+1);assert.deepEqual(writes.at(-1).params.sides,[side]);}
 const count=f.hardwareWrites.length;for(let i=0;i<20;i++)for(const run of f.tasks.values())await run();await flush();assert.equal(f.hardwareWrites.length,count);
 f.runtime.stopGamePolicyRuntime();assert.equal(f.tasks.size,0);
});

const flushRuntime=async f=>{for(let i=0;i<1000;i++)await Promise.resolve();for(let attempt=0;attempt<2;attempt++){for(const run of f.tasks.values())await run();for(let i=0;i<200;i++)await Promise.resolve()}};
for(const boundary of ['new ready','new denial','stale receipt','incomplete receipt','same scope','retired read'])await check('resident direct power receipt: '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const initial={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const next={...initial,generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:3};
 let busy=true,started=0,release,scheduled;
 const reply=new Promise(resolve=>{release=resolve});
 const configScopes=[];
 const ports={lifecycle:initial,isQuickActionBusy:()=>busy,
  beforeRuntimePowerRead:()=>{if(++started===1&&boundary==='retired read')return reply},
  beforeCustomRead:()=>configScopes.push(f.readRuntimePower()?.observedNotificationSequence)};
 const f=fixture({dedicated:true,ports});const stopObservation=f.observePower();
 try{
  f.runtime.startGamePolicyRuntime();await turn();
  assert.equal(f.readRuntimePower()?.observedNotificationSequence,2);
  const run=f.tasks.get('game-policy-runtime-retry');assert.equal(typeof run,'function');
  ports.lifecycle=boundary==='new denial'?{...next,phase:'resuming',hardwareWritesAllowed:false}:
   boundary==='stale receipt'?{...initial,observedNotificationSequence:1}:
   boundary==='incomplete receipt'?{...initial,suspendSerial:undefined,publicationRevision:undefined}:
   boundary==='same scope'?{...initial,publicationRevision:3}:next;
  busy=false;
  scheduled=run();await turn();
  if(boundary==='retired read'){
   assert.equal(started,1);f.runtime.stopGamePolicyRuntime();release();await scheduled;await turn();
   assert.equal(f.readRuntimePower()?.observedNotificationSequence,2,'a retired task cannot contribute a receipt');
   assert.deepEqual(configScopes,[]);assert.deepEqual(f.hardwareWrites,[]);
  }else{
   await scheduled;
   if(boundary==='new denial'||boundary==='stale receipt'||boundary==='incomplete receipt'){
    const expected=boundary==='new denial'?3:2;
    assert.deepEqual({sequence:f.readRuntimePower()?.observedNotificationSequence,configScopes,writes:f.hardwareWrites},
     {sequence:expected,configScopes:[],writes:[]},'a denied or outdated receipt cannot proceed under cached Ready');
    if(boundary==='new denial')assert.equal(f.tasks.size,0,'hold the resident until current Ready');
    f.publishRuntimePower(boundary==='new denial'?{...next,publicationRevision:4}:
     boundary==='incomplete receipt'?{...initial,publicationRevision:3}:initial);
   }
   await flushRuntime(f);
   const expected=boundary==='new ready'||boundary==='new denial'?3:2;
   assert(configScopes.length>0&&configScopes.every(sequence=>sequence===expected),`settings accessed under wrong power scope: ${configScopes}`);
   assert.equal(f.readRuntimePower()?.observedNotificationSequence,expected);
   assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1,'the current policy applies exactly once');
  }
 }finally{release();f.runtime.stopGamePolicyRuntime();stopObservation();await scheduled;await turn();}
 assert.equal(f.tasks.size,0);assert.equal(f.runtimePowerListenerCount(),0);
});
for(const stage of ['power','settings','game config','power source','game identity'])await check('resident TDP direct power receipt: retire held '+stage+' read before successor',async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const initial={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const next={...initial,observedNotificationSequence:3,publicationRevision:3};
 let entered,release,oldResult,oldSignal;
 const readEntered=new Promise(resolve=>{entered=resolve;});
 const held=new Promise(resolve=>{release=resolve;});
 const hold=signal=>{oldSignal=signal;entered();return held;};
 const port={'power':'beforeSchedulePowerRead','settings':'beforeSettingsLoad','game config':'beforeCustomRead',
  'power source':'beforeReliablePowerModeRead','game identity':'beforePolicyGameRead'}[stage];
 const ports={lifecycle:initial};
 const f=fixture({mode:'auto',ports}),stopObservation=f.observePower();
 let old;
 try{
  await turn();assert.equal(f.readRuntimePower()?.observedNotificationSequence,2);
  ports[port]=stage==='game config'?(_path,options)=>hold(options.signal):hold;
  old=f.schedule.reconcilePerformanceScheduleTdp().then(result=>{oldResult=result;});
  await Promise.race([readEntered,turn().then(()=>assert.fail('TDP '+stage+' read did not start'))]);
  f.publishRuntimePower({...initial,publicationRevision:3});await turn();
  assert.equal(oldResult,undefined,'a publication-only update must preserve the current read');
  ports.lifecycle={...next,publicationRevision:4};ports[port]=undefined;
  f.publishRuntimePower(ports.lifecycle);await turn();
  assert.equal(f.readRuntimePower()?.observedNotificationSequence,3);
  assert.equal(oldResult,false,'retired TDP attempt must settle while its old reply is still held');
  if(stage==='power'||stage==='game config')assert.equal(oldSignal?.aborted,true);
  assert.equal(await f.schedule.reconcilePerformanceScheduleTdp(),true);
  assert.deepEqual(f.hardwareWrites.map(row=>row.kind),['tdp']);
  release();await turn();
  assert.equal(f.readRuntimePower()?.observedNotificationSequence,3);
  assert.deepEqual(f.hardwareWrites.map(row=>row.kind),['tdp']);
 }finally{release();await old;stopObservation();}
 assert.equal(f.runtimePowerListenerCount(),0);
});
await check('resident TDP direct power receipt: reentrant same scope readmission',async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const ports={lifecycle:ready},f=fixture({mode:'auto',ports});
 let nested=false,signal,result,old,release;
 const held=new Promise(resolve=>{release=resolve;});
 const stop=f.observePower(power=>{
  if(nested||!power.notificationPending)return;
  nested=true;f.publishRuntimePower({...ready,publicationRevision:4});
 });
 try{
  await turn();const initial=f.readRuntimePower();assert.equal(initial.generation,2);
  ports.beforeSchedulePowerRead=value=>{signal=value;return held;};
  old=f.schedule.reconcilePerformanceScheduleTdp().then(value=>{result=value;});
  await turn();assert(signal&&!signal.aborted);
  ports.beforeSchedulePowerRead=undefined;
  f.publishRuntimePower({...ready,notificationPending:true,publicationRevision:3});await turn();
  const current=f.readRuntimePower();assert(nested);
  assert.deepEqual([current.generation,current.suspendSerial,current.observedNotificationSequence],[2,2,2]);
  assert(current.admissionRevision>initial.admissionRevision);
  assert.equal(result,false,'same-scope readmission must retire the old TDP read before it returns');
  assert(signal.aborted);
  assert.equal(await f.schedule.reconcilePerformanceScheduleTdp(),true);
  release();await turn();assert.deepEqual(f.hardwareWrites.map(row=>row.kind),['tdp']);
 }finally{release();await old;stop();}
 assert.equal(f.runtimePowerListenerCount(),0);
});
for(const cut of ['before-commit','after-commit'])await check('resident TDP direct power receipt: settle dispatched config migration before successor ('+cut+')',async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const initial={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const next={...initial,observedNotificationSequence:3,publicationRevision:3};
 let enter,release,oldResult;
 const entered=new Promise(resolve=>{enter=resolve;});
 const held=new Promise(resolve=>{release=resolve;});
 const attempts=[],commits=[];
 const ports={lifecycle:initial,customDocuments:[],beforeCustomWriteCommit:(path)=>{
  attempts.push({path,publication:ports.lifecycle.publicationRevision});
  if(cut==='before-commit'&&attempts.length===1){enter();return held;}
 },afterCustomWrite:(path)=>{
  commits.push({path,publication:ports.lifecycle.publicationRevision});
  if(cut==='after-commit'&&commits.length===1){enter();return held;}
 }};
 const f=fixture({mode:'auto',ports}),stopObservation=f.observePower();
 const legacy={version:1,entries:{'remembered.exe':{displayName:'Remembered',enabled:false}},rtss:{}};
 f.settings.gameCustom=clone(legacy);
 let old;
 try{
  await turn();assert.equal(f.readRuntimePower()?.observedNotificationSequence,2);
  old=f.schedule.reconcilePerformanceScheduleTdp().then(result=>{oldResult=result;});
  await Promise.race([entered,turn().then(()=>assert.fail('config migration did not dispatch'))]);
  assert.equal(attempts.length,1);
  assert.equal(commits.length,cut==='before-commit'?0:1);
  ports.lifecycle=next;f.publishRuntimePower(next);await turn();
  assert.equal(f.readRuntimePower()?.observedNotificationSequence,3);
  assert.equal(oldResult,undefined,'scope retirement cannot drop a dispatched migration');
  assert.equal(await f.schedule.reconcilePerformanceScheduleTdp(),false,'the successor must not pass an issued migration');
  assert.deepEqual(f.hardwareWrites,[]);
  assert.deepEqual(f.settings.gameCustom,legacy,'do not clear legacy data before the write settles');
  release();await old;
  assert.equal(oldResult,false);assert.deepEqual(f.hardwareWrites,[]);
  if(cut==='before-commit')assert.deepEqual(f.settings.gameCustom,legacy,'native must refuse the stale atomic replacement');
  assert.equal(await f.schedule.reconcilePerformanceScheduleTdp(),true);
  assert.deepEqual(attempts.map(item=>item.publication),cut==='before-commit'?[2,3]:[2]);
  assert.deepEqual(commits,[{path:attempts[0].path,publication:cut==='before-commit'?3:2}]);
  assert.deepEqual(f.settings.gameCustom.entries,{});
  const standalone=await f.newSchedule().loadGameCustomConfig('read-only',{requireReady:true});
  assert.equal(standalone.entries['remembered.exe'].displayName,'Remembered');
  assert.equal(standalone.entries['remembered.exe'].enabled,false);
  assert.deepEqual(f.hardwareWrites.map(row=>row.kind),['tdp']);
 }finally{release();await old;stopObservation();}
 assert.equal(f.runtimePowerListenerCount(),0);
});
for(const boundary of ['new ready','stale receipt','incomplete receipt','same scope'])await check('resident TDP direct power receipt: '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const initial={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const next={...initial,generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:3};
 const ports={lifecycle:initial};
 const f=fixture({mode:'auto',ports});const stopObservation=f.observePower();
 try{
  await turn();assert.equal(f.readRuntimePower()?.observedNotificationSequence,2);
  ports.lifecycle=boundary==='new ready'?next:boundary==='stale receipt'?{...initial,observedNotificationSequence:1}:boundary==='incomplete receipt'?{...initial,suspendSerial:undefined,publicationRevision:undefined}:initial;
  const attempt=await f.schedule.reconcilePerformanceScheduleTdp(()=>f.readRuntimePower()?.observedNotificationSequence===2);
  const expected=boundary==='new ready'?3:2;
  assert.deepEqual({sequence:f.readRuntimePower()?.observedNotificationSequence,attempt,kinds:f.hardwareWrites.map(write=>write.kind)},
   {sequence:expected,attempt:boundary==='same scope',kinds:boundary==='same scope'?['tdp']:[]});
  if(boundary==='stale receipt')f.publishRuntimePower(initial);
  if(boundary==='incomplete receipt')f.publishRuntimePower({...initial,publicationRevision:3});
  if(boundary!=='same scope')assert.equal(await f.schedule.reconcilePerformanceScheduleTdp(()=>f.readRuntimePower()?.observedNotificationSequence===expected),true);
  assert.deepEqual(f.hardwareWrites.map(write=>write.kind),['tdp'],'exactly one write from the current TDP attempt');
 }finally{stopObservation();}
 assert.equal(f.runtimePowerListenerCount(),0);
});
for(const advance of [false,true])await check('wake bank activation scope: '+(advance?'Native advances before dispatch':'current receipt'),async()=>{
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:4,observedNotificationSequence:6,publicationRevision:1};
 const next={...ready,generation:3,suspendSerial:5,observedNotificationSequence:7,publicationRevision:2};
 const f=fixture({mode:'auto',ports:{lifecycle:ready,heterogeneous:false}}),stop=f.observePower();
 let authority=[2,4,6];const attempts=[];
 const apply=f.powerTerminals.setActiveScheme;
 const activate=async(guid,scope)=>{
  attempts.push(clone(scope));
  if(advance&&attempts.length===1)authority=[3,5,7]; // Native reopens before Renderer receives the publication.
  if(scope&&JSON.stringify(scope)!==JSON.stringify(authority))throw new Error('power policy write scope expired');
  return apply(guid);
 };
 f.powerTerminals.setActiveScheme=guid=>activate(guid);
 f.powerTerminals.setActiveSchemeForPowerScope=activate;
 f.powerTerminals.detectCoreArchitecture=async()=>({heterogeneous:false});
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const restore=state=>f.schedule.restorePerformanceScheduleAfterWake('ac',false,()=>f.readRuntimePower()?.generation===state.generation&&f.isPowerAdmitted(f.readRuntimePower()));
  const first=await restore(ready);
  const activationCount=()=>f.hardwareWrites.filter(w=>w.kind==='active-scheme').length;
  assert.equal(activationCount(),advance?0:1,'a superseded activation must not reach Windows');
  assert.deepEqual(attempts,[[2,4,6]],'the activation after CPU apply must carry the original public receipt');
  assert.equal(first,advance?'unconfirmed':'settled');
  if(advance){
   f.publishRuntimePower(next);
   assert.equal(await restore(next),'settled');
   assert.deepEqual(attempts,[[2,4,6],[3,5,7]]);
   assert.equal(activationCount(),1);
  }
 }finally{stop();}
 assert.equal(f.runtimePowerListenerCount(),0);
});
for (const boundary of ['queued bank', 'CPU receipt', 'activation receipt']) await check('continuous bank retires '+boundary+' on same-scope Ready',async()=>{
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:4,observedNotificationSequence:6,publicationRevision:1};
 const revisions=[];
 let release,entered,hold=true;
 const gate=new Promise(resolve=>{release=resolve}), started=new Promise(resolve=>{entered=resolve});
 const holdOnce=async()=>{if(hold){hold=false;entered();await gate;}};
 const ports={lifecycle:ready,
  afterCpuWrite:async(_params,power)=>{revisions.push(['cpu',power]);if(boundary==='CPU receipt')await holdOnce();},
  beforeCpuWrite:async()=>{if(boundary==='queued bank')await holdOnce();},
  onScopedActivation:(scope,publication)=>revisions.push(['activation',{scope:[...scope],publication}])};
 const f=fixture({mode:'auto',ports}),off=f.observePower();
 const activate=f.powerTerminals.setActiveScheme;
 f.powerTerminals.setActiveScheme=async scheme=>{await activate(scheme);if(boundary==='activation receipt')await holdOnce();};
 const restore=()=>f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true,withReceipt:true}).catch(error=>error);
 const owner=publication=>({scope:[2,4,6],publication});
 try {
  await new Promise(resolve=>setImmediate(resolve));
  const old=restore();await started;
  const queued=boundary==='queued bank'?restore():null;
  f.publishRuntimePower({notificationPending:true,publicationRevision:2});
  f.publishRuntimePower({notificationPending:false,publicationRevision:3});
  release();
  assert.equal((await old).applied??false,false);
  if(queued)assert.equal((await queued).applied??false,false);
  assert.deepEqual(revisions,boundary==='queued bank'?[]:boundary==='CPU receipt'?[['cpu',owner(1)]]:[['cpu',owner(1)],['activation',owner(1)]]);
  assert.equal(f.floating,false);
  revisions.length=0;
  assert.equal((await restore()).applied,true);
  assert.deepEqual(revisions,[['cpu',owner(3)],['activation',owner(3)],['activation',owner(3)]]);
 }finally{release();off();}
});
for(const boundary of ['timer after wake','new receipt','old receipt','wake during core write','same scope reopens during core write','same scope reopens during activation','same scope'])await check('delayed core refresh power scope: '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const next={...ready,generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:3};
 const scopes=[];
 const ports={lifecycle:ready,onScopedCoreWrite:(scope,revision)=>scopes.push([...scope,revision]),onScopedActivation:(scope,revision)=>scopes.push([...scope,revision])};
 const f=fixture({mode:'auto',ports});const stop=f.observePower();
 const reopen=()=>{f.publishRuntimePower({...ready,notificationPending:true,publicationRevision:3});f.publishRuntimePower({...ready,publicationRevision:4});};
 try{
  await turn();assert.equal(f.readRuntimePower()?.generation,2);
  if(boundary==='timer after wake')f.publishRuntimePower(next);
  if(boundary==='new receipt')ports.lifecycle=next;
  if(boundary==='old receipt')ports.lifecycle={...ready,observedNotificationSequence:1};
  if(boundary==='wake during core write'){
   const write=f.powerTerminals.setCoreModeAc;
   f.powerTerminals.setCoreModeAc=async mode=>{await write(mode);f.publishRuntimePower(next)};
  }
  if(boundary==='same scope reopens during core write'){
   const write=f.powerTerminals.setCoreModeAc;
   f.powerTerminals.setCoreModeAc=async mode=>{await write(mode);reopen()};
  }
  if(boundary==='same scope reopens during activation'){
   const write=f.powerTerminals.setActiveScheme;
   f.powerTerminals.setActiveScheme=async guid=>{await write(guid);reopen()};
  }
  const accepted=await f.schedule.refreshPerformanceScheduleCoreMode([2,2,2],2);
  const expected=['same scope','same scope reopens during activation'].includes(boundary)?['core','active-scheme']:boundary.endsWith('during core write')?['core']:[];
  assert.deepEqual({accepted,kinds:f.hardwareWrites.map(row=>row.kind),generation:f.readRuntimePower()?.generation},
   {accepted:boundary==='same scope',kinds:expected,generation:boundary.startsWith('same scope')||boundary==='old receipt'?2:3});
  assert.deepEqual(scopes,expected.map(()=>[2,2,2,2]),'both native requests carry the original scope and publication');
 }finally{stop();}
 assert.equal(f.runtimePowerListenerCount(),0);
});
for(const side of ['ac','dc'])for(const outcome of ['limited','full','rejected','invalid','changed','floating','float-rejected','revoked','below-minimum'])
await check('delayed core watts '+side+' '+outcome,async()=>{
 const lifecycle={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const floating=['floating','float-rejected','revoked'].includes(outcome);
 const ports={lifecycle,tdpMinimum:2};
 const f=fixture({side,mode:'auto',ports}),stop=f.observePower();
 const bank=f.settings.performanceSchedule.controls[side];
 Object.assign(bank,{tdp:30,tdpCeiling:35});
 Object.assign(bank.auto,{saving:floating?'medium':'none',coreSplit:15,coreLow:'littleOnly',coreHigh:'bigOnly'});
 if(outcome==='invalid')bank.tdpValid=false;
 const write=f.powerTerminals.setTdp;
 f.powerTerminals.setTdp=(side,w,opts)=>['rejected','float-rejected'].includes(outcome)?false:write(side,w,{...opts,onAccepted:()=>opts.onAccepted(outcome==='full'?30:12)});
 try{
  await new Promise(resolve=>setImmediate(resolve));
  await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true,restoreRemembered:true});
  const mode=outcome==='full'?'only-big':'only-small';
  const initial=['limited','full','changed','floating','revoked','below-minimum'].includes(outcome);
  assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='core'),initial?[{kind:'core',side,mode}]:[],'initial command');
  assert.equal(f.floating,floating);
  if(outcome==='revoked')f.ownerLease.revoke();
  if(outcome==='below-minimum')ports.tdpMinimum=14;
  f.hardwareWrites.length=0;
  if(outcome==='changed')f.settings.performanceSchedule.controls[side].tdp=24;
  const refreshed=await f.schedule.refreshPerformanceScheduleCoreMode([2,2,2],2);
  const expected=['limited','full','floating'].includes(outcome);
  assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='core'),expected?[{kind:'core',side,mode}]:[],'delayed command');
  assert.equal(refreshed,expected);
  assert.deepEqual(f.hardwareWrites.map(w=>w.kind),expected?['core','active-scheme']:[]);
  assert.equal(f.settings.performanceSchedule.controls[side].tdp,outcome==='changed'?24:30);
 }finally{stop();}
});
for(const side of ['ac','dc'])for(const crossing of ['edge','pending','recovered','confirmed','in-flight','replaced'])
await check('delayed core dwell '+side+' '+crossing,async()=>{
 const lifecycle={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 let now=100000,tick;
 const ports={lifecycle,profileReadNow:()=>now,onFloatCore:callback=>{tick=callback}};
 const f=fixture({side,mode:'auto',ports}),stop=f.observePower();
 const bank=f.settings.performanceSchedule.controls[side];
 Object.assign(bank,{tdp:17,tdpCeiling:35});
 Object.assign(bank.auto,{saving:'aggressive',coreSplit:15,coreLow:'littleOnly',coreHigh:'bigOnly'});
 const commands=()=>f.hardwareWrites.filter(w=>w.kind==='core').map(w=>w.mode);
 try{
  await new Promise(resolve=>setImmediate(resolve));
  await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true,restoreRemembered:true});
  assert.equal(typeof tick,'function');
  assert.deepEqual(commands(),['only-big']);
  now+=2000;await tick(crossing==='edge'?15:13);
  if(crossing==='in-flight'){
   let entered,release;
   const submitted=new Promise(resolve=>{entered=resolve}),hold=new Promise(resolve=>{release=resolve});
   const write=f.powerTerminals.setCoreModeForPowerScope;
   f.powerTerminals.setCoreModeForPowerScope=async(...args)=>{
    await write(...args);
    if(args[1]==='only-small'&&entered){entered();entered=null;await hold;}
   };
   now+=8000;
   const change=tick(13);
   try{
    await Promise.race([submitted,change.then(()=>{throw Error('transition did not dispatch')})]);
    assert.equal(await f.schedule.refreshPerformanceScheduleCoreMode([2,2,2],2),false);
    assert.deepEqual(commands(),['only-big','only-small']);
   }finally{release();await change;}
   return;
  }
  if(crossing==='replaced'){
   f.settings.performanceSchedule.controls[side].auto.coreHigh='littleFirst';
   assert.equal(await f.schedule.refreshPerformanceScheduleCoreMode([2,2,2],2),false);
   assert.deepEqual(commands(),['only-big']);
   return;
  }
  if(crossing==='recovered')await tick(17);
  if(crossing==='confirmed'){now+=8000;await tick(13);}
  assert.deepEqual(commands(),crossing==='confirmed'?['only-big','only-small']:['only-big']);
  now+=1000;
  f.hardwareWrites.length=0;
  assert.equal(await f.schedule.refreshPerformanceScheduleCoreMode([2,2,2],2),true);
  assert.deepEqual(commands(),[crossing==='confirmed'?'only-small':'only-big'],'refresh must preserve the confirmed core interval');
  assert.deepEqual(f.hardwareWrites.map(w=>w.kind),['core','active-scheme']);
  f.hardwareWrites.length=0;
  now+=7000;await tick(crossing==='edge'?15:13);
  assert.deepEqual(commands(),crossing==='pending'?['only-small']:[],'refresh must not reset the pending transition');
 }finally{stop();}
});
for(const side of ['ac','dc'])for(const stage of ['late','rejected','retired','overlap','side','game','settings','retry'])
await check('delayed core handoff '+side+' '+stage,async()=>{
 const lifecycle={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 let now=100000,tick,reads=0;
 const ports={lifecycle,profileReadNow:()=>now,onFloatCore:callback=>{tick=callback}};
 const f=fixture({side,mode:'auto',ports}),stop=f.observePower();
 const bank=f.settings.performanceSchedule.controls[side];
 Object.assign(bank,{tdp:17,tdpCeiling:35});
 Object.assign(bank.auto,{saving:'aggressive',coreSplit:15,coreLow:'littleOnly',coreHigh:'bigOnly'});
 f.powerTerminals.detectCoreArchitecture=async()=>{
  reads++;
  return stage==='overlap'||stage==='retry'||reads>2?{detected:true,heterogeneous:true}:null;
 };
 const commands=()=>f.hardwareWrites.filter(w=>w.kind==='core').map(w=>w.mode);
 const refresh=()=>f.schedule.refreshPerformanceScheduleCoreMode([2,2,2],2);
 try{
  await new Promise(resolve=>setImmediate(resolve));
  await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true,restoreRemembered:true});
  assert.equal(typeof tick,'function');
  assert.deepEqual(commands(),stage==='overlap'||stage==='retry'?['only-big']:[]);
  if(['side','game','settings'].includes(stage)){
   f.hardwareWrites.length=0;
   ports.onScopedCoreWrite=()=>{
    if(stage==='side')f.sourceMode.value=side==='ac'?'dc':'ac';
    if(stage==='game')f.setGame({pid:312,processCreated:'born312',name:'other.exe',path:'C:/other.exe'});
    if(stage==='settings')ports.generation=2;
   };
   assert.equal(await refresh(),false);
   assert.deepEqual(f.hardwareWrites.map(w=>w.kind),['core'],'no activation after replacement');
   return;
  }
  if(stage==='retry'){
   const activate=f.powerTerminals.setActiveSchemeForPowerScope;
   f.powerTerminals.setActiveSchemeForPowerScope=async()=>{throw Error('rejected')};
   now+=3000;assert.equal(await refresh(),false);
   f.powerTerminals.setActiveSchemeForPowerScope=activate;
   now+=1000;await tick(13);now+=7000;await tick(13);
   assert.deepEqual(commands(),['only-big','only-big','only-small'],'failed refresh must release the resident writer');
   return;
  }
  if(stage==='overlap'){
   now+=2000;await tick(13);
   let enter,release;
   const entered=new Promise(r=>{enter=r}),hold=new Promise(r=>{release=r});
   const write=f.powerTerminals.setCoreModeForPowerScope;
   f.powerTerminals.setCoreModeForPowerScope=async(...args)=>{
    if(args[1]==='only-big'){enter();await hold;}
    await write(...args);
   };
   now+=1000;
   const pending=refresh();
   try{
    await Promise.race([entered,pending.then(()=>{throw Error('no delayed dispatch')})]);
    now+=7000;await tick(13);
    assert.deepEqual(commands(),['only-big'],'no competing writes during delayed refresh');
   }finally{release();await pending;}
   await tick(13);
   assert.deepEqual(commands(),['only-big','only-big','only-small']);
   return;
  }
  now+=3000;
  if(stage==='rejected')f.powerTerminals.setActiveSchemeForPowerScope=async()=>{throw Error('activation rejected')};
  if(stage==='retired')ports.onScopedActivation=()=>f.publishRuntimePower({...lifecycle,publicationRevision:3});
  assert.equal(await refresh(),stage==='late');
  assert.deepEqual(commands(),['only-big']);
  now+=2000;await tick(13);
  assert.deepEqual(commands(),['only-big'],'first observation cannot skip dwell');
  now+=8000;await tick(13);
  assert.deepEqual(commands(),stage==='late'?['only-big','only-small']:['only-big']);
  assert.equal(reads,3,'no topology polling from float');
 }finally{stop();}
});
await check('delayed core refresh does not confirm a scheme switched away during the write',async()=>{
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 let activations=0;
 const f=fixture({mode:'auto',ports:{lifecycle:ready,onScopedActivation:()=>activations++}}),stop=f.observePower();
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const write=f.powerTerminals.setCoreModeAc;
  f.powerTerminals.setCoreModeAc=async mode=>{
   await write(mode);
   await f.powerTerminals.setActiveScheme('test-balanced');
  };
  assert.equal(await f.schedule.refreshPerformanceScheduleCoreMode([2,2,2],2),false);
  assert.equal(f.activeScheme,'test-balanced');
  assert.equal(activations,0);
  assert.deepEqual(f.hardwareWrites.map(w=>w.kind),['core','active-scheme']);
 }finally{stop();}
});
for(const [stage,boundary] of [['snapshot core capability','new wake'],['architecture','new wake'],['Native power receipt','new wake'],['active scheme','same scope reopens'],['activation read','new wake']])await check('delayed core refresh queue retires '+stage+' on '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:4,observedNotificationSequence:6,publicationRevision:1};
 const sameScope=boundary==='same scope reopens',afterWrite=stage==='activation read';
 const next=sameScope?{...ready,publicationRevision:3}:
  {...ready,generation:3,suspendSerial:5,observedNotificationSequence:7,publicationRevision:3};
 const scopes=[],ports={lifecycle:ready,onScopedCoreWrite:scope=>scopes.push(['core',...scope]),onScopedActivation:scope=>scopes.push(['activation',...scope])};
 const f=fixture({mode:'auto',ports}),stop=f.observePower();
 let refresh,restore,release,aborts=0,schemeReads=0,restored,refreshed;
 try{
  await turn();assert.equal(f.readRuntimePower()?.observedNotificationSequence,6);
  const hold=signal=>{
   if(release)return;
   signal?.addEventListener('abort',()=>{aborts++},{once:true});
   return new Promise(resolve=>{release=resolve});
  };
  if(stage==='snapshot core capability')ports.beforeRestoreCoreRead=hold;
  else if(stage==='architecture')ports.beforeArchitectureRead=hold;
  else if(stage==='Native power receipt')ports.beforeSchedulePowerRead=hold;
  else ports.beforeActiveSchemeRead=signal=>{if(!afterWrite||++schemeReads===2)return hold(signal)};
  refresh=f.schedule.refreshPerformanceScheduleCoreMode([2,4,6],1).then(value=>{refreshed=value;return value});
  await turn();assert.equal(typeof release,'function','delayed core refresh reached the selected read');
  assert.deepEqual(f.hardwareWrites.map(w=>w.kind),afterWrite?['core']:[]);
  f.publishRuntimePower({...next,phase:sameScope?'ready':'suspended',hardwareWritesAllowed:false,publicationRevision:2});
  await turn();
  f.publishRuntimePower(next);
  const ownsWake=()=>f.readRuntimePower()?.publicationRevision===next.publicationRevision&&f.isPowerAdmitted(f.readRuntimePower());
  restore=f.schedule.restorePerformanceScheduleAfterWake('ac',false,ownsWake).then(value=>{restored=value;return value});
  await turn();
  assert.equal(restored,'settled','current public Ready must not wait for the retired core refresh read');
  assert.equal(refreshed,false);assert.equal(aborts,1);
  const scope=[next.generation,next.suspendSerial,next.observedNotificationSequence];
  assert.deepEqual(scopes,[...(afterWrite?[['core',2,4,6]]:[]),['activation',...scope],['core',...scope],['activation',...scope]],'only the new wake activates after CPU and core policy');
  assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,1);
  const writes=clone(f.hardwareWrites);release();await turn();
  assert.deepEqual(f.hardwareWrites,writes,'late reply cannot send more writes');
 }finally{release?.();stop();await Promise.allSettled([refresh,restore]);}
 assert.equal(f.runtimePowerListenerCount(),0);
});
for(const boundary of ['new ready before push','old read after suspend','same scope','last power source read retired','last Native receipt retired','four current mismatches','same-scope readmission'])await check('App AC/DC restore direct receipt: '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const ready={known:true,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
 const next={...ready,generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:3};
 const ports={lifecycle:ready},f=fixture({mode:'auto',ports}),timers=new Map(),restores=[],reconciled=[];
 let id=0,resolveRead,resolveSide,sideReads=0;
 const lateSide=boundary==='last power source read retired',lateReceipt=boundary==='last Native receipt retired';
 const inconclusive=boundary==='four current mismatches';
 const readmission=boundary==='same-scope readmission';
 const raw=source('src/App.vue'),script=/<script setup[^>]*>([\s\S]*?)<\/script>/.exec(raw)[1];
 const ast=ts.createSourceFile('App.vue.ts',script,ts.ScriptTarget.Latest,true);
 const variables=['POWER_CHANGE_RETRY_DELAYS_MS','powerChangeRestore','powerChangeRestoreScope','powerChangeRestoreTimer'];
 const functions=['clearPowerChangeRestoreTimer','samePowerChangeRestoreScope','continuePowerChangePerformanceRestore','observePowerChangePerformanceRestore','schedulePowerChangePerformanceRestore'];
 const nodes=ast.statements.filter(node=>ts.isFunctionDeclaration(node)?functions.includes(node.name?.text):
  ts.isVariableStatement(node)&&node.declarationList.declarations.some(item=>variables.includes(item.name.getText(ast))));
 assert.equal(nodes.length,variables.length+functions.length);
 const power=evaluatePerformanceModule(nodes.map(node=>node.getText(ast)).join('\n')+'\nexport {observePowerChangePerformanceRestore,schedulePowerChangePerformanceRestore};',{}, {
  window:{setTimeout:(run,ms)=>{timers.set(++id,{run,ms});return id},clearTimeout:key=>timers.delete(key)},
  getSharedPowerLifecycle:f.readRuntimePower,beginSharedPowerLifecycleReadback:f.beginPowerReadback,
  isSharedPowerLifecycleAdmitted:f.isPowerAdmitted,
  sharedPowerOperationKey:f.sharedPowerOperationKey,
  sharedPowerWriteScope:f.powerWriteScope,
  powerLifecycle:{get:async()=>((boundary==='old read after suspend'||lateReceipt)&&!resolveRead)?
   await new Promise(resolve=>{resolveRead=resolve}):ports.lifecycle},
  detectPowerModeReliable:async()=>{
   ++sideReads;
   if(readmission&&sideReads===1)return await new Promise(resolve=>{resolveSide=resolve});
   if(inconclusive||(lateSide||lateReceipt)&&sideReads<=3)return 'ac';
   if(lateSide&&sideReads===4)return await new Promise(resolve=>{resolveSide=resolve});
   return 'dc';
  },reconcileRememberedPowerScheme:async (current,scope)=>{
   assert(current());reconciled.push({scope,expected:f.powerWriteScope(f.readRuntimePower())});return 'auto';
  },
  restorePerformanceScheduleIfConfigured:async (side,options)=>{assert(options.ownsPowerRequest());restores.push({side,generation:f.readRuntimePower().generation})},
 });
 const stopPrior=readmission?f.observePower(state=>{
  if(state.notificationPending)f.publishRuntimePower({...ready,publicationRevision:4});
 }):()=>{};
 const stop=f.observePower(power.observePowerChangePerformanceRestore,{observeNotificationSequence:true,observeSuspendSerial:true});
 const tick=async()=>{const entry=timers.entries().next().value;assert(entry,'missing original restore timer');timers.delete(entry[0]);entry[1].run();await turn()};
 try{
  await turn();assert.equal(f.readRuntimePower()?.generation,2);
  power.schedulePowerChangePerformanceRestore('dc');
  if(boundary==='new ready before push')ports.lifecycle=next;
  if(lateSide||lateReceipt||inconclusive) {
   for(const delay of [0,250,750,1500]) {
    assert.equal([...timers.values()][0]?.ms,delay,'original observation backoff');
    await tick();
   }
   assert.equal(sideReads,4);assert.deepEqual(restores,[]);
   if(lateSide||lateReceipt) {
    assert.equal(typeof (lateSide?resolveSide:resolveRead),'function');
    f.publishRuntimePower({...next,phase:'resuming',hardwareWritesAllowed:false});
    assert.equal(timers.size,0,'no retry while the public scope is closed');
   }
   f.publishRuntimePower({...next,publicationRevision:4});
   if(inconclusive) {
    assert.equal(timers.size,0,'four current mismatches exhaust the original budget even across a wake');
    assert.deepEqual(restores,[]);return;
   }
   assert.equal([...timers.values()][0]?.ms,1500,'Ready must recover the last uncommitted observation');
   await tick();
   resolveSide?.('dc');resolveRead?.(ready);await turn();
   assert.equal(sideReads,5,'old completion must not schedule another observation');
  }else await tick();
  if(readmission){
   assert.equal(typeof resolveSide,'function');
   f.publishRuntimePower({publicationRevision:3,notificationPending:true});
   assert.equal([...timers.values()][0]?.ms,0,'same-scope readmission must regain the unspent observation');
   await tick();
   resolveSide('dc');await turn();
   assert.equal(sideReads,2,'stale source reply must not spend another slot');
  }
  if(boundary==='new ready before push'){
   assert.deepEqual({generation:f.readRuntimePower()?.generation,restores}, {generation:3,restores:[]});
   assert.equal(timers.size,1);await tick();
  }
  if(boundary==='old read after suspend'){
   assert.equal(typeof resolveRead,'function');f.publishRuntimePower({...next,phase:'resuming',hardwareWritesAllowed:false});
   resolveRead(ready);await turn();assert.equal(timers.size,0);assert.deepEqual(restores,[]);
   f.publishRuntimePower({...next,publicationRevision:4});await tick();
  }
  assert.deepEqual(restores,[{side:'dc',generation:boundary==='same scope'||readmission?2:3}]);assert.equal(timers.size,0);
  assert.equal(reconciled.length,1);
  assert.deepEqual(reconciled[0].scope,reconciled[0].expected,'AC/DC reconciliation must enter the cancellable public scope');
 }finally{resolveSide?.('dc');resolveRead?.(ready);stop();stopPrior();}
 assert.equal(f.runtimePowerListenerCount(),0);
});
for(const boundary of ['notification','coalesced ready','stop','reentrant ready'])await check('resident policy power read releases scheduler on '+boundary,async()=>{
 const settle=async()=>{for(let i=0;i<1000;i++)await Promise.resolve()};
 let busy=true,started=0,aborts=0,done=false,release;
 const reply=new Promise(resolve=>{release=resolve});
 const ports={isQuickActionBusy:()=>busy,lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1},
  beforeRuntimePowerRead:signal=>{
   if(++started!==1)return;
   return new Promise((resolve,reject)=>{
    const abort=()=>{
     aborts++;
     if(boundary==='reentrant ready')f.publishRuntimePower({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,publicationRevision:4,observedNotificationSequence:3});
     reject(Error('fixture IPC read retired'));
    };
    signal?.addEventListener('abort',abort,{once:true});
    void reply.then(()=>{signal?.removeEventListener('abort',abort);resolve()});
   });
  }};
 const f=fixture({dedicated:true,ports});let scheduled;
 try{
  f.runtime.startGamePolicyRuntime();await settle();
  assert(f.runtimePowerListenerCount()>0,'fixture delivers through the public subscription');
  const run=f.tasks.get('game-policy-runtime-retry');assert.equal(typeof run,'function');
  busy=false;scheduled=run().then(()=>{done=true});await settle();
  assert.equal(started,1);assert.equal(done,false);assert.equal(f.hardwareWrites.length,0);
  f.publishRuntimePower({publicationRevision:2});await settle();
  assert.equal(started,1);assert.equal(aborts,0);assert.equal(done,false);
  if(boundary==='stop')f.runtime.stopGamePolicyRuntime();
  else if(boundary==='reentrant ready')f.publishRuntimePower({phase:'suspending',hardwareWritesAllowed:false,notificationPending:true,publicationRevision:3,observedNotificationSequence:2,suspendSerial:2});
  else f.publishRuntimePower({publicationRevision:3,observedNotificationSequence:2,...(boundary==='coalesced ready'?{generation:2,suspendSerial:2}:{})});
  await settle();
  assert.equal(done,true,'scheduled reconcile must settle before old power IPC replies');
  assert.equal(aborts,1);
  const writes=clone(f.hardwareWrites);
  assert.equal(writes.filter(w=>w.kind==='cpu').length,boundary==='stop'?0:1,'the current policy must apply once after Ready');
  release();await scheduled;await settle();assert.deepEqual(f.hardwareWrites,writes);
 }finally{release();f.runtime.stopGamePolicyRuntime();await scheduled;await settle();}
 assert.equal(f.tasks.size,0);assert.equal(f.runtimePowerListenerCount(),0);
});
for(const boundary of ['notification','coalesced ready','stop','settings transaction'])await check('resident frame template read releases scheduler on '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 let busy=true,reads=0,done=false,release;
 const oldReply=new Promise(resolve=>{release=resolve});
 const ports={isQuickActionBusy:()=>busy,lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1},runtimeFrameReads:true,
  runtimeFrameTemplate:async()=>{if(++reads===1&&boundary!=='settings transaction'){await oldReply;return 'desktop';}return 'portable';},
  beforeSettingsRead:async key=>{if(key==='rtss'&&boundary==='settings transaction')await oldReply;}};
 const f=fixture({dedicated:true,ports});let scheduled;
 f.settings.rtss.templateDefaults=true;
 try{
  f.runtime.startGamePolicyRuntime();await turn();
  const run=f.tasks.get('game-policy-runtime-retry');assert.equal(typeof run,'function');
  busy=false;scheduled=run().then(()=>{done=true});await turn();
  const beforeReads=boundary==='settings transaction'?0:1;
  assert.equal(reads,beforeReads);assert.equal(done,false);assert.equal(f.hardwareWrites.length,0);
  f.publishRuntimePower({publicationRevision:2});await turn();
  assert.equal(reads,beforeReads);assert.equal(done,false,'diagnostic publication must not cancel the current read');
  if(boundary==='stop'||boundary==='settings transaction')f.runtime.stopGamePolicyRuntime();
  else f.publishRuntimePower({publicationRevision:3,observedNotificationSequence:2,...(boundary==='coalesced ready'?{generation:2,suspendSerial:2}:{})});
  await turn();
  if(boundary==='settings transaction'){
   assert.equal(done,false,'the settings transaction must retain its original wait');
   release();await scheduled;await turn();
   assert.equal(reads,0,'retired settings must not enter a new template probe');
   assert.deepEqual(f.hardwareWrites,[]);return;
  }
  assert.equal(done,true,'scheduled reconcile must return before retired frame settings reply');
  assert.equal(reads,boundary==='stop'?1:2);
  const writes=clone(f.hardwareWrites),core=clone(f.corePolicyCalls);
  assert.equal(writes.filter(w=>w.kind==='cpu').length,boundary==='stop'?0:1);
  release();await scheduled;await turn();
  assert.deepEqual(f.hardwareWrites,writes);assert.deepEqual(f.corePolicyCalls,core);
 }finally{release();f.runtime.stopGamePolicyRuntime();await scheduled;await turn();}
 assert.equal(f.tasks.size,0);assert.equal(f.runtimePowerListenerCount(),0);
});
for(const boundary of ['notification','coalesced ready'])await check('resident restore preparation releases schedule on '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 let busy=true,probes=0,aborts=0,done=false,release;
 const reply=new Promise(resolve=>{release=resolve});
 const ports={isQuickActionBusy:()=>busy,
  lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1},
  beforeRestoreCoreRead:async signal=>{
   if(++probes!==1)return;
   const abort=()=>{aborts++};
   signal?.addEventListener('abort',abort,{once:true});
   try { await reply; }
   finally { signal?.removeEventListener('abort',abort); }
  }};
 const f=fixture({dedicated:true,ports});let scheduled;
 try{
  f.runtime.startGamePolicyRuntime();await turn();
  const run=f.tasks.get('game-policy-runtime-retry');assert.equal(typeof run,'function');
  busy=false;scheduled=run().then(()=>{done=true});await turn();
  assert.equal(probes,1);assert.equal(done,false);assert(f.schedule.isPerformanceScheduleBusy());assert.equal(f.hardwareWrites.length,0);
  f.publishRuntimePower({publicationRevision:2});await turn();
  assert.equal(probes,1);assert.equal(aborts,0);assert.equal(done,false);
  f.publishRuntimePower({publicationRevision:3,observedNotificationSequence:2,...(boundary==='coalesced ready'?{generation:2,suspendSerial:2}:{})});
  await turn();
  assert.equal(done,true,'the original scheduled restore is still waiting on retired topology');
  assert.equal(aborts,1);assert(!f.schedule.isPerformanceScheduleBusy());assert.equal(f.hardwareWrites.length,0);
  await flushRuntime(f);
  const writes=clone(f.hardwareWrites);assert.equal(writes.filter(w=>w.kind==='cpu').length,1);
  release();await scheduled;await turn();assert.deepEqual(f.hardwareWrites,writes);
 }finally{release();f.runtime.stopGamePolicyRuntime();await scheduled;await turn();}
 assert.equal(f.tasks.size,0);assert.equal(f.runtimePowerListenerCount(),0);
});
await check('resident policy power read cancellation preserves an already dispatched CPU write',async()=>{
 const settle=async()=>{for(let i=0;i<1000;i++)await Promise.resolve()};
 let busy=true,release,done=false;
 const receipt=new Promise(resolve=>{release=resolve});
 const ports={isQuickActionBusy:()=>busy,afterCpuWrite:()=>receipt,
  lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1}};
 const f=fixture({dedicated:true,ports});let scheduled;
 try{
  f.runtime.startGamePolicyRuntime();await settle();
  const run=f.tasks.get('game-policy-runtime-retry');assert.equal(typeof run,'function');
  busy=false;scheduled=run().then(()=>{done=true});await settle();
  const writes=clone(f.hardwareWrites);assert.equal(writes.filter(w=>w.kind==='cpu').length,1);
  f.publishRuntimePower({generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2});
  await settle();assert.equal(done,false);assert.deepEqual(f.hardwareWrites,writes);
  release();await scheduled;
 }finally{release();f.runtime.stopGamePolicyRuntime();await scheduled;await settle();}
 assert.equal(f.tasks.size,0);assert.equal(f.runtimePowerListenerCount(),0);
});
for(const boundary of ['notification','coalesced ready','stop'])await check('resident policy core read releases scheduler on '+boundary,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 let busy=true,probes=0,aborts=0,done=false,release;
 const reply=new Promise(resolve=>{release=resolve});
 const ports={smtAvailable:true,isQuickActionBusy:()=>busy,
  lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1},
  beforeRuntimeCoreRead:signal=>{
   if(++probes!==1)return;
   return new Promise((resolve,reject)=>{
    const abort=()=>{aborts++;reject(Error('fixture IPC core read retired'))};
    signal?.addEventListener('abort',abort,{once:true});
    void reply.then(()=>{signal?.removeEventListener('abort',abort);resolve()});
   });
  }};
 const f=fixture({gameActive:true,configured:false,ports});
 const target={...f.game,source:'whitelist'};
 f.setGame(target);f.settings.performanceSchedule.hyperThreadPolicy='off';
 let scheduled;
 try{
  f.runtime.startGamePolicyRuntime();await turn();
  const run=f.tasks.get('game-policy-runtime-retry');assert.equal(typeof run,'function');
  busy=false;scheduled=run().then(()=>{done=true});await turn();
  assert.equal(probes,1);assert.equal(done,false);assert.deepEqual(f.corePolicyCalls,[]);
  f.publishRuntimePower({publicationRevision:2});await turn();
  assert.equal(probes,1);assert.equal(aborts,0);assert.equal(done,false);
  if(boundary==='stop')f.runtime.stopGamePolicyRuntime();
  else f.publishRuntimePower({publicationRevision:3,observedNotificationSequence:2,...(boundary==='coalesced ready'?{generation:2,suspendSerial:2}:{})});
  await turn();
  assert.equal(done,true,'scheduled reconcile must settle before old core IPC replies');
  assert.equal(aborts,1);
  const expected=boundary==='stop'?[]:[{kind:'apply',args:[target,'default','off',boundary==='coalesced ready'?[2,2,2]:[1,1,2]]}];
  assert.deepEqual(f.corePolicyCalls,expected);
  release();await scheduled;await turn();assert.deepEqual(f.corePolicyCalls,expected);
 }finally{release();f.runtime.stopGamePolicyRuntime();await scheduled;await turn();}
 assert.equal(f.tasks.size,0);assert.equal(f.runtimePowerListenerCount(),0);
});
for (const sameScope of [false, true]) await check('SMT manual save crossing sleep hands the saved preference to the resident owner' + (sameScope ? ' (same wire scope)' : ''),async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const ports={smtAvailable:true,lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1}};
 const f=fixture({gameActive:true,configured:false,ports});
 const off=f.observePower();await turn();
 const shown=await f.schedule.getContinuousPerformanceSnapshot('global');
 const originalKey=f.sharedPowerOperationKey(f.readRuntimePower());
 ports.beforeSettingsCommit=()=>{
  if (sameScope) {
   f.publishRuntimePower({notificationPending:true,publicationRevision:2});
   f.publishRuntimePower({notificationPending:false,publicationRevision:3});
  } else {
   f.publishRuntimePower({phase:'suspending',hardwareWritesAllowed:false,observedNotificationSequence:2,suspendSerial:2,publicationRevision:2});
   f.publishRuntimePower({phase:'ready',hardwareWritesAllowed:true,generation:2,observedNotificationSequence:3,publicationRevision:3});
  }
  assert.notEqual(f.sharedPowerOperationKey(f.readRuntimePower()),originalKey);
 };
 try{
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(shown.identity,{hyperThreadMode:'off'}));
  assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');assert.deepEqual(f.corePolicyCalls,[]);
  ports.beforeSettingsCommit=undefined;f.runtime.startGamePolicyRuntime();await flushRuntime(f);
  assert.equal(f.corePolicyCalls.filter(c=>c.kind==='apply').length,1);
  assert.deepEqual(f.corePolicyCalls.find(c=>c.kind==='apply').args[3],sameScope ? [1,1,1] : [2,2,3]);
 }finally{f.runtime.stopGamePolicyRuntime();off();}
});
await check('SMT manual receipt loss is not replayed by the resident owner',async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const ports={smtAvailable:true,onCorePolicyTransport:options=>assert.deepEqual(clone(options),{timeoutMs:10000}),onCorePolicyCall:async()=>{throw Error('manual receipt lost');}};
 const f=fixture({gameActive:true,configured:false,ports});
 const off=f.observePower();await turn();
 try{
  const shown=await f.schedule.getContinuousPerformanceSnapshot('global');
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(shown.identity,{hyperThreadMode:'off'}),/manual receipt lost/);
  assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');assert.equal(f.corePolicyCalls.length,1);
  ports.onCorePolicyCall=undefined;f.runtime.startGamePolicyRuntime();await flushRuntime(f);
  assert.equal(f.corePolicyCalls.length,1);
  f.setGame({...f.game,pid:101,processCreated:'born101'});await flushRuntime(f);
  assert.equal(f.corePolicyCalls.length,2);assert.equal(f.corePolicyCalls[1].args[0].pid,101);
 }finally{f.runtime.stopGamePolicyRuntime();off();}
});
for(const revoked of [false,true])await check('SMT foreground late receipt: '+(revoked?'same scope readmitted':'metadata only'),async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 let entered,release,pending,applications=0;
 const started=new Promise(resolve=>{entered=resolve}),terminal=new Promise(resolve=>{release=resolve});
 const ports={smtAvailable:true,lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1},
  onCorePolicyCall:async call=>{if(call.kind==='apply'&&++applications===1){entered();await terminal;}return true;}};
 const f=fixture({gameActive:true,configured:false,ports});
 try{
  f.runtime.startGamePolicyRuntime();await turn();await flushRuntime(f);
  assert.deepEqual(f.corePolicyCalls.map(call=>call.kind),['clear']);
  const shown=await f.schedule.getContinuousPerformanceSnapshot('global');
  pending=f.schedule.updateContinuousPerformanceControls(shown.identity,{hyperThreadMode:'off'});
  await Promise.race([started,pending.then(()=>{throw Error('write did not reach the held Native replacement');})]);
  const original=f.sharedPowerOperationKey(f.readRuntimePower());assert(original);
  if(revoked)f.publishRuntimePower({notificationPending:true,publicationRevision:2});
  f.publishRuntimePower({notificationPending:false,publicationRevision:3});
  assert.deepEqual(clone(f.powerWriteScope(f.readRuntimePower())),[1,1,1]);
  assert.equal(f.sharedPowerOperationKey(f.readRuntimePower())!==original,revoked);
  await turn();assert.equal(applications,1,'only the foreground terminal is pending');
  release();await pending;await flushRuntime(f);
  const applied=f.corePolicyCalls.filter(call=>call.kind==='apply');
  assert.equal(applied.length,revoked?2:1);
  for(const call of applied){assert.equal(call.args[0].pid,f.game.pid);assert.equal(call.args[0].processCreated,f.game.processCreated);assert.equal(call.args[2],'off');assert.deepEqual(call.args[3],[1,1,1]);}
  assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');
  assert.deepEqual(f.hardwareWrites,[]);assert.equal(f.tasks.size,0);
 }finally{release();f.runtime.stopGamePolicyRuntime();await pending?.catch(()=>{});}
});
for(const outcome of ['accepted','refused','receipt lost'])await check('resident affinity write across Ready: '+outcome,async()=>{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 let settle,attempt=0;
 const terminal=new Promise(resolve=>{settle=resolve});
 const ports={smtAvailable:true,lifecycle:{known:true,phase:'ready',generation:1,hardwareWritesAllowed:true,observedNotificationSequence:1,suspendSerial:1,publicationRevision:1},
  onCorePolicyTransport:(_options,body)=>assert.equal(body.powerPublicationRevision,ports.lifecycle.publicationRevision),
  onCorePolicyCall:async()=>{if(++attempt!==1)return true;await terminal;if(outcome==='receipt lost')throw Error('receipt lost');return outcome==='accepted';}};
 const f=fixture({gameActive:true,configured:false,ports});
 f.settings.performanceSchedule.hyperThreadPolicy='off';
 let scheduled;
 try{
  f.runtime.startGamePolicyRuntime();await turn();
  scheduled=f.tasks.get('game-policy-runtime-retry')();await turn();
  assert.equal(attempt,1);assert.deepEqual(f.corePolicyCalls[0].args[3],[1,1,1]);
  f.publishRuntimePower({generation:2,suspendSerial:2,observedNotificationSequence:3,publicationRevision:2});await turn();
  assert.equal(attempt,1,'a submitted write must retain its original receipt');
  settle();await turn();await flushRuntime(f);
  assert.equal(attempt,outcome==='refused'?2:1);
  if(outcome==='refused')assert.deepEqual(f.corePolicyCalls[1].args[3],[2,2,3]);
  if(outcome==='receipt lost'){
   f.setGame({...f.game,pid:101,processCreated:'born101'});await flushRuntime(f);
   assert.equal(attempt,2,'a different process can still be reconciled');
  }
 }finally{settle();f.runtime.stopGamePolicyRuntime();await scheduled;}
});
await check('TDP invalid slow: bad source flag still restores displayed120 using cached owner without full settings reads',async()=>{
 const controls=models.normalizeContinuousControls(undefined);controls.ac.tdp=120;controls.ac.tdpCeiling=120;controls.ac.tdpValid=false;controls.ac.cpuValid=false;
 const ports={now:100000,initialSettings:{performanceSchedule:{version:2,configured:true,enabled:true,controls},rtss:{frameRates:frames.frameRatePair({})}}},f=fixture({ports});
 const shown=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(shown.bank.tdp,120);assert.equal(shown.bank.tdpValid,false);
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);assert.equal(f.hardwareWrites.length,0);
 f.settingsRepository.loadSettings=async()=>{throw Error('slow fallback reran full settings loading')};
 ports.now+=6000;await flushRuntime(f);assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp').map(w=>w.watts),[120]);
 ports.now+=60000;await flushRuntime(f);assert.equal(f.hardwareWrites.length,1,'60second cached check rewrote hardware');
 ports.now+=60000;await flushRuntime(f);assert.deepEqual(f.hardwareWrites.map(w=>w.watts),[120,120]);
 f.runtime.stopGamePolicyRuntime();assert.equal(f.tasks.size,0);
});
await check('TDP invalid slow: explicit30 cancels old120 recovery and repaired data ends the slow loop',async()=>{
 const ports={now:100000},f=fixture({mode:'manual',ports});f.settings.performanceSchedule.controls.ac.tdp=120;f.settings.performanceSchedule.controls.ac.tdpCeiling=120;f.settings.performanceSchedule.controls.ac.tdpValid=false;
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);let shown=await f.schedule.getContinuousPerformanceSnapshot('global');
 await f.schedule.updateContinuousPerformanceControls(shown.identity,{tdp:30});await flushRuntime(f);
 ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);assert.equal(f.tasks.size,0);
 f.hardwareWrites.length=0;ports.now+=180000;await flushRuntime(f);assert.equal(f.hardwareWrites.length,0);
 f.runtime.stopGamePolicyRuntime();assert.equal(f.tasks.size,0);
 assert.equal((await f.schedule.getContinuousPerformanceSnapshot('global')).bank.tdp,30);
});
await check('TDP invalid slow: dedicated bad flag uses its own22 rather than global55 and new manual owner cancels queued recovery',async()=>{
 const ports={now:100000},f=fixture({mode:'manual',dedicated:true,ports});
 const custom=await f.schedule.loadGameCustomConfig();custom.entries['game.exe'].controls.ac.tdp=22;custom.entries['game.exe'].controls.ac.tdpCeiling=30;custom.entries['game.exe'].controls.ac.tdpValid=false;custom.entries['game.exe'].controls.ac.cpuValid=false;
 await f.schedule.saveGameCustomConfig(custom);const shown=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(shown.bank.tdp,22);
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=6000;await flushRuntime(f);assert.deepEqual(f.hardwareWrites.map(w=>w.watts),[22]);
 ports.beforeTdpWrite=async()=>{ports.beforeTdpWrite=undefined;const next=await f.schedule.loadGameCustomConfig();next.entries['game.exe'].controls.ac.tdp=15;delete next.entries['game.exe'].controls.ac.tdpValid;await f.schedule.saveGameCustomConfig(next)};
 ports.now+=120000;await flushRuntime(f);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp'&&w.watts===22).length,1,'queued old22 was dispatched after a newer15 owner');f.runtime.stopGamePolicyRuntime();
});
await check('TDP invalid slow: unavailable cached range waits cheaply without raising3 to hardware8 or reloading settings',async()=>{
 const ports={now:100000,tdpMinimum:8},f=fixture({ports});Object.assign(f.settings.performanceSchedule.controls.ac,{tdp:3,tdpCeiling:30,tdpValid:false,cpuValid:false});
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);f.settingsRepository.loadSettings=async()=>{throw Error('unavailable cache caused full reload')};
 ports.now+=6000;await flushRuntime(f);for(let n=0;n<5;n++){ports.now+=60000;await flushRuntime(f)}assert.equal(f.hardwareWrites.length,0);f.runtime.stopGamePolicyRuntime();assert.equal(f.tasks.size,0);
});
await check('TDP template: late no-battery confirmation reconciles a displayed120 instead of retaining initial55',async()=>{
 const settings=await initialRepositorySettings(),ports={initialSettings:settings,template:'portable',now:100000},f=fixture({ports});
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);assert.equal(f.tasks.size,0);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,55);f.hardwareWrites.length=0;
 f.setTemplate('desktop');const shown=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(shown.bank.tdp,120);
 await flushRuntime(f);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,shown.bank.tdp,'panel changed to120 without a new scheduler write');
 ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);assert.equal(f.tasks.size,0);
 f.runtime.stopGamePolicyRuntime();
});
await check('TDP template: battery confirmation cannot replay a saved55 owner',async()=>{
 for(const dedicated of [false,true]){
  const ports={template:'portable',now:100000},f=fixture({mode:'manual',dedicated,ports});
  f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);assert.equal(f.tasks.size,0);
  f.hardwareWrites.length=0;f.setTemplate('desktop');await flushRuntime(f);
  assert.equal(f.hardwareWrites.length,0);assert.equal(f.tasks.size,0);assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).bank.tdp,55);
  f.runtime.stopGamePolicyRuntime();
 }
});
await check('TDP provenance: malformed template markers cannot authorize missing data or override saved legacy31',async()=>{
 for(const patch of [{templateDefaults:'true'},{templateDefaults:false},{templateDefaults:true,profiles:9},{templateDefaults:true,controls:null}]){
  const raw={version:2,configured:true,enabled:true,active:{ac:'elite',dc:'medium'},profiles:{},...patch};
  const settings=await initialRepositorySettings({performanceSchedule:raw}),f=fixture({ports:{initialSettings:settings,template:'desktop'}});
  assert.equal((await f.schedule.getContinuousPerformanceSnapshot('global')).bank.tdpValid,false);
  assert.equal(await f.reconcileResidentTdp(),false);assert.equal(f.hardwareWrites.length,0);
 }
 const raw={version:2,configured:true,enabled:true,templateDefaults:true,active:{ac:'elite',dc:'medium'},profiles:{ac:{elite:{tdpMax:31}}}};
 const settings=await initialRepositorySettings({performanceSchedule:raw}),f=fixture({ports:{initialSettings:settings,template:'desktop'}});
 const shown=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(shown.bank.tdp,31);
 assert.equal(await f.reconcileResidentTdp(),true);assert.equal(f.hardwareWrites.at(-1)?.watts,shown.bank.tdp);
});
await check('TDP fresh: first120W write failure retries only TDP and settles without a permanent poller',async()=>{
 const settings=await initialRepositorySettings(),ports={initialSettings:settings,template:'desktop',now:100000,beforeTdpWrite:()=>{throw Error('first transport unavailable')}},f=fixture({ports});
 const shown=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(shown.bank.tdp,120);
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,0);
 ports.beforeTdpWrite=undefined;ports.now+=30000;await flushRuntime(f);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,shown.bank.tdp);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1,'TDP retry replayed CPU');
 ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);assert.equal(f.tasks.size,0);
 const before=f.hardwareWrites.length;
 f.settingsRepository.loadSettings=async()=>{throw Error('healthy monitor caused a new settings read')};
 for(let i=0;i<1000;i++){ports.now+=3000;f.publishMonitor({hwDown:false,top:{tdpW:55,cpuPowerValid:true,ts:ports.now},fps:{hardwareObservedAt:ports.now}});}
 await flushRuntime(f);assert.equal(f.tasks.size,0);assert.equal(f.hardwareWrites.length,before,'low measured consumption caused a forced write');
 f.runtime.stopGamePolicyRuntime();
});
await check('TDP fresh: startup and wake settle checks keep the desktop120 target without replaying CPU',async()=>{
 const settings=await initialRepositorySettings(),ports={initialSettings:settings,template:'desktop',now:100000},f=fixture({ports});
 try{
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);
 assert.equal(f.tasks.size,0);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);
 assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp').map(w=>w.watts),[120,120,120]);
 f.hardwareWrites.length=0;f.publishRuntimePower({known:true,generation:2,suspendSerial:1,observedNotificationSequence:1,publicationRevision:1});
 await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);
 assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp').map(w=>w.watts),[120,120,120]);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,0);
 assert.equal(f.tasks.size,0);
 }finally{f.runtime.stopGamePolicyRuntime();}
});
await check('自动专属的唤醒归属独立于全局手动/未配置状态',async()=>{
 for(const configured of [false,true]){const f=fixture({mode:'auto',dedicated:true,configured});f.settings.performanceSchedule.enabled=false;f.settings.performanceSchedule.controls.ac.mode='manual';assert.equal(await f.schedule.getPerformanceScheduleOwnership(),'auto')}
});
await check('手动专属覆盖全局自动时唤醒归属必须为手动',async()=>{
 const f=fixture({mode:'manual',dedicated:true});f.settings.performanceSchedule.controls.ac.mode='auto';assert.equal(await f.schedule.getPerformanceScheduleOwnership(),'manual');
});
await check('完全相同自动参数启用/删除专属仍重建有效owner，不丢失自动链路',async()=>{
 const f=fixture({mode:'auto',gameActive:true});f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 assert(f.ownerLease);const globalLease=f.ownerLease;assert.equal(await globalLease(),true);const controls=clone(f.settings.performanceSchedule.controls);
 await f.setEntry({displayName:'Game',enabled:true,controls});await flushRuntime(f);
 assert.equal(await globalLease(),false);assert.notEqual(f.ownerLease,globalLease);assert.equal(await f.ownerLease(),true);
 const dedicatedLease=f.ownerLease;await f.setEntry(null);await flushRuntime(f);assert.equal(await dedicatedLease(),false);assert.notEqual(f.ownerLease,dedicatedLease);assert.equal(await f.ownerLease(),true);
 f.runtime.stopGamePolicyRuntime();
});
await check('旧专属无controls时修改实际AC档位会自动重新下发',async()=>{
 const f=fixture({mode:'auto',gameActive:true});const global=await f.schedule.loadPerformanceSchedule();const ac=clone(global.profiles.ac.performance),dc=clone(global.profiles.dc.performance);
 await f.setEntry({displayName:'Legacy',enabled:true,ac,dc});f.effects.length=0;f.runtime.startGamePolicyRuntime();await flushRuntime(f);assert(f.ownerLease);const before=f.ownerLease;
 ac.tdpMax-=1;await f.setEntry({displayName:'Legacy',enabled:true,ac,dc});await flushRuntime(f);assert.notEqual(f.ownerLease,before);assert.equal(await f.ownerLease(),true);f.runtime.stopGamePolicyRuntime();
});
await check('自动AC/DC切换保留自动控制且旧供电owner失效',async()=>{
 for(const side of ['ac','dc'])for(const change of ['same','unknown','opposite']){
  let ack;
  const ports={beforeTdpWrite:()=>{throw Error('simulated TDP mismatch')},
   onFloatReceipt:(accept,watts)=>{ack=()=>accept({requested:watts,accepted:watts});}};
  const bank=fixture({side,mode:'auto',ports}),events=[];
  const stop=bank.schedule.onContinuousPerformanceApplied(signature=>events.push(signature));
  try{
   const receipt=await bank.schedule.restorePerformanceScheduleIfConfigured(side,{withReceipt:true,restoreRemembered:true});
   assert.equal(receipt.application.cpu,'applied');
   assert.equal(receipt.application.tdp.ok,false);
   assert.equal(events.length,0);
   assert.equal(typeof ack,'function');
   if(change!=='same')bank.sourceMode.value=change==='unknown'?null:side==='ac'?'dc':'ac';
   bank.sourceMode.value=side;
   const count=bank.hardwareWrites.length;
   ack();ack();
   assert.equal(events.length,Number(change==='same'),side+' '+change+' stale float confirmation');
   assert.equal(bank.hardwareWrites.length,count);
  }finally{stop();}
 }
 const f=fixture({mode:'auto'});f.runtime.startGamePolicyRuntime();await flushRuntime(f);const ac=f.ownerLease;assert.equal(f.ownerSide,'ac');
 // A missing source has no side-specific callback. Known changes continue
 // to be handled by the existing power listeners, never a per-tick AC/DC probe.
 const writes=f.hardwareWrites.length;
 f.sourceMode.value=null;
 assert.equal(ac.isCurrent(),false,'AC lease still authorized while unknown');
 assert.equal(await ac(),false,'async AC lease still authorized while unknown');
 assert.equal(f.hardwareWrites.length,writes);
 f.sourceMode.value='dc';for(const callback of f.powerListeners)callback();await flushRuntime(f);assert.equal(await ac(),false);assert.equal(f.ownerSide,'dc');assert.equal(await f.ownerLease(),true);
 const dc=f.ownerLease;
 f.sourceMode.value=null;
 assert.equal(dc.isCurrent(),false,'DC lease still authorized while unknown');
 assert.equal(await dc(),false);
 f.sourceMode.value='dc';
 assert.equal(await dc(),true,'confirmed DC did not recover after unknown');
 f.sourceMode.value='ac';
 for(const callback of f.powerListeners)callback();
 await flushRuntime(f);
 assert.equal(dc.isCurrent(),false);
 assert.equal(await dc(),false);
 assert.equal(f.ownerSide,'ac');
 assert.equal(await f.ownerLease(),true);
 f.runtime.stopGamePolicyRuntime();
});
await check('全局自动→专属手动停止自动写入，删除专属后恢复全局自动',async()=>{
 const f=fixture({mode:'auto',gameActive:true});f.runtime.startGamePolicyRuntime();await flushRuntime(f);const controls=clone(f.settings.performanceSchedule.controls);controls.ac.mode='manual';f.effects.length=0;
 await f.setEntry({displayName:'Manual',enabled:true,controls});await flushRuntime(f);assert.equal(f.floating,false);assert(f.effects.includes('tdp-ac'));assert(f.effects.includes('cpu-ac'));assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').at(-1).params.acFreq,controls.ac.manual.frequencyMHz);
 await f.setEntry(null);await flushRuntime(f);assert.equal(f.floating,true);assert.equal(await f.ownerLease(),true);f.runtime.stopGamePolicyRuntime();
});
await check('已生效专属的输入/名称和无关全局编辑不重启自动调度',async()=>{
 const f=fixture({mode:'auto',dedicated:true});f.runtime.startGamePolicyRuntime();await flushRuntime(f);const lease=f.ownerLease;assert(lease);
 const value=await f.schedule.loadGameCustomConfig();const entry=value.entries['game.exe'];await f.setEntry({...entry,displayName:'Renamed',padPersona:'elite'});await flushRuntime(f);assert.equal(f.ownerLease,lease);
 const global=await f.schedule.loadPerformanceSchedule();global.controls.ac.tdp-=1;await f.schedule.savePerformanceSchedule(global);await flushRuntime(f);assert.equal(f.ownerLease,lease);assert.equal(await lease(),true);f.runtime.stopGamePolicyRuntime();
});
await check('旧自动专属的正帧率修改不重放CPU，AC/DC切换仍重新建立调度',async()=>{
 const f=fixture({mode:'auto',gameActive:true});const global=await f.schedule.loadPerformanceSchedule();await f.setEntry({displayName:'Legacy',enabled:true,ac:clone(global.profiles.ac.performance),dc:clone(global.profiles.dc.performance)});
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);const lease=f.ownerLease;assert(lease);
 const custom=await f.schedule.loadGameCustomConfig();custom.rtss['game.exe']=frames.dedicatedFrameRateRecord(frames.frameRatePair({},100,60));await f.schedule.saveGameCustomConfig(custom);await flushRuntime(f);assert.equal(f.ownerLease,lease);
 f.sourceMode.value='dc';for(const callback of f.powerListeners)callback();await flushRuntime(f);assert.notEqual(f.ownerLease,lease);assert.equal(f.ownerSide,'dc');assert.equal(await lease(),false);assert.equal(await f.ownerLease(),true);f.runtime.stopGamePolicyRuntime();
});
for (const mode of ['auto','manual']) await check('SMT '+mode+' 同构ROG/无游戏可设置，全局偏好跨游戏与ACDC稳定',async()=>{
 const f=fixture({mode,ports:{smtAvailable:true,heterogeneous:false,topologyDetected:false}});
 let snap=await f.schedule.getContinuousPerformanceSnapshot('effective');
 assert.equal(snap.hybrid,false);assert.equal(snap.smtAvailable,true);assert.equal(snap.hyperThreadMode,'default');
 const configured=f.settings.performanceSchedule.configured,enabled=f.settings.performanceSchedule.enabled;
 f.effects.length=0;f.hardwareWrites.length=0;
 await f.schedule.updateContinuousPerformanceControls(snap.identity,{hyperThreadMode:'off'});
 assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');assert.deepEqual(f.hardwareWrites,[]);assert.deepEqual(f.corePolicyCalls,[]);
 assert.equal(f.settings.performanceSchedule.configured,configured);assert.equal(f.settings.performanceSchedule.enabled,enabled);
 assert.equal(Object.keys((await f.schedule.loadGameCustomConfig()).entries).length,0);
 // A previously confirmed global preference is display-only when the new target's read fails.
 const initial=await initialRepositorySettings();
 initial.performanceSchedule=clone(f.settings.performanceSchedule);
 const store=createSettingsFixture(freshSettingsCode,initial);
 const read=store.repo.readPerformanceScheduleSettings;
 assert.equal((await read()).performanceSchedule.hyperThreadPolicy,'off');
 const original=f.settingsRepository.readPerformanceScheduleSettings;
 f.settingsRepository.readPerformanceScheduleSettings=read;
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 const games=[{pid:101,processCreated:'born101',name:'a.exe',path:'C:/a.exe'},null,{pid:102,processCreated:'born102',name:'b.exe',path:'C:/b.exe'}];
 store.state.readFailure=true;
 const beforeFailure=f.corePolicyCalls.length;
 f.setGame(games[0]);await flushRuntime(f);
 assert.equal(store.repo.getSettingsRecoveryState().source,'cache');
 assert.equal(f.corePolicyCalls.length,beforeFailure,'stale schedule reached the new game');
 assert(f.tasks.has('game-policy-runtime-retry'));
 store.state.readFailure=false;await flushRuntime(f);
 assert.equal(f.corePolicyCalls.filter(c=>c.kind==='apply'&&c.args[0].pid===101&&c.args[2]==='off').length,1);
 f.settingsRepository.readPerformanceScheduleSettings=original;
 for(const game of games){f.setGame(game);await flushRuntime(f);snap=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(snap.hyperThreadMode,'off');assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');}
 assert(f.corePolicyCalls.some(c=>c.kind==='apply'&&c.args[0].pid===101&&c.args[2]==='off'));
 assert(f.corePolicyCalls.some(c=>c.kind==='apply'&&c.args[0].pid===102&&c.args[2]==='off'));
 f.sourceMode.value='dc';for(const callback of f.powerListeners)callback();await flushRuntime(f);
 snap=await f.schedule.getContinuousPerformanceSnapshot('global');assert.equal(snap.hyperThreadMode,'off');
 f.hardwareWrites.length=0;f.corePolicyCalls.length=0;
 await f.schedule.updateContinuousPerformanceControls(snap.identity,{hyperThreadMode:'on'});
 assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'default');assert.equal(f.corePolicyCalls.filter(c=>c.kind==='apply').length,0);
 assert(f.corePolicyCalls.some(c=>c.kind==='clear'));assert.deepEqual(f.hardwareWrites,[]);
 f.runtime.stopGamePolicyRuntime();
});
for(const mode of ['manual','auto'])for(const side of ['ac','dc'])for(const lost of [false,true])
await check('core-only edit final read '+mode+' '+side+(lost?' unavailable':' ready'),async()=>{
 const f=fixture({mode,side}),stop=f.observePower();
 const initial=await initialRepositorySettings();
 Object.assign(initial,clone(f.settings));
 const store=createSettingsFixture(freshSettingsCode,initial);
 await store.repo.loadSettings({requireReady:true});
 let published=false;
 let unsubscribe;
 try{
  await new Promise(resolve=>setImmediate(resolve));
  await f.schedule.restorePerformanceScheduleIfConfigured(side,{restoreRemembered:true});
  f.hardwareWrites.length=0;
  const shown=await f.schedule.getContinuousPerformanceSnapshot('global');
  f.settingsRepository.updateSettings=async(...args)=>{
   await store.repo.updateSettings(...args);
   f.settings.performanceSchedule=clone(store.document().performanceSchedule);
  };
  f.settingsRepository.readPerformanceScheduleSettings=store.repo.readPerformanceScheduleSettings;
  unsubscribe=f.schedule.onPerformanceScheduleChanged(()=>{
   const bank=store.document().performanceSchedule.controls[side];
   if((mode==='manual'?bank.manual.coreMode:bank.auto.coreHigh)!=='littleOnly')return;
   published=true;
   if(lost)store.state.readFailure=true;
  });
  const patch=mode==='manual'?{manual:{coreMode:'littleOnly'}}:{auto:{coreSplit:0,coreHigh:'littleOnly'}};
  const change=f.schedule.updateContinuousPerformanceControls(shown.identity,patch);
  if(lost)await assert.rejects(change,/fixture sharing\/read error/);else await change;
  assert(published,'no saved schedule notification');
  const bank=store.document().performanceSchedule.controls[side];
  assert.equal(mode==='manual'?bank.manual.coreMode:bank.auto.coreHigh,'littleOnly');
  assert.equal(store.repo.getSettingsRecoveryState().reason,lost?'read-failed':null);
  assert.deepEqual(f.hardwareWrites.map(w=>w.kind),lost?[]:['core','active-scheme']);
  if(!lost)assert.deepEqual(f.hardwareWrites[0],{kind:'core',side,mode:'only-small'});
 }finally{unsubscribe?.();stop();}
});
for(const mode of ['manual','auto'])for(const recovery of ['boot','edit','persistent','uniform'])
await check('core topology '+mode+' '+recovery,async()=>{
 const f=fixture({mode}),stop=f.observePower();
 let reads=0,editing=false;
 f.powerTerminals.detectCoreArchitecture=async()=>{
  reads++;
  if(recovery==='uniform')return {detected:true,heterogeneous:false};
  if(recovery==='boot'&&reads>1||recovery==='edit'&&editing)return {detected:true,heterogeneous:true};
  return mode==='manual'?null:{detected:false,heterogeneous:false};
 };
 try{
  await new Promise(resolve=>setImmediate(resolve));
  await f.schedule.restorePerformanceScheduleIfConfigured('ac',{restoreRemembered:true});
  const core=()=>f.hardwareWrites.filter(w=>w.kind==='core');
  assert.equal(core().length,recovery==='boot'?1:0,'startup core dispatch');
  if(recovery==='uniform'){assert.equal(reads,1);return;}
  f.hardwareWrites.length=0;
  editing=true;
  const snap=await f.schedule.getContinuousPerformanceSnapshot('global');
  const patch=mode==='manual'?{manual:{coreMode:'littleOnly'}}:{auto:{coreSplit:0,coreHigh:'littleOnly'}};
  await f.schedule.updateContinuousPerformanceControls(snap.identity,patch);
  const saved=f.settings.performanceSchedule.controls.ac;
  assert.equal(mode==='manual'?saved.manual.coreMode:saved.auto.coreHigh,'littleOnly');
  assert.deepEqual(core(),recovery==='persistent'?[]:[{kind:'core',side:'ac',mode:'only-small'}]);
  assert.deepEqual(f.hardwareWrites.map(w=>w.kind),recovery==='persistent'?[]:['core','active-scheme']);
  assert.equal(reads,recovery==='boot'?2:3);
 }finally{stop();}
});
await check('cold configuration restores manual core banks and foreground SMT without opening the editor',async()=>{
 const controls=models.normalizeContinuousControls(undefined);
 controls.ac.mode=controls.dc.mode='manual';
 controls.ac.manual.coreMode='bigOnly';controls.dc.manual.coreMode='littleOnly';
 const saved=await initialRepositorySettings({performanceSchedule:{version:2,configured:true,enabled:false,controls,hyperThreadPolicy:'off'}});
 const serialized=JSON.stringify(saved);
 for(const [side,mode] of [['ac','only-big'],['dc','only-small']]){
  const f=fixture({side,gameActive:false,ports:{initialSettings:JSON.parse(serialized),smtAvailable:true,heterogeneous:true}});
  try{
   f.runtime.startGamePolicyRuntime();await flushRuntime(f);
   assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='core'),[{kind:'core',side,mode}]);
   assert.equal(f.corePolicyCalls.filter(c=>c.kind==='apply').length,0,'SMT must not restrict a process before game admission');
   f.setGame({pid:231,processCreated:'born231',name:'cold.exe',path:'C:/cold.exe'});await flushRuntime(f);
   const applied=f.corePolicyCalls.filter(c=>c.kind==='apply');
   assert.equal(applied.length,1);assert.equal(applied[0].args[0].pid,231);
   assert.deepEqual(applied[0].args.slice(1,3),['default','off']);
   assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');
   assert.deepEqual(f.settings.performanceSchedule.controls,saved.performanceSchedule.controls);
  }finally{f.runtime.stopGamePolicyRuntime();}
 }
});
for(const [side,savedMode,wireMode] of [['ac','bigOnly','only-big'],['dc','littleOnly','only-small']])await check('Cold restore retries a rejected core batch: '+side,async()=>{
 const controls=models.normalizeContinuousControls(undefined);
 controls[side].mode='manual';controls[side].manual.coreMode=savedMode;
 const initialSettings=await initialRepositorySettings({performanceSchedule:{version:2,configured:true,enabled:false,controls}});
 const saved=initialSettings.performanceSchedule;
 const trace=[];
 let rejectRefresh=false;
 const f=fixture({side,ports:{initialSettings,onScopedActivation:(_scope,_revision,refreshCurrentOnly)=>{
  trace.push(refreshCurrentOnly?'refresh':'activate');
  if(refreshCurrentOnly&&rejectRefresh)throw Error('active scheme readback failed');
 }}});
 const write=f.powerTerminals.setCoreModeForPowerScope;
 let reject=true;
 f.powerTerminals.setCoreModeForPowerScope=async(...args)=>{
  assert.deepEqual(args.slice(0,2),[side,wireMode]);
  trace.push('core');
  if(reject)throw Error('大小核调度参数未完整写入');
  return write(...args);
 };
 const restore=()=>f.schedule.restorePerformanceScheduleIfConfigured(side,{restoreRemembered:true,withReceipt:true});
 await assert.rejects(restore(),/大小核/);
 assert(trace.includes('core'));
 assert.deepEqual(trace.slice(trace.indexOf('core')),['core'],'rejected core writes must not activate the scheme again');
 assert.deepEqual(f.settings.performanceSchedule,saved);
 reject=false;rejectRefresh=true;trace.length=0;
 await assert.rejects(restore(),/active scheme readback failed/);
 assert.deepEqual(trace.slice(trace.indexOf('core')),['core','refresh']);
 assert.deepEqual(f.settings.performanceSchedule,saved);
 rejectRefresh=false;trace.length=0;f.hardwareWrites.length=0;
 const receipt=await restore();
 assert.equal(receipt.applied,true);assert.notEqual(receipt.reusedCompletedIntent,true);
 assert(trace.includes('core'));
 assert.deepEqual(trace.slice(trace.indexOf('core')),['core','refresh']);
 assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='core'),[{kind:'core',side,mode:wireMode}]);
 assert.deepEqual(f.settings.performanceSchedule,saved);
});
await check('SMT cold restore retries an inconclusive topology without clearing the saved policy',async()=>{
 const initialSettings=await initialRepositorySettings({performanceSchedule:{version:2,configured:false,hyperThreadPolicy:'off'}});
 let ready=false,reads=0;
 const f=fixture({gameActive:true,ports:{initialSettings,runtimeCoreCapabilities:()=>{
  reads++;
  return {detected:false,smtAvailable:ready,smtLogical:ready?16:0,smtPhysical:ready?8:0};
 }}});
 try{
  f.runtime.startGamePolicyRuntime();await flushRuntime(f);
  assert(reads>0);
  assert.deepEqual(f.corePolicyCalls,[],'missing topology must not clear or confirm the policy');
  ready=true;await flushRuntime(f);
  assert.deepEqual(f.corePolicyCalls.map(c=>[c.kind,c.args[2]]),[['apply','off']]);
  await flushRuntime(f);
  assert.equal(f.corePolicyCalls.length,1);
  assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');
 }finally{f.runtime.stopGamePolicyRuntime();}
});
await check('SMT cold restore survives a rejected core batch without replaying the acknowledged SMT policy',async()=>{
 const controls=models.normalizeContinuousControls(undefined);
 controls.ac.mode='manual';controls.ac.manual.coreMode='bigOnly';
 const initialSettings=await initialRepositorySettings({performanceSchedule:{version:2,configured:true,enabled:false,controls,hyperThreadPolicy:'off'}});
 const f=fixture({gameActive:true,ports:{initialSettings,smtAvailable:true}});
 const write=f.powerTerminals.setCoreModeAc;
 let reject=true,attempts=0;
 f.powerTerminals.setCoreModeAc=async mode=>{
  attempts++;
  if(reject)throw Error('core batch incomplete');
  return write(mode);
 };
 const smtWrites=()=>f.corePolicyCalls.filter(c=>c.kind==='apply');
 try{
  f.runtime.startGamePolicyRuntime();await flushRuntime(f);
  assert(attempts>0,'the saved core policy must have attempted recovery');
  assert.equal(smtWrites().length,1,'independent saved SMT policy must not wait for the failed core batch');
  assert.equal(smtWrites()[0].args[2],'off');
  reject=false;await flushRuntime(f);
  assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='core'),[{kind:'core',side:'ac',mode:'only-big'}]);
  assert.equal(smtWrites().length,1);
  assert.deepEqual(f.settings.performanceSchedule,initialSettings.performanceSchedule);
 }finally{f.runtime.stopGamePolicyRuntime();}
});
for(const action of ['删除','替换'])for(const change of ['SMT','TDP'])await check('专属写入后被'+action+'不得再应用旧策略 '+change,async()=>{
 let changed=false,changeSaved;
 const f=fixture({mode:'manual',dedicated:true,ports:{smtAvailable:true,heterogeneous:false,
  afterCustomWrite(path,files){
   if(!path.endsWith('game-custom.json'))return;
   changeSaved=()=>{
    const doc=JSON.parse(files.get(path));
    const entry=doc.entries['game.exe'];
    if(action==='删除'){delete doc.entries['game.exe'];delete doc.rtss['game.exe'];}
    else if(change==='SMT'){entry.hyperThreadPolicyEnabled=false;entry.hyperThreadPolicy='default';}
    else entry.controls.ac.tdp=12;
    files.set(path,JSON.stringify(doc));changed=true;
   };
  }}});
 const stop=f.observePower();
 const unsubscribe=f.schedule.onGameCustomConfigChanged(()=>changeSaved?.());
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const before=await f.schedule.getContinuousPerformanceSnapshot('dedicated');
  const patch=change==='SMT'?{hyperThreadMode:'off'}:{tdp:before.bank.tdp===17?16:17};
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(before.identity,patch),/outdated/);
  assert(changed);
  assert.equal(f.corePolicyCalls.length,0,'obsolete preset still changed CPU policy');
  assert.equal(f.hardwareWrites.length,0,'obsolete preset still changed hardware');
  assert.equal((await f.schedule.getContinuousPerformanceSnapshot('effective')).identity.scope,action==='删除'?'global':'dedicated');
  if(action==='替换'){
   const latest=await f.schedule.getContinuousPerformanceSnapshot('dedicated');
   if(change==='SMT')assert.equal(latest.hyperThreadMode,'default');
   else assert.equal(latest.bank.tdp,12);
  }
 }finally{unsubscribe();stop();}
});
for(const field of ['acFps','acCeiling','dcFps'])await check('专属帧率保存后按供电侧核对新值 '+field,async()=>{
 let replace,changed=false;
 const f=fixture({dedicated:true,ports:{afterCustomWrite(path,files){
  if(!path.endsWith('game-custom.json'))return;
  replace=()=>{
   const doc=JSON.parse(files.get(path));
   doc.rtss['game.exe'][field]=field==='acCeiling'?120:45;
   files.set(path,JSON.stringify(doc));changed=true;
  };
 }}});
 const stop=f.observePower();
 const unsubscribe=f.schedule.onGameCustomConfigChanged(()=>replace?.());
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const before=await f.schedule.getContinuousPerformanceSnapshot('dedicated');
  f.effects.length=0;
  const pending=f.schedule.updateContinuousPerformanceControls(before.identity,{frameRate:{fps:60,ceiling:90}});
  if(field==='dcFps'){
   assert.equal((await pending).frameRateApplied,true);
   assert.equal(f.effects.filter(effect=>effect==='fps').length,1);
  }else{
   await assert.rejects(pending,/outdated/);
   assert(!f.effects.includes('fps'));
  }
  assert(changed);
  const {frameRates}=await f.schedule.getContinuousPerformanceSnapshot('dedicated');
  assert.equal(frameRates.ac.fps,field==='acFps'?45:60);
  assert.equal(frameRates.ac.ceiling,field==='acCeiling'?120:90);
  if(field==='dcFps')assert.equal(frameRates.dc.fps,45);
  else assert.deepEqual(frameRates.dc,before.frameRates.dc);
 }finally{unsubscribe();stop();}
});
for(const prior of ['off','default'])for(const transition of ['stable','republished','suspended'])await check('四模式SMT提交电源边界 '+prior+' '+transition,async()=>{
 const next=prior==='default'?'off':'default';
 const f=fixture({ports:{smtAvailable:true,heterogeneous:false},configured:false});
 const stop=f.observePower();
 try{
  await new Promise(resolve=>setImmediate(resolve));
  f.publishRuntimePower({publicationRevision:7});
  f.settings.performanceSchedule.hyperThreadPolicy=prior;
  const initial=await initialRepositorySettings();
  initial.performanceSchedule.hyperThreadPolicy=prior;
  const store=createSettingsFixture(freshSettingsCode,initial);
  await store.repo.loadSettings();
  store.state.calls.length=0;
  let attempted=false,feedback=0;
  f.settingsRepository.updateSettings=async(mutate,options,scoped)=>{
   await store.repo.updateSettings(settings=>{
    mutate(settings);attempted=true;
    if(transition!=='stable')f.publishRuntimePower({publicationRevision:8,...(transition==='suspended'?{phase:'suspended',hardwareWritesAllowed:false}:{})});
   },options,scoped);
   f.settings.performanceSchedule.hyperThreadPolicy=store.document().performanceSchedule.hyperThreadPolicy;
  };
  const raw=source('src/components/BootSharedPerformance.vue');
  const script=/<script setup[^>]*>([\s\S]*?)<\/script>/.exec(raw)[1];
  const ast=ts.createSourceFile('BootSharedPerformance.vue.ts',script,ts.ScriptTarget.Latest,true);
  const toggle=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='switchSmt');
  const power=f.readRuntimePower(),key=f.sharedPowerOperationKey(power);
  const wire={powerScope:f.powerWriteScope(power),powerPublicationRevision:power.publicationRevision};
  const permit={wire,operationKey:key,current:()=>f.sharedPowerOperationKey(f.readRuntimePower())===key&&f.readRuntimePower()?.publicationRevision===7};
  assert(permit.current());
  const button=evaluatePerformanceModule('let smtRead=0;export '+toggle.getText(ast),{},{
   isNativeRuntime:true,alive:true,props:{disabled:false,support:{smt:{state:'supported'}}},
   busy:{value:false},error:{value:''},current:{value:prior!=='off'},smt:{value:prior!=='off'},
   captureSharedPowerPublicationPermit:()=>permit,captureKeyFeedbackAction:()=>()=>feedback++,
   getContinuousPerformanceSnapshot:f.schedule.getContinuousPerformanceSnapshot,
   updateContinuousPerformanceControls:f.schedule.updateContinuousPerformanceControls
  });
  await button.switchSmt({});
  assert(attempted,'the SMT choice did not reach the settings transaction');
  const writes=store.state.calls.filter(c=>c.cmd==='settings.write');
  const live=transition==='stable';
  assert.equal(writes.length,live?1:0,'retired SMT choice reached Native');
  assert.equal(store.document().performanceSchedule.hyperThreadPolicy,live?next:prior);
  if(live){
   assert.deepEqual(Array.from(writes[0].args.powerScope??[]),Array.from(wire.powerScope));
   assert.equal(writes[0].args.powerPublicationRevision,7);
  }
  assert.equal(feedback,live?1:0);
  assert.deepEqual(f.corePolicyCalls,[]);
 }finally{stop()}
});
for(const requested of ['off','default'])for(const fault of ['ready','unsupported','unreadable'])await check('全局SMT保存后必须确认原档 '+requested+' '+fault,async()=>{
 const prior=requested==='off'?'default':'off';
 const f=fixture({gameActive:true,configured:false,ports:{smtAvailable:true,heterogeneous:false}});
 const initial=await initialRepositorySettings();
 initial.performanceSchedule.hyperThreadPolicy=prior;
 const store=createSettingsFixture(freshSettingsCode,initial);
 await store.repo.loadSettings({requireReady:true});
 f.settings.performanceSchedule.hyperThreadPolicy=prior;
 f.settingsRepository.updateSettings=async(...args)=>{
  await store.repo.updateSettings(...args);
  f.settings.performanceSchedule.hyperThreadPolicy=store.document().performanceSchedule.hyperThreadPolicy;
 };
 f.settingsRepository.readSettingsSection=store.repo.readSettingsSection;
 const stop=f.observePower();
 let committed=false;
 const unsubscribe=f.schedule.onPerformanceScheduleChanged(config=>{
  if(config.hyperThreadPolicy!==requested||committed)return;
  committed=store.document().performanceSchedule.hyperThreadPolicy===requested;
  if(fault==='unsupported')store.seed(store.state.file,{...store.document(),schemaVersion:99});
  if(fault==='unreadable')store.state.readFailure=true;
 });
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const before=await f.schedule.getContinuousPerformanceSnapshot('global');
  assert.equal(before.hyperThreadMode,prior);
  const change=f.schedule.updateContinuousPerformanceControls(before.identity,{hyperThreadMode:requested});
  const rejected=await change.then(()=>false,()=>true);
  assert(committed,'preference was not committed before the final read');
  assert.equal(store.repo.getSettingsRecoveryState().reason,fault==='ready'?null:fault==='unsupported'?'unsupported':'read-failed');
  assert.deepEqual(f.corePolicyCalls.map(c=>c.kind),fault==='ready'?[requested==='off'?'apply':'clear']:[]);
  assert.equal(rejected,fault!=='ready');
  assert.equal(store.document().performanceSchedule.hyperThreadPolicy,requested);
 }finally{unsubscribe();stop();}
});
for(const requested of ['off','default'])await check('全局SMT保存后被替换不得再应用旧策略 '+requested,async()=>{
 const f=fixture({mode:'manual',gameActive:true,ports:{smtAvailable:true,heterogeneous:false}});
 const replacement=requested==='off'?'default':'off';
 f.settings.performanceSchedule.hyperThreadPolicy=replacement;
 const stop=f.observePower();
 let replaced=false;
 const unsubscribe=f.schedule.onPerformanceScheduleChanged(config=>{
  if(config.hyperThreadPolicy!==requested)return;
  f.settings.performanceSchedule.hyperThreadPolicy=replacement;
  replaced=true;
 });
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const before=await f.schedule.getContinuousPerformanceSnapshot('global');
  assert.equal(before.hyperThreadMode,replacement);
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(before.identity,{hyperThreadMode:requested}),/outdated/);
  assert(replaced);
  assert.equal(f.corePolicyCalls.length,0,'stale global SMT request reached game policy');
  assert.equal((await f.schedule.getContinuousPerformanceSnapshot('global')).hyperThreadMode,replacement);
 }finally{unsubscribe();stop();}
});
await check('SMT专属独立于全局，开启恢复默认；主性能页只显示全局偏好',async()=>{
 const f=fixture({mode:'manual',dedicated:true,ports:{smtAvailable:true,heterogeneous:false}});
 const off=f.observePower();await new Promise(resolve=>setImmediate(resolve));
 let global=await f.schedule.getContinuousPerformanceSnapshot('global');await f.schedule.updateContinuousPerformanceControls(global.identity,{hyperThreadMode:'off'});
 assert.equal(f.corePolicyCalls.length,0,'Global editor cannot override an enabled dedicated profile');
 assert.equal((await f.schedule.getContinuousPerformanceSnapshot('effective')).hyperThreadMode,'off');
 let dedicated=await f.schedule.getContinuousPerformanceSnapshot('dedicated');assert.equal(dedicated.hyperThreadMode,'default');
 await f.schedule.updateContinuousPerformanceControls(dedicated.identity,{hyperThreadMode:'off'});assert.equal(f.corePolicyCalls.at(-1).args[2],'off');
 dedicated=await f.schedule.getContinuousPerformanceSnapshot('dedicated');await f.schedule.updateContinuousPerformanceControls(dedicated.identity,{hyperThreadMode:'default'});
 assert.equal(f.corePolicyCalls.at(-1).kind,'clear');assert.equal((await f.schedule.getContinuousPerformanceSnapshot('global')).hyperThreadMode,'off');
 assert.equal((await f.schedule.getContinuousPerformanceSnapshot('dedicated')).hyperThreadMode,'default');
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);f.corePolicyCalls.length=0;
 const entry=(await f.schedule.loadGameCustomConfig()).entries['game.exe'];await f.setEntry({...entry,hyperThreadPolicyEnabled:true,hyperThreadPolicy:'off'});await flushRuntime(f);
 assert(f.corePolicyCalls.some(c=>c.kind==='apply'&&c.args[2]==='off'));
 f.setGame(null);await flushRuntime(f);assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');
 f.setGame({pid:33,processCreated:'born33',name:'other.exe',path:'C:/other.exe'});await flushRuntime(f);
 assert(f.corePolicyCalls.some(c=>c.kind==='apply'&&c.args[0].pid===33&&c.args[2]==='off'));f.runtime.stopGamePolicyRuntime();off();
});
await check('旧EXE独立记录不再反向改变全局开关；默认开启不施加线程限制',async()=>{
 const f=fixture({mode:'manual',configured:false,gameActive:true,ports:{smtAvailable:true}});
 await f.setEntry({displayName:'Legacy',enabled:false,smtIndependent:true,hyperThreadPolicyEnabled:true,hyperThreadPolicy:'off'});
 assert.equal((await f.schedule.getContinuousPerformanceSnapshot('global')).hyperThreadMode,'default');
 assert.equal((await f.schedule.getContinuousPerformanceSnapshot('effective')).hyperThreadMode,'default');
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 assert.equal(f.corePolicyCalls.filter(c=>c.kind==='apply').length,0);assert.deepEqual(f.hardwareWrites,[]);
 assert.equal(f.settings.performanceSchedule.configured,false);f.runtime.stopGamePolicyRuntime();
});
await check('SMT不支持时不制造能力；保存失败不改持久偏好或当前游戏限制',async()=>{
 const unavailable=fixture({gameActive:true,ports:{smtAvailable:false}}),bad=await unavailable.schedule.getContinuousPerformanceSnapshot('global');
 assert.equal(bad.smtAvailable,false);await assert.rejects(unavailable.schedule.updateContinuousPerformanceControls(bad.identity,{hyperThreadMode:'off'}));assert.deepEqual(unavailable.corePolicyCalls,[]);
 const f=fixture({gameActive:true,ports:{smtAvailable:true,beforeSettingsCommit:()=>{throw Error('disk full')}}});const s=await f.schedule.getContinuousPerformanceSnapshot('global');
 await assert.rejects(f.schedule.updateContinuousPerformanceControls(s.identity,{hyperThreadMode:'off'}),/disk full/);
 assert.notEqual(f.settings.performanceSchedule.hyperThreadPolicy,'off');assert.deepEqual(f.corePolicyCalls,[]);
});
await check('正式编辑的空值/零/负TDP不能被钳成最低瓦数，原配置与硬件均保留',async()=>{
 for(const dedicated of [false,true])for(const mode of ['manual','auto'])for(const bad of [null,undefined,'',NaN,Infinity,-1,0,1]){
  const f=fixture({dedicated,mode}),snapshot=await f.schedule.getContinuousPerformanceSnapshot('effective'),before=JSON.stringify(f.settings);
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:bad}));
  assert.equal(JSON.stringify(f.settings),before);assert.deepEqual(f.hardwareWrites,[]);
 }
});
await check('新TDP操作排队即撤销旧bank尚未派发的高瓦数，正常新操作仍可写入',async()=>{
 let release,waiting=false;const f=fixture({mode:'auto',ports:{beforeTdpWrite:async()=>{if(!waiting){waiting=true;await new Promise(r=>release=r)}}}});
 f.settings.performanceSchedule.controls.ac.tdp=30;
 const restoring=f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});
 for(let n=0;n<300&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
 const snapshot=await f.schedule.getContinuousPerformanceSnapshot('effective');const editing=f.schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:15});
 release();await Promise.allSettled([restoring,editing]);
 const writes=f.hardwareWrites.filter(w=>w.kind==='tdp');assert.deepEqual(writes.map(w=>w.watts),[15]);
});
await check('配置TDP缺失或损坏不再补成默认55/30W或最低2W，CPU独立生效且有效编辑可恢复',async()=>{
 for(const side of ['ac','dc'])for(const bad of [null,undefined,'',NaN,Infinity,0,-1]){
  const f=fixture({side,mode:'auto'});f.settings.performanceSchedule.controls[side].tdp=15;
  await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});const begin=f.hardwareWrites.length;
  f.settings.performanceSchedule.controls[side].tdp=bad;await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});
  const delta=f.hardwareWrites.slice(begin);assert.deepEqual(delta.filter(w=>w.kind==='tdp'),[]);assert.ok(delta.some(w=>w.kind==='cpu'));assert.equal(f.floating,false);
  const current=await f.schedule.getContinuousPerformanceSnapshot('effective');assert.equal(current.bank.tdp,15);
  await f.schedule.updateContinuousPerformanceControls(current.identity,{tdp:16});assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1).watts,16);assert.equal(f.floating,true);
 }
});
await check('当前游戏专属文件读取失败不会自动升到全局TDP；恢复数据只撤销旧完成缓存',async()=>{
 for(const dedicated of [false,true]){
  const ports={},f=fixture({mode:'auto',gameActive:true,dedicated,ports});const initial=await f.schedule.getContinuousPerformanceSnapshot('effective');
  await f.schedule.updateContinuousPerformanceControls(initial.identity,{tdp:15});let invalidated=0;const off=f.schedule.onContinuousPerformanceApplied(()=>{},()=>{invalidated++});
  ports.customReadFailure=true;const begin=f.hardwareWrites.length;
  const result=await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true,withReceipt:true});
  assert.deepEqual(structuredClone(result),{ownership:'none',scope:'none',applied:false});
  assert.deepEqual(f.hardwareWrites.slice(begin),[]);assert.equal(f.floating,false);
  const count=invalidated;ports.customReadFailure=false;await f.schedule.loadGameCustomConfig();assert.ok(invalidated>count);
  const recovery=f.hardwareWrites.length;await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});
  assert.equal(f.hardwareWrites.slice(recovery).filter(w=>w.kind==='tdp').at(-1).watts,15);assert.equal(f.floating,true);off();
 }
});
await check('旧档位迁移也保留TDP无效状态，不能把空值或负数变成55W或2W',async()=>{
 for(const side of ['ac','dc'])for(const bad of [null,undefined,'',0,-1]){
  const f=fixture({side,mode:'auto'}),base=f.schedule.defaultPerformanceScheduleConfig();delete f.settings.performanceSchedule.controls;
  f.settings.performanceSchedule.profiles=base.profiles;f.settings.performanceSchedule.active={ac:'elite',dc:'medium'};f.settings.performanceSchedule.enabled=true;
  f.settings.performanceSchedule.profiles[side][base.active[side]].tdpMax=bad;await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});
  assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp'),[]);assert.equal(f.floating,false);assert.ok(f.hardwareWrites.some(w=>w.kind==='cpu'));
 }
});
await check('已运行的连续配置整块缺失或结构错误，沿用15W缓存而不切回默认或旧档位',async()=>{
 for(const side of ['ac','dc'])for(const bad of [null,undefined,{},[],'bad']){
  const f=fixture({side,mode:'auto'});f.settings.performanceSchedule.controls[side].tdp=15;await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});
  const begin=f.hardwareWrites.length;f.settings.performanceSchedule.controls=bad;await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});
  assert.deepEqual(f.hardwareWrites.slice(begin).filter(w=>w.kind==='tdp'),[]);assert.equal(f.floating,false);assert.equal((await f.schedule.getContinuousPerformanceSnapshot('effective')).bank.tdp,15);
 }
});
await check('同内容专属缓存重读不误撤销TDP发送权；实际TDP变更仍立即撤销',async()=>{
 const f=fixture({mode:'auto',dedicated:true});await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});const lease=f.ownerLease;
 assert.equal(typeof lease.isCurrent,'function');assert.equal(lease.isCurrent(),true);await f.schedule.loadGameCustomConfig();assert.equal(lease.isCurrent(),true);
 const config=await f.schedule.loadGameCustomConfig();config.entries['game.exe'].controls.ac.tdp=14;await f.schedule.saveGameCustomConfig(config);assert.equal(lease.isCurrent(),false);
});
await check('专属中无关扩展字段不阻断已确认的TDP与CPU消费',async()=>{
 const f=fixture({mode:'auto',dedicated:true});const config=await f.schedule.loadGameCustomConfig();config.entries['game.exe'].controls.ac.futureBank={keep:true};await f.schedule.saveGameCustomConfig(config);
 await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,1);assert.ok(f.hardwareWrites.some(w=>w.kind==='cpu'));
});

for(const dedicated of [false,true])for(const side of ['ac','dc'])await check((dedicated?'dedicated':'global')+'/'+side+' remembered manual CPU restored on lifecycle without read replay',async()=>{
 const f=fixture({dedicated,side,mode:'manual'}),snapshot=await f.schedule.getContinuousPerformanceSnapshot();
 await f.schedule.updateContinuousPerformanceControls(snapshot.identity,{manual:{frequencyMHz:1800,turbo:true}});f.hardwareWrites.length=0;
 await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true,restoreRemembered:true,forceRemembered:true});
 const writes=f.hardwareWrites.filter(w=>w.kind==='cpu');assert.equal(writes.length,1);assert.equal(writes[0].params[side+'Freq'],1800);
 const count=f.hardwareWrites.length;for(let i=0;i<10;i++){await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true,restoreRemembered:true});}assert.equal(f.hardwareWrites.length,count);
});
for(const dedicated of [false,true])await check((dedicated?'dedicated':'global')+' superseded high CPU batch is cancelled before dispatch',async()=>{
 let release,entered;const waiting=new Promise(r=>entered=r),gate=new Promise(r=>release=r);let first=true;
 const f=fixture({mode:'manual',dedicated,ports:{beforeCpuWrite:async()=>{if(first){first=false;entered();await gate}}}});
 const old=f.schedule.restorePerformanceScheduleIfConfigured().catch(()=>null);await waiting;
 const current=await f.schedule.getContinuousPerformanceSnapshot();const low=f.schedule.updateContinuousPerformanceControls(current.identity,{manual:{frequencyMHz:1800}});
 release();await old;await low;const writes=f.hardwareWrites.filter(w=>w.kind==='cpu');assert.equal(writes.length,1);assert.equal(writes[0].params.acFreq,1800);
});
await check("global edits update extra boot baseline without mutating scenes 3",async()=>{
 const f=fixture({mode:'manual'}),base=await f.schedule.getContinuousPerformanceSnapshot();
 f.settings.extensions={bootModes:{schema:1,revision:7,current:'steam',boot:'steam',bootEnabled:true,global:{performance:{controls:clone(base.controls),frames:clone(base.frameRates)}},scenes:{steam:{overrides:{performance:{controls:{ac:{tdp:25}}}}}}}};
 const extra=JSON.stringify(f.settings.extensions.bootModes.scenes);await f.schedule.updateContinuousPerformanceControls(base.identity,{tdp:15,manual:{frequencyMHz:1800}});
 const doc=f.settings.extensions.bootModes;assert.equal(doc.global.performance.controls.ac.tdp,15);assert.equal(doc.global.performance.controls.ac.manual.frequencyMHz,1800);assert.equal(JSON.stringify(doc.scenes),extra);assert(doc.revision>7);
});
await check("dedicated edits retain global and extra presets 4",async()=>{
 const f=fixture({mode:'manual',dedicated:true});f.settings.extensions={bootModes:{schema:1,revision:2,global:{performance:{retained:true}},scenes:{steam:{overrides:{performance:{own:true}}}}}};
 const global=JSON.stringify(f.settings.performanceSchedule),boot=JSON.stringify(f.settings.extensions);const current=await f.schedule.getContinuousPerformanceSnapshot();
 await f.schedule.updateContinuousPerformanceControls(current.identity,{tdp:15,manual:{frequencyMHz:1800}});assert.equal(JSON.stringify(f.settings.performanceSchedule),global);assert.equal(JSON.stringify(f.settings.extensions),boot);
 const next=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(next.bank.tdp,15);assert.equal(next.bank.manual.frequencyMHz,1800);
});
await check('bad CPU frequency/bias retains memory but never authorizes a higher default; valid CPU edit recovers',async()=>{
 for(const mode of ['auto','manual'])for(const bad of mode==='auto'?[null,-1,NaN,Infinity]:[null,0,-1,NaN,Infinity]){
  const f=fixture({mode}),current=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(current.identity,mode==='auto'?{auto:{bias:75}}:{manual:{frequencyMHz:1800}});
  const raw=f.settings.performanceSchedule.controls.ac;if(mode==='auto')raw.auto.bias=bad;else raw.manual.frequencyMHz=bad;
  const before=f.hardwareWrites.length;await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{restoreRemembered:true});assert.equal(f.hardwareWrites.slice(before).filter(w=>w.kind==='cpu').length,0);assert.equal(f.floating,false);
  const snapshot=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(snapshot.identity,mode==='auto'?{auto:{bias:80}}:{manual:{frequencyMHz:1700}});assert(f.hardwareWrites.slice(before).some(w=>w.kind==='cpu'));
 }
});

for(const dedicated of [false,true])await check((dedicated?'dedicated':'global')+' all TDP commands save sole bank and require their own write receipt',async()=>{
 const ports={},f=fixture({mode:'manual',dedicated,gameActive:true,ports});let snap=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(snap.identity,{tdp:18});
 const global=JSON.stringify(f.settings.performanceSchedule);const count=f.hardwareWrites.filter(w=>w.kind==='tdp').length;
 const result=await f.schedule.adjustContinuousPerformanceTdp(-1);assert.equal(result.applied,true);assert.equal(result.tdp,17);snap=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(snap.bank.tdp,17);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,count+1);
 assert.equal((await f.schedule.setContinuousPerformanceTdp(16)).applied,true);assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).bank.tdp,16);
 if(dedicated)assert.equal(JSON.stringify(f.settings.performanceSchedule),global);
});

await check('dedicated CPU-only lower selection immediately revokes old floating dispatch without file IO on checks',async()=>{
 const f=fixture({dedicated:true,mode:'auto'});await f.schedule.restorePerformanceScheduleIfConfigured();const lease=f.ownerLease;assert.equal(lease.isCurrent(),true);
 const config=await f.schedule.loadGameCustomConfig();config.entries['game.exe'].controls.ac.auto.bias=90;await f.schedule.saveGameCustomConfig(config);const before=f.effects.length;
 for(let i=0;i<1000;i++)assert.equal(lease.isCurrent(),false);assert.equal(f.effects.length,before);
});

for(const dedicated of [false,true])await check((dedicated?'dedicated':'global')+' fresh process restores persisted manual CPU and TDP once rather than new defaults',async()=>{
 const f=fixture({mode:'manual',dedicated,gameActive:true}),snapshot=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:15,manual:{frequencyMHz:1800}});
 const restarted=fixture({dedicated,gameActive:true,ports:{initialSettings:clone(f.settings),initialCustom:clone(await f.schedule.loadGameCustomConfig())}});
 restarted.runtime.startGamePolicyRuntime();await flushRuntime(restarted);const cpu=restarted.hardwareWrites.filter(w=>w.kind==='cpu'),tdp=restarted.hardwareWrites.filter(w=>w.kind==='tdp');assert.equal(cpu.length,1);assert.equal(cpu[0].params.acFreq,1800);assert.equal(tdp.length,1);assert.equal(tdp[0].watts,15);
 const count=restarted.hardwareWrites.length;await flushRuntime(restarted);assert.equal(restarted.hardwareWrites.length,count);restarted.runtime.stopGamePolicyRuntime();
});
await check('manual CPU invalid small/fractional edits never round upward or write; zero bias still explicitly permits unlimited',async()=>{
 const f=fixture({mode:'manual'}),snapshot=await f.schedule.getContinuousPerformanceSnapshot();
 for(const frequencyMHz of [0,100,799,1850,7300])await assert.rejects(f.schedule.updateContinuousPerformanceControls(snapshot.identity,{manual:{frequencyMHz}}));assert.equal(f.hardwareWrites.length,0);
 const current=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(current.identity,{mode:'auto',auto:{bias:0}});assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').at(-1).params.acFreq,0);
});

await check('hardware minimum cannot silently increase chosen TDP; CPU-only edits retain low invalid budget',async()=>{
 const ports={tdpMinimum:2},f=fixture({mode:'manual',ports});let snap=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(snap.identity,{tdp:5});ports.tdpMinimum=8;snap=await f.schedule.getContinuousPerformanceSnapshot();
 const before=f.hardwareWrites.length;await assert.rejects(f.schedule.setContinuousPerformanceTdp(5));await assert.rejects(f.schedule.updateContinuousPerformanceControls(snap.identity,{tdp:5}));assert.equal(f.hardwareWrites.length,before);
 const next=await f.schedule.updateContinuousPerformanceControls(snap.identity,{manual:{frequencyMHz:1800}});assert.equal(next.bank.tdp,5);assert.equal(next.bank.tdpValid,false);assert(!f.hardwareWrites.slice(before).some(w=>w.kind==='tdp'));assert(f.hardwareWrites.slice(before).some(w=>w.kind==='cpu'&&w.params.acFreq===1800));
 assert.equal(f.settings.performanceSchedule.controls.ac.tdp,5);
 assert.notEqual(f.settings.performanceSchedule.controls.ac.tdpValid,false);
 ports.tdpMinimum=2;
 const restored=await f.schedule.getContinuousPerformanceSnapshot();
 assert.equal(restored.bank.tdp,5);assert.notEqual(restored.bank.tdpValid,false);
});
await check('TDP safety: saved invalid CPU cannot suppress 55W startup or replay the whole bank on retries',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});f.settings.performanceSchedule.controls.ac.cpuValid=false;
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,55);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,0);
 const before=f.hardwareWrites.length;await flushRuntime(f);assert.equal(f.hardwareWrites.length,before,'unchanged invalid CPU must not cause repeated complete restore');
 ports.now+=4000;await flushRuntime(f);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,2,'one delayed TDP-only correction');
 ports.now+=8000;await flushRuntime(f);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,3,'last bounded TDP-only correction');
 assert.equal(f.hardwareWrites.filter(w=>w.kind!=='tdp').length,0);assert.equal(f.tasks.size,0,'healthy settled owner must stop recovery wakeups');f.runtime.stopGamePolicyRuntime();
});
await check('TDP safety: unknown game readiness with empty dedicated bank still restores valid global 55W',async()=>{
 const ports={gameReady:false},f=fixture({mode:'auto',ports});assert.equal(await f.reconcileResidentTdp(),true);
 assert.deepEqual(f.hardwareWrites.map(w=>[w.kind,w.watts]),[['tdp',55]]);assert.equal(f.floating,false);
 const dedicated=fixture({dedicated:true,mode:'auto',ports:{gameReady:false}});assert.equal(await dedicated.reconcileResidentTdp(),false);assert.deepEqual(dedicated.hardwareWrites,[]);
});
await check('TDP safety: wake and late OEM override recover without FPS/GPU or valid CPU',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});f.settings.performanceSchedule.controls.ac.cpuValid=false;
 try{
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 ports.now+=12000;await flushRuntime(f);ports.now+=4000;await flushRuntime(f);f.hardwareWrites.length=0;
 f.publishRuntimePower({known:true,generation:2,suspendSerial:1,observedNotificationSequence:1,publicationRevision:1});
 await flushRuntime(f);assert.equal(f.hardwareWrites.at(-1)?.watts,55);
 ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);assert.equal(f.hardwareWrites.length,3);
 f.hardwareWrites.length=0;
 for(let n=0;n<5;n++){ports.now+=3000;f.publishMonitor({hwDown:false,top:{tdpW:70,cpuPowerValid:true,ts:ports.now},fps:{hardwareObservedAt:ports.now}});await flushRuntime(f);}
 assert.equal(f.hardwareWrites.length,1);assert.equal(f.hardwareWrites[0].watts,55);assert.equal(f.hardwareWrites[0].kind,'tdp');
 }finally{f.runtime.stopGamePolicyRuntime();}
 assert.equal(f.tasks.size,0);ports.now+=30000;f.publishMonitor({top:{tdpW:70,cpuPowerValid:true,ts:ports.now}});assert.equal(f.tasks.size,0);
});
await check('TDP safety: invalid targets, explicit OFF, unknown source and superseded cached owner cannot dispatch',async()=>{
 const cached=fixture({mode:'auto',ports:{}});
 const initial=await initialRepositorySettings();
 initial.performanceSchedule=clone(cached.settings.performanceSchedule);
 const store=createSettingsFixture(freshSettingsCode,initial);
 await store.repo.loadSettings({requireReady:true});
 cached.settingsRepository.readPerformanceScheduleSettings=store.repo.readPerformanceScheduleSettings;
 store.state.readFailure=true;
 await assert.rejects(cached.reconcileResidentTdp(),/fixture sharing\/read error/,'stale schedule authorized TDP correction');
 assert.equal(store.repo.getSettingsRecoveryState().source,'cache');
 assert.equal(cached.hardwareWrites.length,0);
 store.state.readFailure=false;
 assert.equal(await cached.reconcileResidentTdp(),true);
 assert.equal(cached.hardwareWrites.length,1);
 for(const state of ['invalid','off','source','power']){const ports={},f=fixture({mode:'auto',ports});if(state==='invalid')f.settings.performanceSchedule.controls.ac.tdpValid=false;if(state==='off')f.settings.performanceSchedule.suspended=true;if(state==='source')f.sourceMode.value=null;if(state==='power')ports.lifecycle={phase:'resuming',hardwareWritesAllowed:false,generation:2};assert.equal(await f.reconcileResidentTdp(),false);assert.equal(f.hardwareWrites.length,0,state);}
 const ports={},f=fixture({mode:'auto',ports});ports.beforeTdpWrite=async()=>{const c=await f.schedule.loadPerformanceSchedule();c.controls.ac.tdp=15;await f.schedule.savePerformanceSchedule(c)};assert.equal(await f.reconcileResidentTdp(),false);assert.equal(f.hardwareWrites.length,0);
 const rawPorts={},raw=fixture({mode:'auto',ports:rawPorts});rawPorts.beforeTdpWrite=async()=>{raw.settings.performanceSchedule.controls.ac.tdp=15};assert.equal(await raw.reconcileResidentTdp(),false);assert.equal(raw.hardwareWrites.length,0,'direct settings commit invalidates the old cached ceiling without a full reload');
});
await check('TDP safety: missing, stale, repeated and short-peak monitor data never manufacture a correction',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});f.settings.performanceSchedule.controls.ac.cpuValid=false;f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);f.hardwareWrites.length=0;
 for(const invalid of ['missing','stale','repeated','peak']){
  const stamp=ports.now;
  for(let n=0;n<5;n++){ports.now+=3000;f.publishMonitor({hwDown:false,top:{tdpW:invalid==='peak'&&n%2?55:70,cpuPowerValid:invalid!=='missing',ts:ports.now},fps:{hardwareObservedAt:invalid==='stale'?ports.now-7000:invalid==='repeated'?stamp:ports.now}});await flushRuntime(f);}
  f.publishMonitor(null);
 }
 assert.equal(f.hardwareWrites.length,0);assert.equal(f.tasks.size,0);f.runtime.stopGamePolicyRuntime();
});
await check('TDP safety: partial TDP failure retries only TDP, never replays an acknowledged CPU policy',async()=>{
 const ports={now:100000,beforeTdpWrite:()=>{throw Error('fixture transport offline')}},f=fixture({mode:'manual',ports});f.runtime.startGamePolicyRuntime();await flushRuntime(f);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);
 await flushRuntime(f);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);
 ports.beforeTdpWrite=undefined;ports.now+=30000;await flushRuntime(f);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,55);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);f.runtime.stopGamePolicyRuntime();
});
await check('TDP safety: duplicate wake, OFF and a source change cancel delayed corrections of the previous owner',async()=>{
 const ports={now:100000},f=fixture({mode:'manual',ports});
 try{
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);f.hardwareWrites.length=0;
 assert.equal(f.runtime.requestGamePolicyTdpReconciliation(2),false,'a future generation without public Ready cannot start recovery');
 f.publishRuntimePower({known:true,generation:2,suspendSerial:1,observedNotificationSequence:1,publicationRevision:1});
 await flushRuntime(f);assert.equal(f.hardwareWrites.length,1);
 for(let n=0;n<10;n++)assert.equal(f.runtime.requestGamePolicyTdpReconciliation(2),false);
 await flushRuntime(f);assert.equal(f.hardwareWrites.length,1);
 f.sourceMode.value='dc';for(const cb of f.powerListeners)cb();await flushRuntime(f);f.hardwareWrites.length=0;ports.now+=4000;await flushRuntime(f);assert.ok(f.hardwareWrites.every(w=>w.kind==='tdp'&&w.side==='dc'&&w.watts===30));
 await f.schedule.stopPerformanceScheduleAndUseWindowsBalanced();await flushRuntime(f);f.hardwareWrites.length=0;ports.now+=30000;await flushRuntime(f);assert.equal(f.hardwareWrites.length,0);
 }finally{f.runtime.stopGamePolicyRuntime();}
});
await check('TDP safety: queued manual slider edit has priority over a background correction',async()=>{
 const f=fixture({mode:'manual'}),snapshot=await f.schedule.getContinuousPerformanceSnapshot();
 const stop=f.observePower();
 try{
  await new Promise(resolve=>setImmediate(resolve));assert(f.isPowerAdmitted(f.readRuntimePower()));
  const editing=f.schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:15});
  const [edit,recovery]=await Promise.allSettled([editing,f.schedule.reconcilePerformanceScheduleTdp()]);
  assert.equal(recovery.status,'fulfilled');assert.equal(recovery.value,false,'background correction must not supersede an already queued player operation');
  assert.equal(edit.status,'fulfilled');assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,15);
 }finally{stop();}
});
await check('TDP hidden consumer: registered live lease without progress yields to unique TDP-only correction, display packets do not drive it',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});
 const s=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(s.identity,{tdp:30});
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);
 const owner=f.ownerLease;assert.equal(owner.isCurrent(),true);f.hardwareWrites.length=0;ports.floatObservedAt=ports.now;
 for(let n=0;n<4;n++){ports.now+=3000;f.publishDisplayMonitor({hwDown:false,top:{tdpW:44,cpuPowerValid:true,ts:ports.now}});await flushRuntime(f);}
 assert.equal(f.hardwareWrites.length,0,'display-only stream must not own control');
 for(let n=0;n<4;n++){ports.now+=3000;f.publishMonitor({hwDown:false,top:{tdpW:44,cpuPowerValid:true,ts:ports.now}});await flushRuntime(f);}
 assert.deepEqual(f.hardwareWrites,[{kind:'tdp',side:'ac',watts:30}]);assert.equal(f.ownerLease,owner,'no restart or second owner');
 f.runtime.stopGamePolicyRuntime();assert.equal(f.monitorControlListenerCount(),0);
});
await check('TDP control proof cannot span a notification scope change',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});
 const settings=await f.schedule.getContinuousPerformanceSnapshot();
 await f.schedule.updateContinuousPerformanceControls(settings.identity,{tdp:30});
 f.runtime.startGamePolicyRuntime();
 try {
  await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);
  f.hardwareWrites.length=0;
  ports.floatObservedAt = ports.now - 7000;
  const high=async()=>{
   ports.now+=3000;
   f.publishMonitor({hwDown:false,top:{tdpW:44,cpuPowerValid:true,ts:ports.now}});
   await flushRuntime(f);
  };
  await high();await high();
  f.publishRuntimePower({observedNotificationSequence:1,publicationRevision:2,notificationPending:false});
  assert.equal(f.readRuntimePower().observedNotificationSequence,1,'fixture must advance the shared notification scope');
  await high();
  assert.equal(f.hardwareWrites.length,0,'first sample after a new power scope cannot complete the old streak');
  f.publishRuntimePower({publicationRevision:3});
  await high();await high();
  assert.deepEqual(f.hardwareWrites,[{kind:'tdp',side:'ac',watts:30}]);
 } finally {f.runtime.stopGamePolicyRuntime();}
});
await check('TDP control proof retires a queued correction across notification scopes',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});
 const settings=await f.schedule.getContinuousPerformanceSnapshot();
 await f.schedule.updateContinuousPerformanceControls(settings.identity,{tdp:30});
 f.runtime.startGamePolicyRuntime();
 try {
  await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);
  f.hardwareWrites.length=0;
  ports.floatObservedAt = ports.now - 7000;
  ports.isQuickActionBusy = () => true;
  for(let n=0;n<3;++n){
   ports.now+=3000;
   f.publishMonitor({hwDown:false,top:{tdpW:44,cpuPowerValid:true,ts:ports.now}});
   await flushRuntime(f);
  }
  assert.equal(f.hardwareWrites.length,0);
  assert.equal(f.tasks.size,1,'old scope must have queued a correction');
  f.publishRuntimePower({observedNotificationSequence:1,publicationRevision:2,notificationPending:false});
  assert.equal(f.readRuntimePower().observedNotificationSequence,1);
  ports.isQuickActionBusy = () => false;
  await flushRuntime(f);
  assert.equal(f.hardwareWrites.length,0,'queued correction borrowed the successor scope');
 } finally {f.runtime.stopGamePolicyRuntime();}
});
await check('TDP hidden consumer: actively progressing float suppresses duplicate resident corrections',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});const s=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(s.identity,{tdp:30});
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);f.hardwareWrites.length=0;
 for(let n=0;n<60;n++){ports.now+=3000;ports.floatObservedAt=ports.now;f.publishMonitor({hwDown:false,top:{tdpW:44,cpuPowerValid:true,ts:ports.now}});await flushRuntime(f);}
 assert.equal(f.hardwareWrites.length,0);f.runtime.stopGamePolicyRuntime();assert.equal(f.monitorControlListenerCount(),0);
});
await check('TDP recovery: enabled float with expired CPU lease yields only TDP to current saved30 and passive44W correction',async()=>{
 const ports={now:100000},f=fixture({mode:'auto',ports});
 let s=await f.schedule.getContinuousPerformanceSnapshot();await f.schedule.updateContinuousPerformanceControls(s.identity,{tdp:30});assert.equal(f.floating,true);const old=f.ownerLease;
 f.settings.performanceSchedule.controls.ac.cpuValid=false;await f.schedule.loadPerformanceSchedule();assert.equal(old.isCurrent(),false);
 f.hardwareWrites.length=0;assert.equal(await f.reconcileResidentTdp(),true);
 assert.deepEqual(f.hardwareWrites,[{kind:'tdp',side:'ac',watts:30}]);assert.equal(f.ownerLease,old,'TDP recovery must not restart float or CPU');
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);f.hardwareWrites.length=0;
 for(let i=0;i<4;i++){ports.now+=3000;f.publishMonitor({hwDown:false,top:{tdpW:44,cpuPowerValid:true,ts:ports.now}});await flushRuntime(f);}
 assert.deepEqual(f.hardwareWrites,[{kind:'tdp',side:'ac',watts:30}]);assert.equal(f.ownerLease,old);f.runtime.stopGamePolicyRuntime();
});
await check('TDP recovery: first30W write failure retains saved target and recovers independently without CPU/FPS/GPU',async()=>{
 const ports={now:100000,beforeTdpWrite:()=>{throw Error('fixture first write failed')}},f=fixture({mode:'auto',ports});
 f.settings.performanceSchedule.controls.ac.cpuValid=false;f.settings.performanceSchedule.controls.ac.tdpValid=false;
 const s=await f.schedule.getContinuousPerformanceSnapshot(),saved=await f.schedule.updateContinuousPerformanceControls(s.identity,{tdpCeiling:30});
 assert.equal(saved.bank.tdp,30);assert.equal(saved.tdpWriteReceipt.ok,false);assert.equal(saved.bank.cpuValid,false);assert.notEqual(saved.bank.tdpValid,false);
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,0);
 ports.beforeTdpWrite=undefined;ports.now+=30000;await flushRuntime(f);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,30);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,0);f.runtime.stopGamePolicyRuntime();
});
for(const dedicated of [false,true])for(const side of ['ac','dc'])for(const mode of ['auto','manual']) {
 await check(`TDP dropdown: ${dedicated?'dedicated':'global'}/${side}/${mode} explicit ceiling repairs invalid target and leaves CPU invalid`,async()=>{
  const controls=models.normalizeContinuousControls(undefined),other=side==='ac'?'dc':'ac';
  controls[side]={...controls[side],mode,tdp:55,tdpCeiling:55,tdpValid:false,cpuValid:false};
  const original=clone(controls),settings={performanceSchedule:{version:2,configured:true,enabled:true,controls},rtss:{frameRates:frames.frameRatePair({})}};
  const custom={version:1,entries:dedicated?{'game.exe':{enabled:true,displayName:'Game',controls:clone(controls)}}:{},rtss:{}};
  const f=fixture({side,mode,dedicated,ports:{initialSettings:settings,initialCustom:custom}});
  const before=await f.schedule.getContinuousPerformanceSnapshot(),result=await f.schedule.updateContinuousPerformanceControls(before.identity,{tdpCeiling:30});
  assert.equal(result.bank.tdp,30);assert.equal(result.bank.tdpCeiling,30);assert.notEqual(result.bank.tdpValid,false);
  assert.equal(result.bank.cpuValid,false,'TDP selection cannot validate unknown CPU controls');
  assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp'),[{kind:'tdp',side,watts:30}]);
  assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,0);
  assert.deepEqual(clone(result.controls[other]),original[other]);
  const reopened=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(reopened.bank.tdp,30);assert.notEqual(reopened.bank.tdpValid,false);
  if(dedicated)assert.deepEqual(clone(f.settings.performanceSchedule.controls),original,'dedicated edit must not replace global');
  const count=f.hardwareWrites.length;await f.schedule.updateContinuousPerformanceControls(reopened.identity,{tdpCeiling:30});assert.equal(f.hardwareWrites.length,count,'same selection is idempotent');
 });
}
await check('TDP dropdown: original factory-shaped export accepts30 without a slider touch and recovers44W with no FPS/GPU',async()=>{
 const settings={performanceSchedule:{version:2,configured:true,enabled:true,active:{ac:'elite',dc:'medium'},profiles:{}},rtss:{frameRates:frames.frameRatePair({})}},ports={initialSettings:settings,now:100000};
 const f=fixture({side:'ac',ports}),before=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(before.bank.tdpValid,false);
 const saved=await f.schedule.updateContinuousPerformanceControls(before.identity,{tdpCeiling:30});
 assert.notEqual(saved.bank.tdpValid,false);assert.equal(saved.bank.tdp,30);assert.equal(saved.bank.cpuValid,false);
 assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,30);
 f.runtime.startGamePolicyRuntime();await flushRuntime(f);ports.now+=4000;await flushRuntime(f);ports.now+=8000;await flushRuntime(f);f.hardwareWrites.length=0;
 for(let i=0;i<4;i++){ports.now+=3000;f.publishMonitor({hwDown:false,top:{tdpW:44,cpuPowerValid:true,ts:ports.now}});await flushRuntime(f);}
 assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp'),[{kind:'tdp',side:'ac',watts:30}]);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,0);
 f.runtime.stopGamePolicyRuntime();
});
await check('TDP dropdown: valid lower target remains lower; invalid display is replaced by explicit ceiling, unrelated edits do not validate',()=>{
 const base=models.defaultContinuousBank('ac');base.tdp=18;
 const capped=models.patchContinuousBank(base,{tdpCeiling:30},'ac');assert.equal(capped.tdp,18);
 const invalid={...base,tdpValid:false,cpuValid:false};
 const recovered=models.patchContinuousBank(invalid,{tdpCeiling:30},'ac');assert.equal(recovered.tdp,30);assert.notEqual(recovered.tdpValid,false);assert.equal(recovered.cpuValid,false);
 for(const patch of [{auto:{saving:'none'}},{auto:{coreSplit:10}},{mode:'manual'},{frameRate:{fps:30,ceiling:60,lastFps:30}}])assert.equal(models.patchContinuousBank(invalid,patch,'ac').tdpValid,false);
 for(const value of [NaN,Infinity,-Infinity,null,'30',undefined,0,1])assert.throws(()=>models.patchContinuousBank(invalid,{tdpCeiling:value},'ac'));
});
await check('TDP dropdown: ceiling below hardware minimum refuses without saving or silently raising watts',async()=>{
 const f=fixture({mode:'manual',ports:{tdpMinimum:8}}),s=await f.schedule.getContinuousPerformanceSnapshot(),before=JSON.stringify(f.settings);
 await assert.rejects(f.schedule.updateContinuousPerformanceControls(s.identity,{tdpCeiling:3}));
 assert.equal(JSON.stringify(f.settings),before);assert.equal(f.hardwareWrites.length,0);
});
await check('TDP safety: shell starts its sole resident writer before optional fan and media awaits',()=>{
 const app=source('src/App.vue'),start=app.indexOf('  startGamePolicyRuntime();');
 assert(start>app.indexOf('nativePowerControlDir = dir || null;'));assert(start<app.indexOf('  await initializeFanFeature();'));assert(start<app.indexOf('  const initialBackgroundState = await backgroundGet()'));
 assert.equal((app.match(/  startGamePolicyRuntime\(\);/g)||[]).length,1);
 assert(app.includes('requestGamePolicyTdpReconciliation(targetGeneration)'),'committed wake must schedule TDP-only settle checks');
});
assert(results.length>0,'No selected performance ownership case');
const report={pass:results.every(x=>x.pass),count:results.length,failed:results.filter(x=>!x.pass).length,cases:results,selection:filter??'all',notRun,hardwareCalls:0,scope:'Actual performanceSchedule.ts, gamePolicyRuntime.ts, gameCorePolicy.ts and powerLifecycleState.ts with in-memory external boundaries; frame template cases also execute frameRateLimits.ts. AST checks passive callsite wiring. No YMCC process, OS power, service or device execution.',sources:Object.fromEntries(['src/bridge/performanceSchedule.ts','src/bridge/performanceControls.ts','src/bridge/gamePolicyRuntime.ts','src/bridge/gameCorePolicy.ts','src/bridge/powerLifecycleState.ts','src/bridge/frameRateLimits.ts','src/App.vue','src/components/BootSharedPerformance.vue','src/bridge/bootModeGlobalPreferences.ts','src/bridge/inputConfigHash.ts','src/bridge/settingsBaseline.ts','PowerControl/settings-baseline.json','tools/fixtures/performance_memory_fixture.mjs','tools/performance_manual_idle_selftest.mjs'].map(file=>[file,crypto.createHash('sha256').update(source(file)).digest('hex')]))};
if(freshSettingsCompilation)report.repositoryCompilation=freshSettingsCompilation;
const out=process.argv[2]&&!process.argv[2].startsWith('--')?process.argv[2]:null;
const reportPath=arg('--report')||(out?path.join(out,'performance-ownership.json'):null);
if(reportPath){
  const { dir, base } = path.parse(reportPath);
  if (!base || /[<>:"|?*%\x00-\x1f]|[. ]$|^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$) *(?:\.|$)/i.test(base)) {
    throw new Error('Invalid performance ownership report filename');
  }
  const directory = evidenceParent(dir || '.');
  fs.mkdirSync(directory, { recursive: true });
  evidenceParent(directory);
  fs.writeFileSync(path.join(directory, base), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
console.log(JSON.stringify(report,null,2));if(!report.pass)process.exitCode=1;
