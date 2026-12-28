<script setup lang="ts">
import {computed,nextTick} from 'vue';
import {feedbackOnChange} from '@/bridge/keyFeedback';
import Slider from './Slider.vue';
import Dropdown from './Dropdown.vue';
import SwitchControl from './SwitchControl.vue';
import {automaticCpuControls,floatProtectionAvailable,manualCpuMinimum,CONTROL_POWER_SCHEMES,CONTROL_CORE_OPTIONS,SAVING_LEVELS,SAVING_RULES} from '@/bridge/performanceControls';
import {frameRateSetting,FRAME_RATE_CEILINGS} from '@/bridge/frameRateModel';
import type {BootDeviceCapabilities} from '@/bridge/bootModeModel';
import type {bootPerformanceBanks} from '@/bridge/bootModePerformance';
import BootSharedPerformance from './BootSharedPerformance.vue';

const props=defineProps<{support:BootDeviceCapabilities; bank:'ac'|'dc'; data:ReturnType<typeof bootPerformanceBanks> & {frames?:Record<string,unknown>}; disabled:boolean}>();
const emit=defineEmits<{set:[path:string,value:unknown]}>();
const set=(path:string,value:unknown)=>{if(!props.disabled)emit('set',path,value)};
const draft=computed(()=>props.data.controls[props.bank]);
const powerScheme=computed(()=>props.data.powerSchemes[props.bank]);
const cpuManaged=computed(()=>draft.value.mode==='auto'||powerScheme.value==='yeman')
const cpu=computed(()=>automaticCpuControls(draft.value))
const minimumState=computed(()=>manualCpuMinimum(draft.value))
const savingText=computed(()=>SAVING_RULES[draft.value.auto.saving].label)
const manual=computed(()=>draft.value.mode==='manual')
const protectionOn=computed(()=>draft.value.auto.floatProtection===true);
const hasHeadroom=computed(()=>floatProtectionAvailable(draft.value));
const hybrid=computed(()=>props.support.hybridCores?.state==='supported');
const frame=computed(()=>frameRateSetting(props.data.frames?.[props.bank]));
const minimum=3,maximum=150;
const frameOptions=FRAME_RATE_CEILINGS.map(value=>({value,label:value?value+' FPS':'关闭锁帧'}));
function fps(v:number){set('frames.'+props.bank+'.fps',v?Math.max(15,v):0)}
function frameCeiling(v:string|number){set('frames.'+props.bank+'.ceiling',Number(v))}
function choose(fn:(value:string|number)=>void){return (v:string|number,ok:()=>void)=>{if(!props.disabled){fn(v);ok()}}}
const limit=computed(()=>Math.min(25,draft.value.tdp));
const autoLimits=computed(()=>cpu.value.maxMHz?(cpu.value.minMHz/1000).toFixed(1)+' – '+(cpu.value.maxMHz/1000).toFixed(1)+' GHz':'不限');
function selectDraft(event:MouseEvent,key:'mode'|'scheme',value:string){
 if(props.disabled)return;
 const read=()=>key==='mode'?draft.value.mode:powerScheme.value;
 if(read()===value)return;
 return feedbackOnChange(event,key==='mode'?'InnerTabs':'DefaultOk',value,read,async()=>{
  if(key==='mode')change({mode:value});
  else set('powerSchemes.'+props.bank,value);
  await nextTick();
 });
}
function change(patch:Record<string,unknown>){
 const [key,value]=Object.entries(patch)[0];
 const [path,field]=value && typeof value==='object'?Object.entries(value)[0]:['',value];
 set('controls.'+props.bank+'.'+key+(path?'.'+path:''),field);
}
</script>
<template>
<div class="details" :inert="disabled">
<div class="line modes"><button v-for="m in ['auto','manual']" :aria-pressed="draft.mode===m" data-key-feedback-own-cue @click="selectDraft($event,'mode',m)">{{m==='auto'?'自动模式':'手动模式'}}</button>
<div class="summary"><small>{{manual?'手动 TDP':'浮动 TDP 区间'}}</small><b>{{manual?draft.tdp:cpu.targetTdp+' – '+draft.tdp}} W</b></div>
<template v-if="cpuManaged"><div class="summary"><small>CPU 频率</small><b>{{manual?(draft.manual.unlimited?'不限':(draft.manual.frequencyMHz/1000).toFixed(1)+' GHz'):autoLimits}}</b></div>
<div class="summary"><small>CPU 积极性</small><b>{{manual?draft.manual.aggressiveness:cpu.aggressiveness}}%</b></div></template><span v-else>CPU 由系统电源管理</span>
</div>
<div v-if="manual" class="line schemes" :data-field="'performance.powerSchemes.'+bank"><span>电源方案</span><button v-for="o in CONTROL_POWER_SCHEMES" :aria-pressed="powerScheme===o.value" data-key-feedback-own-cue @click="selectDraft($event,'scheme',o.value)">{{o.value==='yeman'?'野蛮系统电源':o.label}}</button></div>
<div class="pair limits"><div :data-field="'performance.controls.'+bank+'.tdp'"><Slider label="TDP" unit=" W" :model-value="draft.tdp" :min="minimum" :max="draft.tdpCeiling" :step="1" @update:model-value="v=>change({tdp:v})"/>
</div><div :data-field="'performance.controls.'+bank+'.tdpCeiling'"><Slider label="TDP 上限" unit=" W" :model-value="draft.tdpCeiling" :min="minimum" :max="maximum" :step="1" @update:model-value="v=>set('controls.'+bank+'.tdpCeiling',v)"/></div></div>
<div class="line limits" :data-field="'performance.frames.'+bank+'.fps'"><Slider label="目标帧率" :value-text="frame.fps?frame.fps+' FPS':'关闭'" :min="0" :max="frame.ceiling||300" :model-value="frame.fps" :step="1"  @update:model-value="fps"/>
<Dropdown width="160px" :model-value="frame.ceiling" :options="frameOptions" aria-label="帧率上限" :commit="choose(frameCeiling)"/></div>
<template v-if="!manual">
<div class="pair tune">
<div><Slider label="浮动节能" :model-value="SAVING_LEVELS.indexOf(draft.auto.saving)" :value-text="savingText" :min="0" :max="4" :step="1" @update:model-value="v=>change({auto:{saving:SAVING_LEVELS[v]}})"/>
<div class="ticks"><small v-for="s in SAVING_LEVELS">{{SAVING_RULES[s].label}}</small></div></div>
<div><Slider :data-field="'performance.controls.'+bank+'.auto.bias'" label="CPU / GPU 倾向" :model-value="draft.auto.bias" :min="0" :max="100" :step="5" @update:model-value="v=>change({auto:{bias:v}})"/><div class="ticks"><small>CPU 优先</small><small>50</small><small>GPU 优先</small></div></div>
</div>
<div class="line" :data-field="'performance.controls.'+bank+'.auto.floatProtection'">
<span>CPU保护</span><small v-if="!hasHeadroom">CPU 上限无需放宽</small>
<SwitchControl label="CPU保护" :color="bank" :model-value="protectionOn" :disabled="disabled||(!protectionOn&&!hasHeadroom)" @update:model-value="v=>change({auto:{floatProtection:v}})"/>
</div>
<div v-if="hybrid" class="line"><Slider :data-field="'performance.controls.'+bank+'.auto.coreSplit'" label="核心调度" :model-value="Math.min(draft.auto.coreSplit,limit)" :value-text="draft.auto.coreSplit>limit ? draft.auto.coreSplit+' W（范围外）' : undefined" :min="0" :max="limit" unit=" W" :step="1" @update:model-value="v=>change({auto:{coreSplit:v}})"/>
<label v-for="x in ['coreLow','coreHigh'] as const">{{x==='coreLow'?'低功耗区间':'高功耗区间'}}<Dropdown width="142px" :options="CONTROL_CORE_OPTIONS" :model-value="draft.auto[x]" :commit="choose(v=>change({auto:{[x]:v}}))"/></label></div>
<div v-else class="corehint">{{support.hybridCores?.state==='unsupported'?'全核心':'核心架构待确认'}}</div>
</template>
<template v-else-if="cpuManaged">
<div class="pair tune"><div><Slider :data-field="'performance.controls.'+bank+'.manual.frequencyMHz'" label="CPU 频率上限" :value-text="draft.manual.unlimited?'不限':(draft.manual.frequencyMHz/1000).toFixed(1)+' GHz'" :min="800" :max="7200" :step="100" :model-value="draft.manual.frequencyMHz" :disabled="draft.manual.unlimited" @update:model-value="v=>change({manual:{frequencyMHz:v}})"/><small>CPU 最小 {{minimumState}}%</small></div>
<Slider :data-field="'performance.controls.'+bank+'.manual.aggressiveness'" label="CPU 积极性" unit="%" :min="0" :max="100" :step="1" :model-value="draft.manual.aggressiveness" @update:model-value="v=>change({manual:{aggressiveness:v}})"/></div>
<div class="pair"><button v-for="x in ['unlimited','turbo'] as const" :aria-pressed="draft.manual[x]" @click="change({manual:{[x]:!draft.manual[x]}})">{{x==='turbo'?'睿频':'不限频率'}}<b>{{draft.manual[x]?'开启':'关闭'}}</b></button></div>
</template>
<div class="line end">
<Dropdown v-if="hybrid&&manual&&cpuManaged" :options="[...CONTROL_CORE_OPTIONS]" :model-value="draft.manual.coreMode" aria-label="大小核心" width="32%" :commit="choose(v=>change({manual:{coreMode:v}}))"/>
<BootSharedPerformance :support="support" :disabled="disabled"/>
</div>
</div>
</template>
<style scoped>
.details{display:grid;gap:10px;padding:12px 0 7px;font-size:15px;color:#e4eefb}
.line,.ticks,.form label{display:flex;align-items:center;gap:10px;justify-content:space-between}
.line>*,.pair>*,.three>*{min-width:0}
.line :deep(.slider),.line>button,.line>.summary{flex:1}
.line,.pair{min-height:38px}
.summary{display:grid;gap:3px;padding-left:12px;border-left:1px solid #ffffff21}
.summary b,.details :deep(.slider-val){color:#60beff}
.details small,.corehint{color:#9cacc1;font-size:13px}
.pair,.three{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:center;gap:10px}
.three{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
button{font:inherit;font-weight:550;border:1px solid #304155;color:var(--text);display:flex;gap:10px;align-items:center;justify-content:center;cursor:pointer;background:#1c2939;border-radius:7px;min-height:38px;padding:5px 11px}
button:hover,button[aria-pressed=true]{background:#183950;color:#70c9ff;border-color:#279feb}
button:disabled{opacity:.4}
button:focus-visible{outline:3px solid var(--accent);outline-offset:1px}
.pair button b,.end button b{margin-left:auto}
.details :deep(.slider){padding:0;margin:0;min-width:0}
.details :deep(.slider-head){margin:0;line-height:1.25}
.details :deep(.slider-label),.details :deep(.slider-val),.details :deep(.dd-trigger){font-size:15px}
.details :deep(.dd-trigger){min-height:37px}
.tune{gap:24px;background:#0d1723;padding:12px 14px;border-radius:9px}
.ticks{margin-top:2px}
.end{gap:8px}
.end button{min-height:42px}

.limits{gap:20px}
.line label{display:grid;gap:5px}
.details[inert]{opacity:.55}
.modes button,.schemes button{padding-inline:5px;white-space:nowrap}
.schemes button{font-size:14px}
@media(max-height:750px){.details{gap:8px;padding:5px 0}.tune{padding:8px 12px}}
</style>
