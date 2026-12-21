<script setup lang="ts">
import {ref,nextTick,onMounted,onBeforeUnmount} from 'vue'
import {focusGamepadElement} from '@/gamepad/focus'
import {topGamepadModal} from '@/gamepad/controlScope'
import {captureKeyFeedbackPopupActivation,captureKeyFeedbackGamepadPower,createPopupKeyFeedback} from '@/bridge/keyFeedback'
const props=defineProps<{label:string;right?:boolean}>()
const emit=defineEmits(['show','hide'])
const open=ref(false),root=ref<HTMLElement>(),body=ref<HTMLElement>()
const feedback=createPopupKeyFeedback('menu')
let anchor:HTMLElement|null=null
function focus(){
 void nextTick(()=>{if(open.value&&body.value)focusGamepadElement(body.value.querySelector('button:not(:disabled)'))})
}
function close(restore=true,user=false){
 if(!open.value)return
 feedback.close(user,captureKeyFeedbackGamepadPower())
 open.value=false
 if(body.value){body.value.inert=true;body.value.removeAttribute('data-gp-modal')}
 emit('hide')
 const target=anchor
 if(restore)void nextTick(()=>{if(!open.value&&target?.isConnected)focusGamepadElement(target)})
}
function toggle(event:MouseEvent){
 const origin=captureKeyFeedbackPopupActivation(event)
 if(open.value){feedback.close(true,origin);close()}
 else {
  anchor=event.currentTarget as HTMLElement
  open.value=true;emit('show');focus()
  void nextTick(()=>{if(open.value)feedback.show(body.value??null,origin)})
 }

}
function outside(e:Event){if(open.value&&!root.value?.contains(e.target as Node))close(false)}
function back(e:Event){
 if(!open.value||!body.value||topGamepadModal(document)!==body.value)return
 if(e.type==='gp:page-command'&&(e as CustomEvent).detail?.action!=='back')return
 if(e.type==='keydown'&&(e as KeyboardEvent).key!=='Escape')return
 e.preventDefault();e.stopImmediatePropagation();close(true,true)
}
function listen(add:boolean){
 const method=add?'addEventListener':'removeEventListener'
 document[method]('pointerdown',outside,true)
 for(const type of ['gp:page-command','ipc:gamepad-back','keydown'])window[method](type,back,true)
}
onMounted(()=>listen(true));onBeforeUnmount(()=>listen(false))
defineExpose({close,focus})
</script>
<template>
 <div ref="root" class="menu-bubble" :class="{expanded:open}">
  <slot name="entry" :toggle="toggle" :open="open"/>
  <Transition name="menu-rise"><section ref="body" v-if="open" class="menu-fly" :class="{right}" data-gp-modal data-gp-menu-list data-gp-game-quick-dialog role="dialog" :aria-label="props.label">
   <slot :close="close"/>
  </section></Transition>
 </div>
</template>
<style scoped>
.menu-bubble{display:flex;position:relative;min-width:0}
.expanded{z-index:12}
.menu-fly{display:grid;gap:4px;position:absolute;left:0;bottom:calc(100% + 8px);width:100%;max-height: min(350px,50vh);overflow:auto;padding:6px;border:1px solid #344457;border-radius:11px;background:var(--bg-solid,#111c29);box-shadow:0 12px 32px #0009}
.menu-fly.right{left:auto;right:0;width:240px}
.menu-fly :deep(button){display:flex;align-items:center;text-align:left;gap:8px;min-width:0;padding:8px 10px;min-height:42px;font:inherit;font-size:14px;font-weight:600;background:var(--console-surface-alt);color:var(--text);border:1px solid transparent;border-radius:7px;cursor:pointer}
.menu-fly :deep(button:is(:hover,:focus,.focused)){background:var(--accent-surface);border-color:var(--accent)}
.menu-fly :deep(small){font-size:11px;color:var(--text-dim);margin-left:auto;white-space:nowrap}
.menu-fly :deep(svg){width:17px;height:17px;color:var(--accent);flex-shrink:0}
.menu-fly :deep(button span){min-width:0;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.menu-rise-enter-active,.menu-rise-leave-active{transition:.14s ease}
.menu-rise-enter-from,.menu-rise-leave-to{opacity:0;transform:translateY(6px)}
</style>
