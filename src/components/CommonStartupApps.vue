<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onBeforeUnmount, onActivated, onDeactivated } from 'vue';
import BootLaunchApps from './BootLaunchApps.vue';
import {isBootFrontendPath,isBuiltinBootApp,type BootConfig,type BootModeSnapshot} from '@/bridge/bootModeModel';
import { captureKeyFeedbackAction } from '@/bridge/keyFeedback';
import { topGamepadModal } from '@/gamepad/controlScope';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { STEAM_ADDONS, type SteamAddonKey, captureTaskBatchPower, launchSteamAddon } from '@/bridge/yeman';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, onSharedPowerLifecycle, sharedPowerOperationKey,
  sharedPowerWriteScope, type SharedPowerLifecycleSnapshot, type SharedPowerWriteScope } from '@/bridge/powerLifecycleState';
import { editSteamLinkedConfig, readSteamLinkedConfig, type SteamLinkedConfig, type SteamLinkedCustomRow,
  type SteamLinkedEdit } from '@/bridge/steamLinkedConfig';

const props = defineProps<{
  snapshot: BootModeSnapshot; apps: {name:string;path:string}[]; added?:string; unresolved?:readonly string[]; disabled:boolean;
  save: (module:'audioOptimization'|'softwareLaunch', value:BootConfig, confirmTiming?:boolean)=>Promise<boolean>;
}>();
const emit = defineEmits<{browse:[event:MouseEvent]}>();
let active = false;
let presentationEpoch = 0;
const addonList = ref<HTMLElement | null>(null);
const addonConfig = shallowRef<SteamLinkedConfig | null>(null);
const addonConfirmed = ref(false);
const addonConfigError = ref('');
const customAddons = computed(() => [...(addonConfig.value?.custom ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')));
const needsReview = computed(() => addonConfirmed.value && !!addonConfig.value && (
  !!addonConfig.value.unreadableCustom || customAddons.value.some(item => !item.token) ||
  STEAM_ADDONS.some(app => !addonConfig.value!.fixed[app.key].token)
));
function retryRead() {
  if (addonRead || addonEditBusy.value || addonLaunchBusy.value) return;
  addonRefreshPending = true;
  void flushAddonRefresh();
}
const addonPowerKey = ref<string>();
const controlsReady = computed(() => !addonEditBusy.value && !addonLaunchBusy.value && !!addonPowerKey.value);
const addonControlsReady = computed(() => controlsReady.value && addonConfirmed.value);
const addonEditBusy = ref(false);
const addonLaunchBusy = ref(false);
let addonRefreshPending = false, addonRecoveryPending = false, addonViewEpoch = 0;
let addonRead: AbortController | null = null;
let addonRecheckRead: AbortController | null = null;
let addonSubmitted: { scope: SharedPowerWriteScope; reply: AbortController; key: string; requestId: string; readyRechecked?: boolean } | null = null;
let addonUncertainRequest: { scope: SharedPowerWriteScope; requestId: string; retries: number } | null = null;
let addonSettlementTimer: ReturnType<typeof setTimeout> | undefined;
const addonSettlementRetryMs = [1000, 2000, 4000] as const;
let addonQueuedRecheckKey: string | undefined;
let addonRetiredEditScope: SharedPowerWriteScope | undefined;

function retireAddonRead(requeue: boolean) {
  const previous = addonRead;
  addonRead = null;
  addonRecheckRead = null;
  if (!previous) return;
  if (requeue) addonRefreshPending = true;
  previous.abort();
}
function retireAddonRefresh() {
  ++addonViewEpoch;
  if (addonSettlementTimer !== undefined) addonRefreshPending = true;
  cancelAddonSettlementTimer();
  addonQueuedRecheckKey = undefined;
  if (addonSubmitted) addonSubmitted.readyRechecked = false;
  retireAddonRead(true);
}
function cancelAddonSettlementTimer() {
  if (addonSettlementTimer !== undefined) clearTimeout(addonSettlementTimer);
  addonSettlementTimer = undefined;
}
function scheduleAddonSettlementCheck(request: NonNullable<typeof addonUncertainRequest>, key: string) {
  const delay = addonSettlementRetryMs[request.retries];
  if (delay === undefined) return;
  addonSettlementTimer = setTimeout(() => {
    addonSettlementTimer = undefined;
    if (addonUncertainRequest !== request || addonRetiredEditScope || addonPowerKey.value !== key ||
        !active || !isUiVisible()) return;
    ++request.retries;
    addonRefreshPending = true;
    void flushAddonRefresh();
  }, delay);
}
const addonPresentationEvents = ['ipc:window.keyFeedbackEpoch', 'ipc:window.overlayPresentation'];
function retireAddonPresentation() { ++addonViewEpoch; }
function linkedPowerKey(power: SharedPowerLifecycleSnapshot | null) {
  return power?.scopeReadbackPending ? undefined : sharedPowerOperationKey(power);
}
function addonScopeAdvanced(live: SharedPowerWriteScope | null, old: SharedPowerWriteScope) {
  return !!live && live.every((value, i) => value >= old[i]) && live.some((value, i) => value > old[i]);
}
function updateAddonPower(power: SharedPowerLifecycleSnapshot) {
  const next = linkedPowerKey(power);
  if (next === addonPowerKey.value) return;
  if (addonPowerKey.value !== undefined) {
    retireAddonRefresh();
    // A new power session may have missed changes to the native startup files.
    addonConfirmed.value = false;
    addonRefreshPending = true;
  }
  addonPowerKey.value = next;
  if (next) {
    const live = sharedPowerWriteScope(power);
    const pending = addonSubmitted;
    if (pending && addonScopeAdvanced(live, pending.scope)) {
      addonRetiredEditScope = pending.scope;
      pending.reply.abort();
    }
    if (addonUncertainRequest && addonScopeAdvanced(live, addonUncertainRequest.scope))
      addonRetiredEditScope = addonUncertainRequest.scope;
    if (addonRecoveryPending) addonRefreshPending = true;
    void flushAddonRefresh();
  }
}
function onAddonEditCompleted(event: Event) {
  const requestId = (event as CustomEvent).detail?.requestId;
  if (typeof requestId !== 'string' || !requestId || requestId === addonSubmitted?.requestId) return;
  if (requestId !== addonUncertainRequest?.requestId) {
    // The Y menu can edit this same list while the startup page is mounted.
    // Re-read the store, never substitute the notification for a verified row.
    retireAddonRead(false);
    addonConfirmed.value = false;
    addonRefreshPending = true;
    void flushAddonRefresh();
    return;
  }
  if (!active || !isUiVisible()) {
    addonRefreshPending = true;
    return;
  }
  const power = getSharedPowerLifecycle();
  if (power) recheckAddonRecovery(power);
}
function recheckAddonRecovery(power: SharedPowerLifecycleSnapshot) {
  const key = linkedPowerKey(power);
  if (!key || key !== addonPowerKey.value || !active || !isUiVisible()) return;
  if (addonSubmitted?.key === key) {
    addonSubmitted.readyRechecked = true;
    return;
  }
  if (!addonRecoveryPending) return;
  if (addonRead) addonRecheckRead = addonRead;
  else {
    addonRefreshPending = true;
    void flushAddonRefresh();
  }
}
async function flushAddonRefresh() {
  // Keep notifications queued across suspend. A read without an admitted
  // power session must not satisfy the next Ready refresh.
  if (!addonRefreshPending || addonRead || addonEditBusy.value ||
      !active || !isUiVisible() || !addonPowerKey.value) return;
  addonRefreshPending = false;
  // Keep the old labels for layout only. A hidden view can miss a removal or
  // replacement, and manual launch does not perform an edit-token comparison.
  addonConfirmed.value = false;
  cancelAddonSettlementTimer();
  const owner = addonRead = new AbortController();
  const request = addonUncertainRequest, key = addonPowerKey.value;
  if (addonQueuedRecheckKey !== undefined && addonQueuedRecheckKey === addonPowerKey.value) addonRecheckRead = owner;
  addonQueuedRecheckKey = undefined;
  try {
    const result = await readSteamLinkedConfig(owner.signal, addonRetiredEditScope, request?.requestId).catch(() => null);
    if (addonRead !== owner || !active || !isUiVisible()) return;
    const config = result === 'pending' ? null : result;
    if (config) {
      addonRecoveryPending = false;
      addonRetiredEditScope = undefined;
      addonUncertainRequest = null;
    }
    else if (addonRecheckRead === owner) addonRefreshPending = true;
    else if (result === 'pending' && request && key && addonUncertainRequest === request && addonPowerKey.value === key)
      scheduleAddonSettlementCheck(request, key);
    addonConfirmed.value = config !== null;
    if (config) addonConfig.value = config;
    addonConfigError.value = config ? '' : '联动应用清单未确认，请重新读取。';
  } finally {
    if (addonRead === owner) {
      addonRecheckRead = null;
      addonRead = null;
      void flushAddonRefresh();
    }
  }
}
function ownsSteamButtonPresentation(target: HTMLElement) {
  if (!active || !isUiVisible() || !target.isConnected || !target.getClientRects().length ||
      getComputedStyle(target).visibility !== 'visible') return false;
  const modal = topGamepadModal(document);
  return !modal || modal.contains(target);
}

function captureSteamButtonFeedback(event: MouseEvent) {
  const acknowledge = captureKeyFeedbackAction(event);
  if (!acknowledge) return;
  const epoch = presentationEpoch;
  return () => {
    if (epoch === presentationEpoch && active && isUiVisible()) acknowledge();
  };
}

function recoverAddonConfig(status: 'conflict' | 'unavailable' | 'unconfirmed') {
  addonConfigError.value = status === 'conflict' ? '开机启动配置已变化，操作未提交。' :
    status === 'unavailable' ? '开机启动配置暂不可用。' : '开机启动配置修改未确认。';
  if (status !== 'unavailable') {
    addonConfirmed.value = false;
    addonRecoveryPending = true;
    addonRefreshPending = true;
  }
}

async function runAddonEdit(
  prepare: (wire: NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>['wire']) => SteamLinkedEdit | Promise<SteamLinkedEdit | null>,
  accepted?: (current: () => boolean) => void,
) {
  const list = addonList.value;
  const permit = captureSharedPowerPublicationPermit();
  if (!list || !permit?.current() || !addonControlsReady.value || addonEditBusy.value || addonLaunchBusy.value ||
      !ownsSteamButtonPresentation(list)) return;
  const key = permit.operationKey;
  const section = presentationEpoch, view = addonViewEpoch;
  const current = () => section === presentationEpoch && view === addonViewEpoch &&
    permit.current() && ownsSteamButtonPresentation(list);
  addonEditBusy.value = true;
  let submitted = false;
  try {
    const pending = prepare(permit.wire);
    const edit = pending instanceof Promise ? await pending : pending;
    if (!edit || !current() || !addonConfirmed.value) return;
    const config = addonConfig.value;
    const { powerScope, powerPublicationRevision } = permit.wire;
    if (!config) return;

    // Only an actual edit supersedes the old read. The picker alone does not.
    retireAddonRead(false);
    const requestId = crypto.randomUUID();
    submitted = true;
    const reply = new AbortController();
    addonSubmitted = { scope: powerScope, reply, key, requestId };
    const result = await editSteamLinkedConfig(config, edit, powerScope, reply.signal, requestId, powerPublicationRevision);
    if (!permit.current()) {
      recoverAddonConfig('unconfirmed');
    } else if ('config' in result) {
      // Reconcile a verified write even if the user navigated away. Presentation
      // belongs only to the section and window that initiated it.
      addonConfig.value = result.config;
      addonConfigError.value = '';
      if (result.status === 'applied' && current()) accepted?.(current);
    } else {
      recoverAddonConfig(result.status);
    }
  } catch {
    if (submitted && addonSubmitted) {
      const { scope, requestId } = addonSubmitted;
      addonUncertainRequest = { scope, requestId, retries: 0 };
      recoverAddonConfig('unconfirmed');
    }
    else if (current()) addonConfigError.value = '无法打开程序选择窗口。';
  } finally {
    if (addonRecoveryPending && addonSubmitted?.readyRechecked && addonSubmitted.key === addonPowerKey.value)
      addonQueuedRecheckKey = addonSubmitted.key;
    addonSubmitted = null;
    addonEditBusy.value = false;
    void flushAddonRefresh();
  }
}

async function editLinked(source: SteamAddonKey | SteamLinkedCustomRow, enabled: boolean, remove: boolean) {
  const row = typeof source === 'string' ? addonConfig.value?.fixed[source] : source;
  if (!row?.token || props.disabled || !addonControlsReady.value) return false;
  const expected = row.token;
  let applied = false;
  if (typeof source === 'string') {
    if (row.enabled === enabled) return true;
    await runAddonEdit(() => ({ op:'fixed', key:source, enabled, expected }), () => { applied = true; });
  } else if (customAddons.value.includes(source)) {
    await runAddonEdit(() => remove ? { op:'delete', id:source.id, expected } :
      { op:'toggle', id:source.id, enabled, expected }, () => { applied = true; });
  }
  return applied;
}

async function launchLinkedAddon(event: MouseEvent, exe: string, source: SteamAddonKey | SteamLinkedCustomRow) {
  if (!addonControlsReady.value || addonLaunchBusy.value || addonEditBusy.value) return;
  const readRow = () => typeof source === 'string' ? addonConfig.value?.fixed[source] :
    addonConfig.value?.custom.find(row => row.id === source.id && row.exe === exe);
  const row = readRow(), permit = captureSharedPowerPublicationPermit();
  if (!row?.token || !permit || (typeof source !== 'string' && row !== source)) return;
  const target = event.currentTarget as HTMLElement;
  if (!ownsSteamButtonPresentation(target)) return;
  const accepted = captureSteamButtonFeedback(event);
  const section = presentationEpoch, view = addonViewEpoch;
  const current = () => section === presentationEpoch && view === addonViewEpoch &&
    permit.current() && addonConfirmed.value &&
    readRow()?.token === row.token && ownsSteamButtonPresentation(target);
  addonConfigError.value = '';
  addonLaunchBusy.value = true;
  let dispatched = false;
  try {
    const power = captureTaskBatchPower(undefined, undefined, permit);
    const result = await launchSteamAddon(exe, { userInitiated: true, isCurrent: current, power,
      onNativeDispatch: () => { dispatched = true; },
      onDispatched: () => { if (current()) accepted?.(); } });
    if (result !== true && current()) addonConfigError.value = '启动失败：原生组件未确认启动请求';
  } catch (e) {
    if (current()) addonConfigError.value = dispatched ? '启动请求已发出，后续状态未确认。' : '启动未确认：' + (e as Error).message;
  } finally {
    addonLaunchBusy.value = false;
  }
}

function activate() {
  if (active) return;
  active = true;
  addonRefreshPending = true;
  void flushAddonRefresh();
}
function deactivate() {
  active = false;
  ++presentationEpoch;
  retireAddonRefresh();
}
let offPower: (()=>void) | undefined, offVisibility: (()=>void) | undefined;
onMounted(() => {
  for (const event of addonPresentationEvents) window.addEventListener(event, retireAddonPresentation);
  window.addEventListener('ipc:steam.links.config.editCompleted', onAddonEditCompleted);
  offPower = onSharedPowerLifecycle(power => {
    updateAddonPower(power);
    recheckAddonRecovery(power);
  });
  offVisibility = onUiVisibilityChange(({ visible }) => {
    if (!visible) { ++presentationEpoch; retireAddonRefresh(); }
    else if (active) { addonRefreshPending = true; void flushAddonRefresh(); }
  });
  activate();
});
onActivated(activate);
onDeactivated(deactivate);
onBeforeUnmount(() => {
  deactivate();
  offPower?.();
  offVisibility?.();
  for (const event of addonPresentationEvents) window.removeEventListener(event, retireAddonPresentation);
  window.removeEventListener('ipc:steam.links.config.editCompleted', onAddonEditCompleted);
});
</script>
<template>
      <p v-if="addonConfigError" class="steam-section-note" role="alert">{{ addonConfigError }}</p>
      <div v-if="needsReview || addonConfigError" class="startup-review">
        <span v-if="needsReview" role="alert">部分启动项无法确认，已保留原文件并跳过。
          <template v-if="addonConfig?.unreadableCustom">有 {{ addonConfig.unreadableCustom }} 个自选启动文件无法读取。</template>
        </span>
        <button type="button" :disabled="addonEditBusy || addonLaunchBusy" @click="retryRead">重新读取</button>
      </div>
      <div id="steam-addon-list" ref="addonList" :aria-busy="addonLaunchBusy || addonEditBusy">
        <p v-if="unresolved?.includes('softwareLaunch')" class="steam-section-note" role="status">请先选择启动时机，确认前不会自动启动应用。</p>
        <p v-if="unresolved?.includes('audioOptimization')" class="steam-section-note" role="status">请确认是否启动 FxSound。</p>
        <BootLaunchApps :unresolved="unresolved" :apps="apps" :snapshot="snapshot" :added="added" :config="addonConfig"
          :custom="customAddons.filter(row=>!isBootFrontendPath(row.exe)&&!isBuiltinBootApp(row.exe))"
          :blocked="disabled || !controlsReady" :linked-ready="addonConfirmed" :edit="editLinked" :save="save"
          @launch="launchLinkedAddon" @browse="emit('browse',$event)"/>
      </div>
</template>
<style scoped>
.steam-section-note{color:var(--text-dim);font-size:13px}
.startup-review{display:flex;align-items:center;gap:10px;margin:8px 0;font-size:13px}
.startup-review button{flex:none;margin-left:auto;padding:6px 10px;border:1px solid var(--console-line);border-radius:7px;background:var(--bg-input);color:var(--accent)}
</style>
