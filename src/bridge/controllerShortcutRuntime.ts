import { on, invoke } from './ipc';
import { launchSteamAddon } from './yeman';
import { powerLifecycle, shell, windowApi, type PowerLifecycleState } from './api';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleScopedReadback, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from './powerLifecycleState';
import { loadScopedSettings, readPersistedMonitorOutput, readSettingsSection } from './settingsRepository';
import { createControllerShortcutActions, readShortcutActionRequest, SHORTCUT_ACTION_CAPACITY, type ShortcutActionOutcome, type ShortcutActionRequest, type ShortcutExecutionContext } from './controllerShortcutActions';
import { tryAcquireQuickAction } from './quickActionLock';
import { updateMonitorOutputEnabled, monitorOutputCoordinator, onMonitorOutputPreferencesChanged } from './monitorOutput';
import { createSavedMonitorOutputRecovery } from './deckyMonitorActions';
import { selectableMonitorOutput, type MonitorOutputPreferences } from './monitorHudModel';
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
  const monitorRecovery = createSavedMonitorOutputRecovery({
    allowed: () => !ended,
    read: permit => {
      if (!permit) throw Error('SHORTCUT_POWER_CHANGED');
      const check = () => { if (!permit.current()) throw Error('SHORTCUT_POWER_CHANGED'); };
      return readPersistedMonitorOutput({ ...permit.wire, check }).then(selectableMonitorOutput);
    },
    capturePower: captureSharedPowerPublicationPermit,
    scope: (snapshot = getSharedPowerLifecycle() ?? undefined) => {
      if (snapshot?.scopeReadbackPending) return null;
      return captureSharedPowerPublicationPermit(() => snapshot ?? null)?.operationKey ?? null;
    },
    observePower: listener => onSharedPowerLifecycle(listener, {
      observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true,
    }),
    observePreferences: onMonitorOutputPreferencesChanged,
    apply: monitorOutputCoordinator.applyScoped,
  });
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
  const exactPublication=(power:PowerLifecycleState,context:ShortcutExecutionContext)=>{
    const permit=captureSharedPowerPublicationPermit();
    if(!permit||permit.wire.powerPublicationRevision!==power.publicationRevision||
        !matchesScope(power,permit.wire.powerScope))throw Error('SHORTCUT_POWER_CHANGED');
    const check=()=>{context.checkpoint();if(!permit.current())throw Error('SHORTCUT_POWER_CHANGED');};
    const confirm=async()=>{
      check();const live=await ready(context);
      if(live.publicationRevision!==permit.wire.powerPublicationRevision)throw Error('SHORTCUT_POWER_CHANGED');
      check();
    };
    const read = <T>(load: (signal: AbortSignal) => Promise<T>) => context.read(async ticketSignal => {
      check();
      const controller = new AbortController();
      const signal = AbortSignal.any([ticketSignal, controller.signal]);
      const stop = onSharedPowerLifecycle(() => {
        if (!permit.current()) controller.abort(Error('SHORTCUT_POWER_CHANGED'));
      }, { observePublicationRevision: true, observeNotificationSequence: true, observeSuspendSerial: true });
      let abort: (() => void) | undefined;
      try {
        signal.throwIfAborted();
        const expired = new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
        });
        const value = await Promise.race([expired, Promise.resolve().then(() => { check(); return load(signal); })]);
        check();
        return value;
      } finally {
        if (abort) signal.removeEventListener('abort', abort);
        stop();
      }
    });
    return {permit,check,confirm,read};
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
        const {permit,check,confirm}=exactPublication(power,context);
        const handover={diagnosticAction:'controller-shortcut-switch-program' as const,
          diagnosticActionId:context.request.id,requestedAtUnixMs:Date.now(),...permit.wire};
        check();
        if(!await context.read(signal=>shell.taskViewWithEvidence(handover,signal)))throw Error('SHORTCUT_TASK_VIEW_FAILED');
        await confirm();
        const state=await context.read(signal=>windowApi.getState(signal));
        check();
        if(state.visible&&!state.minimized){
          const posted=await context.read(signal=>windowApi.minimizeWithEvidence(handover,signal));
          await confirm();
          if(!posted)return {state:'failed',title:'切换程序',message:'已请求切换程序，但 YMCC 未能隐藏。'};
        }
        return {state:'applied',title:'切换程序',message:'已请求打开任务视图。'};
      }),
      'monitor.toggle':(params,context)=>locked(context,async power=>{
        const {permit,check,confirm}=exactPublication(power,context);
        let committed: MonitorOutputPreferences | undefined;
        let commit: ReturnType<typeof monitorRecovery.acceptCommit> | undefined;
        try {
          const selected = await updateMonitorOutputEnabled(params.operation as 'toggle' | 'show' | 'hide',
            { ...permit.wire, check, confirm }, value => {
              if (!ended) commit = monitorRecovery.acceptCommit();
              committed = value;
            });
          const result = await monitorOutputCoordinator.applyScoped(selected, permit, () => {
            check();
            return commit?.current() === true;
          });
          await confirm();
          if (!commit?.current()) throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');
          return {state:result.ok?'applied':'saved',title:'监控总开关',
            message:result.ok?(selected.enabled?'监控总开关已开启。':'监控总开关已关闭。'):'监控总开关已保存，输出尚未确认。',
            value:{text:selected.enabled?'开启':'关闭'}};
        } catch (error) {
          if (committed && !permit.current()) commit?.continueSaved(committed);
          throw error;
        }
      }),
      'display.frameRateControl':(params,context)=>locked(context,async power=>{
        const {permit,check,confirm,read}=exactPublication(power,context);
        const isCurrent=()=>{try{check();return true;}catch{return false;}};
        const effective=await read(()=>effectiveFrameRates(isCurrent,'read-only'));
        const current=await read(()=>getContinuousPerformanceSnapshot(effective.dedicated?'dedicated':'global',undefined,undefined,'read-only'));
        if (effective.identity !== (current.identity.pid ? `${current.identity.pid}:${current.identity.processCreated}` : '')) throw Error('SHORTCUT_SOURCE_CHANGED');
        if(!current.side||current.actualSide!==current.side)throw Error('SHORTCUT_POWER_CHANGED');
        const previous=current.frameRates[current.side],target=Number(params.fps);
        const next=frameRateSetting({...previous,fps:params.operation==='toggle'&&previous.fps>0?0:target,lastFps:previous.fps>0?previous.fps:previous.lastFps},previous);
        const result=await updateContinuousPerformanceControls(current.identity,{frameRate:next},isCurrent,
          {admit:isCurrent,read,confirm,powerScope:permit.wire.powerScope},
          {scope:permit.wire.powerScope,publication:permit.wire.powerPublicationRevision,key:permit.operationKey,current:isCurrent});
        await confirm();
        const fps=result.frameRates[current.side].fps,applied=result.frameRateApplied===true;
        if(fps!==next.fps)return {state:'failed',title:'锁帧控制',message:'锁帧设置已变化，本次请求未确认。'};
        const saved=result.frameRateSaved===true;
        return {state:applied?'applied':saved?'saved':'pending',title:'锁帧控制',
          message:applied?(fps?'已向 RTSS 下发 '+fps+' FPS 锁帧请求。':'已向 RTSS 下发取消锁帧请求。'):
            `${saved?'锁帧选择已保存':'锁帧选择未变'}，${result.frameRateDispatchError!==undefined?'RTSS 下发失败。':'应用尚未确认。'}`,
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
      'app.launchQuickApp':(params,context)=>locked(context,async power=>{
        const {permit,check,confirm,read}=exactPublication(power,context);
        const { quickApps: saved } = await read(signal => loadScopedSettings({ ...permit.wire, check, signal }));
        const apps=Array.isArray(saved.apps)?saved.apps:[];
        const app=apps.find(item=>item&&typeof item==='object'&&item.path===params.appPath);
        if(!app)throw Error(apps.length?'SHORTCUT_APP_REMOVED':'SHORTCUT_NO_APPS');
        await confirm();
        const launchPower={powerScope:permit.wire.powerScope,publicationRevision:permit.wire.powerPublicationRevision,check,confirm};
        if(!await launchSteamAddon(params.appPath,{userInitiated:true,power:launchPower}))throw Error('SHORTCUT_APP_START_FAILED');check();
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
  return {stop(){ended=true;monitorRecovery.stop();clearDeferred();actions.stop();fanActions.stop();for(const stop of stops)stop()},idle:actions.idle};
}
