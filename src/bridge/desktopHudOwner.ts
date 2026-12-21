// Native desktop HUD ownership. Consume the same sample source as Steam;
// native owns foreground/geometry tracking and a renderer-independent deadman.
import { admitHudDragPlacement, matchesHudDragPlacement, sameHudDragCoordinates, type HudDragPlacement } from './monitorHudDrag';
import { hudLayoutFields, monitorEditorContext, normalizeMonitorOutput, type HudTemplateId, type HudData, type MonitorOutputPreferences } from './monitorHudModel';
import { equalSettingsDocuments } from './settingsBaseline';
import type { DesktopHudFrame } from './desktopHudProtocol';
import { hudDisplayWirePreferences, hudWireData } from './monitorHudWire';
import { monitorHudAdmissionArgs, type OutputAck, type MonitorOutputCurrent } from './monitorOutputCoordinator';
import type { MonitorTemplatePower } from './monitorOutput';
import type { SharedPowerWriteScope } from './powerLifecycleState';
export interface DesktopHudTarget {pid:number;processCreated:string;}
export interface DesktopHudEvent {id:number;nonce:string;reason?:string;seq?:number;visible?:boolean;armed?:boolean;visibilityRevision?:number;placement?:unknown;sourcePlacement?:unknown;sourcePosition?:unknown;template?:unknown;revision?:unknown;sourceTemplate?:unknown;sourceRevision?:unknown;powerScope?:unknown;powerPublicationRevision?:unknown;}
export interface DesktopHudOwnerDeps {
  scope?:'global'|'game';target():DesktopHudTarget|null;nonce():string;now():number;sample():HudData;acquire():()=>void;
  // Read the resident YMCC policy owner's protected state; never detect here.
  policyGame?():DesktopHudTarget|null;
  visibilityProblem?(reason:'missing'|'hidden',repairs:number):void;
  canRepairWithoutOwner?():boolean;
  availabilityRecovered?():void;
  visibilityTerminal?():void;
  visibilityAllowed?():boolean; // Existing host intent/shared-power admission; no detector.
  captureFramePower?():SharedPowerWriteScope|null;
  reconcileFramePower?():void;
  captureCreatePower?():NonNullable<MonitorOutputCurrent['startupPower']>|null;
  confirmRepairPower?(power:NonNullable<MonitorOutputCurrent['startupPower']>,signal:AbortSignal):Promise<boolean>;
  invoke<T>(command:string,args:unknown,signal?:AbortSignal):Promise<T>;
  observe(listener:(name:string,event:DesktopHudEvent)=>void):()=>void;
  setTimer(fn:()=>void,ms:number):unknown;clearTimer(id:unknown):void;
  placementChanged?(value:HudDragPlacement, prior:HudDragPlacement, admit:(saved:MonitorOutputPreferences)=>boolean,power?:MonitorTemplatePower):Promise<void>;
  interactionPower?(event:DesktopHudEvent):MonitorTemplatePower|null;
  templateChanged?(template:HudTemplateId,revision:number,admit:(saved:MonitorOutputPreferences)=>boolean,power?:MonitorTemplatePower):Promise<MonitorOutputPreferences|undefined>;
  changed?():void;
  externalClock?:boolean;
  acquireClock?():()=>void;
}
export function createDesktopHudOwner(deps:DesktopHudOwnerDeps){
  type CloseTrigger='opening-timeout'|'request-expired'|'frame-rejected'|'frame-unconfirmed'|
    'visibility-repair'|'carrier-unavailable'|'carrier-expired'|'output-switch'|'create-failed'|'owner-disposed';
  type Opening={nonce:string;id:number|null;earlyReady:number|null;epoch:number;timer:unknown;deadline:number;current?:MonitorOutputCurrent;checking?:boolean;releaseClock:()=>void;resolve:(ack:OutputAck)=>void;transport:AbortController;closedId?:number|null;createRevision?:number;retiring?:boolean};
  let ended=false,epoch=0,prefs=normalizeMonitorOutput(),nativeAvailable=false,recoveryBlocked=false;
  let availabilityRecoveryPending = false, availabilityUnavailableObserved = false;
  let owned:{id:number;nonce:string;target:DesktopHudTarget|null;ready:boolean;painted:boolean;prepared:boolean;actualVisible:boolean;visibilityRevision:number;seq:number;sending:boolean;current?:MonitorOutputCurrent;offSource:(()=>void)|null}|null=null;
  let opening:Opening|null=null,creating:Opening|null=null;
  let createRevision:number|undefined;
  let availabilitySerial=0,latestAvailability=0;
  const rememberRevision=(value?:number)=>{if(value!==undefined&&Number.isSafeInteger(value)&&value>0&&value>(createRevision??0))createRevision=value;};
  type CreateStatus={available:boolean;id:number;hiddenConfirmed?:boolean;settledCreateNonce?:string;createRevision?:number;createIdle?:boolean;recoveryBlocked?:boolean};
  const emptyStatus=(state:CreateStatus|null)=>state?.id===0&&(
    // Legacy status had no create protocol. With the current protocol, a
    // reentrant read during Create can have id=0 but does not prove quiescence.
    (state.createIdle===undefined&&state.createRevision===undefined&&(state.hiddenConfirmed===undefined||state.hiddenConfirmed===true))||
    state.hiddenConfirmed===true&&state.createIdle===true&&state.createRevision!==undefined&&
    Number.isSafeInteger(state.createRevision)&&state.createRevision>0);
  const retiredByStatus=(state:CreateStatus|null,expected?:number)=>expected!==undefined&&emptyStatus(state)&&
    state?.createRevision!==undefined&&state.createRevision>expected;
  let timer:unknown=null,uncertain=true,lastSend=-Infinity;
  let frameScope=new AbortController(),frameHeld=false;
  let framePowerRecheckRequested=false;
  let templateFirstSeq=1,lastTemplateRequest=0;
  let placementFirstSeq=1,lastPlacementRequest=0;
  let firstFrameReceiptSeq=1;
  type TemplateCue={revision:number;current:()=>boolean};
  let templateBusy:object|null=null,templateReceipt:TemplateCue|undefined,templateRejected:TemplateCue|undefined;
  function retireTemplateOrigin(){templateFirstSeq=(owned?.seq??0)+1;templateReceipt=undefined;templateRejected=undefined;}
  const visibilityInterval=10000,maxVisibilityRepairs=3;
  let retirementRevision=0;
  let visibilityExpected=false,nextVisibilityCheck=Infinity,visibilityFailures=0,visibilityRepairs=0,visibilityRecoveryRevision=0;
  let failureVisibilityRevision:number|undefined;
  let visibilityCheck:{read:AbortController|null}|null=null;
  function retireVisibilityRead(){
    visibilityFailures=0;
    const read=visibilityCheck?.read;
    if(read){visibilityCheck=null;read.abort();}
  }
  const changed=()=>{try{deps.changed?.();}catch{}};
  const expired='MONITOR_OUTPUT_REQUEST_EXPIRED';
  const currentNow=async(current?:MonitorOutputCurrent)=>{try{return !current||await current();}catch{return false;}};
  const scopedArgs=(args:Record<string,unknown>,current?:MonitorOutputCurrent)=>
    ({...args,...monitorHudAdmissionArgs(current)});
  function stopTick(){if(timer!==null)deps.clearTimer(timer);timer=null;owned?.offSource?.();if(owned)owned.offSource=null;}
  function settle(ack:OutputAck){if(!opening)return;const p=opening;opening=null;deps.clearTimer(p.timer);p.releaseClock();p.resolve(ack);}
  // Owner-bounded native calls. The main IPC must retain late creation receipts:
  // browser-only IPC timeouts would discard the id needed for precise cleanup.
  const calls=new Set<{deadline:number;expire:(reason:string)=>void}>();
  function call<T>(command:string,args:unknown,late?:(value:T)=>void,rawSettled?:()=>void,scope?:AbortSignal):Promise<T>{
    if(scope?.aborted)return Promise.reject(Error(expired));
    // Retiring a Close wait only drops its local reply; Native still owns the exact id/nonce close.
    const transport=command==='desktopHud.status'||command==='desktopHud.retireCreate'||command==='desktopHud.close'?new AbortController():null;
    let releaseClock=()=>{},clockError:string|undefined;
    try{releaseClock=deps.acquireClock?.()??(()=>{});}catch{clockError='原生 HUD 时钟不可用。';}
    return new Promise<T>((resolve,reject)=>{
      let done=false,fallback:unknown=null;
      const request={deadline:deps.now()+5000,expire:(reason:string)=>{if(finish()){transport?.abort();reject(Error(reason));}}};
      const abort=()=>request.expire(expired);
      function finish(){if(done)return false;done=true;calls.delete(request);scope?.removeEventListener('abort',abort);if(fallback!==null)deps.clearTimer(fallback);releaseClock();return true;}
      const timeout=()=>request.expire('原生 HUD 请求超时：'+command);
      // A WebView receipt may run before a due timer or the next Native pulse.
      const expireIfDue=()=>{if(!done&&deps.now()>=request.deadline)timeout();};
      calls.add(request);
      fallback=deps.setTimer(timeout,5000);
      scope?.addEventListener('abort',abort,{once:true});
      if(scope?.aborted)abort();
      if(clockError&&command!=='desktopHud.close')request.expire(clockError);
      // Without a native clock the existing finite fallback still bounds Close.
      // Dispatch alone cannot establish hidden state.
      if(command==='desktopHud.frame'&&scope?.aborted)return;
      void deps.invoke<T>(command,args,transport?.signal??(command==='desktopHud.create'||command==='desktopHud.frame'?scope:undefined)).then(value=>{
        expireIfDue();rawSettled?.();if(finish())resolve(value);else late?.(value);
      }).catch(error=>{expireIfDue();rawSettled?.();if(finish())reject(error);});
    });
  }
  function acknowledgeClose(own:{id:number;nonce:string},closed:boolean){
    if(!closed)return;
    if(owned&&owned.id===own.id&&owned.nonce===own.nonce){++retirementRevision;stopTick();owned=null;}
    if(!owned&&!creating){uncertain=false;changed();}
  }
  function reclaim(result:{id:number;nonce:string},nonce:string){
    if(!result||!Number.isSafeInteger(result.id)||result.id<1||result.nonce!==nonce)return;
    uncertain=true;
    void call<boolean>('desktopHud.close',{hudId:result.id,nonce,closeTriggerV1:'unadopted-create'}).then(closed=>acknowledgeClose(result,closed)).catch(()=>{});
  }
  const openingElapsed=(attempt:Opening|null=opening)=>attempt!==null&&deps.now()>=attempt.deadline;
  function expireOpening(reason='独立 HUD 创建/绘制回执超时。',reclaimUnadopted?:()=>void){
    if(!opening)return;
    uncertain=true;settle({confirmed:false,reason});
    if(reclaimUnadopted)reclaimUnadopted();else void closeOwn(reason===expired?'request-expired':'opening-timeout',reason);
    changed();
  }
  function retireClosedCreate(pending:Opening,id:number|null,reason:string){
    pending.closedId=id;
    if(creating===pending)creating=null;
    if(opening===pending){++epoch;settle({confirmed:false,reason});}
    ++retirementRevision;uncertain=false;pending.transport.abort();changed();
  }
  async function closeOwn(closeTriggerV1:CloseTrigger,reason:string,current?:MonitorOutputCurrent,admitRepair?:()=>boolean):Promise<OutputAck>{
    const closeScope=frameScope.signal,entryEpoch=epoch;
    if(current&&!await currentNow(current)||closeScope.aborted||ended||entryEpoch!==epoch)return {confirmed:false,reason:expired};
    let releaseClock=()=>{};
    // Keep one control lease across sample release, status and native close.
    try{releaseClock=deps.acquireClock?.()??(()=>{});}catch{}
    try{
      // Keep receiving visibility receipts through the final repair check.
      // Once stopTick detaches the source, dispatch without another await.
      if(admitRepair){
        if(current&&!await currentNow(current)||closeScope.aborted||ended||entryEpoch!==epoch||!admitRepair())
          return {confirmed:false,reason:expired};
      }
      const closeEpoch=++epoch;
      if(owned||creating)uncertain=true;
      stopTick();settle({confirmed:false,reason});
      const own=owned;
      // A power boundary or replacement operation retires the whole Close,
      // including recovery that discovers an old descriptor via status.
      const stillClosing=()=>!ended&&!closeScope.aborted&&epoch===closeEpoch&&!creating&&(!owned||owned===own);
      if(!own){
        if(creating){uncertain=true;return {confirmed:false,reason:'旧独立 HUD 创建请求仍在途，未确认关闭。'};}
        const state=await call<CreateStatus&{nonce?:string}>('desktopHud.status',{},undefined,undefined,closeScope).catch(()=>null);
        if(!stillClosing()||current&&!await currentNow(current)||!stillClosing())return {confirmed:false,reason:expired};
        if(emptyStatus(state)){uncertain=false;return {confirmed:true};}
        // Main-renderer recovery: only the native carrier's own descriptor may be
        // reclaimed. A JS owner's empty map is never proof of a closed HWND.
        if(state&&state.id>0&&typeof state.nonce==='string'){
          const closed=await call<boolean>('desktopHud.close',scopedArgs({hudId:state.id,nonce:state.nonce,closeTriggerV1},current),undefined,undefined,closeScope).catch(()=>false);
          if(!stillClosing()||current&&!await currentNow(current)||!stillClosing())return {confirmed:false,reason:expired};
          if(closed)acknowledgeClose({id:state.id,nonce:state.nonce},true);
          else{uncertain=true;changed();}
          return {confirmed:closed,reason:closed?undefined:'重载前的独立 HUD 关闭未确认。'};
        }
        uncertain=true;return {confirmed:false,reason:'原生独立 HUD 是否存在无法确认。'};
      }
      try{
        if(!stillClosing()||!admitRepair&&current&&!await currentNow(current)||!stillClosing())return {confirmed:false,reason:expired};
        const closed=await call<boolean>('desktopHud.close',scopedArgs({hudId:own.id,nonce:own.nonce,closeTriggerV1},current),undefined,undefined,closeScope);
        if(!stillClosing()||current&&!await currentNow(current)||!stillClosing())return {confirmed:false,reason:expired};
        if(!closed){uncertain=true;return {confirmed:false,reason:'原生 HUD 关闭未确认。'};}
        acknowledgeClose(own,true);return {confirmed:true};
      }catch{
        if(!stillClosing()||current&&!await currentNow(current)||!stillClosing())return {confirmed:false,reason:expired};
        const state=await call<CreateStatus>('desktopHud.status',{},undefined,undefined,closeScope).catch(()=>null);
        if(!stillClosing()||current&&!await currentNow(current)||!stillClosing())return {confirmed:false,reason:expired};
        if(emptyStatus(state)&&state?.hiddenConfirmed===true){acknowledgeClose(own,true);return {confirmed:true};}
        uncertain=true;changed();return {confirmed:false,reason:'原生 HUD 关闭回执丢失；没有开启另一输出。'};
      }
    }finally{releaseClock();}
  }
  async function tick(){
    if(ended||frameHeld||!owned?.ready||!owned.offSource||owned.sending)return;
    if(openingElapsed()){expireOpening();return;}
    if(!deps.externalClock)void verifyVisibility();
    const own=owned,at=epoch,scope=frameScope;own.sending=true;
    const currentFrame=()=>!ended&&owned===own&&epoch===at&&frameScope===scope&&!frameHeld;
    const repairPower=deps.confirmRepairPower?deps.captureCreatePower?.():undefined;
    const closeFailedFrame=async(trigger:'frame-rejected'|'frame-unconfirmed',reason:string)=>{
      if(!currentFrame())return;
      if(deps.confirmRepairPower){
        if(!repairPower||!await deps.confirmRepairPower(repairPower,scope.signal).catch(()=>false)||
           !currentFrame()||!repairPower.current())return;
      }
      const current=repairPower?Object.assign(async()=>repairPower.current(),{startupPower:repairPower}):undefined;
      await closeOwn(trigger,reason,current);
    };
    try{
      const current=own.current;
      if(current&&!await currentNow(current)){if(currentFrame()&&own.current===current)await closeOwn('request-expired',expired);return;}
      if(!currentFrame())return;
      if(openingElapsed()){expireOpening();return;}
      const powerScope=deps.captureFramePower?.();
      if(powerScope===null)return;
      const data=deps.sample();if(data.source!=='ymcc-uniform')throw Error('Fixture is forbidden in desktop product HUD');
      const frame:DesktopHudFrame={type:'desktop-hud',protocol:1,hudId:own.id,nonce:own.nonce,seq:++own.seq,
        expiresAt:deps.now()+6000,show:true,preferences:hudDisplayWirePreferences(prefs),data:hudWireData(data,prefs)};
      if(templateReceipt){if(templateReceipt.current())frame.templateReceipt=templateReceipt.revision;templateReceipt=undefined;}
      if(templateRejected){if(templateRejected.current())frame.templateRejected=templateRejected.revision;templateRejected=undefined;}
      if(deps.scope==='global'&&prefs.ymcc.visibility!=='always'){
        const game=deps.policyGame?.();
        frame.policyGame=game?{pid:game.pid,processCreated:game.processCreated}:null;
      }
      lastSend=deps.now();
      const accepted=await call<boolean|'power-changed'>('desktopHud.frame',scopedArgs({hudId:own.id,nonce:own.nonce,frame,...(powerScope?{powerScope}:{})},current),undefined,undefined,scope.signal);
      if(accepted==='power-changed'){
        // Native can see a newer scope before the broadcast reaches this renderer.
        if(currentFrame()&&!framePowerRecheckRequested){
          framePowerRecheckRequested=true;
          deps.reconcileFramePower?.();
        }
        return;
      }
      if(current&&currentFrame()&&own.current===current&&!await currentNow(current)){if(currentFrame()&&own.current===current)await closeOwn('request-expired',expired);return;}
      if(!accepted&&currentFrame()){await closeFailedFrame('frame-rejected','独立 HUD 数据/目标身份不再有效。');return;}
      // Native admitted a frame in this scope. A later refusal can signal a new missed notification.
      if(accepted===true&&currentFrame())framePowerRecheckRequested=false;
    }catch{if(currentFrame())await closeFailedFrame('frame-unconfirmed','独立 HUD 数据发送未确认。');}
    finally{if(frameScope===scope)own.sending=false;if(!deps.externalClock&&currentFrame())timer=deps.setTimer(()=>{timer=null;void tick();},1000);}
  }
  // A read-only check on the existing native pulse. No resident timer, process
  // scan or extra sensor demand. Two consecutive confirmed mismatches are
  // required; a failed/unknown reply is not permission to destroy a window.
  async function verifyVisibility(){
    const own=owned,at=epoch;
    if(ended||(!own&&!visibilityExpected)||(own&&!own.prepared)||opening||creating||visibilityCheck||recoveryBlocked||nextVisibilityCheck===Infinity)return;
    const now=deps.now();
    // A deadline more than one interval ahead belongs to the clock before a rollback.
    if(now<nextVisibilityCheck&&nextVisibilityCheck-now<=visibilityInterval)return;
    nextVisibilityCheck=now+visibilityInterval;
    if(deps.visibilityAllowed?.()===false){visibilityFailures=0;return;}
    const power=deps.confirmRepairPower?deps.captureCreatePower?.():undefined;
    const read=new AbortController(),check:{read:AbortController|null}={read};
    const checkedVisibility = own?.visibilityRevision;
    const serial=++availabilitySerial;
    visibilityCheck=check;
    const stillChecking=()=>visibilityCheck===check&&!ended&&owned===own&&epoch===at&&!opening&&deps.visibilityAllowed?.()!==false&&serial>=latestAvailability;
    try{
      const state=await call<CreateStatus & {nonce?:string;ready?:boolean;armed?:boolean;visible?:boolean;
        presentationAllowed?:boolean;layoutReady?:boolean;controllerVisible?:boolean|null}>('desktopHud.status',{},undefined,undefined,read.signal);
      if(!stillChecking())return;
      // Ordinary availability and visibility supervision observe the same carrier.
      latestAvailability=serial;
      const wasBlocked=recoveryBlocked;recoveryBlocked ||= state.recoveryBlocked===true;
      if(recoveryBlocked||state.available===false){nativeAvailable=false;availabilityRecoveryPending=false;availabilityUnavailableObserved=!recoveryBlocked;visibilityFailures=0;if(recoveryBlocked&&!wasBlocked){try{deps.visibilityTerminal?.();}catch{}}return;}
      if(state.available!==true){visibilityFailures=0;return;}
      const becameAvailable = availabilityUnavailableObserved || availabilityRecoveryPending;
      nativeAvailable = true;
      availabilityRecoveryPending = false;
      availabilityUnavailableObserved = false;
      // Only a positive native readiness edge may reopen exhausted startup
      // attempts. Repeated id=0 is not a refund of failed create operations.
      if(becameAvailable){try{deps.availabilityRecovered?.();}catch{}return;}
      // id=0 alone can be a reentrant read during native Create.
      const missing=emptyStatus(state)&&(!!own||deps.canRepairWithoutOwner?.()!==false);
      const same=!!own&&state.id===own.id&&state.nonce===own.nonce;
      const hidden=same&&state.presentationAllowed===true&&
        (state.ready===false||state.armed===false||state.visible===false||state.layoutReady===false||state.controllerVisible===false);
      if(!missing&&!hidden){
        visibilityFailures=0;
        // Only a positively healthy matching surface replenishes this separate
        // incident budget. Policy holds and unknown replies are not health.
        if(same&&state.presentationAllowed===true&&state.ready===true&&state.armed===true&&state.visible===true&&state.layoutReady===true&&state.controllerVisible===true)visibilityRepairs=0;
        return;
      }
      // A newer native visibility edge supersedes the in-flight status sample.
      if(own && own.visibilityRevision!==checkedVisibility){visibilityFailures=0;return;}
      if(failureVisibilityRevision!==checkedVisibility)visibilityFailures=0;
      failureVisibilityRevision=checkedVisibility;
      if(++visibilityFailures<2)return;
      if(visibilityRepairs>=maxVisibilityRepairs){visibilityFailures=0;return;}
      visibilityFailures=0;
      if(deps.confirmRepairPower){
        if(!power||!await deps.confirmRepairPower(power,read.signal)||!stillChecking()||!power.current())return;
        if(own && own.visibilityRevision!==checkedVisibility)return;
        // The game may have exited while the shared power read was in flight.
        if(missing&&!own&&deps.canRepairWithoutOwner?.()===false)return;
      }
      try{deps.visibilityProblem?.(missing?'missing':'hidden',visibilityRepairs+1);}catch{}
      // No global hide/show, SetForegroundWindow or unowned close. A missing
      // descriptor needs no native close; a hidden owned one uses normal ACKs.
      if(missing){
        ++visibilityRepairs;++visibilityRecoveryRevision;
        ++epoch;if(own)acknowledgeClose(own,true);else{++retirementRevision;uncertain=false;changed();}
      }
      else{
        // A dispatched repair keeps the slot until its close acknowledgement.
        check.read=null;
        const current=power?Object.assign(async()=>power.current()&&deps.visibilityAllowed?.()!==false,{startupPower:power}):undefined;
        await closeOwn('visibility-repair','监控可见性连续两次核验异常。',current,()=>{
          if(!stillChecking()||own?.visibilityRevision!==checkedVisibility)return false;
          ++visibilityRepairs;++visibilityRecoveryRevision;
          return true;
        });
      }
    }catch{if(visibilityCheck===check&&owned===own&&epoch===at)visibilityFailures=0;}
    finally{if(visibilityCheck===check)visibilityCheck=null;}
  }
  function requestTemplate(event:DesktopHudEvent){
    const own=owned,at=epoch,scope=frameScope,before=prefs;
    const change=deps.templateChanged,target=event.template,revision=event.revision;
    const visible=()=>!ended&&!frameHeld&&scope===frameScope&&owned===own&&epoch===at&&own?.actualVisible===true&&deps.visibilityAllowed?.()!==false;
    if(!own?.ready||!change||!visible()||typeof event.seq!=='number'||!Number.isSafeInteger(event.seq)||event.seq<templateFirstSeq||event.seq>own.seq||
       (target!=='A'&&target!=='B')||target===before.ymccTemplate||event.sourceTemplate!==before.ymccTemplate||event.sourceRevision!==(before.ymccTemplateRevision??0)||
       typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<=(before.ymccTemplateRevision??0)||revision<=lastTemplateRequest)return;
    if(templateBusy)return;
    const power=deps.interactionPower?.(event);
    if(power===null)return;
    const current=()=>{if(!visible())return false;try{power?.check();return true;}catch{return false;}};
    lastTemplateRequest=revision;
    const request={};templateBusy=request;
    const reject=()=>{if(current())templateRejected={revision,current};};
    void change(target,revision,saved=>current()&&before===prefs&&equalSettingsDocuments(saved,before),power).then(saved=>{
      if(!current())return;
      if(!saved||saved.ymccTemplate!==target||saved.ymccTemplateRevision!==revision){reject();return;}
      // The shared preference publication may have installed this exact value already.
      if(prefs!==before&&!equalSettingsDocuments(prefs,saved)){reject();return;}
      if(prefs===before){prefs=saved;retireTemplateOrigin();}
      templateReceipt={revision,current};
    }).catch(reject).finally(()=>{if(templateBusy===request)templateBusy=null;});
  }
  function requestPlacement(event:DesktopHudEvent){
    const own=owned,at=epoch,scope=frameScope,firstSeq=placementFirstSeq;
    const change=deps.placementChanged,prior=admitHudDragPlacement(event.sourcePlacement),next=admitHudDragPlacement(event.placement);
    if(!own?.ready||!own.actualVisible||frameHeld||deps.visibilityAllowed?.()===false||!change||!prior||!next||
      prior.dragLocked||next.dragLocked||next.dragX===undefined||next.dragRevision<=prior.dragRevision||next.dragRevision<=lastPlacementRequest||
      sameHudDragCoordinates(next,prior)||typeof event.seq!=='number'||!Number.isSafeInteger(event.seq)||event.seq<firstSeq||event.seq>own.seq||
      event.sourceTemplate!==prefs.ymccTemplate||event.sourceRevision!==(prefs.ymccTemplateRevision??0)||event.sourcePosition!==prefs.ymcc.position||
      !matchesHudDragPlacement(prefs.ymcc,prior))return;
    const power=deps.interactionPower?.(event);
    if(power===null)return;
    const context=monitorEditorContext(prefs),anchor=prefs.ymcc.position;
    const sameOrigin=(value:MonitorOutputPreferences)=>value.enabled&&monitorEditorContext(value)===context&&value.ymcc.position===anchor&&
      matchesHudDragPlacement(value.ymcc,prior);
    lastPlacementRequest=next.dragRevision;
    void change(next,prior,saved=>!ended&&!frameHeld&&frameScope===scope&&epoch===at&&owned===own&&own.actualVisible&&
      placementFirstSeq===firstSeq&&deps.visibilityAllowed?.()!==false&&sameOrigin(prefs)&&sameOrigin(saved),power).catch(()=>{
      // Nothing optimistic was published. The original frame clock retires the native preview.
    });
  }
  function receive(name:string,event:DesktopHudEvent){
    if(ended)return;
    if(name==='desktopHud.closed'&&!owned){
      const pending=opening??creating,knownId=pending?.id??pending?.earlyReady;
      if(!pending||pending.nonce!==event.nonce||!Number.isSafeInteger(event.id)||event.id<1||knownId!=null&&knownId!==event.id)return;
      // The carrier emits closed only after destroying this exact window.
      retireClosedCreate(pending,event.id,event.reason??'独立 HUD 已关闭。');return;
    }
    const attempt=opening;
    // Ready/Paint/Prepared can arrive before the due timer or next pulse.
    if(attempt&&attempt.nonce===event.nonce&&Number.isSafeInteger(event.id)&&event.id>0&&
      (attempt.id===event.id||attempt.id===null&&name==='desktopHud.ready')&&
      (name==='desktopHud.ready'||name==='desktopHud.painted'||name==='desktopHud.prepared')&&openingElapsed(attempt)){
      expireOpening();return;
    }
    if(name==='desktopHud.ready'&&opening?.nonce===event.nonce){
      if(opening.id===null){if(Number.isSafeInteger(event.id)&&event.id>0)opening.earlyReady=event.id;return;}
      if(owned?.id===event.id&&owned.nonce===event.nonce&&!owned.ready){owned.ready=true;if(!owned.offSource)owned.offSource=deps.acquire();void tick();}
    }
    if(!owned||owned.id!==event.id||owned.nonce!==event.nonce)return;
    if(name==='desktopHud.template'){requestTemplate(event);return;}
    if(name==='desktopHud.placement'){requestPlacement(event);return;}
    const visibilityReceipt=owned.ready&&owned.offSource&&typeof event.seq==='number'&&Number.isSafeInteger(event.seq)&&event.seq>0&&event.seq<=owned.seq&&
      typeof event.visibilityRevision==='number'&&Number.isSafeInteger(event.visibilityRevision)&&event.visibilityRevision>owned.visibilityRevision;
    if(name==='desktopHud.prepared'&&visibilityReceipt&&prefs.ymcc.visibility!=='always'&&event.armed===true&&event.visible===false){
      const transition=!owned.prepared||owned.actualVisible||uncertain;owned.prepared=true;owned.actualVisible=false;owned.visibilityRevision=event.visibilityRevision!;uncertain=false;
      if(transition){retireTemplateOrigin();placementFirstSeq=owned.seq+1;}
      owned.current=undefined;
      settle({confirmed:true,reason:'自定义监控已就绪，等待所选游戏显示条件。'});if(transition)changed();
    }
    if(name==='desktopHud.visibility'&&visibilityReceipt&&owned.prepared&&event.armed===true&&event.visible===true){
      const transition=!owned.actualVisible||uncertain;owned.actualVisible=true;owned.visibilityRevision=event.visibilityRevision!;uncertain=false;if(transition)changed();
    }
    if(name==='desktopHud.painted'&&owned.ready&&owned.offSource&&typeof event.seq==='number'&&Number.isSafeInteger(event.seq)&&event.seq>0&&event.seq<=owned.seq){
      if(event.armed===false||(event.visible!==undefined&&typeof event.visible!=='boolean'))return;
      // Once native visibility has a revision, a legacy/invalid paint cannot
      // overwrite it or poison comparisons used by future focus receipts.
      if(event.visibilityRevision===undefined ? owned.visibilityRevision>0 :
        !Number.isSafeInteger(event.visibilityRevision)||event.visibilityRevision<0||event.visibilityRevision<owned.visibilityRevision)return;
      // A later size/paint receipt is transport progress, not an availability
      // transition. Repeated success must not restart host status/clock calls.
      const transition=!owned.painted||uncertain;owned.painted=true;owned.prepared=true;owned.actualVisible=event.visible!==false;if(event.visibilityRevision!==undefined)owned.visibilityRevision=event.visibilityRevision;uncertain=false;owned.current=undefined;settle({confirmed:true});if(transition)changed();
    }
    if(name==='desktopHud.closed'){++retirementRevision;stopTick();owned=null;uncertain=false;settle({confirmed:false,reason:event.reason??'独立 HUD 已关闭。'});changed();}
    if(name==='desktopHud.unavailable'||name==='desktopHud.expired')void closeOwn(
      name==='desktopHud.expired'?'carrier-expired':'carrier-unavailable',event.reason??'独立 HUD 失效。');
  }
  const off=deps.observe((name,event)=>{
    const isFrameReceipt=name==='desktopHud.prepared'||name==='desktopHud.painted'||name==='desktopHud.visibility';
    const receiptScope=frameScope;
    // A surviving HWND keeps its id and nonce across sleep. Its previous frame
    // receipts cannot confirm or change visibility in the new power scope.
    if(isFrameReceipt&&(frameHeld||typeof event.seq!=='number'||
      !Number.isSafeInteger(event.seq)||event.seq<firstFrameReceiptSeq))return;
    const attempt=opening,own=owned,current=own?.current??attempt?.current;
    if(!current){receive(name,event);return;}
    // A closed receipt always remains usable for descriptor-specific cleanup.
    if(name==='desktopHud.closed'){receive(name,event);return;}
    if(event.nonce!==(own?.nonce??attempt?.nonce)||own&&event.id!==own.id)return;
    const snapshot=structuredClone(event);
    void currentNow(current).then(valid=>{
      if(ended||attempt!==opening||own&&own!==owned)return;
      if(isFrameReceipt&&receiptScope!==frameScope)return;
      if(!valid){expireOpening(expired);return;}
      receive(name,snapshot);
    });
  });
  function checkPending(){
    const attempt=opening;if(!attempt?.current||attempt.checking)return;
    attempt.checking=true;
    void currentNow(attempt.current).then(valid=>{
      if(opening===attempt&&!valid)expireOpening(expired);
    }).finally(()=>{attempt.checking=false;});
  }
  return {
    setVisibilityExpected(value:boolean){
      if(visibilityExpected===value)return;visibilityExpected=value;
      nextVisibilityCheck=value?deps.now()+visibilityInterval:Infinity;visibilityFailures=0;
      if(!value){availabilityRecoveryPending=false;availabilityUnavailableObserved=false;retireVisibilityRead();}
    },
    reconcileVisibilityAfterPowerChange(woke:boolean,held:boolean){
      const retired=frameScope;frameScope=new AbortController();frameHeld=held;
      framePowerRecheckRequested=false;
      availabilityRecoveryPending = false;
      availabilityUnavailableObserved = false;
      retireTemplateOrigin();
      placementFirstSeq=(owned?.seq??0)+1;
      firstFrameReceiptSeq=placementFirstSeq;
      if(owned)owned.sending=false;
      retired.abort();
      retireVisibilityRead();
      if(woke&&visibilityExpected)nextVisibilityCheck=deps.now();
    },
    advance(){
      checkPending();
      void verifyVisibility();
      for(const request of [...calls])if(deps.now()>=request.deadline)request.expire('原生 HUD 请求回执超时。');
      if(openingElapsed())expireOpening();
      if(deps.externalClock){
        const elapsed=deps.now()-lastSend;
        if(elapsed<0||elapsed>=(hudLayoutFields(prefs.ymcc).frametimeGraph?200:1000))void tick();
      }
    },
    clockUnavailable(reason:string){
      const hadOutput=!!owned||!!opening||!!creating;
      ++epoch;uncertain=true;stopTick();settle({confirmed:false,reason});
      for(const request of [...calls])request.expire(reason);
      if(owned)reclaim({id:owned.id,nonce:owned.nonce},owned.nonce);
      // A failing availability probe must not invalidate itself forever.
      if(hadOutput)changed();
    },
    async available(scope?:AbortSignal){
      const powerScope=frameScope.signal;
      const queryScope=scope?AbortSignal.any([powerScope,scope]):powerScope;
      if(ended||queryScope.aborted)return false;
      const observedEpoch=epoch,serial=++availabilitySerial;
      const current=()=>!ended&&!queryScope.aborted&&observedEpoch===epoch&&serial>=latestAvailability;
      const pending=creating;
      const createdId=pending?.earlyReady;
      const readStatus=()=>call<CreateStatus>('desktopHud.status',{},undefined,undefined,queryScope).catch(()=>null);
      let state=await readStatus();
      if(!current())return false;
      // A previously started probe must not overwrite a newer Native observation.
      latestAvailability=serial;
      rememberRevision(state?.createRevision);
      // Native can confirm a completed Create even if Ready and its reply were lost.
      if(pending&&creating===pending&&!pending.retiring&&!opening&&!owned&&emptyStatus(state)&&state?.hiddenConfirmed===true){
        if(createdId!=null||state.settledCreateNonce===pending.nonce||retiredByStatus(state,pending.createRevision))
          retireClosedCreate(pending,createdId??null,'独立 HUD 已关闭。');
        else if(pending.createRevision!==undefined&&state.createIdle===true&&!frameHeld){
          const expected=pending.createRevision;
          pending.retiring=true;
          try{
            const receipt=await call<{retired:boolean;createRevision:number}>('desktopHud.retireCreate',{createRevision:expected},undefined,undefined,queryScope).catch(()=>null);
            if(!current())return false;
            if(receipt===null&&creating===pending&&!opening&&!owned){
              state=await readStatus();
              if(!current())return false;
              rememberRevision(state?.createRevision);
            }
            const confirmed=receipt?.retired===true&&Number.isSafeInteger(receipt.createRevision)&&receipt.createRevision>expected;
            if(creating===pending&&!opening&&!owned&&(confirmed||receipt===null&&retiredByStatus(state,expected))){
              if(confirmed)rememberRevision(receipt.createRevision);
              retireClosedCreate(pending,null,'独立 HUD 已关闭。');
            }
          }finally{pending.retiring=false;}
        }
        if(!current())return false;
      }
      if(!owned&&!creating)uncertain=!emptyStatus(state);
      recoveryBlocked ||= state?.recoveryBlocked===true;
      const available = state?.available === true;
      // Preserve confirmed carrier observations across failed reads. The
      // visibility pulse still needs a positive reply to consume the edge.
      if (recoveryBlocked || state?.available === false) {
        availabilityRecoveryPending = false;
        availabilityUnavailableObserved = !recoveryBlocked;
      } else if (available) {
        if (availabilityUnavailableObserved && visibilityExpected && !owned)
          availabilityRecoveryPending = true;
        availabilityUnavailableObserved = false;
      }
      nativeAvailable = available;
      return nativeAvailable && (deps.scope === 'global' || !!deps.target());
    },
    visible:()=>!!owned?.actualVisible||uncertain,
    get recoveryBlocked(){return recoveryBlocked;},
    get retirementRevision(){return retirementRevision;},
    get opening(){return !!opening;},
    get hasOwnedWindow(){return !!owned;},
    get ownedPrepared(){return owned?.prepared;},
    waiting:()=>!uncertain&&!creating&&!!owned?.prepared&&!owned.actualVisible,
    state:():'shown'|'hidden'|'unknown'=>uncertain||creating?'unknown':owned?.actualVisible?'shown':'hidden',
    async setVisible(show:boolean,value:MonitorOutputPreferences,current?:MonitorOutputCurrent):Promise<OutputAck>{
      const createPower=show ? current?.startupPower??deps.captureCreatePower?.() : undefined;
      if(show&&deps.captureCreatePower&&!createPower)return {confirmed:false,reason:expired};
      if(current&&!await currentNow(current))return {confirmed:false,reason:expired};
      if(!show)return closeOwn('output-switch','监控输出切换。',current);
      if(createPower&&!createPower.current())return {confirmed:false,reason:expired};
      if(ended||opening||owned||uncertain||creating)return {confirmed:false,reason:'独立 HUD 仍在创建/关闭或状态不明。'};
      const target=deps.scope==='global'?null:deps.target();if((deps.scope!=='global'&&!target)||!nativeAvailable)return {confirmed:false,reason:'原生桌面 HUD 不可用。'};
      const nonce=deps.nonce();if(!/^[a-zA-Z0-9-]{16,80}$/.test(nonce))throw Error('Invalid desktop HUD nonce');
      let releaseClock:()=>void;
      try{releaseClock=deps.acquireClock?.()??(()=>{});}catch{return {confirmed:false,reason:'原生 HUD 时钟不可用。'};}
      const at=++epoch;prefs={...normalizeMonitorOutput(value),output:'ymcc',enabled:true};
      templateFirstSeq=1;lastTemplateRequest=0;templateBusy=null;templateReceipt=undefined;templateRejected=undefined;
      placementFirstSeq=1;lastPlacementRequest=0;
      firstFrameReceiptSeq=1;
      return new Promise(resolve=>{
        const timeout=deps.setTimer(()=>{if(opening?.epoch===at)expireOpening();},12000);
        const attempt:Opening={nonce,id:null,earlyReady:null,epoch:at,timer:timeout,deadline:deps.now()+12000,current,releaseClock,resolve,transport:new AbortController(),createRevision};
        opening=creating=attempt;
        const reclaimCreate=(result:{id:number;nonce:string})=>{if(attempt.closedId!==null&&result?.id!==attempt.closedId)reclaim(result,nonce);};
        void call<{id:number;nonce:string}>('desktopHud.create',{...scopedArgs(deps.scope==='global'?{scope:'global',nonce,createRevision}:{...target,nonce,createRevision},current),...createPower?.wire},reclaimCreate,()=>{if(creating===attempt)creating=null;},attempt.transport.signal).then(async result=>{
          if(!Number.isSafeInteger(result.id)||result.id<1||result.nonce!==nonce)throw Error('Invalid native HUD creation receipt');
          if(ended||epoch!==at||opening!==attempt){reclaimCreate(result);return;}
          // Keep the returned descriptor in this continuation while checking;
          // expiry must reclaim it even if the owner read throws or is late.
          if(current&&!await currentNow(current)){
            reclaimCreate(result);if(opening===attempt)expireOpening(expired);return;
          }
          if(ended||epoch!==at||opening!==attempt){reclaimCreate(result);return;}
          if(openingElapsed(attempt)){expireOpening(undefined,()=>reclaimCreate(result));return;}
          nextVisibilityCheck=deps.now()+visibilityInterval;visibilityFailures=0;
          owned={id:result.id,nonce,target,ready:false,painted:false,prepared:false,actualVisible:false,visibilityRevision:0,seq:0,sending:false,current,offSource:null};opening.id=result.id;
          if(opening.earlyReady===result.id){owned.ready=true;owned.offSource=deps.acquire();void tick();}
        }).catch(()=>{if(opening?.epoch===at){uncertain=true;settle({confirmed:false,reason:'原生 HUD 创建失败或回执丢失。'});void closeOwn('create-failed','原生 HUD 创建失败。');changed();}});
      });
    },
    updateAppearance(value:MonitorOutputPreferences){if(owned||opening){
      let normalized=normalizeMonitorOutput(value);
      if((prefs.ymccTemplateRevision??0)>(normalized.ymccTemplateRevision??0))return;
      let next=normalized.ymcc;
      if((prefs.ymcc.dragRevision??0)>(next.dragRevision??0)){const p=admitHudDragPlacement(prefs.ymcc);if(p)next={...next,...p};}
      const updated={...normalized,output:prefs.output,enabled:prefs.enabled,ymcc:next};
      if(equalSettingsDocuments(updated,prefs))return;
      prefs=updated;
      retireTemplateOrigin();
    }},
    async dispose(){if(ended)return;retireVisibilityRead();const ack=await closeOwn('owner-disposed','YMCC 输出所有者释放。');ended=true;off();return ack;},
    inspect:()=>({nativeAvailable,recoveryBlocked,retirementRevision,visibilityRecoveryRevision,visibilityHealth:{expected:visibilityExpected,intervalMs:visibilityInterval,checking:!!visibilityCheck,failures:visibilityFailures,repairs:visibilityRepairs,maxRepairs:maxVisibilityRepairs},opening:!!opening,creating:!!creating,owned:owned?{id:owned.id,scope:deps.scope??'game',target:owned.target?{...owned.target}:null,ready:owned.ready,painted:owned.painted,prepared:owned.prepared,actualVisible:owned.actualVisible}:null,uncertain,timer:timer!==null,pendingCalls:calls.size}),
  };
}
