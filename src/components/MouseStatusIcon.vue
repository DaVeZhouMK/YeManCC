<script setup lang="ts">
import {computed} from 'vue';
import touchTap from '@/assets/input-status/touch-steam-159.svg';
defineProps<{plain?:boolean}>();
const touchMask = 'url(' + JSON.stringify(touchTap) + ')';
import {mouseModeState} from '@/bridge/mouseModeState';
const state=computed(()=>{
  const s=mouseModeState.value;
  if(s?.provider==='steam')return 'sd';
  if(!s||s.pending)return 'pending';
  if(!s.ok||!s.stateKnown)return 'unknown';
  return s.mode==='off'?'off':s.mode==='auto'?'auto':'on';
});
const description=computed(()=>({on:'鼠标开启',auto:'鼠标自动',sd:'鼠标由 Steam 管理',pending:'鼠标状态待确认',unknown:'鼠标状态待确认',off:'鼠标关闭'})[state.value]);
</script>
<template>
  <span class="mouse-status-icon" :data-mouse-icon-state="plain ? undefined : state" :title="plain ? undefined : description"
        :role="plain ? undefined : 'img'" :aria-label="plain ? undefined : description" :aria-hidden="plain || undefined">
    <svg viewBox="0 0 36 34" fill="currentColor" aria-hidden="true">
     <g class="mouse-half">
      <rect x="1" y="1" width="14.5" height="20" rx="7.25" fill="none" stroke="currentColor" stroke-width="1.55"/>
      <path d="M8.25 4v2.8" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>
      <path v-if="!plain && state==='off'" d="M4.5 16.5 12 9" stroke="currentColor" stroke-width="1.6"/>
      <path v-if="!plain && state==='on'" d="M4 13l3 3 5-6" fill="none" stroke="currentColor" stroke-width="1.55"/>
      <text v-if="!plain && ['sd','unknown','pending'].includes(state)" x="8.3" y="16" text-anchor="middle" fill="currentColor" style="font:bold 8px Arial">{{state==='sd'?'SD':state==='pending'?'…':'?'}}</text>
     </g>
     <path d="M4 31 30 3" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/>
    </svg>
    <span class="touch-tap" :style="{maskImage:touchMask, WebkitMaskImage:touchMask}" />
  </span>
</template>
<style scoped>
.mouse-status-icon{display:block;position:relative;width:1.36em;height:1.23em;flex:none;color:inherit}
.mouse-status-icon svg{display:block;width:100%;height:100%}
.touch-tap{position:absolute;right:0;bottom:0;width:.75em;height:.75em;background:currentColor;mask:center/contain no-repeat}
</style>
