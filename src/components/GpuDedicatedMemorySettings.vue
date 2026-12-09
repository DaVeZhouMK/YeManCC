<script setup lang="ts">
import { computed, ref, onMounted, onActivated, onDeactivated, onBeforeUnmount } from 'vue';
import Dropdown from './Dropdown.vue';
import { captureKeyFeedbackAction } from '@/bridge/keyFeedback';
import { gamepadTargetInCurrentLayer, isControlAvailable } from '@/gamepad/controlScope';
import { onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';
import { captureDedicatedMemoryPower, gpuDedicatedMemory, parseDedicatedMemorySnapshot, formatDedicatedCapacity, dedicatedOptionLabel,
  dedicatedMemoryStatus, type DedicatedMemoryPower, type DedicatedMemorySnapshot } from '@/bridge/gpuDedicatedMemory';
const snapshot = ref<DedicatedMemorySnapshot | null>(null);
const draft = ref(''), busy = ref(false), error = ref(''), clock = ref(Date.now());
let inPage = true, active = false, generation = 0, receivedAt = 0;
let pendingRead: AbortController | null = null;
let snapshotPermit: DedicatedMemoryPower | null = null;
let powerKey: string | undefined, stopPower: (() => void) | undefined;
let powerPublication: number | undefined;
let refreshRequested = false;
let timer: ReturnType<typeof setInterval> | undefined;
const visible = computed(() => !!snapshot.value && clock.value - receivedAt >= 0 && clock.value - receivedAt <= 30000);
const options = computed(() => (snapshot.value?.options ?? []).map(o => ({ value: o.id, label: dedicatedOptionLabel(o) })));
const dirty = computed(() => !!snapshot.value && draft.value !== snapshot.value.selected);
const status = computed(() => snapshot.value ? dedicatedMemoryStatus(snapshot.value) : '');
function clearTimer() { if (timer !== undefined) clearInterval(timer); timer = undefined; }
function sameAdapter(before: DedicatedMemorySnapshot, after: DedicatedMemorySnapshot | null): after is DedicatedMemorySnapshot {
  return !!after && after.pnpId === before.pnpId && after.driverVersion === before.driverVersion &&
    after.provider === before.provider && after.luid === before.luid;
}
function clearSnapshot() {
  snapshot.value = null; snapshotPermit = null; draft.value = ''; clearTimer();
}
function accept(raw: unknown, permit: DedicatedMemoryPower, fromWrite = false) {
  const next = parseDedicatedMemorySnapshot(raw, !fromWrite);
  const previous = snapshot.value;
  const keepDraft = !fromWrite && previous && draft.value !== previous.selected && sameAdapter(previous, next) &&
    next.options.some(o => o.id === draft.value);
  snapshot.value = next;
  receivedAt = Date.now(); clock.value = receivedAt;
  if (!next) { clearSnapshot(); return null; }
  snapshotPermit = permit;
  if (!keepDraft) draft.value = next.selected;
  if (active && timer === undefined) timer = setInterval(() => { clock.value = Date.now(); void refresh(); }, 15000);
  return next;
}
function drainRefresh() {
  if (!active || busy.value || pendingRead || !refreshRequested) return;
  refreshRequested = false;
  void refresh();
}
function retireRead() {
  const read = pendingRead;
  pendingRead = null;
  read?.abort();
}
async function refresh(feedback?: () => void) {
  if (!active || busy.value || pendingRead) return;
  const permit = captureDedicatedMemoryPower();
  if (!permit) return;
  const current = feedback && snapshotPermit?.current() ? snapshot.value : null;
  const ticket = new AbortController(), epoch = generation; pendingRead = ticket;
  try {
    const raw = await gpuDedicatedMemory.read(permit, ticket.signal);
    if (active && epoch === generation && pendingRead === ticket && permit.current()) {
      const next = accept(raw, permit);
      if (feedback && current && sameAdapter(current, next)) feedback();
    }
  } catch {
    if (active && epoch === generation && pendingRead === ticket && permit.current()) clearSnapshot();
  } finally {
    if (pendingRead === ticket) {
      pendingRead = null;
      drainRefresh();
    }
  }
}
function ownsDeviceAction(event: MouseEvent) {
  const trigger = event.currentTarget;
  return trigger instanceof HTMLElement && isControlAvailable(trigger) && gamepadTargetInCurrentLayer(trigger);
}
function readCurrent(event: MouseEvent) {
  if (!ownsDeviceAction(event)) return;
  error.value = ''; void refresh(captureKeyFeedbackAction(event));
}
function select(raw: string | number) { draft.value = String(raw); error.value = ''; }
async function save(event: MouseEvent) {
  const current = snapshot.value;
  if (!active || !visible.value || !current || !dirty.value || busy.value || Date.now() - receivedAt < 0 || Date.now() - receivedAt > 30000 ||
      !ownsDeviceAction(event)) return;
  const permit = snapshotPermit;
  if (!permit?.current()) {
    clearSnapshot(); refreshRequested = true; drainRefresh(); return;
  }
  const feedback = captureKeyFeedbackAction(event);
  const option = draft.value;
  busy.value = true; error.value = '';
  const epoch = ++generation;
  try {
    const raw = await gpuDedicatedMemory.save(current.fence, option, permit);
    if (active && epoch === generation && permit.current()) {
      const next = accept(raw, permit, true);
      // The same request must prove configuration readback, not post-reboot capacity adoption.
      if (feedback && sameAdapter(current, next) && next.ok && next.selected === option &&
          next.pendingOption === option && next.writeDiagnostics?.configurationReadback === true) feedback();
      if (raw && typeof raw === 'object' && 'ok' in raw && raw.ok !== true)
        error.value = '保存未确认，请读取';
    }
  } catch {
    if (active && epoch === generation && permit.current()) {
      clearSnapshot();
      error.value = '保存未确认';
    }
  } finally {
    busy.value = false;
    if (active) { refreshRequested = true; drainRefresh(); }
  }
}
function activate() {
  if (!inPage || document.hidden || active) return;
  active = true; ++generation;
  stopPower = onSharedPowerLifecycle(state => {
    const next = state.known === true && !state.scopeReadbackPending && state.publicationRevision !== undefined
      ? sharedPowerOperationKey(state) : undefined;
    const publication = next === undefined ? undefined : state.publicationRevision;
    if (next === powerKey && publication === powerPublication) return;
    const changedScope = next !== powerKey;
    powerKey = next; powerPublication = publication; ++generation;
    retireRead();
    if (changedScope) clearSnapshot();
    refreshRequested = !!next;
    drainRefresh();
  }, {observeSuspendSerial:true, observeNotificationSequence:true, observePublicationRevision:true});
}
function suspend() {
  active = false; ++generation;
  stopPower?.(); stopPower = undefined; powerKey = undefined; powerPublication = undefined; refreshRequested = false;
  retireRead();
  clearSnapshot();
}
function visibilityChanged() { if (document.hidden) suspend(); else activate(); }
function focusChanged() { if (active) void refresh(); }
onMounted(() => { activate(); document.addEventListener('visibilitychange', visibilityChanged); window.addEventListener('focus', focusChanged); });
onActivated(() => { inPage = true; activate(); });
onDeactivated(() => { inPage = false; suspend(); });
onBeforeUnmount(() => {
  inPage = false; suspend(); document.removeEventListener('visibilitychange', visibilityChanged); window.removeEventListener('focus', focusChanged);
});
</script>
<template>
  <section v-if="visible && snapshot" class="card dedicated-memory" aria-label="专用显存设置">
    <h3 class="card-title">专用显存</h3>
    <div class="memory-current">
      <span>当前</span><strong data-testid="dedicated-current">{{ formatDedicatedCapacity(snapshot.dedicatedBytes) }}</strong>
      <button type="button" :disabled="busy" data-key-feedback-own-cue @click="readCurrent">读取</button>
    </div>
    <div class="memory-edit">
      <Dropdown :model-value="draft" :options="options" :disabled="busy" width="140px" aria-label="专用显存容量" @update:model-value="select" />
      <button type="button" :disabled="busy || !dirty" data-key-feedback-own-cue @click="save">{{ busy ? '保存中' : '保存' }}</button>
    </div>
    <p v-if="status" class="memory-status" role="status">{{ status }}</p>
    <p v-if="error" class="memory-error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>
.dedicated-memory { display: flex; flex-direction: column; gap: 12px; }
.card-title { margin: 0; font-size: 14px; font-weight: 600; }
.memory-current, .memory-edit { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.memory-current strong { color: var(--accent); font-size: 20px; }
.memory-status, .memory-error { margin: 0; font-size: 13px; line-height: 1.6; }
.memory-error { color: var(--danger); }
button { padding: 6px 12px; border: 1px solid color-mix(in srgb, var(--text-dim) 28%, transparent); border-radius: 6px; background: var(--bg-input); color: var(--text); cursor: pointer; }
button:disabled { opacity: .45; cursor: default; }
</style>
