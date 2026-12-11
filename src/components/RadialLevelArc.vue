<script setup lang="ts">
import { computed } from 'vue';
import { LEVEL_ARC, levelArcPath, levelArcPoint } from '@/radial/levels';

const props = defineProps<{ label: string; value: number; disabled?: boolean }>();
const point = computed(() => levelArcPoint(props.value / 100));
</script>

<template>
  <g class="level-arc" data-radial-level-arc :class="{ 'level-arc--disabled': disabled }">
    <rect x="128" y="0" width="240" height="180" rx="26" class="level-surface" />
    <text x="248" y="28" class="level-label">{{ label }}</text>
    <path :d="levelArcPath()" class="level-track" />
    <path v-if="!disabled && value > 0" :d="levelArcPath(value / 100)" class="level-fill" />
    <text x="248" y="115" class="level-number" data-radial-draft :data-radial-draft-value="value">{{ disabled ? '—' : value + '%' }}</text>
    <text x="189" y="156" class="level-end">0</text><text x="307" y="156" class="level-end">100</text>
    <text x="248" y="167" class="level-hint">{{ disabled ? '当前不可调节' : '沿圆弧滑动 · 左右微调' }}</text>
    <path :d="levelArcPath()" :stroke-width="LEVEL_ARC.hitWidth * 2" class="level-hit" data-radial-level-hit />
    <circle :cx="point[0]" :cy="point[1]" r="8.5" class="level-thumb" data-radial-dial-thumb role="slider"
      :tabindex="disabled ? -1 : 0" :aria-disabled="disabled" :aria-label="label" :aria-valuenow="disabled ? undefined : value" aria-valuemin="0" aria-valuemax="100" />
  </g>
</template>

<style scoped>
.level-arc { color: #75d8ff; font-family: 'Segoe UI','Microsoft YaHei',sans-serif; text-anchor: middle; }
.level-surface { fill: #102236; stroke: #557c9b; stroke-width: 1.5; }
.level-label { fill: #ddecf9; font-size: 14px; font-weight: 600; }
.level-track,.level-fill,.level-hit { fill: none; stroke-linecap: round; }
.level-track,.level-fill { stroke-width: 8; }
.level-track { stroke: #324c64; }
.level-fill { stroke: currentColor; }
.level-hit { stroke: transparent; }
.level-thumb { fill: #ecfbff; stroke: currentColor; stroke-width: 2; }
.level-thumb:focus-visible { stroke: #f4d27b; stroke-width: 4; outline: none; }
.level-arc--disabled .level-thumb { visibility: hidden; }
.level-number { fill: #f1f9ff; font-size: 29px; font-weight: 650; }
.level-end,.level-hint { fill: #aec3d7; font-size: 10px; }
</style>
