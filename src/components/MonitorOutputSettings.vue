<script setup lang="ts">
import { captureKeyFeedbackAction, captureKeyFeedbackControlChange, captureKeyFeedbackPopupActivation, feedbackOnChange, feedbackOnSwitch, type KeyFeedbackScope } from '@/bridge/keyFeedback';
// [AI:USER:MONITOR] 显示模式控制启停与时机。弹出提示独立，切换模板不改变显示模式。
// 编辑→修改当前模板；返回→回到监控页。缺数据如实显示未知/无数据，不能把预览、期望转速或TDP上限当实测。
// 输出恢复与失败状态按实际结果呈现；具体协调读 bridge/monitorOutputCoordinator.ts，UI/手柄共性见 [AI:UI:*]。
import { subscribeMonitorCpuName } from '@/bridge/monitorHardwareMetadata';
import SettingsSections from '@/components/SettingsSections.vue';
import { computed, nextTick, onMounted, onActivated, onDeactivated, onUnmounted, reactive, ref, shallowRef, watch } from 'vue';
import Dropdown from './Dropdown.vue';
import Slider from './Slider.vue';
import Toggle from './MonitorToggle.vue';
import SegButton from './SegButton.vue';
import InlineIcon from './InlineIcon.vue';
import MonitorHudPreview from './MonitorHudPreview.vue';
import { subscribeMonitorGameLogo } from '@/bridge/monitorGameLogo';
import MonitorCrosshair from './MonitorCrosshair.vue';
import { prepareHudUnderlayFile } from '@/bridge/monitorHudUnderlayImport';
import { pickNativeHudUnderlayFile } from '@/bridge/monitorHudUnderlayPicker';
import { invoke, isNativeRuntime, on } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, isUiPowerReady, onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';
import {isGamepadActivation} from '@/gamepad/activationEvidence'
import { focusGamepadElement, setGamepadFocused } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable } from '@/gamepad/controlScope';
import { nearestSpatialTarget } from '@/gamepad/spatial';
import { GAMEPAD_MAPPING_APPEARANCES, GAMEPAD_MAPPING_SCALE, HUD_DEFAULT_TEMPLATE_SCALES, HUD_TEXT_SCALE_MAX, HUD_TEMPLATES, switchMonitorHudTemplate, resetMonitorHudTemplate, type HudTemplateId, HUD_LANGUAGES, HUD_CROSSHAIRS, HUD_VISIBILITIES, HUD_UNDERLAY_PRESETS, HUD_DATA_PRESETS, type HudDataPresetId, HUD_METRICS, HUD_LAYOUTS, HUD_FONTS, HUD_FPS_FONTS, isHorizontalHudLayout, isVerticalHudLayout, selectableMonitorOutput, monitorOutputChoice, RTSS_MONITOR_TEMPLATES, MONITOR_OUTPUTS, makeHudFixture, hudFromUniformSnapshot, normalizeMonitorOutput, type HudMetricId, type HudAppearance, type HudData } from '@/bridge/monitorHudModel';
import { readMonitorOutputPreferences, saveRtssOsdBlock, saveMonitorEditorChanges, type MonitorEditorChange, saveMonitorHudChoice, onMonitorOutputApplying, onMonitorOutputPreferencesChanged, readMonitorOutputRuntime, monitorOutputCoordinator, onMonitorHudAvailability } from '@/bridge/monitorOutput';
import { hudLayoutFields, monitorEditorContext, monitorHudChoiceContext, matchesMonitorHudChoice, MonitorUnderlayChanged, MonitorVisibilityChanged, type MonitorHudChoice } from '@/bridge/monitorHudModel';
import { captureRtssOverlayPower, setRtssZoom } from '@/bridge/yeman';
import { readPersistedMonitorOutput } from '@/bridge/settingsRepository';
import { subscribeMonitorSnapshot, subscribeMonitorTdpState, type MonitorSnapshotView, type TdpRuntimeSnapshot } from '@/bridge/monitorData';
import type { AppliedMonitorOutput } from '@/bridge/monitorOutputCoordinator';
import { createMonitorLiveEdits, type MonitorEditConfirmation } from '@/bridge/monitorLiveEdits';
import type { MonitorOutputPreferences } from '@/bridge/monitorHudModel';
import { createHudAgeLease } from '@/bridge/monitorHudFreshness';
const emit=defineEmits<{(event:'close',origin:KeyFeedbackScope|null):void;(event:'edit',origin:KeyFeedbackScope|null):void;(event:'ready'):void}>();
const props = withDefaults(defineProps<{ previewOnly?: boolean; overviewOnly?: boolean; editorVariant?:'a'|'b'|'c' }>(), { previewOnly: false, editorVariant:'a' });
const prefs = reactive(normalizeMonitorOutput());
const osdBlockPreference = ref(true);
const osdBlocked = computed(() => prefs.enabled || osdBlockPreference.value);
const loading = ref(true), editBusy = ref(false), outputChoiceBusy = ref(false), status = ref('读取监控配置…'), failed = ref(false);
const templateSwitching=ref(false);
const busy = computed(() => editBusy.value || outputChoiceBusy.value || templateSwitching.value);
const hwSettings = ref<HwSettings>();
const hwLink = computed(()=>hwSettings.value?.linked)
async function hwCommand(mode:'set-link'|'show-sensors',accepted:()=>void,linked?:boolean){
  const owner=captureSharedPowerPublicationPermit()
  if(!owner||!active||busy.value||hwPending.value||!isNativeRuntime||props.previewOnly||(mode!=='set-link'&&!hwLink.value))return
  const page=feedbackEpoch
  ++hwEpoch
  hwPending.value=true
  hwFeedback.value=''
  const current=()=>active&&page===feedbackEpoch&&owner.current()
  try {
    const result=await invoke<{ok:boolean;linked?:boolean;maximized?:boolean;stopConfirmed?:boolean}>('monitor.hwinfo.manage',
      {mode,enabled:linked,...owner.wire},{timeoutMs:110000})
    if(!current())return
    if(!result.ok)throw Error()
    if(mode==='set-link'){
      if(result.linked!==linked)throw Error()
      const saved=await readHwSettings(false,true)
      if(!current())return
      if(!saved||saved.linked!==linked)throw Error()
      if(!linked&&result.stopConfirmed!==true){hwFeedback.value='自动联动已关闭，未能确认 HWiNFO 退出';return}
    }else if(result.maximized!==false)throw Error()
    if(current())accepted()
  }catch{
    if(current()&&mode==='set-link')await readHwSettings(false,true)
    if(current())hwFeedback.value=mode==='set-link'?'HWiNFO 状态未确认，请重试':'未能显示 HWiNFO 传感器窗口'
  }finally{
    hwPending.value=false
    readHwSettingsAfterRecovery()
  }
}
function toggleHwLink(event:MouseEvent){
 if(hwLink.value===undefined){void readHwSettings();return}
 return feedbackOnSwitch(event,!hwLink.value,()=>hwLink.value===true,
  (value,accepted)=>hwCommand('set-link',accepted,value))
}
function releasePointerFocus(){
 hwFocus=undefined
 if(editorElement.value?.querySelector('.focused')||wing.value?.querySelector('.focused'))setGamepadFocused(null)
}
const hwReadError = '未能读取 HWiNFO 设置。';
const hwPending = ref(false), hwProbing = ref(false), hwFeedback = ref('');
const hwSavingAvailable = computed(() => hwSettings.value?.sensorSavingAvailable===true);
const hwSaving = computed(() => confirmedHwSaving(hwSettings.value));
const hwSavingHint = computed(() => {
  const state = hwSettings.value;
  if (!state?.linked || hwPending.value || hwSaving.value !== null || !state.runtimePeriodMs) return '';
  if (state.sensorPolicy === 'unconfirmed-sensor-publishing') {
    const rows = state.cStateRows ?? 0;
    return Number.isSafeInteger(rows) && rows > 0
      ? 'HWiNFO 仍在更新 ' + rows + ' 项 C-State 驻留率，节能未完全生效。'
      : 'HWiNFO 仍在更新应停用的传感器，节能未完全生效。';
  }
  if (state.sensorPolicy === 'unconfirmed-sensor-preference-drift') return '传感器配置已变化，请重新选择开启或关闭节能。';
  return '';
});
const hwPeriodOverride = computed(() => {
  const state = hwSettings.value;
  if(state?.linked===false)return '已关闭';
  if (!state) return '未读取';
  if (!Number.isSafeInteger(state.runtimePeriodMs) || state.runtimePeriodMs <= 0) return '未确认';
  if (state.runtimePeriodMs !== state.globalMs) return `运行中:${state.runtimePeriodMs} ms`;
  return state.preset === 'custom' ? '当前配置' : '';
});
const hwOptions = computed(() => hwPeriodOverride.value
  ? [{value:'custom',label:hwPeriodOverride.value,disabled:true}, ...pollingOptions] : [...pollingOptions]);
// INI input drift is separate from the live sensor saving switch.
const hwMonitorInputDrift = computed(() => {
  const state = hwSettings.value;
  return !!state && state.runtimePeriodMs > 0 && 'monitorInputsConfirmed' in state && state.monitorInputsConfirmed !== true;
});
const retryHwPreset = computed(() => !!hwFeedback.value || hwMonitorInputDrift.value || (!!hwSettings.value && hwSettings.value.runtimePeriodMs !== hwSettings.value.globalMs));
let hwEpoch = 0;
let hwPassiveReadEpoch: number | undefined;
let offHwInfoHealth: (() => void) | undefined;
let offHwInfoPower: (() => void) | undefined;
let hwRecoveryReadPending = false;

function hwPowerScope(power = getSharedPowerLifecycle()) {
  return power?.scopeReadbackPending ? undefined : sharedPowerOperationKey(power);
}

const outputPanel = ref<HTMLElement|null>(null);
let hwFocus: { button: HTMLElement; scope: string } | undefined;
watch(hwPending, async pending => {
  if (pending) {
    const button = document.activeElement;
    const scope = hwPowerScope();
    hwFocus = scope && button instanceof HTMLElement && outputPanel.value?.contains(button) &&
      button.matches('.focused') ? { button, scope } : undefined;
    return;
  }
  const prior = hwFocus;
  hwFocus = undefined;
  if (!prior) return;
  await nextTick();
  if (!active || hwPending.value || prior.scope !== hwPowerScope() || document.activeElement !== document.body) return;
  const target = outputPanel.value?.contains(prior.button) && !prior.button.matches(':disabled') ? prior.button :
    outputPanel.value?.querySelector<HTMLElement>('.monitor-hw-saving button, .monitor-hw-actions button:last-child');
  if (target && isControlAvailable(target) && gamepadTargetInCurrentLayer(target)) focusGamepadElement(target);
});

function clearHwSettingsConfirmation() {
  if (hwSettings.value) {
    hwSettings.value = { ...hwSettings.value, runtimePeriodMs: 0, sensorSaving: null, sensorCheckNeeded: true, monitorInputsConfirmed: false };
  }
}

function invalidateHwSettings() {
  ++hwEpoch;
  clearHwSettingsConfirmation();
}

function readHwSettingsAfterRecovery() {
  if (hwRecoveryReadPending && !hwPending.value) void readHwSettings();
}

function observeHwInfoHealth() {
  if (!props.overviewOnly || props.previewOnly || !isNativeRuntime || offHwInfoHealth) return;
  let scope = hwPowerScope();
  offHwInfoPower = onSharedPowerLifecycle(power => {
    const next = hwPowerScope(power);
    if (!active || next === scope) return;
    scope = next;
    invalidateHwSettings();
    hwFeedback.value = '';
    hwRecoveryReadPending = next !== undefined;
    readHwSettingsAfterRecovery();
  }, {observeNotificationSequence: true, observeSuspendSerial: true});
  offHwInfoHealth = on<{healthy?: unknown; powerScope?: unknown; powerPublicationRevision?: unknown}>('monitor.hwinfo.healthChanged', notice => {
    if (!active || typeof notice?.healthy !== 'boolean') return;
    const power = getSharedPowerLifecycle();
    const permit = captureSharedPowerPublicationPermit(() => power);
    if (!permit) return;
    const submittedScope = notice.powerScope;
    const revision = notice.powerPublicationRevision;
    const {powerScope, powerPublicationRevision} = permit.wire;
    if (!Array.isArray(submittedScope) || submittedScope.length !== powerScope.length ||
        !powerScope.every((part, index) => part === submittedScope[index]) ||
        typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision > powerPublicationRevision) return;
    if (power?.publicationAdmissionReused || revision < powerPublicationRevision) {
      // The notification may refer to an earlier admission. Verify the current producer.
      hwRecoveryReadPending = true;
      readHwSettingsAfterRecovery();
      return;
    }
    // A reply started before the health edge may describe a retired producer.
    invalidateHwSettings();
    hwRecoveryReadPending = notice.healthy;
    readHwSettingsAfterRecovery();
  });
}

function retireHwInfoHealth() {
  hwFocus = undefined;
  offHwInfoHealth?.();
  offHwInfoHealth = undefined;
  offHwInfoPower?.();
  offHwInfoPower = undefined;
  hwRecoveryReadPending = false;
  invalidateHwSettings();
}

async function readHwSettings(probe = false, afterChange = false) {
  if (!active || !props.overviewOnly || props.previewOnly || !isNativeRuntime || (hwPending.value && !afterChange)) return;
  const passive = !probe && !afterChange;
  // Advisory notices share one trailing read. A definite health or power edge
  // advances the epoch so a retired request cannot block the current producer.
  if (passive && hwPassiveReadEpoch === hwEpoch) return;
  const permit = captureSharedPowerPublicationPermit();
  const scope = hwPowerScope();
  if (!permit || !scope || (probe && busy.value)) return;
  const epoch = ++hwEpoch;
  if (passive) hwPassiveReadEpoch = epoch;
  const ownsRead = () => active && epoch === hwEpoch;
  if (probe) { hwPending.value = true; hwProbing.value = true; hwFeedback.value = ''; }
  try {
    // Hold an explicit action through one superseding status read. Never replay a probe or a write.
    for (let attempt = 0; attempt < (passive ? 1 : 2); ++attempt) {
      hwRecoveryReadPending = false;
      const mode = probe && attempt === 0 ? 'probe-settings' : 'status';
      const state = await invoke<HwSettings>('monitor.hwinfo.manage', {mode, ...permit.wire}, {timeoutMs:8000})
        .then(value => ({ value, error: undefined }), error => ({ value: undefined, error }));
      if (!ownsRead()) return;
      const confirmed = !hwRecoveryReadPending && permit.current() && await confirmSharedPowerPublication(permit).catch(() => false);
      if (!ownsRead()) return;
      if (hwRecoveryReadPending && permit.current()) continue;
      if (!confirmed || !permit.current()) {
        clearHwSettingsConfirmation();
        return;
      }
      if (!state.value) throw state.error;
      const settings = state.value;
      const preset = pollingOptions.find(option => option.value === settings.preset);
      hwSettings.value = preset && preset.ms !== settings.globalMs ? { ...settings, preset:'custom' } : settings;
      if (hwFeedback.value === hwReadError) hwFeedback.value = '';
      return hwSettings.value;
    }
  } catch {
    if (ownsRead() && !hwRecoveryReadPending && permit.current()) { hwSettings.value = undefined; if (!hwFeedback.value) hwFeedback.value = hwReadError; }
  } finally {
    if (hwPassiveReadEpoch === epoch) hwPassiveReadEpoch = undefined;
    if (ownsRead() && !permit.current() && hwPowerScope()) hwRecoveryReadPending = true;
    if (probe) {
      hwPending.value = false;
      hwProbing.value = false;
    }
    readHwSettingsAfterRecovery();
  }
}
async function changeHwSettings(change: {pollPreset:PollPreset}|{sensorSaving:boolean}, accepted:()=>void) {
  if (!active || busy.value || hwPending.value || !hwSettings.value || !isNativeRuntime || props.previewOnly) return;
  const owner = captureSharedPowerPublicationPermit();
  if (!owner?.current()) return;
  const pageEpoch = feedbackEpoch;
  ++hwEpoch;
  hwPending.value = true; hwFeedback.value = '';
  let confirmed = false;
  let failure: string | undefined;
  try {
    // An elevated apply can spend 62 s in the child, followed by the parent's publication check.
    const result = await invoke<{ok:boolean; configurationConfirmed:boolean; confirmedSensorSaving?:boolean|null; detail:string}>('monitor.hwinfo.manage', {mode:'pollPreset' in change?'apply-preset':'apply-saving', ...change, ...owner.wire}, {timeoutMs:110000});
    if (!result.ok || !result.configurationConfirmed) throw Error(result.detail);
    // Older native builds omit this field; an explicit null is not confirmation.
    if ('sensorSaving' in change && 'confirmedSensorSaving' in result && result.confirmedSensorSaving !== change.sensorSaving)
      throw Error('节能状态未确认。');
    confirmed = true;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    if (active && !owner.current() && hwPowerScope()) hwRecoveryReadPending = true;
    const state = active && pageEpoch === feedbackEpoch && owner.current() ? await readHwSettings(false,true) : undefined;
    hwPending.value = false;
    readHwSettingsAfterRecovery();
    if (pageEpoch !== feedbackEpoch) return;
    if (failure !== undefined && (state || hwFeedback.value === hwReadError) && owner.current() && active) {
      hwFeedback.value = `HWiNFO 设置未确认：${failure}`;
    }
    if (confirmed && owner.current() && active) {
      const matches = state?.monitorInputsConfirmed===true && ('sensorSaving' in change ? confirmedHwSaving(state) === change.sensorSaving
        : state.preset === change.pollPreset && state.runtimePeriodMs>0 && state.runtimePeriodMs===state.globalMs);
      if (matches) accepted();
      else if (!hwFeedback.value) hwFeedback.value = 'HWiNFO 设置未确认：重新读取的状态与请求不一致。';
    }
  }
}
function chooseHwPreset(value: string|number, accepted:()=>void) {
  const preset = pollingOptions.find(option => option.value === value)?.value;
  if (preset && (retryHwPreset.value || preset !== hwSettings.value?.preset)) void changeHwSettings({pollPreset:preset}, accepted);
}
function chooseHwSaving(value: boolean, accepted:()=>void) {
  if (hwSavingAvailable.value && value !== hwSaving.value) void changeHwSettings({sensorSaving:value}, accepted);
}
const applied = ref<AppliedMonitorOutput>('unknown'), ymccAvailable = ref(false);
const editorElement=ref<HTMLElement|null>(null),editorHeight=ref(0);
let editorResize:ResizeObserver|null=null,editorFitFrame:number|null=null;
function fitEditorViewport(){
 if(!active)return;
 const root=editorElement.value,content=root?.closest<HTMLElement>('[data-monitor-editor-viewport],.app-content');if(!root||!content||!root.offsetWidth)return;
 const box=root.getBoundingClientRect(),viewport=content.getBoundingClientRect(),scale=box.width/root.offsetWidth;
 if(scale<=0||box.height===0)return;
 const padding=Number.parseFloat(getComputedStyle(content).paddingBottom)||0;
 editorHeight.value=Math.max(280,Math.floor((Math.min(innerHeight,viewport.bottom)-box.top)/scale-padding));
}
function scheduleEditorFit(){
 if(!active||editorFitFrame!==null)return;
 // Writing the observed parent's descendant height inside its delivery can
 // immediately retrigger layout. Coalesce changes into one next-frame fit.
 editorFitFrame=window.requestAnimationFrame(()=>{editorFitFrame=null;if(active)fitEditorViewport();});
}
function stopEditorViewport(){
 editorResize?.disconnect();editorResize=null;
 window.removeEventListener('resize',scheduleEditorFit);
 if(editorFitFrame!==null){window.cancelAnimationFrame(editorFitFrame);editorFitFrame=null;}
}
function observeEditorViewport(){
 stopEditorViewport();if(!active)return;
 const content=editorElement.value?.closest<HTMLElement>('[data-monitor-editor-viewport],.app-content');
 if(content){editorResize=new ResizeObserver(scheduleEditorFit);editorResize.observe(content);}
 window.addEventListener('resize',scheduleEditorFit);void nextTick(scheduleEditorFit);
}
const sample = makeHudFixture();
const cpuName = ref('');
const previewOriginal=ref(false);
function choosePreviewSize(value:boolean,event:MouseEvent){
  return feedbackOnChange(event,'InnerTabs',value,()=>previewOriginal.value,()=>{previewOriginal.value=value;});
}
const liveTdpState = shallowRef<TdpRuntimeSnapshot | null>(null);
const liveSnapshot = shallowRef<MonitorSnapshotView | null>(null);
const emptyPreviewReadings = hudFromUniformSnapshot(null, Date.now(), null, false);
const previewReadings = shallowRef<HudData>(emptyPreviewReadings);
const previewGameLogo = ref('');
const previewData = computed(() => ({ ...(props.previewOnly ? sample : previewReadings.value), gameLogo: previewGameLogo.value }));
let offGameLogo: (() => void) | null = null;
let logoBinding = 0;
function previewPowerKey(state = getSharedPowerLifecycle()) {
  if (!isNativeRuntime) return 'browser';
  return state?.known === true && isUiPowerReady(state) ? sharedPowerOperationKey(state) : undefined;
}
function syncGameLogo() {
  if (previewAge && monitorStyle(prefs.ymcc.layout)==='desktop' && prefs.ymcc.underlay === 'game-logo') {
    const owner = previewAge, key = previewPowerKey();
    if (key && !offGameLogo) {
      const binding = ++logoBinding;
      offGameLogo = subscribeMonitorGameLogo(image => {
        if (logoBinding === binding && previewAge === owner && previewPowerKey() === key && monitorStyle(prefs.ymcc.layout)==='desktop' && prefs.ymcc.underlay === 'game-logo') previewGameLogo.value = image;
      });
    }
  } else if (offGameLogo) stopGameLogo();
}
function stopGameLogo() {
  ++logoBinding;
  offGameLogo?.(); offGameLogo = null; previewGameLogo.value = '';
}
watch(() => [prefs.enabled, prefs.output, prefs.ymcc.underlay, prefs.ymcc.layout] as const, (next, previous) => {
  if(props.overviewOnly)return;
  if ((next[0] !== previous[0] || next[1] !== previous[1]) && active) startSnapshotView();
  else syncGameLogo();
});
let offTdpState: (() => void) | null = null, offSnapshot: (() => void) | null = null;
let offCpuName: (() => void) | null = null;
let previewAge: ReturnType<typeof createHudAgeLease> | null = null;
let projectSnapshot: (() => void) | null = null;
let offPreviewPower: (() => void) | undefined;
const outputMode=computed(()=>monitorStyle(prefs.ymcc.layout));
const backdropKey=computed(()=>outputMode.value==='steamOs'?'steamBackdrop':'retroBackdrop');
const fixedLayout = computed(()=>outputMode.value!=='desktop');
watch(() => hudLayoutFields(prefs.ymcc).clock, () => { projectSnapshot?.(); });
function stopSnapshotView() {
  projectSnapshot = null;
  offCpuName?.(); offCpuName = null;
  previewAge?.dispose(); previewAge = null;
  stopGameLogo();
  offTdpState?.(); offTdpState = null; liveTdpState.value = null;
  offSnapshot?.(); offSnapshot = null; liveSnapshot.value = null;
  previewReadings.value = emptyPreviewReadings;
}
function startSnapshotView() {
  stopSnapshotView();
  const key = previewPowerKey();
  if (!key || !active || props.previewOnly || (!prefs.enabled && !props.overviewOnly) || prefs.output !== 'ymcc') return;
  // Use the same per-family measurement leases as the output renderer. A 5s
  // FPS/Low/curve observation must not inherit a renewed packet's ts + 6s.
  const age = previewAge = createHudAgeLease({now: () => Date.now(), emit: value => {
    if (previewAge === age && previewPowerKey() === key) previewReadings.value = value;
  },
    setTimer: (fn, ms) => window.setTimeout(fn, ms), clearTimer: id => window.clearTimeout(id as number)});
  const current = () => previewAge === age && previewPowerKey() === key;
  const project = projectSnapshot = () => { if (current()) age.accept(hudFromUniformSnapshot(liveSnapshot.value, Date.now(), liveTdpState.value, hudLayoutFields(prefs.ymcc).clock === true,cpuName.value,outputMode.value==='retro')); };
  offTdpState = subscribeMonitorTdpState(value => { if (current()) { liveTdpState.value = value; project(); } });
  offSnapshot = subscribeMonitorSnapshot(snapshot => { if (current()) { liveSnapshot.value = snapshot; project(); } });
  try { if (!cpuName.value) offCpuName = subscribeMonitorCpuName(name => { if (current()) { cpuName.value = name; project(); } }); }
  catch { /* optional display label */ }
  syncGameLogo();
}
function observeSnapshotView() {
  let key = previewPowerKey();
  if (isNativeRuntime && !props.previewOnly) offPreviewPower = onSharedPowerLifecycle(state => {
    const next = previewPowerKey(state);
    if (key === next) return;
    key = next;
    startSnapshotView();
  }, {observeNotificationSequence: true, observeSuspendSerial: true});
  startSnapshotView();
}
function retireSnapshotView() {
  offPreviewPower?.(); offPreviewPower = undefined;
  stopSnapshotView();
}
const selectedOutput = computed(() => monitorOutputChoice(prefs));
const workbenchPanels = computed(() => prefs.output === 'ymcc' ? isHorizontalHudLayout(prefs.ymcc.layout) ? ['preview', 'appearance'] : ['appearance', 'preview'] : ['rtss']);
const selectedMetrics = computed(() => HUD_METRICS.filter(metric => prefs.ymcc.fields[metric.id]));
type MonitorMetric = typeof HUD_METRICS[number];
const metricRegionNames = ['帧率', 'TDP', 'CPU', 'GPU', '内存', '读写', '电池'] as const;
function metricRegion({id, group}: MonitorMetric): typeof metricRegionNames[number] {
  if (id === 'tdpLimit' || id === 'cpuPower') return 'TDP';
  return group === '附加' ? '电池' : group;
}
const metricRegions = metricRegionNames.map(name => ({
  name, metrics: HUD_METRICS.filter(metric => metricRegion(metric) === name),
}));
function metricName({id, group, label}: MonitorMetric) {
  if (id === 'cpuCores') return 'CPU 核心负载图块';
  if (id === 'tdpLimit' || id === 'fanSpeed' || id === 'fanSpeedBar') return label;
  return ['CPU', 'GPU', '电池'].includes(group) ? `${group} ${label}` : label;
}
function metricTitle(metric: MonitorMetric) {
  if (metric.id === 'tdpLimit') return '当前 AC/DC 下 YMCC 后端确认下发的 TDP 上限（包括浮动临时值）；非保存最大值、非 HWiNFO 功耗，也不是持续硬件回读。切换/失败/未确认显示 —';
  if (metric.id === 'fanSpeed' || metric.id === 'fanSpeedBar') return 'YMCC 当前已开启控制下的期望转速百分比，非 RPM；设备不支持或回执未知时无读数。图形和数字共用统一来源。';
  return metric.label;
}
const scaledMetricId = ref<HudMetricId>();
const scaleOptions = computed(() => selectedMetrics.value.filter(hasNumericText).map(metric => ({value: metric.id, label: metricName(metric)})));
const scaledMetric = computed(() => scaleOptions.value.find(option => option.value === scaledMetricId.value)??scaleOptions.value[0]);
function selectScaledMetric(value: string | number, accepted: () => void) {
  const option = scaleOptions.value.find(option => option.value === value);
  if (!active || templateControlsDisabled.value || !option || scaledMetric.value === option) return;
  scaledMetricId.value = option.value;
  accepted();
}

let active = true, readEpoch = 0, masterRevision = 0;
let feedbackEpoch = 0;
let refreshPending = false;
let stopRefreshPower: (() => void) | undefined;
const refreshUsesPower = () => isNativeRuntime && !props.previewOnly;

function observeRefreshPower() {
  if (hwPending.value) hwRecoveryReadPending = true;
  else void readHwSettings();
  if (refreshUsesPower()) {
    let operation: string | undefined;
    stopRefreshPower = onSharedPowerLifecycle(() => {
      const next = captureSharedPowerPublicationPermit()?.operationKey;
      if (next === operation) return;
      operation = next;
      ++readEpoch;
      applied.value = 'unknown';
      refreshPending = next !== undefined;
      void refresh();
    }, { observeNotificationSequence: true, observeSuspendSerial: true });
  } else {
    refreshPending = true;
    void refresh();
  }
}

function retireRefresh() {
  ++readEpoch;
  refreshPending = false;
  stopRefreshPower?.();
  stopRefreshPower = undefined;
}

async function refresh() {
  if (!active || !refreshPending || busy.value) return;
  const permit = refreshUsesPower() ? captureSharedPowerPublicationPermit() : null;
  if (refreshUsesPower() && !permit) return;
  refreshPending = false;
  const epoch = ++readEpoch, masterAtRead = masterRevision;
  let savedOsdBlock = true;
  const observeOsd = (blocked:boolean) => { savedOsdBlock=blocked; };
  const sameRead = () => active && epoch === readEpoch;
  const current = () => sameRead() && (permit?.current() ?? true);
  let saved: MonitorOutputPreferences | undefined;
  let runtime: Awaited<ReturnType<typeof readMonitorOutputRuntime>> | undefined;
  let failure: string | undefined;
  try {
    await liveEdits.flush();
    if (!current()) return;
    try {
      saved = permit ? selectableMonitorOutput(await readPersistedMonitorOutput({
        ...permit.wire,
        check: () => { if (!current()) throw Error('监控配置读取已取消'); },
      }, observeOsd)) : await readMonitorOutputPreferences(undefined, observeOsd);
      if (!current()) return;
      runtime = await readMonitorOutputRuntime(saved, permit);
    } catch (error) {
      failure = String(error);
    }
    if (!current()) return;
    // The Native suspend notification can arrive after either query reply.
    if (permit && !await confirmSharedPowerPublication(permit)) throw Error('电源状态未确认');
    if (!current()) return;
    // Keep the confirmed user selection even if the live-output query failed.
    if (saved) {
      const selected = selectableMonitorOutput(saved);
      if (masterAtRead !== masterRevision) selected.enabled = prefs.enabled;
      else osdBlockPreference.value = savedOsdBlock;
      adoptSaved(selected);
    }
    if (!runtime) throw Error(failure ?? '监控运行状态未确认');
    applied.value = runtime.applied; ymccAvailable.value = runtime.ymccAvailable;
    const mismatch = prefs.enabled && prefs.output === 'rtss' &&
      (runtime.applied !== 'rtss' || runtime.rtssTemplate !== prefs.rtssTemplate || runtime.rtssScale !== prefs.rtssScale);
    failed.value = !props.previewOnly && mismatch;
    status.value = props.previewOnly ? '浏览器示例预览 · 不接硬件、不修改输出' : mismatch ?
      (runtime.applied === 'unknown' ? 'RTSS 当前输出未确认；已保留设置，请重新应用监控。' :
       'RTSS 运行状态与已保存的模板或大小不一致；已保留设置，请重新应用监控。') :
      '自定义监控按所选条件显示；数据由 YMCC 统一数据层提供。';
  } catch (error) {
    if (current()) { applied.value = 'unknown'; status.value = '读取失败：' + String(error); failed.value = true; }
  } finally {
    if (sameRead()) {
      if (current()) {
        loading.value = false;
        if (props.overviewOnly) emit('ready');
      } else {
        // A publication revision can change within the same operation scope.
        refreshPending = true;
        void refresh();
      }
    }
  }
}
watch(busy, value => { if (!value) void refresh(); });
function adoptSaved(saved: MonitorOutputPreferences) {
  if (!active) return;
  if ((prefs.ymccTemplateRevision ?? 0) > (saved.ymccTemplateRevision ?? 0)) return;
  if (monitorEditorContext(prefs) === monitorEditorContext(saved) &&
      (prefs.ymcc.dragRevision ?? 0) > (saved.ymcc.dragRevision ?? 0)) {
    const {dragX, dragY, dragLocked, dragRevision} = prefs.ymcc;
    Object.assign(prefs, normalizeMonitorOutput({...saved, ymcc: {...saved.ymcc, dragX, dragY, dragLocked, dragRevision}}));
  } else Object.assign(prefs, saved);
}
function captureEditorOwner() {
  if (!isNativeRuntime) return { key: 'browser', current: () => true };
  try {
    const permit = captureSharedPowerPublicationPermit();
    if (!permit) return null;
    const rtssPower = captureRtssOverlayPower(undefined, permit);
    return { key: `${permit.operationKey}:${permit.wire.powerPublicationRevision}`, current: permit.current, permit, rtssPower,
      receipt: { ...permit.wire, check: rtssPower.check } };
  } catch { return null; }
}
type EditorOwner = NonNullable<ReturnType<typeof captureEditorOwner>>;
function monitorSliderScope() {
  return active ? presetPower() : undefined;
}
async function applyMonitorOutput(snapshot: MonitorOutputPreferences, owner?: EditorOwner) {
  const result = owner?.permit ? await monitorOutputCoordinator.applyScoped(snapshot, owner.permit, owner.current)
    : await monitorOutputCoordinator.apply(snapshot);
  if (owner?.current() === false) return;
  if (active && (result.ok || result.phase !== 'preflight')) applied.value = result.applied;
  // Do not surface a secondary RTSS OSD warning when the requested desktop HUD is already off.
  if (!result.ok && (snapshot.enabled || result.confirmedOff !== 'ymcc')) throw Error(result.reason);
  if (active) { failed.value = false; status.value = ''; }
}
// A queued change may have cleared failed before the previous save rejected.
// Keep only the failed controls' identities, never their snapshots or callbacks.
let rejectedSave: { owner?: string; controls: Map<string, { context: string; message: string }>; message: string } | undefined;
const liveEdits = createMonitorLiveEdits<MonitorOutputPreferences, MonitorEditorChange, EditorOwner>({
  snapshot: () => normalizeMonitorOutput(prefs),
  async save(_, changes, owner) {
    const previous = rejectedSave;
    try {
      const result = await saveMonitorEditorChanges(changes, owner?.receipt);
      if (active && previous && previous.owner === owner?.key && owner?.current() !== false &&
          previous === rejectedSave && failed.value && status.value === previous.message) {
        for (const [key, change] of changes) {
          if (previous.controls.get(key)?.context === change.context) previous.controls.delete(key);
        }
        if (!previous.controls.size) {
          rejectedSave = undefined;
          failed.value = false;
          status.value = '';
        } else {
          for (const control of previous.controls.values()) previous.message = control.message;
          status.value = previous.message;
        }
      }
      return result;
    } catch (error) {
      if (active && owner?.current() !== false) {
        const message = String(error instanceof Error ? error.message : error);
        const controls = previous && previous === rejectedSave && previous.owner === owner?.key &&
          failed.value && status.value === previous.message ? previous.controls :
          new Map<string, { context: string; message: string }>();
        for (const [key, change] of changes) {
          controls.delete(key);
          controls.set(key, { context: change.context, message });
        }
        rejectedSave = { owner: owner?.key, controls, message };
      }
      throw error;
    }
  },
  settled: adoptSaved,
  apply: applyMonitorOutput,
  async steam() { /* Native Steam appearance has no user entry. */ },
  async rtss(snapshot, owner) { if (snapshot.output === 'rtss') await setRtssZoom(Math.round(snapshot.rtssScale / 20), owner?.rtssPower); },
  busy: value => { editBusy.value = value; },
  failure: error => { if (active) { status.value = String(error instanceof Error ? error.message : error); failed.value = true; } },
  timer: (callback, delay) => window.setTimeout(callback, delay), clearTimer: handle => window.clearTimeout(handle as number),
});
function liveChange(key: string, change: Omit<MonitorEditorChange, 'context'>,
  flags: {output?: boolean; rtss?: boolean; immediate?: boolean; confirmation?: MonitorEditConfirmation<MonitorOutputPreferences>; preview?: boolean} = {}) {
  const owner = captureEditorOwner();
  if (!owner) return;
  const context = monitorEditorContext(prefs);
  const { preview = true, ...intent } = flags;
  if (preview) change.update(prefs);
  ++readEpoch;
  // A new preview is not a successful retry. Keep the current save error
  // through debounce and in-flight edits, including unrelated controls.
  if (!rejectedSave || rejectedSave.owner !== owner.key || status.value !== rejectedSave.message ||
      !Array.from(rejectedSave.controls.values()).some(control => control.context === context)) {
    rejectedSave = undefined;
    failed.value = false;
  }
  liveEdits.request({ preferences: true, ...intent, owner, change: { key, value: { context, ...change } } });
}
function saveSelection(key: string, context: string, change: Omit<MonitorEditorChange, 'context'>, owner: EditorOwner) {
  ++readEpoch;
  return saveMonitorEditorChanges(new Map([[key, {context, ...change}]]), owner.receipt);
}
let outputChoiceWork: Promise<void> | undefined;
function commitOutputChoice(event: MouseEvent, matches: (value: MonitorOutputPreferences) => boolean,
  update: (value: MonitorOutputPreferences) => void) {
  if (!active || loading.value || busy.value || (matches(prefs) && !failed.value)) return;
  const confirm = captureKeyFeedbackControlChange(event);
  if (!confirm) return;
  const work = applyOutputChoice(() => confirm('DefaultOk'), matches, update).finally(() => {
    if (outputChoiceWork === work) outputChoiceWork = undefined;
  });
  outputChoiceWork = work;
  return work;
}
async function applyOutputChoice(accepted: () => void, matches: (value: MonitorOutputPreferences) => boolean,
  update: (value: MonitorOutputPreferences) => void, key = 'outputChoice') {
  const owner = captureEditorOwner();
  if (!owner) return;
  const epoch = feedbackEpoch;
  const current = () => active && epoch === feedbackEpoch && owner.current();
  const context = monitorEditorContext(prefs);
  const enabled = prefs.enabled, timing = prefs.ymccVisibility;
  outputChoiceBusy.value = true;
  failed.value = false;
  try {
    await liveEdits.flush();
    if (!current()) return;
    if (failed.value) return;
    const { saved } = await saveSelection(key, context, { matches, update,
      admit: key === 'visibility' ? current => {
        if (current.enabled !== enabled || current.ymccVisibility !== timing) throw new MonitorVisibilityChanged();
        return true;
      } : undefined,
    }, owner);
    if (!current()) return;
    if (!matches(saved)) throw Error('监控设置保存回读不一致');
    if (saved.enabled !== enabled) osdBlockPreference.value = true;
    // A failed apply must keep the acknowledged preference available for retry.
    adoptSaved(saved);
    await applyMonitorOutput(saved, owner);
  } catch (error) {
    if (current()) {
      if (error instanceof MonitorVisibilityChanged) refreshPending = true;
      status.value = String(error instanceof Error ? error.message : error);
      failed.value = true;
    }
    return;
  } finally { outputChoiceBusy.value = false; }
  await nextTick();
  if (current() && matches(prefs)) accepted();
}
function choose(value: string | number, event: MouseEvent) {
  if (value !== 'rtss' && value !== 'desktop') return;
  return commitOutputChoice(event, p => value === 'rtss' ? p.output === 'rtss' : p.output === 'ymcc' && p.ymccCarrier === 'desktop', p => {
    p.output = value === 'rtss' ? 'rtss' : 'ymcc';
    if (value === 'desktop') p.ymccCarrier = 'desktop';
  });
}
function chooseRtssTemplate(value: string | number, event: MouseEvent) {
  if (prefs.output !== 'rtss' || (value !== 'W' && value !== 'L' && value !== 'J')) return;
  return commitOutputChoice(event, p => p.output === 'rtss' && p.rtssTemplate === value, p => { p.rtssTemplate = value; });
}
let hudChoiceWork: Promise<boolean> | undefined;
function commitHudChoice(choice: MonitorHudChoice, accepted?: () => void, admit?: () => boolean, owner = captureEditorOwner()) {
  if (!active || loading.value || busy.value || templateSwitching.value || prefs.output !== 'ymcc') return;
  if (!owner?.current()) return;
  const context = monitorHudChoiceContext(prefs);
  const epoch = feedbackEpoch;
  const current = () => active && epoch === feedbackEpoch && owner.current() && (!admit || admit());
  outputChoiceBusy.value = true;
  failed.value = false;
  ++readEpoch;
  const work = (async () => {
    try {
      // Drain preceding slider edits before the scoped write, but never copy an
      // unacknowledged dropdown value into their editable snapshot.
      await liveEdits.flush();
      if (!current() || failed.value || monitorHudChoiceContext(prefs) !== context) return false;
      const saved = await saveMonitorHudChoice(context, choice, current, owner.receipt);
      if (!matchesMonitorHudChoice(saved, context, choice)) throw Error('监控设置保存回读不一致');
      if (!current() || monitorHudChoiceContext(prefs) !== context) return false;
      // Keep a newer drag already delivered while the write was in flight.
      if ((prefs.ymcc.dragRevision ?? 0) > (saved.ymcc.dragRevision ?? 0)) {
        const {dragX, dragY, dragLocked, dragRevision} = prefs.ymcc;
        Object.assign(prefs, {...saved, ymcc: {...saved.ymcc, dragX, dragY, dragLocked, dragRevision}});
      } else {
        Object.assign(prefs, saved);
      }
    } catch (error) {
      if (current()) {
        if (choice.key === 'visibility' && error instanceof MonitorVisibilityChanged) refreshPending = true;
        if (error instanceof MonitorUnderlayChanged && choice.key === 'underlayImage' && monitorHudChoiceContext(prefs) === context &&
            prefs.ymcc.underlayPreset === 'custom' && (prefs.ymcc.underlayImage ?? '') === choice.from) {
          Object.assign(prefs, normalizeMonitorOutput({...prefs, ymcc: {...prefs.ymcc, underlayImage: error.image}}));
        }
        status.value = '保存失败：' + (error instanceof Error ? error.message : String(error));
        failed.value = true;
      }
      return false;
    } finally { outputChoiceBusy.value = false; }
    accepted?.();
    return true;
  })().finally(() => { if (hudChoiceWork === work) hudChoiceWork = undefined; });
  hudChoiceWork = work;
  return work;
}
function commitOsdBlock(blocked:boolean, accepted:()=>void) {
  if(!active || props.previewOnly || prefs.enabled || templateControlsDisabled.value || blocked===osdBlocked.value)return;
  const owner=captureEditorOwner();
  if(!owner)return;
  const epoch=feedbackEpoch, revision=masterRevision;
  const current=()=>active && epoch===feedbackEpoch && revision===masterRevision && !prefs.enabled && owner.current();
  ++readEpoch;
  outputChoiceBusy.value=true;
  const work=(async()=>{
    try {
      await liveEdits.flush();
      if(!current())return;
      const saved=await saveRtssOsdBlock(blocked,current,owner.receipt);
      if(!current())return;
      osdBlockPreference.value=saved;
      await nextTick();
      if(current() && osdBlocked.value===blocked)accepted();
    } catch(error) {
      if(current()){status.value=String(error instanceof Error?error.message:error);failed.value=true;}
      if(active)refreshPending=true;
    } finally {
      outputChoiceBusy.value=false;
    }
  })().finally(()=>{if(outputChoiceWork===work)outputChoiceWork=undefined;});
  outputChoiceWork=work;
  return work;
}
function commitMaster(enabled:boolean, accepted:()=>void) {
  if (!active || templateControlsDisabled.value || (prefs.enabled===enabled && !failed.value)) return;
  const change=monitorMasterChange(enabled);
  const work=applyOutputChoice(accepted,change.matches,change.update)
    .finally(()=>{if(outputChoiceWork===work)outputChoiceWork=undefined;});
  outputChoiceWork=work;
  return work;
}
const displayModes = [{value:'off',label:'关闭'}, ...HUD_VISIBILITIES];
const displayMode = computed(() => prefs.enabled ? prefs.ymccVisibility ?? 'always' : 'off');
function chooseVisibility(value: string | number, accepted: () => void) {
  if (!active || loading.value || busy.value) return;
  const mode = HUD_VISIBILITIES.find(item => item.value === value)?.value;
  if (!mode && value !== 'off') return;
  // An enabled HUD keeps the existing timing-only write and startup snapshot repair.
  if (mode && prefs.enabled && !failed.value) return void commitHudChoice({key:'visibility',from:prefs.ymccVisibility ?? 'always',value:mode},accepted);
  if (!mode && !prefs.enabled && !failed.value) return;
  const work = applyOutputChoice(accepted,
    p => mode ? p.enabled && p.ymccVisibility===mode : !p.enabled,
    p => {
      p.enabled=!!mode;
      if (mode) p.ymccVisibility=p.ymcc.visibility=mode;
    }, 'visibility').finally(()=>{if(outputChoiceWork===work)outputChoiceWork=undefined;});
  outputChoiceWork=work;
  return work;
}
function chooseLanguage(value: string | number, accepted: () => void) {
  const option=HUD_LANGUAGES.find(item=>item.value===value);
  if(option)void commitHudChoice({key:'language',value:option.value},accepted);
}
function chooseCrosshair(value: string | number, accepted: () => void) {
  const kind = HUD_CROSSHAIRS.find(item => item.value === value)?.value;
  if (kind) void commitHudChoice({key: 'crosshair', value: kind}, accepted);
}
function chooseHudLayout(value: string | number, accepted: () => void) {
  const layout = HUD_LAYOUTS.find(item => item.value === value)?.value;
  if (layout) void commitHudChoice({key: 'layout', value: layout}, accepted);
}
const editingTemplate=computed(()=>prefs.ymccTemplate ?? 'A');
const templateControlsDisabled=computed(()=>loading.value || busy.value);
let templateWork: Promise<void> | undefined;
function chooseTemplate(value:HudTemplateId, event:MouseEvent) {
  if(!active||value!=='A'&&value!=='B'||templateControlsDisabled.value||value===editingTemplate.value)return;
  const confirm=captureKeyFeedbackControlChange(event);
  if(!confirm)return;
  const context=monitorEditorContext(prefs);
  return commitTemplate('template',context,{
    matches: p=>p.ymccTemplate===value,
    update: p=>Object.assign(p,switchMonitorHudTemplate(p,value)),
  },()=>confirm('InnerTabs'));
}
function commitTemplate(key: string, context: string, change: Omit<MonitorEditorChange, 'context'>, accepted?: () => void) {
  const owner = captureEditorOwner();
  if (!owner) return;
  const epoch=feedbackEpoch;
  const current = () => active && epoch === feedbackEpoch && owner.current();
  failed.value=false;
  templateSwitching.value=true;
  const work=(async()=>{
    try {
      await liveEdits.flush();
      if(!current() || failed.value)return;
      const {saved,changed}=await saveSelection(key,context,change,owner);
      if(current()){adoptSaved(saved);if(changed.size && change.matches(prefs))accepted?.();}
    } catch(error) {
      if(current()){status.value='保存失败：'+String(error instanceof Error?error.message:error);failed.value=true;}
    }
  })().finally(()=>{ if(templateWork===work){templateWork=undefined;templateSwitching.value=false;} });
  templateWork=work;
  return work;
}
function commitSwitch(key: string, value: boolean, read: (prefs: MonitorOutputPreferences) => boolean,
  update: MonitorEditorChange['update'], accepted: () => void, output = false, admit?: MonitorEditorChange['admit']): void {
  if (!active || loading.value || busy.value || read(prefs) === value) return;
  const epoch = feedbackEpoch;
  liveChange(key, { update, matches: p => read(p) === value, admit }, { output, immediate: true, preview: false, confirmation: {
    key, afterOutput: output,
    accepted: saved => { if (active && epoch === feedbackEpoch && read(saved) === value) accepted(); },
  } });
}
const readDragLock = (value: MonitorOutputPreferences) => value.ymcc.dragLocked === true;
function toggleDragLock(event: MouseEvent) {
  return feedbackOnSwitch(event, !readDragLock(prefs), () => readDragLock(prefs), (value, accepted) => {
    commitSwitch('dragLocked', value, readDragLock, p => {
      p.ymcc.dragLocked = value;
      p.ymcc.dragRevision = Math.max((p.ymcc.dragRevision ?? 0) + 1, Date.now());
    }, accepted);
  });
}
const throttleOn = computed(() => prefs.popupEnabled && prefs.cpuThrottleAlert);
const selectedCpuLimit = computed(() => prefs.popupEnabled && prefs.cpuTemperatureAlert ? prefs.cpuTemperatureLimit : 0);
function toggleThrottle(event: MouseEvent) {
  return feedbackOnSwitch(event, !throttleOn.value, () => throttleOn.value,
    (enabled, accepted) => commitCpuAlert('cpuThrottleAlert', enabled, accepted));
}
function commitCpuAlert(key:'cpuThrottleAlert'|'cpuTemperatureAlert', enabled:boolean, accepted:()=>void, limit?:number) {
  if (!active || templateControlsDisabled.value) return;
  const matches = (p:MonitorOutputPreferences) => p[key] === enabled && (!enabled || (p.popupEnabled && (!limit || p.cpuTemperatureLimit === limit)));
  const epoch = feedbackEpoch;
  liveChange(key, {update:p=>setCpuAlert(p,key,enabled,limit),matches}, {
    immediate:true, preview:false, confirmation:{key,afterOutput:false,
      accepted:saved=>{if(active && epoch===feedbackEpoch && matches(saved)) accepted();}},
  });
}
function chooseCpuLimit(value:string|number, accepted:()=>void) {
  const option = cpuLimits.find(item => item.value === value);
  if (option) commitCpuAlert('cpuTemperatureAlert',option.value!==0,accepted,option.value);
}
function popupEnabled(value: boolean, accepted: () => void) {
  commitSwitch('popupEnabled', value, p => p.popupEnabled, p => { p.popupEnabled = value; }, accepted);
}
function gamepadStatusEnabled(value: boolean, accepted: () => void) {
  commitSwitch('gamepadStatusEnabled', value, p => p.gamepadStatusEnabled, p => { p.gamepadStatusEnabled = value; }, accepted);
}
function chooseFont(kind: 'font' | 'fpsFont', value: string | number, accepted: () => void) {
  if (kind === 'font') {
    const font = HUD_FONTS.find(item => item.value === value);
    if (font) void commitHudChoice({key: kind, value: font.value}, accepted);
  } else {
    const font = HUD_FPS_FONTS.find(item => item.value === value);
    if (font) void commitHudChoice({key: kind, value: font.value}, accepted);
  }
}
function toggleHardwareName(key: 'showCpuName' | 'showGpuName', value: boolean, accepted: () => void) {
  commitSwitch(key, value, p => p.ymcc[key] === true, p => { p.ymcc[key] = value; }, accepted);
}
function valueScale(id: HudMetricId, value: number, immediate = false) {
  if (!active || busy.value || templateSwitching.value) return;
  const scale=value/100;
  liveChange(`scale:${id}`, { update: p => { p.ymcc.valueScales = {...p.ymcc.valueScales, [id]: scale}; },
    matches: p => (p.ymcc.valueScales?.[id] ?? 1) === scale }, {immediate});
}
function hasNumericText(metric:typeof HUD_METRICS[number]){return metric.ready && metric.id!=='cpuCores' && metric.id!=='frametimeGraph' && !metric.id.endsWith('Bar') && metric.id!=='gpuBar';}
function fpsEmphasis(value: boolean, accepted: () => void) {
  commitSwitch('fpsEmphasis', value, p => p.ymcc.fpsEmphasis !== false, p => { p.ymcc.fpsEmphasis = value; }, accepted);
}
const underlayInput = ref<HTMLInputElement | null>(null), underlayImporting = ref(false), underlayPicking = ref(false), underlayError = ref('');
const underlayBusy = computed(() => underlayPicking.value || underlayImporting.value);
type UnderlayPicker = { context: string; power: string; owner: EditorOwner; from: string; controller?: AbortController; modeSaved?: Promise<boolean>; accepted?: () => void };
let underlayPicker: UnderlayPicker | undefined;
function ownsUnderlayPicker(request: UnderlayPicker) { return underlayPicker === request; }
function underlayPickerCurrent(request: UnderlayPicker) {
  return active && ownsUnderlayPicker(request) && request.owner.current() && request.power === presetPower() && request.context === monitorHudChoiceContext(prefs);
}
function finishUnderlayPicker(request = underlayPicker) {
  if (!request || !ownsUnderlayPicker(request)) return;
  underlayPicker = undefined;
  underlayPicking.value = false;
  underlayImporting.value = false;
  request.controller?.abort();
}
function openUnderlayPicker(event: MouseEvent) {
  const power = presetPower();
  const owner = captureEditorOwner();
  if (!active || !power || !owner || loading.value || busy.value || underlayBusy.value) return;
  void showUnderlayPicker({context: monitorHudChoiceContext(prefs), power, owner,
    from: prefs.ymcc.underlayImage ?? '', accepted: captureKeyFeedbackAction(event)});
}
async function showUnderlayPicker(request: UnderlayPicker) {
  underlayPicker = request;
  underlayError.value = '';
  // Native A uses a programmatic click, without browser user activation.
  // Reuse YMCC's Windows dialog; offline browser previews retain the file input.
  if (!isNativeRuntime) { underlayInput.value?.click(); return; }
  underlayPicking.value = true;
  const controller = request.controller = new AbortController();
  try {
    const file = await pickNativeHudUnderlayFile(() => underlayPickerCurrent(request), controller.signal, request.owner.receipt);
    if (file) await importUnderlayFile(file, request);
  } catch (error) { if (underlayPickerCurrent(request)) underlayError.value = error instanceof Error ? error.message : '图片选择失败'; }
  finally { finishUnderlayPicker(request); }
}
function chooseUnderlay(value: string | number, accepted: () => void) {
  const preset = HUD_UNDERLAY_PRESETS.find(item => item.value === value)?.value;
  if (!preset || underlayBusy.value) return;
  const power = presetPower();
  const owner = captureEditorOwner();
  if (!power || !owner) return;
  const autoPick = preset === 'custom';
  const modeSaved = commitHudChoice({key: 'underlayPreset', value: preset}, autoPick ? undefined : accepted, () => power === presetPower(), owner);
  if (!modeSaved) return;
  underlayError.value = '';
  // Keep the browser's original user activation. The returned file still needs
  // the accepted custom mode, in the same template, before it can be imported.
  if (autoPick) {
    const picking = showUnderlayPicker({context: monitorHudChoiceContext(prefs), power, owner,
      from: prefs.ymcc.underlayImage ?? '', modeSaved});
    // The picker temporarily disables the dropdown that owns the mode cue.
    void Promise.all([modeSaved, picking]).then(([saved]) => { if (saved && active && owner.current()) accepted(); });
  }
}
async function importUnderlay(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = '';
  const request = underlayPicker;
  if (isNativeRuntime || !request) return;
  try { if (file) await importUnderlayFile(file, request); }
  finally { finishUnderlayPicker(request); }
}
async function importUnderlayFile(file: File, request: UnderlayPicker) {
  if (underlayImporting.value || !underlayPickerCurrent(request)) return;
  underlayImporting.value = true; underlayError.value = '';
  const current = () => underlayPickerCurrent(request) && prefs.ymcc.underlayPreset === 'custom';
  try {
    if (request.modeSaved && !await request.modeSaved) return;
    if (!current()) return;
    const image = await prepareHudUnderlayFile(file, current);
    if (image === null || image === request.from || !current()) return;
    await hudChoiceWork;
    if (current()) await commitHudChoice({key: 'underlayImage', from: request.from, value: image}, request.accepted, current, request.owner);
  }
  catch (error) { if (current()) underlayError.value = error instanceof Error ? error.message : '图片导入失败'; }
  finally { if (ownsUnderlayPicker(request)) underlayImporting.value = false; }
}
const readHideUnavailable = (value: MonitorOutputPreferences) => value.ymcc.hideUnavailable === true;
function toggleHideUnavailable(event: MouseEvent) {
  return feedbackOnSwitch(event, !readHideUnavailable(prefs), () => readHideUnavailable(prefs), (value, accepted) => {
    commitSwitch('hideUnavailable', value, readHideUnavailable, p => { p.ymcc.hideUnavailable = value; }, accepted);
  });
}
let fieldsPresentation = 0;
function presetPower(state = getSharedPowerLifecycle()) {
  if (!state && !isNativeRuntime) return 'browser';
  return isUiPowerReady(state) ? sharedPowerOperationKey(state) : undefined;
}
function retireFieldsPresentation() { ++fieldsPresentation; }
function chooseDataPreset(value: HudDataPresetId, event: MouseEvent) {
  const from = prefs.ymcc.dataPreset;
  const power = presetPower();
  if (!active || templateControlsDisabled.value || value === from || !power) return;
  const confirm = captureKeyFeedbackControlChange(event);
  if (!confirm) return;
  const presentation = fieldsPresentation;
  const admit = () => presentation === fieldsPresentation && power === presetPower();
  return commitHudChoice({key: 'dataPreset', from, value}, () => {
    void nextTick(() => { if (admit() && prefs.ymcc.dataPreset === value) confirm('InnerTabs'); });
  }, admit);
}
let offUnderlayPower: (() => void) | undefined;
function observeEditorPresentation() {
  if (offUnderlayPower) return;
  offUnderlayPower = onSharedPowerLifecycle(state => {
    if (underlayPicker && underlayPicker.power !== presetPower(state)) finishUnderlayPicker();
  }, {observeNotificationSequence: true, observeSuspendSerial: true});
  window.addEventListener('ipc:window.hidden', retireFieldsPresentation);
  window.addEventListener('ipc:window.minimized', retireFieldsPresentation);
}
function stopEditorPresentation() {
  retireFieldsPresentation();
  finishUnderlayPicker();
  offUnderlayPower?.(); offUnderlayPower = undefined;
  window.removeEventListener('ipc:window.hidden', retireFieldsPresentation);
  window.removeEventListener('ipc:window.minimized', retireFieldsPresentation);
}
onMounted(observeEditorPresentation); onActivated(observeEditorPresentation);
onDeactivated(stopEditorPresentation); onUnmounted(stopEditorPresentation);
const resetPresetTitle = computed(() => '恢复'+editingTemplate.value+'模板默认配置：'+(editingTemplate.value==='A'?'简约、单行横版监控':'精简、轻量胶囊')+'、整体大小'+Math.round(HUD_DEFAULT_TEMPLATE_SCALES[editingTemplate.value]*100)+'%');
function resetTemplate(event:MouseEvent) {
  if(!active||templateControlsDisabled.value)return;
  const confirm=captureKeyFeedbackControlChange(event);
  if(!confirm)return;
  const selected=editingTemplate.value, context=monitorEditorContext(prefs);
  let revision: number | undefined;
  return commitTemplate('resetTemplate',context,{
    matches: p=>revision!==undefined && p.ymccTemplate===selected && p.ymccTemplateResets?.[selected]===revision,
    update: p=>{Object.assign(p,resetMonitorHudTemplate(p));revision=p.ymccTemplateResets?.[selected];},
  },()=>confirm('DefaultOk'));
}
function field(id: HudMetricId, value: boolean, accepted: () => void) {
  const preset = prefs.ymcc.dataPreset;
  commitSwitch(`field:${id}`, value, p => p.ymcc.fields[id], p => {
    p.ymcc.fields[id] = value;
    p.ymcc.dataPresetFields[preset] = { ...p.ymcc.fields };
  }, accepted, false, p => p.ymcc.dataPreset === preset);
}
function toggleMetric(id: HudMetricId, event: MouseEvent) {
  if (!active || templateControlsDisabled.value) return;
  return feedbackOnSwitch(event, !prefs.ymcc.fields[id], () => prefs.ymcc.fields[id], (value, accepted) => field(id, value, accepted));
}
function appearance(key: keyof Pick<HudAppearance, 'retroBackdrop'|'steamBackdrop'|'textScale'|'underlayOpacity'|'scale'|'saturation'|'opacity'|'radius'|'gap'>, value: number, immediate = false) {
  if (!active || busy.value || templateSwitching.value) return;
  liveChange(key, { update: p => { p.ymcc[key] = value; }, matches: p => p.ymcc[key] === value }, {immediate});
}
function gamepadScaleCommit(value: number, immediate = true) {
  if (!active || outputChoiceBusy.value || templateSwitching.value || !prefs.gamepadStatusEnabled) return;
  liveChange('gamepadStatusScale', {
    update: p => { p.gamepadStatusScale = value; },
    matches: p => p.gamepadStatusScale === value,
    admit: p => p.gamepadStatusEnabled,
  }, {immediate});
}
function chooseGamepadAppearance(value: string | number, accepted: () => void) {
  if (!active || loading.value || busy.value || templateSwitching.value || !prefs.gamepadStatusEnabled) return;
  const mode = GAMEPAD_MAPPING_APPEARANCES.find(item => item.value === value)?.value;
  if (!mode || mode === prefs.gamepadStatusAppearance) return;
  const epoch = feedbackEpoch;
  const key = 'gamepadStatusAppearance';
  const matches = (p: MonitorOutputPreferences) => p.gamepadStatusEnabled && p.gamepadStatusAppearance === mode;
  liveChange(key, { update: p => { p.gamepadStatusAppearance = mode; }, matches, admit: p => p.gamepadStatusEnabled }, {
    immediate: true, confirmation: { key, accepted: saved => { if (active && epoch === feedbackEpoch && matches(saved)) accepted(); } },
  });
}
function rtssCommit(value: number, immediate = true) {
  if (!active || outputChoiceBusy.value || templateSwitching.value) return;
  liveChange('rtssScale', { update: p => { p.rtssScale = value; }, matches: p => p.rtssScale === value }, {rtss: true, immediate});
}
// Shortcut changes publish a preference, while the original Decky Y switch
// applies its committed receipt directly. Neither signal is another gesture.
function observeMaster(value:MonitorOutputPreferences) {
 if(!active||!props.overviewOnly||props.previewOnly)return;
 ++masterRevision;
 if(prefs.enabled!==value.enabled)osdBlockPreference.value=true;
 prefs.enabled=value.enabled;
}
const offMasterApply=props.overviewOnly&&!props.previewOnly?onMonitorOutputApplying((_,intent)=>{
 if(intent&&!intent.recovery)observeMaster(intent.preferences);
}):undefined;
const offPlacementPreferences=onMonitorOutputPreferencesChanged(value=>{
 observeMaster(value);
 // Language is shared across A/B and can be changed by the mirrored menu
 // without advancing either a layout or a drag revision.
 if(active && !props.previewOnly && value.ymccLanguage){
   prefs.ymccLanguage=value.ymccLanguage;
   prefs.ymcc.language=value.ymccLanguage;
 }
 if((value.ymccTemplateRevision??0)>(prefs.ymccTemplateRevision??0))Object.assign(prefs,normalizeMonitorOutput(value));
 if((value.ymcc.dragRevision??0)>(prefs.ymcc.dragRevision??0)){
   const {dragX,dragY,dragLocked,dragRevision}=value.ymcc;Object.assign(prefs.ymcc,{dragX,dragY,dragLocked,dragRevision});
 }
});
function editorNavigation(event: Event) {
 const command=event as CustomEvent<{action:string}>;
 if(command.defaultPrevented||!active||props.overviewOnly||prefs.output!=='ymcc')return;
 const root=editorElement.value,focused=document.activeElement as HTMLElement|null;
 if(!root||!focused||!root.contains(focused)||focused.getAttribute('aria-expanded')==='true')return;
 const direction=command.detail?.action;
 const grid=focused.closest('.monitor-data-levels, .monitor-metric-grid');
 if(grid&&(direction==='nav-left'||direction==='nav-right')&&isControlAvailable(focused)&&gamepadTargetInCurrentLayer(focused)){
  // An aligned preview control is not part of the data row.
  command.preventDefault();
  const next=nearestSpatialTarget([...grid.querySelectorAll<HTMLButtonElement>('button')],focused,{dx:direction==='nav-left'?-1:1,dy:0});
  if(next)focusGamepadElement(next);
 }else if(direction==='nav-down'&&focused.matches('[data-monitor-template]')){
  const picture=root.querySelector<HTMLButtonElement>('.monitor-image-underlay--top .dd-trigger');
  // Follow the currently visible editor. Do not switch sections or leave a
  // delayed focus task behind while the shared engine explores neighbours.
  if(picture&&!picture.disabled&&picture.getClientRects().length){command.preventDefault();focusGamepadElement(picture);}
 }else if(direction==='nav-up'&&focused.matches('.monitor-image-underlay--top .dd-trigger')){
  const template=root.querySelector<HTMLButtonElement>('[data-monitor-template][aria-pressed="true"]');
  if(template&&!template.disabled){command.preventDefault();focusGamepadElement(template);}
 }
}
let offHudAvailability: (() => void) | null = null;
function activateEditor(event: MouseEvent, action: 'edit' | 'close') {
  const target = event.currentTarget;
  if (!active || !(target instanceof HTMLElement) || !isControlAvailable(target) || !gamepadTargetInCurrentLayer(target)) return;
  if (action === 'edit') emit('edit', captureKeyFeedbackPopupActivation(event));
  else emit('close', captureKeyFeedbackPopupActivation(event));
}
onMounted(() => { window.addEventListener('gp:page-command',editorNavigation); observeEditorViewport(); if (!props.previewOnly) offHudAvailability = onMonitorHudAvailability(value => { ymccAvailable.value = value; }); if(!props.overviewOnly)observeSnapshotView(); observeHwInfoHealth(); observeRefreshPower(); });
onActivated(() => { if (!active) { active = true; observeEditorViewport(); if(!props.overviewOnly)observeSnapshotView(); observeHwInfoHealth(); observeRefreshPower(); } else void nextTick(scheduleEditorFit); });
onDeactivated(() => { void liveEdits.flush(); active = false; retireHwInfoHealth(); retireRefresh(); ++feedbackEpoch; stopEditorViewport(); retireSnapshotView(); });
onUnmounted(() => { window.removeEventListener('gp:page-command',editorNavigation);stopEditorViewport();offMasterApply?.();offPlacementPreferences(); offHudAvailability?.(); offHudAvailability = null; active = false; retireHwInfoHealth(); retireRefresh(); retireSnapshotView(); void liveEdits.dispose(); });
async function flushEdits(){ retireFieldsPresentation(); await outputChoiceWork; await hudChoiceWork; await templateWork; await liveEdits.flush(); if(failed.value)throw Error(status.value); }
defineExpose({ flushEdits });
import {windowApi} from '@/bridge/api'
import {createSimulationEditorWidth} from '@/bridge/simulationEditorWidth'
import {pinGameLayout,releaseGameLayout,gameBaseWidth} from '@/bridge/gameMenuLayout'
import {openGamepadDropdown,topGamepadModal} from '@/gamepad/controlScope'
import {createPopupKeyFeedback,captureKeyFeedbackGamepadPower,captureKeyFeedbackActivationPower} from '@/bridge/keyFeedback'
import {monitorMasterChange,pollingOptions,type PollPreset,type HwSettings,confirmedHwSaving,modes,customLayouts,cpuLimits} from '@/bridge/monitorOverview'
import {setCpuAlert, monitorStyle, selectMonitorStyle} from '@/bridge/monitorHudModel'
const drawer=ref(''),wing=ref<HTMLElement|null>(null),docked=ref(false)
const ownerId='monitor-editor-'+Date.now()+'-'+Math.random().toString(36).slice(2)
const cue=createPopupKeyFeedback('menu')
const drawerWidth=createSimulationEditorWidth(
 ()=>drawer.value&&active&&screen.availWidth>=innerHeight*1.18?captureSharedPowerPublicationPermit():null,
 async permit=>{
  if(gameBaseWidth.value)return {ok:false}
  const ratio=pinGameLayout(ownerId)
  let keep=false,acquired=false
  try{
   if((ratio-1)*gameBaseWidth.value<319.5)return {ok:false}
   const r=await windowApi.controllerEditorWidth(ownerId,true,ratio,permit)
   acquired=r.ok
   for(let i=0;r.ok&&drawer.value&&innerWidth-gameBaseWidth.value<320&&i<8;i++)await new Promise(resolve=>setTimeout(resolve,20))
   keep=!!(r.ok&&drawer.value&&permit.current()&&innerWidth-gameBaseWidth.value>=320)
   docked.value=keep
   return {ok:keep}
  }finally{if(!keep){try{if(acquired)await windowApi.controllerEditorWidth(ownerId,false)}finally{releaseGameLayout(ownerId)}}}
 },
 async()=>{docked.value=false;try{await windowApi.controllerEditorWidth(ownerId,false)}finally{releaseGameLayout(ownerId)}}
)
watch(docked,()=>nextTick(()=>window.dispatchEvent(new Event('ymcc-game-layout'))))
function chooseMode(v:string|number,event:MouseEvent){
 if(v!=='desktop'&&v!=='retro'&&v!=='steamOs')return
 if(!active||templateControlsDisabled.value||outputMode.value===v)return
 const confirm=captureKeyFeedbackControlChange(event)
 if(!confirm)return
 return commitTemplate('monitorStyle',monitorEditorContext(prefs),{
  matches:p=>monitorStyle(p.ymcc.layout)===v,
  update:p=>selectMonitorStyle(p,v)
 },()=>confirm('InnerTabs'))
}
function lock(value:boolean,accepted:()=>void){
 commitSwitch('dragLocked',value,readDragLock,p=>{
  p.ymcc.dragLocked=value
  p.ymcc.dragRevision=Math.max((p.ymcc.dragRevision??0)+1,Date.now())
 },accepted)
}
function ecoClick(event:MouseEvent){
 if(hwSaving.value===null){void readHwSettings(true);return}
 return feedbackOnSwitch(event,!hwSaving.value,()=>hwSaving.value===true,chooseHwSaving)
}
let wingPresentation=0
async function openWing(id:string,event:MouseEvent){
 if(drawer.value===id){closeWing(event);return}
 const origin=captureKeyFeedbackPopupActivation(event)
 const fromPad=isGamepadActivation(event)
 const presentation=++wingPresentation
 const first=!drawer.value
 const confirm=first?null:captureKeyFeedbackAction(event,'InnerTabs')
 drawer.value=id
 if(first)await drawerWidth()
 await nextTick()
 if(!active||presentation!==wingPresentation||drawer.value!==id||!wing.value)return
 if(first)cue.show(wing.value,origin)
 else confirm?.()
 // A width reply can arrive after a new dialog has taken input.
 if(fromPad&&topGamepadModal(document)===wing.value&&!wing.value.contains(document.activeElement))
  focusGamepadElement(wing.value.querySelector('.seg-btn.active'))
}
function closeWing(event?:Event){
 if(!drawer.value)return
 const retirement=++wingPresentation
 const target=drawer.value
 cue.close(!!event,event instanceof MouseEvent||event instanceof KeyboardEvent?captureKeyFeedbackActivationPower(event):captureKeyFeedbackGamepadPower())
 drawer.value=''
 retireFieldsPresentation()
 void liveEdits.flush()
 void drawerWidth.drain()
 if(event&&(!(event instanceof MouseEvent)||isGamepadActivation(event)))void nextTick(()=>{
  if(!active||drawer.value||retirement!==wingPresentation)return
  const entry=editorElement.value?.querySelector<HTMLElement>('[data-wing="'+target+'"]')
  const modal=topGamepadModal(document)
  if(entry&&(!modal||modal.contains(entry)))focusGamepadElement(entry)
 })
}
function wingBack(e:Event){
 if(e.defaultPrevented||!wing.value||topGamepadModal(document)!==wing.value||openGamepadDropdown(wing.value))return
 if(e instanceof KeyboardEvent&&e.key!=='Escape')return
 e.preventDefault();e.stopImmediatePropagation()
 if(e instanceof KeyboardEvent&&e.repeat)return
 closeWing(e)
}
function retireWing(){closeWing()}
watch(fixedLayout,value=>{if(value)closeWing()})
onMounted(()=>{
 for(const t of ['keydown','ipc:gamepad-back'])window.addEventListener(t,wingBack)
 for(const t of ['ipc:window.hidden','ipc:window.minimized'])window.addEventListener(t,retireWing)
})
onDeactivated(retireWing)
onUnmounted(()=>{
 for(const t of ['keydown','ipc:gamepad-back'])window.removeEventListener(t,wingBack)
 for(const t of ['ipc:window.hidden','ipc:window.minimized'])window.removeEventListener(t,retireWing)
 if(drawer.value){drawer.value='';void drawerWidth.drain()}
})

const sliders=[
 ['scale','监控整体大小',20,200,5,100],['textScale','文字大小',50,HUD_TEXT_SCALE_MAX*100,5,100],
 ['opacity','背景不透明度',0,100,1,100],['underlayOpacity','图片不透明度',0,100,1,100],
 ['saturation','文字饱和度',0,100,5,100],['radius','圆角',0,18,1,1],['gap','数据间距',4,16,1,1]
] as const
const shortLabels:Partial<Record<HudMetricId,string>>={cpuCores:'核心负载图',cpuPower:'CPU 功耗',ramUsageBar:'内存占用图',vramUsageBar:'显存占用图',fanSpeedBar:'风扇转速图'}
</script>
<template>
<div v-if="overviewOnly" class="mhome" @pointerdown.capture="releasePointerFocus" ref="editorElement" data-gp-scope="monitor-output" data-gp-spatial="nearest">
 <div class="pair monitor-masters">
  <Toggle class="monitor-master" :model-value="prefs.enabled" label="监控总开关" :disabled="templateControlsDisabled || previewOnly" :commit="commitMaster"/>
  <Toggle class="monitor-rtss-block" :model-value="osdBlocked" :label="osdBlocked?'RTSS监控已屏蔽':'RTSS监控未屏蔽'"
    :disabled="prefs.enabled || templateControlsDisabled || previewOnly" :commit="commitOsdBlock"/>
 </div>
 <div class="bar"><b>监控模板</b><SegButton :model-value="editingTemplate" :commit="(v,e)=>chooseTemplate(v as HudTemplateId,e)" :options="HUD_TEMPLATES" full color="accent" :disabled="templateControlsDisabled"/></div>
 <div class="box"><b>监控输出</b><SegButton :model-value="outputMode" :commit="chooseMode" :options="modes" full color="accent" :disabled="templateControlsDisabled"/>
 <label v-if="!fixedLayout" class="bar stylepick"><b>监控样式</b><Dropdown :model-value="prefs.ymcc.layout" :commit="chooseHudLayout" :disabled="templateControlsDisabled" :options="customLayouts" aria-label="监控样式" width="100%"/></label>
 <Slider v-else :key="editingTemplate+outputMode" :edit-scope="monitorSliderScope" :disabled="templateControlsDisabled" :model-value="Math.round(prefs.ymcc.scale*100)" @update:model-value="v=>appearance('scale',v/100)" @commit="v=>appearance('scale',v/100,true)" :label="outputMode==='steamOs'?'横板大小':'复古模板大小'" unit="%" :min="20" :max="120" :step="5"/>
 <Slider v-if="fixedLayout" label="黑色底板可见度" unit="%" :min="0" :max="100" :step="1" :model-value="Math.round((prefs.ymcc[backdropKey]??(backdropKey==='steamBackdrop'?1:40/255))*100)" :key="editingTemplate+backdropKey" :edit-scope="monitorSliderScope" :disabled="templateControlsDisabled" @update:model-value="v=>appearance(backdropKey,v/100)" @commit="v=>appearance(backdropKey,v/100,true)"/>
 <div class="pair monitor-options"><label>监控出现<Dropdown :model-value="displayMode" aria-label="显示模式" :options="displayModes" :commit="chooseVisibility" :disabled="templateControlsDisabled" retry-current width="100%"/></label>
 <label>监控语言<Dropdown class="monitor-language" aria-label="监控语言" :model-value="prefs.ymcc.language??'en'" :options="HUD_LANGUAGES" :commit="chooseLanguage" :disabled="templateControlsDisabled" width="100%"/></label>
 <label>屏幕准星<Dropdown :model-value="prefs.ymcc.crosshair??'none'" :commit="chooseCrosshair" :options="HUD_CROSSHAIRS" :disabled="templateControlsDisabled" width="100%"/></label></div>
 <div class="pair monitor-switches">
 <Toggle :model-value="readDragLock(prefs)" label="锁定拖动" :disabled="templateControlsDisabled" :commit="lock"/>
 <Toggle :model-value="prefs.popupEnabled" label="弹出提示" :disabled="templateControlsDisabled" :commit="popupEnabled"/>
 <Toggle :model-value="prefs.gamepadStatusEnabled" label="手柄映射" :disabled="templateControlsDisabled" :commit="gamepadStatusEnabled"/>
 </div>
 <div class="pair" v-if="prefs.gamepadStatusEnabled">
 <Slider :edit-scope="monitorSliderScope" :model-value="prefs.gamepadStatusScale" :min="GAMEPAD_MAPPING_SCALE.min" :max="GAMEPAD_MAPPING_SCALE.max" :step="GAMEPAD_MAPPING_SCALE.step" label="映射大小" unit="%" :disabled="templateControlsDisabled" @update:model-value="v=>gamepadScaleCommit(v,false)" @commit="gamepadScaleCommit"/>
 <Dropdown :model-value="prefs.gamepadStatusAppearance" :options="GAMEPAD_MAPPING_APPEARANCES" aria-label="手柄映射外观" width="100%" :disabled="templateControlsDisabled" :commit="chooseGamepadAppearance"/>
 </div></div>
 <div class="box hwbox" ref="outputPanel">
 <div class="pair hw-buttons">
 <button type="button" class="hw-data" role="switch" :aria-checked="hwLink??'mixed'" data-key-feedback-own-cue :disabled="hwPending||templateControlsDisabled" @click="toggleHwLink">
 <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 4h16v16H4zM6 13h3l2-5 3 9 2-4h2"/></svg>{{hwLink===undefined?'重新检测':hwLink?'监控数据已开启':'监控数据已关闭'}}</button>
 <button type="button" class="hw-start" data-key-feedback-own-cue :disabled="hwLink!==true||hwPending||templateControlsDisabled" @click="hwCommand('show-sensors',captureKeyFeedbackAction($event)??(()=>{}))">
 启动 HWiNFO</button>
 </div>
 <div class="pair poll" :class="{offline:hwLink===false}"><label>监控刷新率<Dropdown :model-value="hwPeriodOverride || !hwSettings ? 'custom' : hwSettings.preset" :options="hwOptions" aria-label="监控刷新率" width="100%" :disabled="loading||busy||hwPending||!hwLink" :retry-current="retryHwPreset" :commit="chooseHwPreset"/></label>
 <label class="monitor-hw-saving">监控节能<button class="eco" type="button" aria-label="监控节能" data-key-feedback-own-cue :aria-pressed="hwSaving??undefined" :disabled="!hwLink||templateControlsDisabled||hwPending" @click="ecoClick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18C-1 6 14 8 20 3c1 13-5 19-15 15ZM3 21l11-10"/></svg>{{hwLink===false?'已关闭':hwPending?'读取中':hwSaving===null?'重新检测':hwSaving?'已开启':'已关闭'}}</button></label></div>
 <small v-if="hwFeedback||failed" role="alert">{{hwFeedback||status}}</small>
 <small v-else-if="hwLink && hwMonitorInputDrift" role="status">HW 采集配置未确认。重新选择监控刷新率可应用纯硬件模式，期间会重启 HWiNFO。</small>
 <small v-else-if="hwSavingHint" role="status">{{hwSavingHint}}</small>
 <div v-if="hwLink&&hwSavingAvailable&&hwSaving===null&&!hwPending" class="pair monitor-hw-actions"><button v-for="v in [true,false]" class="action-btn" data-key-feedback-own-cue :disabled="templateControlsDisabled" @click="chooseHwSaving(v,captureKeyFeedbackAction($event,v?'ToggleOn':'ToggleOff')??(()=>{}))">{{v?'开启节能':'关闭节能'}}</button></div>
 <div class="pair cpu-alerts">
   <button type="button" role="switch" :aria-checked="throttleOn" aria-label="CPU 降频通知" class="cpu-entry"
     :class="{enabled:throttleOn}" data-key-feedback-own-cue :disabled="templateControlsDisabled" @click="toggleThrottle">
     <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6l6 6 4-4 8 9m-7 0h7v-7"/></svg>
     <span>降频通知<small>{{throttleOn?'已开启':'已关闭'}}</small></span>
   </button>
   <Dropdown class="cpu-limit" :class="{enabled:selectedCpuLimit}" :model-value="selectedCpuLimit"
     :options="cpuLimits" width="100%" aria-label="CPU 温度过高通知" :disabled="templateControlsDisabled" :commit="chooseCpuLimit">
     <template #trigger>
       <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 13V5a3 3 0 0 1 6 0v8a5 5 0 1 1-6 0ZM12 9v9m6-12h3m-3 4h2"/></svg>
       <span>高温通知<small>{{selectedCpuLimit ? selectedCpuLimit+' °C' : '已关闭'}}</small></span>
     </template>
   </Dropdown>
 </div>
 </div>
 <div class="pair links" v-if="!fixedLayout">
 <button v-for="id in ['edit','data']" :key="id" :data-wing="id" class="entry" :aria-expanded="drawer===id" :class="{lit:drawer===id}" data-key-feedback-own-cue :disabled="templateControlsDisabled" @click="openWing(id,$event)">
 <svg viewBox="0 0 24 24"><path :d="id==='edit'?'M3 6H9M13 6H21M3 17H13M17 17H21M9 3V9H13V3ZM13 14V20H17V14Z':'M3 20V4H21V20ZM7 16V12M12 16V7M17 16V10'"/></svg>
 <span>{{id==='edit'?'编辑外观':'显示数据'}}<small>{{id==='edit'?'字体、大小与配色':selectedMetrics.length+' 项已选'}}</small></span></button></div>
 <Teleport defer :to="docked?'#ymcc-game-dock':'body'">
 <div v-if="drawer" ref="wing" class="mwing" @pointerdown.capture="releasePointerFocus" :class="{dense:drawer==='data',floating:!docked}" data-gp-modal="monitor-editor" data-gp-scope="monitor-editor" data-gp-spatial="nearest" role="dialog" aria-label="自定义监控">
 <div class="bar"><b>自定义监控</b><strong>{{editingTemplate}} 模板</strong></div>
 <SegButton v-model="drawer" full color="accent" :options="[{value:'edit',label:'编辑外观'},{value:'data',label:'显示数据'}]"/>
 <template v-if="drawer==='edit'">
 <div class="box"><div class="pair fonts">
 <label>图片背景<Dropdown width="100%" :model-value="prefs.ymcc.underlayPreset??'none'" :options="HUD_UNDERLAY_PRESETS" :commit="chooseUnderlay" :disabled="templateControlsDisabled||underlayBusy"/></label>
 <button v-if="prefs.ymcc.underlayPreset==='custom'" class="action-btn" data-key-feedback-own-cue :disabled="templateControlsDisabled||underlayBusy" @click="openUnderlayPicker">选择图片</button>
 <input hidden type="file" ref="underlayInput" accept="image/*" @change="importUnderlay"/>
 <label>正文字体<Dropdown width="100%" :model-value="prefs.ymcc.font??'system'" :options="HUD_FONTS" :commit="(v,a)=>chooseFont('font',v,a)" :disabled="templateControlsDisabled"/></label>
 <label>FPS 字体<Dropdown width="100%" :model-value="prefs.ymcc.fpsFont??'inherit'" :options="HUD_FPS_FONTS" :commit="(v,a)=>chooseFont('fpsFont',v,a)" :disabled="templateControlsDisabled"/></label></div>
 <small v-if="underlayError">{{underlayError}}</small>
 <div class="pair"><Toggle :model-value="prefs.ymcc.fpsEmphasis!==false" label="突出 FPS" :commit="fpsEmphasis" :disabled="templateControlsDisabled"/>
 <Toggle :model-value="readHideUnavailable(prefs)" label="隐藏无数据项" :commit="(v,a)=>commitSwitch('hideUnavailable',v,readHideUnavailable,p=>{p.ymcc.hideUnavailable=v},a)" :disabled="templateControlsDisabled"/>
 <Toggle :model-value="!!prefs.ymcc.showCpuName" label="CPU 名称" :commit="(v,a)=>toggleHardwareName('showCpuName',v,a)" :disabled="templateControlsDisabled"/>
 <Toggle :model-value="!!prefs.ymcc.showGpuName" label="GPU 名称" :commit="(v,a)=>toggleHardwareName('showGpuName',v,a)" :disabled="templateControlsDisabled"/></div></div>
 <div class="box grow"><Slider v-for="[id,label,min,max,step,scale] in sliders" :key="editingTemplate+id" :edit-scope="monitorSliderScope" :disabled="templateControlsDisabled" :model-value="Math.round((prefs.ymcc[id]??1)*scale)" @update:model-value="v=>appearance(id,v/scale)" @commit="v=>appearance(id,v/scale,true)" :min="min" :max="max" :step="step" :label="label" :unit="scale===1?' px':'%'"/></div>
 </template>
 <template v-else>
 <SegButton full color="accent" :model-value="prefs.ymcc.dataPreset" :options="[...HUD_DATA_PRESETS]" :disabled="templateControlsDisabled" :commit="(v,e)=>chooseDataPreset(v as HudDataPresetId,e)"/>
 <div class="allmetrics">
 <div v-for="g in metricRegions" :key="g.name" class="region" role="group" :aria-label="g.name">
 <b>{{g.name}}</b><div class="chips"><button v-for="m in g.metrics" :key="m.id" :title="metricTitle(m)" :aria-label="metricName(m)" :data-field="m.id" role="switch" data-key-feedback-own-cue :aria-checked="!!prefs.ymcc.fields[m.id]" :disabled="templateControlsDisabled" @click="toggleMetric(m.id,$event)">{{shortLabels[m.id]||m.label}}<i>✓</i></button></div></div></div>
 <div class="scaleBox"><div class="bar"><b>数值倍率</b><Dropdown :model-value="scaledMetric?.value??''" :disabled="templateControlsDisabled||!scaleOptions.length" :options="scaleOptions" width="100%" :commit="selectScaledMetric"/></div>
 <Slider v-if="scaledMetric" :key="scaledMetric.value" :edit-scope="monitorSliderScope" :model-value="Math.round((prefs.ymcc.valueScales?.[scaledMetric.value]??1)*100)" @update:model-value="v=>valueScale(scaledMetric!.value,v/100)" @commit="v=>valueScale(scaledMetric!.value,v/100,true)" :min="50" :max="300" :step="5" label="文字大小" unit="%" :disabled="templateControlsDisabled"/></div>
 </template>
 <small v-if="failed" role="alert">{{status}}</small>
 <div class="pair foot"><button :disabled="templateControlsDisabled" data-key-feedback-own-cue @click="resetTemplate">{{ '恢复 ' + editingTemplate + ' 模板默认值' }}</button><button data-key-feedback-own-cue @click="closeWing"><em>B</em> 收起</button></div>
 </div></Teleport>
</div>
<div v-else ref="editorElement" class="monitor-output-settings sectioned-monitor monitor-header-layout monitor-template-workspace" :style="editorHeight?{height:editorHeight+'px'}:undefined"  :data-editor-variant="editorVariant" data-gp-scope="monitor" data-gp-spatial="nearest" :data-preview-only="previewOnly"><input ref="underlayInput" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="importUnderlay"/><SettingsSections :layout-variant="editorVariant" :sections="prefs.output === 'ymcc' ? [{id:'output',title:'基础设置',description:'监控显隐与提示',icon:'monitor'},{id:'appearance',title:(prefs.ymccTemplate??'A')+'模板 外观',description:'位置、字体与背景',icon:'layers'},{id:'fields',title:(prefs.ymccTemplate??'A')+'模板 显示数据',description:'选择需要关注的指标',icon:'grid'}] : [{id:'output',title:'输出设置',description:'选择监控输出方式',icon:'monitor'}]" label="监控" @section-change="retireFieldsPresentation"><template #top><header class="monitor-compact-heading">
 <div class="monitor-compact-title"><h1>自定义监控</h1><span aria-live="polite">{{loading?'正在读取':templateSwitching?'正在切换':'正在编辑'}}<strong>{{editingTemplate}}模板</strong></span></div>
 <div class="monitor-compact-templates" role="group" aria-label="选择监控模板"><button v-for="option in HUD_TEMPLATES" :key="option.value" type="button" class="monitor-template-choice" :class="{active:editingTemplate===option.value}" :data-monitor-template="option.value" :aria-label="option.label" :aria-pressed="editingTemplate===option.value" :disabled="templateControlsDisabled" data-key-feedback-own-cue @click="chooseTemplate(option.value,$event)">{{option.label}}<InlineIcon v-if="editingTemplate===option.value" name="check" /></button></div>
 <button type="button" class="monitor-editor-close" aria-label="返回" data-key-feedback-own-cue @click="activateEditor($event,'close')"><span class="controller-key monitor-back-key" data-controller-key="B">B</span>返回</button>
</header>
 </template><template v-if="prefs.output==='ymcc'" #preview>
  <section class="monitor-live-preview" aria-label="当前模板实时预览">
   <div class="monitor-live-title"><span>监控预览</span><small>{{editorVariant==='a'?'实时显示':editorVariant==='b'?'横向预览':'实时显示'}}</small></div>
   <div class="monitor-preview-stage" :class="{'monitor-preview-original':previewOriginal}">
    <MonitorHudPreview v-if="prefs.enabled" :appearance="prefs.ymcc" :fields="hudLayoutFields(prefs.ymcc)" :data="previewData" :original-size="previewOriginal" />
    <span v-else class="preview-disabled">监控已关闭</span>
   </div>
   <div class="monitor-preview-mode" role="group" aria-label="预览显示比例">
    <button type="button" :aria-pressed="!previewOriginal" data-preview-fit="fit" data-key-feedback-own-cue @click="choosePreviewSize(false,$event)">完整可见</button>
    <button type="button" :aria-pressed="previewOriginal" data-preview-fit="original" data-key-feedback-own-cue @click="choosePreviewSize(true,$event)">原始尺寸</button>
   </div>
   <div class="monitor-preview-controls"><button type="button" class="action-btn monitor-drag-lock" :class="{'monitor-drag-lock--locked':prefs.ymcc.dragLocked}" :aria-pressed="prefs.ymcc.dragLocked===true" :disabled="loading||busy" data-key-feedback-own-cue @click="toggleDragLock"><InlineIcon :name="prefs.ymcc.dragLocked?'lock':'unlock'"/>{{prefs.ymcc.dragLocked?'拖动已锁定 · 点击解锁':'可拖动 · 点击锁定'}}</button></div>
  </section>
 </template><template #output><section class="card output-card">
      <div class="monitor-output-head">
        <h3 class="card-title"><InlineIcon name="monitor" /> 监控输出</h3>
        <div class="monitor-output-toggles">


          <Toggle :model-value="prefs.popupEnabled" label="弹出提示" compact :disabled="loading || busy" :gp-row="0" :gp-col="1" :commit="popupEnabled" />
          <Toggle :model-value="prefs.gamepadStatusEnabled" label="手柄映射" compact :disabled="loading || busy" :gp-row="0" :gp-col="2" :commit="gamepadStatusEnabled" />
        </div>
      </div>
      


      <div v-if="prefs.gamepadStatusEnabled" class="monitor-gamepad-scale">
        <Slider :edit-scope="monitorSliderScope" :model-value="prefs.gamepadStatusScale" :min="GAMEPAD_MAPPING_SCALE.min" :max="GAMEPAD_MAPPING_SCALE.max"
          :step="GAMEPAD_MAPPING_SCALE.step" :accelerate="false" label="手柄映射大小" unit="%" :disabled="loading || busy"
          :gp-row="1" :gp-col="2" @update:model-value="v => gamepadScaleCommit(v, false)" @commit="gamepadScaleCommit" />
        <label class="monitor-gamepad-appearance"><span>外观</span><Dropdown :model-value="prefs.gamepadStatusAppearance"
          :options="GAMEPAD_MAPPING_APPEARANCES" aria-label="手柄映射外观" width="100%" color="accent" :disabled="loading || busy"
          :gp-row="1" :gp-col="3" :commit="chooseGamepadAppearance" /></label>
      </div>
      <div v-if="prefs.output === 'ymcc'" class="monitor-top-choices">
       <label class="monitor-visibility-choice"><span>显示模式</span><Dropdown :model-value="displayMode" :options="displayModes" aria-label="显示模式" color="accent" :disabled="loading || busy" :gp-row="1" :gp-col="0" retry-current :commit="chooseVisibility" /></label>
       <label class="monitor-visibility-choice"><span>监控语言</span><Dropdown :model-value="prefs.ymcc.language??'en'" :options="HUD_LANGUAGES" aria-label="监控语言" color="accent" :disabled="loading || busy" :gp-row="1" :gp-col="1" :commit="chooseLanguage" /></label>
       <label class="monitor-crosshair-choice"><span class="monitor-crosshair-label">屏幕准星<span class="monitor-crosshair-swatch"><MonitorCrosshair :kind="prefs.ymcc.crosshair ?? 'none'" /></span></span><Dropdown :model-value="prefs.ymcc.crosshair ?? 'none'" :options="HUD_CROSSHAIRS" aria-label="屏幕准星" color="accent" :disabled="loading || busy" :gp-row="1" :gp-col="2" :commit="chooseCrosshair" /></label>
      </div>
      <button v-if="prefs.output!=='ymcc'&&prefs.gamepadStatusEnabled" type="button" class="action-btn monitor-drag-lock" :aria-pressed="prefs.ymcc.dragLocked===true" :disabled="loading||busy" data-gp-row="1" data-gp-col="0" data-key-feedback-own-cue @click="toggleDragLock"><InlineIcon :name="prefs.ymcc.dragLocked?'lock':'unlock'"/>{{prefs.ymcc.dragLocked?'拖动已锁定 · 点击解锁':'可拖动 · 点击锁定'}}</button>
      <p v-if="failed" class="monitor-feedback monitor-feedback--failed" role="alert">{{ status }}</p>
    </section><div v-if="prefs.output==='rtss'"><section class="card rtss-output-card">
      <h3 class="card-title">RTSS 模板与大小</h3>
      <SegButton :model-value="prefs.rtssTemplate" :options="RTSS_MONITOR_TEMPLATES" color="accent" full :disabled="loading || busy" gp-row="2" :commit="chooseRtssTemplate" />
      <div class="monitor-slider-stack"><Slider :edit-scope="monitorSliderScope" :model-value="prefs.rtssScale" :min="20" :max="240" :step="20" :accelerate="false" label="监控大小" unit="%" :disabled="loading || busy" :gp-row="4" @update:model-value="v => rtssCommit(v, false)" @commit="rtssCommit" /></div>
    </section></div></template><template #appearance><section class="card appearance-card">
          <h3 class="card-title">{{ editingTemplate }}模板 外观</h3>
          <div class="monitor-select-grid">
            <div v-if="!fixedLayout" class="monitor-image-underlay monitor-image-underlay--top"><span class="monitor-underlay-label">图片背景</span><div class="monitor-underlay-actions"><Dropdown :model-value="prefs.ymcc.underlayPreset ?? 'none'" :options="HUD_UNDERLAY_PRESETS" aria-label="图片背景" width="100%" color="accent" :disabled="loading || busy || underlayBusy" :gp-row="2" :gp-col="0" :commit="chooseUnderlay" /><button v-if="prefs.ymcc.underlayPreset === 'custom'" type="button" class="action-btn" :disabled="loading || busy || underlayBusy" data-gp-row="2" data-gp-col="1" data-key-feedback-own-cue @click="openUnderlayPicker">{{ underlayPicking ? '选择中…' : underlayImporting ? '导入中…' : '选择图片' }}</button></div><span v-if="underlayError" class="monitor-underlay-error" role="alert">{{ underlayError }}</span></div>
            <label><span>监控样式</span><Dropdown :model-value="prefs.ymcc.layout" :options="HUD_LAYOUTS" aria-label="监控样式" width="100%" color="accent" :disabled="loading || busy" :gp-row="2" :gp-col="2" :commit="chooseHudLayout" /></label>
          </div>
          <p v-if="outputMode==='steamOs'" class="monitor-note">SteamOS横板</p>
      <p v-else-if="fixedLayout" class="monitor-note">经典横版沿用 RTSS 横版的固定配色、字体和数据栏位，可调节整体大小。切回其他样式会恢复原设置。</p>
          <template v-else>
          <div class="monitor-fps-emphasis" v-if="prefs.output === 'ymcc'"><Toggle :model-value="prefs.ymcc.fpsEmphasis !== false" label="FPS 突出显示" :disabled="loading || busy" :gp-row="4" :gp-col="0" :commit="fpsEmphasis" /></div>
          <div v-if="prefs.output === 'ymcc'" class="monitor-font-grid">
            <label><span>正文字体</span><Dropdown :model-value="prefs.ymcc.font ?? 'system'" :options="HUD_FONTS" aria-label="正文字体" width="100%" :disabled="loading || busy" :gp-row="5" :gp-col="0" :commit="(v, accepted) => chooseFont('font', v, accepted)" /></label>
            <label><span>FPS 大字字体</span><Dropdown :model-value="prefs.ymcc.fpsFont ?? 'inherit'" :options="HUD_FPS_FONTS" aria-label="FPS 大字字体" width="100%" :disabled="loading || busy" :gp-row="6" :gp-col="0" :commit="(v, accepted) => chooseFont('fpsFont', v, accepted)" /></label>
          </div>
          <div class="monitor-hardware-names"><Toggle :model-value="prefs.ymcc.showCpuName===true" label="CPU 显示设备名称" :disabled="loading || busy" :gp-row="7" :gp-col="0" :commit="(value, accepted) => toggleHardwareName('showCpuName', value, accepted)" /><Toggle :model-value="prefs.ymcc.showGpuName===true" label="GPU 显示设备名称" :disabled="loading || busy" :gp-row="7" :gp-col="1" :commit="(value, accepted) => toggleHardwareName('showGpuName', value, accepted)" /></div>
          </template>
          <div class="monitor-slider-stack" v-if="prefs.output === 'ymcc'">
            <Slider v-if="!fixedLayout" :edit-scope="monitorSliderScope" :model-value="Math.round((prefs.ymcc.textScale ?? 1.2)*100)" :min="50" :max="HUD_TEXT_SCALE_MAX * 100" :step="5" :accelerate="false" label="监控文字倍率" title="仅改变文字字号；完整可见会缩小预览，原始尺寸可查看实际字号。" unit="%" :gp-row="7.5" :disabled="loading || busy" @update:model-value="v=>appearance('textScale',v/100)" @commit="v=>appearance('textScale',v/100,true)" />
            <Slider v-if="!fixedLayout" :edit-scope="monitorSliderScope" :model-value="Math.round((1 - (prefs.ymcc.underlayOpacity ?? .28)) * 100)" :min="0" :max="100" :step="1" :accelerate="false" label="图片透明度" unit="%" :gp-row="8" :disabled="loading || busy" @update:model-value="v => appearance('underlayOpacity', 1 - v / 100)" @commit="v => appearance('underlayOpacity', 1 - v / 100, true)" />
            <Slider :edit-scope="monitorSliderScope" :model-value="Math.round(prefs.ymcc.scale * 100)" :min="20" :max="200" :step="5" :accelerate="false" label="监控整体大小" unit="%" :gp-row="9" :disabled="loading || busy" @update:model-value="v => appearance('scale', v / 100)" @commit="v => appearance('scale', v / 100, true)" />
            <Slider v-if="!fixedLayout" :edit-scope="monitorSliderScope" :model-value="Math.round(prefs.ymcc.saturation * 100)" :min="0" :max="100" :step="5" :accelerate="false" label="文字对比度/饱和度" unit="%" :gp-row="10" :disabled="loading || busy" @update:model-value="v => appearance('saturation', v / 100)" @commit="v => appearance('saturation', v / 100, true)" />
            <Slider v-if="!fixedLayout" :edit-scope="monitorSliderScope" :model-value="Math.round(prefs.ymcc.opacity * 100)" :min="0" :max="100" :step="1" :accelerate="false" label="背景不透明度" unit="%" :gp-row="11" :disabled="loading || busy" @update:model-value="v => appearance('opacity', v / 100)" @commit="v => appearance('opacity', v / 100, true)" />
            <component v-if="!fixedLayout" :is="editorVariant==='a'?'section':'details'" class="monitor-refinements" aria-label="细节外观"><h4 v-if="editorVariant==='a'" class="monitor-refinements-title">细节外观</h4><summary v-else tabindex="0" aria-label="细化外观">细化外观</summary><Slider :edit-scope="monitorSliderScope" :model-value="prefs.ymcc.radius" :min="0" :max="18" :step="1" label="圆角" unit="px" :gp-row="12" :disabled="loading || busy" @update:model-value="v => appearance('radius', v)" @commit="v => appearance('radius', v, true)" /><Slider :edit-scope="monitorSliderScope" :model-value="prefs.ymcc.gap" :min="4" :max="16" :step="1" label="内容间距" unit="px" :gp-row="13" :disabled="loading || busy" @update:model-value="v => appearance('gap', v)" @commit="v => appearance('gap', v, true)" /></component>
          </div>
        </section></template><template #fields-actions><div class="monitor-field-header-actions">
      <button type="button" class="monitor-fields-reset" :disabled="templateControlsDisabled" data-gp-row="13" data-gp-col="0" data-key-feedback-own-cue :aria-label="'重置模板'+editingTemplate" :title="resetPresetTitle" @click="resetTemplate">{{editorVariant==='a'?'重置模板'+editingTemplate:'重置'}}</button>
      <button v-if="!fixedLayout" type="button" class="monitor-fields-hide" :class="{active:prefs.ymcc.hideUnavailable === true}" :aria-pressed="prefs.ymcc.hideUnavailable === true" :disabled="loading || busy" data-gp-row="13" data-gp-col="1" data-key-feedback-own-cue aria-label="无数据自动隐藏" @click="toggleHideUnavailable">无数据自动隐藏</button>
      <span v-if="!fixedLayout" class="monitor-field-total" :title="`${selectedMetrics.length} / ${HUD_METRICS.length} 已选`" :aria-label="`${selectedMetrics.length} / ${HUD_METRICS.length} 已选`">{{selectedMetrics.length}} / {{HUD_METRICS.length}}</span>
    </div></template><template #fields><section v-if="prefs.output === 'ymcc'" class="monitor-data-editor" aria-label="自定义数据" data-gp-pane="monitor-data">
      <p v-if="outputMode==='steamOs'" class="monitor-note">SteamOS横板</p>
      <p v-else-if="fixedLayout" class="monitor-note">经典横版固定显示帧率、TDP、CPU、温度、GPU、显存与内存、网络与磁盘、电池与时间。缺失的读数显示为 —。</p>
      <template v-else>
      <div class="monitor-data-levels" role="group" aria-label="数据预设">
        <button v-for="(option, index) in HUD_DATA_PRESETS" :key="option.value" type="button" class="monitor-data-level" :data-data-preset="option.value"
          :aria-pressed="prefs.ymcc.dataPreset === option.value" :aria-disabled="templateControlsDisabled || undefined"
          data-key-feedback-own-cue @click="chooseDataPreset(option.value, $event)">
          <span class="monitor-level-number">{{ index + 1 }}</span><span>{{ option.label }}</span>
        </button>
      </div>
      <div class="monitor-metric-grid" role="group" aria-label="监控指标">
        <div v-for="region in metricRegions" :key="region.name" class="monitor-metric-region" role="group"
          :aria-label="region.name" :data-metric-group="region.name">
          <span class="monitor-metric-region-label" aria-hidden="true">{{ region.name }}</span>
          <div class="monitor-metric-region-chips">
            <button v-for="metric in region.metrics" :key="metric.id" type="button" role="switch" class="monitor-metric-chip"
              :data-field="metric.id" :data-interface-ready="metric.ready" :title="metricTitle(metric)"
              :aria-checked="prefs.ymcc.fields[metric.id]" :aria-disabled="templateControlsDisabled || undefined"
              data-key-feedback-own-cue @click="toggleMetric(metric.id, $event)">
              <span>{{ metricName(metric) }}</span>
              <InlineIcon name="check" class="monitor-metric-check" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      <div class="monitor-scale-editor" role="group" aria-label="数值倍率">
        <Dropdown :model-value="scaledMetric?.value ?? ''" :options="scaleOptions" aria-label="选择数值倍率指标" placeholder="数值倍率" width="100%"
          :disabled="templateControlsDisabled || !scaleOptions.length" :commit="selectScaledMetric" />
        <Slider v-if="scaledMetric" :key="scaledMetric.value" :edit-scope="monitorSliderScope"
          :model-value="Math.round((prefs.ymcc.valueScales?.[scaledMetric.value] ?? 1) * 100)" :min="50" :max="300" :step="5" :accelerate="false"
          label="数值大小" :aria-label="scaledMetric.label + ' 数值倍率'" unit="%" :disabled="templateControlsDisabled"
          @update:model-value="valueScale(scaledMetric.value, $event)" @commit="valueScale(scaledMetric.value, $event, true)" />
      </div>
      </template>
    </section></template></SettingsSections></div>
</template><style scoped>
.monitor-preview-controls{display:grid;gap:8px;margin-top:10px}.monitor-preview-controls .monitor-note{margin:0}.monitor-drag-lock{display:flex;align-items:center;justify-content:center;gap:6px;min-height:32px;width:100%}.monitor-drag-lock--locked{border-color:var(--accent)}

.monitor-output-toggles { display:flex;align-items:center;justify-content:flex-end;gap:16px;flex-wrap:wrap;min-width:0; }

.monitor-output-settings { container:monitor-output / inline-size;display:flex;flex-direction:column;gap:10px;padding-bottom:10px; }.monitor-output-settings>.card,.monitor-workbench>.card { margin-bottom:0; }.monitor-workbench { min-width:0; }.monitor-workbench--ymcc { display:grid;grid-template-columns:minmax(0,3fr) minmax(0,7fr);gap:10px;align-items:start; }.card-title { display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;margin:0 0 10px; }.monitor-output-head, .monitor-preview-head, .output-apply-row { display:flex;align-items:center;justify-content:space-between;gap:10px; } .preset-reset-btn { white-space:nowrap;padding:6px 8px;font-size:11px; }.monitor-output-head { margin-bottom:10px; }.monitor-output-head .card-title, .monitor-preview-head .card-title { margin:0; }.output-apply-row { margin-top:8px; }.monitor-note,.monitor-feedback { color:var(--text-dim);font-size:11px;line-height:1.55;margin:8px 0 0; }.monitor-feedback--failed { color:var(--accent-2); }.output-apply-row .monitor-note { margin:0; }.action-btn { color:var(--text);background:var(--bg-input);border:1px solid var(--border);border-radius:var(--radius-ctrl);font-size:12px;padding:7px 10px;cursor:pointer; }.action-btn { color:var(--accent); }.action-btn:disabled { opacity:.45;cursor:default; }
.monitor-select-grid { display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px; }.monitor-workbench--ymcc .monitor-select-grid { grid-template-columns:minmax(0,1fr); }.monitor-select-grid label { display:flex;flex-direction:column;gap:7px;min-width:0;font-size:12px; }.monitor-slider-stack { display:grid;gap:10px;margin-top:14px; }.monitor-refinements summary { color:var(--text-dim);font-size:12px;cursor:pointer; }.monitor-refinements .slider-wrap { margin-top:10px; }.appearance-card { min-width:0; }.preview-card { min-width:0; }.monitor-preview-stage { height:clamp(160px,24vh,280px);min-height:128px;box-sizing:border-box;padding:10px;margin-top:10px;overflow:hidden;position:relative;border-radius:8px;background-color:#18222e;background-image:linear-gradient(45deg,rgba(225,233,242,.035) 25%,transparent 25%,transparent 75%,rgba(225,233,242,.035) 75%),linear-gradient(45deg,rgba(225,233,242,.035) 25%,transparent 25%,transparent 75%,rgba(225,233,242,.035) 75%);background-size:24px 24px;background-position:0 0,12px 12px; }
/* Fit is confined to the preview; saved output zoom stays independent. */
.preview-disabled { display:block;padding:56px 10px;text-align:center;font-size:12px;color:#e9eef5; }.monitor-field-total { font-size:11px;color:var(--text-dim);white-space:nowrap; }
.monitor-image-underlay { display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:8px 0; }
.monitor-crosshair-label { display:flex;align-items:center;gap:8px; }.monitor-crosshair-swatch { position:relative;display:inline-block;width:24px;height:24px;pointer-events:none; }.monitor-crosshair-choice { display:flex;align-items:center;justify-content:space-between;gap:8px;margin:10px 0;font-size:12px; }.monitor-underlay-label { font-size:12px; }.monitor-underlay-actions { display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;min-width:0; }
.monitor-underlay-error { width:100%;font-size:12px;color:var(--danger,#f18d8d); }
.monitor-fps-emphasis { margin:8px 0 4px; }
/* Bar only: preview first; preserve the saved 100% output scale and apply the preview-only 80% wrapper. */
.monitor-workbench--ymcc.monitor-workbench--bar { grid-template-columns:minmax(0,1fr); }
.monitor-workbench--bar .monitor-select-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
.monitor-workbench--bar .monitor-slider-stack { grid-template-columns:repeat(3,minmax(0,1fr));align-items:start; }
.monitor-workbench--bar .monitor-refinements { grid-column:1/-1; }
.monitor-workbench--bar .preview-anchor { width:100%; }
.monitor-workbench--bar .preview-anchor :deep(.ymcc-hud--horizontal) { max-width:100%; }
@container monitor-output (max-width:600px) { .monitor-workbench--ymcc { grid-template-columns:minmax(0,1fr); } }
/* A narrow host reflows this workbench, never the shared YMCC shell zoom. */
.monitor-output-settings, .output-card { min-width:0;max-width:100%; }
.output-apply-row .monitor-note { min-width:0;flex:1;overflow-wrap:anywhere; }
.output-apply-row .action-btn { flex-shrink:0; }
.monitor-preview-head { flex-wrap:wrap; }
@container monitor-output (max-width:600px) {
  .monitor-workbench--ymcc .monitor-select-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .monitor-workbench--ymcc .monitor-slider-stack { grid-template-columns:repeat(2,minmax(0,1fr));gap:10px; }
  .monitor-workbench--ymcc .monitor-refinements { grid-column:1/-1; }
}
/* Vertical HUDs need the height beside the appearance controls. The two
   cards share their top/bottom edges; only the preview content is fitted. */
.monitor-workbench--vertical { align-items:stretch; }
.monitor-workbench--vertical .preview-card { display:flex;flex-direction:column; }
.monitor-workbench--vertical .monitor-preview-stage { height:auto;min-height:520px;flex:1; }
@container monitor-output (max-width:600px) {
  .monitor-workbench--vertical .monitor-preview-stage { min-height:560px; }
}
.monitor-font-grid { display:grid;gap:10px;margin:12px 0; }
.monitor-font-grid label { display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:0; }
.monitor-output-toggles :deep(.monitor-toggle) { width:auto; }
.monitor-visibility-choice { display:flex;align-items:center;gap:8px;margin:0;font-size:12px;white-space:nowrap; }
.monitor-visibility-choice :deep(.dd-trigger) { min-height:30px;padding-top:5px;padding-bottom:5px; }
@container monitor-output (max-width:700px) {
  .monitor-output-head { flex-wrap:wrap; }
  .monitor-output-toggles { width:100%;justify-content:space-between;gap:10px; }
}
@container monitor-output (max-width:440px) {
  .monitor-output-toggles { justify-content:flex-start; }
}
.monitor-image-underlay--top { display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 7px; margin: 0; min-width: 0; font-size: 13px; }
.monitor-image-underlay--top .monitor-underlay-actions { min-width: 0; flex: 0; flex-wrap: nowrap; }
.monitor-image-underlay--top .monitor-underlay-actions > :first-child { flex: 1; min-width: 0; }
.monitor-output-settings.sectioned-monitor .monitor-image-underlay--top .monitor-underlay-label { font-size: 13px !important; }
.mhome .links .entry{justify-content:center;text-align:center;padding-inline:6px}
.mhome .links .entry small{text-align:center}
.mhome .cpu-alerts .cpu-entry,.mhome .cpu-alerts .cpu-limit :deep(.dd-trigger){justify-content:center;text-align:center;gap:5px;padding-inline:6px}
.mhome .cpu-alerts span{flex:0 1 auto}
.mhome .links .entry::after,.mhome .cpu-alerts .cpu-entry::after{content:"";width:18px;flex:0 1 18px}
.mhome .links .entry::after{width:24px;flex-basis:24px}
.mhome .links .entry svg{flex:0 0 24px}
.mhome .links .entry{gap:5px}
</style>
<style>
/* Existing monitor controls retain their real data and handlers. */
.monitor-output-settings.sectioned-monitor{container-type:inline-size}.monitor-output-settings.sectioned-monitor .settings-section-panel>.card,.monitor-output-settings.sectioned-monitor .settings-section-panel>div>.card{border:0!important;box-shadow:none!important;background:transparent!important;border-radius:0!important;padding:12px 0!important;margin:0!important;max-width:100%;min-width:0}.monitor-output-settings.sectioned-monitor .settings-section-panel .card-title{font-size:14px!important;margin:0 0 10px!important}.monitor-output-settings.sectioned-monitor .settings-section-panel .appearance-card>.card-title, .monitor-output-settings.sectioned-monitor .output-card .card-title{display:none!important}
.monitor-output-settings.sectioned-monitor .monitor-output-head{display:block}.monitor-output-settings.sectioned-monitor .monitor-output-toggles{display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:0!important;width:100%}.monitor-output-settings.sectioned-monitor .monitor-output-toggles>.toggle-row{width:100%!important;min-height:46px;padding:8px 0!important;border-bottom:1px solid rgba(146,169,198,.12)}.monitor-output-settings.sectioned-monitor .monitor-visibility-choice{display:flex;justify-content:space-between;min-height:49px;white-space:normal;font-size:14px;gap:8px}.monitor-output-settings.sectioned-monitor .monitor-visibility-choice .dd{max-width:58%}.monitor-output-settings.sectioned-monitor .monitor-output-toggles .toggle-row .toggle-label{font-size:14px!important}.monitor-output-settings.sectioned-monitor .output-card>.seg{margin-top:10px}.monitor-output-settings.sectioned-monitor .monitor-preview-stage{height:210px!important;min-height:0!important;background:radial-gradient(ellipse at 60% 40%,color-mix(in srgb,var(--accent) 8%,#101c2b),#0b111a)!important;overflow:auto!important;border-radius:10px!important}.monitor-output-settings.sectioned-monitor .preview-anchor{min-width:0!important;max-width:100%}.monitor-output-settings.sectioned-monitor .preview-card{border-top:1px solid rgba(146,169,198,.15)!important}.monitor-output-settings.sectioned-monitor .monitor-select-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:9px}.monitor-output-settings.sectioned-monitor .monitor-select-grid label,.monitor-output-settings.sectioned-monitor .monitor-font-grid label{font-size:13px!important}.monitor-output-settings.sectioned-monitor .monitor-crosshair-choice,.monitor-output-settings.sectioned-monitor .monitor-underlay-label{font-size:14px!important}.monitor-output-settings.sectioned-monitor .monitor-slider-stack{display:grid!important;grid-template-columns:minmax(0,1fr)!important;gap:9px!important;margin-top:14px}.monitor-output-settings.sectioned-monitor .monitor-refinements{grid-column:1/-1}
.monitor-output-settings.sectioned-monitor .monitor-slider-stack{grid-template-columns:repeat(2,minmax(0,1fr))!important;column-gap:14px!important;row-gap:16px!important}
.monitor-output-settings.sectioned-monitor .monitor-font-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.monitor-output-settings.sectioned-monitor .monitor-refinements .slider{margin-top:12px}



.monitor-output-settings.sectioned-monitor .settings-section-heading p{display:none}
.monitor-output-settings.sectioned-monitor .monitor-field-total{justify-self:end}
</style>

<style scoped>
.monitor-header-layout .monitor-page-heading{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:16px;padding:3px 1px 0;margin:0;min-width:0}
.monitor-header-layout .monitor-page-heading h1{font-size:20px;line-height:1.2;margin:0;font-weight:650;white-space:nowrap}
.monitor-header-layout .monitor-page-heading :deep(.seg){width:100%;min-width:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.monitor-header-layout .monitor-page-heading :deep(.seg-btn){min-width:0;min-height:38px;font-size:14px;padding:7px 8px;white-space:nowrap}
.monitor-header-layout .output-card>.monitor-visibility-choice{min-height:49px;padding-top:8px;box-sizing:border-box}
</style>

<style scoped>
.monitor-header-layout .monitor-field-header-actions{display:flex;align-items:center;gap:7px;min-width:0;white-space:nowrap}
.monitor-header-layout .monitor-field-header-actions>button{min-height:34px;padding:6px 9px;border:1px solid var(--console-line);border-radius:7px;background:var(--console-surface-alt);color:var(--text);font:inherit;font-size:13px;font-weight:650;line-height:1.4;white-space:nowrap;cursor:pointer}
.monitor-header-layout .monitor-field-header-actions>.monitor-fields-reset{color:var(--danger);border-color:color-mix(in srgb,var(--danger) 50%,transparent);background:color-mix(in srgb,var(--danger) 12%,var(--bg-input))}
.monitor-header-layout .monitor-field-header-actions>.monitor-fields-hide.active{color:var(--accent);border-color:var(--accent);background:var(--accent-surface)}
.monitor-header-layout .monitor-field-header-actions>button:disabled{opacity:.45;cursor:default}
.monitor-header-layout .monitor-field-header-actions>button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.monitor-header-layout .monitor-field-header-actions .monitor-field-total{font-size:12px;font-variant-numeric:tabular-nums;color:var(--text-dim)}
</style>



<style scoped>
/* Template identity belongs above all monitor editing sections and stays visible while scrolling. */
.monitor-template-workspace{min-height:0;box-sizing:border-box}
.monitor-template-workspace :deep(.settings-sections){height:100%;min-height:0;display:flex;flex-direction:column;gap:10px}
.monitor-template-workspace :deep(.settings-sections-top){flex:0 0 auto;margin:0}
.monitor-template-workspace :deep(.settings-section-tabs){flex:0 0 auto;margin:0}
.monitor-template-workspace :deep(.settings-section-panel:not([hidden])){flex:1 1 0;min-height:0;overflow-y:auto;scrollbar-gutter:stable;overscroll-behavior:contain;scroll-padding:14px 0 28px}

.monitor-header-layout .monitor-template-context{display:grid;grid-template-columns:minmax(92px,.8fr) minmax(0,2fr);gap:12px;align-items:center;padding:10px 12px;border:1px solid var(--accent-border);border-radius:10px;background:var(--console-surface);margin:0;min-width:0}
.monitor-header-layout .monitor-template-current{display:flex;flex-direction:column;gap:3px;min-width:0}
.monitor-header-layout .monitor-template-current>span{font-size:12px;line-height:1.3;color:var(--text-dim)}
.monitor-header-layout .monitor-template-current>strong{font-size:17px;line-height:1.3;font-weight:700;color:var(--accent);white-space:nowrap}
.monitor-header-layout .monitor-template-choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;min-width:0}
.monitor-header-layout .monitor-template-choice{display:flex;align-items:center;justify-content:center;gap:6px;min-height:42px;padding:7px 8px;border:1px solid var(--console-line);border-radius:8px;background:var(--console-surface-alt);color:var(--text-dim);font:inherit;font-size:14px;font-weight:650;white-space:nowrap;cursor:pointer}
.monitor-header-layout .monitor-template-choice.active{border-color:var(--accent);background:var(--accent-surface);color:var(--accent)}
.monitor-header-layout .monitor-template-choice svg{width:16px;height:16px;flex:0 0 auto}
.monitor-header-layout .monitor-template-choice:disabled{opacity:.45;cursor:default}
.monitor-header-layout .monitor-template-choice:focus-visible,.monitor-header-layout .monitor-template-choice.focused{outline:2px solid var(--accent);outline-offset:2px}
.monitor-header-layout .monitor-template-context[aria-busy=true] .monitor-template-current{opacity:.7}
</style>

<style scoped>

/* Monitor workbench: retain the shared shell scale, widen the page, and scroll only the editor. */
.monitor-template-workspace :deep(.settings-section-workspace){display:grid!important;grid-template-columns:minmax(230px,.9fr) minmax(0,1.1fr);gap:14px;flex:1;min-height:0;overflow:hidden}
.monitor-template-workspace :deep(.settings-section-preview){display:flex;min-height:0;min-width:0}
.monitor-template-workspace :deep(.settings-section-editor){display:flex;flex-direction:column;min-height:0;min-width:0}
.monitor-template-workspace :deep(.settings-section-tabs){flex-shrink:0;margin:0 0 8px!important}
.monitor-template-workspace :deep(.settings-section-tabs button){font-size:14px!important;min-height:38px;padding:7px 4px}
.monitor-template-workspace :deep(.settings-section-panel:not([hidden])){flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;padding:12px!important;scroll-padding:10px}
.monitor-template-workspace .monitor-template-context{grid-template-columns:1fr 1fr;gap:14px;padding:10px 12px;margin-bottom:0}
.monitor-template-workspace .monitor-template-current{flex-direction:row;align-items:center;gap:12px}
.monitor-template-workspace .monitor-template-current strong{font-size:18px}
.monitor-live-preview{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0;padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--console-surface)}
.monitor-live-title{display:flex;align-items:center;justify-content:space-between;font-size:14px;color:var(--text-dim);gap:8px;margin-bottom:10px}
.monitor-live-title strong{color:var(--accent);font-size:15px}
.monitor-template-workspace .monitor-live-preview .monitor-preview-stage{display:flex;flex:1;min-height:100px!important;height:auto!important;max-height:none!important;padding:0!important;margin:0 0 10px!important;overflow:hidden!important;background:radial-gradient(ellipse at 30% 30%,color-mix(in srgb,var(--accent) 15%,#172738),#0a111b)!important}
.monitor-template-workspace .monitor-live-preview .monitor-preview-stage.monitor-preview-original{overflow:auto!important}
.monitor-preview-mode{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
.monitor-preview-mode button{font:inherit;font-size:14px;color:var(--text-dim);background:var(--bg-input);border:1px solid var(--border);border-radius:8px;min-height:36px;cursor:pointer}
.monitor-preview-mode button[aria-pressed=true]{color:var(--accent);border-color:var(--accent);background:var(--accent-surface)}
.monitor-live-preview .monitor-preview-controls{margin-top:8px}
.monitor-template-workspace .monitor-output-toggles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:100%}
.monitor-template-workspace .monitor-hardware-names{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}
.monitor-template-workspace .monitor-hardware-names :deep(.toggle-label){font-size:13px}
.monitor-template-workspace .monitor-font-grid{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:8px!important}
.monitor-template-workspace .monitor-slider-stack{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:10px!important}
.monitor-template-workspace .monitor-select-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important}
.monitor-template-workspace .monitor-select-grid>label:first-child{grid-column:1/-1}
@container monitor-output (max-width:700px){
  .monitor-template-workspace .monitor-select-grid>.monitor-image-underlay--top,
  .monitor-template-workspace .monitor-select-grid>.monitor-image-underlay--top+label{grid-column:1/-1}
}
.monitor-template-workspace .monitor-refinements{grid-column:1/-1}
.monitor-template-workspace :deep(.slider-header){font-size:13px}
.monitor-template-workspace :deep(.settings-section-heading p){display:none}
.monitor-template-workspace .monitor-fields-hide{white-space:normal}
@container monitor-output (max-width:620px){
 .monitor-template-workspace :deep(.settings-section-workspace){grid-template-columns:1fr}
 .monitor-template-workspace :deep(.settings-section-preview){display:none}
}

</style>

<style scoped>
.monitor-output-settings.monitor-template-workspace .monitor-output-toggles{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px!important}
</style>

<style scoped>
.monitor-template-workspace.monitor-output-settings{padding:0;gap:10px;font-size:16px}
.monitor-template-workspace.monitor-output-settings .monitor-page-heading{grid-template-columns:1fr minmax(300px,430px) auto;gap:14px;margin-bottom:10px}
.monitor-template-workspace.monitor-output-settings .monitor-page-heading h1{font-size:22px}
.monitor-template-workspace.monitor-output-settings .monitor-page-heading :deep(.seg-btn){font-size:16px;min-height:40px}
.monitor-editor-close{display:flex;align-items:center;justify-content:center;gap:8px;padding:0 16px;min-height:40px;border:1px solid color-mix(in srgb,var(--accent) 52%,transparent);border-radius:var(--radius-ctrl);background:transparent;color:var(--accent);font:inherit;cursor:pointer}
.monitor-back-key{display:grid;place-items:center;width:21px;height:21px;border:1px solid currentColor;border-radius:50%;font-size:13px;font-weight:700}
.monitor-template-workspace.monitor-output-settings :deep(.settings-section-workspace){grid-template-columns:minmax(300px,.8fr) minmax(0,1.2fr);gap:14px}
.monitor-template-workspace.monitor-output-settings :deep(.settings-section-tabs button){font-size:16px!important;min-height:40px}
.monitor-template-workspace.monitor-output-settings .monitor-template-choice{font-size:16px;min-height:40px}
.monitor-template-workspace.monitor-output-settings .monitor-template-current span{font-size:14px}
.monitor-template-workspace.monitor-output-settings .monitor-template-current strong{font-size:20px}
.monitor-template-workspace.monitor-output-settings .monitor-select-grid label,.monitor-template-workspace.monitor-output-settings .monitor-font-grid label{font-size:15px!important}
.monitor-template-workspace.monitor-output-settings :deep(.dd-trigger){font-size:15px;min-height:40px}
.monitor-template-workspace.monitor-output-settings :deep(.slider-label){font-size:14px}
.monitor-template-workspace.monitor-output-settings :deep(.slider-value){font-size:15px}
.monitor-template-workspace.monitor-output-settings .monitor-preview-mode button,.monitor-template-workspace.monitor-output-settings .monitor-drag-lock{font-size:15px;min-height:38px}
</style>

<style scoped>
.monitor-compact-heading{display:grid;grid-template-columns:minmax(240px,1fr) minmax(240px,360px) auto;gap:16px;align-items:center;min-height:42px;margin:0}
.monitor-compact-title{display:flex;align-items:center;gap:20px;min-width:0}
.monitor-compact-title h1{font-size:22px;line-height:1.2;white-space:nowrap;margin:0;font-weight:700}
.monitor-compact-title>span{font-size:13px;color:var(--text-dim);white-space:nowrap;display:flex;gap:7px;align-items:center}
.monitor-compact-title strong{font-size:15px;color:var(--accent)}
.monitor-compact-templates{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.monitor-compact-templates .monitor-template-choice{justify-content:center;gap:8px;min-height:38px;font-size:15px}
.monitor-template-workspace :deep(.settings-sections-top){margin-bottom:12px!important}
.monitor-live-title small{font-size:12px;color:var(--text-dim)}
.monitor-template-workspace :deep(.settings-section-heading>span){display:none}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-heading){display:none}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-workspace){grid-template-columns:minmax(310px,.72fr) minmax(0,1.28fr)!important}
.monitor-template-workspace[data-editor-variant=b] :deep(.settings-section-workspace){grid-template-columns:minmax(0,1fr)!important;grid-template-rows:180px minmax(0,1fr);gap:12px}
.monitor-template-workspace[data-editor-variant=b] .monitor-live-preview{display:grid;grid-template-columns:minmax(0,1fr) 220px;grid-template-rows:20px 1fr 40px;gap:8px 12px;padding:10px}
.monitor-template-workspace[data-editor-variant=b] .monitor-live-title{grid-column:1/-1;grid-row:1;margin:0}
.monitor-template-workspace[data-editor-variant=b] .monitor-live-preview .monitor-preview-stage{grid-column:1;grid-row:2/4;margin:0!important;min-height:0!important}
.monitor-template-workspace[data-editor-variant=b] .monitor-preview-mode{grid-column:2;grid-row:2;align-self:center}
.monitor-template-workspace[data-editor-variant=b] .monitor-preview-controls{grid-column:2;grid-row:3;margin:0}
.monitor-template-workspace[data-editor-variant=b] :deep(.settings-section-heading){display:none}
.monitor-template-workspace[data-editor-variant=b] .monitor-select-grid,.monitor-template-workspace[data-editor-variant=b] .monitor-font-grid,.monitor-template-workspace[data-editor-variant=b] .monitor-slider-stack{grid-template-columns:repeat(4,minmax(0,1fr))!important}
.monitor-template-workspace[data-editor-variant=c] :deep(.settings-section-workspace){grid-template-columns:minmax(0,1fr) minmax(280px,.82fr) minmax(0,1.05fr)!important;grid-template-rows:124px minmax(0,1fr);gap:12px}
.monitor-template-workspace[data-editor-variant=c] :deep(.settings-section-preview){grid-column:2;grid-row:1/3}
.monitor-template-workspace[data-editor-variant=c] :deep(.settings-section-editor){display:contents!important}
.monitor-template-workspace[data-editor-variant=c] :deep(.settings-section-tabs){display:none!important}
.monitor-template-workspace[data-editor-variant=c] :deep(.settings-section-basics){grid-column:1;grid-row:1;min-height:0;overflow:auto;padding:6px 12px;border:1px solid var(--border);border-radius:12px;background:var(--console-surface)}
.monitor-template-workspace[data-editor-variant=c] :deep(.settings-section-panel[aria-label$="外观"]){grid-column:1;grid-row:2}
.monitor-template-workspace[data-editor-variant=c] :deep(.settings-section-panel[aria-label$="显示数据"]){grid-column:3;grid-row:1/3}
.monitor-template-workspace[data-editor-variant=c] .monitor-output-toggles :deep(.toggle-label){font-size:14px!important}
.monitor-template-workspace[data-editor-variant=c] .output-card{padding:0!important}
.monitor-template-workspace[data-editor-variant=c] .monitor-visibility-choice{margin:0;min-height:40px}
.monitor-template-workspace[data-editor-variant=c] .monitor-field-header-actions{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px}
.monitor-template-workspace[data-editor-variant=c] .monitor-fields-hide{font-size:12px!important;padding:5px!important}
</style>

<style scoped>
.monitor-template-workspace[data-editor-variant=b] .appearance-card{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px;align-items:start}
.monitor-template-workspace[data-editor-variant=b] .monitor-select-grid{grid-column:1;grid-row:1;grid-template-columns:repeat(2,minmax(0,1fr))!important;margin:0!important}
.monitor-template-workspace[data-editor-variant=b] .monitor-font-grid{grid-column:2;grid-row:1;grid-template-columns:repeat(2,minmax(0,1fr))!important;margin:0!important}
.monitor-template-workspace[data-editor-variant=b] .monitor-crosshair-choice{grid-column:1;grid-row:2;min-height:40px;margin:0!important}
.monitor-template-workspace[data-editor-variant=b] .monitor-fps-emphasis{grid-column:2;grid-row:2;margin:0!important;min-height:40px;display:flex;align-items:center}
.monitor-template-workspace[data-editor-variant=b] .monitor-hardware-names{grid-column:1/-1;grid-row:3;margin:0!important}
.monitor-template-workspace[data-editor-variant=b] .monitor-slider-stack{grid-column:1/-1;grid-row:4;margin:0!important;grid-template-columns:repeat(4,minmax(0,1fr))!important}
</style>

<style scoped>
.monitor-template-workspace:not([data-editor-variant=b]) .monitor-live-title{order:0}
.monitor-template-workspace:not([data-editor-variant=b]) .monitor-preview-mode{order:1;margin-bottom:8px}
.monitor-template-workspace:not([data-editor-variant=b]) .monitor-preview-controls{order:2;margin:0 0 10px}
.monitor-template-workspace:not([data-editor-variant=b]) .monitor-live-preview .monitor-preview-stage{order:3;margin:0!important}
</style>

<style scoped>
/* A: all navigation and basic controls belong to the preview side. */
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-sections-top){margin-bottom:0!important;flex-shrink:0}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-workspace){grid-template-columns:minmax(340px,.66fr) minmax(0,1.34fr)!important;gap:12px!important}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-preview){display:flex;flex-direction:column;gap:10px;min-height:0;min-width:0}
.monitor-template-workspace[data-editor-variant=a] .monitor-compact-heading{grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto auto;gap:8px 12px;min-height:0;padding:0 1px}
.monitor-template-workspace[data-editor-variant=a] .monitor-compact-title{grid-column:1;grid-row:1;display:flex;flex-direction:column;align-items:flex-start;gap:4px}
.monitor-template-workspace[data-editor-variant=a] .monitor-compact-title h1{font-size:20px}
.monitor-template-workspace[data-editor-variant=a] .monitor-compact-title>span{font-size:13px}
.monitor-template-workspace[data-editor-variant=a] .monitor-compact-title strong{font-size:14px}
.monitor-template-workspace[data-editor-variant=a] .monitor-editor-close{grid-column:2;grid-row:1;min-height:36px;font-size:14px;padding:0 12px}
.monitor-template-workspace[data-editor-variant=a] .monitor-compact-templates{grid-column:1/-1;grid-row:2;gap:8px}
.monitor-template-workspace[data-editor-variant=a] .monitor-compact-templates .monitor-template-choice{min-height:36px;font-size:15px;padding:6px 10px}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-basics){flex-shrink:0;min-width:0;padding:8px 10px;border:1px solid var(--border);border-radius:10px;background:var(--console-surface)}
.monitor-template-workspace[data-editor-variant=a] .output-card{padding:0!important;margin:0!important;border:0!important;box-shadow:none!important;background:transparent!important}
.monitor-template-workspace[data-editor-variant=a] .output-card>.monitor-output-head>.card-title{display:none!important}
.monitor-template-workspace[data-editor-variant=a] .monitor-output-head{margin:0 0 5px!important}
.monitor-template-workspace[data-editor-variant=a] .monitor-output-toggles>.toggle-row{min-height:36px!important;padding:4px 0!important;border:0!important}
.monitor-template-workspace[data-editor-variant=a] .monitor-output-toggles :deep(.toggle-label){font-size:14px!important}
.monitor-template-workspace[data-editor-variant=a] .monitor-visibility-choice{min-height:36px!important;margin:0!important;font-size:14px}
.monitor-template-workspace[data-editor-variant=a] .monitor-visibility-choice :deep(.dd-trigger){min-height:36px;font-size:14px}
.monitor-template-workspace[data-editor-variant=a] .monitor-live-preview{padding:10px;gap:0;min-height:160px}
.monitor-template-workspace[data-editor-variant=a] .monitor-live-title{margin-bottom:8px}
.monitor-template-workspace[data-editor-variant=a] .monitor-preview-mode button,.monitor-template-workspace[data-editor-variant=a] .monitor-drag-lock{min-height:34px;font-size:14px}
.monitor-template-workspace[data-editor-variant=a] .monitor-preview-mode{margin-bottom:7px}
.monitor-template-workspace[data-editor-variant=a] .monitor-preview-controls{margin-bottom:8px}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-tabs){margin-bottom:8px!important;gap:7px}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-tabs button){min-height:38px;font-size:15px!important}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-panel:not([hidden])){padding:10px!important}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-heading:has(.settings-section-actions)){display:flex!important;min-height:34px;align-items:center;padding-bottom:8px;margin-bottom:8px}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-heading:has(.settings-section-actions)>div:first-child){display:none}
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-actions){width:100%}
.monitor-template-workspace[data-editor-variant=a] .monitor-field-header-actions{width:100%;justify-content:flex-end}
.monitor-template-workspace[data-editor-variant=a] .appearance-card{padding:6px 0!important}
.monitor-template-workspace[data-editor-variant=a] .monitor-slider-stack{gap:8px!important;margin-top:10px!important}
.monitor-template-workspace[data-editor-variant=a] :deep(.dd-trigger){min-height:36px}
</style>

<style scoped>
/* Always expose fine appearance controls; keep data categories within one viewport. */
.monitor-template-workspace[data-editor-variant=a] .monitor-refinements{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 8px;align-items:start;padding-top:3px}
.monitor-template-workspace[data-editor-variant=a] .monitor-refinements-title{grid-column:1/-1;margin:0;color:var(--text-dim);font-size:14px;font-weight:500}
.monitor-template-workspace[data-editor-variant=a] .monitor-refinements :deep(.slider){margin-top:0!important;padding:2px 0}
.monitor-template-workspace[data-editor-variant=a] .monitor-refinements :deep(.slider-head){margin-bottom:5px}
</style>



<style scoped>
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-bank-actions){flex-shrink:0;min-width:0;border:1px solid var(--border);border-radius:10px;padding:6px 8px;background:var(--console-surface)}
.monitor-template-workspace[data-editor-variant=a] .monitor-field-header-actions{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:7px;align-items:center}
.monitor-template-workspace[data-editor-variant=a] .monitor-fields-reset,.monitor-template-workspace[data-editor-variant=a] .monitor-fields-hide{font-size:14px!important;min-height:32px!important;padding:5px 8px!important;white-space:nowrap}
.monitor-template-workspace[data-editor-variant=a] .monitor-field-total{font-size:13px}
</style>



<style scoped>
.monitor-template-workspace[data-editor-variant=a] :deep(.settings-section-panel:not([hidden])[aria-label$="显示数据"]){display:flex;flex-direction:column;min-height:0}
</style>

<style scoped>
.monitor-data-editor{display:grid;gap:10px;min-width:0;padding:3px 1px;container-type:inline-size}
.monitor-data-levels{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}
.monitor-metric-grid{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:9px 0}
.monitor-metric-region{--metric-color:var(--accent);--metric-span:5;--metric-columns:2;display:grid;grid-column:span var(--metric-span);align-content:start;gap:4px;min-width:0}
.monitor-metric-region[data-metric-group="帧率"]{--metric-span:6;--metric-columns:3}
.monitor-metric-region[data-metric-group="TDP"]{--metric-span:4;--metric-color:#ec8491}
.monitor-metric-region[data-metric-group="CPU"]{--metric-color:#5dce98}
.monitor-metric-region[data-metric-group="GPU"]{--metric-color:#e9c46c}
.monitor-metric-region[data-metric-group="内存"]{--metric-span:10;--metric-columns:5;--metric-color:#b7a8ee}
.monitor-metric-region[data-metric-group="读写"]{--metric-span:4;--metric-color:#72c9d7}
.monitor-metric-region[data-metric-group="电池"]{--metric-span:6;--metric-columns:3;--metric-color:#f29c63}
.monitor-metric-region:is([data-metric-group="TDP"],[data-metric-group="GPU"],[data-metric-group="电池"]){margin-inline-start:12px}
.monitor-metric-region-label{display:flex;align-items:center;gap:7px;color:var(--metric-color);font-size:12px;font-weight:650;line-height:17px}
.monitor-metric-region-label::after{content:'';flex:1;border-top:1px solid color-mix(in srgb,var(--metric-color) 30%,var(--console-line))}
.monitor-metric-region-chips{display:grid;grid-template-columns:repeat(var(--metric-columns),minmax(0,1fr));gap:5px}
.monitor-data-level,.monitor-metric-chip{box-sizing:border-box;min-width:0;border:1px solid var(--console-line);background:var(--console-surface-alt);color:var(--text-dim);font:inherit;cursor:pointer}
.monitor-data-level{display:flex;align-items:center;justify-content:center;gap:7px;min-height:37px;padding:4px;border-radius:8px;font-size:14px;font-weight:650}
.monitor-level-number{display:grid;place-items:center;flex:none;width:20px;height:20px;border-radius:5px;background:color-mix(in srgb,var(--text) 9%,transparent);font-size:12px;font-variant-numeric:tabular-nums}
.monitor-data-level[aria-pressed=true]{border-color:var(--accent);background:var(--accent-surface);color:var(--text)}
.monitor-data-level[aria-pressed=true] .monitor-level-number{background:var(--accent);color:#071421}
.monitor-metric-chip{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:2px;min-height:33px;padding:4px 5px;border-inline-start:3px solid var(--metric-color);border-radius:7px;text-align:start;font-size:14px;line-height:1.25}
.monitor-metric-chip span:first-child{overflow-wrap:anywhere}
.monitor-metric-chip[aria-checked=true]{border-color:color-mix(in srgb,var(--accent) 80%,var(--console-line));border-inline-start-color:var(--metric-color);background:color-mix(in srgb,var(--accent) 19%,var(--console-surface-alt));color:var(--text)}
.monitor-metric-check{width:12px;height:12px;visibility:hidden;color:var(--accent)}
.monitor-metric-chip[aria-checked=true] .monitor-metric-check{visibility:visible}
.monitor-data-level:hover:not([aria-disabled=true]),.monitor-metric-chip:hover:not([aria-disabled=true]){border-color:var(--accent)}
.monitor-metric-chip:hover:not([aria-disabled=true]){border-inline-start-color:var(--metric-color)}
.monitor-data-level:focus-visible,.monitor-metric-chip:focus-visible{outline:2px solid var(--text);outline-offset:-2px}
.monitor-data-level[aria-disabled=true],.monitor-metric-chip[aria-disabled=true]{cursor:default}
.monitor-scale-editor{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);align-items:end;gap:12px;padding-top:8px;border-top:1px solid var(--console-line)}
@container (max-width:560px){
  .monitor-metric-grid{grid-template-columns:minmax(0,1fr)}
  .monitor-metric-grid .monitor-metric-region{grid-column:auto;margin-inline-start:0}
  .monitor-metric-region-chips{grid-template-columns:repeat(3,minmax(0,1fr))}
  .monitor-metric-region[data-metric-group="TDP"] .monitor-metric-region-chips{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container (max-width:375px){.monitor-metric-region-chips{grid-template-columns:repeat(2,minmax(0,1fr))}.monitor-scale-editor{grid-template-columns:minmax(0,1fr)}}

.monitor-overview{display:flex;flex-direction:column;gap:10px;min-height:0;min-width:0;box-sizing:border-box}
.monitor-overview-output,.monitor-overview-preview{min-width:0;background:var(--console-surface);border:1px solid var(--console-line);border-radius:12px;padding:12px;backdrop-filter:none}
.monitor-overview-output{flex:0 0 auto}
.monitor-overview .monitor-overview-heading{display:flex;align-items:center;gap:7px;margin:0 0 10px;padding-bottom:10px;border-bottom:1px solid var(--console-line);font-size:16px}
.monitor-overview-heading .inline-icon{color:var(--accent)}
.monitor-overview-controls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:8px 0;container-type:inline-size}
.monitor-overview-controls :deep(.toggle-row){border:0!important;padding:6px 0!important}
/* Keep all three gamepad columns. Move labels above switches when a row is tight. */
.monitor-output-toggles { container-type:inline-size }
@container (max-width: 500px) {
 :is(.monitor-overview-controls,.monitor-output-toggles) :deep(.toggle-row) {
   flex-direction:column; justify-content:center; gap:4px; padding-block:2px!important;
 }
 :is(.monitor-overview-controls,.monitor-output-toggles) :deep(.toggle-text) {
   flex:none; text-align:center;
 }
}
.monitor-hw-settings{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:end;margin:8px 0 12px}
.monitor-hw-settings:has(.monitor-hw-saving-status){grid-template-columns:minmax(min(154px,56%),1fr) minmax(0,1fr)}
.monitor-hw-settings label{display:grid;gap:6px;min-width:0}
.monitor-hw-settings label :deep(.dd){width:100%;min-width:0}
.monitor-hw-saving{display:flex;align-items:center;min-width:0;min-height:44px}
.monitor-hw-saving :deep(.toggle-row){width:100%;border:0;padding:0}
.monitor-hw-saving-status{margin-left:auto;font-size:14px;color:var(--text-dim)}
.monitor-hw-actions{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}
.monitor-gamepad-scale{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,clamp(124px,32%,190px));align-items:center;gap:12px;min-width:0;margin:8px 0 12px}
.monitor-gamepad-appearance{display:grid;grid-template-columns:max-content minmax(0,1fr);align-items:center;align-self:end;gap:8px;min-width:0;font-size:14px}
.monitor-overview-visibility{display:grid;grid-template-columns:max-content minmax(0,1fr);align-items:center;gap:12px;min-width:0;margin-top:4px;font-size:14px}
.monitor-overview-visibility>span{white-space:nowrap}
.monitor-overview-visibility :deep(.dd){width:100%;min-width:0}
.monitor-overview-editor-bar{flex:0 0 auto;display:grid;grid-template-columns:minmax(0,1fr) 204px;align-items:stretch;gap:10px;min-width:0}
.monitor-overview-entry{display:flex;align-items:center;gap:8px;min-width:0;width:100%;min-height:62px;text-align:left;border:1px solid color-mix(in srgb,var(--accent) 65%,transparent);border-radius:10px;padding:8px 10px;background:var(--accent-surface);color:var(--text);font:inherit;cursor:pointer}
.monitor-overview-template-switch{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;align-items:stretch;min-width:0;padding:3px;border-radius:14px;background:color-mix(in srgb,var(--bg-panel) 86%,var(--console-surface-alt));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--text) 5%,transparent)}
.monitor-overview-template{min-width:0;min-height:54px;border:1px solid transparent;border-radius:11px!important;padding:6px;color:var(--text-dim);background:transparent;font:inherit;font-size:14px;font-weight:650;white-space:nowrap;cursor:pointer}
.monitor-overview-template.active{border-color:color-mix(in srgb,var(--accent) 70%,transparent);color:var(--accent);background:color-mix(in srgb,var(--accent) 17%,var(--bg-panel))}
.monitor-overview-template:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.monitor-overview-template:disabled{opacity:.5;cursor:default}
.monitor-overview-entry>span{display:grid;gap:3px;min-width:0}
.monitor-overview-entry strong{font-size:16px;line-height:1.35}
.monitor-overview-entry small{font-size:14px;color:var(--text-dim);line-height:1.4}
.monitor-overview-entry>.inline-icon{flex:none;color:var(--accent)}
.monitor-overview-entry:focus-visible,.monitor-overview-lock:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.monitor-overview-entry:disabled,.monitor-overview-lock:disabled{opacity:.5;cursor:default}
.monitor-overview-preview{flex:1 1 0;min-height:130px;display:flex;flex-direction:column;gap:8px;overflow:hidden}
.monitor-overview-preview-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:0 0 auto;min-width:0}
.monitor-overview-preview-heading>strong{font-size:14px;white-space:nowrap}
.monitor-overview-lock{flex:0 0 auto;display:flex;align-items:center;justify-content:center;gap:7px;width:100%;border:1px solid var(--console-line);border-radius:8px;min-height:32px;padding:5px 8px;background:var(--console-surface-alt);color:var(--text-dim);font:inherit;font-size:14px;cursor:pointer;white-space:nowrap}
.monitor-overview-lock .inline-icon{color:var(--accent)}
.monitor-overview-lock[aria-pressed=true]{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 50%,transparent)}
.monitor-overview-preview-canvas{flex:1;min-height:0;min-width:0;overflow:hidden;border-radius:8px;background:color-mix(in srgb,var(--bg-panel) 56%,transparent)}
.monitor-overview-rtss{margin-top:12px}
.monitor-overview-rtss h3{font-size:16px}
.monitor-overview-rtss :deep(.slider){margin-top:14px}
.monitor-overview-error{margin:8px 0 0;color:var(--danger);font-size:13px;overflow-wrap:anywhere}
.monitor-top-choices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:10px;margin-top:6px}
.monitor-overview .monitor-top-choices>label,.monitor-output-settings.sectioned-monitor .monitor-top-choices>label{display:grid;grid-template-columns:minmax(0,1fr);align-items:center;gap:5px;margin:0;min-width:0;min-height:0;font-size:14px;white-space:normal}
.monitor-top-choices>label>span{display:flex;align-items:center;min-height:24px;white-space:nowrap}
.monitor-overview .monitor-top-choices :deep(.dd),.monitor-output-settings.sectioned-monitor .monitor-top-choices :deep(.dd){width:100%;max-width:none;min-width:0}
</style>


<style scoped>

.mhome,.mwing,.box,.cats,.items{display:flex;flex-direction:column;gap:11px;font-size:15px;color:var(--text)}
:global(#ymcc-game-dock:has(.mwing)){display:block!important}
.mwing{height:100%;zoom:var(--drawer-scale);background:#101720;border:1px solid #2b3643;padding:15px;box-sizing:border-box;overflow:auto}
.bar,.pair,.pick{display:grid;align-items:center;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.bar{grid-template-columns:auto 1fr;gap:20px}
.bar strong,.bar small{justify-self:end;color:var(--accent)}
.mwing>.bar b{font-size:20px}
.box{padding:14px;background:var(--console-surface-alt,#17212c);border:1px solid var(--console-line);border-radius:10px}
.mhome label,.mwing label{display:grid;gap:6px;min-width:0;font-size:14px;font-weight:600}
.entry,.foot button,.pick button{display:flex;align-items:center;justify-content:space-between;gap:10px;background:#192432;border:1px solid #303e4d;color:var(--text);font:inherit;font-weight:600;padding:10px 14px;border-radius:8px;cursor:pointer}
.entry{justify-content:flex-start;text-align:left;height:75px;font-size:16px}
.entry svg{width:24px;stroke:var(--accent);stroke-width:1.8;fill:none}
.mhome small,.mwing small{display:block;color:var(--text-dim);font-size:13px;font-weight:500}
.entry small{margin-top:4px}
.mwing button.lit,.mwing button:hover,.mhome button:hover,.items button[aria-pressed=true]{border-color:var(--accent);background:#123754}
.grow{flex:1;justify-content:space-evenly;min-height:0}
.grow :deep(.slider){margin:0;padding:0}
.pick{grid-template-columns:117px 1fr;align-items:stretch}
.cats,.items{min-height:0;gap:6px;overflow:auto}
.cats button{flex:1}
.items button{min-height:41px}
.items i{width:19px;height:19px;border:1px solid #556579;border-radius:5px;font-style:normal;line-height:17px}
.items button[aria-pressed=true] i{background:var(--accent);color:#051824}
.foot button{justify-content:center;font-size:14px}
em{font-style:normal;background:#fa4753;color:white;border-radius:50%;width:21px;line-height:21px}
.mhome{gap:14px}
.mhome .monitor-masters{grid-template-columns:minmax(0,.91fr) minmax(0,1.09fr);gap:16px}
.mhome :deep(.monitor-masters .toggle-label){font-size:15px;font-weight:700}
.mhome :deep(.monitor-rtss-block .toggle-label){font-size:14px}
.mhome .box{gap:12px}
.mhome .monitor-options{grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr) minmax(0,1fr)}
.mhome .monitor-options :deep(.dd-trigger){padding-inline:9px;gap:5px}
.mhome:lang(en) .monitor-masters{grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)}
.mhome:lang(en) .monitor-options{grid-template-columns:minmax(0,1.2fr) minmax(0,.87fr) minmax(0,1fr)}
.mhome .hwbox{display:flex;gap:10px;align-items:stretch;margin:0}
.hw-buttons button{white-space:nowrap;height:56px;display:flex;align-items:center;justify-content:center;gap:8px;background:#192432;border:1px solid #303e4d;color:var(--text);border-radius:8px;font:inherit;font-weight:600;cursor:pointer}
.hw-buttons .hw-data[aria-checked=true]{background:#10344f;border-color:#1875ad}
.hw-buttons .hw-start:disabled,.poll.offline{filter:grayscale(1);opacity:.52;cursor:default}
.hw-buttons svg{width:18px;height:18px;stroke:var(--accent);stroke-width:1.8;fill:none;stroke-linejoin:round}
.hw-buttons button:disabled{opacity:.55}
.mhome .monitor-switches{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.monitor-switches :deep(.toggle-row){padding:0;gap:5px;min-width:0;border:0}
.monitor-switches :deep(.toggle-row:lang(en)){flex-direction:column;align-items:center}
.mhome :deep(.monitor-toggle),.mwing :deep(.monitor-toggle){min-height:34px}
.mwing .box.grow{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:1fr;align-items:center;gap:6px 20px}
.box.grow :deep(.slider:first-child){grid-column:1/-1}
.box.grow :deep(.slider){min-width:0}
.mwing .items:has(button:nth-child(8)){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-content:start}
.items:has(button:nth-child(8)) button{font-size:13px;padding:6px;gap:2px;min-height:49px}
.items i{flex:none}

.fonts label:first-child{grid-column:1/-1}
.mhome{gap:10px}

.links{position:relative;gap:0;background:var(--console-surface-alt,#17212c);border:1px solid #334254;border-radius:11px;margin-top:-3px}
.links:not(:has(.lit))::after{content:'';position:absolute;left:50%;top:0;height:100%;width:1px;background:#3b5066;pointer-events:none}
.links .entry{background:transparent;border:0;border-radius:10px 0 0 10px;height:68px}
.mhome .links > button.entry:first-child{border-radius:10px 0 0 10px!important}
.mhome .links > button.entry:last-child{border-radius:0 10px 10px 0!important}
.links .entry:hover{background:#203043}
.links .entry.lit{background:#10344f;box-shadow:inset 0 0 0 1px var(--accent)}
.links .entry.lit small{color:#a5cde6}

.stylepick{grid-template-columns:1fr 2fr}
.dense{gap:8px;padding:12px}
.allmetrics{display:flex;flex-direction:column;justify-content:space-between;flex:1}
.region{display:grid;grid-template-columns:43px 1fr;align-items:center}
.region b{color:#a2b7ce;font-size:14px}
.chips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.chips button{border:1px solid #303c4c;border-radius:6px;background:#1b2532;color:#bac7d7;font-weight:500;font-family:inherit;font-size:13px;height:30px;padding:0 4px;display:flex;align-items:center;justify-content:space-between;white-space:nowrap;cursor:pointer}
.chips i{font-style:normal;opacity:0}
.chips button[aria-checked=true]{background:#12344e;color:#fff;border-color:#1679b4}
.chips button[aria-checked=true] i{opacity:1;color:#4dbcff}
.chips button:hover{border-color:#9cdeff}
.scaleBox{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:end;border-top:1px solid #304051;padding:8px 2px}
.scaleBox .bar{display:grid;grid-template-columns:1fr;gap:4px;font-size:13px}
.scaleBox :deep(.slider){margin:0;padding:0}

.mhome .pair.cpu-alerts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0;border:1px solid var(--console-line);border-radius:10px;background:var(--console-surface-alt,#17212c)}
.cpu-alerts .cpu-entry,.cpu-alerts .cpu-limit :deep(.dd-trigger){
 display:flex;align-items:center;justify-content:flex-start;gap:6px;min-width:0;width:100%;height:38px;
 padding:0 9px;border:0;background:transparent;color:var(--text);font-size:14px;font-weight:600;text-align:left;cursor:pointer
}
.cpu-alerts .cpu-entry{border-radius:9px 0 0 9px}
.cpu-alerts .cpu-limit{min-width:0;border-left:1px solid var(--console-line)}
.cpu-alerts .cpu-limit :deep(.dd-trigger){border-radius:0 9px 9px 0}
.cpu-alerts svg{width:18px;height:18px;flex:none;fill:none;stroke:var(--accent);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.cpu-alerts span{display:flex;flex:1;align-items:center;justify-content:center;gap:8px;min-width:0;white-space:nowrap;line-height:1.35}
.cpu-alerts small{font-size:13px;font-weight:500;color:var(--text-dim);margin:0}
.cpu-alerts .enabled small{color:var(--accent)}
.cpu-alerts .cpu-limit :deep(.dd-caret){margin:0;flex:none;width:18px}
.cpu-alerts .cpu-entry:hover,.cpu-alerts .cpu-limit :deep(.dd-trigger:hover){background:#203043}
.poll{align-items:stretch}
.poll :deep(.dd-trigger){position:relative;padding-inline:28px}
.poll :deep(.dd-value){justify-content:safe center}
.poll :deep(.dd-caret){position:absolute;right:var(--btn-px)}
.poll label{grid-template-rows:auto 1fr}
.mhome .eco{display:flex;align-items:center;justify-content:center;gap:7px;border-radius:8px;border:1px solid #3c4959;background:#18212d;color:#b1c0cf;font:inherit;cursor:pointer;padding:0}
.eco svg{width:17px;height:17px;stroke:currentColor;stroke-width:1.8;fill:none;stroke-linecap:round;stroke-linejoin:round}
.mhome .eco[aria-pressed=true]{background:#10344f;color:var(--accent);border-color:var(--accent)}
.mhome .eco:hover{filter:brightness(1.18)}

.mwing.floating{position:fixed;inset:0;z-index:1100;zoom:1}
.mwing .fonts:has(.action-btn) label:first-child{grid-column:auto}
.mwing .box.grow{min-height:275px}
.mwing .allmetrics{min-height:max-content;gap:5px}
.mwing .chips button{min-width:0;overflow:hidden}
.mwing .chips button:lang(en){font-size:11px;white-space:normal;line-height:1.05}
.mwing .foot button{min-width:0}
.mhome .monitor-hw-saving{display:grid;gap:6px;grid-template-columns:1fr}
</style>
