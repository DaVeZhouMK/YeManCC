<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount,computed} from 'vue'
import Dropdown from './Dropdown.vue'
import {menuChoice,menuScreen,menuBusy,menuError,dedicatedScreen,chooseDisplay,showDisplay} from '@/bridge/menuDisplay'
const base=computed(()=>menuScreen.value?.options.find(o=>o.id===menuScreen.value?.current))
const sizes=computed(()=>[{label:'保持当前',value:''},...Array.from(new Set(menuScreen.value?.options.filter(o=>o.hz===(menuChoice.value.hz||base.value?.hz)).map(o=>o.size)),value=>({value,label:value}))])
const rates=computed(()=>[{label:'保持当前',value:0},...Array.from(new Set(menuScreen.value?.options.filter(o=>o.size===(menuChoice.value.size||base.value?.size)).map(o=>o.hz)),value=>({value,label:value+' Hz'}))])
const hide=showDisplay()
onBeforeUnmount(hide)
import {invoke} from '@/bridge/ipc'
import {captureSharedPowerPublicationPermit} from '@/bridge/powerLifecycleState'
import Slider from './Slider.vue'
import { EDIT_LARGE_STEP, EDIT_REPEAT_BASE_MS, PERFORMANCE_EDIT_REPEAT_RATE } from '@/gamepad/sliderRepeat'
import { brightnessBusy, brightnessDraft, brightnessView, brightnessEditScope, cancelBrightnessEdit, commitBrightness, refreshBrightness, showBrightness } from '@/bridge/menuBrightness'
onBeforeUnmount(showBrightness())
const volume=ref({action:'system.volume',label:'音量',source:'',draft:0,value:0,busy:false,key:''})
let alive=true
type Receipt={ok:boolean;source:string;value:number}
async function transact(r:typeof volume.value,value?:number){
 if(!alive||r.busy)return
 const power=captureSharedPowerPublicationPermit()
 if(!power||value!==undefined&&(!r.source||r.key!==power.operationKey)){
  r.source='';return
 }
 r.busy=true
 try{
  const result=await invoke<Receipt>('game.menuLevel',{action:r.action,...power.wire,
   ...(value===undefined?{}:{value,expected:r.value,source:r.source,expiresAt:Date.now()+2500})},{timeoutMs:3000})
  if(!alive||!power.current()||!result?.ok||!Number.isInteger(result.value)||result.value<0||result.value>100)throw Error()
  r.source=result.source;r.draft=r.value=result.value;r.key=power.operationKey
 }catch{r.source=''}finally{r.busy=false}
}
onMounted(()=>void transact(volume.value))
onBeforeUnmount(()=>{alive=false})
</script>
<template>
 <div data-gp-game-row="resolution" class="menu-display">
  <div>{{dedicatedScreen?'专属':'全局'}}分辨率<Dropdown width="100%" aria-label="分辨率" :options="sizes" :model-value="menuChoice.size" :disabled="menuBusy||!menuScreen" :commit="(v,ok)=>chooseDisplay({...menuChoice,size:String(v)},ok)"/></div>
  <div>刷新率<Dropdown width="100%" aria-label="刷新率" :options="rates" :model-value="menuChoice.hz" :disabled="menuBusy||!menuScreen" :commit="(v,ok)=>chooseDisplay({...menuChoice,hz:Number(v)},ok)"/></div>
 </div>
 <small v-if="menuError" role="status">{{menuError}}</small>
 <div class="menu-level brightness" data-gp-game-row="brightness" data-gp-slider-draft @gp:slider-edit-cancel="cancelBrightnessEdit">
  <Slider v-if="brightnessView" :key="brightnessView.identity+brightnessView.dedicated+brightnessView.source" v-model="brightnessDraft"
    :label="brightnessView.dedicated?'专属亮度':'全局亮度'" :edit-scope="brightnessEditScope" :disabled="brightnessBusy" :min="0" :max="100" :step="1"
    :accelerate="true" :repeat-interval-ms="EDIT_REPEAT_BASE_MS" :repeat-rate-percent="PERFORMANCE_EDIT_REPEAT_RATE"
    :repeat-large-step="EDIT_LARGE_STEP" :value-text="brightnessDraft+'%'" @commit="commitBrightness"/>
  <button v-else type="button" :disabled="brightnessBusy" @click="refreshBrightness()">亮度 · {{brightnessBusy?'读取中':'重试'}}</button>
 </div>
 <div class="menu-level" data-gp-game-row="volume">
  <Slider v-if="volume.source" v-model="volume.draft" :label="volume.label" :disabled="volume.busy" :min="0" :max="100" :step="1"
    :accelerate="true" :repeat-interval-ms="EDIT_REPEAT_BASE_MS" :repeat-rate-percent="PERFORMANCE_EDIT_REPEAT_RATE"
    :repeat-large-step="EDIT_LARGE_STEP" :value-text="volume.draft+'%'" @commit="v=>transact(volume,v)"/>
  <button v-else type="button" :disabled="volume.busy" @click="transact(volume)">{{volume.label}} · {{volume.busy?'读取中':'重试'}}</button>
 </div>
</template>
<style scoped>
.menu-display{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:10px;color:var(--text-dim);font-size:13px}
.menu-display>div{display:grid;gap:5px;min-width:0}
.menu-level{min-width:0;padding:3px 14px;background:var(--bg-panel);border-radius:8px}
.menu-level :deep(.slider){display:grid;align-items:center;grid-template-columns:42px minmax(0,1fr) 52px;gap:9px;min-height:36px;margin:0;padding:0}
.menu-level :deep(.slider-head){display:contents}
.menu-level :deep(.slider-val){grid-column:3;grid-row:1;text-align:right;font-size:14px}
.menu-level :deep(.slider-track-wrap){grid-column:2;grid-row:1}
.menu-level button{background:var(--bg-input);border:1px solid var(--console-line);color:var(--text-dim);width:100%;border-radius:7px;padding:7px}
.menu-level.brightness :deep(.slider){grid-template-columns:76px minmax(0,1fr) 52px}
</style>
