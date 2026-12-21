<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { STEAM_APPEARANCE_THEMES } from '@/bridge/steamAppearance';
import type { AppearanceDraftViewSnapshot } from '@/bridge/steamAppearanceDraft';
import { focusGamepadElement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
const props = defineProps<{snapshot: AppearanceDraftViewSnapshot | null; busy:boolean; feedbackOrigin?:KeyFeedbackScope|null}>();
const emit = defineEmits<{ (e:'close'):void; (e:'reset',mode:'preset'|'previous',accepted?:()=>void):void }>();
const resetDialog = ref<HTMLElement|null>(null);
const feedback = createPopupKeyFeedback();
let root:HTMLElement|null = null, wasInert = false;
function owns() { return !!resetDialog.value && topGamepadModal(document) === resetDialog.value; }
function close(power:KeyFeedbackScope|null) {
  if (!owns()) return;
  feedback.close(true,power);
  emit('close');
}
function cancelResetFromClick(event:MouseEvent) { close(captureKeyFeedbackPopupActivation(event)); }
function reset(mode:'preset'|'previous',event:MouseEvent) {
  const target=event.currentTarget;
  if (!owns() || props.busy || !(target instanceof HTMLElement) || !isControlAvailable(target) ||
      !gamepadTargetInCurrentLayer(target) || !(mode==='preset'?props.snapshot?.packAvailable:props.snapshot?.canRestore)) return;
  const power=captureKeyFeedbackPopupActivation(event);
  feedback.close(false);
  emit('close');
  emit('reset',mode,()=>{ if(power) sendKeyFeedback('DefaultOk',document.body,power); });
}
function back(event:Event) {
  if (!owns() || event.defaultPrevented) return;
  event.preventDefault(); event.stopImmediatePropagation();
  close(event instanceof KeyboardEvent ? captureKeyFeedbackActivationPower(event) : captureKeyFeedbackGamepadPower());
}
function keydown(event:KeyboardEvent) {
  if (event.key==='Escape') return back(event);
  if(event.key!=='Tab'||!owns())return;
  const buttons=Array.from(resetDialog.value!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
  event.preventDefault();
  focusGamepadElement(buttons[(i+(event.shiftKey?-1:1)+buttons.length)%buttons.length]);
}
onMounted(async()=>{
  root=document.getElementById('app'); wasInert=!!root?.hasAttribute('inert');root?.setAttribute('inert','');
  window.addEventListener('ipc:gamepad-back',back,true);
  window.addEventListener('keydown',keydown,true);
  await nextTick();
  if(!owns())return;
  feedback.show(resetDialog.value!,props.feedbackOrigin??null);
  focusGamepadElement(resetDialog.value!.querySelector('button:last-child'));
});
onBeforeUnmount(()=>{
  feedback.close(false);
  if(root&&!wasInert)root.removeAttribute('inert');
  window.removeEventListener('ipc:gamepad-back',back,true);
  window.removeEventListener('keydown',keydown,true);
});
</script>
<template>
  <Teleport to="body">
    <div class="appearance-reset-shade">
        <section ref="resetDialog" class="appearance-reset-dialog" data-gp-modal data-gp-page-lock data-gp-scope="steam-appearance-reset" data-appearance-reset-dialog role="alertdialog" aria-modal="true" aria-labelledby="appearance-reset-title">
          <h3 id="appearance-reset-title">恢复外观</h3>
          <p>恢复 YMCC 预设会开启全部 {{ STEAM_APPEARANCE_THEMES.length }} 项并恢复默认参数，同时暂停其它主题。原文件会备份，不会直接删除。尚未提交的开关选择将取消。</p>
          <button class="preset-confirm" :disabled="busy || !snapshot?.packAvailable" data-gp-row="0" data-gp-col="0" data-key-feedback-own-cue @click="reset('preset', $event)">恢复 YMCC 预设</button>
          <button :disabled="busy || !snapshot?.canRestore" data-gp-row="1" data-gp-col="0" data-key-feedback-own-cue @click="reset('previous', $event)">恢复接管前的外观</button>
          <button data-gp-row="2" data-gp-col="0" data-key-feedback-own-cue @click="cancelResetFromClick">取消 <span class="controller-key" data-controller-key="B">B</span></button>
        </section>
    </div>
  </Teleport>
</template>
<style scoped>
.appearance-reset-shade{position:fixed;inset:0;z-index:15000;color:var(--text);background:color-mix(in srgb,var(--bg-solid) 90%,transparent);display:grid;place-items:center;padding:20px;box-sizing:border-box}.appearance-reset-dialog{width:min(100%,390px);background:var(--bg-panel);border:1px solid color-mix(in srgb,var(--text-dim) 25%,transparent);border-radius:var(--radius);padding:22px;box-sizing:border-box;display:flex;flex-direction:column;gap:10px}.appearance-reset-dialog h3{font-size:18px;margin:0}.appearance-reset-dialog p{font-size:12px;line-height:1.6;color:var(--text-dim);margin:0 0 8px}.appearance-reset-dialog button{min-height:38px;background:var(--bg-input);border:1px solid color-mix(in srgb,var(--text-dim) 25%,transparent);color:var(--text);border-radius:var(--radius-ctrl);font-size:12px;cursor:pointer}.appearance-reset-dialog .preset-confirm{border-color:var(--accent);color:var(--accent)}.appearance-reset-dialog kbd{font:inherit;margin-left:12px;color:var(--text-dim)}
</style>
