interface SleepEnergy {
 PowerStateAc?:boolean
 SleepEnergyCapacityAtStart?:number
 SleepEnergyCapacityAtEnd?:number
 SleepFullEnergyCapacityAtStart?:number
 SleepFullEnergyCapacityAtEnd?:number
 EnergyDrain?:number
}
export interface Outcome {at:number;end:number;ms:number;status:'entered'|'failed'|'rejected'|'timeout'|'unexpected';energy?:SleepEnergy}
export interface Point {at:number; tick:number; cycle:number; pct:number; kind:number; dc:boolean;run?:string;outcome?:Outcome;game?:{desktop?:boolean;name?:string;title?:string;path?:string}|null}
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
type Session={start:number;end:number;ms:number|null;loss:number|null;game:Point['game'];points:Point[];status:string;reason:string;ac?:boolean}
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
export function sleepLossLabel(row:Pick<Session,'loss'|'ac'>){
 if(row.ac)return '插电'
 if(row.loss===null)return '—'
 if(row.loss===0)return '无变化'
 if(row.loss<0.01)return '<0.01%'
 return Number(row.loss.toFixed(2))+'%'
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
  const ms=q?q.at-p.at:0
  const valid=q&&group.length===2&&group[0]===p&&ms>0&&ms<=604800000&&
   Number.isFinite(q.tick-p.tick)&&q.tick>p.tick&&Math.abs(ms-(q.tick-p.tick))<=30000
  const loss=valid&&p.dc===true&&q.dc===true&&Number.isInteger(p.pct)&&Number.isInteger(q.pct)&&
   p.pct>=0&&p.pct<=100&&q.pct>=0&&q.pct<=p.pct?p.pct-q.pct:null
  rows.push({start:p.at,end:q?.at??p.at,ms:valid?ms:null,loss,game:p.game,points:group,
   status:valid?'正常睡眠':'记录不完整',reason:valid?'':q?'时间或边界异常':'缺少唤醒记录'})
 }
 // Apply completed Windows intervals before later retry classifications.
 for(const p of [...receipts.values()].sort((a,b)=>Number(a.at===a.cycle)-Number(b.at===b.cycle))){
  const o=p.outcome!
  const interval=o.end>o.at
  const candidates=rows.filter(r=>r.points[0].run===p.run&&(interval
   ? r.points[0].kind===1&&!r.points.some(x=>x.kind===3)&&
     ((Math.abs(r.start-o.at)<=2000&&(!r.ms||Math.abs(r.end-o.end)<=5000))||
       (r.start>=o.at&&r.start<=o.end&&Math.abs(r.end-o.end)<=2000))
   : o.status==='failed'&&r.points.some(x=>x.outcome?.end===o.end)
     || o.end>=r.end-1000&&o.end-r.end<=5000&&
       (o.status==='unexpected'?r.ms!==null:r.status==='记录不完整')))
  let row=candidates.length===1?candidates[0]:undefined
  if(!row){
   row={start:o.at,end:o.end,ms:null,loss:null,game:null,points:[],status:'',reason:''}
   rows.push(row)
  }
  row.points.push(p)
  if(interval){row.start=o.at;row.end=o.end;row.ms=o.status==='entered'?o.ms:null}
  if(interval&&o.status==='entered'&&o.energy){
   row.ac=o.energy.PowerStateAc===true
   row.loss=sleepLoss(o.energy,row.loss)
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
 return rows.sort((a,b)=>a.start-b.start)
}
export function recentSleepPoints(data:Point[]){
 return sleepSessions(data).slice(-recentSleepLimit).flatMap(s=>s.points)
}
export function pairs(data:Point[]){
 return sleepSessions(data).flatMap(({start,end,ms,loss})=>loss===null||ms===null?[]:[{start,end,ms,loss}])
}
