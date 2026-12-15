export interface ResumeCompleteMeta {
  daemonRequired: boolean;
  daemonReady: boolean;
}

export interface PowerResumeTransactionDeps {
  /**
   * HC SystemReady resumes managers and opens the device fire-and-forget: the
   * app becomes Ready immediately and the device catches up in the background.
   * The FanHost F5 therefore never gates the native Ready commit. It is
   * triggered separately on `power.resume-ready` and observed by the fan
   * coordinator; the commit below runs without waiting for it.
   */
  resumeDaemon: (required: boolean) => Promise<boolean>;
  completeResume: (generation: number, meta: ResumeCompleteMeta) => Promise<{ ok: boolean; reason?: string }>;
  isGenerationCurrent?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  daemonAttempts?: number;
  commitAttempts?: number;
  daemonRetryDelayMs?: number;
  commitRetryDelayMs?: number;
}

export interface PowerResumeTransactionResult {
  committed: boolean;
  daemonRequired: boolean;
  daemonReady: boolean;
  daemonAttempts: number;
  commitAttempts: number;
  reason?: string;
}

/** A notification may arrive while an older renderer task is still pending.
 * Coalesce the current owner, but never chain a new generation behind it.
 * This retires consumption only; the module that owns an in-flight operation
 * still owns its cancellation, completion receipt and action budget.
 */
export function createPowerResumeQueue() {
  type Owner = { generation: number; task: Promise<void>; again: boolean; continueWork?: () => boolean };
  let owner: Owner | null = null;
  let latestGeneration = 0;
  return {
    invalidate(): void { owner = null; },
    run(generation: number, work: (isCurrent: () => boolean) => Promise<void>, continueWork?: () => boolean): Promise<void> {
      if (!Number.isSafeInteger(generation) || generation <= 0 || generation < latestGeneration)
        return Promise.resolve();
      latestGeneration = generation;
      if (owner?.generation === generation) {
        if (owner.continueWork) owner.again = true;
        return owner.task;
      }
      const next: Owner = { generation, task: Promise.resolve(), again: false, continueWork };
      owner = next;
      next.task = Promise.resolve().then(async () => {
        try {
          do {
            next.again = false;
            if (owner !== next) return;
            await work(() => owner === next);
          } while (owner === next && next.again && next.continueWork?.() === true);
        } finally {
          // Seal completion in this turn so a later notification sees a free slot.
          if (owner === next) owner = null;
        }
      });
      return next.task;
    },
  };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Acknowledge the Native Ready commit before best-effort daemon recovery.
 * The acknowledgement itself is read-only and may be retried. App starts FanHost F5 from
 * power.resume-ready independently, so this transaction never waits for it.
 */
export async function runPowerResumeTransaction(
  generation: number,
  daemonRequired: boolean,
  deps: PowerResumeTransactionDeps,
): Promise<PowerResumeTransactionResult> {
  const sleep = deps.sleep ?? defaultSleep;
  const daemonAttemptsLimit = Math.max(1, Math.min(5, Math.floor(deps.daemonAttempts ?? 2)));
  const commitAttemptsLimit = Math.max(1, Math.min(5, Math.floor(deps.commitAttempts ?? 3)));
  const daemonRetryDelayMs = Math.max(0, deps.daemonRetryDelayMs ?? 350);
  const commitRetryDelayMs = Math.max(0, deps.commitRetryDelayMs ?? 250);
  const isCurrent = () => deps.isGenerationCurrent?.() !== false;

  let commitAttempts = 0;
  let lastReason: string | undefined;
  let commitAccepted = false;

  // Native owns the commit; this read-only acknowledgement never waits for Fan F5.
  for (; commitAttempts < commitAttemptsLimit && !lastReason?.startsWith('superseded'); commitAttempts++) {
    if (!isCurrent()) {
      lastReason = 'superseded';
      break;
    }
    const result = await deps.completeResume(generation, { daemonRequired, daemonReady: false }).catch((error) => ({
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    }));
    if (result.ok === true) {
      commitAccepted = true;
      commitAttempts += 1;
      lastReason = undefined;
      break;
    }
    lastReason = result.reason;
    if (commitAttempts + 1 < commitAttemptsLimit) await sleep(commitRetryDelayMs);
  }

  // Failure may omit its optional reason; only an explicit ok:true commits.
  if (!commitAccepted) {
    return {
      committed: false,
      daemonRequired,
      daemonReady: false,
      daemonAttempts: 0,
      commitAttempts,
      reason: lastReason ?? 'resume_commit_failed',
    };
  }

  let daemonReady = false;
  let daemonAttempts = 0;
  for (; daemonAttempts < daemonAttemptsLimit && !daemonReady; daemonAttempts++) {
    if (!isCurrent()) {
      return {
        committed: true,
        daemonRequired,
        daemonReady: false,
        daemonAttempts,
        commitAttempts,
        reason: 'superseded_after_commit',
      };
    }
    daemonReady = await deps.resumeDaemon(daemonRequired).catch(() => false);
    // A settled receipt does not renew the shared owner. Keep the historical
    // Native acknowledgement, but consume neither success nor retry after a
    // suspend, unmount or successor retired this transaction during the await.
    if (!isCurrent()) {
      return {
        committed: true,
        daemonRequired,
        daemonReady: false,
        daemonAttempts: daemonAttempts + 1,
        commitAttempts,
        reason: 'superseded_after_commit',
      };
    }
    if (!daemonReady && daemonAttempts + 1 < daemonAttemptsLimit) {
      await sleep(daemonRetryDelayMs);
    }
  }

  return {
    committed: true,
    daemonRequired,
    daemonReady,
    daemonAttempts,
    commitAttempts,
    reason: daemonReady ? undefined : 'daemon_resume_failed',
  };
}
