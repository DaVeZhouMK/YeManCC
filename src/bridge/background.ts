import { invoke } from './ipc';
import { normalizeBackgroundPosition, type BackgroundPosition } from './backgroundPosition';
import { getUiSetting, setUiSettings } from './uiSettings';

export const DEFAULT_BACKGROUND_VIDEO_PATH = 'C:\\SOFT\\YeMan\\Demo\\MP4\\SteamDeck.mp4';

export type BackgroundKind = 'image' | 'video';

export interface MediaPlayback {start:number;end:number;fit:'cover'|'contain';startMode?:'random'|'from-start';}
export interface BackgroundState {
  selector?: string;
  mediaKey?:string;
  mediaReadEpoch?:number;
  mediaAssetId?:string;
  mediaReducedPlayback?:true;
  mediaBindingRevision?:number;
  playback?:MediaPlayback;
  enabled: boolean;
  kind?: BackgroundKind;
  file?: string;
  url: string;
  fallbackUrls?: string[];
  // Present only for dynamic media admitted by the game valve.
  pid?: number;
  processCreated?: string;
}

export interface DynamicBackgroundState {
  mediaKey?:string;
  mediaReadEpoch?:number;
  mediaAssetId?:string;
  mediaReducedPlayback?:true;
  mediaBindingRevision?:number;
  playback?:MediaPlayback;
  enabled: boolean;
  kind?: BackgroundKind;
  url: string;
  fallbackUrls?: string[];
  appId?: number;
  gameName?: string;
  source?: string;
  // Dynamic media is admitted for one exact game-process instance only.
  pid?: number;
  processCreated?: string;
}

export interface DynamicBackgroundTarget {
  pid: number;
  processCreated?: string;
}

export const BACKGROUND_OPACITY_MIN = 0.2;
export const BACKGROUND_OPACITY_MAX = 0.8;
export const BACKGROUND_OPACITY_DEFAULT = 0.64;
export const BACKGROUND_BLUR_MIN = 0;
export const BACKGROUND_BLUR_MAX = 24;
export const BACKGROUND_BLUR_DEFAULT = 0;

function normalizeBackgroundOpacity(value: number): number {
  if (!Number.isFinite(value)) return BACKGROUND_OPACITY_DEFAULT;
  return Math.min(BACKGROUND_OPACITY_MAX, Math.max(BACKGROUND_OPACITY_MIN, Math.round(value * 100) / 100));
}

function normalizeBackgroundBlur(value: number): number {
  if (!Number.isFinite(value)) return BACKGROUND_BLUR_DEFAULT;
  return Math.min(BACKGROUND_BLUR_MAX, Math.max(BACKGROUND_BLUR_MIN, Math.round(value)));
}

export const backgroundGet = () => invoke<BackgroundState>('background.get');
export const backgroundReadSelection = () => invoke<BackgroundState>('background.get', { withSelector: true });

export const backgroundInstall = (source: string, expectedSelector: string) =>
  invoke<BackgroundState>('background.install', { source, expectedSelector }, { timeoutMs: 30000 });

export const backgroundClear = (expectedSelector: string) => invoke<BackgroundState>('background.clear', { expectedSelector });

export const dynamicBackgroundGet = () => invoke<DynamicBackgroundState>('dynamicBackground.get');

export const dynamicBackgroundInstallUrl = (
  source: string,
  kind: BackgroundKind,
  appId: number,
  gameName: string,
  sourceType: string,
  target?: DynamicBackgroundTarget,
) => invoke<DynamicBackgroundState>('dynamicBackground.installUrl', {
  source,
  kind,
  appId,
  gameName,
  sourceType,
  pid: target?.pid || 0,
  processCreated: target?.processCreated || '',
}, { timeoutMs: 120000 });

export const dynamicBackgroundInstallOnline = (
  source: string,
  fallbackUrls: string[],
  appId: number,
  gameName: string,
  sourceType: string,
  kind: BackgroundKind = 'video',
  target?: DynamicBackgroundTarget,
) => invoke<DynamicBackgroundState>('dynamicBackground.installOnline', {
  source,
  fallbackUrls,
  appId,
  gameName,
  sourceType,
  kind,
  pid: target?.pid || 0,
  processCreated: target?.processCreated || '',
});

export const dynamicBackgroundClear = () => invoke<DynamicBackgroundState>('dynamicBackground.clear');

export function getBackgroundOpacity(): number {
  return normalizeBackgroundOpacity(Number(getUiSetting('backgroundOpacity')));
}

export function previewBackgroundOpacity(value: number): number {
  const opacity = normalizeBackgroundOpacity(value);
  window.dispatchEvent(new CustomEvent('background:opacity-changed', { detail: { opacity } }));
  return opacity;
}

export async function setBackgroundOpacity(value: number): Promise<number> {
  const opacity = normalizeBackgroundOpacity(value);
  await setUiSettings({ backgroundOpacity: opacity });
  return previewBackgroundOpacity(opacity);
}

export function getBackgroundBlur(): number {
  return normalizeBackgroundBlur(Number(getUiSetting('backgroundBlur')));
}

export function previewBackgroundBlur(value: number): number {
  const blur = normalizeBackgroundBlur(value);
  window.dispatchEvent(new CustomEvent('background:blur-changed', { detail: { blur } }));
  return blur;
}

export async function setBackgroundBlur(value: number): Promise<number> {
  const blur = normalizeBackgroundBlur(value);
  await setUiSettings({ backgroundBlur: blur });
  return previewBackgroundBlur(blur);
}

export function getBackgroundPosition(): BackgroundPosition {
  return normalizeBackgroundPosition({ x: getUiSetting('backgroundPositionX'), y: getUiSetting('backgroundPositionY') });
}

export function previewBackgroundPosition(value: BackgroundPosition): BackgroundPosition {
  const position = normalizeBackgroundPosition(value);
  window.dispatchEvent(new CustomEvent('background:position-changed', { detail: position }));
  return position;
}

export async function setBackgroundPosition(value: BackgroundPosition): Promise<BackgroundPosition> {
  const position = normalizeBackgroundPosition(value);
  await setUiSettings({ backgroundPositionX: position.x, backgroundPositionY: position.y });
  return getBackgroundPosition();
}

export function notifyBackgroundChanged(state: BackgroundState): void {
  const detail = state.enabled && state.url
    ? { ...state, url: `${state.url}${state.url.includes('?') ? '&' : '?'}ui=${Date.now()}` }
    : state;
  window.dispatchEvent(new CustomEvent('background:changed', { detail }));
}
