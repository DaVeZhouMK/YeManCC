<script setup lang="ts">
// Null = no valid target or the indicator is disabled. Only positive targets
// have a hub and speed marks. All fills inherit the sidebar's current color.
defineProps<{ level: 0 | 1 | 2 | 3 | 4 | null }>();
const arcs = [
  '',
  'M16.87 2.64 A10.9 10.9 0 0 1 22.63 7.81 A.88 .88 0 0 1 21 8.46 Q19.97 5.13 16.87 2.64Z',
  'M15.95 2.22 A10.9 10.9 0 0 1 22.99 8.85 A.88 .88 0 0 1 21.3 9.33 Q20.35 4.88 15.95 2.22Z',
  'M15.17 1.94 A10.9 10.9 0 0 1 23.2 9.72 A.88 .88 0 0 1 21.48 10.07 Q20.74 4.62 15.17 1.94Z',
  'M14.46 1.74 A10.9 10.9 0 0 1 23.33 10.51 A.88 .88 0 0 1 21.59 10.74 Q21.17 4.32 14.46 1.74Z',
];
</script>

<template>
  <svg class="app-icon fan-level-icon" :data-fan-level="level" viewBox="0 0 24 24"
       fill="currentColor" aria-hidden="true">
    <path v-for="n in 4" :key="n" :transform="'rotate(' + (n - 1) * 90 + ' 12 12)'"
          d="M10.65 9.85C10.28 7.67 11.08 5.36 13.02 4.55C14.55 3.91 16.86 4.93 17.85 6.58C18.41 7.52 17.98 8.39 16.96 8.52C15.6 8.69 14.56 9.29 13.68 10.11A2.55 2.55 0 0 0 10.65 9.85Z" />
    <g v-if="level">
      <circle cx="12" cy="12" r="1.56" />
      <path v-for="n in level" :key="n" :d="arcs[level]"
            :transform="'rotate(' + (n - 1) * 360 / level + ' 12 12)'" />
    </g>
  </svg>
</template>

<style scoped>
.fan-level-icon { display: block; width: 1em; height: 1em; }
</style>
