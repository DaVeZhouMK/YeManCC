<script setup lang="ts">
import { prefs as appearance, uiText } from "@/locale/render";
import { ref, computed, nextTick, onBeforeUnmount, onMounted, useId, watch } from 'vue';
import { focusGamepadElement, getGamepadPopupPlacement, getGamepadViewportSafeArea } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, sameKeyFeedbackScope, sendKeyFeedback } from '@/bridge/keyFeedback';

export interface DropdownOption {
  value: string | number;
  label: string;
  sub?: string;
  muted?: boolean;
  disabled?: boolean;
  /** Optional visual grouping; headers are never selectable or gamepad targets. */
  group?: string;
  groupNumber?: number;
}

const props = defineProps<{
  modelValue: string | number;
  options: readonly DropdownOption[];
  disabled?: boolean;
  /** An accepted selection owns its confirmation, independently of menu dismissal. */
  commit?: (value: string | number, accepted: () => void) => void | Promise<void>;
  /** Only the accepted selection uses this cue; opening and canceling stay unchanged. */
  selectionCue?: 'DefaultOk' | 'InnerTabs';
  /** The current value may own an explicit retry after failed application. */
  retryCurrent?: boolean;
  /** Settings that must not test their own sound or vibration on activation. */
  navigationFeedbackOnly?: boolean;
  color?: 'ac' | 'dc' | 'accent';
  ariaLabel?: string;
  placeholder?: string;
  /** 在触发器内显示当前选项的说明文字。 */
  showSelectedSub?: boolean;
  /** 可选的触发器专用说明文字；下拉菜单仍使用选项自身的 sub。 */
  selectedSubText?: string;
  /** 可选固定宽度（如 '120px'）；不传则填满父容器 */
  width?: string;
  /** Optional class for the teleported popup (the menu is rendered under body). */
  popupClass?: string;
  /** Keep popups beside a locally mounted editor, including a shadow preview. */
  teleportTo?: string | HTMLElement;
  /** Optional unified gamepad spatial-navigation coordinates for the trigger. */
  gpRow?: number | string;
  gpCol?: number | string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: string | number): void;
  (e: 'change', v: string | number): void;
}>();

const open = ref(false);
const rootEl = ref<HTMLElement | null>(null);
const triggerEl = ref<HTMLElement | null>(null);
const menuEl = ref<HTMLElement | null>(null);
const menuId = `ymcc-dropdown-${useId()}`;
const highlight = ref(0);
// 弹层用 fixed 定位到视口（teleport 到 body），避免被 overflow 滚动容器裁切
const menuStyle = ref<Record<string, string>>({});
let measureCanvas: HTMLCanvasElement | null = null;

const selectedIndex = computed(() => {
  // modelValue 不在选项中时返回 -1：菜单打开不高亮任何项，避免误导「第一个就是当前值」
  const idx = props.options.findIndex((o) => o.value === props.modelValue);
  return idx >= 0 ? idx : -1;
});
const selectedLabel = computed(() => {
  const o = props.options.find((op) => op.value === props.modelValue);
  return o ? o.label : props.placeholder ?? '—';
});
const selectedSub = computed(() => {
  const o = props.options.find((op) => op.value === props.modelValue);
  return props.selectedSubText ?? o?.sub ?? '';
});

function colorVar(): string {
  if (props.color === 'dc') return 'var(--dc-accent)';
  return 'var(--accent)';
}

function getGlobalUiScale(): number {
  // Fullscreen editors own a local scale; their teleported menus must share it.
  const localOwner = triggerEl.value?.closest<HTMLElement>('[data-performance-editor-scale], [data-controller-editor-scale]');
  const localScale = Number.parseFloat(localOwner?.dataset.controllerEditorScale ?? localOwner?.dataset.performanceEditorScale ?? '');
  if (Number.isFinite(localScale) && localScale > 0) return Math.max(.1, Math.min(4, localScale));
  const rootValue = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue('--ui-scale'),
  );
  if (Number.isFinite(rootValue) && rootValue > 0) {
    return Math.max(0.5, Math.min(4, rootValue));
  }

  // 兼容尚未发布 --ui-scale 的首帧：直接从全局缩放容器读取视觉比例。
  const stage = document.querySelector<HTMLElement>('.app-stage');
  if (!stage || stage.clientWidth <= 0) return 1;
  const visualWidth = stage.getBoundingClientRect().width;
  return visualWidth > 0
    ? Math.max(0.5, Math.min(4, visualWidth / stage.clientWidth))
    : 1;
}

function measureOptionText(text: string, fontSize: number, fontWeight: number): number {
  measureCanvas ??= document.createElement('canvas');
  const context = measureCanvas.getContext('2d');
  if (!context) return text.length * fontSize;
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
  context.font = `${fontWeight} ${fontSize}px ${family}`;
  return context.measureText(text).width;
}

function getMenuWidth(triggerWidth: number, scale: number): number {
  const optionFont = 14 * scale * appearance.size / 100;
  const menuPadding = 5 * scale;
  const optionPadding = 12 * scale;
  const optionGap = 8 * scale;
  const subGap = 6 * scale;
  const checkSize = 14 * scale;
  const widthSafety = 12 * scale;
  let contentWidth = 0;

  for (const option of props.options) {
    const selected = option.value === props.modelValue;
    let width = measureOptionText((option.groupNumber ? option.groupNumber + ". " : "") + uiText(option.label), optionFont, selected ? 600 : 400);
    if (option.sub) {
      width += subGap + measureOptionText(uiText(option.sub), optionFont, 400);
    }
    // 每个选项统一预留勾选槽位，避免某一项被选中后文字列突然缩窄。
    width += optionGap + checkSize;
    contentWidth = Math.max(contentWidth, width);
  }

  // 保持单行并允许弹层宽于触发框；定位函数仍会将最终宽度限制在视口安全区内。
  return Math.ceil(Math.max(
    triggerWidth,
    contentWidth + menuPadding * 2 + optionPadding * 2 + widthSafety + 2,
  ));
}

type FeedbackPower = ReturnType<typeof captureKeyFeedbackActivationPower>;
let feedbackOpenPower: FeedbackPower = null;
let feedbackOpenGeneration = 0;
function availableTrigger(trigger: HTMLElement | null): trigger is HTMLElement {
  return !!trigger?.isConnected && !props.disabled && isControlAvailable(trigger);
}
function ownsMenu(menu: HTMLElement | null | undefined): menu is HTMLElement {
  const trigger = triggerEl.value;
  if (!open.value || !menu || menu !== menuEl.value || menu.inert || !availableTrigger(trigger) || !isControlAvailable(menu)) return false;
  const modal = topGamepadModal(trigger.getRootNode() as Document | ShadowRoot);
  return !modal || modal.contains(trigger);
}

function openMenu(fromGamepad = false, power: FeedbackPower = null) {
  if (props.disabled || open.value) return;
  computePosition();
  const selected = selectedIndex.value;
  highlight.value = selected >= 0 && !props.options[selected].disabled
    ? selected : props.options.findIndex(option => !option.disabled);
  open.value = true;
  const generation = ++feedbackOpenGeneration;
  nextTick(() => {
    const menu = menuEl.value;
    const el = menu?.querySelector<HTMLElement>('[data-hl="true"]:not(:disabled)');
    // 焦点落到高亮项：手柄 A 打开菜单后可直接 A 确认 / B 取消 / 上下移动（与鼠标菜单一致）
    if (generation !== feedbackOpenGeneration || !ownsMenu(menu)) return;
    feedbackOpenPower = power;
    if (power) sendKeyFeedback('DefaultOk', triggerEl.value, power);
    // With no enabled option, keep the trigger as the A/B anchor.
    if (!el) return;
    if (fromGamepad) focusGamepadElement(el);
    else {
      // Reveal the selected option inside its popup only. Native
      // scrollIntoView also scrolls clipped shell/underlying page ancestors.
      const r = el.getBoundingClientRect(), box = menu.getBoundingClientRect();
      const scale = box.height / menu.offsetHeight || 1;
      if (r.top < box.top) menu.scrollTop += (r.top - box.top) / scale;
      else if (r.bottom > box.bottom) menu.scrollTop += (r.bottom - box.bottom) / scale;
      el.focus({ preventScroll: true });
    }
  });
}

function closeMenu() {
  ++feedbackOpenGeneration;
  feedbackOpenPower = null;
  // Vue keeps the old list in the DOM during leave; retire it synchronously.
  if (menuEl.value) menuEl.value.inert = true;
  open.value = false;
}
function closeMenuFromInput(power: FeedbackPower) {
  if (!ownsMenu(menuEl.value)) return false;
  if (sameKeyFeedbackScope(power, feedbackOpenPower)) {
    sendKeyFeedback('DefaultOk', triggerEl.value, power);
  }
  closeMenu();
  return true;
}

function restoreTriggerFocus() {
  const trigger = triggerEl.value;
  if (availableTrigger(trigger) && gamepadTargetInCurrentLayer(trigger)) {
    focusGamepadElement(trigger, { scroll: 'preserve' });
  }
}

// 计算弹层 fixed 定位（对齐 trigger；空间不足则向上翻转）
function computePosition() {
  const r = triggerEl.value?.getBoundingClientRect();
  if (!r) return;
  const scale = getGlobalUiScale();
  const menuWidth = getMenuWidth(r.width, scale);
  let placement = getGamepadPopupPlacement(r, menuWidth, 360 * scale, 6 * scale);
  if(!placement.above && (props.popupClass==='screen-rotation-list'||props.popupClass==='screen-rate-list')){
    const room=r.top-getGamepadViewportSafeArea().top-6*scale;
    if(room>=140*scale){
      const {left,width}=placement.style;
      placement={above:true,style:{position:'fixed',left,width,bottom:(innerHeight-r.top+6*scale)+'px',maxHeight:room+'px'}};
    }
  }
  if(props.popupClass==='game-speed-list' && r.top>140){
    placement={above:true,style:{position:'fixed',left:r.left+'px',width:r.width+'px',bottom:(innerHeight-r.top+7)+'px',maxHeight:(r.top-16)+'px'}}
  }
  const targetRoot = props.teleportTo instanceof HTMLElement ? props.teleportTo.getRootNode() : null;
  if (targetRoot instanceof ShadowRoot && targetRoot.host instanceof HTMLElement) {
    // A transformed shadow host owns its fixed-position coordinate system.
    // Convert the trigger from screen pixels back to that host's layout pixels.
    const host = targetRoot.host;
    const bounds = host.getBoundingClientRect();
    const sx = bounds.width / host.offsetWidth || 1;
    const sy = bounds.height / host.offsetHeight || 1;
    const anchorTop = (r.top - bounds.top) / sy;
    const anchorBottom = (r.bottom - bounds.top) / sy;
    const width = Math.min(getMenuWidth(r.width / sx, scale), host.clientWidth - 16);
    const left = Math.max(8, Math.min((r.right - bounds.left) / sx - width, host.clientWidth - width - 8));
    const below = Math.max(0, host.clientHeight - anchorBottom - 6 * scale - 8);
    const above = Math.max(0, anchorTop - 6 * scale - 8);
    const placeAbove = below < 360 * scale && above > below;
    placement = {
      above: placeAbove,
      style: {
        position: 'fixed', left: `${left}px`, width: `${width}px`,
        ...(placeAbove ? { bottom: `${host.clientHeight - anchorTop + 6 * scale}px` } : { top: `${anchorBottom + 6 * scale}px` }),
        maxHeight: `${Math.max(1, Math.min(360 * scale, placeAbove ? above : below))}px`,
      },
    };
  }
  menuStyle.value = {
    ...placement.style,
    '--dd-accent': colorVar(),
    '--dd-popup-font-size': `${14 * scale * appearance.size / 100}px`,
    '--dd-popup-menu-padding': `${5 * scale}px`,
    '--dd-popup-menu-gap': `${2 * scale}px`,
    '--dd-popup-menu-radius': `${10 * scale}px`,
    '--dd-popup-option-py': `${11 * scale}px`,
    '--dd-popup-option-px': `${12 * scale}px`,
    '--dd-popup-option-gap': `${8 * scale}px`,
    '--dd-popup-option-radius': `${8 * scale}px`,
    '--dd-popup-sub-gap': `${6 * scale}px`,
    '--dd-popup-icon-size': `${14 * scale}px`,
    '--dd-popup-enter-offset': `${4 * scale}px`,
  };
    // 向上：bottom = 视口底 - trigger顶 + 6
}

function toggle(event?: MouseEvent) {
  const power = captureKeyFeedbackActivationPower(event);
  if (open.value) closeMenuFromInput(power);
  else openMenu(false, power);
}

defineExpose({ openMenu, closeMenu, toggle });

function select(i: number, power: FeedbackPower, menu: HTMLElement | null | undefined) {
  if (!ownsMenu(menu)) return;
  const o = props.options[i];
  if (!o || o.disabled) return;
  if (props.commit) {
    const origin = sameKeyFeedbackScope(power, feedbackOpenPower) ? power : null;
    closeMenu();
    restoreTriggerFocus();
    if (o.value === props.modelValue && !props.retryCurrent) return;
    const generation = feedbackOpenGeneration;
    let unacknowledged = !!origin;
    void props.commit(o.value, () => {
      if (!unacknowledged) return;
      unacknowledged = false;
      void nextTick(() => {
        const target = triggerEl.value;
        if (generation === feedbackOpenGeneration && props.modelValue === o.value && availableTrigger(target) && gamepadTargetInCurrentLayer(target)) {
          sendKeyFeedback(props.selectionCue ?? 'DefaultOk', target, origin);
        }
      });
    });
    return;
  }
  closeMenuFromInput(power);
  restoreTriggerFocus();
  emit('update:modelValue', o.value);
  emit('change', o.value);
}

function focusedOptionIndex(menu: HTMLElement): number | undefined {
  const active = (menu.getRootNode() as Document | ShadowRoot).activeElement;
  if (active instanceof HTMLElement && active.parentElement === menu && active.dataset.ddIndex !== undefined) {
    return Number(active.dataset.ddIndex);
  }
}

// A policy refresh can disable or remove the focused option. Before the
// browser drops focus to body, anchor it on the listbox, not a different
// action that a queued Enter could accidentally select.
watch(() => open.value ? props.options.map(o => [o.value, o.disabled] as const) : null, (next, prior) => {
  const menu = menuEl.value;
  if (!next || !prior || !menu) return;
  const index = focusedOptionIndex(menu);
  if (index === undefined || !prior[index]) return;
  const option = next.find(([value]) => value === prior[index][0]);
  if ((!option || option[1]) && ownsMenu(menu)) menu.focus({ preventScroll: true });
});

function move(dir: 1 | -1, gamepad = false) {
  const menu = menuEl.value;
  if (!ownsMenu(menu)) return;
  const n = props.options.length;
  if (n === 0) return; // 选项为空：不导航，避免除零/越界（2026-08-05 修复）
  // 选项列表在打开期间可能被父组件改短：先钳到合法范围再取模，避免指向陈旧下标
  // Pointer hover can change the highlight while the controller still owns focus.
  const anchor = focusedOptionIndex(menu) ?? highlight.value;
  let i = anchor < 0 ? (dir === 1 ? n - 1 : 0) : Math.min(n - 1, anchor);
  for (let k = 0; k < n; k++) {
    i = (i + dir + n) % n;
    if (!props.options[i].disabled) break;
  }
  if (props.options[i].disabled) return;
  highlight.value = i;
  const el = menu.querySelectorAll<HTMLElement>('.dd-option')[i];
  if (el) {
    const root = menu.getRootNode() as Document | ShadowRoot;
    const before = root.activeElement;
    focusGamepadElement(el);
    if (gamepad && before !== el && root.activeElement === el) {
      const power = captureKeyFeedbackGamepadPower();
      if (power && ownsMenu(menu) && isControlAvailable(el)) sendKeyFeedback('BasicNav', triggerEl.value, power);
    }
  }
}

function onTriggerKey(e: KeyboardEvent) {
  if (props.disabled) return;
  if (e.key === 'Escape' && open.value) {
    if (!closeMenuFromInput(captureKeyFeedbackActivationPower(e))) return;
    e.preventDefault();
    restoreTriggerFocus();
    return;
  }
  if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    // Holding activation across trigger/list focus changes is one press.
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) return;
    openMenu(true, captureKeyFeedbackActivationPower(e));
    if (e.key === 'ArrowDown') nextTick(() => move(1));
    else if (e.key === 'ArrowUp') nextTick(() => move(-1));
  }
}

function onMenuKey(e: KeyboardEvent) {
  const menu = e.currentTarget as HTMLElement;
  if (!ownsMenu(menu)) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (closeMenuFromInput(captureKeyFeedbackActivationPower(e))) restoreTriggerFocus();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    move(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    move(-1);
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (e.repeat) return;
    const index = focusedOptionIndex(menu);
    if (index !== undefined) select(index, captureKeyFeedbackActivationPower(e), menu);
  }
}

// ── 手柄 B 键：菜单打开时拦截返回，关闭菜单并把焦点交还触发器 ──
function onGpBack(e: Event) {
  if (e.target === triggerEl.value && !e.defaultPrevented && closeMenuFromInput(captureKeyFeedbackGamepadPower())) {
    e.preventDefault();
    restoreTriggerFocus();
  }
}
// 点击外部关闭（弹层已 teleport 到 body，故需同时判断 rootEl 与 menuEl）
function onDocPointer(e: PointerEvent) {
  if (!open.value) return;
  const t = e.target as Node;
  if ((rootEl.value && rootEl.value.contains(t)) || (menuEl.value && menuEl.value.contains(t))) return;
  closeMenu();
}
// 滚动关闭（避免错位；排除菜单自身 scrollIntoView 引发的滚动事件——根因：高亮最后一项时
// scrollIntoView 触发 window scroll → 旧逻辑立即 closeMenu → 用户看到菜单闪现即消失 = "卡死"）
function onScroll(e: Event) {
  if (!open.value) return;
  const t = e.target as HTMLElement;
  if (menuEl.value && menuEl.value.contains(t)) return;
  // Only an ancestor scroll can move this anchor; independent marquees cannot.
  if (t instanceof HTMLElement && rootEl.value && !t.contains(rootEl.value)) return;
  // A controller focus move can queue the owner's scroll event immediately
  // before A opens this popup. Keep the focused menu attached to its anchor.
  if (t instanceof HTMLElement && rootEl.value && t.contains(rootEl.value)
      && menuEl.value?.contains(document.activeElement)) {
    computePosition();
    return;
  }
  closeMenu();
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', closeMenu);
  window.addEventListener('orientationchange', closeMenu);
  window.addEventListener('ipc:window.resized', closeMenu);
});
onBeforeUnmount(() => {
  closeMenu();
  document.removeEventListener('pointerdown', onDocPointer);
  window.removeEventListener('scroll', onScroll, true);
  window.removeEventListener('resize', closeMenu);
  window.removeEventListener('orientationchange', closeMenu);
  window.removeEventListener('ipc:window.resized', closeMenu);
});

// ── 手柄 A：打开菜单（与鼠标点击一致），不再顺序轮转档位 ──
function onGpOpen(e: Event) {
  if (props.disabled || open.value) return;
  e.preventDefault();
  openMenu(true, captureKeyFeedbackGamepadPower());
}
// ── 手柄上下导航（来自引擎 gp:dropdown-nav）：在菜单项内移动高亮并聚焦 ──
function onGpNav(e: Event) {
  const dir = (e as CustomEvent<{ dir: number }>).detail?.dir;
  if (dir !== 1 && dir !== -1) return;
  move(dir, true);
}
</script>

<template>
  <div
    ref="rootEl"
    class="dd"
    :class="[`dd-${color ?? 'accent'}`, { 'dd-open': open, 'dd-disabled': disabled }]"
    :style="width ? { width } : undefined"
    :data-key-feedback-silent="navigationFeedbackOnly ? 'navigation-only' : undefined"
    data-gp-dropdown
    @pointerdown.stop
    @gp:dropdown-open="onGpOpen"
    @gp:dropdown-nav="onGpNav"
    @gp:dropdown-back="onGpBack"
  >
    <button
      ref="triggerEl"
      type="button"
      class="dd-trigger"
      data-gp-dropdown
      :aria-label="ariaLabel"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :aria-controls="open ? menuId : undefined"
      :data-gp-row="gpRow"
      :data-gp-col="gpCol"
      @click="toggle"
      @keydown="onTriggerKey"
    >
      <slot name="trigger">
      <span class="dd-value" :class="{ 'dd-placeholder': options.findIndex((o) => o.value === modelValue) < 0 }">
        <span class="dd-selected-label">{{ selectedLabel }}</span>
        <span v-if="showSelectedSub && selectedSub" class="dd-selected-sub">{{ selectedSub }}</span>
      </span>
      </slot>
      <svg class="dd-caret" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>

    <Teleport :to="teleportTo || 'body'">
      <Transition name="dd-pop">
        <div
          v-if="open"
          ref="menuEl"
          :id="menuId"
          :class="['dd-menu', popupClass]"
          :style="menuStyle"
          :data-key-feedback-silent="navigationFeedbackOnly ? 'navigation-only' : undefined"
          role="listbox"
          data-gp-dropdown-menu
          tabindex="-1"
          @keydown="onMenuKey"
        >
          <template v-for="(o, i) in options" :key="String(o.value)">
          <div v-if="o.group && (i === 0 || options[i - 1].group !== o.group)" class="dd-group-heading" role="presentation">{{ o.group }}</div>
          <button
            type="button"
            class="dd-option"
            :class="{ 'dd-opt-selected': o.value === modelValue, 'dd-opt-disabled': o.disabled, 'dd-opt-muted': o.muted }"
            :data-hl="i === highlight"
            :data-dd-index="i"
            role="option"
            :aria-selected="o.value === modelValue"
            :disabled="o.disabled"
            :aria-disabled="o.disabled || undefined"
            @mouseenter="!o.disabled && (highlight = i)"
            @click="select(i, captureKeyFeedbackActivationPower($event), ($event.currentTarget as HTMLElement).parentElement)"
          >
            <span class="dd-opt-label">
              <span v-if="o.groupNumber" aria-hidden="true">{{ o.groupNumber }}. </span>{{ o.label }}
              <span v-if="o.sub" class="dd-opt-sub">{{ o.sub }}</span>
            </span>
            <svg v-if="o.value === modelValue" class="dd-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          </template>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.dd {
  position: relative;
  display: inline-block;
  width: 100%;
  --dd-accent: var(--accent);
}
.dd-dc { --dd-accent: var(--dc-accent); }
.dd-ac { --dd-accent: var(--accent); }

.dd-trigger {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: var(--btn-py) var(--btn-px);
  min-height: var(--btn-min-h);
  background: var(--bg-input);
  color: var(--text);
  border: 1px solid #2a3342;
  border-radius: var(--radius-ctrl);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s, box-shadow 0.12s;
}
.dd-trigger:hover:not(:disabled) {
  border-color: #3a4658;
  background: #1f2937;
}
.dd-trigger:focus-visible {
  outline: none;
  border-color: var(--dd-accent);
  box-shadow: 0 0 0 2px rgba(46, 166, 255, 0.25);
}
.dd-trigger:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dd-value {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  white-space: nowrap;
}
.dd-selected-label { flex: 0 0 auto; }
.dd-selected-sub {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-dim);
  font-size: 11px;
}
.dd-placeholder {
  color: var(--text-dim);
}
.dd-caret {
  flex: 0 0 auto;
  color: var(--text-dim);
  transition: transform 0.18s ease;
}
.dd-open .dd-caret {
  transform: rotate(180deg);
  color: var(--dd-accent);
}

.dd-menu {
  /* Menus are teleported to body. Keep them above in-app full-screen
     bubbles (the shortcut editor is z-index 1100) so the highlighted option
     is actually visible and remains clickable. */
  z-index: 1300;
  background: #161d29;
  border: 1px solid #2a3342;
  border-radius: var(--dd-popup-menu-radius, 10px);
  padding: var(--dd-popup-menu-padding, 5px);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
  max-height: 360px;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: var(--dd-popup-menu-gap, 2px);
}
.dd-group-heading {
  margin-top: var(--dd-popup-menu-padding, 5px);
  padding: .5em var(--dd-popup-option-px, 12px) .35em;
  border-top: 1px solid rgba(225, 233, 242, .13);
  color: var(--text-dim);
  font-size: calc(var(--dd-popup-font-size, 14px) * .78);
  line-height: 1.4;
  letter-spacing: .08em;
  pointer-events: none;
}
.dd-group-heading:first-child { margin-top: 0; border-top: 0; padding-top: .25em; }
.dd-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--dd-popup-option-gap, 8px);
  width: 100%;
  padding: var(--dd-popup-option-py, 11px) var(--dd-popup-option-px, 12px);
  background: transparent;
  border: none;
  border-radius: var(--dd-popup-option-radius, var(--radius-ctrl));
  color: var(--text);
  font-size: var(--dd-popup-font-size, 14px);
  line-height: var(--btn-line-height);
  font-family: inherit;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  transition: background 0.1s, color 0.1s;
}
.dd-option[data-hl='true'] {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-input));
}
.dd-opt-selected {
  color: var(--dd-accent);
  font-weight: 600;
}
.dd-opt-sub {
  display: inline;
  font-size: inherit;
  font-weight: 400;
  color: var(--text-dim);
  margin-left: var(--dd-popup-sub-gap, 6px);
  white-space: nowrap;
}
.dd-opt-label {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dd-opt-disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.dd-check {
  flex: 0 0 auto;
  width: var(--dd-popup-icon-size, 14px);
  height: var(--dd-popup-icon-size, 14px);
  color: var(--dd-accent);
}

/* 弹出动画 */
.dd-pop-enter-active,
.dd-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}
.dd-pop-enter-from,
.dd-pop-leave-to {
  opacity: 0;
  transform: translateY(calc(-1 * var(--dd-popup-enter-offset, 4px)));
}
.dd-option.dd-opt-muted .dd-opt-label {color:var(--text-dim)}
</style>
