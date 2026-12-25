<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount,computed} from 'vue'
import Dropdown from './Dropdown.vue'
import {prefs as appearance} from '@/locale/render'
import {menuChoice,menuScreen,menuBusy,dedicatedScreen,chooseDisplay,rotationOptions,rotateDisplay,showDisplay,displayFields} from '@/bridge/menuDisplay'
const fields=computed(displayFields)
const sizes=computed(()=>fields.value.sizes)
const directions=computed(()=>rotationOptions())
const rates=computed(()=>fields.value.rates)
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
import {confirmedVolume,type VolumeReceipt} from '@/bridge/gameMenuTools'
async function transact(r:typeof volume.value,value?:number){
 if(!alive||r.busy)return
 const power=captureSharedPowerPublicationPermit()
 if(!power||value!==undefined&&(!r.source||r.key!==power.operationKey)){
  r.source='';return
 }
 r.busy=true
 try{
  const result=await invoke<VolumeReceipt>('game.menuLevel',{action:r.action,...power.wire,
   ...(value===undefined?{}:{value,expected:r.value,source:r.source,expiresAt:Date.now()+2500})},{timeoutMs:3000})
  if(!alive||!power.current()||!confirmedVolume(result,value===undefined?undefined:r.source,value))throw Error()
  r.source=result.source;r.draft=r.value=result.value;r.key=power.operationKey
 }catch{r.source=''}finally{r.busy=false}
}
onMounted(()=>void transact(volume.value))
onBeforeUnmount(()=>{alive=false})
import MenuWireless from './MenuWireless.vue'
</script>
<template>
 <div data-gp-game-row="resolution" class="menu-display">
  <div class="display-cell">
   <svg viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4m-5 0h10"/></svg>
   <strong>{{dedicatedScreen?'专属分辨率':'全局分辨率'}}</strong>
   <Dropdown width="100%" aria-label="分辨率" :options="sizes" :model-value="menuChoice.size" :disabled="menuBusy||!menuScreen" :commit="(v,ok)=>chooseDisplay({...menuChoice,size:String(v)},ok)"/>
  </div>
  <div class="display-cell">
   <Dropdown width="100%" aria-label="旋转屏幕" popup-class="screen-rotation-list" :options="directions" :model-value="menuScreen?.angle??-1"
     :disabled="menuBusy||!directions.length" :commit="(v,ok)=>rotateDisplay(Number(v),ok,()=>alive)">
    <template #trigger>
     <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 0 1 15-6l2 2m0-5v5h-5M21 13a9 9 0 0 1-15 6l-2-2m0 5v-5h5"/><rect x="7" y="9" width="10" height="6" rx="1" :transform="directions[menuScreen?.angle??0]?.label==='竖屏'?'rotate(90 12 12)':undefined"/></svg>
     <span>旋转屏幕</span>
    </template>
   </Dropdown>
  </div>
  <div class="display-cell">
   <Dropdown width="100%" aria-label="刷新率" :options="rates" :model-value="menuChoice.hz" :disabled="menuBusy||!menuScreen" popup-class="screen-rate-list" :commit="(v,ok)=>chooseDisplay({...menuChoice,hz:Number(v)},ok)">
    <template #trigger>
     <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 10a9 9 0 1 0-2 8M21 4v6h-6M12 7v5l3 2"/></svg>
     <span>{{menuChoice.hz ? menuChoice.hz+' Hz' : appearance.lang==='en'?'Refresh':'刷新率'}}</span></template>
   </Dropdown>
  </div>
 </div>
 <slot/>
<div class="paired" data-gp-game-row="brightness"> <div class="menu-level brightness" data-gp-game-row="brightness" data-gp-slider-draft @gp:slider-edit-cancel="cancelBrightnessEdit">
  <Slider v-if="brightnessView" :key="brightnessView.identity+brightnessView.dedicated+brightnessView.source" v-model="brightnessDraft"
    :label="brightnessView.dedicated?'专属亮度':'全局亮度'" :edit-scope="brightnessEditScope" :disabled="brightnessBusy" :min="0" :max="100" :step="1"
    :accelerate="true" :repeat-interval-ms="EDIT_REPEAT_BASE_MS" :repeat-rate-percent="PERFORMANCE_EDIT_REPEAT_RATE"
    :repeat-large-step="EDIT_LARGE_STEP" :value-text="brightnessDraft+'%'" :commit-unchanged="!brightnessView.dedicated" @commit="commitBrightness"/>
  <button v-else type="button" :disabled="brightnessBusy" @click="refreshBrightness()">亮度 · {{brightnessBusy?'读取中':'重试'}}</button>
 </div><MenuWireless kind="wifi"/></div>
<div class="paired" data-gp-game-row="volume"> <div class="menu-level" data-gp-game-row="volume">
  <Slider v-if="volume.source" v-model="volume.draft" :label="volume.label" :disabled="volume.busy" :min="0" :max="100" :step="1"
    :accelerate="true" :repeat-interval-ms="EDIT_REPEAT_BASE_MS" :repeat-rate-percent="PERFORMANCE_EDIT_REPEAT_RATE"
    :repeat-large-step="EDIT_LARGE_STEP" :value-text="volume.draft+'%'" @commit="v=>transact(volume,v)"/>
  <button v-else type="button" :disabled="volume.busy" @click="transact(volume)">{{volume.label}} · {{volume.busy?'读取中':'重试'}}</button>
 </div><MenuWireless kind="bt"/></div>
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
.paired{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:10px}
.paired .menu-level{padding:3px 10px}
.paired .menu-level :deep(.slider){grid-template-columns:60px minmax(0,1fr) 38px;gap:6px}
.paired .menu-level :deep(.slider-val){text-align:right}
.menu-display{grid-template-columns:minmax(0,calc(50% - 4px)) repeat(2,minmax(0,1fr));gap:8px}
.menu-display .display-cell{position:relative;display:block;isolation:isolate}.display-cell :deep(.dd){position:relative;z-index:0}
.display-cell>svg,.display-cell>strong{position:absolute;pointer-events:none;z-index:5;top:50%;transform:translateY(-50%)}
.display-cell>svg{width:16px;height:16px;left:12px;stroke:var(--accent);fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.display-cell>strong{left:35px;font-size:14px;color:var(--text);font-weight:650}
.menu-display .display-cell :deep(.dd-trigger){min-height:48px;padding:6px 12px 6px 109px;background:var(--console-surface-alt);border-radius:9px;border:1px solid var(--console-line);gap:6px}

.display-cell :deep(.dd-value){justify-content:end;text-align:right;color:var(--text-dim);font-size:12px}
.display-cell :deep(.dd-caret){color:var(--accent)}
.paired .menu-level :deep(.slider-label){display:flex;align-items:center;justify-content:center;text-align:center;width:100%;white-space:nowrap}
.menu-display .display-cell:lang(en)>strong{top:5px;transform:none;font-size:13px;line-height:18px}
.menu-display .display-cell:lang(en) :deep(.dd-trigger){padding:21px 8px 4px 35px}
.menu-display .display-cell:lang(en) :deep(.dd-value){justify-content:start;text-align:left}
.paired .menu-level:lang(en) :deep(.slider){grid-template-columns:80px minmax(0,1fr) 38px}
.paired .menu-level:lang(en) :deep(.slider-label){font-size:12px;white-space:normal;line-height:1.1}
.menu-display .display-cell:not(:first-child) :deep(.dd-trigger){
 padding:0 2px;justify-content:center;gap:4px;white-space:nowrap;color:var(--text);font-weight:600;
}
.menu-display .display-cell:not(:first-child) :deep(.dd-caret){display:none}
.menu-display .display-cell:not(:first-child) svg{width:16px;height:16px;flex:none;stroke:var(--accent);fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.menu-display .display-cell:not(:first-child):lang(en) :deep(.dd-trigger){gap:3px}
</style>

