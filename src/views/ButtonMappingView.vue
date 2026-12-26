<script setup lang="ts">
import { captureKeyFeedbackPopupActivation, feedbackOnChange, feedbackOnGamepadReturn, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { gamepadTargetInCurrentLayer, isControlAvailable } from '@/gamepad/controlScope';
// [AI:USER:CONTROLLER] 选择SteamDeck/PS5/Xbox→请求对应虚拟输出；关闭虚拟手柄→结束虚拟输出、返回本机手柄并停止相关体感联动。
// 切换、唤醒与退出不能留下旧输出继续响应；未确认恢复时须如实显示，保存选择不等于运行成功。
// 切页/重新进入不是新的开启动作；公用与当前游戏专属分别编辑，外置优先是独立选择。
// 手柄输入、虚拟输出、触摸反馈与游戏震动分别核实；具体执行见 native/main.cpp、InputHost/Program.cs，机型能力先查总库。
import { CONTROLLER_PERSONA_OPTIONS, isControllerPersona, migrateControllerPersona, type ControllerPersona } from '@/bridge/controllerPersona';
import ControllerChannelStatus from '@/components/ControllerChannelStatus.vue';
import Toggle from '@/components/Toggle.vue';
import GameProfileModeBanner from '@/components/GameProfileModeBanner.vue';
import GameProfileRemoveDialog from '@/components/GameProfileRemoveDialog.vue';
import {allowsGameCustomAutoMemory,loadGameCustomConfig,removeGameCustomProfile,restorePerformanceScheduleIfConfigured,type GameCustomProfileTarget} from '@/bridge/performanceSchedule';
import {tryAcquireQuickAction} from '@/bridge/quickActionLock';
import {focusGamepadElement} from '@/gamepad/focus';
import IntegratedPage from '@/components/IntegratedPage.vue';
import UsbipUpgradeStatus from '@/components/UsbipUpgradeStatus.vue';
import { needsSteam, orderedControllerOptions } from '@/bridge/controllerPersona';
import { gyroPresetSwitchPatch } from '@/bridge/gyroPresetModel';
import { feedbackOnSwitch } from '@/bridge/keyFeedback';
import { useVirtualTargetPolicy } from '@/bridge/virtualTargetPolicyState';
import { virtualTargetSelectionError } from '@/bridge/virtualTargetPolicy';
import { computed, nextTick, onActivated, onDeactivated, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import InlineIcon from '@/components/InlineIcon.vue';
import ControllerShortcutsCard from '@/components/ControllerShortcutsCard.vue';
import {mouseModeState} from '@/bridge/mouseModeState';
import {mouseModeText} from '@/bridge/mouseModePresentation';
import ControllerFeedbackCapabilitiesCard from '@/components/ControllerFeedbackCapabilitiesCard.vue';
import ControllerCalibrationCard from '@/components/ControllerCalibrationCard.vue';
import ControllerShortcutEditorView from '@/views/ControllerShortcutEditorView.vue';
import { compareAndSwapInputSettings, onInputSettingsChanged, VirtualStartProtectionActive, type InputSettingsSnapshot } from '@/bridge/settingsRepository';
import { invoke, isNativeRuntime, on, setGyroTelemetryInterest } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, gyroTelemetryReceiptCurrent, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleScopedReadback, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from '@/bridge/powerLifecycleState';
import { onInputShortcutRuntime, type InputShortcutRuntimeSnapshot } from '@/bridge/inputShortcutRuntimeState';
import { isUiPowerReady, isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { gamepadEnvironmentNotice, LEGACY_HIDHIDE_TARGET_MESSAGE } from '@/bridge/gamepadEnvironmentNotice';
import type { HidHideSetupSnapshot } from '@/bridge/hidHideSetupPrompt';
import { normalizeOemKeysSnapshot } from '@/bridge/controllerShortcutRules';
import { normalizeOemInputUsage, oemObservationCurrent, oneXOemObservationKeys, rogSharedVolumeObserved, type OemInputUsage } from '@/bridge/controllerFeatureStatus';
import { normalizeGyroTelemetry } from '@/bridge/inputContracts';
import { VirtualStartProtectionView, VIRTUAL_START_MAX_WAIT_MS } from '@/bridge/virtualStartProtectionView';
import { reportFrontendTrace } from '@/robust/frontendDiagnostics';
import { readGameInputEditor, saveGameInputEditor, onGameInputEditorChanged, type GameInputEditor } from '@/bridge/gameInputEditor';
import { closeJoyxoffIfRunning } from '@/bridge/gameproc';
import { acceptVirtualOutputRuntime, externalControllerPriorityPresentation, virtualOutputPresentation, type ExternalPriorityRuntimeState, type VirtualOutputPresentation, type VirtualOutputRuntimeState, type VirtualStartProtectionState } from '@/bridge/virtualOutputStatus';

// Only the current three virtual outputs are selectable or admitted.
const basePersonaOptions = CONTROLLER_PERSONA_OPTIONS;
type ControllerPage = 'controller' | 'calibration' | 'feedback';
const controllerPage = ref<ControllerPage>('controller');
let personaPresentation = 0;
const controllerPages = [{id:'controller',title:'控制器',icon:'gamepad'}, {id:'calibration',title:'校对',icon:'calibration-steam'}, {id:'feedback',title:'灯光震动',icon:'volume'}] as const;
function selectControllerPage(page: ControllerPage): void {
  if (controllerPage.value !== page) ++personaPresentation;
  controllerPage.value = page;
  void nextTick(() => controllerRoot.value?.closest('.app-content')?.scrollTo({top:0}));
}
function backToControllerSection(event: Event): void {
  if (event.defaultPrevented || editorOpen.value || profileRemoval.value || document.querySelector('.dd-open,[data-gp-modal]')) return;
  const focused = document.activeElement as HTMLElement | null;
  if (!controllerRoot.value?.contains(focused) || focused?.closest('.controller-page-tabs')) return;
  event.preventDefault();
  feedbackOnGamepadReturn(controllerRoot.value.querySelector<HTMLElement>('[data-controller-section="'+controllerPage.value+'"]'), focusGamepadElement);
}
onMounted(() => window.addEventListener('ipc:gamepad-back', backToControllerSection));
onActivated(() => window.addEventListener('ipc:gamepad-back', backToControllerSection));
onDeactivated(() => window.removeEventListener('ipc:gamepad-back', backToControllerSection));
onBeforeUnmount(() => window.removeEventListener('ipc:gamepad-back', backToControllerSection));

const virtualTargetPolicy = useVirtualTargetPolicy();
const setupSnapshot = ref<HidHideSetupSnapshot>({ driverSetup: 0, hidHideSetupNotice: 0, driverSetupRedistDir: '' });
const environmentNotice = computed(() => gamepadEnvironmentNotice(setupSnapshot.value));
function controllerTargetSelectionError(persona: unknown, enabled = true): string {
  return enabled && persona !== 'disabled' && setupSnapshot.value.hidHideUnsupportedVersion
    ? LEGACY_HIDHIDE_TARGET_MESSAGE
    : virtualTargetSelectionError(persona, virtualTargetPolicy.value, enabled);
}
const faultHoldActive = ref(false);
// Complete read-only IPC snapshots are replaced every frame. Track replacement only.
const virtualOutputRuntime = shallowRef<VirtualOutputRuntimeState | null>(null);
const physicalGyroSupported = ref<boolean | null>(null);
const deckMotionCurrent = ref<boolean | null>(null);
function clearDeckMotion() {
  if (deckMotionCurrent.value === true) deckMotionCurrent.value = false;
}
const physicalBackButtons = ref<number | null>(null);
const physicalBackButtonsCaptured = ref<number | null>(null);
let stopPhysicalGyro: (() => void) | null = null;
let stopOemObserved: (() => void) | null = null;
let stopChannelPower: (() => void) | null = null;
let stopChannelVisibility: (() => void) | null = null;
let channelStatusMounted = false;
let channelWasInactive = false;
let channelPower: SharedPowerLifecycleSnapshot | null = null;
let channelPowerReady = false;
let channelRead: { controller: AbortController; rechecked: boolean } | null = null;
let channelReadFailed = false, channelRepairSpent = false;
const oemUsage = ref<OemInputUsage | null>(null);
const capturableOemKeys = computed(() => new Set(
  oemUsage.value?.keys.filter(key => key.captureImplemented !== false).map(key => key.keyId),
));
const observedOemKeys = ref<string[]>([]);
function retireChannelRead(): void {
  const old = channelRead;
  channelRead = null;
  old?.controller.abort();
}
function repairPhysicalChannelRead(): void {
  if (!channelStatusMounted || !controllerActive || !channelPowerReady || !isUiVisible() || channelRead || !channelReadFailed || channelRepairSpent) return;
  const scope = sharedPowerOperationKey(channelPower);
  if (!scope || scope !== sharedPowerOperationKey(getSharedPowerLifecycle())) return;
  channelRepairSpent = true;
  void readPhysicalChannelCapabilities();
}
// Presentation reads only the existing OEM catalog/source state. No sensor
// enumeration, remapping, target creation or settings write is added here.
async function readPhysicalChannelCapabilities(): Promise<void> {
  if (!channelStatusMounted || !controllerActive || !channelPowerReady || !isUiVisible()) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit && isNativeRuntime) { retireChannelRead(); return; }
  retireChannelRead();
  channelReadFailed = false;
  const owner = channelRead = { controller: new AbortController(), rechecked: false };
  const options = { signal: owner.controller.signal, timeoutMs: 3000 };
  const current = () => channelRead === owner && channelStatusMounted && controllerActive && channelPowerReady &&
    isUiVisible() && (permit?.current() ?? !isNativeRuntime);
  const args = permit?.wire ?? {};
  try {
    const raw = await invoke<unknown>('oem.keys.status', args, options);
    if (!current()) return;
    if (raw && typeof raw === 'object' && (raw as { ok?: unknown }).ok === false) throw Error('OEM channel status not admitted');
    if (permit && !await confirmSharedPowerPublication({ wire: permit.wire, current }, options.signal)) return;
    if (!current()) return;
    const usage = normalizeOemInputUsage(raw);
    let state: ReturnType<typeof normalizeOemKeysSnapshot>;
    if (usage) state = usage;
    else {
      const catalog = await invoke<unknown>('oem.keys.get', args, options);
      if (!current()) return;
      if (permit && !await confirmSharedPowerPublication({ wire: permit.wire, current }, options.signal)) return;
      if (!current()) return;
      state = normalizeOemKeysSnapshot(catalog);
    }
    oemUsage.value = usage;
    if (!state.supported) { physicalBackButtons.value = null; physicalBackButtonsCaptured.value = null; return; }
    const keys = state.keys.filter(key => key.backIndex !== null);
    physicalBackButtons.value = keys.length;
    physicalBackButtonsCaptured.value = keys.filter(key => key.captureImplemented !== false).length;
  } catch { if (current()) { oemUsage.value = null; channelReadFailed = true; } }
  finally {
    if (channelRead === owner) {
      channelRead = null;
      if (channelReadFailed && !channelRepairSpent) {
        if (owner.rechecked) repairPhysicalChannelRead();
        else requestSharedPowerLifecycleReconcile('oem-channel-status-read-failed');
      }
    }
  }
}
const externalPriorityRuntime = shallowRef<ExternalPriorityRuntimeState | null>(null);
type ControllerRuntimeReceipt = {
  scope: SharedPowerWriteScope;
  priority: ExternalPriorityRuntimeState | null;
  output: VirtualOutputRuntimeState | null;
};
let pendingControllerRuntime: ControllerRuntimeReceipt | null = null;
let lastReadyControllerScope: SharedPowerWriteScope | null = null;
const powerReceiptFloor = (power: SharedPowerLifecycleSnapshot | null) =>
  [power?.generation ?? 0, power?.suspendSerial ?? 0, power?.observedNotificationSequence ?? 0];
function applyControllerRuntime(receipt: ControllerRuntimeReceipt): void {
  acceptStartProtection(receipt.output?.startProtection);
  virtualOutputRuntime.value = acceptVirtualOutputRuntime(virtualOutputRuntime.value, receipt.output, startProtectionView.read(performance.now()).requestId);
  externalPriorityRuntime.value = receipt.priority;
}
function observeControllerRuntime(wire: unknown, priority: ExternalPriorityRuntimeState | undefined, output: VirtualOutputRuntimeState | undefined): void {
  if (!Array.isArray(wire) || wire.length !== 3 || wire.some((n, i) => !Number.isSafeInteger(n) || n < (i === 0 ? 1 : 0))) return;
  const scope: SharedPowerWriteScope = [wire[0], wire[1], wire[2]];
  const receipt = { scope, priority: priority ?? null, output: output ?? null };
  const power = getSharedPowerLifecycle();
  const live = sharedPowerWriteScope(power);
  if (power?.scopeReadbackPending !== true && live?.every((n,i) => n === scope[i])) {
    applyControllerRuntime(receipt);
    return;
  }
  // The device receipt can overtake the matching Ready publication.
  // Never reuse a receipt from a scope whose Ready was already withdrawn.
  const floor = powerReceiptFloor(power);
  const atFloor = scope.every((n,i) => n === floor[i]);
  const awaitingReady = power?.phase === 'resuming' ||
    (power?.phase === 'ready' && power.known === true && power.notificationPending === true);
  if (scope.some((n,i) => n < floor[i]) ||
      (atFloor && (!awaitingReady || lastReadyControllerScope?.every((n,i) => n === scope[i]))) ||
      pendingControllerRuntime?.scope.some((n,i) => n > scope[i])) return;
  const alreadyRequested = pendingControllerRuntime?.scope.every((n,i) => n === scope[i]);
  pendingControllerRuntime = receipt;
  if (!atFloor && !alreadyRequested) requestSharedPowerLifecycleScopedReadback(scope);
}
const externalControllerPriority = ref(false);
const externalPriorityBusy = ref(false);
const externalPriorityError = ref('');
const frontendIsolationEnabled = ref(true);
const frontendIsolationBusy = ref(false);
const frontendIsolationError = ref('');
let stopInputSettings: (() => void) | null = null;
// GP-926R13 §4：恢复耗尽后的可见降级（0 无 / 1 已请求物理兜底 / 2 读回物理可用 / 3 兜底未证实）。
const recoveryFallbackState = ref(0);
// 用户裁决（2026-09-14）：DualShock 4 冲突告警机制（UI 与机制）整体移除——
// 不再监听 neteaseGvInput/viGEmBus，也不再渲染冲突提示。仅保留通用后端故障
// faultHoldActive（backendFaultHold）提示。
const editorOpen = ref(false);
const controllerPreviewHost = ref<HTMLElement | null>(null);
const snapshot = ref<InputSettingsSnapshot | null>(null);
const targetBusy = ref(false);
const startProtectionView = new VirtualStartProtectionView();
const startProtectionLocked = ref(false);
const targetProtectionNotice = ref('');
let targetSaveEpoch = 0;
let targetWaitTimer: ReturnType<typeof setTimeout> | undefined;
let targetWaitScheduledAt: number | null = null;
let targetOperationDeadline: number | null = null;
let targetOperationEpoch = 0;
let targetOperationInitialRequestId = 0;
let targetOperationPersona: ControllerPersona | null = null;
let lastProtectionExpiryRequest = -1;
function refreshTargetWait(): void {
  const now = performance.now();
  const view = startProtectionView.read(now);
  startProtectionLocked.value = view.locked;
  if (targetBusy.value && targetOperationDeadline !== null && view.requestId > targetOperationInitialRequestId) {
    // The terminal device receipt may arrive before the settings ACK. It is not a timeout.
    const observedDeadline = view.deadline ?? (view.expired ? now : null);
    if (observedDeadline !== null) targetOperationDeadline = Math.min(targetOperationDeadline, observedDeadline);
  }
  if (view.expired && view.requestId !== lastProtectionExpiryRequest) {
    lastProtectionExpiryRequest = view.requestId;
    reportFrontendTrace('gamepad-admission', { stage: view.terminal ? 'virtual-start-ui-settle-complete' : 'virtual-start-ui-wait-expired',
      requestId: view.requestId, waitingForReply: targetBusy.value, backendAdmissionChanged: false, replay: false });
  }
  if (targetOperationDeadline !== null && now >= targetOperationDeadline) {
    if (targetOperationEpoch === targetSaveEpoch && targetBusy.value) {
      reportFrontendTrace('gamepad-admission', { stage: 'virtual-start-ui-reply-timeout',
        requestEpoch: targetOperationEpoch, persona: targetOperationPersona, maxMs: VIRTUAL_START_MAX_WAIT_MS,
        backendAdmissionChanged: false, replay: false });
      ++targetSaveEpoch;
      targetBusy.value = false;
      targetProtectionNotice.value = '未收到切换结果，可重试或切回本机手柄。';
    }
    targetOperationDeadline = null;
    targetOperationEpoch = 0;
    targetOperationPersona = null;
  }
  if (!view.locked && targetProtectionNotice.value.startsWith('手柄切换处理中'))
    targetProtectionNotice.value = view.expired && !view.terminal ? '等待确认已超时，可重试或切回本机手柄。' : '';
  const deadline = view.deadline === null ? targetOperationDeadline
    : targetOperationDeadline === null ? view.deadline : Math.min(view.deadline, targetOperationDeadline);
  if (deadline === targetWaitScheduledAt) return;
  if (targetWaitTimer !== undefined) clearTimeout(targetWaitTimer);
  targetWaitTimer = undefined;
  targetWaitScheduledAt = deadline;
  // One request-scoped wakeup, never a steady input poll or a request retry.
  if (deadline !== null) targetWaitTimer = setTimeout(() => {
    targetWaitTimer = undefined;
    targetWaitScheduledAt = null;
    refreshTargetWait();
  }, Math.max(0, Math.ceil(deadline - now)));
}
function acceptStartProtection(state?: VirtualStartProtectionState): void {
  const view = startProtectionView.observe(state, performance.now());
  virtualOutputRuntime.value = acceptVirtualOutputRuntime(virtualOutputRuntime.value, virtualOutputRuntime.value, view.requestId);
  targetProtectionNotice.value = view.locked ? '手柄切换处理中，请稍候。'
    : view.expired && !view.terminal ? '等待确认已超时，可重试或切回本机手柄。' : '';
  refreshTargetWait();
}
function targetRequestCurrent(epoch: number): boolean {
  if (epoch !== targetSaveEpoch) return false;
  refreshTargetWait();
  return epoch === targetSaveEpoch;
}
function finishTargetWait(epoch: number): void {
  if (epoch !== targetSaveEpoch) return;
  targetBusy.value = false;
  if (targetOperationEpoch === epoch) {
    targetOperationDeadline = null;
    targetOperationEpoch = 0;
    targetOperationPersona = null;
  }
  refreshTargetWait();
}
const inputEditor = ref<GameInputEditor | null>(null);
const editingGame = computed(() => inputEditor.value?.gameName || '');
const gameLocked = computed(() => !inputEditor.value);

const controllerRoot = ref<HTMLElement | null>(null);
const profileRemoval = ref<{target:GameCustomProfileTarget;gameName:string;revision:string;exclude:boolean;power:ReturnType<typeof captureSharedPowerPublicationPermit>}|null>(null);
const profileRemovalBusy = ref(false), profileRemovalError = ref(''), profileRemovalNote = ref('');
let controllerActive = true, profileRemovalEpoch = 0;
function restoreControllerFocus(selector = '[data-controller-profile-exit]'): void {
  void nextTick(() => {
    if (!controllerActive) return;
    const requested = controllerRoot.value?.querySelector<HTMLElement>(selector);
    const visible = requested && requested.getClientRects().length > 0 && !requested.matches(':disabled') && !requested.closest('[hidden],[inert]');
    focusGamepadElement(visible ? requested : controllerRoot.value?.querySelector<HTMLElement>('[data-controller-section="'+controllerPage.value+'"]') || null);
  });
}
async function requestProfileRemoval(): Promise<void> {
  const editor = inputEditor.value;
  if (!controllerActive || !editor?.profile || targetBusy.value || externalPriorityBusy.value || frontendIsolationBusy.value || profileRemovalBusy.value || profileRemoval.value) return;
  const power = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !power) return;
  const target = {...editor.target}, gameName = editingGame.value, requestEpoch = ++profileRemovalEpoch;
  const ownsRead = () => controllerActive && requestEpoch === profileRemovalEpoch && power?.current() !== false;
  profileRemovalBusy.value = true; profileRemovalNote.value = '';
  try {
    const config = await loadGameCustomConfig('read-only', {displayCurrent: ownsRead});
    if (!ownsRead() || (power && !await confirmSharedPowerPublication({wire: power.wire, current: ownsRead}))) return;
    if (!ownsRead()) return;
    const current = inputEditor.value, entry = config.entries[target.exe];
    if (!current?.profile || current.ownerEpoch !== editor.ownerEpoch || current.target.exe !== target.exe || current.target.pid !== target.pid || current.target.processCreated !== target.processCreated || current.target.generation !== target.generation || !entry)
      throw new Error('当前游戏已变化，请重新确认退出专属');
    profileRemovalError.value = '';
    profileRemoval.value = {target,gameName,power,exclude:allowsGameCustomAutoMemory(config,target.exe),revision:JSON.stringify([entry,config.rtss[target.exe]])};
  } catch (error) {
    if (ownsRead()) profileRemovalNote.value = `退出专属失败：${(error as Error).message}`;
  } finally { profileRemovalBusy.value = false; }
}
function cancelProfileRemoval(): void {
  if (profileRemovalBusy.value) return;
  profileRemoval.value = null; restoreControllerFocus();
}
async function confirmProfileRemoval(): Promise<void> {
  const request = profileRemoval.value;
  if (!request || !controllerActive || profileRemovalBusy.value || frontendIsolationBusy.value) return;
  if (isNativeRuntime && !request.power?.current()) { cancelProfileRemoval(); return; }
  const release = tryAcquireQuickAction('controller-profile-remove');
  if (!release) { profileRemovalError.value = '已有其它快捷操作正在执行，请稍候'; return; }
  const requestEpoch = profileRemovalEpoch;
  const ownsPresentation = () => controllerActive && requestEpoch === profileRemovalEpoch;
  profileRemovalBusy.value = true;
  profileRemovalError.value = '';
  let deleted = false, refreshAfterDelete = false;
  try {
    await removeGameCustomProfile(request.target, request.revision, request.power, request.exclude);
    deleted = true;
    if (profileRemoval.value === request) profileRemoval.value = null;
    // The delete may have committed before a suspend edge that has not reached this page yet.
    if (request.power && !await confirmSharedPowerPublication(request.power))
      throw new Error('电源状态已变化，等待唤醒调度');
    refreshAfterDelete = true;
    await restorePerformanceScheduleIfConfigured(undefined, {ownsPowerRequest: request.power?.current});
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
  } catch (error) {
    if (ownsPresentation()) {
      if (deleted) profileRemovalNote.value = `专属已删除，恢复公用调度未完成：${(error as Error).message}`;
      else if (profileRemoval.value === request) profileRemovalError.value = (error as Error).message;
    }
  } finally {
    profileRemovalBusy.value = false;
    release();
    const canRefresh = () => ownsPresentation() && request.power?.current() !== false;
    if (refreshAfterDelete && canRefresh()) {
      await loadTarget().catch(() => undefined);
      if (canRefresh()) restoreControllerFocus('.persona-btn.active:not(:disabled)');
    }
  }
}

let stopOverride: (() => void) | null = null;
let stopBackendState: (() => void) | null = null;
let stopShortcutRuntime: (() => void) | null = null;
const shortcutRuntime = ref<InputShortcutRuntimeSnapshot | null>(null);
function observeShortcutRuntime(): void {
  if (!channelStatusMounted || !controllerActive || stopShortcutRuntime) return;
  stopShortcutRuntime = onInputShortcutRuntime(state => {
    shortcutRuntime.value = state?.active ? state : null;
  });
}
function releaseShortcutRuntime(): void {
  stopShortcutRuntime?.();
  stopShortcutRuntime = null;
  shortcutRuntime.value = null;
}
// 2026-09-27 用户裁决：删除底部状态行与其数据源（targetStatus）——成功/失败
// 都不再回显文案；保存失败时按钮高亮停在旧值。
const targetEnabled = ref(false);
const gyroEnabled = ref(false);
const persona = ref<ControllerPersona>('disabled');
// Read-only runtime feedback must never be copied into the saved page refs.
const displayPersona = computed(() => shortcutRuntime.value?.persona ?? persona.value);
const controllerTitle = computed(() => {
  if (!snapshot.value && !shortcutRuntime.value) return '控制器';
  if (showPhysicalDeck.value) return '手柄控制';
  if (displayPersona.value === 'disabled') return '手柄控制';
  if (displayPersona.value === 'steamdeck') return 'SteamDeck';
  const selected = basePersonaOptions.find(option => option.value === displayPersona.value);
  return selected ? `${selected.label} 控制器` : '控制器';
});
const displayTargetEnabled = computed(() => shortcutRuntime.value?.virtualEnabled ?? targetEnabled.value);
// Received-key feedback belongs only to this page/machine/mode. A later mode or
// cached-page entry cannot reuse an earlier press as evidence of current input.
// Compare the actual channel values. Reading status on inspect or window show
// replaces the catalog object even when the device and its capabilities match.
watch([displayTargetEnabled, displayPersona, () => oemUsage.value?.familyId, () => oemUsage.value?.deviceClass], () => {
  observedOemKeys.value = []; physicalGyroSupported.value = null;
}, { flush: 'sync' });
const outputHeader = ref<HTMLElement|null>(null);
const steamOnline = computed(() => virtualOutputRuntime.value?.steamRunning);
const visiblePersonaOptions = computed(() => {
  const options = orderedControllerOptions(steamOnline.value);
  if (!physicalDeck.value) return options;
  return [{value:'steamdeck' as const,label:'SteamDeck实体手柄'},
    ...options.filter(o => o.value === 'dualsense-edge' || o.value === 'elite')];
});
const physicalDeck = computed(() => virtualTargetPolicy.value?.steamDeckSelfOutputBlocked === true);
// The physical option replaces OFF; it never enables self-emulation.
const showPhysicalDeck = computed(() => physicalDeck.value &&
  (!displayTargetEnabled.value || displayPersona.value === 'disabled' || displayPersona.value === 'steamdeck'));
const outputNeedsSteam = (value: string) => needsSteam(value) && !(physicalDeck.value && value === 'steamdeck');
const directDeck = computed(() => physicalDeck.value && !displayTargetEnabled.value &&
  displayPersona.value === 'disabled' && snapshot.value?.gyroMotion.activePreset === 'steam');
const channelStatus = computed<VirtualOutputPresentation>(() => {
  const status = virtualOutputStatus.value;
  if (status.text !== '虚拟手柄-未开启') return status;
  if (directDeck.value) return {tone:'off',text:'内置直连',detail:'Steam Deck 真机手柄'};
  // A running Steam process and a local XInput frame are not visibility receipts.
  if (onLocalPad.value && rogOffer.value && !setupSnapshot.value.hidHideUnsupportedVersion)
    return {tone:'warning',text:'虚拟手柄-已关闭，内置手柄仍隐藏',detail:'请检查上方的 HidHide 提示。'};
  return status;
});
const selectedOutput = computed(() => showPhysicalDeck.value ? 'steamdeck' : displayPersona.value);
const linkEnabled = computed(() => snapshot.value?.gyroMotion.virtualPadLink !== false);
function toggleLink(event: MouseEvent) {
  if (!snapshot.value || gameLocked.value || startProtectionLocked.value) return;
  feedbackOnSwitch(event, !linkEnabled.value, () => linkEnabled.value,
    (value, accepted) => void saveControllerOwnership('virtualPadLink', value, accepted));
}
// 2026-09-30 用户裁决：背部按键气泡不再写死固定说明，改为如实
// 反馈当前输出人格的真实能力（陀螺仪走不走虚拟手柄、背键能识别几个）。口径与实现对齐：
//   背键：steamdeck → InputHost BuildSteamDeckState 只置 LeftPaddle/RightPaddle
//   （M1/M2→L5/R5，2 个）；dualsense-edge → MapDsEdgePaddles 同两位（G4 四键首期未接）；
//   elite 走 BuildEliteState 不消费 backButtons；disabled 只表示没有虚拟通道，物理能力另取回执。
//   陀螺仪：带 IMU 通道的虚拟手柄（SteamDeck / PS5）支持；Xbox 族无 IMU → 不支持。
const PERSONA_CAPABILITIES: Record<string, { gyro: boolean; backButtons: number }> = {
  disabled: { gyro: false, backButtons: 0 },
  steamdeck: { gyro: true, backButtons: 2 },
  'dualsense-edge': { gyro: true, backButtons: 2 },
  elite: { gyro: false, backButtons: 0 },
};
const virtualOutputStatus = computed<VirtualOutputPresentation>((previous) => {
  const blocked = controllerTargetSelectionError(displayPersona.value, displayTargetEnabled.value);
  const next = blocked ? { text: '虚拟手柄-本机不可用', detail: blocked, tone: 'warning' as const }
    : virtualOutputPresentation(virtualOutputRuntime.value, displayTargetEnabled.value, displayPersona.value, targetBusy.value, externalPriorityRuntime.value);
  // Axis-only frames carry new runtime objects, but need not rerender the channel card.
  return previous && previous.text === next.text && previous.detail === next.detail && previous.tone === next.tone
    ? previous : next;
});
const externalPriorityStatus = computed(() => {
  if (externalPriorityError.value) return { text: externalPriorityError.value, detail: '设置未保存，请重试。', tone: 'warning' };
  return externalControllerPriorityPresentation(externalPriorityRuntime.value, externalControllerPriority.value, externalPriorityBusy.value);
});
const externalPriorityDescription = computed(() => externalPriorityStatus.value.text + '。' + externalPriorityStatus.value.detail);
const personaCapability = computed(() => PERSONA_CAPABILITIES[displayPersona.value] || PERSONA_CAPABILITIES.disabled);
// 背键映射（背键映射A任务书 2026-09-14 S6；2026-09-24 operator 裁决"开关去掉 改为常开"）：
// 桥只剩信息栏，无开关；输出人格支持背键位即生效。
// 真 Steam Deck 物理机自带背键（native 门控永不挂）。
// 2026-09-27 用户裁决：页面不再显示背部按键提示小字（功能一字未改），
// 原先只为提示文案服务的机器判定（machineFamily）随之移除。
// 用户裁决（2026-09-16）：删除「配置状态 / 运行时闭口」展示块的 computed
// 数据源——页面不再呈现内部账本字段（applyStatus / closure）。
// `outputTarget.closure` 是持久化配置元数据而非 Coordinator/InputHost 运行时
// 回执；不作为运行时闭口声明呈现。

// Runtime intent persists for live native consumption only; cold-start intent lives in startupDesired.
let loadGeneration = 0;
function applyInputSnapshot(input: InputSettingsSnapshot): void {
  // A late read/save reply must never roll the page back to an older revision.
  if (snapshot.value && input.revision < snapshot.value.revision) return;
  snapshot.value = input;
  externalControllerPriority.value = input.ownership?.externalControllerPriority === true;
  frontendIsolationEnabled.value = input.ownership?.frontendIsolationEnabled !== false;

  targetEnabled.value = input.outputTarget?.buttonMappingEnabled === true;
  gyroEnabled.value = input.outputTarget?.gyroEnabled === true;
  const value = String(input.outputTarget?.persona || 'disabled');
  persona.value = migrateControllerPersona(value);   // 批112
}
async function loadTarget(): Promise<void> {
  const permit = captureSharedPowerPublicationPermit();
  if (!controllerActive || (isNativeRuntime && !permit)) return;
  const generation = ++loadGeneration;
  const current = () => controllerActive && generation === loadGeneration && (permit?.current() ?? !isNativeRuntime);
  const editor = await readGameInputEditor();
  if (!current()) return;
  if (permit && !await confirmSharedPowerPublication({ wire: permit.wire, current })) return;
  if (current()) publishInputEditor(editor);
}
function publishInputEditor(editor: GameInputEditor): void {
  if (snapshot.value && editor.input.revision < snapshot.value.revision) return;
  inputEditor.value = editor;
  applyInputSnapshot(editor.input);
}
async function saveControllerOwnership(field: 'frontendIsolationEnabled' | 'externalControllerPriority' | 'virtualPadLink', requested: boolean, accepted: () => void): Promise<void> {
  const link = field === 'virtualPadLink';
  const isolation = field !== 'externalControllerPriority';
  const read = (input: InputSettingsSnapshot) => link ? input.gyroMotion.virtualPadLink !== false : isolation
    ? input.ownership?.frontendIsolationEnabled !== false : input.ownership?.externalControllerPriority === true;
  const baseline = !requested;
  if (!snapshot.value || read(snapshot.value) !== baseline || frontendIsolationBusy.value || externalPriorityBusy.value ||
      targetBusy.value || (isolation && startProtectionLocked.value) || profileRemovalBusy.value) return;
  const row = controllerRoot.value?.querySelector<HTMLElement>(`[data-controller-ownership="${field}"]`);
  const presentation = personaPresentation;
  const power = getSharedPowerLifecycle();
  const powerKey = sharedPowerOperationKey(power);
  const powerPublication = captureSharedPowerPublicationPermit();
  let presentationRetired = false;
  const powerCurrent = () => {
    if (powerPublication) return powerPublication.current();
    if (isNativeRuntime) return false;
    const live = getSharedPowerLifecycle();
    return powerKey ? sharedPowerOperationKey(live) === powerKey && isUiPowerReady(live) : live === power && (!live || isUiPowerReady(live));
  };
  const readbackCurrent = () => powerCurrent() && controllerActive && presentation === personaPresentation;
  const confirmReadbackPower = async () => {
    if (!readbackCurrent()) return false;
    if (powerPublication && !await confirmSharedPowerPublication({
      wire: powerPublication.wire, current: readbackCurrent,
    }).catch(() => false)) return false;
    return readbackCurrent();
  };
  const current = () => readbackCurrent() && !presentationRetired && isUiVisible() && controllerPage.value === 'controller' &&
    !editorOpen.value && !profileRemoval.value && !!row && isControlAvailable(row) && gamepadTargetInCurrentLayer(row);
  if (!current()) return;
  const busy = isolation ? frontendIsolationBusy : externalPriorityBusy;
  const error = isolation ? frontendIsolationError : externalPriorityError;
  const name = link ? '陀螺仪联动' : isolation ? '呼出隔离' : '外置优先';
  const conflict = `${name}设置已被其他操作更新，请重试`;
  const failed = `${name}保存失败，请重试`;
  error.value = '';
  busy.value = true;
  const stopVisibility = onUiVisibilityChange(state => { if (!state.visible) presentationRetired = true; });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await compareAndSwapInputSettings(snapshot.value.revision, link ? { gyroMotion: { virtualPadLink: requested } } : { ownership: { [field]: requested } },
        latest => current() && (!isolation || !startProtectionLocked.value) && (!latest || read(latest.input) === baseline),
        { powerPublication: powerPublication ?? undefined });
      // A successful commit may outlive this interaction. A new scope reads its own state.
      if (!await confirmReadbackPower() || !readbackCurrent()) return;
      const committed = await readGameInputEditor();
      if (!await confirmReadbackPower() || !readbackCurrent()) return;
      publishInputEditor(committed);
      if (!current()) return;
      const actual = read(snapshot.value);
      if (result.ok === true) {
        if (read(result.value) === requested && read(committed.input) === requested && actual === requested) accepted();
        else error.value = conflict;
        return;
      }
      if (result.reason === 'revision-conflict' || result.reason === 'cancelled') {
        if (actual === requested) return; // Another writer already settled the field.
        if (result.reason === 'revision-conflict' && attempt === 0 && read(result.value) === baseline &&
            read(committed.input) === baseline && (!isolation || !startProtectionLocked.value)) continue;
        error.value = conflict;
      } else error.value = failed;
      return;
    }
  } catch {
    if (current()) {
      error.value = failed;
      await loadTarget().catch(() => undefined);
    }
  } finally { stopVisibility(); busy.value = false; }
}
const saveFrontendIsolation = (value: boolean, accepted: () => void) => saveControllerOwnership('frontendIsolationEnabled', value, accepted);
const saveExternalPriority = (value: boolean, accepted: () => void) => saveControllerOwnership('externalControllerPriority', value, accepted);
async function saveTarget(nextEnabled: boolean, nextPersona: ControllerPersona, accepted?: () => void, direct = false): Promise<void> {   // 批112
  refreshTargetWait();
  if (gameLocked.value || !snapshot.value || externalPriorityBusy.value || frontendIsolationBusy.value || profileRemovalBusy.value) return;
  if (targetBusy.value || startProtectionLocked.value) return;
  if (controllerTargetSelectionError(nextPersona, nextEnabled)) return;
  const permit = captureSharedPowerPublicationPermit();
  const powerCurrent = () => permit?.current() ?? !isNativeRuntime;
  if (!powerCurrent() || !inputEditor.value) return;
  const editorAtRequest = inputEditor.value;
  const epoch = ++targetSaveEpoch;
  const current = () => powerCurrent() && targetRequestCurrent(epoch);
  const confirmPower = () => permit ? confirmSharedPowerPublication({ wire: permit.wire, current }) : Promise.resolve(current());
  targetProtectionNotice.value = '';
  targetBusy.value = true;
  targetOperationEpoch = epoch;
  targetOperationInitialRequestId = startProtectionView.read(performance.now()).requestId;
  targetOperationPersona = nextPersona;
  targetOperationDeadline = performance.now() + VIRTUAL_START_MAX_WAIT_MS;
  refreshTargetWait();
  try {
    // Steam owns mouse mapping for a SteamDeck target.
    if (nextPersona === 'steamdeck') void closeJoyxoffIfRunning(permit ?? undefined).catch(() => undefined);
    const patch: Record<string, unknown> = {
      outputTarget: { buttonMappingEnabled: nextEnabled, persona: nextPersona },
    };
    // 切回本机手柄时陀螺仪也必须停，否则 native 仍会因 gyroEnabled 继续请求虚拟目标。
    // Direct is a physical Steam route, never a request to emulate the host.
    if (direct || (nextPersona === 'elite' && snapshot.value.gyroMotion.activePreset === 'steam') ||
        (directDeck.value && nextPersona !== 'steamdeck')) {
      const kind = direct ? 'steam' : 'fps';
      const power = direct ? gyroEnabled.value : (nextEnabled && (gyroEnabled.value || (linkEnabled.value && !targetEnabled.value)));
      (patch.outputTarget as Record<string, unknown>).gyroEnabled = power;
      patch.gyroMotion = { ...gyroPresetSwitchPatch(kind, snapshot.value.gyroMotion),
        outputMode: 'virtual-stick', enabled: power };
    } else if (nextPersona === 'disabled') {
      (patch.outputTarget as Record<string, unknown>).gyroEnabled = false;
      patch.gyroMotion = { enabled: false };
    } else if (nextEnabled && snapshot.value.gyroMotion?.virtualPadLink !== false &&
      !(snapshot.value.outputTarget?.buttonMappingEnabled === true && snapshot.value.outputTarget?.persona !== 'disabled')) {
      // Live off -> on linkage belongs to the actual button action, NOT page
      // hydration (which would override an explicit startup gyro=off choice).
      (patch.outputTarget as Record<string, unknown>).gyroEnabled = true;
      patch.gyroMotion = { enabled: true, outputMode: 'virtual-stick' };
    }
    // Read the committed revision once when returning to the physical source.
    // All player switches, including OFF, share the same bounded admission.
    const editor = nextPersona === 'disabled' ? await readGameInputEditor() : editorAtRequest;
    if (!current()) return;
    if ((direct || (nextPersona === 'disabled' && directDeck.value)) &&
        editor.input.revision !== editorAtRequest.input.revision) { await loadTarget(); return; }
    if (!current() || editor.ownerEpoch !== editorAtRequest.ownerEpoch ||
      editor.target.generation !== editorAtRequest.target.generation) return;
    const result = await saveGameInputEditor(editor, patch, () => current() &&
      !startProtectionLocked.value &&
      (!direct || physicalDeck.value) && !controllerTargetSelectionError(nextPersona, nextEnabled), permit ?? undefined);
    if (!await confirmPower() || !current()) return;
    if (result.ok === false) {
      if (result.reason === 'virtual-start-protection-active') {
        acceptStartProtection(result.startProtection);
        return;
      }
      await loadTarget();
      return;
    }
    applyInputSnapshot(result.value);
    const committedEditor = await readGameInputEditor();
    if (!await confirmPower() || !current()) return;
    publishInputEditor(committedEditor);
    const matchesSelection = (input: InputSettingsSnapshot) => input.outputTarget?.persona === nextPersona &&
      (input.outputTarget?.buttonMappingEnabled === true) === nextEnabled;
    if (!matchesSelection(result.value) || !matchesSelection(committedEditor.input) ||
        persona.value !== nextPersona || targetEnabled.value !== nextEnabled) {
      return;
    }
    // A manual selection wins over a runtime-only shortcut, even if reselecting the saved persona.
    const cleared = await invoke<{ ok?: boolean; reason?: string; startProtection?: VirtualStartProtectionState }>('input.shortcutRuntime.clear', { observeProtection: true, ...permit?.wire });
    if (!await confirmPower() || !current()) return;
    // Both successful and refused ACKs carry the producer's original deadline.
    // This observes admission only; it cannot declare target creation complete.
    if (cleared?.startProtection) acceptStartProtection(cleared.startProtection);
    if (cleared?.ok !== true) return;
    shortcutRuntime.value = null;
    if (accepted && persona.value === nextPersona && targetEnabled.value === nextEnabled) accepted();
    // S4 常驻（2026-09-15 用户定案）：关闭开关 = 停写不拆（虚拟设备保持
    // 存活、身份不变、物理手柄持续隐藏）；仅切回「本机手柄」才真正拆除解隐。
    // 2026-09-27 用户裁决：状态行整行移除，保存结果不再回显文案。
  } catch (error) {
    if (current() && error instanceof VirtualStartProtectionActive) acceptStartProtection(error.startProtection);
    /* 保存失败时保留已确认的选择。 */
  } finally { finishTargetWait(epoch); }
}
// 用户裁决（2026-09-16）：删除「启用虚拟手柄」开关——「本机手柄」即关闭态，
// 由输出控制器按钮直接控制（选中即启用，选回本机手柄即关闭/拆塔解隐）。
// 原 onTargetEnabled 已随之删除。
function onPersona(value: string | number, event: MouseEvent): void {
  const button = event.currentTarget;
  if (!snapshot.value || !inputEditor.value || !controllerActive || controllerPage.value !== 'controller' ||
      editorOpen.value || profileRemoval.value || !(button instanceof HTMLButtonElement) ||
      !controllerRoot.value?.contains(button) || !isControlAvailable(button) || !gamepadTargetInCurrentLayer(button)) return;
  refreshTargetWait();
  if (gameLocked.value || externalPriorityBusy.value || frontendIsolationBusy.value || profileRemovalBusy.value) return;
  const direct = physicalDeck.value && value === 'steamdeck';
  if (direct && !displayTargetEnabled.value && displayPersona.value === 'disabled' && !shortcutRuntime.value?.active) return;
  const next = !direct && isControllerPersona(value) ? value : 'disabled';   // 批112
  if (targetBusy.value || startProtectionLocked.value || rogRepairBusy.value) return;
  if (controllerTargetSelectionError(next)) return;
  const enabled = next !== 'disabled';
  // Returning from a runtime override changes the visible choice even if the setting already matches.
  const changed = direct !== directDeck.value || next !== displayPersona.value || enabled !== displayTargetEnabled.value;
  const origin = changed ? captureKeyFeedbackPopupActivation(event) : null;
  const presentation = personaPresentation;
  void saveTarget(enabled, next, origin ? () => {
    if (!controllerActive || presentation !== personaPresentation || controllerPage.value !== 'controller' ||
      editorOpen.value || profileRemoval.value || !controllerRoot.value?.contains(button) ||
      button.closest('[inert], [hidden], [aria-hidden="true"]') || !gamepadTargetInCurrentLayer(button) ||
      !button.getClientRects().length || getComputedStyle(button).visibility !== 'visible') return;
    sendKeyFeedback('DefaultOk', button, origin);
  } : undefined, direct);
}
// The normal OFF action returns only our own changes. Removing an older
// hide requires its own deliberate action and a matching native offer.
const rogOffer = ref(0), rogRepairBusy = ref(false), rogRepairNote = ref('');
const rogVisibilityHint = ref('');
// Native offer IDs increase across inventory changes, wake and Host replacement.
// A missing offer clears the display, not the newest or settled ID.
let newestRogOffer = 0, settledRogOffer = 0;
// Only the native foreground watch / in-flight refresh pause the action.
// An empty XInput mask alone is never authority to block a HID repair.
const rogOwnerBusy = computed(() => rogVisibilityHint.value === 'isolation' || rogVisibilityHint.value === 'refresh');
const rogRepairHint = computed(() => {
  if (rogVisibilityHint.value === 'isolation') return '请先关闭“呼出隔离”和“模拟鼠标”，等内置手柄重新连接。';
  if (rogVisibilityHint.value === 'refresh') return '正在归还手柄，刷新结束后即可操作。';
  if (rogVisibilityHint.value === 'no-input') return '暂未读到本机输入。如果刚关闭隔离，请稍候再试。';
  return '';
});
const onLocalPad = computed(() => !displayTargetEnabled.value && displayPersona.value === 'disabled');
const rogRepairBlocked = computed(() => !onLocalPad.value || !rogOffer.value || rogOwnerBusy.value || rogRepairBusy.value ||
  targetBusy.value || startProtectionLocked.value || gameLocked.value || externalPriorityBusy.value ||
  frontendIsolationBusy.value || profileRemovalBusy.value || !!profileRemoval.value || !snapshot.value);
async function returnRogVisibility(event: MouseEvent) {
  const button = event.currentTarget;
  if (rogRepairBlocked.value || !controllerActive || !channelPowerReady || !isUiVisible() || editorOpen.value ||
      controllerPage.value !== 'controller' || !(button instanceof HTMLButtonElement) ||
      !controllerRoot.value?.contains(button) || !isControlAvailable(button) || !gamepadTargetInCurrentLayer(button)) return;
  const power = captureSharedPowerPublicationPermit();
  if (!power?.current()) return;
  const presentation = personaPresentation, offer = rogOffer.value;
  const current = () => controllerActive && presentation === personaPresentation && power.current() &&
    onLocalPad.value && newestRogOffer === offer && (!rogOffer.value || rogOffer.value === offer);
  rogRepairBusy.value = true;
  rogRepairNote.value = '';
  try {
    const result = await invoke<{ok: boolean; reason: string}>('gamepad.rog.returnVisibility',
      { offer, ...power.wire }, { timeoutMs: 15000 });
    if (!current()) return;
    if (result.ok === true && (result.reason === 'exact-game-path-clear' || result.reason === 'already-clear')) {
      settledRogOffer = offer;
      rogOffer.value = 0;
      rogVisibilityHint.value = '';
      rogRepairNote.value = '已确认内置手柄不在隐藏名单中。请切回 Steam 或游戏检查输入。';
    } else if (result.reason === 'isolation') {
      rogRepairNote.value = '手柄隔离正在使用此设备，请先关闭呼出隔离和模拟鼠标，再重试。';
    } else if (result.reason === 'refresh-pending' || result.reason === 'device-changed') {
      rogRepairNote.value = '尚未确认原内置手柄，未更改隐藏设置。请等手柄重新连接后再试。';
    } else if (result.reason === 'busy') {
      rogRepairNote.value = '手柄正在切换，请稍后重试。';
    } else if (result.reason === 'configuration-changed' || result.reason === 'expired') {
      rogRepairNote.value = '手柄或隐藏名单已变化，未执行旧操作。请重新核对 HidHide 设置。';
    } else if (result.reason === 'readback-unknown' || result.reason === 'readback-mismatch') {
      rogRepairNote.value = '未能确认隐藏名单的变化。请再次点击恢复，核对内置手柄是否仍被隐藏。';
    } else {
      rogRepairNote.value = '未能确认解除隐藏。请检查 HidHide 配置及内置手柄连接。';
    }
  } catch {
    if (current()) rogRepairNote.value = '未收到解除隐藏的确认，请检查 HidHide 配置。';
  } finally { rogRepairBusy.value = false; }
}
onMounted(() => {
  channelStatusMounted = true;
  observeShortcutRuntime();
  stopChannelPower = onSharedPowerLifecycle(state => {
    const previous = channelPower;
    const wasReady = channelPowerReady;
    channelPower = state;
    if (profileRemoval.value?.power?.current() === false) profileRemoval.value = null;
    channelPowerReady = isUiPowerReady(state) && state.scopeReadbackPending !== true;
    const nextRuntimeScope = channelPowerReady ? sharedPowerOperationKey(state) : undefined;
    if (nextRuntimeScope) lastReadyControllerScope = sharedPowerWriteScope(state);
    if (!nextRuntimeScope || nextRuntimeScope !== sharedPowerOperationKey(previous)) {
      externalPriorityRuntime.value = null;
      virtualOutputRuntime.value = null;
      rogOffer.value = 0;
      rogVisibilityHint.value = '';
      rogRepairNote.value = '';
    }
    if (pendingControllerRuntime) {
      const pending = pendingControllerRuntime;
      const floor = powerReceiptFloor(state);
      const atFloor = pending.scope.every((n,i) => n === floor[i]);
      if (pending.scope.some((n,i) => n < floor[i]) || (atFloor && state.phase === 'suspended')) pendingControllerRuntime = null;
      else if (nextRuntimeScope && atFloor) {
        pendingControllerRuntime = null;
        applyControllerRuntime(pending);
      }
    }
    const newPeriod = previous !== null &&
      (previous.generation !== state.generation || previous.suspendSerial !== state.suspendSerial ||
        (previous.admissionRevision ?? 0) !== (state.admissionRevision ?? 0));
    const newObservation = previous?.observedNotificationSequence !== state.observedNotificationSequence;
    const newPublication = previous?.publicationRevision !== state.publicationRevision;
    const admitted = !!sharedPowerWriteScope(state), wasAdmitted = !!sharedPowerWriteScope(previous);
    const newAdmission = admitted && !wasAdmitted;
    if (!channelPowerReady || newPeriod || isNativeRuntime && wasAdmitted && !admitted) {
      retireChannelRead();
      channelReadFailed = channelRepairSpent = false;
      oemUsage.value = null;
      observedOemKeys.value = [];
      clearDeckMotion();
      physicalGyroSupported.value = physicalBackButtons.value = physicalBackButtonsCaptured.value = null;
    }
    // Use a newer public observation to repair a lost reply once per Ready period.
    const repairChannel = controllerActive && isUiVisible() && (newObservation || newPublication) && channelReadFailed && !channelRepairSpent;
    if (channelPowerReady && (!wasReady || newPeriod || newAdmission ||
        channelRead && (newObservation || newPublication) || repairChannel)) {
      if (repairChannel) channelRepairSpent = true;
      void readPhysicalChannelCapabilities();
    }
    if (isNativeRuntime && controllerActive && channelPowerReady && (!wasReady || newPeriod || newObservation ||
        previous?.publicationRevision !== state.publicationRevision)) void loadTarget().catch(() => undefined);
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true, onReadyRecheck: state => {
    if (!channelStatusMounted || !controllerActive || !channelPowerReady || channelRepairSpent) return;
    const scope = sharedPowerOperationKey(state);
    if (!scope || scope !== sharedPowerOperationKey(channelPower) || scope !== sharedPowerOperationKey(getSharedPowerLifecycle())) return;
    if (channelRead) channelRead.rechecked = true;
    else repairPhysicalChannelRead();
  } });
  stopChannelVisibility = onUiVisibilityChange(({ visible }, source) => {
    if (!visible) retireChannelRead();
    else if (source !== 'initial' && !channelRead) void readPhysicalChannelCapabilities();
  });
  stopPhysicalGyro = on<{ neptuneBuiltIn?: boolean; sensorPresent?: boolean; gamepadMotionPlane?: unknown }>('gyro.telemetry', state => {
    if (!controllerActive || !channelPowerReady) return;
    if (isNativeRuntime && !gyroTelemetryReceiptCurrent(state, getSharedPowerLifecycle())) return;
    // This is the existing passive feed. A virtual Deck persona alone cannot identify the chassis.
    if (state?.neptuneBuiltIn === true) {
      deckMotionCurrent.value = state.sensorPresent === true;
      return;
    }
    clearDeckMotion();
    if (!displayTargetEnabled.value) return;
    if (state?.sensorPresent === true || normalizeGyroTelemetry(state)?.gamepadMotionPlane)
      physicalGyroSupported.value = true;
  });
  setGyroTelemetryInterest(physicalGyroSupported, true);
  // OneX firmware chords can press and release between gamepad.state snapshots.
  // This receipt only marks observed input; the preview keeps actual held state.
  stopOemObserved = on<unknown>('oem.keys.observed', receipt => {
    if (!controllerActive || !channelPowerReady || !channelStatusMounted) return;
    const power = getSharedPowerLifecycle();
    if (!oemObservationCurrent(receipt, power)) return;
    const keys = rogSharedVolumeObserved(receipt, oemUsage.value)
      ? ['rog-shared-volume'] : oneXOemObservationKeys(receipt, oemUsage.value);
    if (keys.some(key => !observedOemKeys.value.includes(key)))
      observedOemKeys.value = [...new Set([...observedOemKeys.value, ...keys])];
  });
  stopInputSettings = onInputSettingsChanged(() => { void loadTarget().catch(() => undefined); void readPhysicalChannelCapabilities(); });
  stopOverride = onGameInputEditorChanged(() => {
    void loadTarget().catch(() => undefined);
  });
  void loadTarget().catch(() => undefined);
  // Native publishes the read-only backend state with gamepad.state; the card
  // only re-renders, it never disables anything. 用户裁决（2026-09-14）：
  // DS4 冲突告警已整体移除，不再消费 virtualInputConflicts。
  stopBackendState = on<HidHideSetupSnapshot & { rogVisibilityOffer?: number; rogVisibilityHint?: string; backendFaultHold?: boolean; recoveryFallback?: number; virtualOutput?: VirtualOutputRuntimeState; externalPriority?: ExternalPriorityRuntimeState; inputReceiptPowerScope?: unknown; inputReceiptPowerPublicationRevision?: unknown; oemPressedKeys?: string[] }>('gamepad.state', (state) => {
    if (controllerActive && channelStatusMounted && channelPowerReady && Array.isArray(state.oemPressedKeys) && state.oemPressedKeys.length && oemUsage.value) {
      const power = getSharedPowerLifecycle();
      const live = isUiPowerReady(power) ? sharedPowerWriteScope(power) : null;
      const scope = state.inputReceiptPowerScope;
      const publication = state.inputReceiptPowerPublicationRevision;
      if (!power?.publicationAdmissionReused && Array.isArray(scope) && scope.length === 3 &&
          live?.every((n, i) => n === scope[i]) &&
          (publication === undefined || (Number.isSafeInteger(publication) && publication === power?.publicationRevision))) {
        const known = capturableOemKeys.value;
        const pressed = state.oemPressedKeys.filter(key => typeof key === 'string' && known.has(key));
        if (pressed.some(key => !observedOemKeys.value.includes(key))) observedOemKeys.value = [...new Set([...observedOemKeys.value, ...pressed])];
      }
    }
    const driverSetup = state.driverSetup ?? 0;
    const hidHideSetupNotice = state.hidHideSetupNotice ?? 0;
    const driverSetupRedistDir = state.driverSetupRedistDir ?? '';
    const hidHideUnsupportedVersion = typeof state.hidHideUnsupportedVersion === 'string' ? state.hidHideUnsupportedVersion : '';
    const hidHideMaintenanceExit = state.hidHideMaintenanceExit ?? -1;
    const previousSetup = setupSnapshot.value;
    // Runtime feedback can change frequently; only display fields invalidate the notice.
    if (previousSetup.driverSetup !== driverSetup || previousSetup.hidHideSetupNotice !== hidHideSetupNotice || previousSetup.driverSetupRedistDir !== driverSetupRedistDir || previousSetup.hidHideUnsupportedVersion !== hidHideUnsupportedVersion || previousSetup.hidHideMaintenanceExit !== hidHideMaintenanceExit) {
      setupSnapshot.value = { driverSetup, hidHideSetupNotice, driverSetupRedistDir, hidHideUnsupportedVersion, hidHideMaintenanceExit };
    }
    observeControllerRuntime(state.inputReceiptPowerScope, state.externalPriority, state.virtualOutput);
    const offer = state.rogVisibilityOffer;
    const nextOffer = Number.isSafeInteger(offer) && offer > 0 ? offer : 0;
    if (!nextOffer || (nextOffer >= newestRogOffer && nextOffer > settledRogOffer)) {
      if (nextOffer) newestRogOffer = nextOffer;
      const hint = nextOffer ? state.rogVisibilityHint ?? '' : '';
      if (nextOffer !== rogOffer.value || hint !== rogVisibilityHint.value) {
        rogVisibilityHint.value = hint;
        rogOffer.value = nextOffer;
        rogRepairNote.value = '';
      }
    }
    faultHoldActive.value = state.backendFaultHold === true;
    recoveryFallbackState.value = state.recoveryFallback ?? 0;
  });
});
onBeforeUnmount(() => {
  channelStatusMounted = false; retireChannelRead(); releaseShortcutRuntime(); stopChannelPower?.(); stopChannelPower = null;
  stopChannelVisibility?.(); stopChannelVisibility = null;
  pendingControllerRuntime = null;
  lastReadyControllerScope = null;
  stopPhysicalGyro?.();
  setGyroTelemetryInterest(physicalGyroSupported, false);
  stopOemObserved?.();
  ++targetSaveEpoch;
  targetOperationDeadline = null; targetOperationEpoch = 0; targetOperationPersona = null;
  if (targetWaitTimer !== undefined) clearTimeout(targetWaitTimer);
  targetWaitTimer = undefined; targetWaitScheduledAt = null;
  controllerActive = false; ++profileRemovalEpoch; profileRemoval.value = null;
  stopOverride?.(); stopBackendState?.(); stopInputSettings?.();
});
onActivated(() => { controllerActive=true; observeShortcutRuntime(); setGyroTelemetryInterest(physicalGyroSupported, true); refreshTargetWait(); void loadTarget().catch(() => undefined); if (channelWasInactive) { channelWasInactive=false; void readPhysicalChannelCapabilities(); } });
// The controller page is cached by KeepAlive. Do not leave a Teleport-ed
// modal visible after navigating to another page.
onDeactivated(() => { controllerActive=false; ++personaPresentation; ++loadGeneration; setGyroTelemetryInterest(physicalGyroSupported, false); channelWasInactive=true; retireChannelRead(); releaseShortcutRuntime(); observedOemKeys.value=[]; physicalGyroSupported.value=null; clearDeckMotion(); ++profileRemovalEpoch; editorOpen.value=false; profileRemoval.value=null; });
let shortcutEditorOrigin: KeyFeedbackScope | null = null;
let shortcutEditorEntry: { button: HTMLButtonElement; presentation: number } | null = null;
function openShortcutEditor(event: MouseEvent): void {
  const button = event.currentTarget;
  if (editorOpen.value || !controllerActive || controllerPage.value !== 'controller' || !isUiVisible() ||
      !(button instanceof HTMLButtonElement) || !controllerRoot.value?.contains(button) ||
      !isControlAvailable(button) || !gamepadTargetInCurrentLayer(button)) return;
  shortcutEditorEntry = { button, presentation: personaPresentation };
  shortcutEditorOrigin = captureKeyFeedbackPopupActivation(event);
  editorOpen.value = true;
}
function closeShortcutEditor(restoreFocus: boolean): void {
  const entry = shortcutEditorEntry;
  shortcutEditorEntry = shortcutEditorOrigin = null;
  editorOpen.value = false;
  if (restoreFocus && entry) void nextTick(() => {
    if (document.activeElement === document.body && isUiVisible() && controllerActive && !editorOpen.value &&
        controllerPage.value === 'controller' && personaPresentation === entry.presentation &&
        controllerRoot.value?.contains(entry.button) && isControlAvailable(entry.button) && gamepadTargetInCurrentLayer(entry.button)) {
      focusGamepadElement(entry.button);
    }
  });
}
</script>

<template>
  <IntegratedPage :title="controllerTitle" hide-heading>
  <div ref="controllerRoot" class="page controller-page controller-paged" :data-controller-panel="controllerPage" data-gp-scope="controller-page" data-gp-spatial="nearest">
    <header class="console-heading controller-unified-header"><h1 class="controller-page-title"><InlineIcon :name="controllerPage==='calibration'?'calibration-steam':'gamepad'"/><span>{{controllerPage==='controller'?controllerTitle:controllerPage==='calibration'?'校对':'灯光与震动'}}</span></h1><div v-if="controllerPage==='controller'" class="controller-heading-actions">
        <Toggle :model-value="frontendIsolationEnabled" label="呼出隔离" data-controller-ownership="frontendIsolationEnabled" compact
          title="开启时，YMCC 呼出或最大化会隔离后台手柄输入，界面导航仍可用；关闭时允许手柄输入传递到后台。"
          aria-describedby="frontend-isolation-status"
          :disabled="!snapshot || frontendIsolationBusy || targetBusy || startProtectionLocked || externalPriorityBusy || profileRemovalBusy || !!profileRemoval"
          :commit="saveFrontendIsolation" />
        <Toggle :model-value="externalControllerPriority" label="外置优先" data-controller-ownership="externalControllerPriority" compact aria-describedby="external-priority-status" :title="externalPriorityDescription" :disabled="!snapshot || externalPriorityBusy || frontendIsolationBusy || targetBusy || profileRemovalBusy || !!profileRemoval" :commit="saveExternalPriority"/>
      </div><span v-if="controllerPage==='controller' && mouseModeState?.on && mouseModeState.stateKnown && mouseModeState.provider === 'ymcc'" class="controller-mouse-active" role="status"><InlineIcon name="mouse"/>{{mouseModeState.verification === 'process-liveness' ? '鼠标映射待确认' : '模拟鼠标开启'}}</span><span v-if="controllerPage==='feedback'" class="controller-current-persona"><InlineIcon name="gamepad"/>当前设备</span><span id="external-priority-status" class="policy-accessible-status" role="status" aria-live="polite">{{externalPriorityDescription}}</span></header>
    <GameProfileModeBanner v-if="editingGame" class="controller-profile-banner" :game-name="editingGame"><template #actions><button class="controller-profile-exit" data-controller-profile-exit data-gp-pane="controller-editor" :disabled="targetBusy || externalPriorityBusy || frontendIsolationBusy || profileRemovalBusy" @click="requestProfileRemoval">退出专属</button></template></GameProfileModeBanner>
    <p v-if="profileRemovalNote" class="controller-profile-note" role="status">{{profileRemovalNote}}</p>
    <nav class="controller-page-tabs" :style="{ gridTemplateColumns: 'repeat(' + controllerPages.length + ', minmax(0, 1fr))' }" data-gp-pane="controller-editor" aria-label="控制器分区"><button v-for="page in controllerPages" :key="page.id" type="button" :data-controller-section="page.id" :aria-pressed="controllerPage===page.id" data-key-feedback-own-cue @click="feedbackOnChange($event, 'InnerTabs', page.id, () => controllerPage, () => selectControllerPage(page.id))"><InlineIcon :name="page.icon"/><span>{{page.title}}</span></button></nav>
    <div class="controller-page-content" data-gp-pane="controller-editor">
    <div v-show="controllerPage==='controller'" class="controller-general-panel">
    <!-- 2026-09-27 用户裁决：虚拟手柄卡移到页面顶部（手柄快捷操作之上）。 -->
    <section class="card virtual-card">


      <!-- 用户裁决（2026-09-16）：去掉「启用虚拟手柄」开关（「本机手柄」即关闭态）
           与说明小字；输出控制器四按钮改为性能调度同款独立按钮行（无 bubble
           包裹，按钮直接落在卡片上，具有独立外轮廓）。 -->
      <div class="persona-block">
        <UsbipUpgradeStatus errors-only />
        <!-- Environment preparation is advisory, including future driver versions and unknown inventories.
             Only actual backend/output failures below describe a failed virtual controller. -->

        <div v-if="environmentNotice" :class="environmentNotice.tone === 'warning' ? 'fault-line' : 'environment-note'" role="status">
          <strong>{{ environmentNotice.title }}</strong><span class="environment-instructions">{{ environmentNotice.description }}</span>
        </div>
        <div v-if="onLocalPad && rogOffer && !setupSnapshot.hidHideUnsupportedVersion" class="fault-line">
          <strong role="status">内置手柄被隐藏，Steam 和游戏可能找不到手柄</strong>
          <span>关闭虚拟手柄不会解除这条 HidHide 记录。若不是其他软件有意隐藏，请点下方恢复。</span>
          <span v-if="rogRepairHint" role="status">{{ rogRepairHint }}</span>
          <button type="button" class="rog-repair" :disabled="rogRepairBlocked" @click="returnRogVisibility">
            {{ rogRepairBusy ? '正在核对…' : '恢复内置手柄（仅解除隐藏）' }}
          </button>
        </div>
        <p v-if="onLocalPad && rogRepairNote" class="field-hint" role="status">{{ rogRepairNote }}</p>
        <div v-if="!setupSnapshot.hidHideUnsupportedVersion && targetEnabled && faultHoldActive" class="fault-line">
          <strong>虚拟输出已停写</strong>
          <span>后端创建或输入输出失败，已停止虚拟输出。请导出日志查看原因，重新选择虚拟手柄可重试。</span>
        </div>
        <div v-else-if="!setupSnapshot.hidHideUnsupportedVersion && targetEnabled && recoveryFallbackState > 0" class="fault-line">
          <strong>虚拟未恢复</strong>
          <span>{{ recoveryFallbackState === 2 ? '已请求物理兜底（读回：物理可用）。' : '已请求物理兜底（读回结果见日志）。' }}请重新开关虚拟手柄或切换人格重试。</span>
        </div>
        <p v-if="frontendIsolationError" id="frontend-isolation-status" class="field-hint" role="alert">{{ frontendIsolationError }}</p>
        <div class="output-heading">
          <div ref="outputHeader"/>
          <span :class="{online:steamOnline}">{{steamOnline===true?'● Steam 已开启':steamOnline===false?'● 未检测到 Steam':'● Steam 待确认'}}</span>
        </div>
        <div class="persona-actions" :class="{physical:physicalDeck}">
          <button
            v-for="o in visiblePersonaOptions"
            :key="o.value"
            type="button"
            class="persona-btn"
            :class="{ active: o.value === selectedOutput, offline:steamOnline===false && outputNeedsSteam(o.value) }"
            :data-gp-initial-focus="o.value === (physicalDeck?'steamdeck':'disabled') ? 'true' : undefined"
            :disabled="gameLocked || rogRepairBusy || (targetBusy || startProtectionLocked) || externalPriorityBusy || frontendIsolationBusy || profileRemovalBusy || !snapshot || (!(physicalDeck && o.value==='steamdeck') && !!controllerTargetSelectionError(o.value))"
            :title="physicalDeck && o.value==='steamdeck'?'内置直连':controllerTargetSelectionError(o.value)"
            data-key-feedback-own-cue
            @click="onPersona(o.value, $event)"
          >{{ o.label }}</button>
        </div>
<p v-if="startProtectionLocked || targetProtectionNotice" class="field-hint" role="status" aria-live="polite">{{ targetProtectionNotice || '手柄切换处理中，请稍候。' }}</p>
        <div v-if="steamOnline===false && outputNeedsSteam(selectedOutput)" class="steam-advisory" role="status">未检测到 Steam，可能无法使用</div>
        <div class="controller-preview-row">
          <ControllerChannelStatus :header="outputHeader" :link-enabled="linkEnabled" :toggle-link="toggleLink" :status="channelStatus" :gyro-supported="personaCapability.gyro" :gyro-enabled="shortcutRuntime?.gyroEnabled ?? gyroEnabled" :back-buttons="personaCapability.backButtons" :deck-motion-current="deckMotionCurrent" :physical-gyro-supported="physicalGyroSupported" :physical-back-buttons="physicalBackButtons" :physical-back-buttons-captured="physicalBackButtonsCaptured" :usage="oemUsage" :virtual-enabled="displayTargetEnabled" :persona="displayPersona" :observed-keys="observedOemKeys" @inspect-keys="readPhysicalChannelCapabilities">
            <div ref="controllerPreviewHost" class="controller-preview-host" aria-label="现有手柄实时预览"/>
          </ControllerChannelStatus>
        </div>
      </div>
      <!-- 背键映射（2026-09-24 operator 裁决：去掉开关、改为**常开**。
           输出人格支持背键位即生效（native 侧同日常开）；真 Deck 物理机仍不挂。
           2026-09-27 用户裁决：提示小字不再显示。
           2026-09-30 用户裁决：气泡改为如实反馈当前人格能力（陀螺仪 / 背键数量）。 -->




    </section>
    <ControllerShortcutsCard :physical-deck-artwork="showPhysicalDeck" :preview-active="!editorOpen && controllerPage==='controller'" :preview-target="controllerPreviewHost" :persona="displayPersona" :steam-deck-active="displayTargetEnabled && displayPersona === 'steamdeck'" @open-editor="openShortcutEditor" />
</div>
    <ControllerCalibrationCard v-if="controllerPage==='calibration'" :virtual-ready="displayTargetEnabled && virtualOutputStatus.tone==='on'" :disabled="targetBusy || startProtectionLocked || profileRemovalBusy" />
    <ControllerFeedbackCapabilitiesCard v-if="controllerPage==='feedback'" />
    </div>
    <ControllerShortcutEditorView v-if="editorOpen" :persona="displayPersona" :feedback-origin="shortcutEditorOrigin" @close="closeShortcutEditor" />
    <GameProfileRemoveDialog v-if="profileRemoval" :game-name="profileRemoval.gameName" :auto-memory="profileRemoval.exclude" :busy="profileRemovalBusy" :error="profileRemovalError" @cancel="cancelProfileRemoval" @confirm="confirmProfileRemoval" />
  </div>

  </IntegratedPage>
</template>

<style scoped>
.page{padding-bottom:20px}.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.card-title{margin:0}
.card-head-actions{display:flex;align-items:center;gap:8px}
.policy-accessible-status{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
/* 输出控制器独立按钮行（2026-09-16 用户裁决：参考性能调度 .tool-actions 样式，
   按钮直接落在卡片上以获得对比与独立外轮廓；不再用 SegButton/bubble 包裹）。 */
.persona-block{margin-top:12px}
.game-override-notice{margin:0 0 8px;color:var(--accent);font-size:11px;font-weight:700}
.persona-actions.physical .persona-btn:first-child{flex:1.6 1 0;white-space:nowrap}
.persona-actions{display:flex;align-items:center;gap:7px}
.persona-actions .persona-btn{flex:1 1 0;min-width:0;min-height:38px;padding:0 8px;border:1px solid rgba(255,255,255,.06);border-radius:8px;background:var(--bg-input);color:var(--text);font-size:11px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;transition:background .12s,color .12s,border-color .12s}
.persona-actions .persona-btn:hover:not(:disabled){color:var(--text)}
.persona-actions .persona-btn.active{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 45%,transparent);background:color-mix(in srgb,var(--accent) 10%,var(--bg-input))}
.rog-repair{justify-self:start;margin-top:4px;min-height:36px;padding:6px 12px;border:1px solid currentColor;border-radius:var(--radius-ctrl);background:rgba(244,163,61,.08);color:#ffc46b;font:inherit;font-size:12px;font-weight:600;cursor:pointer}
.rog-repair:disabled{opacity:.55;cursor:default}
.rog-repair:not(:disabled):hover{background:rgba(244,163,61,.12)}
.persona-actions .persona-btn:disabled{opacity:.42;cursor:default}.fault-line{display:grid;gap:3px;margin:-2px 0 9px;padding:8px 9px;border-radius:var(--radius-ctrl)}.fault-line{border:1px solid rgba(244,163,61,.45);background:color-mix(in srgb,#f4a33d 10%,transparent)}.fault-line strong{color:#ffc46b;font-size:11px}.fault-line span{color:var(--text-dim);font-size:10px;line-height:1.45}.bubble-label{display:block;margin:0 0 8px;color:var(--text-dim);font-size:11px;font-weight:700}/* 能力反馈行（2026-09-30）：替换原来的「背键映射常开」说明文字。 */
.environment-note{display:grid;gap:3px;margin:-2px 0 9px;padding:8px 9px;border:1px solid rgba(255,255,255,.08);border-radius:var(--radius-ctrl);background:var(--bg-input)}.environment-note strong{color:var(--text);font-size:11px}.environment-note span{color:var(--text-dim);font-size:10px;line-height:1.45}
.controller-mouse-active{display:inline-flex;align-items:center;gap:5px;color:var(--accent);font-size:10px;white-space:nowrap;}
.environment-instructions{overflow-wrap:anywhere}
.output-heading{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:8px;font-size:13px;color:var(--text-dim)}
.output-heading .online{color:#65d8bb}
.persona-actions .persona-btn.offline{color:var(--text-dim);background:var(--bg-input)}
.steam-advisory{margin-top:6px;padding:8px 10px;background:#322b21;color:#ffd394;border-radius:7px;font-size:14px}
</style>

<style>
.controller-page .controller-preview-row{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin:10px 0 6px;min-width:0}.controller-page .controller-preview-host{min-width:0}.controller-page .controller-preview-host .viz{margin-top:0}.controller-page .controller-preview-host .test-toggle{margin-top:8px}.controller-page .controller-preview-host .test-toggle .toggle-desc{font-size:12px}
</style>


<style>
.controller-page .controller-unified-header{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;margin:0;padding:3px 1px 0;min-width:0}.controller-page .controller-unified-header>.controller-page-title{margin:0!important;padding:0!important;border:0!important;display:flex;align-items:center;gap:7px;margin:0;font-size:20px;font-weight:650;line-height:1.2;letter-spacing:.2px;white-space:nowrap}.controller-page .controller-unified-header>.controller-page-title::after{display:none!important}.controller-page .controller-page-title>svg{width:20px;height:20px;flex:0 0 auto;color:var(--accent)}.controller-page .controller-unified-header>.toggle-row,.controller-page .persona-block>.card-head-actions>.toggle-row{padding:0!important;min-height:36px;white-space:nowrap}.controller-page .controller-unified-header .toggle-label,.controller-page .persona-block>.card-head-actions .toggle-label{font-size:13px}.controller-page .controller-unified-header .policy-accessible-status{position:absolute;width:1px;height:1px;clip:rect(0 0 0 0);overflow:hidden;white-space:nowrap}
</style>

<style scoped>
.controller-profile-banner{margin:0;min-width:0}
.controller-profile-exit{min-height:34px;padding:5px 12px;border:1px solid color-mix(in srgb,var(--danger) 50%,transparent);border-radius:7px;background:color-mix(in srgb,var(--danger) 12%,var(--bg-input));color:var(--danger);font:inherit;font-size:13px;font-weight:650;white-space:nowrap;cursor:pointer}
.controller-profile-exit:disabled{opacity:.5}
.controller-profile-note{margin:0;color:var(--danger);font-size:13px;line-height:1.5;overflow-wrap:anywhere}
</style>

<style>
.controller-paged{--cp-line:color-mix(in srgb,var(--accent) 20%,rgba(138,157,180,.18));--cp-soft:color-mix(in srgb,var(--accent) 5%,rgba(12,20,30,.72));gap:10px!important;min-width:0;padding-bottom:10px!important}
.controller-paged .controller-pages-workspace,.controller-paged .controller-page-content,.controller-paged .controller-general-panel{min-width:0}
.controller-heading-actions{display:flex;align-items:center;gap:10px;min-width:0}.controller-heading-actions>.toggle-row{padding:0!important;min-height:36px;gap:6px;white-space:nowrap}.controller-heading-actions :deep(.toggle-label){font-size:13px}
.controller-page .controller-unified-header>.controller-page-title{min-width:0}.controller-page-title>span{overflow:hidden;text-overflow:ellipsis;min-width:0}
.controller-paged .controller-general-panel{display:grid;gap:10px}
.controller-paged .controller-page-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:0 0 10px;min-width:0}
.controller-paged .controller-page-tabs button{display:flex;align-items:center;justify-content:center;gap:6px;height:39px;min-width:0;padding:6px 5px;border:1px solid var(--cp-line);border-radius:9px;background:var(--console-surface-alt);color:var(--text-dim);font:inherit;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}
.controller-paged .controller-page-tabs button svg,.controller-paged .controller-page-tabs button .app-icon-page-symbol{width:17px;height:17px;flex:0 0 auto}
.controller-paged .controller-page-tabs button[aria-pressed=true]{color:var(--accent);background:var(--accent-surface);border-color:var(--accent);box-shadow:inset 0 1px 0 rgba(255,255,255,.05)}
.controller-paged .controller-page-tabs button.focused,.controller-paged .controller-page-tabs button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.controller-paged .controller-current-persona{display:inline-flex;align-items:center;justify-self:end;gap:6px;min-height:30px;padding:4px 8px;border:1px solid var(--cp-line);border-radius:7px;background:var(--console-surface-alt);font-size:13px;color:var(--text);white-space:nowrap}
.controller-paged .controller-current-persona svg{width:15px;height:15px;color:var(--accent)}
.controller-paged .persona-readonly-dot{width:5px;height:5px;border-radius:50%;background:var(--accent);margin-left:2px;opacity:.8}
.controller-paged .controller-profile-banner{font-size:13px;padding:7px 8px;gap:7px;border-radius:8px;margin:0!important}
.controller-paged .controller-profile-exit{min-height:30px;padding:4px 8px;font-size:12px}
.controller-paged .feedback-card{padding:12px!important;margin:0!important;border:1px solid var(--cp-line)!important;border-radius:12px!important;background:var(--console-surface)!important}
.controller-paged .feedback-card>.card-head{display:none}
.controller-paged .feedback-grid{gap:10px;margin:0}
.controller-paged .feedback-bubble{padding:10px;border-color:var(--cp-line);border-radius:9px;background:var(--console-surface-alt)}
.controller-paged .feedback-title-row strong{font-size:15px}
.controller-paged .availability-chip{font-size:11px;min-height:22px;padding:0 7px}
.controller-paged .feedback-card .rumble-row{margin-top:9px;gap:9px}
.controller-paged .feedback-card .slider-label,.controller-paged .feedback-card .slider-val{font-size:13px}
.controller-paged .feedback-card .vibrate-button{height:33px;min-height:33px;font-size:13px;padding:0 10px}
.controller-paged .feedback-card .light-switch{margin-top:8px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.controller-paged .feedback-card .light-switch .toggle-row{min-height:33px;padding:0!important;gap:5px}
.controller-paged .feedback-card .light-switch .toggle-label{font-size:13px}
.controller-paged .feedback-card .light-bubble> .toggle-row{margin-top:2px}
.controller-paged .feedback-card .field-label{font-size:13px;margin-bottom:5px}
.controller-paged .feedback-card .setting-field{margin-top:8px}
.controller-paged .feedback-card .light-bubble{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:10px}
.controller-paged .feedback-card .light-bubble>.feedback-title-row,.controller-paged .feedback-card .light-bubble>.light-switch,.controller-paged .feedback-card .light-bubble>.toggle-row,.controller-paged .feedback-card .light-bubble>.light-slider-grid,.controller-paged .feedback-card .light-bubble>.unavailable-hint{grid-column:1/-1}
.controller-paged .feedback-card .effect-field{grid-column:1/-1}
.controller-paged .feedback-card .light-bubble .dd-trigger{min-height:33px;font-size:13px}
.controller-paged .feedback-card .light-slider-grid{margin-top:9px}

.app-root .controller-paged .feedback-card .light-bubble>.light-switch{grid-column:auto;display:block;min-width:0}
.app-root .controller-paged .feedback-card .light-switch>.toggle-row{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%}
.controller-paged .controller-general-panel[style*="display: none"]{display:none!important}

.controller-general-panel .persona-block{margin-top:0}
.controller-general-panel .controller-preview-host .match-deck-height{--preview-ratio:2.28;aspect-ratio:var(--preview-ratio)}
.controller-general-panel .controller-preview-host .match-deck-height .device-diagram{
  width:min(100%,calc(100% * var(--preview-device-scale) * var(--preview-reference-ratio) / var(--preview-ratio)));
}
.controller-page .controller-general-panel .controller-preview-row{margin:6px 0 0;gap:4px}
.controller-paged .controller-general-panel .shortcuts-card .shortcut-grid{gap:5px;margin-top:5px}
.controller-paged .controller-general-panel .shortcuts-card .shortcut-toggle{min-height:44px;padding:5px 9px}
.controller-paged .controller-general-panel .shortcuts-card .shortcut-toggle span{gap:1px}
</style>
