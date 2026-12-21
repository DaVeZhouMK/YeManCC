<script setup lang="ts">
import type { OemFrontIcon } from '@/bridge/controllerOemPresentation';
defineProps<{ icon: OemFrontIcon }>();
</script>

<template>
  <svg class="oem-key-icon" :data-icon="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
    fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <g v-if="icon === 'command-center' || icon === 'library'">
      <path :transform="icon === 'library' ? 'translate(24 0) scale(-1 1)' : undefined"
        d="M4.5 5.2 19.5 1.4v21.2L4.5 18.8Z" stroke-width="1.55" stroke-linejoin="miter" />
      <path v-if="icon === 'command-center'" fill="currentColor" stroke="none"
        d="m12 7.2 4.2 2.4v4.8L12 9.3l-4.2 5.1V9.6Zm-4.2 7.4h4.8v2.1l-.6.3Zm5.6-1.8 2.5 1.8-2.5 1.5Z" />
      <path v-else fill="currentColor" stroke="none" d="M7.1 8.5H9v7H7.1zm3.1 0h1.9v7h-1.9zm2.6 1.1 1.9-.5 1.9 5.8-1.9.6z" />
    </g>
    <path v-else-if="icon === 'xbox'" fill="currentColor" stroke="none"
      d="M5 4a10.7 10.7 0 0 1 14 0c-1.8-.7-4.1 0-7 1.5C9.1 4 6.8 3.3 5 4Zm-1 1c1-.6 3.5.9 6.1 3C6 13 3.4 17.8 3.9 19A10.7 10.7 0 0 1 4 5Zm16 0a10.7 10.7 0 0 1 .1 14c.5-1.2-2.1-6-6.2-11C16.5 5.9 19 4.4 20 5ZM12 10c4 3.4 8.3 8.5 6.4 10.3a10.7 10.7 0 0 1-12.8 0C3.7 18.5 8 13.4 12 10Z" />
    <g v-else-if="icon === 'gamepad-mouse'" stroke-width="1.55">
      <path d="M8 6c-4-1-5.2.3-6 4.2L1 16c-.3 2.4 1.5 3.1 3 1.6L6.2 15h4l2.2 2.6c1.5 1.5 3.2.8 2.8-1.6l-1-5.8C13.5 6.3 12 5 8 6ZM4.1 10.5H7m-1.45-1.45v2.9M10.3 11.2h.1m1.3-1.7h.1" />
      <rect x="17" y="6" width="6" height="12" rx="3" />
      <path d="M20 8.6V10" />
    </g>
    <path v-else-if="icon === 'turbo'" fill="currentColor" stroke="none" d="M14 1 3 14h8l-2 9L21 9h-9Z" />
    <g v-else-if="icon === 'keyboard'">
      <rect x="1.5" y="5" width="21" height="14" rx="2.5" />
      <path d="M5 9h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M5 12h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M8 15.3h8" />
    </g>
    <path v-else-if="icon === 'home'" d="m2 11 10-8.5L22 11m-17-2v11.5h5v-6h4v6h5V9" />
    <path v-else-if="icon === 'menu'" d="M4 6h16M4 12h16M4 18h16" />
  </svg>
</template>

<style scoped>
.oem-key-icon { width: 1.45em; height: 1.45em; flex: none; pointer-events: none; }
</style>
