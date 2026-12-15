// YMCC owns discovery and observation. Decky and Y consume this singleton.
import {losslessRuntime, type LosslessRuntimeReceipt} from './api';
import {on} from './ipc';
import {getSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,onSharedPowerLifecycle,requestSharedPowerLifecycleReconcile,requestSharedPowerLifecycleScopedReadback} from './powerLifecycleState';
import {subscribePolicyGameStatus} from './gamePolicyTarget';
import type {LosslessProgramState} from './losslessProgramState';
type PowerScope = {powerGeneration:number;powerNotificationSequence:number;powerSuspendSerial:number};
type ScopedReceipt = LosslessRuntimeReceipt & PowerScope;
type RuntimeEvent = ScopedReceipt & {powerPublicationRevision:number};
const scopeOf = (power:NonNullable<ReturnType<typeof getSharedPowerLifecycle>>):PowerScope => ({
  powerGeneration:power.generation,powerNotificationSequence:power.observedNotificationSequence??0,powerSuspendSerial:power.suspendSerial??0,
});
const invalidatedObservation:LosslessRuntimeReceipt=Object.freeze({known:false,running:false,readable:false,pid:0,processCreated:'0',path:'',button:'',status:'',reason:'observation-invalidated',configRevision:0});
function hasPowerScope(value:LosslessRuntimeReceipt|null|undefined):value is ScopedReceipt {
  return !!value&&typeof value.powerGeneration==='number'&&Number.isSafeInteger(value.powerGeneration)&&value.powerGeneration>0&&
    typeof value.powerNotificationSequence==='number'&&Number.isSafeInteger(value.powerNotificationSequence)&&value.powerNotificationSequence>=0&&
    typeof value.powerSuspendSerial==='number'&&Number.isSafeInteger(value.powerSuspendSerial)&&value.powerSuspendSerial>=0;
}
function compareScope(event:PowerScope,current:PowerScope){
  if(event.powerGeneration<current.powerGeneration||event.powerNotificationSequence<current.powerNotificationSequence||
    event.powerSuspendSerial<current.powerSuspendSerial)return -1;
  return event.powerGeneration===current.powerGeneration&&event.powerNotificationSequence===current.powerNotificationSequence&&
    event.powerSuspendSerial===current.powerSuspendSerial?0:1;
}
export class LosslessStateOwner {
  private document:LosslessRuntimeReceipt|null=null;
  private flight:{work:Promise<LosslessRuntimeReceipt>;retire:()=>void;retired:()=>boolean}|null=null;
  private epoch=0;private lastObservedAt=0;
  private listeners=new Set<()=>void>();
  constructor(private detect:(retired:()=>boolean)=>Promise<LosslessRuntimeReceipt>,private canRead=()=>true){}
  get revision(){return this.epoch;}
  subscribe(cb:()=>void){this.listeners.add(cb);return ()=>{this.listeners.delete(cb);};}
  private changed(){for(const cb of [...this.listeners]){try{cb();}catch{}}}
  private storeObservation(value:LosslessRuntimeReceipt){
    const observedAt=value.observedAt??0;
    if(observedAt>0&&observedAt<this.lastObservedAt)return false;
    if(observedAt>0)this.lastObservedAt=observedAt;
    this.document=value;
    return true;
  }
  accept(value:LosslessRuntimeReceipt){if(!this.storeObservation(value))return;this.epoch++;this.changed();}
  invalidate(retire=false){
    this.epoch++;this.document=null;
    if(retire)this.retireRead();
  }
  retireRead(){
    const old=this.flight;
    this.flight=null;
    old?.retire();
  }
  async refresh():Promise<void>{
    const previous=this.document;
    const value=await this.read(true);
    if(value!==invalidatedObservation&&value!==previous&&this.document===value&&this.canRead()){
      this.epoch++;this.changed();
    }
  }
  read(refresh=false):Promise<LosslessRuntimeReceipt>{
    if(!this.canRead())return Promise.resolve(invalidatedObservation);
    if(this.document&&!refresh)return Promise.resolve(this.document);
    const prior=this.flight;
    if(prior&&refresh)return prior.work;
    if(prior)return prior.work.then(value=>!this.canRead()?invalidatedObservation:prior.retired()?value:this.document??this.read());
    const epoch=this.epoch;
    let retire!:()=>void,retiredLocally=false;
    const retired=new Promise<LosslessRuntimeReceipt>(resolve=>{retire=()=>{retiredLocally=true;resolve(invalidatedObservation);};});
    const work=Promise.race([retired,Promise.resolve().then(async()=>{
      if(retiredLocally||!this.canRead())return invalidatedObservation;
      const value=await this.detect(()=>retiredLocally);
      if(retiredLocally||!this.canRead())return invalidatedObservation;
      if(epoch===this.epoch&&value!==invalidatedObservation)this.storeObservation(value);
      return this.document??invalidatedObservation;
    })]);
    const flight={work,retire,retired:()=>retiredLocally};
    this.flight=flight;void work.finally(()=>{if(this.flight===flight)this.flight=null;}).catch(()=>{});return work;
  }
}
let consumers=0,gamePresent=false,suspended=true,resident=0;
let observedScope:PowerScope|null=null;
let observedAdmissionRevision=0;
const owner=new LosslessStateOwner(async retired=>{
  const powerAtRead=watchPowerRevision;
  const configurationAtRead=configurationRevision;
  const value=await losslessRuntime.detect();
  if(retired())return invalidatedObservation;
  if(!resident)return value.reason==='power-not-ready'?invalidatedObservation:value;
  const power=getSharedPowerLifecycle();
  if(!isSharedPowerLifecycleAdmitted(power)||!power)return invalidatedObservation;
  if(!hasPowerScope(value)){
    if(value.reason==='power-not-ready')requestSharedPowerLifecycleReconcile('lossless-detect-denied');
    return invalidatedObservation;
  }
  const order=compareScope(value,scopeOf(power));
  if(order>0&&powerAtRead===watchPowerRevision)requestSharedPowerLifecycleScopedReadback([
    value.powerGeneration,value.powerSuspendSerial,value.powerNotificationSequence,
  ]);
  if(order===0&&powerAtRead===watchPowerRevision&&configurationAtRead===configurationRevision)recoverWatch(power);
  return order===0?value:invalidatedObservation;
},canReadRuntime);
function canReadRuntime():boolean {
  // Before the resident owner mounts, direct discovery is guarded by Native.
  if(!resident)return true;
  const power=getSharedPowerLifecycle();
  return !suspended&&!!observedScope&&!!power&&isSharedPowerLifecycleAdmitted(power)&&
    (power.admissionRevision??0)===observedAdmissionRevision&&compareScope(scopeOf(power),observedScope)===0;
}
let configured='',configurationRevision=0,watchPowerRevision=0,configuring=Promise.resolve();
let watchRecoveryRevision=-1,desiredWatch='';
let watchReply:{controller:AbortController;readyConfirmed:boolean}|null=null;
let watchRetry:{timer:ReturnType<typeof setTimeout>;readyConfirmed:boolean}|null=null;
let residentStops:Array<()=>void>=[];
function cancelWatchRetry(){
  if(watchRetry!==null)clearTimeout(watchRetry.timer);
  watchRetry=null;
}
function recoverWatch(power:NonNullable<ReturnType<typeof getSharedPowerLifecycle>>){
  if(!resident||suspended||!observedScope||!isSharedPowerLifecycleAdmitted(power)||
    compareScope(scopeOf(power),observedScope)!==0||(power.admissionRevision??0)!==observedAdmissionRevision||
    (!gamePresent&&!consumers)||watchRecoveryRevision===watchPowerRevision)return;
  if(configured!==''){
    // Keep early confirmation through the current registration and its timed retry.
    if(watchRetry)watchRetry.readyConfirmed=true;
    if(watchReply)watchReply.readyConfirmed=true;
    return;
  }
  // Both fresh read paths share one recovery attempt without renewing the timer.
  watchRecoveryRevision=watchPowerRevision;
  configure(true);
}
function configure(retrying=false,readyConfirmed=false){
  const active=!suspended&&(gamePresent||consumers>0),detailed=active&&consumers>0;
  const key=String(active)+String(detailed);
  // A different desired registration owns its own bounded recovery.
  if(key!==desiredWatch){desiredWatch=key;watchRecoveryRevision=-1;}
  if(key===configured)return;
  cancelWatchRetry();configured=key;
  // Native registers interest in WebView arrival order; only the obsolete
  // reply wait is cancelled, not the already posted command.
  const ticket=++configurationRevision;
  watchReply?.controller.abort();
  // Ready can confirm this interest before its turn in the send queue.
  const reply=watchReply={controller:new AbortController(),readyConfirmed};
  configuring=configuring.catch(()=>{}).then(async()=>{
    if(ticket!==configurationRevision)return;
    const powerAtSend=watchPowerRevision;
    try { if(await losslessRuntime.watch(active,detailed,reply.controller.signal)===true)return; } catch { /* Reconcile below. */ }
    finally { if(watchReply===reply)watchReply=null; }
    if(ticket!==configurationRevision)return;
    // A merged Ready may have kept the same interest while this request was pending.
    if(watchPowerRevision!==powerAtSend){configured='';configure();return;}
    if(retrying){
      configured='';
      const power=reply.readyConfirmed&&getSharedPowerLifecycle();
      if(power)recoverWatch(power);
      return;
    }
    // Native applies desired observation interest idempotently. Keep the request
    // in the same serial queue if it or its reply did not arrive.
    const retry={readyConfirmed:reply.readyConfirmed,timer:setTimeout(()=>{
      if(watchRetry!==retry||ticket!==configurationRevision||powerAtSend!==watchPowerRevision)return;
      watchRetry=null;configured='';configure(true,retry.readyConfirmed);
    },500)};
    watchRetry=retry;
  });
}
export function startLosslessRuntimeOwner():()=>void {
  resident++;
  if(resident===1){const power=getSharedPowerLifecycle();suspended=!isSharedPowerLifecycleAdmitted(power);
  observedScope=power?scopeOf(power):null;observedAdmissionRevision=power?.admissionRevision??0;owner.invalidate(true);
  let pending:RuntimeEvent|null=null;
  let readmissionFloor=0;
  let deniedRevision:number|undefined,ambiguousRevision:number|undefined;
  let verification:{again:boolean;publication:number|undefined}|null=null;
  let lastVerificationHint=-1;
  const verifyObservation=()=>{
    const publication=getSharedPowerLifecycle()?.publicationRevision;
    const work=verification={again:false,publication};
    const run=async()=>{
      do{
        work.again=false;
        try{await owner.refresh();}catch{/* A later observation can retry the read. */}
      }while(verification===work&&work.again&&(gamePresent||consumers>0));
      if(verification===work)verification=null;
    };
    void run();
  };
  const forward=(value:RuntimeEvent)=>{
    if(value.powerPublicationRevision!==ambiguousRevision){owner.accept(value);return;}
    // Native readback can restore the exact denied stamp. Such a push cannot
    // identify which side of the denial observed it; use it only as demand.
    const hint=value.observedAt??0;
    if(hint<=lastVerificationHint||(!gamePresent&&!consumers))return;
    lastVerificationHint=hint;
    if(verification){verification.again=true;return;}
    verifyObservation();
  };
  residentStops=[()=>{verification=null;},on<RuntimeEvent>('lossless.runtime',value=>{
      if(!hasPowerScope(value)||!Number.isSafeInteger(value.powerPublicationRevision)||value.powerPublicationRevision<0)return;
      const current=getSharedPowerLifecycle(),order=current?compareScope(value,scopeOf(current)):1;
      if(order===0&&observedScope&&compareScope(value,observedScope)===0&&value.powerPublicationRevision<readmissionFloor)return;
      if(order===0&&isSharedPowerLifecycleAdmitted(current)&&!suspended&&observedScope&&
        (current?.admissionRevision??0)===observedAdmissionRevision&&compareScope(value,observedScope)===0)forward(value);
      else if(order>=0&&(!pending||compareScope(value,pending)>0||
        (compareScope(value,pending)===0&&(value.powerPublicationRevision>pending.powerPublicationRevision||
          (value.powerPublicationRevision===pending.powerPublicationRevision&&(value.observedAt??0)>=(pending.observedAt??0)))))){
        // Native can emit before this owner sees Ready, even within the same scope.
        pending=value;
        if(order>0)requestSharedPowerLifecycleScopedReadback([value.powerGeneration,value.powerSuspendSerial,value.powerNotificationSequence]);
      }
    }),
    subscribePolicyGameStatus(game=>{gamePresent=!!game;owner.invalidate();configure();}),
    onSharedPowerLifecycle(snapshot=>{
      const held=!isSharedPowerLifecycleAdmitted(snapshot),next=scopeOf(snapshot);
      // A nested Ready can supersede denial before this owner is notified.
      const admissionRevision=snapshot.admissionRevision??0;
      const sameScope=!!observedScope&&compareScope(next,observedScope)===0;
      if(!sameScope){readmissionFloor=0;deniedRevision=ambiguousRevision=undefined;}
      if(held)deniedRevision=snapshot.publicationRevision;
      else if(sameScope&&(suspended||admissionRevision!==observedAdmissionRevision)){
        readmissionFloor=Math.max(readmissionFloor,snapshot.publicationRevision??0);
        ambiguousRevision=deniedRevision===snapshot.publicationRevision?deniedRevision:undefined;
        deniedRevision=undefined;
      }
      if(held!==suspended||admissionRevision!==observedAdmissionRevision||!sameScope){
        verification=null;lastVerificationHint=-1;
        ++watchPowerRevision;suspended=held;observedScope=next;observedAdmissionRevision=admissionRevision;
        // An unchanged OFF is already a safe cleanup, even at a new boundary.
        if(watchRetry!==null||(watchReply!==null&&!held&&(gamePresent||consumers>0))){cancelWatchRetry();configured='';}
        owner.invalidate(true);configure();
      }else if(!held&&verification&&verification.publication!==snapshot.publicationRevision){
        // A new Ready can satisfy the outstanding verification on its own.
        verification=null;
        owner.retireRead();
        if(gamePresent||consumers>0)verifyObservation();
      }
      if(pending){
        const order=compareScope(pending,next);
        if(order<0)pending=null;
        else if(order===0&&!held){
          const value=pending;pending=null;
          if(value.powerPublicationRevision>=readmissionFloor)forward(value);
        }
      }
    },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck:recoverWatch})];
  requestSharedPowerLifecycleReconcile('lossless-runtime-owner');
  configure();}
  let stopped=false;
  return ()=>{if(stopped)return;stopped=true;if(--resident)return;++watchPowerRevision;for(const stop of residentStops)stop();residentStops=[];gamePresent=false;suspended=true;observedScope=null;owner.invalidate(true);configure();};
}
export function retainLosslessObservation():()=>void {
  consumers++;owner.invalidate();configure();let ended=false;
  return ()=>{if(ended)return;ended=true;consumers=Math.max(0,consumers-1);configure();};
}
export async function readLosslessRuntime():Promise<LosslessRuntimeReceipt> {
  const powerRevision=watchPowerRevision, hadResident=resident>0;
  const value=await owner.read();
  // All consumers, including direct profile/runtime reads, share this fence.
  // Neither a cached Promise nor same-scope readmission renews an old receipt.
  return powerRevision===watchPowerRevision&&hadResident===(resident>0)&&canReadRuntime()
    ?value:invalidatedObservation;
}
// All consumers reuse the same YMCC observation; never interpret UIA/config as liveness.
export async function readLosslessProgram():Promise<LosslessProgramState> {
  const powerRevision=watchPowerRevision, hadResident=resident>0;
  const value=await readLosslessRuntime();
  // Cached reads also cross an await before reaching the program consumer.
  if(powerRevision!==watchPowerRevision||hadResident!==(resident>0)||!canReadRuntime())
    return {known:false,running:false};
  return {known:value.known,running:value.known&&value.running};
}
export const losslessRuntimeRevision=()=>owner.revision;
export const invalidateLosslessRuntime=()=>owner.invalidate();
export const subscribeLosslessRuntime=(listener:()=>void)=>owner.subscribe(listener);
