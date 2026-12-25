<script setup lang="ts">
import { batteryPlug } from '@/bridge/monitorHudInstruments';
// Original SteamOS glyph, centered on (0,0). The carrier places its center.
defineProps<{ placement?:string }>();
</script>

<template>
  <g data-battery-plug="" :transform="placement ? placement+' rotate(45)' : 'rotate(45)'" :fill="batteryPlug.color" stroke="none">
    <path :d="batteryPlug.body"/>
    <path :d="batteryPlug.pins" :stroke="batteryPlug.color" stroke-width="3.6" stroke-linecap="round"/>
  </g>
</template>
