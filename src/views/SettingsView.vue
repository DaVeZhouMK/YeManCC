<script setup lang="ts">
import { captureKeyFeedbackPopupActivation, feedbackOnChange, feedbackOnSwitch, sendKeyFeedback } from '@/bridge/keyFeedback';
import { topGamepadModal } from '@/gamepad/controlScope';
import { focusGamepadElement } from '@/gamepad/focus';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
// [AI:USER:SETTINGS] 外观、诊断日志、更新各按对应控件作用；导出日志→生成日志包，不代表问题已诊断或功能已验收。
// 更新进度/安装结果与设置保存分别呈现；修改本项保留其他模块用户配置，具体持久化读 bridge/settingsRepository.ts。
import DiagnosticLogPauseClearButton from '@/components/DiagnosticLogPauseClearButton.vue';
import { BUG_REPORTING_AVAILABLE } from '@/bug-report/availability';
import SettingsSections from '@/components/SettingsSections.vue';
import ManualDebugSettings from '@/components/ManualDebugSettings.vue';
import BatteryChargeSettings from '@/components/BatteryChargeSettings.vue';
import CcdCard from '@/components/CcdCard.vue';
import UndervoltCard from '@/components/UndervoltCard.vue';
import GpuDedicatedMemorySettings from '@/components/GpuDedicatedMemorySettings.vue';
import UsbipUpgradeStatus from '@/components/UsbipUpgradeStatus.vue';
import PcieLinkSavingsSettings from '@/components/PcieLinkSavingsSettings.vue';
import BackgroundEffectPreview from '@/components/BackgroundEffectPreview.vue';
import Slider from '@/components/Slider.vue';
import KeyFeedbackSettings from '@/components/KeyFeedbackSettings.vue';
import { updateGameNotice } from '@/bridge/updateActivityNotice';
import { updatePredownloadState, setUpdatePredownloadEnabled } from '@/bridge/updatePredownload';
import IntegratedPage from '@/components/IntegratedPage.vue';
import {useRoute} from 'vue-router';
const settingsRoute=useRoute();
import { tdpDiagnosticDeliveryFailures, tdpDiagnosticDeliveryEvidence } from '@/bridge/tdpStaticDiagnostics';
import { frontendDiagnosticDeliveryFailures, frontendDiagnosticDeliveryEvidence, observeDetailGateStage, observeDetailGateRecovery, observeDetailGatePower } from '@/robust/frontendDiagnostics';
import { getBootModeStartupEvidence } from '@/bridge/bootModes';
import { resetAllUserSettings } from '@/bridge/settingsRepository';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycleDiagnostics, requestSharedPowerLifecycleReconcile } from '@/bridge/powerLifecycleState';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, requestSharedPowerLifecycleReadyConfirmation, sharedPowerOperationKey, sharedPowerPublicationKey, sharedPowerWriteScope } from '@/bridge/powerLifecycleState';
import { ref, inject, nextTick, onMounted, onActivated, onDeactivated, onBeforeUnmount, computed, watch, defineAsyncComponent } from 'vue';
import Toggle from '@/components/Toggle.vue';
import { radialTestingEnabled } from '@/radial/testingState';
import { setRadialTestingPreference } from '@/radial/testing';
import SegButton from '@/components/SegButton.vue';
import { msiControllerShieldGet, msiControllerShieldSet, updateAccelGet, updateAccelToggle, sleepFactsSetEnabled, sleepFactsClearLog, sleepFactsExportLog, type MsiControllerShieldState, type UpdateAccelState, type SleepFactStatus } from '@/bridge/yeman';
import { shell, fs, dialog, domainLogs } from '@/bridge/api';
import { invoke, IpcTimeoutError, IpcPostError, IpcRemoteError } from '@/bridge/ipc';
import { rememberOrdinaryExportReply, takeOrdinaryExportReplyEvidence, type OrdinaryExportOperation } from '@/bridge/ordinaryExportReplyEvidence';
import { APP_VERSION } from '@/version';
import InlineIcon from '@/components/InlineIcon.vue';
import { getTheme, setTheme, type ThemeName } from '@/bridge/theme';
import {
  BACKGROUND_OPACITY_MAX,
  BACKGROUND_OPACITY_MIN,
  backgroundReadSelection,
  backgroundInstall,
  backgroundClear,
  getBackgroundOpacity,
  getBackgroundPosition,
  previewBackgroundPosition,
  setBackgroundPosition,
  notifyBackgroundChanged,
  previewBackgroundOpacity,
  saveBackgroundTuning,
  refreshBackgroundTuning,
  type BackgroundState,
} from '@/bridge/background';
import type { BackgroundPosition } from '@/bridge/backgroundPosition';
import { getDynamicBackgroundConfig } from '@/bridge/dynamicBackground';
import { getUiSetting, loadUiSettings, refreshUiDynamicBackgroundEnabled, setUiDynamicBackgroundEnabled, setUiScopedSwitch, refreshUiScopedSwitch, setUiWindowPlacement, refreshUiWindowPlacement } from '@/bridge/uiSettings';
import {
  getFanFeatureSettings,
  adoptUnifiedDiagnosticGate,
  initializeFanFeature,
  setFanDiagnosticLoggingEnabled,
} from '@/bridge/fanFeature';
import { clearFanDiagnosticLogs, exportFanDiagnosticLogs, fanDiagnosticLog, getRendererFanGateEvidence, getRendererFanGateReadEvidence, getRendererFanWritesEvidence } from '@/bridge/fanDiagnostics';
import {
  clearInputDiagnosticLogs,
  observeInputDiagnosticsUi,
  exportInputDiagnosticLogs,
  inputDiagnosticsLogFiles,
  inputDiagnosticsLoggingEnabled,
  setInputDiagnosticsLoggingEnabled,
} from '@/bridge/inputDiagnosticsUi';
import {
  ensureUpdateManager,
  backgroundChecking, transferCheck,
  checkFromUpdatePage,
  downloadAndInstall,
  updateInfo,
  updateSnapshot,
  updateCacheState, clearUpdateCache,
} from '@/bridge/updateManager';

const errMsg = ref('');
const fxSoundAutoRepair = ref(getUiSetting('fxSoundAutoRepair'));
const fxSoundRepairBusy = ref(false);
async function onFxSoundRepairChange(enabled: boolean, accepted: () => void): Promise<void> {
  await changeScopedUiSwitch('fxSoundAutoRepair', enabled, accepted);
}
const radialTestingBusy = ref(false);
async function onRadialTestingChange(enabled: boolean, accepted: () => void): Promise<void> {
  if (radialTestingBusy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = settingsFeedbackEpoch;
  const current = () => permit.current() && settingsActive.value && isUiVisible() && epoch === settingsFeedbackEpoch;
  radialTestingBusy.value = true;
  try {
    await setRadialTestingPreference(enabled, permit);
    if (current() && radialTestingEnabled.value === enabled) accepted();
  }
  catch (error) { if (current()) errMsg.value = (error as Error).message; }
  finally { radialTestingBusy.value = false; }
}
import SwitchControl from '@/components/SwitchControl.vue';
import { EDIT_LARGE_STEP, EDIT_REPEAT_BASE_MS, PERFORMANCE_EDIT_REPEAT_RATE } from '@/gamepad/sliderRepeat';
import { type ShadeKey, shadeDraft, wallpaperShade, modes, wallMode, profile, fixedMedia, customMedia, receiveFixed, updateProfile, gameImage, wallSeconds, pauseImage, previewOpen } from '@/bridge/wallpaperModes';
const wallChoices=['Steam 壁纸','动态视频','图片壁纸'];
const wallSpeeds=[30,15,10,0];
function editWall(change:Parameters<typeof updateProfile>[0], accepted?:()=>void) {
  if(bgBusy.value || !settingsActive.value || settingsSection.value!=='wallpaper' || !isUiVisible()) return;
  if(change.mode && change.mode!==wallMode.value) {
    cancelBackgroundTuning();
    if(bgPositionEditing)cancelPositionEdit();
  }
  if(!updateProfile(change)) { errMsg.value='壁纸设置未保存';return; }
  accepted?.();
}
function chooseWallpaper(event:MouseEvent, change:Parameters<typeof updateProfile>[0]) {
  const key=Object.keys(change)[0] as keyof typeof profile.value;
  return feedbackOnChange(event,'InnerTabs',change[key],()=>profile.value[key],()=>editWall(change));
}
function saveImagePause(value:boolean,accepted:()=>void) {
  editWall(wallMode.value==='steam'?{steamPause:value}:{imagePause:value},accepted);
}
const settingsSections=[{id:'appearance',title:'设置',description:'',icon:'layers'},{id:'wallpaper',title:'壁纸',description:'',icon:'monitor'},{id:'diagnostics',title:'日志',description:'',icon:'signal'},{id:'updates',title:'更新',description:'',icon:'tools'}];
function onPredownloadClick(event: MouseEvent) {
  if (updateCacheState.busy || !updatePredownloadState.available || updatePredownloadState.busy) return;
  return feedbackOnSwitch(event, !updatePredownloadState.enabled, () => updatePredownloadState.enabled, onUpdatePredownloadChange);
}
async function onUpdatePredownloadChange(enabled:boolean,accepted:()=>void){
  const epoch = settingsFeedbackEpoch;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const current = () => permit.current() && epoch === settingsFeedbackEpoch;
  try { if (await setUpdatePredownloadEnabled(enabled, permit) && current()) accepted(); }
  catch (error) { if (current()) errMsg.value = (error as Error).message; }
}

const wallTitle=computed(()=>wallMode.value==='steam'?'Steam 壁纸':
  wallMode.value==='image' && profile.value.follow && gameImage.value?'当前游戏壁纸':
  customMedia.value?.file || (wallMode.value==='video'?'Steam 壁纸':'图片壁纸'));

import { prefs } from '../locale/render';
const theme = ref<ThemeName>(getTheme());

const bgBusy = ref(false);
let backgroundSelector = '', backgroundReadRevision = 0;
let backgroundSelectionReadPending = false, backgroundNeedsReconcile = false, stopBackgroundPower: (() => void) | undefined;

const videoBatteryPauseBusy = ref(false);
const videoBatteryPause = ref(getUiSetting('videoBatteryPause'));
const windowPlacement = ref(getUiSetting('windowPlacement'));
const windowPlacementBusy = ref(false);
let windowPlacementNeedsReadback = false;
const floatingSummonEnabled = ref(getUiSetting('floatingSummonEnabled'));
const floatingSummonBusy = ref(false);
async function onFloatingSummonChange(enabled: boolean, accepted: () => void): Promise<void> {
  await changeScopedUiSwitch('floatingSummonEnabled', enabled, accepted);
}
const scopedUiSwitches = {
  videoBatteryPause: { busy: videoBatteryPauseBusy, value: videoBatteryPause, needsReadback: false, reading: false, section: 'wallpaper', label: '离电暂停视频' },
  floatingSummonEnabled: { busy: floatingSummonBusy, value: floatingSummonEnabled, needsReadback: false, reading: false, section: 'appearance', label: '悬浮呼出' },
  fxSoundAutoRepair: { busy: fxSoundRepairBusy, value: fxSoundAutoRepair, needsReadback: false, reading: false, section: 'diagnostics', label: 'FxSound 修复' },
};
async function changeScopedUiSwitch(key: keyof typeof scopedUiSwitches, enabled: boolean, accepted: () => void) {
  const target = scopedUiSwitches[key];
  if (target.busy.value || target.reading || !settingsActive.value || !isUiVisible() || settingsSection.value !== target.section) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = settingsFeedbackEpoch;
  const feedbackCurrent = () => permit.current() && epoch === settingsFeedbackEpoch && settingsActive.value && isUiVisible();
  target.busy.value = true;
  target.needsReadback = true;
  try {
    const saved = await setUiScopedSwitch(key, enabled, permit);
    if (!permit.current()) return;
    target.needsReadback = false;
    target.value.value = saved;
    if (!feedbackCurrent()) return;
    if (saved === enabled) accepted();
    else errMsg.value = target.label + '设置保存回读不一致';
  } catch (error) {
    if (feedbackCurrent()) errMsg.value = target.label + '设置保存失败：' + (error as Error).message;
  } finally {
    target.busy.value = false;
    // A stale receipt does not determine whether the durable write happened.
    if (target.needsReadback) reconcileScopedUiSwitches();
  }
}
function reconcileScopedUiSwitches() {
  if (!settingsActive.value || !isUiVisible()) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  for (const key of Object.keys(scopedUiSwitches) as (keyof typeof scopedUiSwitches)[]) {
    const target = scopedUiSwitches[key];
    if (!target.needsReadback || target.busy.value || target.reading || settingsSection.value !== target.section) continue;
    target.reading = true;
    target.busy.value = true;
    const epoch = settingsFeedbackEpoch;
    void refreshUiScopedSwitch(key, permit).then(saved => {
      if (!permit.current() || epoch !== settingsFeedbackEpoch || !settingsActive.value || !isUiVisible()) return;
      target.value.value = saved;
      target.needsReadback = false;
    }).catch(() => { /* The next visible Ready can read again; never replay the write. */ }).finally(() => {
      target.reading = false;
      target.busy.value = false;
      if (!permit.current() || epoch !== settingsFeedbackEpoch) reconcileScopedUiSwitches();
    });
  }
}
const bgOpacityMax = Math.round(BACKGROUND_OPACITY_MAX * 100);
const bgOpacityMin = Math.round(BACKGROUND_OPACITY_MIN * 100);
const bgPositionSaved = ref(getBackgroundPosition());
const bgPosition = ref(bgPositionSaved.value), bgPositionSaving = ref(false);
let bgPositionRevision = 0, bgPositionEditing = false;
function capturePositionPower() {
  const power = getSharedPowerLifecycle();
  const powerScope = sharedPowerWriteScope(power), key = sharedPowerOperationKey(power);
  const powerPublicationRevision = power?.publicationRevision;
  if (!powerScope || !key || power?.known !== true || power.scopeReadbackPending ||
      typeof powerPublicationRevision !== 'number' || !Number.isSafeInteger(powerPublicationRevision) || powerPublicationRevision < 0) return null;
  return { wire: { powerScope, powerPublicationRevision }, current: () => {
    const live = getSharedPowerLifecycle();
    return live?.known === true && !live.scopeReadbackPending && live.publicationRevision === powerPublicationRevision &&
      sharedPowerOperationKey(live) === key;
  } };
}
let bgPositionPower: ReturnType<typeof capturePositionPower> = null;
function previewPosition(value: BackgroundPosition) {
  if (!bgPositionEditing) bgPositionPower = capturePositionPower();
  ++bgPositionRevision; bgPositionEditing = true;
  bgPosition.value = previewBackgroundPosition(value);
}
function cancelPositionEdit() {
  ++bgPositionRevision;
  bgPositionEditing = false;
  bgPositionPower = null;
  bgPosition.value = previewBackgroundPosition(bgPositionSaved.value);
}
async function savePosition(value: BackgroundPosition, accepted?: () => void) {
  if (bgPositionSaving.value) return;
  const revision = bgPositionRevision, epoch = settingsFeedbackEpoch;
  const permit = bgPositionEditing ? bgPositionPower : capturePositionPower();
  const current = () => revision === bgPositionRevision && epoch === settingsFeedbackEpoch && settingsActive.value &&
    settingsSection.value === 'wallpaper' && isUiVisible() && !!permit?.current();
  if (!permit || !current()) { cancelPositionEdit(); return; }
  bgPositionSaving.value = true;
  try {
    const saved = await setBackgroundPosition(bgPositionSaved.value, value, current, permit.wire);
    if (revision !== bgPositionRevision) return;
    bgPosition.value = previewBackgroundPosition(saved?.position ?? getBackgroundPosition());
    if (!saved || !current()) return;
    if (saved.changed) accepted?.();
    else errMsg.value = '壁纸位置未保存：配置已变化，请重试。';
  } catch (error) {
    if (revision !== bgPositionRevision) return;
    bgPosition.value = previewBackgroundPosition(getBackgroundPosition());
    if (current()) errMsg.value = `壁纸位置保存失败：${(error as Error).message}`;
  } finally {
    bgPositionSaving.value = false;
    if (revision === bgPositionRevision) { bgPositionEditing = false; bgPositionPower = null; }
  }
}
const dynamicEnabled = ref(getDynamicBackgroundConfig().enabled);
// The fallback motion also previews visibility without a video asset.
const backgroundControlEnabled = true;
const dynamicStatus = ref('等待识别当前游戏');
const readDynamicStatus = inject<() => string>('dynamicBackgroundSnapshot');
const onDynamicProgress = (event: Event) => {
  // A completed transition without media invalidates the previous player's text.
  dynamicStatus.value = (event as CustomEvent<string>).detail || readDynamicStatus?.() || '正在处理动态背景';
};

function createBackgroundTuning(channel: 'opacity', read: () => number, publish: (value: number) => void, label: string) {
  const value = ref(read()), busy = ref(false);
  let draft: { input: HTMLInputElement; baseline: number; permit: NonNullable<ReturnType<typeof capturePositionPower>> } | undefined;
  const visible = () => settingsActive.value && settingsSection.value === 'wallpaper' && isUiVisible();
  const present = (next: number) => {
    if (value.value === next) return;
    value.value = next;
    publish(next);
  };
  function cancel() {
    const input = draft?.input;
    if (!input) return;
    draft = undefined;
    const panel = input.closest('.slider');
    if (panel) window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { detail: { panel, input } }));
    present(read());
  }
  function begin(event: Event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || busy.value || !visible() || draft) return;
    const permit = capturePositionPower();
    if (permit) draft = { input, baseline: read(), permit };
  }
  function preview(next: number) {
    if (draft && (!visible() || !draft.permit.current())) cancel();
    if (draft) present(next);
  }
  function observePower() { if (draft && !draft.permit.current()) cancel(); }
  function sync() {
    if (busy.value) return;
    const saved = read();
    if (!draft) present(saved);
    else if (draft.baseline !== saved) cancel();
  }
  async function commit(next: number) {
    if (!draft) return;
    const { baseline, permit } = draft, epoch = settingsFeedbackEpoch;
    const current = () => permit.current() && epoch === settingsFeedbackEpoch && visible();
    if (!current() || read() !== baseline) { cancel(); return; }
    draft = undefined;
    if (next === baseline) { present(baseline); return; }
    busy.value = true;
    errMsg.value = '';
    try {
      const saved = await saveBackgroundTuning(channel, baseline, next, current, permit.wire);
      if (!saved || !current()) { backgroundTuningNeedsRead = true; return; }
      present(saved.value);
      if (!saved.changed) errMsg.value = `${label}已被其他操作更改，请核对后重试。`;
    } catch (error) {
      backgroundTuningNeedsRead = true;
      if (current()) errMsg.value = `${label}保存未确认：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      busy.value = false;
      sync();
      reconcileBackgroundTuning();
    }
  }
  return { value, busy, begin, preview, commit, cancel, sync, observePower };
}

const opacityTuning = createBackgroundTuning(
  'opacity', () => Math.round(getBackgroundOpacity() * 100), value => previewBackgroundOpacity(value / 100), '背景可见度');
const { value: bgOpacity, busy: opacitySaving } = opacityTuning;
const wallpaperRepeat = {
  accelerate:true, repeatIntervalMs:EDIT_REPEAT_BASE_MS,
  repeatRatePercent:PERFORMANCE_EDIT_REPEAT_RATE, repeatLargeStep:EDIT_LARGE_STEP,
} as const;
const shadeControls = [
  {key:'veil',label:'底板遮蔽'}, {key:'railShade',label:'侧栏遮蔽'}, {key:'cardShade',label:'气泡遮蔽'},
] as const;
function previewShade(key:ShadeKey,value:number) {
  if (previewOpen.value && !bgBusy.value && isUiVisible())
    shadeDraft.value={key,value};
}
function commitShade(key:ShadeKey,value:number) {
  if (shadeDraft.value?.key!==key) return;
  shadeDraft.value=null;
  if (value!==profile.value[key]) editWall({[key]:value});
}
function cancelShade() { shadeDraft.value=null; }
watch(theme,cancelShade);
onBeforeUnmount(cancelShade);
function cancelBackgroundTuning() { opacityTuning.cancel(); cancelShade(); }
let backgroundTuningNeedsRead = false, backgroundTuningReading = false;
function reconcileBackgroundTuning() {
  opacityTuning.observePower();
  if (!backgroundTuningNeedsRead || backgroundTuningReading || !settingsActive.value || opacitySaving.value) return;
  const permit = capturePositionPower();
  if (!permit) return;
  backgroundTuningReading = true;
  const current = () => settingsActive.value && permit.current();
  void refreshBackgroundTuning(current).then(ok => {
    if (ok && current()) backgroundTuningNeedsRead = false;
  }).catch(() => {}).finally(() => {
    backgroundTuningReading = false;
    if (!current() && settingsActive.value && capturePositionPower()) reconcileBackgroundTuning();
  });
}

function applyBackgroundSelection(state: BackgroundState) {
  backgroundSelector = typeof state.selector === 'string' ? state.selector : '';
  receiveFixed(state,getDynamicBackgroundConfig().enabled);


}

async function loadBackgroundState() {
  if (!settingsActive.value) return;
  const reconcile = backgroundNeedsReconcile;
  const permit = capturePositionPower();
  if (!permit) { backgroundSelectionReadPending = true; return; }
  backgroundSelectionReadPending = false;
  const read = ++backgroundReadRevision;
  let denied = false;
  const state = await backgroundReadSelection(permit.wire).catch(error => {
    denied = error instanceof Error && error.message === 'BACKGROUND_POWER_SUPERSEDED';
    return null;
  });
  if (read !== backgroundReadRevision || !settingsActive.value) return;
  if (denied || !permit.current()) {
    backgroundSelectionReadPending = true;
    // The wake projection may already have been delivered while this read was in flight.
    // Retry only with a different confirmed permit; otherwise wait for Ready readback.
    if (!permit.current() && capturePositionPower() && !bgBusy.value) void loadBackgroundState();
    return;
  }
  if (state && typeof state.enabled === 'boolean') {
    applyBackgroundSelection(state);
    if (reconcile) { backgroundNeedsReconcile = false; notifyBackgroundChanged(state); }
  }
  else backgroundSelector = '';
}

async function changeBackground(event: MouseEvent, clearing = false) {
  if (bgBusy.value || wallMode.value==='steam' || (clearing && !customMedia.value)) return;
  const kind=wallMode.value;
  const target = event.currentTarget as HTMLElement;
  const epoch = settingsFeedbackEpoch;
  const permit = capturePositionPower();
  if (!permit) return;
  const current = () => permit.current() && settingsActive.value && settingsSection.value === 'wallpaper' && epoch === settingsFeedbackEpoch;
  const ownsPresentation = () => {
    const modal = topGamepadModal(document);
    return current() && isUiVisible() && target.isConnected && target.getClientRects().length > 0 &&
      getComputedStyle(target).visibility === 'visible' && (!modal || modal.contains(target));
  };
  if (!ownsPresentation()) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const expected = backgroundSelector;
  ++backgroundReadRevision;
  bgBusy.value = true;
  errMsg.value = '';
  let submitted = false;
  try {
    if (!expected) {
      await loadBackgroundState();
      if (current() && !backgroundSelector) errMsg.value = '当前壁纸状态未确认，请重试。';
      return;
    }
    let state: BackgroundState;
    if (clearing) {
      if (!current()) return;
      submitted = true;
      state = await backgroundClear(expected, permit.wire, kind);
    } else {
      const picked = await dialog.openFile([
        { name: kind==='video'?'动态视频':'图片壁纸', extensions: kind==='video'?['mp4']:['jpg','jpeg','png'] },
      ], undefined, permit.wire);
      if (!picked || !ownsPresentation() || wallMode.value!==kind) return;
      if (!(kind==='video'?/\.mp4$/i:/\.(png|jpe?g)$/i).test(picked)) throw new Error('文件类型不匹配');
      submitted = true;
      state = await backgroundInstall(picked, expected, permit.wire);
    }
    if (!current()) return;
    if (typeof state?.selector !== 'string' || !state.selector || state.selector === expected ||
        (clearing ? state.enabled !== false || state.url !== '' : state.enabled !== true || !state.file || !state.url ||
          state.kind !== kind)) throw new Error('BACKGROUND_RECEIPT_UNKNOWN');
    const fallback = clearing && document.activeElement === target ? target.parentElement?.querySelector('button') : null;
    ++backgroundReadRevision;
    backgroundSelectionReadPending = false;
    backgroundNeedsReconcile = false;
    applyBackgroundSelection(state);
    notifyBackgroundChanged(state);
    if (origin && ownsPresentation()) sendKeyFeedback('DefaultOk', target, origin);
    if (fallback) void nextTick(() => {
      if (ownsPresentation() && (document.activeElement === target || document.activeElement === document.body)) {
        focusGamepadElement(fallback);
      }
    });
  } catch (e) {
    const message = (e as Error).message;
    if (message === 'BACKGROUND_POWER_SUPERSEDED') { backgroundNeedsReconcile = true; return; }
    if (!current()) return;
    await loadBackgroundState();
    if (!current()) return;
    errMsg.value = message === 'BACKGROUND_SELECTION_CONFLICT' ? '壁纸已被其他操作更改，请核对后重试。'
      : message === 'BACKGROUND_SETTINGS_BUSY_CONFIRM' || message === 'BACKGROUND_RECEIPT_UNKNOWN' ? '壁纸更新未确认，请核对当前壁纸。'
      : /^BACKGROUND_SETTINGS_BUSY_(RESERVE|COMMIT)$/.test(message) ? '设置正在忙，原壁纸未更改，请稍后重试。'
      : (clearing ? '清除背景失败：' : '壁纸设置失败：') + message;
  } finally {
    bgBusy.value = false;
    if (submitted && !current()) backgroundNeedsReconcile = true;
    if ((backgroundNeedsReconcile || backgroundSelectionReadPending) && settingsActive.value) void loadBackgroundState();
  }
}

const dynamicToggleBusy = ref(false);
let dynamicNeedsReconcile = false, dynamicReconcileBusy = false;

async function reconcileDynamicSetting(): Promise<void> {
  if (!dynamicNeedsReconcile || dynamicToggleBusy.value || dynamicReconcileBusy) return;
  const permit = capturePositionPower();
  if (!permit) return;
  dynamicReconcileBusy = true;
  try {
    const result = await refreshUiDynamicBackgroundEnabled(permit.current, permit.wire);
    if (!result || !permit.current()) return;
    dynamicNeedsReconcile = false;
    dynamicEnabled.value = result.enabled;
    dynamicStatus.value = result.enabled ? '' : '已关闭';
    window.dispatchEvent(new CustomEvent('dynamic-background:settings-changed', { detail: { reconciled: true } }));
  } catch { /* The next Ready or page activation can recheck the persisted setting. */ }
  finally {
    dynamicReconcileBusy = false;
    if (!permit.current() && capturePositionPower()) void reconcileDynamicSetting();
  }
}

async function onDynamicToggle(value: boolean, accepted: () => void): Promise<void> {
  if (dynamicToggleBusy.value || dynamicReconcileBusy) return;
  const permit = capturePositionPower();
  if (!permit) return;
  const epoch = settingsFeedbackEpoch;
  dynamicToggleBusy.value = true;
  errMsg.value = '';
  try {
    await setUiDynamicBackgroundEnabled(value, permit.current, permit.wire);
    if (!permit.current()) { dynamicNeedsReconcile = true; return; }
    dynamicNeedsReconcile = false;
    dynamicEnabled.value = getDynamicBackgroundConfig().enabled;
    dynamicStatus.value = value ? '正在识别当前游戏' : '已关闭';
    window.dispatchEvent(new CustomEvent('dynamic-background:settings-changed', { detail: { current: permit.current } }));
    if (permit.current() && epoch === settingsFeedbackEpoch) accepted();
  } catch (error) {
    dynamicNeedsReconcile = true;
    if (permit.current() && epoch === settingsFeedbackEpoch) {
      dynamicStatus.value = '设置保存未确认';
      errMsg.value = `动态壁纸开关保存未确认：${error instanceof Error ? error.message : String(error)}`;
    }
  } finally {
    dynamicToggleBusy.value = false;
    void reconcileDynamicSetting();
  }
}

async function onVideoBatteryPauseChange(value: boolean, accepted: () => void): Promise<void> {
  await changeScopedUiSwitch('videoBatteryPause', value, accepted);
}

const themeSaving = ref(false);
async function onThemeChange(value: string | number, event: MouseEvent): Promise<void> {
  if (!settingsActive.value || themeSaving.value || value === theme.value ||
      (value !== 'blue-black' && value !== 'red-black' && value !== 'cyberpunk')) return;
  const epoch = settingsFeedbackEpoch;
  themeSaving.value = true;
  errMsg.value = '';
  try {
    await feedbackOnChange(event, 'DefaultOk', value,
      () => epoch === settingsFeedbackEpoch ? theme.value : null,
      async () => {
        await setTheme(value);
        theme.value = getTheme();
      });
  } catch (error) {
    theme.value = getTheme();
    errMsg.value = '主题设置保存失败：' + (error as Error).message;
  } finally { themeSaving.value = false; }
}
function canEditWindowPlacement(): boolean {
  return settingsActive.value && isUiVisible() && settingsSection.value === 'appearance';
}

function reconcileWindowPlacementPreference(): void {
  if (!windowPlacementNeedsReadback || windowPlacementBusy.value || !canEditWindowPlacement()) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = settingsFeedbackEpoch;
  windowPlacementBusy.value = true;
  void refreshUiWindowPlacement(permit).then(saved => {
    if (!permit.current() || epoch !== settingsFeedbackEpoch || !canEditWindowPlacement()) return;
    windowPlacement.value = saved;
    windowPlacementNeedsReadback = false;
  }).catch(() => { /* Retry a read on the next visible Ready, never a write. */ }).finally(() => {
    windowPlacementBusy.value = false;
    if (!permit.current() || epoch !== settingsFeedbackEpoch) reconcileWindowPlacementPreference();
  });
}

async function onWindowPlacementChange(event: MouseEvent, value: 'left' | 'right'): Promise<void> {
  if (windowPlacementBusy.value || !canEditWindowPlacement() || windowPlacement.value === value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const epoch = settingsFeedbackEpoch;
  const feedbackCurrent = () => permit.current() && epoch === settingsFeedbackEpoch && canEditWindowPlacement();
  let confirmed: 'left' | 'right' | null = null;
  windowPlacementBusy.value = true;
  errMsg.value = '';
  try {
    await feedbackOnChange(event, 'DefaultOk', value,
      () => feedbackCurrent() ? confirmed : null,
      async () => {
        windowPlacementNeedsReadback = true;
        const saved = await setUiWindowPlacement(value, permit);
        if (!permit.current()) return;
        windowPlacementNeedsReadback = false;
        windowPlacement.value = saved;
        confirmed = saved;
        if (saved !== value && feedbackCurrent()) errMsg.value = '窗口位置保存回读不一致';
      });
  } catch (error) {
    if (feedbackCurrent()) errMsg.value = '窗口位置保存失败：' + (error instanceof Error ? error.message : String(error));
  } finally {
    windowPlacementBusy.value = false;
    reconcileWindowPlacementPreference();
  }
}

// ── 微星可选前端屏蔽：仅从成功的 IPC 快照展示执行结果，不轮询 ──
const msiControllerShield = ref<MsiControllerShieldState>({ ok: false, supported: false, enabled: false });
const msiShieldBusy = ref(false);
const msiShieldStatus = ref('');
const msiShieldSnapshotCurrent = ref(false);
let msiShieldViewPower: ReturnType<typeof capturePositionPower> = null;
let msiShieldFlightCurrent: (() => boolean) | null = null;
let msiShieldRefreshAfterFlight = false;
let msiShieldUnsupported = false;
let stopMsiShieldPower: (() => void) | undefined;
function retireMsiShieldPresentation() {
  msiShieldViewPower = null;
  msiShieldSnapshotCurrent.value = false;
  msiShieldStatus.value = '';
}
function reconcileMsiShieldPower() {
  if (msiShieldViewPower?.current() || msiShieldFlightCurrent?.()) return;
  retireMsiShieldPresentation();
  if (!settingsActive.value || !isUiVisible() || msiShieldUnsupported || !capturePositionPower()) return;
  if (msiShieldBusy.value) msiShieldRefreshAfterFlight = true;
  else void refreshMsiControllerShield();
}
function finishMsiShieldFlight() {
  msiShieldFlightCurrent = null;
  msiShieldBusy.value = false;
  if (msiShieldRefreshAfterFlight) {
    msiShieldRefreshAfterFlight = false;
    reconcileMsiShieldPower();
  }
}
const msiShieldExecutionStatus = computed(() => {
  const state = msiControllerShield.value;
  if (!msiShieldSnapshotCurrent.value || state.ok !== true) return '总体 待确认';
  // Exhaustion is terminal even if an older backend still reports pending=true.
  if (state.lastOutcome === 'retry-exhausted') return '总体 执行失败';
  const epochPending = state.requestedEpoch !== undefined && state.completedEpoch !== undefined && state.requestedEpoch !== state.completedEpoch;
  if (state.pending === true || epochPending || state.lastOutcome === 'pending' || state.lastOutcome === 'retrying') return '总体 执行中';
  if (state.lastOutcomeKnown !== false && state.lastOutcomeOk !== false && (state.lastOutcome === 'applied-or-restored' || state.applied === true)) {
    if (state.enabled) return state.applied === true ? '总体 OK（屏蔽已执行）' : '总体 待确认';
    if (state.applied === true) return '总体 待确认';
    if (state.shortcutOwnerActive === true || state.isolationOwnerActive === true) return '总体 仍在屏蔽';
    if (state.shortcutOwnerActive === undefined || state.isolationOwnerActive === undefined) return '总体 待确认';
    return '总体 OK（屏蔽已关闭）';
  }
  return '总体 待确认';
});
const msiShieldShortcutStatus = computed(() => {
  if (!msiShieldSnapshotCurrent.value) return '待确认';
  const active = msiControllerShield.value.shortcutOwnerActive;
  return active === true ? '开启' : active === false ? '关闭' : '待确认';
});
const msiShieldServiceStatus = computed(() => {
  const state = msiControllerShield.value;
  const observation = state.protectedServiceObservation;
  // The service read belongs to the last operation, never a live query by refresh.
  if (!msiShieldSnapshotCurrent.value || state.pending === true || !observation ||
      state.requestedEpoch === undefined || state.completedEpoch !== state.requestedEpoch ||
      observation.observedRequestedEpoch !== state.requestedEpoch || observation.stateRead !== true) return '待确认';
  if (observation.serviceState === 1) return '关闭（执行时）';
  if (observation.serviceState === 4) return '开启（执行时）';
  if (observation.serviceState === 7) return '暂停（执行时）';
  return [2, 3, 5, 6].includes(Number(observation.serviceState)) ? '切换中（执行时）' : '待确认';
});

async function refreshMsiControllerShield(): Promise<void> {
  // Shared guard serializes initial/activation reads, explicit refresh and set.
  if (msiShieldBusy.value || !settingsActive.value || !isUiVisible()) return;
  const permit = capturePositionPower();
  if (!permit) return;
  const epoch = settingsFeedbackEpoch;
  const current = () => permit.current() && settingsActive.value && isUiVisible() && epoch === settingsFeedbackEpoch;
  msiShieldFlightCurrent = current;
  msiShieldBusy.value = true;
  retireMsiShieldPresentation();
  try {
    const next = await msiControllerShieldGet(permit.wire.powerPublicationRevision);
    if (!current()) return;
    if (next.ok !== true) {
      // Admission can be known even when the execution snapshot is unavailable.
      // Keep that native capability visible without claiming an applied state.
      if (next.supported === true) msiControllerShield.value = { ...msiControllerShield.value, supported: true };
      msiShieldStatus.value = '读取失败，请重新进入设置';
      console.warn('[msi-controller-shield] read failed', next.reason);
      return;
    }
    msiControllerShield.value = next;
    msiShieldViewPower = permit;
    msiShieldUnsupported = !next.supported;
    msiShieldSnapshotCurrent.value = true;
  } catch (e) {
    if (current()) {
      msiShieldStatus.value = '读取失败，请重新进入设置';
      console.warn('[msi-controller-shield] read failed', e);
    }
  } finally {
    finishMsiShieldFlight();
  }
}

// ── 更新加速器：手动按钮 + 文件/运行状态 ──
const updateAccel = ref<UpdateAccelState>({
  exists: false,
  running: false,
  known: false,
});
const uaBusy = ref(false);
const uaReading = ref(false);
const settingsActive = ref(false);
const settingsSection = ref('');
let settingsFeedbackEpoch = 0;
function reconcileScopedUiPreferences() {
  reconcileScopedUiSwitches();
  reconcileWindowPlacementPreference();
}
watch([settingsActive, settingsSection], (_, __, onCleanup) => {
  ++settingsFeedbackEpoch;
  cancelBackgroundTuning();
  if(bgPositionEditing)cancelPositionEdit();
  previewOpen.value = settingsActive.value && settingsSection.value === 'wallpaper';
  onCleanup(()=>{previewOpen.value=false;});
  if (previewOpen.value) {
    window.addEventListener('dynamic-background:progress', onDynamicProgress);
    onCleanup(() => window.removeEventListener('dynamic-background:progress', onDynamicProgress));
    if (readDynamicStatus && getDynamicBackgroundConfig().enabled) dynamicStatus.value = readDynamicStatus();
  }
  if (settingsActive.value && settingsSection.value === 'appearance') reconcileMsiShieldPower();
  reconcileScopedUiPreferences();
}, { flush: 'sync' });

watch(settingsActive, (active, _, onCleanup) => {
  if (active) onCleanup(onSharedPowerLifecycle(reconcileScopedUiPreferences, {
    observePublicationRevision: true, observeNotificationSequence: true, observeSuspendSerial: true,
    onReadyRecheck: reconcileScopedUiPreferences,
  }));
}, { flush: 'sync' });

watch(settingsActive, (active, _, onCleanup) => {
  if (active) onCleanup(onUiVisibilityChange((state, source) => {
    if (source !== 'initial' && !state.visible) {
      ++settingsFeedbackEpoch;
      if (settingsSection.value === 'diagnostics') {
        retireDetailLogRead();
        invalidateDetailLogSnapshot();
      }
      closeMaintenance(false);
      cancelBackgroundTuning();
      retireMsiShieldPresentation();
    } else if (source !== 'initial' && state.visible) {
      reconcileMsiShieldPower();
      reconcileScopedUiPreferences();
      if (settingsSection.value === 'diagnostics') requestSharedPowerLifecycleReconcile('diagnostic-log-visible');
      void loadDetailLogging();
    }
  }));
}, { flush: 'sync' });

watch(settingsActive, (active, _, onCleanup) => {
  if (!active) return;
  let observing = true;
  const initialPower = getSharedPowerLifecycle();
  let operationScope = sharedPowerOperationKey(initialPower);
  let scope = sharedPowerPublicationKey(initialPower);
  let cancelConfirmation: (() => void) | undefined;
  type WakeRead = { scope: NonNullable<typeof scope>; phase: 'initial' | 'waiting' | 'retry' | 'exhausted' | 'done'; rechecked: boolean };
  let pending: WakeRead | undefined;
  const current = (read: WakeRead) => observing && settingsActive.value && pending === read &&
    read.scope === sharedPowerPublicationKey(getSharedPowerLifecycle());
  const readOnceMore = (read: WakeRead) => {
    if (!current(read) || read.phase !== 'exhausted') return;
    read.phase = 'done';
    void ensureUpdateManager();
  };
  const resume = (next: typeof scope) => {
    if (next === undefined) return;
    const read: WakeRead = { scope: next, phase: 'initial', rechecked: false };
    pending = read;
    // Let the manager's subscriber retire the previous read before taking its slot.
    queueMicrotask(async () => {
      if (!current(read)) return;
      const ok = await ensureUpdateManager();
      if (!current(read)) return;
      if (ok) { read.phase = 'done'; return; }
      read.phase = 'waiting';
      const retry = () => {
        // The read starting this retry also reaches onReadyRecheck synchronously.
        queueMicrotask(async () => {
          if (!current(read) || read.phase !== 'waiting') return;
          read.rechecked = false;
          read.phase = 'retry';
          const recovered = await ensureUpdateManager();
          if (!current(read)) return;
          read.phase = recovered ? 'done' : 'exhausted';
          if (read.rechecked) readOnceMore(read);
        });
      };
      if (read.rechecked) { retry(); return; }
      cancelConfirmation = requestSharedPowerLifecycleReadyConfirmation(confirmed => {
        cancelConfirmation = undefined;
        if (sharedPowerPublicationKey(confirmed) === next) retry();
      });
    });
  };
  const initialScope = scope;
  const stop = onSharedPowerLifecycle(state => {
    const nextOperationScope = sharedPowerOperationKey(state);
    if (nextOperationScope !== operationScope) {
      operationScope = nextOperationScope;
      cancelBackgroundTuning();
    }
    const next = sharedPowerPublicationKey(state);
    if (next === scope) return;
    scope = next;
    pending = undefined;
    cancelConfirmation?.();
    cancelConfirmation = undefined;
    resume(next);
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true, onReadyRecheck(confirmed) {
    const read = pending;
    if (!read || !current(read) || sharedPowerPublicationKey(confirmed) !== read.scope) return;
    if (read.phase === 'initial' || read.phase === 'retry') read.rechecked = true;
    else readOnceMore(read);
  } });
  resume(initialScope);
  onCleanup(() => { observing = false; cancelConfirmation?.(); stop(); });
});

// This native status read walks the process inventory. Only the Updates panel uses it.
watch(() => settingsActive.value && settingsSection.value === 'updates', (visible, _, onCleanup) => {
  if (!visible) return;
  let scope: ReturnType<typeof sharedPowerOperationKey>;
  let attempts = 0;
  let rechecked = false;
  let read: AbortController | undefined;
  const retire = () => {
    const previous = read;
    read = undefined;
    uaReading.value = false;
    previous?.abort();
  };
  const refresh = () => {
    const next = sharedPowerOperationKey(getSharedPowerLifecycle());
    if (next !== scope) {
      scope = next;
      attempts = 0;
      rechecked = false;
      retire();
      updateAccel.value = { ...updateAccel.value, known: false };
    }
    if (!next || read || uaBusy.value || (attempts !== 0 &&
        (attempts !== 1 || !rechecked || updateAccel.value.known !== false))) return;
    ++attempts;
    rechecked = false;
    const attempt = read = new AbortController();
    const publication = getSharedPowerLifecycle()?.publicationRevision;
    uaReading.value = true;
    void updateAccelGet(attempt.signal).then(status => {
      const live = getSharedPowerLifecycle();
      if (read === attempt && next === sharedPowerOperationKey(live)) {
        updateAccel.value = status;
        retire();
        // Metadata-only Ready updates do not fan out. Share the existing one-retry budget.
        if (status.known === false && attempts === 1) {
          rechecked ||= publication !== undefined && live?.publicationRevision !== undefined &&
            live.publicationRevision > publication;
          if (rechecked) refresh();
        }
      }
    });
  };
  const stopPower = onSharedPowerLifecycle(refresh, { observeSuspendSerial: true, observeNotificationSequence: true,
    onReadyRecheck(confirmed) {
      if (!scope || sharedPowerOperationKey(confirmed) !== scope ||
          sharedPowerOperationKey(getSharedPowerLifecycle()) !== scope || attempts !== 1) return;
      rechecked = true;
      refresh();
    },
  });
  const stopBusy = watch(uaBusy, refresh);
  onCleanup(() => { stopPower(); stopBusy(); retire(); });
  refresh();
});
const fanDiagnosticLoggingEnabled = ref(getFanFeatureSettings().diagnosticLoggingEnabled === true);
const fanLogBusy = ref(false);
const fanLogStatus = ref('');
const sleepFacts = ref<SleepFactStatus | null>(null);
const sleepLogBusy = ref(false);
const sleepLogStatus = ref('');
const inputLogBusy = ref(false);
const inputLogStatus = ref('');

// ── 诊断日志（2026-09-17 合并批：旧 5 开关 → 1 个详细开关 + 整包导出）──
// 默认档（常开、无 UI）：仅错误与关键事件；详细档：全量诊断明细。
const detailLoggingEnabled = ref(false);
// Retain the last known value internally, but never invert it after a lost
// write reply or a split read until a new read confirms both runtime gates.
const detailLogNeedsReadback = ref(false);
// An initial false or a previous publication is not a gate observation.
// Keep this separate from the stricter two-domain recovery after a write.
const detailLogSnapshotPending = ref(true);
const detailLogPendingRead = ref(0);
function detailLogUnconfirmed(): boolean {
  return detailLogSnapshotPending.value || detailLogNeedsReadback.value;
}
const detailLogRefreshing = ref(false);
const detailLogBusy = ref(false);
const detailMaintenanceBusy = ref(false);
// Export feedback belongs below the diagnostic card's buttons, not in a popup.
const detailLogStatus = ref('');
// Keep read-only refresh feedback separate from export and write outcomes.
const detailLogManualNotice = ref('');
// An unrelated page warning can arrive while a write is in flight. Keep
// the prior action's history on the card without claiming a current value.
const detailLogWriteHistory = ref('');
function detailLogCardStatus(): string {
  const notice = detailLogUnconfirmed() ? detailLogManualNotice.value : '';
  return [notice, detailLogWriteHistory.value, detailLogStatus.value].filter(Boolean).join(' ');
}
let detailLogReadRevision = 0;
// Pending, busy and retired reads don't replace the last adopted value.
// Keep its revision separate from the most recent read attempt.
let detailLogAdoptedReadRevision = 0;
const detailLogUnknown = '日志设置未能确认保存：当前状态未知，请点击“高频日志 · 待确认”刷新。';
const detailLogPermitLost = '日志设置失败：电源状态尚未确认，未更改高频日志。已请求同步，待确认时点击仅刷新状态。';
const detailLogDeniedRefreshed = '已刷新高频日志状态，之前的操作未执行。';
const detailLogDeniedPending = '之前的操作未执行。高频日志状态待确认，点击仅刷新状态。';
const detailLogStillUnknown = '仍无法确认高频日志状态，未再次写入。请稍后点击刷新，或直接导出日志。';
const detailLogRuntimeOnly = '日志设置未能确认保存：已读回本次运行的开关状态，重启后请检查。';
const detailLogRefreshed = '已读回本次运行的高频日志状态，重启后的状态以实际设置为准。';
// Only update warnings still owned by this operation.
let detailGateNotice: { initial?: string; pending: string; refreshed: string } | undefined;
function showAppliedGateNotice(initial: string, history: string): void {
  if (errMsg.value) {
    detailLogWriteHistory.value = history;
    return;
  }
  detailGateNotice = {
    initial,
    pending: '当前高频日志状态待确认，点击仅刷新状态。' + history,
    refreshed: '已刷新当前高频日志状态。' + history,
  };
  errMsg.value = initial;
}
function invalidateDetailLogSnapshot(): void {
  detailLogSnapshotPending.value = true;
  // Retire only our own readback notices, never another setting's warning.
  if (errMsg.value === detailLogRuntimeOnly) errMsg.value = detailLogUnknown;
  else if (errMsg.value === detailLogRefreshed) errMsg.value = detailLogStillUnknown;
  else if (errMsg.value === detailLogDeniedRefreshed) errMsg.value = detailLogDeniedPending;
  else if (detailGateNotice && (errMsg.value === detailGateNotice.initial ||
           errMsg.value === detailGateNotice.refreshed))
    errMsg.value = detailGateNotice.pending;
}
type DetailReadResult = 'retired-timeout' | 'retired-error' | 'manual-ready-retired' | 'manual-ready-pending' | 'manual-ready-deadline' | 'manual-ready-mismatch' |
  'not-observed' | 'pending' | 'no-permit' | 'blocked-rejected-proof' | 'retired' | 'invalid' |
  'conflict' | 'pair-incomplete' | 'gate-busy' | 'timeout' | 'error' | 'on' | 'off';
let lastDetailRead: { outcome: DetailReadResult; manualRefreshV1?: true } = { outcome: 'not-observed' };
// Retire only renderer ownership. The pending IPC still settles normally.
function retireDetailLogRead(): number {
  ++detailLogReadRevision;
  detailLogManualNotice.value = '';
  if (rendererGateRecheckV1?.readback === 'pending') rendererGateRecheckV1.readback = 'retired';
  detailLogPendingRead.value = 0;
  detailLogRefreshing.value = false;
  if (lastDetailRead.outcome === 'pending' || lastDetailRead.outcome === 'manual-ready-pending')
    lastDetailRead = { ...lastDetailRead,
      outcome: lastDetailRead.outcome === 'manual-ready-pending' ? 'manual-ready-retired' : 'retired' };
  return detailLogReadRevision;
}
// Track the source of the displayed value, not just the last read. A
// subsequent write can legitimately change the display without another read.
let detailLogDisplayOrigin: 'read-single' | 'read-pair' | 'write-confirmed' | 'write-opposite' | 'runtime-only' | 'unconfirmed' = 'unconfirmed';
let detailLogDisplayWrite: { direction: 'enable' | 'disable'; invocation: number; initialInvocation: number; appliedOrdinalV1?: number } | undefined;
// Last recheck trigger in this view, not a current display or Native write ID.
let rendererGateRecheckV1: { direction: 'enable' | 'disable'; reason: 'split' | 'read-opposes-reply';
  reply: 'confirmed' | 'opposite' | 'runtime-only';
  readback: DetailReadResult | 'skipped' } | undefined;
function detailGateReadEvidence() {
  return {
    lastRead: lastDetailRead.outcome,
    // The last read attempt can outlive a later write. This marks only its origin.
    ...(lastDetailRead.manualRefreshV1 ? { manualRefreshV1: true } : {}),
    display: detailLogUnconfirmed() ? 'unconfirmed' : detailLoggingEnabled.value ? 'on' : 'off',
    needsPair: detailLogNeedsReadback.value,
    rendererGateDisplayV1: detailLogUnconfirmed() ? 'unconfirmed' : detailLogDisplayOrigin,
    ...(!detailLogUnconfirmed() && detailLogDisplayWrite && detailLogDisplayWrite.invocation < Number.MAX_SAFE_INTEGER
      ? { rendererGateDisplayWriteV1: { direction: detailLogDisplayWrite.direction,
          invocation: detailLogDisplayWrite.invocation, initialInvocation: detailLogDisplayWrite.initialInvocation },
          ...(detailLogDisplayWrite.appliedOrdinalV1 !== undefined
            ? { rendererGateAppliedOrdinalV1: detailLogDisplayWrite.appliedOrdinalV1 } : {}) } : {}),
  };
}
// Keep only a rejected proof identity, never the requested switch direction.
let detailRejectedPublication: string | undefined;
function detailLoggingVisible(): boolean {
  return settingsActive.value && settingsSection.value === 'diagnostics' && isUiVisible();
}
async function loadDetailLogging(requireBoth = false, manual?: { revision: number },
                                 recheck?: typeof rendererGateRecheckV1): Promise<'on' | 'off' | 'skipped' | 'timeout' | 'unconfirmed'> {
  const permit = captureSharedPowerPublicationPermit();
  if (!detailLoggingVisible() || detailMaintenanceBusy.value) return 'skipped';
  const revision = retireDetailLogRead();
  // Claim the manual refresh before posting: a synchronous lifecycle
  // notification during invoke can already have started a successor read.
  if (manual) {
    manual.revision = revision;
    detailLogRefreshing.value = true;
  }
  invalidateDetailLogSnapshot();
  const origin = manual ? { manualRefreshV1: true as const } : {};
  if (!permit) {
    lastDetailRead = { ...origin, outcome: 'no-permit' };
    return 'skipped';
  }
  // A maintenance or page refresh is not a new power confirmation.
  if (detailRejectedPublication) {
    if (detailRejectedPublication === sharedPowerPublicationKey(getSharedPowerLifecycle())) {
      lastDetailRead = { ...origin, outcome: 'blocked-rejected-proof' };
      return 'unconfirmed';
    }
    detailRejectedPublication = undefined;
  }
  // A superseded completion can update only its own detached observation.
  const observation: typeof lastDetailRead = { ...origin, outcome: 'pending' };
  lastDetailRead = observation;
  if (recheck) recheck.readback = 'pending';
  detailLogPendingRead.value = revision;
  const epoch = settingsFeedbackEpoch;
  const ownsRead = () => revision === detailLogReadRevision && epoch === settingsFeedbackEpoch &&
    permit.current() && detailLoggingVisible() && !detailMaintenanceBusy.value;
  try {
    const reply = await invoke<{ virtual?: boolean; gyro?: boolean; ok?: boolean; reason?: unknown }>(
      'logs.domainGetEnabled', {}, { timeoutMs: 2000 });
    if (!ownsRead()) {
      observation.outcome = 'retired';
      return 'unconfirmed';
    }
    // A write-only receipt is not a gate snapshot, even with matching bits.
    // In particular it must not clear a two-domain readback or enable Fan.
    if (reply && typeof reply === 'object' &&
        ['enabled', 'path', 'gateRetirementV1', 'settingsLockTimeoutV1', 'appliedOrdinalV1', 'runtimeApplied', 'gateRefusalV1', 'gateAdmissionV1', 'hostFlagIssueV1'].some(key => key in reply)) {
      observation.outcome = 'invalid';
      return 'unconfirmed';
    }
    if (reply?.ok === false && reply.reason === 'gate-busy' &&
        Object.keys(reply).length === 2) {
      observation.outcome = 'gate-busy';
      return 'unconfirmed';
    }
    // A rejected read cannot establish a split, even if it includes
    // opposite bits. Do not create or clear a prior pair requirement here.
    if (!reply || (reply.ok !== undefined && reply.ok !== true) || reply.reason !== undefined ||
        typeof reply.virtual !== 'boolean') {
      observation.outcome = 'invalid';
      return 'unconfirmed';
    }
    if ((!requireBoth && !detailLogNeedsReadback.value && reply.gyro === undefined) || reply.gyro === reply.virtual) {
      detailLogDisplayWrite = undefined;
      detailLogDisplayOrigin = reply.gyro === undefined ? 'read-single' : 'read-pair';
      detailLogAdoptedReadRevision = revision;
      detailLoggingEnabled.value = reply.virtual;
      // The next click now toggles the gate. Never leave a refresh-only
      // instruction beside a confirmed switch, or claim a write succeeded.
      if (errMsg.value === detailLogPermitLost || errMsg.value === detailLogDeniedPending)
        errMsg.value = detailLogDeniedRefreshed;
      else if (detailGateNotice && errMsg.value === detailGateNotice.pending)
        errMsg.value = detailGateNotice.refreshed;
      else if (detailLogUnconfirmed() && errMsg.value === detailLogUnknown)
        errMsg.value = detailLogRuntimeOnly;
      else if (detailLogUnconfirmed() && errMsg.value === detailLogStillUnknown)
        errMsg.value = detailLogRefreshed;
      detailLogNeedsReadback.value = false;
      detailLogSnapshotPending.value = false;
      adoptUnifiedDiagnosticGate(reply.virtual);
      observation.outcome = reply.virtual ? 'on' : 'off';
      return observation.outcome;
    }
    if (detailLogNeedsReadback.value && reply.gyro === undefined) {
      observation.outcome = 'pair-incomplete';
      return 'unconfirmed';
    }
    observation.outcome = typeof reply.gyro === 'boolean' ? 'conflict' : 'invalid';
    // Once this live read has seen a split, a legacy single-bit response
    // cannot show that the two gates converged, even on a newer publication.
    if (observation.outcome === 'conflict') detailLogNeedsReadback.value = true;
    return 'unconfirmed';
  } catch (error) {
    // A late rejection must pass the same ownership check as a reply.
    // Keep the transport category, without attributing it to the current view.
    if (!ownsRead()) {
      observation.outcome = error instanceof IpcTimeoutError ? 'retired-timeout' : 'retired-error';
      return 'unconfirmed';
    }
    observation.outcome = error instanceof IpcTimeoutError ? 'timeout' : 'error';
    return observation.outcome === 'timeout' ? 'timeout' : 'unconfirmed';
  } finally {
    // Only this invocation can settle its recheck. Later passive/manual
    // reads own the display, never the historical result of this read.
    if (recheck && revision === detailLogReadRevision) recheck.readback = observation.outcome;
    if (detailLogPendingRead.value === revision) detailLogPendingRead.value = 0;
  }
}
watch([settingsActive, settingsSection], ([active, section], _, onCleanup) => {
  retireDetailLogRead();
  detailLogWriteHistory.value = '';
  invalidateDetailLogSnapshot();
  if (!active || section !== 'diagnostics') return;
  let observed: string | null | undefined = null;
  const refresh = () => {
    const permit = captureSharedPowerPublicationPermit();
    const publication = permit ? `${permit.operationKey}:${permit.wire.powerPublicationRevision}` : undefined;
    if (publication === observed) return;
    observed = publication;
    if (permit && detailLoggingVisible() && !detailMaintenanceBusy.value) {
      void loadDetailLogging();
    } else {
      retireDetailLogRead();
      invalidateDetailLogSnapshot();
      if (!permit && detailLoggingVisible() && !detailMaintenanceBusy.value)
        lastDetailRead = { outcome: 'no-permit' };
    }
  };
  onCleanup(onSharedPowerLifecycle(refresh, {
    observePublicationRevision: true, observeNotificationSequence: true, observeSuspendSerial: true,
  }));
  refresh();
  // A hidden WebView can miss a Ready publication. Refresh once on entry,
  // without turning the settings page into a power poller.
  requestSharedPowerLifecycleReconcile('diagnostic-log-entry');
}, { flush: 'sync' });
watch(detailMaintenanceBusy, busy => {
  retireDetailLogRead();
  invalidateDetailLogSnapshot();
  if (!busy) void loadDetailLogging();
}, { flush: 'sync' });
async function refreshUnconfirmedDetailLog(): Promise<void> {
  if (detailLogRefreshing.value || detailLogBusy.value || detailMaintenanceBusy.value || !detailLoggingVisible()) return;
  const epoch = settingsFeedbackEpoch;
  if (detailLogPendingRead.value && detailLogPendingRead.value === detailLogReadRevision) return;
  const priorError = errMsg.value;
  const manual = { revision: -1 };
  try {
    // A gate read may finish before power.lifecycle. Do not expose a writable
    // switch on the rejected proof while that read is pending or times out.
    if (detailRejectedPublication && detailRejectedPublication === sharedPowerPublicationKey(getSharedPowerLifecycle())) {
      manual.revision = retireDetailLogRead();
      detailLogRefreshing.value = true;
      // This wait precedes logs.domainGetEnabled. A later subscriber read
      // owns its own observation; never replace it on late completion.
      const wait: typeof lastDetailRead = { outcome: 'manual-ready-pending', manualRefreshV1: true };
      lastDetailRead = wait;
      const ready = await confirmDetailLogPublication();
      // A write retires the read revision before invoking Native. An export
      // shares the busy flag but only snapshots the read; it must not cancel it.
      if (manual.revision !== detailLogReadRevision || epoch !== settingsFeedbackEpoch ||
          !detailLoggingVisible() || detailMaintenanceBusy.value) {
        wait.outcome = 'manual-ready-retired';
        return;
      }
      if (!ready || ready === 'deadline' || !ready.current()) {
        wait.outcome = ready === 'deadline' ? 'manual-ready-deadline' : 'manual-ready-mismatch';
        detailLogManualNotice.value = ready === 'deadline'
          ? '等待电源就绪超时，本次刷新未更改开关。请稍后再刷新。'
          : '电源许可未确认，本次刷新未更改开关。请稍后再刷新。';
        return;
      }
      // A fresh authoritative Ready can also revalidate an unchanged stamp
      // after a transient Native failure. This manual action never writes.
      detailRejectedPublication = undefined;
    }
    const result = await loadDetailLogging(detailLogNeedsReadback.value, manual);
    if (manual.revision !== detailLogReadRevision) return;
    if (epoch !== settingsFeedbackEpoch || !detailLoggingVisible() || detailMaintenanceBusy.value) return;
    if (result === 'skipped') requestSharedPowerLifecycleReconcile(
      detailRejectedPublication ? 'diagnostic-log-retry-retired' : 'diagnostic-log-manual-read');
    if (manual.revision === detailLogReadRevision && detailLogUnconfirmed()) {
      const outcome = lastDetailRead.outcome;
      detailLogManualNotice.value = outcome === 'timeout' ? '读取高频日志开关超时，请稍后再刷新。'
        : outcome === 'retired-timeout' || outcome === 'retired-error' || outcome === 'retired'
          ? '本次高频日志读取已失效，请重新刷新状态。'
        : outcome === 'gate-busy' ? '高频日志开关正忙，请稍后再刷新。'
        : outcome === 'pair-incomplete' ? '缺少陀螺仪日志开关状态，请再次刷新或导出日志。'
        : outcome === 'conflict' ? '两项日志开关状态不一致，请刷新或导出日志。'
        : outcome === 'no-permit' ? '正在同步电源状态，请稍后再刷新。'
        : '未能读回高频日志开关状态，请刷新或导出日志。';
    }
    if (manual.revision === detailLogReadRevision && detailLogUnconfirmed() && errMsg.value === priorError) {
      if (!priorError || priorError === detailLogUnknown) errMsg.value = detailLogStillUnknown;
      else if (priorError === detailLogPermitLost) errMsg.value = detailLogDeniedPending;
    }
  } finally {
    if (manual.revision === detailLogReadRevision) {
      if (lastDetailRead.outcome === 'manual-ready-pending') lastDetailRead = { ...lastDetailRead, outcome: 'manual-ready-retired' };
      detailLogRefreshing.value = false;
    }
  }
}
function onDetailLoggingClick(event: MouseEvent): void {
  if (detailLogUnconfirmed()) {
    void refreshUnconfirmedDetailLog();
    return;
  }
  const epoch = settingsFeedbackEpoch;
  void feedbackOnSwitch(event, !detailLoggingEnabled.value, () => detailLoggingEnabled.value,
    (next, accepted) => toggleDetailLogging(next, () => { if (epoch === settingsFeedbackEpoch) accepted(); }));
}
async function toggleDetailLogging(next: boolean, accepted: () => void): Promise<void> {
  if (detailLogBusy.value || detailMaintenanceBusy.value) return;
  detailLogBusy.value = true;
  detailGateNotice = undefined;
  detailLogWriteHistory.value = '';
  errMsg.value = '';
  const epoch = settingsFeedbackEpoch;
  let writeReadRevision = retireDetailLogRead();
  try {
    let permit = captureSharedPowerPublicationPermit();
    if (!permit?.current()) {
      // A missed power notification can leave a previously confirmed
      // display visible. Invalidate it before synchronous reconcile fanout.
      detailLogSnapshotPending.value = true;
      errMsg.value = detailLogPermitLost;
      observeDetailGateStage(next, 'noPermit');
      requestSharedPowerLifecycleReconcile('diagnostic-log-no-permit');
      return;
    }
    type GateReply = { ok?: boolean; virtual?: boolean; gyro?: boolean; runtimeApplied?: boolean; appliedOrdinalV1?: number;
      reason?: string; hostFlagIssueV1?: unknown; gateRefusalV1?: unknown; gateAdmissionV1?: unknown;
      settingsLockTimeoutV1?: unknown; gateRetirementV1?: unknown };
    function saveWarning(reply: GateReply): string {
      return (reply.settingsLockTimeoutV1 === true ? '等待配置锁超时，' : '') +
        '未能确认保存，重启后请检查开关。';
    }
    function hostWarning(issue: unknown): string {
      const host = issue === 'fan' ? '风扇宿主' : issue === 'input' ? '输入宿主' :
        issue === 'both' ? '风扇宿主和输入宿主' : '';
      return host ? host + '的日志标记同步失败，' +
        (next ? '可能缺少该部分日志。' : '可能继续记录该部分日志。') : '';
    }
    // Keep the first invocation even when the retry itself times out.
    let initialInvocation = 0;
    const unknownReply = async (invocation: number, cause: Parameters<typeof observeDetailGateRecovery>[1] = 'invalid-reply'): Promise<null> => {
      // Reopening diagnostics may already have posted (or adopted) a
      // passive read before this write became uncertain. Retire that read,
      // but don't leave the newly visible switch waiting for another click.
      const reentered = epoch !== settingsFeedbackEpoch && writeReadRevision !== detailLogReadRevision;
      retireDetailLogRead();
      detailLogNeedsReadback.value = true;
      observeDetailGateStage(next, 'replyUnknown');
      const finish = observeDetailGateRecovery(next, cause, invocation, initialInvocation);
      // Retiring the local wait does not cancel Native. Never replay this write.
      // A fresh read can update only the runtime display, not confirm persistence.
      const readback = epoch === settingsFeedbackEpoch && detailLoggingVisible() && !detailMaintenanceBusy.value
        ? await loadDetailLogging(true) : 'skipped';
      finish(readback);
      // The successor owns its own read. Do not bind the new display to
      // the retired action, replay the setter, or report its success.
      if (reentered && detailLoggingVisible() && !detailMaintenanceBusy.value)
        void loadDetailLogging(true);
      // A successor may have resolved the two-domain requirement, then
      // started another read. Only the current display can claim a result.
      if (epoch === settingsFeedbackEpoch) {
        if (errMsg.value) detailLogWriteHistory.value = '上次高频日志操作未能确认保存，重启后请检查开关。';
        else errMsg.value = detailLogUnconfirmed() ? detailLogUnknown : detailLogRuntimeOnly;
      }
      return null;
    };
    const retirementCauses: Record<string, string> = {
      'missing-binding': '缺少许可绑定', 'snapshot-unavailable': '未取得电源快照',
      'scope-changed': '电源范围已变化', 'publication-changed': '许可版本已变化', revoked: '许可已撤销',
    };
    const causes: Record<string, string> = {
      'snapshot-unavailable': '未取得电源状态', generation: '电源代际已变化',
      'suspend-serial': '挂起序号已变化', notification: '电源通知已更新',
      publication: '许可版本已更新', registration: '未能登记电源状态监听',
      'recheck-unavailable': '复核时未取得电源状态', 'recheck-scope': '复核时电源范围变化',
      'recheck-publication': '复核时许可版本变化', 'final-check': '最终检查时许可已失效',
    };
    let invocation = 0;
    const write = async (grant: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) => {
      invocation = observeDetailGateStage(next, 'invoked');
      initialInvocation ||= invocation;
      let reply: GateReply;
      try {
        reply = await invoke<GateReply>('logs.domainSetEnabled', {
          domain: 'virtual', enabled: next, ...grant.wire,
        }, { timeoutMs: 8000 });
      } catch (error) {
        return unknownReply(invocation, error instanceof IpcTimeoutError ? 'timeout' :
          error instanceof IpcPostError ? 'post-failed' : error instanceof IpcRemoteError ? 'native-error' : 'invoke-error');
      }
      // Fan and Domain share a gate but not a reply contract. Never adopt
      // a cross-shaped receipt as a saved or runtime-only domain change.
      if (reply && typeof reply === 'object' && ('enabled' in reply || 'path' in reply))
        return unknownReply(invocation);
      if (reply?.settingsLockTimeoutV1 !== undefined &&
          (reply.settingsLockTimeoutV1 !== true || reply.ok !== false ||
           reply.reason !== 'settings-save-unconfirmed' || reply.runtimeApplied !== true))
        return unknownReply(invocation);
      const stage = reply?.gateRefusalV1;
      if (reply?.gateRetirementV1 !== undefined && (stage !== 'retired-before-write' ||
          typeof reply.gateRetirementV1 !== 'string' ||
          !Object.prototype.hasOwnProperty.call(retirementCauses, reply.gateRetirementV1)))
        return unknownReply(invocation);
      // An applied ordinal cannot be a pre-write refusal, even if a stale
      // publication would otherwise allow one retry.
      if (reply?.appliedOrdinalV1 !== undefined &&
          (!Number.isSafeInteger(reply.appliedOrdinalV1) || reply.appliedOrdinalV1 <= 0 ||
           reply.virtual !== next || reply.gyro !== next ||
           (reply.ok !== true && reply.reason !== 'settings-save-unconfirmed')))
        return unknownReply(invocation);
      if (reply?.gateAdmissionV1 !== undefined && (stage !== 'admission-rejected' ||
          typeof reply.gateAdmissionV1 !== 'string' || !Object.prototype.hasOwnProperty.call(causes, reply.gateAdmissionV1)))
        return unknownReply(invocation);
      if (stage !== undefined && (reply.ok !== false || reply.reason !== 'power-transition' ||
          (stage !== 'exiting' && stage !== 'missing-proof' && stage !== 'admission-rejected' && stage !== 'retired-before-write')))
        return unknownReply(invocation);
      // A flag issue is emitted only after the runtime change. Never treat
      // a contradictory refusal as authorization for a second write.
      if (reply?.hostFlagIssueV1 !== undefined &&
          (!hostWarning(reply.hostFlagIssueV1) || reply.virtual !== next || reply.gyro !== next))
        return unknownReply(invocation);
      if (reply?.ok === false) {
        // A negative reply can arrive after the runtime gate changed. Only a
        // complete runtime-only receipt or a plain refusal is unambiguous.
        const runtimeOnly = reply.reason === 'settings-save-unconfirmed';
        // Only exact pre-write receipts can authorize a retry. Even an
        // otherwise recognized refusal may carry an unfamiliar apply result.
        // Keep legacy ok/reason and the two validated admission fields.
        const plainRefusal = (reply.reason === 'power-transition' || reply.reason === 'unknown-domain' ||
          reply.reason === 'enabled-boolean-required') &&
          Object.keys(reply).every(key => key === 'ok' || key === 'reason' ||
            key === 'gateRefusalV1' || key === 'gateAdmissionV1' || key === 'gateRetirementV1');
        if (runtimeOnly
          ? reply.runtimeApplied !== true || reply.virtual !== next || reply.gyro !== next
          : !plainRefusal) return unknownReply(invocation);
        observeDetailGateStage(next, reply.reason === 'power-transition' ? 'powerRejected' : 'otherRejected', runtimeOnly);
      } else if (reply?.ok === true && typeof reply.virtual === 'boolean' &&
                 (reply.gyro === undefined || reply.gyro === reply.virtual) &&
                 reply.reason === undefined && (reply.runtimeApplied === undefined || reply.runtimeApplied === true)) {
        observeDetailGateStage(next, reply.virtual === next ? 'confirmed' : 'opposite');
      } else return unknownReply(invocation);
      return reply;
    };
    let confirmationFailure: 'confirmation-deadline' | 'confirmation-mismatch' | undefined;
    let confirmedRefusal: 'revision-not-newer' | 'rejected-again' | undefined;
    let r = await write(permit);
    if (!r) return;
    // Native returns this explicit refusal only BEFORE any setting is changed.
    // Never replay a timeout, an ambiguous reply or an action across a power edge.
    if (r.ok === false && r.reason === 'power-transition') {
      const record = observeDetailGatePower(next, invocation, r.gateRefusalV1, r.gateAdmissionV1, r.gateRetirementV1);
      const original = permit;
      if (r.gateRefusalV1 === 'exiting' || r.gateRefusalV1 === 'missing-proof') record(r.gateRefusalV1);
      else if (epoch !== settingsFeedbackEpoch) record('inactive');
      else if (captureSharedPowerPublicationPermit()?.operationKey !== original.operationKey) record('scope-unavailable');
      else if (!detailLoggingVisible() || detailMaintenanceBusy.value) record('inactive');
      else {
        const refreshed = await confirmDetailLogPublication();
        if (!refreshed || refreshed === 'deadline') {
          confirmationFailure = refreshed === 'deadline' ? 'confirmation-deadline' : 'confirmation-mismatch';
          record(confirmationFailure);
        }
        else if (refreshed.operationKey !== original.operationKey) record('scope-changed');
        else if (!(refreshed.wire.powerPublicationRevision > original.wire.powerPublicationRevision)) {
          confirmedRefusal = 'revision-not-newer';
          record(confirmedRefusal);
        }
        else if (epoch !== settingsFeedbackEpoch || !detailLoggingVisible() || detailMaintenanceBusy.value) record('inactive');
        else if (!refreshed.current()) record('revoked');
        else {
          permit = refreshed;
          writeReadRevision = retireDetailLogRead();
          observeDetailGateStage(next, 'retried');
          record('retried');
          r = await write(permit);
          if (!r) return;
          if (r.ok === false && r.reason === 'power-transition') {
            confirmedRefusal = 'rejected-again';
            record(confirmedRefusal, invocation, r.gateRefusalV1, r.gateAdmissionV1, r.gateRetirementV1);
          }
        }
      }
    }
    if (r?.reason === 'power-transition') {
      // Feedback belongs to the original view, but a rejected proof can
      // remain cached across settings re-entry and passive gate reads.
      // Legacy refusals provide no stage. Quarantine the same stamp only
      // after Ready returned it unchanged or the permitted retry was refused.
      // A failed confirmation alone cannot invalidate a successor read.
      const staleProof = (confirmedRefusal !== undefined && r.gateRefusalV1 === undefined) ||
        r.gateRefusalV1 === 'retired-before-write' ||
        (typeof r.gateAdmissionV1 === 'string' && ['generation', 'suspend-serial', 'notification',
          'publication', 'recheck-scope', 'recheck-publication', 'final-check'].includes(r.gateAdmissionV1));
      if (staleProof && permit.current()) {
        // A gate read confirms runtime bits, not power admission. Retire even
        // a later read on this same stamp, never one on a newer publication.
        detailRejectedPublication = sharedPowerPublicationKey(getSharedPowerLifecycle());
        retireDetailLogRead();
        detailLogSnapshotPending.value = true;
      }
      if (epoch !== settingsFeedbackEpoch) return;
      if (writeReadRevision === detailLogReadRevision && (confirmationFailure || !permit.current()))
        detailLogSnapshotPending.value = true;
      const retired = r.gateRefusalV1 === 'retired-before-write';
      const code = retired ? r.gateRetirementV1 : r.gateAdmissionV1;
      const labels = retired ? retirementCauses : causes;
      const detail = typeof code === 'string' && Object.prototype.hasOwnProperty.call(labels, code) ? '（' + labels[code] + '）' : '';
      // Legacy replies identify a power refusal but not the point of rejection.
      const cause = r.gateRefusalV1 === 'exiting' ? '程序正在退出'
        : r.gateRefusalV1 === 'missing-proof' ? '请求缺少电源状态凭据'
        : retired ? '写入前电源许可已失效' + detail
        : r.gateRefusalV1 === 'admission-rejected' ? '电源许可校验未通过' + detail
        : '高频日志操作因电源状态被拒绝（回执未说明阶段）';
      if (confirmationFailure) {
        // A later read refreshes the switch, not the earlier Ready decision.
        const reason = confirmationFailure === 'confirmation-deadline'
          ? '未在等待时间内确认电源就绪' : '电源许可与当前状态不一致';
        const history = '上次操作：' + (r.gateRefusalV1 ? cause + '；' : '') + reason + '，未重试，未更改高频日志开关。';
        if (errMsg.value) detailLogWriteHistory.value = history;
        else {
          detailGateNotice = {
            pending: history + '点击“高频日志 · 待确认”仅刷新状态。',
            refreshed: '已刷新高频日志状态。' + history,
          };
          errMsg.value = detailLogUnconfirmed() ? detailGateNotice.pending : detailGateNotice.refreshed;
        }
        return;
      }
      const refusal = cause + (confirmedRefusal === 'rejected-again' ? '，重试后仍被拒绝' : '，未重试') + '。本次操作未更改开关。';
      if (errMsg.value) {
        detailLogWriteHistory.value = '上次操作：' + refusal;
        return;
      }
      if (r.gateRefusalV1 === 'exiting') throw new Error(refusal);
      if (r.gateRefusalV1 === 'missing-proof') throw new Error(refusal + '请重新打开设置后重试。');
      if (!detailLogUnconfirmed()) throw new Error(refusal + '请稍后重试。');
      detailGateNotice = {
        pending: '日志设置失败：' + refusal + '当前状态待确认，点击仅刷新状态。',
        refreshed: '已刷新高频日志开关状态。上次操作：' + refusal,
      };
      errMsg.value = detailGateNotice.pending;
      return;
    }
    // A passive read can see a split or a unified state opposite to the
    // delayed write receipt. Neither IPC completion establishes Native order.
    // Only compare a confirmed read made since this particular write attempt.
    const conflictingRead = detailLogAdoptedReadRevision > writeReadRevision &&
      detailLoggingEnabled.value !== r.virtual;
    if ((detailLogNeedsReadback.value || conflictingRead) && (r.ok === true || r.runtimeApplied === true) &&
        epoch === settingsFeedbackEpoch && permit.current() && detailLoggingVisible() && !detailMaintenanceBusy.value) {
      rendererGateRecheckV1 = { direction: next ? 'enable' : 'disable',
        reason: conflictingRead ? 'read-opposes-reply' : 'split',
        reply: r.ok !== true ? 'runtime-only' : r.virtual === next ? 'confirmed' : 'opposite', readback: 'skipped' };
      detailLogNeedsReadback.value = true;
      const save = r.ok === true ? '' : saveWarning(r);
      const conflict = conflictingRead ? '高频日志读取结果与写入回执不一致' : '操作期间两项日志开关状态不一致';
      const history = '上次操作：' + conflict + '。' + save + hostWarning(r.hostFlagIssueV1);
      if (errMsg.value) detailLogWriteHistory.value = history;
      else {
        detailGateNotice = {
          pending: '高频日志状态待确认，点击仅刷新状态。' + history,
          refreshed: '已刷新当前高频日志状态。' + history,
        };
        errMsg.value = detailGateNotice.pending;
      }
      void loadDetailLogging(true, undefined, rendererGateRecheckV1);
      return;
    }
    if (r?.ok === false && r.reason === 'settings-save-unconfirmed' &&
        r.runtimeApplied === true && r.virtual === next && r.gyro === next) {
      // The runtime gate already changed. Never replay this request as a power refusal.
      if (epoch !== settingsFeedbackEpoch || !permit.current() || !detailLoggingVisible() || detailMaintenanceBusy.value) {
        retireDetailLogRead();
        detailLogNeedsReadback.value = true;
        void loadDetailLogging(true);
        return;
      }
      retireDetailLogRead();
      detailLogSnapshotPending.value = false;
      detailLogDisplayWrite = { direction: next ? 'enable' : 'disable', invocation, initialInvocation, appliedOrdinalV1: r.appliedOrdinalV1 };
      detailLogDisplayOrigin = 'runtime-only';
      detailLoggingEnabled.value = next;
      adoptUnifiedDiagnosticGate(next);
      const warning = hostWarning(r.hostFlagIssueV1);
      const save = saveWarning(r);
      showAppliedGateNotice((next ? '本次运行已开启' : '本次运行已关闭') + '高频日志，但' + save + warning,
        '上次操作' + save + (warning ? '上次操作：' + warning : ''));
      return;
    }
    if (r?.ok !== true || typeof r.virtual !== 'boolean')
      throw new Error(r?.reason === 'unknown-domain' || r?.reason === 'enabled-boolean-required'
        ? '高频日志请求参数无效，未更改开关。' : '日志设置未能确认保存');
    if (epoch !== settingsFeedbackEpoch || !permit.current() || !detailLoggingVisible() || detailMaintenanceBusy.value) {
      // A valid reply from an older view or publication cannot authorize
      // inversion of the old switch if the successor read is skipped or lost.
      retireDetailLogRead();
      detailLogNeedsReadback.value = true;
      void loadDetailLogging(true);
      return;
    }
    retireDetailLogRead();
    detailLogSnapshotPending.value = false;
    detailLogDisplayWrite = { direction: next ? 'enable' : 'disable', invocation, initialInvocation, appliedOrdinalV1: r.appliedOrdinalV1 };
    detailLogDisplayOrigin = r.virtual === next ? 'write-confirmed' : 'write-opposite';
    detailLoggingEnabled.value = r.virtual;
    adoptUnifiedDiagnosticGate(r.virtual);
    if (r.virtual !== next) {
      showAppliedGateNotice('日志设置失败：当前开关状态与请求不一致，请重新检查。',
        '上次高频日志操作：写入回执与请求不一致。');
      return;
    }
    const warning = hostWarning(r.hostFlagIssueV1);
    if (warning) {
      showAppliedGateNotice('高频日志开关已保存。' + warning, '上次操作：' + warning);
      return;
    }
    accepted();
  } catch (e) {
    // Keep failures visible without acknowledging the requested switch change.
    if (epoch === settingsFeedbackEpoch) {
      const reason = e instanceof Error ? e.message : String(e);
      if (!errMsg.value) errMsg.value = '日志设置失败：' + reason;
      else detailLogWriteHistory.value = '上次高频日志操作：' + reason;
    }
  } finally {
    detailLogBusy.value = false;
  }
}
async function confirmDetailLogPublication() {
  type Permit = ReturnType<typeof captureSharedPowerPublicationPermit>;
  let cancel: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // This is a renderer Ready wait, not the deadline of a write or a
    // power.lifecycle IPC. A denied read also may not deliver Ready.
    return await new Promise<Permit | 'deadline'>(resolve => {
      timer = setTimeout(() => resolve('deadline'), 1500);
      cancel = requestSharedPowerLifecycleReadyConfirmation(state => {
        const confirmed = sharedPowerPublicationKey(state);
        resolve(confirmed && confirmed === sharedPowerPublicationKey(getSharedPowerLifecycle())
          ? captureSharedPowerPublicationPermit() : null);
      });
    });
  } finally {
    clearTimeout(timer);
    cancel?.();
  }
}
async function exportAllLogs(event: MouseEvent): Promise<void> {
  if (detailLogBusy.value || detailMaintenanceBusy.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const target = event.currentTarget as HTMLElement;
  const epoch = settingsFeedbackEpoch;
  detailLogBusy.value = true;
  detailLogStatus.value = '正在打包全部日志…';
  try {
    let permit = captureSharedPowerPublicationPermit();
    if (!permit) {
      const state = getSharedPowerLifecycle();
      const key = sharedPowerOperationKey(state);
      // Missing publication during a Ready readback is not proof of sleep.
      // Only confirm the same admission, before taking evidence or sending IPC.
      if (key && state?.scopeReadbackPending && detailLoggingVisible()) {
        detailLogStatus.value = '正在确认电源状态…';
        const confirmed = await confirmDetailLogPublication();
        if (epoch !== settingsFeedbackEpoch || !detailLoggingVisible() || detailMaintenanceBusy.value) {
          detailLogStatus.value = '已取消，未开始导出。';
          return;
        }
        if (confirmed !== 'deadline' && confirmed?.operationKey === key && confirmed.current()) permit = confirmed;
      }
      if (!permit) {
        requestSharedPowerLifecycleReconcile('diagnostic-export-no-permit');
        detailLogStatus.value = '暂未确认电源状态，未开始导出。请稍后或唤醒后重新导出日志。';
        return;
      }
    }
    const { rendererGateDisplayV1, rendererGateDisplayWriteV1, rendererGateAppliedOrdinalV1, ...rendererGateReadV1 } = detailGateReadEvidence();
    const args = { ...permit.wire, tdpDiagnosticDeliveryFailures: tdpDiagnosticDeliveryFailures(), tdpDiagnosticDeliveryEvidence: tdpDiagnosticDeliveryEvidence(), frontendDiagnosticDeliveryFailures: frontendDiagnosticDeliveryFailures(), frontendDiagnosticDeliveryEvidence: frontendDiagnosticDeliveryEvidence(), sharedPowerLifecycleDiagnostics: getSharedPowerLifecycleDiagnostics(), priorOrdinaryExportReply: takeOrdinaryExportReplyEvidence(),
      ...(rendererGateRecheckV1 ? { rendererGateRecheckV1: { ...rendererGateRecheckV1 } } : {}),
      rendererGateReadV1, rendererGateDisplayV1, rendererGateDisplayWriteV1, rendererGateAppliedOrdinalV1, rendererFanGateV1: getRendererFanGateEvidence(),
      rendererFanGateReadV1: getRendererFanGateReadEvidence(), rendererFanWritesV1: getRendererFanWritesEvidence(),
      bootModeStartup: getBootModeStartupEvidence() };
    const started = performance.now();
    const r = await invoke<{
      ok?: boolean; path?: string; count?: number; reason?: string;
      exportOperation?: OrdinaryExportOperation;
      unverifiedPath?: string; lastError?: string; win32Error?: number; attempts?: number; cleanupOk?: boolean;
      snapshotBoundaryWarnings?: number; snapshotInspectionFailures?: number; snapshotWriterFlushFailures?: number;
      steamLogs?: { status?: string; copied?: number; skipped?: number; discoveryIssues?: number };
    }>(
      'logs.exportAll',
      args,
      // Two 5-minute archive attempts plus snapshot copying and hash/index work.
      { timeoutMs: 900000 },
    );
    rememberOrdinaryExportReply(r, performance.now() - started);
    if (r?.ok === false) {
      if (r.reason === 'power-transition') {
        // Work may already have started. Refresh permission for the next click only.
        requestSharedPowerLifecycleReconcile('diagnostic-export-revoked');
        detailLogStatus.value = '导出期间电源状态未能持续确认，请稍后或唤醒后重新导出日志。';
        return;
      }
      if (r.reason === 'promoted-archive-unreadable') {
        detailLogStatus.value = describeUnverifiedLogArchive(r.unverifiedPath, r.cleanupOk);
        return;
      }
      detailLogStatus.value = `导出未完成：${describeLogExportFailure(r)}`;
      return;
    }
    if (r?.ok !== true || typeof r.path !== 'string' || !r.path.trim()) {
      detailLogStatus.value = '导出结果未确认：未收到有效的 ZIP 路径。';
      return;
    }
    detailLogStatus.value = `日志 ZIP 已导出到桌面（本次收集 ${r.count ?? 0} 个日志文件）：${r.path}`;
    if ((r.snapshotBoundaryWarnings ?? 0) > 0) detailLogStatus.value += `；${r.snapshotBoundaryWarnings} 项日志快照异常（如尾记录不完整或源日志变化），详见 log-export-snapshot.json`;
    if ((r.snapshotWriterFlushFailures ?? 0) > 0) detailLogStatus.value += `；${r.snapshotWriterFlushFailures} 个日志刷新失败，已保留可读取的内容，详见 log-export-snapshot.json`;
    if ((r.snapshotInspectionFailures ?? 0) > 0) detailLogStatus.value += `；${r.snapshotInspectionFailures} 项快照检查未完成，详见 log-export-snapshot.json`;
    if (r.steamLogs) {
      const steam = r.steamLogs;
      const issues = (steam.skipped ?? 0) + (steam.discoveryIssues ?? 0);
      detailLogStatus.value += `；Steam 日志已复制 ${steam.copied ?? 0} 个`;
      if (issues > 0) detailLogStatus.value += `，收集不完整（${issues} 项），详见包内 steam/steam-log-export.json`;
      else if (steam.status !== 'collected') detailLogStatus.value += `（${steam.status || '状态未知'}）`;
    }
    if (r.cleanupOk === false) detailLogStatus.value += '；临时文件清理未完成';
    if (settingsActive.value && settingsSection.value === 'diagnostics' && epoch === settingsFeedbackEpoch) {
      sendKeyFeedback('DefaultOk', target, origin);
    }
  } catch (e) {
    detailLogStatus.value = '导出结果未确认：' + (e instanceof Error ? e.message : String(e));
  } finally {
    detailLogBusy.value = false;
  }
}

function describeLogExportFailure(result: {
  reason?: string; lastError?: string; win32Error?: number; attempts?: number; cleanupOk?: boolean;
}): string {
  const { reason, lastError, win32Error, attempts, cleanupOk } = result;
  const details = [reason === 'power-transition' ? '电源状态已变化，请在唤醒后重新导出日志'
    : reason === 'archive-failed' || reason === 'archive-failed-after-2-attempts' ? '日志打包失败' : reason || '导出失败'];
  if (lastError && lastError !== reason) details.push(`失败阶段：${lastError}`);
  if (typeof win32Error === 'number') details.push(`Win32 代码：${win32Error}`);
  if (typeof attempts === 'number') details.push(`尝试次数：${attempts}`);
  if (cleanupOk === false) details.push('临时文件清理未完成');
  return details.join('；');
}

function describeUnverifiedLogArchive(path?: string, cleanupOk?: boolean): string {
  const location = typeof path === 'string' && path ? `：${path}` : '';
  return `日志文件已移到桌面，但当时无法读取校验${location}${cleanupOk === false ? '；临时文件清理未完成' : ''}`;
}

// 版本号：构建期由 version.json 注入（scripts/write-version.mjs → src/version.ts）
const appVersion = APP_VERSION;

const updateBusy = computed(() => updateCacheState.busy || ['checking', 'downloading', 'validating', 'installing'].includes(updateSnapshot.phase));
const updateCacheBlocked = computed(() => updateCacheState.busy || updateSnapshot.phase === 'installing' ||
  (!updateSnapshot.background && ['downloading', 'validating'].includes(updateSnapshot.phase)));
function updateActionFeedback(event: MouseEvent, anchor?: HTMLElement | null, section = 'updates'): () => void {
  const power = captureKeyFeedbackPopupActivation(event);
  const origin = event.currentTarget as HTMLElement;
  const target = anchor ?? origin;
  const epoch = settingsFeedbackEpoch;
  const modal = power ? topGamepadModal(document) : null;
  let pending = !!power && (!modal || modal.contains(origin));
  return () => {
    if (!pending) return;
    pending = false;
    if (settingsActive.value && settingsSection.value === section && epoch === settingsFeedbackEpoch &&
        target.isConnected && target.getClientRects().length && getComputedStyle(target).visibility === 'visible' &&
        topGamepadModal(document) === modal) sendKeyFeedback('DefaultOk', target, power);
  };
}
const updateGameToast = ref('');
let gameToastTimer: ReturnType<typeof setTimeout> | undefined;
function showUpdateGameNotice(action: 'check' | 'install') {
  clearTimeout(gameToastTimer);
  updateGameToast.value = updateGameNotice(action);
  if (updateGameToast.value) gameToastTimer = setTimeout(() => { updateGameToast.value = ''; }, 4500);
}
onBeforeUnmount(() => clearTimeout(gameToastTimer));
const manualCheckBusy = computed(() => transferCheck.busy || updateCacheState.busy || updateSnapshot.installerActive ||
  updateSnapshot.phase === 'installing' || (updateSnapshot.phase === 'checking' && !backgroundChecking.value) ||
  (!updateSnapshot.background && ['downloading', 'validating'].includes(updateSnapshot.phase)));
async function onCheckUpdate(event: MouseEvent) {
  const accepted = updateActionFeedback(event);
  const result = checkFromUpdatePage(appVersion);
  showUpdateGameNotice('check');
  if (await result === true) accepted();
}
const cacheCleared = ref(false);
let cacheNoticeTimer: ReturnType<typeof setTimeout> | undefined;
function resetCacheNotice() {
  clearTimeout(cacheNoticeTimer);
  cacheCleared.value = false;
}
onBeforeUnmount(resetCacheNotice);
async function onClearUpdateCache(event: MouseEvent) {
  resetCacheNotice();
  const accepted = updateActionFeedback(event);
  if (await clearUpdateCache() === true) {
    accepted();
    if (settingsActive.value && settingsSection.value === 'updates') {
      cacheCleared.value = true;
      cacheNoticeTimer = setTimeout(resetCacheNotice, 1800);
    }
  }
}
function onInstallUpdate(event: MouseEvent) {
  // The install button is removed while progress is shown; the card still owns the request.
  const result = downloadAndInstall(updateActionFeedback(event, (event.currentTarget as HTMLElement).closest<HTMLElement>('.update-card')));
  showUpdateGameNotice('install');
  return result;
}
const updateProgressPercent = computed(() => {
  const n = Number(updateSnapshot.percent);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
});
const updateStatusText = computed(() => {
  if (updateSnapshot.phase === 'checking') return backgroundChecking.value ? '正在后台检查，可手动检查' : '正在检查更新，连接不畅时会自动切换线路';
  if (updateSnapshot.phase === 'available') return `发现新版本 ${updateSnapshot.version || updateInfo.value?.version || ''}`;
  if (updateSnapshot.phase === 'downloading') return updateSnapshot.message || '正在下载更新包';
  if (updateSnapshot.phase === 'validating') return '正在校验更新包';
  if (updateSnapshot.phase === 'downloaded') return '更新包已准备完成';
  if (updateSnapshot.phase === 'installing') return '正在安装并重启程序';
  if (updateSnapshot.phase === 'latest') return '当前已是最新版本';
  if (updateSnapshot.phase === 'interrupted') {
    return updateSnapshot.stage === 'install' ? '上次安装未完成，可重试安装' : '上次下载未完成，可继续下载';
  }
  if (updateSnapshot.phase === 'completed') return '更新已完成';
  if (updateSnapshot.phase === 'failed') return updateSnapshot.error || '更新失败';
  return '尚未检查更新';
});
function formatBytes(value: number | undefined): string {
  const n = Number(value) || 0;
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
function formatSpeed(value: number | undefined): string {
  const n = Number(value) || 0;
  return n > 0 ? `${formatBytes(n)}/s` : '--';
}
function formatEta(value: number | undefined): string {
  const n = Math.max(0, Math.round(Number(value) || 0));
  if (!n) return '--';
  if (n < 60) return `${n} 秒`;
  return `${Math.floor(n / 60)} 分 ${n % 60} 秒`;
}

async function load() {
  errMsg.value = '';
  await refreshMsiControllerShield();
}

async function onMsiControllerShieldToggle(enabled: boolean, accepted: () => void): Promise<void> {
  if (msiShieldBusy.value || !settingsActive.value || !isUiVisible() || !msiShieldSnapshotCurrent.value) return;
  const permit = msiShieldViewPower;
  if (!permit?.current()) { reconcileMsiShieldPower(); return; }
  const epoch = settingsFeedbackEpoch;
  const current = () => permit.current() && settingsActive.value && isUiVisible() && epoch === settingsFeedbackEpoch;
  msiShieldFlightCurrent = current;
  msiShieldBusy.value = true;
  retireMsiShieldPresentation();
  errMsg.value = '';
  try {
    const next = await msiControllerShieldSet(enabled, permit.wire.powerPublicationRevision);
    if (!current()) return;
    if (next.ok !== true) {
      console.warn('[msi-controller-shield] set failed', next.reason);
      // A rejected write can still read back the currently stored request.
      // Use that scalar, not !enabled or stale UI state; no runtime success.
      if (next.supported === true) {
        msiControllerShield.value = { ...msiControllerShield.value, enabled: next.enabled };
        msiShieldStatus.value = '设置失败，请重新进入设置';
      } else {
        msiShieldStatus.value = '设置失败，请重新进入设置';
      }
      return;
    }
    msiControllerShield.value = next;
    msiShieldSnapshotCurrent.value = true;
    msiShieldStatus.value = next.enabled === enabled
      ? ''
      : '开关未更新，请重新进入设置';
    if (next.enabled !== enabled) msiShieldSnapshotCurrent.value = false;
    else { msiShieldViewPower = permit; accepted(); }
  } catch (e) {
    if (current()) {
      msiShieldStatus.value = '设置失败，请重新进入设置';
      console.warn('[msi-controller-shield] set failed', e);
    }
  } finally {
    finishMsiShieldFlight();
  }
}

function onUpdateAccelClick(event: MouseEvent) {
  if (uaBusy.value || uaReading.value || !updateAccel.value.exists || updateAccel.value.known === false) return;
  return feedbackOnSwitch(event, !updateAccel.value.running, () => updateAccel.value.running, onUpdateAccelToggle);
}

async function onUpdateAccelToggle(expected: boolean, accepted: () => void) {
  const epoch = settingsFeedbackEpoch;
  const origin = getSharedPowerLifecycle();
  const scope = sharedPowerOperationKey(origin), revision = origin?.publicationRevision;
  if (!scope || revision === undefined || origin?.scopeReadbackPending || uaBusy.value || uaReading.value) return;
  const current = () => {
    const live = getSharedPowerLifecycle();
    return epoch === settingsFeedbackEpoch && !live?.scopeReadbackPending && live?.publicationRevision === revision &&
      scope === sharedPowerOperationKey(live);
  };
  errMsg.value = '';
  uaBusy.value = true;
  try {
    const next = await updateAccelToggle();
    if (!current()) return;
    updateAccel.value = next;
    if (next.ok && next.known === true && next.running === expected) {
      accepted();
    } else if (!next.ok) {
      if (next.known === false) { errMsg.value = '加速器状态读取失败，请重新进入页面重试'; return; }
      errMsg.value = next.running
        ? '停止加速失败'
        : next.exists
          ? '启动加速失败'
          : '加速器文件未找到';
    }
  } catch (e) {
    if (current()) errMsg.value = '更新加速操作失败：' + (e as Error).message;
  } finally {
    uaBusy.value = false;
  }
}

async function toggleFanDiagnosticLogging(): Promise<void> {
  if (fanLogBusy.value) return;
  const next = !fanDiagnosticLoggingEnabled.value;
  fanLogBusy.value = true;
  fanLogStatus.value = '';
  try {
    await setFanDiagnosticLoggingEnabled(next);
    fanDiagnosticLoggingEnabled.value = next;
    fanDiagnosticLog('ui.diagnostic-logging-changed', { enabled: next, surface: 'settings' });
    fanLogStatus.value = next ? '风扇日志已开启' : '风扇日志已关闭';
  } catch (error) {
    fanLogStatus.value = `风扇日志设置失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    fanLogBusy.value = false;
  }
}

async function clearFanLogs(): Promise<void> {
  if (fanLogBusy.value) return;
  fanLogBusy.value = true;
  fanLogStatus.value = '';
  try {
    const result = await clearFanDiagnosticLogs(captureSharedPowerPublicationPermit());
    if (result.ok) fanLogStatus.value = '风扇日志已清空';
    else if (result.reason === 'power-transition') {
      const cleared = result.cleared ?? 0;
      fanLogStatus.value = cleared > 0
        ? `电源状态已变化，已清空 ${cleared} 个日志文件；如需清空其余日志，请在唤醒后重试`
        : '电源状态已变化，请在唤醒后重新清空风扇日志';
    } else fanLogStatus.value = '风扇日志清空失败';
  } catch (error) {
    fanLogStatus.value = `风扇日志清空失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    fanLogBusy.value = false;
  }
}

async function exportFanLogs(): Promise<void> {
  if (fanLogBusy.value) return;
  fanLogBusy.value = true;
  fanLogStatus.value = '';
  try {
    const result = await exportFanDiagnosticLogs(captureSharedPowerPublicationPermit());
    if (!result.ok && result.reason === 'promoted-archive-unreadable') {
      fanLogStatus.value = describeUnverifiedLogArchive(result.unverifiedPath, result.cleanupOk);
      return;
    }
    fanLogStatus.value = result.ok && result.path
      ? `风扇日志已导出到桌面：${result.path}`
      : describeLogExportFailure({ ...result, reason: result.reason || '暂无风扇日志可导出' });
  } catch (error) {
    fanLogStatus.value = `风扇日志导出失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    fanLogBusy.value = false;
  }
}

async function toggleInputDiagnosticLogging(): Promise<void> {
  if (inputLogBusy.value) return;
  inputLogBusy.value = true;
  inputLogStatus.value = '';
  try {
    await setInputDiagnosticsLoggingEnabled(!inputDiagnosticsLoggingEnabled.value);
    inputLogStatus.value = inputDiagnosticsLoggingEnabled.value ? '输入日志已开启' : '输入日志已关闭';
  } catch (error) {
    inputLogStatus.value = `输入日志设置失败：${error instanceof Error ? error.message : String(error)}`;
  } finally { inputLogBusy.value = false; }
}
async function clearInputLogs(): Promise<void> {
  if (inputLogBusy.value) return;
  inputLogBusy.value = true;
  inputLogStatus.value = '';
  try {
    const clearedMemory = await clearInputDiagnosticLogs();
    inputLogStatus.value = clearedMemory ? '输入日志已清空' : '输入日志文件已清理，内存记录已保留';
  } catch (error) {
    inputLogStatus.value = `输入日志清空失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    await inputCaptureFiles?.refresh();
    inputLogBusy.value = false;
  }
}
async function exportInputLogs(): Promise<void> {
  if (inputLogBusy.value) return;
  inputLogBusy.value = true;
  inputLogStatus.value = '';
  try { inputLogStatus.value = `输入日志已导出：${await exportInputDiagnosticLogs()}`; }
  catch (error) { inputLogStatus.value = `输入日志导出失败：${error instanceof Error ? error.message : String(error)}`; }
  finally { inputLogBusy.value = false; }
}
let inputCaptureFiles: ReturnType<typeof observeInputDiagnosticsUi> | undefined;
function stopInputCaptureFiles(): void {
  inputCaptureFiles?.stop();
  inputCaptureFiles = undefined;
}

// ── 日志域：陀螺仪 / 虚拟手柄（独立文件；单文件 ≤5MB 自动切分）──
const gyroDomainLogEnabled = ref(false);
const virtualDomainLogEnabled = ref(false);
const domainLogBusy = ref(false);
const domainLogStatus = ref<Record<'gyro' | 'virtual', string>>({ gyro: '', virtual: '' });
async function toggleDomainLog(domain: 'gyro' | 'virtual'): Promise<void> {
  if (domainLogBusy.value) return;
  const next = domain === 'gyro' ? !gyroDomainLogEnabled.value : !virtualDomainLogEnabled.value;
  domainLogBusy.value = true;
  domainLogStatus.value[domain] = '';
  try {
    const state = await domainLogs.setEnabled(domain, next);
    gyroDomainLogEnabled.value = state.gyro;
    virtualDomainLogEnabled.value = state.virtual;
    const name = domain === 'gyro' ? '陀螺仪日志' : '虚拟手柄日志';
    domainLogStatus.value[domain] = next ? `${name}已开启` : `${name}已关闭`;
  } catch (error) {
    domainLogStatus.value[domain] = `日志设置失败：${error instanceof Error ? error.message : String(error)}`;
  } finally { domainLogBusy.value = false; }
}
async function clearDomainLog(domain: 'gyro' | 'virtual'): Promise<void> {
  if (domainLogBusy.value) return;
  domainLogBusy.value = true;
  domainLogStatus.value[domain] = '';
  try {
    const permit = captureSharedPowerPublicationPermit();
    if (!permit) throw new Error('电源状态已变化，请在唤醒后重新清理');
    const result = await domainLogs.clear(domain, permit);
    const reason = result.reason === 'power-transition' ? '电源状态已变化，请在唤醒后重试' : result.reason || '未知原因';
    domainLogStatus.value[domain] = result.ok ? '日志已清空'
      : result.deleted ? `已删除 ${result.deleted} 个文件，未全部清空：${reason}` : `日志清空失败：${reason}`;
  } catch (error) {
    domainLogStatus.value[domain] = `日志清空失败：${error instanceof Error ? error.message : String(error)}`;
  } finally { domainLogBusy.value = false; }
}
async function exportDomainLog(domain: 'gyro' | 'virtual'): Promise<void> {
  if (domainLogBusy.value) return;
  domainLogBusy.value = true;
  domainLogStatus.value[domain] = '';
  try {
    const permit = captureSharedPowerPublicationPermit();
    if (!permit) throw new Error('电源状态已变化，请在唤醒后重新导出');
    const result = await domainLogs.export(domain, permit);
    domainLogStatus.value[domain] = result.ok && result.path
      ? `已导出到桌面：${result.path}`
      : result.reason === 'empty-or-missing' ? '暂无日志可导出'
      : result.reason === 'power-transition' ? '电源状态已变化，请在唤醒后重新导出'
      : `日志导出失败：${result.reason || '未知原因'}`;
  } catch (error) {
    domainLogStatus.value[domain] = `日志导出失败：${error instanceof Error ? error.message : String(error)}`;
  } finally { domainLogBusy.value = false; }
}

async function toggleSleepFactLogging(): Promise<void> {
  if (sleepLogBusy.value) return;
  const next = sleepFacts.value?.enabled !== true;
  sleepLogBusy.value = true;
  sleepLogStatus.value = '';
  try {
    sleepFacts.value = await sleepFactsSetEnabled(next);
    sleepLogStatus.value = next ? '睡眠日志已开启' : '睡眠日志已关闭';
  } catch (error) {
    sleepLogStatus.value = `睡眠日志设置失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    sleepLogBusy.value = false;
  }
}

async function clearSleepLogs(): Promise<void> {
  if (sleepLogBusy.value) return;
  sleepLogBusy.value = true;
  sleepLogStatus.value = '';
  try {
    const result = await sleepFactsClearLog();
    sleepLogStatus.value = result.ok ? '睡眠日志已清空' : '睡眠日志清空失败';
  } catch (error) {
    sleepLogStatus.value = `睡眠日志清空失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    sleepLogBusy.value = false;
  }
}

async function exportSleepLogs(): Promise<void> {
  if (sleepLogBusy.value) return;
  sleepLogBusy.value = true;
  sleepLogStatus.value = '';
  try {
    const result = await sleepFactsExportLog();
    sleepLogStatus.value = result.ok && result.path
      ? `睡眠日志已导出到桌面：${result.path}`
      : (result.reason || '暂无睡眠日志可导出');
  } catch (error) {
    sleepLogStatus.value = `睡眠日志导出失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    sleepLogBusy.value = false;
  }
}

const manualDownloadUrl = 'https://pan.baidu.com/s/5w37oG35AwVki5E7PNWWyWA#list';
const projectAiUrl = 'https://blameupstream.com/home';
const feedbackGroups = [
  { name: 'PC掌机大乱斗一群', id: '805978517', url: 'https://qm.qq.com/q/rrM1znVO80' },
  { name: 'PC掌机大乱斗二群', id: '859893073', url: 'https://qm.qq.com/q/33iYFg4iow' },
  { name: 'PC掌机大乱斗三群', id: '686744512', url: 'https://qm.qq.com/q/ynt3Mimr7O' },
] as const;
const feedbackLinkError = ref('');
let feedbackLinkRequest = 0;

async function openFeedbackLink(event: MouseEvent, url: string, failureMessage: string) {
  const permit = capturePositionPower();
  if (!permit) return;
  const accepted = updateActionFeedback(event);
  const request = ++feedbackLinkRequest;
  feedbackLinkError.value = '';
  try {
    if (await shell.open(url, permit) === true) {
      if (request === feedbackLinkRequest && permit.current()) accepted();
      return;
    }
  } catch { /* Show the failure in place without opening a dialog. */ }
  if (request === feedbackLinkRequest && permit.current()) feedbackLinkError.value = failureMessage;
}

function openFeedbackGroup(event: MouseEvent, group: (typeof feedbackGroups)[number]) {
  return openFeedbackLink(event, group.url, `无法打开 QQ 群邀请链接，可在 QQ 中搜索群号 ${group.id}。`);
}

function syncAppearanceSettings(): void {
  floatingSummonEnabled.value = getUiSetting('floatingSummonEnabled');
  fxSoundAutoRepair.value = getUiSetting('fxSoundAutoRepair');
  theme.value=getTheme();windowPlacement.value=getUiSetting('windowPlacement');
  opacityTuning.sync();
  const saved = getBackgroundPosition();
  if (saved.x !== bgPositionSaved.value.x || saved.y !== bgPositionSaved.value.y) bgPositionSaved.value = saved;
  if (!bgPositionEditing) bgPosition.value = saved;
  videoBatteryPause.value=getUiSetting('videoBatteryPause');dynamicEnabled.value=getDynamicBackgroundConfig().enabled;
}
type MaintenanceAction = 'reset' | 'uninstall';
const maintenanceDialog = ref<HTMLElement | null>(null);
const maintenanceAction = ref<MaintenanceAction | null>(null);
let maintenanceOrigin: HTMLElement | null = null;
let maintenancePower: ReturnType<typeof capturePositionPower> = null;
const resetWarningKey = 'ymcc.reset-result';
const resetMessage = ref('');
onMounted(() => {
  try {
    resetMessage.value = sessionStorage.getItem(resetWarningKey) || '';
    sessionStorage.removeItem(resetWarningKey);
  } catch { /* optional one-shot receipt */ }
});
function closeMaintenance(restore = true) {
  const origin = maintenanceOrigin;
  maintenanceOrigin = null;
  maintenancePower = null;
  maintenanceAction.value = null;
  if (restore) void nextTick(() => {
    if (origin?.isConnected && origin.getClientRects().length && !topGamepadModal(document) &&
        settingsActive.value && settingsSection.value === 'appearance' && isUiVisible()) focusGamepadElement(origin);
  });
}
async function askMaintenance(action: MaintenanceAction, event: MouseEvent) {
  if (maintenanceOpening.value || maintenanceAction.value || topGamepadModal(document) ||
      !settingsActive.value || !isUiVisible() || settingsSection.value !== 'appearance' ||
      (action === 'uninstall' && !maintenanceAvailable.value)) return;
  const permit = capturePositionPower();
  if (!permit) { maintenanceError.value = '电源状态尚未就绪，请稍后重试。'; return; }
  const feedback = updateActionFeedback(event, undefined, 'appearance');
  maintenanceOrigin = event.currentTarget as HTMLElement;
  maintenancePower = permit;
  maintenanceError.value = resetMessage.value = '';
  maintenanceAction.value = action;
  feedback();
  await nextTick();
  const dialog = maintenanceDialog.value;
  if (dialog && topGamepadModal(document) === dialog && maintenancePower === permit)
    focusGamepadElement(dialog.querySelector('button'));
}
function cancelMaintenance(event: Event) {
  if (!maintenanceAction.value || topGamepadModal(document) !== maintenanceDialog.value) return;
  event.preventDefault(); event.stopPropagation();
  if (!maintenanceOpening.value) closeMaintenance();
}
async function confirmMaintenance(event: MouseEvent) {
  const action = maintenanceAction.value, permit = maintenancePower;
  const ownsDialog = () => maintenancePower === permit && maintenanceAction.value === action &&
    !!maintenanceDialog.value && topGamepadModal(document) === maintenanceDialog.value &&
    settingsActive.value && isUiVisible() && settingsSection.value === 'appearance';
  if (!action || !permit || !ownsDialog() || maintenanceOpening.value) return;
  if (!permit.current()) {
    maintenanceError.value = '电源状态已变化，请重新确认。';
    closeMaintenance(); return;
  }
  try {
    if (action === 'uninstall') {
      if (maintenanceAvailable.value) await openUninstall(event);
      return;
    }
    const accepted = updateActionFeedback(event, undefined, 'appearance');
    maintenanceOpening.value = true;
    const result = await resetAllUserSettings(permit, ownsDialog);
    if (!result) { maintenanceError.value = '电源状态已变化，请重新确认。'; return; }
    accepted();
    const message = !result.localReady
      ? (result.backupReady ? '主配置已重置，未能确认所有本地偏好已清除。' : '主配置已重置，部分本地偏好或恢复副本未更新。')
      : (result.backupReady ? '设置已重置，重启 YMCC 后全部生效。' : '主配置已重置，未能确认恢复副本已更新。');
    resetMessage.value = message;
    try { sessionStorage.setItem(resetWarningKey, message); } catch { /* optional */ }
    window.location.reload();
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    if (detail.includes('Recover primary settings before full reset'))
      maintenanceError.value = '主配置异常，仅剩恢复副本。请重新加载并恢复主配置后再重置。';
    else if (detail.includes('Cannot verify reset recovery copy'))
      maintenanceError.value = '恢复副本未通过写入校验，主配置未重置。';
    else maintenanceError.value = detail.includes('Cannot back up settings')
      ? '备份失败，未重置设置。' : '未确认设置已重置，请重新加载后检查。';
  } finally {
    maintenanceOpening.value = false;
    if (maintenancePower === permit) closeMaintenance();
  }
}
onMounted(() => window.addEventListener('ipc:gamepad-back', cancelMaintenance));
onBeforeUnmount(() => {
  window.removeEventListener('ipc:gamepad-back', cancelMaintenance);
  closeMaintenance(false);
});
watch([settingsActive, settingsSection], () => closeMaintenance(false), { flush: 'sync' });
const maintenanceAvailable = ref(false);
const maintenanceOpening = ref(false);
const maintenanceError = ref('');
async function openUninstall(event: MouseEvent) {
  if (maintenanceOpening.value) return;
  const permit = capturePositionPower();
  const retired = '电源状态已变化，请重新点击卸载。';
  if (!permit) { maintenanceError.value = retired; return; }
  const accepted = updateActionFeedback(event, undefined, 'appearance');
  maintenanceOpening.value = true;
  maintenanceError.value = '';
  try {
    if (!permit.current()) { maintenanceError.value = retired; return; }
    const opened = await invoke<boolean>('app.openUninstall', permit.wire);
    if (!permit.current()) return;
    if (opened === true) accepted();
    else maintenanceError.value = '无法打开卸载程序，请从 Windows「已安装的应用」重试。';
  } catch {
    if (permit.current()) maintenanceError.value = '无法打开卸载程序，请从 Windows「已安装的应用」重试。';
  } finally {
    maintenanceOpening.value = false;
  }
}
let settingsUnmounted = false;
onMounted(async () => {
  settingsActive.value = true;
  inputCaptureFiles ??= observeInputDiagnosticsUi();
  const reconcileBackground = () => {
    reconcileBackgroundTuning();
    void reconcileDynamicSetting();
    if ((backgroundNeedsReconcile || backgroundSelectionReadPending) && !bgBusy.value) void loadBackgroundState();
  };
  stopMsiShieldPower = onSharedPowerLifecycle(reconcileMsiShieldPower,
    { observePublicationRevision: true, observeNotificationSequence: true, observeSuspendSerial: true });
  stopBackgroundPower = onSharedPowerLifecycle(reconcileBackground, { observeNotificationSequence: true, observeSuspendSerial: true,
    onReadyRecheck: reconcileBackground });
  void invoke<boolean>('app.maintenanceAvailable').then(value => { maintenanceAvailable.value = value === true; }).catch(() => {});
  const fanSettings = await initializeFanFeature();
  // 本页只展示统一诊断开关，进入时不再读取分域开关或整份睡眠记录。
  if (settingsUnmounted) return;
  fanDiagnosticLoggingEnabled.value = fanSettings.diagnosticLoggingEnabled === true;
  await loadUiSettings();
  if (settingsUnmounted) return;
  floatingSummonEnabled.value = getUiSetting('floatingSummonEnabled');
  fxSoundAutoRepair.value = getUiSetting('fxSoundAutoRepair');
  videoBatteryPause.value = getUiSetting('videoBatteryPause');
  windowPlacement.value = getUiSetting('windowPlacement');
  opacityTuning.sync();
  bgPositionSaved.value = getBackgroundPosition();
  if (!bgPositionEditing) bgPosition.value = bgPositionSaved.value;
  dynamicEnabled.value = getDynamicBackgroundConfig().enabled;
  load();
  void loadBackgroundState();
  window.addEventListener('ui-settings:changed',syncAppearanceSettings);
});
// KeepAlive 缓存下切回本页时主动刷新，避免「手柄设置/背景状态在其它页面变更后不刷新」
// （2026-08-05 补充 onActivated）。
onActivated(() => {
  settingsActive.value = true;
  reconcileBackgroundTuning();
  void reconcileDynamicSetting();
  syncAppearanceSettings();
  load();
  inputCaptureFiles ??= observeInputDiagnosticsUi();
  void loadBackgroundState();
});
onDeactivated(() => { settingsActive.value = false; ++backgroundReadRevision; retireMsiShieldPresentation(); stopInputCaptureFiles(); });
onBeforeUnmount(() => {
  settingsUnmounted = true;
  settingsActive.value = false;
  ++settingsFeedbackEpoch;
  ++backgroundReadRevision;
  stopBackgroundPower?.();
  stopMsiShieldPower?.();
  stopInputCaptureFiles();
  cancelBackgroundTuning();
  window.removeEventListener('ui-settings:changed',syncAppearanceSettings);
});
const bugReportSettings = BUG_REPORTING_AVAILABLE ? defineAsyncComponent(() => import('@/components/BugReportSettings.vue')) : null;
</script>

<template>
<IntegratedPage title="设置" hide-heading><div class="page modern-settings-page settings-console-page settings-density-preview"><div v-if="errMsg" class="err-bar page-error" role="alert">{{errMsg}}</div>
<SettingsSections :sections="settingsSections" :initial-section="settingsRoute.query.section === 'device' ? 'appearance' : settingsRoute.query.section === 'wallpaper' ? 'wallpaper' : undefined" label="设置" class="settings-layout settings-layout-b settings-console" @section-change="settingsSection = $event">
<template #appearance="{ active }"><div class="appearance-flow"><div class="type-card">
<h3 class="card-title"><b>Aa</b>外观</h3>
<div class="type-row"><strong>界面语言</strong><SegButton full v-model="prefs.lang" :options="[{value:'zh-CN',lang:'zh-CN',label:'简体中文'},{value:'en',lang:'en',label:'English'},{value:'ja',lang:'ja',label:'日本語'}]"/></div>
<div class="type-row"><strong>字体大小</strong><SegButton full v-model="prefs.size" :options="[{value:90,label:'小'},{value:100,label:'标准'},{value:110,label:'大'}]"/></div>
<div class="type-row"><strong>界面字体</strong><SegButton full v-model="prefs.font" :options="[{value:0,label:'默认'},{value:1,label:'等线'},{value:2,label:'明朝体'}]"/></div>
</div>
<div class="type-card">
<h3 class="card-title"><InlineIcon name="target"/>窗口与配色</h3>
<div class="type-row"><strong>窗口位置</strong><div class="window-placement-options" role="group" aria-label="窗口位置"><button type="button" :class="{active:windowPlacement==='left'}" :aria-pressed="windowPlacement==='left'" :disabled="windowPlacementBusy" data-key-feedback-own-cue @click="onWindowPlacementChange($event,'left')">左侧</button><button type="button" :class="{active:windowPlacement==='right'}" :aria-pressed="windowPlacement==='right'" :disabled="windowPlacementBusy" data-key-feedback-own-cue @click="onWindowPlacementChange($event,'right')">右侧</button></div></div>
<div class="type-row"><strong>界面颜色</strong><SegButton
        :model-value="theme"
        :options="[
          { value: 'blue-black', label: '蓝黑' },
          { value: 'red-black', label: '红黑' },
          { value: 'cyberpunk', label: '黄黑' },
        ]"
        color="accent"
        full
        :disabled="themeSaving"
        :commit="onThemeChange"
      /></div><Toggle :model-value="floatingSummonEnabled" label="悬浮呼出" description="关闭后独立显示" color="accent" :disabled="floatingSummonBusy" data-floating-summon-toggle :commit="onFloatingSummonChange" /></div>
</div><div class="device-flow"><KeyFeedbackSettings v-if="active" /><BatteryChargeSettings v-if="active" />
 <GpuDedicatedMemorySettings v-if="active" />
 <CcdCard v-if="active" />
 <UndervoltCard v-if="active" />
    <section v-if="msiControllerShield.supported" class="card msi-controller-shield-card" aria-label="微星专属修复">
      <h3 class="card-title">微星专属修复</h3>
      <Toggle :model-value="msiControllerShield.enabled" label="微星前端屏蔽" color="accent" :disabled="msiShieldBusy || !msiShieldSnapshotCurrent" data-msi-controller-shield-toggle :commit="onMsiControllerShieldToggle" />
      <p class="muted body" role="status">微星屏蔽 {{ !msiShieldSnapshotCurrent ? '待确认' : msiControllerShield.enabled ? '开启' : '关闭' }} · {{ msiShieldExecutionStatus }}</p>
      <p v-if="msiControllerShield.enabled" class="muted body">专用键接管 {{ msiShieldShortcutStatus }} · 基础服务 {{ msiShieldServiceStatus }} · 重启 无需</p>
      <p v-if="msiControllerShield.enabled" class="muted body">按键效果 待验证<span v-if="msiShieldExecutionStatus === '总体 OK（屏蔽已关闭）'"> · 前端未运行时可手动启动</span></p>
      <p v-if="msiShieldStatus" class="muted body" role="status">{{ msiShieldStatus }}</p>
    </section>
 <PcieLinkSavingsSettings v-if="active" />
 <section v-if="active" class="card usbip-settings-card" aria-label="USB/IP 配套">
   <h3 class="card-title"><InlineIcon name="tools" /> USB/IP 配套</h3>
   <UsbipUpgradeStatus errors-only />
 </section>
 <section class="card maintain-box" aria-label="安装维护">
      <h3 class="card-title"><InlineIcon name="tools" /> 安装维护</h3>
      <div class="maintenance-pair">
        <button class="action-btn outline" type="button" :disabled="maintenanceOpening||!maintenanceAvailable" data-key-feedback-own-cue @click="askMaintenance('uninstall', $event)"><InlineIcon name="trash"/>卸载 YMCC</button>
        <button class="action-btn outline" type="button" :disabled="maintenanceOpening" data-key-feedback-own-cue @click="askMaintenance('reset', $event)"><InlineIcon name="refresh"/>清空重置设置</button>
      </div>
      <p v-if="resetMessage" class="muted body" role="status">{{resetMessage}}</p>
      <Teleport to="body">
        <div v-if="maintenanceAction" class="maintenance-modal" data-gp-modal="settings-maintenance" data-gp-spatial="nearest"
          ref="maintenanceDialog" role="alertdialog" aria-modal="true" aria-labelledby="maintenance-title" aria-describedby="maintenance-copy"
          @keydown.esc="cancelMaintenance" @click.self="cancelMaintenance">
          <section>
            <h3 id="maintenance-title">{{ maintenanceAction === 'reset' ? '清空并重置所有设置？' : '卸载 YMCC？' }}</h3>
            <p id="maintenance-copy">{{ maintenanceAction === 'reset'
              ? '先备份，再重置开机模式、游戏专属、手柄、风扇等全部设置。保留游戏和媒体文件。重置后将重新加载界面。'
              : '将打开 YMCC 卸载程序，是否继续？' }}</p>
            <div class="maintenance-pair">
              <button type="button" :disabled="maintenanceOpening" @click="cancelMaintenance">取消</button>
              <button type="button" :disabled="maintenanceOpening" data-key-feedback-own-cue @click="confirmMaintenance">
                {{ maintenanceOpening ? '处理中…' : maintenanceAction === 'reset' ? '确认重置' : '继续卸载' }}
              </button>
            </div>
          </section>
        </div>
      </Teleport>
      <p v-if="maintenanceError" class="muted body" role="status">{{ maintenanceError }}</p>
    </section>
</div></template>
<template #wallpaper="{ active }">
<section class="wall-ui" :class="{local:wallMode==='image'&&!profile.follow}">
<div class="modes"><button v-for="(t,i) in wallChoices" :key="t" :disabled="bgBusy" :aria-pressed="wallMode===modes[i]" data-key-feedback-own-cue @click="chooseWallpaper($event,{mode:modes[i]})">{{t}}</button></div>
<BackgroundEffectPreview v-if="active" :opacity="bgOpacity/100" :theme="theme" :media-url="fixedMedia.url" :media-kind="fixedMedia.kind"
  :pause-video="videoBatteryPause" :caption="wallTitle" :seconds="wallSeconds" :position="bgPosition" :saved-position="bgPositionSaved" :saving="bgPositionSaving"
  @update:position="previewPosition" @change="savePosition" @cancel-edit="cancelPositionEdit" />
<div class="tune">
<div v-if="wallMode==='image'" class="files source">
  <button :disabled="bgBusy" :aria-pressed="!profile.follow" data-key-feedback-own-cue @click="chooseWallpaper($event,{follow:false})">本地图片</button>
  <button :disabled="bgBusy" :aria-pressed="profile.follow" data-key-feedback-own-cue @click="chooseWallpaper($event,{follow:true})">当前游戏壁纸</button>
</div>
<div v-if="wallMode==='video'||wallMode==='image'&&!profile.follow" class="files" :aria-busy="bgBusy">
  <button :disabled="bgBusy" data-key-feedback-own-cue @click="changeBackground($event)">{{wallMode==='video'?'选择视频':'选择图片'}}</button>
  <button :disabled="bgBusy||!customMedia" data-key-feedback-own-cue @click="changeBackground($event,true)">恢复默认</button>
</div>
<div v-if="wallMode!=='video'" class="rate"><span>平移速度</span><div class="speeds">
  <button v-for="(t,i) in ['慢','标准','快','静止']" :key="t" :aria-pressed="wallSeconds===wallSpeeds[i]" data-key-feedback-own-cue @click="chooseWallpaper($event,wallMode==='steam'?{steam:wallSpeeds[i]}:{image:wallSpeeds[i]})">{{t}}</button>
</div></div>
<div class="ranges" data-gp-slider-draft @gp:slider-edit-cancel="cancelBackgroundTuning">
     <Slider :model-value="bgOpacity" label="背景可见度" unit="%" :min="bgOpacityMin" :max="bgOpacityMax" :step="1" v-bind="wallpaperRepeat" require-edit-start :disabled="!backgroundControlEnabled || opacitySaving" @gp:slider-edit-start="opacityTuning.begin" @update:model-value="opacityTuning.preview" @commit="opacityTuning.commit" />
<Slider v-if="wallMode!=='steam'" :model-value="Math.round(bgPosition.x)" label="水平位置" v-bind="wallpaperRepeat" unit="%" :min="0" :max="100" :step="1" :disabled="bgPositionSaving" require-edit-start
 @update:model-value="x=>previewPosition({x,y:bgPosition.y})" @commit="x=>savePosition({x,y:bgPosition.y})" @gp:slider-edit-cancel="cancelPositionEdit"/>
</div>
<div class="ranges shade-controls" data-gp-slider-draft @gp:slider-edit-cancel="cancelShade">
  <Slider v-for="item in shadeControls" :key="item.key" :label="item.label" :model-value="wallpaperShade(item.key)"
    unit="%" :min="0" :max="100" :step="1" v-bind="wallpaperRepeat" require-edit-start commit-unchanged :disabled="bgBusy"
    @update:model-value="value=>previewShade(item.key,value)" @commit="value=>commitShade(item.key,value)" />
</div>
<div class="options" v-if="wallMode==='video'||wallSeconds">
<div class="row"><span>离电暂停</span>
<SwitchControl v-if="wallMode==='video'" label="离电暂停视频" :disabled="videoBatteryPauseBusy" :model-value="videoBatteryPause" :commit="onVideoBatteryPauseChange"/>
<SwitchControl v-else label="离电暂停" :model-value="pauseImage" :commit="saveImagePause"/></div>
<div class="row" v-if="wallMode==='video'"><span>跟随游戏</span><SwitchControl label="跟随游戏" :disabled="dynamicToggleBusy" :model-value="dynamicEnabled" :commit="onDynamicToggle"/></div>
</div>
<p v-if="wallMode==='video'&&dynamicEnabled" class="background-feedback" role="status">{{dynamicStatus}}</p>
</div>
</section>
</template>
 <template #diagnostics="{ active }"><div class="diagnostics-flow"><section class="card fan-log-card" aria-label="诊断日志">
      <h3 class="card-title">诊断日志</h3>
      <div class="fan-log-actions">
        <button class="fan-log-action" :class="{ enabled: !detailLogUnconfirmed() && detailLoggingEnabled }" type="button"
          :disabled="detailLogBusy || detailMaintenanceBusy" :aria-pressed="detailLogUnconfirmed() ? undefined : detailLoggingEnabled"
          :aria-busy="detailLogRefreshing || !!detailLogPendingRead" :title="detailLogUnconfirmed() ? '仅读取当前状态，不更改开关' : undefined"
          data-key-feedback-own-cue @click="onDetailLoggingClick">{{ detailLogUnconfirmed() ? (detailLogRefreshing || detailLogPendingRead ? '高频日志 · 刷新中' : '高频日志 · 待确认') : detailLoggingEnabled ? '高频日志 · 开' : '高频日志 · 关' }}</button>
        <DiagnosticLogPauseClearButton :active="active && settingsActive" :disabled="detailLogBusy" @busy-change="value=>detailMaintenanceBusy=value" @status="value=>detailLogStatus=value" @error="value=>errMsg=value" />
        <button class="fan-log-action" type="button" :disabled="detailLogBusy || detailMaintenanceBusy" title="包含 Windows 电源报告查询" data-key-feedback-own-cue @click="exportAllLogs">导出日志</button>
      </div>
      <p v-if="detailLogCardStatus()" class="muted body fan-log-status" role="status">{{ detailLogCardStatus() }}</p>
    </section>
  <component :is="bugReportSettings" v-if="bugReportSettings" />
  <section class="card fxsound-repair-card" aria-label="FxSound 修复">
    <h3 class="card-title">音频修复</h3>
    <Toggle :model-value="fxSoundAutoRepair" label="FxSound 自动修复" color="accent" :disabled="fxSoundRepairBusy" data-fxsound-repair-toggle :commit="onFxSoundRepairChange" />
    <p class="muted body">启动时修复 FxSound 未运行导致的无声。</p>
  </section>
    <section class="card radial-testing-card" aria-label="测试功能">
      <h3 class="card-title">测试功能</h3>
      <Toggle :model-value="radialTestingEnabled" label="轮盘侧边栏" color="accent" :disabled="radialTestingBusy" data-radial-testing-toggle :commit="onRadialTestingChange" />
      <p class="muted body">显示触摸轮盘入口。</p>
    </section>
  </div>
  <ManualDebugSettings v-if="active && settingsActive" />
 </template>
 <template #updates><div class="updates-flow"><section class="card update-card release-box" aria-label="版本和更新">
      <div class="version-strip">
        <div><strong>v{{appVersion}}</strong><span role="status">{{ updateSnapshot.phase === 'latest' ? '已是最新' : updateStatusText }}</span></div>
        <button class="action-btn outline update-check-btn" :disabled="manualCheckBusy" data-key-feedback-own-cue @click="onCheckUpdate">
          <InlineIcon name="refresh" /> {{ transferCheck.busy || (updateSnapshot.phase === 'checking' && !backgroundChecking) ? '检查中' : '检查更新' }}
        </button>
      </div>
      <div v-if="updateGameToast" class="update-game-toast" role="status" aria-live="polite">{{ updateGameToast }}</div>
      <p v-if="transferCheck.message" class="muted body" role="status">{{ transferCheck.message }}</p>
      <p v-if="updateSnapshot.phase === 'interrupted' && updateSnapshot.stage === 'install' && updateSnapshot.error" class="muted body upd-notes update-recovery-error" role="status">{{ updateSnapshot.error }}</p>
      <div v-if="(['available', 'failed', 'interrupted'].includes(updateSnapshot.phase) || updateSnapshot.phase === 'downloaded') && updateInfo" class="update-available">
        <div class="update-available-head">
          <span>可更新至 <b class="ac-name">v{{ updateInfo.version }}</b></span>
          <button class="action-btn outline update-install-btn" :disabled="updateBusy" data-key-feedback-own-cue @click="onInstallUpdate">
            {{ updateSnapshot.phase === 'downloaded' ? '安装并重启' : updateSnapshot.stage === 'install' ? '重试安装' : updateSnapshot.phase === 'available' ? '下载并安装' : '继续下载' }}
          </button>
        </div>
        <p v-if="updateInfo.notes" class="muted body upd-notes">{{ updateInfo.notes }}</p>
        <p class="muted body">如需同时更新 RTSS 插件，请先退出游戏，再从托盘退出 RTSS。安装后由 YMCC 启动 RTSS，会自动更新插件；无需更改锁帧或监控设置。</p>
      </div>
      <div v-if="['downloading', 'validating', 'downloaded', 'installing'].includes(updateSnapshot.phase)" class="update-progress-panel">
        <div class="update-progress-track"><span :style="{ width: `${updateProgressPercent}%` }" /></div>
        <div class="update-progress-meta">
          <span>{{ updateSnapshot.phase === 'downloading' ? `${updateProgressPercent.toFixed(0)}%` : updateStatusText }}</span>
          <span v-if="updateSnapshot.phase === 'downloading'">{{ formatBytes(updateSnapshot.downloadedBytes) }} / {{ updateSnapshot.totalBytes ? formatBytes(updateSnapshot.totalBytes) : '未知大小' }}</span>
        </div>
        <div v-if="updateSnapshot.phase === 'downloading'" class="update-progress-detail">
          <span>速度 {{ formatSpeed(updateSnapshot.speedBps) }}</span>
          <span>剩余 {{ formatEta(updateSnapshot.etaSeconds) }}</span>
          <span v-if="(updateSnapshot.resumedBytes || 0) > 0">已复用 {{ formatBytes(updateSnapshot.resumedBytes) }} 缓存</span>
        </div>
      </div>
 <div class="release-actions">
          <button
            type="button" class="update-accel-btn"
            :class="{ active: updateAccel.running }"
            :disabled="uaReading || uaBusy || !updateAccel.exists || updateAccel.known === false"
            :aria-pressed="updateAccel.running"
            :title="updateAccel.known === false ? '加速器状态读取失败' : updateAccel.exists ? (updateAccel.running ? '关闭更新加速' : '开启更新加速') : '更新加速文件未找到'"
            data-key-feedback-own-cue
            @click="onUpdateAccelClick"
          >
            <i aria-hidden="true"/>更新加速
          </button>
          <button type="button" :aria-pressed="updatePredownloadState.enabled" :title="updatePredownloadState.message"
            :disabled="updateCacheState.busy || !updatePredownloadState.available || updatePredownloadState.busy"
            data-key-feedback-own-cue @click="onPredownloadClick"><i aria-hidden="true"/>自动预下载</button>
          <button type="button" class="update-cache-clear-btn" title="清理更新缓存" :disabled="updateCacheBlocked"
            data-key-feedback-own-cue @click="onClearUpdateCache"><InlineIcon name="trash"/>{{updateCacheState.busy ? '清理中' : cacheCleared ? '已清理' : '清理缓存'}}</button>
      </div>
      <p v-if="['failed','paused','downloading','ready'].includes(updatePredownloadState.phase) && updatePredownloadState.message" class="muted body" role="status">{{ updatePredownloadState.message }}</p>
      <p v-if="updateCacheState.error || cacheCleared" class="muted body" role="status">{{updateCacheState.message}}<template v-if="updateCacheState.bytesFreed > 0">（{{formatBytes(updateCacheState.bytesFreed)}}）</template></p>
    </section>
<section class="card support-settings-card">
      <h3 class="card-title"><InlineIcon name="globe" /> 野蛮系统支持</h3>
      <div class="support-links">
      <button class="action-btn outline" type="button" data-key-feedback-own-cue @click="openFeedbackLink($event, 'https://link3.cc/yeman', '无法打开野蛮系统主页。')"><InlineIcon name="home"/><span>野蛮系统主页</span><span class="out-arrow" aria-hidden="true">↗</span></button>
      <button class="action-btn outline" type="button" data-key-feedback-own-cue @click="openFeedbackLink($event, 'https://github.com/DaVeZhouMK/YeManCC', '无法打开 GitHub 项目页。')"><InlineIcon name="link"/><span>GitHub 项目</span><span class="out-arrow" aria-hidden="true">↗</span></button>
      <button class="action-btn outline" type="button" data-key-feedback-own-cue @click="openFeedbackLink($event, manualDownloadUrl, '无法打开百度网盘下载页。')"><InlineIcon name="package"/><span>百度网盘下载</span><span class="out-arrow" aria-hidden="true">↗</span></button>
        <button class="action-btn outline" type="button" data-key-feedback-own-cue @click="openFeedbackLink($event, projectAiUrl, '无法打开项目 AI 支持网站。')"><InlineIcon name="globe"/><span>项目 AI 支持</span><span class="out-arrow" aria-hidden="true">↗</span></button>
      </div>
      <div class="feedback-link-group" role="group" aria-labelledby="feedback-qq-title">
        <h4 id="feedback-qq-title" class="feedback-link-title">反馈 QQ 群</h4>
        <button v-for="group in feedbackGroups" :key="group.id" class="action-btn outline feedback-qq-btn" type="button" data-key-feedback-own-cue @click="openFeedbackGroup($event, group)">
          <span>{{ group.name }}</span><span class="feedback-qq-number">{{ group.id }}</span><span class="out-arrow" aria-hidden="true">↗</span>
        </button>
      </div>
      <p v-if="feedbackLinkError" class="muted body feedback-link-error" role="status">{{ feedbackLinkError }}</p>
    </section></div></template>
</SettingsSections></div></IntegratedPage>
</template>

<style scoped>
.maintenance-pair{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.maintenance-pair button{min-height:43px;display:flex;justify-content:center;align-items:center;gap:8px}
.maintenance-modal{position:fixed;inset:0;z-index:1600;background:#0009;display:grid;place-items:center;padding:18px}
.maintenance-modal section{max-width:430px;background:var(--bg-panel);border-radius:12px;border:1px solid var(--border);padding:17px;color:var(--text)}
.maintenance-modal h3{margin:0}
.maintenance-modal p{line-height:1.6;color:var(--text-dim)}
.maintenance-modal button{background:var(--bg-input);border:1px solid var(--border);border-radius:8px;color:var(--text);font:inherit;cursor:pointer}
.maintenance-modal button:last-child{color:#ff9984}

.update-recovery-error { overflow-wrap: anywhere; }
.update-cache-maintenance { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 12px; }
.update-cache-clear-btn { flex: 0 0 auto; }
.page {
  padding-bottom: 20px;
}
.page-error {
  margin: 0 0 10px;
}
.card-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.card-header-row .card-title {
  margin: 0;
}
.body {
  font-size: 12px;
  line-height: 1.6;
  margin: 0 0 10px;
}
.err-bar {
  background: rgba(229, 72, 77, 0.12);
  border: 1px solid rgba(229, 72, 77, 0.4);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  padding: 8px 10px;
  font-size: 11px;
  margin-top: 10px;
  line-height: 1.4;
}
.tips {
  margin: 0;
  padding-left: 18px;
  font-size: 11px;
  line-height: 1.7;
}
.action-btn {
  width: 100%;
  border: none;
  border-radius: var(--radius-ctrl);
  padding: var(--btn-py) var(--btn-px);
  min-height: var(--btn-min-h);
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
  margin-bottom: 8px;
}
.action-btn.outline {
  background: transparent;
  color: var(--accent);
  border: 1px solid var(--accent);
}
.action-btn.outline:hover {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.action-btn:focus-visible {
  box-shadow: var(--focus-ring);
}
.fan-log-card {
  border-color: color-mix(in srgb, var(--accent) 28%, var(--border));
}
.fan-log-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 8px;
}
.fan-log-action {
  min-width: 0;
  min-height: var(--btn-min-h);
  padding: 0 8px;
  border: 1px solid #29384a;
  border-radius: var(--radius-ctrl);
  background: var(--bg-input);
  color: var(--text-dim);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.fan-log-action.enabled {
  border-color: #2ea6ff;
  background: #1269a3;
  color: #fff;
}
.fan-log-action:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--text);
}
.fan-log-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.fan-log-action:disabled {
  opacity: 0.55;
  cursor: default;
}
.fan-log-status {
  margin-top: 8px;
  margin-bottom: 0;
}
.bg-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.background-settings-card {
  border-color: color-mix(in srgb, var(--accent) 28%, var(--border));
}
.background-section-head {
  margin-bottom: 10px;
}
.background-kind {
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  border-radius: 999px;
}
.background-actions {
  margin-top: 2px;
}
.background-default-path {
  overflow-wrap: anywhere;
}
.bg-icon-btn {
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
  border-radius: var(--radius-ctrl);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.bg-icon-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
}
.bg-icon-btn.danger {
  border-color: color-mix(in srgb, var(--danger) 55%, transparent);
  background: color-mix(in srgb, var(--danger) 8%, transparent);
  color: #ff9ea1;
}
.bg-icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.bg-opacity-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 42px;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}
.bg-opacity-row.disabled {
  opacity: 0.45;
}
.bg-opacity-row input[type='range'] {
  width: 100%;
  accent-color: var(--accent);
  cursor: pointer;
}
.bg-opacity-row input[type='range']:disabled {
  cursor: not-allowed;
}
.bg-opacity-row output {
  text-align: right;
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}
.gp-toggles {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin: 4px 0 2px;
}
.mouse-backend-row {
  display: grid;
  grid-template-columns: 108px minmax(0, 1fr);
  align-items: center;
  gap: 9px;
  margin: 10px 0 6px;
}
.mouse-backend-label {
  color: var(--text);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.mouse-backend-control {
  position: relative;
  min-width: 0;
}
.mouse-backend-buttons {
  display: grid;
  grid-template-columns: 0.82fr 1.18fr;
  gap: 6px;
  padding: 3px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.035);
}
.mouse-backend-buttons button {
  min-width: 0;
  min-height: 30px;
  padding: 5px 7px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.mouse-backend-buttons button.active {
  border-color: color-mix(in srgb, var(--accent) 48%, transparent);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
}
.mouse-backend-buttons button:disabled {
  opacity: 0.55;
  cursor: default;
}
.mouse-backend-popover {
  position: absolute;
  z-index: 25;
  top: calc(100% + 7px);
  right: 0;
  width: min(360px, calc(100vw - 24px));
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, #f5b93d 58%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-card) 94%, #17120a);
  color: #ffd47a;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.42);
  font-size: 13px;
  line-height: 1.45;
}
.mouse-backend-popover > :deep(svg) {
  width: 18px;
  height: 18px;
}
.mouse-backend-popover > button {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
  cursor: pointer;
}

.mouse-pop-enter-active,
.mouse-pop-leave-active { transition: opacity 0.12s, transform 0.12s; }
.mouse-pop-enter-from,
.mouse-pop-leave-to { opacity: 0; transform: translateY(-3px); }
.gp-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  border-radius: 10px;
  padding: 9px 11px;
  cursor: pointer;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  transition: border-color 0.12s, background 0.12s, transform 0.08s;
}
.gp-toggle:active {
  transform: scale(0.98);
}
.gp-toggle.on {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: #cfe6ff;
}
.gp-toggle-state {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  color: var(--text-dim);
}
.gp-toggle.on .gp-toggle-state {
  background: var(--accent);
  color: #fff;
}
.gp-hint {
  font-size: 12px;
  color: var(--text-dim);
  margin: 4px 0 2px;
  line-height: 1.5;
}
.gp-key {
  font-size: 1.3em;
  color: #f5b93d;
  font-weight: 700;
}
.gp-hint-name {
  color: var(--accent);
}
.gp-toggle.sel,
.gp-toggle.focused {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent), 0 0 8px color-mix(in srgb, var(--accent) 40%, transparent);
}
.gp-toggle.on.sel,
.gp-toggle.on.focused {
  background: rgba(46, 166, 255, 0.2);
  color: #cfe6ff;
}
.gp-toggle.sel .gp-toggle-state,
.gp-toggle.focused .gp-toggle-state {
  background: var(--accent);
  color: #06203a;
}
.ac-sub {
  margin: 8px 0 6px;
}
.ac-sub code {
  background: rgba(255, 255, 255, 0.08);
  border-radius: 4px;
  padding: 1px 5px;
  font-size: 11px;
  color: var(--accent-2);
}
.ac-collapsed {
  margin: 8px 0 2px;
  opacity: 0.7;
}
.ac-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 4px;
}
.ac-row {
  display: flex;
  align-items: center;
  gap: 7px;
}
.ac-input {
  flex: 1 1 auto;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-ctrl);
  color: var(--text);
  font-size: 12px;
  padding: 8px 10px;
  outline: none;
  transition: border-color 0.12s, box-shadow 0.12s;
}
.ac-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.ac-input:disabled {
  opacity: 0.55;
}
.ac-del {
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(229, 72, 77, 0.1);
  color: #ff9ea1;
  border-radius: var(--radius-ctrl);
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
  transition: background 0.12s;
}
.ac-del:hover:not(:disabled) {
  background: rgba(229, 72, 77, 0.22);
}
.ac-del:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.ac-add {
  align-self: flex-start;
  border: 1px dashed rgba(46, 166, 255, 0.5);
  background: transparent;
  color: var(--accent);
  border-radius: var(--radius-ctrl);
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.12s;
}
.ac-add:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.ac-add:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.ac-name {
  color: var(--accent-2);
}
.upd-tag {
  font-size: 12px;
  color: var(--text-dim, #9aa4b2);
  line-height: 1.45;
}
.upd-tag.ok {
  color: #4ec98b;
}
.upd-tag.err {
  color: #ff9ea1;
}
.update-card {
  border-color: color-mix(in srgb, var(--accent) 26%, var(--border));
}
.update-version-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.update-accel-btn,
.version-badge {
  color: var(--accent);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  border-radius: var(--radius-ctrl);
  height: 32px;
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 10px;
  font-size: 12px;
  line-height: 1;
}
.version-badge {
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.update-main-row,
.update-available-head,
.update-progress-meta,
.update-progress-detail {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.update-main-row {
  margin-top: 10px;
}
.update-check-btn,
.update-install-btn,
.update-accel-btn {
  width: auto;
  margin: 0;
}
.update-accel-btn {
  color: var(--text-dim, #9aa4b2);
  border-color: color-mix(in srgb, var(--text-dim, #9aa4b2) 45%, transparent);
  margin-bottom: 0;
  font-weight: 700;
}
.update-accel-btn.active {
  color: #4ec98b;
  border-color: color-mix(in srgb, #4ec98b 55%, transparent);
}
.update-accel-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.update-available,
.update-progress-panel {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border));
  border-radius: var(--radius-card, 12px);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}
.upd-line {
  font-size: 13px;
  margin: 0 0 4px;
}
.upd-notes {
  white-space: pre-wrap;
  line-height: 1.5;
  margin: 0 0 10px;
  opacity: 0.85;
}
.upd-install {
  border-style: solid;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}
.update-progress-track {
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
}
.update-progress-track span {
  display: block;
  height: 100%;
  min-width: 2px;
  border-radius: inherit;
  background: var(--accent);
  transition: width 0.25s ease;
}
.update-progress-meta {
  margin-top: 8px;
  color: var(--text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.update-progress-detail {
  margin-top: 5px;
  color: var(--text-dim, #9aa4b2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
@media (max-width: 520px) {
  .update-main-row,
  .update-available-head {
    align-items: flex-start;
    flex-direction: column;
  }
  .update-check-btn,
  .update-install-btn {
    width: 100%;
  }
}

.modern-settings-page{min-width:0}.modern-settings-page :deep(.settings-section-panel){display:grid;gap:12px}.modern-settings-page :deep(.settings-section-heading){margin-bottom:0}.modern-settings-page :deep(.settings-section-panel>.card){padding:12px;background:var(--console-surface-alt);box-shadow:none}.modern-settings-page :deep(.settings-section-heading>span){display:none}
.window-placement-options{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.window-placement-options>button{min-height:40px;padding:7px;border:1px solid var(--console-line);border-radius:8px;background:var(--console-surface-alt);color:var(--text);font:inherit;font-size:14px;font-weight:650;cursor:pointer}.window-placement-options>button.active{background:var(--accent-surface);border-color:var(--accent-border);color:var(--accent)}
.background-choice-summary{display:flex;align-items:center;gap:10px;padding:10px;border:1px solid var(--console-line);border-radius:10px;background:var(--console-faint);min-width:0}.background-thumbnail{display:grid;place-items:center;width:62px;height:49px;flex:0 0 auto;border:1px solid var(--accent-border);border-radius:8px;background:var(--accent-surface);color:var(--accent);overflow:hidden}.background-thumbnail img{width:100%;height:100%;object-fit:cover}.background-choice-summary>div:nth-child(2){display:flex;flex:1;min-width:0;flex-direction:column;gap:5px}.background-choice-summary strong{font-size:14px;font-weight:650}.background-choice-summary>div:nth-child(2)>span{font-size:12px;color:var(--text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.background-active-state{font-size:12px;white-space:nowrap;color:var(--text-dim)}.background-active-state.active{color:var(--accent)}.modern-settings-page .background-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0 12px}.modern-settings-page .background-actions button{min-height:36px;font-size:14px}.background-tuning{display:grid;gap:12px;padding:12px 0;border-top:1px solid var(--console-line);border-bottom:1px solid var(--console-line)}.settings-option-list{display:grid;margin-top:8px}.settings-option-list :deep(.toggle-row){min-height:42px;padding:6px 0}.settings-option-list :deep(.toggle-row+.toggle-row){border-top:1px solid var(--console-line)}.background-feedback{font-size:12px;color:var(--text-dim);line-height:1.5;margin:6px 0 0}
.modern-settings-page .fan-log-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.modern-settings-page .fan-log-action{min-width:0;min-height:40px;padding:6px 5px;font-size:13px;white-space:nowrap}.modern-settings-page .support-settings-card .action-btn{margin:0;min-height:38px;font-size:14px;text-align:left;padding-left:12px}.modern-settings-page .support-settings-card{display:grid;gap:8px}.modern-settings-page .support-settings-card .card-title{margin:0}
.update-version-summary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border:1px solid var(--console-line);border-radius:10px;background:var(--console-faint);margin:10px 0}.update-version-summary>div{display:grid;gap:5px}.update-version-summary>div>span{font-size:12px;color:var(--text-dim)}.update-version-summary strong{font-size:23px;letter-spacing:.2px}.update-state-pill{font-size:12px;color:var(--text-dim);max-width:55%;text-align:right;overflow-wrap:anywhere}.update-state-pill.ready{color:var(--accent)}.modern-settings-page .update-main-row{display:grid;grid-template-columns:1fr}.modern-settings-page .update-check-btn{width:100%;margin:0;min-height:40px;font-size:14px}.modern-settings-page .update-version-actions .action-btn{margin:0;font-size:12px;min-height:32px}.update-background-option{border-top:1px solid var(--console-line);padding-top:12px;margin-top:12px}.update-background-option :deep(.toggle-row){padding:0}.update-feature-state{display:block;font-size:12px;color:var(--text-dim);margin-top:6px}
.modern-settings-page .fan-log-actions :deep(.diagnostic-log-delete-button){height:40px;min-height:40px;padding:6px 5px;font-size:13px}
.modern-settings-page .window-placement-options :deep(button),.modern-settings-page .fan-log-actions>button{height:40px;box-sizing:border-box}
</style>

<style scoped>
/* Settings preview uses the shared shell scale and removes repeated group spacing. */
.settings-density-preview :deep(.settings-section-panel){gap:12px;padding:12px;background:var(--console-surface)}
.settings-density-preview :deep(.settings-section-heading){padding:0 0 10px;margin:0;align-items:center}
.settings-density-preview :deep(.settings-section-heading h3){padding:0!important;margin:0!important;border:0!important;font-size:16px;line-height:1.35}
.settings-density-preview :deep(.settings-section-panel>.card){padding:0!important;margin:0!important;border:0!important;border-radius:0!important;background:transparent!important;box-shadow:none!important;backdrop-filter:none!important}
.settings-density-preview :deep(.settings-section-panel>.card+.card){border-top:1px solid var(--console-line)!important;padding-top:12px!important}
.settings-density-preview :deep(.card-title){margin:0 0 8px!important;padding:0!important;border:0!important;font-size:16px;line-height:1.35}
.settings-density-preview :deep(.card-header-row>.card-title){margin:0!important}
.settings-density-preview .window-position-settings{padding:12px!important}
.settings-density-preview .window-placement-options>button{height:36px;min-height:36px;font-size:14px;padding:5px 8px;box-sizing:border-box}
.settings-density-preview .background-choice-summary{padding:9px;gap:10px;border-radius:8px}
.settings-density-preview .background-thumbnail{width:52px;height:40px;border-radius:7px}
.settings-density-preview .background-actions{margin:9px 0 10px;gap:8px}
.settings-density-preview .background-actions>button{height:36px;min-height:36px;padding:6px 10px;font-size:14px}
.settings-density-preview .background-tuning{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:10px 0}
.settings-density-preview .background-tuning :deep(.slider){min-width:0;padding:4px 0}
.settings-density-preview .background-tuning :deep(.slider-head){gap:6px;min-width:0}
.settings-density-preview .background-tuning :deep(.slider-label){font-size:14px;line-height:1.4}
.settings-density-preview .background-tuning :deep(.slider-val){font-size:14px;flex:0 0 auto}
.settings-density-preview .settings-option-list{margin-top:4px}
.settings-density-preview .settings-option-list :deep(.toggle-row){min-height:40px;padding:4px 0!important;gap:10px;border-radius:0}
.settings-density-preview .settings-option-list :deep(.toggle-row+.toggle-row){border-top:1px solid var(--console-line)}
.settings-density-preview .fan-log-actions{gap:8px;margin-top:0}
.settings-density-preview .fan-log-actions>button,.settings-density-preview .fan-log-actions :deep(.diagnostic-log-delete-button){height:36px;min-height:36px;font-size:13px;padding:5px 6px}
.settings-density-preview .support-settings-card{gap:8px}
.settings-density-preview .support-settings-card .action-btn{min-height:38px;margin:0;font-size:14px;padding:6px 10px}
.feedback-link-group{display:grid;gap:8px;min-width:0;border-top:1px solid var(--console-line);padding-top:10px;margin-top:2px}
.feedback-link-title{margin:0;font-size:14px;font-weight:650;color:var(--text)}
.feedback-qq-btn{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:8px;align-items:center}
.feedback-qq-number{font-variant-numeric:tabular-nums;color:var(--text-dim)}
.feedback-link-error{margin:0}
.settings-density-preview .update-version-summary{padding:10px;gap:10px;margin:10px 0}
.settings-density-preview .update-main-row .update-check-btn{height:36px;min-height:36px;font-size:14px;padding:6px 10px}
.settings-density-preview .update-background-option{margin-top:10px;padding-top:10px}
.settings-density-preview .update-background-option :deep(.toggle-row){min-height:40px;padding:4px 0!important}
.settings-density-preview .update-feature-state{margin-top:3px}
</style>

<style scoped>
.settings-density-preview .window-placement-options{grid-template-columns:repeat(2,minmax(0,1fr))}
</style>

<style>

.modern-settings-page.settings-density-preview .settings-layout { --settings-gap:12px; }

.modern-settings-page.settings-density-preview .settings-layout .settings-section-tabs { margin-bottom:10px; gap:6px; }

.modern-settings-page.settings-density-preview .settings-layout .settings-section-tabs button { height:38px; min-height:38px; padding:5px 6px; font-size:14px; }

.modern-settings-page.settings-density-preview .settings-layout .settings-section-panel { padding:12px; gap:0; }

.modern-settings-page.settings-density-preview .settings-layout .settings-section-heading { display:none; }

.modern-settings-page.settings-density-preview .settings-layout .card { padding:0!important; margin:0!important; border:0!important; border-radius:0!important; background:transparent!important; box-shadow:none!important; backdrop-filter:none!important; min-width:0; }

.modern-settings-page.settings-density-preview .settings-layout .card-title { font-size:16px; line-height:1.4; }

.modern-settings-page.settings-density-preview .settings-layout .appearance-flow { display:grid; gap:12px; }

.modern-settings-page.settings-density-preview .settings-layout .appearance-flow>div { min-width:0; }

.modern-settings-page.settings-density-preview .settings-layout .setting-wallpaper { padding-top:12px; border-top:1px solid var(--console-line); }

.modern-settings-page.settings-density-preview .settings-layout .window-placement-options { gap:6px; margin:0; }

.modern-settings-page.settings-density-preview .settings-layout .window-placement-options>button { padding:5px 6px; }

.modern-settings-page.settings-density-preview .settings-layout .seg-btn { font-size:14px; min-height:36px; padding:5px 6px; }

.modern-settings-page.settings-density-preview .settings-layout .background-choice-summary { padding:8px; gap:9px; }

.modern-settings-page.settings-density-preview .settings-layout .background-thumbnail { width:44px; height:36px; }

.modern-settings-page.settings-density-preview .settings-layout .background-choice-summary strong { font-size:14px; line-height:1.4; }

.modern-settings-page.settings-density-preview .settings-layout .background-choice-summary>div:nth-child(2) { gap:3px; }

.modern-settings-page.settings-density-preview .settings-layout .background-actions { margin:8px 0; gap:8px; }

.modern-settings-page.settings-density-preview .settings-layout .background-tuning { padding:8px 0; gap:12px; border-top:0; }

.modern-settings-page.settings-density-preview .settings-layout .slider-label,
.modern-settings-page.settings-density-preview .settings-layout .slider-val,
.modern-settings-page.settings-density-preview .settings-layout .toggle-label { font-size:14px; }

.modern-settings-page.settings-density-preview .settings-layout .background-feedback { font-size:13px; line-height:1.5; margin:6px 0 0; overflow-wrap:anywhere; }

.modern-settings-page.settings-density-preview .settings-layout .settings-option-list { margin:0; }

.modern-settings-page.settings-density-preview .settings-layout .settings-option-list .toggle-row { min-height:40px; padding:4px 0!important; }

.modern-settings-page.settings-density-preview .settings-layout .device-flow { display:grid; gap:12px; }

.modern-settings-page.settings-density-preview .settings-layout .device-flow>.card { padding-top:12px!important; border-top:1px solid var(--console-line)!important; }

.modern-settings-page.settings-density-preview .settings-layout .device-flow .card-header-row { align-items:center; }

.modern-settings-page.settings-density-preview .settings-layout .device-flow .card-header-row .card-title { flex:1; line-height:1.45; }

.modern-settings-page.settings-density-preview .settings-layout .device-flow .card-header-row .toggle-row { min-height:36px; padding:0!important; }



.modern-settings-page.settings-density-preview .settings-layout .ac-sub { font-size:13px; line-height:1.6; margin:8px 0; }

.modern-settings-page.settings-density-preview .settings-layout .ac-list { gap:6px; }

.modern-settings-page.settings-density-preview .settings-layout .ac-input { min-height:34px; font-size:14px; }

.modern-settings-page.settings-density-preview .settings-layout .updates-flow { display:grid; gap:12px; }

.modern-settings-page.settings-density-preview .settings-layout .updates-flow>.card+.card { border-top:1px solid var(--console-line)!important; padding-top:12px!important; }

.modern-settings-page.settings-density-preview .settings-layout .update-version-summary { padding:9px; margin:9px 0; }

.modern-settings-page.settings-density-preview .settings-layout .update-background-option { margin-top:8px; padding-top:8px; }

.modern-settings-page.settings-density-preview .settings-layout .update-main-row { margin:0; }

.modern-settings-page.settings-density-preview .settings-layout .update-feature-state { font-size:13px; }

.modern-settings-page.settings-density-preview .settings-layout .support-settings-card { display:grid; gap:8px; }

.modern-settings-page.settings-density-preview .settings-layout .support-settings-card>.card-title { margin-bottom:0!important; }

.modern-settings-page.settings-density-preview .settings-layout .update-accel-btn { min-height:32px; font-size:13px; }


.modern-settings-page.settings-density-preview .settings-layout-b .settings-section-panel { padding:0; background:transparent; border:0; }

.modern-settings-page.settings-density-preview .settings-layout-b .appearance-flow { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }

.modern-settings-page.settings-density-preview .settings-layout-b .appearance-flow>div,
.modern-settings-page.settings-density-preview .settings-layout-b .device-flow>.card,
.modern-settings-page.settings-density-preview .settings-layout-b .diagnostics-flow,
.modern-settings-page.settings-density-preview .settings-layout-b .updates-flow>.card { padding:12px!important; border:1px solid var(--console-line)!important; border-radius:11px!important; background:var(--console-surface)!important; }

.modern-settings-page.settings-density-preview .settings-layout-b .diagnostics-flow { display:grid; gap:12px; }

.modern-settings-page.settings-density-preview .settings-layout-b .setting-wallpaper { grid-column:1/-1; }

.modern-settings-page.settings-density-preview .settings-layout-b .setting-position>.card,
.modern-settings-page.settings-density-preview .settings-layout-b .setting-color>.card { height:100%; display:flex; flex-direction:column; justify-content:space-between; }

.modern-settings-page.settings-density-preview .settings-layout-b .setting-position .window-placement-options,
.modern-settings-page.settings-density-preview .settings-layout-b .setting-color .seg-group { width:100%; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-settings-card { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:12px; align-items:start; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-settings-card>.card-title { grid-column:1/-1; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-choice-summary { grid-column:1; grid-row:2; min-height:84px; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-thumbnail { width:36px; height:36px; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-active-state { display:none; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-actions { grid-column:1; grid-row:3; margin:8px 0; grid-template-columns:1fr; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-tuning { grid-column:2; grid-row:2/4; grid-template-columns:1fr; padding:0; gap:14px; align-content:start; }

.modern-settings-page.settings-density-preview .settings-layout-b .settings-option-list { grid-column:1/-1; display:grid; grid-template-columns:1fr 1fr; gap:12px; border-top:1px solid var(--console-line); padding-top:6px; }

.modern-settings-page.settings-density-preview .settings-layout-b .settings-option-list .toggle-row { gap:5px; border:0; }

.modern-settings-page.settings-density-preview .settings-layout-b .settings-option-list .toggle-label { flex:1; line-height:1.45; }

.modern-settings-page.settings-density-preview .settings-layout-b .background-feedback { grid-column:1/-1; }

.modern-settings-page.settings-density-preview .settings-layout-b .updates-flow .update-card { display:grid; grid-template-columns:1fr auto; gap:8px 12px; }

.modern-settings-page.settings-density-preview .settings-layout-b .update-card>.card-header-row,
.modern-settings-page.settings-density-preview .settings-layout-b .update-background-option,
.modern-settings-page.settings-density-preview .settings-layout-b .update-available,
.modern-settings-page.settings-density-preview .settings-layout-b .update-progress-panel { grid-column:1/-1; }

.modern-settings-page.settings-density-preview .settings-layout-b .update-version-summary { grid-column:1; margin:0; }

.modern-settings-page.settings-density-preview .settings-layout-b .update-main-row { grid-column:2; display:flex; align-items:stretch; }

.modern-settings-page.settings-density-preview .settings-layout-b .update-check-btn { height:100%; min-height:36px; }




.modern-settings-page.settings-density-preview .settings-layout .background-settings-card { display:block; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-editor-layout { display:grid; grid-template-columns:minmax(0,1.04fr) minmax(0,1fr); gap:12px; align-items:start; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-preview-column,
.modern-settings-page.settings-density-preview .settings-layout .wallpaper-controls-column { min-width:0; }

.modern-settings-page.settings-density-preview .settings-layout .mini-preview-caption { display:block; padding-top:7px; font-size:13px; text-align:center; color:var(--text-dim); }

.modern-settings-page.settings-density-preview .settings-layout .background-choice-summary { display:block; padding:0; margin:0 0 8px; min-height:0; border:0; border-radius:0; background:transparent; }

.modern-settings-page.settings-density-preview .settings-layout .background-source-line { display:flex; gap:7px; align-items:center; min-width:0; }

.modern-settings-page.settings-density-preview .settings-layout .background-source-line>div { display:flex; flex:1; min-width:0; flex-direction:column; gap:3px; }

.modern-settings-page.settings-density-preview .settings-layout .background-source-line strong { font-size:14px; line-height:1.4; }

.modern-settings-page.settings-density-preview .settings-layout .background-source-line span { font-size:12px; color:var(--text-dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }

.modern-settings-page.settings-density-preview .settings-layout .background-actions { display:grid; grid-template-columns:1fr; gap:7px; margin:8px 0; }

.modern-settings-page.settings-density-preview .settings-layout .background-tuning { grid-template-columns:1fr; gap:7px; padding:8px 0; }

.modern-settings-page.settings-density-preview .settings-layout .settings-option-list { display:grid; grid-template-columns:1fr; gap:0; margin:4px 0 0; padding:0; border:0; }

.modern-settings-page.settings-density-preview .settings-layout .settings-option-list .toggle-row { gap:6px; border-top:0; }

.modern-settings-page.settings-density-preview .settings-layout .settings-option-list .toggle-row+.toggle-row { border-top:1px solid var(--console-line); }

.modern-settings-page.settings-density-preview .settings-layout .settings-option-list .toggle-text { min-width:0; flex:1; }

.modern-settings-page.settings-density-preview .settings-layout .background-feedback { margin:6px 0 0; }

.wallpaper-mini-shell .mini-wallpaper-media { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:0; pointer-events:none; }

.wallpaper-mini-shell .app-content { scrollbar-width:none; }

.wallpaper-mini-shell .app-content::-webkit-scrollbar { display:none; }



.modern-settings-page.settings-density-preview .settings-layout .wallpaper-editor-layout { grid-template-columns:repeat(2,minmax(0,1fr)); align-items:stretch; row-gap:12px; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-preview-column { display:flex; align-items:stretch; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-controls-column { display:flex; flex-direction:column; justify-content:space-between; gap:10px; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-controls-column .background-choice-summary { margin:0; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-controls-column .background-actions { margin:0; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-controls-column .background-tuning { flex:1; display:flex; flex-direction:column; justify-content:space-between; gap:10px; padding:0; border:0; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-controls-column .background-tuning .slider { padding:0; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-footer { grid-column:1/-1; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; margin:0; border-top:1px solid var(--console-line); padding-top:10px; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-footer .toggle-row { min-height:40px; margin:0; border:0!important; padding:0!important; }

.modern-settings-page.settings-density-preview .settings-layout .wallpaper-editor-layout>.background-feedback { grid-column:1/-1; margin:0; }



.modern-settings-page.settings-density-preview .settings-layout-b .setting-position>.card,
.modern-settings-page.settings-density-preview .settings-layout-b .setting-color>.card { display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:auto 36px; justify-content:stretch; align-content:space-between; gap:8px; }

.modern-settings-page.settings-density-preview .settings-layout-b .setting-position .card-title,
.modern-settings-page.settings-density-preview .settings-layout-b .setting-color .card-title { margin:0!important; }

.modern-settings-page.settings-density-preview .settings-layout .interface-color-settings .seg { min-height:36px; height:36px; flex-shrink:0; }

.modern-settings-page.settings-density-preview .settings-layout .interface-color-settings .seg-btn { height:36px!important; min-height:36px!important; max-height:36px; box-sizing:border-box; flex-shrink:0; }
</style>

<style>
.appearance-flow>.type-card{grid-column:1/-1;display:grid;gap:10px}
.appearance-flow>.type-card>.card-title{margin:0!important;display:flex;align-items:center;gap:8px}
.type-card b{color:var(--accent);font:700 16px Georgia}
.type-row{display:grid;grid-template-columns:30% minmax(0,1fr);align-items:center;gap:6px}
.type-row strong{font-size:14px;font-weight:600}
body .app-root .appearance-flow .type-row :is(.seg-btn,button){height:36px;min-width:0;padding:3px;font-size:14px}
.type-row .seg{width:100%}
.appearance-flow .type-row .seg.full .seg-btn{flex:1 1 auto;padding-inline:3px}
</style>

<style scoped>
.settings-console :deep(.settings-section-tabs .settings-section-icon){display:none}
.settings-console :deep(.settings-section-tabs button){white-space:nowrap}
.wall-ui button{font:inherit;color:inherit;cursor:pointer}

.wall-ui{display:grid;gap:12px;font-size:15px;color:var(--text)}
.modes,.speeds,.files,.options{display:grid;grid-auto-flow:column;grid-auto-columns:1fr}
.modes,.files,.options{gap:8px}
.modes button,.speeds button,.files button{background:#152130;border:1px solid #304052;border-radius:8px;min-height:40px;white-space:nowrap;padding:0 2px}
.wall-ui button[aria-pressed=true]{background:#10344f;border-color:var(--accent);color:var(--accent)}
.row{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}
.tune,.options .row{background:var(--console-surface,#111c28);border:1px solid #2a3949;border-radius:10px;padding:14px}
.tune{display:grid;gap:10px}
.speeds{width:70%}
.speeds button{min-height:34px;border-radius:0!important}
.speeds button:first-child{border-radius:8px 0 0 8px!important}
.speeds button:last-child{border-radius:0 8px 8px 0!important}
.wall-ui button:disabled{opacity:.5}
.wall-ui button:focus-visible{outline:2px solid var(--accent)}
.tune .options{border-top:1px solid #304052;padding-top:9px;gap:22px}
.tune .options .row{background:none;border:none;padding:0;min-height:30px}
.wall-ui:has(.source){gap:9px}
.tune:has(.source){gap:7px;padding:11px 14px}
.source button,.tune:has(.source) .files button{min-height:33px}

.wall-ui,.wall-ui:has(.source){gap:9px;grid-template-columns:minmax(0,1fr)}
.wall-ui .tune,.wall-ui .tune:has(.source){display:grid;gap:9px;padding:11px 13px}
.tune .rate{display:flex;align-items:center;justify-content:space-between}
.tune .ranges{display:grid;grid-auto-columns:minmax(0,1fr);grid-auto-flow:column;gap:18px}
.tune .options{padding-top:8px}
.tune .files button,.tune:has(.source) .files button{min-height:34px}
.local .tune{grid-template-columns:1.14fr 1fr}
.local .rate,.local .ranges,.local .options{grid-column:1/-1}
.local .files button{font-size:14px}
.local .files{gap:4px}
.wall-ui :deep(.wallpaper-preview-frame:not([data-expanded=true])){aspect-ratio:1.54}
.wall-ui:has(.files) :deep(.wallpaper-preview-frame:not([data-expanded=true])){aspect-ratio:1.85}
.wall-ui .shade-controls{gap:14px}
.shade-controls :deep(.slider){min-width:0}
.shade-controls :deep(.slider-head){white-space:nowrap}
.local .source{grid-template-columns: .9fr 1.3fr}
.usbip-settings-card:not(:has(.usbip-upgrade-status)){display:none!important}
.device-flow{margin-top:12px}
.modern-settings-page .release-box{display:grid;gap:10px}
.version-strip,.version-strip>div{display:flex;align-items:center;gap:12px}
.version-strip{justify-content:space-between;border-bottom:1px solid #2a3745;padding-bottom:12px}
.version-strip strong{font-size:23px}
.version-strip span{color:#5abaff;font-size:13px}
.modern-settings-page .release-box .action-btn{margin:0;min-height:37px}
.modern-settings-page .version-strip .action-btn{background:#155282;border-color:#2777af}

.modern-settings-page .release-box .version-strip>button{width:auto!important;flex:none!important;white-space:nowrap;gap:6px;padding-inline:16px!important}
.version-strip>div{flex:auto;min-width:0;flex-wrap:wrap;gap:5px 10px}.version-strip span{overflow-wrap:anywhere}
.release-box .action-btn{gap:6px}
.update-game-toast{position:fixed;z-index:1000;bottom:24px;left:50%;transform:translateX(-50%);width:max-content;max-width:85%;overflow-wrap:anywhere;pointer-events:none;padding:12px 18px;border-radius:12px;background:#202534;color:#fff;box-shadow:0 4px 18px #0004}

.modern-settings-page .settings-layout .maintain-box{padding:12px!important;border-radius:12px!important;background:#0d1621e6!important;border:1px solid #2a3542!important}

.release-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.release-actions button{display:flex;align-items:center;justify-content:center;gap:6px;height:40px;white-space:nowrap;font:inherit;font-size:14px;color:var(--text);padding:0 3px;border-radius:9px;border:1px solid #344456;background:#16212f;cursor:pointer}
.release-actions button[aria-pressed=true]{background:#13334e;color:#55bfff;border-color:var(--accent)}
.release-actions i{width:7px;height:7px;border:1px solid currentColor;border-radius:50%}
.release-actions [aria-pressed=true] i{background:currentColor}
.release-actions button:hover{border-color:var(--accent)}
.modern-settings-page.settings-density-preview .settings-layout .support-settings-card{gap:14px;padding:16px}
.support-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
.modern-settings-page.settings-density-preview .settings-layout .support-settings-card .action-btn{
 display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;justify-items:start;gap:8px;
 font-family:inherit;font-size:16px!important;font-weight:400!important;line-height:1.4;
 min-height:54px!important;height:auto!important;padding:8px 12px!important;white-space:nowrap;
 color:var(--text);border-radius:9px;background:var(--bg-input);border:1px solid var(--console-line);min-width:0}
.modern-settings-page.settings-density-preview .settings-layout .support-settings-card .feedback-qq-btn{grid-template-columns:minmax(0,1fr) auto auto;gap:12px}
.support-settings-card .action-btn>span:not(.inline-icon){font:inherit!important}
.support-settings-card .feedback-qq-number{color:#b6c8db;font-variant-numeric:tabular-nums!important}
.support-settings-card .out-arrow{color:#8ea8c2}
.support-links .inline-icon{color:var(--accent);font-size:18px}
.support-settings-card .feedback-link-group{gap:9px;margin:0;padding-top:12px}
.support-settings-card .feedback-link-title,.support-settings-card .card-title{font-size:17px!important;font-weight:600;line-height:1.4}
.modern-settings-page.settings-density-preview .settings-layout .support-settings-card .action-btn:is(:hover,:focus-visible,.focused){background:#13334e;border-color:var(--accent)}
.modern-settings-page.settings-density-preview .settings-layout-b .updates-flow .update-card.release-box{grid-template-columns:minmax(0,1fr);gap:10px}
.release-actions button:disabled{opacity:.55;cursor:default}
.release-actions button:focus-visible,.release-actions button.focused{border-color:var(--accent)}
</style>
