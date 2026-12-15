import {invoke,isNativeRuntime}from '@/bridge/ipc';
import {captureSharedPowerPublicationPermit,getSharedPowerLifecycle,onSharedPowerLifecycle,requestSharedPowerLifecycleReconcile,type SharedPowerLifecycleSnapshot} from '@/bridge/powerLifecycleState';
export type GameHapticEvent='shot'|'hit'|'reload'|'collision'|'landing'|'skid';
export interface HapticPulse{event:GameHapticEvent;strength:number;durationMs:number;priority:number}
export const GAME_HAPTIC_PATTERNS:Record<GameHapticEvent,Omit<HapticPulse,'event'>>={shot:{strength:.34,durationMs:35,priority:1},hit:{strength:.52,durationMs:60,priority:2},reload:{strength:.27,durationMs:80,priority:1},collision:{strength:.85,durationMs:150,priority:3},landing:{strength:.72,durationMs:120,priority:3},skid:{strength:.18,durationMs:45,priority:0}};
interface Actuator{playEffect?:(type:string,args:{duration:number;startDelay:number;strongMagnitude:number;weakMagnitude:number})=>Promise<unknown>;reset?:()=>Promise<unknown>}
export interface HapticPad{connected:boolean;vibrationActuator?:Actuator;hapticActuators?:Actuator[];index?:number;id?:string}
export interface HapticDependencies{native:boolean;invoke:(command:string,args?:Record<string,unknown>)=>Promise<unknown>;pad:()=>HapticPad|null;now:()=>number;power?:()=>SharedPowerLifecycleSnapshot|null;observePower?:(changed:()=>void)=>()=>void;reconcilePower?:()=>void}
export interface HapticReceipt{event:GameHapticEvent;backend:'native'|'browser';strength:number;durationMs:number;accepted:boolean;time:number}
/** One event dispatcher for both games. Finite native pulses use the existing managed-device gate. */
export class GameHaptics{
 private active=false;private disposed=false;private generation=0;private lastAt=-Infinity;private lastPriority=-1;private busy:object|null=null;private nativeReady=false;private retryAt=0;private actuator:Actuator|null=null;private releasePower?:()=>void;
 private probe?:{permit:NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>; pending:Promise<void>};
 private refusedPublication?: number;
 status:'idle'|'ready'|'unavailable'='idle';receipts:HapticReceipt[]=[];
 constructor(private dependencies:HapticDependencies){}
 async start(){if(this.disposed)return;this.active=true;
  if(this.dependencies.native){this.releasePower??=this.dependencies.observePower?.(()=>{void this.refreshNativeCapability();});await this.refreshNativeCapability();}
  else{this.actuator=this.currentActuator();this.status=this.actuator?'ready':'unavailable';}
 }
 private refreshNativeCapability():Promise<void>|undefined {
  if(!this.active||this.disposed)return;
  if(this.probe?.permit.current())return this.probe.pending;
  this.probe=undefined;this.busy=null;this.nativeReady=false;this.status='idle';this.retryAt=0;
  const permit=captureSharedPowerPublicationPermit(this.dependencies.power??(()=>null));
  if(!permit)return;
  if(this.refusedPublication!==undefined &&
     permit.wire.powerPublicationRevision<=this.refusedPublication){
   this.status='unavailable';
   return;
  }
  this.refusedPublication=undefined;
  const generation=this.generation;
  const pending=Promise.resolve().then(()=>{
   if(this.probe?.permit!==permit||!permit.current())return;
   return this.dependencies.invoke('gamepad.feedbackCapabilities',{...permit.wire,requestSource:'gyro-preview'});
  }).then(value=>this.finishNativeCapability(permit,generation,!!(value as{vibrationAvailable?:boolean})?.vibrationAvailable),
           ()=>this.finishNativeCapability(permit,generation,false));
  this.probe={permit,pending};
  return pending;
 }
 private finishNativeCapability(permit:NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>,generation:number,available:boolean){
  if(!this.active||this.disposed||generation!==this.generation||this.probe?.permit!==permit||!permit.current())return;
  this.nativeReady=available;this.status=available?'ready':'unavailable';
 }
 private currentActuator(){const p=this.dependencies.pad();if(!p?.connected)return null;return p.vibrationActuator?.playEffect?p.vibrationActuator:p.hapticActuators?.find(a=>a.playEffect)||null;}
 pulse(event:GameHapticEvent,scale=1){if(!this.active||this.disposed)return;const pattern=GAME_HAPTIC_PATTERNS[event],now=this.dependencies.now();
  const permit=this.probe?.permit;
  if(this.dependencies.native&&!permit?.current()){void this.refreshNativeCapability();return;}
  if(now<this.retryAt||this.busy||now-this.lastAt<(pattern.priority>=3?35:pattern.priority===0?180:65))return;
  const strength=Math.max(0,Math.min(1,pattern.strength*scale));if(!strength)return;
  const actuator=this.dependencies.native?null:this.currentActuator();
  if(this.dependencies.native?!this.nativeReady:!actuator){if(!this.dependencies.native)this.status='unavailable';return;}
  const current=()=>{
   if(generation!==this.generation||!this.active||this.disposed)return false;
   if(!this.dependencies.native)return true;
   return permit?.current()===true;
  };
  this.lastAt=now;this.lastPriority=pattern.priority;const generation=this.generation;const busy={};this.busy=busy;
  const receipt:HapticReceipt={event,backend:this.dependencies.native?'native':'browser',strength,durationMs:pattern.durationMs,accepted:false,time:now};this.receipts.push(receipt);if(this.receipts.length>160)this.receipts.shift();
  let call:Promise<unknown>|unknown;try{call=permit?this.dependencies.invoke('gamepad.vibrate',{strength:Math.max(1,Math.round(strength*100)),durationMs:pattern.durationMs,feedbackSource:'gyro-preview',...permit.wire}):actuator!.playEffect!('dual-rumble',{duration:pattern.durationMs,startDelay:0,strongMagnitude:strength,weakMagnitude:strength*.7});}catch{if(this.busy===busy)this.busy=null;this.status='unavailable';this.retryAt=now+3000;return;}
  if(actuator)this.actuator=actuator;
  Promise.resolve(call).then(result=>{
   if(!current())return;
   const nativeResult=result as {ok?:boolean;reason?:string}|null;
   if(permit && nativeResult?.ok===false && nativeResult.reason==='power-transition'){
    this.refusedPublication=permit.wire.powerPublicationRevision;
    this.nativeReady=false;
    this.status='unavailable';
    this.dependencies.reconcilePower?.();
    return;
   }
   receipt.accepted=this.dependencies.native?!!nativeResult?.ok:result==='complete'||result==='preempted'||result===undefined;
   this.status=receipt.accepted?'ready':'unavailable';if(!receipt.accepted)this.retryAt=this.dependencies.now()+3000;
  }).catch(()=>{if(current()){this.status='unavailable';this.retryAt=this.dependencies.now()+3000;}}).finally(()=>{if(this.busy===busy)this.busy=null;});
 }
 stop(){this.active=false;this.generation++;this.lastAt=-Infinity;this.lastPriority=-1;
  this.probe=undefined;this.nativeReady=false;
  this.releasePower?.();this.releasePower=undefined;
  // Native stops the exact finite pulse even if the renderer or reply is gone.
  if(this.dependencies.native)this.busy=null;
  else{void this.actuator?.reset?.().catch(()=>{});this.actuator=null;}
 }
 dispose(){this.stop();this.disposed=true;}
}
export function createGameHaptics(pad:()=>HapticPad|null){return new GameHaptics({native:isNativeRuntime,invoke,pad,now:()=>performance.now(),power:getSharedPowerLifecycle,reconcilePower:()=>requestSharedPowerLifecycleReconcile('gyro-preview-vibration-refused'),observePower:changed=>onSharedPowerLifecycle(changed,{observeNotificationSequence:true,observePublicationRevision:true,observeSuspendSerial:true,onReadyRecheck:changed})});}
