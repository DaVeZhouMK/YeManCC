import { beginSharedPowerLifecycleReadback, getSharedPowerLifecycle, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleReadyConfirmation, isSharedPowerLifecycleAdmitted } from './powerLifecycleState';
import { powerLifecycle } from './api';

// Shared cancellation for trainer preparation, launch and owned CE sessions.
// Shared power owns ordering/reconciliation; this adapter only retires trainer work.
let epoch = 0;
let lastPowerPhase: string | null = null, lastPowerGeneration = 0;
let lastPowerKnown: boolean | null = null, lastPowerAdmitted: boolean | null = null;
let lastPowerNotificationSequence: number | undefined;
let lastPowerSuspendSerial: number | undefined;
let lastPowerAdmissionRevision: number | undefined;
let stopPower: (() => void) | null = null;
const observers = new Set<(event: string) => void>();
const readyObservers = new Map<(event: string) => void, () => void>();
const recheckObservers = new Map<(event: string) => void, () => void>();
const pendingPowerReads = new Set<AbortController>();
let documentState: 'active' | 'cached' | 'retired' = 'active';
let recoveryPending = false, recoveryRevision = 0;
let invalidatingEpoch: number | null = null;
let stopConfirmation: (() => void) | null = null;
function hasHandledReadyScope(): boolean {
  const power = getSharedPowerLifecycle();
  return !!power && isSharedPowerLifecycleAdmitted(power) && !power.scopeReadbackPending &&
    lastPowerAdmitted === true && power.generation === lastPowerGeneration &&
    power.observedNotificationSequence === lastPowerNotificationSequence &&
    power.suspendSerial === lastPowerSuspendSerial && power.admissionRevision === lastPowerAdmissionRevision;
}
function detachPowerReads(): AbortController[] {
  const reads = [...pendingPowerReads];
  pendingPowerReads.clear();
  return reads;
}
function notifyInvalidated(type: string): boolean {
  const owner = ++epoch, revision = recoveryRevision;
  const current = () => owner === epoch && revision === recoveryRevision;
  invalidatingEpoch = owner;
  try {
    for (const read of detachPowerReads()) read.abort();
    for (const observer of [...observers]) {
      if (!current()) break;
      if (!observers.has(observer)) continue;
      try { observer(type); } catch { /* One owner cannot block another's cancellation. */ }
    }
  } finally {
    if (invalidatingEpoch === owner) invalidatingEpoch = null;
  }
  return current();
}
function confirmRecovery(revision: number): void {
  if (documentState !== 'active' || !observers.size || revision !== recoveryRevision) return;
  stopConfirmation = requestSharedPowerLifecycleReadyConfirmation(state => {
    if (documentState !== 'active' || !observers.size || revision !== recoveryRevision || !isSharedPowerLifecycleAdmitted(state)) return;
    recoveryPending = false; stopConfirmation = null; notifyReady();
  });
}
function invalidate(event: Event): void {
  if (documentState !== 'active') return;
  if (event.type === 'pagehide') documentState = (event as PageTransitionEvent).persisted ? 'cached' : 'retired';
  const revision = ++recoveryRevision;
  const release = stopConfirmation;
  stopConfirmation = null;
  recoveryPending = event.type === 'ipc:webview.recovering';
  // Releasing the read can synchronously start a newer recovery.
  release?.();
  if (revision !== recoveryRevision) return;
  notifyInvalidated(event.type);
  if (event.type === 'ipc:webview.recovering') confirmRecovery(revision);
}
function restoreDocument(event: PageTransitionEvent): void {
  if (documentState !== 'cached' || !event.persisted) return;
  documentState = 'active';
  recoveryPending = true;
  const revision = ++recoveryRevision;
  if (!observers.size) {
    window.removeEventListener('pageshow', restoreDocument);
    return;
  }
  confirmRecovery(revision);
}
function notifyReady(callbacks = readyObservers): void {
  if (documentState !== 'active' || recoveryPending) return;
  const owner = epoch, revision = recoveryRevision;
  for (const [observer, ready] of [...callbacks]) {
    if (owner !== epoch || revision !== recoveryRevision || !hasHandledReadyScope()) break;
    if (callbacks.get(observer) !== ready) continue;
    try { ready(); } catch { /* One owner cannot block another's recovery. */ }
  }
}
export function getTrainerLifecycleEpoch(): number { return epoch; }
export function subscribeTrainerLifecycle(observer: (event: string) => void, onConfirmedReady?: () => void, onReadyRecheck?: () => void): () => void {
  const first = !observers.size;
  if (first) {
    if (typeof window !== 'undefined') {
      window.addEventListener('ipc:webview.recovering', invalidate);
      window.addEventListener('pagehide', invalidate);
      window.addEventListener('pageshow', restoreDocument);
    }
    // Subscribe before adding a new owner: an initial Ready replay must not
    // cancel an operation that is only now registering its cancellation hook.
    stopPower = onSharedPowerLifecycle(snapshot => {
      const initial = lastPowerPhase === null;
      const known = snapshot.known !== false, admitted = isSharedPowerLifecycleAdmitted(snapshot);
      const changed = snapshot.phase !== lastPowerPhase || snapshot.generation !== lastPowerGeneration || known !== lastPowerKnown || admitted !== lastPowerAdmitted;
      const scopeChanged = snapshot.observedNotificationSequence !== lastPowerNotificationSequence ||
        snapshot.suspendSerial !== lastPowerSuspendSerial || snapshot.admissionRevision !== lastPowerAdmissionRevision;
      lastPowerPhase = snapshot.phase; lastPowerGeneration = snapshot.generation; lastPowerKnown = known; lastPowerAdmitted = admitted;
      lastPowerNotificationSequence = snapshot.observedNotificationSequence;
      lastPowerSuspendSerial = snapshot.suspendSerial;
      lastPowerAdmissionRevision = snapshot.admissionRevision;
      if (admitted) {
        if (recoveryPending) return; // Only this recovery's fresh read may resume trainer work.
        if (documentState !== 'active') return;
        // A nested native fact can retire this Ready while cancellation is fanning out.
        if ((changed || scopeChanged) && !initial &&
            !notifyInvalidated(changed ? 'ipc:power.resumed' : 'ipc:power.observationChanged')) return;
        notifyReady();
      } else if (changed || scopeChanged) notifyInvalidated(snapshot.phase === 'ready' ? 'ipc:power.pending' : 'ipc:power.' + snapshot.phase);
    }, { observeNotificationSequence: true, observeSuspendSerial: true, onReadyRecheck: () => notifyReady(recheckObservers) });
  }
  observers.add(observer);
  if (onConfirmedReady) readyObservers.set(observer, onConfirmedReady);
  if (onReadyRecheck) recheckObservers.set(observer, onReadyRecheck);
  if (first && recoveryPending) confirmRecovery(recoveryRevision);
  // A new subscriber can arrive before this adapter sees Ready or during cancellation.
  if (documentState === 'active' && !recoveryPending && invalidatingEpoch !== epoch && onConfirmedReady && hasHandledReadyScope()) {
    try { onConfirmedReady(); } catch { /* Preserve the other registered owners. */ }
  }
  requestSharedPowerLifecycleReconcile('trainer-lifecycle');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    observers.delete(observer);
    readyObservers.delete(observer);
    recheckObservers.delete(observer);
    if (!observers.size) {
      // A cleanup callback can register the next owner synchronously.
      const releasePower = stopPower, releaseConfirmation = stopConfirmation;
      const retired = detachPowerReads();
      // The read belongs to the subscription; the need for fresh Ready belongs to the document.
      ++recoveryRevision; stopPower = null; stopConfirmation = null;
      lastPowerPhase = null; lastPowerGeneration = 0; lastPowerKnown = null; lastPowerAdmitted = null; lastPowerNotificationSequence = undefined;
      lastPowerSuspendSerial = undefined;
      lastPowerAdmissionRevision = undefined;
      if (typeof window !== 'undefined') {
        window.removeEventListener('ipc:webview.recovering', invalidate);
        window.removeEventListener('pagehide', invalidate);
        if (documentState !== 'cached') window.removeEventListener('pageshow', restoreDocument);
      }
      releaseConfirmation?.();
      releasePower?.();
      for (const read of retired) read.abort();
    }
  };
}
export class TrainerPowerChangedError extends Error {
  constructor(message: string) { super(message); this.name = 'TrainerPowerChangedError'; }
}
export async function assertTrainerPowerReady(expectedEpoch: number, expectedGeneration?: number, waitForRecovery = false): Promise<number> {
  if (expectedEpoch !== epoch) throw new TrainerPowerChangedError('电源或页面状态已改变，本次修改器操作已取消，请重新打开');
  const denied = () => new TrainerPowerChangedError('电源状态未就绪或已改变，本次修改器操作已取消，请恢复完成后重新打开');
  let readTimeoutMs = 3000;
  if (waitForRecovery && documentState === 'active' && recoveryPending) {
    const deadline = Date.now() + readTimeoutMs;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => reject(denied()), readTimeoutMs);
        stop = subscribeTrainerLifecycle(() => reject(denied()), resolve);
      });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      stop?.();
    }
    readTimeoutMs = deadline - Date.now();
    if (expectedEpoch !== epoch || readTimeoutMs <= 0) throw denied();
  }
  const scope = getSharedPowerLifecycle();
  // A direct read can validate a public scope, but only the shared confirmation can release WebView recovery.
  if (documentState !== 'active' || recoveryPending || (scope && !isSharedPowerLifecycleAdmitted(scope))) throw denied();
  const read = new AbortController();
  pendingPowerReads.add(read);
  const acceptReadback = beginSharedPowerLifecycleReadback({ confirmReady: true });
  const state = await powerLifecycle.get(readTimeoutMs, read.signal).catch(error => {
    if (read.signal.aborted) throw denied();
    throw error;
  }).finally(() => pendingPowerReads.delete(read));
  if (read.signal.aborted || expectedEpoch !== epoch || recoveryPending) throw denied();
  // A preflight can discover a missed boundary; current Ready still belongs to the shared read.
  acceptReadback(state);
  if (expectedEpoch !== epoch || recoveryPending || state.known !== true || !isSharedPowerLifecycleAdmitted(state)) throw denied();
  const current = getSharedPowerLifecycle();
  const matches = (observed: typeof scope) => !observed || (
    isSharedPowerLifecycleAdmitted(observed) && observed.generation === state.generation &&
    state.observedNotificationSequence === observed.observedNotificationSequence && state.suspendSerial === observed.suspendSerial);
  if (!current || current.known !== true || current.scopeReadbackPending ||
      state.publicationRevision === undefined || state.publicationRevision !== current.publicationRevision ||
      state.suspendSerial === undefined || state.observedNotificationSequence === undefined ||
      !Number.isSafeInteger(state.generation) || state.generation <= 0 ||
    expectedGeneration !== undefined && expectedGeneration !== state.generation ||
      (scope && scope.admissionRevision !== current.admissionRevision) || !matches(scope) || !matches(current)) {
    throw denied();
  }
  return state.generation;
}
