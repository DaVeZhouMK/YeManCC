<script setup lang="ts">
import { captureKeyFeedbackAction, captureKeyFeedbackPopupActivation, feedbackOnSwitch, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
// [AI:USER:GYRO] 开启→按当前全局预设使用体感；关闭→停止体感效果；预设修改保存到全局输入设置。
// 体感开关与“虚拟手柄联动”是不同选择；未识别来源不能当作已开启，校准未确认不能当作已保存。
// 切页不代表关闭，用户关闭后旧请求不能重新开启；输入来源/输出支持查总库与现有实现，不按设备名称猜测。
import { VirtualStartProtectionView } from '@/bridge/virtualStartProtectionView';
import type { VirtualStartProtectionState } from '@/bridge/virtualOutputStatus';
import { useVirtualTargetPolicy } from '@/bridge/virtualTargetPolicyState';
import { closeJoyxoffIfRunning } from '@/bridge/gameproc';
import { getLastGamepadState } from '@/bridge/ipc';
import { needsSteam, orderedControllerOptions, isVirtualOutputPersona, migrateControllerPersona, type ControllerPersona } from '@/bridge/controllerPersona';
import GyroInputOutputPreview from '@/components/GyroInputOutputPreview.vue';
import GameProfileRemoveDialog from '@/components/GameProfileRemoveDialog.vue';
import { allowsGameCustomAutoMemory, loadGameCustomConfig, removeGameCustomProfile, restorePerformanceScheduleIfConfigured, type GameCustomProfileTarget } from '@/bridge/performanceSchedule';
import { tryAcquireQuickAction } from '@/bridge/quickActionLock';
import GyroSimulationWindow from '@/components/GyroSimulationWindow.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import GameProfileModeBanner from '@/components/GameProfileModeBanner.vue';
import IntegratedPage from '@/components/IntegratedPage.vue';
import UsbipUpgradeStatus from '@/components/UsbipUpgradeStatus.vue';
import { nextTick, computed, onActivated, onDeactivated, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue';
import SegButton from '@/components/SegButton.vue';
import Slider from '@/components/Slider.vue';
import Toggle from '@/components/Toggle.vue';
import Dropdown from '@/components/Dropdown.vue';
import InlineIcon from '@/components/InlineIcon.vue';
import { type InputSettingsSnapshot } from '@/bridge/settingsRepository';
import { normalizeGyroTelemetry } from '@/bridge/inputContracts';
import { invoke, isNativeRuntime, on, setGyroTelemetryInterest } from '@/bridge/ipc';
import { useInputShortcutRuntime } from '@/bridge/inputShortcutRuntimeState';
import { readGameInputEditor, onGameInputEditorChanged, type GameInputEditor } from '@/bridge/gameInputEditor';
import {saveGyroEditorPatch} from '@/bridge/gyroPresetSave';
import {gyroMotionParamsForPreset, gyroPresetDefaults, readSensitivityCurve} from '@/bridge/gyroPresetModel';
import {equalSettingsDocuments} from '@/bridge/settingsBaseline';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { createGyroPresentationGate, gyroStickPreviewSample } from '@/bridge/gyroPresentation';
import { acceptVirtualOutputRuntime, virtualOutputPresentation, type VirtualOutputPresentation, type VirtualOutputRuntimeState } from '@/bridge/virtualOutputStatus';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, gyroTelemetryReceiptCurrent, isUiPowerReady, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, requestSharedPowerLifecycleScopedReadback, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from '@/bridge/powerLifecycleState';

const simulationOpen = ref(false);
let simulationFeedbackOrigin: KeyFeedbackScope | null = null;
const simulationSettings = ref<HTMLElement | null>(null);
const simulationMotion = ref({x:0,y:0});
const stickPreviewMotion = ref({x:0,y:0});
const stickPreviewAdmitted = ref(false);
const stickPreviewTarget = ref('');
const stickPreviewReceivedAt = ref(-Infinity);
const simulationAdmitted = ref(false);
function openSimulation(event: MouseEvent) {
  if (controlsLocked.value || simulationOpen.value || !gyroRequested.value || !virtualControllerReady.value) return;
  simulationFeedbackOrigin = captureKeyFeedbackPopupActivation(event);
  simulationOpen.value = true;
}
function closeSimulation() {
  simulationFeedbackOrigin = null;
  simulationSettings.value=null;simulationOpen.value=false;
  void nextTick(()=>{
    if (!gyroPageActive || simulationOpen.value) return;
    const launch = gyroSettingsRoot.value?.querySelector<HTMLElement>('.gyro-simulation-open');
    const modal = topGamepadModal(document);
    if (launch && (!modal || modal.contains(launch)) && isControlAvailable(launch)) focusGamepadElement(launch);
  });
}
const snapshot = ref<InputSettingsSnapshot | null>(null);
const busy = ref(false);
const gyroSettingsRoot = ref<HTMLElement|null>(null);
const removalBusy = ref(false), removalError = ref('');
const removal = ref<{target:GameCustomProfileTarget;gameName:string;revision:string;exclude:boolean;power:ReturnType<typeof captureSharedPowerPublicationPermit>}|null>(null);
const inputEditor = ref<GameInputEditor | null>(null);
const editingGame = computed(() => inputEditor.value?.gameName || '');
const gameLocked = computed(() => !inputEditor.value);
// Same monotonic, request-scoped native lease as ButtonMappingView. Never extend it on replay.
const startView = new VirtualStartProtectionView();
const startLocked = ref(false);
const submittingTarget = ref(false);
let startTimer: number | undefined;
let startDeadline: number | null = null;
function observeStart(state?: VirtualStartProtectionState) {
  const now = performance.now();
  const view = startView.observe(state, now);
  startLocked.value = view.locked;
  if (startDeadline === view.deadline) return;
  if (startTimer !== undefined) window.clearTimeout(startTimer);
  startTimer = undefined;
  startDeadline = view.deadline;
  if (startDeadline !== null) {
    startTimer = window.setTimeout(() => {
      startDeadline = null;
      startTimer = undefined;
      observeStart();
    }, Math.max(1, Math.ceil(startDeadline - now)));
  }
}
const switching = computed(() => startLocked.value || submittingTarget.value);
const controlsLocked = computed(() => switching.value || busy.value || removalBusy.value || gameLocked.value);
async function requestProfileRemoval(): Promise<void> {
  const editor=inputEditor.value;
  if(!editor?.profile || controlsLocked.value)return;
  const power = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !power) return;
  const target={...editor.target},gameName=editingGame.value;
  removalBusy.value=true;
  try {
    const config=await loadGameCustomConfig('read-only'),current=inputEditor.value;
    if(power?.current()===false)return;
    const entry=config.entries[target.exe];
    if(!current?.profile || (current.target.exe!==target.exe || current.target.pid!==target.pid || current.target.processCreated!==target.processCreated || current.target.generation!==target.generation) || !entry)
      throw new Error('当前游戏已变化，请重新确认退出专属');
    removalError.value='';
    removal.value={target,gameName,power,exclude:allowsGameCustomAutoMemory(config,target.exe),revision:JSON.stringify([entry,config.rtss[target.exe]])};
  } catch(error) {status.value=`退出专属失败：${(error as Error).message}`;}
  finally {removalBusy.value=false;}
}
function cancelProfileRemoval(): void {
  if(removalBusy.value)return;
  removal.value=null;
  void nextTick(()=>focusGamepadElement(gyroSettingsRoot.value?.querySelector<HTMLElement>('[data-gyro-profile-exit],.gyro-gate button:not(:disabled)') || null));
}
async function confirmProfileRemoval(): Promise<void> {
  const request=removal.value;
  if(!request || removalBusy.value)return;
  if (isNativeRuntime && !request.power?.current()) { cancelProfileRemoval(); return; }
  const release=tryAcquireQuickAction('gyro-profile-remove');
  if(!release){removalError.value='已有其它快捷操作正在执行，请稍候';return;}
  removalBusy.value=true;removalError.value='';let deleted=false;
  try {
    await removeGameCustomProfile(request.target, request.revision, request.power, request.exclude);
    deleted=true;removal.value=null;
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    await restorePerformanceScheduleIfConfigured(undefined, {ownsPowerRequest: request.power?.current});
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    status.value=`已退出 ${request.gameName} 专属，恢复公用设置`;
  } catch(error) {
    if(deleted)status.value=`专属已删除，恢复公用调度未完成：${(error as Error).message}`;
    else removalError.value=(error as Error).message;
  } finally {
    removalBusy.value=false;release();
    if(deleted){await load().catch(()=>undefined);await nextTick();focusGamepadElement(gyroSettingsRoot.value?.querySelector<HTMLElement>('.gyro-gate button:not(:disabled)') || null);}
  }
}
let stopOverride: (() => void) | null = null;
let editorRefreshPending = false;
const status = ref('读取配置中');
const enabled = ref(false);
const provider = ref('unselected');
const calibrationId = ref('');
const motionInput = ref('local-space');
const steeringAxis = ref('roll');
// 用户裁决（2026-09-14）：抑制并入触发方式——'suppress' 为 UI 层值，落盘映射
// native mode='on'+非空触发键（native 语义 mode on = !pressed，按住键即抑制输出，
// HC MotionMode.On 同源）；'on'+空键 = 常开。UI 回读时反向派生。
const motionMode = ref<'off' | 'suppress' | 'on' | 'toggle'>('off');
const motionTrigger = ref('');
const outputMode = ref('virtual-stick');
const gyroMultiplier = ref(1);
// 用户裁决（2026-09-29）：灵敏度默认 1 → 1.5（高级区敏感度滑块下限 0.5/上限 2）。
const motionSensitivityX = ref(1.5);
const motionSensitivityY = ref(1.5);
// 6（用户 UI 设计 2026-09-12）：敏感度 + 曲线预设（新增 Dropdown）。
// 敏感度档位同时写 sensitivityX=Y；曲线预设写 49 节点 motionSensitivityArray。
// 批96（2026-09-12 用户裁决）：曲线预设「默认」档改为线性直通（1:1 恒等），
// FPS/赛车/自定义 各预设未微调时默认就是线性；高/低两档保留低段压缩。
// responseCurvePoints 仍 null 保持线性恒等。native main.cpp:5629-5638 已读数组。
const sensitivityPreset = ref<'high' | 'default' | 'low'>('default');
const curvePreset = ref<'high' | 'default' | 'low'>('default');
const accelerometerMultiplier = ref(1);
// 用户裁决（2026-09-29）：陀螺仪权重默认 1.2 → 1.8，上限 2 → 3。
const gyroWeight = ref(1.8);
const velocityMode = ref('default');
const velocityScale = ref(1);
const innerDeadzone = ref(1);
const outerDeadzone = ref(0);
const antiDeadzone = ref(20);
const outputShape = ref<'default' | 'circle' | 'cross' | 'square'>('circle');
const invertHorizontal = ref(false);
const invertVertical = ref(false);
type GyroPresetKind = 'fps' | 'racing' | 'custom' | 'steam';
type VirtualPadPersona = ControllerPersona;
const preset = ref<GyroPresetKind>('fps');
// 用户裁决（2026-09-15）：开启/关闭与预设拆开。preset 只记当前选中的四档，
// 不再用 'off' 当关闭。enabled 才是总开关。
// 用户裁决（2026-09-16）：虚拟手柄人格只认控制器页当前选择，不再按预设记忆，
// 开启陀螺仪只给当前虚拟手柄打开 gyroEnabled。
const activePreset = ref<GyroPresetKind>('fps');
const virtualPersona = ref<VirtualPadPersona>('disabled');
const virtualPadEnabled = ref(false);
type GyroPowerState = 'on' | 'off' | 'unknown' | 'pending' | 'warning';
// 用户裁决（2026-09-29）：默认开启（3 个虚拟手柄任开一个即默认联动）。
const virtualPadLink = ref(true);
// Temporary shortcut feedback is read-only: never feed it to the autosave watchers.
const shortcutGyroEnabled = ref<boolean | null>(null);
let offVirtualOutput: (() => void) | null = null;
let offVirtualPower: (() => void) | null = null;
const virtualOutputRuntime = shallowRef<VirtualOutputRuntimeState | null>(null);
let virtualPower: SharedPowerLifecycleSnapshot | null = null;
let virtualScope: SharedPowerWriteScope | null = null;
let lastReadyVirtualScope: SharedPowerWriteScope | null = null;
let virtualOperation: string | undefined;
let requestFloor = -1;
let lastReceiptPersona: string | undefined;
type VirtualReceipt = { scope: SharedPowerWriteScope; publication?: number; output: VirtualOutputRuntimeState | null };
let pendingVirtualReceipt: VirtualReceipt | null = null;
const sameScope = (a: SharedPowerWriteScope | null, b: SharedPowerWriteScope) => a?.every((n, i) => n === b[i]) === true;
const olderScope = (a: SharedPowerWriteScope, b: SharedPowerWriteScope) => a.some((n, i) => n < b[i]);
const powerFloor = (power: SharedPowerLifecycleSnapshot | null): SharedPowerWriteScope =>
  [power?.generation ?? 0, power?.suspendSerial ?? 0, power?.observedNotificationSequence ?? 0];
const baseVirtualTargetKnown = ref(false);
// Read-only shortcut overrides must not trigger linkage autosaves or change the selected persona.
const shortcutVirtualTarget = ref<{ persona: ControllerPersona; enabled: boolean } | null>(null);
const shortcutTargetUnconfirmed = ref(false);
const effectiveVirtualPersona = () => {
  const target = shortcutVirtualTarget.value;
  return (target?.enabled ?? virtualPadEnabled.value) ? (target?.persona ?? virtualPersona.value) : 'disabled';
};
function retireVirtualTarget(previous: ControllerPersona): void {
  if (effectiveVirtualPersona() === previous || previous === 'disabled' ||
      lastReceiptPersona !== previous) return;
  // Do not retire an early receipt for the next target, only the displaced request.
  requestFloor = Math.max(0, requestFloor + 1);
  lastReceiptPersona = undefined;
  virtualOutputRuntime.value = null;
}
watch(useInputShortcutRuntime(), state => {
  // The shared shortcut observer clears during readback. Null is not an OFF receipt.
  shortcutTargetUnconfirmed.value = !state && shortcutVirtualTarget.value !== null;
  if (shortcutTargetUnconfirmed.value) return;
  const previous = effectiveVirtualPersona();
  shortcutGyroEnabled.value = state?.active ? state.gyroEnabled : null;
  shortcutVirtualTarget.value = state?.active ? { persona: state.persona, enabled: state.virtualEnabled } : null;
  retireVirtualTarget(previous);
}, { immediate: true, flush: 'sync' });
const virtualControllerStatus = computed<VirtualOutputPresentation>((previous) => {
  const persona = shortcutVirtualTarget.value?.persona ?? virtualPersona.value;
  const requested = shortcutVirtualTarget.value?.enabled ?? virtualPadEnabled.value;
  const observed = virtualOutputPresentation(virtualOutputRuntime.value, requested, persona);
  const next: VirtualOutputPresentation = !baseVirtualTargetKnown.value || shortcutTargetUnconfirmed.value
    ? { text: '虚拟手柄状态待确认', detail: '等待当前手柄配置。', tone: 'pending' }
    : observed.tone === 'on' ? { ...observed, text: '虚拟手柄正常启用' } : observed;
  // Keep each receipt current without redrawing the page for axis-only changes.
  return previous && previous.text === next.text && previous.tone === next.tone && previous.detail === next.detail
    ? previous : next;
});
const virtualControllerReady = computed(() => virtualControllerStatus.value.tone === 'on');
const gyroRequested = computed(() => shortcutGyroEnabled.value ?? enabled.value);
const gyroPowerState = computed<GyroPowerState>(() => {
  if (gyroRequested.value) {
    const tone = virtualControllerStatus.value.tone;
    return tone === 'off' ? 'warning' : tone;
  }
  return shortcutGyroEnabled.value === false || gyroConnected.value ? 'off' : 'unknown';
});
const targetPolicy = useVirtualTargetPolicy();
const physicalDeck = computed(() => targetPolicy.value?.steamDeckSelfOutputBlocked === true || deckBuiltIn.value);
const steamOnline = computed(() => virtualOutputRuntime.value?.steamRunning);
// An off-page selection is only a local draft: no target patch, preset change or runtime shortcut clear.
const draftTarget = ref<ControllerPersona|null>(null);
const liveTarget = computed(() => deckSteamDirect.value ? 'steamdeck' : effectiveVirtualPersona());
const displayedTarget = computed(() => draftTarget.value ?? liveTarget.value);
const steamWarning = computed(() => steamOnline.value === false && needsSteam(displayedTarget.value));
const outputChoices = computed(() => orderedControllerOptions(steamOnline.value)
  .filter(option => option.value !== 'disabled').map(option => {
    const muted = steamOnline.value === false && needsSteam(option.value);
    return {value:option.value, muted, label: muted ? option.label + ' - 不可用'
      : physicalDeck.value && option.value === 'steamdeck' ? 'SteamDeck · 直连' : option.label};
  }));
function applyVirtualPad(target: { persona?: unknown; buttonMappingEnabled?: unknown } | null | undefined): void {
  const persona = migrateControllerPersona(target?.persona);
  const requested = target?.buttonMappingEnabled === true && persona !== 'disabled';
  // The initial settings read can finish after the native snapshot replay.
  // Keep that evidence; presentation still requires the same native persona.
  const previous = effectiveVirtualPersona();
  const hadTarget = baseVirtualTargetKnown.value;
  baseVirtualTargetKnown.value = true;
  virtualPersona.value = persona;
  virtualPadEnabled.value = requested;
  if (hadTarget) retireVirtualTarget(previous);
}
const presetStore = ref<Record<string, Record<string, unknown> | null>>({
  fps: null, racing: null, custom: null, steam: null,
});
const outputStick = ref<'left' | 'right'>('right');
const outputAxis = ref<'xy' | 'x'>('xy');
const steeringMaxAngle = ref(30);
const steeringPower = ref(1);
const steeringDeadzone = ref(0.5);
// 用户裁决（2026-09-29）：变速触发键倍率默认 1.0 → 0.3（0.3 = 30% 变慢）。
const aimingSightsMultiplier = ref(0.3);
const aimingSightsTrigger = ref('');
const autoCalibrate = ref(true);
const advancedOpen = ref(false);
function toggleAdvanced(event: MouseEvent): void {
  const accepted = captureKeyFeedbackAction(event);
  advancedOpen.value = !advancedOpen.value;
  accepted?.();
}
const loaded = ref(false);
const gyroRanges = {
  aimingSightsMultiplier, velocityScale, steeringMaxAngle, steeringPower, steeringDeadzone, gyroWeight,
  gyroMultiplier, accelerometerMultiplier, motionSensitivityX, motionSensitivityY,
  innerDeadzone, outerDeadzone, antiDeadzone,
};
type GyroRange = keyof typeof gyroRanges;
type GyroRangeEdit = {
  field: GyroRange; input: HTMLInputElement; panel: HTMLElement; from: number; value: number;
  editor: GameInputEditor; preset: typeof activePreset.value; power: string | undefined;
};
const gyroRangeEdit = shallowRef<GyroRangeEdit>();
function ownsGyroRange(input: HTMLInputElement): boolean {
  if (!isUiVisible() || !input.isConnected || !isControlAvailable(input)) return false;
  const modal = topGamepadModal(document);
  return !modal || modal.contains(input);
}
function cancelGyroRange(): void {
  gyroRangeEdit.value = undefined;
}
function retireGyroRange(): void {
  const edit = gyroRangeEdit.value;
  if (!edit) return;
  cancelGyroRange();
  window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { detail: { panel: edit.panel, input: edit.input } }));
}
function beginGyroRange(field: GyroRange, event: Event): void {
  const { target: input, currentTarget: panel } = event;
  const editor = inputEditor.value;
  if (!loaded.value || !editor || controlsLocked.value || !(input instanceof HTMLInputElement) ||
      (isNativeRuntime && !editorPower?.current()) ||
      !(panel instanceof HTMLElement) || !ownsGyroRange(input)) return;
  if (gyroRangeEdit.value?.input === input) return;
  retireGyroRange();
  const from = gyroRanges[field].value;
  gyroRangeEdit.value = { field, input, panel, from, value: from, editor, preset: activePreset.value, power: virtualOperation };
}
function endGyroRange(event: Event): void {
  const edit = gyroRangeEdit.value;
  if (!edit || edit.input !== event.target) return;
  // Slider emits edit-end before commit, including releases without a change.
  queueMicrotask(() => { if (gyroRangeEdit.value === edit) cancelGyroRange(); });
}
function gyroRangeValue(field: GyroRange): number {
  const edit = gyroRangeEdit.value;
  return edit?.field === field ? edit.value : gyroRanges[field].value;
}
function gyroRangeBindings(field: GyroRange) {
  return {
    requireEditStart: true,
    'data-gp-slider-draft': '',
    'onGp:slider-edit-start': (event: Event) => beginGyroRange(field, event),
    'onGp:slider-edit-end': endGyroRange,
    'onGp:slider-edit-cancel': cancelGyroRange,
    'onUpdate:modelValue': (value: number) => {
      const edit = gyroRangeEdit.value;
      if (edit?.field === field) gyroRangeEdit.value = { ...edit, value };
    },
    onCommit: (value: number) => {
      const edit = gyroRangeEdit.value;
      if (edit?.field !== field) return;
      cancelGyroRange();
      if (value !== edit.value || value === edit.from || gyroRanges[field].value !== edit.from ||
          edit.editor !== inputEditor.value || edit.preset !== activePreset.value || edit.power !== virtualOperation ||
          (isNativeRuntime && !editorPower?.current()) ||
          controlsLocked.value || !ownsGyroRange(edit.input)) return;
      // The existing preset-scoped save and debounce observe the committed ref only.
      gyroRanges[field].value = value;
    },
  };
}
const rangeBindings = Object.fromEntries((Object.keys(gyroRanges) as GyroRange[]).map(field => [field, gyroRangeBindings(field)])) as
  Record<GyroRange, ReturnType<typeof gyroRangeBindings>>;
watch([inputEditor, activePreset, controlsLocked, advancedOpen, simulationOpen, motionInput, aimingSightsTrigger, velocityMode], retireGyroRange, { flush: 'sync' });
const sampleSequence = ref<number | null>(null);
const sampleTimestamp = ref<string | null>(null);
const gyroAxes = ref({ x: 0, y: 0, z: 0 });
const gyroOrientation = ref<{w:number;x:number;y:number;z:number} | null>(null);
// Y-2 v3（2026-09-12，用户第三次裁决）：陀螺仪点 = 2D 坐标系点位移（与摇杆点
// 同域），不做角度/3D/四元数——直接显示陀螺仪在摇杆 2D 空间的贡献。
// 传感器连接状态：收到 gyro.telemetry 即为已连接；连续 ~1s 无事件回退为未连接。
const gyroConnected = ref(false);
const deckBuiltIn = ref(false);
const deckRawZero = ref(false);
// Only the onboard Steam route can operate without a virtual target.
// This presentation must never grant a virtual output or simulation permit.
const deckSteamDirect = computed(() => physicalDeck.value && preset.value === 'steam' &&
  effectiveVirtualPersona() === 'disabled' && !shortcutTargetUnconfirmed.value);
const deckMotionLabel = computed(() => deckRawZero.value ? '原始六轴全零' :
  gyroConnected.value ? '有读数' : '等待读数');
let gyroConnectedTimer: ReturnType<typeof window.setTimeout> | null = null;
let lastSensorEvidenceAt = Number.NEGATIVE_INFINITY;
let gyroConnectedDeadline = Number.NEGATIVE_INFINITY;
let gyroConnectionEpoch = 0;
function clearGyroConnection(): void {
  ++gyroConnectionEpoch;
  if (gyroConnectedTimer !== null) window.clearTimeout(gyroConnectedTimer);
  gyroConnectedTimer = null;
  lastSensorEvidenceAt = gyroConnectedDeadline = Number.NEGATIVE_INFINITY;
  deckRawZero.value = false;
  gyroConnected.value = false;
}
function expireGyroConnection(epoch: number): void {
  if (epoch !== gyroConnectionEpoch) return;
  gyroConnectedTimer = null;
  const remaining = gyroConnectedDeadline - performance.now();
  if (remaining > 0) {
    gyroConnectedTimer = window.setTimeout(() => expireGyroConnection(epoch), remaining);
  } else {
    deckRawZero.value = false;
    gyroConnected.value = false;
  }
}
function noteGyroConnected(receivedAt: number, rawZero = false): void {
  gyroConnectedDeadline = receivedAt + 1000;
  if (gyroConnectedDeadline <= performance.now()) {
    clearGyroConnection();
    return;
  }
  deckRawZero.value = rawZero;
  gyroConnected.value = !rawZero;
  // Extend the deadline, not one new timeout per telemetry frame. The live
  // timer rechecks that deadline, preserving the original one-second expiry.
  if (gyroConnectedTimer === null) {
    const epoch = gyroConnectionEpoch;
    gyroConnectedTimer = window.setTimeout(() => expireGyroConnection(epoch),
      Math.max(1, gyroConnectedDeadline - performance.now()));
  }
}

// HC 静态校准：native IPC gyro.calibrate 触发 capture tick 内非阻塞状态机，
// 完成回发 gyro.calibrate.result（confidence/weight/offset，HC
// SensorsManager.Calibrate: reset, sample, then accept only confidence >99%).
// The UI follows the native sample window and allows 5s for the result event.
// Older hosts use the original 10s watchdog; MSI's 15s window uses 20s.
// A result clears the watchdog; the UI never changes calibration acceptance.
const calibrating = ref(false);
const calibrationStarting = ref(false);
const calibResult = ref<{ confidence: number; weight: number; offsetX: number; offsetY: number; offsetZ: number } | null>(null);
const calibError = ref('');
const calibUiStatus = ref<'uncalibrated' | 'waiting-still' | 'calibrating' | 'already-calibrated'>('uncalibrated');
const calibStatusText = computed(() => {
  if (calibUiStatus.value === 'already-calibrated') return '已经校准';
  if (calibUiStatus.value === 'calibrating') return '校准中';
  if (calibUiStatus.value === 'waiting-still') return '等待放稳';
  return '未校准';
});
function applyCalibStatus(status: string | undefined): void {
  if (status === 'already-calibrated' || status === 'calibrating' || status === 'waiting-still' || status === 'uncalibrated')
    calibUiStatus.value = status;
  if (status === 'calibrating') calibrating.value = true;
  else if (status === 'already-calibrated' || status === 'waiting-still' || status === 'uncalibrated')
    calibrating.value = false;
}
let offCalibResult: (() => void) | null = null;
let offCalibStatus: (() => void) | null = null;
let calibTimeout: ReturnType<typeof window.setTimeout> | null = null;
function clearCalibTimeout(): void {
  if (calibTimeout) { window.clearTimeout(calibTimeout); calibTimeout = null; }
}

type CalibPowerReceipt = { powerScope?: unknown; powerPublicationRevision?: number };
type CalibResultDetail = CalibPowerReceipt & { ok?: boolean; saved?: boolean; source?: string; provider?: string; requestId?: number | string; confidence?: number; weight?: number; offset?: { x?: number; y?: number; z?: number } };
type CalibStatusDetail = CalibPowerReceipt & { status?: string; trusted?: boolean; provider?: string; requestId?: number | string };
let calibrationAdmission: { permit: GyroPowerPermit } | null = null;
let calibrationStatusRead = 0;
let calibrationEvents = { controller: new AbortController(), tail: Promise.resolve() };
function resetCalibrationEvents(): void {
  calibrationEvents.controller.abort();
  calibrationEvents = { controller: new AbortController(), tail: Promise.resolve() };
}
function retireCalibrationPresentation(): void {
  resetCalibrationEvents();
  ++calibrationStatusRead;
  calibrationAdmission = null;
  controllerCalibRequest = null;
  clearCalibTimeout();
  calibrationStarting.value = calibrating.value = false;
  calibUiStatus.value = 'uncalibrated';
  calibResult.value = null;
  calibError.value = '';
}
function controllerCalibrationReceiptCurrent(detail: CalibPowerReceipt, permit = captureSharedPowerPublicationPermit()): boolean {
  if (!isNativeRuntime) return true;
  const scope = detail.powerScope;
  return !!permit && detail.powerPublicationRevision === permit.wire.powerPublicationRevision &&
    Array.isArray(scope) && scope.length === 3 && permit.wire.powerScope.every((value, index) => value === scope[index]);
}
function receiveCalibrationEvent<T extends CalibPowerReceipt & { provider?: string }>(detail: T, apply: (value: T) => void): void {
  if (!gyroPageActive) return;
  if (!isNativeRuntime) { apply(detail); return; }
  const permit = captureSharedPowerPublicationPermit();
  if (!permit || !controllerCalibrationReceiptCurrent(detail ?? {}, permit)) return;
  if (isScopedCalibrationProvider(detail.provider) && controllerCalibRequest?.awaitingAck) {
    // The matching ACK confirms the publication before replaying buffered events.
    apply(detail);
    return;
  }
  const owner = calibrationEvents;
  const current = () => gyroPageActive && calibrationEvents === owner && permit.current();
  // A status and its result can arrive consecutively. Keep their delivery order
  // while the shared coordinator checks whether an unseen power edge retired them.
  owner.tail = owner.tail.then(async () => {
    if (!current()) return;
    const confirmed = await confirmSharedPowerPublication({ wire: permit.wire, current }, owner.controller.signal);
    if (!current()) return;
    if (confirmed) apply(detail);
    else retireCalibrationPresentation();
  }).catch(() => {});
}
function readCalibrationStatus(): void {
  const permit = captureSharedPowerPublicationPermit();
  if (isNativeRuntime && !permit) return;
  const read = ++calibrationStatusRead;
  const current = () => gyroPageActive && read === calibrationStatusRead && !calibrationAdmission &&
    (permit?.current() ?? !isNativeRuntime);
  void invoke<CalibStatusDetail>('gyro.calibrate.status', {}).then(async detail => {
    if (!current() || (permit && !await confirmSharedPowerPublication({ wire: permit.wire, current }))) return;
    if (current()) handleCalibStatus(detail, true);
  }).catch(() => {});
}
// Correlate Controller events after ACK; early events cannot identify this invocation.
let controllerCalibRequest: {
  requestId: string | null; provider: string | null; awaitingAck: boolean; completed: boolean; receivedResult: boolean; earlyEvents: Array<() => void>;
} | null = null;
function isScopedCalibrationProvider(provider?: string): boolean {
  return provider === 'controller' || provider === 'windows';
}
function controllerCalibRequestId(value: unknown): string | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  if (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n) return value;
  return null;
}
function handleCalibStatus(detail: CalibStatusDetail, readback = false): boolean {
  if (!readback && !controllerCalibrationReceiptCurrent(detail ?? {})) return false;
  if (isScopedCalibrationProvider(detail?.provider)) {
    const request = controllerCalibRequest;
    const id = controllerCalibRequestId(detail.requestId);
    if (detail.requestId !== undefined && !id) return false;
    if (id && !request) return false;
    if (request?.awaitingAck) {
      if (id) request.earlyEvents.push(() => { handleCalibStatus(detail); });
      return false;
    }
    if (request) {
      if (id && detail.provider !== request.provider) return false;
      if (!request.completed && (!id || id !== request.requestId)) return false;
      if (id && id !== request.requestId) return false;
      if (request.completed && detail.status === 'calibrating') return false;
      if (id && (detail.status === 'already-calibrated' || detail.status === 'uncalibrated' || detail.status === 'waiting-still')) {
        request.completed = true;
        clearCalibTimeout();
      }
    }
  } else if (!readback && controllerCalibRequest && !controllerCalibRequest.completed) return false;
  applyCalibStatus(detail?.status);
  return true;
}
function handleCalibResult(detail: CalibResultDetail): void {
  if (!controllerCalibrationReceiptCurrent(detail ?? {})) return;
  if (isScopedCalibrationProvider(detail?.provider)) {
    const request = controllerCalibRequest;
    const id = controllerCalibRequestId(detail.requestId);
    if (!request || !id) return;
    if (request.awaitingAck) {
      request.earlyEvents.push(() => { handleCalibResult(detail); });
      return;
    }
    if (id !== request.requestId || detail.provider !== request.provider || request.receivedResult) return;
    request.completed = request.receivedResult = true;
  } else if (isNativeRuntime && (detail?.source !== 'auto' || (controllerCalibRequest && !controllerCalibRequest.completed))) return;

  // Y-1 诊断埋点（LegB）：result 事件到达时刻。
  console.log('[gyro.calibrate] result', detail, new Date().toISOString());
  void invoke('diagnostics.frontendError', { where: 'gyro-motion', message: 'calibration-result-received-ok:' + String(detail?.ok === true) }).catch(() => {});
  clearCalibTimeout();
  calibrating.value = false;
  const saved = detail?.saved === true || (detail?.ok === true && detail?.saved !== false && (detail.confidence ?? 0) > 0.99);
  if (saved) {
    calibError.value = '';
    calibUiStatus.value = 'already-calibrated';
    calibResult.value = {
      confidence: detail.confidence ?? 0,
      weight: detail.weight ?? 0,
      offsetX: detail.offset?.x ?? 0,
      offsetY: detail.offset?.y ?? 0,
      offsetZ: detail.offset?.z ?? 0,
    };
  } else if (detail?.source === 'auto') {
    calibError.value = '';
  } else {
    calibResult.value = null;
    calibError.value = '未达到确认可信，未保存';
  }
}
async function startCalibration(event: MouseEvent): Promise<void> {
  if (!loaded.value || controlsLocked.value || calibrating.value || calibrationStarting.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (isNativeRuntime && !permit) return;
  resetCalibrationEvents();
  ++calibrationStatusRead;
  const admission = { permit };
  calibrationAdmission = admission;
  const current = () => calibrationAdmission === admission && (permit?.current() ?? !isNativeRuntime);
  const accepted = captureGyroConfirmation(event);
  calibrationStarting.value = true;
  calibError.value = '';
  calibResult.value = null;
  const request = { requestId: null as string | null, provider: null as string | null, awaitingAck: true, completed: false, receivedResult: false, earlyEvents: [] as Array<() => void> };
  controllerCalibRequest = request;
  try {
    const resp = await invoke<{ ok: boolean; reason?: string; pollWindowMs?: number; provider?: string; requestId?: number | string }>('gyro.calibrate', permit?.wire ?? {});
    if (!current()) return;
    if (permit && !await confirmSharedPowerPublication({ wire: permit.wire, current })) {
      if (calibrationAdmission === admission) retireCalibrationPresentation();
      return;
    }
    if (!current()) return;
    // Y-1 诊断埋点（LegB 取证）：native ack/拒绝、UI 超时、result 到达三处
    // 都写 console + diagnostics.frontendError（进 native 导出日志），下次
    // 录制一次即可定位 result 事件断点位置。
    console.log('[gyro.calibrate] native-ack', resp, new Date().toISOString());
    void invoke('diagnostics.frontendError', { where: 'gyro-motion', message: resp?.ok ? 'calibration-request-ack-ok' : 'calibration-request-ack-nack:' + (resp?.reason ?? '') }).catch(() => {});
    if (isScopedCalibrationProvider(resp?.provider)) {
      if (controllerCalibRequest !== request) return;
      request.awaitingAck = false;
      request.provider = resp.provider ?? null;
      request.requestId = controllerCalibRequestId(resp.requestId);
      if (!request.requestId) {
        controllerCalibRequest = null;
        clearCalibTimeout();
        calibrating.value = false;
        calibError.value = '校准请求标识无效，请重试';
        return;
      }
      clearCalibTimeout();
      if (resp.ok === true) {
        accepted?.();
        for (const replay of request.earlyEvents.splice(0)) replay();
        if (request.completed) return;
      }
    } else if (controllerCalibRequest === request) {
      controllerCalibRequest = null;
      if (resp?.ok === true) accepted?.();
    }
    if (resp?.ok !== true) { calibError.value = resp?.reason ?? '校准请求被拒绝'; return; }
    calibrating.value = true;
    // 保留旧主机 10s 兜底；MSI 的 15s 采样窗口另留 5s 回包余量。
    const pollWindowMs = Number.isFinite(resp.pollWindowMs) ? Math.max(5000, Math.min(15000, resp.pollWindowMs!)) : 5000;
    clearCalibTimeout();
    calibTimeout = window.setTimeout(() => {
      if (!current()) return;
      if (isScopedCalibrationProvider(resp.provider) && controllerCalibRequest !== request) return;
      if (isScopedCalibrationProvider(resp.provider)) request.completed = true;
      calibrating.value = false;
      calibTimeout = null;
      calibError.value = '校准超时，请重试';
      console.warn('[gyro.calibrate] ui-timeout', new Date().toISOString());
      void invoke('diagnostics.frontendError', { where: 'gyro-motion', message: 'calibration-timeout-observed' }).catch(() => {});
    }, pollWindowMs + 5000);
  } catch (e) {
    if (!current()) return;
    if (controllerCalibRequest !== request && controllerCalibRequest?.requestId) return;
    if (controllerCalibRequest === request) controllerCalibRequest = null;
    calibError.value = String(e);
    console.error('[gyro.calibrate] invoke-failed', e, new Date().toISOString());
    void invoke('diagnostics.frontendError', { where: 'gyro-motion', message: 'calibration-invoke-failed:' + String(e) }).catch(() => {});
  } finally {
    if (current()) calibrationStarting.value = false;
  }
}

const stickOptions = [
  { value: 'left', label: '左摇杆' },
  { value: 'right', label: '右摇杆' },
];
const presetOptions = [
  { value: 'fps', label: 'FPS射击' },
  { value: 'racing', label: '赛车' },
  { value: 'custom', label: '自定义' },
  { value: 'steam', label: 'Steam' },
];
const availablePresets = computed(() => effectiveVirtualPersona() === 'elite'
  ? presetOptions.filter(o => o.value !== 'steam') : presetOptions);
function asGyroPreset(value: unknown): GyroPresetKind | null {
  return value === 'fps' || value === 'racing' || value === 'custom' || value === 'steam' ? value : null;
}
const TRIGGER_VALUES = ['RT', 'LT', 'RB', 'LB'] as const;
const triggerOptions = [
  { value: 'RT', label: 'RT' },
  { value: 'LT', label: 'LT' },
  { value: 'RB', label: 'RB' },
  { value: 'LB', label: 'LB' },
];
// 批97（2026-09-12 用户裁决）：瞄准触发键改下拉菜单（含「无」），不再自由文本。
const aimingTriggerOptions = [
  { value: '', label: '无' },
  ...triggerOptions,
];
const motionModeOptions = [
  { value: 'off', label: '按住触发' },
  { value: 'suppress', label: '按住抑制' },
  { value: 'on', label: '常开' },
  { value: 'toggle', label: '切换' },
];
// 6：敏感度/曲线预设档位选项与数值映射（同 motionMode Dropdown 组件款）。
const SENSITIVITY_VALUES: Record<'high' | 'default' | 'low', number> = { high: 2, default: 1, low: 0.5 };
// 批96：曲线预设高/低档保留低段压缩档值；「默认」档由 buildCurveNodes 走线性
// 直通（1:1 恒等），此处占位 1.0 仅用于历史配置反推容错。
const CURVE_LOW_BAND_VALUES: Record<'high' | 'default' | 'low', number> = { high: 0.75, default: 1.0, low: 0.25 };
const sensitivityPresetOptions = [
  { value: 'high', label: '最敏感 ×2.0' },
  { value: 'default', label: '默认 ×1.0' },
  { value: 'low', label: '最不敏感 ×0.5' },
];
const curvePresetOptions = [
  { value: 'high', label: '高灵敏曲线 0.75' },
  { value: 'default', label: '默认' },
  { value: 'low', label: '低灵敏曲线 0.25' },
];
function snapSensitivityPreset(value: number): 'high' | 'default' | 'low' {
  if (Math.abs(value - 2) < 1e-6) return 'high';
  if (Math.abs(value - 1) < 1e-6) return 'default';
  if (Math.abs(value - 0.5) < 1e-6) return 'low';
  return 'default';
}
function snapCurvePreset(lowBand: number): 'high' | 'default' | 'low' {
  if (Math.abs(lowBand - 0.75) < 1e-6) return 'high';
  if (Math.abs(lowBand - 0.25) < 1e-6) return 'low';
  if (Math.abs(lowBand - 1.0) < 1e-6) return 'default';   // 线性直通（新默认）
  if (Math.abs(lowBand - 0.5) < 1e-6) return 'default';   // 老「默认 0.5」配置容错归入默认档
  return 'default';
}
// 49 节点：key = i/48（i=0..48）。「默认」档节点 y=x 线性恒等；
// 高/低档 0–50% 段用档值、50–100% 恒 0.5（低段压缩，批96 保留）。
function buildCurveNodes(preset: 'high' | 'default' | 'low'): Array<[number, number]> {
  if (preset === 'default') {
    return Array.from({ length: 49 }, (_, i): [number, number] => [i / 48, i / 48]);
  }
  const lowBand = CURVE_LOW_BAND_VALUES[preset];
  return Array.from({ length: 49 }, (_, i): [number, number] => {
    const key = i / 48;
    return [key, key <= 0.5 ? lowBand : 0.5];
  });
}
// 档位只能用于显示，首节点相同的曲线其余节点未必相同。
const savedCurve = shallowRef<Array<[number, number]> | null>(null);
function restoreSensitivityCurve(nodes: Array<[number, number]> | null): void {
  savedCurve.value = nodes;
  curvePreset.value = nodes ? snapCurvePreset(nodes[0][1]) : 'default';
}
function captureSensitivityCurve(): Array<[number, number]> {
  return savedCurve.value ? structuredClone(savedCurve.value) : buildCurveNodes(curvePreset.value);
}
function onSensitivityPreset(value: string | number): void {
  if (gameLocked.value) return;
  if (value === 'high' || value === 'default' || value === 'low') {
    const level: 'high' | 'default' | 'low' = value;
    sensitivityPreset.value = level;
    // 同时写 sensitivityX = sensitivityY（用户 UI 设计）。
    motionSensitivityX.value = SENSITIVITY_VALUES[level];
    motionSensitivityY.value = SENSITIVITY_VALUES[level];
  }
  markCustom();
}
function onSensitivityLevel(value: number): void {
  if (gameLocked.value) return;
  // 用户裁决（2026-09-29）：敏感度改滑块——与旧下拉同口径，一次同时写 X=Y，
  // 水平/垂直两个细分滑块保留可各自微调。
  motionSensitivityX.value = value;
  motionSensitivityY.value = value;
  markCustom();
}
function onCurvePreset(value: string | number): void {
  if (gameLocked.value) return;
  if (value !== 'high' && value !== 'default' && value !== 'low') return;
  savedCurve.value = null;
  curvePreset.value = value;
  markCustom();
}
const motionInputOptions = [
  { value: 'local-space', label: '本地空间', sub: '常用瞄准' },
  { value: 'joystick-steering', label: '方向盘倾斜', sub: '使用加速度' },
  { value: 'player-space', label: '玩家空间', sub: '使用 GamepadMotion 玩家空间' },
  { value: 'world-space', label: '世界空间', sub: '使用 GamepadMotion 世界空间' },
];
const steeringAxisOptions = [
  { value: 'roll', label: '默认', sub: '本地空间 (Z,X)' },
  { value: 'yaw', label: '横轴', sub: '本地空间 (-Y,X)' },
  { value: 'auto', label: '竖轴', sub: '按传感器族解析' },
];
const velocityModeOptions = [
  { value: 'default', label: '线性' },
  { value: 'velocity', label: '加速度' },
];
const outputShapeOptions = [
  { value: 'default', label: '默认' },
  { value: 'circle', label: '圆形' },
  { value: 'cross', label: '十字' },
  { value: 'square', label: '方形' },
];

// “默认”保留原始摇杆形状，不等于圆形修正。旧配置顶层和独立预设使用同一判定。
function isOutputShape(value: unknown): value is typeof outputShape.value {
  return outputShapeOptions.some(option => option.value === value);
}

function number(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
// 用户裁决（2026-09-14）：预设独立记忆。capturePresetParams 把当前页面全部
// 可调参数抽成一份（UI 形态：motionMode 含 'suppress'），存进 presetStore 并
// 落盘 gyroMotion.presets[预设]；applyPresetParams 反向写回 refs（含敏感度/
// 曲线档位反推）。enabled/provider/calibrationId/outputMode 为全局项，不入预设。
function capturePresetParams(): Record<string, unknown> {
  const params = {
    motionMode: motionMode.value,
    motionTrigger: motionTrigger.value,
    outputStick: outputStick.value,
    outputAxis: outputAxis.value,
    motionInput: motionInput.value,
    steeringAxis: steeringAxis.value,
    gyroMultiplier: gyroMultiplier.value,
    motionSensitivityX: motionSensitivityX.value,
    motionSensitivityY: motionSensitivityY.value,
    accelerometerMultiplier: accelerometerMultiplier.value,
    velocityMode: velocityMode.value,
    velocityScale: velocityScale.value,
    innerDeadzone: innerDeadzone.value,
    outerDeadzone: outerDeadzone.value,
    antiDeadzone: antiDeadzone.value,
    gyroWeight: gyroWeight.value,
    outputShape: outputShape.value,
    invertHorizontal: invertHorizontal.value,
    invertVertical: invertVertical.value,
    steeringMaxAngle: steeringMaxAngle.value,
    steeringPower: steeringPower.value,
    steeringDeadzone: steeringDeadzone.value,
    aimingSightsMultiplier: aimingSightsMultiplier.value,
    aimingSightsTrigger: aimingSightsTrigger.value,
    motionSensitivityArray: captureSensitivityCurve(),
    responseCurvePoints: null,
    autoCalibrate: autoCalibrate.value,
  };
  return activePreset.value === 'steam' ? gyroMotionParamsForPreset('steam', { steam: params }) : params;
}
function applyPresetParams(p: Record<string, unknown> | null | undefined): void {
  if (!p) return;
  if (p.motionMode === 'off' || p.motionMode === 'suppress' || p.motionMode === 'on' || p.motionMode === 'toggle')
    motionMode.value = p.motionMode;
  if (typeof p.motionTrigger === 'string') motionTrigger.value = p.motionTrigger;
  if (p.outputStick === 'left' || p.outputStick === 'right') outputStick.value = p.outputStick;
  if (p.outputAxis === 'x' || p.outputAxis === 'xy') outputAxis.value = p.outputAxis;
  if (p.motionInput === 'local-space' || p.motionInput === 'joystick-steering' || p.motionInput === 'player-space' || p.motionInput === 'world-space')
    motionInput.value = p.motionInput;
  if (p.steeringAxis === 'roll' || p.steeringAxis === 'yaw' || p.steeringAxis === 'auto') steeringAxis.value = p.steeringAxis;
  if (typeof p.gyroMultiplier === 'number') gyroMultiplier.value = p.gyroMultiplier;
  if (typeof p.motionSensitivityX === 'number') motionSensitivityX.value = p.motionSensitivityX;
  if (typeof p.motionSensitivityY === 'number') motionSensitivityY.value = p.motionSensitivityY;
  if (typeof p.accelerometerMultiplier === 'number') accelerometerMultiplier.value = p.accelerometerMultiplier;
  if (p.velocityMode === 'default' || p.velocityMode === 'velocity') velocityMode.value = p.velocityMode;
  if (typeof p.velocityScale === 'number') velocityScale.value = p.velocityScale;
  innerDeadzone.value = typeof p.innerDeadzone === 'number' ? p.innerDeadzone : 1;
  if (typeof p.outerDeadzone === 'number') outerDeadzone.value = p.outerDeadzone;
  antiDeadzone.value = typeof p.antiDeadzone === 'number' ? p.antiDeadzone : 20;
  if (typeof p.gyroWeight === 'number') gyroWeight.value = p.gyroWeight;
  if (isOutputShape(p.outputShape)) outputShape.value = p.outputShape;
  if (typeof p.invertHorizontal === 'boolean') invertHorizontal.value = p.invertHorizontal;
  if (typeof p.invertVertical === 'boolean') invertVertical.value = p.invertVertical;
  if (typeof p.steeringMaxAngle === 'number') steeringMaxAngle.value = p.steeringMaxAngle;
  if (typeof p.steeringPower === 'number') steeringPower.value = p.steeringPower;
  if (typeof p.steeringDeadzone === 'number') steeringDeadzone.value = p.steeringDeadzone;
  if (typeof p.aimingSightsMultiplier === 'number') aimingSightsMultiplier.value = p.aimingSightsMultiplier;
  if (typeof p.aimingSightsTrigger === 'string') aimingSightsTrigger.value = p.aimingSightsTrigger;
  autoCalibrate.value = p.autoCalibrate !== false;
  // 敏感度/曲线档位反推（与 load 同口径）
  if (typeof p.motionSensitivityX === 'number' && typeof p.motionSensitivityY === 'number' &&
      p.motionSensitivityX === p.motionSensitivityY)
    sensitivityPreset.value = snapSensitivityPreset(p.motionSensitivityX);
  const curve = readSensitivityCurve(p.motionSensitivityArray);
  if (curve) restoreSensitivityCurve(curve);
  // 2026-10-04 用户裁决：按住触发/按住抑制/切换 必须有触发键（默认 LT 防呆）。
  ensureMotionTrigger();
}
function applyPreset(raw: string | number, event: MouseEvent): void {
  if (!inputEditor.value || !loaded.value || controlsLocked.value) return;
  const next = asGyroPreset(raw);
  if (!next || deckSteamDirect.value || (next === 'steam' && effectiveVirtualPersona() === 'elite')) return;
  const keepPower = enabled.value;
  const matches = (input: InputSettingsSnapshot) => input.gyroMotion.activePreset === next &&
    input.gyroMotion.preset === next && input.gyroMotion.outputMode === 'virtual-stick' && gyroPowerMatches(input, keepPower);
  if (next === activePreset.value && outputMode.value === 'virtual-stick' && matches(inputEditor.value.input)) return;
  if (next !== activePreset.value) retirePresetParameterFeedback();
  saveFeedback.delete('enabled');
  registerSaveConfirmation('preset', event, matches);

  // 用户裁决（2026-09-15）：预设切换不再顺带开启/关闭。先保存当前预设，
  // 再加载目标预设；有独立记忆用记忆，没有则用该预设默认。
  switchMotionPreset(next);
  outputMode.value = 'virtual-stick';
  queueSave(true);
}
function switchMotionPreset(next: GyroPresetKind): void {
  if (next === activePreset.value) return;
  presetStore.value[activePreset.value] = capturePresetParams();
  activePreset.value = preset.value = next;
  // 先给目标预设补齐默认值，旧预设缺项不能从上一档继承。
  applyDefaultParamsForPreset(next);
  applyPresetParams(presetStore.value[next]);
  ensureMotionTrigger();
}
type GyroSwitch = 'enabled' | 'persona' | 'autoCalibrate' | 'invertHorizontal' | 'invertVertical';
type GyroPresetChoice = 'velocityMode' | 'outputStick';
type GyroConfirmation = GyroPresetChoice | 'preset' | 'reset';
type GyroReceiptMatch = (input: InputSettingsSnapshot) => boolean;
const gyroDropdowns = {
  motionMode: { state: motionMode, options: motionModeOptions },
  motionTrigger: { state: motionTrigger, options: triggerOptions },
  aimingSightsTrigger: { state: aimingSightsTrigger, options: aimingTriggerOptions },
  motionInput: { state: motionInput, options: motionInputOptions },
  steeringAxis: { state: steeringAxis, options: steeringAxisOptions },
  outputShape: { state: outputShape, options: outputShapeOptions },
};
type GyroDropdown = keyof typeof gyroDropdowns;
const saveFeedback = new Map<GyroSwitch | GyroConfirmation | GyroDropdown, { accepted: () => void; matches: GyroReceiptMatch }>();
let operationFeedbackEpoch = 0;
function retirePresetParameterFeedback(): void {
  saveFeedback.delete('autoCalibrate');
  saveFeedback.delete('invertHorizontal');
  saveFeedback.delete('invertVertical');
  saveFeedback.delete('velocityMode');
  saveFeedback.delete('outputStick');
  saveFeedback.delete('reset');
  for (const field of Object.keys(gyroDropdowns) as GyroDropdown[]) saveFeedback.delete(field);
}
function captureGyroConfirmation(event: MouseEvent): (() => void) | undefined {
  const origin = captureKeyFeedbackPopupActivation(event);
  if (!origin) return;
  const target = event.currentTarget as HTMLElement;
  const epoch = operationFeedbackEpoch;
  const generation = loadGeneration;
  return () => {
    if (epoch === operationFeedbackEpoch && generation === loadGeneration && isUiVisible() && target.isConnected &&
        target.getClientRects().length && getComputedStyle(target).visibility === 'visible') {
      sendKeyFeedback('DefaultOk', target, origin);
    }
  };
}
function registerSaveConfirmation(key: GyroConfirmation, event: MouseEvent, matches: GyroReceiptMatch): void {
  saveFeedback.delete(key);
  const accepted = captureGyroConfirmation(event);
  if (accepted) saveFeedback.set(key, { matches, accepted });
}
function commitGyroDropdown(key: GyroDropdown, value: string | number, accepted: () => void): void {
  if (!loaded.value || controlsLocked.value || activePreset.value === 'steam' || typeof value !== 'string') return;
  if (key === 'motionTrigger' && motionMode.value === 'on') return;
  const { state, options } = gyroDropdowns[key];
  if (!options.some(option => option.value === value)) return;
  // All six controls use string values; the selected field's existing options validate the union.
  (state as { value: string }).value = value;
  if (key === 'motionMode') ensureMotionTrigger();
  const ownerPreset = activePreset.value;
  saveFeedback.set(key, { accepted, matches: input => {
    const motion = input.gyroMotion;
    if (motion.activePreset !== ownerPreset) return false;
    if (key === 'motionMode') {
      if (value === 'suppress') return motion.motionMode === 'on' && !!motion.motionTrigger;
      if (value === 'on') return motion.motionMode === 'on' && !motion.motionTrigger;
    }
    return motion[key] === (key === 'aimingSightsTrigger' ? value || null : value);
  } });
  markCustom();
}
function commitPresetChoice(key: GyroPresetChoice, value: string | number, event: MouseEvent): void {
  const editor = inputEditor.value;
  if (!editor || !loaded.value || controlsLocked.value) return;
  const ownerPreset = activePreset.value;
  const matches = (input: InputSettingsSnapshot) =>
    input.gyroMotion.activePreset === ownerPreset && input.gyroMotion[key] === value;
  if (key === 'velocityMode') {
    if (value !== 'default' && value !== 'velocity') return;
    if (velocityMode.value === value && matches(editor.input)) return;
    velocityMode.value = value;
  } else {
    if (value !== 'left' && value !== 'right') return;
    if (outputStick.value === value && matches(editor.input)) return;
    outputStick.value = value;
  }
  registerSaveConfirmation(key, event, matches);
  markCustom();
}
const gyroPowerMatches = (input: InputSettingsSnapshot, value: boolean) =>
  input.gyroMotion.enabled === value && input.outputTarget.gyroEnabled === value;
// Stage target changes only for a user action. A settings read never creates a device.
type TargetEdit = { persona: ControllerPersona; direct: boolean };
let targetEdit: TargetEdit | null = null;
const targetLocked = computed(() => !loaded.value || controlsLocked.value ||
  shortcutTargetUnconfirmed.value || calibrating.value || calibrationStarting.value || sourceProbeRunning.value);
function targetAllowed(edit: TargetEdit) {
  if (edit.direct) return physicalDeck.value;
  const state = getLastGamepadState() as { hidHideUnsupportedVersion?: string } | null;
  return !(edit.persona === 'steamdeck' && physicalDeck.value) && !state?.hidHideUnsupportedVersion;
}
function stageTarget(value: string | number, accepted?: () => void): boolean {
  if (!isVirtualOutputPersona(value) || targetLocked.value || (isNativeRuntime && !editorPower?.current())) return false;
  const direct = value === 'steamdeck' && physicalDeck.value;
  const persona = direct ? 'disabled' : value;
  if (!targetAllowed({persona,direct})) { status.value='虚拟手柄切换失败，请检查驱动'; return false; }
  const next = direct ? 'steam' : activePreset.value === 'steam' && (value === 'elite' || deckSteamDirect.value) ? 'fps' : activePreset.value;
  if (next !== activePreset.value) {
    retirePresetParameterFeedback();
    switchMotionPreset(next);
  }
  targetEdit = {persona,direct};
  if (accepted) saveFeedback.set('persona', {accepted, matches: input =>
    input.outputTarget.persona === persona && input.outputTarget.buttonMappingEnabled === !direct &&
    input.gyroMotion.activePreset === next });
  return true;
}
function commitTarget(value: string | number, accepted: () => void) {
  if (targetLocked.value || !isVirtualOutputPersona(value)) return;
  if (!gyroRequested.value) {
    draftTarget.value = value === liveTarget.value ? null : value;
    accepted();
    return;
  }
  if (!stageTarget(value, accepted)) return;
  submittingTarget.value = true;
  queueSave(true);
}
function commitGyroPower(value: boolean, accepted: () => void) {
  if (targetLocked.value || (isNativeRuntime && !editorPower?.current())) return;
  if (value && (draftTarget.value || liveTarget.value === 'disabled')) {
    if (!draftTarget.value && !physicalDeck.value && typeof steamOnline.value !== 'boolean') {
      status.value = '开启失败，请先选择虚拟手柄'; return;
    }
    const next = draftTarget.value ?? (physicalDeck.value || steamOnline.value ? 'steamdeck' : 'elite');
    if (!stageTarget(next)) return;
  }
  submittingTarget.value = value;
  enabled.value = value;
  if (value) outputMode.value = 'virtual-stick';
  saveFeedback.delete('preset');
  saveFeedback.set('enabled', { accepted, matches: input => gyroPowerMatches(input, value) });
  queueSave(true);
}
function commitPresetSwitch(key: 'autoCalibrate' | 'invertHorizontal' | 'invertVertical', value: boolean, accepted: () => void): void {
  if (controlsLocked.value || !loaded.value) return;
  const state = { autoCalibrate, invertHorizontal, invertVertical }[key];
  state.value = value;
  const ownerPreset = activePreset.value;
  saveFeedback.set(key, { accepted, matches: input =>
    input.gyroMotion.activePreset === ownerPreset && input.gyroMotion[key] === value });
  queueSave(key === 'autoCalibrate');
}
// 用户裁决（2026-09-29）：变速触发键倍率说明文字——统一「百分比(注)」格式，
// 去掉小数（1.0=100% 不变速 → 100%(不变速)）；步进仍 0.1，仅改显示文案。
const aimingSightsMultiplierText = computed(() => {
  const v = gyroRangeValue('aimingSightsMultiplier');
  const pct = Math.round(v * 100);
  const note = v === 1 ? '不变速' : (v < 1 ? '变慢' : '加速');
  return `${pct}%(${note})`;
});
function markCustom(): void {
  // 用户裁决（2026-09-14）：预设独立记忆——调参留在当前预设，不再跳回自定义。
  // 保存链会把当前参数 capture 进 presetStore[activePreset] 并写顶层热生效。
  queueSave();
}
// 2026-10-04 用户裁决：触发方式为「按住触发/按住抑制/切换」时必须有触发键，
// 默认 LT 兜底（禁止留空防呆）；「常开」无需触发键。
function ensureMotionTrigger(): void {
  if (activePreset.value === 'steam') {
    motionMode.value = 'off';
    motionTrigger.value = '';
    aimingSightsTrigger.value = '';
    return;
  }
  if (!motionModeOptions.some(o => o.value === motionMode.value)) motionMode.value = 'off';
  if (!aimingTriggerOptions.some(o => o.value === aimingSightsTrigger.value)) aimingSightsTrigger.value = '';
  if (motionMode.value !== 'on' && !triggerOptions.some(o => o.value === motionTrigger.value)) {
    motionTrigger.value = 'LT';
  }
}
// 抖动根因 A（2026-09-14）：telemetry 12.5Hz 直写 6 个响应式变量造成页面抖动。
// 渲染门：最新一帧暂存，requestAnimationFrame 每帧最多应用一次；
// 拖拽滑块期间冻结页面级 XYZ 芯片刷新（气泡 .dot 照常刷新）。
let gyroPresentationScope: string | undefined;
function retireGyroPresentation(): void {
  gyroPresentation.clear();
  clearGyroConnection();
  sampleSequence.value = sampleTimestamp.value = null;
  gyroAxes.value = {x:0,y:0,z:0}; gyroOrientation.value = null;
  simulationAdmitted.value = stickPreviewAdmitted.value = false;
  simulationMotion.value = stickPreviewMotion.value = {x:0,y:0};
  stickPreviewTarget.value = ''; stickPreviewReceivedAt.value = -Infinity;
}
function reconcileGyroPresentationPower(): boolean {
  if (!isNativeRuntime) return true;
  const power = getSharedPowerLifecycle();
  const next = isUiPowerReady(power) ? sharedPowerOperationKey(power) : undefined;
  if (next !== gyroPresentationScope) {
    gyroPresentationScope = next;
    retireGyroPresentation();
  }
  return next !== undefined;
}
const gyroPresentation = createGyroPresentationGate({ present: (frame, receivedAt) => {
  const origin = gyroPresentationScope;
  if (reconcileGyroPresentationPower() && origin === gyroPresentationScope) applyTelemetry(frame, receivedAt);
} });
let stopGyroVisibility: (() => void) | null = null;
let previewPointerDown = false;
function onGyroPreviewPointerDown(e: PointerEvent): void {
  const target = e.target as HTMLElement | null;
  if (target && (target.closest('input[type="range"]') || target.closest('.slider, .ym-slider, [data-slider]'))) {
    previewPointerDown = true;
  }
}
function onGyroPreviewPointerUp(): void {
  previewPointerDown = false;
}
watch(gyroRequested, on => {
  if (gyroPageActive) setGyroTelemetryInterest(telemetry, on);
  if (!on) { retireGyroPresentation(); if (simulationOpen.value) closeSimulation(); }
});
function telemetry(event: Event): void {
  if (!gyroRequested.value) return;
  const receipt = (event as CustomEvent<unknown>).detail;
  if (isNativeRuntime && !gyroTelemetryReceiptCurrent(receipt, getSharedPowerLifecycle())) return;
  const detail = normalizeGyroTelemetry(receipt);
  if (!detail || !reconcileGyroPresentationPower()) return;
  const receivedAt = performance.now();
  if (hasGyroSensorEvidence(detail)) lastSensorEvidenceAt = receivedAt;
  gyroPresentation.push(detail, receivedAt);
}
function hasGyroSensorEvidence(detail: NonNullable<ReturnType<typeof normalizeGyroTelemetry>>): boolean {
  if (detail.neptuneBuiltIn) return detail.sensorPresent === true;
  const g = detail.gyro;
  const a = detail.accel ?? { x: 0, y: 0, z: 0 };
  return detail.sensorPresent === true || detail.gamepadMotionPlane !== undefined
    || Math.abs(g.x) + Math.abs(g.y) + Math.abs(g.z) > 0.5
    || Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.z) > 0.5;
}
function applyTelemetry(detail: NonNullable<ReturnType<typeof normalizeGyroTelemetry>>, _receivedAt: number): void {
  deckBuiltIn.value = detail.neptuneBuiltIn === true;
  // Connection badge must be real sensor evidence, not "any frame arrived": the
  // native layer posts a gyro.telemetry frame even when no default gyrometer is
  // present (all-zero sample). A Windows sensor binding receipt is the primary
  // signal; a proven GamepadMotion plane and non-zero raw samples cover
  // external/SMBios IMU lanes that bypass the WinRT default sensor.
  // The last proven receipt can have arrived while cached/hidden. Its original
  // time, not the time of this replay, controls connection expiry.
  if (detail.neptuneBuiltIn) {
    lastSensorEvidenceAt = Number.NEGATIVE_INFINITY;
    if (detail.sensorPresent) noteGyroConnected(_receivedAt);
    else if (detail.neptuneRawCurrent) noteGyroConnected(_receivedAt, true);
    else clearGyroConnection();
  } else if (Number.isFinite(lastSensorEvidenceAt)) noteGyroConnected(lastSensorEvidenceAt);
  if (sampleSequence.value === detail.sequence && sampleTimestamp.value === detail.timestampUtc) return;
  if (!previewPointerDown) { gyroAxes.value = detail.gyro; gyroOrientation.value = detail.orientation ?? detail.gamepadMotionPlane?.orientation ?? null; } // 拖拽中冻结页面级 XYZ 刷新
  // Consume the native admitted gyro contribution. Do not reimplement the gyro
  // mapping or use combined output (which can contain ordinary stick input).
  simulationAdmitted.value = detail.motionAdmission === 'hc-motion-admitted' && !!detail.motionContribution;
  simulationMotion.value = simulationAdmitted.value ? {...detail.motionContribution!} : {x:0,y:0};
  // The drawing uses the native weighted/modified contribution. The game
  // simulation retains its separate MotionManager input without a second gain.
  const stickPreview = gyroStickPreviewSample(detail, outputStick.value);
  stickPreviewAdmitted.value = stickPreview !== null;
  stickPreviewTarget.value = detail.targetStick ?? '';
  stickPreviewReceivedAt.value = _receivedAt;
  stickPreviewMotion.value = stickPreview ?? {x:0,y:0};
  sampleSequence.value = detail.sequence;
  sampleTimestamp.value = detail.timestampUtc;
}
let loadGeneration = 0;
// Keep preset tuning, but never use this session's power/preset as next boot intent.
// Native initializes power and selected preset from startupDesired once per process.
async function load(): Promise<void> {
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !permit) return;
  const generation = ++loadGeneration;
  draftTarget.value = null;
  editorPower = permit;
  saveFeedback.clear();
  loaded.value = false;
  const editor = await readGameInputEditor();
  if (generation !== loadGeneration || (permit && !permit.current())) return;
  inputEditor.value = editor;
  const settings = { input: editor.input };
  const motion = settings.input.gyroMotion || {};
  snapshot.value = settings.input;
  enabled.value = motion.enabled === true && settings.input.outputTarget.gyroEnabled === true;
  provider.value = String(motion.provider || 'unselected');
  calibrationId.value = String(motion.calibrationId || '');
  motionInput.value = String(motion.motionInput || 'local-space');
  // 批99：转向轴默认回 roll（HC 默认）；Auto 为 YMCC 原创轴位（yaw 映射），
  // 用户实机出现「只剩上下轴」后裁决：无 UI 数据支撑前一律默认 roll。
  steeringAxis.value = String(motion.steeringAxis || 'roll');
  const storedTrigger = String(motion.motionTrigger || '').toUpperCase();
  motionTrigger.value = (TRIGGER_VALUES as readonly string[]).includes(storedTrigger) ? storedTrigger : '';
  const persistedMode = String(motion.motionMode || 'off');
  // 用户裁决（2026-09-14）：按住抑制并入触发方式——回读时 mode='on'+非空
  // 触发键 派生为 suppress（native mode on = !pressed 即按住抑制，
  // HC MotionMode.On 同源）；mode='on'+空键 = 常开。老配置无迁移。
  let uiMode: 'off' | 'on' | 'toggle' = 'off';
  if (persistedMode === 'off' || persistedMode === 'on' || persistedMode === 'toggle')
    uiMode = persistedMode;
  motionMode.value = uiMode === 'on' && motionTrigger.value !== '' ? 'suppress' : uiMode;
  outputMode.value = String(motion.outputMode || 'virtual-stick');
  gyroMultiplier.value = number(motion.gyroMultiplier, 1);
  motionSensitivityX.value = number(motion.motionSensitivityX, 1.5);
  motionSensitivityY.value = number(motion.motionSensitivityY, 1.5);
  // 6：反推预设档位——X==Y 且命中三档才锁定敏感度档；曲线按数组首节点
  // （低频段）档值反推；不命中回退 default（不破坏高级区 slider 微调）。
  sensitivityPreset.value = motionSensitivityX.value === motionSensitivityY.value
    ? snapSensitivityPreset(motionSensitivityX.value)
    : 'default';
  restoreSensitivityCurve(readSensitivityCurve(motion.motionSensitivityArray));
  accelerometerMultiplier.value = number(motion.accelerometerMultiplier, 1);
  gyroWeight.value = number(motion.gyroWeight, 1.8);
  velocityMode.value = String(motion.velocityMode || 'default');
  velocityScale.value = number(motion.velocityScale, 1);
  innerDeadzone.value = number(motion.innerDeadzone ?? motion.deadzone, 1);
  outerDeadzone.value = number(motion.outerDeadzone, 0);
  antiDeadzone.value = number(motion.antiDeadzone, 20);
  outputShape.value = isOutputShape(motion.outputShape) ? motion.outputShape : 'circle';
  invertHorizontal.value = motion.invertHorizontal === true;
  invertVertical.value = motion.invertVertical === true;
  autoCalibrate.value = motion.autoCalibrate !== false;
  // 用户裁决（2026-09-29）：虚拟手柄联动默认 true（旧配置缺省即视为开启）。
  virtualPadLink.value = motion.virtualPadLink !== false;
  // 用户裁决（2026-09-15）：关闭不再写成 preset='off'。老配置 preset=off
  // 时回退到 activePreset / fps，enabled 单独决定开关。
  // 用户裁决（2026-09-30）：无数据时默认预设为 FPS（fps 是缺省档）。
  const presetRaw = asGyroPreset(motion.preset);
  const activeRaw = asGyroPreset(motion.activePreset);
  const requestedPreset = activeRaw ?? presetRaw ?? 'fps';
  const incompatible = requestedPreset === 'steam' && settings.input.outputTarget.persona === 'elite';
  activePreset.value = incompatible ? 'fps' : requestedPreset;
  preset.value = activePreset.value;
  outputStick.value = motion.outputStick === 'left' ? 'left' : 'right';
  outputAxis.value = motion.outputAxis === 'x' ? 'x' : 'xy';
  steeringMaxAngle.value = number(motion.steeringMaxAngle, 30);
  steeringPower.value = number(motion.steeringPower, 1);
  steeringDeadzone.value = number(motion.steeringDeadzone, 0.5);
  aimingSightsMultiplier.value = number(motion.aimingSightsMultiplier, 0.3);
  // 批97：瞄准触发键改下拉后，老配置自由文本/非法值归「无」。
  aimingSightsTrigger.value = (TRIGGER_VALUES as readonly string[]).includes(
    String(motion.aimingSightsTrigger || '').toUpperCase()) ? String(motion.aimingSightsTrigger).toUpperCase() : '';
  // 用户裁决（2026-09-14）：预设独立记忆——presets 载入放在全部顶层 refs
  // 赋值之后：磁盘有独立记忆则采用（覆盖顶层），缺失则用当前顶层初始化当前
  // 预设（老配置零迁移：顶层参数归当前预设，其余预设待首次切换时建默认）。
  const rawPresets = (motion.presets && typeof motion.presets === 'object' && !Array.isArray(motion.presets))
    ? motion.presets as Record<string, unknown>
    : {};
  presetStore.value = { fps: null, racing: null, custom: null, steam: null };
  for (const key of ['fps', 'racing', 'custom', 'steam'] as const) {
    const p = rawPresets[key];
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      const stored = p as Record<string, unknown>;
      if (typeof stored.autoCalibrate !== 'boolean') stored.autoCalibrate = true;
      delete stored.gyroMode;
      presetStore.value[key] = key === 'steam' ? gyroMotionParamsForPreset('steam', { steam: stored }) : stored;
    } else {
      presetStore.value[key] = null;
    }
  }
  const currentStored = presetStore.value[activePreset.value];
  applyVirtualPad(settings.input.outputTarget);
  if (currentStored) {
    if (incompatible) applyDefaultParamsForPreset(activePreset.value);
    applyPresetParams(currentStored);
  } else {
    // 无该预设记忆：老配置零迁移——顶层参数归当前预设（其余预设待首次切换建默认）。
    // 2026-10-04 用户裁决：但若顶层完全是「未配置」默认（陀螺仪未开 + 按住触发 +
    // 无触发键 + 无变速触发键），视为全新/无数据配置，改用该预设自身默认，
    // FPS 当前默认=按住 LT 触发，变速触发键无（2026-11-05）。
    const unconfigured = !enabled.value
      && motionMode.value === 'off'
      && motionTrigger.value === ''
      && aimingSightsTrigger.value === '';
    if (unconfigured || incompatible) applyDefaultParamsForPreset(activePreset.value);
    presetStore.value[activePreset.value] = capturePresetParams();
  }
  // 2026-10-04 用户裁决：按住触发/按住抑制/切换 必须有触发键（默认 LT 防呆）。
  ensureMotionTrigger();
  // E7 回退（第七十七批 E-①，2026-09-12 用户批准）：删除 enabled+outputMode=disabled
  // 的 virtual-stick 强制迁移（E7 配套逻辑，随默认值回退一并撤销，不再自动改写老配置）。
  status.value = '配置已载入。';
  // Programmatic base reload must not enqueue an autosave.
  await nextTick();
  if (generation === loadGeneration && (!permit || permit.current())) loaded.value = true;
}
type GyroPowerPermit = ReturnType<typeof captureSharedPowerPublicationPermit>;
let editorPower: GyroPowerPermit = null;
let gyroPageActive = true;
let saveTimer: ReturnType<typeof window.setTimeout> | null = null;
let pendingSave: { permit: GyroPowerPermit; generation: number } | null = null;
let saveImmediate = false;
function retireQueuedSave(): void {
  submittingTarget.value = false;
  targetEdit = null;
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = null;
  pendingSave = null;
  saveImmediate = false;
}
// 用户裁决（2026-09-14）：重置此预设——把当前激活预设重置为该预设自身默认
// （fps/赛车/steam/custom 各不同，与 applyPreset 无记忆分支同口径），随后走
// 正常保存链。off 时 activePreset 仍是上次激活预设，同样重置它。
function applyDefaultParamsForPreset(kind: GyroPresetKind): void {
  applyPresetParams(gyroPresetDefaults(kind));
}
const PRESET_LABELS: Record<'fps' | 'racing' | 'steam' | 'custom', string> = {
  fps: 'FPS射击', racing: '赛车', steam: 'Steam', custom: '自定义',
};
function resetGyroDefaults(event: MouseEvent): void {
  const editor = inputEditor.value;
  if (!editor || !loaded.value || controlsLocked.value) return;
  retirePresetParameterFeedback();
  const kind = activePreset.value;
  const before = capturePresetParams();
  applyDefaultParamsForPreset(kind);
  const defaults = capturePresetParams();
  const matches = (input: InputSettingsSnapshot) => {
    const params = input.gyroMotion.presets?.[kind];
    return input.gyroMotion.activePreset === kind && params &&
      Object.keys(defaults).every(key => equalSettingsDocuments(params[key], defaults[key]));
  };
  if (matches(editor.input) && equalSettingsDocuments(before, defaults)) return;
  registerSaveConfirmation('reset', event, matches);
  // 立即把默认收进该预设快照（无需等保存链，避免 3s 防抖窗口内切走丢失）
  presetStore.value[kind] = defaults;
  status.value = `已将「${PRESET_LABELS[kind]}」重置为默认，即将保存。`;
  queueSave(true);
}
function queueSave(immediate = false): void {
  if (gameLocked.value || !loaded.value) return;
  const permit = editorPower;
  if (isNativeRuntime && !permit?.current()) return;
  pendingSave = { permit, generation: loadGeneration };
  armQueuedSave(immediate);
}
function armQueuedSave(immediate: boolean): void {
  saveImmediate ||= immediate;
  if (saveTimer) window.clearTimeout(saveTimer);
  // 用户裁决（2026-09-14）：滑块输入 3 秒防抖（期间有新输入自动顺延），
  // 避免拖动过程中反复写盘触发原生刷新造成页面抖动。
  // 开启/预设立即落盘，否则用户开了还要等 3 秒才真正请求手柄。
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    saveImmediate = false;
    void saveNow();
  }, saveImmediate ? 0 : 3000);
}
async function saveNow(): Promise<void> {
  const request = pendingSave;
  if (!request || busy.value) return;
  pendingSave = null;
  const edit = targetEdit;
  targetEdit = null;
  const { permit, generation: saveGeneration } = request;
  const current = () => saveGeneration === loadGeneration && (permit?.current() ?? !isNativeRuntime);
  const saveOwner = inputEditor.value;
  if (!current() || gameLocked.value || !snapshot.value || !saveOwner) {
    submittingTarget.value = false;
    return;
  }
  busy.value = true;
  const submittedFeedback = Array.from(saveFeedback);
  let confirmed = false;
  try {
    // 用户裁决（2026-09-14）：预设独立记忆——保存前把当前 refs 收进当前预设，
    // 未定义过的预设不落盘（null 跳过），落盘 presets 对象 + activePreset。
    presetStore.value[activePreset.value] = capturePresetParams();
    const presetsOut: Record<string, Record<string, unknown>> = {};
    for (const key of ['fps', 'racing', 'custom', 'steam'] as const) {
      const p = presetStore.value[key];
      if (!p) continue;
      // 【A（2026-09-15 用户裁决）】presetStore 是 ref 深层代理，读回 p 是
      // reactive Proxy；直接入 patch 会让 settingsRepository 的
      // structuredClone(next) 抛 DataCloneError（"#<Object> could not be
      // cloned"，fanFeature.ts:79-86 同款前科，本机 EBWebView 152 对 Proxy
      // 拒克隆）。toRaw 剥代理拿底层普通字面量（capturePresetParams 产出），
      // structuredClone 深拷贝纯数据——与 fanFeature 修法同构，确认盘数据
      // 仍为纯 JSON，不影响任何既有字段。
      const cloned = structuredClone(toRaw(p));
      delete cloned.gyroMode;
      presetsOut[key] = key === 'steam' ? gyroMotionParamsForPreset('steam', { steam: cloned }) : cloned;
    }
    if (edit && !targetAllowed(edit)) throw new Error('虚拟手柄不可用');
    const outputTarget = { gyroEnabled: enabled.value, ...(edit ? {
      buttonMappingEnabled: !edit.direct, persona: edit.persona,
    } : {}) };
    const saved = await saveGyroEditorPatch(saveOwner, {
      outputTarget,
      gyroMotion: {
        enabled: enabled.value,
        provider: provider.value === 'unselected' ? null : provider.value,
        unit: 'deg/s',
        calibrationId: calibrationId.value.trim() || null,
        outputMode: outputMode.value,
        motionInput: motionInput.value,
        steeringAxis: steeringAxis.value,
        // 用户裁决（2026-09-14）：UI「按住抑制」落盘为 native mode='on'+触发键
        // （HC MotionMode.On=!pressed 即按住抑制）；「常开」落盘 mode='on'+空键。
        motionMode: activePreset.value === 'steam' ? 'off' : motionMode.value === 'suppress' ? 'on' : motionMode.value,
        motionTrigger: activePreset.value === 'steam' || motionMode.value === 'on'
          ? null
          : (motionTrigger.value.trim() || null),
        gyroMultiplier: gyroMultiplier.value,
        motionSensitivityX: motionSensitivityX.value,
        motionSensitivityY: motionSensitivityY.value,
        accelerometerMultiplier: accelerometerMultiplier.value,
        velocityMode: velocityMode.value,
        velocityScale: velocityScale.value,
        innerDeadzone: innerDeadzone.value,
        outerDeadzone: outerDeadzone.value,
        deadzone: innerDeadzone.value,
        antiDeadzone: antiDeadzone.value,
        gyroWeight: gyroWeight.value,
        outputShape: outputShape.value,
        invertHorizontal: invertHorizontal.value,
        invertVertical: invertVertical.value,
        autoCalibrate: autoCalibrate.value,
        virtualPadLink: virtualPadLink.value,
        preset: preset.value,
        outputStick: outputStick.value,
        outputAxis: outputAxis.value,
        steeringMaxAngle: steeringMaxAngle.value,
        steeringPower: steeringPower.value,
        steeringDeadzone: steeringDeadzone.value,
        aimingSightsMultiplier: aimingSightsMultiplier.value,
        aimingSightsTrigger: activePreset.value === 'steam' ? null : aimingSightsTrigger.value.trim() || null,
        // 曲线响应点已从 UI 移除：responseCurvePoints 始终 null（线性恒等），
        // 敏感曲线由下方曲线预设 Dropdown 写入（6）。
        responseCurvePoints: null,
        // 保留独立预设的完整曲线；明确选档或重置后才按档位生成节点。
        motionSensitivityArray: captureSensitivityCurve(),
        // 用户裁决（2026-09-14）：预设独立记忆。activePreset 持久化（off 时
        // 也保留，用于记住上次激活预设）；presets 为四预设各自独立全套参数。
        activePreset: activePreset.value,
        presets: presetsOut,
      },
    }, () => current() && inputEditor.value === saveOwner && (!edit || targetAllowed(edit)), undefined, permit ?? undefined);
    const {result} = saved;
    if (!current() || inputEditor.value !== saveOwner) return;
    inputEditor.value = saved.editor;
    // 抖动根因 B（2026-09-14）：保存失败不再整页 load() 回填（拖动中的
    // 滑块会被快照回跳造成"页面刷新"观感）；仅提示，保留当前编辑值。
    if (result.ok === false) {
      if (result.reason === 'virtual-start-protection-active') observeStart(result.startProtection);
      status.value = '配置保存失败，请核对当前设置后重试。';
      return;
    }
    if (edit && (result.value.outputTarget.persona !== edit.persona ||
        result.value.outputTarget.buttonMappingEnabled !== !edit.direct)) {
      status.value = '虚拟手柄切换失败，请检查驱动';
      return;
    }
    confirmed = true;
    if (edit) draftTarget.value = null;
    if (edit?.persona === 'steamdeck') void closeJoyxoffIfRunning(permit ?? undefined).catch(() => undefined);
    // Only an explicit page save ends the temporary shortcut; hydration never saves.
    const committedEditor = inputEditor.value;
    const cleared = await invoke<boolean | { ok?: boolean; startProtection?: VirtualStartProtectionState }>(
      'input.shortcutRuntime.clear', { observeProtection: true, ...permit?.wire }, {timeoutMs:1500}).catch(() => undefined);
    const followUpCurrent = () => current() && inputEditor.value === committedEditor;
    if (!followUpCurrent()) return;
    if (permit && !await confirmSharedPowerPublication({ wire: permit.wire, current: followUpCurrent })) return;
    if (!followUpCurrent()) return;
    if (cleared && typeof cleared === 'object' && cleared.startProtection) observeStart(cleared.startProtection);
    if (cleared === true || (cleared && typeof cleared === 'object' && cleared.ok === true)) {
      shortcutGyroEnabled.value = null;
      shortcutVirtualTarget.value = null;
      shortcutTargetUnconfirmed.value = false;
    }
    // The save helper already returns the exact confirmed editor/revision.
    // Another game-detect/read here could block the next queued preset.
    snapshot.value = result.value;
    if (!pendingSave) applyVirtualPad(result.value.outputTarget);
    status.value = editingGame.value ? `已保存 ${editingGame.value} 专属陀螺仪设置` : `已记录（修订 ${result.revision}），等待 InputHost 确认。`;
    submittingTarget.value = false;
    // Dropdown checks its updated disabled prop before sending the receipt cue.
    busy.value = false;
    for (const [key, feedback] of submittedFeedback) {
      if (saveFeedback.get(key) === feedback && feedback.matches(result.value) && !feedback.matches(saveOwner.input)) feedback.accepted();
    }
  } catch (error) {
    if (current()) status.value = `保存失败：${(error as Error).message}`;
  } finally {
    submittingTarget.value = false;
    for (const [key, feedback] of submittedFeedback) {
      if (saveFeedback.get(key) === feedback) saveFeedback.delete(key);
    }
    busy.value = false;
    if (!confirmed && current() && !pendingSave && (edit || submittedFeedback.some(([key]) => key === 'enabled'))) {
      const failure = status.value;
      await load().catch(() => undefined);
      if (gyroPageActive && failure.includes('失败')) status.value = failure;
    }
    if (editorRefreshPending) {
      editorRefreshPending = false;
      if (current()) {
        const next = await readGameInputEditor().catch(() => null);
        const owner = inputEditor.value;
        if (current() && (!next || !owner || next.target.exe !== owner.target.exe || next.target.pid !== owner.target.pid || next.target.processCreated !== owner.target.processCreated || !!next.profile !== !!owner.profile)) {
          retireQueuedSave(); inputEditor.value = null;
          await load().catch(() => undefined);
        }
      } else if (gyroPageActive && !pendingSave) {
        // A late durable commit can arrive after the first Ready read.
        void load().catch(() => undefined);
      }
    }
    if (pendingSave && saveTimer === null) armQueuedSave(true);
  }
}
watch([
  enabled, outputMode, motionInput, steeringAxis, motionMode, motionTrigger, outputStick, outputAxis,
  gyroMultiplier, motionSensitivityX, motionSensitivityY, gyroWeight, accelerometerMultiplier,
  velocityMode, velocityScale, innerDeadzone, outerDeadzone, antiDeadzone, outputShape,
  invertHorizontal, invertVertical, steeringMaxAngle, steeringPower, steeringDeadzone,
  aimingSightsMultiplier, aimingSightsTrigger, autoCalibrate,
], () => queueSave());
function applyVirtualReceipt(output: VirtualOutputRuntimeState | null): void {
  // A missing observation withdraws success, but does not erase request ordering.
  const accepted = acceptVirtualOutputRuntime(virtualOutputRuntime.value, output, requestFloor);
  const id = accepted?.startProtection?.requestId;
  if (accepted?.startProtection && accepted === output) observeStart(accepted.startProtection);
  if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) requestFloor = Math.max(requestFloor, id);
  if (accepted) lastReceiptPersona = accepted.requestedPersona;
  virtualOutputRuntime.value = accepted;
}
function observeVirtualPower(power: SharedPowerLifecycleSnapshot): void {
  reconcileSourceProbePower();
  reconcileGyroPresentationPower();
  if (isNativeRuntime && !editorPower?.current()) {
    retireCalibrationPresentation();
    retireGyroRange();
    retireQueuedSave();
    saveFeedback.clear();
    loaded.value = false;
    editorPower = null;
    if (gyroPageActive) {
      readCalibrationStatus();
      void load().catch(() => undefined);
    }
  }
  const publicationChanged = virtualPower?.publicationRevision !== power.publicationRevision;
  virtualPower = power;
  virtualScope = isUiPowerReady(power) ? sharedPowerWriteScope(power) : null;
  if (virtualScope) lastReadyVirtualScope = virtualScope;
  const next = virtualScope ? sharedPowerOperationKey(power) : undefined;
  if (next !== virtualOperation) retireGyroRange();
  if (!next || next !== virtualOperation || publicationChanged) {
    virtualOutputRuntime.value = null;
  }
  virtualOperation = next;
  const pending = pendingVirtualReceipt;
  if (!pending) return;
  const revision = power.publicationRevision;
  if (olderScope(pending.scope, powerFloor(power)) ||
      (pending.publication !== undefined && revision !== undefined && pending.publication < revision) ||
      (sameScope(powerFloor(power), pending.scope) && power.phase === 'suspended')) {
    pendingVirtualReceipt = null;
  } else if (sameScope(virtualScope, pending.scope) && (pending.publication === undefined || pending.publication === revision)) {
    pendingVirtualReceipt = null;
    const live = getSharedPowerLifecycle();
    if (isUiPowerReady(live) && !live?.publicationAdmissionReused && live?.publicationRevision === revision &&
        sharedPowerOperationKey(live) === next) applyVirtualReceipt(pending.output);
  }
}
function observeVirtualOutput(state: { virtualOutput?: VirtualOutputRuntimeState; inputReceiptPowerScope?: unknown; inputReceiptPowerPublicationRevision?: unknown }): void {
  const wire = state.inputReceiptPowerScope;
  const stamp = state.inputReceiptPowerPublicationRevision;
  if (stamp !== undefined && (typeof stamp !== 'number' || !Number.isSafeInteger(stamp) || stamp < 0)) return;
  const publication = typeof stamp === 'number' ? stamp : undefined;
  if (!Array.isArray(wire) || wire.length !== 3 || wire.some((n, i) => !Number.isSafeInteger(n) || n < (i === 0 ? 1 : 0))) return;
  const scope: SharedPowerWriteScope = [wire[0], wire[1], wire[2]];
  const live = getSharedPowerLifecycle();
  const revision = live?.publicationRevision;
  const output = state.virtualOutput ?? null;
  const matchesReady = isUiPowerReady(live) && sameScope(sharedPowerWriteScope(live), scope);
  if (matchesReady && (publication === undefined || publication === revision)) {
    if (!live?.publicationAdmissionReused && virtualPower?.publicationRevision === revision &&
        sharedPowerOperationKey(live) === virtualOperation) applyVirtualReceipt(output);
    return;
  }
  if (publication !== undefined && revision !== undefined && publication < revision) return;
  const floor = powerFloor(live);
  const prior = pendingVirtualReceipt;
  if (olderScope(scope, floor) || (prior && (olderScope(scope, prior.scope) ||
      (prior.publication !== undefined && (publication === undefined || publication < prior.publication))))) return;
  if (prior && sameScope(prior.scope, scope) && prior.publication === publication) {
    prior.output = acceptVirtualOutputRuntime(prior.output, output);
    return;
  }
  const futureScope = !sameScope(floor, scope);
  const futurePublication = matchesReady && publication !== undefined && revision !== undefined && publication > revision;
  const awaitingReady = !sameScope(lastReadyVirtualScope, scope) && (live?.phase === 'resuming' ||
    (live?.phase === 'ready' && live.known === true && live.notificationPending === true));
  if (!futureScope && !futurePublication && !awaitingReady) return;
  pendingVirtualReceipt = { scope, publication, output };
  if (futureScope) requestSharedPowerLifecycleScopedReadback(scope);
  else if (futurePublication) requestSharedPowerLifecycleReconcile('gyro-output-publication');
}
onMounted(() => {
  offVirtualPower = onSharedPowerLifecycle(observeVirtualPower, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
  offVirtualOutput = on('gamepad.state', observeVirtualOutput);
  gyroPresentation.setVisible(isUiVisible());
  gyroPresentation.setActive(true);
  stopGyroVisibility = onUiVisibilityChange(({ visible }) => {
    if (!visible) { previewPointerDown = false; retireGyroRange(); }
    gyroPresentation.setVisible(visible);
  });
  stopOverride = onGameInputEditorChanged(() => {
    if (busy.value) { editorRefreshPending = true; return; }
    inputEditor.value = null;
    retireQueuedSave();
    void load().catch(() => undefined);
  });
  window.addEventListener('input:motion-telemetry', telemetry);
  setGyroTelemetryInterest(telemetry, gyroRequested.value);
  // 抖动根因 A 配套：拖拽检测（冻结页面级 XYZ 刷新；气泡照常）
  window.addEventListener('pointerdown', onGyroPreviewPointerDown, { capture: true });
  window.addEventListener('pointerup', onGyroPreviewPointerUp, { capture: true });
  offCalibResult = on('gyro.calibrate.result', detail => receiveCalibrationEvent(detail as CalibResultDetail, handleCalibResult));
  offCalibStatus = on('gyro.calibrate.status', detail => receiveCalibrationEvent(detail as CalibStatusDetail, handleCalibStatus));
  readCalibrationStatus();
  void load().catch((error) => { status.value = `读取失败：${(error as Error).message}`; });
});
onActivated(() => {
  gyroPageActive = true;
  if (!calibrationAdmission) readCalibrationStatus();
  setGyroTelemetryInterest(telemetry, gyroRequested.value);
  gyroPresentation.setActive(true);
  if ((busy.value || pendingSave || saveTimer) && (!isNativeRuntime || editorPower?.current())) return;
  void load().catch(() => undefined);
});
onDeactivated(() => {
  draftTarget.value = null;
  gyroPageActive = false;
  retireCalibrationPresentation();
  retireGyroRange();
  ++operationFeedbackEpoch;
  saveFeedback.clear();
  setGyroTelemetryInterest(telemetry, false);
  simulationSettings.value=null;simulationOpen.value=false;
  retireSourceProbe();
  previewPointerDown = false;
  gyroPresentation.setActive(false);
  retireGyroPresentation();
});
onBeforeUnmount(() => {
  if (startTimer !== undefined) window.clearTimeout(startTimer);
  gyroPageActive = false;
  retireCalibrationPresentation();
  ++loadGeneration;
  retireGyroRange();
  ++operationFeedbackEpoch;
  saveFeedback.clear();
  setGyroTelemetryInterest(telemetry, false);
  retireSourceProbe();
  gyroPresentation.dispose();
  stopGyroVisibility?.();
  stopGyroVisibility = null;
  stopOverride?.();
  retireQueuedSave();
  clearGyroConnection();
  clearCalibTimeout();
  controllerCalibRequest = null;
  if (offCalibResult) offCalibResult();
  if (offCalibStatus) offCalibStatus();
  offVirtualOutput?.();
  offVirtualPower?.();
  window.removeEventListener('input:motion-telemetry', telemetry);
  window.removeEventListener('pointerdown', onGyroPreviewPointerDown, { capture: true } as EventListenerOptions);
  window.removeEventListener('pointerup', onGyroPreviewPointerUp, { capture: true } as EventListenerOptions);
});
const sourceProbeRunning = ref(false);
const sourceProbeMessage = ref('');
const sourceProbePowerInterrupted = '检测因电源状态变化而中断，请重试';
let sourceProbe: { abort: AbortController; powerCurrent: () => boolean } | null = null;
function retireSourceProbe(message?: string): void {
  const retired = sourceProbe;
  if (!retired) return;
  sourceProbe = null;
  if (message) sourceProbeMessage.value = message;
  sourceProbeRunning.value = false;
  retired.abort.abort();
}
function reconcileSourceProbePower(): void {
  if (sourceProbe && !sourceProbe.powerCurrent()) retireSourceProbe(sourceProbePowerInterrupted);
}
function waitSourceProbePoll(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => { signal.removeEventListener('abort', cancel); resolve(); };
    const cancel = () => { window.clearTimeout(timer); finish(); };
    const timer = window.setTimeout(finish, 250);
    signal.addEventListener('abort', cancel, { once: true });
  });
}
async function detectMotionSources(event: MouseEvent): Promise<void> {
  if (!gyroPageActive || !loaded.value || sourceProbeRunning.value || controlsLocked.value || calibrating.value || calibrationStarting.value) return;
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && (!permit || !isUiPowerReady(getSharedPowerLifecycle()))) return;
  const accepted = captureGyroConfirmation(event);
  const powerCurrent = () => !isNativeRuntime ||
    (permit?.current() === true && isUiPowerReady(getSharedPowerLifecycle()));
  const owned = { abort: new AbortController(), powerCurrent };
  sourceProbe = owned;
  const current = () => sourceProbe === owned && gyroPageActive && powerCurrent();
  const confirmPower = async () => {
    if (!current()) return false;
    if (permit && !await confirmSharedPowerPublication({ wire: permit.wire, current }, owned.abort.signal)) {
      if (sourceProbe === owned) retireSourceProbe(sourceProbePowerInterrupted);
      return false;
    }
    return current();
  };
  sourceProbeRunning.value = true;
  sourceProbeMessage.value = '正在检测，请轻轻转动设备';
  const messages: Record<string, string> = {
    'inventory-not-current': '请先开启陀螺仪，等待片刻后再检测',
    'source-not-active': '请先开启陀螺仪，再检测来源',
    'no-observable-winrt-source': 'Windows 未列出可检测的来源；当前体感仍按原路线判断',
    'source-changed': '来源已变化，请稍后重新检测',
    'sensor-thread-unavailable': '当前无法检测，请开启陀螺仪后重试',
    'sensor-thread-wake-failed': '检测未开始，请重试',
    'power-transition': sourceProbePowerInterrupted,
    busy: '已有检测正在进行，稍后可导出日志',
  };
  try {
    if (!current()) return;
    const request = await invoke<{ ok: boolean; reason?: string; requestId?: number; truncated?: boolean }>('gyro.windowsSourceProbe.start',
      permit?.wire ?? {}, { signal: owned.abort.signal });
    if (!await confirmPower() || !current()) return;
    if (request?.ok !== true || !Number.isSafeInteger(request.requestId) || Number(request.requestId) <= 0) {
      sourceProbeMessage.value = messages[request?.reason || ''] || '暂时无法检测，请导出日志';
      return;
    }
    accepted?.();
    for (let i = 0; i < 24 && current(); i++) {
      await waitSourceProbePoll(owned.abort.signal);
      if (!current()) return;
      const result = await invoke<{ busy?: boolean; contextCurrent?: boolean; observationState?: string;
        lastObservation?: { requestId?: number }; currentPairEvidence?: { parts?: { kind?: string; rawSourceCurrent?: boolean }[] }[] }>('gyro.windowsSourceProbe.get', {}, { signal: owned.abort.signal });
      if (!current()) return;
      if (result.lastObservation?.requestId !== request.requestId || result.busy) continue;
      if (!await confirmPower() || !current()) return;
      const sources = (result.currentPairEvidence || []).flatMap((entry) => entry.parts || []).filter((part) => part.rawSourceCurrent === true);
      const gyros = sources.filter((part) => part.kind === 'gyro').length;
      const accels = sources.filter((part) => part.kind === 'accel').length;
      sourceProbeMessage.value = result.observationState === 'cancelled' || result.observationState === 'source-retired'
        ? '检测因来源变化而中断，可导出日志后重试'
        : sources.length > 0 ? `已检测到 ${gyros} 路角速度、${accels} 路加速度，可导出日志${request.truncated ? '（本次仅检测部分来源）' : ''}`
        : '尚未确认持续六轴数据，请导出日志';
      return;
    }
    if (current()) sourceProbeMessage.value = '检测仍在进行，稍后可导出日志';
  } catch {
    if (current()) sourceProbeMessage.value = '检测暂未完成，请导出日志';
  } finally {
    if (sourceProbe === owned) retireSourceProbe(powerCurrent() ? undefined : sourceProbePowerInterrupted);
  }
}
</script>
<template>
  <IntegratedPage title="陀螺仪" hide-heading>
  <Teleport :to="simulationSettings || 'body'" :disabled="!simulationSettings">
  <div ref="gyroSettingsRoot" class="page gyro-integrated-page" :data-gp-scope="simulationOpen ? undefined : 'gyro-page'" :data-gp-spatial="simulationOpen ? undefined : 'nearest'">
    <header v-if="!simulationOpen" class="gyro-page-heading">
      <h1>陀螺仪</h1>
      <div class="gyro-heading-status" role="status" aria-live="polite" aria-atomic="true">
        <span class="gyro-virtual-status" :class="{ on: gyroConnected }"><i aria-hidden="true"/>{{ !gyroRequested ? '信号已断开' : deckBuiltIn ? 'Steam Deck 内置陀螺仪 · ' + deckMotionLabel : (gyroConnected ? '陀螺仪信号有' : '陀螺仪信号无') }}</span>
        <span v-if="!deckSteamDirect && gyroRequested && virtualControllerStatus.tone!=='on'" class="gyro-virtual-status" :class="virtualControllerStatus.tone" :title="virtualControllerStatus.detail"><i aria-hidden="true"/>{{virtualControllerStatus.text}}</span>
      </div>
      <button v-if="!deckSteamDirect && gyroRequested" type="button" class="gyro-simulation-open" data-gp-row="-2" data-gp-col="1" data-key-feedback-own-cue :disabled="controlsLocked || !virtualControllerReady" :title="virtualControllerStatus.detail" @click="openSimulation"><InlineIcon v-if="virtualControllerReady" name="play"/>{{virtualControllerReady ? '模拟测试陀螺仪' : virtualControllerStatus.tone === 'pending' ? '等待手柄就绪' : virtualControllerStatus.tone === 'warning' ? '虚拟手柄不可用' : '未启用虚拟手柄'}}</button>
    </header>
    <GameProfileModeBanner v-if="editingGame" :game-name="editingGame"><template #actions><button class="gyro-profile-exit" data-gyro-profile-exit data-gp-row="-1" data-gp-col="2" :disabled="controlsLocked" @click="requestProfileRemoval">退出专属</button></template></GameProfileModeBanner>
    <section class="card gyro-overview-card" aria-label="陀螺仪状态与预设">
      <div class="field-stack">
        <div class="gyro-gate">
          <div class="gyro-signal" :class="{powered:gyroRequested}">
            <InlineIcon name="rotate" aria-hidden="true"/>
            <Toggle :model-value="gyroRequested" label="体感陀螺仪" :description="gyroRequested?'已开启':'已关闭'"
              :disabled="targetLocked"
              :gp-row="0" :gp-col="0" :commit="commitGyroPower"/>
          </div>
          <div class="field"><span>{{switching?'虚拟手柄启动中':draftTarget?'虚拟手柄 · 预选':deckSteamDirect?'Steam Deck 真机手柄':'虚拟手柄'}}</span>
            <Dropdown :model-value="displayedTarget" placeholder="选择手柄" :options="outputChoices" :disabled="targetLocked"
              :gp-row="0" :gp-col="1" :commit="commitTarget"/>
          </div>
        </div>
        <div v-if="steamWarning" class="steam-advisory" role="status">未检测到 Steam，可能无法使用</div>
        <p v-if="busy || status.includes('失败')" class="hint live-status">{{busy?'正在记录…':status}}</p>
        <UsbipUpgradeStatus errors-only />
        <div class="field gyro-preset-field">
          <span>使用预设</span>
          <SegButton :model-value="preset" :options="availablePresets" full :disabled="!loaded || controlsLocked || deckSteamDirect" :gp-row="1" :commit="applyPreset" />
        </div>
        <p v-if="deckSteamDirect" class="steam-preset-hint">使用内置陀螺仪，触发方式在 Steam 中设置。</p>
        <template v-if="preset!=='steam'">
        <div
          class="field-grid"
          :class="{ 'three-col': motionMode !== 'on' }"
        >
          <label class="field">
            <span>触发方式</span>
            <Dropdown :model-value="motionMode" :options="motionModeOptions" :disabled="controlsLocked" :gp-row="2" :gp-col="0" :commit="(value, accepted) => commitGyroDropdown('motionMode', value, accepted)" />
          </label>
          <label v-if="motionMode !== 'on'" class="field">
            <span>触发键</span>
            <Dropdown :model-value="motionTrigger" :options="triggerOptions" :disabled="controlsLocked" :gp-row="2" :gp-col="1" :commit="(value, accepted) => commitGyroDropdown('motionTrigger', value, accepted)" />
          </label>
          <label class="field">
            <span>变速触发键</span>
            <Dropdown :model-value="aimingSightsTrigger" :options="aimingTriggerOptions" :disabled="controlsLocked" :gp-row="2" :gp-col="motionMode !== 'on' ? 2 : 1" :commit="(value, accepted) => commitGyroDropdown('aimingSightsTrigger', value, accepted)" />
          </label>
        </div>
        </template>
      </div>
    </section>

    <section class="card gyro-workflow-card" aria-label="陀螺仪预览、输入和输出">
      <h3 class="card-title"><InlineIcon name="rotate" /> 陀螺仪控制</h3>
      <GyroInputOutputPreview :persona="virtualPersona" :trigger="motionTrigger" :mode="motionMode" :aiming-trigger="aimingSightsTrigger" :input-label="motionInputOptions.find(option=>option.value===motionInput)?.label || motionInput" :output-stick="outputStick" :output-axis="outputAxis" :steam="preset==='steam'" :motion="stickPreviewMotion" :receiving="gyroConnected && gyroPowerState === 'on' && stickPreviewAdmitted && stickPreviewTarget===outputStick" :sample-received-at="stickPreviewReceivedAt" :output-shape="outputShape" :axes="gyroAxes" :raw-zero="deckBuiltIn && deckRawZero" :connected="gyroRequested && gyroConnected" :power="gyroRequested?'on':'off'" :calibration="calibUiStatus" :calibration-text="calibStatusText" :calibration-error="calibError" />
      <div class="gyro-workflow-section gyro-input-section">
        <h4 v-if="preset!=='steam'">输入</h4>
        <div v-if="preset !== 'steam'" class="gyro-trigger-fields">
<div class="field-stack">
        <Slider v-bind="rangeBindings.aimingSightsMultiplier" :model-value="gyroRangeValue('aimingSightsMultiplier')" label="变速触发键倍率" :min="0" :max="2" :step="0.1" :value-text="aimingSightsMultiplierText" :disabled="controlsLocked || !aimingSightsTrigger" :gp-row="4" :gp-col="0" />
      </div>
        </div>
        <div v-if="preset !== 'steam'" class="field-stack">
        <div class="field-grid">
          <label class="field">
            <span>输入方式</span>
            <Dropdown :model-value="motionInput" :options="motionInputOptions" :disabled="controlsLocked" show-selected-sub :gp-row="5" :gp-col="0" :commit="(value, accepted) => commitGyroDropdown('motionInput', value, accepted)" />
          </label>
          <div class="field">
            <span>速度模式</span>
            <SegButton :model-value="velocityMode" :options="velocityModeOptions" full :disabled="controlsLocked" :gp-row="5" :gp-col-start="1" :commit="(value, event) => commitPresetChoice('velocityMode', value, event)" />
          </div>
        </div>
        <Slider v-if="velocityMode === 'velocity'" v-bind="rangeBindings.velocityScale" :model-value="gyroRangeValue('velocityScale')" label="变速倍率" :min="0.1" :max="5" :step="0.1" :value-text="gyroRangeValue('velocityScale').toFixed(1)" :disabled="controlsLocked" :gp-row="6" :gp-col="0" />

        <template v-if="motionInput === 'joystick-steering'">
          <div class="modifier-title">赛车倾斜</div>
          <Slider v-bind="rangeBindings.steeringMaxAngle" :model-value="gyroRangeValue('steeringMaxAngle')" label="最大倾角" unit="°" :min="10" :max="80" :step="1" :disabled="controlsLocked" :gp-row="9" :gp-col="0" />
          <Slider v-bind="rangeBindings.steeringPower" :model-value="gyroRangeValue('steeringPower')" label="转向曲线" :min="0.2" :max="5" :step="0.1" :value-text="gyroRangeValue('steeringPower').toFixed(1)" :disabled="controlsLocked" :gp-row="10" :gp-col="0" />
          <Slider v-bind="rangeBindings.steeringDeadzone" :model-value="gyroRangeValue('steeringDeadzone')" label="倾斜死区" unit="°" :min="0" :max="5" :step="0.1" :disabled="controlsLocked" :gp-row="11" :gp-col="0" />
        </template>

        </div>
      </div>
      <div class="gyro-workflow-section gyro-output-section">
        <h4>输出</h4>
        <div class="field-stack">
          <div v-if="preset !== 'steam'" class="field"><span>输出到</span><SegButton :model-value="outputStick" :options="stickOptions" full :disabled="controlsLocked" :gp-row="12" :commit="(value, event) => commitPresetChoice('outputStick', value, event)" /></div>
          <p v-else class="gyro-steam-output">{{ deckSteamDirect ? '由 Steam 管理体感映射' : 'Steam 体感输出' }}</p>
        <Slider v-if="preset !== 'steam'" v-bind="rangeBindings.gyroWeight" :model-value="gyroRangeValue('gyroWeight')" label="陀螺仪权重【倍率】" :min="1" :max="3" :step="0.1" :value-text="gyroRangeValue('gyroWeight').toFixed(1)" :disabled="controlsLocked" :gp-row="8" :gp-col="0" />
        </div>
      </div>
    </section>

    <section class="card">
      <div class="advanced-head">
        <h3 class="card-title"><InlineIcon name="settings" /> 高级</h3>
        <button type="button" class="expand" :disabled="controlsLocked" :aria-expanded="advancedOpen" data-gp-row="15" data-gp-col="0" data-key-feedback-own-cue @click="toggleAdvanced">
          {{ advancedOpen ? '收起' : '展开' }}
        </button>
      </div>

      <div v-if="advancedOpen" class="advanced-content">
        <div class="inner gyro-advanced-calibration"><div class="modifier-title">校准</div><div class="calib-row integrated-calib-row">
          <div class="calib-static">
            <span class="row-label">静态校准</span>
            <button type="button" class="calib-btn" :disabled="!gyroRequested || !loaded || calibrating || calibrationStarting || controlsLocked" data-gp-row="16" data-gp-col="0" data-key-feedback-own-cue @click="startCalibration">
              {{ calibrating ? '校准中' : '开始校准' }}
            </button>
          </div>
          <div class="calib-auto">
            <Toggle :model-value="autoCalibrate" label="自动校准" :disabled="controlsLocked" :gp-row="16" :gp-col="1" :commit="(value, accepted) => commitPresetSwitch('autoCalibrate', value, accepted)" />
            <span v-if="calibResult && calibUiStatus === 'already-calibrated'" class="calib-result">
              可信度 {{ (calibResult.confidence * 100).toFixed(0) }}%
            </span>
            <span v-else-if="calibError" class="calib-error">{{ calibError }}</span>
          </div>
        </div></div>

        <div class="inner">
          <button type="button" class="calib-btn" :disabled="!gyroRequested || !loaded || sourceProbeRunning || controlsLocked || calibrating || calibrationStarting" data-gp-row="17" data-gp-col="0" data-key-feedback-own-cue @click="detectMotionSources">
            {{ sourceProbeRunning ? '检测中' : '检测体感来源' }}
          </button>
          <p v-if="sourceProbeMessage" class="calib-result" role="status" aria-live="polite">{{ sourceProbeMessage }}</p>
        </div>
        <template v-if="preset !== 'steam'">
        <div class="inner">
          <Slider :model-value="motionSensitivityX" label="灵敏度" :min="0.5" :max="2" :step="0.1" :value-text="motionSensitivityX.toFixed(1)" :disabled="controlsLocked" :gp-row="18" :gp-col="0" @update:model-value="onSensitivityLevel" />
        </div>
        <div class="inner">
          <Slider v-bind="rangeBindings.gyroMultiplier" :model-value="gyroRangeValue('gyroMultiplier')" label="速度" :min="0.1" :max="3" :step="0.1" :value-text="gyroRangeValue('gyroMultiplier').toFixed(1)" :disabled="controlsLocked" :gp-row="19" :gp-col="0" />
        </div>
        <div class="inner">
          <Slider v-bind="rangeBindings.accelerometerMultiplier" :model-value="gyroRangeValue('accelerometerMultiplier')" label="加速度倍率" :min="0.1" :max="3" :step="0.1" :value-text="gyroRangeValue('accelerometerMultiplier').toFixed(1)" :disabled="controlsLocked" :gp-row="20" :gp-col="0" />
        </div>
        <div class="inner">
          <Slider v-bind="rangeBindings.motionSensitivityX" :model-value="gyroRangeValue('motionSensitivityX')" label="水平" :min="0.1" :max="3" :step="0.1" :value-text="gyroRangeValue('motionSensitivityX').toFixed(1)" :disabled="controlsLocked" :gp-row="21" :gp-col="0" />
        </div>
        <div class="inner">
          <Slider v-bind="rangeBindings.motionSensitivityY" :model-value="gyroRangeValue('motionSensitivityY')" label="垂直" :min="0.1" :max="3" :step="0.1" :value-text="gyroRangeValue('motionSensitivityY').toFixed(1)" :disabled="controlsLocked" :gp-row="22" :gp-col="0" />
        </div>
        <div class="inner">
          <div class="field-grid" :class="{ 'three-col': motionInput === 'local-space' }">
            <label v-if="motionInput === 'local-space'" class="field">
              <span>转向轴</span>
              <Dropdown :model-value="steeringAxis" :options="steeringAxisOptions" :disabled="controlsLocked" :gp-row="23" :gp-col="0" :commit="(value, accepted) => commitGyroDropdown('steeringAxis', value, accepted)" />
            </label>
            <div class="field">
              <span>水平反转</span>
              <Toggle :model-value="invertHorizontal" aria-label="水平反转" compact :disabled="controlsLocked" :gp-row="23" :gp-col="motionInput === 'local-space' ? 1 : 0" :commit="(value, accepted) => commitPresetSwitch('invertHorizontal', value, accepted)" />
            </div>
            <div class="field">
              <span>垂直反转</span>
              <Toggle :model-value="invertVertical" aria-label="垂直反转" compact :disabled="controlsLocked" :gp-row="23" :gp-col="motionInput === 'local-space' ? 2 : 1" :commit="(value, accepted) => commitPresetSwitch('invertVertical', value, accepted)" />
            </div>
          </div>
        </div>
        <div class="modifier-title">陀螺输出修饰</div>
        <div class="inner">
          <Slider v-bind="rangeBindings.innerDeadzone" :model-value="gyroRangeValue('innerDeadzone')" label="内死区" unit="%" :min="0" :max="25" :step="0.5" :disabled="controlsLocked" :gp-row="24" :gp-col="0" />
        </div>
        <div class="inner">
          <Slider v-bind="rangeBindings.outerDeadzone" :model-value="gyroRangeValue('outerDeadzone')" label="外死区" unit="%" :min="0" :max="25" :step="5" :disabled="controlsLocked" :gp-row="25" :gp-col="0" />
        </div>
        <div class="inner">
          <Slider v-bind="rangeBindings.antiDeadzone" :model-value="gyroRangeValue('antiDeadzone')" label="反死区" unit="%" :min="0" :max="40" :step="5" :disabled="controlsLocked" :gp-row="26" :gp-col="0" />
        </div>
        <div class="inner row-inner">
          <span class="row-label">输出形状</span>
          <Dropdown :model-value="outputShape" :options="outputShapeOptions" width="104px" :disabled="controlsLocked" :gp-row="27" :gp-col="0" :commit="(value, accepted) => commitGyroDropdown('outputShape', value, accepted)" />
        </div>
        </template>
        <button type="button" class="reset-preset-btn" :disabled="controlsLocked" data-gp-row="28" data-gp-col="0" data-key-feedback-own-cue @click="resetGyroDefaults">重置此预设</button>
      </div>
    </section>

  </div>

  </Teleport>
  <GyroSimulationWindow v-if="simulationOpen" :motion="simulationMotion" :connected="gyroRequested && gyroConnected" :enabled="gyroPowerState === 'on'" :admitted="virtualControllerReady && preset !== 'steam' && simulationAdmitted" :feedback-origin="simulationFeedbackOrigin" @settings-host="element=>simulationSettings=element" @close="closeSimulation" />
  <GameProfileRemoveDialog v-if="removal" :game-name="removal.gameName" :auto-memory="removal.exclude" :busy="removalBusy" :error="removalError" @cancel="cancelProfileRemoval" @confirm="confirmProfileRemoval" />
  </IntegratedPage>
</template>

<style scoped>
.game-override-notice{margin:0 0 12px;color:var(--accent);font-size:12px;font-weight:700}

.page { padding-bottom: 20px; }
/* Nine mono cells also fit signed six-digit rates and finite scientific notation.
   Reserving them up front keeps axis labels and the decimal point stationary. */
.gyro-xyz-axis { display: inline-flex; align-items: baseline; gap: 0.5ch; }
.gyro-xyz-axis b {
  display: inline-block;
  flex: 0 0 9ch;
  width: 9ch;
  font-family: Consolas, 'Liberation Mono', monospace;
  font-weight: 550;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  white-space: pre;
  text-align: right;
}
/* 2026-09-30 用户裁决：Steam 预设说明小字（位于「输入模式」上方，跟随卡片 10px 节奏）。
   2026-10-04 用户裁决：改为居中显示并放大字体。 */
.steam-preset-hint { margin: 0 0 10px; color: var(--text-dim); font-size: 13px; line-height: 1.5; text-align: center; }
.calib-btn { min-height: var(--btn-min-h); padding: 0 12px; border: 1px solid #2a3342; border-radius: var(--radius-ctrl); background: var(--bg-input); color: var(--text); cursor: pointer; font-weight: 700; }
.calib-btn:disabled { opacity: .5; cursor: default; }
.calib-result { color: #8b96a8; font-size: 12px; line-height: 1.5; }
.calib-result small { display: block; color: #9fd0a9; }
.calib-error { color: #ff8080; font-size: 12px; }
.inner {
  padding: 8px 10px;
  margin-top: 8px;
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-input) 88%, transparent);
}
.inner:first-of-type { margin-top: 0; }
.preset-output {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.row-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.calib-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.calib-static {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
}
.calib-auto {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
  min-width: 0;
}
.calib-auto :deep(.toggle-row) {
  padding: 0;
}
.deck-steam-status {
  display:flex; align-items:center; justify-content:space-between; gap:8px;
  min-height:38px; padding:0 12px; font-size:12px; border-radius:var(--radius-ctrl);
  background:var(--bg-input); color:var(--text-dim);
}
.deck-steam-status.on { color:var(--accent); }
.field-stack { display: grid; gap: 10px; }
.field { display: grid; gap: 6px; min-width: 0; }
.field > span {
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}
.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.field-grid.one-col { grid-template-columns: minmax(0, 1fr); }
.field-grid.three-col { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.live-status { padding: 2px 2px 0; }
.advanced-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.advanced-head .card-title { margin-bottom: 0; }
.expand {
  min-height: 28px;
  padding: 5px 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  border-radius: var(--radius-ctrl);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.expand:focus-visible { box-shadow: var(--focus-ring); }
.advanced-content { margin-top: 10px; }
.modifier-title {
  margin: 14px 2px 4px;
  color: var(--text-dim);
  font-size: 11px;
  font-weight: 700;
}
.value {
  min-height: 32px;
  width: min(160px, 45vw);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-ctrl);
  background: color-mix(in srgb, var(--bg-panel) 80%, #000);
  color: var(--text);
  padding: 0 9px;
}
.hint { margin: 8px 0 0; font-size: 12px; color: var(--text-dim); }
/* 用户裁决（2026-09-29）：重置此预设——整行红色按钮，置于高级展开区底部。 */
.reset-preset-btn {
  display: block;
  width: 100%;
  margin-top: 14px;
  min-height: var(--btn-min-h);
  border: 1px solid color-mix(in srgb, var(--danger, #ef4444) 62%, transparent);
  border-radius: var(--radius-ctrl);
  background: color-mix(in srgb, var(--danger, #ef4444) 22%, var(--bg-input));
  color: #ffb4b4;
  font-weight: 700;
  cursor: pointer;
}
.reset-preset-btn:disabled { opacity: .5; cursor: default; }
.reset-preset-btn:focus-visible { box-shadow: var(--focus-ring); }

.gyro-simulation-open{border-color:var(--accent-border);color:var(--accent);background:var(--accent-surface)}
.gyro-integrated-page .gyro-simulation-open{flex:.85 1 0}

.gyro-profile-exit{min-height:34px;padding:5px 12px;border:1px solid color-mix(in srgb,var(--danger) 50%,transparent);border-radius:7px;background:color-mix(in srgb,var(--danger) 12%,var(--bg-input));color:var(--danger);font:inherit;font-size:13px;font-weight:650;white-space:nowrap;cursor:pointer}.gyro-profile-exit:disabled{opacity:.5}
.gyro-workflow-section{border-top:1px solid var(--console-line);padding-top:12px;margin-top:12px;min-width:0}.gyro-workflow-section h4{font-size:14px;line-height:1.4;margin:0 0 10px;font-weight:650;color:var(--text)}.gyro-trigger-fields{margin-bottom:12px}.gyro-steam-output{font-size:14px;margin:0;color:var(--accent)}.gyro-advanced-calibration .modifier-title{margin-top:0}.gyro-advanced-calibration .calib-row{margin-top:8px}
.gyro-gate{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:center;gap:14px}
.gyro-signal{display:flex;align-items:center;gap:10px;padding-right:14px;border-right:1px solid var(--console-line)}
.gyro-signal :deep(svg){width:20px;height:20px;color:var(--text-dim)}
.gyro-signal.powered :deep(svg){color:var(--accent)}
.gyro-signal :deep(.toggle-text){text-align:center}
.gyro-signal :deep(.toggle-row){flex:1}
.gyro-signal :deep(.toggle-label){font-weight:600;white-space:nowrap;font-size:16px}
.gyro-signal.powered :deep(.toggle-desc){color:var(--accent)}
.gyro-signal :deep(.toggle-desc){white-space:nowrap;font-size:13px}
.steam-advisory{padding:8px 10px;background:#322b21;color:#ffd394;border-radius:7px;font-size:14px}
</style>

<style>
.gyro-integrated-page .integrated-calib-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;margin:0;padding:0;border:0;background:transparent}.gyro-integrated-page .integrated-calib-row .calib-static{display:flex;flex-direction:column;align-items:stretch;gap:6px}.gyro-integrated-page .integrated-calib-row .calib-auto{min-width:0}.gyro-integrated-page .integrated-calib-row .row-label{font-size:12px;color:var(--text-dim)}.gyro-integrated-page .integrated-calib-row .calib-btn{min-height:36px;font-size:13px}.gyro-integrated-page .integrated-calib-row .calib-auto .toggle-row{min-height:36px!important;padding:0!important;gap:5px}.gyro-integrated-page .integrated-calib-row .calib-auto .toggle-label{font-size:13px}.gyro-integrated-page .gyro-status-preview{margin-bottom:12px}

/* The heading status is read-only and does not add a gamepad navigation stop. */
.gyro-page-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0;padding:3px 1px 2px}
.gyro-page-heading h1{font-size:20px;line-height:1.3;margin:0;font-weight:650;flex:0 0 auto}
.gyro-heading-status{display:flex;align-items:center;flex:1 1 auto;min-width:0;flex-wrap:wrap;gap:2px 12px}
.gyro-virtual-status{max-width:100%;overflow:hidden;display:inline-flex;align-items:center;gap:6px;font-size:13px;line-height:1.4;color:var(--text-dim);white-space:nowrap}
.gyro-virtual-status i{width:6px;height:6px;border-radius:50%;flex:0 0 auto;background:currentColor}
.gyro-virtual-status.on{color:var(--accent)}.gyro-virtual-status.warning{color:#e5b66e}
.gyro-page-heading .gyro-simulation-open{display:flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:6px 12px;border:1px solid var(--accent-border);border-radius:8px;font:inherit;font-size:14px;color:var(--accent);background:var(--accent-surface);white-space:nowrap;cursor:pointer}
.gyro-page-heading .gyro-simulation-open:disabled{color:var(--text-dim);border-color:var(--console-line);background:var(--bg-input);cursor:default}
.gyro-overview-card>.field-stack{gap:12px}



.gyro-preset-field{gap:7px}.gyro-preset-field>span{font-size:12px;color:var(--text-dim)}
.gyro-preset-field :deep(.seg){display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.gyro-preset-field :deep(.seg-btn){min-width:0;min-height:36px;padding:6px 5px;white-space:nowrap}
.gyro-integrated-page .gyro-page-heading .gyro-simulation-open{flex:0 0 auto}
</style>
