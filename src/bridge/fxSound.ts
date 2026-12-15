// One YMCC owner. Reads never open FxSound UI or write configuration. The
// sidebar retains observation only while visible; its close does not undo ON.
import {invoke} from './ipc';
import type {MouseBootContext} from './gameproc';
import {captureSharedPowerPublicationPermit,confirmSharedPowerPublication,onSharedPowerLifecycle} from './powerLifecycleState';
type FxSoundPermit=NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
export interface FxSoundState {known:boolean;installed:boolean;running:boolean;enabled:boolean;selected:boolean;preset:string;output:string;reason:string;}
export interface FxSoundResult {ok:boolean;copied:boolean;reused:boolean;repaired:boolean;reason:string;state:FxSoundState;applicationPending?:true;}
export const unknownFxSound=():FxSoundState=>({known:false,installed:false,running:false,enabled:false,selected:false,preset:'',output:'',reason:''});
type ObservationPower={capture():FxSoundPermit|null; subscribe(change:()=>void):()=>void; confirm?(permit:FxSoundPermit):Promise<boolean>};
export class FxSoundOwner {
  private value=unknownFxSound();private valuePermit:FxSoundPermit|undefined;
  private flight:{task:Promise<FxSoundState>;epoch:number;permit:FxSoundPermit|undefined}|null=null;
  private busy=false;private epoch=0;
  private observation:{key:string}|null=null;private stopPower:(()=>void)|undefined;
  private timer:ReturnType<typeof setTimeout>|null=null;private listeners=new Set<()=>void>();
  // Wrap browser timer functions to preserve their Window receiver.
  constructor(private api:{read:(permit?:FxSoundPermit)=>Promise<FxSoundState>;set:(enabled:boolean,expectedGeneration?:number,bootContext?:MouseBootContext,permit?:FxSoundPermit)=>Promise<FxSoundResult>},
    private schedule:(action:()=>void,delay:number)=>ReturnType<typeof setTimeout>=(action,delay)=>setTimeout(action,delay),
    private cancel:(timer:ReturnType<typeof setTimeout>)=>void=timer=>clearTimeout(timer),private power?:ObservationPower){}
  private accept(value:FxSoundState,permit?:FxSoundPermit){
    const changed=JSON.stringify(value)!==JSON.stringify(this.value);
    // Equal values on different publications still have distinct provenance.
    if(!changed&&this.samePublication(this.valuePermit,permit))return this.value;
    const observed={...value};
    this.valuePermit=permit;this.value=observed;
    if(changed)for(const listener of this.listeners){try{listener();}catch{/* Presentation cannot change the native receipt. */}}
    return observed;
  }
  private samePublication(a?:FxSoundPermit,b?:FxSoundPermit){
    return a?.operationKey===b?.operationKey&&a?.wire.powerPublicationRevision===b?.wire.powerPublicationRevision;
  }
  // The sidebar may hold an already resolved audio read across other IO.
  // Retest that exact fact before exposing or using it as action admission.
  observationCurrent(value:FxSoundState){
    return value===this.value&&(!this.power||this.valuePermit?.current()===true);
  }
  read(){
    const permit=this.power?.capture();
    return permit===null?Promise.resolve(unknownFxSound()):this.readOriginal(this.epoch,permit);
  }
  private readOriginal(epoch:number,permit?:FxSoundPermit):Promise<FxSoundState>{
    const current=()=>epoch===this.epoch&&permit?.current()!==false;
    if(!current())return Promise.resolve(unknownFxSound());
    const flight=this.flight;
    if(flight){
      if(flight.epoch===epoch&&this.samePublication(flight.permit,permit))return flight.task;
      // Keep one Native read in flight. Once it retires, this demand may only
      // start a read under its original grant, never the next Ready's grant.
      return flight.task.then(()=>this.readOriginal(epoch,permit));
    }
    if(this.busy)return Promise.resolve(this.samePublication(this.valuePermit,permit)&&this.valuePermit?.current()!==false?this.value:unknownFxSound());
    const finish=async(value:FxSoundState)=>{
      if(!current())return unknownFxSound();
      if (value.known && !await this.confirmPower(permit)) {
        if (current()) this.accept(unknownFxSound());
        return unknownFxSound();
      }
      if(!current())return unknownFxSound();
      const observed=this.accept(value,permit);
      return current()?observed:unknownFxSound();
    };
    const task=this.api.read(permit).then(finish,()=>finish(unknownFxSound()));
    this.flight={task,epoch,permit};
    const clear=()=>{if(this.flight?.task===task)this.flight=null;};
    void task.then(clear,clear);
    return task;
  }
  private async confirmPower(permit?: FxSoundPermit): Promise<boolean> {
    if (!permit) return true;
    if (!permit.current()) return false;
    try {
      const confirm = this.power?.confirm;
      return (!confirm || await confirm(permit)) && permit.current();
    } catch { return false; }
  }
  async setEnabled(enabled:boolean,expectedGeneration?:number,bootContext?:MouseBootContext,permit?:FxSoundPermit) {
    if(this.busy)throw Error('音质开关正在处理');
    this.busy=true;
    this.epoch++;
    try {
      const result = await this.api.set(enabled,expectedGeneration,bootContext,permit);
      if (!await this.confirmPower(permit) || permit?.current() === false) {
        const state = unknownFxSound();
        // Drop the cached observation if the confirmation itself was unavailable.
        this.accept(state);
        return {...result, state, applicationPending:true, reason:result.ok?'音质优化操作已完成，当前应用状态待确认':result.reason};
      }
      this.accept(result.state,permit);
      return result;
    } finally { this.busy=false; }
  }
  retain(listener:()=>void){
    const first=!this.listeners.size;
    this.listeners.add(listener);
    if(first){this.reconcileObservation();this.stopPower=this.power?.subscribe(()=>this.reconcileObservation());}
    let ended=false;
    return ()=>{if(ended)return;ended=true;this.listeners.delete(listener);if(!this.listeners.size){
      this.stopPower?.();this.stopPower=undefined;this.retireObservation();this.epoch++;
    }};
  }
  private retireObservation(){
    this.observation=null;
    if(this.timer!==null)this.cancel(this.timer);
    this.timer=null;
  }
  private reconcileObservation(){
    if(!this.listeners.size)return;
    const permit=this.power?.capture();
    if(permit===null){this.retireObservation();return;}
    const key=permit?.operationKey??'';
    if(this.observation?.key===key)return;
    this.retireObservation();
    const observation=this.observation={key};
    this.tick(observation);
  }
  // Publication-only changes fence receipts without increasing the existing
  // cadence. A new Ready operation gets one fresh observation after the old IO.
  private tick(observation:{key:string}){
    const permit=this.power?.capture();
    if(permit===null||(permit?.operationKey??'')!==observation.key){this.reconcileObservation();return;}
    const settled=()=>{
      if(observation!==this.observation||!this.listeners.size)return;
      const live=this.power?.capture();
      if(live===null||(live?.operationKey??'')!==observation.key){this.reconcileObservation();return;}
      if(this.timer===null)this.timer=this.schedule(()=>{
        if(observation!==this.observation)return;
        this.timer=null;this.tick(observation);
      },1500);
    };
    void this.readOriginal(this.epoch,permit).then(settled,settled);
  }
}
export const fxSound=new FxSoundOwner({read:permit=>{
  if(!permit?.current())return Promise.resolve(unknownFxSound());
  return invoke<FxSoundState>('fxsound.getState',permit.wire,{timeoutMs:4000});
},set:async(enabled,expectedGeneration,bootContext,permit)=>{
  if(!permit?.current())throw Error('FXSOUND_POWER_NOT_READY');
  return invoke<FxSoundResult>('fxsound.setEnabled',{enabled,...permit.wire,...(expectedGeneration===undefined?{}:{expectedGeneration}),...(bootContext===undefined?{}:{bootContext})},{timeoutMs:40000});
}},undefined,undefined,{capture:captureSharedPowerPublicationPermit,confirm:confirmSharedPowerPublication,subscribe:change=>onSharedPowerLifecycle(change,{
  observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck:change,
})});
