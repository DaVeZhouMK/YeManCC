// music.ts — 共享音乐播放逻辑（单例 Audio，跨路由常驻）
//
// 设计要点：
// - 用模块级单例 `Audio` 承载播放，切换快捷应用页面不中断（KeepAlive 保活，且本模块不被销毁）。
// - 顶部 CD（TopMonitorBar）与快捷应用播放器（QuickAppView）共用同一份响应式状态。
// - 本地音乐通过 native 专用 HTTPS 虚拟主机 `music-assets.invalid/` 加载，不直接使用 file://。
import { ref, computed } from 'vue';
import { dialog, fs, music as musicApi, type MusicState } from './api';

const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac']);
const MUSIC_HOST = 'https://music-assets.invalid/';

export type MusicMode = 'sequential' | 'random';

// 单例音频元素：不放入任何组件模板，避免路由切换销毁。
const audio = new Audio();
audio.preload = 'metadata';

// ── 音量（0–1）：模块级单例，持久化到 native 配置（music_player.json），切换路由/页面不丢；部署清 EBWebView 缓存也不丢 ──
export const volume = ref<number>(0.8);
export const muted = ref<boolean>(false);
audio.volume = volume.value; // 应用初始音量（muted 默认 false）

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
let initialization: Promise<void> | null = null;
let choosingFolder = false;
let folderRevision = 0;
let playbackRevision = 0;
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

// ── 音频事件：以媒体自身状态为唯一真相 ──
audio.addEventListener('play', () => {
  playing.value = !audio.paused;
});
audio.addEventListener('pause', () => {
  playing.value = !audio.paused;
});
audio.addEventListener('ended', () => {
  playNext();
});
audio.addEventListener('error', () => {
  skipBroken();
});

export function initMusic(): Promise<void> {
  if (initialization) return initialization;
  if (initialized) return Promise.resolve();

  const revision = folderRevision;
  initialization = (async () => {
    try {
      const st = await musicApi.get();
      if (revision !== folderRevision) return;
      if (st.enabled && st.folder && st.baseUrl) {
        folder.value = st.folder;
        baseUrl.value = st.baseUrl;
        if (!await scanFolder() || revision !== folderRevision) return;
      }
      // 恢复音量和播放顺序（与文件夹一样持久化在 native 配置）
      if (typeof st.volume === 'number' && st.volume >= 0 && st.volume <= 1) {
        volume.value = st.volume;
        audio.volume = st.volume;
      }
      if (st.mode === 'random' || st.mode === 'sequential') mode.value = st.mode;
      initialized = true;
    } catch {
      /* 启动期读取失败不阻塞界面 */
    }
  })().finally(() => {
    initialization = null;
  });

  return initialization;
}

export async function chooseFolder(onAccepted?: MusicAccepted): Promise<void> {
  if (choosingFolder) return;
  choosingFolder = true;
  try {
    const picked = await dialog.openFolder();
    if (!picked) return;
    if (initialization) await initialization;
    const previousFolder = folder.value;
    const st: MusicState = await musicApi.setFolder(picked);
    if (!st.enabled || st.folder !== picked || st.baseUrl !== MUSIC_HOST) {
      error.value = '无法设置音乐目录';
      return;
    }
    ++folderRevision;
    ++playbackRevision;
    // Confirm the persisted choice before the initiating button is replaced or the page reloads.
    if (st.folder !== previousFolder) onAccepted?.();
    folder.value = st.folder;
    baseUrl.value = st.baseUrl;
    if (st.reloadRecommended) {
      window.location.reload();
      return;
    }
    await scanFolder();
  } catch (e) {
    error.value = '无法设置音乐目录：' + (e as Error).message;
  } finally {
    choosingFolder = false;
  }
}

let folderScanRevision = 0;
export async function scanFolder(): Promise<boolean> {
  const directory = folder.value, url = baseUrl.value, selection = folderRevision;
  if (!directory) return false;
  const revision = ++folderScanRevision;
  const current = () => revision === folderScanRevision && selection === folderRevision && directory === folder.value && url === baseUrl.value;
  let entries: Awaited<ReturnType<typeof fs.readDir>>;
  try {
    entries = await fs.readDir(directory);
    if (!Array.isArray(entries) || entries.some(entry => !entry || typeof entry.name !== 'string' || typeof entry.isFile !== 'boolean'))
      throw new Error('目录列表未确认');
  } catch (e) {
    if (current()) error.value = '无法扫描音乐目录：' + (e as Error).message;
    return false;
  }
  if (!current()) return false;
  const names = entries
    .filter((e: { isFile?: boolean; name?: string }) => e.isFile && AUDIO_EXT.has(extOf(e.name ?? '')))
    .map((e: { name?: string }) => e.name ?? '');
  tracks.value = sortNames(names);
  index.value = tracks.value.length > 0 ? 0 : -1;
  error.value = tracks.value.length === 0 ? '所选目录没有可播放的音乐文件' : null;
  stop();
  return true;
}

export function playCurrent(onAccepted?: MusicAccepted): void {
  const url = currentUrl();
  if (!url) {
    error.value = '没有可播放的曲目';
    return;
  }
  if (audio.src !== url) audio.src = url;
  const revision = ++playbackRevision;
  void audio.play().then(() => {
    if (revision !== playbackRevision || currentUrl() !== url || audio.paused || audio.ended || audio.error) return;
    brokenStreak = 0;
    onAccepted?.();
  }, () => {
    if (revision === playbackRevision) playing.value = false;
  });
}

export function togglePlay(onAccepted?: MusicAccepted): void {
  if (!hasFolder.value) {
    void chooseFolder();
    return;
  }
  if (playing.value) {
    const wasPlaying = !audio.paused;
    pause();
    if (wasPlaying && audio.paused) onAccepted?.();
    return;
  }
  // 尚未加载音源（初次开始、停止或重新扫描后）按播放模式选曲；暂停继续不换歌。
  if (mode.value === 'random' && tracks.value.length > 0 && !audio.getAttribute('src')) {
    index.value = Math.floor(Math.random() * tracks.value.length);
  } else if (index.value < 0 && tracks.value.length > 0) {
    index.value = 0;
  }
  playCurrent(onAccepted);
}

export function pause(): void {
  ++playbackRevision;
  audio.pause();
  playing.value = !audio.paused;
}

export function stop(): void {
  ++playbackRevision;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  playing.value = false;
}

export function playNext(onAccepted?: MusicAccepted): void {
  brokenStreak = 0;
  stepTrack(1, onAccepted);
}

export function playPrev(onAccepted?: MusicAccepted): void {
  brokenStreak = 0;
  stepTrack(-1, onAccepted);
}

function stepTrack(direction: 1 | -1, onAccepted?: MusicAccepted) {
  const count = tracks.value.length, previous = index.value;
  if (!count) return;
  if (mode.value === 'random') {
    if (count === 1) {
      playCurrent();
      return;
    }
    const hasCurrent = previous >= 0 && previous < count;
    const n = Math.floor(Math.random() * (hasCurrent ? count - 1 : count));
    index.value = hasCurrent && n >= previous ? n + 1 : n;
  } else {
    index.value = (previous + direction + count) % count;
  }
  playCurrent(index.value !== previous ? onAccepted : undefined);
}

export async function setMode(m: MusicMode): Promise<boolean> {
  if (modeSaving.value) return false;
  modeSaving.value = true;
  try {
    // An older startup read must finish before a new write is accepted.
    if (initialization) await initialization;
    if (mode.value === m) return false;
    const reply = await musicApi.setMode(m);
    if (reply?.mode !== m) throw new Error('Music mode receipt mismatch');
    mode.value = m;
    if (error.value === '播放顺序保存失败') error.value = null;
    return true;
  } catch {
    error.value = '播放顺序保存失败';
    return false;
  } finally {
    modeSaving.value = false;
  }
}

function skipBroken(): void {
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
  stepTrack(1);
}

// ── 音量控制 ──
// setVolume：实时调音量（拖动 input 事件高频调用，不写盘）。
export function setVolume(v: number, unmute = true): void {
  const c = Math.max(0, Math.min(1, v));
  volume.value = c;
  audio.volume = c;
  // 调大音量时若处于静音态，自动解除（避免“拉了音量却没声”的困惑）。
  if (unmute && c > 0 && audio.muted) {
    audio.muted = false;
    muted.value = false;
  }
}

// persistVolume：拖动结束（change 事件）落盘到 native 配置，避免高频同步写盘。
export async function persistVolume(): Promise<boolean> {
  const requested = volume.value;
  try {
    const reply = await musicApi.setVolume(requested);
    if (reply?.volume !== requested) throw new Error('音量保存回执不匹配');
    return true;
  } catch (failure) {
    error.value = `音量保存失败：${(failure as Error).message}`;
    return false;
  }
}

// toggleMute：静音/恢复（与音量值相互独立；恢复时不改音量值）。
export function toggleMute(): void {
  muted.value = !muted.value;
  audio.muted = muted.value;
}
