<script setup lang="ts">
import {computed,ref,onActivated,onDeactivated,onMounted,onBeforeUnmount} from 'vue'
import {readSleepHistory,sleepHistoryPoints} from '@/bridge/sleepHistoryStore'
import {sleepSessions,sleepLossLabel,sleepLabels} from '@/bridge/sleepBattery'
import {detectedGameName} from '@/bridge/gamedetect'
import InlineIcon from './InlineIcon.vue'

const active=ref(false),failed=ref(false)
function enter(){
 if(active.value)return
 active.value=true
 void readSleepHistory().then(()=>failed.value=false,()=>failed.value=true)
}
onMounted(enter)
onActivated(enter)
onDeactivated(()=>{active.value=false})
const stamp=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const recent=computed(()=>sleepSessions(sleepHistoryPoints.value).reverse().map(s=>{
 const game=s.game
 return {...s,...sleepLabels(s),time:stamp.format(s.start),
   title:game?.desktop?'桌面':detectedGameName({name:game?.name||'',title:game?.title||''})||'未记录游戏',
   duration:s.ms===null?s.reason:s.ms<1000?'不足 1 秒':s.ms<60000?Math.floor(s.ms/1000)+' 秒':
    s.ms<3600000?Math.floor(s.ms/60000)+' 分 '+Math.floor(s.ms/1000)%60+' 秒':Math.floor(s.ms/3600000)+' 小时 '+Math.floor(s.ms/60000)%60+' 分'}
}))
</script>
<template>
 <section class="recent-sleep">
  <header><strong><InlineIcon name="sleep"/> 最近睡眠</strong><span class="strategy">YMCC 重睡策略</span><span>睡眠时长</span><span>耗电</span></header>
  <div v-for="s in recent" :key="[s.points[0].run,s.points[0].kind,s.points[0].cycle,s.points[0].outcome?.status].join(':')" class="session">
   <span class="mode">{{s.mode}}</span>
   <div class="title">{{s.title}}<small>{{s.time}}</small></div>
   <span class="strategy" :class="{triggered:s.triggered}" :title="s.strategy">{{s.strategy}}</span>
   <span class="result" :class="{warning:s.status!=='正常睡眠'&&s.status!=='时长估算'}" :title="s.reason||s.status">
    <template v-if="s.status==='正常睡眠'">{{s.duration}}</template>
    <template v-else>{{s.status}}<small>{{s.status==='恢复未确认'?'约 ':''}}{{s.duration}}</small></template>
   </span><b :title="s.mixed?'睡眠期间供电发生切换，无法计算整段耗电':s.loss===0?'睡眠起止电量读数相同':undefined">{{sleepLossLabel(s)}}</b>
  </div>
  <button v-if="failed" @click="active=false;enter()">重新读取记录</button>
  <small v-else-if="!recent.length">暂无睡眠记录</small>
 </section>
</template>
<style scoped>
.recent-sleep{min-width:0;padding:6px 10px;margin:0 0 8px;border:1px solid var(--console-line,#283848);border-radius:8px;background:color-mix(in srgb,var(--bg-panel,#101820) 77%,#18344b);font-size:13px;font-variant-numeric:tabular-nums}
header,.session{display:grid;grid-template-columns:55px minmax(0,1fr) 96px 84px 49px;gap:6px;align-items:center;text-align:right}
header{height:29px;color:var(--text-dim);font-size:12px;border-bottom:1px solid var(--console-line)}
strong{grid-column:span 2;text-align:left;color:var(--text);font-size:15px}
.session{min-height:38px}
.result.warning{color:var(--warning,#f3b760)}
.result small{color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mode{text-align:left;color:var(--accent);font-size:12px;font-weight:600;white-space:nowrap}
.strategy{text-align:center;font-size:12px;color:var(--text-dim);line-height:16px;overflow-wrap:anywhere}
.strategy.triggered{color:var(--accent)}
.title small{overflow:hidden;text-overflow:ellipsis}
.inline-icon,b{color:var(--accent);justify-self:center}
b{justify-self:end;white-space:nowrap}
.title{text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
small{display:block;color:var(--text-dim);font-size:11px;font-weight:400;line-height:16px}
</style>
