<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';
import {invoke, isNativeRuntime} from '@/bridge/ipc';
import {captureSharedPowerPublicationPermit} from '@/bridge/powerLifecycleState';
import {captureKeyFeedbackAction} from '@/bridge/keyFeedback';
import {HUD_LAYOUTS,HUD_VISIBILITIES,HUD_LANGUAGES,HUD_CROSSHAIRS,GAMEPAD_MAPPING_APPEARANCES,CPU_ALERT_TEMPERATURES,HUD_POSITIONS,
  monitorStyle,selectMonitorStyle,normalizeMonitorOutput,setCpuAlert,switchMonitorHudTemplate,type MonitorOutputPreferences} from '@/bridge/monitorHudModel';
import {cloneBootValue,type BootConfig} from '@/bridge/bootModeModel';
import Dropdown from './Dropdown.vue';
import Slider from './Slider.vue';
const props=defineProps<{value:BootConfig;disabled:boolean;scene:boolean}>();
const emit=defineEmits<{change:[BootConfig]}>();
const prefs=computed(()=>normalizeMonitorOutput(props.value.preferences));
// Match the monitor and fan pages without erasing preferences while popups are muted.
const throttleOn=computed(()=>prefs.value.popupEnabled && prefs.value.cpuThrottleAlert);
const selectedCpuLimit=computed(()=>prefs.value.popupEnabled && prefs.value.cpuTemperatureAlert ? prefs.value.cpuTemperatureLimit : 0);
import {modes as outputModes} from '@/bridge/monitorOverview';
const mode=computed(()=>monitorStyle(prefs.value.ymcc.layout));
const backdropKey=computed(()=>mode.value==='steamOs'?'steamBackdrop':'retroBackdrop');
const fixedLayout=computed(()=>mode.value!=='desktop');
const layouts=HUD_LAYOUTS.filter(l=>l.value!=='rtssClassic');
const appearances=[...GAMEPAD_MAPPING_APPEARANCES];
const visibility=[{value:'off',label:'关闭'}, ...HUD_VISIBILITIES];
const heat=[{value:0,label:'关闭'}, ...CPU_ALERT_TEMPERATURES.map(value=>({value,label:value+' °C'}))];
const keys=[['dragLocked','锁定拖动'],['popupEnabled','弹出提示'],['gamepadStatusEnabled','手柄映射']] as const;
const modes=[{value:'A',label:'A 模板'},{value:'B',label:'B 模板'}];
function change(edit:(p:MonitorOutputPreferences)=>void) {
  if(props.disabled)return;
  const next=cloneBootValue(prefs.value);
  edit(next);
  emit('change',{...props.value,preferences:normalizeMonitorOutput(next) as unknown as BootConfig});
}
function template(value:string|number){
  if(props.disabled || (value!=='A'&&value!=='B') || prefs.value.ymccTemplate===value)return;
  const source=props.value.preferences as unknown as MonitorOutputPreferences;
  const next=switchMonitorHudTemplate(source,value);
  const target=source?.ymccTemplates?.[value];
  if(target && target.dragLocked===undefined && typeof source?.ymcc?.dragLocked==='boolean'){
    next.ymcc.dragLocked=source.ymcc.dragLocked;
    if(next.ymccTemplates?.[value])next.ymccTemplates[value].dragLocked=source.ymcc.dragLocked;
  }
  emit('change',{...props.value,preferences:next as unknown as BootConfig});
}
function updateTiming(value:string|number) {
  change(p=>{
    p.enabled=value!=='off';p.output='ymcc';
    const visibility=HUD_VISIBILITIES.find(v=>v.value===value)?.value;
    if(visibility&&!props.scene)p.ymcc.visibility=p.ymccVisibility=visibility;
  });
}
const timingOptions=computed(()=>props.scene?visibility.filter(x=>x.value==='off'||x.value===prefs.value.ymccVisibility):visibility);
function editPlacement(edit:(appearance:MonitorOutputPreferences['ymcc'])=>void){
  change(p=>{
    edit(p.ymcc);
    // An explicit position/lock selection supersedes older drag events,
    // but a later drag can still win at startup.
    p.ymcc.dragRevision=Math.max((p.ymcc.dragRevision??0)+1,Date.now());
  });
}
function setPosition(value:string|number){
  const target=HUD_POSITIONS.find(item=>item.value===value);
  if(target)editPlacement(p=>{p.position=target.value;delete p.dragX;delete p.dragY;});
}
function toggle(key:typeof keys[number][0]){
  if(key==='dragLocked')return editPlacement(p=>{p.dragLocked=!p.dragLocked;});
  if(key!=='popupEnabled'||!props.scene)change(p=>{p[key]=!p[key];});
}
const poll=[{value:'slow',label:'慢:3000 ms'},{value:'medium',label:'中:1000 ms'},{value:'fast',label:'快:500 ms'}];
type HwState={ok?:boolean;linked?:boolean;preset?:string;globalMs?:number;runtimePeriodMs?:number;sensorSaving?:boolean|null;sensorCheckNeeded?:boolean;sensorSavingAvailable?:boolean;configurationConfirmed?:boolean;stopConfirmed?:boolean;maximized?:boolean};
const hw=ref<HwState>(),pending=ref(false),message=ref('');
const linked=computed(()=>hw.value?.linked===true);
const saving=computed(()=>!hw.value?.sensorCheckNeeded&&hw.value?.sensorSavingAvailable===true?hw.value.sensorSaving:null);
let alive=true;
async function hardware(mode:string,edit:Record<string,unknown>={},accepted?:()=>void){
  if(!alive||pending.value||!isNativeRuntime||(mode!=='status'&&props.disabled))return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit)return;
  pending.value=true;message.value='';
  const current=()=>alive&&permit.current();
  const call=(command:string,data:Record<string,unknown>={})=>invoke<HwState>('monitor.hwinfo.manage',{mode:command,...data,...permit.wire},{timeoutMs:command==='status'?8000:110000});
  try{
    const result=await call(mode,edit);
    if(!current())return;
    if(mode==='show-sensors'){
      if(!result.ok||result.maximized!==true)throw Error();
    }else{
      const status=mode==='status'||mode==='probe-settings'?result:await call('status');
      if(!current())return;
      hw.value=status;
      if(mode==='set-link'&&(!result.ok||status.linked!==edit.enabled||(!edit.enabled&&!result.stopConfirmed)))throw Error();
      if(mode==='apply-preset'&&(!result.ok||!result.configurationConfirmed||status.preset!==edit.pollPreset))throw Error();
      if(mode==='apply-saving'&&(!result.ok||!result.configurationConfirmed||status.sensorSaving!==edit.sensorSaving))throw Error();
    }
    accepted?.();
  }catch{if(current())message.value='HWiNFO 状态未确认';}
  finally{if(alive)pending.value=false;}
}
onMounted(()=>void hardware('status'));
onBeforeUnmount(()=>{alive=false});
</script>
<template>
<div class="monitor-panel">
 <div class="templates" data-field="monitor.preferences.ymccTemplate"><strong>监控模板</strong>
  <button type="button" v-for="m in modes" :key="m.value" :disabled="disabled" :aria-pressed="m.value===prefs.ymccTemplate" @click="template(m.value)">{{m.label}}</button>
 </div>
 <div class="pair monitor">
  <section>
   <strong>监控输出</strong>
   <div class="three"><button type="button" v-for="style in outputModes" :key="style.value" :disabled="disabled" :aria-pressed="mode===style.value" @click="change(p=>selectMonitorStyle(p,style.value))">{{style.label}}</button></div>
   <Slider v-if="fixedLayout" :label="mode==='steamOs'?'横板大小':'复古模板大小'" :disabled="disabled" :min="20" :max="120" :step="5" :model-value="Math.round(prefs.ymcc.scale*100)" unit="%" @update:model-value="v=>change(p=>p.ymcc.scale=v/100)"/>
   <Slider v-if="fixedLayout" label="黑色底板可见度" unit="%" :min="0" :max="100" :step="1" :model-value="Math.round((prefs.ymcc[backdropKey]??(backdropKey==='steamBackdrop'?1:40/255))*100)" :key="backdropKey" :disabled="disabled" @update:model-value="v=>change(p=>p.ymcc[backdropKey]=v/100)"/>
   <label v-else>监控样式<Dropdown width="100%" :disabled="disabled" aria-label="监控样式" :model-value="prefs.ymcc.layout" :options="layouts" @update:model-value="v=>change(p=>p.ymcc.layout=layouts.find(x=>x.value===v)!.value)"/></label>
   <div class="three">
    <label>监控出现<Dropdown aria-label="监控出现" width="100%" :disabled="disabled" :options="timingOptions" :model-value="prefs.enabled?prefs.ymccVisibility:'off'" @update:model-value="updateTiming"/></label>
    <label>监控语言<Dropdown width="100%" :disabled="disabled" :model-value="prefs.ymcc.language??'en'" aria-label="监控语言" :options="[...HUD_LANGUAGES]" @update:model-value="v=>change(p=>p.ymccLanguage=HUD_LANGUAGES.find(x=>x.value===v)!.value)"/></label>
    <label>屏幕准星<Dropdown width="100%" :disabled="disabled" :model-value="prefs.ymcc.crosshair" aria-label="屏幕准星" :options="[...HUD_CROSSHAIRS]" @update:model-value="v=>change(p=>p.ymcc.crosshair=HUD_CROSSHAIRS.find(x=>x.value===v)!.value)"/></label>
   </div>
   <div class="three"><button type="button" v-for="[key,label] in keys" :key="key" :disabled="disabled||scene&&key==='popupEnabled'" :aria-pressed="key==='dragLocked'?prefs.ymcc.dragLocked:prefs[key]" @click="toggle(key)"><i/>{{label}}</button></div>
   <div class="pair">
    <Slider v-if="prefs.gamepadStatusEnabled" label="映射大小" :disabled="disabled" :model-value="prefs.gamepadStatusScale" unit="%" :min="50" :max="200" :step="10" @update:model-value="v=>change(p=>p.gamepadStatusScale=v)"/>
    <Slider v-else-if="!fixedLayout" label="面板大小" :disabled="disabled" :model-value="Math.round(prefs.ymcc.scale*100)" unit="%" :min="50" :max="150" :step="5" @update:model-value="v=>change(p=>p.ymcc.scale=v/100)"/>
    <Dropdown v-if="prefs.gamepadStatusEnabled" :disabled="disabled" :options="appearances" :model-value="prefs.gamepadStatusAppearance" width="100%" aria-label="手柄映射外观" @update:model-value="v=>change(p=>p.gamepadStatusAppearance=appearances.find(x=>x.value===v)!.value)"/>
    <Dropdown v-else :disabled="disabled" :options="[...HUD_POSITIONS]" :model-value="prefs.ymcc.position" width="100%" aria-label="监控位置" @update:model-value="setPosition"/>
   </div>
  </section>
  <section>
   <strong>HWiNFO <small>全局联动</small></strong>
   <div class="pair"><button type="button" :disabled="disabled||pending" data-key-feedback-own-cue :aria-pressed="linked" @click="hardware(hw?.linked==null?'status':'set-link',{enabled:!linked},captureKeyFeedbackAction($event)??undefined)">{{hw?.linked==null?'重新检测':linked?'监控数据已开启':'监控数据已关闭'}}</button>
    <button type="button" :disabled="disabled||!linked||pending" data-key-feedback-own-cue @click="hardware('show-sensors',{},captureKeyFeedbackAction($event)??undefined)">启动 HWiNFO</button></div>
   <div class="pair"><label>监控刷新率<Dropdown aria-label="监控刷新率" width="100%" :options="poll" :disabled="disabled||pending||!linked" :model-value="hw?.preset||''" :commit="(v,ok)=>hardware('apply-preset',{pollPreset:v},ok)"/></label>
    <label>监控节能<button type="button" :disabled="disabled||pending||!linked" :aria-pressed="saving??undefined" data-key-feedback-own-cue @click="hardware(saving==null?'probe-settings':'apply-saving',saving==null?{}:{sensorSaving:!saving},captureKeyFeedbackAction($event)??undefined)">{{saving==null?'重新检测':saving?'已开启':'已关闭'}}</button></label>
   </div>
   <div class="pair"><label>降频通知<button type="button" :disabled="disabled||scene" :aria-pressed="throttleOn" @click="change(p=>setCpuAlert(p,'cpuThrottleAlert',!throttleOn))">{{throttleOn?'已开启':'已关闭'}}</button></label>
    <label>高温通知<Dropdown aria-label="高温通知" width="100%" :options="heat" :disabled="disabled||scene" :model-value="selectedCpuLimit" @update:model-value="v=>change(p=>setCpuAlert(p,'cpuTemperatureAlert',!!v,Number(v)))"/></label></div>
   <small role="status">{{message || (scene?'通知和出现时机跟随全局':'HWiNFO 联动设置立即生效')}}</small>
  </section>
 </div>
</div>
</template>
<style scoped>
.templates,.pair,.three{display:grid;align-items:center;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.templates{grid-template-columns:auto 125px 125px;gap:12px;margin:10px 0}
button{font:inherit;font-weight:550;border:1px solid #304155;color:var(--text);display:flex;gap:7px;align-items:center;justify-content:center;cursor:pointer;background:#1c2939;border-radius:7px;min-height:38px;padding:5px;white-space:nowrap}
button:enabled:hover,button[aria-pressed=true]{background:#183950;color:#70c9ff;border-color:var(--accent)}
button:disabled{opacity:.5;cursor:default}
.monitor{align-items:start;gap:12px}
.monitor section{display:grid;gap:13px;background:#101924;border-radius:8px;padding:13px;align-content:start}
.monitor label{display:grid;gap:6px;min-width:0}
.monitor .three{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.monitor .three button{font-size:14px;gap:6px;padding-inline:3px}
.monitor i{width:8px;height:8px;border-radius:50%;background:#586877}
.monitor [aria-pressed=true] i{background:var(--accent);box-shadow:0 0 6px #2ea6ff77}
.monitor small{color:var(--text-dim);font-size:13px;font-weight:400}
.monitor :deep(.slider){padding:0}
.monitor :deep(.dd-trigger){min-height:38px;font-size:15px}
@media(max-width:950px){
.monitor{gap:9px}
.monitor section{padding:10px;gap:12px}
.monitor button{font-size:14px}
.monitor .three button{gap:4px;font-size:13px}
.monitor :deep(.dd-trigger){font-size:14px;padding-inline:8px}
.monitor :deep(.slider-label),.monitor :deep(.slider-val){font-size:14px}}
@media(max-width:720px){.monitor{grid-template-columns:1fr}}
</style>
