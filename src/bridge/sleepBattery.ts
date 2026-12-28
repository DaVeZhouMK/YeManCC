interface SleepEnergy {
 BatteryRemainingCapacityOnExit?:number
 BatteryFullChargeCapacityOnExit?:number
 ScreenOffEnergyCapacityAtStart?:number
 ScreenOffEnergyCapacityAtEnd?:number
 ScreenOffFullEnergyCapacityAtStart?:number
 ScreenOffFullEnergyCapacityAtEnd?:number
 PowerStateAc?:boolean
 SleepEnergyCapacityAtStart?:number
 SleepEnergyCapacityAtEnd?:number
 SleepFullEnergyCapacityAtStart?:number
 SleepFullEnergyCapacityAtEnd?:number
 EnergyDrain?:number
}
type Retry='none'|'entry-failure'|'unexpected-wake'|'sleep-timeout'
export interface Outcome {terminalStatus?:string;budgetPreset?:number;budgetStamp?:string;budgetExecution?:string;retryAt?:number;entryDeliveryUs?:number;percentDeliveryUs?:number;percentDeliveryLevel?:number;fanWriteReturnUs?:number;fanWriteCloseUs?:number;fanMinimumSkip?:string;fanMinimumBoundaryUs?:number;fanResumeNoticeUs?:number;fanCleanupAckUs?:number;fanHostLastPartial?:string;fanHostPartialObservedUs?:number;segment?:string;entryReason?:number;exitReason?:number;display?:{skipReason?:string;notStandalone?:boolean;requested:boolean;retry:boolean;delayUs?:number};timing?:Partial<Record<"DurationInUs"|"ScreenOffDurationInUs"|"FirstDripsEntryInUs"|"DripsResidencyInUs"|"HwDripsResidencyInUs"|"AudioPlaybackInUs"|"ExitLatencyInUs",number>>;retry?:Retry;at:number;end:number;ms:number;status:'entered'|'failed'|'rejected'|'timeout'|'unexpected';energy?:SleepEnergy;continuing?:boolean;nextSegment?:string;handoffSegment?:string}
export interface Point {retryAt?:number;gamePauseLease?:boolean;gameResumeReturned?:boolean;gameThreadsRunning?:boolean;bluetoothOffReadback?:boolean;bluetoothOnReadback?:boolean;retry?:Retry;classic?:3|4;preEntryMWh?:number;preEntryFullMWh?:number;preEntryAgeUs?:number;classicBudgetStamp?:string;classicBudgetPreset?:number;classicBudgetExecution?:string;returnAt?:number;returnTick?:number;ac?:boolean;at:number; tick:number; cycle:number; pct:number; kind:number; dc:boolean;run?:string;outcome?:Outcome;game?:{desktop?:boolean;name?:string;title?:string;path?:string}|null}
export function latestPercent(points:Point[]){
 for(let i=points.length-1;i>=0;i--){
  const pct=points[i].pct
  if(Number.isInteger(pct)&&pct>=0&&pct<=100)return pct
 }
 return -1
}
export function monitorPercent(sample:{hasBattery:boolean;batteryPercent:number;batteryStatusTs?:number}|null,now:number){
 if(!sample?.hasBattery)return -1
 const {batteryPercent:pct,batteryStatusTs:at}=sample
 return at&&at>0&&at<=now&&now-at<6000&&Number.isInteger(pct)&&pct>=0&&pct<=100?pct:-1
}
export const sleepPageSize=5
export const recentSleepLimit=30
export function outcomePoints(outcomes:Outcome[],run:string):Point[]{
 return outcomes.filter(o=>o&&Number.isSafeInteger(o.at)&&o.at>0&&Number.isSafeInteger(o.end)&&o.end>=o.at&&
  Number.isSafeInteger(o.ms)&&o.ms>=0&&o.ms<=o.end-o.at&&['entered','failed','rejected','timeout','unexpected'].includes(o.status))
  .map(o=>({at:o.at,tick:0,cycle:o.end,kind:3,pct:-1,dc:false,run,outcome:o}))
}
export type Session={start:number;end:number;ms:number|null;loss:number|null;game:Point['game'];points:Point[];status:string;reason:string;ac?:boolean;mixed?:boolean}
// A programmatic retry can also publish 506 Reason=1. Exclude known
// coordinator retries and unclassified outcomes from button diagnostics.
// 'none' is not proof of a physical press and must never authorize S4.
function noRecordedRetry(row:Session){
 return row.points.every(p=>(p.retry===undefined||p.retry==='none')&&
  (!p.outcome||p.outcome.retry==='none'))
}
// Preserve the stricter button-only evidence contract for existing callers.
export function buttonDrain(row:Session){
 if(!noRecordedRetry(row))return null
 const total=standbyAccounting(row)
 return total?.entryReason===1?total.drain:null
}
// Display only: the actual DC interval need not be a button request.
// Neither this reconstruction nor a post-wake sample authorizes hibernation.
export function standbyAccounting(row:Session){
 if(row.mixed||row.ac||row.ms===null||row.status!=='正常睡眠'||row.points.some(p=>p.classic||p.ac===true))return null
 const segments=row.points.filter(p=>p.outcome&&p.outcome.end>p.outcome.at)
 const seen=new Set<string>()
 let base=0,full=0,end=0,preparation=0,sleep=0
 for(const [i,p] of segments.entries()){
  const o=p.outcome!,prev=segments[i-1]?.outcome,e=o.energy
  if(!p.run||p.run!==segments[0].run||o.status!=='entered'||typeof o.segment!=="string"||!/^[1-9]\d*:[1-9]\d*$/.test(o.segment)||
     (o.continuing!==undefined&&typeof o.continuing!=="boolean")||seen.has(o.segment)||
     !Number.isSafeInteger(o.entryReason)||(i?o.entryReason!==55:o.entryReason<0||o.entryReason===55)||
     !Number.isSafeInteger(o.exitReason)||o.exitReason<0||
     ![o.at,o.end,o.ms].every(Number.isSafeInteger)||e?.PowerStateAc!==false||o.ms<=0||o.ms>o.end-o.at)return null
  if(prev?(prev.segment.split(":")[0]!==o.segment.split(":")[0]||prev.continuing!==true||prev.exitReason!==55||prev.nextSegment!==o.segment||Math.abs(prev.end-o.at)>16)
         :o.at!==row.start)return null
  // A handoff and an internal continuation cannot both own the same end.
  if(o.continuing ? o.handoffSegment!==undefined||o.exitReason!==55 :
     o.nextSegment!==undefined||(o.exitReason===20?o.handoffSegment!==o.segment:o.handoffSegment!==undefined))return null
  seen.add(o.segment)
  const start=e.ScreenOffEnergyCapacityAtStart,mid=e.ScreenOffEnergyCapacityAtEnd,last=e.SleepEnergyCapacityAtEnd
  if(i===0){base=start;full=e.ScreenOffFullEnergyCapacityAtStart}
  if(![full,start,mid,last].every(Number.isSafeInteger)||full<=0||full>=0x80000000||
     e.ScreenOffFullEnergyCapacityAtStart!==full||e.ScreenOffFullEnergyCapacityAtEnd!==full||
     e.SleepFullEnergyCapacityAtStart!==full||e.SleepFullEnergyCapacityAtEnd!==full||
     e.BatteryFullChargeCapacityOnExit!==full||e.BatteryRemainingCapacityOnExit!==last||
     (i>0&&start!==end)||start>full||start<mid||mid!==e.SleepEnergyCapacityAtStart||mid<last||last<=0)return null
  preparation+=start-mid
  sleep+=mid-last
  end=last
 }
 const final=segments[segments.length-1]?.outcome
 if(!final||final.continuing||final.exitReason===55||final.end!==row.end)return null
 if(preparation+sleep!==base-end)return null
 return {entryReason:segments[0].outcome!.entryReason,base,end,drain:{used:base-end,full,preparation,sleep}}
}
export function drainLabel(value:ReturnType<typeof buttonDrain>,part:'used'|'preparation'|'sleep'='used'){
 if(!value)return '—'
 if(!value[part])return '电量读数未变'
 // Do not round a sub-threshold observation up to a whole percentage.
 const hundredths=Math.floor(value[part]*10000/value.full)
 return hundredths===0?'<0.01%':(hundredths/100).toFixed(2)+'%'
}
// No live clock: the UI can be suspended during this entire interval.
const displaySkipLabels:Readonly<Record<string,string>>={
 'not-standalone-entry':'非独立入口','intent-changed':'入睡意图已变更','before-display-enable':'早于功能开启',
 'already-sent':'已发送过','disabled-or-exiting':'功能已关闭或程序正在退出','outside-window':'不在发送时段',
 'kernel-boundary-changed':'系统待机事件已变化','user-wake':'用户已唤醒','suspend-pending':'系统正在挂起',
 'already-suspended':'系统已挂起','suspend-boundary-changed':'挂起事件已变化','suspend-callback':'正在处理挂起',
 'resume-before-display':'已收到恢复通知','retry-changed':'重试状态已变化','display-off-after-failure':'失败后已再次关屏',
 'failed-entry-mismatch':'入睡失败记录不匹配','entry-no-longer-active':'入睡已结束','entry-retired':'原入睡请求已失效',
 'power-boundary-changed':'电源状态已变化','notification-changed':'收到新的电源通知','coordinator-veto':'睡眠协调层未放行',
 'button-not-sleep':'电源键未设为睡眠','button-power-source-changed':'供电方式已变化','budget-exhausted':'自动操作次数已用完',
}
export function displayReceipt(row:Session):{skipLabel?:string;retry:boolean;delayUs:number|null;notStandalone?:boolean}|null{
 const first=row.points.find(p=>p.outcome&&p.outcome.end>p.outcome.at)?.outcome
 const d=first?.display
 if(!d||first.at!==row.start||typeof d.retry!=='boolean')return null
 if(d.requested===false&&d.delayUs===undefined){
  if(d.notStandalone===true&&d.skipReason!==undefined&&d.skipReason!=='not-standalone-entry')return null
  const skipLabel=typeof d.skipReason==='string'&&Object.prototype.hasOwnProperty.call(displaySkipLabels,d.skipReason)
    ?displaySkipLabels[d.skipReason]:undefined
  return {retry:d.retry,delayUs:null,...(d.notStandalone===true?{notStandalone:true}:{}),...(skipLabel?{skipLabel}:{})}
 }
 if(d.requested===true&&d.skipReason===undefined&&d.notStandalone===undefined&&Number.isSafeInteger(d.delayUs)&&d.delayUs>=0&&d.delayUs<=(d.retry?3000000:2000000))
  return {retry:d.retry,delayUs:d.delayUs}
 return null
}
// A merged row must not borrow a readback from another suspend.
export function gameLeaseReceipt(row:Session){
 const starts=row.points.filter(p=>p.kind===1)
 if(starts.length!==1||!starts[0].run||starts[0].gamePauseLease!==true)return null
 if(starts[0].gameThreadsRunning===true&&starts[0].gameResumeReturned===true)return 'threads-running'
 return starts[0].gameResumeReturned===true?'resume-returned':'pause-only'
}
export function bluetoothReadback(row:Session){
 const starts=row.points.filter(p=>p.kind===1)
 if(starts.length!==1||!starts[0].run||starts[0].bluetoothOffReadback!==true)return null
 return starts[0].bluetoothOnReadback===true?'restored':'off-only'
}
// Windows reason 1 identifies the OS path, not a physical switch timestamp.
export function buttonBoundaries(row:Session){
 const parts=row.points.flatMap(p=>p.outcome&&p.outcome.end>p.outcome.at?[p.outcome]:[])
 const first=parts[0],last=parts[parts.length-1]
 const known=(o:Outcome)=>typeof o?.segment==='string'&&/^\d+:\d+$/.test(o.segment)
 return {
  entry:known(first)&&first.at===row.start&&first.entryReason===1&&noRecordedRetry(row),
  exit:known(last)&&last.end===row.end&&last.status==='entered'&&!last.continuing&&
   !last.handoffSegment&&last.exitReason===1
 }
}
// Native binds a Windows call to a rejected request, 506 or suspend.
// Duplicate receipts do not imply multiple calls or a successful transition.
export function retryReasons(row:Session){
 const reasons=new Set<string>()
 for(const p of row.points){
  for(const kind of [p.retry,p.outcome?.retry]){
   switch(kind){
    case 'entry-failure': reasons.add('入睡失败'); break
    case 'unexpected-wake': reasons.add('意外唤醒'); break
    case 'sleep-timeout': reasons.add('入睡超时'); break
   }
  }
 }
 return [...reasons].join('、')
}
export function sleepTimeline(row:Session){
 const segments=row.points.flatMap(p=>p.outcome&&p.outcome.end>p.outcome.at?[p.outcome]:[])
 const first=segments[0],last=segments[segments.length-1]
 const complete=!!last&&!last.continuing&&last.end===row.end&&row.end>row.start&&(row.ms!==null||last.status==='failed')
 const valid=(o:Outcome,n:number|undefined):n is number=>{
  const total=o.timing?.DurationInUs
  return total!==undefined&&Number.isSafeInteger(total)&&Math.floor(total/1000)===o.end-o.at&&
   n!==undefined&&Number.isSafeInteger(n)&&n>=0&&n<=total
 }
 const audio=first?.timing?.AudioPlaybackInUs
 const exit=last?.timing?.ExitLatencyInUs
 const off=first?.timing?.ScreenOffDurationInUs
 const delay=first?.timing?.FirstDripsEntryInUs
 const aligned=first&&first.at===row.start
 // Both counters are relative to the first Windows interval; never subtract across segments.
 const offUs=aligned&&valid(first,off)?off:null
 const firstUs=aligned&&first.status==='entered'&&valid(first,delay)&&delay>0?delay:null
 // Each 507 reports two overlapping counters. Missing one does not invalidate the other.
 const residency=(key:'DripsResidencyInUs'|'HwDripsResidencyInUs')=>{
  if(!complete)return null
  let sum=0
  for(const o of segments){
   const us=o.timing?.[key]
   if(o.status!=='entered'||!valid(o,us))return null
   sum+=us
  }
  return Number.isSafeInteger(sum)&&sum<=(row.end-row.start+1)*1000?sum:null
 }
 // The final Ready sample can precede 507 during automatic transitions.
 // Use the paired Ready sample on either side; it does not prove a user wake.
 const ready=complete&&last.status==='entered'&&last.exitReason!==20&&!last.handoffSegment?row.points.filter(q=>q.kind===2&&q.at>last.at&&Math.abs(q.at-row.end)<=5000&&
  row.points.some(p=>p.kind===1&&p.run===q.run&&p.cycle===q.cycle&&p.at>=last.at-2000&&p.at<Math.min(q.at,last.end)&&p.tick<q.tick&&
   Math.abs((q.at-p.at)-(q.tick-p.tick))<=30000)):[]
 const resume=!segments.length&&row.ms!==null&&row.end>row.start
 // Match sgKernelPowerReasonName for the final paired 507 only.
 // A reason category identifies neither physical input nor the S4 initiator.
 const pairedExit=complete&&last.status==='entered'&&(last.continuing===undefined||last.continuing===false)&&
  last.nextSegment===undefined&&typeof last.segment==='string'&&/^[1-9]\d*:[1-9]\d*$/.test(last.segment)
 const hibernateHandoff=complete&&last.status==='entered'&&last.exitReason===20&&
  typeof last.segment==='string'&&/^\d+:\d+$/.test(last.segment)&&last.handoffSegment===last.segment
 const fanSegment=aligned&&first.status==='entered'&&typeof first.segment==='string'&&/^[1-9]\d*:[1-9]\d*$/.test(first.segment)
 const fanReturn=fanSegment&&valid(first,first.fanWriteReturnUs)&&first.fanWriteReturnUs<first.timing!.DurationInUs!?first.fanWriteReturnUs:null
 const fanClose=fanSegment&&valid(first,first.fanWriteCloseUs)&&first.fanWriteCloseUs<first.timing!.DurationInUs!&&
  (first.fanWriteReturnUs===undefined||(fanReturn!==null&&first.fanWriteCloseUs<=fanReturn))?first.fanWriteCloseUs:null
 const exitCategory=pairedExit&&hibernateHandoff?'转交休眠（触发原因未知）':
  !pairedExit||last.handoffSegment!==undefined?null:
  last.exitReason===1?'电源键路径':last.exitReason===5?'供电变化相关亮屏':
  last.exitReason===28?'连接充电器':null
 return {
  standby:!!first,
  hibernateHandoff,exitCategory,
  percentDelivery:aligned&&first.status==='entered'&&typeof first.segment==='string'&&/^[1-9]\d*:[1-9]\d*$/.test(first.segment)&&
   valid(first,first.percentDeliveryUs)&&first.percentDeliveryUs>0&&first.percentDeliveryUs<first.timing!.DurationInUs!&&
   typeof first.percentDeliveryLevel==='number'&&Number.isInteger(first.percentDeliveryLevel)&&
   first.percentDeliveryLevel>=0&&first.percentDeliveryLevel<=100?
    {us:first.percentDeliveryUs,level:first.percentDeliveryLevel}:null,
  entryDeliveryUs:aligned&&first.status==='entered'&&typeof first.segment==='string'&&/^[1-9]\d*:[1-9]\d*$/.test(first.segment)&&
   valid(first,first.entryDeliveryUs)?first.entryDeliveryUs:null,
  fanCleanupAfterWakeUs:fanSegment&&first.fanMinimumSkip==='unverified-backend'&&
   first.entryReason!==55&&first.handoffSegment===undefined&&first.fanWriteCloseUs===undefined&&
   first.fanWriteReturnUs===undefined&&valid(first,first.fanMinimumBoundaryUs)&&first.fanMinimumBoundaryUs<1000000&&
   valid(first,first.fanResumeNoticeUs)&&valid(first,first.fanCleanupAckUs)&&
   first.fanMinimumBoundaryUs<first.fanResumeNoticeUs&&first.fanResumeNoticeUs<first.fanCleanupAckUs&&
   first.fanCleanupAckUs<first.timing!.DurationInUs!?first.fanCleanupAckUs-first.fanResumeNoticeUs:null,
  fanWriteCloseUs:fanClose,
  fanHostPartialObservedUs:fanClose!==null&&(first.fanHostLastPartial==='mid'||first.fanHostLastPartial==='unspecified')&&
   valid(first,first.fanHostPartialObservedUs)&&first.fanHostPartialObservedUs>=fanClose&&
   first.fanHostPartialObservedUs<first.timing!.DurationInUs!?first.fanHostPartialObservedUs:null,
  fanMinimumSkipped:first?.fanMinimumSkip==='unverified-backend'&&(fanClose!==null||
   !!fanSegment&&first.entryReason!==55&&first.handoffSegment===undefined&&first.fanWriteCloseUs===undefined&&
   first.fanWriteReturnUs===undefined&&valid(first,first.fanMinimumBoundaryUs)&&
   first.fanMinimumBoundaryUs<1000000&&first.fanMinimumBoundaryUs<first.timing!.DurationInUs!),
  fanHostLastPartial:fanClose!==null&&(first?.fanHostLastPartial==='mid'||first?.fanHostLastPartial==='unspecified')?
   first.fanHostLastPartial:null,
  fanWriteReturnUs:fanReturn,

  spanMs:complete||resume?row.end-row.start:null,
  readyAt:ready.length===1?ready[0].at:resume&&row.status==='时长估算'&&
   row.points.some(p=>p.kind===1&&(p.classic===3||p.classic===4)&&row.points.some(q=>
    q.kind===2&&q.at===row.end&&q.run===p.run&&q.cycle===p.cycle&&q.tick>p.tick))?row.end:null,
  end:complete||resume?row.end:null,
  offUs,firstUs,
  audioUs:aligned&&valid(first,audio)?audio:null,
  exitUs:complete&&last.status==='entered'&&valid(last,exit)?exit:null,
  postScreenUs:firstUs!==null&&offUs!==null&&firstUs>=offUs?firstUs-offUs:null,
  softwareUs:residency('DripsResidencyInUs'),
  hardwareUs:residency('HwDripsResidencyInUs')
 }
}
function sleepLoss(e:SleepEnergy,fallback:number|null):number|null{
 if(e.PowerStateAc===true)return null
 const {SleepEnergyCapacityAtStart:a,SleepEnergyCapacityAtEnd:b,
  SleepFullEnergyCapacityAtStart:full,SleepFullEnergyCapacityAtEnd:last}=e
 if(a===undefined||b===undefined||full===undefined||last===undefined||e.PowerStateAc!==false)return fallback
 if(![a,b,full,last].every(Number.isSafeInteger)||full!==last||full<=0||full>=0xffffffff||
  a<=0||a>full||b<=0||b>a)return null
 // Equal counters can coexist with nonzero Windows drain. Never infer a percentage from that rate.
 if(a===b)return e.EnergyDrain===0?0:null
 return (a-b)*100/full
}
export function sleepLossLabel(row:Pick<Session,'loss'|'ac'|'mixed'>){
 if(row.mixed)return '切换供电'
 if(row.ac)return '插电'
 if(row.loss===null)return '—'
 if(row.loss>0&&row.loss<0.1)return '<0.1%'
 return row.loss.toFixed(1)+'%'
}
export function sleepLabels(row:Pick<Session,'points'>){
 const modes=new Set<string>(),actions=new Set<string>()
 let recorded=false
 for(const point of row.points){
  if(point.classic===4)modes.add('S4 休眠')
  if(point.classic===3)modes.add('S3 睡眠')
  if(point.outcome?.status==='entered')modes.add('S0 睡眠')
  const retry=point.outcome?.retry??point.retry
  if(retry==='none')recorded=true
  if(retry==='entry-failure')actions.add('入睡失败重睡')
  if(retry==='sleep-timeout')actions.add('入睡超时重睡')
  if(retry==='unexpected-wake')actions.add('异常唤醒重睡')
 }
 return {mode:modes.size===1?[...modes][0]:modes.size?'混合':'—',
  strategy:actions.size?[...actions].join('、'):recorded?'未触发':'未记录',triggered:actions.size>0}
}
const reasons={entered:'',failed:'未进入睡眠',rejected:'系统拒绝入睡',timeout:'入睡超时',unexpected:'意外唤醒'}
export function sleepSessions(data:Point[]){
 const rows:Session[]=[]
 const receipts=new Map<string,Point>()
 const groups=new Map<string,Point[]>()
 for(const p of data){
  if(!Number.isSafeInteger(p.cycle)||p.cycle<=0)continue
  const id=p.run+':'+p.cycle
  if(p.kind===3&&p.outcome){receipts.set(id+':'+p.outcome.status,p);continue}
  const group=groups.get(id)??[]
  group.push(p)
  groups.set(id,group)
 }
 for(const group of groups.values()){
  const p=group.find(p=>p.kind===1),q=group.find(p=>p.kind===2)
  if(!p)continue
  // 107 confirms the type. Its original timestamp can precede return from
  // the hibernation file, so only use a matching interactive Windows receipt.
  const returned=(p.classic===3||p.classic===4)&&Number.isSafeInteger(p.returnAt)&&Number.isSafeInteger(p.returnTick)
  const fallback=returned&&group.length===1&&!q
  const until=q?.at??(fallback?p.returnAt!:p.at)
  const elapsed=(q?.tick??(fallback?p.returnTick!:p.tick))-p.tick
  const ms=until-p.at
  const valid=(fallback||q&&group.length===2&&group[0]===p)&&ms>0&&ms<=604800000&&
   Number.isFinite(elapsed)&&elapsed>0&&Math.abs(ms-elapsed)<=30000
  const loss=valid&&q&&p.dc===true&&q.dc===true&&Number.isInteger(p.pct)&&Number.isInteger(q.pct)&&
   p.pct>=0&&p.pct<=100&&q.pct>=0&&q.pct<=p.pct?p.pct-q.pct:null
  const mixed=!!valid&&p.ac!==undefined&&q?.ac!==undefined&&p.ac!==q.ac
  const ac=p.ac===true||q?.ac===true
  rows.push({start:p.at,end:valid?until:q?.at??p.at,ms:valid?ms:null,loss:ac?null:loss,game:p.game,points:group,ac,mixed,
   status:valid?(fallback?'恢复未确认':'时长估算'):'记录不完整',reason:valid?(fallback?'按 Windows 挂起和恢复通知估算，YMCC 恢复未确认':'按挂起到恢复的间隔估算'):
    q||fallback?'时间或边界异常':'缺少唤醒记录'})
 }
 // Apply completed Windows intervals before later retry classifications.
 for(const p of [...receipts.values()].sort((a,b)=>Number(a.at===a.cycle)-Number(b.at===b.cycle)||a.at-b.at)){
  const o=p.outcome!
  const interval=o.end>o.at
  const sameRun=rows.filter(r=>r.points[0].run===p.run)
  let row:Session|undefined
  if(interval){
   // One Windows interval may contain several automatic Ready notifications.
   // Reconcile against original times before trimming the five visible rows.
   // A 107-confirmed S3/S4 cycle owns its Ready and return boundaries.
   // A nearby 507 can describe a handoff, never the classic cycle itself.
   const available=sameRun.filter(r=>r.points[0].kind===1&&!r.points.some(x=>x.kind===3||x.classic)&&
    r.start<o.end&&(r.end>o.at||(!r.ms&&Math.abs(r.start-o.at)<=2000)))
   const covered=available.filter(r=>r.start>=o.at&&r.end<=o.end&&r.ms!==null)
   const candidates=covered.length?covered:available.filter(r=>
    (Math.abs(r.start-o.at)<=2000&&(!r.ms||Math.abs(r.end-o.end)<=5000))||
    (r.start>=o.at&&Math.abs(r.end-o.end)<=2000))
   if(candidates.length===1)row=candidates[0]
   else if(covered.length>1){
    covered.sort((a,b)=>a.start-b.start)
    row=covered[0]
    for(const part of covered.slice(1)){
     row.points.push(...part.points)
     rows.splice(rows.indexOf(part),1)
    }
   }
   // A short subinterval cannot supply the whole session's battery loss.
   if(row&&(candidates.length>1||Math.abs(row.start-o.at)>2000||Math.abs(row.end-o.end)>5000))row.loss=null
  }else{
   const candidates=sameRun.filter(r=>o.status==='failed'&&r.points.some(x=>x.outcome?.end===o.end)
    || o.end>=r.end-1000&&o.end-r.end<=5000&&
      (o.status==='unexpected'?r.ms!==null:r.status==='记录不完整'))
   if(candidates.length===1)row=candidates[0]
  }
  if(!row){
   row={start:o.at,end:o.end,ms:null,loss:null,game:null,points:[],status:'',reason:''}
   rows.push(row)
  }
  row.points.push(p)
  if(interval){row.start=o.at;row.end=o.end;row.ms=o.status==='entered'?o.ms:null}
  if(interval&&o.energy){
   if(typeof o.energy.PowerStateAc==='boolean'){
    row.ac=o.energy.PowerStateAc
    row.mixed=false
   }
   if(o.status==='entered')row.loss=sleepLoss(o.energy,row.loss)
  }
  if(o.status==='failed'&&row.ms!==null){
   row.status='异常睡眠'
   row.reason='入睡中断'
   continue
  }
  if(row.ms===null)row.loss=null
  row.status=o.status==='entered'?'正常睡眠':o.status==='unexpected'?'异常睡眠':'入睡失败'
  row.reason=reasons[o.status]
 }
 // On an equal start, show the later return last; a confirmed classic
 // wake wins an exact tie over the preceding S0 handoff.
 return joinStandbySegments(rows.sort((a,b)=>a.start-b.start||a.end-b.end||
  Number(!!a.points[0].classic)-Number(!!b.points[0].classic)))
}
function joinStandbySegments(rows:Session[]){
 const result:Session[]=[]
 function lastEntered(row:Session|undefined){
  if(!row)return
  for(let i=row.points.length-1;i>=0;i--){
   const receipt=row.points[i].outcome
   if(receipt?.status==='entered')return receipt
  }
 }
 for(const row of rows){
  const prev=result[result.length-1]
  const first=lastEntered(prev)
  const next=lastEntered(row)
  // Only the coordinator's continuing 507 can join consecutive OS intervals.
  // The G3 hibernate handoff can leave 152 ms between adjacent segments.
  // Only an exact boot + successor ID can extend the usual 100 ms forward.
  const handoff=next?.handoffSegment
  const linked=typeof handoff==='string'&&/^\d+:\d+$/.test(handoff)&&first?.nextSegment===handoff
  if(!prev||!first?.continuing||!next||next.entryReason===1||prev.status!=='正常睡眠'||
     prev.points[0].run!==row.points[0].run||first.end-next.at>100||next.at-first.end>(linked?200:100)||
     (handoff!==undefined&&first.nextSegment!==undefined&&!linked)||
     prev.ms===null||row.ms===null){
   result.push(row)
   continue
  }
  const a=first.energy,b=next.energy
  const mixed=prev.mixed||a?.PowerStateAc!==undefined&&b?.PowerStateAc!==undefined&&a.PowerStateAc!==b.PowerStateAc
  // A continuing session can pass through screen-off before sleep resumes.
  // Verify that gap without adding it to the sleep-only energy or duration.
  const from=a?.SleepEnergyCapacityAtEnd,to=b?.SleepEnergyCapacityAtStart,full=a?.SleepFullEnergyCapacityAtEnd
  const continuous=a?.PowerStateAc===false&&b?.PowerStateAc===false&&
   full!==undefined&&full===b.SleepFullEnergyCapacityAtStart&&from!==undefined&&to!==undefined&&
   (from===to||(from>to&&b.ScreenOffEnergyCapacityAtStart===from&&b.ScreenOffEnergyCapacityAtEnd===to&&
    b.ScreenOffFullEnergyCapacityAtStart===full&&b.ScreenOffFullEnergyCapacityAtEnd===full))
  prev.loss=!mixed&&continuous&&prev.loss!==null&&row.loss!==null?prev.loss+row.loss:null
  prev.mixed=mixed
  prev.ac=prev.ac&&row.ac
  prev.end=row.end
  prev.ms+=row.ms
  prev.status=row.status
  prev.reason=row.reason
  prev.points.push(...row.points)
 }
 for(const row of result){
  if(row.status==='正常睡眠'&&lastEntered(row)?.continuing){
   row.status='记录不完整'
   row.reason='缺少后续待机记录'
   row.loss=null
  }
 }
 // A single verified Windows interval can include multiple Ready cycles.
 // Keep its original identity. Only fill a missing identity from unambiguous
 // starts already joined by this journal, never the currently running game.
 for(const row of result){
  if(row.game?.desktop||row.game?.path||row.points.length<2)continue
  const starts=row.points.filter(p=>p.kind===1&&p.run&&p.run===row.points[0].run&&p.game)
  const game=starts.find(p=>p.game?.path)?.game
  if(!game||typeof game.path!=='string'||!game.path.trim())continue
  const key=game.path.toLowerCase()
  if(starts.every(p=>!p.game!.desktop&&(p.game!.path?
   typeof p.game!.path==='string'&&p.game!.path.toLowerCase()===key:
   !!game.name&&game.name===p.game!.name&&game.title===p.game!.title)))row.game=game
 }
 return result
}
export function recentSleepPoints(data:Point[]){
 return sleepSessions(data).slice(-recentSleepLimit).flatMap(s=>s.points)
}
export function pairs(data:Point[]){
 return sleepSessions(data).flatMap(({start,end,ms,loss})=>loss===null||ms===null?[]:[{start,end,ms,loss}])
}
