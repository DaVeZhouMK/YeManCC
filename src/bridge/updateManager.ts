import { reactive, ref } from 'vue';
import {
  checkUpdate,
  compareVersions,
  downloadUpdate,
  isValidSha256,
  installUpdate,
  updateState as readNativeUpdateState,
  withFirstTaskPower,
  updatePackageUrl,
  type UpdateInfo,
  type UpdateProgressState,
  UPDATE_MANIFEST_URL,
} from './yeman';
import { on, invoke, IpcRemoteError, IpcPostError } from './ipc';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerPublicationKey, sharedPowerWriteScope } from './powerLifecycleState';
import { APP_VERSION } from '@/version';
import type { PredownloadWritePermit } from './updatePredownloadScheduler';

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'latest'
  | 'downloading'
  | 'validating'
  | 'downloaded'
  | 'installing'
  | 'completed'
  | 'failed'
  | 'interrupted';

export interface UpdateSnapshot extends UpdateProgressState {
  phase: UpdatePhase;
  operationId: string;
}

const initial: UpdateSnapshot = {
  phase: 'idle',
  operationId: '',
  repairAuthorized: false, installerActive: false,
  background: false, backgroundPaused: false, downloadActive: false, activeDownloadOperation: '',
  downloadedBytes: 0,
  totalBytes: 0,
  percent: 0,
  speedBps: 0,
  etaSeconds: 0,
  resumedBytes: 0,
  message: '',
  error: '',
};

export const updateSnapshot = reactive<UpdateSnapshot>({ ...initial });
export const updateInfo = ref<UpdateInfo | null>(null);
export const updateCacheState = reactive({ busy: false, message: '', error: '', bytesFreed: 0, revision: 0 });
let maintenanceGeneration = 0;
let retireDownload: (() => Promise<boolean>) | null = null;
let initialized = false;
let initialization: { task: Promise<boolean>; controller: AbortController } | null = null;
let activeOperation = '';
let downloadTask: Promise<boolean> | null = null;
let downloadReceipt: { operationId: string; current: () => boolean } | null = null;
let cacheClearReceipt: { operationId: string; current: () => boolean } | null = null;
let installRequested = false;
// A background manifest owns only a temporary display, never a user's click.
export const backgroundChecking = ref(false);
let retireVisibleCheck: (() => void) | undefined;
export const transferCheck = reactive({ busy: false, message: '' });
let transferReader: AbortController | undefined;
function retireTransferCheck() {
  const reader = transferReader;
  transferReader = undefined;
  transferCheck.busy = false;
  transferCheck.message = '';
  reader?.abort();
}
let backgroundAllowed = false, backgroundGamePaused = false, backgroundGeneration = 0;
let pendingTarget: UpdateInfo | null = null;
// On cold start, a saved hint can recover an interrupted handoff. Once this
// manager accepts a live official manifest, a policy file (including a delayed
// read) must not outrank it. The protected repair journal is independent.
let liveManifestObserved = false;
let pendingPolicyHint: UpdateInfo | null = null;
function acceptLiveManifest(): void {
  liveManifestObserved = true;
  if (pendingTarget === pendingPolicyHint) pendingTarget = null;
  pendingPolicyHint = null;
}
// This is a lookup hint only; the protected native journal owns repair authority.
let displacedRepair: UpdateInfo | null = null;
let successorProbe: Promise<void> | null = null;
const maintenanceWaiters = new Set<() => void>();
async function waitForSuccessor(): Promise<void> {
  if (!successorProbe) return;
  let release!: () => void;
  const interrupted = new Promise<void>(resolve => { release = resolve; maintenanceWaiters.add(release); });
  try { await Promise.race([successorProbe.catch(() => {}), interrupted]); }
  finally { maintenanceWaiters.delete(release); }
}
let offProgress: (() => void) | null = null;

function makeOperationId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `update-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}

// Also translate saved pre-upgrade failures. The old native code used one
// error for an unreadable listing and a genuinely rejected archive.
function archiveFailure(detail: string): string | undefined {
  switch (detail) {
    case 'Update package archive entries are unsafe':
      return '更新包目录未通过安全检查，已停止安装，未替换原程序';
    case 'UPDATE_ARCHIVE_READER_UNAVAILABLE':
      return '系统暂时无法读取更新包目录，已保留更新包，可重试安装';
    case 'Failed to extract update package':
      return '更新包解压失败，已保留更新包，可重试安装';
  }
}

// Decode only the updater's transport errors. A checksum, local IO error,
// certificate refusal or arbitrary saved text must not look like a reset.
function downloadConnectionMessage(detail: unknown): string | undefined {
  if (typeof detail !== 'string') return;
  const reason = detail.replace(/^(?:Official|Background) download round exhausted: /, '');
  const code = /^HTTP request failed \(WinHTTP (12002|12007|12029|12030), phase=(?:send|headers|body)\)$/.exec(reason)?.[1]
    ?? /^WinHttp(?:Open|Connect|OpenRequest|SendRequest|ReceiveResponse) failed \(WinHTTP\/Win32 (12002|12007|12029|12030)\)$/.exec(reason)?.[1];
  const timeout = /^HTTP request deadline exceeded \(phase=(?:send|headers|body)\)$/.test(reason) ||
    reason === 'Download attempt timed out' || reason === 'Download operation deadline expired';
  if (!code && !timeout) return;
  const message = timeout || code === '12002' ? '下载连接超时' :
    code === '12030' ? '下载连接中断' : '暂时无法连接下载服务器';
  return message + (code ? '（' + code + '）' : '') + '，请稍后点击“继续下载”';
}

function merge(next: UpdateProgressState): void {
  const incomingId = String(next.operationId || '');
  if (incomingId && activeOperation && incomingId !== activeOperation) return;
  if (cacheClearReceipt && incomingId === cacheClearReceipt.operationId && !cacheClearReceipt.current()) return;
  if (next.phase === 'downloaded' && downloadReceipt && incomingId === downloadReceipt.operationId && !downloadReceipt.current()) return;
  if (next.phase === 'downloaded' && (next.background ?? updateSnapshot.background) &&
      !installRequested && pendingTarget && updateInfo.value && isSuccessor(pendingTarget, updateInfo.value)) return;
  if (incomingId) updateSnapshot.operationId = incomingId;
  if (next.phase) updateSnapshot.phase = next.phase as UpdatePhase;
  for (const key of [
    'repairAuthorized', 'installerActive', 'background', 'backgroundPaused', 'downloadActive', 'activeDownloadOperation', 'version', 'attempt', 'nextAttempt', 'retryInSeconds', 'remainingRetrySeconds',
    'downloadedBytes', 'totalBytes', 'percent', 'speedBps',
    'etaSeconds', 'resumedBytes', 'stage', 'sha256',
    'lastError', 'message', 'error', 'updatedAt',
  ] as const) {
    if (next[key] !== undefined) updateSnapshot[key] = next[key] as never;
  }
  if (next.stage === 'download' && next.phase === 'failed' && next.error) {
    const message = downloadConnectionMessage(next.error);
    if (message) {
      updateSnapshot.lastError = next.error;
      updateSnapshot.message = updateSnapshot.error = message;
    }
  }
  if (next.stage === 'install' && next.phase === 'failed' && next.error) {
    const message = archiveFailure(next.error);
    if (message) updateSnapshot.message = updateSnapshot.error = '更新失败：' + message;
  }
}

function restoreSavedUpdateInfo(saved: UpdateProgressState): boolean {
  if (!saved.version || !isValidSha256(saved.sha256)) return false;
  try {
    const order = compareVersions(saved.version, APP_VERSION);
    if (order < 0 || (order === 0 && !(saved.repairAuthorized === true && saved.stage === 'install'))) return false;
  } catch {
    return false;
  }
  updateInfo.value = {
    version: saved.version,
    sha256: saved.sha256.toUpperCase(),
  };
  return true;
}

function matchesUpdateTarget(state: UpdateProgressState, target: UpdateInfo): boolean {
  return state.version === target.version && state.sha256?.toUpperCase() === target.sha256.toUpperCase();
}

async function reconcileDisplacedRepair(current: () => boolean, successor?: UpdateInfo): Promise<boolean> {
  const prior = displacedRepair;
  if (!prior) return false;
  const saved = await observeNativeUpdateState().catch(() => null);
  if (!saved || !current() || displacedRepair !== prior) return false;
  if (saved.repairAuthorized === false && saved.installerActive === false) displacedRepair = null;
  if (!saved.operationId || saved.stage !== 'install' || saved.repairAuthorized !== true ||
      !(saved.phase === 'interrupted' && saved.installerActive === false || saved.phase === 'installing' && saved.installerActive === true) ||
      !(matchesUpdateTarget(saved, prior) || successor && matchesUpdateTarget(saved, successor))) return false;
  displacedRepair = null;
  activeOperation = saved.operationId;
  restoreSavedUpdateInfo(saved);
  merge(saved);
  return true;
}

export async function ensureUpdateManager(): Promise<boolean> {
  if (!offProgress) {
    offProgress = on<UpdateProgressState>('update.progress', next => {
      const receipt = downloadReceipt;
      // Native may have queued the event before the power boundary. Unlike a
      // scoped state read, it cannot publish progress for a retired download.
      if (receipt && next.operationId === receipt.operationId && !receipt.current()) return;
      merge(next);
    });
    // The update manager is process-lifetime, as is its progress listener.
    // Keep its cached authority in the existing shared observer's lifetime.
    onSharedPowerLifecycle(() => {});
  }
  if (initialized) return true;
  if (initialization) return initialization.task;
  const power = getSharedPowerLifecycle();
  let powerKey = sharedPowerPublicationKey(power);
  if (power && powerKey === undefined) return false;
  const generation = maintenanceGeneration;
  const controller = new AbortController();
  const stopPower = onSharedPowerLifecycle(state => {
    if (controller.signal.aborted || (!state && powerKey === undefined)) return;
    const nextKey = sharedPowerPublicationKey(state);
    if (nextKey !== undefined && (powerKey === undefined || nextKey === powerKey)) {
      powerKey = nextKey;
      return;
    }
    // Retire only the state read; submitted transfers keep their owner.
    if (initialization?.controller === controller) initialization = null;
    controller.abort();
  }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
  const task = (async () => {
    try {
      let permit = captureUpdatePermit();
      if (!permit && !power) {
        const deadline = setTimeout(() => controller.abort(), 5000);
        try {
          await withFirstTaskPower(controller.signal, async () => { permit = captureUpdatePermit(); });
        } finally {
          clearTimeout(deadline);
        }
      }
      const saved = await observeNativeUpdateState(controller.signal, undefined, permit);
      if (controller.signal.aborted || !permit?.publicationCurrent() ||
          generation !== maintenanceGeneration || updateCacheState.busy) return false;
      restoreSavedUpdateInfo(saved);
      if (saved.downloadActive && saved.activeDownloadOperation === saved.operationId) {
        activeOperation = saved.operationId || '';
        backgroundAllowed = saved.background === true;
        merge(saved);
      } else if (
        (saved.phase === 'installing' || saved.phase === 'interrupted') &&
        saved.stage === 'install'
      ) {
        if (saved.installerActive === true) {
          activeOperation = saved.operationId || '';
          merge(saved);
        } else merge({ ...saved, phase: 'interrupted', message: saved.message || '上次安装未完成，可重试安装' });
      } else if (saved.phase === 'checking' || saved.phase === 'downloading' || saved.phase === 'validating' || saved.phase === 'installing') {
        merge({ ...saved, phase: 'interrupted', message: '上次下载未完成，可继续下载' });
      } else {
        merge(saved);
      }
      if (!updateInfo.value && !saved.downloadActive) Object.assign(updateSnapshot, initial);
      initialized = true;
      return true;
    } catch {
      /* Native state is optional in preview, but a failed load stays retryable. */
      return false;
    }
  })();
  if (!controller.signal.aborted) initialization = { task, controller };
  try { return await task; }
  finally {
    stopPower();
    if (initialization?.controller === controller) initialization = null;
  }
}

type BackgroundCheck = boolean | 'busy' | 'paused' | 'observing' | 'idle-scope';
function checkFailure(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  const reason = /UPDATE_MANIFEST_UNAVAILABLE/.test(detail)
    ? '已自动尝试备用线路，暂时无法连接更新服务器，请稍后重试'
    : /HTTP request deadline exceeded|WinHTTP (12002|12007|12029|12030)\b/.test(detail)
      ? '暂时无法连接更新服务器，请稍后重试'
      : /UPDATE_MANIFEST_(INVALID|CONFLICT|STALE)/.test(detail)
        ? '服务器返回的版本信息无效或不一致，请稍后重试'
        : detail === 'Update manifest check already running' ? '上一项检查正在结束，请稍后再试' : detail;
  return `检查失败：${reason}`;
}
// Only the explicit Settings action may issue a read-only check alongside an
// adopted transfer. Programmatic checks still respect the transfer lease.
export async function checkFromUpdatePage(appVersion: string): Promise<boolean> {
  const manifestPermit = captureUpdatePermit();
  if (!manifestPermit || transferCheck.busy) return false;
  const checkCurrent = manifestPermit.publicationCurrent;
  await ensureUpdateManager();
  if (!checkCurrent() || installRequested || updateCacheState.busy || updateSnapshot.installerActive) return false;
  // A live background transfer retains its operation ID and exclusive cache
  // lease. A user can independently read the manifest, not launch another ZIP.
  if (updateSnapshot.background && ['downloading','validating'].includes(updateSnapshot.phase)) {
    if (transferCheck.busy) return false;
    const generation = maintenanceGeneration;
    const reader = transferReader = new AbortController();
    const owner = activeOperation, target = updateInfo.value;
    const current = () => reader === transferReader && checkCurrent() && generation === maintenanceGeneration &&
      !installRequested && !updateCacheState.busy;
    transferCheck.busy = true;
    transferCheck.message = '正在手动检查版本，后台下载不受影响';
    try {
      const latest = await checkUpdate(UPDATE_MANIFEST_URL, false, reader.signal, manifestPermit.wire);
      if (!current()) return false;
      acceptLiveManifest();
      // Native observes the new official offer and retires an older background
      // writer. Queue the identity, not a second writer. Its terminal receipt
      // (or the adopted-owner read) is still required before moving the cache.
      if (owner === activeOperation && target && target === updateInfo.value &&
          isSuccessor(latest, target) && (!pendingTarget || isSuccessor(latest, pendingTarget))) {
        pendingTarget = latest;
        // The old writer may already have settled while this read was in flight.
        if (!downloadTask && !['downloading', 'validating'].includes(updateSnapshot.phase)) selectPendingTarget();
      }
      transferCheck.message = `手动检查：服务器最新版本 v${latest.version}`;
      return true;
    } catch (error) {
      if (current()) transferCheck.message = checkFailure(error);
      return false;
    } finally {
      if (reader === transferReader) {
        if (!current()) transferCheck.message = '';
        transferReader = undefined;
        transferCheck.busy = false;
      }
    }
  }
  transferCheck.message = '';
  return checkForUpdate(appVersion);
}

export function checkForUpdate(appVersion: string, background?: boolean, admissionCurrent?: () => boolean): Promise<boolean>;
export function checkForUpdate(appVersion: string, background: true, admissionCurrent: () => boolean, signal: AbortSignal): Promise<BackgroundCheck>;
export async function checkForUpdate(appVersion: string, background = false, admissionCurrent?: () => boolean, signal?: AbortSignal): Promise<BackgroundCheck> {
  const backgroundTicket = backgroundGeneration;
  const manifestPermit = captureUpdatePermit();
  if (!manifestPermit) return false;
  const checkCurrent = () => background
    ? manifestPermit.current() && !signal?.aborted && !backgroundGamePaused && backgroundTicket === backgroundGeneration && (admissionCurrent?.() ?? true)
    : manifestPermit.publicationCurrent();
  if (!checkCurrent()) return false;
  await ensureUpdateManager();
  if (!background && checkCurrent() && !installRequested && !updateCacheState.busy && !updateSnapshot.installerActive) {
    if (backgroundChecking.value) retireVisibleCheck?.();
  }
  if (!checkCurrent() || downloadTask || installRequested || updateCacheState.busy || updateSnapshot.installerActive === true ||
      background && updateSnapshot.stage === 'install' && updateSnapshot.repairAuthorized === true) return false;
  if (['checking', 'downloading', 'validating', 'installing'].includes(updateSnapshot.phase)) return false;
  const priorInfo = updateInfo.value;
  const priorPhase = updateSnapshot.phase;
  const priorInstallFailure = background && updateSnapshot.stage === 'install' && ['failed', 'interrupted'].includes(priorPhase);
  const priorRepair = updateSnapshot.stage === 'install' && updateSnapshot.repairAuthorized === true &&
    priorInfo && matchesUpdateTarget(updateSnapshot, priorInfo) ? priorInfo : null;
  const priorError = updateSnapshot.error;
  const priorOperation = activeOperation;
  const priorDisplay = { operationId: updateSnapshot.operationId, phase: priorPhase, error: priorError, message: updateSnapshot.message };
  const generation = maintenanceGeneration;
  const checkOperation = makeOperationId();
  activeOperation = checkOperation;
  updateSnapshot.operationId = activeOperation;
  updateSnapshot.phase = 'checking';
  updateSnapshot.error = '';
  updateSnapshot.message = '正在检查更新，连接不畅时会自动切换线路';
  const ownsCheck = () => generation === maintenanceGeneration && !updateCacheState.busy &&
    activeOperation === checkOperation && updateSnapshot.operationId === checkOperation && updateInfo.value === priorInfo;
  const restoreCheckDisplay = () => {
    activeOperation = priorOperation;
    Object.assign(updateSnapshot, priorDisplay);
  };
  let displayRetired = false;
  const retire = () => {
    if (!ownsCheck()) return;
    displayRetired = true;
    restoreCheckDisplay();
    backgroundChecking.value = false;
    retireVisibleCheck = undefined;
  };
  retireVisibleCheck = retire;
  backgroundChecking.value = background;
  const acceptCheckResult = () => {
    if (!ownsCheck()) return false;
    if (checkCurrent()) return true;
    // Retire the display without publishing an old manifest or failure.
    restoreCheckDisplay();
    return false;
  };
  try {
    if (!acceptCheckResult()) return false;
    if (!manifestPermit.publicationCurrent()) {
      restoreCheckDisplay();
      return false;
    }
    const info = await checkUpdate(UPDATE_MANIFEST_URL, background, signal, manifestPermit.wire);
    if (displayRetired && signal) return 'busy';
    if (!acceptCheckResult()) return false;
    acceptLiveManifest();
    if (compareVersions(info.version, appVersion) > 0) {
      if (priorRepair && matchesUpdateTarget(info, priorRepair)) {
        restoreCheckDisplay();
        return true;
      }
      if (priorRepair) {
        displacedRepair = priorRepair;
        updateSnapshot.repairAuthorized = false;
      }
      if (!priorInfo || !matchesUpdateTarget(info, priorInfo)) resetTransferDisplay();
      updateInfo.value = info;
      if (priorInstallFailure && priorInfo?.version === info.version && priorInfo.sha256.toUpperCase() === info.sha256.toUpperCase()) {
        Object.assign(updateSnapshot, { phase: priorPhase, stage: 'install', error: priorError,
          message: '上次安装未完成，请在更新页重试安装' });
        return true;
      }
      updateSnapshot.phase = priorPhase === 'downloaded' && priorInfo?.version === info.version && priorInfo.sha256.toUpperCase() === info.sha256.toUpperCase() ? 'downloaded' : 'available';
      updateSnapshot.stage = updateSnapshot.phase === 'downloaded' ? 'install' : 'download';
      updateSnapshot.sha256 = info.sha256;
      updateSnapshot.version = info.version;
      updateSnapshot.message = '发现新版本';
    } else if (priorRepair) {
      restoreCheckDisplay();
    } else {
      if (displacedRepair && await reconcileDisplacedRepair(() => ownsCheck() && checkCurrent(), priorInfo ?? undefined)) return true;
      if (!acceptCheckResult()) return false;
      updateInfo.value = null;
      updateSnapshot.phase = 'latest';
      updateSnapshot.message = '当前已是最新版本';
    }
    return true;
  } catch (error) {
    if (displayRetired && signal) return 'busy';
    if (!acceptCheckResult()) return false;
    // A manifest outage does not invalidate the protected local repair or its cached package.
    if (priorRepair) {
      restoreCheckDisplay();
      return false;
    }
    if (displacedRepair && await reconcileDisplacedRepair(() => ownsCheck() && checkCurrent(), priorInfo ?? undefined)) return false;
    if (!acceptCheckResult()) return false;
    // The old Native read may still be releasing its mutex after local abort.
    if (background && signal && error instanceof IpcRemoteError && error.message === 'Update manifest check already running') {
      restoreCheckDisplay();
      return 'busy';
    }
    const detail = error instanceof Error ? error.message : String(error);
    if (background && /^(UPDATE_BACKGROUND_PAUSED:|Background update (?:paused|disabled))/.test(detail)) {
      restoreCheckDisplay();
      if (!signal) return false;
      if (detail === 'UPDATE_BACKGROUND_PAUSED:idle-scope') return 'idle-scope';
      return detail === 'UPDATE_BACKGROUND_PAUSED:power' || detail.includes('cache cleanup') ||
        detail.includes('disabled') ? 'paused' : 'observing';
    }
    if (background && signal) {
      restoreCheckDisplay();
      throw new Error(checkFailure(error)); // scheduler owns the retry, not the manual status
    }
    updateSnapshot.phase = 'failed';
    updateSnapshot.error = checkFailure(error);
    updateSnapshot.message = updateSnapshot.error;
    return false;
  } finally {
    if (retireVisibleCheck === retire) {
      retireVisibleCheck = undefined;
      backgroundChecking.value = false;
    }
  }
}

function captureUpdatePermit() {
  const power = getSharedPowerLifecycle(), powerScope = sharedPowerWriteScope(power), powerKey = sharedPowerOperationKey(power);
  const powerPublicationRevision = power?.publicationRevision;
  if (power?.known !== true || power.scopeReadbackPending || !powerScope || !powerKey ||
      powerPublicationRevision === undefined || !Number.isSafeInteger(powerPublicationRevision) || powerPublicationRevision < 0) return null;
  const current = () => {
    const live = getSharedPowerLifecycle();
    return live?.known === true && !live.scopeReadbackPending && sharedPowerOperationKey(live) === powerKey;
  };
  return { wire: { powerScope, powerPublicationRevision }, current,
    publicationCurrent: () => current() && getSharedPowerLifecycle()?.publicationRevision === powerPublicationRevision };
}

async function observeNativeUpdateState(signal?: AbortSignal, operationId?: string, permit = captureUpdatePermit()) {
  if (signal?.aborted || !permit?.publicationCurrent()) throw new Error('UPDATE_STATE_POWER_EXPIRED');
  const saved = await readNativeUpdateState(permit.wire, signal, operationId);
  if (signal?.aborted || !permit.current()) throw new Error('UPDATE_STATE_POWER_EXPIRED');
  return saved;
}

/** A verified package is an end state here; only downloadAndInstall may install. */
export function prepareUpdate(options: { background?: boolean; cacheOnly?: boolean } = {}, permit = captureUpdatePermit()): Promise<boolean> {
  if (updateCacheState.busy) return Promise.resolve(false);
  if (downloadTask) return downloadTask;
  let info = updateInfo.value;
  if (!permit || (options.background && backgroundGamePaused) || !info || ['checking', 'downloading', 'validating', 'installing'].includes(updateSnapshot.phase)) return Promise.resolve(false);
  const { current } = permit;
  const canDispatch = () => permit.publicationCurrent() &&
    (!options.background || (backgroundAllowed && !backgroundGamePaused));
  const refreshRoute = !options.background && !options.cacheOnly && updateSnapshot.phase === 'failed' &&
    updateSnapshot.stage === 'download' && matchesUpdateTarget(updateSnapshot, info) &&
    !!downloadConnectionMessage(updateSnapshot.lastError || '');
  const generation = maintenanceGeneration;
  backgroundAllowed = options.background === true;
  const task = (async () => {
   for (;;) {
    if (!canDispatch()) return false;
    const operationId = makeOperationId();
    downloadReceipt = { operationId, current };
    resetTransferDisplay();
    activeOperation = operationId;
    Object.assign(updateSnapshot, { operationId, phase: 'downloading', stage: 'download', version: info.version,
      sha256: info.sha256, background: options.background === true, error: '',
      message: options.cacheOnly ? '正在核验已下载的更新包' : '正在下载更新包' });
    const superseded = () => options.background && !installRequested && pendingTarget && isSuccessor(pendingTarget, info!) ? pendingTarget : null;
    const deferSuccessor = () => {
      activeOperation = makeOperationId();
      Object.assign(updateSnapshot, { operationId: activeOperation, phase: 'interrupted', stage: 'download',
        downloadActive: false, activeDownloadOperation: '', speedBps: 0, etaSeconds: 0, error: '',
        message: '已发现更新版本，等待后台下载' });
    };
    const deferPower = () => {
      activeOperation = makeOperationId();
      Object.assign(updateSnapshot, { operationId: activeOperation, phase: 'interrupted', stage: 'download',
        downloadActive: false, activeDownloadOperation: '', speedBps: 0, etaSeconds: 0, error: '',
        message: '电源状态已变化，请重新确认更新包' });
      return false;
    };
    try {
      // The native worker has idle timeouts and bounded background retry rounds.
      // Read its actual ownership to recover a lost IPC completion without ever
      // releasing the JS cache lock merely because a wall-clock timer expired.
      await new Promise<void>((resolve, reject) => {
        let settled = false, timer: ReturnType<typeof setTimeout>;
        let lastChange = Date.now(), signature = '', observed = false;
        const controller = new AbortController();
        const finish = (error?: unknown) => {
          if (settled) return;
          settled = true; clearTimeout(timer);
          if (retireDownload === retire) retireDownload = null;
          // Discard a lost completion only after native inactivity/retirement
          // was proved, or after the native request itself returned.
          controller.abort();
          error ? reject(error) : resolve();
        };
        const retire = async () => {
          if (!options.background || settled) return settled;
          const receipt = await invoke<{ retired: boolean; active: boolean; activeOperation: string }>(
            'app.retireUpdateDownload', { operationId }, { timeoutMs: 5000 });
          // The actual download can settle while this independent retirement
          // IPC is in flight. Never rewrite the next owner or its status.
          if (settled) return true;
          if (retireDownload !== retire || activeOperation !== operationId || updateSnapshot.operationId !== operationId) return false;
          if (!receipt || receipt.retired !== true) return false;
          if (receipt.active === false && typeof receipt.activeOperation === 'string' && receipt.activeOperation !== operationId) {
            activeOperation = makeOperationId(); updateSnapshot.operationId = activeOperation;
            finish(new Error('后台下载已安全停止，将稍后重试')); return true;
          }
          updateSnapshot.message = '正在停止无进展的后台下载，已下载部分会保留';
          return false;
        };
        retireDownload = retire;
        const poll = async () => {
          try {
            const saved = await observeNativeUpdateState(controller.signal, operationId);
            if (!settled && saved.operationId === operationId) {
              observed = true;
              const nextSignature = [saved.phase, saved.downloadedBytes, saved.attempt, saved.resumedBytes].join(':');
              if (signature !== nextSignature) { signature = nextSignature; lastChange = Date.now(); }
              merge(saved);
              if (saved.downloadActive === false) {
                if (saved.phase === 'downloaded') finish();
                else if (options.cacheOnly && saved.phase === 'interrupted' && !saved.error && !saved.backgroundPaused)
                  finish(new Error('Verified cached update package is unavailable'));
                else if (saved.phase === 'failed' || saved.phase === 'interrupted') finish(new Error(saved.error || saved.message || '下载已中断'));
              }
            }
          } catch { /* Failed state reads never prove a native owner stopped. */ }
          if (!settled && options.background && (updateCacheState.busy || updateSnapshot.backgroundPaused ||
              Date.now() - lastChange >= (observed ? (updateSnapshot.phase === 'validating' ? 600000 : 180000) : 45000))) {
            try { await retire(); } catch { /* No receipt: retain ownership and retry the probe. */ }
          }
          if (!settled) timer = setTimeout(poll, 15000);
        };
        timer = setTimeout(poll, 15000);
        if (!canDispatch()) { finish(new Error('Update download paused for power transition')); return; }
        void downloadUpdate(updatePackageUrl(info.version), info.sha256, operationId, info.version,
          { ...options, ...permit.wire, signal: controller.signal }).then(() => finish(), error => {
            if (settled) return;
            if (!options.background || error instanceof IpcRemoteError) { finish(error); return; }
            // A WebView reset can reject IPC while its native worker survives.
            // Keep ownership until the same inactivity/fence proof as timeout.
            updateSnapshot.message = '更新连接中断，正在确认后台任务状态';
            void retire().catch(() => {});
          });
        // A restart loses the in-memory official offer. Refresh it alongside
        // a manual network retry, never as a prerequisite or a new target.
        // Only Native can admit a mirror after an exact version + SHA match.
        if (refreshRoute && !settled && canDispatch()) {
          void checkUpdate(UPDATE_MANIFEST_URL, false, controller.signal, permit.wire).catch(() => {});
        }
      });
      if (generation !== maintenanceGeneration) return false;
      await waitForSuccessor();
      if (generation !== maintenanceGeneration) return false;
      const successor = superseded();
      if (successor) {
        if (!canDispatch()) { deferSuccessor(); return false; }
        info = successor; pendingTarget = null; updateInfo.value = info; continue;
      }
      if (!current()) return deferPower();
      Object.assign(updateSnapshot, { phase: 'downloaded', stage: 'install', downloadActive:false, activeDownloadOperation:'', percent: 100, speedBps: 0, etaSeconds: 0, error: '', message: '更新包已校验，可安装并重启' });
      return true;
    } catch (error) {
      if (generation !== maintenanceGeneration) return false;
      await waitForSuccessor();
      if (generation !== maintenanceGeneration) return false;
      const successor = superseded();
      if (successor) {
        if (!canDispatch()) { deferSuccessor(); return false; }
        info = successor; pendingTarget = null; updateInfo.value = info; continue;
      }
      if (!current()) return deferPower();
      if (options.cacheOnly && error instanceof Error && error.message === 'Verified cached update package is unavailable') {
        Object.assign(updateSnapshot, { phase: 'interrupted', stage: 'download', error: '', message: '未找到完整更新包，已有进度已保留' });
        return false;
      }
      if (options.background && (updateSnapshot.backgroundPaused || /Background (?:download|update) paused/.test(String(error)))) {
        updateSnapshot.backgroundPaused=true;
        Object.assign(updateSnapshot,{phase:'interrupted',stage:'download',error:'',message:'后台下载已暂停，下载进度已保留'});return false;
      }
      if (!options.background && String(error).includes('Update download paused for power transition')) {
        Object.assign(updateSnapshot,{phase:'interrupted',stage:'download',error:'',message:'下载已暂停，进度已保留'});return false;
      }
      updateSnapshot.phase = 'failed';
      const detail = error instanceof Error ? error.message : String(error);
      updateSnapshot.lastError = detail;
      updateSnapshot.error = downloadConnectionMessage(detail) ?? ('下载失败：' + detail);
      updateSnapshot.message = updateSnapshot.error;
      return false;
    }
   }
  })();
  downloadTask = task;
  void task.finally(() => {
    if (downloadTask !== task) return;
    downloadTask = null; downloadReceipt = null; backgroundAllowed = false;
    if (options.background && generation === maintenanceGeneration) selectPendingTarget();
  });
  return task;
}

async function cancelNativeBackground(): Promise<void> {
  if (!activeOperation) return;
  await invoke('app.cancelUpdateDownload', { operationId: activeOperation }, { timeoutMs: 5000 });
}
export async function cancelBackgroundUpdate(): Promise<void> {
  if (installRequested) return;
  if (updateSnapshot.background && ['downloading','validating'].includes(updateSnapshot.phase)) updateSnapshot.backgroundPaused = true;
  backgroundAllowed = false; backgroundGeneration++;
  await cancelNativeBackground();
}
function isSuccessor(next: UpdateInfo, current: UpdateInfo): boolean {
  try {
    return compareVersions(next.version, APP_VERSION) > 0 &&
      (compareVersions(next.version, current.version) > 0 ||
       (next.version === current.version && next.sha256.toUpperCase() !== current.sha256.toUpperCase()));
  } catch { return false; }
}
// Progress belongs to a (version, SHA) pair, not to the settings page.
// Do not touch the protected journal or a live operation's ownership here.
function resetTransferDisplay(): void {
  Object.assign(updateSnapshot, {
    background: false, backgroundPaused: false, downloadActive: false, activeDownloadOperation: '',
    downloadedBytes: 0, totalBytes: 0, percent: 0, resumedBytes: 0, speedBps: 0, etaSeconds: 0,
    attempt: 0, nextAttempt: 0, retryInSeconds: 0, remainingRetrySeconds: 0, lastError: '', updatedAt: 0,
  });
}
function selectPendingTarget(): void {
  if (!pendingTarget || installRequested || updateSnapshot.phase === 'checking' || updateSnapshot.installerActive === true ||
      updateSnapshot.phase === 'installing' || updateSnapshot.stage === 'install' && updateSnapshot.repairAuthorized === true ||
      backgroundGamePaused || updateCacheState.busy) return;
  if (updateInfo.value && !isSuccessor(pendingTarget, updateInfo.value)) { pendingTarget = null; return; }
  updateInfo.value = pendingTarget; pendingTarget = null;
  resetTransferDisplay();
  activeOperation = makeOperationId();
  Object.assign(updateSnapshot, initial, { phase: 'available', operationId: activeOperation, stage: 'download',
    version: updateInfo.value.version, sha256: updateInfo.value.sha256, message: '已切换至最新版本，等待后台下载' });
}
export function setBackgroundGamePaused(paused: boolean): void {
  backgroundGamePaused = paused;
  if (paused) { void cancelBackgroundUpdate().catch(() => {}); }
  else if (!downloadTask && !['downloading', 'validating', 'installing'].includes(updateSnapshot.phase)) selectPendingTarget();
}
/** A persisted successor hint prevents a killed renderer from resuming or
 * announcing an old package that it already knows has been superseded. */
export async function restoreBackgroundTarget(next: UpdateInfo, source: 'manifest' | 'policy' = 'manifest'): Promise<void> {
  if (source === 'policy' && liveManifestObserved) return;
  if (updateCacheState.busy || !isValidSha256(next.sha256) || compareVersions(next.version, APP_VERSION) <= 0) return;
  if (updateInfo.value && !isSuccessor(next, updateInfo.value)) return;
  if (pendingTarget && !isSuccessor(next, pendingTarget)) return;
  pendingTarget = next;
  pendingPolicyHint = source === 'policy' ? next : null;
  if (installRequested || updateSnapshot.installerActive === true || updateSnapshot.phase === 'installing' ||
      updateSnapshot.stage === 'install' && updateSnapshot.repairAuthorized === true) return;
  if (downloadTask || ['downloading', 'validating'].includes(updateSnapshot.phase)) await cancelNativeBackground();
  else selectPendingTarget();
}
/** Read-only manifest probing is allowed during a background transfer. It never
 * changes a user-owned install or bypasses the download/cache ownership lease. */
export function probeBackgroundSuccessor(
  permit: PredownloadWritePermit,
  admissionCurrent?: () => boolean,
  manifestSignal?: AbortSignal,
): Promise<void> {
  if (successorProbe) return successorProbe;
  const generation = backgroundGeneration;
  const current = () => !updateCacheState.busy && !backgroundGamePaused && !installRequested &&
    generation === backgroundGeneration && backgroundAllowed && (admissionCurrent?.() ?? true);
  if (!current() || !permit.current() || !updateInfo.value || !['downloading', 'validating'].includes(updateSnapshot.phase)) return Promise.resolve();
  const task = (async () => {
    const next = await checkUpdate(UPDATE_MANIFEST_URL, true, manifestSignal, permit.wire);
    if (manifestSignal?.aborted || !current() || !permit.current() || !updateInfo.value) return;
    acceptLiveManifest();
    if (!isSuccessor(next, updateInfo.value) || (pendingTarget && !isSuccessor(next, pendingTarget))) return;
    const saved = await invoke<boolean>('app.updatePredownloadTarget', { version: next.version, sha256: next.sha256, ...permit.wire }, { timeoutMs: 5000 });
    // Saving the hint must precede cancellation: a crash in the handoff may not
    // bring an obsolete package back as a fresh ready notification.
    if (saved !== true || manifestSignal?.aborted || !current() || !permit.current()) return;
    await restoreBackgroundTarget(next);
  })();
  successorProbe = task;
  void task.finally(() => { if (successorProbe === task) successorProbe = null; }).catch(() => {});
  return task;
}

/** Refresh an adopted native operation while its original observation is current. */
export async function refreshAdoptedUpdate(admissionCurrent?: () => boolean, signal?: AbortSignal): Promise<void> {
  const generation = maintenanceGeneration, operation = activeOperation;
  const { operationId, phase, stage, installerActive } = updateSnapshot;
  const observingHandoff = phase === 'installing' && stage === 'install' && !!operationId;
  const current = () => generation === maintenanceGeneration && !updateCacheState.busy && !installRequested &&
    activeOperation === operation && updateSnapshot.operationId === operationId &&
    updateSnapshot.phase === phase && updateSnapshot.stage === stage && updateSnapshot.installerActive === installerActive && !signal?.aborted && (admissionCurrent?.() ?? true);
  if (!current()) return;
  // Reuse the service's bounded refresh opportunity, including while automatic
  // downloads are disabled or paused for a game. This never launches an install.
  if (installerActive === true || observingHandoff) {
    const target = updateInfo.value;
    const saved = await observeNativeUpdateState(signal);
    if (!current() || updateInfo.value !== target) return;
    const differentOperation = !!saved.operationId && saved.operationId !== operationId;
    const restoredPrior = differentOperation && saved.restoredFromOperationId === operationId && saved.repairAuthorized === true &&
      saved.installerActive === false && saved.stage === 'install' && saved.phase === 'interrupted';
    if (differentOperation && !restoredPrior) return;
    // A new handoff has no adopted installer identity yet. Don't free it
    // based on an empty, stale or unrelated native snapshot.
    if (installerActive !== true && !restoredPrior && (!target || saved.operationId !== operationId || saved.stage !== 'install' ||
        !matchesUpdateTarget(saved, target) || !(saved.installerActive === true && saved.phase === 'installing' ||
        saved.installerActive === false && typeof saved.repairAuthorized === 'boolean' &&
        ['completed', 'failed', 'interrupted'].includes(saved.phase || '')))) return;
    if (!restoreSavedUpdateInfo(saved) && differentOperation) return;
    activeOperation = saved.operationId || '';
    merge(saved);
    if (saved.installerActive === false && saved.repairAuthorized === false &&
        ['completed', 'failed', 'interrupted'].includes(saved.phase || '')) selectPendingTarget();
    return;
  }
  if (downloadTask || !['downloading', 'validating'].includes(phase)) return;
  const saved = await observeNativeUpdateState(signal, operation);
  if (!current() || downloadTask || saved.operationId !== operation) return;
  merge(saved);
  if (saved.downloadActive === false && saved.phase !== 'downloaded' && updateSnapshot.backgroundPaused) { updateSnapshot.phase='interrupted';updateSnapshot.stage='download'; }
  if (saved.downloadActive === false && pendingTarget && !backgroundGamePaused) { selectPendingTarget(); return; }
  if (saved.downloadActive === false && ['downloading', 'validating'].includes(updateSnapshot.phase)) {
    updateSnapshot.phase = 'interrupted';
    updateSnapshot.stage = 'download';
  }
}

export async function downloadAndInstall(accepted?: () => void): Promise<void> {
  const permit = captureUpdatePermit();
  if (updateSnapshot.installerActive === true || (updateSnapshot.phase === 'installing' && updateSnapshot.stage === 'install')) {
    await refreshAdoptedUpdate();
    if (updateSnapshot.installerActive === true) return;
  }
  const info = updateInfo.value;
  const retryable = ['available', 'failed', 'interrupted'].includes(updateSnapshot.phase);
  if (!permit?.publicationCurrent() || updateCacheState.busy || !info || installRequested || (!retryable && updateSnapshot.phase !== 'downloaded' && !downloadTask)) return;
  const repairing = !downloadTask && updateSnapshot.stage === 'install' && updateSnapshot.repairAuthorized === true;
  installRequested = true;
  retireTransferCheck();
  const installSelected = async (operationId: string, target: UpdateInfo) => {
    if (!permit.publicationCurrent()) throw new IpcPostError('UPDATE_INSTALL_POWER_EXPIRED');
    const receipt = await installUpdate(operationId, target.version, target.sha256, permit.wire);
    if (receipt === true && permit.publicationCurrent() && activeOperation === operationId && updateSnapshot.operationId === operationId && updateInfo.value === target) accepted?.();
  };
  try {
    const retryInstall = !downloadTask && updateSnapshot.stage === 'install';
    if (retryInstall) {
      const operationId = makeOperationId(); activeOperation = operationId; updateSnapshot.operationId = operationId;
      updateSnapshot.phase = 'installing'; updateSnapshot.message = '正在安装并重启程序';
      try { await installSelected(operationId, info); return; }
      catch (error) {
        // Only a definite cache failure permits a second install submission.
        // Transport errors do not tell us whether the first helper started.
        if (!(error instanceof IpcRemoteError) ||
            !['No update package downloaded', 'Update package checksum mismatch before installation'].includes(error.message)) throw error;
        updateSnapshot.phase = 'interrupted'; updateSnapshot.stage = 'download';
        if (!permit.publicationCurrent()) {
          if (repairing) updateSnapshot.stage = 'install';
          return;
        }
      }
    }
    if (!await prepareUpdate({}, permit)) {
      if (repairing && updateInfo.value === info && updateSnapshot.repairAuthorized === true && updateSnapshot.stage === 'download') {
        // Keep the protected target selected even if refilling its cache failed.
        updateSnapshot.stage = 'install';
      }
      return;
    }
    const readyInfo = updateInfo.value;
    if (!permit.publicationCurrent() || !readyInfo || !matchesUpdateTarget(readyInfo, info) || updateSnapshot.phase !== 'downloaded') return;
    const operationId = makeOperationId(); activeOperation = operationId; updateSnapshot.operationId = operationId;
    updateSnapshot.phase = 'installing'; updateSnapshot.stage = 'install';
    updateSnapshot.message = '正在安装并重启程序';
    await installSelected(operationId, readyInfo);
  } catch (error) {
    if (error instanceof Error && ['UPDATE_INSTALL_POWER_EXPIRED', 'power policy write scope expired'].includes(error.message)) {
      Object.assign(updateSnapshot, { phase: 'interrupted', stage: 'install', error: '', message: '电源状态已变化，安装未开始，请重新确认' });
      return;
    }
    // A lost reply or inconclusive post-launch observation cannot retire the
    // submitted handoff. Only a matching Native state read can do that.
    if (updateSnapshot.phase === 'installing' && !(error instanceof IpcPostError) &&
        (!(error instanceof IpcRemoteError) || /^UPDATE_INSTALLER_(HELPER_OBSERVATION_FAILED|START_FAILED):/.test(error.message))) {
      updateSnapshot.message = '正在确认安装助手状态';
      return;
    }
    updateSnapshot.phase = 'failed';
    const detail = error instanceof Error ? error.message : String(error);
    updateSnapshot.error = '更新失败：' + (archiveFailure(detail) ?? detail);
    updateSnapshot.message = updateSnapshot.error;
  } finally {
    try {
      if (displacedRepair && ['failed', 'interrupted'].includes(updateSnapshot.phase)) {
        const operation = activeOperation, target = updateInfo.value;
        await reconcileDisplacedRepair(() => activeOperation === operation && updateInfo.value === target, target ?? undefined);
      }
    } finally { installRequested = false; }
  }
}

/** Delete re-downloadable packages only after a queued/live background owner
 * has been fenced. The native mutex remains the authority for all cache IO. */
export async function clearUpdateCache(): Promise<boolean> {
  if (updateCacheState.busy) return false;
  if (installRequested || updateSnapshot.repairAuthorized === true || updateSnapshot.phase === 'installing' ||
      (!updateSnapshot.background && ['downloading', 'validating'].includes(updateSnapshot.phase))) {
    updateCacheState.error = '请等待手动下载或安装结束后再清理';
    updateCacheState.message = updateCacheState.error; return false;
  }
  const permit = captureUpdatePermit();
  const expired = '电源状态已变化，已停止清理；如需继续请重新确认';
  if (!permit) {
    Object.assign(updateCacheState, {error:expired, message:expired, bytesFreed:0});
    return false;
  }
  const requireCurrent = () => { if (!permit.publicationCurrent()) throw Error(expired); };
  // Restore the prior display before invalidating the reader. A busy,
  // interrupted or lost cleanup receipt must not leave a permanent spinner.
  retireVisibleCheck?.();
  Object.assign(updateCacheState, { busy: true, error: '', bytesFreed: 0, message: '正在停止后台下载并清理更新缓存' });
  maintenanceGeneration++;
  retireTransferCheck();
  for (const release of maintenanceWaiters) release();
  maintenanceWaiters.clear();
  updateCacheState.revision++;
  backgroundGeneration++; backgroundAllowed = false; pendingTarget = null; pendingPolicyHint = null;
  try {
    // The retirement endpoint also fences POSTs still waiting in the IPC queue.
    const deadline = Date.now() + 45000;
    if (updateSnapshot.background && activeOperation) {
      for (;;) {
        requireCurrent();
        let stopped = false;
        if (retireDownload) stopped = await retireDownload();
        else {
          const proof = await invoke<{retired:boolean;active:boolean;activeOperation:string}>(
            'app.retireUpdateDownload', {operationId:activeOperation}, {timeoutMs:5000});
          stopped = proof?.retired === true && proof.active === false &&
            typeof proof.activeOperation === 'string' && proof.activeOperation !== activeOperation;
        }
        if (stopped) break;
        if (Date.now() >= deadline) throw Error('下载任务仍在停止，请稍后重试清理');
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    requireCurrent();
    if (downloadTask) await downloadTask;
    requireCurrent();
    if (updateSnapshot.background && ['downloading', 'validating'].includes(updateSnapshot.phase))
      Object.assign(updateSnapshot, {phase:'interrupted',stage:'download',downloadActive:false,activeDownloadOperation:''});
    const operationId = activeOperation = makeOperationId();
    cacheClearReceipt = {operationId, current: permit.publicationCurrent};
    const receipt = await invoke<{ok:boolean;busy:boolean;bytesFreed:number;message:string;powerInterrupted?:boolean}>(
      'app.clearUpdateCache', {operationId, ...permit.wire}, {timeoutMs:45000});
    if (!receipt || typeof receipt.ok !== 'boolean' || typeof receipt.busy !== 'boolean' || (receipt.ok && receipt.busy) ||
        !Number.isFinite(receipt.bytesFreed) || receipt.bytesFreed < 0)
      throw Error('清理结果未获确认，请稍后重试');
    updateCacheState.bytesFreed = receipt.bytesFreed;
    // Preserve acknowledged deletion bytes, but never reset a successor view from an old receipt.
    if (receipt.powerInterrupted || !permit.publicationCurrent() || activeOperation !== operationId) {
      updateCacheState.message = updateCacheState.error = receipt.ok
        ? '更新缓存已清理，电源状态已变化，请重新检查更新状态' : expired;
      return false;
    }
    if (!receipt.busy) {
      updateInfo.value = null;
      Object.assign(updateSnapshot, initial, {operationId:activeOperation});
    }
    updateCacheState.message = receipt.message || (receipt.ok ? '更新缓存已清理' : '清理未完成，请稍后重试');
    if (!receipt.ok) { updateCacheState.error = updateCacheState.message; return false; }
    return true;
  } catch (error) {
    updateCacheState.error = error instanceof Error ? error.message : String(error);
    updateCacheState.message = '清理未完成：' + updateCacheState.error;
    return false;
  } finally {
    updateCacheState.busy = false; updateCacheState.revision++;
    // A failed retirement must keep the original owner visible for a retry.
  }
}
