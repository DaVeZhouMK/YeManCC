<script setup lang="ts">
import { getUiSetting } from '@/bridge/uiSettings';
// [AI:USER:QUICK] 添加/重命名/删除自定义应用→改变快捷入口；启动→打开所选程序，删除入口不代表卸载程序。
// 游戏工具只对已确认目标执行相应动作；取消不误操作其他游戏，导入与“卸载并还原”分别说明结果，不能把请求当完成。
import IntegratedPage from '@/components/IntegratedPage.vue';
import { ref, computed, nextTick, onMounted, onUnmounted, onActivated, onDeactivated } from 'vue';
import { OPTI_OFFLINE_GUIDE, optiAntiCheatWarning, optiMayOfferLaunch } from '@/bridge/optiImportPolicy';
import { focusGamepadElement, getGamepadPopupPlacement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { captureKeyFeedbackAction, captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, captureKeyFeedbackPower, createPopupKeyFeedback, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import {
  setLosslessScalingEnabled,
  oneClickOptiScaler,
  dirnameOf,
  type OptiBackend,
  type OptiAction,
  optiscalerAnalyze,
  optiConsoleInstalled,
  openOptiConsole,
  OPTISCALER_CLIENT_DIR,
  OPTISCALER_CLIENT_EXE,
  OPTISCALER_CLIENT_URL,
} from '@/bridge/quickapp';
import {
  subscribeGameStatus,
  detectGame,
  refreshGameStatus,
  isCurrentGameTarget,
  detectedGameName,
  type DetectedGame,
} from '@/bridge/gamedetect';
import {
  SPEED_PRESETS,
  applyGameSpeed,
  captureSpeedActionAdmission,
  clearGameSpeed,
  isMinecraftTarget,
} from '@/bridge/speedhack';
import {
  closeGame,
  waitForProcessExit,
} from '@/bridge/gameproc';
import { tryAcquireQuickAction } from '@/bridge/quickActionLock';
import { fs, shell, dialog, display, registry, type DisplayMode, type DisplayTopology } from '@/bridge/api';
import { captureTaskBatchPower, executePowerScoped, launchSteamAddon } from '@/bridge/yeman';
import { readSettingsSection, saveQuickAppList, captureQuickAppListPower, type QuickAppListPower, QuickAppListChanged, getSettingsRecoveryState } from '@/bridge/settingsRepository';
import {
  folder,
  baseUrl,
  tracks,
  index,
  playing,
  mode,
  modeSaving,
  error as musicError,
  currentName,
  hasFolder,
  chooseFolder,
  scanFolder,
  togglePlay,
  playNext,
  playPrev,
  setMode,
  volume,
  muted,
  setVolume,
  persistVolume,
  captureMusicWritePower,
  type MusicWritePermit,
  toggleMute,
} from '@/bridge/music';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';
import { isNativeRuntime } from '@/bridge/ipc';
import InlineIcon from '@/components/InlineIcon.vue';
import { getOptiDialogPlacement } from '@/components/optiDialogLayout';
import Dropdown from '@/components/Dropdown.vue';
import Slider from '@/components/Slider.vue';
import QuickAppIcon from '@/components/QuickAppIcon.vue';
import { createDefaultQuickApps, quickAppPathKey } from '@/bridge/quickAppDefaults';
import { quickAppIconKind, quickAppIconVariant } from '@/bridge/quickAppIcons';

// 保留功能实现，仅从快捷应用内页移除入口；不渲染，鼠标/键盘/手柄均不可到达。
const SHOW_QUICK_FUNCTIONS = false;
const SHOW_GAME_SPEED = false;

const busy = ref(false);
const errMsg = ref('');
const statusMsg = ref('');

type FsrDialogKind = 'confirm' | 'message';
type FsrDialogTone = 'info' | 'error' | 'success';
interface FsrDialogOptions {
  feedbackOrigin?: KeyFeedbackScope | null;
  accept?: (origin: KeyFeedbackScope | null, panel: HTMLElement) => Promise<boolean>;
  kind: FsrDialogKind;
  title: string;
  description: string;
  tone?: FsrDialogTone;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmFirst?: boolean;
  interactiveHelp?: boolean;
  trigger?: HTMLElement | null;
}

// 页面操作复用与性能调度“配置重制”一致的确认弹窗；原生 dialog 只保留给文件选择器。
const fsrDialogOpen = ref(false);
const fsrDialogKind = ref<FsrDialogKind>('message');
const fsrDialogInteractiveHelp = ref(false);
const fsrDialogTone = ref<FsrDialogTone>('info');
const fsrDialogTitle = ref('');
const fsrDialogDescription = ref('');
const fsrDialogConfirmLabel = ref('知道了');
const fsrDialogCancelLabel = ref('取消');
const fsrDialogConfirmFirst = ref(false);
const fsrDialogStyle = ref<Record<string, string>>({ position: 'fixed' });
const fsrDialogAbove = ref(false);
const fsrTriggerEl = ref<HTMLElement | null>(null);
const fsrPanelEl = ref<HTMLElement | null>(null);
const fsrDialogTriggerEl = ref<HTMLElement | null>(null);
const fsrMessageActionEl = ref<HTMLElement | null>(null);
const fsrConfirmEl = ref<HTMLElement | null>(null);
const fsrCancelEl = ref<HTMLElement | null>(null);
let fsrDialogResolve: ((value: boolean) => void) | null = null;

// OptiScaler 方案选择器：按钮只改变待提交方案，必须点击“确认方案并继续”才执行。
const optiPickerOpen = ref(false);
const optiPickerChoice = ref<OptiAction>('fsr');
const optiPickerStyle = ref<Record<string, string>>({ position: 'fixed' });
const optiPickerAbove = ref(false);
const optiPickerPanelEl = ref<HTMLElement | null>(null);
let optiPickerResolve: ((value: OptiAction | null) => void) | null = null;
const OPTI_BACKEND_CHOICES: OptiBackend[] = ['fsr', 'xess'];

function backendLabel(value: OptiBackend | null | undefined): string {
  return value === 'xess' ? 'XeSS' : value === 'fsr' ? 'FSR4' : '未知';
}

// 打开前尝试同步暂存登记；不关闭客户端或游戏进程。
async function onOpenOptiConsole() {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  errMsg.value = '';
  statusMsg.value = '';
  try {
    const installed = await optiConsoleInstalled();
    if (!permit.current()) return;
    if (!installed) {
      const goDownload = await showFsrConfirm(
        '未找到 OPT 客户端',
        `未检测到 ${OPTISCALER_CLIENT_EXE}。\n请前往 GitHub 下载 OptiscalerClient，并把文件复制到 ${OPTISCALER_CLIENT_DIR}\\ 后重试。`,
        '打开下载页',
        '知道了',
        true,
      );
      if (goDownload) {
        if (await shell.open(OPTISCALER_CLIENT_URL, permit) !== true && permit.current())
          errMsg.value = '无法打开下载页。';
      }
      return;
    }
    statusMsg.value = '正在低速补齐游戏库，完成后打开 OPT 客户端…';
    const notice = await openOptiConsole();
    if (!permit.current()) return;
    statusMsg.value = `已打开 OPT 客户端。${notice ? `\n${notice}` : ''}`;
  } catch (e) {
    if (!permit.current()) return;
    statusMsg.value = '';
    errMsg.value = 'OPT 客户端打开失败：' + (e as Error).message;
  } finally {
    focusFsrTrigger();
  }
}
const fsrDialogIcon = computed(() => {
  if (fsrDialogTone.value === 'error') return 'warning';
  if (fsrDialogTone.value === 'success') return 'check';
  return 'bolt';
});

function focusFsrTrigger(trigger = fsrTriggerEl.value) {
  nextTick(() => {
    if (!quickPageActive || !trigger || trigger.hasAttribute('disabled')) return;
    focusGamepadElement(trigger);
  });
}

function positionFsrDialog() {
  const trigger = fsrDialogTriggerEl.value;
  const placement = getOptiDialogPlacement(trigger, fsrPanelEl.value);
  fsrDialogAbove.value = placement.above;
  fsrDialogStyle.value = placement.style;
}

function positionOptiPicker() {
  const trigger = fsrTriggerEl.value;
  const placement = getOptiDialogPlacement(trigger, optiPickerPanelEl.value);
  optiPickerAbove.value = placement.above;
  optiPickerStyle.value = placement.style;
}

function resizeOptiDialogs(): void {
  if (!fsrDialogOpen.value && !optiPickerOpen.value) return;
  if (fsrDialogOpen.value) positionFsrDialog();
  if (optiPickerOpen.value) positionOptiPicker();
  nextTick(() => {
    if (fsrDialogOpen.value) positionFsrDialog();
    if (optiPickerOpen.value) positionOptiPicker();
  });
}

const optiPickerFeedback = createPopupKeyFeedback();
const fsrDialogFeedback = createPopupKeyFeedback();
let quickPageActive = true;
let quickPageEpoch = 0;
const fsrDialogSaving = ref(false);
const fsrDialogGeneration = ref(0);
let fsrDialogAccept: FsrDialogOptions['accept'];

function ownsFsrDialog(target?: EventTarget | null): boolean {
  const panel = fsrPanelEl.value;
  return !!(quickPageActive && fsrDialogOpen.value && panel?.isConnected && panel === topGamepadModal(document) &&
    (target === undefined || (target instanceof HTMLElement && panel.contains(target) && isControlAvailable(target) &&
      (target === panel || gamepadTargetInCurrentLayer(target, panel)))));
}

function retireFsrPanel() {
  const panel = fsrPanelEl.value;
  if (panel) {
    panel.inert = true;
    panel.removeAttribute('data-gp-modal');
  }
  return panel;
}

function showOptiBackendPicker(): Promise<OptiAction | null> {
  if (!quickPageActive) return Promise.resolve(null);
  if (optiPickerResolve) optiPickerResolve(null);
  optiPickerChoice.value = 'fsr';
  positionOptiPicker();
  optiPickerOpen.value = true;
  const power = captureKeyFeedbackPower();
  return new Promise<OptiAction | null>((resolve) => {
    optiPickerResolve = resolve;
    void nextTick(() => {
      if (!quickPageActive || optiPickerResolve !== resolve) return;
      positionOptiPicker();
      focusGamepadElement(optiPickerPanelEl.value?.querySelector<HTMLElement>('.opti-option-btn') ?? null);
      optiPickerFeedback.show(optiPickerPanelEl.value, power);
    });
  });
}

function closeOptiBackendPicker(value: OptiAction | null, userDismissed = true) {
  if (!optiPickerOpen.value && !optiPickerResolve) return;
  optiPickerFeedback.close(userDismissed && quickPageActive);
  optiPickerOpen.value = false;
  const resolve = optiPickerResolve;
  optiPickerResolve = null;
  resolve?.(value);
  focusFsrTrigger();
}

function openFsrDialog(options: FsrDialogOptions): Promise<boolean> {
  if (!quickPageActive) return Promise.resolve(false);
  if (fsrDialogResolve) {
    fsrDialogFeedback.close(false);
    retireFsrPanel();
    fsrDialogResolve(false);
  }
  const generation = ++fsrDialogGeneration.value;
  fsrDialogSaving.value = false;
  fsrDialogKind.value = options.kind;
  fsrDialogInteractiveHelp.value = options.interactiveHelp === true;
  if (options.kind !== 'confirm' && !fsrDialogInteractiveHelp.value) fsrDialogFeedback.close(false);
  fsrDialogTone.value = options.tone || 'info';
  fsrDialogTitle.value = options.title;
  fsrDialogDescription.value = options.description;
  fsrDialogConfirmLabel.value = options.confirmLabel || (options.kind === 'message' ? '知道了' : '确认');
  fsrDialogCancelLabel.value = options.cancelLabel || '取消';
  fsrDialogConfirmFirst.value = options.confirmFirst === true;
  fsrDialogTriggerEl.value = options.trigger || fsrTriggerEl.value;
  positionFsrDialog();
  fsrDialogOpen.value = true;
  fsrDialogAccept = options.accept;
  const power = options.feedbackOrigin === undefined ? captureKeyFeedbackPower() : options.feedbackOrigin;
  return new Promise<boolean>((resolve) => {
    fsrDialogResolve = resolve;
    void nextTick(() => {
      if (fsrDialogResolve !== resolve || generation !== fsrDialogGeneration.value || !ownsFsrDialog()) return;
      positionFsrDialog();
      const target = fsrDialogKind.value === 'confirm'
        ? (fsrDialogConfirmFirst.value ? fsrConfirmEl.value : fsrCancelEl.value)
        : fsrMessageActionEl.value;
      focusGamepadElement(target);
      // A passive operation result must not produce a new cue.
      if (options.kind === 'confirm' || options.interactiveHelp) fsrDialogFeedback.show(fsrPanelEl.value, power);
    });
  });
}

function closeFsrDialog(result: boolean, userDismissed = true, origin?: KeyFeedbackScope | null) {
  if (!fsrDialogOpen.value && !fsrDialogResolve) return;
  fsrDialogFeedback.close(userDismissed && ownsFsrDialog(), origin);
  const generation = ++fsrDialogGeneration.value;
  const panel = retireFsrPanel();
  const trigger = fsrDialogTriggerEl.value;
  fsrDialogOpen.value = false;
  fsrDialogAccept = undefined;
  fsrDialogSaving.value = false;
  const resolve = fsrDialogResolve;
  fsrDialogResolve = null;
  resolve?.(result);
  void nextTick(() => {
    const focused = document.activeElement;
    if (quickPageActive && generation === fsrDialogGeneration.value && trigger && isControlAvailable(trigger) &&
        gamepadTargetInCurrentLayer(trigger) && (focused === document.body || focused === trigger || panel?.contains(focused))) {
      focusGamepadElement(trigger);
    }
  });
}

function cancelFsrDialog(origin: KeyFeedbackScope | null, target?: EventTarget | null) {
  if (!fsrDialogSaving.value && ownsFsrDialog(target)) closeFsrDialog(false, true, origin);
}

async function confirmFsrDialog(event: MouseEvent) {
  const panel = fsrPanelEl.value;
  if (!panel || fsrDialogSaving.value || !ownsFsrDialog(event.currentTarget)) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const accept = fsrDialogAccept;
  if (!accept) { closeFsrDialog(true, true, origin); return; }
  const owner = fsrDialogResolve;
  fsrDialogSaving.value = true;
  try {
    if (await accept(origin, panel) && fsrDialogResolve === owner) closeFsrDialog(true, false, null);
  } finally {
    if (fsrDialogResolve === owner) {
      fsrDialogSaving.value = false;
      void nextTick(() => {
        const focused = document.activeElement;
        if (fsrDialogResolve === owner && ownsFsrDialog() && (focused === document.body || panel.contains(focused))) {
          focusGamepadElement(fsrCancelEl.value);
        }
      });
    }
  }
}

function onFsrDialogPointer(e: PointerEvent) {
  if (!fsrDialogOpen.value && !optiPickerOpen.value) return;
  const target = e.target as Node;
  if (fsrPanelEl.value?.contains(target)) return;
  if (optiPickerPanelEl.value?.contains(target)) return;
  if (optiPickerOpen.value) {
    closeOptiBackendPicker(null);
    return;
  }
  cancelFsrDialog(captureKeyFeedbackActivationPower(e));
}

function showFsrMessage(title: string, description: string, tone: FsrDialogTone = 'info', interactiveHelp = false): Promise<boolean> {
  return openFsrDialog({ kind: 'message', title, description, tone, interactiveHelp });
}

function showFsrConfirm(
  title: string,
  description: string,
  confirmLabel = '确认',
  cancelLabel = '取消',
  confirmFirst = false,
): Promise<boolean> {
  return openFsrDialog({
    kind: 'confirm',
    title,
    description,
    tone: 'info',
    confirmLabel,
    cancelLabel,
    confirmFirst,
  });
}

const displayModes = ref<DisplayMode[]>([]);
const displayCurrent = ref('');
const displayBusy = ref(false);
const scaleBusy = ref(false);
const scalePct = ref(100);
const scaleOptions = [100, 125, 150, 175, 200, 225, 250, 300].map((value) => ({
  value,
  label: `${value}%`,
}));
const currentDisplayMode = computed(() => displayModes.value.find((m) => m.id === displayCurrent.value) || null);
const displayModesByDirection = computed(() => {
  const current = currentDisplayMode.value;
  return current ? displayModes.value.filter((mode) => mode.orientation === current.orientation) : [];
});
function displayResolutionKey(mode: Pick<DisplayMode, 'width' | 'height'>): string {
  return `${mode.width}x${mode.height}`;
}
const displayModesByResolution = computed(() => {
  const groups = new Map<string, DisplayMode[]>();
  for (const mode of displayModesByDirection.value) {
    const key = displayResolutionKey(mode);
    const group = groups.get(key) || [];
    group.push(mode);
    groups.set(key, group);
  }
  return groups;
});
const displayResolutionOptions = computed(() => Array.from(displayModesByResolution.value.entries())
  .map(([value, modes]) => ({
    value,
    label: `${modes[0].width} × ${modes[0].height}`,
  }))
  .sort((a, b) => {
    const [aw, ah] = a.value.split('x').map(Number);
    const [bw, bh] = b.value.split('x').map(Number);
    return aw - bw || ah - bh;
  }));
const displayResolution = computed(() => {
  const current = currentDisplayMode.value;
  return current ? displayResolutionKey(current) : '';
});
const displayRefreshModes = computed(() => displayModesByResolution.value.get(displayResolution.value) || []);
const displayRefreshOptions = computed(() => Array.from(new Map(
  displayRefreshModes.value.map((mode) => [mode.refresh, mode]),
).entries())
  .map(([value]) => ({ value, label: `${value}Hz` }))
  .sort((a, b) => Number(a.value) - Number(b.value)));
const displayRefresh = computed(() => currentDisplayMode.value?.refresh || '');

function chooseDisplayMode(modes: DisplayMode[], preferredRefresh: number): DisplayMode | null {
  if (modes.length === 0) return null;
  return [...modes].sort((a, b) => {
    return Math.abs(a.refresh - preferredRefresh) - Math.abs(b.refresh - preferredRefresh)
      || a.refresh - b.refresh;
  })[0];
}

function modeForResolution(key: string): DisplayMode | null {
  const modes = displayModesByResolution.value.get(key) || [];
  const current = currentDisplayMode.value;
  return chooseDisplayMode(modes, current?.refresh || 60);
}

function modeForRefresh(refresh: number): DisplayMode | null {
  const modes = displayRefreshModes.value.filter((mode) => mode.refresh === refresh);
  return chooseDisplayMode(modes, refresh);
}
const displayTopology = ref<DisplayTopology | null>(null);
const displayTopologyOptions: Array<{ value: DisplayTopology; label: string; detail: string }> = [
  { value: 'internal', label: '仅显示 1', detail: '关闭外接显示器' },
  { value: 'external', label: '仅显示 2', detail: '只使用外接显示器' },
  { value: 'clone', label: '复制', detail: '两个屏幕显示相同内容' },
  { value: 'extend', label: '扩展', detail: '扩展桌面到两个屏幕' },
];

let displayEpoch = 0;
const displayPowerKey = ref<string>();
let stopDisplayPower: (() => void) | undefined;
function liveDisplayPowerKey() {
  const power = getSharedPowerLifecycle();
  if (power?.known !== true || power.scopeReadbackPending || power.publicationRevision === undefined) return undefined;
  const key = sharedPowerOperationKey(power);
  return key === undefined ? undefined : `${key}:${power.publicationRevision}`;
}
const displayPageReady = () => quickPageActive && (!isNativeRuntime ||
  (displayPowerKey.value !== undefined && liveDisplayPowerKey() === displayPowerKey.value));
const displayPageCurrent = (epoch: number) => displayPageReady() && epoch === displayEpoch;

function createPageRefreshLane(busy: { value: boolean }, refresh: () => Promise<void>) {
  let busyEpoch: number | undefined;
  let pendingRefreshEpoch: number | undefined;
  return {
    begin(epoch: number) {
      busyEpoch = epoch;
      busy.value = true;
    },
    finish() {
      const refreshEpoch = pendingRefreshEpoch;
      pendingRefreshEpoch = undefined;
      busyEpoch = undefined;
      busy.value = false;
      if (refreshEpoch !== undefined && displayPageCurrent(refreshEpoch)) void refresh();
    },
    activate() {
      // Keep one read for the latest entry. Never overlap or replay a write.
      if (!displayPageReady()) return;
      if (!busy.value) void refresh();
      else if (busyEpoch !== displayEpoch) pendingRefreshEpoch = displayEpoch;
    },
  };
}
const scaleLane = createPageRefreshLane(scaleBusy, refreshScale);
const displayLane = createPageRefreshLane(displayBusy, refreshDisplayModes);

function startDisplayPower() {
  if (!isNativeRuntime) { displayLane.activate(); scaleLane.activate(); return; }
  if (stopDisplayPower) return;
  stopDisplayPower = onSharedPowerLifecycle(() => {
    const next = liveDisplayPowerKey();
    if (next === displayPowerKey.value) return;
    displayPowerKey.value = next;
    ++displayEpoch;
    displayModesRead = undefined;
    displayTopology.value = null; // The previous request is not current topology readback.
    displayLane.activate();
    scaleLane.activate();
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
}

function retireDisplayPower() {
  ++displayEpoch;
  displayPowerKey.value = undefined;
  stopDisplayPower?.();
  stopDisplayPower = undefined;
}

async function readScale(epoch: number) {
  if (!displayPageCurrent(epoch)) return;
  try {
    const v = await registry.read('HKCU', 'Control Panel\\Desktop', 'LogPixels');
    if (!displayPageCurrent(epoch)) return;
    const raw = Number(v) || 96;
    scalePct.value = scaleOptions.reduce((best, option) =>
      Math.abs(option.value * 96 / 100 - raw) < Math.abs(best * 96 / 100 - raw) ? option.value : best,
    100);
  } catch {
    if (displayPageCurrent(epoch)) scalePct.value = 100;
  }
}

async function refreshScale() {
  if (scaleBusy.value || !displayPageReady()) return;
  const epoch = displayEpoch;
  scaleLane.begin(epoch);
  try { await readScale(epoch); }
  finally { scaleLane.finish(); }
}

async function applyScale(value: string | number, accepted: () => void) {
  const pct = Number(value);
  if (!displayPageReady() || scaleBusy.value || pct === scalePct.value || !scaleOptions.some((option) => option.value === pct)) return;
  const epoch = displayEpoch;
  let saved = false;
  scaleLane.begin(epoch);
  errMsg.value = '';
  statusMsg.value = '';
  try {
    if (!await display.setScale(pct)) throw new Error('注册表写入未确认');
    if (!displayPageCurrent(epoch)) return;
    scalePct.value = pct;
    saved = true;
    statusMsg.value = `Windows缩放已设置为 ${pct}%，注销或重启后完全生效`;
  } catch (e) {
    if (displayPageCurrent(epoch)) {
      errMsg.value = 'Windows缩放设置失败：' + (e as Error).message;
      await readScale(epoch);
    }
  } finally {
    scaleLane.finish();
  }
  if (saved) {
    await nextTick();
    if (displayPageCurrent(epoch) && !scaleBusy.value && scalePct.value === pct) accepted();
  }
}

let displayModesRead: { powerCurrent: () => boolean; powerPublicationRevision: number } | undefined;
async function readDisplayModes(epoch = displayEpoch) {
  if (!displayPageCurrent(epoch)) return false;
  try {
    const r = await display.getModes();
    if (!displayPageCurrent(epoch) || !r.powerCurrent()) return false;
    displayModesRead = r;
    displayModes.value = Array.isArray(r.modes) ? r.modes : [];
    displayCurrent.value = r.current || '';
    return r.known === true && !!currentDisplayMode.value;
  } catch (e) {
    if (displayPageCurrent(epoch)) errMsg.value = '读取当前显示器分辨率失败：' + (e as Error).message;
    return false;
  }
}

async function refreshDisplayModes(event?: MouseEvent) {
  if (displayBusy.value || !displayPageReady()) return;
  const confirm = event && captureKeyFeedbackAction(event);
  const epoch = displayEpoch;
  displayLane.begin(epoch);
  try {
    if (await readDisplayModes(epoch) && displayPageCurrent(epoch) && displayModesRead?.powerCurrent()) confirm?.();
  } finally {
    displayLane.finish();
  }
}

const musicScanBusy = ref(false);
function runMusicAction(event: MouseEvent, action: (accepted?: () => void) => void | Promise<void>) {
  if (!quickPageActive) return;
  const confirm = captureKeyFeedbackAction(event), epoch = quickPageEpoch;
  return action(confirm && (() => {
    if (quickPageActive && epoch === quickPageEpoch) confirm();
  }));
}

async function rescanMusic(event: MouseEvent) {
  if (musicScanBusy.value || busy.value || !hasFolder.value || !quickPageActive) return;
  const confirm = captureKeyFeedbackAction(event), epoch = quickPageEpoch;
  musicScanBusy.value = true;
  try {
    if (await scanFolder() && quickPageActive && epoch === quickPageEpoch) confirm?.();
  } finally { musicScanBusy.value = false; }
}

async function applyDisplayMode(selected: DisplayMode | null, fields: readonly ('resolution' | 'hz')[], accepted: () => void) {
  if (!selected || displayBusy.value || !displayPageReady()) return;
  const observed = displayModesRead;
  if (!observed?.powerCurrent()) { errMsg.value = '显示档位已过期，请刷新后再切换'; return; }
  const current = currentDisplayMode.value;
  if (!current || selected.orientation !== current.orientation) {
    errMsg.value = '当前屏幕方向未确认或已变化';
    return;
  }
  if (selected.id === current.id) return;
  const epoch = displayEpoch;
  let saved = false;
  displayLane.begin(epoch);
  errMsg.value = '';
  try {
    statusMsg.value = '';
    const applied = await display.setMode(selected, { fields, keepResolution: !fields.includes('resolution'),
      modesPublicationRevision: observed.powerPublicationRevision });
    if (applied.ok !== true || applied.id !== selected.id || applied.width !== selected.width || applied.height !== selected.height || applied.refresh !== selected.refresh || applied.orientation !== selected.orientation)
      throw new Error('当前显示器实际回读尚未确认');
    if (!displayPageCurrent(epoch) || !observed.powerCurrent()) return;
    displayCurrent.value = applied.id;
    statusMsg.value = `已切换当前显示器：${applied.width} × ${applied.height} · ${applied.refresh}Hz`;
    if (applied.preferenceSaved !== true) errMsg.value = applied.preferenceReason || '显示模式已生效，但开机全局偏好未保存';
    saved = applied.changed === true && applied.preferenceSaved === true;
  } catch (e) {
    if (displayPageCurrent(epoch) && observed.powerCurrent()) {
      errMsg.value = '分辨率切换失败：' + (e as Error).message;
      if (observed.powerCurrent()) await readDisplayModes(epoch);
    }
  } finally {
    displayLane.finish();
  }
  if (saved) {
    await nextTick();
    if (displayPageCurrent(epoch) && !displayBusy.value && observed.powerCurrent() && displayCurrent.value === selected.id) accepted();
  }
}

function applyDisplayResolution(value: string | number, accepted: () => void) {
  return applyDisplayMode(modeForResolution(String(value)), ['resolution'], accepted);
}

function applyDisplayRefresh(value: string | number, accepted: () => void) {
  const refresh = Number(value);
  if (!Number.isFinite(refresh)) return;
  return applyDisplayMode(modeForRefresh(refresh), ['hz'], accepted);
}

async function applyDisplayTopology(topology: DisplayTopology, event: MouseEvent) {
  if (displayBusy.value || !displayPageReady()) return;
  const epoch = displayEpoch, origin = captureKeyFeedbackPopupActivation(event), target = event.currentTarget as HTMLElement;
  const changed = displayTopology.value !== topology;
  displayLane.begin(epoch);
  errMsg.value = '';
  statusMsg.value = '';
  try {
    if (await display.setTopology(topology) !== true) throw new Error('系统未确认接收切换请求');
    if (!displayPageCurrent(epoch)) return;
    displayTopology.value = topology;
    const label = displayTopologyOptions.find((o) => o.value === topology)?.label || topology;
    statusMsg.value = `已请求切换显示器模式：${label}`;
  } catch (e) {
    if (displayPageCurrent(epoch)) errMsg.value = '显示器切换失败：' + (e as Error).message;
    return;
  } finally {
    displayLane.finish();
  }
  if (!changed || !origin) return;
  await nextTick();
  if (!displayPageCurrent(epoch) || displayBusy.value || displayTopology.value !== topology ||
      !target.isConnected || !isControlAvailable(target)) return;
  const modal = topGamepadModal(document);
  if (!modal || modal.contains(target)) sendKeyFeedback('DefaultOk', target, origin);
}

const game = ref<DetectedGame | null>(null);

// ── 全局游戏状态订阅：页面激活期间跟随游戏退出/切换自动更新 ──
let unsubGame: (() => void) | null = null;

// 全局状态变化 → 同步本页（游戏退出时自动归零，不再需要手动刷新）
function applyGameStatus(g: DetectedGame | null) {
  const previous = game.value;
  const targetChanged = !!previous && (!g || previous.pid !== g.pid || previous.processCreated !== g.processCreated);
  if (targetChanged && activeSpeed.value !== null && previous) {
    // 游戏切换时尽力解除旧目标；变速链路只按旧 PID 操作。
    void clearGameSpeed(previous.pid, 'target-change').catch(() => {});
  }
  if (!g || targetChanged) activeSpeed.value = null;
  game.value = g;
  if (!g) {
    // 游戏已退出：变速目标一并归零
    activeSpeed.value = null;
    return;
  }
}

// ── 游戏加速状态 ──
const speedBusy = ref(false);
const activeSpeed = ref<number | null>(null); // 当前生效的倍率，null=未加速

async function onSpeedApply(factor: number) {
  if (factor === 1) { await onSpeedOff(); return; }
  if (!quickPageActive) return;
  errMsg.value = '';
  statusMsg.value = '';
  if (!game.value) {
    errMsg.value = '请先刷新识别当前游戏，再加速。';
    return;
  }
  const target = { ...game.value }, epoch = quickPageEpoch;
  const admission = captureSpeedActionAdmission(() => quickPageActive && epoch === quickPageEpoch && isCurrentGameTarget(target));
  if (!admission) return;
  const release = tryAcquireQuickAction('quickapp-speed');
  if (!release) { errMsg.value = '已有其它快捷操作正在执行，请稍候。'; return; }
  speedBusy.value = true;
  try {
    if (isMinecraftTarget(target)) {
      activeSpeed.value = null;
      statusMsg.value = `${detectedGameName(target) || target.name} 暂不支持安全变速，已保持 1×`;
      return;
    }
    const r = await applyGameSpeed(target.pid, factor, target, 'user-factor', admission);
    if (!admission.current()) return;
    if (r.skipped) {
      activeSpeed.value = null;
      statusMsg.value = r.reason === 'bridge_conflict'
        ? '检测到独立 OpenSpeedy 正在运行，为避免管道冲突已保持 1×'
        : `${detectedGameName(target) || target.name} 暂不支持安全变速，已保持 1×`;
    } else if (r.ok) {
      activeSpeed.value = factor;
      statusMsg.value = `已对 ${detectedGameName(target) || target.name} 应用 ${factor}× 变速`;
    } else {
      activeSpeed.value = null;
      if (r.safeFallback) {
        statusMsg.value = '变速执行失败，已自动回退并保持 1×';
      } else {
        errMsg.value = '变速失败：' + (r.msgs.join('; ') || '未知错误');
      }
    }
  } catch (e) {
    if (!admission.current()) return;
    activeSpeed.value = null;
    statusMsg.value = '变速执行异常，未继续改变速度；当前按 1× 处理';
  } finally {
    speedBusy.value = false;
    release();
  }
}

async function onSpeedOff() {
  if (!quickPageActive) return;
  errMsg.value = '';
  statusMsg.value = '';
  if (!game.value) {
    errMsg.value = '没有可关闭的加速目标。';
    return;
  }
  if (isMinecraftTarget(game.value)) {
    activeSpeed.value = null;
    statusMsg.value = 'Minecraft 未执行变速，保持 1×';
    return;
  }
  const target = { ...game.value }, epoch = quickPageEpoch;
  const admission = captureSpeedActionAdmission(() => quickPageActive && epoch === quickPageEpoch && isCurrentGameTarget(target));
  if (!admission) return;
  const release = tryAcquireQuickAction('quickapp-speed-reset');
  if (!release) { errMsg.value = '已有其它快捷操作正在执行，请稍候。'; return; }
  speedBusy.value = true;
  try {
    const r = await clearGameSpeed(target.pid, 'user-reset', admission);
    if (!admission.current()) return;
    if (r.ok) {
      activeSpeed.value = null;
      statusMsg.value = '已关闭变速，恢复原始速度。';
    } else if (r.safeFallback) {
      activeSpeed.value = null;
      statusMsg.value = '关闭变速时出现异常，但已强制回退到 1×';
    } else {
      errMsg.value = '关闭变速失败：' + (r.msgs.join('; ') || '未知错误');
    }
  } catch (e) {
    if (admission.current()) errMsg.value = '关闭变速失败：' + (e as Error).message;
  } finally {
    speedBusy.value = false;
    release();
  }
}


async function onLaunchLs() {
  const permit = captureSharedPowerPublicationPermit();
  if (!quickPageActive || !permit) return;
  const epoch = quickPageEpoch;
  const ownsAction = () => quickPageActive && epoch === quickPageEpoch && permit.current();
  const release = tryAcquireQuickAction('quickapp-lossless');
  if (!release) { errMsg.value = '已有其它快捷操作正在执行，请稍候。'; return; }
  errMsg.value = '';
  statusMsg.value = '';
  if (!game.value) {
    errMsg.value = '请先刷新识别当前游戏，再一键插帧。';
    release();
    return;
  }
  busy.value = true;
  const target = { ...game.value };
  try {
    const checkpoint = Object.assign(() => {
      if (!ownsAction()) throw new Error('快捷操作会话已变化，请重新操作');
      if (!isCurrentGameTarget(target)) throw new Error('游戏目标已变化或暂未确认，请刷新后重试。');
    }, { permit });
    checkpoint();
    const result = await setLosslessScalingEnabled(target.path, true, checkpoint, target);
    checkpoint();
    statusMsg.value = result.notice;
  } catch (e) {
    if (ownsAction() && isCurrentGameTarget(target)) errMsg.value = '插帧失败：' + (e as Error).message;
  } finally {
    busy.value = false;
    release();
  }
}

// ── 当前游戏 OptiScaler 安装/卸载 ──
// 当前游戏、PID 和路径来自同一次强制识别；关闭后只检查原 PID 是否消失，
// 不重新识别游戏，避免把新启动的进程误当成刚才的目标。
async function onOptiScalerCurrent() {
  if (busy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  const epoch = quickPageEpoch;
  const ownsAction = () => quickPageActive && epoch === quickPageEpoch && permit?.current() === true;
  const release = tryAcquireQuickAction('quickapp-fsr');
  if (!release) { errMsg.value = '已有其它快捷操作正在执行，请稍候。'; return; }
  errMsg.value = '';
  statusMsg.value = '';
  // 从方案选择开始锁定按钮，避免并发安装/卸载事务。
  busy.value = true;

  try {
    const picked = await showOptiBackendPicker();
    if (!picked) { statusMsg.value = '已取消 OptiScaler 操作。'; return; }
    if (picked === 'client') { await onOpenOptiConsole(); return; }
    if (picked === 'help') { await showFsrMessage('反作弊离线使用说明', OPTI_OFFLINE_GUIDE, 'info', true); return; }
    if (!permit || !ownsAction()) return;
    const power = captureTaskBatchPower(undefined, undefined, { wire: permit.wire, current: ownsAction });
    // A button click must use a fresh detection result. refreshGameStatus may
    // intentionally retain the last shared state after a transient poll error;
    // that is useful for the page, but unsafe for a destructive file operation.
    const current = await detectGame(true).catch((e) => {
      if (ownsAction()) errMsg.value = '识别当前游戏失败：' + (e as Error).message;
      return null;
    });
    if (!ownsAction()) return;
    let gamePath = current?.path?.trim() || '';
    let gamePid = Number(current?.pid) || 0;
    let gameName = current ? (detectedGameName(current) || basename(gamePath)) : '';
    if (!current || gamePid <= 0 || !gamePath || !/\.exe$/i.test(gamePath)) {
      errMsg.value = '';
      const chooseManual = await showFsrConfirm(
        '未识别到当前游戏',
        '请选择手动安装或卸载 OptiScaler（支持 FSR / XeSS）。',
        '手动选择',
        '按 B 取消',
        true,
      );
      if (!ownsAction()) return;
      if (!chooseManual) {
        statusMsg.value = '已取消 OptiScaler 操作。';
        return;
      }
      const picked = await dialog.openFile([
        { name: '可执行程序', extensions: ['exe'] },
      ], undefined, permit.wire).catch((e) => {
        if (ownsAction()) errMsg.value = '打开程序选择器失败：' + (e as Error).message;
        return null;
      });
      if (!ownsAction()) return;
      if (!picked) {
        if (!errMsg.value) statusMsg.value = '已取消 OptiScaler 操作。';
        return;
      }
      gamePath = picked.trim();
      gamePid = 0;
      if (!gamePath || !/\.exe$/i.test(gamePath)) {
        errMsg.value = '请选择 exe 可执行程序。';
        return;
      }
      errMsg.value = '';
      gameName = basename(gamePath);
    }
    const uninstall = picked === 'uninstall';
    const action = uninstall ? '卸载并还原' : '安装';
    const selectedBackend: OptiBackend | 'auto' = uninstall ? 'auto' : picked as OptiBackend;
    const selectedBackendLabel = selectedBackend === 'auto' ? '当前配置' : backendLabel(selectedBackend);

    let antiCheatAcknowledged = false;
    if (!uninstall) {
      const preflight = await optiscalerAnalyze(gamePath, { wire: permit.wire, current: ownsAction });
      if (!ownsAction()) return;
      if (!preflight.ok || !preflight.scanComplete || !preflight.availableBackends?.includes(selectedBackend as OptiBackend)) {
        throw new Error(preflight.missing?.join('；') || '分析未通过或所选模式缺少缓存，请检查文件/控制器版本。');
      }
      if (preflight.antiCheat) {
        const accepted = await showFsrConfirm('检测到反作弊：仅允许风险确认后的文件导入',
          optiAntiCheatWarning(gameName), '我了解风险，仍然导入', '取消');
        if (!accepted) { statusMsg.value = '已取消导入，游戏文件未修改。'; return; }
        antiCheatAcknowledged = true;
      }
    }
    const restartPower = !uninstall && !antiCheatAcknowledged ? power : undefined;
    if (current && gamePid > 0) {
      const terminate = await showFsrConfirm(
        '需要结束当前游戏',
        `「${gameName}」正在运行，${action}前必须结束游戏并释放文件。\n是否立即结束当前游戏？`,
        '结束游戏并继续',
      );
      if (!ownsAction()) return;
      if (!terminate) {
        statusMsg.value = `已取消${action}，游戏未结束。`;
        return;
      }

      statusMsg.value = `正在结束 ${gameName}…`;
      power.check();
      const closed = await closeGame(gamePid, gameName, current.processCreated, current, power);
      if (!ownsAction()) return;
      if (!closed.ok) {
        errMsg.value = '关闭游戏失败：' + (closed.msgs?.join('；') || '未知错误');
        await showFsrMessage('OptiScaler 操作失败', errMsg.value, 'error');
        return;
      }
      const exited = await waitForProcessExit(gamePid, current.processCreated, power);
      power.check();
      if (!exited) {
        errMsg.value = `已发送结束命令，但原游戏 PID ${gamePid} 仍在运行，已终止${action}。`;
        await showFsrMessage('OptiScaler 操作失败', errMsg.value, 'error');
        return;
      }
    }
    // 这里只清除显示状态，不触发第二次识别；安装目标仍是上面保存的路径。
    if (gamePid > 0 && game.value?.pid === gamePid) game.value = null;

    statusMsg.value = `${action}中，请稍候…`;
    power.check();
    const result = await oneClickOptiScaler(gamePath, uninstall, selectedBackend, { acknowledgeAntiCheatRisk: antiCheatAcknowledged, power, linkClient: getUiSetting('steamOptiClientLink') });
    if (!ownsAction()) return;
    if (!result.ok) {
      errMsg.value = `${action}失败：${result.msgs?.join('；') || '未知错误'}`;
      await showFsrMessage(`OptiScaler ${action}失败`, errMsg.value, 'error');
      return;
    }

    power.check();
    let detail = uninstall
      ? `已卸载当前游戏的 OptiScaler。${result.restored ? `\n还原 ${result.restored} 个原文件。` : ''}${result.removed ? `\n清理 ${result.removed} 个文件。` : ''}`
      : `已为当前游戏安装 OptiScaler（${result.backend ? backendLabel(result.backend) : selectedBackendLabel}）。${result.written ? `\n写入 ${result.written} 个文件。` : ''}${result.version ? `\n版本：${result.version}` : ''}`;
    if (result.warnings?.length) detail += `\n${result.warnings.join('\n')}`;
    if (result.clientSyncMessage) detail += `\n${result.clientSyncMessage}`;
    if (antiCheatAcknowledged || result.antiCheat) detail += '\n未自动启动：请自行使用已确认的离线方式；未执行反作弊绕过。';
    statusMsg.value = detail.replace(/\n/g, '');
    await showFsrMessage(`OptiScaler ${action}成功`, detail, 'success');

    if (restartPower && optiMayOfferLaunch(antiCheatAcknowledged, result.antiCheat === true)) {
      restartPower.check();
      const restart = await showFsrConfirm(
        '是否重启游戏',
        `「${gameName}」已安装完成。\n是否现在启动游戏？`,
        '启动游戏',
      );
      if (!ownsAction()) return;
      if (restart) {
        try {
          if (!await executePowerScoped(gamePath, [], undefined, restartPower)) throw new Error('系统未接受启动请求');
          if (ownsAction()) statusMsg.value = `已启动：${gameName}`;
        } catch (e) {
          if (!ownsAction()) return;
          errMsg.value = '重启游戏失败：' + (e as Error).message;
          await showFsrMessage('重启游戏失败', errMsg.value, 'error');
        }
      } else {
        statusMsg.value = '已完成安装，未重启游戏。';
      }
    }
  } catch (e) {
    if (ownsAction()) errMsg.value = 'OptiScaler 操作失败：' + (e as Error).message;
    await showFsrMessage('OptiScaler 操作失败', errMsg.value, 'error').catch(() => {});
  } finally {
    busy.value = false;
    release();
    focusFsrTrigger();
  }
}

// ── 启动应用（图标形式，自动衍生）──
interface LaunchApp {
  name: string;
  path: string;
  // 允许未来版本或用户自行添加字段；读写时原样保留，避免升级丢数据。
  [key: string]: unknown;
}
const launchApps = ref<LaunchApp[]>([]);
const launchSection = ref<HTMLElement | null>(null);
const restoreLaunchAppsButton = ref<HTMLButtonElement | null>(null);
let launchAppsBaseline: unknown;
const launchBusy = ref(false);
const launchAppsReady = ref(false);
const menuOpen = ref(false);
const menuStyle = ref<Record<string, string>>({ position: 'fixed' });
const menuAppIndex = ref(-1);
const menuTriggerEl = ref<HTMLElement | null>(null);
const LAUNCH_MENU_WIDTH = 220;
const LAUNCH_MENU_HEIGHT = 220;

import { uiText } from '@/locale/render';
const DEFAULT_LAUNCH_APPS = createDefaultQuickApps().apps;
function launchDisplayName(app: LaunchApp) {
  return DEFAULT_LAUNCH_APPS.some(item => item.path === app.path && item.name === app.name)
    ? uiText(app.name) : app.name.replace(/\.exe$/i, '');
}

function launchIconKind(app: LaunchApp) {
  return quickAppIconKind(app);
}

function launchIconVariant(app: LaunchApp) {
  return quickAppIconVariant(app);
}

function normalizeLaunchApp(value: unknown): LaunchApp | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const path = typeof item.path === 'string' ? item.path.trim() : '';
  if (!path) return null;
  const name = typeof item.name === 'string' && item.name.trim()
    ? item.name
    : basename(path);
  // 展开原对象，保留用户/未来版本字段，只规范 name/path。
  return { ...item, name, path };
}

async function loadLaunchApps(): Promise<boolean> {
  if (launchBusy.value) return false;
  launchBusy.value = true;
  errMsg.value = '';
  statusMsg.value = '';
  try {
    const quickApps = await readSettingsSection<any>('quickApps');
    if (getSettingsRecoveryState().status !== 'ready') throw new Error('当前配置读取尚未确认，请保留原配置并重试');
    const parsed: unknown = quickApps.apps;
    const items = Array.isArray(parsed) ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).apps)
        ? (parsed as any).apps : null;
    if (!items) throw new Error('应用列表格式无效，请保留配置文件并重试');
    launchAppsBaseline = parsed;
    launchApps.value = items
      .map(normalizeLaunchApp)
      .filter((app): app is LaunchApp => app !== null);
    launchAppsReady.value = true;
    return true;
  } catch (e) {
    // Keep the previous list, and never treat a failed read as a saved empty list.
    launchAppsReady.value = false;
    errMsg.value = '读取自定义应用失败：' + (e as Error).message;
    return false;
  } finally {
    launchBusy.value = false;
  }
}

async function retryLaunchApps(event: MouseEvent) {
  const trigger = event.currentTarget;
  if (!quickPageActive || launchBusy.value || launchAppsReady.value || !(trigger instanceof HTMLElement) ||
      !isControlAvailable(trigger) || topGamepadModal(document)) return;
  const epoch = quickPageEpoch, origin = captureKeyFeedbackPopupActivation(event);
  const wasFocused = document.activeElement === trigger;
  if (!await loadLaunchApps()) return;
  await nextTick();
  if (!quickPageActive || epoch !== quickPageEpoch || !launchAppsReady.value || launchBusy.value || topGamepadModal(document)) return;
  if (wasFocused && document.activeElement === document.body) focusGamepadElement(restoreLaunchAppsButton.value);
  confirmLaunchAction(epoch, origin);
}

async function saveLaunchApps(next: LaunchApp[], power: QuickAppListPower, isCurrent?: () => boolean): Promise<boolean | null> {
  try {
    // Own a JSON snapshot; neither live Vue proxies nor later edits may enter
    // the durable settings cache. Update the page only after native write ACK.
    const snapshot = JSON.parse(JSON.stringify(next)) as LaunchApp[];
    if (!await saveQuickAppList(launchAppsBaseline, snapshot, power, isCurrent) || !power.current() || (isCurrent && !isCurrent())) return null;
    launchAppsBaseline = snapshot;
    launchApps.value = snapshot;
    return true;
  } catch (e) {
    if (!power.current() || (isCurrent && !isCurrent())) return null;
    if (e instanceof QuickAppListChanged) launchAppsReady.value = false;
    statusMsg.value = '';
    errMsg.value = '保存自定义应用失败，修改未保存：' + (e as Error).message;
    return false;
  }
}

async function restoreDefaultLaunchApps(event: MouseEvent) {
  const trigger = event.currentTarget;
  if (!quickPageActive || launchBusy.value || !launchAppsReady.value || fsrDialogOpen.value || optiPickerOpen.value ||
      !(trigger instanceof HTMLElement) || !isControlAvailable(trigger) || !gamepadTargetInCurrentLayer(trigger)) return;
  const epoch = quickPageEpoch;
  const power = captureQuickAppListPower();
  if (!power) return;
  await openFsrDialog({
    kind: 'confirm',
    title: '确认恢复默认应用',
    description: '将用默认的 5 个应用替换当前自定义应用列表。是否恢复？',
    tone: 'error',
    confirmLabel: '确认恢复',
    cancelLabel: '取消',
    confirmFirst: false,
    trigger,
    feedbackOrigin: captureKeyFeedbackPopupActivation(event),
    async accept(origin, panel) {
      if (launchBusy.value || !launchAppsReady.value || !power.current()) return false;
      launchBusy.value = true;
      errMsg.value = '';
      statusMsg.value = '';
      try {
        const defaults = DEFAULT_LAUNCH_APPS.map((app) => ({ ...app }));
        const saved = await saveLaunchApps(defaults, power, () => quickPageActive && quickPageEpoch === epoch && fsrPanelEl.value === panel && ownsFsrDialog());
        if (saved === false) return false;
        if (saved) {
          statusMsg.value = '已恢复默认应用（5 个）';
          if (fsrPanelEl.value === panel && ownsFsrDialog()) confirmLaunchAction(epoch, origin, panel);
        }
        return true;
      } finally { launchBusy.value = false; }
    },
  });
}

function confirmLaunchAction(epoch: number, origin: KeyFeedbackScope | null, target = launchSection.value) {
  if (!origin || !quickPageActive || epoch !== quickPageEpoch || !target?.isConnected || !isControlAvailable(target)) return;
  const modal = topGamepadModal(document);
  if (!modal || modal.contains(target)) sendKeyFeedback('DefaultOk', target, origin);
}

async function addLaunchApp(event: MouseEvent) {
  const trigger = event.currentTarget;
  const section = launchSection.value;
  if (launchBusy.value || !(trigger instanceof HTMLElement) || !section) return;
  const epoch = quickPageEpoch;
  const power = captureQuickAppListPower();
  if (!power) return;
  const stillOwnsPicker = () => power.current() && quickPageActive && epoch === quickPageEpoch && launchAppsReady.value &&
    launchSection.value === section && section.contains(trigger) && isControlAvailable(section) &&
    !fsrDialogOpen.value && !optiPickerOpen.value && !menuOpen.value && gamepadTargetInCurrentLayer(trigger);
  if (!isControlAvailable(trigger) || !stillOwnsPicker()) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  launchBusy.value = true;
  errMsg.value = '';
  statusMsg.value = '';
  try {
    // Accept executables, shortcuts and scripts as before.
    const picked = await dialog.openFile([
      { name: '所有文件', extensions: ['*'] },
      { name: '可执行程序', extensions: ['exe'] },
      { name: '快捷方式', extensions: ['lnk'] },
      { name: '脚本/批处理', extensions: ['bat', 'cmd', 'ps1'] },
    ], undefined, { powerScope: power.powerScope, powerPublicationRevision: power.powerPublicationRevision });
    if (!picked || !stillOwnsPicker()) return;
    const name = basename(picked);
    const key = quickAppPathKey(picked);
    if (launchApps.value.some(app => quickAppPathKey(app.path) === key)) {
      errMsg.value = '该应用已在列表中。';
      return;
    }
    // Match the boot panel: a re-added path is not the same queued startup entry.
    if (await saveLaunchApps([...launchApps.value, { id: crypto.randomUUID(), name, path: picked }], power, stillOwnsPicker) && stillOwnsPicker()) {
      statusMsg.value = `已添加：${name}`;
      sendKeyFeedback('DefaultOk', trigger, origin);
    }
  } catch (e) {
    if (stillOwnsPicker()) errMsg.value = '添加自定义应用失败：' + (e as Error).message;
  } finally {
    launchBusy.value = false;
  }
}

const launchMenuEl = ref<HTMLElement | null>(null);
const launchMenuMaskEl = ref<HTMLElement | null>(null);
const launchMenuFeedback = createPopupKeyFeedback('menu');
const launchMenuGeneration = ref(0);

function ownsLaunchMenu(target?: EventTarget | null): boolean {
  const panel = launchMenuEl.value;
  return !!(quickPageActive && menuOpen.value && panel?.isConnected && panel === topGamepadModal(document) &&
    (target === undefined || (target instanceof HTMLElement && panel.contains(target) && isControlAvailable(target))));
}

function openMenu(index: number, event: MouseEvent) {
  if (!quickPageActive || menuOpen.value || launchBusy.value || !launchAppsReady.value || !launchApps.value[index]) return;
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!target || !isControlAvailable(target) || topGamepadModal(document)) return;
  menuAppIndex.value = index;
  menuTriggerEl.value = target;
  const rect = target.getBoundingClientRect();
  // 手柄 A 键/键盘触发 HTMLElement.click() 时，合成 MouseEvent 的 clientX/clientY 为 0。
  // 此时用启动卡片中心定位；真实鼠标/触摸点击仍优先使用事件坐标。
  const hasPointerPosition = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
    && (event.clientX !== 0 || event.clientY !== 0);
  const rawX = hasPointerPosition ? event.clientX : rect.left + rect.width / 2;
  const rawY = hasPointerPosition ? event.clientY : rect.top + rect.height / 2;
  // Treat the pointer as a tiny anchor. Shared placement keeps the full menu
  // above the bottom safe area when the card is near the taskbar.
  const anchor = new DOMRect(
    rawX - LAUNCH_MENU_WIDTH / 2,
    rawY - 1,
    LAUNCH_MENU_WIDTH,
    2,
  );
  menuStyle.value = getGamepadPopupPlacement(
    anchor,
    LAUNCH_MENU_WIDTH,
    LAUNCH_MENU_HEIGHT,
    8,
  ).style;
  menuOpen.value = true;
  const generation = ++launchMenuGeneration.value;
  const power = captureKeyFeedbackPopupActivation(event);
  void nextTick(() => {
    if (generation !== launchMenuGeneration.value || !ownsLaunchMenu()) return;
    if (!hasPointerPosition) focusGamepadElement(launchMenuEl.value?.querySelector<HTMLElement>('.launch-menu-item') ?? null);
    launchMenuFeedback.show(launchMenuEl.value, power);
  });
}
function closeMenu(restoreFocus = false, origin: KeyFeedbackScope | null = null, userDismissed = true) {
  launchMenuFeedback.close(userDismissed && quickPageActive, origin);
  const generation = ++launchMenuGeneration.value;
  const panel = launchMenuEl.value;
  // Vue retains the leaving node. It must stop owning input before that animation.
  if (panel) {
    panel.inert = true;
    panel.removeAttribute('data-gp-modal');
  }
  menuOpen.value = false;
  menuAppIndex.value = -1;
  if (restoreFocus) {
    const trigger = menuTriggerEl.value;
    void nextTick(() => {
      const focused = document.activeElement;
      if (quickPageActive && generation === launchMenuGeneration.value && !topGamepadModal(document) &&
          (focused === document.body || focused === trigger || panel?.contains(focused))) focusGamepadElement(trigger);
    });
  }
}

function dismissLaunchMenu(event: MouseEvent | KeyboardEvent) {
  const target = event.currentTarget;
  const mask = launchMenuMaskEl.value;
  // Only the current mask sits outside its own panel.
  const owner = target === mask && mask?.isConnected ? undefined : target;
  if (!ownsLaunchMenu(owner)) return;
  const power = event instanceof MouseEvent ? captureKeyFeedbackPopupActivation(event) : captureKeyFeedbackActivationPower(event);
  closeMenu(true, power);
  event.preventDefault();
  if (event.type === 'keydown') event.stopPropagation();
}

function onGamepadBack(e: Event) {
  if (!quickPageActive || e.defaultPrevented) return;
  if (optiPickerOpen.value) {
    closeOptiBackendPicker(null);
    e.preventDefault();
    return;
  }
  if (fsrDialogOpen.value) {
    if (!ownsFsrDialog()) return;
    cancelFsrDialog(captureKeyFeedbackGamepadPower());
    e.preventDefault();
    return;
  }
  if (!ownsLaunchMenu()) return;
  closeMenu(true, captureKeyFeedbackGamepadPower());
  // 菜单打开时，B 只做取消，不继续执行全局失焦/返回。
  e.preventDefault();
}

async function launchApp(index: number, event: MouseEvent) {
  if (launchBusy.value || !launchAppsReady.value || !ownsLaunchMenu(event.currentTarget)) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = quickPageEpoch, origin = captureKeyFeedbackPopupActivation(event);
  const isCurrent = () => quickPageActive && epoch === quickPageEpoch && permit.current();
  closeMenu(false, null, false);
  const app = launchApps.value[index];
  if (!app || !isCurrent()) return;
  errMsg.value = '';
  statusMsg.value = '';
  launchBusy.value = true;
  let dispatched = false;
  try {
    const power = captureTaskBatchPower(undefined, undefined, permit);
    if (!await launchSteamAddon(app.path, { userInitiated: true, power, isCurrent,
      onNativeDispatch: () => { dispatched = true; },
    })) throw new Error('原生组件未确认启动请求');
    if (!isCurrent()) return;
    statusMsg.value = `已发送启动请求：${app.name}`;
    confirmLaunchAction(epoch, origin);
  } catch (e) {
    if (isCurrent()) errMsg.value = dispatched ? '启动请求已发出，后续状态未确认。' : `启动未确认：${(e as Error).message}`;
  } finally {
    launchBusy.value = false;
  }
}

async function renameApp(index: number, event: MouseEvent) {
  if (launchBusy.value || !launchAppsReady.value || !ownsLaunchMenu(event.currentTarget)) return;
  const epoch = quickPageEpoch, origin = captureKeyFeedbackPopupActivation(event);
  const power = captureQuickAppListPower();
  if (!power) return;
  closeMenu(false, null, false);
  const app = launchApps.value[index];
  if (!app) return;
  const input = window.prompt('自定义显示名称（留空则使用原文件名）', app.name);
  if (input === null || !power.current() || !quickPageActive || epoch !== quickPageEpoch) return;
  const name = input.trim() || basename(app.path);
  if (name === app.name) return;
  launchBusy.value = true;
  errMsg.value = '';
  statusMsg.value = '';
  try {
    const next = launchApps.value.map((item, i) => i === index ? { ...item, name } : item);
    if (await saveLaunchApps(next, power, () => quickPageActive && epoch === quickPageEpoch)) {
      statusMsg.value = `已重命名：${name}`;
      confirmLaunchAction(epoch, origin);
    }
  } finally {
    launchBusy.value = false;
  }
}

async function deleteApp(index: number, event: MouseEvent) {
  if (launchBusy.value || !launchAppsReady.value || !ownsLaunchMenu(event.currentTarget)) return;
  const epoch = quickPageEpoch, origin = captureKeyFeedbackPopupActivation(event);
  const power = captureQuickAppListPower();
  if (!power) return;
  closeMenu(false, null, false);
  const app = launchApps.value[index];
  if (!app) return;
  launchBusy.value = true;
  errMsg.value = '';
  statusMsg.value = '';
  try {
    const next = launchApps.value.filter((_, i) => i !== index);
    if (await saveLaunchApps(next, power, () => quickPageActive && epoch === quickPageEpoch)) {
      statusMsg.value = `已删除：${app.name}`;
      confirmLaunchAction(epoch, origin);
    }
  } finally {
    launchBusy.value = false;
  }
}

function basename(p: string): string {
  const m = p.match(/[^\\\/]+$/);
  return m ? m[0] : p;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ── 音乐播放：顺序/随机切换 ──
async function toggleMusicMode(event: MouseEvent) {
  if (!quickPageActive || modeSaving.value) return;
  const epoch = quickPageEpoch, origin = captureKeyFeedbackPopupActivation(event), target = event.currentTarget as HTMLElement;
  if (!await setMode(mode.value === 'sequential' ? 'random' : 'sequential')) return;
  if (!origin || !quickPageActive || epoch !== quickPageEpoch || !target.isConnected || !isControlAvailable(target)) return;
  const modal = topGamepadModal(document);
  if (!modal || modal.contains(target)) sendKeyFeedback('DefaultOk', target, origin);
}

let musicMuteRevision = 0;
function onMusicMute(event: MouseEvent) {
  if (!quickPageActive) return;
  feedbackOnChange(event, 'switch', !muted.value, () => muted.value, () => {
    ++musicMuteRevision;
    toggleMute();
  });
}

const musicVolumeSaving = ref(false);
let musicVolumeDraft: { start: number; power: MusicWritePermit; stop: () => void } | undefined;
function beginMusicVolume() {
  if (!quickPageActive || musicVolumeSaving.value || musicVolumeDraft) return;
  const power = captureMusicWritePower();
  if (!power) return;
  const draft = { start: volume.value, power, stop: () => {} };
  musicVolumeDraft = draft;
  draft.stop = onSharedPowerLifecycle(() => {
    if (musicVolumeDraft === draft && !power.current()) cancelMusicVolume();
  }, { observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true });
  if (musicVolumeDraft !== draft) draft.stop();
}
function previewMusicVolume(value: number) {
  if (musicVolumeDraft?.power.current()) setVolume(value / 100, false);
}
function cancelMusicVolume() {
  const draft = musicVolumeDraft;
  musicVolumeDraft = undefined;
  if (draft) { draft.stop(); setVolume(draft.start, false); }
}
async function commitMusicVolume(value: number) {
  const draft = musicVolumeDraft;
  if (!draft) return;
  cancelMusicVolume();
  if (!quickPageActive || !draft.power.current() || value === Math.round(draft.start * 100)) return;
  const muteRevision = musicMuteRevision;
  const epoch = quickPageEpoch;
  musicVolumeSaving.value = true;
  try {
    if (await persistVolume(value / 100, draft.power) && draft.power.current()) {
      setVolume(value / 100, quickPageActive && epoch === quickPageEpoch && muteRevision === musicMuteRevision);
    }
  } finally {
    musicVolumeSaving.value = false;
  }
}

onMounted(async () => {
  window.addEventListener('ipc:gamepad-back', onGamepadBack);
  window.addEventListener('resize', resizeOptiDialogs);
  document.addEventListener('pointerdown', onFsrDialogPointer);
  startDisplayPower();
  await loadLaunchApps();
});

// KeepAlive：每次进入本页订阅全局游戏状态（立即检测 + 3 秒轮询），退出游戏自动更新
onActivated(() => {
  quickPageActive = true;
  startDisplayPower();
  if (!unsubGame) {
    unsubGame = subscribeGameStatus(applyGameStatus);
  }
});

onDeactivated(() => {
  quickPageActive = false;
  ++quickPageEpoch;
  retireDisplayPower();
  cancelMusicVolume();
  // 离开本页退订，停止轮询（避免后台空转 PowerShell）
  if (unsubGame) {
    unsubGame();
    unsubGame = null;
  }
  closeMenu(false, null, false);
  if (fsrDialogOpen.value) closeFsrDialog(false, false);
  if (optiPickerOpen.value) closeOptiBackendPicker(null, false);
});

onUnmounted(() => {
  quickPageActive = false;
  ++quickPageEpoch;
  retireDisplayPower();
  cancelMusicVolume();
  if (unsubGame) {
    unsubGame();
    unsubGame = null;
  }
  window.removeEventListener('ipc:gamepad-back', onGamepadBack);
  window.removeEventListener('resize', resizeOptiDialogs);
  document.removeEventListener('pointerdown', onFsrDialogPointer);
});
</script>

<template>
  <IntegratedPage title="快捷应用">
  <div class="page quick-app-page">
    <div v-if="errMsg" class="err-bar">{{ errMsg }}</div>
    <div v-if="statusMsg" class="ok-bar">{{ statusMsg }}</div>

    <!-- 第一排：自定义应用启动与添加 -->
    <section ref="launchSection" class="card launch-apps-card">
      <div class="sub-head launch-apps-head">
        <span class="sub-title"><InlineIcon name="rocket" /> 添加自定义应用</span>
        <div class="launch-app-actions">
          <button v-if="!launchAppsReady" class="add-app-btn" :disabled="launchBusy" data-key-feedback-own-cue @click="retryLaunchApps">重试读取</button>
          <button ref="restoreLaunchAppsButton" class="add-app-btn restore-default-btn" :disabled="launchBusy || !launchAppsReady" data-key-feedback-own-cue @click="restoreDefaultLaunchApps">恢复默认</button>
          <button class="add-app-btn" :disabled="launchBusy || !launchAppsReady" data-key-feedback-own-cue @click="addLaunchApp">+ 添加应用</button>
        </div>
      </div>
      <div class="launch-grid">
        <button
          v-for="(app, i) in launchApps"
          :key="app.path"
          class="launch-card"
          type="button"
          data-key-feedback-own-cue
          :disabled="launchBusy || !launchAppsReady"
          @click="openMenu(i, $event)"
          @contextmenu.prevent="openMenu(i, $event)"
        >
          <div class="launch-icon" :aria-label="`${app.name}图标`">
            <QuickAppIcon :kind="launchIconKind(app)" :variant="launchIconVariant(app)" :app-path="app.path" />
          </div>
          <span class="launch-name">{{ launchDisplayName(app) }}</span>
        </button>
      </div>
      <!-- 点击/右键弹出菜单 -->
      <Teleport to="body">
        <div v-if="menuOpen" :key="launchMenuGeneration" ref="launchMenuMaskEl" class="launch-menu-mask" @click="dismissLaunchMenu" @contextmenu="dismissLaunchMenu"></div>
        <Transition name="pop">
          <div v-if="menuOpen" :key="launchMenuGeneration" ref="launchMenuEl" class="launch-menu" :style="menuStyle" data-gp-modal data-key-feedback-own-cue @keydown.esc="dismissLaunchMenu">
            <button class="launch-menu-item" @click="launchApp(menuAppIndex, $event)"><InlineIcon name="play" /> 启动</button>
            <button class="launch-menu-item" @click="renameApp(menuAppIndex, $event)"><InlineIcon name="edit" /> 重命名</button>
            <button class="launch-menu-item launch-menu-danger" @click="deleteApp(menuAppIndex, $event)"><InlineIcon name="close" /> 删除</button>
            <button class="launch-menu-item launch-menu-cancel" @click="dismissLaunchMenu"><InlineIcon name="close" /> 取消</button>
          </div>
        </Transition>
      </Teleport>
    </section>

    <!-- 第二排：音乐播放器 -->
    <section class="card">
      <h3 class="card-title"><InlineIcon name="music" /> 音乐播放</h3>

      <div v-if="!hasFolder" class="music-empty">
        <button class="quick-btn music-folder-btn" :disabled="busy" data-key-feedback-own-cue @click="runMusicAction($event, chooseFolder)">
          <InlineIcon name="folder" />
          <span class="music-folder-label">选择音乐文件夹</span>
          <span class="quick-sub music-folder-desc">播放该目录内的音乐文件<br>(MP3/M4A/WAV/OGG/FLAC)</span>
        </button>
      </div>

      <template v-else>
        <div class="music-now">
          <span class="music-name">{{ currentName || '未选择曲目' }}</span>
          <span class="music-folder">{{ folder }}</span>
        </div>
        <div class="music-ctrl">
          <button class="music-btn" data-key-feedback-own-cue @click="runMusicAction($event, playPrev)" title="上一首"><InlineIcon name="prev" /></button>
          <button class="music-btn play" data-key-feedback-own-cue @click="runMusicAction($event, togglePlay)" :title="playing ? '暂停' : '播放'"><InlineIcon :name="playing ? 'pause' : 'play'" /></button>
          <button class="music-btn" data-key-feedback-own-cue @click="runMusicAction($event, playNext)" title="下一首"><InlineIcon name="next" /></button>
          <button class="music-btn mode" :class="{ on: mode === 'random' }" :aria-busy="modeSaving" data-key-feedback-own-cue @click="toggleMusicMode" title="播放模式">{{ mode === 'random' ? '随机' : '顺序' }}</button>
        </div>
        <div class="music-volume">
          <button class="vol-btn" role="switch" aria-label="音乐静音" :aria-checked="muted" data-key-feedback-own-cue @click="onMusicMute" :title="muted ? '取消静音' : '静音'"><InlineIcon :name="muted || volume === 0 ? 'mute' : 'volume'" /></button>
          <div class="vol-slider" data-gp-slider-draft @gp:slider-edit-start="beginMusicVolume" @gp:slider-edit-cancel="cancelMusicVolume">
            <Slider aria-label="音乐音量" :model-value="Math.round(volume * 100)" :accelerate="false" :disabled="musicVolumeSaving" @update:model-value="previewMusicVolume" @commit="commitMusicVolume"/>
          </div>
          <span class="vol-num">{{ Math.round(volume * 100) }}%</span>
        </div>
        <div class="music-actions">
          <button class="quick-btn slim" data-key-feedback-own-cue @click="runMusicAction($event, chooseFolder)"><InlineIcon name="folder" /> 更换文件夹</button>
          <button class="quick-btn slim" :disabled="busy || musicScanBusy" data-key-feedback-own-cue @click="rescanMusic"><InlineIcon name="refresh" /> 重新扫描</button>
        </div>
      </template>
      <div v-if="musicError" class="music-err">{{ musicError }}</div>
    </section>

    <!-- 第三排：显示设置，分辨率和多显示器各自独立气泡 -->
    <div class="display-bubbles display-settings-bubbles">
      <section class="card display-block">
        <div class="sub-head">
          <span class="sub-title"><InlineIcon name="fullscreen" /> 屏幕分辨率调节</span>
          <button class="add-app-btn" :disabled="displayBusy || !displayPageReady()" data-key-feedback-own-cue @click="refreshDisplayModes">刷新</button>
        </div>
        <div class="display-row">
          <div class="display-control display-control-resolution">
            <span class="display-control-label">分辨率</span>
            <Dropdown :model-value="displayResolution" :options="displayResolutionOptions" :disabled="displayBusy || !displayPageReady() || displayResolutionOptions.length === 0" color="accent" aria-label="当前显示器分辨率" :commit="applyDisplayResolution" />
          </div>
          <div class="display-control display-control-refresh">
            <span class="display-control-label">刷新率 (hz)</span>
            <Dropdown :model-value="displayRefresh" :options="displayRefreshOptions" :disabled="displayBusy || !displayPageReady() || displayRefreshOptions.length === 0" color="accent" aria-label="当前显示器刷新率" :commit="applyDisplayRefresh" />
          </div>
          <div class="display-control display-control-scale">
            <span class="display-control-label">缩放和布局</span>
            <Dropdown :model-value="scalePct" :options="scaleOptions" :disabled="scaleBusy || !displayPageReady()" color="accent" aria-label="Windows缩放和布局" :commit="applyScale" />
          </div>
        </div>
        <span class="quick-sub display-tip">只调整本程序所在显示器，支持横屏/竖屏模式</span>
      </section>

      <section class="card display-block monitor-switch-block">
        <div class="sub-head">
          <span class="sub-title"><InlineIcon name="monitor" /> 多显示器切换</span>
        </div>
        <div class="topology-grid">
          <button v-for="option in displayTopologyOptions" :key="option.value" class="topology-btn" :class="{ on: displayTopology === option.value }" :disabled="displayBusy || !displayPageReady()" data-key-feedback-own-cue @click="applyDisplayTopology(option.value, $event)">
            <strong>{{ option.label }}</strong><small>{{ option.detail }}</small>
          </button>
        </div>
      </section>
    </div>

    <!-- 保留快捷功能与游戏加速实现，当前隐藏这两个入口 -->
    <section v-if="SHOW_QUICK_FUNCTIONS" class="card quick-functions-card">
      <h3 class="card-title"><InlineIcon name="settings" /> 快捷功能</h3>
      <div class="frame-actions">
        <button class="quick-btn" :disabled="busy" @click="onLaunchLs">
          <InlineIcon name="rocket" />
          <span class="quick-btn-copy">
            <span class="quick-main">小黄鸭一键缩放</span>
            <span class="quick-sub">当前游戏 EXE 联动 · 静默启动</span>
          </span>
        </button>
        <button
          ref="fsrTriggerEl"
          class="quick-btn opti-btn opti-any"
          data-key-feedback-own-cue
          :disabled="busy"
          @click="onOptiScalerCurrent"
        >
          <InlineIcon name="bolt" />
          <span class="quick-btn-copy opti-copy">
            <span class="quick-main">FSR4.1.2/XeSS-OPT自动导入</span>
            <span class="quick-sub">FSR4 / XeSS 自动套用 · OPT 客户端</span>
          </span>
        </button>
      </div>

      <div v-if="SHOW_GAME_SPEED" class="sub-block">
        <div class="sub-head">
          <span class="sub-title"><InlineIcon name="speed" /> 游戏加速</span>
          <span class="sub-tip">{{ activeSpeed ? '当前 ' + activeSpeed + '×，点 1× 还原' : '选择倍率加速当前游戏（1× = 关闭）' }}</span>
        </div>
        <div class="speed-grid">
          <button
            v-for="f in SPEED_PRESETS"
            :key="f"
            class="speed-btn"
            :class="{ on: activeSpeed === f, off: f === 1 && !activeSpeed }"
            :disabled="speedBusy || busy || !game"
            @click.stop="onSpeedApply(f)"
          >{{ f }}×</button>
        </div>
      </div>

    </section>

    <Teleport to="body">
      <Transition name="fsr-pop">
        <div
          v-if="optiPickerOpen"
          ref="optiPickerPanelEl"
          class="reset-confirm fsr-confirm opti-picker"
          :class="{ above: optiPickerAbove }"
          :style="optiPickerStyle"
          role="dialog"
          aria-modal="true"
          aria-label="选择 OptiScaler 方案"
          data-gp-modal
          @pointerdown.stop
          @keydown.esc.prevent="closeOptiBackendPicker(null)"
        >
          <div class="rc-title"><InlineIcon name="bolt" />选择 OptiScaler 方案</div>
          <p class="rc-desc opti-picker-desc">FSR4 / XeSS 套用本地缓存，按联动设置同步到 OPT 客户端；反作弊目标须确认风险，不执行绕过。</p>
          <div class="opti-picker-options" role="group" aria-label="OptiScaler 方案">
            <button
              v-for="backend in OPTI_BACKEND_CHOICES"
              :key="backend"
              type="button"
              class="opti-option-btn"
              :class="{ selected: optiPickerChoice === backend }"
              :aria-pressed="optiPickerChoice === backend"
              @click="optiPickerChoice = backend"
            >{{ backendLabel(backend) }}</button>
            <button type="button" class="opti-option-btn" :class="{ selected: optiPickerChoice === 'client' }" :aria-pressed="optiPickerChoice === 'client'" @click="optiPickerChoice = 'client'">OPT 客户端</button>
          </div>
          <div class="opti-picker-anticheat-actions" role="group" aria-label="反作弊说明与还原">
            <button type="button" class="opti-option-btn" :class="{ selected: optiPickerChoice === 'help' }" :aria-pressed="optiPickerChoice === 'help'" @click="optiPickerChoice = 'help'">反作弊离线说明</button>
            <button
              type="button"
              class="opti-option-btn uninstall"
              :class="{ selected: optiPickerChoice === 'uninstall' }"
              :aria-pressed="optiPickerChoice === 'uninstall'"
              @click="optiPickerChoice = 'uninstall'"
            >卸载并还原</button>
          </div>
          <div class="rc-actions" data-gp-group="fsr-dialog">
            <button type="button" data-gp-group="fsr-dialog" data-key-feedback-own-cue @click="closeOptiBackendPicker(optiPickerChoice)">确认方案并继续</button>
            <button type="button" data-gp-group="fsr-dialog" data-key-feedback-own-cue @click="closeOptiBackendPicker(null)">取消</button>
          </div>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition name="fsr-pop">
        <div
          v-if="fsrDialogOpen"
          :key="fsrDialogGeneration"
          ref="fsrPanelEl"
          class="reset-confirm fsr-confirm"
          :class="[{ above: fsrDialogAbove }, `tone-${fsrDialogTone}`]"
          :style="fsrDialogStyle"
          role="alertdialog"
          aria-modal="true"
          :aria-label="fsrDialogTitle"
          data-gp-modal
          @pointerdown.stop
          @keydown.esc.prevent.stop="cancelFsrDialog(captureKeyFeedbackActivationPower($event), $event.currentTarget)"
        >
          <div class="rc-title"><InlineIcon :name="fsrDialogIcon" />{{ fsrDialogTitle }}</div>
          <p class="rc-desc">{{ fsrDialogDescription }}</p>
          <p v-if="fsrDialogAccept && errMsg" class="rc-desc" role="alert">{{ errMsg }}</p>
          <div class="rc-actions" data-gp-group="fsr-dialog" :data-key-feedback-own-cue="fsrDialogKind === 'confirm' || fsrDialogInteractiveHelp ? '' : undefined">
            <template v-if="fsrDialogKind === 'confirm'">
              <template v-if="fsrDialogConfirmFirst">
                <button ref="fsrConfirmEl" type="button" data-gp-group="fsr-dialog" :class="{ danger: fsrDialogTone === 'error' }" :disabled="fsrDialogSaving || (fsrDialogAccept && !launchAppsReady)" @click="confirmFsrDialog">{{ fsrDialogConfirmLabel }}</button>
                <button ref="fsrCancelEl" type="button" data-gp-group="fsr-dialog" :disabled="fsrDialogSaving" @click="cancelFsrDialog(captureKeyFeedbackPopupActivation($event), $event.currentTarget)">{{ fsrDialogCancelLabel }}</button>
              </template>
              <template v-else>
                <button ref="fsrCancelEl" type="button" data-gp-group="fsr-dialog" :disabled="fsrDialogSaving" @click="cancelFsrDialog(captureKeyFeedbackPopupActivation($event), $event.currentTarget)">{{ fsrDialogCancelLabel }}</button>
                <button ref="fsrConfirmEl" type="button" data-gp-group="fsr-dialog" :class="{ danger: fsrDialogTone === 'error' }" :disabled="fsrDialogSaving || (fsrDialogAccept && !launchAppsReady)" @click="confirmFsrDialog">{{ fsrDialogConfirmLabel }}</button>
              </template>
            </template>
            <button v-else ref="fsrMessageActionEl" type="button" data-gp-group="fsr-dialog" :disabled="fsrDialogSaving || (fsrDialogAccept && !launchAppsReady)" @click="confirmFsrDialog">{{ fsrDialogConfirmLabel }}</button>
          </div>
        </div>
      </Transition>
    </Teleport>

  </div>

  </IntegratedPage>
</template>

<style scoped>
.page {
  padding-bottom: 20px;
  display: flex;
  flex-direction: column;
  min-height: max-content;
}
.quick-functions-card { order: 1; }
.display-settings-bubbles { order: 2; }
.err-bar {
  background: rgba(229, 72, 77, 0.12);
  border: 1px solid rgba(229, 72, 77, 0.4);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-bottom: 10px;
  line-height: 1.4;
}
.ok-bar {
  background: rgba(46, 166, 255, 0.12);
  border: 1px solid rgba(46, 166, 255, 0.4);
  color: #9fd0ff;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-bottom: 10px;
  line-height: 1.4;
}
.card {
  background: color-mix(in srgb, var(--bg-panel) 72%, transparent);
  border-radius: var(--radius);
  padding: 12px 14px;
  margin-bottom: 10px;
}
.card-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  margin: 0 0 10px;
  display: flex;
  align-items: center;
  gap: 6px;
}
/* ── 一键插帧等整行按钮 ── */
.quick-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-ctrl, 8px);
  border: 1px solid rgba(46, 166, 255, 0.4);
  background: rgba(46, 166, 255, 0.1);
  color: var(--text);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.12s, background 0.12s;
}
.quick-btn > :deep(.inline-icon) {
  flex: 0 0 auto;
  width: 19px;
  height: 19px;
}
.quick-btn-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  line-height: 1.2;
}
.quick-main,
.quick-product {
  display: block;
  font-size: 14px;
  font-weight: 700;
}
.quick-product {
  font-size: 15px;
  letter-spacing: 0.01em;
}
.quick-btn:hover:not(:disabled) {
  background: rgba(46, 166, 255, 0.18);
}
.quick-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.quick-sub {
  display: block;
  font-size: 12px;
  font-weight: 400;
  color: var(--text-dim);
  line-height: 1.35;
}
/* ── OptiScaler FSR4.1 按钮 ── */
.opti-btn {
  border-color: rgba(124, 179, 255, 0.4);
  background: rgba(124, 179, 255, 0.1);
}
.opti-btn:hover:not(:disabled) {
  background: rgba(124, 179, 255, 0.18);
}
.opti-btn.installed {
  border-color: rgba(245, 185, 61, 0.55);
  background: rgba(245, 185, 61, 0.14);
  color: #f5c95d;
}
.opti-btn.installed:hover:not(:disabled) {
  background: rgba(245, 185, 61, 0.22);
}
/* 右侧「任意安装」按钮：紫灰区分 */
.opti-btn.opti-any {
  border-color: rgba(167, 139, 250, 0.45);
  background: rgba(167, 139, 250, 0.1);
}
.opti-btn.opti-any:hover:not(:disabled) {
  background: rgba(167, 139, 250, 0.18);
}
.frame-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.frame-actions .quick-btn {
  min-width: 0;
  min-height: 76px;
}
.display-bubbles {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.display-bubbles .card {
  min-width: 0;
}
.monitor-switch-block .sub-head {
  margin-bottom: 8px;
}
.topology-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.topology-btn {
  min-width: 0;
  min-height: 46px;
  padding: 6px 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border: 1px solid #2a3342;
  border-radius: var(--radius-ctrl);
  background: var(--bg-input);
  color: var(--text);
  cursor: pointer;
}
.topology-btn strong { font-size: 11px; }
.topology-btn small { font-size: 9px; color: var(--text-dim); white-space: nowrap; }
.topology-btn:hover:not(:disabled),
.topology-btn.on {
  border-color: var(--accent);
  background: rgba(46, 166, 255, 0.14);
}
.topology-btn:disabled { opacity: 0.45; cursor: not-allowed; }
/* ── 子块（游戏加速 / 启动应用） ── */
.sub-block {
  margin-top: 12px;
}
.sub-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.sub-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--text);
}
.sub-tip {
  font-size: 10px;
  color: var(--text-dim);
}
/* 游戏加速倍率：页面同宽均分 */
.speed-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 6px;
}
.speed-btn {
  padding: 9px 0;
  font-size: 14px;
  font-weight: 700;
  border-radius: 8px;
  border: 1px solid #2a3342;
  background: var(--bg-input);
  color: var(--text);
  cursor: pointer;
  text-align: center;
  transition: border-color 0.12s, background 0.12s;
}
.speed-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: rgba(46, 166, 255, 0.12);
}
.speed-btn.on {
  border-color: #f5b93d;
  background: rgba(245, 185, 61, 0.2);
  color: #f5b93d;
}
.speed-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.speed-btn.off {
  border-color: rgba(229, 72, 77, 0.4);
  color: #ff9ea1;
}
.speed-btn.off:hover:not(:disabled) {
  background: rgba(229, 72, 77, 0.12);
}
/* ── 启动应用（图标形式）── */
.launch-apps-card { order: 0; min-height: 0; }
.launch-apps-head { align-items: center; }
.launch-app-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
.add-app-btn {
  flex: 0 0 auto;
  padding: 5px 12px;
  font-size: 11px;
  font-weight: 700;
  color: var(--text);
  background: rgba(46, 166, 255, 0.1);
  border: 1px solid rgba(46, 166, 255, 0.4);
  border-radius: var(--radius-ctrl);
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
}
.add-app-btn:hover:not(:disabled) {
  background: rgba(46, 166, 255, 0.2);
  border-color: var(--accent);
}
.restore-default-btn {
  color: #ff9ea1;
  border-color: rgba(229, 72, 77, 0.52);
  background: rgba(229, 72, 77, 0.1);
}
.restore-default-btn:hover:not(:disabled) {
  color: #ffd8d9;
  border-color: #ff7f83;
  background: rgba(229, 72, 77, 0.2);
}
.add-app-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.launch-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)); /* 新增应用自动生成下一排 */
  grid-auto-rows: minmax(48px, auto);
  align-content: start;
  gap: 10px;
  margin-top: 8px;
  min-height: 0;
}
.launch-card {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: transparent;
  border: 1px solid transparent;
  cursor: pointer;
  font-family: inherit;
  transition: background 0.12s, border-color 0.12s, transform 0.1s;
}
.launch-card:hover { background: rgba(46, 166, 255, 0.12); border-color: #3a4a5e; }
.launch-card:focus-visible { outline: none; box-shadow: 0 0 0 2px rgba(46,166,255,0.4); border-color: var(--accent); }
.launch-card:disabled { opacity: 0.45; cursor: not-allowed; }
.launch-card:active:not(:disabled) { transform: scale(0.97); }
.launch-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text);
  background: color-mix(in srgb, var(--bg-input) 88%, transparent);
  border: 1px solid rgba(255, 255, 255, 0.12);
  flex-shrink: 0;
  transition: color 0.12s, border-color 0.12s, background 0.12s;
}
.launch-icon :deep(.quick-app-icon) { width: 22px; height: 22px; }
.launch-card:hover .launch-icon,
.launch-card:focus-visible .launch-icon {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 58%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-input));
}
.launch-name {
  font-size: 10px;
  color: var(--text);
  text-align: left;
  line-height: 1.2;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 弹出菜单 */
.launch-menu-mask {
  position: fixed; inset: 0; z-index: 999;
  background: transparent;
}
.launch-menu {
  position: fixed;
  z-index: 1000;
  background: #161d29;
  border: 1px solid #2a3342;
  border-radius: 10px;
  padding: 7px;
  box-shadow: 0 8px 24px rgba(0,0,0,0.5);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 140px;
  box-sizing: border-box;
  max-width: calc(100vw - 16px);
  min-height: 0;
  overflow-y: auto;
}
.launch-menu-item {
  width: 100%;
  padding: 11px 16px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s;
}
.launch-menu-item:hover { background: rgba(46, 166, 255, 0.14); }
.launch-menu-danger:hover { background: rgba(229, 72, 77, 0.18); color: #ff9ea1; }
.launch-menu-cancel { color: var(--text-dim); }
.pop-enter-active,
.pop-leave-active { transition: opacity 0.12s ease, transform 0.12s ease; }
.pop-enter-from,
.pop-leave-to { opacity: 0; transform: scale(0.95); }
/* ── FSR4.1 页面内确认/消息弹窗：与性能调度“配置重制”保持同一模板 ── */
.fsr-confirm {
  z-index: 1200;
  background: #161d29;
  border: 1px solid #2a3342;
  border-radius: 12px;
  box-sizing: border-box;
  padding: 1.14em;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
  display: flex;
  flex-direction: column;
  gap: .85em;
  max-width: calc(100vw - 16px);
  min-height: 0;
  overflow-y: auto;
}
.fsr-confirm::before {
  content: '';
  position: absolute;
  width: 13px;
  height: 13px;
  background: #161d29;
  border-left: 1px solid #2a3342;
  border-top: 1px solid #2a3342;
  transform: rotate(45deg);
  top: -7px;
  right: 32px;
}
.fsr-confirm.above::before {
  top: auto;
  bottom: -7px;
  border-left: none;
  border-top: none;
  border-right: 1px solid #2a3342;
  border-bottom: 1px solid #2a3342;
}
.fsr-confirm .rc-title {
  display: flex;
  align-items: center;
  gap: .5em;
  font-size: 1.14em;
  font-weight: 700;
  color: var(--text);
}
.fsr-confirm .rc-title :deep(svg) {
  width: 1.25em;
  height: 1.25em;
  color: var(--accent);
}
.fsr-confirm.tone-error .rc-title :deep(svg) { color: var(--danger); }
.fsr-confirm.tone-success .rc-title :deep(svg) { color: #5dd39e; }
.fsr-confirm .rc-desc {
  margin: 0;
  color: var(--text-dim);
  font-size: 1em;
  line-height: 1.6;
  white-space: pre-line;
}
.fsr-confirm .rc-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: .7em;
  margin-top: 3px;
}
.fsr-confirm .rc-actions:has(> button:only-child) { grid-template-columns: 1fr; }
.fsr-confirm .rc-actions button {
  min-width: 0;
  min-height: 3.14em;
  padding: .5em;
  border: 1px solid rgba(255,255,255,.08);
  border-radius: 9px;
  background: var(--bg-input);
  color: var(--text);
  font-size: 1em;
  font-weight: 600;
  cursor: pointer;
}
.fsr-confirm .rc-actions button:hover {
  background: rgba(46, 166, 255, 0.14);
  border-color: var(--accent);
}
.fsr-confirm .rc-actions button.danger {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 46%, transparent);
  background: color-mix(in srgb, var(--danger) 8%, var(--bg-input));
}
.fsr-confirm .rc-actions button.danger:hover {
  background: color-mix(in srgb, var(--danger) 16%, var(--bg-input));
  border-color: var(--danger);
}
.opti-picker {
  max-height: calc(100vh - 16px);
  overflow: auto;
}
.opti-picker-desc {
  margin-bottom: .7em;
  font-size: 1em;
}
.opti-picker-anticheat-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .7em; margin-top: .6em; }
.opti-picker-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: .7em;
  margin-bottom: .7em;
}
.opti-option-btn {
  min-width: 0;
  min-height: 3.14em;
  padding: .5em;
  border: 1px solid rgba(255,255,255,.1);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text);
  font-size: 1em;
  font-weight: 700;
  cursor: pointer;
}
.opti-option-btn:hover,
.opti-option-btn.selected {
  border-color: var(--accent);
  background: rgba(46, 166, 255, 0.14);
  color: var(--accent);
}
.opti-option-btn.uninstall {
  color: var(--danger);
}
.opti-option-btn.uninstall:hover,
.opti-option-btn.uninstall.selected {
  border-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 12%, var(--bg-input));
}
.fsr-pop-enter-active,
.fsr-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}
.fsr-pop-enter-from,
.fsr-pop-leave-to {
  opacity: 0;
  transform: translateY(-5px);
}
/* ── 音乐播放 ── */
.display-row {
  display: grid;
  grid-template-columns: minmax(0, 1.75fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}
.display-control { min-width: 0; }
.display-control-label { display: block; margin: 0 0 5px; font-size: 11px; color: var(--text-dim); }
.display-control-refresh,
.display-control-scale { min-width: 0; }
.display-tip { display: block; margin-top: 6px; line-height: 1.35; }
.music-empty { margin-top: 4px; }
.music-folder-btn {
  align-items: center;
}
.music-folder-label {
  flex: 0 0 auto;
  white-space: nowrap;
}
.music-folder-desc {
  flex: 1 1 auto;
  min-width: 0;
  margin-left: 4px;
  white-space: nowrap;
}
.music-now {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 4px 0 10px;
}
.music-name {
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
  word-break: break-all;
}
.music-folder {
  font-size: 10px;
  color: var(--text-dim);
  word-break: break-all;
}
.music-ctrl {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}
.music-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 11px 4px;
  border-radius: var(--radius-ctrl, 8px);
  border: 1px solid var(--border, #1c2533);
  background: var(--bg-input, #0e1622);
  color: var(--text);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s, color 0.12s;
}
.music-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: rgba(46, 166, 255, 0.12);
}
.music-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.music-btn.play { font-size: 16px; }
.music-btn.mode.on {
  border-color: rgba(245, 185, 61, 0.5);
  background: rgba(245, 185, 61, 0.15);
  color: #f5b93d;
}
.music-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 10px;
}
.music-actions .quick-btn.slim {
  padding: 9px 10px;
  font-size: 12px;
  justify-content: center;
  line-height: 1;
}
/* ── 音量 ── */
.music-volume {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}
.vol-btn {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid var(--border, #1c2533);
  background: var(--bg-input, #0e1622);
  color: var(--text);
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s;
}
.vol-btn:hover { border-color: var(--accent); background: rgba(46, 166, 255, 0.12); }
.vol-slider {
  flex: 1 1 auto;
  min-width: 0;
}
.vol-num {
  flex: 0 0 auto;
  width: 38px;
  text-align: right;
  font-size: 11px;
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}
.music-err {
  margin-top: 10px;
  background: rgba(229, 72, 77, 0.12);
  border: 1px solid rgba(229, 72, 77, 0.4);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  padding: 7px 10px;
  font-size: 11px;
  line-height: 1.4;
}
.page.quick-app-page { grid-auto-rows:max-content; align-content:start; }
body .app-root .integrated-page-body>.page.quick-app-page,
.quick-app-page .display-bubbles { gap:6px; }
body .app-root .integrated-page-body .quick-app-page .card { padding-block:7px; margin-block:0; min-width:0; }
.quick-app-page .err-bar { margin-bottom:0; padding-block:5px; }
.quick-app-page .launch-grid { row-gap:4px; margin-top:4px; grid-auto-rows:minmax(40px,auto); }
.quick-app-page .launch-card { padding:3px; gap:4px; }
.quick-app-page .launch-grid { column-gap:5px; }
.quick-app-page .launch-icon { width:28px; height:28px; }
.quick-app-page .launch-apps-head,.quick-app-page .sub-head { margin-block:0 4px; }
.quick-app-page .card-title { margin-block:0 4px; padding-block:0 4px; }
.quick-app-page .quick-btn { padding-block:6px; }
.quick-app-page .display-tip { margin-top:3px; }
.quick-app-page .topology-grid { row-gap:4px; }
.quick-app-page .topology-btn { min-height:42px; padding-block:3px; }
</style>
