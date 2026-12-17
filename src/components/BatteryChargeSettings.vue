<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import { health, checkingHealth, refreshHealth } from '@/bridge/batteryHealth';
import Dropdown from './Dropdown.vue';
import { getUiVisibilityState, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { confirmSharedPowerPublication, getSharedPowerLifecycle, onSharedPowerLifecycle, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import { onPowerSourceNotification } from '@/bridge/powerSource';
import { captureKeyFeedbackAction } from '@/bridge/keyFeedback';
import { gamepadTargetInCurrentLayer, isControlAvailable } from '@/gamepad/controlScope';
import InlineIcon from './InlineIcon.vue';
import { BatteryChargeReadRetired, batteryCharge, batteryChargeOptions, batteryChargeStatus, captureBatteryChargePublication, type BatteryChargeReadSource, type BatteryChargeState } from '@/bridge/batteryCharge';
const state = ref<BatteryChargeState | null>(null);
const selected = ref<number | string>('');
const busy = ref(false), loading = ref(false), dirty = ref(false), error = ref('');
const preferenceWarning = ref('');
const mayRunSoftware = ref(false);
let active = false, inPage = true, generation = 0;
// Battery IPC requires the same published power scope before BatteryHost can check device availability.
const batteryPowerPaused = (power: SharedPowerLifecycleSnapshot | null) => !captureBatteryChargePublication(power);
const powerPaused = ref(batteryPowerPaused(getSharedPowerLifecycle()));
let readFailures = 0, refreshQueued = false, powerGeneration = 0;
let readyReadRepairSpent = false;
let powerSuspendSerial: number | undefined, powerNotificationSequence: number | undefined;
let pendingRead: { controller: AbortController; confirmed?: SharedPowerLifecycleSnapshot } | undefined;
let applyPreflightEpoch: number | undefined;
const retiredPublication = ref<number>();
let stopVisibility: (() => void) | undefined;
let stopPower: (() => void) | undefined;
const stopSource: (() => void)[] = [];
const retryDelays = [1500, 5000, 15000];
const readEvents = ['focus', 'ipc:window.focus'];
const showEvents = ['ipc:window.shown', 'ipc:window.restored', 'ipc:window.maximized', 'ipc:window.summoned'];
const hideEvents = ['ipc:window.hidden', 'ipc:window.minimized'];
let timer: ReturnType<typeof setTimeout> | undefined;
const options = computed(() => {
  const items = state.value ? batteryChargeOptions(state.value) : [];
  return mayRunSoftware.value && !items.some(option => option.value === 100)
    ? [...items, { value: 100, label: '100%' }] : items;
});
const software = computed(() => state.value?.kind === 'software-bypass-threshold');
const canRecover = computed(() => state.value?.verification === 'unconfirmed' && !software.value && Boolean(state.value.choices.length));
const canSelect = computed(() => Boolean(state.value?.supported || canRecover.value || mayRunSoftware.value));
const canApply = computed(() => !powerPaused.value && retiredPublication.value === undefined && !busy.value && !loading.value && typeof selected.value === 'number' && selected.value >= 50 &&
  Boolean((mayRunSoftware.value && selected.value === 100) ||
    ((state.value?.supported || canRecover.value) && state.value?.choices.includes(selected.value))));
function accept(next: BatteryChargeState) {
  state.value = next;
  if (next.kind === 'software-bypass-threshold') mayRunSoftware.value = next.managed || (mayRunSoftware.value && !next.ok);
  else if (next.ok) mayRunSoftware.value = false;
  if (!dirty.value) selected.value = next.currentLimit ?? next.requestedLimit ?? '';
}
function sameChargeDevice(submitted: BatteryChargeState | null, next: BatteryChargeState) {
  return !!submitted && next.model === submitted.model && next.family === submitted.family && next.kind === submitted.kind;
}
function confirmedApply(next: BatteryChargeState, submitted: BatteryChargeState | null, target: number, release: boolean) {
  if (!next.ok || !next.supported || next.preferenceSaved !== true || next.requestedLimit !== target) return false;
  const sameDevice = sameChargeDevice(submitted, next);
  // BatteryHost checks the recovery owner even when the preceding transport read was unavailable.
  if (release) return (sameDevice || (!submitted?.ok && !submitted?.model)) &&
    next.kind === 'software-bypass-threshold' && !next.managed && next.verification === 'unmanaged';
  if (!sameDevice || !next.managed) return false;
  if (next.kind === 'software-bypass-threshold') return target < 100 && next.verification === 'software-active';
  return next.verification === 'acknowledged' || (next.verification === 'readback' && next.currentLimit === target);
}
function stopTimer() { if (timer) clearTimeout(timer); timer = undefined; }
function scheduleRead() {
  stopTimer();
  if (!active || retiredPublication.value !== undefined || loading.value || busy.value) return;
  if (refreshQueued) { refreshQueued = false; void refresh(); return; }
  // Temporary failures get three bounded read-only attempts. Exhaustion stays
  // idle until a real foreground/power/route edge renews the budget.
  const retry = readFailures > 0;
  const delay = retry ? retryDelays[readFailures - 1] :
    (state.value?.supported || mayRunSoftware.value) ? 15000 : undefined;
  if (delay !== undefined) timer = setTimeout(() => { timer = undefined; void refresh(retry ? 'settings-retry' : 'settings-poll'); }, delay);
}
// A retired Apply may still be acknowledging firmware state in BatteryHost.
// Keep Apply exclusive until settlement, but let the new scope observe state.
function applyBlocksRead() {
  return busy.value && (applyPreflightEpoch === undefined || applyPreflightEpoch === generation);
}
function canReadCurrentPublication() {
  const live = captureBatteryChargePublication();
  const retired = retiredPublication.value;
  return !!live && (retired === undefined || live.stamp.powerPublicationRevision > retired);
}
function requestRead() {
  if (!active || !canReadCurrentPublication()) return;
  readFailures = 0;
  readyReadRepairSpent = false;
  if (loading.value || applyBlocksRead()) { refreshQueued = true; return; }
  void refresh();
}
async function refresh(source: Extract<BatteryChargeReadSource, `settings-${string}`> = 'settings-edge') {
  if (!active || loading.value || applyBlocksRead() || !canReadCurrentPublication()) return;
  const epoch = generation;
  const owner: NonNullable<typeof pendingRead> = { controller: new AbortController() };
  pendingRead = owner;
  refreshQueued = false; loading.value = true; retiredPublication.value = undefined; stopTimer();
  try {
    const next = await batteryCharge.get(owner.controller.signal, source);
    if (active && generation === epoch) {
      accept(next); error.value = preferenceWarning.value;
      // Known unsupported hardware stays idle. An unknown transport/host or a
      // temporarily unavailable known route can recover without a route switch.
      readFailures = !next.ok && (next.kind !== 'unsupported' || !next.model) ? readFailures + 1 : 0;
    }
  } catch (e) {
    if (active && generation === epoch) {
      if (e instanceof BatteryChargeReadRetired) {
        retiredPublication.value = e.publication;
        return;
      }
      readFailures++;
      error.value = '当前读取失败';
      if (state.value) state.value = { ...state.value, supported: false, currentLimit: null };
    }
  } finally {
    if (pendingRead === owner) {
      pendingRead = undefined;
      loading.value = false;
      if (active && generation !== epoch) requestRead();
      else if (retiredPublication.value !== undefined) requestRead();
      else if (!owner.confirmed || refreshQueued || !repairExhaustedRead(owner.confirmed)) scheduleRead();
    }
  }
}
async function apply(event: MouseEvent) {
  const trigger = event.currentTarget;
  if (!active || !canApply.value || !(trigger instanceof HTMLElement) ||
      !isControlAvailable(trigger) || !gamepadTargetInCurrentLayer(trigger)) return;
  const feedback = captureKeyFeedbackAction(event);
  const epoch = generation, target = Number(selected.value);
  const release = mayRunSoftware.value && target === 100;
  const submitted = state.value;
  const recovering = !release && canRecover.value;
  const origin = captureBatteryChargePublication();
  if (!origin) { error.value = '电源状态未确认，请稍后应用'; return; }
  const current = () => {
    const live = captureBatteryChargePublication();
    return active && generation === epoch && live?.key === origin.key &&
      live.stamp.powerPublicationRevision === origin.stamp.powerPublicationRevision;
  };
  const confirm = () => confirmSharedPowerPublication({ wire: origin.stamp, current }).catch(() => false);
  let fence = state.value?.fence ?? '';
  busy.value = true; stopTimer(); error.value = '';
  // Keep recovery available even if navigation hides the page before the write reply.
  if (!release && software.value && target < 100) mayRunSoftware.value = true;
  try {
    // The explicit Apply also acknowledges an uncertain firmware result with
    // a fresh read. Background reads never clear recovery or replay a write.
    if (recovering) {
      applyPreflightEpoch = epoch;
      const fresh = await batteryCharge.refresh(origin.stamp);
      if (!await confirm() || !current() || !gamepadTargetInCurrentLayer(trigger)) return;
      applyPreflightEpoch = undefined;
      const sameDevice = sameChargeDevice(submitted, fresh);
      if (!sameDevice) dirty.value = false;
      accept(fresh);
      if (!sameDevice || !fresh.ok || !fresh.supported || !fresh.choices.includes(target)) { error.value = '当前设置未确认'; return; }
      fence = fresh.fence;
    }
    const next = await (release ? batteryCharge.release({}, origin.stamp) : batteryCharge.set(fence, target, {}, origin.stamp));
    if (await confirm() && current()) {
      dirty.value = !next.ok || next.preferenceSaved === false; accept(next);
      if (release && next.ok) mayRunSoftware.value = false;
      if (!next.ok) error.value = batteryChargeStatus(next);
      else if (next.preferenceSaved === false) {
        preferenceWarning.value = '设备充电设置已接受，但' + (next.preferenceReason || '开机全局充电偏好未保存');
        error.value = preferenceWarning.value;
      } else preferenceWarning.value = '';
      if (feedback && confirmedApply(next, submitted, target, release)) feedback();
    } else if (active && generation === epoch) {
      retiredPublication.value = origin.stamp.powerPublicationRevision;
    }
  } catch {
    if (!current() || !await confirm() || !current()) {
      if (active && generation === epoch) retiredPublication.value = origin.stamp.powerPublicationRevision;
    } else {
      error.value = '当前设置未确认';
      if (software.value && target < 100) mayRunSoftware.value = true;
      if (state.value) state.value = { ...state.value, ok: false, supported: false, currentLimit: null, verification: 'unconfirmed' };
    }
  } finally {
    applyPreflightEpoch = undefined;
    busy.value = false;
    if (active && generation !== epoch) requestRead();
    else if (retiredPublication.value !== undefined) requestRead();
    else scheduleRead();
  }
}
function activate() {
  const visibility = getUiVisibilityState();
  if (!inPage || !visibility.documentVisible || !visibility.nativeWindowVisible || powerPaused.value || active) return;
  active = true; generation++; requestRead();
}
function suspend() { active = false; generation++; refreshQueued = false; stopTimer(); }
function retireRead() {
  if (!pendingRead) return;
  const retired = pendingRead;
  pendingRead = undefined;
  loading.value = false;
  retired.controller.abort();
}
function appeared() { if (!active) activate(); else if (!loading.value && !busy.value) requestRead(); }
function repairExhaustedRead(snapshot: SharedPowerLifecycleSnapshot) {
  if (!active || powerPaused.value || batteryPowerPaused(snapshot) || retiredPublication.value !== undefined || busy.value || readyReadRepairSpent ||
      snapshot.generation !== powerGeneration || snapshot.suspendSerial !== powerSuspendSerial ||
      snapshot.observedNotificationSequence !== powerNotificationSequence) return false;
  if (pendingRead) {
    if (readFailures === retryDelays.length) pendingRead.confirmed = snapshot;
    return false;
  }
  if (readFailures <= retryDelays.length) return false;
  readyReadRepairSpent = true;
  void refresh('settings-retry');
  return true;
}
onMounted(() => {
  let observedPower='';
  let observedAdmissionRevision: number | undefined;
  stopPower = onSharedPowerLifecycle(snapshot => {
    const paused = batteryPowerPaused(snapshot);
    const next=JSON.stringify([snapshot.generation,snapshot.suspendSerial,paused]);
    // Ready can overtake a pause during another subscriber's callback.
    const admissionRevision=snapshot.admissionRevision??0;
    const admissionChanged=observedAdmissionRevision!==undefined&&admissionRevision!==observedAdmissionRevision;
    observedAdmissionRevision=admissionRevision;
    // A notification can change the native request scope even when Ready stays visible.
    const sequence = snapshot.observedNotificationSequence;
    const notificationAdvanced = sequence !== undefined && powerNotificationSequence !== undefined && sequence > powerNotificationSequence;
    const retireNotificationWork = powerGeneration !== 0 && sequence !== powerNotificationSequence &&
      (pendingRead !== undefined || busy.value);
    powerNotificationSequence = sequence;
    if(next===observedPower&&!admissionChanged&&!retireNotificationWork){
      if(retiredPublication.value !== undefined) requestRead();
      else if(notificationAdvanced)repairExhaustedRead(snapshot);
      return;
    }
    observedPower=next;
    // A missed pause must still retire reads belonging to the old power cycle.
    const scopeChanged=powerGeneration!==0&&(snapshot.generation!==powerGeneration||snapshot.suspendSerial!==powerSuspendSerial);
    powerGeneration=snapshot.generation;
    powerSuspendSerial=snapshot.suspendSerial;
    powerPaused.value=paused;
    if(powerPaused.value||scopeChanged||admissionChanged||retireNotificationWork){suspend();retireRead();}
    if(!powerPaused.value)appeared();
  }, { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true, onReadyRecheck: repairExhaustedRead });
  stopVisibility = onUiVisibilityChange(({ documentVisible, nativeWindowVisible }) => {
    if (documentVisible && nativeWindowVisible) activate(); else suspend();
  });
  stopSource.push(onPowerSourceNotification('observed', requestRead));
  for (const event of readEvents) window.addEventListener(event, requestRead);
  for (const event of showEvents) window.addEventListener(event, appeared);
  for (const event of hideEvents) window.addEventListener(event, suspend);
});
onActivated(() => { inPage = true; activate(); });
onDeactivated(() => { inPage = false; suspend(); });
onBeforeUnmount(() => {
  inPage = false; suspend(); retireRead(); stopVisibility?.(); stopVisibility = undefined; stopPower?.(); stopPower = undefined;
  for (const stop of stopSource.splice(0)) stop();
  for (const event of readEvents) window.removeEventListener(event, requestRead);
  for (const event of showEvents) window.removeEventListener(event, appeared);
  for (const event of hideEvents) window.removeEventListener(event, suspend);
});
</script>
<template>
  <section class="card battery-charge-card" aria-label="充电上限" data-testid="battery-charge-settings">
    <h3 class="card-title"><InlineIcon name="battery" /> 充电上限</h3>
    <p class="description">部分厂家理解的[旁路供电]</p>
    <div class="charge-controls">
      <Dropdown v-if="options.length" :model-value="selected" :options="options" :disabled="busy || loading || !canSelect" aria-label="充电上限档位" placeholder="请选择充电上限" @update:model-value="selected = $event; dirty = true" />
      <span class="charge-status" role="status" aria-live="polite">{{ error || (state ? batteryChargeStatus(state) : '当前读取中…') }}</span>
      <button v-if="options.length" type="button" :disabled="!canApply" data-key-feedback-own-cue @click="apply">{{ busy ? '正在应用…' : '应用' }}</button>
    </div>
    <div class="health-row">
      <strong>电池健康</strong>
      <template v-if="health && !checkingHealth">
        <b>{{ health.percent }}%</b>
        <span v-if="health.fullMwh && health.designMwh" title="满充容量 / 设计容量">{{ Math.round(health.fullMwh / 100) / 10 }}/{{ Math.round(health.designMwh / 100) / 10 }}Wh</span>
        <span title="上次检测">{{ new Date(health.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) }}</span>
      </template>
      <span v-else-if="!checkingHealth">尚未检测</span>
      <button type="button" :disabled="checkingHealth" @click="refreshHealth">{{ checkingHealth ? '检测中…' : health ? '刷新' : '开始检测' }}</button>
    </div>
  </section>
</template>
<style scoped>
.description, .charge-status { color: var(--text-dim); font-size: 12px; line-height: 1.6; }
.description { margin: 4px 0 0; }
.charge-status { flex: 0 1 auto; min-width: 0; max-width: min(50%, 240px); overflow-wrap: anywhere; }
.charge-controls { display: flex; gap: 12px; align-items: center; max-width: 440px; margin-top: 12px; }
.charge-controls > :first-child { flex: 1; min-width: 0; }
button { flex-shrink: 0; padding: 8px 15px; min-height: 36px; border: 1px solid color-mix(in srgb, var(--text-dim) 28%, transparent); border-radius: 6px; background: var(--bg-input); color: var(--text); cursor: pointer; }
button:disabled { opacity: .45; cursor: default; }
.health-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
.health-row b { color: var(--accent); }
.health-row span { color: var(--text-dim); font-size: 12px; }
.health-row button { margin-left: auto; }
</style>
