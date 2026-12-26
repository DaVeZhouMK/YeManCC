import {captureBootPreferenceWrite,type BootPreferenceWrite} from './bootModeGlobalPreferences';
import { subscribeMonitorCpuName } from './monitorHardwareMetadata';
import { createCpuAlerts } from './monitorCpuAlerts';
import { startMonitorNoticeHost } from './monitorNoticeHost';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, onSharedPowerLifecycle, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, requestSharedPowerLifecycleReadyConfirmation, requestSharedPowerLifecycleReconcile, sharedPowerWriteScope, sharedPowerOperationKey } from './powerLifecycleState';
import { monitorHudAdmissionArgs } from './monitorOutputCoordinator';
import { subscribeMonitorGameLogo } from './monitorGameLogo';
// One sample source, ONE YMCC output adapter, two native/H5 carrier ports.
import { IpcPostError, invoke, on } from './ipc';
import { getPolicyGame, isPolicyGameCurrent } from './gamePolicyTarget';
import { registerDeckyMirrorExtension } from './deckyMirrorExtensions';
import { createSteamHudRelay } from './steamHudRelay';
import { createDesktopHudOwner, type DesktopHudEvent } from './desktopHudOwner';
import { createHudCarrierRouter } from './monitorHudCarrierRouter';
import { createHudSampleSource } from './monitorHudSampleSource';
import { createHudClock } from './monitorHudClock';
import { acquireMonitorDemand, readMonitorSnapshot, subscribeMonitorHudSnapshot, subscribeMonitorTdpState, acceptPublishedMonitorSnapshot, isOwnedMonitorDisplaySnapshot } from './monitorData';
import { hudLayoutFields, hudNativeDemand, normalizeMonitorAlerts, normalizeMonitorOutput, type MonitorOutputPreferences } from './monitorHudModel';
import { readPersistedMonitorOutput, readSettingsSection, type UnifiedSettings } from './settingsRepository';
import { monitorOutputCoordinator, publishMonitorHudAvailability, onMonitorOutputPreferencesChanged, onMonitorOutputApplied,
  MonitorOutputPublicationUnconfirmed, readMonitorOutputPreferences, saveMonitorGamepadStatusPlacement, saveMonitorHudPlacement, saveMonitorHudTemplate, onMonitorOutputApplying, registerYmccHudOutputAdapter } from './monitorOutput';
let gamepadPlacementOwnerSerial=0;

export function startMonitorHudHost() {
  const noticeHost=startMonitorNoticeHost();
  const alerts=createCpuAlerts(alert=>noticeHost.cpuAlert(alert));
  let releaseAlerts:(()=>void)|undefined;
  function syncCpuAlerts(prefs?:MonitorOutputPreferences) {
    if (!prefs || !alerts.configure(prefs)) {
      releaseAlerts?.(); releaseAlerts=undefined;
    } else if (!releaseAlerts) {
      // Keep the shared publication clock alive even when the visual HUD is hidden.
      const releaseClock=clock.acquire();
      const release=acquireMonitorDemand('ymcc-cpu-alerts',{top:true,fileSystem:false});
      const unsubscribe=subscribeMonitorHudSnapshot(snapshot=>alerts.sample(snapshot));
      releaseAlerts=()=>{unsubscribe();release();releaseClock();};
    }
  }
  let cpuName='';
  let ready=false,ended=false,restoring=false,queued=false,version=0,availabilityVersion=0,lastAttemptKey='';
  let activePreferences:MonitorOutputPreferences|null=null;
  let applying=false,applyRevision=0;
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
  let gameWakeRevision:number|undefined;
  let withdrawnGameWakeRevision=0;
  let deferredGameWakeRevision:number|undefined;
  let gameWakeRestoreBoundary=-1;
  let gameWakeRestoreAvailable=false;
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
  const gamepadStatusTimeoutMs=5000;
  let gamepadStatusRequest:{key:string;publication:number;placementOwner?:number;notApplied:boolean;transport:AbortController}|null=null;
  function retireGamepadStatusRequest(){
    const retired=gamepadStatusRequest;
    gamepadStatusRequest=null;
    retired?.transport.abort();
  }
  let placementWrites=0,placementVersion=0;
  let placementReadback:{attempt?:string;rollback?:{revision:number;version:number;scope:number;key:string|undefined;publication:number;owner?:number}}|null=null;
  function hudPowerPermit(){
    const snapshot=getSharedPowerLifecycle(),powerScope=sharedPowerWriteScope(snapshot);
    const powerPublicationRevision=snapshot?.publicationRevision;
    return !powerHeld&&!snapshot?.scopeReadbackPending&&powerScope&&powerPublicationRevision!==undefined&&
      Number.isSafeInteger(powerPublicationRevision)&&powerPublicationRevision>0
      ? {powerScope,powerPublicationRevision,key:sharedPowerOperationKey(snapshot),reused:snapshot?.publicationAdmissionReused===true} : null;
  }
  type DesktopGesturePermit=Pick<NonNullable<ReturnType<typeof hudPowerPermit>>,'key'|'powerPublicationRevision'>;
  function desktopGestureCurrent(permit:DesktopGesturePermit){
    const live=hudPowerPermit();
    return live?.key===permit.key&&live?.powerPublicationRevision===permit.powerPublicationRevision;
  }
  let desktopReadback: { attempt?: string } | null = null;
  // Keep the output-wide visibility and its active appearance together across
  // edits and wake readback, without switching the active output or enabling it.
  function withHudAppearance(current:MonitorOutputPreferences,saved:MonitorOutputPreferences):MonitorOutputPreferences {
    return {...current,ymccVisibility:saved.ymccVisibility,ymcc:saved.ymcc,ymccTemplates:saved.ymccTemplates,
      ymccTemplate:saved.ymccTemplate,ymccTemplateRevision:saved.ymccTemplateRevision,ymccTemplateResets:saved.ymccTemplateResets};
  }
  function reconcileDesktopGestures(){
    const debt=desktopReadback,permit=hudPowerPermit();
    if (!debt || !permit || ended || applying || router.active() !== 'desktop') return;
    const attempt = `${permit.key}:${permit.powerPublicationRevision}`;
    if (debt.attempt === attempt) return;
    const preferencesAt=preferenceRevision,applyAt=applyRevision,carrierAt=desktop.retirementRevision;
    const current=()=>!ended&&desktopReadback===debt&&debt.attempt===attempt&&desktopGestureCurrent(permit)&&
      preferencesAt===preferenceRevision&&applyAt===applyRevision&&carrierAt===desktop.retirementRevision&&
      !applying&&router.active()==='desktop';
    debt.attempt = attempt;
    // Read the current persisted bank; never give the retired gesture a new permit.
    void readPersistedMonitorOutput({ ...permit, check: () => { if (!current()) throw Error('MONITOR_DESKTOP_READBACK_RETIRED'); } }).then(async output=>{
      if (!await confirmSharedPowerPublication({ wire: permit, current }) || !current()) return;
      desktopReadback=null;
      const saved=normalizeMonitorOutput(output);
      if(!saved.enabled||saved.output!=='ymcc'||!activePreferences?.enabled||activePreferences.output!=='ymcc')return;
      const next=activePreferences=withHudAppearance(activePreferences,saved);
      configureSource(next);desktop.updateAppearance(next);relay.updateAppearance(next);
    }).catch(()=>{}).finally(reconcileDesktopGestures);
  }
  function retireDesktopGesture(power?:{check:()=>void}){
    if(ended||!power)return;
    try{power.check();return;}catch{/* The current publication owns the readback. */}
    desktopReadback={};reconcileDesktopGestures();
  }
  function reconcileGamepadStatus(){
    if(ended||!gamepadStatusEnabled)return;
    const permit=hudPowerPermit();if(!permit)return;
    const {key,powerScope,powerPublicationRevision}=permit;
    const requestKey=`${key}:${gamepadStatusLocked}:${gamepadStatusRevision}:${gamepadStatusScale}:${gamepadStatusAppearance}`;
    const previous=gamepadStatusRequest;
    if(previous?.key===requestKey&&(!previous.notApplied||powerPublicationRevision<=previous.publication))return;
    const placementOwner=permit.reused?++gamepadPlacementOwnerSerial:undefined;
    const request:NonNullable<typeof gamepadStatusRequest>={key:requestKey,publication:powerPublicationRevision,placementOwner,notApplied:false,transport:new AbortController()};
    gamepadStatusRequest=request;
    previous?.transport.abort();
    const notifyFailure=(stage:string,notApplied=false)=>{
      if(gamepadStatusRequest!==request)return;
      request.notApplied=notApplied;note(stage);
      // A known non-commit may use a newer admitted publication. The request guard rejects the same publication.
      if(notApplied)reconcileGamepadStatus();
    };
    void invoke<boolean>('monitor.gamepadStatus.set',{enabled:true,locked:gamepadStatusLocked,scale:gamepadStatusScale,appearance:gamepadStatusAppearance,
      ...(gamepadStatusPosition?{position:gamepadStatusPosition}:{}),...(placementOwner===undefined?{}:{placementOwner}),powerScope,powerPublicationRevision},
      {timeoutMs:gamepadStatusTimeoutMs,signal:request.transport.signal})
      .then(ok => {
        if (ok || gamepadStatusRequest !== request) return;
        notifyFailure('gamepad-status-rejected', ok === false);
        const live = hudPowerPermit();
        // The rejection can reach the renderer before the power notification.
        if (ok === false && gamepadStatusRequest === request && live?.key === key &&
            live?.powerPublicationRevision === powerPublicationRevision) {
          requestSharedPowerLifecycleReconcile('gamepad-status-configure-refused');
        }
      },
        error=>notifyFailure('gamepad-status-unavailable',error instanceof IpcPostError));
  }
  function syncGamepadStatus(prefs?:MonitorOutputPreferences){
    const wasEnabled=gamepadStatusEnabled;
    gamepadStatusEnabled=prefs?.gamepadStatusEnabled===true;gamepadStatusLocked=prefs?.ymcc.dragLocked===true;
    const next=prefs?.gamepadStatusPosition;
    if(!sameGamepadPosition(next))++placementVersion;
    gamepadStatusPosition=next;gamepadStatusRevision=next?.revision??0;
    gamepadStatusScale=prefs?.gamepadStatusScale??100;gamepadStatusAppearance=prefs?.gamepadStatusAppearance??'follow';
    if(gamepadStatusEnabled){reconcileGamepadStatus();return;}
    placementReadback=null;
    retireGamepadStatusRequest();
    if(wasEnabled)void invoke<boolean>('monitor.gamepadStatus.set',{enabled:false},{timeoutMs:gamepadStatusTimeoutMs}).catch(()=>note('gamepad-status-unavailable'));
  }
  function sameGamepadPosition(position:typeof gamepadStatusPosition){
    return position?.revision===gamepadStatusPosition?.revision&&
      position?.x===gamepadStatusPosition?.x&&position?.y===gamepadStatusPosition?.y;
  }
  function reconcileGamepadPlacement(){
    const debt=placementReadback,permit=hudPowerPermit();
    if(ended||!gamepadStatusEnabled||!debt||placementWrites||!permit)return;
    const scope=settingsPowerRevision,version=placementVersion;
    const attempt=`${scope}:${permit.key}:${permit.powerPublicationRevision}:${version}`;
    if(debt.attempt===attempt)return;
    // One read per owner. A newer Ready can reconcile while an old IO is still settling.
    debt.attempt=attempt;
    const current=()=>{
      const live=hudPowerPermit();
      return !ended&&gamepadStatusEnabled&&placementReadback===debt&&debt.attempt===attempt&&placementVersion===version&&
        settingsPowerRevision===scope&&live?.key===permit.key&&live?.powerPublicationRevision===permit.powerPublicationRevision;
    };
    void readPersistedMonitorOutput({ ...permit, check: () => { if (!current()) throw Error('MONITOR_GAMEPAD_READBACK_RETIRED'); } }).then(async output=>{
      if(!await confirmSharedPowerPublication({wire:permit,current})||!current())return;
      placementReadback=null;
      const saved=normalizeMonitorOutput(output),position=saved.gamepadStatusPosition;
      if(!saved.gamepadStatusEnabled)return;
      if(sameGamepadPosition(position)){
        const rollback=debt.rollback;
        // Only the original publication may undo a drag confirmed absent from disk.
        if(rollback&&rollback.version===version&&rollback.scope===scope&&rollback.key===permit.key&&
          rollback.publication===permit.powerPublicationRevision&&rollback.owner===gamepadStatusRequest?.placementOwner&&
          !gamepadStatusLocked&&!saved.ymcc.dragLocked&&
          (position?.revision??0)<rollback.revision){
          void invoke<boolean>('monitor.gamepadStatus.set',{enabled:true,locked:false,position,rejectedRevision:rollback.revision,
            ...(rollback.owner===undefined?{}:{placementOwner:rollback.owner}),
            powerScope:permit.powerScope,powerPublicationRevision:permit.powerPublicationRevision}).catch(()=>{});
        }
        return;
      }
      if(!position||position.revision<gamepadStatusRevision)return;
      // Adopt only the persisted position. Do not publish the retired write's preferences.
      gamepadStatusPosition=position;gamepadStatusRevision=position.revision;
      if(activePreferences)activePreferences={...activePreferences,gamepadStatusPosition:position};
      if(preferenceDraft)preferenceDraft={...preferenceDraft,gamepadStatusPosition:position};
      retireGamepadStatusRequest();
      reconcileGamepadStatus();
    }).catch(()=>{if(current())note('gamepad-placement-readback-unavailable');}).finally(reconcileGamepadPlacement);
  }
  const offGamepadPlacement=on<{priorRevision:number;revision:number;powerScope?:unknown;powerPublicationRevision?:unknown;placementOwner?:unknown}>('monitor.gamepadStatus.placement',event=>{
    if(ended||!gamepadStatusEnabled||!event||!Number.isSafeInteger(event.revision)||event.revision<=0)return;
    const scope=settingsPowerRevision,nativeScope=event.powerScope;
    const currentPermit=()=>{
      if(ended||scope!==settingsPowerRevision||!gamepadStatusEnabled||gamepadStatusLocked)return null;
      const permit=hudPowerPermit();
      return permit&&permit.powerPublicationRevision===event.powerPublicationRevision&&Array.isArray(nativeScope)&&
        nativeScope.length===permit.powerScope.length&&permit.powerScope.every((value,i)=>nativeScope[i]===value)?permit:null;
    };
    const initial=currentPermit();if(!initial)return;
    // A recycled power publication needs proof the gesture started under this configuration.
    const owner=gamepadStatusRequest?.placementOwner;
    if((initial.reused&&owner===undefined)||event.placementOwner!==owner)return;
    ++placementWrites;
    const version=++placementVersion;
    let failed=false;
    const admit=()=>{const live=currentPermit();return !!live&&live.key===initial.key&&gamepadStatusRequest?.placementOwner===owner;};
    void saveMonitorGamepadStatusPlacement(event,event.priorRevision,admit,
      {powerScope:initial.powerScope,powerPublicationRevision:initial.powerPublicationRevision}).catch(()=>{
      failed=true;
      note('gamepad-placement-unconfirmed');
    }).finally(()=>{
      --placementWrites;
      // A lost or retired receipt does not prove the settings write was rolled back.
      const live=hudPowerPermit();
      if(!ended&&gamepadStatusEnabled&&(failed||settingsPowerRevision!==scope||live?.key!==initial.key||
        live?.powerPublicationRevision!==initial.powerPublicationRevision)){
        if(failed&&version===placementVersion)placementReadback={rollback:{revision:event.revision,version,scope,
          key:initial.key,publication:initial.powerPublicationRevision,owner}};
        else placementReadback??={};
      }
      reconcileGamepadPlacement();
    });
  });
  function note(stage:string,phase=''){
    if(ended||diagnosticRows>=32)return;++diagnosticRows;
    void invoke('diagnostics.frontendTrace',{where:'monitor-hud-startup',message:JSON.stringify({stage,phase,
      settingsAttempts,restoreAttempts,settingsPending,powerHeld,powerGeneration,
      enabled:activePreferences?.enabled??null,output:activePreferences?.output??null})},{timeoutMs:1000}).catch(()=>{});
  }
  const clock=createHudClock({nonce:()=>crypto.randomUUID(),now:Date.now,
    currentPowerKey:()=>{
      const power=getSharedPowerLifecycle();
      return !power?.scopeReadbackPending?sharedPowerOperationKey(power)??null:null;
    },
    publicationRevision:()=>getSharedPowerLifecycle()?.publicationRevision,
    confirmPowerPublication(signal){
      return new Promise<void>(resolve=>{
        if(signal.aborted){resolve();return;}
        const finish=()=>{
          signal.removeEventListener('abort',finish);
          stop();
          resolve();
        };
        const stop=requestSharedPowerLifecycleReadyConfirmation(finish);
        signal.addEventListener('abort',finish,{once:true});
      });
    },
    invoke:(command,args,signal)=>invoke(command,args,signal?{signal}:undefined),
    setTimer:(fn,ms)=>window.setTimeout(fn,ms),clearTimer:id=>window.clearTimeout(id as number),
    pulse(snapshot,current){
      if(releaseAlerts || source.users()>0)acceptPublishedMonitorSnapshot(snapshot,current);
      if(current())relay.advance();
      if(current())desktop.advance();
      if(current())advanceRecovery();
    },
    failed(reason){
      const supervisionOnly=!!visibilityLease&&!desktop.hasOwnedWindow&&!desktop.opening&&!restoring;
      releaseVisibilityLease();relay.clockUnavailable(reason);desktop.clockUnavailable(reason);
      // A terminal receipt may arrive while no sample/window owner exists.
      // Reuse bounded control retries; never immediately reacquire in a failure loop.
      if(supervisionOnly){if(restoreAttempts<restoreAttemptLimit())++restoreAttempts;lastAttemptKey='';scheduleRetry();}
    },
  });
  const source=createHudSampleSource({displayGame:()=>isPolicyGameCurrent()?getPolicyGame():null,cpuName:()=>cpuName,canReuseSnapshot:isOwnedMonitorDisplaySnapshot,subscribeGameLogo:subscribeMonitorGameLogo,subscribeSnapshot:subscribeMonitorHudSnapshot,subscribeTdp:subscribeMonitorTdpState,
    readOnce:readMonitorSnapshot,acquire(need){
      const releaseClock=clock.acquire();let release:()=>void;
      try{release=acquireMonitorDemand('ymcc-product-hud',need);}catch(error){releaseClock();throw error;}
      let offCpuName=()=>{};
      try { if(!cpuName)offCpuName=subscribeMonitorCpuName(value=>{if(!ended)cpuName=value;}); }
      catch { /* optional display label */ }
      return()=>{offCpuName();release();releaseClock();};
    },now:Date.now});
  source.setClockEnabled(false);
  const relay=createSteamHudRelay({externalClock:true,acquireClock:clock.acquire,now:Date.now,session:()=>crypto.randomUUID(),sample:source.sample,acquire:source.acquire,
    reply:(connection,message,current)=>invoke<boolean>('deckySidebar.mirrorReply',{connection,message,...monitorHudAdmissionArgs(current)},{timeoutMs:3000}),
    setTimer:(fn,ms)=>window.setTimeout(fn,ms),clearTimer:id=>window.clearTimeout(id as number),statusChanged:()=>invalidate()});
  const desktop=createDesktopHudOwner({externalClock:true,acquireClock:clock.acquire,visibilityTerminal:()=>releaseVisibilityLease(),availabilityRecovered:()=>{restoreAttempts=0;gameWakeRestoreAvailable=false;lastAttemptKey='';cancelRetry();note('native-ready-again');invalidate();},
    canRepairWithoutOwner:()=>!wantsDesktopGameHud()||canRestoreMissingGameHud(),
    visibilityProblem(reason,repairs){
      note('visibility-repair',reason+':'+repairs);
      if(reason==='missing'&&!desktop.hasOwnedWindow&&canRestoreMissingGameHud()){
        // Two confirmed empty reads have spent one slot from the visibility
        // budget. Give reconcile one attempt, even after startup exhausted.
        gameWakeRestoreAvailable=false;
        restoreAttempts=maxAttempts-1;
        lastAttemptKey='';
      }
    },visibilityAllowed:()=>ready&&!ended&&!powerHeld&&!applying&&activePreferences?.enabled===true&&activePreferences.output==='ymcc',scope:'global',target:()=>null,policyGame:getPolicyGame,nonce:()=>crypto.randomUUID(),now:Date.now,
    captureFramePower(){const snapshot=getSharedPowerLifecycle();return !powerHeld&&!snapshot?.scopeReadbackPending?sharedPowerWriteScope(snapshot):null;},
    captureCreatePower:()=>powerHeld?null:captureSharedPowerPublicationPermit(),
    confirmRepairPower:confirmSharedPowerPublication,
    reconcileFramePower:()=>requestSharedPowerLifecycleReconcile('desktop-hud-frame-power-changed'),
    sample:source.sample,acquire:source.acquire,invoke:(cmd,args,signal)=>invoke(cmd,args as Record<string,unknown>,signal?{signal}:undefined),
    observe(listener){const stops=['desktopHud.ready','desktopHud.painted','desktopHud.prepared','desktopHud.visibility','desktopHud.closed','desktopHud.unavailable','desktopHud.expired','desktopHud.placement','desktopHud.template'].map(name=>on<DesktopHudEvent>(name,event=>listener(name,event)));return()=>{for(const stop of stops)stop();};},
    placementChanged:(value,prior,admit,power)=>{
      const at=applyRevision;
      return saveMonitorHudPlacement(value,prior,saved=>
        at===applyRevision&&!ended&&!powerHeld&&!applying&&router.active()==='desktop'&&admit(saved),power)
        .finally(()=>retireDesktopGesture(power));
    },
    interactionPower:event=>{
      const permit=hudPowerPermit(),nativeScope=event.powerScope;
      if(!permit?.key||event.powerPublicationRevision!==permit.powerPublicationRevision||!Array.isArray(nativeScope)||
        nativeScope.length!==permit.powerScope.length||!permit.powerScope.every((value,i)=>value===nativeScope[i]))return null;
      return {powerScope:permit.powerScope,powerPublicationRevision:permit.powerPublicationRevision,check:()=>{
        if(!desktopGestureCurrent(permit))throw Error('电源状态已变化，请重新操作');
      }};
    },
    templateChanged:(template,revision,admit,power)=>{
      const at=applyRevision;
      return saveMonitorHudTemplate(template,revision,saved=>
        at===applyRevision&&!ended&&!powerHeld&&!applying&&router.active()==='desktop'&&admit(saved),power)
        .finally(()=>retireDesktopGesture(power));
    },
    setTimer:(fn,ms)=>window.setTimeout(fn,ms),clearTimer:id=>window.clearTimeout(id as number),changed:()=>invalidate()});
  const router=createHudCarrierRouter({available:relay.available,visible:relay.visible,state:relay.state,setVisible:relay.setVisible,bindingKey:relay.bindingKey},desktop,'desktop-global');
  const wantsHud=()=>activePreferences?.enabled===true&&activePreferences.output==='ymcc';
  const wantsDesktopGameHud=()=>wantsHud()&&activePreferences?.ymccCarrier==='desktop'&&
    activePreferences.ymcc.visibility!=='always';
  const restoreAttemptLimit=()=>maxAttempts+(gameWakeRestoreAvailable&&wantsDesktopGameHud()?1:0);
  function canRestoreMissingGameHud(){
    return ready&&!ended&&!powerHeld&&!settingsPending&&!applying&&!restoring&&!retryAt&&
      wantsDesktopGameHud()&&restoreAttempts>=restoreAttemptLimit()&&isPolicyGameCurrent()&&
      getPolicyGame()!==null&&!!captureSharedPowerPublicationPermit();
  }
  function allowGameWakeRestore(revision:number){
    if(!ready||ended||powerHeld||!wantsDesktopGameHud()||desktop.recoveryBlocked||
      gameWakeRestoreBoundary===settingsCommittedScope)return;
    // The old window may still be owned when the game recovery is delivered.
    // Its existing close notification invalidates the host and revisits this receipt.
    if(desktop.hasOwnedWindow){
      deferredGameWakeRevision=revision;
      return;
    }
    deferredGameWakeRevision=undefined;
    // The shared coordinator's game recovery receipt grants one extra attempt
    // for this sleep cycle. The normal carrier and power admission still apply.
    gameWakeRestoreBoundary=settingsCommittedScope;
    gameWakeRestoreAvailable=true;
    lastAttemptKey='';
    note('game-wake-restore-armed');
    if(!settingsPending&&!restoring&&!applying&&restoreAttempts>=maxAttempts)scheduleRetry();
  }
  function releaseVisibilityLease(){const release=visibilityLease;visibilityLease=null;release?.();}
  function syncVisibilityLease(){
    const expected=ready&&!ended&&!powerHeld&&wantsHud()&&!desktop.recoveryBlocked;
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
    if(attempts>=(settingsPending?maxAttempts:restoreAttemptLimit())){
      note('recovery-stopped');
      if(settingsPending&&settingsReadRevision===null&&!finalSettingsReadContinued&&wakeSettingsConfirmationAvailable){
        wakeSettingsConfirmationAvailable=false;
        requestSharedPowerLifecycleReconcile('monitor-hud-wake-settings-failed');
      }
      return;
    }
    if(desktop.recoveryBlocked){note('recovery-stopped');return;}
    const now=Date.now();
    // A wall-clock rollback during a power hold cannot stretch the original backoff.
    const deadline=now+retryDelays[Math.min(retryDelays.length-1,Math.max(0,attempts-1))];
    if(!retryAt||retryAt>deadline)retryAt=deadline;
    if(retryAt<=now){advanceRecovery();return;}
    const serial=++retrySerial,delay=retryAt-now;
    try{retryLease=clock.acquire();}catch{/* The bounded one-shot still retires failed clock generations. */}
    retryTimer=window.setTimeout(()=>{if(serial===retrySerial)advanceRecovery(true);},delay);
    note('retry-scheduled');
  }
  function advanceRecovery(timerElapsed=false){
    // The one-shot already waited its delay; only a native pulse needs the wall deadline.
    if(ended||powerHeld||!retryAt||(!timerElapsed&&Date.now()<retryAt))return;
    const confirmed=queuedSettingsConfirmation===settingsPowerRevision;
    cancelRetry();
    if(settingsPending)void loadStartupPreferences(confirmed);else invalidate();
  }
  function configureSource(prefs:MonitorOutputPreferences){
    if(prefs.output==='ymcc')source.setDemand(hudNativeDemand(hudLayoutFields(prefs.ymcc)));
    source.setClockEnabled(prefs.output==='ymcc'&&prefs.enabled&&hudLayoutFields(prefs.ymcc).clock===true,prefs.ymcc.layout==='rtssClassic');
    source.setGameLogoEnabled(prefs.output==='ymcc'&&prefs.enabled&&prefs.ymcc.layout!=='rtssClassic' && prefs.ymcc.layout!=='steamOs'&&prefs.ymcc.underlay==='game-logo');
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
      // A temporary backup view must not start the HUD, alerts or controller overlay.
      ++settingsAttempts;const prefs=await readMonitorOutputPreferences(() =>
        readSettingsSection<UnifiedSettings['rtss']>('rtss',{requireReady:true}));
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
        if(activePreferences){configureSource(activePreferences);noticeHost.ready(activePreferences);syncCpuAlerts(activePreferences);syncGamepadStatus(activePreferences);}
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
    ++version;syncVisibilityLease();if(!ready||ended)return;reconcileDesktopGestures();void refreshAvailability();
    if(queued)return;queued=true;queueMicrotask(()=>{queued=false;void reconcile();});
  }
  // Only the desktop owner can match a close to the current id and nonce.
  // A late event from the previous window must not invalidate its successor.
  const contextKey=(route:string|null)=>route+'|'+(route==='steam'?relay.recoveryGameKey():'')+'|'+(route==='desktop'?desktop.retirementRevision:0);
  async function reconcile(){
    if(deferredGameWakeRevision!==undefined&&!desktop.hasOwnedWindow){
      const revision=deferredGameWakeRevision;
      deferredGameWakeRevision=undefined;
      if(getSharedPowerLifecycle()?.gameWakeRecoveryRevision===revision)allowGameWakeRestore(revision);
    }
    if(!ready||ended||powerHeld||settingsPending||restoring||applying||retryAt||!wantsHud()||restoreAttempts>=restoreAttemptLimit()||desktop.recoveryBlocked)return;
    const power = captureSharedPowerPublicationPermit();
    if (!power) return;
    const revision=applyRevision,startedVersion=version,scope=availabilityScope.signal;
    const route=await router.kind(activePreferences!,scope);
    // Recheck intent after native IO. Same-output appearance drafts stay live,
    // but an explicit switch/OFF or a newer event invalidates this recovery.
    if(!ready||ended||powerHeld||scope.aborted||settingsPending||restoring||applying||retryAt||!wantsHud()||
      restoreAttempts>=restoreAttemptLimit()||desktop.recoveryBlocked||revision!==applyRevision||startedVersion!==version)return;
    if (!power.current()) { invalidate(); return; }
    if(!route){++restoreAttempts;note('carrier-unavailable');scheduleRetry();return;}
    const desired=activePreferences!;
    const key=contextKey(route); // Default desktop never needs a game identity.
    if(key===lastAttemptKey||desktop.opening)return;
    const wakeReceipt=restoreAttempts>=maxAttempts?gameWakeRevision:undefined;
    restoring=true;++restoreAttempts;const at=version,requestAt=requestRevision;
    const current=()=>!ended&&!powerHeld&&requestAt===requestRevision&&wantsHud()&&power.current()&&
      (wakeReceipt===undefined||wakeReceipt>withdrawnGameWakeRevision);
    try{
      const result=await monitorOutputCoordinator.apply(desired,captureBootPreferenceWrite(recoveryWrite),current,power);
      if(current()){
        if(result.ok){restoreAttempts=0;cancelRetry();note('restored');}
        else{note('apply-failed',result.phase);scheduleRetry();}
      }
    }catch(error){
      if(current()){
        if(error instanceof MonitorOutputPublicationUnconfirmed){
          // The next bounded recovery attempt captures its own power publication.
          note('publication-unconfirmed');
          scheduleRetry();
        }else if(error instanceof Error&&(error.message==='BOOT_PREFERENCE_REQUEST_EXPIRED'||error.message==='MONITOR_OUTPUT_REQUEST_EXPIRED')){lastAttemptKey=key;cancelRetry();note('request-expired');}
        else{note('apply-rejected');scheduleRetry();}
      }
    } finally {
      restoring = false;
      if (at !== version || requestAt !== requestRevision || !power.current()) invalidate();
    }
  }
  let steamPresence:boolean|null|undefined;
  const offSteamPresence=on<{steamKnown:boolean;steamRunning:boolean}>('deckySidebar.updated',state=>{
    const next=state.steamKnown===true?state.steamRunning:null;
    if(next===steamPresence)return;steamPresence=next;relay.noteSteamPresence(next);
  });
  const offClock=on<{nonce:string;snapshot:unknown;expired?:boolean}>('monitor.hudPulse',event=>clock.accept(event));
  const offExtension=registerDeckyMirrorExtension({prefix:'hud.',connected:peer=>relay.connected(peer),request:event=>relay.request(event)});
  const offAdapter=registerYmccHudOutputAdapter({global:true,globalFor:async prefs=>await router.kind(prefs)==='desktop',async available(prefs){return ready&&await router.available(prefs??activePreferences??undefined);},async visible(){return router.visible();},async state(){return router.active()==='desktop'&&desktop.waiting()?'armed':router.state();},setVisible:async(show,prefs,current)=>{if(current&&!await current())throw Error('MONITOR_OUTPUT_REQUEST_EXPIRED');if(show)source.setDemand(hudNativeDemand(hudLayoutFields(prefs.ymcc)));return router.setVisible(show,prefs,current);}});
  const offPreferences=onMonitorOutputPreferencesChanged((prefs,write)=>{
    ++preferenceRevision;++requestRevision;preferenceDraft=normalizeMonitorOutput(prefs);recoveryWrite=captureBootPreferenceWrite(write??{});
    noticeHost.update(prefs);syncCpuAlerts(prefs);syncGamepadStatus(prefs);
    if(prefs.output==='ymcc')source.setDemand(hudNativeDemand(hudLayoutFields(prefs.ymcc)));
    source.setClockEnabled(prefs.output==='ymcc' && prefs.enabled && hudLayoutFields(prefs.ymcc).clock === true,prefs.ymcc.layout==='rtssClassic');
    source.setGameLogoEnabled(prefs.output==='ymcc' && prefs.enabled && prefs.ymcc.layout!=='rtssClassic' && prefs.ymcc.layout!=='steamOs'&&prefs.ymcc.underlay==='game-logo');
    relay.updateAppearance(prefs);desktop.updateAppearance(prefs);
    // Retire obsolete custom recovery while the existing save/apply queue runs.
    // Saving the new target alone still does not start or migrate any output.
    if(!prefs.enabled||prefs.output!=='ymcc'){
      activePreferences=normalizeMonitorOutput(prefs);settingsPending=false;deferredGameWakeRevision=undefined;gameWakeRestoreAvailable=false;cancelRetry();syncVisibilityLease();
    }else if(activePreferences?.output==='ymcc'){
      const next=normalizeMonitorOutput(prefs);
      // Rebuilding the carrier must acknowledge the same alert settings
      // already received by the notice host, without changing HUD ownership.
      activePreferences={...withHudAppearance(activePreferences,next),...normalizeMonitorAlerts(next),
        gamepadStatusEnabled:next.gamepadStatusEnabled,
        gamepadStatusPosition:next.gamepadStatusPosition,gamepadStatusScale:next.gamepadStatusScale,
        gamepadStatusAppearance:next.gamepadStatusAppearance};
    }
  });
  const offApplying=onMonitorOutputApplying((value,intent)=>{
    if(intent){
      if(!intent.recovery){++requestRevision;restoreAttempts=0;deferredGameWakeRevision=undefined;gameWakeRestoreAvailable=false;lastAttemptKey='';cancelRetry();router.resetSteamFallback();}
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
      configureSource(activePreferences);restoreAttempts=0;gameWakeRestoreAvailable=false;cancelRetry();
      // The completed transaction already selected and confirmed a carrier.
      // A later status read must not hold or reassign that completion.
      const route=router.active();
      const confirmed=route==='desktop'?desktop.ownedPrepared:route==='steam'&&relay.state()==='shown';
      lastAttemptKey=result.applied==='ymcc'&&confirmed?contextKey(route):'';
    }
  });
  function resumeRtssRetirement(readyAfterBoundary: boolean) {
    if (!ready || activePreferences?.output !== 'ymcc') return;
    const power = captureSharedPowerPublicationPermit();
    const requestAt = requestRevision;
    if (power) monitorOutputCoordinator.resumeRtssRetirement(activePreferences, recoveryWrite, power,
      () => !ended && !powerHeld && requestAt === requestRevision && activePreferences?.output === 'ymcc', readyAfterBoundary);
  }
  const offPower=onSharedPowerLifecycle(snapshot=>{
    const held=!isSharedPowerLifecycleAdmitted(snapshot)||snapshot.scopeReadbackPending===true,newGeneration=snapshot.generation!==powerGeneration;
    const suspendChanged=snapshot.suspendSerial!==powerSuspendSerial;
    const admissionRevision=snapshot.admissionRevision??0;
    const admissionRevoked=powerAdmissionRevision!==undefined&&admissionRevision!==powerAdmissionRevision;
    const scopeChanged=snapshot.observedNotificationSequence!==powerNotificationSequence||suspendChanged||admissionRevision!==powerAdmissionRevision;
    if(ended)return;
    const recoveryRevision=snapshot.gameWakeRecoveryRevision??0;
    const gameRecovered=gameWakeRevision!==undefined&&recoveryRevision>gameWakeRevision;
    gameWakeRevision=Math.max(gameWakeRevision??0,recoveryRevision);
    // The coordinator can withdraw the completion before changing the shared Ready scope.
    if(recoveryRevision===0){
      withdrawnGameWakeRevision=gameWakeRevision;
      deferredGameWakeRevision=undefined;
      if(gameWakeRestoreAvailable){
        gameWakeRestoreAvailable=false;
        if(!settingsPending&&restoreAttempts>=maxAttempts)cancelRetry();
      }
    }
    if(held===powerHeld&&!newGeneration&&!scopeChanged){
      if(!held){
        clock.observeReadyPublication();
        reconcileGamepadStatus();reconcileGamepadPlacement();reconcileDesktopGestures();
        if(gameRecovered)allowGameWakeRestore(recoveryRevision);
        resumeRtssRetirement(false);
      }
      return;
    }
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
    if(held||newCommittedBoundary){
      deferredGameWakeRevision=undefined;
      gameWakeRestoreAvailable=false;
    }
    if(held)cancelRetry(true);
    else if(newCommittedBoundary)cancelRetry();
    const pulseScope=held?null:sharedPowerWriteScope(snapshot);
    clock.setPower(pulseScope,pulseScope?sharedPowerOperationKey(snapshot)??null:null);
    syncVisibilityLease();
    desktop.reconcileVisibilityAfterPowerChange(readyAfterBoundary,held);
    if(held)retireGamepadStatusRequest();
    if(!held){
      resumeRtssRetirement(readyAfterBoundary);
      reconcileGamepadStatus();
      reconcileGamepadPlacement();
      committedPowerGeneration=snapshot.generation;
      if(newCommittedGeneration||snapshot.suspendSerial!==undefined)committedSuspendSerial=snapshot.suspendSerial;
      if(newCommittedBoundary){
        wakeSettingsConfirmationAvailable=settingsCommittedScope>0;
        ++settingsCommittedScope;finalSettingsReadContinued=false;
        router.resetSteamFallback();
        restoreAttempts=0;
        if(settingsPending)settingsAttempts=settingsReadRevision===settingsPowerRevision?1:0;
      }
      if(gameRecovered)allowGameWakeRestore(recoveryRevision);
      if(retryAt)scheduleRetry();
      else if(settingsPending){
        if(!retainedReadyAdvance&&settingsAttempts<maxAttempts)void loadStartupPreferences();
      }else invalidate();
    }
  },{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true,observeGameWakeRecovery:true,onReadyRecheck:()=>{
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
    stop(){if(ended)return;ended=true;++requestRevision;availabilityScope.abort();cancelRetry();syncVisibilityLease();offPower();offGamepadPlacement();syncGamepadStatus();syncCpuAlerts();noticeHost.stop();ready=false;publishMonitorHudAvailability(false);offApplied();offApplying();offPreferences();offExtension();offSteamPresence();
      relay.dispose();void desktop.dispose().finally(()=>{offClock();clock.dispose();});offAdapter();},
    inspect:()=>({steam:relay.inspect(),desktop:desktop.inspect(),carrier:router.active(),sampleUsers:source.users(),clock:clock.inspect(),restoring,
      recovery:{settingsPending,settingsAttempts,restoreAttempts,retryAt,powerHeld,powerGeneration,visibilityLease:!!visibilityLease}}),
  };
}
