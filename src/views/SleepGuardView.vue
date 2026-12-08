<script setup lang="ts">
// [AI:USER:SLEEP] 开启睡眠相关选项→为之后真实发生的睡眠/唤醒启用对应行为；保存电源键/超时设置不等于立即睡眠。
// 游戏恢复只针对本轮暂停的原游戏；用户取消或关闭后不能被旧恢复重新接管，未恢复须留具体原因。
// 插电/电池分别设置；系统睡眠、仅关屏与日志推断不能混写，实际执行继续查 native/main.cpp 与 sleep_recovery_*。
import IntegratedPage from '@/components/IntegratedPage.vue';
import SettingsSections from '@/components/SettingsSections.vue';
import { ref, reactive, computed, inject, watch, nextTick, onMounted, onBeforeUnmount, onDeactivated, type Ref } from 'vue';
import { captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import Toggle from '@/components/Toggle.vue';
import Slider from '@/components/Slider.vue';
import SegButton from '@/components/SegButton.vue';
import Dropdown from '@/components/Dropdown.vue';
import InlineIcon from '@/components/InlineIcon.vue';
import { focusGamepadElement, getGamepadPopupPlacement } from '@/gamepad/focus';
import { isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { wakePassword } from '@/bridge/api';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import {
  sleepGuardGet,
  sleepGuardSetConfig,
  getPowerBtnIdx,
  setPowerBtnIdx,
  PW,
  getActiveScheme,
  reactivateCurrentScheme,
  readHibernateState,
  setHibernate,
  readHibernateSize,
  setHibernateSize,
  readTotalMemoryGB,
  readSleepTimeouts,
  setSleepTimeout,
  getSleepPowerPlanOptimizationEnabled,
  setSleepPowerPlanOptimizationEnabled,
  getStaticWakeAutoScanEnabled,
  setStaticWakeAutoScanEnabled,
  getStaticWakeStatus,
  captureStaticWakeAdmission,
  captureSleepPowerWrite,
  type SleepPowerWrite,
  scanStaticWakeSources,
  restoreStaticWakeSources,
  type StaticWakeStatus,
  type StaticWakeAdmission,
  type SleepGuardStatus,
  type SleepTimeoutSettings,
  type PowerBtnIdx,
} from '@/bridge/yeman';

const sleepSections=[{id:'protection',title:'睡眠保护',description:'',icon:'sleep'},{id:'power',title:'按键与休眠',description:'',icon:'power'},{id:'timeouts',title:'空闲超时',description:'',icon:'monitor'}];
let staticWakeFeedbackEpoch = 0;
const powerButtonOptions=[{value:0,label:'睡眠'},{value:1,label:'休眠'},{value:2,label:'不操作'},{value:3,label:'关闭屏幕'}];
const timeoutRows=[{key:'screen',label:'关闭屏幕',icon:'monitor'},{key:'sleep',label:'进入睡眠',icon:'sleep'},{key:'hibernate',label:'进入休眠',icon:'power'}] as const;
const timeoutValue=(key:string,side:'ac'|'dc')=>sleepTimeouts[`${side}${key[0].toUpperCase()}${key.slice(1)}` as keyof SleepTimeoutSettings] ?? -1;
type SleepGuardOption = 'pauseGameOnSleep' | 'retryOnEntryFailure' | 'retryOnSleepTimeout' | 'retryOnNonUserWake';
const cfg = reactive<Pick<SleepGuardStatus, SleepGuardOption>>({
  pauseGameOnSleep: true,
  retryOnEntryFailure: true,
  retryOnSleepTimeout: true,
  retryOnNonUserWake: false,
});
const sleepGuardReady = ref(false);
let sleepGuardReadRevision = 0;
let sleepGuardWriting = false;

// 电源按钮：0=睡眠, 1=休眠, 2=不操作, 3=关闭屏幕
const acBtnIdx = ref<PowerBtnIdx | null>(null);
const dcBtnIdx = ref<PowerBtnIdx | null>(null);
let powerButtonReadRevision = 0;
let powerButtonWriting = false;
const powerButtonReadbackPending = ref(true);
let powerButtonReadKey: string | undefined;
const acPowerButtonMenu = ref<{ closeMenu: () => void } | null>(null);
const dcPowerButtonMenu = ref<{ closeMenu: () => void } | null>(null);
let powerButtonReadbackInFlight = false;
const sleepPowerPlanOptimizationEnabled = ref<boolean | null>(null);
let sleepPlanRevision = 0;
const staticWakeAutoScanEnabled = ref<boolean | null>(null);
const staticWakePreferenceLoading = ref(true);
let staticWakePreferenceRevision = 0;
const staticWakeStatus = ref<StaticWakeStatus | null>(null);
const staticWakeLoading = ref(false);
const staticWakeAction = ref<'scan' | 'restore' | null>(null);
const staticWakeError = ref('');
const staticWakePendingRequest = ref<{ requestId: string; action: 'scan' | 'restore'; generation: number; sequence: number } | null>(null);
let staticWakeRevision = 0;
let staticWakeViewActive = true;
let staticWakeRefreshPending = false;
type StaticWakeReceiptRead = { requestId: string; powerKey?: string; controller: AbortController; followup?: { powerKey?: string } };
let staticWakeReceiptRead: StaticWakeReceiptRead | undefined;
let stopStaticWakeVisibility: (() => void) | undefined;
let stopStaticWakePower: (() => void) | undefined;

function staticWakeReadbackKey(power: SharedPowerLifecycleSnapshot | null): string | undefined {
  if (!power || power.scopeReadbackPending || !isSharedPowerLifecycleAdmitted(power)) return;
  return JSON.stringify([power.generation, power.suspendSerial, power.observedNotificationSequence, power.admissionRevision]);
}
function reconcileSleepPowerReceipts(power: SharedPowerLifecycleSnapshot): void {
  const powerKey = staticWakeReadbackKey(power);
  if (staticWakePendingRequest.value && powerKey) {
    void refreshStaticWakeStatus(powerKey);
  }
  void reconcileSleepTimeouts();
  observePowerButtonScope(powerKey);
  void reconcilePowerButtons();
  if (powerKey !== hibStatePowerKey) {
    hibStatePowerKey = powerKey;
    invalidateHibernateState();
  }
  void reconcileHibernateState();
  void reconcileHibernateSize();
  void reconcileSleepGuardConfig();
}
const staticWakeNeedsRestore = computed(() => {
  const s = staticWakeStatus.value;
  const preference = staticWakeAutoScanEnabled.value;
  if (preference === null) return false;
  if (s?.phase === 'restore-pending' || (s && !s.enabled && s.restorePending > 0)) return true;
  return preference === false && (!!s?.enabled || (s?.restorePending ?? 0) > 0 || staticWakeError.value !== '');
});
const staticWakeSummary = computed(() => {
  if (staticWakeAction.value) return staticWakeAction.value === 'scan' ? '正在扫描并屏蔽支持项…' : '正在恢复本功能修改项…';
  if (staticWakeError.value) return staticWakeError.value;
  if (staticWakeLoading.value) return '正在读取屏蔽状态…';
  const s = staticWakeStatus.value;
  if (!s) return '屏蔽状态未知';
  if (!s.enabled && s.phase === 'idle' && !s.restorePending && !s.failed && !s.lastError)
    return staticWakeAutoScanEnabled.value === null ? '自动扫描设置未知' :
      staticWakeAutoScanEnabled.value ? (s.lastScanEpoch > 0 ? '本功能修改项已恢复 · 自动扫描仍开启' : '已开启自动扫描 · 等待单次扫描') :
      s.lastScanEpoch > 0 ? '本功能修改项已恢复' : '自动扫描已关闭';
  const phase = s.phase === 'restore-pending' || s.restorePending > 0 ? '恢复待完成' :
    s.phase === 'partial' || s.failed > 0 || s.lastError ? '部分完成' : s.phase === 'applied' ? '已应用支持项' : '尚未应用';
  // Diagnostic source health belongs to retry repair; it does not decide static coverage.
  const warnings = [s.failed ? '失败 ' + s.failed : '', s.restorePending ? '待恢复 ' + s.restorePending : ''].filter(Boolean);
  return [phase, ...warnings, '设备 ' + s.devices, '软件 ' + s.software, '定时器 ' + s.timers,
    s.protectedDevices ? '保护 ' + s.protectedDevices : ''].filter(Boolean).join(' · ');
});
// Do not read/apply Windows indices until a user toggles it.
// Reuse the existing sleepGuard snapshot for the remembered UI choice only.
const wakePasswordOn = ref<boolean | null>(null);
let wakePasswordRevision = 0;
let wakePasswordWriting = false;

// Windows 11“屏幕、睡眠和休眠超时”卡片：数值统一使用分钟，0=从不。
const timeoutExpanded = ref(false);
const timeoutLoading = ref(true);
let timeoutReadRevision = 0;
let timeoutWriting = false;
const timeoutReadbackPending = ref(false);
let timeoutReadbackInFlight = false;
const sleepTimeouts = reactive<SleepTimeoutSettings>({
  acScreen: null,
  dcScreen: null,
  acSleep: null,
  dcSleep: null,
  acHibernate: null,
  dcHibernate: null,
});
const timeoutOptions = [
  { value: 0, label: '从不' },
  { value: 1, label: '1 分钟' },
  { value: 2, label: '2 分钟' },
  { value: 3, label: '3 分钟' },
  { value: 5, label: '5 分钟' },
  { value: 10, label: '10 分钟' },
  { value: 15, label: '15 分钟' },
  { value: 20, label: '20 分钟' },
  { value: 25, label: '25 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 45, label: '45 分钟' },
  { value: 60, label: '1 小时' },
  { value: 120, label: '2 小时' },
  { value: 180, label: '3 小时' },
  { value: 240, label: '4 小时' },
  { value: 300, label: '5 小时' },
  { value: 480, label: '8 小时' },
  { value: 720, label: '12 小时' },
  { value: 1440, label: '24 小时' },
  { value: 2880, label: '48 小时' },
  { value: 5760, label: '96 小时' },
];

function focusTimeoutEntry(): void {
  nextTick(() => {
    const entry = document.querySelector<HTMLElement>('[data-gp-timeout-entry]');
    if (entry) focusGamepadElement(entry);
  });
}

function focusOpenedTimeoutBody(): void {
  nextTick(() => {
    const first = document.querySelector<HTMLElement>(
      '[data-gp-timeout-body] [data-gp-dropdown] .dd-trigger:not(:disabled), [data-gp-timeout-body] button:not(:disabled), [data-gp-timeout-body] select:not(:disabled), [data-gp-timeout-body] input:not(:disabled), [data-gp-timeout-body] [tabindex]:not([tabindex="-1"])',
    );
    if (first) focusGamepadElement(first);
  });
}

function disableLeavingTimeoutBody(el: Element): void {
  if (!(el instanceof HTMLElement)) return;
  // Transition 离场期间仍可能有一帧保留 DOM；先把整块内页从手柄/键盘
  // 候选中摘掉，避免关闭瞬间 A 或方向键穿透到旧下拉菜单。
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
}

function closeTimeoutMenu(): void {
  if (!timeoutExpanded.value) return;
  timeoutExpanded.value = false;
  focusTimeoutEntry();
}

function onTimeoutGamepadBack(event: Event): void {
  if (event.defaultPrevented || !timeoutExpanded.value) return;
  // 下拉选项菜单优先消费 B；只有下拉已关闭时，B 才收起这一层气泡。
  if (document.querySelector('[data-gp-timeout-body] [aria-expanded="true"][aria-haspopup="listbox"]')) return;
  event.preventDefault();
  closeTimeoutMenu();
}

function toggleTimeoutExpanded(event?: MouseEvent): void {
  if (timeoutExpanded.value) {
    closeTimeoutMenu();
    return;
  }
  timeoutExpanded.value = true;
  // 手柄 A / 键盘 Enter 触发的 click detail 为 0；鼠标点击保留原焦点，
  // 避免用户只是展开卡片时鼠标指针突然跳到第一个下拉。
  if (timeoutExpanded.value && event?.detail === 0) {
    focusOpenedTimeoutBody();
  }
}

// 系统休眠
const hibernateOn = ref<boolean | null>(null); // null=未检测（不强制设默认值）
const fullS4Available = ref<boolean | null>(null);
const sleepCapabilities = ref<{ modern: boolean | null; classic: boolean | null } | null>(null);
// Both native consumers need original S0 entry evidence. Saving an off
// preference remains allowed if current support is unavailable or unknown.
const canEnableS0Repairs = computed(() => !hibReadbackPending.value && sleepCapabilities.value?.modern === true);
const s0RepairCapabilityHint = computed(() => {
  if (hibReadbackPending.value) return '睡眠能力待确认，暂不能开启此项。';
  return sleepCapabilities.value?.modern === false
    ? '此设备未报告支持 S0；此项不适用于 S3 睡眠或 S4 休眠。'
    : '尚未确认 S0 现代待机支持，暂不能开启此项。';
});
// The timeout preference can be saved independently of capability. Native
// admits the retry only from the original Windows S0 power-button evidence.
const sleepTimeoutCapabilityHint = computed(() => {
  if (hibReadbackPending.value) return '睡眠能力待确认；此项仅适用于 S0 现代待机。';
  if (sleepCapabilities.value?.modern === true) return '适用于 S0 现代待机，不适用于 S3 睡眠或 S4 休眠。';
  if (sleepCapabilities.value?.modern === false) return '系统未报告支持 S0；不适用于 S3 睡眠或 S4 休眠。';
  return '尚未确认 S0 现代待机支持；没有对应的 Windows 入睡事件时不会重试。';
});
const sleepCapabilityLabel = computed(() => {
  if (hibLoading.value || hibReadbackPending.value) return '待确认';
  const caps = sleepCapabilities.value;
  if (!caps || (caps.modern === null && caps.classic === null)) return '未知';
  if (caps.modern === null) return `${caps.classic ? 'S3 传统睡眠' : '未报告支持 S3'}；S0 支持情况未知`;
  if (caps.classic === null) return `${caps.modern ? 'S0 现代待机' : '未报告支持 S0'}；S3 支持情况未知`;
  if (caps.modern && caps.classic) return 'S0 现代待机、S3 传统睡眠';
  if (caps.modern) return 'S0 现代待机';
  if (caps.classic) return 'S3 传统睡眠';
  return '未报告支持 S0 或 S3';
});
// File presence and the registry switch cannot replace a positive S4 capability receipt.
const canUseHibernate = computed(() => hibernateSupported.value === true &&
  hibernateOn.value === true && fullS4Available.value === true && !hibReadbackPending.value);
const clearOnlyHibernateTimeoutOptions = timeoutOptions.map(option => ({ ...option, disabled: option.value !== 0 }));
function hibernateTimeoutUnavailable(side: 'ac' | 'dc') {
  return !canUseHibernate.value && timeoutValue('hibernate', side) <= 0;
}
const hibernateSupported = ref<boolean | null>(null); // null=能力未知；未知时仍允许安全开启重试
const hibLoading = ref(true); // 独立加载；失败时结束 loading 并保留“未知但可安全开启”状态
const hibReadbackPending = ref(false);
let hibStateRevision = 0;
let hibStatePowerKey: string | undefined;
let hibStateWriting = false;
let hibReadbackInFlight = false;
const hibSize = ref<number | null>(null);
const hibSizeDraft = ref<number | null>(null);
const hibSizePending = ref<number | null>(null);
const hibSizeReadbackPending = ref(false);
let hibSizeReadbackInFlight = false;
const displayedHibSize = computed(() => hibSizeDraft.value ?? hibSizePending.value ?? hibSize.value);
const hibernateSizePanel = ref<HTMLElement | null>(null);
let hibSizeEdit: { submitted: SleepPowerWrite; powerKey: string } | undefined;
let hibSizeRevision = 0;
const memGB = ref<number | null>(null); // 物理内存总量（GB），用于预估休眠文件大小
const confirmOff = ref(false); // 关闭休眠二次确认（避免整行误触关闭休眠这种销毁性操作）
let hibernateConfirmPowerKey: string | undefined;
const hibernateControls = ref<HTMLElement | null>(null);
const hibernateConfirmPanel = ref<HTMLElement | null>(null);
const hibernateConfirmFeedback = createPopupKeyFeedback();
function retireHibernateConfirmation(): void {
  if (!confirmOff.value) return;
  hibernateConfirmPowerKey = undefined;
  hibernateConfirmFeedback.close(false);
  confirmOff.value = false;
}
onDeactivated(() => { retireHibernateConfirmation(); retireHibernateSizeDraft(); });
onDeactivated(() => { staticWakeFeedbackEpoch++; });
function onSleepSectionChange(id: string): void {
  if (id !== 'power') { retireHibernateConfirmation(); retireHibernateSizeDraft(); }
  if (id !== 'protection') staticWakeFeedbackEpoch++;
}
function onHibernateConfirmBack(event: Event): void {
  const panel = hibernateConfirmPanel.value;
  if (event.defaultPrevented || !ownsHibernateConfirm(panel)) return;
  event.preventDefault();
  dismissHibernateOff(panel, captureKeyFeedbackGamepadPower());
}
function ownsHibernateConfirm(panel: HTMLElement | null): panel is HTMLElement {
  return !!panel && confirmOff.value && panel === hibernateConfirmPanel.value &&
    panel.isConnected && topGamepadModal(document) === panel && isControlAvailable(panel);
}


const busy = ref(false);
const msg = ref('');
const activeSchemeGuid = ref('');
const isYemanScheme = computed(() => activeSchemeGuid.value === PW.YEMAN.toLowerCase());

let msgTimer: number | null = null;
watch(msg, (value) => {
  if (msgTimer !== null) window.clearTimeout(msgTimer);
  msgTimer = null;
  if (!value) return;
  msgTimer = window.setTimeout(() => {
    if (msg.value === value) msg.value = '';
    msgTimer = null;
  }, 10000);
});

onBeforeUnmount(() => {
  if (msgTimer !== null) window.clearTimeout(msgTimer);
  if (pwrActivateTimer !== null) window.clearTimeout(pwrActivateTimer);
  window.removeEventListener('ipc:gamepad-back', onTimeoutGamepadBack);
  window.removeEventListener('ipc:gamepad-back', onHibernateConfirmBack);
  window.removeEventListener('ipc:sleep.staticWake.updated', onStaticWakeUpdated);
  staticWakeViewActive = false;
  stopStaticWakeVisibility?.();
  stopStaticWakePower?.();
  staticWakeReceiptRead?.controller.abort();
  staticWakeReceiptRead = undefined;
  staticWakeRefreshPending = false;
  ++staticWakeRevision;
  ++sleepPlanRevision;
  ++staticWakePreferenceRevision;
  ++sleepGuardReadRevision;
});

onMounted(() => {
  window.addEventListener('ipc:gamepad-back', onTimeoutGamepadBack);
  window.addEventListener('ipc:gamepad-back', onHibernateConfirmBack);
  window.addEventListener('ipc:sleep.staticWake.updated', onStaticWakeUpdated);
  stopStaticWakePower = onSharedPowerLifecycle(reconcileSleepPowerReceipts, {
    observeSuspendSerial: true,
    observeNotificationSequence: true,
    onReadyRecheck: reconcileSleepPowerReceipts,
  });
  let previousVisibility: boolean | undefined;
  stopStaticWakeVisibility = onUiVisibilityChange(({ visible }) => {
    if (!visible && previousVisibility !== false) {
      staticWakeFeedbackEpoch++;
      retireHibernateSizeDraft();
    }
    if (visible && previousVisibility === false) void refreshStaticWakeStatus();
    previousVisibility = visible;
  });
});

async function refreshHibernateState(ownsRead = () => true) {
  const revision = ++hibStateRevision;
  const current = () => staticWakeViewActive && revision === hibStateRevision && ownsRead();
  hibLoading.value = true;
  try {
    const state = await readHibernateState();
    if (!current()) return null;
    hibernateSupported.value = state.supportedKnown ? state.supported : null;
    hibernateOn.value = state.enabledKnown ? state.enabled : null;
    fullS4Available.value = typeof state.fullS4Available === 'boolean' ? state.fullS4Available : null;
    sleepCapabilities.value = {
      modern: typeof state.modernStandbySupported === 'boolean' ? state.modernStandbySupported : null,
      classic: typeof state.traditionalS3Supported === 'boolean' ? state.traditionalS3Supported : null,
    };
  } catch {
    if (!current()) return null;
    hibernateSupported.value = null;
    hibernateOn.value = null;
    fullS4Available.value = null;
    sleepCapabilities.value = null;
  } finally {
    if (revision === hibStateRevision) hibLoading.value = false;
  }
  return hibernateOn.value;
}

function beginHibernateStateWrite() {
  ++hibStateRevision;
  hibStateWriting = true;
  hibLoading.value = false;
}

function finishHibernateStateWrite(ownsReceipt: () => boolean) {
  hibStateWriting = false;
  if (!staticWakeViewActive || ownsReceipt()) return;
  invalidateHibernateState();
  void reconcileHibernateState();
}

function invalidateHibernateState() {
  ++hibStateRevision;
  hibLoading.value = false;
  hibernateSupported.value = null;
  hibernateOn.value = null;
  fullS4Available.value = null;
  sleepCapabilities.value = null;
  hibReadbackPending.value = true;
}

async function reconcileHibernateState() {
  if (!staticWakeViewActive || !hibReadbackPending.value || hibStateWriting || hibReadbackInFlight) return;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (!key) return;
  const ownsRead = () => staticWakeViewActive && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  hibReadbackInFlight = true;
  try {
    await refreshHibernateState(ownsRead);
    if (ownsRead()) hibReadbackPending.value = false;
  } finally {
    hibReadbackInFlight = false;
    if (!ownsRead()) void reconcileHibernateState();
  }
}

async function refreshSleepTimeouts(ownsRead = () => true) {
  if (timeoutWriting) return;
  const revision = ++timeoutReadRevision;
  timeoutLoading.value = true;
  try {
    const observed = await readSleepTimeouts();
    if (revision === timeoutReadRevision && ownsRead()) Object.assign(sleepTimeouts, observed);
  } catch {
    if (revision !== timeoutReadRevision || !ownsRead()) return;
    Object.assign(sleepTimeouts, {
      acScreen: null,
      dcScreen: null,
      acSleep: null,
      dcSleep: null,
      acHibernate: null,
      dcHibernate: null,
    });
  } finally {
    if (revision === timeoutReadRevision) timeoutLoading.value = false;
  }
}

async function reconcileSleepTimeouts() {
  if (!staticWakeViewActive || !timeoutReadbackPending.value || timeoutReadbackInFlight || timeoutWriting) return;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (!key) return;
  const ownsRead = () => staticWakeViewActive && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  timeoutReadbackInFlight = true;
  try {
    await refreshSleepTimeouts(ownsRead);
    if (ownsRead()) timeoutReadbackPending.value = false;
  } finally {
    timeoutReadbackInFlight = false;
    // A newer Ready may have arrived before the obsolete read settled.
    if (!ownsRead()) void reconcileSleepTimeouts();
  }
}

async function onWakePassword(enabled: boolean, accepted: () => void) {
  if (!staticWakeViewActive || busy.value || wakePasswordOn.value === null || wakePasswordOn.value === enabled) return;
  const feedbackEpoch = staticWakeFeedbackEpoch;
  const previous = wakePasswordOn.value;
  const submitted = getSharedPowerLifecycle();
  const scope = sharedPowerWriteScope(submitted);
  const operationKey = sharedPowerOperationKey(submitted);
  const ownsReceipt = () => ownsSleepProtectionFeedback(feedbackEpoch) && !!operationKey &&
    sharedPowerOperationKey(getSharedPowerLifecycle()) === operationKey;
  ++wakePasswordRevision; // An older sleep-config refresh must not override ACK.
  wakePasswordWriting = true;
  busy.value = true;
  msg.value = '';
  try {
    const publication = submitted?.publicationRevision;
    if (!scope || publication === undefined) throw new Error('电源状态未确认或已变化，请在唤醒后重试');
    const [expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence] = scope;
    const state = await wakePassword.set(enabled, { powerAdmission: {
      expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence,
      powerPublicationRevision: publication,
    } });
    if (!ownsReceipt()) return;
    if (!state.ok || !state.known || state.ac !== Number(enabled) || state.dc !== Number(enabled)) {
      wakePasswordOn.value = state.known ? state.enabled : previous;
      msg.value = '唤醒密码设置失败：错误 ' + state.win32Error +
        (state.stage ? '，' + state.stage : '') +
        (state.win32Error === 5 ? '；Windows 拒绝写入电源方案' : '') +
        (state.rollbackOk === false ? '；恢复原值失败，请重试' : '');
      return;
    }
    wakePasswordOn.value = state.enabled;
    accepted();
    if (state.reactivationError) msg.value = '电源方案已保存，但未能重新应用（错误 ' + state.reactivationError + '）。';
    else if (state.preferenceSaved === false) msg.value = '电源计划已设置，但开关状态记忆保存失败；下次打开可能显示默认值。';
  } catch (e) {
    if (scope && !ownsReceipt()) return;
    wakePasswordOn.value = previous;
    msg.value = '唤醒密码设置失败：' + (e as Error).message;
  } finally {
    ++wakePasswordRevision; // Also invalidate snapshots taken during the write.
    wakePasswordWriting = false;
    busy.value = false;
  }
}

// Native owns the delayed scan; completion events only refresh its status.
function onStaticWakeUpdated(): void {
  void refreshStaticWakeStatus();
}

async function refreshStaticWakeStatus(powerKey?: string) {
  if (!staticWakeViewActive) return;
  // A late manual ACK can precede a newer completion; read once after it settles.
  if (staticWakeAction.value) { staticWakeRefreshPending = true; return; }
  const pending = staticWakePendingRequest.value;
  const readPower = getSharedPowerLifecycle();
  const readPowerKey = staticWakeReadbackKey(readPower);
  if (pending && staticWakeReceiptRead?.requestId === pending.requestId) {
    if (powerKey && powerKey === readPowerKey && powerKey !== staticWakeReceiptRead.powerKey) {
      staticWakeReceiptRead.controller.abort();
    } else {
      if (!staticWakeReceiptRead.followup || staticWakeReceiptRead.followup.powerKey !== undefined) {
        staticWakeReceiptRead.followup = { powerKey };
      }
      return;
    }
  }
  const receiptRead: StaticWakeReceiptRead | undefined = pending ? { requestId: pending.requestId, powerKey: readPowerKey, controller: new AbortController() } : undefined;
  if (receiptRead) staticWakeReceiptRead = receiptRead;
  const revision = ++staticWakeRevision;
  staticWakeLoading.value = true;
  try {
    const status = await getStaticWakeStatus(pending?.requestId, receiptRead?.controller.signal);
    if (!staticWakeViewActive || revision !== staticWakeRevision) return;
    staticWakeStatus.value = status;
    const operation = status.operation;
    // A registered operation must settle before the UI releases it. A missing
    // receipt can retire only after Native's original write scope has expired.
    if (pending && operation?.requestId === pending.requestId && operation.action === pending.action && operation.state === 'completed') {
      staticWakePendingRequest.value = null;
      staticWakeError.value = operation.ok ? '' : staticWakeFailure(pending.action, status);
    } else if (pending && operation?.requestId === pending.requestId && operation.state === 'unknown' &&
        readPowerKey && staticWakeReadbackKey(getSharedPowerLifecycle()) === readPowerKey &&
        readPower && readPower.generation >= pending.generation &&
        (readPower.observedNotificationSequence ?? -1) > pending.sequence) {
      staticWakePendingRequest.value = null;
      staticWakeError.value = '上次操作结果未确认，电源状态已变化';
    } else if (!pending && staticWakeError.value === '屏蔽状态读取失败') staticWakeError.value = '';
  } catch {
    if (staticWakeViewActive && revision === staticWakeRevision && !staticWakeError.value) staticWakeError.value = '屏蔽状态读取失败';
  } finally {
    if (staticWakeViewActive && revision === staticWakeRevision) staticWakeLoading.value = false;
    if (receiptRead && staticWakeReceiptRead === receiptRead) {
      staticWakeReceiptRead = undefined;
      const followup = receiptRead.followup;
      if (staticWakeViewActive && staticWakePendingRequest.value?.requestId === receiptRead.requestId && followup &&
          (followup.powerKey === undefined || staticWakeReadbackKey(getSharedPowerLifecycle()) === followup.powerKey)) {
        void refreshStaticWakeStatus(followup.powerKey);
      }
    }
  }
}

async function refreshStaticWakePreference() {
  const revision = ++staticWakePreferenceRevision;
  staticWakePreferenceLoading.value = true;
  try {
    const enabled = await getStaticWakeAutoScanEnabled();
    if (staticWakeViewActive && revision === staticWakePreferenceRevision) staticWakeAutoScanEnabled.value = enabled;
  } catch {
    if (staticWakeViewActive && revision === staticWakePreferenceRevision) staticWakeAutoScanEnabled.value = null;
  } finally {
    if (staticWakeViewActive && revision === staticWakePreferenceRevision) staticWakePreferenceLoading.value = false;
  }
}

async function refreshSleepPlanPreference() {
  const revision = ++sleepPlanRevision;
  try {
    const enabled = await getSleepPowerPlanOptimizationEnabled(true);
    if (staticWakeViewActive && revision === sleepPlanRevision) sleepPowerPlanOptimizationEnabled.value = enabled;
  } catch {
    if (staticWakeViewActive && revision === sleepPlanRevision) sleepPowerPlanOptimizationEnabled.value = null;
  }
}

let sleepGuardReadbackPending = false;
let sleepGuardReadbackInFlight = false;

async function refreshSleepGuardConfig(recoveringWrite = false, ownsRead = () => true) {
  if (!staticWakeViewActive || (sleepGuardWriting && !recoveringWrite)) return;
  const revision = ++sleepGuardReadRevision;
  const wakeRevision = wakePasswordRevision;
  try {
    const s = await sleepGuardGet();
    if (!staticWakeViewActive || revision !== sleepGuardReadRevision || !ownsRead()) return;
    cfg.pauseGameOnSleep = s.pauseGameOnSleep;
    cfg.retryOnEntryFailure = s.retryOnEntryFailure;
    cfg.retryOnSleepTimeout = s.retryOnSleepTimeout;
    cfg.retryOnNonUserWake = s.retryOnNonUserWake;
    sleepGuardReady.value = true;
    if (!recoveringWrite && wakeRevision === wakePasswordRevision && !wakePasswordWriting)
      wakePasswordOn.value = s.wakePasswordEnabled === true;
    return true;
  } catch {
    /* 检测不到保持现状，绝不假定关闭 */
  }
}

async function reconcileSleepGuardConfig() {
  if (!staticWakeViewActive || !sleepGuardReadbackPending || sleepGuardReadbackInFlight || sleepGuardWriting) return;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (!key) return;
  const ownsRead = () => staticWakeViewActive && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  sleepGuardReadbackInFlight = true;
  try {
    if (await refreshSleepGuardConfig(true, ownsRead)) sleepGuardReadbackPending = false;
  } finally {
    sleepGuardReadbackInFlight = false;
    if (!ownsRead()) void reconcileSleepGuardConfig();
  }
}

async function refresh() {
  // 与整页其他检测解耦：AC/DC、电源方案或内存 IPC 异常不能拖死系统休眠开关。
  const powerKey = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (!hibStateWriting && powerKey !== hibStatePowerKey) {
    hibStatePowerKey = powerKey;
    invalidateHibernateState();
  }
  if (!powerKey && !hibStateWriting) hibReadbackPending.value = true;
  const hibernateRefresh = hibStateWriting ? undefined : hibReadbackPending.value ? reconcileHibernateState() :
    refreshHibernateState(() => !!powerKey && staticWakeReadbackKey(getSharedPowerLifecycle()) === powerKey);
  void refreshStaticWakeStatus();
  void refreshStaticWakePreference();
  void refreshSleepPlanPreference();
  await (sleepGuardReadbackPending ? reconcileSleepGuardConfig() : refreshSleepGuardConfig());
  // 电源键和当前方案共用协调层回执，不能使用跨挂起的旧读取结果。
  observePowerButtonScope(staticWakeReadbackKey(getSharedPowerLifecycle()));
  if (!powerButtonWriting) powerButtonReadbackPending.value = true;
  const powerButtonsRefresh = reconcilePowerButtons();
  const sizeRevision = ++hibSizeRevision;
  const readSize = !hibSizeReadbackPending.value;
  const [hibSizeRes, memRes, timeoutRes] = await Promise.allSettled([
    readSize ? readHibernateSize() : Promise.resolve(null),
    readTotalMemoryGB(),
    timeoutReadbackPending.value ? reconcileSleepTimeouts() : refreshSleepTimeouts(),
  ]);
  if (readSize && sizeRevision === hibSizeRevision && hibSizePending.value === null && !hibSizeReadbackPending.value)
    hibSize.value = hibSizeRes.status === 'fulfilled' ? hibSizeRes.value : null;
  if (memRes.status === 'fulfilled') memGB.value = memRes.value;
  if (timeoutRes.status === 'rejected') timeoutLoading.value = false;
  await Promise.all([hibernateRefresh, powerButtonsRefresh]);
}

async function onSleepTimeout(field: 'screen' | 'sleep' | 'hibernate', ac: boolean, value: string | number, accepted?: () => void) {
  if (!staticWakeViewActive || busy.value || timeoutLoading.value || timeoutReadbackPending.value || !isYemanScheme.value) return;
  const key = `${ac ? 'ac' : 'dc'}${field[0].toUpperCase()}${field.slice(1)}` as keyof SleepTimeoutSettings;
  if (typeof value !== 'number' || !timeoutOptions.some(option => option.value === value) || sleepTimeouts[key] === value) return;
  if (field === 'hibernate' && !canUseHibernate.value && (value !== 0 || hibernateTimeoutUnavailable(ac ? 'ac' : 'dc'))) return;
  const feedbackEpoch = staticWakeFeedbackEpoch;
  const powerKey = staticWakeReadbackKey(getSharedPowerLifecycle());
  const ownsReceipt = () => !!powerKey && ownsSleepProtectionFeedback(feedbackEpoch) &&
    staticWakeReadbackKey(getSharedPowerLifecycle()) === powerKey;
  if (!ownsReceipt()) return;
  const deferReadback = () => {
    if (!staticWakeViewActive) return;
    sleepTimeouts[key] = null;
    timeoutReadbackPending.value = true;
  };
  timeoutWriting = true;
  busy.value = true;
  try {
    if (field === 'hibernate' && value !== 0) {
      const enabled = await refreshHibernateState(ownsReceipt);
      if (!ownsReceipt()) return;
      if (enabled !== true || !canUseHibernate.value) {
        msg.value = '完整 S4 休眠未确认，未修改休眠超时。';
        return;
      }
    }
    const receipt = await setSleepTimeout(field, ac, value);
    if (!ownsReceipt()) {
      deferReadback();
      return;
    }
    if (receipt?.saved !== true) throw new Error('未确认保存');
    sleepTimeouts[key] = value;
    msg.value = receipt.applied ? '' : '超时设置已保存，当前方案尚未应用。';
  } catch (e) {
    if (!ownsReceipt()) {
      deferReadback();
      return;
    }
    // A refresh can fail after the value was saved. Show the real stored
    // indexes instead of rolling the selector back to a value no longer true.
    timeoutWriting = false;
    await refreshSleepTimeouts(ownsReceipt);
    if (ownsReceipt()) msg.value = '屏幕、睡眠和休眠超时设置未完成：' + (e as Error).message;
    else deferReadback();
    return;
  } finally {
    timeoutWriting = false;
    busy.value = false;
    void reconcileSleepTimeouts();
  }
  accepted?.();
}

function ownsSleepProtectionFeedback(epoch: number) {
  return staticWakeViewActive && staticWakeFeedbackEpoch === epoch && isUiVisible();
}

async function setSleepGuardOption(option: SleepGuardOption, value: boolean, accepted: () => void) {
  if (!staticWakeViewActive || busy.value || !sleepGuardReady.value || cfg[option] === value) return;
  if (value && (option === 'retryOnEntryFailure' || option === 'retryOnNonUserWake') && !canEnableS0Repairs.value) return;
  const epoch = staticWakeFeedbackEpoch;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  const ownsPower = () => !!key && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  const deferReadback = () => {
    sleepGuardReady.value = false;
    sleepGuardReadbackPending = true;
  };
  ++sleepGuardReadRevision;
  sleepGuardWriting = true;
  busy.value = true;
  msg.value = '';
  try {
    await sleepGuardSetConfig({ mode: 'custom', [option]: value });
    if (!staticWakeViewActive) return;
    if (!ownsPower()) { deferReadback(); return; }
    cfg[option] = value;
    if (ownsSleepProtectionFeedback(epoch)) accepted();
  } catch {
    if (staticWakeViewActive) {
      if (!ownsPower()) { deferReadback(); return; }
      msg.value = '睡眠保护设置结果未确认';
      sleepGuardReady.value = false;
      await refreshSleepGuardConfig(true, ownsPower);
      if (!ownsPower()) deferReadback();
    }
  } finally {
    sleepGuardWriting = false;
    busy.value = false;
    void reconcileSleepGuardConfig();
  }
}

function staticWakeFailure(action: 'scan' | 'restore', status: StaticWakeStatus): string {
  if (status.lastError === 'power-admission-retired') return '电源状态已变化，请在唤醒后重试';
  return (action === 'scan' ? '屏蔽未完成' : '恢复未完成') +
    ' · 失败 ' + status.failed + ' · 待恢复 ' + status.restorePending +
    ' · 设备 ' + status.devices + ' · 软件 ' + status.software + ' · 定时器 ' + status.timers;
}

async function applyStaticWake(action: 'scan' | 'restore', admission: StaticWakeAdmission | null, onAccepted?: () => void) {
  if (!admission) {
    if (staticWakeViewActive) staticWakeError.value = '电源状态未确认，请在唤醒后重试';
    return;
  }
  const requestId = crypto.randomUUID();
  if (staticWakePendingRequest.value) return;
  staticWakePendingRequest.value = { requestId, action,
    generation: admission.expectedPowerGeneration, sequence: admission.expectedPowerNotificationSequence };
  if (staticWakeViewActive) {
    ++staticWakeRevision; // Invalidate reads started before this explicit action.
    staticWakeLoading.value = false;
    staticWakeAction.value = action;
    staticWakeError.value = '';
  }
  try {
    const result = await (action === 'scan' ? scanStaticWakeSources(requestId, admission) : restoreStaticWakeSources(requestId, admission));
    if (!staticWakeViewActive) return;
    // The exact direct receipt can retire the retry button. Later journal reads only reconcile state.
    if (result.ok) onAccepted?.();
    staticWakeStatus.value = result.status;
    staticWakePendingRequest.value = null;
    if (!result.ok) staticWakeError.value = staticWakeFailure(action, result.status);
  } catch {
    if (!staticWakeViewActive) return;
    // A local IPC timeout does not cancel native. Never retry/scan in the background.
    staticWakeError.value = action === 'scan' ? '扫描结果未确认，请查看普通日志' : '恢复结果未确认，请查看普通日志';
    staticWakeRefreshPending = true; // One read also catches completion delivered before the local timeout.
  } finally {
    if (staticWakeViewActive) {
      ++staticWakeRevision; // Retire reads started before this action's final receipt.
      staticWakeLoading.value = false;
      staticWakeAction.value = null;
      if (staticWakeRefreshPending) {
        staticWakeRefreshPending = false;
        void refreshStaticWakeStatus();
      }
    }
  }
}

async function onStaticWakeRestore(event: MouseEvent) {
  if (!staticWakeViewActive || busy.value || staticWakeLoading.value || staticWakePendingRequest.value || !staticWakeNeedsRestore.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const target = event.currentTarget as HTMLElement;
  const epoch = staticWakeFeedbackEpoch;
  busy.value = true;
  try {
    await applyStaticWake('restore', captureStaticWakeAdmission(), origin ? () => {
      if (epoch === staticWakeFeedbackEpoch && isUiVisible() && target.isConnected &&
          target.getClientRects().length && getComputedStyle(target).visibility === 'visible') {
        sendKeyFeedback('DefaultOk', target, origin);
      }
    } : undefined);
  }
  finally { if (staticWakeViewActive) busy.value = false; }
}

async function onStaticWakeAutoScan(v: boolean, accepted: () => void) {
  if (!staticWakeViewActive || busy.value || staticWakePreferenceLoading.value || staticWakePendingRequest.value ||
      staticWakeAutoScanEnabled.value === null || staticWakeAutoScanEnabled.value === v) return;
  const epoch = staticWakeFeedbackEpoch;
  const admission = v ? null : captureStaticWakeAdmission();
  ++staticWakePreferenceRevision;
  busy.value = true;
  try {
    await setStaticWakeAutoScanEnabled(v);
    ++staticWakePreferenceRevision; // Retire reads begun during the save before a long restore.
    if (staticWakeViewActive) {
      staticWakeAutoScanEnabled.value = v;
      if (ownsSleepProtectionFeedback(epoch)) accepted();
      staticWakeError.value = '';
      msg.value = '';
    }
    // Native cancels the old delay on OFF and schedules one 60s delay on ON.
    // Finish the committed OFF after navigation; never replay an enable scan.
    if (!v) await applyStaticWake('restore', admission);
  } catch {
    if (staticWakeViewActive) {
      msg.value = '自动扫描设置保存失败，结果未确认';
      staticWakeAutoScanEnabled.value = null;
      await refreshStaticWakePreference();
    }
  } finally {
    ++staticWakePreferenceRevision;
    if (staticWakeViewActive) {
      staticWakePreferenceLoading.value = false;
      busy.value = false;
    }
  }
}

async function onSleepPowerPlanOptimization(v: boolean, accepted: () => void) {
  if (!staticWakeViewActive || busy.value || staticWakePendingRequest.value ||
      sleepPowerPlanOptimizationEnabled.value === null || sleepPowerPlanOptimizationEnabled.value === v) return;
  const epoch = staticWakeFeedbackEpoch;
  ++sleepPlanRevision;
  busy.value = true;
  try {
    await setSleepPowerPlanOptimizationEnabled(v);
    if (staticWakeViewActive) {
      sleepPowerPlanOptimizationEnabled.value = v;
      if (ownsSleepProtectionFeedback(epoch)) accepted();
      msg.value = '';
    }
    // Power-plan repair is independent of the automatic wake-source switch.
  } catch {
    if (staticWakeViewActive) {
      msg.value = '睡眠电源修复设置结果未确认';
      sleepPowerPlanOptimizationEnabled.value = null;
      await refreshSleepPlanPreference();
    }
  } finally {
    ++sleepPlanRevision;
    if (staticWakeViewActive) busy.value = false;
  }
}

// ── 电源按钮按下操作 ──
function observePowerButtonScope(key: string | undefined) {
  if (key === powerButtonReadKey) return;
  powerButtonReadKey = key;
  ++powerButtonReadRevision;
  powerButtonReadbackPending.value = true;
  activeSchemeGuid.value = '';
  acPowerButtonMenu.value?.closeMenu();
  dcPowerButtonMenu.value?.closeMenu();
}

async function reconcilePowerButtons() {
  if (!staticWakeViewActive || !powerButtonReadbackPending.value || powerButtonReadbackInFlight || powerButtonWriting) return;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (!key || key !== powerButtonReadKey) return;
  const revision = powerButtonReadRevision;
  powerButtonReadbackInFlight = true;
  const ownsRead = () => staticWakeViewActive && revision === powerButtonReadRevision &&
    staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  try {
    const [scheme, ac, dc] = await Promise.allSettled([getActiveScheme(), getPowerBtnIdx(true), getPowerBtnIdx(false)]);
    if (!ownsRead()) return;
    activeSchemeGuid.value = scheme.status === 'fulfilled' ? scheme.value.toLowerCase() : '';
    acBtnIdx.value = ac.status === 'fulfilled' ? ac.value : null;
    dcBtnIdx.value = dc.status === 'fulfilled' ? dc.value : null;
    powerButtonReadbackPending.value = false;
  } finally {
    powerButtonReadbackInFlight = false;
    if (!ownsRead()) void reconcilePowerButtons();
  }
}

function sleepPowerReceiptOwner() {
  const epoch = staticWakeFeedbackEpoch;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  return () => !!key && ownsSleepProtectionFeedback(epoch) && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
}

async function onPwrBtn(ac: boolean, value: string | number, accepted?: () => void) {
  const target = ac ? acBtnIdx : dcBtnIdx;
  if (!staticWakeViewActive || busy.value || powerButtonReadbackPending.value || !isYemanScheme.value || typeof value !== 'number' ||
      !powerButtonOptions.some(option => option.value === value) || target.value === value) return;
  const idx = value as PowerBtnIdx;
  if (idx === 1 && hibReadbackPending.value) return;
  const epoch = staticWakeFeedbackEpoch;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  const ownsReceipt = () => !!key && ownsSleepProtectionFeedback(epoch) && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  if (!ownsReceipt()) return;
  let dispatched = false;
  let settled = false;
  let hibernateDispatched = false;
  msg.value = '';
  ++powerButtonReadRevision;
  powerButtonWriting = true;
  busy.value = true;
  try {
    const submitted = captureSleepPowerWrite({}, true);
    if (idx === 1) {
      // Do not replace a usable button action until Windows can hibernate.
      const enabled = await refreshHibernateState(ownsReceipt);
      if (!ownsReceipt()) return;
      if (hibernateSupported.value === false) throw new Error('此设备不支持 S4 休眠，未修改电源按钮');
      if (hibernateSupported.value !== true) throw new Error('休眠能力未确认，未修改电源按钮');
      if (enabled === null) throw new Error('休眠状态未确认，未修改电源按钮');
      if (!enabled) {
        hibernateDispatched = true;
        beginHibernateStateWrite();
        await setHibernate(true, submitted);
        if (!ownsReceipt()) return;
        const confirmed = await refreshHibernateState(ownsReceipt);
        if (!ownsReceipt()) return;
        if (confirmed !== true || hibernateSupported.value !== true || !canUseHibernate.value)
          throw new Error('Windows 未确认休眠已开启，未修改电源按钮');
        if (hibSize.value !== null) {
          await setHibernateSize(hibSize.value, submitted);
          if (!ownsReceipt()) return;
        } else {
          const size = await readHibernateSize().catch(() => null);
          if (!ownsReceipt()) return;
          hibSize.value = size;
        }
        const finalState = await refreshHibernateState(ownsReceipt);
        if (!ownsReceipt()) return;
        if (finalState !== true || hibernateSupported.value !== true || !canUseHibernate.value)
          throw new Error('完整 S4 休眠文件未确认，未修改电源按钮');
      }
      if (!canUseHibernate.value) throw new Error('完整 S4 休眠文件未确认，未修改电源按钮');
    }
    dispatched = true;
    const receipt = await setPowerBtnIdx(ac, idx, submitted);
    if (!ownsReceipt()) return;
    if (receipt?.saved !== true) throw new Error('未确认保存');
    target.value = idx;
    settled = true;
    schedulePwrActivate(submitted, key);
  } catch (e) {
    if (!ownsReceipt()) return;
    if (hibernateDispatched) await refreshHibernateState(ownsReceipt);
    if (!ownsReceipt()) return;
    const observed = await getPowerBtnIdx(ac).catch(() => null);
    if (!ownsReceipt()) return;
    target.value = observed;
    settled = true;
    msg.value = '电源按钮设置失败：' + (e as Error).message + '（需要管理员权限修改电源方案）';
    return;
  } finally {
    if (hibernateDispatched) finishHibernateStateWrite(ownsReceipt);
    ++powerButtonReadRevision;
    powerButtonWriting = false;
    busy.value = false;
    if (staticWakeViewActive && dispatched && !settled) {
      target.value = null;
      powerButtonReadbackPending.value = true;
    }
    if (powerButtonReadbackPending.value) void reconcilePowerButtons();
  }
  accepted?.();
}

let pwrActivateTimer: number | null = null;
let pwrActivateRevision = 0;
const powerButtonApplyUnconfirmed = ref(false);
function schedulePwrActivate(submitted: SleepPowerWrite, key: string | undefined) {
  powerButtonApplyUnconfirmed.value = true;
  if (pwrActivateTimer !== null) window.clearTimeout(pwrActivateTimer);
  const revision = ++pwrActivateRevision;
  const current = () => !!key && staticWakeViewActive && revision === pwrActivateRevision &&
    staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  pwrActivateTimer = window.setTimeout(() => {
    pwrActivateTimer = null;
    if (!current()) return;
    void reactivateCurrentScheme(submitted).then(() => {
      if (current()) powerButtonApplyUnconfirmed.value = false;
    }, () => {
      // Leave the inline status visible when activation cannot be confirmed.
    });
  }, 2000);
}

// ── 系统休眠 ──
const hibernateNeedsFullRepair = computed(() => hibernateOn.value === true &&
  hibernateSupported.value === true && fullS4Available.value === false);
const canRepairFullHibernate = computed(() => hibernateNeedsFullRepair.value &&
  !busy.value && !hibLoading.value && !hibReadbackPending.value && !confirmOff.value);
function restoreFullHibernate() {
  if (canRepairFullHibernate.value) return onHibernate(true, () => {});
}
async function onFullHibernateRepairClick(event: MouseEvent) {
  const trigger = event.currentTarget;
  const restoreFocus = trigger === document.activeElement;
  const ownsReceipt = sleepPowerReceiptOwner();
  await restoreFullHibernate();
  if (!restoreFocus || !(trigger instanceof HTMLElement) || !ownsReceipt()) return;
  await nextTick();
  if (!ownsReceipt() || document.visibilityState === 'hidden' || document.activeElement !== document.body) return;
  const target = trigger.isConnected ? trigger : hibernateControls.value?.querySelector<HTMLElement>('[role="switch"]');
  if (!target || !isControlAvailable(target)) return;
  const modal = topGamepadModal(document);
  if (!modal || modal.contains(target)) focusGamepadElement(target, { scroll: 'preserve' });
}

async function onHibernate(v: boolean, accepted: () => void, origin: KeyFeedbackScope | null = null) {
  if (busy.value || hibReadbackPending.value) return;
  if (hibernateSupported.value === false) {
    msg.value = '此设备的 Windows 电源能力明确不支持 S4 休眠。';
    return;
  }
  // 状态未知时开关显示为关闭，只允许走“开启并回读”，绝不会误触发关闭。
  if (hibernateOn.value === null && !v) return;
  if (v) {
    const ownsReceipt = sleepPowerReceiptOwner();
    if (!ownsReceipt()) return;
    const submitted = captureSleepPowerWrite({}, true);
    msg.value = '';
    busy.value = true;
    beginHibernateStateWrite();
    try {
      await setHibernate(true, submitted);
      if (!ownsReceipt()) return;
      if (hibSize.value !== null) await setHibernateSize(hibSize.value, submitted);
      else {
        const size = await readHibernateSize();
        if (ownsReceipt()) hibSize.value = size;
      }
      if (!ownsReceipt()) return;
      const enabled = await refreshHibernateState(ownsReceipt);
      if (!ownsReceipt()) return;
      if (enabled !== true || !canUseHibernate.value) throw new Error('Windows 未确认完整 S4 休眠可用');
      accepted();
    } catch (e) {
      if (!ownsReceipt()) return;
      await refreshHibernateState(ownsReceipt);
      if (ownsReceipt()) msg.value = '休眠开启失败：' + (e as Error).message + '（可能需要管理员权限）';
    } finally {
      finishHibernateStateWrite(ownsReceipt);
      busy.value = false;
    }
    return;
  }
  if (confirmOff.value) return;
  const powerKey = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (!powerKey) return;
  hibernateConfirmPowerKey = powerKey;
  confirmOff.value = true;
  await nextTick();
  const panel = hibernateConfirmPanel.value;
  if (!ownsHibernateConfirm(panel)) return;
  focusGamepadElement(panel.querySelector<HTMLElement>('[data-sleep-hibernate-cancel]'));
  hibernateConfirmFeedback.show(panel, origin);
}
async function confirmHibernateOff(event: MouseEvent) {
  const panel = hibernateConfirmPanel.value;
  if (busy.value || hibReadbackPending.value || !ownsHibernateConfirm(panel)) return;
  const key = hibernateConfirmPowerKey;
  if (!key || staticWakeReadbackKey(getSharedPowerLifecycle()) !== key) {
    dismissHibernateOff(panel, null);
    return;
  }
  const power = captureKeyFeedbackPopupActivation(event);
  const ownsFeedback = sleepPowerReceiptOwner();
  const ownsReceipt = () => ownsFeedback() && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  if (!ownsReceipt()) return;
  let committed = false;
  msg.value = '';
  busy.value = true;
  beginHibernateStateWrite();
  try {
    await setHibernate(false, captureSleepPowerWrite({}, true));
    if (!ownsReceipt()) return;
    const enabled = await refreshHibernateState(ownsReceipt);
    if (!ownsReceipt()) return;
    if (enabled !== false) throw new Error('Windows 回读仍显示休眠未关闭');
    committed = true;
    if (power && ownsHibernateConfirm(panel)) {
      sendKeyFeedback('ToggleOff', panel, power);
    }
  } catch (e) {
    if (!ownsReceipt()) return;
    await refreshHibernateState(ownsReceipt);
    if (ownsReceipt()) msg.value = '休眠关闭失败：' + (e as Error).message + '（可能需要管理员权限）';
  } finally {
    finishHibernateStateWrite(ownsReceipt);
    const ownsConfirmation = panel === hibernateConfirmPanel.value && confirmOff.value;
    hibernateConfirmFeedback.close(ownsReceipt() && !committed && !!power && ownsHibernateConfirm(panel), power);
    hibernateConfirmPowerKey = undefined;
    confirmOff.value = false;
    busy.value = false;
    if (ownsConfirmation) restoreHibernateFocus(panel);
  }
}
function restoreHibernateFocus(panel: HTMLElement) {
  const opener = hibernateControls.value?.querySelector<HTMLElement>('[role="switch"]');
  void nextTick(() => {
    const active = document.activeElement;
    if (confirmOff.value || document.visibilityState === 'hidden' ||
        (active !== document.body && !panel.contains(active))) return;
    if (!opener || !isControlAvailable(opener)) return;
    const modal = topGamepadModal(document);
    if (!modal || modal.contains(opener)) focusGamepadElement(opener, { scroll: 'preserve' });
  });
}
function cancelHibernateOff(event: MouseEvent) {
  const panel = hibernateConfirmPanel.value;
  if (ownsHibernateConfirm(panel)) dismissHibernateOff(panel, captureKeyFeedbackPopupActivation(event));
}
function dismissHibernateOff(panel: HTMLElement, origin: KeyFeedbackScope | null) {
  if (busy.value) return;
  hibernateConfirmPowerKey = undefined;
  hibernateConfirmFeedback.close(!!origin, origin);
  confirmOff.value = false;
  restoreHibernateFocus(panel);
}
function beginHibernateSizeDraft() {
  if (hibSizeEdit || !canUseHibernate.value || busy.value || confirmOff.value || hibSizeReadbackPending.value) return;
  const powerKey = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (powerKey) hibSizeEdit = { submitted: captureSleepPowerWrite({}, true), powerKey };
}
function updateHibernateSizeDraft(value: number) {
  if (hibSizeEdit) hibSizeDraft.value = value;
}
function cancelHibernateSizeDraft() {
  hibSizeEdit = undefined;
  hibSizeDraft.value = null;
}
function retireHibernateSizeDraft() {
  if (!hibSizeEdit) return;
  cancelHibernateSizeDraft();
  hibernateSizePanel.value?.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { bubbles: true }));
}
async function reconcileHibernateSize() {
  if (!staticWakeViewActive || !hibSizeReadbackPending.value || hibSizeReadbackInFlight) return;
  const key = staticWakeReadbackKey(getSharedPowerLifecycle());
  if (!key) return;
  const ownsRead = () => staticWakeViewActive && staticWakeReadbackKey(getSharedPowerLifecycle()) === key;
  hibSizeReadbackInFlight = true;
  try {
    const size = await readHibernateSize().catch(() => null);
    if (!ownsRead()) return;
    hibSize.value = size;
    hibSizeReadbackPending.value = false;
  } finally {
    hibSizeReadbackInFlight = false;
    if (!ownsRead()) void reconcileHibernateSize();
  }
}
async function onHibSize(v: number) {
  const edit = hibSizeEdit;
  const draft = hibSizeDraft.value;
  cancelHibernateSizeDraft();
  if (!edit || !canUseHibernate.value || busy.value || confirmOff.value || hibSizeReadbackPending.value || v !== draft || v === hibSize.value) return;
  const epoch = staticWakeFeedbackEpoch;
  const ownsReceipt = () => ownsSleepProtectionFeedback(epoch) &&
    staticWakeReadbackKey(getSharedPowerLifecycle()) === edit.powerKey;
  if (!ownsReceipt()) return;
  msg.value = '';
  busy.value = true;
  hibSizePending.value = v;
  ++hibSizeRevision;
  let dispatched = false;
  try {
    const enabled = await refreshHibernateState(ownsReceipt);
    if (!ownsReceipt()) return;
    if (enabled !== true || !canUseHibernate.value) {
      msg.value = '完整 S4 休眠未确认，未修改休眠文件大小。';
      return;
    }
    // The bridge has already checked the saved value against Windows.
    dispatched = true;
    const receipt = await setHibernateSize(v, edit.submitted);
    if (!ownsReceipt()) return;
    if (receipt?.saved !== true) throw new Error('未确认保存');
    hibSize.value = v;
  } catch (e) {
    if (!ownsReceipt()) return;
    const size = await readHibernateSize();
    if (!ownsReceipt()) return;
    hibSize.value = size;
    msg.value = '休眠大小设置失败：' + (e as Error).message;
  } finally {
    ++hibSizeRevision;
    hibSizePending.value = null;
    busy.value = false;
    if (dispatched && staticWakeViewActive && !ownsReceipt()) {
      hibSize.value = null;
      hibSizeReadbackPending.value = true;
      void reconcileHibernateSize();
    }
  }
}

const s4AvailabilityLabel = computed(() => {
  if (hibLoading.value || hibReadbackPending.value) return '待确认';
  if (hibernateSupported.value === false) return '此设备不支持 S4 休眠';
  if (hibernateSupported.value === null) return 'S4 支持情况未知';
  if (hibernateOn.value === null) return '系统休眠开关状态未知';
  if (!hibernateOn.value) return '系统休眠已关闭';
  if (fullS4Available.value === null) return '完整休眠文件状态未知';
  if (!fullS4Available.value) return '当前没有可用的完整休眠文件';
  return '完整 S4 休眠可用';
});

const hibDesc = computed(() => {
  if (hibReadbackPending.value) return '状态待确认';
  if (hibLoading.value) return '检测中…';
  if (hibernateSupported.value === false) return '此设备不支持休眠';
  if (hibernateOn.value === null) return '状态未知，可点击重新检测';
  if (hibernateOn.value && fullS4Available.value !== true) return '完整 S4 休眠不可用或未确认';
  if (memGB.value !== null && hibSize.value !== null) {
    const est = (memGB.value * hibSize.value) / 100;
    return `预计占用 ${est.toFixed(1)} GB`;
  }
  return hibernateOn.value ? '休眠已开启' : '休眠已关闭';
});

const globalRefreshKey = inject<Ref<number>>('globalRefreshKey');
if (globalRefreshKey) {
  // watch 已在顶部静态导入；动态 import('vue') 会造成异步微任务延迟注册，
  // 刷新事件可能在注册前触发而丢失（2026-08-05 修复）。
  watch(globalRefreshKey, () => refresh());
}
refresh();
</script>

<template>
 <IntegratedPage title="睡眠优化">
  <div class="sleep-console">
   <Transition name="notice-fade"><div v-if="msg" class="sleep-notice" :class="{'is-ok':/已启用|已关闭|已恢复|已暂停|完成/.test(msg)}" role="status">{{msg}}</div></Transition>
   <SettingsSections :sections="sleepSections" label="睡眠优化" @section-change="onSleepSectionChange">
    <template #protection>
     <div class="sleep-group">
      <div class="sleep-group-head"><h3><InlineIcon name="gamepad"/>游戏恢复</h3><span>入睡暂停，唤醒恢复</span></div>
      <Toggle :model-value="cfg.pauseGameOnSleep" label="睡眠暂停游戏" description="唤醒后恢复原游戏" :disabled="busy||!sleepGuardReady" :commit="(value,accepted)=>setSleepGuardOption('pauseGameOnSleep', value,accepted)" />
     </div>
     <div class="sleep-group">
      <div class="sleep-group-head"><h3><InlineIcon name="sleep"/>系统保护</h3><span>按需开启</span></div>
      <Toggle :model-value="wakePasswordOn === true" label="唤醒需要密码" description="仅适用于野蛮系统电源" :disabled="busy||wakePasswordOn===null" :commit="onWakePassword" />
      <Toggle :model-value="sleepPowerPlanOptimizationEnabled === true" label="睡眠电源修复" description="启动及电源变动时修正睡眠设置" :disabled="busy||sleepPowerPlanOptimizationEnabled===null||!!staticWakePendingRequest" :commit="onSleepPowerPlanOptimization" />
      <div class="sleep-static-wake">
       <Toggle :model-value="staticWakeAutoScanEnabled === true" label="自动扫描并屏蔽" description="开启后及开机、唤醒1分钟后单次扫描" :disabled="busy||staticWakeAutoScanEnabled===null||staticWakePreferenceLoading||!!staticWakePendingRequest" aria-describedby="sleep-static-wake-status" :commit="onStaticWakeAutoScan" />
       <div v-if="staticWakeNeedsRestore||staticWakePendingRequest?.action==='restore'" class="sleep-static-action"><button :disabled="busy||staticWakeLoading||!!staticWakePendingRequest" data-key-feedback-own-cue @click="onStaticWakeRestore">{{staticWakeAction==='restore'?'恢复中…':'重试恢复'}}</button></div>
       <p id="sleep-static-wake-status" role="status" aria-label="静态唤醒屏蔽状态" :title="staticWakeSummary">{{staticWakeSummary}}</p>
      </div>
      <Toggle class="sleep-action-help" :model-value="cfg.retryOnEntryFailure" label="入睡失败重试" description="仅适用于 S0 现代待机：物理电源键发起睡眠且确认入睡失败时重试，人工唤醒优先。" :disabled="busy||!sleepGuardReady||(!canEnableS0Repairs&&!cfg.retryOnEntryFailure)" :aria-describedby="canEnableS0Repairs ? undefined : 'sleep-entry-failure-capability'" :commit="(value,accepted)=>setSleepGuardOption('retryOnEntryFailure', value,accepted)" />
      <p v-if="!canEnableS0Repairs" id="sleep-entry-failure-capability" class="sleep-warning" role="status" aria-label="入睡失败重试适用性">{{s0RepairCapabilityHint}}{{cfg.retryOnEntryFailure ? ' 已保存的开关仍可关闭。' : ''}}</p>
      <Toggle class="sleep-action-help" :model-value="cfg.retryOnSleepTimeout" label="睡眠超时" description="满 240 秒仍未确认入睡且符合条件时重试，人工唤醒优先。" :disabled="busy||!sleepGuardReady" aria-describedby="sleep-timeout-capability" :commit="(value,accepted)=>setSleepGuardOption('retryOnSleepTimeout', value,accepted)" />
      <p id="sleep-timeout-capability" class="sleep-capability" role="status" aria-label="睡眠超时适用性">{{sleepTimeoutCapabilityHint}} 当前供电下的电源键操作须为「睡眠」，且 Windows 须提供本轮由物理电源键发起睡眠的证据；仅暗屏不触发重试。</p>
      <Toggle class="sleep-action-help" :model-value="cfg.retryOnNonUserWake" label="非手动唤醒重睡" description="仅适用于 S0 现代待机：电源键发起睡眠后，仅在 Windows 报告非手动唤醒且符合条件时重试；插拔电源本身不会触发重睡。" :disabled="busy||!sleepGuardReady||(!canEnableS0Repairs&&!cfg.retryOnNonUserWake)" :aria-describedby="canEnableS0Repairs ? undefined : 'sleep-non-user-resleep-capability'" :commit="(value,accepted)=>setSleepGuardOption('retryOnNonUserWake', value,accepted)" />
      <p v-if="!canEnableS0Repairs" id="sleep-non-user-resleep-capability" class="sleep-warning" role="status" aria-label="非手动唤醒重睡适用性">{{s0RepairCapabilityHint}}{{cfg.retryOnNonUserWake ? ' 已保存的开关仍可关闭。' : ''}}</p>
     </div>
    </template>
    <template #power>
     <div class="sleep-group">
      <div class="sleep-group-head"><h3><InlineIcon name="power"/>电源键操作</h3><span>插电与电池分别设置</span></div>
      <div class="sleep-power-grid">
       <label><span class="supply-label ac"><InlineIcon name="plug"/>插电 · AC</span><Dropdown ref="acPowerButtonMenu" :model-value="powerButtonReadbackPending ? '' : (acBtnIdx ?? '')" :placeholder="powerButtonReadbackPending?'待确认':'未读取，可选择操作'" :options="powerButtonOptions" width="100%" aria-label="插电时电源按钮操作" :disabled="busy||powerButtonReadbackPending||!isYemanScheme" :commit="(v, accepted)=>onPwrBtn(true,v,accepted)"/></label>
       <label><span class="supply-label dc"><InlineIcon name="battery"/>电池 · DC</span><Dropdown ref="dcPowerButtonMenu" :model-value="powerButtonReadbackPending ? '' : (dcBtnIdx ?? '')" :placeholder="powerButtonReadbackPending?'待确认':'未读取，可选择操作'" :options="powerButtonOptions" width="100%" color="dc" aria-label="电池时电源按钮操作" :disabled="busy||powerButtonReadbackPending||!isYemanScheme" :commit="(v, accepted)=>onPwrBtn(false,v,accepted)"/></label>
      </div>
      <p class="sleep-capability" role="status" aria-label="系统报告的睡眠能力">系统报告的睡眠能力：{{sleepCapabilityLabel}}</p>
      <p v-if="powerButtonApplyUnconfirmed" class="sleep-warning" role="status">电源键设置已保存，尚未确认当前方案已应用。</p>
      <p v-if="!powerButtonReadbackPending && !isYemanScheme" class="sleep-warning">{{activeSchemeGuid ? '使用野蛮电源计划后可修改按键' : '当前电源计划待确认，暂不能修改按键。'}}</p>
      <p v-if="!powerButtonReadbackPending && (acBtnIdx===0||dcBtnIdx===0)" class="sleep-warning">USB4 电源变动可能触发唤醒</p>
     </div>
     <div ref="hibernateControls" class="sleep-group">
      <div class="sleep-group-head"><h3><InlineIcon name="sleep"/>系统休眠</h3><span>保存会话到硬盘</span></div>
      <Toggle :model-value="hibernateOn===true" label="系统休眠开关" :description="hibDesc" :disabled="busy||hibLoading||hibReadbackPending||hibernateSupported===false" :commit="onHibernate"/>
      <p class="sleep-capability" role="status" aria-label="完整 S4 休眠状态">完整 S4 休眠状态：{{s4AvailabilityLabel}}</p>
      <div v-if="hibernateNeedsFullRepair" class="sleep-static-action">
       <button type="button" :disabled="!canRepairFullHibernate" @click="onFullHibernateRepairClick">恢复完整休眠</button>
      </div>
      <div v-if="confirmOff" ref="hibernateConfirmPanel" class="sleep-confirm" role="alertdialog" aria-modal="true" aria-label="关闭系统休眠确认" data-gp-modal data-gp-page-lock>
       <strong>关闭系统休眠？</strong><p>删除休眠文件，休眠按键将失效</p>
       <div><button class="sleep-danger" :disabled="busy" data-gp-row="0" data-gp-col="0" data-key-feedback-own-cue @click="confirmHibernateOff">确认关闭</button><button :disabled="busy" data-sleep-hibernate-cancel data-gp-row="0" data-gp-col="1" data-key-feedback-own-cue @click="cancelHibernateOff">取消</button></div>
      </div>
      <div ref="hibernateSizePanel" class="sleep-hibernate-size" data-gp-slider-draft @gp:slider-edit-start="beginHibernateSizeDraft" @gp:slider-edit-cancel="cancelHibernateSizeDraft">
        <Slider :model-value="displayedHibSize ?? 50" :value-text="displayedHibSize === null ? '未读取' : undefined" :min="30" :max="100" :step="5" :step-base="30" label="休眠文件大小" unit="%" :disabled="!canUseHibernate || busy || confirmOff || hibSizeReadbackPending" @update:model-value="updateHibernateSizeDraft" @commit="onHibSize"/>
        <div class="sleep-scale"><span>30%</span><span v-if="memGB">物理内存 {{memGB.toFixed(0)}} GB</span><span>100%</span></div>
      </div>
     </div>
    </template>
    <template #timeouts>
     <div class="sleep-group-head"><h3><InlineIcon name="monitor"/>空闲超时</h3></div>
     <p class="sleep-capability">由 Windows 按空闲时间执行，不会替代电源键发起的睡眠补救。</p>
     <div class="sleep-time-table" role="group" aria-label="插电与电池空闲超时">
      <div class="sleep-time-head"><span>设置项目</span><span class="ac"><InlineIcon name="plug"/>插电</span><span class="dc"><InlineIcon name="battery"/>电池</span></div>
      <div v-for="row in timeoutRows" :key="row.key" class="sleep-time-row">
       <span class="sleep-time-label"><InlineIcon :name="row.icon"/>{{row.label}}</span>
       <Dropdown :model-value="timeoutValue(row.key,'ac')" :options="row.key==='hibernate'&&!canUseHibernate?clearOnlyHibernateTimeoutOptions:timeoutOptions" width="100%" :aria-label="'已接通电源：'+row.label+'超时'" :disabled="busy||timeoutLoading||timeoutReadbackPending||!isYemanScheme||(row.key==='hibernate'&&hibernateTimeoutUnavailable('ac'))" :commit="(v, accepted)=>onSleepTimeout(row.key,true,v,accepted)"/>
       <Dropdown :model-value="timeoutValue(row.key,'dc')" :options="row.key==='hibernate'&&!canUseHibernate?clearOnlyHibernateTimeoutOptions:timeoutOptions" width="100%" color="dc" :aria-label="'使用电池：'+row.label+'超时'" :disabled="busy||timeoutLoading||timeoutReadbackPending||!isYemanScheme||(row.key==='hibernate'&&hibernateTimeoutUnavailable('dc'))" :commit="(v, accepted)=>onSleepTimeout(row.key,false,v,accepted)"/>
      </div>
     </div>
     <div class="sleep-time-help"><InlineIcon name="monitor"/><span>设备空闲时计时，选择“从不”可关闭</span></div>
     <p v-if="!isYemanScheme" class="sleep-warning">使用野蛮电源计划后可修改超时</p>
     <p v-if="!canUseHibernate" class="sleep-warning">完整 S4 休眠未确认，休眠超时仅可关闭</p>
    </template>
   </SettingsSections>
  </div>
 </IntegratedPage>
</template>
<style scoped>
.sleep-console{min-width:0;font-size:15px}
.sleep-console :deep(.toggle-label),.sleep-console :deep(.toggle-desc){white-space:nowrap;overflow:hidden;text-overflow:ellipsis;overflow-wrap:normal}
.sleep-group-head h3,.sleep-group-head>span,.sleep-warning,.sleep-time-help>span,.sleep-confirm p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sleep-time-help>span{min-width:0}

.sleep-console :deep(.settings-section-heading){display:none}
.sleep-console :deep(.settings-section-tabs){gap:6px;margin-bottom:12px}
.sleep-console :deep(.settings-section-tabs button){font-size:15px;min-height:42px;padding:8px 5px}
.sleep-console :deep(.settings-section-panel){padding:14px;background:var(--console-surface);border-color:var(--console-line);border-radius:12px;backdrop-filter:blur(12px)}
.sleep-group+.sleep-group{margin-top:13px;padding-top:14px;border-top:1px solid var(--console-line)}
.sleep-group-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:28px;margin-bottom:5px}
.sleep-group-head h3{display:flex;align-items:center;gap:8px;margin:0!important;font-size:16px!important;font-weight:650;color:var(--text)}
.sleep-group-head h3 :deep(svg){color:var(--accent)}
.sleep-group-head>span{font-size:12px;white-space:nowrap;color:var(--text-dim)}
.sleep-console :deep(.toggle-row){min-height:63px;padding:10px 0;gap:12px;border-radius:5px}
.sleep-console :deep(.toggle-label){font-size:15.5px;line-height:1.45;font-weight:550}
.sleep-console :deep(.toggle-desc){font-size:12.5px;line-height:1.5;margin-top:3px}
.sleep-console .sleep-action-help :deep(.toggle-desc){white-space:normal;overflow-wrap:anywhere}
.sleep-console :deep(.sleep-recovery-auto){border-top:1px solid var(--console-line)}
.sleep-console :deep(.toggle-row+.toggle-row){border-top:1px solid var(--console-line)}
.sleep-console :deep(.dd-trigger){font-size:15px;min-height:40px;padding:8px 10px;border-color:var(--console-line);background:var(--console-surface-alt)}
.sleep-static-wake{padding:0 0 12px;min-width:0}
.sleep-static-action{display:flex;align-items:center;gap:10px;min-width:0}
.sleep-static-action button{flex:none;min-height:36px;padding:7px 12px;border:1px solid var(--console-line);border-radius:8px;background:var(--console-surface-alt);color:var(--text);font:inherit;font-size:13px;cursor:pointer}
.sleep-static-action button:disabled{opacity:.5;cursor:default}
.sleep-static-action span,.sleep-static-wake p{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px;line-height:1.5;color:var(--text-dim)}
.sleep-static-wake p{margin:6px 0 0}
.sleep-power-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0 8px}
.sleep-power-grid label{min-width:0;display:grid;gap:8px}
.supply-label{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:600}
.ac{color:var(--accent)}.dc{color:var(--dc-accent)}
.sleep-warning{font-size:12.5px!important;line-height:1.55!important;color:var(--accent-2,#e8b94f);margin:10px 0 0;padding:9px 10px;background:color-mix(in srgb,var(--accent-2,#e8b94f) 8%,transparent);border-radius:8px}
.sleep-capability{font-size:12.5px;line-height:1.55;color:var(--text-dim);margin:8px 0 0;overflow-wrap:anywhere}
.sleep-hibernate-size{padding-top:14px;margin-top:6px;border-top:1px solid var(--console-line)}
.sleep-hibernate-size :deep(.slider-label){font-size:15px}.sleep-scale{display:flex;justify-content:space-between;gap:8px;color:var(--text-dim);font-size:12px;margin-top:5px}
.sleep-time-table{min-width:0;margin-top:10px}
.sleep-time-head,.sleep-time-row{display:grid;grid-template-columns:minmax(90px,.88fr) repeat(2,minmax(0,1fr));align-items:center;gap:10px}
.sleep-time-head{font-size:13px;color:var(--text-dim);padding:8px 0 12px}
.sleep-time-head>span:not(:first-child){display:flex;align-items:center;justify-content:center;gap:5px;font-size:14px;font-weight:600}
.sleep-time-row{padding:15px 0;border-top:1px solid var(--console-line);min-height:72px}
.sleep-time-label{display:flex;align-items:center;gap:5px;font-size:14px;white-space:nowrap}
.sleep-time-label :deep(svg){color:var(--text-dim);width:15px;height:15px}
.sleep-time-row :deep(.dd-trigger){font-size:14px;padding:8px;min-height:40px}
.sleep-time-help{display:flex;align-items:flex-start;gap:7px;margin-top:10px;color:var(--text-dim);font-size:12.5px;line-height:1.6;border-radius:8px;padding:10px;background:var(--console-surface-alt)}
.sleep-time-help :deep(svg){width:15px;height:15px;margin-top:3px;flex-shrink:0}
.sleep-confirm{padding:12px;border:1px solid color-mix(in srgb,var(--danger) 45%,transparent);border-radius:9px;background:color-mix(in srgb,var(--danger) 8%,var(--bg-panel));margin:8px 0}
.sleep-confirm strong{font-size:15px}.sleep-confirm p{font-size:13px;color:var(--text-dim);line-height:1.5;margin:6px 0 12px}
.sleep-confirm>div{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.sleep-confirm button{min-height:38px;font-size:14px;border:1px solid var(--console-line);border-radius:8px;background:var(--console-surface-alt);color:var(--text)}
.sleep-confirm button.sleep-danger{color:var(--danger);border-color:var(--danger)}
.sleep-notice{padding:10px 12px;margin-bottom:10px;font-size:13px;line-height:1.55;color:var(--danger);border:1px solid currentColor;border-radius:9px;background:var(--bg-panel)}
.sleep-notice.is-ok{color:var(--ok)}
@media(min-height:780px){.sleep-console :deep(.toggle-row){min-height:68px}}
</style>
