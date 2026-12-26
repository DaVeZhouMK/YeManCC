<script setup lang="ts">
import { getUiSetting } from '@/bridge/uiSettings';
import { getSettingsGeneration } from '@/bridge/settingsRepository';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import OverflowGameName from './OverflowGameName.vue';
import AppIcon from '@/components/AppIcon.vue';
import GameTrainerMenu from '@/components/GameTrainerMenu.vue';
import GameLosslessSettings from './GameLosslessSettings.vue';
import { captureYSettings, gameFrameSetting, saveYSettings, ySettings } from './yLosslessOptions';
import type { YLosslessOptions, LosslessPermit } from '@/bridge/quickapp';
import GameLosslessMenu from '@/components/GameLosslessMenu.vue';
import losslessAppIcon from '@/assets/apps/lossless-scaling.png';
import { OPTI_OFFLINE_GUIDE, optiAntiCheatWarning, optiMayOfferLaunch } from '@/bridge/optiImportPolicy';
import { captureTaskBatchPower, executePowerScoped } from '@/bridge/yeman';
import { SCREEN_DOWNLOAD_PATH } from '@/bridge/quickAppDefaults';
import GameCustomProfilePanel from '@/components/GameCustomProfilePanel.vue';
import MenuBubble from './MenuBubble.vue';
import { menuTool,scheduleCapture } from '@/bridge/gameMenuTools';
import GameRulePanel from '@/components/GameRulePanel.vue';
import {menuError as displayError} from '@/bridge/menuDisplay';
import GameMenuLevels from '@/components/GameMenuLevels.vue';
import Dropdown from '@/components/Dropdown.vue';
import SwitchControl from '@/components/SwitchControl.vue';
import {losslessToggleValue,type LosslessProgramState} from '@/bridge/losslessProgramState';
import {retainLosslessObservation,readLosslessProgram} from '@/bridge/losslessRuntimeState';
import { focusGamepadElement, getGamepadViewportSafeArea } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import {
  captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, captureKeyFeedbackPower,
  createPopupKeyFeedback, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope,
} from '@/bridge/keyFeedback';
import { getOptiDialogPlacement } from './optiDialogLayout';
import { getCurrentGame, isCurrentGameTarget, isGameStatusCurrent, refreshGameStatusStrict, subscribeGameTargetReadiness, validateGameTarget, detectedGameName, type DetectedGame } from '@/bridge/gamedetect';
import { GameTrainerCancelledError, openOrSearchGameTrainer, cancelGameTrainerPreparation, getReadyGameTrainer, getGameTrainerState, subscribeGameTrainerState } from '@/bridge/gameTrainer';
import {
  getLosslessGameState, setLosslessScalingEnabled, removeLosslessGameProfile, onLosslessScalingChanged, type LosslessGameState,
  oneClickOptiScaler,
  type OptiBackend,
  type OptiAction,
  optiscalerAnalyze,
  optiConsoleInstalled,
  openOptiConsole,
  OPTISCALER_CLIENT_DIR,
  OPTISCALER_CLIENT_EXE,
  OPTISCALER_CLIENT_URL,
} from '@/bridge/quickapp';
import { gameSpeedLabel, gameSpeedOptions, gameSpeedUnchanged, gameSpeedValue, type GameSpeedValue } from '@/bridge/gameSpeedPresentation';
import { SPEED_PRESETS, applyGameSpeed, captureSpeedActionAdmission, clearGameSpeed, getGameSpeedState, isMinecraftTarget, onGameSpeedStateChanged } from '@/bridge/speedhack';
import {
  closeGame,
  hasSuspendedState,
  QUICKAPP_SUSPENDED_EVENT,
  resumeGame,
  suspendGame,
  waitForProcessExit,
} from '@/bridge/gameproc';
import { observeQuickPauseRead } from '@/robust/frontendDiagnostics';
import {
  getLockedGameTarget,
  isGameTargetSame,
  captureAndLockGameTarget,
  unlockGameTarget,
  type LockedGameTarget,
} from '@/bridge/gameQuickSession';
import { dialog, powerLifecycle, proc, shell, windowApi } from '@/bridge/api';
import { subscribePolicyGameStatus, getPolicyGame } from '@/bridge/gamePolicyTarget';
import { tryAcquireQuickAction } from '@/bridge/quickActionLock';
import { readActivationEvidence } from '@/gamepad/activationEvidence';
import { createTaskViewTouchActivation, readTaskViewSystemTouchEvidence } from '@/gamepad/taskViewTouchActivation';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, sharedPowerOperationKey, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';

const props = defineProps<{ game: DetectedGame | null; open: boolean }>();
const emit = defineEmits<{
  (e: 'status', value: { message?: string; error?: string }): void;
  (e: 'close-request', power?: KeyFeedbackScope | null): void;
}>();

const locked = ref<LockedGameTarget | null>(getLockedGameTarget());
const busy = ref(false);
const trainerBusy = ref(false);
const trainerMenuOpen = ref(false);
let trainerMenuOrigin: KeyFeedbackScope | null = null;
const trainerCancelRequested = ref(false);
const trainerStateRevision = ref(0);
let stopTrainerState: (() => void) | null = null;
const speedBusy = ref(false);
const pauseBusy = ref(false);
const closeBusy = ref(false);
const desktopBusy = ref(false);
const taskViewBusy = ref(false);
const losslessState = ref<LosslessGameState | null>(null);
const losslessReading = ref(false);
let losslessReadEpoch = 0;
let menuStateEpoch = 0;
let menuStateRefreshPending = false;
let taskViewSessionEpoch = 0;
let controlStateRead: { abort: AbortController; scope: string; readyConfirmed: boolean; done: Promise<void> } | null = null;
let resumePreflight: AbortController | null = null;
let stopWakeGameRecovery: (() => void) | null = null;
let wakeGameRecoveryRevision = 0;
let failedPauseObservationScope: string | undefined;
let pauseObservationScope: string | undefined;
let targetEpoch = 0;
let disposed = false;
let trainerOperationTarget: LockedGameTarget | null = null;
let fsrTargetGuard: { target: LockedGameTarget; allowExit: boolean; invalidated: boolean } | null = null;
let stopLosslessState: (() => void) | null = null;
let stopLosslessObservation:(()=>void)|null=null;
const losslessProgram=ref<LosslessProgramState|null>(null);
const gear = ref<HTMLButtonElement|null>(null);
const settings = ref<{origin:KeyFeedbackScope|null;permit:LosslessPermit;path:string;current:()=>boolean}|null>(null);
const savedSettings = ref<YLosslessOptions>();
const losslessHint = computed(()=>{
  if(!targetGame.value)return '未识别游戏';
  if(!losslessState.value)return losslessReading.value?'读取中…':'小黄鸭状态待确认';
  if(!losslessState.value.controlAvailable)return losslessState.value.reason||'小黄鸭状态待确认';
  const frame=savedSettings.value?.frame;
  const profile=losslessState.value?.profile;
  const label=profile ? gameFrameSetting(profile.block)||'游戏配置' : (frame==='LSFG3'?'LSFG 3.1':frame==='NONE'?'缩放':'LSFG 4.0');
  return (losslessNext.value==='off'?'停止':'启动')+' · '+label;
});
const losslessEntry = ref<HTMLButtonElement | null>(null);
const losslessMenu = ref<{ target: DetectedGame; current: () => boolean; origin: KeyFeedbackScope | null; permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>> } | null>(null);
const losslessNext=computed(()=>losslessToggleValue(losslessState.value));

let taskViewActionSequence = 0;
const taskViewTouch = createTaskViewTouchActivation();
const paused = ref(false);
const pauseStateKnown = ref(false);
const statusMsg = ref('');
const errMsg = ref('');
const speedFactor = ref<GameSpeedValue>('off');
const speedLabel = computed(() => gameSpeedLabel(speedFactor.value));
const recording = ref<boolean|null>(null);
const captureBusy = ref(false);
let captureSession = 0;
let recordingRead: Promise<void> | null = null;
function refreshRecording() {
  if (!props.open || disposed || !isUiVisible()) return;
  if (recordingRead) return recordingRead;
  const session = captureSession;
  // Keep the last confirmed appearance while the popover rechecks Game Bar.
  recordingRead = menuTool('capture','recordState').then(({recording:active}) => {
    if (session === captureSession) recording.value = typeof active === 'boolean' ? active : null;
  }).catch(() => {
    if (session === captureSession) recording.value = null;
  }).finally(() => {
    if (session === captureSession) recordingRead = null;
  });
  return recordingRead;
}
function retireCapture() {
  ++captureSession;
  recordingRead = null;
  recording.value = null;
  captureBusy.value = false;
}
onBeforeUnmount(retireCapture);
async function captureAction(op:'record'|'shot'|'folder'|'settings',close:()=>void){
  if (captureBusy.value || !props.open || disposed) return;
  const power = captureSharedPowerPublicationPermit();
  if (!power) { status('', '电源状态待确认'); return; }
  const session = captureSession;
  const current = () => session === captureSession && !disposed && props.open && power.current();
  const game = targetGame.value;
  const expected = recording.value;
  captureBusy.value = true;
  close();
  try {
    if (op==='folder'||op==='settings') { await menuTool('capture',op); return; }
    if (op==='record' && recordingRead) await recordingRead;
    if (!current()) return;
    if (!game || !isTargetCurrent(game)) throw Error('当前游戏待确认');
    if (op==='record' && expected!==null && expected!==recording.value)
      throw Error('录像状态已变化，请重新选择');
    await scheduleCapture(op,game,recording.value);
    if (current()) emit('close-request',null);
  } catch(e) {
    if (current()) status('',(e as Error).message);
  } finally {
    if (session === captureSession) captureBusy.value = false;
  }
}
const speedMenu = ref<InstanceType<typeof Dropdown> | null>(null);
const rulesOpen = ref(false);
const speedOptions = computed(() => gameSpeedOptions(SPEED_PRESETS, speedFactor.value));

const fsrDialogOpen = ref(false);
const fsrDialogTitle = ref('');
const fsrDialogDescription = ref('');
const fsrDialogConfirmLabel = ref('确认');
const fsrDialogCancelLabel = ref('取消');
const fsrDialogAbove = ref(false);
const fsrDialogStyle = ref<Record<string, string>>({ position: 'fixed' });
const fsrDialogConfirmEl = ref<HTMLElement | null>(null);
const fsrDialogCancelEl = ref<HTMLElement | null>(null);
const fsrDialogPanelEl = ref<HTMLElement | null>(null);
const fsrDialogMode = ref<'confirm' | 'backend'>('confirm');
const fsrBackendChoice = ref<OptiAction>('fsr');
const OPTI_BACKEND_CHOICES: OptiBackend[] = ['fsr', 'xess'];
type OptiBackendDecision = { action: OptiAction; origin: KeyFeedbackScope | null };
let fsrResolve: ((value: boolean | OptiAction | null, origin: KeyFeedbackScope | null) => void) | null = null;
const fsrFeedback = createPopupKeyFeedback();

// 打开前尝试同步暂存登记；不关闭客户端或游戏进程。
async function onOpenOptiConsole(): Promise<void> {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  status('');
  try {
    const installed = await optiConsoleInstalled();
    if (!permit.current()) return;
    if (!installed) {
      const goDownload = await openDialog(
        '未找到 OPT 客户端',
        `未检测到 ${OPTISCALER_CLIENT_EXE}。\n请前往 GitHub 下载 OptiscalerClient，并把文件复制到 ${OPTISCALER_CLIENT_DIR}\\ 后重试。`,
        '打开下载页',
        '知道了',
      );
      if (goDownload) {
        if (await shell.open(OPTISCALER_CLIENT_URL, permit) !== true && permit.current())
          status('', '无法打开下载页。');
      }
      return;
    }
    status('正在低速补齐游戏库，完成后打开 OPT 客户端…');
    const notice = await openOptiConsole();
    if (!permit.current()) return;
    status(`已打开 OPT 客户端${notice ? `\n${notice}` : ''}`);
  } catch (error) {
    if (!permit.current()) return;
    status('', `OPT 客户端打开失败：${(error as Error).message}`);
  }
}

const policyGame = ref<DetectedGame | null>(getPolicyGame());
let stopPolicyGame: (() => void) | null = null;
let stopTargetReadiness: (() => void) | null = null;
// The lock is an operation credential, never a second source of game identity.
const targetGame = computed(() => policyGame.value);

import { libraryBanner } from '@/bridge/libraryBanner';
import { steamGrid, fallbackGrid, resolveSteamGrid } from '@/bridge/wallpaperModes';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
const showArtwork=ref(isUiVisible());
const stopArtworkVisibility=onUiVisibilityChange(({visible})=>{showArtwork.value=visible;});
onBeforeUnmount(stopArtworkVisibility);
watch(() => props.open && showArtwork.value, visible => {
  if (visible) void refreshRecording();
  else retireCapture();
}, { immediate:true, flush:'sync' });
onMounted(resolveSteamGrid);
const banner = ref('');
const artworkRevision=ref(0);
const refreshMenuArt=()=>{artworkRevision.value++};
onMounted(()=>window.addEventListener('customSteamLibrary:closed',refreshMenuArt));
onBeforeUnmount(()=>window.removeEventListener('customSteamLibrary:closed',refreshMenuArt));
watch([()=>targetGame.value?.path,artworkRevision], async([path],_,cleanup)=>{
  banner.value='';
  if(!path)return;
  let active=true;
  cleanup(()=>{active=false;});
  const power=captureSharedPowerPublicationPermit();
  if(!power)return;
  const url=await libraryBanner(path,()=>active&&power.current(),power);
  if(active&&power.current())banner.value=url||'';
},{immediate:true});
const trainerButtonLabel = computed(() => {
  void trainerStateRevision.value;
  const game = targetGame.value;
  return game && getReadyGameTrainer(detectedGameName(game), game.path, game) ? '已发现修改器' : '游戏修改器';
});
const trainerButtonHint = computed(() => {
  void trainerStateRevision.value;
  if (trainerBusy.value) return '准备并启动中…点击取消';
  const state = getGameTrainerState(detectedGameName(targetGame.value), targetGame.value?.path || '');
  if (state?.code === 'gcm-install-required') return state.message || '请先在 GCM 安装后重试';
  if (state?.code === 'editor-not-installed') return '请先在 GCM 安装 DoZerg 角色编辑器';
  if (state?.identity?.method === 'ymcc-local-editor' && trainerButtonLabel.value === '已发现修改器')
    return '离线角色编辑器 · 点击启动';
  if (state?.state === 'ready') return trainerButtonLabel.value === '已发现修改器' ? '已就绪 · 点击启动' : '身份待确认 · 打开管理器核对';
  if (state?.state === 'downloading') return '后台下载中 · 点击等待启动';
  if (state?.state === 'queued' || state?.state === 'searching') return '后台准备中 · 点击等待启动';
  if (state?.state === 'budget-limited') return '下载额度已用完 · 已有文件可启动';
  if (state?.state === 'failed') return '准备失败 · 点击重试';
  if (state?.state === 'unavailable') return '暂无匹配资源 · 点击重试';
  return targetGame.value ? '已识别游戏 · 点击准备并启动' : '等待游戏启动';
});
const targetName = computed(() => targetGame.value
  ? (detectedGameName(targetGame.value) || targetGame.value.name)
  : '未识别游戏');
// 修改器是独立的异步任务：它处理中只锁住自身按钮，不能阻塞游戏菜单
// 的其它功能（暂停、变速、FSR、黑白名单、专属配置等）。
const downloadBusy = ref(false);
const disabledForAction = computed(() => busy.value || speedBusy.value || pauseBusy.value || closeBusy.value || desktopBusy.value || taskViewBusy.value || downloadBusy.value);

async function screenDownload() {
  if (disabledForAction.value || disposed || !props.open) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit?.current()) { status('', '电源尚未就绪，请重试'); return; }
  const epoch = taskViewSessionEpoch;
  const current = () => !disposed && props.open && epoch === taskViewSessionEpoch && permit.current();
  const release = tryAcquireQuickAction('top-screen-download');
  if (!release) return;
  downloadBusy.value = true;
  try {
    const power = captureTaskBatchPower(undefined, undefined, permit);
    if (!await executePowerScoped(SCREEN_DOWNLOAD_PATH, [], current, power)) throw new Error();
    if (current()) emit('close-request');
  } catch {
    if (current()) status('', '关屏下载启动未确认');
  } finally {
    downloadBusy.value = false;
    release();
  }
}

function status(message = '', error = ''): void {
  statusMsg.value = message;
  errMsg.value = error;
  emit('status', { message, error });
}

function sameTarget(
  a: Pick<DetectedGame, 'pid' | 'processCreated'> & Partial<DetectedGame> | null,
  b: Pick<DetectedGame, 'pid' | 'processCreated'> & Partial<DetectedGame> | null,
): boolean {
  return isGameTargetSame(a, b);
}

function isTargetCurrent(target: DetectedGame | null): boolean {
  return !disposed && (target
    ? isCurrentGameTarget(target) && sameTarget(targetGame.value, target)
    : getCurrentGame() === null && targetGame.value === null);
}

function isActionTargetCurrent(target: LockedGameTarget): boolean {
  return isTargetCurrent(target) && getLockedGameTarget()?.lockGeneration === target.lockGeneration;
}

function assertActionTarget(target: LockedGameTarget): void {
  if (!isActionTargetCurrent(target)) throw new Error('游戏目标已变化，已停止后续步骤');
}

function releaseTarget(target: LockedGameTarget): void {
  if (unlockGameTarget(target.lockGeneration) && locked.value?.lockGeneration === target.lockGeneration) locked.value = null;
}

function fileNameFromPath(path: string): string {
  const parts = path.trim().split(/[\\/]/);
  return parts[parts.length - 1] || path.trim();
}

async function ensureTarget(): Promise<LockedGameTarget> {
  const epoch = targetEpoch;
  const candidate = targetGame.value;
  if (!candidate || !isTargetCurrent(candidate)) throw new Error('当前没有识别到游戏或目标已变化');
  const existing = getLockedGameTarget();
  const checked = await captureAndLockGameTarget(candidate, 'action');
  if (epoch !== targetEpoch || !props.open || !isTargetCurrent(candidate)) {
    if (!existing && checked) releaseTarget(checked);
    throw new Error('游戏目标已变化，请重试');
  }
  if (!checked) {
    if (existing && getLockedGameTarget()?.lockGeneration === existing.lockGeneration) {
      throw new Error('锁定游戏校验失败，请稍后重试');
    }
    throw new Error('游戏已退出或快捷会话已变化，请重新获取游戏');
  }
  assertActionTarget(checked);
  locked.value = checked;
  return checked;
}

const refreshButton = ref<HTMLButtonElement | null>(null);
let refreshingGame = false;

function ownsRefreshButton(button: HTMLButtonElement): boolean {
  if (!props.open || disposed || button !== refreshButton.value || !button.isConnected || !isControlAvailable(button)) return false;
  const modal = topGamepadModal(document);
  return !modal || modal.contains(button);
}

async function refreshGame(power: KeyFeedbackScope | null): Promise<void> {
  const button = refreshButton.value;
  if (refreshingGame || disabledForAction.value || !button || !ownsRefreshButton(button)) return;
  refreshingGame = true;
  // Recognition can validly change the target without closing this menu.
  const epoch = menuStateEpoch;
  const menuStillOpen = () => epoch === menuStateEpoch && props.open && !disposed;
  const receiptStillCurrent = (target: DetectedGame | null) => menuStillOpen() && isGameStatusCurrent() &&
    (target ? isCurrentGameTarget(target) : getCurrentGame() === null);
  status();
  try {
    const current = await refreshGameStatusStrict();
    if (!receiptStillCurrent(current)) return;
    locked.value = getLockedGameTarget();
    await refreshSpeedState(current);
    await refreshControlState(current);
    if (!receiptStillCurrent(current)) return;
    status(current ? '已刷新游戏识别' : '刷新完成，当前未识别游戏');
    if (power && ownsRefreshButton(button)) sendKeyFeedback('DefaultOk', button, power);
  } catch (error) {
    if (menuStillOpen()) status('', '刷新游戏识别失败：' + (error as Error).message);
  } finally {
    refreshingGame = false;
  }
}

function onRefreshClick(event: MouseEvent): void {
  void refreshGame(captureKeyFeedbackPopupActivation(event));
}

function onCloseClick(event: MouseEvent): void {
  const target = event.currentTarget;
  const modal = topGamepadModal(document);
  if (target instanceof HTMLElement && (!modal || modal.contains(target))) {
    emit('close-request', captureKeyFeedbackPopupActivation(event));
  }
}

defineExpose({ refreshGame });

// Decky can finish a speed action while this menu stays open. Repaint only
// this row from the owner, without refreshing game detection or other controls.
watch(() => props.open, (open, _, onCleanup) => {
  if (!open) return;
  onCleanup(onGameSpeedStateChanged(() => {
    if (!disposed && !speedBusy.value && isGameStatusCurrent()) void refreshSpeedState(targetGame.value);
  }));
}, { immediate: true });

async function refreshSpeedState(target: DetectedGame | null): Promise<void> {
  if (!isTargetCurrent(target)) return;
  speedFactor.value = gameSpeedValue(target, getGameSpeedState());
}

function retireControlStateRead(): void {
  failedPauseObservationScope = undefined;
  const read = controlStateRead;
  controlStateRead = null;
  read?.abort.abort();
}

async function refreshControlState(target: DetectedGame | null, targetReady = isGameStatusCurrent(), retryUnconfirmed = true): Promise<void> {
  if (!props.open || disposed || (targetReady && !isTargetCurrent(target))) return;
  retireControlStateRead();
  const wakeRevision = wakeGameRecoveryRevision;
  const powerScope = sharedPowerOperationKey(getSharedPowerLifecycle());
  if (!powerScope) return;
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const read = { abort: new AbortController(), scope: powerScope, readyConfirmed: false, done };
  controlStateRead = read;
  try {
    // The menu can recover manual markers even before game recognition is ready.
    const readMarker = () => hasSuspendedState(targetReady ? target?.pid : undefined,
      targetReady ? target?.processCreated : undefined, read.abort.signal, true);
    let state = await readMarker();
    if (retryUnconfirmed && state.unconfirmed && targetReady &&
        controlStateRead === read && props.open && !disposed && isGameStatusCurrent() && isTargetCurrent(target) &&
        wakeRevision === wakeGameRecoveryRevision && sharedPowerOperationKey(getSharedPowerLifecycle()) === powerScope) {
      state = await readMarker();
    }
    if (controlStateRead === read && props.open && !disposed &&
        (targetReady ? isGameStatusCurrent() && isTargetCurrent(target) : state.suspended)) {
      if (wakeRevision !== wakeGameRecoveryRevision || sharedPowerOperationKey(getSharedPowerLifecycle()) !== powerScope) return;
      if (state.unconfirmed) {
        pauseStateKnown.value = false;
        failedPauseObservationScope = powerScope;
        if (read.readyConfirmed) refreshMenuState();
        observeQuickPauseRead(targetReady, target, state);
        return;
      }
      paused.value = state.suspended;
      pauseStateKnown.value = true;
      observeQuickPauseRead(targetReady, target, state);
    }
  } catch { /* A retired observation cannot change this target. */ }
  finally { if (controlStateRead === read) controlStateRead = null; finish(); }
}

function onSuspendedStateSync(): void {
  // This legacy event has no PID/birth. Reread the current target instead of
  // assigning an old game's suspended bit to the new game's button.
  refreshMenuState();
}

// Keep observation failures off the button. A click may retry the read, never the mutation.
let checkingPauseClick = false;
async function requestPause(): Promise<void> {
  if (checkingPauseClick || disabledForAction.value || disposed || !props.open) return;
  if (pauseStateKnown.value) return togglePause();
  const session = taskViewSessionEpoch;
  const epoch = targetEpoch;
  const scope = sharedPowerOperationKey(getSharedPowerLifecycle());
  const direction = paused.value;
  const current = () => props.open && !disposed && session === taskViewSessionEpoch &&
    epoch === targetEpoch && scope === sharedPowerOperationKey(getSharedPowerLifecycle()) &&
    !disabledForAction.value && direction === paused.value;
  checkingPauseClick = true;
  try {
    if (menuStateRefreshPending) await nextTick();
    if (controlStateRead) await controlStateRead.done;
    if (!current()) return;
    if (!pauseStateKnown.value) {
      const ready = isGameStatusCurrent();
      await refreshControlState(ready ? targetGame.value : null, ready, false);
      if (!current()) return;
      if (!pauseStateKnown.value) {
        status('', '暂停状态待确认');
        return;
      }
    }
    await togglePause();
  } finally {
    checkingPauseClick = false;
  }
}

async function togglePause(): Promise<void> {
  if (pauseBusy.value || !pauseStateKnown.value) return;
  const epoch = targetEpoch;
  const scope = sharedPowerOperationKey(getSharedPowerLifecycle());
  const requestingPause = !paused.value;
  const permit = requestingPause ? captureSharedPowerPublicationPermit() : null;
  const session = taskViewSessionEpoch;
  const ownsPauseView = () => props.open && !disposed && session === taskViewSessionEpoch && epoch === targetEpoch;
  const ownsPause = () => permit?.current() === true && ownsPauseView();
  if (requestingPause && !ownsPause()) return;
  let target: LockedGameTarget | null = null;
  pauseBusy.value = true;
  retireControlStateRead();
  try {
    if (!scope) throw new Error('电源状态尚未就绪，请稍后重试');
    if (!requestingPause) {
      resumePreflight = new AbortController();
      // Resume the saved pause owner, not whichever game is now selected.
      const result = await resumeGame(resumePreflight.signal, undefined, true);
      if (!ownsPauseView() || scope !== sharedPowerOperationKey(getSharedPowerLifecycle())) {
        refreshMenuState();
        return;
      }
      retireControlStateRead();
      paused.value = result.failCount > 0;
      refreshMenuState();
      status(result.okCount > 0 ? '已继续 ' + result.okCount + ' 个被冻结的进程' : (result.ok ? '游戏已继续' : '继续失败：' + (result.msgs.join('；') || '没有待恢复的进程')));
    } else {
      const power = captureTaskBatchPower(undefined, undefined, { wire: permit!.wire, current: ownsPause });
      target = await ensureTarget();
      assertActionTarget(target);
      if (!ownsPause()) return;
      const result = await suspendGame(target.pid, target.name || target.title || '当前游戏', target.processCreated, target, true, power);
      if (!ownsPause()) {
        // The old reply proves nothing about this view. Native may already
        // own a pause record; resolve it with a fresh observation.
        if (ownsPauseView()) {
          pauseStateKnown.value = false;
          refreshMenuState();
        }
        return;
      }
      assertActionTarget(target);
      retireControlStateRead();
      paused.value = result.ok;
      if (!result.ok) refreshMenuState();
      status(result.ok ? '已暂停 ' + (target.name || target.title || '当前游戏') : '暂停失败：' + (result.msgs.join('；') || '没有可暂停的游戏进程'));
    }
  } catch (error) {
    if ((!requestingPause || ownsPause()) && epoch === targetEpoch && !disposed && (!target || isActionTargetCurrent(target))) status('', '暂停/继续失败：' + (error as Error).message);
  } finally {
    resumePreflight = null;
    pauseBusy.value = false;
  }
}

let closeFeedbackTarget: { target: LockedGameTarget; replaced: boolean } | null = null;

async function closeCurrentGame(event: MouseEvent): Promise<void> {
  if (closeBusy.value || disposed || !props.open) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const button = event.currentTarget;
  const menuEpoch = menuStateEpoch;
  const epoch = targetEpoch;
  const ownsReceipt = () => permit.current() && props.open && !disposed && menuEpoch === menuStateEpoch;
  let target: LockedGameTarget | null = null;
  closeBusy.value = true;
  try {
    const power = captureTaskBatchPower(undefined, undefined, { wire: permit.wire, current: ownsReceipt });
    target = await ensureTarget();
    assertActionTarget(target);
    if (!ownsReceipt()) return;
    const feedback = origin ? { target, replaced: false } : null;
    closeFeedbackTarget = feedback;
    const result = await closeGame(target.pid, target.name, target.processCreated, target, power);
    if (!result.ok) throw new Error(result.msgs.join('；') || '关闭失败');
    // The terminal receipt may arrive after recognition published no game.
    // A replacement, unlike that expected exit, retires this button's cue.
    if (origin && feedback && !feedback.replaced && ownsReceipt() &&
        button instanceof HTMLElement && button.getClientRects().length && getComputedStyle(button).visibility === 'visible') {
      const modal = topGamepadModal(document);
      if (!modal || modal.contains(button)) sendKeyFeedback('DefaultOk', button, origin);
    }
    if (ownsReceipt() && isActionTargetCurrent(target)) status('已关闭 ' + target.name);
    releaseTarget(target);
    // Exit is published by the sole owner; never publish a local null target.
    await refreshGameStatusStrict();
  } catch (error) {
    if (ownsReceipt() && epoch === targetEpoch && (!target || isTargetCurrent(target))) status('', '关闭游戏失败：' + (error as Error).message);
  } finally {
    closeFeedbackTarget = null;
    closeBusy.value = false;
  }
}

// 系统 Shell 切换请求有独立超时；只有请求被接受后才收起 YMCC。
// 两次回执共享诊断关联号，不将 API 返回当成窗口已经切换完成。
async function openTaskView(event?: MouseEvent): Promise<void> {
  if (taskViewBusy.value || disposed || !props.open) return;
  // Menu lifetime is independent of game recognition and menu state refreshes.
  const sessionEpoch = taskViewSessionEpoch;
  const systemTouchEvidence = readTaskViewSystemTouchEvidence(event);
  const permit = captureSharedPowerPublicationPermit();
  if (!permit?.current()) return;
  if (systemTouchEvidence && (systemTouchEvidence.powerPublicationRevision !== permit.wire.powerPublicationRevision ||
      !permit.wire.powerScope.every((value, index) => value === systemTouchEvidence.powerScope[index]))) return;
  const isSessionCurrent = () => !disposed && props.open && sessionEpoch === taskViewSessionEpoch && permit.current();
  const activationEvidence = readActivationEvidence(event);
  if (activationEvidence.diagnosticActivation === 'gamepad-engine') {
    const target = event?.currentTarget;
    if (!(target instanceof HTMLElement)) return;
    try {
      await taskViewTouch.request(target, {
        ...permit.wire,
        diagnosticAction: 'game-recognition-switch-program',
        diagnosticActionId: `switch-program:${Date.now().toString(36)}:${(++taskViewActionSequence).toString(36)}`,
        requestedAtUnixMs: Date.now(), ...activationEvidence,
      }, isSessionCurrent);
    } catch (error) {
      if (isSessionCurrent()) status('', `切换 Windows 任务视图失败：${(error as Error).message}`);
    }
    return;
  }
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const restoreControllerFocus = previousFocus?.matches('[data-gp-game-control="switch-program"]') &&
    previousFocus.classList.contains('focused');
  let handoverAccepted = false;
  taskViewBusy.value = true;
  try {
    const evidence = {
      ...permit.wire,
      diagnosticAction: 'game-recognition-switch-program' as const,
      diagnosticActionId: `switch-program:${Date.now().toString(36)}:${(++taskViewActionSequence).toString(36)}`,
      requestedAtUnixMs: Date.now(),
      ...systemTouchEvidence,
      ...activationEvidence,
      ...(systemTouchEvidence ? { diagnosticActivation: systemTouchEvidence.diagnosticActivation, diagnosticInputRoute: 'system-touch' as const } : {}),
    };
    if (!await shell.taskViewWithEvidence(evidence)) throw new Error('Windows 未接受切换请求');
    if (!isSessionCurrent()) return;
    // 系统只回执请求是否接受；收起窗口的回执失败需要单独提示。
    try {
      const minimized = await windowApi.minimizeWithEvidence(evidence);
      if (!isSessionCurrent()) return;
      if (!minimized) throw new Error('窗口未接受收起请求');
      handoverAccepted = true;
    } catch (error) {
      if (isSessionCurrent()) status('', `已请求切换程序，但 YMCC 未能收起：${(error as Error).message}`);
      return;
    }
    status('已请求切换程序');
  } catch (error) {
    if (isSessionCurrent()) status('', `切换 Windows 任务视图失败：${(error as Error).message}`);
  } finally {
    taskViewBusy.value = false;
    if (isSessionCurrent() && !handoverAccepted && restoreControllerFocus && previousFocus) {
      // A disabled focused button can leave DOM focus on body while its gamepad
      // highlight survives. Restore only this failed action's empty DOM focus;
      // never reclaim a hidden page, another window, or a newly selected control.
      void nextTick(() => {
        if (!isSessionCurrent() || document.visibilityState !== 'visible' || !document.hasFocus() ||
          (document.activeElement !== document.body && document.activeElement !== document.documentElement) ||
          !previousFocus.isConnected || !previousFocus.classList.contains('focused')) return;
        focusGamepadElement(previousFocus);
      });
    }
  }
}

// 复用 native 的 Win+D 动作；无需游戏目标，也不依赖鼠标后端。
async function returnDesktop(): Promise<void> {
  if (disabledForAction.value || disposed || !props.open) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit?.current()) { status('', '电源尚未就绪，请重试'); return; }
  const epoch = taskViewSessionEpoch;
  const current = () => !disposed && props.open && epoch === taskViewSessionEpoch && permit.current();
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const restoreControllerFocus = previousFocus?.matches('[data-gp-game-control="return-desktop"]') &&
    previousFocus.classList.contains('focused');
  let accepted = false;
  desktopBusy.value = true;
  try {
    accepted = await shell.returnDesktop(permit);
    if (!current()) return;
    if (!accepted) throw new Error('Windows 未接受 Win+D 输入');
    const accept = beginSharedPowerLifecycleReadback();
    const fact = await powerLifecycle.get();
    accept(fact);
    const [generation, serial, sequence] = permit.wire.powerScope;
    if (!current() || fact.known !== true || !isSharedPowerLifecycleAdmitted(fact) || fact.generation !== generation ||
        fact.suspendSerial !== serial || fact.observedNotificationSequence !== sequence ||
        fact.publicationRevision !== permit.wire.powerPublicationRevision) return;
    status('已请求返回桌面');
    emit('close-request');
  } catch (error) {
    if (current()) status('', accepted ? '已发送返回桌面指令，界面状态未确认' : `返回桌面失败：${(error as Error).message}`);
  } finally {
    desktopBusy.value = false;
    if (current() && !accepted && restoreControllerFocus && previousFocus) {
      void nextTick(() => {
        if (!current() || document.visibilityState !== 'visible' || !document.hasFocus() ||
          (document.activeElement !== document.body && document.activeElement !== document.documentElement) ||
          !previousFocus.isConnected || !previousFocus.classList.contains('focused')) return;
        focusGamepadElement(previousFocus);
      });
    }
  }
}

function refreshMenuState(): void {
  if (!props.open || disposed || menuStateRefreshPending) return;
  menuStateRefreshPending = true;
  // A new observation invalidates the cached direction before another click.
  pauseStateKnown.value = false;
  retireControlStateRead();
  // Coalesce notifications while recognition publishes the current target.
  void nextTick(flushMenuStateRefresh);
}

function flushMenuStateRefresh(): void {
  if (!menuStateRefreshPending || !props.open || disposed || disabledForAction.value) return;
  menuStateRefreshPending = false;
  const targetReady = isGameStatusCurrent();
  const target = targetReady ? getCurrentGame() : null;
  if (targetReady && !isTargetCurrent(target)) return;
  if (targetReady) {
    locked.value = getLockedGameTarget();
    void refreshSpeedState(target);
  }
  void refreshControlState(target, targetReady);
}

function onTargetReadiness(current: boolean): void {
  if (!current) {
    retireControlStateRead();
    if (!paused.value) pauseStateKnown.value = false;
  }
  refreshMenuState();
}

function syncCurrentTarget(next: DetectedGame | null): void {
  next = getCurrentGame();
  const previous = policyGame.value;
  policyGame.value = next;
  const session = getLockedGameTarget();
  if (session && !sameTarget(session, next)) releaseTarget(session);
  locked.value = getLockedGameTarget();
  if (closeFeedbackTarget && next && !sameTarget(closeFeedbackTarget.target, next)) closeFeedbackTarget.replaced = true;
  if (fsrTargetGuard && !sameTarget(fsrTargetGuard.target, next) && !(fsrTargetGuard.allowExit && !next)) {
    fsrTargetGuard.invalidated = true;
  }
  if ((!previous && !next) || sameTarget(previous, next)) return;
  ++targetEpoch;
  speedMenu.value?.closeMenu();
  retireControlStateRead();
  ++losslessReadEpoch;
  trainerCancelRequested.value = true;
  trainerMenuOpen.value = false;
  closeLosslessMenu();
  rulesOpen.value = false;
  pauseStateKnown.value = false;
  paused.value = false;
  speedFactor.value = 'off';
  losslessState.value = null;
  losslessReading.value = false;
  if (fsrResolve) closeDialog(false);
  status();
  refreshMenuState();
}

function onTargetLost(event: Event): void {
  const detail = (event as CustomEvent<{ target?: LockedGameTarget; lockGeneration?: number }>).detail;
  const lost = detail?.target;
  if (!lost || detail.lockGeneration !== lost.lockGeneration) return;
  const session = getLockedGameTarget();
  // A delayed A event must not unlock B or a newly captured A session.
  if (session && session.lockGeneration !== lost.lockGeneration) return;
  if (sameTarget(getCurrentGame(), lost)) return;
  releaseTarget(lost);
  syncCurrentTarget(getCurrentGame());
}

function openTrainerMenu(event: MouseEvent): void {
  if (trainerMenuOpen.value || disabledForAction.value || !props.open || disposed) return;
  const modal = topGamepadModal(document);
  if (modal && !modal.contains(event.currentTarget as HTMLElement)) return;
  trainerMenuOrigin = captureKeyFeedbackPopupActivation(event);
  status('');
  trainerMenuOpen.value = true;
}

function closeTrainerMenu(): void {
  trainerMenuOpen.value = false;
  if (trainerBusy.value) { trainerCancelRequested.value = true; status('已取消等待启动，已下载文件会保留'); }
}

async function runTrainer(accepted: () => void): Promise<void> {
  if (trainerBusy.value) {
    if (trainerCancelRequested.value) return;
    trainerCancelRequested.value = true;
    accepted();
    const target = trainerOperationTarget;
    const session = taskViewSessionEpoch;
    if (target) await cancelGameTrainerPreparation(detectedGameName(target), target.path).catch(() => undefined);
    if (target && props.open && trainerMenuOpen.value && session === taskViewSessionEpoch && isActionTargetCurrent(target)) status('已取消修改器启动');
    return;
  }
  const powerPermit = captureSharedPowerPublicationPermit();
  if (!powerPermit || !props.open || !trainerMenuOpen.value || disposed) return;
  const epoch = targetEpoch, session = taskViewSessionEpoch;
  const ownsAction = () => !disposed && props.open && trainerMenuOpen.value &&
    epoch === targetEpoch && session === taskViewSessionEpoch && powerPermit.current() && !trainerCancelRequested.value;
  const release = tryAcquireQuickAction('top-trainer');
  if (!release) { status('', '已有其它快捷操作正在执行，请稍候'); return; }
  let target: LockedGameTarget | null = null;
  trainerBusy.value = true;
  trainerCancelRequested.value = false;
  status('正在准备游戏修改器…');
  try {
    target = await ensureTarget();
    if (!ownsAction() || !isActionTargetCurrent(target)) return;
    trainerOperationTarget = target;
    const captured = target;
    const ownsTarget = () => ownsAction() && isActionTargetCurrent(captured);
    const name = detectedGameName(target);
    if (!name) throw new Error('未识别到真实游戏名，无法搜索修改器');
    const result = await openOrSearchGameTrainer(name, (progress) => {
      if (progress.message && ownsTarget()) status(progress.message);
    }, target.path, {
      powerPermit,
      processTarget: { pid: target.pid, processCreated: target.processCreated },
      interactiveShell: true,
      isCancelled: () => !ownsTarget(),
      isTargetCurrent: async () => {
        if (!ownsTarget()) return false;
        const current = await validateGameTarget(captured);
        return !!current && sameTarget(current, captured) && ownsTarget();
      },
    });
    if (ownsTarget()) {
      if (result.action === 'opened' && result.launchConfirmed) accepted();
      status(result.notice || (result.action === 'opened' ? '已打开游戏修改器' : '修改器搜索已完成'));
    }
  } catch (error) {
    if (ownsAction() && !(error instanceof GameTrainerCancelledError) && (!target || isActionTargetCurrent(target))) {
      status('', '游戏修改器操作失败：' + (error as Error).message);
    }
  } finally {
    trainerOperationTarget = null;
    trainerBusy.value = false;
    trainerCancelRequested.value = false;
    release();
  }
}

async function refreshLosslessState(): Promise<void> {
  const epoch = ++losslessReadEpoch;
  const game = targetGame.value;
  if (!props.open) { losslessState.value = null; losslessProgram.value=null; losslessReading.value = false; return; }
  losslessReading.value = true;
  try {
    const [program,next]=await Promise.allSettled([readLosslessProgram(),game?getLosslessGameState(game.path):Promise.resolve(null)]);
    if(epoch===losslessReadEpoch&&props.open&&!disposed&&isTargetCurrent(game)){
      losslessProgram.value=program.status==='fulfilled'?program.value:null;
      losslessState.value=next.status==='fulfilled'?next.value:null;
    }
  } catch {
    if (epoch === losslessReadEpoch) losslessState.value = null;
  } finally { if (epoch === losslessReadEpoch) losslessReading.value = false; }
}
function ownsLosslessEntry(): boolean {
  const entry = losslessEntry.value;
  if (disposed || !props.open || !entry?.isConnected || !entry.getClientRects().length || getComputedStyle(entry).visibility !== 'visible') return false;
  const modal = topGamepadModal(document);
  return !modal || modal.contains(entry);
}
function onLosslessClick(event: MouseEvent): void {
  if (disabledForAction.value || !targetGame.value || losslessReading.value || losslessState.value?.pending || !losslessState.value?.controlAvailable || !ownsLosslessEntry()) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  void runLosslessScaling(losslessNext.value, origin, permit);
}
function openSettings(event:MouseEvent) {
  const permit=captureSharedPowerPublicationPermit();
  if(!permit || disabledForAction.value || !props.open || settings.value) return;
  const session=taskViewSessionEpoch, epoch=targetEpoch, game=targetGame.value;
  // The empty storage key is reserved for a confirmed no-game session.
  if(game && !game.path?.trim()){status('','游戏路径未确认，请稍后重试');return}
  const path=game?.path || '';
  // An absent or identical preset can belong to a new settings document.
  const generation=getSettingsGeneration(), preset=captureYSettings(path);
  const current=()=>generation===getSettingsGeneration() && !disposed && props.open && isGameStatusCurrent() && session===taskViewSessionEpoch && epoch===targetEpoch &&
    path===(targetGame.value?.path || '') && isTargetCurrent(game) && preset.current();
  if(!current()){status('','小黄鸭设置未确认，请重新打开');return}
  savedSettings.value=preset.value;
  settings.value={origin:captureKeyFeedbackPopupActivation(event),permit,path,current};
}
function closeSettings(value?:YLosslessOptions) {
  settings.value=null;
  if(value){savedSettings.value=value;status('已保存，画面预设用于新增 EXE，文件选择在下次启动时生效')}
  void nextTick(()=>{
    const modal=topGamepadModal(document);
    if(gear.value?.isConnected && (!modal||modal.contains(gear.value)))focusGamepadElement(gear.value);
  });
}
function manageSettings(event:MouseEvent) {
  const menu=settings.value, game=targetGame.value;
  if(!menu?.current()||!game||!menu.permit.current())return;
  settings.value=null;
  losslessMenu.value={target:{...game},current:menu.current,origin:captureKeyFeedbackPopupActivation(event),permit:menu.permit};
}
function closeLosslessMenu(): void { losslessMenu.value = null; settings.value=null; }
watch([()=>targetGame.value?.path,()=>props.open],([path])=>{
  savedSettings.value=ySettings(path||'');
  settings.value=null;
},{immediate:true});
async function onLosslessMenuAction(action: 'off' | 'remove', origin: KeyFeedbackScope | null): Promise<void> {
  const menu = losslessMenu.value;
  closeLosslessMenu();
  // Menu actions belong to the game for which it was opened, never a new target.
  const session = taskViewSessionEpoch;
  const ownsMenu = () => !!menu && menu.permit.current() && props.open && session === taskViewSessionEpoch && isTargetCurrent(menu.target);
  if (!menu || !ownsMenu()) return;
  // Removal itself changes the preset. Check the opening snapshot before
  // dispatch, not when returning focus after a successful deletion.
  if (!menu.current()) { status('', '小黄鸭设置已变化，请重新打开'); return; }
  await runLosslessScaling(action, origin, menu.permit);
  await nextTick();
  if (ownsMenu() && document.activeElement === document.body && ownsLosslessEntry()) {
    focusGamepadElement(losslessEntry.value);
  }
}
async function runLosslessScaling(action: 'on' | 'off' | 'remove', origin: KeyFeedbackScope | null,
  permit: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>): Promise<void> {
  const remove = action === 'remove';
  if (!props.open || disposed || !permit.current()) return;
  if (disabledForAction.value || !targetGame.value || losslessReading.value || losslessState.value?.pending || !losslessState.value?.controlAvailable || (remove && !losslessState.value.profile)) return;
  const enabled=action==='on';
  const release = tryAcquireQuickAction('top-lossless');
  if (!release) { status('', '已有其它快捷操作正在执行，请稍候'); return; }
  const epoch = targetEpoch;
  const session = taskViewSessionEpoch;
  const generation = getSettingsGeneration();
  const ownsAction = () => props.open && !disposed && epoch === targetEpoch && session === taskViewSessionEpoch &&
    generation === getSettingsGeneration() && permit.current();
  let target: LockedGameTarget | null = null;
  busy.value = true;
  status(remove?'正在删除此游戏的小黄鸭配置…':enabled?'正在开启当前游戏的小黄鸭…':'正在关闭当前游戏的小黄鸭…');
  try {
    if (!targetGame.value.path?.trim()) throw new Error('游戏路径未确认，请稍后重试');
    const removal = remove ? captureYSettings(targetGame.value.path) : undefined;
    target = await ensureTarget();
    const captured = target;
    if (!ownsAction()) return;
    if (removal && (!captured.path.trim() || !removal.current(captured.path)))
      throw new Error('小黄鸭设置已变化，请重新确认删除');
    const preset = enabled ? ySettings(captured.path) : undefined;
    const checkpoint = Object.assign(() => {
      if (!ownsAction()) throw new Error('快捷操作会话已变化，请重新操作');
      assertActionTarget(captured);
    }, { permit, yOptions: preset });
    checkpoint();
    if (enabled) savedSettings.value=preset;
    const result = remove
      ? await removeLosslessGameProfile(target.path, checkpoint, target)
      : await setLosslessScalingEnabled(target.path, enabled, checkpoint, target);
    checkpoint();
    if (remove && result.confirmed && !result.pending) {
      // The completed removal owns the old game preset, not a peer's newer save.
      if (removal?.current(target.path)) saveYSettings(target.path,null);
      savedSettings.value=ySettings(target.path);
    }
    if (origin && result.confirmed && !result.pending && ownsLosslessEntry()) {
      sendKeyFeedback(remove ? 'DefaultOk' : enabled ? 'ToggleOn' : 'ToggleOff', losslessEntry.value, origin);
    }
    status(result.notice);
  } catch (error) {
    if (ownsAction() && (!target || isActionTargetCurrent(target))) status('', (remove?'删除此游戏配置失败：':'小黄鸭开关操作失败：') + (error as Error).message);
  } finally {
    busy.value = false;
    release();
    if (ownsAction()) await refreshLosslessState();
  }
}

function openDialog(title: string, description: string, confirmLabel = '确认', cancelLabel = '取消', confirmFirst = true,
  origin = captureKeyFeedbackPower()): Promise<boolean> {
  fsrDialogMode.value = 'confirm';
  fsrDialogTitle.value = title;
  fsrDialogDescription.value = description;
  fsrDialogConfirmLabel.value = confirmLabel;
  fsrDialogCancelLabel.value = cancelLabel;
  fsrDialogOpen.value = true;
  positionOptiDialog();
  return new Promise<boolean>((resolve) => {
    fsrResolve = (value) => resolve(value === true);
    presentDialog(() => confirmFirst ? fsrDialogConfirmEl.value : fsrDialogCancelEl.value, origin);
  });
}

function presentDialog(focus: () => HTMLElement | null | undefined, power: KeyFeedbackScope | null): void {
  const owner = fsrResolve;
  void nextTick(() => {
    if (fsrResolve !== owner || !ownsOptiDialog()) return;
    positionOptiDialog();
    focusGamepadElement(focus() ?? null);
    fsrFeedback.show(fsrDialogPanelEl.value, power);
  });
}

function positionOptiDialog(): void {
  if (!fsrDialogOpen.value) return;
  const trigger = document.querySelector<HTMLElement>('[data-gp-game-control="fsr-import"]');
  const placement = getOptiDialogPlacement(trigger, fsrDialogPanelEl.value);
  fsrDialogAbove.value = placement.above;
  fsrDialogStyle.value = placement.style;
  if(trigger&&fsrDialogMode.value==='backend'){
    const r=trigger.getBoundingClientRect();
    const panel=fsrDialogPanelEl.value;
    if(!panel)return;
    const safe=getGamepadViewportSafeArea();
    const drawer=trigger.closest<HTMLElement>('.game-recognition-popover');
    const zoom=drawer ? getComputedStyle(drawer).zoom : '1';
    panel.style.setProperty('--y-zoom',zoom);
    panel.style.width=r.width+'px';
    const height=panel.scrollHeight+2;
    const above=r.top-safe.top>=height+7;
    const top=above?r.top-height-7:Math.max(safe.top,Math.min(r.bottom+7,safe.bottom-height));
    fsrDialogAbove.value=above;
    fsrDialogStyle.value={'--y-zoom':zoom,position:'fixed',left:r.left+'px',top:top+'px',width:r.width+'px',maxHeight:(safe.bottom-safe.top)+'px'};
  }
}

function resizeOptiDialog(): void {
  positionOptiDialog();
  if (fsrDialogOpen.value) nextTick(positionOptiDialog);
}

function openBackendDialog(origin: KeyFeedbackScope | null): Promise<OptiBackendDecision | null> {
  fsrDialogMode.value = 'backend';
  fsrBackendChoice.value = 'fsr';
  fsrDialogTitle.value = '选择 OptiScaler 方案';
  fsrDialogDescription.value = 'FSR4 / XeSS 套用本地缓存，按联动设置同步到 OPT 客户端；反作弊目标须确认风险，不执行绕过。';
  fsrDialogConfirmLabel.value = '确认';
  fsrDialogCancelLabel.value = '取消';
  fsrDialogOpen.value = true;
  positionOptiDialog();
  return new Promise<OptiBackendDecision | null>((resolve) => {
    fsrResolve = (value, decisionOrigin) => resolve(typeof value === 'string' ? { action: value, origin: decisionOrigin } : null);
    presentDialog(() => fsrDialogPanelEl.value?.querySelector<HTMLElement>('.quick-opti-option-btn'), origin);
  });
}

function ownsOptiDialog(): boolean {
  const panel = fsrDialogPanelEl.value;
  return !disposed && props.open && fsrDialogOpen.value && !!panel?.isConnected && topGamepadModal(document) === panel;
}

function selectOptiBackend(event: MouseEvent, backend: OptiAction): void {
  if (!ownsOptiDialog() || fsrDialogMode.value !== 'backend') return;
  feedbackOnChange(event, 'DefaultOk', backend, () => fsrBackendChoice.value, () => { fsrBackendChoice.value = backend; });
}

function closeDialog(value: boolean | OptiAction | null, userDismissed = false, origin: KeyFeedbackScope | null = null): void {
  if (!fsrDialogOpen.value && !fsrResolve) return;
  const active = document.activeElement;
  const panel = fsrDialogPanelEl.value;
  const restoreFocus = active === document.body || !!panel?.contains(active);
  fsrFeedback.close(userDismissed && props.open && !disposed, origin);
  if (panel) {
    panel.inert = true;
    panel.removeAttribute('data-gp-modal');
  }
  fsrDialogOpen.value = false;
  const resolve = fsrResolve;
  fsrResolve = null;
  resolve?.(value, origin);
  void nextTick(async () => {
    // Resolving the dialog releases busy in its caller, after this render flush.
    await nextTick();
    if (!restoreFocus || disposed || !props.open || fsrDialogOpen.value ||
        (document.activeElement !== document.body && document.activeElement !== active)) return;
    const target = document.querySelector<HTMLElement>('[data-gp-game-control="fsr-import"]:not(:disabled)');
    if (target && gamepadTargetInCurrentLayer(target)) focusGamepadElement(target);
  });
}

function dismissOptiDialog(event: MouseEvent, value: boolean | OptiAction): void {
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement) || !ownsOptiDialog() || !fsrDialogPanelEl.value?.contains(target)) return;
  // Entering the guide is one presentation, not a dismiss followed by a second cue.
  closeDialog(value, value !== 'help', captureKeyFeedbackPopupActivation(event));
}

function onGamepadBack(e: Event): void {
  if (e.defaultPrevented || !ownsOptiDialog()) return;
  e.preventDefault();
  closeDialog(false, true, captureKeyFeedbackGamepadPower());
}

function onOptiPageCommand(event: Event): void {
  if ((event as CustomEvent<{ action?: string }>).detail?.action === 'back') onGamepadBack(event);
}

async function runFsr(event?: MouseEvent): Promise<void> {
  if (busy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  const origin = event ? captureKeyFeedbackPopupActivation(event) : null;
  const release = tryAcquireQuickAction('top-fsr');
  if (!release) { status('', '已有其它快捷操作正在执行，请稍候'); return; }
  busy.value = true;
  status('请选择 OptiScaler 方案…');
  let target: LockedGameTarget | null = null;
  let gamePath = '';
  let selectedGameName = '';
  const epoch = targetEpoch;
  const assertFsrContext = () => {
    if (!permit?.current()) throw new Error('电源状态已变化，已停止后续步骤');
    if (disposed) throw new Error('快捷菜单已关闭，已停止后续步骤');
    if (!target) {
      if (epoch !== targetEpoch) throw new Error('游戏目标已变化，已停止后续步骤');
      return;
    }
    const current = getCurrentGame();
    if (!fsrTargetGuard || fsrTargetGuard.invalidated ||
      (fsrTargetGuard.allowExit ? !!current && !sameTarget(current, target) : !isActionTargetCurrent(target))) {
      throw new Error('游戏目标已变化，已停止后续步骤');
    }
  };
  const canReportFsr = () => permit?.current() === true && !disposed && (target
    ? !!fsrTargetGuard && !fsrTargetGuard.invalidated && (!getCurrentGame() || isCurrentGameTarget(target))
    : epoch === targetEpoch);
  try {
    const decision = await openBackendDialog(origin);
    if (!decision) { if (epoch === targetEpoch && !disposed) status('已取消 OptiScaler 操作'); return; }
    const picked = decision.action;
    if (picked === 'client') { await onOpenOptiConsole(); return; }
    if (picked === 'help') { await openDialog('反作弊离线使用说明', OPTI_OFFLINE_GUIDE, '知道了', '关闭', true, decision.origin); return; }
    if (!permit?.current()) return;
    const power = captureTaskBatchPower(undefined, undefined, permit);
    if (targetGame.value) {
      target = await ensureTarget();
      fsrTargetGuard = { target, allowExit: false, invalidated: false };
      assertFsrContext();
      gamePath = target.path;
      selectedGameName = targetName.value;
    } else {
      // 无游戏识别时仍允许进入 OptiScaler 流程，直接手动选择目标 exe。
      status('未识别到游戏，请手动选择可执行程序…');
      const picked = await dialog.openFile([
        { name: '可执行程序', extensions: ['exe'] },
      ], undefined, permit.wire).catch((error) => {
        if (canReportFsr()) status('', `打开程序选择器失败：${(error as Error).message}`);
        return null;
      });
      assertFsrContext();
      power.check();
      if (!picked) {
        status('已取消 OptiScaler 操作');
        return;
      }
      gamePath = picked.trim();
      if (!gamePath || !/\.exe$/i.test(gamePath)) {
        status('', '请选择 exe 可执行程序');
        return;
      }
      selectedGameName = fileNameFromPath(gamePath);
    }
    const uninstall = picked === 'uninstall';
    const action = uninstall ? '卸载并还原' : '安装';
    const selectedBackend: OptiBackend | 'auto' = uninstall ? 'auto' : picked as OptiBackend;
    let antiCheatAcknowledged = false;
    if (!uninstall) {
      const preflight = await optiscalerAnalyze(gamePath, { wire: permit.wire, current: () => {
        try { assertFsrContext(); return true; } catch { return false; }
      } });
      assertFsrContext();
      if (!preflight.ok || !preflight.scanComplete || !preflight.availableBackends?.includes(selectedBackend as OptiBackend)) {
        throw new Error(preflight.missing?.join('；') || '分析未通过或所选模式缺少缓存，请检查文件/控制器版本。');
      }
      if (preflight.antiCheat) {
        if (!await openDialog('检测到反作弊：仅允许风险确认后的文件导入', optiAntiCheatWarning(selectedGameName), '我了解风险，仍然导入', '取消', false)) {
          if (canReportFsr()) status('已取消导入，游戏文件未修改'); return;
        }
        assertFsrContext();
        antiCheatAcknowledged = true;
      }
    }
    const restartPower = !uninstall && !antiCheatAcknowledged ? power : undefined;
    if (target) {
      assertFsrContext();
      if (!await openDialog('需要结束当前游戏', `OptiScaler ${action}前需要结束「${selectedGameName}」。\n是否立即结束游戏并继续？`, '结束游戏并继续')) {
        if (canReportFsr()) status(`已取消${action}，游戏未结束`);
        return;
      }
      const validated = await validateGameTarget(target);
      if (!validated || !sameTarget(validated, target)) throw new Error('游戏目标已变化，已停止后续步骤');
      assertFsrContext();
      power.check();
      // Ending this captured game is an expected A -> none transition. A new
      // game (including A selected in a newer identity generation) cancels it.
      fsrTargetGuard!.allowExit = true;
      const closed = await closeGame(target.pid, target.name, target.processCreated, target, power);
      assertFsrContext();
      if (!closed.ok) throw new Error(closed.msgs?.join('；') || '关闭游戏失败');
      const exited = await waitForProcessExit(target.pid, target.processCreated, power);
      power.check();
      if (!exited) throw new Error('未确认原游戏进程已退出');
      await refreshGameStatusStrict();
      assertFsrContext();
    }
    assertFsrContext();
    power.check();
    const result = await oneClickOptiScaler(gamePath, uninstall, selectedBackend, { acknowledgeAntiCheatRisk: antiCheatAcknowledged, power, linkClient: getUiSetting('steamOptiClientLink') });
    assertFsrContext();
    if (!result.ok) throw new Error(result.msgs?.join('；') || `${action}失败`);
    power.check();
    const completedName = selectedGameName;
    if (canReportFsr()) status(`OptiScaler ${action}成功（${result.backend === 'xess' ? 'XeSS' : result.backend === 'fsr' ? 'FSR4' : '自动'}）${result.version ? ` · ${result.version}` : ''}${result.warnings?.length ? `\n${result.warnings.join('\n')}` : ''}${result.clientSyncMessage ? `\n${result.clientSyncMessage}` : ''}${antiCheatAcknowledged || result.antiCheat ? '\n未自动启动：请自行使用已确认的离线方式；未执行反作弊绕过。' : ''}`);
    if (target) releaseTarget(target);
    if (canReportFsr() && restartPower && optiMayOfferLaunch(antiCheatAcknowledged, result.antiCheat === true) && await openDialog('是否启动游戏', `「${completedName}」已安装完成，是否现在启动游戏？`, '启动游戏')) {
      assertFsrContext();
      if (!canReportFsr()) return;
      try {
        if (!await executePowerScoped(gamePath, [], canReportFsr, restartPower)) throw new Error('系统未接受启动请求');
        if (canReportFsr()) status(`已启动：${completedName}，请按 Y 刷新`);
      } catch (error) {
        if (canReportFsr()) status('', `OptiScaler ${action}已完成，但未确认启动游戏：${(error as Error).message}`);
      }
    }
  } catch (error) {
    if (canReportFsr()) status('', `OptiScaler 操作失败：${(error as Error).message}`);
  } finally {
    fsrTargetGuard = null;
    busy.value = false;
    release();
  }
}

async function commitSpeed(value: string | number, accepted: () => void): Promise<void> {
  const factor = Number(value);
  if (!props.open || disabledForAction.value || gameSpeedUnchanged(speedFactor.value, factor)) return;
  const epoch = targetEpoch, session = taskViewSessionEpoch;
  let target: LockedGameTarget | null = null;
  const admission = captureSpeedActionAdmission(() => props.open && !disposed && epoch === targetEpoch &&
    session === taskViewSessionEpoch && (!target || isActionTargetCurrent(target)));
  if (!admission) return;
  const release = tryAcquireQuickAction('top-speed');
  if (!release) { status('', '已有其它快捷操作正在执行，请稍候'); return; }
  speedBusy.value = true;
  try {
    target = await ensureTarget();
    if (!admission.current()) return;
    if (isMinecraftTarget(target)) throw new Error('当前游戏暂不支持安全变速');
    const result = factor === 1
      ? await clearGameSpeed(target.pid, 'user-reset', admission)
      : await applyGameSpeed(target.pid, factor, target, 'user-factor', admission);
    if (!admission.current()) return;
    if (!result.ok || result.safeFallback || result.skipped) throw new Error(result.msgs.join('；') || '变速未应用');
    if (gameSpeedValue(target, getGameSpeedState()) !== factor) {
      throw new Error('游戏变速结果与请求不一致');
    }
    speedFactor.value = factor;
    status(factor === 1 ? '已恢复 1×' : '已应用 ' + factor + '× 游戏变速');
    accepted();
  } catch (error) {
    if (admission.current()) {
      await refreshSpeedState(targetGame.value);
      if (admission.current()) {
        status('', '游戏变速失败：' + (error as Error).message);
      }
    }
  } finally {
    speedBusy.value = false;
    release();
  }
}

function onWakeGameRecovery(power: SharedPowerLifecycleSnapshot): void {
  const revision = power.gameWakeRecoveryRevision ?? 0;
  const scope = sharedPowerOperationKey(power);
  const completed = isSharedPowerLifecycleAdmitted(power) && revision > wakeGameRecoveryRevision;
  if (!completed && scope === pauseObservationScope) return;
  pauseObservationScope = scope;
  if (completed) wakeGameRecoveryRevision = revision;
  // A changed power scope can invalidate the observation without a game completion notice.
  pauseStateKnown.value = false;
  retireControlStateRead();
  if (scope) refreshMenuState();
}

function onWakeGameReadyRecheck(power: SharedPowerLifecycleSnapshot): void {
  const scope = sharedPowerOperationKey(power);
  if (!scope) return;
  if (controlStateRead?.scope === scope) controlStateRead.readyConfirmed = true;
  else if (scope === failedPauseObservationScope) refreshMenuState();
}

function onCustomStatus(value: { message?: string; error?: string }): void {
  status(value.message || '', value.error || '');
}

function onRulesStatus(value: { message?: string; error?: string }): void {
  status(value.message || '', value.error || '');
}

function onRulesChanged(value: { currentBlacklisted?: boolean }): void {
  if (value.currentBlacklisted) {
    rulesOpen.value = false;
    // Rule changes are re-evaluated by the recognition owner, never locally.
    void refreshGameStatusStrict().catch(() => undefined);
  }
}

watch(() => props.open, (open) => { ++menuStateEpoch; ++taskViewSessionEpoch; taskViewTouch.cancel(); if (open) { pauseStateKnown.value = false; refreshMenuState(); } else { menuStateRefreshPending = false; retireControlStateRead(); resumePreflight?.abort(); trainerMenuOpen.value = false; closeLosslessMenu(); speedMenu.value?.closeMenu(); } });
watch(disabledForAction, (busy) => { if (!busy) flushMenuStateRefresh(); });
watch(() => [props.open, targetGame.value?.pid, targetGame.value?.processCreated, targetGame.value?.path, targetGame.value?.identityGeneration], () => { stopLosslessObservation?.();stopLosslessObservation=props.open?retainLosslessObservation():null;void refreshLosslessState(); });

onMounted(() => {
  if(props.open&&!stopLosslessObservation)stopLosslessObservation=retainLosslessObservation();
  stopLosslessState = onLosslessScalingChanged(() => { if (props.open && !busy.value) void refreshLosslessState(); });
  void refreshLosslessState();
  stopTrainerState = subscribeGameTrainerState(() => { trainerStateRevision.value += 1; });
  stopPolicyGame = subscribePolicyGameStatus(syncCurrentTarget);
  stopTargetReadiness = subscribeGameTargetReadiness(onTargetReadiness);
  // Claim the inner dialog before the enclosing recognition menu reserves legacy B.
  window.addEventListener('gp:page-command', onOptiPageCommand);
  window.addEventListener('ipc:gamepad-back', onGamepadBack);
  window.addEventListener('resize', resizeOptiDialog);
  window.addEventListener(QUICKAPP_SUSPENDED_EVENT, onSuspendedStateSync as EventListener);
  stopWakeGameRecovery = onSharedPowerLifecycle(onWakeGameRecovery, {
    observeGameWakeRecovery: true, observeSuspendSerial: true, observeNotificationSequence: true,
    onReadyRecheck: onWakeGameReadyRecheck,
  });
  window.addEventListener('game-quick-target-lost', onTargetLost);
  refreshMenuState();
});
onBeforeUnmount(() => {
  disposed = true;
  menuStateRefreshPending = false;
  ++menuStateEpoch;
  ++taskViewSessionEpoch;
  taskViewTouch.cancel();
  retireControlStateRead();
  resumePreflight?.abort();
  ++losslessReadEpoch;
  stopLosslessState?.();
  stopLosslessObservation?.();
  trainerCancelRequested.value = true;
  stopTrainerState?.();
  stopTargetReadiness?.();
  stopPolicyGame?.();
  window.removeEventListener('gp:page-command', onOptiPageCommand);
  window.removeEventListener('ipc:gamepad-back', onGamepadBack);
  window.removeEventListener('resize', resizeOptiDialog);
  window.removeEventListener(QUICKAPP_SUSPENDED_EVENT, onSuspendedStateSync as EventListener);
  stopWakeGameRecovery?.();
  window.removeEventListener('game-quick-target-lost', onTargetLost);
  if (fsrResolve) closeDialog(false);
});
</script>

<template>
  <div class="game-quick-menu integrated-game-menu" data-gp-game-quick-menu>
    <div class="game-quick-header illustrated">
      <img :key="banner||steamGrid" :src="banner||steamGrid" alt="" :class="{ambient: !targetGame, playing: !targetGame && showArtwork}"
           @error="banner ? banner='' : fallbackGrid()"/>
      <div class="game-quick-target">
        <slot name="feedback" :display-error="displayError" />
        <AppIcon name="gamepad" /><OverflowGameName :name="targetName" />
      </div>
    </div>

    <!-- 视觉顺序即手柄横向顺序：data-gp-col 必须与按钮的 DOM 顺序一致（0 切换程序、
         1 返回桌面、2 暂停游戏、3 关屏下载、4 关闭游戏）。 -->
    <div class="quick-game-controls" data-gp-group="game-quick-game-controls" data-gp-game-row="controls">
      <button type="button" data-gp-row="0" data-gp-col="0" data-gp-game-control="switch-program" data-key-feedback-own-cue :disabled="disabledForAction" @click="openTaskView">
        <AppIcon name="monitor" />切换程序
      </button>
      <button type="button" data-gp-row="0" data-gp-col="1" data-gp-game-control="return-desktop" data-key-feedback-own-cue :disabled="disabledForAction" title="Win+D" @click="returnDesktop">
        <AppIcon name="return-desktop" />返回桌面
      </button>
      <button ref="pauseButtonEl" type="button" data-gp-row="0" data-gp-col="2" data-key-feedback-own-cue :disabled="disabledForAction || (!paused && !targetGame)" @click="requestPause">
        <AppIcon :name="paused ? 'play' : 'pause'" />{{ paused ? '继续游戏' : '暂停游戏' }}
      </button>
      <button type="button" data-gp-row="0" data-gp-col="3" data-gp-game-control="screen-download" :disabled="disabledForAction" @click="screenDownload">
        <svg class="app-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 4h18v12H3zM8 20h8M12 16v4M12 7v5M9 10l3 3 3-3"/></svg>关屏下载
      </button>
      <button type="button" class="danger" data-gp-row="0" data-gp-col="4" data-key-feedback-own-cue :disabled="disabledForAction || !targetGame" @click="closeCurrentGame">
        <AppIcon name="close" />关闭游戏
      </button>
    </div>

    <!-- 第二排专属配置、第三排游戏黑白名单；视觉顺序与手柄导航一致。 -->
    <GameCustomProfilePanel
      :game="policyGame"
      :open="open"
      @status="onCustomStatus"
    />


    <div class="game-quick-actions" data-gp-group="game-quick-actions">
      <button type="button" class="quick-action quick-fsr" :aria-expanded="fsrDialogOpen" data-gp-game-row="actions-1" data-gp-row="1" data-gp-col="0" data-gp-game-control="fsr-import" data-key-feedback-own-cue :disabled="disabledForAction" @click="runFsr">
        <AppIcon name="bolt" /><span><strong>OPT插帧</strong><small>FSR / Xess</small></span>
      </button>
      <div class="y-lossless-pair">
        <button ref="losslessEntry" type="button" class="quick-action quick-lossless" data-gp-game-row="actions-1" data-gp-row="1" data-gp-col="1" data-gp-game-control="lossless-scaling" data-key-feedback-own-cue
          :disabled="disabledForAction || !targetGame || losslessReading || losslessState?.pending || !losslessState?.controlAvailable" @click="onLosslessClick">
          <img class="lossless-app-icon" :src="losslessAppIcon" alt=""><span class="quick-lossless-text"><strong>小黄鸭插帧</strong><small role="status"><span class="lossless-program-dot" :class="{running:losslessProgram?.known && losslessProgram.running,unknown:!losslessProgram?.known}" aria-hidden="true"></span>{{losslessHint}}</small></span>
        </button>
        <button ref="gear" type="button" class="y-lossless-gear" aria-label="小黄鸭设置" aria-haspopup="dialog" :aria-expanded="!!settings" data-gp-game-row="actions-1" data-gp-row="1" data-gp-col="2" data-gp-game-control="lossless-settings" data-key-feedback-own-cue :disabled="disabledForAction||losslessState?.pending" @click="openSettings"><AppIcon name="settings"/></button>
      </div>
      <GameLosslessSettings v-if="settings" v-bind="settings" :initial="savedSettings" :game-setting="gameFrameSetting(losslessState?.profile?.block)" :manage="!!losslessState?.profile" @close="closeSettings()" @saved="closeSettings" @manage="manageSettings"/>
      <GameLosslessMenu v-if="losslessMenu" :origin="losslessMenu.origin" :game-name="targetName" :removable="!!losslessState?.profile" :disabled="disabledForAction || losslessReading || !!losslessState?.pending || !losslessState?.controlAvailable" @close="closeLosslessMenu" @action="onLosslessMenuAction" />
      <button type="button" class="quick-action" data-gp-game-row="actions-2" data-gp-row="2" data-gp-col="0" data-gp-game-control="trainer-menu" data-key-feedback-own-cue :disabled="disabledForAction" :aria-expanded="trainerMenuOpen" aria-haspopup="dialog" @click="openTrainerMenu">
        <AppIcon :name="trainerBusy ? 'close' : 'play'" /><span><strong>{{ trainerButtonLabel }}</strong><small>{{ trainerBusy ? trainerButtonHint : '启动与管理' }}</small></span>
      </button>
      <GameTrainerMenu v-if="trainerMenuOpen" :origin="trainerMenuOrigin" :game="targetGame" :game-name="targetName" :has-game="!!targetGame" :busy="trainerBusy" :hint="trainerButtonHint" :message="statusMsg" :error="errMsg" @close="closeTrainerMenu" @launch="runTrainer" @status="onCustomStatus" />
      <div class="quick-speed" :class="{ 'is-disabled': disabledForAction || !targetGame }" data-gp-game-row="actions-2" data-gp-row="2" data-gp-col="1">
        <Dropdown ref="speedMenu" width="100%" popup-class="game-speed-list" :model-value="speedFactor" :options="speedOptions" :commit="commitSpeed" :disabled="disabledForAction || !targetGame" :aria-label="'游戏变速 '+speedLabel" gp-row="2" gp-col="1">
          <template #trigger><AppIcon name="speed"/><span class="factor"><strong>游戏变速</strong><small>{{speedLabel}}</small></span></template>
        </Dropdown>
      </div>
    </div>

    <GameMenuLevels>
    <div class="dual-tools">
    <GameRulePanel
      :game="targetGame"
      :open="rulesOpen"
      @toggle="rulesOpen = !rulesOpen"
      @close="rulesOpen = false"
      @status="onRulesStatus"
      @changed="onRulesChanged"
    />
    <MenuBubble label="录像" @show="refreshRecording">
      <template #entry="{toggle,open:expanded}">
        <button type="button" class="game-rules-head capture-button"
          :class="{ active: expanded, recording: recording===true, pending: captureBusy }"
          data-key-feedback-own-cue data-gp-game-row="rules-entry" aria-haspopup="dialog"
          :aria-expanded="expanded" :aria-busy="captureBusy" @click="!captureBusy && toggle($event)">
          <span class="rec-symbol" aria-hidden="true"></span>
          <strong aria-live="polite">{{ captureBusy ? '处理中…' : recording ? '录制中' : '录像' }}</strong>
        </button>
      </template>
      <template #default="{close}">
        <button :disabled="!targetGame" @click="captureAction('record',close)"><span class="rec-symbol"></span>{{ recording===null ? '开始 / 停止录制' : recording ? '停止录制' : '开始录制' }}</button>
        <button :disabled="!targetGame" @click="captureAction('shot',close)"><AppIcon name="monitor"/>截图<small>5 秒后</small></button>
        <button @click="captureAction('folder',close)"><AppIcon name="folder"/>打开截图文件夹</button>
        <button @click="captureAction('settings',close)"><AppIcon name="settings"/>录制设置</button>
      </template>
    </MenuBubble>
    </div></GameMenuLevels>
    <div class="game-quick-footer"  data-gp-group="game-quick-footer" data-gp-game-row="footer">
      <button ref="refreshButton" type="button" data-key-feedback-own-cue :disabled="disabledForAction" @click="onRefreshClick"><span class="controller-key quick-key-y" data-controller-key="Y">Y</span>刷新游戏获取</button>
      <button type="button" class="cancel" data-key-feedback-own-cue @click="onCloseClick"><span class="controller-key quick-key-b" data-controller-key="B">B</span>关闭页面</button>
    </div>

    <Teleport to="body">
      <Transition name="quick-dialog">
        <div v-if="fsrDialogOpen" :key="fsrDialogMode" ref="fsrDialogPanelEl" class="quick-dialog y-menu-options" :class="{ above: fsrDialogAbove, 'menu-backend':fsrDialogMode==='backend' }" :style="fsrDialogStyle" data-gp-modal data-gp-game-quick-dialog role="alertdialog" aria-modal="true">
          <div class="quick-dialog-title"><AppIcon name="bolt" />{{ fsrDialogTitle }}</div>
          <p>{{ fsrDialogDescription }}</p>
          <template v-if="fsrDialogMode === 'backend'">
            <div class="quick-opti-options" role="group" aria-label="OptiScaler 方案">
              <button
                v-for="backend in OPTI_BACKEND_CHOICES"
                :key="backend"
                type="button"
                class="quick-opti-option-btn"
                :class="{ selected: fsrBackendChoice === backend }"
                :aria-pressed="fsrBackendChoice === backend"
                data-key-feedback-own-cue
                @click="selectOptiBackend($event, backend)"
              >{{ backend === 'xess' ? 'XeSS' : 'FSR4' }}</button>
              <button type="button" class="quick-opti-option-btn" :class="{ selected: fsrBackendChoice === 'client' }" :aria-pressed="fsrBackendChoice === 'client'" data-key-feedback-own-cue @click="selectOptiBackend($event, 'client')">OPT 客户端</button>
            </div>
            <div class="quick-opti-anticheat-actions" role="group" aria-label="反作弊说明与还原">
              <button type="button" class="quick-opti-option-btn" :class="{ selected: fsrBackendChoice === 'help' }" :aria-pressed="fsrBackendChoice === 'help'" data-key-feedback-own-cue @click="selectOptiBackend($event, 'help')">反作弊说明</button>
              <button
                type="button"
                class="quick-opti-option-btn uninstall"
                :class="{ selected: fsrBackendChoice === 'uninstall' }"
                :aria-pressed="fsrBackendChoice === 'uninstall'"
                data-key-feedback-own-cue
                @click="selectOptiBackend($event, 'uninstall')"
              >卸载并还原</button>
            </div>
          </template>
          <div class="quick-dialog-actions">
            <button ref="fsrDialogConfirmEl" type="button" data-key-feedback-own-cue @click="dismissOptiDialog($event, fsrDialogMode === 'backend' ? fsrBackendChoice : true)">{{ fsrDialogConfirmLabel }}</button>
            <button ref="fsrDialogCancelEl" type="button" data-key-feedback-own-cue @click="dismissOptiDialog($event, false)">{{ fsrDialogCancelLabel }}</button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
/* Bound grid tracks so a long title scrolls instead of widening every action row. */
.game-quick-menu { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 8px; }
.game-quick-header { display:grid;grid-template-columns:minmax(0,1fr);min-width:0;position:relative;isolation:isolate;overflow:hidden;border-radius:8px;align-items:end }
.game-quick-header.illustrated{height:112px;background:#101a24}
.game-quick-header img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-1;opacity:1}
@media(prefers-reduced-motion:no-preference){
 .game-quick-header img.ambient{width:160%;height:160%;max-width:none;animation:menu-art 15s steps(240,end) infinite alternate paused}
 .game-quick-header img.playing{animation-play-state:running}
}
@keyframes menu-art{from{transform:translate3d(0,-37.5%,0)}to{transform:translate3d(-37.5%,0,0)}}
.illustrated .game-quick-target{position:relative;padding:0 12px;color:white;text-shadow:0 1px 3px black}
.game-quick-target { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--text); font-size: 12px; font-weight: 700; }
.game-quick-target :deep(svg) { width: 15px; height: 15px; color: var(--accent); flex: 0 0 auto; }
.game-quick-target span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.game-quick-target small { color: var(--text-dim); font-size: 9px; font-weight: 500; }
.game-quick-header-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.game-quick-footer { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 2px; }
.game-quick-footer button { min-height: 30px; border: 1px solid rgba(255,255,255,.08); border-radius: 7px; background: var(--bg-input); color: var(--text); font-size: 10px; cursor: pointer; }
.game-quick-footer button strong { margin-right: 3px; font-weight: 800; }
.game-quick-footer button.cancel { color: var(--text); }
.game-quick-header-actions button { min-height: 30px; border: 1px solid rgba(255,255,255,.08); border-radius: 7px; background: var(--bg-input); color: var(--text); font-size: 10px; cursor: pointer; }
.game-quick-header-actions button strong { margin-right: 3px; font-weight: 800; }
.quick-key-y { color: #f5b942; }
.quick-key-x { color: var(--accent); }
.quick-key-b { color: var(--danger); }
.game-quick-header-actions button.cancel { color: var(--text); }
.game-quick-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
.quick-action, .quick-speed { min-width: 0; min-height: 48px; padding: 7px 8px; border: 1px solid rgba(255,255,255,.08); border-radius: 8px; background: var(--bg-input); color: var(--text); }
.quick-action { display: flex; align-items: center; gap: 7px; text-align: left; cursor: pointer; }
.quick-action :deep(svg), .quick-speed-title :deep(svg) { width: 16px; height: 16px; color: var(--accent); flex: 0 0 auto; }
.quick-action span { display: grid; gap: 2px; min-width: 0; }
.quick-action strong { font-size: 11px; }
.quick-action small, .quick-speed-title { color: var(--text-dim); font-size: 9px; }
.lossless-app-icon { width:16px;height:16px;object-fit:contain;flex:0 0 16px; }
.quick-lossless-text { flex: 1; min-width: 0; }
.quick-action .quick-lossless-text small { display:flex;align-items:center;gap:6px; }
.quick-action .lossless-program-dot { display:inline-block;flex:0 0 7px; width:7px; height:7px; border-radius:50%; background:#c4c4c4; }
.lossless-program-dot.running { background:#4cc38a; }
.lossless-program-dot.unknown { background:#d6a34c; }
.quick-action.active { border-color: color-mix(in srgb, var(--accent) 45%, transparent); color: var(--accent); }
.quick-speed { display: grid; grid-template-columns: minmax(0, 1fr) 82px; align-items: center; gap: 5px; }
.quick-speed.is-disabled { opacity: .45; cursor: default; }
.quick-speed.is-disabled :deep(.dd-trigger:disabled) { opacity: 1; }
.quick-speed-title { display: inline-flex; align-items: center; gap: 4px; color: var(--text); font-size: 11px; font-weight: 700; }
.quick-rules-entry { display: flex; align-items: center; gap: 7px; width: 100%; min-height: 42px; padding: 7px 8px; border: 1px solid rgba(255,255,255,.08); border-radius: 8px; background: var(--bg-input); color: var(--text); text-align: left; cursor: pointer; }
.quick-rules-entry :deep(svg) { width: 16px; height: 16px; color: var(--accent); flex: 0 0 auto; }
.quick-rules-entry span { display: grid; gap: 2px; min-width: 0; }
.quick-rules-entry strong { font-size: 11px; }
.quick-rules-entry small { color: var(--text-dim); font-size: 9px; }
.quick-rules-entry.active { border-color: color-mix(in srgb, var(--accent) 45%, transparent); color: var(--accent); }
.quick-submenu-chevron { display: inline-flex; align-items: center; justify-content: center; width: 22px; margin-left: auto; color: var(--accent); font-size: 16px; line-height: 1; }
.quick-submenu-pop-enter-active, .quick-submenu-pop-leave-active { transition: opacity .16s ease, transform .16s ease; transform-origin: top center; }
.quick-submenu-pop-enter-from, .quick-submenu-pop-leave-to { opacity: 0; transform: translateY(-5px) scale(.985); }
.quick-game-controls { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.quick-game-controls button { flex-direction: column; }
.quick-game-controls button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: 0; min-height: 38px; padding: 6px 5px; border: 1px solid rgba(255,255,255,.08); border-radius: 8px; background: var(--bg-input); color: var(--text); font-size: 10px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.quick-game-controls button :deep(.app-icon) { width: 14px; height: 14px; flex: 0 0 auto; }
.quick-game-controls button.active { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.quick-game-controls button.danger { color: var(--danger); }
.quick-status { color: var(--ok); font-size: 10px; line-height: 1.35; white-space: pre-line; }
.quick-status.error { color: var(--danger); }
.quick-dialog { box-sizing: border-box; overflow-y: auto; padding: 1.14em; border: 1px solid rgba(255,255,255,.12); border-radius: 10px; background: color-mix(in srgb, var(--bg-solid) 96%, #101722); box-shadow: 0 16px 40px rgba(0,0,0,.55); z-index: 1000; }
.quick-dialog-title { display: flex; align-items: center; gap: .5em; font-weight: 700; font-size: 1.14em; }
.quick-dialog-title :deep(svg) { width: 1.25em; height: 1.25em; color: var(--accent); }
.quick-dialog p { white-space: pre-line; color: var(--text-dim); font-size: 1em; line-height: 1.5; margin: .7em 0; }
.quick-dialog-actions { display: grid; grid-template-columns: 1fr 1fr; gap: .7em; }
.quick-dialog-actions button { min-width: 0; min-height: 3.14em; padding: .5em; font-size: 1em; border: 1px solid rgba(255,255,255,.08); border-radius: 7px; background: var(--bg-input); color: var(--text); cursor: pointer; }
.quick-dialog-actions button:first-child { background: var(--accent); color: #07131d; font-weight: 700; }
.quick-opti-anticheat-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .7em; margin: .7em 0; }
.quick-opti-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .7em; margin: .7em 0; }
.quick-opti-option-btn { min-width: 0; min-height: 3.14em; padding: .5em; border: 1px solid rgba(255,255,255,.1); border-radius: 7px; background: var(--bg-input); color: var(--text); font-size: 1em; font-weight: 700; cursor: pointer; }
.quick-opti-option-btn:hover, .quick-opti-option-btn.selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, var(--bg-input)); color: var(--accent); }
.quick-opti-option-btn.uninstall { color: var(--danger); }
.quick-opti-option-btn.uninstall:hover, .quick-opti-option-btn.uninstall.selected { border-color: var(--danger); background: color-mix(in srgb, var(--danger) 12%, var(--bg-input)); }
button:disabled { opacity: .45; cursor: default; }
.dual-tools{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;position:relative;min-width:0}
.capture-button{display:flex;align-items:center;gap:8px;width:100%;color:var(--text);cursor:pointer}
.dual-tools .capture-button:is(.focused,:focus-visible,.active,.pending){
  background:color-mix(in srgb,var(--accent) 24%,var(--console-surface-alt));
  border-color:var(--accent);
}
.dual-tools .capture-button.recording{
  background:#992b39;
  border-color:#ff7681;
  color:#fff;
}
.dual-tools .capture-button.recording strong{color:white}
.dual-tools .capture-button.recording .rec-symbol{border-color:white;background-color:white}
.dual-tools .capture-button.recording:is(.active,.focused,:focus-visible){background:#b53240;outline:2px solid white;outline-offset:-3px}
.dual-tools .capture-button.pending{box-shadow:inset 0 0 0 2px currentColor}
.rec-symbol{display:inline-block;width:16px;height:16px;flex:none;border:2px solid var(--accent);border-radius:50%;background:var(--accent);padding:2px;background-clip:content-box}
.menu-fly .rec-symbol{border-color:#ff676d;background-color:#ff676d}
.quick-dialog.menu-backend{display:grid;gap:4px;padding:6px;overflow:auto;border-radius:11px;background:var(--bg-solid);border:1px solid #344457;box-shadow:0 12px 32px #0009}
.menu-backend .quick-dialog-title,.menu-backend>p{display:none}
.menu-backend .quick-opti-options,.menu-backend .quick-opti-anticheat-actions{display:contents}
.menu-backend .quick-opti-option-btn{min-height:36px;text-align:left;padding:6px 10px;font-size:13px}
.menu-backend .quick-dialog-actions{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:0}
.menu-backend .quick-dialog-actions button{min-width:0;padding:4px;font-size:12px}
</style>

<!-- The Y panel and its own teleports share the capture row's metrics.
     No root, shell, standalone view, or global button rules. -->
<style>
[data-gp-game-quick-menu] .y-lossless-pair{display:grid;grid-template-columns:minmax(0,1fr) 46px;gap:2px;min-width:0}
body [data-gp-game-quick-menu] .y-lossless-pair .quick-lossless{border-radius:9px 2px 2px 9px;padding:8px;gap:6px}
[data-gp-game-quick-menu] .y-lossless-gear{display:grid;place-items:center;border:1px solid var(--console-line);border-radius:2px 9px 9px 2px;background:var(--console-surface-alt);color:var(--accent);cursor:pointer}
[data-gp-game-quick-menu] .y-lossless-gear svg{width:21px;height:21px}
[data-gp-game-quick-menu] .y-lossless-gear:is(:hover,:focus-visible,.focused){background:var(--accent-surface)}
[data-gp-game-quick-menu].integrated-game-menu :is(button,button span,strong,small,.factor,.dd-trigger,.dd-trigger span,.slider-val):not(.controller-key,.overflow-game-name),
.y-menu-options:is(.trainer-menu,.menu-backend) :is(button,strong),
.game-speed-list .dd-option {
  --y-reference:var(--ymcc-action-base, 14px);
  font-size:calc(var(--y-reference) * var(--text-factor,1) * var(--y-zoom,1))!important;
  font-weight:650!important;
  line-height:1.35!important;
}
[data-gp-game-quick-menu].integrated-game-menu button small{font-weight:500!important}
[data-gp-game-quick-menu] .quick-lossless-text small{white-space:normal;flex-wrap:wrap;row-gap:1px}
.y-menu-options:is(.trainer-menu,.menu-backend){border:1px solid #344457!important;border-radius:11px!important;background:var(--bg-solid)!important;box-shadow:0 12px 32px #0009!important}
.y-menu-options:is(.trainer-menu,.menu-backend) button,
[data-gp-game-quick-menu] .menu-fly button,
.game-speed-list .dd-option{
  min-height:3em!important;
  padding:8px 10px!important;
  gap:8px!important;
  border-radius:7px!important;
}
.y-menu-options:is(.trainer-menu,.menu-backend) :is(.trainer-menu-action,.quick-opti-option-btn,.trainer-menu-cancel),
[data-gp-game-quick-menu] .menu-fly button{
  display:flex;align-items:center;
  background:var(--console-surface-alt)!important;
  border:1px solid transparent!important;
  box-shadow:none!important;
  outline:none!important;
}
.y-menu-options.trainer-menu button svg{width:17px;height:17px;flex:none}
.y-menu-options.trainer-menu .trainer-menu-action span{gap:0}
.y-menu-options:is(.trainer-menu,.menu-backend) button:enabled:is(:hover,:focus,.focused,.gp-focus,.selected):not(.quick-dialog-actions button),
[data-gp-game-quick-menu] .menu-fly button:enabled:is(:hover,:focus,.focused,.gp-focus){
  background:var(--accent-surface)!important;
  border-color:var(--accent)!important;
  color:var(--text);
}
.y-menu-options:is(.trainer-menu,.menu-backend) button:enabled:is(:focus-visible,.focused,.gp-focus):not(.quick-dialog-actions button),
[data-gp-game-quick-menu] .menu-fly button:enabled:is(:focus-visible,.focused,.gp-focus){
  box-shadow:inset 0 0 0 2px var(--accent)!important;
}
</style>
