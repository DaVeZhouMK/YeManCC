<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import Dropdown from './Dropdown.vue';
import { ccdState as ccd, ccdControlAvailable as visible, ccdOptions as options,
  managedCcdVerified, retryCurrentCcd, selectCcdMode, watchCcdSettingsTopology } from '@/bridge/ccdRuntime';
import { captureKeyFeedbackAction, feedbackOnGamepadReturn } from '@/bridge/keyFeedback';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';

const root = ref<HTMLElement | null>(null);
const draft = ref<number | string>(''), baseline = ref<number | string>('');
const receipt = computed(() => ccd.receipt);
const busy = computed(() => ccd.busy);
let active = false, generation = 0;
let stopTopology: (() => void) | undefined;
const dirty = computed(() => draft.value !== baseline.value);
const canApply = computed(() => visible.value && !busy.value && typeof draft.value === 'number' &&
  options.value.some(option => option.value === draft.value) &&
  (dirty.value || retryCurrentCcd.value));
const requested = computed(() => options.value.find(option => option.value === baseline.value)?.label ?? '尚未提交');
const unconfirmedText = computed(() => {
  const a = receipt.value?.affected;
  if (!a) return '';
  return [
    ['无法打开', a.openFailed], ['设置失败', a.setFailed], ['读回不匹配', a.verifyFailed],
    ['原状态未取得', a.captureFailed ?? 0], ['游戏策略接管', a.ownerChanged ?? 0], ['代次已变化', a.staleAborted ?? 0],
  ].filter(([, count]) => Number(count) > 0).map(([label, count]) => `${label} ${count}`).join(' · ');
});
const resultText = computed(() => {
  const r = receipt.value;
  if (!r) return '尚无本次应用回执';
  if (r.applicationState === 'applied') return '首轮目标已回读';
  if (r.applicationState === 'failed') return '已接受请求，目标应用失败';
  if (r.reason === 'process_inventory_unavailable') return '首轮未取得进程列表';
  if (managedCcdVerified(r)) return '首轮可管理进程已全部回读匹配';
  if (r.applicationState === 'pending') return '已接受请求，首轮目标尚未全部确认';
  return '已接受请求，应用状态未知';
});
function syncMode() {
  if (!active || !visible.value) return;
  if (!dirty.value) draft.value = ccd.mode;
  baseline.value = ccd.mode;
}
function activate() {
  if (active) return;
  active = true;
  ++generation;
  draft.value = baseline.value = '';
  syncMode();
  stopTopology = watchCcdSettingsTopology();
}
watch([visible, () => ccd.mode], syncMode);
function suspend() {
  active = false;
  ++generation;
  stopTopology?.();
  stopTopology = undefined;
}
function chooseDraft(value: string | number, accepted: () => void) {
  if (!active || busy.value || draft.value === value || !options.value.some(option => option.value === value)) return;
  draft.value = value;
  accepted();
}
function ownsAction(event: MouseEvent): boolean {
  const panel = root.value, target = event.currentTarget, modal = topGamepadModal(document);
  return active && !!panel && (!modal || modal.contains(panel)) && !openGamepadDropdown(modal) &&
    target instanceof HTMLElement && panel.contains(target) && isControlAvailable(target);
}
function cancel(event: MouseEvent) {
  if (busy.value || !dirty.value || !ownsAction(event)) return;
  const confirm = captureKeyFeedbackAction(event);
  draft.value = baseline.value;
  confirm?.();
}
function back(event: Event) {
  const modal = topGamepadModal(document);
  if (!active || busy.value || event.defaultPrevented || !dirty.value || !root.value?.contains(document.activeElement) ||
      (modal && !modal.contains(root.value)) || openGamepadDropdown(modal)) return;
  if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
  event.preventDefault();
  draft.value = baseline.value;
  if (event.type === 'gp:page-command') {
    const range = root.value.querySelector<HTMLButtonElement>('button[data-gp-dropdown]');
    feedbackOnGamepadReturn(range, target => focusGamepadElement(target, { scroll: 'preserve' }));
  }
}
function pageCommand(event: Event) {
  if ((event as CustomEvent<{action?: string}>).detail?.action === 'back') back(event);
}
async function apply(event: MouseEvent) {
  if (!canApply.value || !ownsAction(event)) return;
  const confirm = captureKeyFeedbackAction(event);
  const epoch = generation, mode = Number(draft.value);
  const current = () => active && epoch === generation;
  if (await selectCcdMode(mode, current) && current() && !openGamepadDropdown(topGamepadModal(document))) confirm?.();
}
onMounted(() => {
  window.addEventListener('gp:page-command', pageCommand);
  window.addEventListener('keydown', back, true);
  activate();
});
onActivated(activate);
onDeactivated(suspend);
onBeforeUnmount(() => {
  suspend();
  window.removeEventListener('gp:page-command', pageCommand);
  window.removeEventListener('keydown', back, true);
});
</script>

<template>
  <section v-if="visible" ref="root" class="card cpu-setting" aria-label="CCD 调度" data-cpu-setting="ccd" :aria-busy="busy">
    <div class="cpu-setting-heading"><h3 class="card-title">CCD 调度</h3><span>进程范围</span></div>
    <p class="cpu-setting-hint">按 L3 缓存域限制可管理进程的调度范围，不等同固件关闭或物理断电。当前游戏的专属 CPU 策略优先。</p>
    <div class="cpu-setting-controls">
      <Dropdown :model-value="draft" :options="options" :disabled="busy" placeholder="请选择范围" aria-label="CCD 调度范围" :commit="chooseDraft" />
      <button type="button" :disabled="!canApply" data-cpu-apply="ccd" data-key-feedback-own-cue @click="apply">{{ busy ? '提交中' : '应用' }}</button>
      <button type="button" :disabled="busy || !dirty" data-key-feedback-own-cue @click="cancel">取消</button>
    </div>
    <div class="cpu-setting-status" role="status" aria-live="polite">
      <span>上次请求：{{ requested }}</span><span>{{ resultText }}</span>
      <span v-if="receipt && receipt.reason !== 'process_inventory_unavailable'">首轮亲和性读回匹配 {{ receipt.affected.verified }} / {{ receipt.affected.attempted }} 个目标</span>
      <span v-if="unconfirmedText">{{ managedCcdVerified(receipt) ? '首轮跳过：' : '首轮未确认：' }}{{ unconfirmedText }}</span>
      <span v-if="receipt?.reason === 'process_inventory_unavailable'">{{ receipt.backgroundRefresh ? '后台已安排补查；此处显示首轮回执' : '后台跟进未启动' }}</span>
      <span v-else-if="receipt">{{ receipt.mode === 0 ? '全部核心模式不持续限制新进程' : receipt.backgroundRefresh === undefined ? '后台跟进状态未知' : receipt.backgroundRefresh ? '后台继续跟进后续进程；此处显示首轮回执' : '后台跟进未启动' }}</span>
    </div>
    <p v-if="ccd.notice" :class="{ 'cpu-setting-error': ccd.noticeError }" :role="ccd.noticeError ? 'alert' : undefined">{{ ccd.notice }}</p>
    <p class="cpu-setting-hint">选择后点击应用才提交；取消不提交，打开设置不会自动套用。</p>
  </section>
</template>

<style scoped>
.cpu-setting{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid var(--console-line,color-mix(in srgb,var(--text-dim) 22%,transparent));border-radius:10px;background:var(--console-surface-alt,var(--bg-panel));min-width:0}
.cpu-setting-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}.card-title{margin:0;font-size:14px;font-weight:650;color:var(--text)}.cpu-setting-heading>span{font-size:12px;color:var(--text-dim)}
.cpu-setting-hint,.cpu-setting-status{margin:0;font-size:12px;line-height:1.55;color:var(--text-dim)}.cpu-setting-status{display:flex;flex-wrap:wrap;gap:4px 18px}.cpu-setting-controls{display:flex;align-items:center;gap:8px;min-width:0}.cpu-setting-controls>:first-child{flex:1;min-width:0}
button{flex-shrink:0;min-height:36px;padding:6px 14px;border:1px solid var(--console-line,color-mix(in srgb,var(--text-dim) 28%,transparent));border-radius:7px;background:var(--bg-input);color:var(--text);font:inherit;font-size:13px;cursor:pointer}button:disabled{opacity:.45;cursor:default}button:focus-visible,button.focused{outline:2px solid var(--accent);outline-offset:2px}
.cpu-setting-error{margin:0;color:var(--danger);font-size:12px;line-height:1.5}
</style>
