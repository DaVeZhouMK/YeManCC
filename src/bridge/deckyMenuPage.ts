import {invoke} from './ipc'
import {captureSharedPowerPublicationPermit,onSharedPowerLifecycle} from './powerLifecycleState'
import type {MirrorRequest} from './deckyMirrorRelay'
import {projectQuickMenu} from './deckyQuickMenu'
import {projectMonitorMenu} from './deckyMonitorMenu'
import {projectRumbleMenu} from './deckyRumbleMenu'
import {projectMusicMenu} from './deckyMusicMenu'

type Kind='rumbleMenu'|'quick'|'monitorMenu'|'musicMenu'
type Option={value:string|number;label:string}
export type MenuRow={
 id:string;label:string;disabled?:boolean;value?:string|number|boolean;appIcon?:string
 options?:readonly Option[];min?:number;max?:number;step?:number
}
export type MenuScope={
 power:NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>
 current:()=>boolean;signal:AbortSignal;peer:MirrorRequest
}
export type MenuView={
 rows:MenuRow[];track?:string;steam?:boolean;notice?:string;defaults?:object
 act:(key:string,value:unknown)=>Promise<{close?:boolean;notice?:string}|void>
 observe?:(refresh:()=>void)=>()=>void
}

// One owner per mounted page. Only the command map captured by YMCC for
// this exact view can be invoked. No executable, PID or settings document
// from the renderer is ever used as an action target.
export function createMenuPages(ready:()=>boolean){
 type Owner={
  id:string;seq:number;revision:number;scope:MenuScope;abort:AbortController
  pane:string;view?:MenuView;working:boolean;stop?:()=>void;stopPower?:()=>void
 }
 const live=new Map<Kind,Owner>()
 function retire(kind:Kind){
  const owner=live.get(kind)
  live.delete(kind)
  owner?.abort.abort();owner?.stop?.();owner?.stopPower?.()
 }
 function publish(kind:Kind,o:Owner,extra:Record<string,unknown>={}){
  if(live.get(kind)!==o)return
  const {connection,runId}=o.scope.peer
  const view=o.view
  void invoke('deckySidebar.mirrorReply',{connection,message:{type:'ymcc-controls',kind,runId,
   clientId:o.id,seq:o.seq,revision:++o.revision,ok:!!view,pane:o.pane,rows:view?.rows,
   steam:view?.steam,track:view?.track,defaults:view?.defaults,notice:view?.notice,...extra}},{timeoutMs:3000}).catch(()=>{})
 }
 async function read(kind:Kind,o:Owner,notice=''){
  if(!o.scope.current())return
  if(o.working)return
  o.working=true
  o.stop?.();o.stop=undefined;o.view=undefined
  try{
   const view=await (kind==='quick'?projectQuickMenu(o.scope,o.pane):
    kind==='musicMenu'?projectMusicMenu(o.scope):kind==='rumbleMenu'?projectRumbleMenu(o.scope):projectMonitorMenu(o.scope))
   if(!o.scope.current())return
   o.view=view
   o.stop=view.observe?.(()=>{if(o.view===view)void read(kind,o)})
   publish(kind,o,notice?{notice}:{})
  }catch{publish(kind,o,{error:notice||'读取未确认，请重试'})}
  finally{o.working=false}
 }
 async function handle(kind:Kind,e:MirrorRequest,id:string,seq:number){
  const {op,at,revision,field,value,pane}=e.request
  const o=live.get(kind)
  if(op==='close'){if(o?.id===id&&seq>o.seq)retire(kind);return}
  if(typeof at!=='number'||!Number.isFinite(at)||Math.abs(Date.now()-at)>5000)return
  if(op==='open'){
   if(o?.id===id&&seq<=o.seq)return
   const power=captureSharedPowerPublicationPermit()
   if(!ready()||!power?.current()){
    void invoke('deckySidebar.mirrorReply',{connection:e.connection,message:{type:'ymcc-controls',kind,
     runId:e.runId,clientId:id,seq,revision:1,ok:false,error:'等待 YMCC 就绪'}},{timeoutMs:3000}).catch(()=>{})
    return
   }
   retire(kind)
   const abort=new AbortController()
   const current=()=>!abort.signal.aborted&&ready()&&power.current()
   const owner:Owner={id,seq,scope:{current,signal:abort.signal,power,peer:e},abort,
    revision:0,pane:'',working:false}
   live.set(kind,owner)
   owner.stopPower=onSharedPowerLifecycle(()=>{
    if(!current()&&live.get(kind)===owner){
     owner.view=undefined;publish(kind,owner,{error:'电源状态已变化，请重新读取'});retire(kind)
    }
   },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true})
   if(live.get(kind)!==owner){owner.stopPower();return}
   return read(kind,owner)
  }
  if(!o||o.id!==id||seq<=o.seq||!o.scope.current())return
  // An external settings update can be reading when A is pressed. Deliver
  // that read to the new sequence, never replay the stale gesture.
  if(o.working){if(!o.view)o.seq=seq;return}
  o.seq=seq
  const view=o.view
  if(!view||o.revision!==revision){
   publish(kind,o,{notice:'菜单已变化，请重新选择'});return
  }
  if(op==='pane'&&kind==='quick'&&(pane===''||pane==='capture'||pane==='lossless')){
   o.pane=pane
   return read(kind,o)
  }
  const row=view.rows.find(row=>row.id===field)
  if(op!=='choose'||!row||row.disabled||
     (row.options&&!row.options.some(item=>item.value===value))||
     (typeof row.value==='boolean'&&typeof value!=='boolean')||
     (row.min!==undefined&&(typeof value!=='number'||!Number.isInteger(value)||value<row.min||
      value>(row.max??row.min)||(value-row.min)%(row.step??1)!==0))){
   publish(kind,o,{notice:'选项无效，请重新选择'});return
  }
  o.working=true
  let notice=''
  try{
   const result=await view.act(row.id,value)
   if(!o.scope.current())return
   if(result&&result.close){publish(kind,o,{close:true});retire(kind);return}
   if(row.id==='saveLossless')o.pane=''
   notice=result&&result.notice||''
  }catch{
   notice='操作未确认，请核对当前状态后重试'
  }finally{o.working=false}
  await read(kind,o,notice)
 }
 return {handle,dispose(){retire('quick');retire('monitorMenu');retire('musicMenu');retire('rumbleMenu')}}
}
