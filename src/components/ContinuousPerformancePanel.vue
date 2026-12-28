<script setup lang="ts">
import { captureKeyFeedbackAction, captureKeyFeedbackControlChange, captureKeyFeedbackPopupActivation, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope, type KeyFeedbackCue } from '@/bridge/keyFeedback';
// [AI:USER:PERFORMANCE] 调整参数→作用于当前编辑的AC/DC与公用/游戏专属范围；供电和游戏切换沿各自配置。
// 切自动/手动→使用对应设置；保存成功、已下发上限与实测功耗分别呈现，不能互当成功证明。
// 滑块先聚焦、按A再编辑；取消不误提交。UI最低1280×720/1280×800，具体执行读 bridge/performanceSchedule.ts。
import GameProfileRemoveDialog from './GameProfileRemoveDialog.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { isNativeRuntime } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { gamepadTargetInCurrentLayer, isControlAvailable } from '@/gamepad/controlScope';
import { tryAcquireQuickAction } from '@/bridge/quickActionLock';
import GameProfileModeBanner from '@/components/GameProfileModeBanner.vue';
import { computed, nextTick, onActivated, onMounted, onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import Slider from './Slider.vue';
import SwitchControl from './SwitchControl.vue';
import {isNavigationFailure,useRouter} from 'vue-router';
import {undervoltState as uv,undervoltLabel,undervoltAvailable,useUndervoltPresentation,toggleUndervolt} from '@/bridge/undervoltRuntime';
import {ccdState as ccd,ccdAvailable,ccdOptions,retryCurrentCcd as retryCcd,watchCcdSettingsTopology,selectCcdMode,recordCcdVisibility} from '@/bridge/ccdRuntime';
const uvRouter=useRouter();
const quickAction=ref<'uv'|'ccd'>('uv');
async function changeCcd(value: number | string, accepted: () => void) {
  const ticket = epoch;
  const current = () => alive && ticket === epoch && showCcd.value && !props.readonlyPreview;
  if (!current() || contextInvalidated || saving.value || editingInput || removalBusy.value) return;
  quickAction.value = 'ccd';
  saving.value = savingChoice.value = true;
  let applied: boolean;
  try { applied = await selectCcdMode(value, current); }
  finally { finishSave(); }
  if (applied && current()) accepted();
  if (current()) void nextTick(() => panelElement.value?.querySelector('.save-note')?.scrollIntoView({block:'nearest'}));
}
let openingUvSettings = false;
async function openUvSettings(event: MouseEvent) {
  const source = event.currentTarget;
  if (openingUvSettings || !(source instanceof HTMLButtonElement) || !isControlAvailable(source) ||
      !gamepadTargetInCurrentLayer(source)) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const destination = '/settings?section=device';
  openingUvSettings = true;
  try {
    const failure = await uvRouter.push(destination);
    if (!origin || isNavigationFailure(failure)) return;
    const arrived = uvRouter.currentRoute.value;
    if (arrived.fullPath !== destination || arrived.redirectedFrom) return;
    await nextTick();
    if (uvRouter.currentRoute.value !== arrived) return;
    // The source is removed; the selected destination now owns the confirmation.
    const target = document.querySelector<HTMLButtonElement>('.settings-console [data-settings-section="device"][aria-pressed="true"]');
    if (target && isControlAvailable(target) && gamepadTargetInCurrentLayer(target)) sendKeyFeedback('DefaultOk', target, origin);
  } catch {
    // Navigation can fail while loading the destination component.
  } finally {
    openingUvSettings = false;
  }
}
async function toggleUv(event: MouseEvent) {
  if (awaitingPerformanceOwner.value) return;
  const feedback = captureKeyFeedbackAction(event, uv.enabled ? 'ToggleOff' : 'ToggleOn');
  quickAction.value = 'uv';
  if (await toggleUndervolt()) feedback?.();
  nextTick(() => panelElement.value?.querySelector('.save-note')?.scrollIntoView({ block: 'nearest' }));
}


import { EDIT_LARGE_STEP, EDIT_REPEAT_BASE_MS, PERFORMANCE_EDIT_REPEAT_RATE, SAVING_LEVEL_EDIT_REPEAT_RATE } from '@/gamepad/sliderRepeat';
import type { PerformancePanelSource } from '@/bridge/performancePanelSource';
import Dropdown from './Dropdown.vue';
import AppIcon from './AppIcon.vue';
import { powerSourceMode } from '@/bridge/powerSource';
import { prefs as summaryAppearance } from '@/locale/render';
import { subscribeMonitorTdpState } from '@/bridge/monitorAppliedTdp';
import { subscribePolicyGameReadiness, subscribePolicyGameStatus } from '@/bridge/gamePolicyTarget';
import { getContinuousPerformanceSnapshot, updateContinuousPerformanceControls,
  allowsGameCustomAutoMemory, loadGameCustomConfig, removeGameCustomProfile, restorePerformanceScheduleIfConfigured,
  subscribeFloatProtection, type FloatProtectionStatus,
  type GameCustomProfileTarget, type ContinuousPerformanceSnapshot, onPerformanceScheduleChanged, onGameCustomConfigChanged } from '@/bridge/performanceSchedule';
import { onFrameRatesChanged, frameRateSetting, FRAME_RATE_CEILINGS,
  type FrameRatePair, type FrameRateSetting } from '@/bridge/frameRateLimits';
import { CONTROL_CORE_OPTIONS, CONTROL_POWER_SCHEMES, SAVING_LEVELS, SAVING_RULES, automaticCpuControls, floatProtectionAvailable, manualCpuMinimum, patchContinuousBank, continuousPerformanceSaveNotice, continuousPerformanceDataNotice,
  type ControlSide, type ManualPowerScheme, type ContinuousSideControls, type ContinuousSidePatch } from '@/bridge/performanceControls';
const props = withDefaults(defineProps<{ scope?: 'global' | 'dedicated' | 'effective'; summaryOnly?: boolean; showSimulation?: boolean; panelSource?: PerformancePanelSource; readonlyPreview?: boolean }>(), { scope: 'global', summaryOnly: false, showSimulation: false });
const emit = defineEmits<{ (e: 'simulation', origin: KeyFeedbackScope | null): void; (e: 'changed'): void }>();
function requestSimulation(event: MouseEvent) {
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement) || !isControlAvailable(target) || !gamepadTargetInCurrentLayer(target)) return;
  emit('simulation', captureKeyFeedbackPopupActivation(event));
}
const showUv=computed(()=>!props.summaryOnly&&!props.panelSource&&props.scope!=='dedicated');
const showCcd=computed(()=>showUv.value && snapshot.value?.hybrid===false && ccdAvailable.value);
const quickNotice=computed(()=>quickAction.value==='ccd'?(showCcd.value?ccd.notice:''):(showUv.value?uv.notice:''));
useUndervoltPresentation(()=>showUv.value);
const ccdPanelActive = ref(false);
watch(() => ccdPanelActive.value && showUv.value, (visible, _, cleanup) => {
  if (visible) cleanup(watchCcdSettingsTopology('performance'));
}, { flush: 'sync' });
onMounted(() => { ccdPanelActive.value = true; });
onActivated(() => { ccdPanelActive.value = true; });
onDeactivated(() => { ccdPanelActive.value = false; });
const nativeLayout = computed(() => !props.panelSource || props.panelSource.nativeLayout === true);
const snapshot = ref<ContinuousPerformanceSnapshot | null>(null), draft = ref<ContinuousSideControls | null>(null);
watch([showCcd, () => snapshot.value?.hybrid, () => ccd.capability], () => {
  if (showUv.value && snapshot.value) recordCcdVisibility({scope:props.scope,hybrid:snapshot.value.hybrid,visible:showCcd.value});
}, {flush:'post'});
const frames = ref<FrameRatePair | null>(null), frame = ref<FrameRateSetting | null>(null);
watch(draft, value => { if (value && snapshot.value) props.panelSource?.preview?.(JSON.parse(JSON.stringify(value)), {...snapshot.value.identity}); }, {deep:true,flush:'sync'});
const panelElement=ref<HTMLElement|null>(null);
const removal = ref<{target:GameCustomProfileTarget;gameName:string;revision:string;exclude:boolean;feedbackOrigin:KeyFeedbackScope|null;power:ReturnType<typeof captureSharedPowerPublicationPermit>}|null>(null);
const removalError = ref(''), removalBusy = ref(false);
let removalActive = true, removalPresentation = 0;
const removalCurrent = (presentation: number) => alive && removalActive && presentation === removalPresentation;
function restoreRemovalFocus(presentation: number, selector: string) {
  void nextTick(() => {
    if (!removalCurrent(presentation) || removal.value || document.activeElement !== document.body) return;
    const target = panelElement.value?.querySelector<HTMLElement>(selector);
    if (target && isControlAvailable(target) && gamepadTargetInCurrentLayer(target)) focusGamepadElement(target);
  });
}
async function requestRemoval(event: MouseEvent) {
  if (!removalActive || awaitingPerformanceOwner.value || props.summaryOnly || props.readonlyPreview || saving.value || removal.value || removalBusy.value || snapshot.value?.identity.scope !== 'dedicated') return;
  const opener = event.currentTarget as HTMLElement;
  if (!isControlAvailable(opener) || !gamepadTargetInCurrentLayer(opener)) return;
  const power = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !power) return;
  const presentation = ++removalPresentation;
  const ownsRequest = () => power?.current() !== false && removalCurrent(presentation) && !props.readonlyPreview && !!panelElement.value &&
    isControlAvailable(panelElement.value) && gamepadTargetInCurrentLayer(opener);
  const identity = {...snapshot.value.identity}, gameName = snapshot.value.gameName || identity.exe;
  const feedbackOrigin = captureKeyFeedbackPopupActivation(event);
  removalBusy.value = true; note.value = '';
  try {
    const config = await loadGameCustomConfig('read-only');
    const current = snapshot.value?.identity, entry = config.entries[identity.exe];
    if (!ownsRequest()) return;
    if (!current || current.scope !== 'dedicated' || current.exe !== identity.exe || current.pid !== identity.pid ||
        current.processCreated !== identity.processCreated || current.path !== identity.path ||
        current.identityGeneration !== identity.identityGeneration || current.generation !== identity.generation || !entry)
      throw new Error('当前游戏已变化，请重新打开专属配置');
    removalError.value = '';
    removal.value = {target:identity,gameName,power,revision:JSON.stringify([entry,config.rtss[identity.exe]]),
      exclude:allowsGameCustomAutoMemory(config,identity.exe),feedbackOrigin};
  } catch(error) { if(ownsRequest()) note.value = (error as Error).message; }
  finally { removalBusy.value = false; }
}
function cancelRemoval() {
  if (!removalActive || removalBusy.value || !removal.value) return;
  removal.value = null;
  restoreRemovalFocus(++removalPresentation, '[data-performance-remove]');
}
async function confirmRemoval(accepted: () => boolean) {
  if(!removalActive || awaitingPerformanceOwner.value || props.summaryOnly || props.readonlyPreview)return;
  const request=removal.value;if(!request || removalBusy.value)return;
  const presentation = removalPresentation;
  if (isNativeRuntime && !request.power?.current()) { cancelRemoval(); return; }
  const release=tryAcquireQuickAction('performance-profile-remove');
  if(!release){removalError.value='已有其它快捷操作正在执行，请稍候';return;}
  removalBusy.value=true;removalError.value='';let deleted=false, returnFocus=false;
  try {
    await removeGameCustomProfile(request.target, request.revision, request.power, request.exclude);
    deleted = true;
    if (removalCurrent(presentation) && removal.value === request) {
      returnFocus = request.power?.current() !== false && accepted();
      removal.value = null;
    }
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    await restorePerformanceScheduleIfConfigured(undefined, {ownsPowerRequest: request.power?.current});
    if (request.power?.current() === false) throw new Error('电源状态已变化，等待唤醒调度');
    if(removalCurrent(presentation))note.value=`已删除 ${request.gameName} 专属预设，恢复公用设置`;
  } catch(error) {
    if(removalCurrent(presentation)){if(deleted)note.value=`专属预设已删除，恢复公用调度未完成：${(error as Error).message}`;else removalError.value=(error as Error).message;}
  } finally {
    removalBusy.value=false;release();
    if (deleted && removalCurrent(presentation)) {
      await load(true);
      if (removalCurrent(presentation)) {
        if (returnFocus) restoreRemovalFocus(presentation, '.control-modes button');
        emit('changed');
      }
    }
  }
}
const gameTargetPending = ref(false);
const awaitingPerformanceOwner = ref(false);
const snapshotIsPreview = ref(false);
const waitingForPerformancePower = ref(false);
const performanceReadFailed = ref(false);
let performanceReadRetry: ReturnType<typeof setTimeout> | undefined;
const note = ref(''), saving = ref(false), savingChoice = ref(false), editSide = ref<ControlSide | null>(null);
// Reads, saves and the local edit have separate revisions. A late read/ACK
// may update the saved identity, but must not replace a newer slider draft.
let epoch = 0, readEpoch = 0, draftRevision = 0, alive = true;
type PanelPowerPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
let pending: { patch: ContinuousSidePatch; power: PanelPowerPermit | null } | null = null;
let writingScheme: ManualPowerScheme | undefined;
let activeCommit: object | undefined;
let observedPowerPublication: string | null | undefined;
let editingInput: HTMLInputElement | null = null, refreshPending = false, contextInvalidated = false;
const usesNativePerformancePower = () => isNativeRuntime && !props.panelSource;
const tracksEffectiveOwner = () => props.scope === 'effective' && usesNativePerformancePower() && !props.readonlyPreview;
function performanceSliderEditScope() {
  const power = captureSharedPowerPublicationPermit();
  return power && !contextInvalidated ? `${epoch}:${power.operationKey}:${power.wire.powerPublicationRevision}` : undefined;
}
const performanceSliderRepeat = computed(() => ({ accelerate: true, repeatIntervalMs: EDIT_REPEAT_BASE_MS, repeatRatePercent: PERFORMANCE_EDIT_REPEAT_RATE, disabled: savingChoice.value,
  editScope: usesNativePerformancePower() ? performanceSliderEditScope : undefined }));
const stops: (() => void)[] = [];
const side = computed(() => snapshot.value?.side || null);
const actualSide = computed(() => snapshot.value?.actualSide ?? powerSourceMode.value ?? snapshot.value?.side);
const color = computed(() => side.value === 'dc' ? 'dc' : 'accent');
const minimum = computed(() => snapshot.value?.hardwareMinimum ?? 1);
const maximum = computed(() => Math.min(150, snapshot.value?.hardwareMaximum ?? 150));
const runtimeTdp = ref<{mode: string | null; watts: number | null} | null>(null);
const autoSummary = computed(() => !props.panelSource && !props.summaryOnly && draft.value?.mode === 'auto');
const tdpWriteFailed = ref<ControlSide | null>(null);
const tdpBadge = computed(() => {
  const bank = draft.value, ack = runtimeTdp.value;
  if (!bank || bank.tdpValid === false || !snapshot.value?.configured || !side.value) return { label: '待确认' };
  if (side.value !== actualSide.value) return { label: '仅保存' };
  if (tdpWriteFailed.value === side.value) return { label: '写入失败', failed: true };
  if (ack?.mode !== side.value || ack.watts === null || !Number.isFinite(ack.watts) || ack.watts < 2) return { label: '待确认' };
  const fixed = targetTdp.value >= bank.tdp && ack.watts === bank.tdp;
  return { label: fixed ? '已写入' : '已写', watts: fixed ? null : ack.watts, ok: true };
});
const statusNotice = computed(() => {
  const data = !props.panelSource && snapshot.value ? continuousPerformanceDataNotice(snapshot.value, runtimeTdp.value, autoSummary.value) : '';
  return [note.value, data].filter(Boolean).join('；');
});
const coreMaximum = computed(() => Math.max(0, Math.min(draft.value?.tdp ?? 0, maximum.value)));
// Slider range only; keep saved coreSplit and the high-power interval intact.
const coreSliderMaximum = computed(() => Math.min(25, coreMaximum.value));
const coreSliderDisplay = computed(() => Math.min(draft.value?.auto.coreSplit ?? 0, coreSliderMaximum.value));
const coreDisplay = computed(() => Math.min(draft.value?.auto.coreSplit ?? 0, coreMaximum.value));
const coreRuntime = computed(() => props.panelSource || side.value !== actualSide.value || runtimeTdp.value?.mode !== actualSide.value ? null : runtimeTdp.value?.watts ?? null);
const powerScheme = computed(() => snapshot.value?.powerScheme ?? 'yeman');
const cpuManaged = computed(() => draft.value?.mode !== 'manual' || powerScheme.value === 'yeman');
const cpu = computed(() => draft.value ? automaticCpuControls(draft.value) : null);
const minimumState = computed(() => draft.value ? manualCpuMinimum(draft.value) : 0);
const ceilingOptions = computed(() => [...new Set([16, 30, 45, 55, 120, 150, draft.value?.tdpCeiling || 45, maximum.value])]
  .sort((a,b) => a-b).filter(v => v >= minimum.value && v <= maximum.value).map(value => ({value, label: `最大 ${value} W`})));
const frameOptions = FRAME_RATE_CEILINGS.map(value => ({value, label: value === 0 ? '关闭锁帧' : `${value} FPS`}));
const fixedCpu = computed(() => autoSummary.value && !!cpu.value && cpu.value.minMHz === cpu.value.maxMHz);
const autoFrequency = computed(() => !cpu.value ? '' : fixedCpu.value ? `${(cpu.value.maxMHz/1000).toFixed(1)} GHz` : cpu.value.maxMHz === 0 ? `${(cpu.value.minMHz/1000).toFixed(1)} GHz–不限` : `${(cpu.value.minMHz/1000).toFixed(1)}–${(cpu.value.maxMHz/1000).toFixed(1)} GHz`);
function merge(a: ContinuousSidePatch | null, b: ContinuousSidePatch): ContinuousSidePatch {
  return { ...a, ...b, ...(a?.auto || b.auto ? { auto: { ...a?.auto, ...b.auto } } : {}), ...(a?.manual || b.manual ? { manual: { ...a?.manual, ...b.manual } } : {}) };
}
function cancelPerformanceReadRetry() {
  clearTimeout(performanceReadRetry);
  performanceReadRetry = undefined;
}
function invalidateDraft() {
  cancelPerformanceReadRetry();
  const input = editingInput;
  epoch++; readEpoch++; draftRevision++; pending = null; editingInput = null;
  contextInvalidated = true;
  window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { detail: { panel: panelElement.value, input } }));
}
function flushRefresh() {
  if (alive && refreshPending && !editingInput && !saving.value) void load();
}
function finishSave() {
  writingScheme = undefined;
  savingChoice.value = saving.value = false;
  flushRefresh();
}
function lockEffectiveOwner(keepPreview = false) {
  awaitingPerformanceOwner.value = true;
  performanceReadFailed.value = false;
  if (!keepPreview) snapshotIsPreview.value = false;
  ++removalPresentation;
  removal.value = null;
  // Epoch checks retire the UI receipt. The existing write owner still owns
  // any storage/IPC operation that was already submitted.
  invalidateDraft();
  refreshPending = false;
  if (activeCommit) {
    activeCommit = undefined;
    finishSave();
  }
}
function onPerformancePowerChanged() {
  const power = captureSharedPowerPublicationPermit();
  const publication = power ? `${power.operationKey}:${power.wire.powerPublicationRevision}` : null;
  if (publication === observedPowerPublication) return;
  observedPowerPublication = publication;
  if (tracksEffectiveOwner()) {
    waitingForPerformancePower.value = !power;
    lockEffectiveOwner();
    note.value = '';
    if (power) void load();
    return;
  }
  invalidateDraft();
  note.value = '';
  refreshPending = false;
  if (activeCommit) {
    activeCommit = undefined;
    finishSave();
  }
  if (power) void load();
}
function cancelActiveDraft() {
  if (editingInput) void load(true);
}
function beginSliderEdit(event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.type !== 'range' || editingInput === input) return;
  editingInput = input; draftRevision++;
}
function endSliderEdit(event: Event) {
  if (editingInput !== event.target) return;
  editingInput = null;
  // Slider emits its commit synchronously after edit-end. Let it acquire the
  // save guard before a deferred status refresh can read the old setting.
  void nextTick(flushRefresh);
}
function sameEditContext(a: ContinuousPerformanceSnapshot['identity'], b: ContinuousPerformanceSnapshot['identity']) {
  return a.scope === b.scope && a.followEffective === b.followEffective && a.side === b.side && a.actualSide === b.actualSide &&
    a.exe === b.exe && a.pid === b.pid && a.processCreated === b.processCreated &&
    a.path === b.path && a.identityGeneration === b.identityGeneration && a.generation === b.generation;
}
async function load(force = false, checkContext = false, retry = false) {
  if (!alive) return;
  if (force) invalidateDraft();
  const power = usesNativePerformancePower() ? captureSharedPowerPublicationPermit() : null;
  if (usesNativePerformancePower() && !power) return;
  if ((editingInput || saving.value) && !checkContext) { refreshPending = true; return; }
  const preview = props.scope === 'effective' && gameTargetPending.value;
  if (preview) awaitingPerformanceOwner.value = true;
  cancelPerformanceReadRetry();
  performanceReadFailed.value = false;
  const ticket = ++readEpoch, context = epoch, revision = draftRevision;
  const readIsCurrent = () => alive && ticket === readEpoch && context === epoch && power?.current() !== false;
  refreshPending = false;
  try {
    const side = editSide.value ?? undefined;
    const value = await (props.panelSource ? props.panelSource.read(side)
      : preview ? getContinuousPerformanceSnapshot('global', side, undefined, 'read-only', undefined, undefined, 'global-preview')
      : getContinuousPerformanceSnapshot(props.scope, side, undefined, power ? 'read-only' : 'ensure', undefined, undefined, 'observe'));
    if (!readIsCurrent()) return;
    // The writer publishes before returning its receipt. Its own scheme
    // notification is not an external context switch.
    const schemeChanged = snapshot.value && (snapshot.value.powerScheme ?? 'yeman') !== (value.powerScheme ?? 'yeman');
    if (snapshot.value && (!sameEditContext(snapshot.value.identity, value.identity) ||
        (schemeChanged && (!saving.value || writingScheme !== value.powerScheme)))) {
      invalidateDraft();
      if (saving.value) { refreshPending = true; return; }
    } else if (editingInput || saving.value || revision !== draftRevision) { refreshPending = true; return; }
    snapshot.value = value; draft.value = value.bank ? structuredClone(value.bank) : null;
    frames.value = structuredClone(value.frameRates);
    frame.value = value.side ? { ...frames.value[value.side] } : null;
    snapshotIsPreview.value = preview;
    contextInvalidated = preview;
    if (!preview && awaitingPerformanceOwner.value) {
      awaitingPerformanceOwner.value = false;
      note.value = '';
    }
  } catch (error) {
    if (!readIsCurrent()) return;
    if (!tracksEffectiveOwner()) {
      note.value = (error as Error).message;
      return;
    }
    if (!retry) {
      performanceReadRetry = setTimeout(() => {
        performanceReadRetry = undefined;
        if (readIsCurrent()) void load(false, false, true);
      }, 350);
    } else {
      performanceReadFailed.value = true;
    }
  }
}
function change(patch: ContinuousSidePatch) {
  if (props.summaryOnly || props.readonlyPreview || contextInvalidated || savingChoice.value || (!cpuManaged.value && (patch.manual || patch.auto))) return;
  if (!snapshot.value?.side || !draft.value) return;
  draftRevision++;
  draft.value = patchContinuousBank(draft.value, patch, snapshot.value.side, powerScheme.value);
}
function changeFrame(value: number) {
  if (props.summaryOnly || props.readonlyPreview || contextInvalidated || savingChoice.value || !frame.value) return;
  draftRevision++; frame.value.fps = value;
}
type ChoiceMatch = (value: ContinuousPerformanceSnapshot) => boolean;
async function commit(patch: ContinuousSidePatch, matches?: ChoiceMatch): Promise<boolean> {
  if (props.summaryOnly || props.readonlyPreview || contextInvalidated || (!cpuManaged.value && (patch.manual || patch.auto))) return false;
  if (removalBusy.value || savingChoice.value || !snapshot.value?.side || !draft.value || (matches && (saving.value || editingInput))) return false;
  const power = usesNativePerformancePower() ? captureSharedPowerPublicationPermit() : null;
  if (usesNativePerformancePower() && !power) {
    note.value = '电源状态已变化，请重新操作';
    await load(true);
    return false;
  }
  // A discrete selection belongs to one write, never to a merged slider edit.
  // Leave the selection alone until its own receipt arrives.
  if (!matches) change(patch);
  pending = { patch: merge(pending && (!pending.power || pending.power.current()) ? pending.patch : null, patch), power };
  if (saving.value) return false;
  const submission = {};
  activeCommit = submission;
  saving.value = true; savingChoice.value = !!matches;
  const ticket = epoch; note.value = ''; let savedNotice = '';
  let confirmed = false;
  try {
    while (pending && alive && ticket === epoch) {
      const submitted = pending, revision = draftRevision, identity = snapshot.value!.identity; pending = null;
      // Once the protected bank is committed, closing the editor must not
      // revoke its resident return steps. Power and policy checks still apply.
      let handedOff = false;
      const admit = () => (handedOff || alive && ticket === epoch) && (!submitted.power || submitted.power.current());
      if (!admit()) throw Error('电源状态已变化，请重新操作');
      const owner = submitted.power && { scope: submitted.power.wire.powerScope, publication: submitted.power.wire.powerPublicationRevision,
        key: submitted.power.operationKey, current: submitted.power.current };
      writingScheme = submitted.patch.powerScheme;
      const next = await (props.panelSource ? props.panelSource.commit(identity, submitted.patch) :
        updateContinuousPerformanceControls(identity, submitted.patch, admit, undefined, owner ?? undefined));
      handedOff = !props.panelSource && next.bank?.mode === 'auto' && next.bank.auto.floatProtection === true;
      if (!alive || ticket !== epoch) return false;
      if (!admit()) { await load(true); return false; }
      if (!sameEditContext(identity, next.identity)) { await load(true); return false; }
      if (writingScheme !== undefined) { ++readEpoch; refreshPending = true; }
      snapshot.value = next;
      savedNotice = continuousPerformanceSaveNotice(next, autoSummary.value && next.bank?.mode === 'auto');
      if (autoSummary.value && next.bank?.mode === 'auto' && savedNotice === '设置已保存' &&
          (next.tdpWriteReceipt?.ok || submitted.patch.auto?.floatProtection !== undefined)) savedNotice = '';
      // Keep the next edit exactly where the user moved it, while retaining
      // the new saved identity for its eventual compare-and-save.
      if (revision === draftRevision && !editingInput) {
        draft.value = next.bank ? structuredClone(next.bank) : null;
        frames.value = structuredClone(next.frameRates);
        frame.value = next.side ? { ...frames.value[next.side] } : null;
      }
      emit('changed');
      if (matches && !confirmed) {
        if (!matches(next)) {
          note.value = '性能设置保存回读不一致';
          await load(true);
          return false;
        }
        confirmed = true;
      }
    }
    note.value = props.panelSource ? '' : autoSummary.value ? savedNotice : savedNotice || '设置已保存';
    return confirmed && alive && ticket === epoch && !!snapshot.value && !!matches?.(snapshot.value);
  } catch (error) {
    if (alive && ticket === epoch) { note.value = (error as Error).message; await load(true); }
    return false;
  } finally {
    if (activeCommit === submission) {
      activeCommit = undefined;
      finishSave();
    }
  }
}
function saveFrame(value: number) {
  if (frame.value) return commit({frameRate:frameRateSetting({...frame.value,fps:value})});
}
async function commitChoice(patch: ContinuousSidePatch, matches: ChoiceMatch, accepted: () => void) {
  const ticket = epoch;
  if (await commit(patch, matches) && alive && epoch === ticket) accepted();
}
function tdpCeiling(value: string | number, accepted: () => void) {
  if (!ceilingOptions.value.some(option => option.value === value)) return;
  const watts = Number(value);
  return commitChoice({tdpCeiling:watts, tdp:watts}, next => next.bank?.tdpCeiling === watts && next.bank.tdp === watts, accepted);
}
function frameCeiling(value: string | number, accepted: () => void) {
  if (!frame.value || !frameOptions.some(option => option.value === value)) return;
  const max = Number(value), prior = frame.value;
  const requested = frameRateSetting(max === 0 ? { fps: 0, ceiling: 0, lastFps: prior.fps || prior.lastFps } :
    { fps: max, ceiling: max, lastFps: max });
  return commitChoice({frameRate:requested}, next => {
    const saved = next.side && next.frameRates[next.side];
    return !!saved && saved.ceiling === requested.ceiling && saved.fps === requested.fps && saved.lastFps === requested.lastFps;
  }, accepted);
}
function coreChoice(field: 'coreLow' | 'coreHigh' | 'coreMode', value: string | number, accepted: () => void) {
  const choice = CONTROL_CORE_OPTIONS.find(option => option.value === value)?.value;
  if (!choice || !snapshot.value?.hybrid) return;
  return field === 'coreMode'
    ? commitChoice({manual:{coreMode:choice}}, next => next.bank?.manual.coreMode === choice, accepted)
    : commitChoice({auto:{[field]:choice}}, next => next.bank?.auto[field] === choice, accepted);
}
function savingLevel(value: number) { void commit({ auto: { saving: SAVING_LEVELS[Math.max(0, Math.min(4, value))] } }); }
function selectSide(value: ControlSide) { if (props.summaryOnly || props.readonlyPreview || saving.value) return; editSide.value = value; note.value = ''; return load(true); }
function buttonChoice(event: MouseEvent, cue: KeyFeedbackCue, patch: ContinuousSidePatch, matches: ChoiceMatch, resumeUnchanged = false) {
  const target = event.currentTarget as HTMLElement;
  const finish = captureKeyFeedbackControlChange(event);
  if (!finish) return;
  const ticket = epoch;
  if (snapshot.value && matches(snapshot.value)) {
    // A valid same-mode action may resume scheduling, but is not a title switch.
    if (resumeUnchanged && !saving.value) return commit(patch);
    return;
  }
  return commitChoice(patch, matches, () => {
    void nextTick(() => {
      if (!alive || ticket !== epoch || !target.isConnected || !isControlAvailable(target) || !snapshot.value || !matches(snapshot.value)) return;
      finish(cue);
    });
  });
}
function selectMode(value: 'auto' | 'manual', event: MouseEvent) {
  return buttonChoice(event, 'InnerTabs', {mode:value}, next => next.bank?.mode === value, true);
}
function selectPowerScheme(value: ManualPowerScheme, event: MouseEvent) {
  return buttonChoice(event, 'DefaultOk', {powerScheme:value}, next => next.powerScheme === value);
}
function selectPowerSide(value: ControlSide, event: MouseEvent) {
  return feedbackOnChange(event, 'InnerTabs', value, () => side.value, () => selectSide(value));
}
const protectionEnabled = computed(() => draft.value?.auto.floatProtection === true);
const protectionPrerequisite = computed(() => {
  if (!draft.value || !floatProtectionAvailable(draft.value)) return 'CPU 上限无需放宽';
  return '';
});
const protectionReceipt = ref<FloatProtectionStatus>();
watch(() => ccdPanelActive.value && autoSummary.value && protectionEnabled.value && !props.readonlyPreview, (needed, _, cleanup) => {
  protectionReceipt.value = undefined;
  if (needed) cleanup(subscribeFloatProtection(value => { protectionReceipt.value = value; }));
}, { flush: 'sync' });
const activeProtection = computed(() => {
  const receipt = protectionReceipt.value, id = snapshot.value?.identity;
  if (!receipt || !id || (id.pid && !id.processCreated) || !protectionEnabled.value || protectionPrerequisite.value ||
      receipt.pid !== id.pid || receipt.birth !== id.processCreated || receipt.side !== side.value ||
      side.value !== actualSide.value || receipt.baseMHz !== cpu.value?.maxMHz ||
      draft.value?.cpuValid === false || draft.value?.tdpValid === false) return null;
  return receipt;
});
const protectionReady = computed(() => protectionEnabled.value && !protectionPrerequisite.value &&
  side.value === actualSide.value && draft.value?.tdpValid !== false && draft.value?.cpuValid !== false);
const protectionHint = computed(() => protectionPrerequisite.value ||
  (side.value !== actualSide.value ? '仅保存' :
   draft.value?.tdpValid === false || draft.value?.cpuValid === false ? '待确认' :
   '已关闭'));
// Use aria-disabled for the transient save lock so the selected switch retains gamepad focus.
function toggleFloatProtection(next: boolean, accepted: () => void) {
  if (!autoSummary.value || saving.value || next === protectionEnabled.value || (next && protectionPrerequisite.value)) return;
  const matches = (value: ContinuousPerformanceSnapshot) =>
    value.bank?.mode === 'auto' && (value.bank.auto.floatProtection === true) === next;
  if (snapshot.value && matches(snapshot.value)) return;
  return commitChoice({auto:{floatProtection:next}}, matches, accepted);
}
function toggleManualControl(field: 'unlimited' | 'turbo', event: MouseEvent) {
  if (!draft.value) return;
  const next = !draft.value.manual[field];
  return buttonChoice(event, next ? 'ToggleOn' : 'ToggleOff', {manual:{[field]:next}}, value => value.bank?.manual[field] === next);
}
const savingText = computed(() => !draft.value || draft.value.auto.saving === 'none' ? '无浮动' : `${SAVING_RULES[draft.value.auto.saving].label} · 允许下探 ${SAVING_RULES[draft.value.auto.saving].ratio*100}%`);
const targetTdp = computed(() => Math.max(minimum.value, cpu.value?.targetTdp ?? 0));
const topology = computed(() => snapshot.value?.coreGroups?.map(g => `${g.label} ${g.physical}核/${snapshot.value?.hyperThreadMode==='off'?g.physical:g.logical}线程`) ?? []);
function toggleSmt(event: MouseEvent) {
  if (!snapshot.value?.smtAvailable) return;
  const enabled = () => !!snapshot.value?.smtAvailable && snapshot.value.hyperThreadMode !== 'off';
  const next = !enabled();
  return buttonChoice(event, next ? 'ToggleOn' : 'ToggleOff', {hyperThreadMode:next?'default':'off'},
    value => value.smtAvailable && (value.hyperThreadMode !== 'off') === next);
}
watch(() => props.scope, () => void load(true));
watch(powerSourceMode, () => { if (!props.readonlyPreview && !props.panelSource) { note.value = ''; void load(true); } });
function retireRemoval() { removalActive = false; ++removalPresentation; removal.value = null; }
onActivated(() => { removalActive = true; });
onDeactivated(() => { retireRemoval(); cancelActiveDraft(); });
onMounted(() => {
  if (props.readonlyPreview) { void load(); return; }
  const onVisibility = () => { if (document.visibilityState === 'hidden') cancelActiveDraft(); };
  window.addEventListener('ipc:window.hidden', cancelActiveDraft);
  window.addEventListener('ipc:window.minimized', cancelActiveDraft);
  document.addEventListener('visibilitychange', onVisibility);
  stops.push(() => {
    window.removeEventListener('ipc:window.hidden', cancelActiveDraft);
    window.removeEventListener('ipc:window.minimized', cancelActiveDraft);
    document.removeEventListener('visibilitychange', onVisibility);
  });
  if (!props.panelSource) stops.push(subscribeMonitorTdpState(state => {
    runtimeTdp.value = state.status === 'applied' ? {mode:state.mode,watts:state.watts} : null;
    tdpWriteFailed.value = state.status === 'failed' ? state.mode : null;
  }));
  // Synchronous subscription replays are covered by the mount read below.
  let subscriptionsReady = false;
  if (props.panelSource) stops.push(props.panelSource.subscribe(() => { void load(false, true); }));
  else {
    // Readiness can recover for the same target without a game-status event.
    // Batch both notifications from one publication into a single panel read.
    let queued = false;
    function queueGameRefresh() {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        void load();
      });
    }
    if (usesNativePerformancePower()) {
      stops.push(subscribePolicyGameReadiness(ready => {
        if (gameTargetPending.value === !ready) return;
        gameTargetPending.value = !ready;
        if (props.scope !== 'effective') return;
        lockEffectiveOwner(ready);
        if (subscriptionsReady) queueGameRefresh();
      }));
    }
    stops.push(subscribePolicyGameStatus(game => {
      if (!subscriptionsReady) return;
      const identity = snapshot.value?.identity;
      const changed = !identity || identity.pid !== (game?.pid || 0) || identity.processCreated !== String(game?.processCreated || '') ||
        (identity.path || '').toLowerCase() !== (game?.path || '').toLowerCase() || identity.identityGeneration !== game?.identityGeneration;
      if (tracksEffectiveOwner()) {
        if (changed && !awaitingPerformanceOwner.value) lockEffectiveOwner();
        queueGameRefresh();
      } else void load(changed);
    }), onPerformanceScheduleChanged(() => { if (subscriptionsReady) void load(false, true); }),
    onGameCustomConfigChanged(() => { void load(false, true); }), onFrameRatesChanged(() => { void load(); }));
  }
  subscriptionsReady = true;
  if (usesNativePerformancePower()) {
    stops.push(onSharedPowerLifecycle(onPerformancePowerChanged, {
      observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true,
    }));
    onPerformancePowerChanged();
  } else void load();
});
onBeforeUnmount(() => { retireRemoval(); invalidateDraft(); alive = false; epoch++; pending = null; for (const stop of stops) stop(); });
defineExpose({ reload: () => load(true) });
</script>

<template>
  <section ref="panelElement" class="continuous-performance" :class="[side,{'performance-compact':nativeLayout,'integrated-ui':nativeLayout}]" aria-label="连续性能调度" :inert="readonlyPreview || undefined" :data-gp-scope="panelSource?.sharedNavigation ? undefined : 'performance-controls'" data-gp-performance-panel @gp:performance-edit-cancel="load(true)" @gp:slider-edit-start="beginSliderEdit" @gp:slider-edit-end="endSliderEdit" @gp:slider-edit-cancel="load(true)">
    <header v-if="!summaryOnly && !panelSource" class="integrated-heading"><div class="integrated-title"><AppIcon v-if="scope!=='dedicated'" name="gauge"/><h1 v-if="scope!=='dedicated'">性能调度</h1><span class="integrated-supply" role="status"><i :class="{battery:actualSide==='dc'}"/>{{actualSide==='ac'?'插电 · AC':actualSide==='dc'?'电池 · DC':'确认供电中'}}</span></div><button v-if="showSimulation" class="simulation-entry" data-performance-simulation-entry data-gp-row="-1" data-gp-col="3" data-key-feedback-own-cue @click="requestSimulation"><AppIcon name="play"/>模拟测试/重置<span>↗</span></button></header>
    <div v-else-if="!summaryOnly && !nativeLayout" class="supply-status" role="status"><AppIcon :name="actualSide === 'dc' ? 'battery' : 'plug'" /><strong>{{ actualSide === 'ac' ? '当前插电 AC 模式' : actualSide === 'dc' ? '当前电池 DC 模式' : '正在确认供电状态' }}</strong></div>
    <p v-if="awaitingPerformanceOwner || performanceReadFailed" class="save-note" role="status">
      {{ performanceReadFailed ? '性能设置读取失败' : waitingForPerformancePower ? '正在确认供电状态' :
        gameTargetPending ? (snapshotIsPreview ? '正在确认游戏，暂时只读显示公用性能设置' : '正在读取公用性能设置') : '正在读取当前性能配置' }}
    </p>
    <button v-if="performanceReadFailed && !summaryOnly" type="button" class="simulation-entry" data-gp-row="0" data-gp-col="0" @click="load()">重试读取性能设置</button>
    <div class="performance-owner-controls" :inert="awaitingPerformanceOwner || undefined">
    <GameProfileModeBanner v-if="!summaryOnly && !panelSource && !awaitingPerformanceOwner && scope !== 'dedicated' && snapshot?.identity.scope === 'dedicated'" :game-name="snapshot.gameName || snapshot.identity.exe"><template #actions><button class="profile-delete" data-performance-remove data-gp-row="-0.5" data-gp-col="3" data-key-feedback-own-cue :disabled="saving || removalBusy" @click="requestRemoval">删除预设</button></template></GameProfileModeBanner>
    <template v-if="draft && snapshot && frame && (!awaitingPerformanceOwner || snapshotIsPreview)">
      <div v-if="!summaryOnly" class="integrated-switchboard" :class="{'simulation-switchboard':panelSource && !nativeLayout}">
      <div class="control-modes control-bubble" :class="{ three: showSimulation && !!panelSource }" data-gp-group="continuous-modes">
        <button :class="{ active: draft.mode === 'auto' }" :aria-pressed="draft.mode === 'auto'" :disabled="saving || readonlyPreview || removalBusy" data-gp-row="0" data-gp-col="0" data-key-feedback-own-cue @click="selectMode('auto', $event)">自动模式</button>
        <button :class="{ active: draft.mode === 'manual' }" :aria-pressed="draft.mode === 'manual'" :disabled="saving || readonlyPreview || removalBusy" data-gp-row="0" data-gp-col="1" data-key-feedback-own-cue @click="selectMode('manual', $event)">手动模式</button>
        <button v-if="showSimulation && panelSource" data-performance-simulation-entry data-gp-row="0" data-gp-col="2" data-key-feedback-own-cue @click="requestSimulation">模拟测试/重置</button>
      </div>
      <div class="power-modes control-bubble" role="group" aria-label="编辑供电配置">
        <button :class="{active:side==='ac'}" :aria-pressed="side==='ac'" :disabled="saving || (panelSource?.sideLocked && side!=='ac')" :data-gp-row="nativeLayout?0:1" :data-gp-col="nativeLayout?2:0" data-key-feedback-own-cue @click="selectPowerSide('ac', $event)"><AppIcon name="plug" />交流电模式</button>
        <button :class="{active:side==='dc'}" :aria-pressed="side==='dc'" :disabled="saving || (panelSource?.sideLocked && side!=='dc')" :data-gp-row="nativeLayout?0:1" :data-gp-col="nativeLayout?3:1" data-key-feedback-own-cue @click="selectPowerSide('dc', $event)"><AppIcon name="battery" />电池模式</button>
      </div>
      </div>
      <div v-if="!summaryOnly && !panelSource && draft.mode === 'manual'" class="power-schemes control-bubble" role="group" aria-label="电源方案" :aria-busy="saving" data-gp-game-row="continuous-schemes">
        <button v-for="(option,index) in CONTROL_POWER_SCHEMES" :key="option.value" :class="{active:powerScheme===option.value}" :aria-pressed="powerScheme===option.value" :data-gp-row="1.5" :data-gp-col="index" data-key-feedback-own-cue :disabled="saving || readonlyPreview || removalBusy" @click="selectPowerScheme(option.value, $event)">{{option.value==='yeman'?'野蛮系统电源':option.label}}</button>
      </div>
      <div class="parameter-summary control-bubble" :class="{'system-managed-summary':!cpuManaged,'auto-summary':autoSummary}" aria-label="当前参数概览">
        <div v-if="autoSummary" class="tdp-summary range-summary">
          <div class="tdp-heading">
            <span>{{targetTdp >= draft.tdp ? 'TDP 目标' : 'TDP 区间'}}</span>
            <span class="tdp-receipt turbo-badge" :class="{lit:tdpBadge.ok,failed:tdpBadge.failed}">{{tdpBadge.label}}<template v-if="tdpBadge.watts">&#8239;{{tdpBadge.watts}}W</template></span>
          </div>
          <b>{{targetTdp >= draft.tdp ? draft.tdp : `${targetTdp}–${draft.tdp}`}}<small> W</small></b>
        </div>
        <div v-else-if="nativeLayout" class="tdp-summary range-summary"><span>{{draft.mode==='auto'?'浮动 TDP 区间':'手动 TDP'}}</span><b>{{draft.mode==='auto'?`${Math.min(targetTdp,draft.tdp)}–${draft.tdp}`:draft.tdp}}<small> W</small></b></div>
        <div v-else class="tdp-summary"><div><span>浮动目标</span><b>{{draft.mode==='auto'?targetTdp:draft.tdp}}<small> W</small></b></div><span class="budget-arrow">←</span><div><span>当前 TDP</span><b>{{draft.tdp}}<small> W</small></b></div></div>
        <div v-if="cpuManaged" class="frequency-summary"><div class="frequency-heading"><span>{{fixedCpu?'CPU 上限':'CPU 频率'}}</span><span class="turbo-badge" :class="{lit:draft.mode==='auto'?cpu?.turbo:draft.manual.turbo}">{{(draft.mode==='auto'?cpu?.turbo:draft.manual.turbo)?'开睿频':'关睿频'}}</span></div><b>{{draft.mode==='auto'?(activeProtection ? (activeProtection.limitMHz/1000).toFixed(1)+' GHz' : autoFrequency):draft.manual.unlimited?'不限':`${(draft.manual.frequencyMHz/1000).toFixed(1)} GHz`}}</b></div>
        <div v-if="cpuManaged" class="aggression-summary"><span>{{autoSummary && summaryAppearance.lang==='en'?'CPU policy':'CPU 积极性'}}</span><b>{{draft.mode==='auto'?(activeProtection?.aggressiveness ?? cpu?.aggressiveness):draft.manual.aggressiveness}}%</b></div>
        <div v-if="!cpuManaged" class="system-cpu-summary"><span>CPU · 系统电源管理</span><b>{{powerScheme==='yeman'?'野蛮系统电源':CONTROL_POWER_SCHEMES.find(option=>option.value===powerScheme)?.label}}</b></div>
      </div>
      <template v-if="!summaryOnly">
      <div class="control-bubble limits-bubble">
        <div class="slider-dropdown-row" data-gp-game-row="continuous-tdp">
          <div class="metric-label"><span>TDP</span><strong>{{draft.tdp}}<small> W</small></strong></div>
          <div class="range-body"><Slider :key="'tdp-'+powerScheme" class="bare-slider" :model-value="draft.tdp" :min="minimum" :max="Math.min(draft.tdpCeiling,maximum)" :step="1" v-bind="performanceSliderRepeat" label="TDP" :color="color" :gp-initial-focus="scope === 'effective' && nativeLayout" :gp-row="2" :gp-col="0" @update:model-value="v => change({tdp:v})" @commit="v => commit({tdp:v})" /><div class="range-ends" aria-hidden="true"><span>{{minimum}} W</span><span>{{Math.min(draft.tdpCeiling,maximum)}} W</span></div></div>
          <Dropdown :model-value="draft.tdpCeiling" :options="ceilingOptions" :color="color" aria-label="最大 TDP" :gp-row="2" :gp-col="1" :disabled="saving || readonlyPreview || removalBusy" :commit="tdpCeiling" />
        </div>
        <div class="slider-dropdown-row" data-gp-game-row="continuous-frame">
          <div class="metric-label"><span>目标帧率</span><strong>{{frame.fps===0?'关闭':frame.fps}}<small v-if="frame.fps"> FPS</small></strong></div>
          <div class="range-body"><Slider :key="'fps-'+powerScheme" class="bare-slider" :model-value="frame.fps" :min="frame.fps === 0 ? 0 : 15" :max="frame.ceiling || 15" :step="1" v-bind="performanceSliderRepeat" :repeat-large-step="EDIT_LARGE_STEP" :disabled="savingChoice || frame.fps===0" label="目标帧率" :color="color" :gp-row="3" :gp-col="0" commit-unchanged @update:model-value="changeFrame" @commit="saveFrame" /><div class="range-ends" aria-hidden="true"><span>15 FPS</span><span>{{frame.ceiling || 15}} FPS</span></div></div>
          <Dropdown :model-value="frame.ceiling" :options="frameOptions" :color="color" aria-label="帧率上限" :gp-row="3" :gp-col="1" :disabled="saving || readonlyPreview || removalBusy" :commit="frameCeiling" />
        </div>
      </div>
      <div v-if="draft.mode === 'auto'" class="control-bubble auto-bubble">
        <div class="saving-section">
          <section v-if="autoSummary" class="protection-row">
            <span class="saving-title">浮动节能</span>
            <SwitchControl class="protection-toggle" label="CPU保护" :model-value="protectionEnabled" :color="color"
              :title="protectionReady ? undefined : protectionHint"
              :aria-disabled="saving || undefined"
              :disabled="readonlyPreview || removalBusy || (!protectionEnabled && !!protectionPrerequisite)"
              :gp-row="3.5" :gp-col="0" data-key-feedback-own-cue :commit="toggleFloatProtection">
              <template #before-track><span>CPU保护</span></template>
              <template #after-track>
                <span class="protection-status" :class="{ready:protectionReady, active:activeProtection}" aria-live="polite">
                  {{activeProtection ? (activeProtection.returning?'回落中':'保护中') : protectionReady ? (snapshot?.identity.pid && frame.fps?'待命':'日常待命') : protectionPrerequisite ? '不可用' : protectionHint}}
                </span>
              </template>
            </SwitchControl>
            <b class="float-metrics" :title="savingText">
              <span v-if="summaryAppearance.lang==='zh-CN'">{{SAVING_RULES[draft.auto.saving].label}}</span>
              <span v-if="draft.auto.saving!=='none'">TDP ↓{{Math.round(SAVING_RULES[draft.auto.saving].ratio*100)}}%</span>
              <span v-else-if="summaryAppearance.lang!=='zh-CN'">TDP —</span>
            </b>
          </section>
          <Slider :class="{'bare-slider':autoSummary}" :model-value="SAVING_LEVELS.indexOf(draft.auto.saving)" :min="0" :max="4" :step="1" v-bind="performanceSliderRepeat" :repeat-rate-percent="SAVING_LEVEL_EDIT_REPEAT_RATE" label="浮动节能" :value-text="savingText" :color="color" :gp-row="4" :gp-col="0" @update:model-value="v => change({auto:{saving:SAVING_LEVELS[v]}})" @commit="savingLevel" />
          <div class="saving-ticks" aria-hidden="true"><span v-for="level in SAVING_LEVELS" :key="level" :class="{selected:autoSummary && draft.auto.saving===level}">{{SAVING_RULES[level].label}}</span></div>
        </div>
        <div class="bias-section">
          <div class="bias-labels"><span>CPU 优先</span><output aria-label="当前CPU/GPU倾向">{{draft.auto.bias}}</output><span>GPU 优先</span></div>
          <Slider class="bare-slider bias-slider" :model-value="draft.auto.bias" :min="0" :max="100" :step="5" v-bind="performanceSliderRepeat" label="CPU / GPU 倾向" :color="color" :gp-row="5" :gp-col="0" @update:model-value="v => change({auto:{bias:v}})" @commit="v => commit({auto:{bias:v}})" />
          <div class="bias-ticks" aria-hidden="true"><span v-for="tick in 21" :key="tick" :class="{major:(tick-1)%5===0}"><i></i><small v-if="(tick-1)%5===0">{{(tick-1)*5}}</small></span></div>
        </div>
        <div class="core-section" :class="{unavailable:!snapshot.hybrid}">
          <div class="core-heading"><span>核心调度<small v-if="coreRuntime !== null"> · 已下发 {{coreRuntime}} W</small></span><b>{{draft.auto.coreSplit}}<small> W<span v-if="draft.auto.coreSplit > coreSliderMaximum">（范围外）</span></small></b></div>
          <div class="core-topology"><span v-if="!snapshot.hybrid">全核心 · 无混合核心</span><template v-else-if="topology.length"><span v-for="group in topology" :key="group">{{group}}</span></template><template v-else><span>大核 · 数量待读取</span><span>小核 · 数量待读取</span></template></div>
          <Slider class="bare-slider core-slider" :style="{'--core-split':`${(coreSliderMaximum ? coreSliderDisplay/coreSliderMaximum*100 : 0)}%`}" :model-value="coreSliderDisplay" :min="0" :max="coreSliderMaximum" :step="1" v-bind="performanceSliderRepeat" :disabled="saving || readonlyPreview || removalBusy" label="大小核心分界" :color="color" :gp-row="6" :gp-col="0" @update:model-value="v => change({auto:{coreSplit:v}})" @commit="v => commit({auto:{coreSplit:v}})" />
          <div class="auto-core-row">
            <Dropdown v-if="showCcd" class="ccd-control" :model-value="ccd.mode" :options="ccdOptions" :disabled="ccd.busy || saving || readonlyPreview" :color="color" aria-label="CCD 调度" title="按 L3 缓存域调整进程调度；游戏专属 CPU 策略优先" :gp-row="7" :gp-col="0" :commit="changeCcd" :retry-current="retryCcd" />
            <div v-if="snapshot.hybrid" class="core-choice"><small>0–{{coreDisplay}} W</small><Dropdown class="core-active" :model-value="draft.auto.coreLow" :options="CONTROL_CORE_OPTIONS" :disabled="saving || readonlyPreview || removalBusy" :color="color" aria-label="低于分界的核心方案" :gp-row="7" :gp-col="0" :commit="(value, accepted) => coreChoice('coreLow', value, accepted)" /></div>
            <div v-if="snapshot.hybrid" class="core-choice"><small>{{draft.auto.coreSplit >= coreMaximum ? '当前无高功耗区间' : coreDisplay+'–'+coreMaximum+' W'}}</small><Dropdown class="core-active" :model-value="draft.auto.coreHigh" :options="CONTROL_CORE_OPTIONS" :disabled="saving || readonlyPreview || removalBusy" :color="color" aria-label="高于分界的核心方案" :gp-row="7" :gp-col="1" :commit="(value, accepted) => coreChoice('coreHigh', value, accepted)" /></div>
            <button type="button" class="toggle smt-control smt-button" :class="{active:snapshot.smtAvailable && snapshot.hyperThreadMode!=='off'}" :aria-pressed="snapshot.smtAvailable && snapshot.hyperThreadMode!=='off'" :disabled="!snapshot.smtAvailable || saving" aria-label="超线程" :title="snapshot.hyperThreadMode==='off'?'只对当前游戏关闭超线程':'开启：沿用系统默认，不限制游戏线程'" data-gp-row="7" :data-gp-col="snapshot.hybrid ? 2 : showCcd ? 1 : 0" data-key-feedback-own-cue @click="toggleSmt"><span>超线程</span><b>{{!snapshot.smtAvailable?'不支持':snapshot.hyperThreadMode==='off'?'关闭':'开启'}}</b></button>
            <button v-if="showUv" type="button" class="toggle uv-quick-button" :class="{active:uv.enabled,unavailable:!undervoltAvailable}" :disabled="uv.busy" :aria-pressed="uv.enabled" aria-label="降压" data-gp-row="7" :data-gp-col="snapshot.hybrid?3:showCcd?2:1" data-key-feedback-own-cue @click="toggleUv"><span>降压</span><b>{{undervoltLabel}}</b></button>
          </div>
        </div>
      </div>
      <div v-else class="control-bubble manual-bubble">
        <div v-if="cpuManaged" class="manual-sliders">
          <div><div class="manual-frequency-heading"><span>CPU 频率</span><span>CPU 最小 <b>{{minimumState}}%</b></span></div><Slider :model-value="draft.manual.frequencyMHz" :min="800" :max="7200" :step="100" v-bind="performanceSliderRepeat" :disabled="savingChoice || draft.manual.unlimited" label="CPU 频率上限" :value-text="draft.manual.unlimited?'不限':`${(draft.manual.frequencyMHz/1000).toFixed(1)} GHz`" :color="color" :gp-row="4" :gp-col="0" @update:model-value="v => change({manual:{frequencyMHz:v}})" @commit="v => commit({manual:{frequencyMHz:v}})" /></div>
          <Slider :model-value="draft.manual.aggressiveness" :min="0" :max="100" :step="1" v-bind="performanceSliderRepeat" label="CPU 积极性" unit="%" :color="color" :gp-row="4" :gp-col="1" @update:model-value="v => change({manual:{aggressiveness:v}})" @commit="v => commit({manual:{aggressiveness:v}})" />
        </div>
        <div class="manual-actions-grid">
          <button v-if="cpuManaged" class="toggle" :class="{active:draft.manual.unlimited}" :aria-pressed="draft.manual.unlimited" data-gp-row="5" data-gp-col="0" data-key-feedback-own-cue :disabled="saving || readonlyPreview || removalBusy" @click="toggleManualControl('unlimited',$event)"><span>不限频率</span><b>{{draft.manual.unlimited?'开启':'关闭'}}</b></button>
          <button v-if="cpuManaged" class="toggle" :class="{active:draft.manual.turbo}" :aria-pressed="draft.manual.turbo" data-gp-row="5" data-gp-col="1" data-key-feedback-own-cue :disabled="saving || readonlyPreview || removalBusy" @click="toggleManualControl('turbo',$event)"><span>睿频</span><b>{{draft.manual.turbo?'开启':'关闭'}}</b></button>
          <div class="uv-manual-bottom-row">
          <Dropdown v-if="showCcd" class="ccd-control" :model-value="ccd.mode" :options="ccdOptions" :disabled="ccd.busy || saving || readonlyPreview" :color="color" aria-label="CCD 调度" title="按 L3 缓存域调整进程调度；游戏专属 CPU 策略优先" :gp-row="6" :gp-col="0" :commit="changeCcd" :retry-current="retryCcd" />
          <Dropdown v-if="cpuManaged && snapshot.hybrid" class="core-active" :model-value="draft.manual.coreMode" :options="CONTROL_CORE_OPTIONS" :disabled="saving || readonlyPreview || removalBusy" :color="color" aria-label="大小核心" :gp-row="6" :gp-col="0" :commit="(value, accepted) => coreChoice('coreMode', value, accepted)" />
          <button type="button" class="toggle smt-control smt-button" :class="{active:snapshot.smtAvailable && snapshot.hyperThreadMode!=='off'}" :aria-pressed="snapshot.smtAvailable && snapshot.hyperThreadMode!=='off'" :disabled="!snapshot.smtAvailable || saving" aria-label="超线程" :title="snapshot.hyperThreadMode==='off'?'只对当前游戏关闭超线程':'开启：沿用系统默认，不限制游戏线程'" data-gp-row="6" :data-gp-col="cpuManaged && snapshot.hybrid ? 1 : showCcd ? 1 : 0" data-key-feedback-own-cue @click="toggleSmt"><span>超线程</span><b>{{!snapshot.smtAvailable?'不支持':snapshot.hyperThreadMode==='off'?'关闭':'开启'}}</b></button>
          <button v-if="showUv" type="button" class="toggle uv-quick-button" :class="{active:uv.enabled,unavailable:!undervoltAvailable}" :disabled="uv.busy" :aria-pressed="uv.enabled" aria-label="降压" data-gp-row="6" :data-gp-col="cpuManaged && snapshot.hybrid?2:showCcd?2:1" data-key-feedback-own-cue @click="toggleUv"><span>降压</span><b>{{undervoltLabel}}</b></button>
          </div>
        </div>
      </div>
      </template>
    </template>
    </div>
    <div v-if="!summaryOnly && !awaitingPerformanceOwner && (statusNotice || quickNotice)" class="save-note uv-click-note" role="status" aria-live="polite"><span data-performance-status>{{quickNotice || statusNotice}}</span><button v-if="quickNotice" type="button" data-gp-row="8" data-gp-col="1" data-key-feedback-own-cue @click="openUvSettings">前往设置 ›</button></div>
  </section>
  <GameProfileRemoveDialog v-if="!summaryOnly && removal" :game-name="removal.gameName" :auto-memory="removal.exclude" :busy="removalBusy" :error="removalError" :feedback-origin="removal.feedbackOrigin" @cancel="cancelRemoval" @confirm="confirmRemoval" />
</template>
<style scoped>
.continuous-performance{--control-accent:var(--accent);--performance-density:1;--performance-space:calc(1px * var(--performance-density));--performance-control-h:calc((var(--btn-min-h,33px) + 2px) * var(--performance-density));--performance-track-h:calc(32px * var(--performance-density));--control-thumb:var(--control-accent);--control-thumb-ring:var(--control-accent);--surface:var(--bg-panel);--surface-alt:var(--bg-input);--border:color-mix(in srgb,var(--text) 15%,transparent);--text-secondary:var(--text-dim);--text-muted:var(--text-dim);display:grid;gap:calc(10 * var(--performance-space));min-width:0;width:100%;font-size:13px}.performance-compact{--performance-density:.8;line-height:1.1}
.continuous-performance.dc{--control-accent:var(--dc-accent)}
.supply-status{display:flex;gap:9px;align-items:center;min-height:calc(28 * var(--performance-space));color:var(--accent);font-size:15px}.supply-status svg{width:18px;height:18px}
.control-bubble{padding:calc(10 * var(--performance-space)) 12px;border:1px solid var(--border,#ffffff20);border-radius:12px;background:var(--surface,#171d27);min-width:0}
.power-schemes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;padding:3px}.power-schemes button{white-space:nowrap;min-width:0;min-height:32px;padding:5px 4px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--text-dim);font:inherit;font-size:12px;cursor:pointer}.power-schemes button.active{border-color:var(--control-accent);background:color-mix(in srgb,var(--control-accent) 24%,var(--surface));color:var(--text);font-weight:700}.power-schemes[aria-busy=true] button{cursor:progress}.parameter-summary.system-managed-summary,.integrated-ui .parameter-summary.system-managed-summary{grid-template-columns:repeat(2,minmax(0,1fr))}.system-cpu-summary{display:grid;gap:8px;text-align:center;min-width:0}
.control-modes,.power-modes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.control-modes.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.control-modes button,.power-modes button,.toggle{min-height:var(--performance-control-h);min-width:0;padding:calc(6 * var(--performance-space)) 10px;border:1px solid var(--border,#ffffff24);border-radius:var(--radius-ctrl,8px);background:var(--surface-alt,#ffffff08);color:var(--text-secondary,#b7bec7);font:inherit;font-size:var(--btn-font-size,12px);cursor:pointer}.control-modes button{padding-inline:4px}.power-modes button{display:flex;align-items:center;justify-content:center;gap:8px}.power-modes svg{width:17px;height:17px}
.control-modes .active,.power-modes .active,.toggle.active,.continuous-performance :deep(.core-active .dd-trigger:not(:disabled)){border-color:color-mix(in srgb,var(--control-accent) 55%,transparent);background:color-mix(in srgb,var(--control-accent) 12%,var(--surface,#171d27));color:var(--control-accent)}
.parameter-summary{display:grid;grid-template-columns:1.24fr 1.25fr .72fr;align-items:center;gap:10px;padding:calc(12 * var(--performance-space)) 12px}.parameter-summary span{font-size:12px;color:var(--text-secondary,#b7bec7);white-space:nowrap}.parameter-summary b{font-size:15px;color:var(--text,#edf0f6);white-space:nowrap}.parameter-summary small{font-size:12px;font-weight:400;color:var(--text-secondary)}.tdp-summary{display:flex;justify-content:space-between;align-items:flex-end;gap:5px;padding-right:12px;border-right:1px solid var(--border)}.tdp-summary>div{display:grid;gap:calc(5 * var(--performance-space))}.tdp-summary b{font-size:24px}.tdp-summary>div:first-child b{color:var(--control-accent)}.budget-arrow{padding-bottom:5px}.frequency-summary,.aggression-summary{display:grid;gap:calc(8 * var(--performance-space));text-align:center;min-width:0}.frequency-heading{display:flex;align-items:center;justify-content:center;gap:6px}.parameter-summary .turbo-badge{padding:calc(3 * var(--performance-space)) 5px;border-radius:4px;background:var(--surface-alt);font-size:11px}.parameter-summary .turbo-badge.lit{background:var(--control-accent);color:var(--bg-solid,#101722);font-weight:700}.aggression-summary b{font-size:18px}
.limits-bubble{padding-inline:16px}.slider-dropdown-row{display:grid;grid-template-columns:64px minmax(0,1fr) 106px;gap:12px;align-items:center;min-width:0;padding:calc(4 * var(--performance-space)) 0 calc(12 * var(--performance-space))}.slider-dropdown-row+.slider-dropdown-row{border-top:1px solid var(--border);padding-top:calc(12 * var(--performance-space));padding-bottom:calc(4 * var(--performance-space))}.metric-label{display:grid;gap:calc(6 * var(--performance-space))}.metric-label>span{font-size:13px;color:var(--text-secondary);white-space:nowrap}.metric-label strong{font-size:24px;line-height:calc(27 * var(--performance-space));font-weight:600;white-space:nowrap}.metric-label small{font-size:11px;font-weight:400;color:var(--text-secondary)}.range-body{position:relative;padding-block:calc(5 * var(--performance-space));min-width:0}.range-ends{position:absolute;left:0;right:0;top:calc(50% + 14 * var(--performance-space));display:flex;justify-content:space-between;font-size:10px;color:var(--text-muted,#99a1ad)}
.continuous-performance :deep(.slider){padding:0;min-width:0}.continuous-performance :deep(.slider-track-wrap){height:var(--performance-track-h)}.bare-slider :deep(.slider-head){display:none}.slider-dropdown-row :deep(.dd-trigger){height:var(--performance-control-h);min-height:var(--performance-control-h);padding-block:calc(6 * var(--performance-space))}.continuous-performance :deep(input[type=range]){height:var(--performance-track-h)}.continuous-performance :deep(.slider-track-bg),.continuous-performance :deep(.slider-fill){height:5px}.continuous-performance :deep(input[type=range]::-webkit-slider-thumb){width:18px;height:18px;border:2px solid var(--surface,#171d27);background:var(--control-thumb);box-shadow:0 0 0 2px var(--control-thumb-ring)}
.auto-bubble{padding:calc(12 * var(--performance-space)) 12px}.saving-section{padding-bottom:calc(12 * var(--performance-space));border-bottom:1px solid var(--border)}.saving-ticks{display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary);padding-top:calc(3 * var(--performance-space))}.bias-section{padding:calc(14 * var(--performance-space)) 0 calc(24 * var(--performance-space));border-bottom:1px solid var(--border)}.bias-labels{display:flex;justify-content:space-between;color:var(--control-accent);margin-bottom:calc(6 * var(--performance-space))}.bias-labels span:first-child{color:#b4a0ed}.bias-labels span:last-child{color:#63cfca}.bias-slider,.core-slider{--control-thumb:var(--text);--control-thumb-ring:var(--text-dim)}.bias-slider :deep(.slider-fill){display:none}.bias-slider :deep(.slider-track-bg){background:linear-gradient(90deg,#ac96e8,#50c8bf);border:0}.bias-ticks{display:flex;justify-content:space-between;height:calc(22 * var(--performance-space));margin-top:calc(2 * var(--performance-space))}.bias-ticks>span{position:relative;width:1px;height:6px;background:var(--text-muted,#778c99)}.bias-ticks>span.major{height:10px}.bias-ticks small{position:absolute;top:calc(12 * var(--performance-space));left:50%;transform:translateX(-50%);font-size:10px;color:var(--text-secondary)}.bias-ticks>span:first-child small{transform:none}.bias-ticks>span:last-child small{transform:translateX(-100%)}
.core-section{padding-top:calc(12 * var(--performance-space))}.core-heading{display:flex;justify-content:space-between;align-items:center;color:var(--text-secondary)}.core-heading b{color:var(--text);font-size:21px}.core-heading small{font-size:11px;font-weight:400}.core-topology{display:flex;justify-content:space-between;gap:8px;margin:calc(8 * var(--performance-space)) 0 calc(2 * var(--performance-space));flex-wrap:wrap;font-size:12px;color:var(--text-secondary)}.core-slider :deep(.slider-fill){display:none}.core-slider :deep(.slider-track-bg){background:linear-gradient(90deg,#5ed2c4 0 var(--core-split),#b6a1ef var(--core-split) 100%);border:0}.auto-core-row{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:8px;align-items:end;margin-top:calc(6 * var(--performance-space))}.core-choice{display:grid;gap:calc(6 * var(--performance-space));min-width:0}.core-choice>small{font-size:11px;color:var(--text-secondary);white-space:nowrap}.auto-core-row :deep(.dd-trigger){height:var(--performance-control-h);min-height:var(--performance-control-h);padding-block:calc(6 * var(--performance-space))}.smt-control{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;min-height:var(--performance-control-h)}.smt-control>span,.smt-control>b{font-size:inherit;white-space:nowrap}.smt-button{width:100%;font-size:12px;padding-inline:8px}.manual-actions-grid>.smt-button:last-child:nth-child(odd){grid-column:1/-1}.core-section.unavailable .core-heading,.core-section.unavailable .core-topology{opacity:.45}
.manual-sliders{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:end}.manual-frequency-heading{display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary);gap:5px;margin-bottom:6px}.manual-frequency-heading>span:first-child{display:none}.manual-actions-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:calc(8 * var(--performance-space)) 8px;align-items:stretch;margin-top:calc(12 * var(--performance-space))}.manual-actions-grid>*{width:100%;min-width:0;min-height:var(--performance-control-h)}.manual-actions-grid .toggle{display:flex;align-items:center;justify-content:space-between;gap:8px}.manual-actions-grid :deep(.dd-trigger){height:var(--performance-control-h);min-height:var(--performance-control-h);padding-block:calc(6 * var(--performance-space))}.continuous-performance :deep(.core-active .dd-trigger:disabled){opacity:.4;filter:saturate(.1)}button:disabled{opacity:.4;cursor:default}.save-note:empty{display:none}.save-note{min-height:calc(16 * var(--performance-space));margin:0;font-size:11px;color:var(--text-secondary,#b7bec7)}button:focus-visible{outline:2px solid var(--control-accent);outline-offset:3px}
.performance-compact :deep(.slider-head){margin-bottom:calc(8 * var(--performance-space))}
.performance-owner-controls{display:contents}
.profile-delete{min-height:34px;padding:5px 12px;border:1px solid color-mix(in srgb,var(--danger) 50%,transparent);border-radius:7px;background:color-mix(in srgb,var(--danger) 12%,var(--bg-input));color:var(--danger);font:inherit;font-size:13px;font-weight:650;white-space:nowrap;cursor:pointer}.profile-delete:disabled{opacity:.5}
</style>

<style scoped>
/* Accepted integrated console. Only formal global/dedicated panels use this layout. */
.integrated-switchboard.simulation-switchboard{display:contents}
.integrated-ui{--performance-control-h:32px;--performance-track-h:28px;--performance-density:1;--performance-space:1px;font-size:14px;color:var(--text);line-height:1.25;gap:9px}
.integrated-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:34px}.integrated-title{display:flex;align-items:center;gap:8px;min-width:0}.integrated-title>svg{width:21px;height:21px;color:var(--control-accent)}.integrated-title h1{margin:0;font-size:20px;line-height:1.2;font-weight:650;letter-spacing:.2px;white-space:nowrap}.integrated-supply{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-dim);white-space:nowrap}.integrated-supply i{width:5px;height:5px;border-radius:50%;background:var(--ok,#67c69f)}.integrated-supply i.battery{background:var(--dc-accent)}.simulation-entry{display:flex;align-items:center;gap:5px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:color-mix(in srgb,var(--bg-input) 65%,transparent);color:var(--text-dim);font:inherit;font-size:11px;min-height:30px;white-space:nowrap;cursor:pointer}.simulation-entry svg{width:13px;height:13px}.simulation-entry>span{color:var(--control-accent);margin-left:3px}
.integrated-ui .integrated-switchboard{display:grid;grid-template-columns:.91fr 1.09fr;gap:8px}.integrated-ui .control-modes,.integrated-ui .power-modes{padding:3px;gap:3px;border-radius:10px;background:color-mix(in srgb,var(--bg-solid) 72%,var(--bg-panel));border-color:var(--border)}.integrated-ui .control-modes button,.integrated-ui .power-modes button{min-height:32px;padding:5px 4px;border:1px solid transparent;border-radius:7px;font-size:12px;color:var(--text-dim);background:transparent}.integrated-ui .power-modes button{gap:3px;padding-inline:2px;white-space:nowrap}.integrated-ui .power-modes svg{width:15px;height:15px}.integrated-ui .control-modes .active,.integrated-ui .power-modes .active{border-color:color-mix(in srgb,var(--control-accent) 82%,transparent);color:var(--text);background:color-mix(in srgb,var(--control-accent) 34%,var(--bg-panel));font-weight:700;box-shadow:inset 0 1px 0 color-mix(in srgb,var(--text) 10%,transparent)}
.integrated-ui .parameter-summary{grid-template-columns:repeat(3,minmax(0,1fr));gap:0;padding:5px 0 4px;border:0;background:transparent;border-radius:0;min-width:0}.integrated-ui .parameter-summary>div{min-width:0;display:grid;gap:7px;text-align:center;justify-content:stretch;align-items:center;border:0;padding:0 5px}.integrated-ui .parameter-summary>div+div{border-left:1px solid var(--border)}.integrated-ui .parameter-summary span{font-size:12px}.integrated-ui .parameter-summary b{font-size:16px;font-weight:400;line-height:1.3;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--text)}.integrated-ui .parameter-summary small{font-size:11px;font-weight:400;color:var(--text-dim)}.integrated-ui .range-summary b{color:var(--control-accent)}.integrated-ui .frequency-heading{gap:4px;min-width:0}.integrated-ui .parameter-summary .turbo-badge{padding:2px 4px;font-size:9px;font-weight:400;border-radius:4px;line-height:1.2}.integrated-ui .parameter-summary .turbo-badge.lit{background:color-mix(in srgb,var(--control-accent) 14%,var(--bg-input));color:var(--control-accent)}
.integrated-ui .control-bubble{border-radius:13px}.integrated-ui .limits-bubble{padding:2px 14px}.integrated-ui .slider-dropdown-row{grid-template-columns:4.8em minmax(0,1fr) 8em;gap:9px;min-height:77px;padding:11px 0 14px}.integrated-ui .slider-dropdown-row+.slider-dropdown-row{padding-top:11px;padding-bottom:14px}.integrated-ui .slider-dropdown-row :deep(.dd-trigger){padding-inline:7px;gap:4px}.integrated-ui .metric-label{gap:5px}.integrated-ui .metric-label>span{font-size:12px}.integrated-ui .metric-label strong{font-size:27px;line-height:1.1;letter-spacing:-.5px;font-weight:600}.integrated-ui .metric-label small{font-size:11px;letter-spacing:0}.integrated-ui .range-body{padding-block:0}.integrated-ui .range-ends{top:calc(50% + 14px);font-size:10px}.integrated-ui :deep(.slider-track-wrap),.integrated-ui :deep(input[type=range]){height:28px}.integrated-ui :deep(.slider-track-bg),.integrated-ui :deep(.slider-fill){height:4px;border:0}.integrated-ui :deep(input[type=range]::-webkit-slider-thumb){width:16px;height:16px;border:2px solid var(--surface);box-shadow:0 0 0 1.5px var(--control-accent)}.integrated-ui :deep(.dd-trigger){height:32px;min-height:32px;padding:5px 9px;font-size:12px;border-radius:8px;background:color-mix(in srgb,var(--bg-input) 70%,transparent)}.integrated-ui :deep(.slider-label){font-size:13px;font-weight:500}.integrated-ui :deep(.slider-val){font-size:12px;font-weight:600}.integrated-ui :deep(.slider-head){margin-bottom:3px}
.integrated-ui .auto-bubble,.integrated-ui .manual-bubble{padding:11px 14px;background:color-mix(in srgb,var(--bg-panel) 80%,transparent)}.integrated-ui .saving-section{padding-bottom:8px}.integrated-ui .saving-ticks{font-size:11px;padding-top:0}.integrated-ui .bias-section{padding:10px 0 12px}.integrated-ui .bias-labels{font-size:13px;margin-bottom:2px}.integrated-ui .bias-ticks{height:16px;margin-top:0}.integrated-ui .bias-ticks>span{height:3px}.integrated-ui .bias-ticks>span.major{height:5px}.integrated-ui .bias-ticks small{top:7px;font-size:10px}.integrated-ui .core-section{padding-top:8px}.integrated-ui .core-heading{font-size:12px;min-height:22px}.integrated-ui .core-heading b{font-size:18px}.integrated-ui .core-heading small{font-size:11px}.integrated-ui .core-topology{font-size:11px;margin:4px 0 0}.integrated-ui .auto-core-row{gap:7px;margin-top:4px}.integrated-ui .core-choice{gap:4px}.integrated-ui .core-choice>small{font-size:11px}.integrated-ui .smt-button{font-size:12px;padding-inline:8px}.integrated-ui .bias-slider :deep(input[type=range]::-webkit-slider-thumb),.integrated-ui .core-slider :deep(input[type=range]::-webkit-slider-thumb){box-shadow:0 0 0 1.5px var(--text-dim)}.integrated-ui .core-section.unavailable{display:grid;grid-template-columns:1fr auto;gap:7px;align-items:center}.integrated-ui .core-section.unavailable .core-heading,.integrated-ui .core-section.unavailable .core-slider,.integrated-ui .core-section.unavailable .core-choice{display:none}.integrated-ui .core-section.unavailable .core-topology{margin:0;color:var(--text-dim);opacity:.6}.integrated-ui .core-section.unavailable .auto-core-row{display:block;margin:0}.integrated-ui .core-section.unavailable .smt-button{min-width:92px;min-height:30px}
.integrated-ui .manual-sliders{gap:14px}.integrated-ui .manual-frequency-heading{font-size:11px;margin-bottom:5px}.integrated-ui .manual-actions-grid{gap:8px;margin-top:11px}.integrated-ui .manual-actions-grid .toggle{min-height:32px;padding:6px 9px;font-size:12px}.integrated-ui .save-note{font-size:11px;min-height:16px}.integrated-ui :deep(.core-active .dd-trigger:not(:disabled)){color:var(--control-accent)}.integrated-ui button:focus-visible{outline:2px solid var(--control-accent);outline-offset:2px}
.integrated-ui .save-note:empty{display:block;visibility:hidden}
.integrated-ui .parameter-summary.auto-summary{grid-template-columns:1.15fr 1.12fr .85fr;padding:9px 10px 7px;background:color-mix(in srgb,var(--bg-panel) 80%,transparent);border:1px solid var(--border)}
.integrated-ui .auto-summary .tdp-heading{display:flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap}
.integrated-ui .auto-summary .tdp-heading .tdp-receipt{flex:none;line-height:1.2;padding-inline:3px;font-variant-numeric:tabular-nums}
.integrated-ui .parameter-summary.auto-summary:not(.system-managed-summary):lang(en){grid-template-columns:38% 38% 24%}
.integrated-ui .auto-summary .frequency-heading:lang(en){gap:2px}
.integrated-ui .auto-summary .tdp-receipt.failed{color:var(--danger,#ff8d86)}
.integrated-ui .parameter-summary.auto-summary:not(.system-managed-summary){grid-template-columns:37% 37% 26%;padding-inline:4px}
.integrated-ui .parameter-summary.auto-summary>div{padding-inline:2px}
.auto-summary svg{width:1em;height:1em;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;fill:none}
.saving-section{container-type:inline-size;min-width:0}
.protection-row{display:flex;align-items:center;gap:clamp(4px,1.6cqi,8px);white-space:nowrap;line-height:1.25;font-size:clamp(10px,3cqi,13px);margin-bottom:4px}
.saving-title{font-size:1.06em;font-weight:500;color:var(--text);margin-right:.25em}
.float-metrics{margin-left:auto;display:inline-flex;align-items:center;color:var(--control-accent);font-variant-numeric:tabular-nums}
.float-metrics span+span::before{content:'·';margin:0 .4em}
.saving-ticks .selected{color:var(--control-accent);font-weight:600}
/* Keep the complete inline control clickable; the shared switch owns track, knob and focus. */
.protection-row .protection-toggle{flex:0 1 auto;width:auto;min-width:0;height:30px;min-height:30px;gap:6px;padding-inline:7px;white-space:nowrap;border:1px solid var(--console-line);border-radius:var(--radius-ctrl);color:var(--text);font:inherit;font-size:13px;font-weight:500}
.protection-row .protection-toggle:enabled:hover{border-color:var(--control-accent)}
.protection-row .protection-toggle[aria-disabled="true"]{cursor:wait}
.protection-row:lang(en){gap:4px}
.protection-row:lang(en) .protection-toggle{padding-inline:4px;gap:4px}
.protection-status{min-width:4em;text-align:center;color:var(--text-dim)}
.protection-status.ready{color:var(--counter,var(--control-accent))}
.protection-status.active{color:var(--readout,var(--control-accent))}
@container (max-width:390px){
  .float-metrics span:first-child:not(:only-child){display:none}
  .protection-row .protection-toggle{padding-inline:4px;gap:4px}
  .float-metrics span+span::before{display:none}
}
.uv-quick-button{display:flex;align-items:center;justify-content:space-between;gap:4px;width:100%;min-width:0;min-height:var(--performance-control-h);padding-inline:7px;font-size:12px;white-space:nowrap}
.uv-quick-button b{font-size:11px}
.integrated-ui .parameter-summary:not(.system-managed-summary):lang(ja){grid-template-columns:31% 39% 30%}
.integrated-ui .parameter-summary.auto-summary:not(.system-managed-summary):lang(ja){grid-template-columns:36% 40% 24%}
.integrated-ui .parameter-summary:lang(ja)>div{padding-inline:2px}
.integrated-ui .parameter-summary .frequency-heading:lang(ja){gap:4px;white-space:nowrap}
.integrated-ui .parameter-summary .frequency-heading:lang(ja) .turbo-badge{padding-inline:2px}
.integrated-ui :is(.auto-core-row,.uv-manual-bottom-row):lang(ja) .smt-button{padding-inline:5px;gap:2px}
/* Keep intrinsic dropdown widths inside the four equal columns at 720p. */
.integrated-ui .auto-core-row .core-choice{grid-template-columns:minmax(0,1fr)}
.integrated-ui :is(.auto-core-row,.uv-manual-bottom-row) :deep(.dd){min-width:0;max-width:100%}
.integrated-ui :is(.auto-core-row,.uv-manual-bottom-row):lang(ja) :deep(.dd-trigger){padding-inline:5px;gap:3px}
.integrated-ui :is(.auto-core-row,.uv-manual-bottom-row):lang(ja) .uv-quick-button{padding-inline:4px;gap:2px}
:is(.auto-core-row,.uv-manual-bottom-row) .uv-quick-button:lang(en){
  flex-direction:column;justify-content:center;gap:1px;padding:2px;line-height:1.15;
}
:is(.auto-core-row,.uv-manual-bottom-row) .uv-quick-button:lang(en) b{--panel-text-min:var(--ymcc-note-text)}
.uv-quick-button.unavailable{color:var(--text-dim);opacity:.7}.uv-manual-bottom-row{grid-column:1/-1;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);align-items:end;gap:7px}.manual-actions-grid .uv-manual-bottom-row .smt-button{grid-column:auto}.integrated-ui .core-section.unavailable{display:block}.integrated-ui .core-section.unavailable .auto-core-row{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);margin-top:8px}.integrated-ui .core-section.unavailable .smt-button{min-width:0;min-height:var(--performance-control-h)}.uv-click-note{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;color:var(--text-dim);line-height:1.55}.uv-click-note button{border:0;background:none;padding:0;flex-shrink:0;color:var(--control-accent);font:inherit;cursor:pointer}
</style>
