import {wallpaperPowerBlocked} from './wallpaperPowerPolicy';
import {invoke,on,IpcPostError,IpcTimeoutError} from './ipc';
import {subscribeGameMediaResume} from './gameMediaPreparationPolicy';
import {captureSharedPowerPublicationPermit,onSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,getSharedPowerLifecycle,sharedPowerOperationKey,sharedPowerWriteScope,type SharedPowerWriteScope,type SharedPowerLifecycleSnapshot} from './powerLifecycleState';
import {SteamWallpaperDelivery} from './steamWallpaperDelivery';
import {registerDeckyMirrorExtension} from './deckyMirrorExtensions';
import type {MirrorPeer} from './deckyMirrorRelay';
import {sharedGameMedia,steamWallpaperPlaybackAllowed,gameMediaPairComplete,hasWallpaperBinding,type GameMediaEntry,type SharedGameMedia,type SteamMediaDemand,wallpaperTargetKey} from './sharedGameMedia';
import type {WallpaperTarget} from './steamMediaSource';
import {getBackgroundOpacity,getBackgroundBlur} from './background';

// A shortcut must come from the current account's VDF. Unknown EXEs enter the
// shared owner's identification queue, rather than identifying on the render path.
export async function resolveWallpaperTarget(id:string,name:string,call=invoke,
  scope:SharedPowerWriteScope|null=sharedPowerWriteScope(getSharedPowerLifecycle()),signal?:AbortSignal):Promise<(WallpaperTarget&{localDisplayOnly?:true})|null>{
  if(!/^\d{1,20}$/.test(id))return null;
  const numeric=BigInt(id);if(numeric<=0n||numeric>18446744073709551615n)return null;
  if(numeric<=2147483647n)return {appId:Number(numeric),name,verified:true};
  const local=await call<{executable?:string;name?:string;appId?:number;verified?:boolean;shortcutAppId?:string;steamAccount?:string;accountId?:string;localDisplayOnly?:boolean}>('gameMedia.shortcut',{gameId:id,...(scope?{powerScope:scope}:{})},{timeoutMs:5000,signal});
  if(!local?.executable)return null;
  if(local.localDisplayOnly&&(!local.verified||!Number.isSafeInteger(local.appId)||!local.appId||local.appId<1||local.appId>0x7fffffff))return null;
  return {appId:local.verified&&Number.isSafeInteger(local.appId)&&Number(local.appId)>0&&Number(local.appId)<=0x7fffffff?local.appId!:0,name:local.name||name,executable:local.executable,verified:local.verified===true,sourceTier:2,catalogSource:'steam-shortcut',...(local.localDisplayOnly?{localDisplayOnly:true as const}:{}),shortcutAppId:local.shortcutAppId,steamAccount:local.steamAccount||local.accountId};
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
  const port:WallpaperHostPorts={now:Date.now,deliveryNow:()=>globalThis.performance.now(),schedule:(...args)=>globalThis.setTimeout(...args),cancel:timer=>globalThis.clearTimeout(timer),invoke,media:sharedGameMedia,enabled:()=>steamWallpaperPlaybackAllowed()&&!wallpaperPowerBlocked(),register:registerDeckyMirrorExtension,appearance:()=>({opacity:getBackgroundOpacity(),blur:getBackgroundBlur()}),inventory:()=>sharedGameMedia.changed('inventory'),readForeground:signal=>invoke('gameMedia.steamForeground',{}, {timeoutMs:5000,signal}),onForeground:handler=>typeof window==='undefined'?()=>{}:on('gameMedia.steamForegroundChanged',handler),onResume:handler=>typeof window==='undefined'?()=>{}:subscribeGameMediaResume(handler,on),onPower:(handler,onReadyRecheck)=>onSharedPowerLifecycle(handler,{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck}),...overrides};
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
  let settingsView:{ready:boolean;configured:boolean;opacity:number;blur:number}|null=null;
  type PlaybackFallback={assetId:string;bindingRevision:number;permit:PlaybackFailurePermit|undefined};
  type PlaybackRevisit={value:PlaybackFallback;at:number;windowMs:number;offered:boolean;promptedAt?:number};
  let context:{seq:number;appId:string;name:string;visible:boolean;key?:string;target?:Promise<WallpaperTarget|null>;retryPreparation?:boolean|'disabled'|{deadline:number;automaticOnly:boolean};admissionRecheckUsed?:boolean;fallback?:PlaybackFallback;revisitFallback?:PlaybackRevisit;urlRecheck?:{key:string;revision:number}}|null=null;
  // Once offered, the original can cover one short revisit without reopening
  // the stalled derivative. A pending lookup only covers a quick same-card reissue.
  const offeredFallbackRevisitMs=20000,pendingFallbackReissueMs=3000;
  let recentFallback:{appId:string;value:PlaybackFallback;at:number;offeredOriginal:boolean;left:boolean;withdrawnEpoch?:string;promptRevision?:number}|null=null;
  const canRevisitOffered=(hint:NonNullable<typeof recentFallback>,appId:string)=>{
    const age=port.now()-hint.at;
    return hint.appId===appId&&hint.offeredOriginal&&age>=0&&age<offeredFallbackRevisitMs;
  };
  // One selected publication owns lookup and ensure until they settle. Dirty
  // notifications invalidate its result and retain one fresh trailing read.
  let publication:{selection:NonNullable<typeof context>;dirty:boolean;shortcutNotice:boolean}|null=null;
  let shortcutRead:AbortController|null=null;
  const cancelShortcutRead=()=>{const retired=shortcutRead;shortcutRead=null;retired?.abort();};
  const cancelPublication=()=>{++epoch;publication=null;cancelShortcutRead();};
  type PlaybackFailurePermit=ReturnType<typeof captureSharedPowerPublicationPermit>;
  let delivered:{failurePermit?:PlaybackFailurePermit;key:string;assetId:string;bindingRevision:number;kind?:string;seq:number;reducedPlayback?:true;shortcutTarget?:{appId:number;executable:string}}|null=null;
  type FailureHandoff={selection:NonNullable<typeof context>;failed:NonNullable<typeof delivered>;demand:SteamMediaDemand;attempt:number};
  let failureHandoff:FailureHandoff|null=null,failureTimer:ReturnType<typeof setTimeout>|null=null,failureVersion=0;
  const cancelFailureHandoff=()=>{++failureVersion;if(failureTimer!==null)port.cancel(failureTimer);failureTimer=null;failureHandoff=null;};
  const failurePowerCurrent=(permit:PlaybackFailurePermit|undefined)=>legacyResume||permit?.current()===true;
  const ownsFailure=(value:FailureHandoff)=>failurePowerCurrent(value.failed.failurePermit)&&failureHandoff===value&&!ended&&ready&&!!peer&&playbackEnabled()&&context===value.selection&&value.selection.visible&&value.demand.current?.()===true;
  const sameFailedAsset=(entry:GameMediaEntry,value:FailureHandoff)=>entry.ready===true&&entry.key===value.failed.key&&entry.bindingRevision===value.failed.bindingRevision&&entry.asset?.id===value.failed.assetId&&entry.asset?.kind===value.failed.kind;
  const sendWallpaperReply=(target:MirrorPeer,message:Record<string,unknown>,signal?:AbortSignal)=>{
    const needsPower=message.enabled===true||message.type==='wallpaper-foreground-hint';
    const state=needsPower&&!legacyResume?readPower():null;
    const powerScope=sharedPowerWriteScope(state),powerPublicationRevision=state?.publicationRevision;
    const wire=powerScope&&wallpaperDeliveryPowerKey(state)===deliveryPowerKey&&
      typeof powerPublicationRevision==='number'&&Number.isSafeInteger(powerPublicationRevision)&&powerPublicationRevision>=0
      ?{powerScope,powerPublicationRevision}:{};
    return port.invoke<boolean>('deckySidebar.mirrorReply',{connection:target.connection,message:{...message,runId:target.runId},...wire},{timeoutMs:5000,signal});
  };
  const delivery=new SteamWallpaperDelivery({now:port.deliveryNow,schedule:port.schedule,cancel:port.cancel,send:sendWallpaperReply});
  let selectionRetry:{handle:ReturnType<typeof setTimeout>;automaticOnly:boolean}|null=null;
  const cancelSelectionRetry=()=>{const retry=selectionRetry;selectionRetry=null;if(retry)port.cancel(retry.handle);};
  const parkUnsentComplement=(current:NonNullable<typeof context>)=>{
    // The automatic retry was cancelled before it could spend its single attempt.
    current.admissionRecheckUsed=false;
    current.retryPreparation='disabled';
  };
  const retrySelection=(current:NonNullable<typeof context>,automaticOnly=false)=>{
    if(selectionRetry!==null||ended||current!==context||!current.visible||!foregroundTicket||!playbackEnabled()||!peer)return;
    if(automaticOnly&&port.media.automaticPreparationEnabled?.()===false){
      parkUnsentComplement(current);
      return;
    }
    const retry={automaticOnly,handle:port.schedule(()=>{
      // A queued callback can outlive OFF and see the same selection reopened.
      if(selectionRetry!==retry)return;
      selectionRetry=null;
      // A newer read already owns recovery. Publishing here would invalidate its reply.
      if(publication?.selection===current)return;
      if(automaticOnly&&port.media.automaticPreparationEnabled?.()===false){
        parkUnsentComplement(current);
        return;
      }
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
  const output=(message:Record<string,unknown>,onNewFrame?:()=>void)=>{
    if(!peer||ended)return;
    const packet=wire(message),signature=JSON.stringify(packet);
    if(signature===lastFrame?.signature)return;
    lastFrame={signature,message};
    onNewFrame?.();
    delivery.put('frame',packet,false,signature,message.enabled===true?deliveryPermit():undefined);
  };
  let foregroundTicket:SteamMediaDemand|null=null,foregroundKnown=false,foregroundVersion=0;
  let foregroundSurface:SteamWallpaperForegroundProof|null=null;
  let nativeEpoch='',nativeRevision=-1,foregroundHintRevision=-1;
  let reusedVisibleHintRevision=-1,reusedHiddenHintRevision=-1,readHiddenHintRevision=-1;
  let visibleHintOwner='',hiddenHintOwner='';
  // Late notices from multiple prior owners can arrive in descending order.
  // Remember failed pairs for deduplication without raising the live revision.
  const staleVisibleHints=new Set<string>(),staleHiddenHints=new Set<string>();
  const retireHint=(hints:Set<string>,revision:number,owner:string)=>{
    hints.add(revision+':'+owner);
    if(hints.size>16)hints.delete(hints.values().next().value!);
  };
  let deferredForegroundHint:SteamWallpaperForegroundProof|null=null;
  let foregroundPromptUnanswered=false;
  let hiddenReadyRecheck:'initial'|{generation:number;suspendSerial:number;admissionRevision?:number}|null=null,foregroundRecheckPeer:MirrorPeer|null=null;
  type HintRace={intervening?:SteamWallpaperForegroundProof};
  let pendingHiddenRead:HintRace&{eligible:()=>boolean;recovery:boolean;readyConfirmed:boolean;controller:AbortController}|null=null;
  const cancelHiddenRead=()=>{const retired=pendingHiddenRead;pendingHiddenRead=null;retired?.controller.abort();};
  let exhaustedHiddenRead:{eligible:()=>boolean;recovery:boolean}|null=null;
  type ForegroundHintWork={timer:ReturnType<typeof setTimeout>|null;transport?:AbortController;originalReplyPending?:()=>boolean};
  let pendingForegroundHint:ForegroundHintWork|null=null;
  const cancelForegroundHint=()=>{
    const hint=pendingForegroundHint;pendingForegroundHint=null;
    if(hint?.timer!=null)port.cancel(hint.timer);
    hint?.transport?.abort();
  };
  let refusedRevision=-1,refusalRecheckUsed=false;
  const retiredNativeEpochs=new Set<string>();
  let foregroundRead:HintRace&{version:number;peer:MirrorPeer;controller:AbortController;latestHint?:SteamWallpaperForegroundProof}|null=null;
  let foregroundRetryTimer:ReturnType<typeof setTimeout>|null=null,foregroundRetries=0,foregroundRetryExhausted=false;
  const transportUnavailable='foreground-transport-unavailable',changedDuringRead='foreground-changed-during-read';
  let foregroundRetryStatus:typeof transportUnavailable|typeof changedDuringRead|null=null;
  let exhaustedHintSpent=false;
  const cancelForegroundRetry=()=>{if(foregroundRetryTimer!==null)port.cancel(foregroundRetryTimer);foregroundRetryTimer=null;foregroundRetries=0;foregroundRetryExhausted=false;foregroundRetryStatus=null;exhaustedHintSpent=false;};
  const retireForegroundMedia=(keepDirectPriority=false)=>{
    const hadTicket=foregroundTicket!==null;
    foregroundKnown=false;foregroundTicket=null;foregroundSurface=null;recentFallback=null;
    if(context&&selectionRetry?.automaticOnly)context.admissionRecheckUsed=false;
    cancelFailureHandoff();cancelSelectionRetry();cancelPublication();delivered=null;inventoryVisible=false;
    if(hadTicket&&!keepDirectPriority)port.media.selectSteamTarget?.(null);
    if(!context)return;
    // The next foreground ticket can resolve this shortcut to a different canonical media key.
    context.target=undefined;context.key=undefined;context.retryPreparation=false;context.revisitFallback=undefined;context.urlRecheck=undefined;
  };
  const clearForeground=(keepDirectPriority=false)=>{
    cancelForegroundRetry();++foregroundVersion;
    const retired=foregroundRead;foregroundRead=null;retired?.controller.abort();
    retireForegroundMedia(keepDirectPriority);
  };
  const selectedDemand=(selection:NonNullable<typeof context>):SteamMediaDemand=>{const ticket=foregroundTicket!;return {...ticket,current:()=>foregroundTicket===ticket&&!ended&&ready&&!!peer&&playbackEnabled()&&context===selection&&selection.visible};};
  const foregroundReadRaced=(proof:SteamWallpaperForegroundProof|null)=>
    !!proof&&proof.reason===changedDuringRead&&!proof.known&&!proof.foreground&&!proof.current&&proof.mode==='unknown'&&proof.pid===0&&proof.birth==='0'&&proof.window==='0';
  const rememberForegroundRevision=(proof:SteamWallpaperForegroundProof)=>{
    if(retiredNativeEpochs.has(proof.ownerEpoch)||proof.revision<nativeRevision||nativeEpoch!==''&&proof.ownerEpoch!==nativeEpoch&&proof.revision===nativeRevision)return false;
    if(nativeEpoch&&nativeEpoch!==proof.ownerEpoch){retiredNativeEpochs.add(nativeEpoch);if(retiredNativeEpochs.size>16)retiredNativeEpochs.delete(retiredNativeEpochs.values().next().value!);}
    nativeEpoch=proof.ownerEpoch;nativeRevision=proof.revision;return true;
  };
  const acceptForeground=(proof:SteamWallpaperForegroundProof|null,hintAtStart?:number)=>{
    if(ended||!ready||!peer||!playbackEnabled()||!context?.visible||proof&&!rememberForegroundRevision(proof))return false;
    const allowed=!!proof&&proof.revision>refusedRevision&&steamWallpaperForegroundAllowed(proof);
    // The caller will confirm the newer notice. Keep revision ordering but
    // don't start media work from the overtaken positive reply.
    if(allowed&&hintAtStart!==undefined&&reusedVisibleHintRevision>hintAtStart&&reusedVisibleHintRevision>nativeRevision)return true;
    if(foregroundKnown&&allowed===(foregroundTicket!==null)&&(!allowed||foregroundTicket!.demandEpoch===proof!.ownerEpoch&&foregroundTicket!.demandRevision===proof!.revision))return true;
    // A confirmed blur needs no second frame for the already withdrawn card.
    if(!allowed&&!foregroundTicket&&lastFrame?.message.status==='steam-not-foreground'&&
      lastFrame.message.contextSeq===context.seq&&lastFrame.message.appId===context.appId){
      clearForeground();foregroundKnown=true;return true;
    }
    const hint=recentFallback;
    const revisit=allowed&&hint&&hint.withdrawnEpoch===proof?.ownerEpoch&&canRevisitOffered(hint,context.appId)
      ?{value:hint.value,at:hint.at,windowMs:offeredFallbackRevisitMs,offered:false,
        promptedAt:hint.promptRevision===proof!.revision?port.now():undefined}:undefined;
    // Renew the native media ticket on every revision, but only hint inventory
    // once per uninterrupted foreground window.
    const keepInventory=inventoryVisible&&allowed&&foregroundSurface!==null&&
      foregroundSurface.pid===proof.pid&&foregroundSurface.birth===proof.birth&&foregroundSurface.window===proof.window;
    // A direct AppID stays the same across renewal. Shortcuts must resolve again.
    const directId=Number(context.appId);
    clearForeground(keepInventory&&!!context.key&&directId>0&&directId<=0x7fffffff);
    foregroundKnown=true;inventoryVisible=keepInventory;
    if(allowed)foregroundSurface=proof;
    if(revisit)context.revisitFallback=revisit;
    if(allowed)foregroundTicket={demandConsumer:'steam',demandEpoch:proof!.ownerEpoch,demandRevision:proof!.revision};
    ++stateRevision;lastFrame=null;announce(true,context.seq);void publish();return true;
  };
  const reportForegroundUnavailable=(selection:NonNullable<typeof context>)=>{
    if(foregroundRetryStatus)output({type:'wallpaper',enabled:true,contextSeq:selection.seq,appId:selection.appId,entry:null,status:foregroundRetryStatus});
  };
  const requestForeground=(afterRefusal=false,newHint?:SteamWallpaperForegroundProof|'confirm-latest')=>{
    if(foregroundRead||foregroundRetryTimer!==null||ended||!ready||!peer||!playbackEnabled()||!context?.visible)return;
    if(foregroundRetryExhausted&&newHint!=='confirm-latest'){
      // A new positive edge may confirm recovery once, without refilling the timer budget.
      if(exhaustedHintSpent||!newHint||
          newHint.revision<=refusedRevision||!steamWallpaperForegroundAllowed(newHint))return;
      exhaustedHintSpent=true;
    }
    // The proof and its retry budget belong to this visible Steam window,
    // not an AppID. Card changes only replace the eventual media selection.
    const hintAtStart=reusedVisibleHintRevision;
    const work:NonNullable<typeof foregroundRead>={version:foregroundVersion,peer,controller:new AbortController()};foregroundRead=work;
    const currentSelection=()=>!ended&&ready&&foregroundVersion===work.version&&peer===work.peer&&context?.visible&&playbackEnabled()?context:null;
    const unavailable=(status:typeof foregroundRetryStatus)=>{
      const selection=currentSelection();if(foregroundRead!==work||!selection)return;foregroundRead=null;
      if(afterRefusal)return; // The native veto already acknowledged this context.
      // Neither transport loss nor a superseded read certifies a native veto.
      // Keep playback denied and use this visible demand's finite retry budget.
      if(foregroundTicket){retireForegroundMedia();++stateRevision;lastFrame=null;}
      foregroundKnown=false;foregroundRetryStatus=status;
      reportForegroundUnavailable(selection);
      const delay=[1000,5000,20000][foregroundRetries++];
      if(delay===undefined){
        foregroundRetryExhausted=true;
        // Neither a timeout nor a revision race confirms the hint. Retire it
        // so a real foreground edge can use the same one-shot recovery.
        if(!exhaustedHintSpent&&
           hintAtStart===reusedVisibleHintRevision&&hintAtStart>nativeRevision){
          retireHint(staleVisibleHints,hintAtStart,visibleHintOwner);
          reusedVisibleHintRevision=nativeRevision;
        }
        // A foreground edge during the final read shares the existing one-shot budget.
        const pending=work.latestHint??work.intervening;
        if(!exhaustedHintSpent&&pending)requestForeground(false,pending);
        return;
      }
      const timer=port.schedule(()=>{if(foregroundRetryTimer!==timer||!currentSelection())return;foregroundRetryTimer=null;requestForeground();},delay);foregroundRetryTimer=timer;
    };
    void port.readForeground(work.controller.signal).then(value=>{
      if(foregroundRead!==work||!currentSelection())return;
      const proof=steamWallpaperForegroundProof(value);
      const intervening=work.intervening;
      const overtaken=proof&&intervening&&intervening.revision>proof.revision&&hintAtStart===reusedVisibleHintRevision;
      if(foregroundReadRaced(proof)||!acceptForeground(proof,overtaken?-1:hintAtStart)){unavailable(changedDuringRead);return;}
      // An old publication can carry a higher hint than the live source.
      // Deduplicate that hint without silencing subsequent native edges.
      if(proof&&hintAtStart===reusedVisibleHintRevision&&hintAtStart>nativeRevision){
        retireHint(staleVisibleHints,hintAtStart,visibleHintOwner);
        reusedVisibleHintRevision=overtaken?intervening.revision:nativeRevision;
        if(overtaken)visibleHintOwner=intervening.ownerEpoch;
      }
      if(foregroundRead===work)foregroundRead=null;
      if((overtaken||reusedVisibleHintRevision>hintAtStart)&&reusedVisibleHintRevision>nativeRevision){
        // Only the original hint read may borrow a final confirmation. Never chain it.
        if(!foregroundRetryExhausted)requestForeground();
        else if(newHint&&newHint!=='confirm-latest')requestForeground(false,'confirm-latest');
      }
    }).catch(()=>unavailable(transportUnavailable));
  };
  const hintForeground=(proof:SteamWallpaperForegroundProof,rebinding=false)=>{
    if(ended||!ready||!peer||context?.visible||!playbackEnabled()||proof.revision<=foregroundHintRevision)return;
    // The renderer may have withdrawn while CEF was blurred. A native edge
    // can ask it to recheck, but cannot create a context or authorize media.
    cancelForegroundHint();foregroundHintRevision=proof.revision;
    if(recentFallback?.withdrawnEpoch===proof.ownerEpoch)recentFallback.promptRevision=proof.revision;
    const target=peer,revision=stateRevision,permit=deliveryPermit();
    const work:ForegroundHintWork={timer:null};pendingForegroundHint=work;
    const current=()=>pendingForegroundHint===work&&!ended&&peer===target&&stateRevision===revision&&permit?.()!==false&&
      !context?.visible&&playbackEnabled()&&nativeEpoch===proof.ownerEpoch&&nativeRevision===proof.revision;
    const finish=()=>{if(pendingForegroundHint===work)cancelForegroundHint();};
    const send=(retried=false)=>{
      void Promise.resolve().then(async()=>{
        if(!current()){finish();return;}
        const transport=work.transport=new AbortController();
        if(!rebinding)work.originalReplyPending=current;
        let accepted=false;
        try{accepted=await sendWallpaperReply(target,{type:'wallpaper-foreground-hint',hintRevision:proof.revision},transport.signal)===true;}catch{}
        work.transport=undefined;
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
    deferredForegroundHint=null;
    if(!legacyResume&&readPower()?.publicationAdmissionReused){
      // A notice queued before Ready was not produced by this admission.
      onForegroundNotice(hint);
    }else if(rememberForegroundRevision(hint)&&steamWallpaperForegroundAllowed(hint))hintForeground(hint);
  };
  const recheckForegroundAfterRebind=(target:MirrorPeer,recovery=false,hinted=false)=>{
    const permit=hinted?deliveryPermit():undefined;
    const revision=stateRevision;
    const sequence=powerNotificationSequence;
    const stillWanted=()=>!ended&&ready&&peer===target&&stateRevision===revision&&
      !context?.visible&&playbackEnabled()&&(hinted?permit?.()!==false:nativeRevision<0);
    const eligible=()=>stillWanted()&&(!recovery||sequence===powerNotificationSequence);
    if(!eligible()||(!hinted&&!recovery&&foregroundRecheckPeer===target))return;
    if(hinted)readHiddenHintRevision=reusedHiddenHintRevision;
    else foregroundRecheckPeer=target;
    cancelHiddenRead();
    const work:NonNullable<typeof pendingHiddenRead>={eligible,recovery,readyConfirmed:false,controller:new AbortController()};pendingHiddenRead=work;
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
        if(current()&&proof){
          const allowed=steamWallpaperForegroundAllowed(proof);
          if((allowed||hinted)&&!rememberForegroundRevision(proof))return;
          // Only retire the hint covered by this read. A later hint still needs confirmation.
          if(hinted&&readHiddenHintRevision===reusedHiddenHintRevision&&readHiddenHintRevision>nativeRevision){
            retireHint(staleHiddenHints,readHiddenHintRevision,hiddenHintOwner);
            reusedHiddenHintRevision=readHiddenHintRevision=nativeRevision;
            if(work.intervening&&work.intervening.revision>nativeRevision){
              reusedHiddenHintRevision=work.intervening.revision;
              hiddenHintOwner=work.intervening.ownerEpoch;
            }
          }
          if(allowed){
            // The pending follow-up will confirm a newer hint before waking the page.
            if(reusedHiddenHintRevision>Math.max(nativeRevision,readHiddenHintRevision))return;
            hintForeground(proof,true);
          }else if(hinted){
            recentFallback=null;foregroundPromptUnanswered=false;cancelForegroundHint();
          }
        }
        return;
      }
      // Only transport failures and revision races reach this point after
      // both attempts. Neither confirms the revision of the original notice.
      if(hinted&&current()&&readHiddenHintRevision===reusedHiddenHintRevision&&
         readHiddenHintRevision>nativeRevision){
        retireHint(staleHiddenHints,readHiddenHintRevision,hiddenHintOwner);
        readHiddenHintRevision=nativeRevision;
        reusedHiddenHintRevision=work.intervening?.revision??nativeRevision;
        if(work.intervening)hiddenHintOwner=work.intervening.ownerEpoch;
      }
      if(!hinted&&transportFailures===(recovery?1:2)&&current()){
        if(work.readyConfirmed){
          pendingHiddenRead=null;
          recheckForegroundAfterRebind(target,true);
        }else exhaustedHiddenRead={eligible:stillWanted,recovery};
      }
    })().finally(()=>{
      if(pendingHiddenRead!==work)return;
      pendingHiddenRead=null;
      pumpReusedHiddenHint();
    });
  };
  const pumpReusedHiddenHint=()=>{
    if(!pendingHiddenRead&&peer&&reusedHiddenHintRevision>Math.max(nativeRevision,readHiddenHintRevision)&&
      !legacyResume&&readPower()?.publicationAdmissionReused)recheckForegroundAfterRebind(peer,false,true);
  };
  const flushHiddenReadyRecheck=()=>{
    if(!hiddenReadyRecheck||!ready||!powerAdmitted||!peer)return;
    const request=hiddenReadyRecheck;
    hiddenReadyRecheck=null;
    if(request!=='initial'&&request.generation===powerGeneration&&request.suspendSerial===powerSuspendSerial&&
      (request.admissionRevision===undefined||request.admissionRevision===powerAdmissionRevision))return;
    recheckForegroundAfterRebind(peer,request!=='initial');
  };
  const withdrawOnBlur=(proof:SteamWallpaperForegroundProof)=>{
    if(!context?.visible||!foregroundTicket||!proof.known||proof.foreground)return;
    const wasPlaying=!!delivered;
    retireForegroundMedia();++stateRevision;lastFrame=null;
    if(wasPlaying)output({type:'wallpaper',enabled:true,contextSeq:context.seq,appId:context.appId,entry:null,status:'steam-not-foreground'});
  };
  const onForegroundNotice=(raw:unknown)=>{
    const proof=steamWallpaperForegroundProof(raw);
    const livePower=legacyResume?null:readPower();
    if(livePower?.publicationAdmissionReused){
      if(!proof||!playbackEnabled()||deliveryPowerKey!==wallpaperDeliveryPowerKey(livePower)||
        retiredNativeEpochs.has(proof.ownerEpoch)||proof.revision<=nativeRevision)return;
      const visible=context?.visible;
      const stale=visible?staleVisibleHints:staleHiddenHints;
      if(stale.size&&stale.has(proof.revision+':'+proof.ownerEpoch))return;
      const highest=visible?reusedVisibleHintRevision:reusedHiddenHintRevision;
      if(proof.revision<=highest){
        // A queued pre-resume hint may outrank a live edge until the read settles.
        const read=visible?foregroundRead:pendingHiddenRead;
        if(read&&proof.revision<highest&&proof.revision>(read.intervening?.revision??-1)){
          read.intervening=proof;
          withdrawOnBlur(proof);
        }
        return;
      }
      if(!context?.visible){
        hiddenHintOwner=proof.ownerEpoch;
        reusedHiddenHintRevision=proof.revision;
        pumpReusedHiddenHint();
      }else{
        visibleHintOwner=proof.ownerEpoch;
        reusedVisibleHintRevision=proof.revision;
        if(foregroundRead)foregroundRead.latestHint=proof;
        // A blur hint can revoke old work, but only a fresh read can grant playback.
        withdrawOnBlur(proof);
        requestForeground(false,proof);
      }
      return;
    }
    if(!context?.visible){
      if(!proof||ended||!port.enabled())return;
      const allowed=steamWallpaperForegroundAllowed(proof);
      if(!ready||!peer||!powerAdmitted){
        // Keep ordering between pending hints without committing their revision
        // to the Native proof lane before we know whether Ready was reused.
        const pending=deferredForegroundHint;
        if(!pending||proof.revision>pending.revision||proof.revision===pending.revision&&proof.ownerEpoch===pending.ownerEpoch)
          deferredForegroundHint=proof;
        return;
      }
      if(!rememberForegroundRevision(proof))return;
      exhaustedHiddenRead=null;
      if(allowed)hintForeground(proof);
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
    failureTimer=port.schedule(()=>{if(version!==failureVersion)return;++failureVersion;failureTimer=null;void reportFailure(value,true);},delay);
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
      const {failurePermit,...failed}=value.failed;
      await port.media.playbackFailed(failed,value.demand,failurePermit??undefined);
      if(ownsFailure(value))cancelFailureHandoff();
    }catch{retryFailure(value);}
  }
  async function publish(recheckingShortcut=false){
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
    const work={selection:current,dirty:false,shortcutNotice:false};publication=work;
    // This read owns the previous deadline. Only its result can arm another one.
    current.retryPreparation=false;
    try{
      if(!inventoryVisible){inventoryVisible=true;port.inventory();}
      // Keep this promise only for this selection event. Reconnects/new contexts
      // recheck the active Steam account; unrelated media updates reuse it.
      let shortcutFailure:'shortcut-read-timeout'|'shortcut-read-unavailable'|undefined;
      if(!current.target){
        cancelSelectionRetry();
        const controller=Number(current.appId)>0x7fffffff?new AbortController():null;
        if(controller)shortcutRead=controller;
        const pending:Promise<WallpaperTarget|null>=resolveWallpaperTarget(current.appId,current.name,port.invoke,shortcutScope,controller?.signal).then(target=>{
          if(controller?.signal.aborted||!shortcutCurrent()){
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
          if(current.target===pending){current.target=undefined;if(!controller?.signal.aborted&&shortcutCurrent())retrySelection(current);}return null;
        }).finally(()=>{
          if(controller&&shortcutRead===controller)shortcutRead=null;
        });
        current.target=pending;
      }
      const target=await current.target;
      if(at!==epoch||ended||current!==context||!playbackEnabled()||!demand.current?.()||!shortcutCurrent())return;
      // A notice may have repaired a missing mapping while the first read was in flight.
      if(!target&&!shortcutFailure&&work.shortcutNotice&&!recheckingShortcut){
        publication=null;
        void publish(true);
        return;
      }
      // A direct AppID already determines the native key. Don't discard its first
      // lookup for another game's update. Shortcut aliases still need the reply.
      if(!current.key&&target&&target.appId>0&&target.catalogSource!=='steam-shortcut')
        current.key=wallpaperTargetKey(target);
      const localOnly=!!target&&'localDisplayOnly' in target&&target.localDisplayOnly===true;
      port.media.selectSteamTarget?.(localOnly?null:target);
      let cacheFailure:'media-read-timeout'|'media-read-unavailable'|undefined;
      const readTarget=target?selectedWallpaperRead(target):null;
      if(current.fallback&&!failurePowerCurrent(current.fallback.permit))current.fallback=undefined;
      if(current.revisitFallback&&!failurePowerCurrent(current.revisitFallback.value.permit))current.revisitFallback=undefined;
      const playbackFallback=current.fallback??current.revisitFallback?.value;
      const lookupDemand=playbackFallback?{...demand,current:()=>demand.current?.()===true&&failurePowerCurrent(playbackFallback.permit)}:demand;
      const cached=readTarget?await port.media.lookup(playbackFallback?{...readTarget,wallpaperPlaybackFallback:{
        assetId:playbackFallback.assetId,bindingRevision:playbackFallback.bindingRevision,
      }}:readTarget,lookupDemand).catch(error=>{
        cacheFailure=error instanceof IpcTimeoutError?'media-read-timeout':'media-read-unavailable';return null;
      }):null;
      if(at!==epoch||ended||current!==context||!playbackEnabled()||!lookupDemand.current?.())return;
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
      const failed=failureHandoff;
      if(failed&&(!failurePowerCurrent(failed.failed.failurePermit)||cached&&!sameFailedAsset(cached,failed)))cancelFailureHandoff();
      const send=(entry:GameMediaEntry|null)=>{
        if(entry&&failureHandoff&&sameFailedAsset(entry,failureHandoff))entry={...entry,ready:false,status:'playback-failed'};
        if(entry?.key)current.key=entry.key;
        // A superseded binding can still say ready after the HTTP server has refused its URL.
        const frame=entry?.ready===true&&!entry.deleted&&entry.asset&&typeof entry.url==='string'&&entry.url.trim()
          ? {assetId:entry.asset.id,revision:entry.asset.revision,url:entry.url,kind:entry.asset.kind,playback:entry.playback,bindingRevision:entry.bindingRevision,...(entry.asset.reducedPlayback===true?{reducedPlayback:true,recoverOriginal:true} as const:{})}
          : null;
        const shortcutTarget=target?.catalogSource==='steam-shortcut'&&target.executable?{appId:target.appId,executable:target.executable}:undefined;
        if(current.revisitFallback&&frame?.kind==='video'&&!frame.reducedPlayback)current.revisitFallback.offered=true;
        if(recentFallback&&current.fallback===recentFallback.value&&frame?.kind==='video'&&!frame.reducedPlayback)
          recentFallback.offeredOriginal=true;
        const fallback=current.fallback;
        const fallbackFromAssetId=fallback&&frame?.kind==='video'&&!frame.reducedPlayback&&frame.assetId!==fallback.assetId&&
          frame.bindingRevision===fallback.bindingRevision?fallback.assetId:undefined;
        const status=target===null?shortcutFailure??'shortcut-target-missing':
          cacheFailure??(!frame&&entry?.ready?'media-url-unavailable':entry?.status??'missing');
        output({type:'wallpaper',enabled:true,contextSeq:current.seq,appId:current.appId,entry:frame,...port.appearance(),status,...(fallbackFromAssetId?{fallbackFromAssetId}:{})},()=>{
          // Appearance-only updates still refer to the same renderer report tuple.
          const previous=delivered;
          const sameReport=previous&&frame&&entry&&previous.seq===current.seq&&previous.key===entry.key&&
            previous.assetId===frame.assetId&&previous.bindingRevision===frame.bindingRevision&&previous.kind===frame.kind;
          delivered=frame&&entry?{
            failurePermit:sameReport?previous.failurePermit:legacyResume?undefined:captureSharedPowerPublicationPermit(readPower),
            key:entry.key,assetId:frame.assetId,bindingRevision:frame.bindingRevision,kind:frame.kind,
            seq:current.seq,reducedPlayback:frame.reducedPlayback,...(shortcutTarget?{shortcutTarget}:{}),
          }:null;
        });
      };
      const needsPreparation=(entry:GameMediaEntry|null)=>!entry?.deleted&&!entry?.currentGameWallpaperFallback&&!(entry&&hasWallpaperBinding(entry)&&!entry.refreshRequested&&gameMediaPairComplete(entry,port.now()));
      const deferPreparation=(entry:GameMediaEntry|null,needsExactRead=false)=>{
        const deadline=Number(entry?.status==='pending'?entry.leaseUntil:entry?.retryAt)||0;
        const observedAt=port.now();
        // Keep an active lease visible even when new automatic downloads are off.
        if(!needsExactRead&&!(entry?.status==='pending'&&deadline>observedAt&&Number.isFinite(deadline))&&
           port.media.automaticPreparationEnabled?.()===false){
          current.retryPreparation='disabled';
          return true;
        }
        if(!Number.isFinite(deadline)||deadline<=observedAt)return false;
        current.retryPreparation={deadline,automaticOnly:!needsExactRead&&entry?.status!=='pending'};
        port.media.retryWhen?.(deadline,observedAt);
        return true;
      };
      send(cached);
      let selected=cached;
      if(localOnly||current.fallback||current.revisitFallback)return;
      if(cached&&failureHandoff&&sameFailedAsset(cached,failureHandoff))return;
      // Backoff and disabled downloads must not block the local URL recheck.
      // Unresolved shortcuts still need ensure's distinct target projection.
      if(!cacheFailure&&target&&(target.appId>0||target.executable)&&needsPreparation(cached)&&
         !deferPreparation(cached,readTarget!==target)){
        current.retryPreparation=true;
        const result=await port.media.ensure(target,'steam',true,true,demand).catch(error=>{
          // A timeout can hide a committed queue write. Revisit the current
          // selection once, checking fresh cache and lease state before ensure.
          if((error instanceof IpcPostError||error instanceof IpcTimeoutError)&&!current.admissionRecheckUsed&&
             at===epoch&&current===context&&demand.current?.()&&!work.dirty){
            current.admissionRecheckUsed=true;
            // Only a failed post with a usable local frame is purely download work.
            retrySelection(current,error instanceof IpcPostError&&readTarget===target&&
              !!(cached?.ready&&cached.asset&&cached.url?.trim()));
          }
          return null;
        });
        // A failed complement read says nothing about the cache already sent.
        // Only a resolved result can replace or explicitly revoke that frame.
        if(result&&at===epoch&&!ended&&current===context&&playbackEnabled()&&demand.current?.()){
          if(result.status==='consumer-inactive'){refuseForeground(result,demand);return;}
          // A shared preparation may have started before this cache read.
          const olderBinding=cached?.ready&&cached.key&&result.key===cached.key&&result.ready&&!result.deleted&&
            result.asset&&result.url?.trim()&&Number.isSafeInteger(result.bindingRevision)&&
            Number.isSafeInteger(cached.bindingRevision)&&result.bindingRevision<cached.bindingRevision;
          if(!olderBinding){
            current.retryPreparation=needsPreparation(result);
            if(current.retryPreparation)deferPreparation(result);
            send(result);
            selected=result;
          }
        }
      }
      // The native URL server can reject a ready binding superseded during
      // resolve. A missing URL alone only warrants one fresh read.
      // A dirty publication already owns a trailing read.
      if(!readTarget||playbackFallback||!selected?.ready||selected.deleted||!selected.asset||selected.url!==''||
         !selected.key||!Number.isSafeInteger(selected.bindingRevision)||selected.bindingRevision<=0||
         (current.urlRecheck?.key===selected.key&&current.urlRecheck.revision>=selected.bindingRevision))return;
      const canRecheck=()=>!work.dirty&&at===epoch&&demand.current?.()===true&&shortcutCurrent();
      if(!canRecheck())return;
      current.urlRecheck={key:selected.key,revision:selected.bindingRevision};
      const fresh=await port.media.lookup(readTarget,demand).catch(error=>{
        // A lost reply is not confirmation that the URL is still unavailable.
        if((error instanceof IpcPostError||error instanceof IpcTimeoutError)&&canRecheck())retrySelection(current);
        return null;
      });
      if(!fresh||!canRecheck())return;
      if(fresh.status==='consumer-inactive'){refuseForeground(fresh,demand);return;}
      if(fresh.key!==selected.key||!Number.isSafeInteger(fresh.bindingRevision)||fresh.bindingRevision<=selected.bindingRevision||
         !fresh.ready||fresh.deleted||!fresh.asset||!fresh.url?.trim())return;
      current.retryPreparation=needsPreparation(fresh);
      if(current.retryPreparation)deferPreparation(fresh);
      send(fresh);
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
    staleVisibleHints.clear();staleHiddenHints.clear();visibleHintOwner=hiddenHintOwner='';
    clearForeground();nativeEpoch='';nativeRevision=-1;foregroundHintRevision=-1;reusedVisibleHintRevision=reusedHiddenHintRevision=readHiddenHintRevision=-1;deferredForegroundHint=initialHint;refusedRevision=-1;refusalRecheckUsed=false;retiredNativeEpochs.clear();cancelFailureHandoff();port.media.selectSteamTarget?.(null);peer=value.connected===false?null:value;delivery.reset(peer);cancelSelectionRetry();inventoryVisible=false;context=null;delivered=null;announced=undefined;lastFrame=null;cancelPublication();
    if(peer){
      const interrupted=foregroundPromptUnanswered;foregroundPromptUnanswered=false;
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
      if(!failurePowerCurrent(delivered.failurePermit))return;
      if(temporary){
        if(!delivered.reducedPlayback||context.fallback)return;
        context.fallback={assetId:delivered.assetId,bindingRevision:delivered.bindingRevision,permit:delivered.failurePermit};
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
    if(recentFallback&&!failurePowerCurrent(recentFallback.value.permit))recentFallback=null;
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
    if(pendingRevisit&&request.visible===true&&context?.visible&&context.appId===id&&foregroundTicket&&playbackEnabled()){
      const {value,at,windowMs,offered,promptedAt}=pendingRevisit;
      const now=port.now(),age=now-at;
      if(age>=0&&age<windowMs&&failurePowerCurrent(value.permit)){
        if(!offered&&publication?.selection===context){
          revisitFallback={value,at,windowMs,offered:false};
        }else if(offered&&promptedAt!==undefined&&now>=promptedAt&&now-promptedAt<pendingFallbackReissueMs&&
          delivered?.seq===context.seq&&delivered.kind==='video'&&!delivered.reducedPlayback&&
          delivered.assetId!==value.assetId&&delivered.bindingRevision===value.bindingRevision&&failurePowerCurrent(delivered.failurePermit)){
          // Steam can refresh the same card just after a native focus prompt.
          // Recheck the binding once without extending either existing deadline.
          revisitFallback={value,at,windowMs:Math.min(windowMs,promptedAt-at+pendingFallbackReissueMs),offered:false};
        }
      }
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
    cancelShortcutRead();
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
    if(reason==='settings'&&context&&selectionRetry?.automaticOnly&&port.media.automaticPreparationEnabled?.()===false){
      cancelSelectionRetry();
      parkUnsentComplement(context);
    }
    // The queue is shared: park this selection without cancelling another game's wake.
    if((reason==='settings'||reason==='retry')&&typeof context?.retryPreparation==='object'&&
       context.retryPreparation.automaticOnly&&port.media.automaticPreparationEnabled?.()===false)
      context.retryPreparation='disabled';
    if(reason==='inventory-commit'){
      const selected=context;
      if(!selected?.visible||Number(selected.appId)<=0x7fffffff||!playbackEnabled())return;
      // The shortcut identity can change outside game-media.json. Revoke the
      // previous selection's async work even if the media revision did not move.
      context={seq:selected.seq,appId:selected.appId,name:selected.name,visible:true};
      recentFallback=null;delivered=null;cancelFailureHandoff();cancelSelectionRetry();cancelPublication();
      port.media.selectSteamTarget?.(null);
      if(lastFrame?.message.entry&&lastFrame.message.contextSeq===selected.seq&&lastFrame.message.appId===selected.appId)
        output({type:'wallpaper',enabled:true,contextSeq:selected.seq,appId:selected.appId,entry:null,...port.appearance()});
      void publish();return;
    }
    if(reason==='retry'){
      if(!context?.visible||!context.retryPreparation||!foregroundTicket||!playbackEnabled())return;
      // The shared queue wakes at its earliest deadline, possibly for another game.
      const retry=context.retryPreparation;
      if(retry==='disabled')return;
      // An in-flight complement will establish its own retry state on settlement.
      // A shared wake is not evidence that the selected asset changed.
      if(retry===true&&(publication?.selection===context||selectionRetry))return;
      if(typeof retry==='object'&&port.media.retryWhen){
        const observedAt=port.now();
        if(retry.deadline>observedAt){port.media.retryWhen(retry.deadline,observedAt);return;}
      }
      void publish();
      return;
    }
    if(reason==='asset'||reason==='wallpaper-playback'){
      if(!context?.visible||key&&context.key&&key!==context.key)return;
      // The media lookup follows shortcut identification. Don't restart a pending
      // read or bypass its backoff; inventory commits still refresh the mapping.
      if(shortcutRead&&publication?.selection===context){publication.shortcutNotice=true;return;}
      if(selectionRetry&&!context.target&&Number(context.appId)>0x7fffffff)return;
      if(reason==='wallpaper-playback'&&delivered?.seq===context.seq&&delivered.kind==='video')return;
    }
    if(reason==='settings'){
      // Power admission changes independently of settings. A temporary veto
      // must not make the first real OFF after resume look like a duplicate.
      const appearance=port.appearance(),configured=port.enabled(),enabled=powerAdmitted&&configured,previous=settingsView;
      if(!configured){cancelHiddenRead();exhaustedHiddenRead=null;foregroundPromptUnanswered=false;deferredForegroundHint=null;hiddenReadyRecheck=null;}
      settingsView={ready,configured,...appearance};
      if(previous?.ready===ready&&previous.configured===configured){
        if(ready&&enabled&&foregroundTicket&&context?.visible&&context.retryPreparation==='disabled'&&
           port.media.automaticPreparationEnabled?.()===true){
          void publish();return;
        }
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
    reusedVisibleHintRevision=reusedHiddenHintRevision=readHiddenHintRevision=-1;
    staleVisibleHints.clear();staleHiddenHints.clear();visibleHintOwner=hiddenHintOwner='';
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
    if(failureHandoff&&!failurePowerCurrent(failureHandoff.failed.failurePermit))cancelFailureHandoff();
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
