import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(path.resolve('package.json'));
const { transformSync } = require('esbuild');
const clone = x => structuredClone(x);
function evaluate(file, imports = {}, globals = {}, expose = []) {
  const module = {exports:{}};
  let source=fs.readFileSync(file,'utf8');
  if(file.endsWith('.vue')){
    const script=source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/);
    if(!script||!expose.length)throw Error('Expected one actual Vue setup script and explicit exports');
    source=script[1]+'\nexport { '+expose.join(',')+' };';
  }
  vm.runInNewContext(transformSync(source,{loader:'ts',format:'cjs'}).code,
    {module,exports:module.exports,require:n=>{if(n in imports)return imports[n];throw Error('Unexpected import '+n)},console,structuredClone,performance,TextEncoder,AbortController,Date,setTimeout,clearTimeout,queueMicrotask,...globals});
  return module.exports;
}
const models = evaluate('src/bridge/performanceControls.ts');
const frameModel = evaluate('src/bridge/frameRateModel.ts');
const personas = evaluate('src/bridge/controllerPersona.ts');
let failFileWrites=false,failBackupWrite=false;
let writeTicket=0,writeState='unknown';
let gameStatusCurrent=true;
let side='ac', game=null, generation=1, flipOnTdp=false, failSave=false, acceptedLimit=150, clockMs=Date.now(), deviceTemplate='portable';
class TestDate extends Date { static now(){return clockMs} }
let settings={rtss:{frameRates:frameModel.frameRatePair({}),future:'KEEP'},performanceSchedule:{configured:false,enabled:false},other:{keep:42}};
const source={value:'ac'}, files=new Map(), writes=[], listeners=new Set();
const sourcePath='C:\\SOFT\\YeMan\\PowerControl\\game-custom.json';
files.set(sourcePath,JSON.stringify({version:1,entries:{},rtss:{}}));
const frames={...frameModel,ensureGlobalFrameRates:async()=>clone(settings.rtss.frameRates),
  applyIndependentFrameRates:async()=>{writes.push({kind:'fps'});return true},publishFrameRatesChanged(){}};
const target={getPolicyGame:()=>game,detectPolicyGame:async()=>game,gamePolicyKey:g=>(g.path||g.name).split(/[\\/]/).pop().toLowerCase(),isPolicyTargetCurrent:t=>!!game&&game.pid===t.pid&&game.processCreated===t.processCreated};
const sectionRevisions=new Map();
const repository={SETTINGS_FILE:sourcePath.replace(/game-custom\.json$/i,'yeman-settings.json'),
  validateSettingsRead:async()=>{},
  readPerformanceScheduleSettings:async includeStartup=>({performanceSchedule:clone(settings.performanceSchedule??{}),
    bootMode:settings.extensions?.bootModes?.current??null,activeBoot:settings.extensions?.bootModesActiveBoot??null,
    startupSettings:includeStartup?clone(settings):undefined}),
  getSettingsSectionRevision:key=>{const json=JSON.stringify(settings[key]??{}),previous=sectionRevisions.get(key);if(!previous||previous.json!==json||previous.generation!==generation)sectionRevisions.set(key,{json,generation,revision:(previous?.revision||0)+1});return sectionRevisions.get(key).revision},
  getSettingsGeneration:()=>generation,assertSettingsGeneration:g=>{if(g!==generation)throw Error('generation')},
  readSettingsSection:async key=>clone(settings[key]||{}),mergeSettings:(a,b)=>({...a,...b}),
  saveSettingsSection:async(key,value)=>{if(failSave)throw Error('disk full');settings[key]=clone(value)},replaceSettingsSection:async(key,value)=>{settings[key]=clone(value)},
  updateSettings:async mutate=>{const next=clone(settings);mutate(next);if(failSave)throw Error('disk full');settings=next}};
const yeman={detectPerformanceTemplate:async()=>deviceTemplate,detectPowerMode:async()=>side,detectPowerModeReliable:async()=>side,ensureRememberedYemanSchemeActive:async()=>{},
  sliderAggrToWindowsValue:slider=>Math.max(0,Math.min(100,100-Math.round(slider))),
  setActiveSchemeForPowerScope:async scheme=>{assert.equal(scheme,'test-yeman');return true},
  setCoreModeForPowerScope:async(side,mode)=>{writes.push({kind:'core',side,mode});return true},
  getTdpHardwareMinimum:()=>2,getTdpHardwareMaximum:()=>150,getTdpExecutionCapability:async()=>({selected:'fixture'}),
  detectCoreArchitecture:async()=>({heterogeneous:true}),PW:{YEMAN:'test-yeman'},getActiveScheme:async()=> 'test-yeman',setActiveScheme:async()=>{},
  setCoreModeAc:async mode=>writes.push({kind:'core',side:'ac',mode}),setCoreModeDc:async mode=>writes.push({kind:'core',side:'dc',mode}),
  setTdp:async(s,w,opts={})=>{opts.onAccepted?.(Math.min(acceptedLimit,w));writes.push({kind:'tdp',side:s,w});if(flipOnTdp){side='dc';source.value='dc';flipOnTdp=false}return true},
  applyManualPowerParams:async p=>{writes.push({kind:'cpu',...clone(p)});return true},applyCpuProfilePowerParams:async()=>{},rebuildYemanScheme:async()=>{},setRtssLimit:async()=>{},readRtssLimit:async()=>120};
// The existing hardware port owns one in-memory float run; edits retain its lease.
let floatOwner=null;
const autofloat={
  disableFloat:async()=>{floatOwner=null;writes.push({kind:'stop'})},
  enableContinuousFloat:async(bank,s,t,current,applyCore,receipt)=>{floatOwner={bank:clone(bank),side:s,current,receipt,tdpApplied:receipt?.accepted??0,paused:false};writes.push({kind:'float',side:s,tdp:bank.tdp,target:t,receipt})},
  getFloatInfo:()=>({enabled:floatOwner!==null,tdpApplied:floatOwner?.tdpApplied??0}),
  pauseContinuousFloatForTdpEdit:async()=>{
    const owner=floatOwner;if(!owner||owner.paused)return null;
    owner.paused=true;
    const current=()=>floatOwner===owner;
    const release=()=>{owner.paused=false};
    try {
      if(!await owner.current()||!current()){release();return null}
      return {current,release,accept(requested,accepted){
        if(!current())return;
        const maximum=Math.max(yeman.getTdpHardwareMinimum(),Math.min(yeman.getTdpHardwareMaximum(),requested));
        const confirmed=accepted!==null&&Number.isFinite(accepted)&&accepted>=yeman.getTdpHardwareMinimum()&&accepted<=maximum;
        owner.bank.tdp=confirmed?accepted:maximum;owner.tdpApplied=confirmed?accepted:0;owner.receipt={requested,accepted};
      }};
    } catch(error) {release();throw error}
  },
  updateContinuousFloatCoreRules:bank=>{if(floatOwner)for(const key of ['coreSplit','coreLow','coreHigh'])floatOwner.bank.auto[key]=bank.auto[key]},
  holdContinuousFloatAfterCoreChange:()=>{if(floatOwner)floatOwner.holdUntil=clockMs+10000},
  setFloatRtssLinked(){},cancelPendingRtssSync(){},notifyTdpMaxChanged:async()=>{},applyFloatSettings:async()=>{},enableFloat:async()=>{},setFloatTarget:async()=>{},
};
const snapshots=evaluate('src/bridge/settingsSnapshot.ts',{vue:require('vue')});
const profileReady=(generation=1,publicationRevision=10)=>({phase:'ready',known:true,hardwareWritesAllowed:true,
  generation,publicationRevision,suspendSerial:generation+4,observedNotificationSequence:generation+6,notificationPending:false});
let profilePowerFact=profileReady(), profilePowerRead, profileWrites=[], profileReadHook;
const profilePower=evaluate('src/bridge/powerLifecycleState.ts',{'./ipc':{invoke:async()=>profilePowerFact,on:()=>()=>{}}});
const schedule=evaluate('src/bridge/performanceSchedule.ts',{
  './settingsSnapshot':snapshots,
  './powerLifecycleState':profilePower,
  './tdpStaticDiagnostics':{observePerformanceReceipt(){}},
  './bootModeGlobalPreferences':evaluate('src/bridge/bootModeGlobalPreferences.ts',{'./inputConfigHash':evaluate('src/bridge/inputConfigHash.ts'),'./settingsBaseline':evaluate('src/bridge/settingsBaseline.ts',{'../../PowerControl/settings-baseline.json':JSON.parse(fs.readFileSync('PowerControl/settings-baseline.json','utf8'))})}),
  './controllerPersona':personas,
  './performanceControls':models,'./powerSource':{powerSourceMode:source},'./gameCorePolicy':{detectGameCorePolicy:async()=>({detected:true,heterogeneous:true,smtAvailable:true}),applyGameCorePolicy:async(t,m,h)=>{writes.push({kind:'smt',pid:t.pid,h});return {ok:true,applied:true}}},
  './gamePolicyTarget':target,'./api':{powerLifecycle:{get:async()=>profilePowerRead?profilePowerRead():profilePowerFact},fs:{
    gameCustomWriteTicket:async()=>{writeState='reserved';return ++writeTicket;},
    gameCustomWriteStatus:async ticket=>({ticket,state:ticket===writeTicket?writeState:'unknown'}),
    gameCustomWriteCurrent:async()=>({ticket:writeTicket,state:writeState,remainingMs:0}),
    exists:async p=>files.has(p),readTextFile:async p=>{profileReadHook?.(p);return files.get(p);},
    writeTextFileAtomic:async(p,v,_limit,options)=>{profileWrites.push({p,options});if(failFileWrites&&p===sourcePath||failBackupWrite&&p===sourcePath+'.bak'){writeState='failed';throw Error('disk full');}files.set(p,v);writeState='committed';},
    writeTextFile:async(p,v)=>{files.set(p,v)},
  }},
  './frameRateLimits':frames,'./settingsRepository':repository,'./gamedetect':{detectGame:async()=>game,isGameStatusCurrent:()=>gameStatusCurrent,isCurrentGameTarget:t=>!!game&&game.pid===t.pid&&String(game.processCreated)===String(t.processCreated)&&(!t.path||t.path.toLowerCase()===game.path.toLowerCase())&&(t.identityGeneration===undefined||t.identityGeneration===game.identityGeneration),validateGameTarget:async()=>game},'./yeman':yeman,'./cpuProfiles':{loadCpuProfiles:async()=>({profiles:{}})},
  './autofloat':autofloat,
},{Date:TestDate});

if(process.argv.includes('--target-identity')){
 repository.loadSettings=async()=>clone(settings);
 const {verifyTargetIdentity,verifyInputPreflight}=await import('./fixtures/game_profile_target/verify.mjs');
 const selectedAt=process.argv.indexOf('--target-case');
 const selection=selectedAt<0?'identity':process.argv[selectedAt+1];
 if(!['identity','input-preflight','input-preflight-switch','input-preflight-controls'].includes(selection))throw Error('Invalid target case selection');
 const keyModule=evaluate('src/bridge/gamePolicyHysteresis.ts');
 const helper=evaluate('src/bridge/gameCustomProfileTarget.ts',{'./gamePolicyHysteresis':keyModule});
 const index=process.argv.indexOf('--out-dir');if(index<0||!process.argv[index+1])throw Error('--out-dir is required');
 const output=path.resolve(process.argv[index+1]);
 await (selection==='identity'?verifyTargetIdentity:verifyInputPreflight)({output,schedule,models,frames,clone,selection,vue:require('vue'),
  capture:helper.captureGameCustomProfileTarget,
  setGame:value=>{game=value},setGeneration:value=>{generation=value},setCurrent:value=>{gameStatusCurrent=value},
  state:()=>({files:[...files],settings:clone(settings),writes:clone(writes),custom:files.get(sourcePath)}),evaluate,keyModule});
 process.exit(process.exitCode||0);
}
const cases=[];
async function check(name,run){await run();cases.push(name)}
function merge(base,patch){const out=clone(base);for(const [key,value] of Object.entries(patch)){out[key]=value&&typeof value==='object'&&!Array.isArray(value)?merge(out[key]&&typeof out[key]==='object'?out[key]:{},value):clone(value)}return out}
repository.mergeSettings=merge;
settings.input={schemaVersion:1,revision:1,outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true},gyroMotion:{enabled:true,preset:'fps',activePreset:'fps',gyroWeight:1.8,virtualPadLink:true,presets:{fps:{gyroWeight:1.8}}},ownership:{},buttonMapping:{}};
repository.loadSettings=async()=>clone(settings);
let baseWrites=0;
const inputListeners=new Set();
repository.onInputSettingsChanged=cb=>{inputListeners.add(cb);return()=>inputListeners.delete(cb)};
repository.compareAndSwapInputSettings=async(revision,patch,isCurrent)=>{if(isCurrent&&!isCurrent())throw Error('cancelled');if(revision!==settings.input.revision)return {ok:false,reason:'revision-conflict',value:clone(settings.input)};if(settings.input.gameOverride&&!Object.hasOwn(patch,'gameOverride'))return {ok:false,reason:'game-override-active',value:clone(settings.input)};baseWrites++;settings.input=merge(settings.input,patch);settings.input.revision++;for(const cb of [...inputListeners])cb(clone(settings.input));return {ok:true,revision:settings.input.revision,value:clone(settings.input)}};
const policyListeners=new Set();target.subscribePolicyGameStatus=cb=>{policyListeners.add(cb);return()=>policyListeners.delete(cb)};
function setGame(value){game=value;for(const cb of [...policyListeners])cb(game)}
const gyroModel=evaluate('src/bridge/gyroPresetModel.ts',{'./hcInputUtils':{HC_MIN_GYRO_THRESHOLD_DPS:0.1}});
const overlay=evaluate('src/bridge/gameInputOverride.ts');
const editor=evaluate('src/bridge/gameInputEditor.ts',{'./gyroPresetModel':gyroModel,'./settingsRepository':repository});
const makeGame=(pid,name='a.exe')=>({pid,processCreated:String(1000+pid),name,path:'C:/Games/'+name,title:name,ts:0});
const profileTarget=()=>({exe:target.gamePolicyKey(game),pid:game.pid,processCreated:game.processCreated,path:game.path,identityGeneration:game.identityGeneration,generation});
const a=makeGame(9);setGame(a);
if(process.argv.includes('--removal-power')){
 files.set(sourcePath,JSON.stringify({version:1,entries:{'a.exe':{enabled:true,displayName:'Game A'}},rtss:{}}));
await check('睡前的专属删除确认不能使用新 Ready，也不预约写入',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 const publish=next=>{profilePowerFact=next;profilePower.beginSharedPowerLifecycleReadback()(next);};
 try{
  publish(profileReady());const permit=profilePower.captureSharedPowerPublicationPermit();assert(permit);
  const current=profileTarget(),custom=await schedule.loadGameCustomConfig('read-only');
  const revision=JSON.stringify([custom.entries['a.exe'],custom.rtss['a.exe']]);
  const before=files.get(sourcePath), ticket=writeTicket,count=profileWrites.length;
  publish(profileReady(2,11));
  await assert.rejects(schedule.removeGameCustomProfile(current,revision,permit,false));
  assert.equal(files.get(sourcePath),before);assert.equal(writeTicket,ticket);assert.equal(profileWrites.length,count);
 }finally{stop();profilePowerFact=profileReady();}
});
await check('Native 读回比页面通知早，写前撤销且保留原配置',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 try{
  profilePower.beginSharedPowerLifecycleReadback()(profilePowerFact);
  const permit=profilePower.captureSharedPowerPublicationPermit();assert(permit);
  const custom=await schedule.loadGameCustomConfig('read-only'),before=files.get(sourcePath),ticket=writeTicket,count=profileWrites.length;
  const revision=JSON.stringify([custom.entries['a.exe'],custom.rtss['a.exe']]);
  profilePowerRead=()=>profileReady(1,11);
  await assert.rejects(schedule.removeGameCustomProfile(profileTarget(),revision,permit,false));
  assert.equal(files.get(sourcePath),before);assert.equal(writeTicket,ticket);assert.equal(profileWrites.length,count);
 }finally{profilePowerRead=undefined;stop();}
});
await check('同许可确认成功，所有写入携带原三元组和 publication',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 try{
  profilePower.beginSharedPowerLifecycleReadback()(profilePowerFact);
  const permit=profilePower.captureSharedPowerPublicationPermit();assert(permit);
  const custom=await schedule.loadGameCustomConfig('read-only'),count=profileWrites.length;
  const revision=JSON.stringify([custom.entries['a.exe'],custom.rtss['a.exe']]);
  await schedule.removeGameCustomProfile(profileTarget(),revision,permit,false);
  assert.equal((await schedule.loadGameCustomConfig('read-only')).entries['a.exe'],undefined);
  const observed=profileWrites.slice(count);assert(observed.some(row=>row.p===sourcePath));
  for(const {options} of observed){assert.deepEqual(Array.from(options.powerScope),[1,5,7]);assert.equal(options.powerPublicationRevision,10);assert.equal(options.requireExactPowerPublication,true);}
 }finally{stop();}
});
await check('Decky 删除动作保留进入时许可，跨 publication 不交给写入，重发新动作可成功',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 const publish=next=>{profilePowerFact=next;profilePower.beginSharedPowerLifecycleReadback()(next);};
 const profile={version:1,entries:{'a.exe':{enabled:true,displayName:'Game A'}},rtss:{}};
 files.set(sourcePath,JSON.stringify(profile));
 try{
  publish(profileReady());
  const keyed=evaluate('src/bridge/gamePolicyHysteresis.ts');
  const targetModule=evaluate('src/bridge/gameCustomProfileTarget.ts',{'./gamePolicyHysteresis':keyed});
  const mirror=evaluate('src/bridge/deckyProfileActions.ts',{'./gamePolicyHysteresis':keyed,'./gameCustomProfileTarget':targetModule,
    './deckyGameActions':{gameMirrorIdentity:g=>g?'fixture-game':'',makeGameMirrorEntry(){assert.fail('wrong branch');}}});
  const normalized=await schedule.loadGameCustomConfig('read-only');
  const seq={generation:1,revision:1,gameIdentity:'fixture-game',gameAdmission:{profile:mirror.gameProfileRevision(normalized,'a.exe')},checkpoint(){}};
  const command={field:'profile',value:'global'};
  let rotate=true, removes=0, restores=0;
  const actions=mirror.createProfileMirrorActions({allowed:()=>true,game:()=>game,label:()=>game.name,settingsGeneration:()=>generation,
    power:async()=>profilePowerFact,acquire:()=>()=>{},captureProfilePower:profilePower.captureSharedPowerPublicationPermit,
    load:async access=>{assert.equal(access,'read-only');if(rotate)publish(profileReady(1,11));return normalized;},
    remove:async(...args)=>{++removes;await schedule.removeGameCustomProfile(...args);},restore:async current=>{assert(current());++restores;return 'global';}});
  await assert.rejects(actions.execute(command,seq),/GAME_PROFILE_POWER_NOT_READY/);
  assert.equal(removes,0);assert.equal(restores,0);
  rotate=false;
  const changed=JSON.stringify({...profile,autoMemory:true});
  files.set(sourcePath,changed);
  await assert.rejects(actions.execute(command,seq),/自动添加设置已变化/);
  assert.equal(files.get(sourcePath),changed);
  assert.equal(removes,1);assert.equal(restores,0);
  normalized.autoMemory=true;
  const fresh=await actions.execute(command,seq);assert.equal(fresh.saved,true);assert.equal(fresh.applied,true);
  assert.equal(removes,2);assert.equal(restores,1);assert.equal(profileWrites.at(-1).options.powerPublicationRevision,11);
  assert.equal(schedule.isGameCustomAutoMemoryExcluded(await schedule.loadGameCustomConfig('read-only'),'a.exe'),true);
 }finally{stop();profilePowerFact=profileReady();}
});
await check('专属导入不接受退役 publication，手工创建同样不得越界读取',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 const publish=next=>{profilePowerFact=next;profilePower.beginSharedPowerLifecycleReadback()(next);};
 try{
  files.set(sourcePath,JSON.stringify({version:1,entries:{},rtss:{}}));
  publish(profileReady());const permit=profilePower.captureSharedPowerPublicationPermit();assert(permit);
  const before=files.get(sourcePath),ticket=writeTicket,count=profileWrites.length;
  const entry={enabled:true,displayName:'Game A',controls:models.normalizeContinuousControls({})};
  const revision=JSON.stringify([null,null]);
  publish(profileReady(1,11));
  await assert.rejects(schedule.importGameCustomProfile(profileTarget(),revision,entry,frames.frameRatePair({}),()=>{},permit),/电源状态/);
  await assert.rejects(schedule.createGameCustomProfile(profileTarget(),'Game A',{power:permit}),/电源状态/);
  assert.equal(files.get(sourcePath),before);assert.equal(writeTicket,ticket);assert.equal(profileWrites.length,count);
  const fresh=profilePower.captureSharedPowerPublicationPermit();assert(fresh);
  await schedule.importGameCustomProfile(profileTarget(),revision,entry,frames.frameRatePair({}),()=>{},fresh);
  assert.equal((await schedule.loadGameCustomConfig('read-only')).entries['a.exe'].displayName,'Game A');
  assert.equal(profileWrites.at(-1).options.powerPublicationRevision,11);
  assert.equal(profileWrites.at(-1).options.requireExactPowerPublication,true);
 }finally{stop();profilePowerFact=profileReady();}
});
await check('手工创建的配置读在睡眠后返回时不准入；新操作可以创建',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 const publish=next=>{profilePowerFact=next;profilePower.beginSharedPowerLifecycleReadback()(next);};
 const settingsRead=()=>({performanceSchedule:clone(settings.performanceSchedule)});
 frames.loadGlobalFrameRates=async()=>clone(settings.rtss.frameRates);
 let entered,release;
 const started=new Promise(resolve=>{entered=resolve;});
 const held=new Promise(resolve=>{release=resolve;});
 repository.readPerformanceScheduleSettings=async()=>{entered();await held;return settingsRead();};
 try{
  files.set(sourcePath,JSON.stringify({version:1,entries:{},rtss:{}}));
  publish(profileReady());const original=profilePower.captureSharedPowerPublicationPermit();assert(original);
  const count=profileWrites.length,ticket=writeTicket;
  const adding=schedule.createGameCustomProfile(profileTarget(),'Game A',{power:original});
  await Promise.race([started,adding.then(()=>assert.fail('expected settings read'))]);
  publish(profileReady(2,11));release();await assert.rejects(adding,/电源状态/);
  assert.equal(profileWrites.length,count);assert.equal(writeTicket,ticket);
  const fresh=profilePower.captureSharedPowerPublicationPermit();assert(fresh);
  assert.equal(await schedule.createGameCustomProfile(profileTarget(),'Manual A',{power:fresh}),true);
  assert.equal((await schedule.loadGameCustomConfig('read-only')).entries['a.exe'].displayName,'Manual A');
  assert.equal(profileWrites.at(-1).options.powerPublicationRevision,11);
 }finally{release();stop();profilePowerFact=profileReady();}
});
await check('Decky 导入的最后快照不能把旧动作换成新许可',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 const publish=next=>{profilePowerFact=next;profilePower.beginSharedPowerLifecycleReadback()(next);};
 try{
  files.set(sourcePath,JSON.stringify({version:1,entries:{},rtss:{}}));publish(profileReady());
  const keyed=evaluate('src/bridge/gamePolicyHysteresis.ts');
  const targetModule=evaluate('src/bridge/gameCustomProfileTarget.ts',{'./gamePolicyHysteresis':keyed});
  const mirror=evaluate('src/bridge/deckyProfileActions.ts',{'./gamePolicyHysteresis':keyed,'./gameCustomProfileTarget':targetModule,
    './deckyGameActions':{gameMirrorIdentity:g=>g?'fixture-game':'',makeGameMirrorEntry:()=>({displayName:'Decky A'})}});
  const knobs=models.normalizeContinuousControls({});
  const state={identity:{scope:'global'},controls:knobs,frameRates:frames.frameRatePair({}),hyperThreadMode:'default'};
  const baseline=await schedule.loadGameCustomConfig('read-only'), scheme={};
  const command={field:'profile',value:'dedicated'};
  const context={generation:1,revision:1,gameIdentity:'fixture-game',checkpoint(){},gameAdmission:{
    profile:mirror.gameProfileRevision(baseline,'a.exe'),schedule:JSON.stringify(scheme),profileSource:mirror.gameProfileImportSource(state)}};
  let count=0,snapshots=0,rotate=true;
  const actions=mirror.createProfileMirrorActions({allowed:()=>true,game:()=>game,label:()=>game.name,settingsGeneration:()=>generation,
    captureProfilePower:profilePower.captureSharedPowerPublicationPermit,power:async()=>profilePowerFact,acquire:()=>()=>{},
    load:async access=>{assert.equal(access,'read-only');return baseline;},schedule:async()=>scheme,currentSchedule:()=>scheme,
    snapshot:async()=>{if(++snapshots===2&&rotate)publish(profileReady(1,11));return state;},
    import:async(...args)=>{++count;await schedule.importGameCustomProfile(...args);},restore:async current=>{assert(current());return 'global';}});
  await assert.rejects(actions.execute(command,context),/GAME_PROFILE_POWER_NOT_READY/);
  assert.equal(count,0);assert.equal((await schedule.loadGameCustomConfig('read-only')).entries['a.exe'],undefined);
  rotate=false;
  assert.equal((await actions.execute(command,context)).saved,true);assert.equal(count,1);
  assert.equal(profileWrites.at(-1).options.powerPublicationRevision,11);
  const disabled=await schedule.loadGameCustomConfig('read-only');
  Object.assign(disabled.entries['a.exe'],{enabled:false,displayName:'Saved A',futureField:27});
  disabled.entries['a.exe'].controls.ac.tdp=17;
  disabled.entries['a.exe'].controls.dc.tdp=9;
  disabled.rtss['a.exe'].acFps=42;
  disabled.autoMemoryExcluded=['a.exe','other.exe'];
  files.set(sourcePath,JSON.stringify(disabled));
  Object.assign(baseline,await schedule.loadGameCustomConfig('read-only'));
  context.gameAdmission.profile=mirror.gameProfileRevision(baseline,'a.exe');
  const restoreCommand={field:'profile',value:'restore'};
  const restored=await actions.execute(restoreCommand,context);
  const actual=await schedule.loadGameCustomConfig('read-only');
  assert.deepEqual(structuredClone(actual.entries['a.exe']),{...structuredClone(baseline.entries['a.exe']),enabled:true});
  assert.deepEqual(actual.rtss,baseline.rtss);
  assert.deepEqual(structuredClone(actual.autoMemoryExcluded),['other.exe']);
  assert.match(restored.notice,/恢复/);
  await assert.rejects(actions.execute(restoreCommand,context),/专属配置已变化/);
  const beforeNoop=profileWrites.length;
  assert.equal((await actions.execute({field:'profile',value:'global'},context)).saved,false);
  assert.equal(profileWrites.length,beforeNoop);
 }finally{stop();profilePowerFact=profileReady();}
});
await check('自动记忆开关不能借用新 Ready，变更只触及原 opt-in',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 const publish=next=>{profilePowerFact=next;profilePower.beginSharedPowerLifecycleReadback()(next);};
 try{
  files.set(sourcePath,JSON.stringify({version:1,autoMemory:false,autoMemoryExcluded:['other.exe'],entries:{},rtss:{}}));
  publish(profileReady());const original=profilePower.captureSharedPowerPublicationPermit();assert(original);
  const before=files.get(sourcePath),count=profileWrites.length,ticket=writeTicket;
  publish(profileReady(2,11));
  await assert.rejects(schedule.setGameCustomAutoMemory(true,generation,original),/电源状态/);
  assert.equal(files.get(sourcePath),before);assert.equal(profileWrites.length,count);assert.equal(writeTicket,ticket);
  const fresh=profilePower.captureSharedPowerPublicationPermit();assert(fresh);
  await schedule.setGameCustomAutoMemory(true,generation,fresh);
  const current=await schedule.loadGameCustomConfig('read-only');
  assert.equal(current.autoMemory,true);assert.deepEqual(Array.from(current.autoMemoryExcluded),['other.exe']);
  assert.equal(Object.keys(current.entries).length,0);assert.equal(Object.keys(current.rtss).length,0);
  assert.equal(profileWrites.at(-1).options.powerPublicationRevision,11);
  assert.equal(profileWrites.at(-1).options.requireExactPowerPublication,true);
 }finally{stop();profilePowerFact=profileReady();}
});
await check('自动添加遇到主文件或备份临时读失败时不允许用空配置覆盖，重试保留已有预设',async()=>{
 const backup=sourcePath+'.bak';
 const raw=JSON.stringify({version:1,entries:{'a.exe':{enabled:true,displayName:'A'}},rtss:{'a.exe':{acFps:42}},autoMemory:false});
 try{
  for(const failed of [sourcePath,backup]){
   files.set(sourcePath,raw);files.set(backup,raw);
   const ticket=writeTicket;
   profileReadHook=p=>{if(p===failed){profileReadHook=undefined;throw Error('temporary read failure');}};
   await assert.rejects(schedule.setGameCustomAutoMemory(true,generation),/temporary read failure/);
   assert.equal(writeTicket,ticket);assert.equal(files.get(sourcePath),raw);assert.equal(files.get(backup),raw);
   await schedule.setGameCustomAutoMemory(true,generation);
   const saved=JSON.parse(files.get(sourcePath));
   assert.equal(saved.autoMemory,true);assert.equal(saved.entries['a.exe'].displayName,'A');assert.equal(saved.rtss['a.exe'].acFps,42);
  }
 }finally{profileReadHook=undefined;}
});
await check('从备份恢复时拒绝编辑期间和保存前被替换的备份，重试读取最新内容',async()=>{
 const backup=sourcePath+'.bak';
 const document=name=>JSON.stringify({version:1,entries:{'a.exe':{enabled:true,displayName:name}},rtss:{'a.exe':{dcFps:36}}});
 const previous=files.get(sourcePath),priorBackup=files.get(backup);
 try{
  for(const at of [2,3]){
   files.set(sourcePath,'{broken');files.set(backup,document('old'));
   let reads=0;
   profileReadHook=p=>{if(p===backup&&++reads===at)files.set(backup,document('new'));};
   await assert.rejects(schedule.setGameCustomAutoMemory(true,generation),/备份.*变化/);
   assert.equal(files.get(sourcePath),'{broken');assert.equal(files.get(backup),document('new'));
   profileReadHook=undefined;
   await schedule.setGameCustomAutoMemory(true,generation);
   const saved=JSON.parse(files.get(sourcePath));
   assert.equal(saved.entries['a.exe'].displayName,'new');assert.equal(saved.rtss['a.exe'].dcFps,36);
   assert.equal(saved.autoMemory,true);assert.equal(files.get(backup),document('new'));
  }
 }finally{profileReadHook=undefined;files.set(sourcePath,previous);files.set(backup,priorBackup);}
});
await check('旧版专属迁移后可在同一操作内保存自动添加并保留原预设',async()=>{
 const backup=sourcePath+'.bak',oldMain=files.get(sourcePath),oldBackup=files.get(backup),legacy=settings.gameCustom;
 try{
  files.delete(sourcePath);files.delete(backup);
  settings.gameCustom={version:1,entries:{'A.EXE':{enabled:true,displayName:'Legacy A',menuBrightness:0,extra:{keep:true}}},rtss:{'a.exe':{acFps:48}},autoMemory:false};
  const original=clone(settings.gameCustom);
  await schedule.setGameCustomAutoMemory(true,generation);
  const saved=JSON.parse(files.get(sourcePath));
  assert.equal(saved.autoMemory,true);assert.equal(saved.entries['a.exe'].displayName,'Legacy A');
  assert.equal(saved.rtss['a.exe'].acFps,48);assert.equal(JSON.parse(files.get(backup)).autoMemory,false);
  assert.deepEqual(JSON.parse(files.get(backup)),original);
  files.set(sourcePath,'{broken');
  const recovered=await schedule.loadGameCustomConfig('read-only',{requireReady:true});
  assert.equal(recovered.entries['a.exe'].menuBrightness,0);
  assert.equal(recovered.entries['a.exe'].extra.keep,true);
  assert.equal(recovered.rtss['a.exe'].acFps,48);
  assert.equal(schedule.getGameCustomRecoveryState().source,'backup');
  assert.deepEqual(Object.keys(settings.gameCustom.entries),[]);
 }finally{files.set(sourcePath,oldMain);files.set(backup,oldBackup);settings.gameCustom=legacy;}
});
for(const failure of ['disk','peer-backup','peer-main'])await check('迁移失败保留原专属设置：'+failure,async()=>{
 const backup=sourcePath+'.bak',oldMain=files.get(sourcePath),oldBackup=files.get(backup),legacy=settings.gameCustom;
 const original={version:1,entries:{'a.exe':{enabled:true,menuBrightness:72}},rtss:{'a.exe':{acFps:43}},autoMemory:false};
 const changed=JSON.stringify({...original,peer:'keep'});
 try{
  files.delete(sourcePath);files.delete(backup);settings.gameCustom=clone(original);
  failBackupWrite=failure==='disk';
  profileReadHook=p=>{
   if(failure==='peer-backup'&&p===sourcePath)files.set(backup,changed);
   if(failure==='peer-main'&&p===backup)files.set(sourcePath,changed);
  };
  await assert.rejects(schedule.setGameCustomAutoMemory(true,generation),/disk full|迁移期间已变化/);
  assert.deepEqual(settings.gameCustom,original);
  if(failure==='peer-backup')assert.equal(files.get(backup),changed);
  if(failure==='peer-main')assert.equal(files.get(sourcePath),changed);
  if(failure==='disk')assert.equal(files.has(backup),false);
 }finally{
  failBackupWrite=false;profileReadHook=undefined;settings.gameCustom=legacy;
  for(const [path,value] of [[sourcePath,oldMain],[backup,oldBackup]])if(value===undefined)files.delete(path);else files.set(path,value);
 }
});
await check('菜单打开后主备均损坏时拒绝局部更新，完整修复保留损坏原件',async()=>{
 const backup=sourcePath+'.bak',oldMain=files.get(sourcePath),oldBackup=files.get(backup);
 try{
  const original=JSON.stringify({version:1,entries:{'a.exe':{enabled:true,displayName:'A'}},rtss:{'a.exe':{acFps:48}},autoMemory:false});
  files.set(sourcePath,original);
  const good=await schedule.loadGameCustomConfig('read-only',{requireReady:true});
  files.set(sourcePath,'{bad-main');files.set(backup,'{bad-backup');
  const ticket=writeTicket;
  await assert.rejects(schedule.loadGameCustomConfig('read-only',{requireReady:true,forAutoMemory:true}),/可靠读取/);
  await assert.rejects(schedule.setGameCustomAutoMemory(true,generation),/损坏/);
  assert.equal(writeTicket,ticket);assert.equal(files.get(sourcePath),'{bad-main');assert.equal(files.get(backup),'{bad-backup');
  await schedule.saveGameCustomConfig(good);
  const restored=await schedule.loadGameCustomConfig('read-only',{requireReady:true});
  assert.equal(restored.entries['a.exe'].displayName,'A');assert.equal(restored.rtss['a.exe'].acFps,48);
  for(const [path,raw] of [[sourcePath,'{bad-main'],[backup,'{bad-backup']])
   assert([...files].some(([name,value])=>name.startsWith(path+'.corrupt-')&&value===raw));
 }finally{files.set(sourcePath,oldMain);files.set(backup,oldBackup);}
});
await check('自动记忆开关第二次电源读回拒绝晚到的撤销，不预约文件写入',async()=>{
 const stop=profilePower.onSharedPowerLifecycle(()=>{});
 try{
  files.set(sourcePath,JSON.stringify({version:1,autoMemory:true,entries:{},rtss:{}}));
  profilePower.beginSharedPowerLifecycleReadback()(profilePowerFact);
  const permit=profilePower.captureSharedPowerPublicationPermit();assert(permit);
  const before=files.get(sourcePath),count=profileWrites.length,ticket=writeTicket;
  let reads=0;
  profilePowerRead=()=>++reads===1?profilePowerFact:{...profileReady(1,11),phase:'suspended',hardwareWritesAllowed:false};
  await assert.rejects(schedule.setGameCustomAutoMemory(false,generation,permit),/电源状态/);
  assert.equal(reads,2);assert.equal(writeTicket,ticket);assert.equal(profileWrites.length,count);
  assert.equal(files.get(sourcePath),before);
 }finally{profilePowerRead=undefined;stop();profilePowerFact=profileReady();}
});
 console.log(JSON.stringify({ok:true,cases}));process.exit(0);
}
const stopProfilePower=profilePower.onSharedPowerLifecycle(()=>{});
profilePower.beginSharedPowerLifecycleReadback()(profileReady());
const config=await schedule.loadPerformanceSchedule();const controls=schedule.continuousControlsFromSchedule(config);
await schedule.saveGameCustomConfig({version:1,entries:{'a.exe':{enabled:true,displayName:'Game A',ac:config.profiles.ac.performance,dc:config.profiles.dc.performance,controls,padPersona:'elite',gyroOverride:'racing',gyroPreset:'racing',inputOverrides:{gyroMotion:{gyroWeight:9.9}}}},rtss:{}});
await check('性能页仍跟随专属，TDP编辑保留全局和DC',async()=>{
 const base=JSON.stringify(settings.performanceSchedule),s=await schedule.getContinuousPerformanceSnapshot('effective');assert.equal(s.identity.scope,'dedicated');assert.equal(s.gameName,'Game A');
 const result=await schedule.updateContinuousPerformanceControls(s.identity,{tdp:28});assert.equal(result.identity.followEffective,true);assert.equal(result.bank.tdp,28);assert.equal(JSON.stringify(settings.performanceSchedule),base);assert.equal(result.controls.dc.tdp,30);
});
await check('活动专属的旧输入字段不影响普通页，Vue代理编辑仅保存全局',async()=>{
 const before=files.get(sourcePath),current=await editor.readGameInputEditor();assert.equal(current.gameName,'');assert.equal(current.profile,undefined);assert.equal(current.input.outputTarget.persona,'steamdeck');
 const result=await editor.saveGameInputEditor(require('vue').reactive(current),{outputTarget:{persona:'elite',buttonMappingEnabled:true}});assert.equal(result.ok,true);assert.equal(settings.input.outputTarget.persona,'elite');assert.equal(files.get(sourcePath),before);assert.equal(baseWrites,1);
});
await check('陀螺仪细调和预设参数存入全局，所有专属overlay均为空',async()=>{
 const before=files.get(sourcePath),current=await editor.readGameInputEditor();await editor.saveGameInputEditor(current,{outputTarget:{gyroEnabled:true},gyroMotion:{enabled:true,activePreset:'fps',preset:'fps',gyroWeight:2.4,presets:{fps:{gyroWeight:2.4}}}});
 const reread=await editor.readGameInputEditor();assert.equal(reread.input.gyroMotion.gyroWeight,2.4);assert.equal(settings.input.gyroMotion.gyroWeight,2.4);assert.equal(files.get(sourcePath),before);
 for(const gyroOverride of ['follow','on','off','fps','racing','custom','steam'])assert.equal(overlay.buildGameInputOverlay(settings.input,{enabled:true,padPersona:'elite',gyroOverride,inputOverrides:{gyroMotion:{gyroWeight:9.9}}},'fixture-id','fixture-session'),null);
});
await check('全局本机手柄选择关闭陀螺仪但保留四个预设',async()=>{
 const current=await editor.readGameInputEditor();await editor.saveGameInputEditor(current,{outputTarget:{persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false},gyroMotion:{enabled:false}});
 const next=await editor.readGameInputEditor();assert.equal(next.input.outputTarget.persona,'disabled');assert.equal(next.input.gyroMotion.enabled,false);assert.equal(next.input.gyroMotion.presets.fps.gyroWeight,2.4);
});
await check('游戏切换和PID复用不改变全局输入所有权，配置重置和取消仍拒绝旧编辑',async()=>{
 let current=await editor.readGameInputEditor();setGame(makeGame(10,'b.exe'));assert.equal((await editor.saveGameInputEditor(current,{outputTarget:{persona:'elite'}})).ok,true);
 current=await editor.readGameInputEditor();setGame({...a,processCreated:'reused'});assert.equal((await editor.saveGameInputEditor(current,{outputTarget:{persona:'steamdeck'}})).ok,true);setGame(a);
 current=await editor.readGameInputEditor();const writesBefore=baseWrites;generation++;await assert.rejects(editor.saveGameInputEditor(current,{gyroMotion:{enabled:true}}));generation--;await assert.rejects(editor.saveGameInputEditor(current,{gyroMotion:{enabled:true}},()=>false));assert.equal(baseWrites,writesBefore);
});
await check('并发全局输入由CAS拒绝旧修订，性能编辑不影响全局输入',async()=>{
 const current=await editor.readGameInputEditor();await editor.saveGameInputEditor(current,{gyroMotion:{enabled:true}});const stale=await editor.saveGameInputEditor(current,{gyroMotion:{enabled:false}});assert.equal(stale.ok,false);assert.equal(stale.reason,'revision-conflict');
 const fresh=await editor.readGameInputEditor(),s=await schedule.getContinuousPerformanceSnapshot('effective');await schedule.updateContinuousPerformanceControls(s.identity,{tdp:27});assert.equal((await editor.saveGameInputEditor(fresh,{outputTarget:{persona:'steamdeck',buttonMappingEnabled:true}})).ok,true);assert.equal((await schedule.getContinuousPerformanceSnapshot('effective')).bank.tdp,27);
});
await check('确认期间配置变更、换游戏与配置重置仍不删除错误条目',async()=>{
 const current=profileTarget();let custom=await schedule.loadGameCustomConfig(),revision=JSON.stringify([custom.entries['a.exe'],custom.rtss['a.exe']]);custom.entries['a.exe'].displayName='Changed after confirmation';await schedule.saveGameCustomConfig(custom);await assert.rejects(schedule.removeGameCustomProfile(current,revision,null,false));
 custom=await schedule.loadGameCustomConfig();revision=JSON.stringify([custom.entries['a.exe'],custom.rtss['a.exe']]);setGame(makeGame(22,'b.exe'));await assert.rejects(schedule.removeGameCustomProfile(current,revision,null,false));setGame(a);assert.ok((await schedule.loadGameCustomConfig()).entries['a.exe']);generation++;await assert.rejects(schedule.removeGameCustomProfile(current,revision,null,false));generation--;
});
await check('停用和启用专属不使全局输入快照失效',async()=>{
 const current=await editor.readGameInputEditor(),captured=profileTarget();await schedule.patchGameCustomProfile(captured,{enabled:false});await schedule.patchGameCustomProfile(captured,{enabled:true});assert.equal((await editor.saveGameInputEditor(current,{gyroMotion:{enabled:true}})).ok,true);assert.equal((await editor.readGameInputEditor()).profile,undefined);
});
await check('解除专属写盘失败保留原配置，队列恢复后仍可重试',async()=>{
 const current=profileTarget(),custom=await schedule.loadGameCustomConfig(),before=files.get(sourcePath);failFileWrites=true;try{await assert.rejects(schedule.removeGameCustomProfile(current,JSON.stringify([custom.entries['a.exe'],custom.rtss['a.exe']]),null,false))}finally{failFileWrites=false}assert.equal(files.get(sourcePath),before);assert.ok((await schedule.loadGameCustomConfig()).entries['a.exe']);
});
await check('解除专属删除性能和RTSS，既有全局输入编辑不能重建游戏条目',async()=>{
 const current=await editor.readGameInputEditor(),custom=await schedule.loadGameCustomConfig();await schedule.removeGameCustomProfile(profileTarget(),JSON.stringify([custom.entries['a.exe'],custom.rtss['a.exe']]),null,false);const saved=await schedule.loadGameCustomConfig();assert.equal(saved.entries['a.exe'],undefined);assert.equal(saved.rtss['a.exe'],undefined);assert.equal((await schedule.getContinuousPerformanceSnapshot('effective')).identity.scope,'global');
 assert.equal((await editor.saveGameInputEditor(current,{outputTarget:{persona:'elite'}})).ok,true);assert.equal((await schedule.loadGameCustomConfig()).entries['a.exe'],undefined);assert.equal((await editor.readGameInputEditor()).input.gyroMotion.gyroWeight,2.4);
});
await check('普通页只订阅全局输入且取消后无残留，游戏识别未知也可读取',async()=>{
 const baseline=inputListeners.size;let changes=0;const stop=editor.onGameInputEditorChanged(()=>changes++);assert.equal(inputListeners.size,baseline+1);gameStatusCurrent=false;setGame(null);const current=await editor.readGameInputEditor();assert.equal(current.profile,undefined);assert.equal((await editor.saveGameInputEditor(current,{gyroMotion:{enabled:true}})).ok,true);assert.equal(changes,1);stop();assert.equal(inputListeners.size,baseline);assert.equal(policyListeners.size,0);gameStatusCurrent=true;setGame(a);
});
await check('一键专属保留性能创建竞争保护且不创建输入记忆',async()=>{
 setGame(makeGame(33,'direct.exe'));const current=profileTarget(),seed={displayName:'超长中文专属测试游戏',enabled:true,ac:config.profiles.ac.performance,dc:config.profiles.dc.performance,controls};await schedule.patchGameCustomProfile(current,{enabled:true},seed,{expectedAbsent:true});assert.equal((await schedule.getContinuousPerformanceSnapshot('effective')).identity.scope,'dedicated');await assert.rejects(schedule.patchGameCustomProfile(current,{enabled:true},seed,{expectedAbsent:true}));const saved=(await schedule.loadGameCustomConfig()).entries['direct.exe'];assert.equal(saved.displayName,seed.displayName);assert.equal(saved.padPersona??'follow','follow');assert.equal(saved.gyroOverride??'follow','follow');for(const key of ['gyroPreset','inputOverrides'])assert.equal(saved[key],undefined);
});
await check('新增专属输入字段及非法结构全部拒绝，不修改文件',async()=>{
 const current=profileTarget(),before=files.get(sourcePath);for(const patch of [{padPersona:'elite'},{gyroOverride:'fps'},{gyroPreset:'custom'},... [[],1,null,{other:{}},{gyroMotion:[]}].map(inputOverrides=>({inputOverrides}))])await assert.rejects(schedule.patchGameCustomProfile(current,patch));assert.equal(files.get(sourcePath),before);
});
await check('旧保存overlay不改变全局显示，下一次全局CAS将其退休',async()=>{
 settings.input.gameOverride={sessionId:'fixture-session',identity:'legacy',outputTarget:{persona:'dualsense-edge'},gyroMotion:{enabled:true,gyroWeight:9.9}};const current=await editor.readGameInputEditor();assert.equal(overlay.effectiveInputPersona(current.input),'elite');assert.equal(current.input.gyroMotion.gyroWeight,2.4);assert.equal((await editor.saveGameInputEditor(current,{gyroMotion:{enabled:false}})).ok,true);assert.equal(settings.input.gameOverride,null);
});
await check('旧常驻API没有输入所有权或订阅资源',()=>{
 overlay.startGameInputOverrideWatch();let calls=0;const stop=overlay.subscribeGameInputOverrideState(state=>{calls++;assert.equal(state.locked,false);assert.equal(state.identity,'')});overlay.stopGameInputOverrideWatch();stop();overlay.startGameInputOverrideWatch();overlay.stopGameInputOverrideWatch();assert.equal(calls,1);assert.equal(overlay.getGameInputOverrideState().locked,false);assert.equal(policyListeners.size,0);
});
stopProfilePower();
const result={pass:true,count:cases.length,cases,boundary:'in-memory settings and mocked hardware only',baseInputWrites:baseWrites};const output=process.argv[2];if(output){fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'game-profile-editor-tests.json'),JSON.stringify(result,null,2),{flag:'wx'})}console.log(JSON.stringify(result,null,2));
