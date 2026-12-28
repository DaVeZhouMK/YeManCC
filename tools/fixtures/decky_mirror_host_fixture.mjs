// Exact production host/relay/adapters. Only the external IPC/device/store IO
// boundaries are inert; business save/load/lock/normalization stay original.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {root,load,functions,fixture,gamePolicyKey,base,performanceModelModule,performanceControlsModule,detectedGameName} from './decky_game_memory_store.mjs';
const keyModule=load(fs.readFileSync(path.join(root,'src/bridge/gamePolicyHysteresis.ts'),'utf8'));
const steamModule=load(fs.readFileSync(path.join(root,'decky-plugin/src/steamRunningContext.ts'),'utf8'));
const virtualPolicyModule=load(fs.readFileSync(path.join(root,'src/bridge/virtualTargetPolicy.ts'),'utf8'));
const virtualStatusModule=load(fs.readFileSync(path.join(root,'src/bridge/virtualOutputStatus.ts'),'utf8'),{'./virtualTargetPolicy':virtualPolicyModule});
const virtualProtectionModule=load(fs.readFileSync(path.join(root,'src/bridge/virtualStartProtectionView.ts'),'utf8'));
const inputPersonaModule=load('const sessionId="fixture-session";\n'+functions('src/bridge/gameInputOverride.ts',['effectiveInputPersona'])+'\nmodule.exports={effectiveInputPersona};');
const gameModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyGameActions.ts'),'utf8'),{'./gamePolicyHysteresis':keyModule});
const profileModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyProfileActions.ts'),'utf8'),{'./deckyGameActions':gameModule,'./gamePolicyHysteresis':keyModule,'./gameCustomProfileTarget':load(fs.readFileSync(path.join(root,'src/bridge/gameCustomProfileTarget.ts'),'utf8'),{'./gamePolicyHysteresis':keyModule})});
const frameModel=load(fs.readFileSync(path.join(root,'src/bridge/frameRateModel.ts'),'utf8'));
const screenModule=load(fs.readFileSync(path.join(root,'src/bridge/screenTouchpads.ts'),'utf8'),{
 './ipc':{isNativeRuntime:false},
 './powerLifecycleState':{getSharedPowerLifecycle:()=>{throw Error('Use the explicit mirror touchpad fixture port');}},
 './screenTouchpadDefaults':load(fs.readFileSync(path.join(root,'src/bridge/screenTouchpadDefaults.ts'),'utf8')),
 './bootModeGlobalPreferences':{captureBootPreferenceWrite:()=>{throw Error('Boot preference writes are outside the Decky mirror fixture');}},
});
const frameModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyFrameActions.ts'),'utf8'),{'./frameRateModel':frameModel,'./deckyGameActions':gameModule});
const touchModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyTouchpadActions.ts'),'utf8'),{'./screenTouchpads':screenModule});
// Use the repository's real nested preset merge, not a shallow replacement.
const inputMerge=load(functions('src/bridge/settingsRepository.ts',['isObject','mergeSettingsSnapshots'])+'\nmodule.exports=mergeSettingsSnapshots;');
const inputOptions=load(fs.readFileSync(path.join(root,'src/bridge/deckyInputOptions.ts'),'utf8'));
const presetModel=load(fs.readFileSync(path.join(root,'src/bridge/gyroPresetModel.ts'),'utf8'));
const tdpPresentation=load('const tdpExecutionCapability=null;\n'+functions('src/bridge/yeman.ts',['formatTdpTarget'])+'\nmodule.exports={formatTdpTarget};');
const globalModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyGlobalActions.ts'),'utf8'),{'./deckyInputOptions':inputOptions,'./gyroPresetModel':presetModel,'./yeman':tdpPresentation});
const fanModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyFanActions.ts'),'utf8'));
const monitorModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyMonitorActions.ts'),'utf8'));
const monitorFrameTime=load(fs.readFileSync(path.join(root,'src/bridge/monitorFrameTime.ts'),'utf8'));
const monitorCoreTiles=load(fs.readFileSync(path.join(root,'src/bridge/monitorCoreTiles.ts'),'utf8'));
const monitorSnapshotSignals=load(fs.readFileSync(path.join(root,'src/bridge/monitorSnapshotSignals.ts'),'utf8'),{
 './monitorFrameTime':monitorFrameTime,'./monitorCoreTiles':monitorCoreTiles,
});
const monitorModel=load(fs.readFileSync(path.join(root,'src/bridge/monitorHudModel.ts'),'utf8'),{
 './monitorHudVisibility':load(fs.readFileSync(path.join(root,'src/bridge/monitorHudVisibility.ts'),'utf8')),
 './monitorHudDrag':load(fs.readFileSync(path.join(root,'src/bridge/monitorHudDrag.ts'),'utf8')),
 './monitorNativeDemand':load(fs.readFileSync(path.join(root,'src/bridge/monitorNativeDemand.ts'),'utf8')),
 './monitorSnapshotSignals':monitorSnapshotSignals,
 './monitorFrameTime':monitorFrameTime,
 './monitorHudFreshness':load(fs.readFileSync(path.join(root,'src/bridge/monitorHudFreshness.ts'),'utf8'),{'./monitorFrameTime':monitorFrameTime,'./monitorSnapshotSignals':monitorSnapshotSignals}),
 './monitorCoreTiles':monitorCoreTiles,
 './monitorHudFpsVisibility':load(fs.readFileSync(path.join(root,'src/bridge/monitorHudFpsVisibility.ts'),'utf8'),{'./monitorFrameTime':monitorFrameTime}),
});
export async function createMirrorHostFixture({initial={version:1,entries:{},rtss:{}},warm=true,invoke:externalInvoke,fanOwner=null,losslessOwner=null,speedOwner=null,fxSoundNative=null,readHooks={},hostSource=null,trainerOwner=null,trainerRecovery=null,policyRefresh=null,policyReadiness=null,performanceOwner=null,frameOwner=null,rtssReader=null,monitorOwner=null,contextOwner=null,sharedGyroInput=false,eventSource=null,clock={now:0},reactiveInputs=false,scopedAudioPower=false}={}){
 const vue=reactiveInputs?await import('vue'):null;
 const memory=fixture(initial,{generation:()=>state.power.generation,game:()=>state.game,gameCurrent:()=>state.gameCurrent,power:()=>state.power});
 const counts={inputReads:0,frameReads:0,touchpadReads:0,monitorReads:0,power:0,schedule:0,capabilities:0,saves:0,joyxoff:0,fanSaves:0,fanSettingsSnapshots:0,fanPresetReads:0,watchers:0,attaches:0,speedApply:0,speedClear:0,frameApplies:0,globalFrameSaves:0,touchpadSaves:0,globalPowerApplies:0,inputSaves:0,monitorSaves:0,monitorApplies:0};
 let state={gameCurrent:true,gamepadState:null,virtualPolicy:null,monitor:monitorModel.normalizeMonitorOutput({output:"ymcc",enabled:true}),monitorReadError:false,monitorSaveError:false,monitorApplyResult:null,monitorApplyHook:null,inputOverrideLocked:false,globalFrames:frameModel.frameRatePair({}),input:{revision:1,applyStatus:'saved-pending',gyroMotion:{virtualPadLink:true},outputTarget:{persona:'steamdeck',buttonMappingEnabled:true}},touchpads:{...screenModule.screenTouchpadDefaults('steamdeck'),ok:true,available:true,visible:false,persona:'steamdeck',steamDeckAvailable:true,ps5Available:false},touchError:false,frameApplyResult:true,speed:null,speedResult:null,gyroDefaults:{padPersona:'steamdeck',virtualPad:true,enabled:false,preset:'fps',source:'inert-original-global-gyro'},powerSource:'ac',lossless:{settingsPath:'memory-only-LS.xml',xml:'memory-LS-xml',profile:null,enabled:false,running:false,configuredEnabled:false,controlAvailable:false,reason:'当前 EXE 不在LosslessScaling 插帧生成的列表中'},game:{pid:101,name:'game.exe',title:'Fixture Game (Vulkan)',path:'C:/Games/Game.exe',processCreated:'123456789',ts:0},power:{known:true,generation:1,suspendSerial:0,observedNotificationSequence:0,publicationRevision:0,phase:'ready',hardwareWritesAllowed:true,inputReady:true,resumeReady:true},caps:{detected:true,heterogeneous:true,smtAvailable:true,efficiencyClasses:[0,1],logical:8,physical:4,smtLogical:8,smtPhysical:4,source:'inert-fixture'},fan:{enabled:false,preset:'balanced'},schedule:{version:2,configured:true,enabled:true,active:{ac:'balanced',dc:'eco'},profiles:{ac:{},dc:{}}}};
 if(vue){state.fan=vue.shallowReactive(state.fan);state=vue.shallowReactive(state);}
 // Current original config reads validate the generation before their first await.
 // Initialize the injected state before warming that real read.
 if(warm)await memory.store.loadGameCustomConfig();
 const modes=['eco','balanced','medium','performance','elite','extreme'];for(const side of ['ac','dc'])for(const [i,mode] of modes.entries())state.schedule.profiles[side][mode]={...base,tdpMax:side==='ac'?25+i*3:8+i*2,fpsTarget:side==='ac'?60:30};
 state.trainer=null;state.trainerLaunchHook=null;counts.trainerReads=0;counts.trainerLaunches=0;
 state.fxSound={known:true,installed:true,running:false,enabled:false,selected:true,preset:'移动端通用音频优化',output:'fixture physical speakers',reason:''};state.fxSoundSetHook=null;counts.fxSoundReads=0;counts.fxSoundWrites=0;
 const fxTimers=new Map();let fxTimerId=0;
 // Model browser receiver checks as well as the clock. Permissive arrow
 // timers hide Illegal invocation when product calls Window APIs as methods.
 const fxClock={setTimeout:function(fn,delay){if(this!==undefined)throw TypeError('Illegal invocation: FxSound setTimeout receiver');const id=++fxTimerId;fxTimers.set(id,{fn,delay});return id;},clearTimeout:function(id){if(this!==undefined)throw TypeError('Illegal invocation: FxSound clearTimeout receiver');return fxTimers.delete(id);}};
 const diagnostics=[];
 const events=new Map(),gameListeners=new Set(),readinessListeners=new Set(),scheduleListeners=new Set(),fanListeners=new Set(),displayListeners=new Set(),replies=[];let fanDisplay=null;
 // Optional bridge consumes the actual shared core API; it never elects or
 // stores another target. The fallback below is the inert boolean test seam.
 if(policyReadiness&&(typeof policyReadiness.isGameStatusCurrent!=='function'||typeof policyReadiness.subscribeGameTargetReadiness!=='function'))throw Error('Invalid shared readiness bridge');
 const subscribeReadiness=callback=>{
  readinessListeners.add(callback);let stop;
  try{if(policyReadiness)stop=policyReadiness.subscribeGameTargetReadiness(callback);else{try{callback(state.gameCurrent);}catch{/* Match the observer-isolation contract. */}}}
  catch(error){readinessListeners.delete(callback);throw error;}
  return()=>{readinessListeners.delete(callback);stop?.();};
 };
 const setGameReadiness=current=>{
  if(policyReadiness)throw Error('Drive readiness through the actual core bridge');
  if(typeof current!=='boolean')throw Error('Expected a boolean readiness sample');
  if(state.gameCurrent===current)return;
  state.gameCurrent=current;
  for(const callback of [...readinessListeners]){try{callback(current);}catch{/* Independent observer. */}}
 };
 if(scopedAudioPower)Object.assign(state.power,{known:true,suspendSerial:0,observedNotificationSequence:0,publicationRevision:1});
 let handle=null;
 const controllerTimers=new Map();let controllerTimerId=0;
 const controllerClock={AbortController,performance:{now:()=>clock.now},setTimeout:(fn,delay)=>{const id=++controllerTimerId;controllerTimers.set(id,{fn,at:clock.now+delay});return id;},clearTimeout:id=>controllerTimers.delete(id)};
 const on=eventSource?.on??((event,callback)=>{let set=events.get(event);if(!set)events.set(event,set=new Set());set.add(callback);return()=>{set.delete(callback);if(!set.size)events.delete(event);};});
 const sharedPowerTimers=new Map();let sharedPowerTimerId=0;
 const sharedPowerClock={setTimeout:(fn,delay)=>{const id=++sharedPowerTimerId;sharedPowerTimers.set(id,{fn,at:clock.now+delay});return id;},clearTimeout:id=>sharedPowerTimers.delete(id)};
 const powerModule=load(fs.readFileSync(path.join(root,'src/bridge/powerLifecycleState.ts'),'utf8'),{'./ipc':{invoke:()=>{throw Error('Use the explicit memory power fact port');},on}},controllerClock);
 const trainerModule=load(fs.readFileSync(path.join(root,'src/bridge/deckyTrainerActions.ts'),'utf8'),{'./deckyGameActions':gameModule,'./powerLifecycleState':powerModule});
 const quickSession=load(fs.readFileSync(path.join(root,'src/bridge/gameQuickSession.ts'),'utf8'),{'./gamedetect':{},'./powerLifecycleState':powerModule});
 const speedView=load(fs.readFileSync(path.join(root,'src/bridge/gameSpeedPresentation.ts'),'utf8'),{'./gameQuickSession':quickSession});
 const speedModule=load(fs.readFileSync(path.join(root,'src/bridge/deckySpeedActions.ts'),'utf8'),{'./deckyGameActions':gameModule,'./powerLifecycleState':powerModule,'./gameSpeedPresentation':speedView});
 const sharedPower=powerModule.createSharedPowerLifecycleSource({read:async()=>{counts.sharedPowerReads=(counts.sharedPowerReads??0)+1;await readHooks.sharedPower?.();return structuredClone({known:true,...state.power});},listen:on,clock:sharedPowerClock});
 const advanceClock=ms=>{clock.now+=ms;for(const timers of [controllerTimers,sharedPowerTimers])for(const [id,t] of [...timers])if(t.at<=clock.now){timers.delete(id);t.fn();}};;
 const emit=eventSource?.emit??((event,message)=>{for(const callback of [...events.get(event)??[]])callback(message);});
 const invoke=async(command,args,options)=>{if(command==='fxsound.getState'){counts.fxSoundReads++;if(fxSoundNative)return fxSoundNative.read();await readHooks.fxSound?.();return structuredClone(state.fxSound);}if(command==='fxsound.setEnabled'){counts.fxSoundWrites++;if(fxSoundNative)return fxSoundNative.set(args.enabled,args.expectedGeneration,args);if(state.fxSoundSetHook)return state.fxSoundSetHook(args.enabled,args.expectedGeneration,args);state.fxSound={...state.fxSound,running:args.enabled,enabled:args.enabled};return {ok:true,copied:false,reused:false,repaired:!args.enabled,reason:args.enabled?'音质优化已开启':'音质优化已关闭',state:structuredClone(state.fxSound)};}if(command==='deckySidebar.mirrorDiagnostic'){diagnostics.push(structuredClone(args));await readHooks.diagnostic?.(args);return true;}if(command==='deckySidebar.mirrorAttach')counts.attaches++;if(command==='deckySidebar.mirrorReply')replies.push(structuredClone(args));if(externalInvoke)return externalInvoke(command,args,options);if(command==='input.shortcutRuntime.clear'){counts.shortcutClears=(counts.shortcutClears||0)+1;if(state.shortcutClearError)throw Error('inert shortcut owner unavailable');await readHooks.shortcutClear?.();return state.shortcutClearResult??true;}if(command==='deckySidebar.mirrorAttach')return {connected:false};if(command==='deckySidebar.mirrorReply')return true;throw new Error('Unexpected production IPC: '+command);};
 const losslessTimers=new Map();let losslessTimerId=0;
 const losslessState=load(fs.readFileSync(path.join(root,'src/bridge/deckyLosslessState.ts'),'utf8'),{}, {setTimeout:(action,delay)=>{const id=++losslessTimerId;losslessTimers.set(id,{action,delay});return id;},clearTimeout:id=>losslessTimers.delete(id)});
 const performanceActions=load(fs.readFileSync(path.join(root,'src/bridge/deckyPerformanceActions.ts'),'utf8'),{'./performanceControls':performanceControlsModule,'../../decky-plugin/src/performanceModel':performanceModelModule});
 const readPerformance=async()=>{
   await readHooks.performance?.();if(state.performanceReadError)throw Error('injected performance read failure');
   const config=await memory.store.loadGameCustomConfig(),exe=state.game?gamePolicyKey(state.game):'',entry=config.entries[exe],scope=entry&&entry.enabled!==false?'dedicated':'global';
   const controls=performanceControlsModule.normalizeContinuousControls(scope==='dedicated'?entry.controls??{ac:{tdp:entry.ac.tdpMax},dc:{tdp:entry.dc.tdpMax}}:state.schedule.controls);
   const bank=state.powerSource?controls[state.powerSource]:null,hyperThreadMode=entry?.hyperThreadPolicy??'default';
   return {frameRates:scope==='dedicated'?frameModel.dedicatedFrameRatePair(config.rtss[exe],state.globalFrames):structuredClone(state.globalFrames),identity:{scope,side:state.powerSource,exe,pid:state.game?.pid??0,processCreated:String(state.game?.processCreated??''),generation:state.power.generation,revision:JSON.stringify([bank,entry?.enabled,hyperThreadMode])},controls,side:state.powerSource,bank,hardwareMinimum:1,hardwareMaximum:150,hybrid:state.caps?.heterogeneous===true,smtAvailable:!!state.game&&state.caps?.smtAvailable===true,hyperThreadMode,configured:true};
 };
 const updatePerformance=async(expected,patch)=>{
   const current=await readPerformance();if(JSON.stringify(current.identity)!==JSON.stringify(expected))throw Error('stale performance source');
   await readHooks.performanceUpdate?.(expected,patch);const controls=current.controls;controls[expected.side]=performanceControlsModule.patchContinuousBank(controls[expected.side],patch,expected.side);
   if(expected.scope==='dedicated'){const cfg=await memory.store.loadGameCustomConfig();const entry=cfg.entries[expected.exe];await memory.store.saveGameCustomConfig({...cfg,entries:{...cfg.entries,[expected.exe]:{...entry,controls,...(patch.hyperThreadMode?{hyperThreadPolicy:patch.hyperThreadMode,hyperThreadPolicyEnabled:patch.hyperThreadMode!=='default'}:{})}}});}
   else{state.schedule.controls=controls;for(const cb of [...scheduleListeners])cb(structuredClone(state.schedule));}
   counts.performanceUpdates=(counts.performanceUpdates??0)+1;
   const updated=await readPerformance();
   if(readHooks.performanceReceipt)updated.tdpWriteReceipt=readHooks.performanceReceipt(patch);
   return updated;
 };
 const modules={
 './gameSteamContext':{gameSteamContext:contextOwner??{read:async()=>({schemaVersion:1,game:null,steam:{status:'unknown',processValidated:false,currentSource:false}}),refresh:async()=>({schemaVersion:1,game:null,steam:{status:'unknown',processValidated:false,currentSource:false}})}},
 './fxSound':{fxSound:{read:async()=>({known:false,installed:false,running:false,enabled:false,selected:false,preset:'',output:'',reason:'memory-only audio boundary'}),retain:()=>()=>{},setEnabled:async()=>{throw Error('No audio mutation in input intent audit');}}},
 './virtualOutputStatus':virtualStatusModule,
 './deckyPerformanceActions':performanceActions,
 './deckyLosslessState':losslessState,
 './deckyUpdaterHost':{startDeckyUpdaterHost:()=>({ready(){},stop(){}})},
 './deckyProfileActions':profileModule,'./virtualTargetPolicyState':{currentVirtualTargetPolicy:()=>state.virtualPolicy},'./virtualTargetPolicy':load(fs.readFileSync(path.join(root,'src/bridge/virtualTargetPolicy.ts'),'utf8')),
 './virtualStartProtectionView':(readHooks.controllerProtectionObserved||readHooks.controllerWallNow) ? {
  VirtualStartProtectionView:class extends virtualProtectionModule.VirtualStartProtectionView {
   observe(state, ...args){
    readHooks.controllerProtectionObserved?.(state?.requestId);
    if(readHooks.controllerWallNow && args.length===1)return super.observe(state,args[0],readHooks.controllerWallNow());
    return super.observe(state, ...args);
   }
  },
 } : virtualProtectionModule,
 './virtualOutputStatus':load(fs.readFileSync(path.join(root,'src/bridge/virtualOutputStatus.ts'),'utf8'),{'./virtualTargetPolicy':load(fs.readFileSync(path.join(root,'src/bridge/virtualTargetPolicy.ts'),'utf8'))}),
 './deckyMirrorExtensions':load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorExtensions.ts'),'utf8')),
 './deckyInputOptions':inputOptions,'./deckyGlobalActions':globalModule,'./gameInputOverride':{getGameInputOverrideState:()=>({locked:state.inputOverrideLocked}),effectiveInputPersona:inputPersonaModule.effectiveInputPersona},
 './deckySpeedActions':speedModule,'./gameSpeedPresentation':speedView,
 './deckyTrainerActions':trainerModule,
 './gameTrainerRecovery':trainerRecovery??{refreshGameTrainerRecovery:()=>{counts.trainerRecoveryChecks=(counts.trainerRecoveryChecks||0)+1;}},
 './gameTrainer':trainerOwner??{getReadyGameTrainer:(name,processPath)=>{counts.trainerReads++;const t=state.trainer;return t&&t.targetName===name&&t.targetPath.replaceAll('\\','/').toLowerCase()===processPath.replaceAll('\\','/').toLowerCase()?structuredClone(t.installed):null;},
  subscribeGameTrainerState:callback=>on('test.trainerChanged',callback),
  launchReadyGameTrainer:async(name,processPath,options)=>{if(!await options.isTargetCurrent())throw Error('Inert target changed');counts.trainerLaunches++;if(state.trainerLaunchHook)return state.trainerLaunchHook(name,processPath,options);return {action:'opened',trainer:structuredClone(state.trainer.installed)};}},
 './deckyMonitorActions':monitorModule,'./monitorHudModel':monitorModel,
 './monitorOutput':{readMonitorOutputPreferences:async()=>{counts.monitorReads++;await readHooks.monitor?.();if(state.monitorReadError)throw Error('Inert monitor read failure');return structuredClone(state.monitor);},
  saveMonitorOutputPreferences:async prefs=>{if(state.monitorSaveError)throw Error('Inert monitor save failure');counts.monitorSaves++;state.monitor=structuredClone(prefs);emit('test.monitorChanged',state.monitor);},
  onMonitorOutputPreferencesChanged:callback=>on('test.monitorChanged',callback),
  monitorOutputCoordinator:{applyScoped:async(prefs,permit,current)=>{if(!permit.current()||!current())throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');counts.monitorApplies++;if(state.monitorApplyHook)return state.monitorApplyHook(prefs);return state.monitorApplyResult??{ok:true,applied:prefs.enabled?prefs.output:'off',phase:'done',reason:'Inert original display owner ACK'};}}},
 './deckyFrameActions':frameModule,'./deckyTouchpadActions':touchModule,
 './settingsRepository':{getSettingsGeneration:()=>readHooks.settingsGeneration?.()??state.power.generation,saveSettingsSection:async(section,patch,_generation,_options,check,power)=>{if(section!=='rtss'||Object.keys(patch).length!==1||Object.keys(patch.monitorOutput??{}).length!==1||typeof patch.monitorOutput.enabled!=='boolean')throw Error('Unexpected inert settings patch');if(state.monitorSaveError)throw Error('Inert monitor save failure');counts.monitorSaves++;state.monitor={...structuredClone(state.monitor),enabled:patch.monitorOutput.enabled};const committed=structuredClone(state.monitor);await state.monitorSaveReceiptHook?.();power?.onCommitted?.({rtss:{monitorOutput:committed}});check?.();},readSettingsSection:async(section)=>{if(section==='rtss'){counts.rtssReads=(counts.rtssReads??0)+1;return rtssReader?rtssReader():{frameRates:structuredClone(state.globalFrames),monitorOutput:structuredClone(state.monitor)};}counts.inputReads++;await readHooks.input?.();return structuredClone(state.input);},onInputSettingsChanged:callback=>on('test.inputChanged',callback),compareAndSwapInputSettings:async(revision,patch,isCurrent)=>{if(isCurrent&&!isCurrent()||state.input.revision!==revision)return {ok:false,value:structuredClone(state.input)};counts.inputSaves++;state.input=structuredClone(inputMerge(state.input,patch));state.input.revision++;emit('test.inputChanged',state.input);await readHooks.inputCommit?.();return {ok:true,value:structuredClone(state.input)};}},
 './screenTouchpads':{...screenModule,screenTouchpadsGet:async persona=>{counts.touchpadReads++;await readHooks.touchpads?.();return {...structuredClone(state.touchpads),persona};},screenTouchpadsSet:async(patch,persona,permit)=>{await readHooks.touchpadBeforeSave?.(permit);if(permit?.wire.powerPublicationRevision!==state.power.publicationRevision)return {...state.touchpads,ok:false,settingsSaved:false};counts.touchpadSaves++;if(state.touchError)return {...state.touchpads,ok:false};state.touchpads={...state.touchpads,...structuredClone(patch),persona};emit('screenTouchpads.updated',state.touchpads);await readHooks.touchpadAfterSave?.();return {...structuredClone(state.touchpads),settingsSaved:true};}},
 './frameRateLimits':{...frameModel,loadGlobalFrameRates:async()=>{counts.frameReads++;await readHooks.frames?.();return structuredClone(state.globalFrames);},saveGlobalFrameRate:async(side,value,power)=>{await readHooks.frameBeforeCommit?.(power);if(power){await power.confirm();power.check();assert.equal(power.powerPublicationRevision,state.power.publicationRevision);}counts.globalFrameSaves++;state.globalFrames[side]=frameModel.frameRateSetting(value,state.globalFrames[side]);emit('test.frameRates',state.globalFrames);await readHooks.frameCommit?.();return structuredClone(state.globalFrames);},applyIndependentFrameRates:async (current,reloadAfterWake,edit)=>{if(!current())return false;counts.frameApplies++;return readHooks.frameApply?readHooks.frameApply({current,reloadAfterWake,edit}):state.frameApplyResult;},onFrameRatesChanged:callback=>on('test.frameRates',callback)},
 './speedhack':speedOwner?{...speedOwner,applyGameSpeed:async(...args)=>{counts.speedApply++;return speedOwner.applyGameSpeed(...args);},clearGameSpeed:async(...args)=>{counts.speedClear++;return speedOwner.clearGameSpeed(...args);}}:{SPEED_PRESETS:[0.5,0.8,1,1.2,1.5,2,4,8],isMinecraftTarget:game=>/minecraft|java/i.test(game.name),getGameSpeedState:()=>state.speed?structuredClone(state.speed):null,onGameSpeedStateChanged:()=>()=>{},applyGameSpeed:async(pid,factor,target)=>{counts.speedApply++;if(state.speedResult)return state.speedResult;state.speed={pid,processCreated:target.processCreated,factor,enabled:true};return {ok:true,msgs:[]};},clearGameSpeed:async pid=>{counts.speedClear++;if(state.speedResult)return state.speedResult;state.speed={pid,processCreated:state.game.processCreated,factor:1,enabled:true};return {ok:true,msgs:[]};}},
 './deckyGyroDefaults':{readGameMirrorGyroDefaults:async()=>structuredClone(state.gyroDefaults)},
 './powerSource':{powerSourceMode:{get value(){return state.powerSource;}},refreshPowerSourceSnapshot:async()=>{await readHooks.powerSource?.();}},
 'vue':{watch:(source,callback)=>{const stop=vue?.watch(source,callback);if(!vue)source();counts.watchers++;return()=>{stop?.();counts.watchers--;};}},'./ipc':{on,invoke,getLastGamepadState:()=>state.gamepadState},'./api':{powerLifecycle:{get:async(_timeout,signal)=>{counts.power++;const result=await readHooks.power?.(signal);return structuredClone(result??state.power);}}},'./powerLifecycleState':{...sharedPower,isSharedPowerLifecycleAdmitted:powerModule.isSharedPowerLifecycleAdmitted},
 './gamePolicyTarget':{getPolicyGame:()=>state.game,refreshPolicyGameStrict:async()=>{counts.gameReconciles=(counts.gameReconciles||0)+1;if(policyRefresh)return policyRefresh();return state.game;},gamePolicyKey,subscribePolicyGameStatus:callback=>{gameListeners.add(callback);callback(state.game);return()=>gameListeners.delete(callback);}},
 './gamedetect':{detectedGameName,isGameStatusCurrent:()=>policyReadiness?policyReadiness.isGameStatusCurrent():state.gameCurrent,subscribeGameTargetReadiness:subscribeReadiness},'./quickActionLock':speedOwner?{...memory.lock,tryAcquireQuickAction:label=>{const release=memory.lock.tryAcquireQuickAction(label);return release&&label==='decky-game-speed'?()=>{counts.speedLockReleases=(counts.speedLockReleases??0)+1;release();}:release;}}:memory.lock,'./gameproc':{closeJoyxoffIfRunning:async()=>{counts.joyxoff++;return false;}},
 './performanceSchedule':{allowsGameCustomAutoMemory:memory.store.allowsGameCustomAutoMemory,importGameCustomProfile:async(...args)=>{counts.profileImports=(counts.profileImports??0)+1;await memory.store.importGameCustomProfile(...args);await readHooks.profileCommitted?.();},removeGameCustomProfile:async(...args)=>{counts.profileRemovals=(counts.profileRemovals??0)+1;await memory.store.removeGameCustomProfile(...args);await readHooks.profileCommitted?.();},restorePerformanceScheduleIfConfigured:async()=>{counts.profileRestores=(counts.profileRestores??0)+1;if(state.profileRestoreError)throw Error('injected restore error');return memory.store.getGameCustomConfig().entries[gamePolicyKey(state.game)]?.enabled===true?'dedicated':'global';},getContinuousPerformanceSnapshot:readPerformance,updateContinuousPerformanceControls:updatePerformance,getGameCustomConfig:memory.store.getGameCustomConfig,loadGameCustomConfig:memory.store.loadGameCustomConfig,saveGameCustomConfig:async(config,verify,verifySource)=>{counts.saves++;await memory.store.saveGameCustomConfig(config,verify,verifySource);},resolveGameCustomProfiles:memory.store.resolveGameCustomProfiles,applyPerformanceSchedule:async(side,mode)=>{counts.globalPowerApplies++;state.schedule.active[side]=mode;for(const callback of [...scheduleListeners])callback(structuredClone(state.schedule));return true;},loadPerformanceSchedule:async()=>{counts.schedule++;return structuredClone(state.schedule);},onGameCustomConfigChanged:memory.store.onGameCustomConfigChanged,onPerformanceScheduleChanged:callback=>{scheduleListeners.add(callback);return()=>scheduleListeners.delete(callback);}},
 './gameCorePolicy':{detectGameCorePolicy:async()=>{counts.capabilities++;return state.caps?structuredClone(state.caps):null;}},'./deckyGameActions':gameModule,'./deckyFanActions':fanModule,'./deckyMirrorRelay':load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':steamModule},readHooks.relayClone?{...controllerClock,structuredClone:readHooks.relayClone}:controllerClock),
 './deckyFanDisplay':{observeFanMirrorDisplay:value=>{fanDisplay=structuredClone(value);for(const cb of displayListeners)cb(value);},getFanMirrorDisplay:()=>fanDisplay,onFanMirrorDisplay:cb=>{displayListeners.add(cb);return()=>displayListeners.delete(cb);},isFanMirrorUiBusy:()=>false,onFanMirrorUiGate:callback=>{fanListeners.add(callback);return()=>fanListeners.delete(callback);}},
 './fanFeature':{FAN_IMPORT_ENABLED:true,FAN_FORCE_PREVIEW:false,fanFeatureEnabled:{get value(){return state.fan.featureEnabled??true;}},fanControlActive:{get value(){return state.fan.enabled;}},getFanFeatureSettings:()=>{counts.fanSettingsSnapshots++;return {preset:state.fan.preset};},getFanSelectedPreset:()=>{counts.fanPresetReads++;return state.fan.preset;},getFanPresetCurve:()=>[{tempC:0,dutyPercent:0},{tempC:100,dutyPercent:100}],saveFanCurve:async()=>{counts.fanSaves++;throw new Error('Game host fixture must not save Fan');},setFanControlActive:()=>{throw new Error('Game host fixture must not write Fan');},setFanNavigationDuty:()=>{},recordFanHandshake:async()=>{}},
 './fanHost':{fanHostLifecycle:{get controlReady(){return state.fan.controlReady??true;}}},
 };
 modules['./performanceSchedule'].gameCustomDisplayMatches=memory.store.gameCustomDisplayMatches;
 if(readHooks.profileRevisionObserved)modules['./deckyProfileActions']={...profileModule,gameProfileRevision:(...args)=>{
  readHooks.profileRevisionObserved();return profileModule.gameProfileRevision(...args);
 }};
 if(readHooks.profileReturn)modules['./performanceSchedule'].loadGameCustomConfig=async(access,options)=>{
  const result=await memory.store.loadGameCustomConfig(access,options);
  if(access==='read-only'&&options?.displayCurrent)await readHooks.profileReturn();
  return result;
 };
 // Optional real schedule owner keeps policy/persistence in production code.
 // Its filesystem/device boundaries must be supplied by the memory fixture.
 if(performanceOwner){
  if(typeof performanceOwner.getContinuousPerformanceSnapshot!=='function'||typeof performanceOwner.updateContinuousPerformanceControls!=='function')throw Error('Invalid shared performance owner');
  modules['./performanceSchedule']={...modules['./performanceSchedule'],...performanceOwner};
 }
 // Optional composition of the unchanged real gyro reader and this fixture's original settings port.
 if(sharedGyroInput)modules['./deckyGyroDefaults']=load(fs.readFileSync(path.join(root,'src/bridge/deckyGyroDefaults.ts'),'utf8'),{'./settingsRepository':modules['./settingsRepository']});
 if(frameOwner){if(typeof frameOwner.loadGlobalFrameRates!=='function')throw Error('Invalid shared frame owner');
  // These legacy fixture ports have independent repositories. Only an explicit
  // rtssReader joins the Host and real frame/monitor owner to the same source.
  modules['./frameRateLimits']={...modules['./frameRateLimits'],...frameOwner,loadGlobalFrameRates:rtssReader?(...args)=>frameOwner.loadGlobalFrameRates(...args):()=>frameOwner.loadGlobalFrameRates()};}
 if(monitorOwner){if(typeof monitorOwner.readMonitorOutputPreferences!=='function')throw Error('Invalid shared monitor reader');modules['./monitorOutput']={...modules['./monitorOutput'],readMonitorOutputPreferences:(...args)=>monitorOwner.readMonitorOutputPreferences(...args)};}
 if(fanOwner){modules['./fanHost']={fanHostLifecycle:fanOwner.lifecycle};modules['./fanFeature']={...fanOwner.featureBindings,getFanSelectedPreset:fanOwner.featureBindings.getFanSelectedPreset||(()=>fanOwner.featureBindings.getFanFeatureSettings().preset),saveFanCurve:async(...args)=>{counts.fanSaves++;return fanOwner.featureBindings.saveFanCurve(...args);}};}
 const fanFeature=modules['./fanFeature'];
 fanFeature.saveFanPresetSelection ??= async preset => {
  const curve=fanFeature.getFanPresetCurve(preset);
  await fanFeature.saveFanCurve(curve,preset);
  return structuredClone(curve);
 };
 modules['./losslessRuntimeState']={retainLosslessObservation:()=>()=>{},readLosslessProgram:async()=>{
  await readHooks.losslessProgram?.();
  return losslessOwner?losslessOwner.readLosslessProgram():structuredClone(state.losslessProgram??{known:true,running:state.lossless.running});
 }};
 // Register the real controls extension. Transport probes must never open a
 // device session or issue menu commands. Dedicated menu tests provide ports.
 modules['./deckyMenuControls']=load(fs.readFileSync(path.join(root,'src/bridge/deckyMenuControls.ts'),'utf8'),{
  ...modules,'./deckyMenuPage':{createMenuPages:()=>({dispose(){}})},'./gameMenuTools':{},'./menuBrightness':{},'./menuDisplay':{}
 });
 modules['./powerLifecycleState'].captureSharedPowerPublicationPermit=()=>powerModule.captureSharedPowerPublicationPermit(sharedPower.getSharedPowerLifecycle);
 modules['./losslessScaling']=load(fs.readFileSync(path.join(root,'src/bridge/losslessScaling.ts'),'utf8'),{
  '../components/yLosslessOptions':{ySettings:()=>undefined},
  './powerLifecycleState':modules['./powerLifecycleState'],
  './losslessProgramState':load(fs.readFileSync(path.join(root,'src/bridge/losslessProgramState.ts'),'utf8')),'./deckyLosslessState':losslessState,'./api':modules['./api'],'./quickapp':losslessOwner?.owner??{getLosslessGameState:async()=>{await readHooks.lossless?.();return structuredClone(state.lossless);},setLosslessScalingEnabled:()=>{throw Error('No real LS control in fixture');},onLosslessScalingChanged:callback=>on('test.losslessChanged',callback)},'./gamePolicyTarget':modules['./gamePolicyTarget'],'./deckyGameActions':gameModule,'./quickActionLock':memory.lock});
 modules['./performanceSchedule'].saveGameCustomConfig=async(config,verify,verifySource,power)=>{counts.saves++;await memory.store.saveGameCustomConfig(config,verify,verifySource,power);};
 modules['./powerLifecycleState'].isSharedPowerLifecycleAdmitted=powerModule.isSharedPowerLifecycleAdmitted;
 modules['./powerLifecycleState'].confirmSharedPowerPublication=async permit=>{
  if(!permit.current())return false;
  const accept=sharedPower.beginSharedPowerLifecycleReadback({confirmReady:true});
  counts.fxSoundPowerConfirmations=(counts.fxSoundPowerConfirmations??0)+1;
  const fact=structuredClone(state.power);
  accept(fact);
  const [generation,suspendSerial,sequence]=permit.wire.powerScope;
  return permit.current()&&fact.known===true&&powerModule.isSharedPowerLifecycleAdmitted(fact)&&
   fact.generation===generation&&fact.suspendSerial===suspendSerial&&fact.observedNotificationSequence===sequence&&
   fact.publicationRevision===permit.wire.powerPublicationRevision;
 };
 modules['./fxSound']=load(fs.readFileSync(path.join(root,'src/bridge/fxSound.ts'),'utf8'),{'./ipc':{invoke},'./powerLifecycleState':modules['./powerLifecycleState']},fxClock);
 const source=hostSource??fs.readFileSync(process.env.YMCC_FAN_MIRROR_HOST_SOURCE_OVERRIDE||path.join(root,'src/bridge/deckyMirrorHost.ts'),'utf8');
 const hostGlobals=readHooks.hostStringify?{...controllerClock,JSON:{parse:JSON.parse,stringify:readHooks.hostStringify}}:controllerClock;
 const start=()=>{if(handle)throw new Error('Already running host fixture');handle=load(source,modules,hostGlobals).startDeckyMirrorHost();return handle;};
 const stop=()=>{handle?.stop();handle=null;};
 const result={registerExtension:modules['./deckyMirrorExtensions'].registerDeckyMirrorExtension,memory,state,counts,setGameReadiness,readinessSubscriberCount:()=>readinessListeners.size,fxTimerCount:()=>fxTimers.size,advanceFx:()=>{for(const [id,t] of [...fxTimers]){fxTimers.delete(id);t.fn();}},replies,diagnostics,emit,start,stop,controllerTimerCount:()=>controllerTimers.size,controllerTimerAudit:()=>({created:controllerTimerId,deadlines:[...controllerTimers.values()].map(t=>t.at)}),advanceController:advanceClock,advanceSharedPower:advanceClock,sharedPowerTimerCount:()=>sharedPowerTimers.size,sharedPowerDiagnostics:sharedPower.getSharedPowerLifecycleDiagnostics,getSharedPowerLifecycle:sharedPower.getSharedPowerLifecycle,onSharedPowerLifecycle:sharedPower.onSharedPowerLifecycle,ownerStats:()=>{const f=fanOwner?.stats();return {fan:f?{active:f.active,preset:f.preset,saveCount:f.saveCount,calls:f.calls,leasePresent:!!f.lease,physicalHardwareWrites:0}:undefined,lossless:losslessOwner?.stats()};},closeOwners:async()=>{await fanOwner?.close();},ready:()=>{if(!handle)throw new Error('No host');handle.ready();},startupPhase:stage=>{if(!handle)throw new Error('No host');handle.startupPhase(stage);},
  setControllerFrame:frame=>{const power=state.power;state.gamepadState=frame&&{
   inputReceiptPowerScope:[power.generation,power.suspendSerial,power.observedNotificationSequence],
   inputReceiptPowerPublicationRevision:power.publicationRevision,...frame};},
  observeSharedPower:sharedPower.onSharedPowerLifecycle,getSharedPower:sharedPower.getSharedPowerLifecycle,
  gameChanged:()=>{for(const callback of [...gameListeners])callback(state.game);},scheduleChanged:()=>{for(const callback of [...scheduleListeners])callback(structuredClone(state.schedule));},powerChanged:(pending=false)=>{
   const current=structuredClone(state.power);
   emit('power.lifecycleChanged',{known:true,...current,phase:current.phase==='pending'?'resuming':current.phase});
   emit(pending?'power.pending':'power.resumed',current);
  },
  monitorChanged:()=>emit('test.monitorChanged',structuredClone(state.monitor)),
  trainerChanged:()=>emit('test.trainerChanged'),
  observerStats:()=>({ipc:[...events.values()].reduce((n,set)=>n+set.size,0),game:gameListeners.size,schedule:scheduleListeners.size,fan:fanListeners.size,watchers:counts.watchers})};
 start();return result;
}

// Original speed owner + original API. Only the declared file/game/native ports
// are inert. The native wait/possible effect are modeled, never Win32 acceptance.
export function createMirrorSpeedMemoryOwner({game,power,peer,afterDispatch=async()=>{},beforeLogWrite=async()=>{}}){
 class FixtureIpcRemoteError extends Error {}
 const documents=new Map(),requests=[],gameObservers=new Set(),wakeObservers=new Map();let dispatches=0;
 const loadSource=(name,deps)=>load(fs.readFileSync(path.join(root,'src/bridge',name+'.ts'),'utf8'),deps,{AbortController});
 const powerModule=loadSource('powerLifecycleState',{'./ipc':{invoke:()=>{throw Error('Use the speed fixture power port');}}});
 const powerSource=powerModule.createSharedPowerLifecycleSource({read:async()=>structuredClone(power()),listen:()=>()=>{},clock:{setTimeout:()=>{throw Error('Unexpected power retry in finish-only fixture');},clearTimeout:()=>{}}});
 const nativeState=()=>{const p=power(),q=peer();return {...q,active:q.active===true,connected:q.connected===true,powerGeneration:p.generation,hardwareWritesAllowed:p.phase==='ready'&&p.hardwareWritesAllowed===true,owner:'YMCC-native',pid:777};};
 const api=loadSource('api',{'../bug-report/client':{captureBug:()=>{throw Error('Unexpected speed fixture diagnostic capture');}},'../bug-report/availability':{BUG_REPORTING_AVAILABLE:false},'./steamInstallationFacts':loadSource('steamInstallationFacts'),'./bootModeGlobalPreferences':{captureBootPreferenceWrite:()=>{throw Error('Unexpected speed fixture preference write');}},'./powerLifecycleState':{...powerSource,isSharedPowerLifecycleAdmitted:powerModule.isSharedPowerLifecycleAdmitted,sharedPowerOperationKey:powerModule.sharedPowerOperationKey},'./ipc':{invoke:async(command,args)=>{
  if(command==='power.lifecycle')return structuredClone(power());
  if(command==='fs.exists')return documents.has(args.path)||args.path.toLowerCase().includes('\\openspeedy\\');
  if(command==='fs.readTextFile'){if(!documents.has(args.path))throw Error('Undeclared speed fixture read');return documents.get(args.path);}
  if(command==='fs.writeTextFile'){if(!args.path.toLowerCase().endsWith('\\speedhack.log'))throw Error('Unexpected speed fixture file write');documents.set(args.path,args.content);await beforeLogWrite(args.content);return true;}
  if(command!=='shell.run'||args.program!=='powershell')throw Error('Unexpected original speed IPC: '+command);
  const p=power(),q=peer(),expected=args.expectedMirrorPeer;
  if(args.expectedPowerGeneration!==p.generation||args.expectedPowerNotificationSequence!==p.observedNotificationSequence||args.expectedPowerSuspendSerial!==p.suspendSerial||!powerModule.isSharedPowerLifecycleAdmitted(p)||!expected||!q.active||!q.connected||expected.connection!==q.connection||expected.runId!==q.runId||expected.connectionRevision!==q.connectionRevision)throw Error('Inert original native admission refused');
  requests.push({expectedPowerGeneration:args.expectedPowerGeneration,expectedMirrorPeer:structuredClone(expected)});dispatches++;
  await afterDispatch();return {exitCode:0,stdout:'RESULT:ok',stderr:''};
 }}});
 const owner=loadSource('speedhack',{'./api':api,'./ipc':{IpcRemoteError:FixtureIpcRemoteError,on:event=>{if(event!=='shell.cleanupReceiptChanged')throw Error('Unexpected speed fixture subscription: '+event);return()=>{};}},'./powerLifecycleState':{...powerSource,isSharedPowerLifecycleAdmitted:powerModule.isSharedPowerLifecycleAdmitted,onSharedPowerLifecycle:(callback,options)=>{const stop=powerSource.onSharedPowerLifecycle(callback,options);wakeObservers.set(callback,stop);return()=>{stop();wakeObservers.delete(callback);};}},'./gamedetect':{detectGame:async()=>structuredClone(game()),getCurrentGame:()=>game(),isGameStatusCurrent:()=>true,subscribeGameTargetReadiness:()=>()=>{},subscribeGameStatus:callback=>{gameObservers.add(callback);return()=>gameObservers.delete(callback);}}});
 return {owner,nativeState,disposeExternalPorts:()=>{gameObservers.clear();for(const stop of wakeObservers.values())stop();wakeObservers.clear();},stats:()=>({dispatches,requests:structuredClone(requests),activeGameObservers:gameObservers.size,activeWakeObservers:wakeObservers.size,realFileWrites:0,realShellExecutions:0,realInjection:0})};
}
