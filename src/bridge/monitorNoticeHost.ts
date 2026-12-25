// Presentation only. Pre-own an inert surface while enabled; OFF never enables
// the persistent HUD, changes its carrier, or starts a telemetry subscription.
import { invoke, on, IpcRemoteError } from './ipc';
import { watchMouseModeState, mouseModeState } from './mouseModeState';
import { mouseModeText } from './mouseModePresentation';
import { createMouseStatusHint, MOUSE_STATUS_HINT_MS } from './mouseStatusHint';
import { registerUpdateReadyPresenter } from './updateReadyNotice';
import { onShortcutActionFeedback, type ShortcutActionFeedback } from './shortcutActionFeedback';
import { createMonitorNoticeState, noticeAppearance } from './monitorShortcutNotice';
import type { MonitorOutputPreferences } from './monitorHudModel';
import { getSharedPowerLifecycle, onSharedPowerLifecycle, requestSharedPowerLifecycleReconcile, isSharedPowerLifecycleAdmitted, sharedPowerWriteScope, sharedPowerOperationKey } from './powerLifecycleState';

const RECOVERY_POLICY=Object.freeze({
 maxAttempts:3,retryDelaysMs:Object.freeze([250,1000]),readyTimeoutMs:10000,
 resetOn:Object.freeze(['current-owner-ready','explicit-enable','new-committed-power-scope']),
 explicitFeedbackMayAdvanceScheduledAttempt:true,
});
let diagnosticHostSerial=0;
type NoticeOwner={id:number;leaseId:number;nonce:string;ready:boolean;diagnosticEpoch?:number};
type NoticeStatus={id:number;leaseId?:number;leaseProtocol?:number;nonce?:string;available:boolean;ready?:boolean;recoveryBlocked?:boolean};
type Retirement={leaseRetired:boolean;resourcesDestroyed:boolean;ownedOnly:boolean};

export function startMonitorNoticeHost(){
 let ended=false,ready=false,preferences:MonitorOutputPreferences|null=null,epoch=0,opening=false,prepareAgain=false;
 let own:NoticeOwner|null=null,earlyReady:{id:number;nonce:string}|null=null,sequence=0,pendingFeedbackId:string|null=null;
 let localFeedback:{id:string;key:string}|null=null;
 let attempts=0,retryTimer:ReturnType<typeof setTimeout>|null=null,retryRevision=0;
 let lastStatusFailed=false,statusRecheckUsed=false,wakeStatusConfirmationAvailable=false;
 let readyTimer:ReturnType<typeof setTimeout>|null=null,readyRevision=0,readyDeadline=0;
 let powerHeld=true,powerGeneration:number|null=null,committedGeneration=-1,probeOwner=false;
 let powerSuspendSerial:number|undefined,committedSuspendSerial:number|undefined,powerNotificationSequence:number|undefined;
 let powerAdmissionRevision:number|undefined;
 let finalReservationContinued=false;
 let finalReservation:{confirmed:boolean}|null=null,noticeIntent=0;
 let statusRequest:AbortController|null=null,confirmedStatusRequest:AbortController|null=null;
 let queuedStatusConfirmation=false;
 let ambiguousCreate=false,ambiguousLease=0,carrierBlocked=false,lastRetiredLease=0;
 let committedScope=0,retirementDebt:{owner:NoticeOwner;attemptedScope:number}|null=null;
 const retiring=new Map<number,Promise<boolean>>(),createRequests=new Map<number,AbortController>();
 let retirements=0,retirementFailures=0,fallbackRetirements=0,lastRetirement:Retirement|null=null;
 const theme=()=>document.documentElement.dataset.theme;
 const currentPowerAdmitted=()=>{
  if(powerHeld)return false;
  // A preceding subscriber can call this host before its own power callback runs.
  const current=getSharedPowerLifecycle();
  return current!==null&&isSharedPowerLifecycleAdmitted(current)&&!current.scopeReadbackPending&&
   current.generation===powerGeneration&&current.suspendSerial===powerSuspendSerial&&
   current.observedNotificationSequence===powerNotificationSequence&&(current.admissionRevision??0)===powerAdmissionRevision;
 };
 const desired=()=>!ended&&ready&&preferences?.popupEnabled===true&&!ambiguousCreate&&!carrierBlocked&&retiring.size===0&&currentPowerAdmitted();
 const capturePower=()=>{
  const power=getSharedPowerLifecycle(),powerScope=sharedPowerWriteScope(power),key=sharedPowerOperationKey(power);
  const powerPublicationRevision=power?.publicationRevision;
  if(!powerScope||!key||powerPublicationRevision===undefined||!Number.isSafeInteger(powerPublicationRevision)||powerPublicationRevision<0)return null;
  const current=(exact=true)=>{
   const live=getSharedPowerLifecycle();
   return sharedPowerOperationKey(live)===key&&(!exact||live?.publicationRevision===powerPublicationRevision);
  };
  return {wire:{powerScope,powerPublicationRevision},key,current,reused:power?.publicationAdmissionReused===true};
 };
 // Do not re-authorize a delayed native receipt using a newer Ready snapshot.
 function feedbackPowerCurrent(value:ShortcutActionFeedback,power:ReturnType<typeof capturePower>):boolean{
  if(value.origin!=='controller-shortcut')return !!power&&localFeedback?.id===value.id&&localFeedback.key===power.key;
  // A native broadcast cannot prove it belongs to the new local admission of the same stamp.
  if(!power||power.reused||!value.powerScope||!power.wire.powerScope.every((part,index)=>part===value.powerScope?.[index]))return false;
  const revision=value.powerPublicationRevision;
  return revision===undefined?value.actionId!=='power.tdpAdjust':revision===power.wire.powerPublicationRevision;
 }
 const diagnosticHostId=++diagnosticHostSerial,diagnosticLast=new Map<string,string>();
 let diagnosticFailures=0,firstFrameLease=0;
 const diagnosticNow=()=>typeof performance!=='undefined'?performance.now():Date.now();
 function note(stage:string,owner:NoticeOwner|null=own,extra:Record<string,string|number|boolean|null>={}){
  try{
   const row={stage,hostId:diagnosticHostId,epoch,ownerEpoch:owner?.diagnosticEpoch??null,leaseId:owner?.leaseId??null,hudId:owner?.id??null,
    attempts,maxAttempts:RECOVERY_POLICY.maxAttempts,readyTimeoutMs:RECOVERY_POLICY.readyTimeoutMs,
    powerHeld,powerGeneration,committedGeneration:committedGeneration<0?null:committedGeneration,
    enabled:preferences?.popupEnabled===true,ended,ownerReady:owner?.ready===true,ambiguousCreate,carrierBlocked,...extra};
   const message=JSON.stringify(row);if(diagnosticLast.get(stage)===message)return;
   diagnosticLast.set(stage,message); // Fixed stage set; never record nonce, notification or free-form errors.
   void invoke<{ok?:boolean}>('diagnostics.frontendTrace',{where:'monitor-notice-lifecycle',message},{timeoutMs:1000})
    .then(result=>{if(result?.ok!==true)diagnosticFailures++;}).catch(()=>{diagnosticFailures++;});
  }catch{diagnosticFailures++;}
 }
 const errorKind=(error:unknown)=>error instanceof IpcRemoteError?'remote-error':error instanceof Error&&error.message.startsWith('IPC command timed out:')?'timeout':'transport-error';
 const elapsed=(start:number)=>Math.max(0,Math.round(diagnosticNow()-start));
 const state=createMonitorNoticeState({now:Date.now,setTimer:(fn,ms)=>setTimeout(fn,ms),clearTimer:id=>clearTimeout(id as ReturnType<typeof setTimeout>),changed:value=>{if(!value){localFeedback=null;pendingFeedbackId=null;hide();}}});
 // Local notices, like Native receipts, retain the operation that produced them.
 // Appearance redraws can use new publication metadata, never a new operation.
 function acceptLocalFeedback(value:Omit<ShortcutActionFeedback,'powerGeneration'>):ShortcutActionFeedback|null{
  if(!currentPowerAdmitted())return null;
  const power=capturePower();if(!power)return null;
  const feedback={...value,powerGeneration:power.wire.powerScope[0]};
  if(!state.accept(feedback))return null;
  localFeedback={id:value.id,key:power.key};return feedback;
 }
 function hide(){if(own)void invoke('monitorNotice.hide',{hudId:own.id,nonce:own.nonce,seq:sequence},{timeoutMs:2000}).catch(()=>{});}
 function cancelRecovery(){++retryRevision;queuedStatusConfirmation=false;if(retryTimer!==null){clearTimeout(retryTimer);note('retry-cancelled');}retryTimer=null;}
 function cancelReadyWait(keepDeadline=false){++readyRevision;if(readyTimer!==null){clearTimeout(readyTimer);note('ready-wait-cancelled');}readyTimer=null;if(!keepDeadline)readyDeadline=0;}
 function resumeRetirement(){
  const debt=retirementDebt;
  if(!debt||retiring.size||debt.attemptedScope>=committedScope||ended||!ready||preferences?.popupEnabled!==true||carrierBlocked||!currentPowerAdmitted())return;
  void closeNative(debt.owner,true);
 }
 function closeNative(owner:NoticeOwner|null,resuming=false):Promise<boolean>{
  if(!owner||!Number.isSafeInteger(owner.leaseId)||owner.leaseId<1)return Promise.resolve(owner===null);
  if(owner.leaseId<=lastRetiredLease)return Promise.resolve(true);
  const existing=retiring.get(owner.leaseId);if(existing)return existing;
  // A late create completion cannot renew the budget for an uncertain lease.
  if(!resuming&&retirementDebt?.owner.leaseId===owner.leaseId)return Promise.resolve(false);
  const attemptedScope=committedScope;
  let finish:(value:boolean)=>void=()=>{};
  const pending=new Promise<boolean>(resolve=>{finish=resolve;});retiring.set(owner.leaseId,pending);
  void (async()=>{
   let confirmed=false,fallback=resuming||owner.id<1;const started=diagnosticNow();note(resuming?'retire-resumed':'close-start',owner);
   try{
    if(!resuming&&owner.id>0){let reason='none';const start=diagnosticNow();
     const result=await invoke<boolean>('monitorNotice.close',{hudId:owner.id,nonce:owner.nonce},{timeoutMs:2000}).catch(error=>{reason=errorKind(error);return false;});
     fallback=!result;note('close-result',owner,{ok:result===true,reason,elapsedMs:elapsed(start),timeoutMs:2000});}
    if(fallback)fallbackRetirements++;
    for(let attempt=0;attempt<(resuming?1:2)&&!confirmed;attempt++){
     let reason='none';const start=diagnosticNow();
     const result=await invoke<Retirement & {obsolete?:boolean}>('monitorNotice.retire',{leaseId:owner.leaseId,nonce:owner.nonce},{timeoutMs:2000}).catch(error=>{reason=errorKind(error);return null;});
     note('retire-result',owner,{retireAttempt:attempt+1,fallback,reason,elapsedMs:elapsed(start),timeoutMs:2000,
      leaseRetired:result?.leaseRetired??null,resourcesDestroyed:result?.resourcesDestroyed??null,ownedOnly:result?.ownedOnly??null,obsolete:result?.obsolete??null});
     ++retirements;lastRetirement=result;
     confirmed=result?.leaseRetired===true&&result.resourcesDestroyed===true&&result.ownedOnly===true;
    }
    if(confirmed){
     lastRetiredLease=Math.max(lastRetiredLease,owner.leaseId);
     if(ambiguousLease<=lastRetiredLease){ambiguousCreate=false;ambiguousLease=0;}
     if(retirementDebt&&retirementDebt.owner.leaseId<=lastRetiredLease)retirementDebt=null;
     createRequests.get(owner.leaseId)?.abort();
    }else{
     retirementFailures++;
     if(owner.leaseId>lastRetiredLease&&owner.leaseId>=ambiguousLease){
      ambiguousCreate=true;ambiguousLease=owner.leaseId;retirementDebt={owner,attemptedScope};
     }
    }
   }finally{
    retiring.delete(owner.leaseId);finish(confirmed);
    note(confirmed?'retire-confirmed':'retire-unconfirmed',owner,{fallback,elapsedMs:elapsed(started)});
    if(confirmed&&!own&&desired())scheduleRecovery();
    // Ready can commit while this lease still waits for its original IPCs.
    resumeRetirement();
   }
  })();
  return pending;
 }
 function retireStatus(){
  const request=statusRequest;if(!request)return;
  // Status owns no native lease. Release only the renderer wait and return its unused attempt.
  statusRequest=null;confirmedStatusRequest=null;opening=false;attempts=Math.max(0,attempts-1);request.abort();
 }
 function close(){
  ++noticeIntent;finalReservation=null;
  ++epoch;cancelRecovery();cancelReadyWait();prepareAgain=false;probeOwner=false;state.clear();
  retireStatus();
  const old=own;own=null;earlyReady=null;closeNative(old);
 }
 function continueFinalReservation(){
  if(!finalReservation?.confirmed||!desired()||attempts!==RECOVERY_POLICY.maxAttempts||finalReservationContinued)return;
  finalReservation=null;finalReservationContinued=true;--attempts;scheduleRecovery();
 }
 function scheduleRecovery(){
  if(!desired()||retryTimer!==null)return;
  if(attempts>=RECOVERY_POLICY.maxAttempts){
   note('retry-exhausted');
   if(lastStatusFailed&&!statusRecheckUsed&&wakeStatusConfirmationAvailable){
    wakeStatusConfirmationAvailable=false;
    requestSharedPowerLifecycleReconcile('monitor-notice-wake-status-failed');
   }
   return;
  }
  const revision=++retryRevision,delay=RECOVERY_POLICY.retryDelaysMs[Math.max(0,attempts-1)];
  note('retry-scheduled',own,{delayMs:delay});
  retryTimer=setTimeout(()=>{
   if(revision!==retryRevision)return;
   retryTimer=null;if(!desired())return;note('retry-fired');
   if(opening){prepareAgain=true;return;}
   void prepare();
  },delay);
 }
 function earlyReadyFor(id:number,nonce:string){return earlyReady?.nonce===nonce&&earlyReady.id===id;}
 function healthy(){
  if(!desired()||!own?.ready||own.id<1)return;
  note('healthy');attempts=0;wakeStatusConfirmationAvailable=false;probeOwner=false;cancelRecovery();cancelReadyWait();flushPendingFeedback();
 }
 function waitForReady(owner:NoticeOwner,deadline=Date.now()+RECOVERY_POLICY.readyTimeoutMs){
  cancelReadyWait();readyDeadline=deadline;const revision=readyRevision;note('ready-wait-start',owner);
  const expire=()=>{
   if(revision!==readyRevision)return;
   readyTimer=null;readyDeadline=0;if(!desired()||own!==owner||owner.ready)return;
   note('ready-timeout',owner,{timeoutMs:RECOVERY_POLICY.readyTimeoutMs});
   ++epoch;own=null;earlyReady=null;if(!pendingFeedbackId)state.clear();closeNative(owner);scheduleRecovery();
  };
  const delay=deadline-Date.now();if(delay>0)readyTimer=setTimeout(expire,delay);else expire();
 }
 function recheckExhaustedStatus():boolean{
  if(!desired()||opening||retryTimer!==null||!lastStatusFailed||attempts!==RECOVERY_POLICY.maxAttempts)return false;
  statusRecheckUsed=true;--attempts;void prepare();return true;
 }
 async function prepare(advanceScheduled=false){
  if(!desired()||own&&!probeOwner||attempts>=RECOVERY_POLICY.maxAttempts){
   note('prepare-blocked',own,{reason:ended?'ended':!preferences?.popupEnabled?'off':powerHeld?'power-held':ambiguousCreate?'ambiguous':carrierBlocked?'carrier-blocked':retiring.size?'retiring':attempts>=RECOVERY_POLICY.maxAttempts?'budget':'already-ready'});return;
  }
  if(opening){if(advanceScheduled)prepareAgain=true;return;}
  if(retryTimer!==null&&!advanceScheduled)return;
  const statusPower=capturePower();
  if(!statusPower)return;
  const confirmed=queuedStatusConfirmation;
  cancelRecovery();opening=true;lastStatusFailed=false;++attempts;const ticket=++epoch,nonce=crypto.randomUUID(),statusAbort=new AbortController();
  const notificationAtStart=powerNotificationSequence;
  const reservationScope=committedScope,reservationIntent=noticeIntent;
  statusRequest=statusAbort;
  if(confirmed)confirmedStatusRequest=statusAbort;
  let phase:'status'|'close'|'reserve'|'create'='status',retryNeeded=false,leaseId=0;const attemptStarted=diagnosticNow();note('attempt-start');
  try{
   const status=await invoke<NoticeStatus>('monitorNotice.status',{}, {timeoutMs:3000,signal:statusAbort.signal});
   if(statusAbort.signal.aborted||!desired()||ticket!==epoch)return;
   statusRequest=null;
   if(!status||status.leaseProtocol!==1||typeof status.available!=='boolean'||!Number.isSafeInteger(status.id)||status.id<0)throw Error('Invalid notice status or lease protocol');
   note('status-result',own,{ok:true,statusReady:status.ready===true,available:status.available,recoveryBlocked:status.recoveryBlocked===true});
   if(status.recoveryBlocked===true){carrierBlocked=true;note('prepare-blocked',own,{reason:'carrier-blocked'});return;}
   if(own&&status.available&&status.ready===true&&status.id===own.id&&status.nonce===own.nonce){own.ready=true;healthy();return;}
   own=null;earlyReady=null;cancelReadyWait();probeOwner=false;
   if(status.id>0){
    if(typeof status.nonce!=='string'||!status.nonce||!Number.isSafeInteger(status.leaseId)||status.leaseId!<1)throw Error('Invalid notice status owner');
    phase='close';const closed=await closeNative({id:status.id,leaseId:status.leaseId!,nonce:status.nonce,ready:status.ready===true});
    if(!closed){retryNeeded=true;return;}
   }
   if(!desired()||ticket!==epoch)return;
   if(notificationAtStart!==powerNotificationSequence||!statusPower.current(false)){retryNeeded=true;return;}
   if(!status.available){retryNeeded=true;return;}
   // Status is read-only. Bind the exact version before acquiring the lease.
   const power=capturePower();if(!power){retryNeeded=true;return;}
   phase='reserve';const reserved=await invoke<{leaseId:number;nonce:string}>('monitorNotice.reserve',{nonce,...power.wire},{timeoutMs:3000});
   if(!Number.isSafeInteger(reserved.leaseId)||reserved.leaseId<1||reserved.nonce!==nonce)throw Error('Invalid notice reservation');
   leaseId=reserved.leaseId;note('reserve-result',{id:0,leaseId,nonce,ready:false,diagnosticEpoch:ticket},{ok:true});
   // A reservation may settle after a new public observation. Retire that
   // exact lease before retrying instead of creating under the new scope.
   if(!desired()||ticket!==epoch||notificationAtStart!==powerNotificationSequence||!power.current()){
    retryNeeded=true;
    const continuation=!ended&&preferences?.popupEnabled===true&&reservationIntent===noticeIntent&&reservationScope===committedScope&&
      attempts===RECOVERY_POLICY.maxAttempts&&!finalReservationContinued?{confirmed:false}:null;
    if(continuation)finalReservation=continuation;
    const retired=closeNative({id:0,leaseId,nonce,ready:false});
    if(continuation)void retired.then(confirmed=>{
     if(finalReservation!==continuation)return;
     if(!confirmed){finalReservation=null;return;}
     // Ready and exact retirement can arrive in either order. Create has not run.
     continuation.confirmed=true;continueFinalReservation();
    });
    return;
   }
   // Register the native lease before ready can race the create response.
   own={id:0,leaseId,nonce,ready:false,diagnosticEpoch:ticket};phase='create';note('create-start');
   const abort=new AbortController();createRequests.set(leaseId,abort);
   const created=await invoke<{id:number;nonce:string}>('monitorNotice.create',{nonce,leaseId,...power.wire},{timeoutMs:10000,signal:abort.signal});
   if(!Number.isSafeInteger(created.id)||created.id<1||created.nonce!==nonce)throw Error('Invalid notice owner');
   if(!desired()||ticket!==epoch||!power.current(false)){retryNeeded=true;note('create-stale',{id:created.id,leaseId,nonce,ready:false,diagnosticEpoch:ticket},{reason:'stale-owner'});if(own?.nonce===nonce){own=null;earlyReady=null;}void closeNative({id:created.id,leaseId,nonce,ready:false,diagnosticEpoch:ticket});return;}
   own={id:created.id,leaseId,nonce,ready:earlyReadyFor(created.id,nonce),diagnosticEpoch:ticket};note('create-result',own,{ok:true});
   if(own.ready)healthy();else waitForReady(own);
  }catch(error){
   if(statusAbort.signal.aborted)return;
   if(ticket===epoch&&phase==='status')lastStatusFailed=true;
   note('attempt-error',own,{reason:errorKind(error),phase,elapsedMs:elapsed(attemptStarted)});
   // An IPC timeout does not cancel native create. Keep its uncertainty visible
   // and do not multiply surfaces while that operation lacks a native receipt.
   if(phase==='create'&&!(error instanceof IpcRemoteError)&&leaseId>lastRetiredLease){ambiguousCreate=true;ambiguousLease=leaseId;}
   // A power transition retires the request, but the posted create still owns its lease.
   const ownsCreate=phase==='create'&&own?.leaseId===leaseId&&own.nonce===nonce;
   if(ticket===epoch||ownsCreate){const old=own;own=null;earlyReady=null;cancelReadyWait();closeNative(old);retryNeeded=!ambiguousCreate;}
  }finally{
   if(!statusAbort.signal.aborted){
    if(statusRequest===statusAbort)statusRequest=null;
    const confirmed=confirmedStatusRequest===statusAbort;
    if(confirmed)confirmedStatusRequest=null;
    if(leaseId)createRequests.delete(leaseId);opening=false;const again=prepareAgain;prepareAgain=false;
    if(retryNeeded&&ticket===epoch&&!(confirmed&&phase==='status'&&recheckExhaustedStatus()))scheduleRecovery();
    if(again&&desired())void prepare(true);
   }
  }
 }
 async function send(value:ShortcutActionFeedback):Promise<boolean>{
  if(!desired()||!preferences?.popupEnabled||!own?.ready||own.id<1||value.expiresAtUnixMs<=Date.now())return false;
  const power=capturePower();if(!power)return false;
  if(!feedbackPowerCurrent(value,power)){
   if(state.inspect().current?.id===value.id)state.clear();
   note('feedback-rejected',own,{reason:'stale-power-scope'});return false;
  }
  const frame={type:'monitor-notice',protocol:1,hudId:own.id,nonce:own.nonce,seq:++sequence,expiresAt:value.expiresAtUnixMs,feedback:value,lang:document.documentElement.lang,appearance:noticeAppearance({opacity:preferences.ymcc.opacity,theme:theme()})};
  const recipient=own;
  return invoke<boolean>('monitorNotice.frame',{hudId:own.id,nonce:own.nonce,frame,...power.wire},{timeoutMs:2000}).then(result=>{
   const accepted=result===true&&own===recipient&&desired()&&power.current(value.origin==='controller-shortcut'&&value.powerPublicationRevision!==undefined);
   if(accepted&&firstFrameLease!==recipient.leaseId){firstFrameLease=recipient.leaseId;note('frame-confirmed',recipient,{ok:true});}
   return accepted;
  }).catch(()=>false);
 }
 // Retain presentation until this owner is ready; never replay an action.
 function flushPendingFeedback(){
  const value=state.inspect().current;
  if(!pendingFeedbackId||!value||value.id!==pendingFeedbackId||!desired()||!own?.ready||own.id<1)return;
  pendingFeedbackId=null;void send(value);
 }
 const offReady=on<{id:number;nonce:string}>('monitorNotice.ready',event=>{
  if(!own||own.nonce!==event.nonce){note('ready-rejected',own,{reason:'stale-owner'});return;}earlyReady=event;
  if(!own.id||own.id===event.id)note('ready-accepted',own,{hudId:event.id});else note('ready-rejected',own,{reason:'stale-owner'});
  if(!own.id||own.id===event.id){own.ready=true;if(own.id>0)healthy();}
 });
 const offClosed=on<{id:number;nonce:string}>('monitorNotice.closed',event=>{
  if(!own||own.nonce!==event.nonce||own.id>0&&own.id!==event.id){note('closed-rejected',own,{reason:'stale-owner'});return;}note('owner-lost');
  const closed=own;
  ++epoch;retireStatus();own=null;earlyReady=null;cancelReadyWait();if(!pendingFeedbackId)state.clear();
  // The window can close before Create replies. Only the exact lease receipt can retire that wait.
  if(createRequests.has(closed.leaseId))void closeNative(closed);
  scheduleRecovery();
 });
 // Reuse the automatic-mode transition gate. The notice has no dependency on
 // the metrics HUD, its templates, crosshair or selected output carrier.
 let mouseNoticeId:string|null=null;
 const mouseHint=createMouseStatusHint({setTimer:(fn,ms)=>setTimeout(fn,ms),clearTimer:id=>clearTimeout(id as ReturnType<typeof setTimeout>),emit:mode=>{
  if(!mode){
   if(mouseNoticeId&&state.inspect().current?.id===mouseNoticeId)state.clear();
   mouseNoticeId=null;return;
  }
  if(!desired())return;
  // This ambient hint must not displace a confirmed shortcut/update result.
  if(state.inspect().current)return;
  const now=Date.now(), label=mouseModeText(mode);
  const value:Omit<ShortcutActionFeedback,'powerGeneration'>={schemaVersion:1,id:'mouse-mode-'+crypto.randomUUID(),actionId:'monitor.mouseMode',origin:'monitor',state:'applied',
   title:label.title,message:label.title,occurredAtUnixMs:now,expiresAtUnixMs:now+MOUSE_STATUS_HINT_MS,
   value:{text:label.icon==='mouse'?'mouse':'gamepad'},presentation:{fullscreen:true,leftMonitor:true}};
  if(acceptLocalFeedback(value)){mouseNoticeId=value.id;pendingFeedbackId=value.id;flushPendingFeedback();if(pendingFeedbackId)void prepare(true);}
 }});
 let mouseHintPower:string|undefined;
 const observeMouseMode=()=>{
  const power=getSharedPowerLifecycle();
  const admitted=ready&&preferences?.popupEnabled===true&&currentPowerAdmitted();
  const key=admitted?sharedPowerOperationKey(power):undefined;
  if(key!==mouseHintPower||!key){mouseHintPower=key;mouseHint.accept(null,false);}
  if(!key)return;
  const state=mouseModeState.value,scope=sharedPowerWriteScope(power);
  if(!state?.noticePowerScope||!scope||!scope.every((value,index)=>value===state.noticePowerScope?.[index]))return;
  mouseHint.accept(state);
 };
 const offMouseMode=watchMouseModeState(observeMouseMode);
 const offFeedback=onShortcutActionFeedback(value=>{
  if(!desired()){note('feedback-rejected',own,{reason:ended?'ended':!preferences?.popupEnabled?'off':powerHeld?'power-held':carrierBlocked?'carrier-blocked':'ambiguous'});return;}
  if(!feedbackPowerCurrent(value,capturePower())){note('feedback-rejected',own,{reason:'stale-power-scope'});return;}
  if(!state.accept(value))return;pendingFeedbackId=value.id;flushPendingFeedback();if(pendingFeedbackId)void prepare(true);
 });
 const offUpdateReady=registerUpdateReadyPresenter(async version=>{
  if(!desired()||!own?.ready||own.id<1){void prepare(true);return false;}
  if(state.inspect().current)return false; // Don't replace a shortcut receipt.
  const now=Date.now();
  const value:Omit<ShortcutActionFeedback,'powerGeneration'>={schemaVersion:1,id:'update-ready-'+crypto.randomUUID(),actionId:'app.updateReady',origin:'updater',state:'saved',
   title:'YMCC 更新已就绪',message:'v'+version+' 已下载并校验，可前往设置 → 更新安装并重启',occurredAtUnixMs:now,expiresAtUnixMs:now+8000,
   value:{text:'v'+version},presentation:{fullscreen:true,leftMonitor:true}};
  const feedback=acceptLocalFeedback(value);if(!feedback)return false;
  const recipient=own;const delivered=await send(feedback);const accepted=delivered&&!ended&&preferences?.popupEnabled===true&&own===recipient&&state.inspect().current?.id===value.id;
  if(!accepted&&state.inspect().current?.id===value.id)state.clear();return accepted;
 });
 function holdPower(generation:number){
  powerGeneration=generation;
  if(powerHeld)return;
  powerHeld=true;++epoch;note('power-held');cancelRecovery();cancelReadyWait(true);prepareAgain=false;state.clear();observeMouseMode();retireStatus();
 }
 function resumePower(generation:number,suspendSerial:number|undefined){
  const newGeneration=generation!==committedGeneration,wasHeld=powerHeld;
  const newScope=newGeneration||(suspendSerial!==undefined&&committedSuspendSerial!==undefined&&suspendSerial>committedSuspendSerial);
  if(newScope)wakeStatusConfirmationAvailable=committedGeneration>=0;
  powerGeneration=generation;committedGeneration=generation;
  if(newGeneration||suspendSerial!==undefined)committedSuspendSerial=suspendSerial;
  if(!newScope&&!wasHeld)return;
  if(newScope){attempts=0;lastStatusFailed=statusRecheckUsed=false;finalReservationContinued=false;finalReservation=null;++committedScope;}
  const lastReadyDeadline=!newScope&&attempts>=RECOVERY_POLICY.maxAttempts?readyDeadline:0;
  powerHeld=false;note('power-committed');state.clear();cancelRecovery();cancelReadyWait();
  // A posted Create may never acknowledge. Retire its exact lease before
  // releasing that wait; a healthy, acknowledged owner is still probed below.
  if(own&&createRequests.has(own.leaseId)){
   const interrupted=own;own=null;earlyReady=null;void closeNative(interrupted);
  }
  resumeRetirement();
  if(!desired())return;
  continueFinalReservation();
  // The final acknowledged create still owns its deadline when no probe remains.
  if(lastReadyDeadline&&own&&own.id>0){if(own.ready)healthy();else waitForReady(own,lastReadyDeadline);return;}
  probeOwner=true;if(opening)prepareAgain=true;else void prepare();
 }
 let powerDelivery=0;
 const offPower=onSharedPowerLifecycle(snapshot=>{
  if(ended)return;
  const delivery=++powerDelivery;
  const current=()=>!ended&&delivery===powerDelivery;
  const suspendChanged=snapshot.suspendSerial!==powerSuspendSerial;
  const notificationChanged=snapshot.observedNotificationSequence!==powerNotificationSequence;
  const admissionRevision=snapshot.admissionRevision??0;
  const admissionRevoked=powerAdmissionRevision!==undefined&&admissionRevision!==powerAdmissionRevision;
  powerSuspendSerial=snapshot.suspendSerial;
  powerNotificationSequence=snapshot.observedNotificationSequence;
  powerAdmissionRevision=admissionRevision;
  // Ready can arrive without a separate hold publication.
  if(admissionRevoked||suspendChanged||powerGeneration!==null&&snapshot.generation!==powerGeneration)holdPower(snapshot.generation);
  if(!current())return;
  if(!isSharedPowerLifecycleAdmitted(snapshot)){holdPower(snapshot.generation);return;}
  // A new notification makes an in-flight read stale even if admission stayed Ready.
  if(notificationChanged){
   queuedStatusConfirmation=false;
   if(localFeedback&&localFeedback.id===state.inspect().current?.id&&
      localFeedback.key!==sharedPowerOperationKey(snapshot))state.clear();
  }
  const replaceStatus=notificationChanged&&statusRequest!==null;
  if(replaceStatus)retireStatus();
  // Aborting the status read can synchronously deliver a newer power state.
  if(!current())return;
  resumePower(snapshot.generation,snapshot.suspendSerial);
  observeMouseMode();
  if(replaceStatus&&current())void prepare();
 },{observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck:()=>{
  // A fresh public confirmation can repair a failed read, never an uncertain lease.
  if(!desired())return;
  if(attempts===RECOVERY_POLICY.maxAttempts-1&&retryTimer!==null){queuedStatusConfirmation=true;return;}
  if(attempts!==RECOVERY_POLICY.maxAttempts)return;
  // A confirmation may arrive before the last read has settled. Keep it with
  // that read; success or retirement cannot transfer it to a lease operation.
  if(statusRequest){confirmedStatusRequest=statusRequest;return;}
  recheckExhaustedStatus();
 }});
 requestSharedPowerLifecycleReconcile('monitor-notice-host');
 const onTheme=()=>{const value=state.inspect().current;if(value)void send(value);};
 window.addEventListener('theme:changed',onTheme);window.addEventListener('ui-settings:changed',onTheme);
 function enableNotice(){
  attempts=0;lastStatusFailed=statusRecheckUsed=wakeStatusConfirmationAvailable=false;finalReservationContinued=false;carrierBlocked=false;cancelRecovery();note('intent-on');
  resumeRetirement();
 }
 return {
  cpuAlert(alert:import('./monitorCpuAlerts').CpuAlert){
   if(!desired())return false;
   const now=Date.now(), id='cpu-alert-'+crypto.randomUUID();
   if(!acceptLocalFeedback({schemaVersion:1,id,actionId:'monitor.cpuAlert',origin:'monitor',state:'applied',
     ...alert,occurredAtUnixMs:now,expiresAtUnixMs:now+5000,presentation:{fullscreen:true,leftMonitor:true}}))return false;
   pendingFeedbackId=id;flushPendingFeedback();if(pendingFeedbackId)void prepare(true);
   return true;
  },
  ready(prefs:MonitorOutputPreferences){
   if(ended)return;
   const enable=!preferences?.popupEnabled&&prefs.popupEnabled;ready=true;preferences=prefs;observeMouseMode();
   if(enable)enableNotice();
   void prepare();
  },
  update(prefs:MonitorOutputPreferences){
   if(ended)return;
   const previous=preferences;
   const lockChanged=previous&&(previous.ymcc.dragLocked===true)!==(prefs.ymcc.dragLocked===true);
   const templateChanged=previous&&(previous.ymccTemplate??'A')!==(prefs.ymccTemplate??'A');
   preferences=prefs;observeMouseMode();
   if(!previous?.popupEnabled&&prefs.popupEnabled)enableNotice();
   if(previous?.popupEnabled&&!prefs.popupEnabled)note('intent-off');
   if(previous&&prefs.popupEnabled&&(lockChanged||templateChanged)){
    const now=Date.now(),locked=prefs.ymcc.dragLocked===true;
    const title=lockChanged?(locked?'监控拖动已锁定':'监控拖动已解锁'):'已切换到监控模板 '+(prefs.ymccTemplate??'A');
    const message=lockChanged?(locked?'鼠标和触摸均穿透。请在 YMCC → 监控 → 输出预览中解锁。':'现在可以拖动、双击切换模板。'):title;
    const value:Omit<ShortcutActionFeedback,'powerGeneration'>={schemaVersion:1,id:'monitor-'+crypto.randomUUID(),actionId:lockChanged?'monitor.dragLock':'monitor.template',origin:'monitor',state:'applied',title,message,occurredAtUnixMs:now,expiresAtUnixMs:now+4000,presentation:{fullscreen:true,leftMonitor:true}};
    acceptLocalFeedback(value);
   }
   if(!prefs.popupEnabled)close();else {if(opening)prepareAgain=true;else void prepare();const value=state.inspect().current;if(value)void send(value);}
  },
  stop(){if(ended)return;ended=true;note('stop');offUpdateReady();offFeedback();offMouseMode();mouseHint.dispose();offReady();offClosed();offPower();window.removeEventListener('theme:changed',onTheme);window.removeEventListener('ui-settings:changed',onTheme);close();state.dispose();},
  inspect:()=>({diagnostics:{failedDeliveries:diagnosticFailures},owner:own?{...own}:null,opening,enabled:preferences?.popupEnabled===true,state:state.inspect(),recovery:{policy:{...RECOVERY_POLICY,retryDelaysMs:[...RECOVERY_POLICY.retryDelaysMs],resetOn:[...RECOVERY_POLICY.resetOn]},attempts,scheduled:retryTimer!==null,readyWaitPending:readyTimer!==null,powerHeld,powerGeneration,committedGeneration,ambiguousCreate,carrierBlocked},cleanup:{pending:retiring.size,retirements,fallbackRetirements,retirementFailures,lastRetirement:lastRetirement?{...lastRetirement}:null,lastRetiredLease}})
 };
}
