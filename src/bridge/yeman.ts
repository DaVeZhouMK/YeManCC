import { FRAME_RATE_CEILINGS } from './frameRateModel';
import { observeTdpCapability } from '../bug-report/client';
import { BUG_REPORTING_AVAILABLE } from '../bug-report/availability';
import { onUiVisibilityChange } from './uiLifecycle';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerWriteScope } from './powerLifecycleState';
import { withStartupTaskPower } from './startupTaskPower';
import { registerScheduledTask } from '../scheduler';
import { TdpRaplUnrepresentableError, TdpRequestSupersededError } from '../robust/repairModel';
import { ensurePcieLinkSavings, pcieWriteAdmission, type PcieWriteAdmission } from './pcieLinkSavings';
// yeman.ts — 语义化后端桥层（强强壳 shell.run / fs 封装）
//
// 所有 powercfg GUID、任务计划名、bat/vbs/ps1 路径、厂商识别逻辑都收在这里，
// 前端只调语义化方法：setTdp('ac', 200) / setRtssLimit(60) / toggleTask('任务名', true) / ...
//
// 程序控制配置由本桥统一记录，TDP/FPS 的用户值不再依赖 PowerControl 下的 txt。
// 通用任务旧路径仍看是否存在；两个 SYSTEM 登录任务由 Native 核对固定定义。
import { fs, shell, registry, proc, rtss, tdpDaemon, powerLifecycle, systemHibernate, type RunResult, type ShellIntentAdmission, type RtssReloadResult, type HibernateState, type PowerLifecycleState } from './api';
import { invoke, on, isNativeRuntime } from './ipc';
import { NATIVE_DEFAULT_SHORTCUTS, readControllerShortcutRules } from './controllerShortcutRules';
import { inspectRtssSharedFlags, readRtssSharedFlags, RTSS_OSD_VISIBLE, rtssIniValue, setRtssIniValue } from './rtssOverlay';
import { beginRtssOsdEnable } from './rtssOsdIntent';
import { getSettingsGeneration, assertSettingsGeneration, getSettingsRecoveryState, readSettingsSection, saveSettingsSection, setSettingsDirectory, updateSettings, loadSettings, loadScopedSettings, cachedSleepPowerPlanOptimizationEnabled } from './settingsRepository';
import { captureBootPreferenceWrite, assertBootPreferenceOwner, type BootPreferenceContext, type BootPreferenceWrite } from './bootModeGlobalPreferences';
import { runTdpHardwareWrite, reconcileTdpPowerReady, reconcileTdpCapabilityReady, getTdpCapabilityState, resetTdpCapabilityState } from './tdpCircuitBreaker';
import { tdpRuntimeStore } from './tdpRuntimeState';
import { readPowerSourceMode, powerSourceBatteryPresent, refreshPowerSourceSnapshot } from './powerSource';
import { beginTdpObservation, tdpErrorText, type TdpObservationContext, type TdpRequestSource } from './tdpStaticDiagnostics';
import { OEM_EMPTY_SNAPSHOT, normalizeOemKeysSnapshot, type OemKeysSnapshot } from './controllerShortcutRules';
import { readGamingHomeState, setGamingHomeStartup, type GamingHomeState, type GamingHomeRegistryPort, type GamingHomeSelection } from './gamingHomePolicy';

// ── 可配置根目录（自测时可指向临时目录） ──
let PC_DIR = 'C:\\SOFT\\YeMan\\PowerControl';

export function setPowerControlDir(dir: string): void {
  stopTdpRecovery();
  resetTdpCapabilityState(); // A new runtime/settings root never inherits a rejection latch.
  tdpExecutionCapabilityError = null;
  tdpRuntimeStore.invalidate();
  tdpDaemonUp = false;
  tdpDaemonStart = null;
  ++tdpDaemonEpoch;
  retireTdpLifecycleRead(); tdpBlockedPhase = null;
  tdpDaemonNeedsResume = false; tdpPowerGeneration = 0; tdpCommittedGeneration = 0;
  tdpPowerSuspendSerial = tdpPowerNotificationSequence = undefined;
  tdpExecutionCapability = null;
  ++tdpExecutionCapabilityEpoch;
  tdpExecutionCapabilityPending = null;
  PC_DIR = dir.replace(/\//g, '\\');
  setSettingsDirectory(PC_DIR);
}
export function getPowerControlDir(): string {
  return PC_DIR;
}
function join(...parts: string[]): string {
  return parts.join('\\').replace(/\//g, '\\');
}

// ── TDP 常量（对齐 HTA：TDP_CEILINGS / TDP_MIN） ──
// 上限档位保持 200W（300 为错误值，已回退；性能调度编辑面板与 TDP 功耗页面上限一致）。
export const TDP_CEILINGS = [20, 35, 55, 75, 120, 200];
export const TDP_MIN = 2;
export const TDP_MAX = 200;
export function clampTdp(w: number): number {
  return Math.max(TDP_MIN, Math.min(TDP_MAX, Math.round(w)));
}
// 给定 savedVal 求对应的上限档（>= 的最小 ceiling）
export function smallestCeiling(val: number): number {
  for (const c of TDP_CEILINGS) if (c >= val) return c;
  return TDP_CEILINGS[TDP_CEILINGS.length - 1];
}

// ── 当前仍支持的任务计划（旧 AC/DC TDP 与 AC/DC 锁帧任务已移除）──
export const TASK_FOLDER = '野蛮优化整合系统';
export const BOOT_CONTROL_CENTER_TASK = '野蛮控制中心-开机启动';
export const DESKTOP_MODE_BOOT_TASK = '桌面模式-开机设置为桌面模式';
const MEMORY_CLEANUP_BOOT_TASK = '内存-开机自动内存清理并关闭';
export const BOOT_RTSS_TASK = '监控-开机启动监控锁帧软件RTSS';
const isRtssBootTaskName = (name: string) => name.toLowerCase() === BOOT_RTSS_TASK.toLowerCase();
export const BOOT_MIRROR_CHANGED_EVENT = 'boot-mirror:changed';
export interface TaskDef {
  name: string;
  trigger: string;
  asset: string;
  taskPath?: string;
  xml?: string; // XML 模板相对 PowerControl 的路径（缺省=无模板，仅能删除/查询）
}
export const TASKS: TaskDef[] = [
  { name: 'Steamcommunity_302', trigger: '开机', asset: 'C:\\SOFT\\steamcommunity\\steamcommunity_302.cli.exe', xml: 'Steamcommunity_302.xml', taskPath: 'Steamcommunity_302' },
  { name: BOOT_RTSS_TASK, trigger: '开机', asset: '(内置 RTSS 登录协调)', xml: '监控-开机启动监控锁帧软件RTSS.xml' },
  // Legacy task remains query/delete-only; persistent registry settings need no boot task.
  { name: 'Xbox大屏游戏模式', trigger: '旧版兼容', asset: '(旧版任务，仅清理，不再创建)' },
  { name: DESKTOP_MODE_BOOT_TASK, trigger: '开机', asset: '(内置)', xml: '桌面模式-开机设置为桌面模式.xml' },
  { name: '节能-能源之星', trigger: '开机', asset: 'C:\\SOFT\\energyStar\\EnergyStar.vbs', xml: '节能-能源之星.xml' },
  { name: MEMORY_CLEANUP_BOOT_TASK, trigger: '开机', asset: 'MG-AUTO\\清理内存.bat', xml: '内存-开机自动内存清理并关闭.xml' },
  { name: BOOT_CONTROL_CENTER_TASK, trigger: '开机', asset: 'YeManCC.exe', xml: '野蛮控制中心-开机启动.xml' },
];
export function getTaskDef(name: string): TaskDef | undefined {
  return TASKS.find((t) => t.name === name);
}

// ── 程序控制配置：TDP 最大值与 FPS 帧率上限统一由程序记录 ──
function controlConfigPath(): string {
  return join(PC_DIR, 'control-config.json');
}
interface ControlConfig {
  tdpMax?: number;
  fpsLimit?: number;
}
let controlConfigWrite: Promise<void> = Promise.resolve();

async function readControlConfig(): Promise<ControlConfig> {
  const tdp = await readSettingsSection<any>('tdp');
  // This module owns these two scalars only, not float/autoApply or unknown TDP fields.
  return { tdpMax: tdp.tdpMax, fpsLimit: tdp.fpsLimit };
}
async function mutateControlConfig(patch: Partial<ControlConfig>, admission?: {
  power: NonNullable<SetTdpOpts['power']>;
  check: () => void;
}): Promise<void> {
  const snapshot = { ...patch };
  const generation = getSettingsGeneration();
  const wire = admission && { powerScope: admission.power.scope, powerPublicationRevision: admission.power.publication };
  const run = controlConfigWrite.then(() => {
    admission?.check();
    return saveSettingsSection('tdp', snapshot, generation, {}, admission?.check, wire);
  });
  controlConfigWrite = run.catch(() => {});
  return run;
}
export async function saveTdp(_mode: 'ac' | 'dc', watts: number, admission?: Parameters<typeof mutateControlConfig>[1]): Promise<void> {
  await mutateControlConfig({ tdpMax: clampTdp(watts) }, admission);
}
export async function readTdp(_mode: 'ac' | 'dc'): Promise<number | null> {
  const cfg = await readControlConfig();
  return cfg.tdpMax == null ? null : clampTdp(cfg.tdpMax);
}
export async function saveFps(mode: 'ac' | 'dc', fps: number, power?: TaskPower): Promise<void> {
  power?.check();
  const { saveGlobalFrameRate } = await import('./frameRateLimits');
  await saveGlobalFrameRate(mode, fps, power && { ...power, powerPublicationRevision: rtssPowerPublication(power) });
}
export async function readFps(mode: 'ac' | 'dc'): Promise<number | null> {
  const { loadGlobalFrameRates } = await import('./frameRateLimits');
  return (await loadGlobalFrameRates())[mode].fps;
}
// 电源记忆已并入统一配置。保留这个兼容入口是为了不改变页面调用方，
// 但不再生成 Power.txt，避免升级后重新出现旧配置文件。
let powerWriteQueue: Promise<void> = Promise.resolve();
export function savePower(key: string, value: string): Promise<void> {
  const run = powerWriteQueue.then(async () => {
    if (key !== 'scheme') return;
    // All current callers already commit the structured scheme immediately
    // before this compatibility hook. Do not write the retired flat file.
    await readSettingsSection('power');
    void value;
  });
  powerWriteQueue = run.catch(() => {});
  return run;
}
export async function readPowerRaw(): Promise<string> {
  const remembered = await readRememberedPowerScheme();
  if (!remembered) return '';
  const scheme = remembered.mode === 'manual'
    ? remembered.selectedKey === 'besteff' ? 'BestEfficiency'
      : remembered.selectedKey === 'bestperf' ? 'BestPerformance'
        : 'Balanced'
    : 'YeMan';
  return `scheme=${scheme}`;
}

// ── 任务计划：统一读取、导入和删除 ──
// 开关唯一依据是任务是否存在：存在=开，不存在=关。
// 不读取 Enabled/Disabled，也不把任务运行状态、空闲策略或电源策略当作开关状态。
const TASK_FILE_ROOT = 'C:\\Windows\\System32\\Tasks';
function taskPath(name: string): string {
  return getTaskDef(name)?.taskPath ?? `${TASK_FOLDER}\\${name}`;
}

const POWER_SCHEME_CONFIG_FILE = 'yeman-power-scheme.json';
type PowerSchemeMode = 'yeman' | 'auto' | 'manual';
interface RememberedPowerScheme {
  version: 2;
  guid: string;
  name: string;
  mode: PowerSchemeMode;
  selectedKey?: SchemeKey;
  selectedGuid?: string;
  remembered: true;
}
let powerSchemeEnsureQueue: Promise<void> = Promise.resolve();
let schemeProtectionSuspendUntil = 0;
let schemeProtectionSuspendMode: 'yeman' | 'auto' = 'yeman';

function powerSchemeConfigPath(): string {
  return join(PC_DIR, POWER_SCHEME_CONFIG_FILE);
}

function isGuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-fA-F-]{36}$/.test(value);
}

async function readRememberedPowerScheme(readPower = () => readSettingsSection('power')): Promise<RememberedPowerScheme | null> {
    const power = await readPower();
    const parsed = (power.scheme || {}) as Partial<RememberedPowerScheme>;
    if (!isGuid(parsed.guid) || parsed.remembered !== true) return null;
    if (parsed.version === 2 && (parsed.mode === 'yeman' || parsed.mode === 'auto' || parsed.mode === 'manual')) {
      return {
        version: 2,
        guid: parsed.guid.toLowerCase(),
        name: typeof parsed.name === 'string' ? parsed.name : 'YeMan',
        mode: parsed.mode,
        selectedKey: parsed.selectedKey,
        selectedGuid: isGuid(parsed.selectedGuid) ? parsed.selectedGuid.toLowerCase() : undefined,
        remembered: true,
      };
    }
    // v1 was written only for YeMan, so it remains a protected YeMan state.
    if (Number(parsed.version) === 1 && parsed.name === 'YeMan') {
      return { version: 2, guid: parsed.guid.toLowerCase(), name: 'YeMan', mode: 'yeman', remembered: true };
    }
    return null;
}

type SchemeMemoryPower = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;

function readRememberedPowerSchemeForPublication(wake: Pick<WakeSchemeAttempt, 'read'>, power: SchemeMemoryPower) {
  // The App initializes the document. Recovery reads the current file within its own admission.
  return readRememberedPowerScheme(() => wake.read(async signal => {
    const check = () => {
      if (!power.current()) throw new Error('Wake power scheme settings read retired');
    };
    const { power: settings } = await loadScopedSettings({ ...power.wire, check, signal });
    check();
    return settings;
  }));
}

async function saveRememberedScheme(next: RememberedPowerScheme, power?: SchemeMemoryPower): Promise<void> {
  if (!power) return saveSettingsSection('power', { scheme: next });
  return saveSettingsSection('power', { scheme: next }, undefined, {}, () => {
    if (!power.current()) throw new Error('电源方案请求已失效');
  }, power.wire);
}
export async function rememberYemanScheme(mode: 'yeman' | 'auto' = 'yeman', power?: SchemeMemoryPower): Promise<void> {
  const next: RememberedPowerScheme = { version: 2, guid: PW.YEMAN, name: 'YeMan', mode, remembered: true };
  await saveRememberedScheme(next, power);
}

async function rememberManualScheme(key: SchemeKey, guid: string, power?: SchemeMemoryPower): Promise<void> {
  const next: RememberedPowerScheme = {
    version: 2,
    guid: guid.toLowerCase(),
    name: SCHEMES.find((item) => item.key === key)?.name ?? key,
    mode: 'manual',
    selectedKey: key,
    selectedGuid: guid.toLowerCase(),
    remembered: true,
  };
  await saveRememberedScheme(next, power);
}

// 仅由启动、电源/唤醒、自动优化和档位切换等低频事件调用。
export function ensureRememberedYemanSchemeActive(owner?: {
  current: () => boolean;
  read: WakeSchemeAttempt['read'];
}): Promise<void> {
  const power = captureSchemeSelectionPower();
  if (!power) return Promise.reject(new Error('Wake power scheme admission unavailable'));
  const controller = new AbortController();
  const current = () => owner?.current() !== false && !controller.signal.aborted && power.current() &&
    getSharedPowerLifecycle()?.publicationRevision === power.binding.revision;
  const settingsGeneration = getSettingsGeneration();
  const memoryPower: SchemeMemoryPower = {
    operationKey: power.binding.key,
    wire: { powerScope: power.scope, powerPublicationRevision: power.binding.revision },
    current: () => current() && settingsGeneration === getSettingsGeneration(),
  };
  const requireCurrent = () => {
    if (!current()) throw new Error('Wake power scheme request retired');
  };
  const selectionCurrent = async () => current();
  if (!current()) return Promise.reject(new Error('Wake power scheme request retired'));
  const signal = controller.signal;
  const stop = onSharedPowerLifecycle(() => {
    if (!current()) controller.abort(new Error('Wake power scheme request retired'));
  }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
  const wake: WakeSchemeAttempt = {
    submitted: power.submitted,
    async read(work) {
      requireCurrent();
      let abort!: () => void;
      const retired = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      });
      try {
        const read = (caller?: AbortSignal) => {
          requireCurrent();
          return work(caller ? AbortSignal.any([signal, caller]) : signal);
        };
        const value = await Promise.race([retired, owner ? owner.read(read) : read()]);
        requireCurrent();
        return value;
      } finally { signal.removeEventListener('abort', abort); }
    },
    async write(work) {
      requireCurrent();
      const receipt = await work();
      requireCurrent();
      return receipt;
    },
  };
  const run = powerSchemeEnsureQueue.then(async () => {
    requireCurrent();
    const remembered = await readRememberedPowerSchemeForPublication(wake, memoryPower);
    requireCurrent();
    await ensureYemanScheme(selectionCurrent, wake.submitted, wake);
    requireCurrent();
    if (await getActiveScheme(wake) !== PW.YEMAN) {
      if (owner) await setActiveScheme(PW.YEMAN, selectionCurrent, wake.submitted, wake);
      else await activatePublishedScheme(PW.YEMAN, power, selectionCurrent, wake, true);
      if (await getActiveScheme(wake) !== PW.YEMAN) throw new Error('切换野蛮系统电源后仍未生效');
    }
    // This function is called only by automation-owned paths. Manual recovery
    // uses reconcileRememberedPowerScheme instead.
    requireCurrent();
    if (remembered?.guid !== PW.YEMAN || remembered.mode !== 'auto') {
      await wake.write(() => rememberYemanScheme('auto', memoryPower));
    }
    requireCurrent();
  }).finally(stop);
  powerSchemeEnsureQueue = run.catch(() => {});
  return run;
}

// Reconcile a Windows power-scheme broadcast against the persisted owner.
// The broadcast has no reliable source field, so the last YeManCC selection is
// the only stable way to distinguish an expected manual scheme from takeover.
type RememberedSchemeOwner = 'yeman' | 'auto' | 'manual';
export type WakeSchemeResult = RememberedSchemeOwner | 'retry-on-ready' | 'unconfirmed';
interface WakeSchemeAttempt {
  submitted: SleepPowerWrite;
  read<T>(work: (signal?: AbortSignal) => Promise<T>): Promise<T>;
  write<T>(work: () => Promise<T>): Promise<T>;
}
function readSchemeStep<T>(wake: Pick<WakeSchemeAttempt, 'read'> | undefined, work: (signal?: AbortSignal) => Promise<T>): Promise<T> {
  return wake ? wake.read(work) : work();
}

function wakeSchemePublicationBinding(origin: ReturnType<typeof getSharedPowerLifecycle>) {
  const key = sharedPowerOperationKey(origin), revision = origin?.publicationRevision;
  return origin?.known === true && !origin.scopeReadbackPending && key && revision !== undefined &&
    Number.isSafeInteger(revision) && revision >= 0 ? { key, revision } : null;
}

export function reconcileRememberedPowerScheme(ownsRequest?: () => boolean, scope?: SharedPowerWriteScope): Promise<RememberedSchemeOwner> {
  const origin = getSharedPowerLifecycle();
  const live = sharedPowerWriteScope(origin);
  if (!origin || !live || (scope && !scope.every((value, index) => value === live[index])))
    return Promise.reject(new Error('Wake power scheme request retired'));
  return runScopedRememberedPowerScheme(origin, ownsRequest, live, undefined, undefined, !scope);
}

export async function reconcilePowerSchemeAfterWake(ownsRequest?: () => boolean): Promise<WakeSchemeResult> {
  const origin = getSharedPowerLifecycle();
  if (!origin || !captureStaticWakeAdmission(origin)) return 'unconfirmed';
  let wrote = false;
  let revoked = false;
  try {
    return await runScopedRememberedPowerScheme(origin, ownsRequest, undefined, () => { wrote = true; }, () => { revoked = true; });
  } catch {
    return !wrote && revoked ? 'retry-on-ready' : 'unconfirmed';
  }
}

async function runScopedRememberedPowerScheme(origin: NonNullable<ReturnType<typeof getSharedPowerLifecycle>>,
  ownsRequest?: () => boolean, scope?: SharedPowerWriteScope, issued?: () => void, revoked?: () => void,
  allowLegacyActivation = false): Promise<RememberedSchemeOwner> {
  const admission = captureStaticWakeAdmission(origin);
  const publicationBinding = wakeSchemePublicationBinding(origin);
  const powerScope = sharedPowerWriteScope(origin);
  if (!admission || !publicationBinding || !powerScope) throw new Error('Wake power scheme admission unavailable');
  const settingsGeneration = getSettingsGeneration();
  const controller = new AbortController();
  let retire!: () => void;
  const retired = new Promise<never>((_, reject) => { retire = () => reject(new Error('Wake power scheme request retired')); });
  void retired.catch(() => {}); // A write can be the only outstanding step at revocation.
  const current = () => {
    const state = getSharedPowerLifecycle();
    return !controller.signal.aborted && ownsRequest?.() !== false && state?.known === true &&
      !state.scopeReadbackPending && state.publicationRevision === publicationBinding.revision &&
      sharedPowerOperationKey(state) === publicationBinding.key;
  };
  const check = () => { if (!current()) throw new Error('Wake power scheme request retired'); };
  const memoryPower: SchemeMemoryPower = {
    operationKey: publicationBinding.key,
    wire: { powerScope, powerPublicationRevision: publicationBinding.revision },
    current: () => current() && settingsGeneration === getSettingsGeneration(),
  };
  const off = onSharedPowerLifecycle(() => {
    if (!current()) { controller.abort(); retire(); }
  }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
  const submittedPower = { ...admission, expectedPowerSuspendSerial: origin.suspendSerial };
  try {
    const result = await queueRememberedPowerScheme(current, {
      submitted: captureSleepPowerWrite({ powerAdmission: submittedPower, publicationBinding, pcieAdmission: pcieWriteAdmission(origin) }),
      async read(work) {
        check();
        const value = await Promise.race([work(controller.signal), retired]);
        check();
        return value;
      },
      async write(work) {
        check();
        const receipt = work();
        issued?.();
        return await receipt;
      },
    }, memoryPower, scope, allowLegacyActivation);
    check();
    return result;
  } catch (error) {
    if (!current()) revoked?.();
    throw error;
  } finally { off(); }
}

function queueRememberedPowerScheme(ownsRequest: () => boolean, wake: WakeSchemeAttempt,
  memoryPower: SchemeMemoryPower, scope?: SharedPowerWriteScope, allowLegacyActivation = false): Promise<RememberedSchemeOwner> {
  const current = ownsRequest ? async () => ownsRequest() : undefined;
  const requireCurrent = () => { if (ownsRequest?.() === false) throw new Error('power scheme request superseded'); };
  const submitted = wake.submitted;
  const write = <T>(work: () => Promise<T>) => wake.write(work);
  const binding = submitted.publicationBinding;
  const setActive = (guid: string) => scope && binding ?
    write(() => activatePublishedScheme(guid, { scope, binding, submitted }, current, wake, allowLegacyActivation)) :
    setActiveScheme(guid, current, submitted, wake);
  const run = powerSchemeEnsureQueue.then(async () => {
    requireCurrent();
    if (Date.now() < schemeProtectionSuspendUntil) return schemeProtectionSuspendMode;
    const remembered = await readRememberedPowerSchemeForPublication(wake, memoryPower);
    requireCurrent();
    if (!remembered || remembered.mode === 'yeman' || remembered.mode === 'auto') {
      await ensureYemanScheme(current, submitted, wake);
      requireCurrent();
      const active = await getActiveScheme(wake);
      requireCurrent();
      if (active !== PW.YEMAN) {
        await setActive(PW.YEMAN);
        if (await getActiveScheme(wake) !== PW.YEMAN) throw new Error('切换野蛮系统电源后仍未生效');
      }
      if (!remembered || remembered.guid !== PW.YEMAN) await write(() => rememberYemanScheme('yeman', memoryPower));
      return remembered?.mode === 'auto' ? 'auto' : 'yeman';
    }

    const expected = remembered.selectedGuid ?? remembered.guid;
    const active = await getActiveScheme(wake);
    requireCurrent();
    if (active.toLowerCase() === expected.toLowerCase()) return 'manual';
    const key = remembered.selectedKey;
    if (key === 'besteff' || key === 'bestperf' || key === 'bal') {
      await setActive(PW.WIN_BAL);
      requireCurrent();
      const overlay = key === 'besteff' ? PW.OV_EFF : key === 'bestperf' ? PW.OV_PERF : PW.OV_NONE;
      await write(() => setOverlay(overlay, submitted));
    } else {
      await setActive(expected);
    }
    return 'manual';
  });
  powerSchemeEnsureQueue = run.then(() => {}).catch(() => {});
  return run;
}

// A reset only needs an existing scheme while the fixed YMCC scheme is absent.
// Try each available candidate and confirm activation before deleting YMCC.
async function activateExistingYemanFallback(submitted: SleepPowerWrite): Promise<void> {
  const overlays = new Set<string>([
    PW.OV_EFF, PW.OV_PERF, PW.OV_NONE,
    '6fecc5ae-f350-48a5-b669-b472cb895ccf',
    '27fa6203-3987-4dcc-918d-748559d549ec',
    '64a64f24-65b9-4b56-befd-5ec1eaced9b3',
  ]);
  const usable = (guid: string) => isGuid(guid) && guid !== PW.YEMAN && !overlays.has(guid);
  const active = await getActiveScheme();
  if (usable(active) && await schemeExists(active)) return;

  const listed = await shell.run('powercfg', ['/list'], 10000);
  if (listed.exitCode !== 0) {
    throw new Error(`无法读取临时电源方案：${(listed.stderr || listed.stdout).trim() || `exit ${listed.exitCode}`}`);
  }
  const candidates = new Set<string>();
  for (const match of listed.stdout.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)) {
    const guid = match[0].toLowerCase();
    if (usable(guid)) candidates.add(guid);
  }
  let lastFailure = '';
  for (const guid of candidates) {
    try {
      if (!(await schemeExists(guid))) continue;
      await setActiveScheme(guid, undefined, submitted);
      if (await getActiveScheme() !== guid) {
        lastFailure = '临时电源方案切换未生效';
        continue;
      }
      return;
    } catch (error) {
      await assertPowerWriteOwner(submitted);
      lastFailure = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`未找到可用的现有临时电源方案，未删除野蛮电源${lastFailure ? '：' + lastFailure : ''}`);
}

export async function rebuildYemanScheme(mode: 'yeman' | 'auto' = 'yeman'): Promise<void> {
  const power = captureSharedPowerPublicationPermit();
  if (!power) throw new Error('电源状态未确认或已变化，请在唤醒后重试');
  const submitted = captureSleepPowerWrite({}, true);
  const check = async () => {
    await assertPowerWriteOwner(submitted);
    if (!power.current()) throw new Error('电源方案请求已失效');
  };
  const attempt: WakeSchemeAttempt = {
    submitted,
    async read(work) { await check(); const value = await work(); await check(); return value; },
    async write(work) { await check(); const value = await work(); await check(); return value; },
  };
  const run = powerSchemeEnsureQueue.then(async () => {
    await check();
    // powercfg broadcasts every intermediate scheme change. Keep the guard
    // quiet until the old scheme is deleted and the new YM.pow is active.
    schemeProtectionSuspendMode = mode;
    schemeProtectionSuspendUntil = Date.now() + 15000;
    try {
      const pow = join(PC_DIR, 'YM.pow');
      if (!(await fs.exists(pow))) throw new Error('YM.pow 电源方案文件不存在');
      if (await schemeExists(PW.YEMAN)) {
        await activateExistingYemanFallback(submitted);
        const deleted = await runSleepPowerCommand(['/delete', PW.YEMAN], 30000, submitted);
        await assertPowerWriteOwner(submitted);
        if (await schemeExists(PW.YEMAN)) {
          throw new Error(`删除旧野蛮电源失败：${(deleted.stderr || deleted.stdout).trim() || (deleted.exitCode === 0 ? '命令返回成功，但旧方案仍然存在' : `exit ${deleted.exitCode}`)}`);
        }
      }
      // Missing-scheme recovery and reset import the same fixed GUID.
      await ensureYemanScheme(async () => { await check(); return true; }, submitted, attempt);
      await setActiveScheme(PW.YEMAN, undefined, submitted);
      if (await getActiveScheme() !== PW.YEMAN) throw new Error('野蛮电源方案激活未生效');
      await check();
      await rememberYemanScheme(mode, power);
      await check();
      try { await savePower('scheme', 'YeMan'); } catch { /* scheme is already active */ }
      await check();
    } finally {
      // Leave a short drain window for delayed Windows broadcasts.
      schemeProtectionSuspendUntil = Date.now() + 1500;
    }
  });
  powerSchemeEnsureQueue = run.catch(() => {});
  await run;
}
function taskPathCandidates(name: string): string[] {
  const canonical = taskPath(name);
  const paths = [canonical];
  // 兼容旧版本曾将中文目录任务误导入任务计划根目录的情况。
  // 创建始终使用 canonical，关闭时清理两处，避免旧任务继续运行。
  if (canonical.startsWith(`${TASK_FOLDER}\\`)) paths.push(name);
  return [...new Set(paths)];
}
function taskFilePath(path: string): string {
  return `${TASK_FILE_ROOT}\\${path}`;
}
function systemLogonTaskKind(name: string): 'desktop' | 'memory' | 'energy-star' | undefined {
  return name === DESKTOP_MODE_BOOT_TASK ? 'desktop' : name === MEMORY_CLEANUP_BOOT_TASK ? 'memory' :
    name === '节能-能源之星' ? 'energy-star' : undefined;
}
type SystemLogonSlot = { definition: 'unknown' | 'missing' | 'foreign' | 'legacy' | 'coordinated'; taskEnabled: boolean; triggerEnabled: boolean };
async function readOwnedSystemLogonSlots(task: 'desktop' | 'memory' | 'energy-star', power?: TaskReadPower): Promise<[boolean, boolean]> {
  const value = await readScheduledTaskState<{ canonical: SystemLogonSlot; root: SystemLogonSlot }>('bootTask.systemLogonState', { task }, power);
  const present = (slot: SystemLogonSlot | undefined): boolean => {
    if (!slot || typeof slot.taskEnabled !== 'boolean' || typeof slot.triggerEnabled !== 'boolean')
      throw new Error('无法确认登录任务定义');
    if (slot.definition === 'foreign' || (task === 'energy-star' && slot.definition === 'coordinated'))
      throw new Error('同名登录任务不属于 YeManCC，未修改');
    if (slot.definition !== 'missing' && slot.definition !== 'legacy' && slot.definition !== 'coordinated') throw new Error('无法确认登录任务定义');
    // Preserve existing settings semantics: disabled owned definitions still
    // exist and can be explicitly removed. Never count foreign as missing.
    return slot.definition === 'legacy' || slot.definition === 'coordinated';
  };
  return [present(value?.canonical), present(value?.root)];
}
async function taskDefinedAtPath(path: string, power?: TaskReadPower): Promise<boolean> {
  for (const [task, name] of [['desktop', DESKTOP_MODE_BOOT_TASK], ['memory', MEMORY_CLEANUP_BOOT_TASK], ['energy-star', '节能-能源之星']] as const) {
    const slot = taskPathCandidates(name).indexOf(path);
    if (slot >= 0) return (await readOwnedSystemLogonSlots(task, power))[slot];
  }
  const controlCenterSlot = taskPathCandidates(BOOT_CONTROL_CENTER_TASK).indexOf(path);
  if (controlCenterSlot >= 0) {
    const result = (await readControlCenterSlots(power))[controlCenterSlot];
    if (result === null) throw unconfirmedControlCenter();
    return result;
  }
  const xboxSlot = taskPathCandidates('Xbox大屏游戏模式').indexOf(path);
  if (xboxSlot >= 0) return (await readLegacyXboxTask(xboxSlot === 0 ? 'canonical' : 'root', false, power)).exists;
  try {
    const r = await shell.run('schtasks', ['/Query', '/TN', path, '/FO', 'CSV', '/V']);
    if (r.exitCode === 0) return true;
  } catch {
    // 文件检查作为权限不足或 schtasks 不可用时的后备。
  }
  try { return await fs.exists(taskFilePath(path)); } catch { return false; }
}
async function taskExistsAtPath(path: string, power?: TaskReadPower): Promise<boolean> {
  return taskDefinedAtPath(path, power);
}
export async function taskExists(name: string, power?: TaskReadPower): Promise<boolean> {
  const system = systemLogonTaskKind(name);
  if (system) return (await readOwnedSystemLogonSlots(system, power)).some(Boolean);
  if (name === BOOT_CONTROL_CENTER_TASK) return readBootMirrorState(power);
  for (const path of taskPathCandidates(name)) {
    if (await taskExistsAtPath(path, power)) return true;
  }
  return false;
}
export async function deleteTask(name: string, beforeDelete?: () => Promise<unknown>,
  power = captureTaskBatchPower(), expectedPowerPublicationRevision?: number,
  verifyDefinition?: (path: string) => Promise<void>): Promise<boolean> {
  power = bindScheduledTaskPower(power, expectedPowerPublicationRevision);
  if (name === 'Xbox大屏游戏模式') {
    await retireLegacyGamingTask(beforeDelete, power);
    return true;
  }
  if (isRtssBootTaskName(name)) {
    await queueRtssBootTaskWrite(() => removeOwnedRtssBootTasks(power, beforeDelete, verifyDefinition));
    return true;
  }
  const admission = taskShellAdmission(power.powerScope, power.publicationRevision);
  let failed = false;
  for (const path of taskPathCandidates(name)) {
    power.check();
    if (!(await taskDefinedAtPath(path, power))) continue;
    if (beforeDelete) await beforeDelete();
    await power.confirm();
    if (verifyDefinition) await verifyDefinition(path);
    // Re-read both fixed slots after the caller's async pre-delete work.
    // A newly foreign task must not reach the generic delete command.
    if (systemLogonTaskKind(name) && !(await taskDefinedAtPath(path, power))) continue;
    power.check();
    try {
      const r = await shell.run('schtasks', ['/Delete', '/TN', path, '/F'], 10000, undefined, admission);
      if (r.exitCode !== 0) failed = true;
    } catch {
      failed = true;
    }
    power.check();
  }
  await power.confirm();
  if (failed) return false;
  for (const path of taskPathCandidates(name)) {
    if (await taskDefinedAtPath(path, power)) return false;
  }
  await power.confirm();
  return true;
}
export async function createTask(name: string, powerScope: SharedPowerWriteScope,
  options?: { check: () => void; replaceExisting?: boolean; publicationRevision?: number }): Promise<boolean> {
  if (isRtssBootTaskName(name)) throw new Error('RTSS 任务必须由其专用注册入口创建');
  if (!powerScope) throw new Error('计划任务缺少原电源许可');
  options?.check();
  const def = getTaskDef(name);
  if (!def || !def.xml) {
    throw new Error(`任务「${name}」无 XML 模板，无法创建（仅支持查询/删除）`);
  }
  const xml = join(PC_DIR, def.xml);
  if (!(await fs.exists(xml))) {
    throw new Error(`XML 模板不存在: ${xml}`);
  }
  // 任务底层文件预检：仅当 TaskDef.asset 给出绝对路径时验证（相对路径可能由 schtasks 解析时定位，避免误判）
  // 例如 AMD395 任务依赖 C:\SOFT\3DMark\YeMan-3DMark.bat，若该 bat 不存在则 schtasks 创建的任务在运行时仍会失败，
  // 故在此处直接给出明确错误，避免用户看到一个晦涩的 "创建任务失败（需管理员）" 却找不到根因。
  if (def.asset) {
    const assetPath = resolveAssetAbsolutePath(def.asset);
    if (assetPath && !(await fs.exists(assetPath))) {
      throw new Error(`任务底层文件不存在: ${assetPath}`);
    }
  }
  const args = ['/Create', '/TN', taskPath(name), '/XML', xml];
  const system = systemLogonTaskKind(name);
  const scopedReadback = !!system || name === BOOT_CONTROL_CENTER_TASK;
  if (scopedReadback && !options?.check) throw new Error('登录任务缺少原电源许可');
  const readPower = scopedReadback && options ? { powerScope, publicationRevision: options.publicationRevision,
    check: options.check } : undefined;
  if (system) {
    const present = (await readOwnedSystemLogonSlots(system, readPower)).some(Boolean);
    options?.check();
    // No force-overwrite for fixed logon tasks: a read is not an atomic ownership check.
    // An owned legacy registration already satisfies this presence-based operation.
    if (present) return true;
  } else if (options?.replaceExisting) {
    args.push('/F');
  }
  options?.check();
  const r = await shell.run('schtasks', args, 10000, undefined, taskShellAdmission(powerScope, options?.publicationRevision));
  options?.check();
  if (r.exitCode !== 0) return false;
  const exists = await taskExistsAtPath(taskPath(name), readPower);
  options?.check();
  return exists;
}
// 从 TaskDef.asset 中提取绝对路径：取第一个空白符前的 token；只有显式绝对路径（C:\ 或 \\UNC\）才返回
function resolveAssetAbsolutePath(asset: string): string | null {
  const raw = asset.trim();
  if (!raw || raw.startsWith('(')) return null; // (内置) 等说明文字
  const firstToken = raw.split(/\s+/)[0];
  if (!firstToken) return null;
  if (/^[A-Za-z]:[\\/]/.test(firstToken) || firstToken.startsWith('\\\\')) return firstToken;
  return null;
}
// 依赖「野蛮系统电源」方案的任务白名单：创建前先 ensureYemanScheme 确保方案存在。
// 目前为空（旧 AC/DC TDP/锁帧任务已移除，无任务依赖方案）；保留为扩展点——
// 未来新增开机/唤醒任务若依赖 YEMAN 方案，在此登记即可（2026-08-05 澄清注释，非死代码）。
const SCHEME_DEPENDENT_TASKS = new Set<string>();

// toggle：开→建（有模板），关→删。返回最新状态
export async function toggleTask(name: string, on: boolean, power = captureTaskBatchPower(),
  beforeRegistration?: () => void): Promise<boolean> {
  power.check();
  if (isRtssBootTaskName(name)) return toggleBootRtss(on, power);
  if (name === 'Steamcommunity_302') {
    await (await import('./networkAccelerationStartup')).setNetworkAccelerationStartup(on, power);
    return on;
  }
  power = bindScheduledTaskPower(power);
  power.check();
  if (on) {
    if (!(await taskExists(name, power))) {
      if (name === BOOT_CONTROL_CENTER_TASK) {
        const slots = await readControlCenterSlots(power);
        if (slots.includes(null)) throw unconfirmedControlCenter();
        if (slots.includes(true)) throw new Error('控制中心任务已注册，但登录触发未启用。请在任务计划程序中启用现有任务及其登录触发器，或移除旧任务后重试。');
      }
      // 开机/唤醒任务依赖野蛮系统电源方案，若用户删除过该方案则先重新导入 YM.pow
      if (SCHEME_DEPENDENT_TASKS.has(name)) {
        const [expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence] = power.powerScope;
        await ensureYemanScheme(async () => { power.check(); return true; },
          captureSleepPowerWrite({ powerAdmission: { expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence } }));
      }
      await power.confirm();
      beforeRegistration?.();
      const ok = await createTask(name, power.powerScope, { check: power.check, publicationRevision: power.publicationRevision });
      if (!ok) throw new Error('创建任务失败（可能需以管理员身份运行 YeManCC）');
    }
    if (!(await taskExists(name, power))) throw new Error('任务已导入但状态读取失败');
    await power.confirm();
    return true;
  } else {
    // 关闭时不能以“当前是否启用”作为前置条件，否则禁用任务和旧路径任务会残留。
    if (!(await deleteTask(name, undefined, power))) {
      throw new Error('删除任务失败（可能需以管理员身份运行 YeManCC）');
    }
    return false;
  }
}

// ── Windows 全屏启动：只在用户操作时应用 DeviceForm=46 / StartupToGamingHome=1 ──
let gamingBackupSequence = 0;
async function gamingBackupPath(extension: string, power?: TaskPower): Promise<string> {
  const directory = join(PC_DIR, 'gaming-home-backups');
  power?.check();
  if (!await fs.exists(directory)) {
    power?.check();
    if (!await fs.mkdir(directory, undefined, power ? { powerScope: power.powerScope, powerPublicationRevision: power.publicationRevision } : {}))
      throw new Error('无法创建全屏启动备份目录，停止修改。');
  }
  power?.check();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (let attempt = 0; attempt < 16; ++attempt) {
    const candidate = join(directory, stamp + '-' + (++gamingBackupSequence) + extension);
    // A prior backup, including an unreadable/future record, is never replaced.
    if (!await fs.exists(candidate)) return candidate;
  }
  throw new Error('无法分配新的全屏启动备份路径，停止修改。');
}
async function saveGamingBackup(extension: string, content: string, power?: TaskPower): Promise<void> {
  const limit = extension === '.json' ? 64 << 10 : 1 << 20;
  if (typeof content !== 'string' || !content.trim() || new TextEncoder().encode(content).byteLength > limit) {
    throw new Error('全屏启动备份内容无效或超限，停止修改。');
  }
  const backupPath = await gamingBackupPath(extension, power);
  // Request the existing create-only source check as well as an independent receipt.
  power?.check();
  await fs.writeTextFileAtomic(backupPath, content, undefined, { expectedContent: null,
    ...(power && { powerScope: power.powerScope, powerPublicationRevision: power.publicationRevision }),
  });
  power?.check();
  const saved = await fs.readTextFile(backupPath, limit, { bounded: true });
  power?.check();
  if (saved !== content) throw new Error('全屏启动备份回读不一致，原配置未获修改授权。');
}
const gamingHomeRegistry: GamingHomeRegistryPort = {
  read: (root, key, name) => registry.read(root, key, name),
  write: (root, key, name, value) => registry.write(root, key, name, value),
  // Delete only the selected VALUE when rolling back an originally absent value.
  remove: (root, key, name) => invoke<boolean>('registry.delete', { root, path: key, name }),
  saveBackup: (state) => saveGamingRegistryBackup(state),
};
async function saveGamingRegistryBackup(state: GamingHomeState, power?: TaskPower): Promise<void> {
    const before = { ...state };
    for (const value of [before.deviceForm, before.startupValue]) {
      if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 0xffffffff)) {
        throw new Error('备份原始 DWORD 未确认，停止修改。');
      }
    }
    if ((before.homeApp !== null && typeof before.homeApp !== 'string') ||
        before.startupEnabled !== (before.startupValue === 1)) {
      throw new Error('备份原始用户配置未确认，停止修改。');
    }
    await saveGamingBackup('.json', JSON.stringify({
      schema: 1, accountScope: 'HKCU of the Windows account running YMCC',
      createdAt: new Date().toISOString(), before,
    }, null, 2), power);
}
export function readGamingHomeConfiguration(): Promise<GamingHomeState> {
  return readGamingHomeState(gamingHomeRegistry);
}
export async function readGamingHomeStartup(): Promise<boolean> {
  return (await readGamingHomeConfiguration()).startupEnabled;
}
type LegacyXboxSlot = 'canonical' | 'root';
const legacyXboxSlots = ['canonical', 'root'] as const;
async function readLegacyXboxTask(slot: LegacyXboxSlot, includeXml: boolean, power?: TaskReadPower) {
  const result = await readScheduledTaskState<{exists: boolean; xml?: string} | null>('bootTask.legacyXboxRead', {slot,includeXml}, power);
  if (!result || typeof result.exists !== 'boolean') throw new Error('无法确认旧版 Xbox 开机任务状态，未删除该任务。');
  if (result.exists && includeXml && (typeof result.xml !== 'string' || !result.xml.trim()))
    throw new Error('无法备份旧版 Xbox 开机任务，未删除该任务。');
  return result;
}
async function retireLegacyGamingTask(requireOwner: (() => Promise<unknown>) | undefined, submitted: TaskPower): Promise<number> {
  const power = bindScheduledTaskPower(submitted);
  const originals = new Map<LegacyXboxSlot, string>();
  const changed = () => new Error('旧 Xbox 任务在备份后发生变化，已保留备份且未授权删除该定义。');
  for (const slot of legacyXboxSlots) {
    const original = await readLegacyXboxTask(slot, true, power);
    if (!original.exists) continue;
    await requireOwner?.();
    // COM returns Unicode text. A new backup file is UTF-8; only its XML declaration may differ.
    const backupXml = original.xml!.replace(/^(\s*<\?xml\s+[^?]*?\bencoding\s*=\s*)(["'])[^"']+\2/i, '$1$2UTF-8$2');
    await saveGamingBackup('.task.xml', backupXml, power);
    originals.set(slot, original.xml!);
  }
  // Check both slots before the first deletion, including slots first seen absent.
  for (const slot of legacyXboxSlots) {
    const latest = await readLegacyXboxTask(slot, true, power);
    if (latest.exists && latest.xml !== originals.get(slot)) throw changed();
  }
  for (const [slot,expectedXml] of originals) {
    await power.confirm();
    await requireOwner?.();
    // Native compares the original XML again immediately before dispatch.
    const removed = await readScheduledTaskState<boolean | null>('bootTask.legacyXboxDelete', {slot,expectedXml}, power);
    if (removed === false) throw changed();
    if (removed !== true) throw new Error('旧版 Xbox 开机任务清理结果未确认，已保留备份。');
  }
  for (const slot of legacyXboxSlots) {
    if ((await readLegacyXboxTask(slot, false, power)).exists) throw changed();
  }
  await power.confirm();
  return originals.size;
}
let gamingHomeWriteTail: Promise<void> = Promise.resolve();
export async function writeGamingHomeStartup(on: boolean, repairHandheld = on, selection?: GamingHomeSelection,
  requireOwner?: () => Promise<BootPreferenceContext>, original?: OriginalTaskPower): Promise<boolean> {
  // Fixed modes commit BOTH the Windows home selection and sign-in flag now.
  // An omitted selection preserves the standalone toggle's existing home app.
  const taskPower = bindScheduledTaskPower(captureTaskBatchPower(undefined, undefined, original));
  const { powerScope, publicationRevision: powerPublicationRevision } = taskPower;
  if (powerPublicationRevision === undefined) throw Error('电源状态未确认，未提交全屏启动设置');
  const scopedArgs = { powerScope, powerPublicationRevision };
  const action = gamingHomeWriteTail.then(async () => {
    taskPower.check();
    if (requireOwner) await requireOwner();
    const write = async (op: 'write' | 'delete', args: object) => {
      taskPower.check();
      const bootContext = await requireOwner?.();
      await taskPower.confirm();
      const ok = await invoke<boolean>((requireOwner ? 'bootMode.' : '') + 'gamingHome.' + op,
        { ...args, ...scopedArgs, ...(bootContext && { bootContext }) });
      taskPower.check();
      return ok;
    };
    const port: GamingHomeRegistryPort = {
      ...gamingHomeRegistry,
      checkCurrent: taskPower.check,
      read: async (root, path, name) => {
        taskPower.check();
        const value = await gamingHomeRegistry.read(root, path, name);
        taskPower.check();
        return value;
      },
      saveBackup: async state => { await requireOwner?.(); await saveGamingRegistryBackup(state, taskPower); },
      write: (root, path, name, value) => write('write', { root, path, name, value }),
      remove: (root, path, name) => write('delete', { root, path, name }),
    };
    await setGamingHomeStartup(port, on, repairHandheld, selection);
    if (requireOwner) await requireOwner();
    await retireLegacyGamingTask(requireOwner, taskPower);
    if (requireOwner) await requireOwner();
    await taskPower.confirm();
    return true;
  });
  gamingHomeWriteTail = action.then(() => {}, () => {});
  return action;
}

function taskShellAdmission(powerScope: SharedPowerWriteScope, publicationRevision?: number) {
  return { expectedPowerGeneration: powerScope[0], expectedPowerSuspendSerial: powerScope[1],
    expectedPowerNotificationSequence: powerScope[2],
    ...(publicationRevision === undefined ? {} : { expectedPowerPublicationRevision: publicationRevision }) };
}

type OriginalTaskPower = Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>;
export function captureTaskBatchPower(signal?: AbortSignal,
  retired = () => new Error('电源状态已变化，任务操作已停止，请刷新任务状态'), original?: OriginalTaskPower) {
  const origin = original ? null : getSharedPowerLifecycle();
  const powerScope = original?.wire.powerScope ?? sharedPowerWriteScope(origin), key = sharedPowerOperationKey(origin);
  const publicationRevision = original?.wire.powerPublicationRevision ?? origin?.publicationRevision;
  const check = () => {
    if (original) {
      if (signal?.aborted || !original.current()) throw retired();
      return;
    }
    const current = getSharedPowerLifecycle();
    if (signal?.aborted || !key || current?.known !== true || current.scopeReadbackPending || sharedPowerOperationKey(current) !== key) throw retired();
  };
  if (!powerScope || (!original && (origin?.known !== true || origin.scopeReadbackPending))) throw retired();
  check();
  const confirm = async () => {
    check();
    const accept = beginSharedPowerLifecycleReadback({ confirmReady: true });
    const fact = await invoke<import('./powerLifecycleState').SharedPowerLifecycleSnapshot>('power.lifecycle', {}, { timeoutMs: 3000, signal });
    accept(fact);
    check();
    if (fact?.known !== true || !isSharedPowerLifecycleAdmitted(fact) || fact.generation !== powerScope[0] ||
        fact.suspendSerial !== powerScope[1] || fact.observedNotificationSequence !== powerScope[2] ||
        fact.publicationRevision === undefined || getSharedPowerLifecycle()?.publicationRevision !== fact.publicationRevision ||
        (original && publicationRevision !== fact.publicationRevision)) throw retired();
  };
  return { powerScope, publicationRevision, check, confirm };
}
export type TaskPower = ReturnType<typeof captureTaskBatchPower>;
type TaskReadPower = Pick<TaskPower, 'powerScope' | 'publicationRevision' | 'check'>;

async function readScheduledTaskState<T>(command: 'bootTask.rtssState' | 'bootTask.systemLogonState' | 'bootTask.controlCenterPresent' |
  'bootTask.legacyXboxRead' | 'bootTask.legacyXboxDelete' | 'startup.searchState', args: object, origin?: TaskReadPower): Promise<T> {
  const power = origin ?? captureTaskBatchPower();
  const { powerScope, publicationRevision: powerPublicationRevision } = power;
  const check = () => {
    power.check();
    const state = getSharedPowerLifecycle(), live = sharedPowerWriteScope(state);
    if (powerPublicationRevision === undefined || state?.known !== true || state.scopeReadbackPending ||
        state.publicationRevision !== powerPublicationRevision || !live?.every((value, index) => value === powerScope[index]))
      throw new Error('电源状态已变化，未确认开机任务状态');
  };
  check();
  const result = await invoke<T>(command, { ...args, powerScope, powerPublicationRevision }, { timeoutMs: 3000 });
  check();
  return result;
}

export function bindScheduledTaskPower(power: TaskPower, revision = power.publicationRevision): TaskPower {
  const check = () => {
    power.check();
    if (revision === undefined || revision !== power.publicationRevision ||
        getSharedPowerLifecycle()?.publicationRevision !== revision)
      throw new Error('电源状态已变化，任务操作已停止，请刷新任务状态');
  };
  return { ...power, check, confirm: async () => { check(); await power.confirm(); check(); } };
}

export async function withFirstTaskPower(signal: AbortSignal, run: (power: TaskPower) => Promise<void>, requirePublication = false): Promise<void> {
  let stop: (() => void) | undefined;
  let cancel: (() => void) | undefined;
  try {
    const power = await new Promise<TaskPower | null>(resolve => {
      const observe = () => {
        try {
          const power = captureTaskBatchPower(signal);
          if (!requirePublication || power.publicationRevision !== undefined) resolve(power);
        } catch { /* Wait on the shared owner. */ }
      };
      if (signal.aborted) { resolve(null); return; }
      cancel = () => resolve(null);
      signal.addEventListener('abort', cancel, { once: true });
      stop = onSharedPowerLifecycle(observe, {
        observeNotificationSequence: true, observeSuspendSerial: true,
        observePublicationRevision: requirePublication, onReadyRecheck: observe,
      });
    });
    if (power) {
      // Publication-bound startup checks inside its own attempt and write queue.
      if (!requirePublication) power.check();
      await run(power);
    }
  } finally {
    stop?.();
    if (cancel) signal.removeEventListener('abort', cancel);
  }
}

// Enumerate only the owned folder, then admit each deletion separately.
export async function deleteAllYemanTasks(submitted = captureTaskBatchPower()): Promise<number> {
  const power = bindScheduledTaskPower(submitted);
  power.check();
  const generation = getSettingsGeneration();
  const taskPathPrefix = `\\${TASK_FOLDER}\\`;
  const command = `$p='${taskPathPrefix.replace(/'/g, "''")}'; ` +
    `try { $tasks=@(Get-ScheduledTask -TaskPath $p -ErrorAction Stop) } ` +
    `catch { if($_.FullyQualifiedErrorId -ne 'CmdletizationQuery_NotFound_TaskPath,Get-ScheduledTask'){ throw }; $tasks=@() }; ` +
    `$json=ConvertTo-Json -Compress -InputObject @($tasks | Where-Object {$_.TaskPath -ieq $p} | ForEach-Object {[string]$_.TaskName}); ` +
    `[regex]::Replace($json,'[^\x20-\x7e]',{param($m) '\\u{0:x4}' -f [int][char]$m.Value[0]})`;
  const r = await shell.run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command],
    10000, undefined, taskShellAdmission(power.powerScope, power.publicationRevision));
  power.check();
  if (r.exitCode !== 0) {
    throw new Error((r.stderr || r.stdout || '删除任务计划失败').trim());
  }
  let names: unknown;
  try { names = JSON.parse(r.stdout); } catch { throw new Error('未确认任务清单'); }
  if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !name.trim() ||
      /[\\/"*?\x00-\x1f]/.test(name) || name === '.' || name === '..')) throw new Error('未确认任务清单');
  const seen = new Set<string>();
  let count = 0;
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (key === BOOT_RTSS_TASK.toLowerCase() || key === 'xbox大屏游戏模式') continue; // Use the gated two-slot cleanup below.
    if (key === MEMORY_CLEANUP_BOOT_TASK.toLowerCase() || key === '节能-能源之星') continue; // Use the fixed definition gate below.
    if (key === DESKTOP_MODE_BOOT_TASK.toLowerCase()) {
      await (await import('./desktopModeStartup')).setDesktopModeStartup(false, power, generation);
      ++count;
      continue;
    }
    if (key === BOOT_CONTROL_CENTER_TASK.toLowerCase()) {
      await commitBootMirrorPreference(false, power, generation);
      ++count;
      continue;
    }
    await power.confirm();
    const result = await shell.run('schtasks', ['/Delete', '/TN', taskPathPrefix + name, '/F'], 10000,
      undefined, taskShellAdmission(power.powerScope, power.publicationRevision));
    power.check();
    if (result.exitCode !== 0) throw new Error((result.stderr || result.stdout || '删除任务计划失败').trim());
    ++count;
  }
  power.check();
  for (const name of [MEMORY_CLEANUP_BOOT_TASK, '节能-能源之星']) {
    if (!(await taskExists(name, power))) continue;
    if (!(await deleteTask(name, undefined, power))) throw new Error(`未确认登录任务删除：${name}`);
    ++count;
  }
  count += await retireLegacyGamingTask(undefined, power);
  count += await queueRtssBootTaskWrite(() => removeOwnedRtssBootTasks(power));
  // A missing task can still have an ON preference (e.g. external deletion).
  // Do not leave a queued or subsequent startup free to recreate it.
  if (!seen.has(BOOT_CONTROL_CENTER_TASK.toLowerCase())) {
    await commitBootMirrorPreference(false, power, generation);
  }
  await power.confirm();
  return count;
}

// 只有当前 TASKS 中明确保留的 XML 才允许批量恢复；旧 AC/DC TDP/锁帧 XML 不再恢复。
export async function restoreAllYemanTasks(submitted = captureTaskBatchPower()): Promise<{ imported: number; failed: string[] }> {
  const power = bindScheduledTaskPower(submitted);
  power.check();
  const generation = getSettingsGeneration();
  const entries = await fs.readDir(PC_DIR);
  const allowed = new Set(TASKS.map((t) => t.xml).filter((v): v is string => !!v));
  const xmlFiles = entries
    .filter((entry: any) => entry?.isFile && allowed.has(String(entry?.name ?? '')))
    .map((entry: any) => String(entry.name));
  let imported = 0;
  const failed: string[] = [];
  const controlCenter = TASKS.find(t => t.name === BOOT_CONTROL_CENTER_TASK);
  if (controlCenter && (!controlCenter.xml || !xmlFiles.includes(controlCenter.xml))) failed.push(controlCenter.name);
  for (const fileName of xmlFiles) {
    const def = TASKS.find((t) => t.xml === fileName);
    if (!def) continue;
    await power.confirm();
    try {
      if (def.name === 'Steamcommunity_302') {
        await (await import('./networkAccelerationStartup')).setNetworkAccelerationStartup(true, power);
        imported++;
      } else if (def.name === BOOT_CONTROL_CENTER_TASK) {
        await commitBootMirrorPreference(true, power, generation, guarded =>
          createTask(def.name, guarded.powerScope, { check: guarded.check, replaceExisting: true,
            publicationRevision: guarded.publicationRevision }));
        imported++;
      } else if (def.name === BOOT_RTSS_TASK) {
        await toggleBootRtss(true, power);
        imported++;
      } else if (def.name === DESKTOP_MODE_BOOT_TASK) {
        await (await import('./desktopModeStartup')).setDesktopModeStartup(true, power, generation);
        imported++;
      } else if (await createTask(def.name, power.powerScope, { check: power.check, replaceExisting: true,
        publicationRevision: power.publicationRevision })) imported++;
      else failed.push(def.name);
    } catch {
      power.check();
      failed.push(def.name);
    }
  }
  await power.confirm();
  return { imported, failed };
}

// 手柄/快捷键设置（后台手柄 LB+RB 呼出、双击B最小化、Start+D-pad 快捷调节）
export interface GamepadSettings {
  enabled: boolean;          // LB+RB 呼出窗口
  bDoubleMinimize: boolean;  // 双击 B 最小化到托盘
  startDoubleF7: boolean;    // 旧双击 Start → F7 兼容字段（默认预设已移除）
  tdpShortcut: boolean;      // Start + 上/下 调节 TDP ±1W
  fpsShortcut: boolean;      // Start + 左右 调节野蛮系统电源亮度 ±5，AC/DC 跟随当前供电
  killGame: boolean;         // 选择 + B 长按 0.5s → 精确关闭实际识别的游戏进程
  openKeyboard: boolean;      // 选择 + X 长按 0.5s → 打开 Windows 触摸键盘
  returnDesktop: boolean;     // 选择 + A 组合按下瞬间 → 返回桌面
  mouseToggle: boolean;       // 选择 + Y 长按 0.5s → 模拟鼠标开/关
  mouseBackend: 'ymcc' | 'joyxoff'; // 设置页选择的模拟鼠标方案
}
const DEFAULT_GAMEPAD_SETTINGS: GamepadSettings = {
  enabled: true,
  bDoubleMinimize: true,
  startDoubleF7: false,
  tdpShortcut: true,
  fpsShortcut: true,
  killGame: true,
  openKeyboard: true,
  returnDesktop: true,
  mouseToggle: true,
  mouseBackend: 'ymcc',
};
export async function summonGet(permit = captureSharedPowerPublicationPermit()): Promise<GamepadSettings> {
  const native = isNativeRuntime === true;
  const retired = () => new Error('电源状态已变化，快捷设置读取已取消');
  const current = () => !native || permit?.current() === true;
  if (!current()) throw retired();
  try {
    const r = await invoke<GamepadSettings>('summon.get', {});
    if (native) {
      if (!current()) throw retired();
      if (!r || typeof r.mouseBackend !== 'string' || typeof r.startDoubleF7 !== 'boolean' ||
          !NATIVE_DEFAULT_SHORTCUTS.every(({ defaultKey }) => typeof r[defaultKey] === 'boolean')) {
        throw new Error('原生快捷设置回执无效');
      }
      return r;
    }
    return { ...DEFAULT_GAMEPAD_SETTINGS, ...r };
  } catch (error) {
    if (native) throw current() ? error : retired();
    return { ...DEFAULT_GAMEPAD_SETTINGS };
  }
}
export async function syncSummonShortcutRules(container: { shortcutRules?: unknown },
  permit = captureSharedPowerPublicationPermit()): Promise<GamepadSettings> {
  if (!Array.isArray(container.shortcutRules)) throw new Error('已保存的快捷规则未能读取');
  const retired = () => new Error('电源状态已变化，请重新同步快捷开关');
  const current = () => permit ? permit.current() : isNativeRuntime !== true;
  if (!current()) throw retired();
  const reply = await invoke<{ ok: boolean; reason?: string; settings?: Partial<GamepadSettings> }>(
    'summon.syncShortcutRules', { expectedRules: container.shortcutRules, ...permit?.wire });
  if (!current() || reply?.reason === 'power-transition') throw retired();
  if (reply?.ok !== true) throw new Error(reply?.reason === 'rule-conflict' ? '快捷规则已变更，请重试' : '原生快捷开关未能同步');
  const settings = reply.settings;
  const effective = readControllerShortcutRules(container);
  if (!settings || !NATIVE_DEFAULT_SHORTCUTS.every(({ defaultKey }) =>
    settings[defaultKey] === effective.some(rule => rule.origin === 'native-default' && rule.defaultKey === defaultKey && rule.enabled))) {
    throw new Error('快捷开关回执不匹配');
  }
  return { ...DEFAULT_GAMEPAD_SETTINGS, ...settings };
}

export interface ShortcutRecordingState {
  active: boolean;
  reason: string;
  session?: string;
  suppression?: { requested?: boolean; pending?: boolean; applied?: boolean; failed?: boolean; keyboardCaptureAvailable?: boolean; catalogMask?: string };
}

/**
 * Arms the existing native controller reader for the foreground editor only.
 * It does not create a browser Gamepad/Raw Input loop and native rejects the
 * request when YMCC is not the active owner.
 */
export function setShortcutRecording(active: boolean, session: string, permit?: ReturnType<typeof captureSharedPowerPublicationPermit>): Promise<ShortcutRecordingState> {
  if (active && !permit?.current()) return Promise.resolve({ active: false, reason: 'power-transition' });
  return invoke<ShortcutRecordingState>('shortcut.recording.set', { active, session, ...(active ? permit?.wire : {}) }, { timeoutMs: 1500 });
}
/** Read only while the editor is recording; suppression is best-effort. */
export function getShortcutRecordingState(session: string): Promise<ShortcutRecordingState> {
  return invoke<ShortcutRecordingState>('shortcut.recording.get', { session }, { timeoutMs: 1500 });
}

// ── 掌机专用键机型库（背部/专用按键清单）──
// native oem.keys.get 由机器身份单源（familyId）+ 机型库提供；未实现/无适配时
// fail-closed 返回空清单（supported=false），编辑器显示"不支持"，不伪造数据。
export async function oemKeysGet(): Promise<OemKeysSnapshot> {
  try {
    const r = await invoke<OemKeysSnapshot>('oem.keys.get', {});
    return normalizeOemKeysSnapshot(r);
  } catch {
    return OEM_EMPTY_SNAPSHOT;
  }
}

// ── 冲突软件自动关闭：可编辑进程名列表 + 总开关 ──
export interface AutoCloseConfig {
  enabled: boolean;
  procs: string[];
}
export async function autocloseGet(): Promise<AutoCloseConfig> {
  try {
    const r = await invoke<{ enabled: boolean; procs: string[] }>('autoclose.get', {});
    return { enabled: !!r.enabled, procs: Array.isArray(r.procs) ? r.procs : [] };
  } catch {
    return { enabled: false, procs: [] };
  }
}
export async function autocloseSet(cfg: AutoCloseConfig): Promise<AutoCloseConfig> {
  const expired = () => new Error('电源状态已变化，请重新确认自动关闭设置');
  const permit = captureSharedPowerPublicationPermit();
  if (!permit?.current()) throw expired();
  const r = await invoke<{ enabled: boolean; procs: string[] }>('autoclose.set', {
    enabled: cfg.enabled,
    procs: cfg.procs,
    ...permit.wire,
  });
  if (!permit.current()) throw expired();
  return { enabled: !!r.enabled, procs: Array.isArray(r.procs) ? r.procs : [] };
}

// ── 微星可选前端屏蔽：请求、后台执行和物理/Steam 验收是不同事实 ──
export interface MsiControllerShieldState {
  ok: boolean;
  supported: boolean;
  family?: string;
  deviceClass?: string;
  enabled: boolean;
  effective?: boolean;
  applied?: boolean;
  pending?: boolean;
  lastOutcome?: string;
  lastOutcomeKnown?: boolean;
  lastOutcomeOk?: boolean;
  requestedEpoch?: number;
  completedEpoch?: number;
  shortcutOwnerActive?: boolean;
  isolationOwnerActive?: boolean;
  mode?: 'msi-controller-only' | string;
  reason?: string;
  targetTasks?: string[];
  targetServices?: string[];
  targetProcesses?: string[];
  protectedServices?: string[];
  protectedPaths?: string[];
  servicePolicy?: 'preserve-unverified-dependencies';
  controllerOnlyServiceIdentified?: false;
  // Cached observations from the last execution, not live queries by get.
  protectedServiceObservation?: Record<string, unknown>;
  serviceInventory?: Record<string, unknown>;
  physicalControllerVerified?: boolean;
}

// Both IPC operations carry the same coherent runtime snapshot. Never infer
// applied from enabled/effective/ok, nor invent service evidence when absent.
function normalizeMsiControllerShieldState(raw: Partial<MsiControllerShieldState> | null | undefined): MsiControllerShieldState {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const names = (value: unknown): string[] => Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : [];
  const observation = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  return {
    ok: r.ok === true,
    supported: r.supported === true,
    family: r.family,
    deviceClass: r.deviceClass,
    enabled: r.enabled === true,
    effective: r.effective === true,
    applied: r.applied === true,
    pending: r.pending === true,
    lastOutcome: r.lastOutcome,
    lastOutcomeKnown: typeof r.lastOutcomeKnown === 'boolean' ? r.lastOutcomeKnown : undefined,
    lastOutcomeOk: typeof r.lastOutcomeOk === 'boolean' ? r.lastOutcomeOk : undefined,
    requestedEpoch: r.requestedEpoch,
    completedEpoch: r.completedEpoch,
    shortcutOwnerActive: typeof r.shortcutOwnerActive === 'boolean' ? r.shortcutOwnerActive : undefined,
    isolationOwnerActive: typeof r.isolationOwnerActive === 'boolean' ? r.isolationOwnerActive : undefined,
    mode: r.mode,
    reason: r.reason || (r.ok === true ? undefined : 'unconfirmed-msi-shield-response'),
    targetTasks: names(r.targetTasks),
    targetServices: names(r.targetServices),
    targetProcesses: names(r.targetProcesses),
    protectedServices: names(r.protectedServices),
    protectedPaths: names(r.protectedPaths),
    servicePolicy: r.servicePolicy === 'preserve-unverified-dependencies' ? r.servicePolicy : undefined,
    controllerOnlyServiceIdentified: r.controllerOnlyServiceIdentified === false ? false : undefined,
    protectedServiceObservation: observation(r.protectedServiceObservation),
    serviceInventory: observation(r.serviceInventory),
    physicalControllerVerified: r.physicalControllerVerified === true,
  };
}
export async function msiControllerShieldGet(expectedPublication?: number): Promise<MsiControllerShieldState> {
  try {
    const power = bindScheduledTaskPower(captureTaskBatchPower(), expectedPublication);
    power.check();
    const result = await invoke<Partial<MsiControllerShieldState>>('msiControllerShield.get',
      { powerScope: power.powerScope, powerPublicationRevision: power.publicationRevision });
    power.check();
    return normalizeMsiControllerShieldState(result);
  } catch (error) {
    return normalizeMsiControllerShieldState({ ok: false, supported: false, enabled: false, reason: error instanceof Error ? error.message : String(error) });
  }
}
export async function msiControllerShieldSet(enabled: boolean, expectedPublication?: number): Promise<MsiControllerShieldState> {
  const power = bindScheduledTaskPower(captureTaskBatchPower(undefined,
    () => new Error('电源状态已变化，未确认微星手柄屏蔽设置')), expectedPublication);
  power.check();
  const receipt = await invoke<Partial<MsiControllerShieldState>>('msiControllerShield.set',
    { enabled, powerScope: power.powerScope, powerPublicationRevision: power.publicationRevision }, { timeoutMs: 5000 });
  power.check();
  if (receipt?.ok === true) await power.confirm();
  // Never turn an absent rollback/readback value into a confirmed OFF.
  if ((receipt?.ok === true && typeof receipt.supported !== 'boolean') ||
      ((receipt?.ok === true || receipt?.supported === true) && typeof receipt.enabled !== 'boolean')) {
    throw new Error('微星屏蔽设置回执无效');
  }
  return normalizeMsiControllerShieldState(receipt);
}

// ── 更新加速器（steamcommunity_302 等）：手动按钮 + 文件/运行状态 ──
export interface UpdateAccelState {
  exists: boolean;
  running: boolean;
  known?: boolean;
}
export async function updateAccelGet(signal?: AbortSignal): Promise<UpdateAccelState> {
  const unknown = { exists: false, running: false, known: false };
  const origin = getSharedPowerLifecycle();
  const powerScope = sharedPowerWriteScope(origin), key = sharedPowerOperationKey(origin);
  const powerPublicationRevision = origin?.publicationRevision;
  const current = () => {
    const shared = getSharedPowerLifecycle();
    return !signal?.aborted && shared?.known === true && !shared.scopeReadbackPending &&
      sharedPowerOperationKey(shared) === key && shared.publicationRevision === powerPublicationRevision;
  };
  if (!powerScope || !key || powerPublicationRevision === undefined || !current()) return unknown;
  try {
    const r = await invoke<Partial<UpdateAccelState>>('updateAccel.get', { powerScope, powerPublicationRevision }, { signal, timeoutMs: 5000 });
    if (!current() || r.known !== true || typeof r.exists !== 'boolean' || typeof r.running !== 'boolean') return unknown;
    return { exists: r.exists, running: r.running, known: true };
  } catch {
    return unknown;
  }
}
export async function updateAccelToggle(): Promise<UpdateAccelState & { ok: boolean }> {
  const unknown = { exists: false, running: false, known: false, ok: false };
  const origin = getSharedPowerLifecycle();
  const powerScope = sharedPowerWriteScope(origin), key = sharedPowerOperationKey(origin);
  const powerPublicationRevision = origin?.publicationRevision;
  const current = () => {
    const shared = getSharedPowerLifecycle();
    return shared?.known === true && !shared.scopeReadbackPending && sharedPowerOperationKey(shared) === key &&
      shared.publicationRevision === powerPublicationRevision;
  };
  if (!powerScope || !key || powerPublicationRevision === undefined || !current()) return unknown;
  const r = await invoke<Partial<UpdateAccelState & { ok: boolean }>>('updateAccel.set', { powerScope, powerPublicationRevision }, { timeoutMs: 15000 });
  if (!current()) return unknown;
  if (r.ok) {
    const accept = beginSharedPowerLifecycleReadback({ confirmReady: true });
    const fact = await invoke<import('./powerLifecycleState').SharedPowerLifecycleSnapshot>('power.lifecycle', {}, { timeoutMs: 3000 }).catch(() => null);
    accept(fact);
    if (!current() || fact?.known !== true || !isSharedPowerLifecycleAdmitted(fact) ||
        fact.generation !== powerScope[0] || fact.suspendSerial !== powerScope[1] ||
        fact.observedNotificationSequence !== powerScope[2] || fact.publicationRevision !== powerPublicationRevision) return unknown;
  }
  return {
    exists: !!r.exists,
    running: !!r.running,
    known: r.known !== false && typeof r.running === 'boolean',
    ok: !!r.ok,
  };
}

// ── 自动更新（native 更新器：app.checkUpdate / app.downloadUpdate / app.installUpdate）──
export interface UpdateInfo {
  version: string;
  notes?: string;
  sha256: string;
  publishedAt?: string;
}
export type StrictVersion = [number, number, number];
const STRICT_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const STRICT_SHA256_RE = /^[0-9a-fA-F]{64}$/;
const MAX_VERSION_PART = 0x7fffffff;

export function parseStrictVersion(value: string): StrictVersion {
  if (typeof value !== 'string') throw new Error('版本号必须是字符串');
  const match = STRICT_VERSION_RE.exec(value);
  if (!match) throw new Error(`版本号格式无效：${value || '(空)'}`);
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part) || part > MAX_VERSION_PART)) {
    throw new Error(`版本号数值超出范围：${value}`);
  }
  return parts as StrictVersion;
}

export function isValidSha256(value: unknown): value is string {
  return typeof value === 'string' && STRICT_SHA256_RE.test(value);
}

export function validateUpdateManifest(value: unknown): UpdateInfo {
  if (!value || typeof value !== 'object') throw new Error('更新清单格式无效');
  const manifest = value as Record<string, unknown>;
  if (typeof manifest.version !== 'string') throw new Error('更新清单缺少版本号');
  parseStrictVersion(manifest.version);
  if (!isValidSha256(manifest.sha256)) throw new Error('更新清单缺少有效的 SHA-256');
  return {
    version: manifest.version,
    sha256: manifest.sha256.toUpperCase(),
    notes: typeof manifest.notes === 'string' ? manifest.notes : undefined,
    publishedAt: typeof manifest.publishedAt === 'string' ? manifest.publishedAt : undefined,
  };
}
// version.json 拉取地址（raw 分支，避免 GitHub API 限流）；版本号一致时由前端比较
export const UPDATE_MANIFEST_URL =
  'https://raw.githubusercontent.com/DaVeZhouMK/YeManCC/main/version.json';
// 下载地址由版本号拼出：releases/download/v<version>/YeManCC.zip
// （2026-09-23 裁定：唯一产物 = 完整包，它同时是更新包）
export function updatePackageUrl(version: string): string {
  parseStrictVersion(version);
  return `https://github.com/DaVeZhouMK/YeManCC/releases/download/v${version}/YeManCC.zip`;
}
export async function appVersion(): Promise<string> {
  return invoke<string>('app.version');
}
export async function checkUpdate(url: string, background: boolean, signal: AbortSignal | undefined,
  power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }): Promise<UpdateInfo> {
  const manifest = await invoke<unknown>('app.checkUpdate', { url, background, ...power }, { timeoutMs: 45000, signal });
  return validateUpdateManifest(manifest);
}
export async function downloadUpdate(url: string, sha256: string, operationId: string, version: string, options: { background?: boolean; cacheOnly?: boolean; signal?: AbortSignal; powerScope: SharedPowerWriteScope; powerPublicationRevision: number }): Promise<string> {
  parseStrictVersion(version);
  if (!isValidSha256(sha256)) throw new Error('更新包 SHA-256 无效');
  const { signal, ...downloadOptions } = options;
  return invoke<string>(
    'app.downloadUpdate',
    { url, sha256, operationId, version, ...downloadOptions },
    // The native downloader has no total wall-clock deadline.  It uses a
    // per-I/O idle timeout and preserves the partial file for Range resume;
    // a bridge timeout here would still abort a legitimate 20-30 minute
    // weak-network download.
    { timeoutMs: 0, signal },
  );
}
export async function installUpdate(operationId: string, version: string, sha256: string, power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number }): Promise<boolean> {
  parseStrictVersion(version);
  if (!isValidSha256(sha256)) throw new Error('更新包 SHA-256 无效');
  return invoke<boolean>('app.installUpdate', { operationId, version, sha256, ...power }, { timeoutMs: 150000 });
}
export interface UpdateProgressState {
  repairAuthorized?: boolean;
  restoredFromOperationId?: string;
  installerActive?: boolean;
  downloadActive?: boolean;
  activeDownloadOperation?: string;
  background?: boolean;
  backgroundPaused?: boolean;
  operationId?: string;
  phase?: string;
  version?: string;
  attempt?: number;
  nextAttempt?: number;
  retryInSeconds?: number;
  remainingRetrySeconds?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  speedBps?: number;
  etaSeconds?: number;
  resumedBytes?: number;
  stage?: 'download' | 'install';
  sha256?: string;
  lastError?: string;
  message?: string;
  error?: string;
  updatedAt?: number;
}
export async function updateState(
  power: { powerScope: SharedPowerWriteScope; powerPublicationRevision: number },
  signal?: AbortSignal,
  downloadOperationId?: string,
): Promise<UpdateProgressState> {
  return invoke<UpdateProgressState>('app.updateState', {
    ...power,
    ...(downloadOperationId ? { downloadOperationId } : {}),
  }, { timeoutMs: 5000, signal });
}
// 语义化版本比较：a<b 返回 -1，a==b 返回 0，a>b 返回 1
export function compareVersions(a: string, b: string): number {
  const pa = parseStrictVersion(a);
  const pb = parseStrictVersion(b);
  for (let i = 0; i < pa.length; i++) {
    const x = pa[i];
    const y = pb[i];
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

// ── 当前 CPU 身份优先；旧安装标记仅作旧壳无法读身份时的兼容 ──
export type Vendor = 'amd' | 'intel' | 'unknown';
function cpuVendorIdentity(value: unknown): Vendor {
  if (typeof value !== 'string') return 'unknown';
  const identity = value.replace(/\0+$/, '').toUpperCase();
  return identity === 'AUTHENTICAMD' ? 'amd' : identity === 'GENUINEINTEL' ? 'intel' : 'unknown';
}
export async function detectVendor(): Promise<Vendor> {
  try {
    const v = await registry.read(
      'HKLM',
      'HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0',
      'VendorIdentifier'
    );
    const vendor = cpuVendorIdentity(v);
    if (vendor !== 'unknown') return vendor;
    if (v !== null && v !== undefined && v !== '') return 'unknown';
  } catch {
    /* 忽略 */
  }
  const [amd, intel] = await Promise.all([
    fs.exists(join(PC_DIR, 'AMD.txt')), fs.exists(join(PC_DIR, 'intel.txt')),
  ]);
  // A copied installation can contain both markers. It has no authoritative
  // vendor; do not silently choose AMD because its file happened to be first.
  return amd !== intel ? amd ? 'amd' : 'intel' : 'unknown';
}

// ── PawnIO 驱动自检 ──
export interface PawnioStatus {
  exePresent: boolean;
  driverPresent: boolean;
}
export async function checkPawnio(): Promise<PawnioStatus> {
  const exe = join(PC_DIR, 'pawnio', 'YeManTdpCtl.exe');
  const exePresent = await fs.exists(exe);
  let driverPresent = false;
  try {
    const r = await shell.run('sc', ['query', 'pawnio']);
    driverPresent = r.exitCode === 0 && /RUNNING|STOPPED/.test(r.stdout);
  } catch {
    driverPresent = false;
  }
  return { exePresent, driverPresent };
}

// ── native 直读系统信息（sys.info IPC：全部 Win32/注册表 API，毫秒级）──
// 取代旧版为拿 CPU 名/物理核数/内存/AC-DC/目录而各自冷启动一个
// powershell -NoProfile（每次 600~1900ms）的路径。
// 兜底策略：native 命令不存在（旧 exe）或失败 → 回退旧 PowerShell 路径，保证兼容。
interface NativeSysInfo {
  cpuName: string;
  physicalCores: number;
  logicalProcs: number;
  totalMemoryBytes: number;
  acLine: number; // 0=DC 1=AC 255=未知
  powerMode: 'ac' | 'dc' | null;
  hasBattery?: boolean;
  batteryKnown?: boolean;
  commonStartup: string;
  userProfile: string;
}
async function nativeSysInfo(): Promise<NativeSysInfo | null> {
  try {
    const r = await invoke<NativeSysInfo>('sys.info', {});
    return r && typeof r === 'object' ? r : null;
  } catch {
    return null; // 旧 exe 无此命令 → 调用方走 PowerShell 兜底
  }
}
// Hardware class only selects fresh defaults. Never overwrite a saved bank.
export async function detectPerformanceTemplate(): Promise<'portable' | 'desktop'> {
  if (powerSourceBatteryPresent.value === null) await refreshPowerSourceSnapshot();
  // Unknown handheld telemetry stays portable. Only explicit absence chooses
  // desktop defaults; no extra sys.info query or permanent unknown cache.
  return powerSourceBatteryPresent.value === false ? 'desktop' : 'portable';
}
// proc.running：原生唯一进程列表（支持 "RTSS*" 前缀通配），失败或缺字段返回 null
async function nativeProcRunning(names: string[], maxAgeMs?: 250): Promise<Record<string, boolean> | null> {
  try {
    const r = await invoke<Record<string, boolean>>('proc.running', { names, ...(maxAgeMs === 250 ? { maxAgeMs } : {}) });
    if (!r || typeof r !== 'object' || Array.isArray(r) || names.some(name => typeof r[name] !== 'boolean')) return null;
    return r;
  } catch {
    return null;
  }
}

// AC/DC is a passive read of the unique native/frontend owner. The fresh
// argument is retained for callers, but never spawns a second query/WMI route.
export async function detectPowerMode(): Promise<'ac' | 'dc'> {
  return await readPowerSourceMode() ?? 'ac';
}
export async function detectPowerModeReliable(_fresh = false): Promise<'ac' | 'dc' | null> {
  return readPowerSourceMode();
}
export async function detectPowerModeStable(): Promise<'ac' | 'dc'> {
  // Startup/wake reconciliation belongs to native. Do not run consumer-local
  // repeated sleeps/probes; every caller receives the same committed receipt.
  return await readPowerSourceMode() ?? 'ac';
}


export interface CoreArchitectureInfo {
  detected: boolean;
  heterogeneous: boolean;
  efficiencyClasses: number[];
  source: 'cpu-set' | 'processor-relationship' | 'none' | string;
  logical: number;
  physical: number;
}

// Read-only architecture probe. Do not infer hybrid CPUs from model names,
// SMT counts, CCD counts, or core counts; those are ambiguous on AMD and
// multi-socket machines. Unsupported/unknown results stay hidden upstream.
export async function detectCoreArchitecture(signal?: AbortSignal): Promise<CoreArchitectureInfo | null> {
  try {
    const permit = captureSharedPowerPublicationPermit();
    if (!permit || signal?.aborted) return null;
    const result = await invoke<any>('cpu.architecture', permit.wire, { signal });
    if (!permit.current() || signal?.aborted || !result || typeof result !== 'object') return null;
    const classes = Array.isArray(result.efficiencyClasses)
      ? result.efficiencyClasses.map(Number).filter(Number.isFinite)
      : [];
    return {
      detected: result.detected === true,
      heterogeneous: result.heterogeneous === true && classes.length >= 2,
      efficiencyClasses: classes,
      source: typeof result.source === 'string' ? result.source : 'none',
      logical: Math.max(0, Number(result.logical) || 0),
      physical: Math.max(0, Number(result.physical) || 0),
    };
  } catch {
    return null;
  }
}

// ── TDP 下发（程序记录 + 安全命名管道 daemon / fallback 直连） ──
// TDP 写入共用惰性常驻 daemon。Native 固定可信 EXE 并关联管道请求；
// 只有提交前 daemon 不可用才走一次性 CLI，已提交的失败或未知结果不重放。
export interface SetTdpOpts {
  power?: { scope: SharedPowerWriteScope; publication: number };
  /** Optional cached controller envelope, checked against the resolved command. */
  minWatts?: number;
  maxWatts?: number;
  /** Current saved bank's scalar ceiling; memory-only, rechecked at dispatch. */
  currentMaxWatts?: () => number | null;
  source?: TdpRequestSource; // diagnostic provenance only; never a control selector
  retryMsi?: boolean; // explicit manual retry after a terminal OEM partial/unknown result
  isCurrent?: () => boolean; // existing controller lease, memory only; never an AC/DC probe
  onAccepted?: (watts: number) => void; // operation-local accepted setting; never physical CPU power
  onRaplRejection?: (reason: string) => void; // operation-local, proven pre-write refusal only
  apply?: boolean;   // 是否实时下发硬件（调 YeManTdpCtl）
  vendor?: Vendor;
  save?: boolean;    // 是否记录程序配置；默认 true。false=只下发不记忆（自动临时值）
}
// CPU-first descriptor; OEM transport selection is independent of CPU/brand recognition.
export interface TdpExecutionCapability {
  provider: 'default' | 'msi-g3e-wmi';
  cpuVendorIdentity?: string;
  capabilityCatalog?: { libraryId: string; version: string; policySha256: string; modelId: string; modelRegistered: boolean; sourceLimitsApplied: boolean; hardwareAcceptance: false };
  cpuFamily?: 'intel-arc-g3-extreme' | 'other-or-unverified';
  selected: boolean;
  ready: boolean;
  minPL1: number;
  maxPL1: number;
  machineMaximumKnown?: boolean;
  rangeSource?: string;
  error?: string;
  generation?: number;
  deadlineTick?: number;
}
let tdpExecutionCapability: TdpExecutionCapability | null = null;
let tdpExecutionCapabilityPending: Promise<TdpExecutionCapability> | null = null;
let tdpExecutionCapabilityEpoch = 0;
let tdpExecutionCapabilityError: Error | null = null;
let tdpRecoveryStop: (() => void) | null = null;
let tdpRecoveryCapabilityRead: { controller: AbortController; task: Promise<TdpExecutionCapability> } | null = null;
function retireTdpRecoveryCapabilityRead(): void {
  const read = tdpRecoveryCapabilityRead; tdpRecoveryCapabilityRead = null;
  read?.controller.abort();
}
async function refreshTdpRecoveryCapability(): Promise<TdpExecutionCapability> {
  if (tdpRecoveryCapabilityRead) return tdpRecoveryCapabilityRead.task;
  const controller = new AbortController();
  const read = tdpRecoveryCapabilityRead = { controller, task: getTdpExecutionCapability(true, controller.signal) };
  try { return await read.task; }
  finally { if (tdpRecoveryCapabilityRead === read) tdpRecoveryCapabilityRead = null; }
}
function stopTdpRecovery(): void {
  const stop = tdpRecoveryStop; tdpRecoveryStop = null; stop?.();
}
function queueTdpRecovery(): void {
  if (tdpRecoveryStop) return;
  const session = tdpDaemonEpoch;
  // Reuse the one shared scheduler. Healthy sessions have no recovery task;
  // failures get one 30s read/reconcile, never a floating-path power probe.
  tdpRecoveryStop = registerScheduledTask('tdp-session-recovery', 30000, async () => {
    if (session !== tdpDaemonEpoch) { stopTdpRecovery(); return; }
    await reconcileTdpPowerSession().catch(() => false);
  }, { pauseWhenHidden: false });
}
export async function getTdpExecutionCapability(refresh = false, signal?: AbortSignal): Promise<TdpExecutionCapability> {
  if (!refresh && tdpExecutionCapabilityError) throw tdpExecutionCapabilityError;
  if (!refresh && tdpExecutionCapability) return tdpExecutionCapability;
  if (!refresh && tdpExecutionCapabilityPending) return tdpExecutionCapabilityPending;
  const epoch = ++tdpExecutionCapabilityEpoch;
  const generation = getSettingsGeneration();
  const pending = (async () => {
    const value = await invoke<TdpExecutionCapability>('tdp.capability', {}, { timeoutMs: 3000, signal });
    if (!value || !['default', 'msi-g3e-wmi'].includes(value.provider) ||
        (value.cpuVendorIdentity !== undefined && cpuVendorIdentity(value.cpuVendorIdentity) === 'unknown') ||
        typeof value.selected !== 'boolean' || typeof value.ready !== 'boolean' ||
        !Number.isFinite(value.minPL1) || !Number.isFinite(value.maxPL1) ||
        value.minPL1 < 2 || value.maxPL1 > 200 || value.minPL1 > value.maxPL1 ||
        value.selected !== (value.provider === 'msi-g3e-wmi') ||
        (value.selected && value.ready && (!Number.isSafeInteger(value.generation) || value.generation! < 1 ||
          !Number.isSafeInteger(value.deadlineTick) || value.deadlineTick! < 1))) {
      throw new Error('TDP 执行能力返回无效，请确认前端与原生版本一致；不自动换通道');
    }
    assertSettingsGeneration(generation);
    if (signal?.aborted || epoch !== tdpExecutionCapabilityEpoch) throw new Error("TDP 能力请求已过期，请重试");
    if (BUG_REPORTING_AVAILABLE) observeTdpCapability(value);
    tdpExecutionCapability = value;
    tdpExecutionCapabilityError = null;
    if (!value.ready) queueTdpRecovery();
    return value;
  })();
  tdpExecutionCapabilityPending = pending;
  try { return await pending; }
  catch (error) {
    if (!signal?.aborted && epoch === tdpExecutionCapabilityEpoch) {
      tdpExecutionCapabilityError = error instanceof Error ? error : new Error(String(error));
      queueTdpRecovery();
    }
    throw error;
  }
  finally { if (tdpExecutionCapabilityPending === pending) tdpExecutionCapabilityPending = null; }
}
export function getTdpHardwareMinimum(): number {
  return tdpExecutionCapability?.minPL1 ?? TDP_MIN;
}
export function getTdpHardwareMaximum(): number {
  return tdpExecutionCapability?.maxPL1 ?? TDP_MAX;
}
export interface TdpTargetResolution {
  intentW: number;
  effectiveW: number;
  rangeLimited: boolean;
  minPL1: number;
  maxPL1: number;
}
// One plan for scheduler, float, boot/wake, hotkeys and editors. This does not
// mutate saved intent or authorize a transport; real writes require a fresh
// admitted descriptor and retain the native strict OEM range/readback gate.
export function resolveTdpTarget(watts: number, capability: TdpExecutionCapability | null = tdpExecutionCapability): TdpTargetResolution {
  if (!Number.isFinite(watts)) throw new Error('TDP 目标必须是有效数字');
  if (capability && !capability.ready) throw new Error(capability.error || 'TDP 执行能力尚未就绪');
  const restricted = capability?.selected; // packet validation is a transport rule, never a CPU watt ceiling
  if (restricted && (!Number.isInteger(watts) || watts < TDP_MIN || watts > TDP_MAX)) {
    throw new Error('TDP 配置必须是 2–200W 内的整数；不能用非法输入绕过机型范围');
  }
  const intentW = clampTdp(watts);
  const minPL1 = capability?.minPL1 ?? TDP_MIN;
  const maxPL1 = capability?.maxPL1 ?? TDP_MAX;
  const effectiveW = Math.max(minPL1, Math.min(maxPL1, intentW));
  return { intentW, effectiveW, rangeLimited: effectiveW !== intentW, minPL1, maxPL1 };
}
export function getTdpAdjustmentBase(watts: number, capability: TdpExecutionCapability | null = tdpExecutionCapability): number {
  const current = tdpRuntimeStore.get();
  return current.status === 'applied' && current.watts !== null ? current.watts : resolveTdpTarget(watts, capability).effectiveW;
}
export function formatTdpTarget(watts: number, capability: TdpExecutionCapability | null = tdpExecutionCapability): string {
  if (!capability?.ready) return `${watts}W（执行范围待确认）`;
  const target = resolveTdpTarget(watts, capability);
  // Preserve existing frontend labels. Unknown/awaiting-confirmation is an
  // internal receipt state only, never an added UI status or popup.
  return target.rangeLimited ? `${target.intentW}W → ${target.effectiveW}W（通道限幅）` : `${target.effectiveW}W`;
}

const TDPCTL_EXE = (): string => join(PC_DIR, 'pawnio', 'YeManTdpCtl.exe');
// Lazy session ownership: a blocked named-pipe server consumes no polling CPU.
// Do not probe files or ping again before every already-owned write.
let tdpDaemonUp = false;
let tdpDaemonStart: { powerEpoch: number; task: Promise<boolean> } | null = null;
let tdpDaemonStop: Promise<void> | null = null;
let tdpDaemonEpoch = 0;

async function tdpDaemonAlive(): Promise<boolean> {
  try {
    const r = await tdpDaemon.request('ping', {}, 500);
    return r.ok && r.rc === 0;
  } catch {
    return false;
  }
}

// 确保 daemon 常驻：安全管道 ping 成功则复用；否则由 native 固定可信路径拉起并等待最多 2s。
// 拉起失败返回 false → 调用方走一次性 CLI 直连。
export async function ensureTdpDaemon(observation?: TdpObservationContext, origin?: NonNullable<ReturnType<typeof getSharedPowerLifecycle>>): Promise<boolean> {
  const epoch = tdpDaemonEpoch, powerEpoch = tdpLifecycleEpoch;
  const submitted = origin ?? getSharedPowerLifecycle();
  let power = tdpPublication(submitted);
  const current = () => epoch === tdpDaemonEpoch && powerEpoch === tdpLifecycleEpoch &&
    (!power || tdpPublicationCurrent(power));
  // A new owner waits for the prior quit receipt before reusing/starting a helper.
  if (tdpDaemonStop) await tdpDaemonStop;
  if (!current()) return false;
  const capability = await getTdpExecutionCapability();
  if (!current()) return false;
  if (capability.selected) {
    if (!capability.ready) throw new Error(capability.error || 'MSI TDP 身份/CPU 验证失败');
    return true; // Native OEM path: do not start/install a PawnIO daemon.
  }
  if (tdpDaemonUp && tdpDaemonNeedsResume) throw new Error('TDP 会话等待当前电源代次恢复');
  if (tdpDaemonUp) return true;
  const state = submitted ?? await readTdpLifecycle();
  if (!current() || !state || !isSharedPowerLifecycleAdmitted(state) || tdpPowerReceiptIsOld(state)) return false;
  power = tdpPublication(state);
  if (!power || !current()) return false;
  const { scope, publication } = power;
  while (tdpDaemonStart) {
    const pending = tdpDaemonStart;
    if (pending.powerEpoch === powerEpoch) {
      const ready = await pending.task;
      return current() && ready;
    }
    // A dispatched start still owns process creation and must settle before reuse.
    await pending.task.catch(() => false);
    if (!current()) return false;
  }
  if (tdpDaemonUp && !tdpDaemonNeedsResume) return true;
  const start = (async () => {
    if (await tdpDaemonAlive()) {
      if (!current()) return false;
      tdpDaemonUp = true;
      return true;
    }
    if (!current()) return false;
    try {
      const result = await tdpDaemon.start(scope, publication, observation);
      if (!result?.ok) return false;
    } catch (error) {
      if (/\(submitted=false\)/.test(tdpErrorText(error))) throw new TdpRequestSupersededError();
      return false;
    }
    for (let i = 0; i < 20; i++) {
      if (!current()) return false;
      await new Promise((r) => setTimeout(r, 100));
      if (!current()) return false;
      if (await tdpDaemonAlive()) {
        if (!current()) return false;
        tdpDaemonUp = true;
        return true;
      }
    }
    return false;
  })();
  const pending = tdpDaemonStart = { powerEpoch, task: start };
  try {
    return await start;
  } finally {
    if (tdpDaemonStart === pending) tdpDaemonStart = null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

// These are fixed properties of the current Intel single-target helper protocol
// (PL2 = PL1 + 1) and RAPL field, not device policy or a substitute for encoding
// in the helper. Unrecognized receipts deliberately follow the old failure path.
function raplRejectionMaximum(value: unknown, route: 'cli' | 'daemon', watts: number, requestId?: string): number | null {
  const r = record(value);
  if (!r || r.schemaVersion !== 1 || r.route !== route || r.rc !== 6 || r.stage !== 'unrepresentable' ||
      r.verificationScope !== 'MSR_0x610_target_fields_only' || r.dryRun !== false || r.physicalPowerVerified !== false ||
      r.hardwareCommandReturned !== false || r.readbackMatched !== 'not-observed' || r.intendedRaw !== 'not-observed' ||
      r.afterRaw !== 'not-observed' || r.transportReportedOk !== undefined || r.runtimeMsrAccessible !== true ||
      r.beforeLock !== false || typeof r.beforeRaw !== 'string' || !/^0x[0-7][\da-f]{15}$/i.test(r.beforeRaw) ||
      !Number.isInteger(watts) || watts < 2 || watts > 200 || r.requestedPL1W !== watts || r.targetPL1W !== watts ||
      r.requestedPL2W !== watts + 1 || r.targetPL2W !== watts + 1 ||
      typeof r.helperPid !== 'number' || !Number.isSafeInteger(r.helperPid) || r.helperPid <= 0 ||
      typeof r.requestId !== 'string') return null;
  if (route === 'daemon' ? r.requestId !== requestId :
      !/^cli:[1-9]\d*:\d+$/.test(r.requestId) || !r.requestId.startsWith(`cli:${r.helperPid}:`)) return null;
  const exponent = r.unitExponent;
  if (typeof exponent !== 'number' || !Number.isInteger(exponent) || exponent < 0 || exponent > 15 ||
      r.unitW !== 2 ** -exponent || typeof r.unitRaw !== 'string' || !/^0x[\da-f]{16}$/i.test(r.unitRaw) ||
      Number.parseInt(r.unitRaw.slice(-1), 16) !== exponent) return null;
  const maximum = Math.floor(0x7fff / 2 ** exponent) - 1;
  return watts > maximum ? maximum : null;
}

function daemonRaplRejectionMaximum(response: Awaited<ReturnType<typeof tdpDaemon.request>>, watts: number): number | null {
  // Native has already checked version and requestId against this pipe call.
  if (response.version !== 1 || typeof response.requestId !== 'string' || !response.requestId || response.requestId.length > 80 ||
      response.ok !== false || response.rc !== 6 || response.error !== 'hardware_operation_failed' ||
      response.result?.vendor !== 'intel' || response.result.watts !== watts) return null;
  return raplRejectionMaximum(response.result.msrObservation, 'daemon', watts, response.requestId);
}

function cliRaplRejectionMaximum(exitCode: number, stdout: unknown, watts: number): number | null {
  // stdout is from the completed, explicitly Intel, leased helper invocation.
  // Never read an old log or infer proof from rc/stderr/free-form text alone.
  if (exitCode !== 6 || typeof stdout !== 'string') return null;
  const lines = stdout.split(/\r?\n/).filter(line => line.includes('YMCC_TDP_OBSERVATION'));
  if (lines.length !== 1 || lines[0].length > 4096) return null;
  const match = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} YMCC_TDP_OBSERVATION (\{.*\})$/.exec(lines[0]);
  if (!match) return null;
  try { return raplRejectionMaximum(JSON.parse(match[1]), 'cli', watts); }
  catch { return null; }
}

async function tdpDaemonSet(watts: number, powerScope: SharedPowerWriteScope, powerPublicationRevision: number, vendorIdentity: unknown, observation?: TdpObservationContext): Promise<Record<string, unknown> | null> {
  const verify = !!observation && observation.source !== 'autofloat';
  const r = await tdpDaemon.request('set', { watts: Math.round(watts), ...(verify ? { verifyTdp: true } : {}) }, 5000, observation, { powerScope, powerPublicationRevision });
  if (!r.ok || r.rc !== 0) {
    const maximum = cpuVendorIdentity(vendorIdentity) === 'amd' ? null : daemonRaplRejectionMaximum(r, watts);
    if (maximum !== null) throw new TdpRaplUnrepresentableError(watts, maximum);
    throw new Error(r.error || `TDP daemon rc=${r.rc}`);
  }
  const receipt = r.result?.amdObservation;
  return receipt && typeof receipt === 'object' && !Array.isArray(receipt) ? receipt as Record<string, unknown> : null;
}

let tdpLifecycleSnapshot: PowerLifecycleState | null = null;
let tdpLifecycleRead: { controller: AbortController; task: Promise<PowerLifecycleState | null> } | null = null;
let tdpLifecycleEpoch = 0;
let tdpBlockedPhase: string | null = null;
let tdpDaemonNeedsResume = false;
let tdpResumePending: {
  epoch: number;
  session: number;
  publication: ReturnType<typeof tdpPublication>;
  required: boolean;
  task: Promise<boolean>;
} | null = null;
let tdpDaemonResumeSubmission: { session: number; generation: number; suspendSerial: number } | null = null;
let tdpPowerGeneration = 0, tdpCommittedGeneration = 0;
let tdpPowerSuspendSerial: number | undefined, tdpPowerNotificationSequence: number | undefined;

function retireTdpLifecycleRead(): void {
  ++tdpLifecycleEpoch; tdpLifecycleSnapshot = null;
  const read = tdpLifecycleRead; tdpLifecycleRead = null;
  read?.controller.abort();
  retireTdpRecoveryCapabilityRead();
}

function tdpPowerReceiptIsOld(state: Pick<PowerLifecycleState, 'generation' | 'suspendSerial' | 'observedNotificationSequence'>): boolean {
  return state.generation < tdpPowerGeneration ||
    tdpPowerSuspendSerial !== undefined && state.suspendSerial !== undefined && state.suspendSerial < tdpPowerSuspendSerial ||
    tdpPowerNotificationSequence !== undefined && (state.observedNotificationSequence ?? -1) < tdpPowerNotificationSequence;
}

// Startup and power edges own validation. The steady-state floating path only
// reads this immutable snapshot; native still enforces its current write lease.
export function invalidateTdpPowerSession(phase: 'suspending' | 'suspended' | 'resuming' | 'ready' | 'unknown', generation?: number, authoritative = false, suspendSerial?: number, notificationSequence?: number, admissionChanged = false): void {
  if (suspendSerial !== undefined && tdpPowerSuspendSerial !== undefined && suspendSerial < tdpPowerSuspendSerial) return;
  if (notificationSequence !== undefined && tdpPowerNotificationSequence !== undefined && notificationSequence < tdpPowerNotificationSequence) return;
  const suspendChanged = suspendSerial !== undefined && tdpPowerGeneration > 0 && suspendSerial !== tdpPowerSuspendSerial;
  const notificationChanged = notificationSequence !== undefined && tdpPowerGeneration > 0 && notificationSequence !== tdpPowerNotificationSequence;
  const needsResume = !authoritative || suspendChanged || phase !== 'unknown' && phase !== 'ready' ||
    Number.isSafeInteger(generation) && generation! > tdpPowerGeneration ||
    !!tdpBlockedPhase && tdpBlockedPhase !== 'unknown';
  if (Number.isSafeInteger(generation) && generation! > 0) {
    if (generation! < tdpPowerGeneration || !authoritative && phase !== 'ready' && generation! <= tdpCommittedGeneration) return;
    if (!suspendChanged && !notificationChanged && !admissionChanged && phase === 'ready' && !tdpBlockedPhase && !tdpDaemonNeedsResume &&
      tdpLifecycleSnapshot?.generation === generation && isSharedPowerLifecycleAdmitted(tdpLifecycleSnapshot)) return;
    tdpPowerGeneration = generation!;
  }
  if (suspendSerial !== undefined) tdpPowerSuspendSerial = suspendSerial;
  if (notificationSequence !== undefined) tdpPowerNotificationSequence = notificationSequence;
  retireTdpLifecycleRead();
  tdpBlockedPhase = phase === 'ready' ? null : phase;
  if (suspendChanged || notificationChanged || admissionChanged) tdpRuntimeStore.invalidatePower();
  // Context contention closes write admission; it is not itself a new sleep
  // requiring owned helper handles to be rebuilt on every unknown/Ready pair.
  if (tdpDaemonUp && needsResume) tdpDaemonNeedsResume = true;
  if (phase !== 'ready') queueTdpRecovery();
}
async function readTdpLifecycle(refresh = false): Promise<PowerLifecycleState | null> {
  if (!refresh && tdpLifecycleSnapshot) return tdpLifecycleSnapshot;
  if (tdpLifecycleRead) return tdpLifecycleRead.task;
  const epoch = tdpLifecycleEpoch;
  const controller = new AbortController();
  const acceptReadback = beginSharedPowerLifecycleReadback({ confirmReady: true });
  const task = powerLifecycle.get(undefined, controller.signal).catch(() => null).then(state => {
    if (epoch !== tdpLifecycleEpoch || state && tdpPowerReceiptIsOld(state)) return null;
    acceptReadback(state);
    // A new boundary can synchronously retire the reader that discovered it.
    const shared = getSharedPowerLifecycle();
    if (epoch !== tdpLifecycleEpoch || shared?.scopeReadbackPending) return null;
    // Once ordered authority exists, incomplete or stale Ready cannot replace it.
    if (state && isSharedPowerLifecycleAdmitted(state) && shared?.suspendSerial !== undefined &&
      shared.observedNotificationSequence !== undefined && (!isSharedPowerLifecycleAdmitted(shared) ||
        state.known !== true || state.generation !== shared.generation || state.suspendSerial !== shared.suspendSerial ||
        state.observedNotificationSequence !== shared.observedNotificationSequence ||
        (state.publicationRevision ?? -1) < (shared.publicationRevision ?? 0))) return null;
    if (state && Number.isSafeInteger(state.generation) && state.generation > 0) {
      const generationChanged = tdpPowerGeneration > 0 && state.generation > tdpPowerGeneration;
      const suspendChanged = tdpPowerSuspendSerial !== undefined && state.suspendSerial !== undefined && state.suspendSerial !== tdpPowerSuspendSerial;
      const notificationChanged = tdpPowerNotificationSequence !== undefined && state.observedNotificationSequence !== undefined &&
        state.observedNotificationSequence !== tdpPowerNotificationSequence;
      if (generationChanged || suspendChanged || notificationChanged) {
        // Recover a boundary whose entire broadcast was missed. Old pending
        // completions cannot populate the new session; no hardware probe/write.
        ++tdpLifecycleEpoch;
        retireTdpRecoveryCapabilityRead();
        tdpRuntimeStore.invalidatePower();
        if (tdpDaemonUp && (generationChanged || suspendChanged)) tdpDaemonNeedsResume = true;
      }
      tdpLifecycleSnapshot = state; tdpPowerGeneration = Math.max(tdpPowerGeneration, state.generation);
      if (state.suspendSerial !== undefined) tdpPowerSuspendSerial = state.suspendSerial;
      if (state.observedNotificationSequence !== undefined) tdpPowerNotificationSequence = state.observedNotificationSequence;
      const admitted = isSharedPowerLifecycleAdmitted(state);
      if (admitted) tdpCommittedGeneration = Math.max(tdpCommittedGeneration, state.generation);
      tdpBlockedPhase = admitted ? null : state.known === false || state.phase === 'ready' ? 'unknown' : state.phase;
    }
    return state;
  });
  const read = tdpLifecycleRead = { controller, task };
  try { return await task; } finally { if (tdpLifecycleRead === read) tdpLifecycleRead = null; }
}
// Startup/show/focus can discover a missed boundary. The shared owner confirms
// new Ready scopes; reconciliation does not replay the last hardware write.
export async function reconcileTdpPowerSession(retryUnsupported = false): Promise<boolean> {
  const session = tdpDaemonEpoch;
  const state = await readTdpLifecycle(true);
  if (!state || session !== tdpDaemonEpoch || state !== tdpLifecycleSnapshot || !isSharedPowerLifecycleAdmitted(state)) return false;
  const epoch = tdpLifecycleEpoch;
  const current = () => epoch === tdpLifecycleEpoch && session === tdpDaemonEpoch && state === tdpLifecycleSnapshot;
  const unsupported = getTdpCapabilityState() === 'unsupported';
  if (tdpExecutionCapabilityError || tdpExecutionCapability?.ready === false || retryUnsupported && unsupported) {
    const capability = await refreshTdpRecoveryCapability().catch(error => { if (current()) throw error; return null; });
    if (!capability?.ready || !current()) return false;
    if (retryUnsupported && unsupported) reconcileTdpCapabilityReady();
  }
  // A real unsupported backend waits for a new session/explicit reopen, rather
  // than automatically issuing another hardware command every heartbeat.
  if (unsupported && !retryUnsupported) { stopTdpRecovery(); return false; }
  // Resume only an already-owned helper; never reapply the last watts here.
  if (tdpDaemonUp && tdpDaemonNeedsResume && !await resumeTdpDaemonAfterWake(false, { epoch, state })) return false;
  if (!current()) return false;
  reconcileTdpPowerReady();
  stopTdpRecovery();
  return true;
}
export async function primeTdpSession(initial?: Promise<PowerLifecycleState | null>, { startHelper = true } = {}): Promise<boolean> {
  const epoch = tdpLifecycleEpoch, session = tdpDaemonEpoch;
  const current = () => epoch === tdpLifecycleEpoch && session === tdpDaemonEpoch;
  const state = initial ? await initial : await readTdpLifecycle();
  if (tdpDaemonStop) await tdpDaemonStop;
  if (!state || !current() || !isSharedPowerLifecycleAdmitted(state) || getSharedPowerLifecycle()?.scopeReadbackPending || tdpPowerReceiptIsOld(state)) return false;
  tdpLifecycleSnapshot = state; tdpBlockedPhase = null;
  if (state.suspendSerial !== undefined) tdpPowerSuspendSerial = state.suspendSerial;
  if (state.observedNotificationSequence !== undefined) tdpPowerNotificationSequence = state.observedNotificationSequence;
  tdpPowerGeneration = Math.max(tdpPowerGeneration, state.generation); tdpCommittedGeneration = Math.max(tdpCommittedGeneration, state.generation);
  const capability = await getTdpExecutionCapability();
  if (!current() || !capability.ready) return false;
  const ready = !startHelper || capability.selected || await ensureTdpDaemon(undefined, state).catch(error => {
    if (error instanceof TdpRequestSupersededError) return false;
    throw error;
  });
  return ready && current();
}
if (typeof window !== 'undefined') {
  const recoverIfNeeded = () => {
    if (tdpRecoveryStop || tdpBlockedPhase || !tdpLifecycleSnapshot || tdpExecutionCapabilityError ||
        tdpExecutionCapability?.ready === false || tdpDaemonNeedsResume || getTdpCapabilityState() === 'unsupported')
      void reconcileTdpPowerSession(true).catch(() => { queueTdpRecovery(); });
  };
  onUiVisibilityChange(state => {
    if (state.visible && state.powerGeneration > tdpPowerGeneration)
      void reconcileTdpPowerSession(true).catch(() => { queueTdpRecovery(); });
    else if (state.visible) recoverIfNeeded();
  });
  on('window.focus', recoverIfNeeded);
  let sharedPowerKey = '';
  let observedPowerPublication: number | undefined;
  let observedAdmissionRevision: number | undefined;
  onSharedPowerLifecycle(state => {
    const revision = state.admissionRevision ?? 0;
    const admissionChanged = observedAdmissionRevision !== undefined && revision !== observedAdmissionRevision;
    observedAdmissionRevision = revision;
    const key = `${state.generation}:${state.suspendSerial}:${state.observedNotificationSequence}:${state.phase}:${state.known}:${state.hardwareWritesAllowed}:${state.notificationPending === true}:${state.scopeReadbackPending === true}`;
    const publicationChanged = state.publicationRevision !== observedPowerPublication;
    observedPowerPublication = state.publicationRevision;
    if (key === sharedPowerKey && !admissionChanged) {
      if (publicationChanged && tdpDaemonNeedsResume && isSharedPowerLifecycleAdmitted(state)) {
        void reconcileTdpPowerSession().catch(() => { queueTdpRecovery(); });
      }
      return;
    }
    sharedPowerKey = key;
    // This is a current native fact, not another independently ordered power edge.
    const admitted = isSharedPowerLifecycleAdmitted(state);
    const phase = admitted ? 'ready' : state.known === false || state.phase === 'ready' ? 'unknown' : state.phase;
    invalidateTdpPowerSession(phase, state.generation, true, state.suspendSerial, state.observedNotificationSequence, admissionChanged);
    if (admitted && (tdpRecoveryStop || tdpBlockedPhase || !tdpLifecycleSnapshot))
      void reconcileTdpPowerSession().catch(() => { queueTdpRecovery(); });
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
}
async function assertHardwareWriteAllowed(trace?: ReturnType<typeof beginTdpObservation>) {
  if (tdpBlockedPhase) throw new Error(`系统电源恢复尚未完成，已阻止硬件写入（${tdpBlockedPhase}）`);
  const state = await readTdpLifecycle();
  trace?.emitLifecycle('power-write-gate', state ? { phase: state.phase, generation: state.generation, hardwareWritesAllowed: state.hardwareWritesAllowed } : { phase: 'not-observed' });
  if (!isSharedPowerLifecycleAdmitted(state)) {
    throw new Error(`系统电源恢复尚未完成，已阻止硬件写入（${state?.phase ?? 'unknown'}）`);
  }
  return state;
}

function tdpPublication(state: ReturnType<typeof getSharedPowerLifecycle>): NonNullable<SetTdpOpts['power']> | null {
  const scope = sharedPowerWriteScope(state), publication = state?.publicationRevision;
  return scope && state?.known === true && !state.scopeReadbackPending && publication !== undefined &&
    Number.isSafeInteger(publication) && publication >= 0 ? { scope, publication } : null;
}

function tdpPublicationCurrent(power: NonNullable<SetTdpOpts['power']>): boolean {
  const current = tdpPublication(getSharedPowerLifecycle());
  return !!current && current.publication === power.publication && current.scope.every((value, index) => value === power.scope[index]);
}

export async function resumeTdpDaemonAfterWake(required = false, observed?: { epoch: number; state: PowerLifecycleState }): Promise<boolean> {
  const trace = beginTdpObservation({ source: 'resume', requestedW: null, clampedW: null,
    requestedMode: null, observedMode: tdpRuntimeStore.get().mode, apply: true, save: false });
  try {
    const publication = tdpPublication(observed?.state ?? getSharedPowerLifecycle());
    if (observed && (!publication || observed.epoch !== tdpLifecycleEpoch || !tdpPublicationCurrent(publication))) return false;
    // The observer follows the exact publication. The submission record below
    // retains ownership for the daemon session and physical suspend.
    let pending = tdpResumePending;
    const samePublication = pending?.publication
      ? tdpPublicationCurrent(pending.publication)
      : publication === null;
    if (!pending || !samePublication || pending.epoch !== tdpLifecycleEpoch ||
        pending.session !== tdpDaemonEpoch || (required && !pending.required)) {
      pending = {
        epoch: tdpLifecycleEpoch, session: tdpDaemonEpoch, publication, required,
        task: resumeTdpDaemonObservedCore(required, trace, observed),
      };
      tdpResumePending = pending;
    }
    let result: boolean;
    try { result = await pending.task; } finally { if (tdpResumePending === pending) tdpResumePending = null; }
    if (!trace.state.skipped) trace.emit(result ? 'tdp.completed' : 'tdp.failed', { reason: result ? 'existing-resume-command-returned' : 'existing-resume-command-failed', verificationScope: 'handle-reinitialization-not-TDP-setting' });
    return result;
  } catch (error) { trace.emit('tdp.failed', { error: tdpErrorText(error) }); throw error; }
}
async function resumeTdpDaemonObservedCore(required: boolean, trace: ReturnType<typeof beginTdpObservation>, observed?: { epoch: number; state: PowerLifecycleState }): Promise<boolean> {
  const session = tdpDaemonEpoch;
  const epoch = observed?.epoch ?? tdpLifecycleEpoch;
  let power = tdpPublication(observed?.state ?? getSharedPowerLifecycle());
  const current = () => epoch === tdpLifecycleEpoch && session === tdpDaemonEpoch && (!power || tdpPublicationCurrent(power));
  // A shared capability read can finish after this wake lost ownership.
  const capability = await getTdpExecutionCapability();
  if (!current()) return false;
  if (capability.selected) { trace.emit('tdp.skipped', { skipped: true, reason: 'existing-MSI-native-route-no-daemon-handles' }); return true; }
  // A reconciliation just read native state. Share that exact same-epoch
  // snapshot instead of making a second IPC query on the recovery edge.
  const state = observed && current() && observed.state === tdpLifecycleSnapshot
    ? observed.state : await readTdpLifecycle(true);
  if (!state || !current() || !isSharedPowerLifecycleAdmitted(state)) return false;
  power ??= tdpPublication(state);
  if (!power || !current()) return false;
  const generation = state.generation;
  const suspendSerial = power.scope[1];
  const submittedForWake = () => tdpDaemonResumeSubmission?.session === session &&
    tdpDaemonResumeSubmission.generation === generation && tdpDaemonResumeSubmission.suspendSerial === suspendSerial;
  const accepted = (r: Awaited<ReturnType<typeof tdpDaemon.request>> | null) =>
    !!r?.ok && r.rc === 0 && r.result?.reinitialized === true && r.result?.resumeGeneration === generation &&
    r.result?.resumeSuspendSerial === suspendSerial;
  const readReceipt = async () => {
    if (!current()) return false;
    const status = await tdpDaemon.request('ping', {}, 5000).catch(() => null);
    if (!current() || !accepted(status)) return false;
    tdpDaemonNeedsResume = false;
    return true;
  };
  // A lost or negative receipt does not refund a resume in this daemon session/suspend.
  if (submittedForWake()) return readReceipt();
  const alive = await tdpDaemonAlive();
  if (!current()) return false;
  if (!alive) {
    const shouldRestart = required || tdpDaemonUp;
    tdpDaemonUp = false; tdpDaemonNeedsResume = false;
    if (!shouldRestart) { trace.emit('tdp.skipped', { skipped: true, reason: 'existing-manual-no-daemon-owner' }); return true; }
    if (!(await ensureTdpDaemon(trace.context, state).catch(() => false)) || !current()) return false;
  }
  if (submittedForWake()) return readReceipt();
  const submission = { session, generation, suspendSerial };
  tdpDaemonResumeSubmission = submission;
  try {
    const r = await tdpDaemon.request('resume', { generation, powerScope: power.scope, powerPublicationRevision: power.publication }, 5000, trace.context);
    if (current() && accepted(r)) { tdpDaemonNeedsResume = false; return true; }
  } catch (error) {
    if (/\(submitted=false\)$/.test(tdpErrorText(error))) {
      if (tdpDaemonResumeSubmission === submission) tdpDaemonResumeSubmission = null;
      return false;
    }
    // An observer timeout is not a failed operation or permission to restart.
  }
  return readReceipt();
}

export async function setTdp(mode: 'ac' | 'dc', watts: number, opts: SetTdpOpts = {}): Promise<boolean> {
  const trace = beginTdpObservation({ source: opts.source ?? 'unspecified', requestedMode: mode,
    requestedW: watts, clampedW: null, observedMode: tdpRuntimeStore.get().mode,
    apply: opts.apply === true, save: opts.save !== false, vendor: opts.vendor });
  try {
    const result = await setTdpObservedCore(mode, watts, opts, trace);
    if (!trace.state.skipped) trace.emit(result ? 'tdp.completed' : 'tdp.unverified', { verificationScope: trace.state.verificationScope ?? (opts.apply ? 'existing-write-receipt-only-not-OEM-or-physical-power-proof' : 'configuration-only') });
    return result;
  } catch (error) {
    trace.emit('tdp.failed', { error: tdpErrorText(error), readbackMatched: 'not-observed' });
    throw error;
  }
}

function assertTdpCommandWatts(watts: number): void {
  if (!Number.isFinite(watts) || watts < TDP_MIN || watts > TDP_MAX)
    throw new Error('TDP 指令超出 2–200W 请求域，已拒绝发送；不会将错误指令钳成最低瓦数');
}

// A short value hold, not a capability or firmware limit cache. Bounded to one
// current power/daemon scope and checked only inside the existing serial writer.
type TdpRaplScope = { session: number; lifecycleEpoch: number; powerEpoch: number; publication: number };
let tdpRaplHold: (TdpRaplScope & { route: 'daemon' | 'cli'; maxEncodableWatts: number; until: number }) | undefined;

function rejectUnencodableTdp(error: TdpRaplUnrepresentableError, assertCurrent: () => void,
    route: 'daemon' | 'cli', scope: TdpRaplScope): never {
  assertCurrent(); // A late refusal may not change the current scope or publish a warning.
  tdpRaplHold = { ...scope, route, maxEncodableWatts: error.maxEncodableWatts, until: Date.now() + 5000 };
  throw error;
}

async function setTdpObservedCore(
  mode: 'ac' | 'dc',
  watts: number,
  opts: SetTdpOpts,
  trace: ReturnType<typeof beginTdpObservation>
): Promise<boolean> {
  // 两个独立动作：save=记录程序配置；apply=实时下发硬件。
  // 顶部「快速切换」/手柄用 { apply:true, save:true }；
  // 自动浮动临时值用 { apply:true, save:false }，不覆盖用户设定的 TDP 最大值。
  const session = tdpDaemonEpoch;
  if (opts.apply) assertTdpCommandWatts(watts);
  const minWatts = opts.minWatts === undefined ? TDP_MIN : opts.minWatts;
  const maxWatts = opts.maxWatts === undefined ? TDP_MAX : opts.maxWatts;
  if (opts.apply && (!Number.isFinite(minWatts) || !Number.isFinite(maxWatts) || minWatts < TDP_MIN || maxWatts > TDP_MAX || minWatts > maxWatts))
    throw new Error('TDP 调度上下限无效，已拒绝发送');
  const powerEpochAtSubmission = tdpLifecycleEpoch;
  const submitted = getSharedPowerLifecycle();
  let power = opts.power ?? tdpPublication(submitted);
  const admitted = () => session === tdpDaemonEpoch && (!opts.isCurrent || opts.isCurrent()) &&
    (!opts.apply || (powerEpochAtSubmission === tdpLifecycleEpoch && (!power || tdpPublicationCurrent(power))));
  if (!admitted()) { trace.emit('tdp.skipped', { reason: 'superseded-before-validation' }); return false; }
  if (opts.apply && !power) {
    // Cold direct requests bind the first read before settings or helper work.
    if (submitted) throw new Error('TDP 电源发布尚未就绪');
    power = tdpPublication(await assertHardwareWriteAllowed(trace));
    if (!power || !admitted()) return false;
  }
  if (opts.apply && tdpDaemonStop) await tdpDaemonStop;
  if (!admitted()) { trace.emit('tdp.skipped', { reason: 'superseded-before-validation' }); return false; }
  const capability = await getTdpExecutionCapability();
  if (!admitted()) { trace.emit('tdp.skipped', { reason: 'superseded-before-save' }); return false; }
  if (!capability.ready) throw new Error(capability.error || 'TDP 执行能力尚未就绪，已拒绝保存和写入');
  const target = resolveTdpTarget(watts, capability);
  const w = target.effectiveW;
  if (opts.apply && (w < minWatts || w > maxWatts)) throw new Error('TDP 最终指令超出当前调度区间，已拒绝发送');
  const assertCachedCeiling = () => {
    if (!opts.currentMaxWatts) return;
    const maximum = opts.currentMaxWatts();
    if (maximum === null || !Number.isFinite(maximum) || maximum < TDP_MIN || maximum > TDP_MAX || w > maximum)
      throw new TdpRequestSupersededError();
  };
  if (opts.apply) assertCachedCeiling();
  trace.context.clampedW = w;
  trace.context.policy = target.rangeLimited ? 'device-range-effective-target-saved-intent-preserved' : 'existing-target-in-device-range';
  trace.emit('tdp.target-resolved', { intentW: target.intentW, effectiveW: w, rangeLimited: target.rangeLimited,
    minPL1: target.minPL1, maxPL1: target.maxPL1, provider: capability.provider });
  if (opts.save !== false) {
    const check = () => { if (!admitted()) throw new TdpRequestSupersededError(); };
    try {
      // Keep the portable target and bind the save to the original hardware request.
      await saveTdp(mode, target.intentW, opts.apply && power ? { power, check } : undefined);
    } catch (error) {
      if (!admitted()) return false;
      throw error;
    }
    if (!admitted()) return false;
    trace.emitLifecycle('config-saved', { configSaved: true });
  }
  if (!opts.apply) return true;
  if (!admitted()) return false;

  const receipt = tdpRuntimeStore.begin(mode, w);
  const assertCurrent = () => {
    if (!admitted() || !tdpRuntimeStore.isCurrent(receipt)) throw new TdpRequestSupersededError();
    assertCachedCeiling();
  };
  let acceptedW = w, acknowledged = true;
  try {
    const result = await runTdpHardwareWrite(async () => {
      assertCurrent(); // A queued old side/owner must never reach the hardware.
      const lifecycle = await assertHardwareWriteAllowed(trace);
      const lifecycleScope = sharedPowerWriteScope(lifecycle);
      if (!power || !lifecycleScope || !lifecycleScope.every((value, index) => value === power!.scope[index]))
        throw new TdpRequestSupersededError();
      const { scope: powerScope, publication: powerPublicationRevision } = power;
      assertCurrent();
      if (capability.selected) {
        if (!lifecycle || !Number.isSafeInteger(lifecycle.generation)) {
          throw new Error('MSI TDP 缺少有效电源代次，已拒绝写入');
        }
        const freshCapability = await getTdpExecutionCapability(true);
        if (!freshCapability.selected || !freshCapability.ready ||
            freshCapability.generation !== lifecycle.generation || !Number.isSafeInteger(freshCapability.deadlineTick)) {
          throw new Error('MSI TDP 能力/电源代次已变化，已拒绝写入');
        }
        trace.context.vendor = 'intel';
        trace.emit('tdp.route-selected', { route: capability.provider });
        assertCurrent();
        const response = await invoke<{ ok: boolean; rc: number; error?: string; note?: string; readbackMatched: boolean;
          submitted?: boolean; partial?: boolean; outcomeUnknown?: boolean;
          outcome?: 'applied' | 'oem-adjusted' | 'unverified' | 'oem-rejected'; acceptedVerified?: boolean; acceptedPL1W?: number }>(
          'tdpMsi.set', { watts: w, generation: lifecycle.generation, deadlineTick: freshCapability.deadlineTick,
            powerScope, powerPublicationRevision, explicitRetry: opts.retryMsi === true, tdpObservation: trace.context }, { timeoutMs: 10000 });
        trace.emit('tdp.helper-result', { route: capability.provider, processStarted: false,
          hardwareCommandReturned: 'see-linked-native-result', readbackMatched: response?.readbackMatched ?? 'not-observed',
          verificationScope: 'MSI_ACPI-Get_Data-80-81-210-not-CPU-effective-power' });
        if (response?.submitted === false && response.partial === false && response.outcomeUnknown === false)
          throw new TdpRequestSupersededError();
        if (response?.rc === 0 && (response.outcome === 'unverified' || response.outcome === 'oem-rejected')) {
          acknowledged = false;
          trace.emit('tdp.unverified', { outcome: response.outcome, note: response.note || 'OEM 接受值尚未确认', acceptedW: null });
          return; // Expected OEM refusal/unknown readback: no red error, NO success, NO replay.
        }
        if (response?.ok && response.rc === 0 && response.acceptedVerified === true &&
            Number.isInteger(response.acceptedPL1W) && response.acceptedPL1W! >= capability.minPL1 && response.acceptedPL1W! <= w) {
          acceptedW = response.acceptedPL1W!;
          trace.emit('tdp.accepted', { acceptedW, outcome: response.outcome, requestMatched: response.readbackMatched,
            machineMaximumKnown: false });
        } else if (!response?.ok || response.rc !== 0 || response.readbackMatched !== true || response.acceptedVerified === true || response.acceptedPL1W !== undefined) {
          throw new Error(response?.error || 'MSI OEM TDP 未取得可验证接受值；不自动回退 MSR');
        }
        return; // Exclusive path: no CLI replay on partial failure or timeout.
      }
      // All frequent callers reuse the same lazy session: UI, shortcuts, Decky
      // and schedules. No float marker stat, repeated ping or per-write Python boot.
      const powerEpoch = tdpLifecycleEpoch;
      const hold = tdpRaplHold;
      const heldMaximum = hold?.session === session && hold.lifecycleEpoch === powerEpoch && hold.powerEpoch === receipt.powerEpoch &&
        hold.publication === powerPublicationRevision && w > hold.maxEncodableWatts && Date.now() < hold.until
        ? hold.maxEncodableWatts : null;
      if (heldMaximum !== null && !tdpDaemonNeedsResume && cpuVendorIdentity(capability.cpuVendorIdentity) === 'intel')
        throw new TdpRaplUnrepresentableError(w, heldMaximum);
      const daemonReady = await ensureTdpDaemon(trace.context, { ...lifecycle, publicationRevision: powerPublicationRevision });
      if (powerEpoch !== tdpLifecycleEpoch) throw new TdpRequestSupersededError();
      if (daemonReady) {
        trace.emit('tdp.route-selected', { route: 'daemon' });
        assertCurrent();
        if (heldMaximum !== null && hold?.route === 'daemon' && cpuVendorIdentity(capability.cpuVendorIdentity) !== 'amd')
          throw new TdpRaplUnrepresentableError(w, heldMaximum);
        try {
          const diagnostic = await tdpDaemonSet(w, powerScope, powerPublicationRevision, capability.cpuVendorIdentity, trace.context);
          if (diagnostic) trace.emitLifecycle('daemon-write-receipt', { hardwareCommandReturned: diagnostic.hardwareCommandReturned,
            readbackMatched: diagnostic.readbackMatched, verificationScope: diagnostic.verificationScope });
        } catch (error) {
          if (/\(submitted=false\)/.test(tdpErrorText(error))) throw new TdpRequestSupersededError();
          if (error instanceof TdpRaplUnrepresentableError)
            rejectUnencodableTdp(error, assertCurrent, 'daemon', { session, lifecycleEpoch: powerEpoch,
              powerEpoch: receipt.powerEpoch, publication: powerPublicationRevision });
          // A response timeout may follow a real write. Never replay it through
          // CLI or turn an unknown outcome into a second hardware operation.
          if (/hardware_resume_not_ready|stale_resume_generation|resume_hardware_failed/.test(tdpErrorText(error)))
            tdpDaemonNeedsResume = true; // A real negative receipt proves this helper is alive.
          else tdpDaemonUp = false;
          throw error;
        }
      } else {
        const nativeVendor = cpuVendorIdentity(capability.cpuVendorIdentity);
        const vendor = nativeVendor !== 'unknown' ? nativeVendor :
          capability.cpuFamily === 'intel-arc-g3-extreme' ? 'intel' :
          opts.vendor && opts.vendor !== 'unknown' ? opts.vendor : await detectVendor();
        // vendor 检测失败（AMD.txt/intel.txt 缺失且注册表读不到）时不能静默跳过：
        // 用户以为 TDP 已下发实际没动，且 YeManTdpCtl 也需要 vendor 才能选对 SMU 通道。
        if (vendor === 'unknown') {
          throw new Error('无法识别 CPU 厂商（AMD.txt/intel.txt 与注册表均不可用），TDP 下发已跳过');
        }
        trace.context.vendor = vendor;
        trace.emit('tdp.route-selected', { route: 'cli', fallbackReason: 'daemon-unavailable-before-write' });
        assertCurrent();
        if (heldMaximum !== null && vendor === 'intel') throw new TdpRaplUnrepresentableError(w, heldMaximum);
        const [expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence] = powerScope;
        const direct = await shell.run(TDPCTL_EXE(), ['set', String(w), '--vendor', vendor, ...(vendor === 'amd' && trace.context.source !== 'autofloat' ? ['--verify-tdp'] : [])], 30000, trace.context,
          { expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence, expectedPowerPublicationRevision: powerPublicationRevision }).catch((error: unknown) => {
          if (/^(?:TDP CLI .*\(submitted=false\)|shell\.run original power publication expired)$/.test(tdpErrorText(error))) throw new TdpRequestSupersededError();
          throw error;
        });
        if (direct.exitCode !== 0) {
          const maximum = vendor === 'intel' ? cliRaplRejectionMaximum(direct.exitCode, direct.stdout, w) : null;
          if (maximum !== null)
            rejectUnencodableTdp(new TdpRaplUnrepresentableError(w, maximum), assertCurrent, 'cli', { session, lifecycleEpoch: powerEpoch,
              powerEpoch: receipt.powerEpoch, publication: powerPublicationRevision });
          throw new Error(direct.stderr || direct.stdout || 'TDP 直连下发失败');
        }
      }
    });
    // Keep the diagnostic visible to optional schedule callers. Their wrapper
    // converts this into a warning and continues the CPU axis; direct UI calls
    // still receive a real failure instead of displaying a false success.
    if (result.superseded) {
      trace.emit('tdp.skipped', { reason: 'superseded-before-hardware-dispatch' });
      tdpRuntimeStore.finish(receipt, false);
      return false; // Cancellation is neither applied nor a backend failure latch.
    }
    if (!result.applied) throw new Error(result.error || 'TDP hardware write skipped');
    trace.emitLifecycle('completion-currentness', { powerEpoch: receipt.powerEpoch, stale: !tdpRuntimeStore.isCurrent(receipt), ignored: !tdpRuntimeStore.isCurrent(receipt) });
    if (!admitted() || !tdpRuntimeStore.isCurrent(receipt)) {
      tdpRuntimeStore.finishUnknown(receipt);
      trace.emit('tdp.skipped', { reason: 'superseded-after-hardware-completion', stale: true, ignored: true });
      return false; // A completed old write cannot acknowledge the current owner.
    }
    if (!acknowledged) { tdpRuntimeStore.finishUnknown(receipt); return false; }
    tdpRuntimeStore.finish(receipt, true, acceptedW);
    try { opts.onAccepted?.(acceptedW); } catch { /* consumer cannot turn a backend receipt into a failed write */ }
    return true;
  } catch (error) {
    if (error instanceof TdpRaplUnrepresentableError) {
      // Between queue exit and delivery, a newer owner may have taken over.
      let current = false;
      try { assertCurrent(); current = true; } catch { /* Do not publish a refusal to a retired owner. */ }
      tdpRuntimeStore.finish(receipt, false);
      if (!current) {
        trace.emit('tdp.skipped', { reason: 'superseded-before-rejection-delivery' });
        return false;
      }
      try { opts.onRaplRejection?.(error.message); } catch { /* presentation cannot change outcome */ }
      throw error;
    }
    tdpRuntimeStore.finish(receipt, false);
    queueTdpRecovery();
    throw error;
  }
}

export async function stopTdpDaemon(): Promise<void> {
  if (tdpDaemonStop) return tdpDaemonStop;
  const owned = tdpDaemonUp, starting = tdpDaemonStart, epoch = ++tdpDaemonEpoch;
  stopTdpRecovery();
  retireTdpRecoveryCapabilityRead();
  tdpDaemonUp = false; tdpDaemonStart = null; tdpDaemonNeedsResume = false;
  const stop = (async () => {
    try {
      // A submitted start can finish after OFF; retire that owned helper too.
      if (starting) await starting.task.catch(() => false);
      if (epoch !== tdpDaemonEpoch) return;
      const capability = await getTdpExecutionCapability().catch(() => null);
      if (epoch !== tdpDaemonEpoch || capability?.selected || !capability && !owned) return;
      const alive = await tdpDaemonAlive().catch(() => false);
      if (epoch === tdpDaemonEpoch && alive)
        await tdpDaemon.request('quit', {}, 2000).catch(() => {});
    } finally {
      if (epoch === tdpDaemonEpoch) stopTdpRecovery();
    }
  })();
  tdpDaemonStop = stop;
  try { await stop; } finally { if (tdpDaemonStop === stop) tdpDaemonStop = null; }
}

// 手柄快捷：按当前 AC/DC 电源模式，将 TDP 增减 delta 并立即应用
export async function adjustTdp(delta: number): Promise<number | null> {
  const origin = getSharedPowerLifecycle();
  const { adjustContinuousPerformanceTdp } = await import('./performanceSchedule');
  const result = await adjustContinuousPerformanceTdp(delta, undefined, origin);
  return result.applied ? result.tdp ?? null : null;
}

// 手柄快捷：按当前 AC/DC 电源模式，将 TDP 目标值设为指定值并立即应用
export async function setTdpCurrentMode(watts: number): Promise<number | null> {
  // Validate the original command before target resolution can clamp it.
  assertTdpCommandWatts(watts);
  const origin = getSharedPowerLifecycle();
  const { setContinuousPerformanceTdp } = await import('./performanceSchedule');
  const result = await setContinuousPerformanceTdp(watts, origin);
  return result.applied ? result.tdp ?? null : null;
}

/* =========================================================================
 *  CPU 调度 / 电源方案（对齐 HTA pw_* 段）
 * ========================================================================= */
export const PW = {
  YEMAN: '1cb8b882-a900-4b9f-9bac-99d151e64441',
  WIN_SAVER: 'a1841308-3541-4fab-bc81-f71556f20b4a', // 节能 ≈ 最佳能效
  WIN_BAL: '381b4222-f694-41f0-9685-ff5bb260df2e', // 平衡
  WIN_HIGH: '8c5e7fda-e8bf-4a96-9a85-a6e23a8b102c', // 高性能 ≈ 最佳性能
  OV_EFF: '961cc777-2547-4f9d-8174-7d86181b8a7a', // 最佳能效 overlay
  OV_PERF: 'ded574b5-45a0-4f42-8737-46345c09c238', // 最佳性能 overlay
  OV_NONE: '00000000-0000-0000-0000-000000000000', // 无 overlay（平衡）
  SUB: '54533251-82be-4824-96c1-47b60b740d00',
  SUB_NONE: 'fea3413e-7e05-4911-9a71-700331f1c294',
  G_PERSONALITY: '245d8541-3943-4422-b025-13a784f679b7',
  // Windows 在混合架构处理器上分别保存主类与第 1 类处理器的最大频率。
  // 重置脚本也同时写入这两个设置；只写 e100 会造成“命令成功但 CPU 调度不变”。
  G_FREQ1: '75b0ae3f-bce0-45a7-8c89-c9611c25e100',
  G_FREQ2: '75b0ae3f-bce0-45a7-8c89-c9611c25e101',
  G_FREQ3: '75b0ae3f-bce0-45a7-8c89-c9611c25e102',
  G_MAXSTATE: 'bc5038f7-23e0-4960-96da-33abaf5935ec',
  G_TURBO: 'be337238-0d82-4146-a960-4f3749d470c7', // 处理器性能提升模式
  G_SCHED1: '36687f9e-e3a5-4dbf-b1dc-15eb381c6863', // 主类积极性
  G_SCHED2: '36687f9e-e3a5-4dbf-b1dc-15eb381c6864', // 第 1 类积极性
  G_SCHED3: '36687f9e-e3a5-4dbf-b1dc-15eb381c6865', // 第 2 类积极性
  G_THROT: '3b04d4fd-1cc7-4f23-ab1c-d1337819c4bb', // 允许节流状态
  G_CORE: '7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5', // 核心暂停（大小核）
  G_HETERO: '93b8b6dc-0698-4d1c-9ee4-0644e900c85d', // 异构调度策略
  G_SHORT: 'bae08b81-2d5e-4688-ad6a-13243356654b', // 短运行线程策略
  // 最小处理器状态联动（隐藏）：CPU 主频 → 本机实际存在的设置，AC/DC 各写。
  G_MIN1: '893dee8e-2bef-41e0-89c6-b55d0929964c', // 主类最小状态
  G_MIN2: '893dee8e-2bef-41e0-89c6-b55d0929964d', // 第 1 类最小状态
  G_MIN3: '893dee8e-2bef-41e0-89c6-b55d0929964e', // 第 2 类最小状态
  // 处理器能量性能首选项策略（注册表实测 = Processor Power Efficiency Class 2 的 energy performance preference policy）
  // 随调度积极性联动写入（与 G_SCHED1/2 同值），隐藏不显示 UI。
  // 核心暂停（Core Parking）活动核心数控制（微软标准 GUID，每台都有）：把最小核心数% 与最大核心数% 锁成同一值 = 锁死活动核心数
  G_MINCORE: '0cc5b647-c1df-4637-891a-dec35c318583', // 处理器性能核心暂停最小核心数 %
  G_MAXCORE: 'ea062031-0e34-4ff1-9b6d-eb1059334028', // 处理器性能核心暂停最大核心数 %
} as const;

// Windows 11“屏幕、睡眠和休眠超时”页面使用的标准电源设置 GUID。
// 页面文案和交互可以跟随 Windows 11，但这些值始终写入固定的野蛮系统电源方案，
// 不读取/修改当前活动方案，避免用户切换到其它方案后页面设置失去归属。
export const SLEEP_TIMEOUT_POWER = {
  VIDEO_SUBGROUP: '7516b95f-f776-4464-8c53-06167f40cc99',
  VIDEO_IDLE: '3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e',
  SLEEP_SUBGROUP: '238c9fa8-0aad-41ed-83f4-97be242c8f20',
  STANDBY_IDLE: '29f6c1db-86da-48c5-9fdb-f2b67b1f44da',
  HIBERNATE_IDLE: '9d7815a6-7ee4-497e-8888-515a05f02364',
} as const;

export const SCHEMES = [
  { key: 'yeman', guid: PW.YEMAN, name: '野蛮系统电源' },
  { key: 'besteff', guid: PW.WIN_SAVER, name: '最佳能效' },
  { key: 'bal', guid: PW.WIN_BAL, name: '平衡' },
  { key: 'bestperf', guid: PW.WIN_HIGH, name: '最佳性能' },
] as const;
export type SchemeKey = (typeof SCHEMES)[number]['key'];

export interface PowerParams {
  acMinState?: number;
  dcMinState?: number;
  acThrottle?: 1 | 2;
  dcThrottle?: 1 | 2;
  acFreq: number; // MHz，0 = 不限制
  dcFreq: number;
  acTurbo: boolean; // true=开启(2) / false=关闭(0)
  dcTurbo: boolean;
  acAggr: number; // 0-100 积极性
  dcAggr: number;
  // 缺省为 AC+DC；CPU 锁定桥层可指定只应用锁定侧，避免覆盖未锁定侧。
  sides?: Array<'ac' | 'dc'>;
  // Manual/reset paths restore the global CPU ceiling; autofloat passes false.
  restoreMaxState?: boolean;
  // Legacy compatibility field. Write paths intentionally do not use it to
  // skip powercfg calls: external tools may have changed the plan meanwhile.
  previousApplied?: PowerParams;
}

// The UI slider is intentionally reversed for EPP: 0 means the most
// energy-saving value (100), while 100 means the most performance-oriented
// value (0).
export function sliderAggrToWindowsValue(slider: number): number {
  return Math.max(0, Math.min(100, 100 - Math.round(slider)));
}
export function windowsValueToSliderAggr(value: number): number {
  const actual = Math.max(0, Math.min(100, Math.round(value)));
  return 100 - actual;
}

// Reapply every submitted CPU policy, including the same GUID. Use the native
// Power API so frequent changes never create powercfg processes. Older shells
// retain the CLI path only for an explicit unknown-command response.
export async function setActiveScheme(guid: string = PW.YEMAN, isCurrent?: () => Promise<boolean>, submitted?: SleepPowerWrite, wake?: WakeSchemeAttempt): Promise<void> {
  if (!submitted) {
    const power = captureTaskBatchPower();
    await assertPowerSchemeSelectionCurrent(isCurrent);
    const { powerScope, publicationRevision: powerPublicationRevision } = power;
    if (powerPublicationRevision === undefined) throw new Error('电源状态未确认，未提交电源方案激活');
    power.check();
    try {
      const result=await invoke<{ ok: boolean; code: number }>('power.setActiveScheme', { scheme: guid, powerScope, powerPublicationRevision }, { timeoutMs: 5000 });
      power.check();
      if (!result || typeof result.ok !== 'boolean' || !Number.isInteger(result.code)) throw new Error('电源方案激活回执无效');
      if (!result.ok || result.code !== 0) throw new Error(`电源方案激活失败：${result.code}`);
      return;
    } catch (error) {
      const message=error instanceof Error ? error.message : String(error);
      if (!/^unknown(?::| command:)\s*power\.setActiveScheme$/i.test(message.trim())) throw error;
    }
    await assertPowerSchemeSelectionCurrent(isCurrent);
    power.check();
    const result = await shell.run('powercfg', ['/setactive', guid], 5000, undefined, {
      expectedPowerGeneration: powerScope[0], expectedPowerSuspendSerial: powerScope[1],
      expectedPowerNotificationSequence: powerScope[2], expectedPowerPublicationRevision: powerPublicationRevision,
    });
    power.check();
    if (result.exitCode !== 0) throw new Error(`powercfg /setactive ${guid} 失败：${(result.stderr || result.stdout).trim() || 'exit ' + result.exitCode}`);
    return;
  }
  await assertPowerSchemeSelectionCurrent(isCurrent);
  const args = ['/setactive', guid];
  const execute = () => runSleepPowerCommand(args, 5000, submitted);
  const result = wake ? await wake.write(execute) : await execute();
  await assertPowerWriteOwner(submitted);
  if (result.exitCode !== 0) throw new Error(`powercfg /setactive ${guid} 失败：${(result.stderr || result.stdout).trim() || 'exit ' + result.exitCode}`);
}
export async function setActiveSchemeForPowerScope(guid: string, powerScope: SharedPowerWriteScope, powerPublicationRevision?: number, refreshCurrentOnly = false): Promise<void> {
  const result = await invoke<{ ok: boolean; code: number; verified?: boolean }>('power.setActiveScheme', { scheme: guid, powerScope,
    ...(powerPublicationRevision === undefined ? {} : { powerPublicationRevision }),
    ...(refreshCurrentOnly ? { refreshCurrentOnly } : {}),
  }, { timeoutMs: 5000 });
  if (result?.ok !== true || result.code !== 0 || (refreshCurrentOnly && result.verified !== true)) {
    throw new Error('电源方案激活失败或回执无效');
  }
}
export interface SleepPowerWrite extends BootPreferenceWrite {
  powerAdmission?: (StaticWakeAdmission & { expectedPowerSuspendSerial?: number }) | null;
  pcieAdmission?: PcieWriteAdmission | null;
  publicationBinding?: { revision: number; key: string } | null;
}
export function captureSleepPowerWrite(options: SleepPowerWrite = {}, bindPublication = false): SleepPowerWrite {
  const supplied = options.powerAdmission;
  const state = getSharedPowerLifecycle();
  const original = supplied === undefined ? currentSleepPowerAdmission(state) : supplied;
  const candidate = pcieWriteAdmission(state);
  const pcieAdmission = options.pcieAdmission !== undefined ? options.pcieAdmission : candidate && original &&
    original.expectedPowerGeneration === candidate.powerScope[0] && original.expectedPowerSuspendSerial === candidate.powerScope[1] &&
    original.expectedPowerNotificationSequence === candidate.powerScope[2] ? candidate : null;
  let publicationBinding = options.publicationBinding;
  if (bindPublication && publicationBinding === undefined) {
    const key = sharedPowerOperationKey(state), revision = state?.publicationRevision;
    publicationBinding = supplied === undefined && state?.known === true && !state.scopeReadbackPending &&
      key && revision !== undefined && Number.isSafeInteger(revision) && revision >= 0 ? { revision, key } : null;
  }
  return { ...captureBootPreferenceWrite(options), powerAdmission: original && { ...original }, pcieAdmission, publicationBinding };
}
function currentSleepPowerAdmission(state = getSharedPowerLifecycle()): NonNullable<SleepPowerWrite['powerAdmission']> | null {
  const admission = captureStaticWakeAdmission(state);
  return admission && { ...admission, expectedPowerSuspendSerial: state?.suspendSerial };
}
function requireSleepPowerAdmission(options: SleepPowerWrite): NonNullable<SleepPowerWrite['powerAdmission']> {
  const state = getSharedPowerLifecycle(), original = options.powerAdmission, current = currentSleepPowerAdmission(state);
  const binding = options.publicationBinding;
  if (!original || !current || original.expectedPowerGeneration !== current.expectedPowerGeneration ||
      original.expectedPowerNotificationSequence !== current.expectedPowerNotificationSequence ||
      (original.expectedPowerSuspendSerial !== undefined && original.expectedPowerSuspendSerial !== current.expectedPowerSuspendSerial) ||
      (binding !== undefined && (!binding || state?.known !== true || state.scopeReadbackPending || sharedPowerOperationKey(state) !== binding.key)))
    throw new Error('电源状态未确认或已变化，请在唤醒后重试');
  return original;
}
async function assertPowerWriteOwner(options: SleepPowerWrite): Promise<void> {
  if (options.bootContext) assertBootPreferenceOwner(await loadSettings(), options);
  requireSleepPowerAdmission(options);
}
function runSleepPowerCommand(args: string[], timeoutMs: number, submitted: SleepPowerWrite): Promise<RunResult> {
  const admission = requireSleepPowerAdmission(submitted);
  const binding = submitted.publicationBinding;
  return shell.run('powercfg', args, timeoutMs, undefined,
    binding ? { ...admission, expectedPowerPublicationRevision: binding.revision } : admission, submitted.bootContext);
}
// 重新激活"当前活动方案"（电源按钮等修改跟随当前方案生效，不强制切回 YEMAN）
export async function reactivateCurrentScheme(options: SleepPowerWrite = {}, expectedScheme?: string,
    isCurrent?: () => boolean, verifyButtonActions?: () => Promise<void>,
    verifyBeforeRefresh?: () => Promise<void>, verifyAtDispatch?: () => Promise<void>): Promise<void> {
  const checkRequest = () => {
    if (isCurrent && !isCurrent()) throw new Error('电源方案刷新请求已失效');
  };
  checkRequest();
  const submitted = captureSleepPowerWrite(options, true);
  const expected = expectedScheme?.toLowerCase();
  const confirmScheme = async () => {
    checkRequest();
    const active = await getActiveScheme();
    await assertPowerWriteOwner(submitted);
    if (submitted.publicationBinding && getSharedPowerLifecycle()?.publicationRevision !== submitted.publicationBinding.revision)
      throw new Error('电源状态已变化，请在唤醒后重试');
    checkRequest();
    if (!active || active.toLowerCase() !== expected) throw new Error('活动电源方案已变更或未确认');
  };
  // Probe the plan before checking its indexes/policy. An in-place edit can
  // arrive during that probe without changing the GUID or power receipt.
  if (expected !== undefined) await confirmScheme();
  if (verifyButtonActions) await verifyButtonActions();
  if (verifyBeforeRefresh) await verifyBeforeRefresh();
  // Those checks may themselves overlap a plan switch; never borrow its scope.
  if (expected !== undefined && (verifyButtonActions || verifyBeforeRefresh)) await confirmScheme();
  if (verifyAtDispatch) {
    await verifyAtDispatch();
    if (expected !== undefined) await confirmScheme();
  }
  // The caller can be superseded while the final read-only scheme probe is pending.
  checkRequest();
  // SCHEME_CURRENT is resolved by Windows at execution time: never restore a
  // captured GUID over a power-plan change made while the request was pending.
  const result = await runSleepPowerCommand(['/setactive', 'SCHEME_CURRENT'], 5000, submitted);
  await assertPowerWriteOwner(submitted);
  if (result.exitCode !== 0) {
    throw new Error(`电源方案刷新失败：${(result.stderr || result.stdout).trim() || `exit ${result.exitCode}`}`);
  }
  checkRequest();
  if (verifyButtonActions) await verifyButtonActions();
  if (expected !== undefined) await confirmScheme();
  checkRequest();
}
export async function importScheme(file: string, submitted = captureSleepPowerWrite(), wake?: WakeSchemeAttempt,
  readScope: Pick<WakeSchemeAttempt, 'read'> | undefined = wake): Promise<void> {
  const execute = () => runSleepPowerCommand(['/import', file, PW.YEMAN], 30000, submitted);
  const r = wake ? await wake.write(execute) : await execute();
  await assertPowerWriteOwner(submitted);
  if (r.exitCode !== 0) {
    // GUID 已存在属于良性情况（方案本来就在，无需重复导入）——只要方案确实在就不算失败；
    // 否则（文件损坏/无权限）才真正抛错，避免静默失败后 setactive 报“找不到方案”。
    if (!(await schemeExists(PW.YEMAN, readScope))) {
      throw new Error(`导入电源方案失败：${(r.stderr || r.stdout).trim() || 'exit ' + r.exitCode}`);
    }
  }
}
export async function schemeExists(guid: string, wake?: Pick<WakeSchemeAttempt, 'read'>): Promise<boolean> {
  // Always query the native API afresh: a confirmed absence may authorize recovery.
  // Only an explicit old-shell unknown command permits the legacy CLI path.
  let result: unknown;
  try {
    result = await readSchemeStep(wake, signal => invoke<unknown>('power.schemeExists', { scheme: guid }, { timeoutMs: 5000, signal }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/^unknown(?::| command:)\s*power\.schemeExists$/i.test(message)) throw error;
    const r = await readSchemeStep(wake, () => shell.run('powercfg', ['/query', guid]));
    return r.exitCode === 0;
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('电源方案存在性回执无效');
  }
  const receipt = result as { ok?: unknown; exists?: unknown; code?: unknown };
  if (typeof receipt.ok !== 'boolean' || typeof receipt.exists !== 'boolean' ||
      typeof receipt.code !== 'number' || !Number.isInteger(receipt.code) ||
      receipt.code < 0 || receipt.code > 0xffffffff) {
    throw new Error('电源方案存在性回执无效');
  }
  if (receipt.ok) {
    if (receipt.code !== 0) throw new Error('电源方案存在性回执矛盾');
    return receipt.exists;
  }
  if (receipt.exists || receipt.code === 0) throw new Error('电源方案存在性回执矛盾');
  throw new Error(`读取电源方案失败：${receipt.code}`);
}
function logYemanSchemePersonality(details: Record<string, unknown>): void {
  try {
    void invoke('log.write', {
      level: 'info',
      message: '[power.personality] ' + JSON.stringify({
        scheme: PW.YEMAN, setting: PW.G_PERSONALITY, ...details,
      }),
    }, { timeoutMs: 1000 }).catch(() => {});
  } catch { /* 日志不可用也不影响电源检查流程。 */ }
}

async function ensureYemanSchemePersonality(isCurrent?: () => Promise<boolean>, wake?: WakeSchemeAttempt,
  readScope: Pick<WakeSchemeAttempt, 'read'> | undefined = wake): Promise<void> {
  // SUB_NONE 的设置直接位于方案根下；每侧仅检查一次，写入结果只记录退出码。
  const path = `SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\${PW.YEMAN}\\${PW.G_PERSONALITY}`;
  const checks = (['AC', 'DC'] as const).map(async (side) => {
    let stage: 'read' | 'check' | 'write' = 'read';
    try {
      const current = await readSchemeStep(readScope, signal => invoke<unknown>('registry.read', {
        root: 'HKLM', path, name: side === 'AC' ? 'ACSettingIndex' : 'DCSettingIndex',
      }, { timeoutMs: 1500, signal }));
      if (current === 1) return;
      stage = 'check';
      await assertPowerSchemeSelectionCurrent(isCurrent);
      stage = 'write';
      const args = [
        side === 'AC' ? '/setacvalueindex' : '/setdcvalueindex',
        PW.YEMAN, PW.SUB_NONE, PW.G_PERSONALITY, '1',
      ];
      const result = wake ? await wake.write(() => runSleepPowerCommand(args, 3000, wake.submitted)) :
        await shell.run('powercfg', args, 3000);
      logYemanSchemePersonality({
        side, stage, commandSucceeded: result.exitCode === 0, exitCode: result.exitCode,
        detail: (result.stderr || result.stdout).trim().slice(0, 512),
      });
    } catch (error) {
      if (stage === 'check') throw error;
      logYemanSchemePersonality({
        side, stage, commandSucceeded: false,
        detail: (error instanceof Error ? error.message : String(error)).slice(0, 512),
      });
    }
  });
  if (!readScope) { await Promise.all(checks); return; }
  // A revoked read on one side must not release a write already issued by the other.
  for (const result of await Promise.allSettled(checks)) {
    if (result.status === 'rejected') throw result.reason;
  }
}

// 方案缺失时先恢复；确认存在后尽力修正 AC/DC 电源计划类型，失败仅记日志。
export async function ensureYemanScheme(isCurrent?: () => Promise<boolean>, submitted = captureSleepPowerWrite(), wake?: WakeSchemeAttempt,
  readScope: Pick<WakeSchemeAttempt, 'read'> | undefined = wake): Promise<void> {
  await assertPowerSchemeSelectionCurrent(isCurrent);
  if (!(await schemeExists(PW.YEMAN, readScope))) {
    const pow = join(PC_DIR, 'YM.pow');
    if (!(await readSchemeStep(readScope, () => fs.exists(pow)))) throw new Error('YM.pow 电源方案文件不存在，无法恢复野蛮系统电源');
    await assertPowerSchemeSelectionCurrent(isCurrent);
    await importScheme(pow, submitted, wake, readScope);
    if (!(await schemeExists(PW.YEMAN, readScope))) {
      throw new Error('野蛮系统电源方案恢复失败：导入后仍未在系统电源列表中找到该方案');
    }
    await assertPowerSchemeSelectionCurrent(isCurrent);
    requireSleepPowerAdmission(submitted);
    if (submitted.pcieAdmission) {
      await ensurePcieLinkSavings(submitted.pcieAdmission)
        .catch(error => console.warn('PCIe power savings after plan import:', error));
    }
  }
  await ensureYemanSchemePersonality(isCurrent, wake, readScope);
  await assertPowerSchemeSelectionCurrent(isCurrent);
}
export async function setOverlay(guid: string, submitted?: SleepPowerWrite): Promise<void> {
  const args = ['/overlaysetactive', guid];
  const r = submitted ? await runSleepPowerCommand(args, 30000, submitted) : await shell.run('powercfg', args);
  if (r.exitCode !== 0) {
    throw new Error(`powercfg /overlaysetactive ${guid} 失败：${(r.stderr || r.stdout).trim() || 'exit ' + r.exitCode}`);
  }
}
export async function setAcValueIndex(subGroup: string, setting: string, value: string, scheme?: string, options: BootPreferenceWrite = {}, admission?: ShellIntentAdmission): Promise<RunResult> {
  return await shell.run('powercfg', ['/setacvalueindex', scheme ?? PW.YEMAN, subGroup, setting, value],30000, undefined, admission, options.bootContext);
}
export async function setDcValueIndex(subGroup: string, setting: string, value: string, scheme?: string, options: BootPreferenceWrite = {}, admission?: ShellIntentAdmission): Promise<RunResult> {
  return await shell.run('powercfg', ['/setdcvalueindex', scheme ?? PW.YEMAN, subGroup, setting, value],30000, undefined, admission, options.bootContext);
}
async function hasBatteryDevice(): Promise<boolean> {
  if (powerSourceBatteryPresent.value === null) await refreshPowerSourceSnapshot();
  return powerSourceBatteryPresent.value === true;
}
async function setPowerValueIndex(ac: boolean, subGroup: string, setting: string, value: string, submitted: SleepPowerWrite): Promise<void> {
  const result = await runSleepPowerCommand([ac ? '/setacvalueindex' : '/setdcvalueindex', PW.YEMAN, subGroup, setting, value], 30000, submitted);
  if (result.exitCode !== 0) {
    throw new Error(`powercfg ${ac ? '/setacvalueindex' : '/setdcvalueindex'} 失败：${(result.stderr || result.stdout).trim() || `exit ${result.exitCode}`}`);
  }
}
async function setPowerValueIndexBestEffort(ac: boolean, subGroup: string, setting: string, value: string): Promise<void> {
  try {
    // Use the same native registry/power-policy fallback as CPU batches.
    // Core-mode and active-core writes must not lose silently on machines
    // whose PowerSchemes registry ACL rejects direct value writes.
    await applyPowerValueBatch(ac, [[setting, Number(value)]]);
  } catch {
    // CPU/大小核心等写入类参数：单条失败静默忽略，不阻断后续参数。
  }
}
export async function getActiveScheme(wake?: Pick<WakeSchemeAttempt, 'read'>): Promise<string> {
  // 优先 native PowerGetActiveScheme API（毫秒级、纯 GUID、无中文文案解析）；
  // 兜底 powercfg /getactivescheme 子进程（旧 exe 兼容）。
  try {
    const g = await readSchemeStep(wake, signal => invoke<string>('power.activeScheme', {}, { signal }));
    if (typeof g === 'string' && /^[0-9a-fA-F-]{36}$/.test(g)) return g.toLowerCase();
  } catch {
    /* → powercfg 兜底 */
  }
  const r = await readSchemeStep(wake, () => shell.run('powercfg', ['/getactivescheme']));
  const m = (r.stdout || '').match(/GUID:\s*([0-9a-fA-F\-]+)/);
  return m ? m[1].toLowerCase() : '';
}

// A selected scheme and its remembered owner commit on the same queue as broadcasts.
// Queue callbacks call only the unsafe implementation, never another queued entry.
async function assertPowerSchemeSelectionCurrent(isCurrent?: () => Promise<boolean>): Promise<void> {
  if (isCurrent && !(await isCurrent())) throw new Error('电源方案请求已失效');
}

function selectedPowerSchemeBase(key: SchemeKey): string {
  if (!SCHEMES.some((scheme) => scheme.key === key)) throw new Error('未知电源方案：' + String(key));
  return key === 'yeman' ? PW.YEMAN : PW.WIN_BAL;
}

function captureSchemeSelectionPower() {
  const origin = getSharedPowerLifecycle();
  const scope = sharedPowerWriteScope(origin), binding = wakeSchemePublicationBinding(origin);
  if (!scope || !binding) return null;
  const submitted = captureSleepPowerWrite({ publicationBinding: binding, powerAdmission: {
    expectedPowerGeneration: scope[0], expectedPowerSuspendSerial: scope[1], expectedPowerNotificationSequence: scope[2],
  } });
  const current = () => {
    const state = getSharedPowerLifecycle();
    return state?.known === true && !state.scopeReadbackPending && sharedPowerOperationKey(state) === binding.key;
  };
  return { scope, binding, submitted, current };
}

async function activatePublishedScheme(guid: string,
  power: Pick<NonNullable<ReturnType<typeof captureSchemeSelectionPower>>, 'scope' | 'binding' | 'submitted'>,
  isCurrent: () => Promise<boolean>, wake: WakeSchemeAttempt, allowLegacy: boolean): Promise<void> {
  await assertPowerSchemeSelectionCurrent(isCurrent);
  try {
    await setActiveSchemeForPowerScope(guid, power.scope, power.binding.revision);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!allowLegacy || !/^unknown(?::| command:)\s*power\.setActiveScheme$/i.test(message.trim())) throw error;
    await setActiveScheme(guid, isCurrent, power.submitted, wake);
  }
  await assertPowerSchemeSelectionCurrent(isCurrent);
}

async function switchSchemeUnsafe(key: SchemeKey, power: NonNullable<ReturnType<typeof captureSchemeSelectionPower>>,
  isCurrent: () => Promise<boolean>, readScope?: Pick<WakeSchemeAttempt, 'read'>, memoryPower?: SchemeMemoryPower,
  allowLegacyActivation = !readScope): Promise<void> {
  const { submitted } = power;
  const check = () => assertPowerSchemeSelectionCurrent(isCurrent);
  const wake: WakeSchemeAttempt = {
    submitted,
    async read(work) { await check(); const value = await readSchemeStep(readScope, work); await check(); return value; },
    async write(work) { await check(); const value = await work(); await check(); return value; },
  };
  await assertPowerSchemeSelectionCurrent(isCurrent);
  const base = selectedPowerSchemeBase(key);
  if (key === 'yeman') {
    await ensureYemanScheme(isCurrent, submitted, wake);
  } else if (!(await schemeExists(base, wake))) {
    throw new Error('标准平衡电源方案不存在，无法切换所选电源方案');
  }
  await activatePublishedScheme(base, power, isCurrent, wake, allowLegacyActivation);
  if (await getActiveScheme(wake) !== base) throw new Error('切换电源方案后基方案未生效');
  if (key !== 'yeman') {
    if (key !== 'bal') await new Promise((resolve) => setTimeout(resolve, 400));
    await assertPowerSchemeSelectionCurrent(isCurrent);
    await setOverlay(key === 'besteff' ? PW.OV_EFF : key === 'bestperf' ? PW.OV_PERF : PW.OV_NONE, submitted);
    if (await getActiveScheme(wake) !== base) throw new Error('切换电源方案后基方案未生效');
  }
  await assertPowerSchemeSelectionCurrent(isCurrent);
  if (key === 'yeman') await rememberYemanScheme('yeman', memoryPower);
  else await rememberManualScheme(key, base, memoryPower);
  await check();
  // The compatibility hook performs no writes; structured memory is committed above.
  const tag = key === 'yeman' ? 'YeMan' : key === 'besteff' ? 'BestEfficiency' : key === 'bestperf' ? 'BestPerformance' : 'Balanced';
  try { await savePower('scheme', tag); } catch { /* scheme and structured memory are already committed */ }
  await check();
}

// Explicit selection preserves the existing switchScheme(key) call contract.
export function switchScheme(key: SchemeKey): Promise<void> {
  const memoryPower = captureSharedPowerPublicationPermit();
  const power = captureSchemeSelectionPower();
  if (!power || !memoryPower) return Promise.reject(new Error('电源方案请求缺少公共电源准入'));
  const run = powerSchemeEnsureQueue.then(() => switchSchemeUnsafe(key, power, async () => memoryPower.current(), undefined, memoryPower));
  powerSchemeEnsureQueue = run.catch(() => {});
  return run;
}

// AC/DC and per-game callers supply their projected choice and a generation guard.
// Matching memory + active base avoids replaying activation/overlay. It is not an
// overlay readback: Windows currently exposes no such receipt through this bridge.
export function ensureSelectedPowerScheme(key: SchemeKey = 'yeman', isCurrent?: () => Promise<boolean>,
  readScope?: Pick<WakeSchemeAttempt, 'read'>, originalPower?: SchemeMemoryPower): Promise<void> {
  const power = captureSchemeSelectionPower();
  if (!power || originalPower && (!originalPower.current() || originalPower.operationKey !== power.binding.key ||
      originalPower.wire.powerPublicationRevision !== power.binding.revision ||
      originalPower.wire.powerScope.some((value, index) => value !== power.scope[index])))
    return Promise.reject(new Error('电源方案请求缺少公共电源准入'));
  const retired = new AbortController();
  const settingsGeneration = getSettingsGeneration();
  const powerCurrent = () => !retired.signal.aborted && power.current() &&
    originalPower?.current() !== false && getSharedPowerLifecycle()?.publicationRevision === power.binding.revision &&
    getSettingsGeneration() === settingsGeneration;
  const memoryPower: SchemeMemoryPower = {
    operationKey: power.binding.key,
    wire: { powerScope: power.scope, powerPublicationRevision: power.binding.revision },
    current: powerCurrent,
  };
  const stop = onSharedPowerLifecycle(() => {
    if (!powerCurrent()) retired.abort(new Error('电源方案请求已失效'));
  }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
  const current = async () => {
    if (!powerCurrent() || (isCurrent && !(await isCurrent()))) return false;
    return powerCurrent();
  };
  const scopedRead: Pick<WakeSchemeAttempt, 'read'> = {
    read: work => readSchemeStep(readScope, async signal => {
      const cancelled = retired.signal;
      cancelled.throwIfAborted();
      signal?.throwIfAborted();
      const controller = new AbortController();
      const cancelPower = () => controller.abort(cancelled.reason);
      const cancelCaller = () => controller.abort(signal?.reason);
      const active = controller.signal;
      let abort!: () => void;
      const ended = new Promise<never>((_, reject) => {
        abort = () => reject(active.reason);
        active.addEventListener('abort', abort, { once: true });
      });
      cancelled.addEventListener('abort', cancelPower, { once: true });
      signal?.addEventListener('abort', cancelCaller, { once: true });
      try {
        const value = await Promise.race([ended, Promise.resolve().then(() => {
          active.throwIfAborted();
          return work(active);
        })]);
        active.throwIfAborted();
        return value;
      } finally {
        cancelled.removeEventListener('abort', cancelPower);
        signal?.removeEventListener('abort', cancelCaller);
        active.removeEventListener('abort', abort);
      }
    }),
  };
  const run = powerSchemeEnsureQueue.then(async () => {
    await assertPowerSchemeSelectionCurrent(current);
    const base = selectedPowerSchemeBase(key);
    const remembered = await readRememberedPowerSchemeForPublication(scopedRead, memoryPower);
    const active = await getActiveScheme(scopedRead);
    if (!isGuid(active)) throw new Error('无法确认当前活动电源方案');
    await assertPowerSchemeSelectionCurrent(current);
    const sameSelection = key === 'yeman'
      ? remembered?.guid === base && (remembered.mode === 'yeman' || remembered.mode === 'auto')
      : remembered?.mode === 'manual' && remembered.selectedKey === key &&
        remembered.guid === base && (remembered.selectedGuid ?? remembered.guid) === base;
    if (sameSelection && active === base) {
      if (remembered?.mode === 'auto') {
        await assertPowerSchemeSelectionCurrent(current);
        await rememberYemanScheme('yeman', memoryPower);
        await assertPowerSchemeSelectionCurrent(current);
      }
      return;
    }
    await switchSchemeUnsafe(key, power, current, scopedRead, memoryPower, !readScope);
  }).finally(stop);
  powerSchemeEnsureQueue = run.catch(() => {});
  return run;
}

// 一组 CPU 电源参数通过 native Power API 逐项下发；native 会先解除处理器
// 子组的隐藏属性，失败项再尝试写入正确的 scheme/setting 注册表路径。
// Windows/OEM 对不同核心类别的支持可能不同，native 返回的单项失败仍按
// 原兼容策略继续；整批 IPC/电源租约拒绝则必须上抛，不能将未执行记为成功。
async function applyPowerValueBatch(ac: boolean, entries: Array<[string, number]>, powerScope?: SharedPowerWriteScope, powerPublicationRevision?: number): Promise<void> {
  if (entries.length === 0) return;
  await registry.writePowerBatch(
    PW.YEMAN,
    PW.SUB,
    ac ? 'ACSettingIndex' : 'DCSettingIndex',
    entries.map(([setting, value]) => ({ setting, value: Math.trunc(value) })),
    powerScope,
    powerPublicationRevision,
  );
}

// 自动性能组合应用用户保存的 CPU 挡位时必须是严格事务：主类 CPU 参数失败、
// 睡眠/唤醒写入门禁拒绝或回读不一致都要向上抛出，让性能调度队列重试或报告失败。
// 第 1/2 类处理器与节流设置在部分旧平台上不存在，仍按可选能力处理。
const OPTIONAL_CPU_PROFILE_SETTINGS = new Set<string>([
  PW.G_SCHED2,
  PW.G_SCHED3,
  PW.G_FREQ2,
  PW.G_FREQ3,
  PW.G_MIN2,
  PW.G_MIN3,
  PW.G_THROT,
]);

async function applyPowerValueBatchStrict(ac: boolean, entries: Array<[string, number]>, power?: CpuPowerAdmission['power']): Promise<void> {
  if (entries.length === 0) return;
  const result = await registry.writePowerBatch(
    PW.YEMAN,
    PW.SUB,
    ac ? 'ACSettingIndex' : 'DCSettingIndex',
    entries.map(([setting, value]) => ({ setting, value: Math.trunc(value) })),
    power?.scope,
    power?.publication,
  );
  const requiredFailures = (result.failed || []).filter(
    (failure) => !OPTIONAL_CPU_PROFILE_SETTINGS.has(failure.setting) || ![2, 50, 1168].includes(failure.code),
  );
  if (!result.ok && (result.failed || []).length === 0) {
    throw new Error(`CPU 挡位参数写入失败（${ac ? 'AC' : 'DC'}）：native 未返回失败项`);
  }
  if (requiredFailures.length > 0) {
    const detail = requiredFailures
      .map((failure) => `${failure.setting}:${failure.code}`)
      .join(', ');
    throw new Error(`CPU 挡位参数写入失败（${ac ? 'AC' : 'DC'}）：${detail}`);
  }
}

function cpuProfileSideValues(p: PowerParams, side: 'ac' | 'dc') {
  return side === 'ac'
    ? { freq: p.acFreq, turbo: p.acTurbo, aggr: p.acAggr }
    : { freq: p.dcFreq, turbo: p.dcTurbo, aggr: p.dcAggr };
}

class CpuProfileReadbackMismatchError extends Error {
  constructor(side: 'ac' | 'dc', detail: string) {
    super(`CPU 挡位回读不一致（${side.toUpperCase()}）：${detail}`);
    this.name = 'CpuProfileReadbackMismatchError';
  }
}

async function verifyCpuProfilePowerParams(p: PowerParams, side: 'ac' | 'dc'): Promise<void> {
  const expected = cpuProfileSideValues(p, side);
  const ac = side === 'ac';
  const actual = await readPowerParams();
  if (!actual) throw new Error(`CPU 挡位回读失败（${side.toUpperCase()}）`);
  const actualSide = cpuProfileSideValues(actual, side);
  const mismatches: string[] = [];
  if (actualSide.freq !== expected.freq) mismatches.push(`主频 ${actualSide.freq}/${expected.freq}`);
  if (actualSide.turbo !== expected.turbo) mismatches.push(`睿频 ${actualSide.turbo}/${expected.turbo}`);
  if (actualSide.aggr !== expected.aggr) mismatches.push(`积极性 ${actualSide.aggr}/${expected.aggr}`);

  const expectedMinState = Math.max(0, Math.min(100, Math.round(expected.aggr)));
  const minState = await readSchemeIndex(PW.G_MIN1, '', ac);
  if (minState !== expectedMinState) mismatches.push(`最小状态 ${minState}/${expectedMinState}`);
  const maxState = await readSchemeIndex(PW.G_MAXSTATE, '', ac);
  if (maxState !== 100) mismatches.push(`最大状态 ${maxState}/100`);
  const throttle = await readSchemeIndex(PW.G_THROT, '', ac);
  const expectedThrottle = throttleForFrequency(expected.freq);
  if (throttle != null && throttle !== expectedThrottle) {
    mismatches.push(`节流 ${throttle}/${expectedThrottle}`);
  }
  if (mismatches.length > 0) {
    throw new CpuProfileReadbackMismatchError(side, mismatches.join('，'));
  }
}

// Windows/OEM 在 /setactive 后可能需要一个很短的时间把新 CPU 参数装载到
// 活动策略。固定档位保存只对“写入成功但回读暂时不一致”做有限重试，避免把
// 浮动控制器的尾随写入误报成硬件故障；其他写入错误仍立即向上抛出。
const CPU_PROFILE_READBACK_RETRY_DELAYS_MS = [0, 160, 360] as const;

// 自动模式的固定 CPU 挡位必须与 CPU 页面保存值完全一致。这里只写当前供电侧，
// 避免 AC 档位覆盖尚未激活的 DC 组合（反之亦然）；模板脚本仅由“重置挡位”调用。
export async function applyCpuProfilePowerParams(p: PowerParams, side: 'ac' | 'dc'): Promise<void> {
  const values = cpuProfileSideValues(p, side);
  const scheduler = sliderAggrToWindowsValue(values.aggr);
  const minState = Math.max(0, Math.min(100, Math.round(values.aggr)));
  const entries: Array<[string, number]> = [
    [PW.G_MAXSTATE, 100],
    [PW.G_SCHED1, scheduler],
    [PW.G_SCHED2, scheduler],
    [PW.G_SCHED3, scheduler],
    [PW.G_TURBO, values.turbo ? 2 : 0],
    [PW.G_FREQ1, values.freq],
    [PW.G_FREQ2, values.freq],
    [PW.G_FREQ3, values.freq],
    [PW.G_THROT, throttleForFrequency(values.freq)],
    [PW.G_MIN1, minState],
    [PW.G_MIN2, minState],
    [PW.G_MIN3, minState],
  ];
  for (let attempt = 0; attempt < CPU_PROFILE_READBACK_RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, CPU_PROFILE_READBACK_RETRY_DELAYS_MS[attempt]);
      });
    }
    try {
      await applyPowerValueBatchStrict(side === 'ac', entries);
      await setActiveScheme(PW.YEMAN);
      await verifyCpuProfilePowerParams(p, side);
      return;
    } catch (error) {
      if (!(error instanceof CpuProfileReadbackMismatchError) ||
          attempt === CPU_PROFILE_READBACK_RETRY_DELAYS_MS.length - 1) {
        throw error;
      }
    }
  }
}

// 应用 CPU 调度参数（对齐 HTA pw_applyNow：setac/dcvalueindex 全量下发）
// ⚠️ 台式机无电池时 DC 写入会失败，已用 try-catch 静默忽略——不影响 AC 下发。
export async function applyPowerParams(p: PowerParams): Promise<boolean> {
  const applyAc = !p.sides || p.sides.includes('ac');
  const applyDc = !p.sides || p.sides.includes('dc');
  const acThrot = p.acThrottle ?? throttleForFrequency(p.acFreq);
  const dcThrot = p.dcThrottle ?? throttleForFrequency(p.dcFreq);
  // A low frequency target must not leave boost enabled. Otherwise AMD may
  // still boost well above the PROCFREQMAX value.
  const acTurbo = p.acFreq > 0 && p.acFreq <= 2000 ? 0 : (p.acTurbo ? 2 : 0);
  const dcTurbo = p.dcFreq > 0 && p.dcFreq <= 2000 ? 0 : (p.dcTurbo ? 2 : 0);
  const acSched = sliderAggrToWindowsValue(p.acAggr);
  const dcSched = sliderAggrToWindowsValue(p.dcAggr);

  // ── 隐藏联动：最小处理器状态（3 个 GUID，AC+DC 各写） ──
  // ① 默认跟随最大主频：freqToMinState()（0/不限制→50，0–5000 线性，≥5000→50 封顶）
  // ② 积极性 ≥90 时联动：最小CPU = max(积极性%, 最大主频派生值)。
  //    积极性≥90 恒大于封顶50%的派生值，故等效为 最小CPU = 积极性%（90→90%、100→100%），
  //    即「5GHz+积极性90 → 听积极性」；积极性<90 仅走最大主频派生。AC/DC 各算各的。
  const acMinState = p.acMinState ?? Math.max(0, Math.min(100, Math.round(p.acAggr)));
  const dcMinState = p.dcMinState ?? Math.max(0, Math.min(100, Math.round(p.dcAggr)));
  // 三类处理器必须写入同一个联动值。只写主类/第 1 类会留下第 2 类旧值，
  // 在自动浮动、手动调节或 AC/DC 切换后表现为 CPU 主频不跟随。
  const MIN_STATE_GUIDS = [PW.G_MIN1, PW.G_MIN2, PW.G_MIN3];
  const SCHED_GUIDS = [PW.G_SCHED1, PW.G_SCHED2, PW.G_SCHED3];
  const restoreMaxState = p.restoreMaxState !== false;
  let changed = false;

  // AC 写入（台式机必定成功）—— 调度/联动全部拼进同一条脚本，一次 shell.run 下发
  if (applyAc) {
    const entries: Array<[string, number]> = [
    ...(restoreMaxState ? [[PW.G_MAXSTATE, 100] as [string, number]] : []),
    ...SCHED_GUIDS.map((g) => [g, acSched] as [string, number]),
      [PW.G_TURBO, acTurbo],
      [PW.G_FREQ1, p.acFreq],
      [PW.G_FREQ2, p.acFreq],
      [PW.G_FREQ3, p.acFreq],
    ...MIN_STATE_GUIDS.map((g) => [g, acMinState] as [string, number]),
    ];
    changed ||= entries.length > 0;
    await applyPowerValueBatch(true, entries);
    changed = true;
    await applyOptionalPowerValue(true, PW.G_THROT, acThrot);
  }
  // DC 写入（台式机无电池时会失败 → 静默忽略）
  if (applyDc) {
    const entries: Array<[string, number]> = [
      ...(restoreMaxState ? [[PW.G_MAXSTATE, 100] as [string, number]] : []),
      ...SCHED_GUIDS.map((g) => [g, dcSched] as [string, number]),
      [PW.G_TURBO, dcTurbo],
      [PW.G_FREQ1, p.dcFreq],
      [PW.G_FREQ2, p.dcFreq],
      [PW.G_FREQ3, p.dcFreq],
      ...MIN_STATE_GUIDS.map((g) => [g, dcMinState] as [string, number]),
    ];
    changed ||= entries.length > 0;
    await applyPowerValueBatch(false, entries);
    changed = true;
    await applyOptionalPowerValue(false, PW.G_THROT, dcThrot);
  }
  return changed;
}

// CPU 主频(MHz) → 最小处理器状态 联动值（隐藏，无极线性映射）
//   0(不限制) → 50；≥5000 → 50：两端都封顶 50%，最小状态最高就是 50%，不允许 CPU 永不降频
//   0–5000：线性 freq/100（100→1, 1000→10, 3000→30, 4900→49），下限 1
// Manual CPU controls and CPU floating share the native batch path. It performs
// the same per-setting writes while also unlocking hidden processor settings.
export interface CpuPowerAdmission {
  /** Original publication for all CPU batches in this request. */
  power?: { scope: SharedPowerWriteScope; publication: number };
  /** Synchronous cached ownership, not a filesystem/device verification. */
  isCurrent?: () => boolean;
  /** Zero explicitly permits unlimited; a finite selection cannot send zero. */
  maxMHz?: number;
}
export function applyManualPowerParams(p: PowerParams, admission?: CpuPowerAdmission): Promise<boolean> {
  return applyCpuPowerParams(p, admission);
}
async function applyCpuPowerParams(p: PowerParams, admission: CpuPowerAdmission = {}): Promise<boolean> {
  p = { ...p, ...(p.sides ? { sides: [...p.sides] } : {}) };
  const sides = p.sides ?? ['ac', 'dc'];
  if (!sides.length || sides.some(side => side !== 'ac' && side !== 'dc') || new Set(sides).size !== sides.length)
    throw new Error('CPU 供电侧无效');
  if (admission.maxMHz !== undefined && (!Number.isFinite(admission.maxMHz) || admission.maxMHz < 0))
    throw new Error('CPU 上限无效');
  for (const side of sides) {
    const freq = side === 'ac' ? p.acFreq : p.dcFreq, aggr = side === 'ac' ? p.acAggr : p.dcAggr;
    const min = side === 'ac' ? p.acMinState : p.dcMinState, turbo = side === 'ac' ? p.acTurbo : p.dcTurbo;
    if (!Number.isInteger(freq) || freq < 0 || freq > 10000 || !Number.isFinite(aggr) || aggr < 0 || aggr > 100 || typeof turbo !== 'boolean' ||
        min !== undefined && (!Number.isFinite(min) || min < 0 || min > 100) ||
        admission.maxMHz && (freq === 0 || freq > admission.maxMHz)) throw new Error('CPU 参数无效或超过用户选择的上限');
  }
  if (admission.isCurrent?.() === false) return false;
  const applyAc = !p.sides || p.sides.includes('ac');
  const applyDc = !p.sides || p.sides.includes('dc');
  const acThrot = p.acThrottle ?? throttleForFrequency(p.acFreq);
  const dcThrot = p.dcThrottle ?? throttleForFrequency(p.dcFreq);
  const acSched = sliderAggrToWindowsValue(p.acAggr);
  const dcSched = sliderAggrToWindowsValue(p.dcAggr);
  const acTurbo = p.acFreq > 0 && p.acFreq <= 2000 ? 0 : p.acTurbo ? 2 : 0;
  const dcTurbo = p.dcFreq > 0 && p.dcFreq <= 2000 ? 0 : p.dcTurbo ? 2 : 0;
  const acMinState = p.acMinState ?? Math.max(0, Math.min(100, Math.round(p.acAggr)));
  const dcMinState = p.dcMinState ?? Math.max(0, Math.min(100, Math.round(p.dcAggr)));
  const minStates = [PW.G_MIN1, PW.G_MIN2, PW.G_MIN3];
  const schedulers = [PW.G_SCHED1, PW.G_SCHED2, PW.G_SCHED3];

  async function writeSide(ac: boolean, entries: Array<[string, number]>): Promise<void> {
    await applyPowerValueBatchStrict(ac, entries, admission.power);
  }

  if (applyAc) {
    await writeSide(true, [
      ...schedulers.map((setting) => [setting, acSched] as [string, number]),
      [PW.G_TURBO, acTurbo],
      [PW.G_FREQ1, p.acFreq],
      [PW.G_FREQ2, p.acFreq],
      [PW.G_FREQ3, p.acFreq],
      [PW.G_THROT, acThrot],
      ...minStates.map((setting) => [setting, acMinState] as [string, number]),
    ]);
  }
  if (applyDc) {
    if (admission.isCurrent?.() === false) return false;
    // A desktop may have no DC policy. Still attempt every DC write, but do
    // not turn a valid AC update into a failed manual operation.
    await writeSide(false, [
      ...schedulers.map((setting) => [setting, dcSched] as [string, number]),
      [PW.G_TURBO, dcTurbo],
      [PW.G_FREQ1, p.dcFreq],
      [PW.G_FREQ2, p.dcFreq],
      [PW.G_FREQ3, p.dcFreq],
      [PW.G_THROT, dcThrot],
      ...minStates.map((setting) => [setting, dcMinState] as [string, number]),
    ]);
  }
  return admission.isCurrent?.() !== false && (applyAc || applyDc);
}

// Floating uses the same full per-setting packet. A required write/lease failure
// must reach its existing backoff instead of marking a failed CPU trial applied.
// Unsupported secondary classes and throttle keep their original optional status.
export function applyFloatPowerParams(p: PowerParams, admission?: CpuPowerAdmission): Promise<boolean> {
  return applyCpuPowerParams(p, admission);
}

export function freqToMinState(freqMhz: number): number {
  if (freqMhz <= 0) return 50; // 0 = 不限制 → 最小状态 50（CPU 仍可降到约一半频率）
  if (freqMhz >= 5000) return 50; // 高频段也封顶 50%，不让最小状态飙到 100%（避免 CPU 永不降频）
  return Math.round(freqMhz / 100); // 0–5000 线性（100→1 … 4900→49），下限 1
}

// 大小核心调度（对齐 HTA pw_applyMode）
//   大核为主=core4/hetero2/short2；仅大核=core3/hetero1/short1；仅小核=core2/hetero3/short3
export type CoreMode = 'big' | 'only-big' | 'small' | 'only-small';
const CORE_MAP: Record<CoreMode, [number, number, number]> = {
  big: [4, 2, 2],
  // Standard parking; prefer efficient processors for long and short threads.
  small: [0, 4, 4],
  'only-big': [3, 1, 1],
  'only-small': [2, 3, 3],
};
export async function setCoreMode(mode: CoreMode): Promise<void> {
  const [core, hetero, shortRun] = CORE_MAP[mode];
  const S = PW.SUB;
  // AC 写入（必定成功）
  await setPowerValueIndexBestEffort(true, S, PW.G_CORE, String(core));
  await setPowerValueIndexBestEffort(true, S, PW.G_HETERO, String(hetero));
  await setPowerValueIndexBestEffort(true, S, PW.G_SHORT, String(shortRun));
  // DC 写入（台式机无电池时静默失败）
  await setPowerValueIndexBestEffort(false, S, PW.G_CORE, String(core));
  await setPowerValueIndexBestEffort(false, S, PW.G_HETERO, String(hetero));
  await setPowerValueIndexBestEffort(false, S, PW.G_SHORT, String(shortRun));
}

// AC/DC 分离的大小核心调度写入（满足 UI 双排控制）
export async function setCoreModeAc(mode: CoreMode): Promise<void> {
  const [core, hetero, shortRun] = CORE_MAP[mode];
  const S = PW.SUB;
  await setPowerValueIndexBestEffort(true, S, PW.G_CORE, String(core));
  await setPowerValueIndexBestEffort(true, S, PW.G_HETERO, String(hetero));
  await setPowerValueIndexBestEffort(true, S, PW.G_SHORT, String(shortRun));
}
export async function setCoreModeDc(mode: CoreMode): Promise<void> {
  const [core, hetero, shortRun] = CORE_MAP[mode];
  const S = PW.SUB;
  await setPowerValueIndexBestEffort(false, S, PW.G_CORE, String(core));
  await setPowerValueIndexBestEffort(false, S, PW.G_HETERO, String(hetero));
  await setPowerValueIndexBestEffort(false, S, PW.G_SHORT, String(shortRun));
}
export async function setCoreModeForPowerScope(side: 'ac' | 'dc', mode: CoreMode, powerScope: SharedPowerWriteScope, powerPublicationRevision?: number): Promise<void> {
  const [core, hetero, shortRun] = CORE_MAP[mode];
  const entries = [
    { setting: PW.G_CORE, value: core },
    { setting: PW.G_HETERO, value: hetero },
    { setting: PW.G_SHORT, value: shortRun },
  ];
  const result = await registry.writePowerBatch(PW.YEMAN, PW.SUB,
    side === 'ac' ? 'ACSettingIndex' : 'DCSettingIndex', entries, powerScope, powerPublicationRevision, true);
  if (result?.ok !== true || result.written !== entries.length || result.verified !== true ||
      !Array.isArray(result.failed) || result.failed.length !== 0) {
    throw new Error(`大小核调度参数未完整写入或未通过读回（${side.toUpperCase()}）`);
  }
}
// 读取当前大小核心调度模式（AC 或 DC）；读取不到/非标准组合返回 null
export async function readCoreMode(ac: boolean): Promise<CoreMode | null> {
  const core = await readSchemeIndex(PW.G_CORE, '', ac);
  const hetero = await readSchemeIndex(PW.G_HETERO, '', ac);
  const shortRun = await readSchemeIndex(PW.G_SHORT, '', ac);
  if (core == null || hetero == null || shortRun == null) return null;
  for (const mode of Object.keys(CORE_MAP) as CoreMode[]) {
    const [c, h, s] = CORE_MAP[mode];
    if (c === core && h === hetero && s === shortRun) return mode;
  }
  return null;
}

// ── 活动核心数（Core Parking，对齐 调节CPU核心数量.md） ──
// 原理：把「最小核心数%」与「最大核心数%」锁成同一值 = 锁死活动核心数（min=max 锁定法）。
// 百分比 = 想要的活动核心数 × 100 ÷ 物理核心总数（去 SMT，整数除法）。1=仅 1 核，total=全开。
// 统一 AC/DC 写入（台式机无电池时 DC 静默忽略）；仅写当前野蛮方案（与其它电源参数一致）。
export async function readPhysicalCores(): Promise<number> {
  // 物理核心数 = 各插槽 NumberOfCores 之和（去 SMT/超线程）。
  // 例：9950X = 16 物理核（SMT 开时逻辑线程为 32，此处只取物理核）。
  // 优先 native GetLogicalProcessorInformation（毫秒级）；兜底 WMI。
  const si = await nativeSysInfo();
  if (si && Number.isFinite(si.physicalCores) && si.physicalCores >= 1) return si.physicalCores;
  // 返回纯数字（ASCII），不依赖中文解码，无乱码风险。
  try {
    const r = await shell.run('powershell', [
      '-NoProfile',
      '-Command',
      '(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum',
    ]);
    const n = parseInt((r.stdout || '').trim(), 10);
    if (Number.isFinite(n) && n >= 1) return n;
  } catch {
    /* → 0 */
  }
  return 0; // 检测不到 → 0（UI 据此禁用滑块，绝不用默认值误写）
}

export async function setActiveCoreCount(count: number, total: number): Promise<void> {
  if (total < 1) return;
  const c = Math.max(1, Math.min(total, Math.round(count)));
  // 百分比下限 1（避免锁成 0 核导致系统冻结），上限 100（全核心）
  const pct = Math.max(1, Math.min(100, Math.round((c * 100) / total)));
  const S = PW.SUB;
  await setPowerValueIndexBestEffort(true, S, PW.G_MINCORE, String(pct));
  await setPowerValueIndexBestEffort(true, S, PW.G_MAXCORE, String(pct));
  await setPowerValueIndexBestEffort(false, S, PW.G_MINCORE, String(pct));
  await setPowerValueIndexBestEffort(false, S, PW.G_MAXCORE, String(pct));
}

export async function readActiveCoreCount(total: number): Promise<number | null> {
  if (total < 1) return null;
  // 仅读最小核心数%（AC，DC 读不到回退 AC）；若 min=max 锁定则它即活动核心数百分比
  const pct = (await readSchemeIndex(PW.G_MINCORE, '', true)) ?? (await readSchemeIndex(PW.G_MINCORE, '', false));
  if (pct == null) return null;
  const c = Math.max(1, Math.min(total, Math.round((pct * total) / 100)));
  return c;
}

// ── 超线程 / SMT（native 进程内 GetLogicalProcessorInformation 实时检测，合并进 CPU 页检测批）──
// 与「活动核心数」(Core Parking，运行时 powercfg) 正交：SMT 是启动层 bcdedit numproc，需重启生效。
export interface SmtInfo {
  liveOn: boolean; // 当前运行态（真实检测，免提权）
  configOn: boolean | null; // 下次启动态（null=未知/需管理员读取 BCD 失败）
  physicalCores: number; // 物理核心数（去 SMT）
  logicalProcs: number; // 逻辑处理器数（含超线程）
  supported: boolean; // 拓扑数据通过 native 防御性校验
  supportReason?: string;
}
export async function readSmt(): Promise<SmtInfo | null> {
  try {
    const r = (await invoke('smt.get')) as any;
    if (r && typeof r === 'object') {
      const configOn = r.configOn === undefined || r.configOn === null ? null : !!r.configOn;
      return {
        liveOn: !!r.liveOn,
        configOn,
        physicalCores: Number(r.physicalCores) || 0,
        logicalProcs: Number(r.logicalProcs) || 0,
        supported: r.supported === true,
        supportReason: r.supportReason ? String(r.supportReason) : undefined,
      };
    }
  } catch {
    /* 检测失败 → null，UI 不显示、绝不误写 */
  }
  return null;
}
export async function setSmt(on: boolean): Promise<{
  ok: boolean; error?: string; info?: unknown; submitted?: boolean; partial?: boolean; outcomeUnknown?: boolean;
}> {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit?.current()) return { ok: false, error: '电源状态未确认，未提交 SMT 设置', submitted: false, partial: false, outcomeUnknown: false };
  try {
    const r = (await invoke('smt.set', { on, ...permit.wire })) as any;
    return {
      ok: !!(r && r.ok),
      error: r && r.error ? String(r.error) : undefined,
      info: r?.info,
      submitted: typeof r?.submitted === 'boolean' ? r.submitted : undefined,
      partial: typeof r?.partial === 'boolean' ? r.partial : undefined,
      outcomeUnknown: typeof r?.outcomeUnknown === 'boolean' ? r.outcomeUnknown : undefined,
    };
  } catch (e: any) {
    return { ok: false, error: e?.message ? String(e.message) : '调用失败', outcomeUnknown: true };
  }
}

// 读取当前野蛮方案的电源参数（注册表 HKLM\...\PowerSchemes\<YEMAN_GUID>\<SUB>\...）
// 只读 PW.YEMAN，不读活动方案——非野蛮方案的 CPU 调度参数可能不兼容/不可用
//
// ⚠️ 台式机无电池 → 电源方案没有 DCSettingIndex 注册表项（读写都会失败）。
// 策略：DC 读不到时回退到 AC 值；DC 写入失败时静默忽略（台式机不需要 DC）。
async function readSchemeIndex(guidSub: string, setting: string, ac: boolean, subGroup?: string): Promise<number | null> {
  // ⚠️ 关键：ACSettingIndex / DCSettingIndex 是 {guidSub} 这个 key 下的【值名】，不是子键！
  //   path 只拼到 {guidSub} 为止；值名作为第三参数传给 registry.read。
  //   native 层对 REG_DWORD 返回十进制整数（0xaf0→2800MHz, 0x12c0→4800MHz），无需再转进制。
  const sub = subGroup ?? PW.SUB;
  const path = `SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\${PW.YEMAN}\\${sub}\\${guidSub}`;
  const valueName = ac ? 'ACSettingIndex' : 'DCSettingIndex';
  try {
    const v = await registry.read('HKLM', path, valueName);
    // 值不存在 → native 返回 null（区别于真实值 0）
    if (v === null || v === undefined) {
      // DC 项在台式机上不存在 → 回退到 AC 值（台式机只有 AC 电源模式）
      if (!ac) return readSchemeIndex(guidSub, setting, true);
      return null;
    }
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  } catch {
    if (!ac) return readSchemeIndex(guidSub, setting, true);
    return null;
  }
}

export async function readPowerParams(): Promise<PowerParams | null> {
  try {
    // 只读 PW.YEMAN（野蛮方案）——不读活动方案
    const acFreq = (await readSchemeIndex(PW.G_FREQ1, '', true)) ?? 0;
    const dcFreq = (await readSchemeIndex(PW.G_FREQ1, '', false)) ?? 0;
    // 浮动关闭时必须恢复进入浮动前的最小处理器状态；三类写入始终
    // 使用同一目标值，因此读取主类即可作为恢复基线。
    const acMinState = await readSchemeIndex(PW.G_MIN1, '', true);
    const dcMinState = await readSchemeIndex(PW.G_MIN1, '', false);
    // 睿频：powercfg 值 0/1=关闭, 2=开启(推荐), 3=激进(AMD)
    const acTurboRaw = await readSchemeIndex(PW.G_TURBO, '', true);
    const dcTurboRaw = await readSchemeIndex(PW.G_TURBO, '', false);
    const acTurbo = acTurboRaw != null ? (acTurboRaw >= 2) : true; // 读不到默认开启
    const dcTurbo = dcTurboRaw != null ? (dcTurboRaw >= 2) : true;
    const acSchedReg = (await readSchemeIndex(PW.G_SCHED1, '', true)) ?? 0;
    const dcSchedReg = (await readSchemeIndex(PW.G_SCHED1, '', false)) ?? 0;
    return {
      acFreq: Math.max(0, acFreq),
      dcFreq: Math.max(0, dcFreq),
      ...(acMinState != null ? { acMinState } : {}),
      ...(dcMinState != null ? { dcMinState } : {}),
      acTurbo,
      dcTurbo,
      acAggr: windowsValueToSliderAggr(acSchedReg),
      dcAggr: windowsValueToSliderAggr(dcSchedReg),
    };
  } catch {
    return null;
  }
}

// 重制电源（四档，运行 TDP 下对应 VBS，VBS 内部静默调用 BAT 修改电源）
export const RESET_PROFILES = [
  { id: 'extreme', name: 'Extreme极致性能', sub: '猛吃CPU-注意过热', path: 'TDP\\Extreme.vbs' },
  { id: 'elite', name: 'Elite精睿性能', sub: '笔记本推荐', path: 'TDP\\Elite.vbs' },
  { id: 'turbo', name: 'Turbo高性能', sub: '掌机推荐', path: 'TDP\\Turbo.vbs' },
  { id: 'balanced', name: 'Performance平衡', sub: 'SteamDeck推荐', path: 'TDP\\Performance.vbs' },
] as const;
export async function runResetProfile(path: string): Promise<void> {
  // 用 cscript.exe（控制台模式）执行 VBS —— 不弹 GUI 对话框、无"内存资源不足"问题
  // VBS 内部 ws.Run "cmd /c ...bat", 0, True 静默调用 BAT 修改电源
  const resolved = /^[A-Za-z]:[\\/]/.test(path) ? path : join(PC_DIR, path);
  const result = await shell.run('cscript.exe', ['//nologo', resolved]);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr || result.stdout || `CPU 挡位脚本退出码 ${result.exitCode}`);
  }
}

/* =========================================================================
 *  RTSS 监控锁帧（对齐 HTA rtss_* 段）
 * ========================================================================= */
// Missing RTSS is optional at YMCC startup; installation failures are not.
class RtssNotInstalledError extends Error {}
let rtssDirCache: string | null = null;
type RtssProcessIdentity = { pid: number; name: string; path: string; processCreated: string };
function rtssValidatedProcessIdentities(reply: unknown, names: readonly string[]): RtssProcessIdentity[] | null {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
  const payload = reply as { known?: unknown; processes?: unknown; reason?: unknown; error?: unknown };
  if (payload.known !== true || !Array.isArray(payload.processes) || payload.processes.length > 256 ||
      (payload.reason !== undefined && typeof payload.reason !== 'string') ||
      (payload.error !== undefined && (typeof payload.error !== 'number' || !Number.isInteger(payload.error) || payload.error !== 0))) return null;
  const allowed = names.map(name => name.toLowerCase());
  const seen = new Set<number>();
  for (const row of payload.processes) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        !Number.isSafeInteger(row.pid) || row.pid <= 0 || row.pid > 0xffffffff || seen.has(row.pid) ||
        typeof row.name !== 'string' || typeof row.path !== 'string' ||
        typeof row.processCreated !== 'string' || !/^[0-9]+$/.test(row.processCreated) ||
        !/[1-9]/.test(row.processCreated) || row.processCreated.length > 64 ||
        row.processCreated.replace(/^0+/, '').length > 20 ||
        (row.processCreated.replace(/^0+/, '').length === 20 && row.processCreated.replace(/^0+/, '') > '18446744073709551615') ||
        row.path.length > 32767 || /[\x00-\x1f]/.test(row.path)) return null;
    const normalizedPath = row.path.split(String.fromCharCode(92)).join('/');
    if (!/^[A-Za-z]:\//.test(normalizedPath) && !/^\/\/[^/]+\/[^/]+\//.test(normalizedPath)) return null;
    const name = row.name.replace(/\.exe$/i, '').toLowerCase();
    const leaf = normalizedPath.split('/').pop()?.toLowerCase();
    if (!allowed.includes(name) || leaf !== name + '.exe') return null;
    seen.add(row.pid);
  }
  return payload.processes as RtssProcessIdentity[];
}
function requireRtssReadCurrent(isCurrent?: () => boolean): void {
  if (isCurrent?.() === false) throw Error('RTSS_LIMIT_READ_RETIRED');
}
function rtssFilePath(dir: string, relative: string): string {
  return `${dir.replace(/\//g, '\\').replace(/\\+$/, '')}\\${relative}`;
}
function rtssImageDirectory(image: string): string {
  const separator = image.lastIndexOf('\\');
  return image.slice(0, separator === 2 ? 3 : separator);
}
function probeRtssFile(path: string): Promise<boolean | undefined> {
  return fs.stat(path, { allowMissing: true }).then(
    result => result === null ? false : typeof result?.isFile === 'boolean' ? result.isFile : undefined,
    () => undefined,
  );
}

async function resolveRtssFromFiles(running: readonly RtssProcessIdentity[], isCurrent?: () => boolean): Promise<string | null | undefined> {
  const images = running.map(({ path }) => path.replace(/\//g, '\\'));
  let incomplete = false;
  const find = async (candidates: readonly string[]) => {
    for (const image of candidates) {
      requireRtssReadCurrent(isCurrent);
      const separator = image.lastIndexOf('\\');
      const found = await Promise.all([probeRtssFile(image), probeRtssFile(`${image.slice(0, separator + 1)}RTSSHooks64.dll`)]);
      requireRtssReadCurrent(isCurrent);
      if (found.every(Boolean)) return rtssImageDirectory(image);
      if (!found.includes(false)) incomplete = true;
    }
    return null;
  };
  const active = await find(images.filter(image => /^[A-Za-z]:\\/.test(image)));
  if (active) return active;

  const roots = await Promise.all(['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].map(name =>
    invoke<string | null>('env.get', { name }).catch(() => undefined),
  ));
  requireRtssReadCurrent(isCurrent);
  const isValidRoot = (root: unknown): root is string => typeof root === 'string' && /^[A-Za-z]:[\\/]/.test(root);
  const validRoots = roots.filter(isValidRoot);
  const found = await find(validRoots.map(root => `${root.replace(/\//g, '\\').replace(/\\+$/, '')}\\RivaTuner Statistics Server\\RTSS.exe`));
  // Failed directory or attribute reads are not proof of absence.
  return found ?? (incomplete || roots.some(root => root !== null && !isValidRoot(root)) ? undefined : null);
}
async function resolveRtssDir(ownerCurrent?: () => boolean): Promise<string> {
  requireRtssReadCurrent(ownerCurrent);
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) throw Error('RTSS_LIMIT_READ_RETIRED');
  const isCurrent = () => permit.current() && (!ownerCurrent || ownerCurrent());
  requireRtssReadCurrent(isCurrent);
  const cached = rtssDirCache;
  const probeCached = (dir: string) => Promise.all([
    probeRtssFile(rtssFilePath(dir, 'RTSS.exe')), probeRtssFile(rtssFilePath(dir, 'RTSSHooks64.dll')),
  ]);
  const cachedFiles = cached ? await probeCached(cached) : [];
  requireRtssReadCurrent(isCurrent);
  if (cached && cachedFiles.every(file => file === true)) return cached;
  let running: RtssProcessIdentity[] | null = null;
  try { running = rtssValidatedProcessIdentities(await proc.identities(['RTSS']), ['RTSS']); }
  catch { /* Native identity unknown; file/registry discovery remains available. */ }
  requireRtssReadCurrent(isCurrent);
  const fromFiles = await resolveRtssFromFiles(running || [], isCurrent);
  requireRtssReadCurrent(isCurrent);
  if (fromFiles) { rtssDirCache = fromFiles; return fromFiles; }
  const discovery = await invoke<{ known: boolean; directory: string }>('rtss.findRegisteredInstall', permit.wire, { timeoutMs: 5000 }).catch(() => null);
  requireRtssReadCurrent(isCurrent);
  const d = discovery?.known === true && typeof discovery.directory === 'string' && /^[A-Za-z]:\\/.test(discovery.directory) ? discovery.directory : '';
  if (d) { rtssDirCache = d; return d; }
  if (running === null || running.length !== 0 || discovery?.known !== true || discovery.directory !== '') throw new Error('RTSS 运行路径状态待确认，请稍后重试');
  // Registry discovery can outlast the original probe of a stopped install.
  const lateInstall = await resolveRtssFromFiles([], isCurrent);
  requireRtssReadCurrent(isCurrent);
  if (lateInstall) { rtssDirCache = lateInstall; return lateInstall; }
  // A previously validated portable path can become readable while discovery runs.
  if (cached) {
    const lateCachedFiles = await probeCached(cached);
    requireRtssReadCurrent(isCurrent);
    if (lateCachedFiles.every(file => file === true)) { rtssDirCache = cached; return cached; }
    if (cachedFiles.includes(undefined) || lateCachedFiles.includes(undefined)) throw new Error('RTSS 运行路径状态待确认，请稍后重试');
  }
  // Uncertain candidates prevent an absence verdict, not a verified fallback.
  if (fromFiles === undefined || lateInstall === undefined) throw new Error('RTSS 运行路径状态待确认，请稍后重试');
  // The empty process list may predate the file and registry searches.
  const latest = rtssValidatedProcessIdentities(await proc.identities(['RTSS']).catch(() => null), ['RTSS']);
  requireRtssReadCurrent(isCurrent);
  if (latest?.length === 1) {
    const image = latest[0].path.replace(/\//g, '\\');
    if (/^[A-Za-z]:\\/.test(image)) {
      const dir = rtssImageDirectory(image);
      const files = await probeCached(dir);
      requireRtssReadCurrent(isCurrent);
      if (files.every(file => file === true)) { rtssDirCache = dir; return dir; }
    }
  }
  if (latest?.length !== 0) throw new Error('RTSS 运行路径状态待确认，请稍后重试');
  throw new RtssNotInstalledError('未找到 RTSS.exe，请先安装 RivaTuner Statistics Server');
}

export function throttleForFrequency(freqMhz: number): 1 | 2 {
  return freqMhz > 0 && freqMhz <= 2000 ? 1 : 2;
}

export async function applyThrottleLink(p: PowerParams): Promise<void> {
  const applyAc = !p.sides || p.sides.includes('ac');
  const applyDc = !p.sides || p.sides.includes('dc');
  if (applyAc) await applyOptionalPowerValue(true, PW.G_THROT, p.acThrottle ?? throttleForFrequency(p.acFreq));
  if (applyDc) await applyOptionalPowerValue(false, PW.G_THROT, p.dcThrottle ?? throttleForFrequency(p.dcFreq));
}

async function applyOptionalPowerValue(ac: boolean, setting: string, value: number): Promise<void> {
  try {
    await applyPowerValueBatch(ac, [[setting, value]]);
  } catch {
    // OEM/桌面机方案可能没有该可选处理器设置；不能阻断后续核心参数。
  }
}

// CPU 主频(MHz) -> Windows 最大处理器状态(%).
// 以 5GHz 为 100% 的保守比例给 Windows 一个第二重上限；0 表示不限制。
export function freqToMaxState(freqMhz: number): number {
  if (freqMhz <= 0) return 100;
  return Math.max(1, Math.min(100, Math.round(freqMhz / 50)));
}
// FPS 上限档位：0 = 不锁帧（真实数值 0，RTSS Limit=0），其余 30~300（300 2026-08-04 起开放）。
export const FPS_CEILINGS = FRAME_RATE_CEILINGS;
export const FPS_MIN = 15;
export const FPS_MAX_DEFAULT = 300;

export async function rtssRunning(maxAgeMs?: 250): Promise<boolean> {
  const p = await nativeProcRunning(['RTSS'], maxAgeMs);
  if (!p) throw new Error('RTSS 运行状态待确认，请稍后重试');
  return p['RTSS'];
}
// HWiNFO 进程是否在运行：用于区分「有 HW 但共享内存未起来」(需重启修复)
// 与「无 HW 进程」(未装/未启动) 两套补救逻辑。
export async function hwiNfoRunning(): Promise<boolean> {
  const p = await nativeProcRunning(['HWiNFO64']);
  if (!p) throw new Error('HWiNFO 运行状态待确认，请稍后重试');
  return p['HWiNFO64'];
}
export async function readRtssLimit(ownerCurrent?: () => boolean): Promise<number> {
  requireRtssReadCurrent(ownerCurrent);
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) throw Error('RTSS_LIMIT_READ_RETIRED');
  const isCurrent = () => permit.current() && (!ownerCurrent || ownerCurrent());
  const dir = await resolveRtssDir(isCurrent);
  requireRtssReadCurrent(isCurrent);
  const global = rtssFilePath(dir, 'Profiles\\Global');
  const attributes = await fs.stat(global, { allowMissing: true }).catch(() => undefined);
  requireRtssReadCurrent(isCurrent);
  if (attributes === null) return -1;
  if (attributes?.isFile !== true) throw new Error('RTSS Global 配置状态待确认');
  const txt = await fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' });
  requireRtssReadCurrent(isCurrent);
  return parseRtssLimit(txt);
}
const RTSS_MAX_CONFIG_LIMIT = 0x7fffffff;
function hasAmbiguousRtssSections(text: string, section: 'framerate' | 'osd' | 'settings'): boolean {
  // A bare CR can hide a Framerate header from the line-based reader and writer.
  if (section === 'framerate' && /\r(?!\n)/.test(text)) return true;
  let found = false;
  let active = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('[')) continue;
    const close = line.indexOf(']');
    const name = line.slice(1, close < 0 ? undefined : close).toLowerCase();
    const canonicalBoundary = close === line.length - 1 && name.trim() !== '';
    // A malformed following header can make unrelated keys look section-local.
    if (active && !canonicalBoundary) return true;
    active = canonicalBoundary && name === section;
    if (name.trim() !== section) continue;
    // Do not append or confirm a canonical section beside a noncanonical header.
    if (found || !active) return true;
    found = true;
  }
  return false;
}
function parseRtssLimit(txt: string): number {
  if (hasAmbiguousRtssSections(txt, 'framerate')) return -1;
  const limit = rtssIniValue(txt,'Framerate','Limit',true);
  const denominator = rtssIniValue(txt,'Framerate','LimitDenominator',true);
  if (!limit || !/^\d+$/.test(limit) || (denominator !== null && denominator !== '1')) return -1;
  // Strip leading zeros before numeric conversion so a bounded but huge INI value
  // cannot create an unnecessarily large numeric parse.
  const normalized = limit.replace(/^0+/, '') || '0';
  if (normalized.length > 10) return -1;
  const value = Number(normalized);
  return value <= RTSS_MAX_CONFIG_LIMIT ? value : -1;
}
let rtssConfigWriteQueue: Promise<void> = Promise.resolve();
let rtssExclusionVerifiedDir: string | undefined;
let rtssExclusionAppliedHost: string | undefined;
const RTSS_EXCLUSION_PROFILES = ['NieRAutomata.exe.cfg', 'NieRAutomataCompat.exe.cfg', 'YeManCC.exe.cfg', 'msedgewebview2.exe.cfg'] as const;
type RtssOutputCurrent = (() => Promise<boolean>) & { readonly bootContext?: import('./bootModeGlobalPreferences').BootPreferenceContext; readonly startupPower?: OriginalTaskPower };
const rtssOutputOptions=(current?:RtssOutputCurrent):BootPreferenceWrite=>current?.bootContext?{origin:'boot-mode',bootContext:current.bootContext}:{};
type RtssOverlayCurrent = RtssOutputCurrent & { readonly power: TaskPower };
export const captureRtssOverlayPower = (signal?:AbortSignal, original?:OriginalTaskPower) =>
  captureTaskBatchPower(signal,()=>Error('RTSS_OVERLAY_POWER_EXPIRED'),original);
function rtssOutputPower(owner?: RtssOutputCurrent): TaskPower {
  return captureTaskBatchPower(undefined, () => Error('RTSS_OVERLAY_POWER_EXPIRED'), owner?.startupPower);
}
function rtssPowerPublication(power: TaskPower): number {
  if (power.publicationRevision === undefined) throw Error('RTSS_OVERLAY_POWER_EXPIRED');
  return power.publicationRevision;
}
function rtssOverlayCurrent(power: TaskPower, owner?: RtssOutputCurrent): RtssOverlayCurrent {
  return Object.assign(async () => {
    power.check();
    const current = !owner || await owner();
    power.check();
    return current;
  }, {power, bootContext:owner?.bootContext});
}
function rtssOverlayOptions(current:RtssOverlayCurrent) {
  return {...rtssOutputOptions(current),powerScope:current.power.powerScope,powerPublicationRevision:rtssPowerPublication(current.power)};
}
async function requireRtssOutputCurrent(current:RtssOutputCurrent):Promise<void>{
  if(!await current())throw Error('RTSS_OUTPUT_REQUEST_EXPIRED');
}

async function reloadRtssProfiles(dir: string,current:RtssOutputCurrent|undefined,powerScope:SharedPowerWriteScope,powerPublicationRevision:number, frameLimit?:{requireRunning:boolean;requestedFps:number}): Promise<void> {
  if(current)await requireRtssOutputCurrent(current);
  // Even an OSD reload can dispatch a different limiter value from Global.
  rtssFrameReceipt=undefined;
  const result = await rtss.reloadProfiles(rtssFilePath(dir, 'RTSSHooks64.dll'),{...rtssOutputOptions(current),powerScope,powerPublicationRevision,refreshFrameLimitUi:!!frameLimit,requireFrameLimitUi:frameLimit?.requireRunning,requestedFrameLimitFps:frameLimit?.requestedFps});
  if(current)await requireRtssOutputCurrent(current);
  if (!result?.ok || (frameLimit?.requireRunning && result.profileDispatchCompleted !== true)) {
    const detail = result?.error || (result?.win32Error ? `Win32 ${result.win32Error}` : '未知错误');
    throw new Error(`RTSS 配置重载失败：${detail}`);
  }
}

function hasCanonicalRtssExclusion(text: string | null): boolean {
  if (text === null || /\0|\r(?!\n)/.test(text)) return false;
  // Ambiguous/noncanonical INI syntax belongs to the Windows profile API,
  // not the fast path. In particular, do not trust duplicate sections/keys.
  return (text.match(/^[ \t]*\[Hooking\][ \t]*\r?$/gim)?.length === 1) &&
    (text.match(/^[ \t]*EnableHooking[ \t]*=/gim)?.length === 1) &&
    rtssIniValue(text, 'Hooking', 'EnableHooking') === '0';
}

async function prepareRtssInjectionBlacklist(dir: string, current: RtssOverlayCurrent): Promise<void> {
  // Read back all warm profiles; cached verification is not a lifetime grant.
  if (rtssExclusionVerifiedDir === dir) {
    const files = await Promise.all(RTSS_EXCLUSION_PROFILES.map(name =>
      fs.readTextFile(rtssFilePath(dir, `Profiles\\${name}`), 64 << 10, { textEncoding: 'windows-config' }).catch(() => null)));
    if (files.every(hasCanonicalRtssExclusion)) { await requireRtssOutputCurrent(current); return; }
  }
  await requireRtssOutputCurrent(current);
  // A lost reply or partial commit leaves the exact RTSS host owing a reload.
  rtssExclusionVerifiedDir = rtssExclusionAppliedHost = undefined;
  const exclusion = await rtss.prepareExclusions(dir,rtssOverlayOptions(current));
  await requireRtssOutputCurrent(current);
  if (!exclusion?.ok || exclusion.exclusionVerifiedMask !== (1 << RTSS_EXCLUSION_PROFILES.length) - 1) {
    const detail = exclusion?.error || exclusion?.errorCode || (exclusion?.win32Error ? `Win32 ${exclusion.win32Error}` : '缺少校验回执');
    throw Error(`RTSS 注入排除规则未确认：${detail}`);
  }
  rtssExclusionVerifiedDir = dir;
}

async function rtssExclusionHost(dir: string): Promise<string | undefined> {
  const rows = rtssValidatedProcessIdentities(await proc.identities(['RTSS']).catch(() => null), ['RTSS']);
  const image = rtssFilePath(dir, 'RTSS.exe').toLowerCase();
  const hosts = rows?.filter(row => row.path.replace(/\//g, '\\').toLowerCase() === image);
  if (hosts?.length === 1) {
    const [host] = hosts;
    return `${image}:${host.pid}:${host.processCreated}`;
  }
}

async function ensureRtssExclusions(dir: string, running: boolean, current: RtssOverlayCurrent, expectedHost?: string): Promise<void> {
  const {powerScope,powerPublicationRevision} = rtssOverlayOptions(current);
  if (expectedHost && await observeRtssFrameHost(dir) !== expectedHost) throw Error('RTSS_START_HOST_UNCONFIRMED');
  await prepareRtssInjectionBlacklist(dir,current);
  if (!running) { rtssExclusionAppliedHost = undefined; return; }
  const host = expectedHost ? await observeRtssFrameHost(dir) : await rtssExclusionHost(dir);
  await requireRtssOutputCurrent(current);
  if (expectedHost && host !== expectedHost) throw Error('RTSS_START_HOST_UNCONFIRMED');
  if (!host || host !== rtssExclusionAppliedHost) {
    await reloadRtssProfiles(dir,current,powerScope,powerPublicationRevision);
    rtssExclusionAppliedHost = host;
  }
}

// Capture before any queued or asynchronous operation. An incomplete explicit
// permit is not an invitation to fill the missing publication from current Ready.
export function captureRtssLimitPower() {
  const origin=getSharedPowerLifecycle();
  const powerScope=sharedPowerWriteScope(origin),powerPublicationRevision=origin?.publicationRevision,key=sharedPowerOperationKey(origin);
  if(!powerScope||!key||origin?.known!==true||origin.scopeReadbackPending||powerPublicationRevision===undefined)return;
  const current=()=>{
    const live=getSharedPowerLifecycle();
    return live?.known===true&&!live.scopeReadbackPending&&live.publicationRevision===powerPublicationRevision&&sharedPowerOperationKey(live)===key;
  };
  return {powerScope,powerPublicationRevision,current,operationKey:key};
}
type RtssLimitResult = 'confirmed' | 'offline' | 'unconfirmed';
let rtssFrameReceipt: { host: string; fps: number; operationKey: string } | undefined;

// One observation for the queued operation, not a background process watcher.
// An unreadable or differently installed host is not evidence of absence.
async function observeRtssFrameHost(dir: string, expected?:{pid:number;processCreated:string}): Promise<string | null | undefined> {
  const rows = rtssValidatedProcessIdentities(await proc.identities(['RTSS']).catch(() => null), ['RTSS']);
  if (!rows) return undefined;
  if (!rows.length) return null;
  const image = rtssFilePath(dir, 'RTSS.exe').toLowerCase();
  const row = rows[0];
  if (rows.length !== 1 || row.path.replace(/\//g, '\\').toLowerCase() !== image) return undefined;
  if (expected && (row.pid !== expected.pid || row.processCreated !== expected.processCreated)) return undefined;
  return `${image}:${row.pid}:${row.processCreated}`;
}

export function setRtssLimit(fps: number, callerCurrent: () => boolean = () => true, retired?: Promise<undefined>, submittedScope?: SharedPowerWriteScope, reuseMatchingLimit = false, submittedRevision?:number, requireRunning = false): Promise<boolean> {
  return queueRtssFrameLimit(fps, callerCurrent, retired, submittedScope, reuseMatchingLimit, submittedRevision, requireRunning)
    .then(result => result === 'confirmed');
}

// Runtime reconciliation may reuse only a receipt from this exact still-live
// host, never a matching disk value by itself. Explicit edits and wake resend.
export function reconcileRtssFrameLimit(fps: number, current: () => boolean, retired: Promise<undefined>,
    scope: SharedPowerWriteScope, publication: number, forceDispatch: boolean): Promise<RtssLimitResult> {
  return queueRtssFrameLimit(fps, current, retired, scope, true, publication, true, {forceDispatch});
}

function queueRtssFrameLimit(fps: number | ((text: string) => { value: number; unchanged: boolean } | null), callerCurrent: () => boolean, retired: Promise<undefined> | undefined,
    submittedScope: SharedPowerWriteScope | undefined, reuseMatchingLimit: boolean, submittedRevision: number | undefined,
    requireRunning: boolean, reconcile?: { forceDispatch: boolean }): Promise<RtssLimitResult> {
  // Zero is an explicit uncapped request, never a fallback for malformed input.
  const absolute = typeof fps === 'number' ? Math.round(fps) : undefined;
  if (typeof fps === 'number' && (absolute === undefined || !Number.isFinite(fps) ||
      fps < 0 || (fps > 0 && absolute === 0) || absolute > RTSS_MAX_CONFIG_LIMIT)) return Promise.resolve('unconfirmed');
  const origin=captureRtssLimitPower();
  if(!origin||(submittedScope===undefined)!==(submittedRevision===undefined))return Promise.resolve('unconfirmed');
  const powerScope:SharedPowerWriteScope=submittedScope?[...submittedScope]:origin.powerScope;
  const powerPublicationRevision=submittedRevision??origin.powerPublicationRevision;
  if(powerPublicationRevision!==origin.powerPublicationRevision||!powerScope.every((key,index)=>key===origin.powerScope[index]))return Promise.resolve('unconfirmed');
  const isCurrent=()=>callerCurrent()&&origin.current();
  if(!isCurrent())return Promise.resolve('unconfirmed');
  const run = rtssConfigWriteQueue.then(async (): Promise<RtssLimitResult> => {
    if (!isCurrent()) return 'unconfirmed';
    const read = <T>(work:Promise<T>) => (retired ? Promise.race([work, retired]) : work).catch(error => {
      // A failed current observation cannot carry an old receipt forward.
      // Observe errors after the race so a retired read cannot clear a newer receipt.
      if (isCurrent()) rtssFrameReceipt=undefined;
      else if (reconcile) return undefined;
      throw error;
    });
    // Retire only read-only preparation; a submitted write keeps the queue until it settles.
    const prepare = async () => {
      const dir = await resolveRtssDir(isCurrent);
      if (!isCurrent()) return;
      const global = rtssFilePath(dir, 'Profiles\\Global');
      const probeGlobal = () => fs.stat(global, { allowMissing: true }).catch(() => undefined);
      const attributes = await probeGlobal();
      if (!isCurrent()) return;
      if (attributes === null) {
        rtssFrameReceipt=undefined;
        // A stopped first-run install may not have created its profile yet.
        if (reconcile) {
          const host = await observeRtssFrameHost(dir);
          if (!isCurrent()) return;
          if (host === null) {
            const rechecked = await probeGlobal();
            if (!isCurrent() || rechecked !== null) return;
            const afterCheck = await observeRtssFrameHost(dir);
            if (!isCurrent() || afterCheck !== null) return;
            // The last host query can outlast the earlier missing-file observation.
            const finalAttributes = await probeGlobal();
            if (!isCurrent() || finalAttributes !== null) return;
            // The file check itself can span an RTSS startup.
            const finalHost = await observeRtssFrameHost(dir);
            if (!isCurrent() || finalHost !== null) return;
            return null;
          }
        }
        throw new Error('RTSS Global 配置不存在');
      }
      if (attributes?.isFile !== true) throw new Error('RTSS Global 配置状态待确认');
      return { dir, global, txt: await fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' }) };
    };
    const reading = prepare();
    const prepared = await read(reading).catch(error => {
      if (reconcile && error instanceof RtssNotInstalledError) return null;
      if (isCurrent()) throw error;
    });
    if (!isCurrent() || prepared === undefined) return 'unconfirmed';
    if (prepared === null) { rtssFrameReceipt=undefined; return 'offline'; }
    const { dir, global, txt } = prepared;
    if (hasAmbiguousRtssSections(txt, 'framerate')) {
      rtssFrameReceipt=undefined;
      return 'unconfirmed';
    }
    const requested = typeof fps === 'number' ? { value: absolute!, unchanged: false } : fps(txt);
    if (!requested) {
      // An unsupported saved cap breaks continuity with the last dispatch.
      rtssFrameReceipt=undefined;
      return 'unconfirmed';
    }
    if (requested.unchanged) {
      // A no-op still observes the saved cap; a different one retires the receipt.
      if (rtssFrameReceipt && rtssFrameReceipt.fps !== requested.value) rtssFrameReceipt=undefined;
      return 'confirmed';
    }
    const v = requested.value;
    const matches = (text:string) => {
      if (hasAmbiguousRtssSections(text, 'framerate')) return false;
      const denominator = rtssIniValue(text,'Framerate','LimitDenominator',true);
      return rtssIniValue(text,'Framerate','Limit',true) === String(v) && (denominator === null || denominator === '1');
    };
    const readMatchingLimit = async () => {
      const saved = await read(fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' }));
      return isCurrent() && saved !== undefined && matches(saved);
    };
    const confirmHostAndLimit = async (host: string) => {
      const observed = await read(observeRtssFrameHost(dir));
      if (!isCurrent() || observed !== host) return false;
      // Sample disk after the host query so a slow identity reply cannot
      // confirm a cap changed while that query was pending.
      if (!await readMatchingLimit() || !isCurrent()) return false;
      // A matching file does not establish that the same host survived the read.
      const afterRead = await read(observeRtssFrameHost(dir));
      if (!isCurrent() || afterRead !== host) return false;
      // The last host query may also span a Global change. These are separate
      // observations, not an atomic host/file snapshot.
      if (!await readMatchingLimit() || !isCurrent()) return false;
      // The final file read may outlast the host that owns the receipt.
      const finalHost = await read(observeRtssFrameHost(dir));
      return isCurrent() && finalHost === host;
    };
    let updated = setRtssIniValue(txt,'Framerate','Limit',String(v));
    const denominator = rtssIniValue(txt,'Framerate','LimitDenominator',true);
    if(denominator!==null&&denominator!=='1') updated=setRtssIniValue(updated,'Framerate','LimitDenominator','1');
    // Exclusion maintenance belongs to RTSS start and OSD enable. A Global
    // limiter edit has no authority to repair unrelated per-game profiles.
    // Configuration and dispatch are separate. A matching saved limit only
    // skips the write, not an explicitly requested SDK reload.
    const needsWrite = !reuseMatchingLimit || !matches(txt) || updated !== txt.replace(/\r?\n/g,'\r\n');
    if (!needsWrite) {
      // There is no compare-and-swap if no write was needed. In particular,
      // don't dispatch a different cap if another writer changed Global.
      const fresh = await read(fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' }));
      if (!isCurrent() || fresh === undefined) return 'unconfirmed';
      if (!matches(fresh) || setRtssIniValue(fresh,'Framerate','Limit',String(v)) !== fresh.replace(/\r?\n/g,'\r\n')) {
        rtssFrameReceipt=undefined;
        throw Error('RTSS Global 锁帧值已变化，未下发旧请求。');
      }
    }
    // Check the host after the matching-path read so a cached receipt cannot
    // survive a replacement during that read. A write still requires this check first.
    let host: string | null = null;
    if (requireRunning) {
      const observed = await read(observeRtssFrameHost(dir));
      if (!isCurrent()) return 'unconfirmed';
      if (observed === undefined) {
        // Rediscover on the next admitted request if the selected installation
        // no longer identifies the sole RTSS host.
        if (rtssDirCache===dir) rtssDirCache=null;
        rtssFrameReceipt=undefined;
        return 'unconfirmed';
      }
      host=observed;
    }
    if (needsWrite) {
      rtssFrameReceipt=undefined;
      try {
        await fs.writeTextFileAtomic(global, updated, undefined, {expectedContent:txt,powerScope,powerPublicationRevision,requireExactPowerPublication:true});
      } catch (error) {
        if (reconcile && !isCurrent()) return 'unconfirmed';
        throw error;
      }
    }
    if (!isCurrent()) return 'unconfirmed';
    if (host) {
      // Both a write acknowledgement and the initial host lookup can outlast
      // the disk value used for this decision. Recheck before reuse or reload.
      const confirmed = await confirmHostAndLimit(host);
      if (!isCurrent()) return 'unconfirmed';
      if (!confirmed) {
        rtssFrameReceipt=undefined;
        return 'unconfirmed';
      }
    }
    // Writing Global is useful offline, but the void SDK calls cannot acknowledge
    // a live dispatch without RTSS. This check does not start RTSS or depend on OSD.
    if (requireRunning && host===null) {
      rtssFrameReceipt=undefined;
      if (needsWrite) {
        const observed = await read(observeRtssFrameHost(dir));
        if (!isCurrent() || observed !== null) return 'unconfirmed';
      }
      // Even a matching profile can change while the host query is pending.
      if (!await readMatchingLimit() || !isCurrent()) return 'unconfirmed';
      // A host can start during the write or the final read, even on a disk match.
      const observed = await read(observeRtssFrameHost(dir));
      if (!isCurrent() || observed !== null) return 'unconfirmed';
      // The absent-host reply can arrive after the profile changes again.
      if (!await readMatchingLimit() || !isCurrent()) return 'unconfirmed';
      // A host that starts during this file read needs its own reconciliation.
      const finalHost = await read(observeRtssFrameHost(dir));
      return isCurrent() && finalHost === null ? 'offline' : 'unconfirmed';
    }
    if (!host && needsWrite && (!await readMatchingLimit() || !isCurrent())) return 'unconfirmed';
    // A surviving RTSS process can span a suspend or a revoked power admission.
    if (reconcile && !reconcile.forceDispatch && !needsWrite && rtssFrameReceipt?.host===host &&
        rtssFrameReceipt.fps===v && rtssFrameReceipt.operationKey===origin.operationKey)
      return 'confirmed';
    // Preserve the 045 dispatch, then notify the RTSS window separately.
    // No SaveProfile, OSD or template operation belongs in this path.
    try {
      await reloadRtssProfiles(dir,undefined,powerScope,powerPublicationRevision,{requireRunning,requestedFps:v});
    } catch (error) {
      if (reconcile && !isCurrent()) return 'unconfirmed';
      throw error;
    }
    if (!isCurrent()) return 'unconfirmed';
    // Legacy file/SDK contract: verify disk even without a live host receipt.
    if (!host) return await readMatchingLimit() && isCurrent() ? 'confirmed' : 'unconfirmed';
    const confirmed = await confirmHostAndLimit(host);
    if (!isCurrent() || !confirmed) return 'unconfirmed';
    rtssFrameReceipt={host,fps:v,operationKey:origin.operationKey};
    return 'confirmed';
  });
  rtssConfigWriteQueue = run.then(() => {}, () => {});
  return run;
}

// 手柄快捷：RTSS 锁帧上限增减 delta（0=不锁帧，其余 FPS_MIN~FPS_MAX_DEFAULT）。
// 语义：0（不锁帧）→ 正向调到 FPS_MIN 起步；FPS_MIN → 负向回到 0（解锁）；
// 其余在 FPS_MIN~MAX 间步进。原实现无法从 0 调起、也无法从 FPS_MIN 回到不锁帧
// （2026-08-05 修复）。
export async function adjustRtssLimit(delta: number): Promise<number | null> {
  if (!Number.isSafeInteger(delta)) return null;
  let next: number | null = null;
  // Derive the step from the same queued snapshot used for the atomic write.
  const result = await queueRtssFrameLimit(text => {
    const cur = parseRtssLimit(text);
    if (!Number.isSafeInteger(cur) || cur < 0) return null;
    // Stepping must not reverse direction for caps saved outside our UI range.
    if (delta === 0 || (delta > 0 && cur >= FPS_MAX_DEFAULT) || (delta < 0 && cur > 0 && cur < FPS_MIN)) {
      next = cur;
    } else if (cur === 0) {
      next = delta > 0 ? FPS_MIN : 0;
    } else if (cur === FPS_MIN && delta < 0) {
      next = 0;
    } else {
      next = Math.max(FPS_MIN, Math.min(FPS_MAX_DEFAULT, cur + delta));
    }
    return { value: next, unchanged: next === cur };
  }, () => true, undefined, undefined, false, undefined, false);
  return result === 'confirmed' ? next : null;
}
// RTSS OSD 缩放（HTA 无此功能；RTSS 用 Profiles\Global [OSD] 段的 ZoomRatio 整数控制，每步 ±1）。
// RTSS 官方无百分比概念（Unwinder 确认），故派生 缩放% = ZoomRatio × 20（5→100%，步长即 20%）。
// 该值为 RTSS 运行中实时读取，写入后重载配置即可即时生效（无需重启 RTSS，优于样式切换）。
export const RTSS_ZOOM_MIN = 1; // ≈20%
export const RTSS_ZOOM_MAX = 12; // ≈240%
export async function readRtssZoom(): Promise<number> {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) throw Error('RTSS_LIMIT_READ_RETIRED');
  const isCurrent = () => permit.current();
  const dir = await resolveRtssDir(isCurrent).catch(error => { if (error instanceof RtssNotInstalledError) return null; throw error; });
  requireRtssReadCurrent(isCurrent);
  if (dir === null) return 5;
  const global = rtssFilePath(dir, 'Profiles\\Global');
  const attributes = await fs.stat(global, { allowMissing: true }).catch(() => undefined);
  requireRtssReadCurrent(isCurrent);
  if (attributes === null) return 5;
  if (attributes?.isFile !== true) throw new Error('RTSS Global 配置状态待确认');
  const text = await fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' });
  requireRtssReadCurrent(isCurrent);
  if (hasAmbiguousRtssSections(text, 'osd')) throw new Error('RTSS Global OSD 段不明确');
  const raw = rtssIniValue(text, 'OSD', 'ZoomRatio', true);
  return raw !== null && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : 5;
}
async function requireRtssOsdHost(dir: string, current: RtssOverlayCurrent, expectedHost?: string): Promise<string> {
  const host = await observeRtssFrameHost(dir);
  await requireRtssOutputCurrent(current);
  if (expectedHost !== undefined && host !== expectedHost) throw new Error('RTSS 进程身份已变化，实时 OSD 配置未确认。');
  if (!host) throw new Error('RTSS 进程身份待确认，未应用 OSD 配置。');
  return host;
}
async function writeRtssOsdProfile(dir: string, enabled: boolean | undefined, ratio: number | undefined, live: boolean,current:RtssOverlayCurrent, expectedHost?: string): Promise<string | undefined> {
  const global = rtssFilePath(dir, 'Profiles\\Global');
  const raw = Number(ratio);
  const zoom = Number.isFinite(raw) ? Math.max(RTSS_ZOOM_MIN, Math.min(RTSS_ZOOM_MAX, Math.round(raw))) : 5;
  const values: Array<[string, string]> = [];
  if (enabled !== undefined) values.push(['EnableOSD', enabled ? '1' : '0']);
  if (ratio !== undefined) values.push(['ZoomRatio', String(zoom)]);
  if(current)await requireRtssOutputCurrent(current);
  const attributes = await fs.stat(global, { allowMissing: true }).catch(() => undefined);
  if(current)await requireRtssOutputCurrent(current);
  if (attributes === null) throw new Error('RTSS Global 配置不存在');
  if (attributes?.isFile !== true) throw new Error('RTSS Global 配置状态待确认');
  const original = await fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' });
  if(current)await requireRtssOutputCurrent(current);
  if (hasAmbiguousRtssSections(original, 'osd')) throw new Error('RTSS Global OSD 段不明确，未改写配置。');
  let updated = original;
  for (const [key, value] of values) {
    if (rtssIniValue(updated, 'OSD', key, true) !== value) updated = setRtssIniValue(updated, 'OSD', key, value);
  }
  const host = live ? await requireRtssOsdHost(dir, current, expectedHost) : undefined;
  if (updated !== original) {
    if (!live) {
      const nowRunning = await rtssRunning();
      await requireRtssOutputCurrent(current);
      if (nowRunning) throw new Error('RTSS 已启动，未写入离线 Global 配置。');
    }
    await fs.writeTextFileAtomic(global, updated, undefined, { expectedContent: original,...rtssOverlayOptions(current) });
    if(current)await requireRtssOutputCurrent(current);
  }
  const requireSavedValues = async () => {
    const persisted = await fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' });
    if(current)await requireRtssOutputCurrent(current);
    if (hasAmbiguousRtssSections(persisted, 'osd') || values.some(([key, value]) => rtssIniValue(persisted, 'OSD', key, true) !== value))
      throw new Error('RTSS OSD 配置读回未确认；请检查配置是否被其他程序修改。');
    if (host) await requireRtssOsdHost(dir, current, host);
  };
  // A matching file may follow an earlier failed reload. Confirm the SDK
  // on every explicit apply, even when no durable write was needed.
  // Reload only after durable write succeeds. Never use SaveProfile here:
  // it would overwrite the selected disk values with stale in-memory state.
  if (live) {
    await requireSavedValues();
    await reloadRtssProfiles(dir,current,current.power.powerScope,rtssPowerPublication(current.power));
  }
  await requireSavedValues();
  return host;
}
export async function setRtssZoom(ratio: number, power = captureRtssOverlayPower()): Promise<{mode: 'live' | 'saved'}> {
  const current = rtssOverlayCurrent(power);
  const run = rtssConfigWriteQueue.then(async (): Promise<{mode: 'live' | 'saved'}> => {
    await requireRtssOutputCurrent(current);
    const dir = await resolveRtssDir();
    // An offline appearance edit must never launch RTSS or call its live
    // profile helper. A running backend still requires reload and readback.
    const host = await writeRtssOsdProfile(dir, undefined, ratio, await rtssRunning(), current);
    await current.power.confirm();
    if (host) await requireRtssOsdHost(dir, current, host);
    else {
      const startedDuringSave = await rtssRunning();
      await requireRtssOutputCurrent(current);
      if (startedDuringSave) throw Error('RTSS 已在保存期间启动，缩放设置已保存，实时应用未确认。');
    }
    return {mode: host ? 'live' : 'saved'};
  });
  rtssConfigWriteQueue = run.then(() => {}, () => {});
  return run;
}

const rtssHostReadyListeners = new Set<() => void>();
export function onRtssHostReady(listener: () => void): () => void {
  rtssHostReadyListeners.add(listener);
  return () => { rtssHostReadyListeners.delete(listener); };
}
function notifyRtssHostReady(): void {
  for (const listener of [...rtssHostReadyListeners]) {
    try { listener(); } catch { /* Observer failure does not change startup. */ }
  }
}

export async function toggleRtss(on: boolean,current?:RtssOutputCurrent,requireNoGame = false,power=rtssOutputPower(current)): Promise<void> {
  const overlayCurrent=rtssOverlayCurrent(power,current);
  await requireRtssOutputCurrent(overlayCurrent);
  if (on) {
    const dir = await resolveRtssDir();
    if(current)await requireRtssOutputCurrent(current);
    const alreadyRunning = await rtssRunning();
    await requireRtssOutputCurrent(overlayCurrent);
    if (alreadyRunning) {
      // A process that was already present cannot acknowledge a detached
      // startup script. Wait for verification and dispatch instead.
      const run = rtssConfigWriteQueue.then(async () => {
        await requireRtssOutputCurrent(overlayCurrent);
        const host = await observeRtssFrameHost(dir);
        await requireRtssOutputCurrent(overlayCurrent);
        if (!host) throw Error('RTSS_START_HOST_UNCONFIRMED');
        await prepareRtssOverlay(dir,overlayCurrent);
        await ensureRtssExclusions(dir,true,overlayCurrent,host);
        await overlayCurrent.power.confirm();
        await requireRtssOutputCurrent(overlayCurrent);
        const confirmed = await observeRtssFrameHost(dir);
        await requireRtssOutputCurrent(overlayCurrent);
        if (confirmed !== host) throw Error('RTSS_START_HOST_UNCONFIRMED');
        notifyRtssHostReady();
      });
      rtssConfigWriteQueue = run.catch(() => {});
      return run;
    }
    // Do not spawn a PowerShell script which could independently launch RTSS
    // or reach the standalone reload helper after this request retires.
    const run = rtssConfigWriteQueue.then(async () => {
      await prepareRtssOverlay(dir,overlayCurrent);
      await ensureRtssExclusions(dir,false,overlayCurrent);
      await requireRtssOutputCurrent(overlayCurrent);
      const launched=await rtss.start(dir,rtssOverlayOptions(overlayCurrent));
      if(!launched?.ok||(!launched.launchDispatched&&!launched.alreadyRunning)||!launched.pid||!launched.processCreated)
        throw Error(launched?.errorCode||'RTSS_START_REQUEST_FAILED');
      await requireRtssOutputCurrent(overlayCurrent);
      const identity={pid:launched.pid,processCreated:launched.processCreated};
      if(launched.alreadyRunning){
        const host = await observeRtssFrameHost(dir,identity);
        if(!host)throw Error('RTSS_START_HOST_UNCONFIRMED');
        await ensureRtssExclusions(dir,true,overlayCurrent,host);
      }
      return identity;
    });
    rtssConfigWriteQueue=run.then(()=>{},()=>{});
    const identity=await run;
    await requireRtssOutputCurrent(overlayCurrent);
    for (let i = 0; i < 80; i++) {
      const running=await observeRtssFrameHost(dir,identity);await requireRtssOutputCurrent(overlayCurrent);
      if (running) {
        await overlayCurrent.power.confirm();await requireRtssOutputCurrent(overlayCurrent);
        const confirmed=await observeRtssFrameHost(dir,identity);await requireRtssOutputCurrent(overlayCurrent);
        if(confirmed){ notifyRtssHostReady(); return; }
      }
      await new Promise<void>((r) => setTimeout(r, 100));
      await requireRtssOutputCurrent(overlayCurrent);
    }
    throw new Error(`RTSS 启动失败：${rtssFilePath(dir, 'RTSS.exe')} 未运行`);
  } else if (requireNoGame) {
    const {powerScope,powerPublicationRevision}=rtssOverlayOptions(overlayCurrent);
    const result = await rtss.stopIfNoGame(powerScope,powerPublicationRevision);
    if (result?.ok !== true ||
        ![result.attempted, result.stopped, result.pending, result.error].every(value => Number.isSafeInteger(value) && value >= 0) ||
        result.pending !== 0 || result.error !== 0) {
      const reason = result?.reason === 'no-game-unavailable' ? '游戏状态待确认'
        : result?.reason === 'power-changed' || result?.reason === 'power-not-qualified' ? '电源状态已变化'
        : result?.reason === 'access-denied' ? '无法关闭部分监控进程'
        : result?.reason === 'partial' ? '部分监控进程尚未退出'
        : '状态或关闭结果待确认';
      const stopped = Number.isSafeInteger(result?.stopped) && result.stopped >= 0 ? result.stopped : '未知';
      const pending = Number.isSafeInteger(result?.pending) && result.pending >= 0 ? result.pending : '未知';
      throw new Error(`RTSS 关闭未完整确认（${reason}）；已停止 ${stopped}，待确认 ${pending}。请确认游戏状态后重试。`);
    }
    await power.confirm();
    await requireRtssOutputCurrent(overlayCurrent);
  } else {
    // 关监控 = 结束整个 RTSS 家族（主程序 + 钩子加载器 64/32 + 编码服务），避免 RTSSHooksLoader64.exe 残留
    await shell.run('cmd', [
      '/c',
      'taskkill /F /IM RTSS.exe /IM RTSSHooksLoader64.exe /IM RTSSHooksLoader32.exe /IM EncoderServer64.exe /IM EncoderServer.exe',
    ],30000,undefined,{...taskShellAdmission(power.powerScope),expectedPowerPublicationRevision:rtssOverlayOptions(overlayCurrent).powerPublicationRevision},current?.bootContext);
    await power.confirm();
    await requireRtssOutputCurrent(overlayCurrent);
  }
}
export type OverlayLayout = 'W' | 'L' | 'J' | 'off';
const OVL_W = 'YeManOBS-W-1.ovl';
const OVL_L = 'YeManOBS-L-1.ovl';
const OVL_J = 'YeManOBS-JJ-1.ovl';
const OVL_EMPTY = 'Empty.ovl';
export interface OverlaySwitchResult { mode: 'live' | 'saved' | 'absent' | 'hidden' }
function rtssFailureDetail(result: RtssReloadResult | undefined, fallback: string): string {
  let detail = result?.error || fallback;
  // Keep the native distinction between preparation, persistence/readback and
  // bridge rejection. These fields already belong to this one request; no new
  // IO or recurring logging is needed to show a diagnosable failure.
  if (result?.errorCode) detail += ` [${result.errorCode}]`;
  if (result?.bridgeCode !== undefined && Number.isSafeInteger(result.bridgeCode)) detail += `（桥接 ${result.bridgeCode}）`;
  if (result?.win32Error) detail += `（Win32 ${result.win32Error}）`;
  if (result?.path) detail += `；文件：${result.path}`;
  return detail;
}
async function prepareRtssOverlay(dir: string, current: RtssOverlayCurrent, offlineLayout?: string): Promise<void> {
  if(current)await requireRtssOutputCurrent(current);
  current.power.check();
  const options = rtssOverlayOptions(current);
  const result = await rtss.prepareOverlay(dir, PC_DIR, options, offlineLayout);
  if(current)await requireRtssOutputCurrent(current);
  if (!result?.ok) {
    throw new Error(rtssFailureDetail(result, 'RTSS 模板桥准备失败'));
  }
}
// Called once by the main renderer after PowerControl has been resolved.
// Repair a missing bridge even if the user never opens the RTSS page. Do not
// start RTSS, change Layout, inject the DLL, or wait for a live bridge here.
// The queue also serializes this file/config repair with template/FPS edits.
export async function ensureRtssOverlayInstalled(signal?:AbortSignal): Promise<boolean> {
  if (!signal) return installRtssOverlay(captureRtssOverlayPower());
  let installed = false;
  await withStartupTaskPower(signal, async (power, beforeProvisioning) => {
    installed = await installRtssOverlay(power, beforeProvisioning);
  });
  return installed;
}
function installRtssOverlay(power: TaskPower, beforeProvisioning?: () => void): Promise<boolean> {
  const current=rtssOverlayCurrent(power);
  const run = rtssConfigWriteQueue.then(async () => {
    power.check();
    let dir: string;
    try {
      dir = await resolveRtssDir(() => { power.check(); return true; });
    } catch (error) {
      power.check();
      if (error instanceof RtssNotInstalledError) return false;
      throw error;
    }
    // Also runs when a browser crash recreates the frontend. Never start a stopped host.
    const host = await observeRtssFrameHost(dir);
    power.check();
    if (host === undefined) throw Error('RTSS_START_HOST_UNCONFIRMED');
    beforeProvisioning?.();
    await ensureRtssExclusions(dir, !!host, current, host ?? undefined);
    await prepareRtssOverlay(dir, current);
    await power.confirm();
    return true;
  });
  rtssConfigWriteQueue = run.then(() => {}, () => {});
  return run;
}
export async function readOverlayLayout(ownerCurrent?: () => boolean): Promise<string> {
  requireRtssReadCurrent(ownerCurrent);
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) throw Error('RTSS_LIMIT_READ_RETIRED');
  const isCurrent = () => permit.current() && (!ownerCurrent || ownerCurrent());
  const dir = await resolveRtssDir(isCurrent).catch(error => { if (error instanceof RtssNotInstalledError) return null; throw error; });
  requireRtssReadCurrent(isCurrent);
  if (dir === null) return '';
  return readRtssLayoutInDirectory(dir, isCurrent);
}
async function readRtssLayoutInDirectory(dir: string, isCurrent: () => boolean): Promise<string> {
  const cfg = rtssFilePath(dir, 'Plugins\\Client\\OverlayEditor.cfg');
  const attributes = await fs.stat(cfg, { allowMissing: true }).catch(() => undefined);
  requireRtssReadCurrent(isCurrent);
  if (attributes === null) return '';
  if (attributes?.isFile !== true) throw new Error('RTSS 布局配置状态待确认');
  const text = await fs.readTextFile(cfg, 1 << 20, { textEncoding: 'windows-config' });
  requireRtssReadCurrent(isCurrent);
  const layout = rtssIniValue(text, 'Settings', 'Layout', 'reject-duplicates');
  if (hasAmbiguousRtssSections(text, 'settings')) throw new Error('RTSS 布局配置 Settings 段不明确。');
  return layout ?? '';
}
async function setRtssOsdVisibility(dir: string, visible: boolean, running: boolean, current: RtssOverlayCurrent, expectedHost?: string): Promise<void> {
  const config = rtssFilePath(dir, 'Profiles\\Config');
  const encoding = {textEncoding: 'windows-config' as const};
  if(current)await requireRtssOutputCurrent(current);
  if (running) {
    // The RTSS host confirms the already-saved Global OSD support on enable,
    // then applies the separate visibility bit and refreshes the RTSS UI.
    // Don't replace its Config from outside while it owns the live state.
    if (expectedHost) await requireRtssOsdHost(dir, current, expectedHost);
    const result = await rtss.setOsdVisible(dir, visible, rtssOverlayOptions(current));
    if(current)await requireRtssOutputCurrent(current);
    if (!result?.ok) throw new Error(rtssFailureDetail(result, 'RTSS 实时 OSD 显示开关未确认'));
  } else {
    const attributes = await fs.stat(config, { allowMissing: true }).catch(() => undefined);
    if(current)await requireRtssOutputCurrent(current);
    if (attributes !== null && attributes?.isFile !== true) throw new Error('RTSS Config 配置状态待确认');
    const original = attributes === null ? null : await fs.readTextFile(config, 1 << 20, encoding);
    if(current)await requireRtssOutputCurrent(current);
    const flags = inspectRtssSharedFlags(original ?? '');
    if (flags === 'invalid')
      throw new Error('RTSS Shared Flags 格式无效或存在重复，未覆盖原配置。');
    const desired = (((flags ?? 0) & ~RTSS_OSD_VISIBLE) | (visible ? RTSS_OSD_VISIBLE : 0)) >>> 0;
    if (desired !== flags) {
      const value = desired.toString(16).toUpperCase().padStart(8, '0');
      const nowRunning = await rtssRunning();
      await requireRtssOutputCurrent(current);
      if (nowRunning) throw new Error('RTSS 已启动，未写入离线 OSD 可见性配置。');
      await fs.writeTextFileAtomic(config, setRtssIniValue(original ?? '', 'Shared', 'Flags', value), undefined,
        {expectedContent: original, ...rtssOverlayOptions(current)});
      if(current)await requireRtssOutputCurrent(current);
    }
  }
  const flags = readRtssSharedFlags(await fs.readTextFile(config, 1 << 20, encoding));
  if(current)await requireRtssOutputCurrent(current);
  if (flags === null || Boolean(flags & RTSS_OSD_VISIBLE) !== visible)
    throw new Error('RTSS OSD 显示开关保存读回未确认。');
  if (expectedHost) await requireRtssOsdHost(dir, current, expectedHost);
}
export async function setOverlayLayout(layout: OverlayLayout, zoom?: number,owner?:RtssOutputCurrent,power=rtssOutputPower(owner),options?:{visibilityOnly?:true}): Promise<OverlaySwitchResult> {
  const current=rtssOverlayCurrent(power,owner);
  if(layout!=='off')beginRtssOsdEnable();
  const run = rtssConfigWriteQueue.then(async (): Promise<OverlaySwitchResult> => {
    if(current)await requireRtssOutputCurrent(current);
    let dir: string;
    try { dir = await resolveRtssDir(); }
    catch (error) {
      if(current)await requireRtssOutputCurrent(current);
      if (layout === 'off' && error instanceof RtssNotInstalledError && !await rtssRunning()) {
        if(current)await requireRtssOutputCurrent(current);
        return {mode: 'absent'};
      }
      throw error;
    }
    if(current)await requireRtssOutputCurrent(current);
    const target = layout === 'W' ? OVL_W : layout === 'L' ? OVL_L : layout === 'J' ? OVL_J : OVL_EMPTY;
    const cfg = rtssFilePath(dir, 'Plugins\\Client\\OverlayEditor.cfg');
    const running=await rtssRunning();if(current)await requireRtssOutputCurrent(current);
    const liveHost = running ? await requireRtssOsdHost(dir, current) : undefined;
    if (layout === 'off') {
      // Empty.ovl is cleanup, not a gate. A failure on one gate must not
      // prevent closing the other while the request is still current.
      const failures: string[] = [];
      for (const close of [() => writeRtssOsdProfile(dir, false, undefined, running,current,liveHost),
        () => setRtssOsdVisibility(dir, false, running,current,liveHost)]) {
        try { await close(); }
        catch (error) {
          if(current)await requireRtssOutputCurrent(current);
          failures.push(error instanceof Error ? error.message : String(error));
        }
      }
      if (failures.length) throw new Error(failures.join('；'));
      if (options?.visibilityOnly) {
        // Custom HUDs need proof the OSD is off, not a working OverlayEditor
        // or a change to its saved layout. A live host still needs both ACKs.
        await requireRtssOutputCurrent(current);
        await current.power.confirm();
        if (liveHost) await requireRtssOsdHost(dir, current, liveHost);
        else {
          const nowRunning = await rtssRunning();
          await requireRtssOutputCurrent(current);
          if (nowRunning) throw Error('RTSS 在保存 OSD 关闭设置时启动，实时隐藏未确认。');
        }
        return { mode: 'hidden' };
      }
    }
    // Closing OSD must not depend on being able to create exclusions. For an
    // enable request, only a live SDK receipt for this specific host can skip
    // the extra reload before Load; disk verification alone is not that receipt.
    if (!running) rtssExclusionAppliedHost = undefined;
    if (layout !== 'off') await ensureRtssExclusions(dir,running,current,liveHost);
    await prepareRtssOverlay(dir, current, running ? undefined : target);
    if (!running) {
      const attributes = await fs.stat(cfg, { allowMissing: true }).catch(() => undefined);
      if(current)await requireRtssOutputCurrent(current);
      if (attributes !== null && attributes?.isFile !== true) throw new Error('RTSS 布局配置状态待确认');
      const original = attributes === null ? null : await fs.readTextFile(cfg, 1 << 20, { textEncoding: 'windows-config' });
      await requireRtssOutputCurrent(current);
      if (original !== null && hasAmbiguousRtssSections(original, 'settings'))
        throw new Error('RTSS 布局配置 Settings 段不明确，未改写配置。');
      const nowRunning = await rtssRunning();
      await requireRtssOutputCurrent(current);
      if (nowRunning) throw new Error('RTSS 已启动，未写入离线布局配置。');
      await fs.writeTextFileAtomic(cfg, setRtssIniValue(original ?? '', 'Settings', 'Layout', target), undefined, { expectedContent: original,...rtssOverlayOptions(current) });
      if(current)await requireRtssOutputCurrent(current);
      // Confirm this write against its own destination, not a fresh RTSS discovery.
      const saved = await fs.readTextFile(cfg, 1 << 20, { textEncoding: 'windows-config' });
      if(current)await requireRtssOutputCurrent(current);
      if (hasAmbiguousRtssSections(saved, 'settings') || rtssIniValue(saved, 'Settings', 'Layout', true) !== target)
        throw new Error('RTSS 模板保存读回未确认；未将请求当作保存成功。');
      if (layout !== 'off') {
        await writeRtssOsdProfile(dir, true, zoom, false,current);
        await setRtssOsdVisibility(dir, true, false,current);
      }
      await current.power.confirm();
      const startedDuringSave = await rtssRunning();
      await requireRtssOutputCurrent(current);
      if (startedDuringSave) throw new Error('RTSS 已在保存期间启动，布局已保存，实时应用未确认。');
      return { mode: 'saved' };
    }
    // The RTSS-owned plugin invokes the official Load message and only ACKs
    // AFTER OverlayEditor has recreated layers, polled sources, rebuilt the
    // full hypertext/embedded objects and reset its timer. No synthetic keys,
    // no partial shared-memory rewrites and no in-process hook DLL in YMCC.
    const loadHost = await requireRtssOsdHost(dir, current, liveHost);
    const result = await rtss.loadOverlay(dir, target,rtssOverlayOptions(current));
    if(current)await requireRtssOutputCurrent(current);
    if (!result?.ok) throw new Error(rtssFailureDetail(result, 'RTSS 未确认模板完整加载'));
    await requireRtssOsdHost(dir, current, loadHost);
    // Do not enable OSD until the bridge has finished loading the target.
    if (layout !== 'off') {
      await writeRtssOsdProfile(dir, true, zoom, true,current,loadHost);
      await setRtssOsdVisibility(dir, true, true,current,loadHost);
    }
    // The plugin persists Layout only after completion, so failure does not
    // turn a merely requested template into a falsely successful UI state.
    await current.power.confirm();
    await requireRtssOutputCurrent(current);
    await requireRtssOsdHost(dir, current, loadHost);
    return { mode: 'live' };
  });
  rtssConfigWriteQueue = run.then(() => {}, () => {});
  return run;
}

export function monitorOn(layout?: string): Promise<boolean>;
export function monitorOn(layout: string, distinguishUnknown: true): Promise<boolean | null>;
export async function monitorOn(layout?: string, distinguishUnknown = false): Promise<boolean | null> {
  if (layout !== undefined && (!layout || layout === OVL_EMPTY)) return false;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) throw Error('RTSS_LIMIT_READ_RETIRED');
  const isCurrent = () => permit.current();
  const dir = await resolveRtssDir(isCurrent).catch(error => {
    if (layout === undefined && error instanceof RtssNotInstalledError) return null;
    throw error;
  });
  requireRtssReadCurrent(isCurrent);
  if (dir === null) return false;
  const l = layout ?? await readRtssLayoutInDirectory(dir, isCurrent);
  requireRtssReadCurrent(isCurrent);
  if (!l || l === OVL_EMPTY) return false;
  return readRtssVisibilityInDirectory(dir, isCurrent, distinguishUnknown);
}

export async function readRtssMonitorState(shouldReadVisibility?: (layout: string) => boolean): Promise<{layout: string; visible: boolean | null}> {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) throw Error('RTSS_LIMIT_READ_RETIRED');
  const isCurrent = () => permit.current();
  const dir = await resolveRtssDir(isCurrent).catch(error => {
    if (error instanceof RtssNotInstalledError) return null;
    throw error;
  });
  requireRtssReadCurrent(isCurrent);
  if (dir === null) return {layout: '', visible: false};
  const layout = await readRtssLayoutInDirectory(dir, isCurrent);
  if (!layout || layout === OVL_EMPTY) return {layout, visible: false};
  if (shouldReadVisibility?.(layout) === false) return {layout, visible: null};
  const visible = await readRtssVisibilityInDirectory(dir, isCurrent, true).catch(() => null);
  requireRtssReadCurrent(isCurrent);
  return {layout, visible};
}

async function readRtssVisibilityInDirectory(dir: string, isCurrent: () => boolean, distinguishUnknown: boolean): Promise<boolean | null> {
  requireRtssReadCurrent(isCurrent);
  const profiles = rtssFilePath(dir, 'Profiles');
  const global = `${profiles}\\Global`;
  const text = await fs.readTextFile(global, 1 << 20, { textEncoding: 'windows-config' });
  requireRtssReadCurrent(isCurrent);
  if (hasAmbiguousRtssSections(text, 'osd')) return distinguishUnknown ? null : false;
  const globalOsd = rtssIniValue(text, 'OSD', 'EnableOSD', true);
  if (globalOsd === '0') return false;
  if (globalOsd !== '1') return distinguishUnknown ? null : false;
  const config = `${profiles}\\Config`;
  const attributes = await fs.stat(config, { allowMissing: true }).catch(() => undefined);
  requireRtssReadCurrent(isCurrent);
  if (attributes === null) return distinguishUnknown ? null : false;
  if (attributes?.isFile !== true) throw new Error('RTSS Config 配置状态待确认');
  const configText = await fs.readTextFile(config, 1 << 20, {textEncoding: 'windows-config'});
  requireRtssReadCurrent(isCurrent);
  const flags = readRtssSharedFlags(configText);
  return flags === null ? (distinguishUnknown ? null : false) : Boolean(flags & RTSS_OSD_VISIBLE);
}

/* =========================================================================
 *  睡眠守护（Sleep Guard）
 *  后端由 native 壳实现；这里仅做语义化封装。
 *  可调参数持久化于 C:\SOFT\YeMan\PowerControl\yeman-settings.json 的 sleep section。
 *  Sleep\sleepguard.json 仅作为首次迁移的旧版本输入。
 * ========================================================================= */
export type SleepGuardMode = 'off' | 'custom';
export interface SleepGuardStatus {
  enabled: boolean;             // 总开关
  mode: SleepGuardMode;         // 总开关模式：关闭 / 自选
  suspended: number;            // 当前被冻结任务数
  pauseGameOnSleep: boolean;    // 睡眠事务中暂停游戏，按唤醒分类后恢复
  retryOnEntryFailure: boolean; // 明确入睡失败时启动原有重试事务，保留原重试上限，唤醒优先
  retryOnSleepTimeout: boolean; // 电源键 Sleep 意图满240秒仍在运行时启动原有重试事务，默认开启
  retryOnNonUserWake: boolean;  // 有来源证据的异常唤醒时启动原有重试事务，唤醒优先
  wakePasswordEnabled?: boolean; // Remembered UI choice only, default off; never auto-applied.
  joyXoffAutoClose: true;       // 固定开启，不提供用户开关
}
type LegacySleepGuardFields = Partial<SleepGuardStatus> & {
  pauseResume?: boolean;
  resleepEnabled?: boolean;
};
export async function sleepGuardGet(requireExplicitOptions = false): Promise<SleepGuardStatus> {
  const r = await invoke<LegacySleepGuardFields>('sleepGuard.get');
  if (!r || typeof r.enabled !== 'boolean') throw new Error('睡眠保护状态未确认');
  // Legacy presentation defaults are not evidence that an uncertain write completed.
  if (requireExplicitOptions && (typeof r.pauseGameOnSleep !== 'boolean' || typeof r.retryOnEntryFailure !== 'boolean' ||
      typeof r.retryOnSleepTimeout !== 'boolean' || typeof r.retryOnNonUserWake !== 'boolean'))
    throw new Error('睡眠保护选项回执未确认');
  return {
    enabled: !!r.enabled,
    mode: r.mode === 'custom' ? 'custom' : 'off',
    suspended: Number(r.suspended) || 0,
    pauseGameOnSleep: r.pauseGameOnSleep ?? r.pauseResume !== false,
    retryOnEntryFailure: r.retryOnEntryFailure !== false,
    retryOnSleepTimeout: r.retryOnSleepTimeout !== false,
    retryOnNonUserWake: r.retryOnNonUserWake ?? r.resleepEnabled ?? false,
    wakePasswordEnabled: typeof r.wakePasswordEnabled === 'boolean' ? r.wakePasswordEnabled : undefined,
    joyXoffAutoClose: true,
  };
}
export async function sleepGuardSetConfig(cfg: Partial<SleepGuardStatus>,
    options: BootPreferenceWrite & { requireReadyPublication?: boolean } = {}): Promise<void> {
  if ('steamOverlayOffFix' in cfg) throw new Error('旧 Steam 叠加关闭方案已弃用，不再提供设置入口。');
  const submitted=captureBootPreferenceWrite(options);
  const permit = options.requireReadyPublication === true ? captureSharedPowerPublicationPermit() : null;
  if (options.requireReadyPublication === true && (!permit?.current() || submitted.bootContext ||
      (submitted.origin !== undefined && submitted.origin !== 'ordinary')))
    throw new Error('电源状态已变化，请在唤醒后重新操作睡眠保护设置');
  const receipt = await invoke<unknown>('sleepGuard.setConfig', { ...cfg, ...(submitted.origin ? { origin: submitted.origin } : {}), ...(submitted.bootContext ? { bootContext:submitted.bootContext } : {}), ...permit?.wire });
  if (receipt !== true || (permit && !permit.current())) throw new Error('未确认睡眠保护设置已保存');
}
export interface SleepFactEvent {
  time: string;
  event: string;
  details: Record<string, unknown>;
}
export interface SleepFactStatus {
  enabled: boolean;
  logPath: string;
  subscriptionActive: boolean;
  lifecycle: string;
  generation: number;
  guardEnabled: boolean;
  sleepCycleActive: boolean;
  gameSuspended: boolean;
  taskMode: string;
  taskPhase: string;
  retryKind: string;
  entryFailureAttempts: number;
  last506: { reason: number; time: string };
  last507: { reason: number; time: string };
  lastAccepted506: string;
  lastAccepted507: string;
  facts: string[];
}
export const sleepFactsGet = () => invoke<SleepFactStatus>('sleepFacts.get');
export async function sleepFactsSetEnabled(enabled: boolean): Promise<SleepFactStatus> {
  const expired = () => new Error('电源状态已变化，请在唤醒后重新操作睡眠事实监控');
  const power = captureTaskBatchPower(undefined, expired);
  if (power.publicationRevision === undefined) throw expired();
  const result = await invoke<SleepFactStatus>('sleepFacts.setEnabled', {
    enabled, powerScope: power.powerScope, powerPublicationRevision: power.publicationRevision,
  });
  power.check();
  return result;
}
async function submitSleepFactLogAction<T>(command: 'sleepFacts.openLog' | 'sleepFacts.clearLog' | 'sleepFacts.exportLog'): Promise<T> {
  const expired = () => new Error('电源状态已变化，请在唤醒后重新操作睡眠日志');
  const power = captureTaskBatchPower(undefined, expired);
  const { powerScope, publicationRevision: powerPublicationRevision } = power;
  if (powerPublicationRevision === undefined) throw expired();
  try {
    return await invoke<T>(command, { powerScope, powerPublicationRevision });
  } catch (error) {
    if (error instanceof Error && error.message.includes('SLEEP_FACT_LOG_POWER_EXPIRED')) throw expired();
    throw error;
  }
}
export const sleepFactsOpenLog = () => submitSleepFactLogAction<boolean>('sleepFacts.openLog');
export const sleepFactsClearLog = () => submitSleepFactLogAction<{ ok?: boolean; path?: string }>('sleepFacts.clearLog');
export interface SleepFactExportResult {
  ok: boolean;
  path?: string;
  files?: string[];
  reason?: string;
}
export const sleepFactsExportLog = () => submitSleepFactLogAction<SleepFactExportResult>('sleepFacts.exportLog');

// Static wake hardening is independent of the existing power-plan repair preference.
// Reads never scan; scan/restore are explicit, bounded user actions owned by native.
export interface StaticWakeOperation {
  requestId: string;
  action: 'scan' | 'restore' | '';
  state: 'unknown' | 'running' | 'completed';
  ok?: boolean;
}
export interface StaticWakeStatus {
  enabled: boolean;
  phase: 'idle' | 'applied' | 'partial' | 'restore-pending';
  lastScanEpoch: number;
  devices: number;
  software: number;
  timers: number;
  protectedDevices: number;
  failed: number;
  restorePending: number;
  diagnosticSourceReady: boolean;
  lastError: string;
  operation?: StaticWakeOperation;
}
export interface StaticWakeResult {
  ok: boolean;
  status: StaticWakeStatus;
}
function validStaticWakeRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 96 && !/[^A-Za-z0-9_-]/.test(value);
}
function checkedStaticWakeStatus(status: StaticWakeStatus): StaticWakeStatus {
  if (!status || typeof status.enabled !== 'boolean' ||
      !['idle', 'applied', 'partial', 'restore-pending'].includes(status.phase) ||
      typeof status.diagnosticSourceReady !== 'boolean' || typeof status.lastError !== 'string' ||
      !Number.isFinite(status.lastScanEpoch) || status.lastScanEpoch < 0 ||
      ![status.devices, status.software, status.timers, status.protectedDevices, status.failed, status.restorePending]
        .every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new Error('静态屏蔽状态回执无效');
  }
  const operation = status.operation;
  if (operation !== undefined && (!operation || typeof operation !== 'object' || Array.isArray(operation) ||
      !validStaticWakeRequestId(operation.requestId) ||
      !['unknown', 'running', 'completed'].includes(operation.state) ||
      (operation.state === 'unknown' ? operation.action !== '' : !['scan', 'restore'].includes(operation.action)) ||
      (operation.state === 'completed' ? typeof operation.ok !== 'boolean' : 'ok' in operation))) {
    throw new Error('静态屏蔽完成回执无效');
  }
  return status;
}
export async function getStaticWakeStatus(requestId?: string, signal?: AbortSignal): Promise<StaticWakeStatus> {
  if (requestId !== undefined && !validStaticWakeRequestId(requestId)) throw new Error('静态屏蔽请求标识无效');
  const status = checkedStaticWakeStatus(await invoke<StaticWakeStatus>('sleep.staticWake.get', requestId === undefined ? {} : { requestId }, { timeoutMs: 10000, signal }));
  if (requestId !== undefined && status.operation?.requestId !== requestId)
    throw new Error('静态屏蔽状态回执未确认请求');
  return status;
}
export interface StaticWakeAdmission {
  expectedPowerGeneration: number;
  expectedPowerNotificationSequence: number;
}
export function captureStaticWakeAdmission(state = getSharedPowerLifecycle()): StaticWakeAdmission | null {
  if (!state || !isSharedPowerLifecycleAdmitted(state)) return null;
  const sequence = state.observedNotificationSequence;
  if (!Number.isSafeInteger(state.generation) || state.generation <= 0 ||
      typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 0) return null;
  return { expectedPowerGeneration: state.generation, expectedPowerNotificationSequence: sequence };
}
export interface StaticWakeActionAdmission extends StaticWakeAdmission {
  expectedPowerSuspendSerial: number;
}
export function captureStaticWakeActionAdmission(state = getSharedPowerLifecycle()): StaticWakeActionAdmission | null {
  const scope = sharedPowerWriteScope(state);
  if (!scope || state?.scopeReadbackPending) return null;
  const [expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence] = scope;
  return { expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence };
}
async function staticWakeAction(command: 'sleep.staticWake.scan' | 'sleep.staticWake.restore', requestId: string, admission: StaticWakeActionAdmission): Promise<StaticWakeResult> {
  if (!validStaticWakeRequestId(requestId)) throw new Error('静态屏蔽请求标识无效');
  const result = await invoke<StaticWakeResult>(command, { ...admission, requestId }, { timeoutMs: 180000 });
  if (typeof result?.ok !== 'boolean') throw new Error('静态屏蔽操作回执无效');
  const status = checkedStaticWakeStatus(result.status), operation = status.operation;
  const action = command === 'sleep.staticWake.scan' ? 'scan' : 'restore';
  if (operation?.requestId !== requestId || operation.action !== action || operation.state !== 'completed' || operation.ok !== result.ok)
    throw new Error('静态屏蔽操作完成尚未确认');
  return { ok: result.ok, status };
}
export const scanStaticWakeSources = (requestId: string, admission: StaticWakeActionAdmission): Promise<StaticWakeResult> => staticWakeAction('sleep.staticWake.scan', requestId, admission);
export const restoreStaticWakeSources = (requestId: string, admission: StaticWakeActionAdmission): Promise<StaticWakeResult> => staticWakeAction('sleep.staticWake.restore', requestId, admission);

export interface SleepPowerPlanOptimizationResult {
  ok: boolean;
  stopped?: 'preference-disabled-or-unknown' | 'active-scheme-changed-or-unknown';
  activeGuid: string;
  activePreserved: boolean;
  processed: Array<{ guid: string; name: string }>;
  skippedOverlay: string[];
  skipped: Array<{ guid: string; name: string; operation: string; reason: string }>;
  failed: Array<{ guid: string; name: string; operation: string; exitCode: number; detail?: string }>;
}

// Native owns the one-shot startup/wake/enable delay; saving ON never scans here.
export async function getStaticWakeAutoScanEnabled(): Promise<boolean> {
  const sleep = await readSettingsSection<any>('sleep');
  const state = getSettingsRecoveryState();
  if (state.status !== 'ready' || !state.persisted) throw new Error('自动扫描设置未确认');
  return typeof sleep.staticWakeAutoScanEnabled === 'boolean'
    ? sleep.staticWakeAutoScanEnabled : sleep.sleepPowerPlanOptimizationEnabled !== false;
}

type SleepPreferenceWrite = BootPreferenceWrite & { requireReadyPublication?: boolean };

async function saveInteractiveSleepPreference(field: 'staticWakeAutoScanEnabled' | 'sleepPowerPlanOptimizationEnabled',
    enabled: boolean, options: SleepPreferenceWrite): Promise<void> {
  const permit = captureSharedPowerPublicationPermit();
  const check = () => {
    if (!permit?.current()) throw new Error('电源状态已变化，睡眠设置保存结果未确认');
  };
  if (options.bootContext || (options.origin !== undefined && options.origin !== 'ordinary'))
    throw new Error('交互睡眠设置不接受启动或运行时来源');
  if (!permit) throw new Error('电源状态未确认，未提交睡眠设置');
  check();
  // The repository rechecks at its queue/read boundaries; the existing Native
  // settings writer uses this same publication at the durable commit boundary.
  await saveSettingsSection('sleep', { [field]: Boolean(enabled) }, undefined, options, check, permit.wire);
  check();
}

export async function setStaticWakeAutoScanEnabled(enabled: boolean, options: SleepPreferenceWrite = {}): Promise<void> {
  if (options.requireReadyPublication === true) return saveInteractiveSleepPreference('staticWakeAutoScanEnabled', enabled, options);
  await saveSettingsSection('sleep', { staticWakeAutoScanEnabled: Boolean(enabled) }, undefined, options);
}

export async function getSleepPowerPlanOptimizationEnabled(requirePersisted = false): Promise<boolean> {
  const sleep = await readSettingsSection<any>('sleep');
  if (requirePersisted) {
    const state = getSettingsRecoveryState();
    if (state.status !== 'ready' || !state.persisted) throw new Error('睡眠电源修复设置未确认');
  }
  return sleep.sleepPowerPlanOptimizationEnabled === true;
}

export async function setSleepPowerPlanOptimizationEnabled(enabled: boolean, options: SleepPreferenceWrite = {}): Promise<void> {
  if (options.requireReadyPublication === true) return saveInteractiveSleepPreference('sleepPowerPlanOptimizationEnabled', enabled, options);
  await saveSettingsSection('sleep', { sleepPowerPlanOptimizationEnabled: Boolean(enabled) }, undefined, options);
}

async function readPlanPowerIndex(
  plan: string,
  subGroup: string,
  setting: string,
  ac: boolean,
  signal?: AbortSignal,
): Promise<number | null> {
  const path = `SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\${plan}\\${subGroup}\\${setting}`;
  try {
    const value = await registry.read('HKLM', path, ac ? 'ACSettingIndex' : 'DCSettingIndex', signal);
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim() !== '')) return null;
    const number = Number(value);
    return Number.isInteger(number) && number >= 0 && number <= 0xffffffff ? number : null;
  } catch {
    return null;
  }
}

export interface SleepTimeoutSettings {
  acScreen: number | null;
  dcScreen: number | null;
  acSleep: number | null;
  dcSleep: number | null;
  acHibernate: number | null;
  dcHibernate: number | null;
}

type SleepTimeoutField = 'screen' | 'sleep' | 'hibernate';

const SLEEP_TIMEOUT_FIELDS: Record<SleepTimeoutField, { subGroup: string; setting: string }> = {
  screen: {
    subGroup: SLEEP_TIMEOUT_POWER.VIDEO_SUBGROUP,
    setting: SLEEP_TIMEOUT_POWER.VIDEO_IDLE,
  },
  sleep: {
    subGroup: SLEEP_TIMEOUT_POWER.SLEEP_SUBGROUP,
    setting: SLEEP_TIMEOUT_POWER.STANDBY_IDLE,
  },
  hibernate: {
    subGroup: SLEEP_TIMEOUT_POWER.SLEEP_SUBGROUP,
    setting: SLEEP_TIMEOUT_POWER.HIBERNATE_IDLE,
  },
};

function timeoutSecondsToMinutes(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return value / 60;
}

/** 读取固定野蛮电源方案中的 Windows 11 屏幕/睡眠/休眠超时（单位：分钟）。 */
export async function readSleepTimeouts(signal?: AbortSignal): Promise<SleepTimeoutSettings> {
  const entries = await Promise.all(
    (Object.keys(SLEEP_TIMEOUT_FIELDS) as SleepTimeoutField[]).flatMap((field) => {
      const spec = SLEEP_TIMEOUT_FIELDS[field];
      return [
        readPlanPowerIndex(PW.YEMAN, spec.subGroup, spec.setting, true, signal),
        readPlanPowerIndex(PW.YEMAN, spec.subGroup, spec.setting, false, signal),
      ];
    }),
  );
  return {
    acScreen: timeoutSecondsToMinutes(entries[0]),
    dcScreen: timeoutSecondsToMinutes(entries[1]),
    acSleep: timeoutSecondsToMinutes(entries[2]),
    dcSleep: timeoutSecondsToMinutes(entries[3]),
    acHibernate: timeoutSecondsToMinutes(entries[4]),
    dcHibernate: timeoutSecondsToMinutes(entries[5]),
  };
}

export interface SleepTimeoutWriteResult {
  saved: true;
  applied: boolean;
}

/** 写入固定野蛮电源方案中的单个 Windows 11 超时（单位：分钟）。 */
export async function setSleepTimeout(field: SleepTimeoutField, ac: boolean, minutes: number,
    options: SleepPowerWrite & { requireActiveYemanPlan?: boolean } = {}): Promise<SleepTimeoutWriteResult> {
  const origin = options.origin === undefined ? 'ordinary' : options.origin;
  const requireActiveYemanPlan = options.requireActiveYemanPlan === true;
  if (!['ordinary', 'boot-mode', 'runtime'].includes(origin)) throw new Error('电源超时写入来源无效');
  const spec = SLEEP_TIMEOUT_FIELDS[field];
  if (!spec || typeof ac !== 'boolean' || !Number.isFinite(Number(minutes))) throw new Error('电源超时参数无效');
  const power = captureTaskBatchPower(undefined, () => new Error('电源状态未确认或已变化，请在唤醒后重试'));
  if (power.publicationRevision === undefined) throw new Error('电源状态未确认，未提交电源超时设置');
  const submitted = captureSleepPowerWrite(options);
  const publicationRevision = submitted.publicationBinding?.revision ?? power.publicationRevision;
  if (publicationRevision !== power.publicationRevision) throw new Error('电源状态已变化，未提交电源超时设置');
  const admission = { ...taskShellAdmission(power.powerScope), expectedPowerPublicationRevision: publicationRevision };
  const check = async () => {
    power.check();
    await assertPowerWriteOwner(submitted);
    power.check();
  };
  const write = (args: string[]) => {
    power.check();
    return shell.run('powercfg', args, 5000, undefined, admission, submitted.bootContext);
  };
  requireSleepPowerAdmission(submitted);
  const safeMinutes = Math.max(0, Math.min(10080, Math.round(Number(minutes))));
  const seconds = safeMinutes * 60;
  const requiresFullS4 = field === 'hibernate' && seconds > 0;
  const checkFullS4 = async (failure: string) => {
    const state = await systemHibernate.get();
    await check();
    if (state.supportedKnown !== true || state.supported !== true || state.enabledKnown !== true ||
        state.enabled !== true || state.fullS4Available !== true)
      throw new Error(failure);
  };
  if (requiresFullS4) await checkFullS4('完整 S4 休眠未确认，未修改休眠超时');
  let policyConflict = false;
  const checkPolicy = async () => {
    const policy = await (requireActiveYemanPlan ? readSleepTimeoutPolicyIndex(spec.setting, ac)
      : readPowerPolicyIndex(spec.setting, ac));
    await check();
    if (getSharedPowerLifecycle()?.publicationRevision !== publicationRevision)
      throw new Error('电源状态已变化，请在唤醒后重试');
    policyConflict = policy !== null && policy !== seconds;
    if (policyConflict) throw new Error(`系统策略已将此超时设为 ${policy} 秒，无法应用 ${seconds} 秒`);
  };
  await checkPolicy();
  if (requireActiveYemanPlan) {
    const active = await getActiveScheme();
    await check();
    if (active.toLowerCase() !== PW.YEMAN.toLowerCase()) throw new Error('活动电源方案已变更或未确认');
    if (requiresFullS4) await checkFullS4('完整 S4 休眠未确认，未修改休眠超时');
    await checkPolicy();
    const saveScheme = await getActiveScheme();
    await check();
    if (saveScheme.toLowerCase() !== PW.YEMAN.toLowerCase()) throw new Error('活动电源方案已变更或未确认');
  }
  const verb = ac ? '/setacvalueindex' : '/setdcvalueindex';
  const result = await write([verb, PW.YEMAN, spec.subGroup, spec.setting, String(seconds)]);
  if (result.exitCode !== 0) {
    await check();
    throw new Error(`电源超时写入失败：${(result.stderr || result.stdout).trim() || `exit ${result.exitCode}`}`);
  }
  // A saved plan index is not the live Windows timeout until the active plan
  // is refreshed. All six AC/DC fields share this user-action-only commit.
  let saved = false;
  let applied = false;
  try {
    await check();
    const after = await readPlanPowerIndex(PW.YEMAN, spec.subGroup, spec.setting, ac);
    await check();
    if (after !== seconds) {
      throw new Error(`电源超时回读不一致：期望 ${seconds} 秒，实际 ${after === null ? '无法读取' : `${after} 秒`}`);
    }
    saved = true;
    await checkPolicy();
    const active = await getActiveScheme();
    await check();
    if (!active) throw new Error('无法确认当前活动电源方案');
    if (active.toLowerCase() === PW.YEMAN.toLowerCase()) {
      // An interactive save and a live plan refresh are separate commits.
      if (requireActiveYemanPlan && requiresFullS4) {
        await checkFullS4('完整 S4 休眠未确认，未刷新电源方案');
        await checkPolicy();
        const stillActive = await getActiveScheme();
        await check();
        if (stillActive.toLowerCase() !== PW.YEMAN.toLowerCase())
          throw new Error('活动电源方案已变更或未确认');
        await checkFullS4('完整 S4 休眠未确认，未刷新电源方案');
      }
      if (requireActiveYemanPlan) {
        await checkPolicy();
        // The saved index can change during the policy and scheme probes.
        const beforeRefresh = await readPlanPowerIndex(PW.YEMAN, spec.subGroup, spec.setting, ac);
        await check();
        if (getSharedPowerLifecycle()?.publicationRevision !== publicationRevision)
          throw new Error('电源状态已变化，未刷新电源方案');
        if (beforeRefresh !== seconds)
          throw new Error(`刷新前电源超时回读不一致，未刷新方案：期望 ${seconds} 秒，实际 ${beforeRefresh === null ? '无法读取' : `${beforeRefresh} 秒`}`);
        const refreshScheme = await getActiveScheme();
        await check();
        if (refreshScheme.toLowerCase() !== PW.YEMAN.toLowerCase())
          throw new Error('活动电源方案已变更或未确认');
      }
      const refresh = await write(['/setactive', 'SCHEME_CURRENT']);
      await check();
      if (refresh.exitCode !== 0) throw new Error(`电源方案刷新失败：${(refresh.stderr || refresh.stdout).trim() || `exit ${refresh.exitCode}`}`);
      const refreshed = await readPlanPowerIndex(PW.YEMAN, spec.subGroup, spec.setting, ac);
      await check();
      if (refreshed !== seconds)
        throw new Error(`刷新后电源超时回读不一致：期望 ${seconds} 秒，实际 ${refreshed === null ? '无法读取' : `${refreshed} 秒`}`);
      if (requireActiveYemanPlan && requiresFullS4)
        await checkFullS4('刷新后完整 S4 休眠未确认');
      await checkPolicy();
      const current = await getActiveScheme();
      await check();
      if (!current) throw new Error('无法确认刷新后的活动电源方案');
      applied = current.toLowerCase() === PW.YEMAN.toLowerCase();
    }
    // Inactive YeMan settings are saved for its next activation. Never switch
    // plans, or overwrite the timeout of another similarly named scheme.
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const message = policyConflict ? `电源超时已保存，但未能确认生效：${detail}` :
      saved ? `电源超时已保存，但生效刷新未完成：${detail}` : detail;
    throw Object.assign(new Error(message), { sleepTimeoutApplyUnconfirmed: true as const });
  }
  return { saved: true, applied };
}

async function readPowerPolicyIndex(setting: string, ac: boolean, strict = false): Promise<number | null> {
  const path = `SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings\\${setting}`;
  try {
    const value = await registry.read('HKLM', path, ac ? 'ACSettingIndex' : 'DCSettingIndex');
    if (value === null || value === undefined) return null;
    const number = Number(value);
    if (strict && ((typeof value !== 'number' && !(typeof value === 'string' && value.trim() !== '')) ||
        !Number.isInteger(number) || number < 0 || number > 0xffffffff)) throw new Error('无法确认空闲超时策略值');
    return Number.isFinite(number) ? number : null;
  } catch (error) {
    if (strict) throw error;
    return null;
  }
}

async function readSleepTimeoutPolicyIndex(setting: string, ac: boolean): Promise<number | null> {
  const path = `SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings\\${setting}`;
  try {
    const receipt = await invoke<{ value?: unknown }>('registry.read', {
      root: 'HKLM', path, name: ac ? 'ACSettingIndex' : 'DCSettingIndex', strictDword: true,
    });
    const value = receipt?.value;
    if (value === null) return null;
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff) return value;
  } catch {
    throw new Error('无法确认空闲超时策略值');
  }
  throw new Error('无法确认空闲超时策略值');
}

/** Only used for an explicit activation retry, never for page refresh or background work. */
export async function readSleepTimeoutPolicyConflict(values: SleepTimeoutSettings, current: () => boolean): Promise<string | null> {
  for (const [field, suffix, label] of [['screen', 'Screen', '屏幕'], ['sleep', 'Sleep', '睡眠'], ['hibernate', 'Hibernate', '休眠']] as const) {
    for (const [ac, prefix, supply] of [[true, 'ac', '接通电源'], [false, 'dc', '使用电池']] as const) {
      if (!current()) return null;
      const minutes = values[`${prefix}${suffix}`];
      if (minutes === null) throw new Error('无法确认空闲超时设置');
      const policy = await readSleepTimeoutPolicyIndex(SLEEP_TIMEOUT_FIELDS[field].setting, ac);
      if (!current()) return null;
      if (policy !== null && policy !== Math.round(minutes * 60))
        return `系统策略已将${supply}时的${label}超时设为 ${policy} 秒，尚未确认应用。`;
    }
  }
  return null;
}

export async function optimizeSleepPowerPlans(admission: StaticWakeAdmission & {
  expectedPowerSuspendSerial: number;
  isCurrent: () => boolean;
  read: <T>(work: () => Promise<T>) => Promise<T>;
  write: <T>(work: () => Promise<T>) => Promise<T>;
}): Promise<SleepPowerPlanOptimizationResult> {
  if (!admission || typeof admission.isCurrent !== 'function')
    throw new Error('睡眠电源计划优化缺少公共任务准入');
  const { expectedPowerGeneration, expectedPowerNotificationSequence, expectedPowerSuspendSerial, isCurrent, read, write: submit } = admission;
  const submitted = { expectedPowerGeneration, expectedPowerNotificationSequence, expectedPowerSuspendSerial, requireSleepPowerPlanEnabled: true } as const;
  const assertCurrent = () => {
    const current = captureStaticWakeAdmission();
    if (!isCurrent() || !current || current.expectedPowerGeneration !== expectedPowerGeneration ||
        current.expectedPowerNotificationSequence !== expectedPowerNotificationSequence ||
        !Number.isSafeInteger(expectedPowerSuspendSerial) || expectedPowerSuspendSerial < 0 ||
        getSharedPowerLifecycle()?.suspendSerial !== expectedPowerSuspendSerial)
      throw new Error('睡眠电源计划优化的公共准入已失效');
  };
  assertCurrent();
  const active = await read(getActiveScheme);
  assertCurrent();
  if (!active) throw new Error('无法读取当前活动电源计划');

  const guidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const available = new Set<string>();
  let supplied: unknown;
  let legacy = false;
  try {
    supplied = await read(() => invoke<unknown>('power.listSchemes', {}, { timeoutMs: 10000 }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/^unknown(?::| command:)\s*power\.listSchemes$/i.test(message)) throw error;
    legacy = true;
  }
  assertCurrent();
  if (legacy) {
    const listed = await read(() => shell.run('powercfg', ['/list'], 10000));
    assertCurrent();
    if (listed.exitCode !== 0) {
      throw new Error(`无法读取电源计划列表：${(listed.stderr || listed.stdout).trim() || `exit ${listed.exitCode}`}`);
    }
    for (const match of `${listed.stdout}\n${listed.stderr}`.matchAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi)) {
      available.add(match[0].toLowerCase());
    }
  } else {
    const receipt = record(supplied);
    if (receipt?.ok === false && typeof receipt.code === 'number' && Number.isInteger(receipt.code) && receipt.code > 0) {
      throw new Error(`无法读取电源计划列表：${receipt.code}`);
    }
    if (receipt?.ok !== true || receipt.code !== 0 || !Array.isArray(receipt.schemes)) {
      throw new Error('电源计划列表回执无效');
    }
    for (const guid of receipt.schemes) {
      if (typeof guid !== 'string' || !guidPattern.test(guid)) throw new Error('电源计划列表回执无效');
      available.add(guid.toLowerCase());
    }
  }

  const balanced = PW.WIN_BAL.toLowerCase();
  const overlays = [
    '6fecc5ae-f350-48a5-b669-b472cb895ccf',
    '27fa6203-3987-4dcc-918d-748559d549ec',
    '64a64f24-65b9-4b56-befd-5ec1eaced9b3',
  ];
  const targets: Array<{ guid: string; name: string }> = [];
  const add = (guid: string, name: string) => {
    const normalized = guid.toLowerCase();
    if (!targets.some((x) => x.guid === normalized)) targets.push({ guid: normalized, name });
  };
  add(active, '当前活动电源计划');
  if (available.has(balanced)) add(balanced, '平衡');

  const skippedOverlay: string[] = [];
  for (const guid of overlays) {
    if (available.has(guid)) add(guid, `奥创 ${guid.slice(0, 8)}`);
    else skippedOverlay.push(guid);
  }

  const skipped: SleepPowerPlanOptimizationResult['skipped'] = [];
  const failed: SleepPowerPlanOptimizationResult['failed'] = [];
  const processed: SleepPowerPlanOptimizationResult['processed'] = [];
  const writes = [
    { sub: '238c9fa8-0aad-41ed-83f4-97be242c8f20', setting: 'bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d', ac: 0, dc: 0, operation: '允许使用唤醒定时器' },
    { sub: '238c9fa8-0aad-41ed-83f4-97be242c8f20', setting: 'd4c1d4c8-d5cc-43d3-b83e-fc51215cb04d', ac: 1, dc: 1, operation: '允许远程打开文件时睡眠' },
    { sub: '238c9fa8-0aad-41ed-83f4-97be242c8f20', setting: '94ac6d29-73ce-41a6-809f-6363ba21b47e', ac: 0, dc: 0, operation: '允许混合睡眠' },
    { sub: '2e601130-5351-4d9d-8e04-252966bad054', setting: '3166bc41-7e98-4e03-b34e-ec0f5f2b218e', ac: 10, dc: 90, operation: '睡眠唤醒策略' },
    { sub: '2e601130-5351-4d9d-8e04-252966bad054', setting: 'c36f0eb4-2988-4a70-8eee-0884fc2c2433', ac: 60000, dc: 60000, operation: '睡眠超时' },
    { sub: '238c9fa8-0aad-41ed-83f4-97be242c8f20', setting: '7bc4a2f9-d8fc-4469-b07b-33eb785aaca0', ac: 10, dc: 10, operation: '无人参与睡眠超时' },
  ];
  for (const target of targets) {
    for (const write of writes) {
      for (const verb of ['/setacvalueindex', '/setdcvalueindex']) {
        const ac = verb === '/setacvalueindex';
        const expected = ac ? write.ac : write.dc;
        const operation = `${verb} ${write.operation}`;
        const governedByPolicy = async () => {
          const policy = await read(() => readPowerPolicyIndex(write.setting, ac));
          assertCurrent();
          if (policy === null) return false;
          if (policy === expected) {
            skipped.push({ guid: target.guid, name: target.name, operation, reason: '已由系统策略设为目标值' });
          } else {
            failed.push({ guid: target.guid, name: target.name, operation, exitCode: 1,
              detail: `系统策略设为 ${policy}，目标值为 ${expected}，未写入电源计划` });
          }
          return true;
        };
        if (await governedByPolicy()) continue;
        const planCurrent = await read(() => readPlanPowerIndex(target.guid, write.sub, write.setting, ac));
        assertCurrent();
        if (planCurrent === expected) {
          skipped.push({
            guid: target.guid,
            name: target.name,
            operation,
            reason: '当前计划已是目标值',
          });
          continue;
        }

        const stop = (stopped: NonNullable<SleepPowerPlanOptimizationResult['stopped']>): SleepPowerPlanOptimizationResult =>
          ({ ok: false, stopped, activeGuid: active, activePreserved: false, processed, skippedOverlay, skipped, failed });
        if (!cachedSleepPowerPlanOptimizationEnabled()) return stop('preference-disabled-or-unknown');
        // Each actual write still belongs to the scheme selected at batch start.
        const activeBeforeWrite = await read(getActiveScheme).catch(() => '');
        assertCurrent();
        if (activeBeforeWrite.toLowerCase() !== active.toLowerCase()) return stop('active-scheme-changed-or-unknown');
        // Policy can change while the active scheme is being confirmed.
        if (await governedByPolicy()) continue;
        assertCurrent();
        if (!cachedSleepPowerPlanOptimizationEnabled()) return stop('preference-disabled-or-unknown');
        const r = await submit(() => shell.run('powercfg', [verb, target.guid, write.sub, write.setting, String(expected)], 5000, undefined,
          { ...submitted, expectedSleepPowerPlanActiveScheme: active }));
        assertCurrent();
        if (r.exitCode !== 0) {
          failed.push({ guid: target.guid, name: target.name, operation, exitCode: r.exitCode, detail: (r.stderr || r.stdout).trim() });
          continue;
        }

        const afterPlan = await read(() => readPlanPowerIndex(target.guid, write.sub, write.setting, ac));
        assertCurrent();
        const afterPolicy = await read(() => readPowerPolicyIndex(write.setting, ac));
        assertCurrent();
        const policyConflict = afterPolicy !== null && afterPolicy !== expected;
        if (policyConflict || afterPlan !== expected) {
          failed.push({
            guid: target.guid,
            name: target.name,
            operation: `${operation} 回读校验`,
            exitCode: 1,
            detail: policyConflict ? `系统策略设为 ${afterPolicy}，目标值为 ${expected}` :
              `期望 ${expected}，计划回读 ${afterPlan === null ? '无法读取' : afterPlan}`,
          });
        }
      }
    }
    processed.push(target);
  }
  // setacvalueindex/setdcvalueindex write the target plan directly. Do not
  // call /setactive here: sleep optimization must never refresh or switch the
  // user's selected power plan, including when the active plan is non-YeMan.
  let activePreserved = false;
  try {
    const activeAfter = await read(getActiveScheme);
    assertCurrent();
    activePreserved = activeAfter.toLowerCase() === active.toLowerCase();
    if (!activePreserved) {
      failed.push({
        guid: active,
        name: '当前活动电源计划',
        operation: '活动计划回读校验',
        exitCode: 1,
        detail: `期望 ${active}，实际 ${activeAfter}`,
      });
    }
  } catch (e) {
    failed.push({
      guid: active,
      name: '当前活动电源计划',
      operation: '活动计划回读校验',
      exitCode: 1,
      detail: e instanceof Error ? e.message : '无法读取活动计划',
    });
  }
  assertCurrent();
  return { ok: failed.length === 0, activeGuid: active, activePreserved, processed, skippedOverlay, skipped, failed };
}

/* =========================================================================
 *  电源/开机启动（对齐 HTA power_* / toggle* 段）
 * ========================================================================= */
const PLAN_ID = '1cb8b882-a900-4b9f-9bac-99d151e64441';
const SUB_GUID = '4f971e89-eebd-4455-a8de-9e59040e7347'; // 电源按钮（CAPS）
const ITEM_GUID = '7648efa3-dd9c-4e3e-b566-50f929386280';

// 电源按钮循环。val 是 powercfg 实际写入注册表的【动作值】(十进制，powercfg 原样写入)。
// ⚠️ 用户实测指定映射：不操作=0 / 睡眠=1 / 休眠=2 / 关闭显示器=4（即注册表 0x00/0x01/0x02/0x04）。
//   注：0x01、0x04 并非 Windows 标准合法动作码（标准仅 0/2/3/6/8），写入后电源键行为由用户自测。
//   检测(getPowerBtnIdx)与写入(setPowerBtnIdx)统一以本表 val 为准——注册表值原样回映到 idx。
const POWER_BTN_QUEUE = [
  { val: '1', name: 'S3 睡眠到内存' }, // idx 0 → 写 1 (0x01)
  { val: '2', name: 'S4 休眠到硬盘' }, // idx 1 → 写 2 (0x02)
  { val: '0', name: '不操作' },        // idx 2 → 写 0 (0x00)
  { val: '4', name: '关闭显示器' },    // idx 3 → 写 4 (0x04)
] as const;
export type PowerBtnIdx = 0 | 1 | 2 | 3;
export function powerBtnName(idx: PowerBtnIdx): string {
  return POWER_BTN_QUEUE[idx].name;
}
// 电源按钮：读 PW.YEMAN（registry.read，与 CPU 主频同路径）
const PW_BTN_SUB = '4f971e89-eebd-4455-a8de-9e59040e7347';
const PW_BTN_ITEM = '7648efa3-dd9c-4e3e-b566-50f929386280';

export async function getPowerBtnIdx(isAC: boolean): Promise<PowerBtnIdx | null> {
  try {
    // 电源按钮在 PW_BTN_SUB（按钮和盖子）下，不是 PW.SUB（CPU 调度）
    const v = await readPlanPowerIndex(PW.YEMAN, PW_BTN_SUB, PW_BTN_ITEM, isAC);
    if (v === null) return null;
    const found = POWER_BTN_QUEUE.findIndex((q) => q.val === String(v));
    return found >= 0 ? found as PowerBtnIdx : null;
  } catch {
    return null;
  }
}
export async function assertPowerButtonPolicy(isAC: boolean, idx: PowerBtnIdx, submitted: SleepPowerWrite, requireReadable = false): Promise<void> {
  // Native distinguishes a missing policy value from unreadable or non-DWORD data.
  const policy = await (requireReadable ? readSleepTimeoutPolicyIndex(PW_BTN_ITEM, isAC)
    : readPowerPolicyIndex(PW_BTN_ITEM, isAC)).catch(() => {
    throw Object.assign(new Error(`无法确认${isAC ? '接通电源' : '使用电池'}时的电源按钮 Windows 策略`),
      { name: 'PowerButtonPolicyUnconfirmed' });
  });
  await assertSleepPowerWritePublication(submitted);
  if (policy !== null && policy !== Number(POWER_BTN_QUEUE[idx].val))
    throw Object.assign(new Error(`Windows 策略已固定${isAC ? '接通电源' : '使用电池'}时的电源按钮动作（${policy}）`),
      { name: 'PowerButtonPolicyConflict' });
}
export async function assertPowerButtonBattery(submitted: SleepPowerWrite): Promise<void> {
  const battery = await hasBatteryDevice();
  await assertPowerWriteOwner(submitted);
  if (!battery) throw new Error('此设备未确认有电池，未写入电池电源按钮');
}
export async function setPowerBtnIdx(isAC: boolean, idx: PowerBtnIdx,
    options: SleepPowerWrite & { requireActiveYemanPlan?: boolean } = {}): Promise<SleepTimeoutWriteResult> {
  const origin = options.origin === undefined ? 'ordinary' : options.origin;
  if (!['ordinary', 'boot-mode', 'runtime'].includes(origin)) throw new Error('电源按钮写入来源无效');
  const submitted = captureSleepPowerWrite(options, true);
  if (typeof isAC !== 'boolean' || !Number.isInteger(idx) || !POWER_BTN_QUEUE[idx]) throw new Error('电源按钮参数无效');
  if (!isAC) await assertPowerButtonBattery(submitted);
  const interactive = options.requireActiveYemanPlan === true;
  const confirmFullS4 = async () => {
    await assertPowerWriteOwner(submitted);
    const state = await systemHibernate.get();
    if (interactive) await assertSleepPowerWritePublication(submitted);
    else await assertPowerWriteOwner(submitted);
    if (state.supportedKnown !== true || state.supported !== true || state.enabledKnown !== true ||
        state.enabled !== true || state.fullS4Available !== true)
      throw new Error('完整 S4 休眠未确认，未修改电源按钮');
  };
  if (idx === 1) await confirmFullS4();
  await assertPowerButtonPolicy(isAC, idx, submitted, interactive);
  if (interactive) {
    const active = await getActiveScheme();
    await assertSleepPowerWritePublication(submitted);
    if (active.toLowerCase() !== PW.YEMAN.toLowerCase()) throw new Error('活动电源方案已变更或未确认');
    await assertPowerButtonPolicy(isAC, idx, submitted, true);
    // Do not rely on the S4 state the page saw before plan and policy admission.
    if (idx === 1) {
      await confirmFullS4();
      const finalScheme = await getActiveScheme();
      await assertSleepPowerWritePublication(submitted);
      if (finalScheme.toLowerCase() !== PW.YEMAN.toLowerCase()) throw new Error('活动电源方案已变更或未确认');
      await assertPowerButtonPolicy(isAC, idx, submitted, true);
    }
  }
  await setPowerValueIndex(isAC, PW_BTN_SUB, PW_BTN_ITEM, POWER_BTN_QUEUE[idx].val, submitted);
  await assertSleepPowerWritePublication(submitted);
  const confirmed = await getPowerBtnIdx(isAC);
  await assertPowerButtonPolicy(isAC, idx, submitted, interactive);
  if (confirmed !== idx) throw new Error('电源按钮回读不一致');
  // 注意：不再此处立即激活——由前端做 2 秒防抖重新激活（与 CPU 调度调节器一致），
  // 避免快速多次切换电源按钮时反复激活导致闪烁/卡顿。
  return { saved: true, applied: false };
}

// 系统休眠状态：由 native 使用 GetPwrCapabilities + Windows Power 注册表直读，
// 完全独立于野蛮电源方案，也不依赖 powercfg /a 的本地化文本解析。
export async function readHibernateState(signal?: AbortSignal): Promise<HibernateState> {
  return systemHibernate.get(signal);
}

// 兼容旧调用者：状态未知时仍返回 null，不伪装成关闭。
export async function isHibernateOff(): Promise<boolean | null> {
  try {
    const state = await readHibernateState();
    return state.enabledKnown ? !state.enabled : null;
  } catch {
    /* ignore */
  }
  return null;
}
async function assertSleepPowerWritePublication(submitted: SleepPowerWrite): Promise<void> {
  await assertPowerWriteOwner(submitted);
  if (!submitted.publicationBinding || getSharedPowerLifecycle()?.publicationRevision !== submitted.publicationBinding.revision)
    throw new Error('电源状态已变化，请在唤醒后重试');
}
export async function setHibernate(on: boolean, options: SleepPowerWrite = {}): Promise<RunResult & SleepTimeoutWriteResult> {
  const origin = options.origin === undefined ? 'ordinary' : options.origin;
  if (!['ordinary', 'boot-mode', 'runtime'].includes(origin)) throw new Error('系统休眠写入来源无效');
  const submitted = captureSleepPowerWrite(options, true);
  if (typeof on !== 'boolean') throw new Error('系统休眠参数无效');
  if (on) {
    await assertSleepPowerWritePublication(submitted);
    const before = await readHibernateState();
    await assertSleepPowerWritePublication(submitted);
    if (before.supportedKnown !== true || before.supported !== true) {
      throw new Error('S4 休眠支持未确认，未开启系统休眠');
    }
  }
  const r1 = await runSleepPowerCommand(['/hibernate', on ? 'on' : 'off'], 10000, submitted);
  await assertSleepPowerWritePublication(submitted);
  if (r1.exitCode !== 0) {
    throw new Error(`powercfg /hibernate ${on ? 'on' : 'off'} 失败：${(r1.stderr || r1.stdout).trim() || `exit ${r1.exitCode}`}`);
  }
  let result = r1;
  if (on) {
    // “系统休眠”必须使用完整 S4 休眠文件，不能降级为 reduced 类型。
    const r2 = await runSleepPowerCommand(['/hibernate', '/type', 'full'], 10000, submitted);
    await assertSleepPowerWritePublication(submitted);
    if (r2.exitCode !== 0) {
      throw new Error(`powercfg /hibernate /type full 失败：${(r2.stderr || r2.stdout).trim() || `exit ${r2.exitCode}`}`);
    }
    result = r2;
  }
  const confirmed = await readHibernateState();
  await assertSleepPowerWritePublication(submitted);
  if (confirmed.enabledKnown !== true || confirmed.enabled !== on) throw new Error('系统休眠回读未确认');
  if (on && confirmed.fullS4Available !== true) throw new Error('系统休眠已开启，但完整 S4 休眠未确认');
  return { ...result, saved: true, applied: true };
}
export async function readHibernateSize(signal?: AbortSignal): Promise<number | null> {
  try {
    const v = await registry.read('HKLM', 'SYSTEM\\CurrentControlSet\\Control\\Power', 'HiberFileSizePercent', signal);
    const n = Number(v);
    if ((typeof v === 'number' || typeof v === 'string' && v.trim() !== '') && Number.isInteger(n) && n >= 30 && n <= 100) return n;
  } catch {
    /* 忽略 */
  }
  return null;
}
export async function setHibernateSize(pct: number, options: SleepPowerWrite = {}): Promise<SleepTimeoutWriteResult> {
  const origin = options.origin === undefined ? 'ordinary' : options.origin;
  if (!['ordinary', 'boot-mode', 'runtime'].includes(origin)) throw new Error('休眠文件大小写入来源无效');
  const submitted = captureSleepPowerWrite(options, true);
  if (!Number.isFinite(pct)) throw new Error('休眠文件大小参数无效');
  const size = Math.max(30, Math.min(100, Math.round(pct)));
  requireSleepPowerAdmission(submitted);
  const before = await readHibernateState();
  await assertSleepPowerWritePublication(submitted);
  if (before.enabledKnown !== true || !before.enabled || before.fullS4Available !== true) {
    throw new Error('完整 S4 休眠未确认，未修改休眠文件大小');
  }
  const sizeResult = await runSleepPowerCommand(['/hibernate', '/size', String(size)], 10000, submitted);
  await assertSleepPowerWritePublication(submitted);
  if (sizeResult.exitCode !== 0) {
    throw new Error(`powercfg /hibernate /size 失败：${(sizeResult.stderr || sizeResult.stdout).trim() || `exit ${sizeResult.exitCode}`}`);
  }
  const confirmedSize = await readHibernateSize();
  await assertSleepPowerWritePublication(submitted);
  if (confirmedSize !== size) throw new Error('休眠文件大小回读不一致');
  // A matching registry size is not proof that full S4 is still available.
  // Get the capability receipt after that read, under the same write scope.
  const confirmed = await readHibernateState();
  await assertSleepPowerWritePublication(submitted);
  if (confirmed.enabledKnown !== true || !confirmed.enabled || confirmed.fullS4Available !== true)
    throw new Error('休眠文件大小回读不一致：完整 S4 休眠未确认');
  return { saved: true, applied: true };
}

// 物理内存总量（GB，浮点）。用于"休眠文件大小预估 = 内存 × 休眠文件百分比"。
// 用 Win32_ComputerSystem.TotalPhysicalMemory（字节）→ 转 GB。
// 只读、绝不抛异常；失败返回 null（UI 回退到"已开启/已关闭"文案）。
export async function readTotalMemoryGB(): Promise<number | null> {
  // 优先 native GlobalMemoryStatusEx（毫秒级）；兜底 WMI。
  const si = await nativeSysInfo();
  if (si && Number.isFinite(si.totalMemoryBytes) && si.totalMemoryBytes > 0)
    return si.totalMemoryBytes / (1024 * 1024 * 1024);
  try {
    const r = await shell.run('powershell', [
      '-NoProfile',
      '-Command',
      '(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory',
    ]);
    const bytes = Number((r.stdout || '').trim());
    if (Number.isFinite(bytes) && bytes > 0) return bytes / (1024 * 1024 * 1024);
  } catch {
    /* 忽略 */
  }
  return null;
}

// FxSound：AllUsers 启动文件夹快捷方式
const FX_LINK = 'C:\\Program Files\\FxSound LLC\\FxSound\\FxSound.exe';
// 公共启动目录：优先 native SHGetKnownFolderPath；兜底 PowerShell（旧 exe 兼容）
async function commonStartupDir(options: { strict?: boolean } = {}): Promise<string> {
  const si = await nativeSysInfo();
  if (si && si.commonStartup) return si.commonStartup;
  const r = await shell.run('powershell', [
    '-NoProfile',
    '-Command',
    '[Environment]::GetFolderPath("CommonStartup")',
  ]);
  if (options.strict && r.exitCode !== 0) throw new Error('公共启动目录读取失败，未确认开机入口状态');
  return (r.stdout || '').trim();
}
export async function fxExists(options: { strict?: boolean } = {}): Promise<boolean> {
  try {
    const dir = await commonStartupDir(options);
    if (!dir) {
      if (options.strict) throw new Error('公共启动目录未确认');
      return false;
    }
    return fs.exists(`${dir}\\FxSound.lnk`);
  } catch (error) {
    if (options.strict) throw error;
    return false;
  }
}
export async function fxSet(on: boolean): Promise<void> {
  const startDir = await commonStartupDir();
  const linkPath = `${startDir}\\FxSound.lnk`;
  if (on) {
    const r = await shell.run('powershell', [
      '-NoProfile',
      '-Command',
      `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${linkPath}');$s.TargetPath='${FX_LINK}';$s.WorkingDirectory='C:\\Program Files\\FxSound LLC\\FxSound';$s.Description='FxSound 音质优化';$s.Save()`,
    ]);
    if (r.exitCode !== 0 || !(await fs.exists(linkPath))) {
      throw new Error((r.stderr || r.stdout || '创建 FxSound 启动快捷方式失败').trim());
    }
  } else {
    if (await fs.exists(linkPath)) {
      const removed = await fs.remove(linkPath);
      if (!removed && await fs.exists(linkPath)) {
        throw new Error('无法删除 FxSound 启动快捷方式：' + linkPath);
      }
    }
  }
}

const GPU_SCHED_KEY = 'SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';
const GPU_SCHED_VALUE = 'HwSchMode';
// Read the selected ON/OFF setting. Without an override, read Windows' actual
// GPU state once; merely showing the page must never create a registry value.
export async function readHardwareGpuSchedule(origin?: TaskReadPower): Promise<boolean> {
  const power = origin ?? captureTaskBatchPower();
  const { powerScope, publicationRevision: powerPublicationRevision } = power;
  const check = () => {
    power.check();
    if (powerPublicationRevision === undefined || getSharedPowerLifecycle()?.publicationRevision !== powerPublicationRevision)
      throw new Error('电源状态已变化，未确认 GPU 计划状态');
  };
  check();
  const v = await registry.read('HKLM', GPU_SCHED_KEY, GPU_SCHED_VALUE);
  check();
  if (Number(v) === 2) return true;
  if (Number(v) === 1) return false;
  const state = await invoke<{ ok?: boolean; enabled?: boolean }>('gpuSchedule.getState', { powerScope, powerPublicationRevision });
  check();
  if (state?.ok === true && typeof state.enabled === 'boolean') return state.enabled;
  throw new Error('无法确认系统硬件加速GPU计划状态');
}
export async function writeHardwareGpuSchedule(on: boolean, power = captureTaskBatchPower()): Promise<boolean> {
  const {powerScope,publicationRevision:powerPublicationRevision}=power;
  const check = () => {
    power.check();
    if (powerPublicationRevision === undefined || getSharedPowerLifecycle()?.publicationRevision !== powerPublicationRevision)
      throw new Error('电源状态已变化，未确认 GPU 计划设置');
  };
  check();
  const requested = on ? 2 : 1;
  const ok = await invoke<boolean>('gpuSchedule.setOverride', {enabled:on,powerScope,powerPublicationRevision});
  check();
  if (ok !== true) return false;
  const current = await registry.read('HKLM', GPU_SCHED_KEY, GPU_SCHED_VALUE);
  check();
  if (Number(current) !== requested) return false;
  await power.confirm();
  check();
  return true;
}

// 控制中心与 RTSS 开机启动分别管理，各自读取和切换对应的任务计划。
const unconfirmedControlCenter = () => new Error('无法确认控制中心开机任务状态，请刷新后重试');
async function readControlCenterSlots(power?: TaskReadPower, logonEnabled = false): Promise<[boolean | null, boolean | null]> {
  const result = await readScheduledTaskState<{canonical: boolean | null; root: boolean | null;
    canonicalLogonEnabled: boolean | null; rootLogonEnabled: boolean | null}>(
    'bootTask.controlCenterPresent', {}, power);
  const slot = (value: unknown) => typeof value === 'boolean' ? value : null;
  if (logonEnabled) {
    const enabled = (presence: unknown, value: unknown) => presence === false ? false : presence === true ? slot(value) : null;
    return [enabled(result?.canonical, result?.canonicalLogonEnabled), enabled(result?.root, result?.rootLogonEnabled)];
  }
  return [slot(result?.canonical), slot(result?.root)];
}

export async function readBootMirrorState(power?: TaskReadPower): Promise<boolean> {
  const slots = await readControlCenterSlots(power, true);
  if (slots.includes(true)) return true;
  if (slots.includes(null)) throw unconfirmedControlCenter();
  return false;
}

export async function toggleBootMirror(on: boolean): Promise<boolean> {
  return setBootMirrorPreference(on);
}

let bootMirrorWriteTail: Promise<unknown> = Promise.resolve();
let bootMirrorPreferenceUnconfirmed = false;
function queueBootMirrorWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = bootMirrorWriteTail.then(operation);
  bootMirrorWriteTail = result.catch(() => {});
  return result;
}

function guardBootMirrorPower(power: TaskPower, generation: number): TaskPower {
  const check = () => { power.check(); assertSettingsGeneration(generation); };
  return { ...power, check, confirm: async () => { check(); await power.confirm(); check(); } };
}

function commitBootMirrorPreference(on: boolean, power: TaskPower, generation: number,
  changeTask = (guarded: TaskPower) => toggleTask(BOOT_CONTROL_CENTER_TASK, on, guarded)): Promise<boolean> {
  return queueBootMirrorWrite(async () => {
    const guarded = guardBootMirrorPower(bindScheduledTaskPower(power), generation);
    const { check, confirm, powerScope, publicationRevision } = guarded;
    check();
    // The scheduler can change the task before its final confirmation fails.
    // Healing may use the saved preference again only after both sides agree.
    bootMirrorPreferenceUnconfirmed = true;
    const observed = await changeTask(guarded);
    check();
    if (observed !== on) throw new Error('任务计划未达到请求状态');
    try {
      await updateSettings(settings => { check(); settings.startupDesired.bootControlCenter = observed; }, {},
        { powerScope, powerPublicationRevision: publicationRevision, check, confirm });
      await confirm();
    } catch (error) {
      throw new Error('任务已更改，但偏好未能保存：' + (error as Error).message);
    }
    bootMirrorPreferenceUnconfirmed = false;
    return observed;
  });
}

export async function setBootMirrorPreference(on: boolean, power = captureTaskBatchPower()): Promise<boolean> {
  return commitBootMirrorPreference(on, power, getSettingsGeneration());
}

export function healBootMirror(signal: AbortSignal): Promise<void> {
  const generation = getSettingsGeneration();
  return withStartupTaskPower(signal, (power, beforeRegistration) => queueBootMirrorWrite(async () => {
    const guarded = guardBootMirrorPower(power, generation);
    guarded.check();
    if (bootMirrorPreferenceUnconfirmed) return;
    const startup = await readSettingsSection('startupDesired');
    guarded.check();
    if (startup.bootControlCenter === true && !(await readBootMirrorState(guarded))) {
      guarded.check();
      await toggleTask(BOOT_CONTROL_CENTER_TASK, true, guarded, beforeRegistration);
    }
  }));
}

const rtssTaskDefinitions = ['unknown', 'missing', 'foreign', 'legacy', 'coordinated'] as const;
type RtssTaskSlot = {definition: (typeof rtssTaskDefinitions)[number]; enabled: boolean};
const rtssBootSlots = ['canonical', 'root'] as const;
const rtssBootTaskPath = (slot: (typeof rtssBootSlots)[number]) => slot === 'canonical' ? taskPath(BOOT_RTSS_TASK) : BOOT_RTSS_TASK;
const rtssTaskOwned = (slot: RtssTaskSlot) => slot.definition === 'legacy' || slot.definition === 'coordinated';
const rtssTaskStateError = () => Error('无法确认 RTSS 开机任务状态，请刷新后重试');
async function readRtssBootTasks(power?: TaskReadPower): Promise<Record<(typeof rtssBootSlots)[number], RtssTaskSlot>> {
  const facts = await readScheduledTaskState<Record<(typeof rtssBootSlots)[number], RtssTaskSlot>>('bootTask.rtssState', {}, power);
  for (const key of rtssBootSlots) {
    const slot = facts?.[key];
    if (!slot || !rtssTaskDefinitions.includes(slot.definition) || typeof slot.enabled !== 'boolean' ||
        (slot.enabled && !rtssTaskOwned(slot))) throw rtssTaskStateError();
  }
  return facts;
}
async function confirmedRtssBootTasks(power: TaskPower) {
  power.check();
  const facts = await readRtssBootTasks(power);
  power.check();
  if (rtssBootSlots.some(key => facts[key].definition === 'unknown')) throw rtssTaskStateError();
  return facts;
}
let rtssBootTaskWriteTail: Promise<unknown> = Promise.resolve();
function queueRtssBootTaskWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = rtssBootTaskWriteTail.then(fn);
  rtssBootTaskWriteTail = run.catch(() => {});
  return run;
}
async function removeOwnedRtssBootTasks(power: TaskPower, beforeDelete?: () => Promise<unknown>,
  verifyDefinition?: (path:string) => Promise<void>): Promise<number> {
  const admission = taskShellAdmission(power.powerScope, power.publicationRevision);
  let removed = 0;
  for (const key of rtssBootSlots) {
    if (!rtssTaskOwned((await confirmedRtssBootTasks(power))[key])) continue;
    const path = rtssBootTaskPath(key);
    if (beforeDelete) await beforeDelete();
    if (verifyDefinition) await verifyDefinition(path);
    await power.confirm();
    // Re-read ownership after the asynchronous admission readback, rather than
    // deleting all entries with the right name from the initial enumeration.
    if (!rtssTaskOwned((await confirmedRtssBootTasks(power))[key])) continue;
    const result = await shell.run('schtasks', ['/Delete','/TN',path,'/F'], 10000, undefined, admission);
    if (result.exitCode !== 0) throw Error('删除任务失败（可能需以管理员身份运行 YeManCC）');
    ++removed;
    power.check();
  }
  const result = await confirmedRtssBootTasks(power);
  if (rtssBootSlots.some(key => rtssTaskOwned(result[key]))) throw Error('RTSS 旧任务仍存在，请刷新后重试');
  await power.confirm();
  return removed;
}
export async function readBootRtssState(power?: TaskReadPower): Promise<boolean> {
  const facts = await readRtssBootTasks(power);
  if (rtssBootSlots.some(key => facts[key].enabled)) return true;
  if (rtssBootSlots.some(key => facts[key].definition === 'unknown')) throw rtssTaskStateError();
  return false;
}
export async function toggleBootRtss(on: boolean, submitted = captureTaskBatchPower()): Promise<boolean> {
  const power = bindScheduledTaskPower(submitted);
  return queueRtssBootTaskWrite(async () => {
    if (!on) {
      await removeOwnedRtssBootTasks(power);
      return false;
    }
    let facts = await confirmedRtssBootTasks(power);
    if (rtssBootSlots.some(key => facts[key].definition === 'legacy')) {
      await power.confirm();
      await invoke('bootTask.rtssMigrate', {powerScope:power.powerScope,powerPublicationRevision:rtssPowerPublication(power)}, {timeoutMs:15000});
      facts = await confirmedRtssBootTasks(power);
      if (rtssBootSlots.some(key => facts[key].definition === 'legacy')) throw Error('旧 RTSS 任务未能安全迁移，未启用');
    }
    if (!rtssBootSlots.some(key => facts[key].enabled)) {
      await power.confirm();
      facts = await confirmedRtssBootTasks(power);
      if (rtssBootSlots.some(key => facts[key].definition === 'legacy')) throw Error('发现未迁移的旧 RTSS 任务，未启用');
      const existing = rtssBootSlots.find(key => facts[key].definition === 'coordinated');
      if (rtssBootSlots.some(key => facts[key].enabled)) {
        // Another owner already enabled a confirmed coordinated task.
      } else if (existing) {
        const reply = await shell.run('schtasks', ['/Change','/TN',rtssBootTaskPath(existing),'/ENABLE'], 10000, undefined,
          taskShellAdmission(power.powerScope, power.publicationRevision));
        if (reply.exitCode !== 0) throw Error('启用 RTSS 任务失败');
      } else if (facts.canonical.definition !== 'missing' || await invoke<boolean>('bootTask.rtssCreate',
        {powerScope:power.powerScope,powerPublicationRevision:rtssPowerPublication(power)}, {timeoutMs:15000}) !== true)
        throw Error('创建 RTSS 任务失败，未替换同名任务');
    }
    const result = await confirmedRtssBootTasks(power);
    if (!rtssBootSlots.some(key => result[key].definition === 'coordinated' && result[key].enabled))
      throw Error('未确认已启用 RTSS 任务，请检查是否禁用了登录触发器');
    await power.confirm();
    return true;
  });
}

// Joyxoff：HKCU\...\Run
const JOY_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
export async function joyExists(): Promise<boolean> {
  try {
    const v = await registry.read('HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'Joyxoff');
    return !!v && String(v).toLowerCase().includes('joyxoff.exe');
  } catch {
    return false;
  }
}
export async function joySet(on: boolean): Promise<void> {
  if (on) {
    await registry.write('HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'Joyxoff', 'C:\\SOFT\\Joyxoff\\Joyxoff.exe');
  } else {
    await shell.run('reg', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'Joyxoff', '/f']);
  }
}

// 旋转检测（HKLM\...\AutoRotation\Enable）
export async function getRotationEnabled(): Promise<boolean | null> {
  try {
    const v = await registry.read('HKLM', 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AutoRotation', 'Enable');
    const n = Number(v);
    return Number.isFinite(n) ? n === 1 : null;
  } catch {
    return null;
  }
}

// Windows 任务栏搜索状态
export async function searchState(origin?: TaskReadPower): Promise<'hidden' | 'trimmed' | 'full'> {
  const status = await readScheduledTaskState<unknown>('startup.searchState', {}, origin);
  if (status === 'hidden' || status === 'trimmed' || status === 'full') return status;
  throw new Error('无法确认 Windows 搜索状态');
}
export async function openSearchFolder(isCurrent?: () => boolean, submitted = captureTaskBatchPower()): Promise<boolean> {
  return executePowerScoped('explorer.exe', ['C:\\SOFT\\精简掉的系统文件\\SearchHost'], isCurrent, bindScheduledTaskPower(submitted));
}

export async function openStartupTaskTool(submitted = captureTaskBatchPower()): Promise<boolean> {
  return executePowerScoped('C:\\SOFT\\开机启动-计划任务.exe', [], undefined, bindScheduledTaskPower(submitted));
}

/* =========================================================================
 *  Steam 大屏（对齐 HTA steam_* 段）
 * ========================================================================= */
function steamAddonDirectory(): string { return join(PC_DIR, 'YeManSteam'); }
export const STEAM_ADDONS = [
  { key: 'steamscale', name: '小黄鸭缩放插帧（Lossless Scaling）', exe: 'C:\\SOFT\\Lossless.Scaling\\LosslessScaling.exe', url: '' },
  { key: 'steamcheat', name: '游戏修改器合集（Game-Cheats-Manager）', exe: 'C:\\SOFT\\Game Cheats Manager\\Game Cheats Manager.exe', url: 'https://github.com/dyang886/Game-Cheats-Manager' },
] as const;
export type SteamAddonKey = (typeof STEAM_ADDONS)[number]['key'];
function addonTxtName(exe: string): string {
  const base = exe.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  return `${base}.txt`;
}
function addonTxtPath(key: SteamAddonKey): string {
  const cfg = STEAM_ADDONS.find((a) => a.key === key);
  const exe = cfg ? cfg.exe : key;
  return `${steamAddonDirectory()}\\${addonTxtName(exe)}`;
}
export async function steamAddonExists(key: SteamAddonKey): Promise<boolean> {
  return fs.exists(addonTxtPath(key));
}
export async function steamExeExists(key: SteamAddonKey): Promise<boolean> {
  const cfg = STEAM_ADDONS.find((a) => a.key === key);
  return cfg ? fs.exists(cfg.exe) : false;
}

function basenamePath(p: string): string {
  const m = p.match(/[^\\/]+$/);
  return m ? m[0] : p;
}

// The native owner preserves the user-selected advanced logon command.
// Reading or changing this setting never launches Steam.
export async function steamMasterOn(): Promise<boolean> {
  const state = await invoke<{known:boolean;enabled:boolean;conflict:boolean}>('steam.startup.get', {});
  if (state?.known !== true) throw new Error('Steam 开机启动状态读取失败');
  if (state.conflict) throw new Error('.earlystart 中有其他自定义命令，已保留');
  return state.enabled === true;
}
export async function steamMasterSet(on: boolean, repairCommand = false, options: BootPreferenceWrite = {}, power?: OriginalTaskPower | null): Promise<void> {
  const submitted = captureBootPreferenceWrite(options);
  if (!power?.current()) throw new Error('电源状态已变化，未发送 Steam 开机配置');
  const result = await invoke<{ok:boolean;enabled:boolean;service?:{ok?:boolean;known:boolean;installed:boolean;automatic:boolean;running:boolean;reason?:string;win32Error?:number}}>('steam.startup.set', { enabled: on, ...(repairCommand ? { repairCommand: true } : {}), ...power.wire, ...(submitted.origin ? { origin: submitted.origin } : {}), ...(submitted.bootContext ? { bootContext: submitted.bootContext } : {}) }, { timeoutMs: 6000 });
  if (result?.ok !== true || result.enabled !== on) throw new Error('Steam 开机启动设置未确认');
  const confirmed = await confirmSharedPowerPublication(power).catch(() => false);
  if (!confirmed && !on) throw new Error('Steam 开机命令已保存为关闭，电源状态已变化，未确认本次回执');
  if (on && (!confirmed || !result.service || result.service.ok !== true)) {
    const state=result.service;
    const detail=!confirmed||state?.reason==='service-power-expired'?'因电源状态变化，未确认服务就绪':!state?'当前原生版本未提供服务检查':state.reason==='service-missing'?'服务未安装':state.win32Error===5?'权限不足，请以管理员身份重试':state.reason==='service-start-pending'?'服务正在启动，尚未确认运行':state.reason||'状态未确认';
    throw new Error('Steam 开机命令已保存；EarlyStart Service '+detail);
  }
}
export async function steamRunning(): Promise<boolean> {
  // Presence is a Steam fact, even when an older host cannot report UI mode.
  const mask = 4;
  try {
    const facts = await invoke<{ available: boolean; version: number; requested: number; presence: number }>(
      'steamInformation.get', { mask }, { timeoutMs: 5000 });
    if (facts?.available === true && facts.version === 1 && facts.requested === mask &&
        (facts.presence === 0 || facts.presence === 1)) return facts.presence === 1;
    throw new Error('Steam 运行状态验证失败，请稍后重试');
  } catch (error) {
    if (!/^(?:unknown|unknown ipc cmd): steamInformation\.get$/i.test(String((error as Error)?.message))) throw error;
  }
  const p = await nativeProcRunning(['steam']);
  if (!p) throw new Error('Steam 运行状态验证失败，请稍后重试');
  return p['steam'];
}
export async function steamStop(state: import('./steamUi').SteamUiState, intent: { userInitiated: true }): Promise<void> {
  // Compatibility export delegates to the existing exact-client owner. The
  // lazy import keeps yeman/steamUi module initialization independent.
  const { steamUi } = await import('./steamUi');
  await steamUi.shutdown(state, intent);
}
let steamLaunchInFlight = false;
/** Only an actual in-flight command blocks another explicit launch. No time-based cooldown. */
export function steamLaunchPending(): boolean { return steamLaunchInFlight; }
export async function launchSteam(options?: { userInitiated: true; isCurrent?:()=>boolean; selectedExecutable?:string; powerScope?:SharedPowerWriteScope; power?:TaskPower; onNativeDispatch?:()=>void }): Promise<boolean> {
  if (options?.userInitiated !== true) throw new Error('Steam 只允许手动启动，不恢复上次启动操作');
  const selectedExecutable = options.selectedExecutable;
  if (selectedExecutable !== undefined && (typeof selectedExecutable !== 'string' || !/(?:^|[\\/])steam\.exe$/i.test(selectedExecutable)))
    throw new Error('Steam 启动路径无效');
  const power = options.power, powerScope = power?.powerScope ?? options.powerScope;
  const checkpoint = () => { power?.check(); if (options.isCurrent && !options.isCurrent()) throw new Error('Steam 启动请求已取消或过期'); };
  if (power && power.publicationRevision === undefined) throw new Error('电源状态未确认，未提交启动请求');
  checkpoint();
  if (steamLaunchInFlight) throw new Error('上一轮 Steam 启动请求尚未结束，请稍后确认');
  steamLaunchInFlight = true;
  try {
    // Native rechecks presence under the shared transaction lock. A separate
    // frontend process/CDP read only delays the user's explicit cold start.
    checkpoint();
    const result = await invoke<{ok:boolean;reason?:string;dispatched?:boolean;alreadyRunning?:boolean}>('steam.ui.launch', {
      userInitiated:true, ...(selectedExecutable===undefined?{}:{selectedExecutable}), ...(powerScope?{powerScope}:{}),
      ...(power?{powerPublicationRevision:power.publicationRevision}:{}),
    }, { timeoutMs: 10000 });
    if (result?.ok !== true) throw new Error('Steam 启动未发出：' + (result?.reason || '原生组件未确认，请更新 YMCC'));
    const dispatched = result.dispatched===true&&result.alreadyRunning===false;
    if (dispatched) options.onNativeDispatch?.();
    if (power) { await power.confirm(); checkpoint(); }
    return dispatched;
  } finally { steamLaunchInFlight = false; }
}

/** Explicit linked-program action. Only a literal Steam executable joins the Steam owner. */
export async function launchSteamAddon(executable:string, options?:{
  userInitiated:true;isCurrent?:()=>boolean;onDispatched?:()=>void;powerScope?:SharedPowerWriteScope;power?:TaskPower;onNativeDispatch?:()=>void;
}):Promise<boolean> {
  if (options?.userInitiated !== true) throw new Error('联动程序只允许手动启动');
  if (options.isCurrent && !options.isCurrent()) throw new Error('启动请求已取消或过期');
  if (/(?:^|[\\/])steam\.exe$/i.test(executable)) {
    const dispatched = await launchSteam({ ...options, selectedExecutable:executable });
    // Existing callers accept an already-running Steam session; only a new
    // dispatch owns action feedback for the Steam linked-program button.
    if (dispatched) options.onDispatched?.();
    return true;
  } else {
    const dispatched = await executePowerScoped(executable, [], options.isCurrent, options.power, options.onNativeDispatch);
    if (dispatched === true) options.onDispatched?.();
    return dispatched;
  }
}

export async function executePowerScoped(program: string, args: string[], isCurrent?: () => boolean,
  power = captureTaskBatchPower(), onNativeDispatch?: () => void): Promise<boolean> {
  const { powerScope, publicationRevision: powerPublicationRevision } = power;
  if (powerPublicationRevision === undefined) throw new Error('电源状态未确认，未提交启动请求');
  const check = () => {
    power.check();
    if (isCurrent && !isCurrent()) throw new Error('启动请求已取消或过期');
  };
  check();
  const dispatched = await invoke<boolean>('shell.executeScoped', { program, args, powerScope, powerPublicationRevision });
  // Record the native outcome separately from permission to present it.
  if (dispatched === true) onNativeDispatch?.();
  check();
  if (dispatched === true) await power.confirm();
  check();
  return dispatched === true;
}
