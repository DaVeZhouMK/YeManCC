<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import OverflowGameName from './OverflowGameName.vue';
import AppIcon from '@/components/AppIcon.vue';
import {
  getCurrentGame,
  refreshSummonedGameStatus,
  refreshGameStatusStrict,
  subscribeGameStatus,
  detectedGameName,
  type DetectedGame,
} from '@/bridge/gamedetect';
import { on as onIpc } from '@/bridge/ipc';
import { captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { topGamepadModal } from '@/gamepad/controlScope';
import { focusGamepadElement, setGamepadFocused, getGamepadViewportSafeArea } from '@/gamepad/focus';
import { getLockedGameTarget, isGameTargetSame, unlockGameTarget } from '@/bridge/gameQuickSession';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope } from '@/bridge/powerLifecycleState';

type SummonCandidate = {
  valid?: boolean;
  blocked?: boolean;
  name?: string;
  path?: string;
  pid?: number;
  summonGeneration?: number;
  processCreated?: string;
  powerScope?: unknown;
  isolationMode?: string;
  skipGameRegistration?: boolean;
};

type SummonRegistrationResult = SummonCandidate & {
  workingSet?: number;
  autoAdded?: boolean;
};

const game = ref<DetectedGame | null>(null);
const summonCandidate = ref<SummonCandidate | null>(null);
const gameIdentifying = ref(false);
import { windowApi } from '@/bridge/api';
import { createSimulationEditorWidth } from '@/bridge/simulationEditorWidth';
import { captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
const gameRuleMenu = ref<'quick' | null>(null);
import {pinGameLayout,releaseGameLayout,gameBaseWidth} from '@/bridge/gameMenuLayout';
const docked = ref(false);
watch(docked,()=>nextTick(()=>window.dispatchEvent(new Event('ymcc-game-layout'))));
const owner = 'game-menu-'+Date.now()+'-'+Math.random().toString(36).slice(2);
let requested = false;
const width = createSimulationEditorWidth(
  () => requested ? captureSharedPowerPublicationPermit() : null,
  async permit => {
    if(gameBaseWidth.value)return {ok:false};
    const scale=pinGameLayout(owner);
    if((scale-1)*gameBaseWidth.value<319.5){releaseGameLayout(owner);return {ok:false};}
    try{
      const r = await windowApi.controllerEditorWidth(owner,true,scale,permit);
      if(!r.ok){releaseGameLayout(owner);return r;}
      for(let i=0;i<8&&requested&&innerWidth-gameBaseWidth.value<320;i++)
        await new Promise(resolve=>setTimeout(resolve,20));
      docked.value = !!(requested && permit.current() && innerWidth-gameBaseWidth.value>=320);
      if(!docked.value){
        await windowApi.controllerEditorWidth(owner,false);
        releaseGameLayout(owner);
        return {ok:false};
      }
      return r;
    }catch(e){releaseGameLayout(owner);throw e;}
  },
  async () => { docked.value=false; try{return await windowApi.controllerEditorWidth(owner,false);}finally{releaseGameLayout(owner);} }
);
watch(gameRuleMenu, value => {
  requested=!!value && screen.availWidth>=innerHeight*1.18 && !!document.querySelector('#ymcc-game-dock') && !/[?&]__ymccChild=/.test(location.hash);
  if(!requested)docked.value=false;
  void width();
});
onUnmounted(()=>{ requested=false; void width.drain(); });
type QuickActions = typeof import('@/components/GameQuickActions.vue')['default'];
const quickActions = shallowRef<QuickActions | null>(null);
const quickPanel = shallowRef<InstanceType<QuickActions> | null>(null);
const quickLoadFailed = ref(false);
const gameRuleTriggerEl = ref<HTMLElement | null>(null);
const gameRulePanelEl = ref<HTMLElement | null>(null);
const gameMenuFeedback = createPopupKeyFeedback();
const statusMsg = ref('');
const errMsg = ref('');

let unsubGame: (() => void) | null = null;
let unsubSummonResult: (() => void) | null = null;
let unsubSummonPower: (() => void) | null = null;
let summonIdentifyTimer: ReturnType<typeof setTimeout> | null = null;
let summonIdentifySequence = 0;
let activeSummonPid = 0;
let activeSummonGeneration = 0;
let lastSummonGeneration = 0;
let activeSummonPower: string | undefined;
let activeSummonCreated: string | undefined;
let blockedSummonPid = 0;
let refreshAfterIdentification = false;
let menuResizeObserver: ResizeObserver | null = null;
let quickRefreshPending: { power: KeyFeedbackScope | null } | null = null;
let menuOpeningPower: KeyFeedbackScope | null = null;

function updateGameMenuViewport(): void {
  const panel = gameRulePanelEl.value;
  if (!panel || !gameRuleMenu.value) return;
  const rect = panel.getBoundingClientRect();
  const scale = panel.offsetWidth > 0 ? rect.width / panel.offsetWidth : 1;
  const safe = getGamepadViewportSafeArea();
  // The top menu inherits app-stage zoom; its height limit uses local CSS pixels.
  const height = Math.max(1, (Math.min(window.innerHeight, safe.bottom) - rect.top) / Math.max(.1, scale));
  panel.style.maxHeight = height + 'px';
}

function displayProcessName(value: string): string {
  return value.trim().replace(/\.exe$/i, '').trim();
}

const gameDisplayName = computed(() => {
  if (gameIdentifying.value) return '识别中…';
  const current = game.value;
  if (!current) return '未识别游戏';
  return detectedGameName(current) || displayProcessName(current.name || '') || '未识别游戏';
});

const recognitionTitle = computed(() => game.value
  ? `当前游戏：${gameDisplayName.value}，按 Y 编辑`
  : '未识别游戏，按 Y 编辑');

const gameButtonStatus = computed(() => gameIdentifying.value
  ? '识别中…'
  : game.value
    ? `${gameDisplayName.value} · 已识别`
    : '未识别游戏');

function syncGame(next: DetectedGame | null, preserveRuleMenu = false): void {
  const locked = getLockedGameTarget();
  const previous = game.value;
  const menuWasOpen = gameRuleMenu.value !== null;
  // Only the shared recognition owner publishes targets. A late action or
  // refresh result cannot restore an older game in the top bar.
  next = getCurrentGame();
  game.value = next;
  if (locked && !isGameTargetSame(locked, next) && unlockGameTarget(locked.lockGeneration)) {
    window.dispatchEvent(new CustomEvent('game-quick-target-lost', {
      detail: { target: locked, lockGeneration: locked.lockGeneration },
    }));
  }
  if (gameIdentifying.value) return;
  if (next) {
    summonCandidate.value = null;
    // Background recognition publishes the same PID repeatedly. Keeping the
    // menu open across those snapshots is essential for controller users:
    // otherwise a normal poll races the Y-open animation and folds the menu
    // back up. A genuinely different game still invalidates the old menu.
    const sameTarget = isGameTargetSame(previous, next);
    if (!preserveRuleMenu && menuWasOpen && previous && !sameTarget) {
      gameRuleMenu.value = null;
    }
  }
}

function focusGameRulePanel(): void {
  nextTick(() => {
    const panel = gameRulePanelEl.value;
    // 呼出后手柄光标默认落在“切换程序”（第一行第一列）；只有它不可用
    // （例如动作忙碌被禁用）时才回落到原先的 FSR 导入按钮。
    const switchProgram = panel?.querySelector<HTMLElement>('[data-gp-game-control="switch-program"]') || null;
    if (switchProgram && focusGamepadElement(switchProgram)) return;
    const candidates = panel
      ? Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'))
      : [];
    const first = candidates.find((el) =>
      !el.hasAttribute('data-gp-ignore') &&
      !el.closest('[data-gp-group="game-quick-game-controls"]'),
    );
    if (first) focusGamepadElement(first);
  });
}

async function refreshGameRecognition(): Promise<void> {
  if (gameIdentifying.value) {
    refreshAfterIdentification = true;
    return;
  }
  statusMsg.value = '';
  errMsg.value = '';
  gameIdentifying.value = true;
  const sequence = summonIdentifySequence;
  try {
    await refreshGameStatusStrict();
    if (sequence !== summonIdentifySequence) return;
    const detected = getCurrentGame();
    gameIdentifying.value = false;
    // Refresh is an action inside the root rule menu. Keep that menu open so
    // Y does not look like a back/close operation after the result arrives.
    syncGame(detected, true);
    // A Y request during recognition must finish in the same menu action:
    // recognized game -> quick actions; no game -> recognition root.
    gameRuleMenu.value = 'quick';
    refreshAfterIdentification = false;
    statusMsg.value = detected ? '已刷新游戏识别' : '刷新完成，当前未识别游戏';
  } catch (e) {
    if (sequence !== summonIdentifySequence) return;
    gameIdentifying.value = false;
    refreshAfterIdentification = false;
    errMsg.value = '刷新游戏识别失败：' + (e as Error).message;
  }
}

watch(gameRuleMenu, (menu, _previous, onCleanup) => {
  menuResizeObserver?.disconnect();
  menuResizeObserver = null;
  const openingPower = menuOpeningPower;
  menuOpeningPower = null;
  if (!menu) return;
  // Listen on the main stage only. The dock is its sibling on either side.
  // Wait for a click so scrolling or dragging won't move the window mid-gesture.
  const stage = gameRuleTriggerEl.value?.closest<HTMLElement>('.app-stage');
  const onStageClick = (event: MouseEvent) => {
    if (!event.isTrusted || event.button !== 0 || !event.detail) return;
    const target = event.target;
    if (!(target instanceof Element) || gameRuleTriggerEl.value?.contains(target) ||
        gameRulePanelEl.value?.contains(target) || target.closest('[data-gp-modal],[data-gp-dropdown-menu]')) return;
    closeQuickMenu();
  };
  stage?.addEventListener('click', onStageClick, true);
  onCleanup(() => stage?.removeEventListener('click', onStageClick, true));
  let current = true;
  onCleanup(() => { current = false; quickRefreshPending = null; gameMenuFeedback.close(false); });
  quickLoadFailed.value = false;
  nextTick(() => {
    if (!current || !gameRulePanelEl.value) return;
    if (openingPower && topGamepadModal(document) === gameRulePanelEl.value) gameMenuFeedback.show(gameRulePanelEl.value, openingPower);
    updateGameMenuViewport();
    menuResizeObserver = new ResizeObserver(updateGameMenuViewport);
    menuResizeObserver.observe(gameRulePanelEl.value);
    if (gameRuleTriggerEl.value) menuResizeObserver.observe(gameRuleTriggerEl.value);
  });
  const ready = () => {
    focusGameRulePanel();
    void nextTick(() => {
      const pending = quickRefreshPending;
      if (!current || !gameRuleMenu.value || !pending) return;
      quickRefreshPending = null;
      void quickPanel.value?.refreshGame(pending.power);
    });
  };
  if (quickActions.value) ready();
  else void import('@/components/GameQuickActions.vue').then(({ default: panel }) => {
    if (!current || !gameRuleMenu.value) return;
    quickActions.value = panel;
    ready();
  }).catch(() => {
    if (current && gameRuleMenu.value) quickLoadFailed.value = true;
  });
});

function openGameRuleRoot(power: KeyFeedbackScope | null): void {
  statusMsg.value = '';
  errMsg.value = '';
  // There is exactly one top-level game menu. It is valid before, during and
  // after recognition; Y refreshes the same menu instead of switching roots.
  if (!gameRuleMenu.value) {
    menuOpeningPower = power;
    gameRuleMenu.value = 'quick';
  }
}

function onOpenGameMenuClick(event: MouseEvent): void {
  const modal = topGamepadModal(document);
  if (!modal || modal === gameRulePanelEl.value) openGameRuleRoot(captureKeyFeedbackPopupActivation(event));
}

function closeQuickMenu(power: KeyFeedbackScope | null = null): void {
  if (!gameRuleMenu.value) return;
  const panel = gameRulePanelEl.value;
  gameMenuFeedback.close(!!power && !!panel && panel === topGamepadModal(document), power);
  menuOpeningPower = null;
  gameRuleMenu.value = null;
  // 顶部识别入口只保留鼠标/触屏点击；Y 是它的手柄入口，因此关闭后也
  // 不把 DOM/视觉焦点恢复到这里，避免再次出现“手柄可选中”的假象。
  nextTick(() => {
    gameRuleTriggerEl.value?.blur();
    setGamepadFocused(null);
  });
}

function summonEventPower(scope: unknown): string | undefined {
  const power = getSharedPowerLifecycle();
  const live = sharedPowerWriteScope(power);
  if (!live || !Array.isArray(scope) || scope.length !== live.length || !live.every((value, i) => scope[i] === value)) return;
  return sharedPowerOperationKey(power);
}

function beginSummonIdentification(detail: SummonCandidate): void {
  const power = summonEventPower(detail?.powerScope);
  const generation = detail?.summonGeneration;
  if (!power || typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation <= lastSummonGeneration) return;
  lastSummonGeneration = generation;
  if (detail?.isolationMode === 'light-no-game' || detail?.skipGameRegistration === true) {
    cancelSummonIdentification();
    summonCandidate.value = null;
    refreshAfterIdentification = false;
    return;
  }
  if (summonIdentifyTimer !== null) clearTimeout(summonIdentifyTimer);
  const sequence = ++summonIdentifySequence;
  const capturedPid = Number(detail?.pid);
  const processCreated = detail?.processCreated;
  const validPid = detail?.valid && !detail.blocked && Number.isSafeInteger(capturedPid) && capturedPid > 0 &&
    typeof processCreated === 'string' && /^[1-9][0-9]*$/.test(processCreated);
  const preferredPid = validPid ? capturedPid : 0;
  activeSummonPid = preferredPid;
  activeSummonGeneration = generation;
  activeSummonPower = power;
  activeSummonCreated = processCreated;
  blockedSummonPid = 0;

  // A summon without a valid captured PID must stay unrecognized. Never fall
  // back to the ordinary process scan, which could select another process.
  // The first summon snapshot is intentionally transport-only and has not
  // passed the blacklist check yet. Do not expose its process name in the
  // status bar; the async registration result below is authoritative.
  summonCandidate.value = null;
  gameIdentifying.value = true;
  gameRuleMenu.value = null;
  statusMsg.value = '';
  errMsg.value = '';
  const current = () => sequence === summonIdentifySequence && sharedPowerOperationKey(getSharedPowerLifecycle()) === power;
  summonIdentifyTimer = setTimeout(async () => {
    if (!current()) return;
    gameIdentifying.value = false;
    summonIdentifyTimer = null;
    const blocked = preferredPid > 0 && blockedSummonPid === preferredPid;
    let detected: DetectedGame | null = null;
    if (!blocked && preferredPid > 0 && processCreated) {
      try { detected = await refreshSummonedGameStatus(preferredPid, {generation, processCreated, current}); }
      catch { /* An unconfirmed summon is not a cached game recognition. */ }
    }
    if (!current()) return;
    if (blocked || (preferredPid > 0 && blockedSummonPid === preferredPid)) {
      syncGame(null);
          if (refreshAfterIdentification) {
        gameRuleMenu.value = 'quick';
        refreshAfterIdentification = false;
      }
      return;
    }
    if (detected) {
      // The status subscriber intentionally ignores background polls while the
      // two-second summon state is visible. Apply the authoritative result now.
      syncGame(detected);
      if (refreshAfterIdentification) {
        gameRuleMenu.value = 'quick';
        refreshAfterIdentification = false;
      }
    } else {
      if (refreshAfterIdentification) {
        gameRuleMenu.value = 'quick';
        refreshAfterIdentification = false;
      }
    }
  }, 2000);
}

function onSummonRegistrationResult(raw: SummonRegistrationResult): void {
  const pid = Number(raw?.pid);
  if (!pid || pid !== activeSummonPid) return;
  const generation = Number(raw?.summonGeneration);
  // Native recognition is asynchronous. Ignore a late result from an older
  // summon, especially when Windows reused the same PID for the next game.
  if (generation !== activeSummonGeneration || !activeSummonPower || summonEventPower(raw.powerScope) !== activeSummonPower ||
      raw.processCreated !== activeSummonCreated) return;
  if (raw.blocked || !raw.valid) {
    blockedSummonPid = pid;
    summonCandidate.value = null;
    if (!gameIdentifying.value) syncGame(null);
    return;
  }
  blockedSummonPid = 0;
  summonCandidate.value = raw;
}

function cancelSummonIdentification(): void {
  summonIdentifySequence += 1;
  if (summonIdentifyTimer !== null) clearTimeout(summonIdentifyTimer);
  summonIdentifyTimer = null;
  activeSummonPid = 0;
  activeSummonGeneration = 0;
  activeSummonPower = undefined;
  activeSummonCreated = undefined;
  blockedSummonPid = 0;
  summonCandidate.value = null;
  refreshAfterIdentification = false;
  gameIdentifying.value = false;
}

function onSummonPowerChanged(): void {
  if (activeSummonPower && activeSummonPower !== sharedPowerOperationKey(getSharedPowerLifecycle())) cancelSummonIdentification();
}

function onGamepadSummon(e: Event): void {
  beginSummonIdentification((e as CustomEvent<SummonCandidate>).detail || {});
}

function onGamepadBack(e: Event): void {
  if (e.defaultPrevented) return;
  if (document.querySelector('[data-gp-game-quick-dialog]')) {
    e.preventDefault();
    return;
  }
  // A teleported dropdown is the deepest open editor. Let Dropdown consume B
  // first so it closes the option list instead of collapsing its parent panel.
  if (document.querySelector('[aria-expanded="true"][aria-haspopup="listbox"]')) {
    return;
  }
  // Transition nodes can remain mounted briefly after a submenu closes. Only
  // an actually expanded panel owns B; otherwise B must continue to the next
  // parent level and eventually close the top menu.
  if (document.querySelector('[data-gp-custom-panel][data-gp-expanded="true"]')) {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('game-quick-custom-back'));
    return;
  }
  if (document.querySelector('[data-gp-game-rules][data-gp-expanded="true"]')) {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('game-quick-rules-back'));
    return;
  }
  if (!gameRuleMenu.value || !gameRulePanelEl.value || topGamepadModal(document) !== gameRulePanelEl.value) return;
  e.preventDefault();
  closeQuickMenu(captureKeyFeedbackGamepadPower());
}

function onGamepadEdit(e: Event): void {
  if (document.querySelector('[data-gp-game-quick-dialog]')) {
    e.preventDefault();
    return;
  }
  // Y is a top-bar command. Do not let it refresh/search while a teleported
  // dropdown owns the current controller focus.
  if (document.querySelector('[aria-expanded="true"][aria-haspopup="listbox"]')) {
    e.preventDefault();
    return;
  }
  if (gameIdentifying.value) {
    e.preventDefault();
    refreshAfterIdentification = true;
    openGameRuleRoot(captureKeyFeedbackGamepadPower());
    return;
  }
  e.preventDefault();
  if (!gameRuleMenu.value) {
    openGameRuleRoot(captureKeyFeedbackGamepadPower());
  } else if (quickPanel.value) {
    void quickPanel.value.refreshGame(captureKeyFeedbackGamepadPower());
  } else if (!quickLoadFailed.value) {
    quickRefreshPending ??= { power: captureKeyFeedbackGamepadPower() };
  }
}

onMounted(() => {
  window.addEventListener('resize', updateGameMenuViewport);
  window.visualViewport?.addEventListener('resize', updateGameMenuViewport);
  unsubGame = subscribeGameStatus(syncGame);
  unsubSummonPower = onSharedPowerLifecycle(onSummonPowerChanged, {observeNotificationSequence: true, observeSuspendSerial: true});
  unsubSummonResult = onIpc<SummonRegistrationResult>('gamepad.summon.result', onSummonRegistrationResult);
  window.addEventListener('ipc:gamepad.summon', onGamepadSummon as EventListener);
  window.addEventListener('ipc:gamepad-back', onGamepadBack);
  window.addEventListener('ipc:gamepad-edit-game', onGamepadEdit);
});

onUnmounted(() => {
  window.removeEventListener('resize', updateGameMenuViewport);
  window.visualViewport?.removeEventListener('resize', updateGameMenuViewport);
  menuResizeObserver?.disconnect();
  menuResizeObserver = null;
  cancelSummonIdentification();
  unsubSummonPower?.();
  unsubSummonPower = null;
  unsubGame?.();
  unsubGame = null;
  unsubSummonResult?.();
  unsubSummonResult = null;
  window.removeEventListener('ipc:gamepad.summon', onGamepadSummon as EventListener);
  window.removeEventListener('ipc:gamepad-back', onGamepadBack);
  window.removeEventListener('ipc:gamepad-edit-game', onGamepadEdit);
});
</script>

<template>
  <div class="game-recognition-control">
    <button
      ref="gameRuleTriggerEl"
      type="button"
      class="game-recognition-status"
      :class="{ identifying: gameIdentifying, unrecognized: !game, recognized: !!game && !gameIdentifying }"
      :disabled="false"
      data-gp-group="game-recognition"
      data-gp-global-y
      data-gp-ignore
      :title="recognitionTitle"
      data-key-feedback-own-cue
      @click="onOpenGameMenuClick"
    >
      <AppIcon :name="gameIdentifying ? 'search' : 'gamepad'" />
      <OverflowGameName class="game-recognition-label" :name="gameButtonStatus" :interactive="false" />
      <small class="game-recognition-hint"><span class="controller-key controller-key--small game-action-key game-action-key-y" data-controller-key="Y">Y</span>菜单</small>
    </button>

    <!-- The dock lives in the same App mount. Resolve it after the root is attached. -->
    <Teleport defer to="#ymcc-game-dock" :disabled="!docked">
    <div v-if="gameRuleMenu" ref="gameRulePanelEl" class="game-recognition-popover" data-gp-modal>
      <div v-if="gameRuleMenu === 'quick'" class="game-rule-panel game-quick-panel">
        <component
          :is="quickActions"
          v-if="quickActions"
          ref="quickPanel"
          :game="game"
          :open="gameRuleMenu === 'quick'"
          @status="({ message, error }) => { statusMsg = message || ''; errMsg = error || ''; }"
          @close-request="closeQuickMenu"
        >
          <template #feedback="{ displayError }">
            <div v-if="statusMsg || errMsg || displayError" class="game-banner-feedback" :class="{ error: !!(errMsg || (!statusMsg && displayError)) }"
                 :role="errMsg ? 'alert' : 'status'" :title="errMsg || statusMsg || displayError">{{ errMsg || statusMsg || displayError }}</div>
          </template>
        </component>
        <p v-else-if="quickLoadFailed" class="game-recognition-message error" role="alert">游戏菜单加载失败</p>
        <p v-else class="game-recognition-message" role="status">加载中…</p>
      </div>

    </div>
    </Teleport>
  </div>
</template>

<style scoped>
.game-recognition-control {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
  z-index: 50;
}
.game-recognition-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: min(245px, 34vw);
  min-width: 100px;
  height: 34px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-input) 85%, transparent);
  color: var(--text-dim);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.game-recognition-status span {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.game-recognition-hint {
  flex: 0 0 auto;
  color: var(--accent);
  font-size: 10px;
  white-space: nowrap;
}
.game-action-key {
  font-weight: 800;
  letter-spacing: 0;
}
.game-action-key-x { font-weight: 800; }
.game-action-key-y { color: #f5b942; }
.game-action-key-b { color: var(--danger); }
.game-recognition-status :deep(svg) { width: 15px; height: 15px; flex: 0 0 auto; }
.game-recognition-status.recognized { color: var(--text); }
.game-recognition-status.recognized :deep(svg) { color: var(--accent); }
.game-recognition-status:disabled { opacity: 1; }
.game-recognition-status:focus-visible { outline: none; box-shadow: var(--focus-ring); }

.game-recognition-popover {
  box-sizing: border-box;
  max-height: calc(100dvh - 100px);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  scrollbar-gutter: stable;
  scroll-padding-block: 12px;
  touch-action: pan-y;
  position: absolute;
  top: calc(100% + 7px);
  left: 0;
  width: min(460px, calc(100vw - 24px));
  padding: 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-solid) 96%, #101722);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.4);
}
.game-rule-panel { display: grid; gap: 8px; }
.game-rule-panel-title { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 700; }
.game-rule-panel-title :deep(svg) { color: #f5b942; width: 15px; height: 15px; }
.game-rule-panel-sub, .game-rule-list-title { color: var(--text-dim); font-size: 11px; }
.game-rule-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
.game-rule-root-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.game-rule-actions button, .game-rule-add-row button {
  min-height: 34px;
  border: 1px solid rgba(255,255,255,.06);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text);
  cursor: pointer;
}
.game-rule-actions button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 6px 8px; font-size: 11px; }
.game-rule-actions button :deep(svg), .game-rule-add-row button :deep(svg) { width: 14px; height: 14px; }
.game-rule-actions button.danger { color: var(--danger); }
.game-rule-actions button.active { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.game-rule-actions button:disabled, .game-rule-add-row button:disabled { opacity: .5; cursor: default; }
.game-rule-editor { gap: 10px; }
.game-rule-tabs { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.game-rule-list-block { display: grid; gap: 7px; }
.game-rule-list { display: grid; gap: 4px; max-height: 150px; overflow-y: auto; }
.game-rule-empty { color: var(--text-dim); font-size: 11px; }
.game-rule-system-block { display: grid; gap: 6px; margin-top: 3px; }
.game-rule-section-toggle { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 32px; padding: 6px 8px; border: 1px solid rgba(255,255,255,.06); border-radius: 7px; background: var(--bg-input); color: var(--text-dim); font-size: 11px; text-align: left; cursor: pointer; }
.game-rule-section-toggle > span:last-child { color: var(--accent); font-size: 15px; line-height: 1; }
.game-rule-system-list { max-height: 180px; }
.game-rule-item { display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 4px 7px; border-radius: 6px; background: var(--bg-input); font-size: 11px; }
.game-rule-item span { min-width: 0; flex: 1; overflow-wrap: anywhere; }
.game-rule-item.protected small { color: var(--text-dim); font-size: 10px; white-space: nowrap; }
.game-rule-item button { width: 26px; height: 26px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--danger); }
.game-rule-add-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 6px; }
.game-rule-add-row input { min-width: 0; height: 34px; padding: 6px 8px; border: 1px solid #2a3342; border-radius: 7px; background: var(--bg-input); color: var(--text); font-size: 11px; }
.game-rule-add-row button { display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 6px 9px; font-size: 11px; }
.game-rule-add-row button:last-child { width: 34px; padding: 0; }
.game-rule-add-row input:focus-visible, .game-rule-add-row button:focus-visible, .game-rule-actions button:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.game-recognition-message { margin-top: 8px; color: var(--ok); font-size: 11px; }
.game-recognition-message.error { color: var(--danger); }
.game-banner-feedback {
  position:absolute;bottom:calc(100% + 2px);left:12px;max-width:calc(100% - 24px);
  box-sizing:border-box;padding:0 7px;border-radius:5px;background:rgba(6,14,23,.9);
  color:#8ce8b3;font-size:12px;font-weight:500;line-height:18px;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:none;
}
.game-banner-feedback.error { color:#ffa3a3; }
@media (max-width: 620px) {
  .game-recognition-status { width: 188px; min-width: 120px; }
}
</style>
