<script setup lang="ts">
import { nextTick, onDeactivated, ref, shallowRef } from 'vue';
import IntegratedPage from '@/components/IntegratedPage.vue';
import MonitorOutputSettings from '@/components/MonitorOutputSettings.vue';
import MonitorEditorWindow from '@/components/MonitorEditorWindow.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import type { KeyFeedbackScope } from '@/bridge/keyFeedback';
const editorOpen=ref(false),page=ref<HTMLElement|null>(null);
const editorOrigin=shallowRef<KeyFeedbackScope|null>(null);
let restoreEntry=false;
onDeactivated(()=>{restoreEntry=false;editorOpen.value=false;editorOrigin.value=null;});
function openEditor(origin:KeyFeedbackScope|null){editorOrigin.value=origin;editorOpen.value=true;}
function closeEditor(){restoreEntry=true;editorOpen.value=false;editorOrigin.value=null;}
async function ready(){if(!restoreEntry)return;restoreEntry=false;await nextTick();focusGamepadElement(page.value?.querySelector<HTMLElement>('[data-monitor-edit]')??null);}
</script>
<template>
 <IntegratedPage title="监控" hide-heading><div ref="page" class="page" :inert="editorOpen||undefined"><MonitorOutputSettings v-if="!editorOpen" overview-only @ready="ready" @edit="openEditor"/></div></IntegratedPage>
 <MonitorEditorWindow v-if="editorOpen" :feedback-origin="editorOrigin" @close="closeEditor"/>
</template>
