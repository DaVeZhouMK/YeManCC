<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import ControllerOutputKeyboard from './ControllerOutputKeyboard.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';
import { keyboardSequenceFor, keyboardOutputKeyLabel, KEYBOARD_SEQUENCE_LIMIT, type KeyboardOutputKey, type KeyboardOutputStep, type KeyboardOutputSequence } from '@/bridge/controllerKeyboardSequence';
import type { ControllerShortcutRule } from '@/bridge/controllerShortcutRules';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackPopupActivation, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
const props = defineProps<{ rule: ControllerShortcutRule; disabled: boolean }>();
const emit = defineEmits<{ (e: 'update', id: string, value: string, accept: (changed: boolean) => void): void; (e: 'open', value: boolean): void }>();
const root = ref<HTMLElement | null>(null), editing = ref<number | null>(null);
let keyboardFeedback: KeyFeedbackScope | null = null;
let opener: HTMLElement | null = null;
const sequence = computed(() => keyboardSequenceFor(props.rule));
const initialKeys = computed(() => { const step = editing.value === null ? null : sequence.value.steps[editing.value]; return step && 'keys' in step ? step.keys : []; });
function ownsSequence(target: HTMLElement): boolean {
  if (props.disabled || editing.value !== null || !root.value?.contains(target)) return false;
  const modal = topGamepadModal(target.getRootNode() as Document | ShadowRoot);
  return (!modal || modal.contains(target)) && !openGamepadDropdown(modal);
}
function control(event: Event): HTMLElement | null {
  const target = event.currentTarget;
  return target instanceof HTMLElement && ownsSequence(target) && isControlAvailable(target) ? target : null;
}
function commit(patch: Partial<KeyboardOutputSequence>, target: HTMLElement, power: KeyFeedbackScope | null): boolean | undefined {
  let changed: boolean | undefined;
  emit('update', props.rule.id, JSON.stringify({ ...sequence.value, ...patch }), accepted => { changed = accepted; });
  if (changed && power) sendKeyFeedback('DefaultOk', target, power);
  return changed;
}
function change(patch: Partial<KeyboardOutputSequence>, event: MouseEvent): boolean | undefined {
  const target = control(event);
  if (target) return commit(patch, target, captureKeyFeedbackPopupActivation(event));
}
function open(index: number, event: MouseEvent) {
  const target = control(event);
  if (!target || index > sequence.value.steps.length || (index === sequence.value.steps.length && index >= KEYBOARD_SEQUENCE_LIMIT)) return;
  opener = target;
  keyboardFeedback = captureKeyFeedbackPopupActivation(event);
  editing.value = index;
  emit('open', true);
}
function restore(focused: Element | null, preferred: HTMLElement | null, row?: number) {
  void nextTick(() => {
    const section = root.value;
    if (!section || !ownsSequence(section) ||
        (document.activeElement !== focused && document.activeElement !== document.body)) return;
    if (preferred && preferred.isConnected && isControlAvailable(preferred)) { focusGamepadElement(preferred); return; }
    const steps = section.querySelectorAll('.sequence-step');
    const target = row === undefined ? null : steps[Math.min(row, steps.length - 1)]?.querySelector<HTMLElement>('button:not(:disabled)');
    focusGamepadElement(target ?? section.querySelector<HTMLElement>('.sequence-add-key:not(:disabled), .sequence-ending button:not(:disabled)'));
  });
}
function close() {
  const focused = opener;
  editing.value = null;
  opener = null;
  emit('open', false);
  restore(focused, focused);
}
function pick(keys: KeyboardOutputKey[], power: KeyFeedbackScope | null, target: HTMLElement) {
  const index = editing.value;
  const steps = [...sequence.value.steps];
  if (props.disabled || index === null || index > steps.length || (index === steps.length && index >= KEYBOARD_SEQUENCE_LIMIT)) return;
  const previous = steps[index];
  steps[index] = { keys, holdMs: previous && 'keys' in previous ? previous.holdMs : 80 };
  if (commit({ steps }, target, power) !== undefined) close();
}
function remove(index: number, event: MouseEvent) {
  const { steps } = sequence.value;
  const step = steps[index];
  if (!step || ('keys' in step && steps.filter(s => 'keys' in s).length === 1)) return;
  const focused = document.activeElement;
  if (change({ steps: steps.filter((_, i) => i !== index) }, event)) restore(focused, null, index);
}
function move(index: number, delta: number, event: MouseEvent) {
  const steps = [...sequence.value.steps], target = index + delta;
  if (!steps[index] || !steps[target]) return;
  [steps[index], steps[target]] = [steps[target], steps[index]];
  const focused = document.activeElement;
  if (change({ steps }, event)) restore(focused, null, target);
}
function copy(index: number, event: MouseEvent) {
  const { steps } = sequence.value;
  if (steps[index] && steps.length < KEYBOARD_SEQUENCE_LIMIT) change({ steps: [...steps.slice(0, index + 1), steps[index], ...steps.slice(index + 1)] }, event);
}
function addDelay(event: MouseEvent) {
  const { steps } = sequence.value;
  if (steps.length < KEYBOARD_SEQUENCE_LIMIT) change({ steps: [...steps, { delayMs: 1000 }] }, event);
}
function editNumber(event: Event, current: number, min: number, max: number, patch: (value: number) => Partial<KeyboardOutputSequence>, scale = 1) {
  const target = control(event);
  if (!(target instanceof HTMLInputElement)) return;
  const raw = target.valueAsNumber;
  const value = Number.isFinite(raw) ? Math.max(min, Math.min(max, Math.round(raw * scale))) : current;
  const accepted = value !== current && commit(patch(value), target, captureKeyFeedbackActivationPower(event as MouseEvent)) !== undefined;
  target.value = String((accepted ? value : current) / scale);
}
function editStep(index: number, step: KeyboardOutputStep, event: Event) {
  const update = (next: KeyboardOutputStep) => ({ steps: sequence.value.steps.map((s, i) => i === index ? next : s) });
  if ('keys' in step) editNumber(event, step.holdMs, 40, 2000, holdMs => update({ ...step, holdMs }));
  else editNumber(event, step.delayMs, 10, 60000, delayMs => update({ ...step, delayMs }), 1000);
}
</script>
<template>
 <section ref="root" class="keyboard-sequence" aria-label="键盘组合与顺序">
  <header><strong>组合按键 / 简单宏</strong><span>按顺序执行</span></header>
  <div class="sequence-steps">
   <div v-for="(step,index) in sequence.steps" :key="index" class="sequence-step">
    <b class="sequence-index">{{index+1}}</b>
    <template v-if="'keys' in step"><button type="button" class="sequence-key" :disabled="disabled" data-key-feedback-own-cue @click="open(index,$event)">{{step.keys.map(keyboardOutputKeyLabel).join(' + ')}}</button><label>按住<input type="number" min="40" max="2000" step="10" :disabled="disabled" :value="step.holdMs" @change="editStep(index,step,$event)">ms</label></template>
    <template v-else><span class="sequence-wait">等待</span><label><input type="number" min="0.01" max="60" step="0.1" :disabled="disabled" :value="step.delayMs/1000" @change="editStep(index,step,$event)">秒</label></template>
    <div class="sequence-row-actions"><button type="button" aria-label="上移步骤" :disabled="disabled||index===0" data-key-feedback-own-cue @click="move(index,-1,$event)">↑</button><button type="button" aria-label="下移步骤" :disabled="disabled||index===sequence.steps.length-1" data-key-feedback-own-cue @click="move(index,1,$event)">↓</button><button type="button" aria-label="复制步骤" :disabled="disabled||sequence.steps.length>=KEYBOARD_SEQUENCE_LIMIT" data-key-feedback-own-cue @click="copy(index,$event)">复制</button><button type="button" aria-label="删除步骤" :disabled="disabled||('keys' in step&&sequence.steps.filter(s=>'keys' in s).length===1)" data-key-feedback-own-cue @click="remove(index,$event)">×</button></div>
   </div>
  </div>
  <div class="sequence-add"><button type="button" class="sequence-add-key" :disabled="disabled||sequence.steps.length>=KEYBOARD_SEQUENCE_LIMIT" data-key-feedback-own-cue @click="open(sequence.steps.length,$event)">＋ 按键 / 组合</button><button type="button" class="sequence-add-delay" :disabled="disabled||sequence.steps.length>=KEYBOARD_SEQUENCE_LIMIT" data-key-feedback-own-cue @click="addDelay($event)">＋ 等待</button></div>
  <div class="sequence-ending"><button type="button" :aria-pressed="sequence.mode==='once'" :disabled="disabled" data-key-feedback-own-cue @click="change({mode:'once'},$event)">执行一次</button><button type="button" :aria-pressed="sequence.mode==='toggle'" :disabled="disabled" data-key-feedback-own-cue @click="change({mode:'toggle'},$event)">循环 · 再按停止</button></div>
  <div class="sequence-options"><label v-if="sequence.mode==='once'">执行<input type="number" min="1" max="100" :disabled="disabled" :value="sequence.repeatCount" @change="editNumber($event,sequence.repeatCount,1,100,repeatCount=>({repeatCount}))">次</label><label>轮次间隔<input type="number" min="100" max="60000" step="50" :disabled="disabled" :value="sequence.intervalMs" @change="editNumber($event,sequence.intervalMs,100,60000,intervalMs=>({intervalMs}))">ms</label></div>
  <p>{{sequence.mode==='toggle'?'触发后循环，再次使用同一输入立即停止并松开按键。':'每次触发执行所设次数，执行期间不会堆积重复任务。'}} 切换窗口、进入录制或修改规则时停止。</p>
  <ControllerOutputKeyboard v-if="editing!==null" :action-id="rule.actionId" :code="initialKeys[0]?.code||'KeyA'" :initial-keys="initialKeys" :open-feedback="keyboardFeedback" :commit-selection="pick" chord-only @close="close"/>
 </section>
</template>
<style scoped>
.keyboard-sequence{display:grid;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:12px;min-width:0}.keyboard-sequence header{display:flex;justify-content:space-between;gap:8px}.keyboard-sequence header span,.keyboard-sequence p{color:var(--text-dim)}.keyboard-sequence p{margin:0;line-height:1.55;font-size:11px}.sequence-steps{display:grid;gap:8px}.sequence-step{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:9px;border:1px solid var(--border);border-radius:8px;background:var(--bg-panel)}button,input{font:inherit;color:var(--text);border:1px solid var(--border);border-radius:6px;background:var(--bg-input)}button{min-height:34px;padding:6px 9px;cursor:pointer}button:disabled{opacity:.4;cursor:default}button[aria-pressed=true]{color:var(--accent);border-color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--bg-input))}.sequence-index{color:var(--text-dim)}.sequence-key{flex:1;min-width:100px;text-align:left;color:var(--accent)}label{display:flex;align-items:center;gap:5px;color:var(--text-dim);white-space:nowrap}input{width:65px;min-height:32px;padding:5px}.sequence-row-actions{display:flex;gap:4px;margin-left:auto}.sequence-row-actions button{padding:4px 7px;min-width:28px}.sequence-add,.sequence-ending{display:grid;grid-template-columns:1fr 1fr;gap:7px}.sequence-options{display:flex;flex-wrap:wrap;gap:12px}.sequence-wait{flex:1}
</style>
