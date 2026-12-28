import { APP_VERSION } from '@/version';
import type { PauseRead } from '@/bridge/gameproc';
import { invoke, isNativeRuntime, IpcTimeoutError } from '@/bridge/ipc';
import { PersistentFrontendErrorLog, sanitizeFrontendError, type FrontendErrorRecord } from './repairModel';

const STORAGE_KEY = 'yemancc.frontend-errors.v1';

let reporting = false;

// Fixed counters only. Snapshot construction happens when logs are exported.
// A rejected response/timeout never proves whether Native wrote the payload.
const deliveryChannels = ['frontend-error', 'gamepad-admission', 'controller-preview', 'controller-calibration', 'cpu-ccd-visibility', 'other-trace'] as const;
const deliveryOutcomes = ['native-not-ok', 'response-timeout', 'invoke-rejected', 'sender-exception'] as const;
type DeliveryChannel = typeof deliveryChannels[number];
type DeliveryOutcome = typeof deliveryOutcomes[number];
const deliveryCounts = deliveryChannels.map(() => deliveryOutcomes.map(() => 0));
let failedDiagnosticDeliveries = 0;
const MAX_DIAGNOSTIC_REQUESTS = 32;
const capacityRejectedByChannel = deliveryChannels.map(() => 0);
let inFlightRequests = 0;
const admission = { offeredRequests: 0, admittedRequests: 0, settledRequests: 0,
  capacityRejectedRequests: 0, highWaterRequests: 0 };
const addOne = (value: number): number => Math.min(Number.MAX_SAFE_INTEGER, value + 1);

// Four fixed counters only;no payload/stringification/sender work on input.
// A pass means only this completed session comparison,prior to all action gates.
const overlaySessionEntryCounts = [0, 0, 0, 0];
export function observeGamepadOverlaySessionEntry(active: boolean, rejected: boolean): void {
  const index = active ? (rejected ? 1 : 0) : (rejected ? 3 : 2);
  const value = overlaySessionEntryCounts[index];
  if (value < Number.MAX_SAFE_INTEGER) overlaySessionEntryCounts[index] = value + 1;
}

// Reserve before reading/stringifying a trace payload. The original bridge
// owns timeout and retirement. Capacity has no queue, retry or extra timer.
function sendDiagnostic(channel: DeliveryChannel, command: string, build: () => object): void {
  if (!isNativeRuntime) return;
  admission.offeredRequests = addOne(admission.offeredRequests);
  if (inFlightRequests >= MAX_DIAGNOSTIC_REQUESTS) {
    admission.capacityRejectedRequests = addOne(admission.capacityRejectedRequests);
    const index = deliveryChannels.indexOf(channel);
    capacityRejectedByChannel[index] = addOne(capacityRejectedByChannel[index]);
    failedDiagnosticDeliveries = addOne(failedDiagnosticDeliveries);
    return;
  }
  ++inFlightRequests;
  admission.highWaterRequests = Math.max(admission.highWaterRequests, inFlightRequests);
  admission.admittedRequests = addOne(admission.admittedRequests);
  const release = (): void => {
    --inFlightRequests;
    admission.settledRequests = addOne(admission.settledRequests);
  };
  try {
    const payload = build();
    void invoke<{ ok?: boolean }>(command, payload, { timeoutMs: 1000 }).then(result => {
      try { if (result?.ok !== true) recordDeliveryFailure(channel, 'native-not-ok'); }
      catch { recordDeliveryFailure(channel, 'sender-exception'); }
      finally { release(); }
    }, error => {
      try { recordInvokeFailure(channel, error); }
      finally { release(); }
    });
  } catch {
    recordDeliveryFailure(channel, 'sender-exception');
    release();
  }
}
function recordDeliveryFailure(channel: DeliveryChannel, outcome: DeliveryOutcome): void {
  if (failedDiagnosticDeliveries < Number.MAX_SAFE_INTEGER) ++failedDiagnosticDeliveries;
  const row = deliveryCounts[deliveryChannels.indexOf(channel)];
  const index = deliveryOutcomes.indexOf(outcome);
  if (row[index] < Number.MAX_SAFE_INTEGER) ++row[index];
}
function recordInvokeFailure(channel: DeliveryChannel, error: unknown): void {
  recordDeliveryFailure(channel, error instanceof IpcTimeoutError ? 'response-timeout' : 'invoke-rejected');
}
// A denied profile store must not prevent the Native diagnostic sender loading.
const log = new PersistentFrontendErrorLog((() => {
  try { return typeof window !== 'undefined' ? window.localStorage ?? null : null; }
  catch { recordDeliveryFailure('frontend-error', 'sender-exception'); return null; }
})(), STORAGE_KEY);

// Only committed menu reads, never a pending/retired read or a command outcome.
// Keep the last four changes in this renderer; no logging IPC on the menu path.
type QuickPauseRead = {
  targetReady: boolean; targetPid: number | null; targetCreated: string | null;
  source: NonNullable<PauseRead['markerSource']>; firstMarkerPid: number | null; lastReadUnixMs: number;
};
const quickPauseReads: QuickPauseRead[] = [];
export function observeQuickPauseRead(ready: boolean, target: { pid: number; processCreated: string } | null, state: PauseRead): void {
  try {
    if (!state.markerSource) return;
    const pid = ready && target ? target.pid : null;
    const created = ready && target ? target.processCreated : null;
    const marker = state.firstMarkerPid ?? null;
    const last = quickPauseReads[quickPauseReads.length - 1];
    if (last && last.targetReady === ready && last.targetPid === pid && last.targetCreated === created &&
        last.source === state.markerSource && last.firstMarkerPid === marker) {
      last.lastReadUnixMs = Date.now();
      return;
    }
    quickPauseReads.push({ targetReady: ready, targetPid: pid, targetCreated: created,
      source: state.markerSource, firstMarkerPid: marker, lastReadUnixMs: Date.now() });
    if (quickPauseReads.length > 4) quickPauseReads.shift();
  } catch { /* Diagnostics cannot change menu availability. */ }
}

// The settings page can refuse a request before Native sees it. Count
// renderer stages, never payloads. A retry is also an invocation.
function emptyGateStages() {
  return { noPermit: 0, invoked: 0, retried: 0, powerRejected: 0, otherRejected: 0, opposite: 0, replyUnknown: 0, confirmed: 0 };
}
const gateStages = { enable: emptyGateStages(), disable: emptyGateStages() };
// Keep the legacy eight counters intact. Only complete runtime-only
// receipts belong to this subset of non-power negative replies.
const gateRuntimeOnly = { enable: 0, disable: 0 };
export function observeDetailGateStage(enabled: boolean, stage: keyof ReturnType<typeof emptyGateStages>, runtimeOnly = false): number {
  const direction = enabled ? 'enable' : 'disable';
  const row = gateStages[direction];
  if (stage === 'otherRejected' && runtimeOnly) gateRuntimeOnly[direction] = addOne(gateRuntimeOnly[direction]);
  row[stage] = addOne(row[stage]);
  return row[stage];
}

type GatePowerDecision = 'pending' | 'exiting' | 'missing-proof' | 'scope-unavailable' | 'inactive' | 'unconfirmed' |
  'confirmation-deadline' | 'confirmation-mismatch' | 'scope-changed' | 'revision-not-newer' |
  'revoked' | 'retried' | 'rejected-again';
let lastGatePower: { direction: 'enable' | 'disable'; invocation: number; decision: GatePowerDecision } | undefined;
function refusalStage(value: unknown) {
  return value === 'exiting' || value === 'missing-proof' || value === 'admission-rejected' ||
    value === 'retired-before-write' ? value : 'unspecified';
}
type RefusalStage = ReturnType<typeof refusalStage>;
let lastGateRefusal: { direction: 'enable' | 'disable'; invocation: number; initial: RefusalStage;
  retryInvocation?: number; retry?: RefusalStage } | undefined;
function admissionCause(stage: RefusalStage, value: unknown) {
  if (stage !== 'admission-rejected') return undefined;
  return value === 'snapshot-unavailable' || value === 'generation' || value === 'suspend-serial' ||
    value === 'notification' || value === 'publication' || value === 'registration' ||
    value === 'recheck-unavailable' || value === 'recheck-scope' || value === 'recheck-publication' ||
    value === 'final-check' ? value : undefined;
}
function retirementCause(stage: RefusalStage, value: unknown) {
  if (stage !== 'retired-before-write') return undefined;
  return value === 'missing-binding' || value === 'snapshot-unavailable' || value === 'scope-changed' ||
    value === 'publication-changed' || value === 'revoked' ? value : undefined;
}
type GateCause<T> = { direction: 'enable' | 'disable'; invocation: number;
  initial?: T; retryInvocation?: number; retry?: T };
type GateAdmission = GateCause<ReturnType<typeof admissionCause>>;
type GateRetirement = GateCause<ReturnType<typeof retirementCause>>;
let lastGateAdmission: GateAdmission | undefined;
let lastGateRetirement: GateRetirement | undefined;
export function observeDetailGatePower(enabled: boolean, invocation: number, first?: unknown, cause?: unknown,
                                       retirementReason?: unknown) {
  const observation: NonNullable<typeof lastGatePower> = {
    direction: enabled ? 'enable' : 'disable', invocation, decision: 'pending',
  };
  const refusal: NonNullable<typeof lastGateRefusal> = {
    direction: observation.direction, invocation, initial: refusalStage(first),
  };
  lastGatePower = observation;
  lastGateRefusal = refusal;
  const admission: GateAdmission = { direction: observation.direction, invocation };
  const initial = admissionCause(refusal.initial, cause);
  if (initial) admission.initial = initial;
  lastGateAdmission = admission;
  const retirement: GateRetirement = { direction: observation.direction, invocation };
  const retired = retirementCause(refusal.initial, retirementReason);
  if (retired) retirement.initial = retired;
  lastGateRetirement = retirement;
  // Late completions mutate only their own pair, never the next action.
  return (decision: GatePowerDecision, retryInvocation?: number, retryStage?: unknown, retryCause?: unknown, retryRetirement?: unknown) => {
    observation.decision = decision;
    if (decision === 'rejected-again' && retryInvocation !== undefined) {
      refusal.retryInvocation = retryInvocation;
      refusal.retry = refusalStage(retryStage);
      const finalCheck = retirementCause(refusal.retry, retryRetirement);
      if (finalCheck) {
        retirement.retryInvocation = retryInvocation;
        retirement.retry = finalCheck;
      }
      const retry = admissionCause(refusal.retry, retryCause);
      if (retry) {
        admission.retryInvocation = retryInvocation;
        admission.retry = retry;
      }
    }
  };
}

type GateRecovery = {
  initialInvocation?: number;
  direction: 'enable' | 'disable';
  invocation: number;
  cause: 'timeout' | 'post-failed' | 'native-error' | 'invoke-error' | 'invalid-reply';
  readback: 'on' | 'off' | 'unconfirmed' | 'skipped' | 'timeout' | 'pending';
};
let lastGateRecovery: GateRecovery | undefined;
export function observeDetailGateRecovery(enabled: boolean, cause: GateRecovery['cause'], invocation: number, initialInvocation: number) {
  const direction = enabled ? 'enable' : 'disable';
  const observation: GateRecovery = { direction, invocation, cause, readback: 'pending' };
  if (invocation < Number.MAX_SAFE_INTEGER) observation.initialInvocation = initialInvocation;
  lastGateRecovery = observation;
  // A late read can update its own record only, not a newer failure.
  return (readback: Exclude<GateRecovery['readback'], 'pending'>) => { observation.readback = readback; };
}

export function frontendDiagnosticDeliveryEvidence() {
  return {
    schema: 1, scope: 'current-renderer-module-lifetime;not-native-write-proof',
    failureCount: failedDiagnosticDeliveries, counterLimit: Number.MAX_SAFE_INTEGER,
    channels: deliveryChannels.map((channel, i) => ({ channel,
      counts: Object.fromEntries(deliveryOutcomes.map((outcome, j) => [outcome, deliveryCounts[i][j]])),
      capacityRejectedRequests: capacityRejectedByChannel[i],
    })),
    ...(lastGatePower ? { rendererGatePowerV1: { ...lastGatePower } } : {}),
    ...(lastGateRefusal && (lastGateRefusal.initial !== 'unspecified' ||
        (lastGateRefusal.retry !== undefined && lastGateRefusal.retry !== 'unspecified'))
      ? { rendererGateRefusalV1: { ...lastGateRefusal } } : {}),
    ...(lastGateRetirement && (lastGateRetirement.initial || lastGateRetirement.retry)
      ? { rendererGateRetirementV1: { ...lastGateRetirement } } : {}),
    ...(lastGateAdmission && (lastGateAdmission.initial || lastGateAdmission.retry)
      ? { rendererGateAdmissionV1: { ...lastGateAdmission } } : {}),
    ...(lastGateRecovery ? { rendererGateRecoveryV1: { ...lastGateRecovery } } : {}),
    ...(gateStages.enable.otherRejected || gateStages.disable.otherRejected
      ? { rendererGateRuntimeOnlyV1: { ...gateRuntimeOnly } } : {}),
    rendererGateStagesV1: { enable: { ...gateStages.enable }, disable: { ...gateStages.disable } },
    quickPauseReads: { schema: 1, rows: quickPauseReads.map(row => ({ ...row })) },
    overlaySessionEntry: { schema: 1, counterLimit: Number.MAX_SAFE_INTEGER,
      scope: 'completed-renderer-native-ui-input-session-gate;module-lifetime',
      counts: { activePass: overlaySessionEntryCounts[0], activeReject: overlaySessionEntryCounts[1],
        inactivePass: overlaySessionEntryCounts[2], inactiveReject: overlaySessionEntryCounts[3] },
    },
    senderAdmission: { schema: 1, maxInFlightRequests: MAX_DIAGNOSTIC_REQUESTS,
      inFlightRequests, ...admission },
    snapshotAtomicWithNative: false, nativeWriteOutcome: 'UNKNOWN',
  };
}

function errorParts(error: unknown): { message: string; stack?: string } {
  try {
    if (error instanceof Error) {
      const message = error.message, stack = error.stack;
      if (typeof message !== 'string' || (stack !== undefined && typeof stack !== 'string')) throw new Error('Unreadable diagnostic error');
      return { message, stack };
    }
    return { message: String(error) };
  } catch {
    recordDeliveryFailure('frontend-error', 'sender-exception');
    return { message: 'frontend-error-text-unavailable' };
  }
}

export function reportFrontendError(where: string, error: unknown, extra: Partial<FrontendErrorRecord> = {}): void {
  if (reporting) return;
  reporting = true;
  try {
    const parts = errorParts(error);
    const record = sanitizeFrontendError({
      ts: Date.now(),
      where,
      message: parts.message,
      stack: parts.stack,
      route: typeof window !== 'undefined' ? window.location.hash : undefined,
      build: APP_VERSION,
      ...extra,
    });
    log.append(record);
    // Native owns the durable log in production so it survives a dead or
    // replaced WebView profile. A missing/old native command is expected in
    // browser-only development and must never recurse into error reporting.
    sendDiagnostic('frontend-error', 'diagnostics.frontendError', () => record);
  } catch {
    recordDeliveryFailure('frontend-error', 'sender-exception');
  } finally {
    reporting = false;
  }
}

export function readFrontendErrorLog(): FrontendErrorRecord[] {
  return log.read();
}

// Named state tracing is evidence, not an error and not a localStorage error entry.
// No timer/subscription/control action. Native owns the paths, caps and lane policy.
export function reportFrontendTrace(where: 'gamepad-admission' | 'controller-preview' | 'controller-calibration' | 'cpu-ccd-visibility', detail: Record<string, unknown>): void {
  const channel: DeliveryChannel = deliveryChannels.includes(where) ? where : 'other-trace';
  try {
    sendDiagnostic(channel, 'diagnostics.frontendTrace', () => ({
      where, message: JSON.stringify(detail),
      route: typeof window !== 'undefined' ? window.location?.hash ?? '' : '', build: APP_VERSION,
    }));
  } catch { recordDeliveryFailure(channel, 'sender-exception'); }
}
export function frontendDiagnosticDeliveryFailures(): number { return failedDiagnosticDeliveries; }
