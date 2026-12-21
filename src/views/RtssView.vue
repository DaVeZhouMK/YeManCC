<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, onActivated, onDeactivated, nextTick, inject, watch, type Ref } from 'vue';
import Slider from '@/components/Slider.vue';
import Toggle from '@/components/Toggle.vue';
import SteamMonitorSettings from '@/components/SteamMonitorSettings.vue';
import InlineIcon from '@/components/InlineIcon.vue';
import SegButton from '@/components/SegButton.vue';
import { captureKeyFeedbackAction, captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { gamepadTargetInCurrentLayer } from '@/gamepad/controlScope';
import { focusGamepadElement } from '@/gamepad/focus';
import {
  rtssRunning,
  setRtssLimit,
  toggleRtss,
  captureRtssOverlayPower,
  readRtssMonitorState,
  setOverlayLayout,
  readRtssZoom,
  setRtssZoom,
  RTSS_ZOOM_MIN,
  RTSS_ZOOM_MAX,
  saveFps,
  taskExists,
  toggleTask,
  BOOT_RTSS_TASK,
  toggleBootRtss,
  readBootRtssState,
  BOOT_MIRROR_CHANGED_EVENT,
} from '@/bridge/yeman';
import { detectGame, getCurrentGame, isGameStatusCurrent, subscribeGameStatus, subscribeGameTargetReadiness, type DetectedGame } from '@/bridge/gamedetect';
import { getUiVisibilityState, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';

const rtssOn = ref(false);
const monOn = ref(false);
const tasks = reactive({ bootRtss: false });
type TaskKey = keyof typeof tasks;
const overlay = ref<'W' | 'L' | 'J'>('W');
let overlayRevision = 0;
let refreshRevision = 0;
let backendRevision = 0;
let bootTaskRevision = 0;
let bootTaskWriting = false;
let zoomRevision = 0;
let zoomSaving = false;
const busy = ref(false);
const errMsg = ref('');
const confirmingReset = ref(false);
const resetPanel = ref<HTMLElement | null>(null);
const resetCancel = ref<HTMLElement | null>(null);
const gameWaitCancel = ref<HTMLElement | null>(null);
const resetFeedback = createPopupKeyFeedback();
const monitorHint = ref('');
const zoomPct = ref(100); // OSD 缩放百分比（= ZoomRatio × 20），默认 100%
const zoomHint = ref('');

// RTSS effects consume the unique game owner's current no-game result.
// The original 2s wait belongs only to this explicit request.
type PendingRtssAction = 'stopRtss' | 'reset';
interface PendingRtssRequest {
  action: PendingRtssAction;
  epoch: number;
  noGameRevision: number | null;
  effectsStarted: boolean;
  power: ReturnType<typeof captureRtssOverlayPower>;
  accepted?: () => void;
  reset?: { opener: HTMLElement; openOrigin: KeyFeedbackScope | null; approval?: { origin: KeyFeedbackScope | null } };
}
const gameRunningWarn = ref<{ game: DetectedGame; pending: PendingRtssAction } | null>(null);
let gameWatchTimer: number | null = null;
let gameWatchRead: PendingRtssRequest | null = null;
let stopUiVisibility: (() => void) | null = null;
let rtssPageActive = false;
let rtssPageDisposed = false;
let rtssRequestEpoch = 0;
let rtssGameRevision = 0;
let pendingRtssRequest: PendingRtssRequest | null = null;
let stopRtssObservations: Array<() => void> = [];

function rtssPageCurrent(epoch: number): boolean {
  return !rtssPageDisposed && rtssPageActive && epoch === rtssRequestEpoch &&
    getUiVisibilityState().visible;
}
function rtssRequestCurrent(request: PendingRtssRequest): boolean {
  if (pendingRtssRequest !== request || !rtssPageCurrent(request.epoch)) return false;
  try { request.power.check(); return true; } catch { return false; }
}
function rtssNoGameCurrent(request: PendingRtssRequest): boolean {
  return rtssRequestCurrent(request) && request.noGameRevision !== null &&
    request.noGameRevision === rtssGameRevision && isGameStatusCurrent() &&
    getCurrentGame() === null;
}
function requireRtssNoGame(request: PendingRtssRequest): void {
  if (!rtssNoGameCurrent(request)) throw Error('RTSS_NO_GAME_REQUEST_EXPIRED');
}
function stopGameWatch() {
  if (gameWatchTimer !== null) {
    window.clearInterval(gameWatchTimer);
    gameWatchTimer = null;
  }
}
function finishRtssRequest(request: PendingRtssRequest): void {
  if (pendingRtssRequest !== request) return;
  pendingRtssRequest = null;
  resetFeedback.close(false);
  gameRunningWarn.value = null;
  confirmingReset.value = false;
  stopGameWatch();
  for (const stop of stopRtssObservations) stop();
  stopRtssObservations = [];
}
function cancelGameWatch(): void {
  ++rtssRequestEpoch;
  const request = pendingRtssRequest;
  if (request) finishRtssRequest(request);
  else {
    gameRunningWarn.value = null;
    confirmingReset.value = false;
    stopGameWatch();
  }
}
function dismissRtssRequest(origin: KeyFeedbackScope | null, target?: HTMLElement): void {
  const request = pendingRtssRequest;
  if (!request || !rtssRequestCurrent(request) || busy.value || (!confirmingReset.value && !gameRunningWarn.value)) return;
  if (confirmingReset.value) resetFeedback.close(true, origin);
  else if (target && origin) sendKeyFeedback('DefaultOk', target, origin);
  cancelGameWatch();
  const opener = request.reset?.opener;
  if (opener) void nextTick(() => focusGamepadElement(opener));
}
function onRtssBack(event: Event): void {
  const panel = resetPanel.value;
  if (event.defaultPrevented || (!confirmingReset.value && document.activeElement !== gameWaitCancel.value)) return;
  const layers = [...document.querySelectorAll<HTMLElement>('[data-gp-modal]')].filter(layer =>
    layer.getClientRects().length && getComputedStyle(layer).visibility === 'visible');
  if (confirmingReset.value ? !panel || layers[layers.length - 1] !== panel : layers.length > 0) return;
  event.preventDefault();
  dismissRtssRequest(captureKeyFeedbackGamepadPower(), gameWaitCancel.value ?? undefined);
}
function beginRtssRequest(action: PendingRtssAction, accepted?: () => void): PendingRtssRequest | null {
  cancelGameWatch();
  let power: ReturnType<typeof captureRtssOverlayPower>;
  try { power = captureRtssOverlayPower(); }
  catch { errMsg.value = '电源状态未就绪，未执行 RTSS 关闭或复位。'; return null; }
  const request: PendingRtssRequest = {
    action, epoch: rtssRequestEpoch, noGameRevision: null, effectsStarted: false, accepted, power,
  };
  pendingRtssRequest = request;
  // Invalidation counters only: no independent facts, selector or timer.
  stopRtssObservations = [
    subscribeGameStatus(() => { ++rtssGameRevision; }),
    subscribeGameTargetReadiness(() => { ++rtssGameRevision; }),
  ];
  const retirePower = () => {
    if (pendingRtssRequest !== request) return;
    try { request.power.check(); } catch {
      errMsg.value = request.effectsStarted
        ? '电源状态已变化，RTSS 操作结果未确认。'
        : '电源状态已变化，已取消等待中的 RTSS 操作。';
      cancelGameWatch();
    }
  };
  const stopPower = onSharedPowerLifecycle(retirePower, {
    observeNotificationSequence: true, observeSuspendSerial: true, onReadyRecheck: retirePower,
  });
  if (pendingRtssRequest !== request) { stopPower(); return null; }
  stopRtssObservations.push(stopPower);
  return request;
}
async function guardGameRunning(request: PendingRtssRequest): Promise<boolean> {
  if (!rtssRequestCurrent(request)) return true;
  request.noGameRevision = null;
  try {
    const game = await detectGame(true);
    if (!rtssRequestCurrent(request)) return true;
    if (!isGameStatusCurrent()) throw Error('GAME_TARGET_OBSERVATION_UNAVAILABLE');
    if (game) {
      const enteringWait = !gameRunningWarn.value;
      resetFeedback.close(false);
      confirmingReset.value = false;
      gameRunningWarn.value = { game, pending: request.action };
      if (enteringWait && request.reset) void nextTick(() => {
        if (rtssRequestCurrent(request) && gameRunningWarn.value) focusGamepadElement(gameWaitCancel.value);
      });
      startGameWatch(request);
      return true;
    }
    if (getCurrentGame() !== null) throw Error('GAME_TARGET_SELECTION_CHANGED');
    request.noGameRevision = rtssGameRevision;
    gameRunningWarn.value = null;
    stopGameWatch();
    return false;
  } catch {
    if (rtssRequestCurrent(request)) {
      errMsg.value = '游戏状态待确认，未执行 RTSS 关闭或复位。';
      // Waiting may reuse its original timer; initial unknown starts no retry.
      if (!gameRunningWarn.value) finishRtssRequest(request);
    }
    return true;
  }
}
function startGameWatch(request: PendingRtssRequest): void {
  if (gameWatchTimer !== null || !rtssRequestCurrent(request)) return;
  gameWatchTimer = window.setInterval(async () => {
    if (!rtssRequestCurrent(request) || busy.value || gameWatchRead) return;
    gameWatchRead = request;
    try {
      if (request.action === 'stopRtss') await doToggleRtssOff(request);
      else if (request.reset?.approval) await doReset(request);
      else await prepareReset(request);
    } finally {
      if (gameWatchRead === request) gameWatchRead = null;
    }
  }, 2000);
}
// DC 电池模式锁帧任务已移除（锁帧节能完全交给自动浮动优化），保留 FPS 上限档位常量不再需要 dcOpts

async function refresh() {
  const powerKey = rtssPagePowerKey();
  if (!powerKey) return;
  if (!rtssPageActive || rtssPageDisposed || !getUiVisibilityState().visible || busy.value) return;
  const request = ++refreshRevision;
  const revision = overlayRevision;
  const backendReadRevision = backendRevision;
  const bootReadRevision = bootTaskWriting ? null : ++bootTaskRevision;
  const zoomReadRevision = zoomSaving ? null : zoomRevision;
  errMsg.value = '';
  // 并行异步加载所有数据（不串行等待，不阻塞渲染）
  const [rtssRes, monitorRes, bootTaskRes, zoomRes] = await Promise.allSettled([
    rtssRunning(),
    readRtssMonitorState(),
    readBootRtssState(), readRtssZoom(),
  ]);
  if (request !== refreshRevision || rtssPagePowerKey() !== powerKey) return;
  if (!busy.value && backendReadRevision === backendRevision && rtssRes.status === 'fulfilled') rtssOn.value = rtssRes.value;
  if (!busy.value && revision === overlayRevision) {
    if (monitorRes.status === 'rejected') {
      errMsg.value = '监控状态待确认：无法读取 RTSS 布局。';
    } else {
      const {layout, visible} = monitorRes.value;
      if (visible === null) errMsg.value = '监控状态待确认：无法确认 RTSS 显示开关。';
      else monOn.value = visible;
      if (layout === 'YeManOBS-L-1.ovl') overlay.value = 'L';
      else if (layout === 'YeManOBS-JJ-1.ovl') overlay.value = 'J';
      else if (layout === 'YeManOBS-W-1.ovl') overlay.value = 'W';
      // Empty.ovl must not discard the last visible choice in this page.
    }
  }
  if (bootReadRevision === bootTaskRevision && bootTaskRes.status === 'fulfilled') tasks.bootRtss = bootTaskRes.value;
  if (zoomReadRevision === zoomRevision && zoomRes.status === 'fulfilled') zoomPct.value = zoomRes.value * 20;
}

function rtssPagePowerKey() {
  const power = getSharedPowerLifecycle();
  if (power?.known !== true || power.scopeReadbackPending) return;
  const scope = sharedPowerOperationKey(power);
  return scope === undefined ? undefined : JSON.stringify([scope, power.publicationRevision]);
}

async function toggleRtssOn(enable: boolean, accepted: () => void) {
  if (busy.value || !rtssPageCurrent(rtssRequestEpoch)) return;
  errMsg.value = '';
  if (!enable) {
    const request = beginRtssRequest('stopRtss', accepted);
    if (request) await doToggleRtssOff(request);
  } else {
    cancelGameWatch();
    const request = captureRtssPageOperation();
    if (!request) return;
    busy.value = true;
    try {
      await toggleRtss(true, async () => request.current(), false, request.power);
      if (request.current()) {
        ++backendRevision;
        rtssOn.value = true;
        accepted();
      }
    } catch (e) {
      if (request.current()) errMsg.value = 'RTSS 启动失败：' + (e as Error).message;
    } finally {
      busy.value = false;
    }
  }
}
async function doToggleRtssOff(request: PendingRtssRequest) {
  if (busy.value || !rtssRequestCurrent(request) || request.effectsStarted) return;
  busy.value = true;
  try {
    if (await guardGameRunning(request)) return;
    requireRtssNoGame(request);
    request.effectsStarted = true; // Never replay an uncertain dispatched effect.
    await toggleRtss(false, async () => rtssNoGameCurrent(request), true, request.power);
    requireRtssNoGame(request);
    ++backendRevision;
    rtssOn.value = false;
    request.accepted?.();
  } catch (e) {
    if (rtssRequestCurrent(request)) errMsg.value = 'RTSS 关闭失败：' + (e as Error).message;
  } finally {
    if (request.effectsStarted) finishRtssRequest(request);
    busy.value = false;
  }
}
function captureRtssPageOperation() {
  const epoch = rtssRequestEpoch;
  if (!rtssPageCurrent(epoch)) return null;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return null;
  const current = () => rtssPageCurrent(epoch) && permit.current();
  try {
    return { current, power: captureRtssOverlayPower(undefined, permit) };
  } catch {
    return null;
  }
}

async function onOverlay(v: 'W' | 'L' | 'J', event: MouseEvent) {
  if (busy.value || confirmingReset.value || (v === overlay.value && monOn.value)) return;
  const request = captureRtssPageOperation();
  if (!request) return;
  const accepted = captureKeyFeedbackAction(event);
  ++overlayRevision;
  errMsg.value = '';
  busy.value = true;
  try {
    const result = await setOverlayLayout(v, undefined, async () => request.current(), request.power);
    if (!request.current()) return;
    overlay.value = v;
    monOn.value = true; // Choosing a visible template also enables monitoring.
    accepted?.();
    monitorHint.value = result.mode === 'live' ? '监控样式已完整切换，无需重启' : '监控样式已保存，将在 RTSS 启动后生效';
    setTimeout(() => (monitorHint.value = ''), 6000);
  } catch (e) {
    if (request.current()) errMsg.value = '布局切换失败：' + (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function toggleMonitor(enable: boolean, accepted: () => void) {
  if (busy.value || confirmingReset.value) return;
  const request = captureRtssPageOperation();
  if (!request) return;
  ++overlayRevision;
  errMsg.value = '';
  busy.value = true;
  try {
    const result = await setOverlayLayout(enable ? overlay.value : 'off', undefined, async () => request.current(), request.power);
    if (!request.current()) return;
    monOn.value = enable;
    accepted();
    monitorHint.value = result.mode === 'live'
      ? (enable ? '监控数据已实时开启，无需重启' : '监控数据已实时关闭，无需重启')
      : '监控状态已保存，将在 RTSS 启动后生效';
    setTimeout(() => (monitorHint.value = ''), 6000);
  } catch (e) {
    if (request.current()) errMsg.value = '监控切换失败：' + (e as Error).message;
  } finally {
    busy.value = false;
  }
}

// RTSS OSD 缩放：拖动结束（commit）后才下发，与程序内其它滑块一致（拖动中不写，延迟生效）。
// OSD 缩放无需像电源方案那样等 2 秒激活——写入 + 重载后 RTSS 实时读取，游戏内监控即时缩放。
let zoomTimer: number | null = null;
let zoomRequest: AbortController | null = null;
function cancelZoomRequest() {
  if (zoomTimer !== null) window.clearTimeout(zoomTimer);
  zoomTimer = null;
  zoomRequest?.abort();
  zoomRequest = null;
  zoomSaving = false;
  zoomHint.value = '';
}
function onZoomCommit(z: number) {
  cancelZoomRequest();
  ++zoomRevision;
  zoomPct.value = z;
  const ratio = Math.round(z / 20); // 百分比 → ZoomRatio 整数
  const request = new AbortController();
  let power: ReturnType<typeof captureRtssOverlayPower>;
  try { power = captureRtssOverlayPower(request.signal); }
  catch { errMsg.value = '电源状态未就绪，未保存 OSD 缩放。'; return; }
  zoomRequest = request;
  zoomSaving = true;
  const checkPower = () => {
    if (zoomRequest !== request) return false;
    try { power.check(); return true; }
    catch { errMsg.value = '电源状态已变化，OSD 缩放未确认。'; return false; }
  };
  zoomTimer = window.setTimeout(() => {
    zoomTimer = null;
    if (!checkPower()) {
      if (zoomRequest === request) zoomSaving = false;
      return;
    }
    errMsg.value = '';
    setRtssZoom(ratio, power)
      .then(({mode}) => {
        if (!checkPower()) return;
        zoomHint.value = mode === 'live' ? 'OSD 缩放已实时应用' : 'OSD 缩放已保存，将在 RTSS 启动后生效';
        setTimeout(() => { if (zoomRequest === request) zoomHint.value = ''; }, 4000);
      })
      .catch((e) => {
        if (!checkPower()) return;
        errMsg.value = 'OSD 缩放设置失败：' + (e as Error).message;
      })
      .finally(() => { if (zoomRequest === request) zoomSaving = false; });
  }, 500);
}

async function toggleTaskSafe(name: string, on: boolean, key: TaskKey) {
  errMsg.value = '';
  busy.value = true;
  if (key === 'bootRtss') {
    ++bootTaskRevision;
    bootTaskWriting = true;
  }
  try {
    tasks[key] = name === BOOT_RTSS_TASK ? await toggleBootRtss(on) : await toggleTask(name, on);
  } catch (e) {
    tasks[key] = !on; // 回滚
    errMsg.value = '任务计划操作失败：' + (e as Error).message + '（需管理员权限）';
  } finally {
    if (key === 'bootRtss') bootTaskWriting = false;
    busy.value = false;
  }
}

function resetAll(event: MouseEvent) {
  if (busy.value || confirmingReset.value || gameRunningWarn.value || !rtssPageCurrent(rtssRequestEpoch)) return;
  const request = beginRtssRequest('reset');
  if (!request) return;
  request.reset = { opener: event.currentTarget as HTMLElement, openOrigin: captureKeyFeedbackPopupActivation(event) };
  void prepareReset(request);
}
async function prepareReset(request: PendingRtssRequest) {
  if (busy.value || !request.reset || request.reset.approval || !rtssRequestCurrent(request)) return;
  errMsg.value = '';
  busy.value = true;
  try {
    if (await guardGameRunning(request)) return;
    if (!rtssRequestCurrent(request)) return;
    confirmingReset.value = true;
    void nextTick(() => {
      if (!rtssRequestCurrent(request) || !confirmingReset.value) return;
      resetFeedback.show(resetPanel.value, request.reset!.openOrigin);
      focusGamepadElement(resetCancel.value);
    });
  } finally {
    busy.value = false;
  }
}
function confirmReset(event: MouseEvent): void {
  const request = pendingRtssRequest;
  if (!confirmingReset.value || busy.value || !request?.reset || request.reset.approval || !rtssRequestCurrent(request)) return;
  request.reset.approval = { origin: captureKeyFeedbackPopupActivation(event) };
  void doReset(request);
}
async function doReset(request: PendingRtssRequest) {
  const reset = request.reset;
  if (busy.value || !reset?.approval || request.action !== 'reset' ||
      !rtssRequestCurrent(request) || request.effectsStarted) return;
  errMsg.value = '';
  busy.value = true;
  try {
    // A wait may resume effects only after this exact request was confirmed.
    if (await guardGameRunning(request)) return;
    requireRtssNoGame(request);
    request.effectsStarted = true;
    ++overlayRevision;
    const current = async () => rtssNoGameCurrent(request);
    await toggleRtss(false, current, true, request.power);
    requireRtssNoGame(request);
    ++backendRevision;
    rtssOn.value = false;
    if (!await setRtssLimit(0, () => rtssNoGameCurrent(request), undefined, request.power.powerScope, false,
      request.power.publicationRevision)) throw Error('未确认清除锁帧');
    requireRtssNoGame(request);
    await saveFps('ac', 0, request.power);
    requireRtssNoGame(request);
    await saveFps('dc', 0, request.power);
    requireRtssNoGame(request);
    // Original global reset only; dedicated records remain independent.
    if (await toggleBootRtss(false, request.power) !== false) throw Error('未确认关闭 RTSS 启动任务');
    requireRtssNoGame(request);
    ++bootTaskRevision;
    tasks.bootRtss = false;
    await setOverlayLayout('off', undefined, current, request.power);
    requireRtssNoGame(request);
    monOn.value = false;
    // A confirmed request can also resume after its own dialog closed to wait for a game.
    const target = confirmingReset.value ? resetCancel.value : reset.opener;
    if (reset.approval.origin && target && target.getClientRects().length &&
        getComputedStyle(target).visibility === 'visible' && gamepadTargetInCurrentLayer(target)) {
      sendKeyFeedback('DefaultOk', target, reset.approval.origin);
    }
  } catch (e) {
    if (rtssRequestCurrent(request)) errMsg.value = '复位失败：' + (e as Error).message;
  } finally {
    if (request.effectsStarted) {
      const restoreFocus = rtssRequestCurrent(request);
      finishRtssRequest(request);
      if (restoreFocus) void nextTick(() => {
        if (rtssPageCurrent(request.epoch) && gamepadTargetInCurrentLayer(reset.opener)) focusGamepadElement(reset.opener);
      });
    }
    busy.value = false;
  }
}
// ── 全局刷新监听（App 预加载 / 支持页刷新按钮）──
const globalRefreshKey = inject<Ref<number>>('globalRefreshKey');
if (globalRefreshKey) {
  // watch 已在顶部静态导入；动态 import('vue') 会造成异步微任务延迟注册，
  // 刷新事件可能在注册前触发而丢失（2026-08-05 修复）。
  watch(globalRefreshKey, () => refresh());
}

// KeepAlive activates on first mount too. Only use the next-tick fallback
// when no refresh has started and page work has not been retired.
onMounted(() => nextTick(() => {
  if (refreshRevision === 0) return refresh();
}));
async function onBootMirrorChanged() {
  const powerKey = rtssPagePowerKey();
  if (!powerKey) return;
  if (!rtssPageActive || rtssPageDisposed || !getUiVisibilityState().visible || bootTaskWriting) return;
  const revision = ++bootTaskRevision;
  try {
    const state = await readBootRtssState();
    if (revision === bootTaskRevision && rtssPagePowerKey() === powerKey) tasks.bootRtss = state;
  } catch {
  }
}
onMounted(() => window.addEventListener(BOOT_MIRROR_CHANGED_EVENT, onBootMirrorChanged));
onUnmounted(() => window.removeEventListener(BOOT_MIRROR_CHANGED_EVENT, onBootMirrorChanged));
onMounted(() => {
  rtssPageActive = true;
  window.addEventListener('ipc:gamepad-back', onRtssBack);
  stopUiVisibility = onUiVisibilityChange(({ visible }, source) => {
    if (!visible) retireRtssPageWork();
    // A show event can refresh presentation, but cannot revive a write.
    else if (source !== 'initial') refreshRtssOnReturn();
  });
  let previousPowerKey = rtssPagePowerKey();
  stopRtssReadPower = onSharedPowerLifecycle(() => {
    const powerKey = rtssPagePowerKey();
    if (powerKey === previousPowerKey) return;
    previousPowerKey = powerKey;
    ++refreshRevision;
    ++bootTaskRevision;
    refreshPendingOnIdle = false;
    if (powerKey) refreshRtssOnReturn();
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
});
onActivated(() => {
  rtssPageActive = true;
  refreshRtssOnReturn();
});
let stopRtssReadPower: (() => void) | null = null;
let refreshPendingOnIdle = false;
function refreshRtssOnReturn() {
  if (!rtssPageActive || rtssPageDisposed || !getUiVisibilityState().visible) return;
  refreshPendingOnIdle = busy.value;
  if (!refreshPendingOnIdle) void refresh();
}
watch(busy, value => {
  if (!value && refreshPendingOnIdle) refreshRtssOnReturn();
});
function retireRtssPageWork() {
  refreshPendingOnIdle = false;
  ++refreshRevision;
  ++bootTaskRevision;
  cancelGameWatch();
  cancelZoomRequest();
}
function deactivateRtssPage() {
  rtssPageActive = false;
  retireRtssPageWork();
}
onDeactivated(deactivateRtssPage);
onUnmounted(() => {
  rtssPageDisposed = true;
  window.removeEventListener('ipc:gamepad-back', onRtssBack);
  deactivateRtssPage();
  stopUiVisibility?.();
  stopUiVisibility = null;
  stopRtssReadPower?.();
  stopRtssReadPower = null;
});
</script>

<template>
  <div class="page" data-gp-scope="monitor">
    <div v-if="errMsg" class="err-bar">{{ errMsg }}</div>
    <div v-if="monitorHint" class="info-bar">{{ monitorHint }}</div>
    <div v-if="zoomHint" class="info-bar">{{ zoomHint }}</div>
    <div v-if="gameRunningWarn" class="game-warn-bar">
      <div class="game-warn-text">
        <InlineIcon name="warning" />
        检测到游戏「<strong>{{ gameRunningWarn.game.name }}</strong>」正在运行（PID {{ gameRunningWarn.game.pid }}）。
        当前操作会导致游戏闪退（停止 RTSS / 复位）。请先关闭游戏，正在监控等待…
      </div>
      <button ref="gameWaitCancel" class="action-btn ghost" data-gp-row="-1" data-gp-col="0" :disabled="busy" data-key-feedback-own-cue @click="dismissRtssRequest(captureKeyFeedbackPopupActivation($event), $event.currentTarget as HTMLElement)">取消</button>
    </div>

    <section class="card" :inert="confirmingReset || undefined">
      <div class="monitor-template-head" data-gp-group="monitor-template">
        <h3 class="card-title"><InlineIcon name="monitor" /> 监控模板</h3>
        <div class="monitor-template-switches">
          <Toggle :model-value="rtssOn" label="RTSS" compact :disabled="busy" :gp-row="0" :gp-col="0" :commit="toggleRtssOn" />
          <Toggle :model-value="monOn" label="监控数据" compact :disabled="busy" :gp-row="0" :gp-col="1" :commit="toggleMonitor" />
        </div>
      </div>
      <Slider
        v-model="zoomPct"
        :min="RTSS_ZOOM_MIN * 20"
        :max="RTSS_ZOOM_MAX * 20"
        :step="20"
        gp-row="1"
        gp-col="0"
        label="监控大小"
        unit="%"
        color="accent"
        :disabled="busy"
        @commit="onZoomCommit"
      />
      <SegButton
        gp-row="2"
        :model-value="overlay"
        :disabled="busy"
        :options="[
          { value: 'W', label: '横版监控' },
          { value: 'L', label: '竖版监控' },
          { value: 'J', label: '极端简单' },
        ]"
        color="accent"
        full
        :commit="(v, event) => onOverlay(v as 'W' | 'L' | 'J', event)"
      />
    </section>

    <SteamMonitorSettings :gp-row-start="3" :inert="confirmingReset || undefined" />

    <section class="card">
      <div v-if="confirmingReset" ref="resetPanel" class="confirm-bar" role="alertdialog" aria-modal="true" aria-label="复位 RTSS 确认" data-gp-modal data-gp-page-lock @keydown.esc.prevent.stop="dismissRtssRequest(captureKeyFeedbackActivationPower($event))">
        <span class="confirm-text">确认复位 RTSS 全部设置？将关闭 RTSS、清除锁帧与所有相关任务、关闭监控显示。</span>
        <div class="confirm-actions">
          <button class="action-btn" data-gp-row="7" data-gp-col="0" :disabled="busy" data-key-feedback-own-cue @click="confirmReset">确认复位</button>
          <button ref="resetCancel" class="action-btn ghost" data-gp-row="7" data-gp-col="1" :disabled="busy" data-key-feedback-own-cue @click="dismissRtssRequest(captureKeyFeedbackPopupActivation($event))">取消</button>
        </div>
      </div>
      <button class="danger-btn" data-gp-row="7" data-gp-col="0" :disabled="busy || confirmingReset || !!gameRunningWarn" data-key-feedback-own-cue @click="resetAll">复位 RTSS 全部设置</button>
    </section>
  </div>
</template>

<style scoped>
.monitor-template-head { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:10px; }
.monitor-template-head .card-title { margin:0; flex-shrink:0; }
.monitor-template-switches { display:flex; align-items:center; justify-content:flex-end; gap:18px; }
@media(max-width:420px) { .monitor-template-switches { gap:10px; } }

.page {
  padding-bottom: 20px;
}
.states {
  display: flex;
  flex-direction: row;
  gap: 8px;
  background: transparent;
  padding: 0;
}
.states .state-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 12px 8px 10px;
  min-height: 74px;
  border: 1px solid #2a3342;
  transition: border-color 0.15s, box-shadow 0.15s;
  gap: 6px;
}
.states .state-card.clickable:hover {
  border-color: var(--accent);
  box-shadow: 0 0 10px rgba(46,166,255,.2);
}
.states :deep(.sc-body) {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  min-height: 40px;
  width: 100%;
}
.states :deep(.sc-title) {
  line-height: 18px;
  min-height: 18px;
  text-align: center;
}
.states :deep(.sc-text) {
  line-height: 20px;
  min-height: 20px;
  margin-top: 4px;
  text-align: center;
}
.clickable {
  cursor: pointer;
}
.err-bar {
  background: rgba(229, 72, 77, 0.12);
  border: 1px solid rgba(229, 72, 77, 0.4);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-bottom: 10px;
  line-height: 1.4;
}
.info-bar {
  background: rgba(46, 166, 255, 0.10);
  border: 1px solid rgba(46, 166, 255, 0.35);
  color: #8fd1ff;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-bottom: 10px;
  line-height: 1.4;
}
.lock-combo {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 120px;
  align-items: end;
  gap: 10px;
  margin-top: 8px;
}
.small {
  font-size: 11px;
  margin: 0 0 8px;
}
.hint-small {
  font-size: 10.5px;
  color: var(--text-dim, #8a97a8);
  line-height: 1.45;
  margin: 6px 2px 0;
}
.action-btn {
  flex: 1;
  width: 100%;
  margin: 0;
  border: none;
  border-radius: var(--radius-ctrl);
  padding: var(--btn-py) var(--btn-px);
  min-height: var(--btn-min-h);
  background: var(--accent);
  color: #06121d;
  font-weight: 700;
  font-size: var(--btn-font-size);
  cursor: pointer;
}
.action-btn.ghost {
  background: var(--bg-input);
  color: var(--text);
}
.action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.action-btn:focus-visible {
  box-shadow: var(--focus-ring);
}
.danger-btn {
  margin-top: 10px;
  width: 100%;
  background: rgba(229, 72, 77, 0.12);
  border: 1px solid rgba(229, 72, 77, 0.5);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  padding: var(--btn-py) var(--btn-px);
  min-height: var(--btn-min-h);
  cursor: pointer;
  font-size: var(--btn-font-size);
  font-weight: 600;
}
.conflict-bar {
  background: rgba(245, 185, 61, 0.12);
  border: 1px solid rgba(245, 185, 61, 0.4);
  color: #f5b93d;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-bottom: 10px;
  line-height: 1.45;
}
.game-warn-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  background: rgba(245, 185, 61, 0.12);
  border: 1px solid rgba(245, 185, 61, 0.45);
  color: #f5b93d;
  border-radius: var(--radius-ctrl);
  padding: 10px 12px;
  font-size: 12px;
  margin-bottom: 10px;
  line-height: 1.45;
}
.game-warn-text { flex: 1 1 auto; }
.game-warn-text strong { color: #fff; }
.card.conflict {
  opacity: 0.85;
}
.danger-btn:hover {
  background: var(--danger);
  color: #fff;
}
.danger-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.danger-btn:focus-visible {
  box-shadow: var(--focus-ring);
}
.confirm-bar {
  background: rgba(229, 72, 77, 0.12);
  border: 1px solid rgba(229, 72, 77, 0.4);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  padding: 12px 14px;
  margin-bottom: 10px;
  font-size: 13px;
  line-height: 1.55;
}
.confirm-text {
  display: block;
  margin-bottom: 10px;
}
.confirm-actions {
  display: flex;
  gap: 8px;
}
.confirm-actions .action-btn {
  width: auto;
  flex: 1;
  margin: 0;
  min-height: 36px;
  font-size: 13px;
  background: #e5484d;
  color: #fff;
}
.confirm-actions .action-btn.ghost {
  background: var(--bg-input);
  color: var(--text);
}
</style>
