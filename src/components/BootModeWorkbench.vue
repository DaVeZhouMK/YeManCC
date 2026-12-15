<script setup lang="ts">
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { createSimulationEditorWidth } from '@/bridge/simulationEditorWidth';
import { captureKeyFeedbackAction, captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { equalSettingsDocuments } from '../bridge/settingsBaseline';
import BootModePreview from './BootModePreview.vue';
import '@/styles/bootModeGlow.css';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import InlineIcon from './InlineIcon.vue';
import BootModeFields from './BootModeFields.vue';
import { windowApi } from '@/bridge/api';
import { isNativeRuntime } from '@/bridge/ipc';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, isGamepadFocusCandidate, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';
import { BOOT_MODE_IDS, BOOT_MODE_LABELS, BOOT_MODE_CATEGORIES, cloneBootValue, previewBootMode, bootGlobalModuleUnresolved, adoptBootGlobalModule, setBootModeModuleScope, sameBootModeEditableContent, type BootModeDocument, type BootModeSnapshot, type BootModeId, type BootModeCategory, type BootModeModule, type BootConfig } from '@/bridge/bootModeModel';
import type { BootDeviceCapabilities } from '@/bridge/bootModeModel';

const props = withDefaults(defineProps<{
  document: BootModeDocument; initialMode: BootModeId; baseline?: BootModeSnapshot;
  support: BootDeviceCapabilities; apps: Array<{ name: string; path: string }>;
  active?: boolean; saving?: boolean; saveReceipt?: number; error?: string; externalModal?: boolean; returnFocus?: HTMLElement | null;
  openFeedback?: KeyFeedbackScope | null;
}>(), { active: true, saving: false, saveReceipt: 0, error: '', externalModal: false });
const emit = defineEmits<{
  (event: 'save', document: BootModeDocument, origin: BootModeDocument): void;
  (event: 'category-change', category: BootModeCategory): void;
  (event: 'close'): void;
  (event: 'minimize'): void;
  (event: 'shared-apps', activation: MouseEvent): void;
}>();
const draft = ref(cloneBootValue(props.document));
const selected = ref(props.initialMode), category = ref<BootModeCategory>('performance');
const notice = ref(''), supportDialog = ref('');
const confirmation = ref<'discard' | 'baseline' | 'preset' | 'replace' | ''>('');
const sceneName = ref(''), scenePreset = ref('');
const root = ref<HTMLElement | null>(null), dialog = ref<HTMLElement | null>(null), scroll = ref<HTMLElement | null>(null);
const initialGlobal = cloneBootValue(props.document.global);
const initialUnresolvedGlobal = props.document.unresolvedGlobal ? [...props.document.unresolvedGlobal] : undefined;
const snapshot = computed(() => previewBootMode(draft.value, selected.value, props.baseline || props.document.global));
const editableModules = computed(() => selected.value === 'global' ? draft.value.global : draft.value.scenes[selected.value].overrides);
const currentCategory = computed(() => BOOT_MODE_CATEGORIES.find(item => item.id === category.value)!);
const dirty = computed(() => !equalSettingsDocuments(draft.value, props.document));
const blocked = computed(() => props.saving || props.externalModal);
const localModal = computed(() => !!supportDialog.value || !!confirmation.value);
const workbenchFeedback = createPopupKeyFeedback(), dialogFeedback = createPopupKeyFeedback();
let dialogOrigin: KeyFeedbackScope | null = null;
let dialogOpener: HTMLElement | null = null;
const own = (module: BootModeModule) => selected.value === 'global' || !!draft.value.scenes[selected.value].overrides[module];
const readOnly = (module: BootModeModule) => !own(module) || selected.value === 'global' && bootGlobalModuleUnresolved(draft.value, module);
const presetOptions = computed(() => Object.keys(draft.value.presets[selected.value] || {}).map(value => ({ value, label: value })));
const names: Record<BootModeModule, string> = { performance: '性能调度', charge: '充电限制', input: '手柄与鼠标', gyro: '陀螺仪', touch: '触摸板与屏幕按键', audioOptimization: '掌机音质优化 · FxSound', frameGeneration: '小黄鸭 · 缩放插帧', softwareLaunch: '自定义软件联动', steamAppearance: 'Steam 大屏美化', steamWallpaper: 'Steam 动态壁纸', steamDecky: 'Decky', monitor: '性能监控', display: '屏幕与显示', background: 'YMCC 界面外观' };
const supportKeys: Partial<Record<BootModeModule, keyof BootDeviceCapabilities>> = { performance: 'performance', charge: 'charge', gyro: 'gyro' };
function warning(module: BootModeModule) {
  const key = supportKeys[module];
  if (!key) return null;
  const info = props.support[key];
  if (module === 'charge' && info?.state === 'supported' && snapshot.value.charge.enabled && info.choices?.length && !info.choices.includes(Number(snapshot.value.charge.limit)))
    return { label: '档位不支持', reason: '设备提供 ' + info.choices.map(n => n + '%').join('、') };
  if (info?.state === 'supported') return null;
  return { label: info?.state === 'unsupported' ? '不支持' : '支持待确认', reason: info?.reason || '设备能力尚未确认' };
}
function update(module: BootModeModule, value: BootConfig) {
  if (blocked.value || readOnly(module)) return;
  editableModules.value[module] = cloneBootValue(value);
}
function scope(module: BootModeModule, value: boolean) {
  if (!blocked.value) setBootModeModuleScope(draft.value, selected.value, module, value, props.baseline);
}
function changeScope(event: MouseEvent, module: BootModeModule, value: boolean) {
  return feedbackOnChange(event, 'switch', value, () => own(module), () => scope(module, value));
}
function adoptGlobal(module: BootModeModule, event: MouseEvent) {
  const host = root.value, target = event.currentTarget;
  if (!host || !props.active || disposed || blocked.value || localModal.value || selected.value !== 'global' ||
      !bootGlobalModuleUnresolved(draft.value, module) || topGamepadModal(document) !== host || openGamepadDropdown(host) ||
      !(target instanceof HTMLElement) || !host.contains(target) || !isControlAvailable(target)) return;
  const confirm = captureKeyFeedbackAction(event);
  try { adoptBootGlobalModule(draft.value, module, snapshot.value[module]); }
  catch (e) { notice.value = e instanceof Error ? e.message : String(e); return; }
  if (!bootGlobalModuleUnresolved(draft.value, module)) confirm?.();
  notice.value = names[module] + '已确认为全局草稿，请保存更改。';
  void nextTick(() => {
    const article = root.value?.querySelector<HTMLElement>('[data-boot-module="' + module + '"]');
    const field = article?.querySelector<HTMLElement>('input[type="range"]:not(:disabled)') ||
      article?.querySelector<HTMLElement>('input:not(:disabled), .dd-trigger:not(:disabled), .ymcc-switch:not(:disabled)');
    if (props.active && !disposed && field) focusGamepadElement(field);
  });
}
function changeCategory(value: BootModeCategory) {
  category.value = value;
  void nextTick(() => { if (scroll.value) scroll.value.scrollTop = 0; });
}
watch(category, value => emit('category-change', value), { immediate: true });
watch(selected, () => { scenePreset.value = ''; sceneName.value = ''; notice.value = ''; if (scroll.value) scroll.value.scrollTop = 0; });
// A successful save supplies the normalized document and its new revision.
// Replacing the draft here makes the next save use that revision as well.
let saveRequested = false, observedSaveReceipt = props.saveReceipt, draftSource = cloneBootValue(props.document);
let saveOrigin: KeyFeedbackScope | null = null;
watch(() => props.document, (value, previous) => {
  const savedByThisEditor = saveRequested && props.saveReceipt !== observedSaveReceipt;
  observedSaveReceipt = props.saveReceipt;
  // A second editor can commit exactly our draft with a newer revision or
  // startup receipt. Only a full match of all editable fields settles it.
  if (savedByThisEditor || equalSettingsDocuments(draft.value, previous) || sameBootModeEditableContent(value, draft.value)) {
    if (!props.active) { emit('close'); return; }
    draft.value = cloneBootValue(value);
    draftSource = cloneBootValue(value);
    notice.value = '';
    if (savedByThisEditor) {
      notice.value = draft.value.unresolvedGlobal?.length
        ? '预设已保存；待确认的全局栏目没有被当前模式值覆盖。'
        : '预设已保存，重启后生效；开机模式可在主面板选择。';
      const origin = saveOrigin;
      saveOrigin = null;
      saveRequested = false;
      const target = root.value;
      if (origin && props.active && !blocked.value && !localModal.value && target?.getClientRects().length && getComputedStyle(target).visibility === 'visible') {
        sendKeyFeedback('DefaultOk', target, origin);
      }
    }
    return;
  }
  // Compare to the content this draft was based on. A later metadata-only
  // refresh cannot make an earlier external content conflict safe to save.
  if (sameBootModeEditableContent(value, draftSource)) {
    const updated = cloneBootValue(value);
    if (draft.value.unresolvedGlobal) updated.unresolvedGlobal = cloneBootValue(draft.value.unresolvedGlobal);
    else delete updated.unresolvedGlobal;
    draft.value = { ...updated, global: draft.value.global, scenes: draft.value.scenes, presets: draft.value.presets };
    draftSource = cloneBootValue(value);
  } else notice.value = '配置已在外部更新，草稿已保留。要载入最新配置，请选择「返回」并放弃草稿，再打开编辑器。';
});
watch(() => props.saving, value => { if (!value && props.error) { saveRequested = false; saveOrigin = null; } });
function save(event: MouseEvent) {
  if (blocked.value || !dirty.value) return;
  saveRequested = true;
  saveOrigin = captureKeyFeedbackPopupActivation(event);
  emit('save', cloneBootValue(draft.value), cloneBootValue(draftSource));
}
function requestClose(origin: KeyFeedbackScope | null, opener: HTMLElement | null) {
  if (blocked.value) return;
  if (dirty.value) {
    dialogOrigin = origin; dialogOpener = opener;
    confirmation.value = 'discard';
  } else {
    workbenchFeedback.close(true, origin);
    emit('close');
  }
}
function clickClose(event: MouseEvent) {
  requestClose(captureKeyFeedbackPopupActivation(event), event.currentTarget as HTMLElement);
}
function minimize(event: MouseEvent) {
  if (blocked.value) return;
  workbenchFeedback.close(true, captureKeyFeedbackPopupActivation(event));
  // Only a pending draft should reopen on the previous editor tab.
  if (dirty.value) emit('minimize');
  else emit('close');
}
function showLocal(event: MouseEvent, kind: 'support' | 'baseline', reason = '') {
  if (blocked.value || localModal.value) return;
  dialogOrigin = captureKeyFeedbackPopupActivation(event);
  dialogOpener = event.currentTarget as HTMLElement;
  if (kind === 'support') supportDialog.value = reason;
  else confirmation.value = 'baseline';
}
function cancelLocal(origin: KeyFeedbackScope | null) {
  dialogFeedback.close(true, origin);
  supportDialog.value = ''; confirmation.value = '';
}
function clickCancel(event: MouseEvent) {
  cancelLocal(captureKeyFeedbackPopupActivation(event));
}
function saveScene() {
  const name = sceneName.value.trim();
  if (blocked.value || !name) return;
  if (['__proto__', 'prototype', 'constructor'].includes(name)) { notice.value = '请使用其他预设名称。'; return; }
  const entries = draft.value.presets[selected.value] || {};
  if (Object.prototype.hasOwnProperty.call(entries, name) && confirmation.value !== 'replace') { confirmation.value = 'replace'; return; }
  if (!Object.prototype.hasOwnProperty.call(entries, name) && Object.keys(entries).length >= 30) { notice.value = '每个模式最多保存 30 个场景预设，请覆盖已有名称。'; return; }
  const savedModules = selected.value === 'global' ? Object.fromEntries(Object.entries(draft.value.global)
    .filter(([module]) => !bootGlobalModuleUnresolved(draft.value, module as BootModeModule))) : draft.value.scenes[selected.value].overrides;
  const remembered = selected.value === 'global' ? undefined : draft.value.scenes[selected.value].rememberedOverrides;
  draft.value.presets[selected.value] = { ...entries, [name]: { name, overrides: cloneBootValue(savedModules),
    ...(remembered ? { rememberedOverrides: cloneBootValue(remembered) } : {}) } };
  scenePreset.value = name; sceneName.value = ''; notice.value = '整套场景及各模块的跟随关系已加入草稿，请保存更改。';
}
function restoreScene() {
  const preset = draft.value.presets[selected.value]?.[scenePreset.value];
  if (!preset || blocked.value) return;
  if (selected.value === 'global') {
    for (const [module, value] of Object.entries(preset.overrides)) {
      if (Object.keys(value!).length) adoptBootGlobalModule(draft.value, module as BootModeModule, value!);
      else draft.value.global[module as BootModeModule] = cloneBootValue(value!);
    }
  }
  else draft.value.scenes[selected.value] = cloneBootValue(preset);
  notice.value = '已恢复场景预设到草稿，请保存更改。';
}
function confirm() {
  const action = confirmation.value;
  if (action === 'discard') { emit('close'); return; }
  if (action === 'baseline') {
    draft.value.global = cloneBootValue(initialGlobal);
    if (initialUnresolvedGlobal) draft.value.unresolvedGlobal = [...initialUnresolvedGlobal];
    else delete draft.value.unresolvedGlobal;
    notice.value = '已恢复本次载入的全局配置到草稿，请保存更改。';
  }
  if (action === 'preset') restoreScene();
  if (action === 'replace') saveScene();
  confirmation.value = '';
}
function confirmLocal(event: MouseEvent) {
  if (blocked.value || !confirmation.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const discardsWorkbench = confirmation.value === 'discard';
  dialogFeedback.close(false);
  if (discardsWorkbench) workbenchFeedback.close(false);
  sendKeyFeedback('DefaultOk', event.currentTarget as HTMLElement, origin);
  confirm();
}
let originalFocus: HTMLElement | null = null, modalFocus: HTMLElement | null = null, disposed = false;
const widthOwner = 'boot-mode-editor-' + Date.now() + '-' + Math.random().toString(36).slice(2);
const ownsMainWidth = isNativeRuntime && !/[?&]__ymccChild=\d+/.test(window.location.hash);
const widthWanted = () => ownsMainWidth && !disposed && props.active;
let stopWidthPower: (() => void) | undefined;
const reconcileWidth = createSimulationEditorWidth(
  () => widthWanted() ? captureSharedPowerPublicationPermit() : null,
  async permit => {
    try {
      const result = await windowApi.controllerEditorWidth(widthOwner, true, 2, permit);
      if (!result.ok && widthWanted() && permit.current()) notice.value = '窗口未能加宽，仍可编辑。';
      return result;
    } catch {
      if (widthWanted() && permit.current()) notice.value = '窗口宽度调整失败，仍可编辑。';
      return { ok: false };
    }
  }, () => windowApi.controllerEditorWidth(widthOwner, false),
);
function syncWidth() {
  if (widthWanted()) {
    const reconcile = () => { void reconcileWidth(); };
    stopWidthPower ??= onSharedPowerLifecycle(reconcile, { observeSuspendSerial: true, observeNotificationSequence: true,
      observePublicationRevision: true, onReadyRecheck: reconcile });
  } else {
    stopWidthPower?.();
    stopWidthPower = undefined;
  }
  void reconcileWidth();
}
const focusable = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';
function restoreFocus(target: HTMLElement | null) {
  void nextTick(() => { if (target?.isConnected && !target.closest('[inert]')) focusGamepadElement(target); });
}
watch(() => props.active, async value => {
  syncWidth();
  if (value) {
    const origin = props.openFeedback ?? null;
    originalFocus = props.returnFocus || document.activeElement as HTMLElement;
    await nextTick();
    if (!props.active || disposed) return;
    workbenchFeedback.show(root.value, origin);
    focusGamepadElement(root.value?.querySelector('[data-boot-close]') || null);
  } else {
    workbenchFeedback.close(false); dialogFeedback.close(false);
    restoreFocus(originalFocus);
  }
}, { immediate: true });
watch([localModal, () => props.externalModal], async ([local, external], previous) => {
  const wasBlocked = previous?.some(Boolean);
  if (local || external) {
    if (!wasBlocked) modalFocus = (local ? dialogOpener : null) ?? document.activeElement as HTMLElement;
    if (local) {
      const origin = dialogOrigin;
      await nextTick();
      if (!props.active || disposed || !localModal.value || props.externalModal) return;
      dialogFeedback.show(dialog.value, origin);
      focusGamepadElement(dialog.value?.querySelector(focusable) || null);
    }
  } else if (props.active && previous?.[0]) restoreFocus(modalFocus);
});
function back(event: Event) {
  if (!props.active || props.externalModal || event.defaultPrevented) return;
  if (root.value?.querySelector('[aria-expanded="true"][aria-haspopup="listbox"]')) return;
  event.preventDefault();
  const origin = event instanceof KeyboardEvent ? captureKeyFeedbackActivationPower(event) : captureKeyFeedbackGamepadPower();
  if (localModal.value) cancelLocal(origin);
  else requestClose(origin, document.activeElement as HTMLElement);
}
function keydown(event: KeyboardEvent) {
  if (!props.active || props.externalModal || event.defaultPrevented) return;
  if (root.value?.querySelector('[aria-expanded="true"][aria-haspopup="listbox"]')) return;
  if (event.key === 'Escape') { back(event); return; }
  if (event.key !== 'Tab') return;
  const owner = localModal.value ? dialog.value : root.value;
  const controls = Array.from(owner?.querySelectorAll<HTMLElement>(focusable) || []).filter(el => !el.closest('[inert], [hidden]') && el.getClientRects().length);
  if (!controls.length) return;
  const index = controls.indexOf(document.activeElement as HTMLElement);
  if (index < 0 || (!event.shiftKey && index === controls.length - 1) || (event.shiftKey && index === 0)) {
    event.preventDefault(); focusGamepadElement(controls[event.shiftKey ? controls.length - 1 : 0]);
  }
}
// Only the category rail and its active fields opt into this local row map.
// The shared engine still owns dropdowns, range editing and all other commands.
const rememberedFields = new Map<string, HTMLElement>();
const fieldMemoryKey = () => selected.value + ':' + category.value;
function admittedControl(el: HTMLElement): boolean {
  return !el.matches('[tabindex="-1"]') && isGamepadFocusCandidate(el);
}
function fieldRows() {
  const items = Array.from(scroll.value?.querySelectorAll<HTMLElement>(focusable) || [])
    .filter(admittedControl).map(el => {
      const rect = el.getBoundingClientRect(), field = el.closest('.boot-field');
      return { el, x: rect.left + rect.width / 2, y: field?.getBoundingClientRect().top ?? rect.top + rect.height / 2 };
    }).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Array<typeof items> = [];
  for (const item of items) {
    let row = rows[rows.length - 1];
    if (!row || Math.abs(item.y - row[0].y) > 12) rows.push(row = []);
    row.push(item);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}
function rememberField(event: FocusEvent) {
  if (event.target instanceof HTMLElement && event.target.matches(focusable))
    rememberedFields.set(fieldMemoryKey(), event.target);
}
function enterCategoryFields() {
  const remembered = rememberedFields.get(fieldMemoryKey());
  const target = remembered?.isConnected && scroll.value?.contains(remembered) && admittedControl(remembered)
    ? remembered : fieldRows()[0]?.[0]?.el;
  if (target) focusGamepadElement(target);
}
function ownsCategoryNavigation(host: HTMLElement): boolean {
  return !disposed && props.active && !blocked.value && !localModal.value && root.value === host &&
    topGamepadModal(document) === host && !openGamepadDropdown(host);
}
function categoryNavigation(event: Event) {
  if (event.defaultPrevented) return;
  const action = (event as CustomEvent<{ action?: string }>).detail?.action;
  if (!action || !['nav-left', 'nav-right', 'nav-up', 'nav-down'].includes(action)) return;
  const host = root.value, active = document.activeElement;
  if (!host || !(active instanceof HTMLElement) || !host.contains(active) || !admittedControl(active) || !ownsCategoryNavigation(host)) return;
  if (active.matches('input[type="range"][data-boot-slider-editing]')) return;
  const rail = active.closest<HTMLElement>('[data-boot-category]');
  if (rail) {
    const buttons = Array.from(host.querySelectorAll<HTMLElement>('[data-boot-category]')).filter(admittedControl);
    const index = buttons.indexOf(rail);
    if (index < 0) return;
    if (action === 'nav-up' && index === 0) return; // Keep the header reachable.
    event.preventDefault();
    if (action === 'nav-right') {
      const id = rail.dataset.bootCategory as BootModeCategory;
      if (id === category.value) enterCategoryFields();
      else {
        const power = captureKeyFeedbackGamepadPower();
        const mode = selected.value;
        changeCategory(id);
        if (power && category.value === id) sendKeyFeedback('InnerTabs', rail, power);
        // The category change owns the cue, not the deferred focus placement.
        void nextTick(() => {
          if (document.activeElement === active && selected.value === mode && category.value === id &&
              ownsCategoryNavigation(host) && admittedControl(rail)) enterCategoryFields();
        });
      }
    } else if (action === 'nav-up' || action === 'nav-down') {
      const next = buttons[index + (action === 'nav-up' ? -1 : 1)];
      if (next) focusGamepadElement(next);
    }
    return;
  }
  if (!scroll.value?.contains(active)) return;
  const rows = fieldRows(), rowIndex = rows.findIndex(row => row.some(item => item.el === active));
  if (rowIndex < 0) return;
  const row = rows[rowIndex], column = row.findIndex(item => item.el === active);
  let target: HTMLElement | undefined;
  if (action === 'nav-left' || action === 'nav-right') {
    target = row[column + (action === 'nav-left' ? -1 : 1)]?.el;
    if (!target && action === 'nav-left') {
      rememberedFields.set(fieldMemoryKey(), active);
      target = host.querySelector<HTMLElement>('[data-boot-category="' + category.value + '"]') || undefined;
    }
  } else {
    const next = rows[rowIndex + (action === 'nav-up' ? -1 : 1)];
    if (next) target = [...next].sort((a, b) => Math.abs(a.x - row[column].x) - Math.abs(b.x - row[column].x))[0]?.el;
    else if (action === 'nav-up') return; // The first row may return to the header.
  }
  event.preventDefault(); // A row edge stays put instead of taking a diagonal fallback.
  if (target) focusGamepadElement(target);
}
window.addEventListener('gp:page-command', categoryNavigation);
window.addEventListener('ipc:gamepad-back', back);
window.addEventListener('keydown', keydown);
onBeforeUnmount(() => {
  disposed = true; rememberedFields.clear(); window.removeEventListener('gp:page-command', categoryNavigation); window.removeEventListener('ipc:gamepad-back', back); window.removeEventListener('keydown', keydown);
  workbenchFeedback.close(false); dialogFeedback.close(false);
  syncWidth(); if (props.active) restoreFocus(originalFocus);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="active" ref="root" class="boot-workbench-overlay" :data-gp-modal="externalModal ? undefined : 'boot-mode-workbench'" data-gp-scope="boot-mode-workbench" data-gp-spatial="nearest" data-performance-editor-scale="1" :inert="externalModal || undefined">
      <section class="boot-workbench" role="dialog" aria-modal="true" aria-label="开机模式配置工作台" :inert="localModal || undefined">
<header class="boot-workbench-top preview-editor-header">
    <div class="preview-editor-title"><small>开机模式</small><h2>编辑配置</h2></div>
    <div role="group" class="boot-mode-strip preview-editor-modes preview-modes-inline" aria-label="编辑模式选择">
  <button v-for="id in BOOT_MODE_IDS" :key="id" :data-preview-mode="id" :aria-label="'编辑' + BOOT_MODE_LABELS[id]" :aria-pressed="selected === id" :disabled="blocked" data-key-feedback-own-cue @click="feedbackOnChange($event, 'InnerTabs', id, () => selected, () => { selected = id; })">
    <span class="preview-mode-icon" aria-hidden="true"><img v-if="id === 'xbox'" class="boot-xbox-icon" src="/boot-modes/xbox.svg" alt=""><span v-else-if="id === 'global'" class="inline-icon boot-windows-icon"><svg viewBox="0 0 24 24" width="1em" height="1em"><path fill="currentColor" d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z"/></svg></span><InlineIcon v-else name="steam"/></span>
    <strong><span>{{ ({global:'全局',xbox:'Xbox',steam:'Steam','xbox-steam':'Steam'})[id] }}</span><em v-if="id === 'steam'">Windows</em><em v-else-if="id === 'xbox-steam'">Xbox全屏</em></strong>
  </button>
</div>
    <div class="preview-editor-actions"><button v-if="selected === 'global'" :disabled="blocked" data-key-feedback-own-cue @click="showLocal($event, 'baseline')">恢复预设</button><button :disabled="blocked" data-key-feedback-own-cue @click="minimize">收回</button><button data-boot-close :disabled="blocked" data-key-feedback-own-cue @click="clickClose">返回</button><button class="primary" :disabled="blocked || !dirty" data-key-feedback-own-cue @click="save">保存预设</button></div>
  </header>
  
        <div class="boot-workbench-columns">
          <aside>
            <div class="boot-workbench-image"><BootModePreview :mode="selected" :active="active && !externalModal && !localModal"/></div>

            <nav aria-label="开机模式设置分类"><button v-for="item in BOOT_MODE_CATEGORIES" :key="item.id" :data-boot-category="item.id" :aria-pressed="category === item.id" :disabled="blocked" data-key-feedback-own-cue @click="feedbackOnChange($event, 'InnerTabs', item.id, () => category, () => changeCategory(item.id))"><InlineIcon :name="item.icon"/><span>{{ item.label }}</span><small>{{ item.modules.filter(id => own(id)).length }}/{{ item.modules.length }}</small></button></nav>
          </aside>
          <main class="boot-workbench-main">
            <div class="boot-category-heading"><h3>{{ currentCategory.label }}</h3><p>跟随全局；只有单独设置的栏目在此模式优先。</p></div>
            <div ref="scroll" class="boot-config-scroll" :class="{ 'optimization-grid': category === 'optimization' }" data-gp-pane="boot-mode-fields" @focusin="rememberField">
              <article v-for="module in currentCategory.modules" :key="selected + module" class="boot-module" :data-boot-module="module">
                <header><h3>{{ names[module] }}</h3><button v-if="warning(module)" class="boot-support" :disabled="blocked" data-key-feedback-own-cue @click="showLocal($event, 'support', warning(module)!.reason)"><i>!</i>{{ warning(module)!.label }}</button><small>{{ selected === 'global' ? '全局配置' : own(module) ? '当前模式优先' : '共用全局' }}</small></header>
                <div v-if="selected !== 'global'" class="boot-scope"><button :aria-pressed="!own(module)" :disabled="blocked" data-key-feedback-own-cue @click="changeScope($event, module, false)">跟随全局</button><button :aria-pressed="own(module)" :disabled="blocked" data-key-feedback-own-cue @click="changeScope($event, module, true)">模式单独设置</button></div>
                <p v-if="module === 'touch'" class="boot-touch-note">此处为屏幕触摸按钮；实体按键与校准请在全局「控制器」页面设置。</p>
                <div v-if="module === 'performance' && support.hybridCores?.state !== 'supported'" class="boot-core-notice"><span>大小核调度</span><button class="boot-support" :disabled="blocked" data-key-feedback-own-cue @click="showLocal($event, 'support', support.hybridCores?.reason || 'CPU 架构尚未确认')"><i>!</i>{{ support.hybridCores?.state === 'unsupported' ? '不支持' : '支持待确认' }}</button></div>
                <div v-if="bootGlobalModuleUnresolved(draft, module)" class="boot-origin-warning" :data-boot-unresolved="module">
                  <span>{{ selected === 'global' ? '旧配置缺少此栏目的全局数据。当前显示值仅供参考，尚未保存为全局。' : '全局数据待确认；单独设置以当前显示值为起点，不会改写全局。' }}</span>
                  <button v-if="selected === 'global'" type="button" :data-boot-adopt-global="module" data-key-feedback-own-cue :disabled="blocked" @click="adoptGlobal(module, $event)">采用当前显示值</button>
                </div>
                <BootModeFields :scene="selected !== 'global'" :module="module" :value="snapshot[module]"
                  :performance-intent="module === 'performance' ? editableModules.performance : undefined"
                  :disabled="readOnly(module) || blocked" :persona="String(snapshot.input.persona)" :support="support" :apps="apps" @change="update(module, $event)" @shared-apps="emit('shared-apps', $event)"/>
              </article>
            </div>
          </main>
        </div>
        <footer><p v-if="error" class="boot-editor-error" role="alert">{{ error }}</p><p v-else role="status">{{ notice || '编辑只修改预设草稿；保存后需重启生效。' }}</p><span>游戏专属配置优先</span></footer>
      </section>
      <div v-if="localModal" ref="dialog" class="boot-support-overlay" role="dialog" aria-modal="true" :aria-label="supportDialog ? '设备兼容性' : '确认更改'" data-gp-modal="boot-mode-confirm" data-gp-scope="boot-mode-confirm" data-gp-spatial="nearest">
        <div v-if="supportDialog"><h3><i>!</i>设备兼容性</h3><p>{{ supportDialog }}</p><p>仍可编辑此项目。实际应用结果以设备接口回执为准。</p><button data-key-feedback-own-cue @click="clickCancel">继续设置</button></div>
        <div v-else><h3>{{ confirmation === 'discard' ? '放弃未保存的修改？' : confirmation === 'baseline' ? '恢复本次载入的全局配置？' : confirmation === 'replace' ? '覆盖同名场景预设？' : '恢复选中的场景预设？' }}</h3><p>{{ confirmation === 'discard' ? '返回会丢弃草稿；使用「收回」可保留修改。' : confirmation === 'baseline' ? '使用打开此面板时捕获的全局配置，修改先写入草稿。' : '此操作修改所选开机预设，保存后重启生效。' }}</p><div class="boot-dialog-actions"><button data-key-feedback-own-cue @click="clickCancel">继续编辑</button><button class="primary" data-key-feedback-own-cue @click="confirmLocal">{{ confirmation === 'discard' ? '放弃并返回' : '确认' }}</button></div></div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.boot-workbench-overlay{position:fixed;inset:0;z-index:1200;display:grid;place-items:center;padding:12px;background:#000a;color:var(--text);font-size:14px}
.boot-workbench{width:min(1220px,100%);height:100%;max-height:850px;min-height:0;display:grid;grid-template-rows:auto auto auto minmax(0,1fr) auto;border:1px solid var(--border);border-radius:12px;background:var(--bg-panel);overflow:hidden;box-shadow:0 16px 60px #0008}
button,input{font:inherit;color:var(--text);border:1px solid var(--border);background:var(--bg-input);border-radius:6px;padding:7px 10px;min-height:34px;min-width:0}button{cursor:pointer}button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.primary,button[aria-pressed=true]{background:color-mix(in srgb,var(--accent) 25%,var(--bg-input));border-color:var(--accent)}
.boot-workbench-top{display:flex;align-items:center;gap:8px;padding:9px 14px;border-bottom:1px solid var(--border)}.boot-workbench-top>div{flex:1;min-width:0}.boot-workbench-top h2{font-size:18px;margin:2px 0 0}.boot-workbench-top small{font-size:14px;color:var(--accent)}.boot-workbench-top>span{color:var(--text-dim)}
.boot-mode-strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;padding:8px 14px}.boot-mode-strip button{min-height:58px;display:flex;align-items:center;gap:8px;text-align:left;position:relative;padding:18px 9px 8px}.boot-mode-strip strong{font-size:14px;font-weight:500}.boot-mode-strip small{position:absolute;right:6px;top:2px;font-size:14px;color:var(--text-dim)}.boot-mode-strip .inline-icon{font-size:23px;flex-shrink:0}.boot-xbox-icon{width:24px;height:24px;flex-shrink:0}
.boot-scene-presets{display:flex;align-items:flex-end;gap:8px;padding:0 14px 9px}.boot-scene-presets label{display:grid;gap:3px;flex:1;min-width:140px;color:var(--text-dim)}.boot-scene-presets>input{width:150px}.boot-scene-presets button{white-space:nowrap}.boot-scene-presets :deep(.dd-trigger){font-size:14px}
.boot-workbench-columns{display:grid;grid-template-columns:220px minmax(0,1fr);gap:14px;padding:0 14px 8px;min-height:0}.boot-workbench-columns>aside{display:flex;flex-direction:column;gap:8px;min-height:0}.boot-workbench-image{height:clamp(62px,11vh,110px);flex-shrink:0;overflow:hidden;border:1px solid var(--border);border-radius:7px}.boot-workbench-image>img{width:100%;height:100%;object-fit:cover}.boot-global-image{display:flex;height:100%;align-items:center;justify-content:center;gap:12px;background:radial-gradient(ellipse at 30% 40%,#145f9b,#0d2030);color:#d8efff}.boot-global-image>.inline-icon{font-size:30px}.boot-global-image>span{font-size:18px;display:grid;gap:3px}.boot-global-image small{font-size:14px;color:#a3c1d8}
.boot-workbench-columns nav{display:grid;grid-template-rows:repeat(8,minmax(34px,1fr));gap:5px;flex:1;min-height:0;overflow:auto;padding:2px}.boot-workbench-columns nav button{display:flex;align-items:center;gap:7px;text-align:left;padding:5px 8px;font-size:14px;background:color-mix(in srgb,var(--accent) 6%,var(--bg-input));border-color:transparent}.boot-workbench-columns nav button[aria-pressed=true]{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 24%,var(--bg-input));box-shadow:inset 3px 0 var(--accent)}nav button>span:not(.inline-icon){flex:1;white-space:nowrap}nav button small{font-size:14px;color:var(--text-dim)}
.boot-workbench-main{display:flex;flex-direction:column;min-width:0;min-height:0}.boot-category-heading{padding:0 3px 8px}.boot-category-heading h3{font-size:17px;margin:0}.boot-category-heading p{font-size:14px;color:var(--text-dim);margin:3px 0 0}.boot-config-scroll{min-height:0;overflow-y:auto;padding:2px 5px 5px 2px;scrollbar-width:thin;scroll-padding:8px}.boot-module{background:color-mix(in srgb,var(--accent) 5%,var(--bg-card));padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:10px;min-width:0}.boot-module>header{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:11px}.boot-module>header h3{font-size:16px;margin:0}.boot-module>header>small{margin-left:auto;font-size:14px;color:var(--text-dim)}.boot-support{display:flex;align-items:center;gap:5px;font-size:14px;color:#ffb5c1;background:#62304255;border-color:#b35b6d;min-height:30px;padding:3px 7px}.boot-support i,.boot-support-overlay i{font-style:normal;border-radius:50%;background:#dc5770;color:white;font-weight:bold;width:16px;height:16px;display:inline-grid;place-items:center}
.boot-scope{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:3px;border:1px solid var(--border);border-radius:6px;margin-bottom:12px}.boot-scope button{border-color:transparent}.boot-touch-note{font-size:14px;color:var(--text-dim);margin:0 0 12px}.boot-core-notice{display:flex;justify-content:space-between;align-items:center;color:var(--text-dim);margin-bottom:10px}.boot-template-row{display:flex;align-items:flex-end;flex-wrap:wrap;gap:8px;margin-bottom:15px}.boot-template-row label{flex:1;min-width:160px;display:grid;gap:5px;color:var(--text-dim)}.boot-template-row input{width:140px}.boot-template-row button{white-space:nowrap}.boot-template-row :deep(.dd-trigger){font-size:14px}
footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 14px;border-top:1px solid var(--border);color:var(--text-dim);min-width:0}footer p{margin:0;overflow-wrap:anywhere;max-height:78px;overflow:auto}footer>span{white-space:nowrap}.boot-editor-error{color:#ffb5c1}.optimization-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-content:start}.optimization-grid .boot-module{margin:0}.optimization-grid .boot-module:last-child{grid-column:1/-1}.optimization-grid :deep(.boot-fields){grid-template-columns:1fr}
.boot-support-overlay{position:fixed;inset:0;z-index:1300;display:grid;place-items:center;background:#0009;padding:20px}.boot-support-overlay>div{width:min(500px,100%);max-height:calc(100vh - 40px);overflow:auto;background:var(--bg-panel);border:1px solid var(--border);border-radius:12px;padding:22px}.boot-support-overlay h3{font-size:18px;display:flex;gap:8px;margin:0 0 14px}.boot-support-overlay p{font-size:14px;color:var(--text-dim);line-height:1.6}.boot-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
@media(max-width:950px){.boot-workbench-columns{grid-template-columns:205px minmax(0,1fr);gap:10px}.boot-scene-presets{flex-wrap:wrap}.boot-mode-strip button{gap:5px}.boot-mode-strip strong{font-size:14px}.boot-scene-presets>input{width:120px}}
@media(max-height:740px){.boot-workbench-image{height:62px}.boot-workbench-top{padding-top:6px;padding-bottom:6px}.boot-mode-strip button{min-height:54px}.boot-mode-strip{padding-top:6px;padding-bottom:6px}.boot-scene-presets label{gap:2px}}
.boot-workbench-overlay :deep(.editor-dialog){font-size:14px}.boot-workbench-overlay :deep(.editor-dialog button),.boot-workbench-overlay :deep(.editor-dialog label),.boot-workbench-overlay :deep(.editor-dialog .slider-label),.boot-workbench-overlay :deep(.editor-dialog .dd-trigger){font-size:14px}
.boot-workbench-overlay :deep(.editor-dialog :is(button,input,label,small,p,b,.eyebrow,.state-chip,.field-label,.field-hint,.route-note,.status-bubble,.recorded-inputs,.rule-pagination,.rule-state,.rule-context-title,.action-management-hint,.editor-save-state,.output-help,.preview-selector,.io-flow,.mirror-selection,.mirror-legend,.parameter-toggle-field,.parameter-toggle-action,.keyboard-key-action,.rule-enabled-action)){font-size:14px}
.inline-icon.boot-windows-icon{display:inline-flex;align-items:center;justify-content:center;vertical-align:-0.18em;width:1.1em;height:1.1em;line-height:1;flex-shrink:0}

/* Candidate editor headers. Preserve the accepted main page. */
.boot-workbench-overlay{padding:12px;background:#03070dd9}
.boot-workbench{grid-template-rows:auto minmax(0,1fr) auto;background:linear-gradient(150deg,color-mix(in srgb,var(--accent) 6%,var(--bg-panel)) 0,var(--bg-panel) 44%);border-color:var(--border)}
.preview-editor-header{min-height:66px;padding:8px 14px;gap:14px;background:linear-gradient(100deg,color-mix(in srgb,var(--accent) 8%,transparent),transparent);border-bottom:1px solid #ffffff0d}
.preview-editor-title{flex:0 0 96px!important;min-width:0}
.preview-editor-title>small{font-size:13px;color:#91aac1;line-height:1.2}
.preview-editor-title h2{font-size:19px;font-weight:650;line-height:1.25;margin:3px 0 0;white-space:nowrap}
.preview-editor-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto!important;min-width:0;margin-left:auto}
.preview-editor-actions>button{font-size:14px;min-height:36px;padding:7px 11px;white-space:nowrap;border-radius:7px}
.preview-editor-actions>.primary{border-color:var(--accent);background:linear-gradient(130deg,color-mix(in srgb,var(--accent) 28%,var(--bg-input)),color-mix(in srgb,var(--accent) 16%,var(--bg-input)));color:var(--text)}
.preview-editor-modes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;padding:0!important;background:var(--bg-input);border:1px solid var(--border);border-radius:9px;overflow:visible}
.preview-editor-modes button{position:relative;isolation:isolate;display:flex;align-items:center;justify-content:center;gap:9px;min-width:0;min-height:48px;padding:5px 9px!important;border:0!important;border-right:1px solid #ffffff09!important;border-radius:0;background:transparent!important;box-shadow:none;white-space:nowrap;color:#9eafbf}
.preview-editor-modes button:first-child{border-radius:8px 0 0 8px}
.preview-editor-modes button:last-child{border-right:0!important;border-radius:0 8px 8px 0}
.preview-editor-modes strong{display:grid;gap:2px;font-weight:500;font-size:15px;line-height:1.15;text-align:left}
.preview-editor-modes strong em{font-size:13px;line-height:1.1;font-weight:400;font-style:normal;color:#9eb1c4}
.preview-mode-icon{display:inline-flex;align-items:center;justify-content:center;flex:0 0 21px!important;width:21px;height:22px}
.preview-mode-icon .inline-icon,.preview-mode-icon .boot-xbox-icon{font-size:20px;width:20px;height:20px}


.preview-editor-modes button:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 60%,white);outline-offset:2px;z-index:2}


.boot-workbench-columns{padding-top:13px;gap:14px}
.boot-workbench-columns>aside{gap:9px}
.boot-workbench-image{height:102px;aspect-ratio:16/9;border-radius:9px;border-color:#304556}
.boot-workbench-image>img{object-position:center}
.boot-workbench-columns nav[aria-label="开机模式设置分类"] button[aria-pressed=true]{background:linear-gradient(100deg,color-mix(in srgb,var(--accent) 22%,transparent),color-mix(in srgb,var(--accent) 10%,transparent))!important;border-color:var(--accent);box-shadow:inset 3px 0 var(--accent),0 0 10px color-mix(in srgb,var(--accent) 8%,transparent)}
.boot-category-heading p{color:#8da3b7;margin-top:4px}
.boot-workbench>footer{background:var(--bg-panel);border-top:1px solid #ffffff0b}
.preview-modes-inline{flex:1;max-width:588px;min-width:440px;margin:0}
.boot-workbench-image{height:100px}

@media(max-width:1100px){.preview-editor-header{gap:9px}.preview-editor-title{flex-basis:82px!important}.preview-modes-inline{min-width:370px}}

</style>

<style scoped>
.boot-origin-warning{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:8px 0 12px;padding:8px 10px;border:1px solid color-mix(in srgb,var(--accent) 50%,var(--border));border-radius:7px;background:color-mix(in srgb,var(--accent) 8%,var(--bg-input));font-size:14px;line-height:1.5;color:var(--text-dim)}.boot-origin-warning span{min-width:0}.boot-origin-warning button{flex:0 0 auto;min-height:34px;padding:6px 10px;border:1px solid var(--accent);border-radius:6px;background:var(--bg-input);color:var(--text);font:inherit;cursor:pointer}
</style>
