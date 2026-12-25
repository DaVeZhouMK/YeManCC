import type { UpdatePredownloadProvider, UpdatePredownloadSnapshot } from './updatePredownload';
import type { UpdateInfo, UpdateProgressState } from './yeman';
export interface PredownloadPolicy {
  enabled: boolean;
  bootId: string;
  lastNotifiedBoot: string;
  failureCount: number;
  nextCheckAt: number;
  cacheQuietUntil?: number;
  targetVersion?: string;
  targetSha256?: string;
}
export interface PredownloadWritePermit {
  wire: { powerScope: readonly [number, number, number]; powerPublicationRevision: number };
  current(): boolean;
}
export interface PredownloadDependencies {
  now(): number;
  timer(fn: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
  online(): boolean;
  canRun?(): boolean;
  pauseMessage?(): string;
  capturePolicyScope?(): () => boolean;
  capturePolicyReadScope?(): () => boolean;
  readPolicy(): Promise<PredownloadPolicy>;
  captureWritePermit?(): PredownloadWritePermit | null;
  setEnabled(enabled: boolean, permit?: PredownloadWritePermit): Promise<PredownloadPolicy>;
  saveSchedule(failureCount: number, nextCheckAt: number, permit?: PredownloadWritePermit): Promise<unknown>;
  canInitialize?(): boolean;
  initialize(): Promise<boolean | void>;
  refresh(): Promise<void | 'retired'>;
  current(): { info: UpdateInfo | null; progress: UpdateProgressState };
  check(): Promise<boolean | void | 'retired' | 'busy' | 'paused' | 'observing' | 'idle-scope'>;
  prepare(cacheOnly: boolean): Promise<boolean | 'retired'>;
  cancel(): Promise<void>;
  notify(version: string): Promise<boolean>;
  notified(policy: PredownloadPolicy, info: UpdateInfo, permit?: PredownloadWritePermit): Promise<boolean>;
}
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const RETRY_DELAYS = [60000, 5 * 60000, 15 * 60000];
const busyPhases = ['checking', 'downloading', 'validating', 'installing'];
const identity = (info: UpdateInfo) => info.version + ':' + info.sha256.toUpperCase();

/** One scheduler for the main renderer, with all IO delegated to the existing
 * manager. No installation API is available in this dependency contract. */
export function createUpdatePredownloadScheduler(deps: PredownloadDependencies): UpdatePredownloadProvider & {
  start(): void; stop(): void; wake(recover?: boolean): void; wakeInitialization(): void;
  hasEnabledPolicy(): boolean; invalidateCache(): void; progress(): void; run(): Promise<void>;
} {
  const pauseMessage = () => deps.pauseMessage?.() || '后台更新等待空闲状态确认，仍可手动检查';
  let policy: PredownloadPolicy | null = null, loading: Promise<void | 'retired'> | null = null;
  let writingPolicy = false, policyReadbackOwed = false;
  let ended = false, running = false, started = false, timer: unknown = null;
  let verified = '', probed = '', verifiedAt = 0, revision = 0, lastRecovery = -Infinity;
  // A loaded policy does not prove that Native transfer state was recovered.
  let managerInitialized = false;
  let quietUntil = 0, wakeAfterRun = false;
  let noticeAccepted = ''; // An ack write failure must not replay an already accepted popup.
  let state: UpdatePredownloadSnapshot = { enabled: false, phase: 'waiting', message: '正在读取后台更新策略' };
  const listeners = new Set<(state: UpdatePredownloadSnapshot) => void>();
  function needsCacheProof(info: UpdateInfo, saved: PredownloadPolicy, checkDue: boolean) {
    // The boot receipt suppresses a popup; it cannot verify the ZIP. Leave an
    // unverified restore alone until the next scheduled check or manual use.
    return verified === identity(info) || !saved.bootId || saved.lastNotifiedBoot !== saved.bootId || checkDue;
  }
  function publish(patch: Partial<UpdatePredownloadSnapshot>) {
    if (ended) return;
    state = { ...state, ...patch, enabled: policy?.enabled ?? state.enabled };
    for (const listener of listeners) { try { listener({ ...state }); } catch { /* Presentation is not task ownership. */ } }
  }
  function clearTimer() {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  }
  function arm(ms = 30000) {
    if (ended || !started) return;
    clearTimer();
    timer = deps.timer(() => { timer = null; void run(); }, ms);
  }
  const canReadBackPolicy = () => deps.canInitialize?.() !== false && deps.captureWritePermit?.() !== null;
  function scheduleNext() {
    if (ended || !started) return;
    if (!policy) {
      if (policyReadbackOwed && !canReadBackPolicy()) clearTimer();
      else arm();
      return;
    }
    if (!managerInitialized) {
      if (deps.canInitialize?.() === false) clearTimer();
      else arm();
      return;
    }
    if (deps.canRun?.() === false) { clearTimer(); return; }
    const now = deps.now();
    if (now < quietUntil) { arm(quietUntil - now); return; }
    const { info, progress: current } = deps.current();
    // Transfer/installer ownership and missed progress are unresolved work.
    // Keep the existing recovery cadence for these states only.
    if (busyPhases.includes(current.phase || '')) { arm(); return; }
    let deadline = Infinity;
    if (policy.enabled && deps.online()) {
      deadline = policy.nextCheckAt > now ? policy.nextCheckAt : now + 30000;
    }
    if (info && current.phase === 'downloaded' && needsCacheProof(info, policy, false)) {
      const cacheDeadline = verified === identity(info) ? verifiedAt + CHECK_INTERVAL : now;
      deadline = Math.min(deadline, cacheDeadline > now ? cacheDeadline : now + 30000);
      // A declined notification/failed acknowledgement has not completed this
      // boot's work; its retry must survive even with downloads disabled.
      if (policy.bootId && policy.lastNotifiedBoot !== policy.bootId)
        deadline = Math.min(deadline, now + 30000);
    }
    if (Number.isFinite(deadline)) arm(Math.max(1, deadline - now));
    else clearTimer(); // Disabled/offline with no pending cache: no idle pump.
  }
  async function load() {
    if (policy) return;
    const ticket = revision;
    if (!loading) loading = (async () => {
      const current = deps.capturePolicyReadScope?.() ?? deps.capturePolicyScope?.() ?? (() => true);
      let saved: PredownloadPolicy;
      try { saved = await deps.readPolicy(); }
      catch (error) { if (!current()) return 'retired' as const; throw error; }
      if (!current()) return 'retired' as const;
      if (!saved || typeof saved.enabled !== 'boolean' || typeof saved.bootId !== 'string' ||
          typeof saved.lastNotifiedBoot !== 'string' || !Number.isFinite(saved.failureCount) ||
          !Number.isFinite(saved.nextCheckAt)) throw Error('后台更新策略回读无效');
      if (ended || ticket !== revision) return;
      // Match native admission. Capping a corrupt deadline relative to every
      // restart can keep postponing downloads forever on short sessions.
      const readAt = deps.now();
      const deadline = (time: number | undefined, limit: number) =>
        time !== undefined && Number.isSafeInteger(time) && time > 0 && time <= readAt + limit ? time : 0;
      const next = { ...saved, failureCount: Math.max(0, Math.min(32, Math.floor(saved.failureCount))),
        // Retire old hour-long failure penalties, never the user's OFF or cleanup quiet window.
        nextCheckAt: deadline(saved.nextCheckAt, saved.failureCount > 0 ? RETRY_DELAYS[RETRY_DELAYS.length - 1] : CHECK_INTERVAL) };

      if (!managerInitialized && deps.canInitialize?.() !== false) {
        const initialized = await deps.initialize();
        if (!current()) return 'retired' as const;
        if (ended || ticket !== revision) return;
        managerInitialized = initialized !== false;
      }
      quietUntil = Math.max(quietUntil, deadline(saved.cacheQuietUntil, 600000));
      next.nextCheckAt = Math.max(next.nextCheckAt, quietUntil);
      policy = next;
      policyReadbackOwed = false;
      publish({ phase: saved.enabled ? 'waiting' : 'paused', message: saved.enabled ? '等待后台检查更新' : '后台预下载已关闭' });
    })().finally(() => { loading = null; });
    return await loading;
  }
  async function schedule(failed: boolean, stillAdmitted: () => boolean, permit?: PredownloadWritePermit) {
    const owner = policy, current = () => policy === owner && stillAdmitted() && (permit?.current() ?? true);
    if (!owner || !current()) return false;
    const failureCount = failed ? Math.min(32, owner.failureCount + 1) : 0;
    const nextCheckAt = Math.max(quietUntil, deps.now() + (failed ? RETRY_DELAYS[Math.min(failureCount - 1, RETRY_DELAYS.length - 1)] : CHECK_INTERVAL));
    const retain = () => { owner.failureCount = failureCount; owner.nextCheckAt = nextCheckAt; };
    let saved: unknown;
    try { saved = await deps.saveSchedule(failureCount, nextCheckAt, permit); }
    catch (error) { if (!current()) return false; retain(); throw error; }
    if (!current() || saved === false) return false;
    retain(); return true;
  }
  async function ready(info: UpdateInfo, stillAdmitted: () => boolean, permit?: PredownloadWritePermit) {
    if (!policy) return;
    const boot = policy.bootId, key = identity(info);
    const stillCurrent = () => {
      const current = deps.current();
      return stillAdmitted() && !!current.info && identity(current.info) === key && current.progress.phase === 'downloaded';
    };
    if (!stillCurrent()) return;
    publish({ phase: 'ready', version: info.version, percent: 100, message: 'v' + info.version + ' 已下载并校验，可在更新页安装' });
    if (!stillCurrent()) return;
    if (!boot || policy.lastNotifiedBoot === boot || permit?.current() === false) return;
    if (noticeAccepted !== boot) {
      if (!await deps.notify(info.version)) return;
      // The presentation already happened, even if its power scope retired.
      noticeAccepted = boot;
    }
    const canRecord = () => stillCurrent() && (permit?.current() ?? true);
    if (canRecord() && await deps.notified(policy, info, permit) && canRecord()) policy.lastNotifiedBoot = boot;
  }
  function progress() {
    if (ended) return;
    const { info, progress: current } = deps.current();
    if (policy?.enabled && deps.canRun?.() === false) {
      publish({phase:'paused',message:pauseMessage()});
      if (!running) arm(1000);
      return;
    }
    if (current.phase === 'downloading' || current.phase === 'validating') {
      if (current.background === false) return;
      publish({ phase: policy?.enabled && deps.canRun?.() !== false ? 'downloading' : 'paused', version: info?.version || current.version,
        percent: current.percent, message: deps.canRun?.() === false ? pauseMessage() : policy?.enabled ? current.message || '正在后台下载更新' : '正在停止后台下载，已下载部分会保留' });
    } else if (!running) {
      if (current.phase === 'latest' && state.phase === 'failed')
        publish({phase:'idle', message:'手动检查已完成，当前已是最新版本'});
      arm(1000);
    }
  }
  async function run() {
    if (ended || running || writingPolicy || policyReadbackOwed && !canReadBackPolicy()) return;
    running = true;
    const runRevision = revision;
    let retryRetiredRead = false;
    let currentPower = () => true;
    let permit: PredownloadWritePermit | undefined;
    let writeAdmitted = () => false;
    const powerRetired = () => {
      if (currentPower()) return false;
      retryRetiredRead = true;
      return true;
    };
    try {
      if (await load() === 'retired') { retryRetiredRead = true; return; }
      if (ended || !policy || runRevision !== revision) return;
      if (!managerInitialized) {
        if (deps.canInitialize?.() === false) return;
        currentPower = deps.capturePolicyScope?.() ?? (() => true);
        const initialized = await deps.initialize();
        if (ended || runRevision !== revision || powerRetired() || initialized === false) return;
        managerInitialized = true;
      }
      if (deps.now() < quietUntil) { publish({phase:'waiting',version:'',percent:0,message:'更新缓存已清理，稍后再自动检查；也可手动检查更新'}); return; }
      if (deps.canRun?.() === false) { publish({phase:'paused',message:pauseMessage()}); return; }
      const refreshTicket = revision;
      currentPower = deps.capturePolicyScope?.() ?? (() => true);
      const stillAdmitted = () => !ended && refreshTicket === revision && currentPower() && deps.canRun?.() !== false;
      const captured = deps.captureWritePermit?.();
      if (captured === null) return;
      permit = captured;
      writeAdmitted = stillAdmitted;
      const refreshed = await deps.refresh();
      if (ended || refreshTicket !== revision) return;
      if (refreshed === 'retired') { retryRetiredRead = true; return; }
      if (powerRetired()) return;
      let current = deps.current();
      if (busyPhases.includes(current.progress.phase || '')) { progress(); return; }
      if (current.progress.installerActive === true ||
          current.progress.stage === 'install' && current.progress.repairAuthorized === true) {
        publish({ phase: 'paused', message: '安装事务尚未结束，请在更新页完成或修复安装' }); return;
      }
      const runTicket = revision;
      // Recover a completed .part after a crash even without network. Probe an
      // interrupted identity once, so ordinary partials don't bypass backoff.
      if (current.info && probed !== identity(current.info) && ['interrupted', 'failed'].includes(current.progress.phase || '') && current.progress.stage !== 'install') {
        const key = identity(current.info);
        const prepared = await deps.prepare(true);
        if (ended || runTicket !== revision) return;
        if (prepared === 'retired') { retryRetiredRead = true; return; }
        if (powerRetired()) return;
        probed = key;
        if (prepared) { verified = key; verifiedAt = deps.now(); }
        current = deps.current();
      }
      if (current.info && current.progress.phase === 'downloaded') {
        const key = identity(current.info);
        const checkDue = policy.enabled && deps.online() && deps.now() >= policy.nextCheckAt;
        if (needsCacheProof(current.info, policy, checkDue) && (verified !== key || deps.now() - verifiedAt >= CHECK_INTERVAL)) {
          const prepared = await deps.prepare(true);
          if (ended || runTicket !== revision) return;
          if (prepared === 'retired') { retryRetiredRead = true; return; }
          if (powerRetired()) return;
          if (prepared) { verified = key; verifiedAt = deps.now(); }
          else { verified = ''; policy.nextCheckAt = 0; }
          if (ended) return;
        }
        // When a fresh manifest is due, confirm the actual newest version before
        // consuming this boot's one popup for a possibly superseded cached ZIP.
        if (verified === key && !(policy.enabled && deps.online() && deps.now() >= policy.nextCheckAt)) {
          await ready(current.info, stillAdmitted, permit);
          if (ended || refreshTicket !== revision || powerRetired()) return;
        }
      }
      if (!policy.enabled) {
        if (state.phase !== 'ready') publish({ phase: 'paused', message: '后台预下载已关闭，下载缓存已保留' });
        return;
      }
      if (deps.canRun?.() === false) { publish({phase:'paused',message:pauseMessage()}); return; }
      if (!deps.online()) {
        if (state.phase !== 'ready') publish({ phase: 'waiting', message: '等待网络恢复，已有下载进度会保留' });
        return;
      }
      if (deps.now() < policy.nextCheckAt) return;
      // Historical diagnostics cannot veto discovering a newer package. Keep
      // the same failed identity manual; only a new version/SHA may predownload.
      const oldInstallIdentity = current.info && current.progress.stage === 'install' &&
        ['interrupted', 'failed'].includes(current.progress.phase || '') && !verified ? identity(current.info) : '';
      const ticket = revision;
      publish({ phase: 'waiting', message: '正在后台检查新版本' });
      if (powerRetired() || !stillAdmitted()) return;
      const checked = await deps.check();
      if (ended || !policy.enabled || ticket !== revision || deps.canRun?.() === false) return;
      if (checked === 'retired') { retryRetiredRead = true; return; }
      if (powerRetired()) return;
      if (checked === 'busy') return;
      if (checked === 'paused' || checked === 'observing' || checked === 'idle-scope') {
        publish({ phase: 'paused', message: pauseMessage() });
        return; // no failure counter or persisted backoff; retry with the normal recovery clock
      }
      current = deps.current();
      if (checked === false) {
        if (current.progress.phase === 'failed') throw Error(current.progress.error || '后台检查更新失败');
        return; // A replaced check no longer owns the target or its deadline.
      }
      if (oldInstallIdentity && current.info && identity(current.info) === oldInstallIdentity &&
          current.progress.stage === 'install') {
        if (!await schedule(false, stillAdmitted, permit)) return;
        if (powerRetired() || ended || ticket !== revision) return;
        publish({ phase: 'paused', message: '上次安装未完成，请在更新页重试安装' }); return;
      }
      if (current.progress.phase === 'failed') throw Error(current.progress.error || '后台检查更新失败');
      if (!current.info || current.progress.phase === 'latest') {
        publish({ phase: 'idle', version: '', percent: 0, message: '当前已是最新版本，后台定期检查' });
        if (powerRetired() || !stillAdmitted()) return;
        await schedule(false, stillAdmitted, permit); return;
      }
      if (busyPhases.includes(current.progress.phase || '')) return;
      if (current.progress.phase !== 'downloaded' || verified !== identity(current.info)) {
        publish({ phase: 'downloading', version: current.info.version, percent: 0, message: '正在后台下载新版本' });
        if (powerRetired() || !stillAdmitted()) return;
        const prepared = await deps.prepare(false);
        if (ended || ticket !== revision) return;
        if (prepared === 'retired') { retryRetiredRead = true; return; }
        if (powerRetired()) return;
        if (!prepared) {
          if(deps.current().progress.backgroundPaused){policy.nextCheckAt=0;publish({phase:'paused',message:pauseMessage()});return;}
          throw Error(deps.current().progress.error || '后台下载未完成');
        }
        current = deps.current();
        if (!current.info || current.progress.phase !== 'downloaded') return;
        verified = identity(current.info); verifiedAt = deps.now();
      }
      if (ended || !policy.enabled || ticket !== revision || deps.canRun?.() === false) return;
      if (!await schedule(false, stillAdmitted, permit)) return;
      if (powerRetired()) return;
      await ready(current.info, stillAdmitted, permit);
    } catch (error) {
      if (!ended && runRevision === revision) {
        if (powerRetired()) return;
        if (deps.canRun?.() === false) { publish({phase:'paused',message:pauseMessage()}); return; }
        const message = error instanceof Error ? error.message : String(error);
        publish({ phase: policy?.enabled === false ? 'paused' : 'failed', message: policy?.enabled === false ? '后台预下载已关闭，下载缓存已保留' : '稍后自动重试：' + message });
        if (powerRetired() || ended || runRevision !== revision || deps.canRun?.() === false) return;
        try { if (policy?.enabled) await schedule(true, writeAdmitted, permit); } catch { /* Keep the in-memory backoff even if the disk is full. */ }
      }
    } finally {
      running = false;
      // A fast observation can finish before the denied check unwinds. Keep
      // that wake so the 15s proof is not already stale at the next 30s tick.
      const retry = retryRetiredRead || wakeAfterRun;
      wakeAfterRun = false;
      if (retry && (policy ? deps.canRun?.() !== false : canReadBackPolicy())) arm(1000);
      else scheduleNext();
    }
  }
  return {
    async read() { await load(); return { ...state }; },
    async setEnabled(enabled, originalPermit) {
      const permit = originalPermit ?? deps.captureWritePermit?.();
      const expired = () => ended || permit === null || permit?.current() === false;
      if (expired()) throw Error('电源状态已变化，后台更新开关未确认');
      await load();
      if (expired()) throw Error('电源状态已变化，后台更新开关未确认');
      if (writingPolicy) throw Error('后台更新开关保存中');
      writingPolicy = true;
      const writingRevision = ++revision;
      let confirmed = false;
      try {
        const saved = await deps.setEnabled(enabled, permit ?? undefined);
        if (expired() || writingRevision !== revision) throw Error('电源状态已变化，后台更新开关未确认');
        if (saved.enabled !== enabled) throw Error('后台更新开关保存回读不一致');
        confirmed = true;
        policy = saved;
        publish({ phase: enabled ? 'waiting' : 'paused', message: enabled ? '已启用后台预下载' : '后台预下载已关闭，下载缓存已保留' });
        if (!enabled && !expired() && writingRevision === revision) await deps.cancel();
        if (enabled && policy === saved) policy.nextCheckAt = 0;
        return { ...state };
      } finally {
        writingPolicy = false;
        // A rejected or retired receipt does not prove the durable write failed.
        // Forget the cached policy; recover via a fresh read, never replay the write.
        if (!confirmed && !ended) { policy = null; policyReadbackOwed = true; }
        if (confirmed && !enabled || !canReadBackPolicy()) scheduleNext();
        else arm(1000);
      }
    },
    subscribe(listener) { listeners.add(listener); listener({ ...state }); return () => { listeners.delete(listener); }; },
    start() { if (started || ended) return; started = true; arm(15000); },
    stop() { if (ended) return; ended = true; revision++; clearTimer(); listeners.clear(); void deps.cancel().catch(() => {}); },
    wake(recover = false) {
      if (ended) return;
      if (running) wakeAfterRun = true;
      if (recover && policy && deps.now() - lastRecovery >= 15000) { policy.nextCheckAt = Math.max(quietUntil, Math.min(policy.nextCheckAt, deps.now())); lastRecovery = deps.now(); }
      arm(1000);
    },
    wakeInitialization() {
      if ((!managerInitialized || !policy) && deps.canInitialize?.() !== false) arm(1000);
    },
    invalidateCache() {
      revision++; quietUntil = deps.now() + 600000; verified = ''; probed = ''; verifiedAt = 0; policy = null;
      publish({ phase: 'waiting', version: '', percent: 0, message: '正在刷新更新缓存状态' });
      arm(30000);
    },
    hasEnabledPolicy: () => !writingPolicy && policy?.enabled === true,
    progress, run,
  };
}

