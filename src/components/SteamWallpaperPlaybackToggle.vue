<script setup lang="ts">
import Toggle from './Toggle.vue';
import type { KeyFeedbackSwitchCommit } from '@/bridge/keyFeedback';
defineProps<{modelValue:boolean;disabled?:boolean;commit?:KeyFeedbackSwitchCommit}>();
const emit=defineEmits<{(event:'update:modelValue',value:boolean):void}>();
</script>
<template>
  <div class="steam-wallpaper-playback steam-option-row" data-steam-wallpaper-setting="enabled" :data-state="modelValue?'on':'off'" :aria-busy="disabled || undefined">
    <slot name="icon" />
    <div class="steam-wallpaper-playback-copy">
      <div class="steam-wallpaper-playback-label">YeMan 动态壁纸</div>
      <div class="steam-wallpaper-playback-help">{{modelValue?'大屏播放当前游戏壁纸':'使用 Steam 静态背景'}}</div>
    </div>
    <div class="steam-wallpaper-playback-control">
      <span class="steam-wallpaper-playback-state" aria-hidden="true">{{modelValue?'ON':'OFF'}}</span>
      <Toggle :model-value="modelValue" :disabled="disabled" :commit="commit" aria-label="动态壁纸播放" @update:model-value="value=>emit('update:modelValue',value)" />
    </div>
  </div>
</template>
<style scoped>
.steam-wallpaper-playback{display:flex;align-items:center;justify-content:space-between;gap:13px;min-width:0;min-height:84px;padding:8px 0}.steam-wallpaper-playback-copy{flex:1;min-width:0}.steam-wallpaper-playback-label{font-size:17px;line-height:1.4;font-weight:600}.steam-wallpaper-playback-help{font-size:13px;line-height:1.4;margin-top:4px;color:var(--text-dim)}.steam-wallpaper-playback-control{display:flex;align-items:center;gap:8px;flex:none}.steam-wallpaper-playback-state{font-size:12px;font-weight:600;color:var(--text-dim)}[data-state="on"] .steam-wallpaper-playback-state{color:var(--accent)}
</style>
