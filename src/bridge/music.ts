// music.ts — 共享音乐播放逻辑（单例 Audio，跨路由常驻）
//
// 设计要点：
// - 用模块级单例 `Audio` 承载播放，切换快捷应用页面不中断（KeepAlive 保活，且本模块不被销毁）。
// - 顶部 CD（TopMonitorBar）与快捷应用播放器（QuickAppView）共用同一份响应式状态。
// - 本地音乐通过 native 专用 HTTPS 虚拟主机 `music-assets.invalid/` 加载，不直接使用 file://。
import { ref, computed } from 'vue';
import { dialog, fs, music as musicApi, type MusicState } from './api';
import { isNativeRuntime } from './ipc';
import { getSharedPowerLifecycle, isUiPowerReady, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope } from './powerLifecycleState';

const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac']);
const MUSIC_HOST = 'https://music-assets.invalid/';

export type MusicMode = 'sequential' | 'random';

// 跨路由复用，首次播放前不创建媒体元素。
let audio: HTMLAudioElement | undefined;

// ── 音量（0–1）：模块级单例，持久化到 native 配置（music_player.json），切换路由/页面不丢；部署清 EBWebView 缓存也不丢 ──
export const volume = ref<number>(0.8);
export const muted = ref<boolean>(false);

export const folder = ref<string>('');
export const baseUrl = ref<string>('');
export const tracks = ref<string[]>([]);
export const index = ref<number>(-1);
export const playing = ref<boolean>(false);
export const mode = ref<MusicMode>('sequential');
export const modeSaving = ref(false);
export const error = ref<string | null>(null);
export const currentName = computed(() =>
  index.value >= 0 && index.value < tracks.value.length ? tracks.value[index.value] : ''
);
export const hasFolder = computed(() => folder.value !== '' && baseUrl.value !== '');

let brokenStreak = 0;
let initialized = false;
let initialization: {
  controller: AbortController;
  scope: string;
  publicationCurrent: () => boolean;
  done: Promise<void>;
  recheck: boolean;
} | null = null;
let stopInitializationPower: (() => void) | undefined;
let lastInitializationScope: string | undefined;
let lastInitializationPublication: number | undefined;
let initializationRecheckUsed = false;
let choosingFolder: AbortController | undefined;
let folderRevision = 0;
type Playback = { scope: string; url: string; element: HTMLAudioElement };
let playback: Playback | null = null;
let playbackSubscription: { stop?: () => void } | null = null;
type MusicAccepted = () => void;

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function sortNames(names: string[]): string[] {
  if (names.length < 2) return names.slice();
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return names.slice().sort(collator.compare);
}

function currentUrl(): string {
  if (index.value < 0 || index.value >= tracks.value.length) return '';
  return baseUrl.value + encodeURIComponent(tracks.value[index.value]);
}

function playbackAudio(): HTMLAudioElement {
  if (audio) return audio;
  const element = new Audio();
  element.preload = 'metadata';
  element.volume = volume.value;
  element.muted = muted.value;
  const reflect = () => { playing.value = !!observedPlayback(element) && !element.paused; };
  element.addEventListener('play', reflect);
  element.addEventListener('pause', reflect);
  element.addEventListener('ended', () => {
    const owner = observedPlayback(element);
    if (!owner || !element.ended) return;
    brokenStreak = 0;
    stepTrack(1, undefined, owner.scope);
  });
  element.addEventListener('error', () => {
    const owner = observedPlayback(element);
    if (owner && element.error) skipBroken(owner.scope);
  });
  audio = element;
  return element;
}

// Audio is presentation, not a hardware write. Keep the observer only while
// an actual play attempt owns the element (including an in-flight play()).
function musicPlaybackScope(power = getSharedPowerLifecycle()): string | undefined {
  if (!power && !isNativeRuntime) return 'browser';
  if (!power || !isUiPowerReady(power)) return undefined;
  return `${power.generation}:${power.suspendSerial ?? 0}:${power.observedNotificationSequence ?? 0}:${power.admissionRevision ?? 0}`;
}
function releasePlayback(): void {
  const subscription = playbackSubscription;
  playback = null;
  playbackSubscription = null;
  subscription?.stop?.();
}
function watchPlaybackPower(): void {
  if (playbackSubscription || !isNativeRuntime) return;
  const subscription: NonNullable<typeof playbackSubscription> = {};
  playbackSubscription = subscription;
  const stop = onSharedPowerLifecycle(() => {
    if (playbackSubscription === subscription && playback && musicPlaybackScope() !== playback.scope) pause();
  }, { observeSuspendSerial: true, observeNotificationSequence: true });
  if (playbackSubscription === subscription) subscription.stop = stop;
  else stop();
}
function observedPlayback(element: HTMLAudioElement): Playback | null {
  const owner = playback;
  if (owner?.element === element && musicPlaybackScope() === owner.scope) {
    return owner.url === currentUrl() && owner.url === element.src ? owner : null;
  }
  if (owner?.element === element) pause();
  else if (!owner && !element.paused) element.pause();
  return null;
}

const musicPowerKey = (power = getSharedPowerLifecycle()) =>
  !power && !isNativeRuntime ? 'browser' : power?.scopeReadbackPending ? undefined : sharedPowerOperationKey(power);

export function captureMusicWritePower() {
  const state = getSharedPowerLifecycle(), key = musicPowerKey(state), powerScope = sharedPowerWriteScope(state);
  const powerPublicationRevision = state?.publicationRevision;
  if (!key || !powerScope || state?.known !== true || typeof powerPublicationRevision !== 'number' ||
      !Number.isSafeInteger(powerPublicationRevision) || powerPublicationRevision < 0) return null;
  return { wire: { powerScope, powerPublicationRevision }, current: () => {
    const live = getSharedPowerLifecycle();
    return live?.known === true && musicPowerKey(live) === key && live.publicationRevision === powerPublicationRevision;
  } };
}
export type MusicWritePermit = NonNullable<ReturnType<typeof captureMusicWritePower>>;

type MusicSetting = 'mode' | 'volume';
const musicSettingEpoch = { mode: 0, volume: 0 };
const musicSettingReadback: Partial<Record<MusicSetting, () => void>> = {};
let volumePresentation = 0;

function beginMusicSetting(field: MusicSetting) {
  const epoch = ++musicSettingEpoch[field];
  musicSettingReadback[field]?.();
  return epoch;
}

function reconcileMusicSetting(field: MusicSetting, epoch: number) {
  if (musicSettingEpoch[field] !== epoch) return;
  musicSettingReadback[field]?.();
  let stopped = false;
  let unsubscribe: (() => void) | undefined;
  let reading: { power: MusicWritePermit; controller: AbortController } | undefined;
  const presentation = volumePresentation;
  const current = () => !stopped && musicSettingEpoch[field] === epoch &&
    (field !== 'volume' || presentation === volumePresentation);
  const stop = () => {
    stopped = true;
    if (musicSettingReadback[field] === stop) delete musicSettingReadback[field];
    unsubscribe?.();
    reading?.controller.abort();
  };
  const read = () => {
    if (!current()) { stop(); return; }
    if (reading?.power.current()) return;
    const retired = reading;
    const power = captureMusicWritePower();
    const request = power ? { power, controller: new AbortController() } : undefined;
    reading = request;
    retired?.controller.abort();
    if (!power || !request || reading !== request || !current() || !power.current()) return;
    // This is a fresh read of the saved value after the original write settled.
    void musicApi.get(power.wire, request.controller.signal).then(state => {
      if (reading !== request || !current() || !power.current()) return;
      if (field === 'mode') {
        if (state.mode === 'random' || state.mode === 'sequential') mode.value = state.mode;
      } else if (typeof state.volume === 'number' && state.volume >= 0 && state.volume <= 1) {
        setVolume(state.volume, false);
      }
    }).catch(() => {}).finally(() => {
      if (reading !== request) return;
      reading = undefined;
      if (!current() || power.current()) stop();
      else read();
    });
  };
  musicSettingReadback[field] = stop;
  unsubscribe = onSharedPowerLifecycle(read, {
    observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true,
  });
  if (stopped) unsubscribe();
  else read();
}

function startInitialization(scope: string): Promise<void> {
  const permit = captureMusicWritePower();
  if (isNativeRuntime && !permit) return Promise.resolve();
  const controller = new AbortController();
  const { signal } = controller;
  const revision = folderRevision;
  const publicationCurrent = permit?.current ?? (() => !isNativeRuntime);
  const owner = { controller, scope, publicationCurrent, done: Promise.resolve(), recheck: false };
  initialization = owner;
  if (lastInitializationScope !== scope) initializationRecheckUsed = false;
  lastInitializationScope = scope;
  lastInitializationPublication = permit?.wire.powerPublicationRevision;
  const current = () => initialization === owner && !signal.aborted && revision === folderRevision &&
    musicPowerKey() === scope && publicationCurrent();
  let retire!: () => void;
  const retired = new Promise<void>(resolve => { retire = () => resolve(); });
  signal.addEventListener('abort', retire, {once: true});
  const load = async () => {
    try {
      if (!current()) return;
      const st = await musicApi.get(permit?.wire, signal);
      if (!current()) return;
      const configured = st.enabled && st.folder && st.baseUrl;
      const names = configured
        ? await readMusicNames(st.folder, permit?.wire.powerScope, signal, permit?.wire.powerPublicationRevision)
        : null;
      if (!current()) return;
      if (names) {
        folder.value = st.folder;
        baseUrl.value = st.baseUrl;
        applyMusicNames(names);
      }
      // 恢复音量和播放顺序（与文件夹一样持久化在 native 配置）
      if (typeof st.volume === 'number' && st.volume >= 0 && st.volume <= 1) {
        volume.value = st.volume;
        if (audio) audio.volume = st.volume;
      }
      if (st.mode === 'random' || st.mode === 'sequential') mode.value = st.mode;
      initialized = true;
    } catch {
      /* 启动期读取失败不阻塞界面 */
    }
  };
  owner.done = Promise.race([retired, load()]).finally(() => {
    signal.removeEventListener('abort', retire);
    if (initialization !== owner) return;
    const retry = owner.recheck && current() && !initialized;
    initialization = null;
    if (initialized) {
      stopInitializationPower?.();
      stopInitializationPower = undefined;
    } else if (retry) {
      recheckInitialization(scope);
    }
  });
  return owner.done;
}

function recheckInitialization(scope: string | undefined): void {
  if (!scope || scope !== lastInitializationScope || initialized || initializationRecheckUsed) return;
  if (initialization) {
    if (initialization.scope === scope) initialization.recheck = true;
    return;
  }
  initializationRecheckUsed = true;
  void startInitialization(scope);
}

export function initMusic(): Promise<void> {
  if (initialized) return Promise.resolve();
  if (!stopInitializationPower && isNativeRuntime) {
    stopInitializationPower = onSharedPowerLifecycle(power => {
      const scope = musicPowerKey(power);
      if (initialization && (initialization.scope !== scope || !initialization.publicationCurrent())) {
        const retired = initialization;
        initialization = null;
        retired.controller.abort();
        // An abort listener can synchronously deliver a newer power receipt.
        const live = getSharedPowerLifecycle();
        if (musicPowerKey(live) !== scope || live?.publicationRevision !== power.publicationRevision) return;
      }
      if (!scope) lastInitializationScope = undefined;
      else if (!initialized && (scope !== lastInitializationScope || power.publicationRevision !== lastInitializationPublication)) {
        void startInitialization(scope);
      }
    }, {
      observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true,
      onReadyRecheck: power => recheckInitialization(musicPowerKey(power)),
    });
  }
  if (initialization) return initialization.done;
  const scope = musicPowerKey();
  return scope ? startInitialization(scope) : Promise.resolve();
}

export async function chooseFolder(onAccepted?: MusicAccepted): Promise<void> {
  const powerKey = musicPowerKey;
  const scope = powerKey();
  const permit = captureMusicWritePower();
  if (!scope || !permit) return;
  if (choosingFolder) return;
  const request = new AbortController();
  const { signal } = request;
  choosingFolder = request;
  const powerCurrent = permit.current;
  const current = () => choosingFolder === request && !signal.aborted && powerCurrent();
  const release = () => {
    if (choosingFolder === request) choosingFolder = undefined;
    request.abort();
  };
  const unsubscribe = onSharedPowerLifecycle(() => {
    if (!powerCurrent()) release();
  }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
  try {
    if (!current()) return;
    const picked = await dialog.openFolder(signal, permit.wire);
    if (!picked || !current()) return;
    if (initialization) {
      let cancel!: () => void;
      const cancelled = new Promise<void>(resolve => { cancel = () => resolve(); });
      signal.addEventListener('abort', cancel, { once: true });
      try { await Promise.race([initialization.done, cancelled]); }
      finally { signal.removeEventListener('abort', cancel); }
      if (!current()) return;
    }
    const previousFolder = folder.value;
    const st: MusicState = await musicApi.setFolder(picked, permit.wire, signal);
    if (!current()) return;
    if (!st.enabled || st.folder !== picked || st.baseUrl !== MUSIC_HOST) {
      error.value = '无法设置音乐目录';
      return;
    }
    ++folderRevision;
    pause();
    // Confirm the persisted choice before the initiating button is replaced or the page reloads.
    if (st.folder !== previousFolder) onAccepted?.();
    folder.value = st.folder;
    baseUrl.value = st.baseUrl;
    if (st.reloadRecommended) {
      window.location.reload();
      return;
    }
    await scanFolder(signal, permit);
  } catch (e) {
    if (current()) error.value = '无法设置音乐目录：' + (e as Error).message;
  } finally {
    unsubscribe();
    if (choosingFolder === request) choosingFolder = undefined;
  }
}

let folderScanRevision = 0;
async function readMusicNames(directory: string, powerScope: import('./powerLifecycleState').SharedPowerWriteScope | undefined,
  signal?: AbortSignal, powerPublicationRevision?: number): Promise<string[]> {
  const entries = await fs.readDir(directory, { timeoutMs: 5000, signal, powerScope, powerPublicationRevision });
  if (!Array.isArray(entries) || entries.some(entry => !entry || typeof entry.name !== 'string' || typeof entry.isFile !== 'boolean'))
    throw new Error('目录列表未确认');
  return entries.filter(entry => entry.isFile && AUDIO_EXT.has(extOf(entry.name))).map(entry => entry.name);
}

function applyMusicNames(names: string[]): void {
  tracks.value = sortNames(names);
  index.value = tracks.value.length > 0 ? 0 : -1;
  error.value = tracks.value.length === 0 ? '所选目录没有可播放的音乐文件' : null;
  stop();
}

export async function scanFolder(signal?: AbortSignal, permit = captureMusicWritePower()): Promise<boolean> {
  const directory = folder.value, url = baseUrl.value, selection = folderRevision;
  const scope = musicPowerKey();
  if (!directory || !scope || signal?.aborted || (permit ? !permit.current() : isNativeRuntime)) return false;
  const revision = ++folderScanRevision;
  const current = () => !signal?.aborted && (!permit || permit.current()) && musicPowerKey() === scope &&
    revision === folderScanRevision && selection === folderRevision && directory === folder.value && url === baseUrl.value;
  let names: string[];
  try {
    names = await readMusicNames(directory, permit?.wire.powerScope, signal, permit?.wire.powerPublicationRevision);
  } catch (e) {
    if (current()) error.value = '无法扫描音乐目录：' + (e as Error).message;
    return false;
  }
  if (!current()) return false;
  applyMusicNames(names);
  return true;
}

export function playCurrent(onAccepted?: MusicAccepted): void {
  const scope = musicPlaybackScope();
  if (scope) startPlayback(scope, onAccepted);
}
function startPlayback(scope: string, onAccepted?: MusicAccepted): void {
  if (musicPlaybackScope() !== scope) return;
  const url = currentUrl();
  if (!url) {
    error.value = '没有可播放的曲目';
    return;
  }
  const element = playbackAudio();
  const owner: Playback = { scope, url, element };
  playback = owner;
  try { watchPlaybackPower(); }
  catch { if (playback === owner) pause(); return; }
  if (playback !== owner) return;
  if (musicPlaybackScope() !== scope) { pause(); return; }
  if (element.src !== url) element.src = url;
  if (observedPlayback(element) !== owner) return;
  void element.play().then(() => {
    if (observedPlayback(element) !== owner || element.paused || element.ended || element.error) return;
    brokenStreak = 0;
    onAccepted?.();
  }, () => {
    if (observedPlayback(element) === owner) playing.value = false;
  });
}

export function togglePlay(onAccepted?: MusicAccepted): void {
  if (!hasFolder.value) {
    void chooseFolder();
    return;
  }
  if (playing.value) {
    const owned = audio && observedPlayback(audio);
    const wasPlaying = audio?.paused === false;
    pause();
    if (owned && wasPlaying && audio?.paused) onAccepted?.();
    return;
  }
  const scope = musicPlaybackScope();
  if (!scope) return;
  // 尚未加载音源（初次开始、停止或重新扫描后）按播放模式选曲；暂停继续不换歌。
  if (mode.value === 'random' && tracks.value.length > 0 && !audio?.getAttribute('src')) {
    index.value = Math.floor(Math.random() * tracks.value.length);
  } else if (index.value < 0 && tracks.value.length > 0) {
    index.value = 0;
  }
  startPlayback(scope, onAccepted);
}

export function pause(): void {
  releasePlayback();
  audio?.pause();
  playing.value = audio?.paused === false;
}

export function stop(): void {
  releasePlayback();
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  playing.value = false;
}

export function playNext(onAccepted?: MusicAccepted): void {
  const scope = musicPlaybackScope();
  if (!scope) return;
  brokenStreak = 0;
  stepTrack(1, onAccepted, scope);
}

export function playPrev(onAccepted?: MusicAccepted): void {
  const scope = musicPlaybackScope();
  if (!scope) return;
  brokenStreak = 0;
  stepTrack(-1, onAccepted, scope);
}

function stepTrack(direction: 1 | -1, onAccepted: MusicAccepted | undefined, scope: string) {
  if (musicPlaybackScope() !== scope) return;
  const count = tracks.value.length, previous = index.value;
  if (!count) return;
  if (mode.value === 'random') {
    if (count === 1) {
      startPlayback(scope);
      return;
    }
    const hasCurrent = previous >= 0 && previous < count;
    const n = Math.floor(Math.random() * (hasCurrent ? count - 1 : count));
    index.value = hasCurrent && n >= previous ? n + 1 : n;
  } else {
    index.value = (previous + direction + count) % count;
  }
  startPlayback(scope, index.value !== previous ? onAccepted : undefined);
}

export async function setMode(m: MusicMode): Promise<boolean> {
  if (modeSaving.value) return false;
  const power = captureMusicWritePower();
  if (!power) return false;
  modeSaving.value = true;
  let epoch: number | undefined;
  try {
    // An older startup read must finish before a new write is accepted.
    if (initialization) await initialization.done;
    if (!power.current()) return false;
    if (mode.value === m) return false;
    epoch = beginMusicSetting('mode');
    const reply = await musicApi.setMode(m, power.wire);
    if (!power.current()) return false;
    if (reply?.mode !== m) throw new Error('Music mode receipt mismatch');
    mode.value = m;
    if (error.value === '播放顺序保存失败') error.value = null;
    return true;
  } catch {
    if (power.current()) error.value = '播放顺序保存失败';
    return false;
  } finally {
    modeSaving.value = false;
    if (epoch !== undefined && !power.current()) reconcileMusicSetting('mode', epoch);
  }
}

function skipBroken(scope: string): void {
  if (tracks.value.length === 0) {
    stop();
    return;
  }
  brokenStreak++;
  if (brokenStreak >= tracks.value.length) {
    stop();
    error.value = '所有曲目都无法播放';
    return;
  }
  stepTrack(1, undefined, scope);
}

// ── 音量控制 ──
// setVolume：实时调音量（拖动 input 事件高频调用，不写盘）。
export function setVolume(v: number, unmute = true): void {
  ++volumePresentation;
  const c = Math.max(0, Math.min(1, v));
  volume.value = c;
  if (audio) audio.volume = c;
  // 调大音量时若处于静音态，自动解除（避免“拉了音量却没声”的困惑）。
  if (unmute && c > 0 && muted.value) {
    if (audio) audio.muted = false;
    muted.value = false;
  }
}

// persistVolume：拖动结束（change 事件）落盘到 native 配置，避免高频同步写盘。
export async function persistVolume(requested: number, power: MusicWritePermit): Promise<boolean> {
  if (!power.current()) return false;
  const epoch = beginMusicSetting('volume');
  try {
    const reply = await musicApi.setVolume(requested, power.wire);
    if (!power.current() || epoch !== musicSettingEpoch.volume) return false;
    if (reply?.volume !== requested) throw new Error('音量保存回执不匹配');
    return true;
  } catch (failure) {
    if (power.current() && epoch === musicSettingEpoch.volume) error.value = `音量保存失败：${(failure as Error).message}`;
    return false;
  } finally {
    if (!power.current()) reconcileMusicSetting('volume', epoch);
  }
}

// toggleMute：静音/恢复（与音量值相互独立；恢复时不改音量值）。
export function toggleMute(): void {
  muted.value = !muted.value;
  if (audio) audio.muted = muted.value;
}
