import {computed,readonly,shallowReactive,inject,onActivated,onDeactivated,onMounted,ref,watch,type InjectionKey,type Ref} from 'vue';
import {invoke,on} from './ipc';
import {probeUndervolt,setUndervolt,type UvProbe,type UvSetReceipt,type UvSetResult} from './cpuctl';
import {captureSharedPowerPublicationPermit,getSharedPowerLifecycle,onSharedPowerLifecycle,requestSharedPowerLifecycleReadyConfirmation,sharedPowerOperationKey,sharedPowerPublicationKey,sharedPowerWriteScope} from './powerLifecycleState';

export interface UndervoltPreference {schema:1;enabled:boolean;value:number;vendor:string;unit:string;identity:UvProbe['identity']}
interface NativeTrial {ok:boolean;token:number;pending:boolean;remaining:number;stage:string;error:string;saved:UndervoltPreference|null;candidate?:UndervoltPreference|null;excluded:boolean}
const state=shallowReactive({capability:null as UvProbe|null,ready:false,busy:false,enabled:false,value:0,
  pending:false,remaining:0,stage:'idle',error:'',notice:'',excluded:false,saved:null as UndervoltPreference|null,
  receipt:null as UvSetReceipt|null,applicationState:'unknown' as UvSetResult['applicationState']});
export const undervoltState=readonly(state);
export const undervoltAvailable=computed(()=>!state.excluded&&state.capability?.supported===true&&state.capability.available===true);
export const undervoltLabel=computed(()=>!state.ready?'待确认':!undervoltAvailable.value?'不支持':state.enabled?'开启':'关闭');
export const undervoltPresentationAllowed:InjectionKey<Readonly<Ref<boolean>>>=Symbol('undervoltPresentationAllowed');
let initialized:Promise<void>|undefined,stopEvents:(()=>void)|undefined,noticeTimer:ReturnType<typeof setTimeout>|undefined;
let operation=0,closed=false;
let nativeTrial:NativeTrial|undefined;
let capabilityProbe:{controller:AbortController;scope:string;pending:Promise<void>;acceptRecheck:boolean;rechecked:boolean}|undefined;
let capabilityNeeded=false;
let capabilityInterrupted=false;
let capabilityRecheckScope:string|undefined;
let stopPower:(()=>void)|undefined,trialRead:{controller:AbortController;scope:string;publication:number|undefined;epoch:number;acceptRecheck:boolean;rechecked:boolean}|undefined,startupRead:AbortController|undefined,cancelTrialConfirmation:(()=>void)|undefined;
let presentationRead:{controller:AbortController;publication:number|undefined}|undefined;
let trialBegin:AbortController|undefined;
function retireTrialRead(){
 const read=trialRead,confirmation=cancelTrialConfirmation,presentation=presentationRead;
 trialRead=undefined;cancelTrialConfirmation=undefined;presentationRead=undefined;
 read?.controller.abort();confirmation?.();presentation?.controller.abort();
}
function notice(text:string){if(noticeTimer)clearTimeout(noticeTimer);state.notice=text;noticeTimer=setTimeout(()=>{state.notice='';noticeTimer=undefined;},4000);}
// Mirror the persisted v1 shape before a snapshot can populate the controls.
// The device-specific range and identity are checked after probing.
function validPreference(value:UndervoltPreference):boolean{
 return value?.schema===1&&typeof value.enabled==='boolean'&&Number.isSafeInteger(value.value)&&
  value.value>=-32768&&value.value<=0&&!!value.identity&&value.identity.vendor===value.vendor&&
  ((value.vendor==='amd'&&value.unit==='co_step')||(value.vendor==='intel'&&value.unit==='mv'));
}
function accept(snapshot:NativeTrial):boolean{
 if(closed||!snapshot||snapshot.ok!==true||typeof snapshot.pending!=='boolean'||typeof snapshot.excluded!=='boolean'||
  !Number.isSafeInteger(snapshot.token)||snapshot.token<0||!Number.isSafeInteger(snapshot.remaining)||snapshot.remaining<0||snapshot.remaining>30||
  !['idle','applying','pending','saved','failed','cancelled','suspended','interrupted','exit'].includes(snapshot.stage)||
  snapshot.pending!==(snapshot.stage==='pending')||(!snapshot.pending&&snapshot.remaining!==0)||
  (snapshot.saved!=null&&!validPreference(snapshot.saved))||
  (snapshot.pending&&snapshot.candidate!=null&&!validPreference(snapshot.candidate)))return false;
 if(nativeTrial){
  if(snapshot.token<nativeTrial.token)return false;
  if(snapshot.token===nativeTrial.token){
   // A trial may advance applying -> pending -> saved/failed, never backwards.
   if(nativeTrial.pending){
    if(snapshot.pending?snapshot.remaining>nativeTrial.remaining:!['saved','failed'].includes(snapshot.stage))return false;
   }else if(nativeTrial.stage!=='applying')return false;
  }
 }
 nativeTrial={...snapshot};
 state.pending=snapshot.pending;state.remaining=snapshot.remaining;state.stage=snapshot.stage;state.saved=snapshot.saved;state.excluded=snapshot.excluded;
 state.error=snapshot.error||'';return true;
}
function retryableProbe(){return !state.excluded&&(!state.capability||state.capability.reason==='probe_failed');}
function readCapability(signal:AbortSignal):Promise<UvProbe|undefined>{
 if(signal.aborted)return Promise.resolve(undefined);
 let retire!:()=>void;
 const retired=new Promise<undefined>(resolve=>{retire=()=>resolve(undefined);});
 signal.addEventListener('abort',retire,{once:true});
 // The helper may still be settling its read after the renderer's scope has ended.
 return Promise.race([probeUndervolt(),retired]).finally(()=>signal.removeEventListener('abort',retire));
}
function retireCapabilityProbe(){
 const retired=capabilityProbe;capabilityProbe=undefined;retired?.controller.abort();
}
async function refreshCapability(confirmationRetry=false){
 if(closed||state.excluded)return;
 capabilityNeeded=true;
 const scope=sharedPowerOperationKey(getSharedPowerLifecycle());
 if(!scope)return;
 if(capabilityProbe?.scope===scope)return capabilityProbe.pending;
 retireCapabilityProbe();
 capabilityRecheckScope=undefined;
 const retryInterrupted=capabilityInterrupted;
 capabilityInterrupted=false;
 const controller=new AbortController();
 const epoch=operation;
 const current=()=>!closed&&!controller.signal.aborted&&epoch===operation&&sharedPowerOperationKey(getSharedPowerLifecycle())===scope;
 let failed=false;
 const pending=(async()=>{
  try{
   let p:UvProbe|undefined;
   try{p=await readCapability(controller.signal);}
   catch(error){if(!retryInterrupted)throw error;}
   if(!current())return;
   if(retryInterrupted&&(!p||p.reason==='probe_failed'))p=await readCapability(controller.signal);
   if(!p||!current())return;
   capabilityNeeded=false;state.capability=p;state.ready=true;
   failed=p.reason==='probe_failed';
   state.error=p.reason==='probe_failed'?'设备能力探测暂时失败，请再次操作重试。':'';
  }catch(error){if(current()){failed=true;capabilityNeeded=false;state.ready=true;state.error=(error as Error).message;}}
 })();
 const probe=capabilityProbe={controller,scope,pending,acceptRecheck:retryInterrupted||confirmationRetry,rechecked:false};
 try{await pending;}finally{
  if(capabilityProbe===probe){
   capabilityProbe=undefined;
   if(failed&&current()){
    if(probe.rechecked)void refreshCapability(retryInterrupted);
    else if(retryInterrupted)capabilityRecheckScope=scope;
   }
  }
 }
}
function validOffset(value:number,p:UvProbe){return Number.isSafeInteger(value)&&value<=0&&value>=p.offset.min&&value<=Math.min(0,p.offset.max)&&p.offset.step>0&&Math.abs((value-p.offset.min)/p.offset.step-Math.round((value-p.offset.min)/p.offset.step))<1e-7;}
function sameDevice(saved:UndervoltPreference,p:UvProbe){
 const a=saved.identity,b=p.identity;
 return validPreference(saved)&&saved.vendor===p.vendor&&saved.unit===p.unit&&
  !!a&&!!b&&a.vendor===b.vendor&&a.family===b.family&&a.familyTag===b.familyTag&&
  a.cpuid?.family===b.cpuid?.family&&a.cpuid?.model===b.cpuid?.model&&validOffset(saved.value,p);
}
export function startUndervoltRuntime():Promise<void>{
 if(initialized)return initialized;
 closed=false;
 let lastTrialHint:string|undefined,trialHint:{key:string;publication:number|undefined}|undefined;
 let seenPower=false,powerScope=sharedPowerOperationKey(getSharedPowerLifecycle());
 let startupPublication = sharedPowerPublicationKey(getSharedPowerLifecycle());
 let firstPowerDisplayed!:()=>void;
 const firstPower=new Promise<void>(resolve=>{firstPowerDisplayed=resolve;});
 let startupRevision=0,powerDelivery=0,starting=true;
 function pumpTrialHint(){
  if(!trialHint||closed||starting||trialRead||cancelTrialConfirmation)return;
  const hint=trialHint;trialHint=undefined;
  const power=getSharedPowerLifecycle();
  if(power?.publicationAdmissionReused&&power.publicationRevision===hint.publication&&sharedPowerOperationKey(power)===hint.key)
   void readTrial(hint.key,false);
 }
 // Keep the read pending across a startup transport failure so the next
 // admitted boundary can reconcile Native's trial even while the UI is hidden.
 let startupNeedsRead=true;
 let startupRecoveryScope:string|undefined,trialRecheckScope:string|undefined;
 const needsTrialRead=()=>startupNeedsRead||nativeTrial?.pending||nativeTrial?.stage==='applying';
 const readTrial=(scope:string,canRetry:boolean)=>{
  const epoch=operation;
  const publication=getSharedPowerLifecycle()?.publicationRevision;
  const read:NonNullable<typeof trialRead>={controller:new AbortController(),scope,publication,epoch,acceptRecheck:false,rechecked:false};
  trialRead=read;
  const current=()=>{
   const power=getSharedPowerLifecycle();
   return !closed&&trialRead===read&&epoch===operation&&
    sharedPowerOperationKey(power)===scope&&power?.publicationRevision===publication;
  };
  // The confirmation that starts this read also reaches the ordinary subscriber.
  if(!canRetry)queueMicrotask(()=>{if(current())read.acceptRecheck=true;});
  const retry=()=>{
   if(!current()||!needsTrialRead())return;
   if(!canRetry){trialRecheckScope=scope;return;}
   cancelTrialConfirmation=requestSharedPowerLifecycleReadyConfirmation(confirmed=>{
    cancelTrialConfirmation=undefined;
    if(closed||epoch!==operation||sharedPowerOperationKey(confirmed)!==scope||
       sharedPowerOperationKey(getSharedPowerLifecycle())!==scope||!needsTrialRead())return;
    void readTrial(scope,false);
   });
  };
  return invoke<NativeTrial>('cpu.undervolt.state',{}, {signal:read.controller.signal,timeoutMs:3000}).then(snapshot=>{
   if(!current())return;
   if(accept(snapshot))startupNeedsRead=false;
   else retry();
  },retry).finally(()=>{
   if(trialRead!==read)return;
   const followup=current()&&read.rechecked&&trialRecheckScope===scope&&needsTrialRead();
   trialRead=undefined;
   if(followup){trialRecheckScope=undefined;void readTrial(scope,false);}
   else pumpTrialHint();
  });
 };
 const reconcileStartupTrial=(scope:string|undefined)=>{
  if(!scope||starting||!startupNeedsRead||startupRecoveryScope===scope||trialRead||cancelTrialConfirmation)return;
  startupRecoveryScope=scope;
  void readTrial(scope,true);
 };
 stopEvents=on<NativeTrial & {powerScope?:unknown}>('cpu.undervolt.state',snapshot=>{
  const power=getSharedPowerLifecycle();
  const scope=sharedPowerWriteScope(power), emitted=snapshot?.powerScope;
  if(!scope||power?.scopeReadbackPending||!Array.isArray(emitted)||emitted.length!==scope.length||
     !scope.every((part,index)=>part===emitted[index]))return;
  if(power?.publicationAdmissionReused){
   const key=sharedPowerOperationKey(power);
   if(!key||snapshot.ok!==true||!Number.isSafeInteger(snapshot.token)||snapshot.token<0||
     !Number.isSafeInteger(snapshot.remaining)||snapshot.remaining<0||snapshot.remaining>30||
     !['idle','applying','pending','saved','failed'].includes(snapshot.stage))return;
   const identity=`${key}:${power.publicationRevision}:${snapshot.token}:${snapshot.stage}:${snapshot.remaining}`;
   if(identity===lastTrialHint)return;
   lastTrialHint=identity;
   trialHint={key,publication:power.publicationRevision};
   pumpTrialHint();return;
  }
  accept(snapshot);
 });
 stopPower=onSharedPowerLifecycle(power=>{
  const next=sharedPowerOperationKey(power);
  // The first public state can already revoke a startup read begun before any power snapshot.
  const nextPublication = sharedPowerPublicationKey(power);
  const startupRetired = !!startupRead && starting && startupPublication !== undefined && nextPublication !== startupPublication;
  const scopeChanged = seenPower || presentationRead ? next !== powerScope : !!startupRead && !next;
  const beginRetired = !!trialBegin && nextPublication !== startupPublication;
  const changed = scopeChanged || startupRetired || beginRetired;
  seenPower=true;powerScope=next;startupPublication=nextPublication;
  firstPowerDisplayed();
  if(!changed){
   const previousTrial=trialRead;
   const previousPresentation=presentationRead;
   const publication=power.publicationRevision;
   const replaceTrial=previousTrial&&previousTrial.publication!==publication;
   const replacePresentation=previousPresentation&&previousPresentation.publication!==publication;
   if(next&&(replaceTrial||replacePresentation)){
    if(replaceTrial){trialRead=undefined;trialRecheckScope=undefined;}
    if(replacePresentation)presentationRead=undefined;
    // The shared trial read can satisfy both retired requests.
    if(!trialRead)void readTrial(next,true);
    if(replaceTrial)previousTrial.controller.abort();
    if(replacePresentation)previousPresentation.controller.abort();
   }
   reconcileStartupTrial(next);
   if(next&&capabilityNeeded&&!capabilityProbe)void refreshCapability();
   return;
  }
  const delivery=++powerDelivery;
  trialHint=undefined;lastTrialHint=undefined;
  trialRecheckScope=undefined;
  capabilityRecheckScope=undefined;
  const startup=starting?startupRead:undefined;
  const begin=scopeChanged||beginRetired?trialBegin:undefined;
  if(begin){
   // A pending begin has not dispatched a voltage write. Native still owns
   // the trial token; only the renderer's wait and click retire here.
   trialBegin=undefined;++operation;state.busy=false;startupNeedsRead=true;
  }
  if(starting){++startupRevision;startupNeedsRead=true;startupRead=undefined;}
  if(presentationRead)startupNeedsRead=true;
  if(capabilityProbe&&capabilityProbe.scope!==next){capabilityInterrupted=true;retireCapabilityProbe();}
  retireTrialRead();
  startup?.abort();
  begin?.abort();
  if(closed||delivery!==powerDelivery)return;
  // A merged Ready can hide the Native trial's suspend notification.
  if(next&&needsTrialRead()){
   if(startupNeedsRead)startupRecoveryScope=next;
   void readTrial(next,true);
  }
  if(next&&capabilityNeeded)void refreshCapability();
 },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck:power=>{
  const scope=sharedPowerOperationKey(power);
  if(closed||!scope||scope!==sharedPowerOperationKey(getSharedPowerLifecycle()))return;
  if(capabilityProbe?.scope===scope&&capabilityProbe.acceptRecheck){
   capabilityProbe.rechecked=true;
  }else if(scope===capabilityRecheckScope&&!capabilityProbe){
   capabilityRecheckScope=undefined;
   void refreshCapability(true);
  }
  if(trialRead){
   if(trialRead.acceptRecheck&&trialRead.scope===scope&&trialRead.epoch===operation)trialRead.rechecked=true;
   return;
  }
  if(scope!==trialRecheckScope)return;
  trialRecheckScope=undefined;
  // A later shared observation can recover the trial without arming another read loop.
  if(needsTrialRead())void readTrial(scope,false);
 }});
 initialized=(async()=>{
  const read=startupRead=new AbortController(),revision=startupRevision;
  const currentStartup=()=>!closed&&revision===startupRevision;
  try{
   const snapshot=await invoke<NativeTrial>('cpu.undervolt.state',{}, {signal:read.signal,timeoutMs:3000});
   if(!currentStartup())return;
   if(!accept(snapshot)&&!nativeTrial)throw Error('降压试用状态无效，请重试');
   if(!currentStartup())return;
   startupNeedsRead=false;
   if(state.excluded){state.ready=true;return;}
   // WebView failure can interrupt an empty trial. Only actual recovery work
   // needs a probe before the undervolt controls are presented.
   if(!nativeTrial?.pending&&!nativeTrial?.saved)return;
   // No saved voltage is sent under a scope that arrived after an observed
   // revocation. Only the initial projection can qualify this startup read.
   let startupKey=sharedPowerPublicationKey(getSharedPowerLifecycle());
   if(!nativeTrial?.pending&&!startupKey&&!seenPower){
    await new Promise<void>(resolve=>{
     const done=()=>{clearTimeout(timeout);read.signal.removeEventListener('abort',done);resolve();};
     const timeout=setTimeout(done,3000);
     read.signal.addEventListener('abort',done,{once:true});
     void firstPower.then(done);
     if(read.signal.aborted)done();
    });
    startupKey=sharedPowerPublicationKey(getSharedPowerLifecycle());
   }
   if(!currentStartup()||(!nativeTrial?.pending&&!startupKey))return;
   const p=await readCapability(read.signal);
   if(!p||!currentStartup())return;state.capability=p;state.ready=true;
   const current=nativeTrial!;const saved=current.saved;
   // A renderer refresh must rejoin the native trial, not reapply an old value
   // or restart its deadline. Page navigation never recreates this owner.
   if(current.pending){
    if(current.candidate&&undervoltAvailable.value&&sameDevice(current.candidate,p)){
     state.enabled=current.candidate.enabled;state.value=current.candidate.value;
    }
    return;
   }
   // Native can finish the 30-second trial while the capability probe is
   // pending. Rejoin only that exact saved candidate, without a second write.
   if(snapshot.pending){
    const candidate=snapshot.candidate;
    if(current.token===snapshot.token&&current.stage==='saved'&&current.remaining===0&&
       candidate&&saved&&undervoltAvailable.value&&sameDevice(candidate,p)&&sameDevice(saved,p)&&
       candidate.enabled===saved.enabled&&candidate.value===saved.value){
     state.enabled=saved.enabled;state.value=saved.value;
    }
    return;
   }
   if(current.stage==='applying'||current.stage==='exit'||current.token!==snapshot.token||current.stage!==snapshot.stage)return;
   if(saved&&undervoltAvailable.value&&sameDevice(saved,p)){
    const permit = captureSharedPowerPublicationPermit();
    const powerCurrent=()=>!!startupKey&&sharedPowerPublicationKey(getSharedPowerLifecycle())===startupKey;
    if(!permit||!powerCurrent())return;
    state.value=saved.value;
    {state.busy=true;const result=await setUndervolt(saved.enabled?saved.value:0,p,permit.wire.powerScope,permit);if(!currentStartup()||!powerCurrent()||nativeTrial?.token!==current.token||nativeTrial?.stage!==current.stage)return;state.receipt=result.receipt??null;state.applicationState=result.applicationState;
     if(result.accepted&&result.receipt)state.enabled=saved.enabled;else state.error=result.msg||'上次降压参数未取得接受回执';}
   }
  }catch(error){if(currentStartup()){state.ready=true;state.error=(error as Error).message;}}
  finally{
   starting=false;
   if(startupRead===read)startupRead=undefined;
   if(!closed)state.busy=false;
   if(currentStartup())reconcileStartupTrial(sharedPowerOperationKey(getSharedPowerLifecycle()));
   pumpTrialHint();
  }
 })();return initialized;
}
async function ensureUndervoltRuntime():Promise<void>{
 await startUndervoltRuntime();
 if(closed||state.ready||state.excluded)return;
 await refreshCapability();
}
export function useUndervoltPresentation(enabled:()=>boolean=()=>true):void{
 const allowed=inject(undervoltPresentationAllowed,null);
 const active=ref(false);
 onMounted(()=>{active.value=true;});
 onActivated(()=>{active.value=true;});
 onDeactivated(()=>{active.value=false;});
 const stop=watch(()=>active.value&&enabled()&&(allowed?.value??true),visible=>{
  if(!visible)return;
  stop();
  void refreshUndervoltRuntime();
 });
}
async function apply(enabled:boolean,value:number,restoreTrial?:number){
 if(closed)return;
 if(!Number.isSafeInteger(value)||value>0){notice('仅允许非正整数电压偏移。');return;}
 if(!state.ready){void ensureUndervoltRuntime();notice('正在确认设备支持情况，请稍后重试。');return;}
 const permit=captureSharedPowerPublicationPermit();
 if(!permit){notice('电源状态未就绪，请稍后重试。');return;}
 const powerCurrent=permit.current;
 await ensureUndervoltRuntime();if(closed||state.busy||!powerCurrent())return;
 // An explicit new action may retry a transient read; it never replays startup writes.
 if(retryableProbe())await refreshCapability();
 if(closed||state.busy||!powerCurrent())return;
 const p=state.capability;
 if(!undervoltAvailable.value||!p){notice(retryableProbe()?'设备能力暂未确认，请稍后重试。':'当前设备不支持降压，不能启用。');return;}
 if(!validOffset(value,p)){notice('电压偏移超出当前设备支持范围。');return;}
 retireTrialRead();if(closed||state.busy||!powerCurrent()||
  (restoreTrial!==undefined&&(nativeTrial?.token!==restoreTrial||!nativeTrial.pending)))return;
 const epoch=++operation,begin=trialBegin=new AbortController();let trialToken=nativeTrial?.token;state.busy=true;state.error='';state.receipt=null;
 try{
  // Retire the previous save before starting another potentially slow hardware write.
  const args=restoreTrial===undefined?permit.wire:{...permit.wire,restoreTrialToken:restoreTrial};
  const begun=await invoke<NativeTrial>('cpu.undervolt.begin',args,{signal:begin.signal,timeoutMs:5000});
  if(trialBegin===begin)trialBegin=undefined;
  if(closed||epoch!==operation||!powerCurrent())return;
  if((restoreTrial!==undefined&&begun?.token!==restoreTrial+1)||!accept(begun)||begun.stage!=='applying'){
   notice('降压试用已被更新，本次不提交。');return;
  }
  trialToken=begun.token;
  if(!powerCurrent())return;
  // The begin reply owns the current disk baseline, not the saved value last shown by the UI.
  if(restoreTrial!==undefined){
   const saved=begun.saved;
   const baseline=saved&&sameDevice(saved,p)?saved:null;
   enabled=baseline?.enabled===true;
   value=baseline?.value??0;
  }
  const result=await setUndervolt(enabled?value:0,p,permit.wire.powerScope,permit);if(closed||epoch!==operation||!powerCurrent()||nativeTrial?.token!==begun.token)return;
  state.receipt=result.receipt??null;state.applicationState=result.applicationState;
  if(!result.accepted||!result.receipt){state.error=result.msg||'电压请求未取得接受回执，本次不保存';state.stage='failed';return;}
  state.enabled=enabled;state.value=value;
  const preference:UndervoltPreference={schema:1,enabled,value,vendor:p.vendor,unit:p.unit,identity:p.identity};
  const armed=await invoke<NativeTrial>('cpu.undervolt.arm',{token:begun.token,preference,receipt:result.receipt});
  if(closed||epoch!==operation||!powerCurrent()||nativeTrial?.token!==begun.token)return;
  if(armed?.ok!==true||armed.token!==begun.token)throw Error(armed?.error||'降压参数保存倒计时未启动');
  if(armed.stage==='failed'){accept(armed);return;}
  const candidate=armed.candidate;
  if(!armed.pending||armed.stage!=='pending'||!candidate||candidate.schema!==1||candidate.enabled!==enabled||
     candidate.value!==value||!sameDevice(candidate,p)||!accept(armed))return;
  notice(`${enabled?'降压已开启':'降压已关闭'}。30 秒后自动保存，切换页面或进入后台仍继续计时。`);
  return {token:armed.token,epoch,permit};
 }catch(error){if(!closed&&epoch===operation&&powerCurrent()&&nativeTrial?.token===trialToken){state.error=(error as Error).message;state.stage='failed';}}
 finally{if(trialBegin===begin)trialBegin=undefined;if(!closed&&epoch===operation)state.busy=false;}
}
export async function refreshUndervoltRuntime(){
 await ensureUndervoltRuntime();
 const power=getSharedPowerLifecycle(),scope=sharedPowerOperationKey(power);
 if(closed||!scope||presentationRead)return;
 const read=presentationRead={controller:new AbortController(),publication:power?.publicationRevision};
 const epoch=operation;
 try{
  const snapshot=await invoke<NativeTrial>('cpu.undervolt.state',{}, {signal:read.controller.signal,timeoutMs:3000});
  const latest=getSharedPowerLifecycle();
  if(presentationRead===read&&epoch===operation&&sharedPowerOperationKey(latest)===scope&&latest?.publicationRevision===read.publication)accept(snapshot);
 }catch{}finally{if(presentationRead===read)presentationRead=undefined;}
}
export function setUndervoltEnabled(enabled:boolean){return apply(enabled,state.value);}
export function toggleUndervolt(){return setUndervoltEnabled(!state.enabled);}
export function applyUndervoltOffset(value:number){return apply(state.enabled,value);}
export async function cancelUndervoltTrial(){
 if(closed||state.busy||!nativeTrial?.pending)return false;
 const restored=await apply(false,0,nativeTrial.token);
 const current=()=>!!restored&&!closed&&operation===restored.epoch&&restored.permit.current();
 if(!restored||!current()||nativeTrial?.token!==restored.token||!nativeTrial.pending)return false;
 try{
  const snapshot=await invoke<NativeTrial>('cpu.undervolt.cancel',{token:restored.token});
  if(!current()||snapshot?.ok!==true||snapshot.token!==restored.token+1||snapshot.stage!=='cancelled'||
     snapshot.pending!==false||snapshot.remaining!==0||snapshot.error!==''||typeof snapshot.excluded!=='boolean')return false;
  // Native can publish the exact terminal state before delivering its action reply.
  if(!accept(snapshot)&&!(nativeTrial?.token===snapshot.token&&nativeTrial.stage==='cancelled'))return false;
  notice('已恢复上次保存的参数。');
  return true;
 }catch{return false;}
}
export function resetUndervoltDefaults(){return apply(false,0);}
// App lifetime only. Neither settings nor performance page owns/disposes this runtime.
export function stopUndervoltRuntime(){if(nativeTrial?.pending||nativeTrial?.stage==='applying')void invoke('cpu.undervolt.cancel',{token:nativeTrial.token}).catch(()=>{});closed=true;++operation;const begin=trialBegin;trialBegin=undefined;begin?.abort();capabilityNeeded=false;retireCapabilityProbe();stopEvents?.();stopEvents=undefined;startupRead?.abort();startupRead=undefined;retireTrialRead();stopPower?.();stopPower=undefined;if(noticeTimer)clearTimeout(noticeTimer);noticeTimer=undefined;}
