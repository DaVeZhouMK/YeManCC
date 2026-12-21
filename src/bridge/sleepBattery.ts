interface SleepEnergy {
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
export interface Outcome {retry?:Retry;at:number;end:number;ms:number;status:'entered'|'failed'|'rejected'|'timeout'|'unexpected';energy?:SleepEnergy;continuing?:boolean;nextSegment?:string;handoffSegment?:string}
export interface Point {retry?:Retry;classic?:3|4;returnAt?:number;returnTick?:number;ac?:boolean;at:number; tick:number; cycle:number; pct:number; kind:number; dc:boolean;run?:string;outcome?:Outcome;game?:{desktop?:boolean;name?:string;title?:string;path?:string}|null}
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
export const recentSleepLimit=5
export function outcomePoints(outcomes:Outcome[],run:string):Point[]{
 return outcomes.filter(o=>o&&Number.isSafeInteger(o.at)&&o.at>0&&Number.isSafeInteger(o.end)&&o.end>=o.at&&
  Number.isSafeInteger(o.ms)&&o.ms>=0&&o.ms<=o.end-o.at&&['entered','failed','rejected','timeout','unexpected'].includes(o.status))
  .map(o=>({at:o.at,tick:0,cycle:o.end,kind:3,pct:-1,dc:false,run,outcome:o}))
}
type Session={start:number;end:number;ms:number|null;loss:number|null;game:Point['game'];points:Point[];status:string;reason:string;ac?:boolean;mixed?:boolean}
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
   const available=sameRun.filter(r=>r.points[0].kind===1&&!r.points.some(x=>x.kind===3)&&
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
 return joinStandbySegments(rows.sort((a,b)=>a.start-b.start))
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
  if(!prev||!first?.continuing||!next||prev.status!=='正常睡眠'||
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
 return result
}
export function recentSleepPoints(data:Point[]){
 return sleepSessions(data).slice(-recentSleepLimit).flatMap(s=>s.points)
}
export function pairs(data:Point[]){
 return sleepSessions(data).flatMap(({start,end,ms,loss})=>loss===null||ms===null?[]:[{start,end,ms,loss}])
}
