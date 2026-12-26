import { fs } from './api';
import { invoke, IpcPostError, IpcRemoteError, isNativeRuntime, on, type InvokeOptions } from './ipc';
import { detectGame, getCurrentGame, isCurrentGameTarget, type GameTargetIdentity } from './gamedetect';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope } from './powerLifecycleState';
import type { TaskPower } from './yeman';

export interface GameCtlResult {
  ok: boolean;
  okCount: number;
  failCount: number;
  msgs: string[];
}

interface SuspendedProcessIdentity {
  pid: number;
  processCreated?: string;
}

const SUSPEND_STATE = 'C:\\SOFT\\YeMan\\PowerControl\\Sleep\\quickapp_suspended.json';
const manualPauseMarkerPath = (pid: number) => `C:\\SOFT\\YeMan\\PowerControl\\Sleep\\manual-suspended\\${pid}.txt`;
const PAUSE_RECORD_READ_TIMEOUT_MS = 5000;
const MANUAL_PAUSE_TIMEOUT_MS = 8000;
const RESUME_RECONCILE_DELAYS_MS = [500, 1500, 4000] as const;
export const QUICKAPP_SUSPENDED_EVENT = 'quickapp:suspended-state';

function emitSuspendedState(suspended?: boolean): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(QUICKAPP_SUSPENDED_EVENT, { detail: suspended === undefined ? undefined : { suspended } }));
  }
}

let controlQueue = Promise.resolve();

function withControlLock<T>(operation: () => Promise<T>): Promise<T> {
  const next = controlQueue.then(operation, operation);
  controlQueue = next.then(() => undefined, () => undefined);
  return next;
}

type GameControlTarget = GameTargetIdentity & { path: string; identityGeneration: number };
function captureGameControlTarget(pid: number, birth: string | undefined, expected?: GameTargetIdentity): GameControlTarget | null {
  const target = expected ?? getCurrentGame();
  if (!target || target.pid !== pid || !target.path || !target.identityGeneration ||
      !Number.isSafeInteger(target.identityGeneration) || target.identityGeneration <= 0 ||
      !target.processCreated || birth !== undefined && target.processCreated !== birth || !isCurrentGameTarget(target)) return null;
  return { pid: target.pid, processCreated: target.processCreated, path: target.path, identityGeneration: target.identityGeneration };
}
function staleGameControl(): GameCtlResult {
  return { ok: false, okCount: 0, failCount: 1, msgs: ['游戏目标已变化或暂未确认，本次操作已取消，请重试。'] };
}

type ResumeResult = { resumed?: number; failedPids?: number[]; stalePids?: number[]; recoveryPending?: boolean;
  confirmationPendingPids?: number[] };
function isResumeResult(value: ResumeResult | undefined): value is ResumeResult {
  return !!value && Array.isArray(value.failedPids) && Array.isArray(value.stalePids) && Number.isInteger(value.resumed);
}
type ResumeOwner = {
  id: string;
  powerRevision: number;
  terminalCacheOptional: boolean;
  raw: string | undefined;
  settle: (result: ResumeResult) => ResumeSettlement;
  settlement?: ResumeSettlement;
  observeAgain?: boolean;
  observing?: boolean;
  statusRead?: AbortController;
  settlementReply?: AbortController;
  reconcileTimer?: ReturnType<typeof setTimeout>;
  receiptReads?: number;
  receiptRetryPending?: boolean;
  settlementRetries?: number;
  settlementRetryPending?: boolean;
  confirmedRetryStage?: 'receiptReads' | 'settlementRetries';
  confirmedReceiptRetryActive?: boolean;
  confirmedRetryUsed?: boolean;
  stop: () => void;
};
type ResumeSettlement = { result: GameCtlResult; record?: { raw: string | null; suspended: boolean }; refreshSuspendedState?: boolean };
let pendingResume: ResumeOwner | null = null;

function unsettledResume(message = '继续游戏的结果尚未确认，已保留暂停记录'): GameCtlResult {
  return { ok: false, okCount: 0, failCount: 1, msgs: [message] };
}

function releaseResume(owner: ResumeOwner): void {
  if (pendingResume === owner) pendingResume = null;
  owner.statusRead?.abort();
  owner.settlementReply?.abort();
  cancelResumeReconcile(owner);
  owner.stop();
}

function resumePowerScope(power = getSharedPowerLifecycle()): string | undefined {
  return sharedPowerOperationKey(power);
}

function cancelResumeReconcile(owner: ResumeOwner): void {
  if (owner.reconcileTimer === undefined) return;
  clearTimeout(owner.reconcileTimer);
  owner.reconcileTimer = undefined;
}

function scheduleResumeReconcile(owner: ResumeOwner): void {
  if (pendingResume !== owner || owner.reconcileTimer !== undefined) return;
  const scope = resumePowerScope();
  const stage = owner.settlement ? 'settlementRetries' : 'receiptReads';
  const attempt = owner[stage] ?? 0;
  const delay = RESUME_RECONCILE_DELAYS_MS[attempt];
  if (!scope) return;
  if (delay === undefined) {
    if (owner.confirmedRetryStage === stage &&
        !(stage === 'receiptReads' ? owner.confirmedReceiptRetryActive : owner.confirmedRetryUsed)) {
      owner.confirmedRetryStage = undefined;
      if (stage === 'receiptReads') owner.confirmedReceiptRetryActive = true;
      // Keep the original one-shot budget for pause-record writes.
      owner.confirmedRetryUsed = true;
      reconcilePendingGameResume(owner);
    }
    return;
  }
  // Retry only the receipt read or the original compare-and-set, never game.resume.
  owner.reconcileTimer = setTimeout(() => {
    owner.reconcileTimer = undefined;
    if (pendingResume !== owner || resumePowerScope() !== scope) return;
    if (stage === 'receiptReads') owner.receiptRetryPending = true;
    else owner.settlementRetryPending = true;
    reconcilePendingGameResume(owner);
  }, delay);
}

async function settlePauseRecord(expected: string | undefined, raw: string | null, signal?: AbortSignal): Promise<string | undefined> {
  return invoke<string>('game.pauseRecord.settle', { expected: expected ?? null, raw },
    { timeoutMs: PAUSE_RECORD_READ_TIMEOUT_MS, signal }).catch(() => undefined);
}

async function finishPendingResume(owner: ResumeOwner): Promise<GameCtlResult> {
  const { result, record, refreshSuspendedState } = owner.settlement!;
  if (record) {
    const power = getSharedPowerLifecycle();
    if (power && !isSharedPowerLifecycleAdmitted(power)) return unsettledResume();
    const revision = owner.powerRevision;
    const reply = owner.settlementReply = new AbortController();
    const commit = await settlePauseRecord(owner.raw, record.raw, reply.signal);
    if (owner.settlementReply === reply) owner.settlementReply = undefined;
    // Native may have completed before revocation. Keep the same CAS for
    // readback under the new scope rather than publishing an old menu state.
    if (pendingResume !== owner || revision !== owner.powerRevision || reply.signal.aborted) return unsettledResume();
    if (owner.settlementRetryPending) {
      owner.settlementRetryPending = false;
      owner.settlementRetries = (owner.settlementRetries ?? 0) + 1;
    }
    if (commit === 'changed') {
      releaseResume(owner);
      // The saved pause changed elsewhere; ask the menu to reread its current target.
      emitSuspendedState();
      return unsettledResume('暂停记录已变化，已保留当前记录');
    }
    if (commit !== 'committed') {
      scheduleResumeReconcile(owner);
      return unsettledResume('游戏恢复已返回，暂停记录尚未确认');
    }
  }
  releaseResume(owner);
  if (record) emitSuspendedState(record.suspended);
  else if (refreshSuspendedState) emitSuspendedState(false);
  return result;
}

async function readPendingResume(owner: ResumeOwner): Promise<GameCtlResult> {
  const power = getSharedPowerLifecycle();
  if (pendingResume !== owner || (power && !isSharedPowerLifecycleAdmitted(power))) return unsettledResume();
  cancelResumeReconcile(owner);
  if (owner.settlement) return finishPendingResume(owner);
  const revision = owner.powerRevision;
  const read = new AbortController();
  owner.statusRead = read;
  const status = await invoke<{ requestId?: string; state?: string; result?: ResumeResult; error?: string }>(
    'game.resume.status', { requestId: owner.id }, { timeoutMs: 2000, signal: read.signal }).catch(() => null);
  if (owner.statusRead === read) {
    owner.statusRead = undefined;
    owner.confirmedReceiptRetryActive = false;
  }
  if (pendingResume !== owner || revision !== owner.powerRevision || read.signal.aborted) return unsettledResume();
  if (owner.receiptRetryPending) {
    owner.receiptRetryPending = false;
    owner.receiptReads = (owner.receiptReads ?? 0) + 1;
  }
  if (status?.requestId !== owner.id || status.state === 'queued' || status.state === 'running') {
    scheduleResumeReconcile(owner);
    return unsettledResume();
  }
  if (status.state === 'unknown') {
    releaseResume(owner);
    return unsettledResume('原恢复结果不可用，已保留暂停记录，可重新确认后重试');
  }
  if (status.state !== 'completed') {
    scheduleResumeReconcile(owner);
    return unsettledResume();
  }
  if (typeof status.error === 'string') {
    releaseResume(owner);
    return unsettledResume(status.error);
  }
  const result = status.result;
  if (!isResumeResult(result)) {
    scheduleResumeReconcile(owner);
    return unsettledResume();
  }
  owner.confirmedRetryStage = undefined;
  owner.settlement = owner.settle(result);
  return finishPendingResume(owner);
}

async function reconcileBeforeOtherGameControl(owner: ResumeOwner): Promise<GameCtlResult> {
  if (!resumePowerScope()) return unsettledResume();
  // Give a lost cache write acknowledgement one last read on manual demand.
  const result = await reconcileResumeForManualControl(owner);
  return unsettledResume(result.ok ? '上次继续游戏的结果已确认，请再次操作' : result.msgs.join('；'));
}

async function reconcileResumeForManualControl(owner: ResumeOwner): Promise<GameCtlResult> {
  const scope = resumePowerScope();
  const revision = owner.powerRevision;
  const result = await readPendingResume(owner);
  const cleanup = owner.settlement?.record;
  if (pendingResume === owner && scope && scope === resumePowerScope() && revision === owner.powerRevision &&
      owner.terminalCacheOptional && cleanup?.raw === null && !cleanup.suspended &&
      (owner.settlementRetries ?? 0) >= RESUME_RECONCILE_DELAYS_MS.length) {
    // Native completed the directory recovery. Its compatibility cache may
    // be permanently unwritable. Stop holding subsequent game controls.
    releaseResume(owner);
    emitSuspendedState();
    return owner.settlement!.result;
  }
  return result;
}

function reconcilePendingGameResume(owner: ResumeOwner): void {
  if (pendingResume !== owner || !resumePowerScope()) return;
  owner.observeAgain = true;
  if (owner.observing) return;
  owner.observing = true;
  void withControlLock(async () => {
    if (pendingResume !== owner) return;
    owner.observeAgain = false;
    if (!resumePowerScope()) return;
    await readPendingResume(owner);
  }).catch(() => {}).finally(() => {
    owner.observing = false;
    // A Ready or completion arriving during an old read owns one follow-up.
    if (owner.observeAgain) reconcilePendingGameResume(owner);
  });
}

type ResumeSubmissionPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;

async function submitGameResume(pids: SuspendedProcessIdentity[], raw: string | undefined,
  settle: ResumeOwner['settle'], permit: ResumeSubmissionPermit, preserveUnsentFallback = false, quickMenu = false): Promise<GameCtlResult> {
  if (!permit.current()) return staleGameControl();
  const owner: ResumeOwner = { id: crypto.randomUUID(), powerRevision: 0,
    terminalCacheOptional: quickMenu && pids.length === 0, raw, settle, stop: () => {} };
  pendingResume = owner;
  let commandReply: AbortController | undefined = new AbortController();
  let completionSeen = false;
  const stopCompletion = on<{ requestId?: string }>('game.resume.completed', receipt => {
    if (completionSeen || receipt?.requestId !== owner.id) return;
    completionSeen = true;
    // Native saves the receipt before this notice. A status read begun before
    // completion can still be pending or carry an older snapshot.
    if (owner.statusRead) {
      owner.statusRead.abort();
      reconcilePendingGameResume(owner);
    } else if (commandReply) commandReply.abort();
    else reconcilePendingGameResume(owner);
  });
  const initialPower = getSharedPowerLifecycle();
  let admittedBoundary = sharedPowerWriteScope(initialPower);
  let admittedRevision = initialPower?.admissionRevision ?? 0;
  let previousScope = resumePowerScope(initialPower);
  const stopPower = onSharedPowerLifecycle(power => {
    const admitted = sharedPowerWriteScope(power);
    const scope = resumePowerScope(power);
    const changed = scope !== previousScope;
    previousScope = scope;
    if (!changed) return;
    if (admitted) {
      const revision = power.admissionRevision ?? 0;
      // A confirmed new sleep boundary gives the original request a fresh
      // bounded readback. Keep the previous boundary through admission loss.
      if (admittedBoundary && (admitted[0] > admittedBoundary[0] ||
          admitted[0] === admittedBoundary[0] && admitted[1] > admittedBoundary[1])) {
        owner.receiptReads = 0;
        owner.settlementRetries = 0;
        owner.confirmedRetryUsed = false;
      } else if (revision > admittedRevision) {
        // A same-scope Ready can replace the denial during notification fanout.
        // Renew exhausted checks only; an interrupted retry keeps its slot.
        const stage = owner.settlement ? 'settlementRetries' : 'receiptReads';
        if ((owner[stage] ?? 0) >= RESUME_RECONCILE_DELAYS_MS.length) {
          owner[stage] = 0;
          owner.confirmedRetryUsed = false;
        }
      }
      admittedBoundary = admitted;
      admittedRevision = revision;
    }
    ++owner.powerRevision;
    // A wait retired by power never spent its scheduled observation or settlement retry.
    owner.receiptRetryPending = false;
    owner.settlementRetryPending = false;
    owner.confirmedRetryStage = undefined;
    owner.confirmedReceiptRetryActive = false;
    // Retire only the local waits. The original Native request keeps its receipt.
    owner.statusRead?.abort();
    owner.settlementReply?.abort();
    cancelResumeReconcile(owner);
    // A pending submission will switch directly to the readback in its own
    // control slot. Queue a successor only after that first wait has returned.
    if (commandReply) commandReply.abort();
    else if (scope) reconcilePendingGameResume(owner);
  }, { observeSuspendSerial: true, observeNotificationSequence: true, onReadyRecheck: power => {
    if (pendingResume !== owner ||
        !previousScope || previousScope !== resumePowerScope(power) || previousScope !== resumePowerScope()) return;
    const stage = owner.settlement ? 'settlementRetries' : 'receiptReads';
    if (stage === 'receiptReads' ? owner.confirmedReceiptRetryActive : owner.confirmedRetryUsed) return;
    const attempts = owner[stage] ?? 0;
    // Keep an early confirmation for this stage without skipping normal retries.
    // Only exhaustion can spend it on the original operation.
    owner.confirmedRetryStage = stage;
    if (!commandReply && attempts >= RESUME_RECONCILE_DELAYS_MS.length) scheduleResumeReconcile(owner);
  } });
  owner.stop = () => { stopCompletion(); stopPower(); };
  const revision = owner.powerRevision;
  let result: ResumeResult;
  try {
    if (!permit.current() || commandReply.signal.aborted) {
      releaseResume(owner);
      return staleGameControl();
    }
    result = await invoke<ResumeResult>('game.resume', { pids, requestId: owner.id, ...permit.wire, ...(quickMenu ? { quickMenu } : {}) }, { timeoutMs: 8000, signal: commandReply.signal });
  } catch (error) {
    if (error instanceof IpcPostError) {
      if (preserveUnsentFallback) {
        owner.settlement = settle({ resumed: 0, failedPids: [], stalePids: [], recoveryPending: true });
        return finishPendingResume(owner);
      }
      releaseResume(owner);
      return unsettledResume(error.message);
    }
    if (revision !== owner.powerRevision) {
      return resumePowerScope() ? readPendingResume(owner) : unsettledResume();
    }
    if (!(error instanceof IpcRemoteError)) return readPendingResume(owner);
    releaseResume(owner);
    return unsettledResume(error.message);
  } finally { commandReply = undefined; }
  if (revision !== owner.powerRevision) {
    // Only current readback may settle a command that crossed a power boundary.
    return resumePowerScope() ? readPendingResume(owner) : unsettledResume();
  }
  if (!isResumeResult(result)) return readPendingResume(owner);
  owner.settlement = settle(result);
  return finishPendingResume(owner);
}

export async function suspendGame(
  rootPid: number,
  name: string,
  processCreated?: string,
  expectedTarget?: GameTargetIdentity,
  quickMenu = false,
  originalPower?: TaskPower,
): Promise<GameCtlResult> {
  const captured = captureGameControlTarget(rootPid, processCreated, expectedTarget);
  const scope = resumePowerScope();
  const powerCurrent = (power = getSharedPowerLifecycle()) => {
    try { originalPower?.check(); } catch { return false; }
    return !!scope && resumePowerScope(power) === scope;
  };
  return withControlLock(async () => {
    if (!captured || !powerCurrent() || !isCurrentGameTarget(captured)) return staleGameControl();
    if (pendingResume) return reconcileBeforeOtherGameControl(pendingResume);
    // A power change retires this reply wait; Native owns any posted pause.
    const reply = new AbortController();
    const stopPower = onSharedPowerLifecycle(power => {
      if (!powerCurrent(power)) reply.abort();
    }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: !!originalPower });
    if (reply.signal.aborted || !powerCurrent()) {
      stopPower();
      return staleGameControl();
    }
    const nativeResult = await invoke<{
      paused?: boolean;
      pids?: number[];
      failedPids?: number[];
      processes?: SuspendedProcessIdentity[];
      okCount?: number;
      failCount?: number;
      name?: string;
      path?: string;
    }>('game.suspend', {
      pid: captured.pid, processCreated: captured.processCreated,
      path: captured.path, identityGeneration: captured.identityGeneration,
      ...(originalPower ? { powerScope: originalPower.powerScope, powerPublicationRevision: originalPower.publicationRevision } : {}),
      ...(quickMenu ? { quickMenu } : {}),
    }, { timeoutMs: MANUAL_PAUSE_TIMEOUT_MS, signal: reply.signal }).catch(() => undefined).finally(stopPower);
    if (reply.signal.aborted || !powerCurrent() || !isCurrentGameTarget(captured)) return staleGameControl();
    if (!nativeResult) return unsettledResume('暂停结果尚未确认，正在重新读取当前游戏状态');
    const nativeOkCount = Number(nativeResult?.okCount) || 0;
    const nativeFailCount = Number(nativeResult?.failCount) || 0;
    const nativeMessages: string[] = [];
    if (!nativeResult?.paused) {
      nativeMessages.push(`${name || '当前游戏'} 主进程未能暂停，请确认权限或进程状态`);
      return { ok: false, okCount: nativeOkCount, failCount: Math.max(1, nativeFailCount), msgs: nativeMessages };
    }
    if (nativeFailCount > 0) nativeMessages.push('当前游戏进程暂停失败，可稍后重试');
    // Match the requested game instance explicitly. A Steam launcher or any
    // other returned member must never become the saved pause owner by order.
    const returnedPids = Array.isArray(nativeResult.pids) ? nativeResult.pids : [];
    const returnedProcesses = Array.isArray(nativeResult.processes) ? nativeResult.processes : [];
    const matches = returnedProcesses.filter(process => process?.pid === rootPid);
    const confirmed = matches.length === 1 ? matches[0] : undefined;
    const validBirth = confirmed?.processCreated !== undefined &&
      typeof confirmed.processCreated === 'string' && /^[1-9][0-9]*$/.test(confirmed.processCreated);
    const validReceipt = Number.isSafeInteger(rootPid) && rootPid > 0 &&
      returnedPids.filter(pid => pid === rootPid).length === 1 &&
      (returnedProcesses.length === 0 || matches.length === 1 && validBirth) &&
      (!processCreated || !confirmed || confirmed.processCreated === String(processCreated));
    if (!validReceipt) {
      // Native markers retain any actual pause debt. Do not overwrite a prior
      // frontend record or claim another PID was this game's confirmed pause.
      return { ok: false, okCount: 0, failCount: Math.max(1, nativeFailCount),
        msgs: ['暂停回执与当前游戏进程不一致，已保留原恢复记录，请重试恢复。'] };
    }
    // Native owns both the pause and its record. A late renderer receipt cannot republish it.
    emitSuspendedState(true);
    return { ok: true, okCount: nativeOkCount, failCount: nativeFailCount, msgs: nativeMessages };
  });
}

export async function resumeGame(preflight?: AbortSignal, expectedTarget?: GameTargetIdentity, quickMenu = false): Promise<GameCtlResult> {
  const target = expectedTarget && captureGameControlTarget(expectedTarget.pid, expectedTarget.processCreated, expectedTarget);
  const permit = captureSharedPowerPublicationPermit(getSharedPowerLifecycle);
  return withControlLock(async () => {
    if (pendingResume) return reconcileResumeForManualControl(pendingResume);
    if (expectedTarget && (!target || !isCurrentGameTarget(target))) return staleGameControl();
    if (!permit?.current() || preflight?.aborted) return staleGameControl();
    const read = new AbortController();
    const abortRead = () => read.abort();
    const stopPower = onSharedPowerLifecycle(() => {
      if (!permit.current()) abortRead();
    }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
    preflight?.addEventListener('abort', abortRead, { once: true });
    if (preflight?.aborted || !permit.current()) abortRead();
    const stopPreflight = () => {
      stopPower();
      preflight?.removeEventListener('abort', abortRead);
    };
    try {
      return await resumeGameFromRecord(read.signal, permit, target, stopPreflight, quickMenu);
    } finally {
      stopPreflight();
    }
  });
}

async function resumeGameFromRecord(preflight: AbortSignal, permit: ResumeSubmissionPermit,
  target: GameControlTarget | null | undefined, stopPreflight: () => void, quickMenu: boolean): Promise<GameCtlResult> {
    const current = () => !preflight.aborted && permit.current() && (!target || isCurrentGameTarget(target));
    const submit = (pids: SuspendedProcessIdentity[], raw: string | undefined,
        settle: ResumeOwner['settle'], preserveUnsentFallback = false) => {
      if (!current()) return Promise.resolve(staleGameControl());
      stopPreflight();
      return submitGameResume(pids, raw, settle, permit, preserveUnsentFallback, quickMenu);
    };
    const resumeFromNativeMarkers = (savedRaw: string | undefined, corruptRaw?: string): Promise<GameCtlResult> =>
      submit([], savedRaw, fallback => {
      const resumed = Number(fallback?.resumed) || 0;
      const failedPids = 'failedPids' in fallback && Array.isArray(fallback.failedPids)
        ? [...new Set(fallback.failedPids.filter((pid) => Number.isInteger(pid) && pid > 0))]
        : [];
      const pending = fallback.recoveryPending === true || failedPids.length > 0;
      if (pending) {
        // PID-only retry records still require the authoritative native marker.
        // Preserve malformed original bytes inside the recoverable record.
        const raw = JSON.stringify({
          root: failedPids[0] || 0,
          pids: failedPids,
          processes: failedPids.map((pid) => ({ pid })),
          recoveryPending: true,
          ...(corruptRaw !== undefined ? { recoveryOriginalRaw: corruptRaw } : {}),
          ts: Date.now(),
        });
        const failCount = Math.max(1, failedPids.length);
        return { record: { raw, suspended: true },
          result: { ok: resumed > 0, okCount: resumed, failCount, msgs: ['恢复尚未完成，已保留记录，可重试'] } };
      }
      return {
        record: { raw: null, suspended: false },
        result: { ok: resumed > 0, okCount: resumed, failCount: 0,
          msgs: resumed > 0 ? [] : [corruptRaw !== undefined ? '暂停状态损坏，已清除' : '没有已暂停的游戏'] },
      };
    }, true);
    // A sleeping renderer can retire these reads, but an already dispatched
    // resume and its record updates must keep their place in the control queue.
    if (!current()) return staleGameControl();
    let raw: string | undefined;
    try {
      if (await fs.exists(SUSPEND_STATE, PAUSE_RECORD_READ_TIMEOUT_MS, preflight) && current()) {
        raw = await fs.readTextFile(SUSPEND_STATE, undefined, { timeoutMs: PAUSE_RECORD_READ_TIMEOUT_MS, signal: preflight });
      }
    }
    catch (error) {
      if (!current()) return staleGameControl();
      if (quickMenu && !target) {
        // A denied, oversized or transiently locked cache must not prevent
        // recovery. Leave bytes we could not observe entirely untouched.
        return submit([], undefined, fallback => {
          const resumed = Number(fallback.resumed) || 0;
          const pending = fallback.recoveryPending === true || !!fallback.failedPids?.length || !!fallback.confirmationPendingPids?.length;
          return { refreshSuspendedState: true,
            result: { ok: !pending, okCount: resumed, failCount: Number(pending),
              msgs: pending ? ['恢复尚未完成，已保留原记录，可重试'] : [] } };
        });
      }
      return { ok: false, okCount: 0, failCount: 1, msgs: [`暂停状态读取失败，已保留恢复记录：${(error as Error).message}`] };
    }
    if (!current()) return staleGameControl();
    if (raw === undefined) return resumeFromNativeMarkers(undefined);
    let state: any;
    try {
      state = JSON.parse(raw);
      if (!state || typeof state !== 'object' || Array.isArray(state)) return resumeFromNativeMarkers(raw, raw);
    } catch {
      return resumeFromNativeMarkers(raw, raw);
    }
    const recordedProcesses: SuspendedProcessIdentity[] = Array.isArray(state.processes)
      ? state.processes
        .map((process: any) => {
          const pid = Number(process?.pid);
          if (!Number.isInteger(pid) || pid <= 0) return null;
          const processCreated = process?.processCreated !== undefined
            ? String(process.processCreated)
            : undefined;
          return processCreated ? { pid, processCreated } : { pid };
        })
        .filter((process: SuspendedProcessIdentity | null): process is SuspendedProcessIdentity => process !== null)
      : [];
    // Merge both legacy fields without allowing the PID-only field to erase a
    // process creation time saved in the richer identity record.
    const recordedPidsFromState = Array.isArray(state.pids)
      ? state.pids.filter((pid: unknown) => Number.isInteger(pid) && Number(pid) > 0)
      : [];
    const recordedByPid = new Map<number, SuspendedProcessIdentity>();
    for (const process of recordedProcesses) recordedByPid.set(process.pid, process);
    for (const pid of recordedPidsFromState) {
      if (!recordedByPid.has(pid)) recordedByPid.set(pid, { pid });
    }
    const recordedPids = [...recordedByPid.keys()];
    const recordedValues = recordedPids.length > 0
      ? recordedPids.map((pid) => recordedByPid.get(pid) || { pid })
      : [];
    const recordedRoot = Number(state.root);
    if (target && Number.isSafeInteger(recordedRoot) && recordedRoot > 0 &&
        (recordedRoot !== target.pid || recordedProcesses.some(process =>
          process.pid === target.pid && process.processCreated !== undefined && process.processCreated !== target.processCreated))) {
      if (!current()) return staleGameControl();
      try {
        const mark = manualPauseMarkerPath(target.pid);
        if (!(await fs.exists(mark, PAUSE_RECORD_READ_TIMEOUT_MS, preflight)) || !current() ||
            !matchesManualPauseMarker(await fs.readTextFile(mark, 4096, {
              timeoutMs: PAUSE_RECORD_READ_TIMEOUT_MS, signal: preflight,
            }), target.pid, target.processCreated) || !current()) return staleGameControl();
      } catch { return staleGameControl(); }
      // This click owns only the exact native marker. The old menu record can
      // still name a different paused process, so leave it to its own recovery.
      return submit([{ pid: target.pid, processCreated: target.processCreated }], undefined, result => {
        const resumed = Number(result.resumed) || 0;
        const pending = result.recoveryPending === true || !!result.failedPids?.length || !!result.confirmationPendingPids?.length;
        return { refreshSuspendedState: !pending,
          result: { ok: !pending, okCount: resumed, failCount: Number(pending),
            msgs: pending ? ['恢复尚未完成，已保留记录，可重试'] : [] } };
      });
    }
    if (recordedValues.length === 0) {
      return resumeFromNativeMarkers(raw, typeof state.recoveryOriginalRaw === 'string' ? state.recoveryOriginalRaw : undefined);
    }
    // The global menu observes the manual marker directory, so recover that
    // same owner set. Old JSON is still the exact compare-and-set input.
    return submit(quickMenu && !target ? [] : recordedValues, raw, nativeResult => {
    const nativeOkCount = Number(nativeResult?.resumed) || 0;
    const nativeFailedPids = Array.isArray(nativeResult?.failedPids)
      ? nativeResult.failedPids.filter((pid) => Number.isInteger(pid) && pid > 0)
      : [];
    const nativeStalePids = Array.isArray(nativeResult?.stalePids)
      ? nativeResult.stalePids.filter((pid) => Number.isInteger(pid) && pid > 0)
      : [];
    const nativeFailCount = nativeFailedPids.length;
    const nativePending = nativeResult.recoveryPending === true;
    const confirmingPids = Array.isArray(nativeResult.confirmationPendingPids)
      ? nativeResult.confirmationPendingPids.filter((pid) => Number.isInteger(pid) && pid > 0)
      : [];
    let record: NonNullable<ResumeSettlement['record']> = { raw: nativePending ? raw : null, suspended: nativePending };
    if (nativeFailCount > 0 || nativeStalePids.length > 0 || confirmingPids.length > 0) {
      const retained = new Set([...nativeFailedPids, ...confirmingPids]);
      const stale = new Set(nativeStalePids);
      // A stale PID belongs to an exited or reused process and must never be
      // retained for a later resume retry. Failed live instances keep their
      // complete identity, including processCreated.
      const remaining = recordedPids.filter((pid: number) => retained.has(pid) && !stale.has(pid));
      if (remaining.length > 0) {
        record = { raw: JSON.stringify({ ...state, pids: remaining,
          processes: remaining.map((pid: number) => recordedByPid.get(pid) || { pid }) }), suspended: true };
      }
    }
    const nativeMessages: string[] = [];
    if (nativeOkCount === 0 && nativeFailCount > 0) nativeMessages.push('进程恢复失败，可能需要管理员权限');
    if (nativeFailCount > 0) nativeMessages.push(`${nativeFailCount} 个进程恢复失败，可重试`);
    if (confirmingPids.length > 0) nativeMessages.push(`${confirmingPids.length} 个进程的恢复结果待确认，已保留记录`);
    else if (nativePending && nativeFailCount === 0) nativeMessages.push('恢复尚未完成，已保留记录，可重试');
    const failCount = Math.max(nativeFailCount + new Set(confirmingPids).size, Number(nativePending));
    return { record, result: { ok: nativeOkCount > 0 || failCount === 0, okCount: nativeOkCount,
      failCount, msgs: nativeMessages } };
    });
}

export async function closeGame(rootPid: number, name: string, processCreated?: string, expectedTarget?: GameTargetIdentity, originalPower?: TaskPower,
  deckyClose?: {connection:string;runId:string;connectionRevision?:number}): Promise<GameCtlResult> {
  const origin = getSharedPowerLifecycle();
  const scope = resumePowerScope(origin), powerScope = sharedPowerWriteScope(origin);
  const powerCurrent = (power = getSharedPowerLifecycle()) => {
    try { originalPower?.check(); } catch { return false; }
    return !!scope && resumePowerScope(power) === scope;
  };
  const captured = captureGameControlTarget(rootPid, processCreated, expectedTarget);
  return withControlLock(async () => {
    if (!powerScope || !powerCurrent() || !captured || !isCurrentGameTarget(captured)) return staleGameControl();
    if (pendingResume) return reconcileBeforeOtherGameControl(pendingResume);
    if (!Number.isSafeInteger(rootPid) || rootPid <= 0) {
      return { ok: false, okCount: 0, failCount: 1, msgs: [`${name || 'Current game'} has an invalid PID`] };
    }
    // Re-acquire the current valve target immediately before control. The PID
    // held by a page is only an expected value and may already be stale.
    let revoke!: () => void;
    let retired = false;
    const revoked = new Promise<null>(resolve => {
      revoke = () => { retired = true; resolve(null); };
    });
    const stopPower = onSharedPowerLifecycle(power => {
      if (!powerCurrent(power)) revoke();
    }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: !!originalPower });
    // Release this click's wait without cancelling a read shared by other callers.
    if (!powerCurrent()) revoke();
    let valveTarget: Awaited<ReturnType<typeof detectGame>>;
    try {
      valveTarget = retired ? null : await Promise.race([revoked, detectGame(true).catch(() => null)]);
    } finally {
      stopPower();
    }
    if (retired || !powerCurrent()) return staleGameControl();
    const valvePid = Number(valveTarget?.pid);
    const valveCreated = valveTarget?.processCreated ? String(valveTarget.processCreated) : '';
    if (valvePid !== rootPid || !/^\d+$/.test(valveCreated) || valveCreated === '0' ||
        (processCreated && String(processCreated) !== valveCreated)) {
      return { ok: false, okCount: 0, failCount: 1, msgs: ['Game valve target changed; close aborted'] };
    }
    if (!valveTarget || !valveTarget.path || !valveTarget.identityGeneration || !isCurrentGameTarget(valveTarget) || !isCurrentGameTarget(captured))
      return { ok: false, okCount: 0, failCount: 1, msgs: ['游戏目标尚未确认，请重试'] };
    // Retire the renderer wait only; Native still owns a posted close.
    const reply = new AbortController();
    const current = () => !reply.signal.aborted && powerCurrent();
    const stopReply = onSharedPowerLifecycle(power => {
      if (!powerCurrent(power)) reply.abort();
    }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: !!originalPower });
    try {
      const powerPublicationRevision = originalPower ? originalPower.publicationRevision : getSharedPowerLifecycle()?.publicationRevision;
      if (powerPublicationRevision === undefined || !current()) return staleGameControl();
      const result = await invoke<{ ok: boolean; attempted: boolean; exited: boolean }>('game.close', {
        pid: captured.pid, processCreated: captured.processCreated,
        path: captured.path, identityGeneration: captured.identityGeneration,
        ...(deckyClose ? { deckyClose } : {}),
        powerScope: originalPower?.powerScope ?? powerScope, powerPublicationRevision,
      }, { timeoutMs: 8000, signal: reply.signal }).catch(() => ({ ok: false, attempted: false, exited: false }));
      if (!current()) return staleGameControl();
      if (!result.ok || !result.exited)
        return { ok: false, okCount: 0, failCount: 1, msgs: [`${name || '当前游戏'} 关闭尚未确认，请重试`] };
      if (await fs.exists(SUSPEND_STATE, PAUSE_RECORD_READ_TIMEOUT_MS, reply.signal).catch(() => false) && current()) {
        try {
          const raw = await fs.readTextFile(SUSPEND_STATE, undefined, { timeoutMs: PAUSE_RECORD_READ_TIMEOUT_MS, signal: reply.signal });
          if (!current()) return staleGameControl();
          const state = JSON.parse(raw) as {
            root?: number;
            processes?: SuspendedProcessIdentity[];
          };
          if (Number(state.root) === rootPid) {
            if (Array.isArray(state.processes) && state.processes.length > 0) {
              // This follow-up belongs to the original close, not a later Ready.
              const permit = captureSharedPowerPublicationPermit(getSharedPowerLifecycle);
              if (!permit || permit.wire.powerPublicationRevision !== powerPublicationRevision || !current()) return staleGameControl();
              await submitGameResume(state.processes, raw, recovery => {
                // Closing the root does not prove the rest of the pause debt settled.
                const settled = recovery.recoveryPending !== true && recovery.failedPids!.length === 0;
                return { ...(settled ? { record: { raw: null, suspended: false } } : {}),
                  result: { ok: true, okCount: 1, failCount: 0, msgs: [] } };
              }, permit);
            } else {
              if (await settlePauseRecord(raw, null) === 'committed' && current()) emitSuspendedState(false);
            }
          }
        } catch { }
      }
      return current() ? { ok: true, okCount: 1, failCount: 0, msgs: [] } : staleGameControl();
    } finally {
      stopReply();
    }
  });
}

/**
 * Wait until the exact PID used by closeGame is gone.
 * This deliberately does not run game detection again: a newly launched
 * process must never be mistaken for the game that was just closed.
 */
export async function waitForProcessExit(pid: number, processCreated: string | undefined, power: TaskPower, timeoutMs = 10000): Promise<boolean> {
  if (!Number.isSafeInteger(pid) || pid <= 0 || !processCreated || !/^[1-9][0-9]*$/.test(processCreated)) return false;
  const { powerScope, publicationRevision: powerPublicationRevision } = power;
  if (powerPublicationRevision === undefined) return false;
  const timeout = Number.isFinite(timeoutMs) ? Math.max(0, Math.min(10000, Math.trunc(timeoutMs))) : 10000;
  const pending = new AbortController();
  const stop = onSharedPowerLifecycle(() => {
    try { power.check(); } catch { pending.abort(); }
  }, { observeSuspendSerial: true, observeNotificationSequence: true });
  try {
    power.check();
    const result = await invoke<{ known: boolean; exited: boolean }>('game.waitExit',
      { pid, processCreated, timeoutMs: timeout, powerScope, powerPublicationRevision }, { timeoutMs: timeout + 2000, signal: pending.signal });
    power.check();
    return !pending.signal.aborted && result.known === true && result.exited === true;
  } catch { return false; } finally { stop(); } // An unknown observation never proves process exit.
}

function matchesManualPauseMarker(marker: string, pid: number, processCreated: string): boolean {
  const fields = marker.split('|');
  return [['pid', String(pid)], ['created', processCreated], ['state', 'suspended']].every(([key, value]) => {
    const matches = fields.filter(field => field.startsWith(`${key}=`));
    return matches.length === 1 && matches[0] === `${key}=${value}`;
  });
}

type MarkerKind = 'marker' | 'resume-journal' | 'suspend-pending';
export interface PauseRead {
  suspended: boolean;
  pid?: number;
  unconfirmed?: true;
  markerSource?: MarkerKind | 'clear' | 'busy' | 'unavailable' | 'legacy-active' | 'legacy-clear' | 'unknown' | 'read-failed';
  firstMarkerPid?: number;
}

export async function hasSuspendedState(rootPid?: number, processCreated?: string, signal?: AbortSignal, anyRecorded = false): Promise<PauseRead> {
  const timeoutMs = PAUSE_RECORD_READ_TIMEOUT_MS;
  if (anyRecorded) {
    // Only Native can observe the authoritative manual recovery directory.
    // The saved JSON can outlive recovery, and the cached PID is only a hint.
    try {
      const reply = await invoke<boolean | null | { schema: number; active: boolean | null; busy: boolean;
        firstMarkerPid: number | null; firstMarkerKind: MarkerKind | null }>(
        'game.pauseRecord.active', { markerObservationV1: true }, { timeoutMs, signal });
      signal?.throwIfAborted();
      if (typeof reply === 'boolean') return { suspended: reply, markerSource: reply ? 'legacy-active' : 'legacy-clear' };
      if (reply?.schema === 1) {
        const { active, busy, firstMarkerPid, firstMarkerKind } = reply;
        const noMarker = firstMarkerPid === null && firstMarkerKind === null;
        if (active === null && typeof busy === 'boolean' && noMarker)
          return { suspended: true, unconfirmed: true, markerSource: busy ? 'busy' : 'unavailable' };
        if (busy === false && active === false && noMarker) return { suspended: false, markerSource: 'clear' };
        if (busy === false && active === true && firstMarkerPid !== null &&
            (firstMarkerKind === 'marker' || firstMarkerKind === 'resume-journal' || firstMarkerKind === 'suspend-pending') &&
            Number.isInteger(firstMarkerPid) && firstMarkerPid > 0 && firstMarkerPid <= 0xffffffff)
          return { suspended: true, markerSource: firstMarkerKind, firstMarkerPid };
      }
    } catch {
      signal?.throwIfAborted();
      return { suspended: true, unconfirmed: true, markerSource: 'read-failed' };
    }
    return { suspended: true, unconfirmed: true, markerSource: 'unknown' };
  }
  const exists = (path: string) => fs.exists(path, timeoutMs, signal);
  const read = (path: string, maxBytes: number) => fs.readTextFile(path, maxBytes, { timeoutMs, signal });
  try {
    if (await exists(SUSPEND_STATE)) {
      const state = JSON.parse(await read(SUSPEND_STATE, 65536)) as {
        root?: number; recoveryPending?: boolean; processes?: SuspendedProcessIdentity[];
      };
      if (state.recoveryPending === true && (!Number.isInteger(Number(state.root)) || Number(state.root) <= 0))
        return { suspended: true };
      const matches = rootPid === undefined || Number(state.root) === rootPid;
      if (matches && !processCreated) return { suspended: true, pid: Number(state.root) || undefined };
      const owners = matches && Array.isArray(state.processes) ? state.processes.filter(value => value?.pid === rootPid) : [];
      if (owners.length === 1 && owners[0].processCreated === processCreated && processCreated)
        return { suspended: true, pid: rootPid };
      if (!processCreated) return { suspended: false };
      // An unrelated or PID-only record cannot hide a newer exact native pause.
    }
  } catch { signal?.throwIfAborted(); return { suspended: true, unconfirmed: true }; }
  if (!rootPid) return { suspended: false };
  const mark = manualPauseMarkerPath(rootPid);
  try {
    if (!(await exists(mark))) return { suspended: false };
    if (!processCreated) return { suspended: true, pid: rootPid };
    const confirmed = matchesManualPauseMarker(await read(mark, 4096), rootPid, processCreated);
    return confirmed ? { suspended: true, pid: rootPid } : { suspended: false };
  } catch { signal?.throwIfAborted(); return { suspended: true, unconfirmed: true }; } // Unknown transport keeps recovery reachable.
}

/** Release the exact JoyXoff backend through native control; never a shell toggle. */
export async function closeJoyxoffIfRunning(permit?: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>): Promise<boolean> {
  if (permit && !permit.current()) return false;
  const result = await invoke<{ ok: boolean; closed: boolean; stateKnown: boolean; error?: string }>('mouseMode.releaseJoyxoff', permit?.wire ?? {});
  if (!result.ok || !result.stateKnown) throw new Error(result.error || 'JoyXoff 关闭未确认');
  return result.closed === true;
}

export type MouseBackend = 'ymcc' | 'joyxoff';

export interface MouseModeState {
  requestedOn?: boolean;
  desktopInputPending?: boolean;
  mode?: 'auto' | 'on' | 'off';
  policyChanged?: boolean;
  desktopMousePreset?: number;
  savedMode?: 'auto' | 'on' | 'off' | null;
  savedBackend?: MouseBackend;
  scene?: string;
  policyReason?: string;
  pending?: boolean;
  superseded?: boolean;
  fallbackBackend?: MouseBackend;
  fallbackRestored?: boolean;
  mutated?: boolean;
  sequence?: number;
  ok: boolean;
  backend: MouseBackend;
  on: boolean;
  provider?: 'ymcc' | 'steam';
  controlAllowed?: boolean;
  stateKnown?: boolean;
  mappingVerified?: boolean;
  verification?: 'unobserved' | 'process-liveness' | 'component-readback' | 'backend-state';
  joyxoffOn?: boolean;
  ymccOn?: boolean;
  joyxoffAvailable?: boolean;
  ymccAvailable?: boolean;
  desktopVirtualBlocked?: boolean;
  reason?: string;
  error?: string;
}

export interface GameInputRedistState {
  installed: boolean;
  mouseInterfaceAvailable: boolean;
  installerAvailable: boolean;
  hresult: number;
}

export interface GameInputRedistInstallResult {
  ok: boolean;
  launched?: boolean;
  alreadyInstalled?: boolean;
  error?: string;
}

type MouseModeReadSubscriber = {
  resolve: (state: MouseModeState) => void;
  reject: (error: unknown) => void;
};
type PendingMouseModeRead = {
  controller: AbortController;
  permit: ReturnType<typeof captureSharedPowerPublicationPermit>;
  subscribers: Set<MouseModeReadSubscriber>;
};
const pendingMouseModeReads = new Map<boolean, PendingMouseModeRead>();

export function getMouseModeState(signal?: AbortSignal, includeSavedMode = false): Promise<MouseModeState> {
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('Mouse mode read cancelled'));
  const expired = () => new Error('电源状态已变化，鼠标挡位读取已取消。');
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !permit) return Promise.reject(expired());
  let entry = pendingMouseModeReads.get(includeSavedMode);
  if (entry?.permit && !entry.permit.current()) {
    pendingMouseModeReads.delete(includeSavedMode);
    entry.controller.abort(expired());
    entry = undefined;
  }
  if (!entry) {
    const controller = new AbortController();
    const pending: PendingMouseModeRead = { controller, permit, subscribers: new Set() };
    entry = pending;
    pendingMouseModeReads.set(includeSavedMode, pending);
    const complete = (notify: (subscriber: MouseModeReadSubscriber) => void) => {
      if (pendingMouseModeReads.get(includeSavedMode) === pending) pendingMouseModeReads.delete(includeSavedMode);
      for (const subscriber of pending.subscribers) notify(subscriber);
    };
    void Promise.resolve().then(async () => {
      controller.signal.throwIfAborted();
      if (permit && !permit.current()) throw expired();
      const state = await invoke<MouseModeState>('mouseMode.get', includeSavedMode ? { includeSavedMode } : {}, { signal: controller.signal });
      if (permit && !await confirmSharedPowerPublication(permit, controller.signal)) throw expired();
      controller.signal.throwIfAborted();
      return state;
    }).then(
      state => {
        if (permit && !permit.current()) complete(subscriber => subscriber.reject(expired()));
        else complete(subscriber => subscriber.resolve(state));
      },
      error => complete(subscriber => subscriber.reject(permit && !permit.current() ? expired() : error)),
    );
  }
  const current = entry;
  return new Promise<MouseModeState>((resolve, reject) => {
    const finish = () => {
      current.subscribers.delete(subscriber);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      finish();
      if (!current.subscribers.size && pendingMouseModeReads.get(includeSavedMode) === current) {
        pendingMouseModeReads.delete(includeSavedMode);
        current.controller.abort();
      }
      reject(signal?.reason ?? new Error('Mouse mode read cancelled'));
    };
    const subscriber: MouseModeReadSubscriber = {
      resolve: state => { finish(); resolve(state); },
      reject: error => { finish(); reject(error); },
    };
    current.subscribers.add(subscriber);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export interface MouseBootContext {
  input: Record<string, unknown>;
  extensions: Record<string, unknown>;
}

type MouseControlPermit = Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>;
async function requestMouseControl(command: string, args: Record<string, unknown>, options?: InvokeOptions,
  bootContext?: MouseBootContext, bootPower?: MouseControlPermit): Promise<MouseModeState> {
  const permit = isNativeRuntime ? bootPower ?? captureSharedPowerPublicationPermit() : null;
  const expired = () => new Error('电源状态已变化，请在唤醒后重试鼠标操作。');
  if (isNativeRuntime && !permit?.current()) throw expired();
  const result = await invoke<MouseModeState>(command, {
    ...args, ...permit?.wire, ...(bootContext ? { bootContext } : {}),
  }, options);
  // The boot transaction consumes the native receipt to record which steps applied.
  if (permit && !bootContext && !bootPower && !await confirmSharedPowerPublication(permit, options?.signal)) throw expired();
  return result;
}

export async function setMouseBackend(backend: MouseBackend, bootContext?: MouseBootContext, signal?: AbortSignal, power?: MouseControlPermit): Promise<MouseModeState> {
  return requestMouseControl('mouseMode.setBackend', { backend }, { timeoutMs: 30000, signal }, bootContext, power);
}

export async function setMouseModeEnabled(on: boolean, bootContext?: MouseBootContext, power?: MouseControlPermit): Promise<MouseModeState> {
  return requestMouseControl('mouseMode.set', { on }, undefined, bootContext, power);
}

export async function setMouseModePolicy(mode: 'auto' | 'on' | 'off', bootContext?: MouseBootContext, signal?: AbortSignal, expectedMode?: MouseModeState['savedMode'], desktopMousePreset?: number, power?: MouseControlPermit): Promise<MouseModeState> {
  return requestMouseControl('mouseMode.setPolicy', { mode,
    ...(expectedMode === undefined ? {} : { expectedMode }), ...(desktopMousePreset === undefined ? {} : { desktopMousePreset }) },
  { signal }, bootContext, power);
}

export async function toggleMouseMode(): Promise<MouseModeState> {
  return requestMouseControl('mouseMode.toggle', {});
}

export async function getGameInputRedistState(): Promise<GameInputRedistState> {
  return invoke<GameInputRedistState>('gameinput.redist.status', {});
}

export async function installGameInputRedist(): Promise<GameInputRedistInstallResult> {
  return invoke<GameInputRedistInstallResult>('gameinput.redist.install', {});
}
