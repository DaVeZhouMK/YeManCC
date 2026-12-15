import { detectedGameName, isGameStatusCurrent, isCurrentGameTarget, subscribeGameTargetReadiness, type DetectedGame } from './gamedetect';
import { getPolicyGame, subscribePolicyGameStatus } from './gamePolicyTarget';
import { canAutoPrepareTrainer, getGameTrainerState, getReadyGameTrainer, restoreReadyGameTrainer, subscribeGameTrainerState, trainerTaskKey } from './gameTrainer';
import { getSettingsGeneration } from './settingsRepository';
import { subscribeTrainerLifecycle } from './trainerLifecycle';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from './powerLifecycleState';

const RECOVERY_POLL_MS = 5000;
type RecoveryPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
let leases = 0;
let stopShared: (() => void) | null = null;
let refreshShared: (() => void) | null = null;
function identity(game: DetectedGame | null): string {
  return game ? JSON.stringify([trainerTaskKey(detectedGameName(game), game.path), game.pid, game.processCreated, game.identityGeneration ?? 0]) : '';
}
// Decky requests a one-off consistency check from the resident owner. It owns no timer.
export function refreshGameTrainerRecovery(): void { refreshShared?.(); }
// The existing preparation owner pushes state changes. Only an unresolved result
// needs local receipt polling. A wake can retry its first transient read fault once.
export function startGameTrainerRecovery(): () => void {
  if (leases++ === 0) {
    // A new owner must wait for the same admission as an already paused owner.
    let stopped = false, paused = true, epoch = 0, misses = 0, recoveryKey = '', cacheFaulted = false;
    let wakeReadRetry = false, wakeReadDebt = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    let checking: { identity: string; generation: number; continuedWake: boolean; rechecked: boolean; permit: RecoveryPermit } | null = null;
    const recover = (continuedWake = false) => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      // Display may retain a game while discovery is unknown. Do not turn that
      // state into a local restore or discard an already confirmed receipt.
      if (stopped || paused || !isGameStatusCurrent()) { ++epoch; checking = null; return; }
      const target = getPolicyGame(), generation = getSettingsGeneration();
      if (stopped || !target || !Number.isSafeInteger(target.pid) || target.pid <= 0 || !/^[1-9][0-9]*$/.test(target.processCreated)
        || !isCurrentGameTarget(target) || !canAutoPrepareTrainer(detectedGameName(target), target.path) || getReadyGameTrainer(detectedGameName(target), target.path, target)) {
        ++epoch; checking = null; misses = 0; recoveryKey = ''; cacheFaulted = false; wakeReadDebt = ''; return;
      }
      // Preparation already owns its request polling and will push every state.
      const preparation = getGameTrainerState(detectedGameName(target), target.path);
      if (['queued', 'searching', 'downloading'].includes(preparation?.state || '')) {
        ++epoch; checking = null; return;
      }
      const selected = identity(target), key = JSON.stringify([selected, generation]);
      if (key !== recoveryKey) { recoveryKey = key; misses = 0; cacheFaulted = false; wakeReadDebt = ''; }
      if (cacheFaulted) return;
      if (checking?.identity === selected && checking.generation === generation && checking.permit.current()) return;
      const permit = captureSharedPowerPublicationPermit();
      if (!permit?.current()) { ++epoch; checking = null; return; }
      const retryReadFault = wakeReadRetry;
      wakeReadRetry = false;
      let retry = false, readFault = false;
      const observed = ++epoch;
      const attempt = checking = { identity: selected, generation, continuedWake, rechecked: false, permit };
      const isCurrent = () => !stopped && !paused && permit.current() && epoch === observed && generation === getSettingsGeneration()
        && isGameStatusCurrent() && isCurrentGameTarget(target) && identity(getPolicyGame()) === selected;
      void restoreReadyGameTrainer(detectedGameName(target), target.path, {
        processTarget: target, isTargetCurrent: isCurrent,
        onCacheFault: (fault) => {
          if (!isCurrent()) return;
          readFault = fault === 'read';
          retry = retryReadFault && readFault;
          cacheFaulted = !retry;
        },
      }).catch(() => { if (isCurrent()) cacheFaulted = true; }).finally(() => {
          if (!isCurrent()) return;
          checking = null;
          if (cacheFaulted && continuedWake && readFault) {
            if (attempt.rechecked) { cacheFaulted = false; recover(true); }
            else wakeReadDebt = key;
            return;
          }
          if (cacheFaulted) return;
          if (retry) { recover(true); return; }
          const current = getPolicyGame();
          const state = current && getGameTrainerState(detectedGameName(current), current.path);
          // A known terminal answer waits for an owner event or a Decky recheck.
          if (current && !getReadyGameTrainer(detectedGameName(current), current.path, current)
            && !['unavailable', 'budget-limited', 'cancelled'].includes(state?.state || '')) {
            const delay = Math.min(60000, RECOVERY_POLL_MS * 2 ** Math.min(misses++, 4));
            timer = setTimeout(recover, delay);
          }
        });
    };
    const refresh = () => { misses = 0; cacheFaulted = false; wakeReadDebt = ''; recover(); };
    refreshShared = refresh;
    const stopLifecycle = subscribeTrainerLifecycle(() => {
      if (!paused) wakeReadRetry = !cacheFaulted;
      wakeReadDebt = '';
      paused = true;
      ++epoch; checking = null;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }, () => { if (paused) { paused = false; refresh(); } }, () => {
      if (stopped || paused || !isGameStatusCurrent()) return;
      const selected = identity(getPolicyGame()), generation = getSettingsGeneration();
      if (checking?.continuedWake && checking.identity === selected && checking.generation === generation) checking.rechecked = true;
      else if (selected && wakeReadDebt === JSON.stringify([selected, generation])) {
        wakeReadDebt = ''; cacheFaulted = false; recover(true);
      }
    });
    const stopPowerPublication = onSharedPowerLifecycle(() => {
      const attempt = checking;
      if (attempt && !attempt.permit.current()) recover(attempt.continuedWake);
    }, { observePublicationRevision: true });
    let receivedInitial = false;
    const stopGame = subscribePolicyGameStatus(() => { receivedInitial = true; recover(); });
    const stopTrainer = subscribeGameTrainerState(() => recover());
    const stopReadiness = subscribeGameTargetReadiness(() => recover());
    window.addEventListener('ui-settings:changed', refresh);
    if (!receivedInitial) recover();
    stopShared = () => {
      stopped = true; ++epoch; refreshShared = null;
      if (timer !== null) clearTimeout(timer);
      stopGame(); stopTrainer(); stopReadiness(); stopPowerPublication(); stopLifecycle();
      window.removeEventListener('ui-settings:changed', refresh);
    };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--leases === 0) { stopShared?.(); stopShared = null; }
  };
}
