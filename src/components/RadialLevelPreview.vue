<script setup lang="ts">
import { ref, watch } from 'vue';
import RadialLevelArc from './RadialLevelArc.vue';
import { RADIAL_LEVELS, levelArcValue, type RadialLevelAction } from '@/radial/levels';

const props = defineProps<{ action: RadialLevelAction }>();
const value = ref<number>(RADIAL_LEVELS[props.action].sample);
let contact: { id: number; start: number } | undefined;
watch(() => props.action, action => { contact = undefined; value.value = RADIAL_LEVELS[action].sample; });
function adjust(delta: number) { value.value = Math.max(0, Math.min(100, value.value + delta)); }
function point(event: PointerEvent, phase: 'down' | 'move' | 'up' | 'cancel') {
  const svg = event.currentTarget as SVGSVGElement;
  if (phase !== 'down' && contact?.id !== event.pointerId) return;
  if (phase === 'cancel') { if (contact) value.value = contact.start; contact = undefined; return; }
  const ctm = svg.getScreenCTM();
  if (!ctm) { if (phase === 'up') contact = undefined; return; }
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
  const next = levelArcValue(x, y, !!contact);
  if (phase === 'down') {
    if (!event.isPrimary || event.button !== 0 || contact || next === null) return;
    contact = { id: event.pointerId, start: value.value };
    svg.setPointerCapture(event.pointerId);
  }
  if (next !== null) value.value = next;
  if (phase === 'up') contact = undefined;
}
function key(event: KeyboardEvent) {
  if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
  event.preventDefault();event.stopPropagation();
  if (event.key === 'Home' || event.key === 'End') value.value = event.key === 'Home' ? 0 : 100;
  else adjust(event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : -1);
}
</script>

<template>
  <div class="level-preview" data-radial-level-preview>
    <div class="preview-caption">控件预览 <span>不改动系统</span></div>
    <svg viewBox="127 -1 242 182" aria-label="弧形控件预览" @keydown="key" @pointerdown="point($event,'down')" @pointermove="point($event,'move')" @pointerup="point($event,'up')" @pointercancel="point($event,'cancel')" @lostpointercapture="point($event,'cancel')">
      <RadialLevelArc :label="RADIAL_LEVELS[action].label" :value="value" />
    </svg>
    <div class="preview-steps"><button type="button" aria-label="预览减 1%" @click="adjust(-1)">− 1%</button><button type="button" aria-label="预览加 1%" @click="adjust(1)">+ 1%</button></div>
  </div>
</template>

<style scoped>
.level-preview { display: grid; gap: 7px; margin: 14px 0; color: var(--text,#e9f6ff); }
.preview-caption { display: flex; justify-content: space-between; font-size: 12px; }
.preview-caption span { color: var(--text-dim,#aabed4); }
svg { display: block; width: 100%; touch-action: none; user-select: none; }
.preview-steps { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.preview-steps button { min-height: 36px; border: 1px solid var(--border,#476480); border-radius: 7px; background: var(--bg-input,#1b3046); color: inherit; }
.preview-steps button:focus-visible,.preview-steps button.focused { outline: 2px solid var(--accent,#80d4ff); }
</style>
