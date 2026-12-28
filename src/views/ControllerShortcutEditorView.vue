<script setup lang="ts">
import { useVirtualTargetPolicy, currentVirtualTargetPolicy } from '@/bridge/virtualTargetPolicyState';
import { virtualTargetOptions, virtualTargetSelectionError, requireVirtualTargetAllowed, STEAM_DECK_SELF_OUTPUT_MESSAGE } from '@/bridge/virtualTargetPolicy';
import { virtualTargetShortcutError } from '@/bridge/virtualTargetPolicy';
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { controllerEditorBackgroundHoldKey } from '@/bridge/backgroundPolicy';
import Dropdown from '@/components/Dropdown.vue';
import { preserveControllerShortcutRecords } from '@/bridge/controllerShortcutStorage';
import { controllerDiagramPersona } from '@/bridge/controllerDeviceDiagram';
import { equalSettingsDocuments } from '@/bridge/settingsBaseline';
import { globalShortcutContainer, hasModeShortcutOverride, hasStoredGlobalShortcuts } from '@/bridge/bootModeSharedShortcuts';
import GamepadVisualizer from '@/components/GamepadVisualizer.vue';
import { useControllerEditorViewport } from '@/composables/useControllerEditorViewport';
import { useShortcutPreviewFocus } from '@/composables/useShortcutPreviewFocus';
import InlineIcon from '@/components/InlineIcon.vue';
import SegButton from '@/components/SegButton.vue';
import ControllerActionControls from '@/components/ControllerActionControls.vue';
import ControllerEditorGlobalActions from '@/components/ControllerEditorGlobalActions.vue';
import ControllerComboInput from '@/components/ControllerComboInput.vue';
import { KEYBOARD_OUTPUT_HOLD_MS, keyboardOutputKeyValid, keyboardSequenceFor, keyboardSequenceLabel, parseKeyboardSequence, type KeyboardOutputKey } from '@/bridge/controllerKeyboardSequence';
import ControllerOutputAction from '@/components/ControllerOutputAction.vue';
import { useKeyboardPressFeedback } from '@/composables/useKeyboardPressFeedback';
import ControllerKeyboardPreview from '@/components/ControllerKeyboardPreview.vue';
import { on as onIpc, isNativeRuntime } from '@/bridge/ipc';
import { windowApi } from '@/bridge/api';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { createSimulationEditorWidth } from '@/bridge/simulationEditorWidth';
import { oemKeysGet, setShortcutRecording, getShortcutRecordingState, summonGet, syncSummonShortcutRules, type GamepadSettings } from '@/bridge/yeman';
import { compareAndSwapInputSettings, loadSettings, type InputSettingsSnapshot } from '@/bridge/settingsRepository';
import { focusGamepadElement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';
import { captureKeyFeedbackAction, captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, captureKeyFeedbackPower, createPopupKeyFeedback, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { formatControllerShortcutDisplayInputs } from '@/bridge/controllerOemPresentation';
import {
  CONTROLLER_BUTTONS,
  CONTROLLER_SHORTCUT_MAX_INPUTS,
  CONTROLLER_SHORTCUT_MIN_INPUTS,
  CONTROLLER_SHORTCUT_ACTIONS,
  CONTROLLER_TRIGGER_OPTIONS,
  isEmbeddedGuide,
  NATIVE_DEFAULT_SHORTCUTS,
  OEM_EMPTY_SNAPSHOT,
  actionById,
  isControllerShortcutActionVisible,
  defaultParameters,
  newControllerShortcutRule,
  normalizeControllerShortcutRule,
  nativeDefaultRule,
  reconcileControllerShortcutRules,
  readControllerShortcutRules,
  mergeControllerShortcutDraft,
  shortcutRecordMode,
  shortcutPreviewKind,
  isHandheldExtendedKey,
  keyboardCodePattern,
  validateControllerShortcutRules, isStandaloneLeft, standaloneLeftHint, protectMouseShortcuts,
  type ControllerButtonCode,
  type ControllerShortcutInput,
  type ControllerShortcutRecordMode,
  type ControllerShortcutRule,
  type OemKeysSnapshot,
} from '@/bridge/controllerShortcutRules';

export interface ControllerShortcutPresetDraft { name:string; rules:ControllerShortcutRule[]; apps?:Array<{name:string;path:string}>; }
const props = withDefaults(defineProps<{ feedbackOrigin?: KeyFeedbackScope | null; presetDraft?: ControllerShortcutPresetDraft; initialActionId?: string; persona?: string; teleportTo?: string | HTMLElement; layoutVariant?: 'dock' | 'inline' | 'popover'; globalActionsLayout?: 'top' | 'bottom' | 'split'; inputFlowVariant?: 'quick' | 'confirm' | 'picker'; outputActionVariant?: 'tiles' | 'steps' | 'library' }>(), { persona: '', teleportTo: 'body', layoutVariant: 'popover', globalActionsLayout: 'top', inputFlowVariant: 'quick', outputActionVariant: 'tiles' });
const emit = defineEmits<{ (event: 'close', restoreFocus: boolean): void; (event:'preset-apply',rules:ControllerShortcutRule[]):void }>();
const acquireBackgroundHold = inject(controllerEditorBackgroundHoldKey, null);
let releaseBackgroundHold: (() => void) | null = null;
function holdCoveredBackground(): void {
  if (!releaseBackgroundHold) releaseBackgroundHold = acquireBackgroundHold?.() || null;
}
function releaseCoveredBackground(): void {
  releaseBackgroundHold?.();
  releaseBackgroundHold = null;
}
const dialogEl = ref<HTMLElement | null>(null);
const overlayEl = ref<HTMLElement | null>(null);
const previewStageEl = ref<HTMLElement | null>(null);
let previewResizeObserver: ResizeObserver | null = null;
let previewStageWidth = -1, previewStageHeight = -1;
function observePreviewStage(): void {
  const stage = previewStageEl.value;
  if (!stage || typeof ResizeObserver !== 'function') return;
  // ResizeObserver reports unzoomed content-box CSS pixels. Read once per
  // real resize; per-focus cqw/cqh dependencies made SVG layout iterate.
  previewResizeObserver = new ResizeObserver(entries => {
    for (const entry of entries) {
      if (entry.target !== stage) continue;
      const { width, height } = entry.contentRect;
      if (!(width > 0 && height > 0)) continue;
      if (width !== previewStageWidth) { previewStageWidth = width; stage.style.setProperty('--mirror-stage-width', `${width}px`); }
      if (height !== previewStageHeight) { previewStageHeight = height; stage.style.setProperty('--mirror-stage-height', `${height}px`); }
    }
  });
  previewResizeObserver.observe(stage);
}
const { scale: editorScale, stageStyle } = useControllerEditorViewport(overlayEl);
const snapshot = ref<InputSettingsSnapshot | null>(null);
const selectedDiagramPersona = ref('');
const quickAppChoices = ref<Array<{value:string;label:string}>>([]);
const diagramPersonaOptions = [{value:'steamdeck',label:'Steam Deck'},{value:'dualsense-edge',label:'PS5'},{value:'elite',label:'Xbox'}];
watch(()=>props.persona,()=>{selectedDiagramPersona.value=''});
const keyboardLiveCodes=useKeyboardPressFeedback(dialogEl);
const diagramPersona = computed(() => selectedDiagramPersona.value || props.persona || (snapshot.value?.outputTarget?.buttonMappingEnabled ? snapshot.value.outputTarget.persona : 'xbox'));
const diagramSelection = computed(() => {
  const persona = controllerDiagramPersona(diagramPersona.value);
  return persona === 'ps5' ? 'dualsense-edge' : persona === 'xbox' ? 'elite' : persona;
});
const diagramTitle = computed(() => diagramPersonaOptions.find(option => option.value === diagramSelection.value)!.label);
async function chooseDiagram(value: string | number, accepted: () => void): Promise<void> {
  const previous = diagramSelection.value;
  if (triggerDisabled.value || closing.value || editorDisposed) return;
  await nextTick();
  if (!canEditDraft() || previous !== diagramSelection.value || previous === value) return;
  const option = diagramPersonaOptions.find(candidate => candidate.value === value);
  if (!option) return;
  selectedDiagramPersona.value = option.value;
  accepted();
}
const gamepad = ref<GamepadSettings>({ enabled: true, bDoubleMinimize: true, startDoubleF7: false, tdpShortcut: true, fpsShortcut: true, killGame: true, openKeyboard: true, returnDesktop: true, mouseToggle: true, mouseBackend: 'ymcc' });
const rules = ref<ControllerShortcutRule[]>([]);
const activeId = ref('');
const previewFocus = useShortcutPreviewFocus();
const managementId = ref('');
const outputPickerOpen = ref(false);
const newDraft = ref<ControllerShortcutRule|null>(null);
const newStep = ref<'input'|'trigger'|'output'|'finish'>('input');
const newOutputChosen = ref(false);
const creationProblem = ref('');
const creating = computed(()=>Boolean(newDraft.value && activeId.value===newDraft.value.id));
const creationSteps = [{id:'input',label:'录制输入'},{id:'trigger',label:'设置触发'},{id:'output',label:'选择动作'},{id:'finish',label:'完成新建'}] as const;
const creationHelp = computed(()=>({input:inputMethod.value==='oem'?'选择专用键或背部按键，点击“使用所选按键”继续。':'点击“录制输入”，按下你要用的组合，再全部松开。',trigger:'选择按下、长按或双击，决定什么时候执行动作。',output:'点击“点击更换动作”，选择这个组合要执行的功能。',finish:'核对输入和输出，点击“完成新建”加入动作列表。'})[newStep.value]);
const dirty = ref(false);
const closeConfirm = ref(false);
const closeCancel = ref<HTMLButtonElement | null>(null);
const closeDialog = ref<HTMLElement | null>(null);
const closeSaving = ref(false);
const closeProblem = ref('');
const editorFeedback = createPopupKeyFeedback(), closeFeedback = createPopupKeyFeedback(), managementFeedback = createPopupKeyFeedback();
const closing = ref(false);
function managementPanel() {
  return dialogEl.value?.querySelector<HTMLElement>('[data-gp-modal="controller-action-management"]') ?? null;
}
function ownsFeedbackLayer(panel: HTMLElement | null): boolean {
  if (!panel || editorDisposed || !panel.isConnected || !isControlAvailable(panel)) return false;
  const root = panel.getRootNode() as Document | ShadowRoot;
  return topGamepadModal(root) === panel && !openGamepadDropdown(panel, undefined, root);
}
function canUseEditorControl(event: MouseEvent): boolean {
  const target = event.currentTarget;
  return target instanceof HTMLElement && isControlAvailable(target) && gamepadTargetInCurrentLayer(target);
}
function confirmFeedback(panel: HTMLElement | null, origin: KeyFeedbackScope | null) {
  if (origin && ownsFeedbackLayer(panel)) sendKeyFeedback('DefaultOk', panel, origin);
}
const hasUnsavedChanges = computed(() => dirty.value || Boolean(newDraft.value || pendingCombination.value));
let closeFocus: HTMLElement | null = null;
const busy = ref(false);
const status = ref('读取规则配置…');
const recordMode = ref<ControllerShortcutRecordMode>('controller');
const inputMethod = ref<'record' | 'oem'>('record');
const recording = ref(false);
const recordingBusy = ref(false);
const recordingStatus = ref('选择录制模式后开始录入组合输入。');
// Keep an in-progress capture separate from the saved rule. Cancelling a
// recording must leave the previous shortcut untouched.
const recordingInputs = ref<ControllerShortcutInput[]>([]);
const pendingCombination = ref<ControllerShortcutInput[] | null>(null);
watch(() => props.inputFlowVariant, () => { pendingCombination.value = null; cancelRecording(); });
const widthOwner = `controller-editor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
let editorDisposed = false;
let editorLoadRevision = 0;
const ownsMainWindow = isNativeRuntime && !/[?&]__ymccChild=\d+/.test(window.location.hash);
let editorWidthActive = false, editorWidthReleased = false;
const canOwnEditorWidth = () => ownsMainWindow && editorWidthActive && !editorWidthReleased && !editorDisposed && !closing.value;
const setEditorWindowWidth = createSimulationEditorWidth(
  () => canOwnEditorWidth() ? captureSharedPowerPublicationPermit() : null,
  async permit => {
    try {
      const receipt = await windowApi.controllerEditorWidth(widthOwner, true, 2, permit);
      if (!receipt.ok && canOwnEditorWidth() && permit.current()) status.value = '当前窗口未能加宽，请检查窗口状态。';
      return receipt;
    } catch {
      if (canOwnEditorWidth() && permit.current()) status.value = '窗口加宽失败，仍可继续编辑。';
      return { ok: false };
    }
  }, () => windowApi.controllerEditorWidth(widthOwner, false),
);
function releaseEditorWindowWidth(): Promise<void> {
  editorWidthReleased = true;
  return setEditorWindowWidth.drain();
}
defineExpose({ releaseEditorWindowWidth });
const allActionOptions = CONTROLLER_SHORTCUT_ACTIONS.filter((action) => action.available).map((action) => ({ value: action.id, label: `${action.category} · ${action.label}` }));
const holdTimeOptions = [100, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000].map((value) => ({ value, label: `${value} ms` }));
const doubleTimeOptions = holdTimeOptions.filter(option => option.value >= 200 && option.value <= 2000);
const repeatHoldTimeOptions = [{ value: 0, label: '立即（0 ms）' }, ...holdTimeOptions];
const repeatIntervalOptions = [40, 60, 80, 100, 150, 200, 250, 300, 500, 750, 1000].map((value) => ({ value, label: `${value} ms` }));
const visibleRules = computed(() => [...rules.value.filter((rule) => isControllerShortcutActionVisible(rule.actionId)), ...(newDraft.value ? [newDraft.value] : [])]);
const RULES_PER_PAGE = 10;
const rulePage = ref(0);
const rulePageCount = computed(() => Math.max(1, Math.ceil(visibleRules.value.length / RULES_PER_PAGE)));
const safeRulePage = computed(() => Math.min(rulePage.value, rulePageCount.value - 1));
const pagedRules = computed(() => visibleRules.value.slice(safeRulePage.value * RULES_PER_PAGE, (safeRulePage.value + 1) * RULES_PER_PAGE));
function turnRulePage(delta: number, event: MouseEvent): void {
  if (!canEditDraft()) return;
  const next = Math.max(0, Math.min(rulePageCount.value - 1, safeRulePage.value + delta));
  if (next === safeRulePage.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const panel = overlayEl.value;
  const focused = document.activeElement;
  rulePage.value = next;
  managementId.value = '';
  previewFocus.reset();
  void nextTick(() => {
    if (!canEditDraft() || overlayEl.value !== panel || safeRulePage.value !== next) return;
    if (document.activeElement !== focused && document.activeElement !== document.body) return;
    const first = dialogEl.value?.querySelector<HTMLElement>('.rule-list .rule-row:not(:disabled)');
    if (first && first.dataset.ruleId === pagedRules.value[0]?.id && focusGamepadElement(first)) confirmFeedback(panel, origin);
  });
}
const activeRule = computed(() => visibleRules.value.find((rule) => rule.id === activeId.value) || null);
// Hover/focus previews a rule without changing the rule being edited.
const previewRule = computed(() => {
  if (recording.value || recordingBusy.value || newDraft.value || pendingCombination.value || managementId.value || outputPickerOpen.value) return activeRule.value;
  return pagedRules.value.find(rule => rule.id === previewFocus.activeId.value) || activeRule.value;
});
const virtualTargetPolicy = useVirtualTargetPolicy();
const activeAction = computed(() => {
  const action = activeRule.value ? actionById(activeRule.value.actionId) : undefined;
  if (action?.id === 'app.launchQuickApp') return { ...action, parameters: action.parameters?.map(parameter => parameter.id === 'appPath' ? { ...parameter, options: quickAppChoices.value } : parameter) };
  if (action?.id !== 'input.virtualGamepadToggle') return action;
  return { ...action, description: action.description + (virtualTargetPolicy.value?.steamDeckSelfOutputBlocked ? ' ' + STEAM_DECK_SELF_OUTPUT_MESSAGE : ''),
    parameters: action.parameters?.map(parameter => parameter.id === 'preset'
      ? { ...parameter, options: virtualTargetOptions(parameter.options || [], virtualTargetPolicy.value) } : parameter) };
});
const actionParameters = computed(() => activeAction.value?.parameters?.filter(parameter => parameter.presentation !== 'key-grid' && !(activeAction.value?.id === 'input.frontendButton' && parameter.id === 'button')) || []);
const validation = computed(() => validateControllerShortcutRules(rulesToValidate(rules.value), oemKeys.value));
const inputIssue = computed(()=>creationProblem.value || validation.value[0] || '');
const notice = computed(()=>/失败|异常|已保存|已取消全部|无法|未能|已加入|草稿已保留|本机不可用/.test(status.value)?status.value:'');

// ── 掌机专用键（背部/专用）输入：机型库清单由 native oem.keys.get 提供 ──
const oemKeys = ref<OemKeysSnapshot>(OEM_EMPTY_SNAPSHOT);
const oemSupported = computed(() => oemKeys.value.supported);
const oemCaptureUnavailableHint = '此按键的输入暂不可用';
function hasUnavailableOemInput(inputs: readonly ControllerShortcutInput[]): boolean {
  return inputs.some((input) => input.source === 'oem' && oemKeys.value.keys.some((key) => key.keyId === input.code && key.captureImplemented === false));
}
function rulesToValidate(entries: ControllerShortcutRule[]): ControllerShortcutRule[] {
  return entries.filter((rule) => isControllerShortcutActionVisible(rule.actionId) || hasUnavailableOemInput(rule.inputs));
}
const activeOemInput = computed(() => activeRule.value?.inputs.find((input) => input.source === 'oem') ?? null);
const previewInputs = computed(() => recording.value ? recordingInputs.value : inputMethod.value === 'oem' && pendingCombination.value ? pendingCombination.value : previewRule.value?.inputs || []);
const previewKind = computed(() => shortcutPreviewKind(previewInputs.value));
const previewKeyboardKeys = computed(() => previewInputs.value.filter(input => input.source === 'keyboard' || input.source === 'mouse'));
const highlightedOemKeys = computed(() => previewInputs.value.filter(input => input.source === 'oem').map(input => input.code));
const activeOemKey = computed(() => {
  const input = activeOemInput.value;
  if (!input) return undefined;
  return oemKeys.value.keys.find((key) => key.keyId === input.code);
});
/** WMI 一次性事件（MSI CLAW/QS）仅支持 press/double；hold/release/repeat 禁用 */
const activeEmbeddedGuide = computed(() => activeRule.value?.inputs.some(isEmbeddedGuide) || false);
const activeOemClickOnly = computed(() => !activeEmbeddedGuide.value && (activeRule.value?.inputs.some(input => input.source === 'oem' && oemKeys.value.keys.some(key => key.keyId === input.code && key.triggerCapability === 'click-only')) || false));
const oemTriggerOptions = computed(() => {
  if (activeEmbeddedGuide.value) return CONTROLLER_TRIGGER_OPTIONS.filter((option) => option.value === 'press');
  if (['input.gyroPower','os.gameRecord','os.gameScreenshot'].includes(activeRule.value?.actionId ?? '') && !activeOemClickOnly.value) return CONTROLLER_TRIGGER_OPTIONS.filter((option) => option.value !== 'repeat');
  if (!activeOemClickOnly.value) return CONTROLLER_TRIGGER_OPTIONS;
  return CONTROLLER_TRIGGER_OPTIONS.filter((option) => option.value === 'press' || option.value === 'double');
});
const triggerOptions = computed(() => {
  const rule = activeRule.value;
  return rule?.actionId.startsWith('keyboard.') && parseKeyboardSequence(rule.params.keySequence)?.mode === 'toggle'
    ? oemTriggerOptions.value.filter(option => option.value !== 'repeat') : oemTriggerOptions.value;
});
const showTriggerControls = computed(() => (!creating.value || newStep.value === 'trigger') &&
  (!outputPickerOpen.value || props.outputActionVariant === 'library'));
const triggerDisabled = computed(() => busy.value || recording.value || recordingBusy.value);
const rogFrontKey = computed(() => {
  if (!oemSupported.value || !oemKeys.value.keys.some(k => k.keyId === 'rog-xbox-guide') ||
      activeRule.value?.inputs.length !== 1) return '';
  return activeOemKey.value?.keyId === 'cc' ? 'F19' : activeOemKey.value?.keyId === 'lib' ? 'F20' : '';
});
const rogSourceOptions = computed(() => [
  { value: 'hid', label: '原始信号' },
  ...(activeOemKey.value?.rogObservedKey === rogFrontKey.value || activeRule.value?.params.rogSourceKey === rogFrontKey.value
    ? [{ value: rogFrontKey.value, label: rogFrontKey.value }] : []),
  ...(activeOemKey.value?.rogVolumeKey ? [{ value: activeOemKey.value.rogVolumeKey,
    label: activeOemKey.value.rogVolumeKey === 'SharedVolumeDown' ? '两键共用音量减' : '音量减' }] : []),
]);
function chooseRogSource(value: string | number, event: MouseEvent): void {
  runDraftCommand(event, () => {
    const current = activeRule.value;
    const key = rogFrontKey.value;
    if (!current || !key || triggerDisabled.value ||
        (value !== 'hid' && value !== activeOemKey.value?.rogVolumeKey &&
         (value !== key || activeOemKey.value?.rogObservedKey !== key))) return false;
    const params = { ...current.params };
    if (value === 'hid') delete params.rogSourceKey;
    else params.rogSourceKey = value;
    updateRule({ params });
    return true;
  });
}
const triggerHasTiming = computed(() => triggerOptions.value.some(option => option.value === activeRule.value?.trigger));
function chooseTrigger(value: string | number, event: MouseEvent): void {
  runDraftCommand(event, () => {
    const rule = activeRule.value;
    const option = triggerOptions.value.find(candidate => candidate.value === value);
    if (!showTriggerControls.value || !rule || !option) return false;
    if (rule.trigger === option.value && !needsExplicitRepair('trigger')) return false;
    updateRule({ trigger: option.value as ControllerShortcutRule['trigger'] });
    return true;
  });
}
function changeInputMethod(value: 'record' | 'oem', event: MouseEvent): void {
  if (value === inputMethod.value) return;
  runDraftCommand(event, () => {
    cancelRecording();
    pendingCombination.value = null;
    inputMethod.value = value;
    recordingStatus.value = value === 'oem' ? '选择真实专用键或背部按键，无需按下实体键。' : '按下录制后输入组合；将尝试临时屏蔽专用按键的原动作。';
    return true;
  }, true);
}
function bindOemKey(keyId: string, event: MouseEvent): void {
  if (inputMethod.value !== 'oem') return;
  runDraftCommand(event, () => {
    const key = oemKeys.value.keys.find((candidate) => candidate.keyId === keyId);
    if (!oemSupported.value || !key || key.captureImplemented === false) return false;
    const before = pendingCombination.value ?? activeRule.value?.inputs.filter(input => input.source === 'oem') ?? [];
    const present = before.some(input => input.source === 'oem' && input.code === keyId);
    if (!present && before.length >= CONTROLLER_SHORTCUT_MAX_INPUTS) {
      recordingStatus.value = '最多选择 4 个输入，请先取消一个按键。';
      return false;
    }
    pendingCombination.value = present ? before.filter(input => input.source !== 'oem' || input.code !== keyId) : [...before, { source: 'oem', code: keyId }];
    recordingStatus.value = '已更新预览，点击“使用所选按键”确认。';
    return true;
  });
}
function confirmOemCombination(event: MouseEvent): void {
  const inputs = pendingCombination.value;
  const rule = activeRule.value;
  if (inputMethod.value !== 'oem' || !inputs?.length || !rule) return;
  runDraftCommand(event, () => {
    if (hasUnavailableOemInput(inputs)) return false;
    const panel = overlayEl.value;
    const focused = document.activeElement;
    const changed = stageCombination(inputs);
    // Armoury Crate can leave a saved volume assignment while the hardware
    // sends its original key. Only recording or an explicit source choice can select it.
    recordingStatus.value = '已使用所选按键，请应用保存。';
    void nextTick(() => {
      if (!canEditDraft() || overlayEl.value !== panel || activeRule.value?.id !== rule.id ||
          inputMethod.value !== 'oem' || pendingCombination.value !== null) return;
      if (document.activeElement === focused || document.activeElement === document.body) focusEditorControl(true);
    });
    return changed;
  });
}

function cancelOemCombination(event: MouseEvent): void {
  if (inputMethod.value !== 'oem' || pendingCombination.value === null) return;
  runDraftCommand(event, () => {
    pendingCombination.value = null;
    return true;
  });
}

function commitCombination(inputs: ControllerShortcutInput[]): boolean {
  const current = activeRule.value;
  if (!current) return false;
  // A chord recorded in a different order is still the same binding.
  const changed = inputs.length > 0 && (inputs.length !== current.inputs.length ||
    inputs.some(input => !current.inputs.some(previous => inputIdentity(previous) === inputIdentity(input))));
  const clickOnly = inputs.some(input => input.source === 'oem' && oemKeys.value.keys.some(key => key.keyId === input.code && key.triggerCapability === 'click-only'));
  const resetTrigger = changed || (inputs.some(isEmbeddedGuide) && current.trigger !== 'press') ||
    (clickOnly && current.trigger !== 'press' && current.trigger !== 'double');
  updateRule({ inputs, ...(resetTrigger ? { trigger: 'press' as const } : {}) });
  return resetTrigger;
}
function stageCombination(inputs: ControllerShortcutInput[]): boolean {
  pendingCombination.value = null;
  const changed = commitCombination(inputs);
  recordMode.value = shortcutRecordMode(inputs);
  const advanced = creating.value && newStep.value !== 'trigger';
  if (creating.value) {newStep.value='trigger';creationProblem.value=''}
  return changed || advanced;
}

function acceptCombination(): void {
  if (!pendingCombination.value || busy.value || recording.value || recordingBusy.value) return;
  if (hasUnavailableOemInput(pendingCombination.value)) { status.value = oemCaptureUnavailableHint; return; }
  commitCombination(pendingCombination.value);
  pendingCombination.value = null;
}
function toggleManualButton(code: string): void {
  if (!activeRule.value || busy.value || recording.value || recordingBusy.value || !controllerCodes.has(code as ControllerButtonCode)) return;
  const inputs = activeRule.value.inputs.filter(input => input.source === 'controller');
  const present = inputs.some(input => input.code === code);
  if (!present && inputs.length >= CONTROLLER_SHORTCUT_MAX_INPUTS) return;
  commitCombination(present ? inputs.filter(input => input.code !== code) : [...inputs, { source: 'controller', code }]);
}
function clearCombination(event: MouseEvent): void {
  runDraftCommand(event, () => {
    if (inputMethod.value === 'oem') {
      if (!(pendingCombination.value ?? activeRule.value?.inputs)?.length) return false;
      pendingCombination.value = [];
      recordingStatus.value = '已清空选择，请选择专用键或背部按键。';
      return true;
    }
    if (!activeRule.value?.inputs.length) return false;
    pendingCombination.value = null;
    if (recordMode.value === 'oem') clearOemInputs();
    else updateRule({ inputs: [] });
    return true;
  });
}
function clearOemInputs(): void {
  if (!activeRule.value) return;
  updateRule({ inputs: [] });
  status.value = '已清空专用键绑定。';
}
const actionOptions = computed(() => allActionOptions);
const highlightedButtons = computed(() => {
  const inputs = previewInputs.value;
  return inputs
    .filter((input) => input.source === 'controller')
    .map((input) => CONTROLLER_BUTTONS.find((item) => item.value === input.code)?.gamepadIndex)
    .filter((value): value is number => value !== undefined);
});
// The saved button-mapping section is a configuration draft.  It is not a
// Coordinator/InputHost runtime receipt, so legacy or unknown persisted
// `closure: CLOSED` fields must not be presented as an executed route.
const closure = computed(() => 'UNENCLOSED');
function formatInputs(inputs: readonly ControllerShortcutInput[]): string {
  return formatControllerShortcutDisplayInputs(inputs, diagramPersona.value, oemKeys.value);
}
const activeInputText = computed(() => {
  if (recording.value) return formatInputs(recordingInputs.value) || '等待录入组合输入';
  return previewRule.value ? formatInputs(previewInputs.value) || '尚未录入组合输入' : '未选择规则';
});

const controllerCodes = new Set(CONTROLLER_BUTTONS.map((item) => item.value));
const desktopHeld = new Set<string>();
const mouseOwners = new Map<string, number>();
const desktopRecorded = new Map<string, ControllerShortcutInput>();
let nativeHeld = false;
const nativeRecorded = new Map<string, ControllerShortcutInput>();
// Only set by a session-matched native receipt after a complete built-in pair.
let recordedRogSource: 'F19' | 'F20' | 'VolumeDown' | 'SharedVolumeDown' | undefined;
let desktopReleaseTimer: ReturnType<typeof window.setTimeout> | null = null;
let recordingBlurTimer: ReturnType<typeof window.setTimeout> | null = null;
let recordingSuppressionTimer: ReturnType<typeof window.setTimeout> | null = null;
let recordingGeneration = 0;
let recordingPermit: ReturnType<typeof captureSharedPowerPublicationPermit> = null;
let recordingSession = '';
let stopRecordingPower: (() => void) | undefined;
const recordingAdmitted = () => !isNativeRuntime || recordingPermit?.current() === true;
let nativeRecordingStop: Promise<void> = Promise.resolve();

let stopGamepadRecording: (() => void) | null = null;
let stopGamepadRecordingState: (() => void) | null = null;

function inputIdentity(input: ControllerShortcutInput): string {
  return `${input.source}:${input.code}`;
}

function uniqueInputs(inputs: readonly ControllerShortcutInput[]): ControllerShortcutInput[] {
  return inputs.filter((input, index, all) => all.findIndex((candidate) => inputIdentity(candidate) === inputIdentity(input)) === index);
}

function controllerInputs(...codes: ControllerButtonCode[]): ControllerShortcutInput[] {
  return codes.map((code) => ({ source: 'controller', code }));
}
function cloneRules(value: ControllerShortcutRule[]): ControllerShortcutRule[] {
  return value.map((rule) => ({ ...rule, inputs: rule.inputs.map((input) => ({ ...input })), params: { ...rule.params } }));
}
function nativeEnabledMap(): Record<string, boolean> {
  return Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map((definition) => [definition.defaultKey, gamepad.value[definition.defaultKey]]));
}
/** 新建规则的默认动作：优先未占用的可用动作（仅作便利默认，不再限制重复绑定）。 */
function availableActionId(): string {
  if (props.initialActionId && CONTROLLER_SHORTCUT_ACTIONS.some(action => action.id === props.initialActionId && action.available)) return props.initialActionId;
  const occupied = new Set(rules.value.filter((rule) => rule.enabled).map((rule) => rule.actionId));
  return allActionOptions.find((option) => actionById(option.value)?.available && !occupied.has(option.value))?.value
    ?? allActionOptions.find((option) => actionById(option.value)?.available)?.value
    ?? allActionOptions[0]?.value
    ?? 'window.summon';
}
function selectRule(id: string, manage = false, origin: KeyFeedbackScope | null = null): void {
  if (recording.value || recordingBusy.value || (manage && busy.value)) return;
  previewFocus.reset();
  const selected = visibleRules.value.find((rule) => rule.id === id);
  inputMethod.value = 'record';
  pendingCombination.value = null;
  activeId.value = selected?.id || '';
  const nextManagement = manage && selected?.id !== newDraft.value?.id ? activeId.value : '';
  if (managementId.value !== nextManagement) managementFeedback.close(false, null);
  managementId.value = nextManagement;
  outputPickerOpen.value=false;creationProblem.value='';
  if (selected) rulePage.value = Math.floor(visibleRules.value.findIndex(rule => rule.id === selected.id) / RULES_PER_PAGE);
  if (selected) recordMode.value = shortcutRecordMode(selected.inputs);
  if (managementId.value) {
    const owner = managementId.value;
    void nextTick(() => {
      if (!editorDisposed && managementId.value === owner) {
        const panel = managementPanel();
        if (ownsFeedbackLayer(panel)) {
          managementFeedback.show(panel, origin);
          focusGamepadElement(panel?.querySelector<HTMLElement>('[role="switch"]') ?? null);
        }
      }
    });
  }
}
function focusRuleCard(id: string): void {
  if (editorDisposed) return;
  const root = dialogEl.value;
  const card = Array.from(root?.querySelectorAll<HTMLElement>('.rule-row') || []).find(el => el.dataset.ruleId === id);
  focusGamepadElement(card || root?.querySelector<HTMLElement>('.new-action:not(:disabled)') || null);
}
function openActionManagement(id: string, event: MouseEvent): void {
  if (!canEditDraft() || !(event.currentTarget instanceof HTMLElement) || !isControlAvailable(event.currentTarget)) return;
  if (id === newDraft.value?.id) {
    if (id === activeId.value) return;
    const confirm = captureKeyFeedbackAction(event);
    selectRule(id);
    if (id === activeId.value) confirm?.();
    return;
  }
  selectRule(id, true, captureKeyFeedbackPopupActivation(event));
}
function canManageRule(id: string): boolean {
  return managementId.value === id && activeRule.value?.id === id && !triggerDisabled.value &&
    !closing.value && ownsFeedbackLayer(managementPanel());
}
function commitRuleEnabled(id: string, enabled: boolean, accepted: () => void): void {
  const rule = activeRule.value;
  if (!rule || !canManageRule(id) || enabled === rule.enabled) return;
  if (enabled && rule.actionId === 'input.virtualGamepadToggle') {
    const blocked = virtualTargetSelectionError(rule.params.preset ?? 'steamdeck', currentVirtualTargetPolicy());
    if (blocked) { status.value = '本机不可用：' + blocked; return; }
  }
  updateRule({ enabled });
  accepted();
}
function closeActionManagement(origin: KeyFeedbackScope | null): void {
  const owner = managementId.value;
  if (!owner || !canManageRule(owner)) return;
  managementFeedback.close(true, origin);
  managementId.value = '';
  void nextTick(() => { if (!managementId.value) focusRuleCard(owner); });
}
function managementKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  const popup = event.currentTarget as HTMLElement;
  const controls = Array.from(popup.querySelectorAll<HTMLElement>('button:not(:disabled)'));
  if (!controls.length) return;
  const active = (popup.getRootNode() as Document | ShadowRoot).activeElement;
  const index = controls.indexOf(active as HTMLElement);
  event.preventDefault();
  focusGamepadElement(controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]);
}
// Keep explicit repairs apart from normalized-value diffs, and carry them through CAS retry.
const explicitFields = new Map<string, Set<keyof ControllerShortcutRule>>();
// The normalized draft may already display the user's intended repair.
const storedShortcutRecords = computed(() => {
  const records = new Map<string, Record<string, unknown> | null>();
  const rows = snapshot.value?.buttonMapping?.rules?.shortcutRules;
  if (Array.isArray(rows)) rows.forEach((row, index) => {
    const id = normalizeControllerShortcutRule(row, index)?.id;
    if (id) records.set(id, records.has(id) ? null : row);
  });
  return records;
});
function needsExplicitRepair(field: 'trigger' | 'params'): boolean {
  const rule = activeRule.value;
  if (!rule || props.presetDraft || newDraft.value || explicitFields.get(rule.id)?.has(field)) return false;
  const raw = storedShortcutRecords.value.get(rule.id);
  if (!raw || raw.actionId !== rule.actionId || !Object.prototype.hasOwnProperty.call(raw, field)) return false;
  if (field === 'trigger') return !CONTROLLER_TRIGGER_OPTIONS.some(option => option.value === raw.trigger);
  return raw.params === null;
}
function touch(): void { ++editorLoadRevision; dirty.value = true; }
function updateRule(patch: Partial<ControllerShortcutRule>): void {
  const current = activeRule.value;
  if (!current) return;
  // A source selection belongs only to the original single-key binding.
  if (patch.inputs && Object.prototype.hasOwnProperty.call(current.params, 'rogSourceKey') &&
      (patch.inputs.length !== 1 || current.inputs.length !== 1 ||
       inputIdentity(patch.inputs[0]) !== inputIdentity(current.inputs[0]))) {
    const params = { ...(patch.params ?? current.params) };
    delete params.rogSourceKey;
    patch = { ...patch, params };
  }
  // Repeat may start immediately; other triggers retain the native timing range.
  if (patch.trigger && patch.trigger !== 'repeat' && (patch.holdMs ?? current.holdMs) < 100) patch = { ...patch, holdMs: 100 };
  if (current.id === newDraft.value?.id) {newDraft.value={...current,...patch};return}
  const fields = explicitFields.get(current.id) || new Set<keyof ControllerShortcutRule>();
  for (const key of Object.keys(patch) as (keyof ControllerShortcutRule)[]) fields.add(key);
  explicitFields.set(current.id, fields);
  rules.value = rules.value.map((rule) => rule.id === current.id ? { ...rule, ...patch } : rule);
  touch();
}
function chooseAction(value: string | number, button?:string): void {
  const actionId = String(value);
  if (!isControllerShortcutActionVisible(actionId)) return;
  const sameAction = activeRule.value?.actionId === actionId;
  const ownedParameters = new Set(actionById(activeRule.value?.actionId || '')?.parameters?.map(parameter => parameter.id));
  const extensions = Object.fromEntries(Object.entries(activeRule.value?.params || {}).filter(([key]) => !ownedParameters.has(key) && (actionId.startsWith('keyboard.') || key !== 'keySequence')));
  const params = sameAction ? { ...activeRule.value!.params } : { ...extensions, ...defaultParameters(actionId) };
  if (actionId === 'input.frontendButton' && button) params.button = button;
  if (!sameAction && actionId === 'input.virtualGamepadToggle' && virtualTargetSelectionError(params.preset, currentVirtualTargetPolicy())) {
    params.preset = 'dualsense-edge';
    status.value = '本机不可选择 SteamDeck，新快捷预设为 PS5；可改选 Xbox。';
  }
  updateRule({
    actionId,
    params,
    ...(['input.gyroPower','os.gameRecord','os.gameScreenshot'].includes(actionId) && activeRule.value?.trigger === 'repeat' ? { trigger: 'press' as const } : {}),
  });
  if(creating.value){newOutputChosen.value=true;newStep.value='finish';creationProblem.value=''}
}
function choosePickerAction(actionId: string, accepted: () => void, button?:string): void {
  const rule = activeRule.value;
  if (!rule || closing.value || busy.value || recording.value || recordingBusy.value ||
      !isControllerShortcutActionVisible(actionId)) return;
  if (actionId === 'input.frontendButton' && !actionById(actionId)?.parameters?.find(p => p.id === 'button')?.options?.some(o => o.value === button)) return;
  if (rule.actionId === actionId && (!button || rule.params.button === button) && !(creating.value && !newOutputChosen.value)) return;
  chooseAction(actionId, button);
  accepted();
}
function outputLabel(rule: ControllerShortcutRule): string {
  const action = actionById(rule.actionId);
  if (rule.actionId === 'app.launchQuickApp') return '启动 · ' + (quickAppChoices.value.find(item=>item.value===rule.params.appPath)?.label || '选择快捷应用');
  if (rule.actionId === 'input.frontendButton') return action?.parameters?.[0].options?.find(option=>option.value===rule.params.button)?.label || action.label;
  if (rule.actionId.startsWith('keyboard.')) {
    const key = action?.parameters?.find(p => p.id === 'key')?.options?.find(o => o.value === rule.params.key)?.label || rule.params.key;
    return `键盘 · ${keyboardSequenceLabel(rule) || key || '未选按键'}`;
  }
  return action?.label || '未知动作';
}
function chooseKeyboardSequence(id: string, value: string, accept: (changed: boolean) => void): void {
  const rule = activeRule.value;
  if (!rule || rule.id !== id || !rule.actionId.startsWith('keyboard.') ||
      busy.value || closing.value || recording.value || recordingBusy.value || editorDisposed) return;
  const sequence = parseKeyboardSequence(value);
  if (!sequence) return;
  const repairTrigger = rule.trigger === 'repeat' && sequence.mode === 'toggle';
  const changed = value !== JSON.stringify(keyboardSequenceFor(rule));
  if (changed || repairTrigger) {
    updateRule({ ...(changed ? { params: { ...rule.params, keySequence: value } } : {}),
      ...(repairTrigger ? { trigger: 'press' as const } : {}) });
  }
  accept(changed || repairTrigger);
}
function chooseKeyboardOutput(id: string, keys: KeyboardOutputKey[], kind: 'single' | 'combo', accept: (changed: boolean) => void): void {
  const rule = activeRule.value;
  const primary = keys[keys.length - 1];
  if (!rule || rule.id !== id || !primary || keys.length > 4 || (kind === 'single' && keys.length !== 1) ||
      busy.value || closing.value || recording.value || recordingBusy.value || editorDisposed ||
      !keys.every(key => keyboardOutputKeyValid(key) && isControllerShortcutActionVisible(key.actionId))) return;

  const wasKeyboard = rule.actionId.startsWith('keyboard.');
  const hasSequence = wasKeyboard && Object.prototype.hasOwnProperty.call(rule.params, 'keySequence');
  const existing = hasSequence ? parseKeyboardSequence(rule.params.keySequence) : null;
  const firstStep = existing?.steps.find(step => 'keys' in step);
  const repairTrigger = existing?.mode === 'toggle' && rule.trigger === 'repeat';
  const advancing = creating.value && !newOutputChosen.value;
  const sameKeys = firstStep
    ? firstStep.keys.length === keys.length && firstStep.keys.every((key, index) => key.code === keys[index].code && key.actionId === keys[index].actionId)
    : !hasSequence && rule.actionId === primary.actionId && rule.params.key === primary.code && keys.length === 1;
  if (sameKeys) {
    if (repairTrigger) updateRule({ trigger: 'press' });
    if (advancing) { newOutputChosen.value = true; newStep.value = 'finish'; creationProblem.value = ''; }
    accept(Boolean(repairTrigger || advancing));
    return;
  }

  const owned = wasKeyboard ? null : new Set(actionById(rule.actionId)?.parameters?.map(parameter => parameter.id));
  const params = wasKeyboard ? { ...rule.params } : Object.fromEntries(Object.entries(rule.params).filter(([key]) => key !== 'keySequence' && !owned?.has(key)));
  params.key = primary.code;
  if (kind === 'combo' || existing || hasSequence) {
    const sequence = existing ?? { version: 1, steps: [], mode: 'once', repeatCount: 1, intervalMs: 150 };
    const steps = [...sequence.steps];
    if (firstStep) steps[steps.indexOf(firstStep)] = { ...firstStep, keys };
    else steps.unshift({ keys, holdMs: KEYBOARD_OUTPUT_HOLD_MS });
    const encoded = JSON.stringify({ ...sequence, steps });
    if (!parseKeyboardSequence(encoded)) return;
    params.keySequence = encoded;
  }
  updateRule({ actionId: primary.actionId, params, ...(repairTrigger ? { trigger: 'press' as const } : {}) });
  if (creating.value) { newOutputChosen.value = true; newStep.value = 'finish'; creationProblem.value = ''; }
  accept(true);
}
function isDefaultSummon(rule: ControllerShortcutRule): boolean {
  return rule.defaultKey === 'enabled' && rule.origin === 'native-default' && rule.actionId === 'window.summon';
}
async function updateTiming(key: 'holdMs' | 'doubleWindowMs' | 'intervalMs', value: string | number, accepted: () => void): Promise<void> {
  const current = activeRule.value;
  if (!current || typeof value !== 'number' || triggerDisabled.value || closing.value || editorDisposed) return;
  // Dropdown has retired its own menu. Let the DOM clear its expanded state before checking the editor layer.
  await nextTick();
  if (current !== activeRule.value || !showTriggerControls.value || !triggerHasTiming.value || !canEditDraft()) return;
  const trigger = current.trigger;
  const options = key === 'holdMs' ? (trigger === 'repeat' ? repeatHoldTimeOptions : trigger === 'hold' ? holdTimeOptions : [])
    : key === 'doubleWindowMs' ? (trigger === 'double' ? doubleTimeOptions : [])
    : trigger === 'repeat' ? repeatIntervalOptions : [];
  if (!options.some(option => option.value === value)) return;
  if (key === 'holdMs' && isDefaultSummon(current)) {
    // An explicit 500 ms edit is not the stored 500 ms factory template.
    const explicitSummonHold = value === 500;
    if (current.holdMs === value && (current.params.explicitSummonHold === true) === explicitSummonHold) return;
    updateRule({ holdMs: value, params: { ...current.params, explicitSummonHold } });
  } else {
    if (current[key] === value) return;
    updateRule({ [key]: value });
  }
  accepted();
}
function canEditParameter(): boolean {
  return !outputPickerOpen.value && (!creating.value || newStep.value === 'output' || newStep.value === 'finish') && canEditDraft();
}
function toggleActionHelp(event: MouseEvent): void {
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement) || !event.cancelable || event.defaultPrevented || event.button !== 0) return;
  const details = target.parentElement;
  if (!(details instanceof HTMLDetailsElement)) return;
  // Own the open-state change so the cue follows it for both native and gamepad clicks.
  event.preventDefault();
  if (closing.value || outputPickerOpen.value || !ownsFeedbackLayer(overlayEl.value) || !isControlAvailable(target)) return;
  const power = captureKeyFeedbackActivationPower(event);
  const open = !details.open;
  details.open = open;
  if (power && details.open === open) sendKeyFeedback('DefaultOk', target, power);
}
function updateParameter(id: string, value: string | number | boolean): boolean {
  const current = activeRule.value;
  const parameter = actionParameters.value.find(param => param.id === id);
  if (!current || !parameter) return false;
  const previous = current.params[id] ?? parameter.default;
  if (parameter.type === 'select') {
    if (typeof value !== 'string' || !parameter.options?.some(option => option.value === value)) return false;
    if (value === String(previous) && !needsExplicitRepair('params')) return false;
  } else if (parameter.type === 'boolean') {
    if (typeof value !== 'boolean' || value === Boolean(previous)) return false;
  } else if (typeof value !== 'number' || !Number.isFinite(value) || value === Number(previous) ||
             value < (parameter.min ?? -Infinity) || value > (parameter.max ?? Infinity)) return false;
  if (current.actionId === 'input.virtualGamepadToggle' && id === 'preset') {
    const blocked = virtualTargetSelectionError(value, currentVirtualTargetPolicy());
    if (blocked) { status.value = '本机不可用：' + blocked; return false; }
  }
  updateRule({ params: { ...current.params, [id]: value } });
  return true;
}
async function chooseParameter(id: string, value: string | number, accepted: () => void): Promise<void> {
  const rule = activeRule.value;
  if (!rule || triggerDisabled.value || closing.value || editorDisposed) return;
  // Do not mistake the dropdown's old DOM for a different open menu.
  await nextTick();
  if (rule === activeRule.value && canEditParameter() && updateParameter(id, value)) accepted();
}
function toggleParameter(event: MouseEvent, id: string, fallback: boolean | string | number): void {
  const target = event.currentTarget;
  const rule = activeRule.value;
  if (!rule || !canEditParameter() || !(target instanceof HTMLElement) || !isControlAvailable(target)) return;
  const value = !Boolean(rule.params[id] ?? fallback);
  const confirm = captureKeyFeedbackAction(event, value ? 'ToggleOn' : 'ToggleOff');
  if (updateParameter(id, value)) confirm?.();
}
function changeNumericParameter(id: string, event: Event): void {
  const target = event.currentTarget as HTMLInputElement;
  const previous = Number(activeRule.value?.params[id] ?? actionParameters.value.find(param => param.id === id)?.default);
  const value = target.valueAsNumber;
  if (!canEditParameter() || !isControlAvailable(target) || !target.validity.valid || !updateParameter(id, value)) {
    target.value = String(previous);
    return;
  }
  if (event.isTrusted) sendKeyFeedback('DefaultOk', target, captureKeyFeedbackPower());
}
function canEditDraft(allowRecording = false): boolean {
  return !closing.value && !busy.value && (allowRecording || !recording.value) && !recordingBusy.value && ownsFeedbackLayer(overlayEl.value);
}
function runDraftCommand(event: MouseEvent, apply: () => boolean, allowRecording = false): void {
  if (!canEditDraft(allowRecording)) return;
  const confirm = captureKeyFeedbackAction(event);
  if (apply()) confirm?.();
}
function addRule(): boolean {
  if(newDraft.value){selectRule(newDraft.value.id);return false}
  const next={...newControllerShortcutRule(`${Date.now()}-${rules.value.length}`,availableActionId()),inputs:[]};
  newDraft.value=next;newStep.value='input';newOutputChosen.value=false;creationProblem.value='';
  selectRule(next.id);
  void nextTick(()=>focusEditorControl());
  return true;
}
function cancelNewAction(): boolean {
  if(!creating.value)return false;
  newDraft.value=null;newOutputChosen.value=false;creationProblem.value='';
  selectRule(visibleRules.value[0]?.id||'');
  return true;
}
function finishNewAction(): boolean {
  if(!creating.value||!newDraft.value||newStep.value!=='finish'||!newOutputChosen.value)return false;
  const problems=validateControllerShortcutRules([newDraft.value],oemKeys.value);
  if(problems.length){creationProblem.value=problems[0];newStep.value='input';return false}
  const draft=newDraft.value;rules.value=[...rules.value,draft];newDraft.value=null;
  selectRule(draft.id);touch();status.value='新动作已加入列表，点击顶部“应用保存”保存。';
  return true;
}
function returnToInputStep(): boolean {
  if (!creating.value || newStep.value === 'input') return false;
  newStep.value = 'input';
  return true;
}
function continueToOutputStep(): boolean {
  if (!creating.value || newStep.value !== 'trigger') return false;
  newStep.value = 'output';
  void nextTick(() => {
    if (!canEditDraft() || !creating.value || newStep.value !== 'output') return;
    focusGamepadElement(dialogEl.value?.querySelector<HTMLElement>('.output-summary:not(:disabled)') || null);
  });
  return true;
}

function removeRule(id: string, event: MouseEvent): void {
  const current = activeRule.value;
  const target = event.currentTarget;
  if (!current || !canManageRule(id) || id === newDraft.value?.id || !(target instanceof HTMLElement) || !isControlAvailable(target)) return;
  const confirm = captureKeyFeedbackAction(event);
  const focused = document.activeElement;
  const index = visibleRules.value.findIndex((rule) => rule.id === current.id);
  rules.value = rules.value.filter((rule) => rule.id !== current.id);
  selectRule(visibleRules.value[Math.max(0, index - 1)]?.id || '');
  touch();
  confirm?.();
  const next = activeId.value;
  void nextTick(() => {
    if (activeId.value === next && canEditDraft() && (document.activeElement === document.body || document.activeElement === focused)) focusRuleCard(next);
  });
}
function restoreNativeDefaults(event: MouseEvent): void {
  if (!canEditDraft()) return;
  const resetFields = new Map<string, Set<keyof ControllerShortcutRule>>();
  const entries = NATIVE_DEFAULT_SHORTCUTS.map((definition) => {
    const template = nativeDefaultRule(definition.defaultKey, true);
    const previous = rules.value.find(rule => rule.origin === 'native-default' && rule.defaultKey === definition.defaultKey);
    const ownedParameters = new Set(actionById(previous?.actionId || '')?.parameters?.map(parameter => parameter.id));
    const extensions = Object.fromEntries(Object.entries(previous?.params || {}).filter(([key]) => !ownedParameters.has(key)));
    resetFields.set(template.id, new Set(Object.keys(template) as (keyof ControllerShortcutRule)[]));
    // Preset application returns these records directly to its outer draft;
    // retain unowned data here as well as at the global storage boundary.
    return { ...previous, ...template, params: { ...extensions, ...template.params } };
  });
  // Hidden legacy actions are not user-reachable, but resetting visible defaults
  // must not silently delete their previously saved definitions.
  const restored = [...entries, ...rules.value.filter((rule) => !isControllerShortcutActionVisible(rule.actionId) &&
    !(rule.origin === 'native-default' && NATIVE_DEFAULT_SHORTCUTS.some(definition => definition.defaultKey === rule.defaultKey)))];
  if (!newDraft.value && !pendingCombination.value && equalSettingsDocuments(rules.value, restored)) {
    if (props.presetDraft) return;
    const raw = snapshot.value?.buttonMapping?.rules;
    const baseline = readControllerShortcutRules(raw);
    const pending = dirty.value ? preserveControllerShortcutRecords(raw, baseline, rules.value, explicitFields) : raw?.shortcutRules;
    // Equal normalized rows can still hide a needed repair of stored fields.
    if (equalSettingsDocuments(pending, preserveControllerShortcutRecords(raw, baseline, restored, resetFields))) return;
  }
  const origin = captureKeyFeedbackPopupActivation(event);
  newDraft.value=null;creationProblem.value='';
  explicitFields.clear();
  for (const [id, fields] of resetFields) explicitFields.set(id, fields);
  gamepad.value = {
    ...gamepad.value,
    ...Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map((definition) => [definition.defaultKey, true])),
  };
  rules.value = restored;
  selectRule(entries.find((rule) => rule.enabled)?.id || entries[0]?.id || '');
  touch();
  status.value = '已恢复原版默认设置；点击“应用保存”后写入。';
  confirmFeedback(overlayEl.value, origin);
}
async function load(canAdopt = () => !editorDisposed, requireReady = false): Promise<boolean> {
  const revision = ++editorLoadRevision;
  const current = () => revision === editorLoadRevision && canAdopt();
  const preset = props.presetDraft;
  if (preset) {
    const catalog = await oemKeysGet().catch(() => OEM_EMPTY_SNAPSHOT);
    if (!current() || props.presetDraft !== preset) return false;
    rules.value=protectMouseShortcuts(cloneRules(preset.rules));quickAppChoices.value=(preset.apps||[]).map(app=>({value:app.path,label:app.name}));
    gamepad.value={...gamepad.value,...Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map(definition=>[definition.defaultKey,rules.value.some(rule=>rule.origin==='native-default'&&rule.defaultKey===definition.defaultKey&&rule.enabled)]))};
    oemKeys.value=catalog;previewFocus.reset();newDraft.value=null;creationProblem.value='';rulePage.value=0;
    selectRule(visibleRules.value.find(rule=>rule.enabled)?.id||visibleRules.value[0]?.id||'');explicitFields.clear();dirty.value=false;status.value='正在编辑 '+preset.name+' 的手柄预设，应用保存后由外层保存。';return true;
  }
  const permit = captureSharedPowerPublicationPermit();
  const [settings, currentGamepad, catalog] = await Promise.all([
    loadSettings(requireReady ? { requireReady: true } : undefined),
    summonGet(permit).catch(() => null),
    oemKeysGet().catch(() => OEM_EMPTY_SNAPSHOT),
  ]);
  if (!current() || props.presetDraft !== preset) return false;
  const live = currentGamepad && (isNativeRuntime !== true || permit?.current());
  if (!live && !hasStoredGlobalShortcuts(settings)) throw new Error('未能读取原生快捷开关，请重新读取');
  const sharedRules = globalShortcutContainer(settings);
  snapshot.value = { ...settings.input, buttonMapping: { ...settings.input.buttonMapping, rules: sharedRules } };
  const apps = settings.quickApps?.apps;
  quickAppChoices.value = Array.isArray(apps) ? apps.filter(app=>app && typeof app.path === 'string' && app.path && typeof app.name === 'string').map(app=>({value:app.path,label:app.name})) : [];
  if (live) gamepad.value = currentGamepad;
  oemKeys.value = catalog;
  const persisted = readControllerShortcutRules(sharedRules);
  // A current mode may own different native flags. Its applied output must not
  // replace saved global defaults while editing the shared rule list.
  const globalFlags = Object.fromEntries(persisted.filter(rule => rule.origin === 'native-default' && rule.defaultKey).map(rule => [rule.defaultKey!, rule.enabled]));
  const reconciled = hasStoredGlobalShortcuts(settings) ? { rules: persisted, seeded: 0 }
    : reconcileControllerShortcutRules(persisted, { ...nativeEnabledMap(), ...globalFlags });
  previewFocus.reset();
  newDraft.value=null;creationProblem.value='';rulePage.value=0;
  rules.value = protectMouseShortcuts(reconciled.rules);
  selectRule(visibleRules.value.slice(0, RULES_PER_PAGE).find((rule) => rule.enabled)?.id || visibleRules.value[0]?.id || '');
  explicitFields.clear();
  dirty.value = false;
  status.value = hasStoredGlobalShortcuts(settings) && !Array.isArray(sharedRules.shortcutRules)
    ? '规则表格式异常，已保留原数据。可点击“恢复默认”修复，或新建动作。'
    : reconciled.rules.some(rule => rule.enabled && isControllerShortcutActionVisible(rule.actionId) && isStandaloneLeft(rule.inputs))
    ? '已停用单独绑定鼠标左键的快捷键，请重新录制组合键。'
    : reconciled.seeded > 0
    ? `已按默认模板生成 ${reconciled.seeded} 条默认快捷；修改后点击“应用保存”才会写入配置。`
    : visibleRules.value.length ? '已读取规则草稿。修改后需点击“应用保存”才会写入配置。' : '尚无快捷规则。可在左侧新建动作，或在顶部恢复默认。';
  return true;
}
async function discardChanges(event: MouseEvent): Promise<void> {
  if (!canEditDraft() || !hasUnsavedChanges.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const panel = overlayEl.value;
  const canAdopt = () => !closing.value && overlayEl.value === panel && ownsFeedbackLayer(panel);
  busy.value = true;
  try {
    if (await load(canAdopt, true)) {
      status.value = '已取消全部未保存修改。';
      confirmFeedback(panel, origin);
    }
  } catch {
    if (canAdopt()) status.value = '重新读取配置失败，未应用的修改已保留。';
  }
  finally { busy.value = false; }
}
async function apply(): Promise<boolean> {
  if (newDraft.value) {creationProblem.value='请先完成或取消正在新建的动作。';return false}
  if (pendingCombination.value) { status.value = '请先确认新组合，或选择保留原组合。'; return false; }
  if ((!snapshot.value&&!props.presetDraft) || busy.value || recording.value) {
    if (recording.value) status.value = '请先完成或取消当前录制。';
    return false;
  }
  if (validation.value.length) { status.value = validation.value[0]; return false; }
  if(props.presetDraft){emit('preset-apply',cloneRules(rules.value));dirty.value=false;status.value='手柄预设草稿已更新，请在开机模式中保存更改。';return true;}
  const permit = captureSharedPowerPublicationPermit();
  const powerCurrent = () => permit?.current() ?? (isNativeRuntime !== true);
  const retired = () => { status.value = '电源状态已变化，草稿已保留；请在唤醒后重新应用。'; return false; };
  if (!powerCurrent()) return retired();
  const saveOptions = { globalShortcuts: true, powerPublication: permit ?? undefined };
  busy.value = true;
  try {
    const baseline = snapshot.value!;
    const draft = cloneRules(rules.value);
    let savedRules = draft;
    let storageBase = baseline.buttonMapping?.rules;
    let storageRules = readControllerShortcutRules(storageBase);
    const targetAllowed = () => powerCurrent() && !virtualTargetShortcutError(storageRules, savedRules, currentVirtualTargetPolicy());
    const blocked = virtualTargetShortcutError(storageRules, savedRules, currentVirtualTargetPolicy());
    if (blocked) { status.value = blocked; return false; }
    const patchFor = (entries: ControllerShortcutRule[]) => ({
      buttonMapping: { rules: { schemaVersion: 2, closure: 'UNENCLOSED', shortcutRules: preserveControllerShortcutRecords(storageBase, storageRules, entries, explicitFields) } },
    });
    let result = await compareAndSwapInputSettings(baseline.revision, patchFor(savedRules), targetAllowed, saveOptions);
    if (result.ok === false && !powerCurrent()) return retired();
    if (result.ok === false && result.reason === 'revision-conflict') {
      const merged = mergeControllerShortcutDraft(
        readControllerShortcutRules(baseline.buttonMapping?.rules), draft,
        readControllerShortcutRules(result.globalShortcutRules ?? result.value.buttonMapping?.rules),
        explicitFields,
      );
      if (merged.ok === false) {
        dirty.value = true;
        status.value = '此动作已被其他页面修改，当前草稿已保留；请重新读取后再编辑。';
        return false;
      }
      const problems = validateControllerShortcutRules(rulesToValidate(merged.rules), oemKeys.value);
      if (problems.length) { dirty.value = true; status.value = `合并未保存，草稿已保留：${problems[0]}`; return false; }
      savedRules = merged.rules;
      storageBase = result.globalShortcutRules ?? result.value.buttonMapping?.rules;
      storageRules = readControllerShortcutRules(storageBase);
      if (!powerCurrent()) return retired();
      result = await compareAndSwapInputSettings(result.value.revision, patchFor(savedRules), targetAllowed, saveOptions); // one retry only
    }
    if (result.ok === false) {
      dirty.value = true;
      status.value = result.reason === 'revision-conflict' ? '配置仍在变更，草稿已保留，请稍后再次应用。'
        : result.reason === 'write-failed' ? '保存失败，草稿已保留，请重试。'
        : result.reason === 'cancelled' ? '保存已取消，草稿已保留。' : '专属配置正在接管，草稿已保留。';
      return false;
    }
    const committed = result.globalShortcutRules ?? result.value.buttonMapping?.rules ?? {};
    snapshot.value = { ...result.value, buttonMapping: { ...result.value.buttonMapping, rules: committed } };
    rules.value = protectMouseShortcuts(readControllerShortcutRules(committed));
    explicitFields.clear();
    const acknowledgeRetiredCommit = () => {
      dirty.value = false;
      window.dispatchEvent(new CustomEvent('ipc:controller-shortcuts.updated'));
      status.value = '规则已保存；电源状态已变化，未确认默认快捷开关同步。';
      return false;
    };
    if (!powerCurrent()) return acknowledgeRetiredCommit();
    let nativeSyncFailed = false;
    try {
      const applied = await syncSummonShortcutRules(committed, permit);
      if (permit && !permit.current()) throw new Error('电源状态已变化');
      gamepad.value = applied;
    } catch { nativeSyncFailed = true; }
    if (!powerCurrent()) return acknowledgeRetiredCommit();
    dirty.value = nativeSyncFailed;
    // 单源同步（2026-09-28）：把原生开关推给前端手柄引擎，并通知控制器页卡片
    // 重新读取同一份规则，避免卡片停留在旧值（此前编辑器保存后两处不同步）。
    if (!nativeSyncFailed) window.dispatchEvent(new CustomEvent('ipc:gamepad.settings', { detail: gamepad.value }));
    window.dispatchEvent(new CustomEvent('ipc:controller-shortcuts.updated'));
    if (nativeSyncFailed) status.value = '规则已保存，但默认快捷开关未同步，草稿已保留，请再次应用。';
    else {
      const modeOverride = await loadSettings().then(hasModeShortcutOverride).catch(() => false);
      if (!powerCurrent()) { status.value = '全局规则已保存。'; return false; }
      status.value = modeOverride ? '全局快捷已保存；当前模式使用单独设置，跟随全局的模式会使用新快捷键。'
        : '全局规则已保存。重新打开后保留当前设置，请按键验证动作。';
    }
    return !nativeSyncFailed;
  } catch (error) { if (!powerCurrent()) return retired(); dirty.value = true; status.value = `保存失败：${(error as Error).message}`; return false; }
  finally {
    busy.value = false;
    void nextTick(() => {
      if (!powerCurrent()) return;
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || active.hasAttribute('disabled') || !active.isConnected) focusEditorControl(true);
    });
  }
}

async function applyFromClick(event: MouseEvent): Promise<void> {
  if (!canEditDraft() || closeConfirm.value || !dirty.value) return;
  const panel = overlayEl.value;
  const origin = captureKeyFeedbackPopupActivation(event);
  if (await apply() && overlayEl.value === panel) confirmFeedback(panel, origin);
}

function clearDesktopRecording(): void {
  desktopHeld.clear();
  mouseOwners.clear();
  desktopRecorded.clear();
  nativeHeld = false;
  nativeRecorded.clear();
  recordedRogSource = undefined;
  recordingInputs.value = [];
  if (desktopReleaseTimer !== null) { window.clearTimeout(desktopReleaseTimer); desktopReleaseTimer = null; }
  if (recordingBlurTimer !== null) { window.clearTimeout(recordingBlurTimer); recordingBlurTimer = null; }
  if (recordingSuppressionTimer !== null) { window.clearTimeout(recordingSuppressionTimer); recordingSuppressionTimer = null; }
}
async function stopNativeRecording(session = recordingSession): Promise<void> {
  if (!isNativeRuntime || !session) return;
  if (recordingSession === session) recordingSession = '';
  const stop = nativeRecordingStop.then(() => setShortcutRecording(false, session)).then(() => undefined).catch(() => undefined);
  nativeRecordingStop = stop;
  await stop;
}
function finishRecording(inputs: ControllerShortcutInput[]): void {
  if (!recording.value || !recordingAdmitted()) return;
  const normalized = uniqueInputs(inputs);
  if (hasUnavailableOemInput(normalized)) {
    cancelRecording(oemCaptureUnavailableHint);
    return;
  }
  recordingInputs.value = normalized.slice(0, CONTROLLER_SHORTCUT_MAX_INPUTS);
  if (normalized.length > CONTROLLER_SHORTCUT_MAX_INPUTS) {
    recordingStatus.value = `组合最多支持 ${CONTROLLER_SHORTCUT_MAX_INPUTS} 个输入按键，请取消后重新录制。`;
    return;
  }
  if (normalized.length < CONTROLLER_SHORTCUT_MIN_INPUTS) {
    recordingInputs.value = [];
    if (recordMode.value === 'keyboard-mouse') clearDesktopRecording();
    recordingStatus.value = `没有识别到输入，请按下至少一个手柄或键盘按键后松开。`;
    return;
  }
  if (isStandaloneLeft(normalized)) {
    cancelRecording(standaloneLeftHint);
    return;
  }
  stageCombination(normalized);
  // Apply after rebinding has discarded any source belonging to the old key.
  if (activeRule.value && rogFrontKey.value && recordedRogSource &&
      (recordedRogSource === rogFrontKey.value || recordedRogSource === activeOemKey.value?.rogVolumeKey))
    updateRule({ params: { ...activeRule.value.params, rogSourceKey: recordedRogSource } });
  recording.value = false;
  recordingPermit = null;
  recordingStatus.value = recordedRogSource === 'SharedVolumeDown' ? '已录入两键共用音量减，不能单独识别控制中心或媒体库。' :
    `已录入 ${normalized.length}/${CONTROLLER_SHORTCUT_MAX_INPUTS} 个输入项：${formatInputs(normalized)}`;
  void stopNativeRecording();
  clearDesktopRecording();
  if (props.inputFlowVariant !== 'confirm') void nextTick(() => focusEditorControl(true));
}
function cancelRecording(reason = '已取消录制。'): void {
  if (!recording.value && !recordingBusy.value) return;
  recordingGeneration += 1; // A late native arming receipt cannot restart a cancelled/closed editor.
  recording.value = false;
  recordingPermit = null;
  recordingInputs.value = [];
  recordingStatus.value = reason;
  clearDesktopRecording();
  void stopNativeRecording();
}
function cancelRecordingFromClick(event: MouseEvent): void {
  if (!recording.value || inputMethod.value !== 'record') return;
  runDraftCommand(event, () => {
    cancelRecording();
    return true;
  }, true);
}
async function startRecording(event: MouseEvent): Promise<void> {
  if (!activeRule.value || inputMethod.value !== 'record' || busy.value || recording.value || recordingBusy.value || editorDisposed) return;
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  if (isNativeRuntime && !permit) return;
  recordingPermit = permit;
  const origin = captureKeyFeedbackPopupActivation(event);
  const target = event.currentTarget as HTMLElement;
  pendingCombination.value = null;
  clearDesktopRecording();
  const generation = ++recordingGeneration;
  const session = `${widthOwner}:${generation}`;
  recordingBusy.value = true;
  let submitted = false;
  try {
    await nativeRecordingStop;
    if (generation !== recordingGeneration || !recordingAdmitted() || editorDisposed || inputMethod.value !== 'record') return;
    if (isNativeRuntime) {
      submitted = true;
      recordingSession = session;
      const result = await setShortcutRecording(true, session, permit);
      if (generation !== recordingGeneration || !recordingAdmitted() || editorDisposed || inputMethod.value !== 'record') { await stopNativeRecording(session); return; }
      if (!result.active) { recordingStatus.value = `无法开始录制：${result.reason}`; return; }
      if (result.session !== session) { await stopNativeRecording(session); return; }
    }
    recording.value = true;
    recordingStatus.value = '按下组合后全部松开；正在尝试屏蔽专用键原动作，屏蔽失败仍可录制，最多 4 键。';
    if (origin && target.isConnected && target.getClientRects().length && getComputedStyle(target).visibility === 'visible') {
      confirmFeedback(overlayEl.value, origin);
    }
    if (isNativeRuntime) recordingSuppressionTimer = window.setTimeout(() => { void refreshRecordingSuppression(generation); }, 250);
  } catch (error) {
    if (submitted) await stopNativeRecording(session);
    if (generation === recordingGeneration && recordingAdmitted() && !editorDisposed)
      recordingStatus.value = `录制启动失败：${(error as Error).message}`;
  } finally {
    if (!recording.value) {
      recordingPermit = null;
      if (recordingSession === session) recordingSession = '';
    }
    recordingBusy.value = false;
  }
}

async function refreshRecordingSuppression(generation: number): Promise<void> {
  recordingSuppressionTimer = null;
  if (!recording.value || !recordingAdmitted() || generation !== recordingGeneration || editorDisposed) return;
  try {
    const session = recordingSession;
    const state = await getShortcutRecordingState(session);
    if (!recording.value || !recordingAdmitted() || generation !== recordingGeneration || editorDisposed) return;
    if (!state.active || state.session !== session) {
      if (!keepCapturedOemInput()) cancelRecording('原生录制已停止，原组合已保留，请重新录制。');
      return;
    }
    if (state.suppression?.applied) recordingStatus.value = '已准备专用键临时接管；按下组合后全部松开，最多 4 键。';
    else if (state.suppression?.failed || state.suppression?.requested === false) recordingStatus.value = '专用键原动作可能同时触发，仍可正常录制；也可切换“专用键 / 背键”直接选择。';
    if (state.suppression?.pending) recordingSuppressionTimer = window.setTimeout(() => { void refreshRecordingSuppression(generation); }, 500);
  } catch { /* An older host or failed status read must never stop recording. */ }
}
function onRecordingMode(value: string | number): void {
  if (recording.value || recordingBusy.value) return;
  pendingCombination.value = null;
  recordMode.value = value === 'keyboard-mouse' ? 'keyboard-mouse' : value === 'oem' ? 'oem' : 'controller';
}
function desktopInputFromMouse(button: number): ControllerShortcutInput | null {
  const code=({0:'MouseLeft',1:'MouseMiddle',2:'MouseRight',3:'MouseBack',4:'MouseForward'} as Record<number,string>)[button];
  return code?{source:'mouse',code}:null;
}
function armDesktopRelease(): void {
  if (desktopHeld.size !== 0 || nativeHeld || !recording.value) return;
  if (desktopReleaseTimer !== null) window.clearTimeout(desktopReleaseTimer);
  desktopReleaseTimer = window.setTimeout(() => {
    desktopReleaseTimer = null;
    if (nativeHeld || desktopHeld.size !== 0) return;
    const captured = uniqueInputs([...nativeRecorded.values(), ...desktopRecorded.values()]);
    // The release timer can straddle blur. Only the queued handheld input
    // exception may complete before the focus-loss deadline.
    if (recordingBlurTimer !== null && !captured.some(input => input.source === 'oem' || isHandheldExtendedKey(input))) return;
    finishRecording(captured);
  }, 30);
}
function onCaptureKeydown(event: KeyboardEvent): void {
  if (!recording.value || !recordingAdmitted() || event.isComposing) return;
  if (recordingBlurTimer !== null && !isHandheldExtendedKey({ source: 'keyboard', code: event.code })) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!keyboardCodePattern.test(event.code)) { recordingStatus.value = `暂未识别键码：${event.code || event.key}，请换一个按键或取消录制。`; return; }
  if (event.code === recordedRogSource) return; // WebView copy arrived after the verified pair.
  const key = `keyboard:${event.code}`;
  desktopHeld.add(key);
  if (!desktopRecorded.has(key) && desktopRecorded.size + nativeRecorded.size >= CONTROLLER_SHORTCUT_MAX_INPUTS) {
    recordingStatus.value = `已达到 ${CONTROLLER_SHORTCUT_MAX_INPUTS} 个按键上限；请松开后确认，或取消后重录。`;
  }
  desktopRecorded.set(key, { source: 'keyboard', code: event.code });
  recordingInputs.value = uniqueInputs([...nativeRecorded.values(), ...desktopRecorded.values()]);
}
function onCaptureKeyup(event: KeyboardEvent): void {
  if (recordingBlurTimer !== null && !desktopHeld.has(`keyboard:${event.code}`)) return;
  if (!recording.value || !recordingAdmitted()) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  desktopHeld.delete(`keyboard:${event.code}`);
  armDesktopRelease();
}
// A mouse pointer emits down/up only for the first press and last release.
// Intermediate button transitions arrive as pointermove with a changed button.
function onCaptureMouseChord(event: PointerEvent): void {
  if (event.pointerType !== 'mouse' || event.button < 0 || event.button > 4) return;
  const mask = event.button === 1 ? 4 : event.button === 2 ? 2 : 1 << event.button;
  if (event.buttons & mask) onCapturePointerdown(event);
  else onCapturePointerup(event);
}
watch(recording, (active, _, cleanup) => {
  if (!active) return;
  window.addEventListener('pointermove', onCaptureMouseChord, true);
  window.addEventListener('pointercancel', onCaptureMouseCancel, true);
  cleanup(() => {
    window.removeEventListener('pointermove', onCaptureMouseChord, true);
    window.removeEventListener('pointercancel', onCaptureMouseCancel, true);
  });
}, { flush: 'sync' });
function onCaptureMouseCancel(event: PointerEvent): void {
  if (event.pointerType !== 'mouse' || !recording.value) return;
  for (const owner of mouseOwners.values()) {
    if (owner === event.pointerId) {
      cancelRecording('鼠标输入已中断，录制已取消，原组合已保留。');
      return;
    }
  }
}
function onCapturePointerdown(event: PointerEvent): void {
  if (recordingBlurTimer !== null) return;
  if(event.pointerType!=='mouse'||!recording.value||!recordingAdmitted())return;
  const path=event.composedPath();
  if(!path.includes(dialogEl.value as EventTarget)||path.some(node=>node instanceof Element&&node.matches('[data-record-control]')))return;
  const input=desktopInputFromMouse(event.button);if(!input)return;
  event.preventDefault();event.stopImmediatePropagation();const key=inputIdentity(input);
  mouseOwners.set(key,event.pointerId);
  desktopHeld.add(key);desktopRecorded.set(key,input);
  recordingInputs.value=uniqueInputs([...nativeRecorded.values(),...desktopRecorded.values()]);
}
function onCapturePointerup(event: PointerEvent): void {
  if(event.pointerType!=='mouse'||!recording.value||!recordingAdmitted())return;
  // Ownership is decided on pointerdown. A drag can end over the recorder
  // controls or outside the dialog; never swallow an unrelated release.
  const input=desktopInputFromMouse(event.button);
  if(!input)return;
  const key=inputIdentity(input);
  if(mouseOwners.get(key)!==event.pointerId)return;
  mouseOwners.delete(key);
  desktopHeld.delete(key);
  event.preventDefault();event.stopImmediatePropagation();armDesktopRelease();
}
function onCaptureContextMenu(event: Event): void {if(recordingBlurTimer===null&&recording.value&&recordingAdmitted()){event.preventDefault();event.stopImmediatePropagation()}}
function keepCapturedOemInput(): boolean {
  const inputs = uniqueInputs([...nativeRecorded.values(), ...desktopRecorded.values()]);
  if (!inputs.some(input => input.source === 'oem' || isHandheldExtendedKey(input)) ||
      inputs.length > CONTROLLER_SHORTCUT_MAX_INPUTS || hasUnavailableOemInput(inputs)) return false;
  finishRecording(inputs);
  if (recording.value) return false;
  recordingStatus.value = '已保留识别到的专用按键；原动作可能同时触发，应用保存后保存。';
  return true;
}
function onWindowBlur(): void {
  // No admitted capture exists yet. Retire the pending start rather than
  // allowing its asynchronous acknowledgement to arm a background editor.
  if (recordingBusy.value && !recording.value) {
    cancelRecording('窗口失焦，录制已取消，原组合已保留。');
    return;
  }
  if (!recording.value || !recordingAdmitted() || keepCapturedOemInput()) return;
  // Allow the already queued native OEM receipt to arrive across an overlay focus edge.
  if (recordingBlurTimer !== null) return;
  recordingBlurTimer = window.setTimeout(() => {
    recordingBlurTimer = null;
    if (recording.value && recordingAdmitted() && !keepCapturedOemInput()) cancelRecording('窗口失焦，录制已取消，原组合已保留。');
  }, 120);
}
function onNativeGamepadRecording(data: { session?: unknown; codes?: unknown; inputs?: unknown; released?: boolean; rogSourceKey?: unknown }): void {
  if (!recording.value || !recordingAdmitted() || !recordingSession || data?.session !== recordingSession || !dialogEl.value?.getClientRects().length) return;
  // Legacy hosts may omit released. An explicit non-boolean must not
  // add keys or turn an in-progress hold into a release.
  if (data.released !== undefined && typeof data.released !== 'boolean') return;
  // A damaged modern packet is not a legacy release. Preserve empty arrays
  // for explicit neutral frames and the shared ROG volume-key path.
  const packet = data.inputs === undefined ? data.codes : data.inputs;
  if (!Array.isArray(packet)) return;
  const inputs: ControllerShortcutInput[] = [];
  for (const raw of Array.isArray(data?.inputs) ? data.inputs : []) {
    if (!raw || typeof raw !== 'object' || typeof raw.code !== 'string') continue;
    if (raw.source === 'controller' && controllerCodes.has(raw.code)) inputs.push({ source: 'controller', code: raw.code });
    if (raw.source === 'oem' && oemKeys.value.supported && oemKeys.value.keys.some(key => key.keyId === raw.code && key.captureImplemented !== false)) inputs.push({ source: 'oem', code: raw.code });
  }
  // Older native hosts emit a single released controller-code packet.
  if (!Array.isArray(data?.inputs)) for (const code of Array.isArray(data?.codes) ? data.codes : []) {
    if (typeof code === 'string' && controllerCodes.has(code as ControllerButtonCode)) inputs.push({ source: 'controller', code });
  }
  // Never turn a partially decoded combination into a different, shorter
  // shortcut. Reject before changing the active session or release timer.
  if (inputs.length !== packet.length) return;
  if (data.rogSourceKey !== undefined) {
    const key = data.rogSourceKey;
    if (key === 'VolumeDown' || key === 'SharedVolumeDown') {
      const shared = key === 'SharedVolumeDown';
      if (data.released !== true || !Array.isArray(data.inputs) || data.inputs.length !== (shared ? 0 : 1) ||
          !oemKeys.value.keys.some(k => k.keyId === 'rog-xbox-guide') ||
          nativeRecorded.size || desktopRecorded.size || desktopHeld.size || nativeHeld) return;
      // A shared control has one storage slot. Do not infer which cap was pressed.
      const id = shared ? (activeOemInput.value?.code === 'lib' ? 'lib' : 'cc') : inputs[0]?.code;
      if (!shared && inputs[0]?.source !== 'oem') return;
      if (id !== 'cc' && id !== 'lib') return;
      const entry = oemKeys.value.keys.find(k => k.keyId === id && k.captureImplemented !== false);
      if (!entry) return;
      entry.rogVolumeKey = key;
      recordedRogSource = key;
      finishRecording([{ source: 'oem', code: id }]);
      return;
    }
    const id = key === 'F19' ? 'cc' : key === 'F20' ? 'lib' : '';
    if (!id || (key !== 'F19' && key !== 'F20') || data.released !== true ||
        !Array.isArray(data.inputs) || data.inputs.length !== 1 || inputs.length !== 1 ||
        inputs[0].source !== 'oem' || inputs[0].code !== id ||
        !oemKeys.value.keys.some(k => k.keyId === 'rog-xbox-guide')) return;
    recordedRogSource = key;
    const entry = oemKeys.value.keys.find(k => k.keyId === id);
    if (entry) entry.rogObservedKey = key;
    // One press may also be delivered as a DOM key event. Do not treat
    // unqualified external F keys as dedicated buttons.
    desktopRecorded.delete('keyboard:' + key);
    desktopHeld.delete('keyboard:' + key);
  }
  for (const input of inputs) nativeRecorded.set(inputIdentity(input), input);
  nativeHeld = data.released === false;
  recordingInputs.value = uniqueInputs([...nativeRecorded.values(), ...desktopRecorded.values()]);
  if (!nativeHeld) armDesktopRelease();
}

function onNativeRecordingStopped(data: { session?: unknown; reason?: unknown }): void {
  if (!recording.value || !recordingAdmitted() || !recordingSession || data?.session !== recordingSession) return;
  if (data?.reason === 'focus-lost' && keepCapturedOemInput()) return;
  cancelRecording(`录制已停止：${typeof data?.reason === 'string' ? data.reason : '输入所有权变化'}`);
}
/** B, Esc, the close button and backdrop share the same unsaved-change guard. */
function requestClose(origin: KeyFeedbackScope | null): void {
  if (busy.value || closing.value || closeSaving.value || editorDisposed || !ownsFeedbackLayer(overlayEl.value)) return;
  if (hasUnsavedChanges.value) {
    if (closeConfirm.value) return;
    cancelRecording();
    closeFocus = document.activeElement as HTMLElement | null;
    closeProblem.value = '';
    closeConfirm.value = true;
    void nextTick(() => {
      if (closeConfirm.value && ownsFeedbackLayer(closeDialog.value)) {
        closeFeedback.show(closeDialog.value, origin);
        focusGamepadElement(closeCancel.value);
      }
    });
    return;
  }
  cancel(() => {
    if (!ownsFeedbackLayer(overlayEl.value)) return;
    // A standalone editor did not originate from an in-document popup opener.
    if (props.feedbackOrigin === undefined) sendKeyFeedback('HideModal', overlayEl.value, origin);
    else editorFeedback.close(true, origin);
  });
}
function closeFromControl(event: MouseEvent): void {
  if (canUseEditorControl(event)) requestClose(captureKeyFeedbackPopupActivation(event));
}
function resumeEditing(origin: KeyFeedbackScope | null): void {
  if (!closeConfirm.value || busy.value || closing.value || closeSaving.value || !ownsFeedbackLayer(closeDialog.value)) return;
  const focused = document.activeElement;
  const canRestore = focused === document.body || closeDialog.value?.contains(focused);
  closeFeedback.close(true, origin);
  closeConfirm.value = false;
  closeProblem.value = '';
  void nextTick(() => {
    if (!canRestore || document.activeElement !== document.body || closing.value || closeConfirm.value || !ownsFeedbackLayer(overlayEl.value)) return;
    if (closeFocus?.isConnected && dialogEl.value?.contains(closeFocus) && isControlAvailable(closeFocus) && focusGamepadElement(closeFocus)) return;
    focusEditorControl();
  });
}
function discardAndClose(event: MouseEvent): void {
  if (!closeConfirm.value || busy.value || closing.value || closeSaving.value || !ownsFeedbackLayer(closeDialog.value) || !canUseEditorControl(event)) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  cancel(() => {
    if (ownsFeedbackLayer(closeDialog.value)) closeFeedback.close(true, origin);
  });
}
async function saveAndClose(event: MouseEvent): Promise<void> {
  if (!closeConfirm.value || busy.value || closing.value || closeSaving.value || !ownsFeedbackLayer(closeDialog.value) || !canUseEditorControl(event)) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  closeProblem.value = '';
  // Half-created actions and unconfirmed input must never be silently omitted.
  if (newDraft.value || pendingCombination.value) {
    closeProblem.value = newDraft.value ? '请先取消退出，完成或取消正在新建的动作，再保存。' : '请先取消退出，确认或取消所选组合，再保存。';
    return;
  }
  closeSaving.value = true;
  try {
    if (dirty.value && !await apply()) {
      if (!editorDisposed) closeProblem.value = status.value;
      return;
    }
    if (editorDisposed) return;
    cancel(() => confirmFeedback(closeDialog.value, origin));
  } finally {
    closeSaving.value = false;
    void nextTick(() => {
      if (!closing.value && closeConfirm.value && ownsFeedbackLayer(closeDialog.value) && document.activeElement === document.body) focusGamepadElement(closeCancel.value);
    });
  }
}
function closeKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  const controls = Array.from(closeDialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') || []);
  event.preventDefault();
  if (!controls.length) return;
  const index = controls.indexOf(document.activeElement as HTMLElement);
  focusGamepadElement(controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]);
}
function cancel(acknowledge: () => void): void {
  if (editorDisposed || closing.value) return;
  closing.value = true;
  void releaseEditorWindowWidth();
  cancelRecording();
  const finish = () => {
    if (editorDisposed) return;
    const layer = closeConfirm.value ? closeDialog.value : overlayEl.value;
    const focused = document.activeElement;
    const restoreFocus = ownsFeedbackLayer(layer) && (focused === document.body || !!layer?.contains(focused));
    acknowledge();
    emit('close', restoreFocus);
  };
  // Preset rules belong to the outer draft; closing needs no native reload.
  if (props.presetDraft) { finish(); return; }
  // 关闭路径必须总是能退出：重读失败也照常关闭（页面激活时会重新加载）。
  void load().catch(() => undefined).finally(finish);
}
function onKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || !dialogEl.value?.getClientRects().length) return;
  if (recording.value) return;
  if (event.key === 'Escape') {
    if (!ownsFeedbackLayer(closeDialog.value ?? managementPanel() ?? overlayEl.value)) return;
    event.preventDefault();
    const origin = captureKeyFeedbackActivationPower(event);
    if (closeConfirm.value) resumeEditing(origin);
    else if (managementId.value) closeActionManagement(origin);
    else requestClose(origin);
  }
}

/**
 * Enter the editor through a real controller target. The dialog element is
 * intentionally tabindex=-1 for accessibility, but it is not a gamepad
 * control; leaving focus there makes the shared engine recover to the page
 * underneath on the next A/D-pad frame.
 */
function focusEditorControl(preferTrigger = false): void {
  if (closing.value || !ownsFeedbackLayer(closeConfirm.value ? closeDialog.value : overlayEl.value)) return;
  if (closeConfirm.value) { if (!closeSaving.value) focusGamepadElement(closeCancel.value); return; }
  const root = dialogEl.value;
  if (!root) return;
  const nextStep = preferTrigger ? root.querySelector<HTMLElement>('.action-trigger-bubble .seg-btn.active:not(:disabled)')
    || root.querySelector<HTMLElement>('.action-trigger-bubble .seg-btn:not(:disabled)') : null;
  const actionTrigger = root.querySelector<HTMLElement>(
    '.edit-column .record-action:not(:disabled), .edit-column .manual-key:not(:disabled), .edit-column [data-gp-dropdown] button[aria-haspopup="listbox"]',
  );
  const firstControl = root.querySelector<HTMLElement>(
    'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), select:not(:disabled):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])',
  );
  focusGamepadElement(nextStep || actionTrigger || firstControl);
}

/** Keep B inside the editor. If a teleported dropdown is open, its own
 * listener closes that menu first; otherwise B closes this editor bubble. */
function onGamepadBack(event: Event): void {
  const root = dialogEl.value;
  if (!root || !root.getClientRects().length) return;
  // A Dropdown listener may already have consumed B in the same dispatch.
  // Respect that decision and keep the editor mounted.
  if (event.defaultPrevented || root.querySelector('.output-picker, [data-gp-modal="keyboard-output"]') ||
      !ownsFeedbackLayer(closeDialog.value ?? managementPanel() ?? overlayEl.value)) return;
  const origin = captureKeyFeedbackGamepadPower();
  if (closeConfirm.value) { event.preventDefault(); resumeEditing(origin); return; }
  const openTrigger = Array.from(root.querySelectorAll<HTMLElement>(
    '[aria-expanded="true"][aria-haspopup="listbox"]',
  )).find((el) => root.contains(el));
  if (openTrigger) return;
  event.preventDefault();
  if (managementId.value) { closeActionManagement(origin); return; }
  requestClose(origin);
}

function onGamepadPageCommand(event: Event): void {
  if ((event as CustomEvent<{ action?: string }>).detail?.action !== 'edit-game' || event.defaultPrevented ||
      firstLoadPending || !ownsFeedbackLayer(overlayEl.value)) return;
  const button = dialogEl.value?.querySelector<HTMLButtonElement>('.new-action');
  if (!button || !isControlAvailable(button) || !gamepadTargetInCurrentLayer(button) || !canEditDraft()) return;
  event.preventDefault();
  const origin = captureKeyFeedbackGamepadPower();
  if (addRule() && origin) sendKeyFeedback('DefaultOk', button, origin);
}

let firstLoadPending = true;
onMounted(() => {
  const initialFocus = document.activeElement;
  if (props.feedbackOrigin) editorFeedback.show(overlayEl.value, props.feedbackOrigin);
  holdCoveredBackground();
  observePreviewStage();
  editorWidthActive = true;
  void setEditorWindowWidth();
  void load()
    .then(loaded => { if (loaded && props.initialActionId) { const existing = rules.value.find(rule => rule.actionId === props.initialActionId); if (existing) selectRule(existing.id); else addRule(); } })
    .catch((error) => { status.value = `读取失败：${(error as Error).message}`; })
    .finally(() => {
      firstLoadPending = false;
      void nextTick(() => {
        const focused = document.activeElement;
        if (focused === initialFocus || focused === document.body || focused === dialogEl.value) focusEditorControl();
      });
    });
  document.addEventListener('keydown', onKeydown);
  window.addEventListener('ipc:gamepad-back', onGamepadBack);
  window.addEventListener('gp:page-command', onGamepadPageCommand);
  window.addEventListener('keydown', onCaptureKeydown, true);
  window.addEventListener('keyup', onCaptureKeyup, true);
  window.addEventListener('pointerdown', onCapturePointerdown, true);
  window.addEventListener('pointerup', onCapturePointerup, true);
  window.addEventListener('contextmenu', onCaptureContextMenu, true);
  window.addEventListener('blur', onWindowBlur);
  stopGamepadRecording = onIpc('shortcut.recording.gamepad', onNativeGamepadRecording);
  stopGamepadRecordingState = onIpc('shortcut.recording.stopped', onNativeRecordingStopped);
  if (isNativeRuntime) stopRecordingPower = onSharedPowerLifecycle(() => {
    if (recordingPermit && !recordingAdmitted()) cancelRecording('电源状态已变化，录制已取消，原组合已保留。');
    void setEditorWindowWidth();
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true,
    onReadyRecheck: () => { void setEditorWindowWidth(); } });
  void nextTick(() => {
    const focused = document.activeElement;
    if ((focused === initialFocus || focused === document.body) && !closing.value && !closeConfirm.value && ownsFeedbackLayer(overlayEl.value)) {
      dialogEl.value?.focus({ preventScroll: true });
    }
  });
});
onActivated(() => { editorWidthActive = true; void setEditorWindowWidth(); holdCoveredBackground(); if (!firstLoadPending && !props.initialActionId && !dirty.value && !recording.value) void load().catch(() => undefined); });
onDeactivated(() => { editorWidthActive = false; void setEditorWindowWidth(); ++editorLoadRevision; releaseCoveredBackground(); });
onBeforeUnmount(() => {
  releaseCoveredBackground();
  previewResizeObserver?.disconnect(); previewResizeObserver = null;
  editorDisposed = true;
  void releaseEditorWindowWidth();
  document.removeEventListener('keydown', onKeydown);
  window.removeEventListener('ipc:gamepad-back', onGamepadBack);
  window.removeEventListener('gp:page-command', onGamepadPageCommand);
  window.removeEventListener('keydown', onCaptureKeydown, true);
  window.removeEventListener('keyup', onCaptureKeyup, true);
  window.removeEventListener('pointerdown', onCapturePointerdown, true);
  window.removeEventListener('pointerup', onCapturePointerup, true);
  window.removeEventListener('contextmenu', onCaptureContextMenu, true);
  window.removeEventListener('blur', onWindowBlur);
  stopGamepadRecording?.();
  stopGamepadRecordingState?.();
  stopRecordingPower?.();
  clearDesktopRecording();
  void stopNativeRecording();
});
</script>

<template>
  <Teleport :to="props.teleportTo">
    <div ref="overlayEl" class="editor-overlay" data-gp-modal="controller-shortcut-editor" data-gp-scope="controller-shortcut-editor" data-gp-spatial="nearest" data-gp-pane-bridge @pointerdown.self="requestClose(captureKeyFeedbackPopupActivation($event))">
      <div class="editor-stage" :style="stageStyle">
      <section ref="dialogEl" class="editor-dialog" :data-controller-editor-scale="editorScale" :inert="closeConfirm || closing || undefined" :data-layout-variant="layoutVariant" :data-global-layout="globalActionsLayout" :data-input-flow="'record'" :data-output-variant="outputActionVariant" role="dialog" aria-modal="true" aria-label="自定义快捷规则编辑器" tabindex="-1">
        <header class="editor-top">
          <div class="editor-heading"><div><h3>{{presetDraft?'手柄自定义':'快捷动作'}}</h3><small class="shortcut-scope">{{ presetDraft ? presetDraft.name : '全局快捷动作' }}</small></div><span class="editor-save-state" :class="{ dirty: dirty || Boolean(newDraft) }" aria-live="polite"><i aria-hidden="true" />{{ newDraft ? '正在新建' : dirty ? '未保存修改' : '已同步' }}</span></div>
          <div class="editor-toolbar"><label class="preview-selector"><span>手柄图示</span><Dropdown :teleport-to="teleportTo" :model-value="diagramSelection" :options="diagramPersonaOptions" aria-label="手柄图示" :disabled="triggerDisabled" :commit="chooseDiagram"/><small v-if="previewKind==='keyboard'">当前预览：键盘</small></label><ControllerEditorGlobalActions v-if="globalActionsLayout !== 'bottom'" :mode="globalActionsLayout === 'split' ? 'draft' : 'all'" :dirty="dirty" :pending="Boolean(pendingCombination || newDraft)" :busy="busy" :recording="recording || recordingBusy" @restore="restoreNativeDefaults" @discard="discardChanges" own-feedback @apply="applyFromClick" @close="closeFromControl" /></div>
        </header>
        <main class="editor-layout">
          <aside class="preview-column">
              <section class="card mirror-card" style="--diagram-live-color:#4897d2">
                <div class="card-head"><div><span class="eyebrow">组合预览</span><h3>{{ previewKind === 'keyboard' ? '键盘' : diagramTitle }}</h3></div><span>{{ previewKind === 'keyboard' ? '键盘输入' : '手柄 / 掌机输入' }}</span></div>
                <div ref="previewStageEl" class="mirror-stage">
                <ControllerKeyboardPreview v-if="previewKind === 'keyboard'" :inputs="previewKeyboardKeys" :pressed-codes="keyboardLiveCodes" />
                <GamepadVisualizer v-else :persona="diagramPersona" :settings="gamepad" :highlight-buttons="highlightedButtons" :oem-keys="oemKeys" :highlight-oem-keys="highlightedOemKeys" :show-test-mode="false" minimum-press-feedback />
                <div v-if="previewKind === 'controller' && previewKeyboardKeys.length" class="handheld-key-bubbles" aria-live="polite"><span v-for="key in previewKeyboardKeys" :key="key.code" :data-handheld-extended="isHandheldExtendedKey(key)" :class="{live:keyboardLiveCodes.includes(key.code)}">{{ isHandheldExtendedKey(key) ? '掌机扩展键' : '混用键盘' }} · {{ formatInputs([key]) }}</span></div>
                </div>
                <div class="mirror-selection"><span>当前组合</span><strong>{{ activeInputText }}</strong><div class="mirror-legend"><span><i class="selected-dot" />关联按键</span><span><i class="live-dot" />实时输入</span></div></div>
              </section>
          </aside>

          <section class="rules-column" data-gp-pane="shortcut-list">
            <section class="card rule-list-card">
              <div class="card-head action-list-heading"><h3>动作列表</h3><span>{{ visibleRules.length - (newDraft ? 1 : 0) }} 个动作</span></div>
              <div v-if="!visibleRules.length" class="empty"><p>尚无动作</p></div>
              <div v-else class="rule-list">
                <div v-for="(rule, index) in pagedRules" :key="rule.id" class="rule-item" :class="{ selected: activeId === rule.id, managing: managementId === rule.id, 'menu-above': index >= pagedRules.length - 2, creating: rule.id===newDraft?.id }">
                  <button type="button" class="rule-row" :data-rule-id="rule.id" :class="{ active: activeId === rule.id, disabled: !rule.enabled, creating: rule.id===newDraft?.id }" :disabled="busy || recording || recordingBusy" :aria-expanded="managementId === rule.id" @mouseenter="previewFocus.enter(rule.id)" @mouseleave="previewFocus.leave(rule.id)" @focus="previewFocus.focus(rule.id)" @blur="previewFocus.blur(rule.id)" data-key-feedback-own-cue @click="openActionManagement(rule.id, $event)">
                    <span class="rule-copy"><b><template v-if="rule.id===newDraft?.id"><i class="creation-dot" aria-hidden="true"/>正在新建</template><template v-else>{{ outputLabel(rule) }}</template></b><span class="rule-metadata"><small>{{ rule.id===newDraft?.id ? (rule.inputs.length ? '已录制输入 · 等待完成' : '先录制输入') : formatInputs(rule.inputs) || '未录入输入' }}</small><span v-if="rule.id!==newDraft?.id" class="rule-state" :class="{ enabled: rule.enabled }"><i aria-hidden="true" />{{ rule.enabled ? '已启用' : '已停用' }}</span></span></span>
                  </button>
                  <div v-if="managementId === rule.id && rule.id!==newDraft?.id && layoutVariant !== 'dock'" class="rule-context" data-gp-modal="controller-action-management" data-gp-scope="controller-action-management" data-gp-spatial="nearest" role="group" :aria-label="`${outputLabel(rule)}的动作操作`" @keydown="managementKeydown" :class="{ 'rule-context-popover': layoutVariant === 'popover' }">
                    <span v-if="layoutVariant === 'popover'" class="rule-context-title">{{ actionById(rule.actionId)?.label || '动作操作' }}</span>
                    <ControllerActionControls :name="actionById(rule.actionId)?.label || '当前动作'" :enabled="rule.enabled" :disabled="triggerDisabled"
                      :commit-toggle="(enabled, accepted) => commitRuleEnabled(rule.id, enabled, accepted)"
                      @remove="removeRule(rule.id, $event)" @cancel="closeActionManagement(captureKeyFeedbackPopupActivation($event))" />
                  </div>
                </div>
              </div>
              <div class="action-list-footer">
                <div v-if="layoutVariant === 'dock'" class="action-management-dock" :class="{ open: managementId && activeRule }" :data-gp-modal="managementId && activeRule ? 'controller-action-management' : undefined" :data-gp-scope="managementId && activeRule ? 'controller-action-management' : undefined" data-gp-spatial="nearest" @keydown="managementKeydown">
                  <template v-if="managementId && activeRule">
                    <span class="rule-context-title">{{ activeAction?.label || '当前动作' }}</span>
                    <ControllerActionControls :key="activeRule.id" :name="activeAction?.label || '当前动作'" :enabled="activeRule.enabled" :disabled="triggerDisabled"
                      :commit-toggle="(enabled, accepted) => commitRuleEnabled(activeRule.id, enabled, accepted)"
                      @remove="removeRule(activeRule.id, $event)" @cancel="closeActionManagement(captureKeyFeedbackPopupActivation($event))" />
                  </template>
                  <span v-else class="action-management-hint">选择卡片管理动作</span>
                </div>
                <button class="new-action small-action" type="button" :disabled="busy || recording || recordingBusy || Boolean(newDraft)" data-key-feedback-own-cue @click="runDraftCommand($event, addRule)">{{newDraft?'正在新建…':'Y · 新建动作'}}</button>
                <nav class="rule-pagination" aria-label="快捷规则分页"><button type="button" :disabled="safeRulePage === 0 || recording || recordingBusy || busy" data-key-feedback-own-cue @click="turnRulePage(-1, $event)">上一页</button><span aria-live="polite">{{ safeRulePage + 1 }} / {{ rulePageCount }}</span><button type="button" :disabled="safeRulePage + 1 >= rulePageCount || recording || recordingBusy || busy" data-key-feedback-own-cue @click="turnRulePage(1, $event)">下一页</button></nav>
              </div>
            </section>
          </section>

          <section class="edit-column" data-gp-pane="shortcut-settings">
            <section v-if="activeRule" class="card rule-editor-card" :class="{'rule-editor-card--creating':creating}">
              <nav class="io-flow" aria-label="输入到输出的编辑流程"><template v-for="(step,index) in creationSteps.slice(0,3)" :key="step.id"><span v-if="index" class="flow-arrow" aria-hidden="true">→</span><span :class="{current:creating && newStep===step.id}">{{step.label}}</span></template></nav>
              <div v-if="creating" class="creation-guide" aria-live="polite"><div class="creation-guide-row"><b>新建动作 · {{creationSteps.findIndex(step=>step.id===newStep)+1}} / 4</b><button v-if="newStep==='input' && inputMethod==='record'" class="creation-record-entry" type="button" :disabled="busy||recording||recordingBusy" data-key-feedback-own-cue @click="startRecording">开始录制</button></div><p>{{creationHelp}}</p></div>
              <p v-if="inputIssue" class="input-issue" role="alert" data-input-issue><InlineIcon name="warning"/>{{inputIssue}}</p>

              <div v-show="(!creating || newStep==='input') && (!outputPickerOpen || outputActionVariant === 'library')" class="editor-bubble recorder-bubble"><ControllerComboInput :method="inputMethod" :variant="inputFlowVariant" :mode="recordMode" :persona="diagramPersona" :inputs="activeRule.inputs" :captured="recordingInputs" :candidate="pendingCombination" :catalog="oemKeys" :recording="recording" :busy="busy" :recording-busy="recordingBusy" :status="recordingStatus" @mode="onRecordingMode" @method="changeInputMethod" @oem-key="bindOemKey" @confirm-oem="confirmOemCombination" @cancel-oem="cancelOemCombination" @record="startRecording" @cancel-recording="cancelRecordingFromClick" @clear="clearCombination" @toggle-button="toggleManualButton" @accept="acceptCombination" @discard-candidate="pendingCombination = null" /></div>

              <div v-show="showTriggerControls" class="editor-bubble action-trigger-bubble">
                <div class="action-trigger-grid"><div>
                  <span class="field-label">怎么触发</span>
                  <SegButton :model-value="activeRule.trigger" :options="triggerOptions" full :disabled="triggerDisabled" :commit="chooseTrigger" />
                  <p v-if="activeOemClickOnly" class="field-hint">当前专用键为一次性点击事件，仅支持按下/双击。</p>
                  <template v-if="rogFrontKey">
                    <template v-if="rogSourceOptions.length > 1 || activeRule.params.rogSourceKey">
                      <span class="field-label">ROG 输入来源</span>
                      <SegButton :model-value="String(activeRule.params.rogSourceKey || 'hid')" :options="rogSourceOptions" full :disabled="triggerDisabled" :commit="chooseRogSource" />
                      <p v-if="activeRule.params.rogSourceKey === 'SharedVolumeDown'" class="field-hint">两键共用一个动作，无法分别计数。系统仍可能降低音量。</p>
                      <p v-else-if="activeOemKey?.rogVolumeKey || activeRule.params.rogSourceKey === 'VolumeDown'" class="field-hint">奥创改键后请核对输入来源。仅接收内置手柄的音量减，系统音量仍可能变化。</p>
                      <p v-else class="field-hint">只有本机专用键已改为 {{ rogFrontKey }} 时才选它。此处仅切换 YMCC 的输入来源，其他应用仍可能收到该键。</p>
                    </template>
                    <p v-else class="field-hint">若已将本机专用键改为 {{ rogFrontKey }}，可直接录制。识别到本机来源后会自动选用该键。</p>
                  </template>
                  <div v-if="triggerHasTiming" :key="activeRule.id + ':' + activeRule.trigger" class="timing-row">
                    <label v-if="activeRule.trigger === 'hold' || activeRule.trigger === 'repeat'">
                      <span>长按阈值</span>
                      <Dropdown :teleport-to="teleportTo" :model-value="activeRule.holdMs" :options="activeRule.trigger === 'repeat' ? repeatHoldTimeOptions : holdTimeOptions" color="accent" :disabled="triggerDisabled"
                        :retry-current="activeRule.holdMs === 500 && isDefaultSummon(activeRule) && activeRule.params.explicitSummonHold !== true"
                        :commit="(value, accepted) => updateTiming('holdMs', value, accepted)" />
                    </label>
                    <label v-if="activeRule.trigger === 'double'">
                      <span>双击窗口</span>
                      <Dropdown :teleport-to="teleportTo" :model-value="activeRule.doubleWindowMs" :options="doubleTimeOptions" color="accent" :disabled="triggerDisabled"
                        :commit="(value, accepted) => updateTiming('doubleWindowMs', value, accepted)" />
                    </label>
                    <label v-if="activeRule.trigger === 'repeat'">
                      <span>连发间隔</span>
                      <Dropdown :teleport-to="teleportTo" :model-value="activeRule.intervalMs" :options="repeatIntervalOptions" color="accent" :disabled="triggerDisabled"
                        :commit="(value, accepted) => updateTiming('intervalMs', value, accepted)" />
                    </label>
                  </div>
                </div></div>
              </div>
              <div v-show="!creating || newStep==='output' || newStep==='finish'" class="editor-bubble output-bubble"><ControllerOutputAction :summary-label="outputLabel(activeRule)" :variant="outputActionVariant" :unselected="creating && !newOutputChosen" :rule="activeRule" :disabled="busy || recording || recordingBusy" @action="choosePickerAction" @keyboard="chooseKeyboardOutput" @sequence="chooseKeyboardSequence" @open="outputPickerOpen = $event">
                <div v-if="actionParameters.length" :key="activeRule.id + ':' + activeRule.actionId" class="editor-bubble">
                  <span class="field-label">动作参数</span>
                  <details v-if="activeAction?.description" class="output-help"><summary data-key-feedback-own-cue @click="toggleActionHelp">功能说明</summary><p class="field-hint">{{ activeAction.description }}</p></details>
                  <div class="parameter-grid">
                    <label v-for="parameter in actionParameters" :key="parameter.id" :class="{ 'parameter-toggle-field': parameter.type === 'boolean' }">
                      <span>{{ parameter.label }}</span>
                      <Dropdown v-if="parameter.type === 'select'" :teleport-to="teleportTo" :model-value="String(activeRule.params[parameter.id] ?? parameter.default)"
                        :options="parameter.options || []" color="accent" :disabled="triggerDisabled"
                        :retry-current="needsExplicitRepair('params')"
                        :commit="(value, accepted) => chooseParameter(parameter.id, value, accepted)" />
                      <input v-else-if="parameter.type === 'number'" type="number" :min="parameter.min" :max="parameter.max" :step="parameter.step || 1"
                        :value="Number(activeRule.params[parameter.id] ?? parameter.default)" :disabled="triggerDisabled" @change="changeNumericParameter(parameter.id, $event)">
                      <button v-else class="parameter-toggle-action" :class="{ active: Boolean(activeRule.params[parameter.id] ?? parameter.default) }"
                        type="button" :disabled="triggerDisabled" role="switch" :aria-checked="Boolean(activeRule.params[parameter.id] ?? parameter.default)"
                        data-key-feedback-own-cue @click="toggleParameter($event, parameter.id, parameter.default)">{{ parameter.label }}{{ Boolean(activeRule.params[parameter.id] ?? parameter.default) ? '已开启' : '已关闭' }}</button>
                    </label>
                  </div>
                </div>
              </ControllerOutputAction></div>

              <div v-if="creating && !recording" class="creation-controls">
                <button v-if="newStep!=='input'" type="button" class="creation-back" :disabled="busy || recordingBusy" data-key-feedback-own-cue @click="runDraftCommand($event, returnToInputStep)">重新录制输入</button>
                <button v-if="newStep==='trigger'" class="creation-next" type="button" :disabled="busy || recordingBusy" data-key-feedback-own-cue @click="runDraftCommand($event, continueToOutputStep)">下一步：选择动作</button>
                <button v-if="newStep==='finish'" class="creation-finish" type="button" :disabled="busy || recordingBusy" data-key-feedback-own-cue @click="runDraftCommand($event, finishNewAction)">完成新建</button>
                <button type="button" class="creation-cancel" :disabled="busy || recordingBusy" data-key-feedback-own-cue @click="runDraftCommand($event, cancelNewAction)">取消新建</button>
              </div>

            </section>
            <section v-else class="card empty-editor"><InlineIcon name="keyboard" /><h3>选择一个动作</h3><p>从左侧选择或新建动作，在这里编辑组合输入与参数。</p></section>
            <section v-if="notice && !inputIssue" class="status-bubble"><span>{{notice}}</span></section>
          </section>
        </main>
        <footer v-if="globalActionsLayout !== 'top'" class="editor-global-footer" :class="{ 'editor-global-footer-split': globalActionsLayout === 'split' }">
          <ControllerEditorGlobalActions :mode="globalActionsLayout === 'split' ? 'commit' : 'all'" :dirty="dirty" :pending="Boolean(pendingCombination || newDraft)" :busy="busy" :recording="recording || recordingBusy" @restore="restoreNativeDefaults" @discard="discardChanges" own-feedback @apply="applyFromClick" @close="closeFromControl" />
        </footer>
      </section>
      </div>
      <div v-if="closeConfirm" class="editor-close-shade" @pointerdown.self="resumeEditing(captureKeyFeedbackPopupActivation($event))">
        <section ref="closeDialog" class="editor-close-dialog" :style="{ zoom: editorScale }" role="dialog" aria-modal="true" aria-label="退出前保存修改" data-gp-modal="controller-editor-unsaved" data-gp-scope="controller-editor-unsaved" data-gp-spatial="nearest" data-gp-page-lock @keydown="closeKeydown">
          <h2>有未保存的修改</h2>
          <p>{{ presetDraft ? '是否将修改保存到当前模式草稿后退出？模式仍需在外层保存。' : '是否保存这些修改后退出手柄编辑菜单？' }}</p>
          <p v-if="closeProblem" class="editor-close-error" role="alert">{{ closeProblem }}</p>
          <div class="editor-close-actions">
            <button class="discard" type="button" data-close-choice="discard" data-key-feedback-own-cue :disabled="busy || closeSaving || closing" @click="discardAndClose">放弃变动并退出</button>
            <button class="save" type="button" data-close-choice="save" data-key-feedback-own-cue :disabled="busy || closeSaving || closing" @click="saveAndClose">{{ closeSaving ? '保存中…' : '保存并退出' }}</button>
            <button ref="closeCancel" type="button" data-close-choice="cancel" data-key-feedback-own-cue :disabled="busy || closeSaving || closing" @click="canUseEditorControl($event) && resumeEditing(captureKeyFeedbackPopupActivation($event))"><span class="controller-key" data-controller-key="B">B</span> 取消</button>
          </div>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* Match the existing GameProfileRemoveDialog confirmation surface and actions. */
.editor-close-shade{position:fixed;inset:0;z-index:1500;display:grid;place-items:center;padding:20px;box-sizing:border-box;background:rgba(0,0,0,.45)}
.editor-close-dialog{width:min(600px,100%);max-height:calc(100vh - 40px);overflow-y:auto;box-sizing:border-box;border:1px solid var(--border);border-radius:12px;padding:18px 20px;background:var(--bg-panel);box-shadow:0 16px 40px #0008;display:flex;flex-direction:column;gap:12px;color:var(--text)}.editor-close-dialog h2{margin:0;font-size:17px}.editor-close-dialog p{margin:0;font-size:14px;line-height:1.65;color:var(--text-dim)}
.editor-close-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:3px}.editor-close-actions button{min-height:44px;border:1px solid var(--border);border-radius:9px;background:var(--bg-input);color:var(--text);font:inherit;font-size:14px;font-weight:600;cursor:pointer}.editor-close-actions .discard{color:var(--danger);border-color:color-mix(in srgb,var(--danger) 45%,transparent);background:color-mix(in srgb,var(--danger) 12%,var(--bg-input))}.editor-close-actions .save{border-color:#4897d2;background:#287ebd;color:#fff}.editor-close-actions button:disabled{opacity:.6;cursor:default}.editor-close-dialog .editor-close-error{color:var(--danger)}@media(max-width:500px){.editor-close-actions{grid-template-columns:1fr}}

.editor-overlay{position:fixed;z-index:1100;inset:0;display:grid;place-items:center;padding:16px;background:rgba(2,7,13,.72);backdrop-filter:none}.editor-dialog{width:min(1280px,calc(100vw - 32px));height:min(720px,calc(100dvh - 32px));box-sizing:border-box;overflow:auto;padding:14px;border:1px solid rgba(255,255,255,.11);border-radius:18px;background:linear-gradient(145deg,color-mix(in srgb,var(--bg-card) 97%,#152334),var(--bg-panel));box-shadow:0 28px 80px rgba(0,0,0,.58);color:var(--text);outline:none}.editor-top{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:12px;margin-bottom:12px}.editor-top h3,.card h3{margin:1px 0 0;font-size:15px}.editor-top h3 .inline-icon{color:var(--accent)}.back,.small-action,.outline-action,.apply-action,.remove-action,.record-action,.clear-action{min-height:34px;padding:0 10px;border-radius:var(--radius-ctrl);font-size:11px;font-weight:800;cursor:pointer}.back,.outline-action,.clear-action{border:1px solid color-mix(in srgb,var(--accent) 52%,transparent);background:transparent;color:var(--accent)}.small-action,.apply-action,.record-action{border:1px solid var(--accent);background:var(--accent);color:#06121d}.remove-action{border:1px solid color-mix(in srgb,var(--danger) 48%,transparent);background:color-mix(in srgb,var(--danger) 9%,transparent);color:#ff9ea1}.back:disabled,.small-action:disabled,.outline-action:disabled,.apply-action:disabled,.remove-action:disabled,.record-action:disabled,.clear-action:disabled{opacity:.46;cursor:default}.eyebrow{color:var(--accent);font-size:10px;font-weight:800;letter-spacing:.08em}.state-chip{display:inline-flex;align-items:center;min-height:24px;padding:0 8px;border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);border-radius:999px;background:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--accent);font-size:10px;font-weight:800}.state-chip.dirty{border-color:color-mix(in srgb,#f5b93d 48%,transparent);background:color-mix(in srgb,#f5b93d 10%,transparent);color:#ffd47a}.editor-layout{display:grid;grid-template-columns:minmax(190px,.72fr) minmax(215px,.82fr) minmax(380px,1.32fr);gap:10px;align-items:start}.preview-column,.rules-column,.edit-column{display:grid;gap:10px;min-width:0}.card{padding:11px;border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-card);background:color-mix(in srgb,var(--bg-card) 93%,transparent)}.card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}.card-head>span{color:var(--text-dim);font-size:10px;font-weight:700}.mirror-card :deep(.gamepad-visualizer){margin-top:8px;transform:scale(.82);transform-origin:top center;margin-bottom:-26px}.edit-head-preview{margin-left:9px;color:var(--accent);font-size:11px;font-weight:800;vertical-align:middle;white-space:nowrap}.route-note,.field-hint{margin:7px 0 0;color:var(--text-dim);font-size:10px;line-height:1.45}.route-note{display:flex;gap:5px}.route-note .inline-icon{flex:0 0 auto;color:#f5b93d}.rule-tools{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:9px 0}.rule-tools small{color:var(--text-dim);font-size:10px}.rule-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;max-height:510px;overflow:auto;padding-right:2px}.rule-row{min-height:50px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px;border:1px solid rgba(255,255,255,.09);border-radius:var(--radius-ctrl);background:var(--bg-input);color:var(--text);text-align:left;cursor:pointer}.rule-row.active{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--bg-input));box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 36%,transparent)}.rule-row.disabled{opacity:.55}.rule-row span{display:grid;gap:2px;min-width:0}.rule-row b{font-size:11px}.rule-row small{overflow:hidden;color:var(--text-dim);font-size:10px;text-overflow:ellipsis;white-space:nowrap}.rule-row i{padding:3px 6px;border-radius:999px;background:rgba(255,255,255,.09);color:var(--text-dim);font-size:9px;font-style:normal;font-weight:800}.rule-editor-card{display:grid;gap:8px}.editor-bubble,.status-bubble{padding:10px;border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent)}.field-label{display:flex;align-items:center;justify-content:space-between;margin-bottom:7px;color:var(--text-dim);font-size:11px;font-weight:800}.field-label small{font-size:10px}.recorder-bubble :deep(.seg-button){margin-bottom:8px}.recorded-inputs{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-height:38px;padding:7px;border:1px dashed rgba(255,255,255,.15);border-radius:8px;background:var(--bg-panel);color:var(--text-dim);font-size:10px}.recorded-inputs.recording{border-color:var(--accent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 28%,transparent);color:var(--accent)}.recorded-inputs kbd{padding:4px 6px;border:1px solid color-mix(in srgb,var(--accent) 46%,transparent);border-radius:6px;background:color-mix(in srgb,var(--accent) 13%,transparent);color:var(--text);font:700 10px/1 system-ui}.record-actions{display:grid;grid-template-columns:1fr auto;gap:7px;margin-top:7px}.record-action{display:flex;align-items:center;justify-content:center;gap:5px}.timing-row,.parameter-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-top:8px}.timing-row label,.parameter-grid label{position:relative;display:grid;gap:4px;color:var(--text-dim);font-size:10px;font-weight:700}.timing-row input,.parameter-grid input{min-width:0;height:30px;padding:0 25px 0 8px;border:1px solid rgba(255,255,255,.12);border-radius:7px;background:var(--bg-panel);color:var(--text);font-size:11px}.timing-row i{position:absolute;right:7px;bottom:8px;color:var(--text-dim);font-size:9px;font-style:normal}.parameter-grid :deep(.toggle-row){min-height:30px;padding:0}.parameter-grid :deep(.toggle-label){font-size:10px}.editor-actions{display:grid;grid-template-columns:auto 1fr auto;gap:7px}.status-bubble{display:flex;align-items:flex-start;gap:7px;color:var(--text-dim);font-size:10px;line-height:1.45}.status-bubble .inline-icon{flex:0 0 auto;color:var(--accent)}.status-bubble.warning{border-color:color-mix(in srgb,#f5b93d 45%,transparent);color:#ffd47a}.status-bubble.warning .inline-icon{color:#f5b93d}.empty,.empty-editor{display:grid;gap:8px;place-items:center;min-height:150px;text-align:center}.empty p,.empty-editor p{margin:0;color:var(--text-dim);font-size:11px}.empty-editor .inline-icon{color:var(--accent)}@media(max-width:980px){.editor-dialog{height:auto;max-height:calc(100dvh - 16px);width:min(840px,calc(100vw - 16px));padding:10px}.editor-layout{grid-template-columns:minmax(220px,.75fr) minmax(350px,1.25fr)}.rules-column{grid-column:1/-1}.rule-list{grid-template-columns:repeat(2,minmax(0,1fr));max-height:250px}.mirror-card :deep(.gamepad-visualizer){transform:scale(.74);margin-bottom:-34px}}@media(max-width:650px){.editor-overlay{padding:7px}.editor-dialog{width:calc(100vw - 14px);max-height:calc(100dvh - 14px);padding:8px}.editor-layout{grid-template-columns:1fr}.rules-column{grid-column:auto}.rule-list{grid-template-columns:repeat(2,minmax(0,1fr));max-height:none}.preview-column{display:none}.editor-top{grid-template-columns:auto 1fr}.editor-top .state-chip{display:none}.timing-row,.parameter-grid{grid-template-columns:1fr 1fr}.editor-actions{grid-template-columns:auto 1fr auto}}@media(max-width:420px){.timing-row,.parameter-grid{grid-template-columns:1fr}.editor-actions{grid-template-columns:1fr 1fr}.editor-actions span{display:none}}
/*
 * Keep the navigator and input mirror together in the first row.  The
 * selected-rule editor is the primary workspace, so it spans the full row
 * underneath them instead of being squeezed into a third column.
 */
.editor-overlay{padding:0;overflow:hidden}
.editor-stage{container:editor-stage / inline-size;width:100%;height:100%;display:grid;place-items:center;overflow:hidden;transform:none}
.editor-dialog{width:calc(100% - 24px);height:calc(100% - 24px);max-height:none;box-sizing:border-box;overflow:auto;scrollbar-gutter:stable;padding:14px}
.editor-layout{grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch}
.edit-column{grid-column:1/-1}
.preview-column,.rules-column{align-self:stretch}
/* The fixed preview pane lays out independently while focus changes its labels. */
.preview-column{contain:layout}
.preview-column>.card,.rules-column>.card{height:100%;box-sizing:border-box}

/* Keep the rule controls compact and lock the left/right row relationship. */
.rule-editor-card{width:100%;box-sizing:border-box;margin:0;grid-template-columns:minmax(0,.8fr) minmax(0,1fr);grid-template-rows:auto minmax(0,auto) minmax(0,auto);justify-content:stretch;align-items:stretch}
.rule-editor-card>.card-head,.rule-editor-card>.editor-actions,.rule-editor-card>.editor-bubble:not(.action-trigger-bubble):not(.recorder-bubble){grid-column:1/-1}
.action-trigger-bubble,.action-trigger-grid{display:contents}
.action-trigger-grid>div{padding:10px;border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent)}
.action-trigger-grid>div:first-child{grid-column:1;grid-row:2}
.action-trigger-grid>div:nth-child(2){grid-column:1;grid-row:3}
.recorder-bubble{display:grid;grid-column:2;grid-row:2 / span 2;grid-template-rows:repeat(5,auto);align-content:space-between;gap:10px;align-self:stretch;width:100%;min-width:0;box-sizing:border-box}
.recorder-bubble>.field-label,.recorder-bubble>.field-hint{margin:0}
.recorder-bubble .recorded-inputs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;min-height:0;padding:0;border:0;background:transparent}
.recorder-bubble :deep(.seg){gap:7px;margin:0;padding:0;background:transparent}
.recorder-bubble :deep(.seg-btn){min-height:34px;border:1px solid color-mix(in srgb,var(--accent) 52%,transparent);border-radius:var(--radius-ctrl);background:transparent;color:var(--accent)}
.recorder-bubble :deep(.seg-btn.active){border-color:var(--accent);background:var(--accent);color:#06121d}
.recorder-bubble .input-slot{display:grid;gap:4px;min-width:0;min-height:54px;padding:7px 5px;border:1px dashed rgba(255,255,255,.2);border-radius:8px;background:var(--bg-panel);color:var(--text-dim);text-align:center;cursor:default;opacity:1}
.recorder-bubble .input-slot.filled{border-color:color-mix(in srgb,var(--accent) 52%,transparent);background:color-mix(in srgb,var(--accent) 13%,var(--bg-panel));color:var(--text)}
.recorder-bubble .record-actions{margin-top:0}
.input-slot-number{font-size:9px;font-weight:800;letter-spacing:.04em}
.input-slot-value{overflow:hidden;color:inherit;font-size:11px;font-weight:800;line-height:1.2;text-overflow:ellipsis;white-space:nowrap}
/* ── 背部/专用键模式：4 张背部卡牌（可横向延展）+ 专属按钮排 ── */
.recorder-bubble .oem-back-slots{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;min-height:0;padding:0;border:0;background:transparent}
.oem-back-slot{display:grid;gap:3px;min-width:0;min-height:54px;padding:7px 5px;border:1px dashed rgba(255,255,255,.2);border-radius:8px;background:var(--bg-panel);color:var(--text-dim);text-align:center;cursor:pointer;opacity:1}
.oem-back-slot:disabled{cursor:default;opacity:.46}
.oem-back-slot:not(:disabled):hover{border-color:color-mix(in srgb,var(--accent) 52%,transparent)}
.oem-back-slot.active{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 13%,var(--bg-panel));color:var(--text);box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 36%,transparent)}
.oem-back-slot.unsupported:disabled{opacity:.28}
.oem-back-slot-index{font-size:9px;font-weight:800;letter-spacing:.04em}
.oem-back-slot-name{font-size:11px;font-weight:800;color:inherit}
.oem-back-slot-key{overflow:hidden;color:inherit;font-size:9px;text-overflow:ellipsis;white-space:nowrap;opacity:.75}
.oem-actions{display:flex;gap:7px;margin-top:0}
.oem-actions>*{flex:1 1 0;min-width:0}
.oem-action{min-height:34px;padding:0 6px;border:1px solid color-mix(in srgb,var(--accent) 52%,transparent);border-radius:var(--radius-ctrl);background:transparent;color:var(--accent);font-size:11px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.oem-action.active{border-color:var(--accent);background:var(--accent);color:#06121d;box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 35%,transparent)}
.oem-action:disabled{opacity:.46;cursor:default}
.oem-action.oem-unsupported{color:var(--text-dim)}
.oem-clear{min-height:34px;padding:0 6px;border:1px solid rgba(255,255,255,.16);border-radius:var(--radius-ctrl);background:var(--bg-input);color:var(--text-dim);font-size:11px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.oem-clear:disabled{opacity:.46;cursor:default}
.parameter-grid{grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-rows:51px;align-items:stretch}
.parameter-grid>label{display:grid;grid-template-rows:14px 33px;align-content:start;align-items:stretch;gap:4px;min-width:0;height:51px;min-height:51px}
.parameter-grid>label>span{display:block;height:14px;overflow:hidden;line-height:14px;text-overflow:ellipsis;white-space:nowrap}
.parameter-grid :deep(.dd){width:100%;height:33px;min-height:33px}
.parameter-grid :deep(.dd-trigger){height:33px;min-height:33px;box-sizing:border-box;padding:0 8px;font-size:11px;line-height:1}
.parameter-grid :deep(.dd-value){min-height:0;line-height:1}
.parameter-toggle-field{color:var(--text-dim);font-size:10px;font-weight:700}
.parameter-toggle-action{width:100%;height:33px;min-height:33px;box-sizing:border-box;padding:0 6px;border:1px solid color-mix(in srgb,var(--accent) 52%,transparent);border-radius:var(--radius-ctrl);background:transparent;color:var(--accent);font-size:10px;font-weight:800;line-height:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.parameter-toggle-action.active{border-color:var(--accent);background:var(--accent);color:#06121d}
.parameter-toggle-action:disabled{opacity:.46;cursor:default}
.parameter-grid.keyboard-key-grid{grid-template-columns:repeat(var(--key-grid-columns),minmax(0,1fr));grid-auto-rows:33px}
.keyboard-key-action{min-width:0;height:33px;min-height:33px;box-sizing:border-box;padding:0 4px;border:1px solid color-mix(in srgb,var(--accent) 52%,transparent);border-radius:var(--radius-ctrl);background:transparent;color:var(--accent);font-size:10px;font-weight:800;line-height:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.keyboard-key-action.active{border-color:var(--accent);background:var(--accent);color:#06121d;box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 35%,transparent)}
.keyboard-key-action:disabled{opacity:.46;cursor:default}
.edit-head-actions{display:flex;align-items:center;gap:7px}
.rule-enabled-action{min-height:34px;padding:0 10px;border:1px solid rgba(255,255,255,.16);border-radius:var(--radius-ctrl);background:var(--bg-input);color:var(--text-dim);font-size:11px;font-weight:800;cursor:pointer}
.rule-enabled-action.active{border-color:#5bb5ff;background:#2495ef;color:#eef8ff;box-shadow:0 0 0 1px rgba(91,181,255,.3)}
.rule-enabled-action:disabled{opacity:.46;cursor:default}
.editor-actions{grid-template-columns:repeat(3,minmax(0,1fr))}
.editor-actions>*{min-width:0;padding:0 6px;white-space:nowrap}

/* 实心蓝底按钮的手柄焦点白边（2026-09-28 用户裁决）：与「手柄录制」选中表现
   一致——手柄移动到按钮上时，除原有蓝色焦点环外增加白色内描边。
   .focused 由手柄引擎显式切换（tokens.css 只提供基础蓝环）。 */
.small-action.focused,.apply-action.focused,.record-action.focused,.rule-enabled-action.active.focused{box-shadow:inset 0 0 0 2px #fff,var(--focus-ring)}

@container editor-stage (max-width:980px){
  .editor-layout{grid-template-columns:repeat(2,minmax(0,1fr))}
  .preview-column,.rules-column{grid-column:auto}
  .edit-column{grid-column:1/-1}
  .rule-list{grid-template-columns:repeat(2,minmax(0,1fr));max-height:250px}
  .mirror-card :deep(.gamepad-visualizer){transform:scale(.74);margin-bottom:-34px}
}
@container editor-stage (max-width:650px){
  .editor-layout{grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch}
  .preview-column{display:grid}
  .preview-column,.rules-column{grid-column:auto}
  .edit-column{grid-column:1/-1}
  .rule-list{grid-template-columns:repeat(2,minmax(0,1fr));max-height:250px}
  .editor-top{grid-template-columns:auto 1fr}
  .editor-top .state-chip{display:none}
  .timing-row{grid-template-columns:1fr 1fr}
  .editor-actions{grid-template-columns:repeat(3,minmax(0,1fr))}
}
@container editor-stage (max-width:420px){
  .timing-row{grid-template-columns:1fr}
  .editor-actions{grid-template-columns:repeat(3,minmax(0,1fr))}
  .editor-actions span{display:none}
}

/* Reflow only cramped controls; keep the established desktop sizes and fonts.
   Container queries use the actual card width after Windows DPI / host zoom,
   not the physical monitor resolution. The dialog remains vertically scrollable. */
.rule-list-card{container-type:inline-size;container-name:shortcut-list}
.rule-editor-card{container-type:inline-size;container-name:shortcut-editor}
.action-trigger-grid>div{min-width:0;container-type:inline-size;container-name:shortcut-field}
.recorder-bubble{container-type:inline-size;container-name:shortcut-recorder}

@container shortcut-list (max-width:300px){
  .rule-row{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
  .rule-row b{overflow-wrap:anywhere}
  .rule-row small{white-space:normal;overflow:visible;overflow-wrap:anywhere;text-overflow:clip}
  .rule-row i{justify-self:end;white-space:nowrap}
}
@container shortcut-field (max-width:235px){
  .action-trigger-grid :deep(.seg.full){display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
  .timing-row{grid-template-columns:repeat(auto-fit,minmax(min(100%,120px),1fr))}
  .action-trigger-grid :deep(.dd-value){white-space:normal;overflow:visible}
  .action-trigger-grid :deep(.dd-selected-label){flex:1 1 auto;min-width:0;white-space:normal;overflow-wrap:anywhere;text-align:left}
}
@container shortcut-recorder (max-width:250px){
  .recorder-bubble :deep(.seg.full){flex-wrap:wrap}
  .recorder-bubble :deep(.seg.full .seg-btn){flex-basis:80px}
  .field-label{flex-wrap:wrap;gap:4px 8px}
  .input-slot-value,.oem-back-slot-key{white-space:normal;overflow-wrap:anywhere;overflow:visible;text-overflow:clip}
}
@container shortcut-editor (max-width:600px){
  .card-head{flex-wrap:wrap}
  .edit-head-actions{flex-wrap:wrap}
  .edit-head-actions>button{white-space:nowrap}
  .edit-head-preview{display:inline-block;max-width:100%;white-space:normal;overflow-wrap:anywhere}
}
@container shortcut-editor (max-width:400px){
  .parameter-grid:not(.keyboard-key-grid){grid-template-columns:repeat(2,minmax(0,1fr))}
  .parameter-grid.keyboard-key-grid{grid-template-columns:repeat(auto-fit,minmax(44px,1fr))}
  .editor-actions{grid-template-columns:repeat(auto-fit,minmax(110px,1fr))}
}
@container editor-stage (max-width:520px){
  .editor-layout{grid-template-columns:minmax(0,1fr)}
  .rule-editor-card{grid-template-columns:minmax(0,1fr);grid-template-rows:none}
  .action-trigger-grid>div:first-child,.action-trigger-grid>div:nth-child(2),.recorder-bubble{grid-column:1;grid-row:auto}
  .mirror-card :deep(.gamepad-visualizer){transform:scale(.74);margin-bottom:-34px}
}
@container editor-stage (min-width:860px){
  .editor-layout{grid-template-columns:minmax(200px,.75fr) minmax(230px,.85fr) minmax(0,1.6fr);gap:14px}
  .edit-column,.preview-column,.rules-column{grid-column:auto}
  .rule-list{grid-template-columns:repeat(2,minmax(0,1fr));max-height:540px}
  .rule-row{min-height:58px;padding:10px}
  .rule-row b{font-size:13px}.rule-row small{font-size:12px}
  .field-label{font-size:13px}.field-hint,.route-note{font-size:12px}
  .rule-editor-card{grid-template-columns:minmax(0,1fr)}
  .action-trigger-grid>div:first-child,.action-trigger-grid>div:nth-child(2),.recorder-bubble{grid-column:1;grid-row:auto}
  .record-action,.editor-actions>button,.oem-action,.oem-clear{min-height:40px;font-size:13px}
}
.rule-list-card{display:flex;flex-direction:column}
.rule-list-card .rule-list{max-height:none;overflow:visible}
.rule-pagination{display:flex;align-items:center;justify-content:space-between;gap:5px;margin-top:auto;padding-top:12px;color:var(--text-dim);font-size:11px}
.rule-pagination span{flex-shrink:0;white-space:nowrap}
.rule-pagination button{min-height:34px;padding:5px;border:1px solid rgba(255,255,255,.15);border-radius:7px;background:var(--bg-input);color:var(--text);font:inherit;white-space:nowrap;cursor:pointer}
.rule-pagination button:disabled{opacity:.4;cursor:default}
.mirror-card{display:grid;grid-template-rows:auto auto 112px;align-content:start;gap:16px;border-radius:var(--radius)}
.mirror-stage{flex:1;min-width:0;display:grid;place-items:center;padding:12px 0}
.mirror-stage :deep(.viz){width:100%;min-width:0}
.mirror-selection{display:grid;grid-template-rows:14px minmax(0,1fr) 14px;min-height:0;box-sizing:border-box;gap:10px;padding:14px;border:1px solid color-mix(in srgb,var(--accent) 22%,transparent);border-radius:var(--radius-ctrl);background:var(--bg-input);color:var(--text-dim);font-size:12px}
.mirror-selection strong{min-height:0;overflow:auto;color:var(--text);font-size:17px;overflow-wrap:anywhere}
.mirror-legend{display:flex;flex-wrap:wrap;gap:14px;font-size:11px}
.mirror-legend span{display:inline-flex;align-items:center;gap:6px}
.mirror-legend i{width:6px;height:6px;border-radius:50%}.selected-dot{background:var(--accent)}.live-dot{background:var(--diagram-live-color,var(--ok))}
@container editor-stage (min-width:980px){
  /* Parameter/recording panels scroll independently; never recenter the device. */
  .editor-dialog{display:flex;flex-direction:column;overflow:hidden}
  .editor-top,.editor-width-toolbar{flex-shrink:0}
  .editor-layout{flex:1;min-height:0;grid-template-rows:minmax(0,1fr)}
  .preview-column,.rules-column,.edit-column{min-height:0}
  .edit-column{overflow:auto;scrollbar-gutter:stable;align-content:start}
  .mirror-card{min-height:0;display:grid;grid-template-rows:auto minmax(0,1fr) 112px}
  .mirror-stage{min-height:0;overflow:visible;container-type:size}
  .mirror-stage :deep(.device-diagram){width:min(var(--mirror-stage-width),calc((var(--mirror-stage-height) - 112px)*var(--device-ratio)));margin:0 auto}
  .mirror-selection{min-height:0;box-sizing:border-box;grid-template-rows:14px minmax(0,1fr) 14px}
  .mirror-selection strong{min-height:0;overflow:auto}
  .editor-layout{grid-template-columns:minmax(155px,.65fr) minmax(0,2fr) minmax(285px,1.25fr)}
  .rules-column{order:0}.preview-column{order:1}.edit-column{order:2}
  .rule-list-card .rule-list{grid-template-columns:minmax(0,1fr)}
}

/* Three source-backed proposals share the same actions, drafts and input pipeline. */
.action-list-heading{align-items:center;margin-bottom:10px;flex-shrink:0}
.action-list-heading h3{font-size:13px}
.rule-list-card{min-height:0}
.rule-list-card .rule-list{display:grid;grid-template-columns:minmax(0,1fr);gap:7px;align-content:start;min-height:0;overflow:visible;padding:0}
.rule-item{position:relative;min-width:0}
.rule-item.managing{z-index:3}
.rule-list-card .rule-row{width:100%;box-sizing:border-box;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;padding:9px 10px;min-height:58px}
.rule-copy{display:grid;gap:5px;min-width:0}
.rule-row .rule-metadata{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;column-gap:7px;row-gap:3px}
.rule-list-card .rule-row b{font-size:12px;line-height:1.35}
.rule-list-card .rule-row small{font-size:11px;line-height:1.3}
.rule-list-card .rule-row.disabled{opacity:1;color:var(--text-dim)}
.rule-row .rule-state{display:flex;align-items:center;justify-self:start;gap:5px;color:var(--text-dim);font-size:10px;line-height:1.2}
.rule-row .rule-state i{display:block;width:5px;height:5px;padding:0;flex:0 0 auto;border-radius:50%;background:var(--text-dim)}
.rule-row .rule-state.enabled{color:#8cc7ef}
.rule-row .rule-state.enabled i{background:#4897d2}
.rule-context{box-sizing:border-box;padding:11px 9px;border:1px solid color-mix(in srgb,var(--accent) 50%,transparent);border-top:0;border-radius:0 0 8px 8px;background:var(--bg-panel)}
[data-layout-variant=inline] .rule-item.managing>.rule-row{border-radius:8px 8px 0 0}
.rule-context-title{display:block;min-width:0;overflow-wrap:anywhere;color:var(--text);font-size:12px;font-weight:700;line-height:1.4;margin-bottom:8px}
.rule-context-popover{position:absolute;inset:calc(100% + 5px) 0 auto;padding:12px 10px;border:1px solid #487292;border-radius:9px;background:var(--bg-panel);z-index:4}
.menu-above .rule-context-popover{inset:auto 0 calc(100% + 5px)}
.action-list-footer{display:grid;gap:9px;margin-top:auto;padding-top:12px;flex-shrink:0}
.new-action{width:100%;box-sizing:border-box;min-height:36px}
.rule-pagination{padding-top:0;margin-top:0}
.action-management-dock{box-sizing:border-box;min-height:117px;display:grid;align-content:center;padding:10px 0;border-top:1px solid rgba(255,255,255,.12)}
.action-management-hint{color:var(--text-dim);font-size:11px;text-align:center}
@container editor-stage (min-width:980px){
 .rule-list-card .rule-list{flex:1;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable}
 [data-layout-variant=popover] .rule-list-card .rule-list{overflow:visible}
 .editor-layout{grid-template-columns:minmax(185px,.78fr) minmax(0,1.9fr) minmax(285px,1.25fr)}
 .rule-list-card .rule-row{min-height:58px}
}
@container editor-stage (max-width:650px){
 .rule-list-card .rule-list{grid-template-columns:repeat(2,minmax(0,1fr))}
 .action-management-dock{min-height:117px}
}

@container editor-stage (max-width:380px){.rule-list-card .rule-list{grid-template-columns:minmax(0,1fr)}}
/* The accepted card popover stays fixed; only the global action placement varies. */
.editor-top{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:40px;margin-bottom:12px;flex-shrink:0}
.editor-heading{display:flex;align-items:center;gap:18px;min-width:0}
.editor-heading h3{font-size:15px;line-height:1.35;white-space:nowrap}
.shortcut-scope{color:var(--text-dim);font-size:11px;line-height:1.25}
.editor-save-state{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;color:var(--text-dim);font-size:11px;white-space:nowrap}
.editor-save-state i{width:5px;height:5px;border-radius:50%;background:#4897d2}
.editor-save-state.dirty i{background:#f5b942}
.editor-global-footer{display:flex;align-items:center;justify-content:center;flex:0 0 auto;box-sizing:border-box;padding-top:10px;margin-top:10px;border-top:1px solid rgba(255,255,255,.08)}
.editor-global-footer-split{justify-content:flex-end}
@container editor-stage (max-width:980px){.editor-top{align-items:flex-start;flex-wrap:wrap}.editor-heading{flex:1 1 100%}}
@container editor-stage (max-width:650px){.editor-top{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}.editor-heading{flex-wrap:wrap;gap:6px}.editor-global-footer{display:block}}
/* Accepted desktop layout: wider two-column cards, modestly smaller device. */
@container editor-stage (min-width:980px){
 .editor-layout{grid-template-columns:minmax(300px,1fr) minmax(0,1.45fr) minmax(350px,1.25fr)}
 .rule-list-card .rule-list{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 .rule-list-card .rule-row{min-height:72px;padding:10px 9px}
 .rule-row .rule-metadata{row-gap:5px}
 .rule-context-popover{padding:10px 8px}
 .rule-context-title{font-size:11px}
}
.action-trigger-grid>div{min-width:0}
.rule-editor-card{grid-template-columns:minmax(0,1fr);grid-template-rows:none;grid-auto-rows:max-content;align-content:start;align-items:start}
.recorder-bubble{display:block;grid-template-rows:none;grid-row:auto;grid-column:1;align-content:start;align-self:start}
.action-trigger-bubble{display:block;grid-row:auto;grid-column:1;padding:0;border:0;background:transparent}
.action-trigger-grid{display:block}
.action-trigger-grid>div:first-child{grid-column:auto;grid-row:auto}
.handheld-key-bubbles span:not(.live){animation:handheld-mapped-fill .85s ease-in-out infinite}
@keyframes handheld-mapped-fill{0%,100%{background-color:color-mix(in srgb,var(--accent) 35%,var(--bg-input))}50%{background-color:var(--bg-input)}}
@media(prefers-reduced-motion:reduce){.handheld-key-bubbles span:not(.live){animation:none}}
</style>

<style scoped>
.output-bubble{border-color:color-mix(in srgb,var(--accent) 30%,var(--border))}.output-bubble :deep(.editor-bubble){border:0;padding:0;margin-top:2px;background:transparent}.handheld-key-bubbles{position:absolute;inset:8px 0 auto;display:flex;justify-content:center;flex-wrap:wrap;gap:6px}.handheld-key-bubbles span{font-size:11px;padding:6px 9px;border:1px solid var(--border);border-radius:20px;background:var(--bg-input);color:var(--accent)}.mirror-stage{position:relative}.rule-editor-card{gap:10px}.output-help{font-size:11px;color:var(--text-dim)}.output-help summary{padding:4px 0;cursor:pointer}
</style>

<style scoped>
.editor-top{display:flex;justify-content:space-between;align-items:center;gap:12px}.editor-heading h3{margin:0;font-size:17px}.editor-toolbar{display:flex;align-items:center;gap:10px;min-width:0}.preview-selector{display:flex;align-items:center;gap:7px;position:relative;font-size:11px;white-space:nowrap}.preview-selector :deep(.dd){width:142px}.preview-selector :deep(.dropdown-trigger),.preview-selector :deep(.dd-trigger){min-height:40px}.preview-selector small{position:absolute;right:0;bottom:-14px;font-size:10px;color:var(--text-dim)}.io-flow{display:flex;align-items:center;justify-content:space-between;gap:5px;color:var(--text-dim);font-size:12px;min-height:30px}.io-flow .current{color:var(--accent);font-weight:700}.flow-arrow{color:var(--accent)}.creation-guide{padding:12px;background:var(--bg-input);border-radius:8px;color:var(--text)}.creation-guide b{font-size:12px}.creation-guide p{font-size:12px;line-height:1.7;margin:6px 0 0;color:var(--text-dim)}.creation-controls{display:grid;grid-template-columns:1fr 1fr;gap:8px}.creation-controls button{min-height:42px;padding:8px;border:1px solid var(--border);border-radius:7px;background:var(--bg-input);font:inherit;font-size:12px;color:var(--text);cursor:pointer}.creation-controls .creation-next,.creation-controls .creation-finish{grid-column:1/-1;background:var(--accent);color:#fff;font-weight:700}.creation-controls .creation-cancel{grid-column:1/-1}.input-issue{display:flex;align-items:flex-start;gap:6px;padding:10px;margin:0;border-radius:7px;background:color-mix(in srgb,var(--danger) 12%,var(--bg-panel));color:var(--danger);font-size:12px;line-height:1.6}.rule-row.creating{position:relative;isolation:isolate;border-style:dashed}.rule-row.creating::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;pointer-events:none;background:var(--accent);opacity:0;animation:new-action-pending 1.6s ease-in-out infinite;will-change:opacity}.creation-dot{display:inline-block;width:6px;height:6px;margin-right:5px;border-radius:50%;background:var(--accent);animation:new-action-dot 1.6s ease-in-out infinite}.handheld-key-bubbles span.live{background:var(--accent);border-color:var(--accent);color:#fff}.rule-row.creating i{padding:0}.rule-row.creating .rule-copy b{color:var(--accent)}@keyframes new-action-pending{50%{opacity:.15}}@keyframes new-action-dot{50%{opacity:.3}}@media(prefers-reduced-motion:reduce){.rule-row.creating::before,.creation-dot{animation:none}}
</style>

<style scoped>
.rule-pagination{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:8px}.rule-pagination button{min-width:0;white-space:nowrap}.rule-pagination span{white-space:nowrap;text-align:center}
</style>

<style scoped>
/* Inline-size containers have no intrinsic width. In the creation flex column,
   stretch the step panels instead of inheriting the grid's start alignment. */
.rule-editor-card--creating{display:flex!important;flex-direction:column;gap:12px;align-content:start;align-items:stretch}
.rule-editor-card--creating>*{min-width:0;flex-shrink:0}
.rule-editor-card--creating>.editor-bubble{grid-column:auto;grid-row:auto;align-self:stretch;box-sizing:border-box}
.rule-editor-card--creating>.creation-controls{display:flex;flex-wrap:wrap;gap:8px;grid-column:auto}
</style>

<style scoped>
.creation-guide-row{display:flex;align-items:center;justify-content:space-between;gap:8px}.creation-record-entry{min-height:40px;border:1px solid var(--border);background:var(--bg-input);color:var(--accent);border-radius:7px;padding:0 10px;font:600 12px inherit}
.action-trigger-bubble :deep(.seg.full .seg-btn){flex:1 1 auto;padding-inline:3px}
.action-trigger-bubble :deep(.seg.full){gap:4px}
</style>
