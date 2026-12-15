<script setup lang="ts">
import { nextTick, onBeforeMount, onBeforeUnmount, onMounted, ref } from 'vue';
import { useControllerEditorViewport } from '@/composables/useControllerEditorViewport';
import MonitorOutputSettings from './MonitorOutputSettings.vue';
import { windowApi } from '@/bridge/api';
import { isNativeRuntime } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
import { createSimulationEditorWidth } from '@/bridge/simulationEditorWidth';
import { openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';
import { focusGamepadElement } from '@/gamepad/focus';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, createPopupKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
const props=defineProps<{feedbackOrigin:KeyFeedbackScope|null}>();
const emit=defineEmits<{(event:'close',restoreEntry:boolean):void}>();
const modal=ref<HTMLElement|null>(null),editor=ref<InstanceType<typeof MonitorOutputSettings>|null>(null);
const {scale: editorScale}=useControllerEditorViewport(modal);
const feedback=createPopupKeyFeedback();
const closing=ref(false),closeError=ref('');
const owner=`monitor-editor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
let alive=true,widthClosing=false;
let stopWidthPower=()=>{};
const canOwnWidth=()=>isNativeRuntime&&!/[?&]__ymccChild=\d+/.test(location.hash);
const widen=createSimulationEditorWidth(()=>alive&&!widthClosing&&canOwnWidth()?captureSharedPowerPublicationPermit():null,
 permit=>windowApi.controllerEditorWidth(owner,true,2,permit),()=>windowApi.controllerEditorWidth(owner,false));
function watchWidth(){
 if(!canOwnWidth())return;
 const reconcile=()=>{void widen();};
 stopWidthPower=onSharedPowerLifecycle(reconcile,{observeSuspendSerial:true,observeNotificationSequence:true,
  observePublicationRevision:true,onReadyRecheck:reconcile});
 reconcile();
}
function stopWidth(){widthClosing=true;stopWidthPower();return widen.drain();}
async function close(power:KeyFeedbackScope|null){
 if(closing.value||!ownsBack())return;closing.value=true;closeError.value='';
 try{
  await editor.value?.flushEdits();await stopWidth();
  if(alive){const owns=ownsBack();feedback.close(owns,power);emit('close',owns&&canRestoreFocus());}
 }
 catch{closeError.value='监控修改未完成，请检查页面提示后重试。';closing.value=false;await nextTick();if(alive&&ownsBack()&&canRestoreFocus())focusGamepadElement(modal.value?.querySelector<HTMLElement>('.monitor-editor-close')??null);}
}
function ownsBack(){const panel=modal.value;return !!panel&&topGamepadModal(document)===panel&&!openGamepadDropdown(panel);}
function canRestoreFocus(){const focused=document.activeElement;return !focused||focused===document.body||!!modal.value?.contains(focused);}
function back(event:Event){
 if(event.defaultPrevented||!ownsBack())return;
 event.preventDefault();
 void close(event instanceof KeyboardEvent?(event.repeat?null:captureKeyFeedbackActivationPower(event)):captureKeyFeedbackGamepadPower());
}
// The explicit Return control owns B before the nested section navigator.
// Other controls keep their existing dropdown/section/modal back ordering.
function returnControlBack(event:Event){const focused=document.activeElement;if(focused instanceof Element&&modal.value?.contains(focused)&&focused.closest('.monitor-editor-close'))back(event);}
function keydown(event:KeyboardEvent){if(event.key==='Escape')back(event);}
// This semantic event targets window itself: register before child mount,
// rather than relying on capture to outrank its earlier window listeners.
onBeforeMount(()=>window.addEventListener('ipc:gamepad-back',returnControlBack));
onMounted(async()=>{
 window.addEventListener('ipc:gamepad-back',back);window.addEventListener('keydown',keydown);watchWidth();await nextTick();
 if(!alive)return;
 feedback.show(modal.value,props.feedbackOrigin);
 if(ownsBack())focusGamepadElement(modal.value?.querySelector<HTMLElement>('.monitor-editor-close')??null);
});
onBeforeUnmount(()=>{alive=false;feedback.close(false);window.removeEventListener('ipc:gamepad-back',returnControlBack);window.removeEventListener('ipc:gamepad-back',back);window.removeEventListener('keydown',keydown);void stopWidth();});
</script>
<template><Teleport to="body"><div ref="modal" class="monitor-editor-window" data-gp-modal="monitor-editor" data-gp-scope="monitor-editor" data-gp-spatial="nearest" role="dialog" aria-modal="true" aria-label="编辑自定义监控"><div class="monitor-editor-viewport" :style="{zoom:Math.min(1,editorScale)}" data-monitor-editor-viewport :inert="closing||undefined" :aria-busy="closing||undefined"><MonitorOutputSettings ref="editor" @close="close"/><p v-if="closeError" class="monitor-editor-error" role="alert">{{closeError}}</p></div></div></Teleport></template>
<style scoped>
.monitor-editor-window{position:fixed;inset:0;z-index:1100;overflow:hidden;padding:12px;background:radial-gradient(ellipse at 10% 0%,color-mix(in srgb,var(--accent) 12%,transparent),transparent 60%),#0b111a;color:var(--text);font-family:'Segoe UI','Microsoft YaHei',system-ui,-apple-system,sans-serif;font-size:15px;box-sizing:border-box}.monitor-editor-viewport{width:100%;height:100%;min-width:0;min-height:0;overflow:hidden}.monitor-editor-error{position:absolute;bottom:12px;left:24px;color:var(--danger,#ff687d);background:var(--bg,#0b1019);padding:8px 12px}
</style>
