<script setup lang="ts">
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import AppIcon from '@/components/AppIcon.vue';
import GameValueScanner from '@/components/GameValueScanner.vue';
import { isGameValueScanAvailable, getGameValueSessionTarget } from '@/bridge/gameValueScan';
import type { DetectedGame } from '@/bridge/gamedetect';
import { captureAndLockGameTarget, type LockedGameTarget } from '@/bridge/gameQuickSession';
import { focusGamepadElement, getGamepadPopupPlacement, getGamepadViewportSafeArea } from '@/gamepad/focus';
import { topGamepadModal } from '@/gamepad/controlScope';
import { openCheatEngine, openGameTrainerManager } from '@/bridge/gameTrainer';
import { getUiSetting, refreshUiScopedSwitch, setUiScopedSwitch } from '@/bridge/uiSettings';
import { captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
import { subscribeTrainerLifecycle } from '@/bridge/trainerLifecycle';

const props = defineProps<{ gameName: string; busy: boolean; hint: string; hasGame: boolean; game?: DetectedGame | null; message?: string; error?: string; origin: KeyFeedbackScope | null }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'launch', accepted: () => void): void;
  (e: 'status', value: { message?: string; error?: string }): void;
}>();
const panel = ref<HTMLElement | null>(null);
const feedback = createPopupKeyFeedback();
const items = ref<HTMLElement | null>(null);
let menuResize: ResizeObserver | null = null;
const scanTarget = ref<LockedGameTarget | null>(null);
let scannerOpenFeedback: KeyFeedbackScope | null = null;
const style = ref<Record<string, string>>({ position: 'fixed' });
const autoEnabled = ref(getUiSetting('trainerAutoPrepare'));
const saving = ref(false);
const autoPreferenceReady = ref(false);
let trainerReady = false, autoPreferenceEpoch = 0, stopAutoPreference: (() => void) | undefined;
const opening = ref(false);
const ceScanAvailable = ref(false);
let ceProbeEpoch = -1;
const launchLabel = computed(() => props.busy ? '取消等待启动' : props.hasGame ? '启动修改器' : '未识别到游戏');
let closed = false;
let anchor: HTMLElement | null = null;

function position(): void {
  const menu = panel.value, list = items.value;
  if (closed || scanTarget.value || !menu?.offsetWidth || !list) return;
  // This body-teleported menu must use the shell's visual scale, like its opener.
  const owner = anchor?.closest<HTMLElement>('.game-recognition-popover')
    || document.querySelector<HTMLElement>('.app-content');
  const ownerRect = owner?.getBoundingClientRect();
  const pixels = (value: string) => Number.parseFloat(value) || 0;
  const scale = Math.max(.5, Math.min(4, ownerRect && owner?.offsetWidth
    ? ownerRect.width / owner.offsetWidth
    : pixels(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale')) || 1));
  const ownerCss = owner ? getComputedStyle(owner) : null;
  const anchorCss = anchor ? getComputedStyle(anchor) : null;
  const appearance = {
    '--y-zoom': String(Number.parseFloat(ownerCss?.zoom || '1') || scale),
    'font-size': `${14 * scale}px`,
    'border-radius': `${pixels(ownerCss?.borderTopLeftRadius || '12px') * scale}px`,
    '--trainer-action-radius': `${pixels(anchorCss?.borderTopLeftRadius || '9px') * scale}px`,
  };
  const width = Math.min(anchor?.getBoundingClientRect().width || 340 * scale, window.innerWidth - 16);
  // Apply visual metrics and width before measuring wrapping and the complete list.
  for (const [key, value] of Object.entries(appearance)) menu.style.setProperty(key, value);
  menu.style.width = width + 'px';
  const css = getComputedStyle(menu);
  const desiredHeight = Math.ceil(list.scrollHeight + (menu.querySelector<HTMLElement>('.trainer-menu-heading')?.offsetHeight || 0)
    + (menu.querySelector<HTMLElement>('.trainer-menu-cancel')?.offsetHeight || 0) + pixels(css.rowGap) * 2
    + pixels(css.paddingTop) + pixels(css.paddingBottom) + pixels(css.borderTopWidth) + pixels(css.borderBottomWidth));
  const rect = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
  const placement = getGamepadPopupPlacement(rect, width, desiredHeight, 8 * scale);
  const safe = getGamepadViewportSafeArea(), height = Math.max(1, Math.min(desiredHeight, safe.bottom - safe.top));
  const left = rect ? Math.max(safe.left, Math.min(rect.left, safe.right - Number.parseFloat(placement.style.width))) + 'px' : placement.style.left;
  if(rect && rect.top-safe.top>=desiredHeight+12){
    style.value={...appearance,position:'fixed',left,width:width+'px',bottom:(innerHeight-rect.top+7)+'px',maxHeight:(rect.top-safe.top-12)+'px'};
    return;
  }
  if (Number.parseFloat(placement.style.maxHeight) + 1 < height) {
    // Long lists may overlap their opener and use the full safe viewport. Keep
    // left alignment with the opener, then move upward only as far as needed.
    const top = Math.max(safe.top, Math.min(rect ? rect.bottom + 8 * scale : safe.top, safe.bottom - height));
    style.value = { ...appearance, position: 'fixed', left, width: placement.style.width, top: top + 'px', maxHeight: height + 'px' };
  } else style.value = { ...appearance, ...placement.style, left };
}
function anchorScrolled(event: Event): void {
  const target = event.target;
  if (anchor && (target === document || target instanceof Element && target.contains(anchor))) position();
}
function ownsPanel(): boolean {
  return !closed && !scanTarget.value && !!panel.value && topGamepadModal(document) === panel.value;
}
function close(userDismissed = false, power: KeyFeedbackScope | null = null): void {
  if (closed) return;
  const active = document.activeElement;
  const restoreFocus = active === document.body || panel.value?.contains(active);
  closed = true;
  feedback.close(userDismissed, power);
  emit('close');
  void nextTick(() => {
    if (!restoreFocus || !anchor?.isConnected || (document.activeElement !== document.body && document.activeElement !== active)) return;
    const modal = topGamepadModal(document);
    if (!modal || modal.contains(anchor)) focusGamepadElement(anchor);
  });
}
function dismiss(event: MouseEvent): void {
  if (ownsPanel()) close(true, captureKeyFeedbackPopupActivation(event));
}
function back(event: Event): void {
  if (event.defaultPrevented || !ownsPanel()) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  close(true, event instanceof KeyboardEvent ? captureKeyFeedbackActivationPower(event) : captureKeyFeedbackGamepadPower());
}
function pageCommand(event: Event): void {
  if ((event as CustomEvent<{ action?: string }>).detail?.action === 'back') back(event);
}
function keydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') back(event);
}
function readAutoPreference(): void {
  if (closed || !trainerReady || saving.value || autoPreferenceReady.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = autoPreferenceEpoch;
  const current = () => !closed && trainerReady && epoch === autoPreferenceEpoch && permit.current();
  saving.value = true;
  void refreshUiScopedSwitch('trainerAutoPrepare', permit).then(saved => {
    if (!current()) return;
    autoEnabled.value = saved;
    autoPreferenceReady.value = true;
  }).catch(() => { /* Leave disabled until confirmed Ready can read again. */ }).finally(() => {
    saving.value = false;
    if (!current()) readAutoPreference();
  });
}
function onAutoPreferenceChanged(): void {
  if (!autoPreferenceReady.value || getUiSetting('trainerAutoPrepare') === autoEnabled.value) return;
  autoPreferenceReady.value = false;
  readAutoPreference();
}
function toggleAuto(event: MouseEvent): void | Promise<void> {
  if (saving.value || !trainerReady || !autoPreferenceReady.value || !ownsPanel()) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = autoPreferenceEpoch, desired = !autoEnabled.value;
  const current = () => !closed && trainerReady && epoch === autoPreferenceEpoch && permit.current();
  let confirmed: boolean | null = null;
  return feedbackOnChange(event, 'switch', desired, () => current() && ownsPanel() ? confirmed : null, async () => {
    saving.value = true;
    autoPreferenceReady.value = false;
    try {
      const saved = await setUiScopedSwitch('trainerAutoPrepare', desired, permit);
      if (!current()) return;
      confirmed = autoEnabled.value = saved;
      autoPreferenceReady.value = true;
      if (ownsPanel()) emit('status', saved !== desired ? { error: '自动下载设置保存回读不一致' } :
        { message: saved ? '已开启自动下载修改器' : '已关闭自动下载修改器，已下载文件仍可启动' });
    } catch (error) {
      if (current() && ownsPanel()) emit('status', { error: `修改自动下载设置失败：${(error as Error).message}` });
    } finally {
      saving.value = false;
      readAutoPreference();
    }
  });
}
function actionFeedback(event: MouseEvent): () => void {
  const origin = captureKeyFeedbackPopupActivation(event);
  const button = event.currentTarget as HTMLElement;
  let accepted = false;
  return () => {
    if (accepted) return;
    accepted = true;
    if (origin && ownsPanel()) sendKeyFeedback('DefaultOk', button, origin);
  };
}
function launch(event: MouseEvent): void {
  if (props.hasGame && ownsPanel()) emit('launch', actionFeedback(event));
}
async function openTool(event: MouseEvent, tool: 'manager' | 'ce'): Promise<void> {
  if (opening.value || !ownsPanel()) return;
  const accepted = actionFeedback(event);
  opening.value = true;
  try {
    const confirmed = await (tool === 'manager' ? openGameTrainerManager() : openCheatEngine());
    if (closed) return;
    if (confirmed) accepted();
    emit('status', { message: tool === 'manager' ? '已打开修改器管理器' : '已打开 Cheat Engine' });
    close();
  } catch (error) { if (!closed) emit('status', { error: (error as Error).message }); }
  finally { opening.value = false; }
}
async function openScanner(event: MouseEvent): Promise<void> {
  if (opening.value || !ownsPanel() || (!props.game && !getGameValueSessionTarget()) || !ceScanAvailable.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  opening.value = true;
  try {
    const target = getGameValueSessionTarget() || await captureAndLockGameTarget(props.game);
    if (!ownsPanel()) return;
    if (!target) throw new Error('当前游戏已退出，请重新获取游戏');
    scannerOpenFeedback = origin;
    scanTarget.value = target;
  } catch (error) { if (!closed) emit('status', { error: (error as Error).message }); }
  finally { opening.value = false; }
}
function closeScanner(): void {
  scannerOpenFeedback = null;
  scanTarget.value = null;
  void nextTick(() => {
    if (!ownsPanel()) return;
    position();
    focusGamepadElement(panel.value?.querySelector<HTMLElement>('[data-trainer-value-scan]') ?? null);
  });
}
function readCeAvailability(): void {
  if (closed || !trainerReady || ceProbeEpoch === autoPreferenceEpoch) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = autoPreferenceEpoch;
  ceProbeEpoch = epoch;
  void isGameValueScanAvailable().then(value => {
    if (closed || !trainerReady || epoch !== autoPreferenceEpoch || !permit.current()) return;
    ceScanAvailable.value = value;
    void nextTick(position);
  }).catch(() => {}).finally(() => {
    if (!closed && trainerReady && epoch === autoPreferenceEpoch && !permit.current()) {
      ceProbeEpoch = -1;
      readCeAvailability();
    }
  });
}
function retireTrainerReadiness(): void {
  ++autoPreferenceEpoch;
  trainerReady = false;
  autoPreferenceReady.value = false;
  ceScanAvailable.value = false;
}
function recheckTrainerReadiness(): void {
  readAutoPreference();
  readCeAvailability();
}
function admitTrainerReadiness(): void {
  trainerReady = true;
  recheckTrainerReadiness();
}
onMounted(() => {
  anchor = document.querySelector<HTMLElement>('[data-gp-game-control="trainer-menu"]');
  position();
  void nextTick(() => {
    if (!ownsPanel()) return;
    focusGamepadElement(panel.value?.querySelector<HTMLElement>('button:not(:disabled)') ?? null);
    feedback.show(panel.value, props.origin);
  });
  // Claim B before the enclosing game menu reserves the legacy back event.
  window.addEventListener('gp:page-command', pageCommand);
  window.addEventListener('ipc:gamepad-back', back, true);
  window.addEventListener('keydown', keydown, true);
  menuResize = new ResizeObserver(position);
  if (panel.value) menuResize.observe(panel.value);
  if (items.value) menuResize.observe(items.value);
  window.addEventListener('scroll', anchorScrolled, true);
  window.addEventListener('resize', position);
  window.addEventListener('ui-settings:changed', onAutoPreferenceChanged);
  window.addEventListener('ui-settings:loaded', onAutoPreferenceChanged);
  stopAutoPreference = subscribeTrainerLifecycle(retireTrainerReadiness, admitTrainerReadiness, recheckTrainerReadiness);
});
onBeforeUnmount(() => {
  closed = true;
  feedback.close(false);
  window.removeEventListener('gp:page-command', pageCommand);
  window.removeEventListener('ipc:gamepad-back', back, true);
  window.removeEventListener('keydown', keydown, true);
  menuResize?.disconnect(); menuResize = null;
  window.removeEventListener('scroll', anchorScrolled, true);
  window.removeEventListener('resize', position);
  stopAutoPreference?.();
  window.removeEventListener('ui-settings:changed', onAutoPreferenceChanged);
  window.removeEventListener('ui-settings:loaded', onAutoPreferenceChanged);
});
</script>

<template>
  <Teleport to="body">
    <div v-show="!scanTarget" class="trainer-menu-shade" @click.self="dismiss">
      <section ref="panel" class="trainer-menu y-menu-options" :style="style" data-gp-modal data-gp-scope="trainer-menu" data-gp-game-quick-dialog data-trainer-menu role="dialog" aria-modal="true" aria-label="游戏修改器菜单">
        <div class="trainer-menu-heading"><AppIcon name="gamepad" /><strong>游戏修改器</strong></div>
        <div ref="items" class="trainer-menu-items">
        <button type="button" class="trainer-menu-action" data-gp-row="0" data-gp-col="0" data-key-feedback-own-cue :disabled="!hasGame" @click="launch">
          <AppIcon :name="busy ? 'close' : 'play'" /><span><strong>{{ launchLabel }}</strong><small>{{ hint }}</small><small v-if="error || message" class="trainer-menu-result" :class="{ 'trainer-menu-error': error }" role="status" aria-live="polite">{{ error || message }}</small></span>
        </button>
        <button type="button" class="trainer-menu-action" data-gp-row="1" data-gp-col="0" data-key-feedback-own-cue :disabled="opening" @click="openTool($event, 'manager')"><AppIcon name="folder" /><span><strong>打开 管理器</strong><small>Game Cheats Manager</small></span></button>
        <button v-if="ceScanAvailable" type="button" class="trainer-menu-action" data-gp-row="2" data-gp-col="0" data-trainer-value-scan data-key-feedback-own-cue :disabled="(!game && !getGameValueSessionTarget()) || opening" @click="openScanner"><AppIcon name="search" /><span><strong>简单改数值</strong><small>填数字 · 变化一次 · 一起修改</small></span></button>
        <button type="button" class="trainer-menu-action" data-gp-row="3" data-gp-col="0" data-trainer-ce data-key-feedback-own-cue :disabled="opening" @click="openTool($event, 'ce')"><AppIcon name="bolt" /><span><strong>启动CE</strong><small>与修改器管理器共用 CE 配置</small></span></button>
        <button type="button" class="trainer-menu-action" data-gp-row="4" data-gp-col="0" :disabled="saving || !autoPreferenceReady" :aria-pressed="autoEnabled" data-key-feedback-own-cue @click="toggleAuto"><AppIcon name="rotate" /><span><strong>{{ autoEnabled ? '关闭自动下载' : '开启自动下载' }}</strong><small>{{ autoEnabled ? '识别游戏后，在额度内后台下载' : '自动下载已关闭' }}</small></span></button>
        </div>
        <button type="button" class="trainer-menu-cancel" data-gp-row="5" data-gp-col="0" data-key-feedback-own-cue @click="dismiss"><span class="controller-key trainer-key-b" data-controller-key="B">B</span>关闭页面</button>
      </section>
    </div>
  </Teleport>
  <GameValueScanner v-if="scanTarget" :target="scanTarget" :open-feedback="scannerOpenFeedback" @close="closeScanner" />
</template>

<style scoped>
.trainer-menu-shade { position: fixed; inset: 0; z-index: 30000; background: rgba(0,0,0,.18); }
.trainer-menu { box-sizing: border-box; display: flex; flex-direction: column; gap: .571429em; padding: .857143em; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: hidden; border: .071429em solid var(--console-line, var(--border)); border-radius: .857143em; background: var(--bg-solid); color: var(--text); font-size: 14px; line-height: 1.4; box-shadow: 0 16px 44px #0006; }
.trainer-menu-items { display: flex; flex-direction: column; gap: .571429em; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scroll-padding: .285714em; }
.trainer-menu-heading { flex: 0 0 auto; display: flex; align-items: center; gap: .5em; padding: .214286em .142857em .571429em; font-size: 1em; }
.trainer-menu-heading strong { font-weight: 600; }
.trainer-menu :deep(svg) { width: 1.214286em; height: 1.214286em; flex: 0 0 auto; color: var(--accent); }
.trainer-menu button { font: inherit; color: inherit; cursor: pointer; border: .071429em solid var(--console-line, var(--border)); border-radius: var(--trainer-action-radius, .642857em); background: var(--console-surface-alt, var(--bg-input)); min-height: 4.214286em; flex: 0 0 auto; }
.trainer-menu button:focus-visible, .trainer-menu button.gp-focus, .trainer-menu button:hover { outline: .142857em solid var(--accent); outline-offset: -.142857em; }
.trainer-menu .trainer-menu-action:enabled:is(.focused,.gp-focus,:focus-visible,:hover) {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-input));
  color: var(--accent);
}
.trainer-menu button:disabled { opacity: .5; cursor: default; }
.trainer-menu-action { display: flex; align-items: center; gap: .571429em; padding: .714286em; text-align: left; }
.trainer-menu-action span { display: grid; gap: .214286em; min-width: 0; overflow-wrap: anywhere; }
.trainer-menu-action strong { font-size: .928571em; line-height: 1.4; font-weight: 600; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.trainer-menu-action small { font-size: .857143em; line-height: 1.4; color: var(--text-dim); }
.trainer-menu-action .trainer-menu-result { white-space: pre-line; }
.trainer-menu-action .trainer-menu-error { color: var(--danger); }
.trainer-menu .trainer-menu-cancel { display: flex; align-items: center; justify-content: center; gap: .307692em; min-height: 2.615385em; padding: .538462em .692308em; font-size: .928571em; line-height: 1.35; }
.trainer-key-b { color: var(--danger); font-weight: 800; }
.trainer-menu{padding:6px;gap:4px;border:1px solid #344457;border-radius:11px;background:var(--bg-solid)}
.trainer-menu .trainer-menu-heading,.trainer-menu .trainer-menu-action small:not(.trainer-menu-result){display:none}
.trainer-menu .trainer-menu-items{gap:4px}
.trainer-menu .trainer-menu-action,.trainer-menu .trainer-menu-cancel{min-height:36px;padding:6px 10px;border-radius:7px;font-size:13px}
.trainer-menu .trainer-menu-action strong{font-size:13px}
</style>
