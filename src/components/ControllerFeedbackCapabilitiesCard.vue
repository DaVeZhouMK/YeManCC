<script setup lang="ts">
// [AI:USER:FEEDBACK] 震动测试/灯光调整→请求对应实体效果；能力与当前设备/消费者绑定，先查 capabilities/ 总库。
// 保存强度、手动测试、触摸反馈与真实游戏反馈分别判断；不支持或未确认时如实呈现，不能由一项成功推断其他项。
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef } from 'vue';
import PadFeedbackDiagram from './PadFeedbackDiagram.vue';
import Dropdown from '@/components/Dropdown.vue';
import Slider from '@/components/Slider.vue';
import Toggle from '@/components/Toggle.vue';
import { gamepadFeedback, type LedFeedbackCapabilities } from '@/bridge/api';
import { invoke } from '@/bridge/ipc';
import { captureKeyFeedbackAction } from '@/bridge/keyFeedback';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { loadScopedSettings, saveControllerLightingTuning, saveSettingsSection } from '@/bridge/settingsRepository';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { EDIT_REPEAT_BASE_MS } from '@/gamepad/sliderRepeat';

interface LightingSettings {
  ownership: 'ymcc' | 'oem';
  enabled: boolean;
  off: boolean;
  mode: string;
  presetId: string;
  color: string;
  color2: string;
  speed: number;
  brightness: number;
}
interface FeedbackSettings {
  vibrationStrength: number;
  lighting: LightingSettings;
}

const DEFAULT_FEEDBACK: FeedbackSettings = {
  vibrationStrength: 70,
  lighting: { ownership: 'ymcc', enabled: false, off: false, mode: 'solid', presetId: '', color: '#2ea6ff', color2: '#9d7cff', speed: 55, brightness: 65 },
};

const settings = ref<FeedbackSettings>(structuredClone(DEFAULT_FEEDBACK));
const caps = ref<LedFeedbackCapabilities>({
  ledAvailable: false,
  brightnessAvailable: false,
  ledEffects: [],
  vibrationAvailable: false,
  physicalPrimarySlot: -1,
});
let feedbackActive = false;
let feedbackEpoch = 0;
const feedbackLoaded = ref(false);
type CapabilityPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
let capabilityPermit: CapabilityPermit | null = null;
let stopCapabilityPower: (() => void) | undefined;
const currentFeedbackSession = (epoch: number) => feedbackActive && epoch === feedbackEpoch;
const capsError = ref('');
const status = ref('');
const feedbackSaveIssue = ref<'' | 'failed' | 'unconfirmed'>('');
const feedbackSaveMessage = computed(() => feedbackSaveIssue.value === 'failed'
  ? '设置保存失败，重启后是否保留尚未确认。'
  : feedbackSaveIssue.value === 'unconfirmed' ? '上次设置保存结果尚未确认，重新调整后会再次保存。' : '');
let feedbackSaveRequest = 0;
let feedbackSavePending = false;
const ayaFeedback = computed(() => caps.value.machineFamily === 'ayanero');
const ayaLightingLoading = computed(() => ayaFeedback.value && !feedbackLoaded.value);
const feedbackLoadFailed = ref(false);
const oemLightingSelected = computed(() => ayaFeedback.value && settings.value.lighting.ownership === 'oem');
const ownershipBusy = ref(false);
const ownershipOptions = computed(() => [
  { value: 'ymcc', label: 'YMCC 灯效' },
  { value: 'oem', label: '原厂显示', disabled: caps.value.oemRestoreAvailable !== true },
]);
const vibrationTestBusy = ref(false);
const vibrationTestMessage = ref('');
const vibrationTestFailed = ref(false);
let retireVibrationTest: (() => void) | undefined;
function lightingFailure(reason?: string, note?: string): string {
  // The helper note may include an OS path or device name. Classify locally;
  // never display it verbatim or repeat a possibly submitted write.
  if (reason === 'light-setter-result-not-ok' && typeof note === 'string') {
    if (/^Access to the path 'COM[0-9]+' is denied\.$/i.test(note))
      return '灯光串口访问被拒绝。请检查是否有其他灯控程序占用，再手动重试。';
    if (note.startsWith('OneX lighting serial port not found') || note === 'onex-serial-port-unavailable')
      return '未找到可用的灯光串口，请检查设备连接和驱动。';
    if (note === 'onex-write-queue-failed' || note === 'onex-write-queue-timeout')
      return '灯光写入未确认，请检查实际灯效并导出日志。';
  }
  switch (reason?.trim()) {
    case 'owner-lease-busy':
    case 'owner-quiesce-not-live':
    case 'owner-initialization-not-complete':
      return '手柄灯光接口正忙或尚未就绪，请稍后手动重试。';
    case 'light-setter-result-not-ok':
      return '灯光组件未完成设置，请导出本次日志。';
    case 'aura-device-unavailable':
    case 'aura-reopen-failed':
      return 'ROG Aura 灯光接口未连接或无法打开，请等待内置手柄连接后重试。';
    case 'aura-interface-mismatch':
      return 'ROG Aura 接口信息已变化，已停止写入。请重新启动 YMCC。';
    case 'aura-probe-failed':
      return 'ROG Aura 灯光接口未响应，请稍后重试。';
    case 'aura-short-write':
      return 'ROG Aura 灯效数据未完整发送，请重试。';
    case 'aura-output-failed':
      return 'ROG Aura 灯效写入失败，请重试。';
    case 'aura-brightness-failed':
      return 'ROG Aura 亮度写入失败，请重试。';
    case 'power-transition':
      return '电源状态已变化，请稍后重试。';
    default:
      return reason?.trim() || '设备未返回失败原因，请导出本次日志。';
  }
}

function vibrationFailure(reason?: string): string {
  if (reason === 'neptune-source-pending') return '等待 Steam Deck 内置手柄的实时输入，请稍后再试。';
  if (reason === 'no-xinput-physical-source' || reason === 'source-pending') return '实体手柄震动源未就绪，请待手柄恢复后再试。';
  if (reason === 'source-changed') return '实体手柄来源已变化，本次测试未完成。';
  if (reason === 'power-transition' || reason === 'cancelled') return '电源或输入状态已变化，本次测试已停止。';
  if (reason === 'write-failed' || reason === 'open-failed') return '实体手柄震动请求失败，请导出本次日志。';
  if (reason === 'pulse-stop-unavailable' || reason === 'stop-unavailable') return '震动停止通路未就绪，本次测试未完成。';
  if (reason === 'manual-pulse-active' || reason === 'queue-full' || reason === 'throttled') return '震动通路正忙，请稍后手动重试。';
  return '震动请求未被确认，请导出本次日志。';
}
async function triggerVibration(event: MouseEvent): Promise<void> {
  if (!feedbackActive || !vibrationAvailable.value || vibrationTestBusy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  const reportPowerChange = () => {
    vibrationTestFailed.value = true;
    vibrationTestMessage.value = vibrationFailure('power-transition');
  };
  if (!permit) { reportPowerChange(); return; }
  const confirmSound = captureKeyFeedbackAction(event);
  const epoch = feedbackEpoch;
  const controller = new AbortController();
  let stopPower: (() => void) | undefined;
  const finish = () => {
    if (retireVibrationTest !== finish) return;
    retireVibrationTest = undefined;
    stopPower?.();
    controller.abort();
    vibrationTestBusy.value = false;
  };
  retireVibrationTest = finish;
  const strength = settings.value.vibrationStrength;
  const current = () => currentFeedbackSession(epoch) && retireVibrationTest === finish;
  const confirmPower = async () => {
    if (!current()) return false;
    const confirmed = await confirmSharedPowerPublication({
      wire: permit.wire,
      current: () => current() && permit.current(),
    }, controller.signal);
    if (!current()) return false;
    if (!confirmed || !permit.current()) { reportPowerChange(); return false; }
    return true;
  };
  vibrationTestBusy.value = true;
  vibrationTestFailed.value = false;
  vibrationTestMessage.value = '正在等待实体震动请求回执…';
  try {
    stopPower = onSharedPowerLifecycle(() => {
      if (current() && !permit.current()) {
        reportPowerChange();
        finish();
      }
    }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
    if (!current()) { stopPower(); return; }
    const first = await gamepadFeedback.vibrate(strength, permit.wire, controller.signal);
    if (!await confirmPower() || !current()) return;
    if (first?.ok !== true) {
      vibrationTestFailed.value = true;
      vibrationTestMessage.value = vibrationFailure(first?.reason);
      return;
    }
    await new Promise<void>(resolve => {
      const done = () => {
        window.clearTimeout(timer);
        controller.signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = window.setTimeout(done, 125);
      controller.signal.addEventListener('abort', done, { once: true });
    });
    if (!await confirmPower() || !current()) return;
    if (!vibrationAvailable.value) {
      vibrationTestFailed.value = true;
      vibrationTestMessage.value = '实体手柄状态已变化，本次测试未完成。';
      return;
    }
    const second = await gamepadFeedback.vibrate(strength, permit.wire, controller.signal);
    if (!await confirmPower() || !current()) return;
    vibrationTestFailed.value = second?.ok !== true;
    vibrationTestMessage.value = second?.ok !== true
      ? '后段请求未完成：' + vibrationFailure(second?.reason)
      : strength === 0 ? '强度为 0，仅提交零强度请求，无法据此判断震感。' : '请求已受理，实际震感仍需手动确认。';
    if (second?.ok === true) confirmSound?.();
  } catch {
    if (!current()) return;
    if (!permit.current()) { reportPowerChange(); return; }
    vibrationTestFailed.value = true;
    vibrationTestMessage.value = '未取得震动回执，实际结果未确认；本次不会自动重试。';
  } finally {
    finish();
  }
}
// 能力探测进行中（首帧 capabilites 未返回）：灯光块显示"加载中"，控件禁用。
const capsLoading = ref(true);
const capsAdmitted = ref(false);
const ledAvailable = computed(() => capsAdmitted.value && caps.value.ledAvailable);
const vibrationAvailable = computed(() => capsAdmitted.value && caps.value.vibrationAvailable);
const vibrationStateText = computed(() => {
  if (capsLoading.value) return '加载中';
  if (!vibrationAvailable.value) return '暂不可用';
  if (vibrationTestBusy.value) return '测试中';
  if (vibrationTestFailed.value) return '未完成';
  return vibrationTestMessage.value ? '请求已受理' : '可请求';
});
// 卡片与两个 bubble 始终可见；HC DevicePage 能力门（IsDynamicLightingSupported）
// 决定灯光控件是否可用，而非整卡隐藏。加载中显示"加载中"。
// 常规副色能力位与效果的分区颜色分别判断。总库授予 ambilight 时，
// ROG/MSI 实际 writer 都消费左右两色；不能因缺少常规副色位藏掉右侧设置。
const splitColorEffect = computed(() => settings.value.lighting.mode === 'ambilight' && caps.value.ledEffects.includes('ambilight'));
const supportsSecondColor = computed(() => caps.value.supportsSecondColor === true || splitColorEffect.value);
const ledReasonText = computed(() => {
  if (caps.value.ledReason === 'machine-unsupported') return '当前机型未提供灯光控制。';
  if (caps.value.ledReason === 'backend-not-implemented') return '当前机型的灯光暂未适配。';
  if (caps.value.ledReason === 'rog-hid-not-matched') return '未在本机发现 0B05 Aura 设备（PID 1ABE/1B4C）。';
  if (caps.value.ledReason === 'rog-hid-control-not-open') return '已发现 Aura 设备，但控制句柄未打开。';
  return caps.value.ledReason && caps.value.ledReason !== 'ok' ? `内部原因：${caps.value.ledReason}` : '';
});
const vibrationReasonText = computed(() => {
  if (caps.value.vibrationReason === 'neptune-source-pending') return '正在等待 Steam Deck 内置手柄的实时输入。';
  if (caps.value.vibrationReason === 'no-xinput-slots') return '等待手柄连接。';
  return caps.value.vibrationReason && caps.value.vibrationReason !== 'ok' ? `内部原因：${caps.value.vibrationReason}` : '';
});

const effectLabels: Record<string, string> = {
  solid: '常亮',
  breathing: '呼吸',
  rainbow: '彩虹',
  wheel: 'Wheel',
  ambilight: '氛围（分区配色）',
  gradient: '渐变',
  preset: '预设',
};
const presetOptions = computed(() => (caps.value.ledPresets ?? []).map((preset) => ({ value: preset.id, label: preset.label })));
const effectOptions = computed(() =>
  caps.value.ledEffects
    .filter((effect) => effectLabels[effect] && (effect !== 'preset' || presetOptions.value.length > 0))
    .map((effect) => ({ value: effect, label: effect === 'breathing' && caps.value.secondaryBreathingOnly ? '副灯呼吸' : effectLabels[effect]! })));
const speedRelevant = computed(() => caps.value.lightingFixedSpeed !== true && !['solid', 'ambilight', 'preset'].includes(settings.value.lighting.mode));
const presetSecondColor = computed(() => settings.value.lighting.mode === 'preset' && caps.value.presetSupportsSecondColor === true);
// 颜色预设：HC 用开放式 ColorPicker（任意色），YMCC 以常用色下拉近似。
// 主/副颜色由 native 能力与当前效果共同判定；氛围分区可分别设置左右颜色。
const lightColors = [
  { name: '青蓝', value: '#2ea6ff' },
  { name: '天蓝', value: '#1c7ed6' },
  { name: '紫罗兰', value: '#9d7cff' },
  { name: '品红', value: '#e64980' },
  { name: '薄荷', value: '#6fe4bd' },
  { name: '翠绿', value: '#2f9e44' },
  { name: '暖白', value: '#f4d89d' },
  { name: '琥珀', value: '#fab005' },
  { name: '珊瑚', value: '#ff7a59' },
  { name: '纯白', value: '#ffffff' },
];
const colorOptions = computed(() => lightColors.map((c) => ({ value: c.value, label: c.name })));

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}
function validColor(value: unknown): string {
  const s = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : '#2ea6ff';
}
// 能力门收敛：持久化的效果可能来自另一台机器/旧版本（如 ROG 的 rainbow 带到只支持
// solid/ambilight 的 MSI Claw）。native 后端（msiClawApplyLed）对列表外模式返回
// invalid-mode，表现为「灯光无法开启」；此处把模式收敛到本机 ledEffects 内，
// 保证下拉框、设置与 native 三者一致。空列表（后端未实现族，fail-closed）不动。
function clampLedModeToCaps(): void {
  const supported = effectOptions.value.map((option) => option.value);
  if (supported.length === 0 || supported.includes(settings.value.lighting.mode)) return;
  const fallback = supported[0];
  if (fallback) settings.value.lighting.mode = fallback;
}
function clampPresetToCaps(): void {
  if (presetOptions.value.length && !presetOptions.value.some((option) => option.value === settings.value.lighting.presetId))
    settings.value.lighting.presetId = presetOptions.value[0]!.value;
}

function readLighting(lighting?: Partial<LightingSettings>): LightingSettings {
  return {
    ownership: lighting?.ownership === 'oem' ? 'oem' : 'ymcc',
    enabled: lighting?.enabled === true,
    off: lighting?.off === true,
    mode: typeof lighting?.mode === 'string' && effectLabels[lighting.mode] ? lighting.mode : DEFAULT_FEEDBACK.lighting.mode,
    presetId: typeof lighting?.presetId === 'string' ? lighting.presetId : '',
    color: validColor(lighting?.color ?? DEFAULT_FEEDBACK.lighting.color),
    color2: validColor(lighting?.color2 ?? DEFAULT_FEEDBACK.lighting.color2),
    speed: clampInt(lighting?.speed, DEFAULT_FEEDBACK.lighting.speed, 0, 100),
    brightness: clampInt(lighting?.brightness, DEFAULT_FEEDBACK.lighting.brightness, 0, 100),
  };
}

async function loadFeedback(permit: CapabilityPermit, current: () => boolean): Promise<void> {
  feedbackLoadFailed.value = false;
  try {
    const check = () => {
      if (!current()) throw Error('CONTROLLER_FEEDBACK_POWER_SUPERSEDED');
    };
    const all = await loadScopedSettings({ ...permit.wire, check });
    if (!current()) return;
    const raw = all.gamepad?.feedback as Partial<FeedbackSettings> | undefined;
    settings.value = {
      vibrationStrength: clampInt(raw?.vibrationStrength, DEFAULT_FEEDBACK.vibrationStrength, 0, 100),
      lighting: readLighting(raw?.lighting),
    };
  } catch {
    if (!current()) return;
    if (ayaFeedback.value) {
      feedbackLoadFailed.value = true;
      return;
    }
    settings.value = structuredClone(DEFAULT_FEEDBACK);
  }
  feedbackLoaded.value = true;
  clampLedModeToCaps();
  clampPresetToCaps();
}

async function refreshCapabilities(epoch: number, initialApply: LightingPermit | null): Promise<void> {
  if (!currentFeedbackSession(epoch) || capabilityPermit?.current()) return;
  cancelDeckRecheck();
  const permit = capabilityPermit = captureSharedPowerPublicationPermit();
  capsAdmitted.value = false;
  capsLoading.value = true;
  if (!permit) return;
  const current = () => currentFeedbackSession(epoch) && capabilityPermit === permit && permit.current();
  try {
    const result = await gamepadFeedback.capabilities(permit);
    if (!current()) return;
    caps.value = result;
  } catch {
    if (current()) capsLoading.value = false;
    return;
  }
  const initialize = !feedbackLoaded.value;
  if (initialize) await loadFeedback(permit, current);
  if (!current()) return;
  capsLoading.value = false;
  capsAdmitted.value = true;
  if (deckInputPending()) {
    deckRecheckTimer = window.setTimeout(() => {
      if (current()) void recheckDeckInput();
    }, 450);
  }
  clampLedModeToCaps();
  clampPresetToCaps();
  if (initialize && oemLightingSelected.value && caps.value.oemRestoreAvailable !== true)
    status.value = '本机暂无经确认的原厂灯光归还通路，未应用缓存灯效。';
  if (initialize && initialApply?.current() && ledAvailable.value && settings.value.lighting.enabled && !oemLightingSelected.value)
    void applyLed(initialApply);
}

// A transient gap in the 50 ms Raw Input cache must not lock this card
// until the next power transition. One read per activation, then user action.
let deckRecheckTimer: number | undefined;
const deckChecking = ref(false);
function deckInputPending(): boolean {
  return capsAdmitted.value && caps.value.vibrationBackend === 'neptune-hid' &&
    !caps.value.vibrationAvailable && caps.value.vibrationReason === 'neptune-source-pending';
}
function cancelDeckRecheck(): void {
  if (deckRecheckTimer !== undefined) window.clearTimeout(deckRecheckTimer);
  deckRecheckTimer = undefined;
  deckChecking.value = false;
}
async function recheckDeckInput(): Promise<void> {
  const epoch = feedbackEpoch;
  const permit = capabilityPermit;
  if (!permit || !permit.current() || !feedbackActive || !isUiVisible() ||
      !deckInputPending() || deckChecking.value) return;
  cancelDeckRecheck();
  deckChecking.value = true;
  try {
    const result = await gamepadFeedback.capabilities(permit);
    if (!currentFeedbackSession(epoch) || capabilityPermit !== permit || !permit.current() ||
        !isUiVisible() || !deckInputPending() || result.vibrationBackend !== 'neptune-hid' ||
        result.vibrationAvailable !== true) return;
    caps.value = { ...caps.value, vibrationAvailable: true, vibrationReason: result.vibrationReason };
  } catch {
    // Keep the explicit retry available. Never replay a vibration or LED write.
  } finally {
    if (currentFeedbackSession(epoch) && capabilityPermit === permit) deckChecking.value = false;
  }
}

async function saveFeedback(patch: { lighting?: Partial<LightingSettings>; vibrationStrength?: number }, permit?: LightingPermit): Promise<boolean | undefined> {
  if (!feedbackActive || ayaLightingLoading.value) return false;
  const epoch = feedbackEpoch, request = ++feedbackSaveRequest;
  const current = () => currentFeedbackSession(epoch);
  feedbackSavePending = true;
  try {
    let saved = false;
    try {
      await saveSettingsSection('gamepad', { feedback: patch }, undefined, undefined, permit?.check, permit?.wire);
      saved = true;
    } catch {
      // Ordinary lighting can still apply a failed save when the original permit is current.
    }
    // An unconfirmed publication cannot authorize any follow-up, including best-effort apply.
    if (permit && !await confirmLightingPublication(permit, current)) return undefined;
    if (current() && request === feedbackSaveRequest) feedbackSaveIssue.value = saved ? '' : 'failed';
    return saved;
  } finally {
    if (request === feedbackSaveRequest) feedbackSavePending = false;
  }
}

let applyTimer: number | undefined;
function captureLightingPermit() {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return null;
  return { ...permit, check: () => { if (!permit.current()) throw Error('灯光操作的电源许可已失效'); } };
}
type LightingPermit = NonNullable<ReturnType<typeof captureLightingPermit>>;
async function confirmLightingPublication(permit: LightingPermit, ownerCurrent: () => boolean): Promise<boolean> {
  const current = () => ownerCurrent() && permit.current();
  try {
    return await confirmSharedPowerPublication({ wire: permit.wire, current }) && current();
  } catch {
    return false;
  }
}
function scheduleLedApply(permit: LightingPermit): void {
  if (!feedbackActive || !ledAvailable.value || ownershipBusy.value || oemLightingSelected.value) return;
  if (applyTimer !== undefined) window.clearTimeout(applyTimer);
  const epoch = feedbackEpoch;
  applyTimer = window.setTimeout(() => {
    applyTimer = undefined;
    if (currentFeedbackSession(epoch) && permit.current()) void applyLed(permit);
  }, 250);
}

async function copyDiagnostics(): Promise<void> {
  const blob = {
    capabilities: caps.value,
    queryError: capsError.value || null,
    settings: settings.value,
    at: new Date().toISOString(),
  };
  try {
    await invoke('clipboard.writeText', { text: JSON.stringify(blob, null, 2) });
    status.value = '诊断 JSON 已复制到剪贴板，直接粘贴即可。';
  } catch (error) {
    status.value = `复制失败：${(error as Error).message}`;
  }
}
let ledApplyRequest = 0;
// Coalesce edits behind the current IPC. A stale waiter must never replay its settings.
let ledApplyInFlight: Promise<void> | undefined;
async function applyLed(permit: LightingPermit): Promise<boolean> {
  if (!feedbackActive || ayaLightingLoading.value || !ledAvailable.value || !permit.current()) return false;
  const epoch = feedbackEpoch;
  const request = ++ledApplyRequest;
  const current = () => request === ledApplyRequest && currentFeedbackSession(epoch) && permit.current();
  const light = settings.value.lighting;
  const oem = oemLightingSelected.value;
  if (oem && caps.value.oemRestoreAvailable !== true) {
    status.value = '本机暂无经确认的原厂灯光归还通路，已保留原厂选择；未应用缓存灯效。';
    return true;
  }
  // HC 语义分层（对比 DevicePage / DynamicLightingManager）：
  //  - enabled（启用控制 / UseDynamicLightingToggle）：YMCC 是否接管灯光（关=整灯熄灭）
  //  - off（灯光亮度关闭开关 / LEDBrightness=0）：接管中把亮度归零，效果仍保持
  const args: Parameters<typeof gamepadFeedback.setLed>[0] = oem ? { ownership: 'oem' } : {
    enabled: light.enabled && !light.off,
    mode: light.mode,
    presetId: light.mode === 'preset' ? light.presetId : undefined,
    color: light.color,
    color2: light.color2,
    speed: light.speed,
    brightness: light.enabled ? (light.off ? 0 : light.brightness) : 0,
  };
  if (ledApplyInFlight) await ledApplyInFlight;
  if (!current() || !ledAvailable.value) return false;
  let release!: () => void;
  ledApplyInFlight = new Promise<void>(resolve => { release = resolve; });
  try {
    const send = async () => {
      if (!await confirmLightingPublication(permit, current) || !current() || !ledAvailable.value) return;
      return gamepadFeedback.setLed(args, permit.wire);
    };
    let result = await send();
    // Another window or a previous mount may still own the OneX HID helper.
    // Retry only explicit pre-write refusals. Timeouts and uncertain writes stay terminal.
    for (const delay of [150, 350, 750, 1250]) {
      if (!result || result.ok || result.reason !== 'owner-lease-busy' || !current()) break;
      await new Promise<void>(resolve => window.setTimeout(resolve, delay));
      if (!current()) return false;
      result = await send();
    }
    if (!result) return false;
    if (!await confirmLightingPublication(permit, current) || !current()) return false;
    status.value = oem
      ? result.ok && result.ownershipRequestCompleted === true
        ? '归还请求已完成，原厂灯光和充电显示仍需手动确认。'
        : `原厂灯光归还未完成：${result.reason ?? '回执未确认'}`
      : !result.ok
      ? `灯光应用失败：${lightingFailure(result.reason, result.note)}`
      : result.physicalEffectVerified === true
        ? '掌机灯光已应用并取得实体确认。'
        : '灯光请求已完成，实体效果仍需手动确认。';
  } catch (error) {
    if (!await confirmLightingPublication(permit, current) || !current()) return false;
    status.value = `灯光应用失败：${(error as Error).message}`;
  } finally {
    ledApplyInFlight = undefined;
    release();
  }
  return true;
}

async function onOwnership(value: string | number, accepted: () => void): Promise<void> {
  if (!ayaFeedback.value || (value !== 'ymcc' && value !== 'oem')) return;
  if (value === 'oem' && caps.value.oemRestoreAvailable !== true) return;
  await commitLighting('ownership', value, accepted);
}
async function commitLighting<K extends keyof LightingSettings>(field: K, value: LightingSettings[K], accepted: () => void) {
  if (!feedbackActive || !feedbackLoaded.value || !ledAvailable.value || capsLoading.value || ownershipBusy.value) return;
  const permit = captureLightingPermit();
  if (!permit) return;
  const light = settings.value.lighting;
  if (light[field] === value || (field !== 'ownership' && (oemLightingSelected.value || (field !== 'enabled' && !light.enabled)))) return;
  cancelLightingDraft();
  const epoch = feedbackEpoch;
  const direct = field === 'ownership' || (field === 'enabled' && ayaFeedback.value);
  const bestEffort = field === 'enabled' && !direct;
  if (direct) {
    if (applyTimer !== undefined) { window.clearTimeout(applyTimer); applyTimer = undefined; }
    ++ledApplyRequest;
  }
  ownershipBusy.value = true;
  let saved = false;
  try {
    const patch: Partial<LightingSettings> = { [field]: value };
    // Native wake consumes the saved preset ID directly, not the UI fallback.
    if (field === 'mode' && value === 'preset') patch.presetId = light.presetId;
    const receipt = await saveFeedback({ lighting: patch }, permit);
    if (receipt === undefined) return;
    saved = receipt;
    if (!currentFeedbackSession(epoch) || !permit.current()) return;
    if (saved || bestEffort) settings.value.lighting[field] = value;
    if (direct) {
      if (saved) {
        if (!await applyLed(permit)) return;
      }
      else status.value = field === 'ownership' ? '灯光来源保存失败，未发送本次切换请求，请手动重试。' : '灯光开关未保存，未发送本次灯光请求。';
    }
  } finally { ownershipBusy.value = false; }
  if (!currentFeedbackSession(epoch) || !permit.current()) return;
  if (saved) accepted();
  if (!direct && (saved || bestEffort)) scheduleLedApply(permit);
}
function chooseLighting(field: 'presetId' | 'mode' | 'color' | 'color2', value: string | number, accepted: () => void) {
  const options = field === 'mode' ? effectOptions.value : field === 'presetId' ? presetOptions.value : colorOptions.value;
  if (typeof value !== 'string' || !options.some(option => option.value === value)) return;
  if (field === 'presetId' && settings.value.lighting.mode !== 'preset') return;
  if (field === 'color' && settings.value.lighting.mode === 'preset') return;
  if (field === 'color2' && !(presetSecondColor.value || (supportsSecondColor.value && settings.value.lighting.mode !== 'preset'))) return;
  return commitLighting(field, value, accepted);
}
type LightingRange = 'brightness' | 'speed';
type LightingDraft = { field: LightingRange; baseline: { value: number; mode: string }; input: HTMLInputElement; epoch: number; permit: LightingPermit; retired: boolean };
const lightingDraft = shallowRef<LightingDraft>();
const lightingPreview = ref(0);
let stopLightingVisibility: (() => void) | undefined;
let stopLightingPower: (() => void) | undefined;
function lightingRangeAvailable(field: LightingRange): boolean {
  return feedbackLoaded.value && ledAvailable.value && !capsLoading.value && !oemLightingSelected.value && settings.value.lighting.enabled &&
    (field === 'brightness' ? caps.value.brightnessAvailable && !settings.value.lighting.off : speedRelevant.value);
}
function lightingValue(field: LightingRange): number {
  return lightingDraft.value?.field === field ? lightingPreview.value : settings.value.lighting[field];
}
function retireLightingDraft(): LightingDraft | undefined {
  const draft = lightingDraft.value;
  lightingDraft.value = undefined;
  return draft;
}
function stopLightingObservers(): void {
  stopLightingVisibility?.(); stopLightingVisibility = undefined;
  stopLightingPower?.(); stopLightingPower = undefined;
}
function cancelLightingDraft(): void {
  const draft = retireLightingDraft();
  if (!draft) return;
  draft.retired = true;
  stopLightingObservers();
  const panel = draft?.input.closest('.slider');
  if (draft && panel) window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { detail: { panel, input: draft.input } }));
}
function beginLightingDraft(field: LightingRange, event: Event): void {
  const input = event.target;
  const permit = captureLightingPermit();
  if (lightingDraft.value || !feedbackActive || !isUiVisible() || !permit || ownershipBusy.value ||
      !lightingRangeAvailable(field) || !(input instanceof HTMLInputElement)) return;
  const baseline = { value: settings.value.lighting[field], mode: settings.value.lighting.mode };
  lightingPreview.value = baseline.value;
  const draft = { field, baseline, input, epoch: feedbackEpoch, permit, retired: false };
  lightingDraft.value = draft;
  const withdraw = () => {
    draft.retired = true;
    if (lightingDraft.value === draft) cancelLightingDraft();
    else stopLightingObservers();
  };
  stopLightingVisibility = onUiVisibilityChange((state, source) => {
    if (source !== 'initial' && !state.visible) withdraw();
  });
  stopLightingPower = onSharedPowerLifecycle(() => {
    if (!permit.current()) withdraw();
  }, { observeNotificationSequence: true, observeSuspendSerial: true });
}
function previewLighting(field: LightingRange, value: number): void {
  if (lightingDraft.value?.field === field) lightingPreview.value = value;
}
async function commitLightingDraft(field: LightingRange, value: number): Promise<void> {
  const draft = lightingDraft.value;
  if (!draft || draft.field !== field) return;
  retireLightingDraft();
  const current = () => !draft.retired && currentFeedbackSession(draft.epoch) && isUiVisible() && draft.permit.current();
  if (value === draft.baseline.value || ownershipBusy.value || !lightingRangeAvailable(field) || !current()) {
    stopLightingObservers();
    return;
  }
  ownershipBusy.value = true;
  const request = ++feedbackSaveRequest;
  feedbackSavePending = true;
  feedbackSaveIssue.value = '';
  let apply = false;
  try {
    const receipt = await saveControllerLightingTuning(field, value, draft.baseline, current, draft.permit.wire);
    if (!receipt || !await confirmLightingPublication(draft.permit, current) || !current()) return;
    settings.value.lighting = readLighting(receipt.lighting);
    clampLedModeToCaps();
    clampPresetToCaps();
    if (!receipt.confirmed) {
      if (request === feedbackSaveRequest) feedbackSaveIssue.value = 'failed';
      return;
    }
    apply = current();
  } catch {
    if (current() && request === feedbackSaveRequest) feedbackSaveIssue.value = 'failed';
  } finally {
    if (request === feedbackSaveRequest) feedbackSavePending = false;
    ownershipBusy.value = false;
    stopLightingObservers();
  }
  if (apply && current()) {
    if (applyTimer !== undefined) { window.clearTimeout(applyTimer); applyTimer = undefined; }
    void applyLed(draft.permit);
  }
}

const strengthRow = ref<HTMLElement | null>(null);
let strengthEditStart: number | undefined;
function beginStrengthEdit(): void {
  strengthEditStart ??= settings.value.vibrationStrength;
}
function cancelStrengthEdit(): void {
  if (strengthEditStart !== undefined) settings.value.vibrationStrength = strengthEditStart;
  strengthEditStart = undefined;
}
function commitStrength(): void {
  strengthEditStart = undefined;
  void saveFeedback({ vibrationStrength: settings.value.vibrationStrength });
}
function onStrength(value: number): void {
  settings.value.vibrationStrength = value;
}
function activateFeedback(): void {
  // KeepAlive calls activated after the first mount as well. Keep one initial
  // capability/settings flow and revoke its continuation whenever we leave.
  if (feedbackActive) return;
  feedbackActive = true;
  const epoch = ++feedbackEpoch;
  const initialApply = captureLightingPermit();
  const refresh = () => { void refreshCapabilities(epoch, initialApply); };
  stopCapabilityPower = onSharedPowerLifecycle(refresh, {
    observeNotificationSequence: true, observePublicationRevision: true, observeSuspendSerial: true, onReadyRecheck: refresh,
  });
  refresh();
}
function deactivateFeedback(): void {
  cancelLightingDraft();
  stopLightingObservers();
  if (strengthRow.value) window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { detail: { panel: strengthRow.value, input: strengthRow.value.querySelector('input[type=range]') } }));
  cancelStrengthEdit();
  if (feedbackSavePending) feedbackSaveIssue.value = 'unconfirmed';
  feedbackSavePending = false;
  ++feedbackSaveRequest;
  feedbackActive = false;
  cancelDeckRecheck();
  retireVibrationTest?.();
  vibrationTestBusy.value = false;
  vibrationTestMessage.value = '';
  vibrationTestFailed.value = false;
  ++feedbackEpoch;
  ++ledApplyRequest;
  capabilityPermit = null;
  capsAdmitted.value = false;
  stopCapabilityPower?.();
  stopCapabilityPower = undefined;
  if (applyTimer !== undefined) {
    window.clearTimeout(applyTimer);
    applyTimer = undefined;
  }
}
onMounted(activateFeedback);
// Refresh on activation and admitted publication changes, without polling.
onActivated(activateFeedback);
onDeactivated(deactivateFeedback);
onBeforeUnmount(deactivateFeedback);

</script>

<template>
  <section class="card feedback-card">
    <PadFeedbackDiagram
      :lit="ledAvailable && feedbackLoaded && !oemLightingSelected && settings.lighting.enabled && !settings.lighting.off"
      :color="settings.lighting.color" :secondary="supportsSecondColor || presetSecondColor ? settings.lighting.color2 : settings.lighting.color"
      :brightness="caps.brightnessAvailable ? lightingValue('brightness') : 100"
      :strength="vibrationAvailable ? settings.vibrationStrength : 0" :testing="vibrationTestBusy" />
    <div class="feedback-grid">
      <div class="feedback-bubble rumble-bubble">
        <div class="feedback-title-row">
          <div>
            <strong>{{ caps.vibrationBackend === 'neptune-hid' ? 'Steam Deck 内置手柄震动' : '震动' }}</strong>
          </div>
          <span class="availability-chip" :class="vibrationAvailable && !vibrationTestFailed ? 'available' : 'unavailable'">
            {{ vibrationStateText }}
          </span>
        </div>
        <p v-if="!capsLoading && !vibrationAvailable && vibrationReasonText" class="unavailable-reason">{{ vibrationReasonText }}</p>
        <div ref="strengthRow" class="rumble-row" data-gp-slider-draft @gp:slider-edit-start="beginStrengthEdit" @gp:slider-edit-cancel="cancelStrengthEdit">
          <Slider
            :model-value="settings.vibrationStrength"
            :min="0"
            :max="100"
            :step="1"
            :repeat-interval-ms="EDIT_REPEAT_BASE_MS"
            label="震动强度"
            unit="%"
            :value-text="`${settings.vibrationStrength}%`"
            :disabled="!vibrationAvailable || ayaLightingLoading"
            @update:model-value="onStrength"
            @commit="commitStrength"
          />
          <button v-if="deckInputPending()" type="button" class="vibrate-button" data-key-feedback-own-cue data-key-feedback-own-vibration :disabled="deckChecking" @click="recheckDeckInput">
            {{ deckChecking ? '检查中…' : '刷新状态' }}
          </button>
          <button v-else type="button" class="vibrate-button" data-key-feedback-own-cue data-key-feedback-own-vibration :disabled="!vibrationAvailable || vibrationTestBusy" @click="triggerVibration">
            {{ vibrationTestBusy ? '测试中…' : '立即震动' }}
          </button>
        </div>
        <p v-if="vibrationTestMessage" class="vibration-test-receipt" :class="{ failed: vibrationTestFailed }" role="status" aria-live="polite">{{ vibrationTestMessage }}</p>
      </div>

      <div
        class="feedback-bubble light-bubble"
        :class="{ dimmed: !capsLoading && !ledAvailable }"
        :inert="!ledAvailable"
      >
        <div class="feedback-title-row">
          <div>
            <strong>手柄灯光</strong>
          </div>
          <span class="availability-chip" :class="ledAvailable ? 'available' : 'unavailable'">
            {{ capsLoading ? '加载中' : (ledAvailable ? '可用' : '暂不可用') }}
          </span>
        </div>
        <p v-if="!capsLoading && !ledAvailable && ledReasonText" class="unavailable-hint">{{ ledReasonText }}</p>
        <p v-if="ayaFeedback && feedbackLoadFailed" class="unavailable-reason" role="status">未能读取已保存的灯光设置。</p>
        <div v-if="ayaFeedback" class="setting-field ownership-field">
          <span class="field-label">灯光来源</span>
          <Dropdown :model-value="settings.lighting.ownership" :options="ownershipOptions"
            aria-label="灯光来源" :disabled="capsLoading || ayaLightingLoading || ownershipBusy || !ledAvailable"
            color="accent" :commit="onOwnership" />
        </div>
        <p v-if="oemLightingSelected" class="unavailable-hint">
          {{ caps.sharedChargeIndicatorDeclared ? '本机手册声明摇杆灯兼作充电显示。' : '本机充电灯是否共用灯位尚未确认。' }}
          原厂显示由固件或官方前端决定，归还请求不代表显示已恢复。
        </p>
        <template v-if="!oemLightingSelected">
        <div class="light-switch">
          <!-- 启用控制 = HC UseDynamicLightingToggle（LEDSettingsEnabled）：YMCC
               是否实际接管灯光能力。可交互；关 = 整灯熄灭。读取中标签显示"加载中"。 -->
          <Toggle
            :model-value="settings.lighting.enabled"
            :label="capsLoading || (ayaLightingLoading && !feedbackLoadFailed) ? '加载中' : '启用控制'"
            :disabled="capsLoading || !feedbackLoaded || !ledAvailable || ownershipBusy"
            :commit="(value, accepted) => commitLighting('enabled', value, accepted)"
          />
        </div>
        <!-- 灯光亮度 = HC LEDBrightness 归零：接管中把亮度降为 0（灯灭），效果保持。
             B1-ext（2026-09-11）正向化：开关模型取反（开 = 亮度 > 0），
             label 改「灯光亮度」，onOff 内写 !value。 -->
        <div class="light-switch">
          <Toggle
            :model-value="!settings.lighting.off"
            label="灯光亮度"
            :disabled="capsLoading || !ledAvailable || ownershipBusy || !settings.lighting.enabled"
            :commit="(value, accepted) => commitLighting('off', !value, accepted)"
          />
        </div>
        <template v-if="!capsLoading && !ayaLightingLoading && ledAvailable">
          <div class="setting-field effect-field" :class="{ muted: !settings.lighting.enabled }">
            <span class="field-label">灯光效果</span>
            <Dropdown
              :model-value="settings.lighting.mode"
              :options="effectOptions"
              aria-label="灯光效果"
              :disabled="ownershipBusy || !settings.lighting.enabled"
              color="accent"
              :commit="(value, accepted) => chooseLighting('mode', value, accepted)"
            />
          </div>
          <div v-if="settings.lighting.mode === 'preset'" class="setting-field preset-field" :class="{ muted: !settings.lighting.enabled }">
            <span class="field-label">灯光预设</span>
            <Dropdown :model-value="settings.lighting.presetId" :options="presetOptions" aria-label="灯光预设" :disabled="ownershipBusy || !settings.lighting.enabled" color="accent" :commit="(value, accepted) => chooseLighting('presetId', value, accepted)" />
          </div>
          <p v-if="caps.presetDeclared && caps.presetImplemented === false" class="unavailable-hint">此机型的灯光预设暂不可用。</p>
          <div v-if="settings.lighting.mode !== 'preset'" class="setting-field color-field" :class="{ muted: !settings.lighting.enabled }">
            <span class="field-label">{{ splitColorEffect ? '左侧颜色' : '主颜色' }}</span>
            <Dropdown
              :model-value="settings.lighting.color"
              :options="colorOptions"
              :disabled="ownershipBusy || !settings.lighting.enabled"
              color="accent"
              :aria-label="splitColorEffect ? '左侧颜色' : '主颜色'"
              :commit="(value, accepted) => chooseLighting('color', value, accepted)"
            />
          </div>
          <div v-if="(supportsSecondColor && settings.lighting.mode !== 'preset') || presetSecondColor" class="setting-field color-field" :class="{ muted: !settings.lighting.enabled }">
            <span class="field-label">{{ splitColorEffect ? '右侧颜色' : presetSecondColor ? '标志与功能键颜色' : '副颜色' }}</span>
            <Dropdown
              :model-value="settings.lighting.color2"
              :options="colorOptions"
              :disabled="ownershipBusy || !settings.lighting.enabled"
              color="accent"
              :aria-label="splitColorEffect ? '右侧颜色' : presetSecondColor ? '标志与功能键颜色' : '副颜色'"
              :commit="(value, accepted) => chooseLighting('color2', value, accepted)"
            />
          </div>
          <p v-if="splitColorEffect" class="unavailable-hint lighting-effect-hint">左右分区独立配色。</p>
          <p v-if="caps.lightingFixedSpeed" class="unavailable-hint">本机灯效速度由固件固定。</p>
          <div class="light-slider-grid" data-gp-slider-draft @gp:slider-edit-cancel="cancelLightingDraft">
            <Slider
              v-if="caps.brightnessAvailable"
              :model-value="lightingValue('brightness')"
              :min="0"
              :max="100"
              :step="1"
              label="亮度"
              unit="%"
              :value-text="`${lightingValue('brightness')}%`"
              :disabled="ownershipBusy || !lightingRangeAvailable('brightness')"
              require-edit-start
              @gp:slider-edit-start="beginLightingDraft('brightness', $event)"
              @update:model-value="previewLighting('brightness', $event)"
              @commit="commitLightingDraft('brightness', $event)"
            />
            <Slider
              :model-value="lightingValue('speed')"
              :min="0"
              :max="100"
              :step="1"
              label="速度"
              unit="%"
              :value-text="`${lightingValue('speed')}%`"
              :disabled="ownershipBusy || !lightingRangeAvailable('speed')"
              require-edit-start
              @gp:slider-edit-start="beginLightingDraft('speed', $event)"
              @update:model-value="previewLighting('speed', $event)"
              @commit="commitLightingDraft('speed', $event)"
            />
          </div>
        </template>
        </template>
      </div>
    </div>
    <p v-if="feedbackSaveMessage" class="feedback-save-receipt" role="status" aria-live="polite">{{ feedbackSaveMessage }}</p>
    <p v-if="status" class="feedback-status" role="status" aria-live="polite">{{ status }}</p>
  </section>
</template>

<style scoped>
.card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.card-head-actions{flex:0 0 auto;display:inline-flex;align-items:center;gap:8px}.copy-button{min-height:24px;padding:0 8px;border:1px solid rgba(255,255,255,.12);border-radius:999px;background:color-mix(in srgb,var(--bg-input) 86%,transparent);color:var(--text-dim);font-size:10px;font-weight:700;cursor:pointer}.copy-button:hover{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 45%,transparent)}.card-title{margin:0}.card-subtitle{margin:4px 0 0;color:var(--text-dim);font-size:11px;line-height:1.45}.state-chip,.availability-chip{display:inline-flex;align-items:center;justify-content:center;border-radius:999px;font-weight:700}.state-chip{flex:0 0 auto;min-height:24px;padding:0 8px;border:1px solid rgba(255,255,255,.12);background:color-mix(in srgb,var(--bg-input) 86%,transparent);color:#f4c76b;font-size:10px}.state-chip.on{border-color:color-mix(in srgb,var(--accent) 58%,transparent);background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent)}.feedback-grid{display:grid;grid-template-columns:1fr;gap:8px;margin-top:12px}.feedback-bubble{border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent);min-width:0;padding:10px}.feedback-bubble.dimmed{opacity:.45;pointer-events:none}.feedback-title-row{display:flex;align-items:flex-start;justify-content:space-between;gap:7px}.feedback-title-row strong{font-size:12px}.feedback-title-row p{margin:3px 0 0;color:var(--text-dim);font-size:10px;line-height:1.4}.availability-chip{flex:0 0 auto;min-height:19px;padding:0 6px;border:1px solid rgba(255,255,255,.1);color:var(--text-dim);font-size:9px}.availability-chip.available{border-color:color-mix(in srgb,var(--accent) 58%,transparent);color:var(--accent)}.availability-chip.unavailable{border-color:color-mix(in srgb,#f4c76b 45%,transparent);color:#f4c76b}.unavailable-reason{margin:8px 0 0;padding:6px 8px;border:1px solid rgba(244,199,107,.3);border-radius:calc(var(--radius-ctrl) - 2px);background:color-mix(in srgb,#f4c76b 8%,transparent);color:#f4c76b;font-size:10px;line-height:1.4}.unavailable-hint{margin:8px 0 0;color:var(--text-dim);font-size:10px;line-height:1.4}.sidebar-rc{border-radius:var(--radius-ctrl)}.rumble-row{display:flex;align-items:flex-end;gap:10px;margin-top:11px}.rumble-row :deep(.slider){flex:1 1 0;min-width:0;margin-top:0}.rumble-row :deep(.slider-label),.light-bubble :deep(.slider-label){font-size:10px}.rumble-row :deep(.slider-val),.light-bubble :deep(.slider-val){font-size:11px}.vibrate-button{flex:0 0 auto;min-height:32px;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 14px;border:1px solid color-mix(in srgb,var(--accent) 55%,transparent);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--accent);font-size:11px;font-weight:700;cursor:pointer}.vibrate-button:disabled{opacity:.45;cursor:not-allowed}.vibrate-button:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 20%,transparent)}.light-switch{margin-top:9px}.light-switch :deep(.toggle-row){align-items:flex-start}.setting-field{margin-top:8px}.field-label{display:block;margin-bottom:5px;color:var(--text-dim);font-size:10px}.setting-field.muted{opacity:.55}.effect-field :deep(.seg){min-height:29px}.effect-field :deep(.seg-btn){min-height:25px;padding:4px 3px;font-size:10px}.light-slider-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:8px}.light-slider-grid :deep(.slider-head){margin-bottom:5px}.light-slider-grid :deep(.slider-track-wrap){height:17px}
.vibration-test-receipt{margin:8px 0 0;color:var(--text-dim);font-size:10px;line-height:1.5;overflow-wrap:anywhere}.vibration-test-receipt.failed{color:#f4c76b}
.feedback-save-receipt{margin:8px 0 0;color:#f4c76b;font-size:10px;line-height:1.5;overflow-wrap:anywhere}
.feedback-card .feedback-grid{margin-top:8px;gap:10px}
.feedback-card .feedback-bubble{border-radius:10px;padding:10px 12px}
.feedback-card .feedback-title-row strong{font-size:15px}
.feedback-card .feedback-bubble.dimmed{opacity:1}
.feedback-card .feedback-bubble :deep(.slider-label),.feedback-card .feedback-bubble :deep(.slider-val),.feedback-card .field-label{font-size:13px}
.feedback-card .feedback-bubble .availability-chip{font-size:12px}
</style>
