import { migrateControllerPersona } from './controllerPersona';
import { effectiveMonitorOutput } from './monitorHudVisibility';
import { rearmRtssOnMasterChange, rtssOsdBlocked } from './rtssOsdPolicy';
import { rememberOrdinaryBootPreferences, captureBootPreferenceWrite, assertBootPreferenceOwner, bootStartupReceiptOwner, guardFirstBootPreferenceWrite, type BootPreferenceWrite, type MonitorBootEdit } from './bootModeGlobalPreferences';
export { rememberOrdinaryPerformancePreferences } from './bootModeGlobalPreferences';
import { fs, settingsStore, type InputRuntimePower } from './api';
import { snapshotSettingsData } from './settingsSnapshot';
import { globalShortcutContainer, prepareGlobalShortcutEdit, retireBootGlobalShortcuts } from './bootModeSharedShortcuts';
import { SETTINGS_BASELINE, assertSupportedSettingsBaseline, hasCompletedSettingsBaseline, stampSettingsBaseline, equalSettingsDocuments, type ConfigurationBaseline } from './settingsBaseline';
import { createDefaultQuickApps } from './quickAppDefaults';
import { getSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope, type captureSharedPowerPublicationPermit } from './powerLifecycleState';
import { normalizeInputStartupPreferences } from './inputStartupPolicy';
import { computeInputConfigHash } from './inputConfigHash';
import { HC_MIN_GYRO_THRESHOLD_DPS } from './hcInputUtils';
import type { VirtualStartProtectionState } from './virtualOutputStatus';
import type { AxisCalibrationConfig } from './controllerCalibrationContract';
import type { BackgroundPosition } from './backgroundPosition';
import type { KeyFeedbackChannel, KeyFeedbackLevel, KeyFeedbackSettings } from './keyFeedback';

/**
 * One durable user-settings document for the whole application.
 *
 * The repository deliberately owns the read/modify/write transaction.  Feature
 * modules only update their section, so a future module cannot accidentally
 * erase another module's settings or fields added by a newer build.
 */
const DEFAULT_SETTINGS_DIR = 'C:\\SOFT\\YeMan\\PowerControl';
let settingsDir = DEFAULT_SETTINGS_DIR;
export let SETTINGS_FILE = `${settingsDir}\\yeman-settings.json`;
export let SETTINGS_BACKUP_FILE = `${SETTINGS_FILE}.bak`;

let settingsLocationResolved = false;
let settingsLocationExplicit = false;
let settingsLocationPromise: Promise<void> | null = null;

function bindSettingsDirectory(dir: string): void {
  settingsDir = dir.replace(/\//g, '\\').replace(/[\\]+$/, '');
  SETTINGS_FILE = settingsDir + '\\yeman-settings.json';
  SETTINGS_BACKUP_FILE = SETTINGS_FILE + '.bak';
}

export function setSettingsDirectory(dir: string): void {
  // Explicit test/adaptor directories supersede a late native discovery.
  settingsLocationExplicit = true;
  settingsLocationResolved = true;
  const nextDir = dir.replace(/\//g, '\\').replace(/[\\]+$/, '');
  if (nextDir.toLowerCase() === settingsDir.toLowerCase()) return;
  bindSettingsDirectory(nextDir);
  clearSettingsCache();
}

async function resolveSettingsLocation(): Promise<void> {
  if (settingsLocationResolved) return;
  if (!settingsStore.location) {
    // Legacy isolated adapters intentionally do not provide native discovery.
    settingsLocationResolved = true;
    return;
  }
  if (!settingsLocationPromise) {
    const generation = getSettingsGeneration();
    const task = (async () => {
      const location = await boundedSettingsIO(settingsStore.location(), '配置位置读取');
      assertSettingsGeneration(generation);
      if (settingsLocationExplicit) return;
      const dir = typeof location?.directory === 'string'
        ? location.directory.replace(/\//g, '\\').replace(/[\\]+$/, '') : '';
      const file = typeof location?.file === 'string' ? location.file.replace(/\//g, '\\') : '';
      if (!/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+)/i.test(dir + '\\') ||
          file.toLowerCase() !== (dir + '\\yeman-settings.json').toLowerCase()) {
        throw new Error('无法获取有效的原生配置位置');
      }
      // Initial binding precedes ALL settings I/O; it is not a user directory
      // switch and must not invalidate import-time queued module submissions.
      bindSettingsDirectory(dir);
      settingsLocationResolved = true;
    })();
    settingsLocationPromise = task;
  }
  const task = settingsLocationPromise;
  try { await task; }
  finally { if (settingsLocationPromise === task) settingsLocationPromise = null; }
}

export type JsonObject = Record<string, any>;
export type InputApplyStatus = 'unknown' | 'saved-pending' | 'host-acknowledged' | 'active' | 'rejected' | 'safe-stop';
export type SettingsSection =
  | 'ui'
  | 'background'
  | 'music'
  | 'gamepad'
  | 'performanceSchedule'
  | 'gameCustom'
  | 'tdp'
  | 'rtss'
  | 'cpu'
  | 'sleep'
  | 'quickApps'
  | 'startupDesired'
  | 'power'
  | 'tray'
  | 'autoclose'
  | 'fan'
  | 'input';

export interface InputSettingsSnapshot extends JsonObject {
  schemaVersion: number;
  revision: number;
  appliedRevision: number | null;
  appliedConfigHash: string | null;
  pendingConfigHash: string | null;
  hostAcknowledgedRevision: number | null;
  hostAcknowledgedConfigHash: string | null;
  applyStatus: InputApplyStatus;
  outputTarget: JsonObject;
  buttonMapping: JsonObject;
  gyroMotion: JsonObject;
  ownership: JsonObject;
  diagnostics: JsonObject;
  axisCalibration?: AxisCalibrationConfig & { deviceKey?: string };
}

export type SettingsCasResult =
  | { ok: true; revision: number; value: InputSettingsSnapshot; globalShortcutRules?: JsonObject }
  | { ok: false; reason: 'revision-conflict' | 'write-failed' | 'game-override-active' | 'cancelled' | 'virtual-start-protection-active'; currentRevision: number; value: InputSettingsSnapshot; startProtection?: VirtualStartProtectionState; globalShortcutRules?: JsonObject };

/** Pure CAS decision used by the durable writer and S-15 fixtures. */
export function evaluateInputCas(
  current: InputSettingsSnapshot,
  expectedRevision: number,
  patch: JsonObject,
): SettingsCasResult {
  if (current.revision !== expectedRevision) {
    return { ok: false, reason: 'revision-conflict', currentRevision: current.revision, value: snapshotSettingsData(current) };
  }
  const next = mergeSettings(current, patch) as InputSettingsSnapshot;
  // Global input and boot modes exclusively own input, including legacy files.
  next.gameOverride = null;
  next.schemaVersion = 1;
  next.revision = expectedRevision + 1;
  // A successful CAS is only a durable user-config save. It has not reached
  // InputHost, so it must begin T10 in saved-pending rather than "applied".
  next.pendingConfigHash = computeInputConfigHash(next);
  next.hostAcknowledgedRevision = null;
  next.hostAcknowledgedConfigHash = null;
  next.applyStatus = 'saved-pending';
  return { ok: true, revision: next.revision, value: structuredClone(next) };
}

/**
 * Pure write-outcome model for the input CAS transaction.  A durable write
 * failure must leave the caller on the pre-write snapshot so UI code cannot
 * report success (or advance its in-memory revision) before persistence.
 */
export function evaluateInputCasWrite(
  current: InputSettingsSnapshot,
  expectedRevision: number,
  patch: JsonObject,
  writeSucceeded: boolean,
): SettingsCasResult {
  const decision = evaluateInputCas(current, expectedRevision, patch);
  if (!decision.ok || writeSucceeded) return decision;
  return {
    ok: false,
    reason: 'write-failed',
    currentRevision: current.revision,
    value: snapshotSettingsData(current),
  };
}

export interface UnifiedSettings extends JsonObject {
  configurationBaseline?: ConfigurationBaseline;
  schemaVersion: number;
  baselineId: string;
  appVersionWritten?: string;
  ui: JsonObject;
  background: JsonObject;
  music: JsonObject;
  gamepad: JsonObject;
  performanceSchedule: JsonObject;
  gameCustom: JsonObject;
  tdp: JsonObject;
  rtss: JsonObject;
  cpu: JsonObject;
  sleep: JsonObject;
  quickApps: JsonObject;
  startupDesired: JsonObject;
  power: JsonObject;
  tray: JsonObject;
  autoclose: JsonObject;
  fan: JsonObject;
  input: InputSettingsSnapshot;
  extensions: JsonObject;
}

const DEFAULTS: UnifiedSettings = {
  schemaVersion: 1,
  baselineId: '2026-08-09-user-default',
  ui: {
    theme: 'blue-black',
    dynamicBackgroundEnabled: true,
    steamWallpaperPauseOnBattery: false,
    steamControllerCursorHide: true,
    steamMenuGameIdRepair: true,
    backgroundOpacity: 0.8,
    backgroundBlur: 0,
    backgroundPositionX: 50,
    backgroundPositionY: 50,
    videoBatteryPause: true,
    scheduleMonitor: true,
    steamChartAutoRefresh: 'none',
    gestureSummonEnabled: false,
  },
  background: { asset: {}, dynamic: {} },
  music: { folder: '', mode: 'random', volume: 0.11 },
  gamepad: {
    enabled: true,
    bDoubleMinimize: true,
    tdpShortcut: true,
    fpsShortcut: true,
    killGame: true,
    openKeyboard: true,
    returnDesktop: true,
    mouseToggle: true,
    mouseMode: 'auto',
    mouseBackend: 'ymcc',
    // HC ControllerPage parity: vibration strength multiplier plus device Aura
    // lighting (effect / colors / speed / brightness). Persisted here, applied
    // through native gamepad.setLed / gamepad.vibrate.
    feedback: {
      vibrationStrength: 70,
      lighting: {
        enabled: false,
        off: false,
        mode: 'solid',
        presetId: '',
        color: '#2ea6ff',
        color2: '#9d7cff',
        speed: 55,
        brightness: 65,
      },
    },
  },
  performanceSchedule: {
    version: 2,
    configured: true,
    enabled: true,
    templateDefaults: true,
    active: { ac: 'elite', dc: 'medium' },
    profiles: {},
  },
  gameCustom: { version: 1, entries: {} },
  rtss: {
    templateDefaults: true,
    frameRates: {
      ac: { fps: 120, ceiling: 120, lastFps: 120 },
      dc: { fps: 60, ceiling: 60, lastFps: 60 },
    },
  },
  tdp: {
    tdpMax: 120,
    fpsLimit: 120,
    float: { target: 120, profile: 'none', tdpStrategy: 'none' },
    autoApply: { boot: true, wake: true },
  },
  cpu: {
    profiles: {},
    active: 'balanced',
    autostart: {
      ccd: { enabled: true, mode: 0 },
      uv: { enabled: true, preset: 'off', vendor: 'amd' },
    },
    autoEnable: { mode: 'dc' },
    lock: {},
  },
  sleep: {
    mode: 'custom',
    sleepBluetooth: 'temporary',
    pauseGameOnSleep: true,
    retryOnEntryFailure: true,
    retryOnSleepTimeout: true,
    retryOnNonUserWake: false,
    factMonitorEnabled: false,
    sleepPowerPlanOptimizationEnabled: true,
    staticWakeAutoScanEnabled: true,
    wakePasswordEnabled: false,
    steamOverlayOffFix: false, // deprecated/abandoned; normalized off, no UI
    autoWakeRecovery: true,
  },
  quickApps: createDefaultQuickApps(),
  startupDesired: {
    virtualGamepadPersona: 'disabled',
    gyroPreset: 'off',
    bootControlCenter: true,
    steamOverlayOnBoot: true,
    gameBarControllerOnBoot: false,
    fanControl: false,
    rtss: false,
    energyStar: false,
    memoryCleanup: false,
    steamCommunity: false,
  },
  power: { scheme: {} },
  tray: { resident: false },
  autoclose: { enabled: false, procs: [] },
  fan: {
    // Formal fan integration is eligible by default; the UI remains hidden
    // until a successful handshake or remembered supported device identity.
    featureEnabled: true,
    configured: false,
    deviceIdentity: null,
    preset: 'balanced',
    motionEnabled: true,
    diagnosticLoggingEnabled: false,
  },
  input: {
    schemaVersion: 1,
    revision: 0,
    appliedRevision: null,
    appliedConfigHash: null,
    pendingConfigHash: null,
    hostAcknowledgedRevision: null,
    hostAcknowledgedConfigHash: null,
    applyStatus: 'unknown',
    outputTarget: {
      schemaVersion: 1,
      revision: 0,
      closure: 'UNENCLOSED',
      persona: 'disabled',
      descriptorHash: null,
      buttonMappingEnabled: false,
      gyroEnabled: false,
      visibilityPolicy: 'hidden',
      // 背键映射 Phase A（背键映射A任务书 2026-09-14 S5）：默认 off。
      backMapping: false,
    },
    buttonMapping: { schemaVersion: 1, revision: 0, closure: 'UNENCLOSED', profileId: 'default', rules: {} },
    bootModeShortcuts: null,
    gyroMotion: {
      schemaVersion: 1, revision: 0, closure: 'UNENCLOSED', enabled: false,
      provider: null, unit: null, calibrationId: null,
      // E7 回退（第七十七批 E-①，2026-09-12 用户批准）：outputMode 默认恢复 'disabled'
      // （E7 曾改为 'virtual-stick'，实测引入惯性体感，用户裁决回退）。
      // 'disabled' = 未配置输出即无映射（HC actionType=Disabled 等价，fail-closed）。
      outputMode: 'disabled',
      motionInput: 'local-space', motionMode: 'off', motionTrigger: null,
      steeringAxis: 'roll',
      gyroMultiplier: 1, accelerometerMultiplier: 1, gyroThreshold: 2000, motionSensitivityX: 1.5, motionSensitivityY: 1.5,
      gyroWeight: 1.8, velocityMode: 'default', velocityScale: 1,
      innerDeadzone: 1, outerDeadzone: 0, deadzone: 1, antiDeadzone: 20, outputShape: 'default', invertHorizontal: false, invertVertical: false,
      aimingSightsMultiplier: 0.3, aimingSightsTrigger: '',
      // 用户裁决（2026-09-30）：无数据时默认预设为 FPS 射击（原缺省为「自定义」）。
      preset: 'fps', outputStick: 'right', outputAxis: 'xy', calibration: null, autoCalibrate: true,
      // 用户裁决（2026-09-29）：虚拟手柄联动默认开启。
      virtualPadLink: true,
    },
    ownership: { schemaVersion: 1, mode: 'ymcc-semantic', frontendSummonVirtualControl: false, frontendIsolationEnabled: true, externalControllerPriority: false },
    diagnostics: { inputLoggingEnabled: false },
  },
  extensions: {},
};

let settingsGeneration = 0;
let cache: UnifiedSettings | null = null;
let verifiedVersion: { document: UnifiedSettings; stamp: string } | null = null;
function stampFor(document: UnifiedSettings | null): string | null {
  return verifiedVersion?.document === document ? verifiedVersion.stamp : null;
}

const SETTINGS_IO_TIMEOUT_MS = 3000;
const SETTINGS_LOAD_TIMEOUT_MS = 8000;
const SETTINGS_MAX_BYTES = 4 * 1024 * 1024;
export interface SettingsRecoveryState {
  status: 'ready' | 'runtime-fallback';
  reason: 'corrupt' | 'unsupported' | 'read-failed' | 'write-failed' | null;
  source: 'main' | 'backup' | 'defaults' | 'cache';
  persisted: boolean;
  message: string;
}
let recoveryState: SettingsRecoveryState = {
  status: 'ready', reason: null, source: 'main', persisted: false, message: '',
};

/** Runtime availability is separate from a durable save/Host acknowledgement. */
export function getSettingsRecoveryState(): SettingsRecoveryState {
  return { ...recoveryState };
}

async function boundedSettingsIO<T>(operation: Promise<T>, label: string, timeout = SETTINGS_IO_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时`)), timeout);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

function runtimeSettings(candidate: UnifiedSettings = normalizeSettings(DEFAULTS)): UnifiedSettings {
  const next = snapshotSettingsData(candidate);
  next.startupDesired = { ...next.startupDesired, virtualGamepadPersona: 'disabled', gyroPreset: 'off', steamOverlayOnBoot: false, fanControl: false, rtss: false, energyStar: false, memoryCleanup: false, steamCommunity: false };
  next.performanceSchedule.enabled = false;
  next.performanceSchedule.suspended = true;
  if (next.performanceSchedule.hyperThreadPolicy === 'off') next.performanceSchedule.hyperThreadPolicy = 'default';
  next.tdp.autoApply = { ...next.tdp.autoApply, boot: false, wake: false };
  next.cpu.autoEnable = { ...next.cpu.autoEnable, mode: 'off' };
  // Match native safe-stop on the detached fallback only. A retry rereads the original intent.
  delete next.cpu.ccdMode;
  delete next.cpu.undervolt;
  next.cpu.autostart.ccd.enabled = false;
  next.cpu.autostart.uv.enabled = false;
  next.fan.featureEnabled = false;
  next.fan.motionEnabled = false;
  next.sleep.autoWakeRecovery = false;
  next.sleep.staticWakeAutoScanEnabled = false;
  next.sleep.sleepPowerPlanOptimizationEnabled = false;
  next.input.outputTarget.persona = 'disabled';
  next.input.outputTarget.buttonMappingEnabled = false;
  next.input.outputTarget.gyroEnabled = false;
  next.input.outputTarget.descriptorHash = null;
  next.input.outputTarget.closure = 'UNENCLOSED';
  next.input.gyroMotion.enabled = false;
  next.input.gyroMotion.outputMode = 'disabled';
  next.input.gyroMotion.motionMode = 'off';
  next.input.appliedRevision = null;
  next.input.appliedConfigHash = null;
  next.input.pendingConfigHash = null;
  next.input.hostAcknowledgedRevision = null;
  next.input.hostAcknowledgedConfigHash = null;
  next.input.applyStatus = 'safe-stop';
  return next;
}

class UnsupportedSettingsError extends Error {}

export function getSettingsGeneration(): number { return settingsGeneration; }

// Compare only curve intent already observed by the latest settings read. Changes
// to device identity, diagnostic logging and the sidebar do not replace a curve.
export function fanStartupCurveKey(source?: JsonObject): string | undefined {
  if (!source && (recoveryState.status !== 'ready' || !recoveryState.persisted)) return;
  const fan = source ?? cache?.fan;
  if (fan) return JSON.stringify([fan.preset, fan.nodes, fan.presetCurves]);
}

// Resident consumers compare the already observed section. Explicit reads and
// successful commits replace cache; a steady controller never stats the file.
// Section revisions avoid invalidation from unrelated input/logging changes.
const observedSectionRevisions = new Map<SettingsSection, { document: UnifiedSettings; json: string; revision: number }>();
export function getSettingsSectionRevision(section: SettingsSection): number | null {
  if (!cache) return null;
  const previous = observedSectionRevisions.get(section);
  if (previous?.document === cache) return previous.revision;
  const json = JSON.stringify(cache[section] ?? {});
  const revision = previous ? previous.revision + (previous.json === json ? 0 : 1) : 1;
  observedSectionRevisions.set(section, { document: cache, json, revision });
  return revision;
}


export function assertSettingsGeneration(generation: number): void {
  if (generation !== settingsGeneration) throw new Error('配置缓存已失效或目录已切换，旧请求已取消');
}
let loadPromise: Promise<UnifiedSettings> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Deep merge detached data, replace arrays/primitives, and retain unknown keys. */
export function mergeSettings<T>(base: T, patch: any): T {
  // Neither defaults nor caller-owned reactive records/arrays may enter cache
  // by reference. Copy both inputs once, then merge only detached data.
  return mergeSettingsSnapshots(snapshotSettingsData(base), snapshotSettingsData(patch));
}

function mergeSettingsSnapshots<T>(base: T, patch: any): T {
  if (!isObject(base) || !isObject(patch)) return (patch === undefined ? base : patch) as T;
  const out: JsonObject = { ...(base as JsonObject) };
  for (const [key, value] of Object.entries(patch)) {
    const merged = isObject(value) && Object.prototype.hasOwnProperty.call(out, key) && isObject(out[key])
      ? mergeSettingsSnapshots(out[key], value) : value;
    Object.defineProperty(out, key, { value: merged, enumerable: true, configurable: true, writable: true });
  }
  return out as T;
}

/** Explicit old FPS values need migration; injected defaults are not user intent. */
function hasLegacyFrameRates(source: JsonObject): boolean {
  if (isObject(source.tdp) && typeof source.tdp.fpsLimit === 'number' && Number.isFinite(source.tdp.fpsLimit)) return true;
  const profiles = isObject(source.performanceSchedule) && isObject(source.performanceSchedule.profiles)
    ? source.performanceSchedule.profiles : {};
  return Object.values(profiles).some((side) => isObject(side) && Object.values(side).some((profile) =>
    isObject(profile) && typeof profile.fpsTarget === 'number' && Number.isFinite(profile.fpsTarget)));
}

function performanceTemplateDefaults(source: JsonObject): boolean {
  if (!Object.prototype.hasOwnProperty.call(source, 'performanceSchedule')) return true;
  const schedule = isObject(source.performanceSchedule) ? source.performanceSchedule : null;
  if (!schedule || Object.prototype.hasOwnProperty.call(schedule, 'controls') ||
      schedule.profiles !== undefined && !isObject(schedule.profiles) ||
      isObject(schedule.profiles) && Object.keys(schedule.profiles).length > 0) return false;
  if (schedule.templateDefaults !== undefined) return schedule.templateDefaults === true;
  // The exact untouched document written before the provenance marker existed.
  return schedule.version === 2 && schedule.configured === true && schedule.enabled === true &&
    isObject(schedule.active) && schedule.active.ac === 'elite' && schedule.active.dc === 'medium' && Object.keys(schedule.active).length === 2 &&
    isObject(schedule.profiles) && Object.keys(schedule.profiles).length === 0 &&
    Object.keys(schedule).every(key => ['version', 'configured', 'enabled', 'active', 'profiles'].includes(key));
}

export function normalizeSettings(raw: unknown): UnifiedSettings {
  const source = isObject(raw) ? raw : {};
  assertSupportedSettingsBaseline(source);
  const merged = mergeSettings(DEFAULTS, source) as UnifiedSettings;
  function repairShape(value: JsonObject, template: JsonObject): void {
    for (const [key, expected] of Object.entries(template)) {
      if (isObject(expected)) {
        if (!isObject(value[key])) value[key] = structuredClone(expected);
        else repairShape(value[key], expected);
      } else if (Array.isArray(expected)) {
        if (!Array.isArray(value[key])) value[key] = structuredClone(expected);
      } else if (expected !== null && (typeof value[key] !== typeof expected ||
          (typeof expected === 'number' && !Number.isFinite(value[key])))) {
        value[key] = expected;
      }
    }
  }
  repairShape(merged as unknown as JsonObject, DEFAULTS as unknown as JsonObject);
  // Invalid saved modes stay off; only absent modes inherit the automatic default.
  const savedMouseMode = isObject(source.gamepad) ? source.gamepad.mouseMode : undefined;
  if (savedMouseMode !== undefined && !['off', 'auto', 'on'].includes(savedMouseMode)) merged.gamepad.mouseMode = 'off';
  // Match the native startup reader for damaged backends. Preserve recognized legacy values for migration.
  const savedMouseBackend = isObject(source.gamepad) ? source.gamepad.mouseBackend : undefined;
  if (savedMouseBackend !== undefined && !['ymcc', 'joyxoff', 'gamebar', 'steam'].includes(savedMouseBackend))
    merged.gamepad.mouseBackend = 'joyxoff';
  // Missing input uses intentional defaults; damaged saved input never inherits
  // their provenance just because DEFAULTS supplied finite display numbers.
  merged.performanceSchedule.templateDefaults = performanceTemplateDefaults(source);
  if (!isObject(merged.sleep)) merged.sleep = structuredClone(DEFAULTS.sleep);
  // Preserve an explicit legacy choice; missing preferences stay off.
  if (isObject(source.sleep) && typeof source.sleep.retryOnNonUserWake !== 'boolean' &&
      typeof source.sleep.resleepEnabled === 'boolean')
    merged.sleep.retryOnNonUserWake = source.sleep.resleepEnabled;
  // Older builds coupled automatic wake scans to power-plan repair. Preserve
  // that saved choice once, then keep the new independent switch authoritative.
  if (!isObject(source.sleep) || typeof source.sleep.staticWakeAutoScanEnabled !== 'boolean')
    merged.sleep.staticWakeAutoScanEnabled = merged.sleep.sleepPowerPlanOptimizationEnabled !== false;
  // This abandoned key can survive older imports, but can never become active.
  if (merged.sleep.sleepBluetooth !== 'keep' && merged.sleep.sleepBluetooth !== 'off')
    merged.sleep.sleepBluetooth = 'temporary';
  merged.sleep.steamOverlayOffFix = false;
  if (typeof merged.sleep.autoWakeRecovery !== 'boolean') merged.sleep.autoWakeRecovery = false;
  // An explicit saved frame pair predates the fresh-template marker unless stated otherwise.
  if (isObject(source.rtss) && isObject(source.rtss.frameRates) && source.rtss.templateDefaults === undefined) merged.rtss.templateDefaults = false;
  const savedFrames = isObject(source.rtss) && isObject(source.rtss.frameRates) ? source.rtss.frameRates : null;
  if (!savedFrames && hasLegacyFrameRates(source)) {
    // Do not let new AC/DC defaults hide a user's older scalar/profile FPS.
    delete merged.rtss.frameRates;
  }
  const startup = isObject(merged.startupDesired) ? merged.startupDesired : {};
  merged.startupDesired = { ...startup, ...normalizeInputStartupPreferences(startup) };
  merged.schemaVersion = Number.isFinite(Number(merged.schemaVersion))
    ? Math.max(1, Math.floor(Number(merged.schemaVersion)))
    : 1;
  if (typeof merged.baselineId !== 'string' || !merged.baselineId) {
    merged.baselineId = DEFAULTS.baselineId;
  }
  if (!isObject(merged.input)) merged.input = structuredClone(DEFAULTS.input);
  const input = merged.input as Partial<InputSettingsSnapshot>;
  input.schemaVersion = Number.isSafeInteger(Number(input.schemaVersion)) ? Math.max(1, Math.floor(Number(input.schemaVersion))) : 1;
  input.revision = Number.isSafeInteger(Number(input.revision)) ? Math.max(0, Math.floor(Number(input.revision))) : 0;
  input.appliedRevision = input.appliedRevision == null ? null : ((typeof input.appliedRevision === 'number' && Number.isSafeInteger(input.appliedRevision)) ? Math.max(0, Math.floor(Number(input.appliedRevision))) : null);
  input.appliedConfigHash = typeof input.appliedConfigHash === 'string' ? input.appliedConfigHash : null;
  input.pendingConfigHash = typeof input.pendingConfigHash === 'string' ? input.pendingConfigHash : null;
  input.hostAcknowledgedRevision = input.hostAcknowledgedRevision == null ? null : ((typeof input.hostAcknowledgedRevision === 'number' && Number.isSafeInteger(input.hostAcknowledgedRevision)) ? Math.max(0, Math.floor(Number(input.hostAcknowledgedRevision))) : null);
  input.hostAcknowledgedConfigHash = typeof input.hostAcknowledgedConfigHash === 'string' ? input.hostAcknowledgedConfigHash : null;
  const legacyApplyStatus = String(input.applyStatus);
  if (legacyApplyStatus === 'pending') input.applyStatus = 'saved-pending';
  else if (legacyApplyStatus === 'applied') input.applyStatus = 'active';
  else if (!['unknown', 'saved-pending', 'host-acknowledged', 'active', 'rejected', 'safe-stop'].includes(legacyApplyStatus)) input.applyStatus = 'unknown';
  const ownership = isObject(input.ownership) ? input.ownership : structuredClone(DEFAULTS.input.ownership);
  ownership.frontendIsolationEnabled = ownership.frontendIsolationEnabled !== false;
  ownership.externalControllerPriority = ownership.externalControllerPriority === true;
  // Missing means off; preserve the frozen default document for old installs.
  if ('fseWakeReconnect' in ownership) ownership.fseWakeReconnect = ownership.fseWakeReconnect === true;
  input.ownership = ownership;
  const target = isObject(input.outputTarget) ? input.outputTarget : {};
  target.schemaVersion = Number.isSafeInteger(Number(target.schemaVersion)) ? Math.max(1, Math.floor(Number(target.schemaVersion))) : 1;
  target.revision = Number.isSafeInteger(Number(target.revision)) ? Math.max(0, Math.floor(Number(target.revision))) : 0;
  if (!['CLOSED', 'UNENCLOSED', 'NOT-APPLICABLE'].includes(String(target.closure))) target.closure = 'UNENCLOSED';
  const previousPersona = target.persona;
  target.persona = migrateControllerPersona(previousPersona);
  if (previousPersona !== target.persona) {
    target.descriptorHash = null; target.closure = 'UNENCLOSED';
    input.appliedRevision = null; input.appliedConfigHash = null; input.pendingConfigHash = null;
    input.hostAcknowledgedRevision = null; input.hostAcknowledgedConfigHash = null; input.applyStatus = 'saved-pending';
  }
  // Retire an existing legacy owner without adding a runtime claim to the
  // frozen factory defaults or rewriting documents that never had one.
  if (Object.prototype.hasOwnProperty.call(input, 'gameOverride')) input.gameOverride = null;
  if (!['hidden', 'project-only', 'unavailable'].includes(String(target.visibilityPolicy))) target.visibilityPolicy = 'hidden';
  target.buttonMappingEnabled = target.buttonMappingEnabled === true;
  target.gyroEnabled = target.gyroEnabled === true;
  // 背键映射 Phase A（背键映射A任务书 2026-09-14 S5）：默认 false；
  // 仅 persona==steamdeck 且物理机≠真 Deck 时 native 门控生效。
  target.backMapping = target.backMapping === true;
  // GP-FAMILY-CAPABILITY-4 C4-D2：通用 OEM→rear 映射（可空、默认空）。
  // 键 = canonical OEM 键名（nativeKeyboardShortcutMaskBit 的 bit20+ 段），
  // 值 = left/right/both/off；非法值丢弃，无有效项则删除字段（未配置 = 零行为变化）。
  if (isObject(target.oemRearMap)) {
    const oemRearMap: JsonObject = {};
    for (const [key, value] of Object.entries(target.oemRearMap as JsonObject)) {
      if (typeof value !== 'string') continue;
      const norm = value.trim().toLowerCase();
      if (norm === 'left' || norm === 'right' || norm === 'both' || norm === 'off') oemRearMap[key] = norm;
    }
    if (Object.keys(oemRearMap).length > 0) target.oemRearMap = oemRearMap;
    else delete target.oemRearMap;
  } else {
    delete target.oemRearMap;
  }
  target.descriptorHash = typeof target.descriptorHash === 'string' ? target.descriptorHash : null;
  input.outputTarget = target;
  const mapping = isObject(input.buttonMapping) ? input.buttonMapping : {};
  mapping.schemaVersion = Number.isSafeInteger(Number(mapping.schemaVersion)) ? Math.max(1, Math.floor(Number(mapping.schemaVersion))) : 1;
  mapping.revision = Number.isSafeInteger(Number(mapping.revision)) ? Math.max(0, Math.floor(Number(mapping.revision))) : 0;
  if (!['CLOSED', 'UNENCLOSED', 'NOT-APPLICABLE'].includes(String(mapping.closure))) mapping.closure = 'UNENCLOSED';
  mapping.profileId = typeof mapping.profileId === 'string' && mapping.profileId.trim() ? mapping.profileId : 'default';
  if (!isObject(mapping.rules)) mapping.rules = {};
  input.buttonMapping = mapping;
  const motion = isObject(input.gyroMotion) ? input.gyroMotion : {};
  const motionSource = isObject((source as any).input?.gyroMotion) ? (source as any).input.gyroMotion : {};
  motion.schemaVersion = Number.isSafeInteger(Number(motion.schemaVersion)) ? Math.max(1, Math.floor(Number(motion.schemaVersion))) : 1;
  motion.revision = Number.isSafeInteger(Number(motion.revision)) ? Math.max(0, Math.floor(Number(motion.revision))) : 0;
  if (!['CLOSED', 'UNENCLOSED', 'NOT-APPLICABLE'].includes(String(motion.closure))) motion.closure = 'UNENCLOSED';
  motion.enabled = motion.enabled === true;
  motion.provider = typeof motion.provider === 'string' && motion.provider.trim() ? motion.provider : null;
  motion.unit = typeof motion.unit === 'string' && motion.unit.trim() ? motion.unit : null;
  motion.calibrationId = typeof motion.calibrationId === 'string' && motion.calibrationId.trim() ? motion.calibrationId : null;
  if (!['virtual-stick', 'disabled'].includes(String(motion.outputMode))) motion.outputMode = 'disabled';
  if (!['local-space', 'player-space', 'world-space', 'joystick-steering'].includes(String(motion.motionInput))) motion.motionInput = 'local-space';
  // HC Profile.SteeringAxis: Roll=0, Yaw=1, Auto=2 (default Roll).
  if (!['roll', 'yaw', 'auto'].includes(motion.steeringAxis)) motion.steeringAxis = 'roll';
  if (!['off', 'on', 'toggle'].includes(String(motion.motionMode))) motion.motionMode = 'off';
  motion.motionTrigger = typeof motion.motionTrigger === 'string' && motion.motionTrigger.trim() ? motion.motionTrigger : null;
  const finite = (value: unknown, fallback: number, min: number, max: number) => {
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, value)) : fallback;
  };
  // HC ProfilesPage motion controls expose both producer multipliers as
  // 0.1..3.0; do not widen the durable schema to a YMCC-only 0..10 range.
  motion.gyroMultiplier = finite(motion.gyroMultiplier, 1, 0.1, 3);
  motion.accelerometerMultiplier = finite(motion.accelerometerMultiplier, 1, 0.1, 3);
  // HC GamepadMotion clamps threshold-calibration input to minGyro=124 but
  // does not impose a 2000-dps maximum; 2000 is its default calibration value.
  motion.gyroThreshold = finite(motion.gyroThreshold, 2000, HC_MIN_GYRO_THRESHOLD_DPS, Number.MAX_VALUE);
  motion.motionSensitivityX = finite(motion.motionSensitivityX, 1.5, 0.1, 3);
  motion.motionSensitivityY = finite(motion.motionSensitivityY, 1.5, 0.1, 3);
  // HC profiles persist this as a SortedDictionary. Its editor creates 49
  // nodes at 1/48 increments, but ProcessMotion works with any valid set of
  // at least two ordered nodes. Sort here to retain that storage semantic and
  // reject duplicate/invalid keys. Absence selects HC's default 49 nodes at
  // 0.5 in the native mapper.
  const sensitivityArray = Array.isArray(motion.motionSensitivityArray) ? motion.motionSensitivityArray : null;
  const normalizedSensitivityArray = sensitivityArray?.map((node: unknown) => {
    if (!Array.isArray(node) || node.length !== 2) return null;
    if (typeof node[0] !== 'number' || typeof node[1] !== 'number') return null;
    const key = node[0];
    const value = node[1];
    return Number.isFinite(key) && Number.isFinite(value) && key >= 0 && key <= 1 && value >= 0 && value <= 1
      ? [key, value] as [number, number]
      : null;
  });
  if (normalizedSensitivityArray && normalizedSensitivityArray.length >= 2 && normalizedSensitivityArray.every((node) => node !== null)) {
    const ordered = (normalizedSensitivityArray as [number, number][]).sort((left, right) => left[0] - right[0]);
    if (ordered.every((node, index) => index === 0 || node[0] > ordered[index - 1][0])) motion.motionSensitivityArray = ordered;
    else delete motion.motionSensitivityArray;
  } else {
    delete motion.motionSensitivityArray;
  }
  // 用户裁决（2026-09-29）：默认 1.8，上限放宽到 3（原 HC 口径 1.0..2.0）。
  motion.gyroWeight = finite(motion.gyroWeight, 1.8, 1, 3);
  // HC AxisActions.ResponseCurvePoints (AxisActions.cs:36-44): optional 0..1
  // control points. Absence means the linear identity curve (no-op); when
  // present, require at least two finite ordered points with strictly ascending
  // keys, mirroring the motionSensitivityArray retention rules.
  const responseCurve = Array.isArray(motion.responseCurvePoints) ? motion.responseCurvePoints : null;
  const normalizedResponseCurve = responseCurve?.map((node: unknown) => {
    if (!Array.isArray(node) || node.length !== 2) return null;
    if (typeof node[0] !== 'number' || typeof node[1] !== 'number') return null;
    const ckey = node[0];
    const cvalue = node[1];
    return Number.isFinite(ckey) && Number.isFinite(cvalue) && ckey >= 0 && ckey <= 1 && cvalue >= 0 && cvalue <= 1
      ? [ckey, cvalue] as [number, number]
      : null;
  });
  if (normalizedResponseCurve && normalizedResponseCurve.length >= 2 && normalizedResponseCurve.every((node) => node !== null)) {
    const orderedCurve = (normalizedResponseCurve as [number, number][]).sort((left, right) => left[0] - right[0]);
    if (orderedCurve.every((node, index) => index === 0 || node[0] > orderedCurve[index - 1][0])) motion.responseCurvePoints = orderedCurve;
    else delete motion.responseCurvePoints;
  } else {
    delete motion.responseCurvePoints;
  }
  if (!['default', 'velocity'].includes(String(motion.velocityMode))) motion.velocityMode = 'default';
  motion.velocityScale = finite(motion.velocityScale, 1, 0, 10);
  // Legacy alias: old snapshots could persist `deadzone` (inner deadzone) without
  // `innerDeadzone`. Promote it BEFORE clamping so an inner-only old value is not
  // zeroed (UI read fallback GyroMotionView.vue:258). Native consumes innerDeadzone
  // only (main.cpp:5239); the alias stays a durable-schema compat shim.
  // DEFAULTS already merged innerDeadzone:1, so presence must be judged on the
  // original source object with an own-property check.
  if (!('innerDeadzone' in motionSource) && typeof motionSource.deadzone === 'number' &&
      Number.isFinite(motionSource.deadzone)) motion.innerDeadzone = motionSource.deadzone;
  motion.innerDeadzone = Math.round(finite(motion.innerDeadzone, 1, 0, 25));
  motion.outerDeadzone = Math.round(finite(motion.outerDeadzone, 0, 0, 25));
  motion.deadzone = motion.innerDeadzone;
  // Inner/outer stay 0..25%. Anti-deadzone default 20%, max 40% (user 2026-09-16).
  motion.antiDeadzone = Math.round(finite(motion.antiDeadzone, 20, 0, 40));
  // HC SettingsMode1/Profile sliders: SteeringMaxAngle 10..80 degrees,
  // SteeringPower 0.2..5, and SteeringDeadzone 0..5 degrees.
  motion.steeringMaxAngle = finite(motion.steeringMaxAngle, 30, 10, 80);
  motion.steeringPower = finite(motion.steeringPower, 1, 0.2, 5);
  motion.steeringDeadzone = finite(motion.steeringDeadzone, 0, 0, 5);
  if (!['default', 'circle', 'cross', 'square'].includes(String(motion.outputShape))) motion.outputShape = 'default';
  // HC AimingSights: multiplier 0..2 optional, trigger a control-name string or null.
  // 用户裁决（2026-09-29）：默认 0.3（30% 变慢）。
  motion.aimingSightsMultiplier = finite(motion.aimingSightsMultiplier, 0.3, 0, 2);
  motion.aimingSightsTrigger = typeof motion.aimingSightsTrigger === 'string' && motion.aimingSightsTrigger.trim() ? motion.aimingSightsTrigger.trim() : null;
  motion.invertHorizontal = motion.invertHorizontal === true;
  motion.invertVertical = motion.invertVertical === true;
  // 用户裁决（2026-09-30）：缺省/非法值一律回落 FPS（无数据默认预设 = FPS）；
  // 'off' 是历史关闭档，仍原样保留（视图侧回读为上次激活预设）。
  if (!['off', 'fps', 'racing', 'custom', 'steam'].includes(String(motion.preset))) motion.preset = 'fps';
  if (!['left', 'right'].includes(String(motion.outputStick))) motion.outputStick = 'right';
  if (!['xy', 'x'].includes(String(motion.outputAxis))) motion.outputAxis = 'xy';
  motion.autoCalibrate = motion.autoCalibrate !== false;
  // 用户裁决（2026-09-29）：虚拟手柄联动默认 true（旧配置缺省即视为开启）。
  motion.virtualPadLink = motion.virtualPadLink !== false;
  if (isObject(motion.presets)) {
    for (const preset of Object.values(motion.presets)) {
      if (isObject(preset)) {
        preset.autoCalibrate = preset.autoCalibrate !== false;
        delete preset.gyroMode;
      }
    }
  }
  // Legacy dead fields: axisOrder / axisMatrix were never consumed by native or
  // mapper (T22-BUS-P75) and have no HC equivalent; drop them so a stale config
  // cannot masquerade as an axis-order customization.
  if ('axisOrder' in motion) delete (motion as Record<string, unknown>).axisOrder;
  if ('axisMatrix' in motion) delete (motion as Record<string, unknown>).axisMatrix;
  input.gyroMotion = motion;
  retireBootGlobalShortcuts(merged);
  stampSettingsBaseline(merged);
  return merged;
}

const normalize = normalizeSettings;

function exceedsSettingsTextLimit(text: string, maxBytes: number): boolean {
  // TextEncoder emits one to three UTF-8 bytes per UTF-16 code unit on average
  // (a valid surrogate pair uses four bytes; a lone surrogate uses three).
  if (text.length > maxBytes) return true;
  if (text.length * 3 <= maxBytes) return false;
  return new TextEncoder().encode(text).byteLength > maxBytes;
}

type ScopedSettingsRead = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>['wire'] & { check: () => void; signal?: AbortSignal };

async function readSettingsText(path: string, maxBytes: number, skipOversizedLegacy = false, scope?: ScopedSettingsRead): Promise<string | null> {
  // Establish absence before reading. A failed/timed-out read must stay a fault,
  // even if a later exists check would report false (deletion/permission race).
  scope?.check();
  const exists = await boundedSettingsIO(fs.exists(path, undefined, scope?.signal), '配置存在性读取');
  scope?.check();
  if (exists !== true && exists !== false) throw new Error(`配置存在性读取回执无效：${path}`);
  if (!exists) return null;
  try {
    const power = scope && { powerScope: scope.powerScope, powerPublicationRevision: scope.powerPublicationRevision, signal: scope.signal };
    const raw = await boundedSettingsIO(fs.readTextFile(path, maxBytes, power), '配置读取');
    if (typeof raw !== 'string') throw new Error('配置读取回执无效');
    if (exceedsSettingsTextLimit(raw, maxBytes)) {
      if (skipOversizedLegacy) return null;
      throw new Error('配置超过大小限制');
    }
    return raw;
  } catch (e) {
    // A confirmed size violation is invalid legacy content, not a transient I/O fault.
    if (skipOversizedLegacy && e instanceof Error && e.message === 'FILE_READ_LIMIT_EXCEEDED') return null;
    throw new Error(`读取配置文件失败：${path}；${(e as Error).message}`);
  }
}

function hasBoundedSettingsDepth(root: object, depth: number): boolean {
  const pending: Array<{ value: object; depth: number }> = [{ value: root, depth }];
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    if (depth > 64) return false;
    for (const child of Object.values(value)) {
      // Native counts keys and scalar values as well as containers.
      if (depth === 64) return false;
      if (child !== null && typeof child === 'object') pending.push({ value: child, depth: depth + 1 });
    }
  }
  return true;
}

function parseSettingsDocument(raw: string, depth = 0): JsonObject | null {
  try {
    const parsed = JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw);
    return isObject(parsed) && hasBoundedSettingsDepth(parsed, depth) ? parsed : null;
  } catch { return null; }
}

async function readJson(path: string, maxBytes = 4 * 1024 * 1024, scope?: ScopedSettingsRead): Promise<JsonObject | null> {
  const raw = await readSettingsText(path, maxBytes, false, scope);
  scope?.check();
  if (raw === null) return null;
  // Only bounded JSON/document failures are corrupt; I/O faults stay separate.
  return parseSettingsDocument(raw);
}

async function readLegacyJson(name: string, dir: string, destinationDepth = 1): Promise<JsonObject | null> {
  const raw = await readSettingsText(`${dir}\\${name}`, SETTINGS_MAX_BYTES, true);
  return raw === null ? null : parseSettingsDocument(raw, destinationDepth);
}

async function readLegacyLaunchApps(dir: string): Promise<JsonObject | null> {
  // Older versions persisted a bare array, rejected by object-only readJson.
  const raw = await readSettingsText(`${dir}\\launch_apps.json`, SETTINGS_MAX_BYTES, true);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw);
    // Check depth at the final quickApps location, including the legacy array wrapper.
    const section = Array.isArray(parsed) ? { apps: parsed } : parsed;
    return isObject(section) && hasBoundedSettingsDepth(section, 1) ? section : null;
  } catch {
    return null;
  }
}

async function readLegacyNumber(name: string, dir: string): Promise<number | null> {
  const raw = await readSettingsText(`${dir}\\${name}`, 128, true);
  if (raw === null) return null;
  if (!raw.trim()) return null;
  const value = Number(raw.trim());
  return Number.isFinite(value) ? value : null;
}

async function migrateLegacySettings(dir = settingsDir, check: () => void = () => {}, main?: JsonObject): Promise<UnifiedSettings> {
  check();
  let next = structuredClone(DEFAULTS);
  const set = (section: SettingsSection, value: unknown) => {
    if (isObject(value)) (next as any)[section] = mergeSettings((next as any)[section], value);
  };
  const ui = await readLegacyJson('ui-settings.json', dir);
  check();
  const summon = await readLegacyJson('summon.json', dir);
  check();
  const music = await readLegacyJson('music_player.json', dir);
  check();
  const schedule = await readLegacyJson('performance-schedule.json', dir);
  check();
  const control = await readLegacyJson('control-config.json', dir);
  check();
  const legacyTdp = await readLegacyNumber('tdp.txt', dir);
  check();
  const legacyFps = await readLegacyNumber('FPS-ac.txt', dir);
  check();
  if (hasLegacyFrameRates({ tdp: control, performanceSchedule: schedule }) || legacyFps !== null) {
    delete next.rtss.frameRates;
  }
  const float = await readLegacyJson('autofloat.json', dir, 2);
  check();
  const tdpApply = await readLegacyJson('tdp-auto-apply.json', dir, 2);
  check();
  const cpuProfiles = await readLegacyJson('cpu_profiles.json', dir);
  check();
  const cpuAutostart = await readLegacyJson('cpu_autostart.json', dir, 2);
  check();
  const cpuAutoEnable = await readLegacyJson('cpu_auto_enable.json', dir, 2);
  check();
  const cpuLock = await readLegacyJson('cpu_lock.json', dir, 2);
  check();
  const sleep = await readLegacyJson('Sleep\\sleepguard.json', dir);
  check();
  const apps = await readLegacyLaunchApps(dir);
  check();
  const boot = await readLegacyJson('boot_config.json', dir, 0); // Only the bootOn flag is projected.
  check();
  const power = await readLegacyJson('yeman-power-scheme.json', dir, 2);
  check();
  const tray = await readLegacyJson('tray_resident.json', dir);
  check();
  const autoclose = await readLegacyJson('autoclose.json', dir);
  check();
  const asset = await readLegacyJson('ui-background\\background.json', dir, 2);
  check();
  const dynamic = await readLegacyJson('ui-background\\dynamic-online.json', dir, 2);
  check();

  set('ui', ui);
  set('gamepad', summon);
  set('music', music);
  set('performanceSchedule', schedule);
  if (schedule) next.performanceSchedule.templateDefaults = performanceTemplateDefaults({ performanceSchedule: schedule });
  set('tdp', {
    ...(control || {}),
    ...(control ? {} : legacyTdp == null ? {} : { tdpMax: legacyTdp }),
    ...(control ? {} : legacyFps == null ? {} : { fpsLimit: legacyFps }),
    ...(float ? { float } : {}),
    ...(tdpApply ? { autoApply: tdpApply } : {}),
  });
  set('cpu', {
    profiles: cpuProfiles?.profiles || {},
    ...(cpuProfiles?.active === undefined ? {} : { active: cpuProfiles.active }),
    ...(cpuAutostart ? { autostart: cpuAutostart } : {}),
    ...(cpuAutoEnable ? { autoEnable: cpuAutoEnable } : {}),
    ...(cpuLock ? { lock: cpuLock } : {}),
  });
  set('sleep', sleep);
  set('quickApps', apps);
  set('startupDesired', boot ? { bootControlCenter: boot.bootOn === true } : undefined);
  if (power) set('power', { scheme: power });
  set('tray', tray);
  set('autoclose', autoclose);
  set('background', {
    ...(asset ? { asset } : {}),
    ...(dynamic ? { dynamic } : {}),
  });
  const finalize = (legacy: UnifiedSettings) => {
    const normalized = normalize(legacy);
    if (!main) return normalized;
    const imported = mergeSettings(normalized, main);
    if (isObject(imported.performanceSchedule) && Object.prototype.hasOwnProperty.call(main, 'performanceSchedule'))
      imported.performanceSchedule.templateDefaults = performanceTemplateDefaults(main);
    return normalize(imported);
  };
  // Match the two-space serialization used by the native durable writer.
  const fits = (document: UnifiedSettings) => !exceedsSettingsTextLimit(JSON.stringify(document, null, 2), SETTINGS_MAX_BYTES);
  const all = finalize(next);
  if (fits(all)) return all;

  // Keep main-file intent and defaults. Try each changed legacy section as a
  // unit so an oversized section cannot veto other imports or be half applied.
  let legacy = structuredClone(DEFAULTS);
  let result = finalize(legacy);
  if (!fits(result)) return result; // No room even without mirrors; preserve the original on write failure.
  for (const section of Object.keys(next) as (keyof UnifiedSettings)[]) {
    check();
    if (section === 'rtss' || equalSettingsDocuments(next[section], DEFAULTS[section])) continue;
    const candidate = { ...legacy, [section]: next[section] };
    if (hasLegacyFrameRates(candidate) && !next.rtss.frameRates) {
      candidate.rtss = { ...candidate.rtss };
      delete candidate.rtss.frameRates;
    }
    const document = finalize(candidate);
    if (!fits(document)) continue;
    legacy = candidate;
    result = document;
  }
  return result;
}

function assertCompatibleSchema(document: JsonObject): void {
  try { assertSupportedSettingsBaseline(document); }
  catch (error) { throw new UnsupportedSettingsError((error as Error).message); }
  const rawSchema = Object.prototype.hasOwnProperty.call(document, 'schemaVersion') ? document.schemaVersion : 0;
  const schema = typeof rawSchema === 'number' ? rawSchema : NaN;
  // Missing/schema 0 documents are legacy. Do not reinterpret an unknown or
  // future version as schema 1, including a recoverable backup document.
  if (!Number.isInteger(schema) || schema < 0 || schema > 1) {
    const version = typeof rawSchema === 'number' ? ` ${rawSchema} ` : '格式';
    throw new UnsupportedSettingsError(`配置版本${version}无法由本程序兼容读取。原文件已保留，请使用匹配版本或选择备份后重置应用配置。`);
  }
}

/** Validate on explicit reads, not a timer: native checks a 100ns file stamp and
 * returns no JSON for an unchanged document. Never expose the shared document. */
async function readSettings<T>(select: (document: UnifiedSettings) => T, afterPendingRead = false): Promise<T> {
  if (afterPendingRead && loadPromise) {
    // A commit hint can arrive after the active read sampled the old file.
    const generation = settingsGeneration;
    await loadPromise;
    assertSettingsGeneration(generation);
  }
  if (!loadPromise) {
    const generation = settingsGeneration;
    const cacheAtReadStart = cache;
    const trustedCache = recoveryState.persisted ? cache : null;
    let active = true;
    let reason: SettingsRecoveryState['reason'] = 'read-failed';
    let source: SettingsRecoveryState['source'] = 'defaults';
    let candidate: UnifiedSettings | undefined;
    const check = () => {
      assertSettingsGeneration(generation);
      if (!active) throw new Error('配置读取已超时，旧结果已取消');
    };
    const read = (async () => {
      if (!settingsLocationResolved) await resolveSettingsLocation();
      check();
      const path = SETTINGS_FILE;
      const backupPath = SETTINGS_BACKUP_FILE;
      let main: JsonObject | null;
      let stamp: string | null = null;
      let mainExists = false;
      if (settingsStore.read) {
        const readDocument = cache;
        const requestedStamp = recoveryState.persisted ? stampFor(readDocument) : null;
        const result = await boundedSettingsIO(settingsStore.read(path, requestedStamp), '共享配置读取');
        check();
        if (!result || typeof result.stamp !== 'string') throw new Error('共享配置读取回执无效');
        const readFault = (result as { readFault?: unknown }).readFault;
        const recoverable = readFault === 'content-too-large' || readFault === 'invalid-text-encoding' || readFault === 'invalid-document';
        if (readFault !== undefined && !recoverable) throw new Error(`共享配置读取失败：${String(readFault)}`);
        if (result.unchanged) {
          if (cache && cache !== readDocument) return cache;
          if (!cache || !requestedStamp || result.stamp !== requestedStamp ||
              !recoveryState.persisted || stampFor(cache) !== requestedStamp) {
            throw new Error('共享配置版本回执已失效');
          }
          recoveryState = { status: 'ready', reason: null, source: 'main', persisted: true, message: '' };
          return cache;
        }
        stamp = result.stamp;
        mainExists = result.stamp !== 'missing';
        const raw = result.content;
        if (typeof raw !== 'string' || exceedsSettingsTextLimit(raw, SETTINGS_MAX_BYTES)) {
          throw new Error('共享配置超过大小限制或读取回执无效');
        }
        main = recoverable ? null : parseSettingsDocument(raw);
      } else {
        main = await readJson(path);
        mainExists = main !== null || await boundedSettingsIO(fs.exists(path), '配置存在性读取');
      }
      check();
      if (cache && cache !== cacheAtReadStart) return cache;
      let next: UnifiedSettings;
      if (main) {
        assertCompatibleSchema(main);
        source = 'main';
        const missingSection = SETTINGS_BASELINE.sections.some(({ name }) =>
          !Object.prototype.hasOwnProperty.call(main, name));
        const importLegacy = !hasCompletedSettingsBaseline(main) && missingSection;
        next = importLegacy ? await migrateLegacySettings(settingsDir, check, main) : normalize(main);
        check();
        candidate = next;
        if (!equalSettingsDocuments(main, next)) {
          reason = 'write-failed';
          next = await writeSettings(next, main, generation, path, false, undefined,
            { check, preimage: stamp === null ? undefined : { main: stamp } });
          stamp = null;
        }
      } else {
        let backup: JsonObject | null = null;
        let backupExists = false;
        let backupStamp: string | null = null;
        if (settingsStore.read) {
          const result = await boundedSettingsIO(settingsStore.read(backupPath, null), '共享配置备份读取');
          check();
          if (!result || typeof result.stamp !== 'string') throw new Error('共享配置备份回执无效');
          backupStamp = result.stamp;
          backupExists = result.stamp !== 'missing';
          const fault = (result as { readFault?: unknown }).readFault;
          const recoverable = fault === 'content-too-large' || fault === 'invalid-text-encoding' || fault === 'invalid-document';
          if (fault !== undefined && !recoverable) throw new Error(`共享配置备份读取失败：${String(fault)}`);
          if (typeof result.content !== 'string' || exceedsSettingsTextLimit(result.content, SETTINGS_MAX_BYTES))
            throw new Error('共享配置备份超过大小限制或读取回执无效');
          if (!recoverable) {
            backup = parseSettingsDocument(result.content);
          }
        } else {
          backup = await readJson(backupPath);
          backupExists = backup !== null || await boundedSettingsIO(fs.exists(backupPath), '备份存在性读取');
        }
        check();
        if (backup) assertCompatibleSchema(backup);
        const corrupt = !backup && (mainExists || backupExists);
        check();
        source = backup ? 'backup' : 'defaults';
        // initialize is a native recovery request, never permission to overwrite
        // unseen/future files. Native must archive unusable originals under its
        // lock before committing safe defaults; known size/encoding faults can be
        // preserved, while access faults never reach here. A refusal stays retryable.
        next = corrupt ? runtimeSettings() : backup ? normalize(backup) : await migrateLegacySettings(settingsDir, check);
        check();
        candidate = next;
        reason = corrupt ? 'corrupt' : 'write-failed';
        // Native owns preservation and the atomic commit under its lock. Never
        // rename/delete the main document before asking native to recover it.
        next = await writeSettings(next, backup || {}, generation, path, backup === null, undefined,
          { check, preimage: stamp === null || backupStamp === null ? undefined : { main: stamp, backup: backupStamp } });
        stamp = null;
      }
      check();
      if (cache && cache !== cacheAtReadStart) return cache;
      cache = next;
      if (stamp !== null) verifiedVersion = { document: next, stamp };
      else if (stampFor(next) === null) verifiedVersion = null;
      recoveryState = { status: 'ready', reason: null, source, persisted: true, message: '' };
      return next;
    })();
    const task = boundedSettingsIO(read, '配置加载', SETTINGS_LOAD_TIMEOUT_MS).catch(error => {
      active = false;
      assertSettingsGeneration(generation);
      if (cache && cache !== cacheAtReadStart) return cache;
      if (error instanceof UnsupportedSettingsError) reason = 'unsupported';
      const next = reason === 'read-failed' && trustedCache ? trustedCache : runtimeSettings(candidate);
      recoveryState = { status: 'runtime-fallback', reason,
        source: next === trustedCache ? 'cache' : candidate ? source : 'defaults',
        persisted: next === trustedCache, message: String((error as Error)?.message || error) };
      cache = next;
      verifiedVersion = null; // A fallback is never an unchanged native receipt.
      return next;
    });
    loadPromise = task;
  }
  const task = loadPromise;
  try { return select(await task); }
  finally { if (loadPromise === task) loadPromise = null; }
}

export function loadSettings(options?: { requireReady?: boolean; afterPendingRead?: boolean }): Promise<UnifiedSettings> {
  if (!options?.requireReady) return readSettings<UnifiedSettings>(snapshotSettingsData, options?.afterPendingRead);
  return readSettings<UnifiedSettings>(document => {
    if (recoveryState.status !== 'ready') {
      throw new Error(recoveryState.message || '尚未读取有效的配置文档');
    }
    return snapshotSettingsData(document);
  }, options?.afterPendingRead);
}

/** Prepare a sibling-file read without copying settings. A runtime fallback
 * after failed location discovery cannot authorize I/O at the default path. */
export function validateSettingsRead(): Promise<void> {
  return readSettings(() => {
    if (!settingsLocationResolved)
      throw new Error(recoveryState.message || '无法获取有效的原生配置位置');
  });
}

export class VirtualStartProtectionActive extends Error {
  readonly reason = 'virtual-start-protection-active';
  constructor(readonly document: UnifiedSettings, readonly startProtection?: VirtualStartProtectionState) {
    super('手柄切换处理中，请稍候；可切回本机手柄。');
  }
}

class InputRuntimePowerSuperseded extends Error {}
export class SettingsPowerSuperseded extends Error {
  constructor(message: string, readonly nativeWriteNotStarted = false) { super(message); }
}

class InputSettingsCommitConflict extends Error {
  constructor(readonly document: UnifiedSettings) { super('输入配置在提交前已变更'); }
}

class ControllerLightingChanged extends Error {
  constructor(readonly document: UnifiedSettings) { super('灯光配置在提交前已变更'); }
}

/** Verify the requested delta against the actual receipt, allowing unrelated
 * native/concurrent fields to advance. Input CAS has its stricter hash check. */
function settingsDeltaCommitted(baseline: unknown, submitted: unknown, committed: unknown, root = true): boolean {
  if (equalSettingsDocuments(baseline, submitted)) return true;
  if (!isObject(submitted)) return equalSettingsDocuments(submitted, committed);
  if (!isObject(committed)) return false;
  const before = isObject(baseline) ? baseline : {};
  const nativeOwned = (key: string) => root && (key === 'input' || key === 'domainLogs');
  for (const key of Object.keys(before)) {
    if (!nativeOwned(key) && !Object.prototype.hasOwnProperty.call(submitted, key) &&
        Object.prototype.hasOwnProperty.call(committed, key)) return false;
  }
  return Object.entries(submitted).every(([key, value]) => nativeOwned(key) ||
    equalSettingsDocuments(before[key], value) ||
    (Object.prototype.hasOwnProperty.call(committed, key) && settingsDeltaCommitted(before[key], value, committed[key], false)));
}

const inputSettingsListeners=new Set<() => void>();
function notifyInputSettingsChanged(): void {
  for (const listener of inputSettingsListeners) { try { listener(); } catch {} }
}
/** Observe the existing native CAS receipt without issuing a second durable write. */
export function acceptNativeInputSettingsCommit(value: unknown, revision: number, hash: string): boolean {
  if (!isObject(value) || !Number.isSafeInteger(revision) || revision < 0 || value.revision !== revision ||
      typeof hash !== 'string' || computeInputConfigHash(value) !== hash) return false;
  if (cache && cache.input.revision > revision) return false;
  if (cache) {
    const next = normalize({ ...cache, input: snapshotSettingsData(value) });
    if (computeInputConfigHash(next.input) !== hash) return false;
    cache = next;
  }
  verifiedVersion = null;
  notifyInputSettingsChanged();
  return true;
}

export function onInputSettingsChanged(listener:()=>void):()=>void {inputSettingsListeners.add(listener);return()=>{inputSettingsListeners.delete(listener);};}
async function writeSettings(
  next: UnifiedSettings,
  baseline: JsonObject,
  generation = settingsGeneration,
  path = SETTINGS_FILE,
  initialize = false,
  expectedInputRevision?: number,
  readValidation?: (() => void) | { check: () => void; preimage?: { main: string; backup?: string } },
  guardBootMode = false,
  inputRuntimePower?: InputRuntimePower,
  notifyInputChange = true,
  guardQuickApps = false,
  fanPresetWrite?: 'select' | 'edit',
  controllerLightingWrite?: 'brightness' | 'speed',
  confirmMonitorUnderlay?: (document: UnifiedSettings) => boolean,
  confirmMonitorEditor?: (document: UnifiedSettings) => boolean,
  powerScope?: import('./powerLifecycleState').SharedPowerWriteScope,
  powerPublicationRevision?: number,
  onCommitted?: (document: UnifiedSettings) => void,
  beforeSubmit?: () => void,
  expectedCcdGeneration?: number,
): Promise<UnifiedSettings> {
  const validatedRead = typeof readValidation === 'function' ? readValidation : readValidation?.check;
  const readPreimage = typeof readValidation === 'object' ? readValidation.preimage : undefined;
  assertSettingsGeneration(generation);
  if (!settingsLocationResolved || (!validatedRead && recoveryState.status === 'runtime-fallback' &&
      (recoveryState.reason === 'unsupported' || recoveryState.reason === 'read-failed'))) {
    throw new Error(recoveryState.message || '尚未读取可写的配置文档');
  }
  try {
    validatedRead?.();
    if (controllerLightingWrite && (!powerScope || powerPublicationRevision === undefined))
      throw new SettingsPowerSuperseded('电源状态未确认，未保存灯光设置');
    const content = JSON.stringify(next, null, 2);
    beforeSubmit?.();
    const request = confirmMonitorEditor ? settingsStore.writeMonitorEditor(path, content, {
      baseline, ...(expectedInputRevision === undefined ? {} : { expectedInputRevision }), ...(guardBootMode ? { guardBootMode: true } : {}),
      ...(powerScope ? { powerScope, powerPublicationRevision } : {}),
    }) : confirmMonitorUnderlay ? settingsStore.writeMonitorUnderlay(path, content, baseline, powerScope ? { powerScope, powerPublicationRevision } : undefined)
      : controllerLightingWrite ? settingsStore.writeControllerLighting(path, content, baseline, controllerLightingWrite, {
        powerScope: powerScope!, powerPublicationRevision: powerPublicationRevision!,
      })
      : fanPresetWrite ? settingsStore.writeFanPreset(path, content, baseline, fanPresetWrite)
      : guardQuickApps ? settingsStore.writeQuickApps(path, content, baseline, {
        powerScope: powerScope!, powerPublicationRevision: powerPublicationRevision!,
      }) : settingsStore.write(path, content, {
      baseline, initialize, ...(expectedInputRevision === undefined ? {} : { expectedInputRevision }),
      ...(guardBootMode ? { guardBootMode: true } : {}),
      ...(inputRuntimePower === undefined ? {} : { inputRuntimePower: { ...inputRuntimePower } }),
      ...(readPreimage ? { readPreimage } : {}),
      ...(expectedCcdGeneration === undefined ? {} : { expectedCcdLease: { generation: expectedCcdGeneration, mode: next.cpu.ccdMode } }),
      ...(powerScope ? { powerScope } : {}),
      ...(powerPublicationRevision !== undefined ? { powerPublicationRevision } : {}),
    });
    const result = await boundedSettingsIO<Awaited<ReturnType<typeof settingsStore.write>>>(request, '统一配置写入');
    assertSettingsGeneration(generation);
    // Preserve proof of non-submission even when the old power permit has
    // already retired. No other rejection can prove the writer never ran.
    if (guardBootMode && powerScope && beforeSubmit && result && typeof result === 'object' &&
        result.ok === false && result.reason === 'settings-power-superseded' && result.writeStarted === false)
      throw new SettingsPowerSuperseded('开机配置写入前电源状态已变化', true);
    // A verified Native receipt can outlive the permission to publish it.
    const reportCommit = onCommitted && typeof result === 'object' && result?.ok === true;
    if (!reportCommit) validatedRead?.();
    if (powerScope && result && typeof result === 'object' && !result.ok && result.reason === 'settings-power-superseded')
      throw new SettingsPowerSuperseded('电源状态已变化，请恢复当前正式设置后重试');
    if (result && typeof result === 'object' && !result.ok && result.reason === 'read-preimage-changed')
      throw new Error('统一配置在自动迁移或恢复前已变化，请重新读取。');
    if (confirmMonitorEditor) {
      if (!isObject(result) || typeof result.ok !== 'boolean' || typeof result.content !== 'string')
        throw Error('监控设置写入回执无效');
      if (!result.ok && result.reason === 'monitor-editor-conflict') {
        const current: unknown = JSON.parse(result.content);
        if (!isObject(current)) throw Error('监控设置冲突回执无效');
        assertCompatibleSchema(current);
        verifiedVersion = null;
        cache = normalize(current);
        throw new MonitorEditorWriteConflict();
      }
    }
    if (confirmMonitorUnderlay) {
      if (!isObject(result) || typeof result.ok !== 'boolean' || typeof result.content !== 'string')
        throw Error('监控背景图片写入回执无效');
      if (!result.ok && result.reason === 'monitor-underlay-conflict') {
        const current: unknown = JSON.parse(result.content);
        if (!isObject(current)) throw Error('监控背景图片冲突回执无效');
        assertCompatibleSchema(current);
        verifiedVersion = null;
        cache = normalize(current);
        throw new MonitorUnderlayWriteConflict(cache.rtss.monitorOutput);
      }
    }
    if (controllerLightingWrite) {
      if (!isObject(result) || typeof result.ok !== 'boolean' || typeof result.content !== 'string')
        throw new Error('灯光配置写入回执无效');
      if (!result.ok && result.reason === 'controller-lighting-conflict') {
        const current: unknown = JSON.parse(result.content);
        if (!isObject(current)) throw new Error('灯光冲突回执无效');
        assertCompatibleSchema(current);
        verifiedVersion = null;
        throw new ControllerLightingChanged(normalize(current));
      }
    }
    if (guardQuickApps) {
      if (!isObject(result) || typeof result.ok !== 'boolean' || typeof result.content !== 'string') {
        throw new Error('应用列表写入回执无效');
      }
      if (result.ok === false && result.reason === 'quick-app-list-conflict') {
        verifiedVersion = null;
        throw new QuickAppListChanged();
      }
    }
    if (fanPresetWrite) {
      if (!isObject(result) || typeof result.ok !== 'boolean' || typeof result.content !== 'string')
        throw new Error('风扇预设写入回执无效');
      if (!result.ok && result.reason === 'fan-preset-conflict') {
        verifiedVersion = null;
        throw new FanPresetChanged();
      }
    }
    // Only legacy boolean replies may omit the committed document on success.
    // A truthy wire value (e.g. "false") must not publish the submitted snapshot.
    if (typeof result !== 'boolean' && (!isObject(result) || typeof result.ok !== 'boolean' ||
        (result.ok && typeof result.content !== 'string'))) {
      throw new Error('统一配置写入回执无效');
    }
    if (typeof result === 'object' && !result.ok && result.reason === 'input-runtime-power-superseded') {
      throw new InputRuntimePowerSuperseded('Game input runtime power retired');
    }
    if (typeof result === 'object' && !result.ok && result.reason === 'revision-conflict') {
      throw new InputSettingsCommitConflict(normalize(JSON.parse(result.content)));
    }
    if (typeof result === 'object' && !result.ok && result.reason === 'virtual-start-protection-active') {
      throw new VirtualStartProtectionActive(normalize(JSON.parse(result.content)), result.startProtection);
    }
    if (!result || (typeof result === 'object' && !result.ok)) throw new Error(`统一配置写入失败: ${path}`);
    // Cache the document actually committed under the native lock, never the
    // pre-commit frontend snapshot (native writers may have advanced it).
    const committed = typeof result === 'object' ? JSON.parse(result.content) : await readJson(path);
    assertSettingsGeneration(generation);
    if (!reportCommit) validatedRead?.();
    if (!isObject(committed) || (expectedInputRevision !== undefined && !isObject(committed.input))) {
      throw new Error("输入配置写入回执缺少可验证的实际文档");
    }
    verifiedVersion = null;
    assertCompatibleSchema(committed);
    // A CCD selection can repeat the baseline while changing the live lease.
    // In that case the generic delta check cannot see a concurrent disk edit.
    if (expectedCcdGeneration !== undefined &&
        (!isObject(committed.cpu) || committed.cpu.ccdMode !== next.cpu.ccdMode))
      throw Error('CCD 全局档位保存回读不一致');
    const confirmedDelta = controllerLightingWrite
      ? committed.gamepad?.feedback?.lighting?.[controllerLightingWrite] === next.gamepad.feedback.lighting[controllerLightingWrite]
      : fanPresetWrite
      ? isObject(committed.fan) && committed.fan.preset === next.fan.preset &&
        equalSettingsDocuments(next.fan.nodes, committed.fan.nodes) &&
        (fanPresetWrite === 'select' || equalSettingsDocuments(next.fan.nodes, committed.fan.presetCurves?.[next.fan.preset]))
      : guardQuickApps
      ? isObject(committed.quickApps) && equalSettingsDocuments(next.quickApps.apps, committed.quickApps.apps)
      : !!confirmMonitorUnderlay || initialize || expectedInputRevision !== undefined || settingsDeltaCommitted(baseline, next, committed);
    if (!confirmedDelta) {
      throw new Error('配置写入回执未确认请求的更改');
    }
    const normalized=normalize(committed);
    // Confirm the narrow mutation before updating either cache or stamp.
    if (confirmMonitorUnderlay && !confirmMonitorUnderlay(normalized)) throw Error('监控背景图片保存回读不一致');
    if (confirmMonitorEditor && !confirmMonitorEditor(normalized)) throw Error('监控设置保存回读不一致');
    if (reportCommit) {
      onCommitted?.(snapshotSettingsData(normalized));
      validatedRead?.();
    }
    const stamp = typeof result === 'object' ? result.stamp : undefined;
    if (typeof stamp === 'string' && /^\d{1,20}:\d{1,20}:\d{1,12}$/.test(stamp)) {
      verifiedVersion = { document: normalized, stamp };
    }
    recoveryState = { status: 'ready', reason: null, source: 'main', persisted: true, message: '' };
    if (notifyInputChange && JSON.stringify(normalized.input) !== JSON.stringify(baseline.input)) notifyInputSettingsChanged();
    return normalized;
  } catch (error) {
    assertSettingsGeneration(generation);
    if (error instanceof SettingsPowerSuperseded && error.nativeWriteNotStarted) throw error;
    validatedRead?.();
    if (!(error instanceof MonitorEditorWriteConflict) && !(error instanceof MonitorUnderlayWriteConflict) && !(error instanceof ControllerLightingChanged) && !(error instanceof FanPresetChanged) && !(error instanceof QuickAppListChanged) && !(error instanceof InputSettingsCommitConflict) && !(error instanceof VirtualStartProtectionActive) && !(error instanceof InputRuntimePowerSuperseded) && !(error instanceof SettingsPowerSuperseded)) {
      recoveryState = { status: 'runtime-fallback', reason: 'write-failed',
        source: cache ? 'cache' : 'defaults', persisted: recoveryState.persisted,
        message: String((error as Error)?.message || error) };
      verifiedVersion = null;
    }
    throw error;
  }
}

export function readSettingsSection<T extends JsonObject = JsonObject>(section: SettingsSection,
  options?: { retryTransientRead?: boolean; requireReady?: boolean }): Promise<T> {
  // Keep the same file validation, but detach only the requested section.
  return readSettings(settings => {
    if (options?.requireReady && (recoveryState.status !== 'ready' || !recoveryState.persisted))
      throw new Error(recoveryState.message || '尚未读取有效的配置文档');
    if (options?.retryTransientRead && recoveryState.status === 'runtime-fallback' && recoveryState.reason === 'read-failed')
      throw new Error(recoveryState.message || 'Settings read did not complete');
    let value: JsonObject = settings[section] || {};
    if (section === 'rtss') {
      const monitorOutput = effectiveMonitorOutput(settings);
      if (monitorOutput !== value.monitorOutput) value = { ...value, monitorOutput };
    }
    return snapshotSettingsData(value as T);
  });
}

/** Read both feedback settings from the same validated document version. */
export async function readKeyFeedbackConfig(recovery?: { current: () => boolean; wire: ScopedSettingsPublication }): Promise<{ policy: unknown; baseVibration?: number } | null> {
  const select = (settings: UnifiedSettings) => {
    const base = settings.gamepad.feedback?.vibrationStrength;
    return { policy: snapshotSettingsData(settings.ui.keyFeedback),
      baseVibration: typeof base === 'number' && Number.isInteger(base) && base >= 0 && base <= 100 ? base : undefined };
  };
  if (!recovery) return readSettings(settings => recoveryState.status === 'ready' ? select(settings) : null);
  const generation = settingsGeneration;
  const check = () => {
    assertSettingsGeneration(generation);
    if (!recovery.current()) throw new SettingsPowerSuperseded('按键反馈恢复读取的电源许可已失效');
  };
  if (!recovery.current()) return null;
  // Wait for any migration and queued write before taking a fresh, scoped sample.
  await loadPromise?.catch(() => {});
  await writeQueue;
  if (!recovery.current()) return null;
  try {
    const settings = await loadScopedSettings({ ...recovery.wire, check });
    check();
    return select(settings);
  } catch (error) {
    if (!recovery.current()) return null;
    throw error;
  }
}

/** Select the schedule and its owner from one validated settings read. */
export function readPerformanceScheduleSettings(includeStartupSettings = false, options?: { requireReady?: boolean }) {
  return readSettings(document => {
    // A cached bank is useful for display, but cannot authorize another hardware write
    // or confirm a boot receipt after the current read or recovery commit failed.
    if ((includeStartupSettings || options?.requireReady) && (recoveryState.status !== 'ready' || !recoveryState.persisted))
      throw new Error(recoveryState.message || '尚未读取有效的性能调度配置');
    const startupSettings = includeStartupSettings ? snapshotSettingsData(document) : undefined;
    const source = startupSettings ?? document;
    const selected = {
      performanceSchedule: source.performanceSchedule,
      bootMode: source.extensions?.bootModes?.current ?? null,
      activeBoot: source.extensions?.bootModesActiveBoot ?? null,
      startupSettings,
    };
    return startupSettings ? selected : snapshotSettingsData(selected);
  });
}

/** After the initial settings read, check before each new write without another IPC. */
export function cachedSleepPowerPlanOptimizationEnabled(): boolean {
  return cache?.sleep.sleepPowerPlanOptimizationEnabled === true;
}

/** Bind an ordinary output application to the settings already read by its renderer. */
export function cachedBootStartupReceiptOwner() {
  return cache && recoveryState.persisted ? bootStartupReceiptOwner(cache) : undefined;
}

async function writeBootPreference(next:UnifiedSettings,current:UnifiedSettings,generation:number,path:string,options:BootPreferenceWrite,
  confirmMonitorEditor?: (document: UnifiedSettings) => boolean, scoped?: Omit<ScopedSettingsWrite, 'confirm'>):Promise<UnifiedSettings> {
  // All master writers (overview, shortcut, Decky and boot restore) merge here.
  // Never re-arm merely for reading an OFF setting or changing a template.
  rearmRtssOnMasterChange(current.rtss,next.rtss);
  if(!options.bootContext){
    const write=(revision?:number)=>confirmMonitorEditor
      ? writeSettings(next,current,generation,path,false,revision,scoped?.check,revision!==undefined,
        undefined,true,false,undefined,undefined,undefined,confirmMonitorEditor,scoped?.powerScope,scoped?.powerPublicationRevision,scoped?.onCommitted)
      : writeSettings(next,current,generation,path,false,revision,scoped?.check,revision!==undefined,
        undefined,true,false,undefined,undefined,undefined,undefined,scoped?.powerScope,scoped?.powerPublicationRevision,scoped?.onCommitted,
        undefined,scoped?.expectedCcdGeneration);
    if(!guardFirstBootPreferenceWrite(current,next,options))return write();
    try {
      const committed=await write(current.input.revision);
      if(!settingsDeltaCommitted(current,next,committed))throw Error('配置写入回执未确认请求的更改');
      return committed;
    } catch(error) {
      if(!(error instanceof InputSettingsCommitConflict))throw error;
      cache=error.document;verifiedVersion=null;
      throw Error('开机模式或输入配置已变化，本次未保存，请重试');
    }
  }
  assertBootPreferenceOwner(current,options);
  // This path changes optional preferences only. Input or mode edits retain
  // their original CAS transaction rather than borrowing a preference claim.
  assertBootPreferenceOwner(next,options);
  const revision=Number(options.bootContext.input.revision);
  const committed=await writeSettings(next,current,generation,path,false,revision,scoped?.check,true,
    undefined,true,false,undefined,undefined,undefined,undefined,scoped?.powerScope,scoped?.powerPublicationRevision,scoped?.onCommitted);
  assertBootPreferenceOwner(committed,options);
  if(!settingsDeltaCommitted(current,next,committed))throw Error('开机偏好写入回执未确认请求的更改');
  return committed;
}

export async function saveSettingsSection(section: SettingsSection, value: JsonObject, expectedGeneration = settingsGeneration, options: BootPreferenceWrite = {}, beforeSubmit?: (current?: Readonly<UnifiedSettings>) => void,
  power?: ScopedSettingsPublication & Pick<ScopedSettingsWrite, 'onCommitted'>): Promise<void> {
  const submittedOrigin = captureBootPreferenceWrite(options);
  assertSettingsGeneration(expectedGeneration);
  if (section === 'input') throw new Error('input section requires compareAndSwapInputSettings');
  const snapshot = snapshotSettingsData(value); // Capture at submission, not after queue wait.
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const checkRead = () => {
      assertSettingsGeneration(generation);
      beforeSubmit?.();
    };
    checkRead();
    const current = await (power ? loadScopedSettings({ ...power, check: checkRead }) : loadSettings());
    assertSettingsGeneration(generation);
    beforeSubmit?.(current);
    const path = SETTINGS_FILE;
    const next = normalize(current);
    (next as any)[section] = mergeSettings((next as any)[section], snapshot);
    rememberOrdinaryBootPreferences(current, next, submittedOrigin, { section, value: snapshot });
    // Schedule restoration can save the already persisted TDP limit. Keep
    // recovery writes and boot-mode transactions on the original commit path.
    const keys = section === 'tdp' ? Object.keys(snapshot) : [];
    if (keys.length === 1 && keys[0] === 'tdpMax' && !submittedOrigin.origin && !submittedOrigin.bootContext &&
        recoveryState.status === 'ready' && recoveryState.source === 'main' && recoveryState.persisted &&
        stampFor(cache) !== null && equalSettingsDocuments(current, next)) return;
    cache = await writeBootPreference(next, current, generation, path, submittedOrigin, undefined, power && { ...power, check: beforeSubmit ?? (() => {}) });
  });
  writeQueue = run.catch(() => {});
  await run;
}

/** Both fan boot switches submit their displayed preimage, not the latest queue value. */
export async function saveFanBootPreference(expected: boolean, enabled: boolean): Promise<{ changed: boolean; enabled: boolean }> {
  if (expected === enabled) return { changed: false, enabled };
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    try {
      const result = await boundedSettingsIO(settingsStore.writeFanBootPreference(expected, enabled), '风扇开机偏好写入');
      assertSettingsGeneration(generation);
      if (!isObject(result) || result.enabled !== enabled || (result.status !== 'changed' && result.status !== 'conflict'))
        throw Error('风扇开机偏好保存未确认');
      // Publish the narrow locked receipt to readers without an extra IPC or a stale stamp.
      if (cache && recoveryState.persisted) cache = { ...cache, startupDesired: { ...cache.startupDesired, fanControl: enabled } };
      return { changed: result.status === 'changed', enabled };
    } finally {
      if (generation === settingsGeneration) verifiedVersion = null;
    }
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function saveWallpaperPosition(expected: BackgroundPosition, position: BackgroundPosition, isCurrent: () => boolean, power: ScopedSettingsPublication) {
  const generation = settingsGeneration, baseline = { ...expected }, requested = { ...position };
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!isCurrent() || (baseline.x === requested.x && baseline.y === requested.y)) return;
    try {
      const result = await boundedSettingsIO(settingsStore.writeWallpaperPosition(baseline, requested, power), '壁纸位置写入');
      assertSettingsGeneration(generation);
      if (!isCurrent() || (isObject(result) && result.status === 'power-superseded')) return;
      if (!isObject(result) || !isObject(result.position) || (result.status !== 'changed' && result.status !== 'conflict')) {
        throw Error('壁纸位置保存未确认');
      }
      const { x, y } = result.position;
      const valid = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
      if (!valid(x) || !valid(y) || (result.status === 'changed' && (x !== requested.x || y !== requested.y)) ||
          (result.status === 'conflict' && x === baseline.x && y === baseline.y)) throw Error('壁纸位置回执不一致');
      if (cache && recoveryState.persisted) cache = { ...cache, ui: { ...cache.ui, backgroundPositionX: x, backgroundPositionY: y } };
      return { changed: result.status === 'changed', position: { x, y } };
    } finally {
      if (generation === settingsGeneration) verifiedVersion = null;
    }
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function saveWallpaperTuning(channel: 'opacity' | 'blur', expected: number, value: number, isCurrent: () => boolean, power: ScopedSettingsPublication) {
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!isCurrent() || expected === value) return;
    try {
      const reply = await boundedSettingsIO(settingsStore.writeWallpaperTuning(channel, expected, value, power), '壁纸外观写入');
      assertSettingsGeneration(generation);
      if (!isCurrent() || (isObject(reply) && reply.status === 'power-superseded')) return;
      if (!isObject(reply) || (reply.status !== 'changed' && reply.status !== 'conflict') ||
          typeof reply.value !== 'number' || !Number.isInteger(reply.value) ||
          reply.value < (channel === 'opacity' ? 20 : 0) || reply.value > (channel === 'opacity' ? 100 : 24) ||
          (reply.status === 'changed' ? reply.value !== value : reply.value === expected)) throw Error('壁纸外观保存未确认');
      const patch = channel === 'opacity' ? { backgroundOpacity: reply.value / 100 } : { backgroundBlur: reply.value };
      if (cache && recoveryState.persisted) cache = { ...cache, ui: { ...cache.ui, ...patch } };
      return { changed: reply.status === 'changed', value: reply.value, patch };
    } finally {
      if (generation === settingsGeneration) verifiedVersion = null;
    }
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

/** Compare the displayed channel under the existing native lock, without a preflight read. */
export function saveKeyFeedbackLevel(channel: KeyFeedbackChannel, prior: KeyFeedbackSettings, level: KeyFeedbackLevel,
  permit: { current: () => boolean; wire: ScopedSettingsPublication }) {
  const generation = settingsGeneration, expected = { ...prior, soundIntensity: prior.soundIntensity ?? 1 };
  const sameChannel = (policy: Required<KeyFeedbackSettings>) => channel === 'sound'
    ? policy.sound === expected.sound && policy.volume === expected.volume && policy.soundIntensity === expected.soundIntensity
    : policy.vibration === expected.vibration && policy.intensity === expected.intensity;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    try {
      if (!permit.current()) throw new SettingsPowerSuperseded('电源状态已变化，未提交按键反馈设置');
      const result = await boundedSettingsIO(settingsStore.writeKeyFeedbackLevel(channel, expected, level, permit.wire), '按键反馈设置写入');
      assertSettingsGeneration(generation);
      if (isObject(result) && result.status === 'power-superseded')
        throw new SettingsPowerSuperseded('电源状态已变化，未提交按键反馈设置');
      if (!isObject(result) || !isObject(result.policy)) throw Error('按键反馈保存未确认');
      const { sound, volume, soundIntensity, vibration, intensity } = result.policy;
      const tier = (value: unknown): value is 0 | 1 | 2 => value === 0 || value === 1 || value === 2;
      if (typeof sound !== 'boolean' || typeof vibration !== 'boolean' || !tier(soundIntensity) || !tier(intensity) ||
          typeof volume !== 'number' || !Number.isInteger(volume) || volume < 0 || volume > 100) throw Error('按键反馈回执不合法');
      const policy = { sound, volume, soundIntensity, vibration, intensity };
      const matches = channel === 'sound' ? sound === (level >= 0) && soundIntensity === (level === -1 ? expected.soundIntensity : level) &&
        volume === (level >= 0 && expected.volume === 0 ? 100 : expected.volume)
        : vibration === (level >= 0) && intensity === (level === -1 ? expected.intensity : level);
      const status = result.status;
      if (status === 'conflict' ? sameChannel(policy) : !matches ||
        (status !== (sameChannel(policy) ? 'unchanged' : 'changed'))) throw Error('按键反馈回执不一致');
      if (cache && recoveryState.persisted) {
        const known = isObject(cache.ui.keyFeedback) ? cache.ui.keyFeedback : {};
        cache = { ...cache, ui: { ...cache.ui, keyFeedback: { ...known, ...policy } } };
      }
      return { conflict: status === 'conflict', policy };
    } finally {
      if (generation === settingsGeneration) verifiedVersion = null;
    }
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export async function saveControllerLightingTuning(field: 'brightness' | 'speed', value: number,
  baseline: { value: number; mode: string }, isCurrent: () => boolean, power: ScopedSettingsPublication): Promise<{ confirmed: boolean; lighting: JsonObject } | undefined> {
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!isCurrent()) return;
    const check = () => {
      assertSettingsGeneration(generation);
      if (!isCurrent()) throw new SettingsPowerSuperseded('灯光设置的电源许可已失效');
    };
    let current: UnifiedSettings;
    try { current = await loadScopedSettings({ ...power, check }); }
    catch (error) {
      if (!isCurrent()) return;
      throw error;
    }
    assertSettingsGeneration(generation);
    if (!isCurrent()) return;
    const lighting = current.gamepad.feedback.lighting;
    const number = Number(lighting[field]);
    const saved = Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : DEFAULTS.gamepad.feedback.lighting[field];
    // Check the edited value and the saved policy that made this control available.
    if (saved !== baseline.value || lighting.ownership === 'oem' || lighting.enabled !== true ||
        (field === 'brightness' ? lighting.off === true : lighting.mode !== baseline.mode)) {
      return { confirmed: false, lighting };
    }
    const next = normalize(current);
    next.gamepad.feedback.lighting[field] = value;
    let committed: UnifiedSettings;
    try {
      check();
      committed = await writeSettings(next, current, generation, SETTINGS_FILE, false, undefined, undefined, false, undefined, true, false, undefined, field,
        undefined, undefined, power.powerScope, power.powerPublicationRevision);
    } catch (error) {
      if (!(error instanceof ControllerLightingChanged)) throw error;
      cache = error.document;
      return { confirmed: false, lighting: snapshotSettingsData(cache.gamepad.feedback.lighting) };
    }
    cache = committed;
    const actual = committed.gamepad.feedback.lighting;
    return { confirmed: actual[field] === value && actual.ownership !== 'oem' && actual.enabled === true &&
      (field === 'brightness' ? actual.off !== true : actual.mode === baseline.mode), lighting: snapshotSettingsData(actual) };
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export class QuickAppListChanged extends Error {
  constructor() { super('应用列表已在别处更新，请重新读取后再修改'); }
}

export function captureQuickAppListPower() {
  const origin = getSharedPowerLifecycle(), powerScope = sharedPowerWriteScope(origin), key = sharedPowerOperationKey(origin);
  const powerPublicationRevision = origin?.publicationRevision;
  if (!powerScope || !key || origin?.known !== true || origin.scopeReadbackPending ||
      typeof powerPublicationRevision !== 'number' || !Number.isSafeInteger(powerPublicationRevision) || powerPublicationRevision < 0) return null;
  return { powerScope, powerPublicationRevision, current: () => {
    const live = getSharedPowerLifecycle();
    return live?.known === true && !live.scopeReadbackPending && live.publicationRevision === powerPublicationRevision && sharedPowerOperationKey(live) === key;
  } };
}
export type QuickAppListPower = NonNullable<ReturnType<typeof captureQuickAppListPower>>;

/** The list is one ordered setting. Never replace a list that changed since it was shown. */
export async function saveQuickAppList(expected: unknown, apps: unknown[], power: QuickAppListPower, isCurrent?: () => boolean): Promise<boolean> {
  const generation = settingsGeneration;
  const baseline = snapshotSettingsData(expected);
  const update = snapshotSettingsData(apps);
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const currentRequest = () => power.current() && (!isCurrent || isCurrent());
    const checkRead = () => {
      assertSettingsGeneration(generation);
      if (!currentRequest()) throw new SettingsPowerSuperseded('应用列表读取已失效');
    };
    if (!currentRequest()) return false;
    let current: UnifiedSettings;
    try { current = await loadScopedSettings({ ...power, check: checkRead }); }
    catch (error) {
      if (!currentRequest()) return false;
      throw error;
    }
    assertSettingsGeneration(generation);
    if (!currentRequest()) return false;
    if (!equalSettingsDocuments(current.quickApps.apps, baseline)) throw new QuickAppListChanged();
    if (equalSettingsDocuments(baseline, update)) return false;
    const next = normalize(current);
    next.quickApps.apps = update;
    const checkPower = () => {
      if (!power.current()) throw new SettingsPowerSuperseded('电源状态已变化，请重新操作');
    };
    try {
      cache = await writeSettings(next, current, generation, SETTINGS_FILE, false, undefined, checkPower, false, undefined,
        false, true, undefined, undefined, undefined, undefined, power.powerScope, power.powerPublicationRevision);
      return !isCurrent || isCurrent();
    } catch (error) {
      if (!(error instanceof SettingsPowerSuperseded)) throw error;
      verifiedVersion = null; // A later read must resolve a possibly committed write.
      return false;
    }
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

/** Atomically replace the shared input snapshot if its revision is unchanged. */
export async function compareAndSwapInputSettings(
  expectedRevision: number,
  value: JsonObject,
  isCurrent?: (settings?: UnifiedSettings) => boolean,
  options: BootPreferenceWrite & { globalShortcuts?: boolean; inputRuntimePower?: InputRuntimePower;
    powerPublication?: Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'> } = {},
): Promise<SettingsCasResult> {
  const submittedOrigin: BootPreferenceWrite = { origin: options.origin };
  const inputRuntimePower = options.inputRuntimePower === undefined ? undefined : { ...options.inputRuntimePower };
  const powerPublication = options.powerPublication;
  const checkPublication = powerPublication ? () => {
    if (!powerPublication.current()) throw new SettingsPowerSuperseded('输入设置写入的电源许可已失效');
  } : undefined;
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error('Invalid expected input revision');
  }
  const patch = snapshotSettingsData(value);
  let result: SettingsCasResult | undefined;
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (powerPublication && !powerPublication.current()) throw new SettingsPowerSuperseded('电源状态已变化，请重新操作');
    if (!settingsLocationResolved) await (powerPublication ? resolveSettingsLocation() : loadSettings());
    assertSettingsGeneration(generation);
    const checkRead = () => {
      assertSettingsGeneration(generation);
      if (powerPublication && !powerPublication.current()) throw new SettingsPowerSuperseded('输入配置读取的电源许可已失效');
    };
    if (powerPublication) checkRead();
    const path = SETTINGS_FILE;
    // 裁决20 §3（2026-09-18）：CAS 必须对**磁盘现值**判定。native 侧（统一日志
    // 开关、测试命令、迁移）会推进 input.revision；只比对内存缓存会让缓存里的过期
    // 快照通过，随后的整文档写盘就把 input（persona/gyro 等）回退。磁盘不可读时
    // 才退回缓存。
    const readScope = powerPublication && { ...powerPublication.wire, check: checkRead };
    let onDisk = await readJson(path, undefined, readScope).catch(error => {
      if (!powerPublication) return null;
      checkRead();
      throw error;
    });
    if (powerPublication) checkRead();
    assertSettingsGeneration(generation);
    try { if (onDisk) assertCompatibleSchema(onDisk); } catch { onDisk = null; }
    // A first CAS must complete legacy import before it can publish the receipt.
    const diskReady = onDisk && hasCompletedSettingsBaseline(onDisk);
    if (powerPublication && !diskReady) throw Error('输入设置缺少有效的主配置，未提交');
    const current = diskReady ? normalize(onDisk) : await loadSettings();
    assertSettingsGeneration(generation);
    const snapshot = current.input;
    if (!onDisk || (!diskReady && recoveryState.status !== 'ready')) {
      result = { ok: false, reason: 'write-failed', currentRevision: snapshot.revision, value: snapshotSettingsData(snapshot) };
      return;
    }
    if (diskReady) recoveryState = { status: 'ready', reason: null, source: 'main', persisted: true, message: '' };
    const globalPatch = prepareGlobalShortcutEdit(patch);
    // Recheck at the queued commit boundary, after disk I/O, not only in the caller.
    if ((powerPublication && !powerPublication.current()) || (isCurrent && !isCurrent(current))) {
      result = { ok: false, reason: 'cancelled', currentRevision: snapshot.revision, value: structuredClone(snapshot) };
      return;
    }
    const decision = evaluateInputCasWrite(snapshot, expectedRevision, globalPatch, true);
    if (decision.ok === false) {
      // 单调接受：磁盘版本不旧于缓存时把它并入缓存，令下一次 UI 写入基于最新
      // 版本成功（冲突结果仍如实返回给调用方）。
      if (!cache || (current.input.revision ?? -1) >= (cache.input.revision ?? -1)) cache = current;
      result = options.globalShortcuts ? { ...decision, globalShortcutRules: globalShortcutContainer(current) } : decision;
      return;
    }
    // Apply the same canonicalization before persistence and acknowledgement.
    // A saved empty trigger, for example, becomes null on readback; comparing
    // that normalized commit against the unnormalized patch invents a conflict
    // after the native writer has already advanced the revision.
    const next = normalize({ ...current, input: decision.value });
    const configHash = computeInputConfigHash(next.input);
    next.input.pendingConfigHash = configHash;
    rememberOrdinaryBootPreferences(current, next, submittedOrigin);
    // Normalization retires a legacy overlay before evaluating the edit. The
    // native CAS must still compare the value we actually read under its lock.
    const diskInput = diskReady && isObject(onDisk.input) ? onDisk.input : null;
    const commitBaseline = diskInput?.gameOverride != null
      ? { ...current, input: { ...current.input, gameOverride: diskInput.gameOverride } }
      : current;
    try {
      const guardMode = submittedOrigin.origin === 'boot-mode' || guardFirstBootPreferenceWrite(current, next, submittedOrigin);
      const committed = await writeSettings(next, commitBaseline, generation, path, false, expectedRevision, checkPublication, guardMode,
        inputRuntimePower, false, false, undefined, undefined, undefined, undefined,
        powerPublication?.wire.powerScope, powerPublication?.wire.powerPublicationRevision);
      // A native/legacy reply must prove this input transaction was committed.
      // Never report a stale-input drop as a successful shortcut save.
      if (committed.input.revision !== decision.revision ||
          computeInputConfigHash(committed.input) !== configHash) {
        throw new InputSettingsCommitConflict(committed);
      }
      Object.assign(next, committed);
    } catch (error) {
      if (powerPublication && error instanceof SettingsPowerSuperseded) {
        // A retired result cannot establish whether the CAS committed.
        verifiedVersion = null;
        if (submittedOrigin.origin === 'boot-mode') throw error;
      }
      if (error instanceof InputRuntimePowerSuperseded || error instanceof SettingsPowerSuperseded) {
        result = { ok: false, reason: 'cancelled', currentRevision: snapshot.revision, value: snapshotSettingsData(snapshot) };
      } else if (error instanceof InputSettingsCommitConflict || error instanceof VirtualStartProtectionActive) {
        cache = error.document; verifiedVersion = null;
        isCurrent?.(error.document);
        result = { ok: false, reason: error instanceof VirtualStartProtectionActive ? error.reason : 'revision-conflict',
          currentRevision: error.document.input.revision, value: snapshotSettingsData(error.document.input),
          ...(options.globalShortcuts ? { globalShortcutRules: globalShortcutContainer(error.document) } : {}),
          ...(error instanceof VirtualStartProtectionActive ? { startProtection: error.startProtection } : {}) };
      } else result = evaluateInputCasWrite(snapshot, expectedRevision, patch, false);
      return;
    }
    cache = next;
    // Listeners may synchronously start an authoritative read. Publish the
    // accepted CAS document before they capture their cache baseline.
    notifyInputSettingsChanged();
    result = { ok: true, revision: next.input.revision, value: structuredClone(next.input),
      ...(options.globalShortcuts ? { globalShortcutRules: globalShortcutContainer(next) } : {}) };
  });
  writeQueue = run.catch(() => {});
  await run;
  return result!;
}

/** Record an exact Host ACK. This is not an applied revision yet. */
export async function recordInputHostAcknowledgement(
  configRevision: number,
  configHash: string,
): Promise<boolean> {
  if (!Number.isSafeInteger(configRevision) || configRevision < 0 || !configHash) throw new Error('Invalid input Host acknowledgement');
  let accepted = false;
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const current = await loadSettings();
    assertSettingsGeneration(generation);
    const path = SETTINGS_FILE;
    if (current.input.revision !== configRevision || current.input.pendingConfigHash !== configHash) return;
    const next = normalize(current);
    next.input.hostAcknowledgedRevision = configRevision;
    next.input.hostAcknowledgedConfigHash = configHash;
    next.input.applyStatus = 'host-acknowledged';
    cache = await writeSettings(next, current, generation, path);
    accepted = true;
  });
  writeQueue = run.catch(() => {});
  await run;
  return accepted;
}

/**
 * Advance appliedRevision only after the Host has ACKed and a first
 * same-generation valid frame has been published. Callers must provide the
 * exact durable hash from the T10 request; stale ACKs cannot overwrite newer
 * settings.
 */
export async function recordInputAppliedRevision(
  configRevision: number,
  configHash: string,
): Promise<boolean> {
  if (!Number.isSafeInteger(configRevision) || configRevision < 0 || !configHash) throw new Error('Invalid input activation');
  let accepted = false;
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const current = await loadSettings();
    assertSettingsGeneration(generation);
    const path = SETTINGS_FILE;
    const input = current.input;
    if (input.revision !== configRevision || input.pendingConfigHash !== configHash ||
        input.hostAcknowledgedRevision !== configRevision || input.hostAcknowledgedConfigHash !== configHash ||
        input.applyStatus !== 'host-acknowledged') return;
    const next = normalize(current);
    next.input.appliedRevision = configRevision;
    next.input.appliedConfigHash = configHash;
    next.input.applyStatus = 'active';
    cache = await writeSettings(next, current, generation, path);
    accepted = true;
  });
  writeQueue = run.catch(() => {});
  await run;
  return accepted;
}

/** Keep a failed/unsafe application visibly non-active without changing the last active revision. */
export async function recordInputActivationFailure(
  configRevision: number,
  configHash: string,
  status: Extract<InputApplyStatus, 'rejected' | 'safe-stop'>,
): Promise<boolean> {
  if (!Number.isSafeInteger(configRevision) || configRevision < 0 || !configHash) throw new Error('Invalid input activation failure');
  let accepted = false;
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const current = await loadSettings();
    assertSettingsGeneration(generation);
    const path = SETTINGS_FILE;
    if (current.input.revision !== configRevision || current.input.pendingConfigHash !== configHash) return;
    const next = normalize(current);
    next.input.applyStatus = status;
    cache = await writeSettings(next, current, generation, path);
    accepted = true;
  });
  writeQueue = run.catch(() => {});
  await run;
  return accepted;
}

/** Replace one section instead of recursively merging it.
 *
 * This is intentionally narrow: standalone user documents use it to retire
 * a legacy section after a one-time migration. Normal feature saves continue
 * to use saveSettingsSection so unknown fields remain forward-compatible.
 */
export async function replaceSettingsSection(section: SettingsSection, value: JsonObject, options: BootPreferenceWrite = {}, expected?: JsonObject): Promise<void> {
  const submittedOrigin = captureBootPreferenceWrite(options);
  if (section === 'input') throw new Error('input section requires compareAndSwapInputSettings');
  const snapshot = snapshotSettingsData(value);
  const baseline = expected === undefined ? undefined : snapshotSettingsData(expected);
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const { current, stamp } = await readSettings(document => ({
      current: snapshotSettingsData(document), stamp: stampFor(document),
    }));
    assertSettingsGeneration(generation);
    if (baseline !== undefined && !equalSettingsDocuments(current[section], baseline))
      throw new Error('迁移期间原配置已变化，已保留原数据');
    const path = SETTINGS_FILE;
    const next = normalize(current);
    (next as any)[section] = snapshot;
    rememberOrdinaryBootPreferences(current, next, submittedOrigin, { section, value: snapshot });
    // Compare the committed replacement in the same canonical form as reload.
    if (baseline !== undefined && section === 'gameCustom') {
      // The legacy source may change after the queue check but before Native locks the file.
      if (stamp === null || recoveryState.status !== 'ready' || submittedOrigin.bootContext)
        throw new Error('无法确认迁移来源，已保留原配置');
      cache = await writeSettings(normalize(next), current, generation, path, false, undefined,
        { check: () => assertSettingsGeneration(generation), preimage: { main: stamp } });
      return;
    }
    cache = await writeBootPreference(normalize(next), current, generation, path, submittedOrigin);
  });
  writeQueue = run.catch(() => {});
  await run;
}

type ScopedSettingsPublication = {
  powerScope: import('./powerLifecycleState').SharedPowerWriteScope;
  powerPublicationRevision: number;
};

type ScopedSettingsWrite = {
  powerScope: import('./powerLifecycleState').SharedPowerWriteScope;
  powerPublicationRevision?: number;
  expectedCcdGeneration?: number;
  check: () => void;
  confirm: () => Promise<void>;
  onCommitted?: (document: UnifiedSettings) => void;
};

export async function loadScopedSettings(scope?: ScopedSettingsRead): Promise<UnifiedSettings> {
  scope?.check();
  await resolveSettingsLocation();
  const raw = await readJson(SETTINGS_FILE, undefined, scope);
  if (!raw || !hasCompletedSettingsBaseline(raw)) throw Error('尚未读取有效的配置文档');
  assertCompatibleSchema(raw);
  return normalize(raw);
}

export async function readPersistedDynamicBackgroundEnabled(check: () => void, power: ScopedSettingsPublication): Promise<boolean> {
  return (await readScopedUiPreferences(check, power)).dynamicBackgroundEnabled === true;
}

/** Read only the runtime preferences, without recovery or cache publication. */
async function readScopedUiPreferences(check: () => void, power: ScopedSettingsPublication): Promise<UnifiedSettings['ui']> {
  const generation = settingsGeneration;
  await writeQueue;
  assertSettingsGeneration(generation);
  check();
  const { ui } = await loadScopedSettings({ ...power, check: () => { assertSettingsGeneration(generation); check(); } });
  assertSettingsGeneration(generation);
  check();
  return ui;
}

export async function readPersistedBootBackground(check: () => void, options: BootPreferenceWrite, power: ScopedSettingsPublication) {
  const generation = settingsGeneration;
  await writeQueue;
  assertSettingsGeneration(generation);
  check();
  const document = await loadScopedSettings({ ...power, check: () => { assertSettingsGeneration(generation); check(); } });
  assertSettingsGeneration(generation);
  check();
  assertBootPreferenceOwner(document, options);
  return document.ui;
}

export async function readPersistedWindowPlacement(check: () => void, power: ScopedSettingsPublication): Promise<'left' | 'right'> {
  return (await readScopedUiPreferences(check, power)).windowPlacement === 'left' ? 'left' : 'right';
}

export async function readPersistedWallpaperDownloadCpuThreshold(check: () => void, power: ScopedSettingsPublication): Promise<unknown> {
  return (await readScopedUiPreferences(check, power)).steamWallpaperDownloadCpuThreshold;
}

export async function readPersistedWallpaperDownloadSwitches(check: () => void, power: ScopedSettingsPublication) {
  const ui = await readScopedUiPreferences(check, power);
  return { steamWallpaperBackgroundDownload: ui.steamWallpaperBackgroundDownload !== false,
    steamWallpaperPauseOnBattery: ui.steamWallpaperPauseOnBattery === true };
}

export async function readPersistedBootSteamWallpaper(check: () => void, power: ScopedSettingsPublication) {
  const ui = await readScopedUiPreferences(check, power);
  return { steamDynamicWallpaperEnabled: ui.steamDynamicWallpaperEnabled !== false,
    steamWallpaperBackgroundDownload: ui.steamWallpaperBackgroundDownload !== false,
    steamWallpaperDownloadCpuThreshold: ui.steamWallpaperDownloadCpuThreshold };
}

export async function readPersistedSteamOverlayBoot(check: () => void, power: ScopedSettingsPublication): Promise<boolean> {
  const generation = settingsGeneration;
  await writeQueue;
  assertSettingsGeneration(generation);
  check();
  const value = (await loadScopedSettings({ ...power, check: () => { assertSettingsGeneration(generation); check(); } })).startupDesired.steamOverlayOnBoot;
  assertSettingsGeneration(generation);
  check();
  return value === undefined || value === true;
}

export async function readPersistedUiScopedSwitch(key: import('./uiSettings').UiScopedSwitch, check: () => void, power: ScopedSettingsPublication): Promise<boolean> {
  const ui = await readScopedUiPreferences(check, power);
  if (key === 'radialTestingEnabled' || key === 'steamWallpaperPauseOnBattery') return ui[key] === true;
  return key === 'floatingSummonEnabled' || key === 'videoBatteryPause' || key === 'trainerAutoPrepare' ||
    key === 'steamControllerCursorHide' || key === 'steamMenuGameIdRepair' || key === 'steamOptiClientLink' || key === 'steamWallpaperBackgroundDownload' || key === 'steamDynamicWallpaperEnabled'
    ? ui[key] !== false : ui[key] === undefined || ui[key] === true;
}

/** Read the monitor output without cache, migration, or default-file recovery. */
export async function readPersistedMonitorOutput(scope: ScopedSettingsRead, observeOsd?: (blocked: boolean) => void): Promise<unknown> {
  const generation = settingsGeneration;
  const check = () => {
    assertSettingsGeneration(generation);
    scope.check();
  };
  await writeQueue;
  const settings = await loadScopedSettings({ ...scope, check });
  check();
  observeOsd?.(rtssOsdBlocked(settings.rtss));
  return effectiveMonitorOutput(settings);
}

function queueSettingsUpdate(mutator: (settings: UnifiedSettings) => void, options: BootPreferenceWrite,
  fanPresetWrite?: 'select' | 'edit', confirmMonitorUnderlay?: (document: UnifiedSettings) => boolean,
  monitorEditor?: { confirm: (document: UnifiedSettings) => boolean; project?: MonitorBootEdit },
  scoped?: ScopedSettingsWrite): Promise<UnifiedSettings> {
  const submittedOrigin = captureBootPreferenceWrite(options);
  const generation = settingsGeneration;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    scoped?.check();
    const readScope = scoped?.powerPublicationRevision === undefined ? undefined : {
      powerScope: scoped.powerScope,
      powerPublicationRevision: scoped.powerPublicationRevision,
      check: () => {
        assertSettingsGeneration(generation);
        scoped.check();
      },
    };
    const current = await (scoped ? loadScopedSettings(readScope) : loadSettings());
    assertSettingsGeneration(generation);
    scoped?.check();
    const path = SETTINGS_FILE;
    const next = normalize(current);
    mutator(next);
    if (confirmMonitorUnderlay) {
      return cache = await writeSettings(next, current, generation, path, false, undefined, scoped?.check, false, undefined, true, false,
        undefined, undefined, confirmMonitorUnderlay, undefined, scoped?.powerScope, scoped?.powerPublicationRevision);
    }
    if (fanPresetWrite) {
      return cache = await writeSettings(next, current, generation, path, false, undefined, undefined, false, undefined, true, false, fanPresetWrite);
    }
    rememberOrdinaryBootPreferences(current, next, submittedOrigin, undefined, monitorEditor?.project);
    const snapshot = normalize(next);
    if (scoped) {
      await scoped.confirm();
      assertSettingsGeneration(generation);
      scoped.check();
    }
    if (monitorEditor && recoveryState.status === 'ready' && equalSettingsDocuments(current, snapshot) &&
        monitorEditor.confirm(current)) return current;
    const committed = await writeBootPreference(snapshot, current, generation, path, submittedOrigin, monitorEditor?.confirm, scoped);
    if (scoped && !settingsDeltaCommitted(current, snapshot, committed)) throw Error('配置写入回执未确认请求的更改');
    cache = committed;
    return committed;
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export async function updateSettings(mutator: (settings: UnifiedSettings) => void, options: BootPreferenceWrite = {}, scoped?: ScopedSettingsWrite): Promise<void> {
  await queueSettingsUpdate(mutator, options, undefined, undefined, undefined, scoped);
}

/** Select only the needed fields from this write's actual receipt, without reading disk again. */
export async function updateSettingsWithReceipt<T>(mutator: (settings: UnifiedSettings) => void,
  select: (committed: UnifiedSettings) => T, scoped?: ScopedSettingsWrite): Promise<T> {
  return snapshotSettingsData(select(await queueSettingsUpdate(mutator, {}, undefined, undefined, undefined, scoped)));
}

export class MonitorUnderlayWriteConflict extends Error {
  constructor(readonly monitorOutput: unknown) { super('监控背景图片设置已更改，请重新选择'); }
}

class MonitorEditorWriteConflict extends Error {
  constructor() { super('监控配置已在别处更改，请重新操作'); }
}

export async function updateMonitorEditorWithReceipt<T>(mutator: (settings: UnifiedSettings) => void,
  select: (committed: UnifiedSettings) => T, confirm: (committed: T) => boolean,
  power?: ScopedSettingsPublication & {check:()=>void}, project?: MonitorBootEdit): Promise<T> {
  return snapshotSettingsData(select(await queueSettingsUpdate(mutator, {}, undefined, undefined, { confirm: settings => confirm(select(settings)), project },
    power ? {...power,confirm:async()=>power.check()} : undefined)));
}

export async function updateMonitorUnderlayWithReceipt<T>(mutator: (settings: UnifiedSettings) => void,
  select: (committed: UnifiedSettings) => T, confirm: (committed: T) => boolean,
  power?: ScopedSettingsPublication & {check:()=>void}): Promise<T> {
  return snapshotSettingsData(select(await queueSettingsUpdate(mutator, {}, undefined, settings => confirm(select(settings)), undefined,
    power ? {...power,confirm:async()=>power.check()} : undefined)));
}

export class FanPresetChanged extends Error {
  constructor() { super('风扇预设已更改，请重新操作'); }
}

/** Use the same write queue, but check the fan preimage again under the native lock. */
export async function updateFanPresetWithReceipt(scope: 'select' | 'edit', mutate: (fan: JsonObject) => JsonObject): Promise<JsonObject> {
  const committed = await queueSettingsUpdate(document => { document.fan = mutate(document.fan); }, {}, scope);
  return snapshotSettingsData(committed.fan);
}

/** Commit application observations with the durable input revision checked under
 * the existing native settings lock. No input configuration edit or second store. */
export async function updateSettingsForInputReceipt(
  identity: { revision: number; hash: string },
  mutator: (settings: UnifiedSettings) => boolean,
  isCurrent: (settings?: UnifiedSettings) => boolean = () => true,
  options: BootPreferenceWrite & {
    power?: Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>;
    beforeSubmit?: () => void;
    preSubmitSignal?: AbortSignal;
  } = {},
): Promise<boolean> {
  const guardBootMode = options.origin === 'boot-mode';
  const { power, preSubmitSignal } = options;
  const revision = identity.revision, hash = identity.hash, generation = settingsGeneration;
  if (!Number.isSafeInteger(revision) || revision < 0 || !/^sha256:[0-9a-f]{64}$/.test(hash))
    throw new Error('Invalid input receipt identity');
  if (preSubmitSignal?.aborted) return false;
  let accepted = false;
  let retire: (() => void) | undefined;
  const retired = preSubmitSignal && new Promise<void>(resolve => {
    retire = resolve;
    preSubmitSignal.addEventListener('abort', retire, { once: true });
  });
  const stopRetirement = () => {
    if (retire) preSubmitSignal?.removeEventListener('abort', retire);
  };
  const matches = (input: InputSettingsSnapshot) => input.revision === revision && computeInputConfigHash(input) === hash;
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (preSubmitSignal?.aborted || (power && !power.current()) || !isCurrent()) return;
    const check = () => {
      preSubmitSignal?.throwIfAborted();
      assertSettingsGeneration(generation);
      if (!power?.current()) throw new SettingsPowerSuperseded('开机领取的电源许可已失效');
    };
    let current: UnifiedSettings;
    try { current = await (power ? loadScopedSettings({ ...power.wire, check, signal: preSubmitSignal }) : loadSettings()); }
    catch (error) {
      if (power && !power.current()) return;
      throw error;
    }
    assertSettingsGeneration(generation);
    if (preSubmitSignal?.aborted || (power && !power.current()) || !isCurrent(current) || !matches(current.input)) return;
    const next = normalize(current);
    if (!mutator(next)) return;
    const snapshot = normalize(next);
    if (!matches(snapshot.input)) throw new Error('输入生效回执不得修改配置');
    try {
      const committed = await writeSettings(snapshot, current, generation, SETTINGS_FILE, false, revision, () => {
        if (power && !power.current()) throw new SettingsPowerSuperseded('开机领取的电源许可已失效');
        if (!isCurrent()) throw new Error('输入回执所属观察已结束');
      }, guardBootMode, undefined, true, false, undefined, undefined, undefined, undefined,
      power?.wire.powerScope, power?.wire.powerPublicationRevision, undefined, () => {
        preSubmitSignal?.throwIfAborted();
        // Once Native receives the write, the queue owns it until settlement.
        stopRetirement();
        options.beforeSubmit?.();
      });
      cache = committed;
      // Input CAS bypasses the ordinary delta check. Verify both the receipt
      // delta and input bookkeeping against the actual committed document.
      if (!matches(committed.input) || !settingsDeltaCommitted(current, snapshot, committed) ||
          !settingsDeltaCommitted(current.input, snapshot.input, committed.input, false))
        throw new Error('输入生效回执写入未确认');
      accepted = true;
    } catch (error) {
      if (!(error instanceof InputSettingsCommitConflict)) throw error;
      cache = error.document; verifiedVersion = null;
      isCurrent(error.document);
    }
  });
  writeQueue = run.catch(() => {});
  try {
    await (retired ? Promise.race([run, retired]) : run);
    return accepted;
  } finally {
    stopRetirement();
  }
}

// Only user choices belong here. Do not erase pending brightness restoration,
// crash reports, sleep/battery history, downloaded media or unrelated site data.
function localSettingsForReset() {
  const names = new Set(['ymcc.appearance.v1', 'ymcc.wallpaper.modes.v1', 'ymcc.debug.preferences.v1',
    // Removing only the new choice would reactivate the old YMCC-only preference.
    'ymcc.lossless.fileChoice.v1', 'ymcc.lossless.autoUpgrade.v1',
    'yeman.ui.theme', 'yeman.ui.dynamic-background-enabled', 'yeman.ui.background-opacity',
    'yeman.ui.background-blur', 'yeman.ui.video-battery-pause', 'yeman.ui.schedule-monitor']);
  const prefixes = ['ymcc.menu.display.v1:', 'ymcc.y.lossless.v1:', 'YMCC.steamAppearanceDraft.v1:'];
  const values: Record<string, string> = {};
  for (const name of Object.keys(localStorage)) {
    if (!names.has(name) && !prefixes.some(prefix => name.startsWith(prefix))) continue;
    const value = localStorage.getItem(name);
    if (value !== null) values[name] = value;
  }
  return values;
}

/** Destructive maintenance action, never invoked by automatic recovery. */
export function resetAllUserSettings(permit: { current(): boolean; wire: Parameters<typeof settingsStore.resetAll>[3] },
  ownsDialog: () => boolean) {
  const generation = getSettingsGeneration();
  const run = writeQueue.then(async () => {
    if (!settingsLocationResolved) await resolveSettingsLocation();
    assertSettingsGeneration(generation);
    const local = localSettingsForReset();
    const defaults = normalize({});
    if (!ownsDialog() || !permit.current()) return null;
    let receipt: Awaited<ReturnType<typeof settingsStore.resetAll>>;
    try {
      receipt = await settingsStore.resetAll(SETTINGS_FILE, defaults, local, permit.wire);
      assertSettingsGeneration(generation);
      if (receipt?.ok !== true || receipt.allSettingsReset !== true || !Array.isArray(receipt.backups))
        throw new Error('未确认设置已重置，请重新加载后检查。');
    } catch (error) {
      // A lost reply is not proof that Native failed before commit. Retire
      // queued edits, but leave unconfirmed local preferences untouched.
      if (generation === getSettingsGeneration()) clearSettingsCache();
      throw error;
    }
    // A committed reset retires all queued pre-reset writes even if the page was hidden.
    // backupReady describes the recovery .bak, not the separate UI archive.
    // Never delete local choices on a missing, foreign or partial archive receipt.
    const root = SETTINGS_FILE.toLowerCase();
    const paths = receipt.backups.map(path => typeof path === 'string' ? path.replace(/\//g, '\\').toLowerCase() : '');
    const ui = paths.find(path => path.startsWith(root + '.ui.before-user-reset-'));
    const suffix = ui?.slice(root.length + '.ui'.length);
    // Native archives the primary, backup (when present) and UI under one suffix.
    const archived = !!suffix && /^\.before-user-reset-\d+-\d+-\d+$/.test(suffix) &&
      new Set(paths).size === paths.length && paths.every(path =>
        path === ui || path === root + suffix || path === root + '.bak' + suffix);
    let localReady = archived || !Object.keys(local).length;
    for (const [key, previous] of archived ? Object.entries(local) : []) {
      try {
        if (localStorage.getItem(key) === previous) localStorage.removeItem(key);
      } catch { localReady = false; }
    }
    // Another view can create a game preset while Native archives the snapshot.
    // Report remaining preferences, but never erase an unarchived choice.
    try {
      if (Object.keys(localSettingsForReset()).length) localReady = false;
    } catch { localReady = false; }
    clearSettingsCache();
    return { backupReady: receipt.backupReady === true, localReady };
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

/** Only explicit recovery UI may call this; never reset on load/read failure. */
export async function resetApplicationSettings(beforeSubmit: () => import('./powerLifecycleState').SharedPowerWriteScope | null): Promise<{ backups: string[]; protectedDataRecovered: boolean } | null> {
  const generation = getSettingsGeneration();
  // Recovery shares the write queue with full reset and ordinary UI edits.
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!settingsLocationResolved) await resolveSettingsLocation();
    assertSettingsGeneration(generation);
    const powerScope = beforeSubmit();
    if (!powerScope) return null;
    if (!settingsStore.reset) throw new Error('当前后端不支持安全配置恢复');
    try {
      const result = await settingsStore.reset(SETTINGS_FILE, normalize({}), powerScope);
      assertSettingsGeneration(generation);
      if (result?.ok !== true || !Array.isArray(result.backups))
        throw new Error('未确认配置恢复结果，请重新加载后检查。');
      return result;
    } finally {
      if (generation === getSettingsGeneration()) clearSettingsCache();
    }
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

const settingsInvalidationListeners = new Set<() => void>();
export function onSettingsCacheCleared(listener: () => void): () => void {
  settingsInvalidationListeners.add(listener);
  return () => { settingsInvalidationListeners.delete(listener); };
}

export function clearSettingsCache(): void {
  settingsGeneration++;
  cache = null;
  verifiedVersion = null;
  loadPromise = null;
  settingsLocationPromise = null;
  recoveryState = { status: 'ready', reason: null, source: 'main', persisted: false, message: '' };
  for (const listener of settingsInvalidationListeners) {
    try { listener(); } catch { /* A consumer cannot interrupt the cache reset. */ }
  }
}
