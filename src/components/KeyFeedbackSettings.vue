<script setup lang="ts">
import { onMounted, ref } from 'vue';
import Dropdown from './Dropdown.vue';
import { getSettingsRecoveryState, readSettingsSection, updateSettings } from '@/bridge/settingsRepository';
import { publishKeyFeedbackSettings, readKeyFeedback, type KeyFeedbackSettings } from '@/bridge/keyFeedback';

const levels = [{value:-1,label:'关闭'}, {value:0,label:'轻'}, {value:1,label:'普通'}, {value:2,label:'重'}];
const saved = ref(readKeyFeedback(undefined));
const effective = ref({ ...saved.value });
const busy = ref(true);
const error = ref('');

onMounted(async () => {
  try {
    const ui = await readSettingsSection('ui');
    if (getSettingsRecoveryState().status !== 'ready') throw new Error('settings-not-ready');
    saved.value = readKeyFeedback(ui.keyFeedback);
    effective.value = { ...saved.value };
    busy.value = false;
  } catch {
    error.value = '无法读取按键反馈设置';
  }
});

async function commit(patch: Partial<KeyFeedbackSettings>) {
  if (busy.value) return;
  const prior = saved.value;
  const desired = { ...prior, ...patch };
  const wasMutedByGain = patch.sound === true && (prior.volume === 0 || effective.value.volume === 0);
  if (!wasMutedByGain && Object.entries(patch).every(([key, value]) => prior[key as keyof KeyFeedbackSettings] === value &&
      effective.value[key as keyof KeyFeedbackSettings] === value)) return;
  busy.value = true;
  error.value = '';
  const active = effective.value;
  const safe = { ...active, sound: active.sound && desired.sound,
    volume: desired.volume === 0 ? 0 : active.volume, vibration: active.vibration && desired.vibration };
  if (safe.sound !== active.sound || safe.volume !== active.volume || safe.vibration !== active.vibration) {
    effective.value = safe;
    publishKeyFeedbackSettings(safe);
  }
  let committed = desired;
  try {
    await updateSettings(settings => {
      committed = { ...readKeyFeedback(settings.ui.keyFeedback), ...patch };
      // Only re-enable a zero gain in the current transaction, not a stale panel snapshot.
      if (patch.sound === true && committed.volume === 0) committed.volume = 100;
      settings.ui.keyFeedback = committed;
    });
    saved.value = committed;
    effective.value = committed;
    publishKeyFeedbackSettings(committed);
  } catch {
    error.value = '未能保存按键反馈设置，请重试';
  } finally {
    busy.value = false;
  }
}

function setSound(value: string | number) {
  if (value === -1) void commit({ sound: false });
  else if (value === 0 || value === 1 || value === 2)
    void commit({ sound: true, soundIntensity: value });
}

function setVibration(value: string | number) {
  if (value === -1) void commit({ vibration: false });
  else if (value === 0 || value === 1 || value === 2) void commit({ vibration: true, intensity: value });
}
</script>

<template>
  <section class="card key-feedback-settings" aria-label="按键反馈" data-key-feedback-silent>
    <h3 class="card-title">按键反馈</h3>
    <div class="feedback-level"><span>声音强度</span><Dropdown aria-label="声音强度" :options="levels" :disabled="busy"
      :model-value="effective.sound && effective.volume > 0 ? effective.soundIntensity ?? 1 : -1" @update:model-value="setSound" /></div>
    <div class="feedback-level"><span>震动强度</span><Dropdown aria-label="震动强度" :options="levels" :disabled="busy"
      :model-value="effective.vibration ? effective.intensity : -1" @update:model-value="setVibration" /></div>
    <p v-if="error" role="status" class="key-feedback-error">{{ error }}</p>
  </section>
</template>

<style scoped>
.key-feedback-settings { display: grid; gap: 6px; }
.feedback-level { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 9rem); align-items: center; gap: 12px; }
.key-feedback-error { margin: 0; color: var(--text-dim); font-size: 12px; }
</style>
