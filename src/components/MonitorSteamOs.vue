<script setup lang="ts">
import {computed} from 'vue';
import {hudValue,type HudData,type HudMetricId} from '@/bridge/monitorHudModel';

const props=defineProps<{viewportWidth?:number;scale:number;data:HudData;fpsValid:boolean;losslessFps:boolean;paths:readonly string[]}>();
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
  return v.toFixed(id.endsWith('Usage')||id==='batteryPercent'?0:1);
}
// Keep the plot at 150 design units. Share spare width between columns,
// then center the row instead of stretching sparse samples across a wide display.
const geometry=computed(()=>{
  const gpu=discrete.value?245:158;
  const base=148+238+gpu+177+190+(battery.value?(plugged.value?216:345):0);
  const total=Math.max(base+170,40*width.value/height.value);
  const gaps=battery.value?6:5;
  const pad=Math.min(56,(total-base-170)/gaps);
  const inset=(total-base-170-pad*gaps)/2;
  const cpu=318+2*pad;
  const gpuX=cpu+238+pad,ram=gpuX+gpu+pad,vram=ram+177+pad;
  return {total,pad,inset,cpu,gpuX,ram,vram,batt:vram+190+pad};
});
// Don't stretch the first two or three real samples over the whole plot.
const plotWidth=computed(()=>150*Math.min(1,Math.max(0,props.data.frameTimes.length-1)/11));
const columns=computed(()=>{
  const a=geometry.value;
  type Slot=[HudMetricId,number,string];
  const columns:{label:string;color:string;x:number;slots:Slot[]}[]=[
    {label:'CPU',color:'#6ea6c2',x:a.cpu,slots:[['cpuUsage',116,'%'],['cpuPower',212,'W']]},
    {label:'GPU',color:'#56a07f',x:a.gpuX,slots:[['gpuUsage',116,'%']]},
    {label:'RAM',color:'#d37c89',x:a.ram,slots:[['ramUsed',132,'GiB']]},
    {label:'VRAM',color:'#c586b4',x:a.vram,slots:[['vramUsed',145,'GiB']]},
  ];
  if(discrete.value)columns[1].slots.push(['gpuPower',212,'W']);
  if(battery.value)columns.push({label:'BATT',color:'#ff996a',x:a.batt,
    slots:plugged.value?[['batteryPercent',136,'%']]:[['batteryPercent',136,'%'],['batteryPower',230,'W'],['batteryTime',333,'']]});
  return columns.map(col=>({...col,slots:col.slots.map(([id,x,unit])=>({id,x,unit,text:reading(id)}))}));
});
</script>

<template>
  <svg data-monitor-hud="ymcc" data-hud-layout="steamOs" :width="width" :height="height" :viewBox="`0 0 ${geometry.total} 40`" preserveAspectRatio="none"
       style="display:block;flex:none;pointer-events:none;user-select:none" font-family="'YMCC Unispace',monospace" font-weight="bold" font-size="24" fill="#fffaf0">
    <rect width="100%" height="40" fill="#090909"/>
    <g :transform="`translate(${geometry.inset},0)`">
      <g data-hud-metric="fps" :data-fps-state="fpsValid?'live':'unknown'">
        <text x="10" y="29" :font-size="losslessFps?17:24" fill="#ff7456">{{losslessFps?'LS FPS':'FPS'}}</text>
        <text x="130" y="29" text-anchor="end">{{fpsValid?hudValue(data,'fps'):'—'}}</text>
      </g>
      <path :d="`M${143+geometry.pad/2} 8V32`" stroke="#989898"/>
      <svg v-if="plotWidth>0" :x="306+geometry.pad-plotWidth" y="10" :width="plotWidth" height="20" data-hud-metric="frametimeGraph" viewBox="0 0 240 40" preserveAspectRatio="none">
        <polyline v-for="(points,i) in paths" :key="i" :points="points" stroke="#c1e9a2" stroke-width="1.6" fill="none"/>
      </svg>
      <g v-for="col in columns" :key="col.label" :transform="`translate(${col.x},0)`">
        <path :d="`M${-6-geometry.pad/2} 8V32`" :stroke="col.color"/>
        <text x="7" y="29" :fill="col.color">{{col.label}}</text>
        <g v-if="plugged && col.label==='BATT'" data-battery-plug="" transform="translate(188 20) rotate(45)" fill="#e2e6e8">
          <path d="M-9-5Q-10-5-10-4V-3Q-10-2-8-2V0Q-8 7-2 8V13A2 2 0 0 0 2 13V8Q8 7 8 0V-2Q10-2 10-3V-4Q10-5 9-5Z"/>
          <path d="M-4-5V-13M4-5V-13" stroke="#e2e6e8" stroke-width="3.6" stroke-linecap="round"/>
        </g>
        <g v-for="{id,x,unit,text} in col.slots" :key="id" :data-hud-metric="id">
          <text :x="x" y="29" text-anchor="end" :font-size="text.length>5?18:text.length===5&&id!=='batteryTime'?22:24">{{text}}</text>
          <text v-if="unit&&text!=='—'" :x="x+1" :y="unit==='%'?29:19" :font-size="unit==='%'?22:15">{{unit}}</text>
        </g>
      </g>
    </g>
  </svg>
</template>
