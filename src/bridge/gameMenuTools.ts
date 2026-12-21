import {invoke} from './ipc'
import {captureSharedPowerPublicationPermit} from './powerLifecycleState'
import type {DetectedGame} from './gamedetect'
import type {MirrorPeer} from './deckyMirrorRelay'

export type RadioKind='wifi'|'bt'
export interface RadioItem {id:string;name:string;connected:boolean;paired?:boolean}
export interface RadioView {ok:boolean;recording?:boolean|null; enabled?:boolean;label?:string;cached?:boolean;items?:RadioItem[];error?:string}
export type RadioAction='state'|'list'|'power'|'connect'|'disconnect'|'pair'|'settings'
export async function menuTool(kind:RadioKind|'capture',op:string,data:Record<string,unknown>={},peer?:MirrorPeer){
 const permit=captureSharedPowerPublicationPermit()
 if(!permit)throw Error('电源状态待确认')
 const result=await invoke<RadioView>('game.menuTools',{...data,kind,op,...permit.wire,expiresAt:Date.now()+(kind==='capture'?2000:22000),
  ...(peer?{peer:{runId:peer.runId,connection:peer.connection,connectionRevision:peer.connectionRevision}}:{})},{timeoutMs:kind==='capture'?4000:24000})
 if(!permit.current()||!result?.ok)throw Error(result?.error||'操作未确认')
 return result
}
// Share ordering with Decky per radio, without blocking the other radio.
const lanes:Record<RadioKind,Promise<void>>={wifi:Promise.resolve(),bt:Promise.resolve()}
export function radioRequest(kind:RadioKind,op:RadioAction,data:Record<string,unknown>={},peer?:MirrorPeer,current=()=>true){
 const permit=captureSharedPowerPublicationPermit(),deadline=Date.now()+4000
 const task=lanes[kind].then(()=>{
  if(!permit?.current()||!current()||Date.now()>deadline)throw Error('请求已过期')
  return menuTool(kind,op,data,peer)
 })
 lanes[kind]=task.then(()=>{},()=>{})
 return task
}
// The HWND owner handles focus and timing even with the WebView hidden.
export function scheduleCapture(op:'record'|'shot',game:DetectedGame,expectedRecording:boolean|null=null,peer?:MirrorPeer){
 return menuTool('capture',op,{pid:game.pid,processCreated:game.processCreated,
  ...(op==='record'&&expectedRecording!==null?{expectedRecording}:{})},peer)
}
