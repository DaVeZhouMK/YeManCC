import { watch } from 'vue';
import { invoke, isNativeRuntime } from './ipc';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, requestSharedPowerLifecycleReadyConfirmation, requestSharedPowerLifecycleReconcile, sharedPowerWriteScope } from './powerLifecycleState';
import { APP_VERSION } from '@/version';
import { ensureUpdateManager, refreshAdoptedUpdate, checkForUpdate, prepareUpdate, cancelBackgroundUpdate, updateInfo, updateSnapshot, probeBackgroundSuccessor, restoreBackgroundTarget, setBackgroundGamePaused, updateCacheState } from './updateManager';
import { validateUpdateManifest } from './yeman';
import { updateGameNotice } from './updateActivityNotice';
import { getPolicyGame, isPolicyGameCurrent, refreshPolicyGameStrict, subscribePolicyGameReadiness, subscribePolicyGameStatus } from './gamePolicyTarget';
import { registerUpdatePredownloadProvider, updatePredownloadState } from './updatePredownload';
import { createUpdatePredownloadScheduler, type PredownloadPolicy, type PredownloadWritePermit } from './updatePredownloadScheduler';
import { presentUpdateReady } from './updateReadyNotice';
let active: { stop(): void } | null = null;
export function startUpdatePredownload(): { stop(): void } {
  if (active) return active;
  if (!isNativeRuntime) return { stop() {} };
  const initialPower=getSharedPowerLifecycle();
  let ended=false,suspending=!isSharedPowerLifecycleAdmitted(initialPower),admission=false;
  let powerRevision=0;
  let schedulerPolicyRead:AbortController|null=null;
  let initialManifestRead:AbortController|null=null;
  let probeTimer:ReturnType<typeof setTimeout>|null=null,probeRunning=false,resumeProbe=false;
  let successorManifestRead:AbortController|null=null;
  let adoptedRead: { controller: AbortController; current(): boolean; operationId: string | undefined;
    phase: string | undefined; installerActive: boolean | undefined; task: Promise<void | 'retired'> } | null = null;
  function capturePowerScope(){
    const ticket=powerRevision,captured=getSharedPowerLifecycle();
    return ()=>{
      const power=getSharedPowerLifecycle();
      return !ended&&ticket===powerRevision&&!!captured&&!!power&&isSharedPowerLifecycleAdmitted(captured)&&
        isSharedPowerLifecycleAdmitted(power)&&power.generation===captured.generation&&
        power.suspendSerial===captured.suspendSerial&&power.observedNotificationSequence===captured.observedNotificationSequence&&
        (power.admissionRevision??0)===(captured.admissionRevision??0);
    };
  }
  function captureWritePermit(): PredownloadWritePermit | null {
    const permit = captureSharedPowerPublicationPermit();
    return permit && { wire: permit.wire, current: () => !ended && permit.current() };
  }
  const writePolicy = <T>(command: string, args: Record<string, unknown>, permit?: PredownloadWritePermit) => {
    if (!permit?.current()) return Promise.reject(new Error('电源状态已变化，后台更新写入未确认'));
    return invoke<T>(command, { ...args, ...permit.wire }, { timeoutMs: 5000 });
  };
  const readPolicyWithPermit = async (permit: PredownloadWritePermit | null, signal: AbortSignal) => {
    const check = () => {
      if (signal.aborted || !permit?.current()) throw new Error('后台更新策略读取已失效');
    };
    check();
    const saved = await invoke<PredownloadPolicy>('app.updatePredownloadRead', permit!.wire, {timeoutMs:5000,signal});
    check();
    return saved;
  };
  const idleEvidence=()=>isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle())&&isPolicyGameCurrent()&&!getPolicyGame();
  const canRun=()=>!updateCacheState.busy&&admission&&idleEvidence();
  const canProbeSuccessor=():boolean=>canRun()&&scheduler.hasEnabledPolicy()&&navigator.onLine!==false&&
    ['downloading','validating'].includes(updateSnapshot.phase || '');
  function refreshAdopted(): Promise<void | 'retired'> {
    const { operationId, phase, installerActive } = updateSnapshot;
    if (adoptedRead?.current() && adoptedRead.operationId === operationId &&
      adoptedRead.phase === phase && adoptedRead.installerActive === installerActive) return adoptedRead.task;
    adoptedRead?.controller.abort();
    const permit = captureWritePermit();
    if (!permit) return Promise.resolve('retired');
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && permit.current();
    const task = (async () => {
      try { await refreshAdoptedUpdate(current, controller.signal); }
      catch (error) { if (current()) throw error; }
      if (!current()) return 'retired' as const;
    })();
    adoptedRead = { controller, current, operationId, phase, installerActive, task };
    void task.finally(() => { if (adoptedRead?.task === task) adoptedRead = null; }).catch(() => {});
    return task;
  }
  setBackgroundGamePaused(!canRun());
  const restoreHint=async(saved:PredownloadPolicy,current:()=>boolean)=>{
    if(!saved?.targetVersion||!saved?.targetSha256||updateCacheState.busy)return;
    try{
      const hint=validateUpdateManifest({version:saved.targetVersion,sha256:saved.targetSha256});
      await ensureUpdateManager();
      if(current())await restoreBackgroundTarget(hint,'policy');
    }catch{/* Corrupt/obsolete hints never authorize a download. */}
  };
  let lastIdleRefresh = -Infinity;
  const scheduler = createUpdatePredownloadScheduler({
    now: Date.now, timer: (fn, ms) => setTimeout(fn, ms), clearTimer: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
    online: () => navigator.onLine !== false, canRun,
    pauseMessage: () => updateGameNotice() || (!isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle())
      ? '正在等待电源状态恢复，后台更新已暂停' : '后台更新等待空闲状态确认，仍可手动检查'),
    capturePolicyReadScope: () => {
      const permit = captureWritePermit();
      return () => permit?.current() === true;
    },
    capturePolicyScope: () => {
      const revision=powerRevision,admissionRevision=getSharedPowerLifecycle()?.admissionRevision??0;
      return () => !ended&&revision===powerRevision&&admissionRevision===(getSharedPowerLifecycle()?.admissionRevision??0);
    },
    readPolicy: async () => {
      const reader=new AbortController();schedulerPolicyRead=reader;
      try{return await readPolicyWithPermit(captureWritePermit(),reader.signal);}
      finally{if(schedulerPolicyRead===reader)schedulerPolicyRead=null;}
    },
    captureWritePermit,
    setEnabled: (enabled, permit) => writePolicy<PredownloadPolicy>('app.updatePredownloadSet', { enabled }, permit),
    saveSchedule: (failureCount, nextCheckAt, permit) => writePolicy<boolean>('app.updatePredownloadSchedule', { failureCount, nextCheckAt }, permit),
    canInitialize: () => !updateCacheState.busy && isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle()),
    initialize: ensureUpdateManager,
    refresh: refreshAdopted,
    current: () => ({ info: updateInfo.value, progress: updateSnapshot }),
    check: async () => {
      const permit = captureWritePermit();
      if (!permit) return 'retired';
      const reader = initialManifestRead = new AbortController();
      const current = () => !reader.signal.aborted && permit.current();
      try{
        const checked=await checkForUpdate(APP_VERSION,true,current,reader.signal);
        if (current() && canRun() && (checked === 'observing' || checked === 'idle-scope') &&
            performance.now() - lastIdleRefresh >= 30000) {
          // Ask the shared authority only on a Native denial, not on manual input
          // or a recurring foreground poll. An old reply cannot grant admission.
          lastIdleRefresh = performance.now();
          const revision = activityRevision;
          const stillIdle = () => current() && revision === activityRevision && canRun();
          if (checked === 'idle-scope') void syncActivity();
          else void refreshPolicyGameStrict().then(() => {
            if (stillIdle()) scheduler.wake();
          }).catch(() => { /* keep the ordinary bounded retry */ });
        }
        // Real failures throw. A declined/retired read has no ownership of the
        // current status (which may be an unrelated failed manual request).
        return current() ? (checked === false ? 'busy' : checked) : 'retired';
      }finally{if(initialManifestRead===reader)initialManifestRead=null;}
    },
    prepare: cacheOnly => {
      if (!cacheOnly) return prepareUpdate({ background: true });
      const current = capturePowerScope();
      if (!current()) return Promise.resolve('retired');
      // Keep the manager's serial owner until Native settles this cache check.
      return prepareUpdate({ background: true, cacheOnly }).then(prepared => current() ? prepared : 'retired');
    },
    cancel: cancelBackgroundUpdate, notify: presentUpdateReady,
    notified: (policy, info, permit) => writePolicy<boolean>('app.updatePredownloadNotified', { bootId: policy.bootId, version: info.version, sha256: info.sha256 }, permit),
  });
  const unregister = registerUpdatePredownloadProvider(scheduler);
  const stopProgress = watch(updateSnapshot, () => scheduler.progress());
  const stopMaintenance = watch(() => updateCacheState.revision, () => {
    scheduler.invalidateCache();
    if (!updateCacheState.busy) scheduler.wake();
  }, { flush: 'sync' });
  const stopProbeState = watch(
    () => [updateSnapshot.installerActive, updateSnapshot.phase, updateCacheState.busy, updatePredownloadState.enabled, updatePredownloadState.busy],
    reconcileProbe, { flush: 'sync' },
  );
  let activityRevision=0;
  let activityPending=false,activityPolicyRead:AbortController|null=null;
  let activityNeedsRecovery=false;
  let retainActivityReady:(()=>void)|undefined;
  let retryActivityPolicy:((confirmed?:boolean)=>Promise<void>)|undefined;
  let cancelActivityConfirmation:(()=>void)|undefined;
  let lastGameKnown:boolean|undefined;
  let submittedIdleScope: ReturnType<typeof sharedPowerWriteScope> = null;
  const syncActivity=async(confirmRejection=false)=>{
    const ticket=++activityRevision,known=isPolicyGameCurrent(),allowed=idleEvidence();
    const power=allowed?sharedPowerWriteScope(getSharedPowerLifecycle()):null;
    const scopeCurrent=capturePowerScope();
    const current=()=>!ended&&ticket===activityRevision&&(!allowed||scopeCurrent()&&idleEvidence());
    let confirmedWhileReading=false;
    const retainReady=()=>{if(current())confirmedWhileReading=true;};
    const cancelConfirmation=cancelActivityConfirmation;cancelActivityConfirmation=undefined;
    const retired=activityPolicyRead;activityPolicyRead=null;
    retryActivityPolicy=undefined;
    retainActivityReady=undefined;
    cancelConfirmation?.();
    retired?.abort();
    // Cancellation can deliver a newer power fact synchronously. The old
    // pause must not reach Native after the newer idle admission.
    if(!current())return;
    activityPending=true;activityNeedsRecovery=false;
    lastGameKnown=known;admission=false;
    try{
      setBackgroundGamePaused(!allowed);
      if(!current())return;
      // A shared confirmation can arrive before Native acknowledges idle admission.
      if (allowed) {
        retainActivityReady = retainReady;
        if (power) submittedIdleScope = power;
      }
      const receipt = await invoke<unknown>('app.updatePredownloadActivity', {
        known, idle: allowed, power: allowed ? power : submittedIdleScope,
      }, { timeoutMs: 5000 });
      if(receipt===false&&confirmRejection&&allowed&&power&&current()){
        // Native rejected the write. One confirmed read can restore this wake's idle admission.
        cancelActivityConfirmation=requestSharedPowerLifecycleReadyConfirmation(()=>{
          if(!current())return;
          cancelActivityConfirmation=undefined;
          void syncActivity();
        });
      }
      if(receipt!==true)throw Error('后台更新活动状态未获确认');
      if(!current())return;
      admission=allowed;setBackgroundGamePaused(!admission);
      // Publishing a pending target can synchronously start a newer activity request.
      if(!current())return;
      if(allowed){
        const loadPolicy=async(initial:boolean,confirmed=false):Promise<void>=>{
          if(!current())return;
          if(activityPolicyRead){
            if(confirmed)confirmedWhileReading=true;
            return;
          }
          if(!initial)confirmedWhileReading=false;
          const reader=new AbortController();activityPolicyRead=reader;
          const reading=()=>current()&&!reader.signal.aborted;
          const permit=captureWritePermit();
          const readPolicy=()=>readPolicyWithPermit(permit,reader.signal);
          let retryAfterRead=false;
          try{
            let saved:PredownloadPolicy;
            try{saved=await readPolicy();}
            catch(error){
              if(!initial||!reading())throw error;
              saved=await readPolicy();
            }
            if(!reading())return;
            await restoreHint(saved,()=>reading()&&permit?.current()===true);
            if(!reading())return;
            if(!permit?.current())throw new Error('后台更新策略读取已失效');
            retryActivityPolicy=undefined;activityNeedsRecovery=false;
            admission=true;setBackgroundGamePaused(false);
            if(reading())scheduler.wake(true);
          }catch{
            if(!reading())return;
            // Keep the Native acknowledgement; only the policy read is owed.
            retryAfterRead=confirmedWhileReading;
            activityNeedsRecovery=true;admission=false;setBackgroundGamePaused(true);scheduler.wake();
          }finally{
            if(activityPolicyRead===reader)activityPolicyRead=null;
            reconcileProbe();
          }
          if(retryAfterRead&&reading())await loadPolicy(false);
        };
        // A Ready recheck can arrive before the initial policy attempts settle.
        retryActivityPolicy=confirmed=>loadPolicy(false,confirmed);
        await loadPolicy(true);
      }else scheduler.progress();
    }catch{if(current()){activityNeedsRecovery=allowed;admission=false;setBackgroundGamePaused(true);scheduler.wake();}}
    finally{
      if(retainActivityReady===retainReady)retainActivityReady=undefined;
      if(ticket===activityRevision)activityPending=false;
      reconcileProbe();
    }
  };
  const recover = () => { if(!ended)void syncActivity(); };
  let projectedPowerGeneration=initialPower?.generation??null,projectedSuspendSerial=initialPower?.suspendSerial;
  let projectedNotificationSequence=initialPower?.observedNotificationSequence;
  let projectedAdmissionRevision=initialPower?.admissionRevision??0;
  let projectedPublicationRevision=initialPower?.publicationRevision;
  let observedGame=false;
  const offGame=subscribePolicyGameStatus(()=>{observedGame=true;void syncActivity();});
  // The shared source immediately reports an already initialized target.
  // Do not send the same native activity transaction twice on startup.
  if(!observedGame)void syncActivity();
  // An unchanged empty target becomes idle again only after a new observation.
  const offGameReadiness=subscribePolicyGameReadiness(()=>{
    if(!getPolicyGame()&&lastGameKnown!==isPolicyGameCurrent())recover();
  });
  const offPower = onSharedPowerLifecycle(snapshot=>{
    if(ended)return;
    const next=!isSharedPowerLifecycleAdmitted(snapshot);
    // A nested Ready can replace a denial before this subscriber sees it.
    const nextAdmissionRevision=snapshot.admissionRevision??0;
    const changed=next!==suspending||snapshot.generation!==projectedPowerGeneration||
      snapshot.suspendSerial!==projectedSuspendSerial||nextAdmissionRevision!==projectedAdmissionRevision;
    const observationChanged=snapshot.observedNotificationSequence!==projectedNotificationSequence;
    const publicationChanged=snapshot.publicationRevision!==projectedPublicationRevision;
    projectedPublicationRevision=snapshot.publicationRevision;
    suspending=next;projectedPowerGeneration=snapshot.generation;
    projectedSuspendSerial=snapshot.suspendSerial;projectedNotificationSequence=snapshot.observedNotificationSequence;
    projectedAdmissionRevision=nextAdmissionRevision;
    if(changed||observationChanged){
      const revision=++powerRevision;
      if(probeRunning||adoptedRead&&updateSnapshot.installerActive)resumeProbe=true;
      // Retire read-only waits. Target saves and transfers keep their owner.
      const replacingPolicyRead=schedulerPolicyRead!==null;
      const retired=[adoptedRead?.controller,initialManifestRead,successorManifestRead,schedulerPolicyRead];
      for(const read of retired)read?.abort();
      // Cancellation may synchronously deliver a newer power fact.
      if(ended||revision!==powerRevision)return;
      if(!next)scheduler.wakeInitialization();
      // A newer observation can replace an unresolved read or retry failed
      // idle admission. Leave a healthy, settled transfer alone.
      if(changed||observationChanged&&!next&&(activityPending||activityNeedsRecovery&&idleEvidence()))void syncActivity(changed&&!next);
      else if(replacingPolicyRead&&canRun())scheduler.wake();
      else if(adoptedRead&&!updateSnapshot.installerActive&&canRun())scheduler.wake();
      reconcileProbe();
    } else if (!next && publicationChanged) {
      const installerRead = adoptedRead;
      const initialRead = initialManifestRead;
      const policyRead = schedulerPolicyRead;
      const manifestRead = successorManifestRead;
      if (installerRead && installerRead.installerActive) resumeProbe = true;
      const retiredRead = activityPolicyRead;
      const retry = retryActivityPolicy;
      if (manifestRead) {
        resumeProbe = true;
        // The signal cancels the manifest read. The manager still owns any
        // target save that has already been submitted.
        manifestRead.abort();
      }
      if (retiredRead && retry && activityPolicyRead === retiredRead && retryActivityPolicy === retry) {
        activityPolicyRead = null;
        retiredRead.abort();
        if (!ended && retryActivityPolicy === retry && !activityPolicyRead) void retry();
      }
      initialRead?.abort();
      policyRead?.abort();
      installerRead?.controller.abort();
      if (installerRead?.installerActive) reconcileProbe();
    }
  },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck:()=>{
    if(ended||suspending)return;
    scheduler.wakeInitialization();
    if(retryActivityPolicy)void retryActivityPolicy(true);
    else retainActivityReady?.();
  }});
  requestSharedPowerLifecycleReconcile('update-predownload');
  window.addEventListener('online', recover);
  const offline=()=>{reconcileProbe();scheduler.wake();};
  window.addEventListener('offline', offline);
  function needsProbe(){
    return !ended&&!suspending&&!updateCacheState.busy&&(
      updateSnapshot.installerActive || (!admission&&idleEvidence()) ||
      canProbeSuccessor());
  }
  function reconcileProbe(){
    if(!needsProbe()){
      if(probeTimer!==null)clearTimeout(probeTimer);
      probeTimer=null;
    }else if(!probeRunning){
      const resume=resumeProbe&&(updateSnapshot.installerActive||canProbeSuccessor());
      if(resume){
        if(probeTimer!==null)clearTimeout(probeTimer);
        probeTimer=setTimeout(probe,0);
      }else if(probeTimer===null)probeTimer=setTimeout(probe,60000);
    }
  }
  async function probe(){
    probeTimer=null;
    if(!needsProbe())return;
    if(updateSnapshot.installerActive||canProbeSuccessor())resumeProbe=false;
    probeRunning=true;
    const current=capturePowerScope();
    const permit=captureWritePermit();
    try{
      if(updateSnapshot.installerActive)await refreshAdopted();
      if(!current())return;
      if(!admission&&idleEvidence()){
        if(retryActivityPolicy)await retryActivityPolicy();else await syncActivity();
      }
      if(current()&&canProbeSuccessor()&&permit?.current()){
        const reader=successorManifestRead=new AbortController();
        try{await probeBackgroundSuccessor(permit,()=>current()&&scheduler.hasEnabledPolicy(),reader.signal);}
        finally{if(successorManifestRead===reader)successorManifestRead=null;}
      }
    }catch{/* Failed probe cannot cancel a healthy transfer. */}
    finally{probeRunning=false;reconcileProbe();}
  }
  reconcileProbe();
  scheduler.start();
  const owner = { stop() {
    if (active !== owner) return;
    ended=true;activityRevision++;if(probeTimer!==null)clearTimeout(probeTimer);probeTimer=null;
    cancelActivityConfirmation?.();cancelActivityConfirmation=undefined;
    retryActivityPolicy=undefined;
    retainActivityReady=undefined;
    adoptedRead?.controller.abort();
    initialManifestRead?.abort();
    successorManifestRead?.abort();
    activityPolicyRead?.abort();
    schedulerPolicyRead?.abort();
    setBackgroundGamePaused(true);
    void invoke('app.updatePredownloadActivity', { known: false, idle: false, power: submittedIdleScope },
      { timeoutMs: 5000 }).catch(() => {});
    active = null; stopProgress(); stopMaintenance(); stopProbeState(); offGame(); offGameReadiness(); offPower(); window.removeEventListener('online', recover); window.removeEventListener('offline', offline);
    scheduler.stop(); unregister();
  } };
  active = owner;
  return owner;
}

