<script setup lang="ts">
import { onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import { isDisplayWave, WAVE_MS } from '@/bridge/monitorFrameTime';
import type { HudData } from '@/bridge/monitorHudModel';

const props=withDefaults(defineProps<{data:HudData;enabled?:boolean}>(),{enabled:true});
const strip=ref<SVGGElement>();
let animation:Animation|undefined;
const stop=()=>{animation?.cancel();animation=undefined;};
onBeforeUnmount(stop);
onDeactivated(stop);
// The enclosing SVG clips to 0..240. Shift only the finished polyline, never
// recreate points on a timer. Repeated observations must not restart playback.
watch(()=>[props.data.fpsObservedAt,props.data.fpsTarget,props.data.fpsSource,
  props.enabled!==false && !props.data.stale && props.data.frameTimes.length>1] as const,
  ([at,target,source,active],[prev,oldTarget,oldSource,wasActive])=>{
    if(active && wasActive && target===oldTarget && source===oldSource && at===prev)return;
    stop();
    const el=strip.value;
    if(!el?.animate || !active || !wasActive || !isDisplayWave(source) ||
       !target || target!==oldTarget || source!==oldSource || !at || !prev || at<=prev || at-prev>1500)return;
    const duration=Math.min(1000,at-prev);
    animation=el.animate([{transform:'translateX('+100*duration/WAVE_MS+'%)'},
      {transform:'translateX(0%)'}],{duration,easing:'linear'});
  },{flush:'post'});
</script>
<template><g ref="strip" style="transform-box:view-box"><slot /></g></template>
