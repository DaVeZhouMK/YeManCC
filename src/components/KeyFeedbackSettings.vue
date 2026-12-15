<script lang="ts">
import { ref } from 'vue';
import { readKeyFeedback, type KeyFeedbackChannel, type KeyFeedbackLevel, type KeyFeedbackSettings } from '@/bridge/keyFeedback';

const saved = ref(readKeyFeedback(undefined));
const effective = ref({ ...saved.value });
const saving = ref(false);
const policyReadRequired = ref(false);
const saveError = ref('');
let editEpoch = 0;
// A remounted panel must not clear an unpersisted runtime mute.
const mute = { sound: false, vibration: false };
function restricted(policy: KeyFeedbackSettings): KeyFeedbackSettings {
  return { ...policy, sound: policy.sound && !mute.sound, vibration: policy.vibration && !mute.vibration };
}
</script>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue';
import Dropdown from './Dropdown.vue';
import { readKeyFeedbackConfig, saveKeyFeedbackLevel } from '@/bridge/settingsRepository';
import { publishKeyFeedbackSettings, recoverKeyFeedbackStartupPolicy } from '@/bridge/keyFeedback';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';

const levels = [{value:-1,label:'关闭'}, {value:0,label:'轻'}, {value:1,label:'普通'}, {value:2,label:'重'}];
const ready = ref(false);
const readError = ref('');
const recovering = ref(false);
let disposed = false;
let stopPower: (() => void) | undefined;
let lastRecoveryScope: string | undefined;

function recoveryKey(permit: ReturnType<typeof captureSharedPowerPublicationPermit>) {
  return permit && `${permit.operationKey}:${permit.wire.powerPublicationRevision}`;
}

async function recoverPolicy() {
  if (disposed || saving.value || recovering.value || !policyReadRequired.value) return;
  const permit = captureSharedPowerPublicationPermit();
  const scope = recoveryKey(permit);
  if (!permit || !scope || scope === lastRecoveryScope) return;
  lastRecoveryScope = scope;
  recovering.value = true;
  const current = () => !disposed && permit.current();
  try {
    const config = await readKeyFeedbackConfig({ current, wire: permit.wire });
    if (!current()) return;
    if (!config) throw Error('settings-not-ready');
    saved.value = readKeyFeedback(config.policy);
    effective.value = restricted(saved.value);
    policyReadRequired.value = false;
    saveError.value = '';
    readError.value = '';
    ready.value = true;
    publishKeyFeedbackSettings(effective.value);
  } catch {
    if (current()) readError.value = '无法读取按键反馈设置';
  } finally {
    recovering.value = false;
    if (recoveryKey(captureSharedPowerPublicationPermit()) !== scope) void recoverPolicy();
  }
}

function syncRecovery() {
  if (disposed) return;
  if (!policyReadRequired.value) {
    stopPower?.();
    stopPower = undefined;
    return;
  }
  stopPower ??= onSharedPowerLifecycle(() => { void recoverPolicy(); },
    { observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true });
  void recoverPolicy();
}

onBeforeUnmount(() => { disposed = true; stopPower?.(); });
watch([saving, policyReadRequired], syncRecovery);

onMounted(async () => {
  if (policyReadRequired.value) { syncRecovery(); return; }
  if (saving.value) { ready.value = true; return; }
  const epoch = editEpoch;
  try {
    const config = await readKeyFeedbackConfig();
    if (disposed) return;
    if (!config) throw new Error('settings-not-ready');
    if (epoch === editEpoch) {
      saved.value = readKeyFeedback(config.policy);
      effective.value = restricted(saved.value);
      recoverKeyFeedbackStartupPolicy(effective.value, config.baseVibration);
    }
    ready.value = true;
  } catch {
    if (!disposed) readError.value = '无法读取按键反馈设置';
  }
});

async function commit(channel: KeyFeedbackChannel, level: KeyFeedbackLevel) {
  if (!ready.value || saving.value || recovering.value || disposed) return;
  const prior = saved.value;
  const selected = channel === 'sound' ? prior.soundIntensity ?? 1 : prior.intensity;
  const wasMutedByGain = channel === 'sound' && level >= 0 && (prior.volume === 0 || effective.value.volume === 0);
  if (!mute[channel] && !wasMutedByGain && prior[channel] === (level >= 0) && (level === -1 || level === selected)) return;
  const permit = captureSharedPowerPublicationPermit();
  saving.value = true;
  ++editEpoch;
  saveError.value = '';
  const active = effective.value;
  if (level === -1) mute[channel] = true;
  const safe = restricted(active);
  if (safe.sound !== active.sound || safe.vibration !== active.vibration) {
    effective.value = safe;
    publishKeyFeedbackSettings(safe);
  }
  try {
    if (!permit) throw Error('电源状态未确认');
    const { conflict, policy } = await saveKeyFeedbackLevel(channel, prior, level, permit);
    if (!permit.current()) throw Error('settings-power-superseded');
    policyReadRequired.value = false;
    saved.value = policy;
    if (!conflict) mute[channel] = false;
    else saveError.value = '按键反馈设置已在别处更改，请重试';
    effective.value = restricted(policy);
    publishKeyFeedbackSettings(effective.value);
  } catch {
    if (permit && !permit.current()) {
      lastRecoveryScope = undefined;
      policyReadRequired.value = true;
    }
    saveError.value = permit?.current() ? '未能保存按键反馈设置，请重试' : '电源状态已变化，未确认保存，请在恢复后重试';
  } finally {
    saving.value = false;
  }
}

function setSound(value: string | number) {
  if (value === -1 || value === 0 || value === 1 || value === 2) void commit('sound', value);
}

function setVibration(value: string | number) {
  if (value === -1 || value === 0 || value === 1 || value === 2) void commit('vibration', value);
}
</script>

<template>
  <section class="card key-feedback-settings" aria-label="按键反馈">
    <h3 class="card-title">按键反馈</h3>
    <div class="feedback-level"><span>声音强度</span><Dropdown aria-label="声音强度" navigation-feedback-only :options="levels" :disabled="!ready || saving || recovering"
      :model-value="effective.sound && effective.volume > 0 ? effective.soundIntensity ?? 1 : -1" @update:model-value="setSound" /></div>
    <div class="feedback-level"><span>震动强度</span><Dropdown aria-label="震动强度" navigation-feedback-only :options="levels" :disabled="!ready || saving || recovering"
      :model-value="effective.vibration ? effective.intensity : -1" @update:model-value="setVibration" /></div>
    <p v-if="readError || saveError" role="status" class="key-feedback-error">{{ readError || saveError }}</p>
  </section>
</template>

<style scoped>
.key-feedback-settings { display: grid; gap: 6px; }
.feedback-level { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 9rem); align-items: center; gap: 12px; }
.key-feedback-error { margin: 0; color: var(--text-dim); font-size: 12px; }
</style>
