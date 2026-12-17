<script setup lang="ts">
import {computed,ref,watch,onActivated,onDeactivated,onMounted,onBeforeUnmount} from 'vue'
import {readSleepHistory,sleepHistoryPoints} from '@/bridge/sleepHistoryStore'
import {sleepSessions,sleepLossLabel} from '@/bridge/sleepBattery'
import {detectedGameName} from '@/bridge/gamedetect'
import {invoke} from '@/bridge/ipc'
import {captureSharedPowerPublicationPermit,onSharedPowerLifecycle,sharedPowerPublicationKey} from '@/bridge/powerLifecycleState'
import InlineIcon from './InlineIcon.vue'

const active=ref(false),failed=ref(false)
const logos=ref(new Map<string,string>())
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
 return {...s,path:game?.path||'',time:stamp.format(s.start),
   title:game?.desktop?'桌面':detectedGameName({name:game?.name||'',title:game?.title||''})||'未记录游戏',
   duration:s.ms===null?s.reason:s.ms<1000?'不足 1 秒':s.ms<60000?Math.floor(s.ms/1000)+' 秒':
    s.ms<3600000?Math.floor(s.ms/60000)+' 分钟':Math.floor(s.ms/3600000)+' 小时 '+Math.floor(s.ms/60000)%60+' 分'}
}))
const publication=ref<string>()
const stopPower=onSharedPowerLifecycle(power=>{publication.value=sharedPowerPublicationKey(power)},{observePublicationRevision:true})
onBeforeUnmount(stopPower)
watch([()=>active.value?JSON.stringify([...new Set(recent.value.map(s=>s.path).filter(Boolean))]):'',publication],async([key,ready],_,cleanup)=>{
 if(!key||!ready)return
 const power=captureSharedPowerPublicationPermit()
 if(!power)return
 let stale=false
 cleanup(()=>{stale=true})
 const paths:string[]=JSON.parse(key)
 for(const path of logos.value.keys())if(!paths.includes(path))logos.value.delete(path)
 for(const executable of paths){
  if(stale||!power.current())return
  if(logos.value.has(executable))continue
  const logo=await invoke<{image:string}|null>('customSteamLibrary.gameLogo',{executable,...power.wire},{timeoutMs:10000}).catch(()=>null)
  if(!stale&&power.current()&&logo?.image?.startsWith('data:image/'))logos.value.set(executable,logo.image)
 }
})
</script>
<template>
 <section class="recent-sleep">
  <header><strong><InlineIcon name="sleep"/> 最近睡眠</strong><span>睡眠时长</span><span>耗电</span></header>
  <div v-for="s in recent" :key="[s.points[0].run,s.points[0].kind,s.points[0].cycle,s.points[0].outcome?.status].join(':')" class="session">
   <img v-if="logos.get(s.path)" :src="logos.get(s.path)" alt="" @error="logos.delete(s.path)"/>
   <InlineIcon v-else :name="s.game?.desktop?'monitor':s.path?'gamepad':'sleep'"/>
   <div class="title">{{s.title}}<small>{{s.time}}</small></div>
   <span class="result" :class="{warning:s.status!=='正常睡眠'}" :title="s.reason||s.status">
    <template v-if="s.status==='正常睡眠'">{{s.duration}}</template>
    <template v-else>{{s.status}}<small>{{s.duration}}</small></template>
   </span><b :title="s.loss===0?'睡眠起止电量读数相同':undefined">{{sleepLossLabel(s)}}</b>
  </div>
  <button v-if="failed" @click="active=false;enter()">重新读取记录</button>
  <small v-else-if="!recent.length">暂无睡眠记录</small>
 </section>
</template>
<style scoped>
.recent-sleep{min-width:0;padding:6px 10px;margin:0 0 8px;border:1px solid var(--console-line,#283848);border-radius:8px;background:color-mix(in srgb,var(--bg-panel,#101820) 77%,#18344b);font-size:13px;font-variant-numeric:tabular-nums}
header,.session{display:grid;grid-template-columns:48px minmax(0,1fr) 96px 56px;gap:6px;align-items:center;text-align:right}
header{height:29px;color:var(--text-dim);font-size:12px;border-bottom:1px solid var(--console-line)}
strong{grid-column:span 2;text-align:left;color:var(--text);font-size:15px}
.session{min-height:38px}
.result.warning{color:var(--warning,#f3b760)}
.result small{color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
img{width:48px;height:29px;object-fit:contain}
.inline-icon,b{color:var(--accent);justify-self:center}
b{justify-self:end}
.title{text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
small{display:block;color:var(--text-dim);font-size:11px;font-weight:400;line-height:16px}
</style>
