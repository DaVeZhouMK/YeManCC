<script setup lang="ts">
import { computed } from 'vue';
import { hudFontFamily, hudPercentValue, hudValue, type HudData, type HudMetricId } from '@/bridge/monitorHudModel';
import { coreTileUsage } from '@/bridge/monitorCoreTiles';

const props=defineProps<{data:HudData; fpsValid:boolean; losslessFps:boolean; paths:readonly string[]; scale:number}>();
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
  return (estimated?'≈':'')+(v/divisor).toFixed(digits)+unit;
}
function memoryColor(id:'ramUsage'|'vramUsage'){
  return (hudPercentValue(props.data,id)??0)>=89?'red':'#ddd';
}
function rate(a:HudMetricId,b:HudMetricId){
  const x=number(a),y=number(b);
  return x===null||y===null?'—':(x+y).toFixed(1)+'M';
}
const discrete=computed(()=>/^[de]gpu\b/i.test(props.data.gpuName??''));
const power=computed(()=>discrete.value
  ? reading('cpuPower')+'+'+reading('gpuPower')+'W'
  : reading('cpuPower','W'));
const extra=computed(()=>discrete.value?54:0);
const showBattery=computed(()=>battery.value!==null||number('batteryPower')!==null||number('batteryTime')!==null);
const width=computed(()=>(showBattery.value?1068:950)+extra.value);
const batteryColor=computed(()=>battery.value===null?'#aab4bf':battery.value<15?'#ff5b63':battery.value<30?'#f2c35a':'#57dc94');
const batteryLabel=computed(()=>{
  const parts=[];
  if(battery.value!==null)parts.push(battery.value.toFixed(0)+'%');
  if(number('batteryPower')!==null)parts.push(reading('batteryPower','W'));
  if(number('batteryTime')!==null)parts.push(reading('batteryTime','H',1,60));
  return parts.join(' | ');
});
</script>

<template>
  <svg data-monitor-hud="ymcc" data-hud-layout="rtssClassic" :viewBox="`0 0 ${width} 36`"
    :width="width*scale" :height="36*scale" style="display:block;flex:none;pointer-events:none;user-select:none"
    :font-family="hudFontFamily('rtssBold')" font-weight="900" font-size="23" letter-spacing="-.35" fill="#ddd"
    stroke="#111" stroke-width="2.2" stroke-linejoin="round" paint-order="stroke fill">
    <rect :width="width" height="36" fill="black" :fill-opacity="40/255" stroke="none"/>
    <g fill="#aaa" font-size="23" stroke-width="1.2" opacity=".7">
      <text v-for="x in [123,249,374,494,630,739,847]" :key="x" :x="x===123?x:x+extra" y="24" text-anchor="middle">|</text>
    </g>
    <g data-hud-metric="fps" :data-fps-state="fpsValid?'live':'unknown'">
      <svg data-hud-metric="frametimeGraph" x="12" y="0" width="101" height="36" viewBox="0 0 240 40" preserveAspectRatio="none">
        <polyline v-for="(path,i) in paths" :key="i" :points="path" stroke="white" stroke-opacity=".65" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/>
      </svg>
      <text x="12" y="21" fill="#bd4848" :font-size="losslessFps?16:22" :textLength="losslessFps?51:undefined" lengthAdjust="spacingAndGlyphs">{{ losslessFps?'LS FPS':'FPS' }}</text>
      <text x="69" y="21" :font-size="Number(data.values.fps)>=100?20:23">{{ fpsValid?hudValue(data,'fps'):'—' }}</text>
      <g opacity=".48" font-size="10" stroke-width="1" data-hud-metric="fps1">
        <text x="16" y="33">Low 1%</text><text x="75" y="33">{{ fpsValid?hudValue(data,'fps1'):'' }}</text>
      </g>
    </g>
    <text x="130" y="24" fill="#bb6500" font-size="19">TDP</text>
    <text x="180" y="25" :font-size="discrete?(power.length>7?17:20):(power.length>3?19:23)" data-hud-metric="cpuPower">{{ power }}</text>
    <g :transform="`translate(${extra} 0)`">
      <g data-hud-metric="cpuCores" stroke="none" transform="translate(0 34) scale(1 -1)">
        <rect v-for="(v,i) in cores" :key="i" :x="257+i*44/cores.length" :width="44/cores.length-.6"
          :height="v===null||v===0?0:Math.max(1/scale,v*.25)" :fill="(v??0)>=95?'red':(v??0)>=75?'yellow':'#02ed21'" fill-opacity=".48"/>
      </g>
      <text x="256" y="15" fill="#007da8" font-size="19">CPU</text>
      <text letter-spacing="-.9" x="305" y="25" data-hud-metric="cpuClock">{{ reading('cpuClock',' G',1) }}</text>
      <g fill="#00886a">
        <text x="385" y="13" font-size="16">CPU</text><text x="385" y="30" font-size="11">TEMP</text>
      </g>
      <g data-hud-metric="cpuTemp" :fill="(number('cpuTemp')??0)>85?'red':'#ddd'">
        <text x="431" y="25" :font-size="(number('cpuTemp')??0)>=99.5?18:23">{{ reading('cpuTemp','C') }}</text>
        <text x="479" y="16" font-size="18">°</text>
      </g>
      <rect v-if="gpu!==null" x="506" y="22" :width="gpu*.46" height="12" fill="#02ed21" stroke="none" fill-opacity=".29" data-hud-metric="gpuUsage"/>
      <text x="506" y="15" fill="#007a37" font-size="19">GPU</text>
      <text letter-spacing="-.9" x="558" y="25" data-hud-metric="gpuClock">{{ reading('gpuClock',' G',1) }}</text>
      <g font-size="16" fill="#b3b300">
        <text x="636" y="14">VRAM</text><text x="646" y="32">RAM</text>
      </g>
      <g font-size="12" text-anchor="end" stroke-width="1.4">
        <text x="732" y="13" data-hud-metric="vramUsed" :fill="memoryColor('vramUsage')">{{ reading('vramUsed','G',1) }}</text>
        <text x="732" y="32" data-hud-metric="ramUsed" :fill="memoryColor('ramUsage')">{{ reading('ramUsed','G',1) }}</text>
        <g fill="#73b8cc" font-size="16">
          <text x="794" y="13">WI-FI</text><text x="788" y="32">SSD</text>
        </g>
        <text x="840" y="13" :font-size="rate('netDown','netUp').length>5?9:12">{{ rate('netDown','netUp') }}</text>
        <text x="840" y="32" :font-size="rate('diskRead','diskWrite').length>5?9:12">{{ rate('diskRead','diskWrite') }}</text>
      </g>
      <template v-if="showBattery">
        <text x="852" y="15" fill="#cd6868" font-size="19">BATT</text>
        <text x="854" y="32" font-size="11" opacity=".68" stroke-width="1">{{ hudValue(data,'clock') }}</text>
        <g data-hud-metric="batteryPercent" :color="batteryColor" stroke="none">
          <rect x="916" y="5" width="145" height="26" rx="4" fill="#10151b" fill-opacity=".68" stroke="currentColor" stroke-width="1.6"/>
          <rect x="1063" y="12" width="4" height="12" rx="1" fill="currentColor"/>
          <rect v-if="battery!==null" x="918" y="7" :width="141*battery/100" height="22" rx="2" fill="currentColor" fill-opacity=".32"/>
          <text x="988.5" y="23" text-anchor="middle" fill="white" stroke="#111" stroke-width="1.4"
            :font-size="Math.min(15,240/Math.max(1,batteryLabel.length))">{{ batteryLabel }}</text>
        </g>
      </template>
      <text v-else x="899" y="24" font-size="17" text-anchor="middle">{{ hudValue(data,'clock') }}</text>
    </g>
  </svg>
</template>
