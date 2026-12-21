<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{
  lit:boolean; color:string; secondary:string; brightness:number; strength:number; testing:boolean;
}>();
const intensity = computed(() => props.lit ? Math.max(0,Math.min(1,props.brightness/100)) : 0);
const wave = [6,11,16,9,20,28,15,34,43,24,38,56,30,42,26,12,20,7];
</script>
<template>
  <div class="pad-stage" :class="{testing}" aria-hidden="true">
    <div class="pad-shell">
      <img src="/controller-diagrams/legion-go-s.svg" alt="" draggable="false"/>
      <svg viewBox="0 0 1595 702" fill="none">
        <g :opacity="intensity">
          <g v-for="(ring,i) in [[175,188],[1351,347]]" :key="i" :stroke="i ? secondary : color">
            <circle :cx="ring[0]" :cy="ring[1]" r="62" stroke-width="48" opacity=".14"/>
            <circle :cx="ring[0]" :cy="ring[1]" r="62" stroke-width="18"/>
          </g>
        </g>
      </svg>
      <div class="wave">
        <template v-for="side in [-1,1]" :key="side">
          <i v-for="(h,i) in wave" :key="i" :style="{height: (3+h*strength/100)+'%',opacity:strength ? .45+h/100 : .2,animationDelay: -(i%6)*45+'ms'}"/>
        </template>
      </div>
    </div>
  </div>
</template>
<style scoped>
.pad-stage{display:grid;place-items:center;padding:4px 0 7px}
.pad-shell{position:relative;width:min(80%,34vh,340px);aspect-ratio:1595/702}
img,svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
img{opacity:.82}
.wave{position:absolute;inset:15% 25%;display:flex;gap:1.2%;justify-content:center;align-items:center}
.wave i{width:1.4%;border-radius:4px;background:var(--accent)}
@media(prefers-reduced-motion:no-preference){
  .testing .wave i{animation:pulse-bar .34s ease-in-out 3 alternate}
  @keyframes pulse-bar{from{transform:scaleY(.4)}to{transform:scaleY(1.6)}}
}
</style>
