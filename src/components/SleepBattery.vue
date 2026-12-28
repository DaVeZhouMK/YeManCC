<script setup lang="ts">
import {computed} from 'vue'
import {retryReasons,gameLeaseReceipt,buttonBoundaries,drainLabel,displayReceipt,sleepLabels} from '@/bridge/sleepBattery'
import type {sleepStatus} from '@/bridge/sleepStatus'

// Expand the selected row, not the last item in a second history read.
const props=defineProps<{entry:ReturnType<typeof sleepStatus>}>()
const latest=computed(()=>({...props.entry.row,...sleepLabels(props.entry.row)}))
const timeline=computed(()=>props.entry.timeline)
const gameLease=computed(()=>latest.value?gameLeaseReceipt(latest.value):null)
const radio=computed(()=>props.entry.bluetooth)
const buttons=computed(()=>latest.value?buttonBoundaries(latest.value):null)
const drain=computed(()=>props.entry.drain)
const retrySummary=computed(()=>latest.value?retryReasons(latest.value):'')
const display=computed(()=>latest.value?displayReceipt(latest.value):null)
const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const datedClock=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
function endClock(start:number,end:number){
 return (new Date(start).toDateString()===new Date(end).toDateString()?clock:datedClock).format(end)
}
function seconds(us:number|null){
 return us===null?'—':us>0&&us<10000?'<0.01 s':(us/1e6).toFixed(2)+' s'
}
</script>
<template>
 <section class="recent-sleep">
  <article v-if="latest && timeline" class="timeline">
   <div class="summary"><strong>睡眠详情</strong><span>{{latest.mode}}</span><span>{{latest.status==='正常睡眠'&&timeline.hardwareUs===0?'硬件驻留未确认':latest.status}}</span></div>
   <div class="rail" :class="{classic:!timeline.standby}">
    <div><small>{{buttons?.entry?'Windows 按键入口':timeline.standby?'待机起点':'记录起点'}}</small>{{clock.format(latest.start)}}</div>
    <div v-if="timeline.standby"><small>首次 DRIPS</small>{{timeline.firstUs===null?'—':'+'+seconds(timeline.firstUs)}}</div>
    <div><small>{{timeline.hibernateHandoff?'转交休眠':buttons?.exit?'按键退出待机':timeline.standby?'退出待机':'恢复通知'}}</small>{{timeline.end===null?'—':endClock(latest.start,timeline.end)}}</div>
   </div>
   <div v-if="timeline.standby" class="metrics">
    <div><small>待机总时长（含准备）</small>{{seconds(timeline.spanMs===null?null:timeline.spanMs*1000)}}</div>
    <div><small>首段准备</small>{{seconds(timeline.offUs)}}</div>
    <div><small>准备后至 DRIPS</small>{{seconds(timeline.postScreenUs)}}</div>
    <div><small>硬件低功耗累计</small>{{seconds(timeline.hardwareUs)}}</div>
   </div>
   <div v-if="timeline.standby" class="summary">
    <template v-if="latest.ms!==null"><span>睡眠阶段（不含准备）</span>{{seconds(latest.ms*1000)}}</template>
    <span>软件低功耗累计</span>{{seconds(timeline.softwareUs)}}
    <span v-if="entry.zeroHardware">{{timeline.softwareUs!==null && timeline.softwareUs>0?'有软件驻留记录，硬件计数为零':'系统已记录睡眠阶段，硬件低功耗累计为零'}}</span>
   </div>
   <div v-if="timeline.standby && (timeline.audioUs!==null || timeline.exitUs!==null)" class="summary">
    <span>首段音频计时</span>{{seconds(timeline.audioUs)}}
    <span>系统退出延迟</span>{{seconds(timeline.exitUs)}}
   </div>
   <template v-if="timeline.standby && latest.ac===false && !latest.mixed && drain">
    <div class="summary"><span>本轮耗电（含准备）</span>{{entry.lossText}}</div>
    <div class="summary">
     <span>关屏准备</span>{{drainLabel(drain,'preparation')}}
     <span>睡眠阶段</span>{{drainLabel(drain,'sleep')}}
    </div>
   </template>
   <div v-else-if="entry.energyBasis==='sleep'" class="summary"><span>仅睡眠阶段（整轮读数不足）</span>{{entry.lossText}}</div>
   <div v-else-if="entry.energyBasis==='estimate'" class="summary"><span>电量变化（估算）</span>{{entry.lossText}}</div>
   <template v-if="entry.classicPack">
     <div class="summary"><span>挂起前 {{seconds(entry.classicPack.ageUs)}} 的剩余电量</span>{{entry.classicPack.before}} / {{entry.classicPack.full}} mWh</div>
   </template>
   <div v-if="entry.capacity?.wh!=null" class="summary"><span>{{drain?'本轮电量':'睡眠阶段电量'}}</span>{{entry.capacity.wh>0&&entry.capacity.wh<0.01?'<0.01':entry.capacity.wh.toFixed(2)}} Wh</div>
   <div v-if="timeline.standby" class="summary">
    <span>待机退出分类（YMCC）</span>{{timeline.exitCategory??'—'}}
   </div>
   <div v-if="timeline.standby" class="summary">
    <span>YMCC 收到首段待机事件</span>{{timeline.entryDeliveryUs===null?'—':'+'+seconds(timeline.entryDeliveryUs)}}
   </div>
   <div v-if="timeline.percentDelivery" class="summary">
    <span>首段最后一次电量通知</span>+{{seconds(timeline.percentDelivery.us)}} · {{timeline.percentDelivery.level}}%
   </div>
   <small v-if="timeline.percentDelivery">这是收到通知时报告的剩余电量。</small>
   <small v-if="timeline.entryDeliveryUs!==null && timeline.firstUs!==null && timeline.entryDeliveryUs>timeline.firstUs">YMCC 收到通知时，系统已进入过低功耗。通知延迟不计入入睡耗时。</small>
   <div v-if="timeline.fanWriteCloseUs!==null" class="summary">
    <span>首段撤销风扇写入权限</span>+{{seconds(timeline.fanWriteCloseUs)}}
   </div>
   <div v-if="timeline.fanHostPartialObservedUs!==null" class="summary">
    <span>首段收到风扇服务部分失败回执</span>+{{seconds(timeline.fanHostPartialObservedUs)}}
   </div>
   <small v-if="timeline.fanHostLastPartial">{{timeline.fanHostLastPartial==='mid'?'风扇服务最近一次写入：Mid 通道失败。':'风扇服务最近一次写入：仅部分通道完成。'}}软件归还不代表所有风扇已恢复。</small>
   <div v-if="timeline.fanCleanupAfterWakeUs!==null" class="summary">
    <span>唤醒通知后收到风扇清理回执</span>+{{(timeline.fanCleanupAfterWakeUs/1000).toFixed(2)}} ms
   </div>
   <div v-if="timeline.standby" class="summary">
    <span>首段风扇写资源归还（非停转）</span>{{timeline.fanWriteReturnUs===null?'—':'+'+seconds(timeline.fanWriteReturnUs)}}
   </div>
   <div v-if="retrySummary" class="summary">
    <span>已调用睡眠重试</span>{{retrySummary}}
   </div>
   <div v-if="display" class="summary">
    <span>{{display.retry?'补救关屏':'追加关屏'}}</span>
    <span v-if="display.delayUs===null">{{display.skipLabel?'已跳过：'+display.skipLabel:display.notStandalone?'已跳过：非独立入口':'已跳过'}}</span>
    <template v-else><span>已请求</span>+{{seconds(display.delayUs)}}</template>
   </div>
   <div v-if="gameLease" class="summary">
    <span>游戏暂停与恢复</span>{{gameLease==='threads-running'?'已持有暂停标记 → 线程恢复已确认':gameLease==='resume-returned'?'已持有暂停标记 → 恢复调用已返回':'已持有暂停标记 → 恢复未确认'}}
   </div>
   <div v-if="radio" class="summary">
    <span>蓝牙状态回读</span>{{radio==='restored'?'已关闭 → 已恢复':'已关闭 → 恢复未确认'}}
   </div>
   <div v-if="timeline.readyAt!==null" class="summary"><span>YMCC 恢复就绪</span>{{endClock(latest.start,timeline.readyAt)}}</div>
   <small v-if="timeline.hardwareUs===0">硬件计数为零，不能据此判定入睡失败。</small>
   <small v-if="latest.reason">{{latest.reason}}</small>
  </article>
 </section>
</template>
<style scoped>
.timeline{padding:5px 0 9px;border-bottom:1px solid var(--console-line)}
.summary{display:flex;gap:4px 9px;flex-wrap:wrap;align-items:baseline}
.summary span{color:var(--text-dim);font-size:12px}
.summary strong{margin-right:auto}
.rail{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:12px 0 7px;text-align:center}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));text-align:center;margin:0 0 6px;overflow-wrap:anywhere}
@container (max-width: 430px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:4px}}
.rail.classic{grid-template-columns:repeat(2,minmax(0,1fr))}
.rail>div{position:relative;padding-top:6px;border-top:1px solid var(--console-line)}
.rail>div:before{content:'';position:absolute;top:-4px;left:calc(50% - 3px);width:7px;height:7px;border-radius:50%;background:var(--accent)}
.rail:not(.classic)>div:nth-child(2){color:var(--accent)}
.recent-sleep{container-type:inline-size;min-width:0;padding-top:8px;font-size:13px;font-variant-numeric:tabular-nums}
.summary{padding:4px 0;justify-content:space-between;overflow-wrap:anywhere}
.metrics>div{min-width:0}
small{display:block;color:var(--text-dim);font-size:11px;font-weight:400;line-height:16px}
</style>
