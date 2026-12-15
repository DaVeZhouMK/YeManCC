import {ref} from 'vue'
import {invoke} from './ipc'
import {captureSharedPowerPublicationPermit} from './powerLifecycleState'
import {getPolicyGame,gamePolicyKey,subscribePolicyGameStatus,isPolicyGameCurrent} from './gamePolicyTarget'
import {loadGameCustomConfig,onGameCustomConfigChanged} from './performanceSchedule'
type Choice={id:string;size:string;hz:number}
type Screen={current:string;options:Choice[];key:string;angle:number}
type Setting={size:string;hz:number}
type Lease={who:string;key:string;angle:number;base:string;last:string}
const empty=():Setting=>({size:'',hz:0})
const prefix='ymcc.menu.display.v1:'
const keyFor=(exe:string)=>prefix+encodeURIComponent(exe)+':'
let active:Lease|undefined,epoch=0,open=false,chain=Promise.resolve(),previous=''
export const menuScreen=ref<Screen>(),menuChoice=ref(empty()),menuBusy=ref(false),menuError=ref(''),dedicatedScreen=ref(false)
function clearGame(exe:string){
 const keys=Object.keys(localStorage).filter(k=>k.startsWith(keyFor(exe)))
 for(const k of keys)localStorage.removeItem(k)
}
function schedule(change?:Setting,deleted=false){
 const ticket=++epoch
 menuBusy.value=true
 chain=chain.then(async()=>{
  if(epoch!==ticket)return
  const power=captureSharedPowerPublicationPermit()
  if(!power||!isPolicyGameCurrent())throw Error()
  const game=getPolicyGame()
  const exe=game?gamePolicyKey(game):''
  const current=()=>epoch===ticket&&power.current()&&isPolicyGameCurrent()&&getPolicyGame()?.pid===game?.pid&&getPolicyGame()?.processCreated===game?.processCreated
  const entry=exe?(await loadGameCustomConfig('read-only',{requireReady:true,displayCurrent:current})).entries[exe]:undefined
  if(!current())return
  const own=!!entry&&entry.enabled!==false&&!!game?.pid&&!!game.processCreated
  const who=own?JSON.stringify([exe,game?.pid,game?.processCreated]):''
  if(deleted&&!entry&&exe)clearGame(exe)
  const scope=own?exe:''
  const savedKeys=Object.keys(localStorage).filter(k=>k.startsWith(keyFor(scope)))
  if(!open&&!active&&!savedKeys.length&&!change)return
  const screen=await invoke<Screen>('game.menuDisplay',power.wire)
  if(!current())return
  if(!screen?.options?.length){active=undefined;throw Error()}
  const id=keyFor(scope)+JSON.stringify([screen.key,screen.angle])
  const write=async(target:string)=>{
   if(target===screen.current)return
   if(!current()||!screen.options.some(o=>o.id===target))throw Error()
   const result=await invoke<{ok:boolean}>('game.menuDisplay',{...power.wire,key:screen.key,expected:screen.current,target,expires:Date.now()+3000})
   if(!result?.ok)throw Error()
   screen.current=target
  }
  if(active&&(active.angle!==screen.angle||active.key!==screen.key||active.last!==screen.current)){
   active=undefined
   previous=who
   if(!change){menuScreen.value=screen;menuChoice.value=empty();menuError.value='显示已变化，保持当前';return}
  }
  if(active&&active.who!==who){
   await write(active.base)
   active=undefined
  }
  if(!current())return
  const entering=previous!==who
  previous=who
  if(own&&!active)active={who,key:screen.key,angle:screen.angle,base:screen.current,last:screen.current}
  const base=screen.options.find(o=>o.id===(active?.base||screen.current))
  if(!base)throw Error()
  const choice:Setting=change??JSON.parse(localStorage.getItem(id)||'null')??empty()
  const mode=screen.options.find(o=>o.size===(choice.size||base.size)&&o.hz===(choice.hz||base.hz))
  if(change||own&&entering){
   if(!mode)throw Error()
   await write(mode.id)
   if(active)active.last=mode.id
   if(change){
    if(choice.size||choice.hz)localStorage.setItem(id,JSON.stringify(choice))
    else localStorage.removeItem(id)
   }
  }
  if(!current())return
  dedicatedScreen.value=own
  menuChoice.value=mode?.id===screen.current?choice:empty()
  menuScreen.value={...screen,current:base.id}
  menuError.value=''
 }).catch(()=>{if(ticket===epoch){menuError.value='显示模式未确认';menuScreen.value=undefined}})
 .finally(()=>{if(ticket===epoch)menuBusy.value=false})
 return chain
}
export async function chooseDisplay(next:Setting,accept:()=>void){
 if(menuBusy.value||!menuScreen.value)return
 await schedule(next)
 if(!menuError.value)accept()
}
export function showDisplay(){open=true;void schedule();return ()=>{open=false}}
export function startDisplay(){
 const off=subscribePolicyGameStatus(()=>{void schedule()})
 const stop=onGameCustomConfigChanged(config=>{
  const game=getPolicyGame()
  const exe=game&&gamePolicyKey(game)
  if(exe&&!config.entries[exe])clearGame(exe)
  if(open||active||exe&&config.entries[exe])void schedule(undefined,true)
 })
 return ()=>{++epoch;off();stop()}
}
