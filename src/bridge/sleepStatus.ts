import { bluetoothReadback, displayReceipt, drainLabel, sleepLabels, sleepLossLabel, sleepTimeline, standbyAccounting, type Session } from './sleepBattery.ts'

// Projection of a single journal row only. A neighbouring game, a later
// successful sleep, and the current settings are not evidence for this row.
export function sleepProtection(row:Session) {
  const labels=sleepLabels(row)
  const display=displayReceipt(row)
  const screen=!!display?.retry && display.delayUs!==null
  const calls=row.points.flatMap(p=>{
    const fact=p.outcome??p
    const retry=fact.retry
    if(retry!=='entry-failure'&&retry!=='unexpected-wake'&&retry!=='sleep-timeout')return []
    const at=fact.retryAt
    return [{retry,at:typeof at==='number'&&Number.isSafeInteger(at)&&at>0&&at<=fact.at+16?at:null,
      accepted:p.outcome?.status==='entered'||!!p.classic&&row.status==='时长估算',
      failed:p.outcome?.status==='failed'||p.outcome?.status==='rejected'}]
  })
  // A rejection receipt is not an S4 transition. Ignore detached or ambiguous results.
  const rejected=row.points.flatMap(p=>p.outcome?.status==='rejected'?[p.outcome]:[])
  const only=rejected.length===1?rejected[0]:undefined
  const terminal=only&&calls.length===1&&only.at===only.end&&only.ms===0&&only.retryAt===only.at&&
    (only.retry==='entry-failure'||only.retry==='sleep-timeout')&&
    typeof only.terminalStatus==='string'&&['canceled','privilege-denied','full-s4-not-verified',
      'journal-unconfirmed','unknown-after-charge','rejected','accepted-pending-confirmation'].includes(only.terminalStatus)
    ?only.terminalStatus:null
  const triggered=calls.length>0||screen
  const missing=row.status==='记录不完整'||row.status==='恢复未确认'
  const failed=row.status==='入睡失败'
  const abnormal=failed||row.status==='异常睡眠'
  const sameAction=new Set(calls.map(c=>c.retry)).size===1
  const confirmed=!!row.ms&&!missing&&!abnormal&&sameAction&&calls.some(c=>c.accepted)&&!calls.some(c=>c.failed)
  const outcome=triggered
    ?(confirmed?'recovered':calls.some(c=>c.failed)||screen&&failed?'failed':'unverified')
    :labels.strategy==='未记录'?'unknown':'off'
  const requests=[...new Set(calls.map(c=>c.at).filter((at):at is number=>at!==null))]
  const actionAt=requests.length===1?requests[0]:screen&&display?.delayUs!=null
    ?row.start+Math.floor(display.delayUs/1000):null
  const cause=calls[0]?.retry??(screen?'entry-failure':undefined)
  return {terminal,triggered,missing,failed,abnormal,outcome,actionAt,cause,screen,mode:labels.mode}
}

// Compare the unrounded whole-session counters with the original preset.
// No 507, including an S4 handoff, proves an in-sleep action or its cause.
function entryPreset(percent:unknown,stamp:unknown,at:number){
  if(typeof percent!=='number'||!Number.isInteger(percent)||percent<5||percent>50||
     typeof stamp!=='string'||!/^[1-9][0-9]{17}$/.test(stamp)||!Number.isSafeInteger(at)||at<=0)return null
  const word=BigInt(stamp)
  const since=word-BigInt(percent)
  return Number(word%64n)===percent&&since>=116444736000000000n&&since<116444736000000000n+BigInt(at)*10000n?percent:null
}

function classicPreset(row:Session){
  const first=row.points[0]
  if(row.ms===null||row.ac||row.mixed||first?.kind!==1||first.classic!==3||first.at!==row.start||
     first.classicBudgetExecution!=='no-verified-threshold-wake'||!first.dc||first.ac!==false||
     row.points.some(p=>p.outcome||p.classic===4||p.ac===true)||
     row.points.filter(p=>p.kind===1).length!==1)return null
  return entryPreset(first.classicBudgetPreset,first.classicBudgetStamp,first.at)
}

function historicalBudget(row:Session,total:ReturnType<typeof standbyAccounting>) {
  if (!total) return null
  const segments=row.points.flatMap(p=>p.outcome&&p.outcome.end>p.outcome.at?[p.outcome]:[])
  const {budgetPreset:percent,budgetStamp:stamp}=segments[0]??{}
  if(typeof percent!=='number'||!Number.isInteger(percent)||percent<5||percent>50||
     typeof stamp!=='string'||!/^[1-9][0-9]{17}$/.test(stamp)||
     segments.some(o=>o.budgetExecution!=='statistics-only'||o.budgetStamp!==stamp||o.budgetPreset!==percent))return null
  if(entryPreset(percent,stamp,row.start)===null)return null
  const {used,full}=total.drain
  return {percent,reached:used*100>=full*percent}
}

// Legacy or sleep-only readout. Show absolute energy
// only for full, consistent DC counters with a known mWh scale. Never
// multiply a rounded Windows percentage by an assumed battery size.
export function sleepCapacity(row:Session,fullMwh?:number) {
  if(row.mixed||row.ac||row.loss===null||row.ms===null)return null
  const parts=row.points.flatMap(p=>p.outcome?.status==='entered'?[p.outcome]:[])
  if(!parts.length) {
    const starts=row.points.filter(p=>p.kind===1),ends=row.points.filter(p=>p.kind===2)
    const a=starts[0],b=ends[0]
    return starts.length===1&&ends.length===1&&a.dc&&b.dc&&a.pct>=b.pct&&b.pct>=0&&
      a.at===row.start&&b.at===row.end?{from:a.pct,to:b.pct,wh:null}:null
  }
  const full=parts[0].energy?.SleepFullEnergyCapacityAtStart
  if(!full||!Number.isSafeInteger(full)||full>=0xffffffff||parts[0].at!==row.start||parts[parts.length-1].end!==row.end)return null
  let used=0,from=0,to=0
  for(const [i,o] of parts.entries()) {
    const e=o.energy,a=e?.SleepEnergyCapacityAtStart,b=e?.SleepEnergyCapacityAtEnd
    if(e?.PowerStateAc!==false||!a||!b||!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||
      e.SleepFullEnergyCapacityAtStart!==full||e.SleepFullEnergyCapacityAtEnd!==full||
      a>full||b>a||i&&a!==to||a===b&&e.EnergyDrain!==0)return null
    if(!i)from=a
    to=b;used+=a-b
  }
  if(Math.abs(used*100/full-row.loss)>1e-6)return null
  return {from:from*100/full,to:to*100/full,wh:full===fullMwh?used/1000:null}
}

// Only after standbyAccounting and the original preset agree. These are
// Windows phase endpoints, never a timestamp for an in-sleep action.
function firstBudgetInterval(row:Session,cutoff:number) {
  for(const point of row.points){
    const o=point.outcome
    if(!o||o.end<=o.at)continue
    const e=o.energy
    if(!e)return null
    const before=e.ScreenOffEnergyCapacityAtStart,mid=e.ScreenOffEnergyCapacityAtEnd,end=e.SleepEnergyCapacityAtEnd
    if(before===undefined||mid===undefined||end===undefined||before<=cutoff)return null
    if(end>cutoff)continue
    const prep=mid<=cutoff
    const total=o.timing?.DurationInUs,off=o.timing?.ScreenOffDurationInUs
    const timed=total!==undefined&&off!==undefined&&Number.isSafeInteger(total)&&Number.isSafeInteger(off)&&
      total>0&&Math.floor(total/1000)===o.end-o.at&&off>=0&&off<total&&Math.abs(total-off-o.ms*1000)<=16000
    const span=timed?(prep?off:total-off):null
    return {phase:prep?'preparation':'sleep',before:prep?before:mid,after:prep?mid:end,cutoff,
      spanUs:span!==null&&span>0?span:null}
  }
  return null
}

export function sleepStatus(row:Session,fullMwh?:number) {
  const start=row.points.find(p=>p.kind===1)??row.points[0]
  const guard=sleepProtection(row)
  const timeline=sleepTimeline(row)
  // Keep legacy, stage-only and complete standby measurements distinct.
  // Never turn a failed screen-off interval into a successful sleep duration.
  const durationMs=row.ms===null?null:timeline.standby?timeline.spanMs:row.ms
  // A completed Windows sleep phase can still have zero HW residency.
  // Keep retry acceptance, missing counters and a measured zero independent.
  const zeroHardware=timeline.standby&&row.ms!==null&&row.ms>0&&timeline.hardwareUs===0
  const total=standbyAccounting(row)
  const budget=historicalBudget(row,total)
  const classicBudget=classicPreset(row)
  const {preEntryMWh:before,preEntryFullMWh:full,preEntryAgeUs:ageUs}=start
  // A measured pre-suspend counter, not a discharge result. The post-wake
  // percentage or current full charge can never complete this pair.
  const classicPack=classicBudget!==null&&before!==undefined&&full!==undefined&&ageUs!==undefined&&
    Number.isSafeInteger(before)&&Number.isSafeInteger(full)&&Number.isSafeInteger(ageUs)&&
    before>0&&before<=full&&full<=1000000&&ageUs>=0&&ageUs<=5000000?
    {before,full,ageUs,cutoff:before-Math.ceil(full*classicBudget/100)}:null
  // Exact integer cutoff matches the native low-exclusive comparison.
  // Never infer that a crossed preset caused the S4 transition.
  const limit=total&&budget?total.base-Math.ceil(total.drain.full*budget.percent/100):null
  const budgetInterval=budget?.reached&&limit!==null&&limit>0?firstBudgetInterval(row,limit):null
  const cutoffPercent=limit!==null&&limit>0&&total?limit*100/total.drain.full:null
  const excessPoints=budget?.reached&&total&&limit!==null&&limit>0
    ?(limit-total.end)*100/total.drain.full:null
  const drain=total?.drain??null
  const capacity=total?{
    from:total.base*100/total.drain.full,to:total.end*100/total.drain.full,
    wh:total.drain.full===fullMwh?total.drain.used/1000:null
  }:sleepCapacity(row,fullMwh)
  const energyBasis=drain?'session':row.ac||row.mixed||row.loss===null?'unknown':timeline.standby?'sleep':'estimate'
  const lossText=drain?(drain.used===0?'0.00%':drainLabel(drain)):sleepLossLabel(row)
  const game=row.game
  const path=!game?.desktop&&typeof game?.path==='string'?game.path.trim():''
  return {
    id:JSON.stringify([start.run,start.kind,start.cycle,start.at,start.outcome?.status]),
    row,guard,zeroHardware,path,capacity,drain,energyBasis,lossText,durationMs,budget,budgetInterval,classicBudget,classicPack,cutoffPercent,excessPoints,
    timeline,bluetooth:bluetoothReadback(row)
  }
}
