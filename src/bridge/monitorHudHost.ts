import {captureBootPreferenceWrite,type BootPreferenceWrite} from './bootModeGlobalPreferences';
import { readMonitorCpuName } from './monitorHardwareMetadata';
import { startMonitorNoticeHost } from './monitorNoticeHost';
import { onSharedPowerLifecycle, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, requestSharedPowerLifecycleReconcile, sharedPowerWriteScope, sharedPowerOperationKey } from './powerLifecycleState';
import { subscribeMonitorGameLogo } from './monitorGameLogo';
// One sample source, ONE YMCC output adapter, two native/H5 carrier ports.
import { invoke, on } from './ipc';
import { getPolicyGame } from './gamePolicyTarget';
import { registerDeckyMirrorExtension } from './deckyMirrorExtensions';
import { createSteamHudRelay } from './steamHudRelay';
import { createDesktopHudOwner, type DesktopHudEvent } from './desktopHudOwner';
import { createHudCarrierRouter } from './monitorHudCarrierRouter';
import { createHudSampleSource } from './monitorHudSampleSource';
import { createHudClock } from './monitorHudClock';
import { acquireMonitorDemand, readMonitorSnapshot, subscribeMonitorHudSnapshot, subscribeMonitorTdpState, acceptPublishedMonitorSnapshot, isOwnedMonitorDisplaySnapshot } from './monitorData';
import { hudNativeDemand, normalizeMonitorOutput, type MonitorOutputPreferences } from './monitorHudModel';
import { readSettingsSection, type UnifiedSettings } from './settingsRepository';
import { monitorOutputCoordinator, publishMonitorHudAvailability, onMonitorOutputPreferencesChanged, onMonitorOutputApplied,
  readMonitorOutputPreferences, saveMonitorGamepadStatusPlacement, saveMonitorHudPlacement, saveMonitorHudTemplate, onMonitorOutputApplying, registerYmccHudOutputAdapter } from './monitorOutput';
export function startMonitorHudHost() {
  const noticeHost=startMonitorNoticeHost();
  let cpuName='',cpuNameRequested=false;
  let ready=false,ended=false,restoring=false,queued=false,version=0,availabilityVersion=0,lastAttemptKey='';
  let activePreferences:MonitorOutputPreferences|null=null;
  let desktopCloseSerial=0,applying=false,applyRevision=0;
  let recoveryWrite:BootPreferenceWrite={},latestIntent=0,preferenceRevision=0,intentPreferenceRevision=0;
  // Only failed startup/control operations retain this temporary wake lease.
  // Native pulses drive the deadline while the main WebView is hidden; the
  // one-shot browser timeout is a fallback, never a healthy polling loop.
  const retryDelays=[1000,3000] as const,maxAttempts=3;
  let retryTimer:number|null=null,retryAt=0,retryLease:(()=>void)|null=null,retrySerial=0;
  let settingsPending=false,settingsAttempts=0,restoreAttempts=0;
  let settingsPowerRevision=0,settingsReadRevision:number|null=null;
  let confirmedSettingsReadRevision:number|null=null;
  let queuedSettingsConfirmation:number|null=null;
  let settingsCommittedScope=0,finalSettingsReadContinued=false;
  let consumedSettingsConfirmation:number|null=null;
  let wakeSettingsConfirmationAvailable=false;
  let requestRevision=0,lastApplyOk=false,powerHeld=true,powerGeneration=-1,committedPowerGeneration=-1;
  let powerNotificationSequence:number|undefined,powerSuspendSerial:number|undefined,committedSuspendSerial:number|undefined;
  let powerAdmissionRevision:number|undefined;
  let availabilityScope=new AbortController();
  let readyTask:Promise<void>|null=null,preferenceDraft:MonitorOutputPreferences|null=null;
  let diagnosticRows=0,visibilityLease:(()=>void)|null=null;
  // This preference owns only a passive native window, never the HUD sampler.
  let gamepadStatusEnabled=false,gamepadStatusLocked=false,gamepadStatusRevision=0;
  let gamepadStatusPosition:MonitorOutputPreferences['gamepadStatusPosition'];
  let gamepadStatusScale=100;
  let gamepadStatusAppearance:MonitorOutputPreferences['gamepadStatusAppearance']='follow';
  let gamepadStatusRequestKey='';
  function gamepadStatusPermit(){
    const snapshot=getSharedPowerLifecycle(),powerScope=sharedPowerWriteScope(snapshot);
    const powerPublicationRevision=snapshot?.publicationRevision;
    return !powerHeld&&!snapshot?.scopeReadbackPending&&powerScope&&powerPublicationRevision!==undefined&&
      Number.isSafeInteger(powerPublicationRevision)&&powerPublicationRevision>0
      ? {powerScope,powerPublicationRevision,key:sharedPowerOperationKey(snapshot)} : null;
  }
  function reconcileGamepadStatus(){
    if(ended||!gamepadStatusEnabled)return;
    const permit=gamepadStatusPermit();if(!permit)return;
    const {key,powerScope,powerPublicationRevision}=permit;
    const requestKey=`${key}:${gamepadStatusLocked}:${gamepadStatusRevision}:${gamepadStatusScale}:${gamepadStatusAppearance}`;
    if(requestKey===gamepadStatusRequestKey)return;
    gamepadStatusRequestKey=requestKey;
    const notifyFailure=(stage:string)=>{
      if(gamepadStatusRequestKey!==requestKey)return;
      gamepadStatusRequestKey='';note(stage);
    };
    void invoke<boolean>('monitor.gamepadStatus.set',{enabled:true,locked:gamepadStatusLocked,scale:gamepadStatusScale,appearance:gamepadStatusAppearance,
      ...(gamepadStatusPosition?{position:gamepadStatusPosition}:{}),powerScope,powerPublicationRevision})
      .then(ok=>{if(!ok)notifyFailure('gamepad-status-rejected');},()=>notifyFailure('gamepad-status-unavailable'));
  }
  function syncGamepadStatus(prefs?:MonitorOutputPreferences){
    const wasEnabled=gamepadStatusEnabled;
    gamepadStatusEnabled=prefs?.gamepadStatusEnabled===true;gamepadStatusLocked=prefs?.ymcc.dragLocked===true;
    gamepadStatusPosition=prefs?.gamepadStatusPosition;gamepadStatusRevision=gamepadStatusPosition?.revision??0;
    gamepadStatusScale=prefs?.gamepadStatusScale??100;gamepadStatusAppearance=prefs?.gamepadStatusAppearance??'follow';
    if(gamepadStatusEnabled){reconcileGamepadStatus();return;}
    gamepadStatusRequestKey='';
    if(wasEnabled)void invoke<boolean>('monitor.gamepadStatus.set',{enabled:false}).catch(()=>note('gamepad-status-unavailable'));
  }
  const offGamepadPlacement=on<{priorRevision:number;revision:number;powerScope?:unknown;powerPublicationRevision?:unknown}>('monitor.gamepadStatus.placement',event=>{
    if(ended||!gamepadStatusEnabled||!event||!Number.isSafeInteger(event.revision)||event.revision<=0)return;
    const scope=settingsPowerRevision,nativeScope=event.powerScope;
    const currentPermit=()=>{
      if(ended||scope!==settingsPowerRevision||!gamepadStatusEnabled||gamepadStatusLocked)return null;
      const permit=gamepadStatusPermit();
      return permit&&permit.powerPublicationRevision===event.powerPublicationRevision&&Array.isArray(nativeScope)&&
        nativeScope.length===permit.powerScope.length&&permit.powerScope.every((value,i)=>nativeScope[i]===value)?permit:null;
    };
    const initial=currentPermit();if(!initial)return;
    void saveMonitorGamepadStatusPlacement(event,event.priorRevision,()=>!!currentPermit(),
      {powerScope:initial.powerScope,powerPublicationRevision:initial.powerPublicationRevision}).catch(()=>{
      note('gamepad-placement-rejected');
      const permit=currentPermit();if(!permit)return;
      // Never ask a new power publication to roll back an old drag.
      void invoke<boolean>('monitor.gamepadStatus.set',{enabled:true,locked:gamepadStatusLocked,
        position:gamepadStatusPosition,rejectedRevision:event.revision,
        powerScope:permit.powerScope,powerPublicationRevision:permit.powerPublicationRevision}).catch(()=>{});
    });
  });
  function note(stage:string,phase=''){
    if(ended||diagnosticRows>=32)return;++diagnosticRows;
    void invoke('diagnostics.frontendTrace',{where:'monitor-hud-startup',message:JSON.stringify({stage,phase,
      settingsAttempts,restoreAttempts,settingsPending,powerHeld,powerGeneration,
      enabled:activePreferences?.enabled??null,output:activePreferences?.output??null})},{timeoutMs:1000}).catch(()=>{});
  }
  const clock=createHudClock({nonce:()=>crypto.randomUUID(),now:Date.now,
    publicationRevision:()=>getSharedPowerLifecycle()?.publicationRevision,
    invoke:(command,args,signal)=>invoke(command,args,signal?{signal}:undefined),
    setTimer:(fn,ms)=>window.setTimeout(fn,ms),clearTimer:id=>window.clearTimeout(id as number),
    pulse(snapshot){if(!ended&&source.users()>0)acceptPublishedMonitorSnapshot(snapshot);relay.advance();desktop.advance();advanceRecovery();},
    failed(reason){
      const supervisionOnly=!!visibilityLease&&!desktop.inspect().owned&&!desktop.inspect().opening&&!restoring;
      releaseVisibilityLease();relay.clockUnavailable(reason);desktop.clockUnavailable(reason);
      // A terminal receipt may arrive while no sample/window owner exists.
      // Reuse bounded control retries; never immediately reacquire in a failure loop.
      if(supervisionOnly){if(restoreAttempts<maxAttempts)++restoreAttempts;lastAttemptKey='';scheduleRetry();}
    },
  });
  const source=createHudSampleSource({cpuName:()=>cpuName,canReuseSnapshot:isOwnedMonitorDisplaySnapshot,subscribeGameLogo:subscribeMonitorGameLogo,subscribeSnapshot:subscribeMonitorHudSnapshot,subscribeTdp:subscribeMonitorTdpState,
    readOnce:readMonitorSnapshot,acquire(need){
      const releaseClock=clock.acquire();let release:()=>void;
      try{release=acquireMonitorDemand('ymcc-product-hud',need);}catch(error){releaseClock();throw error;}
      if(!cpuNameRequested){
        cpuNameRequested=true;
        void readMonitorCpuName().then(value=>{if(!ended)cpuName=value;});
      }
      return()=>{release();releaseClock();};
    },now:Date.now});
  source.setClockEnabled(false);
  const relay=createSteamHudRelay({externalClock:true,acquireClock:clock.acquire,now:Date.now,session:()=>crypto.randomUUID(),sample:source.sample,acquire:source.acquire,
    reply:(connection,message,current)=>invoke<boolean>('deckySidebar.mirrorReply',{connection,message,...(current?.bootContext?{origin:'boot-mode',bootContext:structuredClone(current.bootContext)}:{})},{timeoutMs:3000}),
    setTimer:(fn,ms)=>window.setTimeout(fn,ms),clearTimer:id=>window.clearTimeout(id as number),statusChanged:()=>invalidate()});
  const desktop=createDesktopHudOwner({externalClock:true,acquireClock:clock.acquire,visibilityTerminal:()=>releaseVisibilityLease(),availabilityRecovered:()=>{restoreAttempts=0;lastAttemptKey='';cancelRetry();note('native-ready-again');invalidate();},visibilityProblem:(reason,repairs)=>note('visibility-repair',reason+':'+repairs),visibilityAllowed:()=>ready&&!ended&&!powerHeld&&!applying&&activePreferences?.enabled===true&&activePreferences.output==='ymcc',scope:'global',target:()=>null,policyGame:getPolicyGame,nonce:()=>crypto.randomUUID(),now:Date.now,
    sample:source.sample,acquire:source.acquire,invoke:(cmd,args,signal)=>invoke(cmd,args as Record<string,unknown>,signal?{signal}:undefined),
    observe(listener){const stops=['desktopHud.ready','desktopHud.painted','desktopHud.prepared','desktopHud.visibility','desktopHud.closed','desktopHud.unavailable','desktopHud.expired','desktopHud.placement','desktopHud.template'].map(name=>on<DesktopHudEvent>(name,event=>{if(name==='desktopHud.closed')++desktopCloseSerial;listener(name,event);}));return()=>{for(const stop of stops)stop();};},
    placementChanged:(value,prior,admit)=>{
      const at=applyRevision;
      return saveMonitorHudPlacement(value,prior,saved=>
        at===applyRevision&&!ended&&!powerHeld&&!applying&&router.active()==='desktop'&&admit(saved));
    },
    templateChanged:(template,revision,admit)=>{
      const at=applyRevision;
      return saveMonitorHudTemplate(template,revision,saved=>
        at===applyRevision&&!ended&&!powerHeld&&!applying&&router.active()==='desktop'&&admit(saved));
    },
    setTimer:(fn,ms)=>window.setTimeout(fn,ms),clearTimer:id=>window.clearTimeout(id as number),changed:()=>invalidate()});
  const router=createHudCarrierRouter({available:relay.available,visible:relay.visible,state:relay.state,setVisible:relay.setVisible,bindingKey:relay.bindingKey},desktop,'desktop-global');
  const wantsHud=()=>activePreferences?.enabled===true&&activePreferences.output==='ymcc';
  function releaseVisibilityLease(){const release=visibilityLease;visibilityLease=null;release?.();}
  function syncVisibilityLease(){
    const expected=ready&&!ended&&!powerHeld&&wantsHud()&&!desktop.inspect().recoveryBlocked;
    desktop.setVisibilityExpected(expected);
    if(!expected){releaseVisibilityLease();return;}
    // A control-only lease of the EXISTING native pulse survives missing
    // windows/sample owners. It acquires no sensor demand and no JS timer.
    if(!visibilityLease){try{visibilityLease=clock.acquire();}catch{note('visibility-clock-unavailable');}}
  }
  function cancelRetry(keepDeadline=false){
    queuedSettingsConfirmation=null;
    ++retrySerial;if(retryTimer!==null)window.clearTimeout(retryTimer);retryTimer=null;
    if(!keepDeadline)retryAt=0;
    const release=retryLease;retryLease=null;release?.();
  }
  function scheduleRetry(){
    const attempts=settingsPending?settingsAttempts:restoreAttempts;
    if(ended||!ready||powerHeld||retryTimer!==null||(!settingsPending&&!wantsHud()))return;
    if(attempts>=maxAttempts){
      note('recovery-stopped');
      if(settingsPending&&settingsReadRevision===null&&!finalSettingsReadContinued&&wakeSettingsConfirmationAvailable){
        wakeSettingsConfirmationAvailable=false;
        requestSharedPowerLifecycleReconcile('monitor-hud-wake-settings-failed');
      }
      return;
    }
    if(desktop.inspect().recoveryBlocked){note('recovery-stopped');return;}
    const now=Date.now();
    if(!retryAt)retryAt=now+retryDelays[Math.max(0,attempts-1)];
    if(retryAt<=now){advanceRecovery();return;}
    const serial=++retrySerial,delay=retryAt-now;
    try{retryLease=clock.acquire();}catch{/* The bounded one-shot still retires failed clock generations. */}
    retryTimer=window.setTimeout(()=>{if(serial===retrySerial)advanceRecovery();},delay);
    note('retry-scheduled');
  }
  function advanceRecovery(){
    if(ended||powerHeld||!retryAt||Date.now()<retryAt)return;
    const confirmed=queuedSettingsConfirmation===settingsPowerRevision;
    cancelRetry();
    if(settingsPending)void loadStartupPreferences(confirmed);else invalidate();
  }
  function configureSource(prefs:MonitorOutputPreferences){
    if(prefs.output==='ymcc')source.setDemand(hudNativeDemand(prefs.ymcc.fields));
    source.setClockEnabled(prefs.output==='ymcc'&&prefs.enabled&&prefs.ymcc.fields.clock===true);
    source.setGameLogoEnabled(prefs.output==='ymcc'&&prefs.enabled&&prefs.ymcc.underlay==='game-logo');
    clock.setFrameTime(prefs.output==='ymcc'&&prefs.enabled&&prefs.ymcc.fields.frametimeGraph===true);
  }
  function continueFinalSettingsRead(confirmed=false){
    if(ended||!settingsPending||settingsAttempts!==maxAttempts||finalSettingsReadContinued&&!confirmed)return false;
    if(confirmed){
      if(consumedSettingsConfirmation===settingsPowerRevision)return false;
      consumedSettingsConfirmation=settingsPowerRevision;
    }
    finalSettingsReadContinued=true;--settingsAttempts;return true;
  }
  async function loadStartupPreferences(confirmed=false){
    if(ended||settingsReadRevision!==null||(powerHeld&&powerGeneration!==-1))return;
    const powerAt=settingsReadRevision=settingsPowerRevision;
    if(confirmed&&settingsAttempts===maxAttempts-1)confirmedSettingsReadRevision=powerAt;
    const committedAt=settingsCommittedScope;
    const preferenceAt=preferenceRevision,intentAt=latestIntent;
    try{
      ++settingsAttempts;const prefs=await readMonitorOutputPreferences(() =>
        readSettingsSection<UnifiedSettings['rtss']>('rtss',{retryTransientRead:true}));
      if(ended||powerAt!==settingsPowerRevision)return;
      // An already-published intent owns startup, even if its apply was waiting
      // for this host. A later ordinary save supplies the current startup bank.
      if(latestIntent===intentAt&&intentAt===0)activePreferences=preferenceAt===preferenceRevision?prefs:preferenceDraft??prefs;
      settingsPending=false;settingsAttempts=0;
    }catch{
      if(ended||powerAt!==settingsPowerRevision)return;
      if(latestIntent===0&&preferenceRevision===preferenceAt){settingsPending=true;note('settings-read-failed');}
      else{if(latestIntent===0&&preferenceDraft)activePreferences=preferenceDraft;settingsPending=false;}
    }finally{
      settingsReadRevision=null;
      const confirmed=confirmedSettingsReadRevision===powerAt;
      confirmedSettingsReadRevision=null;
      if(!ended){
        // A superseded last read settled without applying any HUD settings.
        if(committedAt===settingsCommittedScope&&
          (powerAt!==settingsPowerRevision||confirmed&&!powerHeld))continueFinalSettingsRead(confirmed&&!powerHeld&&powerAt===settingsPowerRevision);
        if(activePreferences){configureSource(activePreferences);noticeHost.ready(activePreferences);syncGamepadStatus(activePreferences);}
        const first=!ready;ready=true;if(first)relay.preferencesReady();note('preferences-loaded');
        // The repository may share or repair the document. Revalidate only
        // after that read settles; only a new Ready boundary resets attempts.
        if(settingsPending){
          if(!powerHeld&&settingsAttempts===0)await loadStartupPreferences();
          else scheduleRetry();
        }else invalidate();
      }
    }
  }
  async function refreshAvailability(){
    if(!ready||ended||powerHeld)return;
    const at=++availabilityVersion,scope=availabilityScope.signal;
    const available=await router.available(undefined,scope);
    if(at===availabilityVersion&&!ended&&!scope.aborted){syncVisibilityLease();publishMonitorHudAvailability(available);}
  }
  function invalidate(){
    ++version;syncVisibilityLease();if(!ready||ended)return;void refreshAvailability();
    if(queued)return;queued=true;queueMicrotask(()=>{queued=false;void reconcile();});
  }
  const contextKey=(route:string|null)=>route+'|'+(route==='steam'?JSON.stringify(relay.inspect().status?.game??null):'')+'|'+desktopCloseSerial+'|'+(route==='desktop'?desktop.inspect().retirementRevision:0);
  async function reconcile(){
    if(!ready||ended||powerHeld||settingsPending||restoring||applying||retryAt||!wantsHud()||restoreAttempts>=maxAttempts||desktop.inspect().recoveryBlocked)return;
    const revision=applyRevision,startedVersion=version,scope=availabilityScope.signal;
    const route=await router.kind(activePreferences!,scope);
    // Recheck intent after native IO. Same-output appearance drafts stay live,
    // but an explicit switch/OFF or a newer event invalidates this recovery.
    if(!ready||ended||powerHeld||scope.aborted||restoring||applying||!wantsHud()||revision!==applyRevision||startedVersion!==version)return;
    if(!route){++restoreAttempts;note('carrier-unavailable');scheduleRetry();return;}
    const desired=activePreferences!;
    const key=contextKey(route); // Default desktop never needs a game identity.
    if(key===lastAttemptKey||desktop.inspect().opening)return;
    restoring=true;++restoreAttempts;const at=version,requestAt=requestRevision;
    const current=()=>!ended&&!powerHeld&&requestAt===requestRevision&&wantsHud();
    try{
      const result=await monitorOutputCoordinator.apply(desired,captureBootPreferenceWrite(recoveryWrite),current);
      if(current()){
        if(result.ok){restoreAttempts=0;cancelRetry();note('restored');}
        else{note('apply-failed',result.phase);scheduleRetry();}
      }
    }catch(error){
      if(current()){
        if(error instanceof Error&&(error.message==='BOOT_PREFERENCE_REQUEST_EXPIRED'||error.message==='MONITOR_OUTPUT_REQUEST_EXPIRED')){lastAttemptKey=key;cancelRetry();note('request-expired');}
        else{note('apply-rejected');scheduleRetry();}
      }
    }finally{restoring=false;if(at!==version||requestAt!==requestRevision)invalidate();}
  }
  let steamPresence:boolean|null|undefined;
  const offSteamPresence=on<{steamKnown:boolean;steamRunning:boolean}>('deckySidebar.updated',state=>{
    const next=state.steamKnown===true?state.steamRunning:null;
    if(next===steamPresence)return;steamPresence=next;relay.noteSteamPresence(next);
  });
  const offClock=on<{nonce:string;snapshot:unknown;expired?:boolean}>('monitor.hudPulse',event=>clock.accept(event));
  const offExtension=registerDeckyMirrorExtension({prefix:'hud.',connected:peer=>relay.connected(peer),request:event=>relay.request(event)});
  const offAdapter=registerYmccHudOutputAdapter({global:true,globalFor:async prefs=>await router.kind(prefs)==='desktop',async available(prefs){return ready&&await router.available(prefs??activePreferences??undefined);},async visible(){return router.visible();},async state(){return router.active()==='desktop'&&desktop.waiting()?'armed':router.state();},setVisible:async(show,prefs,current)=>{if(current&&!await current())throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');if(show)source.setDemand(hudNativeDemand(prefs.ymcc.fields));return router.setVisible(show,prefs,current);}});
  const offPreferences=onMonitorOutputPreferencesChanged((prefs,write)=>{
    ++preferenceRevision;++requestRevision;preferenceDraft=normalizeMonitorOutput(prefs);recoveryWrite=captureBootPreferenceWrite(write??{});
    noticeHost.update(prefs);syncGamepadStatus(prefs);
    if(prefs.output==='ymcc')source.setDemand(hudNativeDemand(prefs.ymcc.fields));
    source.setClockEnabled(prefs.output==='ymcc' && prefs.enabled && prefs.ymcc.fields.clock === true);
    source.setGameLogoEnabled(prefs.output==='ymcc' && prefs.enabled && prefs.ymcc.underlay==='game-logo');
    clock.setFrameTime(prefs.output==='ymcc' && prefs.enabled && prefs.ymcc.fields.frametimeGraph === true);
    relay.updateAppearance(prefs);desktop.updateAppearance(prefs);
    // Retire obsolete custom recovery while the existing save/apply queue runs.
    // Saving the new target alone still does not start or migrate any output.
    if(!prefs.enabled||prefs.output!=='ymcc'){
      activePreferences=normalizeMonitorOutput(prefs);settingsPending=false;cancelRetry();syncVisibilityLease();
    }else if(activePreferences?.output==='ymcc'){
      const next=normalizeMonitorOutput(prefs);
      activePreferences={...activePreferences,gamepadStatusEnabled:next.gamepadStatusEnabled,
        gamepadStatusPosition:next.gamepadStatusPosition,gamepadStatusScale:next.gamepadStatusScale,
        gamepadStatusAppearance:next.gamepadStatusAppearance,ymcc:next.ymcc,ymccTemplate:next.ymccTemplate,
        ymccTemplateRevision:next.ymccTemplateRevision,ymccTemplates:next.ymccTemplates};
    }
  });
  const offApplying=onMonitorOutputApplying((value,intent)=>{
    if(intent){
      if(!intent.recovery){++requestRevision;restoreAttempts=0;lastAttemptKey='';cancelRetry();router.resetSteamFallback();}
      activePreferences=normalizeMonitorOutput(intent.preferences);latestIntent=intent.id;recoveryWrite=captureBootPreferenceWrite(intent.write);intentPreferenceRevision=preferenceRevision;lastApplyOk=false;settingsPending=false;
    }
    applying=value;++applyRevision;
    if(value||!ready||ended)return;
    if(!lastApplyOk&&restoreAttempts>0)scheduleRetry();
    invalidate();
  });
  const offApplied=onMonitorOutputApplied((prefs,result,intent)=>{
    if(intent&&(intent.id!==latestIntent||intentPreferenceRevision!==preferenceRevision))return;
    if(intent)recoveryWrite=captureBootPreferenceWrite(intent.write);
    // Keep the requested output/OFF intent even when its application fails,
    // so a later event cannot revive the previously selected custom HUD.
    activePreferences=normalizeMonitorOutput(prefs);
    lastApplyOk=result.ok;
    if(result.ok){
      configureSource(activePreferences);restoreAttempts=0;cancelRetry();
      // The completed transaction already selected and confirmed a carrier.
      // A later status read must not hold or reassign that completion.
      const route=router.active();
      const confirmed=route==='desktop'?desktop.inspect().owned?.prepared:route==='steam'&&relay.state()==='shown';
      lastAttemptKey=result.applied==='ymcc'&&confirmed?contextKey(route):'';
    }
  });
  const offPower=onSharedPowerLifecycle(snapshot=>{
    const held=!isSharedPowerLifecycleAdmitted(snapshot),newGeneration=snapshot.generation!==powerGeneration;
    const suspendChanged=snapshot.suspendSerial!==powerSuspendSerial;
    const admissionRevision=snapshot.admissionRevision??0;
    const admissionRevoked=powerAdmissionRevision!==undefined&&admissionRevision!==powerAdmissionRevision;
    const scopeChanged=snapshot.observedNotificationSequence!==powerNotificationSequence||suspendChanged||admissionRevision!==powerAdmissionRevision;
    if(ended||held===powerHeld&&!newGeneration&&!scopeChanged)return;
    const readyAfterBoundary=!held&&(powerHeld||newGeneration||suspendChanged||admissionRevoked);
    const newCommittedGeneration=snapshot.generation!==committedPowerGeneration;
    const newCommittedBoundary=!held&&(newCommittedGeneration||(snapshot.suspendSerial!==undefined&&
      committedSuspendSerial!==undefined&&snapshot.suspendSerial>committedSuspendSerial));
    const retainedReadyAdvance=!held&&!powerHeld&&!newCommittedBoundary&&scopeChanged;
    if(held||(powerGeneration!==-1&&(newGeneration||scopeChanged)))++settingsPowerRevision;
    ++requestRevision;powerHeld=held;powerGeneration=snapshot.generation;
    powerNotificationSequence=snapshot.observedNotificationSequence;powerSuspendSerial=snapshot.suspendSerial;
    powerAdmissionRevision=admissionRevision;
    const retired=availabilityScope,scope=availabilityScope=new AbortController();
    retired.abort();
    // An abort listener can synchronously deliver a newer power observation.
    if(ended||availabilityScope!==scope)return;
    // Release the timer and its lease on hold. The same committed boundary
    // resumes the original deadline; only a new boundary can reset it.
    if(held)cancelRetry(true);
    else if(newCommittedBoundary)cancelRetry();
    const pulseScope=held?null:sharedPowerWriteScope(snapshot);
    clock.setPower(pulseScope,pulseScope?sharedPowerOperationKey(snapshot)??null:null);
    syncVisibilityLease();
    desktop.reconcileVisibilityAfterPowerChange(readyAfterBoundary,held);
    if(held)gamepadStatusRequestKey='';
    if(!held){
      reconcileGamepadStatus();
      committedPowerGeneration=snapshot.generation;
      if(newCommittedGeneration||snapshot.suspendSerial!==undefined)committedSuspendSerial=snapshot.suspendSerial;
      if(newCommittedBoundary){
        wakeSettingsConfirmationAvailable=settingsCommittedScope>0;
        ++settingsCommittedScope;finalSettingsReadContinued=false;
        router.resetSteamFallback();
        restoreAttempts=0;
        if(settingsPending)settingsAttempts=settingsReadRevision===settingsPowerRevision?1:0;
      }
      if(retryAt)scheduleRetry();
      else if(settingsPending){
        if(!retainedReadyAdvance&&settingsAttempts<maxAttempts)void loadStartupPreferences();
      }else invalidate();
    }
  },{observeNotificationSequence:true,observeSuspendSerial:true,onReadyRecheck:()=>{
    reconcileGamepadStatus();
    if(ended||powerHeld||!settingsPending||consumedSettingsConfirmation===settingsPowerRevision)return;
    if(settingsReadRevision===null&&retryAt&&settingsAttempts===maxAttempts-1){
      queuedSettingsConfirmation=settingsPowerRevision;return;
    }
    if(settingsAttempts!==maxAttempts)return;
    // Only the shared owner's fresh same-scope read can retain a continuation.
    // A settings repository read already in flight keeps its original slot.
    if(settingsReadRevision!==null){
      if(settingsReadRevision===settingsPowerRevision)confirmedSettingsReadRevision=settingsReadRevision;
    }else if(continueFinalSettingsRead(true))scheduleRetry();
  }});
  return {
    async ready(){
      if(ended)return;
      if(!readyTask){if(!activePreferences&&latestIntent===0)settingsPending=true;readyTask=loadStartupPreferences();}
      await readyTask;
    },
    stop(){if(ended)return;ended=true;++requestRevision;availabilityScope.abort();cancelRetry();syncVisibilityLease();offPower();offGamepadPlacement();syncGamepadStatus();noticeHost.stop();ready=false;publishMonitorHudAvailability(false);offApplied();offApplying();offPreferences();offExtension();offSteamPresence();
      relay.dispose();void desktop.dispose().finally(()=>{offClock();clock.dispose();});offAdapter();},
    inspect:()=>({steam:relay.inspect(),desktop:desktop.inspect(),carrier:router.active(),sampleUsers:source.users(),clock:clock.inspect(),restoring,
      recovery:{settingsPending,settingsAttempts,restoreAttempts,retryAt,powerHeld,powerGeneration,visibilityLease:!!visibilityLease}}),
  };
}
