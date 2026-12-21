<script setup lang="ts">
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { createSimulationEditorWidth } from '@/bridge/simulationEditorWidth';
import { captureKeyFeedbackAction, captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { equalSettingsDocuments } from '../bridge/settingsBaseline';
import { BOOT_MODE_PREVIEWS } from '@/bridge/bootModePreview';
import { useVirtualTargetPolicy } from '@/bridge/virtualTargetPolicyState';
import { STEAM_DECK_SELF_OUTPUT_MESSAGE } from '@/bridge/virtualTargetPolicy';
import { isSteamControlledGyro } from '@/bridge/gyroPresetModel';
import '@/styles/bootModeGlow.css';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import AppIcon from './AppIcon.vue';
import BootModeFields from './BootModeFields.vue';
import { windowApi } from '@/bridge/api';
import { isNativeRuntime } from '@/bridge/ipc';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, isGamepadFocusCandidate, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';
import { BOOT_MODE_IDS, BOOT_MODE_LABELS, BOOT_MODE_CATEGORIES, cloneBootValue, previewBootMode, bootGlobalModuleUnresolved, adoptBootGlobalModule, setBootModeModuleScope, sameBootModeEditableContent, type BootModeDocument, type BootModeSnapshot, type BootModeId, type BootModeCategory, type BootModeModule, type BootConfig } from '@/bridge/bootModeModel';
import type { BootDeviceCapabilities } from '@/bridge/bootModeModel';

const props = withDefaults(defineProps<{
  document: BootModeDocument; initialMode: BootModeId; baseline?: BootModeSnapshot;
  support: BootDeviceCapabilities;
  active?: boolean; saving?: boolean; saveReceipt?: number; error?: string; externalModal?: boolean; returnFocus?: HTMLElement | null;
  openFeedback?: KeyFeedbackScope | null;
}>(), { active: true, saving: false, saveReceipt: 0, error: '', externalModal: false });
const emit = defineEmits<{
  (event: 'save', document: BootModeDocument, origin: BootModeDocument): void;
  (event: 'category-change', category: BootModeCategory): void;
  (event: 'close'): void;
  (event: 'minimize'): void;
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
function own(module: BootModeModule) {
  const id = selected.value;
  return id === 'global' || !!draft.value.scenes[id].overrides[module];
}
function missing(module: BootModeModule) {
  return bootGlobalModuleUnresolved(draft.value,module) ? [module] : [];
}
const physicalDeck = computed(() => policy.value?.steamDeckSelfOutputBlocked === true);
const policy = useVirtualTargetPolicy();
const readOnly = (module: BootModeModule) => selected.value === 'global' && bootGlobalModuleUnresolved(draft.value, module);
const presetOptions = computed(() => Object.keys(draft.value.presets[selected.value] || {}).map(value => ({ value, label: value })));
const names: Record<BootModeModule, string> = { output: '声音', wireless: '无线连接', performance: '性能调度', charge: '充电限制', input: '手柄与鼠标', gyro: '陀螺仪', touch: '触摸板与屏幕按键', audioOptimization: '掌机音质优化 · FxSound', frameGeneration: '小黄鸭 · 缩放插帧', softwareLaunch: '一起打开的应用', steamAppearance: 'Steam 大屏美化', steamWallpaper: 'Steam 动态壁纸', steamDecky: 'Decky', monitor: '性能监控', display: '屏幕与显示', background: 'YMCC 界面外观' };
const supportKeys: Partial<Record<BootModeModule, keyof BootDeviceCapabilities>> = { performance: 'performance', charge: 'charge', gyro: 'gyro' };
function warning(module: BootModeModule) {
  const { input, gyro } = snapshot.value;
  if (module === 'input' && physicalDeck.value)
    return { label: '本机使用原生 Steam Deck', reason: STEAM_DECK_SELF_OUTPUT_MESSAGE };
  if (module === 'gyro') {
    const steam = isSteamControlledGyro(gyro.motion as Record<string, unknown> || {});
    if (physicalDeck.value && input.persona === 'disabled' && steam) return null;
    if (input.persona === 'disabled' || !input.persona)
      return { label: '体感输出条件', reason: physicalDeck.value
        ? '使用内置陀螺仪时，选择 Steam 预设即可直连。其他预设需要启用虚拟手柄。'
        : '摇杆映射需要虚拟手柄。使用 Steam 预设时，真机可通过 Steam Deck 内置陀螺仪直连。' };
    if (physicalDeck.value && input.persona === 'steamdeck')
      return { label: '虚拟输出不可用', reason: STEAM_DECK_SELF_OUTPUT_MESSAGE };
    if (steam && input.persona === 'elite')
      return { label: 'Xbox 无体感通道', reason: 'Xbox 仅支持映射到摇杆。使用 Steam 体感输出时请选择支持体感的虚拟手柄。' };
    if (props.support.gyro?.state !== 'unsupported') return null;
  }
  if (module === 'performance' && props.support.hybridCores?.state !== 'supported')
    return { label: '核心调度限制', reason: props.support.hybridCores?.state === 'unsupported'
      ? '本机没有大小核，已隐藏大小核调度。' : '尚未确认处理器架构，暂不显示大小核调度。' };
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
  if (!own(module)) scope(module, true);
  editableModules.value[module] = cloneBootValue(value);
}
function rollback(module: BootModeModule, before: BootConfig | undefined) {
  if (blocked.value || readOnly(module)) return;
  // Switching scope off would remember the cancelled edit as a future override.
  if (before !== undefined) editableModules.value[module] = before;
  else if (selected.value !== 'global') delete draft.value.scenes[selected.value].overrides[module];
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
watch([category, () => props.active], ([value, active]) => {
  if (active) emit('category-change', value);
}, { immediate: true });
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
      const result = await windowApi.controllerEditorWidth(widthOwner, true, 1.5, permit);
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
    // Enter on the selected category. Right goes to its fields, B still closes.
    const host = root.value;
    const selectedCategory = host?.querySelector<HTMLElement>('[data-boot-category][aria-pressed="true"]:not(:disabled)');
    focusGamepadElement(selectedCategory ?? host?.querySelector<HTMLElement>('[data-boot-close]') ?? null);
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
let footerReturn: HTMLElement | null = null;
function categoryNavigation(event: Event) {
  if (event.defaultPrevented) return;
  const action = (event as CustomEvent<{ action?: string }>).detail?.action;
  if (!action || !['nav-left', 'nav-right', 'nav-up', 'nav-down'].includes(action)) return;
  const host = root.value, active = document.activeElement;
  if (!host || !(active instanceof HTMLElement) || !host.contains(active) || !admittedControl(active) || !ownsCategoryNavigation(host)) return;
  if (active.matches('input[type="range"][data-boot-slider-editing]')) return;
  if (active.closest('footer') && action === 'nav-up') {
    event.preventDefault();
    if (footerReturn && host.contains(footerReturn) && admittedControl(footerReturn)) focusGamepadElement(footerReturn);
    else enterCategoryFields();
    return;
  }
  function moveToFooter() {
    const buttons = Array.from(host!.querySelectorAll<HTMLElement>('footer button')).filter(admittedControl);
    if (!buttons.length || !(active instanceof HTMLElement)) return;
    const distance = (button:HTMLElement) => Math.abs(button.getBoundingClientRect().right-active.getBoundingClientRect().right);
    event.preventDefault();
    footerReturn=active;
    focusGamepadElement(buttons.sort((a,b)=>distance(a)-distance(b))[0]);
  }
  const rail = active.closest<HTMLElement>('[data-boot-category]');
  if (rail) {
    const buttons = Array.from(host.querySelectorAll<HTMLElement>('[data-boot-category]')).filter(admittedControl);
    const index = buttons.indexOf(rail);
    if (index < 0) return;
    if (action === 'nav-down' && index === buttons.length - 1) return moveToFooter();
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
    else if (action === 'nav-down') return moveToFooter();
    else return; // Let the shared engine reach the header.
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
        <header class="boot-workbench-top">
          <h2>开机配置</h2>
          <div role="group" class="boot-mode-strip" aria-label="编辑模式选择">
            <button v-for="id in BOOT_MODE_IDS" :key="id" :data-preview-mode="id" :aria-label="'编辑' + BOOT_MODE_LABELS[id]"
              :aria-pressed="selected === id" :disabled="blocked" data-key-feedback-own-cue
              @click="feedbackOnChange($event, 'InnerTabs', id, () => selected, () => { selected = id; })">
              {{ ({global:'全局',xbox:'Xbox',steam:'Steam 大屏','xbox-steam':'Steam · Xbox全屏'})[id] }}
            </button>
          </div>
          <button :disabled="blocked" aria-label="收起" data-key-feedback-own-cue @click="minimize">─　收起</button>
        </header>
  
        <div class="boot-workbench-columns">
          <aside>
            <img class="boot-workbench-image" :src="BOOT_MODE_PREVIEWS[selected].fallback" :alt="BOOT_MODE_LABELS[selected]"/>

            <nav aria-label="开机模式设置分类"><button v-for="item in BOOT_MODE_CATEGORIES" :key="item.id" :data-boot-category="item.id" :aria-pressed="category === item.id" :disabled="blocked" data-key-feedback-own-cue @click="feedbackOnChange($event, 'InnerTabs', item.id, () => category, () => changeCategory(item.id))"><AppIcon :name="item.icon"/><span>{{ item.label }}</span></button></nav>
          </aside>
          <main class="boot-workbench-main">
            <div ref="scroll" class="boot-config-scroll" :data-category="category" data-gp-pane="boot-mode-fields" @focusin="rememberField">
              <article v-for="module in currentCategory.modules" :key="selected + module" class="boot-module" :class="{single:currentCategory.modules.length===1}" :data-boot-module="module">
                <header>
                  <h3>{{ currentCategory.modules.length===1 ? currentCategory.label : names[module] }}</h3>
                  <button v-if="warning(module)" class="boot-support" :disabled="blocked" data-key-feedback-own-cue
                    :aria-label="warning(module)!.label" :title="warning(module)!.reason"
                    @click="showLocal($event, 'support', warning(module)!.reason)"><i>!</i></button>
                  <div v-if="selected !== 'global'" class="boot-scope">
                    <button :aria-pressed="!own(module)" :disabled="blocked" data-key-feedback-own-cue @click="changeScope($event, module, false)">跟随全局</button>
                    <button :aria-pressed="own(module)" :disabled="blocked" data-key-feedback-own-cue @click="changeScope($event, module, true)">单独设置</button>
                  </div>
                </header>
                <div v-for="unresolved in missing(module)" :key="unresolved" class="boot-origin-warning" :data-boot-unresolved="unresolved">
                  <span>{{ selected === 'global' ? '旧配置缺少此栏目的全局数据。当前显示值仅供参考，尚未保存为全局。' : '全局数据待确认；单独设置以当前显示值为起点，不会改写全局。' }}</span>
                  <button v-if="selected === 'global'" type="button" :data-boot-adopt-global="unresolved" data-key-feedback-own-cue :disabled="blocked" @click="adoptGlobal(unresolved, $event)">采用{{names[unresolved]}}显示值</button>
                </div>
                <BootModeFields :scene="selected !== 'global'" :module="module" :value="snapshot[module]"
                  :stored-value="editableModules[module]" @rollback="rollback(module, $event)"
                  :physical-deck="physicalDeck" :disabled="readOnly(module) || blocked" :persona="String(snapshot.input.persona)" :support="support" @change="update(module, $event)"/>
              </article>
            </div>
          </main>
        </div>
        <footer>
          <p v-if="error" class="boot-editor-error" role="alert">{{ error }}</p>
          <p v-else role="status">{{ notice || (dirty ? '有未保存的修改' : selected==='global' ? '其他模式默认沿用全局设置' : '改动后，这一组只对当前模式生效') }}</p>
          <button data-boot-close :disabled="blocked" data-key-feedback-own-cue @click="clickClose"><b>B</b> 返回</button>
          <button class="primary" :disabled="blocked || !dirty" data-key-feedback-own-cue @click="save"><AppIcon name="check"/>保存配置</button>
        </footer>
      </section>
      <div v-if="localModal" ref="dialog" class="boot-support-overlay" role="dialog" aria-modal="true" :aria-label="supportDialog ? '设备兼容性' : '确认更改'" data-gp-modal="boot-mode-confirm" data-gp-scope="boot-mode-confirm" data-gp-spatial="nearest">
        <div v-if="supportDialog"><h3><i>!</i>设备兼容性</h3><p>{{ supportDialog }}</p><p>开机时会按设备实际能力应用。</p><button data-key-feedback-own-cue @click="clickCancel">继续设置</button></div>
        <div v-else><h3>{{ confirmation === 'discard' ? '放弃未保存的修改？' : confirmation === 'baseline' ? '恢复本次载入的全局配置？' : confirmation === 'replace' ? '覆盖同名场景预设？' : '恢复选中的场景预设？' }}</h3><p>{{ confirmation === 'discard' ? '返回会丢弃草稿；使用「收起」可保留修改。' : confirmation === 'baseline' ? '使用打开此面板时捕获的全局配置，修改先写入草稿。' : '此操作修改所选开机预设，保存后重启生效。' }}</p><div class="boot-dialog-actions"><button data-key-feedback-own-cue @click="clickCancel">继续编辑</button><button class="primary" data-key-feedback-own-cue @click="confirmLocal">{{ confirmation === 'discard' ? '放弃并返回' : '确认' }}</button></div></div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.boot-workbench-overlay{position:fixed;inset:0;z-index:1200;background:#03070dd9;display:grid;place-items:center;padding:12px;color:var(--text);font-size:15px}
.boot-workbench{width:100%;max-width:1200px;height:100%;min-height:0;min-width:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;border:1px solid #314258;border-radius:11px;background:#0c131d;overflow:hidden;box-shadow:0 16px 60px #0008}
button{font:inherit;min-width:0;color:var(--text);background:#151f2d;border:1px solid #2d3949;border-radius:8px;min-height:39px;display:flex;align-items:center;justify-content:center;gap:9px;padding:0 13px;cursor:pointer;white-space:nowrap}
button:enabled:hover{background:#20394f}
button[aria-pressed=true]{background:#183950;color:#70c9ff;border-color:var(--accent)}
button:disabled{opacity:.45;cursor:default}
button.primary{background:var(--accent);color:#061828;font-weight:650;border-color:transparent}
button.primary:enabled:hover{background:#6cc3ff}
header,footer,.boot-mode-strip,.boot-scope,.boot-origin-warning,.boot-dialog-actions{display:flex;align-items:center;gap:6px}
h2,h3,p{margin:0}
.boot-workbench-top{display:grid;grid-template-columns:96px 1fr auto;padding:10px 14px;gap:10px;border-bottom:1px solid #293441}
h2{font-size:19px;text-align:center}
.boot-mode-strip{justify-content:center}
.boot-workbench-columns{display:grid;grid-template-columns:108px minmax(0,1fr);min-height:0}
aside{display:flex;flex-direction:column;gap:8px;padding:7px 6px;min-height:0;background:#101924;border-right:1px solid #293644;overflow:auto;scrollbar-width:none}
.boot-workbench-image{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:6px}
nav{display:grid;grid-template-rows:repeat(9,minmax(42px,1fr));gap:3px;flex:1}
nav button{background:transparent;border-color:transparent;font-size:14px;line-height:1.15;color:var(--text-dim);flex-direction:column;gap:4px;padding:2px;border-radius:5px}
nav button .app-icon{width:18px;height:18px}
nav button[aria-pressed=true]{box-shadow:inset 4px 0 var(--accent);border-color:transparent;color:var(--text)}
.boot-workbench-main{min-width:0;min-height:0;display:flex}
.boot-config-scroll{flex:1;min-width:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:10px 14px 9px;scroll-padding:12px}
.boot-module{background:#141e2b;border:1px solid #293644;padding:0 12px 12px;border-radius:10px}
.boot-module+.boot-module{margin-top:9px}
.boot-module header{min-height:44px;border-bottom:1px solid #ffffff16;margin-bottom:10px}
.boot-module header h3{font-size:17px}
.boot-module.single{padding:0;background:none;border:0}
.single header{border:0;min-height:36px;margin-bottom:8px}
.single h3{font-size:19px}
.boot-scope{margin-left:auto}
.boot-scope button,.boot-origin-warning button{font-size:14px;min-height:33px}
.boot-origin-warning{margin-bottom:9px;justify-content:space-between;color:#f6c878;font-size:14px}
button.boot-support{background:transparent;border:0;min-height:32px;padding:0 4px}
.boot-support i,.boot-support-overlay i{display:inline-grid;place-items:center;width:20px;height:20px;font-weight:700;font-style:normal;background:#ffcc70;border-radius:50%;color:#28201a}
footer{border-top:1px solid #293441;padding:9px 16px;gap:10px}
footer p{color:var(--text-dim);font-size:13px;flex:1;max-height:64px;overflow:auto}
footer .boot-editor-error{color:#ff9984}
footer button{min-height:40px;padding:0 17px}
footer b{font-size:14px;color:#101924;background:#f55756;border-radius:50%;width:21px;line-height:21px}
footer .primary{min-width:140px}
.boot-support-overlay{position:fixed;inset:0;z-index:1300;display:grid;place-items:center;background:#0009;padding:20px}.boot-support-overlay>div{width:min(500px,100%);max-height:calc(100vh - 40px);overflow:auto;background:var(--bg-panel);border:1px solid var(--border);border-radius:12px;padding:22px}.boot-support-overlay h3{font-size:18px;display:flex;gap:8px;margin:0 0 14px}.boot-support-overlay p{font-size:14px;color:var(--text-dim);line-height:1.6}.boot-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
@media(max-width:850px){
.boot-workbench-top{grid-template-columns:88px 1fr auto;gap:5px;padding:9px 11px}
.boot-workbench-columns{grid-template-columns:104px minmax(0,1fr)}
.boot-config-scroll{padding:10px 12px 7px}
.boot-workbench-top button{padding-inline:10px}
nav button{font-size:13px}
}
@media(max-width:690px){
.boot-workbench-overlay{padding:5px}
.boot-workbench-top{grid-template-columns:1fr auto;padding:7px}
h2{display:none}
.boot-workbench-top button,.boot-scope button{padding-inline:6px;font-size:13px}
.boot-workbench-columns{grid-template-columns:82px minmax(0,1fr)}
.boot-config-scroll{padding:7px}
nav button{font-size:12px}
footer{padding:7px;gap:6px}
footer button{padding:0 9px}
}
</style>
