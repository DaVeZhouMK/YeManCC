<script setup lang="ts">
import MonitorBatteryPlug from './MonitorBatteryPlug.vue';
import { computed } from 'vue';
import MonitorWaveScroll from './MonitorWaveScroll.vue';
import { instrumentCopy, type InstrumentLanguage } from '@/bridge/monitorHudInstruments';
import { hudFontFamily, hudPercentValue, hudValue, type HudData, type HudMetricId } from '@/bridge/monitorHudModel';
import { coreTileUsage } from '@/bridge/monitorCoreTiles';

const props=defineProps<{held?:{fps:string;low:string};language?:InstrumentLanguage;backdrop?:number;data:HudData; fpsValid:boolean; losslessFps:boolean; paths:readonly string[]; ticks?:string; scale:number}>();
const lang=computed(()=>props.language??'en');
const copy=computed(()=>instrumentCopy[lang.value]);
const jp=computed(()=>lang.value==='ja');
const en=computed(()=>lang.value==='en');
// Narrow, fixed columns: keep the original English markings and numbers.
const classic=computed(()=>en.value
  ? {low:'Low 1%',network:'WI-FI',disk:'SSD',battery:'BATT'}
  : {low:copy.value.fps1,network:jp.value?'通信':'网络',disk:jp.value?'記憶':'硬盘',battery:copy.value.batteryPercent});
// YeManOBS-W-1.ovl, centered origin. 98 cells each side, 2 lines above
// and below center. Keep all columns stable during unavailable samples.
const cores=computed(()=>coreTileUsage(props.data.coreUsage,props.data.stale));
const gpu=computed(()=>hudPercentValue(props.data,'gpuUsage'));
const battery=computed(()=>hudPercentValue(props.data,'batteryPercent'));
function number(id:HudMetricId){
  const v=props.data.values[id];
  return !props.data.stale&&typeof v==='number'&&Number.isFinite(v)?v:null;
}
function reading(id:HudMetricId,unit='',digits=0,divisor=1){
  const v=number(id);
  if(v===null)return '—';
  const estimated=id==='batteryTime'?props.data.batteryTimeEstimated:id==='batteryPower'&&props.data.batteryPowerEstimated;
  const suffix=jp.value ? ({W:'瓦',H:'時',' G':'十億',G:'十億',C:'度'} as Record<string,string>)[unit]??unit : unit;
  return (estimated?'≈':'')+(v/divisor).toFixed(digits)+suffix;
}
function memoryColor(id:'ramUsage'|'vramUsage'){
  return (hudPercentValue(props.data,id)??0)>=89?'red':'#ddd';
}
function rate(a:HudMetricId,b:HudMetricId){
  const x=number(a),y=number(b);
  return x===null||y===null?'—':(x+y).toFixed(1)+(jp.value?'百万':'M');
}
const discrete=computed(()=>/^[de]gpu\b/i.test(props.data.gpuName??''));
const power=computed(()=>discrete.value
  ? reading('cpuPower')+'+'+reading('gpuPower')+(jp.value?'瓦':'W')
  : reading('cpuPower','W'));
const extra=computed(()=>discrete.value?54:0);
const showBattery=computed(()=>battery.value!==null||number('batteryPower')!==null||number('batteryTime')!==null);
// Keep Low and FPS out of the plotting area.
const plotExtra=104;
const width=computed(()=>(showBattery.value?1068:950)+extra.value+plotExtra);
const batteryColor=computed(()=>battery.value===null?'#aab4bf':battery.value<15?'#ff5b63':battery.value<30?'#f2c35a':'#57dc94');
const plugged=computed(()=>props.data.batteryPlugged===true && battery.value!==null);
const batteryLabel=computed(()=>{
  const parts=[];
  if(battery.value!==null)parts.push(battery.value.toFixed(0)+'%');
  if(number('batteryPower')!==null)parts.push(reading('batteryPower','W'));
  if(!plugged.value && number('batteryTime')!==null)parts.push(reading('batteryTime','H',1,60));
  return parts.join(' | ');
});
</script>

<template>
  <svg data-monitor-hud="ymcc" data-hud-layout="rtssClassic" :lang="lang" :viewBox="`0 0 ${width} 36`"
    :width="width*scale" :height="36*scale" style="display:block;flex:none;pointer-events:none;user-select:none"
    :font-family="hudFontFamily('rtssBold')" font-weight="900" font-size="23" letter-spacing="-.35" fill="#ddd"
    stroke="#111" stroke-width="2.2" stroke-linejoin="round" paint-order="stroke fill">
    <rect :width="width" height="36" fill="black" :fill-opacity="backdrop??(40/255)" stroke="none"/>
    <g fill="#aaa" font-size="23" stroke-width="1.2" opacity=".7">
      <text v-for="x in [123,249,374,494,630,739,847]" :key="x" :x="plotExtra+x+(x===123?0:extra)" y="24" text-anchor="middle">|</text>
    </g>
    <g data-hud-metric="fps" :data-fps-state="fpsValid?'live':held?'held':'unknown'">
      <text x="12" y="17" fill="#e45a53" :font-size="jp?12:losslessFps?14:19" :textLength="losslessFps||jp?47:undefined" lengthAdjust="spacingAndGlyphs" v-text="losslessFps?copy.generated:copy.fps"/>
      <text x="111" y="17" text-anchor="end" :font-size="Number(held?.fps??data.values.fps)>=100?17:19">{{ fpsValid?hudValue(data,'fps'):held?.fps??'—' }}</text>
      <g font-size="13" stroke-width="1.3" data-hud-metric="fps1">
        <text x="122" y="16" fill="#b0b4bc" v-text="classic.low"/><text x="216" y="16" text-anchor="end">{{ fpsValid?hudValue(data,'fps1'):held?.low??'—' }}</text>
      </g>
      <svg data-hud-metric="frametimeGraph" x="12" y="19" width="204" height="16" viewBox="0 0 240 40" preserveAspectRatio="none" overflow="hidden">
        <path v-if="!paths.length" d="M0 20H240" stroke="#f0f4fa" opacity=".35" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>
        <MonitorWaveScroll :data="data" :enabled="!held && !!paths.length">
        <polyline v-for="(path,i) in paths" :key="i" :points="path" stroke="#f0f4fa" stroke-width="1" stroke-linejoin="round" vector-effect="non-scaling-stroke" fill="none"/>
        <path v-if="ticks" :d="ticks" stroke="#ffb660" stroke-width="1" fill="none" vector-effect="non-scaling-stroke"/>
        </MonitorWaveScroll>
      </svg>
    </g>
    <g :transform="`translate(${plotExtra} 0)`">
    <text x="130" y="24" fill="#bb6500" :font-size="jp?15:19" v-text="copy.tdpLimit"/>
    <text x="180" y="25" :font-size="discrete?(power.length>7?17:20):(power.length>3?19:23)" data-hud-metric="cpuPower">{{ power }}</text>
    <g :transform="`translate(${extra} 0)`">
      <g data-hud-metric="cpuCores" stroke="none" transform="translate(0 34) scale(1 -1)">
        <rect v-for="(v,i) in cores" :key="i" :x="257+i*44/cores.length" :width="44/cores.length-.6"
          :height="v===null||v===0?0:Math.max(1/scale,v*.25)" :fill="(v??0)>=95?'red':(v??0)>=75?'yellow':'#02ed21'" fill-opacity=".48"/>
      </g>
      <text x="256" y="15" fill="#007da8" :font-size="en?19:jp?11:15" v-text="copy.cpu"/>
      <text letter-spacing="-.9" x="305" y="25" :font-size="jp?14:23" data-hud-metric="cpuClock">{{ reading('cpuClock',' G',1) }}</text>
      <g fill="#00886a">
        <text x="385" y="13" :font-size="en?16:jp?10:13" v-text="copy.cpu"/><text x="385" y="30" font-size="11" v-text="en?'TEMP':copy.cpuTemp"/>
      </g>
      <g data-hud-metric="cpuTemp" :fill="(number('cpuTemp')??0)>85?'red':'#ddd'">
        <text x="431" y="25" :font-size="jp?18:(number('cpuTemp')??0)>=99.5?18:23">{{ reading('cpuTemp','C') }}</text>
        <text v-if="!jp" x="479" y="16" font-size="18">°</text>
      </g>
      <rect v-if="gpu!==null" x="506" y="22" :width="gpu*.46" height="12" fill="#02ed21" stroke="none" fill-opacity=".29" data-hud-metric="gpuUsage"/>
      <text x="506" y="15" fill="#007a37" :font-size="en?19:jp?12:18" v-text="copy.gpu"/>
      <text letter-spacing="-.9" x="558" y="25" :font-size="jp?14:23" data-hud-metric="gpuClock">{{ reading('gpuClock',' G',1) }}</text>
      <g font-size="16" fill="#b3b300">
        <text x="636" y="14" :font-size="jp?11:16" v-text="copy.vramUsage"/><text x="646" y="32" :font-size="jp?11:16" v-text="copy.ramUsage"/>
      </g>
      <g :font-size="jp?10:12" text-anchor="end" stroke-width="1.4">
        <text x="732" y="13" data-hud-metric="vramUsed" :fill="memoryColor('vramUsage')">{{ reading('vramUsed','G',1) }}</text>
        <text x="732" y="32" data-hud-metric="ramUsed" :fill="memoryColor('ramUsage')">{{ reading('ramUsed','G',1) }}</text>
        <g fill="#73b8cc" font-size="16">
          <text :x="jp?782:794" y="13" v-text="classic.network"/><text :x="jp?782:788" y="32" v-text="classic.disk"/>
        </g>
        <text x="840" y="13" :font-size="rate('netDown','netUp').length>5?9:12">{{ rate('netDown','netUp') }}</text>
        <text x="840" y="32" :font-size="rate('diskRead','diskWrite').length>5?9:12">{{ rate('diskRead','diskWrite') }}</text>
      </g>
      <template v-if="showBattery">
        <text x="852" y="15" fill="#cd6868" font-size="19" v-text="classic.battery"/>
        <text x="854" y="32" font-size="11" opacity=".68" stroke-width="1">{{ hudValue(data,'clock') }}</text>
        <g data-hud-metric="batteryPercent" :color="batteryColor" stroke="none">
          <rect x="916" y="5" width="145" height="26" rx="4" fill="#10151b" fill-opacity=".68" stroke="currentColor" stroke-width="1.6"/>
          <rect x="1063" y="12" width="4" height="12" rx="1" fill="currentColor"/>
          <rect v-if="battery!==null" x="918" y="7" :width="141*battery/100" height="22" rx="2" fill="currentColor" fill-opacity=".32"/>
          <text :x="plugged?976:988.5" y="23" text-anchor="middle" fill="white" stroke="#111" stroke-width="1.4"
            :font-size="Math.min(15,(plugged?188:240)/Math.max(1,batteryLabel.length))">{{ batteryLabel }}</text>
          <MonitorBatteryPlug v-if="plugged" placement="translate(1044 18) scale(.64)"/>
        </g>
      </template>
      <text v-else x="899" y="24" font-size="17" text-anchor="middle">{{ hudValue(data,'clock') }}</text>
    </g>
    </g>
  </svg>
</template>
