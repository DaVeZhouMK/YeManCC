<script setup lang="ts">
// The line and the instrument behind it use the same receipt. Never infer
// sleep failure from an unavailable milestone (for example, first DRIPS).
defineProps<{
  nodes: readonly {title:string; value:string; tone?:string}[]
  signal: 'normal' | 'recovered' | 'fault' | 'unknown'
}>()
</script>

<template>
 <div class="sleep-phases" :data-signal="signal">
  <div v-for="(node,index) in nodes" :key="index" class="phase" :class="[node.tone,{absent:node.value==='—'}]">
   <svg class="signal-art" viewBox="0 0 120 72" preserveAspectRatio="none" aria-hidden="true">
    <!-- Paired shutters: on a fault the contacts physically part. -->
    <g class="shutters">
     <path class="scale" d="M5 6h5M5 12h3M5 18h5M5 24h3M110 6h5M112 12h3M110 18h5M112 24h3"/>
     <g v-for="side in [0,1]" :key="side" :transform="side?'translate(120 0) scale(-1 1)':undefined">
      <g class="wing">
       <path d="M13 3l40 7v6L13 9Zm0 9 40 7v6l-40-7Z"/>
       <path opacity=".125" d="M13 21l40 7v6l-40-7Zm0 9 40 7v6l-40-7Zm0 9 40 7v6l-40-7Zm0 9 40 7v6l-40-7Zm0 9 40 7v6l-40-7Z"/>
      </g>
     </g>
    </g>
    <g class="tide">
     <path d="M0 16C27 16 32 7 60 13S94 16 120 16V72H0Z" opacity=".065"/>
     <path d="M0 16Q30 29 60 16T120 16" fill="none" stroke="currentColor" opacity=".35"/>
     <path d="M0 16C22 16 22 7 42 10L56 15H64L78 10C98 7 98 16 120 16" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </g>
    <g class="circuit">
     <path d="M0 15H20L28 7H44L52 15H68L76 7H92L100 15H120" stroke="currentColor" stroke-width="2" fill="none"/>
     <path d="M0 20H21L28 13H39M81 13H92L99 20H120M4 63H17L26 54H29M91 54H94L103 63H116" stroke="currentColor" fill="none" opacity=".4"/>
     <path d="M29 16h4v4h-4Zm6 0h4v4h-4Zm46 0h4v4h-4Zm6 0h4v4h-4Z"/>
    </g>
   </svg>
   <i aria-hidden="true"/><small>{{node.title}}</small><b>{{node.value}}</b>
  </div>
 </div>
</template>

<style scoped>
.sleep-phases{
 --link:#55e6d4;--bed:#0b1720;--rim:color-mix(in srgb,var(--link) 29%,#1a2530);
 display:flex;position:relative;isolation:isolate;overflow:hidden;min-width:0;
 background:linear-gradient(180deg,color-mix(in srgb,var(--link) 10%,var(--bed)),var(--bed) 78%);
 border:1px solid var(--rim);border-radius:calc(var(--sl-radius)*.64);
 box-shadow:inset 0 1px #dffaff14,inset 0 -1px #0005;
}
.sleep-phases[data-signal=fault]{--link:#ff544e;--bed:#1a0c12}
.sleep-phases[data-signal=unknown]{--link:#93a7b7;--bed:#121923}
.phase{
 --pin:var(--link);
 flex:1;min-width:0;position:relative;
 display:grid;justify-items:center;gap:2px;
 padding:11px 0 6px;grid-template-rows:14px 17px 20px;
 background:radial-gradient(ellipse 55% 38% at 50% 15%,color-mix(in srgb,var(--pin) 17%,transparent),transparent);
}
.phase .signal-art{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;fill:currentColor;color:var(--pin)}
.shutters,.circuit{display:none}
.phase :is(i,small,b){position:relative}
.phase small,.phase b{white-space:nowrap;line-height:1.15;align-self:center;font-variant-numeric:tabular-nums}
.phase small{font-size:12px;color:color-mix(in srgb,var(--pin) 26%,#e5edf4)}
.phase b{font-size:15px;font-weight:600;color:#f5faff}
.sleep-phases:has(>.phase:nth-child(4)) b{font-size:14px}
.phase i{
 width:8px;height:8px;background:var(--pin);border-radius:50%;
 box-shadow:0 0 0 2px var(--bed),0 0 0 3px var(--pin);
}
[data-signal=recovered] .phase.warning{--pin:#ffc26b}
[data-signal=unknown] .phase i,.phase.absent i{background:var(--bed)}
.phase.absent b{color:#afc0cf}
[data-signal=unknown] .signal-art{opacity:.45}
[data-signal=fault] .phase i{
 width:12px;height:12px;top:-2px;border-radius:50%;background:var(--bed);box-shadow:0 0 0 4px var(--bed)
}
[data-signal=fault] .phase i::before,[data-signal=fault] .phase i::after{
 content:"";position:absolute;top:5px;left:0;width:100%;height:2px;background:var(--link);transform:rotate(45deg)
}
[data-signal=fault] .phase i::after{transform:rotate(-45deg)}
[data-signal=fault] .phase small{color:#ffb3a9}
:root[data-theme=red-black] .sleep-phases{
 --bed:#090e13;border-radius:2px;
 background:linear-gradient(180deg,#040709 0%,#0b1016 40%,#090d13);
}
:root[data-theme=red-black] .sleep-phases:is([data-signal=normal],[data-signal=recovered]){--link:#55f6be}
:root[data-theme=red-black] .sleep-phases[data-signal=fault]{--link:#ff3b29}
:root[data-theme=red-black] .phase+.phase{box-shadow:inset 1px 0 #d2773540}
:root[data-theme=red-black] .shutters{display:inline}
:root[data-theme=red-black] .tide,:root[data-theme=cyberpunk] .tide{display:none}
.scale{stroke:#ff9f42;stroke-width:1.4}
.wing{transform-origin:13px 0}
[data-signal=fault] .wing{transform:scaleX(.81)}
:root[data-theme=red-black] .sleep-phases:not([data-signal=fault]) i{
 width:5px;height:10px;background:var(--pin);border-radius:0;box-shadow:none;top:-1px
}
:root[data-theme=red-black] .sleep-phases:not([data-signal=fault]) .absent i,
:root[data-theme=red-black] .sleep-phases[data-signal=unknown] i{background:transparent;border:1px solid var(--pin)}
:root[data-theme=red-black] .phase :is(small,b){text-shadow:0 1px 2px #000,0 0 4px #000}
:root[data-theme=cyberpunk] .sleep-phases{
 border-radius:0;background:var(--dots),linear-gradient(120deg,#0b161d,#0a0f14);
}
:root[data-theme=cyberpunk] .circuit{display:inline}
:root[data-theme=cyberpunk] .sleep-phases:not([data-signal=fault]) .phase i{border-radius:0;transform:rotate(45deg)}
@media(prefers-reduced-motion:no-preference){
 .wing{transition:transform .2s ease-out}
 .signal-art{transition:color .18s ease-out}
}
</style>
