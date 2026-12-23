import { watch } from 'vue';
import { performanceConsumptionSignature, normalizeHyperThreadMode, normalizeControlPowerSchemes, beginInvalidTdpRecovery, finishInvalidTdpRecovery, type InvalidTdpRecovery } from './performanceControls';
import { isGameStatusCurrent, isCurrentGameTarget, subscribeGameTargetReadiness } from './gamedetect';
import { powerSourceMode, powerSourceBatteryPresent } from './powerSource';
import { detectPerformanceTemplate, detectPowerMode, onRtssHostReady } from './yeman';
import { loadGlobalFrameRates, onFrameRatesChanged, dedicatedFrameRatePair, applyIndependentFrameRates } from './frameRateLimits';
import { setFloatRtssLinked, getFloatInfo } from './autofloat';
import { subscribeMonitorControlSnapshot, type MonitorSnapshotView } from './monitorData';
import { monitorProofFresh } from './monitorSnapshotSignals';
import { subscribePolicyGameStatus, getPolicyGame, gamePolicyKey, isPolicyGameInitialized } from './gamePolicyTarget';
import { loadGameCustomConfig, loadPerformanceSchedule, restorePerformanceScheduleIfConfigured,
  onGameCustomConfigChanged, onPerformanceScheduleChanged, onContinuousPerformanceApplied, isPerformanceScheduleBusy, reconcilePerformanceScheduleTdp, getInvalidPerformanceTdpTarget, reconcileInvalidPerformanceTdp, continuousControlsFromSchedule, continuousControlsForEntry } from './performanceSchedule';
import { applyGameCorePolicy, clearGameCorePolicy, detectGameCorePolicy, onForegroundSmtApplied } from './gameCorePolicy';
import { registerScheduledTask } from '@/scheduler';
import { powerLifecycle } from './api';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, sharedPowerOperationKey, sharedPowerWriteScope } from './powerLifecycleState';
import { isQuickActionBusy } from './quickActionLock';
import { createPowerResumeQueue } from './powerResume';
import { getSettingsGeneration } from './settingsRepository';

// Resident owner: automatic dedicated policies never depend on menu/page visibility.
let active = false;
let epoch = 0;
let running = false;
const resumeQueue = createPowerResumeQueue();
let runningCurrent: (() => boolean) | null = null;
let runningRead: AbortController | null = null;
function retireWork(): void {
  const read = runningRead;
  runningRead = null;
  resumeQueue.invalidate(); running = false; runningCurrent = null;
  read?.abort();
}
async function withPolicyReadSignal<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const read = new AbortController();
  runningRead = read;
  try { return await work(read.signal); }
  finally { if (runningRead === read) runningRead = null; }
}
async function readPolicyFrameTemplate(current: () => boolean): Promise<'portable' | 'desktop'> {
  if (!current()) throw new Error('Frame template read retired');
  return withPolicyReadSignal(async signal => {
    let retire!: () => void;
    const retired = new Promise<never>((_, reject) => { retire = () => reject(signal.reason); });
    signal.addEventListener('abort', retire, { once: true });
    try { return await Promise.race([retired, detectPerformanceTemplate()]); }
    finally { signal.removeEventListener('abort', retire); }
  });
}
let powerHeld = true, powerGeneration = 0;
let powerNotificationSequence: number | undefined;
let powerSuspendSerial: number | undefined;
let powerAdmissionRevision: number | undefined;
let dirty = true;
let appliedPerformance = '';
let tdpAppliedIntent = '';
let appliedCpuIntent = '';
let appliedCore = '';
let coreWritePending = false;
let uncertainCore = '';
let appliedFrames = '';
let frameWakeReloadPending = false;
let observedSchedule = '';
let followsTemplateDefaults: boolean | null = null;
let invalidTdpRecovery: InvalidTdpRecovery | null = null;
let stops: (() => void)[] = [];
let stopRetry: (() => void) | null = null;
let tdpPending = false, tdpNextCheck = 0, tdpChecksRemaining = 0, tdpCeiling = 0;
let lastWakeGeneration = 0, tdpObservedAt = 0, tdpHighSince = 0, tdpCorrectionAfter = 0;
let lastWakeSuspendSerial: number | undefined;
let tdpObservationPowerKey: string | undefined;
let tdpCorrectionPowerKey: string | undefined;
function resetTdpChecks(): void {
  invalidTdpRecovery = null;
  tdpPending = true; tdpNextCheck = 0; tdpChecksRemaining = 2;
  tdpAppliedIntent = '';
  tdpCeiling = 0; tdpObservedAt = 0; tdpHighSince = 0;
  tdpObservationPowerKey = undefined;
  tdpCorrectionPowerKey = undefined;
}
// Two bounded settle checks cover OEM software that writes after wake. Reuse
// the existing resident task; healthy owners have no periodic hardware probe.
export function requestGamePolicyTdpReconciliation(generation: number): boolean {
  const power = getSharedPowerLifecycle();
  if (!active || powerHeld || !isSharedPowerLifecycleAdmitted(power) ||
      power.generation !== generation || powerGeneration !== generation || generation < lastWakeGeneration) return false;
  const serial = power.suspendSerial;
  const newWake = generation > lastWakeGeneration || (serial !== undefined &&
    lastWakeSuspendSerial !== undefined && serial > lastWakeSuspendSerial);
  if (!newWake) {
    lastWakeSuspendSerial ??= serial;
    return false;
  }
  lastWakeGeneration = generation; lastWakeSuspendSerial = serial;
  // The saved preference is unchanged, but RTSS may have lost it while asleep.
  appliedFrames = ''; frameWakeReloadPending = true; dirty = true;
  epoch += 1; retireWork(); resetTdpChecks(); ensureRetry(); void reconcile();
  return true;
}
function observeTdp(snapshot: MonitorSnapshotView | null): void {
  if (!active || powerHeld || tdpCeiling <= 0 || invalidTdpRecovery) return;
  const power = getSharedPowerLifecycle();
  const powerKey = sharedPowerOperationKey(power);
  if (!powerKey || power?.scopeReadbackPending) return;
  if (powerKey !== tdpObservationPowerKey) {
    tdpObservationPowerKey = powerKey;
    tdpObservedAt = 0;
    tdpHighSince = 0;
  }
  const top = snapshot?.top, now = Date.now(), at = snapshot?.fps?.hardwareObservedAt || top?.ts;
  if (!top || snapshot?.hwDown || top.hwDown || top.cpuPowerValid === false ||
      !monitorProofFresh(top.ts, now, 6000) || !monitorProofFresh(at, now, 6000) || at! > top.ts ||
      typeof top.tdpW !== 'number' || !Number.isFinite(top.tdpW) || top.tdpW < 0) { tdpHighSince = 0; return; }
  if (at! <= tdpObservedAt) return;
  const interrupted = at! - tdpObservedAt > 6000; tdpObservedAt = at!;
  // A registered timer is not evidence that its consumer is progressing.
  // Yield only to a current float owner that actually consumed a recent packet.
  const float = getFloatInfo();
  if (float.enabled && float.tdpOwnerCurrent !== false && monitorProofFresh(float.tdpControlObservedAt, now, 6000)) { tdpHighSince = 0; return; }
  if (top.tdpW <= tdpCeiling + Math.max(3, tdpCeiling * .15)) { tdpHighSince = 0; return; }
  if (!tdpHighSince || interrupted) tdpHighSince = at!;
  if (at! - tdpHighSince < 6000 || now < tdpCorrectionAfter) return;
  tdpCorrectionAfter = now + 30000; tdpHighSince = 0;
  tdpCorrectionPowerKey = powerKey;
  tdpPending = true; tdpNextCheck = 0; tdpChecksRemaining = 0;
  ensureRetry(); void reconcile();
}
function ensureRetry(): void {
  if (active && !powerHeld && (dirty || tdpPending) && !stopRetry) stopRetry = registerScheduledTask(
    'game-policy-runtime-retry', 2000, reconcile, { pauseWhenHidden: false });
}
function scheduleSignature(config: Awaited<ReturnType<typeof loadPerformanceSchedule>>): string {
  const side = powerSourceMode.value;
  const schemes = normalizeControlPowerSchemes(config.powerSchemes);
  // The power-source watcher consumes the remembered choice when that side becomes current.
  const scheme = side ? schemes[side] : schemes;
  return JSON.stringify([config.configured, config.enabled, config.suspended, config.active, config.profiles, config.controls, scheme, normalizeHyperThreadMode(config.hyperThreadPolicy)],(key,value)=>key==='fpsTarget'?undefined:value);
}
async function reconcile(): Promise<void> {
  if (running && runningCurrent?.() === false) retireWork();
  if (!active || powerHeld || running || (!dirty && !tdpPending) || isQuickActionBusy() || isPerformanceScheduleBusy()) return;
  if (!dirty && tdpPending && Date.now() < tdpNextCheck) return;
  return resumeQueue.run(powerGeneration, async ownerCurrent => {
  const generation = epoch;
  const settingsAtStart = getSettingsGeneration();
  const admittedPower = getSharedPowerLifecycle();
  const admittedScope = sharedPowerWriteScope(admittedPower);
  if (!admittedScope || admittedPower?.known !== true) return;
  const game = getPolicyGame();
  const admittedGeneration = powerGeneration;
  const current = () => {
    const power = getSharedPowerLifecycle();
    return ownerCurrent() && active && !powerHeld && generation === epoch && getSettingsGeneration() === settingsAtStart &&
      power?.known === true && isSharedPowerLifecycleAdmitted(power) &&
      power?.generation === admittedGeneration && power.observedNotificationSequence === admittedPower?.observedNotificationSequence &&
      power.suspendSerial === admittedPower?.suspendSerial && power.admissionRevision === admittedPower?.admissionRevision;
  };
  if (!current()) return;
  running = true; runningCurrent = current;
  const gameCurrent = () => current() && isPolicyGameInitialized() && isGameStatusCurrent() &&
    (game ? isCurrentGameTarget(game) : getPolicyGame() === null);
  const reconcileInvalid = async () => {
    const recovery = invalidTdpRecovery, now = Date.now();
    if (!recovery || now < recovery.nextCheck || !current()) return;
    if (getInvalidPerformanceTdpTarget() === null) {
      // Unknown owner/range waits for its original change notification. Do not
      // turn an unavailable cached target into repeated full settings reloads.
      recovery.nextCheck = tdpNextCheck = now + 60000; return;
    }
    recovery.nextCheck = now + 60000;
    if (now >= recovery.nextWrite) {
      const applied = await reconcileInvalidPerformanceTdp(() => current() && invalidTdpRecovery === recovery).catch(() => false);
      if (!current() || invalidTdpRecovery !== recovery) return;
      finishInvalidTdpRecovery(recovery, now, applied);
    }
    tdpNextCheck = recovery.nextCheck;
  };
  try {
    // The invalid-only heartbeat consumes cached target/receipt state. It must
    // not reload settings, CPU topology or power on every slow check.
    if (!dirty && invalidTdpRecovery) { await reconcileInvalid(); return; }
    // Release a retired read from the scheduler without canceling writes that
    // already belong to the performance, frame rate, or affinity owner.
    const acceptReadback = beginSharedPowerLifecycleReadback();
    const lifecycle = await withPolicyReadSignal(signal => powerLifecycle.get(undefined, signal));
    if (!current()) return;
    // Native ingress can advance before the public notification arrives.
    // Let the shared source retire this scope and start the current owner.
    acceptReadback(lifecycle);
    if (!current() || lifecycle.known !== true || !isSharedPowerLifecycleAdmitted(lifecycle) ||
        lifecycle.generation !== admittedScope[0] || lifecycle.suspendSerial !== admittedScope[1] ||
        lifecycle.observedNotificationSequence !== admittedScope[2] || lifecycle.publicationRevision === undefined ||
        lifecycle.publicationRevision !== getSharedPowerLifecycle()?.publicationRevision) return;
    const config = await loadGameCustomConfig('ensure', { requireReady: true });
    if (!current()) return;
    // SMT is applied independently of bank suspension and its hardware checkpoints.
    // Leave the current lease alone and retry if only a display cache is available.
    const schedule = await loadPerformanceSchedule(undefined, undefined, { requireReady: true });
    if (!current()) return;
    observedSchedule = scheduleSignature(schedule);
    const entry = game ? config.entries[gamePolicyKey(game)] : undefined;
    const enabledEntry = entry?.enabled !== false ? entry : undefined;
    followsTemplateDefaults = !enabledEntry && schedule.templateDefaults === true;
    const identity = game ? JSON.stringify([game.pid, game.processCreated, game.path.toLowerCase(), game.identityGeneration ?? 0]) : '';
    // Input-only/display-name edits must not replay CPU/TDP/FPS or process affinity.
    const side = powerSourceMode.value;
    if (!side) return;
    const tdpBank = enabledEntry ? continuousControlsForEntry(enabledEntry, schedule)[side] : continuousControlsFromSchedule(schedule)[side];
    const canOwnTdp = !schedule.suspended && (enabledEntry || schedule.configured);
    tdpCeiling = canOwnTdp ? tdpBank.tdp : 0;
    if (!canOwnTdp) {
      tdpPending = false;
      tdpChecksRemaining = 0;
      tdpCorrectionPowerKey = undefined;
      invalidTdpRecovery = null;
    }
    else if (tdpBank.tdpValid === false) {
      tdpCorrectionPowerKey = undefined;
      invalidTdpRecovery ??= beginInvalidTdpRecovery(Date.now());
      tdpPending = true; tdpNextCheck = invalidTdpRecovery.nextCheck;
    } else invalidTdpRecovery = null;
    const reconcileTdp = async (alreadyApplied = false) => {
      if (invalidTdpRecovery) { await reconcileInvalid(); return; }
      const now = Date.now();
      if (!tdpPending || !current()) return;
      if (tdpCorrectionPowerKey && tdpCorrectionPowerKey !== sharedPowerOperationKey(admittedPower)) {
        tdpPending = false;
        tdpCorrectionPowerKey = undefined;
        return;
      }
      if (now < tdpNextCheck) return;
      const applied = alreadyApplied || await reconcilePerformanceScheduleTdp(current).catch(() => false);
      if (!current()) return;
      if (!applied) { tdpNextCheck = now + 30000; return; }
      if (tdpChecksRemaining <= 0) {
        tdpPending = false;
        tdpCorrectionPowerKey = undefined;
      }
      else { tdpNextCheck = now + (tdpChecksRemaining === 2 ? 3000 : 7000); tdpChecksRemaining -= 1; }
    };
    if (!gameCurrent()) {
      // A dedicated bank may own TDP once the target is confirmed. Preserve
      // the original due time rather than charging a failed write for waiting.
      if (!Object.values(config.entries).some(entry => entry.enabled !== false)) await reconcileTdp();
      if (current()) dirty = false;
      return;
    }
    if (!dirty) { await reconcileTdp(); return; }
    // Settings reads can normalize or repair the file. Only the passive
    // template probe after that transaction can release the scheduler early.
    const globalFrames = await loadGlobalFrameRates(undefined, gameCurrent, () => readPolicyFrameTemplate(gameCurrent), { requireReady: true });
    if (!gameCurrent()) return;
    const frameOwner = enabledEntry ? config.rtss?.[gamePolicyKey(game)] : undefined;
    const frames = dedicatedFrameRatePair(frameOwner, globalFrames);
    // Ownership is part of the lease even when both banks contain identical values.
    // Legacy dedicated entries depend on their own side, not an unrelated global edit.
    const globalBank = schedule.controls?.[side] ?? schedule.profiles[side][schedule.active[side]];
    const controls = enabledEntry ? enabledEntry.controls : schedule.controls;
    const performanceOwner = enabledEntry ? ['dedicated', gamePolicyKey(game!)] : ['global', schedule.configured, schedule.enabled];
    const performanceBank = enabledEntry ? controls?.[side] ?? enabledEntry[side] : globalBank;
    // Positive legacy FPS changes use the independent target-update path; zero crossings
    // must still start/stop the automatic float owner.
    const frameDemand = controls ? frames[side].fps : frames[side].fps > 0;
    const performanceSignature = performanceConsumptionSignature(performanceOwner, identity, side, frameDemand, performanceBank, normalizeControlPowerSchemes(schedule.powerSchemes)[side]);
    // The global preference persists across game events. Only the current
    // process lease changes; a dedicated profile owns its own preference.
    const hyperIntent = enabledEntry
      ? normalizeHyperThreadMode(enabledEntry.hyperThreadPolicyEnabled ? enabledEntry.hyperThreadPolicy : 'default')
      : normalizeHyperThreadMode(schedule.hyperThreadPolicy);
    const coreSignature = JSON.stringify([identity, hyperIntent]);
    let performancePending = false;
    let bankRestoreFailed = false;
    if (!gameCurrent()) return;
    let bankApplied = false;
    if (performanceSignature !== appliedPerformance && performanceSignature !== appliedCpuIntent) {
      if (isQuickActionBusy() || isPerformanceScheduleBusy()) return; // shared owner may have changed during the reads above
      // Restore the current saved owner once when identity/side/bank changes.
      // Matching writer receipts keep ordinary retries free of hardware replay.
      if (!schedule.suspended && (enabledEntry || schedule.configured) && tdpBank.cpuValid !== false) {
        const restored = await withPolicyReadSignal(signal => restorePerformanceScheduleIfConfigured(undefined, {
          automaticOnly: true, restoreRemembered: true, withReceipt: true, ownsPowerRequest: gameCurrent, powerReadSignal: signal,
        })).catch(() => null);
        if (!gameCurrent()) return;
        bankRestoreFailed = restored === null;
        if (restored?.applied) { appliedPerformance = performanceSignature; bankApplied = true; }
        else if (restored?.application && restored.application.cpu !== 'unconfirmed') appliedCpuIntent = performanceSignature;
        else performancePending = true;
      }
      if (!gameCurrent()) return;
    }
    // An explicit UI/Decky writer may have completed this exact owner while
    // the resident was waiting. Consume that receipt once; later settle checks
    // still run, but the commit itself must not be written a second time.
    if (tdpAppliedIntent === performanceSignature) { bankApplied = true; tdpAppliedIntent = ''; }
    // A failed bank remains due for retry; independent frame/SMT owners can proceed.
    if (!bankRestoreFailed) await reconcileTdp(bankApplied);
    if (!gameCurrent()) return;
    const frameSignature=JSON.stringify([identity,side,!!enabledEntry,frameOwner?.enabled,frames[side].fps,frames[side].lastFps]);
    let framePending = false;
    if(frameSignature!==appliedFrames){
      // An unconfirmed apply can still have changed Global before reload failed
      // or the owner retired. Returning to the prior preference must reconcile.
      appliedFrames = '';
      framePending = !await applyIndependentFrameRates(gameCurrent,frameWakeReloadPending,undefined,{
        side, dedicated: !!enabledEntry && frameOwner?.enabled !== false, fps: frames[side].fps, lastFps: frames[side].lastFps,
      }).catch(() => false);
      if(!gameCurrent())return;
      // Keep the frame retry without withholding the independent core-policy update.
      if (!framePending) {
        frameWakeReloadPending=false;
        appliedFrames=frameSignature;
      }
    }
    const retryPending = performancePending || framePending;
    if (coreSignature !== appliedCore) {
      if (coreWritePending) return;
      // Do not replay the same submitted write when IPC loses its receipt.
      if (uncertainCore === coreSignature) { dirty = retryPending; return; }
      const capabilities = await withPolicyReadSignal(detectGameCorePolicy);
      if (!capabilities) return; // failed probe is not permission to drop a lease.
      if (coreSignature === appliedCore && gameCurrent()) { dirty = retryPending; return; }
      // Zero counts also come from an incomplete native topology read. Keep the
      // saved SMT intent pending instead of clearing and acknowledging it.
      if (game && hyperIntent === 'off' && !capabilities.smtAvailable &&
          !(capabilities.smtPhysical > 0 && capabilities.smtLogical === capabilities.smtPhysical)) return;
      const mode = 'default';
      const hyper = capabilities.smtAvailable ? hyperIntent : 'default';
      const power = captureSharedPowerPublicationPermit();
      if (!power || !gameCurrent() || coreWritePending) return;
      coreWritePending = true;
      uncertainCore = '';
      // A new write may change the prior policy before the reply is received.
      appliedCore = '';
      try {
        if (game && (mode !== 'default' || hyper !== 'default')) {
          const result = await applyGameCorePolicy(game, mode, hyper, power.wire, true);
          if (!result.ok || !result.applied) return;
        } else if (!await clearGameCorePolicy(power.wire, undefined, true)) return;
        appliedCore = coreSignature;
      } catch (error) {
        uncertainCore = coreSignature;
        throw error;
      } finally {
        coreWritePending = false;
      }
      if (!gameCurrent()) return;
    }
    if (!gameCurrent()) return;
    dirty = retryPending;
  } catch {
    // Retain state and retry; never manufacture a restore from a failed read.
  } finally {
    if (ownerCurrent()) {
    running = false; runningCurrent = null;
    // An acknowledged policy needs no background wake-up. Busy/power/failure
    // paths leave dirty set and retain their original bounded-rate retry.
    if (!dirty && !tdpPending) { stopRetry?.(); stopRetry = null; }
    else ensureRetry();
    }
  }
  });
}
function invalidate(tdp = false): void { epoch += 1; retireWork(); dirty = true; if (tdp) resetTdpChecks(); ensureRetry(); void reconcile(); }
function requestGamePolicyFrameReconciliation(): void {
  if (!active) return;
  appliedFrames = '';
  invalidate();
}
export function startGamePolicyRuntime(): void {
  if (active) return;
  active = true; dirty = true; powerHeld = true; powerGeneration = 0; powerNotificationSequence = undefined;
  powerSuspendSerial = undefined; powerAdmissionRevision = undefined; lastWakeGeneration = 0; lastWakeSuspendSerial = undefined;
  followsTemplateDefaults = null;
  resetTdpChecks();
  ensureRetry();
  appliedFrames = ''; // A stopped owner cannot acknowledge a later RTSS session.
  frameWakeReloadPending=false;
  setFloatRtssLinked(false);
  stops = [
    onForegroundSmtApplied((target, scope) => {
      const power = sharedPowerWriteScope(getSharedPowerLifecycle()), game = getPolicyGame();
      if (!active || powerHeld || !power || !scope.every((value, index) => value === power[index]) ||
          !game || !isCurrentGameTarget(game) || game.pid !== target.pid || game.processCreated !== target.processCreated ||
          game.path.toLowerCase() !== target.path?.toLowerCase() ||
          (game.identityGeneration ?? 0) !== (target.identityGeneration ?? 0)) return;
      const identity = JSON.stringify([game.pid, game.processCreated, game.path.toLowerCase(), game.identityGeneration ?? 0]);
      appliedCore = JSON.stringify([identity, 'off']);
      uncertainCore = '';
    }),
    onContinuousPerformanceApplied(signature => { if (active) { appliedPerformance = signature; tdpAppliedIntent = signature; } },
      () => { if (active) { appliedPerformance = ''; tdpAppliedIntent = ''; appliedCpuIntent = ''; dirty = true; ensureRetry(); } }),
    onSharedPowerLifecycle(power => {
      if (!active) return;
      const admissionChanged = power.admissionRevision !== powerAdmissionRevision;
      const scopeChanged = power.observedNotificationSequence !== powerNotificationSequence || power.suspendSerial !== powerSuspendSerial ||
        admissionChanged;
      if (admissionChanged && powerAdmissionRevision !== undefined) {
        // A denied admission can recover without a new sleep serial. The
        // resident must ask RTSS to reconcile instead of reusing its old receipt.
        appliedFrames = '';
        dirty = true;
      }
      powerNotificationSequence = power.observedNotificationSequence;
      powerSuspendSerial = power.suspendSerial;
      powerAdmissionRevision = power.admissionRevision;
      if (!isSharedPowerLifecycleAdmitted(power)) {
        if (!powerHeld) epoch += 1;
        powerHeld = true;
        const retry = stopRetry; stopRetry = null;
        retry?.();
        // Aborting the old read can synchronously deliver the next Ready.
        retireWork();
        return;
      }
      const previousGeneration = powerGeneration, wasHeld = powerHeld;
      powerGeneration = power.generation; powerHeld = false;
      if (previousGeneration === 0) {
        lastWakeGeneration = power.generation; lastWakeSuspendSerial = power.suspendSerial;
      } else if (requestGamePolicyTdpReconciliation(power.generation)) return;
      if (wasHeld) {
        ensureRetry();
        if (previousGeneration > 0) void reconcile();
      } else if (scopeChanged && (running || dirty || tdpPending)) {
        // Retire only interrupted work. A new observation is not another wake
        // and cannot reset the original TDP checks, timing or completed owners.
        retireWork(); ensureRetry(); void reconcile();
      }
    }, { observeNotificationSequence: true, observeSuspendSerial: true }),
    subscribeMonitorControlSnapshot(observeTdp),
    subscribePolicyGameStatus(() => invalidate(true)),
    // Revalidating the same game can follow a same-generation observation.
    // Only a new wake or a change of policy should restart TDP settling.
    subscribeGameTargetReadiness(() => invalidate()),
    watch(powerSourceMode,() => invalidate(true)),
    // Late battery classification can change fresh AC defaults from55 to120
    // without an AC/DC transition. Reuse the original bounded reconciliation.
    watch(powerSourceBatteryPresent,() => { if (followsTemplateDefaults !== false) invalidate(true); }),
    onFrameRatesChanged(() => invalidate()),
    onRtssHostReady(requestGamePolicyFrameReconciliation),
    onGameCustomConfigChanged(() => invalidate(true)),
    onPerformanceScheduleChanged((config) => {
      const next = scheduleSignature(config);
      if (next === observedSchedule) return; // our own idempotent save is not a new policy.
      observedSchedule = next; invalidate(true);
    }),
  ];
}
export function stopGamePolicyRuntime(): void {
  invalidTdpRecovery = null;
  active = false; epoch += 1; retireWork(); powerHeld = true; powerGeneration = 0;
  tdpPending = false; tdpCeiling = 0; tdpHighSince = 0;
  tdpCorrectionPowerKey = undefined;
  appliedPerformance = '';
  tdpAppliedIntent = '';
  appliedCpuIntent = '';
  stopRetry?.(); stopRetry = null;
  for (const stop of stops) stop(); stops = [];
}
