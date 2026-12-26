// Actual scheduler/resident modules; all filesystem, IPC and hardware boundaries are memory-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {compileFixtureText} from './hwinfo_fixture_output.mjs';
import { createRequire } from 'node:module';
const require=createRequire(path.resolve('package.json'));
const {transformSync}=require('esbuild');
export function evaluatePerformanceModule(text, imports={}, globals={}, loader='ts') {
  const module={exports:{}};
  vm.runInNewContext(compileFixtureText(transformSync,text,loader,true),{module,exports:module.exports,
    require:name=>{ if(name in imports)return imports[name];if(name==='vue')return require('vue');throw Error('Unexpected import '+name); },
    console,structuredClone,TextEncoder,TextDecoder,queueMicrotask,performance,Date,setTimeout,clearTimeout,...globals});
  return module.exports;
}
export const models=evaluatePerformanceModule(fs.readFileSync('src/bridge/performanceControls.ts','utf8'));
export const frames=evaluatePerformanceModule(fs.readFileSync('src/bridge/frameRateModel.ts','utf8'));
export const persona=evaluatePerformanceModule(fs.readFileSync('src/bridge/controllerPersona.ts','utf8'));
const clone=x=>structuredClone(x);
export function createPerformanceMemoryFixture({side='ac',mode='manual',dedicated=false,float=false,configured=true,legacy=false,gameActive=false,ports={},source=file=>fs.readFileSync(file,'utf8')}={}) {
  const controls={version:1,ac:{...models.defaultContinuousBank('ac'),mode},dc:{...models.defaultContinuousBank('dc'),mode}};
  let settings={input:{},...(ports.initialSettings?clone(ports.initialSettings):{performanceSchedule:{version:2,configured,enabled:true,...(legacy?{enabled:false}:{controls})},rtss:{frameRates:frames.frameRatePair({})}})};
  let game=dedicated||gameActive?{pid:22,processCreated:'created-22',name:'game.exe',path:'C:/Games/game.exe'}:null;
  const custom=ports.initialCustom?clone(ports.initialCustom):{version:1,entries:dedicated?{'game.exe':{displayName:'Game',enabled:true,controls:clone(controls)}}:{},rtss:{}};
  const customPath='C:\\SOFT\\YeMan\\PowerControl\\game-custom.json'.replace(/\\\\/g,'\\');
  const files=new Map(ports.customDocuments??[[customPath,JSON.stringify(custom)]]),effects=[],hardwareWrites=[],schemeAttempts=[],corePolicyCalls=[];
  let writeTicket=0,writeState='unknown',writeScope,writeDeadline=0;
  const writeSettledListeners=new Set();
  const publishWriteSettled=ticket=>{for(const listener of writeSettledListeners)listener(ticket);};
  const sameScope=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
  const assertScope=scope=>{if(scope)assert(sameScope(scope,sharedPower.sharedPowerWriteScope(getSchedulePower())),'fixture-stale-power-scope');};
  const inspectWrite=scope=>{
    assertScope(scope);
    if(writeState==='reserved'&&(Date.now()>=writeDeadline||scope&&writeScope&&!sameScope(scope,writeScope)))writeState='retired';
    return {ticket:writeTicket,state:writeState,remainingMs:writeState==='reserved'?Math.max(1,writeDeadline-Date.now()):0};
  };
  const customFs={
    exists:async p=>files.has(p),
    readTextFile:async(p,_maxBytes,options)=>{await ports.beforeCustomRead?.(p,options);if(ports.customReadFailure)throw Error('fixture-custom-read-denied');return files.get(p)},
    gameCustomWriteTicket:async(_timeout,scope)=>{
      assertScope(scope);
      if(['running','reserved'].includes(inspectWrite().state))return 0;
      writeScope=scope;writeDeadline=Date.now()+8000;writeState='reserved';return ++writeTicket;
    },
    gameCustomWriteStatus:async(ticket,_timeout,signal)=>{
      const state=ticket===writeTicket?(writeState==='reserved'?writeState='retired':writeState):ticket<writeTicket?'superseded':'unknown';
      return (await ports.customWriteStatus?.({ticket,state},signal))??{ticket,state};
    },
    gameCustomWriteCurrent:async(_timeout,_signal,scope)=>{
      const snapshot=inspectWrite(scope);
      return (await ports.customWriteCurrent?.(snapshot))??snapshot;
    },
    onGameCustomWriteSettled:listener=>{writeSettledListeners.add(listener);return()=>writeSettledListeners.delete(listener);},
    writeTextFileAtomic:async(p,v,_timeout,options)=>{
      const assertPublication=()=>{
        if(options?.powerPublicationRevision!==undefined)
          assert.equal(getSchedulePower()?.publicationRevision,options.powerPublicationRevision,'fixture-stale-power-publication');
      };
      const ticket=options?.gameCustomWriteTicket;
      if(ticket!==undefined){
        await ports.beforeCustomWriteStart?.(p);
        assertScope(options?.powerScope);
        assertPublication();
        if(ticket!==writeTicket||inspectWrite().state!=='reserved'||!sameScope(writeScope,options?.powerScope))throw Error('fixture-write-not-admitted');
        writeState='running';
      }
      try{
        await ports.beforeCustomWriteCommit?.(p);
        assertScope(options?.powerScope);
        if(options?.requireExactPowerPublication){
          assert(options.powerScope&&options.powerPublicationRevision!==undefined,'fixture-exact-publication-required');
          assertPublication();
        }
        // Model a replace already past Native's final scope check.
        if(ports.beforeCustomWriteReplace)await ports.beforeCustomWriteReplace(p);
        effects.push('file-save');files.set(p,v);if(ticket!==undefined)writeState='committed';
      }
      catch(error){if(ticket!==undefined)writeState='failed';throw error;}
      finally{if(ticket!==undefined&&ports.deliverCustomWriteHint?.(ticket)!==false)publishWriteSettled(ticket);}
      await ports.afterCustomWrite?.(p,files);
    },
    writeTextFile:async(p,v)=>{effects.push('file-save');files.set(p,v)},
  };
  let floating=float,ownerLease=null,ownerSide=null,ownerWatts=0,activeScheme='test-yeman',switchFailure=false;
  const gameListeners=new Set();
  let supply=side,supplyEpoch=0;
  const sourceMode={get value(){return supply},set value(next){if(next!==supply)++supplyEpoch;supply=next}};
  const batteryPresent={value:ports.template==='desktop'?false:true},batteryListeners=new Set();
  const snapshots=evaluatePerformanceModule(source('src/bridge/settingsSnapshot.ts'),{'vue':require('vue')});
  const bootPreferences=evaluatePerformanceModule(source('src/bridge/bootModeGlobalPreferences.ts'),{
    './inputConfigHash':evaluatePerformanceModule(source('src/bridge/inputConfigHash.ts')),
    './settingsBaseline':evaluatePerformanceModule(source('src/bridge/settingsBaseline.ts'),{
      '../../PowerControl/settings-baseline.json':JSON.parse(fs.readFileSync('PowerControl/settings-baseline.json','utf8'))})});
  const sectionRevisions=new Map();
  const repo={rememberOrdinaryPerformancePreferences:bootPreferences.rememberOrdinaryPerformancePreferences,SETTINGS_FILE:customPath.replace('game-custom.json','yeman-settings.json'),loadSettings:async()=>{if(ports.beforeSettingsLoad)await ports.beforeSettingsLoad();return clone(settings)},getSettingsGeneration:()=>ports.generation??1,
    validateSettingsRead:async()=>{await ports.beforeSettingsLoad?.();},
    getSettingsSectionRevision:key=>{const json=JSON.stringify(settings[key]??{}),previous=sectionRevisions.get(key);if(!previous||previous.json!==json)sectionRevisions.set(key,{json,revision:(previous?.revision||0)+1});return sectionRevisions.get(key).revision},
    assertSettingsGeneration:g=>assert.equal(g,ports.generation??1),mergeSettings:(a,b)=>({...a,...b}),
    readSettingsSection:async key=>{if(ports.beforeSettingsRead)await ports.beforeSettingsRead(key);return clone(settings[key]||{});},
    readPerformanceScheduleSettings:async includeStartupSettings=>{
      const document=await repo.loadSettings();
      return {performanceSchedule:document.performanceSchedule??{},bootMode:document.extensions?.bootModes?.current??null,
        activeBoot:document.extensions?.bootModesActiveBoot??null,startupSettings:includeStartupSettings?document:undefined};
    },
    saveSettingsSection:async(key,value)=>{effects.push('settings-save');settings[key]=clone(value)},
    replaceSettingsSection:async(key,value)=>{effects.push('settings-save');settings[key]=clone(value)},
    updateSettings:async mutate=>{const next=clone(settings);mutate(next);await ports.beforeSettingsCommit?.(clone(next));effects.push('settings-save');settings=next}};
  const currentGame=t=>!!game&&game.pid===t.pid&&game.processCreated===t.processCreated&&game.path.toLowerCase()===String(t.path||'').toLowerCase()&&game.identityGeneration===t.identityGeneration;
  const readinessListeners=new Set(),monitorListeners=new Set(),monitorControlListeners=new Set();
  const notifyGameReadiness=value=>{for(const callback of [...readinessListeners])try{callback(value)}catch{/* Keep readiness observers isolated. */}};
  const gameDetection={detectGame:async()=>game,isGameStatusCurrent:()=>ports.gameReady!==false,isCurrentGameTarget:currentGame,validateGameTarget:async t=>currentGame(t),subscribeGameTargetReadiness:callback=>{readinessListeners.add(callback);try{callback(ports.gameReady!==false)}catch{/* Match the production initial notification boundary. */}return()=>readinessListeners.delete(callback)}};
  const targets={getPolicyGame:()=>game,detectPolicyGame:async()=>{await ports.beforePolicyGameRead?.();return game},gamePolicyKey:g=>g.name.toLowerCase(),isPolicyTargetCurrent:t=>!!game&&game.pid===t.pid&&game.processCreated===t.processCreated};
  const yeman={onRtssHostReady:()=>()=>{},detectPerformanceTemplate:async()=>ports.template??'portable',detectPowerMode:async()=>sourceMode.value,detectPowerModeReliable:async()=>{await ports.beforeReliablePowerModeRead?.();return sourceMode.value},
    sliderAggrToWindowsValue:slider=>Math.max(0,Math.min(100,100-Math.round(slider))),
    getTdpHardwareMinimum:()=>ports.tdpMinimum??2,getTdpHardwareMaximum:()=>150,getTdpExecutionCapability:async()=>({selected:'offline-fixture'}),
    getActiveScheme:async reader=>{const read=async signal=>{await ports.beforeActiveSchemeRead?.(signal);return activeScheme};return reader?reader.read(read):read()},ensureSelectedPowerScheme:async(key,current)=>{
      assert(['yeman','besteff','bal','bestperf'].includes(key));
      const attempt={key,accepted:false};schemeAttempts.push(attempt);
      await ports.beforeSelectedScheme?.(key);
      if(current&&!await current())throw Error('memory scheme terminal: stale owner');
      if(switchFailure)throw Error('memory scheme terminal: switch rejected');
      attempt.accepted=true;await ports.onSelectedScheme?.(key);const desired='test-'+key;
      if(activeScheme!==desired){activeScheme=desired;effects.push('selected-scheme');hardwareWrites.push({kind:'selected-scheme',key});}
    },PW:{YEMAN:'test-yeman',WIN_BAL:'test-balanced'},
    switchScheme:async key=>{assert.equal(key,'bal');effects.push('windows-balanced');if(switchFailure)throw Error('overlay rejected');activeScheme='test-balanced';hardwareWrites.push({kind:'balanced'});},ensureRememberedYemanSchemeActive:async()=>effects.push('ensure-scheme'),
    setActiveScheme:async guid=>{activeScheme=guid;effects.push('set-active');hardwareWrites.push({kind:'active-scheme',guid})},detectCoreArchitecture:async signal=>{await ports.beforeArchitectureRead?.(signal);return {heterogeneous:true}},
    setCoreModeAc:async mode=>{effects.push('core-ac');hardwareWrites.push({kind:'core',side:'ac',mode})},setCoreModeDc:async mode=>{effects.push('core-dc');hardwareWrites.push({kind:'core',side:'dc',mode})},
    setCoreModeForPowerScope:async(side,mode,scope,revision)=>{ports.onScopedCoreWrite?.(scope,revision);return side==='ac'?yeman.setCoreModeAc(mode):yeman.setCoreModeDc(mode)},
    setActiveSchemeForPowerScope:async(guid,scope,revision,refreshCurrentOnly)=>{ports.onScopedActivation?.(scope,revision,refreshCurrentOnly);return yeman.setActiveScheme(guid)},
    setTdp:async(s,w,opts)=>{await ports.beforeTdpWrite?.(s,w,opts);if(opts.isCurrent&&!opts.isCurrent())return false;effects.push('tdp-'+s);hardwareWrites.push({kind:'tdp',side:s,watts:w});await ports.afterTdpWrite?.(s,w);if(opts.isCurrent&&!opts.isCurrent())return false;opts.onAccepted?.(w);ports.onTdpAccepted?.(s,w);return true},
    applyManualPowerParams:async(p,admission)=>{await ports.beforeCpuWrite?.(clone(p));if(admission?.isCurrent?.()===false)return false;effects.push('cpu-'+p.sides[0]);hardwareWrites.push({kind:'cpu',params:clone(p)});await ports.afterCpuWrite?.(clone(p),clone(admission?.power));return admission?.isCurrent?.()!==false},setRtssLimit:async()=>effects.push('rtss'),readRtssLimit:async()=>120,rebuildYemanScheme:async()=>effects.push('rebuild')};
  // Optional actual frame owner; default fixture behavior remains unchanged.
  const frameRateService=ports.frameRateService?.({repository:repo,targets,gameDetection,yeman,powerSource:sourceMode,
    loadGameCustomConfig:()=>schedule.loadGameCustomConfig()})??{...frames,
    loadGlobalFrameRates:async(readRtss)=>frames.frameRatePair((readRtss?await readRtss():settings.rtss)?.frameRates),
    ensureGlobalFrameRates:async()=>clone(settings.rtss.frameRates),applyIndependentFrameRates:async()=>{effects.push('fps');return true},publishFrameRatesChanged(){}};
  const runtimePowerEvents=new Map();
  const defaultPower={phase:'ready',known:true,hardwareWritesAllowed:true,generation:1,suspendSerial:0,observedNotificationSequence:0,publicationRevision:0};
  const sharedPower=evaluatePerformanceModule(source('src/bridge/powerLifecycleState.ts'),{'./ipc':{invoke:async()=>ports.lifecycle??defaultPower,on:(name,callback)=>{runtimePowerEvents.set(name,callback);return()=>runtimePowerEvents.delete(name)}}},{window:{},AbortController});
  const getSchedulePower=()=>sharedPower.getSharedPowerLifecycle()??(ports.lifecycle?null:defaultPower);
  const coreWrite=async call=>{corePolicyCalls.push(call);return (await ports.onCorePolicyCall?.(call))??true};
  const corePolicy=evaluatePerformanceModule(source('src/bridge/gameCorePolicy.ts'),{'./powerLifecycleState':sharedPower,'./ipc':{invoke:async(command,body,options)=>{
    ports.onCorePolicyTransport?.(options, body);
    if(command==='game.corePolicy.apply'){
      const {mode,hyperThreadMode,powerScope,powerPublicationRevision,...target}=body;
      const ok=await coreWrite({kind:'apply',args:clone([target,mode,hyperThreadMode,powerScope])});return {ok,applied:ok};
    }
    assert.equal(command,'game.corePolicy.clear');const {powerScope,powerPublicationRevision,...target}=body;
    return {ok:await coreWrite({kind:'clear',powerScope:clone(powerScope),...(Object.keys(target).length?{target:clone(target)}:{})})};
  }}});
  const newSchedule=()=>evaluatePerformanceModule(source('src/bridge/performanceSchedule.ts'),{
    './tdpStaticDiagnostics':{observePerformanceReceipt:ports.observePerformanceReceipt??(()=>{})},
    './bootModeGlobalPreferences':bootPreferences,'./controllerPersona':persona,'./performanceControls':models,'./powerSource':{powerSourceMode:sourceMode,get powerSourceEpoch(){return supplyEpoch}},
    // Static fixtures model an already-mounted app; explicit lifecycle ports
    // must obtain their authority through the actual subscription/readback.
    './powerLifecycleState':{...sharedPower,getSharedPowerLifecycle:getSchedulePower},
    './gameCorePolicy':{...corePolicy,detectGameCorePolicy:async signal=>{await ports.beforeRestoreCoreRead?.(signal);return {detected:ports.topologyDetected??true,heterogeneous:ports.heterogeneous??true,smtAvailable:ports.smtAvailable??true}}},
    './gamePolicyTarget':targets,'./gamedetect':gameDetection,'./settingsSnapshot':snapshots,'./settingsRepository':repo,'./yeman':yeman,'./cpuProfiles':ports.actualCpuProfiles?evaluatePerformanceModule(source('src/bridge/cpuProfiles.ts'),{'./settingsRepository':repo}):{loadCpuProfiles:async()=>({profiles:{}})},
    './api':{powerLifecycle:{get:async(_timeout,signal)=>{const power=ports.lifecycle??defaultPower;await ports.beforeSchedulePowerRead?.(signal);return power}},fs:customFs},
    './frameRateLimits':frameRateService,
    './autofloat':{reassertContinuousFloatTdp:async()=>{if(!floating)return null;if(!ownerLease||!await ownerLease())return false;return yeman.setTdp(ownerSide,ownerWatts,{isCurrent:()=>ownerLease?.isCurrent?.()!==false})},pauseContinuousFloatForTdpEdit:async()=>{if(!ownerLease)return null;const prior=ownerLease;return {current:()=>ownerLease===prior,accept:(_requested,accepted)=>{ownerWatts=accepted??0},release(){}}},getFloatInfo:()=>({enabled:floating,tdpApplied:ownerWatts,tdpOwnerCurrent:!!ownerLease&&ownerLease.isCurrent?.()!==false,tdpControlObservedAt:ports.floatObservedAt??ports.now??Date.now()}),disableFloat:async()=>{effects.push('stop-float');floating=false;ownerLease=null},updateContinuousFloatCoreRules:()=>effects.push('update-core-rules'),holdContinuousFloatAfterCoreChange:()=>effects.push('hold-core'),enableContinuousFloat:async(_bank,side,_target,current,applyCore,_initial,_onAccepted,power)=>{
      effects.push('start-float');floating=true;ownerLease=current;ownerSide=side;ownerWatts=_bank.tdp;
      ports.onFloatTarget?.(side,_target);
      ports.onFloatReceipt?.(_onAccepted,_bank.tdp);
      ports.onFloatCore?.(async watts=>{
        if(ownerLease!==current||!await current())return;
        ownerWatts=watts;
        await applyCore(watts,power);
      });
    },cancelPendingRtssSync(){},setFloatRtssLinked(){}}
  },{
    AbortController,
    ...(ports.profileReadNow?{Date:class extends Date{static now(){return ports.profileReadNow();}}}:{}),
    ...(ports.scheduleClone?{structuredClone:ports.scheduleClone}:{}),
    ...(ports.scheduleStringify?{JSON:{parse:JSON.parse,stringify:ports.scheduleStringify}}:{}),
  });
  const schedule=newSchedule();
  const powerListeners=new Set(),tasks=new Map();
  const runtimeFrameReader=ports.runtimeFrameReads ? evaluatePerformanceModule(source('src/bridge/frameRateLimits.ts'),{
    './frameRateModel':frames,'./settingsRepository':repo,'./yeman':{...yeman,detectPerformanceTemplate:ports.runtimeFrameTemplate},
    'vue':{watch:()=>()=>{}},
    './api':{},'./powerLifecycleState':sharedPower,'./gamedetect':gameDetection,'./powerSource':{powerSourceMode:sourceMode},
    './gamePolicyTarget':targets,'./performanceSchedule':schedule,'./autofloat':{},
  }).loadGlobalFrameRates : null;
  const runtime=evaluatePerformanceModule(source('src/bridge/gamePolicyRuntime.ts'),{
    './powerResume':evaluatePerformanceModule(source('src/bridge/powerResume.ts')),
    './settingsRepository':repo,
    './powerLifecycleState':sharedPower,
    'vue':{watch:(_ref,callback)=>{const listeners=_ref===batteryPresent?batteryListeners:powerListeners;listeners.add(callback);return()=>listeners.delete(callback)}},
    './performanceControls':models,'./powerSource':{powerSourceMode:sourceMode,powerSourceBatteryPresent:batteryPresent},'./yeman':runtimeFrameReader?{...yeman,detectPerformanceTemplate:ports.runtimeFrameTemplate}:yeman,'./performanceSchedule':schedule,'./gamedetect':gameDetection,
    './autofloat':{setFloatRtssLinked(){},getFloatInfo:()=>({enabled:floating,tdpApplied:ownerWatts,tdpOwnerCurrent:!!ownerLease&&ownerLease.isCurrent?.()!==false,tdpControlObservedAt:ports.floatObservedAt??ports.now??Date.now()})},
    './monitorData':{subscribeMonitorSnapshot:callback=>{monitorListeners.add(callback);return()=>monitorListeners.delete(callback)},subscribeMonitorControlSnapshot:callback=>{monitorControlListeners.add(callback);return()=>monitorControlListeners.delete(callback)}},
    './monitorSnapshotSignals':{monitorProofFresh:(at,now,age)=>Number.isFinite(at)&&at<=now&&now-at<=age},
    './gamePolicyTarget':{...targets,isPolicyGameInitialized:()=>true,subscribePolicyGameStatus:callback=>{gameListeners.add(callback);callback(game);return()=>gameListeners.delete(callback)}},
    './frameRateLimits':{...frames,loadGlobalFrameRates:runtimeFrameReader??(async()=>{await ports.beforeRuntimeFrames?.();return clone(settings.rtss.frameRates)}),onFrameRatesChanged:()=>()=>{},applyIndependentFrameRates:async()=>true},
    './api':{powerLifecycle:{get:async(_timeout,signal)=>{const power=ports.lifecycle??defaultPower;await ports.beforeRuntimePowerRead?.(signal);return power}}},
    '@/scheduler':{registerScheduledTask:(name,_ms,run)=>{tasks.set(name,run);return()=>tasks.delete(name)}},
    './quickActionLock':{isQuickActionBusy:()=>ports.isQuickActionBusy?.()??false},
    './gameCorePolicy':{...corePolicy,detectGameCorePolicy:async signal=>{if(ports.beforeRuntimeCoreRead)await ports.beforeRuntimeCoreRead(signal);return ports.runtimeCoreCapabilities?.()??{detected:true,heterogeneous:false,smtAvailable:ports.smtAvailable??false,smtLogical:ports.smtAvailable?16:8,smtPhysical:8}}}
  },{AbortController,Date:class extends Date{static now(){return ports.now??Date.now()}}});
  return {schedule,newSchedule,runtime,frameRateService,powerTerminals:yeman,settingsRepository:repo,effects,hardwareWrites,schemeAttempts,corePolicyCalls,sourceMode,powerListeners,tasks,publishWriteSettled,writeSettledListeners,get activeScheme(){return activeScheme},get settings(){return settings},get floating(){return floating},get game(){return game},get ownerLease(){return ownerLease},get ownerSide(){return ownerSide},
    observePower:(listener=()=>{},options)=>sharedPower.onSharedPowerLifecycle(listener,options),
    async reconcileResidentTdp(){
      const stop=sharedPower.onSharedPowerLifecycle(()=>{});
      try{await new Promise(resolve=>setImmediate(resolve));return await schedule.reconcilePerformanceScheduleTdp();}finally{stop();}
    },
    capturePowerPermit:sharedPower.captureSharedPowerPublicationPermit,
    beginPowerReadback:sharedPower.beginSharedPowerLifecycleReadback,
    isPowerAdmitted:sharedPower.isSharedPowerLifecycleAdmitted,
    sharedPowerOperationKey:sharedPower.sharedPowerOperationKey,
    powerWriteScope:sharedPower.sharedPowerWriteScope,
    readRuntimePower:()=>sharedPower.getSharedPowerLifecycle(),
    publishRuntimePower:value=>{ports.lifecycle={...(ports.lifecycle??defaultPower),...value};runtimePowerEvents.get('power.lifecycleChanged')?.(ports.lifecycle)},
    runtimePowerListenerCount:()=>runtimePowerEvents.size,
    setTemplate:value=>{ports.template=value;batteryPresent.value=value==='desktop'?false:true;for(const callback of batteryListeners)callback()},
    setSwitchFailure:value=>{switchFailure=value},setGame:next=>{game=next;for(const callback of gameListeners)callback(game)},setGameReady:value=>{ports.gameReady=value;notifyGameReadiness(value)},publishMonitor:view=>{for(const callback of [...monitorListeners,...monitorControlListeners])callback(view)},publishDisplayMonitor:view=>{for(const callback of monitorListeners)callback(view)},monitorControlListenerCount:()=>monitorControlListeners.size,
    setEntry:async entry=>{const value=await schedule.loadGameCustomConfig();if(entry)value.entries['game.exe']=entry;else delete value.entries['game.exe'];await schedule.saveGameCustomConfig(value)}
  };
}
