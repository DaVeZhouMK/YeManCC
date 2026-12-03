<script setup lang="ts">
import { onDeactivated, ref } from 'vue';
import ContinuousPerformancePanel from '@/components/ContinuousPerformancePanel.vue';
import PerformanceSimulationWindow from '@/components/PerformanceSimulationWindow.vue';
import type { KeyFeedbackScope } from '@/bridge/keyFeedback';
const simulationOpen = ref(false);
let simulationOrigin: KeyFeedbackScope | null = null;
function openSimulation(origin: KeyFeedbackScope | null) {
  if (simulationOpen.value) return;
  simulationOrigin = origin;
  simulationOpen.value = true;
}
function closeSimulation() {
  simulationOrigin = null;
  simulationOpen.value = false;
}
onDeactivated(closeSimulation);
</script>
<template>
  <div class="performance-schedule-page">
    <ContinuousPerformancePanel scope="effective" show-simulation @simulation="openSimulation" />
    <PerformanceSimulationWindow v-if="simulationOpen" :feedback-origin="simulationOrigin" @close="closeSimulation" />
  </div>
</template>
<style scoped>
.performance-schedule-page{width:100%;min-width:0;padding:4px 0 20px}
</style>
