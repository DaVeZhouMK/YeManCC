<script lang="ts">
// Renderer-session preference; ordinary component remounts retain it.
let mutedThisSession = false;
</script>
<script setup lang="ts">
import { captureKeyFeedbackAction, captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, feedbackOnChange, feedbackOnSwitch, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import BootModePreview from './BootModePreview.vue';
import { normalizeMonitorAlerts } from '@/bridge/monitorHudModel';
import { readMonitorHudVisibility } from '@/bridge/monitorHudVisibility';
import '@/styles/bootModeGlow.css';
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import InlineIcon from './InlineIcon.vue';
import { dialog as filePicker } from '@/bridge/api';
import { captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
import CommonStartupApps from './CommonStartupApps.vue';
import { STEAM_ADDONS } from '@/bridge/yeman';
import BootModeWorkbench from './BootModeWorkbench.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { hasStoredBootOverview, BOOT_MODE_IDS, BOOT_MODE_LABELS, BootSettingsVersionError, cloneBootValue, resolveBootMode, type BootConfig, type BootModeDocument, type BootModeSnapshot, type BootModeId, type BootModeCategory, type BootDeviceCapabilities } from '@/bridge/bootModeModel';
import { loadBootModes, readBootModeSupport, saveBootModes, chooseBootMode, bootModeConnections, addBootSharedApplication, type BootModeReceipt, type BootModeInitialSource } from '@/bridge/bootModes';

const documentState = ref<BootModeDocument | null>(null), baseline = ref<BootModeSnapshot>();
const selected = ref<BootModeId>('global'), support = ref<BootDeviceCapabilities>({});
const apps = ref<Array<{ name: string; path: string }>>([]);
const editor = ref(false), editorMounted = ref(false), retainedDirty = ref(false);
const panel = ref<HTMLElement | null>(null), requiresCapture = ref(false);
let selectedByUser = false;
let documentInitialSource: BootModeInitialSource | undefined, editorInitialSource: BootModeInitialSource | undefined;
const busy = ref(false), reloadAvailable = ref(false), editorError = ref(''), saveReceipt = ref(0);
const incompatible = ref(false);
const retryHint = computed(() => incompatible.value ? '配置版本不兼容，原文件已保留。请使用匹配版本或恢复兼容配置后重新读取。' : undefined);
const retryingOverview = ref(false);
let overviewActivation = 0;
const connections = ref<Array<{ label: string; connected: boolean; detail?: string }> | null>(null);
const mute = ref(false);
type BootSelection = { id: BootModeId; document: BootModeDocument; source?: BootModeInitialSource; capture: boolean };
let pendingSelection: BootSelection | undefined;
// Only preflight reads can be abandoned. A dispatched save still owns busy.
let checkingSelection: BootSelection | undefined;
const addedApp = ref('');
const commonError = ref('');
async function saveCommon(module: 'audioOptimization' | 'softwareLaunch', value: BootConfig, confirmTiming = false) {
  const source = documentState.value;
  if (!source || busy.value || editorMounted.value || incompatible.value || !panelActive || disposed || modalOpen.value) return false;
  const copy = cloneBootValue(source);
  copy.global[module] = cloneBootValue(value);
  // Editing a list must never re-enable a legacy launch schedule.
  if (module === 'audioOptimization' || confirmTiming)
    copy.unresolvedGlobal = copy.unresolvedGlobal?.filter(key=>key!==module);
  if (!copy.unresolvedGlobal?.length) delete copy.unresolvedGlobal;
  busy.value = true;
  commonError.value = '';
  try {
    const saved = await saveBootModes(copy, source.revision, documentInitialSource, source);
    if (disposed) return false;
    documentState.value = saved;
    requiresCapture.value = !hasStoredBootOverview(saved);
    documentInitialSource = undefined;
    if (module === 'audioOptimization') window.dispatchEvent(new Event('boot-audio:changed'));
    return true;
  } catch (error) {
    commonError.value = message(error);
    overviewError('保存通用启动项失败',error);
    return false;
  } finally { if (!disposed) busy.value = false; }
}
const appDialog = ref(false), appName = ref(''), appPath = ref(''), dialogError = ref('');
const dialog = ref<HTMLElement | null>(null);
const modalOpen = computed(() => !!connections.value || appDialog.value);
const noticeFeedback = createPopupKeyFeedback();
let noticeOrigin: KeyFeedbackScope | null = null;
let noticeOpener: HTMLElement | null = null;
const snapshot = computed(() => !incompatible.value && documentState.value ? resolveBootMode(documentState.value, selected.value) : null);
const compactNames = {global:'全局', xbox:'Xbox', steam:'Steam 大屏', 'xbox-steam':'Steam · Xbox全屏'};
const personaLabels: Record<string, string> = { disabled: '关闭', elite: 'Xbox', steamdeck: 'SteamDeck', 'dualsense-edge': 'PS5' };
const mouseLabels: Record<string, string> = { off: '关闭', auto: '自动', ymcc: 'YMCC 鼠标', microsoft: 'YMCC 鼠标', joyxoff: 'JoyXoff', steamdeck: 'SteamDeck 鼠标' };
let disposed = false, returnFocus: HTMLElement | null = null;
let panelActive = true, noticeEpoch = 0;
let editorSupportEpoch = 0;
const editorSupportReads = new Map<BootModeCategory, Promise<BootDeviceCapabilities>>();
async function readEditorCategory(category: BootModeCategory) {
  if (disposed || !editorMounted.value) return;
  const epoch = editorSupportEpoch;
  if (editorSupportReads.has(category)) return;
  const request = readBootModeSupport(category);
  editorSupportReads.set(category, request);
  try {
    const value = await request;
    if (disposed || !editorMounted.value || epoch !== editorSupportEpoch) return;
    support.value = { ...support.value, ...value };
    // CPU probes resolve to unknown during a power transition, not a rejected
    // promise. Retry only on re-entry, never poll or cache that as unsupported.
    if (category === 'performance' && [value.hybridCores, value.smt, value.performance].some(item => item?.state === 'unknown'))
      editorSupportReads.delete(category);
  } catch {
    // A missing observation stays unknown. Re-entry may retry, never fabricate support.
    if (editorSupportReads.get(category) === request) editorSupportReads.delete(category);
  }
}
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
function overviewError(action: string, error: unknown) {
  if (disposed) return;
  if (error instanceof BootSettingsVersionError) incompatible.value = true;
  reloadAvailable.value = true;
  console.warn(`[开机模式] ${action}：`, message(error));
}
async function load(): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true; reloadAvailable.value = false;
  try {
    const state = await loadBootModes({ overviewOnly: true });
    if (disposed) return false;
    incompatible.value = false; commonError.value = '';
    documentState.value = state.document; documentInitialSource = state.initialSource;
    requiresCapture.value = state.requiresCapture === true;
    // Keep the initial capture stable across saves and mode switches.
    baseline.value ??= cloneBootValue(state.baseline || state.document.global);
    if (!selectedByUser) selected.value = state.document.bootEnabled ? state.document.boot : 'global';
    support.value = state.support; apps.value = state.apps;
    return true;
  } catch (e) { overviewError('读取未完成', e); }
  finally { if (!disposed) busy.value = false; }
  return false;
}
async function retryOverview(event: MouseEvent) {
  const target = event.currentTarget;
  if (busy.value || retryingOverview.value || (documentState.value && !reloadAvailable.value) ||
      disposed || editor.value || modalOpen.value || topGamepadModal(document) ||
      !(target instanceof HTMLElement) || !isControlAvailable(target)) return;
  const confirm = captureKeyFeedbackAction(event), activation = overviewActivation;
  retryingOverview.value = true;
  try {
    if (await load() && !disposed && overviewActivation === activation) confirm?.();
  } finally {
    retryingOverview.value = false;
  }
}
const editorOpener = ref<HTMLElement | null>(null);
const editorFeedback = ref<KeyFeedbackScope | null>(null);
let openingEditor = false;
async function openEditor(event: MouseEvent) {
  if (!panelActive || disposed || incompatible.value || !documentState.value || busy.value) return;
  editorOpener.value = event.currentTarget as HTMLElement;
  editorFeedback.value = captureKeyFeedbackPopupActivation(event);
  editorError.value = ''; reloadAvailable.value = false;
  if (editorMounted.value) { editor.value = true; return; }
  const activation = overviewActivation;
  const ownsOpen = () => !disposed && activation === overviewActivation;
  openingEditor = true;
  busy.value = true;
  try {
    // Saved presets are sufficient to edit. Native capability reads are
    // started by the active category after the editor is already visible.
    const state = await loadBootModes({ editorOnly: true });
    if (!ownsOpen()) return;
    documentState.value = state.document; documentInitialSource = state.initialSource;
    baseline.value = cloneBootValue(state.baseline || state.document.global);
    requiresCapture.value = state.requiresCapture === true;
    support.value = state.support; apps.value = state.apps;
    editorSupportEpoch++; editorSupportReads.clear();
    editorInitialSource = state.initialSource;
    editorMounted.value = true; editor.value = true;
  } catch (e) {
    if (ownsOpen()) overviewError('打开编辑器未完成', e);
  } finally {
    if (ownsOpen()) { openingEditor = false; busy.value = false; }
  }
}
async function save(value: BootModeDocument, draftSource: BootModeDocument) {
  if (busy.value) return;
  busy.value = true; editorError.value = '';
  try {
    const openingTiming = readMonitorHudVisibility(baseline.value?.monitor?.preferences) ?? 'always';
    const saved = await saveBootModes(value, value.revision, editorInitialSource, draftSource, openingTiming, undefined, normalizeMonitorAlerts(baseline.value?.monitor?.preferences));
    if (disposed) return;
    incompatible.value = false; reloadAvailable.value = false;
    requiresCapture.value = !hasStoredBootOverview(saved);
    documentState.value = saved; documentInitialSource = undefined; editorInitialSource = undefined; retainedDirty.value = false; saveReceipt.value++;
  } catch (e) {
    if (!disposed) editorError.value = message(e);
    if (e instanceof BootSettingsVersionError) overviewError('保存预设未完成', e);
  }
  finally { if (!disposed) busy.value = false; }
}
function closeEditor() { editorInitialSource = undefined; editorSupportEpoch++; editorSupportReads.clear(); editor.value = false; editorMounted.value = false; retainedDirty.value = false; editorError.value = ''; }
function minimize() {
  retainedDirty.value = true;
  editor.value = false;
}
let refreshPending = false, refreshRunning = false;
async function refreshStartupDocument() {
  if (disposed || busy.value || refreshRunning || !refreshPending || !documentState.value) return;
  refreshRunning = true; refreshPending = false;
  // A newer foreground read can replace the document without changing its revision.
  const source = documentState.value;
  const superseded = () => {
    if (disposed) return true;
    if (!busy.value && documentState.value === source) return false;
    refreshPending = true;
    return true;
  };
  try {
    const state = await loadBootModes({ overviewOnly: true });
    if (superseded()) return;
    // A read started before a save/selection may finish afterwards. Never
    // replace a newer local commit with that stale snapshot or erase its draft.
    if (documentState.value && state.document.revision < documentState.value.revision) return;
    // Keep the user's selected next mode and any retained draft; only the live
    // document is refreshed. The editor reconciles metadata separately.
    documentState.value = state.document; documentInitialSource = state.initialSource;
    requiresCapture.value = state.requiresCapture === true;
    if (Object.keys(state.support).length) support.value = state.support;
    apps.value = state.apps;
  } catch (e) { if (!superseded()) overviewError('刷新配置未完成', e); }
  finally {
    refreshRunning = false;
    if (!disposed && !busy.value && refreshPending) void refreshStartupDocument();
  }
}
function resetOverview() {
  if(disposed)return;
  closeEditor();
  selectedByUser=false;
  selected.value='global';
  refreshPending=true;
  void refreshStartupDocument();
}
function refreshBootAudio() {
  refreshPending = true;
  void refreshStartupDocument();
}
function bootModeChanged(event: Event) {
  const receipt = (event as CustomEvent<BootModeReceipt>).detail;
  if (disposed || !receipt || !BOOT_MODE_IDS.includes(receipt.mode) ||
      ![receipt.applied, receipt.skipped, receipt.pending].every(rows => Array.isArray(rows) && rows.every(row => typeof row === 'string'))) return;
  refreshPending = true;
  void refreshStartupDocument();
}
watch(busy, value => { if (!value && refreshPending) void refreshStartupDocument(); });
async function execute(selection: BootSelection, origin: KeyFeedbackScope | null) {
  if (!panelActive || disposed || incompatible.value || !documentState.value) return;
  const { id, document: shown, source } = selection;
  let dispatched = false;
  checkingSelection = selection;
  busy.value = true; reloadAvailable.value = false;
  try {
    // Capture may supply missing first-install values, never a newer write
    // baseline. A peer can create or replace the document during confirmation.
    const captured = selection.capture ? await loadBootModes() : undefined;
    if (disposed || incompatible.value || checkingSelection !== selection) return;
    if (captured && !!captured.initialSource !== !!source) throw Error('开机模式配置已变化，请重新读取');
    checkingSelection = undefined;
    dispatched = true;
    const saved = await chooseBootMode(id, captured && source ? captured.document : shown, true, source);
    if (disposed) return;
    if (captured) {
      baseline.value = cloneBootValue(captured.baseline || captured.document.global);
      support.value = captured.support; apps.value = captured.apps;
      requiresCapture.value = false;
    }
    documentState.value = saved; documentInitialSource = undefined;
    const target = panel.value;
    const preparation = saved.preparation;
    if (saved.bootEnabled && saved.boot === id && !saved.bootNotice && preparation?.status === 'prepared' &&
        preparation.mode === id && preparation.enabled && preparation.revision === saved.revision &&
        target?.getClientRects().length && getComputedStyle(target).visibility === 'visible') {
      sendKeyFeedback('DefaultOk', target, origin);
    }
  } catch (e) {
    if (!disposed && (dispatched || checkingSelection === selection)) {
      overviewError('保存开机模式未完成', e);
      // Selection can already be durable when a later preparation write fails.
      if (dispatched && !incompatible.value) refreshPending = true;
    }
  } finally {
    if (!disposed && (dispatched || checkingSelection === selection)) busy.value = false;
    if (checkingSelection === selection) checkingSelection = undefined;
  }
}
async function requestBoot(event: MouseEvent) {
  if (!panelActive || disposed || incompatible.value || busy.value || !documentState.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const opener = event.currentTarget as HTMLElement;
  const selection = { id: selected.value, document: documentState.value, source: documentInitialSource, capture: requiresCapture.value };
  if (mutedThisSession) { await execute(selection, origin); return; }
  busy.value = true; reloadAvailable.value = false;
  let rows: Array<{ label: string; connected: boolean; detail?: string }> = [];
  checkingSelection = selection;
  try { rows = await bootModeConnections(selection.id); }
  catch (e) {
    if (checkingSelection === selection && !disposed) {
      checkingSelection = undefined; busy.value = false;
      overviewError('检查连接未完成', e);
    }
    return;
  }
  if (disposed || checkingSelection !== selection) return;
  checkingSelection = undefined; busy.value = false;
  if (rows.some(row => !row.connected)) {
    pendingSelection = selection;
    noticeOrigin = origin; noticeOpener = opener;
    mute.value = false; connections.value = rows;
  } else await execute(selection, origin);
}
async function continueConnection(event: MouseEvent) {
  if (busy.value || !pendingSelection) return;
  const selection = pendingSelection;
  pendingSelection = undefined;
  const origin = captureKeyFeedbackPopupActivation(event);
  noticeFeedback.close(false);
  mutedThisSession ||= mute.value; connections.value = null;
  await execute(selection, origin);
}
function toggleMute(event: MouseEvent) {
  const next = (event.currentTarget as HTMLInputElement).checked;
  return feedbackOnSwitch(event, next, () => mute.value, (value, accepted) => { mute.value = value; accepted(); });
}
async function browseLocal(event:MouseEvent) {
  const owner=dialog.value, epoch=noticeEpoch, permit=captureSharedPowerPublicationPermit();
  if (!appDialog.value || !ownsNotice(owner,epoch) || busy.value || !permit?.current()) return;
  const confirm=captureKeyFeedbackAction(event);
  busy.value=true;
  dialogError.value='';
  try {
    const path=await filePicker.openFile([{name:'应用或快捷方式',extensions:['exe','lnk','bat','cmd','ps1']},
      {name:'所有文件',extensions:['*']}],undefined,permit.wire);
    if (!path || !permit.current() || !ownsNotice(owner,epoch)) return;
    appPath.value=path;
    if (!appName.value.trim()) appName.value=(path.split(/[\\/]/).pop()||'').replace(/\.[^.]+$/,'');
    confirm?.();
  } catch (error) {
    if (permit.current() && ownsNotice(owner,epoch)) dialogError.value=message(error);
  } finally {if (!disposed) busy.value=false;}
}
async function addApp(event: MouseEvent) {
  const owner = dialog.value, epoch = noticeEpoch;
  const target = event.currentTarget as HTMLElement;
  const ownsAdd = () => appDialog.value && !editorMounted.value && ownsNotice(owner, epoch);
  if (!ownsAdd() || !gamepadTargetInCurrentLayer(target, owner) || !isControlAvailable(target) || busy.value) return;
  const origin = captureKeyFeedbackPopupActivation(event);
  const expected = apps.value;
  busy.value = true; dialogError.value = '';
  try {
    const saved = await addBootSharedApplication(appName.value, appPath.value, expected, ownsAdd);
    if (!saved || disposed) return;
    apps.value = saved;
    if (!ownsAdd()) return;
    addedApp.value=appPath.value.trim();
    sendKeyFeedback('DefaultOk', owner, origin);
    noticeFeedback.close(false);
    appDialog.value = false; appName.value = ''; appPath.value = '';
  } catch (e) { if (ownsAdd()) dialogError.value = message(e); }
  finally { if (!disposed) busy.value = false; }
}
function sharedApps(event: MouseEvent) {
  const opener = event.currentTarget as HTMLElement;
  if (!panelActive || disposed || editorMounted.value || modalOpen.value || busy.value ||
      !isControlAvailable(opener) || !gamepadTargetInCurrentLayer(opener)) return;
  noticeOrigin = captureKeyFeedbackPopupActivation(event);
  noticeOpener = opener;
  addedApp.value=''; dialogError.value = ''; appDialog.value = true;
}
const focusable = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]';
function ownsNotice(owner = dialog.value, epoch = noticeEpoch) {
  return panelActive && !disposed && modalOpen.value && epoch === noticeEpoch && dialog.value === owner &&
    !!owner?.isConnected && isControlAvailable(owner) && topGamepadModal(document) === owner;
}
watch(modalOpen, () => { ++noticeEpoch; }, { flush: 'sync' });
watch(modalOpen, async value => {
  const epoch = noticeEpoch;
  if (value) {
    const origin = noticeOrigin;
    returnFocus = noticeOpener ?? document.activeElement as HTMLElement;
    await nextTick();
    if (!ownsNotice(dialog.value, epoch)) return;
    noticeFeedback.show(dialog.value, origin);
    focusGamepadElement(dialog.value?.querySelector(focusable) || null);
  }
  else {
    const target = returnFocus;
    returnFocus = null;
    await nextTick();
    if (panelActive && !disposed && epoch === noticeEpoch && !modalOpen.value && target &&
        isControlAvailable(target) && gamepadTargetInCurrentLayer(target) &&
        (!document.activeElement || document.activeElement === document.body || document.activeElement === target)) focusGamepadElement(target);
  }
});
function dismissNotice(origin: KeyFeedbackScope | null) {
  if (busy.value || !ownsNotice()) return;
  noticeFeedback.close(true, origin);
  pendingSelection = undefined;
  connections.value = null; appDialog.value = false;
}
function cancelNotice(event: MouseEvent) {
  const target = event.currentTarget as HTMLElement;
  if (isControlAvailable(target) && gamepadTargetInCurrentLayer(target)) dismissNotice(captureKeyFeedbackActivationPower(event));
}
function back(event: Event) {
  if (event.defaultPrevented || !ownsNotice()) return;
  event.preventDefault();
  dismissNotice(event instanceof KeyboardEvent ? captureKeyFeedbackActivationPower(event) : captureKeyFeedbackGamepadPower());
}
function keydown(event: KeyboardEvent) {
  if (event.defaultPrevented || !ownsNotice()) return;
  if (event.key === 'Escape') { back(event); return; }
  if (event.key !== 'Tab') return;
  const controls = Array.from(dialog.value?.querySelectorAll<HTMLElement>(focusable) || []).filter(el => el.getClientRects().length);
  const index = controls.indexOf(document.activeElement as HTMLElement);
  if (controls.length && (index < 0 || (!event.shiftKey && index === controls.length - 1) || (event.shiftKey && index === 0))) {
    event.preventDefault(); focusGamepadElement(controls[event.shiftKey ? controls.length - 1 : 0]);
  }
}
onMounted(() => { window.addEventListener('boot-audio:committed',refreshBootAudio); window.addEventListener('boot-mode:reset',resetOverview); window.addEventListener('boot-mode:changed', bootModeChanged); void load(); window.addEventListener('ipc:gamepad-back', back); window.addEventListener('keydown', keydown); });
onBeforeUnmount(() => { window.removeEventListener('boot-audio:committed',refreshBootAudio); window.removeEventListener('boot-mode:reset',resetOverview); disposed = true; noticeFeedback.close(false); editorSupportEpoch++; editorSupportReads.clear(); window.removeEventListener('boot-mode:changed', bootModeChanged); window.removeEventListener('ipc:gamepad-back', back); window.removeEventListener('keydown', keydown); });
// The shared app-content may still carry the previous page's scroll offset.
// Restore only on route activation, never while a user is editing or scrolling.
onActivated(() => { panelActive = true; const content = panel.value?.closest<HTMLElement>('.app-content'); if (content) content.scrollTop = 0; });
onDeactivated(() => {
  panelActive = false; ++overviewActivation;
  if (openingEditor) { openingEditor = false; busy.value = false; }
  if (checkingSelection) { checkingSelection = undefined; busy.value = false; }
  pendingSelection = undefined;
  if (connections.value) {
    noticeFeedback.close(false);
    connections.value = null; mute.value = false;
  }
  if (appDialog.value) {
    noticeFeedback.close(false);
    appDialog.value = false; appName.value = ''; appPath.value = '';
  }
});
function selectMode(id: BootModeId) { selectedByUser = true; selected.value = id; revealOverviewTop(); }
function revealOverviewTop(event?: FocusEvent) {
  // Pointer focus precedes click. Moving the card before release loses the
  // click; reveal after selection instead. Gamepad focus still scrolls now.
  if (event?.target instanceof HTMLElement && event.target.matches(':active')) return;
  // The top mode row has no actionable title above it. Returning here must also
  // reveal its cover/title, rather than leave them unreachable above the row.
  const content = panel.value?.closest<HTMLElement>('.app-content');
  if (content) content.scrollTop = 0;
}
</script>

<template>
  <section ref="panel" class="boot-modes-panel">
    <div class="boot-panel-content" :inert="editor || modalOpen || undefined">
      <header class="boot-heading"><h1>开机模式</h1></header>
        <div class="boot-mode-cards" @focusin="revealOverviewTop">
          <button v-for="id in BOOT_MODE_IDS" :key="id" :aria-pressed="selected === id" :disabled="busy && !!documentState" data-key-feedback-own-cue @click="feedbackOnChange($event, 'InnerTabs', id, () => selected, () => selectMode(id))">
            <img v-if="id === 'xbox'" class="boot-xbox-icon" src="/boot-modes/xbox.svg" alt=""><span v-else-if="id === 'global'" class="inline-icon boot-windows-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="1em" height="1em" focusable="false"><path fill="currentColor" d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z"/></svg></span><InlineIcon v-else name="steam"/>
            <strong><span>{{ ({global:'全局',xbox:'Xbox',steam:'Steam','xbox-steam':'Steam'})[id] }}</span><em v-if="id==='xbox-steam'">Xbox全屏</em></strong>
          </button>
        </div>
        <div class="boot-main-image"><BootModePreview :mode="selected" :active="!editor && !modalOpen"/><header class="boot-mode-caption"><strong>{{selected==='steam'?'Steam 大屏':selected==='xbox-steam'?'Steam 大屏 · Xbox全屏':BOOT_MODE_LABELS[selected]}}</strong></header></div>
        <div class="boot-panel-actions">
          <button :disabled="busy || incompatible || !documentState" data-key-feedback-own-cue @click="openEditor"><InlineIcon name="edit"/>{{ retainedDirty ? '继续编辑' : '编辑配置' }}</button>
          <button class="primary" aria-label="设为开机模式" :disabled="busy || incompatible || !documentState" data-key-feedback-own-cue @click="requestBoot"><InlineIcon name="power"/>{{documentState?.bootEnabled && documentState.boot===selected && !documentState.bootNotice ? '已设为开机模式':'设为开机模式'}}</button>
          
        </div>
        <div v-if="documentState && !incompatible" class="boot-current">
          <span>正在使用 <b>{{compactNames[documentState.current]}}</b></span>
          <span>下次开机 <b>{{compactNames[documentState.bootEnabled ? documentState.boot : 'global']}}</b></span>
        </div>
        <div v-else-if="!documentState && busy && !incompatible" class="boot-current-pending" aria-hidden="true"></div>
        <button v-if="retryingOverview || (!busy && (!documentState || reloadAvailable))" type="button" class="boot-panel-reload" :title="retryHint" :aria-description="retryHint" data-key-feedback-own-cue :disabled="busy || retryingOverview" @click="retryOverview">重新读取</button>
    </div>
    <slot/>
    <section v-if="!incompatible && (documentState || busy)" class="settings-section-panel addon-card" data-boot-startup-group="programs" :aria-busy="!documentState">
      <header><h2>通用启动项</h2><span>所有模式共用</span></header>
      <CommonStartupApps v-if="documentState" :snapshot="documentState.global" :unresolved="documentState.unresolvedGlobal" :apps="apps" :added="addedApp"
        :disabled="busy || editorMounted || modalOpen" :save="saveCommon" @browse="sharedApps"/>
      <!-- Reserve only the toolbar and fixed rows. Do not mount readers or present guessed settings. -->
      <div v-else class="startup-pending" aria-hidden="true" inert>
        <div></div><span v-for="n in STEAM_ADDONS.length + 1" :key="n"></span>
      </div>
    </section>
    <p v-if="commonError || retainedDirty" class="common-error" role="status">{{commonError || '请先完成已收起的编辑，再修改通用启动项。'}}</p>
    <BootModeWorkbench v-if="editorMounted && documentState" :document="documentState" :baseline="baseline" :active="editor" :initial-mode="selected" :return-focus="editorOpener" :open-feedback="editorFeedback" :support="support" :saving="busy" :save-receipt="saveReceipt" :error="editorError" :external-modal="appDialog" @category-change="readEditorCategory" @save="save" @close="closeEditor" @minimize="minimize"/>
    <Teleport to="body">
      <div v-if="modalOpen" ref="dialog" class="boot-notice-overlay" :data-gp-modal="appDialog ? 'boot-mode-apps' : 'boot-mode-connection'" data-gp-scope="boot-mode-notice" data-gp-spatial="nearest" role="dialog" aria-modal="true" :aria-label="appDialog ? '全局快捷应用库' : '连接状态'">
        <div v-if="connections"><h2>Steam 高级启动不可用</h2><p>仍可保存此模式。开机时会跳过 Steam 高级启动，其他设置照常应用。</p><div v-for="row in connections" :key="row.label" class="boot-connection"><strong>{{ row.label }}</strong><span>{{ row.detail || (row.connected ? '已连接' : '未连接或尚未确认') }}</span></div><label class="boot-mute"><input :checked="mute" type="checkbox" data-key-feedback-own-cue @click="toggleMute">本次不再提示</label><div class="boot-dialog-actions"><button :disabled="busy" data-key-feedback-own-cue @click="cancelNotice">返回</button><button class="primary" :disabled="busy" data-key-feedback-own-cue @click="continueConnection">仍保存开机模式</button></div></div>
        <div v-else><h2>添加本地应用</h2><p>同时保存到快捷应用库。</p><p v-if="dialogError" class="boot-error" role="alert">{{ dialogError }}</p><label>应用名称<input v-model="appName" :disabled="busy" aria-label="应用名称"></label><label>应用路径<input v-model="appPath" :disabled="busy" aria-label="应用路径"></label><div class="boot-dialog-actions"><button :disabled="busy" data-key-feedback-own-cue @click="browseLocal">浏览文件</button><button :disabled="busy" data-key-feedback-own-cue @click="cancelNotice">返回</button><button class="primary" :disabled="busy || !appName.trim() || !appPath.trim()" data-key-feedback-own-cue @click="addApp">添加应用</button></div></div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.common-error{font-size:13px;color:#ffce8c;margin:0}
.boot-modes-panel,.boot-panel-content{display:flex;flex-direction:column;gap:6px;min-height:0;color:var(--text);font-size:14px}.boot-modes-panel{padding-bottom:6px}.boot-heading{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}.boot-heading h1{font-size:22px;margin:0}.boot-heading>span{color:var(--text-dim)}button,input{font:inherit;color:var(--text);border:1px solid var(--border);background:var(--bg-input);border-radius:6px;padding:8px 10px;min-height:36px;min-width:0}button{cursor:pointer}button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}button[aria-pressed=true],.primary{background:color-mix(in srgb,var(--accent) 25%,var(--bg-input));border-color:var(--accent)}.boot-current{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;color:var(--text-dim)}.boot-mode-cards{display:grid;grid-template-columns:1fr 1fr;gap:6px}.boot-mode-cards button{display:flex;align-items:center;gap:8px;text-align:left;position:relative;min-height:56px;padding:18px 8px 6px;line-height:1.2}.boot-mode-cards strong{text-wrap:balance;font-size:14px;font-weight:500}.boot-mode-cards .inline-icon{font-size:24px;flex-shrink:0}.boot-xbox-icon{width:24px;height:24px;flex-shrink:0}.boot-mode-cards small{position:absolute;right:5px;top:3px;font-size:14px;color:var(--text-dim)}.boot-main-image{position:relative;height:110px;min-height:110px;flex-shrink:0;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:#0d2134}.boot-main-image>img{position:absolute;width:100%;height:100%;object-fit:cover}.boot-main-image>div{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:16px;background:radial-gradient(ellipse,#165d98,#081b2a);color:#d9efff}.boot-main-image>div>.inline-icon{font-size:42px}.boot-main-image>div>span{font-size:20px;display:grid;gap:3px}.boot-main-image small{font-size:14px;color:#a6c5dd}.boot-main-image>button{position:absolute;bottom:6px;right:7px;background:#102f48ed}.boot-summary{display:grid;grid-template-columns:1fr 1fr;gap:5px 12px;color:var(--text-dim)}.boot-summary span{display:flex;align-items:baseline;justify-content:space-between;gap:6px;min-width:0}.boot-summary b{font-size:14px;color:var(--text);font-weight:500}.boot-panel-actions{display:grid;grid-template-columns:1fr 1fr;gap:6px}.boot-panel-actions>button{padding:6px 8px;min-height:36px}.boot-restart-note{display:flex;align-items:center;justify-content:center;gap:7px;min-height:36px;color:var(--text-dim);font-size:14px}.boot-error{padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:14px;overflow-wrap:anywhere;margin:0}.boot-error{color:#ffb5c1;border-color:#a45368}.boot-loading{padding:24px;text-align:center;color:var(--text-dim)}.boot-notice-overlay{position:fixed;inset:0;z-index:1500;display:grid;place-items:center;background:#0009;color:var(--text);padding:20px;font-size:14px}.boot-notice-overlay>div{width:min(510px,100%);max-height:calc(100vh - 40px);overflow:auto;padding:22px;border:1px solid var(--border);border-radius:12px;background:var(--bg-panel)}.boot-notice-overlay h2{font-size:20px;margin:0 0 12px}.boot-notice-overlay p{color:var(--text-dim);line-height:1.6}.boot-connection{display:flex;justify-content:space-between;gap:12px;padding:12px;border:1px solid #6b5639;border-radius:6px;margin:8px 0}.boot-connection span{color:#e4b56d}.boot-mute{display:flex;align-items:center;gap:7px;margin-top:12px}.boot-mute input{min-height:0}.boot-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.boot-notice-overlay label:not(.boot-mute){display:grid;gap:6px;margin:8px 0}.boot-library{max-height:170px;overflow:auto}.boot-library>div{display:grid;gap:3px;padding:7px;border-bottom:1px solid var(--border)}.boot-library small{font-size:14px;color:var(--text-dim);overflow-wrap:anywhere}
.inline-icon.boot-windows-icon{display:inline-flex;align-items:center;justify-content:center;vertical-align:-0.18em;width:1.1em;height:1.1em;line-height:1;flex-shrink:0}

/* Accepted cover layout: four fixed modes below the 16:9 preview. */
.boot-panel-content{display:flex;flex-direction:column;gap:6px}.boot-heading{order:0}.boot-heading h1{font-size:21px}.boot-current{order:1;font-size:14px}.boot-main-image{order:2;height:auto;min-height:0;aspect-ratio:16/9;border-radius:10px 10px 0 0;border-bottom:0}.boot-mode-cards{order:3;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;margin-top:-6px;border:1px solid var(--border);border-top:0;border-radius:0 0 10px 10px;background:var(--console-surface,var(--bg-panel));overflow:hidden}.boot-mode-cards button{justify-content:center;gap:5px;min-height:48px;padding:8px 3px;border:0;border-radius:0!important;background:transparent;text-align:center}.boot-mode-cards strong{display:grid;gap:2px;font-size:14px;font-weight:500;line-height:1.3}.boot-mode-cards strong em{font-size:12px;color:var(--text-dim);font-weight:400;font-style:normal;white-space:nowrap}.boot-mode-cards .inline-icon,.boot-mode-cards .boot-xbox-icon{width:17px;height:17px;font-size:17px;flex-shrink:0}.boot-mode-caption{position:absolute;left:0;right:0;bottom:0;padding:32px 13px 12px;background:linear-gradient(transparent,#07101bf0);color:#f1f8ff;pointer-events:none}.boot-mode-caption strong{font-size:20px;font-weight:600;text-shadow:0 1px 4px #000}.boot-panel-actions{order:4;grid-template-columns:1fr 1.4fr;gap:6px;margin-top:2px}.boot-panel-actions>button{min-height:35px;padding:7px 8px;font-size:14px}.boot-summary{order:5;padding:8px;border:1px solid var(--border);border-radius:8px;background:var(--console-surface,var(--bg-panel));gap:7px 12px}.boot-summary b{font-size:14px}

.boot-summary .boot-current{grid-column:1/-1;order:0;line-height:1.4;min-height:1.4em}
.boot-panel-reload{order:6}
.addon-card{--startup-row-height:47px;container-type:inline-size;min-width:0;margin:4px 0;padding:11px;border-radius:10px;border:1px solid var(--border);background:#141e2b}
.addon-card header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:11px}
.addon-card h2{font-size:16px;margin:0}
.addon-card header span{color:var(--text-dim);font-size:13px}
.startup-pending{display:grid;gap:7px;font-size:14px}
.startup-pending div{height:calc(1.25em + 32px);box-sizing:content-box;border-bottom:1px solid #ffffff18}
.startup-pending span{height:var(--startup-row-height);border-radius:8px;background:#101924}
@container (max-width:370px){.startup-pending div{padding-top:45px}}
.boot-current-pending{order:4;height:calc(1.4em + 7px);font-size:14px}
.boot-panel-content .boot-current{order:4;padding:6px 3px 1px;align-items:center;line-height:1.4}
.boot-current b{font-weight:600;margin-left:5px;color:var(--text)}
.boot-current span:last-child b{color:var(--accent)}
.boot-panel-content .boot-panel-actions{order:5;grid-template-columns:1fr 1.25fr;gap:8px}
.boot-panel-actions button{min-height:45px;font-weight:600;font-size:15px;border-radius:8px;display:flex;align-items:center;justify-content:center;gap:9px}
.boot-panel-actions button.primary{background:var(--accent);color:#061828}
.boot-panel-actions button.primary:enabled:hover{background:color-mix(in srgb,var(--accent) 80%,white)}
</style>
