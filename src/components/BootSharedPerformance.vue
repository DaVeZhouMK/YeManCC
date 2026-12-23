<script setup lang="ts">
import {computed,ref,onBeforeUnmount,onMounted,watch} from 'vue';
import {readSettingsSection,getSettingsRecoveryState} from '@/bridge/settingsRepository';
import {normalizeHyperThreadMode} from '@/bridge/performanceControls';
import Dropdown from './Dropdown.vue';
import type {BootDeviceCapabilities} from '@/bridge/bootModeModel';
import {isNativeRuntime} from '@/bridge/ipc';
import {captureSharedPowerPublicationPermit} from '@/bridge/powerLifecycleState';
import {captureKeyFeedbackAction} from '@/bridge/keyFeedback';
import {getContinuousPerformanceSnapshot,updateContinuousPerformanceControls} from '@/bridge/performanceSchedule';
import {ccdState as ccd,ccdAvailable,ccdOptions,retryCurrentCcd,watchCcdSettingsTopology,selectCcdMode} from '@/bridge/ccdRuntime';
import {undervoltState as uv,undervoltLabel,undervoltAvailable,useUndervoltPresentation,toggleUndervolt} from '@/bridge/undervoltRuntime';
const props=defineProps<{disabled:boolean;support:BootDeviceCapabilities}>();
let alive=true;
const busy=ref(false),error=ref('');
const showCcd=computed(()=>props.support.hybridCores?.state==='unsupported'&&ccdAvailable.value);
useUndervoltPresentation(()=>alive&&isNativeRuntime&&!props.disabled);
let stopCcd: (()=>void)|undefined;
onMounted(()=>{
  if(isNativeRuntime)stopCcd=watchCcdSettingsTopology('boot');
});
onBeforeUnmount(()=>{alive=false;stopCcd?.()});
const smt=ref<boolean>();
const current=computed(()=>smt.value??props.support.smt?.enabled);
// Global SMT is independent of the selected scene and the active game's policy.
let smtRead=0;
function scheduleChanged(event:Event){
  const schedule=(event as CustomEvent).detail;
  if(!schedule||!alive)return;
  ++smtRead;
  error.value='';
  smt.value=normalizeHyperThreadMode(schedule.hyperThreadPolicy)!=='off';
}
watch(()=>props.support.smt?.state,async(state,_,cleanup)=>{
  const read=++smtRead;
  error.value='';
  smt.value=undefined;
  if(!isNativeRuntime||state!=='supported')return;
  window.addEventListener('performance-schedule:changed',scheduleChanged);
  cleanup(()=>{++smtRead;window.removeEventListener('performance-schedule:changed',scheduleChanged)});
  try{
    const schedule=await readSettingsSection('performanceSchedule',{retryTransientRead:true});
    const recovery=getSettingsRecoveryState();
    if(alive&&read===smtRead&&recovery.status==='ready'&&recovery.persisted)
      smt.value=normalizeHyperThreadMode(schedule.hyperThreadPolicy)!=='off';
  }catch{/* An unconfirmed global preference stays unknown. */}
},{immediate:true});
async function switchSmt(event:MouseEvent) {
  if(!isNativeRuntime||props.disabled||busy.value||props.support.smt?.state!=='supported')return;
  const power=captureSharedPowerPublicationPermit();
  if(!power)return;
  const valid=()=>alive&&!props.disabled&&props.support.smt?.state==='supported'&&power.current();
  const shown=current.value, read=smtRead;
  const accept=captureKeyFeedbackAction(event);
  busy.value=true;error.value='';
  try{
    const prior=await getContinuousPerformanceSnapshot('global',undefined,undefined,'read-only');
    if(!valid()||!prior.smtAvailable||read!==smtRead)return;
    // Only toggle the state the user saw. An unknown or stale button
    // refreshes from the global policy without reversing a newer choice.
    const actual=prior.hyperThreadMode!=='off';
    if(shown==null||shown!==actual){
      ++smtRead;
      smt.value=actual;
      return;
    }
    const enabled=!shown;
    // Keep the click's exact publication through the queued settings commit.
    const owner={scope:power.wire.powerScope,publication:power.wire.powerPublicationRevision,
      key:power.operationKey,current:power.current};
    const result=await updateContinuousPerformanceControls(prior.identity,{hyperThreadMode:enabled?'default':'off'},valid,undefined,owner);
    if(!valid())return;
    // A saved-policy event (including our own) outranks a delayed reply.
    if(read===smtRead){
      ++smtRead;
      smt.value=result.hyperThreadMode!=='off';
    }
    if(enabled===smt.value&&enabled===(result.hyperThreadMode!=='off'))accept?.();
  }catch{if(valid())error.value='超线程未确认';}
  finally{if(alive)busy.value=false}
}
async function chooseCcd(value:string|number,ok:()=>void){
  const current=()=>alive&&!props.disabled&&showCcd.value;
  if(current()&&await selectCcdMode(value,current)&&current())ok();
}
async function switchUv(event:MouseEvent) {
  if(props.disabled||uv.busy||uv.pending||!undervoltAvailable.value)return;
  const accept=captureKeyFeedbackAction(event);
  if(await toggleUndervolt()&&alive)accept?.();
}
</script>
<template>
<div class="shared-quick">
  <small>全局 · 即时生效</small>
  <Dropdown v-if="showCcd" aria-label="CCD 调度" :model-value="ccd.mode" :options="ccdOptions" :disabled="disabled||ccd.busy" :commit="chooseCcd" :retry-current="retryCurrentCcd" width="28%"/>
  <button type="button" :disabled="disabled||busy||support.smt?.state!=='supported'" :aria-pressed="current" data-key-feedback-own-cue @click="switchSmt">
    超线程<b>{{support.smt?.state==='unsupported'?'不可用':support.smt?.state!=='supported'||current==null?'待确认':current?'开启':'关闭'}}</b>
  </button>
  <button type="button" :disabled="disabled||uv.busy||uv.pending||!undervoltAvailable" :aria-pressed="uv.enabled" data-key-feedback-own-cue @click="switchUv">
    降压<b>{{undervoltLabel}}</b>
  </button>
  <small v-if="error" role="status">{{error}}</small>
  <small v-if="uv.notice" role="status">{{uv.notice}}</small>
  <small v-if="showCcd&&ccd.notice" role="status">{{ccd.notice}}</small>
</div>
</template>
<style scoped>
.shared-quick{display:flex;align-items:center;flex:1;gap:8px;flex-wrap:wrap}
small{color:var(--text-dim);font-size:13px}
button{font:inherit;font-weight:550;border:1px solid #304155;color:var(--text);display:flex;flex:1;gap:7px;align-items:center;justify-content:space-between;cursor:pointer;background:#1c2939;border-radius:7px;min-height:39px;padding:5px 11px;white-space:nowrap}
button:enabled:hover,button[aria-pressed=true]{background:#183950;color:#70c9ff;border-color:var(--accent)}
button:disabled{opacity:.5;cursor:default}
</style>
