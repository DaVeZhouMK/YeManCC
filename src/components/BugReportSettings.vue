<script setup lang="ts">
import { feedbackOnSwitch } from '@/bridge/keyFeedback';
import Dropdown from './Dropdown.vue';
import InlineIcon from './InlineIcon.vue';
import { bugReportView as view, setBugReportPreference, upload } from '../bug-report/client';
import { HOURS } from '../bug-report/queue';

const options = HOURS.map(value => ({ value, label: `${value} 小时` }));
function toggleAutomatic(event: MouseEvent) {
  return feedbackOnSwitch(event, !view.value.enabled, () => view.value.enabled, async (enabled, accepted) => {
    if (await setBugReportPreference({ enabled })) accepted();
  });
}
async function chooseInterval(value: string | number, accepted: () => void) {
  if (typeof value === 'number' && options.some(option => option.value === value) &&
      await setBugReportPreference({ hours: value })) accepted();
}
</script>

<template>
  <section class="card bug-report" aria-labelledby="bug-report-title">
    <h3 id="bug-report-title" class="card-title">上传 Bug</h3>
    <div class="bug-report-controls">
      <button type="button" :disabled="!view.available || view.busy" @click="upload()"><InlineIcon name="globe" />{{ view.busy ? '上传中…' : '手动上传' }}</button>
      <button type="button" role="switch" :disabled="!view.available" :aria-checked="view.enabled" aria-label="自动上传" data-key-feedback-own-cue @click="toggleAutomatic">自动上传 · {{ view.enabled ? '开' : '关' }}</button>
      <Dropdown :options="options" :model-value="view.hours" :disabled="!view.available" aria-label="自动上传间隔" :commit="chooseInterval" />
    </div>
    <p class="muted body" role="status">{{ view.info || (!view.available ? '本地上报状态不可用' : !view.configured ? '上报服务未配置' : `待上传 ${view.count} 条`) }}</p>
    <p class="muted body">公开 GitHub 问题单仅含故障代码、版本和适用的标准机型或页面，不含日志、账号或文件路径。</p>
  </section>
</template>

<style scoped>
.bug-report { display: grid; gap: 8px; min-width: 0; }
.bug-report p { margin: 0; }
.bug-report-controls { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.bug-report-controls button { display: inline-flex; justify-content: center; align-items: center; gap: 4px; min-width: 0; min-height: 38px; padding: 4px; font-size: 13px; color: var(--text); background: var(--bg-input); border: 1px solid var(--border); border-radius: 6px; cursor: pointer; }
.bug-report-controls button[aria-checked='true'] { border-color: var(--accent); background: var(--accent-surface); }
.bug-report-controls button:disabled { cursor: default; opacity: .6; }
.bug-report-controls button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.bug-report-controls :deep(.dd-trigger) { min-height: 38px; }
</style>
