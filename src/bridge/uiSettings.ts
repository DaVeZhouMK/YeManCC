import { normalizeBackgroundPosition, type BackgroundPosition } from './backgroundPosition';
import { snapshotSettingsData } from './settingsSnapshot';
import {captureBootPreferenceWrite} from './bootModeGlobalPreferences';
import { getSettingsGeneration, assertSettingsGeneration, readPersistedBootBackground, readPersistedBootSteamWallpaper, readPersistedDynamicBackgroundEnabled, readPersistedUiScopedSwitch, readPersistedWallpaperDownloadCpuThreshold, readPersistedWallpaperDownloadSwitches, readPersistedWindowPlacement, readSettingsSection, saveSettingsSection, saveWallpaperPosition, saveWallpaperTuning } from './settingsRepository';

export interface UiSettings {
  theme: 'blue-black' | 'red-black' | 'cyberpunk';
  dynamicBackgroundEnabled: boolean;
  steamDynamicWallpaperEnabled: boolean;
  steamWallpaperPauseOnBattery: boolean;
  steamControllerCursorHide: boolean;
  steamMenuGameIdRepair: boolean;
  steamOptiClientLink: boolean;
  steamWallpaperBackgroundDownload: boolean;
  steamWallpaperDownloadCpuThreshold: number;
  backgroundOpacity: number;
  backgroundBlur: number;
  backgroundPositionX: number;
  backgroundPositionY: number;
  videoBatteryPause: boolean;
  scheduleMonitor: boolean;
  steamChartAutoRefresh: 'none' | 'steam' | 'steamdeck';
  windowPlacement: 'left' | 'right';
  floatingSummonEnabled: boolean;
  gestureSummonEnabled: boolean;
  trainerAutoPrepare: boolean;
  radialTestingEnabled: boolean;
  fxSoundAutoRepair: boolean;
}

const DEFAULTS: UiSettings = {
  theme: 'blue-black',
  dynamicBackgroundEnabled: false,
  // Default ON; a saved OFF remains authoritative across restart and wake.
  steamDynamicWallpaperEnabled: true,
  // Opt in; missing/older settings keep playback available on battery.
  steamWallpaperPauseOnBattery: false,
  steamControllerCursorHide: true,
  steamMenuGameIdRepair: true,
  steamOptiClientLink: true,
  steamWallpaperBackgroundDownload: true,
  steamWallpaperDownloadCpuThreshold: 15,
  backgroundOpacity: 0.8,
  backgroundBlur: 0,
  backgroundPositionX: 50,
  backgroundPositionY: 50,
  videoBatteryPause: true,
  scheduleMonitor: true,
  steamChartAutoRefresh: 'none',
  windowPlacement: 'right',
  floatingSummonEnabled: true,
  gestureSummonEnabled: false,
  trainerAutoPrepare: true,
  radialTestingEnabled: false,
  fxSoundAutoRepair: true,
};

let settings: UiSettings = { ...DEFAULTS };
let loaded = false;
let loadPromise: Promise<void> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function normalizeWallpaperDownloadCpuThreshold(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(5, Math.min(90, Math.round(numeric))) : DEFAULTS.steamWallpaperDownloadCpuThreshold;
}

function normalize(input: Partial<UiSettings>): UiSettings {
  const theme = input.theme === 'red-black' || input.theme === 'cyberpunk' ? input.theme : 'blue-black';
  const opacity = Number(input.backgroundOpacity);
  const position = normalizeBackgroundPosition({ x: input.backgroundPositionX, y: input.backgroundPositionY });
  return {
    theme,
    dynamicBackgroundEnabled: input.dynamicBackgroundEnabled === true,
    steamDynamicWallpaperEnabled: input.steamDynamicWallpaperEnabled !== false,
    steamWallpaperPauseOnBattery: input.steamWallpaperPauseOnBattery === true,
    steamControllerCursorHide: input.steamControllerCursorHide !== false,
    steamMenuGameIdRepair: input.steamMenuGameIdRepair !== false,
    steamOptiClientLink: input.steamOptiClientLink !== false,
    steamWallpaperBackgroundDownload: input.steamWallpaperBackgroundDownload !== false,
    steamWallpaperDownloadCpuThreshold: normalizeWallpaperDownloadCpuThreshold(input.steamWallpaperDownloadCpuThreshold),
    backgroundOpacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.2, Math.round(opacity * 100) / 100)) : DEFAULTS.backgroundOpacity,
    backgroundBlur: 0, // Ignore legacy wallpaper blur on load and reload.
    backgroundPositionX: position.x,
    backgroundPositionY: position.y,
    videoBatteryPause: input.videoBatteryPause !== false,
    scheduleMonitor: input.scheduleMonitor !== false,
    steamChartAutoRefresh: input.steamChartAutoRefresh === 'steam' || input.steamChartAutoRefresh === 'steamdeck'
      ? input.steamChartAutoRefresh : 'none',
    windowPlacement: input.windowPlacement === 'left' ? 'left' : 'right',
    floatingSummonEnabled: input.floatingSummonEnabled !== false,
    // Inactive because edge touch input can affect Windows functionality.
    gestureSummonEnabled: false,
    trainerAutoPrepare: input.trainerAutoPrepare !== false,
    radialTestingEnabled: input.radialTestingEnabled === true,
    fxSoundAutoRepair: input.fxSoundAutoRepair === undefined || input.fxSoundAutoRepair === true,
  };
}

function legacySettings(): Partial<UiSettings> {
  const theme = localStorage.getItem('yeman.ui.theme');
  const dynamic = localStorage.getItem('yeman.ui.dynamic-background-enabled');
  const opacity = localStorage.getItem('yeman.ui.background-opacity');
  const blur = localStorage.getItem('yeman.ui.background-blur');
  const pause = localStorage.getItem('yeman.ui.video-battery-pause');
  const monitor = localStorage.getItem('yeman.ui.schedule-monitor');
  return {
    ...(theme ? { theme: theme === 'cyber-red' ? 'red-black' : theme as UiSettings['theme'] } : {}),
    ...(dynamic !== null ? { dynamicBackgroundEnabled: dynamic === 'true' } : {}),
    ...(opacity !== null ? { backgroundOpacity: Number(opacity) } : {}),
    ...(blur !== null ? { backgroundBlur: Number(blur) } : {}),
    ...(pause !== null ? { videoBatteryPause: pause !== 'false' } : {}),
    ...(monitor !== null ? { scheduleMonitor: monitor !== 'false' } : {}),
  };
}

function clearLegacySettings(): void {
  for (const key of [
    'yeman.ui.theme',
    'yeman.ui.dynamic-background-enabled',
    'yeman.ui.background-opacity',
    'yeman.ui.background-blur',
    'yeman.ui.video-battery-pause',
    'yeman.ui.schedule-monitor',
  ]) localStorage.removeItem(key);
}

export function uiSettingsLoaded():boolean{return loaded;}

export function getUiSettings(): UiSettings {
  return { ...settings };
}

export function getUiSetting<K extends keyof UiSettings>(key: K): UiSettings[K] {
  return settings[key];
}

export async function loadUiSettings(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const fromDisk = await readSettingsSection<Partial<UiSettings>>('ui');
    const migrated = !fromDisk ? legacySettings() : {};
    settings = normalize({ ...(fromDisk || {}), ...migrated });
    loaded = true;
    if (!fromDisk) await writeUiSettings(settings);
    clearLegacySettings();
    window.dispatchEvent(new CustomEvent('ui-settings:loaded', { detail: getUiSettings() }));
  })();
  try {
    await loadPromise;
  } finally {
    loadPromise = null;
  }
}

export function setUiSettings(patch: Partial<Omit<UiSettings, 'dynamicBackgroundEnabled'>>, options: import('./bootModeGlobalPreferences').BootPreferenceWrite = {}): Promise<void> {
  const submitted = snapshotSettingsData(patch);
  const submittedOrigin = captureBootPreferenceWrite(options);
  const generation = getSettingsGeneration();
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (Object.prototype.hasOwnProperty.call(submitted, 'dynamicBackgroundEnabled')) throw Error('DYNAMIC_BACKGROUND_POWER_REQUIRED');
    const current = await readSettingsSection<Partial<UiSettings>>('ui');
    const next = normalize({ ...current, ...submitted });
    const changed: Partial<UiSettings> = {};
    for (const key of Object.keys(submitted) as (keyof UiSettings)[]) {
      if (key in DEFAULTS) (changed as any)[key] = next[key];
    }
    await saveSettingsSection('ui', changed, generation, submittedOrigin);
    settings = normalize(await readSettingsSection<Partial<UiSettings>>('ui'));
    loaded = true;
    window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
  });
  writeQueue = run.catch(() => {});
  return run;
}

export type UiScopedSwitch = 'floatingSummonEnabled' | 'fxSoundAutoRepair' | 'radialTestingEnabled' | 'videoBatteryPause' | 'trainerAutoPrepare'
  | 'steamControllerCursorHide' | 'steamMenuGameIdRepair' | 'steamOptiClientLink' | 'steamWallpaperPauseOnBattery' | 'steamWallpaperBackgroundDownload' | 'steamDynamicWallpaperEnabled';
type UiScopedSwitchPermit = NonNullable<ReturnType<typeof import('./powerLifecycleState').captureSharedPowerPublicationPermit>>;

type BootBackground = Pick<UiSettings, 'theme' | 'dynamicBackgroundEnabled' | 'backgroundOpacity' | 'backgroundBlur' | 'videoBatteryPause'>;
export function setBootBackgroundPreferences(requested: Partial<BootBackground>, options: import('./bootModeGlobalPreferences').BootPreferenceWrite,
  permit: UiScopedSwitchPermit, ownerCurrent: () => boolean) {
  const normalized = normalize(requested);
  const patch: Partial<BootBackground> = {};
  const fields = (['theme', 'dynamicBackgroundEnabled', 'backgroundOpacity', 'backgroundBlur', 'videoBatteryPause'] as const)
    .filter(key => requested[key] !== undefined);
  for (const key of fields) Object.assign(patch, { [key]: normalized[key] });
  return runBootUiBatch(patch, fields, options, permit, ownerCurrent, 'BOOT_BACKGROUND',
    async (check, origin) => normalize(await readPersistedBootBackground(check, origin, permit.wire)));
}

type BootSteamWallpaper = Pick<UiSettings, 'steamDynamicWallpaperEnabled' | 'steamWallpaperBackgroundDownload' | 'steamWallpaperDownloadCpuThreshold'>;
export function setBootSteamWallpaperPreferences(requested: BootSteamWallpaper, options: import('./bootModeGlobalPreferences').BootPreferenceWrite,
  permit: UiScopedSwitchPermit, ownerCurrent: () => boolean): Promise<void> {
  const patch: BootSteamWallpaper = { steamDynamicWallpaperEnabled: requested.steamDynamicWallpaperEnabled,
    steamWallpaperBackgroundDownload: requested.steamWallpaperBackgroundDownload,
    steamWallpaperDownloadCpuThreshold: normalizeWallpaperDownloadCpuThreshold(requested.steamWallpaperDownloadCpuThreshold) };
  return runBootUiBatch(patch, Object.keys(patch) as (keyof BootSteamWallpaper)[], options, permit, ownerCurrent, 'BOOT_STEAM_WALLPAPER', async check => {
    const persisted = await readPersistedBootSteamWallpaper(check, permit.wire);
    return { ...persisted, steamWallpaperDownloadCpuThreshold: normalizeWallpaperDownloadCpuThreshold(persisted.steamWallpaperDownloadCpuThreshold) };
  });
}

function runBootUiBatch<K extends keyof UiSettings>(patch: Partial<Pick<UiSettings, K>>, fields: readonly K[],
  options: import('./bootModeGlobalPreferences').BootPreferenceWrite, permit: UiScopedSwitchPermit, ownerCurrent: () => boolean,
  label: string, read: (check: () => void, origin: typeof options) => Promise<Pick<UiSettings, K>>): Promise<void> {
  const generation = getSettingsGeneration();
  const origin = captureBootPreferenceWrite(options);
  const check = () => {
    if (!permit.current()) throw Error('UI_PREFERENCE_POWER_SUPERSEDED');
    if (!ownerCurrent()) throw Error(label + '_OWNER_CHANGED');
  };
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    check();
    if (!fields.length) return;
    await saveSettingsSection('ui', patch, generation, origin, check, permit.wire);
    const persisted = await read(check, origin);
    assertSettingsGeneration(generation);
    check();
    if (fields.some(key => settings[key] !== persisted[key])) {
      const saved = { ...settings };
      for (const key of fields) saved[key] = persisted[key];
      settings = saved;
      window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
    }
    if (fields.some(key => patch[key] !== persisted[key])) throw Error(label + '_READBACK_MISMATCH');
  });
  writeQueue = run.catch(() => {});
  return run;
}

// Retire only a readonly wait. Its predecessor write must settle before this
// helper is reached, and the underlying read never publishes UI state itself.
async function waitForUiPreferenceRead<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(Error('UI_PREFERENCE_READ_RETIRED'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
  try { return await Promise.race([work, cancelled]); }
  finally { signal.removeEventListener('abort', abort); }
}

function runUiScopedPreference<K extends UiScopedSwitch | 'windowPlacement' | 'steamWallpaperDownloadCpuThreshold'>(key: K, permit: UiScopedSwitchPermit,
  read: (check: () => void, power: UiScopedSwitchPermit['wire']) => Promise<UiSettings[K]>, requested?: UiSettings[K],
  readPatch?: (check: () => void, power: UiScopedSwitchPermit['wire']) => Promise<Partial<UiSettings>>,
  signal?: AbortSignal): Promise<UiSettings[K]> {
  const generation = getSettingsGeneration();
  const origin = requested === undefined ? undefined : captureBootPreferenceWrite({});
  const check = () => {
    if (!permit.current()) throw Error('UI_PREFERENCE_POWER_SUPERSEDED');
    if (origin === undefined && signal?.aborted) throw Error('UI_PREFERENCE_READ_RETIRED');
  };
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    check();
    if (origin !== undefined) await saveSettingsSection('ui', { [key]: requested }, generation, origin, check, permit.wire);
    const reading = readPatch ? readPatch(check, permit.wire) : read(check, permit.wire).then(value => ({ [key]: value }) as Partial<UiSettings>);
    const patch = origin === undefined && signal ? await waitForUiPreferenceRead(reading, signal) : await reading;
    assertSettingsGeneration(generation);
    check();
    if ((Object.keys(patch) as (keyof UiSettings)[]).some(field => settings[field] !== patch[field])) {
      settings = { ...settings, ...patch };
      window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
    }
    return patch[key] as UiSettings[K];
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function setUiScopedSwitch(key: UiScopedSwitch, requested: boolean, permit: UiScopedSwitchPermit) {
  return runUiScopedPreference(key, permit, (check, power) => readPersistedUiScopedSwitch(key, check, power), requested,
    key === 'steamWallpaperBackgroundDownload' ? readPersistedWallpaperDownloadSwitches : undefined);
}
export function refreshUiScopedSwitch(key: UiScopedSwitch, permit: UiScopedSwitchPermit, signal?: AbortSignal) {
  return runUiScopedPreference(key, permit, (check, power) => readPersistedUiScopedSwitch(key, check, power), undefined,
    key === 'steamWallpaperBackgroundDownload' ? readPersistedWallpaperDownloadSwitches : undefined, signal);
}

export function setUiWallpaperDownloadCpuThreshold(requested: number, permit: UiScopedSwitchPermit) {
  return runUiScopedPreference('steamWallpaperDownloadCpuThreshold', permit,
    async (check, power) => normalizeWallpaperDownloadCpuThreshold(await readPersistedWallpaperDownloadCpuThreshold(check, power)),
    normalizeWallpaperDownloadCpuThreshold(requested));
}
export function refreshUiWallpaperDownloadCpuThreshold(permit: UiScopedSwitchPermit) {
  return runUiScopedPreference('steamWallpaperDownloadCpuThreshold', permit,
    async (check, power) => normalizeWallpaperDownloadCpuThreshold(await readPersistedWallpaperDownloadCpuThreshold(check, power)));
}

export function setUiWindowPlacement(requested: UiSettings['windowPlacement'], permit: UiScopedSwitchPermit) {
  return runUiScopedPreference('windowPlacement', permit, readPersistedWindowPlacement, requested);
}
export function refreshUiWindowPlacement(permit: UiScopedSwitchPermit) {
  return runUiScopedPreference('windowPlacement', permit, readPersistedWindowPlacement);
}

type DynamicBackgroundWritePower = NonNullable<Parameters<typeof saveSettingsSection>[5]>;

export function setUiDynamicBackgroundEnabled(enabled: boolean, current: () => boolean, power: DynamicBackgroundWritePower) {
  const generation = getSettingsGeneration();
  const origin = captureBootPreferenceWrite({});
  const check = () => { if (!current()) throw Error('DYNAMIC_BACKGROUND_POWER_SUPERSEDED'); };
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    check();
    await saveSettingsSection('ui', { dynamicBackgroundEnabled: enabled }, generation, origin, check, power);
    assertSettingsGeneration(generation);
    check();
    const persisted = await readPersistedDynamicBackgroundEnabled(check, power);
    assertSettingsGeneration(generation);
    check();
    if (persisted !== enabled) throw Error('动态壁纸开关保存回读不一致');
    applyDynamicBackgroundSetting(persisted);
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function refreshUiDynamicBackgroundEnabled(current: () => boolean, power: DynamicBackgroundWritePower) {
  const generation = getSettingsGeneration();
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!current()) return;
    const check = () => { if (!current()) throw Error('DYNAMIC_BACKGROUND_POWER_SUPERSEDED'); };
    let enabled: boolean;
    try { enabled = await readPersistedDynamicBackgroundEnabled(check, power); }
    catch (error) { if (!current()) return; throw error; }
    assertSettingsGeneration(generation);
    if (current()) {
      applyDynamicBackgroundSetting(enabled);
      return { enabled };
    }
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

function applyDynamicBackgroundSetting(enabled: boolean) {
  if (settings.dynamicBackgroundEnabled === enabled) return;
  settings = { ...settings, dynamicBackgroundEnabled: enabled };
  window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
}

export function setUiWallpaperPosition(expected: BackgroundPosition, position: BackgroundPosition, isCurrent: () => boolean,
    power: Parameters<typeof saveWallpaperPosition>[3]) {
  const generation = getSettingsGeneration(), baseline = { ...expected }, requested = { ...position };
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const saved = await saveWallpaperPosition(baseline, requested, isCurrent, power);
    assertSettingsGeneration(generation);
    if (!isCurrent()) return;
    if (saved) {
      settings = { ...settings, backgroundPositionX: saved.position.x, backgroundPositionY: saved.position.y };
      window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
    }
    return saved;
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function setUiWallpaperTuning(...args: Parameters<typeof saveWallpaperTuning>) {
  const generation = getSettingsGeneration(), isCurrent = args[3];
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!isCurrent()) return;
    const saved = await saveWallpaperTuning(...args);
    assertSettingsGeneration(generation);
    if (!isCurrent() || !saved) return;
    settings = { ...settings, ...saved.patch };
    window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
    return saved;
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function refreshUiWallpaperTuning(isCurrent: () => boolean) {
  const generation = getSettingsGeneration();
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!isCurrent()) return;
    const fromDisk = await readSettingsSection<Partial<UiSettings>>('ui', { retryTransientRead: true });
    assertSettingsGeneration(generation);
    if (!isCurrent()) return;
    const { backgroundOpacity, backgroundBlur } = normalize(fromDisk);
    settings = { ...settings, backgroundOpacity, backgroundBlur };
    window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
    return true;
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

async function writeUiSettings(value: UiSettings): Promise<void> {
  await saveSettingsSection('ui', value);
}

void loadUiSettings().catch(() => { /* Leave initialization retryable after I/O failure. */ });
