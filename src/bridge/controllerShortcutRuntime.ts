import { on, invoke } from './ipc';
import { launchSteamAddon } from './yeman';
import { powerLifecycle, shell, windowApi, type PowerLifecycleState } from './api';
import { beginSharedPowerLifecycleReadback, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleScopedReadback, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from './powerLifecycleState';
import { readSettingsSection } from './settingsRepository';
import { createControllerShortcutActions, readShortcutActionRequest, SHORTCUT_ACTION_CAPACITY, type ShortcutActionOutcome, type ShortcutActionRequest, type ShortcutExecutionContext } from './controllerShortcutActions';
import { tryAcquireQuickAction } from './quickActionLock';
import { updateMonitorOutputEnabled, monitorOutputCoordinator } from './monitorOutput';
import { getContinuousPerformanceSnapshot, updateContinuousPerformanceControls } from './performanceSchedule';
import { frameRateSetting } from './frameRateModel';
import { effectiveFrameRates } from './frameRateLimits';
import { getPolicyGame, gamePolicyKey } from './gamePolicyTarget';
import { powerSourceMode } from './powerSource';
import { createFanMirrorActions } from './deckyFanActions';
import { fanHostLifecycle } from './fanHost';
import { fanFeatureEnabled, fanControlActive, getFanSelectedPreset, normalizeFanPresetCurves, saveFanPresetSelection, setFanControlActive, setFanNavigationDuty, recordFanHandshake, type FanPreset } from './fanFeature';
import { observeFanMirrorDisplay, isFanMirrorUiBusy } from './deckyFanDisplay';

const SHORTCUT_RECEIPT_TIMEOUT_MS = 3000;
const SHORTCUT_INPUT_READBACK_DELAY_MS = 500;
const fanLabels:Record<FanPreset,string>={soft:'轻柔转速',balanced:'均衡转速',aggressive:'暴力转速'};
/** Main renderer only. Mounting registers listeners; it never changes a saved setting. */
export function startControllerShortcutRuntime() {
  let ended=false;
  let fanSource:Record<string,unknown>={};
  const fanActions=createFanMirrorActions({
    owner:fanHostLifecycle,enabled:()=>fanControlActive.value,currentPreset:getFanSelectedPreset,
    curve:preset=>normalizeFanPresetCurves(fanSource.presetCurves,fanSource.nodes,
      ['soft','balanced','aggressive'].includes(String(fanSource.preset))?fanSource.preset as FanPreset:'balanced')[preset],
    select:preset=>saveFanPresetSelection(preset,fanSource),
    updateActive:setFanControlActive,updateDuty:setFanNavigationDuty,power:signal=>powerLifecycle.get(undefined,signal),
    featureAllowed:()=>!ended&&fanFeatureEnabled.value,uiBusy:isFanMirrorUiBusy,display:observeFanMirrorDisplay,
    observeCapability:allowed=>recordFanHandshake(allowed),
  });
  const matchesScope=(state:SharedPowerLifecycleSnapshot|null,origin:SharedPowerWriteScope)=>
    state?.generation===origin[0]&&state.suspendSerial===origin[1]&&state.observedNotificationSequence===origin[2];
  const passedScope=(state:SharedPowerLifecycleSnapshot|null,origin:SharedPowerWriteScope)=>
    !!state&&(state.generation>origin[0]||(state.suspendSerial??-1)>origin[1]||(state.observedNotificationSequence??-1)>origin[2]);
  const inputAdmitted=(state:SharedPowerLifecycleSnapshot|null)=>
    isSharedPowerLifecycleAdmitted(state)&&state?.inputReady===true&&!state.scopeReadbackPending;
  const awaitingInput=(state:SharedPowerLifecycleSnapshot|null)=>
    state?.phase==='resuming'||(isSharedPowerLifecycleAdmitted(state)&&!inputAdmitted(state));
  const awaitingScope=(state:SharedPowerLifecycleSnapshot|null)=>
    !state||state.known!==true||state.notificationPending===true||state.scopeReadbackPending===true;
  const capture=(request:ShortcutActionRequest)=>{
    const scope=request.powerScope;
    const initial=getSharedPowerLifecycle();
    let revision=!scope||matchesScope(initial,scope)?initial?.admissionRevision??0:undefined;
    const current=()=>{
      const power=getSharedPowerLifecycle();
      if(scope&&passedScope(power,scope))return false;
      if(revision===undefined&&scope&&matchesScope(power,scope))revision=power?.admissionRevision??0;
      return revision===undefined||revision===(power?.admissionRevision??0);
    };
    if(request.actionId!=='display.frameRateControl')return current;
    const identity=()=>{const game=getPolicyGame();return game?`${game.pid}:${game.processCreated}:${gamePolicyKey(game)}`:'';};
    const original=identity(),side=powerSourceMode.value;
    return ()=>current()&&identity()===original&&(side===null||powerSourceMode.value===side);
  };
  const readActionPower=(context:ShortcutExecutionContext,load:(signal:AbortSignal)=>Promise<PowerLifecycleState>)=>context.read(async signal=>{
    const accept=beginSharedPowerLifecycleReadback();
    const power=await load(signal);
    context.checkpoint();
    // Native ingress can advance the shared scope before the window event arrives.
    accept(power);
    context.checkpoint();
    const shared=getSharedPowerLifecycle();
    const origin=context.request.powerScope;
    if(!shared||power.known!==true||shared.known!==true||!inputAdmitted(power)||!inputAdmitted(shared)||
       power.publicationRevision===undefined||power.publicationRevision!==shared.publicationRevision||
       power.suspendSerial===undefined||power.observedNotificationSequence===undefined||
       !matchesScope(shared,[power.generation,power.suspendSerial,power.observedNotificationSequence])||
       (origin?!matchesScope(shared,origin):shared.generation!==context.request.powerGeneration))throw Error('SHORTCUT_POWER_CHANGED');
    return power;
  });
  const ready=async(context:ShortcutExecutionContext)=>{
    await context.verify();return readActionPower(context,signal=>powerLifecycle.get(undefined,signal));
  };
  const locked=async(context:ShortcutExecutionContext,run:(power:PowerLifecycleState)=>Promise<ShortcutActionOutcome>)=>{
    const release=tryAcquireQuickAction('controller-shortcut:'+context.request.actionId);
    if(!release)throw Error('SHORTCUT_BUSY');
    try{return await run(await ready(context))}finally{release()}
  };
  const actions=createControllerShortcutActions({
    capture,
    claim:async (request,signal)=>(await invoke<{ok:boolean}>('input.shortcutAction.claim',{id:request.id},{signal,timeoutMs:SHORTCUT_RECEIPT_TIMEOUT_MS})).ok===true,
    complete:async(request,outcome,signal)=>{await invoke('input.shortcutAction.complete',{id:request.id,outcome},{signal,timeoutMs:SHORTCUT_RECEIPT_TIMEOUT_MS});},
    execute:{
      'os.switchProgram':(_params,context)=>locked(context,async power=>{
        const scope=context.request.powerScope??sharedPowerWriteScope(power);
        if(!scope)throw Error('SHORTCUT_POWER_CHANGED');
        const handover={diagnosticAction:'controller-shortcut-switch-program' as const,
          diagnosticActionId:context.request.id,requestedAtUnixMs:Date.now(),powerScope:scope};
        if(!await context.read(signal=>shell.taskViewWithEvidence(handover,signal)))throw Error('SHORTCUT_TASK_VIEW_FAILED');
        const state=await context.read(signal=>windowApi.getState(signal));
        if(state.visible&&!state.minimized&&!await context.read(signal=>windowApi.minimizeWithEvidence(handover,signal)))return {state:'failed',title:'切换程序',message:'已请求切换程序，但 YMCC 未能隐藏。'};
        return {state:'applied',title:'切换程序',message:'已请求打开任务视图。'};
      }),
      'monitor.toggle':(params,context)=>locked(context,async()=>{
        await context.verify();
        const selected=await updateMonitorOutputEnabled(params.operation as 'toggle'|'show'|'hide');context.checkpoint();
        await ready(context);const result=await monitorOutputCoordinator.apply(selected);context.checkpoint();
        return {state:result.ok?'applied':'saved',title:'监控显示',
          message:result.ok?(selected.enabled?'已显示监控。':'已隐藏监控。'):'监控显示选择已保存，输出尚未确认。',
          value:{text:selected.enabled?'显示':'隐藏'}};
      }),
      'display.frameRateControl':(params,context)=>locked(context,async()=>{
        const isCurrent=()=>{try{context.checkpoint();return true;}catch{return false;}};
        const effective=await context.read(()=>effectiveFrameRates(isCurrent,'read-only'));
        const current=await context.read(()=>getContinuousPerformanceSnapshot(effective.dedicated?'dedicated':'global',undefined,undefined,'read-only'));
        if (effective.identity !== (current.identity.pid ? `${current.identity.pid}:${current.identity.processCreated}` : '')) throw Error('SHORTCUT_SOURCE_CHANGED');
        if(!current.side||current.actualSide!==current.side)throw Error('SHORTCUT_POWER_CHANGED');
        const previous=current.frameRates[current.side],target=Number(params.fps);
        const next=frameRateSetting({...previous,fps:params.operation==='toggle'&&previous.fps>0?0:target,lastFps:previous.fps>0?previous.fps:previous.lastFps},previous);
        await ready(context);const result=await updateContinuousPerformanceControls(current.identity,{frameRate:next},isCurrent);context.checkpoint();
        const fps=result.frameRates[current.side].fps,applied=result.frameRateApplied===true;
        if(fps!==next.fps)return {state:'failed',title:'锁帧控制',message:'锁帧设置已变化，本次请求未确认。'};
        const saved=result.frameRateSaved===true;
        return {state:applied?'applied':saved?'saved':'pending',title:'锁帧控制',
          message:applied?(fps?'已设置 '+fps+' FPS 锁帧。':'已关闭锁帧。'):
            saved?'锁帧选择已保存，应用尚未确认。':'锁帧选择未变，应用尚未确认。',
          value:{text:fps?fps+' FPS':'关闭',number:fps,unit:'FPS'}};
      }),
      'fan.switchPreset':(params,context)=>locked(context,async()=>{
        if(!fanFeatureEnabled.value)throw Error('SHORTCUT_FAN_NOT_READY');
        const source=await context.read(()=>readSettingsSection('fan'));context.checkpoint();fanSource=source;
        const presets:FanPreset[]=['soft','balanced','aggressive'];
        const current=presets.includes(fanSource.preset as FanPreset)?fanSource.preset as FanPreset:'balanced';
        const preset=params.preset==='next'?presets[(presets.indexOf(current)+1)%presets.length]:params.preset as FanPreset;
        await ready(context);
        const result=await fanActions.execute('fan.setPreset',{preset},{generation:context.request.powerGeneration,checkpoint:context.checkpoint,readPower:load=>readActionPower(context,load)});context.checkpoint();
        return {state:result.applied?'applied':result.pending?'pending':'saved',title:'风扇预设',
          message:result.applied?'已切换为'+fanLabels[preset]+'。':result.pending?'已选择'+fanLabels[preset]+'，等待风扇确认。':'已保存'+fanLabels[preset]+'；风扇控制状态保留。',
          value:{text:fanLabels[preset]}};
      }),
      'app.launchQuickApp':(params,context)=>locked(context,async()=>{
        const saved=await context.read(()=>readSettingsSection('quickApps'));context.checkpoint();
        const apps=Array.isArray(saved.apps)?saved.apps:[];
        const app=apps.find(item=>item&&typeof item==='object'&&item.path===params.appPath);
        if(!app)throw Error(apps.length?'SHORTCUT_APP_REMOVED':'SHORTCUT_NO_APPS');
        const power=await ready(context), scope=context.request.powerScope??sharedPowerWriteScope(power);
        if(!scope)throw Error('SHORTCUT_POWER_CHANGED');
        if(!await launchSteamAddon(params.appPath,{userInitiated:true,powerScope:scope,isCurrent:()=>{context.checkpoint();return true}}))throw Error('SHORTCUT_APP_START_FAILED');context.checkpoint();
        const name=typeof app.name==='string'&&app.name?app.name.slice(0,64):'快捷应用';
        return {state:'applied',title:'快捷应用',message:'已请求启动 '+name+'。',value:{text:name}};
      }),
    },
  });
  type DeferredBatch={scope:SharedPowerWriteScope;tickets:Map<string,{request:ShortcutActionRequest;canRun:()=>boolean}>;timer?:{id:ReturnType<typeof setTimeout>;due:number}};
  let deferred:DeferredBatch|null=null,observedPower='',observedAdmissionRevision=0;
  const isAfter=(scope:SharedPowerWriteScope,prior:SharedPowerWriteScope)=>
    scope.every((value,i)=>value>=prior[i])&&scope.some((value,i)=>value>prior[i]);
  const sameScope=(scope:SharedPowerWriteScope,other:SharedPowerWriteScope)=>scope.every((value,i)=>value===other[i]);
  function clearDeferred() {
    if(deferred?.timer)clearTimeout(deferred.timer.id);
    deferred=null;
  }
  function pruneDeferred(now:number) {
    if(!deferred)return;
    for(const [id,item] of deferred.tickets)if(item.request.expiresAtUnixMs<=now)deferred.tickets.delete(id);
    if(!deferred.tickets.size)clearDeferred();
  }
  function armDeferred(batch:DeferredBatch,waitForInput:boolean) {
    const now=Date.now();
    const deadline=Math.min(...Array.from(batch.tickets.values(),({request})=>request.expiresAtUnixMs));
    const due=waitForInput?Math.min(deadline,now+SHORTCUT_INPUT_READBACK_DELAY_MS):deadline;
    if(batch.timer&&batch.timer.due<=due)return;
    if(batch.timer)clearTimeout(batch.timer.id);
    const timer={due,id:setTimeout(()=>{
      if(ended||deferred!==batch||batch.timer!==timer)return;
      batch.timer=undefined;
      pruneDeferred(Date.now());
      if(deferred!==batch)return;
      const current=getSharedPowerLifecycle();
      if(passedScope(current,batch.scope)){clearDeferred();return;}
      const partial=matchesScope(current,batch.scope)&&awaitingInput(current);
      if(partial)requestSharedPowerLifecycleReconcile('shortcut-input-pending');
      if(deferred===batch)armDeferred(batch,partial);
    },Math.max(0,due-now))};
    batch.timer=timer;
  }
  function receive(raw:unknown):boolean {
    const now=Date.now(),request=readShortcutActionRequest(raw,now);
    if(ended||!request)return false;
    pruneDeferred(now);
    const scope=request.powerScope,state=getSharedPowerLifecycle();
    if(!scope)return actions.enqueue(request);
    const joinsBatch=deferred&&sameScope(scope,deferred.scope);
    const ahead=state&&state.suspendSerial!==undefined&&state.observedNotificationSequence!==undefined&&
      isAfter(scope,[state.generation,state.suspendSerial,state.observedNotificationSequence]);
    const unconfirmed=awaitingScope(state)&&!passedScope(state,scope);
    if(!joinsBatch&&!ahead&&!unconfirmed&&!(matchesScope(state,scope)&&awaitingInput(state)))return actions.enqueue(request);

    // Retain one successor batch while the public owner confirms the newer scope.
    // A scope hint retires old reads but does not admit a Native claim.
    const newBatch=!deferred||isAfter(scope,deferred.scope);
    if(newBatch){clearDeferred();deferred={scope,tickets:new Map()};}
    const batch=deferred!;
    if(!sameScope(scope,batch.scope))return false;
    if(batch.tickets.has(request.id)||batch.tickets.size>=SHORTCUT_ACTION_CAPACITY)return false;
    batch.tickets.set(request.id,{request,canRun:capture(request)});
    armDeferred(batch,matchesScope(state,scope)&&awaitingInput(state));
    if(newBatch){
      if(!matchesScope(state,scope))requestSharedPowerLifecycleScopedReadback(scope);
      else requestSharedPowerLifecycleReconcile('shortcut-input-pending');
    }
    return true;
  }
  const stops=[on('input.shortcutAction',receive),onSharedPowerLifecycle(snapshot=>{
    if(ended)return;
    const revision=snapshot.admissionRevision??0,readmitted=revision!==observedAdmissionRevision;
    const next=JSON.stringify([snapshot.generation,snapshot.suspendSerial,snapshot.observedNotificationSequence,snapshot.phase,snapshot.known!==false,snapshot.inputReady,snapshot.hardwareWritesAllowed,snapshot.notificationPending===true,snapshot.scopeReadbackPending===true]);
    if(next===observedPower&&!readmitted)return;
    observedPower=next;observedAdmissionRevision=revision;
    actions.invalidate(({powerScope},current)=>!powerScope?(!readmitted||!inputAdmitted(snapshot)||!current()):
      passedScope(snapshot,powerScope)||(matchesScope(snapshot,powerScope)&&(!inputAdmitted(snapshot)||readmitted&&!current())));
    pruneDeferred(Date.now());
    const batch=deferred;
    if(!batch)return;
    if(passedScope(snapshot,batch.scope)){clearDeferred();return;}
    if(!matchesScope(snapshot,batch.scope)||awaitingScope(snapshot))return;
    // The renderer can still be processing Resuming when Native issues a ticket.
    if(awaitingInput(snapshot)){armDeferred(batch,true);return;}
    clearDeferred();
    if(inputAdmitted(snapshot))for(const {request,canRun} of batch.tickets.values())actions.enqueue(request,canRun);
  },{observeSuspendSerial:true,observeNotificationSequence:true})];
  return {stop(){ended=true;clearDeferred();actions.stop();fanActions.stop();for(const stop of stops)stop()},idle:actions.idle};
}
