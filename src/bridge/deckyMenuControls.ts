import {createMenuPages} from './deckyMenuPage'
import {registerDeckyMirrorExtension} from './deckyMirrorExtensions'
import type {MirrorPeer,MirrorRequest} from './deckyMirrorRelay'
import {invoke} from './ipc'
import {captureSharedPowerPublicationPermit} from './powerLifecycleState'
import {confirmedVolume,radioRequest,type RadioAction,type VolumeReceipt as Volume} from './gameMenuTools'
import {brightnessBusy,brightnessView,brightnessEditScope,commitBrightness,refreshBrightness,showBrightness} from './menuBrightness'

import {watch} from 'vue'
import {chooseDisplay,dedicatedScreen,displayFields,displayRevision,menuBusy,menuChoice,menuError,menuScreen,showDisplay} from './menuDisplay'

export function startDeckyMenuControls(ready:()=>boolean){
 const pages=createMenuPages(ready)
 let peer:MirrorPeer|undefined,serial=0,disposed=false
 let release:(()=>void)|undefined,active='',last=0
 let lightUpdates=false,stopLight:(()=>void)|undefined,reading=0
 let volume:Volume|undefined,lightScope:string|undefined,operation=''
 // Display choices and the gear's controls are separate views of the same
 // authenticated peer. Closing one must not invalidate the other.
 let display:{id:string;seq:number;stop:()=>void;operation:string;revision:number;editing:boolean;publish:()=>void}|undefined
 function closeDisplay(){const old=display;display=undefined;old?.stop()}
 async function screenRequest(e:MirrorRequest,id:string,seq:number){
  const {op,at,field,value,revision}=e.request
  if(op==='close'){if(display?.id===id&&seq>display.seq)closeDisplay();return}
  const power=captureSharedPowerPublicationPermit()
  const send=(data:Record<string,unknown>)=>{
   if(!disposed&&display?.id===id&&display.seq===seq&&peer?.connection===e.connection&&peer.runId===e.runId)
    void invoke('deckySidebar.mirrorReply',{connection:e.connection,message:{type:'ymcc-controls',kind:'display',runId:e.runId,clientId:id,seq,...data}},{timeoutMs:3000}).catch(()=>{})
  }
  const publish=(error='')=>{
   const owner=display
   if(!owner||owner.id!==id||owner.seq!==seq||owner.editing||menuBusy.value)return
   const permit=captureSharedPowerPublicationPermit()
   if(!ready()||!permit?.current()||!menuScreen.value){send({ok:false,error:menuError.value||'显示模式未就绪'});return}
   owner.operation=permit.operationKey;owner.revision=displayRevision()
   send({ok:true,revision:owner.revision,dedicated:dedicatedScreen.value,choice:{...menuChoice.value},...displayFields(),notice:error||menuError.value})
  }
  if(op==='open'){
   if(!ready()||!power?.current()||typeof at!=='number'||!Number.isFinite(at)||Math.abs(Date.now()-at)>5000||
      display?.id===id&&seq<=display.seq)return
   closeDisplay()
   const release=showDisplay()
   const stop=watch([menuBusy,menuScreen],()=>display?.publish(),{flush:'post'})
   display={id,seq,operation:'',revision:0,editing:false,publish,stop:()=>{stop();release()}}
   publish();return
  }
  const owner=display
  if(!owner||owner.id!==id||owner.editing||seq<=owner.seq)return
  owner.seq=seq;owner.publish=publish
  if(op!=='choose'||!ready()||!power?.current()||power.operationKey!==owner.operation||typeof at!=='number'||!Number.isFinite(at)||Math.abs(Date.now()-at)>5000||
     revision!==owner.revision||revision!==displayRevision()||menuBusy.value||!menuScreen.value||
     !(field==='size'&&typeof value==='string'&&displayFields().sizes.some(o=>o.value===value)||
       field==='hz'&&typeof value==='number'&&displayFields().rates.some(o=>o.value===value))){
   publish('显示设置已变化，请重新选择');return
  }
  owner.editing=true
  let accepted=false
  const admit=()=>display===owner&&owner.seq===seq&&!disposed&&ready()&&power.current()&&
   peer?.connection===e.connection&&peer.runId===e.runId&&peer.connectionRevision===e.connectionRevision&&
   Math.abs(Date.now()-at)<=5000
  try{await chooseDisplay({...menuChoice.value,[field]:value},()=>{accepted=true},admit)}
  finally{owner.editing=false;if(display===owner)publish(accepted?'':'显示设置已变化，请重新选择')}
 }
 function retire(){
  stopLight?.();stopLight=undefined;lightUpdates=false;reading=0
  ++serial;release?.();release=undefined;volume=undefined;lightScope=undefined;active='';last=0;operation=''
 }
 async function handle(e:MirrorRequest){
  const {request:r,connection,runId}=e
  if(!peer||peer.connection!==connection||peer.runId!==runId||!Number.isSafeInteger(e.connectionRevision)||e.connectionRevision!==peer.connectionRevision||
     r.runId!==runId||r.command!=='controls.request'||typeof r.clientId!=='string'||!r.clientId||r.clientId.length>80||
     typeof r.seq!=='number'||!Number.isSafeInteger(r.seq)||r.seq<=0)return
  const {clientId,seq,op,kind}=r
  if(kind==='quick'||kind==='monitorMenu'||kind==='musicMenu'||kind==='rumbleMenu'){
   await pages.handle(kind,e,clientId,seq)
   return
  }
  if(kind==='display'){
   try{await screenRequest(e,clientId,seq)}catch{if(display?.id===clientId)closeDisplay()}
   return
  }
  if(op==='open'&&clientId!==active){
   if(typeof r.at!=='number'||!Number.isFinite(r.at)||Math.abs(Date.now()-r.at)>5000)return
   retire();active=clientId;lightUpdates=r.lightUpdates===true
  }
  if(active!==clientId||seq<=last)return
  last=seq
  if(op==='close'){retire();return}
  const captured=serial,permit=captureSharedPowerPublicationPermit()
  const valid=()=>!disposed&&captured===serial&&active===clientId&&last===seq
  const current=()=>valid()&&ready()&&!!permit?.current()
  const reply=(data:Record<string,unknown>)=>{
   if(valid())void invoke('deckySidebar.mirrorReply',{connection,message:{type:'ymcc-controls',runId,clientId,seq,...data}},{timeoutMs:3000}).catch(()=>{})
  }
  try{
   if(!permit||!current()||typeof r.at!=='number'||!Number.isFinite(r.at)||Math.abs(Date.now()-r.at)>5000)throw Error()
   if(kind==='wifi'||kind==='bt'){
    if(!['state','power','list','settings',...(kind==='wifi'?['connect','disconnect']:['pair'])].includes(String(op))||typeof op!=='string')throw Error()
    if(op==='power'&&typeof r.enabled!=='boolean')throw Error()
    const result=await radioRequest(kind,op as RadioAction,{id:typeof r.device==='string'?r.device:'',enabled:r.enabled},e,current)
    if(!current())throw Error()
    reply({ok:true,kind,result});return
   }
   if(op!=='open'&&op!=='read'&&op!=='level')throw Error()
   const readVolume=(data={})=>invoke<Volume>('game.menuLevel',{action:'system.volume',...permit.wire,...data},{timeoutMs:3500})
   reading=seq
   let volumeTarget:{source:string;value:number}|undefined
   if(op==='level'){
    if(operation!==permit.operationKey||typeof r.value!=='number'||!Number.isInteger(r.value)||r.value<0||r.value>100)throw Error()
    if(kind==='brightness'){
     if(!lightScope||(lightUpdates&&r.lightScope!==lightScope)||brightnessEditScope()!==lightScope||brightnessView.value?.value!==r.expected)throw Error()
     lightScope=undefined
     if(await commitBrightness(r.value)!==true)throw Error()
    }else if(kind==='volume'){
     if(!confirmedVolume(volume)||volume.value!==r.expected)throw Error()
     const before=volume;volume=undefined;volumeTarget={source:before.source,value:r.value}
     const result=await readVolume({source:before.source,expected:before.value,value:r.value,expiresAt:Date.now()+2500})
     if(!confirmedVolume(result,before.source,r.value))throw Error()
    }else throw Error()
   }
   if(!current())throw Error()
   if(!release)release=showBrightness(false)
   const [v]=await Promise.all([readVolume().catch(()=>undefined),refreshBrightness()])
   if(!current())throw Error()
   if(volumeTarget&&!confirmedVolume(v,volumeTarget.source,volumeTarget.value))throw Error()
   operation=permit.operationKey;volume=confirmedVolume(v)?v:undefined;lightScope=brightnessEditScope()
   const light=brightnessView.value
   if(op==='level'&&kind==='brightness'&&(!lightScope||light?.value!==r.value))throw Error()
   // Share the existing YMCC brightness owner. Only a mounted, opted-in
   // gear receives updates. No new hardware reads or polling.
   if(lightUpdates&&!stopLight){
    stopLight=watch([brightnessBusy,brightnessView],()=>{
     if(disposed||captured!==serial||active!==clientId||reading||brightnessBusy.value||!ready())return
     const currentPower=captureSharedPowerPublicationPermit()
     if(!currentPower?.current()||currentPower.operationKey!==operation)return
     const next=brightnessEditScope(),view=brightnessView.value
     if(!next||!view||next===lightScope)return
     lightScope=next
     void invoke('deckySidebar.mirrorReply',{connection,message:{type:'ymcc-controls',runId,clientId,seq:last,
      kind:'brightness',update:true,ok:true,lightScope,brightness:view.value,dedicated:view.dedicated}},{timeoutMs:3000}).catch(()=>{})
    },{flush:'post'})
   }
   reply({ok:true,brightness:lightScope?light?.value:null,dedicated:!!light?.dedicated,lightScope,volume:volume?.value??null})
  }catch{reply({ok:false,error:'操作未确认，请刷新后重试'})}
  finally{if(captured===serial&&reading===seq)reading=0}
 }
 const unregister=registerDeckyMirrorExtension({prefix:'controls.',connected(p){
  if(p.connected===false||peer?.connection!==p.connection||peer?.runId!==p.runId||peer?.connectionRevision!==p.connectionRevision){pages.dispose();closeDisplay();retire()}
  peer=p.connected===false?undefined:p
 },request:e=>void handle(e)})
 return ()=>{disposed=true;pages.dispose();closeDisplay();retire();unregister()}
}
