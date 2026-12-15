<script setup lang="ts">
// [AI:USER:TOUCHPAD] 布局/映射/专用键/背键→改变相应屏幕控件；自动隐藏后触摸原区域可恢复，隐藏不代表释放手柄功能。
// 不同虚拟输出可选项按实际支持呈现；触摸反馈不等于游戏震动，不能据同一开关推断全部反馈能力。
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue';
import Toggle from '@/components/Toggle.vue';
import Dropdown from '@/components/Dropdown.vue';
import Slider from '@/components/Slider.vue';
import { getUiSetting, loadUiSettings } from '@/bridge/uiSettings';
import { isNativeRuntime, on } from '@/bridge/ipc';
import { getSharedPowerLifecycle, isUiPowerReady, onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { resolveScreenTouchpadPreset } from '@/bridge/screenTouchpadDefaults';
import { LEFT_TOUCHPAD_MODES, RIGHT_TOUCHPAD_MODES, SINGLE_TOUCHPAD_MODES, SCREEN_TOUCHPAD_LAYOUTS,
  screenSummonPositions, STANDALONE_SPECIAL_MODES, TOUCH_FEEDBACK_MODES, SCREEN_AUTO_HIDE_OPTIONS, screenTouchpadsGet, screenTouchpadsSet, screenTouchpadProfile, screenTouchpadDefaults,
  type ScreenTouchpadConfig, type ScreenTouchpadState } from '@/bridge/screenTouchpads';

const props = withDefaults(defineProps<{ disabled?: boolean; persona?: string; steamDeckEnabled?: boolean; ps5Enabled?: boolean; presetConfig?: ScreenTouchpadConfig }>(),
  { disabled: false, persona: 'steamdeck', steamDeckEnabled: false, ps5Enabled: false });
const emit = defineEmits<{ (event:'preset-update', config:ScreenTouchpadConfig):void }>();
// The parent keys this instance by persona; pending saves keep their original slot.
const profile = screenTouchpadProfile(props.persona);
const placement=ref(getUiSetting('windowPlacement'));
const summonOptions=computed(()=>screenSummonPositions(placement.value));
function syncPlacement(){placement.value=getUiSetting('windowPlacement');}
const state = ref<ScreenTouchpadState>({ ...screenTouchpadDefaults(profile), persona: profile, ok: true, available: true, visible: false });
const loading = ref(true), saving = ref(false);
const error = ref('');
let disposed = false, generation = 0;
let feedbackEpoch = 0;
let unsubscribe: (() => void) | undefined;
let stopStatusPower: (() => void) | undefined;
let statusRead: AbortController | undefined;
let statusReadFailed = false, statusReadDeferred = false;
let statusRecheckPending = false, statusRecheckUsed = false;
let failedSaveReadback = false;
function retireStatusRead() {
  ++generation;
  statusRead?.abort();
  statusRead = undefined;
  statusReadFailed = false;
  statusRecheckPending = false;
}
const baseLocked = computed(() => props.disabled || loading.value);
const masterEnabled = computed(() => state.value.masterEnabled !== false);
const locked = computed(() => baseLocked.value || !masterEnabled.value);
const choicesLocked = computed(() => locked.value || saving.value);
const psAllowed = computed(() => profile === 'dualsense-edge' && props.ps5Enabled &&
  (props.presetConfig !== undefined || state.value.ps5Available === true));
const deckAllowed = computed(() => profile === 'steamdeck' && props.steamDeckEnabled && (props.presetConfig !== undefined || state.value.steamDeckAvailable === true));
// Keep the preset label visible while the virtual target is off, but not selectable.
const leftModes = computed(() => LEFT_TOUCHPAD_MODES.filter(mode =>
  (mode.value !== 'steamdeck' || profile === 'steamdeck') && (mode.value !== 'dualsense' || profile === 'dualsense-edge'))
  .map(mode => ({ ...mode, label: mode.label.replace(' (Steam内设置)', ''), sub: mode.label.includes('(Steam内设置)') ? 'Steam内设置' : undefined, disabled: (mode.value === 'steamdeck' && !deckAllowed.value) || (mode.value === 'dualsense' && !psAllowed.value) })));
const rightModes = computed(() => RIGHT_TOUCHPAD_MODES.filter(mode =>
  (mode.value !== 'steamdeck' || profile === 'steamdeck') && (mode.value !== 'dualsense' || profile === 'dualsense-edge'))
  .map(mode => ({ ...mode, label: mode.label.replace(' (Steam内设置)', ''), sub: mode.label.includes('(Steam内设置)') ? 'Steam内设置' : undefined, disabled: (mode.value === 'steamdeck' && !deckAllowed.value) || (mode.value === 'dualsense' && !psAllowed.value) })));
const singleModes = computed(() => SINGLE_TOUCHPAD_MODES.filter(mode => mode.value !== 'dualsense' || profile === 'dualsense-edge')
  .map(mode => ({ ...mode, label: mode.label.replace(' (Steam内设置)', ''), sub: mode.label.includes('(Steam内设置)') ? 'Steam内设置' : undefined, disabled: mode.value === 'dualsense' && !psAllowed.value })));
const rearSupported = profile === 'steamdeck' || props.persona === 'dualsense-edge';
const standaloneSpecial = profile === 'disabled';
const specialOptions = computed(() => standaloneSpecial ? STANDALONE_SPECIAL_MODES : profile === 'steamdeck'
  ? [{ value: 0, label: '关闭' }, { value: 1, label: '只开启 Steam' }, { value: 2, label: '只开启三点' }, { value: 'steamdeck', label: '开启Steam全部' }]
  : profile === 'dualsense-edge'
    ? [{ value: 0, label: '关闭' }, { value: 'steamdeck', label: '开启Steam全部' }, { value: 1, label: '只开启 PS' }, { value: 2, label: '只开启静音' }, { value: 3, label: '开启PS5全部' }]
    : profile === 'elite' ? [{ value: 0, label: '关闭' }, { value: 'steamdeck', label: '开启Steam全部' }, { value: 1, label: '开启Xbox按键' }] : [{ value: 0, label: '关闭' }]);
// Old Xbox toggle configurations used mask 3, but Xbox only exposes Guide.
const specialSelection = computed(() => standaloneSpecial ? state.value.standaloneSpecialMode ?? 'off'
  : state.value.standaloneSpecialMode === 'steamdeck' || (profile === 'steamdeck' && state.value.specialMask === 3) ? 'steamdeck'
  : profile === 'elite' ? state.value.specialMask & 1 : state.value.specialMask);
const rearOptions = computed(() => profile === 'steamdeck'
  ? [{ value: 10, label: 'L5+R5' }, { value: 5, label: 'L4+R4' }, { value: 15, label: '全开启' }, { value: 0, label: '全关闭' }]
  : profile === 'dualsense-edge'
    ? [{ value: 5, label: 'LFN+RFN' }, { value: 10, label: 'LB+RB' }, { value: 15, label: '全开启' }, { value: 0, label: '全关闭' }]
    : [{ value: 0, label: '全关闭' }]);
const overlaysEnabled = computed(() => (state.value.standaloneSpecialMode !== undefined && state.value.standaloneSpecialMode !== 'off') || state.value.layout !== 'off' || state.value.summonPosition !== 'off' || state.value.specialMask !== 0 || state.value.rearMask !== 0 || state.value.summonEnabled || state.value.specialEnabled || state.value.rearEnabled);
const mouseEnabled = computed(() => state.value.layout === 'single' ? state.value.singleMode === 'mouse' : state.value.leftMode === 'mouse' || state.value.rightMode === 'mouse');
// Standalone actions surface real backend failures instead of a successful UI-only click.
const specialErrors: Record<string,string> = {
  'action-queue-unavailable': '专用按键执行队列不可用，请重试。',
  'input-power-gate': '专用按键暂不可用，请等待唤醒恢复完成。',
  'steam-menu-unavailable': 'Steam 菜单不可用：请检查大屏原生按键入口和本地调试通道；不要求 Steam 位于前台。',
  'steam-menu-result-uncertain': 'Steam 菜单未确认响应，请先检查当前菜单状态，避免重复触发。',
  'microphone-mute-failed': '默认麦克风静音失败，请检查录音设备与权限。',
  'keyboard-injection-failed': 'Steam 快捷键发送失败，请检查权限。',
  'physical-modifiers-held': '请先松开 Ctrl、Shift、Alt 或 Windows 键后重试。',
};
function nativeFailure(state: ScreenTouchpadState): string {
  if (!state.error) return '';
  const code = state.error >>> 0;
  const label = code >= 0x80000000 ? '0x' + code.toString(16).toUpperCase().padStart(8, '0') : String(code);
  const prefix = state.settingsSaved ? '设置已保存。' : '';
  if (code === 0x80004004) return prefix + 'Windows 上次触摸板操作已中止（' + label + '）。如触摸正常可继续使用，无响应时再重新开启。';
  return prefix + '触摸板操作返回错误（Windows ' + label + '），无响应时可重新开启后重试。';
}
const status = computed(() => error.value || ((standaloneSpecial || profile === 'steamdeck' || state.value.standaloneSpecialMode === 'steamdeck') && specialErrors[state.value.standaloneSpecialStatus ?? '']) || nativeFailure(state.value));
async function refresh(): Promise<void> {
  if (disposed || saving.value || statusRead) return;
  if(props.presetConfig){state.value={...resolveScreenTouchpadPreset(profile,props.presetConfig),persona:profile,ok:true,available:true,visible:false,reason:'boot-mode-preset'};loading.value=false;return;}
  const power = getSharedPowerLifecycle();
  if (isNativeRuntime && power && !sliderPower(power)) return;
  const ticket = ++generation;
  const publication = statusPowerKey(power);
  const current = () => !disposed && ticket === generation && statusPowerKey() === publication;
  const owner = statusRead = new AbortController();
  statusReadFailed = false;
  try {
    const next = await screenTouchpadsGet(profile, owner.signal);
    if (next?.persona !== profile) throw new Error('触摸板档位未确认');
    if (current()) {
      state.value = next;
      loading.value = false;
      if (!failedSaveReadback) error.value = '';
      failedSaveReadback = false;
    }
  }
  catch (e) { if (current()) {
    statusReadFailed = true;
    if (!failedSaveReadback) error.value = e instanceof Error ? e.message : String(e);
  } }
  finally {
    if (statusRead === owner) {
      statusRead = undefined;
      if (statusReadFailed) retryConfirmedStatusRead();
      else statusRecheckPending = false;
    }
  }
}
function retryConfirmedStatusRead() {
  if (!statusRecheckPending || statusRecheckUsed) return;
  statusRecheckPending = false;
  statusRecheckUsed = true;
  void refresh();
}
async function saveLivePatch(patch: Partial<ScreenTouchpadConfig>): Promise<ScreenTouchpadState | undefined> {
  retireStatusRead();
  const ticket = generation, power = sliderPower();
  const current = () => !disposed && ticket === generation && power === sliderPower();
  saving.value = true;
  try {
    const next = await screenTouchpadsSet(patch, profile);
    if (current()) {
      if (next?.persona !== profile || (isNativeRuntime ? next.settingsSaved !== true : next.ok !== true)) {
        error.value = next?.reason === 'settings-write-failed' ? '设置保存失败，未应用。' : '设置未成功应用，请重试。';
        failedSaveReadback = true;
      } else {
        state.value = next;
        // A committed config with a native error is rendered from actual state;
        // do not label it unsaved or freeze a stale runtime message in error.value.
        error.value = !next.ok && !next.error ? '设置已保存，但触摸板暂未就绪，请重新开启后重试。' : '';
        return next;
      }
    }
  } catch (e) { if (current()) { error.value = e instanceof Error ? e.message : String(e); failedSaveReadback = true; } }
  finally {
    const stale = !disposed && !current();
    const needsStatus = stale || statusReadDeferred || failedSaveReadback;
    statusReadDeferred = false;
    if (stale || failedSaveReadback) loading.value = true;
    saving.value = false;
    if (needsStatus) void refresh();
  }
}
function editPreset(preset: ScreenTouchpadConfig, patch: Partial<ScreenTouchpadConfig>): void {
  state.value = { ...state.value, ...patch };
  emit('preset-update', { ...preset, ...patch });
}
function matchesPatch(config: ScreenTouchpadConfig, patch: Partial<ScreenTouchpadConfig>): boolean {
  return (Object.keys(patch) as (keyof ScreenTouchpadConfig)[]).every(key => config[key] === patch[key]);
}
async function commitChoice(patch: Partial<ScreenTouchpadConfig>, accepted?: () => void): Promise<void> {
  if (disposed || baseLocked.value || saving.value ||
      (!masterEnabled.value && patch.masterEnabled === undefined) || matchesPatch(state.value, patch)) return;
  const epoch = feedbackEpoch;
  if (props.presetConfig) {
    editPreset(props.presetConfig, patch);
    accepted?.();
    return;
  }
  const power = sliderPower();
  const result = await saveLivePatch(patch);
  if (accepted && !disposed && !props.presetConfig && epoch === feedbackEpoch && result?.ok === true &&
      power === sliderPower() && matchesPatch(result, patch) && matchesPatch(state.value, patch)) accepted();
}
function commitMaster(value: boolean, accepted: () => void): Promise<void> {
  if (value === masterEnabled.value) return Promise.resolve();
  return commitChoice({ masterEnabled: value }, accepted);
}
function commitSpecial(value: string | number, accepted: () => void): void | Promise<void> {
  if (standaloneSpecial) {
    // Persist only the disabled overlay slot; never mutate outputTarget or a PS/Deck slot.
    if (STANDALONE_SPECIAL_MODES.some(mode => mode.value === value))
      return commitChoice({ standaloneSpecialMode: value as ScreenTouchpadConfig['standaloneSpecialMode'] }, accepted);
  } else if (value === 'steamdeck') return commitChoice({ standaloneSpecialMode: 'steamdeck' }, accepted);
  else return commitChoice({ standaloneSpecialMode: 'off', specialMask: Number(value), specialEnabled: Number(value) !== 0 }, accepted);
}
function commitLayout(layout: ScreenTouchpadConfig['layout'], accepted: () => void): Promise<void> {
  const patch: Partial<ScreenTouchpadConfig> = { layout, enabled: layout !== 'off' };
  // New PS profiles seed native halves in defaults; changing layout must not
  // replace independently saved keyboard/mouse/native mappings.
  if (layout === 'dual' && profile === 'dualsense-edge' && !psAllowed.value) {
    if (state.value.leftMode === 'dualsense') patch.leftMode = 'wasd';
    if (state.value.rightMode === 'dualsense') patch.rightMode = 'mouse';
  }
  if (layout === 'single' && state.value.singleMode === 'dualsense' && !psAllowed.value) patch.singleMode = 'mouse';
  return commitChoice(patch, accepted);
}

type SliderField = 'scale' | 'transparency' | 'mouseSensitivity';
const sliderDraft = shallowRef<{ field: SliderField; input: HTMLInputElement; panel: HTMLElement;
  from: number; value: number; power: string }>();
let stopSliderPower: (() => void) | undefined;
let stopSliderVisibility: (() => void) | undefined;
function sliderPower(power = getSharedPowerLifecycle()) {
  if (!power && !isNativeRuntime) return 'browser';
  return isUiPowerReady(power) ? sharedPowerOperationKey(power) : undefined;
}
function statusPowerKey(power = getSharedPowerLifecycle()) {
  const scope = sliderPower(power);
  return scope === undefined ? undefined : JSON.stringify([scope, power?.publicationRevision]);
}
function ownsSlider(input: HTMLInputElement) {
  if (!isUiVisible() || !isControlAvailable(input)) return false;
  const modal = topGamepadModal(document);
  return !modal || modal.contains(input);
}
function cancelSlider() {
  sliderDraft.value = undefined;
  stopSliderPower?.(); stopSliderPower = undefined;
  stopSliderVisibility?.(); stopSliderVisibility = undefined;
}
function endSlider(event: Event) {
  const draft = sliderDraft.value;
  if (!draft || draft.input !== event.target) return;
  // Slider signals edit end before commit. A no-change release has no commit.
  queueMicrotask(() => { if (sliderDraft.value === draft) cancelSlider(); });
}
function invalidateSlider() {
  const draft = sliderDraft.value;
  if (!draft) return;
  cancelSlider();
  window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { detail: { panel: draft.panel, input: draft.input } }));
}
function beginSlider(field: SliderField, event: Event) {
  const input = event.target;
  const panel = event.currentTarget;
  const power = sliderPower();
  if (disposed || choicesLocked.value || !power || !(input instanceof HTMLInputElement) ||
      !(panel instanceof HTMLElement) || !ownsSlider(input)) return;
  if (sliderDraft.value?.input === input) return;
  invalidateSlider();
  const from = state.value[field];
  const draft = { field, input, panel, from, value: from, power };
  sliderDraft.value = draft;
  const stopVisibility = onUiVisibilityChange(visibility => { if (!visibility.visible) invalidateSlider(); });
  if (sliderDraft.value !== draft) { stopVisibility(); return; }
  stopSliderVisibility = stopVisibility;
  if (!isNativeRuntime) return;
  const stopPower = onSharedPowerLifecycle(state => {
    if (sliderDraft.value && sliderDraft.value.power !== sliderPower(state)) invalidateSlider();
  }, { observeNotificationSequence: true, observeSuspendSerial: true });
  if (sliderDraft.value === draft) stopSliderPower = stopPower;
  else stopPower();
}
function sliderValue(field: SliderField): number {
  const draft = sliderDraft.value;
  return draft?.field === field ? draft.value : state.value[field];
}
function updateSlider(field: SliderField, value: number) {
  const draft = sliderDraft.value;
  if (draft?.field === field) sliderDraft.value = { ...draft, value };
}
function commitSlider(field: SliderField, value: number) {
  const draft = sliderDraft.value;
  if (!draft || draft.field !== field) return;
  cancelSlider();
  if (draft.value !== value || draft.from === value || draft.from !== state.value[field] ||
      draft.power !== sliderPower() || choicesLocked.value || !ownsSlider(draft.input)) return;
  void commitChoice({ [field]: value });
}
watch([state, choicesLocked, overlaysEnabled, mouseEnabled], () => {
  const draft = sliderDraft.value;
  if (draft && (choicesLocked.value || !overlaysEnabled.value || draft.from !== state.value[draft.field] ||
      (draft.field === 'mouseSensitivity' && (state.value.layout === 'off' || !mouseEnabled.value)))) invalidateSlider();
}, { flush: 'sync' });
watch(() => props.presetConfig, invalidateSlider, { flush: 'sync' });
watch(()=>props.presetConfig,()=>{if(props.presetConfig)void refresh();});
onMounted(() => {
  window.addEventListener('ui-settings:loaded',syncPlacement);
  window.addEventListener('ui-settings:changed',syncPlacement);
  void loadUiSettings().then(syncPlacement).catch(()=>{}); void refresh(); if(props.presetConfig)return;
  unsubscribe = on<ScreenTouchpadState>('screenTouchpads.updated', next => {
    if (!disposed && next.persona === profile && !saving.value) {
      if (isNativeRuntime && !sliderPower()) return;
      // A delayed write publication is a hint, not a receipt for this page.
      if (isNativeRuntime && next.settingsSaved === true) { retireStatusRead(); void refresh(); return; }
      retireStatusRead(); failedSaveReadback = false; state.value = next; loading.value = false;
    }
  });
  if (!isNativeRuntime) return;
  let powerKey = sliderPower();
  let publication = statusPowerKey();
  const requestStatus = () => {
    if (saving.value) statusReadDeferred = true;
    else void refresh();
  };
  stopStatusPower = onSharedPowerLifecycle(power => {
    const next = sliderPower(power);
    const nextPublication = statusPowerKey(power);
    const scopeChanged = next !== powerKey;
    if (!scopeChanged && nextPublication === publication) return;
    powerKey = next;
    publication = nextPublication;
    if (!scopeChanged && !statusRead && !statusReadFailed) return;
    retireStatusRead();
    statusRecheckUsed = false;
    statusReadDeferred = false;
    if (next) requestStatus();
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true, onReadyRecheck(power) {
    if (!powerKey || statusPowerKey(power) !== publication || statusRecheckUsed || (!statusRead && !statusReadFailed)) return;
    statusRecheckPending = true;
    if (!statusRead && statusReadFailed) retryConfirmedStatusRead();
  } });
});
onActivated(() => { syncPlacement();void refresh(); });
onDeactivated(() => { ++feedbackEpoch; invalidateSlider(); });
onBeforeUnmount(() => {
  window.removeEventListener('ui-settings:loaded',syncPlacement);
  window.removeEventListener('ui-settings:changed',syncPlacement);
  invalidateSlider();
  disposed = true; retireStatusRead(); unsubscribe?.(); stopStatusPower?.();
});
</script>

<template>
  <div class="touchpad-page-settings">
    <div class="touchpad-master"><div class="touchpad-master-copy"><strong>触控板总开关</strong><span>{{masterEnabled?'当前手柄的设置已启用':'已关闭，保留当前手柄的设置'}}</span></div><Toggle :model-value="masterEnabled" aria-label="触控板总开关" :disabled="baseLocked || saving" :commit="commitMaster"/></div>
    <div class="screen-touchpads-bubble" :class="{'touchpad-disabled':!masterEnabled}">
    <div class="screen-touchpad-layout screen-touchpad-field"><label>屏幕触摸板</label>
      <Dropdown :model-value="state.layout" :options="SCREEN_TOUCHPAD_LAYOUTS" :disabled="choicesLocked"
        aria-label="屏幕触摸板布局" :commit="(value, accepted) => commitLayout(value as ScreenTouchpadConfig['layout'], accepted)" />
    </div>
    <div class="screen-touchpad-auto-hide screen-touchpad-field" title="触摸板、控制中心呼出键和专用按键闲置后完全不可见，触摸原区域即可恢复；保持按住时不会隐藏。">
      <label>自动隐藏</label>
      <Dropdown :model-value="state.autoHideSeconds ?? 15" :options="SCREEN_AUTO_HIDE_OPTIONS" :disabled="choicesLocked"
        aria-label="触摸板和专用按键自动隐藏" :commit="(value, accepted) => commitChoice({ autoHideSeconds: value as ScreenTouchpadConfig['autoHideSeconds'] }, accepted)" />
    </div>
    <template v-if="state.layout !== 'off'">
      <div v-if="state.layout === 'single'" class="screen-touchpad-single-mode screen-touchpad-field"><label>触摸板映射</label>
        <Dropdown :model-value="state.singleMode" :options="singleModes" :disabled="choicesLocked"
          aria-label="单触摸板映射模式" :commit="(value, accepted) => commitChoice({ singleMode: value as ScreenTouchpadConfig['singleMode'] }, accepted)" />
      </div>
      <template v-else>
        <div class="screen-touchpad-mode screen-touchpad-field"><label>左侧映射</label>
          <Dropdown :model-value="state.leftMode" :options="leftModes" :disabled="choicesLocked"
            aria-label="左触摸板映射模式" :commit="(value, accepted) => commitChoice({ leftMode: value as ScreenTouchpadConfig['leftMode'] }, accepted)" />
        </div>
        <div class="screen-touchpad-mode screen-touchpad-field"><label>右侧映射</label>
          <Dropdown :model-value="state.rightMode" :options="rightModes" :disabled="choicesLocked"
            aria-label="右触摸板映射模式" :commit="(value, accepted) => commitChoice({ rightMode: value as ScreenTouchpadConfig['rightMode'] }, accepted)" />
        </div>
      </template>
    </template>
    <div class="screen-control-selects" data-gp-group="screen-control-selects">
      <div class="screen-control-select screen-touchpad-field"><label>呼出YeManCC控制中心</label>
        <Dropdown :model-value="state.summonPosition" :options="summonOptions" :disabled="choicesLocked"
          aria-label="呼出YeManCC控制中心位置" :commit="(value, accepted) => commitChoice({ summonPosition: value as ScreenTouchpadConfig['summonPosition'], summonEnabled: value !== 'off' }, accepted)" />
      </div>
      <div class="screen-control-select screen-touchpad-field"><label>{{presetConfig?'屏幕专用按键 · 触摸':'专用按键'}}</label>
        <Dropdown :model-value="specialSelection" :options="specialOptions" :disabled="choicesLocked"
          aria-label="专用按键组合" :commit="commitSpecial" />
      </div>
      <div class="screen-control-select screen-touchpad-field"><label>{{presetConfig?'屏幕背部按键 · 触摸':'背部按键'}}</label>
        <Dropdown :model-value="state.rearMask" :options="rearOptions" :disabled="choicesLocked || !rearSupported"
          aria-label="背部按键组合" placeholder="选择组合" :commit="(value, accepted) => commitChoice({ rearMask: Number(value), rearEnabled: Number(value) !== 0 }, accepted)" />
      </div>
      <div v-if="overlaysEnabled" class="screen-touchpad-feedback screen-touchpad-field" title="触摸板和屏幕按键共用掌机内置手柄马达：按下轻震，触摸板滑动一段距离后再轻震。无需开启虚拟手柄；实际手感依机型而定。"><label>触摸反馈</label>
        <Dropdown :model-value="state.touchFeedback ?? 'medium'" :options="TOUCH_FEEDBACK_MODES" :disabled="choicesLocked"
          aria-label="触摸板触摸反馈" :commit="(value, accepted) => commitChoice({ touchFeedback: value as ScreenTouchpadConfig['touchFeedback'] }, accepted)" />
      </div>
    </div>
    <div v-if="overlaysEnabled" class="screen-touchpad-sliders" @gp:slider-edit-end="endSlider">
      <Slider :model-value="sliderValue('scale')" require-edit-start data-gp-slider-draft label="触摸板缩放" unit="%" :min="50" :max="200" :step="5"
        :accelerate="false" :disabled="choicesLocked" @gp:slider-edit-start="beginSlider('scale', $event)" @gp:slider-edit-cancel="cancelSlider"
        @update:model-value="updateSlider('scale', $event)" @commit="commitSlider('scale', $event)" />
      <Slider :model-value="sliderValue('transparency')" require-edit-start data-gp-slider-draft label="触摸板显示透明度" unit="%" :min="0" :max="100" :step="5" title="触摸板和屏幕按键按住时可见度提升 50%（最高 100%）并显示外发光，松开恢复。"
        :disabled="choicesLocked" @gp:slider-edit-start="beginSlider('transparency', $event)" @gp:slider-edit-cancel="cancelSlider"
        @update:model-value="updateSlider('transparency', $event)" @commit="commitSlider('transparency', $event)" />
      <Slider v-if="state.layout !== 'off' && mouseEnabled" class="screen-touchpad-mouse-sensitivity" :model-value="sliderValue('mouseSensitivity')" require-edit-start data-gp-slider-draft label="触摸板鼠标灵敏度" unit="%"
        :min="10" :max="300" :step="5" :disabled="choicesLocked" @gp:slider-edit-start="beginSlider('mouseSensitivity', $event)" @gp:slider-edit-cancel="cancelSlider"
        @update:model-value="updateSlider('mouseSensitivity', $event)" @commit="commitSlider('mouseSensitivity', $event)" />
    </div>
    <p v-if="status" class="muted screen-touchpad-status" role="status">{{ status }}</p>
    </div>
    <p class="touchpad-memory-note"><span aria-hidden="true">●</span>按虚拟手柄分别记忆 · 切换请返回控制器页</p>
  </div>
</template>

<style scoped>
.screen-touchpads-bubble{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px;margin-top:10px;padding:10px;border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent)}
.screen-touchpad-field{min-width:0;display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:4px}
.screen-touchpad-field label{font-size:11px;line-height:14px;color:var(--text-dim);white-space:nowrap}
.screen-touchpad-field :deep(.dd){min-width:0;max-width:100%}
.screen-touchpad-field :deep(.dd-trigger){min-width:0;min-height:34px;padding:0 8px;gap:6px;font-size:12px}
.screen-touchpad-field :deep(.dd-selected-label){min-width:0;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis}
.screen-touchpad-single-mode,.screen-control-selects,.screen-touchpad-sliders,.screen-touchpad-status{grid-column:1 / -1}
.screen-control-selects,.screen-touchpad-sliders{min-width:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px}
.screen-touchpad-sliders{padding-top:2px;border-top:1px solid rgba(255,255,255,.06)}
.screen-touchpad-sliders :deep(.slider){min-width:0;padding:4px 0 0}
.screen-touchpad-sliders :deep(.slider-head){gap:6px;margin-bottom:4px}
.screen-touchpad-sliders :deep(.slider-label){font-size:11px;white-space:nowrap}
.screen-touchpad-sliders :deep(.slider-val){flex-shrink:0;font-size:12px}
.screen-touchpad-mouse-sensitivity{grid-column:1 / -1}
.screen-touchpad-status{font-size:11px;line-height:1.6;margin:0;overflow-wrap:anywhere}
</style>
