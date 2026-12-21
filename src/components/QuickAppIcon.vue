<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { quickAppGlyph } from '@/bridge/quickAppGlyphs';
import { isDefaultQuickAppPath } from '@/bridge/quickAppIcons';
import { getQuickAppFileIcon } from '@/bridge/quickAppFileIcons';
import type { QuickAppIconKind, QuickAppIconVariant } from '@/bridge/quickAppIcons';

const props = withDefaults(defineProps<{
  kind: QuickAppIconKind;
  variant?: QuickAppIconVariant;
  appPath?: string;
}>(), { variant: 'a' });

const markup = computed(() => quickAppGlyph(`${props.kind}-${props.variant}`));
const fileIcon = ref<string | null>(null);
watch(() => props.appPath, async (path, _previous, onCleanup) => {
  let stale = false;
  onCleanup(() => { stale = true; });
  fileIcon.value = null;
  if (!path || isDefaultQuickAppPath(path)) return;
  const icon = await getQuickAppFileIcon(path);
  if (!stale) fileIcon.value = icon;
}, { immediate: true });
</script>

<template>
  <img v-if="fileIcon" class="quick-app-icon quick-app-file-icon" :src="fileIcon" alt="" aria-hidden="true" draggable="false" @error="fileIcon = null" />
  <svg v-else class="quick-app-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="markup" />
</template>

<style scoped>
.quick-app-icon { width: 22px; height: 22px; display: block; }
.quick-app-file-icon { object-fit: contain; filter: grayscale(1); }
</style>
