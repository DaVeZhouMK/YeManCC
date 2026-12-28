import { resolveFanHostConfig, joinWindowsPath, parseJson, type FanHostConfig, type FanHostPayloadManifest } from './fanHost/startupConfiguration';
import { resolveFanHostDeployment, type FanHostDeploymentIo } from './fanHost/deployment';
import { evaluateFanDeviceGate, type FanDeviceGateResult } from './fanHost/capabilityAdmission';
import { captureBug, observeFanFault } from '../bug-report/client';
import { BUG_REPORTING_AVAILABLE } from '../bug-report/availability';
// [LIFECYCLE:FAN:ENTRY] 先读 ./fanHost/README.md，按节点联读准入/取消/成功与原验证。
// Stable public entry: existing App/UI/tests keep importing from './fanHost'.
export { FAN_HOST_PROTOCOL_VERSION, FAN_HOST_DEFAULT_PORT, HC_FAN_DEPENDENCY_MANIFEST, resolveFanHostConfig } from './fanHost/startupConfiguration';
export type { FanHostDependency, FanHostConfig } from './fanHost/startupConfiguration';
export { resolveFanHostDeployment } from './fanHost/deployment';
export type { FanHostDeploymentIo, FanHostDeploymentDecision } from './fanHost/deployment';
export { evaluateFanDeviceGate } from './fanHost/capabilityAdmission';
export type { FanDeviceGateResult } from './fanHost/capabilityAdmission';
import { setFanNavigationControl } from './fanFeature';
import { captureBootPreferenceWrite, type BootPreferenceWrite, type BootPreferenceContext } from './bootModeGlobalPreferences';
import { app as nativeApp, fs as nativeFs, http, proc as nativeProc, shell as nativeShell, powerLifecycle, type PowerLifecycleState, type FanActivitySnapshot, type FanManualWakeResult, type FanStartupOffRequest } from './api';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, isUiPowerReady, sharedPowerWriteScope, type SharedPowerWriteScope } from './powerLifecycleState';
import { hasRetiredSourceFanResources, hasSafeSourceFanRelease, resolveFanSnapshotGenerationValues, isNoPowerOperationReceipt, isColdUnopenedFanHost, isCompleteAdmissibleHcSession, hasBlockingFanTransition, hasFailedFanOperation, awaitsPublicFanResumeGrant, supersededPublicFanResumeAttempt, type FanSnapshotGenerationEvidence } from './fanSessionEvidence';
import { ensureFanHostInstaller } from './fanHostInstallerRepair';
import {
  createFanApiAdapter,
  isFanReplayCurve,
  isFanHttpTransportFailure,
  FanApiError,
  HttpFanApiAdapter,
  type FanApiAdapter,
  type FanHandshake,
  type FanLease,
  type FanNode,
  type FanState,
} from './fanApi';
import { fanDiagnosticLog, fanDiagnosticLogLazy, fanDiagnosticLoggingEnabled, fanLifecycleEvidence, getFanDiagnosticLoggingEpoch, setFanDiagnosticPowerGeneration } from './fanDiagnostics';
import { IpcRemoteError, IpcTimeoutError, isNativeRuntime } from './ipc';
import { FanCoordinatorGate, type FanCoordinatorPowerEvent } from './hardwareCoordinator';
import { parseAiFanMockSession, aiFanMockArguments, aiFanMockHandshakeAllowed, aiFanMockStateAllowed, aiFanRuntimeEvidence, type AiFanMockSession } from './aiFanMock';

// Fan startup must release its pending UI owner if one native reply is lost.
// These deadlines retire only the IPC observer: an unknown write/launch is never
// declared cancelled or automatically repeated here. Existing exact-image and
// authenticated resident adoption still reconcile the next explicit request.
const FAN_STARTUP_READ_TIMEOUT_MS = 5000;
const FAN_STARTUP_MUTATION_TIMEOUT_MS = 15000;
const fs = {
  ...nativeFs,
  exists: (path: string) => nativeFs.exists(path, FAN_STARTUP_READ_TIMEOUT_MS),
  readTextFile: (path: string, maxBytes = 1 << 20) => nativeFs.readTextFile(path, maxBytes,
    { timeoutMs: FAN_STARTUP_READ_TIMEOUT_MS, bounded: true }),
  mkdir: (path: string, options: BootPreferenceWrite = {}) => nativeFs.mkdir(path, FAN_STARTUP_MUTATION_TIMEOUT_MS, options),
  writeTextFileAtomic: (path: string, content: string, expectedContent?: string | null, options: BootPreferenceWrite = {}) =>
    nativeFs.writeTextFileAtomic(path, content, FAN_STARTUP_MUTATION_TIMEOUT_MS,
      expectedContent === undefined && options.bootContext === undefined ? undefined
        : { ...options, ...(expectedContent === undefined ? {} : { expectedContent }) }),
};
const app = {
  ...nativeApp,
  dataDir: () => nativeApp.dataDir(FAN_STARTUP_READ_TIMEOUT_MS),
  pid: () => nativeApp.pid(FAN_STARTUP_READ_TIMEOUT_MS),
};
const proc = {
  ...nativeProc,
  identity: (pid: number, exitOf?: string, timeoutMs = FAN_STARTUP_READ_TIMEOUT_MS) => nativeProc.identity(pid, timeoutMs, exitOf),
  terminateExact: (pid: number, processCreated: string, path: string) =>
    nativeProc.terminateExact(pid, processCreated, path, FAN_STARTUP_MUTATION_TIMEOUT_MS),
  terminateTree: (pid: number) => nativeProc.terminateTree(pid, FAN_STARTUP_MUTATION_TIMEOUT_MS),
};
const shell = {
  ...nativeShell,
  hidden: (program: string, args: string[] = [], options: BootPreferenceWrite = {}) =>
    nativeShell.hidden(program, args, FAN_STARTUP_MUTATION_TIMEOUT_MS, false, options),
};

/**
 * Real-host integration boundary.
 *
 * This flag is deliberately independent from the UI import flag.  Keeping a
 * second gate makes the real Host independently reversible from the UI import.
 */
export const FAN_REAL_HOST_ENABLED = true;
const FAN_HOST_V3_ADAPTER_FILE = 'YeManFanHcAdapter.dll';
// 租约协议完整性（第七十七批 C/E-③，2026-09-12 用户批准）：Host 端 lease
// TTL=15s（FanLab\real-host\Program.cs MonoMs()+15000），续租是协调层【架构需求】
// 协议的双侧义务，不是定时冗余。前端以 5s < TTL 周期续租；E9 曾误删心跳导致
// LEASE_INVALID（0912-15 实锤），本版恢复。guard/双锁/recover 维持 E9 删除面。
const DEFAULT_LEASE_RENEWAL_INTERVAL_MS = 5000;
// Retained only for adapter/option compatibility; YMCC no longer schedules a
// resident fan-guard loop.
const FAN_GUARD_INTERVAL_MS = 10_000;
/**
 * R2（FAN-926R 唤醒租约与有界等待裁决 §4.2）：恢复期等待的**客户端**预算。
 * 这是"客户端等多久才放弃接入"的**绝对截止**（单调时间，从该次任务开始只设一次），
 * 与宿主内部 lease TTL 是两个不同概念，也**不**重置宿主既有的 60 s 恢复总预算。
 */
const RESUME_WAIT_DEADLINE_MS = 15_000;
/** §4.2：宿主建议间隔（`retryAfterMs`）经校验后限于 250–1000 ms；无合法值用 250 ms。 */
const RESUME_WAIT_MIN_INTERVAL_MS = 250;
const RESUME_WAIT_MAX_INTERVAL_MS = 1000;
/** §4.2：单次探测的超时不得超过剩余预算；下限保证传输层不会因过小超时被误判为失败。 */
const RESUME_WAIT_MIN_PROBE_TIMEOUT_MS = 500;
const RESUME_WAIT_MAX_PROBE_TIMEOUT_MS = 5_000;
/**
 * FAN-938 R5 §3：Fan 恢复 owner 的退避节拍（毫秒，末位为上限）。
 * 单次准入超时/未就绪**不**结束恢复任务：owner 以该序列重试，直到本代设备写入
 * 许可成立（或出现认证/外部 owner 这类需要人工介入的终态）。
 */
const RECOVERY_BACKOFF_MS = [250, 500, 1000, 2000, 5000] as const;
/**
 * FAN-938 R6 §P3：旧 Fan Host 被判定"未落定"后，给优雅退出一次有界观察窗口，
 * 之后必须用绑定了 PID+processCreated+path 的精确句柄终止确认（`process.terminateExact`）。
 * 旧 HTTP/端口消失不能代替退出证明。
 */
const FAN_PREVIOUS_HOST_EXIT_OBSERVE_MS = 4000;

function cloneFanNodes(nodes: readonly FanNode[]): FanNode[] {
  return nodes.map(({ tempC, dutyPercent }) => ({ tempC, dutyPercent }));
}

/** 单调时钟（§4.2 要求"单调时间绝对截止"；无 performance 时退回 Date.now）。 */
function monotonicNowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === 'function' ? perf.now() : Date.now();
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, Math.max(0, ms)); });
}

/**
 * FAN-927 §3/§5：生产环境的 native 活动记录读取。不可读/超时一律返回 null，
 * 使调用方 fail-closed（没有依据就**不**动作，既不启动 Host 也不写硬件）。
 */
async function defaultReadNativeActivity(): Promise<FanActivitySnapshot | null> {
  try {
    const snapshot = await app.fanActivity();
    if (!snapshot || typeof snapshot !== 'object') return null;
    return snapshot;
  } catch {
    return null;
  }
}

function describeUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type FanHostLifecycleState =
  | 'disabled'
  | 'stopped'
  | 'starting'
  | 'handshaking'
  | 'ready'
  | 'awaiting-control'
  | 'suspended'
  | 'conflict-locked'
  | 'fault-locked'
  | 'unknown';

/**
 * FAN-926R item 3: the public lifecycle contract. `FanHostLifecycleState` stays
 * the internal implementation detail; this projection is the stable vocabulary
 * that the UI, the gates and the delivery report depend on.
 *
 *   disabled   - the Fan Host feature is off in this build
 *   stopped    - admitted, but no Host, no handshake, no HC session, no timer
 *   starting   - a start was requested; spawn + handshake are in flight
 *   ready      - the handshake was accepted; no HC write authority yet
 *   active     - the formal HC receipt is held and hardware writes are live
 *   recovering - the Host owns an OEM restore / post-sleep rebuild window
 *   failed     - the last operation failed; an explicit retry is required
 */
export type FanHostPhase =
  | 'disabled'
  | 'stopped'
  | 'starting'
  | 'ready'
  | 'active'
  | 'recovering'
  | 'failed';

/** FAN-926R §2.1 / FAN-932 §2.3: what entering the fan page is allowed to do.
 *   idle                   - show the page; start nothing
 *   adopt-resident-session - read back a session that is already resident
 * Cold start and page entry never start the Host. FAN-932 keeps this rule: the
 * page entry is NOT a start path. The `startupDesired.fanControl` preference is
 * consumed only by the App-level boot / wake auto-start orchestration (see
 * `ensureFanAutoStart` in App.vue), never by page entry. */
export type FanEntryAction = 'idle' | 'adopt-resident-session';
export function resolveFanEntryAction(phase: FanHostPhase): FanEntryAction {
  return phase === 'stopped' || phase === 'disabled' ? 'idle' : 'adopt-resident-session';
}

function createSessionToken(): string {
  const bytes = new Uint8Array(32);
  try {
    globalThis.crypto?.getRandomValues(bytes);
  } catch { /* fall through to a local entropy fallback */ }
  // The token is a same-user loopback capability. WebView builds normally
  // provide crypto.getRandomValues, but a missing WebCrypto surface must not
  // silently create an all-zero token that can be guessed by another local
  // process.
  if (bytes.every((value) => value === 0)) {
    const seed = `${Date.now()}-${Math.random()}-${Math.random()}`;
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = (seed.charCodeAt(i % seed.length) + Math.floor(Math.random() * 256) + i * 31) & 0xff;
    }
  }
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function isSessionToken(value: string | undefined): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value.trim());
}

/** A missing capability is distinct from an unreadable or malformed original.
 * Only native's explicit absence permits migration/creation on an explicit start.
 * No raw credential or read error is included in diagnostics. */
async function readFanSessionToken(path: string): Promise<string | undefined> {
  const exists = await fs.exists(path);
  if (exists === false) return undefined;
  if (exists !== true) throw new Error('FAN_SESSION_EXISTENCE_UNKNOWN');
  const token = (await fs.readTextFile(path, 4096)).trim();
  if (!isSessionToken(token)) throw new Error('FAN_SESSION_TOKEN_INVALID');
  return token;
}

/** Publish a new/migrated capability only after the next reader sees exactly it. */
async function persistFanSessionToken(path: string, token: string, options: BootPreferenceWrite = {}): Promise<string> {
  // The fixed-path native writer never replaces an intervening original.
  await app.prepareFormalFanSession(token, options);
  const persisted = await readFanSessionToken(path);
  if (persisted !== token) throw new Error('FAN_SESSION_TOKEN_WRITE_UNCONFIRMED');
  return token;
}

/**
 * 203/Fan b141（FAN925B §4.3 / CP-05）：凭据的**非秘密**版本标识 = sha256(token) 前 8 位
 * 小写十六进制，与 native `fanCredentialVersionId` / Host `CredentialVersionId` 同算法同格式
 * （可跨端对账）。**不是**凭据、不是前缀、不可反推；只用于把三份副本对齐到同一版本。
 */
async function sessionTokenFingerprint(token: string): Promise<string> {
  if (!isSessionToken(token)) return '';
  try {
    const digest = await globalThis.crypto?.subtle?.digest('SHA-256', new TextEncoder().encode(token));
    if (!digest) return '';
    return Array.from(new Uint8Array(digest).slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}

function readRemoteFanStateName(body: string): string {
  try {
    const parsed = JSON.parse(body || '{}');
    if (typeof parsed?.state === 'string') return parsed.state;
    if (typeof parsed?.state?.state === 'string') return parsed.state.state;
    return '';
  } catch {
    return '';
  }
}

function isLiveResidentFanState(stateName: string): boolean {
  const state = stateName.toLowerCase();
  return state === 'suspended' || state === 'resuming' || state === 'resumed'
    || state === 'ready' || state === 'open' || state === 'awaitingcontrol'
    || state === 'starting' || state === 'handshaking';
}

function isSuspendedFanState(stateName: string | undefined, powerState?: string): boolean {
  const state = String(stateName ?? '').toLowerCase();
  const power = String(powerState ?? '').toLowerCase();
  return state === 'suspended' || state === 'resuming' || power === 'suspended';
}

/**
 * A successful unauthenticated health response is the only evidence that a
 * resident Host predates the loopback session-token boundary. A 401 response
 * with a mismatched token is deliberately not treated as legacy.
 */
export function isLegacyUnauthenticatedFanHostHealth(
  response: { status: number; body: string } | null | undefined,
  protocolVersion: number,
): boolean {
  if (!response || response.status < 200 || response.status >= 300) return false;
  try {
    const payload = JSON.parse(response.body || '{}');
    return payload?.host === 'YeManFanHost' && payload?.protocolVersion === protocolVersion;
  } catch {
    return false;
  }
}

async function resolveRuntimeFromPayloadManifest(config: FanHostConfig): Promise<void> {
  const manifestPath = joinWindowsPath(config.hostDirectory, 'YeManFanHost.payload.json');
  if (!(await fs.exists(manifestPath))) return;
  try {
    const raw = await fs.readTextFile(manifestPath, 2 * 1024 * 1024);
    const manifest = parseJson<FanHostPayloadManifest>(raw);
    const runtimeManifest = typeof manifest.runtimeManifest === 'string' ? manifest.runtimeManifest.trim() : '';
    if (!/^\.\.[\\/][^\\/]+(?:[\\/][^\\/]+)*[\\/]HandheldCompanion\.runtime\.json$/i.test(runtimeManifest) ||
        runtimeManifest.slice(3).includes('..')) return;
    const hostParent = config.hostDirectory.replace(/[\\/]fan-host(?:-v2)?$/i, '');
    const runtimeManifestPath = joinWindowsPath(hostParent, runtimeManifest.slice(3));
    const marker = '\\HandheldCompanion.runtime.json';
    if (!runtimeManifestPath.toLowerCase().endsWith(marker.toLowerCase())) return;
    const lastSlash = runtimeManifestPath.lastIndexOf('\\');
    if (lastSlash <= 0) return;
    const runtimeDirectory = runtimeManifestPath.slice(0, lastSlash);
    config.hcRuntimeDirectory = runtimeDirectory;
    config.hcAssemblyPath = joinWindowsPath(runtimeDirectory, 'HandheldCompanion.dll');
  } catch { /* dependency validation reports the authoritative failure */ }
}

export interface FanHostProcess {
  pid: number;
  executable: string;
  /** Creation time captured at launch/adoption; never rebind a reused PID at stop. */
  processCreated?: string;
  /** True when start() reattached a live Host instead of launching a new one. */
  adopted?: boolean;
}

type FanHostLaunchGuard = (stage?: 'spawn') => void | Promise<void>;

// The native census is intentionally nonblocking and may be busy at boot.
// Retry only an explicit incomplete-census reply, never a timeout, a failed
// launch or a write. An unknown result must never authorize a second Host.
async function readFanStartupResident(config: FanHostConfig, guard?: FanHostLaunchGuard) {
  const path = config.hostExecutable;
  // An explicit busy reply can arrive late during boot. Give the first
  // refusal its own short retry window, never renewed by later replies.
  // Cap retry admission from entry; the existing IPC timeout is unchanged.
  const retryCutoff = monotonicNowMs() + 4000;
  let deadline = retryCutoff;
  for (let attempt = 0; ; ++attempt) {
    let resident: Awaited<ReturnType<typeof proc.findExact>>;
    try {
      resident = await proc.findExact(path);
    } catch (error) {
      if (!(error instanceof IpcRemoteError) || error.message !== 'PROCESS_INVENTORY_UNAVAILABLE' ||
          attempt >= 2) throw error;
      const refusedAt = monotonicNowMs();
      if (attempt === 0) deadline = Math.min(retryCutoff, refusedAt + 750);
      if (refusedAt >= deadline) throw error;
      await sleepMs(attempt === 0 ? 60 : 180);
      await guard?.();
      if (config.hostExecutable !== path || monotonicNowMs() >= deadline) throw error;
      continue;
    }
    if (attempt > 0) {
      await guard?.();
      if (config.hostExecutable !== path) throw new Error('FAN_STARTUP_TARGET_CHANGED');
    }
    return resident;
  }
}
type FanTimeoutRecovery = { credential?: { path: string; token: string } };

export interface FanHostLauncher {
  start(config: FanHostConfig, assertCurrent?: FanHostLaunchGuard, options?: BootPreferenceWrite): Promise<FanHostProcess>;
  stop(process: FanHostProcess): Promise<void>;
}

/** Native launcher is only called after the independent real-host Gate. */
export class NativeFanHostLauncher implements FanHostLauncher {
  private static readonly sharedPowerBusinessProfile = 'native-f5-deadline-v1';
  private readonly aiOwnedPids = new Set<number>();
  /**
   * FAN-926R UX-1（2026-09-27，用户反馈"按阶段显示文字"）：把启动**阶段**只读地报告给
   * 调用方，供风扇页把"首次启用"那段十几秒讲清楚。
   *
   * 硬约束：**只报告**。它不改变启动顺序、不改变任何准入/写入判定，也不发起任何额外
   * I/O；真正的阶段来源仍是同一个 `lifecycle.start-stage` 诊断行（行内容不变）。
   */
  constructor(private readonly onStage?: (stage: string) => void) {}

  async start(config: FanHostConfig, assertCurrent?: FanHostLaunchGuard, options: BootPreferenceWrite = {}): Promise<FanHostProcess> {
    const submitted = captureBootPreferenceWrite(options);
    await assertCurrent?.();
    config.confirmationToken = '';
    const recovery: FanTimeoutRecovery = {};
    try { return await this.startCore(config, recovery, assertCurrent, submitted); }
    catch (error) {
      const timeout = error instanceof Error && /^IPC command timed out: (?:fs\.(?:exists|readTextRange|mkdir|writeTextFileAtomic)|app\.(?:dataDir|fanStateDir|prepareFormalFanSession|pid)|shell\.hidden|proc\.findExact|process\.identity)$/.test(error.message);
      // The cached token is not permission to bypass this attempt's Native
      // ACL preparation or sidecar readback. Only recover after both succeeded.
      // Preserve same-click read-only adoption after a later lost launch/IPC
      // acknowledgement; never replay the uncertain mutation.
      config.confirmationToken = '';
      const credential = recovery.credential;
      if (!timeout || !credential || !isSessionToken(credential.token)) throw error;
      const { path, token } = credential;
      const stillBound = () => !config.aiMockSession && config.sessionTokenPath === path && config.sessionToken === token;
      const readBack = () => readFanSessionToken(path).catch(() => undefined);
      // This is read-only reconciliation of the same attempt, not a retry or
      // permission to borrow a different sidecar after an unknown launch.
      if (!stillBound()) throw error;
      await assertCurrent?.();
      if (await readBack() !== token) throw error;
      await assertCurrent?.();
      if (!stillBound()) throw error;
      const adopted = await this.tryAdoptAuthenticatedResidentHost({ ...config, sessionTokenPath: path, sessionToken: token }).catch(() => undefined);
      if (!adopted || !stillBound()) throw error;
      await assertCurrent?.();
      if (await readBack() !== token) throw error;
      await assertCurrent?.();
      if (!stillBound()) throw error;
      config.confirmationToken = token;
      this.onStage?.('resident-host-adopted');
      fanDiagnosticLog('lifecycle.start-stage', { stage: 'resident-host-adopted-after-ipc-timeout', pid: adopted.pid });
      return adopted;
    }
  }

  private async startCore(config: FanHostConfig, recovery: FanTimeoutRecovery, assertCurrent?: FanHostLaunchGuard, options: BootPreferenceWrite = {}): Promise<FanHostProcess> {
    let rawSession: unknown;
    try { rawSession = await app.aiFanMockSession(); }
    catch (error) {
      // Only an older native binary's explicit unknown-command response is a
      // compatibility fallback. Timeout/malformed evidence never selects real.
      if (!/^unknown: app\.aiFanMockSession$/.test(String(error instanceof Error ? error.message : error))) throw error;
      rawSession = { schemaVersion: 1, enabled: false };
    }
    const aiSession = parseAiFanMockSession(rawSession);
    if (aiSession) return this.startAiMock(config, aiSession, assertCurrent, options);
    if (config.aiMockSession) throw new Error('AI_FAN_NATIVE_CAPABILITY_LOST');
    this.onStage?.('launcher-enter');
    fanDiagnosticLog('lifecycle.start-stage', { stage: 'launcher-enter' });
    if (!(await fs.exists(config.hostExecutable))) {
      throw new Error(`Fan Host 不存在: ${config.hostExecutable}`);
    }
    this.onStage?.('host-executable-found');
    fanDiagnosticLog('lifecycle.start-stage', { stage: 'host-executable-found' });
    await resolveRuntimeFromPayloadManifest(config);
    this.onStage?.('runtime-manifest-resolved');
    fanDiagnosticLog('lifecycle.start-stage', { stage: 'runtime-manifest-resolved', runtimeRoot: config.hcRuntimeDirectory });
    // Installed binaries are immutable release payloads. Keep the mutable
    // loopback capability in the current user's application-data directory,
    // not beside the Host executable where an updater/extractor may replace
    // files while a hardware session exists.
    // Keep the session capability in the stable native Fan Host directory.
    // app.dataDir() follows the configurable window title and caused an old
    // Host to become unreachable after a title/configuration change.
    await assertCurrent?.();
    const fanStateDirectory = await app.prepareFormalFanSession(undefined, options);
    this.onStage?.('fan-state-dir-resolved');
    fanDiagnosticLog('lifecycle.start-stage', { stage: 'fan-state-dir-resolved', fanStateDirectory });
    await assertCurrent?.();
    const stableTokenPath = joinWindowsPath(fanStateDirectory, 'YeManFanHost.session');
    config.sessionTokenPath = stableTokenPath;
    // [LIFECYCLE:FAN:START] An earlier attempt's cache is not a current disk
    // observation. Explicit retry rereads the stable sidecar once; read faults
    // stop this attempt without minting, migration, or an automatic retry loop.
    config.sessionToken = '';
    config.sessionToken = await readFanSessionToken(stableTokenPath) ?? '';
    // One-time migration preserves the legacy original and confirms the stable
    // sidecar before the token can authenticate/adopt a resident listener.
    if (!config.sessionToken) {
      const legacyDataDirectory = await app.dataDir();
      const legacyPath = joinWindowsPath(legacyDataDirectory, 'fan-host\\YeManFanHost.session');
      if (legacyPath.toLowerCase() !== stableTokenPath.toLowerCase()) {
        const legacy = await readFanSessionToken(legacyPath);
        if (legacy) { await assertCurrent?.(); config.sessionToken = await persistFanSessionToken(stableTokenPath, legacy, options); }
      }
    }
    const adoptionCredential = { path: stableTokenPath, token: config.sessionToken };
    recovery.credential = adoptionCredential;
    const requireAdoptionBinding = () => {
      if (config.aiMockSession || config.sessionTokenPath !== adoptionCredential.path ||
          config.sessionToken !== adoptionCredential.token) throw new Error('FAN_SESSION_ADOPTION_UNCONFIRMED');
    };
    const confirmAdoption = async () => {
      await assertCurrent?.();
      requireAdoptionBinding();
      // A healthy response authenticates the Host with the token it already
      // holds, not the contents of the stable sidecar at handoff.
      if (!isSessionToken(adoptionCredential.token) ||
          await readFanSessionToken(adoptionCredential.path).catch(() => undefined) !== adoptionCredential.token)
        throw new Error('FAN_SESSION_ADOPTION_UNCONFIRMED');
      await assertCurrent?.();
      requireAdoptionBinding();
      config.confirmationToken = adoptionCredential.token;
    };
    // 203/Fan b141（CP-05）：凭据来源证据（**非秘密**）——bridge 实际用的是哪份 sidecar、
    // 格式是否成立、版本标识是什么。绝不写凭据值/前缀。
    fanDiagnosticLog('lifecycle.credential-source', {
      sessionTokenPath: config.sessionTokenPath,
      tokenPresent: isSessionToken(config.sessionToken),
      tokenFingerprint: await sessionTokenFingerprint(config.sessionToken),
    });
    // WebView2 can recreate the renderer during S3 wake while the native
    // process and YeManFanHost are still in the HC Suspended session. Adopt
    // that authenticated Host instead of Close/shutdown/relaunch, which races
    // OEM/ACPI and previously fault-locked the Fan route out of the sidebar.
    requireAdoptionBinding();
    const adopted = await this.tryAdoptAuthenticatedResidentHost(config);
    if (adopted) {
      await confirmAdoption();
      fanDiagnosticLog('lifecycle.start-stage', {
        stage: 'resident-host-adopted',
        pid: adopted.pid,
      });
      this.onStage?.('resident-host-adopted');
      return adopted;
    }
    // Recover an exact resident Host before touching the immutable payload.
    // The ACL installer quarantines stale files and rewrites payload ACLs;
    // doing that while an older Host still owns HC/ACPI/HID can race its
    // loaded assembly or leave an update half-applied while hardware is live.
    // The recovery path is authenticated when a session sidecar exists and
    // falls back to the exact-image legacy path only for pre-token Hosts.
    await this.recoverPreviousHostBeforePayloadMutation(config, assertCurrent);
    await assertCurrent?.();
    // recoverPreviousHost must not Close a live HC session. If it returned
    // because the Suspended/Ready Host is still the SystemPending owner,
    // adopt it here instead of mutating payload ACLs or launching a second Host.
    requireAdoptionBinding();
    const adoptedAfterRecover = await this.tryAdoptAuthenticatedResidentHost(config);
    if (adoptedAfterRecover) {
      await confirmAdoption();
      fanDiagnosticLog('lifecycle.start-stage', {
        stage: 'resident-host-adopted-after-recover',
        pid: adoptedAfterRecover.pid,
      });
      this.onStage?.('resident-host-adopted');
      return adoptedAfterRecover;
    }
    this.onStage?.('resident-host-recovered');
    fanDiagnosticLog('lifecycle.start-stage', { stage: 'resident-host-recovered' });
    await assertCurrent?.();
    await this.ensureFanHostDeployment(config, fanStateDirectory, assertCurrent, options);
    await assertCurrent?.();
    this.onStage?.('deployment-record-verified');
    fanDiagnosticLog('lifecycle.start-stage', { stage: 'deployment-record-verified', runtimeRoot: config.hcRuntimeDirectory });
    if (!config.sessionToken) {
      // 203/Fan b141（FAN925B §4.2 / CP-04）：常驻 Host **健在**时绝不轮换活跃凭据。
      // 在这里生成新令牌会覆盖运行中的 Host 已加载的 sidecar ⇒ native 发新值而 Host 仍持
      // 旧值 ⇒ /api/parent-exit 必然 401（§2 C2）。换代必须先让旧 owner 结算；否则
      // fail-closed，把它保留为唯一恢复 owner（不杀进程、不重写 sidecar、不起第二 owner）。
      const residentBeforeRotate = await readFanStartupResident(config, assertCurrent);
      if (residentBeforeRotate.found) {
        fanDiagnosticLog('lifecycle.credential-rotation-refused', {
          pid: residentBeforeRotate.pid,
          reason: 'resident-host-alive',
          sessionTokenPath: config.sessionTokenPath,
          policy: 'fail-closed;no-credential-rotation;no-second-owner',
        });
        throw new Error(`常驻 Fan Host 仍健在 (pid=${residentBeforeRotate.pid})，拒绝轮换会话凭据`);
      }
      await assertCurrent?.();
      const nextToken = createSessionToken();
      config.sessionToken = await persistFanSessionToken(stableTokenPath, nextToken, options);
      recovery.credential = { path: stableTokenPath, token: config.sessionToken };
    }
    // Atomic-write success is not enough for a recovery capability: verify the
    // exact bytes that the next process and native exit fallback will read.
    const persistedToken = (await fs.readTextFile(config.sessionTokenPath, 4096)).trim();
    if (!isSessionToken(persistedToken) || persistedToken !== config.sessionToken) {
      throw new Error(`Fan Host 会话令牌未可靠落盘：${config.sessionTokenPath}`);
    }
    // V3 keeps HandheldCompanion.dll as the frozen HC compatibility bridge,
    // while YeManFanHcAdapter.dll is the actual source-rebuilt fan route
    // assembly. Select it only after the authoritative V3 manifest has passed;
    // legacy packages continue using their original HC entry point.
    const v3AdapterPath = joinWindowsPath(config.hostDirectory, FAN_HOST_V3_ADAPTER_FILE);
    if (await fs.exists(v3AdapterPath)) config.hcAssemblyPath = v3AdapterPath;

    // Keep this authenticated probe for the narrow case where a listener
    // appeared between the preflight and payload verification. It is
    // idempotent and still verifies exact executable identity first.
    await this.recoverPreviousHost(config, assertCurrent);
    await assertCurrent?.();
    const parentPid = await app.pid();
    if (!Number.isSafeInteger(parentPid) || parentPid <= 0) throw new Error('FAN_SHARED_POWER_PARENT_PID_REQUIRED');
    const launchCredential = recovery.credential;
    const stillBound = () => !!launchCredential && !config.aiMockSession &&
      config.sessionTokenPath === launchCredential.path && config.sessionToken === launchCredential.token;
    await assertCurrent?.('spawn');
    // The wake/parent preflight may outlive the earlier sidecar read. Only
    // dispatch with the original path and token, never a later config value.
    if (!launchCredential || !stillBound() || !isSessionToken(launchCredential.token) ||
        await readFanSessionToken(launchCredential.path).catch(() => undefined) !== launchCredential.token)
      throw new Error('FAN_SESSION_SPAWN_UNCONFIRMED');
    await assertCurrent?.();
    if (!stillBound()) throw new Error('FAN_SESSION_SPAWN_UNCONFIRMED');
    config.confirmationToken = launchCredential.token;
    const launched = await shell.hidden(config.hostExecutable, [
      '--real-backend',
      '--hc-assembly',
      config.hcAssemblyPath,
      '--hc-runtime-root',
      config.hcRuntimeDirectory,
      '--parent-pid', String(parentPid),
      '--shared-power-business-profile', NativeFanHostLauncher.sharedPowerBusinessProfile,
      '--protocol-version',
      String(config.protocolVersion),
      '--session-token-file',
      launchCredential.path,
      ...(config.allowHardwareWrites ? [
        '--allow-hardware-writes',
        '--authorization',
        config.authorizationPath,
        '--confirm',
        launchCredential.token,
      ] : []),
    ], options);
    if (!launched.ok || !launched.pid) throw new Error('Fan Host 启动失败');
    const ownedProcess = await this.captureHostProcess(config, launched.pid);
    this.onStage?.('host-process-launched');
    fanDiagnosticLog('lifecycle.start-stage', { stage: 'host-process-launched', pid: launched.pid });
    try {
      await assertCurrent?.();
      await this.waitForReady(config, ownedProcess);
      await assertCurrent?.();
    } catch (error) {
      // The lifecycle has not received a process handle yet. Reclaim the
      // exact child here or a failed readiness probe would leak a listener
      // that blocks the next start and may retain HC ownership.
      await this.stop(ownedProcess).catch(() => {});
      throw error;
    }
    return ownedProcess;
  }

  private async startAiMock(config: FanHostConfig, session: AiFanMockSession, assertCurrent?: FanHostLaunchGuard, options: BootPreferenceWrite = {}): Promise<FanHostProcess> {
    // R11 T-05 / R12: every explicit failure path in this AI-only start must leave a durable
    // receipt. `fanLifecycleEvidence` is the ungated, whitelist-projected channel, so a start
    // failure is still readable when detailed logging is off (default). Only finite own codes
    // are recorded — never a raw exception, handshake, environment or command line.
    const fail = (code: string): never => {
      fanLifecycleEvidence('ai.mock-start-failed', { reason: code });
      throw new Error(code);
    };
    config.aiMockSession = session;
    config.allowHardwareWrites = false;
    config.sessionTokenPath = session.stateDirectory + '\\YeManFanHost.session';
    // Do not migrate, restore, rotate or adopt the real production namespace.
    if (!(await fs.exists(config.hostExecutable))) fail('AI_FAN_HOST_NOT_FOUND');
    let token = '';
    try { token = (await fs.readTextFile(config.sessionTokenPath, 4096)).trim(); } catch { /* first AI start */ }
    const resident = await proc.findExact(config.hostExecutable);
    if (resident.found) {
      if (resident.pid !== session.hostPid || !isSessionToken(token)) fail('AI_FAN_RESIDENT_NOT_OWNED');
      const response = await http.request(config.baseUrl + '/api/state', {
        method: 'GET', headers: { 'X-YeMan-Fan-Session': token }, timeoutMs: 1500,
      });
      const payload = parseJson<{ ok?: boolean; state?: FanState }>(response.body);
      if (response.status !== 200 || payload.ok !== true || !payload.state || !aiFanMockStateAllowed(payload.state)) fail('AI_FAN_RESIDENT_NOT_ZERO_WRITE_MOCK');
      config.sessionToken = token;
      this.aiOwnedPids.add(resident.pid);
      return this.captureHostProcess(config, resident.pid, true).catch(() => fail('AI_FAN_HOST_IDENTITY_UNPROVEN'));
    }
    // Read-only preflight. Any HTTP response means occupied; only the precise
    // cannot-connect error is evidence of no listener. Timeout is not absence.
    //
    // R11 T-06: the invoke layer budgets `timeoutMs + 1000` wall clock. A closed
    // loopback port does not fail instantly — Windows retries the SYN once, so
    // WinHTTP only returns 12029 after ~2 s. A 1000 ms request budget therefore
    // expired first and the timeout was misread as "unknown", which blocked the
    // AI mock host from ever launching. Budget must exceed that OS connect-failure
    // latency so the real 12029 evidence can arrive.
    let occupied = false;
    try { await http.request(config.baseUrl + '/api/health', { method: 'GET', timeoutMs: 5000 }); occupied = true; }
    catch (error) { if (!/WinHTTP 12029[,)]/.test(String(error instanceof Error ? error.message : error))) fail('AI_FAN_PORT_UNKNOWN'); }
    if (occupied) fail('AI_FAN_PORT_OCCUPIED');
    await assertCurrent?.();
    if (!(await fs.mkdir(session.stateDirectory, options))) fail('AI_FAN_SESSION_DIRECTORY_FAILED');
    if (!isSessionToken(token)) { token = createSessionToken(); await fs.writeTextFileAtomic(config.sessionTokenPath, token, undefined, options); }
    const persisted = (await fs.readTextFile(config.sessionTokenPath, 4096)).trim();
    if (persisted !== token) fail('AI_FAN_SESSION_TOKEN_NOT_PERSISTED');
    config.sessionToken = token;
    await assertCurrent?.('spawn');
    const launched = await shell.hidden(config.hostExecutable, aiFanMockArguments(session, config.sessionTokenPath), options);
    if (!launched.ok || !launched.pid) fail('AI_FAN_MOCK_LAUNCH_FAILED');
    this.aiOwnedPids.add(launched.pid);
    const ownedProcess = await this.captureHostProcess(config, launched.pid).catch(() => fail('AI_FAN_HOST_IDENTITY_UNPROVEN'));
    try { await assertCurrent?.(); await this.waitForReady(config); await assertCurrent?.(); }
    catch {
      // R12 T-05: converge to a finite own code. `waitForReady`'s raw health/transport/
      // exception text must not be written to diagnostics nor re-thrown as the error text.
      fanLifecycleEvidence('ai.mock-start-failed', { reason: 'AI_FAN_MOCK_NOT_READY' });
      await this.stop(ownedProcess).catch(() => {});
      throw new Error('AI_FAN_MOCK_NOT_READY');
    }
    return ownedProcess;
  }

  /**
   * Reattach a live authenticated Host after UI/WebView recreation. Close and
   * relaunch remain the leftover-process path; a Suspended/Ready Host that
   * still answers with the current session token is the same HC owner.
   */
  private async tryAdoptAuthenticatedResidentHost(config: FanHostConfig): Promise<FanHostProcess | null> {
    if (!isSessionToken(config.sessionToken)) return null;
    let stateResponse: { status: number; body: string } | undefined;
    const requestState = async (timeoutMs: number) => http.request(`${config.baseUrl}/api/state`, {
      method: 'GET',
      headers: { 'X-YeMan-Fan-Session': config.sessionToken },
      timeoutMs,
    });
    try {
      stateResponse = await requestState(2000);
    } catch {
      const resident = await proc.findExact(config.hostExecutable).catch(() => ({ found: false, pid: 0 }));
      if (!resident.found) return null;
      try {
        stateResponse = await requestState(3000);
      } catch {
        return null;
      }
    }
    if (stateResponse?.status === 403) throw terminalFanHttpRefusal(stateResponse.status);
    if (!stateResponse || stateResponse.status === 401) {
      // 203/Fan b141（FAN925B §4.3 / CP-05）：401 只说明"这一次尝试未获接受"，**不是**
      // "常驻 Host 是旧代"的判据，也**不是**走无认证 Close / 重写 sidecar / 杀端口 owner /
      // 起第二 owner 的许可。留痕（非秘密）后按"不可 adopt"返回。
      fanDiagnosticLog('lifecycle.adopt-auth-rejected', {
        status: stateResponse?.status ?? 0,
        sessionTokenPath: config.sessionTokenPath,
        tokenFingerprint: await sessionTokenFingerprint(config.sessionToken),
        policy: 'no-unauthenticated-close;no-sidecar-rewrite;no-second-owner;no-kill-on-401',
      });
      return null;
    }
    if (stateResponse.status < 200 || stateResponse.status >= 300) return null;
    const remoteState = readRemoteFanStateName(stateResponse.body);
    if (!isLiveResidentFanState(remoteState)) return null;
    let listenerInstance: { pid: number; processCreated: string; path: string } | undefined;
    const pid = await this.resolveAdoptableHostPid(config, instance => { listenerInstance = instance; });
    if (pid < 0) {
      throw new Error('旧 Fan Host 健康响应来自非当前 YeManFanHost，已阻止生命周期请求');
    }
    if (pid === 0) {
      throw new Error('旧 Fan Host 健康响应但未找到可验证的监听进程，已阻止生命周期请求');
    }
    fanDiagnosticLog('lifecycle.start-stage', {
      stage: 'resident-host-adopted-state',
      pid,
      remoteState,
    });
    const owner = await this.captureHostProcess(config, pid, true);
    if (listenerInstance && owner.processCreated !== listenerInstance.processCreated)
      throw new Error('旧 Fan Host HTTP.sys 实例已变化，未接纳替代进程');
    await this.requireSharedPowerHost(config, owner);
    return owner;
  }

  /**
   * After sleep, QueryFullProcessImageName can fail while the exact Host image
   * is still resident. Treat an unresolved identity as unknown, not foreign.
   */
  private async resolveAdoptableHostPid(config: FanHostConfig,
    bindInstance?: (instance: { pid: number; processCreated: string; path: string }) => void): Promise<number> {
    const owner = await this.findExactHostOwner(config, bindInstance);
    if (owner > 0) return owner;
    if (owner < 0) return -1;
    const resident = await proc.findExact(config.hostExecutable).catch(() => ({ found: false, pid: 0 }));
    return resident.found ? resident.pid : 0;
  }

  /**
   * Detect a resident exact-image Host before the ACL installer can move or
   * quarantine anything beside it. A missing sidecar means this is an old
   * pre-token Host; only the exact configured executable may receive the
   * unauthenticated compatibility close.
   */
  private async recoverPreviousHostBeforePayloadMutation(config: FanHostConfig, assertCurrent?: () => void | Promise<void>): Promise<void> {
    const resident = await readFanStartupResident(config, assertCurrent);
    if (!resident.found) return;
    if (config.sessionToken) {
      await this.recoverPreviousHost(config, assertCurrent);
      return;
    }
    // A missing sidecar is not proof that the resident Host is a pre-token
    // build: the sidecar may have been deleted, moved by an updater, or made
    // unreadable while the authenticated Host still owns HC/ACPI/HID. Probe
    // the unauthenticated health contract first. Only a successful protocol-2
    // health response identifies a legacy Host; a 401 is an authenticated
    // current Host and must never receive unauthenticated close/shutdown.
    let legacyHealth: { status: number; body: string } | undefined;
    try {
      legacyHealth = await http.request(`${config.baseUrl}/health`, { method: 'GET' });
    } catch {
      throw new Error(`旧 Fan Host 会话文件缺失且健康端点不可用 (pid=${resident.pid})，已阻止无认证接管`);
    }
    if (isLegacyUnauthenticatedFanHostHealth(legacyHealth, config.protocolVersion)) {
      throw new Error('FAN_SHARED_POWER_PAIR_REQUIRED：请正常退出旧版风扇组件后重试');
    }
    throw new Error(
      legacyHealth.status === 401
        ? `旧 Fan Host 会话文件缺失但端点要求会话令牌 (pid=${resident.pid})，已拒绝无认证关闭请求`
        : `旧 Fan Host 会话文件缺失且健康协议不匹配 (pid=${resident.pid})，已阻止生命周期请求`,
    );
  }

  /**
   * FAN-927 §2：**部署边界的唯一验证入口**。正常开启只做两件小事：① 对两个小清单取摘要；
   * ② 匹配一份小部署记录。任一不匹配（含记录缺失、包代描述变更）才走一次完整验证。
   *
   * 这里就是"便携包/旧安装没有记录时，首次明确开启只做一次快速批量初始化"的落点：验证由
   * 安装脚本在**同一进程内**逐条核对 manifest（防逃逸/存在性/SHA-256），成功后由该脚本写出
   * 部署记录，之后每次开启即走快路径。它**不是**每次启动都重做，也不要求用户反复手动修复。
   */
  private async ensureFanHostDeployment(config: FanHostConfig, fanStateDirectory: string, assertCurrent?: () => void | Promise<void>, options: BootPreferenceWrite = {}): Promise<void> {
    // 生产 I/O：真实 fs + 本类的安装器入口。判定逻辑本身在 resolveFanHostDeployment
    // （可注入 I/O，自测用它按**实际调用次数**验收"记录命中即零重复验证"）。
    const publication: Pick<FanHostDeploymentIo,'ownerScope'|'publishRecord'> = options.bootContext ? {
      ownerScope:JSON.stringify(options.bootContext),
      publishRecord:async (path,content,expected) => {
        await assertCurrent?.();
        await nativeFs.writeTextFileAtomic(path,content,FAN_STARTUP_MUTATION_TIMEOUT_MS,{
          ...options,expectedContent:expected===null?null:expected.replace(/^\uFEFF/,''),fanDeploymentRecord:true,
        });
      },
    } : {};
    await resolveFanHostDeployment(config, fanStateDirectory, {
      ...publication,
      exists: (path) => fs.exists(path),
      readTextFile: (path, maxBytes) => fs.readTextFile(path, maxBytes),
      sha256File: (path) => fs.sha256File(path),
      runInstaller: async (target, stateDirectory) => { await assertCurrent?.(); return this.installAndVerifyPayload(target, stateDirectory, assertCurrent, options); },
    });
  }

  /**
   * FAN-927 §2.1：部署边界（新装/更新/回滚/修复/无记录首次开启）的完整验证。
   *
   * 校验由 `install-fan-host-payload.ps1` 在**同一进程内**完成（manifest 每条目防逃逸 +
   * 存在性 + SHA-256，以及 HC runtime manifest），成功后该脚本写出一份小"部署记录"。
   * 2026-09-12 用户裁决起已**不再**施加不可变 ACL/quarantine/交互确认，禁止加回；
   * 逐文件 `certutil` 子进程与 Host 侧重复全扫在 FAN-927 中一并移除。
   */
  private async installAndVerifyPayload(config: FanHostConfig, fanStateDirectory: string, assertCurrent?: () => void | Promise<void>, options: BootPreferenceWrite = {}): Promise<void> {
    const installer = await ensureFanHostInstaller(config.hostDirectory, {
      ...fs,
      writeTextFileAtomic: async (path, content) => {
        await assertCurrent?.();
        await fs.writeTextFileAtomic(path, content, null, options);
      },
    });
    await assertCurrent?.();
    const result = await shell.run('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', installer,
      '-PayloadDirectory', config.hostDirectory,
      '-StateDirectory', fanStateDirectory,
      ...(options.bootContext ? ['-SkipStateDirectory'] : []),
    ], 60000, undefined, undefined, options.bootContext);
    if (result.exitCode !== 0 || !/FAN_HOST_(ACL|PAYLOAD)_OK:/i.test(`${result.stdout}\n${result.stderr}`)) {
      const detail = `${result.stderr || result.stdout}`.replace(/[\r\n]+/g, ' ').trim().slice(0, 240);
      throw new Error(`Fan Host 权限部署失败${detail ? `: ${detail}` : ''}`);
    }
  }

  /**
   * Process creation is not the same as listener readiness. Probe the
   * authenticated health endpoint before the first handshake so a slow .NET
   * startup cannot turn a valid device into a hidden Fan route.
   */
  // [LIFECYCLE:FAN:START] Pair proof only at launch/adoption, never on renewal.
  // A live old Host keeps its owner; profile mismatch cannot replace or upgrade it.
  private async requireSharedPowerHost(config: FanHostConfig, owner: FanHostProcess, suppliedHealth?: any): Promise<void> {
    const reject = (): never => { throw new Error('FAN_SHARED_POWER_PAIR_REQUIRED：风扇组件需配套更新，请正常退出旧程序后重试'); };
    const parentPid = await app.pid();
    if (!Number.isSafeInteger(parentPid) || parentPid <= 0) return reject();
    const [parent, response, rawManifest] = await Promise.all([
      proc.identity(parentPid),
      suppliedHealth ? Promise.resolve(null) : http.request(config.baseUrl + '/health', {
        method: 'GET', headers: { 'X-YeMan-Fan-Session': config.sessionToken }, timeoutMs: 2000,
      }),
      fs.readTextFile(joinWindowsPath(config.hostDirectory, 'YeManFanHost.payload.json'), 2 * 1024 * 1024),
    ]);
    const health = suppliedHealth ?? (response && response.status >= 200 && response.status < 300 ? parseJson<any>(response.body) : null);
    const manifest = parseJson<FanHostPayloadManifest>(rawManifest);
    const declared = Array.isArray(manifest.files) ? manifest.files.filter((row: any) =>
      typeof row?.path === 'string' && row.path.toLowerCase() === 'yemanfanhost.dll') : [];
    const expected = declared.length === 1 && typeof declared[0]?.sha256 === 'string' ? declared[0].sha256.toLowerCase() : '';
    const receipt = health?.sharedPowerBusiness;
    if (health?.host !== 'YeManFanHost' || health.protocolVersion !== config.protocolVersion ||
        receipt?.profile !== NativeFanHostLauncher.sharedPowerBusinessProfile ||
        parent?.valid !== true || parent.pid !== parentPid || !parent.path || !parent.processCreated ||
        parent.processCreated === '0' || receipt.parentPid !== parentPid ||
        receipt.parentProcessCreated !== parent.processCreated ||
        typeof receipt.parentPath !== 'string' || receipt.parentPath.toLowerCase() !== parent.path.toLowerCase() ||
        receipt.hostPid !== owner.pid || !owner.processCreated || receipt.hostProcessCreated !== owner.processCreated ||
        typeof receipt.hostPath !== 'string' || receipt.hostPath.toLowerCase() !== config.hostExecutable.toLowerCase() ||
        !/^[0-9a-f]{64}$/.test(expected) || receipt.hostAssemblySha256 !== expected ||
        typeof receipt.hostAssemblyMvid !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(receipt.hostAssemblyMvid)) return reject();
    const current = await proc.identity(owner.pid);
    if (current?.valid !== true || current.processCreated !== owner.processCreated ||
        current.path?.toLowerCase() !== config.hostExecutable.toLowerCase()) return reject();
  }

  private async waitForReady(config: FanHostConfig, owner?: FanHostProcess): Promise<void> {
    const deadline = monotonicNowMs() + 5000;
    let lastError = 'Fan Host health endpoint 未就绪';
    while (monotonicNowMs() < deadline) {
      try {
        const response = await http.request(`${config.baseUrl}/health`, {
          method: 'GET',
          headers: { 'X-YeMan-Fan-Session': config.sessionToken },
          timeoutMs: 750,
        });
        if (response.status >= 200 && response.status < 300) {
          const health = JSON.parse(response.body || '{}');
          if (health?.host === 'YeManFanHost' && health?.protocolVersion === config.protocolVersion) {
            if (owner) await this.requireSharedPowerHost(config, owner, health);
            else if (!config.aiMockSession) throw new Error('FAN_SHARED_POWER_PAIR_REQUIRED：启动实例身份缺失');
            return;
          }
          lastError = 'Fan Host health 响应协议不匹配';
        } else {
          lastError = `Fan Host health 返回 ${response.status}`;
        }
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('FAN_SHARED_POWER_PAIR_REQUIRED')) throw error;
        lastError = error instanceof Error ? error.message : String(error);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(lastError);
  }

  /**
   * A previous UI process can disappear before its async Vue unmount handler
   * finishes. Reclaim the loopback port through the old Host's own restore
   * path before starting a new instance; never kill an arbitrary process.
   */
  private async recoverPreviousHost(config: FanHostConfig, assertCurrent?: () => void | Promise<void>): Promise<void> {
    await assertCurrent?.();
    if (!config.sessionToken) {
      try { config.sessionToken = (await fs.readTextFile(config.sessionTokenPath, 4096)).trim(); } catch { return; }
    }
    const recoveryCredential = { path: config.sessionTokenPath, token: config.sessionToken };
    const requireRecoveryCredential = async () => {
      const stillBound = () => config.sessionTokenPath === recoveryCredential.path &&
        config.sessionToken === recoveryCredential.token;
      await assertCurrent?.();
      // A listener may still accept the old token after the stable sidecar
      // changes. Its read replies alone do not authorize another mutation.
      if (!stillBound() || !isSessionToken(recoveryCredential.token) ||
          await readFanSessionToken(recoveryCredential.path).catch(() => undefined) !== recoveryCredential.token)
        throw new Error('FAN_SESSION_RECOVERY_UNCONFIRMED');
      await assertCurrent?.();
      if (!stillBound()) throw new Error('FAN_SESSION_RECOVERY_UNCONFIRMED');
    };
    let health: any;
    try {
      const response = await http.request(`${config.baseUrl}/health`, { method: 'GET', headers: { 'X-YeMan-Fan-Session': recoveryCredential.token } });
      if (response.status === 403) throw terminalFanHttpRefusal(response.status);
      if (response.status === 401) {
        // A 401 with our sidecar token has two meanings: an old pre-token Host
        // (which will answer /health without a header), or a token mismatch
        // with a current authenticated Host. Never guess the former. Probe
        // the same exact loopback endpoint without credentials first; only a
        // successful protocol-2 response proves that the legacy unauthenticated
        // migration path is applicable. A second 401 is an authentication
        // boundary, not permission to send more unauthenticated close calls.
        let legacyHealth: { status: number; body: string } | undefined;
        try {
          legacyHealth = await http.request(`${config.baseUrl}/health`, { method: 'GET' });
        } catch { /* an unreachable listener is handled by the resident check below */ }
        if (isLegacyUnauthenticatedFanHostHealth(legacyHealth, config.protocolVersion)) {
          // One-time migration path for a pre-session-token Host. It is
          // allowed only after the loopback port is proven to belong to the
          // exact configured executable; an arbitrary local service is never
          // sent a close/shutdown request.
          throw new Error('FAN_SHARED_POWER_PAIR_REQUIRED：请正常退出旧版风扇组件后重试');
        }
        const exactResident = await proc.findExact(config.hostExecutable).catch(() => ({ found: false, pid: 0 }));
        if (exactResident.found) {
          throw new Error(`旧 Fan Host 会话令牌不匹配 (pid=${exactResident.pid})，已拒绝无认证关闭请求；保留原 Host 作为唯一恢复所有者`);
        }
        return;
      }
      if (response.status < 200 || response.status >= 300) return;
      health = JSON.parse(response.body || '{}');
    } catch (error) {
      if (isTerminalFanControlRefusal(error) || (error instanceof Error && error.message.startsWith('旧 Fan Host'))) throw error;
      // The listener can disappear while the resident Host still owns an
      // HC/EC session. Detect the exact executable independently of HTTP and
      // block a second hardware Host until the resident process is reachable
      // or an operator performs the documented recovery procedure.
      const resident = await proc.findExact(config.hostExecutable).catch(() => ({ found: false, pid: 0 }));
      if (resident.found) {
        throw new Error(`旧 Fan Host 进程仍在运行但 native HTTP 不可用 (pid=${resident.pid})，已阻止重复接管`);
      }
      return;
    }
    if (health?.host !== 'YeManFanHost' || health?.protocolVersion !== config.protocolVersion) return;
    // A matching JSON health payload is not process identity. Before sending
    // any restore/close/shutdown request, prove that 127.0.0.1:8765 belongs
    // to the exact configured YeManFanHost executable. This prevents an
    // unrelated local service (or a stale test Host) from receiving lifecycle
    // commands during application startup recovery.
    let listenerInstance: { pid: number; processCreated: string; path: string } | undefined;
    const verifiedOwner = await this.findExactHostOwner(config, instance => { listenerInstance = instance; });
    const exactResident = await proc.findExact(config.hostExecutable).catch(() => ({ found: false, pid: 0 }));
    if (verifiedOwner < 0) throw new Error('旧 Fan Host 健康响应来自非当前 YeManFanHost，已阻止生命周期请求');
    if (verifiedOwner === 0) {
      // Sleep can make image-name queries fail. An exact YeManFanHost image is
      // still the HC session owner; never classify it as foreign and never
      // send a second CurrentDevice.Close. The launcher adopts instead.
      if (exactResident.found) {
        fanDiagnosticLog('lifecycle.start-stage', {
          stage: 'resident-host-live-unresolved-identity',
          pid: exactResident.pid,
          owner: verifiedOwner,
        });
        return;
      }
      throw new Error(verifiedOwner < 0
        ? '旧 Fan Host 健康响应来自非当前 YeManFanHost，已阻止生命周期请求'
        : '旧 Fan Host 健康响应但未找到可验证的监听进程，已阻止生命周期请求');
    }
    // [LIFECYCLE:FAN:HANDOFF] HTTP.sys PID4 is a transport owner, not a
    // foreign Host. Bind its authenticated instance before observing cleanup;
    // never make OEM physical feedback a second resource-release requirement.
    const previousInstance = listenerInstance ?? await this.resolveExactHostInstance(config, verifiedOwner);
    if (!previousInstance) throw new Error('FAN_SHARED_POWER_PAIR_REQUIRED：旧风扇实例身份待确认');
    await this.requireSharedPowerHost(config, { ...previousInstance, executable: config.hostExecutable });
    let retiredState: FanState | undefined;
    try {
      const stateResponse = await http.request(`${config.baseUrl}/api/state`, {
        method: 'GET',
        headers: { 'X-YeMan-Fan-Session': recoveryCredential.token },
        timeoutMs: 2000,
      });
      const stateRefusal = terminalFanHttpRefusal(stateResponse.status);
      if (stateRefusal) throw stateRefusal;
      if (stateResponse.status >= 200 && stateResponse.status < 300) {
        const remoteState = readRemoteFanStateName(stateResponse.body);
        if (isLiveResidentFanState(remoteState)) {
          fanDiagnosticLog('lifecycle.start-stage', {
            stage: 'resident-host-live-session-kept',
            pid: verifiedOwner,
            remoteState,
          });
          return;
        }
        const remote = JSON.parse(stateResponse.body || '{}')?.state as FanState | undefined;
        if (remote && hasRetiredFanResourceBoundary(remote)) retiredState = remote;
        else if (remote?.hcCloseCleanupPending === true) {
          // The original Close already owns this boundary. Only observe it;
          // pending/unknown resources are never permission to terminate.
          retiredState = await this.waitForRemoteHcCloseCleanup(config, assertCurrent, hasRetiredFanResourceBoundary);
        }
      }
    } catch (error) {
      if (isTerminalFanControlRefusal(error) ||
          (error instanceof Error && error.message.startsWith('旧 Host HC Close'))) throw error;
      // The original legacy recovery below still requires a Close receipt.
    }
    await assertCurrent?.();
    if (retiredState) {
      if (!previousInstance) throw new Error('旧 Fan Host 监听进程身份不可确证，已阻止新的硬件接管');
      fanDiagnosticLog('lifecycle.start-stage', { stage: 'retired-host-exit-continuation', pid: verifiedOwner,
        oemRestoreConfirmed: retiredState.oemRestoreConfirmed === true });
      // Existing exact-instance exit proof, unchanged deadline. No duplicate
      // Close, shutdown success claim, credential rotation or second writer.
      await this.confirmExactPreviousHostExit(previousInstance, assertCurrent, requireRecoveryCredential);
      await assertCurrent?.();
      return;
    }
    let previousCloseUnresolved = false;
    try {
      // Match HC Window_Closed ownership: send exactly one Close request to
      // the resident Host. A lost/409/5xx response is ambiguous, so recovery
      // observes the original Host operation instead of posting a second
      // CurrentDevice.Close into the same ACPI/HID lifecycle.
      let closeResponse: { status: number; body: string } | undefined;
      let closeResult: any;
      await requireRecoveryCredential();
      try {
        closeResponse = await http.request(`${config.baseUrl}/api/close`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-YeMan-Fan-Session': recoveryCredential.token }, body: '{}', timeoutMs: 45000,
        });
        closeResult = JSON.parse(closeResponse.body || '{}');
      } catch { /* recover the original Host operation by observation only */ }
      const closeRefusal = closeResponse ? terminalFanHttpRefusal(closeResponse.status, closeResult) : null;
      if (closeRefusal) throw closeRefusal;
      if (!closeResponse || closeResponse.status < 200 || closeResponse.status >= 300 ||
          closeResult?.state?.hcCloseCleanupPending === true) {
        closeResult = { state: await this.waitForRemoteHcCloseCleanup(config, assertCurrent) };
      }
      const closedState = closeResult?.state;
      const liveWrites = closedState?.hardwareWritesEnabled === true || closedState?.hardwareWrites === true;
      if (closedState?.state !== 'Stopped' || closedState?.unknownState === true ||
          closedState?.hcCloseCleanupPending === true || liveWrites ||
          hasExplicitIncompleteHcCloseEvidence(closedState, true) ||
          closedState?.openCalled === true || closedState?.openEventsCalled === true ||
          (closedState?.hardwareWritesObserved === true && !hasAcceptedStoppedHcCloseEvidence(closedState))) {
        // An open/active HC session is a genuine mutual-exclusion block: never
        // terminate a live writer and never start a second one. Everything
        // else here (extra OEM evidence unknown, Close still in flight,
        // transport failure) is only "unresolved" and is settled by the
        // bounded exact-instance exit backstop below, not collapsed into this
        // terminal state.
        if (liveWrites || closedState?.openCalled === true || closedState?.openEventsCalled === true) {
          throw new Error('旧 Host 未完成恢复或 HC Close 清理');
        }
        previousCloseUnresolved = true;
      }
      if (!previousCloseUnresolved) {
        await requireRecoveryCredential();
        const shutdownResponse = await http.request(`${config.baseUrl}/api/shutdown`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-YeMan-Fan-Session': recoveryCredential.token }, body: '{}',
        });
        if (shutdownResponse.status >= 300 && shutdownResponse.status !== 404) {
          throw new Error(`旧 Host shutdown 返回 ${shutdownResponse.status}`);
        }
      }
    } catch (error) {
      if (isTerminalFanControlRefusal(error)) throw error;
      throw new Error(`旧 Fan Host 无法安全退出：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!previousInstance) {
      throw new Error('旧 Fan Host 监听进程身份不可确证，已阻止新的硬件接管');
    }
    // Old HTTP/port disappearance is not exit proof. The previous instance must
    // be confirmed gone through its verified identity (bound PID +
    // processCreated + path) before a new writer may be created.
    await assertCurrent?.();
    await this.confirmExactPreviousHostExit(previousInstance, assertCurrent, requireRecoveryCredential);
    await assertCurrent?.();
  }

  private async captureHostProcess(config: FanHostConfig, pid: number, adopted = false): Promise<FanHostProcess> {
    const instance = await this.resolveExactHostInstance(config, pid);
    // Never publish an owner that can never settle its exit. An unreadable
    // identity rejects this startup; a transport timeout alone may enter the
    // existing authenticated resident reconciliation. No identity is invented
    // and no unbound termination is authorized.
    if (!instance) throw new Error('Fan Host 实例身份暂不可确认，请重试；保留现有宿主，不执行猜测终止');
    return { pid, executable: config.hostExecutable, processCreated: instance.processCreated,
      ...(adopted ? { adopted: true } : {}) };
  }

  /** Resolve the exact YMCC-managed Host instance bound to `pid`, or null when
   * identity cannot be proven (invalid handle, missing creation time, or a
   * different executable). Callers must never guess on a null. */
  private async resolveExactHostInstance(
    config: FanHostConfig,
    pid: number,
  ): Promise<{ pid: number; processCreated: string; path: string } | null> {
    if (pid <= 0) return null;
    const identity = await proc.identity(pid).catch((error: unknown) => {
      // Preserve a transport timeout for start()'s one authenticated resident
      // reconciliation. An actual unreadable/invalid identity still stays null.
      if (error instanceof Error && error.message === 'IPC command timed out: process.identity') throw error;
      return null;
    });
    const created = typeof identity?.processCreated === 'string' ? identity.processCreated.trim() : '';
    if (identity?.valid !== true || !created || created === '0') return null;
    if (!identity.path || identity.path.toLowerCase() !== config.hostExecutable.toLowerCase()) return null;
    return { pid, processCreated: created, path: identity.path };
  }

  /** Wait a bounded window for a graceful exit, then confirm the exact instance
   * is gone through `process.terminateExact` (PID + processCreated + path bound
   * to one verified native handle). Returns only on confirmed exit; otherwise
   * throws a specific block so the caller never spawns a concurrent writer. */
  private async confirmExactPreviousHostExit(
    instance: { pid: number; processCreated: string; path: string }, assertCurrent?: () => void | Promise<void>,
    beforeTerminate?: () => Promise<void>,
  ): Promise<void> {
    await assertCurrent?.();
    const deadline = monotonicNowMs() + FAN_PREVIOUS_HOST_EXIT_OBSERVE_MS;
    while (monotonicNowMs() < deadline) {
      await assertCurrent?.();
      const identity = await proc.identity(instance.pid).catch(() => null);
      const created = typeof identity?.processCreated === 'string' ? identity.processCreated.trim() : '';
      if (identity?.valid === true && created && created !== '0' && created !== instance.processCreated) {
        // The PID now belongs to a different process: our bound instance exited.
        return;
      }
      // Inconclusive here (handle gone or unreadable); settle with the
      // handle-bound termination proof below instead of guessing from PID.
      if (identity?.valid !== true) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    await assertCurrent?.();
    if (beforeTerminate) await beforeTerminate();
    const result = await proc
      .terminateExact(instance.pid, instance.processCreated, instance.path)
      .catch(() => null);
    if (result?.exited === true) return;
    if (result?.reason === 'not-found') return;
    // A lost reply and the first read can both precede the old Host's exit.
    // Keep the fallback read, and spend any remaining grace on short, read-only
    // observations even when the IPC itself temporarily fails.
    for (let first = true; ; first = false) {
      await assertCurrent?.();
      const remaining = Math.floor(deadline - monotonicNowMs());
      if (!first && remaining <= 0) break;
      const timeout = result === null && remaining > 0 ? Math.min(500, remaining) : undefined;
      const current = await proc.identity(instance.pid, instance.processCreated, timeout).catch(() => null);
      await assertCurrent?.();
      if (current?.pid === instance.pid) {
        if (current.exitOf === instance.processCreated && current.exitConfirmed === true) return;
        // Older Native builds still prove PID reuse through their ordinary reader.
        const created = typeof current.processCreated === 'string' ? current.processCreated.trim() : '';
        if (current.valid === true && created && created !== '0' && created !== instance.processCreated) return;
      }
      if (result !== null || (current !== null && (current.pid !== instance.pid
          || current.exitOf !== instance.processCreated || current.exitConfirmed !== false))
          || deadline - monotonicNowMs() <= 100) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`旧 Fan Host 实例无法确认退出（${result?.reason ?? 'terminate-unavailable'}），已阻止新的硬件接管`);
  }

  /** Return the PID only when the configured loopback port is owned by the
   * exact Host image.  -1 means another process owns the port; 0 means the
   * listener could not be resolved. */
  private async findExactHostOwner(config: FanHostConfig,
    bindInstance?: (instance: { pid: number; processCreated: string; path: string }) => void): Promise<number> {
    const port = Number(new URL(config.baseUrl).port || 80);
    const netstat = await shell.run('netstat.exe', ['-ano', '-p', 'tcp'], 10000);
    const escapedPort = String(port).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const ownerMatch = `${netstat.stdout}\n${netstat.stderr}`.match(
      new RegExp(`127\\.0\\.0\\.1:${escapedPort}\\s+[^\\r\\n]*LISTENING\\s+(\\d+)`, 'i'),
    );
    const ownerPid = ownerMatch ? Number(ownerMatch[1]) : 0;
    if (ownerPid <= 0) return 0;
    if (ownerPid === 4) {
      // HttpListener's socket belongs to System. The existing authenticated
      // read-only endpoint supplies the actual Host PID/instance; two matching
      // receipts bracket exact-image/creation checks. No same-name guess.
      const readInstance = async () => {
        const response = await http.request(`${config.baseUrl}/api/perf-counters`, {
          method: 'GET', headers: { 'X-YeMan-Fan-Session': config.sessionToken }, timeoutMs: 2000,
        });
        const refusal = terminalFanHttpRefusal(response.status);
        if (refusal) throw refusal;
        if (response.status < 200 || response.status >= 300) return null;
        try {
          const value = JSON.parse(response.body || '{}');
          return value?.ok === true && Number.isSafeInteger(value.processId) && value.processId > 4
            && typeof value.hostInstanceId === 'string' && value.hostInstanceId.length > 0
            && value.hostInstanceId.length <= 128 ? value : null;
        } catch { return null; }
      };
      const resident = await proc.findExact(config.hostExecutable);
      const first = await readInstance();
      const instance = resident.found && first?.processId === resident.pid
        ? await this.resolveExactHostInstance(config, resident.pid) : null;
      const second = instance ? await readInstance() : null;
      const current = instance && second?.processId === instance.pid && second.hostInstanceId === first.hostInstanceId
        ? await this.resolveExactHostInstance(config, instance.pid) : null;
      if (!instance || !current || current.processCreated !== instance.processCreated)
        throw new Error('旧 Fan Host HTTP.sys 会话身份不可确证，保留原恢复所有者');
      bindInstance?.(instance);
      return instance.pid;
    }
    const identity = await proc.identity(ownerPid).catch(() => null);
    // Sleep/resume can make OpenProcess/image-name queries fail even for the
    // exact Host. That is unresolved ownership, not proof of a foreign listener.
    if (identity?.valid !== true) return 0;
    const exactPath = identity.path && identity.path.toLowerCase() === config.hostExecutable.toLowerCase();
    return exactPath ? ownerPid : -1;
  }

  private async recoverLegacyUnauthenticatedHost(config: FanHostConfig, assertCurrent?: () => void | Promise<void>): Promise<void> {
    const port = Number(new URL(config.baseUrl).port || 80);
    const netstat = await shell.run('netstat.exe', ['-ano', '-p', 'tcp'], 10000);
    const escapedPort = String(port).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const ownerMatch = `${netstat.stdout}\n${netstat.stderr}`.match(
      new RegExp(`127\\.0\\.0\\.1:${escapedPort}\\s+[^\\r\\n]*LISTENING\\s+(\\d+)`, 'i'),
    );
    const ownerPid = ownerMatch ? Number(ownerMatch[1]) : 0;
    if (ownerPid <= 0) {
      // The caller already proved that an exact legacy Host image is still
      // resident.  A missing listener is therefore ambiguous, not proof
      // that the HC/ACPI/HID session is idle: the old process may be between
      // HttpListener instances or may have lost its socket while retaining
      // the device session.  Never mutate/quarantine the immutable payload
      // in that window; keep the old process as the only recovery owner.
      throw new Error('旧 Fan Host 进程仍在运行但没有可验证监听端口，已阻止修改载荷');
    }
    const previousInstance = await this.resolveExactHostInstance(config, ownerPid);
    if (!previousInstance) {
      throw new Error('旧 Fan Host 实例身份无法确证，已阻止接管');
    }
    await assertCurrent?.();
    const closeResponse = await http.request(`${config.baseUrl}/api/close`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', timeoutMs: 45000,
    });
    if (closeResponse.status < 200 || closeResponse.status >= 300) {
      throw new Error(`旧 Fan Host legacy close 返回 ${closeResponse.status}`);
    }
    const closeResult = JSON.parse(closeResponse.body || '{}');
    const closedState = closeResult?.state;
    const liveWrites = closedState?.hardwareWritesEnabled === true || closedState?.hardwareWrites === true;
    if (closedState?.state !== 'Stopped' || closedState?.unknownState === true ||
        closedState?.hcCloseCleanupPending === true || liveWrites ||
        hasExplicitIncompleteHcCloseEvidence(closedState, true) ||
        closedState?.openCalled === true || closedState?.openEventsCalled === true ||
        (closedState?.hardwareWritesObserved === true && !hasAcceptedStoppedHcCloseEvidence(closedState))) {
      throw new Error('旧 Fan Host legacy 未完成恢复或 HC Close 清理');
    }
    await assertCurrent?.();
    const shutdownResponse = await http.request(`${config.baseUrl}/api/shutdown`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (shutdownResponse.status >= 300 && shutdownResponse.status !== 404) {
      throw new Error(`旧 Fan Host legacy shutdown 返回 ${shutdownResponse.status}`);
    }
    // A lost listener does not prove this exact HC owner exited. Keep the
    // same bounded instance confirmation used by authenticated migration.
    await this.confirmExactPreviousHostExit(previousInstance, assertCurrent);
  }

  private async waitForRemoteHcCloseCleanup(config: FanHostConfig, assertCurrent?: () => void | Promise<void>,
    accept?: (state: FanState) => boolean): Promise<FanState> {
    const deadline = monotonicNowMs() + 16000;
    while (monotonicNowMs() < deadline) {
      await assertCurrent?.();
      try {
        const response = await http.request(`${config.baseUrl}/api/state`, {
          method: 'GET',
          headers: config.sessionToken ? { 'X-YeMan-Fan-Session': config.sessionToken } : {},
          timeoutMs: 750,
        });
        if (response.status === 401 || response.status === 403) throw terminalFanHttpRefusal(response.status);
        const payload = JSON.parse(response.body || '{}');
        const refusal = terminalFanHttpRefusal(response.status, payload);
        if (refusal) throw refusal;
        const remote = payload?.state as FanState | undefined;
        // A successful HTTP response with an empty/malformed body is not a
        // lifecycle acknowledgement. Wait for a real Host state object so a
        // proxy/error page cannot make the next /api/close concurrent with
        // the original request.
        if (response.status >= 200 && response.status < 300 && remote && typeof remote.state === 'string' &&
            remote.state.length > 0 && remote.hcCloseCleanupPending !== true && (!accept || accept(remote))) return remote;
      } catch (error) {
        if (isTerminalFanControlRefusal(error)) throw error;
        // Unknown reads remain bounded observations of the original Close.
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('旧 Host HC Close 资源清理在等待窗口内未完成');
  }

  async stop(process: FanHostProcess): Promise<void> {
    if (this.aiOwnedPids.has(process.pid)) {
      // Shutdown already asked the owned mock to exit. Give that exact native
      // process handle a bounded grace window, not a global image-name kill.
      const deadline = monotonicNowMs() + 7000;
      while (monotonicNowMs() < deadline) {
        const owned = parseAiFanMockSession(await app.aiFanMockSession());
        if (!owned || owned.hostPid === 0) { this.aiOwnedPids.delete(process.pid); return; }
        if (owned.hostPid !== process.pid) throw new Error('AI_FAN_STOP_IDENTITY_CHANGED');
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
      }
    }
    if (!process.processCreated || process.processCreated === '0') {
      throw new Error('Fan Host 启动时的实例身份缺失，保留旧宿主以便重试，禁止按 PID 猜测终止');
    }
    await this.confirmExactPreviousHostExit({
      pid: process.pid, processCreated: process.processCreated, path: process.executable,
    });
    this.aiOwnedPids.delete(process.pid);
  }
}

/**
 * A profile/lease restore response is safe only when it explicitly confirms
 * the HC Hardware callback. This helper is intentionally not used as a
 * universal process/sleep Close proof: HC's Window_Closed/SystemPending
 * paths provide separate virtual Close lifecycle evidence instead.
 */
function assertOemRestoreConfirmed(state: FanState, context: string): void {
  if (state.sourceFanMode === true) {
    if (!hasSafeSourceFanRelease(state)) throw new Error(context + '：source 自动归还或终端关闭证据未完成');
    return;
  }
  const closedWithoutHardwareCallback = hasCompletedHcCloseBoundary(state, true) &&
    state.openCalled !== true && state.openEventsCalled !== true &&
    state.hardwareWritesEnabled !== true && state.hardwareWrites !== true;
  if (state.unknownState === true || state.hcCloseCleanupPending === true ||
      (state.oemRestoreConfirmed !== true && !closedWithoutHardwareCallback)) {
    throw new Error(state.hcCloseCleanupPending === true
      ? `${context}：HC Close 资源清理未完成，拒绝结束 Host`
      : `${context}：OEM restore/HC Close 安全边界未确认，拒绝结束 Host`);
  }
}

/** Only for an already validated restore/release reply. Safe cleanup can
 * include no-write or Close-only cases; neither witnesses an OFF action. */
function hasFanOffReleaseAction(state: FanState): boolean {
  if (state.hardwareWrites !== false || state.hardwareWritesEnabled !== false || state.hardwareWritesObserved !== true
      || state.unknownState !== false || state.hcCloseCleanupPending !== false
      || state.mockZeroHardwareEvidence === true || state.hostMode === 'mock-handshake') return false;
  if (state.sourceFanMode === true) return state.sourceFanOwnerEntered === true;
  if (state.openCalled !== true || state.openEventsCalled !== true
      || state.oemRestoreConfirmed !== true || state.hcRestoreCallbackReturned !== true) return false;
  switch (state.oemReleaseActionKind) {
    case 'compat-route-without-scope':
    case 'proven-by-scope-receipts':
    case 'proven-by-host-hc-acpi-fallback':
    case 'proven-by-msi-structured-release':
    case 'proven-by-onex-ec-release':
      return true;
    default:
      return false;
  }
}

/** Startup recovery receives the same close payload as normal shutdown, but
 * it validates the object in-line before the lifecycle object is rebuilt. A
 * protocol-2 Host may explicitly report an incomplete HC Close/Stop; that
 * must never be accepted merely because it says `Stopped`. Older Hosts which
 * omit these optional fields remain compatible and are covered by the
 * existing open/OEM checks. */
function hasExplicitIncompleteHcCloseEvidence(state: unknown, requireDeviceManagerStop: boolean): boolean {
  if (!state || typeof state !== 'object') return false;
  const value = state as Record<string, unknown>;
  if (value.sourceFanMode === true) return !hasRetiredSourceFanResources(value as unknown as FanState);
  const hasVirtual = 'hcVirtualCloseReturned' in value;
  const hasDeviceManagerStop = 'hcDeviceManagerStopCompleted' in value;
  if (hasVirtual && value.hcVirtualCloseReturned !== true) return true;
  // Protocol-2 process exit follows HC Window_Closed and therefore needs
  // both acknowledgements. SystemPending deliberately retains DeviceManager,
  // so its valid suspend response has only the virtual Close acknowledgement.
  return requireDeviceManagerStop && (hasVirtual || hasDeviceManagerStop) &&
    (!hasVirtual || !hasDeviceManagerStop || value.hcDeviceManagerStopCompleted !== true);
}

function hasCompletedHcCloseBoundary(state: FanState, requireDeviceManagerStop: boolean): boolean {
  if (state.sourceFanMode === true) return false;
  if (!('hcVirtualCloseReturned' in state) || state.hcVirtualCloseReturned !== true) return false;
  return !requireDeviceManagerStop ||
    ('hcDeviceManagerStopCompleted' in state && state.hcDeviceManagerStopCompleted === true);
}

/** FAN-948: retirement is exact HC resource evidence, never an OEM restore
 * acknowledgement. It may retain FaultLocked/unknown release while the owner
 * is demonstrably unable to write; replacement still needs exact process exit. */
function hasRetiredFanResourceBoundary(state: FanState): boolean {
  if (state.sourceFanMode === true) return hasRetiredSourceFanResources(state);
  return hasRetiredHcResourceBoundary(state);
}
function hasRetiredHcResourceBoundary(state: FanState): boolean {
  return hasCompletedHcCloseBoundary(state, true)
    && state.hcCloseCleanupPending === false
    && state.openCalled === false && state.openEventsCalled === false
    && state.hardwareWritesEnabled === false && state.hardwareWrites === false
    && state.controlAccepting === false;
}

function hasAcceptedStoppedHcCloseEvidence(state: unknown): boolean {
  if (!state || typeof state !== 'object') return false;
  const value = state as FanState;
  if (value.sourceFanMode === true) return hasSafeSourceFanRelease(value);
  return value.oemRestoreConfirmed === true || hasCompletedHcCloseBoundary(value, true);
}

/** A process/sleep close is complete only after the HC virtual device
 * session itself is released. OEM fan ownership and ACPI/HID resource
 * disposal are separate acknowledgements; profile/lease release intentionally
 * keeps the session open and therefore uses assertOemRestoreConfirmed only. */
function assertHcSessionClosed(state: FanState, context: string): void {
  if (state.sourceFanMode === true) {
    assertOemRestoreConfirmed(state, context);
    return;
  }
  // HC Window_Closed does not first apply a Hardware profile. A complete
  // virtual Close + DeviceManager.Stop is the process boundary; a missing
  // Hardware callback must not convert that boundary into a false failure.
  if (!hasCompletedHcCloseBoundary(state, true)) assertOemRestoreConfirmed(state, context);
  if (state.openCalled === true || state.openEventsCalled === true) {
    throw new Error(`${context}：HC Open/OpenEvents 会话仍未释放`);
  }
  // Protocol-2 real Hosts expose both lifecycle acknowledgements.  Keep
  // compatibility with older/mock adapters that omit the optional fields,
  // but never accept an explicit false: a stopped label alone is not proof
  // that ACPI/HID DeviceManager cleanup returned.
  if (hasExplicitIncompleteHcCloseEvidence(state, true)) {
    if ('hcVirtualCloseReturned' in state && state.hcVirtualCloseReturned !== true) {
    throw new Error(`${context}：HC 虚拟 Close 尚未确认返回`);
    }
    throw new Error(`${context}：HC DeviceManager 清理尚未完成`);
  }
}

/** Sleep keeps DeviceManager alive, but HC's virtual device session must have
 * returned before the OS is allowed to suspend. */
// E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
/**
 * A Host route conflict means another controller has an active hardware
 * session. It is not safe to retry a curve write automatically: recover OEM
 * once, keep the host available for a confirmed close, then require an
 * explicit user retry after the other controller has released the device.
 */
function isExternalFanControlConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:FAN_ROUTE_CONFLICT|HC_OPENLIB_CONFLICT|EXTERNAL_FAN_OWNER)\b/i.test(message);
}

/**
 * E5（五十五批 ① 判定①）：睡眠转场网络不可达——WinHTTP 12029/12030/超时
 * 表明宿主在本机睡眠/恢复事件窗内不可达（进程未死，只是无常驻应答）。
 * 与 route-lost/lease 不同，这不是控制权冲突也不是硬件会话丢失。
 */
function isWinHttpUnreachable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:12029|12030|timed out|timeout|winhttp|network|connection refused|request failed|ECONNRESET)\b/i.test(message);
}

function isHcCloseCleanupPending(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\bHC_CLOSE_PENDING\b|HC Close 资源清理/i.test(message);
}

/**
 * R2（FAN-926R 裁决 §4.1）：**唯一**被允许"有界等待后重试"的瞬态门 = 宿主明确
 * `POWER_RESUMING`（或调用点已由可信同代快照判定 Resuming 且 controlAccepting=false）。
 */
function isPowerResumingError(error: unknown): boolean {
  if (error instanceof FanApiError) return error.errorCode === 'POWER_RESUMING';
  return /\bPOWER_RESUMING\b/.test(error instanceof Error ? error.message : String(error));
}

/**
 * R2（§4.1）：这些**不是**"恢复中"，绝不能当作可重试的瞬态门——
 * 401/403（凭据/权限）、FaultLocked/Unknown、待清理、关闭中、已挂起、路由/实例冲突。
 */
export function unsupportedFanControlError(remote: FanState): FanApiError | null {
  const legacyRejected = remote.fanCapabilitySupported == null && remote.state === 'AwaitingControl' && remote.openCalled === false && remote.openEventsCalled === false
    && typeof remote.lastError === 'string' && /HC 当前设备未声明 FanControl 能力/.test(remote.lastError);
  if (remote.fanCapabilitySupported !== false && !legacyRejected) return null;
  if (BUG_REPORTING_AVAILABLE) {
    if (remote.fanCapabilitySupported === false && remote.fanControlCapabilityDeclared === true) captureBug('capability.fan-declaration-conflict', { model: remote.sourceModelClass });
    else observeFanFault('FAN_UNSUPPORTED', remote.sourceModelClass);
  }
  return new FanApiError(typeof remote.lastError === 'string' && remote.lastError
    ? remote.lastError : 'HC 当前设备未声明可用风扇能力', 409, 'FAN_UNSUPPORTED');
}

/** Resource/OEM failure may have entered cleanup; observe before any replay. */
function isFanResourceObservationFailure(error: unknown): boolean {
  return error instanceof FanApiError && error.status === 409
    // Public cancellation may follow a completed/uncertain channel prefix.
    // Keep the original bounded observer; it is never an unsubmitted retry.
    && /^(?:HC_SESSION_ROUTE_LOST|OEM_RESTORE_FAILED|HC_OPEN_EVENTS_SUPERSEDED|HC_OPEN_EVENTS_POWER_SUPERSEDED|FAN_PUBLIC_POWER_SUPERSEDED)$/.test(error.errorCode ?? '');
}

const WIN4_OPEN_FAILED = 'HC_GPD_WIN4_OPEN_FAILED';

function win4ResumeOpenError(remote: FanState, generation: number): FanApiError | undefined {
  if (remote.factoryType === 'HandheldCompanion.Devices.GPDWin4' && remote.powerOperationStatus === 'failed'
      && remote.powerOperationGeneration === generation && remote.resumePhaseGeneration === generation
      && remote.win4OpenFailure?.generation === generation) {
    return new FanApiError(`${WIN4_OPEN_FAILED}: GPD Win4 的 HC 设备 Open 返回失败`, 409, WIN4_OPEN_FAILED);
  }
}

function isColdMetadataTimeout(handshake: FanHandshake, protocolVersion: number): boolean {
  return handshake.initializationTimedOut === true && handshake.ok === true &&
    handshake.protocolVersion === protocolVersion && handshake.hostMode === 'real-hc-unavailable' &&
    handshake.supported === false && handshake.hardwareCapable === false &&
    handshake.hardwareWritesEnabled === false && handshake.hardwareWritesObserved === false;
}

class FanWakeMetadataTimeout extends Error {
  constructor(readonly assertOwner: () => void) { super('FAN_INITIALIZATION_TIMEOUT'); }
}

function isNonRetryableControlError(error: unknown): boolean {

  if (!(error instanceof FanApiError)) return false;
  if (error.errorCode === 'FAN_INITIALIZATION_TIMEOUT') return true;
  // A server/HC failure can follow a submitted write. Never immediately replay it.
  if (isFanResourceObservationFailure(error)) return true;
  if (error.errorCode === WIN4_OPEN_FAILED) return true;
  if (error.status === 401 || error.status === 403 || (error.status >= 500 && error.status <= 599)) return true;
  return /^(?:HC_OPERATION_BUSY|FAN_HTTP_RESULT_UNKNOWN|FAN_CURVE_WRITE_FAILED|FAN_MSI_WMI_PREREQUISITE_FAILED|FAN_UNSUPPORTED|FAN_DEVICE_GATE_DENIED|FAN_PROTOCOL_INCOMPATIBLE|FAN_API_RESPONSE_INVALID|FAULT_LOCKED|API_SESSION_REQUIRED|HOST_CLOSING|HC_CLOSE_PENDING|POWER_SUSPENDED|POWER_SUSPENDING|FAN_ROUTE_CONFLICT|HC_OPENLIB_CONFLICT|EXTERNAL_FAN_OWNER|HC_RESUME_RESULT_EXPIRED|HC_RESUME_SUPERSEDED|HC_RESUME_REBUILD_FAILED)$/.test(error.errorCode ?? '');
}

/**
 * FAN-927（2026-09-27）§4.4：Host 在**写入点**明确拒绝的租约失效。
 * 这不是"恢复中"也不是权限/硬件终态：本请求确认未执行，原意图/实例/代际仍有效。
 * `mutateWithBoundedRetry` 的那一次有界重试会因此走一次 fresh acquire 并重提同一曲线。
 */
function isLeaseInvalidError(error: unknown): boolean {
  if (error instanceof FanApiError && error.errorCode === 'LEASE_INVALID') return true;
  return /\bLEASE_INVALID\b/.test(error instanceof Error ? error.message : String(error));
}

function isDeclaredFanSessionFault(error: unknown): boolean {
  return error instanceof FanApiError && error.status === 409
    && (error.errorCode === 'FAULT_LOCKED' || error.errorCode === 'HC_SESSION_UNAVAILABLE');
}

/**
 * R2（§4.2）：恢复期有界等待的**终态**。每个任务恰好产出一次
 * `completed` / `cancelled` / `terminal-failed` 有限责任证据。
 * 单一形状（不做联合缩窄）——判据只看 `ok` + `reason`，不给调用方留下二义。
 */
interface FanResumeWaitOutcome {
  ok: boolean;
  reason: 'accepted' | 'hc-open-required' | 'cancelled' | 'superseded' | 'deadline' | 'terminal-failed';
  /** Ends only the read wait; the rearm owner must still perform actual HC Open. */
  openRequiredSnapshot?: FanState;
  openFailure?: FanApiError;
  detail: string;
  probes: number;
  elapsedMs: number;
  intervalMs: number;
}

interface FanResumeWaitTask {
  key: string;
  cancelled: string | null;
  cancel: (reason: string) => void;
  promise: Promise<FanResumeWaitOutcome>;
}

/**
 * FAN-938 R5 §3.1：单个 Fan 恢复 owner 的**显式状态机**。
 *
 * - `queued`：手动/自动请求已登记恢复意图，但设备写入许可尚未成立；
 * - `recovering`：正在本代执行一次受控重开（探测/握手/`/api/resume`）；
 * - `controlled`：本代已重新接管，恢复任务结束（用户意图保留在既有曲线句柄）；
 * - `needs-attention`：认证/权限或外部 owner 这类**不可自动高速重试**的终态，保留意图与手动入口；
 * - `cancelled`：close/disable/new-generation 取代了该恢复任务。
 */
type FanRecoveryState = 'idle' | 'queued' | 'recovering' | 'controlled' | 'needs-attention' | 'cancelled';

/** Failure-triggered work on the existing recovery owner; no steady-state poller. */
interface FanControlSelfHeal {
  retiredHeartbeatSource?: number;
  context: FanAdmissionContext;
  session: number;
  deadlineAt: number;
  probesLeft: number;
  probeLimit: 5 | 10;
  writesLeft: number;
  observeOnly: boolean;
  startupRequired?: boolean;
  /** The uncertain request prepared HC; this curve has not been submitted. */
  preparationPath?: '/api/open' | '/api/open-events' | '/api/acquire-control';
  acquireOfferFinalized?: boolean;
  /** Read-only reconciliation when failed rearm leaves local phase resuming. */
  observeReadyWake?: boolean;
  /** At most one replacement after this exact owner proves HC resource retirement. */
  retiredOwner?: FanHostProcess;
}

function controlSelfHealMode(error: unknown): 'retry-safe' | 'observe-only' | null {
  if (isTerminalFanControlRefusal(error)) return null;
  if (error instanceof FanSupersededRearm) return 'observe-only';
  if (isFanResourceObservationFailure(error)) return 'observe-only';
  if (error instanceof FanApiError) {
    // A locally validated malformed state reply is still a read failure. It
    // permits bounded observation, never curve replay or relaxed validation.
    if (error.errorCode === 'FAN_API_RESPONSE_INVALID' && error.requestPath === '/api/state') return 'observe-only';
    // Only explicit pre-write refusals permit automatic resubmission. An absent
    // or unusable receipt may mean the original write committed: observe only.
    // A fault latch may outlive HC resource retirement. Observe it first; only
    // the existing exact-retirement/exit path may authorize a replacement.
    if (error.errorCode === 'FAULT_LOCKED' || error.errorCode === 'HC_SESSION_UNAVAILABLE' || error.errorCode === 'HC_RESUME_REBUILD_FAILED' || error.errorCode === 'FAN_HTTP_RESULT_UNKNOWN' || error.errorCode === 'FAN_CURVE_WRITE_FAILED'
        || error.status === 0 || (error.status >= 500 && error.status <= 599)) return 'observe-only';
    // These exact preparation routes reject before lease/curve submission.
    // A readable listener alone still cannot satisfy the existing HC write gate.
    if (error.status === 409 && ((error.errorCode === 'HOST_EVENTS_NOT_OPEN' && error.requestPath === '/api/acquire-control')
        || (error.errorCode === 'HOST_NOT_OPEN' && error.requestPath === '/api/open-events'))) return 'retry-safe';
    // HC_OPERATION_BUSY is an explicit unsubmitted STA admission, not a lost write.
    if (/^(?:LEASE_INVALID|HC_CLOSE_PENDING|POWER_RESUMING|HC_OPERATION_BUSY)$/.test(error.errorCode ?? '')) return 'retry-safe';
    return null;
  }
  // A local cleanup deadline follows an already submitted Close, not an
  // unsubmitted control write. Reconcile its owner without another Close.
  if (isHcCloseCleanupPending(error)) return 'observe-only';
  return isFanHttpTransportFailure(error) ? 'observe-only' : null;
}

/** Trust only the request route captured locally by the actual HTTP adapter. */
function unconfirmedFanPreparationPath(error: unknown): FanControlSelfHeal['preparationPath'] {
  if (!(error instanceof FanApiError)) return undefined;
  if (error.acquireOfferFinalized && error.requestPath === '/api/acquire-control') return error.requestPath;
  if (error.errorCode !== 'FAN_HTTP_RESULT_UNKNOWN') return undefined;
  return error.requestPath === '/api/open' || error.requestPath === '/api/open-events' || error.requestPath === '/api/acquire-control'
    ? error.requestPath : undefined;
}

/** Preserve a declared raw-HTTP refusal before cleanup observation or exit fallback. */
function terminalFanHttpRefusal(status: number, payload?: unknown): FanApiError | null {
  const error = payload && typeof payload === 'object' ? (payload as { error?: { code?: unknown } }).error : undefined;
  const code = typeof error?.code === 'string' ? error.code : undefined;
  if (status === 401 || status === 403)
    return new FanApiError(`Fan Host 请求被拒绝 (${status})`, status, code);
  if (status >= 200 && status < 300 && !(payload && typeof payload === 'object' && (payload as { ok?: unknown }).ok === false)) return null;
  if (!code) return null;
  const refusal = new FanApiError(code, status, code);
  return isTerminalFanControlRefusal(refusal) ? refusal : null;
}

/** A declared refusal cannot authorize another automatic control path. */
function isTerminalFanControlRefusal(error: unknown): boolean {
  if (isExternalFanControlConflict(error)) return true;
  if (!(error instanceof FanApiError)) return false;
  if (error.errorCode === 'FAN_INITIALIZATION_TIMEOUT') return true;
  return error.status === 401 || error.status === 403
    // A malformed state GET is an observation failure, never a write grant.
    // Invalid handshake/unknown routes retain the declared refusal boundary.
    || (error.errorCode === 'FAN_API_RESPONSE_INVALID' && error.requestPath !== '/api/state')
    || /^(?:API_SESSION_REQUIRED|FAN_UNSUPPORTED|FAN_DEVICE_GATE_DENIED|FAN_PROTOCOL_INCOMPATIBLE|FAN_ROUTE_CONFLICT|HC_OPENLIB_CONFLICT|EXTERNAL_FAN_OWNER)$/.test(error.errorCode ?? '');
}

/** Last authenticated HC power attempt, bound to the exact local observation frame. */
interface FanHostPowerReceipt {
  generation: number;
  attempt: number;
  session: number;
  process: FanHostProcess | null;
  epoch: number;
}

/** Local read evidence only. An HTTP error code alone cannot supply an attempt. */
class FanSupersededRearm extends FanApiError {
  constructor(readonly receipt: FanHostPowerReceipt, readonly intentRevision: number) {
    super('HC_RESUME_SUPERSEDED: automatic rearm has no pending public grant', 409, 'HC_RESUME_SUPERSEDED');
  }
}

/**
 * G7（FAN-926R 执行单 §3.2/§3.3）：一次控制请求的**有限任务上下文**。
 * 绑定本地电源代次、控制意图版本、Host 实例（pid）与单调绝对截止；`deadlineAt`
 * 在第一次准入探测时确定，之后探测/协调等待/队列内重入**共用**同一个截止（§3.3.4）。
 */
interface NativeFanResumeRequest {
  generation: number;
  intentRevision: number;
  promise: Promise<FanManualWakeResult | null>;
  powerRetry?: 'waiting' | 'ready' | 'used';
  awaitingWakeEvidence?: boolean;
  deadlineAt: number;
}

interface FanAdmissionContext {
  /** Per-call scene authority, never a process-wide suppression flag. */
  requestCurrent?: () => boolean | Promise<boolean>;
  /** Immutable native authority belonging to that same submitted request. */
  requestBootContext?: BootPreferenceContext;
  requestHadControlIntent?: boolean;
  requestPreviousDesiredCurve?: FanNode[] | null;
  action: string;
  intentRevision: number;
  generation: number;
  hostPid: number;
  /** A crossed automatic write can resume only after this HC power attempt retires. */
  supersededPowerAttempt?: number;
  /** No control submitted: only a completed successor may restart automatic admission. */
  endedRearmAttempt?: number;
  /** A refused automatic write still needs the current published wake to reconcile. */
  requirePublishedWake?: boolean;
  /** Exact local process owner captured at admission, never just a reusable PID. */
  hostProcess?: FanHostProcess | null;
  deadlineAt?: number;
  unboundSessionRestartAttempted?: boolean;
  /** Failed queued mutation provenance; read/admission failures do not set it. */
  failedMutationEpoch?: number;
  failedMutationSession?: number;
  /** FAN-933：唤醒后「新控制接入」的 rearm 还要看 HC 会话是否真的重开
   * （openCalled/openEventsCalled）。既有 apply 准入不带此要求，避免改变原有语义。 */
  requireHcOpen?: boolean;
  /** Only rearm may end a read wait on an explicit idle resume and then Open. */
  allowIdleHcOpen?: boolean;
  /** Explicit user control may rescue a stale Suspended snapshot after the
   * renderer is demonstrably interactive. Automatic wake never sets this. */
  manualRecovery?: boolean;
}

class FanControlRequestExpired extends Error {
  constructor() { super("FAN_CONTROL_INTENT_SUPERSEDED:request-owner"); }
}

/** Internal continuation; no hardware request has been submitted by this step. */
class FanManualNativeWakePending extends Error {
  constructor(readonly context: FanAdmissionContext) { super('FAN_MANUAL_NATIVE_WAKE_PENDING'); }
}

class FanAutomaticNativeWakePending extends Error {
  constructor(reason: string) { super(`FAN_AUTOMATIC_NATIVE_WAKE_PENDING:${reason}`); }
}

class FanManualUnboundSessionRequired extends Error {
  constructor() { super('FAN_MANUAL_UNBOUND_SESSION_REQUIRED'); }
}


interface FanIdleIntentObservation {
  revision: number;
  generation: number;
  session: number;
  hostPid: number;
  recoveryToken: number;
}

type FanCrashReadbackScope = readonly [generation: number, suspendSerial: number];
type PendingFanCrashWake = FanIdleIntentObservation & {
  awaitingFirstPowerRead?: true;
  ordinaryReadbackScope?: FanCrashReadbackScope;
};

/**
 * G8（执行单 §4）：一次心跳请求捕获的身份——心跳代次（睡眠边界 +1 使在途回包失效）、
 * 自己认领的 lease、当时的电源代次与 Host 实例。
 */
type FanHeartbeatFailureCategory = 'power-superseded' | 'result-unknown' | 'busy' | 'lease-refused' | 'other';
type FanHeartbeatFailureStage = 'first' | 'category-changed' | 'continuing' | 'renewed' | 'scope-changed' | 'stopped';

interface FanHeartbeatFailureWindow {
  attempt: FanHeartbeatAttempt;
  number: number;
  category: FanHeartbeatFailureCategory;
  count: number;
  started: number;
  lastOffered: number;
}

interface FanHeartbeatAttempt {
  intentRevision: number;
  epoch: number;
  session: number;
  hostProcess: FanHostProcess | null;
  leaseId: string;
  leaseGeneration: FanLease['generation'];
  generation: number;
  hostPid: number;
}

function isSafeHostRecoveryState(remote: FanState, requireStopped: boolean): boolean {
  if (remote.sourceFanMode === true) {
    return hasSafeSourceFanRelease(remote) && (requireStopped
      ? ['Stopped', 'Suspended'].includes(remote.state)
      : ['Stopped', 'Suspended', 'AwaitingControl', 'Closed'].includes(remote.state));
  }
  if (remote.unknownState === true || remote.hcCloseCleanupPending === true) return false;
  if (remote.hardwareWritesEnabled === true || remote.hardwareWrites === true) return false;
  const state = String(remote.state ?? '').toLowerCase();
  const completedHcClose = hasCompletedHcCloseBoundary(remote, true);
  const terminalHcBoundary = state === 'stopped'
    ? completedHcClose
    : state === 'suspended'
      ? hasCompletedHcCloseBoundary(remote, false)
      // A failed Enable/OpenEvents may already have completed HC's virtual
      // process-close boundary before the Host reports the original error.
      // HC has no generic Hardware callback on that path; the completed
      // Close + DeviceManager.Stop is still a safe resident AwaitingControl
      // state and must be observable for recovery, not fault-locked because
      // HardwareWritesObserved is historical.
      : state === 'awaitingcontrol'
        ? completedHcClose
        : false;
  // A Hardware profile acknowledgement is required while the session stays
  // open. A terminal HC lifecycle boundary is separately valid for sleep or
  // process exit because HC supplies no generic physical OEM acknowledgement.
  const releaseEvidence = remote.oemRestoreConfirmed === true || terminalHcBoundary;
  if (!releaseEvidence) return false;
  if (requireStopped) return state === 'stopped' || state === 'suspended';
  // AwaitingControl is HC's post-Hardware-profile handoff.  Stopped/Suspended
  // are the process/sleep boundaries.  Closed is retained for protocol-2
  // adapters which report the HC virtual Close before the final state label.
  return state === 'awaitingcontrol' || state === 'stopped' || state === 'suspended' || state === 'closed';
}

export interface FanHostStartOptions {
  /** Immutable authority of one automatic scene startup; ordinary calls leave it absent. */
  isCurrent?: () => boolean | Promise<boolean>;
  bootContext?: BootPreferenceContext;
  /** Explicit control from an interactive Fan UI action may rescue a stale
   * same-generation Suspended snapshot. Automatic lifecycle calls leave this
   * false so a stale power snapshot can never become a write grant by itself. */
  manualRecovery?: boolean;
  /** A published wake can repair a Host, but cannot use manual wake promotion. */
  publishedWakeGeneration?: number;
  reason?: string;
}

export interface FanHostLifecycleOptions {
  enabled?: boolean;
  config?: FanHostConfig;
  adapter?: FanApiAdapter;
  launcher?: FanHostLauncher;
  savedIdentity?: Record<string, unknown> | null;
  heartbeatIntervalMs?: number;
  /** Test override; production remains the fixed ten-second guard cadence. */
  fanGuardIntervalMs?: number;
  onDeviceIdentity?: (identity: Record<string, unknown>) => void;
  onState?: (state: FanHostLifecycleState) => void;
  /** Display-only observer. No timers, transport or hardware work. */
  onControlDisplay?: (active: boolean, curve: readonly FanNode[]) => void;
  /**
   * R2（§4.2）测试用受控时钟：恢复期等待的绝对截止（默认 15 s）。
   * 生产恒为默认值；自测用它把"一直 Resuming 到截止"的用例压到秒级。
   */
  resumeWaitDeadlineMs?: number;
  /**
   * FAN-927 §3/§5：读取 native 侧的当前 run 责任 / Fan 活动记录快照。
   * 生产为 `app.fanActivity()`；不可读时返回 null（fail-closed：没有依据就不动作）。
   * 自测用它注入替身，避免真机 IPC。
   */
  readNativeActivity?: () => Promise<FanActivitySnapshot | null>;
  /** R4: one bounded authoritative read on explicit control after a missed wake edge. */
  readNativePowerState?: (timeoutMs?: number) => Promise<PowerLifecycleState | null>;
  /** Fan-only native promotion for an interactive click after a stale Suspended phase. */
  requestManualWake?: (generation?: number, observedWakeOnly?: boolean, continueReadyOnly?: boolean) => Promise<FanManualWakeResult | null>;
}

/**
 * [LIFECYCLE:FAN:CORE] 现行节点约定；修改本链路须同步本块、对应入口注释及现有验证。
 * 责任：本类协调渲染侧单队列/单恢复任务；Host 串行管理 HC 会话，跨进程互斥另行核验。
 * 开启：start/startInternal → 身份与认证 → 本代 Open/OpenEvents；旧实例退出未证不得另起 Host。
 * 接管：apply/applyPreset → 本代准入/租约 → 曲线写入确认；握手、意图、租约均不单独证明受控。
 * 稳态：沿既有心跳续租与只读状态检查；页面镜像不另建硬件写入或常驻自愈循环。
 * 睡眠：observePowerBoundary/suspend 撤旧写许可与续租、保留有效曲线意图；旧回包不得跨代提交。
 * 唤醒：resume/rearm → noteRecoveryIntentPending → runRecoveryTick；同代合并、瞬态退避、终态待处理。
 * 自愈：retainControlForSelfHeal → runControlSelfHeal；有限预算见 FAN:HEAL，不改成持续唤醒重试。
 * 关闭：disable 入队前撤意图/恢复并按原路线交还；close 另执行 HC Close 与精确退出确认。
 * 收敛：settleRecoveryTaskIfAny 结束恢复；软件受控、HC 清理、OEM 物理交还分别判定，未知不冒充成功。
 * 验证：tools/fan_{wake_open_progress,control_self_heal,startup_cleanup_self_heal,control_display_evidence}_selftest.ts。
 * UI 防连点/状态约定见 FanView.vue 的 FAN:UI；后续纠错就地更新，保留原失败证据。
 */
export class FanHostLifecycle {
  private readonly enabled: boolean;
  private config: FanHostConfig;
  private readonly adapter: FanApiAdapter;
  private readonly launcher: FanHostLauncher;
  private readonly onState?: (state: FanHostLifecycleState) => void;
  private readonly onControlDisplay?: (active: boolean, curve: readonly FanNode[]) => void;
  private controlDisplayRemote: FanState | undefined;
  private sourceSessionGeneration: number | undefined;
  private sourceHeartbeatReopen?: { generation: number; intent: number };
  private controlDisplayActive = false;
  private controlDisplayCurve: FanNode[] = [];
  private controlDisplayRetryPending = false;
  // The coordinator is the fan-domain admission boundary. FanHost remains
  // the HC device-session owner; this gate only translates coordinator power,
  // epoch and write permission into the existing HC route.
  private readonly coordinator = new FanCoordinatorGate();
  private onDeviceIdentity?: (identity: Record<string, unknown>) => void;
  private readonly heartbeatIntervalMs: number;
  private readonly fanGuardIntervalMs: number;
  /** R2 §4.2：恢复期等待的绝对截止（生产 = RESUME_WAIT_DEADLINE_MS）。 */
  private readonly resumeWaitDeadlineMs: number;
  /** FAN-927 §3/§5：native 活动记录读取（见 FanHostLifecycleOptions.readNativeActivity）。 */
  private readonly readNativeActivity: () => Promise<FanActivitySnapshot | null>;
  private readonly readNativePowerState: (timeoutMs?: number) => Promise<PowerLifecycleState | null>;
  private readonly requestManualWake: NonNullable<FanHostLifecycleOptions['requestManualWake']>;
  private nativeResumeRequests: [NativeFanResumeRequest | null, NativeFanResumeRequest | null] = [null, null];
  /** One accepted native promotion per explicit intent/generation; a new intent may retry. */
  private manualWakeRequestedGeneration = 0;
  private manualWakeRequestedIntentRevision = -1;
  /** FAN-927 §5.2：最近一次成功握手给出的设备类，用于与崩溃前记录比对（不同设备不自动开）。 */
  private deviceClassValue: string | null = null;
  private savedIdentity: Record<string, unknown> | null;
  private stateValue: FanHostLifecycleState;
  /** Reused factory: disabled detail logging needs no state payload object. */
  private readonly stateDiagnosticDetails = (): { state: FanHostLifecycleState; generation: number } => ({
    state: this.stateValue, generation: this.powerGeneration,
  });
  /**
   * FAN-926R UX-1（2026-09-27，用户反馈"按阶段显示文字"）：最近一次启动**阶段**的只读观测
   * （`launcher-enter` / `runtime-dependencies-verified` / `host-process-launched` …）。
   *
   * 只用于界面把"首次启用"那段十几秒讲清楚：它**不参与**任何准入、写入或状态判定，
   * 也**不新增**任何 I/O 或请求；离开 starting/handshaking 时清空。
   */
  private startStageValue: string | null = null;
  private process: FanHostProcess | null = null;
  /** Only recorded after launcher.stop confirms this exact owner's exit. */
  private lastExitedProcess: FanHostProcess | null = null;
  // HC Close is settled, but the exact process exit must still be retried.
  private closedHostAwaitingExit = false;
  private lease: FanLease | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTick: (() => void) | null = null;
  /** One timer renewal may be queued/in-flight; never accumulate maintenance behind user work. */
  private timerHeartbeatPending: Promise<void> | null = null;
  /** Manual renewal receipts stay individual. The timer tracks one diagnostic window. */
  private readonly heartbeatSuccessDetails = (): { state: FanHostLifecycleState } => ({ state: this.state });
  private heartbeatTimerEvidence: {
    attempt: FanHeartbeatAttempt; loggingEpoch: number; state: FanHostLifecycleState;
    leaseGeneration: FanLease['generation']; count: number;
  } | null = null;
  private heartbeatFailureWindow: FanHeartbeatFailureWindow | null = null;
  private heartbeatFailureWindowNumber = 0;
  private opened = false;
  private eventsOpened = false;
  private operation: Promise<unknown> = Promise.resolve();
  /** Exact queued startup receipt; manual continuation never launches a second owner. */
  private intentRecoveryStartup: Promise<{ gate: FanDeviceGateResult; process: FanHostProcess | null; session: number } | null> | null = null;
  private pendingCrashWake: PendingFanCrashWake | null = null;
  private retryingCrashWake: FanIdleIntentObservation | null = null;
  /** Read-only telemetry never owns the hardware queue; only its latest reply may publish display state. */
  private stateReadSequence = 0;
  private stateObservationRevision = 0;
  /** Native edges and adopted power facts order same-generation IPC replies. */
  private powerObservationRevision = 0;
  private powerObservationKey: string | null = null;
  // App startup and FanView mount can request the same start in one turn.
  // Serialize those requests and share the in-flight result; otherwise a
  // failed deployment can produce repeated shutdown/retry cycles and obscure
  // the first actionable error.
  private startPromise: Promise<FanDeviceGateResult> | null = null;
  private startPromiseManualRecovery = false;
  private startPromiseBoundary: { cancellationRevision: number; generation: number; stagedIntentRevision: number } | null = null;
  /**
   * A manual control request arriving while ordinary startup is already in
   * flight must not inherit that request's non-manual semantics.  Keep one
   * upgrade promise so rapid clicks share the same second pass instead of
   * either being swallowed by `startPromise` or spawning parallel starts.
   */
  private startUpgradePromise: Promise<FanDeviceGateResult> | null = null;
  private startUpgradeIntent: Pick<FanAdmissionContext, 'intentRevision' | 'generation'> | null = null;
  /**
   * `power.resume-ready` and the committed `power.resumed` compensation can
   * arrive close together.  They are one Fan recovery transaction, not two
   * HC opens.  Share the in-flight resume body across both edges.
   */
  private resumePromise: Promise<void> | null = null;
  private resumePromiseGeneration: number | null = null;
  private desiredCurve: FanNode[] | null = null;
  private nativeReattachedCurve: FanNode[] | null = null;
  private canRenewReattachedLease: (() => boolean) | null = null;
  private sessionGeneration = 0;
  private powerGeneration = 0;
  /** Native starts awake with an opaque positive identity; Host receipts start at 0.
   * This baseline is established only by an authoritative initial-awake read and
   * is revoked by ANY actual sleep/resume boundary. It is not a resume receipt. */
  private initialAwakePowerGeneration: number | null = null;
  private observedPowerTransition = false;
  private explicitOpenBinding: { sessionGeneration: number; powerGeneration: number } | null = null;
  // An acknowledged original Open may outlive a cancelled curve request.
  // This is session provenance, never HC-ready or permission to write.
  private explicitOpenOrigin: { sessionGeneration: number; powerGeneration: number; processId: number; acknowledged: boolean } | null = null;
  // A current native wake can admit a NEW cold Host's original HC Open,
  // even though that Host correctly has no receipt for a prior sleep.
  // This is not HC readiness or permission to submit a curve.
  private coldOpenAdmission: { sessionGeneration: number; powerGeneration: number; processId: number } | null = null;
  private writeReady = false;
  // The globally-owned lifecycle, not a mounted FanView, remembers the last
  // acknowledged curve. This keeps a full OEM -> fresh HC session -> replay
  // transaction possible after KeepAlive evicts the fan page during sleep.
  private activeCurve: FanNode[] | null = null;
  // Immutable write provenance only; current health still comes from a fresh GET.
  private activeCurveReceipt: { curve: FanNode[]; leaseId: string; leaseGeneration?: number;
    generation: number; session: number; process: FanHostProcess | null; revision: number;
    writeEvidenceQualified: boolean } | null = null;
  // The serialized mutation path reuses one completion cell, not one allocation
  // per curve. The returned response is tied to its actual submitted owner.
  private readonly controlWriteCompletion = {
    response: null as FanState | null, revision: 0, session: 0,
    process: null as FanHostProcess | null, epoch: 0, recoveryToken: 0, powerLineRevision: 0,
  };
  private resumeCurve: FanNode[] | null = null;
  private coordinatorSession: string | null = null;
  private coordinatorRequestSequence = 0;
  /**
   * FAN-933：本地会话是在**哪个电源代次**被准入的。代次前进（真实睡眠→唤醒）后，
   * 常驻 Host 的 HC 会话属于**上一个电源周期**：远端 openCalled/openEventsCalled 已被
   * 关闭，此时它不是可写会话。`Suspended + process` 旧分支和「local ready 但远端其实
   * 已 Suspended」的陈旧短路口都必须先 rearm，不能再直接放行。
   */
  private admittedPowerGeneration = -1;
  private observedHostPowerReceipt: FanHostPowerReceipt | null = null;
  /** FAN-933 §2.1(5)：同一 Host + 同一 generation 只允许一个在途 rearm。 */
  private rearmTask: { generation: number; intentRevision: number; sessionGeneration: number; promise: Promise<void>; requirePublishedWake: boolean; requestCurrent?: FanHostStartOptions['isCurrent'] } | null = null;
  // ── R2（FAN-926R 唤醒租约与有界等待裁决 §4.2/§4.3）──────────────────────────────
  /** 同一 Host 实例/恢复代际**只共享一个**等待任务；重复通知合并到同一个 promise。 */
  private resumeWaitTask: FanResumeWaitTask | null = null;
  private readonly admissionWaitCancellations = new Set<() => void>();
  /**
   * 控制意图版本。新曲线/预设、disable/close、新一代 suspend 都会 +1，使**旧的**
   * 恢复重放/等待立即失效（§4.3：新意图优先于旧 resume 保存的曲线）。
   */
  private controlIntentRevisionValue = 0;
  /** Only accepted staged controls can supersede an automatic failure without a power edge. */
  private stagedControlIntentRevision = 0;
  // OFF/Close cancels callers even before they have submitted their curve.
  // Power adoption and ordinary new curves retain their existing revision rules.
  private controlCancellationRevisionValue = 0;
  private startupWakeOff: { sequence: number; request: Promise<FanStartupOffRequest | null>; applied: Promise<boolean> } | null = null;
  // Explicit OFF/Close retires native reattachment too, even if cleanup fails.
  // Only a newer explicit/authorized ON may accept control intent again.
  private nativeIntentReattachmentRevoked = false;
  private aiMockCloseReceipt: Record<string, unknown> | null = null;
  /** Last confirmed AI mock Close only; no lease/token or real HC evidence. */
  getAiMockCloseReceipt(): Record<string, unknown> | null {
    return this.config.aiMockSession && this.aiMockCloseReceipt ? { ...this.aiMockCloseReceipt } : null;
  }
  /**
   * G8（执行单 §4）：心跳代次。生产睡眠/关闭边界 +1，使**在途**心跳回包（成功与失败）
   * 一律失效——旧成功不覆盖新 lease，旧失败不清新 lease、不触发重放。
   */
  private heartbeatEpoch = 0;
  // OFF/Close still need a committed in-flight receipt for ordered cleanup.
  // Power/authority boundaries invalidate those acquisitions as well as timers.
  private acquisitionBoundaryEpoch = 0;
  /**
   * G7（执行单 §3.3.1）：最近一次真正取代当前请求的睡眠/关闭电源代次；
   * 同代重复通知幂等，不重复失效（也不会误取消刚建立的本代 waiter）。
   */
  private supersededPowerGeneration: number | null = null;
  // ── FAN-938 R5 §3：单一 Fan 恢复 owner ────────────────────────────────────────
  /**
   * 当前登记中的恢复意图。与「实际设备写入许可」**分开保存**：手动/自动请求无条件把
   * 意图登记在这里（§3「分开恢复请求与设备写入许可」），由 owner 在真实睡眠、认证、
   * 设备互斥与 HC 会话检查成立后再推动写入。
   */
  private recoveryIntent: { generation: number; reason: string; manual: boolean; startup?: FanHostStartOptions; selfHeal?: FanControlSelfHeal; wakeReadDeadline?: number; requirePublishedWake?: boolean } | null = null;
  private committedWakeReadScope: { generation: number; cancellationRevision: number } | null = null;
  private recoveryState: FanRecoveryState = 'idle';
  /** 只允许一个在途退避节拍；见 scheduleRecoveryTick。 */
  private recoveryRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private recoveryAttempts = 0;
  /**
   * FAN-938 R6 §P1：**真实在途 owner 身份**。唯一 timer ≠ 唯一异步任务——一次 tick
   * 可能跨多个 await 长驻，期间新的定时器/意图可能到达。这里把每个 tick 链在同一个
   * `recoveryTask` 上串行执行（不并发），并用单调 `recoveryToken` 标识 owner 世代：
   * close/disable/新睡眠/新曲线令 token 递增，所有旧 tick 在每个 await 边界复核 token
   * 后自行退出，绝不写入。
   */
  private recoveryTask: Promise<void> = Promise.resolve();
  private selfHealReadCancel: (() => void) | null = null;
  // A pending explicit request can share the write completed by its recovery
  // owner. This receipt is only for that exact intent/generation/Host session,
  // never a cache for later manual actions or proof of physical ownership.
  private completedRecoveryWrite: {
    generation: number; intentRevision: number; hostSession: string | null;
    session: number; process: FanHostProcess | null; epoch: number;
    curve: FanNode[] | null; response: FanState;
  } | null = null;
  /** 令旧 tick 失效的单调令牌（cancelRecovery/settle 时 +1）。 */
  private recoveryToken = 0;
  // Event-owned AC/DC work: one pending notification, no steady-state poller.
  private powerLineReplayRevision = 0;
  private powerLineReplayPending: { reason: string; revision: number; context: FanAdmissionContext;
    session: number; epoch: number; isCurrent?: () => boolean } | null = null;
  private powerLineReplayTask: Promise<boolean> | null = null;
  private powerLineReplayTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: FanHostLifecycleOptions = {}) {
    this.enabled = options.enabled === true;
    this.config = options.config ?? resolveFanHostConfig();
    this.adapter = options.adapter ?? createFanApiAdapter({ enabled: this.enabled, baseUrl: this.config.baseUrl, sessionToken: this.config.sessionToken });
    this.launcher = options.launcher ?? new NativeFanHostLauncher((stage) => { this.startStageValue = stage; });
    this.savedIdentity = options.savedIdentity ?? null;
    this.heartbeatIntervalMs = Math.max(0, options.heartbeatIntervalMs ?? DEFAULT_LEASE_RENEWAL_INTERVAL_MS);
    this.fanGuardIntervalMs = Math.max(1, options.fanGuardIntervalMs ?? FAN_GUARD_INTERVAL_MS);
    this.resumeWaitDeadlineMs = Number.isFinite(options.resumeWaitDeadlineMs) && (options.resumeWaitDeadlineMs ?? 0) > 0
      ? Math.max(RESUME_WAIT_MIN_INTERVAL_MS, Math.floor(options.resumeWaitDeadlineMs as number))
      : RESUME_WAIT_DEADLINE_MS;
    this.onDeviceIdentity = options.onDeviceIdentity;
    this.onState = options.onState;
    this.onControlDisplay = options.onControlDisplay;
    this.readNativeActivity = options.readNativeActivity ?? defaultReadNativeActivity;
    const readNativePowerState = options.readNativePowerState
      ?? ((timeoutMs = 1000) => powerLifecycle.getForFan(timeoutMs).catch(() => null));
    // Shared UNKNOWN/pending is an admission hold, never a new sleep fact or
    // a reason to refund self-heal. Keep its device diagnostics, revoke grants.
    this.readNativePowerState = async (timeoutMs) => {
      const snapshot = await readNativePowerState(timeoutMs);
      const shared = getSharedPowerLifecycle();
      // The Fan generation can stay unchanged while a newer public boundary
      // retires an in-flight read. Allow fresh Fan-only facts ahead of public delivery.
      if (shared && snapshot?.sharedGeneration !== undefined && (
        snapshot.sharedGeneration < shared.generation ||
        (snapshot.sharedGeneration === shared.generation && (
          (snapshot.suspendSerial !== undefined && shared.suspendSerial !== undefined &&
            snapshot.suspendSerial < shared.suspendSerial) ||
          (snapshot.observedNotificationSequence !== undefined && shared.observedNotificationSequence !== undefined &&
            snapshot.observedNotificationSequence < shared.observedNotificationSequence)
        ))
      )) return null;
      if (!snapshot) return null;
      const sharedHold = shared && (shared.known === false || shared.notificationPending === true);
      if (sharedHold) {
        const later = (value?: number, prior?: number) => value !== undefined && prior !== undefined && value > prior;
        // Equal ordering fields cannot clear an explicit public hold. A newer
        // coherent Native Fan observation can still arrive before public delivery.
        const newerFanProof = snapshot.known === true && snapshot.notificationPending === false &&
          snapshot.sharedGeneration !== undefined && (
            snapshot.sharedGeneration > shared.generation ||
            later(snapshot.suspendSerial, shared.suspendSerial) ||
            later(snapshot.observedNotificationSequence, shared.observedNotificationSequence) ||
            later(snapshot.publicationRevision, shared.publicationRevision));
        if (!newerFanProof) return { ...snapshot, known: false,
          notificationPending: shared.notificationPending === true || snapshot.notificationPending === true,
          hardwareWritesAllowed: false, resumeReady: false };
      }
      return snapshot.known === false || snapshot.notificationPending === true
        ? { ...snapshot, hardwareWritesAllowed: false, resumeReady: false } : snapshot;
    };
    this.requestManualWake = options.requestManualWake
      ?? ((generation, observedWakeOnly, continueReadyOnly) => powerLifecycle.manualFanWake(generation, observedWakeOnly, continueReadyOnly).catch(() => null));
    this.stateValue = this.enabled ? 'stopped' : 'disabled';
  }

  get state(): FanHostLifecycleState { return this.stateValue; }
  /** FAN-926R UX-1：只读的启动阶段（离开 starting/handshaking 后为 null）。 */
  get startStage(): string | null { return this.startStageValue; }
  /** 只读判定（不参与 TS 控制流缩窄）：跨 await 复核"是否已被显式禁用"时使用。 */
  private isDisabledState(): boolean { return this.stateValue === 'disabled'; }
  /** Public five-phase projection of the internal state (FAN-926R item 3).
   * A fresh application boot reports `stopped` while no Host, handshake, HC
   * session or timer exists; `active` requires live write authority. */
  get phase(): FanHostPhase {
    switch (this.stateValue) {
      case 'disabled': return 'disabled';
      case 'stopped': return 'stopped';
      case 'starting':
      case 'handshaking': return 'starting';
      case 'awaiting-control': return 'ready';
      case 'ready': return this.writeReady ? 'active' : 'ready';
      case 'suspended': return 'recovering';
      case 'conflict-locked':
      case 'fault-locked':
      case 'unknown': return 'failed';
    }
  }
  get controlReady(): boolean { return this.writeReady; }
  /** Read-only terminal cancellation receipt, not hardware/write permission. */
  get controlCancellationRevision(): number { return this.controlCancellationRevisionValue; }
  /** The caller gets an OFF identity for Native to recheck at claim, never a write permit. */
  async confirmStartupWakeCancellation(): Promise<FanStartupOffRequest | true | false> {
    const off = this.startupWakeOff;
    if (!off) return true;
    const applied = await off.applied;
    if (off !== this.startupWakeOff) return false;
    const request = await off.request ?? await this.readStartupWakeOffIdentity(off.sequence);
    if (!request || off !== this.startupWakeOff) return false;
    if (applied) return request;
    // An uncertain OFF is observed or sealed under its original identity, never sent again.
    const reply = await powerLifecycle.readFanStartupOff(request).catch(() => null);
    return off === this.startupWakeOff && reply?.ok === true && reply.offSequence === request.offSequence &&
      (reply.state === 'applied' || reply.state === 'retired') ? request : false;
  }
  private async readStartupWakeOffIdentity(offSequence: number): Promise<FanStartupOffRequest | null> {
    const offDocument = await powerLifecycle.fanStartupOffDocument().catch(() => null);
    return offDocument ? { offSequence, offDocument } : null;
  }
  private recordStartupWakeOff(): void {
    if (!isNativeRuntime || this.config.aiMockSession) return;
    const sequence = (this.startupWakeOff?.sequence ?? 0) + 1;
    const request = this.readStartupWakeOffIdentity(sequence);
    const applied = request.then(async identity => {
      if (!identity || this.startupWakeOff?.sequence !== sequence) return false;
      let reply;
      try {
        reply = await powerLifecycle.cancelFanStartupWake(identity);
      } catch (error) {
        if (!(error instanceof IpcTimeoutError) || this.startupWakeOff?.sequence !== sequence ||
            !this.nativeIntentReattachmentRevoked) return false;
        // Establish the original OFF before reload can discard this document's
        // only copy. Reuse the timeout and identity; neither timer nor OFF retries.
        reply = await powerLifecycle.readFanStartupOff(identity).catch(() => null);
      }
      return reply?.ok === true && reply.offSequence === sequence && reply.state === 'applied';
    });
    this.startupWakeOff = { sequence, request, applied };
  }
  /** Current write-intent generation for external serialized owners. */
  get controlIntentRevision(): number { return this.controlIntentRevisionValue; }
  /** FAN-932：只读暴露「是否已有活动控制意图」，供 App 层自动启动编排做去重判定。
   * 仅转发内部 `hasActiveControlIntent()`（activeCurve/resumeCurve/desiredCurve 非空），
   * 不改变任何生命周期语义，也不构成第二条启动路径。 */
  get hasControlIntent(): boolean { return this.hasActiveControlIntent(); }
  get hasDeferredCrashRecovery(): boolean {
    const observation = this.pendingCrashWake ?? this.retryingCrashWake;
    return observation !== null && this.isIdleIntentObservationCurrent(observation);
  }
  get currentLease(): FanLease | null { return this.lease ? { ...this.lease } : null; }
  get processId(): number | null { return this.process?.pid ?? null; }

  /** FAN-938 R5 §P4：只读暴露「当前存在未完成的 Fan 恢复任务」，供 UI 显示
   * “控制意图已开启，正在恢复”。仅转发内部 owner 状态；`needs-attention` 是终态
   * （后台不再自动高速重试），不算“正在恢复”，避免界面长期停在一句无法兑现的承诺上。
   * 不改变任何生命周期语义，也不构成第二条恢复路径。 */
  get recoveryActive(): boolean {
    return this.recoveryIntent !== null && this.recoveryState !== 'needs-attention';
  }

  get recoveryNeedsAttention(): boolean {
    return this.recoveryIntent !== null && this.recoveryState === 'needs-attention';
  }

  /**
   * FAN-938 R6.4/T0：显式 Fan 点击的第一道语义判定。
   *
   * WebView2 可能漏掉 `power.suspending`，所以 FanView 仍可能把开关镜像成
   * "已开启"，但本代 coordinator 尚未收到同代 wake-ready。此时一次用户点击
   * 必须进入恢复链，而不能被误解释成 disable。这里是只读内存判定：不发 IPC、
   * 不等待 OEM、不写硬件；真正的救援仍由 apply() → power.fanManualWake →
   * Host Open/OpenEvents/acquire/enable 完成。
   */
  needsManualRecoveryForControl(): boolean {
    if (!this.enabled || this.isDisabledState()) return false;
    if (this.recoveryActive || this.stateValue === 'suspended') return true;
    const generation = Math.max(0, Math.floor(this.powerGeneration));
    return generation > 0 && !this.coordinator.isWakeReady(generation);
  }

  /**
   * FAN-938 R7：补偿丢失的 renderer/native 电源边沿。
   *
   * `toggleControl()` 以前只能依据本地 UI 镜像和 coordinator phase 判断
   * “这是关闭还是唤醒后的第一次控制”。现代待机期间 WebView2 可能漏掉
   * `suspending`/`resumed`，此时 native 已经是 `suspended`，而本地仍是
   * `ready`；第一次点击会被误当成 disable，恢复链永远不会启动。
   *
   * 这个异步入口只读一次 Fan 专属 `power.lifecycle` 快照，并把观察到的
   * generation/phase 同步到 Fan coordinator。它不等待 OEM、不打开 HC、
   * 不写硬件；真正的写入仍必须经过 manual wake → Host resume →
   * Open/OpenEvents → acquire → enable。
   */
  async needsManualRecoveryForControlAsync(): Promise<boolean> {
    if (!this.enabled || this.isDisabledState()) return false;

    // A local Suspended/recovery state is a reason to recover, but it is not a
    // reason to skip the authoritative read: the renderer may have missed a
    // later sleep generation. Reconcile before constructing the manual request
    // so native never rejects it as stale-generation.
    const localGenerationBefore = Math.max(0, Math.floor(this.powerGeneration));
    const localStateBefore = this.stateValue;
    const localRecoveryBefore = this.needsManualRecoveryForControl();
    const powerObservation = this.powerObservationRevision;
    const snapshot = await this.readNativePowerState().catch(() => null);
    if (powerObservation !== this.powerObservationRevision) return this.needsManualRecoveryForControl();
    if (!snapshot) {
      // A missing power snapshot is not evidence that a live control intent is
      // safe to interpret as "turn off". Keep the user's click on the recovery
      // path; the recovery owner remains write-closed until it can synchronize
      // a same-generation safe phase.
      const retainIntent = localRecoveryBefore || this.hasActiveControlIntent()
        || this.recoveryActive || this.stateValue === 'suspended';
      if (retainIntent) {
        fanLifecycleEvidence('lifecycle.manual-wake-snapshot-unavailable', {
          generation: this.powerGeneration,
          state: this.stateValue,
          hasControlIntent: this.hasActiveControlIntent(),
          recoveryState: this.recoveryState,
        });
      }
      return retainIntent;
    }

    this.synchronizeObservedPowerSnapshot(snapshot);
    const generation = Math.max(0, Math.floor(snapshot.generation));
    if (localGenerationBefore !== generation || localStateBefore !== snapshot.phase) {
      fanLifecycleEvidence('lifecycle.manual-wake-snapshot-adopted', {
        action: 'manual-control-power-sync',
        generation: localGenerationBefore,
        currentGeneration: generation,
        state: snapshot.phase,
        reason: 'current-power-transaction-read',
        wakeContext: snapshot.resumeReady === true,
      });
    }

    const snapshotRequiresRecovery = snapshot.known === false || snapshot.notificationPending === true
      || snapshot.phase === 'suspending' || snapshot.phase === 'suspended'
      || (snapshot.phase === 'resuming' && snapshot.resumeReady !== true)
      || (generation > 0 && !this.coordinator.isWakeReady(generation));
    // Re-evaluate after synchronization. If the snapshot disproved a stale
    // local recovery state, a normal awake toggle may still perform its close.
    return this.needsManualRecoveryForControl() || snapshotRequiresRecovery;
  }
  /**
   * R7/R8: let telemetry adopt a missed wake edge, or let an explicit user
   * retry promote the same recovery owner. This only retains the latest curve
   * and registers intent; runRecoveryTick still requires a safe native phase
   * and Host Open/OpenEvents before any write.
   */
  requestRecoveryAfterObservedHostState(reason: string): Promise<boolean>;
  requestRecoveryAfterObservedHostState(reason: string, options: { discardSuperseded: true }): Promise<boolean | null>;
  async requestRecoveryAfterObservedHostState(reason: string, options?: { discardSuperseded: true }): Promise<boolean | null> {
    if (!this.enabled || this.isDisabledState() || !this.hasActiveControlIntent()) return false;

    // An existing owner (including needs-attention) remains the sole recovery
    // authority. Telemetry must not reset its backoff or silently clear a terminal state.
    if (this.recoveryIntent !== null) return true;

    const revision = this.controlIntentRevisionValue, powerGeneration = this.powerGeneration;
    const session = this.sessionGeneration, hostPid = this.process?.pid ?? 0, token = this.recoveryToken;
    const powerObservation = this.powerObservationRevision;
    const snapshot = await this.observeAdmissionRead(() => this.readNativePowerState().catch(() => null), 1000);
    // This observation is not a recovery owner. OFF, a new curve/session or a
    // real power edge can retire it while native IPC is pending.
    if (!this.enabled || this.isDisabledState() || !this.hasActiveControlIntent()
        || revision !== this.controlIntentRevisionValue || powerGeneration !== this.powerGeneration
        || session !== this.sessionGeneration || hostPid !== (this.process?.pid ?? 0)
        || token !== this.recoveryToken || powerObservation !== this.powerObservationRevision)
      return options?.discardSuperseded === true ? null : false;
    if (!snapshot || snapshot.known === false || snapshot.notificationPending === true) return false;
    const generation = Math.max(0, Math.floor(snapshot.generation));
    if (!Number.isSafeInteger(snapshot.generation) || generation <= 0) return false;
    if (generation < Math.max(0, Math.floor(this.powerGeneration)))
      return options?.discardSuperseded === true ? null : false;
    // Another current observation may have installed the sole owner while we
    // waited. Reuse it without changing its reason, attempts or backoff.
    if (this.recoveryIntent !== null) return true;
    this.synchronizeObservedPowerSnapshot(snapshot);
    // State/display subscribers may cancel control or adopt a newer boundary.
    if (token !== this.recoveryToken || generation !== this.powerGeneration
        || !this.enabled || this.isDisabledState() || !this.hasActiveControlIntent())
      return options?.discardSuperseded === true ? null : false;
    if (this.recoveryIntent !== null) return true;

    const powerCycleAdvanced = generation > this.admittedPowerGeneration;
    const wakeBoundaryObserved = snapshot.phase === 'suspending'
      || snapshot.phase === 'suspended'
      || snapshot.phase === 'resuming'
      || snapshot.resumeReady === true
      || (snapshot.phase === 'ready' && snapshot.hardwareWritesAllowed === true && powerCycleAdvanced);
    if (generation <= 0 || !wakeBoundaryObserved) {
      fanLifecycleEvidence('lifecycle.recovery-observed-host-state-deferred', {
        reason, generation, phase: snapshot.phase, resumeReady: snapshot.resumeReady,
        admittedPowerGeneration: this.admittedPowerGeneration,
        hardwareWritesAllowed: snapshot.hardwareWritesAllowed,
      });
      return false;
    }

    // Telemetry can discover a missed wake, but only the public grant can
    // authorize this owner to rebuild the Host or replay the retained curve.
    this.noteRecoveryIntentPending(reason, generation, false, undefined, { requirePublishedWake: true });
    fanLifecycleEvidence('lifecycle.recovery-observed-host-state-accepted', {
      reason, generation, phase: snapshot.phase, resumeReady: snapshot.resumeReady,
      admittedPowerGeneration: this.admittedPowerGeneration,
      hardwareWritesAllowed: snapshot.hardwareWritesAllowed,
    });
    return this.recoveryIntent?.generation === generation;
  }

  /** Equal boundary facts are idempotent; changed facts retire older IPC reads. */
  private notePowerObservation(generation: number, phase: string): void {
    const key = `${generation}:${phase}`;
    if (key === this.powerObservationKey) return;
    this.powerObservationKey = key;
    this.powerObservationRevision += 1;
  }

  /** Retry only an IPC read crossed by a newer boundary, at most once.
   * This preserves the user's startup without consuming an obsolete sleep fact. */
  private async readPowerSnapshotForSynchronization(attempts = 2, timeoutMs = 1000,
    retryUnavailable = false): Promise<PowerLifecycleState | null> {
    const deadline = monotonicNowMs() + Math.min(1000, timeoutMs);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const remaining = Math.ceil(deadline - monotonicNowMs());
      if (remaining <= 0) return null;
      const revision = this.powerObservationRevision;
      const snapshot = await this.observeAdmissionRead(() => this.readNativePowerState(remaining).catch(() => null), remaining);
      if (revision === this.powerObservationRevision
          && (!retryUnavailable || (snapshot && snapshot.known !== false) || attempt === attempts - 1)) return snapshot;
    }
    return null;
  }

  /** Adopt native power facts after a missed event. This read-side sync never
   * calls HC, sends `/api/resume`, or grants a write. */
  private synchronizeObservedPowerSnapshot(snapshot: PowerLifecycleState | null): void {
    // Generation zero is an initial awake baseline, never a sleep transaction.
    if (!snapshot || snapshot.known === false || snapshot.notificationPending === true
        || !Number.isSafeInteger(snapshot.generation) || snapshot.generation < this.powerGeneration
        || (snapshot.generation === 0 && snapshot.phase !== 'ready')) return;
    const generation = snapshot.generation;
    this.notePowerObservation(generation,
      snapshot.phase === 'suspending' || snapshot.phase === 'suspended' ? 'sleep'
        : snapshot.resumeReady === true ? 'wake-ready' : snapshot.phase);
    // Native seeds its initial generation from the boot clock. Its numeric
    // value is identity, not evidence that this Host participated in sleep.
    // Establish once from an explicit awake/write-ready read; repeat reads may
    // retain only that same baseline. Any observed power edge retires it.
    const initialAwakeRead = generation > 0 && snapshot.phase === 'ready' && snapshot.resumeReady === false
      && snapshot.physicalWakeObserved !== true
      && snapshot.hardwareWritesAllowed === true && !this.observedPowerTransition
      && (this.powerGeneration === 0 || this.initialAwakePowerGeneration === generation)
      && !this.isSleepWindow();
    if (snapshot.phase !== 'ready' || snapshot.resumeReady === true
        || (generation > this.powerGeneration && !initialAwakeRead)) {
      this.observedPowerTransition = true;
    }
    if (initialAwakeRead) {
      if (this.initialAwakePowerGeneration !== generation)
        fanDiagnosticLog('lifecycle.initial-awake-power-baseline', { generation, hostResumeReceiptCreated: false });
      this.initialAwakePowerGeneration = generation;
    } else {
      this.initialAwakePowerGeneration = null;
    }
    if (generation > this.powerGeneration) {
      this.powerGeneration = generation;
      this.coordinator.observePowerGeneration(generation);
      this.coordinatorSession = null;
      this.controlIntentRevisionValue += 1;
      this.cancelResumeWait('observed-native-power');
      this.invalidateHeartbeatEpoch();
      this.stopHeartbeat();
      this.lease = null;
      setFanDiagnosticPowerGeneration(generation);
      fanDiagnosticLog('lifecycle.power-snapshot-generation-adopted', {
        generation, phase: snapshot.phase, source: 'power.lifecycle-read',
      });
    }
    if (generation !== Math.max(0, Math.floor(this.powerGeneration))) return;

    if (snapshot.phase === 'suspending' || snapshot.phase === 'suspended') {
      // Treat the read snapshot as an observed boundary only. The Host may
      // already have executed its sleep Close; do not issue a second Close.
      this.coordinator.observeNativePower('suspending', generation);
      this.applyPowerBoundaryIntent('suspending', generation);
      this.coordinator.markSuspended();
      if (this.stateValue !== 'disabled' && this.stateValue !== 'stopped') this.setState('suspended');
      fanLifecycleEvidence('lifecycle.power-snapshot-synchronized', {
        generation, phase: snapshot.phase, source: 'power.lifecycle-read',
      });
      return;
    }

    if (snapshot.phase === 'resuming') {
      this.coordinator.observeNativePower('resuming', generation);
      if (this.stateValue !== 'disabled' && this.stateValue !== 'stopped') this.setState('suspended');
      fanLifecycleEvidence('lifecycle.power-snapshot-synchronized', {
        generation, phase: snapshot.phase, resumeReady: snapshot.resumeReady === true,
        source: 'power.lifecycle-read',
      });
      if (snapshot.resumeReady === true) this.coordinator.observeNativePower('resume-ready', generation);
      return;
    }

    if (snapshot.phase === 'ready' && snapshot.resumeReady === true) {
      // A durable native resume fact can outlive the renderer event. This is
      // equivalent to the existing committed Fan wake admission, not a write.
      this.coordinator.observeNativePower('resume-ready', generation);
      fanLifecycleEvidence('lifecycle.power-snapshot-synchronized', {
        generation, phase: snapshot.phase, resumeReady: true,
        source: 'power.lifecycle-read',
      });
    }
  }

  /** Bind lifecycle diagnostics to the native power transaction currently
   * being consumed.  Older WebView events may omit generation; those events
   * must not erase a newer value.  The actual power boundary is delivered
   * separately through observePowerBoundary(); do not synthesize a `resumed`
   * event here merely because a newer generation was observed. */
  setPowerGeneration(generation: number): void {
    if (Number.isFinite(generation) && generation > this.powerGeneration) {
      this.explicitOpenBinding = null;
      this.explicitOpenOrigin = null;
      this.initialAwakePowerGeneration = null;
      this.powerGeneration = generation;
      this.notePowerObservation(generation, 'generation');
      // Advance the coordinator epoch without pretending that the machine has
      // resumed. The native power event that follows owns the phase change.
      this.coordinator.observePowerGeneration(generation);
      this.coordinatorSession = null;
      // G7（执行单 §3.3.1）：新的电源代次/Host 真正取代当前请求——同步失效旧等待与旧重放，
      // 并让**在途**心跳回包失效（§4）。同代的 resume-ready/resumed 不进入这个分支，
      // 因此不会误取消刚建立的本代 waiter/lease。
      this.controlIntentRevisionValue += 1;
      this.cancelResumeWait('new-power-generation');
      this.invalidateHeartbeatEpoch();
      setFanDiagnosticPowerGeneration(generation);
      fanDiagnosticLog('lifecycle.power-generation', { generation });
      this.publishControlDisplay();
    }
  }

  private readonly wakeAdmissionListeners = new Set<(generation: number) => void>();
  private publishedWakeAdmissionGeneration: number | null = null;

  onWakeAdmitted(listener: (generation: number) => void): () => void {
    this.wakeAdmissionListeners.add(listener);
    return () => { this.wakeAdmissionListeners.delete(listener); };
  }

  private publishWakeAdmission(generation: number): void {
    if (!this.coordinator.isWakeReady(generation)) return;
    this.publishedWakeAdmissionGeneration = generation;
    for (const listener of this.wakeAdmissionListeners) {
      try { listener(generation); } catch (error) {
        fanDiagnosticLog('lifecycle.wake-admission-listener-failed', { generation, error: String(error) });
      }
    }
  }

  /** Feed the native power transaction into the single fan-domain gate. */
  observePowerBoundary(event: FanCoordinatorPowerEvent, generation: number): void {
    if (!Number.isSafeInteger(generation) || generation < 0) return;
    if (generation < this.powerGeneration) return;
    if (event === 'suspending' || event === 'resuming'
        || event === 'manual-resume-start' || event === 'shutdown') {
      this.observedPowerTransition = true;
      this.explicitOpenBinding = null;
      this.explicitOpenOrigin = null;
      this.initialAwakePowerGeneration = null;
    }
    if (event === 'resume-ready' || event === 'manual-resume-ready' || event === 'resumed') {
      // A missed sleep/resuming event does not turn a later wake into initial
      // startup. Keep an already completed explicit Open binding intact.
      this.observedPowerTransition = true;
      this.initialAwakePowerGeneration = null;
    }
    try {
      this.coordinator.observeNativePower(event, generation);
      fanDiagnosticLog('coordinator.power-boundary', {
        event,
        generation,
        phase: this.coordinator.currentPhase,
      });
    } catch (error) {
      fanDiagnosticLog('coordinator.power-boundary-rejected', {
        event,
        generation,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    // G7（执行单 §3.3.1）：App 的**真实** suspend/shutdown 通知走这条生产入口
    // （App.vue: setPowerGeneration + observePowerBoundary('suspending')），不是直接调
    // suspend()。取消与心跳失效必须落在这里，否则"真实电源入口"仍能继续入队。
    this.notePowerObservation(generation,
      event === 'suspending' ? 'sleep'
        : event === 'resuming' || event === 'manual-resume-start' ? 'resuming'
          : event === 'resume-ready' || event === 'manual-resume-ready'
            || (event === 'resumed' && this.coordinator.isWakeReady(generation)) ? 'wake-ready' : event);
    this.applyPowerBoundaryIntent(event, generation);
  }

  /**
   * G7（执行单 §3.3.1）：只有**真正取代当前请求**的 suspend/shutdown 才同步失效旧请求。
   * 同一 epoch 的重复通知幂等；同代 resume-ready/resumed 只推进该周期，不取消仍有效的
   * 本代 waiter，也不撤销刚建立的本代 lease/心跳。
   */
  private applyPowerBoundaryIntent(event: FanCoordinatorPowerEvent, generation: number): void {
    if (event === 'resuming' || event === 'manual-resume-start') {
      // Native wake-time Close catchup retires the old lease but preserves
      // the current intent/deadline until real native write readiness returns.
      // FAN-927 §4.1：真正进入 resuming 说明睡眠已经发生 ⇒ 睡眠前的本地 lease 必已失效
      // （Host 的 15 s leaseTimer 已把它交回 OEM）。在**任何**唤醒 acquire 之前同步丢弃，
      // 保证"睡眠后 0 次旧 token 探测、1 次新申请"；'resumed'/'resume-ready' 不清刚拿到的新 lease。
      if (this.lease) {
        fanLifecycleEvidence('lifecycle.lease-dropped-on-resume', {
          generation,
          state: this.stateValue,
        });
      }
      this.invalidateHeartbeatEpoch();
      this.stopHeartbeat();
      this.lease = null;
      this.publishControlDisplay();
      return;
    }
    if (event !== 'suspending' && event !== 'shutdown') return;
    if (this.supersededPowerGeneration === generation) return;
    this.supersededPowerGeneration = generation;
    this.controlIntentRevisionValue += 1;
    this.cancelResumeWait(event);
    // §4：生产 suspending 边界立即停未来心跳 tick，并使旧心跳 epoch 失效。
    this.invalidateHeartbeatEpoch();
    this.stopHeartbeat();
    // FAN-927 §4.1：真正进入 suspending 就是"本地旧 lease 已不可能有效"的权威边界。
    // 同步丢弃本代旧 token（不做 release/restore、不清控制意图、不动 desiredCurve）；
    // G8 的迟到回包保护仍由 heartbeatEpoch 失效承担。唤醒后 resume 一次 fresh acquire。
    this.lease = null;
    // A native Close owns the hardware operation. Mirror only its sleep
    // boundary locally, as suspend() already does, so page observation and
    // automatic resume cannot each replay an apparently still-active curve.
    this.resumeCurve = this.desiredCurve ? cloneFanNodes(this.desiredCurve) : null;
    this.activeCurve = null;
    if (!this.isDisabledState() && this.state !== 'stopped') this.setState('suspended');
    fanLifecycleEvidence('lifecycle.power-boundary-supersede', {
      event,
      generation,
      intentRevision: this.controlIntentRevisionValue,
      state: this.stateValue,
    });
  }

  get coordinatorSnapshot() {
    return this.coordinator.snapshot();
  }

  private beginCoordinatorSession(): void {
    const generation = Math.max(0, Math.floor(this.powerGeneration));
    const session = `fan-host-${this.sessionGeneration}-${generation}`;
    this.coordinator.beginFanHostSession(session, generation);
    this.coordinatorSession = session;
    // FAN-933：会话一旦在本代建立，就把「已准入代次」钉到当前代次；代次再前进
    // （真实睡眠→唤醒）即判定为上一电源周期的陈旧会话，必须 rearm。
    this.admittedPowerGeneration = generation;
    fanDiagnosticLog('coordinator.fan-session-begin', {
      session,
      generation,
      phase: this.coordinator.currentPhase,
    });
  }

  /**
   * A handshake proves only that the resident Host is reachable. HC readiness
   * is established later by either a healthy remote snapshot (the Host-owned
   * F5 rebuild) or this frontend's completed Open/OpenEvents/lease sequence.
   */
  private admitCoordinatorHcReady(): void {
    const session = this.coordinatorSession;
    if (!session) throw new Error('FAN_COORDINATOR_SESSION_REQUIRED');
    const generation = Math.max(0, Math.floor(this.powerGeneration));
    if (this.coordinator.currentPhase !== 'ready') {
      this.coordinator.admitHcReady(session, generation);
    }
    fanDiagnosticLog('coordinator.fan-session-ready', {
      session,
      generation,
      phase: this.coordinator.currentPhase,
    });
  }

  private admitCoordinatorWrite(action: string): void {
    const session = this.coordinatorSession;
    if (!session) throw new Error('FAN_COORDINATOR_SESSION_REQUIRED');
    const requestId = `fan-write-${this.sessionGeneration}-${++this.coordinatorRequestSequence}`;
    const admission = this.coordinator.admitFanWrite(requestId, session, Math.max(0, Math.floor(this.powerGeneration)));
    if (!admission.accepted) {
      fanDiagnosticLog('coordinator.write-rejected', { action, requestId, reason: admission.reason });
      throw new Error(`FAN_COORDINATOR_WRITE_REJECTED:${admission.reason ?? 'unknown'}`);
    }
    fanDiagnosticLog('coordinator.write-admitted', { action, requestId, session });
  }

  private ensureCoordinatorSession(): void {
    if (!this.coordinatorSession) this.beginCoordinatorSession();
  }

  private revokeCoordinatorWrites(reason: FanCoordinatorPowerEvent | 'disable'): void {
    if (reason === 'disable') {
      this.coordinator.releaseFanControl();
    } else {
      this.coordinator.observeNativePower(reason, Math.max(0, Math.floor(this.powerGeneration)));
    }
    fanDiagnosticLog('coordinator.write-revoked', {
      reason,
      phase: this.coordinator.currentPhase,
      generation: this.powerGeneration,
    });
  }

  /** Read host telemetry without changing ownership or hardware state. */
  getState(): Promise<FanState>;
  getState(options: { discardSuperseded: true; diagnosticSource?: 'page-telemetry' }): Promise<FanState | null>;
  async getState(options?: { discardSuperseded: true; diagnosticSource?: 'page-telemetry' }): Promise<FanState | null> {
    // A slow page GET must not hold up an explicit apply/OFF, lease renewal or
    // the only HC Close owner. The Host already serves read-only published
    // snapshots; hardware mutations still use the original serialized queue.
    // Drain earlier work without inserting this read into its tail. Native
    // receipt observation must not see a pre-enable GET interleaved inside the
    // already admitted control request. Later controls never await this GET.
    const read = ++this.stateReadSequence;
    const requestedRevision = this.controlIntentRevisionValue, requestedGeneration = this.powerGeneration;
    const requestedEpoch = this.heartbeatEpoch;
    const requestedPower = getSharedPowerLifecycle();
    const sharedSuspendCurrent = () => {
      const power = getSharedPowerLifecycle();
      return power?.scopeReadbackPending !== true && (requestedPower?.suspendSerial === undefined
        || (power?.generation === requestedPower.generation && power.suspendSerial === requestedPower.suspendSerial));
    };
    let preceding: Promise<unknown>;
    do {
      preceding = this.operation;
      await preceding;
      // A page observation retired while waiting must not become a fresh GET.
      // Mandatory confirmations still drain prior controls and report their result.
      if (options?.discardSuperseded === true && (read !== this.stateReadSequence
          || requestedRevision !== this.controlIntentRevisionValue || requestedGeneration !== this.powerGeneration
          || requestedEpoch !== this.heartbeatEpoch || !sharedSuspendCurrent())) return null;
    } while (preceding !== this.operation);
    const observation = this.stateObservationRevision;
    const revision = this.controlIntentRevisionValue, generation = this.powerGeneration, session = this.sessionGeneration;
    const hostPid = this.process?.pid ?? 0;
    const hostProcess = this.process, readEpoch = this.heartbeatEpoch;
    // A coalesced public Ready can advance the suspend serial while the Fan
    // generation and session remain unchanged. The old GET cannot publish.
    const observationCurrent = (observed: number, epoch: number) => sharedSuspendCurrent() &&
      this.isStateObservationCurrent(read, observed, revision, generation, session, hostPid, hostProcess, epoch);
    let remote: FanState;
    try {
      remote = options?.diagnosticSource === 'page-telemetry'
        ? await this.adapter.getState(undefined, 'page-telemetry') : await this.adapter.getState();
    } catch (error) {
      // A retired page observation cannot start another recovery after a newer
      // control/observation committed. Current and mandatory errors still report.
      const current = observationCurrent(observation, readEpoch);
      if (options?.discardSuperseded === true && !current) return null;
      if (current && isTerminalFanControlRefusal(error)) {
        const refusalEpoch = this.parkTerminalControlRefusal(revision, generation, hostProcess, readEpoch, error);
        // The refusal retires its own heartbeat epoch; a display subscriber may
        // then hand ownership to another page, manual intent or power generation.
        if (options?.discardSuperseded === true && refusalEpoch !== undefined && !observationCurrent(observation, refusalEpoch)) return null;
      }
      // A completed current curve can outlive its missing status reply. Reuse
      // the single bounded owner for read-only reconciliation, never resubmit
      // control because a GET failed or reported a pre-write refusal.
      const receipt = this.activeCurveReceipt;
      if (current && receipt?.writeEvidenceQualified && receipt.curve === this.activeCurve
          && receipt.revision === revision && receipt.generation === generation
          && receipt.session === session && receipt.process === hostProcess
          && receipt.leaseId === this.lease?.leaseId && receipt.leaseGeneration === this.lease?.generation) {
        this.retainControlForSelfHeal(this.admissionContext('state-read-self-heal', revision), receipt.curve, error, true);
      }
      throw error;
    }
    const current = observationCurrent(observation, readEpoch);
    if (current) {
      this.observeControlDisplay(remote);
      // This publication advances the observation once before calling subscribers.
      // A subscriber may retire this page read before its packet is returned.
      if (options?.discardSuperseded === true && !observationCurrent(observation + 1, readEpoch)) return null;
    }
    // Page observations silently retire stale reads; mandatory post-write
    // callers retain their original snapshot-return contract and own intent checks.
    return current || options?.discardSuperseded !== true ? remote : null;
  }

  private isStateObservationCurrent(
    read: number, observation: number, revision: number, generation: number, session: number, hostPid: number,
    hostProcess: FanHostProcess | null, epoch: number,
  ): boolean {
    return read === this.stateReadSequence && observation === this.stateObservationRevision
      && revision === this.controlIntentRevisionValue && generation === this.powerGeneration
      && session === this.sessionGeneration && hostPid === (this.process?.pid ?? 0)
      && hostProcess === this.process && epoch === this.heartbeatEpoch;
  }

  /** Update the native-resolved sidecar directory before the first start. */
  setConfig(config: FanHostConfig): void {
    if (this.state !== 'stopped' && this.state !== 'disabled') return;
    this.config = config;
  }

  setSavedIdentity(identity: Record<string, unknown> | null): void {
    this.savedIdentity = identity;
  }

  setDeviceIdentitySink(sink: ((identity: Record<string, unknown>) => void) | undefined): void {
    this.onDeviceIdentity = sink;
  }

  /**
   * Arm the resident resume/guard curve without writing hardware. Used when
   * WebView recreation adopts a Suspended Host that was already controlling.
   */
  rememberDesiredCurve(nodes: readonly FanNode[]): void {
    if (!Array.isArray(nodes) || nodes.length === 0) return;
    // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
    // 仅记住曲线会话句柄，不再 arm fan-guard 保活循环。
    this.desiredCurve = cloneFanNodes(nodes);
  }

  private setState(next: FanHostLifecycleState): void {
    this.stateObservationRevision += 1;
    this.stateValue = next;
    // UX-1：启动阶段只在 starting/handshaking 期间有意义；一旦进入其它状态就清空，
    // 避免界面把过期阶段当成当前进度。
    if (next !== 'starting' && next !== 'handshaking') this.startStageValue = null;
    fanDiagnosticLogLazy('lifecycle.state', this.stateDiagnosticDetails);
    try { this.onState?.(next); }
    catch (error) { fanDiagnosticLog('lifecycle.state-observer-failed', { error: describeUnknownError(error) }); }
    this.publishControlDisplay();
  }

  private advanceSessionGeneration(): number {
    this.finishHeartbeatFailure('scope-changed');
    this.explicitOpenBinding = null;
    this.explicitOpenOrigin = null;
    this.coldOpenAdmission = null;
    this.sessionGeneration += 1;
    return this.sessionGeneration;
  }

  /**
   * The real Host may close its HC device session while handling a failed
   * Open/OpenEvents/Enable call. Keep the frontend's admission flags aligned
   * with that authoritative snapshot; otherwise a retry can skip Open or
   * OpenEvents and hit HOST_EVENTS_NOT_OPEN forever.
   */
  private syncRemoteSessionState(remote: FanState | undefined, generationEvidence?: FanSnapshotGenerationEvidence): void {
    if (!remote) return;
    const evidence = generationEvidence ?? this.snapshotGenerationEvidence(remote);
    if (evidence.freshness === 'stale' || evidence.freshness === 'future' || evidence.freshness === 'invalid') {
      fanDiagnosticLog('lifecycle.session-snapshot-untrusted-ignored', { freshness: evidence.freshness, remoteGeneration: evidence.generation, generation: this.powerGeneration });
      return;
    }
    if (remote.sourceFanMode === true && remote.sourceFanOwnerEntered === true) {
      const sourceGeneration = remote.sourceFanGeneration;
      if (!Number.isSafeInteger(sourceGeneration) || Number(sourceGeneration) <= 0
          || (this.sourceSessionGeneration !== undefined && Number(sourceGeneration) < this.sourceSessionGeneration)) return;
      this.sourceSessionGeneration = Number(sourceGeneration);
    }
    const attempt = remote.powerOperationAttempt;
    this.observedHostPowerReceipt = evidence.freshness === 'current' && typeof attempt === 'number' && Number.isSafeInteger(attempt) && attempt >= 0
      ? { generation: this.powerGeneration, attempt, session: this.sessionGeneration,
          process: this.process, epoch: this.heartbeatEpoch } : null;
    if (remote.state === 'Stopped' || remote.state === 'Suspended') {
      this.opened = false;
      this.eventsOpened = false;
    }
    if (typeof remote.openCalled === 'boolean') this.opened = remote.openCalled;
    if (typeof remote.openEventsCalled === 'boolean') this.eventsOpened = remote.openEventsCalled;
    if (!this.opened || !this.eventsOpened) this.explicitOpenBinding = null;
    this.adoptAuthoritativeLeaseState(remote, evidence);
    this.observeControlDisplay(remote, evidence);
  }

  private observeControlDisplay(remote: FanState, generationEvidence?: FanSnapshotGenerationEvidence): void {
    this.stateObservationRevision += 1;
    if (!this.onControlDisplay) return;
    const evidence = generationEvidence ?? this.snapshotGenerationEvidence(remote);
    const freshness = evidence.freshness;
    if (freshness === 'stale' || freshness === 'future' || freshness === 'invalid') return;
    this.controlDisplayRemote = remote;
    this.publishControlDisplay(evidence);
  }

  // Optimization eligibility only: incomplete evidence still uses normal writes.
  // Compatibility callbacks prove their documented software scope, not physical RPM.
  private hasReplayReuseWriteEvidence(value: unknown): boolean {
    return value === 'transported' || value === 'compat-route-callback-returned-no-scope';
  }

  private rememberActiveCurveReceipt(applied: FanState): void {
    this.activeCurveReceipt = this.activeCurve && this.lease ? {
      curve: this.activeCurve, leaseId: this.lease.leaseId, leaseGeneration: this.lease.generation,
      generation: this.powerGeneration, session: this.sessionGeneration, process: this.process,
      revision: this.controlIntentRevisionValue,
      writeEvidenceQualified: this.hasReplayReuseWriteEvidence(applied.lastControlWriteEvidence),
    } : null;
  }

  private publishControlDisplay(generationEvidence?: FanSnapshotGenerationEvidence): void {
    if (!this.onControlDisplay) return;
    const remote = this.controlDisplayRemote;
    const active = this.stateValue === 'ready' && this.desiredCurve !== null &&
      remote !== undefined && this.remoteFanControlHealthy(remote, generationEvidence);
    const curve = active ? (this.activeCurve ?? this.desiredCurve ?? []) : [];
    if (!this.controlDisplayRetryPending && active === this.controlDisplayActive && curve.length === this.controlDisplayCurve.length &&
        curve.every((node, i) => node.tempC === this.controlDisplayCurve[i].tempC &&
          node.dutyPercent === this.controlDisplayCurve[i].dutyPercent)) return;
    this.controlDisplayActive = active;
    this.controlDisplayCurve = cloneFanNodes(curve);
    const delivery = this.controlDisplayCurve;
    // Reserve the value before calling subscribers so same-value reentry stays quiet.
    // A failed projection retries only on another existing publication opportunity.
    this.controlDisplayRetryPending = false;
    try { this.onControlDisplay(active, delivery); }
    catch (error) {
      // A nested power/state callback may already have delivered a newer value.
      if (this.controlDisplayCurve === delivery) this.controlDisplayRetryPending = true;
      fanDiagnosticLog('lifecycle.control-display-failed', { error: describeUnknownError(error) });
    }
  }

  /**
   * R2（FAN-926R 裁决 §4.3）：远端权威快照与本地 lease token 的**单向**对账。
   *
   * - 快照明确给出 lease ⇒ 采纳（既有行为）；
   * - 快照**明确"无 lease"**且属于当前代次 ⇒ 本地 token 已不可能有效，清空并停心跳；
   * - **陈旧**（`resumePhaseGeneration` 落后于本地 power generation）快照不算权威 ⇒
   *   既不清旧 token，也不把新 token 抹掉（§4.3 明令）。
   *
   * 说明"另一实例"的边界：本方法只消费**本生命周期的 adapter**（同一 baseUrl/端口 + 本方
   * 会话令牌）返回的快照；别的实例/未绑定的请求在传输层就会被 401/403 拒绝并走错误路径，
   * 不会以"权威空 lease"的形式进入这里。
   */
  private adoptAuthoritativeLeaseState(remote: FanState, generationEvidence?: FanSnapshotGenerationEvidence): void {
    const evidence = generationEvidence ?? this.snapshotGenerationEvidence(remote);
    const authoritativeGeneration = evidence.generation;
    if (evidence.freshness === 'stale' || evidence.freshness === 'future' || evidence.freshness === 'invalid') {
      fanDiagnosticLog('lifecycle.lease-snapshot-stale-ignored', {
        remoteGeneration: authoritativeGeneration,
        generation: this.powerGeneration,
      });
      return;
    }
    const remoteLease = remote.lease;
    if (remoteLease && typeof remoteLease.leaseId === 'string' && remoteLease.leaseId.length > 0) {
      if (remoteLease.leaseId !== this.lease?.leaseId || remoteLease.generation !== this.lease?.generation)
        this.finishHeartbeatFailure('scope-changed');
      this.lease = { ...remoteLease };
      return;
    }
    if (!this.lease) return;
    // §4.3 只认**明确**证据：快照必须真的携带 `lease: null` 字段（宿主的 lease 遥测在场），
    // 才允许据此判定"当前无 lease"。完全不携带该字段的快照是"没有这项遥测"，不是证据——
    // 用它清 token 会把新凭据误删（旧版/受控夹具/裁剪过的响应都会命中）。
    if (!Object.prototype.hasOwnProperty.call(remote, 'lease')) return;
    if (remote.leaseGeneration !== null && remote.leaseGeneration !== undefined) return;
    fanDiagnosticLog('lifecycle.lease-token-cleared-by-authoritative-snapshot', {
      generation: this.powerGeneration,
      remoteState: remote.state,
    });
    this.lease = null;
    this.stopHeartbeat();
  }

  /**
   * 920 F-3：失败路径专用回灌。Host 在 Open/OpenEvents/Enable 失败时会走
   * RecoverAfterHardwareFailure → RestoreHardware(close: true)，其
   * CloseHcSessionForLifecycle 会清掉 OpenCalled/OpenEventsCalled
   * （Program.cs L7994-7995）。前端若不同步这两个标志，重试就会跳过
   * Open/OpenEvents 直接写一个已关闭的会话——Host 侧以
   * HOST_EVENTS_NOT_OPEN 拒绝（Program.cs L6202-6203），"自动恢复"不成立。
   * 成功路径各自已有 syncRemoteSessionState，故这里只覆盖失败路径。
   */
  private async resyncSessionFromHost(intentRevision: number, generation: number,
    hostProcess: FanHostProcess | null, epoch: number, mutationFailure?: unknown): Promise<FanState | undefined> {
    // A failed request can outlive OFF, a new curve or a power edge. Its
    // readback cannot become a snapshot owned by that later request.
    if (intentRevision !== this.controlIntentRevisionValue || generation !== this.powerGeneration
        || hostProcess !== this.process || epoch !== this.heartbeatEpoch || !this.enabled) return;
    // A declared session fault cannot renew the previous lease.
    if (this.lease && isDeclaredFanSessionFault(mutationFailure)) {
      this.retireFaultedHeartbeat();
      epoch = this.heartbeatEpoch;
    }
    const session = this.sessionGeneration, lease = this.lease;
    let remote: FanState | null = null;
    // Preserve the normal 5s HTTP + 1s IPC budget, but retire obsolete reads.
    try { remote = await this.observeAdmissionRead(() => this.adapter.getState(undefined, 'session-resync'), 6000); }
    catch (error) {
      if (isTerminalFanControlRefusal(error)) {
        if (session === this.sessionGeneration)
          this.parkTerminalControlRefusal(intentRevision, generation, hostProcess, epoch, error);
        throw error;
      }
    }
    if (remote && intentRevision === this.controlIntentRevisionValue && generation === this.powerGeneration
        && hostProcess === this.process && epoch === this.heartbeatEpoch
        && session === this.sessionGeneration && lease === this.lease && this.enabled) {
      // A server error alone is inconclusive. The same authenticated Host
      // can explicitly report a fault with no lease and no power receipt.
      // Stop maintenance only; this cannot prove cleanup or authorize replay.
      if (this.lease && (remote.state === 'FaultLocked' || remote.state === 'ListenerFaultLocked')
          && remote.controlAccepting === false && remote.hardwareWritesEnabled === false
          && remote.lease === null && remote.leaseGeneration === null && isNoPowerOperationReceipt(remote))
        this.retireFaultedHeartbeat();
      const origin = this.explicitOpenOrigin;
      // A failed original Open sets a cleanup placeholder before its RPC. Only
      // this exact unacknowledged attempt plus proven source retirement may
      // withdraw it; a zero power receipt never grants current write authority.
      if (origin && !origin.acknowledged && origin.sessionGeneration === session
          && origin.powerGeneration === generation && origin.processId > 0
          && origin.processId === hostProcess?.pid && isNoPowerOperationReceipt(remote)
          && remote.state === 'AwaitingControl' && remote.lease === null
          && hasSafeSourceFanRelease(remote, this.sourceSessionGeneration)) {
        this.opened = false;
        this.eventsOpened = false;
        this.explicitOpenBinding = null;
        this.explicitOpenOrigin = null;
        this.coldOpenAdmission = null;
      }
      this.syncRemoteSessionState(remote);
      return remote;
    }
  }

  /**
   * G7（FAN-926R 执行单 §3.2）：**等待资格**里的"本地可信且未取消的本代唤醒依据"。
   *
   * 只有本代 native 唤醒边沿在场（`resuming` / `resume-ready`），才允许在同一个 Host
   * 尚报 Suspended/旧代未接受时只读等待；无依据的真睡眠、任意 Suspended 都不得借此
   * 放行恢复写（"获得等待资格"也**不等于**获得写权）。
   */
  private hasWakeContext(generation = Math.max(0, Math.floor(this.powerGeneration))): boolean {
    if (this.coordinator.currentPhase === 'resuming') return true;
    return this.coordinator.isWakeReady(generation);
  }

  /** G7（§3.2）：把一次控制请求绑定到本地电源代次/意图版本/Host 实例的**有限**上下文。 */
  private admissionContext(action: string, intentRevision: number, generation = Math.max(0, Math.floor(this.powerGeneration))): FanAdmissionContext {
    return { action, intentRevision, generation, hostPid: this.process?.pid ?? 0, hostProcess: this.process };
  }

  /** Transfer only a latest manual request whose exact predecessor already exited. */
  private adoptConfirmedExitForManualControl(context: FanAdmissionContext, successor: FanHostProcess | null): boolean {
    if (!this.enabled || this.isDisabledState()
        || (context.action !== 'apply' && context.action !== 'apply-preset')
        || context.intentRevision !== this.controlIntentRevisionValue
        || context.generation !== Math.max(0, Math.floor(this.powerGeneration))) return false;
    const predecessor = context.hostProcess;
    if (!predecessor || predecessor !== this.lastExitedProcess || context.hostPid !== predecessor.pid
        || successor !== this.process || (successor === null && this.stateValue !== 'stopped')) return false;
    context.hostProcess = successor;
    context.hostPid = successor?.pid ?? 0;
    return true;
  }

  /** G7（§3.3.2）：任务身份 = 意图版本 + 电源代次 + Host 实例。 */
  private isAdmissionContextCurrent(context: FanAdmissionContext): boolean {
    return context.intentRevision === this.controlIntentRevisionValue
      && context.generation === Math.max(0, Math.floor(this.powerGeneration))
      && context.hostPid === (this.process?.pid ?? 0);
  }

  /**
   * §3.3.2：每次 await 返回后 / 采纳远端状态前 / 队列真正执行前都必须复核任务身份；
   * 旧回包不得清新 lease、覆盖新 phase 或输出新周期成功。
   */
  private assertAdmissionContextCurrent(context: FanAdmissionContext, stage: string): void {
    if (this.isAdmissionContextCurrent(context)) return;
    fanDiagnosticLog('lifecycle.control-intent-superseded', {
      action: context.action,
      stage,
      intentRevision: context.intentRevision,
      currentIntentRevision: this.controlIntentRevisionValue,
      generation: context.generation,
      currentGeneration: this.powerGeneration,
      state: this.state,
    });
    throw new Error(`FAN_CONTROL_INTENT_SUPERSEDED:${context.action}`);
  }

  /**
   * R2（FAN-926R 裁决 §4.1–§4.3）+ G7（执行单 §3.2/§3.3）：**入队前**的恢复期准入。
   *
   * 为什么必须在入队前：串行队列是渲染侧唯一的生命周期互斥。若把 15 s 等待放进队列，
   * disable/close/新睡眠/新曲线都只能排在它后面（§4.3 明令"不能等待旧 waiter 占队 15 s
   * 后才取消它"）。因此等待在队列之外，取消是**同步**的（`cancelResumeWait`）。
   *
   * **返回 `null` 表示同步判定"不需要等待"**：此时调用方**不得**再 `await`，否则会给
   * `apply()` 与紧随其后的 `suspend()` 之间插入一次微任务让位，破坏"同轮入队的先后顺序"
   * （既有串行语义：先入队者先执行）。只有真的需要探测/等待时才返回 promise。
   */
  private resumeAdmissionWait(action: string, context: FanAdmissionContext): Promise<void> | null {
    if (!this.enabled || this.isDisabledState()) return null;
    // A second start() can restore the local resuming mirror after the first
    // cold Host check. Carry ONLY that exact Host/session's Open admission,
    // and recheck native power before even the first device Open.
    if (context.requireHcOpen !== true && this.coldOpenAdmissionMatches(context.generation)) {
      return this.runColdOpenAdmission(context);
    }
    // 廉价先决条件：不在睡眠/恢复窗就完全不必探测（普通 apply 零额外请求）。
    // §3.2：本规则只约束**唤醒恢复入口**；正常醒着的显式首次开启仍走既有握手/授权合同。
    if (!this.isSleepWindow()) return null;
    return this.runResumeAdmissionWait(action, context).then(() => undefined);
  }

  private coldOpenAdmissionMatches(generation: number): boolean {
    const binding = this.coldOpenAdmission;
    return binding !== null && binding.powerGeneration === generation
      && binding.powerGeneration === this.powerGeneration
      && binding.sessionGeneration === this.sessionGeneration
      && binding.processId > 0 && binding.processId === this.process?.pid;
  }

  private async runColdOpenAdmission(context: FanAdmissionContext): Promise<void> {
    const probe = await this.readCurrentRecoveryState(context, RESUME_WAIT_MIN_PROBE_TIMEOUT_MS);
    const ownership = this.recoveryReadOwnership(context, probe);
    if (ownership === 'superseded') throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:cold-open-state-probe');
    if (ownership === 'wake-changed') throw new FanApiError('POWER_RESUMING: 冷启动状态读取跨越唤醒，等待当前会话', 409, 'POWER_RESUMING');
    if (probe.failure) throw probe.failure;
    const remote = probe.remote;
    this.assertAdmissionContextCurrent(context, 'cold-open-state-probe');
    if (!remote) this.rejectResumeAdmission(context.action, 'probe-unavailable', 'cold-open-state-unavailable', context);
    if (!this.coldOpenAdmissionMatches(context.generation) || !isColdUnopenedFanHost(remote)) {
      this.coldOpenAdmission = null;
      // A warm/closed/dirty or transitioning Host uses the original receipt
      // rules. A cold exception can never bypass its lifecycle obligations.
      return this.runResumeAdmissionWait(context.action, context).then(() => undefined);
    }
    const native = await this.readPowerSnapshotForSynchronization();
    this.assertAdmissionContextCurrent(context, 'cold-open-native-probe');
    if (native?.generation !== context.generation || native.phase !== 'ready'
        || native.hardwareWritesAllowed !== true || !this.coordinator.isWakeReady(context.generation)
        || !this.coldOpenAdmissionMatches(context.generation)) {
      this.coldOpenAdmission = null;
      if (native) this.synchronizeObservedPowerSnapshot(native);
      this.assertAdmissionContextCurrent(context, 'cold-open-native-invalidated');
      this.rejectResumeAdmission(context.action, 'superseded', 'cold-open-native-not-ready', context);
    }
    fanLifecycleEvidence('lifecycle.resume-admission-accepting', {
      action: context.action, generation: context.generation,
      intentRevision: context.intentRevision, scope: 'same-cold-host-original-hc-open-only',
      hcOpenRequired: true, hostResumeReceiptCreated: false, controlWriteGranted: false,
    });
    // applyMutation still executes actual Open/OpenEvents/acquire first.
    // advanceSessionGeneration invalidates this binding as soon as Open enters.
  }

  private checkEndedRearm(context: FanAdmissionContext, remote: FanState): void {
    if (context.manualRecovery || (context.action !== 'resume' && context.action !== 'rearm-after-wake')) return;
    const heal = this.recoveryIntent?.selfHeal;
    const ended = heal?.context.endedRearmAttempt;
    if (!heal?.observeOnly || ended === undefined || heal.context.generation !== context.generation ||
        heal.session !== this.sessionGeneration || heal.context.hostProcess !== this.process ||
        heal.context.intentRevision !== context.intentRevision) return;
    // A repeated wake cannot revive an ended attempt. A newer worker may
    // finish during the existing bounded wait; check every read, including replay.
    const attempt = remote.powerOperationAttempt;
    if (remote.powerOperationGeneration === context.generation && remote.resumePhaseGeneration === context.generation &&
        typeof attempt === 'number' && Number.isSafeInteger(attempt) && attempt > ended &&
        (remote.powerOperationStatus === 'completed' ||
          (remote.state === 'Resuming' && remote.resumePhase === 'Resuming' && remote.controlAccepting === false &&
            (remote.powerOperationStatus === 'pending' || remote.powerOperationStatus === 'executing')))) return;
    if (unsupportedFanControlError(remote)) return;
    throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:ended-rearm-attempt');
  }

  /**
   * G7（§3.2）：准入结果**穷尽**处理——只有 `accepting` 才进入后续控制；`waiting` 进入
   * 共用等待；`superseded`/`terminal` 与探测失败/null 都**终止本请求且不写**（后两者过去
   * 直接 return，调用方随后继续入队，这正是唤醒边沿写入的病灶）。
   */
  private async readCurrentRecoveryState(context: FanAdmissionContext, timeoutMs: number,
    project?: (remote: FanState) => void): Promise<{
    remote: FanState | null; failure: unknown; probes: number; wakeChanged: boolean; hostProcess: FanHostProcess | null; session: number; epoch: number;
  }> {
    const deadlineAt = Math.min(context.deadlineAt ?? Infinity, monotonicNowMs() + timeoutMs);
    // Preserve HTTP's 250ms minimum and 1000ms IPC delivery allowance, but
    // bound/cancel the local observer independently of a missing reply.
    const observationDeadlineAt = Math.min(context.deadlineAt ?? Infinity,
      monotonicNowMs() + Math.max(250, timeoutMs) + 1000);
    let probes = 0;
    // A same-generation wake retires its read, not the user's current intent.
    // Refresh at most once within this probe's original budget, never spin.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      this.assertAdmissionContextCurrent(context, 'recovery-read-entry');
      if (context.hostProcess !== undefined && context.hostProcess !== this.process)
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:recovery-read-process');
      const remaining = deadlineAt - monotonicNowMs();
      if (attempt > 0 && remaining <= 0) break;
      const process = this.process, session = this.sessionGeneration, epoch = this.heartbeatEpoch;
      let remote: FanState | null = null, failure: unknown = null;
      const budget = Math.max(1, Math.floor(Math.min(timeoutMs, remaining)));
      try {
        const current = () => this.isAdmissionContextCurrent(context) && process === this.process
          && session === this.sessionGeneration && epoch === this.heartbeatEpoch;
        if (this.hasActiveControlIntent() && !await this.bindResidentSessionCredential(current, observationDeadlineAt)) {
          if (current()) throw new FanApiError('FAN_SESSION_CREDENTIAL_UNAVAILABLE', 401, 'API_SESSION_REQUIRED');
        } else if (current() && monotonicNowMs() < observationDeadlineAt) {
          remote = await this.observeAdmissionRead(() => this.adapter.getState(
            Math.max(1, Math.min(budget, Math.floor(deadlineAt - monotonicNowMs()))), 'recovery-admission'),
            Math.max(1, Math.min(observationDeadlineAt - monotonicNowMs(), Math.max(250, budget) + 1000)));
        }
      }
      catch (error) { failure = error; }
      probes += 1;
      this.assertAdmissionContextCurrent(context, 'recovery-read-return');
      if (process !== this.process || session !== this.sessionGeneration)
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:recovery-read');
      if (epoch === this.heartbeatEpoch) {
        if (remote) this.checkEndedRearm(context, remote);
        if (remote && project) {
          project(remote);
          this.assertAdmissionContextCurrent(context, 'recovery-read-projection');
          if (process !== this.process || session !== this.sessionGeneration)
            throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:recovery-read-projection');
          // A subscriber may advance a same-generation wake. Refresh only the
          // read, within this same two-attempt/deadline budget, not the intent.
          if (epoch !== this.heartbeatEpoch) continue;
        }
        return { remote, failure, probes, wakeChanged: false, hostProcess: process, session, epoch };
      }
    }
    return { remote: null, probes, wakeChanged: true, hostProcess: this.process, session: this.sessionGeneration, epoch: this.heartbeatEpoch,
      failure: new FanApiError('POWER_RESUMING: 风扇恢复读回跨越唤醒边界，保留意图等待当前会话', 409, 'POWER_RESUMING') };
  }

  /** Also fence the microtask gap after the read/projection helper returns. */
  private recoveryReadOwnership(context: FanAdmissionContext, read: { hostProcess: FanHostProcess | null; session: number; epoch: number }): 'current' | 'wake-changed' | 'superseded' {
    if (!this.isAdmissionContextCurrent(context) || read.hostProcess !== this.process || read.session !== this.sessionGeneration) return 'superseded';
    return read.epoch === this.heartbeatEpoch ? 'current' : 'wake-changed';
  }

  private rearmReadRefusal(context: FanAdmissionContext, failure: unknown): FanApiError | undefined {
    // Preserve an automatic owner's definitive refusal across both wait exits.
    return context.action === 'rearm-after-wake' && !context.manualRecovery
      && failure instanceof FanApiError && isTerminalFanControlRefusal(failure) ? failure : undefined;
  }

  private supersededRearmFailure(context: FanAdmissionContext, remote: FanState): FanSupersededRearm | undefined {
    const attempt = supersededPublicFanResumeAttempt(remote, context.generation);
    if (context.action !== 'rearm-after-wake' || context.manualRecovery || !context.hostProcess
        || context.hostProcess !== this.process || remote.resumeAwaitingPublicGrant === true
        || attempt === undefined
        || remote.openCalled !== true || remote.openEventsCalled !== false || remote.hardwareWritesEnabled !== false
        || this.snapshotGenerationEvidence(remote).freshness !== 'current') return;
    // Both callers have checked the exact read owner. Never borrow the last
    // projected receipt: another observation may have already replaced it.
    return new FanSupersededRearm({ generation: context.generation, attempt,
      process: context.hostProcess, session: this.sessionGeneration, epoch: this.heartbeatEpoch }, context.intentRevision);
  }

  private currentSupersededRearm(error: FanSupersededRearm): boolean {
    const r = error.receipt;
    return r.process === this.process && r.session === this.sessionGeneration && r.epoch === this.heartbeatEpoch
      && r.generation === this.powerGeneration && error.intentRevision === this.controlIntentRevisionValue;
  }

  private async runResumeAdmissionWait(action: string, context: FanAdmissionContext): Promise<FanState | undefined> {
    // §3.3.4：截止从**第一次准入探测**起算；探测/协调等待/队列内重入共用同一绝对截止。
    const deadlineAt = context.deadlineAt ?? (context.deadlineAt = monotonicNowMs() + this.resumeWaitDeadlineMs);
    const remaining = deadlineAt - monotonicNowMs();
    const probeTimeout = remaining > 0
      ? Math.max(1, Math.floor(Math.min(RESUME_WAIT_MIN_PROBE_TIMEOUT_MS, remaining)))
      : 1;
    let manualUnboundRestart = false;
    const probe = await this.readCurrentRecoveryState(context, probeTimeout, remote => {
      manualUnboundRestart = (action === 'apply' || action === 'apply-preset') && this.manualUnboundHcSessionNeedsRestart(remote);
      if (!unsupportedFanControlError(remote) && !manualUnboundRestart) this.syncRemoteSessionState(remote);
    });
    const remote = probe.remote, probeFailure = probe.failure;
    if (probeFailure) fanDiagnosticLog('lifecycle.resume-wait-probe-failed', { action, error: describeUnknownError(probeFailure) });
    // §3.3.2：await 返回后、采纳远端状态（syncRemoteSessionState）**之前**先复核任务身份。
    this.assertAdmissionContextCurrent(context, 'admission-probe');
    if (!remote) {
      // §3.2：探测失败/null 不得当作恢复准入成功。401/403/故障/认证失败是**终态**证据，
      // 无论有没有唤醒依据都不得写；其余探测不可用则只有本代唤醒依据才允许只读等待。
      if (probeFailure && isNonRetryableControlError(probeFailure)) {
        this.rejectResumeAdmission(action, 'terminal-failed', describeUnknownError(probeFailure), context,
          this.rearmReadRefusal(context, probeFailure));
      }
      if (!this.hasWakeContext(context.generation)) {
        this.rejectResumeAdmission(action, 'probe-unavailable', 'no-credible-wake-context', context);
      }
      return this.settleResumeWait(action, await this.runBoundedResumeWait(context, deadlineAt));
    }
    const unsupported = unsupportedFanControlError(remote);
    if (unsupported) {
      fanLifecycleEvidence('lifecycle.resume-admission-rejected', { action, reason: 'terminal-failed', detail: 'FAN_UNSUPPORTED', generation: context.generation });
      throw unsupported;
    }
    // Reuse this authenticated recovery probe; normal awake writes add no
    // state request. An orphan original Open must be retired by the queue's
    // exact Close/exit owner before the direct curve/preset opens a successor.
    const readOwnership = this.recoveryReadOwnership(context, probe);
    if (readOwnership === 'superseded') throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:admission-read-owner');
    if (readOwnership === 'wake-changed')
      return this.settleResumeWait(action, await this.runBoundedResumeWait(context, deadlineAt));
    const win4OpenError = win4ResumeOpenError(remote, context.generation);
    if (win4OpenError) this.rejectResumeAdmission(action, 'terminal-failed', WIN4_OPEN_FAILED, context, win4OpenError);
    if (manualUnboundRestart) {
      if (context.unboundSessionRestartAttempted) throw new Error('FAN_MANUAL_HC_SESSION_RESTART_UNCONFIRMED');
      context.manualRecovery = true;
      let retry = false;
      await this.enqueueManualControlStartup(context, async () => {
        const options = { manualRecovery: true, reason: 'manual-unbound-direct-control' };
        const resumed = retry;
        retry = true;
        // Native may have completed its real Close while we waited. Re-read
        // through original start admission instead of retiring an old snapshot.
        const gate = resumed ? await this.startInternal(options, true, context)
          : await this.restartUnboundHcSessionForManualControl(options, true, context);
        return gate;
      });
      this.assertAdmissionContextCurrent(context, 'manual-unbound-direct-control');
      return;
    }
    if (context.allowIdleHcOpen
        && (this.idleResumeNeedsHcOpen(remote, context.generation)
          || this.resumedHalfOpenHcSessionNeedsOpen(remote, context.generation))) return remote;
    const verdict = this.classifyControlAdmission(remote, context.requireHcOpen === true, context.manualRecovery === true);
    if (verdict === 'accepting') {
      fanLifecycleEvidence('lifecycle.resume-admission-accepting', {
        action,
        generation: context.generation,
        intentRevision: context.intentRevision,
        wakeContext: this.hasWakeContext(context.generation),
        state: this.stateValue,
      });
      return;
    }
    if (verdict === 'terminal') {
      this.rejectResumeAdmission(action, 'terminal-failed', `${remote.state ?? 'unknown'}/${remote.resumePhase ?? 'unknown'}`, context,
        this.supersededRearmFailure(context, remote));
    }
    if (verdict === 'superseded') {
      this.rejectResumeAdmission(action, 'superseded', String(remote.state ?? remote.powerState ?? 'superseded'), context);
    }
    return this.settleResumeWait(action, await this.runBoundedResumeWait(context, deadlineAt));
  }

  /** G7（§3.2）：不允许写入的准入结论——先落免门证据，再以明确非重试错误终止本请求。 */
  private rejectResumeAdmission(
    action: string,
    reason: 'superseded' | 'terminal-failed' | 'probe-unavailable',
    detail: string,
    context: FanAdmissionContext,
    failure?: FanApiError,
  ): never {
    fanLifecycleEvidence('lifecycle.resume-admission-rejected', {
      action,
      reason,
      detail,
      generation: context.generation,
      currentGeneration: this.powerGeneration,
      intentRevision: context.intentRevision,
      wakeContext: this.hasWakeContext(context.generation),
      state: this.stateValue,
    });
    throw failure ?? new Error(`FAN_RESUME_ADMISSION_${reason.toUpperCase().replace(/-/g, '_')}:${action}:${detail}`);
  }

  /** §4.2/§3.2：等待未成功 ⇒ 以明确、**可重试**的错误终止本请求（不写硬件）。 */
  private settleResumeWait(action: string, outcome: FanResumeWaitOutcome): FanState | undefined {
    if (outcome.reason === 'hc-open-required' && outcome.openRequiredSnapshot) return outcome.openRequiredSnapshot;
    if (outcome.ok) return;
    if (outcome.openFailure) throw outcome.openFailure;
    if (outcome.detail === 'FAN_UNSUPPORTED') throw new FanApiError('HC 当前设备未声明可用风扇能力', 409, 'FAN_UNSUPPORTED');
    throw new Error(`FAN_RESUME_WAIT_${outcome.reason.toUpperCase().replace(/-/g, '_')}:${outcome.detail}`);
  }

  /**
   * §4.2：同一 Host 实例/恢复代际/**同一意图**共享一个等待任务；重复通知合并。
   * §3.3.3：意图版本进入 key——已 cancelled 但尚未退出的同 key waiter 不会被新意图复用。
   */
  private resumeWaitKey(context: FanAdmissionContext): string {
    return `fan-resume-wait-${this.sessionGeneration}-${context.generation}-${context.intentRevision}-${context.hostPid}-${context.requireHcOpen === true}-${context.allowIdleHcOpen === true}`;
  }

  private runBoundedResumeWait(context: FanAdmissionContext, deadlineAt: number): Promise<FanResumeWaitOutcome> {
    const key = this.resumeWaitKey(context);
    const existing = this.resumeWaitTask;
    // §3.3.3：只能复用**仍然有效**的同 key waiter；已 cancelled 的旧任务只能结算旧请求。
    if (existing && existing.key === key && !existing.cancelled) return existing.promise;
    if (existing) this.cancelResumeWait('superseded-generation');
    const task: FanResumeWaitTask = {
      key,
      cancelled: null,
      cancel: () => undefined,
      promise: Promise.resolve({ ok: false, reason: 'cancelled', detail: 'not-started', probes: 0, elapsedMs: 0, intervalMs: 0 }),
    };
    task.cancel = (reason: string) => { task.cancelled = reason; };
    task.promise = this.resumeWaitLoop(task, context, deadlineAt).finally(() => {
      if (this.resumeWaitTask === task) this.resumeWaitTask = null;
    });
    this.resumeWaitTask = task;
    return task.promise;
  }

  /**
   * R2（§4.3）：**同步**失效（不等队列、不等定时器）。真正的循环退出发生在下一次
   * 循环检查点（≤ 一个校验过的间隔，250–1000 ms），并只写一条 cancelled 证据。
   */
  private cancelResumeWait(reason: string): void {
    for (const cancel of this.admissionWaitCancellations) cancel();
    const task = this.resumeWaitTask;
    if (!task || task.cancelled) return;
    task.cancel(reason);
    fanDiagnosticLog('lifecycle.resume-wait-cancel-requested', { reason, key: task.key, generation: this.powerGeneration });
  }

  /**
   * R2（§4.2）+ G7（§3.3.2/§3.3.4）：单一等待循环——只读 `/api/state`，最多一个在途读，
   * **共用**一个单调绝对截止；每次 await 返回后复核任务身份，被取代即刻结束且不写。
   */
  private async resumeWaitLoop(task: FanResumeWaitTask, context: FanAdmissionContext, deadlineAt: number): Promise<FanResumeWaitOutcome> {
    const startedAt = monotonicNowMs();
    let probes = 0;
    let intervalMs = RESUME_WAIT_MIN_INTERVAL_MS;
    let lastDetail = 'resuming';
    // §4.4：无论详细日志开关如何，这一个 started 必须可事后核对（白名单事件）。
    fanLifecycleEvidence('lifecycle.resume-wait-started', {
      action: context.action,
      generation: context.generation,
      session: this.sessionGeneration,
      deadlineMs: this.resumeWaitDeadlineMs,
      state: this.stateValue,
    });
    const done = (outcome: FanResumeWaitOutcome): FanResumeWaitOutcome => this.finishResumeWait(context.action, outcome);
    const failed = (reason: FanResumeWaitOutcome['reason'], detail: string, openFailure?: FanApiError): FanResumeWaitOutcome =>
      done({ ok: false, reason, detail, openFailure, probes, elapsedMs: monotonicNowMs() - startedAt, intervalMs });
    for (;;) {
      if (task.cancelled) {
        return failed('cancelled', task.cancelled);
      }
      // §3.3.2：同一个绝对截止内也不接受被新意图取代的旧任务继续推进。
      if (!this.isAdmissionContextCurrent(context)) {
        return failed('superseded', 'context-changed');
      }
      const remaining = deadlineAt - monotonicNowMs();
      if (remaining <= 0) {
        return failed('deadline', lastDetail);
      }
      // A retired wake reply may spend one bounded read refresh, never a write.
      let probe: Awaited<ReturnType<FanHostLifecycle['readCurrentRecoveryState']>>;
      try {
        probe = await this.readCurrentRecoveryState(context,
          Math.max(1, Math.floor(Math.min(remaining, RESUME_WAIT_MAX_PROBE_TIMEOUT_MS))), remote => {
            if (!unsupportedFanControlError(remote)) this.syncRemoteSessionState(remote);
          });
      } catch (error) {
        if (task.cancelled) return failed('cancelled', task.cancelled);
        if (error instanceof Error && error.message.startsWith('FAN_CONTROL_INTENT_SUPERSEDED:'))
          return failed('superseded', 'read-owner-changed');
        throw error;
      }
      const remote = probe.remote, failure = probe.failure;
      probes += probe.probes;
      if (task.cancelled) return failed('cancelled', task.cancelled);
      if (!this.isAdmissionContextCurrent(context)) return failed('superseded', 'context-changed');
      if (failure) {
        // §4.1：401/403、故障锁定、待清理、路由冲突……不是"恢复中"，不得继续等。
        if (isNonRetryableControlError(failure)) {
          return failed('terminal-failed', describeUnknownError(failure), this.rearmReadRefusal(context, failure));
        }
        lastDetail = describeUnknownError(failure);
      } else if (remote) {
        if (unsupportedFanControlError(remote)) return failed('terminal-failed', 'FAN_UNSUPPORTED');
        const readOwnership = this.recoveryReadOwnership(context, probe);
        if (readOwnership === 'superseded') return failed('superseded', 'projection-owner-changed');
        if (readOwnership === 'current') {
          const win4OpenError = win4ResumeOpenError(remote, context.generation);
          if (win4OpenError) return failed('terminal-failed', WIN4_OPEN_FAILED, win4OpenError);
          if (context.allowIdleHcOpen
              && (this.idleResumeNeedsHcOpen(remote, context.generation)
                || this.resumedHalfOpenHcSessionNeedsOpen(remote, context.generation))) {
            return done({ ok: false, reason: 'hc-open-required', detail: 'original-hc-open-required', openRequiredSnapshot: remote,
              probes, elapsedMs: monotonicNowMs() - startedAt, intervalMs });
          }
          const verdict = this.classifyControlAdmission(remote, context.requireHcOpen === true, context.manualRecovery === true);
          if (verdict === 'accepting') {
            return done({ ok: true, reason: 'accepted', detail: 'control-accepting', probes, elapsedMs: monotonicNowMs() - startedAt, intervalMs });
          }
          if (verdict === 'superseded') {
            return failed('superseded', String(remote.state ?? remote.powerState ?? 'superseded'));
          }
          if (verdict === 'terminal') {
            return failed('terminal-failed', `${remote.state ?? 'unknown'}/${remote.resumePhase ?? 'unknown'}`,
              this.supersededRearmFailure(context, remote));
          }
          // §4.2：宿主建议间隔经校验后限于 250–1000 ms；非法/缺失一律 250 ms（不忙轮询）。
          const suggested = Number(remote.retryAfterMs);
          intervalMs = Number.isFinite(suggested) && suggested >= RESUME_WAIT_MIN_INTERVAL_MS && suggested <= RESUME_WAIT_MAX_INTERVAL_MS
            ? Math.floor(suggested)
            : RESUME_WAIT_MIN_INTERVAL_MS;
          lastDetail = `${remote.resumePhase ?? remote.state ?? 'Resuming'}`;
        } else {
          intervalMs = RESUME_WAIT_MIN_INTERVAL_MS;
          lastDetail = 'recovery-read-wake-changed';
        }
      }
      const sleepFor = Math.min(intervalMs, deadlineAt - monotonicNowMs());
      if (sleepFor <= 0) {
        return failed('deadline', lastDetail);
      }
      await this.waitForAdmissionDelay(sleepFor);
    }
  }

  /**
   * §4.2 达到即结束：停止计时器/重试、结束 connecting、给出**明确可重试**状态与原因；
   * 不杀 Host、不把设备标成不支持、不延长宿主恢复总预算。§4.4：唯一终态证据免门落盘。
   */
  private finishResumeWait(action: string, outcome: FanResumeWaitOutcome): FanResumeWaitOutcome {
    const evidence = outcome.reason === 'hc-open-required'
      ? 'lifecycle.resume-admission-accepting'
      : outcome.ok ? 'lifecycle.resume-wait-completed'
      : outcome.reason === 'cancelled' || outcome.reason === 'superseded'
        ? 'lifecycle.resume-wait-cancelled'
        : 'lifecycle.resume-wait-terminal-failed';
    fanLifecycleEvidence(evidence, {
      action,
      generation: Math.max(0, Math.floor(this.powerGeneration)),
      session: this.sessionGeneration,
      probes: outcome.probes,
      elapsedMs: Math.round(outcome.elapsedMs),
      ok: outcome.ok,
      reason: outcome.ok ? 'accepted' : outcome.reason,
      detail: outcome.ok ? 'control-accepting' : outcome.detail,
      retryable: !outcome.ok && (outcome.reason === 'deadline' || outcome.reason === 'terminal-failed'),
      state: this.stateValue,
    });
    if (!outcome.ok && (outcome.reason === 'deadline' || outcome.reason === 'terminal-failed')) {
      // §4.2：结束"connecting"、给出明确**可重试**状态（不是永久不可点）。新一代睡眠/关闭由
      // 取消路径负责（outcome=cancelled/superseded，不写状态）；这里只剩 stopped/disabled 不动。
      if (this.stateValue !== 'stopped' && this.stateValue !== 'disabled') {
        this.setState('awaiting-control');
      }
    }
    return outcome;
  }

  private snapshotGenerationEvidence(remote: FanState): FanSnapshotGenerationEvidence {
    return resolveFanSnapshotGenerationValues(
      remote,
      this.powerGeneration,
      this.initialAwakePowerGeneration,
      this.explicitOpenBinding?.sessionGeneration === this.sessionGeneration
        ? this.explicitOpenBinding.powerGeneration : null,
    );
  }

  private hostPowerGenerationForAdmission(remote: FanState, generationEvidence?: FanSnapshotGenerationEvidence): number | null {
    return (generationEvidence ?? this.snapshotGenerationEvidence(remote)).generation;
  }

  private bindExplicitHcOpen(remote: FanState, generation: number): void {
    if (generation !== this.powerGeneration || !isNoPowerOperationReceipt(remote)
        || !isCompleteAdmissibleHcSession(remote)) return;
    this.explicitOpenBinding = { sessionGeneration: this.sessionGeneration, powerGeneration: generation };
    fanDiagnosticLog('lifecycle.explicit-hc-open-generation-bound', { generation, sessionGeneration: this.sessionGeneration, hostResumeReceiptCreated: false });
  }

  /**
   * §4.1 判定 + G7（§3.2）：只认"恢复中"是可等待的。返回
   * `waiting`（明确 Resuming / 过渡态）· `accepting`（当前代次已可接受控制）·
   * `superseded`（无唤醒依据的睡眠已接管）· `terminal`（故障/未知/待清理/已停止）。
   *
   * G7 关键更正：同一 Host 在本代唤醒窗内**尚未接受** resume 时仍会报 Suspended——
   * 这时是"只读等待"（`waiting`），不是"新一代睡眠已接管"。只有**没有**可信本代唤醒
   * 依据（真睡眠/任意 Suspended）才算 `superseded`。
   */
  private classifyControlAdmission(remote: FanState, requireHcOpen = false, allowSuspendedWait = false, generationEvidence?: FanSnapshotGenerationEvidence): 'waiting' | 'accepting' | 'superseded' | 'terminal' {
    if (remote.unknownState === true) return 'terminal';
    if (remote.hcCloseCleanupPending === true) return 'terminal';
    const state = String(remote.state ?? '');
    const powerState = String(remote.powerState ?? '');
    if (state === 'FaultLocked' || state === 'ListenerFaultLocked' || state === 'AwaitingCloseCleanup') return 'terminal';
    const wakeContext = this.hasWakeContext();
    if (state === 'Stopped') return 'superseded';
    if (state === 'Suspended' || powerState === 'Suspended' || powerState === 'Suspending') {
      return wakeContext || allowSuspendedWait ? 'waiting' : 'superseded';
    }
    // FAN-943: positive power receipts must match exactly; neither old nor future Ready is current.
    const evidence = generationEvidence ?? this.snapshotGenerationEvidence(remote);
    if (evidence.freshness === 'invalid') return 'terminal';
    const mismatchedGeneration = evidence.freshness === 'stale' || evidence.freshness === 'future';
    const phase = String(remote.resumePhase ?? state);
    if (hasFailedFanOperation(remote, this.powerGeneration)) return 'terminal';
    if (hasBlockingFanTransition(remote)) return 'waiting';
    if (mismatchedGeneration) return 'waiting';
    // FAN-933 §2.1(4)：唤醒后「新控制接入」的 rearm 比既有 apply 准入更严——必须看到
    // HC 会话真的重开（openCalled && openEventsCalled），否则 AwaitingControl/Ready
    // 也可能只是一个还没 Open 的空壳快照。既有 apply 准入不传此参数，语义不变。
    if (requireHcOpen && !(remote.openCalled === true && remote.openEventsCalled === true)) return 'waiting';
    // An explicit false is an authoritative write prohibition, not missing telemetry.
    if (remote.controlAccepting === false) return 'waiting';
    if (remote.controlAccepting === true && (state === 'Ready' || state === 'AwaitingControl')) return 'accepting';
    if (remote.controlAccepting === undefined && (phase === 'Ready' || phase === 'AwaitingControl')
        && (state === 'Ready' || state === 'AwaitingControl')) return 'accepting';
    return 'waiting';
  }

  /**
   * FAN-933 §2.1(2)：远端快照是否已经是**可接管的 HC 会话**（不只是"能读状态"）。
   * 六个条件全成立才算已恢复：state ∈ {AwaitingControl, Ready}、powerState 不是
   * Suspending/Suspended/Resuming、unknownState=false、hcCloseCleanupPending=false，
   * 且 openCalled/openEventsCalled 都为 true。
   */
  private remoteControlAdmissible(remote: FanState, generationEvidence?: FanSnapshotGenerationEvidence): boolean {
    if (remote.unknownState === true || remote.hcCloseCleanupPending === true) return false;
    const state = String(remote.state ?? '');
    const powerState = String(remote.powerState ?? '');
    if (powerState === 'Suspending' || powerState === 'Suspended' || powerState === 'Resuming') return false;
    if (state !== 'AwaitingControl' && state !== 'Ready') return false;
    return this.classifyControlAdmission(remote, true, false, generationEvidence) === 'accepting';
  }

  /**
   * FAN-933 §2.1：唤醒后「明确要求接管」（自动启动偏好为开 / 用户明确点击）时的会话重开。
   *
   * 为什么需要：FAN-927 规定没有活动意图时 `resume()` 立即 no-work（该规则必须保留）；
   * 而常驻 Host 在睡眠时已按 HC 顺序 `Close()`，唤醒后 `openCalled/openEventsCalled`
   * 仍为 false。旧实现让 `startInternal` 的短路口直接返回 `allowed=true`，把尚未重开
   * HC 的 Host 当成可写，随后 `/api/acquire-control` 被 Host 以 `POWER_SUSPENDING` 拒绝
   * ——表现为"卡死"。本方法在放行前先按当前 generation 做一次受控恢复。
   *
   * 只服务明确控制意图；普通页面挂载与普通 `resume()` 的零动作语义不受影响。
   */
  /**
   * R4: recover a missed Fan wake edge using native's current same-generation Ready.
   * A click is not wake evidence. This never grants HC writes or clears a Host fault;
   * the existing Host rearm must still prove Open/OpenEvents before acquire/enable.
   */
  // [LIFECYCLE:FAN:RESUME-OWNER] Real HTTP recovery uses the unique Native F5 owner.
  // Same intent/generation keeps the original command, including a lost ACK.
  // An explicit observation rejection is known to have registered no work.
  // Native admission is never a Host-ready receipt or a new retry budget.
  private requestNativeResumeOnce(context: FanAdmissionContext, observedWakeOnly = false): Promise<FanManualWakeResult | null> {
    if (!(this.adapter instanceof HttpFanApiAdapter) || this.config.aiMockSession)
      return this.requestManualWake(context.generation);
    const slot = observedWakeOnly ? 1 : 0;
    const saved = this.nativeResumeRequests[slot];
    const current = saved?.generation === context.generation && saved.intentRevision === context.intentRevision ? saved : null;
    const deadlineAt = current?.deadlineAt ?? context.deadlineAt ?? monotonicNowMs() + this.resumeWaitDeadlineMs;
    if (current?.powerRetry) context.deadlineAt = Math.min(deadlineAt, context.deadlineAt ?? deadlineAt);
    if (current && current.powerRetry !== 'ready') return current.promise;
    const generation = context.generation, intentRevision = context.intentRevision;
    const promise: Promise<FanManualWakeResult | null> = Promise.resolve().then(() => {
      if (context.generation !== generation || context.intentRevision !== intentRevision)
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:native-resume-request');
      this.assertAdmissionContextCurrent(context, 'native-resume-dispatch');
      if (current && monotonicNowMs() >= deadlineAt) return null;
      return this.requestManualWake(generation, observedWakeOnly,
        current?.powerRetry === 'ready' && !current.awaitingWakeEvidence);
    }).then(result => {
      if (observedWakeOnly && result?.ok === false && result.admitted === false
        && result.reason === 'wake_not_ready' && result.generation === generation
        && this.nativeResumeRequests[slot]?.promise === promise) {
        this.nativeResumeRequests[slot] = null;
      }
      const entry = this.nativeResumeRequests[slot];
      // Only positive proof that nothing reached the Native recovery owner can
      // release the cached command. Lost receipts and registered work stay cached.
      if (!observedWakeOnly && entry?.promise === promise && result?.generation === generation) {
        const waitingForPower = result.ok === true && result.admitted === true
          && result.resumeScheduled === false && result.resumeDisposition === 'awaiting-power';
        // Both refusals precede work registration. Recheck the same generation
        // within the original deadline; an observed Suspending still stops the wait.
        const readyInterrupted = current?.powerRetry === 'ready' && result.ok === false
          && result.admitted === false
          && (result.reason === 'wake_not_ready' || result.reason === 'power_suspending');
        if (waitingForPower || readyInterrupted) {
          entry.powerRetry = 'waiting';
          entry.awaitingWakeEvidence = waitingForPower && result.reason === 'awaiting_wake_evidence';
        }
      }
      return result;
    }).catch(() => null);
    this.nativeResumeRequests[slot] = { generation, intentRevision, promise, deadlineAt, powerRetry: current ? 'used' : undefined };
    return promise;
  }

  private requireManualWakeEvidence(context: FanAdmissionContext, result: FanManualWakeResult | null): void {
    if (result?.ok !== true || result.generation !== context.generation
        || result.reason !== 'awaiting_wake_evidence') return;
    const entry = this.nativeResumeRequests[0];
    if (entry?.generation === context.generation && entry.intentRevision === context.intentRevision)
      context.deadlineAt = Math.min(entry.deadlineAt, context.deadlineAt ?? entry.deadlineAt);
    throw new FanManualNativeWakePending(context);
  }

  private async observeCurrentNativeWakeForControl(context: FanAdmissionContext, allowManualRescue = false): Promise<boolean> {
    if (context.generation <= 0 || this.coordinator.isWakeReady(context.generation)) return false;
    // Native can retain the same click while awaiting wake evidence. Joining
    // that wait does not advance the local coordinator or authorize writes.
    let manualNativeWake: FanManualWakeResult | null = null;
    if (allowManualRescue && (this.manualWakeRequestedGeneration !== context.generation
        || this.manualWakeRequestedIntentRevision !== context.intentRevision)) {
      fanLifecycleEvidence('lifecycle.manual-wake-recovery-requested', {
        action: context.action,
        generation: context.generation,
        source: 'fan.manual-control',
      });
      manualNativeWake = await this.requestNativeResumeOnce(context);
      this.assertAdmissionContextCurrent(context, 'native-manual-wake');
      this.requireManualWakeEvidence(context, manualNativeWake);
      if (manualNativeWake?.ok === true && manualNativeWake.generation === context.generation) {
        this.manualWakeRequestedGeneration = context.generation;
        this.manualWakeRequestedIntentRevision = context.intentRevision;
        fanLifecycleEvidence('lifecycle.manual-wake-snapshot-adopted', {
          action: context.action,
          generation: context.generation,
          source: 'native.power.fanManualWake',
          nativePhase: manualNativeWake.phase ?? 'ready',
          reason: manualNativeWake.reason ?? 'interactive-click-after-stale-suspended',
          hcWritesAdmitted: false,
        });
      } else if (manualNativeWake) {
        fanLifecycleEvidence('lifecycle.manual-wake-recovery-failed', {
          action: context.action,
          generation: context.generation,
          source: 'native.power.fanManualWake',
          reason: manualNativeWake.reason ?? 'native-manual-wake-rejected',
          nativePhase: manualNativeWake.phase ?? 'unknown',
        });
      }
    }
    const native = await this.readNativePowerState().catch(() => null);
    this.assertAdmissionContextCurrent(context, 'native-wake-snapshot');
    // A delayed command ACK cannot override a newer Native sleep boundary.
    if (native && native.known !== false && native.generation > context.generation) {
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:native-wake-snapshot');
    }
    // FAN-938 R6 §P2：唤醒依据必须用 **Fan 专属、按代次持久化的系统唤醒事实**，
    // 不能用输入链状态。`inputReady` 只是输入链是否恢复（native 在真实睡眠时仍可保留
    // 它为 true，见 main.cpp:58740-58752），不能单独证明系统已唤醒。真正的系统唤醒事实
    // 是 native `power.lifecycle.resumeReady`（main.cpp 在真实唤醒分支 set、在睡眠分支
    // clear，按当前电源代次持久化）。显式 Fan IPC 的成功回执也是同代用户操作证据。
    // 另：当前实际 suspend 操作仍在进行（phase==='suspending'）时必须恒拒绝——那是
    // 「正在睡」而不是「已醒」，任何 inputReady/resumeReady 都不能在此放行写入。
    const sameGeneration = (native !== null && native.generation === context.generation)
      || (manualNativeWake?.ok === true && manualNativeWake.generation === context.generation);
    const phaseReady = native?.phase === 'ready' || manualNativeWake?.phase === 'ready';
    const suspendInProgress = native?.phase === 'suspending' || manualNativeWake?.phase === 'suspending';
    const fanWakeFact = native?.resumeReady === true;
    // Automatic recovery remains fail-closed: inputReady and a stale Suspended
    // phase are not wake evidence. An explicit native Fan promotion is the
    // manual contract; the Host resume/Open/OpenEvents chain still has to
    // complete before any write.
    const manualStaleWake = allowManualRescue && sameGeneration && !suspendInProgress
      && (manualNativeWake?.ok === true || native?.phase === 'suspended'
        || native?.phase === 'resuming' || phaseReady);
    const automaticWake = sameGeneration && !suspendInProgress
      && (context.requirePublishedWake ? this.hasNativeFanWake(native, context.generation)
        : (fanWakeFact || (phaseReady && native?.physicalWakeObserved !== true)));
    if (!sameGeneration || (!automaticWake && !manualStaleWake)) {
      fanLifecycleEvidence('lifecycle.manual-wake-snapshot-rejected', {
        action: context.action, generation: context.generation,
        nativeGeneration: native?.generation ?? null, nativePhase: native?.phase ?? 'unavailable',
        nativeResumeReady: native?.resumeReady ?? null,
        nativeInputReady: native?.inputReady ?? null,
        manualRescue: allowManualRescue,
      });
      return false;
    }
    // The device was closed on sleep; retire the old lease before rearming the same Host.
    // Manual rescue intentionally does not fabricate native resume-ready. It opens
    // a local resuming window; manual-resume-ready is emitted only after the Host
    // proves Open/OpenEvents in runRearmAfterWake().
    if (manualStaleWake && !fanWakeFact && !phaseReady) {
      this.observePowerBoundary('manual-resume-start', context.generation);
    } else {
      this.observePowerBoundary('resuming', context.generation);
      this.observePowerBoundary('resume-ready', context.generation);
    }
    fanLifecycleEvidence('lifecycle.manual-wake-snapshot-adopted', {
      action: context.action, generation: context.generation,
      source: manualStaleWake ? 'explicit-control-after-stale-suspended' : 'native.power.lifecycle',
      nativePhase: native?.phase ?? 'unavailable', nativeResumeReady: native?.resumeReady ?? null,
      nativeInputReady: native?.inputReady ?? null,
      manualRescue: manualStaleWake,
      hcWritesAdmitted: false,
    });
    if (manualStaleWake) {
      fanLifecycleEvidence('lifecycle.manual-wake-recovery-accepted', {
        action: context.action,
        generation: context.generation,
        nativePhase: native?.phase ?? 'unavailable',
        reason: 'same-generation-explicit-control-after-stale-suspended',
        hcWritesAdmitted: false,
      });
    }
    return true;
  }

  private async rearmAfterWakeForControlAdmission(reason: string, allowManualRescue = false, startup: FanHostStartOptions = {}, publishedWake = false): Promise<void> {
    if (startup.isCurrent) await this.requireStartupRequestCurrent(startup);
    if (!this.enabled || this.isDisabledState()) return;
    // 无常驻 Host（冷启动 / 已退出）⇒ 走既有 spawn 路径，不需要 rearm。
    if (!this.process) return;
    const generation = Math.max(0, Math.floor(this.powerGeneration));
    const manualRecovery = startup.publishedWakeGeneration === undefined
      && (allowManualRescue || reason === 'manual-control' || reason === 'manual-missed-wake-edge');
    const requirePublishedWake = !manualRecovery && (publishedWake || startup.publishedWakeGeneration === generation
      || (this.recoveryIntent?.generation === generation && this.recoveryIntent.requirePublishedWake === true));
    const wake = requirePublishedWake ? { requirePublishedWake: true as const } : undefined;
    let manualRescueStarted = false;
    // §2.1(1)：未到本代 resume-ready（或冷启动 generation=0）时只给可重试的"恢复中"，
    // 不发 HTTP、不碰 HC。
    if (generation > 0 && !this.coordinator.isWakeReady(generation)) {
      const context = this.admissionContext('start-explicit-control', this.controlIntentRevisionValue, generation);
      context.manualRecovery = manualRecovery;
      context.requirePublishedWake = wake?.requirePublishedWake;
      manualRescueStarted = await this.observeCurrentNativeWakeForControl(context, manualRecovery);
    }
    if (generation <= 0) {
      fanDiagnosticLog('lifecycle.rearm-after-wake-deferred', { reason, generation, state: this.stateValue, recoveryState: this.recoveryState });
      return;
    }
    if (!this.coordinator.isWakeReady(generation) && !manualRescueStarted) {
      // FAN-938 R5 §3：手动/自动恢复请求在这里**无条件受理**——登记恢复意图并武装唯一
      // owner，由 owner 在真实睡眠、认证、设备互斥与 HC 会话检查成立后再推动写入。
      // 不再抛 `wake-not-ready`（现场失败形态：native/Host 陈旧 Suspended 时被永久拒绝）。
      this.noteRecoveryIntentPending(reason, generation, manualRecovery, startup, wake);
      fanDiagnosticLog('lifecycle.rearm-after-wake-deferred', {
        reason, generation, manualRecovery, state: this.stateValue, recoveryState: this.recoveryState,
      });
      return;
    }
    if (!this.coordinator.isWakeReady(generation) && manualRecovery) {
      // Explicit control opened a local resuming window. Continue to the same
      // Host resume/Open/OpenEvents admission path; the coordinator write gate
      // is opened only after the Host reaches an accepting state below.
      this.noteRecoveryIntentPending(reason, generation, true, startup);
    }
    // §2.1(5)：同一 Host + 同一 generation 只允许一个在途 rearm；自动启动/手动点击/
    // renderer 重建同时到达时共用同一个 promise，不重复 `/api/resume`。
    const existing = this.rearmTask;
    const intentRevision = this.controlIntentRevisionValue;
    const sessionGeneration = this.sessionGeneration;
    if (existing && existing.generation === generation) {
      if (existing.intentRevision === intentRevision && existing.sessionGeneration === sessionGeneration
          && existing.requirePublishedWake === requirePublishedWake
          && existing.requestCurrent === startup.isCurrent) return existing.promise;
      // A new curve must not inherit the cancelled old intent's waiter/result.
      // Serialize behind its settlement (outside the write queue); never run a
      // second same-generation Host resume owner concurrently.
      await existing.promise.catch(() => undefined);
      this.assertIntentStillCurrent(intentRevision, 'rearm-new-intent');
      if (this.powerGeneration !== generation || this.sessionGeneration !== sessionGeneration) {
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:rearm-session');
      }
      if (this.rearmTask === existing) this.rearmTask = null;
      return this.rearmAfterWakeForControlAdmission(reason, manualRecovery, startup, requirePublishedWake);
    }
    const failureContext = this.admissionContext('rearm-self-heal', intentRevision, generation);
    failureContext.requestCurrent = startup.isCurrent;
    failureContext.requestBootContext = startup.bootContext;
    failureContext.requirePublishedWake = requirePublishedWake;
    const task = { generation, intentRevision, sessionGeneration, requirePublishedWake, requestCurrent:startup.isCurrent,
      promise: this.runRearmAfterWake(generation, reason, manualRecovery, startup, wake) };
    this.rearmTask = task;
    try {
      await task.promise;
    } catch (error) {
      // Native cleanup has not failed and no mutation was submitted. Let the
      // original manual continuation wait; it must not create a fault-heal writer.
      if (error instanceof FanManualNativeWakePending) throw error;
      if (error instanceof FanAutomaticNativeWakePending) {
        // HC may finish before Native releases the same wake's write gate.
        // Hand off once; an existing owner keeps its backoff and receipts.
        if (this.recoveryIntent === null && sessionGeneration === this.sessionGeneration
            && this.isAdmissionContextCurrent(failureContext) && this.hasActiveControlIntent()
            && this.coordinator.isWakeReady(generation)) {
          this.noteRecoveryIntentPending(reason, generation, false, startup, wake);
        }
        throw error;
      }
      // Keep this invariant in the bridge: direct start/curve callers also
      // retain recovery after a bounded wait. A UI-specific catch is insufficient.
      if (this.isResumeReplayCurrent(generation, intentRevision)
          && this.hasActiveControlIntent() && this.hasWakeContext(generation)
          && /^FAN_RESUME_WAIT_DEADLINE:/.test(describeUnknownError(error))) {
        this.noteRecoveryIntentPending(reason, generation, manualRecovery, startup, wake);
      }
      // Committed native wake can fail before resumeInternal owns the error.
      // Retain observation only for this exact pre-await process/session.
      if (sessionGeneration === this.sessionGeneration) this.retainControlForSelfHeal(failureContext,
        this.desiredCurve ?? this.resumeCurve ?? this.activeCurve ?? undefined, error);
      throw error;
    } finally {
      if (this.rearmTask === task) this.rearmTask = null;
    }
  }

  private idleResumeNeedsHcOpen(remote: FanState, generation: number, generationEvidence?: FanSnapshotGenerationEvidence): boolean {
    const idle = remote.state === 'AwaitingControl';
    const opened = remote.state === 'Open' && remote.resumePhase === 'Open'
      && remote.openCalled === true && remote.controlAccepting === false;
    return ((remote.powerOperationStatus === 'superseded' && remote.powerOperationOutcome === 'user-cancelled')
        || (remote.powerOperationStatus === 'completed' && remote.powerOperationOutcome === 'await-user'))
      && this.hostPowerGenerationForAdmission(remote, generationEvidence) === generation
      && (idle || opened) && remote.powerState === 'On'
      && remote.unknownState === false && remote.hcCloseCleanupPending === false && remote.closeCalled === false
      && remote.hardwareWritesEnabled === false && remote.lease === null
      && typeof remote.openCalled === 'boolean' && remote.openEventsCalled === false;
  }

  /**
   * FAN-996 follow-up: a real /api/resume may return a completed same-generation
   * shell with `controlAccepting=true` while HC Open/OpenEvents never ran. This
   * is not an accepting control session and must take the direct Open/OpenEvents
   * path instead of consuming the whole resume waiter until HC_RESUME_RESULT_EXPIRED.
   * `recoveryReadbackRequired` keeps this narrow to the observed incomplete
   * resume contract; a normal idle `await-user` receipt remains handled above.
   */
  private resumedHalfOpenHcSessionNeedsOpen(remote: FanState, generation: number, generationEvidence?: FanSnapshotGenerationEvidence): boolean {
    const unopened = remote.state === 'AwaitingControl' && remote.resumePhase === 'AwaitingControl'
      && remote.controlAccepting === true && remote.openCalled === false;
    const opened = remote.state === 'Open' && remote.resumePhase === 'Open'
      && remote.controlAccepting === false && remote.openCalled === true && remote.closeCalled === false;
    return this.hostPowerGenerationForAdmission(remote, generationEvidence) === generation
      && (unopened || opened)
      && remote.powerState === 'On'
      && remote.powerOperationStatus === 'completed'
      && remote.powerOperationGeneration === generation
      && remote.recoveryReadbackRequired === true
      && remote.openEventsCalled === false
      && remote.hardwareWritesEnabled === false && remote.hardwareWrites !== true
      && (remote.lease === null || remote.lease === undefined)
      && remote.unknownState === false && remote.hcCloseCleanupPending === false;
  }

  /** A source fault can retire its owner while the machine stayed awake.
   * Exact return/close proof admits only a fresh Open under native readiness;
   * it never creates a sleep receipt, lease or permission to replay a write. */
  private retiredSourceSessionNeedsOpen(remote: FanState, generation: number): boolean {
    return generation === this.powerGeneration && this.sourceSessionGeneration !== undefined
      && hasSafeSourceFanRelease(remote, this.sourceSessionGeneration)
      && isNoPowerOperationReceipt(remote) && remote.fanCapabilitySupported === true
      && remote.state === 'AwaitingControl' && remote.resumePhase === 'AwaitingControl'
      && remote.controlAccepting === true && remote.closeCalled === false && remote.lease === null;
  }

  private isUnleasedOriginalHcOpen(remote: FanState): boolean {
    return isNoPowerOperationReceipt(remote) && remote.fanCapabilitySupported === true
      && ['Open', 'Ready', 'AwaitingControl'].includes(remote.state) && remote.resumePhase === remote.state
      && remote.openCalled === true && typeof remote.openEventsCalled === 'boolean' && remote.closeCalled === false
      && remote.unknownState === false && remote.hcCloseCleanupPending === false
      && remote.hardwareWritesEnabled === false && remote.hardwareWrites === false && remote.lease === null
      && (remote.state === 'Open' ? remote.controlAccepting === false && remote.openEventsCalled === false : remote.controlAccepting === true);
  }

  private beginOriginalHcOpen(): NonNullable<FanHostLifecycle['explicitOpenOrigin']> {
    const origin = { sessionGeneration: this.sessionGeneration, powerGeneration: this.powerGeneration,
      processId: this.process?.pid ?? 0, acknowledged: false };
    this.explicitOpenOrigin = origin;
    return origin;
  }

  private acknowledgeOriginalHcOpen(remote: FanState, origin: NonNullable<FanHostLifecycle['explicitOpenOrigin']>): void {
    // OFF/new curve retires the write intent, not the actual Open acknowledgement.
    // New sleep, another Host or another session retires this exact origin object.
    if (this.explicitOpenOrigin === origin && origin.powerGeneration === this.powerGeneration
        && origin.sessionGeneration === this.sessionGeneration && origin.processId > 0
        && origin.processId === this.process?.pid && this.isUnleasedOriginalHcOpen(remote)) origin.acknowledged = true;
  }

  private hasCurrentOriginalHcOpenOrigin(generation: number): boolean {
    const origin = this.explicitOpenOrigin;
    return !!origin?.acknowledged && origin.powerGeneration === generation && generation === this.powerGeneration
      && origin.sessionGeneration === this.sessionGeneration && origin.processId > 0 && origin.processId === this.process?.pid;
  }

  private ownOriginalHcOpenNeedsCompletion(remote: FanState, generation: number): boolean {
    return this.hasCurrentOriginalHcOpenOrigin(generation) && this.isUnleasedOriginalHcOpen(remote);
  }

  /** Current native write admission applies equally to unopened and already-ready Host sessions. */
  private async requireNativeWriteReadyForAdmission(context: FanAdmissionContext, reason: string): Promise<void> {
    const { generation } = context;
    let native = await this.readPowerSnapshotForSynchronization();
    if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    this.assertAdmissionContextCurrent(context, `${reason}-native-probe`);
    if (context.manualRecovery && native?.generation === generation
        && (native.phase === 'suspended' || native.phase === 'resuming')
        && (this.manualWakeRequestedGeneration !== generation
          || this.manualWakeRequestedIntentRevision !== context.intentRevision)) {
      const admitted = await this.requestNativeResumeOnce(context).catch(() => null);
      if (context.requestCurrent) await this.requireControlRequestCurrent(context);
      this.assertAdmissionContextCurrent(context, `${reason}-manual-wake`);
      this.requireManualWakeEvidence(context, admitted);
      if (admitted && (admitted.ok !== true || admitted.generation !== generation))
        throw new Error(`FAN_MANUAL_WAKE_NOT_READY:${reason}`);
      if (admitted?.ok === true) {
        this.manualWakeRequestedGeneration = generation;
        this.manualWakeRequestedIntentRevision = context.intentRevision;
      }
      // No acknowledgement is an unknown result. Read current native facts
      // without repeating the promotion; all generation/write gates still apply.
      if (admitted === null || (admitted.ok === true && admitted.generation === generation)) {
        native = await this.readPowerSnapshotForSynchronization();
        if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    this.assertAdmissionContextCurrent(context, `${reason}-native-recheck`);
      }
    }
    // Accepted async native cleanup is a pending admission, not a failed
    // click. Reuse the original absolute deadline outside the control queue;
    // real Suspending, denied Ready and unknown generations still fail closed.
    // Native can return known:false without a generation when it cannot read
    // a coherent power snapshot. Retain an already admitted wake; this reply
    // cannot establish a wake or authorize an HC operation.
    const wakeReady = this.coordinator.isWakeReady(generation);
    // A resident Host and a local Ready can both outlive the public grant.
    if (!context.manualRecovery && (((context.requirePublishedWake || (this.recoveryIntent?.generation === generation
        && this.recoveryIntent.requirePublishedWake)) && !this.hasNativeFanWake(native, generation))
        || (native?.generation === generation && native.physicalWakeObserved === true && native.resumeReady !== true)))
      throw new FanAutomaticNativeWakePending(reason);
    if ((native?.generation === generation && native.phase === 'resuming')
        || (native?.known === false && wakeReady)) {
      if (context.manualRecovery) throw new FanManualNativeWakePending(context);
      if (wakeReady) throw new FanAutomaticNativeWakePending(reason);
    }
    if (native?.generation !== generation || native.phase !== 'ready' || native.hardwareWritesAllowed !== true) {
      throw new Error(`FAN_MANUAL_WAKE_NOT_READY:${reason}`);
    }
  }

  private async completeHcOpenForAdmission(probe: FanState, context: FanAdmissionContext): Promise<void> {
    const { generation } = context;
    if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    this.assertAdmissionContextCurrent(context, 'idle-resume-open-admission');
    if (!this.idleResumeNeedsHcOpen(probe, generation)
        && !this.resumedHalfOpenHcSessionNeedsOpen(probe, generation)
        && !this.ownOriginalHcOpenNeedsCompletion(probe, generation)
        && !this.retiredSourceSessionNeedsOpen(probe, generation)) {
      throw new Error('FAN_MANUAL_HC_OPEN_UNCONFIRMED:idle-resume');
    }
    const sourceRetirement = this.retiredSourceSessionNeedsOpen(probe, generation);
    const sourceProcess = this.process, sourceSession = this.sessionGeneration, sourceEpoch = this.heartbeatEpoch;
    const assertSourceOwnerCurrent = () => {
      if (sourceRetirement && (sourceProcess !== this.process || sourceSession !== this.sessionGeneration
          || sourceEpoch !== this.heartbeatEpoch))
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:source-open-owner');
    };
    await this.requireNativeWriteReadyForAdmission(context, 'idle-resume');
    assertSourceOwnerCurrent();
    if (sourceRetirement) {
      if (!this.retiredSourceSessionNeedsOpen(probe, generation))
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:source-open-generation');
      // Exact source retirement invalidates this owner's old Open/lease mirrors.
      // Its zero power receipt grants no write authority; native admission above
      // and a new Open/OpenEvents/acquire remain mandatory.
      this.opened = false;
      this.eventsOpened = false;
      this.explicitOpenBinding = null;
      this.lease = null;
      this.stopHeartbeat();
    }
    if (!probe.openCalled) {
      if (context.requestCurrent) await this.requireControlRequestCurrent(context);
      const origin = sourceRetirement && context.requirePublishedWake ? this.beginOriginalHcOpen() : null;
      const opened = await this.adapter.open();
      assertSourceOwnerCurrent();
      if (context.requestCurrent) await this.requireControlRequestCurrent(context);
      this.assertAdmissionContextCurrent(context, 'idle-resume-open');
      if (origin) this.acknowledgeOriginalHcOpen(opened, origin);
      this.syncRemoteSessionState(opened);
      // Open can complete after a public grant is withdrawn. Retain that
      // receipt, but defer the unsubmitted Events to the same recovery owner.
      if (context.requirePublishedWake && !probe.openEventsCalled) {
        await this.requireNativeWriteReadyForAdmission(context, 'idle-resume-after-open');
        assertSourceOwnerCurrent();
      }
    }
    if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    const events = probe.openEventsCalled ? probe : await this.adapter.openEvents();
    assertSourceOwnerCurrent();
    if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    this.assertAdmissionContextCurrent(context, 'idle-resume-open-events');
    this.bindExplicitHcOpen(events, generation);
    this.syncRemoteSessionState(events);
    if (!this.remoteControlAdmissible(events)) throw new Error('FAN_MANUAL_HC_OPEN_UNCONFIRMED:idle-resume');
    this.beginCoordinatorSession();
    this.admitCoordinatorHcReady();
    this.setState('awaiting-control');
    fanLifecycleEvidence('lifecycle.resume-admission-accepting', {
      action: 'idle-host-open', generation, state: this.state,
      reason: 'open-events-confirmed', ok: true,
    });
  }

  private async runRearmAfterWake(generation: number, reason: string, manualRecovery: boolean, startup: FanHostStartOptions,
    wake?: { requirePublishedWake: true }): Promise<void> {
    const context = this.admissionContext('rearm-after-wake', this.controlIntentRevisionValue, generation);
    context.requestCurrent = startup.isCurrent;
    context.requestBootContext = startup.bootContext;
    if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    context.requireHcOpen = true;
    context.allowIdleHcOpen = true;
    context.manualRecovery = manualRecovery;
    context.requirePublishedWake = wake?.requirePublishedWake;
    // (2) 先只读探测：已经可接管就直接沿用现有控制门，不发 `/api/resume`。
    const observed = await this.readCurrentRecoveryState(context, RESUME_WAIT_MIN_PROBE_TIMEOUT_MS, probe => {
      const unsupported = unsupportedFanControlError(probe);
      if (unsupported) throw unsupported;
      if (manualRecovery && reason === 'manual-missed-wake-edge' && this.manualUnboundHcSessionNeedsRestart(probe))
        throw new FanManualUnboundSessionRequired();
      this.syncRemoteSessionState(probe);
    });
    if (observed.wakeChanged) {
      this.noteRecoveryIntentPending(reason, generation, manualRecovery, startup, wake);
      throw observed.failure;
    }
    if (observed.failure && (isNonRetryableControlError(observed.failure) || isExternalFanControlConflict(observed.failure)))
      throw observed.failure;
    const probe = observed.remote;
    if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    this.assertAdmissionContextCurrent(context, 'rearm-probe');
    const readOwnership = this.recoveryReadOwnership(context, observed);
    if (readOwnership === 'superseded') throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:rearm-read-owner');
    if (readOwnership === 'wake-changed') {
      this.noteRecoveryIntentPending(reason, generation, manualRecovery, startup, wake);
      throw new FanApiError('POWER_RESUMING: 风扇恢复快照跨越唤醒边界，等待当前会话', 409, 'POWER_RESUMING');
    }
    // FAN-944: native may have slept BEFORE this Host existed. A never-opened
    // Host cannot return a resume receipt for that earlier sleep. Recheck the
    // current native awake/write boundary, then enter the original Open chain.
    // Existing/closed/dirty sessions still use their real recovery receipt.
    if (probe && isColdUnopenedFanHost(probe) && this.coordinator.isWakeReady(generation)) {
      // Physical wake can precede native Close completion. Keep this first
      // request behind the same bounded admission instead of asking a cold
      // Host for a resume receipt from a sleep it never participated in.
      await this.requireNativeWriteReadyForAdmission(context, 'cold-host-resume');
      this.opened = false; this.eventsOpened = false; this.lease = null;
      this.beginCoordinatorSession();
      this.coldOpenAdmission = {
        sessionGeneration: this.sessionGeneration, powerGeneration: generation,
        processId: this.process?.pid ?? 0,
      };
      this.setState('awaiting-control');
      fanLifecycleEvidence('lifecycle.cold-host-hc-open-deferred', {
        generation, remoteState: probe.state, nativePhase: 'ready',
        hcOpenRequired: true, hostResumeReceiptCreated: false, controlWriteGranted: false,
      });
      return;
    }
    // Explicit OFF or an empty completed resume can leave the awake Host
    // without an open HC session. Requested control must reach the original
    // Open/OpenEvents chain rather than wait for a no-op /resume. A cancelled
    // old waiter keeps its own terminal receipt; this is a new control request.
    // Resolve after state synchronization/callbacks; reuse only this pure admission segment.
    const probeEvidence = probe ? this.snapshotGenerationEvidence(probe) : undefined;
    if (probe && (this.idleResumeNeedsHcOpen(probe, generation, probeEvidence)
      || this.resumedHalfOpenHcSessionNeedsOpen(probe, generation, probeEvidence)
      || this.ownOriginalHcOpenNeedsCompletion(probe, generation)
      || this.retiredSourceSessionNeedsOpen(probe, generation))) {
      await this.completeHcOpenForAdmission(probe, context);
      return;
    }
    // FAN-938 R7：手动救援已经观察到本地/系统的睡眠边界时，远端 Ready 可能只是
    // 睡眠前的陈旧快照。不能把它当作本代 HC 会话已经重开，否则会跳过 `/api/resume`
    // 和 Open/OpenEvents，正是“看起来 Ready、实际唤醒后风扇不再写入”的漏口。
    const hostGeneration = probeEvidence?.generation ?? null;
    const manualBoundaryNeedsFreshHostResume = manualRecovery
      && this.coordinator.currentPhase === 'resuming'
      && hostGeneration !== generation;
    if (probe && this.remoteControlAdmissible(probe, probeEvidence) && !manualBoundaryNeedsFreshHostResume) {
      // A completed Host resume is session evidence, never native write permission.
      await this.requireNativeWriteReadyForAdmission(context, 'ready-resume');
      // The single recovery owner may have written this exact pending intent
      // while native cleanup was being observed. Keep its live completion;
      // downgrading Ready here would defeat the queued caller's receipt reuse.
      const recovered = this.completedRecoveryWrite;
      if (this.stateValue === 'ready' && recovered?.generation === generation
          && recovered.intentRevision === context.intentRevision
          && recovered.hostSession === this.coordinatorSession && recovered.curve === this.activeCurve
          && recovered.session === this.sessionGeneration && recovered.process === this.process
          && recovered.epoch === this.heartbeatEpoch
          && this.remoteFanControlHealthy(recovered.response)) return;
      // R4: an already-open Host still needs its renderer coordinator rebound after sleep.
      if (manualRecovery && !this.coordinator.isWakeReady(generation)) {
        this.observePowerBoundary('manual-resume-ready', generation);
      }
      this.beginCoordinatorSession();
      this.admitCoordinatorHcReady();
      if (this.stateValue !== 'stopped' && this.stateValue !== 'disabled') this.setState('awaiting-control');
      // FAN-938 R6 §P1：这里只代表「会话已就绪」，**不得**清恢复 owner——曲线尚未写入。
      // 提前 settle 会让随后的写入失败再也无人接手（现场：1 次尝试 0 次成功即消失）。
      fanDiagnosticLog('lifecycle.rearm-after-wake-noop', { reason, generation, state: probe.state });
      return;
    }
    // (3) 真实 HTTP 接原生唯一恢复 owner；模拟 adapter 保留原恢复合同。
    //     这里串行发起，绝不与 acquire/open/open-events 并发；失败不吞成成功，
    //     交给下面的有界等待给出明确结论。
    // A same-generation Host may already be rebuilding (native F5 or the
    // previous bounded attempt). Reuse that worker instead of issuing another
    // resume after each wait deadline. Missing/stale generation or Suspended
    // never proves an active worker; those still need an explicit Host resume.
    const hostAlreadyResuming = !!probe && hostGeneration === generation
      && probe.unknownState !== true && probe.hcCloseCleanupPending !== true
      && ((probe.state === 'Resuming' && probe.resumePhase === 'Resuming') || awaitsPublicFanResumeGrant(probe, generation));
    if (!hostAlreadyResuming) {
      try {
        if (context.requestCurrent) await this.requireControlRequestCurrent(context);
        if (this.adapter instanceof HttpFanApiAdapter && !this.config.aiMockSession) {
          // An automatic rearm only joins a native wake that already exists.
          const native = await this.requestNativeResumeOnce(context, !manualRecovery);
          if (context.requestCurrent) await this.requireControlRequestCurrent(context);
          this.assertAdmissionContextCurrent(context, 'rearm-native-owner-response');
          const pending = this.nativeResumeRequests[0];
          if (manualRecovery && pending?.powerRetry === 'waiting' && pending.generation === generation
              && pending.intentRevision === context.intentRevision) {
            context.deadlineAt = Math.min(pending.deadlineAt, context.deadlineAt ?? pending.deadlineAt);
            throw new FanManualNativeWakePending(context);
          }
          if (native && (native.ok !== true || native.generation !== generation))
            throw new FanApiError('POWER_RESUMING: 原生风扇恢复尚未接纳', 409, 'POWER_RESUMING');
          // A scheduled/reused/no-work result is still not HC session evidence.
          // The original waiter below observes the same Host and absolute deadline.
          fanDiagnosticLog('lifecycle.rearm-after-wake-native-owner', {
            reason, generation, acknowledged: native?.ok === true,
            hostReadyConfirmed: false, rendererResumePosted: false,
          });
        } else {
          const accepted = await this.adapter.resume({ generation, source: 'renderer-control-admission', reason });
          if (context.requestCurrent) await this.requireControlRequestCurrent(context);
          this.assertAdmissionContextCurrent(context, 'rearm-resume-response');
          this.syncRemoteSessionState(accepted);
        }
      } catch (error) {
        if (error instanceof FanControlRequestExpired || error instanceof FanManualNativeWakePending) throw error;
        fanDiagnosticLog('lifecycle.rearm-after-wake-resume-failed', {
          reason, generation, error: describeUnknownError(error),
        });
        // A rejected/expired receipt is NOT an accepted rebuild. Preserve the
        // terminal API code instead of masking it as a 15s Ready deadline.
        if (isNonRetryableControlError(error) || isExternalFanControlConflict(error)) throw error;
      }
    }
    // (4) 有界等待同代收敛，且必须看到 HC 会话真的重开（requireHcOpen）。
    //     直接调用 runResumeAdmissionWait 而不是 resumeAdmissionWait：后者只在
    //     coordinator 仍处 suspending/suspended/resuming 时才武装，而本场景恰恰可能在
    //     `power.resumed` 之后（phase 已离开 resuming），那正是本次事故的漏口。
    const openRequired = await this.runResumeAdmissionWait('rearm-after-wake', context);
    if (openRequired) await this.completeHcOpenForAdmission(openRequired, context);
    // Host rebuild proves its session, not current native permission. Every
    // recovery entry, including an authorized automatic ON, shares this gate.
    await this.requireNativeWriteReadyForAdmission(context, 'rebuilt-resume');
    if (context.requestCurrent) await this.requireControlRequestCurrent(context);
    this.assertAdmissionContextCurrent(context, 'rearm-completed');
    if (manualRecovery && !this.coordinator.isWakeReady(generation)) {
      // The remote Host has now proved its HC session. This is the only point
      // at which an explicit rescue may establish the local write boundary.
      this.observePowerBoundary('manual-resume-ready', generation);
    }
    // (5) 恢复完成才把会话标记为本代已准入；此后才允许 acquire-control 与曲线 apply。
    //     必须先为本代重建协调器会话：`observePowerGeneration` 在代次前进时已把
    //     coordinator 的 hostSession 清空，沿用旧会话对象会让后续 acquire 被
    //     `requireCurrentSession(旧session, 新代次)` 拒掉。
    this.beginCoordinatorSession();
    this.admitCoordinatorHcReady();
    this.admittedPowerGeneration = generation;
    if (this.stateValue !== 'stopped' && this.stateValue !== 'disabled') this.setState('awaiting-control');
    // FAN-938 R6 §P1：同上——rearm 完成只证明本代会话可接管，**曲线是否写入成功**由
    // recovery owner 在写入后单独收敛，绝不在此提前清 owner。
    fanLifecycleEvidence('lifecycle.rearm-after-wake-completed', { reason, generation });
  }

  // ── FAN-938 R5 §3：单一 Fan 恢复 owner ────────────────────────────────────────
  /**
   * R5 §3「分开恢复请求与设备写入许可」：把一次手动/自动恢复请求**无条件**登记为意图。
   * 这里只做登记与合并（同一代次不重置进度），真正的设备写入许可由 runRecoveryTick
   * 依据真实睡眠、认证、设备互斥与 HC 会话检查单独判定，绝不在此直接写设备。
   */
  private noteRecoveryIntentPending(reason: string, generation: number, manual = false, startup?: FanHostStartOptions,
    wake?: { wakeReadDeadline?: number; requirePublishedWake?: true }): void {
    if (!this.enabled || this.isDisabledState() || generation <= 0) return;
    // A real lifecycle request supersedes the limited failure episode. It must
    // retain the original wake owner, budget and actual HC admission semantics.
    if (this.recoveryIntent?.selfHeal) this.cancelRecovery('lifecycle-replaces-self-heal');
    const existing = this.recoveryIntent;
    if (existing !== null && existing.generation === generation) {
      if (existing.startup?.isCurrent) existing.startup = startup;
      existing.reason = reason;
      existing.manual = existing.manual || manual;
      if (wake?.requirePublishedWake) existing.requirePublishedWake = true;
      if (this.recoveryState !== 'recovering') this.recoveryAttempts = 0;
    } else {
      this.recoveryIntent = { generation, reason, manual, startup, ...wake };
      this.recoveryAttempts = 0;
    }
    this.recoveryState = 'queued';
    fanDiagnosticLog('lifecycle.recovery-intent-registered', {
      reason, generation, manual, recoveryState: this.recoveryState, recoveryAttempts: this.recoveryAttempts,
    });
    if (!this.recoveryRetryTimer) this.scheduleRecoveryTick(this.nextRecoveryBackoff());
  }

  /** Park the existing owner while still inside the rejected queue operation. */
  private parkTerminalControlRefusal(intentRevision: number, generation: number,
    hostProcess: FanHostProcess | null, epoch: number, error: unknown): number | undefined {
    if (!this.enabled || this.isDisabledState() || intentRevision !== this.controlIntentRevisionValue
        || generation !== this.powerGeneration || hostProcess !== this.process || epoch !== this.heartbeatEpoch) return;
    this.invalidateHeartbeatEpoch();
    const refusalEpoch = this.heartbeatEpoch;
    this.stopHeartbeat();
    if (!this.recoveryIntent && generation > 0 && this.hasActiveControlIntent())
      this.recoveryIntent = { generation, reason: 'control-terminal-refusal', manual: false };
    this.stopRecoveryLoop('control-terminal-refusal');
    // Invalidate a read already in flight, not only its next scheduled tick.
    this.recoveryToken += 1;
    if (this.recoveryIntent) {
      this.recoveryState = 'needs-attention';
      fanLifecycleEvidence('lifecycle.self-heal-needs-attention', {
        generation, reason: error instanceof FanApiError ? error.errorCode : 'terminal-control-refusal',
      });
    }
    // Refusal invalidates this renderer's control proof, not the hardware intent.
    // Publish last so a subscriber cannot have its newer state overwritten here.
    this.controlDisplayRemote = undefined;
    this.publishControlDisplay();
    return refusalEpoch;
  }

  /** Retain a failed explicit request without a second writer or another timer. */
  /** Retire the old queued writer before an uncertain manual operation releases its queue. */
  private retireLifecycleAfterUncertainMutation(context: FanAdmissionContext, error: unknown): void {
    if (this.recoveryIntent && !this.recoveryIntent.selfHeal && controlSelfHealMode(error) === 'observe-only'
        && error instanceof FanApiError
        && (error.requestPath === '/api/enable' || error.requestPath === '/api/preset' || unconfirmedFanPreparationPath(error) !== undefined)
        && this.enabled && !this.isDisabledState() && this.process
        && context.hostProcess === this.process && this.isAdmissionContextCurrent(context)
        && context.failedMutationEpoch === this.heartbeatEpoch && context.failedMutationSession === this.sessionGeneration) {
      this.cancelRecovery('uncertain-control-replaces-lifecycle');
    }
  }

  /** [LIFECYCLE:FAN:HEAL] 单次故障最多30秒/10轮观察/2次安全写机会，重试共享原预算。
   * 未知写结果先观察，满足现有续接判据才可写；身份/代次/意图变化后旧结果不得提交。
   * 耗尽进入 needs-attention，停自动重试并保留新手动请求；新显式意图的预算由 refreshSelfHealForExplicitIntent 管理。 */
  private retainControlForSelfHeal(context: FanAdmissionContext, nodes: readonly FanNode[] | undefined, error: unknown,
    forceObserveOnly = false): void {
    if (error instanceof FanSupersededRearm) {
      if (!this.currentSupersededRearm(error) || context.intentRevision !== error.intentRevision
          || context.generation !== error.receipt.generation || context.hostProcess !== error.receipt.process) return;
      context = { ...context, endedRearmAttempt: error.receipt.attempt, requirePublishedWake: true };
    }
    const failureMode = controlSelfHealMode(error);
    const mode = forceObserveOnly && failureMode ? 'observe-only' : failureMode;
    const existing = this.recoveryIntent?.selfHeal;
    // A new explicit request may reuse this owner, then lose its own receipt.
    // Reclassify before the de-duplication return without resetting its budget.
    // An already uncertain write must never gain a later preparation shortcut.
    if (existing && mode === 'observe-only' && !existing.observeOnly && nodes?.length
        && this.enabled && !this.isDisabledState() && this.process
        && context.hostProcess === this.process && existing.context.hostProcess === this.process
        && existing.session === this.sessionGeneration && this.isAdmissionContextCurrent(context)
        && this.isAdmissionContextCurrent(existing.context)) {
      existing.observeOnly = true;
      existing.preparationPath = unconfirmedFanPreparationPath(error);
      existing.acquireOfferFinalized = error instanceof FanApiError && error.acquireOfferFinalized;
    }
    if (nodes?.length) this.retireLifecycleAfterUncertainMutation(context, error);
    if (!mode || (this.recoveryIntent && (this.recoveryState !== 'needs-attention' || this.recoveryIntent.selfHeal))
        || !nodes?.length || !this.enabled || this.isDisabledState()
        || !this.process || context.hostProcess !== this.process
        || !this.isAdmissionContextCurrent(context)) return;
    if (this.recoveryIntent) this.cancelRecovery('bounded-self-heal-after-lifecycle');
    // Generation 0 is the initial awake session. The existing tick still needs
    // current native Ready/write permission; OEM feedback cannot grant it.
    this.desiredCurve = cloneFanNodes(nodes);
    const startupRequired = (error instanceof FanApiError && error.errorCode === 'HC_CLOSE_PENDING')
      || context.action === 'manual-close-self-heal';
    const observeReadyWake = mode === 'observe-only' && (context.action === 'rearm-self-heal'
      || context.action === 'recovery-self-heal'
      || (error instanceof FanApiError && error.errorCode === 'HC_RESUME_REBUILD_FAILED'));
    this.recoveryIntent = { generation: context.generation, reason: 'control-failure-self-heal', manual: false,
      selfHeal: { context: { ...context }, session: this.sessionGeneration,
        deadlineAt: monotonicNowMs() + 30_000, probesLeft: startupRequired ? 10 : 5,
        probeLimit: startupRequired ? 10 : 5, writesLeft: context.endedRearmAttempt !== undefined ? 0 : 2,
        observeOnly: mode === 'observe-only', startupRequired, observeReadyWake,
        retiredHeartbeatSource: context.action === 'heartbeat-self-heal' && !forceObserveOnly
          && error instanceof FanApiError && error.status === 409 && error.errorCode === 'HC_SESSION_UNAVAILABLE'
          ? this.sourceSessionGeneration : undefined,
        preparationPath: unconfirmedFanPreparationPath(error),
        acquireOfferFinalized: error instanceof FanApiError && error.acquireOfferFinalized } };
    this.recoveryAttempts = 0;
    this.recoveryState = 'queued';
    fanLifecycleEvidence('lifecycle.self-heal-registered', { generation: context.generation, mode,
      reason: error instanceof FanApiError ? error.errorCode : 'transport-timeout' });
    this.scheduleRecoveryTick(this.nextRecoveryBackoff());
  }

  private refreshSelfHealForExplicitIntent(context?: FanAdmissionContext): void {
    const previous = this.recoveryIntent?.selfHeal;
    if (!previous || !this.recoveryIntent) return;
    context ??= this.admissionContext('apply', this.controlIntentRevisionValue);
    // A new curve can arrive after exact exit but before the successor launch
    // returns. Keep the exact predecessor marker for the existing adoption rule.
    if (previous.startupRequired && !context.hostProcess && previous.context.hostProcess
        && this.lastExitedProcess === previous.context.hostProcess) {
      context = { ...context, hostProcess: previous.context.hostProcess, hostPid: previous.context.hostPid };
    }
    this.recoveryIntent.selfHeal = { context: { ...context }, session: this.sessionGeneration,
      observeOnly: false, probesLeft: previous.startupRequired ? 10 : 5, probeLimit: previous.startupRequired ? 10 : 5,
      writesLeft: 2, deadlineAt: monotonicNowMs() + 30_000, startupRequired: previous.startupRequired,
      observeReadyWake: previous.observeReadyWake === true && previous.session === this.sessionGeneration
        && previous.context.generation === context.generation && previous.context.hostProcess === context.hostProcess };
    this.stopRecoveryLoop('new-explicit-self-heal-intent');
    this.recoveryAttempts = 0;
    this.recoveryState = 'queued';
    this.scheduleRecoveryTick(this.nextRecoveryBackoff());
  }

  private assertSelfHealStartupCurrent(owner?: FanControlSelfHeal): void {
    if (!owner) return;
    if (this.recoveryIntent?.selfHeal !== owner)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:self-heal-startup-owner');
    if (monotonicNowMs() >= owner.deadlineAt) throw new Error('FAN_SELF_HEAL_STARTUP_DEADLINE');
  }

  private cancelRecoveryForManualStartup(reason: string, owner?: FanControlSelfHeal): void {
    if (!owner) this.cancelRecovery(reason);
    else this.assertSelfHealStartupCurrent(owner);
  }

  private cancelSelfHealRead(): void {
    const cancel = this.selfHealReadCancel;
    this.selfHealReadCancel = null;
    cancel?.();
  }

  /** Bound only a read observer; an underlying device operation is never declared cancelled. */
  private async observeSelfHealRead<T>(heal: FanControlSelfHeal, maximumMs: number,
    read: (timeoutMs: number) => Promise<T>, completionAllowanceMs = 0): Promise<T> {
    const remaining = heal.deadlineAt - monotonicNowMs();
    if (remaining <= 0) throw new Error('FAN_SELF_HEAL_READ_TIMEOUT');
    const budget = Math.max(1, Math.floor(Math.min(maximumMs, remaining)));
    const observerBudget = Math.max(1, Math.floor(Math.min(remaining, budget + completionAllowanceMs)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel!: () => void;
    const stopped = new Promise<never>((_resolve, reject) => {
      cancel = () => reject(new Error('FAN_SELF_HEAL_READ_CANCELLED'));
      timer = setTimeout(() => reject(new Error('FAN_SELF_HEAL_READ_TIMEOUT')), observerBudget);
    });
    this.selfHealReadCancel = cancel;
    try {
      return await Promise.race([read(budget), stopped]);
    } finally {
      clearTimeout(timer);
      if (this.selfHealReadCancel === cancel) this.selfHealReadCancel = null;
    }
  }

  private async runControlSelfHeal(token: number, heal: FanControlSelfHeal): Promise<void> {
    const readEpoch = this.heartbeatEpoch;
    // A failed mutation in this exact authority may observe native Ready
    // even if a later telemetry notification regressed the local phase.
    const observeReadyWake = heal.observeReadyWake === true || (heal.context.failedMutationEpoch === readEpoch
      && heal.context.failedMutationSession === heal.session);
    const ownsTask = () => token === this.recoveryToken && this.recoveryIntent?.selfHeal === heal;
    const current = () => ownsTask() && this.enabled && !this.isDisabledState()
      && this.sessionGeneration === heal.session && this.process === heal.context.hostProcess
      && this.isAdmissionContextCurrent(heal.context);
    const attention = (reason: string) => {
      if (!ownsTask()) return;
      this.stopRecoveryLoop(reason);
      this.recoveryState = 'needs-attention';
      fanLifecycleEvidence('lifecycle.self-heal-needs-attention', { generation: heal.context.generation, reason });
    };
    const retry = () => {
      if (!current()) { if (ownsTask()) this.cancelRecovery('self-heal-superseded'); return; }
      // A known refusal consumed the last write opportunity. Do not schedule
      // reads or another startup that cannot submit any control. Unknown write
      // results still need their remaining read-only reconciliation budget.
      if (!heal.observeOnly && heal.writesLeft <= 0) { attention('write-budget-exhausted'); return; }
      // Fast failures must not exhaust a 30s episode in its first 4s. Grant
      // one slow observation stage, sharing the original deadline/write budget.
      // Unknown writes remain observe-only; no steady-state poller is added.
      if (heal.probesLeft <= 0 && heal.probeLimit === 5 && monotonicNowMs() < heal.deadlineAt) {
        heal.probesLeft = 5;
        heal.probeLimit = 10;
      }
      if (heal.probesLeft <= 0 || monotonicNowMs() >= heal.deadlineAt) { attention('budget-exhausted'); return; }
      this.recoveryState = 'queued';
      this.scheduleRecoveryTick(Math.min(this.nextRecoveryBackoff(), Math.max(0, heal.deadlineAt - monotonicNowMs())));
    };
    if (heal.startupRequired && ownsTask() && !current()
        && this.adoptConfirmedExitForManualControl(heal.context, this.process)) heal.session = this.sessionGeneration;
    if (!current()) { if (ownsTask()) this.cancelRecovery('self-heal-superseded'); return; }
    if (!heal.observeOnly && heal.writesLeft <= 0) { attention('write-budget-exhausted'); return; }
    if (heal.probesLeft <= 0 || monotonicNowMs() >= heal.deadlineAt) { attention('budget-exhausted'); return; }
    heal.probesLeft -= 1;
    this.recoveryAttempts += 1;
    this.recoveryState = 'recovering';
    let writeAttempted = false;
    let startupAttempted = false;
    const assertWakeCurrent = heal.context.requirePublishedWake
      ? () => this.requirePublishedWakeForWrite(heal.context.generation, heal.context.intentRevision) : undefined;
    const writeCurve = async (curve: readonly FanNode[]) => {
      if (heal.writesLeft <= 0) { attention('write-budget-exhausted'); return; }
      await this.enqueue(async () => {
        if (!current() || readEpoch !== this.heartbeatEpoch || monotonicNowMs() >= heal.deadlineAt) return;
        if (assertWakeCurrent) await assertWakeCurrent();
        if (!current() || readEpoch !== this.heartbeatEpoch || monotonicNowMs() >= heal.deadlineAt) return;
        // Original cold Open owns one session increment. An unrelated increment
        // is still a superseding boundary, never a reason to trust a late write.
        const expectedSession = this.sessionGeneration + (this.opened ? 0 : 1);
        heal.writesLeft -= 1;
        writeAttempted = true;
        heal.preparationPath = undefined;
        heal.acquireOfferFinalized = false;
        const ownsWriteSession = () => ownsTask() && this.sessionGeneration === expectedSession
          && this.process === heal.context.hostProcess && this.isAdmissionContextCurrent(heal.context);
        let applied: FanState;
        try {
          applied = await this.applyMutation(cloneFanNodes(curve), heal.context.intentRevision, heal.context, assertWakeCurrent);
          this.assertControlWriteCompletionCurrent(applied);
        }
        catch (error) {
          // A successful original Open may advance our own session before an
          // Enable acknowledgement is lost. Keep that exact identity for reads,
          // so reconciliation remains possible without repeating the write.
          if (ownsWriteSession()) {
            heal.session = this.sessionGeneration;
            // The public guard runs before Enable; a refused write used no slot.
            if (error instanceof FanAutomaticNativeWakePending) heal.writesLeft += 1;
          }
          throw error;
        }
        if (!ownsWriteSession()) return;
        heal.session = this.sessionGeneration;
        this.completedRecoveryWrite = { generation: heal.context.generation, intentRevision: heal.context.intentRevision,
          hostSession: this.coordinatorSession, session: this.sessionGeneration,
          process: this.process, epoch: this.heartbeatEpoch, curve: this.activeCurve, response: applied };
        this.settleRecoveryTaskIfAny('self-heal-curve-written');
        fanLifecycleEvidence('lifecycle.self-heal-completed', { generation: heal.context.generation, mode: 'retry-safe' });
      });
      retry();
    };
    try {
      if (heal.context.requestCurrent) await this.requireControlRequestCurrent(heal.context);
      // Native readiness is independent of an OEM physical acknowledgement.
      // A failed rearm may leave local resuming; current native Ready allows
      // bounded reads there, never replay or startup without retirement proof.
      // Missing either software snapshot remains unknown, never permission to write.
      const native = await this.observeSelfHealRead(heal, 1000, timeoutMs => this.readNativePowerState(timeoutMs));
      if (heal.context.requestCurrent) await this.requireControlRequestCurrent(heal.context);
      if (!current()) { retry(); return; }
      if (readEpoch !== this.heartbeatEpoch) { retry(); return; }
      // The lifecycle successor accepts only positive power generations.
      if (native && Number.isSafeInteger(native.generation) && native.generation > 0
          && native.generation >= heal.context.generation
          && (!heal.context.requirePublishedWake || native.generation > heal.context.generation)
          && (native.generation > heal.context.generation || native.phase === 'suspending'
            || native.phase === 'suspended' || native.phase === 'resuming' || (this.isSleepWindow() && !heal.startupRequired && !observeReadyWake))) {
        // A missed real power edge belongs to the existing lifecycle owner.
        // Retire this episode; do not wait on the old generation or issue a
        // second Close from this read-only observation.
        this.synchronizeObservedPowerSnapshot(native);
        // State/display subscribers may have cancelled or replaced this owner.
        if (!ownsTask()) return;
        this.noteRecoveryIntentPending('self-heal-observed-power-transition', this.powerGeneration, false, undefined,
          { requirePublishedWake: true });
        return;
      }
      if (!native || native.generation !== heal.context.generation || native.phase !== 'ready'
          || native.hardwareWritesAllowed !== true || (this.isSleepWindow() && !heal.startupRequired && !observeReadyWake)
          || (heal.context.requirePublishedWake && !this.hasNativeFanWake(native, heal.context.generation))) { retry(); return; }
      if (monotonicNowMs() >= heal.deadlineAt) { attention('deadline'); return; }
      const exactExitPendingStart = heal.startupRequired && this.process === null && heal.retiredOwner !== undefined
        && heal.retiredOwner === this.lastExitedProcess;
      // http.request already allows another 1000ms for IPC completion.
      const remote = exactExitPendingStart ? null : await this.observeSelfHealRead(heal, RESUME_WAIT_MIN_PROBE_TIMEOUT_MS,
        timeoutMs => this.adapter.getState(timeoutMs, 'background-recovery'), 1000);
      if (heal.context.requestCurrent) await this.requireControlRequestCurrent(heal.context);
      if (!current()) { retry(); return; }
      if (readEpoch !== this.heartbeatEpoch) { retry(); return; }
      if (monotonicNowMs() >= heal.deadlineAt) { attention('deadline'); return; }
      // A failed heartbeat can retire only the source transport, leaving the
      // authenticated Host alive. Require the original generation's exact
      // auto-return + close proof. No lost acknowledgement or general fault
      // can trigger this path. The existing lifecycle rechecks Native before Open.
      if (remote && heal.retiredHeartbeatSource !== undefined && heal.context.generation > 0
          && heal.retiredHeartbeatSource === this.sourceSessionGeneration
          && remote.sourceFanAutomaticReturned === true && remote.hardwareWritesObserved === true
          && this.retiredSourceSessionNeedsOpen(remote, heal.context.generation)
          && this.lease === null && this.desiredCurve?.length && !this.isSleepWindow()
          && (this.sourceHeartbeatReopen?.generation !== heal.context.generation
            || this.sourceHeartbeatReopen.intent !== heal.context.intentRevision)) {
        this.sourceHeartbeatReopen = { generation: heal.context.generation, intent: heal.context.intentRevision };
        this.noteRecoveryIntentPending('heartbeat-source-return-confirmed', heal.context.generation);
        return;
      }
      // No feedback alone never authorizes replay. A terminal owner that has
      // actually retired HC can instead take the original exact-exit startup.
      // Keep the same deadline/budgets and permit only one such replacement.
      // Proven resource retirement also applies to a known unsubmitted retry
      // or a newer explicit curve; the preceding failure class is not a gate.
      if (!heal.retiredOwner && heal.writesLeft > 0 && remote
          && (remote.state === 'Stopped' || remote.state === 'FaultLocked' || remote.state === 'ListenerFaultLocked')
          && hasRetiredFanResourceBoundary(remote) && remote.lease === null && !hasBlockingFanTransition(remote)) {
        heal.retiredOwner = this.process!;
        heal.startupRequired = true;
        heal.observeOnly = false;
      }
      if (heal.startupRequired && !heal.observeOnly) {
        if (remote?.hcCloseCleanupPending === true) { retry(); return; }
        // A completed process-close receipt can honestly retain generation 0
        // and unknown OEM ownership. It is startup evidence, never a write grant.
        // Reuse the original authenticated startup + exact-exit owner, which
        // rechecks every permission instead of promoting this observed snapshot.
        const context = { ...heal.context, action: 'apply' };
        startupAttempted = true;
        await this.enqueueManualControlStartup(context, async () => {
          if (context.requestCurrent) await this.requireControlRequestCurrent(context);
          if (assertWakeCurrent) await assertWakeCurrent();
          this.assertSelfHealStartupCurrent(heal);
          // The accepted retirement belongs to this process object. Preserve
          // it through the queue; a later read must not reopen the old writer.
          if (heal.retiredOwner && this.process === heal.retiredOwner) this.closedHostAwaitingExit = true;
          return this.startInternal(
            { manualRecovery: true, reason: 'pending-cleanup-self-heal' }, true, context,
            this.controlCancellationRevisionValue, heal, assertWakeCurrent);
        });
        if (context.requestCurrent) await this.requireControlRequestCurrent(context);
        if (!ownsTask() || context.hostProcess !== this.process || !this.isAdmissionContextCurrent(context)) return;
        heal.context = context;
        heal.session = this.sessionGeneration;
        heal.startupRequired = false;
        const curve = this.desiredCurve;
        if (!curve?.length) { this.cancelRecovery('self-heal-no-curve'); return; }
        await writeCurve(curve);
        return;
      }
      if (!remote) { retry(); return; }
      if (heal.observeOnly && heal.preparationPath) {
        // Recover only this session's original Open. A readable listener alone
        // never proves a delayed Open or permits another Open request.
        const origin = this.explicitOpenOrigin;
        if (heal.preparationPath === '/api/open' && origin) this.acknowledgeOriginalHcOpen(remote, origin);
        if (heal.preparationPath === '/api/open' && remote.openEventsCalled === false
            && this.ownOriginalHcOpenNeedsCompletion(remote, heal.context.generation)) {
          await this.enqueue(async () => {
            if (!current() || readEpoch !== this.heartbeatEpoch || monotonicNowMs() >= heal.deadlineAt) return;
            const native = await this.observeSelfHealRead(heal, 1000, timeoutMs => this.readNativePowerState(timeoutMs));
            if (heal.context.requestCurrent) await this.requireControlRequestCurrent(heal.context);
            if (!current() || readEpoch !== this.heartbeatEpoch || monotonicNowMs() >= heal.deadlineAt
                || native?.generation !== heal.context.generation || native.phase !== 'ready' || native.hardwareWritesAllowed !== true
                || (heal.context.requirePublishedWake && !this.hasNativeFanWake(native, heal.context.generation))) return;
            // After submission an unknown Events result must also be observed,
            // never sent twice merely because its response disappeared.
            heal.preparationPath = '/api/open-events';
            try {
              const events = await this.adapter.openEvents();
              if (heal.context.requestCurrent) await this.requireControlRequestCurrent(heal.context);
              if (!current() || readEpoch !== this.heartbeatEpoch || monotonicNowMs() >= heal.deadlineAt) return;
              this.bindExplicitHcOpen(events, heal.context.generation);
              this.syncRemoteSessionState(events);
            }
            catch (error) {
              if (error instanceof FanApiError && error.errorCode === 'HC_OPERATION_BUSY') heal.preparationPath = '/api/open';
              throw error;
            }
          });
          retry();
          return;
        }
        if (this.hasCurrentOriginalHcOpenOrigin(heal.context.generation))
          this.bindExplicitHcOpen(remote, heal.context.generation);
      }
      const evidence = this.snapshotGenerationEvidence(remote);
      if (evidence.freshness !== 'current') { retry(); return; }
      const unsupported = unsupportedFanControlError(remote);
      if (unsupported) throw unsupported;
      if (heal.context.requestCurrent) await this.requireControlRequestCurrent(heal.context);
      this.syncRemoteSessionState(remote, evidence);
      // Display subscribers can retire this read or install a newer recovery owner.
      if (!current() || readEpoch !== this.heartbeatEpoch) { retry(); return; }
      const curve = this.desiredCurve;
      if (!curve?.length) { this.cancelRecovery('self-heal-no-curve'); return; }
      const remoteCurve = remote.activeCurve;
      const confirmed = this.remoteFanControlHealthy(remote, evidence)
        && this.hasReplayReuseWriteEvidence(remote.lastControlWriteEvidence)
        && Array.isArray(remoteCurve) && remoteCurve.length === curve.length
        && remoteCurve.every((node, i) => node && typeof node === 'object'
          && node.tempC === curve[i].tempC && node.dutyPercent === curve[i].dutyPercent);
      if (confirmed) {
        // Lost acknowledgement, already applied: resume maintenance with zero
        // Open/Close/enable replay. This remains software, not physical RPM proof.
        this.activeCurve = cloneFanNodes(curve);
        this.rememberActiveCurveReceipt(remote);
        this.setState('ready');
        // State observers can advance sleep/OFF before maintenance is resumed.
        if (!current() || readEpoch !== this.heartbeatEpoch) { retry(); return; }
        this.startHeartbeat();
        this.settleRecoveryTaskIfAny('self-heal-readback-confirmed');
        fanLifecycleEvidence('lifecycle.self-heal-completed', { generation: heal.context.generation, mode: 'readback' });
        return;
      }
      // A completed newer HC wake retires the old uncertain write's scope.
      // A wake notification alone, or the same attempt, cannot authorize replay.
      const endedRearm = heal.context.endedRearmAttempt !== undefined;
      const previousAttempt = heal.context.endedRearmAttempt ?? heal.context.supersededPowerAttempt;
      if (heal.observeOnly && previousAttempt !== undefined && heal.context.generation > 0
          && remote.powerOperationGeneration === heal.context.generation
          && remote.resumePhaseGeneration === heal.context.generation
          && remote.powerOperationStatus === 'completed' && typeof remote.powerOperationAttempt === 'number' && Number.isSafeInteger(remote.powerOperationAttempt)
          && remote.powerOperationAttempt > previousAttempt && remote.lease === null
          && ((remote.state === 'AwaitingControl' && remote.hardwareWritesEnabled === false)
            || (remote.state === 'Ready' && (remote.hardwareWritesEnabled === true
              || (endedRearm && remote.hardwareWritesEnabled === false && remote.controlAccepting === true))))
          && this.remoteControlAdmissible(remote, evidence)) {
        const startup = endedRearm ? { isCurrent: heal.context.requestCurrent, bootContext: heal.context.requestBootContext } : undefined;
        this.noteRecoveryIntentPending('self-heal-newer-host-wake', this.powerGeneration, false, startup,
          heal.context.requirePublishedWake ? { requirePublishedWake: true } : undefined);
        return;
      }
      // A lost or definitively refused acquire is not an uncertain curve write. Only the
      // existing recovery owner can try it once more after this same awake
      // Host confirms it is idle. Host AcquireControl still rejects a held
      // lease, including one acquired after this read by the original request.
      const idleAfterAcquire = heal.preparationPath === '/api/acquire-control'
        && (heal.context.action === 'recovery-self-heal'
          || (heal.acquireOfferFinalized && heal.context.requirePublishedWake))
        && evidence.freshness === 'current' && remote.powerState === 'On'
        && remote.state === 'AwaitingControl' && remote.openCalled === true && remote.openEventsCalled === true
        && remote.lease === null && this.lease === null && remote.hardwareWritesEnabled === false;
      if (heal.observeOnly && heal.preparationPath && this.remoteControlAdmissible(remote, evidence)
          && (heal.preparationPath !== '/api/acquire-control' || idleAfterAcquire
            || (this.lease && remote.lease?.leaseId === this.lease.leaseId)))
        heal.observeOnly = false;
      if (heal.observeOnly || !this.remoteControlAdmissible(remote, evidence)) { retry(); return; }
      await writeCurve(curve);
    } catch (error) {
      if (error instanceof FanControlRequestExpired) {
        await this.retireControlRequest(heal.context);
        if (ownsTask()) this.cancelRecovery("self-heal-request-owner-retired");
        return;
      }
      if (error instanceof FanAutomaticNativeWakePending && startupAttempted && ownsTask()
          && this.process === null && heal.retiredOwner === heal.context.hostProcess) {
        const stoppedContext = { ...heal.context, action: 'apply' };
        if (this.adoptConfirmedExitForManualControl(stoppedContext, null)) {
          // The exact old Host is gone; resume this same startup after regrant.
          heal.context = stoppedContext;
          heal.session = this.sessionGeneration;
          retry();
          return;
        }
      }
      if (!current()) {
        if (startupAttempted && ownsTask()) attention('startup-unconfirmed');
        else retry();
        return;
      }
      const mode = controlSelfHealMode(error);
      // A submitted write stays uncertain even when its reply crosses a wake.
      // Retain read-only reconciliation before the old-epoch early return.
      if ((writeAttempted || startupAttempted) && mode === 'observe-only') {
        heal.observeOnly = true;
        heal.preparationPath = unconfirmedFanPreparationPath(error);
        heal.acquireOfferFinalized = error instanceof FanApiError && error.acquireOfferFinalized;
        if (writeAttempted && readEpoch === this.heartbeatEpoch) {
          heal.context.failedMutationEpoch = readEpoch;
          heal.context.failedMutationSession = heal.session;
        }
        heal.startupRequired = false;
      }
      // The old reply cannot quarantine a newer wake epoch. Let the existing
      // bounded tick observe its current native facts and hand off normally.
      if (readEpoch !== this.heartbeatEpoch) { retry(); return; }
      if (isTerminalFanControlRefusal(error)) {
        this.parkTerminalControlRefusal(heal.context.intentRevision, heal.context.generation,
          heal.context.hostProcess ?? null, readEpoch, error);
        return;
      }
      // State GET timeouts are read-only. They do not turn a known refused
      // control request into an uncertain hardware write.
      if (isExternalFanControlConflict(error) || (error instanceof FanApiError && (error.status === 401 || error.status === 403))
          || (isNonRetryableControlError(error) && mode === null)) { attention('terminal-refusal'); return; }
      if (error instanceof FanApiError && error.errorCode === 'HC_CLOSE_PENDING') {
        heal.startupRequired = true;
        // Slow HC cleanup gets low-frequency reads through the original 30s
        // deadline. Grant the extra five probes once, never on every error.
        if (heal.probeLimit === 5) { heal.probesLeft += 5; heal.probeLimit = 10; }
      }
      retry();
    }
  }

  private nextRecoveryBackoff(): number {
    // R6 §P1：runRecoveryTick 每轮**起始**自增一次 attempts，故退避索引取 attempts-1，
    // 使「登记后首轮 250ms → 失败后 500ms」的节奏与 RECOVERY_BACKOFF_MS 一致。
    const index = Math.min(Math.max(0, this.recoveryAttempts - 1), RECOVERY_BACKOFF_MS.length - 1);
    return RECOVERY_BACKOFF_MS[index];
  }

  private scheduleRecoveryTick(delayMs: number): void {
    if (this.recoveryRetryTimer) return;
    // R6 §P1：定时器回调捕获当前 owner token；真正执行仍走唯一 recoveryTask 串行链，
    // 到执行时 token 已变（close/disable/新曲线）则旧 tick 自动失效，绝不写入。
    const token = this.recoveryToken;
    const timer = setTimeout(() => {
      this.recoveryRetryTimer = null;
      this.launchRecoveryTick(token);
    }, Math.max(0, delayMs));
    (timer as unknown as { unref?: () => void }).unref?.();
    this.recoveryRetryTimer = timer;
  }

  private stopRecoveryLoop(reason: string): void {
    this.cancelSelfHealRead();
    if (this.recoveryRetryTimer) {
      clearTimeout(this.recoveryRetryTimer);
      this.recoveryRetryTimer = null;
    }
    if (this.recoveryIntent) {
      fanDiagnosticLog('lifecycle.recovery-loop-stopped', {
        reason, generation: this.recoveryIntent.generation, recoveryState: this.recoveryState,
      });
    }
  }

  /** [LIFECYCLE:FAN:CANCEL] close/disable/取代本任务时清定时器与意图、推进 token；
   * 旧 await 返回仍须核验身份/代次/意图，不能复活已取消控制；本动作不证明硬件已交还。 */
  private cancelRecovery(reason: string): void {
    const generation = this.recoveryIntent?.generation ?? null;
    this.stopRecoveryLoop(reason);
    if (generation !== null) fanDiagnosticLog('lifecycle.recovery-cancelled', { reason, generation });
    this.recoveryIntent = null;
    this.pendingCrashWake = null;
    this.recoveryAttempts = 0;
    this.recoveryState = 'cancelled';
    // R6 §P1：取消即递增 owner 世代，跨 await 的旧 tick 在下一个复核点自行退出。
    this.recoveryToken += 1;
  }

  /** [LIFECYCLE:FAN:SETTLE] 本代写入成功或确认无最新曲线后收敛恢复 owner，撤旧 tick；
   * 结束恢复不等于 OEM 物理交还，交还证据继续由原路线独立结算。 */
  private settleRecoveryTaskIfAny(reason = 'settled'): void {
    this.cancelSelfHealRead();
    if (this.recoveryRetryTimer) {
      clearTimeout(this.recoveryRetryTimer);
      this.recoveryRetryTimer = null;
    }
    // R6 §P1：先递增 owner 世代，使并发在途的旧 tick 立即失效，再清意图。
    this.recoveryToken += 1;
    if (!this.recoveryIntent) return;
    fanDiagnosticLog('lifecycle.recovery-controlled', {
      reason, generation: this.recoveryIntent.generation, attempts: this.recoveryAttempts,
    });
    this.recoveryIntent = null;
    this.recoveryAttempts = 0;
    this.recoveryState = 'controlled';
    this.schedulePowerLineReplay();
  }

  /**
   * FAN-938 R6.1 §3：Host 进程丢失时的**安全重建**。绝不直接 spawn 第二个硬件 writer：
   * 复用既有 `startInternal`（`assertReachableBeforeShortCircuit` 可达性续证 + 有界等待旧
   * 进程退出 → `launcher.start` → `recoverPreviousHost` fail-closed 核验旧实例身份/退出）。
   * 整个过程串到渲染侧操作队列，与 apply/close/disable 串行；成功后由既有 rearm/apply 走
   * 重新认证、Open/OpenEvents、申请本代控制并应用最新曲线。失败原样抛出，由本轮 owner
   * 的 catch 统一分类（瞬态退避 / 终态 needs-attention），不在此吞成成功。
   */
  private async ensureHostForRecovery(token: number, generation: number): Promise<void> {
    try {
      const started = await this.enqueue(async () => {
        // 入队等待期间 close/disable/新睡眠到达 → 不再重建（token 已变/意图已清）。
        const intent = this.recoveryIntent;
        const current = () => token === this.recoveryToken && this.recoveryIntent === intent
          && this.powerGeneration === generation && !this.process;
        if (!intent || !current()) return false;
        const admitted = async () => {
          if (!current()) return false;
          const power = await this.readPowerSnapshotForSynchronization(1);
          return current() && !!power && power.known !== false && power.notificationPending !== true
            && power.generation === generation && power.phase === 'ready' && power.hardwareWritesAllowed === true
            && ((!intent.requirePublishedWake && power.physicalWakeObserved !== true) || power.resumeReady === true);
        };
        if (!intent.manual && !await admitted()) return false;
        fanDiagnosticLog('lifecycle.recovery-host-lost-rebuild', {
          generation, state: this.stateValue, recoveryState: this.recoveryState,
        });
        await this.startInternal(intent.startup ?? {}, true, undefined, this.controlCancellationRevisionValue,
          undefined, intent.manual ? undefined : async () => {
            if (!await admitted()) throw new FanAutomaticNativeWakePending('recovery-host-spawn');
          });
        return true;
      });
      if (!started) return;
    } catch (error) {
      fanDiagnosticLog('lifecycle.recovery-host-rebuild-failed', {
        generation, state: this.stateValue, error: describeUnknownError(error),
      });
      throw error;
    }
    fanLifecycleEvidence('lifecycle.recovery-host-rebuilt', {
      generation, pid: this.process?.pid ?? 0, state: this.stateValue,
    });
  }

  /**
   * R5 §3「保持控制意图和持续恢复」：单次准入超时/未就绪**不**结束恢复任务。
   * owner 每一轮最多做一次状态探测（经 rearmAfterWakeForControlAdmission）；达成本代
   * 设备写入许可后重开并应用既有曲线，否则按 250/500/1000/2000/5000 ms 退避继续。
   * 认证/外部 owner 这类不可自动高速重试的终态转 needs-attention，保留意图与手动入口。
   */
  private async runRecoveryTick(token: number): Promise<void> {
    const intent = this.recoveryIntent;
    // R6 §P1：执行入口即复核 owner 世代——旧 tick 在入队/唤醒后 token 已变则直接退出。
    // FAN-938 R6.1 §3：`!this.process` **不再**等同 no-intent。Host 进程丢失时意图与
    // enabled 仍在，必须转入安全重建（见下方 ensureHostForRecovery），不能静默
    // stopRecoveryLoop——否则页面停在"正在恢复"却永不重建 Host/重写曲线。
    if (token !== this.recoveryToken || !intent || !this.enabled || this.isDisabledState()) {
      this.stopRecoveryLoop('no-intent');
      return;
    }
    if (intent.startup?.isCurrent) {
      try { await this.requireStartupRequestCurrent(intent.startup); }
      catch { if (token === this.recoveryToken && this.recoveryIntent === intent) this.cancelRecovery('startup-owner-retired'); return; }
      if (token !== this.recoveryToken || this.recoveryIntent !== intent) return;
    }
    if (intent.selfHeal) {
      await this.runControlSelfHeal(token, intent.selfHeal);
      return;
    }
    // 新睡眠/唤醒代次：收敛到最新代次（保留用户意图），不直接取消。
    const latestGeneration = Math.max(0, Math.floor(this.powerGeneration));
    if (intent.wakeReadDeadline !== undefined && latestGeneration !== intent.generation) {
      this.cancelRecovery('committed-wake-observation-superseded');
      return;
    }
    if (latestGeneration > 0 && latestGeneration !== intent.generation) {
      intent.generation = latestGeneration;
      this.recoveryAttempts = 0;
    }
    const generation = intent.generation;
    this.recoveryState = 'recovering';
    // 每轮**只**自增一次尝试计数（旧实现未就绪分支与 catch 分支各加一次，导致双计数）。
    this.recoveryAttempts += 1;
    let recoveryIntentRevision = this.controlIntentRevisionValue;
    let recoveryEpoch = this.heartbeatEpoch;
    let writePowerReceipt: FanHostPowerReceipt | null = null;
    try {
      if (intent.wakeReadDeadline !== undefined) {
        const remaining = intent.wakeReadDeadline - monotonicNowMs();
        const native = remaining > 0 ? await this.readPowerSnapshotForSynchronization(1, remaining) : null;
        if (token !== this.recoveryToken || this.recoveryIntent !== intent || generation !== this.powerGeneration) return;
        if (!this.hasNativeFanWake(native, generation)) {
          if (!this.isFanWakeReadPending(native, generation, true) || monotonicNowMs() >= intent.wakeReadDeadline) {
            this.cancelRecovery('committed-wake-observation-ended');
          } else {
            this.recoveryState = 'queued';
            this.scheduleRecoveryTick(Math.min(this.nextRecoveryBackoff(), intent.wakeReadDeadline - monotonicNowMs()));
          }
          return;
        }
        delete intent.wakeReadDeadline;
        if (!this.coordinator.isWakeReady(generation)) this.observePowerBoundary('resume-ready', generation);
        this.publishWakeAdmission(generation);
        if (token !== this.recoveryToken || this.recoveryIntent !== intent || generation !== this.powerGeneration) return;
      }
      // FAN-938 R6.1 §3：Host 进程丢失 → 转入已有安全启动/旧实例核验路径，不静默停止 owner。
      // startInternal() 内部先 assertReachableBeforeShortCircuit（可达性续证 + 有界等待旧
      // 进程退出），再经 launcher.start → recoverPreviousHost **fail-closed**：旧实例仍活
      // 则拒绝 spawn；只有精确确认旧实例退出后才启动唯一新 Host 并重新握手。
      if (!this.process) {
        await this.ensureHostForRecovery(token, generation);
        // close/disable/新睡眠在重建 await 中到达：token 已变或意图已清 → 立即退出，不写旧曲线。
        if (token !== this.recoveryToken || !this.recoveryIntent) return;
        if (!this.process) {
          // 旧实例仍活 / 新 Host 启动或认证瞬态失败：保持意图，退避后重试，不丢控制意图。
          this.recoveryState = 'queued';
          this.scheduleRecoveryTick(this.nextRecoveryBackoff());
          return;
        }
      }
      if (!this.coordinator.isWakeReady(generation)) {
        const context = this.admissionContext('recover-owner', this.controlIntentRevisionValue, generation);
        context.manualRecovery = intent.manual;
        context.requirePublishedWake = !intent.manual && intent.requirePublishedWake;
        const adopted = await this.observeCurrentNativeWakeWithManualWait(context, intent.manual);
        if (token !== this.recoveryToken || !this.recoveryIntent) return;
        if (!adopted && !this.coordinator.isWakeReady(generation)) {
          // 仍未到真实唤醒边界：零设备写入，保持意图，退避后重试。
          this.recoveryState = 'queued';
          this.scheduleRecoveryTick(this.nextRecoveryBackoff());
          return;
        }
      }
      await this.enqueueWithManualNativeWakeWait(
        () => this.rearmAfterWakeForControlAdmission('recovery-owner', intent.manual, intent.startup), false);
      if (token !== this.recoveryToken || !this.recoveryIntent) return;
      if (!this.coordinator.isWakeReady(generation) || this.admittedPowerGeneration !== generation) {
        // rearm 只证明会话可接管，尚未取得本代写入许可：保持意图继续退避。
        this.recoveryState = 'queued';
        this.scheduleRecoveryTick(this.nextRecoveryBackoff());
        return;
      }
      const desired = this.desiredCurve;
      if (!desired) {
        // 无最新曲线：仅会话已就绪，按 no-work 收敛 owner（不写设备）。
        this.settleRecoveryTaskIfAny('no-curve');
        return;
      }
      // R6 §P1：**先写成功再收敛**。旧实现在写入前 settle，写入失败后再无人接手（1 次尝试 0 成功）。
      const intentRevision = this.controlIntentRevisionValue;
      const writeEpoch = this.heartbeatEpoch;
      await this.enqueue(async () => {
        // An explicit writer, close or newer sleep can finish while this owner
        // waits for the queue. Recheck at execution, not only before enqueue.
        if (token !== this.recoveryToken || !this.recoveryIntent
            || writeEpoch !== this.heartbeatEpoch
            || !this.isResumeReplayCurrent(generation, intentRevision)) return false;
        const latestCurve = this.desiredCurve;
        if (!latestCurve) return false;
        const receipt = this.observedHostPowerReceipt;
        if (receipt?.generation === generation && receipt.session === this.sessionGeneration
            && receipt.process === this.process && receipt.epoch === this.heartbeatEpoch) writePowerReceipt = receipt;
        recoveryIntentRevision = intentRevision;
        recoveryEpoch = writeEpoch;
        const context = this.admissionContext('recovery-owner-write', intentRevision, generation);
        context.requestCurrent = intent.startup?.isCurrent;
        context.requestBootContext = intent.startup?.bootContext;
        context.requestHadControlIntent = true;
        context.requestPreviousDesiredCurve = this.desiredCurve;
        const assertWakeWriteCurrent = !intent.manual && intent.requirePublishedWake
          ? () => this.requirePublishedWakeForWrite(generation, intentRevision) : undefined;
        if (assertWakeWriteCurrent) await assertWakeWriteCurrent();
        const response = await this.applyMutation(cloneFanNodes(latestCurve), intentRevision, context, assertWakeWriteCurrent);
        this.assertControlWriteCompletionCurrent(response);
        if (token === this.recoveryToken && this.recoveryIntent
            && this.isResumeReplayCurrent(generation, intentRevision)) {
          this.completedRecoveryWrite = {
            generation, intentRevision, hostSession: this.coordinatorSession,
            session: this.sessionGeneration, process: this.process, epoch: this.heartbeatEpoch,
            curve: this.activeCurve, response,
          };
          this.settleRecoveryTaskIfAny('curve-written');
        }
        return true;
      });
      if (token !== this.recoveryToken || !this.recoveryIntent) return;
      // A newer staged curve can arrive while the previous write awaits its
      // reply. If this owner still exists, its latest intent still needs work.
      this.recoveryState = 'queued';
      this.scheduleRecoveryTick(this.nextRecoveryBackoff());
    } catch (error) {
      if (token !== this.recoveryToken || !this.recoveryIntent) return;
      if (error instanceof FanControlRequestExpired) { this.cancelRecovery('startup-owner-retired'); return; }
      // A declared refusal belongs to its old wake; uncertain writes still reconcile.
      const oldRefusal = (recoveryEpoch !== this.heartbeatEpoch && isTerminalFanControlRefusal(error))
        || (error instanceof FanSupersededRearm && !this.currentSupersededRearm(error));
      const newerStagedIntent = recoveryEpoch === this.heartbeatEpoch && generation === this.powerGeneration
        && recoveryIntentRevision !== this.controlIntentRevisionValue
        && this.stagedControlIntentRevision === this.controlIntentRevisionValue;
      if (!oldRefusal && !newerStagedIntent && (isNonRetryableControlError(error) || isExternalFanControlConflict(error))) {
        // 终态：保留意图（recoveryActive=false）并等待下一次手动请求实际重查。
        this.stopRecoveryLoop('needs-attention');
        this.recoveryState = 'needs-attention';
        fanDiagnosticLog('lifecycle.recovery-needs-attention', {
          generation, error: describeUnknownError(error),
        });
        const failureContext = this.admissionContext('recovery-self-heal', recoveryIntentRevision, generation);
        if (error instanceof FanSupersededRearm) {
          failureContext.requestCurrent = intent.startup?.isCurrent;
          failureContext.requestBootContext = intent.startup?.bootContext;
        }
        failureContext.requirePublishedWake = !intent.manual && intent.requirePublishedWake;
        // A Host refusal can be the first evidence of public retirement. The
        // old authenticated attempt is still needed even before a local edge.
        const publicPowerRetired = failureContext.requirePublishedWake && error instanceof FanApiError
          && error.errorCode === 'FAN_PUBLIC_POWER_SUPERSEDED' && !error.acquireOfferFinalized;
        if (writePowerReceipt && (publicPowerRetired || writePowerReceipt.epoch !== this.heartbeatEpoch)
            && writePowerReceipt.process === this.process && writePowerReceipt.session === this.sessionGeneration
            && writePowerReceipt.generation === generation) failureContext.supersededPowerAttempt = writePowerReceipt.attempt;
        this.retainControlForSelfHeal(failureContext, this.desiredCurve ?? undefined, error);
        return;
      }
      // 瞬态失败（含 POWER_RESUMING）保留意图继续退避。
      this.recoveryState = 'queued';
      this.scheduleRecoveryTick(this.nextRecoveryBackoff());
    }
  }

  /** R6 §P1：把每个 tick 串到唯一 recoveryTask 上执行，绝不并发。 */
  private launchRecoveryTick(token: number): void {
    const run = () => this.runRecoveryTickGuarded(token);
    this.recoveryTask = this.recoveryTask.then(run, run);
  }

  private async runRecoveryTickGuarded(token: number): Promise<void> {
    if (token !== this.recoveryToken || !this.recoveryIntent) return;
    try {
      await this.runRecoveryTick(token);
    } catch (error) {
      fanDiagnosticLog('lifecycle.recovery-tick-unexpected-error', { error: describeUnknownError(error) });
    }
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.operation.then(work, work);
    this.operation = next.then(() => undefined, () => undefined);
    return next;
  }

  private waitForAdmissionDelay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.admissionWaitCancellations.delete(done); resolve(); };
      const timer = setTimeout(done, Math.max(1, ms));
      this.admissionWaitCancellations.add(done);
    });
  }

  /** Bound only a read observer; native/Host work keeps its own lifetime. */
  private async observeAdmissionRead<T>(read: () => Promise<T>, timeoutMs: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel!: () => void;
    const stopped = new Promise<null>((resolve) => {
      cancel = () => resolve(null);
      timer = setTimeout(cancel, timeoutMs);
    });
    this.admissionWaitCancellations.add(cancel);
    try {
      return await Promise.race([read(), stopped]);
    } finally {
      clearTimeout(timer);
      this.admissionWaitCancellations.delete(cancel);
    }
  }

  private async readManualNativeWaitSnapshot(timeoutMs: number): Promise<PowerLifecycleState | null> {
    const snapshot = await this.observeAdmissionRead(() => this.readNativePowerState(timeoutMs).catch(() => null), timeoutMs);
    // Native's changing-context reply has no generation to compare.
    return snapshot?.known === false ? null : snapshot;
  }

  private async waitForManualNativeWriteBoundary(context: FanAdmissionContext): Promise<void> {
    const deadline = context.deadlineAt ?? (context.deadlineAt = monotonicNowMs() + this.resumeWaitDeadlineMs);
    const request = this.nativeResumeRequests[0];
    const waitingForEvidence = request?.generation === context.generation
      && request.intentRevision === context.intentRevision && request.awaitingWakeEvidence === true;
    let interval = RESUME_WAIT_MIN_INTERVAL_MS;
    for (;;) {
      this.assertAdmissionContextCurrent(context, 'manual-native-wait');
      const remaining = deadline - monotonicNowMs();
      if (remaining <= 0) throw new Error('FAN_MANUAL_NATIVE_WAIT_DEADLINE');
      // One transient read at a time, with backoff; never create an awake poller.
      await this.waitForAdmissionDelay(Math.min(interval, remaining));
      this.assertAdmissionContextCurrent(context, 'manual-native-wait-delay');
      const budget = deadline - monotonicNowMs();
      if (budget <= 0) throw new Error('FAN_MANUAL_NATIVE_WAIT_DEADLINE');
      const native = await this.readManualNativeWaitSnapshot(Math.max(1, Math.floor(Math.min(1000, budget))));
      this.assertAdmissionContextCurrent(context, 'manual-native-wait-probe');
      if (monotonicNowMs() >= deadline) throw new Error('FAN_MANUAL_NATIVE_WAIT_DEADLINE');
      if (native) {
        if (native.generation !== context.generation || native.phase === 'suspending')
          throw new Error('FAN_MANUAL_WAKE_NOT_READY:changed-native-boundary');
        // A pending notification can leave this Fan generation in its last
        // suspended phase until the common owner settles the notification.
        if (native.notificationPending !== true) {
          if (native.phase === 'ready' && native.hardwareWritesAllowed === true) return;
          // A current wake witness can allow Native to start a Close that no
          // automatic owner started. Reenter IPC; the witness grants no write.
          if (waitingForEvidence && native.phase === 'resuming'
              && (native.resumeReady === true || native.physicalWakeObserved === true)) return;
          if (native.phase !== 'resuming' && !(waitingForEvidence && native.phase === 'suspended'))
            throw new Error('FAN_MANUAL_WAKE_NOT_READY:changed-native-boundary');
        }
      }
      interval = Math.min(RESUME_WAIT_MAX_INTERVAL_MS, interval * 2);
    }
  }

  private async continueManualNativeWakeAfterBoundary(context: FanAdmissionContext): Promise<void> {
    await this.waitForManualNativeWriteBoundary(context);
    const entry = this.nativeResumeRequests[0];
    if (entry?.powerRetry === 'waiting' && entry.generation === context.generation
        && entry.intentRevision === context.intentRevision) entry.powerRetry = 'ready';
  }

  private async observeCurrentNativeWakeWithManualWait(context: FanAdmissionContext, manual: boolean): Promise<boolean> {
    for (;;) {
      try { return await this.observeCurrentNativeWakeForControl(context, manual); }
      catch (error) {
        if (!(error instanceof FanManualNativeWakePending)) throw error;
        await this.continueManualNativeWakeAfterBoundary(error.context);
      }
    }
  }

  private async enqueueWithManualNativeWakeWait<T>(work: () => Promise<T>, queued = true): Promise<T> {
    let pendingContext: FanAdmissionContext | null = null;
    let deadline: number | undefined;
    for (;;) {
      try {
        const resume = async () => {
          if (pendingContext) {
            this.assertAdmissionContextCurrent(pendingContext, 'manual-native-wait-queue-entry');
            if (deadline !== undefined && monotonicNowMs() >= deadline)
              throw new Error('FAN_MANUAL_NATIVE_WAIT_DEADLINE');
          }
          return work();
        };
        return await (queued ? this.enqueue(resume) : resume());
      } catch (error) {
        if (!(error instanceof FanManualNativeWakePending)) throw error;
        pendingContext = error.context;
        deadline ??= pendingContext.deadlineAt ?? monotonicNowMs() + this.resumeWaitDeadlineMs;
        pendingContext.deadlineAt = Math.min(deadline, pendingContext.deadlineAt ?? deadline);
        // The queued operation has settled. OFF/new curve/sleep need not wait
        // for native's existing async Close worker to finish before cancelling.
        await this.continueManualNativeWakeAfterBoundary(pendingContext);
      }
    }
  }

  private assertStartupCancellationCurrent(revision: number): void {
    if (revision !== this.controlCancellationRevisionValue)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:start-cancelled');
  }

  private assertStartUpgradeCurrent(intent: Pick<FanAdmissionContext, 'intentRevision' | 'generation'>): void {
    if (!this.enabled || this.isDisabledState() || intent.intentRevision !== this.controlIntentRevisionValue
        || intent.generation !== this.powerGeneration)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:start-upgrade');
  }

  private async enqueueOwnedStartup(options: FanHostStartOptions, logBegin = false,
    upgradeIntent?: Pick<FanAdmissionContext, 'intentRevision' | 'generation'>): Promise<FanDeviceGateResult> {
    // OFF/Close can arrive before this work reaches the queue or while a read
    // waits. Capture submission ownership, not whichever revision exists later.
    const cancellationRevision = this.controlCancellationRevisionValue;
    const startup = this.enqueueWithManualNativeWakeWait(async () => {
      this.assertStartupCancellationCurrent(cancellationRevision);
      if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      this.assertStartupCancellationCurrent(cancellationRevision);
      if (upgradeIntent) this.assertStartUpgradeCurrent(upgradeIntent);
      if (logBegin) fanDiagnosticLog('lifecycle.start-begin', {
        state: this.state,
        manualRecovery: options.manualRecovery === true,
        reason: options.reason ?? null,
      });
      const gate = await this.startInternal(options, true, undefined, cancellationRevision);
      return { gate, process: this.process, session: this.sessionGeneration };
    });
    this.intentRecoveryStartup = startup;
    try { return (await startup).gate; }
    finally { if (this.intentRecoveryStartup === startup) this.intentRecoveryStartup = null; }
  }

  private async requireStartupRequestCurrent(options: FanHostStartOptions): Promise<void> {
    if (!options.isCurrent) return;
    let accepted = false; try { accepted = await options.isCurrent(); } catch { /* expired or unreadable owner */ }
    if (!accepted) throw new FanControlRequestExpired();
  }

  async start(options: FanHostStartOptions = {}): Promise<FanDeviceGateResult> {
    if (options.publishedWakeGeneration !== undefined) {
      // Share the operation queue, not the manual start result or authority.
      // A revoked public grant must not consume the next explicit click.
      return this.enqueueOwnedStartup(options, true, {
        generation: options.publishedWakeGeneration, intentRevision: this.controlIntentRevisionValue,
      });
    }
    if (options.isCurrent) {
      const requestCurrent = options.isCurrent;
      const cancellation = this.controlCancellationRevisionValue, revision = this.controlIntentRevisionValue;
      const generation = this.powerGeneration;
      const localCurrent = () => {
        this.assertStartupCancellationCurrent(cancellation);
        if (generation !== this.powerGeneration || revision !== this.controlIntentRevisionValue)
          throw new FanControlRequestExpired();
      };
      const context = captureBootPreferenceWrite({origin:'boot-mode',bootContext:options.bootContext}).bootContext;
      const submitted = {...options, bootContext:context, isCurrent:async () => {
        localCurrent(); const accepted = await requestCurrent(); localCurrent(); return accepted;
      }};
      // Keep ordinary startPromise sharing independent. Both kinds use the same
      // operation queue; a new manual owner never inherits an expired scene's refusal.
      return this.enqueueOwnedStartup(submitted, true);
    }
    if (options.manualRecovery === true) this.nativeIntentReattachmentRevoked = false;
    if (this.startPromise) {
      const inFlight = this.startPromise;
      const startedStagedIntent = this.startPromiseBoundary?.stagedIntentRevision;
      const sameManualBoundary = this.startPromiseManualRecovery
        && this.startPromiseBoundary?.cancellationRevision === this.controlCancellationRevisionValue
        && this.startPromiseBoundary?.generation === this.powerGeneration;
      if (!options.manualRecovery) return inFlight;
      const intent = { intentRevision: this.controlIntentRevisionValue, generation: this.powerGeneration };
      if (sameManualBoundary) {
        try { return await inFlight; }
        catch (error) {
          // A distinct accepted staged request owns its next admission after failure.
          // Unchanged intent still shares the original refusal and successful startup.
          const newerStagedIntent = startedStagedIntent !== undefined
            && startedStagedIntent !== this.stagedControlIntentRevision
            && this.stagedControlIntentRevision === intent.intentRevision;
          if (!newerStagedIntent && (!(error instanceof Error) || !error.message.startsWith('FAN_CONTROL_INTENT_SUPERSEDED:'))) throw error;
          this.assertStartUpgradeCurrent(intent);
        }
      }
      // An ordinary startup or a manual startup from before OFF/Close/new power
      // cannot own this new manual request. Wait for that exact owner to settle,
      // then queue one current pass. Repeated requests at the same boundary
      // still share the existing promise; no parallel startup is admitted.
      if (!this.startUpgradePromise || this.startUpgradeIntent?.intentRevision !== intent.intentRevision
          || this.startUpgradeIntent?.generation !== intent.generation) {
        const upgrade = inFlight.catch(() => undefined).then(() => {
          this.assertStartUpgradeCurrent(intent);
          // FAN-941: another ordinary start can already own startPromise here.
          // Re-entering start() would then join this same upgrade promise and
          // wait on itself forever. Keep the explicit pass on the existing
          // serialized queue; startInternal rechecks the live Host before any
          // launch or HC admission. Never create a second startup owner.
          return this.enqueueOwnedStartup({
            manualRecovery: true,
            reason: options.reason ?? 'manual-start-upgrade',
          }, false, intent);
        });
        this.startUpgradePromise = upgrade;
        this.startUpgradeIntent = intent;
      }
      const upgrade = this.startUpgradePromise;
      try {
        return await upgrade;
      } finally {
        if (this.startUpgradePromise === upgrade) {
          this.startUpgradePromise = null;
          this.startUpgradeIntent = null;
        }
      }
    }
    // Single queued start: share its exact process/session receipt with a
    // first manual mutation that arrived before the launcher established a PID.
    const pending = this.enqueueOwnedStartup(options, true);
    this.startPromise = pending;
    this.startPromiseManualRecovery = options.manualRecovery === true;
    this.startPromiseBoundary = {
      cancellationRevision: this.controlCancellationRevisionValue,
      generation: this.powerGeneration,
      stagedIntentRevision: this.stagedControlIntentRevision,
    };
    try {
      return await pending;
    } finally {
      if (this.startPromise === pending) {
        this.startPromise = null;
        this.startPromiseManualRecovery = false;
        this.startPromiseBoundary = null;
      }
    }
  }

  private manualUnboundHcSessionNeedsRestart(
    remote: FanState, generationEvidence?: FanSnapshotGenerationEvidence,
  ): boolean {
    const evidence = generationEvidence ?? this.snapshotGenerationEvidence(remote);
    return evidence.generation === 0 && evidence.freshness === 'stale'
      && this.isUnleasedOriginalHcOpen(remote)
      && !this.hasCurrentOriginalHcOpenOrigin(this.powerGeneration);
  }

  private async restartUnboundHcSessionForManualControl(options: FanHostStartOptions, allowRestart: boolean, controlContext?: FanAdmissionContext, selfHealOwner?: FanControlSelfHeal): Promise<FanDeviceGateResult> {
    if (!allowRestart || controlContext?.unboundSessionRestartAttempted) throw new Error('FAN_MANUAL_HC_SESSION_RESTART_UNCONFIRMED');
    const context = controlContext ?? this.admissionContext('manual-unbound-hc-session', this.controlIntentRevisionValue);
    context.deadlineAt ??= monotonicNowMs() + this.resumeWaitDeadlineMs;
    let native = await this.readNativePowerState().catch(() => null);
    this.assertAdmissionContextCurrent(context, 'manual-unbound-native-probe');
    if (options.publishedWakeGeneration !== undefined && (options.publishedWakeGeneration !== context.generation
        || !this.hasNativeFanWake(native, context.generation) || native?.phase !== 'ready' || native.hardwareWritesAllowed !== true))
      throw new FanAutomaticNativeWakePending('startup-unbound-host');
    if (options.publishedWakeGeneration === undefined && native?.generation === context.generation && native.phase === 'suspended') {
      const admitted = await this.requestNativeResumeOnce(context).catch(() => null);
      this.assertAdmissionContextCurrent(context, 'manual-unbound-native-wake');
      this.requireManualWakeEvidence(context, admitted);
      // No acknowledgement is an unknown result. Read current native facts
      // without repeating the promotion; all generation/write gates still apply.
      if (admitted === null || (admitted.ok === true && admitted.generation === context.generation)) {
        native = await this.readNativePowerState().catch(() => null);
        this.assertAdmissionContextCurrent(context, 'manual-unbound-native-recheck');
      }
    }
    if (native?.generation === context.generation && native.phase === 'resuming') {
      throw new FanManualNativeWakePending(context);
    }
    // Handshake is reachability, not permission to close a device while the
    // system is committing sleep. Existing explicit native rescue owns stale
    // Suspended recovery; this path requires its actual ready/write boundary.
    if (native?.generation !== context.generation || native.phase !== 'ready' || native.hardwareWritesAllowed !== true) {
      throw new Error('FAN_MANUAL_WAKE_NOT_READY:unbound-hc-session');
    }
    if (controlContext) controlContext.unboundSessionRestartAttempted = true;
    // Curve/preset already registered its intent before entering this queue.
    // Standalone ON owns a new intent; a direct mutation retains its exact one.
    if (!controlContext) this.controlIntentRevisionValue += 1;
    const revision = this.controlIntentRevisionValue;
    this.cancelResumeWait('manual-unbound-hc-session');
    this.cancelRecoveryForManualStartup('manual-unbound-hc-session', selfHealOwner);
    fanLifecycleEvidence('lifecycle.resume-admission-rejected', {
      action: 'manual-unbound-hc-session', generation: context.generation,
      reason: 'retire-unproven-session-before-original-open', physicalOwnershipClaimed: false,
    });
    // Already on the Fan queue. Use its one authenticated Close/exact-exit
    // owner, never enqueue public close behind ourselves or borrow Ready=0.
    const closeFailureContext = this.admissionContext('manual-close-self-heal', revision);
    const closeFailureSession = this.sessionGeneration, closeFailureEpoch = this.heartbeatEpoch;
    try { await this.closeInternal(); }
    catch (error) {
      if (!selfHealOwner && closeFailureSession === this.sessionGeneration && closeFailureEpoch === this.heartbeatEpoch)
        this.retainControlForSelfHeal(closeFailureContext,
          this.desiredCurve ?? this.resumeCurve ?? this.activeCurve ?? undefined, error);
      throw error;
    }
    this.assertIntentStillCurrent(revision, 'manual-unbound-session-retired');
    if (this.powerGeneration !== context.generation) throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:manual-unbound-generation');
    return this.startInternal(options, false, controlContext, this.controlCancellationRevisionValue, selfHealOwner);
  }

  private acceptCurrentHandshake(handshake: FanHandshake): FanDeviceGateResult {
    // Candidate runtimes may change the public protocol independently of HC's
    // version. Compare with this session's configured contract before Open.
    // Legacy replies without a version retain their existing optional contract.
    if (handshake.protocolVersion !== undefined && handshake.protocolVersion !== this.config.protocolVersion) {
      this.writeReady = false;
      throw new FanApiError('Fan Host 协议版本与当前会话不兼容', 409, 'FAN_PROTOCOL_INCOMPATIBLE', '/api/handshake');
    }
    const gate = this.config.aiMockSession
      ? { allowed: aiFanMockHandshakeAllowed(handshake), writeReady: aiFanMockHandshakeAllowed(handshake), reason: 'AI-only mock handshake; zero real hardware writes' }
      : evaluateFanDeviceGate(handshake, this.savedIdentity);
    if (gate.allowed) {
      if (!this.config.aiMockSession) this.savedIdentity = handshake.deviceIdentity ?? this.savedIdentity;
      this.writeReady = gate.writeReady;
      if (typeof handshake.deviceClass === 'string' && handshake.deviceClass) this.deviceClassValue = handshake.deviceClass;
      if (!this.config.aiMockSession && handshake.deviceIdentity) this.onDeviceIdentity?.(handshake.deviceIdentity);
    }
    return gate;
  }

  private assertStartupReadCurrent(generation: number, owner: FanHostProcess | null,
    session: number, epoch: number, cancellationRevision: number): void {
    if (!this.enabled || this.isDisabledState() || generation !== this.powerGeneration || owner !== this.process
        || session !== this.sessionGeneration || epoch !== this.heartbeatEpoch
        || cancellationRevision !== this.controlCancellationRevisionValue)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:startup-read');
  }

  private async startInternal(options: FanHostStartOptions = {}, allowUnboundSessionRestart = true, controlContext?: FanAdmissionContext,
    startupCancellationRevision = this.controlCancellationRevisionValue, selfHealOwner?: FanControlSelfHeal,
    assertSpawnCurrent?: () => Promise<void>): Promise<FanDeviceGateResult> {
    // First-control and retained self-heal starts use this same admission body.
    // A local recovery token cannot stand in for the foreign settings owner.
    const controlOwner = controlContext?.requestCurrent ? controlContext
      : selfHealOwner?.context.requestCurrent ? selfHealOwner.context : undefined;
    if (!options.isCurrent && controlOwner) options = {
      ...options,
      bootContext:controlOwner.requestBootContext,
      isCurrent:async () => { await this.requireControlRequestCurrent(controlOwner); return true; },
    };
    if (options.isCurrent) await this.requireStartupRequestCurrent(options);
    this.assertStartupCancellationCurrent(startupCancellationRevision);
    this.assertSelfHealStartupCurrent(selfHealOwner);
    if (!this.enabled) {
      this.setState('disabled');
      this.writeReady = false;
      return { allowed: false, writeReady: false, reason: '真实 Fan Host Gate 关闭' };
    }
    // FAN-938 R7：在手动控制或已有驻留 Host 的续证路径中，先读取一次
    // native 电源快照，补齐丢失的 renderer 边沿。这里只同步 Fan coordinator，
    // 不发 HC/Host 写请求；后续仍由同一条 rearm owner 负责恢复。
    let observedPower: PowerLifecycleState | null = null;
    if (options.manualRecovery || this.process) {
      observedPower = await this.readPowerSnapshotForSynchronization();
      if (options.isCurrent) await this.requireStartupRequestCurrent(options);
    this.assertStartupCancellationCurrent(startupCancellationRevision);
      this.synchronizeObservedPowerSnapshot(observedPower);
    }
    // R-B（§32.3/§33.4/§34.4，2026-09-15）：短路前可达性续证。本地 state
    // （ready/awaiting-control/suspended）可能 stale——旧 FanHost 父死 handoff
    // 后已 StopListener 但前端 state 未失效（0915-0 链 2 根因）。续证失败 →
    // 重置 stopped → 落入下方 launcher.start（tryAdopt→spawn）自愈。
    if (this.closedHostAwaitingExit && this.process && !options.manualRecovery) {
      throw new Error('Fan Host 已关闭但进程退出尚未确认，请明确重试');
    }
    const reachable = this.closedHostAwaitingExit ? null : await this.assertReachableBeforeShortCircuit(
      options.manualRecovery === true, startupCancellationRevision);
    if (options.isCurrent) await this.requireStartupRequestCurrent(options);
    this.assertStartupCancellationCurrent(startupCancellationRevision);
    const requireStartupWake = options.publishedWakeGeneration === undefined ? undefined : () =>
      this.requirePublishedWakeForWrite(options.publishedWakeGeneration!, this.controlIntentRevisionValue);
    if (requireStartupWake) await requireStartupWake();
    // The reachability snapshot is immutable for this admission pass. Reuse
    // one generation-evidence object across all branches below.
    const reachableGenerationEvidence = reachable ? this.snapshotGenerationEvidence(reachable) : null;
    // FAN-948: a reachable listener is not write readiness. Pending cleanup
    // belongs to its original Host owner: observe/retry later, never duplicate
    // Close or report the stale local Ready gate as successful admission.
    if (reachable?.hcCloseCleanupPending === true) {
      this.syncRemoteSessionState(reachable, reachableGenerationEvidence ?? undefined);
      const error = new FanApiError('HC_CLOSE_PENDING: 风扇资源仍在清理，控制尚未建立', 409, 'HC_CLOSE_PENDING');
      if (options.manualRecovery) this.retainControlForSelfHeal(
        controlContext ?? this.admissionContext('apply', this.controlIntentRevisionValue),
        this.desiredCurve ?? this.resumeCurve ?? this.activeCurve ?? undefined, error);
      throw error;
    }
    // FAN-996: an adopted generation-zero Open/half-open HC shell has no
    // sleep receipt. It must never enter the ordinary stale-generation rearm,
    // which would manufacture /api/resume and return HC_RESUME_RESULT_EXPIRED
    // before the user's first usable control. Retire that exact shell and run
    // the original Open/OpenEvents chain for both startup and explicit control.
    if (reachable && this.manualUnboundHcSessionNeedsRestart(reachable, reachableGenerationEvidence ?? undefined)) {
      if (options.manualRecovery) {
        return this.restartUnboundHcSessionForManualControl(options, allowUnboundSessionRestart, controlContext, selfHealOwner);
      }
      // Ordinary boot/adoption only records the reachable shell. It must not
      // invent a resume receipt; the first explicit control owns the safe
      // Close → Open/OpenEvents replacement.
      this.syncRemoteSessionState(reachable, reachableGenerationEvidence ?? undefined);
      this.setState('awaiting-control');
      return { allowed: true, writeReady: false, reason: 'Fan Host 已握手，等待手动接管未绑定 HC 会话' };
    }
    const residentFault = reachable && (reachable.state === 'FaultLocked'
      || reachable.state === 'ListenerFaultLocked' || reachable.unknownState === true || hasFailedFanOperation(reachable, this.powerGeneration));
    if (residentFault && !options.manualRecovery) {
      this.syncRemoteSessionState(reachable, reachableGenerationEvidence ?? undefined);
      throw new FanApiError('FAULT_LOCKED: 风扇宿主处于故障状态，请手动重新开启', 409, 'FAULT_LOCKED');
    }
    // FAN-941: reachability is not recovery from a terminal Host fault. An
    // explicit retry owns one authenticated Close and only restarts after its
    // existing lifecycle/exit proof; an OEM physical measurement is secondary.
    // The previous Close may have returned an unproven vendor release but
    // finished all HC resource cleanup. Do not post a second virtual Close or
    // wait for a nonexistent physical/OEM acknowledgement to retire this owner.
    // Completed resource retirement is terminal even when the Host honestly
    // reports Stopped instead of FaultLocked. It cannot reopen its engine.
    if (options.manualRecovery && this.process && reachable
        && (residentFault || reachable.state === 'Stopped') && hasRetiredFanResourceBoundary(reachable)) {
      this.syncRemoteSessionState(reachable, reachableGenerationEvidence ?? undefined);
      this.closedHostAwaitingExit = true;
    }
    if (options.manualRecovery && this.process && (this.closedHostAwaitingExit || (reachable
        && residentFault))) {
      if (!this.closedHostAwaitingExit && observedPower?.phase === 'suspending'
          && observedPower.generation === this.powerGeneration) {
        // Preserve the existing system sleep boundary. A terminal manual
        // retry is not permission to call HC Close while sleep is committing.
        throw new FanApiError('POWER_SUSPENDING: 系统正在进入睡眠，保留手动意图，唤醒后可重试', 409, 'POWER_SUSPENDING');
      }
      if (controlContext) this.assertAdmissionContextCurrent(controlContext, 'manual-terminal-retry-entry');
      if (reachable) this.syncRemoteSessionState(reachable, reachableGenerationEvidence ?? undefined);
      // A standalone manual start owns a new intent. When apply/preset already
      // registered one, replacement must retain it; incrementing here cancels
      // the very request that is waiting to write on the successor Host.
      if (!controlContext) this.controlIntentRevisionValue += 1;
      const retryRevision = this.controlIntentRevisionValue;
      this.cancelResumeWait('manual-terminal-retry');
      this.cancelRecoveryForManualStartup('manual-terminal-retry', selfHealOwner);
      // Reuse the existing native whitelist and field projection; a new
      // event name would disappear when detailed logging is disabled.
      fanLifecycleEvidence('lifecycle.resume-admission-rejected', {
        action: 'manual-terminal-retry', generation: this.powerGeneration,
        state: reachable?.state ?? 'Stopped', reason: 'retained-host-requires-close-or-exit',
      });
      // startInternal already owns this.operation. Calling public close()
      // here would enqueue behind itself and deadlock.
      const closeFailureContext = this.admissionContext('manual-close-self-heal', retryRevision);
      const closeFailureSession = this.sessionGeneration, closeFailureEpoch = this.heartbeatEpoch;
      try { await this.closeInternal(); }
      catch (error) {
        if (!selfHealOwner && closeFailureSession === this.sessionGeneration && closeFailureEpoch === this.heartbeatEpoch)
          this.retainControlForSelfHeal(closeFailureContext,
            this.desiredCurve ?? this.resumeCurve ?? this.activeCurve ?? undefined, error);
        throw error;
      }
      this.assertIntentStillCurrent(retryRevision, 'manual-terminal-retry');
    }
    // FAN-933：常驻 Host 的会话若属于**上一个电源周期**（唤醒让代次前进、HC 已按顺序
    // Close），它就不是可写会话。旧实现让下面两个短路口直接返回 allowed=true，把尚未
    // 重开 HC 的 Host 当成可写，随后 `/api/acquire-control` 收到 POWER_SUSPENDING。
    // 只有 generation>0（真的经过一次电源事件）才判陈旧，冷启动 generation=0 不受影响。
    const currentGeneration = Math.max(0, Math.floor(this.powerGeneration));
    const residentSessionFromOlderPowerCycle = this.process !== null && currentGeneration > 0
      && this.admittedPowerGeneration < currentGeneration;
    const interruptedOriginalOpen = options.manualRecovery === true && reachable?.openEventsCalled === false
      && this.ownOriginalHcOpenNeedsCompletion(reachable, currentGeneration);
    // A failed initial Open can leave a genuinely unopened Host while the
    // recovery owner has reached needs-attention. A fresh explicit request may
    // re-enter the existing cold-Open admission after native power is rechecked;
    // waiting for a resume receipt from this empty session cannot make progress.
    const retryUnopenedAfterRecoveryFailure = options.manualRecovery === true
      && this.recoveryState === 'needs-attention' && reachable !== null
      && isColdUnopenedFanHost(reachable);
    // A failed first handshake cannot become a permanent read-only resident shortcut.
    // An explicit retry reuses the original single-writer launcher/adoption and gate.
    const needsFreshHandshake = options.manualRecovery === true && !this.writeReady;
    if (!needsFreshHandshake && (residentSessionFromOlderPowerCycle || interruptedOriginalOpen || retryUnopenedAfterRecoveryFailure
        || (reachable && awaitsPublicFanResumeGrant(reachable, currentGeneration)))) {
      await this.rearmAfterWakeForControlAdmission(
        options.reason ?? 'start-resident-session-stale', options.manualRecovery === true, options,
      );
      return { allowed: true, writeReady: this.writeReady, reason: '唤醒后已重新接管风扇会话' };
    }
    if (!needsFreshHandshake && (this.state === 'ready' || this.state === 'awaiting-control')) {
      return { allowed: true, writeReady: this.writeReady, reason: this.writeReady ? 'Fan Host 已运行' : 'Fan Host 已握手，但真实写入尚未验证' };
    }
    if (!needsFreshHandshake && this.state === 'suspended' && this.process) {
      // FAN-933：Suspended + 常驻 Host 不再直接续证放行——远端 HC 会话仍是关闭态。
      // 明确要求接管时先按当前 generation 做一次受控 rearm，等本代真正可接管再放行。
      await this.rearmAfterWakeForControlAdmission(
        options.reason ?? 'start-suspended-admission', options.manualRecovery === true, options,
      );
      return { allowed: true, writeReady: this.writeReady, reason: '唤醒后已重新接管风扇会话' };
    }
    this.assertSelfHealStartupCurrent(selfHealOwner);
    const bindInitialControlOwner = controlContext !== undefined && this.process === null
      && controlContext.hostPid === 0 && controlContext.hostProcess === null;
    if (bindInitialControlOwner) this.assertAdmissionContextCurrent(controlContext!, 'first-control-launch-entry');
    this.setState('starting');
    try {
      const launchGeneration = this.powerGeneration, launchOwner = this.process;
      const launchSession = this.sessionGeneration, launchEpoch = this.heartbeatEpoch;
      if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      this.process = await this.launcher.start(this.config, async stage => {
        if (options.isCurrent) await this.requireStartupRequestCurrent(options);
        if (stage === 'spawn' && requireStartupWake) await requireStartupWake();
        if (stage === 'spawn' && assertSpawnCurrent) await assertSpawnCurrent();
        this.assertStartupReadCurrent(launchGeneration, launchOwner, launchSession, launchEpoch, startupCancellationRevision);
        this.assertSelfHealStartupCurrent(selfHealOwner);
      }, {origin:options.bootContext ? 'boot-mode' : undefined, bootContext:options.bootContext});
      this.advanceSessionGeneration();
      if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      const handshakeGeneration = this.powerGeneration, handshakeProcess = this.process;
      const handshakeSession = this.sessionGeneration, handshakeEpoch = this.heartbeatEpoch;
      if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      this.assertStartupReadCurrent(handshakeGeneration, handshakeProcess, handshakeSession, handshakeEpoch, startupCancellationRevision);
      if ('setSessionToken' in this.adapter && typeof this.adapter.setSessionToken === 'function') {
        this.adapter.setSessionToken(this.config.sessionToken);
      }
      this.setState('handshaking');
      let handshake: FanHandshake;
      let metadataTimeout = false;
      try {
        handshake = await this.adapter.handshake();
        // A timed-out read returns HTTP 200. Share the one existing retry
        // with transport errors; never repeat a hardware session or a refusal.
        metadataTimeout = isColdMetadataTimeout(handshake, this.config.protocolVersion);
        if (metadataTimeout) throw new Error('FAN_INITIALIZATION_TIMEOUT');
      } catch (firstError) {
        if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      this.assertStartupReadCurrent(handshakeGeneration, handshakeProcess, handshakeSession, handshakeEpoch, startupCancellationRevision);
        // The Host may have started between two native IPC continuations. A
        // single token rebind closes that narrow startup race without ever
        // weakening the Host's session check or hardware write gate.
        fanDiagnosticLog('lifecycle.handshake-retry', {
          error: firstError instanceof Error ? firstError.message : String(firstError),
        });
        if (!('setSessionToken' in this.adapter) || typeof this.adapter.setSessionToken !== 'function') throw firstError;
        this.adapter.setSessionToken(this.config.sessionToken);
        await new Promise<void>((resolve) => setTimeout(resolve, metadataTimeout ? 1000 : 50));
        if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      this.assertStartupReadCurrent(handshakeGeneration, handshakeProcess, handshakeSession, handshakeEpoch, startupCancellationRevision);
        try { handshake = await this.adapter.handshake(); }
        catch (retryError) {
          if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      this.assertStartupReadCurrent(handshakeGeneration, handshakeProcess, handshakeSession, handshakeEpoch, startupCancellationRevision);
          throw retryError;
        }
      }
      if (options.isCurrent) await this.requireStartupRequestCurrent(options);
      this.assertStartupReadCurrent(handshakeGeneration, handshakeProcess, handshakeSession, handshakeEpoch, startupCancellationRevision);
      if (isColdMetadataTimeout(handshake, this.config.protocolVersion)) {
        this.writeReady = false;
        // Adopted processes survive startup failure. End the pending UI phase
        // without claiming this resident is stopped or ready for writes.
        if (handshakeProcess.adopted && this.state === 'handshaking') this.setState('unknown');
        fanLifecycleEvidence('lifecycle.start-initialization-timeout', {
          reason: 'FAN_INITIALIZATION_TIMEOUT', generation: handshakeGeneration,
        });
        throw new FanApiError('FAN_INITIALIZATION_TIMEOUT: 风扇初始化超时', 409, 'FAN_INITIALIZATION_TIMEOUT', '/api/handshake');
      }
      const gate = this.acceptCurrentHandshake(handshake);
      if (!gate.allowed) {
        fanLifecycleEvidence('lifecycle.start-device-gate-refused', {
          reason: 'FAN_DEVICE_GATE_DENIED', generation: handshakeGeneration,
        });
        this.writeReady = false;
        if (!this.process?.adopted) await this.stopProcessOnly();
        // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；
        // 生命周期零原创）：不再进入 conflict-locked/fault-locked 双锁。
        // 保持当前状态 + 抛错（设备门拒绝由调用方呈现）。
        fanDiagnosticLog('lifecycle.start-device-gate-denied', {
          reason: gate.reason ?? 'gate-denied',
        });
        throw new FanApiError(`Fan Host 设备门拒绝：${gate.reason ?? 'gate-denied'}`, 409, 'FAN_DEVICE_GATE_DENIED');
      }
      if (bindInitialControlOwner) {
        // Bind only the exact process returned by this still-current startup,
        // after its handshake/route check. An adopted shell's recovery must not
        // mistake this request's original PID=0 for a different owner.
        this.assertIntentStillCurrent(controlContext!.intentRevision, 'first-control-handshake');
        if (controlContext!.generation !== this.powerGeneration)
          throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:first-control-generation');
        controlContext!.hostPid = handshakeProcess.pid;
        controlContext!.hostProcess = handshakeProcess;
      }
      if (this.process?.adopted) {
        const readRevision = this.controlIntentRevisionValue, readGeneration = this.powerGeneration;
        const readProcess = this.process, readEpoch = this.heartbeatEpoch, readSession = this.sessionGeneration;
        let remote: FanState | null = null;
        try { remote = await this.adapter.getState(undefined, 'startup-readback'); }
        catch (error) {
          if (options.isCurrent) await this.requireStartupRequestCurrent(options);
        this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, startupCancellationRevision);
          if (isTerminalFanControlRefusal(error)) {
            if (readSession === this.sessionGeneration)
              this.parkTerminalControlRefusal(readRevision, readGeneration, readProcess, readEpoch, error);
            throw error;
          }
        }
        if (options.isCurrent) await this.requireStartupRequestCurrent(options);
        this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, startupCancellationRevision);
        // This adopted snapshot feeds sync, the unbound-session branch, and
        // the resident-health branch below. Resolve its evidence once.
        const generationEvidence = remote ? this.snapshotGenerationEvidence(remote) : null;
        this.syncRemoteSessionState(remote ?? undefined, generationEvidence ?? undefined);
        // FAN-996: the first adoption can begin from local `stopped`, so the
        // short-circuit check above has no remote snapshot. Handle the same
        // generation-zero Open/half-open shell immediately after handshake;
        // otherwise the later sleep-window branch invents /api/resume.
        if (remote && this.manualUnboundHcSessionNeedsRestart(remote, generationEvidence ?? undefined)) {
          if (options.manualRecovery) {
            return this.restartUnboundHcSessionForManualControl(options, allowUnboundSessionRestart, controlContext, selfHealOwner);
          }
          // Keep ordinary auto-start/adoption side-effect free. A direct user
          // control will re-enter with manualRecovery and own the replacement.
          this.syncRemoteSessionState(remote, generationEvidence ?? undefined);
          this.setState('awaiting-control');
          return { allowed: true, writeReady: false, reason: 'Fan Host 已握手，等待手动接管未绑定 HC 会话' };
        }
        if (!remote || isSuspendedFanState(remote.state, remote.powerState)) {
          // An adopted Host with no readable snapshot is treated as still in
          // the sleep window. Never open writes until coordinator resume.
          let explicitRearmReady = false;
          if (remote && options.manualRecovery && gate.writeReady) {
            const native = await this.readNativePowerState().catch(() => null);
            if (options.isCurrent) await this.requireStartupRequestCurrent(options);
        this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, startupCancellationRevision);
            explicitRearmReady = native?.generation === readGeneration && native.phase === 'ready'
              && native.hardwareWritesAllowed === true;
          }
          if (explicitRearmReady) {
            // HC Suspended needs rearm; its receipt cannot overwrite native's
            // current ready boundary before the original rearm owns HC recovery.
            this.setState('suspended');
            await this.rearmAfterWakeForControlAdmission(
              options.reason ?? 'manual-adopted-suspended-admission', true, options);
          } else {
            this.coordinator.markSuspended();
            this.setState('suspended');
          }
          return gate;
        }
        if (this.remoteFanControlHealthy(remote, generationEvidence ?? undefined) && this.lease) {
          this.beginCoordinatorSession();
          this.admitCoordinatorHcReady();
          this.setState('ready');
          return gate;
        }
      }
      // A freshly launched Host can still belong to a real or missed sleep
      // boundary. Handshake is route evidence, not permission to begin an HC
      // session while the coordinator is Suspended. The same explicit rearm
      // path used for resident Hosts must own this first-enable entry too.
      if (Math.max(0, Math.floor(this.powerGeneration)) > 0 && this.isSleepWindow()) {
        this.setState('suspended');
        // A confirmed native wake also admits the automatic startup preference.
        // Handshake alone still grants no HC writes: the same Host rearm owner
        // must prove Open/OpenEvents. Without a same-generation wake fact only
        // the existing explicit manual-rescue route may attempt recovery.
        if (options.manualRecovery || this.coordinator.isWakeReady(currentGeneration)) {
          await this.rearmAfterWakeForControlAdmission(
            options.reason ?? 'start-new-host-suspended-admission', options.manualRecovery === true, options,
          );
        }
        return gate;
      }
      this.beginCoordinatorSession();
      // Startup performs handshake only.  HC Open/OpenEvents and lease
      // acquisition begin on the first explicit curve/preset enable.
      this.setState('awaiting-control');
      return gate;
    } catch (error) {
      // A pending native boundary owns no failed HC mutation. Preserve this
      // exact Host for the existing outer continuation instead of stopping it.
      if (error instanceof FanManualNativeWakePending) throw error;
      // This read owned an adopted process, never a newer owned replacement.
      if (error instanceof Error && (error.message === 'FAN_CONTROL_INTENT_SUPERSEDED:startup-read'
          || error.message === 'FAN_CONTROL_INTENT_SUPERSEDED:recovery-read')) throw error;
      // FAN-941: a child rejected before any HC session operation can still
      // be reclaimed through its exact process handle. Preserve Open/lease
      // evidence for authenticated Close once hardware may have been touched.
      if (this.process && !this.process.adopted && !this.opened && !this.eventsOpened && !this.lease) {
        await this.stopProcessOnly().catch(stopError => {
          fanDiagnosticLog('lifecycle.start-child-stop-deferred', { error: describeUnknownError(stopError) });
        });
      }
      if (error instanceof FanControlRequestExpired && this.process?.adopted) throw error;
      if (this.process?.adopted) {
        fanDiagnosticLog('lifecycle.start-adopt-keep-resident', {
          error: error instanceof Error ? error.message : String(error),
        });
        // Keep the existing owner, but do not reconcile a declared refusal
        // through another endpoint or reinterpret it as an unreadable session.
        if (isTerminalFanControlRefusal(error)) throw error;
        const readGeneration = this.powerGeneration, readProcess = this.process;
        const readSession = this.sessionGeneration, readEpoch = this.heartbeatEpoch;
        const remote = await this.readHostStateForRecovery('startup-readback');
        if (options.isCurrent) await this.requireStartupRequestCurrent(options);
        this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, startupCancellationRevision);
        this.syncRemoteSessionState(remote ?? undefined);
        if (isSuspendedFanState(remote?.state, remote?.powerState)) {
          this.coordinator.markSuspended();
          this.setState('suspended');
        } else if (isWinHttpUnreachable(error) && this.isSleepWindow()) {
          // E5（五十五批 ① 闭环）：WinHTTP 12029/12030/超时 且处于 suspend
          // 事件窗 → 不 fault-lock。睡眠期宿主不可达是常态（进程存活，
          // 只是无常驻应答）。HC 无锁对照注释保留：
          // HC 以 vTarget/Host 进程存活为唯一根据，无网络级 fault-lock。
          this.coordinator.markSuspended();
          this.setState('suspended');
        } else {
          // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
          // 不再进入 fault/conflict-lock：保持当前状态 + 抛错。
        }
        throw error;
      }
      await this.safeAbortAfterStart();
      // A failed handshake can already have retired this exact owned child.
      // Clear its startup mirror too, so the next manual request (or an
      // existing transient retry) can reach startInternal again.
      if ((this.state === 'starting' || this.state === 'handshaking')
          && !this.process && !this.opened && !this.eventsOpened && !this.lease) {
        this.writeReady = false;
        this.stopHeartbeat();
        this.setState('stopped');
        fanDiagnosticLog('lifecycle.start-child-failed-retryable', {
          error: describeUnknownError(error),
          policy: 'no-owned-session;next-explicit-start-may-retry',
        });
      }
      if (isWinHttpUnreachable(error) && this.isSleepWindow()) {
        // E5（五十五批 ① 闭环）：同上——睡眠转场网络不可达不 fault-lock。
        this.coordinator.markSuspended();
        this.setState('suspended');
      } else {
        // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
        // 不再进入 fault/conflict-lock：保持当前状态 + 抛错。
      }
      throw error;
    }
  }

  /**
   * R-B（§32.3/§33.4/§34.4，2026-09-15）：短路前可达性续证。
   * 本地 state（ready/awaiting-control/suspended）可能 stale——旧 FanHost 父死
   * handoff 后已 StopListener 但前端未失效（0915-0 链 2 根因）。getState 直调
   * adapter（不走 enqueue，避免队列排队卡 UI），短超时 1500ms；失败 → 有界等
   * 旧进程退出（≤5s，释放 HostInstanceLease，防 spawn 被 recoverPreviousHost
   * fail-closed 阻断）→ 重置 stopped → 上层走 launcher.start 自愈。
   */
  private async assertReachableBeforeShortCircuit(manualRecovery = false,
    cancellationRevision = this.controlCancellationRevisionValue): Promise<FanState | null> {
    this.assertStartupCancellationCurrent(cancellationRevision);
    // A retained terminal mirror must inspect its authenticated owner before
    // launcher adoption; otherwise the manual retry reuses the stopped engine.
    const manualTerminalOwner = manualRecovery && this.process !== null
      && (this.state === 'fault-locked' || this.state === 'conflict-locked'
        || this.state === 'unknown' || this.state === 'stopped');
    if (this.state !== 'ready' && this.state !== 'awaiting-control' &&
        !(this.state === 'suspended' && this.process) && !manualTerminalOwner) {
      return null;
    }
    const readRevision = this.controlIntentRevisionValue, readGeneration = this.powerGeneration;
    const readProcess = this.process, readEpoch = this.heartbeatEpoch, readSession = this.sessionGeneration;
    let remote: FanState | null = null;
    try {
      remote = await this.adapter.getState(1500, 'startup-readback');
    } catch (error) {
      this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, cancellationRevision);
      if (isTerminalFanControlRefusal(error)) {
        this.parkTerminalControlRefusal(readRevision, readGeneration, readProcess, readEpoch, error);
        throw error;
      }
      // An authenticated refusal is not proof that the owned Host disappeared.
      if (isNonRetryableControlError(error) || isExternalFanControlConflict(error)) throw error;
      remote = null;
    }
    this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, cancellationRevision);
    if (remote) return remote; // 可达，短路放行
    fanDiagnosticLog('lifecycle.stale-state-respawn', { from: this.state });
    // B4'（§34.4）：旧 Host 进程可能仍在父死 handoff 窗口存活（已停监听未退出），
    // 持有 HostInstanceLease 会阻断新 spawn。有界等待其退出。
    const deadline = monotonicNowMs() + 5000;
    while (monotonicNowMs() < deadline) {
      const resident = await proc.findExact(this.config.hostExecutable).catch(() => ({ found: false, pid: 0 }));
      this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, cancellationRevision);
      if (!resident.found) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
      this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, cancellationRevision);
    }
    const still = await proc.findExact(this.config.hostExecutable).catch(() => ({ found: false, pid: 0 }));
    this.assertStartupReadCurrent(readGeneration, readProcess, readSession, readEpoch, cancellationRevision);
    if (still.found) {
      fanDiagnosticLog('lifecycle.stale-host-reclaim-timeout', { pid: still.pid });
    }
    // getState 失败时没有远端快照可 sync。旧会话的 opened/lease 若留下，
    // 随后 spawn 的新 Host 会在 apply 里跳过 Open/OpenEvents（本文件
    // syncRemoteSessionState 注释：skip Open → HOST_EVENTS_NOT_OPEN）。
    // 只丢本进程 HTTP 会话标记，不杀 process 句柄（launcher.start 会覆盖）。
    this.opened = false;
    this.eventsOpened = false;
    this.lease = null;
    this.stopHeartbeat();
    this.setState('stopped');
    return null;
  }

  apply(nodes: readonly FanNode[], publishedWakeGeneration?: number): Promise<FanState> {
    if (publishedWakeGeneration !== undefined && (publishedWakeGeneration !== this.powerGeneration
        || !this.coordinator.isWakeReady(publishedWakeGeneration) || this.hasActiveControlIntent()))
      return Promise.reject(new Error('FAN_CONTROL_INTENT_SUPERSEDED:startup-wake'));
    this.nativeIntentReattachmentRevoked = false;
    // R2（§4.3）：新曲线是**新的用户意图**——先同步使旧恢复等待/旧重放失效（入队前），
    // 再由 mutateWithBoundedRetry 做统一准入与实际入队；不让旧 waiter 占队 15 s 才被取消。
    this.controlIntentRevisionValue += 1;
    const intentRevision = this.controlIntentRevisionValue;
    this.cancelResumeWait('new-curve-intent');
    const context = this.admissionContext(publishedWakeGeneration === undefined ? 'apply' : 'startup-wake', intentRevision);
    const assertWake = publishedWakeGeneration === undefined ? undefined
      : () => this.requirePublishedWakeForWrite(publishedWakeGeneration, intentRevision);
    if (!assertWake) {
      if (this.isSleepWindow() || this.recoveryIntent !== null) this.desiredCurve = cloneFanNodes(nodes);
      this.refreshSelfHealForExplicitIntent(context);
    }
    return this.mutateWithBoundedRetry(
      context,
      async () => {
        if (assertWake) await assertWake();
        fanDiagnosticLog('lifecycle.apply-begin', { state: this.state, nodeCount: nodes.length });
        return this.applyMutation(nodes, context.intentRevision, undefined, assertWake);
      },
      (attempt, error) => fanDiagnosticLog('lifecycle.apply-failure', { attempt, state: this.state, error: describeUnknownError(error) }),
      'Fan 曲线应用失败',
    ).catch((error: unknown) => {
      if (!assertWake) this.retainControlForSelfHeal(context, nodes, error);
      throw error;
    });
  }

  applyPreset(name: 'soft' | 'balanced' | 'aggressive', nodes?: readonly FanNode[],
    options: { isCurrent?: () => boolean | Promise<boolean>; bootContext?: BootPreferenceContext } = {}): Promise<FanState> {
    const requestCurrent = options.isCurrent;
    // Ordinary calls keep their original synchronous intent/FIFO behavior.
    if (requestCurrent) {
      const submitted = captureBootPreferenceWrite({origin:'boot-mode',bootContext:options.bootContext});
      return this.beginOwnedPreset(name, nodes, requestCurrent, submitted.bootContext);
    }
    return this.applyPresetIntent(name, nodes);
  }

  private async beginOwnedPreset(name: 'soft' | 'balanced' | 'aggressive', nodes: readonly FanNode[] | undefined,
    requestCurrent: () => boolean | Promise<boolean>, requestBootContext?: BootPreferenceContext): Promise<FanState> {
    let accepted = false;
    try { accepted = await requestCurrent(); } catch { /* unavailable authority cannot submit a scene */ }
    if (!accepted) throw new FanControlRequestExpired();
    return this.applyPresetIntent(name, nodes, requestCurrent, requestBootContext);
  }

  private applyPresetIntent(name: 'soft' | 'balanced' | 'aggressive', nodes?: readonly FanNode[],
    requestCurrent?: () => boolean | Promise<boolean>, requestBootContext?: BootPreferenceContext): Promise<FanState> {
    this.nativeIntentReattachmentRevoked = false;
    this.controlIntentRevisionValue += 1;
    const intentRevision = this.controlIntentRevisionValue;
    this.cancelResumeWait('new-preset-intent');
    const context = this.admissionContext('apply-preset', intentRevision);
    if (requestCurrent) {
      context.requestCurrent = requestCurrent;
      context.requestBootContext = requestBootContext;
      context.requestHadControlIntent = this.hasActiveControlIntent();
      context.requestPreviousDesiredCurve = this.desiredCurve;
    }
    // A pending scene must not publish a curve to an unrelated recovery owner.
    if (!requestCurrent && nodes && (this.isSleepWindow() || this.recoveryIntent !== null)) this.desiredCurve = cloneFanNodes(nodes);
    if (!requestCurrent && nodes) this.refreshSelfHealForExplicitIntent(context);
    return this.mutateWithBoundedRetry(
      context,
      () => {
        fanDiagnosticLog('lifecycle.preset-begin', { state: this.state, preset: name });
        return this.applyPresetMutation(name, nodes, context.intentRevision, context);
      },
      (attempt, error) => fanDiagnosticLog('lifecycle.preset-failure', { attempt, state: this.state, preset: name, error: describeUnknownError(error) }),
      'Fan 预设应用失败',
    ).catch(async (error: unknown) => {
      if (context.requestCurrent) {
        try { await this.requireControlRequestCurrent(context); }
        catch (expired) { await this.retireControlRequest(context); throw expired; }
      }
      const receipt = this.activeCurveReceipt;
      // A name-only preset has a curve only after this exact write resolved it.
      const retained = nodes ?? (receipt?.revision === context.intentRevision
        && receipt.generation === context.generation && receipt.session === this.sessionGeneration
        && receipt.process === context.hostProcess && receipt.curve === this.activeCurve
        ? receipt.curve ?? undefined : undefined);
      this.retainControlForSelfHeal(context, retained, error);
      throw error;
    });
  }

  /**
   * FAN-938 R5 §P1/P4：恢复 owner 存在期间，用户更新曲线只登记为**待应用的最新曲线**，
   * 不触发任何设备写入；由 runRecoveryTick 在取得写入许可（真实睡眠结束、认证、设备互斥
   * 与 HC 会话检查成立）后应用这个最新版本。返回 false 表示当前没有恢复任务，
   * 调用方应走正常 apply 路径（本方法绝不成为第二条写入路径）。
   */
  /** Stage a newer explicit curve while the page's original HC call settles.
   * It retires unsubmitted old writes; it does not launch, admit, or write.
   * The page then re-enters the existing start/apply path with its latest epoch.
   */
  stagePendingControlCurve(nodes: readonly FanNode[]): void {
    this.controlIntentRevisionValue += 1;
    this.cancelResumeWait('new-pending-curve-intent');
    this.desiredCurve = cloneFanNodes(nodes);
    this.stagedControlIntentRevision = this.controlIntentRevisionValue;
    this.refreshSelfHealForExplicitIntent();
  }

  stageRecoveryCurve(nodes: readonly FanNode[]): boolean {
    if (this.recoveryIntent === null) return false;
    this.controlIntentRevisionValue += 1;
    this.cancelResumeWait('new-recovery-curve-intent');
    this.desiredCurve = cloneFanNodes(nodes);
    this.stagedControlIntentRevision = this.controlIntentRevisionValue;
    this.refreshSelfHealForExplicitIntent();
    fanDiagnosticLog('lifecycle.recovery-curve-staged', {
      generation: this.recoveryIntent.generation,
      recoveryState: this.recoveryState,
      nodeCount: nodes.length,
    });
    return true;
  }

  /**
   * R2（§4.3）：等待/探测期间到达了更新的控制意图（新曲线/预设、disable/close、新睡眠）
   * ⇒ 本次调用**不再排队**（旧意图不得在新意图之后写硬件）。这不是失败态：不置锁、
   * 不重试，交由新意图自己的调用完成。
   */
  private async requireControlRequestCurrent(context: FanAdmissionContext): Promise<void> {
    if (!context.requestCurrent) return;
    this.assertIntentStillCurrent(context.intentRevision, "request-owner-before-read");
    let accepted = false;
    try { accepted = await context.requestCurrent(); } catch { /* fail closed without retrying an old scene */ }
    this.assertIntentStillCurrent(context.intentRevision, "request-owner-after-read");
    if (!accepted) throw new FanControlRequestExpired();
  }

  /** Called after the mutation queue settled; never wait for OFF from inside that queue. */
  private async retireControlRequest(context: FanAdmissionContext): Promise<void> {
    if (!context.requestCurrent || !this.isAdmissionContextCurrent(context)) return;
    if (context.requestHadControlIntent) {
      if (this.recoveryIntent?.selfHeal?.context.requestCurrent === context.requestCurrent) {
        this.cancelRecovery("scene-request-owner-retired");
        this.desiredCurve = context.requestPreviousDesiredCurve ?? null;
      }
      return;
    }
    // Original OFF synchronously retires this intent, then serializes OEM/lease
    // return. A later manual ON remains the next owner in the existing queue.
    await this.disable();
  }

  private assertIntentStillCurrent(intentRevision: number, action: string): void {
    if (intentRevision === this.controlIntentRevisionValue) return;
    fanDiagnosticLog('lifecycle.control-intent-superseded', {
      action,
      intentRevision,
      currentIntentRevision: this.controlIntentRevisionValue,
      state: this.state,
    });
    throw new Error(`FAN_CONTROL_INTENT_SUPERSEDED:${action}`);
  }

  /** All direct manual replacements publish the same exact startup receipt.
   * A newer curve/preset joins that owner while Close/exit/launch is pending. */
  private async enqueueManualControlStartup(context: FanAdmissionContext,
    work: () => Promise<FanDeviceGateResult>): Promise<void> {
    const startup = this.enqueueWithManualNativeWakeWait(async () => {
      if (this.process === null) this.adoptConfirmedExitForManualControl(context, null);
      this.assertAdmissionContextCurrent(context, 'manual-control-startup-queue-entry');
      const gate = await work();
      return { gate, process: this.process, session: this.sessionGeneration };
    });
    // Share this existing startup owner with a newer curve that arrives during
    // Close/exit/launch. It may adopt only this exact completed startup receipt.
    this.intentRecoveryStartup = startup;
    let started: Awaited<typeof startup>;
    try { started = await startup; }
    finally { if (this.intentRecoveryStartup === startup) this.intentRecoveryStartup = null; }
    // Close/new curve/new sleep may arrive while Close or launch awaits. Never
    // rebind a cancelled request to a newer owner's PID or intent revision.
    this.assertIntentStillCurrent(context.intentRevision, 'manual-control-startup-complete');
    if (!started.gate.allowed) throw new Error(started.gate.reason);
    if (started.process !== this.process) throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:manual-control-startup-process');
    context.hostPid = started.process?.pid ?? 0;
    context.hostProcess = started.process;
    this.assertAdmissionContextCurrent(context, 'manual-control-successor-bound');
  }

  /** One queued replacement owned by this exact manual curve/preset intent. */
  private async reopenTerminalHostForControl(context: FanAdmissionContext): Promise<void> {
    return this.enqueueManualControlStartup(context, () => this.startInternal(
      { manualRecovery: true, reason: 'manual-terminal-retry' }, true, context));
  }

  /**
   * G7（执行单 §3.3）+ R2 单次有界重试，apply()/applyPreset()/resume() 共用的**唯一**执行语义。
   *
   * 920-v1.2 §14.2 W1：`resume()` 此前直接调用 `applyMutation()`（单发），
   * 因此**唤醒时一次 enable 被拒**就会让曲线完全没写、且没有第二次尝试——
   * 而 App.vue 的 `onPowerResumeReady` 是 fire-and-forget（失败只记日志），
   * 于是只剩人工点击能恢复。同一份"瞬时失败重试一次"的语义已在 apply()/
   * applyPreset() 里存在，这里收敛为单点实现，避免再次分叉。
   *
   * G7 关键更正（为什么必须与准入一起改）：
   * - 旧实现把 500 ms 延时重试放进串行队列，队列内一旦才遇到合法 `POWER_RESUMING`，
   *   这条延时就成了慢恢复的**唯一**兜底，还继续占着队列（§3.3.6 明令禁止）。
   * - 现在：**先准入、再入队执行一次**；队列内不再做长等待。遇到合法 `POWER_RESUMING`
   *   时**释放队列占用**，回到同一个绝对截止、同一任务身份的协调只读等待后再入队一次。
   * - 401/403、故障/认证失败、外部路由冲突绝不以 generic catch 变成第二次控制写（§3.3.7）。
   */
  private async mutateWithBoundedRetry<T>(
    context: FanAdmissionContext,
    mutate: () => Promise<T>,
    onFailure: (attempt: number, error: unknown) => void,
    finalMessage: string,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (context.requestCurrent) await this.requireControlRequestCurrent(context);
      // The first admitted operation keeps its existing queue order. A retry
      // belongs to the original intent, never the intent current at re-entry.
      if (attempt > 0) this.assertIntentStillCurrent(context.intentRevision, 'control-retry-entry');
      // [LIFECYCLE:FAN:CONTROL-ADMISSION] UI and authorized auto-control share
      // the same intent. Initial native identity may be learned once, before
      // this PID-less intent owns a Host; it is not a later power transition.
      const explicitControl = context.action === 'apply' || context.action === 'apply-preset';
      if (attempt === 0 && explicitControl && this.state === 'stopped' && this.process === null
          && context.generation === 0 && this.powerGeneration === 0) {
        const observationRevision = this.powerObservationRevision;
        const native = await this.readPowerSnapshotForSynchronization();
        this.assertAdmissionContextCurrent(context, 'initial-control-native-read');
        if (observationRevision === this.powerObservationRevision && native
            && Number.isSafeInteger(native.generation) && native.generation > 0
            && native.phase === 'ready' && native.hardwareWritesAllowed === true) {
          const revision = context.intentRevision;
          this.synchronizeObservedPowerSnapshot(native);
          // Only this synchronous first binding may transfer the intent. Any
          // intervening OFF/new curve/power callback keeps its cancellation.
          if (this.powerGeneration === native.generation && this.controlIntentRevisionValue === revision + 1) {
            context.generation = native.generation;
            context.intentRevision = this.controlIntentRevisionValue;
          }
          this.assertAdmissionContextCurrent(context, 'initial-control-native-bound');
        }
      }
      const startup = this.intentRecoveryStartup;
      if (attempt === 0 && explicitControl && startup) {
        // Join the existing Close/exit/start owner before probing its listener.
        // A predecessor-bound request may transfer only after that exact owner
        // exited; an initial PID-less request retains the original startup rule.
        const started = await startup.catch(() => null);
        this.assertIntentStillCurrent(context.intentRevision, 'intent-startup-complete');
        if (started?.gate.allowed && started.process === this.process && started.session === this.sessionGeneration
            && context.generation === this.powerGeneration) {
          if (context.hostPid === 0 || this.adoptConfirmedExitForManualControl(context, started.process)) {
            context.hostPid = started.process?.pid ?? 0;
            context.hostProcess = started.process;
          }
        } else if (this.process === null && this.adoptConfirmedExitForManualControl(context, null)) {
          // The older intent retired its Host but was superseded before launch.
          // The latest request now owns one fresh manual startup on the queue.
          await this.reopenTerminalHostForControl(context);
        }
        this.assertAdmissionContextCurrent(context, 'intent-startup-complete');
      }
      if (attempt === 0 && explicitControl && this.state === 'stopped') {
        context.manualRecovery = true;
        await this.enqueueManualControlStartup(context, () => this.startInternal(
          { manualRecovery: true, reason: 'control-intent-first-start' }, true, context));
      }
      // T0 manual-control invariant: a reachable Host in a terminal local
      // state must enter the existing authenticated Close -> exit -> re-open
      // path before applyMutation checks ready/awaiting-control. Without this
      // handoff, a valid handshake is followed by an immediate local
      // "current state is fault-locked" throw, so the user click can never
      // reach the recovery owner. The recovery path still enforces native
      // sleep, HC cleanup, authentication, and write admission.
      // A settled, rejected handshake can retain the original resident owner.
      // Re-enter the normal launcher identity/adoption + handshake path; a
      // local startup mirror must not block the next explicit curve/preset.
      const terminalManualState = attempt === 0 && explicitControl &&
        (this.closedHostAwaitingExit || this.state === 'fault-locked' || this.state === 'conflict-locked' || this.state === 'unknown'
          || ((this.state === 'starting' || this.state === 'handshaking' || !this.writeReady) && this.process !== null));
      if (terminalManualState) {
        context.manualRecovery = true;
        fanLifecycleEvidence('lifecycle.manual-terminal-retry-requested', {
          action: context.action,
          generation: context.generation,
          state: this.state,
          reason: this.writeReady ? 'explicit-control-reopens-terminal-host' : 'explicit-control-refreshes-unconfirmed-handshake',
        });
        await this.reopenTerminalHostForControl(context);
      }
      // The renderer can still hold a local ready mirror after a resident Host
      // has faulted. Probe the authoritative state once for an explicit curve
      // request so that remote FaultLocked/unknown reaches the same manual
      // Close -> exit -> re-open owner before the write point rejects it.
      // A newly launched Host has no prior HC session whose remote terminal
      // state can diverge from this bridge. Skip the extra read on the first
      // manual enable to keep the normal path handshake -> Open -> OpenEvents
      // -> lease -> write. Retain the probe for an adopted/reused Host or a
      // process that already crossed a prior HC session boundary, where the
      // FAN-1034 remote FaultLocked rescue is actually needed.
      // Local Ready/lease/curve can lag a remote FaultLocked state. Keep the
      // FAN-1034 rescue probe on established/adopted/half-open sessions; omit
      // it only before the first HC Open of a freshly launched Host.
      const remoteTerminalProbeEligible = this.process?.adopted === true
        || this.opened || this.eventsOpened || this.lease !== null || this.activeCurve !== null;
      if (attempt === 0 && explicitControl && !terminalManualState && remoteTerminalProbeEligible
          && (this.state === 'ready' || this.state === 'awaiting-control' || this.state === 'suspended')) {
        // A same-generation wake retires this read, not the accepted manual intent.
        // Reuse the current-session probe and its original two-read/deadline bound.
        const probe = await this.readCurrentRecoveryState(context, RESUME_WAIT_MIN_PROBE_TIMEOUT_MS);
        const ownership = this.recoveryReadOwnership(context, probe);
        if (ownership === 'superseded') throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:manual-terminal-remote-probe');
        const remote = ownership === 'current' ? probe.remote : null;
        if (ownership === 'current' && probe.failure && isTerminalFanControlRefusal(probe.failure)) {
          this.parkTerminalControlRefusal(context.intentRevision, context.generation, probe.hostProcess, probe.epoch, probe.failure);
          throw probe.failure;
        }
        this.assertAdmissionContextCurrent(context, 'manual-terminal-remote-probe');
        const remoteTerminal = remote !== null && (
          remote.state === 'FaultLocked' || remote.state === 'ListenerFaultLocked'
          || remote.unknownState === true || hasFailedFanOperation(remote, context.generation)
          || (remote.state === 'Stopped' && hasRetiredFanResourceBoundary(remote)));
        if (remoteTerminal) {
          this.syncRemoteSessionState(remote);
          context.manualRecovery = true;
          fanLifecycleEvidence('lifecycle.manual-terminal-retry-requested', {
            action: context.action,
            generation: context.generation,
            state: remote.state,
            reason: 'remote-terminal-host-probe',
          });
          await this.reopenTerminalHostForControl(context);
        } else if (remote?.factoryType === 'HandheldCompanion.Devices.GPDWin4' && isColdUnopenedFanHost(remote)
            && remote.win4OpenFailure?.generation === context.generation && remote.win4OpenFailure.cleanupComplete === true
            && this.coordinator.isWakeReady(context.generation)) {
          // A failed cold Open has no Host wake receipt. Only an explicit new ON
          // may use the existing cold admission, which rereads native permission.
          await this.enqueue(async () => {
            if (this.recoveryReadOwnership(context, probe) !== 'current')
              throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:manual-win4-open-retry');
            this.opened = false;
            this.eventsOpened = false;
            this.explicitOpenBinding = null;
            this.explicitOpenOrigin = null;
            this.coldOpenAdmission = { sessionGeneration: this.sessionGeneration,
              powerGeneration: context.generation, processId: context.hostPid };
          });
        } else if (remote && this.retiredSourceSessionNeedsOpen(remote, context.generation)) {
          // Same-generation source retirement is not a sleep resume. Serialize
          // with the existing owner and recheck the exact read before reopening.
          context.manualRecovery = true;
          await this.enqueue(async () => {
            if (this.recoveryReadOwnership(context, probe) !== 'current')
              throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:manual-source-retirement');
            await this.completeHcOpenForAdmission(remote, context);
          });
        }
      }
      const manualRecoveryWindow = this.isSleepWindow()
        || this.state === 'suspended'
        || this.recoveryIntent?.manual === true
        || (context.generation > 0 && this.admittedPowerGeneration < context.generation);
      if (attempt === 0 && explicitControl && manualRecoveryWindow
          && (!this.hasWakeContext(context.generation) || this.state === 'suspended')) {
        // An explicit curve/preset action is the Fan T0 rescue path. It may
        // recover a stale Suspended native snapshot even when the renderer
        // missed every public resume notification. It never admits a write
        // while the native phase is still actively entering sleep.
        context.manualRecovery = true;
        fanLifecycleEvidence('lifecycle.manual-wake-recovery-requested', {
          action: context.action,
          generation: context.generation,
          state: this.state,
          reason: 'explicit-control-without-current-wake-context',
        });
        // A prior bounded native wait can leave a Suspended local mirror with
        // a valid wake context. Re-enter its current Host admission on a new
        // explicit intent; a previous ACK must not block retry for the whole generation.
        const adopted = this.hasWakeContext(context.generation)
          || await this.observeCurrentNativeWakeWithManualWait(context, true);
        if (adopted && this.process) {
          try {
            await this.enqueueWithManualNativeWakeWait(
              () => this.rearmAfterWakeForControlAdmission('manual-missed-wake-edge', true), false);
          } catch (error) {
            if (!(error instanceof FanManualUnboundSessionRequired)) throw error;
            await this.enqueueManualControlStartup(context, () => this.startInternal(
              { manualRecovery: true, reason: 'manual-unbound-missed-wake-edge' }, true, context,
            ));
          }
        } else if (!adopted) {
          this.noteRecoveryIntentPending('manual-missed-wake-edge', context.generation, true);
        }
        this.assertAdmissionContextCurrent(context, 'manual-wake-rearm');
      }
      // A previous ON can have completed Open before OFF/new curve cancelled
      // its remaining steps. Only that exact current session may finish Events;
      // rearm checks native permission and never asks it for a phantom resume.
      if (attempt === 0 && explicitControl && !this.eventsOpened && this.hasCurrentOriginalHcOpenOrigin(context.generation)) {
        context.manualRecovery = true;
        // Stay behind the previous HC call; a new curve may arrive while its
        // OpenEvents is still awaiting. Never race a second subscription/restore.
        await this.enqueueWithManualNativeWakeWait(async () => {
          this.assertAdmissionContextCurrent(context, 'original-open-queue-entry');
          await this.rearmAfterWakeForControlAdmission('manual-original-open-completion', true);
        });
        this.assertAdmissionContextCurrent(context, 'original-open-completion');
      }
      // 每一次尝试都从**同一份**准入上下文出发（含首次与队列内重入的共用截止）。
      const admission = this.resumeAdmissionWait(context.action, context);
      if (admission) {
        await admission;
        this.assertIntentStillCurrent(context.intentRevision, context.action);
      }
      try {
        // G7（§3.3.2）：**已准入**的写入按既有队列契约执行——串行队列的既有语义是
        // "已入队的曲线请求先完成，随后到达的 suspend 才执行"（T0：不得在睡眠事务开始后
        // 再写，也不得让后到的意图穿过队列）。陈旧回包的保护落在**每个 await 边界**：
        // 准入探测后、协调等待每次回包后、以及唤醒重放最终写前（replayResumeCurve）。
        const result = await this.enqueue(async () => {
          if (context.requestCurrent) await this.requireControlRequestCurrent(context);
          if (attempt > 0) this.assertIntentStillCurrent(context.intentRevision, 'control-retry-queue');
          if (lastError instanceof FanWakeMetadataTimeout) lastError.assertOwner();
          const recovered = this.completedRecoveryWrite;
          if ((context.action === 'apply' || context.action === 'apply-preset' || context.action === 'resume')
              && recovered && recovered.generation === context.generation
              && recovered.intentRevision === context.intentRevision
              && recovered.hostSession === this.coordinatorSession
              && recovered.session === this.sessionGeneration && recovered.process === this.process
              && recovered.epoch === this.heartbeatEpoch
              && recovered.curve === this.activeCurve && this.state === 'ready'
              && this.isResumeReplayCurrent(context.generation, context.intentRevision)) {
            this.completedRecoveryWrite = null;
            return recovered.response as T;
          }
          const mutationEpoch = this.heartbeatEpoch;
          const mutationSession = this.sessionGeneration + (this.opened ? 0 : 1);
          let written: T;
          try { written = await mutate(); }
          catch (error) {
            context.failedMutationEpoch = mutationEpoch;
            context.failedMutationSession = mutationSession;
            if (explicitControl || context.action === 'power-line-reapply') this.retireLifecycleAfterUncertainMutation(context, error);
            throw error;
          }
          if (written !== undefined) this.assertControlWriteCompletionCurrent(written);
          // Settle inside the same queue operation as the successful write.
          // Otherwise the next queued owner can run before this await resumes
          // and write the identical staged curve a second time.
          if (this.recoveryIntent && this.isResumeReplayCurrent(context.generation, context.intentRevision)) {
            this.settleRecoveryTaskIfAny('curve-written-by-control');
          }
          return written;
        });
        if (context.manualRecovery) {
          fanLifecycleEvidence('lifecycle.manual-wake-recovery-completed', {
            action: context.action,
            generation: context.generation,
            state: this.state,
            reason: 'curve-write-succeeded-after-manual-rearm',
          });
        }
        return result;
      } catch (error) {
        // FAN-941: this cancelled request must not retry its old curve. The
        // continuous recovery owner keeps its separate newer-generation policy.
        if (error instanceof Error && error.message.startsWith('FAN_CONTROL_INTENT_SUPERSEDED:')) throw error;
        if (error instanceof FanAutomaticNativeWakePending) throw error;
        this.assertIntentStillCurrent(context.intentRevision, 'control-failure');
        onFailure(attempt, error);
        lastError = error;
        if (context.manualRecovery && (attempt === 1 || isNonRetryableControlError(error))) {
          fanLifecycleEvidence('lifecycle.manual-wake-recovery-failed', {
            action: context.action,
            generation: context.generation,
            state: this.state,
            error: describeUnknownError(error),
            attempt: attempt + 1,
          });
        }
        // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
        // 不再进入 conflict/fault-lock：保持当前状态 + 抛错。
        if (isExternalFanControlConflict(error) || isNonRetryableControlError(error)) throw error;
        if (attempt === 1) throw error;
        if (error instanceof FanWakeMetadataTimeout) {
          // Release the queue while the timed-out STA call retires. Reuse
          // the existing second attempt, including wake admission.
          await new Promise<void>(resolve => setTimeout(resolve, 1000));
          error.assertOwner();
          continue;
        }
        // §3.3.6：只有合法 `POWER_RESUMING` 才允许释放队列、回到协调等待后重入一次；
        // 其余瞬态失败沿用 R2 的单次重试（不再用队列内 500 ms 延时充当慢恢复兜底）。
        if (isPowerResumingError(error)) {
          // A wake may start inside Ready publication before any RPC. Keep the
          // original curve/preset closure through the existing finite native wait.
          if (explicitControl && this.isSleepWindow() && !this.coordinator.isWakeReady(context.generation)) {
            await this.waitForManualNativeWriteBoundary(context);
            await this.observeCurrentNativeWakeWithManualWait(context, true);
            this.assertAdmissionContextCurrent(context, 'control-retry-native-wake');
          }
          fanLifecycleEvidence('lifecycle.resume-wait-queue-reentry', {
            action: context.action,
            generation: context.generation,
            intentRevision: context.intentRevision,
          });
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(finalMessage);
  }

  private async applyMutation(nodes: readonly FanNode[], intentRevision = this.controlIntentRevisionValue,
    requestContext?: FanAdmissionContext, assertWakeWriteCurrent?: () => Promise<void>,
    assertReadbackCurrent?: () => void, temperatureReplay?: Parameters<FanApiAdapter['enable']>[2]): Promise<FanState> {
    if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
    assertReadbackCurrent?.();
    if (this.closedHostAwaitingExit) throw new Error('Fan Host 旧实例退出尚未确认，请明确重试');
    // Preserve requests already admitted in queue order; only an intent arriving
    // during this operation's await boundaries cancels its not-yet-submitted write.
    const admittedIntentRevision = this.controlIntentRevisionValue;
    if (this.state === 'stopped') {
      const gate = assertWakeWriteCurrent ? await this.startInternal({}, true, undefined, this.controlCancellationRevisionValue,
        undefined, assertWakeWriteCurrent) : await this.startInternal();
      if (!gate.allowed) throw new Error(gate.reason);
    }
    this.assertIntentStillCurrent(admittedIntentRevision, 'enable-before-session');
    if (this.state !== 'ready' && this.state !== 'awaiting-control') {
      throw new Error(`Fan Host 当前不可控制: ${this.state}`);
    }
    if (!this.writeReady) throw new Error('当前风扇数据路线已识别，但真实写入/恢复尚未验证');
    this.ensureCoordinatorSession();
    const failureGeneration = this.powerGeneration;
    const failureProcess = this.process;
    const failureEpoch = this.heartbeatEpoch;
    let submittedSession: number | undefined, submittedLease: FanLease | null | undefined;
    try {
      if (!this.opened) {
        this.advanceSessionGeneration();
        // Mark the session before the call. HC/Open can touch EC and then
        // throw; recovery must therefore attempt OEM restore even when the
        // promise rejects before the normal success assignment.
        this.opened = true;
        const origin = this.beginOriginalHcOpen();
        const opened = await this.adapter.open();
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
        this.acknowledgeOriginalHcOpen(opened, origin);
        this.syncRemoteSessionState(opened);
        this.assertIntentStillCurrent(admittedIntentRevision, 'enable-after-open');
        if (assertWakeWriteCurrent) {
          await assertWakeWriteCurrent();
          if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
        }
      }
      if (!this.eventsOpened) {
        const openGeneration = this.powerGeneration;
        const eventsOpened = await this.adapter.openEvents();
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
        this.assertIntentStillCurrent(admittedIntentRevision, 'session-open-events-completed');
        this.eventsOpened = true;
        this.bindExplicitHcOpen(eventsOpened, openGeneration);
        this.syncRemoteSessionState(eventsOpened);
        this.assertIntentStillCurrent(admittedIntentRevision, 'enable-after-open-events');
        if (assertWakeWriteCurrent) {
          await assertWakeWriteCurrent();
          if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
        }
      }
      const acquiringWakeLease = assertWakeWriteCurrent && !this.lease;
      await this.ensureLeaseForMutation(admittedIntentRevision);
      if (acquiringWakeLease) await assertWakeWriteCurrent();
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
      // FAN-941: disable/Close can cancel intent while HC Open or lease acquisition awaits.
      // Retain the opened session for ordered cleanup, but never submit the cancelled curve.
      this.assertIntentStillCurrent(admittedIntentRevision, 'enable-before-write');
      this.admitCoordinatorHcReady();
      const writeSession = this.sessionGeneration, writeProcess = this.process;
      const writeEpoch = this.heartbeatEpoch, writeRecoveryToken = this.recoveryToken;
      this.setState('ready');
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
      this.assertControlWriteAdmissionCurrent(admittedIntentRevision, writeSession, writeProcess, writeEpoch, writeRecoveryToken);
      assertReadbackCurrent?.();
      this.admitCoordinatorWrite('enable');
      const writePowerLineRevision = this.powerLineReplayRevision;
      submittedSession = writeSession;
      submittedLease = this.lease;
      const applied = await this.adapter.enable(nodes, submittedLease?.leaseId, temperatureReplay);
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
      // A successful hardware reply belongs to the submitted old request.
      // OFF/new sleep/new curve may have retired it while the reply was in flight.
      this.assertIntentStillCurrent(admittedIntentRevision, 'enable-after-write');
      this.assertControlWriteReceiptCurrent(writeSession, writeProcess, writeEpoch, writeRecoveryToken);
      assertReadbackCurrent?.();
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 写曲线后仅更新曲线句柄；续租心跳由 ensureLeaseForMutation 维护（第七十七批 C）；
      // fan-guard / emit 保活不复活（E9 删除面）。
      this.activeCurve = cloneFanNodes(nodes);
      if (intentRevision === this.controlIntentRevisionValue) this.desiredCurve = cloneFanNodes(nodes);
      this.rememberActiveCurveReceipt(applied);
      this.observeControlDisplay(applied);
      // Display subscribers may synchronously hand control to a newer owner.
      this.assertIntentStillCurrent(admittedIntentRevision, 'enable-after-display');
      this.assertControlWriteReceiptCurrent(writeSession, writeProcess, writeEpoch, writeRecoveryToken);
      this.rememberControlWriteCompletion(applied, admittedIntentRevision, writeSession, writeProcess, writeEpoch, writeRecoveryToken, writePowerLineRevision);
      return applied;
    } catch (error) {
      // The later queued owner owns cleanup/session reconciliation. Do not
      // let this retired reply resync over its power or control state.
      if (error instanceof FanAutomaticNativeWakePending) throw error;
      if (error instanceof Error && error.message.startsWith('FAN_CONTROL_INTENT_SUPERSEDED:')) throw error;
      if (temperatureReplay && error instanceof FanApiError && error.errorCode === 'FAN_TEMPERATURE_HANDOFF_RETIRED') throw error;
      if (submittedSession !== undefined && (submittedSession !== this.sessionGeneration || submittedLease !== this.lease))
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:enable-failure-owner');
      if (isTerminalFanControlRefusal(error)) {
        this.parkTerminalControlRefusal(admittedIntentRevision, failureGeneration, failureProcess, failureEpoch, error);
        throw error;
      }
      // FAN-927 §4.4：Host 在写入点明确拒绝 LEASE_INVALID，说明本请求曲线**未执行**。
      // 丢弃已知失效的本地 lease，让 mutateWithBoundedRetry 的那一次重试走 fresh acquire
      // 并重提同一曲线；超时/断连（结果未知）不在此列。
      if (isLeaseInvalidError(error)) {
        fanDiagnosticLog('lifecycle.lease-invalid-on-write', { state: this.state, action: 'apply' });
        this.lease = null;
        this.stopHeartbeat();
      }
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 保持当前状态 + 抛错；不再 recoverAfterMutationFailure。
      // 920 F-3：但 Host 可能已在本次失败中关闭了 HC 会话，必须按权威快照回灌
      // 会话标志，否则 apply()/applyPreset() 的那次重试会跳过 Open/OpenEvents。
      await this.resyncSessionFromHost(admittedIntentRevision, failureGeneration, failureProcess, failureEpoch, error);
      throw error;
    }
  }

  private async applyPresetMutation(name: 'soft' | 'balanced' | 'aggressive', nodes?: readonly FanNode[], intentRevision = this.controlIntentRevisionValue, requestContext?: FanAdmissionContext): Promise<FanState> {
    if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
    if (this.closedHostAwaitingExit) throw new Error('Fan Host 旧实例退出尚未确认，请明确重试');
    // Preserve requests already admitted in queue order; only an intent arriving
    // during this operation's await boundaries cancels its not-yet-submitted write.
    const admittedIntentRevision = this.controlIntentRevisionValue;
    if (this.state === 'stopped') {
      const gate = await this.startInternal();
      if (!gate.allowed) throw new Error(gate.reason);
    }
    this.assertIntentStillCurrent(admittedIntentRevision, 'preset-before-session');
    if (this.state !== 'ready' && this.state !== 'awaiting-control') {
      throw new Error(`Fan Host 当前不可控制: ${this.state}`);
    }
    if (!this.writeReady) throw new Error('当前风扇数据路线已识别，但真实写入/恢复尚未验证');
    this.ensureCoordinatorSession();
    const failureGeneration = this.powerGeneration;
    const failureProcess = this.process;
    const failureEpoch = this.heartbeatEpoch;
    let submittedSession: number | undefined, submittedLease: FanLease | null | undefined;
    try {
      if (!this.opened) {
        this.advanceSessionGeneration();
        this.opened = true;
        const origin = this.beginOriginalHcOpen();
        const opened = await this.adapter.open();
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
        this.acknowledgeOriginalHcOpen(opened, origin);
        this.syncRemoteSessionState(opened);
        this.assertIntentStillCurrent(admittedIntentRevision, 'preset-after-open');
      }
      if (!this.eventsOpened) {
        const openGeneration = this.powerGeneration;
        const eventsOpened = await this.adapter.openEvents();
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
        this.assertIntentStillCurrent(admittedIntentRevision, 'session-open-events-completed');
        this.eventsOpened = true;
        this.bindExplicitHcOpen(eventsOpened, openGeneration);
        this.syncRemoteSessionState(eventsOpened);
        this.assertIntentStillCurrent(admittedIntentRevision, 'preset-after-open-events');
      }
      await this.ensureLeaseForMutation(admittedIntentRevision);
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
      // FAN-941: disable/Close can cancel intent while HC Open or lease acquisition awaits.
      // Retain the opened session for ordered cleanup, but never submit the cancelled curve.
      this.assertIntentStillCurrent(admittedIntentRevision, 'preset-before-write');
      this.admitCoordinatorHcReady();
      const writeSession = this.sessionGeneration, writeProcess = this.process;
      const writeEpoch = this.heartbeatEpoch, writeRecoveryToken = this.recoveryToken;
      this.setState('ready');
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
      this.assertControlWriteAdmissionCurrent(admittedIntentRevision, writeSession, writeProcess, writeEpoch, writeRecoveryToken);
      this.admitCoordinatorWrite('preset');
      const writePowerLineRevision = this.powerLineReplayRevision;
      submittedSession = writeSession;
      submittedLease = this.lease;
      const applied = await this.adapter.applyPreset(name, submittedLease?.leaseId, nodes);
        if (requestContext?.requestCurrent) await this.requireControlRequestCurrent(requestContext);
      this.assertIntentStillCurrent(admittedIntentRevision, 'preset-after-write');
      this.assertControlWriteReceiptCurrent(writeSession, writeProcess, writeEpoch, writeRecoveryToken);
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 写曲线后仅更新曲线句柄；续租心跳由 ensureLeaseForMutation 维护（第七十七批 C）。
      // A name-only preset was resolved by this Host, not by the caller's old curve.
      const appliedNodes = nodes ?? (isFanReplayCurve(applied.activeCurve) ? applied.activeCurve : null);
      this.activeCurve = appliedNodes ? cloneFanNodes(appliedNodes) : null;
      if (intentRevision === this.controlIntentRevisionValue) {
        this.desiredCurve = appliedNodes ? cloneFanNodes(appliedNodes) : null;
        if (!nodes) this.resumeCurve = null;
      }
      this.rememberActiveCurveReceipt(applied);
      this.observeControlDisplay(applied);
      // Display subscribers may synchronously hand control to a newer owner.
      this.assertIntentStillCurrent(admittedIntentRevision, 'preset-after-display');
      this.assertControlWriteReceiptCurrent(writeSession, writeProcess, writeEpoch, writeRecoveryToken);
      this.rememberControlWriteCompletion(applied, admittedIntentRevision, writeSession, writeProcess, writeEpoch, writeRecoveryToken, writePowerLineRevision);
      return applied;
    } catch (error) {
      // The later queued owner owns cleanup/session reconciliation. Do not
      // let this retired reply resync over its power or control state.
      if (error instanceof Error && error.message.startsWith('FAN_CONTROL_INTENT_SUPERSEDED:')) throw error;
      if (submittedSession !== undefined && (submittedSession !== this.sessionGeneration || submittedLease !== this.lease))
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:preset-failure-owner');
      if (isTerminalFanControlRefusal(error)) {
        this.parkTerminalControlRefusal(admittedIntentRevision, failureGeneration, failureProcess, failureEpoch, error);
        throw error;
      }
      // FAN-927 §4.4：Preset 归并到与 apply 同一路径——写入点 LEASE_INVALID 同样只允许
      // 一次重新 acquire + 重提（由 mutateWithBoundedRetry 的那一次重试完成）。
      if (isLeaseInvalidError(error)) {
        fanDiagnosticLog('lifecycle.lease-invalid-on-write', { state: this.state, action: 'apply-preset' });
        this.lease = null;
        this.stopHeartbeat();
      }
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 保持当前状态 + 抛错；不再 recoverAfterMutationFailure。
      // 920 F-3：但 Host 可能已在本次失败中关闭了 HC 会话，必须按权威快照回灌
      // 会话标志，否则 apply()/applyPreset() 的那次重试会跳过 Open/OpenEvents。
      await this.resyncSessionFromHost(admittedIntentRevision, failureGeneration, failureProcess, failureEpoch, error);
      throw error;
    }
  }

  /** Disable the curve, restore OEM control and release the lease. The optional
   * observer receives a one-shot software release witness, not physical proof.
   * Recheck the predicate immediately before publishing delayed feedback. */
  async disable(onRelease?: (stillCurrent: () => boolean) => void): Promise<FanState> {
    this.nativeIntentReattachmentRevoked = true;
    this.controlCancellationRevisionValue += 1;
    this.recordStartupWakeOff();
    // R2（§4.3）：明确关闭是**终止性用户意图**——同步使旧恢复等待/旧重放失效（入队前）。
    this.controlIntentRevisionValue += 1;
    const witness = onRelease && this.process && !this.isSleepWindow() ? {
      process: this.process, session: this.sessionGeneration, revision: this.controlIntentRevisionValue,
      generation: this.powerGeneration, epoch: this.heartbeatEpoch + 1, power: getSharedPowerLifecycle(),
      sourceGeneration: this.sourceSessionGeneration,
      // A lease alone could belong to an open that never applied a curve.
      activeLeaseId: this.activeCurve ? this.lease?.leaseId : undefined,
    } : undefined;
    const stillCurrent = witness && (() => {
      if (witness.revision !== this.controlIntentRevisionValue || witness.process !== this.process
          || witness.session !== this.sessionGeneration || witness.generation !== this.powerGeneration
          || (witness.sourceGeneration !== undefined && witness.sourceGeneration !== this.sourceSessionGeneration)
          || witness.epoch !== this.heartbeatEpoch || this.isSleepWindow()
          || this.coordinator.currentPhase === 'stopping') return false;
      const power = getSharedPowerLifecycle();
      return power && witness.power ? isUiPowerReady(witness.power) && isUiPowerReady(power)
        && power.generation === witness.power.generation && power.suspendSerial === witness.power.suspendSerial
        && power.observedNotificationSequence === witness.power.observedNotificationSequence
        && power.admissionRevision === witness.power.admissionRevision : power === witness.power;
    });
    const reportRelease = onRelease && stillCurrent && (() => {
      if (!stillCurrent()) return;
      // An observer cannot change the OFF result or hold its queue open.
      try { void Promise.resolve(onRelease(stillCurrent)).catch(() => {}); } catch { /* observer only */ }
    });
    this.cancelResumeWait('disable');
    // FAN-938 R5 §3：disable 是终止性意图，取消 Fan 恢复 owner（不再持续重试）。
    this.cancelRecovery('disable');
    // OFF is terminal even while the serialized queue is still settling an
    // older request. Do not leave a curve for a new wake event to adopt.
    this.activeCurve = null;
    this.resumeCurve = null;
    this.desiredCurve = null;
    this.revokeCoordinatorWrites('disable');
    this.publishControlDisplay();
    this.invalidateHeartbeatEpoch(true);
    this.stopHeartbeat();
    return this.enqueue(async () => {
      fanDiagnosticLog('lifecycle.disable-begin', { state: this.state });
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 不再 disarm fan-guard（保活循环已删）。
      if (this.state === 'disabled' || this.state === 'stopped' || this.state === 'suspended') {
        let released = false;
        if (this.process) {
          // Cancel the resident Host's cached intent without an OEM write or
          // new Open. Local cancellation alone cannot stop its wake worker.
          const cancelled = await this.adapter.disable(undefined, { controlIntentOnly: true });
          if (cancelled.hardwareWritesEnabled === true || cancelled.hardwareWrites === true) {
            // The local phase may lag a completed Host resume. In that case
            // cancellation is followed by the original real release contract.
            this.syncRemoteSessionState(cancelled);
            released = await this.restoreAndRelease(cancelled.hardwareWrites === true && stillCurrent?.() === true);
          }
        }
        // A disable click is also an explicit cancellation of any deferred
        // post-sleep replay. Do not retain a curve that the user has already
        // asked to return to OEM control.
        // OFF cleared its intent before queuing. A later ON may already be staged.
        this.activeCurve = null;
        if (released) reportRelease?.();
        return { state: this.state, powerState: 'Unknown', hardwareWrites: false, hardwareWritesObserved: false };
      }
      if (this.state === 'fault-locked' || this.state === 'conflict-locked' || this.state === 'unknown') {
        // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
        // 不再 recoverLockedHostBeforeStart：保持当前状态 + 抛错。
        throw new Error(`Fan Host 当前处于 ${this.state}，保持当前状态，不做关闭恢复`);
      }
      let released = false;
      try {
        if (this.lease || this.opened) released = await this.restoreAndRelease(
          witness?.activeLeaseId !== undefined && witness.activeLeaseId === this.lease?.leaseId && stillCurrent?.() === true);
      } catch (error) {
        fanDiagnosticLog('lifecycle.disable-failure', { state: this.state, error: error instanceof Error ? error.message : String(error) });
        // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
        // 不再 waitForHostRecovery/adoptRecoveredHost：保持当前状态 + 抛错。
        throw error;
      }
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // /api/release-control mirrors HC's profile handoff to Hardware. The
      // resident HC device remains open until sleep or application exit;
      // keeping the remote Open/OpenEvents flags avoids re-running
      // subscriptions on the next enable.
      // Retiring the old control session cannot cancel a newer pending ON.
      this.activeCurve = null;
      this.setState('awaiting-control');
      const state = this.adapter.getState(undefined, 'release-readback');
      if (!released) return state;
      return state.then((value) => { reportRelease?.(); return value; });
    });
  }

  async heartbeat(): Promise<FanLease> {
    return this.renewHeartbeat(false);
  }

  private renewHeartbeat(fromTimer: false): Promise<FanLease>;
  private renewHeartbeat(fromTimer: true): Promise<void>;
  private renewHeartbeat(fromTimer: boolean): Promise<FanLease | void> {
    // Capture before enqueue: off/new intent can arrive while this renewal
    // waits behind a hardware operation, not only while its HTTP reply waits.
    const attempt: FanHeartbeatAttempt = {
      intentRevision: this.controlIntentRevisionValue,
      epoch: this.heartbeatEpoch,
      session: this.sessionGeneration,
      hostProcess: this.process,
      leaseId: this.lease?.leaseId ?? '',
      leaseGeneration: this.lease?.generation,
      generation: Math.max(0, Math.floor(this.powerGeneration)),
      hostPid: this.process?.pid ?? 0,
    };
    // Retain the exact process reference without allocating error-only context
    // during successful maintenance. Build that context only at the handoff.
    const selfHealProcess = attempt.hostProcess;
    // 租约协议完整性（第七十七批 C-①，2026-09-12 用户批准）：真续租——调用
    // Host /api/heartbeat 延长 TTL=15s 租约并回写 expiresAt/generation。
    // 明确失效清本地 lease 后惰性重建；回执未知保留原 token 供 Host 再验证。
    // 两者均不置锁（E9 删除面维持；HC 无锁对照）。
    // G8（FAN-926R 执行单 §4）：每次心跳捕获 lease 身份/Host 实例/代际/心跳代次；
    // 回包（成功与失败）只有**仍匹配**时才允许更新或清理自己的 lease。
    return this.enqueue(async () => {
      // Retire the queued predecessor before any cleanup of current maintenance.
      // A current missing lease still takes its original unavailable/stop path.
      if (this.lease ? !this.isHeartbeatResultCurrent(attempt) : !this.isHeartbeatIntentCurrent(attempt))
        throw new Error('FAN_HEARTBEAT_SUPERSEDED');
      // A fresh renderer can maintain a verified resident lease before it owns HC startup.
      const residentLease = this.state === 'stopped' && this.canRenewReattachedLease?.() === true;
      if ((this.state !== 'ready' && !residentLease) || !this.lease) {
        this.stopHeartbeat();
        throw new Error('Fan lease 不可用');
      }
      let renewed: FanLease;
      try {
        renewed = await this.adapter.heartbeat(attempt.leaseId);
        // The Host extends the expiry; it does not issue a new lease here.
        // A legacy lease may lack a generation, but a known one must survive.
        if (renewed.leaseId !== attempt.leaseId ||
            (attempt.leaseGeneration !== undefined && renewed.generation !== attempt.leaseGeneration)) {
          throw new FanApiError('风扇续租回执与当前租约不一致', 0, 'FAN_HTTP_RESULT_UNKNOWN', '/api/heartbeat');
        }
      } catch (error) {
        this.heartbeatTimerEvidence = null;
        // G8：**迟到**失败（睡眠/关闭边界或新代次已作废本代心跳）不得清新 lease，
        // 也不得触发任何 Open/Enable 重放。只有仍属本代心跳的失败才按原合同处理。
        if (!this.isHeartbeatResultCurrent(attempt)) {
          fanDiagnosticLog('lifecycle.heartbeat-stale-failure-ignored', {
            state: this.state,
            leaseId: attempt.leaseId,
            error: describeUnknownError(error),
          });
          throw error;
        }
        this.noteHeartbeatFailure(attempt, error);
        fanDiagnosticLogLazy('lifecycle.heartbeat-failure', () => ({ state: this.state, error: describeUnknownError(error) }));
        // A missing acknowledgement does not invalidate the issued token.
        // Keep its unchanged receipt and the existing cadence; the next Host
        // request still validates the token/expiry before any device operation.
        // Never infer renewal success or replay a curve from this uncertainty.
        if (isTerminalFanControlRefusal(error)) {
          this.parkTerminalControlRefusal(attempt.intentRevision, attempt.generation, selfHealProcess, attempt.epoch, error);
          throw error;
        }
        // A declared current session fault cannot renew this issued lease.
        // Retire its cadence and let the one bounded owner inspect HC retirement;
        // an unknown transport/server result still preserves its lease below.
        if (isDeclaredFanSessionFault(error)) {
          this.retireFaultedHeartbeat();
          attempt.epoch = this.heartbeatEpoch;
          this.publishControlDisplay();
          this.retainControlForSelfHeal({
            action: 'heartbeat-self-heal', intentRevision: attempt.intentRevision, generation: attempt.generation,
            hostPid: attempt.hostPid, hostProcess: selfHealProcess,
          }, this.desiredCurve ?? this.activeCurve ?? undefined, error);
          throw error;
        }
        if (controlSelfHealMode(error) === 'observe-only'
            || (error instanceof FanApiError && error.errorCode === 'HC_OPERATION_BUSY')) throw error;
        // Retire old reads with the local lease proof. Only this verified
        // failure may continue its repair in the new epoch.
        this.invalidateHeartbeatEpoch();
        attempt.epoch = this.heartbeatEpoch;
        this.lease = null;
        this.stopHeartbeat();
        this.publishControlDisplay();
        // 租约协议完整性第四件（批85 F7-a，2026-09-12 用户授权）：排除未知回执后的失败
        // 若仍有活跃曲线（activeCurve），自动重新 acquireControl → 重写曲线
        // （applyMutation 内含 ensureLeaseForMutation 重新 acquire + 重启心跳）。
        // 失败只记 lifecycle.lease-reacquire-failed，不置锁（E9 删除面：无
        // fault/conflict 锁、无自愈 worker——单次重试，非循环守卫）。
        // 批93（2026-09-12 回滚单）：睡眠窗守卫——suspend 事件窗（本机
        // suspending/suspended/resuming，或远端 suspended）内自动重获会被
        // Host 端门拒（0912-18 实测 lifecycle.lease-reacquire-failed）；醒来
        // 后由 resume 事件驱动重建夺回，此处直接跳过（保留 F7-a 本身的动作）。
        // G8：睡眠/恢复拒绝**不得**从 catch 直接重放曲线；这一幕由上面的守卫与
        // 心跳代次失效共同保证——边界之后本代失败已被判定为 stale，走不到这里。
        if (this.stateValue === 'suspended' || this.isSleepWindow()) {
          fanDiagnosticLog('lifecycle.lease-reacquire-deferred-suspend', { state: this.state });
          throw error;
        }
        if (this.recoveryIntent !== null) {
          fanDiagnosticLog('lifecycle.lease-reacquire-deferred-owner', { state: this.state, recoveryState: this.recoveryState });
          throw error;
        }
        // Renewing a live lease is maintenance. Replacing an expired one after
        // a public wake may write the curve again, so reuse that wake's owner.
        if (isLeaseInvalidError(error) && this.publishedWakeAdmissionGeneration === attempt.generation) {
          if (this.isHeartbeatIntentCurrent(attempt) && this.hasActiveControlIntent())
            this.noteRecoveryIntentPending('heartbeat-expired-public-wake', attempt.generation, false, undefined,
              { requirePublishedWake: true });
          throw error;
        }
        // 920 F-3：Host 可能已在本次心跳失败中关闭了 HC 会话（route-lost 的
        // RecoverAfterHardwareFailure → RestoreHardware(close: true) 会清
        // OpenCalled/OpenEventsCalled）。先按权威快照回灌，下面的自愈重写才会
        // 重新 Open/OpenEvents，而不是写进一个已关闭的会话。
        const readback = await this.resyncSessionFromHost(attempt.intentRevision, attempt.generation, selfHealProcess, attempt.epoch);
        // The readback is another await boundary. An off/close/new curve
        // arriving there must not revive the previous autonomous write.
        if (!this.isHeartbeatIntentCurrent(attempt) || this.recoveryIntent !== null) throw error;
        // A stale sensor retired the source session. Reacquiring its lease
        // would restart the same curve without a fresh temperature sample.
        if (readback?.sourceFanMode === true && readback.sourceFanClosed === true &&
            readback.sourceFanClosePending === false && readback.hardwareWritesEnabled === false &&
            typeof readback.lastError === 'string' && readback.lastError.startsWith('HC_TEMPERATURE_STALE:')) {
          const stale = new FanApiError(readback.lastError, 409, 'HC_TEMPERATURE_STALE');
          this.parkTerminalControlRefusal(attempt.intentRevision, attempt.generation, selfHealProcess, attempt.epoch, stale);
          throw stale;
        }
        const curve = this.activeCurve ? cloneFanNodes(this.desiredCurve ?? this.activeCurve) : null;
        if (curve) {
          // The original repair may Open its own HC session once. Capture that
          // exact increment before the await; never adopt an arbitrary later one.
          const repairSession = this.sessionGeneration + (this.opened ? 0 : 1);
          try {
            const applied = await this.applyMutation(curve);
            this.assertControlWriteCompletionCurrent(applied);
            fanDiagnosticLog('lifecycle.lease-reacquired', { state: this.state });
            if (this.lease) return fromTimer ? undefined : { ...this.lease };
          } catch (reacquireError) {
            if (this.isHeartbeatIntentCurrent(attempt, repairSession)) this.retainControlForSelfHeal({
              action: 'heartbeat-self-heal', intentRevision: attempt.intentRevision, generation: attempt.generation,
              hostPid: attempt.hostPid, hostProcess: selfHealProcess,
            }, curve, reacquireError);
            fanDiagnosticLog('lifecycle.lease-reacquire-failed', {
              state: this.state,
              error: reacquireError instanceof Error ? reacquireError.message : String(reacquireError),
              activeCurve: this.activeCurve !== null,
            });
          }
        }
        throw error;
      }
      // G8：旧成功不得覆盖新 lease / 新周期。
      if (!this.isHeartbeatResultCurrent(attempt)) {
        this.heartbeatTimerEvidence = null;
        fanDiagnosticLog('lifecycle.heartbeat-stale-success-ignored', {
          state: this.state,
          leaseId: attempt.leaseId,
          renewedLeaseId: renewed.leaseId,
        });
        if (fromTimer) return;
        return this.lease ? { ...this.lease } : { ...renewed };
      }
      const failed = this.heartbeatFailureWindow;
      const sameFailedScope = failed !== null && this.isHeartbeatResultCurrent(failed.attempt) &&
        renewed.leaseId === attempt.leaseId;
      this.lease = renewed;
      this.finishHeartbeatFailure(sameFailedScope ? 'renewed' : 'scope-changed');
      // Do not await a successor on the same FIFO. The exact lease, receipt,
      // current curve and publication are rechecked again inside that queue.
      const hint = renewed.temperatureRecoveryId;
      if (typeof hint === 'string' && /^[a-f0-9]{32}$/.test(hint) && hint !== this.lastTemperatureReplay
          && renewed.leaseId === attempt.leaseId && this.isHeartbeatResultCurrent(attempt)) {
        const permit = this.temperaturePermit();
        if (permit) void this.recheckTemperatureSafetyHandoff(permit, () => this.isHeartbeatResultCurrent(attempt), hint);
      }
      if (fromTimer) return this.logTimerHeartbeatSuccess(attempt, renewed.generation);
      fanDiagnosticLogLazy('lifecycle.heartbeat-success', this.heartbeatSuccessDetails);
      return { ...this.lease };
    });
  }

  // Count only timer renewals whose replies the lifecycle actually accepted.
  // The per-request HTTP receipt and the renewal cadence are independent.
  private logTimerHeartbeatSuccess(attempt: FanHeartbeatAttempt, leaseGeneration: FanLease['generation']): void {
    if (!isNativeRuntime || !fanDiagnosticLoggingEnabled.value) {
      this.heartbeatTimerEvidence = null;
      return;
    }
    const loggingEpoch = getFanDiagnosticLoggingEpoch();
    const previous = this.heartbeatTimerEvidence;
    const sameWindow = previous !== null && previous.loggingEpoch === loggingEpoch && previous.state === this.state &&
      previous.leaseGeneration === leaseGeneration && previous.attempt.leaseId === attempt.leaseId &&
      this.isHeartbeatIntentCurrent(previous.attempt);
    if (!sameWindow) {
      this.heartbeatTimerEvidence = { attempt, loggingEpoch, state: this.state, leaseGeneration, count: 0 };
      fanDiagnosticLog('lifecycle.heartbeat-success', {
        state: this.state, generation: attempt.generation, observationKind: 'timer-first', confirmedTimerRenewals: 1,
      });
    } else if (++previous.count === 12) {
      fanDiagnosticLog('lifecycle.heartbeat-success', {
        state: this.state, generation: attempt.generation, observationKind: 'timer-batch', confirmedTimerRenewals: previous.count,
      });
      previous.count = 0;
    }
  }

  // Diagnostic only. Drive the summary from existing current results, not a new timer.
  private noteHeartbeatFailure(attempt: FanHeartbeatAttempt, error: unknown): void {
    if (!isNativeRuntime) return;
    const code = error instanceof FanApiError ? error.errorCode : undefined;
    const category: FanHeartbeatFailureCategory = code === 'FAN_PUBLIC_POWER_SUPERSEDED' ? 'power-superseded'
      : code === 'FAN_HTTP_RESULT_UNKNOWN' ? 'result-unknown' : code === 'HC_OPERATION_BUSY' ? 'busy'
      : code === 'LEASE_INVALID' || code === 'LEASE_REQUIRED' ? 'lease-refused' : 'other';
    const now = performance.now();
    const previous = this.heartbeatFailureWindow;
    if (previous === null || !this.isHeartbeatResultCurrent(previous.attempt)) {
      this.finishHeartbeatFailure('scope-changed');
      const current = { attempt: { ...attempt }, number: ++this.heartbeatFailureWindowNumber,
        category, count: 1, started: now, lastOffered: now };
      this.heartbeatFailureWindow = current;
      this.emitHeartbeatFailure(current, 'first', now);
      return;
    }
    previous.count += 1;
    const changed = previous.category !== category;
    previous.category = category;
    if (!changed && now - previous.lastOffered < 60_000) return;
    previous.lastOffered = now;
    this.emitHeartbeatFailure(previous, changed ? 'category-changed' : 'continuing', now);
  }

  private finishHeartbeatFailure(stage: 'renewed' | 'scope-changed' | 'stopped'): void {
    const window = this.heartbeatFailureWindow;
    if (window === null) return;
    this.heartbeatFailureWindow = null;
    this.emitHeartbeatFailure(window, stage, performance.now());
  }

  private emitHeartbeatFailure(window: FanHeartbeatFailureWindow, action: FanHeartbeatFailureStage, now: number): void {
    fanLifecycleEvidence('lifecycle.heartbeat-failure-window', {
      action, reason: window.category, generation: window.attempt.generation,
      controlScope: window.attempt.session, heartbeatEpoch: window.attempt.epoch,
      intentRevision: window.attempt.intentRevision, windowNumber: window.number,
      viewTimeOriginMs: Math.floor(performance.timeOrigin),
      failureCount: window.count, elapsedMs: Math.max(0, Math.floor(now - window.started)),
    });
  }

  /** G8（§4）：使所有**在途**心跳回包失效（不停止未来的 tick）。 */
  private invalidateHeartbeatEpoch(retainPendingAcquisitionForCleanup = false): void {
    this.finishHeartbeatFailure('scope-changed');
    this.heartbeatEpoch += 1;
    if (!retainPendingAcquisitionForCleanup) this.acquisitionBoundaryEpoch = this.heartbeatEpoch;
  }

  /** G8（§4）：回包是否仍属于**本代**心跳（代次/电源代次/Host 实例/自己认领的 lease）。 */
  private isHeartbeatIntentCurrent(attempt: FanHeartbeatAttempt, expectedSession = attempt.session): boolean {
    return attempt.intentRevision === this.controlIntentRevisionValue
      && attempt.epoch === this.heartbeatEpoch
      && expectedSession === this.sessionGeneration
      && attempt.hostProcess === this.process
      && attempt.generation === Math.max(0, Math.floor(this.powerGeneration))
      && attempt.hostPid === (this.process?.pid ?? 0);
  }

  private isHeartbeatResultCurrent(attempt: FanHeartbeatAttempt): boolean {
    return this.isHeartbeatIntentCurrent(attempt) && this.lease?.leaseId === attempt.leaseId
      && this.lease.generation === attempt.leaseGeneration;
  }

  /** 协调层协议完整性：lease 存活期间 5s 周期续租（TTL=15s 的续租侧义务）。 */
  private startHeartbeat(): void {
    // Curve updates do not renew the Host TTL. Preserve the existing cadence
    // so frequent manual work cannot postpone its next heartbeat indefinitely.
    if (this.heartbeatTimer !== null) return;
    const tick = () => {
      // A retired callback must not capture a successor's lease, even if
      // the runtime reused its numeric interval handle.
      if (this.heartbeatTick !== tick || this.timerHeartbeatPending) return;
      const finish = () => {
        if (this.timerHeartbeatPending === pending) this.timerHeartbeatPending = null;
      };
      const pending = this.renewHeartbeat(true).then(finish, finish);
      this.timerHeartbeatPending = pending;
    };
    this.heartbeatTimer = setInterval(tick, this.heartbeatIntervalMs);
    this.heartbeatTick = tick;
  }

  private retireFaultedHeartbeat(): void {
    this.invalidateHeartbeatEpoch();
    this.lease = null;
    this.stopHeartbeat();
  }

  private stopHeartbeat(): void {
    this.canRenewReattachedLease = null;
    this.finishHeartbeatFailure('stopped');
    this.heartbeatTimerEvidence = null;
    if (this.heartbeatTimer !== null) {
      const handle = this.heartbeatTimer;
      this.heartbeatTick = null;
      this.heartbeatTimer = null;
      clearInterval(handle);
    }
  }

  async suspend(): Promise<void> {
    this.explicitOpenOrigin = null;
    // R2（§4.3）：新一代睡眠必须让上一代的等待/重放**立即**失效（入队前同步取消）。
    this.controlIntentRevisionValue += 1;
    this.cancelResumeWait('suspend');
    return this.enqueue(async () => {
      fanDiagnosticLog('lifecycle.suspend-begin', { state: this.state });
      if (!this.enabled || this.state === 'disabled' || this.state === 'stopped') return;
      if (this.state === 'suspended') return;
      const curveToResume = this.desiredCurve ? cloneFanNodes(this.desiredCurve) : null;
      // suspend 零消息（E9 删除面维持：不发 adapter.suspend/协商、不做重试窗、不进锁态）。
      // 租约协议完整性第三件（第七十七批 C-③）：睡眠期 Host leaseTimer 仍会到期把
      // 风扇交回 OEM，本地 lease 已不可能有效——清空并停心跳；唤醒后 resume 经
      // ensureLeaseForMutation 重新 acquire + applyMutation 重写曲线（HC 事件驱动重写同义）。
      this.lease = null;
      this.stopHeartbeat();
      this.activeCurve = null;
      this.resumeCurve = curveToResume;
      if (curveToResume) this.desiredCurve = cloneFanNodes(curveToResume);
      this.coordinator.markSuspended();
      this.setState('suspended');
    });
  }

  /**
   * FAN-927 §3：**本 run 已确认的活动控制意图**。
   *
   * 判据只有"本实例确实成功启用过一条曲线"（active/resume/desired 三个曲线句柄之一在场）。
   * `side栏常驻`、`savedIdentity`、`configured`、`编辑/保存过曲线`、默认 `enabled` 开关
   * **都不是**活动意图——它们都不代表用户已成功建立控制。
   */
  private hasActiveControlIntent(): boolean {
    return this.activeCurve !== null || this.resumeCurve !== null || this.desiredCurve !== null;
  }

  /**
   * FAN-927 §5.1：同 run 渲染器重建 / §5.2 同系统启动内非正常退出后的重接。
   *
   * 本渲染实例本地没有任何曲线句柄时，才向 native 读取一次当前 run 责任 / 活动记录快照：
   * 只有 native 明确回答"仍有效"（本 run 已确认，或崩溃前仍有效且可匹配）才接续。
   * 无依据时**零动作**（不启动 Host、不发 HTTP、不写硬件）。
   *
   * 接续语义：已有可复用设备会话时只同步本地意图与客户端 lease，**不重开 HC、不重复下发同一曲线**。
   */
  async reattachRenderer(): Promise<boolean> {
    if (!this.enabled || this.isDisabledState()) return false;
    if (this.hasActiveControlIntent()) return false;
    return this.adoptNativeIntentSnapshot('renderer-reattach');
  }

  private captureIdleIntentObservation(): FanIdleIntentObservation {
    return { revision: this.controlIntentRevisionValue, generation: this.powerGeneration,
      session: this.sessionGeneration, hostPid: this.process?.pid ?? 0, recoveryToken: this.recoveryToken };
  }

  private isIdleIntentObservationCurrent(observation: FanIdleIntentObservation): boolean {
    return !this.hasActiveControlIntent() && this.isIdleIntentObservationScopeCurrent(observation);
  }

  private isIdleIntentObservationScopeCurrent(observation: FanIdleIntentObservation): boolean {
    return this.enabled && !this.isDisabledState() && !this.nativeIntentReattachmentRevoked
      && observation.revision === this.controlIntentRevisionValue && observation.generation === this.powerGeneration
      && observation.session === this.sessionGeneration && observation.hostPid === (this.process?.pid ?? 0)
      && observation.recoveryToken === this.recoveryToken;
  }

  /**
   * FAN-927 §3/§5：向 native 读一次活动记录并把**已确认的**意图同步成本地曲线句柄。
   * 只读一次、无依据即返回 false；不启动 Host、不发 HTTP、不写硬件。
   */
  private async adoptNativeIntentSnapshot(
    reason: string,
    preloaded?: FanActivitySnapshot | null,
  ): Promise<boolean> {
    const observation = this.captureIdleIntentObservation();
    const snapshot = preloaded !== undefined
      ? preloaded
      : await this.readNativeActivity().catch(() => null);
    // Native intent is a read receipt, never a new user command. Retire it
    // before copying its curve if OFF, a new control or another owner won.
    if (!this.isIdleIntentObservationCurrent(observation)) return false;
    if (!snapshot || (snapshot.active !== true && snapshot.recoverable !== true)) {
      fanDiagnosticLog('lifecycle.intent-snapshot-unusable', {
        reason,
        state: this.state,
        active: snapshot?.active === true,
        recoverable: snapshot?.recoverable === true,
      });
      return false;
    }
    const curve = Array.isArray(snapshot.curve) ? cloneFanNodes(snapshot.curve) : [];
    if (curve.length === 0) {
      fanDiagnosticLog('lifecycle.intent-snapshot-unusable', { reason, state: this.state, detail: 'record-without-curve' });
      return false;
    }
    // 只把"native 已确认的意图"同步成本地句柄；不触发任何额外 Open/Enable。
    this.desiredCurve = cloneFanNodes(curve);
    this.nativeReattachedCurve = snapshot.active === true ? this.desiredCurve : null;
    if (this.state === 'suspended' || this.state === 'stopped') this.resumeCurve = cloneFanNodes(curve);
    fanLifecycleEvidence('lifecycle.intent-snapshot-adopted', {
      reason,
      state: this.state,
      revision: snapshot.revision,
      recoverable: snapshot.recoverable === true,
      generation: this.powerGeneration,
    });
    return true;
  }

  /** FAN-927 §3：resume 资格判定里的"§5 有效恢复意图"分支。
   *
   * 注意与 §5 曲线接续的区别：**资格**只看 native 是否确认过活动意图（`active`/`recoverable`），
   * 不要求记录里带曲线——已有意图但曲线句柄缺失是"只恢复协调状态"的既有语义。
   */
  private async adoptRecoverableControlIntent(): Promise<boolean> {
    const observation = this.captureIdleIntentObservation();
    const snapshot = await this.readNativeActivity().catch(() => null);
    if (!this.isIdleIntentObservationCurrent(observation)) return false;
    const confirmed = snapshot?.active === true || snapshot?.recoverable === true;
    if (!confirmed) {
      fanDiagnosticLog('lifecycle.intent-snapshot-unusable', {
        reason: 'resume-intent-check',
        state: this.state,
        active: snapshot?.active === true,
        recoverable: snapshot?.recoverable === true,
      });
      return false;
    }
    const curve = Array.isArray(snapshot?.curve) ? cloneFanNodes(snapshot!.curve) : [];
    if (curve.length > 0 && !this.desiredCurve) {
      this.desiredCurve = cloneFanNodes(curve);
      if (this.state === 'suspended' || this.state === 'stopped') this.resumeCurve = cloneFanNodes(curve);
    }
    fanLifecycleEvidence('lifecycle.intent-snapshot-adopted', {
      reason: 'resume-intent-check',
      state: this.state,
      revision: snapshot?.revision ?? 0,
      recoverable: snapshot?.recoverable === true,
      generation: this.powerGeneration,
    });
    return true;
  }

  private readonly temperaturePermit = captureSharedPowerPublicationPermit;
  private lastTemperatureReplay?: string;
  async recheckTemperatureSafetyHandoff(
    permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>,
    viewCurrent: () => boolean,
    heartbeatHint?: string,
  ): Promise<boolean> {
    const { process, sessionGeneration, powerGeneration, heartbeatEpoch } = this;
    const revision = this.controlIntentRevisionValue;
    const lease = this.lease;
    const current = () => viewCurrent() && permit.current() && !!process && process === this.process &&
      sessionGeneration === this.sessionGeneration && powerGeneration === this.powerGeneration &&
      heartbeatEpoch === this.heartbeatEpoch && revision === this.controlIntentRevisionValue &&
      !!lease?.leaseId && lease.leaseId === this.lease?.leaseId && lease.generation === this.lease?.generation &&
      this.opened && this.eventsOpened && this.writeReady && this.state === 'ready' &&
      this.hasActiveControlIntent() && !this.recoveryIntent;
    if (!current()) return false;
    try {
      return await this.enqueue(async () => {
        if (!current()) return false;
        const remote = await this.adapter.getState(1500);
        const handoff = remote.temperatureSafetyHandoff;
        const applied = this.activeCurveReceipt;
        if (heartbeatHint !== undefined && (!applied || applied.curve !== this.activeCurve
            || applied.revision !== revision || applied.session !== sessionGeneration || applied.process !== process
            || applied.generation !== powerGeneration || applied.leaseId !== lease?.leaseId
            || applied.leaseGeneration !== lease?.generation || remote.controlAccepting !== true
            || remote.openCalled !== true || remote.openEventsCalled !== true
            || heartbeatHint !== handoff?.receiptId
            || heartbeatHint === this.lastTemperatureReplay || remote.state !== 'Ready'
            || remote.unknownState !== false || remote.hardwareWritesEnabled !== false
            || remote.oemRestoreConfirmed !== true || remote.recoveryReadbackRequired !== false
            || remote.hcCloseCleanupPending !== false || remote.closeCalled !== false
            || (remote.activeCurve != null && (!Array.isArray(remote.activeCurve) || remote.activeCurve.length > 0)))) return false;
        const curve = this.activeCurve;
        if (!current() || !curve?.length || !handoff ||
            typeof handoff.receiptId !== 'string' || !/^[a-f0-9]{32}$/.test(handoff.receiptId) ||
            !Number.isSafeInteger(handoff.leaseGeneration) || handoff.leaseGeneration <= 0 ||
            handoff.leaseGeneration !== lease?.generation || handoff.leaseGeneration !== remote.leaseGeneration ||
            remote.lease?.leaseId !== lease?.leaseId || remote.lease?.generation !== handoff.leaseGeneration ||
            !Number.isSafeInteger(handoff.powerOperationGeneration) || handoff.powerOperationGeneration < 0 ||
            handoff.powerOperationGeneration !== remote.powerOperationGeneration) return false;
        const requireCurrent = () => {
          if (!current()) throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:temperature-safety-handoff');
        };
        await this.applyMutation(cloneFanNodes(curve), revision, undefined, undefined, requireCurrent,
          { receiptId: handoff.receiptId, power: permit.wire });
        this.lastTemperatureReplay = handoff.receiptId;
        fanDiagnosticLog('lifecycle.temperature-handoff-reapplied', { powerGeneration, leaseGeneration: handoff.leaseGeneration,
          source: heartbeatHint === undefined ? 'display' : 'fresh-temperature-heartbeat' });
        return true;
      });
    } catch (error) {
      if (current()) fanDiagnosticLog('lifecycle.temperature-handoff-refused', { error: describeUnknownError(error) });
      return false;
    }
  }

  /**
   * FAN-929（2026-09-27 用户裁决）：AC/DC 电源档变化的**事件驱动重放**。
   *
   * 原 Host 侧 1 Hz profile watchdog 轮询负责"电源线变化后按新电源档重新套用曲线"。
   * 该轮询已按用户裁决改为事件驱动（稳态 0 tick），因此改由渲染器在收到 `power.acChanged`
   * 时用**当前曲线**重放一次；Host 仍在写入点做电源档对齐（重新捕获 HC 模板）与 route 就绪校验。
   * 无活动曲线、或无请求时**不发任何请求**。
   */
  async reapplyActiveCurve(reason: string, isCurrent?: () => boolean): Promise<boolean> {
    if (!this.enabled || this.isDisabledState() || isCurrent?.() === false) return false;
    const curve = this.desiredCurve ?? this.activeCurve;
    if (!curve?.length || (this.state !== 'ready' && this.state !== 'awaiting-control')) return false;
    const context = this.admissionContext('power-line-reapply', this.controlIntentRevisionValue);
    context.requestCurrent = isCurrent;
    context.requirePublishedWake = this.publishedWakeAdmissionGeneration === context.generation;
    this.powerLineReplayPending = { reason, revision: ++this.powerLineReplayRevision,
      context, session: this.sessionGeneration, epoch: this.heartbeatEpoch, isCurrent };
    // An automatic notification never refreshes an explicit self-heal budget.
    if (this.recoveryIntent || this.powerLineReplayTask) return false;
    return this.runPowerLineReplay();
  }

  private powerLineReplayIsCurrent(event: NonNullable<FanHostLifecycle['powerLineReplayPending']>, session = event.session): boolean {
    return event.isCurrent?.() !== false && this.enabled && !this.isDisabledState() && this.hasActiveControlIntent()
      && event.context.hostProcess === this.process && this.isAdmissionContextCurrent(event.context)
      && session === this.sessionGeneration && event.epoch === this.heartbeatEpoch;
  }

  private schedulePowerLineReplay(): void {
    if (!this.powerLineReplayPending || this.powerLineReplayTimer || this.powerLineReplayTask || this.recoveryIntent) return;
    // Let the original writer and its reusable completion receipt drain first.
    const timer = setTimeout(() => {
      this.powerLineReplayTimer = null;
      void this.runPowerLineReplay();
    }, 0);
    (timer as unknown as { unref?: () => void }).unref?.();
    this.powerLineReplayTimer = timer;
  }

  private runPowerLineReplay(): Promise<boolean> {
    if (this.powerLineReplayTask) return this.powerLineReplayTask;
    const event = this.powerLineReplayPending;
    if (!event || this.recoveryIntent) return Promise.resolve(false);
    // A direct notification has taken the scheduled callback's work.
    if (this.powerLineReplayTimer !== null) {
      clearTimeout(this.powerLineReplayTimer);
      this.powerLineReplayTimer = null;
    }
    this.powerLineReplayPending = null;
    const task = Promise.resolve().then(async () => {
      if (!this.powerLineReplayIsCurrent(event)) return false;
      const completion = this.controlWriteCompletion;
      // A real write dispatched after the notification already used the live
      // power-side template. Readback-only recovery does not grant this stamp.
      if (completion.response && completion.powerLineRevision >= event.revision
          && completion.revision === event.context.intentRevision && completion.session === event.session
          && completion.process === event.context.hostProcess && completion.epoch === event.epoch) return true;
      const curve = this.desiredCurve ?? this.activeCurve;
      if (!curve?.length) return false;
      const assertWakeCurrent = event.context.requirePublishedWake
        ? () => this.requirePublishedWakeForWrite(event.context.generation, event.context.intentRevision) : undefined;
      let handoffSession = event.session;
      try {
        await this.mutateWithBoundedRetry(event.context, async () => {
          if (!this.powerLineReplayIsCurrent(event))
            throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:power-line-replay');
          if (!this.recoveryIntent && assertWakeCurrent) await assertWakeCurrent();
          if (this.recoveryIntent) {
            this.powerLineReplayPending ??= event;
            throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:power-line-replay-owned');
          }
          // Open can advance this operation's own session once before the next grant check.
          handoffSession = this.sessionGeneration + (this.opened ? 0 : 1);
          return this.applyMutation(cloneFanNodes(curve), event.context.intentRevision, event.context, assertWakeCurrent);
        }, (attempt, error) => fanDiagnosticLog('lifecycle.power-line-reapply-attempt-failed', {
          reason: event.reason, attempt, error: describeUnknownError(error),
        }), 'Fan 电源档重应用失败');
        fanDiagnosticLog('lifecycle.power-line-reapply', { reason: event.reason, state: this.state, nodeCount: curve.length });
        return true;
      } catch (error) {
        if (error instanceof FanControlRequestExpired || event.isCurrent?.() === false) return false;
        if (error instanceof FanAutomaticNativeWakePending) {
          if (!this.recoveryIntent && this.powerLineReplayIsCurrent(event, handoffSession))
            this.noteRecoveryIntentPending('power-line-public-wake', event.context.generation, false, undefined,
              { requirePublishedWake: true });
          return false;
        }
        this.retainControlForSelfHeal(event.context, curve, error);
        fanDiagnosticLog('lifecycle.power-line-reapply-failed', { reason: event.reason, error: describeUnknownError(error) });
        return false;
      }
    });
    this.powerLineReplayTask = task;
    const finish = () => {
      if (this.powerLineReplayTask !== task) return;
      this.powerLineReplayTask = null;
      this.schedulePowerLineReplay();
    };
    void task.then(finish, finish);
    return task;
  }

  /**
   * FAN-927 §5.1：渲染器重建后接上**已存在**的控制会话。只同步，不重开 HC、不重复下发曲线。
   * 客户端 lease 缺失（例如新渲染实例还没拿回来）时按既有 acquire 协议取一次——
   * "R1 持有曲线但没有客户端 lease"**不能**据此判 Host 不健康。
   */
  async reattachExistingControlSession(): Promise<boolean> {
    if (!this.enabled || this.isDisabledState()) return false;
    if (!this.desiredCurve) return false;
    const revision = this.controlIntentRevisionValue;
    const generation = this.powerGeneration;
    const sessionGeneration = this.sessionGeneration;
    const hostProcess = this.process;
    const boundaryEpoch = this.acquisitionBoundaryEpoch;
    const sameHostBoundary = () => generation === this.powerGeneration && sessionGeneration === this.sessionGeneration
      && hostProcess === this.process && boundaryEpoch === this.acquisitionBoundaryEpoch;
    const stillCurrent = () => revision === this.controlIntentRevisionValue && sameHostBoundary() && !this.isDisabledState();
    // Keep lease acquisition and stale-result release ordered with manual apply/OFF/Close.
    return this.enqueue(async () => {
      if (!stillCurrent()) return false;
      const readEpoch = this.heartbeatEpoch;
      const current = () => stillCurrent() && readEpoch === this.heartbeatEpoch;
      const ownsLease = (lease: FanLease) => current() && this.lease?.leaseId === lease.leaseId
        && this.lease.generation === lease.generation;
      const canMaintainLease = async () => {
        if (this.publishedWakeAdmissionGeneration === generation) {
          try { await this.requirePublishedWakeForWrite(generation, revision); }
          catch (error) {
            if (!current() || error instanceof FanAutomaticNativeWakePending) return false;
            throw error;
          }
        }
        return current();
      };
      const maintainLease = (lease: FanLease) => {
        this.canRenewReattachedLease = () => ownsLease(lease)
          && this.nativeReattachedCurve !== null && this.desiredCurve === this.nativeReattachedCurve;
        this.startHeartbeat();
      };
      let remote: FanState | null = null;
      try {
        if (!await this.bindResidentSessionCredential(current, monotonicNowMs() + 5000) || !current()) return false;
        remote = await this.adapter.getState(undefined, 'reattach-readback');
      }
      catch (error) {
        if (isTerminalFanControlRefusal(error)) {
          if (current()) this.parkTerminalControlRefusal(revision, generation, hostProcess, readEpoch, error);
          throw error;
        }
      }
      if (!remote || !current() || unsupportedFanControlError(remote)) return false;
      const generationEvidence = this.snapshotGenerationEvidence(remote);
      const accepting = this.classifyControlAdmission(remote, true, false, generationEvidence) === 'accepting';
      if (accepting) {
        this.syncRemoteSessionState(remote, generationEvidence);
        if (!current()) return false;
      }
      // A current OEM return ends maintenance even when Host admission
      // has closed. Never adopt a denied snapshot or retire a newer wake.
      if (remote.oemRestoreConfirmed === true) {
        if (!accepting && generationEvidence.freshness !== 'current') return false;
        this.stopHeartbeat();
        if (this.state === 'ready') this.setState('awaiting-control');
        return false;
      }
      if (!accepting) return false;
      if (this.lease) {
        if (!this.remoteFanControlHealthy(remote, generationEvidence)) return false;
        const lease = this.lease;
        if (!await canMaintainLease() || !ownsLease(lease)) return false;
        maintainLease(lease);
        return true;
      }
      const state = String(remote.state ?? '').toLowerCase();
      const sessionReady = state === 'ready' && String(remote.protocolVersion ?? '') === '2'
        && (this.config.aiMockSession ? aiFanMockStateAllowed(remote) && remote.mockControlEnabled === true : remote.hardwareWritesEnabled === true)
        && remote.openCalled === true && remote.openEventsCalled === true;
      if (!sessionReady) return false;
      const acquireEpoch = this.heartbeatEpoch;
      try {
        // The Host may retain an active curve after retiring its wake lease.
        // A new client lease still needs the current public wake grant.
        if (this.publishedWakeAdmissionGeneration === generation) {
          await this.requirePublishedWakeForWrite(generation, revision);
          if (!current()) return false;
        } else {
          // The first public notification may still be in flight after the
          // Host has opened the device. Its Ready cannot authorise a lease.
          const power = await this.readPowerSnapshotForSynchronization(1);
          if (!current()) return false;
          if (power && power.generation > generation) return false;
          if (this.publishedWakeAdmissionGeneration === generation || this.isSleepWindow()
              || (power && (power.known === false || power.notificationPending === true || power.phase !== 'ready'
                  || power.physicalWakeObserved === true))) {
            if (!this.hasNativeFanWake(power, generation) || power?.phase !== 'ready' || power.hardwareWritesAllowed !== true)
              throw new FanAutomaticNativeWakePending('renderer-lease-public-wake');
            this.publishedWakeAdmissionGeneration = generation;
          }
        }
        const acquired = await this.adapter.acquireControl();
        if (!current()) {
          // Only the same Host/power boundary can retire this new acquisition
          // before a queued newer intent. A wake/owner change owns its cleanup.
          if (sameHostBoundary()) await this.adapter.releaseControl(acquired.leaseId).catch(() => undefined);
          return false;
        }
        this.lease = acquired;
        // Keep the token for ordered cleanup, but do not renew it on an old grant.
        if (!await canMaintainLease() || !ownsLease(acquired)) return false;
        // Existing control was proved by the authenticated read above; acquire
        // returns only a lease, so mirror that lease into this display receipt.
        this.observeControlDisplay({ ...remote, lease: acquired, leaseGeneration: acquired.generation });
        if (!ownsLease(acquired)) return false;
        maintainLease(acquired);
        fanLifecycleEvidence('lifecycle.renderer-lease-acquired', {
          state: this.state,
          generation: this.powerGeneration,
        });
        return true;
      } catch (error) {
        if (error instanceof FanAutomaticNativeWakePending) {
          if (current() && !this.recoveryIntent)
            this.noteRecoveryIntentPending('renderer-lease-public-wake', generation, false, undefined,
              { requirePublishedWake: true });
          return false;
        }
        if (isTerminalFanControlRefusal(error)) {
          if (current()) this.parkTerminalControlRefusal(revision, generation, hostProcess, acquireEpoch, error);
          throw error;
        }
        fanDiagnosticLog('lifecycle.renderer-lease-acquire-failed', {
          state: this.state,
          error: describeUnknownError(error),
        });
        return false;
      }
    });
  }

  /**
   * FAN-927 §5：渲染器重建 / 主程序重开的**唯一事件入口**（App.vue 挂载时调用一次）。
   *
   * 只读 native 记录一次，然后按记录性质分流：
   * - 本 run 已确认的活动意图 ⇒ 只接上已有会话（同步意图 + 客户端 lease，不重开 HC、不重发曲线）；
   * - 崩溃前仍有效的记录 ⇒ §5.2 一次有界恢复（真实重写那条曲线）。
   * 无依据 ⇒ 零动作（不启动 Host、不发 HTTP、不写硬件）。
   */
  async reattachAfterRendererRestart(): Promise<boolean> {
    if (!this.enabled || this.isDisabledState()) return false;
    if (this.hasActiveControlIntent()) return this.reattachExistingControlSession();
    const observation = this.captureIdleIntentObservation();
    const snapshot = await this.readNativeActivity().catch(() => null);
    if (!snapshot) return false;
    if (!this.isIdleIntentObservationCurrent(observation)) {
      if (snapshot.active === true || snapshot.recoverable !== true || !this.bindIdleIntentToVerifiedWake(observation)) return false;
      return this.recoverAfterUncleanExit(undefined, true);
    }
    if (snapshot.active === true) {
      if (!await this.adoptNativeIntentSnapshot('renderer-reattach', snapshot)) return false;
      return this.reattachExistingControlSession();
    }
    if (snapshot.recoverable === true) return this.recoverAfterUncleanExit();
    return false;
  }

  private bindIdleIntentToVerifiedWake(observation: FanIdleIntentObservation): FanIdleIntentObservation | null {
    const generation = this.powerGeneration;
    if (this.state !== 'stopped' || generation <= observation.generation
        || this.publishedWakeAdmissionGeneration !== generation || !this.coordinator.isWakeReady(generation)) return null;
    // One verified wake may move the observation, but not a new intent or Host session.
    const bound = { ...observation, generation, revision: observation.revision + 1 };
    return this.isIdleIntentObservationCurrent(bound) ? bound : null;
  }

  async retryCrashRecoveryAfterPublicWake(generation: number): Promise<boolean> {
    const pending = this.pendingCrashWake;
    if (!pending || pending.generation !== generation) return false;
    // Claim before any read. A duplicate public delivery cannot run the crash
    // recovery beside this one; the receipt and write grant are both re-read.
    this.pendingCrashWake = null;
    if (!this.isIdleIntentObservationCurrent(pending)) return false;
    this.retryingCrashWake = pending;
    try { await this.recoverAfterUncleanExit(); }
    finally { if (this.retryingCrashWake === pending) this.retryingCrashWake = null; }
    return true;
  }

  async retryCrashRecoveryAfterOrdinaryReady(): Promise<boolean> {
    const pending = this.pendingCrashWake;
    const deferredScope = pending?.ordinaryReadbackScope;
    const scope = sharedPowerWriteScope(getSharedPowerLifecycle());
    if (!pending || !deferredScope || !scope || !this.isIdleIntentObservationCurrent(pending)
        || scope[0] !== deferredScope[0] || scope[1] !== deferredScope[1]) return false;
    const current = () => {
      const power = getSharedPowerLifecycle();
      return this.pendingCrashWake === pending && power?.known === true && isSharedPowerLifecycleAdmitted(power)
        && power.generation === scope[0] && power.suspendSerial === scope[1]
        && power.observedNotificationSequence === scope[2]
        && !power.resumeReady && !power.fanWakeGeneration && !power.fanStartupWakeGeneration;
    };
    if (!current()) return false;
    // Reserve one readback on this intent. A real Fan wake may still take over.
    delete pending.ordinaryReadbackScope;
    try { return await this.recoverAfterUncleanExit({ scope, current }); }
    finally {
      if (this.pendingCrashWake === pending && !this.isIdleIntentObservationCurrent(pending)) this.pendingCrashWake = null;
    }
  }

  /**
   * FAN-927 §5.2：同一系统启动内**主程序非正常退出**后，用户重新打开时的一次有界恢复。
   *
   * 资格完全由 native 记录裁定（前 run 非正常结束 + 记录未被撤销 + 同一系统启动 +
   * 同一 run 令牌 + 记录中确有曲线 + 包代可匹配）。前端额外只在**设备类**与崩溃前记录
   * 不一致时拒绝（不写硬件）。正常首次打开、正常退出后再开、仅配置过设备、普通开机启动
   * 都不满足 native 的资格，因此不会自动开启。
   *
   * 只执行一次（`mutateWithBoundedRetry` 的既有 1 次重试即总上限）；失败给可重试结果，
   * 不按每次 renderer-ready 无限复活。
   */
  async recoverAfterUncleanExit(readback?: { scope: SharedPowerWriteScope; current: () => boolean },
    wakeTransferUsed = false): Promise<boolean> {
    if (!this.enabled || this.isDisabledState()) return false;
    if (this.hasActiveControlIntent() || (readback && !readback.current())) return false;
    let observation = this.captureIdleIntentObservation();
    let snapshot = await this.readNativeActivity().catch(() => null);
    if (readback && !readback.current()) return false;
    if (!this.isIdleIntentObservationCurrent(observation)) {
      if (readback || wakeTransferUsed || snapshot?.recoverable !== true) return false;
      const bound = this.bindIdleIntentToVerifiedWake(observation);
      if (!bound) return false;
      wakeTransferUsed = true;
      observation = bound;
      snapshot = await this.readNativeActivity().catch(() => null);
      if (!this.isIdleIntentObservationCurrent(bound)) return false;
    }
    if (!snapshot || snapshot.recoverable !== true) {
      fanDiagnosticLog('lifecycle.crash-recovery-nowork', {
        state: this.state,
        recoverable: snapshot?.recoverable === true,
      });
      return false;
    }
    if (!Array.isArray(snapshot.curve) || snapshot.curve.length === 0) return false;
    if (readback || (this.state === 'stopped' && this.publishedWakeAdmissionGeneration !== observation.generation)) {
      const shared = getSharedPowerLifecycle();
      const power = await this.readPowerSnapshotForSynchronization(2, 1000, true);
      if (!this.isIdleIntentObservationCurrent(observation)) {
        if (readback || wakeTransferUsed) return false;
        const bound = this.bindIdleIntentToVerifiedWake(observation);
        if (!bound) return false;
        observation = bound;
        snapshot = await this.readNativeActivity().catch(() => null);
        if (!this.isIdleIntentObservationCurrent(bound) || snapshot?.recoverable !== true
            || !Array.isArray(snapshot.curve) || snapshot.curve.length === 0) return false;
      }
      const powerForThisCycle = power && Number.isSafeInteger(power.generation)
        && power.generation > 0 && power.generation >= observation.generation
        && power.known !== false && power.notificationPending !== true ? power : null;
      if (readback && (!readback.current() || !powerForThisCycle || powerForThisCycle.known !== true
          || powerForThisCycle.sharedGeneration !== readback.scope[0] || powerForThisCycle.suspendSerial !== readback.scope[1]
          || powerForThisCycle.observedNotificationSequence !== readback.scope[2]
          || powerForThisCycle.phase !== 'ready' || powerForThisCycle.resumeReady !== false
          || powerForThisCycle.physicalWakeObserved !== false || powerForThisCycle.hardwareWritesAllowed !== true
          || this.isSleepWindow())) return false;
      if (this.publishedWakeAdmissionGeneration !== observation.generation && (this.isSleepWindow()
          || !powerForThisCycle || powerForThisCycle.phase !== 'ready' || powerForThisCycle.resumeReady === true
          || powerForThisCycle.physicalWakeObserved === true || powerForThisCycle.hardwareWritesAllowed !== true)) {
        if (powerForThisCycle) {
          this.setPowerGeneration(powerForThisCycle.generation);
          observation = this.captureIdleIntentObservation();
        }
        // A mounted renderer may see the wake before its first notification.
        // Only the coordinator's published receipt can restart the crash path.
        if (this.hasNativeFanWake(powerForThisCycle, observation.generation)) {
          if (!this.coordinator.isWakeReady(observation.generation)) this.observePowerBoundary('resume-ready', observation.generation);
          this.publishWakeAdmission(observation.generation);
          if (!this.isIdleIntentObservationCurrent(observation)) return false;
        } else {
          this.pendingCrashWake = powerForThisCycle ? observation : {
            ...observation, awaitingFirstPowerRead: true,
            ...(shared?.suspendSerial !== undefined && { ordinaryReadbackScope: [shared.generation, shared.suspendSerial] }),
          };
          fanDiagnosticLog('lifecycle.crash-recovery-awaiting-public-wake', { generation: observation.generation });
          // Ready can reach the subscriber while the first Fan IPC read is still in flight.
          // Consume the same one-shot readback here if the coordinator is already Ready.
          return this.retryCrashRecoveryAfterOrdinaryReady();
        }
      }
    }
    const publishedWakeGeneration = this.publishedWakeAdmissionGeneration === observation.generation
      ? observation.generation : undefined;
    const idleCurrent = () => this.isIdleIntentObservationCurrent(observation) && (!readback || readback.current());
    const waitForWake = this.publishedStartupWakeAdmission(publishedWakeGeneration, idleCurrent, async () => true, true);
    // 先建立/接管会话（一次受控启动或 adopt），再按记录比对设备；不匹配就不写。
    if (this.state === 'stopped') {
      // Startup shares the existing control queue. OFF/new manual control
      // retires this uncommitted recovery before it may create a new owner.
      // Wait outside the queue so a manual request or OFF can take over.
      const started = await waitForWake(async () => {
        const startup = this.enqueue(async () => {
          if (!idleCurrent()) return null;
          const gate = await this.startInternal({ publishedWakeGeneration, isCurrent: readback?.current });
          return { gate, process: this.process, session: this.sessionGeneration };
        });
        this.intentRecoveryStartup = startup;
        try { return await startup; }
        finally { if (this.intentRecoveryStartup === startup) this.intentRecoveryStartup = null; }
      });
      const gate = started?.gate;
      if (!gate?.allowed) {
        if (started === undefined && publishedWakeGeneration !== undefined && idleCurrent()) {
          // The bounded read ended before the grant returned. Keep only an idle
          // observation; a new public notification is the next retry trigger.
          this.pendingCrashWake = observation;
          fanDiagnosticLog('lifecycle.crash-recovery-awaiting-public-wake', { generation: publishedWakeGeneration });
        }
        fanDiagnosticLog('lifecycle.crash-recovery-nowork', { state: this.state, reason: gate?.reason ?? 'superseded' });
        return false;
      }
    }
    // Our own startup may replace the process/session. It cannot grant this
    // old activity receipt a newer control revision or power generation.
    if (!this.enabled || this.isDisabledState() || this.hasActiveControlIntent() || (readback && !readback.current())
        || observation.revision !== this.controlIntentRevisionValue || observation.generation !== this.powerGeneration
        || observation.recoveryToken !== this.recoveryToken) return false;
    if (snapshot.deviceClass && this.deviceClassValue && snapshot.deviceClass !== this.deviceClassValue) {
      fanLifecycleEvidence('lifecycle.crash-recovery-device-mismatch', {
        recorded: snapshot.deviceClass,
        current: this.deviceClassValue,
      });
      return false;
    }
    const curve = cloneFanNodes(snapshot.curve);
    // A revoked readback must not leave a curve for a later wake to replay.
    if (!readback) {
      this.desiredCurve = cloneFanNodes(curve);
      this.resumeCurve = cloneFanNodes(curve);
    }
    const intentRevision = this.controlIntentRevisionValue;
    const context = this.admissionContext('recover-after-unclean-exit', intentRevision);
    const assertReadbackCurrent = readback ? () => {
      if (!readback.current()) throw new FanControlRequestExpired();
    } : undefined;
    const requireWake = assertReadbackCurrent ? async () => assertReadbackCurrent() : publishedWakeGeneration === undefined ? undefined :
      () => this.requirePublishedWakeForWrite(publishedWakeGeneration, intentRevision);
    try {
      await this.mutateWithBoundedRetry(
        context,
        async () => {
          if (requireWake) await requireWake();
          fanDiagnosticLog('lifecycle.crash-recovery-begin', { state: this.state, nodeCount: curve.length });
          return this.applyMutation(curve, intentRevision, undefined, requireWake, assertReadbackCurrent);
        },
        (attempt, error) => fanDiagnosticLog('lifecycle.crash-recovery-failure', {
          attempt,
          state: this.state,
          error: describeUnknownError(error),
        }),
        'Fan 崩溃恢复失败',
      );
      this.resumeCurve = null;
      fanLifecycleEvidence('lifecycle.crash-recovery-restored', {
        state: this.state,
        revision: snapshot.revision,
        generation: this.powerGeneration,
      });
      return true;
    } catch (error) {
      if (error instanceof FanAutomaticNativeWakePending && this.isAdmissionContextCurrent(context) && !this.recoveryIntent)
        this.noteRecoveryIntentPending('crash-recovery-public-wake', context.generation, false, undefined,
          { requirePublishedWake: true });
      fanDiagnosticLog('lifecycle.crash-recovery-unavailable', {
        state: this.state,
        error: describeUnknownError(error),
      });
      return false;
    }
  }

  /**
   * Resume shares one promise for the current power generation. The bounded
   * request observes the Host recovery and replays the retained curve; a missed
   * Host wake sender or deadline hands off to the same continuous recovery owner.
   * HC Open/OpenEvents still precede writes, without requiring OEM readback.
   */
  async resume(publishedWake = false): Promise<void> {
    // `fan.resume-ready` and the committed `power.resumed` fallback can be
    // delivered in either order.  Both edges must consume one recovery owner
    // and one Host Open/OpenEvents chain for the same generation.
    const generation = Math.max(0, Math.floor(this.powerGeneration));
    const previous = this.resumePromise;
    if (previous) {
      if (this.resumePromiseGeneration === generation) return previous;
      await this.awaitPreviousResume(previous, generation, this.controlIntentRevisionValue);
      return this.resume(publishedWake);
    }
    const pending = this.resumeInternal(publishedWake);
    this.resumePromise = pending;
    this.resumePromiseGeneration = generation;
    try {
      await pending;
    } finally {
      if (this.resumePromise === pending) {
        this.resumePromise = null;
        this.resumePromiseGeneration = null;
      }
    }
  }

  private hasNativeFanWake(native: PowerLifecycleState | null, generation: number): boolean {
    return !!native && native.known !== false && native.notificationPending !== true
      && native.generation === generation && native.resumeReady === true
      && (native.phase === 'ready' || native.phase === 'resuming');
  }

  private isFanWakeReadPending(native: PowerLifecycleState | null, generation: number, retainedCurve = false): boolean {
    if (!native || native.known === false) return true;
    if (native.generation !== generation) return false;
    // A committed system wake can arrive while the old Fan Close still owns
    // the paired cycle. Keep the retained curve's read budget, not its grant.
    return native.notificationPending === true || (retainedCurve && native.known === true
      && native.phase === 'resuming' && native.physicalWakeObserved === true && native.hardwareWritesAllowed === false);
  }

  /** One budget for automatic startup, including its asynchronous settings reads. */
  publishedStartupWakeAdmission(generation: number | undefined, isCurrent: () => boolean, preferenceStillOn: () => Promise<boolean>,
    retainedCurve = false) {
    if (generation === undefined) return <T>(submit: () => Promise<T | undefined>) => submit();
    const deadline = monotonicNowMs() + this.resumeWaitDeadlineMs;
    const current = () => isCurrent() && this.enabled && !this.isDisabledState()
      && generation === this.powerGeneration && this.coordinator.isWakeReady(generation);
    const waitForGrant = async () => {
      let delay = RESUME_WAIT_MIN_INTERVAL_MS;
      while (current()) {
        const remaining = Math.floor(deadline - monotonicNowMs());
        if (remaining <= 0) return false;
        const native = await this.readPowerSnapshotForSynchronization(1, remaining);
        if (!current() || monotonicNowMs() >= deadline) return false;
        if (this.hasNativeFanWake(native, generation) && native?.phase === 'ready' && native.hardwareWritesAllowed === true)
          return true;
        if (!this.isFanWakeReadPending(native, generation, retainedCurve) && !(native?.generation === generation
            && (native.phase === 'resuming' || (retainedCurve && native.phase === 'ready' && native.physicalWakeObserved === true))))
          return false;
        await this.waitForAdmissionDelay(Math.min(delay, deadline - monotonicNowMs()));
        delay = Math.min(delay * 2, RESUME_WAIT_MAX_INTERVAL_MS);
      }
      return false;
    };
    return async <T>(submit: () => Promise<T | undefined>): Promise<T | undefined> => {
      for (const retry of [false, true]) {
        if (!await waitForGrant()) return;
        // The first grant may also have waited through a preference change.
        if ((retry || !retainedCurve) && (!current() || !await preferenceStillOn())) return;
        if (!current() || monotonicNowMs() >= deadline) return;
        try { return await submit(); }
        catch (error) {
          // Only a local pre-write refusal may continue. An issued Host write
          // with an uncertain result is reconciled by its existing owner.
          if (retry || !(error instanceof FanAutomaticNativeWakePending)) throw error;
        }
      }
    };
  }

  private async requirePublishedWakeForWrite(generation: number, intentRevision: number): Promise<void> {
    const process = this.process, session = this.sessionGeneration, epoch = this.heartbeatEpoch;
    const native = await this.readPowerSnapshotForSynchronization(1);
    if (!this.isResumeReplayCurrent(generation, intentRevision) || process !== this.process
        || session !== this.sessionGeneration || epoch !== this.heartbeatEpoch)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:resume-public-grant');
    if (!this.hasNativeFanWake(native, generation) || native?.phase !== 'ready' || native.hardwareWritesAllowed !== true)
      throw new FanAutomaticNativeWakePending('resume-public-grant');
    this.publishedWakeAdmissionGeneration = generation;
  }

  /** The notification is a hint; the shared Native reader still owns currentness.
   * Keep the Fan-only F5 device boundary without trusting a late raw event. */
  async resumeAfterNativeReady(generation: number, committedWake = false): Promise<boolean> {
    if (!this.enabled || this.isDisabledState() || !Number.isSafeInteger(generation)
        || generation <= 0 || generation < this.powerGeneration) return false;
    const cancellationRevision = this.controlCancellationRevisionValue;
    const intentRevision = this.controlIntentRevisionValue;
    const wakeReadDeadline = committedWake ? monotonicNowMs() + this.resumeWaitDeadlineMs : 0;
    const isCurrent = () => this.enabled && !this.isDisabledState()
      && cancellationRevision === this.controlCancellationRevisionValue && generation >= this.powerGeneration;
    // Close catchup may advance the local phase without replacing this public
    // wake. Keep the request in that case, but never reuse a crossed read.
    const canContinueRead = (revision: number) => isCurrent() && (revision === this.powerObservationRevision
      || (committedWake && generation === this.powerGeneration && intentRevision === this.controlIntentRevisionValue
          && this.powerObservationKey === `${generation}:resuming`));
    let native = await this.readPowerSnapshotForSynchronization();
    if (!isCurrent()) return false;
    if (!native || native.known === false) {
      // An interrupted IPC read and an unavailable Native fact can both lose
      // the only Fan wake hint. Give the same coordinator read one retry.
      const observationRevision = this.powerObservationRevision;
      await sleepMs(100);
      if (!canContinueRead(observationRevision)) return false;
      native = await this.readPowerSnapshotForSynchronization(1);
    }
    if (!isCurrent()) return false;
    if (!this.hasNativeFanWake(native, generation)) {
      // A public delivery can precede usable Fan readback. Observe only that
      // wake within the original budget, without another wake source.
      const observed = this.committedWakeReadScope;
      const currentGeneration = generation === this.powerGeneration;
      const retainedCurve = this.hasActiveControlIntent();
      if (wakeReadDeadline > monotonicNowMs() && this.isFanWakeReadPending(native, generation, retainedCurve) &&
          (!currentGeneration || !this.recoveryIntent) &&
          (observed?.generation !== generation || observed.cancellationRevision !== cancellationRevision)) {
        this.committedWakeReadScope = { generation, cancellationRevision };
        if (currentGeneration && retainedCurve) {
          this.noteRecoveryIntentPending('committed-wake-read-pending', generation, false, undefined,
            { wakeReadDeadline, requirePublishedWake: true });
          return false;
        }
        // Keep the read on the original request when App needs the result for
        // startup, or the receipt is ahead of the current recovery queue.
        let delay = RESUME_WAIT_MIN_INTERVAL_MS;
        while (this.isFanWakeReadPending(native, generation, retainedCurve)) {
          const remaining = wakeReadDeadline - monotonicNowMs();
          if (remaining <= 0) return false;
          const beforeDelay = this.powerObservationRevision;
          await this.waitForAdmissionDelay(Math.min(delay, remaining));
          if (!canContinueRead(beforeDelay)) return false;
          const readBudget = Math.floor(wakeReadDeadline - monotonicNowMs());
          if (readBudget <= 0) return false;
          const beforeRead = this.powerObservationRevision;
          native = await this.readPowerSnapshotForSynchronization(1, readBudget);
          if (!canContinueRead(beforeRead) || monotonicNowMs() >= wakeReadDeadline) return false;
          if (beforeRead !== this.powerObservationRevision) native = null;
          delay = Math.min(2 * delay, RESUME_WAIT_MAX_INTERVAL_MS);
        }
      }
      if (!this.hasNativeFanWake(native, generation)) return false;
    }
    // A fresh renderer could not bind its retained crash intent while the
    // first Native read was unavailable. Only this verified wake can bind it.
    const unboundCrash = this.pendingCrashWake?.awaitingFirstPowerRead &&
      this.isIdleIntentObservationCurrent(this.pendingCrashWake) ? this.pendingCrashWake : null;
    const nextIntentRevision = this.controlIntentRevisionValue + Number(generation > this.powerGeneration);
    this.setPowerGeneration(generation);
    if (unboundCrash && this.pendingCrashWake === unboundCrash && this.powerGeneration === generation
        && this.controlIntentRevisionValue === nextIntentRevision) {
      const bound = { ...unboundCrash, awaitingFirstPowerRead: undefined, generation, revision: nextIntentRevision };
      if (this.isIdleIntentObservationCurrent(bound)) this.pendingCrashWake = bound;
    }
    // A repeated F5 may join the replay owner, but cannot move a live HC
    // session back to Resuming and make delayed suspend notices current again.
    if (!this.coordinator.isWakeReady(generation) || this.coordinator.currentPhase !== 'ready')
      this.observePowerBoundary('resume-ready', generation);
    this.publishWakeAdmission(generation);
    const ownsAdmittedWake = () => isCurrent() && generation === this.powerGeneration
      && this.coordinator.isWakeReady(generation);
    if (!ownsAdmittedWake()) return false;
    if (await this.retryCrashRecoveryAfterPublicWake(generation))
      return ownsAdmittedWake();
    if (!ownsAdmittedWake()) return false;
    if (committedWake) await this.resumeAfterCommittedPowerWake(generation);
    else await this.resume(true);
    return ownsAdmittedWake();
  }

  private async awaitPreviousResume(previous: Promise<void>, generation: number, intentRevision: number): Promise<void> {
    // The previous generation settles only its own result. A confirmed new wake
    // must enter its own admission after that owner finishes, unless superseded.
    await previous.catch(() => undefined);
    this.assertIntentStillCurrent(intentRevision, 'resume-owner-handoff');
    if (generation !== this.powerGeneration) throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:resume-owner-generation');
    if (this.resumePromise === previous) {
      this.resumePromise = null;
      this.resumePromiseGeneration = null;
    }
  }

  /**
   * If the Fan-only notification was lost, rearm the retained intent after
   * the normal native Fan readiness check. Public Ready alone cannot grant it.
   */
  async resumeAfterCommittedPowerWake(generation: number): Promise<void> {
    if (!this.enabled || this.isDisabledState()) return;
    if (!Number.isSafeInteger(generation) || generation <= 0) return;
    const currentGeneration = Math.max(0, Math.floor(this.powerGeneration));
    if (generation !== currentGeneration) {
      fanDiagnosticLog('lifecycle.resume-committed-wake-ignored', {
        generation,
        currentGeneration,
        reason: 'stale-generation',
      });
      return;
    }
    if (!this.coordinator.isWakeReady(generation)) {
      await this.resumeAfterNativeReady(generation, true);
      return;
    }
    const intentRevision = this.controlIntentRevisionValue;
    const observation = this.hasActiveControlIntent() ? null : this.captureIdleIntentObservation();
    const intentAvailable = observation === null || await this.adoptRecoverableControlIntent();
    if (!this.isResumeReplayCurrent(generation, intentRevision)) return;
    // Only the curve adopted from Native in this same session can join the wake.
    const reattached = observation !== null && this.nativeReattachedCurve !== null
      && this.desiredCurve === this.nativeReattachedCurve && this.isIdleIntentObservationScopeCurrent(observation);
    if (!intentAvailable && !reattached) {
      fanLifecycleEvidence('lifecycle.resume-committed-wake-nowork', {
        generation,
        reason: 'no-active-control-intent',
      });
      return;
    }
    if (!this.coordinator.isWakeReady(generation)) return;
    // If the ordinary F5 handler won the race, do not run the compensation's
    // rearm beside it.  Await the shared resume body; after it settles the
    // normal recovery owner remains responsible for any transient failure.
    const previous = this.resumePromise;
    if (previous) {
      if (this.resumePromiseGeneration === generation) {
        await previous;
        return;
      }
      await this.awaitPreviousResume(previous, generation, intentRevision);
      return this.resumeAfterCommittedPowerWake(generation);
    }
    // The normal F5 path is Host-owned and has already rebuilt HC before the
    // renderer calls `resume()`.  The committed-edge compensation exists
    // specifically for the case where that one-shot trigger was lost, so
    // explicitly run the same Fan rearm admission here before replaying the
    // curve.  This remains the single serialized Host resume path.
    await this.rearmAfterWakeForControlAdmission('committed-power-resume', false, {}, true);
    // rearm can yield without a Host. Do not let the old notification call
    // resume() with a newer generation or a curve staged after OFF.
    if (!this.isResumeReplayCurrent(generation, intentRevision)) return;
    await this.resume(true);
  }

  private async resumeInternal(publishedWake: boolean): Promise<void> {
    if (!this.enabled || this.isDisabledState()) return;
    const generation = Math.max(0, Math.floor(this.powerGeneration));
    if (!this.coordinator.isWakeReady(generation)) {
      throw new Error(`FAN_RESUME_READY_REQUIRED:generation=${generation}`);
    }
    // FAN-927 §3：**意图前置**。自动唤醒在第一行就判资格：本 run 已确认的活动控制意图，
    // 或 §5 确认的有效恢复意图。没有就立即 NoWork/not-enabled——零 Fan HTTP、零进程枚举、
    // 零 Host 启动、零 wait-started；不输出"恢复失败"这种误导性错误。
    if (!this.hasActiveControlIntent()) {
      const adopted = await this.adoptRecoverableControlIntent();
      if (!adopted) {
        fanDiagnosticLog('lifecycle.resume-nowork', {
          generation,
          reason: 'no-active-control-intent',
          state: this.state,
        });
        fanLifecycleEvidence('lifecycle.resume-nowork', {
          generation,
          reason: 'no-active-control-intent',
          state: this.state,
        });
        return;
      }
    }
    // R2（FAN-926R 裁决 §4.2/§4.3）+ G7（执行单 §3.2/§3.3）：等待与重入场都**不在串行队列内**
    // ——真机 20:13:50 的缺陷正是"宿主重建要 ~10 s，渲染侧 40 ms 内两次尝试就被 POWER_RESUMING
    // 拒完并永久放弃"。这里由 mutateWithBoundedRetry 做一次有界、可取消、同代共享的只读等待，
    // 队列内只执行一次真实写入；disable/close/新睡眠/新曲线能在各自入队点**同步**取消它。
    const intentRevision = this.controlIntentRevisionValue;
    const context = this.admissionContext('resume', intentRevision, generation);
    context.requirePublishedWake = publishedWake;
    // The bounded request is only one attempt of the retained control intent.
    // A confirmed wake can arrive before the Host F5 sender: waiting then times
    // out while the Host still reports Suspended. Hand this recoverable deadline
    // to the same owner, which drives the existing resume/Open/OpenEvents chain.
    // Closing, a newer generation or a superseding curve invalidate this context;
    // credentials and route conflicts remain failures, never write admission.
    try {
      await this.mutateWithBoundedRetry(
        context,
        () => this.replayResumeCurve(context, publishedWake),
        (attempt, error) => fanDiagnosticLog('lifecycle.resume-failure', { attempt, state: this.state, error: describeUnknownError(error) }),
        'Fan 唤醒恢复失败',
      );
    } catch (error) {
      const requestStillCurrent = this.isResumeReplayCurrent(generation, intentRevision);
      if (error instanceof FanAutomaticNativeWakePending) {
        if (requestStillCurrent && this.hasActiveControlIntent()) {
          if (!this.recoveryIntent || this.recoveryIntent.selfHeal || this.recoveryIntent.generation !== generation)
            this.noteRecoveryIntentPending('automatic-resume-public-grant', generation);
          if (this.recoveryIntent?.generation === generation) this.recoveryIntent.requirePublishedWake = true;
        }
        return;
      }
      const deadlineExpired = /^FAN_RESUME_WAIT_DEADLINE:/.test(describeUnknownError(error));
      if (requestStillCurrent && this.hasActiveControlIntent() && this.hasWakeContext(generation)
          && !isNonRetryableControlError(error) && !isExternalFanControlConflict(error)
          && (isPowerResumingError(error) || deadlineExpired)) {
        this.noteRecoveryIntentPending('automatic-resume', generation, false, undefined,
          publishedWake ? { requirePublishedWake: true } : undefined);
        fanDiagnosticLog('lifecycle.resume-recovery-handoff', {
          generation, state: this.state, error: describeUnknownError(error),
        });
      }
      if (requestStillCurrent) this.retainControlForSelfHeal(context,
        this.desiredCurve ?? this.resumeCurve ?? this.activeCurve ?? undefined, error);
      throw error;
    }
  }

  /**
   * §3.3.2：唤醒重放的**任务身份**复核（请求 revision + 电源代次）。队列内的每个 await
   * 边界（读快照之前**与**之后、最终写之前）都必须过这一关；被取代/换代即刻停手且不写。
   */
  private isResumeReplayCurrent(generation: number, intentRevision: number): boolean {
    return intentRevision === this.controlIntentRevisionValue
      && generation === Math.max(0, Math.floor(this.powerGeneration));
  }

  private logResumeReplaySuperseded(generation: number, intentRevision: number): void {
    fanDiagnosticLog('lifecycle.resume-replay-superseded', {
      state: this.state,
      intentRevision,
      currentIntentRevision: this.controlIntentRevisionValue,
      generation,
      currentGeneration: this.powerGeneration,
    });
  }

  /** 队列内的**单次**唤醒重放：事件驱动重建（无 adapter.resume/协商/观察窗）。 */
  private async replayResumeCurve(context: FanAdmissionContext, publishedWake: boolean): Promise<void> {
    const { generation, intentRevision } = context;
    fanDiagnosticLog('lifecycle.resume-begin', { state: this.state });
    if (!this.enabled || this.isDisabledState()) return;
    // §4.3：最终写前核请求 revision 与电源代次——等待期间用户新曲线/预设、disable/close
    // 或新一代睡眠都必须让**旧的** resume 重放失效（新意图优先，旧代 Ready 不放行）。
    // Host/会话身份、controlAccepting 与无阻断清理由 adapter 的认证/lease 门与
    // applyMutation 的协调器写入准入各自把关，这里不重复实现、也不放行旧代回执。
    if (!this.isResumeReplayCurrent(generation, intentRevision)) {
      this.logResumeReplaySuperseded(generation, intentRevision);
      return;
    }
    // An accepted hint can outlive its grant while the launcher or Host read awaits.
    const assertWakeWriteCurrent = publishedWake
      ? () => this.requirePublishedWakeForWrite(generation, intentRevision) : undefined;
    if (!this.process && (this.state === 'stopped' || this.state === 'fault-locked' || this.state === 'unknown')) {
      await this.startInternal({}, true, undefined, this.controlCancellationRevisionValue, undefined, assertWakeWriteCurrent);
    }
    // An initial ON can reach sleep before its first handshake completes. The
    // retired reply cannot authorize this wake; refresh the current owner's
    // handshake without another launcher or a manual-rescue permission.
    if (this.process && !this.writeReady) {
      const process = this.process, session = this.sessionGeneration, epoch = this.heartbeatEpoch;
      const cancellationRevision = this.controlCancellationRevisionValue;
      let handshake: FanHandshake;
      try { handshake = await this.adapter.handshake(); }
      catch (error) {
        this.assertStartupReadCurrent(generation, process, session, epoch, cancellationRevision);
        throw error;
      }
      this.assertStartupReadCurrent(generation, process, session, epoch, cancellationRevision);
      if (!this.isResumeReplayCurrent(generation, intentRevision)) {
        this.logResumeReplaySuperseded(generation, intentRevision);
        return;
      }
      if (isColdMetadataTimeout(handshake, this.config.protocolVersion)) {
        throw new FanWakeMetadataTimeout(() => {
          this.assertStartupReadCurrent(generation, process, session, epoch, cancellationRevision);
          this.assertAdmissionContextCurrent(context, 'wake-metadata-retry');
          if (!this.coordinator.isWakeReady(generation))
            throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:wake-metadata-retry');
        });
      }
      const gate = this.acceptCurrentHandshake(handshake);
      if (!gate.allowed || !gate.writeReady)
        throw new FanApiError(`Fan Host 恢复握手尚未允许写入：${gate.reason ?? 'gate-denied'}`, 409, 'FAN_DEVICE_GATE_DENIED');
    }
    const readProcess = this.process, readEpoch = this.heartbeatEpoch, readSession = this.sessionGeneration;
    const ownsReplay = () => this.isResumeReplayCurrent(generation, intentRevision)
      && readProcess === this.process && readSession === this.sessionGeneration && readEpoch === this.heartbeatEpoch;
    let remote: FanState | null = null;
    try { remote = await this.adapter.getState(undefined, 'resume-readback'); }
    catch (error) {
      // An explicit refusal is not a missing snapshot and cannot authorize a
      // fallback curve write. Ordinary read uncertainty retains its old path.
      if (isTerminalFanControlRefusal(error)) {
        if (readSession === this.sessionGeneration)
          this.parkTerminalControlRefusal(intentRevision, generation, readProcess, readEpoch, error);
        throw error;
      }
    }
    // §3.3.2：这段只读快照的 await 期间到达的终止性意图/新电源代次必须让旧重放停手，
    // 且**不得采纳**这枚迟到快照（旧回包不能清新 lease、覆盖新 phase）。
    if (!ownsReplay()) {
      this.logResumeReplaySuperseded(generation, intentRevision);
      return;
    }
    // Multiple native wake notifications can arrive after F5 already wrote.
    // Reuse only the same live lease/session and the exact curve attested by
    // this fresh Host snapshot. Manual apply/preset still always submit writes.
    const curve = this.desiredCurve;
    const remoteCurve = remote?.activeCurve;
    const receipt = this.activeCurveReceipt;
    // The replay decision and the following state sync consume the same
    // immutable Host snapshot. Resolve its generation evidence once so a
    // successful wake replay does not parse the same receipt twice.
    const generationEvidence = remote ? this.snapshotGenerationEvidence(remote) : null;
    const alreadyApplied = remote !== null && curve !== null && curve.length > 0
      && this.activeCurve !== null && this.admittedPowerGeneration === generation
      && receipt !== null && receipt.curve === this.activeCurve && receipt.generation === generation
      && receipt.session === this.sessionGeneration && receipt.process === this.process
      && receipt.revision === intentRevision && receipt.leaseId === this.lease?.leaseId
      && receipt.leaseGeneration === this.lease?.generation
      && receipt.writeEvidenceQualified && this.hasReplayReuseWriteEvidence(remote.lastControlWriteEvidence)
      && this.remoteFanControlHealthy(remote, generationEvidence ?? undefined)
      && this.activeCurve.length === curve.length && this.activeCurve.every((node, i) =>
        node.tempC === curve[i].tempC && node.dutyPercent === curve[i].dutyPercent)
      && Array.isArray(remoteCurve) && remoteCurve.length === curve.length
      && remoteCurve.every((node, i) => node !== null && typeof node === 'object'
        && node.tempC === curve[i].tempC && node.dutyPercent === curve[i].dutyPercent);
    this.syncRemoteSessionState(remote ?? undefined, generationEvidence ?? undefined);
    // Display subscribers can synchronously close control or advance a wake.
    // The pre-callback reuse decision cannot admit that newer boundary.
    if (!ownsReplay()) {
      this.logResumeReplaySuperseded(generation, intentRevision);
      return;
    }
    if (alreadyApplied) {
      this.beginCoordinatorSession();
      this.admitCoordinatorHcReady();
      this.setState('ready');
      if (!ownsReplay()) return;
      this.resumeCurve = null;
      fanDiagnosticLog('lifecycle.resume-curve-already-applied', { generation, state: this.state });
      return;
    }
    if (this.desiredCurve) {
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 事件驱动重建：直接以 SetFanControl(true/曲线) 语义重写曲线，无 adapter.resume/协商/观察窗。
      // 920-v1.2 §14.2 W1：单次真实写入，重试/等待由 mutateWithBoundedRetry 在队列**外**统一负责。
      if (assertWakeWriteCurrent) await assertWakeWriteCurrent();
      if (!ownsReplay()) return;
      this.beginCoordinatorSession();
      this.admitCoordinatorHcReady();
      this.setState('awaiting-control');
      // State observers can replace the intent before applyMutation captures it.
      if (!ownsReplay()) {
        this.logResumeReplaySuperseded(generation, intentRevision);
        return;
      }
      const previousAttempt = this.observedHostPowerReceipt;
      let writeEvidence: unknown;
      try {
        const applied = await this.applyMutation(this.desiredCurve as readonly FanNode[], intentRevision, undefined, assertWakeWriteCurrent);
        this.assertControlWriteCompletionCurrent(applied);
        writeEvidence = applied.lastControlWriteEvidence;
      } catch (error) {
        if (publishedWake && error instanceof FanApiError && error.errorCode === 'FAN_PUBLIC_POWER_SUPERSEDED'
            && !error.acquireOfferFinalized) {
          if (previousAttempt && previousAttempt.generation === generation && previousAttempt.process === readProcess
              && previousAttempt.session === readSession && previousAttempt.epoch === readEpoch)
            context.supersededPowerAttempt = previousAttempt.attempt;
        }
        throw error;
      }
      this.resumeCurve = null;
      fanLifecycleEvidence('lifecycle.resume-curve-restored', { state: this.state, generation,
        intentRevision, reason: 'current-control-write-receipt',
        action: publishedWake ? 'published-wake-replay' : 'resume-replay',
        detail: writeEvidence === 'transported' || writeEvidence === 'compat-route-callback-returned-no-scope'
          || writeEvidence === 'partial-channel-evidence-not-success'
          ? writeEvidence : 'not-observed', ok: true });
      return;
    }
    // 无曲线：仅恢复协调状态。
    this.beginCoordinatorSession();
    this.admitCoordinatorHcReady();
    this.setState('awaiting-control');
  }

  async close(options: { isCurrent?: () => boolean | Promise<boolean> } = {}): Promise<void> {
    const requestCurrent = options.isCurrent;
    if (requestCurrent) return this.closeForRequest(requestCurrent);
    this.cancelControlForClose();
    return this.enqueue(() => this.closeInternal());
  }

  /** A scene OFF has not been accepted while it is behind another queue owner.
   * Once accepted and dispatched, the original Close owner must finish resource
   * cleanup even if the scene changes; a later ON retains its original FIFO. */
  private closeForRequest(requestCurrent: () => boolean | Promise<boolean>): Promise<void> {
    const intentRevision = this.controlIntentRevisionValue;
    const cancellationRevision = this.controlCancellationRevisionValue;
    const generation = this.powerGeneration;
    const requireCurrent = async () => {
      let accepted = false;
      try { accepted = await requestCurrent(); } catch { /* unknown scene cannot close */ }
      if (!accepted || intentRevision !== this.controlIntentRevisionValue
          || cancellationRevision !== this.controlCancellationRevisionValue || generation !== this.powerGeneration)
        throw new FanControlRequestExpired();
    };
    return this.enqueue(async () => {
      await requireCurrent();
      // The caller resumes in another microtask. A manual ON/OFF or power
      // event accepted after the predicate returned must still win here.
      if (intentRevision !== this.controlIntentRevisionValue
          || cancellationRevision !== this.controlCancellationRevisionValue || generation !== this.powerGeneration)
        throw new FanControlRequestExpired();
      this.cancelControlForClose();
      await this.closeInternal();
    });
  }

  private cancelControlForClose(): void {
    this.nativeIntentReattachmentRevoked = true;
    this.controlCancellationRevisionValue += 1;
    this.recordStartupWakeOff();
    this.aiMockCloseReceipt = null;
    // R2（§4.3）：关闭是终止性意图——同步使旧恢复等待/旧重放失效（入队前）。
    this.controlIntentRevisionValue += 1;
    this.cancelResumeWait('close');
    // FAN-938 R5 §3：close 是终止性意图，取消 Fan 恢复 owner（不再持续重试）。
    this.cancelRecovery('close');
    // Close retires maintenance now, even while HC cleanup/exit is pending.
    // A later explicit ON starts its own renewal only after control is granted.
    this.invalidateHeartbeatEpoch(true);
    this.stopHeartbeat();
    // Cancel user intent now. Queued device cleanup must preserve any later ON,
    // including an ON waiting for the predecessor's confirmed exit.
    this.activeCurve = null;
    this.resumeCurve = null;
    this.desiredCurve = null;
  }

  /** Same authenticated Close owner; called directly only while already on the Fan queue. */
  private async closeInternal(): Promise<void> {
    fanDiagnosticLog('lifecycle.close-begin', { state: this.state });
    if (!this.enabled || this.state === 'disabled' || (this.state === 'stopped' && !this.closedHostAwaitingExit)) return;
    try {
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 不再 disarm fan-guard（guard 保活已删）。Close→SetFanControl(false) 交回即 HC 本义；
      // lease 清空时同步停掉续租心跳（租约协议完整性，第七十七批 C）。
      // Match HC Window_Closed: process exit owns one virtual Close. Do
      // not inject a separate Hardware-profile handoff before it; that
      // would add ACPI work and a second lifecycle owner to the same close.
      // 920 F-2c：撤销写许可**放在 Close 边界确认之后**。
      // 920-v1.2 §14.2 W1 更正范围：`this.enqueue` 只串行化**渲染侧**的生命周期操作
      // （apply/applyPreset/resume/suspend/close/disable/start/heartbeat）。它**不**覆盖
      // native 的 F4 `/api/suspend`、Host 自身的 recovery 重试定时器与 HC 内部回调——
      // 那些在 Host 侧由 `lock (gate)` 串行，属**另一个**边界，不能由前端单队列外推为
      // 跨进程全局互斥。因此"Close 期间无并发写入"只在渲染侧成立；而一旦 Close 失败，
      // 先撤销会把协调器停在 stopping（wakeReadyGeneration=null），使后续显式控制请求被
      // native-resume-ready-not-observed 拒绝，只能等下一次电源事件——这正是 F-2c 的卡死。
      // 成功路径上 markStopped() 已覆盖撤销的全部效果。
      await this.closeHostAfterRestore();
      this.revokeCoordinatorWrites('shutdown');
      this.lease = null;
      this.stopHeartbeat();
      this.coordinatorSession = null;
      this.opened = false;
      this.eventsOpened = false;
      this.activeCurve = null;
      // Public Close cancelled intent before queueing; internal replacement
      // closes only the old session. Neither may erase a later pending curve.
      this.setState('stopped');
      this.coordinator.markStopped();
      this.writeReady = false;
    } catch (error) {
      fanDiagnosticLog('lifecycle.close-failure', { state: this.state, error: error instanceof Error ? error.message : String(error) });
      // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
      // 不再 waitForHostRecovery/finalizeConfirmedClose/setState('unknown')：保持当前状态 + 抛错。
      throw error;
    }

  }

  /** Close/confirm first, request shutdown second, force-stop only as a
   * compatibility fallback after restore has already been confirmed. */
  private async closeHostAfterRestore(): Promise<void> {
    if (!this.process) {
      if (this.opened || this.lease) throw new Error('Fan Host 进程已丢失，硬件状态无法确认');
      return;
    }
    if (this.closedHostAwaitingExit) {
      // The accepted HC Close receipt remains bound to this retained owner.
      // Retrying exit never invokes virtual Close or reopens the old writer.
      await this.stopProcessOnly();
      return;
    }
    const expectedSourceGeneration = this.sourceSessionGeneration;
    let closed: FanState;
    try {
      closed = await this.adapter.close();
    } catch (error) {
      // 920 F-2b：Close 请求失败/响应丢失时**绝不**重发第二次 Close（那会把
      // 两个 Close 叠在同一个串行门上）。HC 没有取消在途 ACPI/HID 调用的原语，
      // 常驻 Host 可能仍在自行收尾——只观察它自己确认的安全停止边界；观察不到
      // 就保持 fail-closed 并把原始错误抛出。
      // 这同时是 920 F-2c 要求的恢复路径：Host 一旦确认停止，close() 正常完成并
      // 走 markStopped()，下一次显式控制请求即可重新开始，**不需要**等到下次
      // 电源/恢复事件。
      const observed = await this.observeHostCloseAfterFailure(error);
      if (!observed) throw error;
      closed = observed;
    }
    this.assertSourceReleaseGeneration(closed, expectedSourceGeneration);
    this.syncRemoteSessionState(closed);
    if (closed.hcCloseCleanupPending === true) {
      // 920 F-2a：HC 已写出默认风扇表但虚拟 Close 仍在收尾。等 Host 的显式
      // pending 标记消失，而不是对同一个串行门重发 /api/close。
      await this.waitForHcCloseCleanup();
      closed = await this.adapter.getState(undefined, 'close-readback');
      this.assertSourceReleaseGeneration(closed, expectedSourceGeneration);
      this.syncRemoteSessionState(closed);
    }
    if (this.config.aiMockSession) {
      // A null-backend mock must never manufacture HC/ACPI acknowledgements.
      // Its own explicit simulated close evidence is a separate test boundary.
      if (!aiFanMockStateAllowed(closed) || closed.mockCloseCompleted !== true ||
          String(closed.state).toLowerCase() !== 'stopped' || closed.openCalled === true ||
          closed.openEventsCalled === true || closed.lease) throw new Error('AI_FAN_MOCK_CLOSE_NOT_CONFIRMED');
      this.aiMockCloseReceipt = aiFanRuntimeEvidence(closed);
    } else {
      assertHcSessionClosed(closed, 'Fan Host close');
      if (!isSafeHostRecoveryState(closed, true) && !hasRetiredFanResourceBoundary(closed)) {
        throw new Error(`Fan Host close：远程状态未进入安全停止边界（${String(closed.state ?? 'unknown')}）`);
      }
    }
    this.closedHostAwaitingExit = true;
    try { await this.adapter.shutdown(); } catch { /* legacy Host: safe fallback below */ }
    await this.stopProcessOnly();
  }

  /** Unknown transport reads remain observations; a declared refusal stays terminal. */
  private async readHostStateForRecovery(source: 'startup-readback' | 'close-readback' | 'close-cleanup-poll' | 'close-safety-poll'): Promise<FanState | null> {
    try { return await this.adapter.getState(undefined, source); }
    catch (error) {
      if (isTerminalFanControlRefusal(error)) throw error;
      return null;
    }
  }

  /**
   * 920 F-2b/F-2c：Close 失败后**只观察、不重发**。Host 用显式 pending 标记或
   * 错误文本报告"仍在收尾"时等它结束；否则等它自己确认的安全停止边界。有界窗口
   * 内都未出现则返回 null（调用方保持 fail-closed，不伪造成功）。
   */
  private async observeHostCloseAfterFailure(error: unknown): Promise<FanState | null> {
    if (isTerminalFanControlRefusal(error)) throw error;
    if (isHcCloseCleanupPending(error)) {
      try {
        await this.waitForHcCloseCleanup();
      } catch (waitError) {
        if (isTerminalFanControlRefusal(waitError)) throw waitError;
        return null;
      }
      return await this.readHostStateForRecovery('close-readback');
    }
    const deadline = monotonicNowMs() + 16000;
    while (monotonicNowMs() < deadline) {
      const remote = await this.readHostStateForRecovery('close-safety-poll');
      if (remote && (isSafeHostRecoveryState(remote, true) || hasRetiredFanResourceBoundary(remote))) return remote;
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    return null;
  }

  /**
   * HC has no cancellation primitive for an in-flight ACPI/HID call. When the
   * Host has already written the HC default table but its virtual Close is
   * still unwinding, wait for the Host's explicit pending marker instead of
   * retrying /api/close into the same serialized gate.
   */
  private async waitForHcCloseCleanup(): Promise<void> {
    const deadline = monotonicNowMs() + 16000;
    while (monotonicNowMs() < deadline) {
      const remote = await this.readHostStateForRecovery('close-cleanup-poll');
      // A transport proxy or a legacy adapter can return a partial object.
      // Do not treat “pending field absent” as completion while waiting for a
      // real HC Close boundary; require a state label and reject explicit
      // incomplete Close/Stop evidence before retrying /api/close.
      if (remote && (hasRetiredFanResourceBoundary(remote) || (typeof remote.state === 'string' &&
          remote.hcCloseCleanupPending !== true && remote.unknownState !== true &&
          !hasExplicitIncompleteHcCloseEvidence(remote, true)))) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('HC_CLOSE_PENDING: HC Close 资源清理在等待窗口内未完成');
  }

  // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
  // recoverLockedHostBeforeStart / recoverAfterMutationFailure / recoverAfterHidRemoval / isObservedRouteLoss 已删。

  private assertSourceReleaseGeneration(remote: FanState, expected = this.sourceSessionGeneration): void {
    if (expected !== undefined && (remote.sourceFanMode !== true || remote.sourceFanGeneration !== expected))
      throw new Error('SOURCE_FAN_GENERATION_MISMATCH: source owner receipt is not current');
  }

  private async restoreAndRelease(proveRelease: boolean): Promise<boolean> {
    const sourceGeneration = this.sourceSessionGeneration;
    const initialAwake = this.initialAwakePowerGeneration;
    const explicitOpen = this.explicitOpenBinding?.sessionGeneration === this.sessionGeneration
      ? this.explicitOpenBinding.powerGeneration : null;
    const action = proveRelease ? (state: FanState) => {
      if (!hasFanOffReleaseAction(state) || hasBlockingFanTransition(state)
          || state.powerState === 'Suspended' || state.powerState === 'Suspending') return false;
      if (state.sourceFanMode === true && (sourceGeneration === undefined || state.sourceFanGeneration !== sourceGeneration)) return false;
      const { freshness } = resolveFanSnapshotGenerationValues(state, this.powerGeneration, initialAwake, explicitOpen);
      return freshness === 'current' || freshness === 'missing' || (freshness === 'stale' && isNoPowerOperationReceipt(state)
        && (initialAwake === this.powerGeneration || explicitOpen === this.powerGeneration));
    } : undefined;
    if (this.lease) {
      try {
        const cleanupLeaseId = this.lease.leaseId;
        const restored = await this.adapter.restoreOem(cleanupLeaseId);
        this.assertSourceReleaseGeneration(restored);
        assertOemRestoreConfirmed(restored, 'Fan Host restore');
        // HC keeps this lease through Restore; source Restore retires it with
        // its owner. A later Release reply alone may repeat historical flags.
        const restoredAction = action?.(restored) === true && (restored.sourceFanMode === true
          ? restored.lease === null : restored.lease?.leaseId === cleanupLeaseId);
        this.syncRemoteSessionState(restored);
        const released = await this.adapter.releaseControl(cleanupLeaseId);
        this.assertSourceReleaseGeneration(released);
        assertOemRestoreConfirmed(released, 'Fan Host release');
        this.syncRemoteSessionState(released);
        this.lease = null;
        this.stopHeartbeat();
        return restoredAction && action?.(released) === true && released.lease === null
          && (restored.sourceFanMode === true) === (released.sourceFanMode === true);
      } catch (error) {
        // Never discard the lease on an unconfirmed restore. Keeping it makes
        // the resident Host reachable for a later automatic retry.
        throw error;
      }
    } else if (this.opened) {
      const restored = await this.adapter.restoreOem();
      this.assertSourceReleaseGeneration(restored);
      assertOemRestoreConfirmed(restored, 'Fan Host restore');
      this.syncRemoteSessionState(restored);
      return action?.(restored) === true && restored.lease === null;
    }
    return false;
  }

  /**
   * E5（五十五批 ①）：suspend 事件窗判定——coordinator 相位处于
   * suspending/suspended/resuming（fanHost.ts 本机睡眠→恢复边界），
   * 与远端 remote.powerState === 'suspended' 互为补充。
   */
  private isSleepWindow(): boolean {
    const phase = this.coordinator.currentPhase;
    return phase === 'suspending' || phase === 'suspended' || phase === 'resuming';
  }

  /** Load the existing resident credential after WebView recreation. */
  private async bindResidentSessionCredential(current: () => boolean, deadline: number): Promise<boolean> {
    const adapter = this.adapter;
    const config = this.config;
    if (!(adapter instanceof HttpFanApiAdapter) || !isNativeRuntime || config.aiMockSession) return true;
    const bound = () => current() && this.config === config && monotonicNowMs() < deadline;
    if (!bound()) return false;
    if (isSessionToken(config.sessionToken)) {
      adapter.setSessionToken(config.sessionToken);
      return true;
    }
    const credential = await this.observeAdmissionRead(async () => {
      const directory = await app.fanStateDir();
      if (typeof directory !== 'string' || !directory || !bound()) return null;
      const path = joinWindowsPath(directory, 'YeManFanHost.session');
      const token = (await fs.readTextFile(path, 4096)).trim();
      return isSessionToken(token) ? { path, token } : null;
    }, Math.max(1, deadline - monotonicNowMs())).catch(() => null);
    if (!bound()) return false;
    // Startup or another read can bind a successor while the sidecar read waits.
    if (!isSessionToken(config.sessionToken)) {
      if (!credential) return false;
      config.sessionTokenPath = credential.path;
      config.sessionToken = credential.token;
    }
    adapter.setSessionToken(config.sessionToken);
    return true;
  }

  /**
   * 203/Fan b141（FAN925B §5.1 副作用，b138 实测）：启动中止路径**绝不允许**经未绑定
   * 会话凭据的 adapter 发出生命周期请求 —— 此前会在"未 open / 未 lease"时发出**无会话头**
   * 的 `POST /api/shutdown`。这里先补绑 sidecar 令牌；仍无 ⇒ 返回 false（fail-closed）。
   */
  private async bindSessionTokenForLifecycleAbort(): Promise<boolean> {
    if (!isSessionToken(this.config.sessionToken)) {
      try {
        const persisted = (await fs.readTextFile(this.config.sessionTokenPath, 4096)).trim();
        if (isSessionToken(persisted)) this.config.sessionToken = persisted;
      } catch { /* no sidecar */ }
    }
    if (!isSessionToken(this.config.sessionToken)) return false;
    // 必须**总是**把解析到的令牌推给 adapter：adapter 是在 config 还没有令牌时构造的
    // （启动早期），而中止路径位于握手绑定之前 ⇒ 只判"config 里有令牌"会让请求仍然**不带
    // 会话头**。2026-09-25 18:40 实机 401 线实测抓到 no-header POST /api/shutdown 正是此形态。
    const bindable = this.adapter as Partial<Pick<FanApiAdapter, 'setSessionToken'>>;
    if (typeof bindable.setSessionToken === 'function') {
      bindable.setSessionToken(this.config.sessionToken);
    }
    return true;
  }

  private async safeAbortAfterStart(): Promise<void> {
    // FAN-941: a launch refusal, or a child reclaimed inside the launcher,
    // gives this lifecycle no process/session ownership. A cached token is
    // not permission to close or shut down whichever listener is at the port.
    if (!this.process) return;
    // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
    // 不再 waitForHostRecovery / finalizeConfirmedClose（E9 删除面）；
    let closeConfirmed = !this.opened && !this.eventsOpened && !this.lease;
    if (!(await this.bindSessionTokenForLifecycleAbort())) {
      // fail-closed：没有可绑定的会话凭据 ⇒ 不发任何生命周期请求（不 shutdown、不 close、
      // 不停进程），把命名的 Host 保留为唯一恢复 owner；parent watchdog 仍是独立触发。
      fanDiagnosticLog('lifecycle.start-abort-deferred', {
        reason: 'credential-unavailable',
        closeConfirmed,
        pid: this.process?.pid ?? 0,
        sessionTokenPath: this.config.sessionTokenPath,
        policy: 'fail-closed;no-unauthenticated-lifecycle-request;no-second-owner',
      });
      return;
    }
    try {
      if (!closeConfirmed) {
        // Process-start rollback follows HC Window_Closed: one virtual Close
        // owns the device/ACPI/HID release.  Do not prepend a profile restore
        // or send another Close from the catch block; the Host's serialized
        // recovery worker is the only retry owner.
        const closed = await this.adapter.close();
        this.syncRemoteSessionState(closed);
        assertHcSessionClosed(closed, 'Fan Host 启动回滚 close');
        closeConfirmed = true;
      }
    } catch {
      // The first Close may have reached the Host even when its response was
      // lost or incomplete.  Observe only; never issue a second Close.  On an
      // unconfirmed close keep the current state (no fault-lock, no observer).
      closeConfirmed = false;
    }
    if (this.process?.adopted) {
      fanDiagnosticLog('lifecycle.start-abort-keep-resident', { pid: this.process.pid, closeConfirmed });
      return;
    }
    if (closeConfirmed) {
      try { await this.adapter.shutdown(); } catch { /* old Host: force-stop only after restore confirmation */ }
      this.lease = null;
      await this.stopProcessOnly();
      this.opened = false;
      this.eventsOpened = false;
      this.activeCurve = null;
      this.resumeCurve = null;
    }
  }

  private async stopProcessOnly(): Promise<void> {
    const process = this.process;
    if (!process) return;
    // Retain the process handle until the launcher confirms termination. If
    // stop itself fails, callers must remain able to retry close/recovery.
    await this.launcher.stop(process);
    this.lastExitedProcess = process;
    this.process = null;
    this.sourceSessionGeneration = undefined;
    this.closedHostAwaitingExit = false;
  }

  private rememberControlWriteCompletion(response: FanState, revision: number, session: number,
    process: FanHostProcess | null, epoch: number, recoveryToken: number, powerLineRevision: number): void {
    const completion = this.controlWriteCompletion;
    completion.response = response;
    completion.revision = revision;
    completion.session = session;
    completion.process = process;
    completion.epoch = epoch;
    completion.recoveryToken = recoveryToken;
    completion.powerLineRevision = powerLineRevision;
  }

  /** Fence the microtask gap between the mutation return and queue completion. */
  private assertControlWriteCompletionCurrent(response: unknown): void {
    const completion = this.controlWriteCompletion;
    if (completion.response !== response)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:control-completion-response');
    this.assertIntentStillCurrent(completion.revision, 'control-after-completion');
    this.assertControlWriteReceiptCurrent(completion.session, completion.process, completion.epoch, completion.recoveryToken);
  }

  /** Ready publication can reenter user control before the hardware RPC. */
  private assertControlWriteAdmissionCurrent(intentRevision: number, session: number, hostProcess: FanHostProcess | null,
    epoch: number, recoveryToken: number): void {
    this.assertIntentStillCurrent(intentRevision, 'control-before-dispatch');
    if (session !== this.sessionGeneration || hostProcess !== this.process || recoveryToken !== this.recoveryToken)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:control-before-dispatch-owner');
    // Nothing has been submitted: a new wake is retryable, never an unknown write.
    if (epoch !== this.heartbeatEpoch)
      throw new FanApiError('POWER_RESUMING: 风扇写入前发生唤醒，保留当前请求等待恢复', 409, 'POWER_RESUMING');
  }

  private assertControlWriteReceiptCurrent(session: number, hostProcess: FanHostProcess | null,
    epoch: number, recoveryToken: number): void {
    if (session !== this.sessionGeneration || hostProcess !== this.process || recoveryToken !== this.recoveryToken)
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:control-write-receipt-owner');
    // The old write may have committed, but it proves nothing about control
    // after the new wake edge. Reconcile before another hardware attempt.
    if (epoch !== this.heartbeatEpoch)
      throw new FanApiError('FAN_HTTP_RESULT_UNKNOWN: 风扇写入回执跨越唤醒边界，等待当前状态对账', 0, 'FAN_HTTP_RESULT_UNKNOWN');
  }

  /**
   * FAN-927（2026-09-27）§4.3：**明确修订** 2026-09-12 第七十七批 C-②"每次 mutation
   * 前 heartbeat 预检"。当前实例/代际内已由 acquire/adopt 确认的 lease 直接携带写入，
   * 不再为一次普通 apply/preset 额外花掉一个往返（HC 风扇路径本没有本 Host 的 15 s 租约，
   * 该预检不是保持它的依据）。
   *
   * 保留的授权校验：Host 侧 `Enable → EnsureLeaseFromBody` 在**真正的曲线写之前**仍是
   * 权威；周期续租（`startHeartbeat`）继续承担 TTL=15 s 的续租侧义务。真实写返回
   * `LEASE_INVALID` 时由调用方丢弃本地 lease，`mutateWithBoundedRetry` 的一次有界重试
   * 会走到这里的 fresh acquire 并重提原请求。
   */
  private async ensureLeaseForMutation(admittedIntentRevision: number): Promise<void> {
    this.assertIntentStillCurrent(admittedIntentRevision, 'lease-before-renewal');
    if (this.lease) {
      this.startHeartbeat();
      return;
    }
    const generation = this.powerGeneration;
    const session = this.sessionGeneration;
    const owner = this.process;
    const epoch = this.heartbeatEpoch, recoveryToken = this.recoveryToken;
    const acquired = await this.adapter.acquireControl();
    if (generation !== this.powerGeneration || session !== this.sessionGeneration || owner !== this.process) {
      // The original owner/sleep boundary owns cleanup. Do not adopt its late
      // token or release it into a newer session from this retired continuation.
      throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:acquire-control-owner');
    }
    if (this.acquisitionBoundaryEpoch > epoch) {
      // Never adopt or release this old receipt into a newer power/authority
      // owner. The same current manual intent may wait and acquire afresh.
      if (recoveryToken !== this.recoveryToken)
        throw new Error('FAN_CONTROL_INTENT_SUPERSEDED:acquire-control-boundary');
      throw new FanApiError('POWER_RESUMING: 风扇控制权申请跨越电源边界，等待当前恢复', 409, 'POWER_RESUMING');
    }
    // Same-session cancellation still retains the token for ordered OFF/Close
    // cleanup (or a newer explicit curve), but may not resurrect maintenance.
    this.lease = acquired;
    this.assertIntentStillCurrent(admittedIntentRevision, 'lease-acquired-before-renewal');
    this.startHeartbeat();
  }

  // E9（六十八批 T0 删减，HC 锚点：IDevice.cs:410-423 事件驱动 SetFanControl；生命周期零原创）
  // armFanGuard / disarmFanGuard / emitFanGuardState 已删（guard 保活链不复活）；
  // stopHeartbeat 保留使用——租约续租属协调层协议完整性（第七十七批 C）。

  private remoteFanControlHealthy(remote: FanState, generationEvidence?: FanSnapshotGenerationEvidence): boolean {
    if (this.classifyControlAdmission(remote, true, false, generationEvidence) !== 'accepting') return false;
    const state = String(remote.state ?? '').toLowerCase();
    // Reusing a resident Host is an HC SystemReady admission, not a mere
    // transport-health check. Protocol-2 state snapshots provide all of this
    // evidence, so absent telemetry must take the normal serialized rebuild
    // path rather than promoting the coordinator from a guessed ready state.
    if (state !== 'ready' || String(remote.protocolVersion ?? '') !== '2') return false;
    const controlEnabled = this.config.aiMockSession
      ? aiFanMockStateAllowed(remote) && remote.mockControlEnabled === true : remote.hardwareWritesEnabled === true;
    if (!controlEnabled || remote.unknownState === true ||
        remote.oemRestoreConfirmed === true || remote.hcCloseCleanupPending === true) return false;
    if (remote.openCalled !== true || remote.openEventsCalled !== true) return false;
    const remoteLease = remote.lease;
    if (!this.lease || !remoteLease || remoteLease.leaseId !== this.lease.leaseId) return false;
    const remoteLeaseGeneration = remote.leaseGeneration ?? remoteLease.generation;
    if (remoteLeaseGeneration !== undefined && this.lease.generation !== undefined &&
        remoteLeaseGeneration !== this.lease.generation) return false;
    return true;
  }
}

/** Product singleton. Importing this module has no native side effects. */
export const fanHostLifecycle = new FanHostLifecycle({
  enabled: FAN_REAL_HOST_ENABLED,
  onControlDisplay: setFanNavigationControl,
});

export function getFanHostLifecycle(): FanHostLifecycle {
  return fanHostLifecycle;
}
