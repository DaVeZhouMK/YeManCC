<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Slider from '@/components/Slider.vue';
import { isNativeRuntime, on } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import { STEAM_DECK_MOUSE_DEFAULT, steamDeckMouseGet, steamDeckMouseSet, steamDeckMouseMessage, type SteamDeckMouseState } from '@/bridge/steamDeckMouse';

const props = withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false });
const state = ref<SteamDeckMouseState | null>(null);
const value = ref(STEAM_DECK_MOUSE_DEFAULT);
const loading = ref(true);
const saving = ref(false);
const failure = ref('');
let generation = 0;
let reading: { controller: AbortController; confirmed: boolean; canRetry: boolean; overtaken: boolean } | undefined;
let writing: AbortController | undefined;
let debounce: ReturnType<typeof window.setTimeout> | undefined;
let queuedPercent: number | undefined;
let disposed = false;
let stopUpdated: (() => void) | undefined;
let stopPower: (() => void) | undefined;
let powerScope: string | undefined;
function currentPower(snapshot: SharedPowerLifecycleSnapshot | null = getSharedPowerLifecycle()) {
  if (isNativeRuntime !== true) return 'browser';
  const key = sharedPowerOperationKey(snapshot), revision = snapshot?.publicationRevision;
  return key && snapshot?.known === true && !snapshot.scopeReadbackPending &&
    typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 ? `${key}:${revision}` : undefined;
}
function admitted() { return !disposed && powerScope !== undefined && powerScope === currentPower(); }
function clearDraft() {
  if (debounce !== undefined) window.clearTimeout(debounce);
  debounce = undefined;
  queuedPercent = undefined;
}
const hint = computed(() => {
  if (failure.value) return failure.value;
  if (loading.value) return '正在读取 Steam 桌面布局…';
  if (state.value?.waitingAccount) return '待办已保留，等待原 Steam 账号连接。';
  if (!state.value?.available) return steamDeckMouseMessage(state.value?.reason);
  if (state.value.error) return steamDeckMouseMessage(state.value.error);
  if (state.value.pending) return `已排队${state.value.desiredPercent ?? state.value.percent}% 重新启动Steam后应用`;
  if (state.value.percent > 300) return '当前 Steam 值超出滑块范围，不会自动改写。';
  if (state.value.steamRunning && !state.value.liveAvailable && state.value.liveReason) return steamDeckMouseMessage(state.value.liveReason);
  return '';
});
function accept(next: SteamDeckMouseState): void {
  state.value = next;
  if (!next.error) failure.value = ''; // A recovered native receipt replaces a stale local failure.
  if (queuedPercent === undefined && debounce === undefined) value.value = next.pending ? next.desiredPercent ?? next.percent : next.percent;
}
async function confirmReceipt(permit: ReturnType<typeof captureSharedPowerPublicationPermit>, signal: AbortSignal) {
  if (isNativeRuntime !== true) return;
  if (!permit || !await confirmSharedPowerPublication(permit, signal)) {
    throw new Error(steamDeckMouseMessage('steam-mouse-power-expired'));
  }
}
async function refresh(canRetry = true): Promise<void> {
  if (!admitted() || reading || saving.value) return;
  const permit = captureSharedPowerPublicationPermit();
  const attempt = reading = { controller: new AbortController(), confirmed: false, canRetry, overtaken: false };
  const ticket = ++generation;
  let retry = false;
  loading.value = true;
  try {
    const next = await steamDeckMouseGet(attempt.controller.signal, permit);
    if (admitted() && ticket === generation && !attempt.overtaken) {
      await confirmReceipt(permit, attempt.controller.signal);
      if (next.reason === 'steam-mouse-power-expired') throw new Error(steamDeckMouseMessage(next.reason));
      if (admitted() && ticket === generation && !attempt.overtaken) { accept(next); failure.value = ''; }
    }
  } catch (error) {
    if (admitted() && ticket === generation) {
      retry = attempt.confirmed;
      if (!retry && !attempt.overtaken) { state.value = null; failure.value = `无法读取 Steam 桌面布局：${error instanceof Error ? error.message : String(error)}`; }
    }
  } finally {
    if (reading === attempt) reading = undefined;
    if (admitted() && ticket === generation) {
      if (retry || attempt.overtaken) void refresh(retry ? false : canRetry);
      else loading.value = false;
    }
  }
}
async function commit(percent: number, original = powerScope): Promise<void> {
  if (original !== powerScope || !admitted()) return;
  if (debounce !== undefined) { window.clearTimeout(debounce); debounce = undefined; }
  if (!admitted() || props.disabled || loading.value || !state.value?.available) return;
  if (saving.value) { queuedPercent = percent; return; }
  queuedPercent = undefined;
  const ticket = ++generation;
  const permit = captureSharedPowerPublicationPermit();
  const attempt = writing = new AbortController();
  saving.value = true;
  failure.value = '';
  try {
    const next = await steamDeckMouseSet(percent, attempt.signal, permit);
    if (!admitted() || ticket !== generation) return;
    await confirmReceipt(permit, attempt.signal);
    if (!admitted() || ticket !== generation) return;
    if (!next.ok) {
      if (next.available) state.value = next; // Preserve actual file readback even on an uncertain/live-save error.
      queuedPercent = undefined; // An unconfirmed write never authorizes a queued replay.
      failure.value = steamDeckMouseMessage(next.reason || next.error);
      value.value = state.value?.pending ? state.value.desiredPercent ?? state.value.percent : state.value?.percent ?? STEAM_DECK_MOUSE_DEFAULT;
      return;
    }
    accept(next);
  } catch (error) {
    if (admitted() && ticket === generation) {
      queuedPercent = undefined;
      failure.value = `灵敏度保存失败：${error instanceof Error ? error.message : String(error)}`;
      if (queuedPercent === undefined) value.value = state.value?.pending ? state.value.desiredPercent ?? state.value.percent : state.value?.percent ?? STEAM_DECK_MOUSE_DEFAULT;
    }
  } finally {
    if (writing === attempt) writing = undefined;
    if (admitted() && ticket === generation) {
      saving.value = false;
      const next = queuedPercent;
      queuedPercent = undefined;
      if (next !== undefined && next !== percent && !props.disabled) void commit(next, original);
    }
  }
}
function draft(percent: number): void {
  if (!admitted() || props.disabled || loading.value || !state.value?.available) return;
  value.value = percent;
  if (debounce !== undefined) window.clearTimeout(debounce);
  const original = powerScope;
  debounce = window.setTimeout(() => { if (original === powerScope) { debounce = undefined; void commit(percent, original); } }, 180);
}
watch(() => props.disabled, (disabled) => {
  if (disabled) clearDraft();
});
function retire() {
  ++generation;
  clearDraft();
  reading?.controller.abort(); writing?.abort();
  reading = writing = undefined;
}
function updatePower(snapshot: SharedPowerLifecycleSnapshot | null) {
  const next = currentPower(snapshot);
  if (next === powerScope) return;
  powerScope = next;
  retire();
  state.value = null; saving.value = false; loading.value = true; failure.value = '';
  if (next !== undefined) void refresh();
}
onMounted(() => {
  stopUpdated = on<SteamDeckMouseState>('steamDeckMouse.updated', (next) => {
    if (!admitted() || saving.value || debounce !== undefined || queuedPercent !== undefined) return;
    // A Native update has no power scope; read current state instead of applying its payload.
    if (isNativeRuntime === true) {
      // A read may have sampled before the notification arrived. Coalesce the
      // hint into one follow-up owned by that read, never by a successor scope.
      if (reading) reading.overtaken = true;
      else void refresh();
    }
    else { ++generation; loading.value = false; accept(next); }
  });
  if (isNativeRuntime === true) stopPower = onSharedPowerLifecycle(updatePower, {
    observeNotificationSequence: true, observeSuspendSerial: true, observePublicationRevision: true,
    onReadyRecheck: snapshot => {
      if (state.value || !admitted() || currentPower(snapshot) !== powerScope) return;
      if (!reading) void refresh();
      else if (reading.canRetry) reading.confirmed = true;
    },
  });
  updatePower(getSharedPowerLifecycle());
});
onActivated(() => { if (!saving.value) void refresh(); });
onBeforeUnmount(() => { disposed = true; stopPower?.(); stopUpdated?.(); retire(); });
</script>

<template>
  <div class="steamdeck-mouse-bubble">
    <Slider :model-value="value" @update:model-value="draft" label="SteamDeck鼠标灵敏度" unit="%" :min="1" :max="300" :step="5" :step-base="0" :accelerate="false"
      :disabled="disabled || loading || !state?.available" @commit="commit" />
    <p v-if="hint" class="sensitivity-hint" role="status" aria-live="polite">{{ hint }}</p>
  </div>
</template>

<style scoped>
.steamdeck-mouse-bubble{margin-top:10px;padding:10px;border:1px solid rgba(255,255,255,.07);border-radius:var(--radius-ctrl);background:color-mix(in srgb,var(--bg-input) 88%,transparent)}
.sensitivity-hint{margin:6px 0 0;color:var(--text-dim);font-size:10px;line-height:1.5;overflow-wrap:anywhere}
</style>
