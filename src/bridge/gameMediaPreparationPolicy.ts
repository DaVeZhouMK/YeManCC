import {onSharedPowerLifecycle,isSharedPowerLifecycleAdmitted} from './powerLifecycleState';
export interface MediaResumeEvent {generation?:number;source?:string;}
// Compatibility adapter for media owners: the optional legacy argument no
// longer subscribes to raw power events. All Ready facts use the shared source.
export function subscribeGameMediaResume(handler:(event:MediaResumeEvent)=>void,_subscribe?:(name:string,handler:(event:MediaResumeEvent)=>void)=>()=>void){
  let generation=0,admitted=false;
  return onSharedPowerLifecycle(state=>{
    const next=isSharedPowerLifecycleAdmitted(state);
    const notify=next&&(!admitted||generation!==state.generation);
    generation=state.generation;admitted=next;
    // Same-generation pending/unknown recovery is a new admitted edge.
    // Metadata-only publications do not replay healthy media work.
    if(notify)handler({generation,source:'shared-power-lifecycle'});
  });
}
export interface MediaPreparationSnapshot {blockedReason?:string;batterySaver?:boolean;lowBattery?:boolean;}
interface Ports {
  read:(signal:AbortSignal, own:(current:()=>boolean)=>void)=>Promise<MediaPreparationSnapshot>;
  apply:(state:{backgroundBlocked:boolean;storageBlocked:boolean;reason:string;playback30Idle:boolean}, current?:()=>boolean)=>void;
  queued:()=>number;
  enabled?:()=>boolean;
  recheck?:(storageReason:string)=>Promise<void>;
  schedule:typeof setTimeout;
  cancel:typeof clearTimeout;
}
// Events remain the fast path. One slow check exists only for retained work;
// it repairs lost game/power/progress notifications without polling an idle owner.
export class GameMediaPreparationPolicy {
  private port:Ports;
  private stopped=false;private suspended=false;private gameRunning:boolean|null=null;private snapshot:MediaPreparationSnapshot={};
  private epoch=0;private known=false;private reading:AbortController|null=null;private recovering:number|null=null;private again=false;
  private retryResumeRead=false;
  private capacityReadFailed=false;private readyRepairActive=false;private readyRepairPending=false;
  private timer:ReturnType<typeof setTimeout>|null=null;private retry:ReturnType<typeof setTimeout>|null=null;
  constructor(port:Omit<Ports,'schedule'|'cancel'>&Partial<Pick<Ports,'schedule'|'cancel'>>){this.port={schedule:(...args)=>globalThis.setTimeout(...args),cancel:(timer)=>globalThis.clearTimeout(timer),...port};this.apply();}
  private apply(current?:()=>boolean){if(!this.stopped){
    const reason=this.suspended?'media-power-transition':!this.known?'capacity-unavailable':this.snapshot.blockedReason|| (this.snapshot.batterySaver?'battery-saver':this.snapshot.lowBattery?'low-battery':this.gameRunning?'game-running':'');
    this.port.apply({backgroundBlocked:this.gameRunning===true||this.snapshot.batterySaver===true||this.snapshot.lowBattery===true,
      storageBlocked:this.suspended||!this.known||!!this.snapshot.blockedReason,reason,playback30Idle:!reason&&this.gameRunning===false},current);
  }}
  game(running:boolean){if(this.stopped||this.gameRunning===running)return;this.gameRunning=running;this.apply();}
  private current(epoch:number){return !this.stopped&&!this.suspended&&epoch===this.epoch;}
  private retirePending(cancel=abortPolicyRead){
    const read=this.reading;
    ++this.epoch;this.reading=null;this.recovering=null;this.again=this.retryResumeRead=false;
    this.capacityReadFailed=this.readyRepairActive=this.readyRepairPending=false;
    if(this.timer!==null)this.port.cancel(this.timer);if(this.retry!==null)this.port.cancel(this.retry);
    this.timer=this.retry=null;
    if(read)cancel(read);
  }
  suspend(cancel=abortPolicyRead){if(this.stopped)return;this.suspended=true;this.retirePending(cancel);this.apply();}
  resume(cancel=abortPolicyRead){if(this.stopped)return;this.suspended=false;this.retirePending(cancel);this.retryResumeRead=true;this.known=false;this.apply();this.request();}
  notificationAdvanced(cancel=abortPolicyRead){
    if(this.stopped||this.suspended)return;
    // Confirmation and repair suppression belong to the retired notice.
    this.readyRepairActive=this.readyRepairPending=false;
    const read=this.reading;
    if(!read){
      if(this.capacityReadFailed)this.request();
      return;
    }
    // Replace the in-flight read without renewing the wake or health budgets.
    this.reading=null;this.again=false;this.request();cancel(read);
  }
  readyRechecked(){
    if(this.stopped||this.suspended||this.readyRepairActive)return;
    // Keep an early confirmation until the in-flight read and its retry settle.
    if(this.reading||this.timer!==null){this.readyRepairPending=true;return;}
    if(!this.capacityReadFailed)return;
    this.readyRepairPending=false;
    this.readyRepairActive=true;this.request();
  }
  request(){
    if(this.stopped||this.suspended)return;
    if(this.reading!==null){this.again=true;return;}if(this.timer!==null)return;
    const epoch=this.epoch;
    const timer=this.port.schedule(()=>{
      if(this.timer!==timer||!this.current(epoch))return;
      this.timer=null;void this.read(epoch);
    },250);this.timer=timer;
  }
  private async read(epoch:number){
    if(!this.current(epoch))return;const read=this.reading=new AbortController();
    const current=()=>this.current(epoch)&&this.reading===read;
    let failed=false,owned=()=>true;
    try{const value=await this.port.read(read.signal,guard=>{owned=guard;});if(current()&&owned()){this.snapshot=value;this.known=true;}}
    catch{if(current()&&owned()){this.known=false;failed=true;}}
    finally{if(current()){
      if(!owned()){
        // The public view may already have advanced before the owner callback.
        // Drop the stale projection; a later admitted fact may request one repair.
        this.reading=null;this.again=false;this.capacityReadFailed=true;
        this.readyRepairActive=this.readyRepairPending=false;
        return;
      }
      const retryResumeRead=this.retryResumeRead;this.retryResumeRead=false;
      this.capacityReadFailed=failed;
      // A failed repair can use a later public confirmation, but not one
      // received while the repair itself was queued or in flight.
      this.readyRepairActive=false;
      this.apply(owned);
      if(current()){
        this.reading=null;
        if(!owned()){
          this.again=false;this.capacityReadFailed=true;this.readyRepairPending=false;
          return;
        }
        if(!failed)this.readyRepairPending=false;
        this.demand();
        // A lost wake read can leave admission closed before any work queues.
        if(this.again||failed&&retryResumeRead){this.again=false;this.request();}
        else if(failed&&this.readyRepairPending)this.readyRechecked();
      }
    }}
  }
  demand(){if(this.stopped||this.suspended)return;const retry=(this.port.enabled?.()??true)&&this.port.queued()>0;
    if(!retry&&this.retry!==null){this.port.cancel(this.retry);this.retry=null;}
    if(retry&&this.retry===null&&this.recovering===null){
      const epoch=this.epoch;
      const timer=this.port.schedule(()=>{
        if(this.retry!==timer||!this.current(epoch))return;
        this.retry=null;void this.recover(epoch);
      },20000);this.retry=timer;
    }
  }
  private async recover(epoch:number){
    if(!this.current(epoch)||this.recovering!==null||!(this.port.enabled?.()??true)||this.port.queued()<=0)return;
    this.recovering=epoch;
    try{await this.port.recheck?.(this.known?(this.snapshot.blockedReason||''):'');}catch{/* Preserve current admission on an unavailable return. */}
    finally{if(this.current(epoch)&&this.recovering===epoch){this.recovering=null;this.request();}}
  }
  stop(){if(this.stopped)return;this.stopped=true;this.retirePending();}
}
function abortPolicyRead(read:AbortController){read.abort();}
