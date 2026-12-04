<script lang="ts">
import { ref } from 'vue';
import { readKeyFeedback, type KeyFeedbackSettings } from '@/bridge/keyFeedback';

const saved = ref(readKeyFeedback(undefined));
const effective = ref({ ...saved.value });
const saving = ref(false);
const saveError = ref('');
let editEpoch = 0;
// A remounted panel must not clear an unpersisted runtime mute.
const mute = { sound: false, vibration: false };
function restricted(policy: KeyFeedbackSettings): KeyFeedbackSettings {
  return { ...policy, sound: policy.sound && !mute.sound, vibration: policy.vibration && !mute.vibration };
}
</script>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import Dropdown from './Dropdown.vue';
import { readKeyFeedbackConfig, updateSettingsWithReceipt } from '@/bridge/settingsRepository';
import { publishKeyFeedbackSettings, recoverKeyFeedbackStartupPolicy } from '@/bridge/keyFeedback';

const levels = [{value:-1,label:'关闭'}, {value:0,label:'轻'}, {value:1,label:'普通'}, {value:2,label:'重'}];
const ready = ref(false);
const readError = ref('');
let disposed = false;
onBeforeUnmount(() => { disposed = true; });

onMounted(async () => {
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

async function commit(channel: 'sound' | 'vibration', patch: Partial<KeyFeedbackSettings>) {
  if (!ready.value || saving.value || disposed) return;
  const prior = saved.value;
  const entries = Object.entries(patch) as [keyof KeyFeedbackSettings, boolean | number][];
  const wasMutedByGain = patch.sound === true && (prior.volume === 0 || effective.value.volume === 0);
  if (!mute[channel] && !wasMutedByGain && entries.every(([key, value]) => prior[key] === value && effective.value[key] === value)) return;
  saving.value = true;
  ++editEpoch;
  saveError.value = '';
  const active = effective.value;
  if (patch[channel] === false) mute[channel] = true;
  const safe = restricted(active);
  if (safe.sound !== active.sound || safe.vibration !== active.vibration) {
    effective.value = safe;
    publishKeyFeedbackSettings(safe);
  }
  try {
    const committed = await updateSettingsWithReceipt(settings => {
      const raw = settings.ui.keyFeedback;
      const next = { ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}), ...patch };
      if (patch.sound === true && readKeyFeedback(raw).volume === 0) next.volume = 100;
      settings.ui.keyFeedback = next;
    }, settings => readKeyFeedback(settings.ui.keyFeedback));
    saved.value = committed;
    // A concurrent volume write can mute an otherwise matching enabled tier.
    const matched = entries.every(([key, value]) => committed[key] === value) &&
      (patch.sound !== true || committed.volume > 0);
    if (matched) mute[channel] = false;
    else saveError.value = '按键反馈设置已在别处更改，请重试';
    effective.value = restricted(committed);
    publishKeyFeedbackSettings(effective.value);
  } catch {
    saveError.value = '未能保存按键反馈设置，请重试';
  } finally {
    saving.value = false;
  }
}

function setSound(value: string | number) {
  if (value === -1) void commit('sound', { sound: false });
  else if (value === 0 || value === 1 || value === 2)
    void commit('sound', { sound: true, soundIntensity: value });
}

function setVibration(value: string | number) {
  if (value === -1) void commit('vibration', { vibration: false });
  else if (value === 0 || value === 1 || value === 2)
    void commit('vibration', { vibration: true, intensity: value });
}
</script>

<template>
  <section class="card key-feedback-settings" aria-label="按键反馈">
    <h3 class="card-title">按键反馈</h3>
    <div class="feedback-level"><span>声音强度</span><Dropdown aria-label="声音强度" navigation-feedback-only :options="levels" :disabled="!ready || saving"
      :model-value="effective.sound && effective.volume > 0 ? effective.soundIntensity ?? 1 : -1" @update:model-value="setSound" /></div>
    <div class="feedback-level"><span>震动强度</span><Dropdown aria-label="震动强度" navigation-feedback-only :options="levels" :disabled="!ready || saving"
      :model-value="effective.vibration ? effective.intensity : -1" @update:model-value="setVibration" /></div>
    <p v-if="readError || saveError" role="status" class="key-feedback-error">{{ readError || saveError }}</p>
  </section>
</template>

<style scoped>
.key-feedback-settings { display: grid; gap: 6px; }
.feedback-level { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 9rem); align-items: center; gap: 12px; }
.key-feedback-error { margin: 0; color: var(--text-dim); font-size: 12px; }
</style>
