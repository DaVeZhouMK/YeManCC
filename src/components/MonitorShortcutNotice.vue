<script setup lang="ts">
import { computed } from 'vue';
import '../styles/monitorShortcutNotice.css';
import type { ShortcutActionFeedback } from '../bridge/shortcutActionFeedback';
import { confirmedNoticeRange } from '../bridge/monitorShortcutNotice';
const props=defineProps<{feedback:ShortcutActionFeedback;opacity:number}>();
const state=computed(()=>props.feedback.actionId==='app.updateReady'?'下载完成':({applied:'已应用',saved:'已保存',pending:'等待确认',failed:'操作失败'})[props.feedback.state]);
const range=computed(()=>confirmedNoticeRange(props.feedback));
const percent=computed(()=>range.value?(range.value.value-range.value.min)/(range.value.max-range.value.min)*100:0);
const label=computed(()=>props.feedback.actionId==='display.frameRateControl'&&props.feedback.value?.number===0?'不限':props.feedback.value?.text??'');
// Only confirmed results may present their value as effective. Pending/saved/
// failed outcomes retain an explicit readable status rather than a success value.
const result=computed(()=>props.feedback.state==='applied'?(label.value||state.value):state.value);
const compactTemplate=computed(()=>props.feedback.actionId==='monitor.template'&&props.feedback.state==='applied');
const detail=computed(()=>range.value||compactTemplate.value?'':props.feedback.message);
const accessibleText=computed(()=>`${props.feedback.title}，${result.value}${detail.value?'，'+detail.value:''}`);
</script>
<template>
 <div v-if="feedback.actionId!=='mouse.toggle'" class="shortcut-notice" :class="{'shortcut-notice--compact':compactTemplate,'shortcut-notice--adjust':!!range,'shortcut-notice--attention':feedback.state!=='applied'}" :style="{'--notice-opacity':opacity}" role="status" aria-live="polite" :aria-label="accessibleText" :data-feedback-state="feedback.state">
  <div class="shortcut-notice-head">
   <svg class="shortcut-notice-icon" viewBox="0 0 24 24" aria-hidden="true"><path v-if="feedback.state==='applied'" d="m5 12 4 4L19 6"/><path v-else-if="feedback.state==='failed'" d="m12 3 10 18H2L12 3zM12 9v5m0 3v.5"/><path v-else-if="feedback.state==='saved'" d="M5 3h12l3 3v15H4V3zM8 3v6h8V3M8 21v-7h8v7"/><path v-else d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0"/></svg>
   <strong class="shortcut-notice-title">{{ feedback.title }}</strong>
   <b class="shortcut-notice-result">{{ result }}</b>
  </div>
  <div v-if="range" class="shortcut-notice-track" role="progressbar" :aria-label="feedback.title" :aria-valuemin="range.min" :aria-valuemax="range.max" :aria-valuenow="range.value" :aria-valuetext="label"><i :style="{width:percent+'%'}"/></div>
  <p v-else-if="detail" class="shortcut-notice-message">{{ detail }}</p>
 </div>
</template>
