import { normalizeBackgroundPosition, type BackgroundPosition } from './backgroundPosition';
import { snapshotSettingsData } from './settingsSnapshot';
import {captureBootPreferenceWrite} from './bootModeGlobalPreferences';
import { getSettingsGeneration, assertSettingsGeneration, readSettingsSection, saveSettingsSection, saveWallpaperPosition } from './settingsRepository';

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

export function setUiSettings(patch: Partial<UiSettings>, options: import('./bootModeGlobalPreferences').BootPreferenceWrite = {}): Promise<void> {
  const submitted = snapshotSettingsData(patch);
  const submittedOrigin = captureBootPreferenceWrite(options);
  const generation = getSettingsGeneration();
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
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

export function setUiWallpaperPosition(expected: BackgroundPosition, position: BackgroundPosition, isCurrent: () => boolean) {
  const generation = getSettingsGeneration(), baseline = { ...expected }, requested = { ...position };
  const run = writeQueue.then(async () => {
    assertSettingsGeneration(generation);
    const saved = await saveWallpaperPosition(baseline, requested, isCurrent);
    assertSettingsGeneration(generation);
    if (saved) {
      settings = { ...settings, backgroundPositionX: saved.position.x, backgroundPositionY: saved.position.y };
      window.dispatchEvent(new CustomEvent('ui-settings:changed', { detail: getUiSettings() }));
    }
    return saved;
  });
  writeQueue = run.then(() => {}, () => {});
  return run;
}

async function writeUiSettings(value: UiSettings): Promise<void> {
  await saveSettingsSection('ui', value);
}

void loadUiSettings().catch(() => { /* Leave initialization retryable after I/O failure. */ });
