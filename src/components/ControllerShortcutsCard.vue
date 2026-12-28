<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import MouseModeSettings from '@/components/MouseModeSettings.vue';
import DesktopMouseProfile from '@/components/DesktopMouseProfile.vue';
import { acceptMouseModeState, mouseModeState } from '@/bridge/mouseModeState';
import { captureKeyFeedbackAction, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import SteamDeckMouseSensitivity from '@/components/SteamDeckMouseSensitivity.vue';
import GamepadVisualizer from '@/components/GamepadVisualizer.vue';
import { useShortcutPreviewFocus } from '@/composables/useShortcutPreviewFocus';
import InlineIcon from '@/components/InlineIcon.vue';
import { oemKeysGet, summonGet, syncSummonShortcutRules, type GamepadSettings } from '@/bridge/yeman';
import { setMouseBackend, type MouseBackend, type MouseModeState } from '@/bridge/gameproc';
import { isNativeRuntime } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { preserveControllerShortcutRecords } from '@/bridge/controllerShortcutStorage';
import { globalShortcutContainer, hasModeShortcutOverride, hasStoredGlobalShortcuts } from '@/bridge/bootModeSharedShortcuts';
import { formatControllerShortcutDisplayInputs } from '@/bridge/controllerOemPresentation';
import { compareAndSwapInputSettings, getSettingsRecoveryState, loadSettings, type InputSettingsSnapshot } from '@/bridge/settingsRepository';
import {
  NATIVE_DEFAULT_SHORTCUTS,
  OEM_EMPTY_SNAPSHOT,
  type OemKeysSnapshot,
  actionById,
  isControllerShortcutActionVisible,
  type ControllerShortcutInput,
  highlightedGamepadButtons,
  readControllerShortcutRules,
  validateControllerShortcutRules, protectMouseShortcuts,
  reconcileControllerShortcutRules,
  type ControllerShortcutRule,
} from '@/bridge/controllerShortcutRules';

/**
 * 2026-09-28 用户裁决（消除“永远 2 份”）：
 *   本卡不再维护硬编码的 8 项快捷，而与「自定义快捷规则」编辑器共用**同一份
 *   真实规则**（默认在前、自定义在后）。卡内点选=开关该条规则并立即保存；
 *   组合/动作编辑一律在编辑器中完成。规则超过 8 条时卡片保持原尺寸并翻页。
 *   默认动作的运行时执行仍由 native 既有路由承担（组合编辑待 InputHost 接管）；
 *   keyboard.* 规则由规则表真实执行。
 */
// 2026-10-05：快捷开关与规则编辑共用同一张卡，页面负责原有编辑器生命周期。
const emit = defineEmits<{ (e: 'open-editor', event: MouseEvent): void }>();
const props = withDefaults(defineProps<{ physicalDeckArtwork?: boolean; steamDeckActive?: boolean; persona?: string; previewTarget?: HTMLElement | null; previewActive?: boolean; mouseSettingsOnly?: boolean; disabled?: boolean }>(), { steamDeckActive: false, persona: 'xbox', previewActive: true });
const steamMouseActive = computed(() => props.steamDeckActive || (props.persona === 'disabled' && mouseModeState.value?.provider === 'steam'));
const PAGE_SIZE = 8;
const SYNC_EVENT = 'ipc:controller-shortcuts.updated';
// 与虚拟手柄卡共用同一份输入配置快照（input 段）。
const rules = ref<ControllerShortcutRule[]>([]);
const snapshot = ref<InputSettingsSnapshot | null>(null);
const page = ref(0);
const busy = ref(false);
const nativeSyncPending = ref(false);
const status = ref('读取快捷规则…');
const independentMode = ref(false);
const previewFocus = useShortcutPreviewFocus();
const gridEl = ref<HTMLElement | null>(null);
let shortcutPresentation = 0;
function retireShortcutPresentation() { ++shortcutPresentation; }
watch(() => props.previewActive, retireShortcutPresentation, { flush: 'sync' });
onDeactivated(retireShortcutPresentation);
onBeforeUnmount(retireShortcutPresentation);
const activeId = previewFocus.activeId;
const visibleRules = computed(() => rules.value.filter((rule) => isControllerShortcutActionVisible(rule.actionId)));
const activeRule = computed(() => visibleRules.value.find((rule) => rule.id === activeId.value) || null);
const enabledCount = computed(() => visibleRules.value.filter((rule) => rule.enabled).length);
const totalPages = computed(() => Math.max(1, Math.ceil(visibleRules.value.length / PAGE_SIZE)));
const pagedRules = computed(() => visibleRules.value.slice(page.value * PAGE_SIZE, (page.value + 1) * PAGE_SIZE));
const highlightedButtons = computed(() => highlightedGamepadButtons(activeRule.value));
const highlightedOemKeys = computed(() => activeRule.value?.inputs.filter(input => input.source === 'oem').map(input => input.code) ?? []);
const oemKeys = ref<OemKeysSnapshot>(OEM_EMPTY_SNAPSHOT);
const mouseToggleEnabled = computed(() => rules.value.some((rule) => rule.enabled && rule.actionId === 'mouse.toggle'));
// The visualizer still consumes GamepadSettings for its layout; only mouseBackend
// is read back from it here (shortcut state now lives in the shared rule list).
const gamepad = ref<GamepadSettings>({
  enabled: true, bDoubleMinimize: true, startDoubleF7: false, tdpShortcut: true, fpsShortcut: true,
  killGame: true, openKeyboard: true, returnDesktop: true, mouseToggle: true, mouseBackend: 'ymcc',
});
const mouseBackendBusy = ref(false);
const mouseBackendNotice = ref('');
const mouseBackendNoticeElement = ref<HTMLElement|null>(null);
let mouseBackendNoticeSource: HTMLElement|null = null;
const selectedMouseBackend = computed(() => mouseModeState.value?.backend ?? gamepad.value.mouseBackend);
let backendScope: string | undefined;
let backendOwner: AbortController | undefined;
let stopBackendPower: (() => void) | undefined;
let backendActive = false;
const backendReady = ref(isNativeRuntime !== true);
const backendPowerKey = (state: SharedPowerLifecycleSnapshot | null = getSharedPowerLifecycle()) =>
  isNativeRuntime === true ? (state?.scopeReadbackPending ? undefined : sharedPowerOperationKey(state)) : 'browser';
function retireBackend() {
  backendOwner?.abort();
  backendOwner = undefined;
  mouseBackendBusy.value = false;
  mouseBackendNotice.value = '';
  mouseBackendNoticeSource = null;
}
function resetBackendOwner() {
  retireBackend();
  if (backendActive && backendScope) backendOwner = new AbortController();
}
function updateBackendPower(state: SharedPowerLifecycleSnapshot | null) {
  const next = backendPowerKey(state);
  if (next === backendScope) return;
  backendScope = next;
  resetBackendOwner();
  backendReady.value = isNativeRuntime !== true;
}
watch([() => props.persona, () => props.steamDeckActive, () => mouseModeState.value?.provider === 'steam'],
  () => { if (props.mouseSettingsOnly) resetBackendOwner(); }, { flush: 'sync' });
function applyBackendRead(backend: 'ymcc' | 'joyxoff', scope: string) {
  if (isNativeRuntime !== true || scope !== backendScope || scope !== backendPowerKey()) return;
  gamepad.value = { ...gamepad.value, mouseBackend: backend };
  backendReady.value = true;
}

function cloneRules(value: readonly ControllerShortcutRule[]): ControllerShortcutRule[] {
  return value.map((rule) => ({ ...rule, inputs: rule.inputs.map((input) => ({ ...input })), params: { ...rule.params } }));
}
function formatInputs(inputs: readonly ControllerShortcutInput[]): string {
  return formatControllerShortcutDisplayInputs(inputs, props.persona, oemKeys.value);
}
function originLabel(rule: ControllerShortcutRule): string {
  return rule.origin === 'native-default' ? '默认' : '自定义';
}
function clampPage(): void {
  page.value = Math.min(page.value, Math.max(0, totalPages.value - 1));
}
let shortcutLoadRevision = 0;
async function load(): Promise<void> {
  if (props.mouseSettingsOnly && isNativeRuntime === true) return;
  const revision = ++shortcutLoadRevision, presentation = shortcutPresentation;
  const permit = captureSharedPowerPublicationPermit();
  const mouseOnly = props.mouseSettingsOnly;
  const [actual, settings] = await Promise.all([
    summonGet(permit).catch(() => null),
    mouseOnly ? undefined : loadSettings(),
  ]);
  if (revision !== shortcutLoadRevision || presentation !== shortcutPresentation || mouseOnly !== props.mouseSettingsOnly) return;
  const live = actual && (isNativeRuntime !== true || permit?.current());
  if (live) gamepad.value = { ...actual, mouseBackend: actual.mouseBackend === 'ymcc' ? 'ymcc' : 'joyxoff' };
  if (!settings) return;
  independentMode.value = hasModeShortcutOverride(settings);
  const sharedRules = globalShortcutContainer(settings);
  snapshot.value = { ...settings.input, buttonMapping: { ...settings.input.buttonMapping, rules: sharedRules } };
  const nativeEnabled = Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map((definition) => [definition.defaultKey, gamepad.value[definition.defaultKey]]));
  const persisted = readControllerShortcutRules(sharedRules);
  const globalFlags = Object.fromEntries(persisted.filter(rule => rule.origin === 'native-default' && rule.defaultKey).map(rule => [rule.defaultKey!, rule.enabled]));
  const reconciled = hasStoredGlobalShortcuts(settings) || !live ? { rules: persisted, seeded: 0 }
    : reconcileControllerShortcutRules(persisted, { ...nativeEnabled, ...globalFlags });
  rules.value = protectMouseShortcuts(reconciled.rules);
  clampPage();
  status.value = hasStoredGlobalShortcuts(settings) && !Array.isArray(sharedRules.shortcutRules)
    ? '快捷规则表异常，请在「设置手柄快捷键」中恢复默认或新建动作。'
    : independentMode.value ? '全局快捷 · 当前模式使用单独设置' : '';
}
/**
 * 卡片开关走与编辑器“应用规则”完全相同的写入路径（CAS 配置 + 原生开关桥），
 * 这样卡片与编辑器永远基于同一份数据，不再出现两份并存的快捷。
 */
async function persistRules(next: ControllerShortcutRule[], permit: ReturnType<typeof captureSharedPowerPublicationPermit>): Promise<boolean> {
  if (!snapshot.value) throw new Error('规则配置尚未读取完成');
  const current = () => permit?.current() ?? (isNativeRuntime !== true);
  if (!current()) throw new Error('电源状态已变化，请在唤醒后重试');
  const currentRules = snapshot.value.buttonMapping?.rules && typeof snapshot.value.buttonMapping.rules === 'object' ? snapshot.value.buttonMapping.rules : {};
  const result = await compareAndSwapInputSettings(snapshot.value.revision, {
    buttonMapping: { rules: { ...currentRules, schemaVersion: 2, closure: 'UNENCLOSED', shortcutRules: preserveControllerShortcutRecords(currentRules, readControllerShortcutRules(currentRules), next) } },
  }, current, { globalShortcuts: true, powerPublication: permit ?? undefined });
  if (result.ok === false && !current()) throw new Error('电源状态已变化，请在唤醒后重试');
  const committed = result.globalShortcutRules ?? result.value.buttonMapping?.rules ?? {};
  snapshot.value = { ...result.value, buttonMapping: { ...result.value.buttonMapping, rules: committed } };
  if (result.ok === false) throw new Error(result.reason === 'revision-conflict' ? '配置已被其它页面更新，已刷新为最新值'
    : result.reason === 'write-failed' ? '配置写入失败，请重试'
    : result.reason === 'cancelled' ? '本次保存已取消' : '专属配置正在接管，请稍后重试');
  rules.value = protectMouseShortcuts(readControllerShortcutRules(committed));
  clampPage();
  window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  try {
    if (!current()) throw new Error('电源状态已变化');
    await syncNativeSettings(committed, permit);
    return current();
  } catch (error) {
    nativeSyncPending.value = true;
    status.value = `配置已保存，但快捷开关同步失败：${(error as Error).message}。可点击“重试同步”。`;
    return false;
  }
}
async function syncNativeSettings(container: { shortcutRules?: unknown }, permit: ReturnType<typeof captureSharedPowerPublicationPermit>, confirmed?: () => void): Promise<void> {
  const applied = await syncSummonShortcutRules(container, permit);
  if (permit && !permit.current()) throw new Error('电源状态已变化，请重新同步快捷开关');
  ++shortcutLoadRevision;
  gamepad.value = applied;
  confirmed?.();
  nativeSyncPending.value = false;
  window.dispatchEvent(new CustomEvent('ipc:gamepad.settings', { detail: gamepad.value }));
}
function shortcutControlLive(trigger: HTMLElement, presentation: number): boolean {
  return presentation === shortcutPresentation && props.previewActive && !props.disabled && trigger.isConnected &&
    trigger.getClientRects().length > 0 && getComputedStyle(trigger).visibility === 'visible' &&
    !trigger.closest('[hidden], [inert], [aria-hidden="true"]') && !topGamepadModal(document);
}
async function retryNativeSync(event: MouseEvent): Promise<void> {
  const trigger = event.currentTarget as HTMLElement, presentation = shortcutPresentation;
  if (busy.value || !nativeSyncPending.value || !shortcutControlLive(trigger, presentation)) return;
  const confirm = captureKeyFeedbackAction(event);
  const permit = captureSharedPowerPublicationPermit();
  const current = () => permit?.current() ?? (isNativeRuntime !== true);
  if (!current()) return;
  busy.value = true;
  try {
    const settings = await loadSettings();
    if (!current() || !shortcutControlLive(trigger, presentation)) return;
    const recovery = getSettingsRecoveryState();
    if (recovery.status !== 'ready' || !recovery.persisted || recovery.source !== 'main') throw new Error('已保存的快捷规则未能读取');
    await syncNativeSettings(globalShortcutContainer(settings), permit, () => {
      if (current() && shortcutControlLive(trigger, presentation)) confirm?.();
    });
    if (!current()) return;
    independentMode.value = hasModeShortcutOverride(settings);
    status.value = independentMode.value ? '全局快捷已保存；当前模式使用单独设置。' : '快捷开关已同步。';
  } catch (error) {
    if (current()) status.value = `配置已保存，但快捷开关同步失败：${(error as Error).message}。可点击“重试同步”。`;
  } finally { busy.value = false; }
}
async function toggleRule(rule: ControllerShortcutRule, event: MouseEvent): Promise<void> {
  const trigger = event.currentTarget as HTMLElement, presentation = shortcutPresentation;
  if (busy.value || !shortcutControlLive(trigger, presentation) || !isControllerShortcutActionVisible(rule.actionId)) return;
  const permit = captureSharedPowerPublicationPermit();
  const current = () => permit?.current() ?? (isNativeRuntime !== true);
  if (!current()) return;
  const before = rules.value;
  const next = rules.value.map((item) => item.id === rule.id ? { ...item, enabled: !item.enabled } : item);
  const changed = next.find(item => item.id === rule.id)!;
  const problem = validateControllerShortcutRules([changed], oemKeys.value)[0];
  if (problem) { status.value = `无法启用：${problem}`; return; }
  const confirm = captureKeyFeedbackAction(event, changed.enabled ? 'ToggleOn' : 'ToggleOff');
  ++shortcutLoadRevision;
  busy.value = true;
  rules.value = next;
  const optimistic = rules.value;
  try {
    const synced = await persistRules(next, permit);
    if (synced && current()) {
      status.value = independentMode.value ? '全局快捷已保存；当前模式使用单独设置。' : '已保存，开关立即生效。';
      if (shortcutControlLive(trigger, presentation) && rules.value.find(item => item.id === rule.id)?.enabled === changed.enabled) confirm?.();
    }
  } catch (error) {
    if (!current()) {
      if (rules.value === optimistic) rules.value = before;
      return;
    }
    // 失败后一律回读磁盘真值（含 CAS 冲突场景），状态行再回显失败原因。
    await load().catch(() => { rules.value = before; });
    status.value = `保存失败：${(error as Error).message}`;
  } finally { busy.value = false; }
}
/** 翻页后把焦点交给本页第一行，保证手柄连续操作不被丢焦点打断。 */
async function changePage(delta: number, event: MouseEvent): Promise<void> {
  const trigger = event.currentTarget as HTMLButtonElement;
  if (busy.value || props.disabled || !props.previewActive || !isControlAvailable(trigger) || topGamepadModal(document)) return;
  const next = Math.min(Math.max(0, page.value + delta), totalPages.value - 1);
  if (next === page.value) return;
  const confirm = captureKeyFeedbackAction(event);
  previewFocus.reset();
  page.value = next;
  await nextTick();
  if (page.value !== next || !props.previewActive || !trigger.isConnected || topGamepadModal(document)) return;
  const first = gridEl.value?.querySelector<HTMLElement>('.shortcut-toggle');
  if (first && isControlAvailable(first) && focusGamepadElement(first)) confirm?.();
}
function onRulesUpdated(): void {
  if (!busy.value) void load().catch(() => undefined);
}
function applyMouseBackend(result: MouseModeState): boolean {
  if ((result.backend !== 'ymcc' && result.backend !== 'joyxoff') || !acceptMouseModeState(result)) return false;
  gamepad.value = { ...gamepad.value, mouseBackend: result.backend };
  window.dispatchEvent(new CustomEvent('mouse-mode:backend-changed', { detail: { backend: result.backend } }));
  window.dispatchEvent(new CustomEvent('gp:mouse-mode', { detail: { ...result } }));
  return true;
}
async function onMouseBackend(backend: MouseBackend, event: MouseEvent): Promise<void> {
  const owner = backendOwner;
  const currentOwner = () => !!owner && owner === backendOwner && backendScope === backendPowerKey();
  if (!backendReady.value || !currentOwner() || props.disabled || props.steamDeckActive || mouseModeState.value?.provider !== 'ymcc' || mouseBackendBusy.value || selectedMouseBackend.value === backend) return;
  const source = event.currentTarget as HTMLElement;
  const confirm = captureKeyFeedbackAction(event);
  const sequence = mouseModeState.value?.sequence ?? 0;
  mouseBackendBusy.value = true;
  mouseBackendNotice.value = '';
  mouseBackendNoticeSource = null;
  const before = gamepad.value.mouseBackend;
  try {
    const result = await setMouseBackend(backend, undefined, owner?.signal);
    if (!currentOwner()) return;
    if (!result.ok) {
      gamepad.value = { ...gamepad.value, mouseBackend: result.savedBackend ?? before };
      const message = result.error || '模拟鼠标方案不可用';
      mouseBackendNoticeSource = source;
      mouseBackendNotice.value = result.fallbackRestored ? `${message} 已保留原鼠标方案。` : message;
      return;
    }
    if (applyMouseBackend(result) && result.ok === true && result.backend === backend && result.provider === 'ymcc' &&
        result.controlAllowed === true && result.stateKnown === true && result.pending !== true &&
        !('superseded' in result && result.superseded === true) && !props.disabled && !props.steamDeckActive) {
      const current = mouseModeState.value;
      if (current?.backend === backend && current.sequence === result.sequence && current.sequence > sequence) confirm?.();
    }
  } catch (error) {
    if (!currentOwner()) return;
    gamepad.value = { ...gamepad.value, mouseBackend: before };
    const message = error instanceof Error ? error.message : String(error);
    mouseBackendNoticeSource = source;
    mouseBackendNotice.value = message.startsWith('IPC command timed out:') ? '鼠标方案响应超时，当前状态未确认。可以返回或重新选择方案。' : `方案切换失败：${message}`;
  }
  finally { if (currentOwner()) mouseBackendBusy.value = false; }
}
function retireMouseBackendNotice(element: Element) {
  if (element instanceof HTMLElement) element.inert = true;
}
function dismissMouseBackendNotice(origin: KeyFeedbackScope|null): boolean {
  const notice = mouseBackendNoticeElement.value;
  if (!mouseBackendNotice.value || !notice?.isConnected || !isControlAvailable(notice)) return false;
  const modal = topGamepadModal(document);
  if (modal && !modal.contains(notice)) return false;
  const restore = notice.contains(document.activeElement) ? mouseBackendNoticeSource : null;
  sendKeyFeedback('DefaultOk', notice, origin);
  mouseBackendNotice.value = '';
  mouseBackendNoticeSource = null;
  if (restore) void nextTick(() => {
    if (restore.isConnected && isControlAvailable(restore) &&
        (document.activeElement === document.body || notice.contains(document.activeElement))) focusGamepadElement(restore);
  });
  return true;
}
function closeMouseBackendNotice(event: MouseEvent) {
  dismissMouseBackendNotice(captureKeyFeedbackPopupActivation(event));
}
function onGamepadBack(event:Event) {
  if (!event.defaultPrevented && dismissMouseBackendNotice(captureKeyFeedbackGamepadPower())) event.preventDefault();
}

onMounted(() => {
  // Device catalog is immutable within this native session: one read, no polling.
  if (!props.mouseSettingsOnly) void oemKeysGet().then(value => { oemKeys.value = value; }).catch(() => undefined);
  void load().catch((error) => { status.value = `读取失败：${(error as Error).message}`; });
  window.addEventListener('ipc:gamepad-back', onGamepadBack);
  window.addEventListener(SYNC_EVENT, onRulesUpdated);
});
watch(() => props.mouseSettingsOnly, enabled => {
  stopBackendPower?.();
  stopBackendPower = undefined;
  backendScope = undefined;
  retireBackend();
  backendReady.value = isNativeRuntime !== true;
  if (!enabled) return;
  if (isNativeRuntime === true) stopBackendPower = onSharedPowerLifecycle(updateBackendPower, { observeNotificationSequence: true, observeSuspendSerial: true });
  updateBackendPower(getSharedPowerLifecycle());
}, { immediate: true, flush: 'sync' });
function activateBackend() { if (!backendActive) { backendActive = true; resetBackendOwner(); } }
function deactivateBackend() { backendActive = false; retireBackend(); }
onMounted(activateBackend);
onActivated(() => { activateBackend(); void load().catch(() => undefined); });
onDeactivated(deactivateBackend);
onBeforeUnmount(() => {
  stopBackendPower?.();
  deactivateBackend();
  window.removeEventListener('ipc:gamepad-back', onGamepadBack);
  window.removeEventListener(SYNC_EVENT, onRulesUpdated);
});
</script>

<template>
  <section class="card shortcuts-card" :class="{'mouse-settings-card':mouseSettingsOnly}">
    <template v-if="!mouseSettingsOnly">
    <div class="card-head">
      <h3 class="card-title"><InlineIcon name="keyboard" /> 手柄快捷键</h3>
      <div class="shortcut-header-actions">
        <button type="button" class="shortcut-editor-open" aria-haspopup="dialog" data-key-feedback-own-cue @click="emit('open-editor', $event)">设置手柄快捷键</button>
        <span class="shortcut-count" :class="{ on: enabledCount > 0 }" role="status" aria-atomic="true">{{ enabledCount }}/{{ visibleRules.length }} 已启用</span>
      </div>
    </div>
    <Teleport :to="props.previewTarget || 'body'" :disabled="!props.previewTarget"><GamepadVisualizer :presentation-active="previewActive" :show-test-mode="false" :persona="props.persona" :diagram-artwork="props.physicalDeckArtwork ? 'steamdeck' : props.persona === 'disabled' ? 'legion-go-s' : undefined" :settings="gamepad" :highlight-buttons="highlightedButtons" :oem-keys="oemKeys" :highlight-oem-keys="highlightedOemKeys" minimum-press-feedback match-steam-deck-height /></Teleport>
    <div v-if="!visibleRules.length" class="shortcut-empty">尚无快捷规则。请在「设置手柄快捷键」中新建或恢复默认。</div>
    <div v-else ref="gridEl" class="shortcut-grid">
      <button v-for="rule in pagedRules" :key="rule.id" class="shortcut-toggle"
        :class="{ on: rule.enabled, sel: activeId === rule.id }" :disabled="disabled || busy" data-key-feedback-own-cue
        @mouseenter="previewFocus.enter(rule.id)" @mouseleave="previewFocus.leave(rule.id)" @focus="previewFocus.focus(rule.id)" @blur="previewFocus.blur(rule.id)" @click="toggleRule(rule, $event)">
        <span><b>{{ actionById(rule.actionId)?.label || '未知动作' }}</b><small>{{ originLabel(rule) }} · {{ formatInputs(rule.inputs) || '未录入输入' }}</small></span><i>{{ rule.enabled ? '开' : '关' }}</i>
      </button>
    </div>
    <div v-if="totalPages > 1" class="shortcut-pager">
      <button type="button" :disabled="disabled || busy || page === 0" data-key-feedback-own-cue @click="changePage(-1, $event)">‹ 上一页</button>
      <span>{{ '第 ' + (page + 1) + '/' + totalPages + ' 页 · 共 ' + rules.length + ' 条' }}</span>
      <button type="button" :disabled="disabled || busy || page >= totalPages - 1" data-key-feedback-own-cue @click="changePage(1, $event)">下一页 ›</button>
    </div>
    </template>
    <MouseModeSettings v-if="mouseSettingsOnly" :steam-deck-active="steamDeckActive" :persona="persona" :disabled="disabled || mouseBackendBusy" @backend-read="applyBackendRead"><template #backend="{busy:settingsBusy,desktopReady}">
    <div class="backend-bubble">
      <div class="mouse-mode-backends"><span>鼠标模式后端</span>
      <div class="mouse-backend-control">
        <div class="mouse-backend-buttons">
          <button type="button" :class="{ active: desktopReady && backendReady && selectedMouseBackend === 'ymcc' }" :aria-pressed="desktopReady && backendReady && selectedMouseBackend === 'ymcc'" :disabled="!desktopReady || !backendReady || disabled || mouseBackendBusy || settingsBusy || mouseModeState?.ymccAvailable === false" data-key-feedback-own-cue @click="onMouseBackend('ymcc',$event)">YMCC 鼠标</button>
          <button type="button" :class="{ active: desktopReady && backendReady && selectedMouseBackend === 'joyxoff' }" :aria-pressed="desktopReady && backendReady && selectedMouseBackend === 'joyxoff'" :disabled="!desktopReady || !backendReady || disabled || mouseBackendBusy || settingsBusy" data-key-feedback-own-cue @click="onMouseBackend('joyxoff',$event)">JoyXoff</button>
          <button type="button" class="steamdeck-backend" :class="{active:steamMouseActive}" disabled :aria-pressed="steamMouseActive" :title="steamMouseActive ? '由 Steam 管理' : '适用于 SD 真机原生模式或 SD 虚拟手柄'">SteamDeck</button>
        </div>
        <Transition name="mouse-pop" @before-leave="retireMouseBackendNotice"><div v-if="mouseBackendNotice" ref="mouseBackendNoticeElement" class="mouse-backend-popover" role="alert"><InlineIcon name="warning" size="15px" /><span>{{ mouseBackendNotice }}</span><button type="button" aria-label="关闭提示" data-key-feedback-own-cue @click="closeMouseBackendNotice">×</button></div></Transition>
      </div></div>
      <small v-if="!steamMouseActive" class="sd-backend-hint">SteamDeck：适用于 SD 真机原生模式或 SD 虚拟手柄</small>
      <SteamDeckMouseSensitivity v-if="steamMouseActive" class="mouse-mode-sensitivity" :disabled="busy || mouseBackendBusy || settingsBusy" />
      <DesktopMouseProfile v-else-if="desktopReady && backendReady && selectedMouseBackend === 'ymcc' && mouseModeState?.ymccAvailable !== false && mouseModeState?.mode && mouseModeState.mode !== 'off'" :key="persona" :disabled="disabled || mouseBackendBusy || settingsBusy || mouseModeState?.controlAllowed !== true" />
    </div>
    </template></MouseModeSettings>
    <p v-if="!mouseSettingsOnly && status" class="status-line" role="status"><InlineIcon name="check" /> {{ status }}</p>
    <button v-if="nativeSyncPending" type="button" class="shortcut-editor-open" :disabled="disabled || busy" data-key-feedback-own-cue @click="retryNativeSync">重试同步</button>
  </section>

</template>

<style scoped>
.mouse-settings-card .backend-bubble{display:block;margin:0;padding:10px}
.mouse-settings-card .mouse-mode-backends{display:flex;flex-direction:column;align-items:stretch;gap:8px}
.mouse-settings-card .mouse-backend-control{width:100%}
.mouse-settings-card .mouse-backend-buttons{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%}
.sd-backend-hint{display:block;margin-top:7px;color:var(--text-dim);font-size:11px}

.card-head { display:flex; align-items:center; justify-content:space-between; gap:12px; }.card-title{margin:0}.shortcut-empty{margin-top:10px;padding:14px 12px;border:1px dashed rgba(255,255,255,.16);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent);color:var(--text-dim);font-size:11px;line-height:1.5;text-align:center}.backend-bubble,.shortcut-toggle{border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent)}.shortcut-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:8px}.shortcut-toggle{min-height:64px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 10px;color:var(--text);text-align:left;cursor:pointer;transition:border-color .12s,background .12s,transform .08s}.shortcut-toggle:active{transform:scale(.98)}.shortcut-toggle span{display:grid;gap:3px;min-width:0}.shortcut-toggle b{font-size:12px;font-weight:inherit}.shortcut-toggle small{color:var(--text-dim);font-size:10px;line-height:1.3}.shortcut-toggle i{font-style:normal;flex:0 0 auto;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.1);color:var(--text-dim);font-size:10px;font-weight:inherit}.shortcut-toggle.on{border-color:color-mix(in srgb,var(--accent) 55%,transparent);background:color-mix(in srgb,var(--accent) 13%,transparent)}.shortcut-toggle.on i{background:var(--accent);color:#06121d}.shortcut-toggle.sel,.shortcut-toggle:focus-visible{outline:none;border-color:var(--accent);box-shadow:0 0 0 1px var(--accent),0 0 8px color-mix(in srgb,var(--accent) 40%,transparent)}.shortcut-toggle:disabled{opacity:.55;cursor:default}.shortcut-pager{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;padding:6px 9px;border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent)}.shortcut-pager button{min-height:28px;padding:0 10px;border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);border-radius:7px;background:transparent;color:var(--accent);font-size:11px;font-weight:700;cursor:pointer}.shortcut-pager button:focus-visible{outline:none;box-shadow:0 0 0 1px var(--accent),0 0 8px color-mix(in srgb,var(--accent) 40%,transparent)}.shortcut-pager button:disabled{opacity:.4;cursor:default;border-color:rgba(255,255,255,.12);color:var(--text-dim)}.shortcut-pager span{color:var(--text-dim);font-size:10px;font-weight:700}.backend-bubble{display:block;margin-top:8px;padding:8px 10px}.mouse-mode-backends>span{color:var(--text-dim);font-size:11px;font-weight:700}.mouse-backend-control{position:relative;min-width:0}.mouse-backend-buttons{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:3px;border-radius:9px;background:var(--bg-panel)}.mouse-backend-buttons button{min-height:28px;padding:4px 7px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--text-dim);font-size:10px;font-weight:700;cursor:pointer}.mouse-backend-buttons button.active{border-color:color-mix(in srgb,var(--accent) 48%,transparent);background:color-mix(in srgb,var(--accent) 18%,transparent);color:var(--accent)}.mouse-backend-buttons button:disabled{opacity:.55;cursor:default}.mouse-backend-popover{position:absolute;z-index:25;top:calc(100% + 7px);right:0;width:min(360px,calc(100vw - 24px));display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:10px;padding:12px 14px;border:1px solid color-mix(in srgb,#f5b93d 58%,transparent);border-radius:10px;background:color-mix(in srgb,var(--bg-card) 94%,#17120a);color:#ffd47a;box-shadow:0 8px 22px rgba(0,0,0,.42);font-size:12px;line-height:1.45}.mouse-backend-popover>button{width:26px;height:26px;padding:0;border:0;border-radius:6px;background:rgba(255,255,255,.08);color:inherit;cursor:pointer}.shortcut-hint{min-height:36px;margin:8px 2px 4px;color:var(--text-dim);font-size:11px;line-height:1.5}.shortcut-hint b{color:var(--accent)}.shortcut-hint .key{color:#f5b93d;font-size:1.2em;font-weight:700}.status-line{display:flex;align-items:flex-start;gap:5px;margin:9px 2px 0;color:var(--text-dim);font-size:11px;line-height:1.45}.status-line .inline-icon{color:var(--accent);margin-top:1px}.mouse-pop-enter-active,.mouse-pop-leave-active{transition:opacity .14s ease,transform .14s ease}.mouse-pop-enter-from,.mouse-pop-leave-to{opacity:0;transform:translateY(-5px)}@media(max-width:580px){.shortcut-grid{grid-template-columns:1fr}.backend-bubble{align-items:flex-start;flex-direction:column}.mouse-backend-control{width:100%}.mouse-backend-buttons{width:100%}}
/* Controller page contract: keep the top shortcut controls two-up at the
   supported 1280x720, 1280x800, and high-DPI equivalent layouts.
   2026-09-28：每页固定 8 条（2×4），超出翻页——卡片尺寸不变。 */
.shortcut-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.shortcut-grid .shortcut-toggle{min-width:0;font-weight:400}
.shortcut-header-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:0 0 auto}
.shortcut-editor-open{min-height:32px;flex:0 0 auto;padding:0 10px;border:1px solid color-mix(in srgb,var(--accent) 55%,transparent);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--accent);font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer}
.shortcut-editor-open:hover{background:color-mix(in srgb,var(--accent) 20%,transparent)}
.shortcut-editor-open:focus-visible{outline:none;box-shadow:0 0 0 1px var(--accent),0 0 8px color-mix(in srgb,var(--accent) 40%,transparent)}
@media(max-width:420px){.shortcut-header-actions{gap:5px}.shortcut-editor-open{padding:0 7px}}
.mouse-backend-buttons button{white-space:nowrap}.mouse-backend-buttons .steamdeck-backend.active:disabled{opacity:1}.backend-bubble{flex-wrap:wrap}.mouse-backend-control{max-width:100%}
@media(max-width:480px){.backend-bubble{align-items:stretch}.mouse-backend-control{width:100%}}
.mouse-mode-backends{display:flex;align-items:center;justify-content:space-between;gap:10px}.mouse-mode-sensitivity{margin-top:8px;padding:10px 0 0;border:0;border-top:1px solid var(--console-line);border-radius:0;background:transparent}
</style>

<style>
.shortcuts-card>.card-head{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;margin-bottom:10px}.shortcuts-card>.card-head>.card-title{display:flex;align-items:center;gap:5px;margin:0!important;padding:0!important;border:0!important;font-size:16px;line-height:1.4;white-space:nowrap}.shortcuts-card>.card-head>.card-title::after{display:none!important}.shortcuts-card .shortcut-header-actions{display:inline-flex;align-items:stretch;gap:0;border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);border-radius:7px;overflow:hidden;min-height:36px;background:color-mix(in srgb,var(--accent) 6%,var(--bg-input));white-space:nowrap}.shortcuts-card .shortcut-count{display:inline-flex;align-items:center;justify-content:center;padding:0 9px;min-height:34px;font-size:12px;font-weight:650;color:var(--text-dim)}.shortcuts-card .shortcut-count.on{color:var(--accent)}.shortcuts-card .shortcut-editor-open{border:0;border-right:1px solid color-mix(in srgb,var(--accent) 35%,transparent);border-radius:0;padding:0 10px;min-height:34px;font-size:13px;line-height:1.4;background:color-mix(in srgb,var(--accent) 12%,transparent)}.shortcuts-card .shortcut-editor-open:focus-visible,.shortcuts-card .shortcut-editor-open.focused{outline:2px solid var(--accent);outline-offset:-3px;box-shadow:none}
</style>

<style>
.shortcuts-card .shortcut-pager{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:8px;padding:6px;margin-top:8px}.shortcuts-card .shortcut-pager button{width:auto;min-width:0;min-height:34px;white-space:nowrap;font-size:13px;padding:5px 8px}.shortcuts-card .shortcut-pager span{white-space:nowrap;font-size:12px;text-align:center}.shortcuts-card .shortcut-header-actions .shortcut-editor-open{border-radius:0!important}
</style>
