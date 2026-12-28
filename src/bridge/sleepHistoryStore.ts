import { invoke,on } from './ipc'
import { onSharedPowerLifecycle,isSharedPowerLifecycleAdmitted } from './powerLifecycleState'
import { shallowRef,watch } from 'vue'
import { topMonitorData } from './topmon'
import { monitorPercent,recentSleepPoints,outcomePoints,type Outcome,type Point } from './sleepBattery'
export const sleepHistoryPoints=shallowRef<Point[]>([])
export const sleepHistoryUpdatedAt=shallowRef(0)
const storageKey='ymcc.sleep-history.v1'
type History={enabled:boolean;points:Point[]}
let lane=Promise.resolve()
let pending:Promise<History>|undefined
let lastReadFailed=false
export function ensureSleepHistory(){
 if(pending)return pending
 if(!lastReadFailed&&sleepHistoryUpdatedAt.value)return Promise.resolve({enabled:recording,points:sleepHistoryPoints.value})
 return readSleepHistory()
}
let boot=true
let recording=true
export function readSleepHistory():Promise<History>{
 const task=lane.then(async()=>{
  let saved:History={enabled:true,points:sleepHistoryPoints.value}
  if(!saved.points.length)try{
   const cached=JSON.parse(localStorage.getItem(storageKey)||'null')
   if(typeof cached?.enabled==='boolean'&&Array.isArray(cached.points))saved=cached
  }catch{ /* corrupt history has no authority over battery state */ }
  const receipt=await invoke<History&{run:string;outcomes?:Outcome[]}>('power.sleepBatteryHistory',boot?{enabled:true}:{})
  if(!receipt?.run||!Array.isArray(receipt.points))throw Error('battery history unavailable')
  boot=false
  recording=receipt.enabled
  const now=Date.now()
  const points=recentSleepPoints(saved.points.filter(p=>p&&typeof p.run==='string'&&p.run&&p.run!==receipt.run)
   .concat(receipt.points.map(p=>({...p,run:receipt.run})))
   .concat(outcomePoints(receipt.outcomes??[],receipt.run))
   .filter(p=>p.at<=now&&p.at>0&&(p.kind===1||p.kind===2||(p.kind===3&&p.outcome?.end===p.cycle))&&Number.isFinite(p.tick)&&Number.isInteger(p.pct)&&p.pct>=-1&&p.pct<=100)
  )
  const state={enabled:receipt.enabled,points}
  const encoded=JSON.stringify(state)
  sleepHistoryPoints.value=points
  sleepHistoryUpdatedAt.value=now
  try{
   if(encoded!==localStorage.getItem(storageKey))localStorage.setItem(storageKey,encoded)
  }catch{ /* A full or disabled cache must not hide the native readings. */ }
  return state
 })
 pending=task
 const settled=(failed:boolean)=>{
  if(pending===task){pending=undefined;lastReadFailed=failed}
 }
 lane=task.then(()=>settled(false),()=>settled(true))
 return task
}
export function startSleepHistory(){
 let cycle=-1, last=0,hadSample=false
 function sync(){last=performance.now();void readSleepHistory().catch(()=>{})}
 const changed=on('sleep.historyChanged',()=>{if(recording)sync()})
 const heartbeat=on('power.sourceHeartbeat',()=>{
  if(recording&&performance.now()-last>=900000)sync()
 })
 const off=onSharedPowerLifecycle(s=>{
  if(recording&&s&&isSharedPowerLifecycleAdmitted(s)&&cycle!==(s.suspendSerial??0)){
   cycle=s.suspendSerial??0
   hadSample=false
   sync()
  }
 },{observeSuspendSerial:true})
 // The recovery heartbeat is short-lived. Use the existing monitor feed
 // to sync the first usable receipt and subsequent 15-minute samples.
 const stopMonitor=watch(topMonitorData,sample=>{
  if(!recording||!sample|| (hadSample&&performance.now()-last<900000))return
  if(monitorPercent(sample,Date.now())<0)return
  hadSample=true
  sync()
 })
 if(!last)sync()
 return ()=>{changed();stopMonitor();off();heartbeat()}
}
