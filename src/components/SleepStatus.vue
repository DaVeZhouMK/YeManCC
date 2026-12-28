<script setup lang="ts">
import {computed,ref,watch,nextTick,onBeforeUnmount,onMounted,onActivated,onDeactivated} from 'vue'
import {feedbackOnChange} from '@/bridge/keyFeedback'
import {prefs} from '@/locale/render'
import {health} from '@/bridge/batteryHealth'
import {detectedGameName} from '@/bridge/gamedetect'
import {sleepPageSize,sleepSessions} from '@/bridge/sleepBattery'
import {ensureSleepHistory,sleepHistoryPoints} from '@/bridge/sleepHistoryStore'
import {sleepStatus} from '@/bridge/sleepStatus'
import {useSleepCovers} from '@/bridge/sleepCovers'
import {isUiVisible,onUiVisibilityChange} from '@/bridge/uiLifecycle'
import SleepBattery from './SleepBattery.vue'
import SleepPhaseRail from './SleepPhaseRail.vue'

const props=defineProps<{active:boolean}>()
const t=(zh:string,en:string,ja:string)=>prefs.lang==='en'?en:prefs.lang==='ja'?ja:zh
const pad=(n:number)=>String(n).padStart(2,'0')
const time=(ms:number|null)=>{
 if(ms===null)return '—'
 const d=new Date(ms)
 return [d.getHours(),d.getMinutes(),d.getSeconds()].map(pad).join(':')
}
const date=(ms:number)=>{const d=new Date(ms);return pad(d.getMonth()+1)+'/'+pad(d.getDate())}
const duration=(ms:number|null)=>{
 if(ms===null)return '—'
 if(ms>0&&ms<1000)return '<1 s'
 const s=Math.floor(ms/1000)
 return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(pad).join(':')
}
const seconds=(us:number|null)=>us===null?'—':us>0&&us<10000?'<0.01 s':(us/1e6).toFixed(2)+' s'
const compact=(ms:number|null)=>{
 if(ms===null||ms<1000)return duration(ms)
 const s=Math.floor(ms/1000),h=Math.floor(s/3600),m=Math.floor(s/60)%60
 return h?h+t('时','h ','時')+pad(m)+t('分','m','分'):m?m+t('分','m ','分')+pad(s%60)+t('秒','s','秒'):s+t('秒','s','秒')
}
type Entry=ReturnType<typeof sleepStatus>
const mounted=ref(false),visible=ref(isUiVisible()),failed=ref(false),loading=ref(false)
const expanded=ref(false),selected=ref('')
const shown=computed(()=>props.active&&mounted.value&&visible.value)
const records=computed(()=>sleepSessions(sleepHistoryPoints.value).reverse().map(s=>sleepStatus(s,health.value?.fullMwh)))
const chosen=computed(()=>Math.max(0,records.value.findIndex(r=>r.id===selected.value)))
const item=computed(()=>records.value[chosen.value])
const limit=sleepPageSize
const pages=computed(()=>Math.ceil(records.value.length/limit))
const page=computed(()=>Math.floor(chosen.value/limit))
const entries=computed(()=>records.value.slice(page.value*limit,(page.value+1)*limit))
const covers=useSleepCovers(computed(()=>shown.value&&!expanded.value?entries.value.map(r=>r.path).filter(Boolean):[]))
const list=ref<HTMLElement>()
async function load(){
 if(loading.value)return
 loading.value=true
 try{await ensureSleepHistory();failed.value=false}catch{failed.value=true}finally{loading.value=false}
}
watch(shown,value=>{if(value)void load()})
watch(sleepHistoryPoints,()=>{failed.value=false})
watch(()=>item.value?.id,()=>{expanded.value=false})
watch(()=>props.active,v=>{if(!v)expanded.value=false})
const stopVisible=onUiVisibilityChange(state=>{visible.value=state.visible})
function back(e:Event){
 if(!e.defaultPrevented&&shown.value&&expanded.value&&!document.querySelector('[data-gp-modal]:not([hidden])')){
  e.preventDefault();expanded.value=false
 }
}
onMounted(()=>{visible.value=isUiVisible();mounted.value=true;window.addEventListener('ipc:gamepad-back',back,true)})
onActivated(()=>{visible.value=isUiVisible();mounted.value=true})
onDeactivated(()=>{mounted.value=false;expanded.value=false})
onBeforeUnmount(()=>{stopVisible();window.removeEventListener('ipc:gamepad-back',back,true)})
function select(index:number,e:MouseEvent){
 const r=records.value[index]
 if(!r||index===chosen.value)return
 feedbackOnChange(e,'InnerTabs',index,()=>chosen.value,()=>{selected.value=index?r.id:''})
}
function details(e:MouseEvent){
 feedbackOnChange(e,'InnerTabs',!expanded.value,()=>expanded.value,()=>{expanded.value=!expanded.value})
}
function turn(delta:number,e:MouseEvent){
 const next=page.value+delta
 if(next<0||next>=pages.value)return
 const hadFocus=document.activeElement===e.currentTarget
 select(next*limit,e)
 if(hadFocus&&(next===0||next===pages.value-1))nextTick(()=>list.value?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true}))
}
function gameName(r:Entry){
 const g=r.row.game
 if(g?.desktop)return t('桌面','Desktop','桌面')
 const title=typeof g?.title==='string'?g.title:''
 const name=typeof g?.name==='string'&&g.name?g.name:r.path.split(/[\\/]/).pop()||''
 return detectedGameName({name,title})||t('未记录游戏','No game info','遊戯記録無')
}
const mode=(r:Entry)=>r.guard.mode.split(' ')[0]
const drain=(r:Entry)=>r.row.mixed?t('混合','Mixed','混合'):r.row.ac?t('插电','On AC','給電'):r.lossText
const amount=computed(()=>{
 const r=item.value
 if(r.energyBasis==='session')return t('本轮耗电','Total use','合計消費')
 if(r.energyBasis==='sleep')return t('仅睡眠耗电','Sleep only','睡眠中のみ')
 if(r.energyBasis==='estimate')return t('电量变化','Level change','残量変化')
 return t('电量消耗','Battery use','電池消費')
})
const levels=computed(()=>{
 const {row,capacity}=item.value
 if(row.mixed)return t('供电切换','Power changed','給電切替')
 if(row.ac)return t('外接电源','AC power','外部電源')
 if(!capacity)return row.loss==null?t('读数不足','No reading','記録不足'):t('睡眠期间','During sleep','睡眠中')
 return capacity.from.toFixed(1)+'% → '+capacity.to.toFixed(1)+'%'
})
const recordDate=computed(()=>{
 const {start,end}=item.value.row
 return date(start)+(end>start&&date(start)!==date(end)?' – '+date(end):'')
})
function summary(r:Entry){
 const {row,guard:g,timeline}=r
 if(r.zeroHardware&&!g.abnormal&&!g.missing&&!timeline.hibernateHandoff)return t('硬件驻留为零','Zero HW idle','低電力滞在ゼロ')
 if(g.outcome==='recovered')return badge(r)
 if(timeline.exitCategory==='连接充电器')return t('插电唤醒','AC wake','給電復帰')
 if(g.cause==='unexpected-wake'||row.reason==='意外唤醒')return t('意外唤醒','Unexpected wake','意図外復帰')
 if(g.cause==='sleep-timeout'||row.reason==='入睡超时')return t('入睡超时','Sleep timeout','入眠時間超過')
 if(row.reason==='系统拒绝入睡')return t('系统拒绝入睡','Sleep denied','入眠拒否')
 if(g.cause==='entry-failure'&&g.outcome==='unverified')return t('重试未确认','Retry unverified','再試行未確認')
 if(g.cause==='entry-failure'||g.failed)return t('入睡失败','Sleep failed','入眠失敗')
 if(g.abnormal)return t('入睡中断','Interrupted','入眠中断')
 if(g.missing)return row.ms===null?t('记录不完整','Incomplete','記録不足'):t('恢复未确认','Unverified','復帰未確認')
 if(timeline.hibernateHandoff)return t('转交休眠','Handoff','休止移行')
 if(timeline.exitCategory==='供电变化相关亮屏')return t('供电变化','Power change','給電変化')
 if(row.status==='时长估算')return t('时长估算','Estimated','時間推定')
 return timeline.standby?t('现代待机','Modern standby','新式待機'):t('睡眠','Sleep','睡眠')
}
const flagged=(r:Entry)=>r.zeroHardware||r.guard.triggered||r.guard.abnormal||r.guard.missing
const result=computed(()=>item.value.guard.triggered?t('已触发','Triggered','発動済'):item.value.guard.outcome==='unknown'?t('未记录','No record','未記録'):t('未触发','Not used','未発動'))
function badge(r:Entry){
 const g=r.guard
 if(g.outcome==='failed')return t('重试失败','Failed','再試失敗')
 if(g.outcome==='recovered')return g.cause==='unexpected-wake'?t('已重睡','Resumed','再入眠'):t('重试成功','Asleep','再試成功')
 if(g.outcome==='unverified'||g.missing)return t('未确认','Unknown','未確認')
 if(g.failed)return t('入睡失败','Failed','入眠失敗')
 return g.outcome==='unknown'?t('未记录','Unknown','未記録'):t('未触发','Off','未発動')
}
const fallbackNote=computed(()=>{
 switch(item.value.guard.terminal){
 case 'accepted-pending-confirmation':return t('系统接受了休眠请求，尚未确认进入 S4','Hibernate accepted; S4 unconfirmed','休止要求を受理、S4 未確認')
 case 'rejected':return t('系统拒绝了保底休眠请求','Hibernate request denied','休止要求が拒否されました')
 case 'canceled':return t('保底休眠已取消','Fallback canceled','休止をキャンセル')
 case 'privilege-denied':return t('权限不足，未请求休眠','No hibernate permission','権限不足のため休止要求なし')
 case 'full-s4-not-verified':return t('未确认完整休眠支持，未请求休眠','Full S4 support unverified','完全な休止対応を確認できません')
 case 'journal-unconfirmed':return t('记录写入未确认，未请求休眠','Journal unverified; no request','記録未確認のため休止要求なし')
 case 'unknown-after-charge':return t('保底休眠结果未知，不再重试','Hibernate outcome unknown; no retry','休止結果不明、再試行なし')
 default:return ''
 }
})
const cause=computed(()=>{
 const r=item.value,g=r.guard
 if(g.outcome==='recovered')return g.cause==='unexpected-wake'?t('自动重睡成功','Back asleep','再入眠成功'):badge(r)
 if(g.outcome==='unverified')return t('重试未确认','Unconfirmed','再試行未確認')
 if(g.outcome==='failed')return badge(r)
 if(g.missing||g.outcome==='unknown')return '—'
 if(r.zeroHardware)return t('已进入待机','Standby entered','待機に移行')
 if(g.abnormal)return t('无重试记录','No retry logged','再試行記録無')
 return r.row.status==='正常睡眠'?t('正常入睡','Normal entry','正常移行'):t('无重试记录','No retry logged','再試行記録無')
})
function historyBadge(r:Entry){
 return r.zeroHardware&&!r.guard.abnormal&&!r.guard.missing?t('零驻留','0 HW','滞在ゼロ'):badge(r)
}
function glyph(r:Entry){
 if(r.zeroHardware)return 'alert'
 return r.guard.outcome==='recovered'?'shield':r.guard.outcome==='off'&&!r.guard.failed&&!r.guard.missing?'off':'alert'
}
// Guard usage alone is not a failure. Use only the selected row's verdict;
// an absent DRIPS reading is independent of the sleep entry result.
const signal=computed(()=>{
 const {guard,timeline}=item.value
 if(guard.abnormal||guard.outcome==='failed')return 'fault'
 if(guard.missing||guard.outcome==='unverified'||timeline.end===null)return 'unknown'
 return guard.outcome==='recovered'?'recovered':'normal'
})
const track=computed(()=>{
 const {row,guard:g,timeline:tl}=item.value
 const nodes:{title:string,value:string,tone:string}[]=[]
 const add=(title:string,value:string,tone='')=>nodes.push({title,value,tone})
 const action=g.actionAt
 const actionTitle=g.screen?t('关屏请求','Screen off','消灯要求'):t('保护介入','Retry','保護発動')
 if(action!==null&&action<=row.start&&!(g.failed&&action===row.start))add(actionTitle,time(action),'warning')
 if(!g.failed||row.end>row.start||!nodes.length)add(tl.standby?t('待机起点','Standby','待機開始'):g.failed?t('记录时间','Recorded','記録時刻'):t('记录起点','Start','記録開始'),time(row.start))
 if(action!==null&&action>row.start&&action<=row.end)add(g.screen?t('关屏请求','Screen off','消灯要求'):actionTitle,time(action),'warning')
 if(tl.standby&&nodes.length<3&&(!g.failed||tl.firstUs!==null))add(t('首次 DRIPS','First DRIPS','初回 DRIPS'),tl.firstUs===null?'—':'+'+seconds(tl.firstUs),g.outcome==='recovered'&&tl.firstUs!==null?'ok':'')
 const label=tl.hibernateHandoff?t('转交休眠','Handoff','休止移行'):g.failed?t('入睡失败','Failed','入眠失敗'):row.reason==='意外唤醒'?t('意外唤醒','Wake','意図外復帰'):tl.standby?t('退出待机','Exit','待機終了'):t('恢复通知','Resume','復帰通知')
 add(label,time(tl.end??(g.failed?row.end:null)),g.failed?'failed':g.abnormal?'warning':tl.end===null?'muted':'')
 return nodes
})
const icons={
 info:'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0ZM12 11v5M12 7.5v.2',
 pad:'M7 6h10c3 0 5 10 3 12-1.4 1.4-4-3-5-3H9c-1 0-3.6 4.4-5 3C2 16 4 6 7 6ZM6 10.5h4M8 8.5v4M16 10v.1M18 12v.1',
 moon:'M21 13a9 9 0 1 1-10-10 7.5 7.5 0 0 0 10 10ZM17 2v6M14 5h6M22 8v3M20.5 9.5h3',
 retry:'M4 4v6h6M4 10a8 8 0 1 1 1 7',
 history:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l4 2',
 battery:'M3 6h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM22 10v4M6 10v4M10 10v4M14 10v4',
 shield:'M12 2 3.8 5v6c0 5 3.7 8.7 8.2 11 4.5-2.3 8.2-6 8.2-11V5L12 2ZM8.5 12l2.4 2.4 4.8-5',
 alert:'M12 2 3.8 5v6c0 5 3.7 8.7 8.2 11 4.5-2.3 8.2-6 8.2-11V5L12 2ZM12 7.3v5M12 16h.01',
 off:'M4 4 20 20M8 3.5 12 2l8.2 3v6c0 1.7-.4 3.2-1.1 4.6M4 8v3c0 5 3.5 8.7 8 11 1.6-.8 3-1.8 4.2-3',
 warning:'M10.4 4a1.85 1.85 0 0 1 3.2 0l8.3 14.5a1.65 1.65 0 0 1-1.45 2.5H3.55a1.65 1.65 0 0 1-1.45-2.5ZM12 9v4.5M12 17h.01',
 desktop:'M3 4h18v13H3zM12 17v4m-5 0h10',
 bt:'M5 6l13 12-6 4V2l6 4L5 18',
 left:'m14.5 5-7 7 7 7',right:'m9.5 5 7 7-7 7',
 plug:'M8 3v6m8-6v6M5 9h14M7 9v3a5 5 0 0 0 10 0V9M12 17v4',
}
</script>

<template>
 <div class="sleep-records" :lang="prefs.lang">
  <svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
    <symbol v-for="(path,key) in icons" :id="'slp-'+key" :key="key" viewBox="0 0 24 24"><path :d="path"/></symbol>
  </defs></svg>
  <button v-if="failed&&item" type="button" class="sleep-reload" :disabled="loading" @click="load">{{t('当前为上次记录，点击重试','Showing previous records · Retry','前回の記録・再読込')}}</button>
  <section v-if="item" class="session-detail" :data-outcome="item.guard.outcome" aria-live="polite">
   <button type="button" class="sleep-topline" :aria-expanded="expanded" data-key-feedback-own-cue @click="details"
    :aria-label="expanded?t('返回记录','Back to history','履歴に戻る'):t('睡眠详情','Sleep details','睡眠詳細')">
    <svg aria-hidden="true"><use :href="expanded?'#slp-left':'#slp-moon'"/></svg>
    <strong :title="gameName(item)">{{expanded?t('返回记录','Back to history','履歴に戻る'):chosen===0?t('最近一次睡眠','Latest sleep','直近の睡眠'):gameName(item)}}</strong>
    <svg v-if="!expanded" class="detail-hint" aria-hidden="true"><use href="#slp-info"/></svg>
    <span class="state" :class="{'incident-tag':flagged(item),unverified:item.guard.missing||item.row.status==='时长估算'}">
     <svg v-if="flagged(item)" aria-hidden="true"><use href="#slp-warning"/></svg><i v-else/>
     {{mode(item)==='—'?'':mode(item)+' · '}}{{summary(item)}}
    </span>
   </button>
   <SleepBattery v-if="expanded" :entry="item"/>
   <template v-else>
    <div class="sleep-metrics">
     <template v-if="item.row.ms===null">
      <div>
       <span><svg><use href="#slp-clock"/></svg>{{t('记录时间','Recorded','記録時刻')}}</span>
       <strong>{{time(item.row.start)}}</strong><small>{{recordDate}}</small>
      </div>
      <div>
       <span><svg><use href="#slp-retry"/></svg>{{t('保护动作','Action','保護動作')}}</span>
       <strong class="word">{{item.guard.screen?t('关屏重试','Screen off','再消灯'):item.guard.triggered?t('重试入睡','Retry','再試行'):'—'}}</strong>
       <small>{{time(item.guard.actionAt)}}</small>
      </div>
     </template>
     <template v-else>
      <div>
       <span><svg><use href="#slp-clock"/></svg>{{item.row.status==='时长估算'||item.row.status==='恢复未确认'?t('估算时长','Estimate','推定時間'):t('总时长','Total time','合計時間')}}</span>
       <strong>{{duration(item.durationMs)}}</strong><small>{{recordDate}}</small>
      </div>
      <div>
       <span><svg><use href="#slp-battery"/></svg>{{amount}}</span>
       <strong class="discharge" :class="{word:item.row.ac||item.row.mixed}">{{drain(item)}}</strong>
       <small>{{levels}}</small>
      </div>
     </template>
     <div>
      <span><svg><use :href="'#slp-'+(flagged(item)?glyph(item):'shield')"/></svg>{{t('睡眠重试','Retry','再試行')}}</span>
      <strong class="word" :class="{guarded:item.guard.triggered}">{{result}}</strong>
      <small class="guard-result">{{cause}}</small>
     </div>
    </div>
    <SleepPhaseRail :nodes="track" :signal="signal"/>
    <div v-if="item.row.ms===null" class="sleep-receipts event-note">
     <svg><use href="#slp-alert"/></svg>{{fallbackNote||(item.guard.failed?t('未确认入睡，不计时长和耗电','No confirmed sleep or drain','入眠未確認・集計外'):t('记录不完整，等待系统确认','Incomplete record','記録不足・確認待ち'))}}
    </div>
    <div v-else class="sleep-receipts">
     <template v-if="item.timeline.standby">
      <span>{{t('硬件低功耗','HW idle','低電力')}} <b>{{item.zeroHardware?'0 s':item.timeline.hardwareUs===null?'—':duration(item.timeline.hardwareUs/1000)}}</b></span>
      <span>{{t('准备','Prep','準備')}} <b>{{seconds(item.timeline.offUs)}}</b></span>
     </template>
     <span v-else>{{t('唤醒后就绪','Ready','復帰完了')}} <b>{{time(item.timeline.readyAt)}}</b></span>
     <span><svg><use href="#slp-bt"/></svg>{{t('蓝牙','BT','BT')}} <b>{{item.bluetooth==='restored'?t('已恢复','Restored','復元済'):item.bluetooth?t('未确认','Unknown','未確認'):'—'}}</b></span>
    </div>
   </template>
  </section>
  <section v-else class="session-detail no-data">
   <svg aria-hidden="true"><use href="#slp-moon"/></svg>
   <strong>{{failed?t('读取记录失败','History unavailable','記録読取失敗'):loading?t('正在读取','Loading','読取中'):t('暂无睡眠记录','No sleep records','睡眠記録無')}}</strong>
   <button v-if="failed" type="button" :disabled="loading" @click="load">重新读取记录</button>
   <span v-else-if="!loading">{{t('下次唤醒后，睡眠详情会显示在这里。','Details appear after your next wake.','次回の復帰後に詳細を表示します。')}}</span>
  </section>
  <section v-if="!expanded" ref="list" class="session-log">
   <div class="sleep-log-heading">
    <svg aria-hidden="true"><use href="#slp-history"/></svg><strong>{{t('最近睡眠','Recent sleep','睡眠履歴')}}</strong>
    <small>{{records.length}} {{t('条','entries','件')}}</small>
    <div class="sleep-pager">
     <button type="button" :disabled="page===0" data-key-feedback-own-cue :aria-label="t('上一页','Previous page','前頁')" @click="turn(-1,$event)"><svg><use href="#slp-left"/></svg></button>
     <span>{{pages?page+1:0}} <em>/</em> {{pages}}</span>
     <button type="button" :disabled="page+1>=pages" data-key-feedback-own-cue :aria-label="t('下一页','Next page','次頁')" @click="turn(1,$event)"><svg><use href="#slp-right"/></svg></button>
    </div>
   </div>
   <div v-if="entries.length" class="sleep-list" :class="{'with-events':entries.some(flagged)}">
    <button v-for="(r,i) in entries" :key="i" type="button" class="sleep-row" :aria-pressed="item.id===r.id" :data-record="page*limit+i+1"
      data-key-feedback-own-cue @click="select(page*limit+i,$event)">
     <img v-if="covers.image(r.path)" :class="{'exe-icon':covers.icon(r.path)}" :key="r.path" :src="covers.image(r.path)" alt="" draggable="false" @error="covers.broken(r.path)"/>
     <span v-else class="desktop-tile"><svg aria-hidden="true"><use :href="r.row.game?.desktop?'#slp-desktop':r.row.game?'#slp-pad':'#slp-moon'"/></svg></span>
     <span class="sleep-name"><strong :title="gameName(r)">{{gameName(r)}}</strong>
      <small>{{date(r.row.start)}} {{time(r.row.start).slice(0,5)}}<template v-if="mode(r)!=='—'"><em>·</em>{{mode(r)}}</template></small></span>
     <span class="shield-slot" :data-outcome="r.zeroHardware?'zero':r.guard.outcome" :title="flagged(r)?summary(r):undefined">
      <template v-if="flagged(r)"><svg aria-hidden="true"><use :href="'#slp-'+glyph(r)"/></svg>{{historyBadge(r)}}</template>
     </span>
     <span class="row-span">{{compact(r.durationMs)}}</span>
     <span class="row-drain" :title="r.energyBasis==='sleep'?t('仅睡眠阶段','Sleep only','睡眠中のみ'):undefined" :class="{unknown:r.energyBasis==='unknown',external:r.row.ac||r.row.mixed}"><svg v-if="r.row.ac&&!r.row.mixed"><use href="#slp-plug"/></svg>{{drain(r)}}</span>
    </button>
   </div>
   <div v-else class="empty-list">{{t('最多保留最近 30 次睡眠','Up to 30 recent sessions','直近 30 件まで保存')}}</div>
  </section>
 </div>
</template>

<style>
/* Sleep page only; do not affect other settings tabs. */
.sleep-console.sleep-dashboard .settings-section-tabs button{min-width:0;gap:4px;padding-inline:3px}
.sleep-console.sleep-dashboard .settings-section-tabs button .settings-section-icon{width:16px;height:16px;flex-basis:16px}
.sleep-console.sleep-dashboard .settings-section-tabs button span{white-space:nowrap}
.sleep-console.sleep-dashboard .settings-section-tabs button:lang(en) .settings-section-icon{display:none}
.sleep-console.sleep-dashboard .settings-section-panel:has(.sleep-records),
.sleep-console.sleep-dashboard .settings-section-panel:has(.guard-option){
 padding:0!important;box-shadow:none!important;background:transparent!important;border:0!important;backdrop-filter:none!important;
}
.sleep-dashboard{--sl-accent:var(--accent);--sl-edge:color-mix(in srgb,var(--accent) 14%,#2b3948);--sl-dim:var(--text-dim);
 --sl-card:var(--lens-panel,var(--instrument-panel,var(--console-surface)));--sl-radius:var(--radius-card,12px);
}
.sleep-dashboard .settings-section-panel:has(.guard-option){
 display:flex;flex-direction:column;gap:2px;padding:4px 13px!important;border:1px solid var(--sl-edge)!important;background:var(--sl-card)!important;
}
.sleep-dashboard .settings-section-panel[hidden]{display:none!important}
.sleep-dashboard .guard-option{min-height:67px;gap:12px;padding-inline:2px}
.sleep-dashboard .guard-option+.guard-option{border-top:1px solid var(--console-line)}
.sleep-dashboard .guard-option.sleep-bluetooth{min-height:68px}
.sleep-dashboard .guard-option .toggle-row{padding:7px 0;gap:8px}
.sleep-dashboard .guard-option .toggle-desc,.sleep-dashboard .guard-option .bt-label>div{
 margin-top:3px;color:var(--text-dim);font-size:12px;line-height:1.34;white-space:normal;overflow-wrap:anywhere
}
.sleep-dashboard .guard-option .toggle-label,.sleep-dashboard .guard-option .bt-label{font-weight:600}
.sleep-dashboard .guard-option .inline-icon{width:20px;height:20px}
.sleep-dashboard .guard-option.sleep-bluetooth .bt-label>div{font-weight:400}
.sleep-dashboard .guard-option .toggle-row .toggle-left{min-width:0}
.sleep-dashboard .guard-option:lang(ja){min-height:64px}
.sleep-dashboard .guard-option:lang(ja) .toggle-desc{line-height:1.25}
.sleep-dashboard .sleep-records{display:grid;gap:9px;min-width:0;font-variant-numeric:tabular-nums;color:var(--text)}
.sleep-dashboard .sleep-records svg:not(.signal-art){width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;flex:none}
.sleep-dashboard .session-detail,.sleep-dashboard .session-log{
 border:1px solid var(--sl-edge);border-radius:var(--sl-radius);background:var(--sl-card);
 box-shadow:var(--lens-edge,var(--skin-edge,none));min-width:0;overflow:hidden
}
.sleep-dashboard .session-detail{padding:0 14px;position:relative}
.sleep-dashboard .session-detail::before{
 content:'';position:absolute;pointer-events:none;inset:0;
 background:radial-gradient(ellipse at 8% 0%,color-mix(in srgb,var(--sl-accent) 9%,transparent),transparent 68%)
}
.sleep-dashboard :is(.sleep-topline,.sleep-log-heading){display:flex;align-items:center;gap:8px;min-width:0;height:42px;position:relative}
.sleep-dashboard .sleep-topline{border-bottom:1px solid var(--console-line)}
.sleep-dashboard :is(.sleep-topline,.sleep-log-heading)>svg{color:var(--sl-accent)}
.sleep-dashboard :is(.sleep-topline,.sleep-log-heading)>strong{font-size:16px;line-height:1.25;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sleep-dashboard .sleep-topline .state{margin-left:auto;display:inline-flex;gap:6px;align-items:center;font-size:12px;color:var(--text-dim);flex-shrink:0}
.sleep-dashboard .sleep-topline .state i{width:6px;height:6px;border-radius:50%;background:var(--success,#5edbaa)}
.sleep-dashboard .sleep-metrics{position:relative;display:grid;grid-template-columns:1.07fr 1fr 1fr;padding:10px 0 9px}
.sleep-dashboard .sleep-metrics>div{display:flex;min-width:0;align-items:center;flex-direction:column;gap:3px}
.sleep-dashboard .sleep-metrics>div+div{border-left:1px solid var(--console-line)}
.sleep-dashboard .sleep-metrics span{display:flex;align-items:center;gap:5px;line-height:19px;font-size:13px;color:var(--sl-dim);white-space:nowrap}
.sleep-dashboard .sleep-metrics span svg{width:15px!important;height:15px!important;color:var(--sl-accent)}
.sleep-dashboard .sleep-metrics strong{font-size:24px;line-height:34px;font-weight:650;letter-spacing:-.5px;white-space:nowrap}
.sleep-dashboard .sleep-metrics .discharge{color:var(--sl-accent)}
.sleep-dashboard .sleep-metrics .word{font-size:20px;letter-spacing:0}
.sleep-dashboard .sleep-metrics .word:lang(en){font-size:17px}
.sleep-dashboard .sleep-metrics .guarded{color:var(--sl-warn)}
.sleep-dashboard .sleep-metrics small{font-size:12px;color:var(--sl-dim);line-height:17px;white-space:nowrap}
.sleep-dashboard .sleep-receipts{display:flex;align-items:center;justify-content:space-between;min-height:37px;gap:3px;font-size:12px;color:var(--sl-dim)}
.sleep-dashboard .sleep-receipts span{display:flex;align-items:center;gap:4px;white-space:nowrap}
.sleep-dashboard .sleep-receipts b{font-weight:500;color:var(--text)}
.sleep-dashboard .sleep-receipts svg{width:14px!important;height:14px!important;color:var(--sl-accent)}
.sleep-dashboard .session-log{padding:0 8px 8px}
.sleep-dashboard .sleep-log-heading{height:46px;padding:0 5px}
.sleep-dashboard .sleep-log-heading small{color:var(--sl-dim);font-size:12px;white-space:nowrap}
.sleep-dashboard .sleep-pager{margin-left:auto;display:flex;align-items:center;gap:8px}
.sleep-dashboard .sleep-pager span{min-width:44px;font-size:14px;text-align:center}
.sleep-dashboard .sleep-pager em,.sleep-dashboard .sleep-name em{font-style:normal;opacity:.6;margin:0 2px}
.sleep-dashboard .sleep-pager button{display:grid;place-items:center;width:39px;height:32px;border-radius:var(--radius-ctrl,7px);border:1px solid var(--sl-edge);background:var(--console-surface-alt);color:var(--text);cursor:pointer}
.sleep-dashboard .sleep-pager button:disabled{opacity:.35;cursor:default}
.sleep-dashboard .sleep-pager button:enabled:hover{color:var(--sl-accent);border-color:currentColor}
.sleep-dashboard .sleep-list{display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
.sleep-dashboard .sleep-row{
 display:grid;grid-template-columns:47px minmax(0,1fr) 18px 82px 61px;align-items:center;gap:7px;
 min-width:0;min-height:54px;position:relative;cursor:pointer;padding:5px 10px 5px 8px;text-align:left;font:inherit;
 font-size:14px;border:1px solid transparent;color:var(--text);background:transparent;border-radius:var(--radius-ctrl,8px)
}
.sleep-dashboard .sleep-row:hover{background:#abcfff0d}
.sleep-dashboard .sleep-row[aria-pressed=true]{
 background:linear-gradient(100deg,color-mix(in srgb,var(--sl-accent) 19%,transparent),color-mix(in srgb,var(--sl-accent) 7%,transparent));
 border-color:color-mix(in srgb,var(--sl-accent) 52%,transparent);box-shadow:inset 3px 0 var(--sl-accent)
}
.sleep-dashboard .sleep-records button:is(:focus-visible,.focused,.gp-focus){outline:2px solid #fff!important;outline-offset:-2px;z-index:1}
.sleep-dashboard .sleep-row img,.sleep-dashboard .desktop-tile{height:35px;width:47px;object-fit:cover;border-radius:5px;box-shadow:inset 0 0 0 1px #a6d4ff26}
.sleep-dashboard .sleep-row img.exe-icon{object-fit:contain;padding:4px;background:#7a9abd1c}
.sleep-dashboard .desktop-tile{display:grid;place-items:center;background:#7a9abd1c;color:var(--text-dim)}
.sleep-dashboard .sleep-name{display:grid;min-width:0;gap:3px}
.sleep-dashboard .sleep-name strong{font-weight:600;font-size:14px;line-height:19px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.sleep-dashboard .sleep-name small{font-size:12px;font-weight:400;line-height:16px;white-space:nowrap;color:var(--sl-dim)}
.sleep-dashboard .sleep-name em{margin:0 5px}

.sleep-dashboard .row-span,.sleep-dashboard .row-drain{text-align:right;white-space:nowrap;font-weight:500}
.sleep-dashboard .row-drain{color:var(--sl-accent);display:flex;align-items:center;justify-content:flex-end;gap:2px;font-weight:600}
.sleep-dashboard .row-drain.external,.sleep-dashboard .row-drain.unknown{color:var(--text-dim);font-weight:400}
.sleep-dashboard .row-drain svg{width:14px!important;height:14px!important}
.sleep-dashboard .session-detail.no-data,.sleep-dashboard .empty-list{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:11px;color:var(--text-dim);font-size:14px;min-height:176px}
.sleep-dashboard .session-detail.no-data svg{height:32px;width:32px;color:var(--sl-accent)}
.sleep-dashboard .session-detail.no-data strong{font-size:18px;color:var(--text)}
.sleep-dashboard .empty-list{min-height:48px}

.sleep-dashboard .sleep-topline .state.unverified i{background:var(--sl-dim)}
.sleep-console.sleep-dashboard .settings-section-tabs button{padding-inline:2px;gap:3px}
.sleep-dashboard .sleep-name small,.sleep-dashboard .sleep-row .row-span{font-weight:400!important}
.sleep-dashboard .sleep-row .row-drain{font-variant-numeric:tabular-nums}
.sleep-dashboard .sleep-records .sleep-row .sleep-name small{font-size:var(--ymcc-note-text,12px)!important}
.sleep-dashboard .sleep-topline:not(:lang(zh-CN)) .state{max-width:54%}
.sleep-dashboard .sleep-records:lang(en) .sleep-metrics small{font-size:11px!important}
.sleep-dashboard .sleep-records:lang(en) .sleep-row {grid-template-columns:47px minmax(0,1fr) 17px 69px 70px}
.sleep-dashboard .sleep-records:lang(en) .sleep-receipts{font-size:11px}
.sleep-dashboard .sleep-records .sleep-metrics .word:lang(ja){font-size:18px}
.sleep-dashboard .sleep-records .sleep-metrics div:first-child strong{font-size:23px}
.sleep-console.sleep-dashboard .settings-section-panel{backdrop-filter:none!important}
.sleep-console.sleep-dashboard .settings-section-panel:has(.guard-option):not([hidden]){
 border:1px solid var(--sl-edge)!important;border-radius:var(--sl-radius);background:var(--sl-card)!important;padding:6px 13px!important
}
/* Keep the four-event track the same height as the ordinary DRIPS track. */
.sleep-dashboard .sleep-records{--sl-warn:#ffc36e;--sl-ok:#74dfbc;--sl-error:#ff8a84}
.sleep-dashboard .sleep-topline .incident-tag{
 white-space:nowrap;gap:5px;padding:3px 8px;border-radius:20px;font-weight:500;
 color:var(--sl-warn);background:#ffa94210;border:1px solid #ffbd6036
}
.sleep-dashboard .sleep-topline .incident-tag svg,.sleep-dashboard .sleep-records .shield-slot svg{width:15px;height:15px}
.sleep-dashboard [data-outcome=recovered] .guard-result{color:var(--sl-ok)}
.sleep-dashboard [data-outcome=unverified] .guard-result{color:var(--sl-warn)}
.sleep-dashboard .session-detail[data-outcome=failed] :is(.incident-tag,.guard-result,.event-note svg){color:var(--sl-error)}
.sleep-dashboard .sleep-receipts.event-note{justify-content:center;gap:6px;color:var(--text)}
.sleep-dashboard .event-note svg{color:var(--sl-warn)}
.sleep-dashboard .sleep-records .with-events .sleep-row{grid-template-columns:47px minmax(0,1fr) 84px 75px 54px;column-gap:4px}
.sleep-dashboard .sleep-records:lang(en) .with-events .sleep-row{grid-template-columns:47px minmax(0,1fr) 89px 65px 63px}
.sleep-dashboard .shield-slot{display:flex;align-items:center;justify-content:flex-start;gap:4px;font-size:12px;font-weight:500;white-space:nowrap;color:var(--sl-warn)}
.sleep-dashboard .shield-slot[data-outcome=failed]{color:var(--sl-error)}
.sleep-dashboard .shield-slot[data-outcome=off]{color:var(--sl-dim)}
.sleep-dashboard .shield-slot[data-outcome=recovered]{color:var(--sl-ok)}
.sleep-dashboard .sleep-topline{width:100%;background:transparent;border:0;border-bottom:1px solid var(--console-line);padding:0;color:inherit;font:inherit;cursor:pointer;text-align:left}
.sleep-dashboard .sleep-records .detail-hint{width:15px;height:15px;color:var(--text-dim)}
.sleep-dashboard .sleep-topline:hover .detail-hint{color:var(--sl-accent)}
.sleep-dashboard .sleep-reload,.sleep-dashboard .session-detail.no-data button{border:1px solid var(--sl-edge);padding:7px 12px;background:var(--console-surface-alt);border-radius:var(--radius-ctrl);color:var(--text)}
.sleep-dashboard .session-detail:has(.recent-sleep){padding-bottom:10px}
.sleep-dashboard .settings-section-panel:has(.guard-option:nth-of-type(9)) .guard-option{min-height:55px}
</style>
