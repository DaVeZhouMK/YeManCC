import {ref} from 'vue'
import {invoke} from './ipc'
import {captureSharedPowerPublicationPermit} from './powerLifecycleState'
import {getPolicyGame,gamePolicyKey,subscribePolicyGameStatus,subscribePolicyGameReadiness,isPolicyGameCurrent} from './gamePolicyTarget'
import {getSettingsGeneration} from './settingsRepository'
import {loadGameCustomConfig,onGameCustomConfigChanged} from './performanceSchedule'
type Choice={id:string;size:string;hz:number}
type Screen={current:string;options:Choice[];key:string;angle:number}
type Setting={size:string;hz:number}
type Lease={who:string;key:string;angle:number;base:string;last:string}
const empty=():Setting=>({size:'',hz:0})
const prefix='ymcc.menu.display.v1:'
const keyFor=(exe:string)=>prefix+encodeURIComponent(exe)+':'
let active:Lease|undefined,epoch=0,open=0,chain=Promise.resolve(),previous=''
let displayed='',displayedMode='',acceptedTicket=0
let lastProfile=''
function profileState(entry?:{enabled:boolean}){
 return JSON.stringify([identity(),entry?.enabled??null])
}
function identity(){
 const game=getPolicyGame()
 return JSON.stringify([getSettingsGeneration(),game&&gamePolicyKey(game),game?.pid,game?.processCreated,game?.path,game?.identityGeneration])
}
function savedChoice(id:string):Setting{
 const raw=localStorage.getItem(id)
 if(!raw)return empty()
 try{
  const value=JSON.parse(raw)
  if(typeof value?.size==='string'&&Number.isSafeInteger(value.hz)&&value.hz>=0)return value
 }catch{ /* Ignore malformed preferences without deleting the user's file. */ }
 return empty()
}
export const menuScreen=ref<Screen>(),menuChoice=ref(empty()),menuBusy=ref(false),menuError=ref(''),dedicatedScreen=ref(false)
function clearGame(exe:string){
 const keys=Object.keys(localStorage).filter(k=>k.startsWith(keyFor(exe)))
 for(const k of keys)localStorage.removeItem(k)
}
function hasSavedChoice(exe:string){
 return Object.keys(localStorage).some(k=>k.startsWith(keyFor(exe)))
}
let readRetry:ReturnType<typeof setTimeout>|undefined
function cancelReadRetry(){
 if(readRetry!==undefined)clearTimeout(readRetry)
 readRetry=undefined
}
function schedule(change?:Setting,deleted=false,admit?:()=>boolean,read:'initial'|'retry'|'topology'='initial'){
 cancelReadRetry()
 const ticket=++epoch
 menuBusy.value=true
 chain=chain.then(async()=>{
  if(epoch!==ticket)return
  const power=captureSharedPowerPublicationPermit()
  if(!power||!isPolicyGameCurrent())throw Error()
  const game=getPolicyGame()
  const exe=game?gamePolicyKey(game):''
  const owner=identity()
  const current=()=>epoch===ticket&&power.current()&&isPolicyGameCurrent()&&identity()===owner
  // The profile and panel share one retry. Never replay an edit, deletion
  // or write; recheck the live panel against the lease on the fresh read.
  const readFailed=(error:unknown):never=>{
   if(!change&&read==='initial'&&current()&&(open||active||hasSavedChoice(exe))){
    readRetry=setTimeout(()=>{
     if(ticket!==epoch)return
     readRetry=undefined
     if(current())void schedule(undefined,false,undefined,'retry')
    },1000)
   }
   throw error
  }
  const entry=exe?(await loadGameCustomConfig('read-only',{requireReady:true,displayCurrent:current}).catch(readFailed)).entries[exe]:undefined
  if(!current())return
  lastProfile=profileState(entry)
  const own=!!entry&&entry.enabled!==false&&!!game?.pid&&!!game.processCreated
  const who=own?JSON.stringify([exe,game?.pid,game?.processCreated]):''
  if(deleted&&!entry&&exe)clearGame(exe)
  const scope=own?exe:''
  if(!open&&!active&&!change&&!hasSavedChoice(scope))return
  const screen=await invoke<Screen>('game.menuDisplay',power.wire).catch(readFailed)
  if(!current())return
  if(!screen?.options?.length)readFailed(Error())
  const id=keyFor(scope)+JSON.stringify([screen.key,screen.angle])
  const view=JSON.stringify([owner,power.operationKey,id])
  if(change&&view!==displayed)throw Error()
  // A Decky view may disappear or lose its peer during either awaited read.
  // Only gate a new edit. A write already accepted must still reconcile.
  if(change&&admit&&!admit())return
  const write=async(target:string)=>{
   if(target===screen.current)return
   if(!current()||!screen.options.some(o=>o.id===target))throw Error()
   const result=await invoke<{ok:boolean}>('game.menuDisplay',{...power.wire,key:screen.key,expected:screen.current,target,expires:Date.now()+3000})
   if(!result?.ok)throw Error()
   screen.current=target
  }
  // The screen key and rotation do not change when another app switches
  // resolution or refresh rate. The native expected value must still be the
  // one the user saw, not just the latest read from the same panel.
  const staleEdit=change&&screen.current!==displayedMode
  if(staleEdit||active&&((read==='topology'&&active.who!==who)||active.angle!==screen.angle||active.key!==screen.key||active.last!==screen.current)){
   active=undefined
   previous=who
   dedicatedScreen.value=own
   displayed=view
   displayedMode=screen.current
   menuScreen.value=screen;menuChoice.value=empty();menuError.value='显示已变化，保持当前';return
  }
  if(active&&active.who!==who){
   await write(active.base)
   active=undefined
  }
  if(!current())return
  if(change&&admit&&!admit())return
  const entering=previous!==who
  if(own&&!active)active={who,key:screen.key,angle:screen.angle,base:screen.current,last:screen.current}
  const base=screen.options.find(o=>o.id===(active?.base||screen.current))
  if(!base)throw Error()
  const choice:Setting=change??savedChoice(id)
  const mode=screen.options.find(o=>o.size===(choice.size||base.size)&&o.hz===(choice.hz||base.hz))
  if(change||own&&entering&&read!=='topology'){
   if(!mode&&change)throw Error()
   if(mode)await write(mode.id)
   if(active&&mode)active.last=mode.id
   if(!current())return
   if(change){
    if(choice.size||choice.hz)localStorage.setItem(id,JSON.stringify(choice))
    else localStorage.removeItem(id)
   }
  }
  if(!current())return
  previous=who
  displayed=view
  // menuScreen.current below is the baseline used by "keep current".
  // The next edit must instead match the actual post-write mode.
  displayedMode=screen.current
  if(change)acceptedTicket=ticket
  dedicatedScreen.value=own
  menuChoice.value=mode?.id===screen.current?choice:empty()
  menuScreen.value={...screen,current:base.id}
  menuError.value=''
 }).catch(()=>{if(ticket===epoch){menuError.value='显示模式未确认';menuScreen.value=undefined}})
 .finally(()=>{if(ticket===epoch)menuBusy.value=false})
 return chain
}
export async function chooseDisplay(next:Setting,accept:()=>void,admit?:()=>boolean){
 if(!open||menuBusy.value||!menuScreen.value)return
 const ticket=epoch+1
 await schedule(next,false,admit)
 if(ticket===epoch&&acceptedTicket===ticket&&!menuError.value)accept()
}
// Both the YMCC menu and the visible Decky panel use this same owner.
export function showDisplay(){
 let held=true
 ++open
 if(!menuBusy.value)void schedule()
 return ()=>{if(held){held=false;--open}}
}
export function displayFields(){
 const screen=menuScreen.value,choice=menuChoice.value
 const base=screen?.options.find(o=>o.id===screen.current)
 const sizes=[...new Set(screen?.options.filter(o=>o.hz===(choice.hz||base?.hz)).map(o=>o.size))]
 const rates=[...new Set(screen?.options.filter(o=>o.size===(choice.size||base?.size)).map(o=>o.hz))]
 return {
  sizes:[{label:'保持当前',value:''},...sizes.map(value=>({value,label:value}))],
  rates:[{label:'保持当前',value:0},...rates.map(value=>({value,label:value+' Hz'}))]
 }
}
// A topology request can leave or re-enter the single-screen list. Read
// once after pending work, without applying a saved mode or starting a retry.
export function refreshOpenDisplay(){
 if(!open)return
 const ticket=epoch
 void chain.then(()=>{if(open&&ticket===epoch)void schedule(undefined,false,undefined,'topology')})
}
export function displayRevision(){return epoch}
export function startDisplay(){
 const off=subscribePolicyGameStatus(()=>{void schedule()})
 const ready=subscribePolicyGameReadiness(current=>{
  if(!current)return
  // A hidden menu may not have acquired a lease before readiness was lost.
  const game=getPolicyGame()
  if(open||active||(game&&hasSavedChoice(gamePolicyKey(game))))void schedule()
 })
 const stop=onGameCustomConfigChanged(config=>{
  const game=getPolicyGame()
  const exe=game&&gamePolicyKey(game)
  if(exe&&!config.entries[exe])clearGame(exe)
  if(!exe||lastProfile===profileState(config.entries[exe]))return
  if(open||active||exe&&config.entries[exe])void schedule(undefined,true)
 })
 return ()=>{++epoch;cancelReadRetry();off();ready();stop()}
}
