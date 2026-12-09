import {wallpaperPowerBlocked} from './wallpaperPowerPolicy';
import {invoke,on,IpcPostError,IpcTimeoutError} from './ipc';
import {subscribeGameMediaResume} from './gameMediaPreparationPolicy';
import {onSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,getSharedPowerLifecycle,sharedPowerOperationKey,sharedPowerWriteScope,type SharedPowerWriteScope,type SharedPowerLifecycleSnapshot} from './powerLifecycleState';
import {SteamWallpaperDelivery} from './steamWallpaperDelivery';
import {registerDeckyMirrorExtension} from './deckyMirrorExtensions';
import type {MirrorPeer} from './deckyMirrorRelay';
import {sharedGameMedia,steamWallpaperEnabled,gameMediaPairComplete,hasWallpaperBinding,type GameMediaEntry,type SharedGameMedia,type SteamMediaDemand,wallpaperTargetKey} from './sharedGameMedia';
import type {WallpaperTarget} from './steamMediaSource';
import {getBackgroundOpacity,getBackgroundBlur} from './background';

// A shortcut must come from the current account's VDF. Unknown EXEs enter the
// shared owner's identification queue, rather than identifying on the render path.
export async function resolveWallpaperTarget(id:string,name:string,call=invoke,
  scope:SharedPowerWriteScope|null=sharedPowerWriteScope(getSharedPowerLifecycle())):Promise<WallpaperTarget|null>{
  if(!/^\d{1,20}$/.test(id))return null;
  const numeric=BigInt(id);if(numeric<=0n||numeric>18446744073709551615n)return null;
  if(numeric<=2147483647n)return {appId:Number(numeric),name,verified:true};
  const local=await call<{executable?:string;name?:string;appId?:number;verified?:boolean;shortcutAppId?:string;steamAccount?:string;accountId?:string}>('gameMedia.shortcut',{gameId:id,...(scope?{powerScope:scope}:{})},{timeoutMs:5000});
  if(!local.executable)return null;
  return {appId:local.verified&&Number.isSafeInteger(local.appId)&&Number(local.appId)>0&&Number(local.appId)<=0x7fffffff?local.appId!:0,name:local.name||name,executable:local.executable,verified:local.verified===true,sourceTier:2,catalogSource:'steam-shortcut',shortcutAppId:local.shortcutAppId,steamAccount:local.steamAccount||local.accountId};
}
export interface SteamWallpaperForegroundProof {source:string;known:boolean;foreground:boolean;current:boolean;mode:string;pid:number;birth:string;window:string;ownerEpoch:string;revision:number;reason?:string;}
export function steamWallpaperForegroundProof(raw:any):SteamWallpaperForegroundProof|null {
  if(!raw||raw.source!=='native-steam-bigpicture-foreground'||typeof raw.known!=='boolean'||typeof raw.foreground!=='boolean'||typeof raw.current!=='boolean'||!['bigpicture','desktop','unknown','stopped'].includes(raw.mode)||!Number.isSafeInteger(raw.pid)||raw.pid<0||raw.pid>0xffffffff||typeof raw.birth!=='string'||typeof raw.window!=='string'||typeof raw.ownerEpoch!=='string'||!raw.ownerEpoch||new TextEncoder().encode(raw.ownerEpoch).length>128||!Number.isSafeInteger(raw.revision)||raw.revision<0)return null;
  return raw;
}
export function steamWallpaperForegroundAllowed(raw:any){const value=steamWallpaperForegroundProof(raw);return !!value&&value.known&&value.foreground&&value.current&&value.mode==='bigpicture'&&value.pid>0&&/^[1-9][0-9]{0,19}$/.test(value.birth)&&/^[1-9][0-9]{0,19}$/.test(value.window)&&BigInt(value.window)<=18446744073709551615n&&BigInt(value.birth)<=18446744073709551615n;}
interface WallpaperHostPorts {
  invoke:typeof invoke;
  media:Pick<SharedGameMedia,'lookup'|'ensure'|'subscribe'|'playbackFailed'>&Partial<Pick<SharedGameMedia,'selectSteamTarget'|'prewarm'|'retryWhen'|'automaticPreparationEnabled'>>;
  enabled:()=>boolean;
  register:typeof registerDeckyMirrorExtension;
  appearance:()=>{opacity:number;blur:number};
  inventory:()=>void;
  now:()=>number;
  deliveryNow:()=>number;
  readForeground:(signal:AbortSignal)=>Promise<unknown>;
  onForeground:(handler:(value:unknown)=>void)=>()=>void;
  schedule:typeof setTimeout;cancel:typeof clearTimeout;
  onResume:(handler:(event:{generation?:number})=>void)=>()=>void;
  onPower:(handler:(state:SharedPowerLifecycleSnapshot)=>void,onReadyRecheck?:(state:SharedPowerLifecycleSnapshot)=>void)=>()=>void;
  readPower?:typeof getSharedPowerLifecycle;
}
function wallpaperDeliveryPowerKey(state:SharedPowerLifecycleSnapshot|null){
  if(!state||state.scopeReadbackPending)return undefined;
  // Older public Ready envelopes omit the ordinals. This is a local identity,
  // not a Native scope or permission to fabricate ordinals on the wire.
  return sharedPowerOperationKey({...state,suspendSerial:state.suspendSerial??0,observedNotificationSequence:state.observedNotificationSequence??0});
}
function selectedWallpaperRead(target:WallpaperTarget){
  if(target.catalogSource!=='steam-shortcut'||target.appId!==0||!target.executable)return target;
  // An explicit AppID (even zero) disables the native read-only EXE fallback.
  const {appId: _appId,...local}=target;
  return {...local,currentGameWallpaper:true as const};
}
export function startSteamWallpaperHost(overrides:Partial<WallpaperHostPorts>={}){
  const port:WallpaperHostPorts={now:Date.now,deliveryNow:()=>globalThis.performance.now(),schedule:(...args)=>globalThis.setTimeout(...args),cancel:timer=>globalThis.clearTimeout(timer),invoke,media:sharedGameMedia,enabled:()=>steamWallpaperEnabled()&&!wallpaperPowerBlocked(),register:registerDeckyMirrorExtension,appearance:()=>({opacity:getBackgroundOpacity(),blur:getBackgroundBlur()}),inventory:()=>sharedGameMedia.changed('inventory'),readForeground:signal=>invoke('gameMedia.steamForeground',{}, {timeoutMs:5000,signal}),onForeground:handler=>typeof window==='undefined'?()=>{}:on('gameMedia.steamForegroundChanged',handler),onResume:handler=>typeof window==='undefined'?()=>{}:subscribeGameMediaResume(handler,on),onPower:(handler,onReadyRecheck)=>onSharedPowerLifecycle(handler,{observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck}),...overrides};
  // Existing Ready-only integrations retain their callback. Production
  // consumes the public current facts, including same-generation revocation.
  const legacyResume=!!overrides.onResume&&!overrides.onPower;
  const readPower=overrides.readPower??getSharedPowerLifecycle;
  let deliveryPowerKey:string|undefined;
  const deliveryPermit=()=>{
    if(legacyResume)return undefined;
    const key=deliveryPowerKey;
    return ()=>key!==undefined&&deliveryPowerKey===key&&wallpaperDeliveryPowerKey(readPower())===key;
  };
  let powerAdmitted=legacyResume,powerSeen=false,powerGeneration=0,powerSuspendSerial=0,powerNotificationSequence=-1;
  let powerAdmissionRevision=0;let shortcutReadScope:SharedPowerWriteScope|null=null;
  const playbackEnabled=()=>powerAdmitted&&port.enabled();
  // Scopes local ordering only; peer/runId continue to own transport identity.
  const stateOwner=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  let peer:MirrorPeer|null=null,ended=false,ready=false,epoch=0,announced:boolean|undefined,resumeGeneration=0,inventoryVisible=false,stateRevision=0;
  let lastFrame:{signature:string;message:Record<string,unknown>}|null=null;
  let settingsView:{ready:boolean;enabled:boolean;opacity:number;blur:number}|null=null;
  type PlaybackFallback={assetId:string;bindingRevision:number};
  type PlaybackRevisit={value:PlaybackFallback;at:number;windowMs:number;offered:boolean};
  let context:{seq:number;appId:string;name:string;visible:boolean;key?:string;target?:Promise<WallpaperTarget|null>;retryPreparation?:boolean;fallback?:PlaybackFallback;revisitFallback?:PlaybackRevisit}|null=null;
  // Once offered, the original can cover one short revisit without reopening
  // the stalled derivative. A pending lookup only covers a quick same-card reissue.
  const offeredFallbackRevisitMs=20000,pendingFallbackReissueMs=3000;
  let recentFallback:{appId:string;value:PlaybackFallback;at:number;offeredOriginal:boolean;left:boolean;withdrawnEpoch?:string}|null=null;
  const canRevisitOffered=(hint:NonNullable<typeof recentFallback>,appId:string)=>{
    const age=port.now()-hint.at;
    return hint.appId===appId&&hint.offeredOriginal&&age>=0&&age<offeredFallbackRevisitMs;
  };
  // One selected publication owns lookup and ensure until they settle. Dirty
  // notifications invalidate its result and retain one fresh trailing read.
  let publication:{selection:NonNullable<typeof context>;dirty:boolean}|null=null;
  const cancelPublication=()=>{++epoch;publication=null;};
  let delivered:{key:string;assetId:string;bindingRevision:number;kind?:string;seq:number;reducedPlayback?:true}|null=null;
  type FailureHandoff={selection:NonNullable<typeof context>;failed:NonNullable<typeof delivered>;demand:SteamMediaDemand;attempt:number};
  let failureHandoff:FailureHandoff|null=null,failureTimer:ReturnType<typeof setTimeout>|null=null,failureVersion=0;
  const cancelFailureHandoff=()=>{++failureVersion;if(failureTimer!==null)port.cancel(failureTimer);failureTimer=null;failureHandoff=null;};
  const ownsFailure=(value:FailureHandoff)=>failureHandoff===value&&!ended&&ready&&!!peer&&playbackEnabled()&&context===value.selection&&value.selection.visible&&value.demand.current?.()===true;
  const sameFailedAsset=(entry:GameMediaEntry,value:FailureHandoff)=>entry.ready===true&&entry.key===value.failed.key&&entry.bindingRevision===value.failed.bindingRevision&&entry.asset?.id===value.failed.assetId&&entry.asset?.kind===value.failed.kind;
  const sendWallpaperReply=(target:MirrorPeer,message:Record<string,unknown>)=>{
    const needsPower=message.enabled===true||message.type==='wallpaper-foreground-hint';
    const state=needsPower&&!legacyResume?readPower():null;
    const powerScope=sharedPowerWriteScope(state),powerPublicationRevision=state?.publicationRevision;
    const wire=powerScope&&wallpaperDeliveryPowerKey(state)===deliveryPowerKey&&
      typeof powerPublicationRevision==='number'&&Number.isSafeInteger(powerPublicationRevision)&&powerPublicationRevision>=0
      ?{powerScope,powerPublicationRevision}:{};
    return port.invoke<boolean>('deckySidebar.mirrorReply',{connection:target.connection,message:{...message,runId:target.runId},...wire},{timeoutMs:5000});
  };
  const delivery=new SteamWallpaperDelivery({now:port.deliveryNow,schedule:port.schedule,cancel:port.cancel,send:sendWallpaperReply});
  let selectionRetry:{handle:ReturnType<typeof setTimeout>}|null=null;
  const cancelSelectionRetry=()=>{const retry=selectionRetry;selectionRetry=null;if(retry)port.cancel(retry.handle);};
  const retrySelection=(current:NonNullable<typeof context>)=>{
    if(selectionRetry!==null||ended||current!==context||!current.visible||!foregroundTicket||!playbackEnabled()||!peer)return;
    const retry={handle:port.schedule(()=>{
      // A queued callback can outlive OFF and see the same selection reopened.
      if(selectionRetry!==retry)return;
      selectionRetry=null;
      if(!ended&&current===context&&current.visible&&playbackEnabled()&&peer)void publish();
    },20000)};
    selectionRetry=retry;
  };
  const wire=(message:Record<string,unknown>)=>({...message,foreground:!!foregroundTicket,stateOwner,stateRevision});
  const reply=(message:Record<string,unknown>,force=false)=>{
    if(!peer||ended)return;
    delivery.put(message.type==='wallpaper-ready'?'ready':message.type==='wallpaper-context-accepted'?'context-receipt':'frame',wire(message),force,undefined,message.enabled===true?deliveryPermit():undefined);
  };
  const announce=(force=false,contextSeq?:number,requestContext=false)=>{if(!peer||ended)return;const enabled=ready&&playbackEnabled();if(!force&&enabled===announced)return;if(enabled!==announced)++stateRevision;announced=enabled;reply({type:'wallpaper-ready',enabled,...(contextSeq!==undefined?{contextSeq}:{}),...(requestContext?{requestContext:true}:{})},force);};
  const output=(message:Record<string,unknown>)=>{
    if(!peer||ended)return;
    const packet=wire(message),signature=JSON.stringify(packet);
    if(signature===lastFrame?.signature)return;
    lastFrame={signature,message};
    delivery.put('frame',packet,false,signature,message.enabled===true?deliveryPermit():undefined);
  };
  let foregroundTicket:SteamMediaDemand|null=null,foregroundKnown=false,foregroundVersion=0;
  let nativeEpoch='',nativeRevision=-1,foregroundHintRevision=-1;
  let deferredForegroundHint:SteamWallpaperForegroundProof|null=null;
  let foregroundPromptUnanswered=false;
  let hiddenReadyRecheck:'initial'|{generation:number;suspendSerial:number;admissionRevision?:number}|null=null,foregroundRecheckPeer:MirrorPeer|null=null;
  let pendingHiddenRead:{eligible:()=>boolean;recovery:boolean;readyConfirmed:boolean;controller:AbortController}|null=null;
  const cancelHiddenRead=()=>{const retired=pendingHiddenRead;pendingHiddenRead=null;retired?.controller.abort();};
  let exhaustedHiddenRead:{eligible:()=>boolean;recovery:boolean}|null=null;
  type ForegroundHintWork={timer:ReturnType<typeof setTimeout>|null;originalReplyPending?:()=>boolean};
  let pendingForegroundHint:ForegroundHintWork|null=null;
  const cancelForegroundHint=()=>{
    const hint=pendingForegroundHint;pendingForegroundHint=null;
    if(hint?.timer!=null)port.cancel(hint.timer);
  };
  let refusedRevision=-1,refusalRecheckUsed=false;
  const retiredNativeEpochs=new Set<string>();
  let foregroundRead:{version:number;peer:MirrorPeer;controller:AbortController}|null=null;
  let foregroundRetryTimer:ReturnType<typeof setTimeout>|null=null,foregroundRetries=0,foregroundRetryExhausted=false;
  const transportUnavailable='foreground-transport-unavailable',changedDuringRead='foreground-changed-during-read';
  let foregroundRetryStatus:typeof transportUnavailable|typeof changedDuringRead|null=null;
  const cancelForegroundRetry=()=>{if(foregroundRetryTimer!==null)port.cancel(foregroundRetryTimer);foregroundRetryTimer=null;foregroundRetries=0;foregroundRetryExhausted=false;foregroundRetryStatus=null;};
  const clearForeground=()=>{cancelForegroundRetry();const hadTicket=foregroundTicket!==null;++foregroundVersion;const retired=foregroundRead;foregroundRead=null;retired?.controller.abort();foregroundKnown=false;foregroundTicket=null;recentFallback=null;cancelFailureHandoff();cancelSelectionRetry();cancelPublication();delivered=null;inventoryVisible=false;if(hadTicket)port.media.selectSteamTarget?.(null);if(context){
    // The next foreground ticket can resolve this shortcut to a different canonical media key.
    context.target=undefined;context.key=undefined;context.retryPreparation=false;context.revisitFallback=undefined;
  }};
  const selectedDemand=(selection:NonNullable<typeof context>):SteamMediaDemand=>{const ticket=foregroundTicket!;return {...ticket,current:()=>foregroundTicket===ticket&&!ended&&ready&&!!peer&&playbackEnabled()&&context===selection&&selection.visible};};
  const foregroundReadRaced=(proof:SteamWallpaperForegroundProof|null)=>
    !!proof&&proof.reason===changedDuringRead&&!proof.known&&!proof.foreground&&!proof.current&&proof.mode==='unknown'&&proof.pid===0&&proof.birth==='0'&&proof.window==='0';
  const rememberForegroundRevision=(proof:SteamWallpaperForegroundProof)=>{
    if(retiredNativeEpochs.has(proof.ownerEpoch)||proof.revision<nativeRevision||nativeEpoch!==''&&proof.ownerEpoch!==nativeEpoch&&proof.revision===nativeRevision)return false;
    if(nativeEpoch&&nativeEpoch!==proof.ownerEpoch){retiredNativeEpochs.add(nativeEpoch);if(retiredNativeEpochs.size>16)retiredNativeEpochs.delete(retiredNativeEpochs.values().next().value!);}
    nativeEpoch=proof.ownerEpoch;nativeRevision=proof.revision;return true;
  };
  const acceptForeground=(proof:SteamWallpaperForegroundProof|null)=>{
    if(ended||!ready||!peer||!playbackEnabled()||!context?.visible||proof&&!rememberForegroundRevision(proof))return false;
    const allowed=!!proof&&proof.revision>refusedRevision&&steamWallpaperForegroundAllowed(proof);
    if(foregroundKnown&&allowed===(foregroundTicket!==null)&&(!allowed||foregroundTicket!.demandEpoch===proof!.ownerEpoch&&foregroundTicket!.demandRevision===proof!.revision))return true;
    const hint=recentFallback;
    const revisit=allowed&&hint&&hint.withdrawnEpoch===proof?.ownerEpoch&&canRevisitOffered(hint,context.appId)
      ?{value:hint.value,at:hint.at,windowMs:offeredFallbackRevisitMs,offered:false}:undefined;
    clearForeground();foregroundKnown=true;
    if(revisit)context.revisitFallback=revisit;
    if(allowed)foregroundTicket={demandConsumer:'steam',demandEpoch:proof!.ownerEpoch,demandRevision:proof!.revision};
    ++stateRevision;lastFrame=null;announce(true,context.seq);void publish();return true;
  };
  const reportForegroundUnavailable=(selection:NonNullable<typeof context>)=>{
    if(foregroundRetryStatus)output({type:'wallpaper',enabled:true,contextSeq:selection.seq,appId:selection.appId,entry:null,status:foregroundRetryStatus});
  };
  const requestForeground=(afterRefusal=false)=>{
    if(foregroundRead||foregroundRetryTimer!==null||foregroundRetryExhausted||ended||!ready||!peer||!playbackEnabled()||!context?.visible)return;
    // The proof and its retry budget belong to this visible Steam window,
    // not an AppID. Card changes only replace the eventual media selection.
    const work={version:foregroundVersion,peer,controller:new AbortController()};foregroundRead=work;
    const currentSelection=()=>!ended&&ready&&foregroundVersion===work.version&&peer===work.peer&&context?.visible&&playbackEnabled()?context:null;
    const unavailable=(status:typeof foregroundRetryStatus)=>{
      const selection=currentSelection();if(foregroundRead!==work||!selection)return;foregroundRead=null;
      if(afterRefusal)return; // The native veto already acknowledged this context.
      // Neither transport loss nor a superseded read certifies a native veto.
      // Keep playback denied and use this visible demand's finite retry budget.
      foregroundKnown=false;foregroundRetryStatus=status;
      reportForegroundUnavailable(selection);
      const delay=[1000,5000,20000][foregroundRetries++];
      if(delay===undefined){foregroundRetryExhausted=true;return;}
      const timer=port.schedule(()=>{if(foregroundRetryTimer!==timer||!currentSelection())return;foregroundRetryTimer=null;requestForeground();},delay);foregroundRetryTimer=timer;
    };
    void port.readForeground(work.controller.signal).then(value=>{
      if(foregroundRead!==work||!currentSelection())return;
      const proof=steamWallpaperForegroundProof(value);
      if(foregroundReadRaced(proof)||!acceptForeground(proof)){unavailable(changedDuringRead);return;}
      if(foregroundRead===work)foregroundRead=null;
    }).catch(()=>unavailable(transportUnavailable));
  };
  const hintForeground=(proof:SteamWallpaperForegroundProof,rebinding=false)=>{
    if(ended||!ready||!peer||context?.visible||!playbackEnabled()||proof.revision<=foregroundHintRevision)return;
    // The renderer may have withdrawn while CEF was blurred. A native edge
    // can ask it to recheck, but cannot create a context or authorize media.
    cancelForegroundHint();foregroundHintRevision=proof.revision;
    const target=peer,revision=stateRevision,permit=deliveryPermit();
    const work:ForegroundHintWork={timer:null};pendingForegroundHint=work;
    const current=()=>pendingForegroundHint===work&&!ended&&peer===target&&stateRevision===revision&&permit?.()!==false&&
      !context?.visible&&playbackEnabled()&&nativeEpoch===proof.ownerEpoch&&nativeRevision===proof.revision;
    const finish=()=>{if(pendingForegroundHint===work)cancelForegroundHint();};
    const send=(retried=false)=>{
      void Promise.resolve().then(async()=>{
        if(!current()){finish();return;}
        if(!rebinding)work.originalReplyPending=current;
        let accepted=false;
        try{accepted=await sendWallpaperReply(target,{type:'wallpaper-foreground-hint',hintRevision:proof.revision})===true;}catch{}
        work.originalReplyPending=undefined;
        if(accepted&&!rebinding&&current())foregroundPromptUnanswered=true;
        if(accepted||retried||!current()){finish();return;}
        // The foreground edge may not repeat after a short IPC refusal. Retry
        // only the prompt once, without polling or reading media in the host.
        const timer=port.schedule(()=>{if(work.timer!==timer)return;work.timer=null;send(true);},250);
        work.timer=timer;
      }).catch(finish);
    };
    send();
  };
  const flushDeferredForegroundHint=()=>{
    const hint=deferredForegroundHint;
    if(!hint||!ready||!peer||!powerAdmitted)return;
    deferredForegroundHint=null;hintForeground(hint);
  };
  const recheckForegroundAfterRebind=(target:MirrorPeer,recovery=false)=>{
    const revision=stateRevision;
    const sequence=powerNotificationSequence;
    const stillWanted=()=>!ended&&ready&&peer===target&&stateRevision===revision&&
      !context?.visible&&playbackEnabled()&&nativeRevision<0;
    const eligible=()=>stillWanted()&&(!recovery||sequence===powerNotificationSequence);
    if(!eligible()||!recovery&&foregroundRecheckPeer===target)return;
    foregroundRecheckPeer=target;
    cancelHiddenRead();
    const work={eligible,recovery,readyConfirmed:false,controller:new AbortController()};pendingHiddenRead=work;
    const current=()=>pendingHiddenRead===work&&eligible();
    // A recreated host or peer may have missed the only foreground edge.
    // Retry a transport loss or revision race once, never a native veto.
    void (async()=>{
      let transportFailures=0;
      for(let attempt=0;attempt<(recovery?1:2)&&current();++attempt){
        let raw:unknown;
        try{raw=await port.readForeground(work.controller.signal);}
        catch(error){if(error instanceof IpcPostError||error instanceof IpcTimeoutError){++transportFailures;continue;}return;}
        const proof=steamWallpaperForegroundProof(raw);
        if(foregroundReadRaced(proof))continue;
        if(current()&&proof&&steamWallpaperForegroundAllowed(proof)&&rememberForegroundRevision(proof))hintForeground(proof,true);
        return;
      }
      if(transportFailures===(recovery?1:2)&&current()){
        if(work.readyConfirmed){
          pendingHiddenRead=null;
          recheckForegroundAfterRebind(target,true);
        }else exhaustedHiddenRead={eligible:stillWanted,recovery};
      }
    })().finally(()=>{if(pendingHiddenRead===work)pendingHiddenRead=null;});
  };
  const flushHiddenReadyRecheck=()=>{
    if(!hiddenReadyRecheck||!ready||!powerAdmitted||!peer)return;
    const request=hiddenReadyRecheck;
    hiddenReadyRecheck=null;
    if(request!=='initial'&&request.generation===powerGeneration&&request.suspendSerial===powerSuspendSerial&&
      (request.admissionRevision===undefined||request.admissionRevision===powerAdmissionRevision))return;
    recheckForegroundAfterRebind(peer,request!=='initial');
  };
  const onForegroundNotice=(raw:unknown)=>{
    const proof=steamWallpaperForegroundProof(raw);
    if(!context?.visible){
      if(!proof||ended||!port.enabled()||!rememberForegroundRevision(proof))return;
      const allowed=steamWallpaperForegroundAllowed(proof);
      exhaustedHiddenRead=null;
      // Native deduplicates equal facts. Power, host Ready and initial attach
      // can settle in any order. Retain one prompt, never playback authority.
      deferredForegroundHint=allowed?proof:null;
      if(allowed)flushDeferredForegroundHint();
      else{recentFallback=null;foregroundPromptUnanswered=false;cancelForegroundHint();}
      return;
    }
    if(!proof||!foregroundReadRaced(proof)){acceptForeground(proof);return;}
    if(ended||!ready||!peer||!playbackEnabled()||!context?.visible||proof.revision<=refusedRevision||
      foregroundKnown&&proof.revision<=nativeRevision||!rememberForegroundRevision(proof))return;
    // This notice says the observation lost a revision race, not that Steam blurred.
    // Keep an existing read or retry, but don't play a frame from a superseded proof.
    if(foregroundKnown){clearForeground();++stateRevision;lastFrame=null;}
    foregroundRetryStatus=changedDuringRead;reportForegroundUnavailable(context);requestForeground();
  };
  const refuseForeground=(entry:GameMediaEntry&{reason?:unknown},demand:SteamMediaDemand)=>{
    // Native resolve checks the ticket independently of the last pushed proof.
    // If it rejects that proof, only a newer fact can read media again. Spend
    // one direct read per visible interval to cover a missed native notice.
    const nativeRefusal=entry.reason==='media-steam-foreground-inactive';
    if(nativeRefusal)refusedRevision=Math.max(refusedRevision,demand.demandRevision);
    acceptForeground(null);
    if(nativeRefusal&&!refusalRecheckUsed){refusalRecheckUsed=true;requestForeground(true);}
  };
  const retryFailure=(value:FailureHandoff)=>{
    if(!ownsFailure(value)||failureTimer!==null||value.attempt>=3)return;
    const delay=[1000,5000,20000][value.attempt++];
    const version=++failureVersion;
    failureTimer=port.schedule(()=>{if(version!==failureVersion||!ownsFailure(value))return;++failureVersion;failureTimer=null;void reportFailure(value,true);},delay);
  };
  async function reportFailure(value:FailureHandoff,recheck=false){
    if(!ownsFailure(value))return;
    try{
      if(recheck){
        const target=await value.selection.target;
        if(!ownsFailure(value))return;
        if(!target){cancelFailureHandoff();void publish();return;}
        const cached=await port.media.lookup(selectedWallpaperRead(target),value.demand);
        if(!ownsFailure(value))return;
        // Lost ACK is not permission to repeat a write. Read the exact key,
        // asset and revision first. A committed edit has a new revision; the
        // native Store.edit CAS also rejects a late competing old write.
        if(!sameFailedAsset(cached,value)){cancelFailureHandoff();void publish();return;}
      }
      await port.media.playbackFailed(value.failed,value.demand);
      if(ownsFailure(value))cancelFailureHandoff();
    }catch{retryFailure(value);}
  }
  async function publish(){
    const at=++epoch,current=context;if(!ready||ended||!peer){publication=null;return;}
    if(!playbackEnabled()||!current||!current.visible){publication=null;cancelFailureHandoff();cancelSelectionRetry();inventoryVisible=false;port.media.selectSteamTarget?.(null);delivered=null;output({type:'wallpaper',enabled:playbackEnabled(),contextSeq:current?.seq??0,appId:current?.appId,entry:null});return;}
    if(!foregroundKnown){publication=null;requestForeground();return;}
    if(!foregroundTicket){publication=null;delivered=null;output({type:'wallpaper',enabled:true,contextSeq:current.seq,appId:current.appId,entry:null,status:'steam-not-foreground'});return;}
    const scopedShortcut=!legacyResume&&Number(current.appId)>0x7fffffff;
    const shortcutScope=shortcutReadScope,shortcutKey=deliveryPowerKey;
    const shortcutCurrent=()=>{
      if(!scopedShortcut)return true;
      const live=readPower(),scope=sharedPowerWriteScope(live);
      return !!shortcutScope&&!!scope&&!!shortcutKey&&wallpaperDeliveryPowerKey(live)===shortcutKey&&
        shortcutScope.every((value,index)=>value===scope[index]);
    };
    if(!shortcutCurrent())return;
    const demand=selectedDemand(current);
    if(publication?.selection===current){publication.dirty=true;return;}
    const work={selection:current,dirty:false};publication=work;
    try{
      if(!inventoryVisible){inventoryVisible=true;port.inventory();}
      // Keep this promise only for this selection event. Reconnects/new contexts
      // recheck the active Steam account; unrelated media updates reuse it.
      let shortcutFailure:'shortcut-read-timeout'|'shortcut-read-unavailable'|undefined;
      if(!current.target){
        cancelSelectionRetry();
        const pending:Promise<WallpaperTarget|null>=resolveWallpaperTarget(current.appId,current.name,port.invoke,shortcutScope).then(target=>{
          if(!shortcutCurrent()){
            if(current.target===pending)current.target=undefined;
            return null;
          }
          // A missing shortcut is an observation, not a permanent cache entry.
          // The next existing media notification may carry a repaired mapping.
          // Keep successful targets cached; do not add polling or title guesses.
          if(target===null&&current.target===pending)current.target=undefined;
          return target;
        }).catch(error=>{
          shortcutFailure=error instanceof IpcTimeoutError?'shortcut-read-timeout':'shortcut-read-unavailable';
          if(current.target===pending){current.target=undefined;if(shortcutCurrent())retrySelection(current);}return null;
        });
        current.target=pending;
      }
      const target=await current.target;
      if(at!==epoch||ended||current!==context||!playbackEnabled()||!demand.current?.()||!shortcutCurrent())return;
      port.media.selectSteamTarget?.(target);
      let cacheFailure:'media-read-timeout'|'media-read-unavailable'|undefined;
      const readTarget=target?selectedWallpaperRead(target):null;
      const playbackFallback=current.fallback??current.revisitFallback?.value;
      const cached=readTarget?await port.media.lookup(playbackFallback?{...readTarget,wallpaperPlaybackFallback:playbackFallback}:readTarget,demand).catch(error=>{
        cacheFailure=error instanceof IpcTimeoutError?'media-read-timeout':'media-read-unavailable';return null;
      }):null;
      if(at!==epoch||ended||current!==context||!playbackEnabled()||!demand.current?.())return;
      if(cached?.status==='consumer-inactive'){refuseForeground(cached,demand);return;}
      if(cacheFailure)retrySelection(current);else if(target)cancelSelectionRetry();
      if(current.fallback&&cached&&(cached.bindingRevision!==current.fallback.bindingRevision||
         cached.asset?.reducedPlayback===true&&cached.asset.id!==current.fallback.assetId)){
        // Rebuilding a derivative keeps the original binding revision. Its new
        // asset ID must not inherit the previous file's one-shot fallback.
        if(recentFallback?.value===current.fallback)recentFallback=null;
        current.fallback=undefined;
      }
      if(current.revisitFallback&&!cacheFailure){
        // Native rechecks the current derivative id and binding revision. Do
        // not suppress preparation if this one-shot hint no longer applies.
        // A failed read says nothing about the binding; its retry uses the same hint.
        if(!cached?.ready||cached.deleted||cached.asset?.kind!=='video'||cached.asset.reducedPlayback||
           cached.bindingRevision!==current.revisitFallback.value.bindingRevision||!cached.url?.trim())current.revisitFallback=undefined;
      }
      current.key=cached?.key||(target?wallpaperTargetKey(target):undefined);
      const failed=failureHandoff;if(failed&&cached&&!sameFailedAsset(cached,failed))cancelFailureHandoff();
      const send=(entry:GameMediaEntry|null)=>{
        if(entry&&failureHandoff&&sameFailedAsset(entry,failureHandoff))entry={...entry,ready:false,status:'playback-failed'};
        if(entry?.key)current.key=entry.key;
        // A superseded binding can still say ready after the HTTP server has refused its URL.
        const frame=entry?.ready===true&&!entry.deleted&&entry.asset&&typeof entry.url==='string'&&entry.url.trim()
          ? {assetId:entry.asset.id,revision:entry.asset.revision,url:entry.url,kind:entry.asset.kind,playback:entry.playback,bindingRevision:entry.bindingRevision,...(entry.asset.reducedPlayback===true?{reducedPlayback:true,recoverOriginal:true} as const:{})}
          : null;
        delivered=frame&&entry?{key:entry.key,assetId:frame.assetId,bindingRevision:frame.bindingRevision,kind:frame.kind,seq:current.seq,reducedPlayback:frame.reducedPlayback}:null;
        if(current.revisitFallback&&frame?.kind==='video'&&!frame.reducedPlayback)current.revisitFallback.offered=true;
        if(recentFallback&&current.fallback===recentFallback.value&&frame?.kind==='video'&&!frame.reducedPlayback)
          recentFallback.offeredOriginal=true;
        const fallback=current.fallback;
        const fallbackFromAssetId=fallback&&frame?.kind==='video'&&!frame.reducedPlayback&&frame.assetId!==fallback.assetId&&
          frame.bindingRevision===fallback.bindingRevision?fallback.assetId:undefined;
        const status=target===null?shortcutFailure??'shortcut-target-missing':
          cacheFailure??(!frame&&entry?.ready?'media-url-unavailable':entry?.status??'missing');
        output({type:'wallpaper',enabled:true,contextSeq:current.seq,appId:current.appId,entry:frame,...port.appearance(),status,...(fallbackFromAssetId?{fallbackFromAssetId}:{})});
      };
      const needsPreparation=(entry:GameMediaEntry|null)=>!entry?.deleted&&!entry?.currentGameWallpaperFallback&&!(entry&&hasWallpaperBinding(entry)&&!entry.refreshRequested&&gameMediaPairComplete(entry,port.now()));
      current.retryPreparation=false;
      send(cached);
      if(current.fallback||current.revisitFallback)return;
      if(cached&&failureHandoff&&sameFailedAsset(cached,failureHandoff))return;
      if(!cacheFailure&&target&&(target.appId>0||target.executable)&&needsPreparation(cached)){
        const deadline=Number(cached?.status==='pending'?cached.leaseUntil:cached?.retryAt)||0;
        if(deadline>port.now()){current.retryPreparation=true;port.media.retryWhen?.(deadline);return;}
        // With preparation disabled, ensure would only repeat the local read.
        // An unresolved shortcut has a different display projection; keep its exact read.
        if(readTarget===target&&port.media.automaticPreparationEnabled?.()===false)return;
        current.retryPreparation=true;
        const result=await port.media.ensure(target,'steam',true,true,demand).catch(()=>null);
        // A failed complement read says nothing about the cache already sent.
        // Only a resolved result can replace or explicitly revoke that frame.
        if(result&&at===epoch&&!ended&&current===context&&playbackEnabled()&&demand.current?.()){
          if(result.status==='consumer-inactive'){refuseForeground(result,demand);return;}
          current.retryPreparation=needsPreparation(result);
          send(result);
        }
      }
    }finally{
      // A revoked chain cannot clear or delay its replacement. Do not reuse
      // pending cache/preparation results as the cache after a dirty event.
      if(publication===work){
        publication=null;
        if(work.dirty&&!ended&&ready&&peer&&current===context&&current.visible&&playbackEnabled())void publish();
      }
    }
  }
  const off=port.register({prefix:'wallpaper.',connected(value){
    // Native attach can confirm the same live transport after App readiness.
    if(value.connected!==false&&peer&&value.connection===peer.connection&&value.runId===peer.runId&&value.connectionRevision===peer.connectionRevision)return;
    // The disconnect can beat the queue reply. Inherit only an active original
    // send, not one cancelled before dispatch or a replacement's one-shot hint.
    foregroundPromptUnanswered ||= pendingForegroundHint?.originalReplyPending?.()===true;
    cancelForegroundHint();
    // A notice received without a peer can prompt the next initial attach;
    // never carry a queued hint from an attached peer into its replacement.
    const initialHint=!peer&&value.connected!==false?deferredForegroundHint:null;
    hiddenReadyRecheck=null;foregroundRecheckPeer=null;cancelHiddenRead();exhaustedHiddenRead=null;
    clearForeground();nativeEpoch='';nativeRevision=-1;foregroundHintRevision=-1;deferredForegroundHint=initialHint;refusedRevision=-1;refusalRecheckUsed=false;retiredNativeEpochs.clear();cancelFailureHandoff();port.media.selectSteamTarget?.(null);peer=value.connected===false?null:value;delivery.reset(peer);cancelSelectionRetry();inventoryVisible=false;context=null;delivered=null;announced=undefined;lastFrame=null;cancelPublication();
    if(peer){
      const interrupted=foregroundPromptUnanswered;foregroundPromptUnanswered=false;
      if(initialHint)rememberForegroundRevision(initialHint);
      announce();flushDeferredForegroundHint();
      if(interrupted&&!initialHint)recheckForegroundAfterRebind(peer);
    }
  },request(event){
    if(!peer||event.connection!==peer.connection||event.runId!==peer.runId)return;
    const request=event.request;
    // Old frontend neighbor messages are intentionally ignored: no speculative I/O.
    if(request.command==='wallpaper.status'){
      // Legacy renderers can report image load errors. Only our delivered video can invalidate shared media.
      const temporary=request.status==='playback-interrupted';
      // A held frame can remain visible during a same-app refresh, but it no longer owns reports.
      if(!foregroundTicket||!playbackEnabled()||!context?.visible||(!temporary&&request.status!=='playback-failed')||!delivered||delivered.kind!=='video'||delivered.seq!==context.seq||request.contextSeq!==delivered.seq||request.appId!==context.appId||request.assetId!==delivered.assetId||request.bindingRevision!==delivered.bindingRevision)return;
      if(temporary){
        if(!delivered.reducedPlayback||context.fallback)return;
        context.fallback={assetId:delivered.assetId,bindingRevision:delivered.bindingRevision};
        recentFallback={appId:context.appId,value:context.fallback,at:port.now(),offeredOriginal:false,left:false};
        delivered=null;cancelPublication();void publish();return;
      }
      const failed=delivered;delivered=null;cancelFailureHandoff();
      if(recentFallback&&context.fallback===recentFallback.value)recentFallback=null;
      const value:FailureHandoff={selection:context!,failed,demand:selectedDemand(context!),attempt:0};failureHandoff=value;
      output({type:'wallpaper',enabled:true,contextSeq:value.selection.seq,appId:value.selection.appId,entry:null,...port.appearance(),status:'playback-failed'});
      void reportFailure(value);return;
    }
    if(request.command!=='wallpaper.context')return;
    const seq=Number(request.contextSeq),id=String(request.appId??'');
    if(!Number.isSafeInteger(seq)||seq<0||(context&&seq<=context.seq)||!/^\d{1,20}$/.test(id)||BigInt(id)<=0n||BigInt(id)>18446744073709551615n)return;
    // A retained Steam page can send its first Ready request while withdrawn
    // after YMCC's renderer restarts. Probe only the new host/peer's first context.
    if(!context&&request.requestReady===true&&request.visible===false&&(!powerSeen||powerAdmitted))hiddenReadyRecheck='initial';
    delivery.retireOlderContext(seq);
    if(request.visible!==true||context?.visible===false){
      const hint=recentFallback;
      const epoch=hint?.withdrawnEpoch??foregroundTicket?.demandEpoch;
      // Carry only asset metadata across a short same-card withdrawal. The
      // next visible context must obtain a fresh foreground ticket as usual.
      const carry=hint&&epoch&&context?.appId===id&&canRevisitOffered(hint,id)&&playbackEnabled()?{...hint,withdrawnEpoch:epoch}:null;
      refusalRecheckUsed=false;clearForeground();recentFallback=carry;
    }
    if(request.requestReady===true)announce(true,seq);
    cancelFailureHandoff();cancelSelectionRetry();port.media.selectSteamTarget?.(null);
    let revisitFallback:PlaybackRevisit|undefined;
    const pendingRevisit=context?.revisitFallback;
    if(pendingRevisit&&!pendingRevisit.offered&&request.visible===true&&context?.visible&&context.appId===id&&
       publication?.selection===context&&foregroundTicket&&playbackEnabled()){
      const age=port.now()-pendingRevisit.at;
      if(age>=0&&age<pendingRevisit.windowMs)revisitFallback=pendingRevisit;
    }
    if(recentFallback?.withdrawnEpoch){
      if(!canRevisitOffered(recentFallback,id))recentFallback=null;
    }else if(recentFallback){
      const age=port.now()-recentFallback.at;
      // A route refresh can replace this context before its original offer.
      // Carry the exact hint, not the old read, only within the same visible card.
      const pendingSameCard=request.visible===true&&context?.visible&&context.appId===id&&
        context.fallback===recentFallback.value&&publication?.selection===context;
      const windowMs=recentFallback.offeredOriginal?offeredFallbackRevisitMs:pendingSameCard?pendingFallbackReissueMs:0;
      if(age>=0&&age<windowMs&&playbackEnabled()&&foregroundTicket){
        if(id===recentFallback.appId){revisitFallback={value:recentFallback.value,at:recentFallback.at,windowMs,offered:false};recentFallback=null;}
        else if(recentFallback.left)recentFallback=null;
        else recentFallback.left=true;
      }else recentFallback=null;
    }
    context={seq,appId:id,name:typeof request.name==='string'?request.name.slice(0,512):'',visible:request.visible===true&&powerAdmitted,revisitFallback};
    if(request.visible===true)hiddenReadyRecheck=null;
    if(context.visible){cancelHiddenRead();exhaustedHiddenRead=null;foregroundPromptUnanswered=false;deferredForegroundHint=null;cancelForegroundHint();}
    // Settings startup, foreground proof and media reads may all outlive the
    // transport check. This receipt never admits playback or a media read.
    if(request.requestReady!==true&&request.visible===true&&
       (!ready||playbackEnabled()&&context.visible&&(foregroundTicket||!foregroundKnown&&!foregroundRetryStatus)))
      reply({type:'wallpaper-context-accepted',contextSeq:seq,appId:id});
    // Renew the response for the new selection, not the failed proof's retry
    // budget. Silence here would time out the otherwise live shared socket.
    if(ready&&playbackEnabled()&&context.visible&&!foregroundKnown)reportForegroundUnavailable(context);
    void publish();
    flushHiddenReadyRecheck();
  }});
  const changed=(reason='asset',key?:string)=>{
    if(ended||reason==='inventory'||reason==='demand'||reason==='policy')return;
    if(reason==='retry'){if(context?.visible&&context.retryPreparation&&foregroundTicket&&playbackEnabled())void publish();return;}
    if(reason==='asset'||reason==='wallpaper-playback'){
      if(!context?.visible||key&&context.key&&key!==context.key)return;
      if(reason==='wallpaper-playback'&&delivered?.seq===context.seq&&delivered.kind==='video')return;
    }
    if(reason==='settings'){
      const appearance=port.appearance(),enabled=playbackEnabled(),previous=settingsView;
      if(!port.enabled()){cancelHiddenRead();exhaustedHiddenRead=null;foregroundPromptUnanswered=false;deferredForegroundHint=null;hiddenReadyRecheck=null;}
      settingsView={ready,enabled,...appearance};
      if(previous?.ready===ready&&previous.enabled===enabled){
        if(previous.opacity===appearance.opacity&&previous.blur===appearance.blur)return;
        // Repaint only a current frame. Pending media reads will pick up the
        // latest appearance themselves; style changes never invalidate them.
        if(ready&&enabled&&foregroundTicket&&context?.visible&&delivered?.seq===context.seq&&lastFrame?.message.entry)
          output({...lastFrame.message,...appearance});
        return;
      }
    }
    if(!playbackEnabled()){cancelForegroundHint();refusalRecheckUsed=false;clearForeground();}
    announce();void publish();
  };
  // Use the committed native wake edge, not a timer or sidebar snapshot health.
  // Announce a decoder reset, but wait for a fresh frontend visibility proof.
  const retirePower=()=>{
    hiddenReadyRecheck=null;cancelHiddenRead();exhaustedHiddenRead=null;
    foregroundPromptUnanswered=false;cancelForegroundHint();refusalRecheckUsed=false;foregroundHintRevision=-1;deferredForegroundHint=null;clearForeground();delivery.reset(peer);++stateRevision;lastFrame=null;
    if(context){context.target=undefined;context.visible=false;}
  };
  const offPower=legacyResume?()=>{}:port.onPower(state=>{
    if(ended)return;
    const generation=Number(state.generation);
    const suspendSerial=state.suspendSerial??powerSuspendSerial;
    const sequence=state.observedNotificationSequence??powerNotificationSequence;
    const admitted=Number.isSafeInteger(generation)&&generation>0&&isSharedPowerLifecycleAdmitted(state);
    if(Number.isSafeInteger(generation)&&generation>0&&generation<powerGeneration)return;
    if(suspendSerial<powerSuspendSerial||sequence<powerNotificationSequence)return;
    // A coalesced ingress can invalidate in-flight reads without a new phase or
    // suspend serial. A settled frame needs no new playback handshake for this alone.
    const restartHidden=pendingHiddenRead?.recovery===false&&pendingHiddenRead.eligible();
    const newSleepScope=powerGeneration!==generation||powerSuspendSerial!==suspendSerial;
    const restartPending=admitted&&sequence>powerNotificationSequence&&
      (restartHidden||publication!==null||context?.visible&&!foregroundKnown||delivery.hasPendingAdmission());
    // A reentrant Ready may replace the denial before this subscriber sees it.
    const admissionRevision=state.admissionRevision??powerAdmissionRevision;
    const admissionRevoked=admissionRevision>powerAdmissionRevision;
    const confirmedRevocation=admissionRevoked&&state.scopeReadbackPending!==true;
    const restartRecovery=((newSleepScope||state.scopeReadbackPending===true||confirmedRevocation)&&
      pendingHiddenRead?.recovery===true&&pendingHiddenRead.eligible())||
      // Carry the exhausted observation across a real boundary before retiring
      // the old scope. A hint alone still cannot run a foreground read.
      ((newSleepScope||confirmedRevocation)&&exhaustedHiddenRead?.eligible()===true);
    const recheckExhausted=sequence>powerNotificationSequence&&powerSeen&&powerAdmitted&&admitted&&
      powerGeneration===generation&&powerSuspendSerial===suspendSerial&&!admissionRevoked&&
      exhaustedHiddenRead?.recovery===false&&exhaustedHiddenRead.eligible();
    const previousAdmissionRevision=powerAdmissionRevision;
    if(admissionRevoked)powerAdmissionRevision=admissionRevision;
    powerNotificationSequence=sequence;
    deliveryPowerKey=wallpaperDeliveryPowerKey(state);
    shortcutReadScope=state.scopeReadbackPending===true?null:sharedPowerWriteScope(state);
    if(powerSeen&&powerAdmitted===admitted&&powerGeneration===generation&&powerSuspendSerial===suspendSerial&&!restartPending&&!admissionRevoked){
      if(recheckExhausted&&peer){exhaustedHiddenRead=null;recheckForegroundAfterRebind(peer,true);}
      return;
    }
    const foregroundHint=admitted&&!powerAdmitted?deferredForegroundHint:null;
    const continueHidden=hiddenReadyRecheck??(restartHidden?'initial':
      restartRecovery?{generation:powerGeneration,suspendSerial:powerSuspendSerial,
        ...(confirmedRevocation?{admissionRevision:previousAdmissionRevision}:{})}:null);
    powerSeen=true;powerAdmitted=admitted;powerSuspendSerial=suspendSerial;
    if(Number.isSafeInteger(generation)&&generation>0)powerGeneration=generation;
    retirePower();
    if(!port.enabled())return;
    deferredForegroundHint=foregroundHint;
    hiddenReadyRecheck=continueHidden;
    if(restartHidden)foregroundRecheckPeer=null;
    if(!ready||!peer)return;
    // Effective OFF revokes the decoder without changing the saved setting.
    // Admitted recovery restores Ready and asks for a new visible context;
    // omit resumeGeneration so same-generation recovery is not dropped.
    announce(true,context?.seq,admitted);void publish();
    flushDeferredForegroundHint();
    flushHiddenReadyRecheck();
  },state=>{
    if(!powerAdmitted||!isSharedPowerLifecycleAdmitted(state)||state.generation!==powerGeneration||
      (state.suspendSerial??powerSuspendSerial)!==powerSuspendSerial||
      (state.observedNotificationSequence??powerNotificationSequence)!==powerNotificationSequence||
      (state.admissionRevision??powerAdmissionRevision)!==powerAdmissionRevision||
      !peer)return;
    if(pendingHiddenRead){
      if(pendingHiddenRead.eligible())pendingHiddenRead.readyConfirmed=true;
      return;
    }
    if(!exhaustedHiddenRead?.eligible())return;
    exhaustedHiddenRead=null;
    recheckForegroundAfterRebind(peer,true);
  });
  const offResume=!legacyResume?()=>{}:port.onResume(event=>{
    const generation=Number(event?.generation);
    if(ended||!Number.isSafeInteger(generation)||generation<=resumeGeneration)return;
    resumeGeneration=generation;retirePower();
    if(!ready||!peer||!playbackEnabled())return;
    reply({type:'wallpaper-ready',enabled:true,foreground:false,resumeGeneration:generation});
    void publish();
  });
  const offForeground=port.onForeground(onForegroundNotice);
  const unsubscribe=port.media.subscribe(changed);
  return {ready(){ready=true;changed('settings');flushDeferredForegroundHint();flushHiddenReadyRecheck();},stop(){ended=true;cancelHiddenRead();deferredForegroundHint=null;cancelForegroundHint();clearForeground();offForeground();cancelFailureHandoff();cancelSelectionRetry();delivery.stop();cancelPublication();offPower();offResume();unsubscribe();off();peer=null;context=null;delivered=null;}};
}
