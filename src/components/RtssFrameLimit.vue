<script setup lang="ts">
import { ref, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import FrameRatePair from './FrameRatePair.vue';
import { frameRatePair, loadGlobalFrameRates, saveGlobalFrameRate, applyIndependentFrameRates, onFrameRatesChanged, type FrameRateSide, type FrameRateSetting } from '@/bridge/frameRateLimits';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey } from '@/bridge/powerLifecycleState';

const pair = ref(frameRatePair({}));
const busy = ref(false);
const powerReady = ref(false);
const error = ref('');
let active = false;
let revision = 0;
let observedPowerKey: string | undefined;
let stopPower: (() => void) | undefined;
let stopFrames: (() => void) | undefined;
let edit: { current: () => boolean; cancellation: AbortController } | undefined;

function readPowerKey() {
  const power = getSharedPowerLifecycle();
  return power?.known === true ? sharedPowerOperationKey(power) : undefined;
}

function retireEdit() {
  const retired = edit;
  edit = undefined;
  busy.value = false;
  retired?.cancellation.abort();
}

async function refresh() {
  const key = readPowerKey();
  if (!active || !key || busy.value) return;
  const request = ++revision;
  const current = () => active && revision === request && readPowerKey() === key;
  try {
    const loaded = await loadGlobalFrameRates(undefined, current);
    if (current()) pair.value = loaded;
  } catch (cause) {
    if (current()) error.value = '锁帧读取失败：' + (cause as Error).message;
  }
}

function observePower() {
  if (!active) return;
  const key = readPowerKey();
  powerReady.value = Boolean(captureSharedPowerPublicationPermit());
  if (edit && !edit.current()) retireEdit();
  if (key === observedPowerKey) return;
  observedPowerKey = key;
  ++revision;
  error.value = '';
  if (key) void refresh();
}

async function commit(side: FrameRateSide, value: FrameRateSetting) {
  if (!active || busy.value) return;
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return;
  const cancellation = new AbortController();
  const request = { current: () => active && !cancellation.signal.aborted && permit.current(), cancellation };
  const check = () => {
    if (!request.current()) throw new Error('电源状态已变化，请重新调整');
  };
  const confirm = async () => {
    check();
    if (!await confirmSharedPowerPublication(permit, cancellation.signal))
      throw new Error('电源状态尚未就绪，请重新调整');
    check();
  };
  edit = request;
  ++revision;
  busy.value = true;
  error.value = '';
  try {
    const saved = await saveGlobalFrameRate(side, value, { ...permit.wire, check, confirm });
    if (!request.current()) return;
    pair.value = saved;
    await applyIndependentFrameRates(request.current);
  } catch (cause) {
    if (request.current()) error.value = '锁帧保存失败：' + (cause as Error).message;
  } finally {
    const retired = !request.current();
    if (edit === request) retireEdit();
    // A write can have reached disk before revocation. Read its settled state in the current period.
    if (retired || error.value) void refresh();
  }
}

function activate() {
  if (active) return;
  active = true;
  observePower();
}

function deactivate() {
  active = false;
  observedPowerKey = undefined;
  powerReady.value = false;
  ++revision;
  retireEdit();
}

onMounted(() => {
  active = true;
  stopFrames = onFrameRatesChanged(value => {
    if (!active || !readPowerKey()) return;
    ++revision;
    pair.value = value;
  });
  stopPower = onSharedPowerLifecycle(observePower, {
    observeSuspendSerial: true,
    observeNotificationSequence: true,
    observePublicationRevision: true,
  });
});
onActivated(activate);
onDeactivated(deactivate);
onUnmounted(() => {
  deactivate();
  stopPower?.();
  stopFrames?.();
});
</script>
<template>
  <slot :pair="pair" :busy="busy || !powerReady" :error="error" :commit="commit">
    <section class="card rtss-frame-limit" data-gp-group="rtss-frame-limit">
      <FrameRatePair :values="pair" :disabled="busy || !powerReady" @commit="commit"/>
      <p v-if="error" class="frame-error" role="status">{{error}}</p>
    </section>
  </slot>
</template>
<style scoped>
.rtss-frame-limit {padding:12px 14px;}
.frame-error {color:var(--danger);font-size:12px;margin:8px 0 0;}
</style>
