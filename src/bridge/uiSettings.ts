import { normalizeBackgroundPosition, type BackgroundPosition } from './backgroundPosition';
import { snapshotSettingsData } from './settingsSnapshot';
import {captureBootPreferenceWrite} from './bootModeGlobalPreferences';
import { getSettingsGeneration, assertSettingsGeneration, readPersistedDynamicBackgroundEnabled, readPersistedUiScopedSwitch, readPersistedWindowPlacement, readSettingsSection, saveSettingsSection, saveWallpaperPosition, saveWallpaperTuning } from './settingsRepository';

export interface UiSettings {
  theme: 'blue-black' | 'red-black' | 'cyberpunk';
  dynamicBackgroundEnabled: boolean;
  steamDynamicWallpaperEnabled: boolean;
  steamWallpaperPauseOnBattery: boolean;
  steamControllerCursorHide: boolean;
  steamMenuGameIdRepair: boolean;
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
  steamWallpaperBackgroundDownload: true,
  steamWallpaperDownloadCpuThreshold: 15,
  backgroundOpacity: 0.64,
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

function normalize(input: Partial<UiSettings>): UiSettings {
  const theme = input.theme === 'red-black' || input.theme === 'cyberpunk' ? input.theme : 'blue-black';
  const opacity = Number(input.backgroundOpacity);
  const blur = Number(input.backgroundBlur);
  const position = normalizeBackgroundPosition({ x: input.backgroundPositionX, y: input.backgroundPositionY });
  return {
    theme,
    dynamicBackgroundEnabled: input.dynamicBackgroundEnabled === true,
    steamDynamicWallpaperEnabled: input.steamDynamicWallpaperEnabled !== false,
    steamWallpaperPauseOnBattery: input.steamWallpaperPauseOnBattery === true,
    steamControllerCursorHide: input.steamControllerCursorHide !== false,
    steamMenuGameIdRepair: input.steamMenuGameIdRepair !== false,
    steamWallpaperBackgroundDownload: input.steamWallpaperBackgroundDownload !== false,
    steamWallpaperDownloadCpuThreshold: Number.isFinite(Number(input.steamWallpaperDownloadCpuThreshold)) ? Math.max(5,Math.min(90,Math.round(Number(input.steamWallpaperDownloadCpuThreshold)))) : 15,
    backgroundOpacity: Number.isFinite(opacity) ? Math.min(0.8, Math.max(0.2, Math.round(opacity * 100) / 100)) : DEFAULTS.backgroundOpacity,
    backgroundBlur: Number.isFinite(blur) ? Math.min(24, Math.max(0, Math.round(blur))) : DEFAULTS.backgroundBlur,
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

export type UiScopedSwitch = 'floatingSummonEnabled' | 'fxSoundAutoRepair' | 'radialTestingEnabled' | 'videoBatteryPause' | 'trainerAutoPrepare';
type UiScopedSwitchPermit = NonNullable<ReturnType<typeof import('./powerLifecycleState').captureSharedPowerPublicationPermit>>;

function runUiScopedPreference<K extends UiScopedSwitch | 'windowPlacement'>(key: K, permit: UiScopedSwitchPermit,
  read: (check: () => void) => Promise<UiSettings[K]>, requested?: UiSettings[K]): Promise<UiSettings[K]> {
  const generation = getSettingsGeneration();
  const origin = requested === undefined ? undefined : captureBootPreferenceWrite({});
  const check = () => { if (!permit.current()) throw Error('UI_PREFERENCE_POWER_SUPERSEDED'); };
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    check();
    if (origin !== undefined) await saveSettingsSection('ui', { [key]: requested }, generation, origin, check, permit.wire);
    const saved = await read(check);
    assertSettingsGeneration(generation);
    check();
    if (settings[key] !== saved) {
      settings = { ...settings, [key]: saved };
      window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
    }
    return saved;
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function setUiScopedSwitch(key: UiScopedSwitch, requested: boolean, permit: UiScopedSwitchPermit) {
  return runUiScopedPreference(key, permit, check => readPersistedUiScopedSwitch(key, check), requested);
}
export function refreshUiScopedSwitch(key: UiScopedSwitch, permit: UiScopedSwitchPermit) {
  return runUiScopedPreference(key, permit, check => readPersistedUiScopedSwitch(key, check));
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
    const persisted = await readPersistedDynamicBackgroundEnabled();
    assertSettingsGeneration(generation);
    check();
    if (persisted !== enabled) throw Error('动态壁纸开关保存回读不一致');
    applyDynamicBackgroundSetting(persisted);
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

export function refreshUiDynamicBackgroundEnabled(current: () => boolean) {
  const generation = getSettingsGeneration();
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    if (!current()) return;
    const enabled = await readPersistedDynamicBackgroundEnabled();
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
