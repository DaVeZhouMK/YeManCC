<script setup lang="ts">
import MonitorWaveScroll from './MonitorWaveScroll.vue';
import MonitorBatteryPlug from './MonitorBatteryPlug.vue';
import {computed} from 'vue';
import {instrumentCopy,type InstrumentLanguage} from '@/bridge/monitorHudInstruments';
import {hudValue,type HudData,type HudMetricId} from '@/bridge/monitorHudModel';

const props=defineProps<{held?:{fps:string;low:string};language?:InstrumentLanguage;viewportWidth?:number;backdrop?:number;scale:number;data:HudData;fpsValid:boolean;losslessFps:boolean;paths:readonly string[]}>();
const lang=computed(()=>props.language??'en');
const copy=computed(()=>instrumentCopy[lang.value]);
const labels=computed<Record<string,string>>(()=>({
  CPU:copy.value.cpu,GPU:copy.value.gpu,RAM:copy.value.ramUsage,
  VRAM:copy.value.vramUsage,BATT:lang.value==='en'?'BATT':copy.value.batteryPercent,
}));
function unitLabel(unit:string) {
  return lang.value!=='ja'?unit:unit==='W'?'瓦':unit==='°C'?'度':unit==='GiB'?'十億':unit;
}
// Size against the host viewport, never against the already resized overlay HWND.
const screenWidth=computed(()=>props.viewportWidth??(typeof window==='undefined'?1280:window.screen.width*window.devicePixelRatio||1280));
const width=computed(()=>Math.round(screenWidth.value*Math.min(1,props.scale)));
const height=computed(()=>Math.round(40*Math.sqrt(Math.max(1,screenWidth.value/1280))*props.scale));
const discrete=computed(()=>/^[de]gpu\b/i.test(props.data.gpuName??''));
function number(id:HudMetricId){
  const v=props.data.values[id];
  return !props.data.stale&&typeof v==='number'&&Number.isFinite(v)?v:null;
}
const plugged=computed(()=>props.data.batteryPlugged===true && number('batteryPercent')!==null);
const battery=computed(()=>number('batteryPercent')!==null||number('batteryPower')!==null||number('batteryTime')!==null);
function reading(id:HudMetricId){
  const v=number(id);
  if(v===null)return '—';
  if(id==='batteryTime'){
    const m=Math.round(v);
    return (props.data.batteryTimeEstimated?'≈':'')+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  }
  if(id==='batteryPower')return (props.data.batteryPowerEstimated?'≈':'')+(v>0?'+':'')+Math.abs(v).toFixed(1);
  return v.toFixed(id.endsWith('Temp')||id.endsWith('Usage')||id==='batteryPercent'?0:1);
}
// Keep the plot at 150 design units. Share spare width between columns,
// then center the row instead of stretching sparse samples across a wide display.
const geometry=computed(()=>{
  const cpuWidth=330, gpu=discrete.value?330:158;
  const base=148+cpuWidth+gpu+177+190+(battery.value?(plugged.value?216:345):0);
  const total=Math.max(base+170,40*width.value/height.value);
  const gaps=battery.value?6:5;
  const pad=Math.min(56,(total-base-170)/gaps);
  const inset=(total-base-170-pad*gaps)/2;
  const cpu=318+2*pad;
  const gpuX=cpu+cpuWidth+pad,ram=gpuX+gpu+pad,vram=ram+177+pad;
  return {total,pad,inset,cpu,gpuX,ram,vram,batt:vram+190+pad};
});
// Don't stretch the first two or three real samples over the whole plot.
const plotWidth=150;
const columns=computed(()=>{
  const a=geometry.value;
  type Slot=[HudMetricId,number,string];
  const columns:{label:string;color:string;x:number;slots:Slot[]}[]=[
    {label:'CPU',color:'#6ea6c2',x:a.cpu,slots:[['cpuUsage',116,'%'],['cpuPower',212,'W'],['cpuTemp',288,'°C']]},
    {label:'GPU',color:'#56a07f',x:a.gpuX,slots:[['gpuUsage',116,'%']]},
    {label:'RAM',color:'#d37c89',x:a.ram,slots:[['ramUsed',132,'GiB']]},
    {label:'VRAM',color:'#c586b4',x:a.vram,slots:[['vramUsed',145,'GiB']]},
  ];
  if(discrete.value)columns[1].slots.push(['gpuPower',212,'W'],['gpuTemp',288,'°C']);
  if(battery.value)columns.push({label:'BATT',color:'#ff996a',x:a.batt,
    slots:plugged.value?[['batteryPercent',136,'%']]:[['batteryPercent',136,'%'],['batteryPower',230,'W'],['batteryTime',333,'']]});
  return columns.map(col=>({...col,slots:col.slots.map(([id,x,unit])=>({id,x,unit,text:reading(id)}))}));
});
</script>

<template>
  <svg data-monitor-hud="ymcc" data-hud-layout="steamOs" :lang="lang" :width="width" :height="height" :viewBox="`0 0 ${geometry.total} 40`" preserveAspectRatio="none"
       style="display:block;flex:none;pointer-events:none;user-select:none" font-family="'YMCC Unispace',monospace" font-weight="bold" font-size="24" fill="#fffaf0">
    <rect width="100%" height="40" fill="#090909" :fill-opacity="backdrop??1"/>
    <g :transform="`translate(${geometry.inset},0)`">
      <g data-hud-metric="fps" :data-fps-state="fpsValid?'live':held?'held':'unknown'">
        <text x="10" y="29" :font-size="lang==='ja'?17:losslessFps?17:24" fill="#ff7456" v-text="losslessFps?copy.generated:copy.fps"/>
        <text x="130" y="29" text-anchor="end">{{fpsValid?hudValue(data,'fps'):held?.fps??'—'}}</text>
      </g>
      <path :d="`M${143+geometry.pad/2} 8V32`" stroke="#989898"/>
      <svg :x="306+geometry.pad-plotWidth" y="10" :width="plotWidth" height="20" data-hud-metric="frametimeGraph" overflow="hidden" viewBox="0 0 240 40" preserveAspectRatio="none">
        <path v-if="!paths.length" d="M0 20H240" stroke="#c1e9a2" opacity=".35" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>
        <MonitorWaveScroll :data="data" :enabled="!held && !!paths.length">
        <polyline v-for="(points,i) in paths" :key="i" :points="points" stroke="#c1e9a2" stroke-width="1.6" fill="none"/>
        </MonitorWaveScroll>
      </svg>
      <g v-for="col in columns" :key="col.label" :transform="`translate(${col.x},0)`">
        <path :d="`M${-6-geometry.pad/2} 8V32`" :stroke="col.color"/>
        <text x="7" y="29" :fill="col.color" :font-size="lang==='en'?24:Math.min(22,(col.label==='VRAM'||col.label==='BATT'?67:53)/labels[col.label].length)" v-text="labels[col.label]"/>
        <MonitorBatteryPlug v-if="plugged && col.label==='BATT'" placement="translate(188 20)"/>
        <g v-for="{id,x,unit,text} in col.slots" :key="id" :data-hud-metric="id">
          <text :x="x" y="29" text-anchor="end" :font-size="text.length>5?18:text.length===5&&id!=='batteryTime'?22:24">{{text}}</text>
          <!-- The bundled Unispace subset lacks the degree sign. Avoid system font fallback. -->
          <g v-if="unit==='°C'&&lang!=='ja'&&text!=='—'" :transform="`translate(${x+2} 0)`" aria-label="°C">
            <circle cx="3" cy="10" r="2.1" fill="none" stroke="#fffaf0" stroke-width="1.6"/>
            <text x="7" y="19" font-size="15">C</text>
          </g>
          <text v-else-if="unit&&text!=='—'" :x="x+1" :y="unit==='%'?29:19" :font-size="unit==='%'?22:15" v-text="unitLabel(unit)"/>
        </g>
      </g>
    </g>
  </svg>
</template>
