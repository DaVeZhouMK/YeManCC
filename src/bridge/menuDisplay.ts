import {ref} from 'vue'
import {invoke} from './ipc'
import {captureSharedPowerPublicationPermit} from './powerLifecycleState'
import {getPolicyGame,gamePolicyKey,subscribePolicyGameStatus,subscribePolicyGameReadiness,isPolicyGameCurrent} from './gamePolicyTarget'
import {getSettingsGeneration} from './settingsRepository'
import {loadGameCustomConfig,onGameCustomConfigChanged} from './performanceSchedule'
type Choice={id:string;size:string;hz:number}
type Screen={current:string;options:Choice[];key:string;angle:number;canRotate?:boolean}
// Match GameMenuDisplay::request before comparing panel ownership. A broken
// observation is not evidence of rotation, a new panel or an external edit.
function validScreen(screen:Screen|null|undefined):screen is Screen{
 return !!screen&&typeof screen.key==='string'&&!!screen.key.trim()&&
  Number.isInteger(screen.angle)&&screen.angle>=0&&screen.angle<=3&&
  Array.isArray(screen.options)&&screen.options.every(row=>
   typeof row?.id==='string'&&!!row.id.trim()&&typeof row.size==='string'&&!!row.size.trim()&&
   Number.isSafeInteger(row.hz)&&row.hz>1)&&screen.options.some(row=>row.id===screen.current)
}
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
let readRetry:{timer:ReturnType<typeof setTimeout>;exitCurrent?:()=>boolean}|undefined
function cancelReadRetry(){
 if(readRetry)clearTimeout(readRetry.timer)
 readRetry=undefined
}
function schedule(change?:Setting,deleted=false,admit?:()=>boolean,read:'initial'|'topology'|{owner:string;operation:string}='initial'){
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
  if(typeof read==='object'&&(read.owner!==owner||read.operation!==power.operationKey))return
  const ownsTarget=()=>epoch===ticket&&isPolicyGameCurrent()&&identity()===owner
  const current=()=>power.current()&&ownsTarget()
  // A new publication can retire a read without a game or AC/DC event.
  // Only the automatic re-read may capture a fresh permit for this operation.
  const canReadAgain=()=>ownsTarget()&&captureSharedPowerPublicationPermit()?.operationKey===power.operationKey
  // The profile and panel share one retry. Never replay an edit, deletion
  // or write; recheck the live panel against the lease on the fresh read.
  const readFailed=(error:unknown):never=>{
   if(!change&&read==='initial'&&canReadAgain()&&(open||active||hasSavedChoice(exe))){
    const timer=setTimeout(()=>{
     if(ticket!==epoch)return
     readRetry=undefined
     if(canReadAgain())void schedule(undefined,false,undefined,{owner,operation:power.operationKey})
    },1000)
    readRetry={timer,exitCurrent:!game&&active&&active.base!==active.last?canReadAgain:undefined}
   }
   throw error
  }
  const entry=exe?(await loadGameCustomConfig('read-only',{requireReady:true,displayCurrent:current}).catch(readFailed)).entries[exe]:undefined
  if(!current())return readFailed(Error())
  lastProfile=profileState(entry)
  const own=!!entry&&entry.enabled!==false&&!!game?.pid&&!!game.processCreated
  const who=own?JSON.stringify([exe,game?.pid,game?.processCreated]):''
  if(deleted&&!entry&&exe)clearGame(exe)
  const scope=own?exe:''
  if(!open&&!active&&!change&&!hasSavedChoice(scope))return
  const screen=await invoke<Screen>('game.menuDisplay',power.wire).catch(readFailed)
  if(!current()||!validScreen(screen))readFailed(Error())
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
   if(result?.ok!==true)throw Error()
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
// Rotation is a direct session action, never a saved game setting. Angles are
// relative to the panel's native raster, which can itself be portrait.
export function rotationOptions(screen=menuScreen.value){
 const size=screen?.options.find(o=>o.id===screen.current)?.size.match(/^(\d+)\s*[×x]\s*(\d+)$/)
 if(!screen?.canRotate||!size||+size[1]===+size[2])return []
 const nativeWide=(+size[1]>+size[2]) !== !!(screen.angle&1)
 return [0,1,2,3].map(value=>({
  value,label:nativeWide!==!!(value&1)?'横屏':'竖屏',sub:(value*90)+'°'
 }))
}
function rotatedId(id:string,from:number,to:number){
 const match=/^(\d+)x(\d+)@(\d+)\/([0-3])$/.exec(id)
 if(!match||Number(match[4])!==from)return ''
 const [,w,h,hz]=match
 return ((from^to)&1?h+'x'+w:w+'x'+h)+'@'+hz+'/'+to
}
export async function rotateDisplay(angle:number,accept:()=>void,alive:()=>boolean){
 const screen=menuScreen.value
 if(!open||menuBusy.value||!screen||angle===screen.angle||!rotationOptions(screen).some(o=>o.value===angle))return
 const power=captureSharedPowerPublicationPermit(),owner=identity(),expected=displayedMode
 const target=rotatedId(expected,screen.angle,angle)
 if(!power||!target||!isPolicyGameCurrent())return
 const view=JSON.parse(displayed)
 if(view[0]!==owner||view[1]!==power.operationKey){refreshOpenDisplay();return}
 cancelReadRetry()
 const ticket=++epoch
 menuBusy.value=true
 let confirmed=false
 chain=chain.then(async()=>{
  if(ticket!==epoch||!alive()||!power.current()||identity()!==owner||!isPolicyGameCurrent())return
  const result=await invoke<{ok:boolean;current:string}>('game.menuDisplay',{
   ...power.wire,key:screen.key,expected,rotateTo:angle,expires:Date.now()+3000
  })
  if(!result?.ok||result.current!==target)return
  // An exit queued during the write must restore the original resolution
  // at the NEW angle. Never transfer a lease to another screen.
  if(active&&active.key===screen.key&&active.angle===screen.angle&&active.last===expected){
   const base=rotatedId(active.base,screen.angle,angle)
   active=base?{...active,angle,base,last:target}:undefined
  }
  confirmed=true
 }).catch(()=>{ /* Always reconcile the actual screen; never retry a write. */ })
 await chain
 if(ticket!==epoch)return
 menuBusy.value=false
 if(!open)return
 await schedule(undefined,false,undefined,'topology')
 if(epoch!==ticket+1||!alive())return
 if(confirmed&&menuScreen.value?.key===screen.key&&menuScreen.value.angle===angle&&displayedMode===target)accept()
 else menuError.value='旋转未确认'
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
 void chain.then(()=>{
  // A pending exit read already refreshes the list and rechecks the panel
  // before restoring. A topology-only read would cancel it and drop the lease.
  if(!open||ticket!==epoch||readRetry?.exitCurrent?.())return
  void schedule(undefined,false,undefined,'topology')
 })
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
